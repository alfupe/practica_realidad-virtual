/**
 * DrumLab VR — Orquestador de Aplicación y Visor WebXR (app.js)
 * 
 * Asignatura: Realidad Virtual (Semestre 2627/1)
 * Titulación: Grado en Multimedia, Universitat Oberta de Catalunya (UOC)
 * Estudiante: Alex Fuentes (alfupe@uoc.edu)
 * 
 * Arquitectura Clean Code y Principios SOLID:
 * - Single Responsibility Principle (SRP): Cada módulo coordina un dominio aislado:
 *   1. SceneNavigationController: Alternancia de vistas 3D, ARIA y telemetría.
 *   2. ViewerActionsController: Pantalla completa y recarga de contexto WebGL.
 *   3. KeyboardBridgeController: Enrutamiento isomórfico de teclado hacia WebXR.
 *   4. UrlHistoryManager: Enlaces profundos (deep linking) y sincronización con History API.
 *   5. SpatialMessagingBridge: Comunicación postMessage con escenas virtuales hijas.
 * - High Cohesion & Loose Coupling: Componentes desacoplados con contratos explícitos.
 * - Robustez y Resiliencia: Gestión de excepciones en iframes cruzados y accesibilidad completa.
 */

'use strict';

/**
 * Constantes semánticas de configuración del sistema
 */
const SCENE_CONFIG = Object.freeze({
  STUDIO: 1,
  SEQUENCER: 2,
  PARAM_KEY: 'escena',
  LABELS: {
    1: 'ESCENA 1 · ESTUDIO DE PRODUCCIÓN',
    2: 'ESCENA 2 · SECUENCIADOR 4×4 OPERATIVO'
  }
});

/**
 * Controlador de navegación y visibilidad entre las escenas WebXR
 */
class SceneNavigationController {
  constructor() {
    this.container1 = document.getElementById('contenedor-1');
    this.container2 = document.getElementById('contenedor-2');
    this.button1 = document.getElementById('btn-scene1');
    this.button2 = document.getElementById('btn-scene2');
    this.frame1 = document.getElementById('frame-scene1');
    this.frame2 = document.getElementById('frame-scene2');
    this.sceneLabel = document.getElementById('current-scene-label') || document.getElementById('status-text');
    this.activeScene = SCENE_CONFIG.STUDIO;

    this.initEventListeners();
  }

