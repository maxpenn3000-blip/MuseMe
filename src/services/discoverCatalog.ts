/**
 * The real Discover catalog: popular recordings (ListenBrainz) with measured
 * features (AcousticBrainz), built by scripts/build-discover.ts into
 * public/discover/catalog.json. Songs have no YouTube video until you play
 * one: then the app searches YouTube once (artist + title) and remembers the
 * match on this device.
 */
import type { Album, Artist, AudioAnalysis, Catalog, Track } from '../data/types';
import { hashString } from '../data/rng';
import { normalize } from '../engine/world';
import { buildPopulation, calibrate, type Population } from '../engine/calibration';
import { AB_CONFIDENCE } from './acousticbrainz';
import { basicFeatures, SoundMap, type SoundEntry, type SoundRegion, type SoundSpec } from '../engine/soundMap';
import { searchVideos } from './youtube';

/** [key, minor?1:0, bpm, energy, valence, danceability, acousticness, instrumentalness, brightness, roughness, centroidHz] */
export type CompactFeatures = [number, number, number, number, number, number, number, number, number, number, number];

export interface DiscoverSong {
  /** MusicBrainz recording id */
  id: string;
  title: string;
  artist: string;
  release: string;
  /** ListenBrainz all-time listens (for popularity) */
  listens: number;
  durationSec: number;
  /** Cover Art Archive [release mbid, image id] (not used yet) */
  caa?: [string, number];
  f: CompactFeatures;
  /** place on the sound map (scripts/build-discover-sound.ts) */
  xy?: [number, number];
  /** sound vector (PCA of AcousticBrainz timbre, rhythm and style features) */
  v?: number[];
}

export interface DiscoverFile {
  version: 1;
  builtAt: string;
  sources: { popularity: string; features: string; layout?: string };
  songs: DiscoverSong[];
  /** how to project new songs into the sound map */
  sound?: SoundSpec;
  /** named areas of the sound map */
  regions?: SoundRegion[];
}

export const DISCOVER_PREFIX = 'lb:';
export const isDiscoverId = (id: string) => id.startsWith(DISCOVER_PREFIX);

export function analysisFromCompact(trackId: string, f: CompactFeatures): AudioAnalysis {
  const [key, minor, bpm, energy, valence, danceability, acousticness, instrumentalness, brightness, roughness, centroid] = f;
  return {
    trackId,
    source: 'acousticbrainz',
    key,
    mode: minor ? 'minor' : 'major',
    bpm,
    energy,
    valence,
    danceability,
    acousticness,
    instrumentalness,
    brightness,
    spectralCentroidHz: centroid || undefined,
    timbre: { warmth: Math.min(1, Math.max(0, 1 - brightness * 0.9)), roughness, airiness: 0.4 },
    instrumentation: [],
    chordProgression: '',
    affect: { valence, arousal: energy, valenceConfidence: AB_CONFIDENCE.valence, arousalConfidence: AB_CONFIDENCE.arousal, method: 'acousticbrainz-heuristic-v1' },
  };
}

/**
 * A Catalog of real songs (no relationships: none are known yet), with its
 * measured values calibrated against the catalog itself (engine/calibration.ts).
 * `population` is what your own songs are calibrated against too.
 */
export function catalogFromDiscover(file: DiscoverFile): Catalog & { population: Population | null } {
  const c: Catalog = { tracks: new Map(), artists: new Map(), albums: new Map(), analyses: new Map(), relationships: [], order: [] };
  const maxListens = Math.max(1, ...file.songs.map((s) => s.listens));
  for (const s of file.songs) {
    const id = DISCOVER_PREFIX + s.id;
    if (c.tracks.has(id)) continue;
    const artistId = 'lba:' + (normalize(s.artist) || s.id);
    if (!c.artists.has(artistId)) c.artists.set(artistId, { id: artistId, name: s.artist, simulated: false } satisfies Artist);
    const albumId = 'lbr:' + normalize(s.artist + ' ' + (s.release || s.title));
    if (!c.albums.has(albumId)) c.albums.set(albumId, { id: albumId, title: s.release, artistId, year: 0, simulated: false } satisfies Album);
    const track: Track = {
      id,
      title: s.title,
      artistIds: [artistId],
      albumId,
      durationSec: s.durationSec,
      releaseDate: '',
      version: { type: 'original' },
      genres: [],
      // log scale: the most-listened song is 1
      popularity: Math.log1p(s.listens) / Math.log1p(maxListens),
      artwork: { kind: 'generated', seed: hashString(id) },
      providers: [
        {
          provider: 'youtube',
          externalId: '', // found on first play (see resolveDiscoverVideo)
          playback: 'full',
          simulatedPlayback: false,
          url: `https://www.youtube.com/results?search_query=${encodeURIComponent(s.artist + ' ' + s.title)}`,
        },
      ],
      simulated: false,
    };
    c.tracks.set(id, track);
    c.analyses.set(id, analysisFromCompact(id, s.f));
    c.order.push(id);
  }
  const population = buildPopulation(c.analyses.values());
  for (const [id, a] of c.analyses) c.analyses.set(id, calibrate(a, population));
  let soundMap: SoundMap | undefined;
  if (file.sound) {
    const entries: SoundEntry[] = [];
    const seen = new Set<string>();
    for (const s of file.songs) {
      const id = DISCOVER_PREFIX + s.id;
      if (!s.xy || seen.has(id)) continue;
      seen.add(id);
      entries.push({ id, xy: { x: s.xy[0], y: s.xy[1] }, v: s.v, basic: basicFeatures(c.analyses.get(id)!) });
    }
    if (entries.length) soundMap = new SoundMap(file.sound, entries, file.regions ?? []);
  }
  if (soundMap) c.soundMap = soundMap;
  return Object.assign(c, { population });
}

