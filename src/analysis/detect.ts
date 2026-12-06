/**
 * Is anything playing, and is it likely to be music?
 *
 * HEURISTIC, not a trained classifier. Over the last ~4 s it combines:
 *  - tonality      (1 − spectral flatness): music sustains pitched content;
 *  - pulse         (peak autocorrelation of the onset envelope at 0.3–1.5 s):
 *                  most music has a regular beat;
 *  - continuity    (share of frames far below the window's typical level):
 *                  speech has frequent pauses, music rarely does;
 *  - syllable rate (energy modulation at 3–7 Hz vs. all modulation):
 *                  a hallmark of speech.
 * Weights were set on synthetic signals (see analysis.test.ts) and must be
 * checked against real audio on the user's PC. A trained model (e.g. YAMNet)
 * is the planned replacement.
 */
import type { FrameFeatures } from './frames';

export const SILENCE_DB = -55;

export interface MusicEvidence {
  tonality: number;
  pulse: number;
  pauses: number;
  syllabic: number;
  /** 0…1 */
  likelihood: number;
}

function autocorrPeak(x: number[], minLag: number, maxLag: number): number {
  const n = x.length;
  const mean = x.reduce((a, b) => a + b, 0) / n;
  const y = x.map((v) => v - mean);
  let e0 = 0;
  for (const v of y) e0 += v * v;
  if (e0 <= 1e-12) return 0;
  let best = 0;
  for (let lag = minLag; lag <= Math.min(maxLag, n - 2); lag++) {
    let s = 0;
    for (let i = 0; i + lag < n; i++) s += y[i] * y[i + lag];
    best = Math.max(best, s / e0);
  }
  return Math.max(0, Math.min(1, best));
}

/** Share of the envelope's modulation energy in a band (Hz), via a small DFT. */
function modulationShare(env: number[], fps: number, lo: number, hi: number): number {
  const n = env.length;
  const mean = env.reduce((a, b) => a + b, 0) / n;
  let band = 0, total = 0;
  for (let k = 1; k < n / 2; k++) {
    const f = (k * fps) / n;
    if (f > 12) break;
    let re = 0, im = 0;
    for (let i = 0; i < n; i++) {
      const a = (-2 * Math.PI * k * i) / n;
      re += (env[i] - mean) * Math.cos(a);
      im += (env[i] - mean) * Math.sin(a);
    }
    const p = re * re + im * im;
    if (f >= 0.5) total += p;
    if (f >= lo && f <= hi) band += p;
  }
  return total > 0 ? band / total : 0;
}

export function musicEvidence(frames: FrameFeatures[], hopSec: number): MusicEvidence {
  const active = frames.filter((f) => f.db > SILENCE_DB);
  if (active.length < frames.length * 0.5 || frames.length < 20) return { tonality: 0, pulse: 0, pauses: 1, syllabic: 0, likelihood: 0 };
  const fps = 1 / hopSec;
  const tonality = 1 - active.reduce((a, f) => a + f.flatness, 0) / active.length;
  const pulse = autocorrPeak(frames.map((f) => f.flux), Math.round(0.3 * fps), Math.round(1.5 * fps));
  const dbs = frames.map((f) => f.db).sort((a, b) => a - b);
  const typical = dbs[Math.floor(dbs.length * 0.7)];
  const pauses = frames.filter((f) => f.db < typical - 15).length / frames.length;
  const env = frames.map((f) => Math.pow(10, f.db / 20));
  const syllabic = modulationShare(env, fps, 3, 7);
  // flatness of white noise is ≈0.56 in this band, so tonality below ≈0.5 is noise-like
  const tonal = Math.max(0, Math.min(1, (tonality - 0.5) / 0.4));
  const z = -2 + 3 * tonal + 2.5 * pulse - 8 * pauses - 1 * syllabic;
  const likelihood = 1 / (1 + Math.exp(-3 * z));
  return { tonality, pulse, pauses, syllabic, likelihood };
}
