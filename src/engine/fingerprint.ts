/**
 * Musical fingerprint: turns an AudioAnalysis into
 *   - a normalised feature vector (similarity + spatial projection)
 *   - a visual identity (colour, texture, motion)
 *
 * Colour comes from the research-grounded colour engine (features.ts →
 * colorModel.ts): perceived-emotion estimates first, residual acoustic
 * refinements second, all in OKLCH with gamut mapping. There is no key,
 * note or genre → hue mapping. See docs/RESEARCH.md.
 */
import type { AudioAnalysis, Fingerprint } from '../data/types';
import { linearSrgbToOklab } from './color';
import { colorIdentity } from './colorModel';
import { extractFeatures, tempoNorm } from './features';

export { tempoNorm };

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

export function computeFingerprint(a: AudioAnalysis): Fingerprint {
  const features = extractFeatures(a);
  const full = colorIdentity(features, 'affect+acoustic');
  const affectOnly = colorIdentity(features, 'affect');
  const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
  return {
    trackId: a.trackId,
    vector: featureVector(a),
    color: full.rgb,
    lab: linearSrgbToOklab(full.rgb),
    colorAffectOnly: affectOnly.rgb,
    labAffectOnly: linearSrgbToOklab(affectOnly.rgb),
    features,
    // surface grain: timbral roughness, plus percussive balance not explained by affect
    texture: clamp01(a.timbre.roughness * 0.8 + 0.06 * Math.max(-1.5, Math.min(1.5, features.residual.percussive)) + 0.05),
    // movement speed: arousal estimate and tempo
    motion: clamp01(features.affect.arousal * 0.6 + tempoNorm(a.bpm) * 0.4),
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
