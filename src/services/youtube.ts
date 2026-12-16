/**
 * YouTube source: link parsing, metadata and search.
 *
 * Keyless:  oEmbed (title, channel, thumbnail) for pasted video links.
 * With key: YouTube Data API v3 — search, playlist import, durations and the
 *           Made-for-Kids status every embedded video must be checked for.
 *
 * Policy notes (YouTube API Services Developer Policies / Required Minimum
 * Functionality, read 2026-12-05; see docs/YOUTUBE.md):
 *   - API data (titles, thumbnails…) may be stored for at most 30 days, then
 *     refreshed or deleted; videos must be re-checked for deletion.
 *   - Audio/video is never downloaded, cached or separated.
 * The API key is the user's own, kept only in this browser's storage.
 */

export interface YouTubeVideo {
  videoId: string;
  /** Video title as YouTube shows it. */
  rawTitle: string;
  channel: string;
  thumbnail: string;
  /** Seconds; null until known (oEmbed doesn't provide it). */
  durationSec: number | null;
  /** null = not looked up (needs an API key). */
  madeForKids: boolean | null;
  /** When this metadata was fetched (ms). Refresh or delete after 30 days. */
  fetchedAt: number;
  /** Chapters from the video's description; [] = looked up, none; undefined = not looked up yet. */
  chapters?: Chapter[];
}

export interface Chapter {
  /** Seconds from the start of the video. */
  start: number;
  title: string;
}

/* ───────────── chapters ───────────── */

const TIME = /(?:^|[\s(\[])((?:\d{1,2}:)?\d{1,2}:\d{2})(?=[\s)\]\-–—:|.]|$)/;

function seconds(t: string): number {
  return t.split(':').reduce((acc, x) => acc * 60 + Number(x), 0);
}

/**
 * Chapters as YouTube itself reads them from a description: lines with a
 * timestamp, the first at 0:00, at least three, in order, each at least
 * 10 seconds long. Anything else gives [] (no chapters).
 */
export function parseChapters(description: string, durationSec: number | null = null): Chapter[] {
  const out: Chapter[] = [];
  for (const raw of description.split(/\r?\n/)) {
    const line = raw.trim();
    const m = TIME.exec(line);
    if (!m) continue;
    const start = seconds(m[1]);
    let title = (line.slice(0, m.index) + ' ' + line.slice(m.index + m[0].length))
      .replace(/^\s*\d+[.)]\s+/, '') // "1. " numbering
      .replace(/^\s*[)\]]/, '') // closing bracket left from "(3:15)" / "[7:40]"
      .replace(/[(\[]\s*$/, '')
      .replace(/\s+[)\]]\s*$/, '')
      .replace(/^[\s\-–—:|.]+|[\s\-–—:|]+$/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
    if (!title) title = `Part ${out.length + 1}`;
    if (out.length && start <= out[out.length - 1].start) continue; // out of order: not a chapter list line
    out.push({ start, title });
  }
  if (out.length < 3 || out[0].start !== 0) return [];
  for (let i = 1; i < out.length; i++) if (out[i].start - out[i - 1].start < 10) return [];
  if (durationSec && out[out.length - 1].start >= durationSec - 5) return [];
  return out;
}

export const METADATA_MAX_AGE_MS = 30 * 24 * 3600 * 1000;

/* ───────────── link parsing ───────────── */

export interface ParsedLinks {
  videoIds: string[];
  playlistIds: string[];
  /** Pieces of the input that weren't recognisable YouTube links. */
  unrecognised: string[];
}

const ID = /^[A-Za-z0-9_-]{11}$/;

export function parseYouTubeLinks(input: string): ParsedLinks {
  const out: ParsedLinks = { videoIds: [], playlistIds: [], unrecognised: [] };
  const tokens = input.split(/[\s,]+/).map((t) => t.trim()).filter(Boolean);
  for (const tok of tokens) {
    let url: URL | null = null;
    try {
      url = new URL(/^https?:\/\//i.test(tok) ? tok : 'https://' + tok);
    } catch {
      url = null;
    }
    const host = url?.hostname.replace(/^(www\.|m\.|music\.)/, '') ?? '';
    let vid: string | null = null;
    let list: string | null = null;
    if (url && (host === 'youtube.com' || host === 'youtube-nocookie.com')) {
      vid = url.searchParams.get('v');
      list = url.searchParams.get('list');
      const m = url.pathname.match(/^\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})/);
      if (m) vid = m[1];
    } else if (url && host === 'youtu.be') {
      vid = url.pathname.slice(1, 12);
      list = url.searchParams.get('list');
    } else if (ID.test(tok)) {
      vid = tok;
    }
    let ok = false;
    if (vid && ID.test(vid)) {
      if (!out.videoIds.includes(vid)) out.videoIds.push(vid);
      ok = true;
    }
    // "RD…" mixes are generated per user and can't be read through the API
    if (list && /^[A-Za-z0-9_-]{10,}$/.test(list) && !list.startsWith('RD')) {
      if (!out.playlistIds.includes(list)) out.playlistIds.push(list);
      ok = true;
    }
    if (!ok) out.unrecognised.push(tok);
  }
  return out;
}

