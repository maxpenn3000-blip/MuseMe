/**
 * Stage A — musical feature extraction for the colour engine.
 *
 * Turns an AudioAnalysis into two clearly separated groups:
 *   1. affect   — ESTIMATES of perceived emotion (valence, arousal). These are
 *                 the primary drivers of colour (Palmer et al. 2013; Whiteford
 *                 et al. 2018: music–colour associations are largely mediated
 *                 by emotion). They describe emotion a listener would likely
 *                 *perceive* in the music — not emotion the music expresses by
 *                 intent, nor emotion it induces in any particular listener.
 *   2. acoustic — physical descriptors (Bark-scaled spectral brightness,
 *                 percussive/harmonic balance, harmonic tension).
 *
 * Double counting: acoustic descriptors overlap with the affect estimates
 * (bright, energetic music tends to be rated more positive and more
 * arousing). Before an acoustic descriptor refines colour, the part of it
 * that affect already explains is removed by ordinary least squares
 * (`residualize`). Only the residual — what affect does NOT explain — is
 * passed on. The regression is fitted once and FROZEN (like the spatial
 * projection), so adding tracks never recolours existing ones.
 *
 * Loudness: whole-track RMS / loudness is deliberately NOT used. Mastering
 * and loudness normalisation make it a poor proxy for intensity.
 *
 * What is simulated: every input comes from the simulated catalog. Where a
 * real pipeline would measure something we don't have (spectral centroid in
 * Hz, percussive/harmonic energy ratio) we derive a labelled proxy; real
 * measurements, if present on the analysis, always take precedence.
 */
import type { AudioAnalysis } from '../data/types';

export interface AffectEstimate {
  /** Perceived valence estimate, 0 (negative) .. 1 (positive). */
  valence: number;
  /** Perceived arousal estimate, 0 (calm) .. 1 (energetic). */
  arousal: number;
}

export interface AcousticFeatures {
  /** Spectral brightness on a Bark (perceptual frequency) scale, 0..1. */
  brightnessBark: number;
  /** Percussive share of energy, 0 (harmonic) .. 1 (percussive). */
  percussive: number;
  /** Harmonic tension of the progression, 0 (stable) .. 1 (tense). */
  tension: number;
  /** True for each value derived from a proxy instead of a measurement. */
  proxy: { brightness: boolean; percussive: boolean; tension: boolean };
}

export interface ResidualFeatures {
  /** Brightness not explained by affect, as a z-score. */
  brightness: number;
  /** Percussive balance not explained by affect, as a z-score. */
  percussive: number;
  /** Tension not explained by affect, as a z-score. */
  tension: number;
}

