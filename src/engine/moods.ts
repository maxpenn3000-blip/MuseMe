/**
 * My Mood — a listening LENS. Mood scores only drive highlighting and
 * suggested paths; they never change a track's coordinates.
 */
import type { AudioAnalysis, MoodId, Point, TrackId } from '../data/types';
import { tempoNorm } from './fingerprint';

export interface MoodDef {
  id: MoodId;
  label: string;
  /** Short hint shown in the picker. */
  hint: string;
  /** Target values (0..1) per feature with weights. */
  target: Partial<Record<MoodFeature, [value: number, weight: number]>>;
  /** Swatch colour for the picker (CSS). */
  swatch: string;
}

type MoodFeature = 'energy' | 'valence' | 'danceability' | 'acousticness' | 'instrumentalness' | 'brightness' | 'roughness' | 'airiness' | 'warmth' | 'tempo' | 'minor';

export const MOODS: MoodDef[] = [
  { id: 'melancholic', label: 'Melancholic', hint: 'low valence, minor, slow', swatch: '#5b5fa8', target: { valence: [0.15, 2], energy: [0.3, 1], minor: [1, 0.8], tempo: [0.2, 0.6], brightness: [0.3, 0.6] } },
  { id: 'focus', label: 'Focus', hint: 'steady, instrumental, unobtrusive', swatch: '#4f8f8a', target: { instrumentalness: [0.95, 2], energy: [0.3, 1], roughness: [0.1, 0.7], valence: [0.5, 0.3], danceability: [0.5, 0.4] } },
  { id: 'aggressive', label: 'Aggressive', hint: 'loud, rough, intense', swatch: '#b23a2e', target: { energy: [0.95, 1.6], roughness: [0.85, 1.6], valence: [0.2, 0.8], tempo: [0.8, 0.6] } },
  { id: 'euphoric', label: 'Euphoric', hint: 'bright, high, uplifting', swatch: '#f2b84b', target: { valence: [0.9, 1.6], energy: [0.85, 1.4], brightness: [0.85, 1], danceability: [0.8, 0.6] } },
  { id: 'nostalgic', label: 'Nostalgic', hint: 'warm, wistful, mid-tempo', swatch: '#c98a6b', target: { warmth: [0.8, 1.4], valence: [0.5, 1], airiness: [0.6, 0.6], energy: [0.45, 0.8], acousticness: [0.4, 0.4] } },
  { id: 'peaceful', label: 'Peaceful', hint: 'calm, acoustic, gentle', swatch: '#8fb7a2', target: { energy: [0.1, 1.8], roughness: [0.02, 1], acousticness: [0.8, 0.8], valence: [0.55, 0.6], tempo: [0.1, 0.6] } },
  { id: 'romantic', label: 'Romantic', hint: 'warm, smooth, intimate', swatch: '#c45d7a', target: { warmth: [0.9, 1.4], valence: [0.62, 1], energy: [0.4, 0.8], roughness: [0.08, 0.8], danceability: [0.6, 0.5] } },
  { id: 'energetic', label: 'Energetic', hint: 'fast, driving, danceable', swatch: '#e8673c', target: { energy: [0.9, 1.8], tempo: [0.7, 0.8], danceability: [0.8, 0.8] } },
  { id: 'late-night', label: 'Late Night', hint: 'dark, spacious, low-lit', swatch: '#3d3a7a', target: { brightness: [0.25, 1.4], valence: [0.3, 0.8], airiness: [0.75, 0.9], energy: [0.35, 0.8], acousticness: [0.2, 0.4] } },
  { id: 'chill', label: 'Chill', hint: 'relaxed, smooth, easy groove', swatch: '#6fa3b8', target: { energy: [0.3, 1.6], roughness: [0.1, 0.8], valence: [0.55, 0.6], danceability: [0.55, 0.5], tempo: [0.35, 0.5] } },
  { id: 'dark', label: 'Dark', hint: 'low, heavy, shadowed', swatch: '#3a2f45', target: { valence: [0.15, 1.6], brightness: [0.2, 1.4], minor: [1, 0.6], warmth: [0.3, 0.4] } },
  { id: 'mysterious', label: 'Mysterious', hint: 'minor, sparse, uncertain', swatch: '#4b5a7a', target: { minor: [1, 1], valence: [0.3, 1], airiness: [0.7, 0.8], energy: [0.35, 0.8], brightness: [0.35, 0.6] } },
  { id: 'uplifting', label: 'Uplifting', hint: 'major, rising, hopeful', swatch: '#f0c96a', target: { valence: [0.8, 1.8], minor: [0, 0.8], energy: [0.65, 1], brightness: [0.65, 0.6] } },
  { id: 'atmospheric', label: 'Atmospheric', hint: 'spacious, textural, immersive', swatch: '#6d78b8', target: { airiness: [0.85, 1.6], instrumentalness: [0.6, 0.8], danceability: [0.3, 0.6], energy: [0.35, 0.6] } },
  { id: 'introspective', label: 'Introspective', hint: 'quiet, thoughtful, inward', swatch: '#7a7f9a', target: { energy: [0.25, 1.4], valence: [0.38, 1], acousticness: [0.6, 0.8], tempo: [0.3, 0.6], roughness: [0.1, 0.5] } },
  { id: 'dreamy', label: 'Dreamy', hint: 'airy, hazy, floating', swatch: '#9a8fd6', target: { airiness: [0.92, 2], energy: [0.4, 0.6], brightness: [0.55, 0.5], roughness: [0.3, 0.3] } },
];