  /**
   * Vincula los escuchadores de clic nativos de la barra de control de la consola
   */
  initEventListeners() {
    if (this.button1) {
      this.button1.addEventListener('click', () => this.switchScene(SCENE_CONFIG.STUDIO));
    }
    if (this.button2) {
      this.button2.addEventListener('click', () => this.switchScene(SCENE_CONFIG.SEQUENCER));
    }

    // Navegación por teclado WCAG para patrón ARIA tablist (ArrowLeft / ArrowRight / Home / End)
    const tabs = [this.button1, this.button2].filter(Boolean);
    tabs.forEach((tab, idx) => {
      tab.setAttribute('tabindex', idx === 0 ? '0' : '-1');
      tab.addEventListener('keydown', (event) => {
        let targetIdx = null;
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
          targetIdx = (idx + 1) % tabs.length;
        } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
          targetIdx = (idx - 1 + tabs.length) % tabs.length;
        } else if (event.key === 'Home') {
          targetIdx = 0;
        } else if (event.key === 'End') {
          targetIdx = tabs.length - 1;
        }
        if (targetIdx !== null) {
          event.preventDefault();
          const nextTab = tabs[targetIdx];
          this.switchScene(targetIdx === 0 ? SCENE_CONFIG.STUDIO : SCENE_CONFIG.SEQUENCER);
          nextTab.focus();
        }
      });
    });
  }

  /**
   * Conmuta la escena activa actualizando interfaz, visibilidad CSS y accesibilidad
   * @param {number} sceneNumber - Número de la escena a activar (1 o 2)
   * @param {boolean} [updateHistory=true] - Si se debe persistir el cambio en la URL
   */
  switchScene(sceneNumber, updateHistory = true) {
    if (sceneNumber !== SCENE_CONFIG.STUDIO && sceneNumber !== SCENE_CONFIG.SEQUENCER) {
      return;
    }

    this.activeScene = sceneNumber;
    const isStudio = (sceneNumber === SCENE_CONFIG.STUDIO);

    // 0. Si un iframe interno (p. ej. botón VR de A-Frame) tiene el Top Layer de fullscreen, liberarlo antes de ocultar el contenedor
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsEl && fsEl.tagName === 'IFRAME') {
      try {
        if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
        else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
      } catch (err) {}
    }

    // 1. Transición suave de contenedores sin reconstrucción del canvas WebGL (cero parpadeo)
    if (this.container1) {
      this.container1.classList.toggle('active', isStudio);
    }
    if (this.container2) {
      this.container2.classList.toggle('active', !isStudio);
    }

    // 2. Estados de accesibilidad ARIA, roving tabindex y clases activas en los botones de pestaña
    if (this.button1) {
      this.button1.classList.toggle('active', isStudio);
      this.button1.setAttribute('aria-selected', isStudio ? 'true' : 'false');
      this.button1.setAttribute('tabindex', isStudio ? '0' : '-1');
    }
    if (this.button2) {
      this.button2.classList.toggle('active', !isStudio);
      this.button2.setAttribute('aria-selected', !isStudio ? 'true' : 'false');
      this.button2.setAttribute('tabindex', !isStudio ? '0' : '-1');
    }

    // 3. Etiqueta de telemetría de estado en el HUD
    if (this.sceneLabel) {
      this.sceneLabel.textContent = SCENE_CONFIG.LABELS[sceneNumber] || '';
    }

    // 4. Notificación al iframe activo para recalcular dimensiones de Three.js y asegurar foco
    const activeFrame = isStudio ? this.frame1 : this.frame2;
    if (activeFrame && activeFrame.contentWindow) {
      try {
        activeFrame.contentWindow.dispatchEvent(new Event('resize'));
        activeFrame.contentWindow.focus();
      } catch (err) {
        console.debug('Aviso al enfocar marco de escena:', err);
      }
    }

    // 5. Sincronización del historial con la History API de HTML5
    if (updateHistory && window.history && typeof window.history.pushState === 'function') {
      const url = new URL(window.location.href);
      url.searchParams.set(SCENE_CONFIG.PARAM_KEY, sceneNumber);
      window.history.pushState({ escena: sceneNumber }, '', url);
    }
  }

  /**
   * Retorna el elemento iframe que se encuentra visible actualmente
   * @returns {HTMLIFrameElement|null}
   */
  getActiveIframe() {
    return (this.activeScene === SCENE_CONFIG.STUDIO) ? this.frame1 : this.frame2;
  }
}

/**
 * Controlador de acciones sobre el marco del visor (Pantalla completa y Recarga)
 */
class ViewerActionsController {
  constructor(navigationController) {
    this.navigation = navigationController;
    this.viewerEl = document.querySelector('.page__viewer');
    this.btnFullscreen = document.getElementById('btn-fullscreen');
    this.btnReload = document.getElementById('btn-reload');

    this.init();
  }

  init() {
    this.isExpanded = false;
    this.exitExpandedBtn = null;

    if (this.btnFullscreen) {
      this.btnFullscreen.addEventListener('click', () => this.toggleFullscreen());
    }
    if (this.btnReload) {
      this.btnReload.addEventListener('click', () => this.reloadActiveScene());
    }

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
    const active = this.isNativeFullscreen() || this.isExpanded;
    if (this.btnFullscreen) {
      this.btnFullscreen.setAttribute('aria-pressed', active ? 'true' : 'false');
    }

    ['frame-scene1', 'frame-scene2'].forEach((id) => {
      const frame = document.getElementById(id);
      if (!frame || !frame.contentWindow) return;
      try {
        frame.contentWindow.postMessage({ type: 'drumlab:expanded-state', expanded: active }, '*');
        frame.contentWindow.dispatchEvent(new Event('resize'));
      } catch (err) {}
    });
  }

  /**
   * Activa el modo pantalla completa nativo sobre el contenedor `.page__viewer`
   * (que aloja ambas escenas 3D, evitando que un iframe individual quede atrapado
   * en el Top Layer al cambiar de escena) o, en iOS/Safari, el Visor Expandido (100dvh).
   */
  toggleFullscreen() {
    if (this.isNativeFullscreen()) {
      if (document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      } else if (document.webkitExitFullscreen) {
        try {
          document.webkitExitFullscreen();
        } catch (err) {}
      }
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

    // En iOS (iPhone) requestFullscreen no existe o falla; usamos Visor Expandido CSS 100dvh
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent)
      || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

    if (canNativeFullscreen && !isIOS) {
      const scheduleFallback = () => {
        window.setTimeout(() => {
          if (!this.isNativeFullscreen() && !this.isExpanded) {
            this.togglePseudoFullscreen();
          }
        }, 250);
      };

      if (targetEl.requestFullscreen) {
        targetEl.requestFullscreen().catch(() => this.togglePseudoFullscreen());
        scheduleFallback();
        return;
      }
      if (targetEl.webkitRequestFullscreen) {
        try {
          targetEl.webkitRequestFullscreen();
          scheduleFallback();
          return;
        } catch (err) {}
      }
    }

    this.togglePseudoFullscreen();
  }