export async function loadDiscoverFile(f: typeof fetch = fetch): Promise<DiscoverFile> {
  const res = await f(`${import.meta.env.BASE_URL}discover/catalog.json`);
  if (!res.ok) throw new Error(`Discover catalog unavailable (HTTP ${res.status})`);
  const j = (await res.json()) as DiscoverFile;
  if (j?.version !== 1 || !Array.isArray(j.songs)) throw new Error('Discover catalog has an unknown format');
  return j;
}

/* ───────── YouTube match per Discover song (cached on this device) ───────── */

const VIDEO_KEY = 'sonic-landscape:discover-videos:v1';
type VideoCache = Record<string, { videoId: string; at: number } | { none: true; at: number }>;
/** Matches are looked up again after 30 days (YouTube API data is not kept longer). */
const MATCH_MAX_AGE_MS = 30 * 24 * 3600 * 1000;

function readCache(): VideoCache {
  try {
    return JSON.parse(localStorage.getItem(VIDEO_KEY) || '{}');
  } catch {
    return {};
  }
}

/** Remembered YouTube video for a Discover song, if any. */
export function cachedDiscoverVideo(trackId: string): string | null {
  const e = readCache()[trackId];
  return e && 'videoId' in e && Date.now() - e.at < MATCH_MAX_AGE_MS ? e.videoId : null;
}

const clean = (s: string) => normalize(s).replace(/\b(official|video|audio|lyrics?|hd|4k|remaster(ed)?|music)\b/g, '').replace(/\s+/g, ' ').trim();

/** Pick the result that best matches artist + title (or null). */
export function bestVideoMatch(title: string, artist: string, results: { videoId: string; rawTitle: string; channel: string }[]) {
  const t = clean(title);
  const a = clean(artist);
  let best: { videoId: string; rawTitle: string; score: number } | null = null;
  results.forEach((r, i) => {
    const rt = clean(r.rawTitle);
    const ch = clean(r.channel);
    let score = 0;
    if (t && rt.includes(t)) score += 3;
    if (a && (rt.includes(a) || ch.includes(a))) score += 2;
    if (/\b(cover|karaoke|reaction|tutorial|instrumental|8d|slowed|sped up|nightcore)\b/.test(normalize(r.rawTitle))) score -= 3;
    score -= i * 0.1; // YouTube's own ranking breaks ties
    if (!best || score > best.score) best = { videoId: r.videoId, rawTitle: r.rawTitle, score };
  });
  return best && (best as { score: number }).score >= 2.5 ? (best as { videoId: string; rawTitle: string }) : null;
}

const pending = new Map<string, Promise<string | null>>();

/** Find (once) and remember the YouTube video for a Discover song. Costs one YouTube search. */
export function resolveDiscoverVideo(trackId: string, title: string, artist: string, key: string): Promise<string | null> {
  const hit = cachedDiscoverVideo(trackId);
  if (hit) return Promise.resolve(hit);
  // already looked for and not found (recently): don't spend another search
  const known = readCache()[trackId];
  if (known && 'none' in known && Date.now() - known.at < MATCH_MAX_AGE_MS) return Promise.resolve(null);
  const existing = pending.get(trackId);
  if (existing) return existing;
  const p = (async () => {
    const results = await searchVideos(`${artist} ${title}`, key);
    const m = bestVideoMatch(title, artist, results);
    const cache = readCache();
    for (const [k, e] of Object.entries(cache)) if (Date.now() - e.at >= MATCH_MAX_AGE_MS) delete cache[k];
    cache[trackId] = m ? { videoId: m.videoId, at: Date.now() } : { none: true, at: Date.now() };
    try {
      localStorage.setItem(VIDEO_KEY, JSON.stringify(cache));
    } catch {
      /* storage full: it is looked up again next time */
    }
    return m?.videoId ?? null;
  })().finally(() => pending.delete(trackId));
  pending.set(trackId, p);
  return p;
}
