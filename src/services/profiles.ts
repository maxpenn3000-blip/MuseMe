/**
 * Music profiles: one combined picture of each artist and song, built from
 * open sources that need no key and cost nothing.
 *
 *   MusicBrainz   genres (community-voted), origin, active years, album,
 *                 release date, ids, and links to Wikidata
 *   Wikidata      genres and origin (a second, independent vote)
 *   Deezer        related artists (official public API; JSONP in the browser)
 *   ListenBrainz  similar artists (optional: it sometimes answers automated
 *                 requests with a browser check, and is then skipped)
 *
 * Rules:
 *   - a genre is kept when it has at least two votes on MusicBrainz or comes
 *     from two sources; the rest are dropped, never guessed;
 *   - similar artists are ranked by how many sources agree, then by order;
 *   - measured values (tempo, key, energy) are never taken from here;
 *   - every field keeps its sources and links; a source that fails is skipped
 *     and retried later; nothing here is ever needed to play a song.
 * Results are cached on this device (profiles:v1) and refreshed every 60 days.
 */
import { jsonp } from './songFacts';
import { normalize } from '../engine/world';

export type ProfileSource = 'musicbrainz' | 'wikidata' | 'deezer' | 'listenbrainz';

export const PROFILE_SOURCE_LABEL: Record<ProfileSource, string> = {
  musicbrainz: 'MusicBrainz',
  wikidata: 'Wikidata',
  deezer: 'Deezer',
  listenbrainz: 'ListenBrainz',
};

export interface SourceLink {
  source: ProfileSource;
  url: string;
}

export interface GenreFact {
  name: string;
  /** MusicBrainz votes (0 when it came from elsewhere only) */
  votes: number;
  sources: ProfileSource[];
}

export interface SimilarArtist {
  name: string;
  mbid?: string;
  sources: ProfileSource[];
}

export interface ArtistProfile {
  name: string;
  mbid?: string;
  genres: GenreFact[];
  similar: SimilarArtist[];
  origin?: string;
  /** e.g. "1991" or "1966–1970" */
  active?: string;
  links: SourceLink[];
  /** sources that were tried and failed this time (retried sooner) */
  failed: ProfileSource[];
  fetchedAt: number;
}

export interface SongProfile {
  album?: string;
  releaseDate?: string;
  genres: GenreFact[];
  recordingMbid?: string;
  links: SourceLink[];
  fetchedAt: number;
}

/* ───────────── pure combining (unit-tested) ───────────── */

/** Lower-case, unify dashes and spaces, so "Hip-Hop" and "hip hop" are one genre. */
export function genreKey(s: string): string {
  return s.toLowerCase().replace(/[‐-―]/g, '-').replace(/[\s_-]+/g, ' ').replace(/ music$/, '').trim();
}

/**
 * Combine genre votes. `mb` is MusicBrainz genres with their vote counts;
 * `others` are genre names from other sources. Kept: ≥2 MusicBrainz votes,
 * or named by two sources. Best first, at most `max`.
 */
export function mergeGenres(mb: { name: string; count: number }[], others: { source: ProfileSource; names: string[] }[], max = 6): GenreFact[] {
  const by = new Map<string, GenreFact>();
  for (const g of mb) {
    const k = genreKey(g.name);
    if (!k) continue;
    const e = by.get(k) ?? { name: k, votes: 0, sources: [] };
    e.votes += g.count;
    if (!e.sources.includes('musicbrainz')) e.sources.push('musicbrainz');
    by.set(k, e);
  }
  for (const o of others)
    for (const n of o.names) {
      const k = genreKey(n);
      if (!k) continue;
      const e = by.get(k) ?? { name: k, votes: 0, sources: [] };
      if (!e.sources.includes(o.source)) e.sources.push(o.source);
      by.set(k, e);
    }
  return [...by.values()]
    .filter((g) => g.votes >= 2 || g.sources.length >= 2)
    .sort((a, b) => b.sources.length - a.sources.length || b.votes - a.votes || a.name.localeCompare(b.name))
    .slice(0, max);
}

