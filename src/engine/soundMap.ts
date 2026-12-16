/**
 * The sound map: where songs sit in the landscape is decided by how they
 * SOUND, so neighbours are songs that sound alike. Colour still comes from
 * mood (engine/fingerprint.ts); only the place changes.
 *
 * What "sounds alike" means here (all measured by AcousticBrainz / Essentia):
 *  - timbre: MFCCs and spectral contrast (the "colour" of the sound)
 *  - spectrum: brightness, roll-off, flux, complexity, dissonance, band balance
 *  - rhythm: tempo, onset rate, beat strength, danceability
 *  - style: AcousticBrainz's genre / style classifier probabilities
 *  - mood classifiers (aggressive, relaxed, electronic, acoustic…)
 *  - voice vs instrumental, bright vs dark timbre
 *
 * scripts/build-discover-sound.ts standardises and weights these, reduces
 * them with PCA, and lays the Discover songs out in 2D with t-SNE (nearby =
 * similar). It ships the PCA basis, so a song you add with AcousticBrainz
 * data is projected into the same space and placed among its nearest
 * Discover neighbours. Songs with only tempo / mood estimates (measured on
 * your PC, or public tempo data) are placed by those, more roughly.
 */
import type { AudioAnalysis, Point, TrackId } from '../data/types';
import { tempoNorm } from './fingerprint';

/* ───────────── raw features from AcousticBrainz documents ───────────── */

type Doc = any;

const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : NaN);
const logp = (x: number) => (Number.isFinite(x) && x > 0 ? Math.log(x) : NaN);

interface Group {
  name: string;
  weight: number;
  low?: (d: Doc) => number[];
  high?: (h: Doc) => number[];
}

const prob = (h: Doc, model: string, cls: string) => num(h?.highlevel?.[model]?.all?.[cls]);

const GROUPS: Group[] = [
  {
    name: 'timbre',
    weight: 1.0,
    low: (d) => [
      ...Array.from({ length: 12 }, (_, i) => num(d?.lowlevel?.mfcc?.mean?.[i + 1])),
      ...Array.from({ length: 6 }, (_, i) => num(d?.lowlevel?.spectral_contrast_coeffs?.mean?.[i])),
    ],
  },
  {
    name: 'spectrum',
    weight: 0.7,
    low: (d) => {
      const l = d?.lowlevel ?? {};
      const bands = ['spectral_energyband_low', 'spectral_energyband_middle_low', 'spectral_energyband_middle_high', 'spectral_energyband_high'].map((k) => num(l[k]?.mean));
      const total = bands.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0) || NaN;
      return [
        logp(num(l.spectral_centroid?.mean)),
        logp(num(l.spectral_rolloff?.mean)),
        num(l.spectral_flux?.mean),
        num(l.spectral_complexity?.mean),
        num(l.spectral_entropy?.mean),
        num(l.dissonance?.mean),
        num(l.zerocrossingrate?.mean),
        num(l.pitch_salience?.mean),
        num(l.dynamic_complexity),
        num(l.average_loudness),
        ...bands.map((b) => b / total),
      ];
    },
  },
  {
    name: 'rhythm',
    weight: 0.8,
    low: (d) => {
      const r = d?.rhythm ?? {};
      return [logp(num(r.bpm)), num(r.onset_rate), num(r.danceability), num(r.beats_loudness?.mean), num(r.bpm_histogram_first_peak_weight?.mean ?? r.bpm_histogram_first_peak_weight)];
    },
  },
  {
    name: 'tonal',
    weight: 0.3,
    low: (d) => {
      const t = d?.tonal ?? {};
      return [num(t.chords_changes_rate), num(t.key_strength), num(t.hpcp_entropy?.mean), t.key_scale === 'minor' ? 1 : t.key_scale === 'major' ? 0 : NaN];
    },
  },
  {
    name: 'style',
    weight: 1.2,
    high: (h) => [
      ...['alternative', 'blues', 'electronic', 'folkcountry', 'funksoulrnb', 'jazz', 'pop', 'raphiphop', 'rock'].map((c) => prob(h, 'genre_dortmund', c)),
      ...['cla', 'dan', 'hip', 'jaz', 'pop', 'rhy', 'roc', 'spe'].map((c) => prob(h, 'genre_rosamerica', c)),
      ...['blu', 'cla', 'cou', 'dis', 'hip', 'jaz', 'met', 'pop', 'reg', 'roc'].map((c) => prob(h, 'genre_tzanetakis', c)),
      ...['ambient', 'dnb', 'house', 'techno', 'trance'].map((c) => prob(h, 'genre_electronic', c)),
    ],
  },
  {
    name: 'mood',
    weight: 0.8,
    high: (h) => [
      prob(h, 'mood_acoustic', 'acoustic'),
      prob(h, 'mood_aggressive', 'aggressive'),
      prob(h, 'mood_electronic', 'electronic'),
      prob(h, 'mood_happy', 'happy'),
      prob(h, 'mood_party', 'party'),
      prob(h, 'mood_relaxed', 'relaxed'),
      prob(h, 'mood_sad', 'sad'),
    ],
  },
  {
    name: 'voice',
    weight: 0.6,
    high: (h) => [prob(h, 'voice_instrumental', 'instrumental'), prob(h, 'timbre', 'bright'), prob(h, 'danceability', 'danceable'), prob(h, 'gender', 'female'), prob(h, 'tonal_atonal', 'tonal')],
  },
];

