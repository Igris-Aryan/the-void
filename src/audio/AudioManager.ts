import type { SfxName } from '../core/EventSystem';
import type { AmbientProfile } from '../world/DimensionConfigs';
import { ProceduralAudio, type AmbientBed } from './ProceduralAudio';

interface GravityHum {
  gain: GainNode;
  filter: BiquadFilterNode;
  oscA: OscillatorNode;
  oscB: OscillatorNode;
  oscC: OscillatorNode;
}

const HUM_FREQS: Record<string, [number, number, number]> = {
  attract: [46, 69, 138],
  repel: [58, 87, 174],
  orbit: [52, 104, 156],
};

/**
 * Sound director. It never creates an AudioContext before a user gesture,
 * crossfades procedural ambient beds per dimension and synthesizes all SFX.
 */
export class AudioManager {
  private synth: ProceduralAudio | null = null;
  private master: GainNode | null = null;
  private ambientBus: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private ambientBed: AmbientBed | null = null;
  private ambientName: AmbientProfile | null = null;
  private hum: GravityHum | null = null;
  private humActive = false;
  private humMode = 'attract';
  private masterVolume = 0.8;
  private ambientVolume = 0.65;
  private sfxVolume = 0.8;
  private muted = false;
  private pendingProfile: AmbientProfile = 'threshold';
  available = true;

  /** Create the graph. Call only from a user gesture the first time. */
  init(): void {
    if (this.synth) {
      void this.synth.resume();
      return;
    }
    try {
      const synth = new ProceduralAudio();
      this.synth = synth;
      const ctx = synth.ctx;
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -18;
      compressor.knee.value = 18;
      compressor.ratio.value = 3;
      compressor.attack.value = 0.01;
      compressor.release.value = 0.25;
      compressor.connect(ctx.destination);

      const master = ctx.createGain();
      master.gain.value = 0.0001;
      master.connect(compressor);
      this.master = master;

      const ambientBus = ctx.createGain();
      ambientBus.gain.value = this.ambientVolume;
      ambientBus.connect(master);
      this.ambientBus = ambientBus;

      const sfxBus = ctx.createGain();
      sfxBus.gain.value = this.sfxVolume;
      sfxBus.connect(master);
      this.sfxBus = sfxBus;

      this.applyVolumes(true);
      void synth.resume();
      if (this.pendingProfile) this.startAmbient(this.pendingProfile);
      if (this.humActive) this.setGravityHum(true, this.humMode);
    } catch (error) {
      this.available = false;
      this.synth = null;
      console.warn('[THE VOID] Procedural audio unavailable.', error);
    }
  }

  get isInitialized(): boolean {
    return this.synth !== null;
  }

  get contextState(): string {
    return this.synth ? this.synth.ctx.state : 'none';
  }

  setVolumes(master: number, ambient: number, sfx: number, muted: boolean): void {
    this.masterVolume = Math.max(0, Math.min(1, master));
    this.ambientVolume = Math.max(0, Math.min(1, ambient));
    this.sfxVolume = Math.max(0, Math.min(1, sfx));
    this.muted = muted;
    this.applyVolumes(false);
  }

  private applyVolumes(immediate: boolean): void {
    if (!this.synth || !this.master || !this.ambientBus || !this.sfxBus) return;
    const now = this.synth.ctx.currentTime;
    const masterTarget = this.muted ? 0.0001 : Math.max(0.0001, this.masterVolume * 0.9);
    if (immediate) {
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setValueAtTime(masterTarget, now);
      this.ambientBus.gain.setValueAtTime(Math.max(0.0001, this.ambientVolume), now);
      this.sfxBus.gain.setValueAtTime(Math.max(0.0001, this.sfxVolume), now);
    } else {
      this.master.gain.setTargetAtTime(masterTarget, now, 0.04);
      this.ambientBus.gain.setTargetAtTime(Math.max(0.0001, this.ambientVolume), now, 0.04);
      this.sfxBus.gain.setTargetAtTime(Math.max(0.0001, this.sfxVolume), now, 0.04);
    }
  }

  private startAmbient(profile: AmbientProfile): void {
    if (!this.synth || !this.ambientBus) return;
    if (this.ambientName === profile && this.ambientBed) return;
    if (this.ambientBed) {
      this.ambientBed.stop(1.6);
      this.ambientBed = null;
    }
    this.ambientName = profile;
    try {
      this.ambientBed = this.synth.createAmbient(profile, this.ambientBus);
    } catch (error) {
      console.warn('[THE VOID] Ambient bed failed.', error);
    }
  }

  setDimension(profile: AmbientProfile): void {
    this.pendingProfile = profile;
    if (this.synth) this.startAmbient(profile);
  }

