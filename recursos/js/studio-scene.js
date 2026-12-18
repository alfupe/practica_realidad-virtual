/**
 * DrumLab VR — Escena 1: Estudio de Producción (studio-scene.js)
 *
 * Responsabilidades:
 * - Filtrado y centrado del modelo 3D Maschine MK3 (maschine-studio-model).
 * - Interfaces diegéticas HiDPI CanvasTexture: monitor DAW, monitores de vídeo y atril 3D.
 * - Navegación espacial 3D hacia el Secuenciador 4x4 (Escena 2) y puente de vídeos YouTube.
 * - Raycasting unificado (ratón, táctil y mandos WebXR) con filtro anti-arrastre y antirebote.
 */

'use strict';

(() => {
  const Utils = window.DrumLabSceneUtils;

  const MASCHINE_VISIBLE_MESHES = new Set(['Object_6', 'Object_8', 'Object_10', 'Object_12', 'Object_14']);
  const MASCHINE_STUDIO_OFFSET = Object.freeze({ x: 0, y: -3.835, z: 0.636 });

  const CLICK_DRAG_THRESHOLD_PX = 8;
  const CLICK_MAX_DURATION_MS = 600;
  const ACTION_DEBOUNCE_MS = 350;

  const OFFICIAL_MASCHINE_URL = 'https://www.native-instruments.com/es/products/maschine/production-systems/maschine/';

  const DAW_PREVIEW_TRACKS = Object.freeze([
    { name: '01 CRASH',  color: '#f59e0b', hits: [1, 0, 0, 0, 0, 0, 0, 0] },
    { name: '02 HI-HAT', color: '#22c55e', hits: [1, 1, 1, 1, 1, 1, 1, 1] },
    { name: '03 SNARE',  color: '#38bdf8', hits: [0, 0, 1, 0, 0, 0, 1, 0] },
    { name: '04 KICK',   color: '#ec4899', hits: [1, 0, 0, 1, 1, 0, 0, 0] }
  ]);

  /**
   * 1. Componente maschine-studio-model
   * Mantiene únicamente las mallas físicas del hardware Maschine MK3 y lo apoya sobre la mesa.
   */
  AFRAME.registerComponent('maschine-studio-model', {
    init: function () {
      const applyModelSetup = () => {
        const rootMesh = this.el.getObject3D('mesh');
        if (!rootMesh) return;

        rootMesh.traverse((child) => {
          if (!child.isMesh) return;
          const isHardwarePart = MASCHINE_VISIBLE_MESHES.has(child.name);
          child.visible = isHardwarePart;
          if (isHardwarePart && child.material) {
            child.material.side = THREE.DoubleSide;
          }
        });

        rootMesh.position.set(
          MASCHINE_STUDIO_OFFSET.x,
          MASCHINE_STUDIO_OFFSET.y,
          MASCHINE_STUDIO_OFFSET.z
        );
      };

      if (this.el.getObject3D('mesh')) {
        applyModelSetup();
      } else {
        this.el.addEventListener('model-loaded', applyModelSetup);
      }
    }
  });

  /**
   * 2. Componente daw-screen-ui
   * Monitor frontal del estudio renderizado en Canvas HiDPI (1024x560) con vista previa rítmica.
   */
  AFRAME.registerComponent('daw-screen-ui', {
    init: function () {
      const surface = Utils.createCanvasTexture(1024, 560);
      this.canvas = surface.canvas;
      this.ctx = surface.ctx;
      this.texture = surface.texture;
      this.isHovered = false;

      Utils.bindMeshTexture(this.el, this.texture, () => this.draw());

      this.el.addEventListener('mouseenter', () => {
        this.isHovered = true;
        this.draw();
      });
      this.el.addEventListener('mouseleave', () => {
        this.isHovered = false;
        this.draw();
      });
    },

    draw: function () {
      const { ctx, canvas } = this;
      const W = canvas.width;
      const H = canvas.height;

      // Fondo oscuro del DAW (Zinc/Grafito)
      const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
      bgGrad.addColorStop(0, '#141418');
      bgGrad.addColorStop(1, '#0a0a0d');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, W, H);

      // Cabecera del DAW
      ctx.fillStyle = '#0e0e11';
      ctx.fillRect(0, 0, W, 64);
      ctx.strokeStyle = '#27272f';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, 64);
      ctx.lineTo(W, 64);
      ctx.stroke();

      // Piloto LED y título
      ctx.fillStyle = '#10b981';
      ctx.beginPath();
      ctx.arc(36, 32, 6, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#f4f4f5';
      ctx.font = 'bold 22px "Outfit", system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('DRUMLAB VR', 56, 32);

      ctx.fillStyle = '#92929c';
      ctx.font = '600 18px "JetBrains Mono", monospace';
      ctx.fillText('// STUDIO WORKSPACE', 208, 33);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#f09545';
      ctx.font = 'bold 18px "JetBrains Mono", monospace';
      ctx.fillText('120 BPM  ·  4/4  ·  4 BARS', W - 32, 32);

      // Vista previa de las 4 pistas rítmicas
      const gridX = 44;
      const gridY = 98;
      const labelW = 148;
      const cellW = (W - 88 - labelW - 56) / 8;
      const rowH = 48;

      DAW_PREVIEW_TRACKS.forEach((track, rowIdx) => {
        const y = gridY + rowIdx * (rowH + 10);

        Utils.drawRoundedRect(ctx, gridX, y, labelW, rowH, 6);
        ctx.fillStyle = '#141418';
        ctx.fill();
        ctx.strokeStyle = '#27272f';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        ctx.fillStyle = track.color;
        ctx.fillRect(gridX + 6, y + 10, 4, rowH - 20);

        ctx.fillStyle = '#f4f4f5';
        ctx.font = 'bold 16px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.fillText(track.name, gridX + 20, y + rowH / 2 + 1);

        track.hits.forEach((hit, colIdx) => {
          const cx = gridX + labelW + 14 + colIdx * (cellW + 6);
          Utils.drawRoundedRect(ctx, cx, y, cellW, rowH, 6);
          if (hit) {
            ctx.fillStyle = `${track.color}33`;
            ctx.fill();
            ctx.strokeStyle = track.color;
            ctx.lineWidth = 1.5;
            ctx.stroke();
          } else {
            ctx.fillStyle = '#0a0a0d';
            ctx.fill();
            ctx.strokeStyle = '#27272f';
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        });
      });

      // Barra de lanzamiento del secuenciador
      const btnW = 540;
      const btnH = 86;
      const btnX = (W - btnW) / 2;
      const btnY = H - btnH - 42;

      Utils.drawRoundedRect(ctx, btnX, btnY, btnW, btnH, 12);
      const btnGrad = ctx.createLinearGradient(btnX, btnY, btnX + btnW, btnY + btnH);
      if (this.isHovered) {
        btnGrad.addColorStop(0, '#e07a22');
        btnGrad.addColorStop(1, '#c26114');
      } else {
        btnGrad.addColorStop(0, '#1e1e25');
        btnGrad.addColorStop(1, '#141418');
      }
      ctx.fillStyle = btnGrad;
      ctx.fill();

      ctx.strokeStyle = this.isHovered ? '#f7b377' : '#e07a22';
      ctx.lineWidth = this.isHovered ? 3 : 2;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.fillStyle = this.isHovered ? '#141418' : '#f4f4f5';
      ctx.font = 'bold 24px "Outfit", system-ui, -apple-system, sans-serif';
      ctx.fillText('ABRIR SECUENCIADOR 4×4  ›', W / 2, btnY + 33);

      ctx.fillStyle = this.isHovered ? '#1e1e25' : '#a1a1aa';
      ctx.font = '500 15px "Outfit", system-ui, -apple-system, sans-serif';
      ctx.fillText('Haz clic aquí o pulsa directamente sobre la Maschine MK3', W / 2, btnY + 61);

      this.texture.needsUpdate = true;
    }
  });

  /**
   * 3. Componente studio-navigator
   * Navega al Secuenciador (Escena 2) cuando se pulsa una entidad 3D del estudio.
   */
  AFRAME.registerComponent('studio-navigator', {
    schema: {
      targetUrl: { type: 'string', default: 'escena-secuenciador.html' }
    },

    init: function () {
      const targetUrl = this.data.targetUrl;

      this.navigate = (evt) => {
        if (evt && evt.stopPropagation) evt.stopPropagation();
        Utils.navigateToScene(2, targetUrl, 'enter');
      };

      this.el.addEventListener('click', this.navigate);
      this.el.addEventListener('touchend', this.navigate);
      this.el.addEventListener('mouseenter', () => { document.body.style.cursor = 'pointer'; });
      this.el.addEventListener('mouseleave', () => { document.body.style.cursor = 'default'; });
    }
  });

  /**
   * 4. Componente video-monitor-screen
   * Pantalla diegética 3D con miniatura ligera que solicita abrir el modal <dialog> de YouTube.
   */
  AFRAME.registerComponent('video-monitor-screen', {
    schema: {
      videoId: { type: 'string', default: '' },
      title: { type: 'string', default: '' },
      tag: { type: 'string', default: 'VÍDEO OFICIAL' },
      thumbSrc: { type: 'string', default: '' }
    },

    init: function () {
      const surface = Utils.createCanvasTexture(640, 360);
      this.canvas = surface.canvas;
      this.ctx = surface.ctx;
      this.texture = surface.texture;
      this.isHovered = false;
      this.lastOpenTime = 0;

      this.thumbImg = new Image();
      this.thumbLoaded = false;
      this.thumbImg.onload = () => {
        this.thumbLoaded = true;
        this.draw();
      };
      if (this.data.thumbSrc) {
        this.thumbImg.src = this.data.thumbSrc;
      }

      Utils.bindMeshTexture(this.el, this.texture, () => this.draw());

      this.el.addEventListener('click', (evt) => {
        if (evt && evt.stopPropagation) evt.stopPropagation();
        this.openVideo();
      });

      this.el.addEventListener('mouseenter', () => {
        this.isHovered = true;
        document.body.style.cursor = 'pointer';
        this.draw();
      });

      this.el.addEventListener('mouseleave', () => {
        this.isHovered = false;
        document.body.style.cursor = 'default';
        this.draw();
      });

      this.draw();
    },

    openVideo: function () {
      const now = Utils.getTimestamp();
      if (now - this.lastOpenTime < ACTION_DEBOUNCE_MS) return;
      this.lastOpenTime = now;

      const message = {
        type: 'drumlab:open-video',
        videoId: this.data.videoId,
        title: this.data.title
      };

      if (window.parent && window.parent !== window) {
        window.parent.postMessage(message, '*');
      } else {
        window.postMessage(message, '*');
      }
    },

    draw: function () {
      const { ctx, canvas } = this;
      const W = canvas.width;
      const H = canvas.height;

      ctx.fillStyle = '#050914';
      ctx.fillRect(0, 0, W, H);

      if (this.thumbLoaded) {
        ctx.drawImage(this.thumbImg, 0, 0, W, H);
        const overlay = ctx.createLinearGradient(0, 0, 0, H);
        overlay.addColorStop(0, 'rgba(5, 9, 20, 0.45)');
        overlay.addColorStop(0.65, 'rgba(5, 9, 20, 0.35)');
        overlay.addColorStop(1, 'rgba(5, 9, 20, 0.92)');
        ctx.fillStyle = overlay;
        ctx.fillRect(0, 0, W, H);
      }

      ctx.strokeStyle = this.isHovered ? '#38bdf8' : 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = this.isHovered ? 8 : 4;
      ctx.strokeRect(4, 4, W - 8, H - 8);

      ctx.fillStyle = this.isHovered ? '#38bdf8' : '#e2e8f0';
      ctx.font = 'bold 15px monospace';
      ctx.textAlign = 'left';
      ctx.fillText(`▶ ${this.data.tag}`, 20, 32);

      // Botón central Play
      const cx = W / 2;
      const cy = H / 2 - 8;
      const btnR = this.isHovered ? 38 : 32;

      ctx.beginPath();
      ctx.arc(cx, cy, btnR + 8, 0, Math.PI * 2);
      ctx.fillStyle = this.isHovered ? 'rgba(56, 189, 248, 0.45)' : 'rgba(0, 0, 0, 0.4)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(cx, cy, btnR, 0, Math.PI * 2);
      ctx.fillStyle = this.isHovered ? '#0284c7' : 'rgba(15, 23, 42, 0.88)';
      ctx.fill();
      ctx.strokeStyle = this.isHovered ? '#38bdf8' : '#ffffff';
      ctx.lineWidth = 3;
      ctx.stroke();

      ctx.beginPath();
      const triSize = this.isHovered ? 16 : 13;
      ctx.moveTo(cx - triSize * 0.6, cy - triSize);
      ctx.lineTo(cx + triSize * 1.1, cy);
      ctx.lineTo(cx - triSize * 0.6, cy + triSize);
      ctx.closePath();
      ctx.fillStyle = '#ffffff';
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 20px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(this.data.title, W / 2, H - 42);

      ctx.fillStyle = this.isHovered ? '#7dd3fc' : '#94a3b8';
      ctx.font = '14px system-ui, -apple-system, sans-serif';
      ctx.fillText(
        this.isHovered ? 'Clic para reproducir en pantalla completa ›' : 'Pulsa para ver demostración oficial',
        W / 2,
        H - 18
      );

      this.texture.needsUpdate = true;
    }
  });

  /**
   * 5. Componente studio-stand-ui
   * Atril interactivo lateral derecho con tres accesos: Web Oficial, Guía Rítmica y Secuenciador.
   */
  AFRAME.registerComponent('studio-stand-ui', {
    init: function () {
      const surface = Utils.createCanvasTexture(512, 640);
      this.canvas = surface.canvas;
      this.ctx = surface.ctx;
      this.texture = surface.texture;
      this.hoveredIndex = -1;
      this.lastClickTime = 0;

      const navigateSatellitePage = (relativePage) => {
        const targetUrl = new URL(relativePage, window.location.href).href;
        if (window.parent && window.parent !== window) {
          try {
            window.parent.location.href = targetUrl;
            return;
          } catch (err) {
            // Fallback a ventana actual si el acceso al padre está restringido
          }
        }
        window.location.href = targetUrl;
      };

      this.buttons = [
        {
          id: 'web',
          title: 'WEB OFICIAL MASCHINE',
          sub: 'Especificaciones y hardware NI ↗',
          color: '#0284c7',
          yMin: 130,
          yMax: 250,
          action: () => {
            window.open(OFFICIAL_MASCHINE_URL, '_blank', 'noopener,noreferrer');
          }
        },
        {
          id: 'guide',
          title: 'GUÍA RÍTMICA 4/4',
          sub: 'Didáctica del compás cuaternario ›',
          color: '#10b981',
          yMin: 270,
          yMax: 390,
          action: () => navigateSatellitePage('guia-ritmica.html')
        },
        {
          id: 'licenses',
          title: 'LICENCIAS Y ATRIBUCIÓN',
          sub: 'Propiedad intelectual y activos ›',
          color: '#f59e0b',
          yMin: 410,
          yMax: 530,
          action: () => navigateSatellitePage('licencias.html')
        }
      ];

      Utils.bindMeshTexture(this.el, this.texture, () => this.draw());

      this.el.addEventListener('click', (evt) => {
        this.handleClick(evt.detail?.intersection?.uv);
      });

      this.el.addEventListener('mouseleave', () => {
        this.setHoveredIndex(-1);
      });

      this.draw();
    },

    getButtonIndexFromUV: function (uv) {
      if (!uv) return -1;
      const canvasY = (1 - uv.y) * this.canvas.height;
      return this.buttons.findIndex((btn) => canvasY >= btn.yMin && canvasY <= btn.yMax);
    },

    setHoveredIndex: function (index) {
      if (this.hoveredIndex === index) return;
      this.hoveredIndex = index;
      this.draw();
    },

    handleClick: function (uv) {
      const now = Utils.getTimestamp();
      if (now - this.lastClickTime < ACTION_DEBOUNCE_MS) return;

      const idx = this.getButtonIndexFromUV(uv);
      if (idx >= 0 && this.buttons[idx]) {
        this.lastClickTime = now;
        this.buttons[idx].action();
      }
    },

    draw: function () {
      const { ctx, canvas } = this;
      const W = canvas.width;
      const H = canvas.height;

      ctx.fillStyle = '#0b1120';
      ctx.fillRect(0, 0, W, H);

      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, W, 100);
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 2;
      ctx.strokeRect(2, 2, W - 4, H - 4);

      ctx.fillStyle = '#38bdf8';
      ctx.font = 'bold 24px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('RECURSOS & ENLACES', W / 2, 45);

      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 15px monospace';
      ctx.fillText('MASCHINE MK3 · ECOSYSTEM', W / 2, 75);

      const btnYCoords = [135, 275, 415];
      const btnH = 115;
      const btnW = W - 40;
      const btnX = 20;

      this.buttons.forEach((btn, idx) => {
        const y = btnYCoords[idx];
        const isHover = (this.hoveredIndex === idx);

        Utils.drawRoundedRect(ctx, btnX, y, btnW, btnH, 12);
        ctx.fillStyle = isHover ? 'rgba(30, 41, 59, 0.95)' : 'rgba(15, 23, 42, 0.85)';
        ctx.fill();

        ctx.strokeStyle = isHover ? btn.color : 'rgba(255, 255, 255, 0.15)';
        ctx.lineWidth = isHover ? 3 : 1.5;
        ctx.stroke();

        ctx.fillStyle = btn.color;
        Utils.drawRoundedRect(ctx, btnX + 4, y + 8, 8, btnH - 16, 4);
        ctx.fill();

        ctx.fillStyle = isHover ? '#ffffff' : '#f1f5f9';
        ctx.font = 'bold 20px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(btn.title, btnX + 26, y + 48);

        ctx.fillStyle = isHover ? '#cbd5e1' : '#94a3b8';
        ctx.font = '14px system-ui, -apple-system, sans-serif';
        ctx.fillText(btn.sub, btnX + 26, y + 82);
      });

      ctx.fillStyle = '#64748b';
      ctx.font = '500 14px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('• WebXR Native Instruments •', W / 2, H - 25);

      this.texture.needsUpdate = true;
    }
  });

  /**
   * 6. Orquestador de interacciones DOM y raycasting directo de la Escena 1
   */
  function initStudioSceneInteractions() {
    const sceneEl = document.querySelector('a-scene');
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();

    const INTERACTABLE_IDS = [
      'daw-screen',
      'drumpad-hitbox',
      'video-monitor-left',
      'video-monitor-right',
      'studio-stand'
    ];

    const navigateToSequencer = () => Utils.navigateToScene(2, 'escena-secuenciador.html', 'enter');
    window.triggerNavigationGlobal = navigateToSequencer;

    Utils.bindFullscreenVisibility(document.getElementById('studioHudTopbar'));
    Utils.setupVrButtonFullscreenRedirect();

    const btnHudEnter = document.getElementById('btnHudEnter');
    if (btnHudEnter) {
      const onHudEnter = (event) => {
        event.preventDefault();
        event.stopPropagation();
        navigateToSequencer();
      };
      btnHudEnter.addEventListener('click', onHudEnter);
      btnHudEnter.addEventListener('touchend', onHudEnter, { passive: false });
    }

    const raycastStudioTargets = (clientX, clientY) => {
      if (!sceneEl || !sceneEl.camera) return null;
      const canvas = sceneEl.canvas || document.querySelector('canvas');
      if (!Utils.getNormalizedPointerCoords(canvas, clientX, clientY, pointer)) {
        return null;
      }

      if (sceneEl.object3D) {
        sceneEl.object3D.updateMatrixWorld(true);
      }
      raycaster.setFromCamera(pointer, sceneEl.camera);

      const interactables = INTERACTABLE_IDS
        .map((id) => document.getElementById(id)?.object3D)
        .filter(Boolean);

      const hits = raycaster.intersectObjects(interactables, true);
      if (hits.length === 0) return null;

      return {
        hit: hits[0],
        entity: Utils.resolveEntityFromObject3D(hits[0].object)
      };
    };

    const clearStandHover = () => {
      const standEl = document.getElementById('studio-stand');
      standEl?.components?.['studio-stand-ui']?.setHoveredIndex(-1);
    };

    // Distinguir clic intencionado de arrastre de cámara (look-controls)
    let pointerDownSnapshot = null;

    window.addEventListener('pointerdown', (event) => {
      pointerDownSnapshot = { x: event.clientX, y: event.clientY, time: Utils.getTimestamp() };
    }, { passive: true });

    window.addEventListener('pointerup', (event) => {
      if (!pointerDownSnapshot) return;
      const dx = event.clientX - pointerDownSnapshot.x;
      const dy = event.clientY - pointerDownSnapshot.y;
      const dt = Utils.getTimestamp() - pointerDownSnapshot.time;
      pointerDownSnapshot = null;

      if (Math.hypot(dx, dy) > CLICK_DRAG_THRESHOLD_PX || dt > CLICK_MAX_DURATION_MS) return;
      if (event.target?.closest?.('.hud-topbar')) return;

      const result = raycastStudioTargets(event.clientX, event.clientY);
      if (!result) return;

      const { entity, hit } = result;
      const videoComp = entity?.components?.['video-monitor-screen'];
      if (videoComp) {
        videoComp.openVideo();
        return;
      }

      const standComp = entity?.components?.['studio-stand-ui'];
      if (standComp) {
        standComp.handleClick(hit.uv);
        return;
      }

      navigateToSequencer();
    });

    window.addEventListener('pointermove', (event) => {
      const result = raycastStudioTargets(event.clientX, event.clientY);
      if (!result) {
        document.body.style.cursor = 'default';
        clearStandHover();
        return;
      }

      document.body.style.cursor = 'pointer';
      const standComp = result.entity?.components?.['studio-stand-ui'];
      if (standComp) {
        standComp.setHoveredIndex(standComp.getButtonIndexFromUV(result.hit.uv));
      } else {
        clearStandHover();
      }
    }, { passive: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initStudioSceneInteractions);
  } else {
    initStudioSceneInteractions();
  }
})();
