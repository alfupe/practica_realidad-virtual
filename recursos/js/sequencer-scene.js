/**
 * DrumLab VR — Escena 2: Interfaz HUD y Navegación del Secuenciador (sequencer-scene.js)
 *
 * Responsabilidades:
 * - Botón diegético 3D HiDPI "< ESTUDIO" sobre la mesa (back-button-ui).
 * - Modal accesible de ayuda y leyenda del teclado isomórfico (tecla H / Esc).
 * - Conmutador HUD de Modo Operativo (STEP / FREE) y botón de retorno al Estudio.
 * - Raycasting dedicado del botón 3D de retorno y redirección del botón VR de A-Frame.
 */

'use strict';

(() => {
  const Utils = window.DrumLabSceneUtils;
  const CLICK_DRAG_THRESHOLD_PX = 8;
  const CLICK_MAX_DURATION_MS = 600;

  /**
   * 1. Componente back-button-ui
   * Renderiza la placa física HiDPI "< ESTUDIO" sobre la mesa del secuenciador.
   */
  AFRAME.registerComponent('back-button-ui', {
    init: function () {
      const surface = Utils.createCanvasTexture(512, 128);
      this.canvas = surface.canvas;
      this.ctx = surface.ctx;
      this.texture = surface.texture;
      this.isHovered = false;

      Utils.bindMeshTexture(this.el, this.texture, () => this.draw());
    },

    setHovered: function (hovered) {
      if (this.isHovered === hovered) return;
      this.isHovered = hovered;
      this.draw();
    },

    draw: function () {
      const { ctx, canvas } = this;
      const W = canvas.width;
      const H = canvas.height;

      ctx.fillStyle = '#0a0a0d';
      ctx.fillRect(0, 0, W, H);

      Utils.drawRoundedRect(ctx, 8, 8, W - 16, H - 16, 18);
      const grad = ctx.createLinearGradient(0, 8, 0, H - 8);
      if (this.isHovered) {
        grad.addColorStop(0, '#e07a22');
        grad.addColorStop(1, '#b85a10');
      } else {
        grad.addColorStop(0, '#1e1e25');
        grad.addColorStop(1, '#141418');
      }
      ctx.fillStyle = grad;
      ctx.fill();

      ctx.strokeStyle = this.isHovered ? '#f7b377' : '#e07a22';
      ctx.lineWidth = this.isHovered ? 4 : 2.5;
      ctx.stroke();

      // Piloto LED izquierdo
      ctx.fillStyle = this.isHovered ? '#141418' : '#e07a22';
      ctx.beginPath();
      ctx.arc(54, H / 2, 10, 0, Math.PI * 2);
      ctx.fill();

      // Etiqueta vectorial
      ctx.fillStyle = this.isHovered ? '#141418' : '#f4f4f5';
      ctx.font = 'bold 34px "Outfit", system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('‹   ESTUDIO', W / 2 + 20, H / 2 + 2);

      this.texture.needsUpdate = true;
    }
  });

  /**
   * 2. Inicialización del HUD HTML y del botón 3D de retorno
   */
  function initSequencerSceneUI() {
    // --- Modal de Ayuda y Leyenda ---
    const modalBackdrop = document.getElementById('helpModalBackdrop');
    const btnOpenHelp = document.getElementById('btnOpenHelp');
    const btnCloseIcon = document.getElementById('btnCloseModalIcon');
    const btnCloseBtn = document.getElementById('btnCloseModalBtn');

    const openModal = () => modalBackdrop?.classList.add('is-open');
    const closeModal = () => modalBackdrop?.classList.remove('is-open');
    const isModalOpen = () => Boolean(modalBackdrop?.classList.contains('is-open'));
    const toggleModal = () => (isModalOpen() ? closeModal() : openModal());

    btnOpenHelp?.addEventListener('click', openModal);
    btnCloseIcon?.addEventListener('click', closeModal);
    btnCloseBtn?.addEventListener('click', closeModal);
    modalBackdrop?.addEventListener('click', (event) => {
      if (event.target === modalBackdrop) closeModal();
    });

    // Contrato global consumido por step-sequencer.js para teclas H y Escape
    window.openHelpModal = openModal;
    window.closeHelpModal = closeModal;
    window.toggleHelpModal = toggleModal;
    window.isHelpModalOpen = isModalOpen;

    // --- Botón VR A-Frame -> Fullscreen del visor padre en dispositivos sin visor XR ---
    Utils.setupVrButtonFullscreenRedirect();

    // --- Conmutador HUD de Modo (STEP / FREE) ---
    const btnHudMode = document.getElementById('hudBtnModeToggle');
    btnHudMode?.addEventListener('click', (event) => {
      event.stopPropagation();
      const sequencer = document.getElementById('drumpad-controller')?.components?.['step-sequencer'];
      sequencer?.toggleMode?.();
    });

    // --- Retorno al Estudio (Botón HUD 2D + Placa 3D) ---
    const btnBack3D = document.getElementById('btn-back-studio');
    const btnBackMesh = document.getElementById('btn-back-mesh');
    const btnHudBack = document.getElementById('btnHudBack');

    // En vista normal la barra de index.html ya ofrece "01 Estudio" + la placa 3D en la mesa;
    // el botón HUD 2D aparece automáticamente en pantalla completa, visor expandido (iOS) o modo directo.
    Utils.bindFullscreenVisibility(btnHudBack);

    const goBackToStudio = (event) => {
      if (event && event.stopPropagation) event.stopPropagation();
      Utils.navigateToScene(1, 'escena-estudio.html', 'back');
    };

    if (btnHudBack) {
      const onHudBack = (event) => {
        event.preventDefault();
        goBackToStudio(event);
      };
      btnHudBack.addEventListener('click', onHudBack);
      btnHudBack.addEventListener('touchend', onHudBack, { passive: false });
    }

    btnBack3D?.addEventListener('click', goBackToStudio);
    btnBackMesh?.addEventListener('click', goBackToStudio);

    const setBackButtonHover = (isHovered) => {
      btnBackMesh?.components?.['back-button-ui']?.setHovered(isHovered);
      if (isHovered) {
        document.body.style.cursor = 'pointer';
      }
    };

    btnBack3D?.addEventListener('mouseenter', () => setBackButtonHover(true));
    btnBack3D?.addEventListener('mouseleave', () => {
      setBackButtonHover(false);
      document.body.style.cursor = 'default';
    });

    // --- Raycasting Three.js para la placa física 3D "< ESTUDIO" ---
    const sceneEl = document.querySelector('a-scene');
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();

    const hitsBackButton3D = (clientX, clientY) => {
      if (!btnBack3D || !sceneEl || !sceneEl.camera) return false;
      const canvas = sceneEl.canvas || document.querySelector('canvas');
      if (!Utils.getNormalizedPointerCoords(canvas, clientX, clientY, pointer)) {
        return false;
      }

      if (sceneEl.object3D) {
        sceneEl.object3D.updateMatrixWorld(true);
      }
      raycaster.setFromCamera(pointer, sceneEl.camera);
      return raycaster.intersectObject(btnBack3D.object3D, true).length > 0;
    };

    let backDownSnapshot = null;

    window.addEventListener('pointerdown', (event) => {
      backDownSnapshot = { x: event.clientX, y: event.clientY, time: Utils.getTimestamp() };
    }, { passive: true });

    window.addEventListener('pointerup', (event) => {
      if (!backDownSnapshot) return;
      const dx = event.clientX - backDownSnapshot.x;
      const dy = event.clientY - backDownSnapshot.y;
      const dt = Utils.getTimestamp() - backDownSnapshot.time;
      backDownSnapshot = null;

      if (Math.hypot(dx, dy) > CLICK_DRAG_THRESHOLD_PX || dt > CLICK_MAX_DURATION_MS) return;
      if (event.target?.closest?.('.hud-topbar, .hud-modal')) return;

      if (hitsBackButton3D(event.clientX, event.clientY)) {
        goBackToStudio(event);
      }
    });

    window.addEventListener('pointermove', (event) => {
      setBackButtonHover(hitsBackButton3D(event.clientX, event.clientY));
    }, { passive: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSequencerSceneUI);
  } else {
    initSequencerSceneUI();
  }
})();
