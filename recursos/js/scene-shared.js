/**
 * DrumLab VR — Utilidades Compartidas para Escenas WebXR (scene-shared.js)
 *
 * Centraliza las utilidades comunes entre escena-estudio.html y escena-secuenciador.html:
 * - Dibujo vectorial en Canvas 2D (rectángulos redondeados y texturas HiDPI Three.js).
 * - Navegación bidireccional segura hacia la aplicación anfitriona (index.html).
 * - Tono acústico de feedback sin fugas de AudioContext.
 * - Redirección del botón VR de A-Frame al modo pantalla completa en escritorios/móviles.
 * - Conversión de puntero a coordenadas normalizadas (NDC) y resolución de entidades A-Frame.
 */

'use strict';

(() => {
  const NAVIGATION_DEBOUNCE_MS = 500;
  let sharedToneAudioContext = null;
  let lastNavigationTime = 0;

  /**
   * Marca de tiempo de alta precisión con respaldo estándar.
   * @returns {number}
   */
  function getTimestamp() {
    return (typeof performance !== 'undefined' && typeof performance.now === 'function')
      ? performance.now()
      : Date.now();
  }

  /**
   * Traza un rectángulo con esquinas redondeadas en un contexto Canvas 2D.
   */
  function drawRoundedRect(ctx, x, y, width, height, radius) {
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + width, y, x + width, y + height, radius);
    ctx.arcTo(x + width, y + height, x, y + height, radius);
    ctx.arcTo(x, y + height, x, y, radius);
    ctx.arcTo(x, y, x + width, y, radius);
    ctx.closePath();
  }

  /**
   * Crea un conjunto de canvas, contexto 2D y textura Three.js para interfaces diegéticas HiDPI.
   * @param {number} width
   * @param {number} height
   * @returns {{ canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, texture: THREE.CanvasTexture }}
   */
  function createCanvasTexture(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const texture = new THREE.CanvasTexture(canvas);
    texture.anisotropy = 4;
    return { canvas, ctx, texture };
  }

  /**
   * Aplica una textura sobre la malla de una entidad A-Frame (inmediatamente o al cargarse el mesh).
   * @param {HTMLElement} entityEl
   * @param {THREE.Texture} texture
   * @param {Function} onApplied
   */
  function bindMeshTexture(entityEl, texture, onApplied) {
    const apply = () => {
      const mesh = entityEl.getObject3D('mesh');
      if (!mesh) return;
      mesh.material = new THREE.MeshBasicMaterial({
        map: texture,
        side: THREE.DoubleSide
      });
      if (typeof onApplied === 'function') {
        onApplied();
      }
    };

    if (entityEl.getObject3D('mesh')) {
      apply();
    } else {
      entityEl.addEventListener('object3dset', apply);
    }
  }

  /**
   * Obtiene un AudioContext reutilizable (priorizando window.DrumLabAudio si está disponible).
   * Evita crear un AudioContext nuevo en cada clic de navegación.
   * @returns {AudioContext|null}
   */
  function getReusableAudioContext() {
    if (window.DrumLabAudio && typeof window.DrumLabAudio.getContext === 'function') {
      return window.DrumLabAudio.getContext();
    }

    if (sharedToneAudioContext) {
      if (sharedToneAudioContext.state === 'suspended') {
        sharedToneAudioContext.resume().catch(() => {});
      }
      return sharedToneAudioContext;
    }

    const AudioCtxClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtxClass) return null;

    try {
      sharedToneAudioContext = new AudioCtxClass({ latencyHint: 'interactive' });
      return sharedToneAudioContext;
    } catch (err) {
      return null;
    }
  }

  /**
   * Reproduce un tono sutil de confirmación al cambiar de escena.
   * @param {'enter' | 'back'} direction
   */
  function playNavigationChime(direction = 'enter') {
    try {
      const ctx = getReusableAudioContext();
      if (!ctx) return;

      const now = ctx.currentTime;
      const startFreq = direction === 'enter' ? 440 : 660;
      const endFreq = direction === 'enter' ? 880 : 330;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(startFreq, now);
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + 0.08);

      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.11);
    } catch (err) {
      // Fallo silencioso si el audio aún está bloqueado por política del navegador
    }
  }

  /**
   * Solicita a la página anfitriona cambiar a la escena indicada (con debounce integrado
   * y respaldo de navegación directa si la escena se abre de forma independiente).
   * @param {1 | 2} targetScene
   * @param {string} fallbackUrl
   * @param {'enter' | 'back'} [chimeDirection]
   * @returns {boolean} True si la navegación fue disparada
   */
  function navigateToScene(targetScene, fallbackUrl, chimeDirection) {
    const now = getTimestamp();
    if (now - lastNavigationTime < NAVIGATION_DEBOUNCE_MS) {
      return false;
    }
    lastNavigationTime = now;

    if (chimeDirection) {
      playNavigationChime(chimeDirection);
    }

    if (window.parent && window.parent !== window) {
      try {
        if (typeof window.parent.cambiarEscena === 'function') {
          window.parent.cambiarEscena(targetScene);
          return true;
        }
      } catch (err) {
        // Fallback a postMessage si el acceso directo al padre está restringido
      }

      try {
        window.parent.postMessage({ action: 'cambiarEscena', escena: targetScene }, '*');
        return true;
      } catch (err) {
        // Continúa al fallback de navegación directa
      }
    }

    window.location.href = fallbackUrl;
    return true;
  }

  /**
   * Convierte coordenadas de pantalla a coordenadas normalizadas WebGL [-1, 1].
   * @param {HTMLCanvasElement} canvas
   * @param {number} clientX
   * @param {number} clientY
   * @param {THREE.Vector2} targetVector
   * @returns {boolean}
   */
  function getNormalizedPointerCoords(canvas, clientX, clientY, targetVector) {
    if (!canvas) return false;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;

    targetVector.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    targetVector.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    return true;
  }

  /**
   * Recorre la jerarquía ascendente de un Object3D para recuperar su entidad A-Frame asociada.
   * @param {THREE.Object3D} object3D
   * @returns {HTMLElement|null}
   */
  function resolveEntityFromObject3D(object3D) {
    let current = object3D;
    while (current) {
      if (current.el) return current.el;
      current = current.parent;
    }
    return null;
  }

  /**
   * En escritorio o móvil sin visor WebXR real, redirige el botón VR de A-Frame
   * al modo pantalla completa (o visor expandido en iOS) de la aplicación anfitriona.
   */
  function setupVrButtonFullscreenRedirect() {
    let isImmersiveVrSupported = false;

    if (navigator.xr && typeof navigator.xr.isSessionSupported === 'function') {
      navigator.xr.isSessionSupported('immersive-vr')
        .then((supported) => { isImmersiveVrSupported = Boolean(supported); })
        .catch(() => {});
    }

    document.addEventListener('click', (event) => {
      if (window.parent === window || isImmersiveVrSupported) return;
      const vrBtn = event.target?.closest?.('.a-enter-vr-button, .a-enter-ar-button');
      if (!vrBtn) return;

      event.preventDefault();
      event.stopPropagation();
      window.parent.postMessage({ action: 'toggleFullscreen' }, '*');
    }, true);
  }

  /**
   * Muestra un elemento HUD únicamente cuando la escena está en modo standalone,
   * pantalla completa nativa o visor expandido CSS (iOS).
   * @param {HTMLElement|null} element
   */
  function bindFullscreenVisibility(element) {
    if (!element) return;

    let isParentExpanded = false;

    const syncVisibility = () => {
      const isStandalone = (window.self === window.top);
      let isParentFullscreen = false;
      let isParentBodyExpanded = false;
      try {
        const parentDoc = window.parent?.document;
        isParentFullscreen = Boolean(parentDoc?.fullscreenElement || parentDoc?.webkitFullscreenElement);
        isParentBodyExpanded = Boolean(parentDoc?.body?.classList?.contains('is-viewer-expanded'));
      } catch (err) {
        // Ignorar si el documento padre es cross-origin
      }

      const isSelfFullscreen = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
      const shouldShow = isStandalone || isSelfFullscreen || isParentFullscreen || isParentExpanded || isParentBodyExpanded;
      element.classList.toggle('is-visible', shouldShow);
    };

    syncVisibility();
    document.addEventListener('fullscreenchange', syncVisibility);
    document.addEventListener('webkitfullscreenchange', syncVisibility);

    window.addEventListener('message', (event) => {
      if (event.data && event.data.type === 'drumlab:expanded-state') {
        isParentExpanded = Boolean(event.data.expanded);
        syncVisibility();
      }
    });

    try {
      window.parent?.document?.addEventListener('fullscreenchange', syncVisibility);
      window.parent?.document?.addEventListener('webkitfullscreenchange', syncVisibility);
    } catch (err) {
      // Ignorar si el documento padre es cross-origin
    }
  }

  window.DrumLabSceneUtils = Object.freeze({
    getTimestamp,
    drawRoundedRect,
    createCanvasTexture,
    bindMeshTexture,
    playNavigationChime,
    navigateToScene,
    getNormalizedPointerCoords,
    resolveEntityFromObject3D,
    setupVrButtonFullscreenRedirect,
    bindFullscreenVisibility
  });
})();