/** Similar artists from several sources: more agreeing sources first, then each source's own order. */
export function mergeSimilar(lists: { source: ProfileSource; artists: { name: string; mbid?: string }[] }[], self: string, max = 12): SimilarArtist[] {
  const me = normalize(self);
  const by = new Map<string, SimilarArtist & { rank: number }>();
  for (const l of lists)
    l.artists.forEach((a, i) => {
      const k = normalize(a.name);
      if (!k || k === me) return;
      const e = by.get(k) ?? { name: a.name, mbid: a.mbid, sources: [], rank: 0 };
      if (e.sources.includes(l.source)) return;
      e.sources.push(l.source);
      e.mbid ??= a.mbid;
      e.rank += i / Math.max(1, l.artists.length);
      by.set(k, e);
    });
  return [...by.values()]
    .sort((a, b) => b.sources.length - a.sources.length || a.rank / a.sources.length - b.rank / b.sources.length)
    .slice(0, max)
    .map(({ rank: _r, ...a }) => a);
}

/** "1991", "1966–1970", or undefined from a MusicBrainz life-span. */
export function activeYears(ls: { begin?: string | null; end?: string | null; ended?: boolean } | undefined): string | undefined {
  const b = ls?.begin?.slice(0, 4);
  if (!b) return undefined;
  const e = ls?.end?.slice(0, 4);
  return e && e !== b ? `${b}–${e}` : ls?.ended && e ? e : b;
}

/* ───────────── network ───────────── */

type Fetch = typeof fetch;
type Get = (url: string) => Promise<any>;
export interface ProfileDeps {
  fetch?: Fetch;
  /** JSONP getter for Deezer (its API sends no CORS header) */
  jsonp?: Get;
}

/** A source that hangs is given up on after 12 s. */
const timeout = () => (typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(12000) : undefined);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// MusicBrainz asks for about one request a second; acousticbrainz.ts keeps its own spacing
let mbLast = 0;
let mbChain: Promise<unknown> = Promise.resolve();
function mbGet(path: string, f: Fetch): Promise<any> {
  const run = mbChain.then(async () => {
    for (let i = 0; i < 3; i++) {
      const wait = mbLast + 1100 - Date.now();
      if (wait > 0) await sleep(wait);
      mbLast = Date.now();
      const res = await f(`https://musicbrainz.org/ws/2/${path}`, { headers: { Accept: 'application/json' }, signal: timeout() });
      if (res.ok) return res.json();
      if (res.status !== 503 && res.status !== 429) throw new Error(`MusicBrainz answered ${res.status}`);
      await sleep(2000 * (i + 1));
    }
    throw new Error('MusicBrainz is busy');
  });
  mbChain = run.catch(() => undefined);
  return run;
}

/** JSON or nothing: a page that isn't JSON (a browser check, an outage) counts as unavailable. */
async function getJsonOrNull(url: string, f: Fetch): Promise<any | null> {
  const res = await f(url, { headers: { Accept: 'application/json' }, signal: timeout() });
  if (!res.ok || !/json/i.test(res.headers.get('content-type') ?? '')) return null;
  return res.json();
}

