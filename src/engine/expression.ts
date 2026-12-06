/**
 * Stage C — dynamic musical expression during playback.
 *
 * A track keeps its canonical colour identity; playback only adds BOUNDED,
 * SMOOTHED modulation on top of it:
 *
 *   section level (τ ≈ 2 s)   → lightness, chroma and a tiny hue drift
 *   short level   (τ ≈ 0.25 s) → bass waves, high-frequency ripples, pulses
 *
 * Both time constants are starting engineering parameters, not established
 * values. Mappings (bass → broad slow waves, highs → fine ripples, rhythm →
 * pulses, energy → luminosity) are design hypotheses to be tested.
 *
 * SIMULATED: no audio is decoded. `simulatedFrame` synthesises a plausible,
 * deterministic feature timeline (sections, beats, band energies) from the
 * track's analysis. A real implementation would feed `ExpressionFollower`
 * with frames from an analyser (e.g. Web Audio FFT on licensed audio).
 */
import type { AudioAnalysis } from '../data/types';
import type { MusicalFeatures } from './features';

/** Raw (unsmoothed) per-moment features, all 0..1. */
export interface ExpressionFrame {
  /** Low-band energy. */
  bass: number;
  /** High-band activity. */
  high: number;
  /** Onset strength (rhythmic attacks). */
  onset: number;
  /** Overall energy of the current passage. */
  energy: number;
}

/** Bounded modulation the renderer applies around the playing track. */
export interface Modulation {
  /** Added to OKLab L. Bounded by EXPRESSION_BOUNDS.lightness. */
  lightness: number;
  /** Multiplies chroma. Bounded by EXPRESSION_BOUNDS.chroma. */
  chroma: number;
  /** Hue rotation in degrees. Bounded by EXPRESSION_BOUNDS.hueDeg. */
  hueDeg: number;
  /** 0..1 broad, slow waves. */
  bass: number;
  /** 0..1 fine surface ripples. */
  ripple: number;
  /** 0..1 rhythmic pulse. */
  pulse: number;
}

export const EXPRESSION_TIMESCALES = { sectionSec: 2, shortSec: 0.25 } as const;
export const EXPRESSION_BOUNDS = { lightness: 0.05, chroma: [0.9, 1.12] as const, hueDeg: 4 } as const;
export const NEUTRAL_MODULATION: Modulation = { lightness: 0, chroma: 1, hueDeg: 0, bass: 0, ripple: 0, pulse: 0 };

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const hash = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
const smooth = (t: number) => t * t * (3 - 2 * t);

/** Deterministic simulated feature timeline. */
export function simulatedFrame(a: AudioAnalysis, f: MusicalFeatures, t: number): ExpressionFrame {
  const beatSec = 60 / Math.max(40, a.bpm);
  // sections of ~16 bars, kept between 12 and 40 seconds
  const sectionLen = clamp(64 * beatSec, 12, 40);
  const seed = a.trackId.length * 13 + a.bpm;
  const level = (k: number) => {
    if (k <= 0) return 0.55; // intro
    return 0.6 + 0.4 * hash(seed + k); // later sections vary
  };
  const k = Math.floor(t / sectionLen);
  const into = t - k * sectionLen;
  const fade = smooth(clamp(into / 1.5, 0, 1)); // 1.5 s crossfade between sections
  const sectionLevel = level(k - 1) + (level(k) - level(k - 1)) * fade;
  const energy = clamp(a.energy * sectionLevel + 0.1 * f.affect.arousal, 0, 1);

  const beat = t / beatSec;
  const perc = f.acoustic.percussive;
  const kick = Math.exp(-(beat - Math.floor(beat)) * 7) * perc;
  const hat = Math.exp(-(beat * 2 - Math.floor(beat * 2)) * 12) * perc;
  const bright = f.acoustic.brightnessBark;
  return {
    bass: clamp(energy * (0.45 + 0.4 * (1 - bright)) + 0.35 * kick, 0, 1),
    high: clamp(energy * (0.3 + 0.5 * bright) + 0.25 * hat, 0, 1),
    onset: clamp(Math.max(kick, hat * 0.6), 0, 1),
    energy,
  };
}

/**
 * Two-timescale smoother. Exponential moving averages with time constants
 * τ_section and τ_short; output always within EXPRESSION_BOUNDS.
 */
export class ExpressionFollower {
  private slow = { energy: 0, high: 0 };
  private fast = { bass: 0, high: 0, onset: 0 };
  private primed = false;
  /** 0..1 fade so play/pause never pops. */
  private gain = 0;

  constructor(private baseline: number, private timescales: { sectionSec: number; shortSec: number } = EXPRESSION_TIMESCALES) {}

  /** Still fading in or out (output not yet neutral). */
  get active(): boolean {
    return this.gain > 0.01;
  }

  reset(baseline: number) {
    this.baseline = baseline;
    this.primed = false;
    this.gain = 0;
  }

  update(frame: ExpressionFrame | null, dt: number): Modulation {
    const playing = !!frame;
    const fr = frame ?? { bass: 0, high: 0, onset: 0, energy: this.baseline };
    if (!this.primed && frame) {
      this.slow = { energy: fr.energy, high: fr.high };
      this.fast = { bass: fr.bass, high: fr.high, onset: fr.onset };
      this.primed = true;
    }
    const as = 1 - Math.exp(-dt / this.timescales.sectionSec);
    const af = 1 - Math.exp(-dt / this.timescales.shortSec);
    this.slow.energy += (fr.energy - this.slow.energy) * as;
    this.slow.high += (fr.high - this.slow.high) * as;
    this.fast.bass += (fr.bass - this.fast.bass) * af;
    this.fast.high += (fr.high - this.fast.high) * af;
    this.fast.onset += (fr.onset - this.fast.onset) * af;
    this.gain += ((playing ? 1 : 0) - this.gain) * (1 - Math.exp(-dt / 0.6));

    const B = EXPRESSION_BOUNDS;
    const dev = this.slow.energy - this.baseline;
    const g = this.gain;
    return {
      lightness: clamp(dev * 0.12, -B.lightness, B.lightness) * g,
      chroma: 1 + (clamp(1 + dev * 0.3, B.chroma[0], B.chroma[1]) - 1) * g,
      hueDeg: clamp((this.slow.high - 0.5) * 6, -B.hueDeg, B.hueDeg) * g,
      bass: clamp(this.fast.bass, 0, 1) * g,
      ripple: clamp(this.fast.high, 0, 1) * g,
      pulse: clamp(this.fast.onset, 0, 1) * g,
    };
  }
}
