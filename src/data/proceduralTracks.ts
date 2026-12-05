/**
 * Procedurally generated SIMULATED catalog filler, so Discover is a larger
 * world than the personal library. Deterministic (seeded) — the same
 * catalog appears on every load. All names are invented.
 */
import type { SeedTrack } from './seedTracks';
import { clamp01, mulberry32, pick } from './rng';

interface Archetype {
  genre: string[];
  bpm: [number, number];
  e: [number, number];
  v: [number, number];
  d: [number, number];
  a: [number, number];
  i: [number, number];
  b: [number, number];
  w: [number, number];
  r: [number, number];
  air: [number, number];
  minorBias: number;
  inst: string[];
  ch: string[];
}

const ARCHETYPES: Archetype[] = [
  { genre: ['indie pop'], bpm: [104, 128], e: [0.55, 0.85], v: [0.6, 0.9], d: [0.55, 0.8], a: [0.1, 0.4], i: [0, 0.2], b: [0.65, 0.9], w: [0.4, 0.7], r: [0.05, 0.25], air: [0.3, 0.6], minorBias: 0.25, inst: ['jangly guitar', 'synths', 'vocals'], ch: ['I–V–vi–IV', 'I–iii–IV'] },
  { genre: ['ambient'], bpm: [50, 72], e: [0.05, 0.25], v: [0.3, 0.65], d: [0.02, 0.2], a: [0.2, 0.7], i: [0.85, 1], b: [0.3, 0.6], w: [0.4, 0.8], r: [0, 0.08], air: [0.85, 1], minorBias: 0.5, inst: ['pads', 'drones', 'field recordings'], ch: ['I–IV', 'i–VI'] },
  { genre: ['techno'], bpm: [126, 140], e: [0.8, 0.97], v: [0.1, 0.4], d: [0.75, 0.92], a: [0, 0.05], i: [0.9, 1], b: [0.3, 0.55], w: [0.15, 0.35], r: [0.4, 0.75], air: [0.35, 0.6], minorBias: 0.85, inst: ['kick', 'hats', 'acid line'], ch: ['i'] },
  { genre: ['house'], bpm: [118, 126], e: [0.7, 0.9], v: [0.55, 0.85], d: [0.85, 0.96], a: [0, 0.1], i: [0.5, 0.9], b: [0.6, 0.8], w: [0.45, 0.65], r: [0.05, 0.25], air: [0.35, 0.55], minorBias: 0.5, inst: ['four-on-the-floor kick', 'piano chords', 'vocal chops'], ch: ['i–VI–VII', 'ii–V–I'] },
  { genre: ['lo-fi', 'hip-hop'], bpm: [72, 90], e: [0.15, 0.35], v: [0.35, 0.65], d: [0.55, 0.7], a: [0.3, 0.6], i: [0.8, 0.98], b: [0.2, 0.4], w: [0.75, 0.92], r: [0.15, 0.3], air: [0.35, 0.55], minorBias: 0.45, inst: ['dusty drums', 'jazzy keys', 'vinyl crackle'], ch: ['IVmaj7–iii7', 'ii7–V7'] },
  { genre: ['hip-hop'], bpm: [84, 98], e: [0.55, 0.8], v: [0.35, 0.7], d: [0.75, 0.9], a: [0.05, 0.25], i: [0.02, 0.15], b: [0.4, 0.6], w: [0.5, 0.75], r: [0.25, 0.45], air: [0.2, 0.4], minorBias: 0.6, inst: ['boom-bap drums', 'sample loop', 'rap vocals'], ch: ['i–iv'] },
  { genre: ['trap'], bpm: [130, 150], e: [0.65, 0.85], v: [0.1, 0.4], d: [0.7, 0.85], a: [0, 0.08], i: [0.02, 0.15], b: [0.3, 0.5], w: [0.25, 0.45], r: [0.3, 0.5], air: [0.4, 0.6], minorBias: 0.9, inst: ['808s', 'rolling hats', 'rap vocals'], ch: ['i–♭II', 'i–VI'] },
  { genre: ['folk'], bpm: [72, 110], e: [0.15, 0.45], v: [0.3, 0.7], d: [0.3, 0.5], a: [0.8, 0.98], i: [0.02, 0.2], b: [0.35, 0.6], w: [0.8, 0.95], r: [0.02, 0.15], air: [0.3, 0.55], minorBias: 0.35, inst: ['acoustic guitar', 'vocals', 'fiddle'], ch: ['I–IV–V', 'I–vi–IV'] },
  { genre: ['jazz'], bpm: [90, 180], e: [0.3, 0.65], v: [0.45, 0.8], d: [0.4, 0.7], a: [0.75, 0.95], i: [0.7, 0.98], b: [0.45, 0.65], w: [0.8, 0.95], r: [0.05, 0.2], air: [0.3, 0.5], minorBias: 0.4, inst: ['upright bass', 'piano', 'saxophone'], ch: ['ii–V–I', 'I–vi–ii–V'] },
  { genre: ['metal'], bpm: [100, 190], e: [0.88, 0.99], v: [0.05, 0.3], d: [0.2, 0.4], a: [0, 0.05], i: [0.05, 0.4], b: [0.4, 0.65], w: [0.2, 0.4], r: [0.88, 1], air: [0.15, 0.4], minorBias: 0.95, inst: ['down-tuned guitars', 'double kick', 'harsh vocals'], ch: ['i–♭II', 'i–♭VI–♭VII'] },
  { genre: ['r&b'], bpm: [66, 96], e: [0.3, 0.6], v: [0.35, 0.75], d: [0.6, 0.8], a: [0.15, 0.4], i: [0, 0.1], b: [0.35, 0.55], w: [0.75, 0.92], r: [0.05, 0.15], air: [0.4, 0.6], minorBias: 0.5, inst: ['rhodes', 'smooth vocals', 'sub bass'], ch: ['IVmaj7–iii7–vi7'] },
  { genre: ['synthwave'], bpm: [90, 118], e: [0.5, 0.75], v: [0.3, 0.6], d: [0.5, 0.7], a: [0, 0.08], i: [0.5, 0.95], b: [0.45, 0.65], w: [0.35, 0.55], r: [0.12, 0.25], air: [0.55, 0.8], minorBias: 0.7, inst: ['analog synths', 'gated drums'], ch: ['i–VI–VII'] },
  { genre: ['classical', 'orchestral'], bpm: [56, 120], e: [0.1, 0.6], v: [0.2, 0.7], d: [0.05, 0.2], a: [0.85, 0.99], i: [0.95, 1], b: [0.35, 0.6], w: [0.6, 0.85], r: [0.02, 0.15], air: [0.6, 0.9], minorBias: 0.5, inst: ['strings', 'woodwinds', 'piano'], ch: ['I–IV–V–I', 'i–iv–V'] },
  { genre: ['drum & bass'], bpm: [170, 176], e: [0.82, 0.97], v: [0.3, 0.6], d: [0.6, 0.75], a: [0, 0.05], i: [0.6, 0.9], b: [0.6, 0.8], w: [0.25, 0.45], r: [0.3, 0.55], air: [0.4, 0.6], minorBias: 0.75, inst: ['breakbeats', 'reese bass'], ch: ['i–VI–VII'] },
  { genre: ['dream pop'], bpm: [76, 110], e: [0.3, 0.55], v: [0.35, 0.65], d: [0.35, 0.5], a: [0.15, 0.35], i: [0.15, 0.4], b: [0.5, 0.7], w: [0.55, 0.75], r: [0.1, 0.25], air: [0.85, 0.98], minorBias: 0.45, inst: ['chorus guitar', 'breathy vocals'], ch: ['Imaj7–IVmaj7'] },
  { genre: ['latin pop'], bpm: [90, 104], e: [0.7, 0.88], v: [0.65, 0.9], d: [0.85, 0.95], a: [0.05, 0.25], i: [0, 0.08], b: [0.6, 0.8], w: [0.6, 0.78], r: [0.05, 0.2], air: [0.2, 0.35], minorBias: 0.55, inst: ['dembow rhythm', 'guitar', 'vocals'], ch: ['i–VI–III–VII'] },
  { genre: ['afrobeats'], bpm: [100, 115], e: [0.6, 0.8], v: [0.65, 0.92], d: [0.85, 0.95], a: [0.1, 0.3], i: [0.05, 0.3], b: [0.6, 0.75], w: [0.7, 0.85], r: [0.05, 0.15], air: [0.3, 0.5], minorBias: 0.4, inst: ['log drums', 'percussion', 'vocals'], ch: ['I–vi–ii–V'] },
  { genre: ['punk'], bpm: [160, 200], e: [0.88, 0.98], v: [0.45, 0.75], d: [0.4, 0.55], a: [0, 0.05], i: [0, 0.05], b: [0.6, 0.8], w: [0.3, 0.45], r: [0.8, 0.95], air: [0.05, 0.2], minorBias: 0.3, inst: ['distorted guitar', 'fast drums', 'shouted vocals'], ch: ['I–IV–V'] },
  { genre: ['soul'], bpm: [80, 112], e: [0.45, 0.75], v: [0.55, 0.9], d: [0.55, 0.75], a: [0.35, 0.65], i: [0.02, 0.15], b: [0.5, 0.7], w: [0.85, 0.96], r: [0.15, 0.35], air: [0.35, 0.55], minorBias: 0.35, inst: ['horns', 'organ', 'vocals'], ch: ['I–IV–V–IV'] },
  { genre: ['post-rock'], bpm: [80, 120], e: [0.4, 0.75], v: [0.3, 0.55], d: [0.2, 0.35], a: [0.1, 0.3], i: [0.9, 1], b: [0.45, 0.65], w: [0.5, 0.65], r: [0.35, 0.6], air: [0.8, 0.95], minorBias: 0.5, inst: ['delay guitars', 'swelling drums'], ch: ['I–iii–IV'] },
];