/* ───────────── title → artist / song ───────────── */

const NOISE = [
  /\((?:official|lyric|lyrics|audio|visuali[sz]er|music video|video|hd|hq|4k|remaster(?:ed)?(?: \d{4})?|explicit|clean|live)[^)]*\)/gi,
  /\[(?:official|lyric|lyrics|audio|visuali[sz]er|music video|video|hd|hq|4k|remaster(?:ed)?(?: \d{4})?|explicit|clean)[^\]]*\]/gi,
  /\b(?:official (?:music )?video|official audio|official lyric video|lyric video|lyrics|music video|visuali[sz]er)\b/gi,
  /\|.*$/g,
  /#\S+/g,
];

export function cleanChannel(channel: string): string {
  return channel
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/VEVO$/i, '')
    .replace(/\s*(?:Official|Music)\s*$/i, '')
    .trim();
}

/**
 * Best-effort split of a music video title into artist and song.
 * "Artist - Song (Official Video)" → { artist: 'Artist', title: 'Song' }.
 * Falls back to the channel name for the artist.
 */
export function parseMusicTitle(rawTitle: string, channel: string): { artist: string; title: string; featuring: string[] } {
  let t = rawTitle;
  for (const re of NOISE) t = t.replace(re, ' ');
  t = t.replace(/\s+/g, ' ').trim();
  let artist = '';
  let title = t;
  const dash = t.match(/^(.+?)\s+[-–—~]\s+(.+)$/);
  if (dash) {
    artist = dash[1].trim();
    title = dash[2].trim();
    // "Song - Artist": swap when the second half is the channel's name
    const key = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, '');
    const ch = key(cleanChannel(channel));
    if (ch && key(title.replace(/\s*[([].*$/, '')) === ch && key(artist) !== ch) [artist, title] = [title, artist];
  } else {
    artist = cleanChannel(channel);
  }
  const featuring: string[] = [];
  const feat = /\s*[([]?\b(?:feat\.?|ft\.?|featuring)\s+([^)\]]+)[)\]]?/i;
  for (const part of ['title', 'artist'] as const) {
    const src = part === 'title' ? title : artist;
    const m = src.match(feat);
    if (m) {
      featuring.push(...m[1].split(/\s*(?:,|&| and | x )\s*/i).map((s) => s.trim()).filter(Boolean));
      const cleaned = src.replace(feat, '').trim();
      if (part === 'title') title = cleaned;
      else artist = cleaned;
    }
  }
  title = title.replace(/^["“']|["”']$/g, '').replace(/\s*[-–—]\s*$/, '').trim();
  // "Artist1, Artist2 & Artist3" → main artist first
  return { artist: artist || cleanChannel(channel), title: title || rawTitle, featuring };
}

/* ───────────── network ───────────── */

export class YouTubeError extends Error {
  constructor(message: string, readonly kind: 'no-key' | 'quota' | 'not-found' | 'bad-key' | 'network' | 'unavailable') {
    super(message);
  }
}

type Fetch = typeof fetch;

export async function oEmbed(videoId: string, f: Fetch = fetch): Promise<YouTubeVideo> {
  let res: Response;
  try {
    res = await f(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + videoId)}`);
  } catch {
    throw new YouTubeError('Could not reach YouTube.', 'network');
  }
  if (res.status === 401 || res.status === 403) throw new YouTubeError('This video can’t be embedded (private or embedding disabled).', 'unavailable');
  if (res.status === 404 || res.status === 400) throw new YouTubeError('Video not found — it may have been removed.', 'not-found');
  if (!res.ok) throw new YouTubeError(`YouTube answered ${res.status}.`, 'network');
  const j = await res.json();
  return {
    videoId,
    rawTitle: String(j.title ?? ''),
    channel: String(j.author_name ?? ''),
    thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    durationSec: null,
    madeForKids: null,
    fetchedAt: Date.now(),
  };
}

/** ISO-8601 duration (PT#H#M#S) → seconds. */
export function isoDuration(s: string): number | null {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(s);
  if (!m) return null;
  return (+(m[1] ?? 0)) * 86400 + (+(m[2] ?? 0)) * 3600 + (+(m[3] ?? 0)) * 60 + Math.round(+(m[4] ?? 0));
}

async function dataApi(path: string, params: Record<string, string>, key: string, f: Fetch): Promise<any> {
  if (!key) throw new YouTubeError('Add your YouTube API key in Settings to use this.', 'no-key');
  const qs = new URLSearchParams({ ...params, key });
  let res: Response;
  try {
    res = await f(`https://www.googleapis.com/youtube/v3/${path}?${qs}`);
  } catch {
    throw new YouTubeError('Could not reach YouTube.', 'network');
  }
  if (res.ok) return res.json();
  let reason = '';
  try {
    const j = await res.json();
    reason = j?.error?.errors?.[0]?.reason ?? j?.error?.status ?? '';
  } catch {
    /* ignore */
  }
  if (/quota/i.test(reason)) throw new YouTubeError('Today’s YouTube API quota is used up. It resets at midnight Pacific time.', 'quota');
  if (res.status === 400 || res.status === 403) throw new YouTubeError('YouTube rejected the API key. Check it in Settings.', 'bad-key');
  if (res.status === 404) throw new YouTubeError('Not found on YouTube.', 'not-found');
  throw new YouTubeError(`YouTube answered ${res.status}.`, 'network');
}

