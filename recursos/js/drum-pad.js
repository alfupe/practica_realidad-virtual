/**
 * DrumLab VR — Motor de Audio de Baja Latencia y Controlador de Pads 3D (drum-pad.js)
 *
 * Asignatura: Realidad Virtual (Semestre 2627/1) — Grado en Multimedia (UOC)
 * Estudiante: Alejandro Fuentes Pérez
 *
 * Arquitectura:
 * - DrumLabAudioEngine: Web Audio API (<15 ms) híbrido con muestras WAV reales (MIT)
 *   y síntesis analógica procedural con búfer de ruido blanco precalculado.
 * - PadMeshController: Autómata finito de 3 estados (INACTIVO, ACTIVO_ESPERA, DISPARANDO)
 *   integrado sobre las submallas nativas del modelo Maschine MK3 con micro-compresión 3D.
 */

'use strict';

const AUDIO_CONFIG = Object.freeze({
  MASTER_GAIN: 0.9,
  NOISE_BUFFER_SECONDS: 1.5,
  SAMPLE_PATHS: Object.freeze({
    crash: 'assets/audio/crash.wav',
    hihat: 'assets/audio/hihat.wav',
    snare: 'assets/audio/snare.wav',
    kick: 'assets/audio/kick.wav'
  })
});

const PAD_STATE = Object.freeze({
  IDLE: 'INACTIVO',
  ARMED: 'ACTIVO_ESPERA',
  FIRING: 'DISPARANDO'
});

const PAD_TIMING = Object.freeze({
  STEP_DEBOUNCE_MS: 150,
  FREE_DEBOUNCE_MS: 60,
  FLASH_DURATION_MS: 100,
  PRESS_DEPTH_Y: 0.008
});

function getHighResTimestamp() {
  return (typeof performance !== 'undefined' && typeof performance.now === 'function')
    ? performance.now()
    : Date.now();
}

/* ==========================================================================
   1. MOTOR DE AUDIO DE BAJA LATENCIA (Web Audio API)
   ========================================================================== */
class DrumLabAudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.whiteNoiseBuffer = null;
    this.isUnlocked = false;
    this.sampleBuffers = new Map();

    this.getContext = this.getContext.bind(this);
    this.unlock = this.unlock.bind(this);
    this.play = this.play.bind(this);
    this.playBuffer = this.playBuffer.bind(this);
    this.playUiTone = this.playUiTone.bind(this);
  }

  /**
   * Obtiene o inicializa el AudioContext respetando las políticas de autoplay.
   * @returns {AudioContext|null}
   */
  getContext() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
      console.warn('[DrumLabAudio] Web Audio API no está disponible en este navegador.');
      return null;
    }

    this.ctx = new AudioContextClass({ latencyHint: 'interactive' });
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.setValueAtTime(AUDIO_CONFIG.MASTER_GAIN, this.ctx.currentTime);
    this.masterGain.connect(this.ctx.destination);
    this.whiteNoiseBuffer = this.createWhiteNoiseBuffer(this.ctx, AUDIO_CONFIG.NOISE_BUFFER_SECONDS);

    this.preloadSamples();
    return this.ctx;
  }

  /**
   * Genera una única vez un búfer reutilizable de ruido blanco para evitar
   * asignaciones de memoria durante la síntesis procedural en tiempo real.
   */
  createWhiteNoiseBuffer(ctx, durationSeconds) {
    const bufferSize = Math.floor(ctx.sampleRate * durationSeconds);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const channelData = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      channelData[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  /**
   * Desbloquea el contexto tras una interacción explícita del usuario.
   */
  unlock() {
    const ctx = this.getContext();
    if (!ctx) return;

    if (ctx.state === 'suspended') {
      ctx.resume()
        .then(() => { this.isUnlocked = true; })
        .catch(() => {});
      return;
    }
    this.isUnlocked = true;
  }

  /**
   * Precarga los archivos WAV en recursos/assets/audio/.
   * Degrada automáticamente a síntesis procedural si alguna muestra no carga.
   */
  async preloadSamples() {
    const ctx = this.getContext();
    if (!ctx) return;

    const entries = Object.entries(AUDIO_CONFIG.SAMPLE_PATHS);
    await Promise.all(entries.map(async ([voice, url]) => {
      try {
        const response = await fetch(url);
        if (!response.ok) return;
        const arrayBuffer = await response.arrayBuffer();
        const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
        this.sampleBuffers.set(voice, audioBuffer);
      } catch (err) {
        console.warn(`[DrumLabAudio] Fallback procedural activo para: ${voice}`);
      }
    }));
  }

  /**
   * Reproduce una voz percusiva priorizando la muestra WAV precargada
   * y usando síntesis procedural instantánea como respaldo.
   * @param {'crash' | 'hihat' | 'snare' | 'kick'} voice
   */
  play(voice) {
    this.unlock();
    const ctx = this.getContext();
    if (!ctx) return;

    const sampleBuffer = this.sampleBuffers.get(voice);
    if (sampleBuffer) {
      this.playBuffer(sampleBuffer);
      return;
    }

    const now = ctx.currentTime;
    switch (voice) {
      case 'kick':
        this.synthesizeKick(ctx, now);
        break;
      case 'snare':
        this.synthesizeSnare(ctx, now);
        break;
      case 'hihat':
        this.synthesizeHiHat(ctx, now);
        break;
      case 'crash':
        this.synthesizeCrash(ctx, now);
        break;
      default:
        console.warn(`[DrumLabAudio] Voz percusiva desconocida: ${voice}`);
    }
  }

  playBuffer(buffer) {
    const ctx = this.getContext();
    if (!ctx || !buffer) return;

    try {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(this.masterGain || ctx.destination);
      source.start(0);
    } catch (err) {
      console.error('[DrumLabAudio] Error al reproducir buffer:', err);
    }
  }

  /**
   * Reproduce un tono sutil de interfaz (por ejemplo, al limpiar el patrón).
   */
  playUiTone(startFreq, endFreq, duration = 0.08, volume = 0.15) {
    try {
      const ctx = this.getContext();
      if (!ctx) return;
      const now = ctx.currentTime;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(startFreq, now);
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + duration);

      gain.gain.setValueAtTime(volume, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

      osc.connect(gain);
      gain.connect(this.masterGain || ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.01);
    } catch (err) {
      // Ignorar si el contexto de audio no está desbloqueado
    }
  }

  /**
   * Dispara una ráfaga de ruido blanco filtrado pasa-altos usando el búfer compartido.
   */
  playFilteredNoise(ctx, startTime, { highpassHz, initialGain, duration }) {
    if (!this.whiteNoiseBuffer) return;

    const noise = ctx.createBufferSource();
    noise.buffer = this.whiteNoiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(highpassHz, startTime);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(initialGain, startTime);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain || ctx.destination);

    noise.start(startTime);
    noise.stop(startTime + duration + 0.01);
  }

  synthesizeKick(ctx, now) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.08);

    gain.gain.setValueAtTime(1.0, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);

    osc.connect(gain);
    gain.connect(this.masterGain || ctx.destination);
    osc.start(now);
    osc.stop(now + 0.36);
  }

  synthesizeSnare(ctx, now) {
    // Cuerpo tonal
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(185, now);
    osc.frequency.exponentialRampToValueAtTime(80, now + 0.1);
    oscGain.gain.setValueAtTime(0.7, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

    osc.connect(oscGain);
    oscGain.connect(this.masterGain || ctx.destination);
    osc.start(now);
    osc.stop(now + 0.13);

    // Bordonero metálico
    this.playFilteredNoise(ctx, now, { highpassHz: 1000, initialGain: 0.8, duration: 0.18 });
  }

  synthesizeHiHat(ctx, now) {
    this.playFilteredNoise(ctx, now, { highpassHz: 7500, initialGain: 0.65, duration: 0.06 });
  }

  synthesizeCrash(ctx, now) {
    this.playFilteredNoise(ctx, now, { highpassHz: 3600, initialGain: 0.85, duration: 1.2 });
  }
}

window.DrumLabAudio = new DrumLabAudioEngine();

const unlockAudioOnFirstGesture = () => {
  window.DrumLabAudio?.unlock();
};
window.addEventListener('click', unlockAudioOnFirstGesture);
window.addEventListener('touchstart', unlockAudioOnFirstGesture, { passive: true });
window.addEventListener('keydown', unlockAudioOnFirstGesture);


/* ==========================================================================
   2. CONTROLADOR DE PADS SOBRE EL MODELO 3D GLTF REAL
   ========================================================================== */

/**
 * Autómata finito de 3 estados (INACTIVO, ACTIVO_ESPERA, DISPARANDO) vinculado
 * a cada submalla individual de pad extraída del modelo Maschine MK3.
 */
