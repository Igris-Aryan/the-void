import type { AmbientProfile } from '../world/DimensionConfigs';

export interface ToneOptions {
  freq: number;
  endFreq?: number;
  type?: OscillatorType;
  duration: number;
  gain: number;
  attack?: number;
  delay?: number;
  pan?: number;
  filter?: number;
  filterEnd?: number;
  q?: number;
  destination?: AudioNode;
  detune?: number;
}

export interface NoiseOptions {
  duration: number;
  gain: number;
  attack?: number;
  delay?: number;
  filterType?: BiquadFilterType;
  freq?: number;
  freqEnd?: number;
  q?: number;
  pan?: number;
  destination?: AudioNode;
}

export interface AmbientBed {
  name: AmbientProfile;
  stop: (fade?: number) => void;
}

interface ProfileDef {
  root: number;
  intervals: number[];
  filter: number;
  droneLevel: number;
  lfo: number;
  airFreq: number;
  airQ: number;
  airLevel: number;
  shimmer: number[];
}

const PROFILES: Record<AmbientProfile, ProfileDef> = {
  threshold: {
    root: 43.65,
    intervals: [1, 1.5, 2, 3, 4],
    filter: 185,
    droneLevel: 0.24,
    lfo: 0.065,
    airFreq: 260,
    airQ: 0.6,
    airLevel: 0.14,
    shimmer: [440, 587.33, 659.25],
  },
  crimson: {
    root: 36.71,
    intervals: [1, 1.5, 2, 2.25, 3],
    filter: 150,
    droneLevel: 0.27,
    lfo: 0.05,
    airFreq: 190,
    airQ: 0.8,
    airLevel: 0.18,
    shimmer: [220, 261.63, 329.63],
  },
  violet: {
    root: 49,
    intervals: [1, 1.5, 2, 2.5, 3, 4],
    filter: 235,
    droneLevel: 0.2,
    lfo: 0.085,
    airFreq: 410,
    airQ: 0.5,
    airLevel: 0.12,
    shimmer: [587.33, 698.46, 880, 987.77],
  },
  cyan: {
    root: 65.41,
    intervals: [1, 1.5, 2, 3, 4],
    filter: 275,
    droneLevel: 0.18,
    lfo: 0.045,
    airFreq: 560,
    airQ: 0.55,
    airLevel: 0.11,
    shimmer: [783.99, 1046.5, 1174.66],
  },
};

/**
 * Low-level synthesis toolkit: oscillators with envelopes, filtered noise,
 * and evolving ambient beds. No audio assets are loaded.
 */
export class ProceduralAudio {
  readonly ctx: AudioContext;
  private readonly noiseBuffer: AudioBuffer;

