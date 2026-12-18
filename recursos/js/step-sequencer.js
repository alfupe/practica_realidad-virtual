/**
 * DrumLab VR — Secuenciador de Pasos 4/4 y Control de Transporte (step-sequencer.js)
 *
 * Asignatura: Realidad Virtual (Semestre 2627/1) — Grado en Multimedia (UOC)
 * Estudiante: Alejandro Fuentes Pérez
 *
 * Responsabilidades:
 * - Descomposición geométrica de las mallas nativas del modelo Maschine MK3 (Object_12 y Object_8).
 * - Gestión de hasta 4 compases independientes (Loop ON/OFF + Edit Bar 1–4) y Modos STEP / FREE.
 * - Pantalla LCD central HiDPI renderizada dinámicamente en Three.js CanvasTexture.
 * - Interacción unificada: teclado isomórfico 4x4, cursores, ratón, táctil y láseres WebXR.
 */

'use strict';

(() => {
  const SEQUENCER_CONFIG = Object.freeze({
    BAR_COUNT: 4,
    ROW_COUNT: 4,
    COL_COUNT: 4,
    BPM_OPTIONS: Object.freeze([90, 120, 140]),
    BUTTON_DEBOUNCE_MS: 140,
    ARROW_NAV_DEBOUNCE_MS: 180,
    POINTER_TO_AFRAME_DEDUP_MS: 450,
    BUTTON_FLASH_MS: 120
  });

  const PLAY_MODE = Object.freeze({
    STEP: 'STEP',
    FREE: 'FREE'
  });

  const MASCHINE_HARDWARE = Object.freeze({
    VISIBLE_MESHES: new Set(['Object_6', 'Object_8', 'Object_10', 'Object_12', 'Object_14']),
    CHASSIS_OFFSET: Object.freeze({ x: 0, y: -3.835, z: 0.636 }),
    MIN_BUTTON_TRIANGLES: 200,
    LCD_SIZE: Object.freeze({ width: 1.88, height: 0.50 }),
    LCD_POSITION: Object.freeze({ x: -1.735, y: 3.69, z: -0.540 }),
    LCD_TILT_DEG: 2.3
  });

  const VOICE_ROWS = Object.freeze([
    { voice: 'crash', color: '#f59e0b' }, // Fila 0: Crash (Ámbar)
    { voice: 'hihat', color: '#22c55e' }, // Fila 1: Hi-Hat (Verde)
    { voice: 'snare', color: '#38bdf8' }, // Fila 2: Snare (Azul Cobalto)
    { voice: 'kick',  color: '#ec4899' }  // Fila 3: Kick (Magenta)
  ]);

  const ISOMORPHIC_KEYS = Object.freeze([
    ['1', '2', '3', '4'], // Fila 0: Crash
    ['q', 'w', 'e', 'r'], // Fila 1: Hi-Hat
    ['a', 's', 'd', 'f'], // Fila 2: Snare
    ['z', 'x', 'c', 'v']  // Fila 3: Kick
  ]);

  function getTimestamp() {
    return (typeof performance !== 'undefined' && typeof performance.now === 'function')
      ? performance.now()
      : Date.now();
  }

  /**
   * Actualiza de forma segura color, emisivo e intensidad sobre un material estándar Three.js.
   */
  function applyMeshAppearance(mesh, { color, emissive, emissiveIntensity }) {
    if (!mesh || !mesh.material) return;
    if (color !== undefined) mesh.material.color.set(color);
    if (emissive !== undefined) mesh.material.emissive.set(emissive);
    if (emissiveIntensity !== undefined) mesh.material.emissiveIntensity = emissiveIntensity;
  }

  /**
   * Divide una BufferGeometry indexada en sus islas de triángulos conexos mediante BFS.
   * @param {THREE.BufferGeometry} geometry
   * @param {number} [minTriangles=1]
   * @returns {number[][]} Lista de componentes (cada uno contiene índices de triángulo)
   */
  function extractConnectedTriangleComponents(geometry, minTriangles = 1) {
    const indexAttr = geometry.index;
    if (!indexAttr) return [];

    const triangleCount = indexAttr.count / 3;
    const vertexToTriangles = new Map();

    for (let tri = 0; tri < triangleCount; tri++) {
      for (let corner = 0; corner < 3; corner++) {
        const vertexIdx = indexAttr.getX(tri * 3 + corner);
        let list = vertexToTriangles.get(vertexIdx);
        if (!list) {
          list = [];
          vertexToTriangles.set(vertexIdx, list);
        }
        list.push(tri);
      }
    }

    const visited = new Uint8Array(triangleCount);
    const components = [];

    for (let startTri = 0; startTri < triangleCount; startTri++) {
      if (visited[startTri]) continue;

      const component = [];
      const stack = [startTri];
      visited[startTri] = 1;

      while (stack.length > 0) {
        const currentTri = stack.pop();
        component.push(currentTri);

        for (let corner = 0; corner < 3; corner++) {
          const vertexIdx = indexAttr.getX(currentTri * 3 + corner);
          const neighbors = vertexToTriangles.get(vertexIdx);
          for (let j = 0; j < neighbors.length; j++) {
            const neighborTri = neighbors[j];
            if (!visited[neighborTri]) {
              visited[neighborTri] = 1;
              stack.push(neighborTri);
            }
          }
        }
      }

      if (component.length >= minTriangles) {
        components.push(component);
      }
    }

    return components;
  }

  /**
   * Construye una BufferGeometry independiente a partir de una lista de índices de triángulo
   * y calcula su centroide local (lx, ly, lz).
   * @param {THREE.BufferGeometry} sourceGeometry
   * @param {number[]} triangleIndices
   * @returns {{ geometry: THREE.BufferGeometry, centroid: { x: number, y: number, z: number } }}
   */
  function buildSubmeshFromTriangles(sourceGeometry, triangleIndices) {
    const posAttr = sourceGeometry.attributes.position;
    const normAttr = sourceGeometry.attributes.normal;
    const uvAttr = sourceGeometry.attributes.uv;
    const indexAttr = sourceGeometry.index;

    const oldToNewVertex = new Map();
    const newPositions = [];
    const newNormals = [];
    const newUvs = [];
    const newIndices = [];

    let sumX = 0;
    let sumY = 0;
    let sumZ = 0;
    let vertexSamples = 0;

    for (let i = 0; i < triangleIndices.length; i++) {
      const tri = triangleIndices[i];
      for (let corner = 0; corner < 3; corner++) {
        const oldIdx = indexAttr.getX(tri * 3 + corner);
        const vx = posAttr.getX(oldIdx);
        const vy = posAttr.getY(oldIdx);
        const vz = posAttr.getZ(oldIdx);
        sumX += vx;
        sumY += vy;
        sumZ += vz;
        vertexSamples++;

        let newIdx = oldToNewVertex.get(oldIdx);
        if (newIdx === undefined) {
          newIdx = newPositions.length / 3;
          oldToNewVertex.set(oldIdx, newIdx);
          newPositions.push(vx, vy, vz);
          if (normAttr) newNormals.push(normAttr.getX(oldIdx), normAttr.getY(oldIdx), normAttr.getZ(oldIdx));
          if (uvAttr) newUvs.push(uvAttr.getX(oldIdx), uvAttr.getY(oldIdx));
        }
        newIndices.push(newIdx);
      }
    }

    const subGeom = new THREE.BufferGeometry();
    subGeom.setAttribute('position', new THREE.Float32BufferAttribute(newPositions, 3));
    if (normAttr) subGeom.setAttribute('normal', new THREE.Float32BufferAttribute(newNormals, 3));
    if (uvAttr) subGeom.setAttribute('uv', new THREE.Float32BufferAttribute(newUvs, 2));
    subGeom.setIndex(newIndices);
    subGeom.computeVertexNormals();
    subGeom.computeBoundingBox();
    subGeom.computeBoundingSphere();

    return {
      geometry: subGeom,
      centroid: {
        x: sumX / vertexSamples,
        y: sumY / vertexSamples,
        z: sumZ / vertexSamples
      }
    };
  }

  /**
   * Determina la columna (0..3) de los botones multi-compás a partir de su coordenada Z local.
   */
  function resolveBarButtonColumn(lz) {
    if (lz < -1.25) return 0;
    if (lz < -0.75) return 1;
    if (lz < -0.20) return 2;
    return 3;
  }

  /**
   * Clasifica una submalla de Object_8 según las coordenadas exactas del chasis Maschine MK3.
   */
  function classifyHardwareButton(lx, lz) {
    if (lx > 13.0 && lz < -1.4 && lz > -1.7) return { role: 'play', action: 'togglePlay' };
    if (lx > 13.0 && lz < -0.3 && lz > -0.7) return { role: 'stop', action: 'stop' };
    if (lx > 13.0 && lz > -0.15 && lz < 0.25) return { role: 'mode', action: 'toggleMode' };
    if (lx > 10.5 && lx < 11.5 && lz < -1.4 && lz > -1.7) return { role: 'clear', action: 'clear' };
    if (lx > 10.5 && lx < 11.5 && lz < -0.8 && lz > -1.2) return { role: 'bpm', action: 'bpm' };

    if (lx > -1.8 && lx < -0.5 && lz < 0.3) {
      const barIndex = resolveBarButtonColumn(lz);
      return { role: `loop_bar_${barIndex}`, type: 'loopBar', action: 'toggleLoopBar', barIndex };
    }
    if (lx > 6.0 && lx < 7.4 && lz < 0.3) {
      const barIndex = resolveBarButtonColumn(lz);
      return { role: `edit_bar_${barIndex}`, type: 'editBar', action: 'selectEditBar', barIndex };
    }

    if (lx < -10.5) {
      if (lz > 1.3 && lz < 1.7) return { role: 'led_0', type: 'led', ledIndex: 0 };
      if (lz > 2.0 && lz < 2.4) return { role: 'led_1', type: 'led', ledIndex: 1 };
      if (lz > 2.7 && lz < 3.1) return { role: 'led_2', type: 'led', ledIndex: 2 };
      if (lz > 3.3 && lz < 3.8) return { role: 'led_3', type: 'led', ledIndex: 3 };
    }

    return { role: 'generic' };
  }

  /**
   * Devuelve el estilo inicial de material para cada rol de botón físico.
   */
  function getInitialButtonAppearance(descriptor, playMode) {
    switch (descriptor.role) {
      case 'play':
        return { color: '#059669', emissive: '#10b981', emissiveIntensity: 0.4 };
      case 'stop':
        return { color: '#334155', emissive: '#000000', emissiveIntensity: 0 };
      case 'mode': {
        const isFree = (playMode === PLAY_MODE.FREE);
        return {
          color: isFree ? '#f59e0b' : '#334155',
          emissive: isFree ? '#d97706' : '#000000',
          emissiveIntensity: isFree ? 0.8 : 0
        };
      }
      case 'clear':
        return { color: '#b91c1c', emissive: '#ef4444', emissiveIntensity: 0.4 };
      case 'bpm':
        return { color: '#0284c7', emissive: '#38bdf8', emissiveIntensity: 0.4 };
      default:
        return {
          color: descriptor.type === 'led' ? '#334155' : '#2c333f',
          emissive: '#000000',
          emissiveIntensity: 0
        };
    }
  }

  /* ==========================================================================
     COMPONENTE A-FRAME: step-sequencer
     ========================================================================== */
  AFRAME.registerComponent('step-sequencer', {
    schema: {
      bpm: { type: 'int', default: 120 }
    },

    init: function () {
      const { BAR_COUNT, ROW_COUNT, COL_COUNT, BPM_OPTIONS } = SEQUENCER_CONFIG;

      this.isSequencerRunning = false;
      this.currentStep = -1;
      this.timerId = null;
      this.bpmOptions = BPM_OPTIONS;
      const initialBpmIdx = this.bpmOptions.indexOf(this.data.bpm);
      this.currentBpmIndex = initialBpmIdx >= 0 ? initialBpmIdx : 1;
      this.data.bpm = this.bpmOptions[this.currentBpmIndex];

      // Matriz multi-compás: 4 compases × 4 voces × 4 tiempos
      this.patterns = Array.from({ length: BAR_COUNT }, () =>
        Array.from({ length: ROW_COUNT }, () => Array(COL_COUNT).fill(false))
      );
      this.enabledBars = [true, false, false, false];
      this.editBar = 0;
      this.playBar = 0;
      this.playMode = PLAY_MODE.STEP;
      this.lastArrowNavTime = 0;
      this.lastBtnTime = 0;

      // Referencias de hardware 3D y pantalla LCD
      this.padMatrix = new Map();
      this.padMeshes = [];
      this.hardwareButtonMeshes = [];
      this.tempoLedMeshes = [null, null, null, null];
      this.loopBarButtonMeshes = [null, null, null, null];
      this.editBarButtonMeshes = [null, null, null, null];
      this.btnPlayMesh = null;
      this.btnStopMesh = null;
      this.btnClearMesh = null;
      this.btnBpmMesh = null;
      this.btnModeMesh = null;
      this.screenMesh = null;
      this.screenCanvas = null;
      this.screenContext = null;
      this.screenTexture = null;
      this.keyMap = new Map();
      this.modelPadsInitialized = false;
      this.cleanupCallbacks = [];

      // Bindings públicos
      this.onTick = this.onTick.bind(this);
      this.onKeyDown = this.onKeyDown.bind(this);
      this.onWindowMessage = this.onWindowMessage.bind(this);
      this.onPadToggled = this.onPadToggled.bind(this);
      this.selectEditBar = this.selectEditBar.bind(this);
      this.toggleLoopBar = this.toggleLoopBar.bind(this);
      this.togglePlay = this.togglePlay.bind(this);
      this.startPlayback = this.startPlayback.bind(this);
      this.stopPlayback = this.stopPlayback.bind(this);
      this.clearPattern = this.clearPattern.bind(this);
      this.cycleBpm = this.cycleBpm.bind(this);
      this.toggleMode = this.toggleMode.bind(this);
      this.triggerPadInteraction = this.triggerPadInteraction.bind(this);

      this.buildKeyMapping();

      const modelEl = document.getElementById('gltf-controller');
      if (modelEl) {
        if (modelEl.getObject3D('mesh')) {
          this.initModelPads(modelEl);
        } else {
          const onModelLoaded = () => this.initModelPads(modelEl);
          modelEl.addEventListener('model-loaded', onModelLoaded);
          this.cleanupCallbacks.push(() => modelEl.removeEventListener('model-loaded', onModelLoaded));
        }
      }

      window.addEventListener('keydown', this.onKeyDown);
      window.addEventListener('message', this.onWindowMessage);
    },

    onWindowMessage: function (evt) {
      if (evt.data && evt.data.action === 'stopPlayback') {
        this.stopPlayback();
      }
    },

    /**
     * Construye el mapa isomórfico QWERTY 4x4 (1-4, Q-R, A-F, Z-V).
     */
    buildKeyMapping: function () {
      ISOMORPHIC_KEYS.forEach((rowKeys, rowIdx) => {
        rowKeys.forEach((key, colIdx) => {
          this.keyMap.set(key, `${rowIdx}_${colIdx}`);
        });
      });
    },

    /**
     * Orquesta la inicialización del modelo GLTF Maschine MK3:
     * filtrado de mallas, descomposición de pads/botones, LCD central y raycasting.
     */
    initModelPads: function (modelEl) {
      if (this.modelPadsInitialized) return;
      const rootMesh = modelEl.getObject3D('mesh');
      if (!rootMesh) return;

      // 1. Mantener solo las mallas del hardware real y centrar chasis
      rootMesh.traverse((child) => {
        if (child.isMesh && !MASCHINE_HARDWARE.VISIBLE_MESHES.has(child.name)) {
          child.visible = false;
        }
      });
      const { x, y, z } = MASCHINE_HARDWARE.CHASSIS_OFFSET;
      rootMesh.position.set(x, y, z);

      // 2. Descomposición de submallas e inicialización de LCD
      this.extractHardwarePads(rootMesh, modelEl);
      this.extractHardwareButtons(rootMesh, modelEl);
      this.initCentralLcdDisplay(rootMesh);

      this.updateScreenDisplay();
      this.updateHudTelemetry();
      this.setupDirectRaycasting(modelEl);

      this.modelPadsInitialized = true;
    },

    /**
     * Extrae los 16 pads físicos de Object_12 y asigna un PadMeshController a cada uno.
     */
    extractHardwarePads: function (rootMesh, modelEl) {
      const padContainer = rootMesh.getObjectByName('Object_12');
      if (!padContainer) return;

      padContainer.visible = false;
      const components = extractConnectedTriangleComponents(padContainer.geometry, 1);
      this.padMeshes = [];

      components.forEach((triangles) => {
        const { geometry, centroid } = buildSubmeshFromTriangles(padContainer.geometry, triangles);
        const row = centroid.x < -6 ? 0 : (centroid.x < 0 ? 1 : (centroid.x < 6 ? 2 : 3));
        const col = centroid.z < -0.6 ? 0 : (centroid.z < 0 ? 1 : (centroid.z < 0.6 ? 2 : 3));
        const voiceCfg = VOICE_ROWS[row];

        const material = new THREE.MeshStandardMaterial({
          color: '#334155',
          emissive: '#000000',
          emissiveIntensity: 0,
          roughness: 0.45,
          metalness: 0.15,
          side: THREE.DoubleSide
        });

        const padMesh = new THREE.Mesh(geometry, material);
        padMesh.name = `real_pad_${row}_${col}`;
        padMesh.el = modelEl;
        padContainer.parent.add(padMesh);

        const padController = new window.PadMeshController({
          row,
          col,
          voice: voiceCfg.voice,
          activeColor: voiceCfg.color,
          defaultColor: '#334155',
          flashColor: '#ffffff',
          mesh: padMesh,
          onToggle: this.onPadToggled
        });

        padMesh.userData = { isPad: true, row, col, pad: padController };
        this.padMatrix.set(`${row}_${col}`, padController);
        this.padMeshes.push(padMesh);
      });

      // Retirar la malla combinada original para no interferir en el raycasting
      padContainer.raycast = () => {};
      padContainer.parent?.remove(padContainer);
    },

    /**
     * Extrae los botones físicos de transporte, compases y LEDs de paso desde Object_8.
     */
    extractHardwareButtons: function (rootMesh, modelEl) {
      const btnContainer = rootMesh.getObjectByName('Object_8');
      if (!btnContainer) return;

      btnContainer.visible = false;
      const components = extractConnectedTriangleComponents(
        btnContainer.geometry,
        MASCHINE_HARDWARE.MIN_BUTTON_TRIANGLES
      );

      this.hardwareButtonMeshes = [];
      this.tempoLedMeshes = [null, null, null, null];
      this.loopBarButtonMeshes = [null, null, null, null];
      this.editBarButtonMeshes = [null, null, null, null];

      components.forEach((triangles, idx) => {
        const { geometry, centroid } = buildSubmeshFromTriangles(btnContainer.geometry, triangles);
        const descriptor = classifyHardwareButton(centroid.x, centroid.z);
        const appearance = getInitialButtonAppearance(descriptor, this.playMode);

        const material = new THREE.MeshStandardMaterial({
          color: appearance.color,
          emissive: appearance.emissive,
          emissiveIntensity: appearance.emissiveIntensity,
          roughness: 0.4,
          metalness: 0.15,
          side: THREE.DoubleSide
        });

        const capMesh = new THREE.Mesh(geometry, material);
        capMesh.name = `btn_cap_${descriptor.role}_${idx}`;
        capMesh.el = modelEl;
        btnContainer.parent.add(capMesh);

        this.registerHardwareButtonMesh(capMesh, descriptor);
      });

      this.updateBarButtonsVisual();
      btnContainer.raycast = () => {};
      btnContainer.parent?.remove(btnContainer);
    },

    registerHardwareButtonMesh: function (capMesh, descriptor) {
      if (descriptor.type === 'led') {
        this.tempoLedMeshes[descriptor.ledIndex] = capMesh;
        return;
      }

      if (!descriptor.action) return;

      capMesh.userData = {
        isButton: true,
        action: descriptor.action,
        barIndex: descriptor.barIndex
      };
      this.hardwareButtonMeshes.push(capMesh);

      if (descriptor.role === 'play') this.btnPlayMesh = capMesh;
      else if (descriptor.role === 'stop') this.btnStopMesh = capMesh;
      else if (descriptor.role === 'mode') this.btnModeMesh = capMesh;
      else if (descriptor.role === 'clear') this.btnClearMesh = capMesh;
      else if (descriptor.role === 'bpm') this.btnBpmMesh = capMesh;
      else if (descriptor.type === 'loopBar') this.loopBarButtonMeshes[descriptor.barIndex] = capMesh;
      else if (descriptor.type === 'editBar') this.editBarButtonMeshes[descriptor.barIndex] = capMesh;
    },

    /**
     * Inicializa el indicador superior (Object_10) y la pantalla LCD central CanvasTexture.
     */
    initCentralLcdDisplay: function (rootMesh) {
      const miniStripMesh = rootMesh.getObjectByName('Object_10');
      if (miniStripMesh) {
        miniStripMesh.visible = true;
        miniStripMesh.material = new THREE.MeshStandardMaterial({
          color: '#0ea5e9',
          emissive: '#0284c7',
          emissiveIntensity: 0.65,
          roughness: 0.25,
          side: THREE.DoubleSide
        });
      }

      this.screenCanvas = document.createElement('canvas');
      this.screenCanvas.width = 680;
      this.screenCanvas.height = 204;
      this.screenContext = this.screenCanvas.getContext('2d');
      this.screenTexture = new THREE.CanvasTexture(this.screenCanvas);
      this.screenTexture.anisotropy = 4;

      const { width, height } = MASCHINE_HARDWARE.LCD_SIZE;
      const { x, y, z } = MASCHINE_HARDWARE.LCD_POSITION;
      const lcdGeom = new THREE.PlaneGeometry(width, height);
      const lcdMat = new THREE.MeshBasicMaterial({ map: this.screenTexture, side: THREE.DoubleSide });

      this.screenMesh = new THREE.Mesh(lcdGeom, lcdMat);
      this.screenMesh.name = 'maschine_central_lcd';
      this.screenMesh.position.set(x, y, z);
      this.screenMesh.rotation.x = THREE.MathUtils.degToRad(MASCHINE_HARDWARE.LCD_TILT_DEG);
      rootMesh.add(this.screenMesh);
    },

    /* ----------------------------------------------------------------------
       Gestión de Patrones Multi-Compás (4 Compases × 4 Voces × 4 Tiempos)
       ---------------------------------------------------------------------- */

    onPadToggled: function (row, col, isProgrammed) {
      if (row >= 0 && row < SEQUENCER_CONFIG.ROW_COUNT && col >= 0 && col < SEQUENCER_CONFIG.COL_COUNT) {
        this.patterns[this.editBar][row][col] = Boolean(isProgrammed);
      }
    },

    getFirstEnabledBar: function () {
      const idx = this.enabledBars.findIndex(Boolean);
      return idx >= 0 ? idx : 0;
    },

    getNextEnabledBar: function (currentBar) {
      const { BAR_COUNT } = SEQUENCER_CONFIG;
      for (let offset = 1; offset <= BAR_COUNT; offset++) {
        const candidate = (currentBar + offset) % BAR_COUNT;
        if (this.enabledBars[candidate]) return candidate;
      }
      return currentBar;
    },

    toggleLoopBar: function (barIndex) {
      if (barIndex < 0 || barIndex >= SEQUENCER_CONFIG.BAR_COUNT) return;
      const activeCount = this.enabledBars.filter(Boolean).length;
      if (this.enabledBars[barIndex] && activeCount <= 1) return;

      this.enabledBars[barIndex] = !this.enabledBars[barIndex];
      if (this.isSequencerRunning && !this.enabledBars[this.playBar]) {
        this.playBar = this.getFirstEnabledBar();
      }

      this.updateBarButtonsVisual();
      this.updateScreenDisplay();
      this.updateHudTelemetry();
    },

    selectEditBar: function (barIndex) {
      if (barIndex < 0 || barIndex >= SEQUENCER_CONFIG.BAR_COUNT) return;
      this.editBar = barIndex;

      const armedState = window.PAD_STATE ? window.PAD_STATE.ARMED : 'ACTIVO_ESPERA';
      const idleState = window.PAD_STATE ? window.PAD_STATE.IDLE : 'INACTIVO';

      for (let r = 0; r < SEQUENCER_CONFIG.ROW_COUNT; r++) {
        for (let c = 0; c < SEQUENCER_CONFIG.COL_COUNT; c++) {
          const pad = this.padMatrix.get(`${r}_${c}`);
          if (pad) {
            pad.setState(this.patterns[this.editBar][r][c] ? armedState : idleState);
          }
        }
      }

      this.updateBarButtonsVisual();
      this.updateScreenDisplay();
      this.updateHudTelemetry();
    },

    toggleMode: function (forcedMode) {
      if (forcedMode === PLAY_MODE.STEP || forcedMode === PLAY_MODE.FREE) {
        this.playMode = forcedMode;
      } else {
        this.playMode = (this.playMode === PLAY_MODE.STEP) ? PLAY_MODE.FREE : PLAY_MODE.STEP;
      }

      this.updateModeVisuals();
      this.updateScreenDisplay();
      this.updateHudTelemetry();
    },

    /* ----------------------------------------------------------------------
       Actualización Visual (LEDs, Botones Hardware, LCD Three.js y HUD)
       ---------------------------------------------------------------------- */

    updateBarButtonsVisual: function () {
      for (let i = 0; i < SEQUENCER_CONFIG.BAR_COUNT; i++) {
        const isPlayingThis = this.isSequencerRunning && (this.playBar === i);

        // Fila superior LCD: compases incluidos en el bucle
        if (this.enabledBars[i]) {
          applyMeshAppearance(this.loopBarButtonMeshes[i], {
            color: isPlayingThis ? '#4ade80' : '#16a34a',
            emissive: '#22c55e',
            emissiveIntensity: isPlayingThis ? 1.5 : 0.75
          });
        } else {
          applyMeshAppearance(this.loopBarButtonMeshes[i], {
            color: '#2c333f',
            emissive: '#000000',
            emissiveIntensity: 0
          });
        }

        // Fila inferior LCD: compás actualmente en edición
        if (this.editBar === i) {
          applyMeshAppearance(this.editBarButtonMeshes[i], {
            color: '#38bdf8',
            emissive: '#38bdf8',
            emissiveIntensity: 1.25
          });
        } else if (this.enabledBars[i]) {
          applyMeshAppearance(this.editBarButtonMeshes[i], {
            color: '#334155',
            emissive: '#0284c7',
            emissiveIntensity: 0.22
          });
        } else {
          applyMeshAppearance(this.editBarButtonMeshes[i], {
            color: '#2c333f',
            emissive: '#000000',
            emissiveIntensity: 0
          });
        }
      }
    },

    updateModeVisuals: function () {
      const isFree = (this.playMode === PLAY_MODE.FREE);
      applyMeshAppearance(this.btnModeMesh, {
        color: isFree ? '#f59e0b' : '#334155',
        emissive: isFree ? '#d97706' : '#000000',
        emissiveIntensity: isFree ? 0.85 : 0
      });
    },

    updateTempoLeds: function (activeCol) {
      for (let i = 0; i < SEQUENCER_CONFIG.COL_COUNT; i++) {
        if (i === activeCol) {
          applyMeshAppearance(this.tempoLedMeshes[i], {
            color: '#ffffff',
            emissive: '#38bdf8',
            emissiveIntensity: 2.0
          });
        } else {
          applyMeshAppearance(this.tempoLedMeshes[i], {
            color: '#2c333f',
            emissive: '#000000',
            emissiveIntensity: 0
          });
        }
      }
    },

    updatePlayButtonVisual: function (isPlaying) {
      applyMeshAppearance(this.btnPlayMesh, {
        color: isPlaying ? '#10b981' : '#059669',
        emissive: '#10b981',
        emissiveIntensity: isPlaying ? 1.6 : 0.4
      });
    },

    flashHardwareButton: function (mesh, restingIntensity = 0.4) {
      if (!mesh || !mesh.material) return;
      mesh.material.emissiveIntensity = 1.8;
      setTimeout(() => {
        if (mesh && mesh.material) {
          mesh.material.emissiveIntensity = restingIntensity;
        }
      }, SEQUENCER_CONFIG.BUTTON_FLASH_MS);
    },

    updateScreenDisplay: function () {
      if (!this.screenContext || !this.screenTexture) return;
      const ctx = this.screenContext;
      const W = this.screenCanvas.width;
      const H = this.screenCanvas.height;

      // Fondo OLED y marco interior
      ctx.fillStyle = '#050a14';
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 2;
      ctx.strokeRect(1, 1, W - 2, H - 2);

      const colW = (W - 24) / SEQUENCER_CONFIG.BAR_COUNT;

      // 1. Tira superior: Estado LOOP 1..4
      for (let i = 0; i < SEQUENCER_CONFIG.BAR_COUNT; i++) {
        const x = 12 + i * colW + 4;
        const w = colW - 8;
        const isEnabled = this.enabledBars[i];
        const isPlayingBar = this.isSequencerRunning && (this.playBar === i);

        ctx.fillStyle = isEnabled ? (isPlayingBar ? '#22c55e' : '#14532d') : '#0f172a';
        ctx.fillRect(x, 8, w, 34);
        ctx.strokeStyle = isPlayingBar ? '#ffffff' : (isEnabled ? '#22c55e' : '#334155');
        ctx.lineWidth = isPlayingBar ? 2.5 : 1.5;
        ctx.strokeRect(x, 8, w, 34);

        ctx.fillStyle = isEnabled ? '#ffffff' : '#64748b';
        ctx.font = 'bold 17px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`LOOP ${i + 1}`, x + w / 2, 25);
      }

      // 2. Franja central: PLAY/STOP + Paso + Modo + BPM
      ctx.textAlign = 'left';
      ctx.font = 'bold 38px monospace';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = this.isSequencerRunning ? '#22c55e' : '#64748b';
      ctx.fillText(this.isSequencerRunning ? 'PLAY' : 'STOP', 18, 98);

      ctx.fillStyle = this.isSequencerRunning ? '#f59e0b' : '#475569';
      ctx.font = 'bold 22px monospace';
      const barStepText = (this.isSequencerRunning && this.currentStep >= 0)
        ? `B${this.playBar + 1}:S${this.currentStep + 1}`
        : `BAR ${this.editBar + 1}`;
      ctx.fillText(barStepText, 142, 98);

      const modeX = 278;
      const isFree = (this.playMode === PLAY_MODE.FREE);
      ctx.fillStyle = isFree ? 'rgba(245, 158, 11, 0.22)' : 'rgba(56, 189, 248, 0.16)';
      ctx.fillRect(modeX, 76, 168, 38);
      ctx.strokeStyle = isFree ? '#f59e0b' : '#38bdf8';
      ctx.lineWidth = 2;
      ctx.strokeRect(modeX, 76, 168, 38);

      ctx.fillStyle = isFree ? '#fbbf24' : '#7dd3fc';
      ctx.font = 'bold 18px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(isFree ? 'MODE: FREE' : 'MODE: STEP', modeX + 84, 98);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#38bdf8';
      ctx.font = 'bold 44px monospace';
      ctx.fillText(`${this.data.bpm} BPM`, W - 18, 98);

      // 3. Tira inferior: Selector EDIT 1..4
      for (let i = 0; i < SEQUENCER_CONFIG.BAR_COUNT; i++) {
        const x = 12 + i * colW + 4;
        const w = colW - 8;
        const isEditing = (this.editBar === i);

        ctx.fillStyle = isEditing ? '#0284c7' : '#0f172a';
        ctx.fillRect(x, H - 42, w, 34);
        ctx.strokeStyle = isEditing ? '#7dd3fc' : '#334155';
        ctx.lineWidth = isEditing ? 2.5 : 1.5;
        ctx.strokeRect(x, H - 42, w, 34);

        ctx.fillStyle = isEditing ? '#ffffff' : '#94a3b8';
        ctx.font = 'bold 17px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`EDIT ${i + 1}`, x + w / 2, H - 25);
      }

      this.screenTexture.needsUpdate = true;
    },

    updateHudTelemetry: function () {
      const hudModeBtn = document.getElementById('hudBtnModeToggle');
      const hudModeText = document.getElementById('hudModeText');
      const isFree = (this.playMode === PLAY_MODE.FREE);

      if (hudModeBtn) {
        hudModeBtn.classList.toggle('mode-free', isFree);
        hudModeBtn.setAttribute('aria-pressed', isFree ? 'true' : 'false');
      }
      if (hudModeText) {
        hudModeText.textContent = `Modo: ${this.playMode}`;
      }
    },

    /* ----------------------------------------------------------------------
       Interacción Multimodal (Raycasting Directo Three.js, WebXR y Teclado)
       ---------------------------------------------------------------------- */

    dispatchHardwareAction: function (action, barIndex) {
      const actions = {
        togglePlay: () => this.togglePlay(),
        stop: () => this.stopPlayback(),
        clear: () => this.clearPattern(),
        bpm: () => this.cycleBpm(),
        toggleMode: () => this.toggleMode(),
        toggleLoopBar: () => this.toggleLoopBar(barIndex),
        selectEditBar: () => this.selectEditBar(barIndex)
      };
      actions[action]?.();
    },

    setupDirectRaycasting: function (modelEl) {
      const sceneEl = this.el.sceneEl;
      const raycaster = new THREE.Raycaster();
      const pointer = new THREE.Vector2();
      let lastPointerHandledTime = 0;

      const isCanvasEventTarget = (target) => (
        !target
        || target.tagName === 'CANVAS'
        || target === document.body
        || target === document.documentElement
      );

      const getHitTarget = (clientX, clientY) => {
        const canvas = sceneEl.canvas || document.querySelector('canvas');
        const camera = sceneEl.camera;
        if (!canvas || !camera) return null;

        const rect = canvas.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return null;

        pointer.set(
          ((clientX - rect.left) / rect.width) * 2 - 1,
          -((clientY - rect.top) / rect.height) * 2 + 1
        );
        raycaster.setFromCamera(pointer, camera);

        const padHits = raycaster.intersectObjects(this.padMeshes, false);
        if (padHits.length > 0) {
          return { type: 'pad', target: padHits[0].object.userData?.pad || null };
        }

        const btnHits = raycaster.intersectObjects(this.hardwareButtonMeshes, false);
        if (btnHits.length > 0) {
          const ud = btnHits[0].object.userData || {};
          return { type: 'button', target: ud.action || null, barIndex: ud.barIndex };
        }

        const backBtnEl = document.getElementById('btn-back-studio');
        if (backBtnEl?.object3D && raycaster.intersectObject(backBtnEl.object3D, true).length > 0) {
          return { type: 'backToStudio' };
        }

        return null;
      };

      const handleHit = (hit) => {
        if (!hit) return;
        const now = getTimestamp();

        if (hit.type === 'pad' && hit.target) {
          this.triggerPadInteraction(hit.target);
        } else if (hit.type === 'button') {
          if (now - this.lastBtnTime < SEQUENCER_CONFIG.BUTTON_DEBOUNCE_MS) return;
          this.lastBtnTime = now;
          this.dispatchHardwareAction(hit.target, hit.barIndex);
        }
      };

      const onPointerDown = (evt) => {
        if (!isCanvasEventTarget(evt.target)) return;
        const hit = getHitTarget(evt.clientX, evt.clientY);
        if (hit && hit.type !== 'backToStudio') {
          evt.stopPropagation?.();
          lastPointerHandledTime = getTimestamp();
          handleHit(hit);
        }
      };

      const onPointerMove = (evt) => {
        if (!isCanvasEventTarget(evt.target)) return;
        document.body.style.cursor = getHitTarget(evt.clientX, evt.clientY) ? 'pointer' : 'default';
      };

      // Delegación para punteros láser WebXR (evitando duplicados con pointerdown de escritorio)
      modelEl.classList.add('interactable');
      const onAFrameClick = (evt) => {
        const now = getTimestamp();
        if (now - lastPointerHandledTime < SEQUENCER_CONFIG.POINTER_TO_AFRAME_DEDUP_MS) return;

        const hitMesh = evt.detail?.intersection?.object;
        if (!hitMesh) return;

        if (hitMesh.userData?.pad) {
          this.triggerPadInteraction(hitMesh.userData.pad, evt);
        } else if (hitMesh.userData?.action) {
          if (now - this.lastBtnTime < SEQUENCER_CONFIG.BUTTON_DEBOUNCE_MS) return;
          this.lastBtnTime = now;
          this.dispatchHardwareAction(hitMesh.userData.action, hitMesh.userData.barIndex);
        }
      };

      window.addEventListener('pointerdown', onPointerDown, { passive: false });
      window.addEventListener('pointermove', onPointerMove, { passive: true });
      modelEl.addEventListener('click', onAFrameClick);
      modelEl.addEventListener('touchend', onAFrameClick);

      this.cleanupCallbacks.push(() => {
        window.removeEventListener('pointerdown', onPointerDown);
        window.removeEventListener('pointermove', onPointerMove);
        modelEl.removeEventListener('click', onAFrameClick);
        modelEl.removeEventListener('touchend', onAFrameClick);
      });
    },

    triggerPadInteraction: function (pad, evt) {
      if (!pad) return;
      if (this.playMode === PLAY_MODE.FREE) {
        pad.triggerFreeHit(evt);
      } else {
        pad.onClick(evt);
      }
    },

    onKeyDown: function (evt) {
      const tagName = evt.target?.tagName;
      if (tagName === 'INPUT' || tagName === 'TEXTAREA') return;

      const key = evt.key.toLowerCase();

      // 0. Modal de ayuda (H / ? para alternar, Escape para cerrar)
      if (key === 'h' || key === '?') {
        evt.preventDefault();
        window.toggleHelpModal?.();
        return;
      }
      if (key === 'escape') {
        window.closeHelpModal?.();
        return;
      }
      if (window.isHelpModalOpen?.()) return;

      // 1. Cursores de navegación multi-compás (Edit y Loop)
      if (evt.key === 'ArrowLeft' || evt.key === 'ArrowRight' || evt.key === 'ArrowUp' || evt.key === 'ArrowDown') {
        evt.preventDefault();
        const now = getTimestamp();
        if (now - this.lastArrowNavTime < SEQUENCER_CONFIG.ARROW_NAV_DEBOUNCE_MS) return;
        this.lastArrowNavTime = now;

        const { BAR_COUNT } = SEQUENCER_CONFIG;
        if (evt.key === 'ArrowLeft') {
          this.selectEditBar((this.editBar + BAR_COUNT - 1) % BAR_COUNT);
        } else if (evt.key === 'ArrowRight') {
          this.selectEditBar((this.editBar + 1) % BAR_COUNT);
        } else {
          this.toggleLoopBar(this.editBar);
        }
        return;
      }

      // 2. Controles de modo, transporte, tempo y limpieza
      if (key === 'm') {
        evt.preventDefault();
        this.toggleMode();
        return;
      }
      if (evt.code === 'Space' || key === ' ') {
        evt.preventDefault();
        this.togglePlay();
        return;
      }
      if (key === 'b') {
        evt.preventDefault();
        this.cycleBpm();
        return;
      }
      // Shift+C / Delete / Backspace limpia el compás (C sola dispara Kick T3)
      if (key === 'delete' || key === 'backspace' || (key === 'c' && evt.shiftKey)) {
        evt.preventDefault();
        this.clearPattern();
        return;
      }

      // 3. Teclado isomórfico 4x4
      const coords = this.keyMap.get(key);
      if (coords) {
        evt.preventDefault();
        evt.stopPropagation();
        this.triggerPadInteraction(this.padMatrix.get(coords), evt);
      }
    },

    /* ----------------------------------------------------------------------
       Reloj Métrico y Controles de Transporte (Play / Stop / BPM / Clear)
       ---------------------------------------------------------------------- */

    togglePlay: function () {
      if (this.isSequencerRunning) {
        this.stopPlayback();
      } else {
        this.startPlayback();
      }
    },

    startPlayback: function () {
      if (this.isSequencerRunning) return;
      window.DrumLabAudio?.unlock();

      this.isSequencerRunning = true;
      this.playBar = this.getFirstEnabledBar();
      this.currentStep = -1;
      this.updatePlayButtonVisual(true);
      this.updateBarButtonsVisual();
      this.updateScreenDisplay();

      const stepIntervalMs = (60 / this.data.bpm) * 1000;
      this.onTick();
      this.timerId = setInterval(this.onTick, stepIntervalMs);
    },

    stopPlayback: function () {
      if (!this.isSequencerRunning) return;

      this.isSequencerRunning = false;
      if (this.timerId) {
        clearInterval(this.timerId);
        this.timerId = null;
      }

      this.currentStep = -1;
      this.updateTempoLeds(-1);
      this.updatePlayButtonVisual(false);
      this.updateBarButtonsVisual();
      this.updateScreenDisplay();
    },

    onTick: function () {
      const prevStep = this.currentStep;
      this.currentStep = (this.currentStep + 1) % SEQUENCER_CONFIG.COL_COUNT;

      if (prevStep === SEQUENCER_CONFIG.COL_COUNT - 1 && this.currentStep === 0) {
        this.playBar = this.getNextEnabledBar(this.playBar);
      }

      this.updateTempoLeds(this.currentStep);
      this.updateBarButtonsVisual();
      this.updateScreenDisplay();

      const barPattern = this.patterns[this.playBar];
      if (!barPattern) return;

      const armedState = window.PAD_STATE ? window.PAD_STATE.ARMED : 'ACTIVO_ESPERA';
      for (let row = 0; row < SEQUENCER_CONFIG.ROW_COUNT; row++) {
        if (!barPattern[row][this.currentStep]) continue;

        const pad = this.padMatrix.get(`${row}_${this.currentStep}`);
        if (!pad) continue;

        if (this.playBar === this.editBar) {
          pad.triggerDisparo(armedState);
        } else {
          window.DrumLabAudio?.play(pad.voice);
        }
      }
    },

    cycleBpm: function () {
      this.currentBpmIndex = (this.currentBpmIndex + 1) % this.bpmOptions.length;
      this.data.bpm = this.bpmOptions[this.currentBpmIndex];

      this.flashHardwareButton(this.btnBpmMesh, 0.4);
      this.updateScreenDisplay();
      this.updateHudTelemetry();

      if (this.isSequencerRunning) {
        clearInterval(this.timerId);
        const stepIntervalMs = (60 / this.data.bpm) * 1000;
        this.timerId = setInterval(this.onTick, stepIntervalMs);
      }
    },

    clearPattern: function () {
      const idleState = window.PAD_STATE ? window.PAD_STATE.IDLE : 'INACTIVO';

      for (let r = 0; r < SEQUENCER_CONFIG.ROW_COUNT; r++) {
        for (let c = 0; c < SEQUENCER_CONFIG.COL_COUNT; c++) {
          this.patterns[this.editBar][r][c] = false;
        }
      }

      this.padMatrix.forEach((pad) => pad.setState(idleState));
      this.flashHardwareButton(this.btnClearMesh, 0.4);
      this.updateScreenDisplay();
      this.updateHudTelemetry();
      window.DrumLabAudio?.playUiTone(320, 160, 0.08, 0.15);
    },

    remove: function () {
      if (this.timerId) {
        clearInterval(this.timerId);
        this.timerId = null;
      }

      window.removeEventListener('keydown', this.onKeyDown);
      window.removeEventListener('message', this.onWindowMessage);

      this.cleanupCallbacks.forEach((fn) => fn());
      this.cleanupCallbacks = [];

      this.padMatrix.forEach((pad) => pad.dispose?.());
      this.screenTexture?.dispose();
    }
  });
})();
