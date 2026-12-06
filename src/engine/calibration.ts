/**
 * Population calibration for measured songs.
 *
 * The AcousticBrainz/listener heuristics give energy, valence, brightness and
 * danceability on uncalibrated scales that bunch up around the middle
 * (most real songs land between 0.4 and 0.7), so the landscape turned beige
 * and the songs crowded together. Here each value is replaced by its rank
 * within a reference population (the real Discover catalog): the calmest
 * popular song becomes ~0.03, the most energetic ~0.97. The engine then
 * reads "calm" and "intense" relative to real, popular music.
 *
 * Only measured sources are calibrated (acousticbrainz, measured); simulated
 * demo data and unanalysed songs are left alone. Raw analyses stay stored;
 * calibration is applied when songs enter the catalog.
 */
import type { AudioAnalysis } from '../data/types';

type Field = 'energy' | 'valence' | 'brightness' | 'danceability';
const FIELDS: Field[] = ['energy', 'valence', 'brightness', 'danceability'];
const LO = 0.03;
const HI = 0.97;

export interface Population {
  sorted: Record<Field, Float64Array>;
}

export function buildPopulation(analyses: Iterable<AudioAnalysis>): Population | null {
  const cols: Record<Field, number[]> = { energy: [], valence: [], brightness: [], danceability: [] };
  for (const a of analyses) {
    if (!isCalibrated(a)) continue;
    for (const f of FIELDS) if (Number.isFinite(a[f])) cols[f].push(a[f]);
  }
  if (cols.energy.length < 50) return null; // too few to rank against
  const sorted = {} as Population['sorted'];
  for (const f of FIELDS) sorted[f] = Float64Array.from(cols[f]).sort();
  return { sorted };
}

const isCalibrated = (a: AudioAnalysis) => a.source === 'acousticbrainz' || a.source === 'measured';

/** Fraction of the population below x (interpolated, 0…1). */
export function rank(sorted: Float64Array, x: number): number {
  const n = sorted.length;
  if (!n) return 0.5;
  if (x <= sorted[0]) return 0;
  if (x >= sorted[n - 1]) return 1;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] <= x) lo = mid;
    else hi = mid;
  }
  const span = sorted[hi] - sorted[lo];
  const t = span > 0 ? (x - sorted[lo]) / span : 0.5;
  return (lo + t) / (n - 1);
}

/** A calibrated copy (or the same object when nothing applies). */
export function calibrate(a: AudioAnalysis, pop: Population | null): AudioAnalysis {
  if (!pop || !isCalibrated(a)) return a;
  const m = (f: Field) => LO + (HI - LO) * rank(pop.sorted[f], a[f]);
  const energy = m('energy');
  const valence = m('valence');
  return {
    ...a,
    energy,
    valence,
    brightness: m('brightness'),
    danceability: m('danceability'),
    affect: a.affect ? { ...a.affect, arousal: energy, valence, method: a.affect.method + '+population-rank' } : a.affect,
  };
}
