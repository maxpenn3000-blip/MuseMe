/**
 * Musical neighbourhoods: named regions of the sonic plane. Each is defined
 * by a prototype sound, projected with the same function as tracks, so a
 * neighbourhood sits where that kind of music actually lands. Tracks belong
 * to the nearest neighbourhood — genre is never consulted.
 */
import type { AudioAnalysis, Point, TrackId } from '../data/types';
import { projectAnalysis } from './spatial';

export interface Neighborhood {
  id: string;
  name: string;
  description: string;
  anchor: Point;
}

type Proto = Pick<AudioAnalysis, 'energy' | 'valence' | 'brightness' | 'acousticness' | 'danceability' | 'bpm' | 'mode'> & {
  r: number;
  air: number;
  w: number;
};

const PROTOS: { id: string; name: string; description: string; p: Proto }[] = [
  { id: 'nocturne', name: 'Nocturne Basin', description: 'Dark, slow, spacious — night music', p: { energy: 0.3, valence: 0.2, brightness: 0.25, acousticness: 0.2, danceability: 0.5, bpm: 82, mode: 'minor', r: 0.2, air: 0.8, w: 0.5 } },
  { id: 'hush', name: 'Quiet Shore', description: 'Still, acoustic, intimate', p: { energy: 0.12, valence: 0.42, brightness: 0.4, acousticness: 0.92, danceability: 0.1, bpm: 62, mode: 'major', r: 0.03, air: 0.7, w: 0.8 } },
  { id: 'hearth', name: 'Hearthlands', description: 'Warm, organic, unhurried', p: { energy: 0.42, valence: 0.66, brightness: 0.52, acousticness: 0.82, danceability: 0.5, bpm: 104, mode: 'major', r: 0.1, air: 0.4, w: 0.88 } },
  { id: 'sunlit', name: 'Sunlit Heights', description: 'Bright, buoyant, melodic', p: { energy: 0.82, valence: 0.88, brightness: 0.86, acousticness: 0.08, danceability: 0.78, bpm: 124, mode: 'major', r: 0.15, air: 0.35, w: 0.5 } },
  { id: 'pulse', name: 'Pulse District', description: 'Club energy and locked grooves', p: { energy: 0.88, valence: 0.62, brightness: 0.7, acousticness: 0.03, danceability: 0.93, bpm: 124, mode: 'minor', r: 0.18, air: 0.4, w: 0.45 } },
  { id: 'undertow', name: 'Undertow', description: 'Dark, driving, electronic', p: { energy: 0.86, valence: 0.18, brightness: 0.36, acousticness: 0.02, danceability: 0.8, bpm: 136, mode: 'minor', r: 0.55, air: 0.5, w: 0.25 } },
  { id: 'furnace', name: 'The Furnace', description: 'Heavy, abrasive, fast', p: { energy: 0.96, valence: 0.3, brightness: 0.6, acousticness: 0.02, danceability: 0.35, bpm: 172, mode: 'minor', r: 0.94, air: 0.2, w: 0.3 } },
  { id: 'haze', name: 'Haze Fields', description: 'Dreamy walls of sound', p: { energy: 0.5, valence: 0.5, brightness: 0.55, acousticness: 0.12, danceability: 0.4, bpm: 104, mode: 'major', r: 0.45, air: 0.93, w: 0.62 } },
  { id: 'groove', name: 'Groove Delta', description: 'Warm, joyful, danceable', p: { energy: 0.72, valence: 0.84, brightness: 0.66, acousticness: 0.25, danceability: 0.9, bpm: 108, mode: 'major', r: 0.2, air: 0.35, w: 0.8 } },
  { id: 'drift', name: 'Driftwood Flats', description: 'Mellow, hazy beats', p: { energy: 0.24, valence: 0.5, brightness: 0.32, acousticness: 0.45, danceability: 0.62, bpm: 82, mode: 'major', r: 0.2, air: 0.45, w: 0.82 } },
];

export const NEIGHBORHOODS: Neighborhood[] = PROTOS.map(({ id, name, description, p }) => ({
  id,
  name,
  description,
  anchor: projectAnalysis({
    trackId: id,
    source: 'simulated',
    key: 0,
    mode: p.mode,
    bpm: p.bpm,
    energy: p.energy,
    valence: p.valence,
    danceability: p.danceability,
    acousticness: p.acousticness,
    instrumentalness: 0.5,
    brightness: p.brightness,
    timbre: { warmth: p.w, roughness: p.r, airiness: p.air },
    instrumentation: [],
    chordProgression: '',
  }),
}));

/**
 * Songs without an analysis can't be placed by their sound. They wait in a
 * clearly labelled area below the landscape instead of being guessed into it.
 */
export const UNANALYSED_HARBOUR: Neighborhood = {
  id: 'unanalysed',
  name: 'Still finding their place',
  description: 'Songs whose sound we haven’t placed yet. They move to their spot on the map as soon as we know how they sound.',
  anchor: { x: 0, y: -17 },
};
NEIGHBORHOODS.push(UNANALYSED_HARBOUR);

export function nearestNeighborhood(p: Point, hoods: Neighborhood[] = NEIGHBORHOODS): Neighborhood {
  let best = hoods[0];
  let bestD = Infinity;
  for (const n of hoods) {
    const d = (n.anchor.x - p.x) ** 2 + (n.anchor.y - p.y) ** 2;
    if (d < bestD) {
      bestD = d;
      best = n;
    }
  }
  return best;
}

export interface NeighborhoodInstance {
  hood: Neighborhood;
  centroid: Point;
  members: TrackId[];
}

/** Group a set of placed tracks into neighbourhoods (for labels & mood). */
export function groupNeighborhoods(coords: Map<TrackId, Point>, ids: Iterable<TrackId>, hoodAt: (p: Point) => Neighborhood = nearestNeighborhood): NeighborhoodInstance[] {
  const groups = new Map<string, NeighborhoodInstance>();
  for (const id of ids) {
    const p = coords.get(id);
    if (!p) continue;
    const hood = hoodAt(p);
    let g = groups.get(hood.id);
    if (!g) {
      g = { hood, centroid: { x: 0, y: 0 }, members: [] };
      groups.set(hood.id, g);
    }
    g.members.push(id);
    g.centroid.x += p.x;
    g.centroid.y += p.y;
  }
  for (const g of groups.values()) {
    g.centroid.x /= g.members.length;
    g.centroid.y /= g.members.length;
  }
  return [...groups.values()];
}
