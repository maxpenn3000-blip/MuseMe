/**
 * Key and tempo estimation with Essentia.js (AGPL-3.0, MTG / UPF).
 * Used by the Sonic Listener (desktop). The web app does not import this file.
 */
import type { Estimator, KeyEstimate } from './listener';

const PITCH: Record<string, number> = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };

export interface EssentiaLike {
  arrayToVector(a: Float32Array): any;
  KeyExtractor(...args: any[]): { key: string; scale: string; strength: number };
  PercivalBpmEstimator(...args: any[]): { bpm: number };
  version: string;
}

export function essentiaEstimator(e: EssentiaLike): Estimator {
  const withVector = <T>(x: Float32Array, fn: (v: any) => T): T => {
    const v = e.arrayToVector(x);
    try {
      return fn(v);
    } finally {
      v.delete?.(); // free WASM memory
    }
  };
  return {
    name: `Essentia.js ${e.version}`,
    key(x, sr): KeyEstimate | null {
      const r = withVector(x, (v) => e.KeyExtractor(v, true, 4096, 4096, 12, 3500, 60, 25, 0.2, 'bgate', sr, 0.0001, 440, 'cosine', 'hann'));
      const tonic = PITCH[r.key];
      if (tonic === undefined || !Number.isFinite(r.strength)) return null;
      return { tonic, mode: r.scale === 'minor' ? 'minor' : 'major', strength: Math.max(0, Math.min(1, r.strength)) };
    },
    bpm(x, sr) {
      const r = withVector(x, (v) => e.PercivalBpmEstimator(v, 1024, 2048, 128, 128, 210, 50, sr));
      return Number.isFinite(r.bpm) && r.bpm > 0 ? r.bpm : null;
    },
  };
}
