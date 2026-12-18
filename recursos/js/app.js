/**
 * DrumLab VR — Orquestador de Aplicación y Visor WebXR (app.js)
 *
 * Asignatura: Realidad Virtual (Semestre 2627/1) — Grado en Multimedia (UOC)
 * Estudiante: Alex Fuentes (alfupe@uoc.edu)
 *
 * Arquitectura modular (Principio de Responsabilidad Única):
 * 1. SceneNavigationController: Alternancia de vistas 3D, accesibilidad ARIA y telemetría.
 * 2. ViewerActionsController: Pantalla completa nativa, visor expandido (iOS) y recarga.
 * 3. KeyboardBridgeController: Enrutamiento isomórfico de teclado hacia la Escena 2 activa.
 * 4. UrlHistoryManager: Enlaces profundos (?escena=2) y sincronización con History API.
 * 5. SpatialMessagingBridge: Mensajería postMessage con escenas hijas.
 * 6. VideoModalController: Modal nativo <dialog> de YouTube con limpieza de iframe y pausa de audio.
 */

'use strict';

const SCENE_CONFIG = Object.freeze({
  STUDIO: 1,
  SEQUENCER: 2,
  PARAM_KEY: 'escena',
  LABELS: Object.freeze({
    1: 'ESCENA 1 · ESTUDIO DE PRODUCCIÓN',
    2: 'ESCENA 2 · SECUENCIADOR 4×4 OPERATIVO'
  })
});

const SEQUENCER_SHORTCUT_KEYS = new Set([
  'arrowleft', 'arrowright', 'arrowup', 'arrowdown', ' ',
  '1', '2', '3', '4', 'q', 'w', 'e', 'r', 'a', 's', 'd', 'f', 'z', 'x', 'c', 'v',
  'b', 'm', 'h', '?', 'delete', 'backspace', 'escape'
]);

const YOUTUBE_VIDEO_ID_PATTERN = /^[a-zA-Z0-9_-]{11}$/;
const FULLSCREEN_FALLBACK_DELAY_MS = 250;

/**
 * Sale del modo pantalla completa nativo si el navegador lo tiene activo.
 */
function exitNativeFullscreen() {
  try {
    if (document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    } else if (document.webkitExitFullscreen) {
      document.webkitExitFullscreen();
    }
  } catch (err) {
    // Ignorar errores de transición de fullscreen en navegadores restrictivos
  }
}

/**
 * Detecta dispositivos iOS/iPadOS donde requestFullscreen sobre contenedores no está soportado.
 * @returns {boolean}
 */
function isIOSDevice() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

/**
 * 1. Controlador de navegación y visibilidad entre las escenas WebXR
 */
class SceneNavigationController {
  constructor() {
    this.container1 = document.getElementById('contenedor-1');
    this.container2 = document.getElementById('contenedor-2');
    this.button1 = document.getElementById('btn-scene1');
    this.button2 = document.getElementById('btn-scene2');
    this.frame1 = document.getElementById('frame-scene1');
    this.frame2 = document.getElementById('frame-scene2');
    this.sceneLabel = document.getElementById('current-scene-label');
    this.activeScene = SCENE_CONFIG.STUDIO;

    this.initEventListeners();
  }

  initEventListeners() {
    this.button1?.addEventListener('click', () => this.switchScene(SCENE_CONFIG.STUDIO));
    this.button2?.addEventListener('click', () => this.switchScene(SCENE_CONFIG.SEQUENCER));

    // Navegación por teclado WCAG para patrón ARIA tablist
    const tabs = [this.button1, this.button2].filter(Boolean);
    tabs.forEach((tab, idx) => {
      tab.setAttribute('tabindex', idx === 0 ? '0' : '-1');
      tab.addEventListener('keydown', (event) => {
        const targetIdx = this.resolveNextTabIndex(event.key, idx, tabs.length);
        if (targetIdx === null) return;

        event.preventDefault();
        const targetScene = (targetIdx === 0) ? SCENE_CONFIG.STUDIO : SCENE_CONFIG.SEQUENCER;
        this.switchScene(targetScene);
        tabs[targetIdx].focus();
      });
    });
  }

  resolveNextTabIndex(key, currentIndex, tabCount) {
    if (key === 'ArrowRight' || key === 'ArrowDown') return (currentIndex + 1) % tabCount;
    if (key === 'ArrowLeft' || key === 'ArrowUp') return (currentIndex - 1 + tabCount) % tabCount;
    if (key === 'Home') return 0;
    if (key === 'End') return tabCount - 1;
    return null;
  }