const NAME_A = ['Ash', 'Bel', 'Cor', 'Dax', 'El', 'Fen', 'Gal', 'Hal', 'Isa', 'Jun', 'Kai', 'Lio', 'Mae', 'Nim', 'Oro', 'Pax', 'Quin', 'Rae', 'Sev', 'Tal', 'Uma', 'Vex', 'Wil', 'Yara', 'Zen'];
const NAME_B = ['a', 'en', 'ora', 'is', 'ine', 'ett', 'ow', 'ar', 'iel', 'o', 'ia', 'yn'];
const SURNAMES = ['Holloway', 'Mendes', 'Achterberg', 'Ruiz', 'Nakamura', 'Okoro', 'Lindqvist', 'Fairweather', 'Basu', 'Moreau', 'Petrov', 'Calloway', 'Ahn', 'Delacroix', 'Mwangi', 'Quinlan'];
const BAND_A = ['Paper', 'Velvet', 'Hollow', 'Neon', 'Glass', 'Silver', 'Quiet', 'Electric', 'Midnight', 'Golden', 'Static', 'Lunar', 'Wild', 'Crystal', 'Feral', 'Saint'];
const BAND_B = ['Harbors', 'Wolves', 'Satellites', 'Parade', 'Assembly', 'Cartel', 'Gardens', 'Machines', 'Ghosts', 'Engines', 'Choir', 'Collective', 'Avenue', 'Orchard'];
const TITLE_A = ['Silver', 'Broken', 'Endless', 'Hidden', 'Paper', 'Distant', 'Golden', 'Quiet', 'Burning', 'Northern', 'Electric', 'Falling', 'Velvet', 'Hollow', 'Midnight', 'Crimson', 'Slow', 'Weightless', 'Faded', 'Wild'];
const TITLE_B = ['Signals', 'Rivers', 'Lanterns', 'Weather', 'Echoes', 'Gardens', 'Static', 'Postcards', 'Engines', 'Horizons', 'Satellites', 'Mirrors', 'Tides', 'Embers', 'Avenues', 'Cathedrals', 'Fireflies', 'Shadows', 'Daylight', 'Orbits'];
const SOLO = ['Undertow', 'Afterglow', 'Kerosene', 'Meridian', 'Daydream', 'Overpass', 'Monolith', 'Tangerine', 'Solstice', 'Riptide', 'Brushfire', 'Lullaby', 'Mercury', 'Sapphire', 'Driftwood', 'Wavelength'];
const KEYS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