export interface MusicalFeatures {
  affect: AffectEstimate;
  /**
   * How much the affect estimate can be trusted, 0..1. 1 for the simulated
   * catalog (its values are the "truth" of that fiction); lower for real
   * sources; 0 when nothing was analysed.
   */
  confidence: number;
  acoustic: AcousticFeatures;
  residual: ResidualFeatures;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
export const tempoNorm = (bpm: number) => clamp01((bpm - 50) / 150);

/* ───────────── affect ───────────── */

/**
 * Arousal estimate. Weights are ENGINEERING HEURISTICS (untested): energy
 * dominates; tempo, rhythmic drive and roughness add to it. A real system
 * should replace this with a model trained on perceived-arousal ratings.
 */
export const AROUSAL_WEIGHTS = { energy: 0.55, tempo: 0.2, roughness: 0.15, rhythm: 0.1 } as const;

export function estimateAffect(a: AudioAnalysis): AffectEstimate {
  if (a.affect) return { valence: clamp01(a.affect.valence), arousal: clamp01(a.affect.arousal) };
  const w = AROUSAL_WEIGHTS;
  const arousal = clamp01(w.energy * a.energy + w.tempo * tempoNorm(a.bpm) + w.roughness * a.timbre.roughness + w.rhythm * a.danceability);
  // Valence: the analysis already carries a perceived-valence estimate.
  // Mode (major/minor) is NOT added on top: its influence is culturally
  // contingent and, where real, already reflected in the valence estimate.
  return { valence: clamp01(a.valence), arousal };
}

/* ───────────── acoustic ───────────── */

/** Traunmüller (1990) Hz → Bark. */
export function hzToBark(f: number): number {
  return (26.81 * f) / (1960 + f) - 0.53;
}

/** Nominal centroid range used to normalise brightness. */
const CENTROID_MIN_HZ = 400;
const CENTROID_MAX_HZ = 8000;
const BARK_MIN = hzToBark(CENTROID_MIN_HZ);
const BARK_MAX = hzToBark(CENTROID_MAX_HZ);

/**
 * Simulated data only gives a 0..1 brightness proxy. Interpret it as a
 * log-spaced spectral centroid between 400 Hz and 8 kHz (a proxy, flagged).
 */
export function proxyCentroidHz(brightness01: number): number {
  return CENTROID_MIN_HZ * Math.pow(CENTROID_MAX_HZ / CENTROID_MIN_HZ, clamp01(brightness01));
}

export function brightnessBarkNorm(centroidHz: number): number {
  return clamp01((hzToBark(centroidHz) - BARK_MIN) / (BARK_MAX - BARK_MIN));
}

/**
 * Harmonic tension per roman-numeral chord. HEURISTIC values from common
 * functional-harmony practice (tonic stable; dominant and diminished
 * tense; chromatic ♭II tense; added 7ths add a little). Not a validated
 * perceptual scale.
 */
export function chordTension(token: string): number {
  const t = token.trim();
  if (!t) return 0;
  const flat = t.startsWith('♭') || t.startsWith('b');
  const core = t.replace(/^[♭b#♯]/, '');
  const numeral = (core.match(/^(vii|VII|iii|III|vi|VI|iv|IV|ii|II|v|V|i|I)/) ?? [''])[0];
  const base: Record<string, number> = { i: 0, ii: 0.35, iii: 0.3, iv: 0.2, v: 0.5, vi: 0.25, vii: 0.85 };
  let x = base[numeral.toLowerCase()] ?? 0.3;
  if (numeral === 'V') x = 0.6; // major dominant
  if (flat && numeral.toLowerCase() === 'ii') x = 0.8; // Neapolitan / phrygian ♭II
  else if (flat) x = Math.max(x, 0.35); // borrowed chords
  if (/°|dim/.test(core)) x = Math.max(x, 0.9);
  if (/\+|aug/.test(core)) x = Math.max(x, 0.8);
  if (/maj7/.test(core)) x += 0.08;
  else if (/7/.test(core)) x += 0.2;
  return clamp01(x);
}

export function progressionTension(prog: string): number {
  const chords = prog.split(/[–\-\s,]+/).filter(Boolean);
  if (!chords.length) return 0;
  return chords.reduce((s, c) => s + chordTension(c), 0) / chords.length;
}

export function extractAcoustic(a: AudioAnalysis): AcousticFeatures {
  const hasCentroid = typeof a.spectralCentroidHz === 'number';
  const hasPerc = typeof a.percussiveRatio === 'number';
  const centroid = hasCentroid ? a.spectralCentroidHz! : proxyCentroidHz(a.brightness);
  // Proxy (heuristic): rhythmic drive and non-acoustic production push
  // towards percussive; acoustic, sustained material towards harmonic.
  const percussive = hasPerc ? clamp01(a.percussiveRatio!) : clamp01(0.15 + 0.5 * a.danceability + 0.25 * (1 - a.acousticness) * a.energy - 0.2 * a.timbre.airiness);
  return {
    brightnessBark: brightnessBarkNorm(centroid),
    percussive,
    tension: progressionTension(a.chordProgression),
    proxy: { brightness: !hasCentroid, percussive: !hasPerc, tension: true },
  };
}

/* ───────────── residualisation ───────────── */

/** y ≈ b0 + b1·valence + b2·arousal, plus the residual's standard deviation. */
export interface ResidualModel {
  coef: [number, number, number];
  residualSd: number;
}

export interface FeatureModel {
  brightness: ResidualModel;
  percussive: ResidualModel;
  tension: ResidualModel;
  /** Number of tracks the model was fitted on. */
  n: number;
}

/** Ordinary least squares of y on [1, x1, x2] (3×3 normal equations). */
export function fitResidual(x1: number[], x2: number[], y: number[]): ResidualModel {
  const n = y.length;
  const S = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const r = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const v = [1, x1[i], x2[i]];
    for (let j = 0; j < 3; j++) {
      r[j] += v[j] * y[i];
      for (let k = 0; k < 3; k++) S[j][k] += v[j] * v[k];
    }
  }
  const coef = solve3(S, r);
  let ss = 0;
  for (let i = 0; i < n; i++) {
    const e = y[i] - (coef[0] + coef[1] * x1[i] + coef[2] * x2[i]);
    ss += e * e;
  }
  return { coef, residualSd: Math.sqrt(ss / Math.max(1, n - 3)) || 1 };
}

function solve3(A: number[][], b: number[]): [number, number, number] {
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < 3; c++) {
    let p = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c] || 1e-12;
    for (let r = 0; r < 3; r++) {
      if (r === c) continue;
      const f = M[r][c] / d;
      for (let k = c; k < 4; k++) M[r][k] -= f * M[c][k];
    }
  }
  return [M[0][3] / (M[0][0] || 1e-12), M[1][3] / (M[1][1] || 1e-12), M[2][3] / (M[2][2] || 1e-12)];
}