  /**
   * Conmuta la escena activa actualizando contenedores, estados ARIA, foco e historial URL.
   * @param {number} sceneNumber
   * @param {boolean} [updateHistory=true]
   */
  switchScene(sceneNumber, updateHistory = true) {
    if (sceneNumber !== SCENE_CONFIG.STUDIO && sceneNumber !== SCENE_CONFIG.SEQUENCER) {
      return;
    }

    this.activeScene = sceneNumber;
    const isStudio = (sceneNumber === SCENE_CONFIG.STUDIO);

    // Si un iframe interno posee el Top Layer de fullscreen, liberarlo antes de ocultarlo
    const fsElement = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsElement && fsElement.tagName === 'IFRAME') {
      exitNativeFullscreen();
    }

    this.container1?.classList.toggle('active', isStudio);
    this.container2?.classList.toggle('active', !isStudio);

    this.updateTabAttributes(this.button1, isStudio);
    this.updateTabAttributes(this.button2, !isStudio);

    if (this.sceneLabel) {
      this.sceneLabel.textContent = SCENE_CONFIG.LABELS[sceneNumber] || '';
    }

    const activeFrame = this.getActiveIframe();
    if (activeFrame?.contentWindow) {
      try {
        activeFrame.contentWindow.dispatchEvent(new Event('resize'));
        activeFrame.contentWindow.focus();
      } catch (err) {
        console.debug('Aviso al enfocar marco de escena:', err);
      }
    }

    if (updateHistory && window.history && typeof window.history.pushState === 'function') {
      const url = new URL(window.location.href);
      url.searchParams.set(SCENE_CONFIG.PARAM_KEY, String(sceneNumber));
      window.history.pushState({ escena: sceneNumber }, '', url);
    }
  }

  updateTabAttributes(buttonEl, isSelected) {
    if (!buttonEl) return;
    buttonEl.classList.toggle('active', isSelected);
    buttonEl.setAttribute('aria-selected', isSelected ? 'true' : 'false');
    buttonEl.setAttribute('tabindex', isSelected ? '0' : '-1');
  }

  /**
   * Retorna el iframe de la escena visible actualmente.
   * @returns {HTMLIFrameElement|null}
   */
  getActiveIframe() {
    return (this.activeScene === SCENE_CONFIG.STUDIO) ? this.frame1 : this.frame2;
  }
}

/**
 * 2. Controlador de acciones sobre el marco del visor (Pantalla completa y Recarga)
 */
class ViewerActionsController {
  constructor(navigationController) {
    this.navigation = navigationController;
    this.viewerEl = document.querySelector('.page__viewer');
    this.btnFullscreen = document.getElementById('btn-fullscreen');
    this.btnReload = document.getElementById('btn-reload');
    this.isExpanded = false;
    this.exitExpandedBtn = null;

    this.init();
  }

  init() {
    this.btnFullscreen?.addEventListener('click', () => this.toggleFullscreen());
    this.btnReload?.addEventListener('click', () => this.reloadActiveScene());

    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.isExpanded) {
        this.setExpandedMode(false);
      }
    });

    const onNativeFullscreenChange = () => this.syncFullscreenState();
    document.addEventListener('fullscreenchange', onNativeFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onNativeFullscreenChange);
  }

  isNativeFullscreen() {
    return Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  }

  syncFullscreenState() {
    const isActive = this.isNativeFullscreen() || this.isExpanded;
    this.btnFullscreen?.setAttribute('aria-pressed', isActive ? 'true' : 'false');

    [this.navigation.frame1, this.navigation.frame2].forEach((frame) => {
      if (!frame?.contentWindow) return;
      try {
        frame.contentWindow.postMessage({ type: 'drumlab:expanded-state', expanded: isActive }, '*');
        frame.contentWindow.dispatchEvent(new Event('resize'));
      } catch (err) {
        // Ignorar errores de comunicación si el iframe aún está cargando
      }
    });
  }

  /**
   * Activa el modo pantalla completa nativo sobre `.page__viewer` (que aloja ambas escenas)
   * o recurre al Visor Expandido CSS (100dvh) en iOS/Safari o navegadores sin Fullscreen API.
   */
  toggleFullscreen() {
    if (this.isNativeFullscreen()) {
      exitNativeFullscreen();
      return;
    }

    if (this.isExpanded) {
      this.setExpandedMode(false);
      return;
    }

    const targetEl = this.viewerEl || this.navigation.getActiveIframe();
    if (!targetEl) return;

    const canNativeFullscreen = Boolean(
      document.fullscreenEnabled !== false
      && (targetEl.requestFullscreen || targetEl.webkitRequestFullscreen)
    );

    if (canNativeFullscreen && !isIOSDevice()) {
      const scheduleFallback = () => {
        window.setTimeout(() => {
          if (!this.isNativeFullscreen() && !this.isExpanded) {
            this.setExpandedMode(true);
          }
        }, FULLSCREEN_FALLBACK_DELAY_MS);
      };

      if (targetEl.requestFullscreen) {
        targetEl.requestFullscreen().catch(() => this.setExpandedMode(true));
        scheduleFallback();
        return;
      }

      if (targetEl.webkitRequestFullscreen) {
        try {
          targetEl.webkitRequestFullscreen();
          scheduleFallback();
          return;
        } catch (err) {
          // Continúa al fallback CSS
        }
      }
    }

    this.setExpandedMode(true);
  }

  setExpandedMode(expanded) {
    this.isExpanded = Boolean(expanded);
    document.body.classList.toggle('is-viewer-expanded', this.isExpanded);

    if (this.isExpanded && !this.exitExpandedBtn) {
      this.exitExpandedBtn = document.createElement('button');
      this.exitExpandedBtn.id = 'btn-exit-expanded';
      this.exitExpandedBtn.type = 'button';
      this.exitExpandedBtn.className = 'btn-exit-expanded';
      this.exitExpandedBtn.setAttribute('aria-label', 'Salir de pantalla expandida');
      this.exitExpandedBtn.textContent = '✕ Salir';
      this.exitExpandedBtn.addEventListener('click', () => this.setExpandedMode(false));
      document.body.appendChild(this.exitExpandedBtn);
    }

    this.exitExpandedBtn?.classList.toggle('is-visible', this.isExpanded);
    this.syncFullscreenState();
  }

  reloadActiveScene() {
    const iframe = this.navigation.getActiveIframe();
    if (!iframe) return;

    try {
      iframe.src = iframe.src;
    } catch (err) {
      iframe.contentWindow?.location.reload();
    }
  }
}