  /** Continuous gravity-field hum layered under the one-shot activation. */
  setGravityHum(active: boolean, mode = 'attract'): void {
    this.humActive = active;
    this.humMode = mode;
    const synth = this.synth;
    if (!synth || !this.sfxBus) return;
    const ctx = synth.ctx;
    const freqs = HUM_FREQS[mode] ?? HUM_FREQS.attract;
    if (active) {
      if (!this.hum) {
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 260;
        filter.Q.value = 1.2;
        const gain = ctx.createGain();
        gain.gain.value = 0.0001;
        const oscA = ctx.createOscillator();
        oscA.type = 'sine';
        oscA.frequency.value = freqs[0];
        const oscB = ctx.createOscillator();
        oscB.type = 'triangle';
        oscB.frequency.value = freqs[1];
        const oscC = ctx.createOscillator();
        oscC.type = 'sine';
        oscC.frequency.value = freqs[2];
        const gB = ctx.createGain();
        gB.gain.value = 0.45;
        const gC = ctx.createGain();
        gC.gain.value = 0.16;
        oscA.connect(filter);
        oscB.connect(gB);
        gB.connect(filter);
        oscC.connect(gC);
        gC.connect(filter);
        filter.connect(gain);
        gain.connect(this.sfxBus);
        oscA.start();
        oscB.start();
        oscC.start();
        this.hum = { gain, filter, oscA, oscB, oscC };
      }
      const now = ctx.currentTime;
      this.hum.oscA.frequency.setTargetAtTime(freqs[0], now, 0.08);
      this.hum.oscB.frequency.setTargetAtTime(freqs[1], now, 0.08);
      this.hum.oscC.frequency.setTargetAtTime(freqs[2], now, 0.08);
      this.hum.filter.frequency.setTargetAtTime(mode === 'repel' ? 360 : 240, now, 0.1);
      this.hum.gain.gain.cancelScheduledValues(now);
      this.hum.gain.gain.setTargetAtTime(0.085, now, 0.07);
    } else if (this.hum) {
      const now = ctx.currentTime;
      const hum = this.hum;
      this.hum = null;
      hum.gain.gain.cancelScheduledValues(now);
      hum.gain.gain.setTargetAtTime(0.0001, now, 0.06);
      window.setTimeout(() => {
        try {
          hum.oscA.stop();
          hum.oscB.stop();
          hum.oscC.stop();
          hum.gain.disconnect();
          hum.filter.disconnect();
        } catch {
          // already disconnected
        }
      }, 520);
    }
  }

