/**
 * Musical fingerprint: turns an AudioAnalysis into
 *   - a normalised feature vector (similarity + spatial projection)
 *   - a visual identity (colour, texture, motion)
 *
 * Colour is NOT a genre lookup. Hue is a weighted circular vote between
 * valence, key (circle of fifths), airiness, acoustic warmth, aggression and
 * electronic danceability; chroma follows energy; lightness follows spectral
 * brightness and valence. Combinations of traits therefore produce colours.
 */
import type { AudioAnalysis, Fingerprint } from '../data/types';
import { circularMeanDeg, oklchToLinearSrgbMapped } from './color';

export const FEATURE_NAMES = [
  'energy',
  'valence',
  'danceability',
  'acousticness',
  'instrumentalness',
  'brightness',
  'warmth',
  'roughness',
  'airiness',
  'tempo',
  'minor',
  'keyX',
  'keyY',
] as const;

/** Relative importance of each feature for similarity. */
export const FEATURE_WEIGHTS = [1.4, 1.3, 0.8, 1.0, 0.6, 0.9, 0.6, 1.0, 0.8, 0.9, 0.5, 0.25, 0.25];

export function tempoNorm(bpm: number): number {
  return Math.min(1, Math.max(0, (bpm - 50) / 150));
}

/** Position of a key on the circle of fifths (0..11). Relative minors share a position with their major. */
export function circleOfFifths(key: number, mode: 'major' | 'minor'): number {
  const majorEquivalent = mode === 'minor' ? (key + 3) % 12 : key;
  return (majorEquivalent * 7) % 12;
}

export function featureVector(a: AudioAnalysis): number[] {
  const cof = (circleOfFifths(a.key, a.mode) / 12) * Math.PI * 2;
  return [
    a.energy,
    a.valence,
    a.danceability,
    a.acousticness,
    a.instrumentalness,
    a.brightness,
    a.timbre.warmth,
    a.timbre.roughness,
    a.timbre.airiness,
    tempoNorm(a.bpm),
    a.mode === 'minor' ? 1 : 0,
    0.5 + 0.5 * Math.cos(cof),
    0.5 + 0.5 * Math.sin(cof),
  ];
}

export function fingerprintColor(a: AudioAnalysis): { L: number; C: number; h: number } {
  const cof = circleOfFifths(a.key, a.mode);
  const { energy: e, valence: v, danceability: d, acousticness: ac, brightness: b } = a;
  const { warmth: w, roughness: r, airiness: air } = a.timbre;
  const h = circularMeanDeg([
    // sad blue → violet → rose → happy amber
    { h: (255 + 165 * v) % 360, w: 0.85 },
    // key colouring — neighbouring keys get neighbouring hues
    { h: cof * 30, w: 0.4 },
    // spacious / reverberant → cyan
    { h: 200, w: 0.95 * air * (1 - 0.45 * e) },
    // acoustic warmth → amber-earth
    { h: 55, w: 0.55 * ac * w },
    // aggression: rough + energetic + dark → deep red
    { h: 18, w: 1.1 * r * e * (1 - v * 0.6) },
    // electronic dance → electric magenta
    { h: 315, w: 0.45 * d * (1 - ac) * e },
    // cold electronics, low warmth → teal
    { h: 175, w: 0.6 * (1 - w) * (1 - ac) },
  ]);
  const C = Math.min(0.21, 0.035 + 0.17 * (0.35 + 0.65 * e) * (1 - 0.35 * ac) * (0.75 + 0.25 * v));
  const L = Math.min(0.88, Math.max(0.26, 0.3 + 0.36 * b + 0.14 * v + 0.05 * air - 0.06 * r * (1 - v)));
  return { L, C, h };
}

export function computeFingerprint(a: AudioAnalysis): Fingerprint {
  const { L, C, h } = fingerprintColor(a);
  return {
    trackId: a.trackId,
    vector: featureVector(a),
    color: oklchToLinearSrgbMapped(L, C, h),
    texture: Math.min(1, a.timbre.roughness * 0.85 + (1 - a.acousticness) * 0.1),
    motion: Math.min(1, tempoNorm(a.bpm) * 0.55 + a.energy * 0.45),
  };
}

/** Weighted euclidean distance between two feature vectors. */
export function featureDistance(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    s += FEATURE_WEIGHTS[i] * d * d;
  }
  return Math.sqrt(s);
}

/** Sonic similarity in 0..1. */
export function similarity(a: number[], b: number[]): number {
  const d = featureDistance(a, b);
  return Math.exp(-(d * d) / 0.9);
}