/**
 * 3. Enrutador isomórfico de eventos de teclado hacia el iframe del secuenciador
 */
class KeyboardBridgeController {
  constructor(navigationController, videoModalController) {
    this.navigation = navigationController;
    this.videoModal = videoModalController;
    this.init();
  }

  init() {
    window.addEventListener('keydown', (event) => this.handleKeydown(event), { passive: false });
  }

  /**
   * Reenvía pulsaciones de teclado al secuenciador únicamente cuando la Escena 2 está activa
   * y no hay ningún diálogo de vídeo ni campo de texto abierto.
   */
  handleKeydown(event) {
    if (this.navigation.activeScene !== SCENE_CONFIG.SEQUENCER) return;
    if (this.videoModal?.isOpen()) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;

    const tagName = event.target?.tagName;
    if (tagName === 'INPUT' || tagName === 'TEXTAREA') return;

    const keyLower = event.key ? event.key.toLowerCase() : '';
    const isSequencerKey = (event.code === 'Space') || SEQUENCER_SHORTCUT_KEYS.has(keyLower);
    if (!isSequencerKey) return;

    event.preventDefault();
    event.stopPropagation();

    const frame2 = this.navigation.frame2;
    if (!frame2?.contentWindow) return;

    try {
      frame2.contentWindow.dispatchEvent(new KeyboardEvent('keydown', {
        key: event.key,
        code: event.code,
        shiftKey: event.shiftKey,
        bubbles: true,
        cancelable: true
      }));
    } catch (err) {
      console.debug('Error en reenvío isomórfico de teclado:', err);
    }
  }
}

/**
 * 4. Gestor de sincronización de URL y soporte para botones Atrás/Adelante del navegador
 */
class UrlHistoryManager {
  constructor(navigationController) {
    this.navigation = navigationController;
    this.init();
  }

  init() {
    const initialParams = new URLSearchParams(window.location.search);
    if (initialParams.get(SCENE_CONFIG.PARAM_KEY) === String(SCENE_CONFIG.SEQUENCER)) {
      this.navigation.switchScene(SCENE_CONFIG.SEQUENCER, false);
    }

    window.addEventListener('popstate', (event) => {
      const stateScene = event.state?.escena;
      if (stateScene) {
        this.navigation.switchScene(stateScene, false);
        return;
      }

      const currentParams = new URLSearchParams(window.location.search);
      const sceneNum = (currentParams.get(SCENE_CONFIG.PARAM_KEY) === String(SCENE_CONFIG.SEQUENCER))
        ? SCENE_CONFIG.SEQUENCER
        : SCENE_CONFIG.STUDIO;
      this.navigation.switchScene(sceneNum, false);
    });
  }
}

/**
 * 5. Puente de mensajería (postMessage) para la navegación espacial iniciada desde WebGL
 */
class SpatialMessagingBridge {
  constructor(navigationController, viewerActionsController = null) {
    this.navigation = navigationController;
    this.viewer = viewerActionsController;
    this.init();
  }