export const MOOD_BY_ID = new Map(MOODS.map((m) => [m.id, m]));

function featureValue(a: AudioAnalysis, f: MoodFeature): number {
  switch (f) {
    case 'roughness':
      return a.timbre.roughness;
    case 'airiness':
      return a.timbre.airiness;
    case 'warmth':
      return a.timbre.warmth;
    case 'tempo':
      return tempoNorm(a.bpm);
    case 'minor':
      return a.mode === 'minor' ? 1 : 0;
    default:
      return a[f];
  }
}

/** Mood affinity of a track, 0..1. */
export function moodScore(mood: MoodDef, a: AudioAnalysis): number {
  let s = 0;
  let wsum = 0;
  for (const [f, tw] of Object.entries(mood.target) as [MoodFeature, [number, number]][]) {
    const d = featureValue(a, f) - tw[0];
    s += tw[1] * d * d;
    wsum += tw[1];
  }
  return Math.exp(-(s / wsum) / 0.045);
}

/** Threshold above which a track is considered "in the mood". */
export const MOOD_MATCH = 0.45;

/**
 * A suggested listening path through matching tracks: start at the best
 * match, then walk to the nearest unvisited matching neighbour, so the path
 * flows smoothly through the landscape.
 */
export function moodPath(
  ids: TrackId[],
  scores: Map<TrackId, number>,
  coords: Map<TrackId, Point>,
  max = 12,
): TrackId[] {
  const pool = ids.filter((id) => (scores.get(id) ?? 0) >= MOOD_MATCH && coords.has(id));
  if (!pool.length) return [];
  pool.sort((a, b) => (scores.get(b) ?? 0) - (scores.get(a) ?? 0));
  const path = [pool[0]];
  const left = new Set(pool.slice(1));
  while (left.size && path.length < max) {
    const cur = coords.get(path[path.length - 1])!;
    let best: TrackId | null = null;
    let bestCost = Infinity;
    for (const id of left) {
      const p = coords.get(id)!;
      const cost = Math.hypot(p.x - cur.x, p.y - cur.y) - 2 * (scores.get(id) ?? 0);
      if (cost < bestCost) {
        bestCost = cost;
        best = id;
      }
    }
    path.push(best!);
    left.delete(best!);
  }
  return path;
}