function range(rng: () => number, [lo, hi]: [number, number]): number {
  return lo + (hi - lo) * rng();
}

function artistName(rng: () => number): string {
  const r = rng();
  if (r < 0.4) return pick(rng, NAME_A) + pick(rng, NAME_B) + ' ' + pick(rng, SURNAMES);
  if (r < 0.75) return 'The ' + pick(rng, BAND_A) + ' ' + pick(rng, BAND_B);
  return pick(rng, BAND_A) + ' ' + pick(rng, BAND_B);
}

function trackTitle(rng: () => number): string {
  return rng() < 0.3 ? pick(rng, SOLO) : pick(rng, TITLE_A) + ' ' + pick(rng, TITLE_B);
}

export function generateProceduralTracks(count: number, seed = 1337): SeedTrack[] {
  const rng = mulberry32(seed);
  const out: SeedTrack[] = [];
  const usedTitles = new Set<string>();
  // ~40 artists, each with 2–4 tracks across one or two archetypes.
  const artists: { name: string; arch: Archetype[]; album: string }[] = [];
  for (let i = 0; i < Math.ceil(count / 3); i++) {
    const a1 = pick(rng, ARCHETYPES);
    const a2 = rng() < 0.3 ? pick(rng, ARCHETYPES) : a1;
    artists.push({ name: artistName(rng), arch: [a1, a2], album: trackTitle(rng) });
  }
  let n = 0;
  while (out.length < count) {
    const artist = artists[n % artists.length];
    n++;
    const arch = pick(rng, artist.arch);
    let title = trackTitle(rng);
    let guard = 0;
    while (usedTitles.has(title) && guard++ < 10) title = trackTitle(rng);
    usedTitles.add(title);
    const minor = rng() < arch.minorBias;
    const key = pick(rng, KEYS) + (minor ? 'm' : '');
    // Recency: a mix of catalogue years, with some brand-new releases.
    const year = rng() < 0.18 ? 2026 : 2008 + Math.floor(rng() * 18);
    const month = year === 2026 ? 8 + Math.floor(rng() * 4) : 1 + Math.floor(rng() * 12);
    const day = 1 + Math.floor(rng() * 27);
    const id = `gen-${out.length.toString().padStart(3, '0')}`;
    out.push({
      id,
      title,
      artist: artist.name,
      album: artist.album,
      date: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      genres: arch.genre,
      key,
      bpm: Math.round(range(rng, arch.bpm)),
      e: clamp01(range(rng, arch.e)),
      v: clamp01(range(rng, arch.v) - (minor ? 0.06 : 0)),
      d: range(rng, arch.d),
      a: range(rng, arch.a),
      i: range(rng, arch.i),
      b: range(rng, arch.b),
      w: range(rng, arch.w),
      r: range(rng, arch.r),
      air: range(rng, arch.air),
      inst: arch.inst,
      ch: pick(rng, arch.ch),
      pop: Math.pow(rng(), 1.6) * 0.85 + 0.05,
      dur: Math.round(140 + rng() * 220),
      noPreview: rng() < 0.08,
    });
  }
  return out;
}