  init() {
    window.addEventListener('message', (event) => {
      if (!event.data || typeof event.data !== 'object') return;

      if (event.data.action === 'cambiarEscena') {
        this.navigation.switchScene(Number(event.data.escena), true);
      } else if (event.data.action === 'toggleFullscreen') {
        this.viewer?.toggleFullscreen();
      }
    });
  }
}

/**
 * 6. Controlador del modal dialog HTML5 nativo para vídeos oficiales de YouTube
 */
class VideoModalController {
  constructor(navigationController) {
    this.navigation = navigationController;
    this.dialog = document.getElementById('videoDialog');
    this.iframe = document.getElementById('videoIframe');
    this.titleEl = document.getElementById('videoDialogTitle');
    this.btnClose = document.getElementById('btnVideoDialogClose');

    this.init();
  }

  init() {
    if (!this.dialog) return;

    window.addEventListener('message', (event) => {
      if (event.data?.type === 'drumlab:open-video') {
        this.openVideo(event.data.videoId, event.data.title);
      }
    });

    this.btnClose?.addEventListener('click', () => this.closeVideo());
    this.dialog.addEventListener('close', () => this.cleanupIframe());
    this.dialog.addEventListener('cancel', () => this.cleanupIframe());

    // Fallback de cierre al hacer clic en el fondo (light-dismiss) si el navegador no soporta closedby
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      this.dialog.addEventListener('click', (event) => {
        if (event.target !== this.dialog) return;
        const rect = this.dialog.getBoundingClientRect();
        const clickedInside = (
          rect.top <= event.clientY &&
          event.clientY <= rect.top + rect.height &&
          rect.left <= event.clientX &&
          event.clientX <= rect.left + rect.width
        );
        if (!clickedInside) {
          this.closeVideo();
        }
      });
    }
  }

  isOpen() {
    return Boolean(this.dialog?.open);
  }

  openVideo(videoId, title) {
    if (!this.dialog || !this.iframe) return;
    if (typeof videoId !== 'string' || !YOUTUBE_VIDEO_ID_PATTERN.test(videoId)) {
      console.warn('[DrumLab] Identificador de vídeo YouTube no válido:', videoId);
      return;
    }

    this.pauseSequencerPlayback();
    this.exitWebXR();

    if (this.titleEl && title) {
      this.titleEl.textContent = title;
    }

    this.iframe.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&rel=0&modestbranding=1`;

    if (typeof this.dialog.showModal === 'function') {
      if (!this.dialog.open) {
        this.dialog.showModal();
      }
    } else {
      this.dialog.setAttribute('open', '');
    }
  }

  closeVideo() {
    if (!this.dialog) return;
    this.cleanupIframe();
    if (typeof this.dialog.close === 'function') {
      if (this.dialog.open) {
        this.dialog.close();
      }
    } else {
      this.dialog.removeAttribute('open');
    }
  }

  cleanupIframe() {
    if (!this.iframe) return;
    this.iframe.src = 'about:blank';
    this.iframe.removeAttribute('src');
  }

  pauseSequencerPlayback() {
    const frame2 = this.navigation.frame2;
    if (!frame2?.contentWindow) return;
    try {
      frame2.contentWindow.postMessage({ action: 'stopPlayback' }, '*');
    } catch (err) {
      // Ignorar si el iframe no está accesible
    }
  }

  exitWebXR() {
    try {
      const activeFrame = this.navigation.getActiveIframe();
      const sceneEl = activeFrame?.contentDocument?.querySelector('a-scene');
      if (sceneEl && sceneEl.is('vr-mode') && typeof sceneEl.exitVR === 'function') {
        sceneEl.exitVR();
      }
    } catch (err) {
      // Ignorar si el contexto XR no está activo
    }
  }
}

/**
 * Fachada principal de la aplicación DrumLab VR
 */
class DrumLabApp {
  constructor() {
    this.navigation = new SceneNavigationController();
    this.viewer = new ViewerActionsController(this.navigation);
    this.videoModal = new VideoModalController(this.navigation);
    this.keyboard = new KeyboardBridgeController(this.navigation, this.videoModal);
    this.urlHistory = new UrlHistoryManager(this.navigation);
    this.messaging = new SpatialMessagingBridge(this.navigation, this.viewer);
  }

  cambiarEscena(sceneNumber, updateUrl = true) {
    this.navigation.switchScene(sceneNumber, updateUrl);
  }
}

let appInstance = null;
function initApp() {
  if (appInstance) return;
  appInstance = new DrumLabApp();

  window.DrumLabApp = appInstance;
  window.cambiarEscena = (num, updateUrl = true) => appInstance.cambiarEscena(num, updateUrl);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initApp);
} else {
  initApp();
}