function median(xs: number[]): number {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return NaN;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function medianOf(rows: number[][]): number[] {
  if (!rows.length) return [];
  return rows[0].map((_, j) => median(rows.map((r) => r[j])));
}

/** Feature names, in vector order (for the catalog file and debugging). */
export const SOUND_FEATURE_GROUPS: { name: string; weight: number; size: number }[] = GROUPS.map((g) => ({
  name: g.name,
  weight: g.weight,
  size: (g.low ? g.low({}).length : 0) + (g.high ? g.high({}).length : 0),
}));
export const SOUND_DIMS = SOUND_FEATURE_GROUPS.reduce((a, g) => a + g.size, 0);

/**
 * The raw sound vector of a recording from its AcousticBrainz documents
 * (median over several analyses). Missing values are NaN. Null when there
 * is no low-level document at all.
 */
export function soundFeatures(lows: Doc[], highs: Doc[]): number[] | null {
  if (!lows.length) return null;
  const out: number[] = [];
  for (const g of GROUPS) {
    if (g.low) out.push(...medianOf(lows.map(g.low)));
    if (g.high) {
      const rows = highs.map(g.high);
      out.push(...(rows.length ? medianOf(rows) : g.high({}).map(() => NaN)));
    }
  }
  return out;
}

/** Per-column weights: each group's weight shared over its columns. */
export function soundWeights(): number[] {
  const w: number[] = [];
  for (const g of SOUND_FEATURE_GROUPS) for (let i = 0; i < g.size; i++) w.push(g.weight / Math.sqrt(g.size));
  return w;
}

/* ───────────── projection (shipped in the catalog) ───────────── */

export interface SoundSpec {
  dims: number;
  mean: number[];
  sd: number[];
  weight: number[];
  /** PCA basis: rows are components over the weighted, standardised features. */
  components: number[][];
}

/** Raw features → the PCA space the Discover songs live in. Missing values count as average. */
export function embedSound(raw: number[], spec: SoundSpec): number[] | null {
  if (raw.length !== spec.dims) return null;
  const z = raw.map((x, j) => (Number.isFinite(x) && spec.sd[j] > 0 ? ((x - spec.mean[j]) / spec.sd[j]) * spec.weight[j] : 0));
  return spec.components.map((c) => c.reduce((acc, cj, j) => acc + cj * z[j], 0));
}

/** A named area of the sound map (computed at build time from clusters of Discover songs). */
export interface SoundRegion {
  id: string;
  name: string;
  description: string;
  x: number;
  y: number;
}

/* ───────────── basic features (for songs without AcousticBrainz data) ───────────── */

export function basicFeatures(a: AudioAnalysis): number[] {
  return [tempoNorm(a.bpm), a.energy, a.valence, a.danceability, a.acousticness, a.instrumentalness, a.brightness, a.timbre.roughness];
}

/* ───────────── the map ───────────── */

export interface SoundEntry {
  id: TrackId;
  xy: Point;
  /** PCA vector (may be absent for a song with no high-level data) */
  v?: number[];
  basic: number[];
}

const dist2 = (a: number[], b: number[]) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    s += d * d;
  }
  return s;
};

export class SoundMap {
  private byId = new Map<TrackId, SoundEntry>();
  private basicMean: number[];
  private basicSd: number[];
  private vecCache = new Map<TrackId, { full?: number[]; basic: number[] }>();

  constructor(readonly spec: SoundSpec, readonly entries: SoundEntry[], readonly regions: SoundRegion[] = []) {
    for (const e of entries) this.byId.set(e.id, e);
    const n = Math.max(1, entries.length);
    const d = entries[0]?.basic.length ?? 8;
    this.basicMean = Array.from({ length: d }, (_, j) => entries.reduce((a, e) => a + e.basic[j], 0) / n);
    this.basicSd = Array.from({ length: d }, (_, j) => Math.sqrt(entries.reduce((a, e) => a + (e.basic[j] - this.basicMean[j]) ** 2, 0) / n) || 1);
    for (const e of entries) e.basic = this.zBasic(e.basic);
  }