  /** Play one of the procedural sound effects. Safe to call before init. */
  playSfx(name: SfxName, intensity = 1): void {
    const synth = this.synth;
    if (!synth || !this.sfxBus) return;
    const dest = this.sfxBus;
    const k = Math.max(0.15, Math.min(1.5, intensity));
    const pan = (): number => Math.random() * 0.5 - 0.25;
    switch (name) {
      case 'ui':
        synth.tone({ freq: 740, endFreq: 660, type: 'sine', duration: 0.07, gain: 0.026 * k, destination: dest });
        break;
      case 'uiConfirm':
        synth.tone({ freq: 523.25, type: 'sine', duration: 0.13, gain: 0.04, destination: dest });
        synth.tone({ freq: 783.99, type: 'sine', duration: 0.2, gain: 0.034, delay: 0.075, destination: dest });
        break;
      case 'deny':
        synth.tone({ freq: 155, endFreq: 98, type: 'triangle', duration: 0.17, gain: 0.055 * k, destination: dest });
        synth.noise({ duration: 0.08, gain: 0.025 * k, filterType: 'lowpass', freq: 300, destination: dest });
        break;
      case 'harvestStart':
        synth.noise({ duration: 0.3, gain: 0.032 * k, attack: 0.04, filterType: 'bandpass', freq: 760, freqEnd: 1900, q: 1.4, pan: pan(), destination: dest });
        synth.tone({ freq: 330, endFreq: 780, type: 'sine', duration: 0.3, gain: 0.026 * k, attack: 0.03, pan: pan(), destination: dest });
        break;
      case 'harvestEmpty':
        synth.tone({ freq: 235, endFreq: 170, type: 'sine', duration: 0.1, gain: 0.02 * k, destination: dest });
        break;
      case 'moteCollect': {
        const base = 520 + Math.random() * 180;
        synth.tone({ freq: base, endFreq: base * 1.5, type: 'sine', duration: 0.32, gain: 0.04 * k, attack: 0.008, pan: pan(), destination: dest });
        synth.tone({ freq: base * 2, type: 'sine', duration: 0.24, gain: 0.016 * k, delay: 0.035, pan: pan(), destination: dest });
        break;
      }
      case 'gravityStart':
        synth.noise({ duration: 0.55, gain: 0.055 * k, attack: 0.06, filterType: 'lowpass', freq: 340, freqEnd: 90, destination: dest });
        synth.tone({ freq: 58, endFreq: 43, type: 'sine', duration: 0.5, gain: 0.055 * k, attack: 0.05, destination: dest });
        break;
      case 'gravityStop':
        synth.tone({ freq: 72, endFreq: 46, type: 'sine', duration: 0.26, gain: 0.035 * k, destination: dest });
        break;
      case 'forge':
        synth.noise({ duration: 0.08, gain: 0.05 * k, filterType: 'bandpass', freq: 1900, q: 2, destination: dest });
        synth.tone({ freq: 190, endFreq: 92, type: 'triangle', duration: 0.34, gain: 0.055 * k, destination: dest });
        synth.tone({ freq: 392, endFreq: 330, type: 'sine', duration: 0.26, gain: 0.026 * k, delay: 0.05, destination: dest });
        break;
      case 'disrupt':
        synth.noise({ duration: 0.36, gain: 0.085 * k, filterType: 'bandpass', freq: 950, freqEnd: 140, q: 0.8, destination: dest });
        synth.tone({ freq: 92, endFreq: 38, type: 'sine', duration: 0.42, gain: 0.08 * k, destination: dest });
        break;
      case 'transform':
        [440, 659.25, 880].forEach((f, i) =>
          synth.tone({ freq: f, type: 'sine', duration: 0.6, gain: 0.026 * k, delay: i * 0.06, pan: pan(), destination: dest }),
        );
        break;
      case 'portalCharge':
        synth.tone({ freq: 150, endFreq: 700, type: 'sawtooth', duration: 0.95, gain: 0.032 * k, attack: 0.15, filter: 500, filterEnd: 2400, q: 1.4, destination: dest });
        synth.noise({ duration: 0.95, gain: 0.035 * k, attack: 0.3, filterType: 'bandpass', freq: 420, freqEnd: 1900, q: 1.6, destination: dest });
        break;
      case 'portalEnter':
        synth.noise({ duration: 0.95, gain: 0.11 * k, attack: 0.02, filterType: 'lowpass', freq: 1500, freqEnd: 80, destination: dest });
        synth.tone({ freq: 120, endFreq: 44, type: 'sine', duration: 1.1, gain: 0.075 * k, destination: dest });
        synth.tone({ freq: 680, endFreq: 160, type: 'sine', duration: 0.5, gain: 0.025 * k, delay: 0.04, destination: dest });
        break;
      case 'discovery':
        [392, 587.33, 783.99, 1174.66].forEach((f, i) =>
          synth.tone({ freq: f, type: 'sine', duration: 0.95, gain: 0.034 * k, delay: i * 0.115, attack: 0.02, pan: pan(), destination: dest }),
        );
        synth.tone({ freq: 196, type: 'sine', duration: 1.6, gain: 0.028 * k, attack: 0.3, destination: dest });
        break;
      case 'unlock':
        synth.tone({ freq: 440, type: 'sine', duration: 0.55, gain: 0.038 * k, destination: dest });
        synth.tone({ freq: 659.25, type: 'sine', duration: 0.8, gain: 0.034 * k, delay: 0.095, destination: dest });
        synth.noise({ duration: 0.3, gain: 0.014 * k, filterType: 'highpass', freq: 2600, destination: dest });
        break;
      case 'event':
        synth.tone({ freq: 65.41, endFreq: 61.74, type: 'triangle', duration: 2.9, gain: 0.036 * k, attack: 0.9, filter: 380, destination: dest });
        synth.tone({ freq: 98, type: 'sine', duration: 2.6, gain: 0.024 * k, attack: 1.0, delay: 0.25, destination: dest });
        synth.noise({ duration: 2.6, gain: 0.03 * k, attack: 0.8, filterType: 'lowpass', freq: 280, destination: dest });
        break;
      case 'respawn':
        synth.noise({ duration: 0.42, gain: 0.055 * k, attack: 0.05, filterType: 'bandpass', freq: 300, freqEnd: 1500, q: 1.1, destination: dest });
        synth.tone({ freq: 190, endFreq: 640, type: 'sine', duration: 0.38, gain: 0.032 * k, attack: 0.04, destination: dest });
        break;
      case 'footstep':
        synth.noise({ duration: 0.055, gain: 0.014 * k, attack: 0.004, filterType: 'lowpass', freq: 340 + Math.random() * 140, q: 0.8, pan: pan(), destination: dest });
        break;
      case 'journal':
        synth.noise({ duration: 0.1, gain: 0.014 * k, filterType: 'highpass', freq: 2800, destination: dest });
        synth.tone({ freq: 880, type: 'sine', duration: 0.09, gain: 0.02 * k, destination: dest });
        break;
      case 'attune':
        synth.tone({ freq: 440, endFreq: 660, type: 'sine', duration: 0.32, gain: 0.034 * k, attack: 0.04, destination: dest });
        synth.noise({ duration: 0.25, gain: 0.018 * k, filterType: 'bandpass', freq: 2000, q: 1.2, destination: dest });
        break;
    }
  }

  dispose(): void {
    if (this.ambientBed) {
      this.ambientBed.stop(0.1);
      this.ambientBed = null;
    }
    if (this.hum) {
      try {
        this.hum.oscA.stop();
        this.hum.oscB.stop();
        this.hum.oscC.stop();
      } catch {
        // ignore
      }
      this.hum = null;
    }
    if (this.synth) {
      const ctx = this.synth.ctx;
      window.setTimeout(() => {
        void ctx.close().catch(() => undefined);
      }, 350);
    }
    this.synth = null;
  }
}