/** Full metadata (incl. duration and Made-for-Kids) for up to 50 videos per request. */
export async function videosDetails(ids: string[], key: string, f: Fetch = fetch): Promise<Map<string, YouTubeVideo>> {
  const out = new Map<string, YouTubeVideo>();
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const j = await dataApi('videos', { part: 'snippet,contentDetails,status', id: chunk.join(','), maxResults: '50' }, key, f);
    for (const it of j.items ?? []) {
      out.set(it.id, {
        videoId: it.id,
        rawTitle: it.snippet?.title ?? '',
        channel: it.snippet?.channelTitle ?? '',
        thumbnail: it.snippet?.thumbnails?.high?.url ?? `https://i.ytimg.com/vi/${it.id}/hqdefault.jpg`,
        durationSec: isoDuration(it.contentDetails?.duration ?? ''),
        madeForKids: typeof it.status?.madeForKids === 'boolean' ? it.status.madeForKids : null,
        fetchedAt: Date.now(),
        chapters: parseChapters(it.snippet?.description ?? '', isoDuration(it.contentDetails?.duration ?? '')),
      });
    }
  }
  return out;
}

export interface SearchResult {
  videoId: string;
  rawTitle: string;
  channel: string;
  thumbnail: string;
}

/** Music-category video search (costs 100 quota units per call). */
export async function searchVideos(q: string, key: string, f: Fetch = fetch): Promise<SearchResult[]> {
  const j = await dataApi('search', { part: 'snippet', type: 'video', videoCategoryId: '10', videoEmbeddable: 'true', maxResults: '15', q }, key, f);
  return (j.items ?? [])
    .filter((it: any) => it.id?.videoId)
    .map((it: any) => ({
      videoId: it.id.videoId,
      rawTitle: decodeEntities(it.snippet?.title ?? ''),
      channel: decodeEntities(it.snippet?.channelTitle ?? ''),
      thumbnail: it.snippet?.thumbnails?.medium?.url ?? `https://i.ytimg.com/vi/${it.id.videoId}/mqdefault.jpg`,
    }));
}

export interface PlaylistResult {
  playlistId: string;
  title: string;
  channel: string;
  thumbnail: string;
}

/** Playlist search (costs 100 quota units per call, like a video search). */
export async function searchPlaylists(q: string, key: string, f: Fetch = fetch): Promise<PlaylistResult[]> {
  const j = await dataApi('search', { part: 'snippet', type: 'playlist', maxResults: '8', q }, key, f);
  return (j.items ?? [])
    .filter((it: any) => it.id?.playlistId)
    .map((it: any) => ({
      playlistId: it.id.playlistId,
      title: decodeEntities(it.snippet?.title ?? ''),
      channel: decodeEntities(it.snippet?.channelTitle ?? ''),
      thumbnail: it.snippet?.thumbnails?.medium?.url ?? '',
    }));
}

/** Queries that are probably about a playlist, album or tape: playlists are searched for these at once. */
export const wantsPlaylists = (q: string) => /\b(playlists?|albums?|mixtapes?|tapes?|mix|ep|lp|compilation|full album|discography)\b/i.test(q);

/** All video ids in a public or unlisted playlist (1 quota unit per 50). */
export async function playlistVideoIds(playlistId: string, key: string, f: Fetch = fetch, max = 500): Promise<{ title: string; ids: string[] }> {
  const ids: string[] = [];
  let page = '';
  let title = '';
  try {
    const meta = await dataApi('playlists', { part: 'snippet', id: playlistId }, key, f);
    title = meta.items?.[0]?.snippet?.title ?? '';
  } catch (e) {
    if (e instanceof YouTubeError && (e.kind === 'no-key' || e.kind === 'bad-key' || e.kind === 'quota')) throw e;
  }
  do {
    const j = await dataApi('playlistItems', { part: 'contentDetails', playlistId, maxResults: '50', ...(page ? { pageToken: page } : {}) }, key, f);
    for (const it of j.items ?? []) if (it.contentDetails?.videoId) ids.push(it.contentDetails.videoId);
    page = j.nextPageToken ?? '';
  } while (page && ids.length < max);
  return { title, ids };
}

function decodeEntities(s: string): string {
  return s.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}