  constructor() {
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) throw new Error('Web Audio API is not supported');
    this.ctx = new Ctor({ latencyHint: 'interactive' });
    const length = Math.floor(this.ctx.sampleRate * 2);
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuffer = buffer;
  }

  resume(): Promise<void> {
    if (this.ctx.state === 'suspended') {
      return this.ctx.resume().catch(() => undefined);
    }
    return Promise.resolve();
  }

  private chain(input: AudioNode, output: AudioNode, pan?: number): void {
    if (pan !== undefined && Math.abs(pan) > 0.001 && typeof this.ctx.createStereoPanner === 'function') {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, pan));
      input.connect(panner);
      panner.connect(output);
    } else {
      input.connect(output);
    }
  }

  /** Schedule a single enveloped oscillator note. */
  tone(opts: ToneOptions): void {
    const ctx = this.ctx;
    const t0 = ctx.currentTime + (opts.delay ?? 0);
    const dur = Math.max(0.03, opts.duration);
    const attack = Math.max(0.004, Math.min(opts.attack ?? 0.01, dur * 0.5));
    const gain = Math.max(0.0002, opts.gain);
    const osc = ctx.createOscillator();
    osc.type = opts.type ?? 'sine';
    osc.frequency.setValueAtTime(Math.max(1, opts.freq), t0);
    if (opts.endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, opts.endFreq), t0 + dur);
    }
    if (opts.detune) osc.detune.value = opts.detune;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.exponentialRampToValueAtTime(gain, t0 + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    let last: AudioNode = osc;
    if (opts.filter !== undefined) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(Math.max(20, opts.filter), t0);
      if (opts.filterEnd !== undefined) {
        filter.frequency.exponentialRampToValueAtTime(Math.max(20, opts.filterEnd), t0 + dur);
      }
      filter.Q.value = opts.q ?? 0.7;
      last.connect(filter);
      last = filter;
    }
    last.connect(env);
    this.chain(env, opts.destination ?? ctx.destination, opts.pan);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
    osc.onended = () => {
      try {
        osc.disconnect();
        env.disconnect();
        if (last !== osc) last.disconnect();
      } catch {
        // already disconnected
      }
    };
  }

  /** Schedule an enveloped filtered-noise burst or sweep. */
  noise(opts: NoiseOptions): void {
    const ctx = this.ctx;
    const t0 = ctx.currentTime + (opts.delay ?? 0);
    const dur = Math.max(0.03, opts.duration);
    const attack = Math.max(0.004, Math.min(opts.attack ?? 0.01, dur * 0.5));
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = opts.filterType ?? 'lowpass';
    const baseFreq = Math.max(20, opts.freq ?? 800);
    filter.frequency.setValueAtTime(baseFreq, t0);
    if (opts.freqEnd !== undefined) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(20, opts.freqEnd), t0 + dur);
    }
    filter.Q.value = opts.q ?? 0.7;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.exponentialRampToValueAtTime(Math.max(0.0002, opts.gain), t0 + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter);
    filter.connect(env);
    this.chain(env, opts.destination ?? ctx.destination, opts.pan);
    // random start offset so repeated bursts never sound identical
    src.start(t0, Math.random() * 1.5);
    src.stop(t0 + dur + 0.05);
    src.onended = () => {
      try {
        src.disconnect();
        filter.disconnect();
        env.disconnect();
      } catch {
        // already disconnected
      }
    };
  }

  /**
   * Create a low, slowly evolving drone bed for a dimension. Returns a handle
   * that fades the bed out and releases every node.
   */
  createAmbient(profile: AmbientProfile, destination: AudioNode): AmbientBed {
    const ctx = this.ctx;
    const p = PROFILES[profile];
    const now = ctx.currentTime;
    const bed = ctx.createGain();
    bed.gain.setValueAtTime(0.0001, now);
    bed.connect(destination);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = p.filter;
    filter.Q.value = 0.55;
    filter.connect(bed);

    const nodes: AudioScheduledSourceNode[] = [];
    p.intervals.forEach((ratio, i) => {
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'sine' : i === 1 ? 'triangle' : 'sine';
      osc.frequency.value = p.root * ratio;
      osc.detune.value = (i - 2) * 3 + (i % 2 === 0 ? -2 : 2);
      const g = ctx.createGain();
      g.gain.value = 0.34 / (i + 1);
      osc.connect(g);
      g.connect(filter);
      osc.start(now);
      nodes.push(osc);
      if (i === 0) {
        // beating twin for the root, very slow and slightly detuned
        const twin = ctx.createOscillator();
        twin.type = 'sine';
        twin.frequency.value = p.root + 0.11;
        const tg = ctx.createGain();
        tg.gain.value = 0.2;
        twin.connect(tg);
        tg.connect(filter);
        twin.start(now);
        nodes.push(twin);
      }
    });

    // filtered air
    const air = ctx.createBufferSource();
    air.buffer = this.noiseBuffer;
    air.loop = true;
    const airFilter = ctx.createBiquadFilter();
    airFilter.type = 'bandpass';
    airFilter.frequency.value = p.airFreq;
    airFilter.Q.value = p.airQ;
    const airGain = ctx.createGain();
    airGain.gain.value = p.airLevel;
    air.connect(airFilter);
    airFilter.connect(airGain);
    airGain.connect(bed);
    air.start(now);
    nodes.push(air);

    // slow swell on the bed level
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = p.lfo;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = p.droneLevel * 0.22;
    lfo.connect(lfoGain);
    lfoGain.connect(bed.gain);
    lfo.start(now);
    nodes.push(lfo);

    // slow filter drift
    const lfo2 = ctx.createOscillator();
    lfo2.type = 'sine';
    lfo2.frequency.value = p.lfo * 0.63 + 0.011;
    const lfo2Gain = ctx.createGain();
    lfo2Gain.gain.value = p.filter * 0.2;
    lfo2.connect(lfo2Gain);
    lfo2Gain.connect(filter.frequency);
    lfo2.start(now);
    nodes.push(lfo2);

    bed.gain.exponentialRampToValueAtTime(p.droneLevel, now + 2.4);

    let stopped = false;
    let timer = 0;
    const scheduleShimmer = (): void => {
      if (stopped) return;
      const freq = p.shimmer[Math.floor(Math.random() * p.shimmer.length)];
      this.tone({
        freq,
        endFreq: freq * 1.003,
        type: 'sine',
        duration: 5.5,
        gain: 0.036,
        attack: 2.1,
        pan: Math.random() * 1.4 - 0.7,
        destination: bed,
      });
      if (Math.random() < 0.55) {
        this.tone({
          freq: freq * 1.5,
          type: 'sine',
          duration: 4.6,
          gain: 0.018,
          attack: 1.8,
          delay: 0.45,
          pan: Math.random() * 1.4 - 0.7,
          destination: bed,
        });
      }
      timer = window.setTimeout(scheduleShimmer, 8500 + Math.random() * 7500);
    };
    timer = window.setTimeout(scheduleShimmer, 5200 + Math.random() * 3500);

    return {
      name: profile,
      stop: (fade = 1.4) => {
        if (stopped) return;
        stopped = true;
        window.clearTimeout(timer);
        const t = ctx.currentTime;
        const safeFade = Math.max(0.05, fade);
        try {
          bed.gain.cancelScheduledValues(t);
          bed.gain.setValueAtTime(Math.max(0.0001, bed.gain.value), t);
          bed.gain.exponentialRampToValueAtTime(0.0001, t + safeFade);
        } catch {
          // ignore automation edge cases
        }
        window.setTimeout(() => {
          for (const node of nodes) {
            try {
              node.stop();
            } catch {
              // already stopped
            }
          }
          try {
            bed.disconnect();
            filter.disconnect();
          } catch {
            // ignore
          }
        }, (safeFade + 0.15) * 1000);
      },
    };
  }
}
