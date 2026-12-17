/**
 * Up Next: what plays after a song when you didn't choose a playlist.
 *
 * Keeps the listening on course, in this order of priority:
 *   1. the same artist
 *   2. similar artists: first those the artist's profile names (ListenBrainz,
 *      Deezer; services/profiles.ts), then artists whose songs, taken
 *      together, sound closest (sound map: timbre, rhythm, style)
 *   3. songs that sound like this one, by other artists
 *   4. discoveries: artists not heard yet that still fit
 * The tiers are woven together (same artist, similar artist, similar sound…)
 * so the queue stays close without playing one artist ten times in a row.
 * Never the current song, never something played recently, never a song we
 * know nothing about (except more by the same artist). Every pick says why.
 */
import type { TrackId } from '../data/types';
import { normalize, type CatalogIndex } from './world';

export type UpNextMix = 'artist' | 'balanced' | 'discover';
export type UpNextReason = 'artist' | 'similar-artist' | 'sound' | 'discover';

export interface UpNextPick {
  id: TrackId;
  reason: UpNextReason;
  /** e.g. "More by Tems", "Similar to Tems", "Sounds like Burning", "New to you" */
  label: string;
}

const TIERS: Record<UpNextMix, Record<UpNextReason, number>> = {
  artist: { artist: 8, 'similar-artist': 10, sound: 6, discover: 2 },
  balanced: { artist: 4, 'similar-artist': 8, sound: 8, discover: 5 },
  discover: { artist: 2, 'similar-artist': 6, sound: 6, discover: 10 },
};
const PATTERN: UpNextReason[] = ['artist', 'similar-artist', 'sound', 'artist', 'similar-artist', 'sound', 'discover'];