  togglePseudoFullscreen() {
    this.setExpandedMode(!this.isExpanded);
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

    if (this.exitExpandedBtn) {
      this.exitExpandedBtn.classList.toggle('is-visible', this.isExpanded);
    }

    this.syncFullscreenState();
  }

  /**
   * Recarga el contexto de la escena activa sin forzar la recarga de toda la página
   */
  reloadActiveScene() {
    const iframe = this.navigation.getActiveIframe();
    if (!iframe) return;

    try {
      iframe.src = iframe.src;
    } catch (e) {
      iframe.contentWindow?.location.reload();
    }
  }
}

/**
 * Enrutador isomórfico de eventos de teclado hacia el iframe del secuenciador
 */
class KeyboardBridgeController {
  constructor(navigationController) {
    this.navigation = navigationController;
    this.init();
  }

  init() {
    window.addEventListener('keydown', (event) => this.handleKeydown(event), { passive: false });
  }

  /**
   * Filtra y reenvía pulsaciones de teclado hacia el secuenciador para permitir interacción isomórfica
   * @param {KeyboardEvent} event 
   */
  handleKeydown(event) {
    if (event.target && (event.target.tagName === 'INPUT' || event.target.tagName === 'TEXTAREA')) {
      return;
    }

    // Preservar atajos del navegador con modificadores (Ctrl, Cmd, Alt)
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }

    // Prevenir desplazamiento (scroll) o acciones globales no deseadas (como pantalla completa al pulsar 'f')
    const keyLower = event.key ? event.key.toLowerCase() : '';
    const isSequencerKey = ['arrowleft', 'arrowright', 'arrowup', 'arrowdown', ' '].includes(keyLower)
      || event.code === 'Space'
      || ['1', '2', '3', '4', 'q', 'w', 'e', 'r', 'a', 's', 'd', 'f', 'z', 'x', 'c', 'v', 'b', 'm', 'h'].includes(keyLower);

    if (isSequencerKey && this.navigation.activeScene === SCENE_CONFIG.SEQUENCER) {
      event.preventDefault();
      event.stopPropagation();
    }

    const frame2 = document.getElementById('frame-scene2');
    if (!frame2 || !frame2.contentWindow) return;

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
 * Gestor de sincronización de URL y soporte para botones Atrás/Adelante del navegador
 */
class UrlHistoryManager {
  constructor(navigationController) {
    this.navigation = navigationController;
    this.init();
  }