  private zBasic(b: number[]) {
    return b.map((x, j) => (x - this.basicMean[j]) / this.basicSd[j]);
  }

  has(id: TrackId) {
    return this.byId.has(id);
  }

  /** How a song is described in sound-space: its full vector if it has AcousticBrainz data, else basic features. */
  vectorOf(id: TrackId, a: AudioAnalysis): { full?: number[]; basic: number[] } | null {
    const known = this.byId.get(id);
    if (known) return { full: known.v, basic: known.basic };
    if (a.source === 'none' || a.source === 'simulated') return null;
    const cached = this.vecCache.get(id);
    if (cached) return cached;
    const full = a.embedding ? embedSound(a.embedding, this.spec) ?? undefined : undefined;
    const out = { full, basic: this.zBasic(basicFeatures(a)) };
    this.vecCache.set(id, out);
    return out;
  }

  /** The Discover songs that sound most like this one (closest first). */
  nearest(id: TrackId, a: AudioAnalysis, k: number, exclude?: (id: TrackId) => boolean): { id: TrackId; d: number }[] {
    const me = this.vectorOf(id, a);
    if (!me) return [];
    const useFull = !!me.full;
    const best: { id: TrackId; d: number }[] = [];
    for (const e of this.entries) {
      if (e.id === id || exclude?.(e.id)) continue;
      const d = useFull && e.v ? dist2(me.full!, e.v) : useFull ? Infinity : dist2(me.basic, e.basic);
      if (best.length < k || d < best[best.length - 1].d) {
        best.push({ id: e.id, d });
        best.sort((x, y) => x.d - y.d);
        if (best.length > k) best.pop();
      }
    }
    return best.filter((b) => Number.isFinite(b.d));
  }

  /** Where a song belongs: its own place if it is a Discover song, else among its nearest neighbours. */
  position(id: TrackId, a: AudioAnalysis): Point | null {
    const known = this.byId.get(id);
    if (known) return known.xy;
    const nn = this.nearest(id, a, 6);
    if (!nn.length) return null;
    let wx = 0;
    let wy = 0;
    let ws = 0;
    for (const n of nn) {
      const p = this.byId.get(n.id)!.xy;
      const w = 1 / (n.d + 1e-3);
      wx += p.x * w;
      wy += p.y * w;
      ws += w;
    }
    return { x: wx / ws, y: wy / ws };
  }

  /** A typical distance between two unrelated songs (for turning distances into a match %). */
  typical(full: boolean): number {
    if (!full) return Math.SQRT2; // basic features are z-scored
    if (this.typicalFull === undefined) {
      const vs = this.entries.flatMap((e) => (e.v ? [e.v] : []));
      const d = vs[0]?.length ?? 1;
      let tot = 0;
      for (let j = 0; j < d; j++) {
        const m = vs.reduce((a, v) => a + v[j], 0) / Math.max(1, vs.length);
        tot += vs.reduce((a, v) => a + (v[j] - m) ** 2, 0) / Math.max(1, vs.length);
      }
      this.typicalFull = Math.sqrt((2 * tot) / d) || 1;
    }
    return this.typicalFull;
  }
  private typicalFull?: number;

  /** How alike two songs sound, 0..1 (1 = the same), or null if either can't be described. */
  match(a: { id: TrackId; analysis: AudioAnalysis }, b: { id: TrackId; analysis: AudioAnalysis }): number | null {
    const va = this.vectorOf(a.id, a.analysis);
    const vb = this.vectorOf(b.id, b.analysis);
    if (!va || !vb) return null;
    const full = !!(va.full && vb.full);
    const d = full ? Math.sqrt(dist2(va.full!, vb.full!) / va.full!.length) : Math.sqrt(dist2(va.basic, vb.basic) / va.basic.length);
    return Math.max(0, Math.min(1, 1 - d / (this.typical(full) * 1.25)));
  }

  /** Distance between any two songs in sound-space (smaller = more alike), or null if unknown. */
  distance(a: { id: TrackId; analysis: AudioAnalysis }, b: { id: TrackId; analysis: AudioAnalysis }): number | null {
    const va = this.vectorOf(a.id, a.analysis);
    const vb = this.vectorOf(b.id, b.analysis);
    if (!va || !vb) return null;
    if (va.full && vb.full) return Math.sqrt(dist2(va.full, vb.full) / va.full.length);
    return Math.sqrt(dist2(va.basic, vb.basic) / va.basic.length);
  }
}