class PadMeshController {
  constructor(options) {
    this.row = options.row;
    this.col = options.col;
    this.voice = options.voice;
    this.mesh = options.mesh;
    this.activeColor = options.activeColor;
    this.defaultColor = options.defaultColor || '#334155';
    this.flashColor = options.flashColor || '#ffffff';
    this.onToggle = (typeof options.onToggle === 'function') ? options.onToggle : null;

    this.state = PAD_STATE.IDLE;
    this.programmed = false;
    this.lastClickTime = 0;
    this.originalLocalY = this.mesh ? this.mesh.position.y : 0;
    this.flashTimeout = null;

    this.onClick = this.onClick.bind(this);
    this.triggerFreeHit = this.triggerFreeHit.bind(this);
    this.triggerDisparo = this.triggerDisparo.bind(this);
    this.resetFromDisparo = this.resetFromDisparo.bind(this);
    this.applyStateVisuals = this.applyStateVisuals.bind(this);

    this.applyStateVisuals();
  }

  /**
   * Interacción en Modo Secuenciador (STEP): conmuta el paso en la matriz y dispara el sonido.
   */
  onClick(evt) {
    if (evt && evt.stopPropagation) evt.stopPropagation();

    const now = getHighResTimestamp();
    if (this.lastClickTime && (now - this.lastClickTime < PAD_TIMING.STEP_DEBOUNCE_MS)) {
      return;
    }
    this.lastClickTime = now;

    window.DrumLabAudio?.unlock();
    this.programmed = !this.programmed;
    if (this.onToggle) {
      this.onToggle(this.row, this.col, this.programmed);
    }

    const nextState = this.programmed ? PAD_STATE.ARMED : PAD_STATE.IDLE;
    this.triggerDisparo(nextState);
  }

  /**
   * Interacción en Modo Libre (FREE / Live Perform): dispara audio y animación
   * física instantánea sin modificar el patrón programado en la matriz.
   */
  triggerFreeHit(evt) {
    if (evt && evt.stopPropagation) evt.stopPropagation();

    const now = getHighResTimestamp();
    if (this.lastClickTime && (now - this.lastClickTime < PAD_TIMING.FREE_DEBOUNCE_MS)) {
      return;
    }
    this.lastClickTime = now;

    window.DrumLabAudio?.unlock();
    const returnState = this.programmed ? PAD_STATE.ARMED : PAD_STATE.IDLE;
    this.triggerDisparo(returnState);
  }

  /**
   * Transición a DISPARANDO: audio inmediato, destello blanco y hundimiento físico del pad.
   */
  triggerDisparo(returnState = null) {
    const finalState = returnState || (this.programmed ? PAD_STATE.ARMED : PAD_STATE.IDLE);
    this.state = PAD_STATE.FIRING;

    window.DrumLabAudio?.play(this.voice);

    if (this.mesh && this.mesh.material) {
      this.mesh.material.color.set(this.flashColor);
      this.mesh.material.emissive.set(this.flashColor);
      this.mesh.material.emissiveIntensity = 2.0;
      this.mesh.position.y = this.originalLocalY - PAD_TIMING.PRESS_DEPTH_Y;
    }

    if (this.flashTimeout) clearTimeout(this.flashTimeout);
    this.flashTimeout = setTimeout(() => {
      this.flashTimeout = null;
      this.state = finalState;
      this.resetFromDisparo();
    }, PAD_TIMING.FLASH_DURATION_MS);
  }

  resetFromDisparo() {
    if (this.mesh) {
      this.mesh.position.y = this.originalLocalY;
    }
    this.applyStateVisuals();
  }

  applyStateVisuals() {
    if (!this.mesh || !this.mesh.material) return;

    if (this.state === PAD_STATE.IDLE) {
      this.mesh.material.color.set(this.defaultColor);
      this.mesh.material.emissive.set('#000000');
      this.mesh.material.emissiveIntensity = 0;
      this.mesh.material.roughness = 0.55;
      this.mesh.material.metalness = 0.15;
    } else if (this.state === PAD_STATE.ARMED) {
      this.mesh.material.color.set(this.activeColor);
      this.mesh.material.emissive.set(this.activeColor);
      this.mesh.material.emissiveIntensity = 0.85;
      this.mesh.material.roughness = 0.3;
      this.mesh.material.metalness = 0.1;
    }
  }

  setState(newState) {
    if (this.flashTimeout) {
      clearTimeout(this.flashTimeout);
      this.flashTimeout = null;
    }
    this.state = newState;
    this.programmed = (newState === PAD_STATE.ARMED);
    if (this.mesh) {
      this.mesh.position.y = this.originalLocalY;
    }
    this.applyStateVisuals();
  }

  isStepActive() {
    return this.programmed;
  }

  dispose() {
    if (this.flashTimeout) {
      clearTimeout(this.flashTimeout);
      this.flashTimeout = null;
    }
  }
}

window.PAD_STATE = PAD_STATE;
window.PadMeshController = PadMeshController;