const luceneEscape = (s: string) => s.replace(/([+\-!(){}[\]^"~*?:\\/]|&&|\|\|)/g, '\\$1');

/** MusicBrainz: find the artist (exact name preferred), then its genres, origin, years and Wikidata link. */
async function mbArtist(name: string, f: Fetch, mbid?: string) {
  if (!mbid) {
    const j = await mbGet(`artist?fmt=json&limit=5&query=${encodeURIComponent(`artist:"${luceneEscape(name)}"`)}`, f);
    const list: any[] = j.artists ?? [];
    const exact = list.find((a) => normalize(a.name) === normalize(name) && (a.score ?? 0) >= 90);
    const hit = exact ?? list.find((a) => (a.score ?? 0) >= 98);
    if (!hit) return null;
    mbid = hit.id as string;
  }
  const a = await mbGet(`artist/${mbid}?fmt=json&inc=genres+url-rels`, f);
  const wd = (a.relations ?? []).find((r: any) => r.type === 'wikidata')?.url?.resource as string | undefined;
  return {
    mbid: mbid!,
    name: a.name as string,
    genres: ((a.genres ?? []) as any[]).map((g) => ({ name: g.name as string, count: (g.count as number) ?? 0 })),
    origin: (a.area?.name as string | undefined) ?? undefined,
    active: activeYears(a['life-span']),
    wikidata: wd?.match(/Q\d+$/)?.[0],
  };
}

/** Wikidata: genre labels (P136) for an entity. Two small requests, CORS via origin=*. */
export async function wikidataGenres(qid: string, f: Fetch): Promise<string[]> {
  const base = 'https://www.wikidata.org/w/api.php?format=json&origin=*&action=wbgetentities';
  const e = await getJsonOrNull(`${base}&ids=${qid}&props=claims`, f);
  const ids: string[] = (e?.entities?.[qid]?.claims?.P136 ?? []).map((c: any) => c?.mainsnak?.datavalue?.value?.id).filter(Boolean).slice(0, 12);
  if (!ids.length) return [];
  const l = await getJsonOrNull(`${base}&ids=${ids.join('|')}&props=labels&languages=en`, f);
  return ids.map((id) => l?.entities?.[id]?.labels?.en?.value as string | undefined).filter((x): x is string => !!x);
}

/** Deezer: related artists. */
export async function deezerRelated(name: string, get: Get): Promise<{ name: string }[]> {
  const s = await get(`https://api.deezer.com/search/artist?q=${encodeURIComponent(name)}&limit=3`);
  const hit = (s?.data ?? []).find((a: any) => normalize(a.name) === normalize(name));
  if (!hit) return [];
  const r = await get(`https://api.deezer.com/artist/${hit.id}/related?limit=15`);
  return (r?.data ?? []).map((a: any) => ({ name: a.name as string }));
}

/** ListenBrainz: similar artists from its radio data (optional; null when it isn't answering plainly). */
export async function listenBrainzSimilar(mbid: string, f: Fetch): Promise<{ name: string; mbid?: string }[] | null> {
  const j = await getJsonOrNull(
    `https://api.listenbrainz.org/1/lb-radio/artist/${mbid}?mode=easy&max_similar_artists=12&max_recordings_per_artist=1&pop_begin=0&pop_end=100`,
    f,
  );
  if (!j || typeof j !== 'object') return null;
  const out: { name: string; mbid?: string }[] = [];
  for (const [k, recs] of Object.entries(j as Record<string, any[]>)) {
    const r = Array.isArray(recs) ? recs[0] : undefined;
    const name = r?.similar_artist_name as string | undefined;
    if (name && k !== mbid) out.push({ name, mbid: r?.similar_artist_mbid ?? k });
  }
  return out;
}

/** Build an artist's profile from every source that answers. Never throws. */
export async function fetchArtistProfile(name: string, deps: ProfileDeps = {}, mbid?: string): Promise<ArtistProfile> {
  const f = deps.fetch ?? fetch;
  const get = deps.jsonp ?? jsonp;
  const failed: ProfileSource[] = [];
  const links: SourceLink[] = [];
  const mb = await mbArtist(name, f, mbid).catch(() => (failed.push('musicbrainz'), null));
  if (mb) links.push({ source: 'musicbrainz', url: `https://musicbrainz.org/artist/${mb.mbid}` });
  const [wd, dz, lb] = await Promise.all([
    mb?.wikidata ? wikidataGenres(mb.wikidata, f).catch(() => (failed.push('wikidata'), [] as string[])) : Promise.resolve([] as string[]),
    deezerRelated(name, get).catch(() => (failed.push('deezer'), [] as { name: string }[])),
    mb ? listenBrainzSimilar(mb.mbid, f).catch(() => null) : Promise.resolve(null),
  ]);
  if (mb?.wikidata && wd.length) links.push({ source: 'wikidata', url: `https://www.wikidata.org/wiki/${mb.wikidata}` });
  if (dz.length) links.push({ source: 'deezer', url: `https://www.deezer.com/search/${encodeURIComponent(name)}/artist` });
  if (mb && lb === null) failed.push('listenbrainz');
  if (lb?.length) links.push({ source: 'listenbrainz', url: `https://listenbrainz.org/artist/${mb!.mbid}/` });
  return {
    name: mb?.name ?? name,
    mbid: mb?.mbid,
    genres: mergeGenres(mb?.genres ?? [], [{ source: 'wikidata', names: wd }]),
    similar: mergeSimilar(
      [
        { source: 'listenbrainz', artists: lb ?? [] },
        { source: 'deezer', artists: dz },
      ],
      name,
    ),
    origin: mb?.origin,
    active: mb?.active,
    links,
    failed,
    fetchedAt: Date.now(),
  };
}

/** A song's album, first release date and genres, from its MusicBrainz recording. Never throws. */
export async function fetchSongProfile(q: { title: string; artist: string; recordingMbid?: string }, deps: ProfileDeps = {}): Promise<SongProfile> {
  const f = deps.fetch ?? fetch;
  try {
    let id = q.recordingMbid;
    if (!id) {
      const query = `recording:"${luceneEscape(q.title.replace(/\s*[([].*$/, '') || q.title)}"` + (q.artist ? ` AND artist:"${luceneEscape(q.artist)}"` : '');
      const j = await mbGet(`recording?fmt=json&limit=5&query=${encodeURIComponent(query)}`, f);
      id = (j.recordings ?? []).find((r: any) => (r.score ?? 0) >= 90)?.id;
    }
    if (!id) return { genres: [], links: [], fetchedAt: Date.now() };
    const r = await mbGet(`recording/${id}?fmt=json&inc=genres+releases`, f);
    const releases: any[] = (r.releases ?? []).filter((x: any) => x.status === 'Official' || !x.status);
    const first = releases.filter((x) => x.date).sort((a, b) => String(a.date).localeCompare(String(b.date)))[0] ?? releases[0];
    return {
      album: first?.title,
      releaseDate: r['first-release-date'] || first?.date || undefined,
      genres: mergeGenres(((r.genres ?? []) as any[]).map((g) => ({ name: g.name, count: g.count ?? 0 })), []),
      recordingMbid: id,
      links: [{ source: 'musicbrainz', url: `https://musicbrainz.org/recording/${id}` }],
      fetchedAt: Date.now(),
    };
  } catch {
    return { genres: [], links: [], fetchedAt: 0 };
  }
}

/* ───────────── cache (this device) ───────────── */

const KEY = 'sonic-landscape:profiles:v1';
const MAX_AGE = 60 * 24 * 3600 * 1000;
const RETRY_AGE = 24 * 3600 * 1000;

export interface ProfileStore {
  artists: Record<string, ArtistProfile>;
  songs: Record<string, SongProfile>;
}

export type KV = Pick<Storage, 'getItem' | 'setItem'>;
const kv = (s?: KV | null): KV | null => (s !== undefined ? s : typeof localStorage === 'undefined' ? null : localStorage);

export function loadProfiles(s?: KV | null): ProfileStore {
  try {
    const j = JSON.parse(kv(s)?.getItem(KEY) ?? '{}');
    return { artists: j.artists ?? {}, songs: j.songs ?? {} };
  } catch {
    return { artists: {}, songs: {} };
  }
}

export function saveProfiles(p: ProfileStore, s?: KV | null) {
  // keep the newest 600 of each
  const trim = <T extends { fetchedAt: number }>(r: Record<string, T>) =>
    Object.fromEntries(Object.entries(r).sort((a, b) => b[1].fetchedAt - a[1].fetchedAt).slice(0, 600));
  try {
    kv(s)?.setItem(KEY, JSON.stringify({ version: 1, artists: trim(p.artists), songs: trim(p.songs) }));
  } catch {
    /* storage full: profiles are only a help */
  }
}

export const artistKey = (name: string) => normalize(name);

/** Whether a cached profile should be fetched again (old, or a source failed last time). */
export function isStale(p: { fetchedAt: number; failed?: ProfileSource[] } | undefined, now = Date.now()): boolean {
  if (!p) return true;
  const age = now - p.fetchedAt;
  return age > MAX_AGE || (!!p.failed?.some((x) => x !== 'listenbrainz') && age > RETRY_AGE);
}