  init() {
    // 1. Lectura del parámetro ?escena=2 al cargar la página (Deep linking directo)
    const initialParams = new URLSearchParams(window.location.search);
    const escenaParam = initialParams.get(SCENE_CONFIG.PARAM_KEY);
    if (escenaParam === '2') {
      this.navigation.switchScene(SCENE_CONFIG.SEQUENCER, false);
    }

    // 2. Soporte para navegación con los botones del navegador (Popstate)
    window.addEventListener('popstate', (event) => {
      const stateScene = event.state && event.state.escena;
      if (stateScene) {
        this.navigation.switchScene(stateScene, false);
      } else {
        const currentParams = new URLSearchParams(window.location.search);
        const sceneNum = currentParams.get(SCENE_CONFIG.PARAM_KEY) === '2' ? 2 : 1;
        this.navigation.switchScene(sceneNum, false);
      }
    });
  }
}

/**
 * Puente de mensajería (postMessage) para la navegación espacial 3D iniciada desde WebGL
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
        const sceneNum = Number(event.data.escena);
        this.navigation.switchScene(sceneNum, true);
      } else if (event.data.action === 'toggleFullscreen' && this.viewer) {
        this.viewer.toggleFullscreen();
      }
    });
  }
}

/**
 * Controlador del modal dialog HTML5 nativo para la reproducción de vídeos oficiales
 * Cumple con directrices modernas: showModal(), light-dismiss, overscroll containment y limpieza de iframe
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

    // 1. Escuchar eventos postMessage de DrumLab
    window.addEventListener('message', (event) => {
      if (!event.data || typeof event.data !== 'object') return;
      if (event.data.type === 'drumlab:open-video') {
        this.openVideo(event.data.videoId, event.data.title);
      }
    });

    // 2. Botón de cierre accesible
    if (this.btnClose) {
      this.btnClose.addEventListener('click', () => this.closeVideo());
    }

    // 3. Limpieza inmediata de src al cerrar o cancelar el dialog (Esc, clic fuera o programmatic)
    this.dialog.addEventListener('close', () => {
      this.cleanupIframe();
    });
    this.dialog.addEventListener('cancel', () => {
      this.cleanupIframe();
    });

    // 4. Fallback de light-dismiss si closedBy no está en el prototipo
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      this.dialog.addEventListener('click', (event) => {
        if (event.target !== this.dialog) return;
        const rect = this.dialog.getBoundingClientRect();
        const isDialogContent = (
          rect.top <= event.clientY &&
          event.clientY <= rect.top + rect.height &&
          rect.left <= event.clientX &&
          event.clientX <= rect.left + rect.width
        );
        if (!isDialogContent) {
          this.closeVideo();
        }
      });
    }
  }

  openVideo(videoId, title) {
    if (!this.dialog || !this.iframe) return;

    // Pausar audio del secuenciador si estuviera activo
    this.pauseSequencerPlayback();

    // Salir del modo WebXR si estuviera inmerso
    this.exitWebXR();

    if (this.titleEl && title) {
      this.titleEl.textContent = title;
    }

    // Embed accesible con autoplay controlado
    const embedUrl = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&rel=0&modestbranding=1`;
    this.iframe.src = embedUrl;

    if (typeof this.dialog.showModal === 'function') {
      this.dialog.showModal();
    } else {
      this.dialog.setAttribute('open', '');
    }
  }

  closeVideo() {
    if (!this.dialog) return;
    this.cleanupIframe();
    if (typeof this.dialog.close === 'function') {
      this.dialog.close();
    } else {
      this.dialog.removeAttribute('open');
    }
  }

  cleanupIframe() {
    if (this.iframe) {
      this.iframe.src = 'about:blank';
      this.iframe.removeAttribute('src');
    }
  }

  pauseSequencerPlayback() {
    const frame2 = document.getElementById('frame-scene2');
    if (!frame2 || !frame2.contentWindow) return;
    try {
      frame2.contentWindow.postMessage({ action: 'stopPlayback' }, '*');
    } catch (e) {}
  }

  exitWebXR() {
    try {
      const activeFrame = this.navigation.getActiveIframe();
      const sceneEl = activeFrame?.contentDocument?.querySelector('a-scene');
      if (sceneEl && sceneEl.is('vr-mode') && typeof sceneEl.exitVR === 'function') {
        sceneEl.exitVR();
      }
    } catch (e) {}
  }
}

/**
 * Fachada principal de la aplicación DrumLab VR
 */
class DrumLabApp {
  constructor() {
    this.navigation = new SceneNavigationController();
    this.viewer = new ViewerActionsController(this.navigation);
    this.keyboard = new KeyboardBridgeController(this.navigation);
    this.urlHistory = new UrlHistoryManager(this.navigation);
    this.messaging = new SpatialMessagingBridge(this.navigation, this.viewer);
    this.videoModal = new VideoModalController(this.navigation);

    // Enlace directo del botón "Probar Secuenciador" en la barra de acciones
    const btnActionSeq = document.getElementById('btn-action-sequencer');
    if (btnActionSeq) {
      btnActionSeq.addEventListener('click', () => {
        this.navigation.switchScene(SCENE_CONFIG.SEQUENCER, true);
      });
    }
  }

  /**
   * API pública para cambiar de escena desde elementos de marcado o scripts externos
   * @param {number} num - Número de escena (1 o 2)
   * @param {boolean} [updateUrl=true] - Si se debe actualizar el historial URL
   */
  cambiarEscena(num, updateUrl = true) {
    this.navigation.switchScene(num, updateUrl);
  }
}

// Inicialización controlada tras la carga del DOM
let appInstance = null;
function initApp() {
  if (appInstance) return;
  appInstance = new DrumLabApp();

  // Exposición en el espacio global para compatibilidad isomórfica y marcos hijos
  window.DrumLabApp = appInstance;
  window.cambiarEscena = (num, updateUrl = true) => appInstance.cambiarEscena(num, updateUrl);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initApp);
} else {
  initApp();
}