export function residualZ(m: ResidualModel, affect: AffectEstimate, y: number): number {
  const pred = m.coef[0] + m.coef[1] * affect.valence + m.coef[2] * affect.arousal;
  return (y - pred) / m.residualSd;
}

export function fitFeatureModel(analyses: Iterable<AudioAnalysis>): FeatureModel {
  const v: number[] = [];
  const ar: number[] = [];
  const br: number[] = [];
  const pe: number[] = [];
  const te: number[] = [];
  for (const a of analyses) {
    const af = estimateAffect(a);
    const ac = extractAcoustic(a);
    v.push(af.valence);
    ar.push(af.arousal);
    br.push(ac.brightnessBark);
    pe.push(ac.percussive);
    te.push(ac.tension);
  }
  return { brightness: fitResidual(v, ar, br), percussive: fitResidual(v, ar, pe), tension: fitResidual(v, ar, te), n: v.length };
}

/**
 * FROZEN feature model, fitted once on the base simulated catalog
 * (`npm test` refits it and fails if these numbers drift). Freezing keeps
 * colours stable when tracks are added — the same rule as coordinates.
 */
export const FROZEN_FEATURE_MODEL: FeatureModel = {
  brightness: { coef: [0.0992, 0.4581, 0.425], residualSd: 0.1188 },
  percussive: { coef: [-0.0326, 0.2562, 0.7208], residualSd: 0.1118 },
  tension: { coef: [0.1949, 0.1137, 0.0443], residualSd: 0.1166 },
  n: 170,
};

export function extractFeatures(a: AudioAnalysis, model: FeatureModel = FROZEN_FEATURE_MODEL): MusicalFeatures {
  const affect = estimateAffect(a);
  const acoustic = extractAcoustic(a);
  const confidence = a.source === 'none' ? 0 : a.affect ? Math.min(1, Math.max(0, (a.affect.valenceConfidence + a.affect.arousalConfidence) / 2)) : 1;
  return {
    affect,
    confidence,
    acoustic,
    residual: {
      brightness: residualZ(model.brightness, affect, acoustic.brightnessBark),
      percussive: residualZ(model.percussive, affect, acoustic.percussive),
      // no chord data (e.g. AcousticBrainz) → no tension information, not "zero tension"
      tension: a.chordProgression ? residualZ(model.tension, affect, acoustic.tension) : 0,
    },
  };
}

/** Pearson correlation — used to report feature overlap (docs + tests). */
export function pearson(x: number[], y: number[]): number {
  const n = x.length;
  const mx = x.reduce((s, v) => s + v, 0) / n;
  const my = y.reduce((s, v) => s + v, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
    syy += (y[i] - my) ** 2;
  }
  return sxy / Math.sqrt(sxx * syy || 1);
}