export function buildUpNext(
  index: CatalogIndex,
  seed: TrackId,
  opts: {
    scope?: Iterable<TrackId>;
    exclude?: Iterable<TrackId>;
    mix?: UpNextMix;
    n?: number;
    /** similar artists named by public sources, best first */
    similarArtists?: string[];
    /** songs or artists you asked not to hear in Up Next */
    avoid?: { tracks?: Iterable<TrackId>; artists?: Iterable<string> };
  } = {},
): UpNextPick[] {
  const sv = index.get(seed);
  if (!sv) return [];
  const n = opts.n ?? 25;
  const quota = TIERS[opts.mix ?? 'balanced'];
  const exclude = new Set([...(opts.exclude ?? []), ...(opts.avoid?.tracks ?? [])]);
  exclude.add(seed);
  const avoidArtists = new Set([...(opts.avoid?.artists ?? [])].map(normalize));
  const artistOf = (id: TrackId) => index.get(id)!.track.artistIds[0];
  const scope = [...(opts.scope ?? index.allIds)].filter((x) => !exclude.has(x) && index.get(x) && !avoidArtists.has(normalize(index.get(x)!.artistName)));
  const seedArtist = artistOf(seed);
  const used = new Set<TrackId>();
  const take = (id: TrackId) => (used.has(id) ? false : (used.add(id), true));

  // how alike each candidate sounds (0..1), best first
  const alike = index.soundsLike(seed, Infinity, scope);
  const s = new Map(alike.map((x) => [x.id, x.s]));

  // 1. same artist: closest-sounding first; songs we know nothing about still count (it's the artist)
  const sameArtist = scope
    .filter((x) => artistOf(x) === seedArtist)
    .sort((a, b) => (s.get(b) ?? 0.5) - (s.get(a) ?? 0.5));

  // 2. similar artists: average likeness of their songs, best artists first, at most 2 songs each
  const byArtist = new Map<string, { sum: number; n: number; ids: TrackId[] }>();
  for (const { id, s: v } of alike) {
    const a = artistOf(id);
    if (a === seedArtist) continue;
    const e = byArtist.get(a) ?? { sum: 0, n: 0, ids: [] };
    e.sum += v;
    e.n++;
    e.ids.push(id); // already best-first
    byArtist.set(a, e);
  }
  // an artist with one lucky song is not "similar": shrink small samples toward the average
  const mean = alike.length ? alike.reduce((t, x) => t + x.s, 0) / alike.length : 0;
  const artistScore = (e: { sum: number; n: number }) => (e.sum + mean * 2) / (e.n + 2);
  // artists named by public sources come first, whether or not we know how their songs sound
  const named = new Map((opts.similarArtists ?? []).map((n, i) => [normalize(n), i]));
  const namedSongs = new Map<string, TrackId[]>();
  if (named.size)
    for (const id of scope) {
      const a = artistOf(id);
      if (a === seedArtist || !named.has(normalize(index.get(id)!.artistName))) continue;
      namedSongs.set(a, [...(namedSongs.get(a) ?? []), id]);
    }
  const namedArtists = [...namedSongs.entries()]
    .sort((a, b) => named.get(normalize(index.get(a[1][0])!.artistName))! - named.get(normalize(index.get(b[1][0])!.artistName))!)
    .map(([a, ids]) => [a, ids.sort((x, y) => (s.get(y) ?? 0.5) - (s.get(x) ?? 0.5))] as const);
  const soundArtists = [...byArtist.entries()]
    .filter(([a, e]) => !namedSongs.has(a) && e.ids.length && (s.get(e.ids[0]) ?? 0) > mean)
    .sort((a, b) => artistScore(b[1]) - artistScore(a[1]))
    .slice(0, Math.max(3, 8 - namedArtists.length));
  const similarArtists: (readonly [string, TrackId[]])[] = [...namedArtists.slice(0, 8), ...soundArtists.map(([a, e]) => [a, e.ids] as const)];
  const similar: TrackId[] = [];
  // round-robin, so the first few picks cover several similar artists
  for (let k = 0; k < 2; k++) for (const [, ids] of similarArtists) if (ids[k]) similar.push(ids[k]);

  // 3. sounds alike, any other artist, one song each
  const seenArtists = new Set<string>();
  const sound: TrackId[] = [];
  for (const { id } of alike) {
    const a = artistOf(id);
    if (a === seedArtist || seenArtists.has(a)) continue;
    seenArtists.add(a);
    sound.push(id);
  }

  // 4. discoveries: artists outside the similar ones, still in the closest fifth by sound
  const closeEnough = alike[Math.max(0, Math.floor(alike.length * 0.2) - 1)]?.s ?? 0;
  const similarSet = new Set(similarArtists.map(([a]) => a));
  const discover: TrackId[] = [];
  const discArtists = new Set<string>();
  for (const { id, s: v } of alike) {
    const a = artistOf(id);
    if (v < closeEnough) break;
    if (a === seedArtist || similarSet.has(a) || discArtists.has(a)) continue;
    discArtists.add(a);
    discover.push(id);
  }
  // spread discoveries over the closest fifth, not only the very top
  discover.sort((a, b) => hashMix(a, seed) - hashMix(b, seed));

  const pools: Record<UpNextReason, TrackId[]> = { artist: sameArtist, 'similar-artist': similar, sound, discover };
  const left: Record<UpNextReason, number> = { ...quota };
  const name = (id: TrackId) => index.get(id)!.artistName;
  const label = (r: UpNextReason, id: TrackId) =>
    r === 'artist' ? `More by ${sv.artistName}` : r === 'similar-artist' ? `Similar to ${sv.artistName}` : r === 'sound' ? `Sounds like ${sv.track.title}` : `New to you · ${name(id)}`;
  const out: UpNextPick[] = [];
  let lastArtist = seedArtist;
  for (let guard = 0; out.length < n && guard < n * PATTERN.length * 2; guard++) {
    const r = PATTERN[guard % PATTERN.length];
    if (left[r] <= 0) continue;
    const pool = pools[r];
    // avoid the same artist twice in a row (except the "more by" tier, which is the point)
    const i = pool.findIndex((id) => !used.has(id) && (r === 'artist' || artistOf(id) !== lastArtist));
    if (i < 0) {
      left[r] = 0;
      if (PATTERN.every((t) => left[t] <= 0)) break;
      continue;
    }
    const id = pool[i];
    take(id);
    left[r]--;
    lastArtist = artistOf(id);
    out.push({ id, reason: r, label: label(r, id) });
  }
  // still short (small library): the closest-sounding of the rest
  for (const { id } of alike) {
    if (out.length >= n) break;
    if (take(id)) out.push({ id, reason: 'sound', label: label('sound', id) });
  }
  return out;
}

/** Stable pseudo-random order per seed song (so the queue doesn't reshuffle on every render). */
function hashMix(id: string, seed: string): number {
  let h = 2166136261;
  for (const c of id + '|' + seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}
