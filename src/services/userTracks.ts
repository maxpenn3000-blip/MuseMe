/**
 * Songs the user brought in from YouTube, persisted on this device.
 *
 * Stored per song: the YouTube video id and metadata (refreshed or deleted
 * after 30 days, as YouTube's policies require), the parsed artist/title, and
 * the analysis (from AcousticBrainz, or an honest "unanalysed" record).
 * No audio is ever stored.
 */
import type { Album, Artist, AudioAnalysis, Catalog, Track } from '../data/types';
import { hashString } from '../data/rng';
import { normalize } from '../engine/world';
import type { YouTubeVideo } from './youtube';
import type { KV } from './libraryRepo';
import { calibrate, type Population } from '../engine/calibration';

export const USER_TRACKS_KEY = 'sonic-landscape:youtube-tracks:v1';

export interface UserTrackRecord {
  /** Track id in the catalog: "yt:<videoId>". */
  id: string;
  video: YouTubeVideo;
  artist: string;
  title: string;
  analysis: AudioAnalysis;
  /** Sonic Listener's measurement, kept even when another source is used for colour. */
  measured?: AudioAnalysis;
  addedAt: number;
  /** Tempo / key from public sources and what they agree on (services/songFacts.ts). */
  facts?: import('./songFacts').SongFacts;
  /** A chapter of a longer video, played as its own song. */
  clip?: { start: number; end: number; parentId: string };
  /** 'pending' while the analysis is being looked up. */
  status: 'pending' | 'ready';
}

export const trackIdForVideo = (videoId: string) => `yt:${videoId}`;
export const trackIdForChapter = (videoId: string, start: number) => `yt:${videoId}~${Math.round(start)}`;

function storage(s?: KV): KV | null {
  if (s) return s;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadUserTracks(s?: KV): UserTrackRecord[] {
  const raw = storage(s)?.getItem(USER_TRACKS_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    const list: unknown[] = Array.isArray(parsed?.tracks) ? parsed.tracks : [];
    const seen = new Set<string>();
    return list.filter((r: any): r is UserTrackRecord => {
      const ok = r && typeof r.id === 'string' && r.video && typeof r.video.videoId === 'string' && r.analysis && !seen.has(r.id);
      if (ok) seen.add(r.id);
      return !!ok;
    }).map((r) => ({ ...r, status: r.status === 'pending' ? 'pending' : 'ready' }));
  } catch {
    return [];
  }
}

export function saveUserTracks(tracks: UserTrackRecord[], s?: KV): void {
  storage(s)?.setItem(USER_TRACKS_KEY, JSON.stringify({ version: 1, tracks }));
}

/** Records whose YouTube metadata is older than `maxAgeMs` (must be refreshed or deleted). */
export function staleRecords(tracks: UserTrackRecord[], maxAgeMs: number, now = Date.now()): UserTrackRecord[] {
  return tracks.filter((t) => now - t.video.fetchedAt > maxAgeMs);
}

/** Add user tracks to a catalog (mutates and returns it). Order is preserved, so coordinates stay stable. */
export function mergeUserTracks(catalog: Catalog, records: UserTrackRecord[], population: Population | null = null): Catalog {
  for (const r of records) {
    if (catalog.tracks.has(r.id)) continue;
    const artistId = 'yta:' + (normalize(r.artist) || 'unknown');
    if (!catalog.artists.has(artistId)) {
      const artist: Artist = { id: artistId, name: r.artist || 'Unknown artist', simulated: false };
      catalog.artists.set(artistId, artist);
    }
    const albumId = 'ytalb:' + r.video.videoId + (r.clip ? ':parts' : '');
    const album: Album = { id: albumId, title: r.clip ? r.video.rawTitle : 'YouTube', artistId, year: new Date(r.addedAt).getFullYear(), simulated: false };
    catalog.albums.set(albumId, album);
    const track: Track = {
      id: r.id,
      title: r.title,
      artistIds: [artistId],
      albumId,
      durationSec: r.clip ? r.clip.end - r.clip.start : r.video.durationSec ?? 0,
      releaseDate: '',
      version: { type: 'original' },
      genres: [],
      popularity: 0.5,
      // Generated art in the landscape: small YouTube thumbnails may not start playback
      artwork: { kind: 'generated', seed: hashString(r.id) },
      providers: [
        {
          provider: 'youtube',
          externalId: r.video.videoId,
          playback: 'full',
          simulatedPlayback: false,
          url: `https://www.youtube.com/watch?v=${r.video.videoId}` + (r.clip ? `&t=${Math.round(r.clip.start)}s` : ''),
          ...(r.clip ? { startSec: r.clip.start, endSec: r.clip.end } : {}),
        },
      ],
      simulated: false,
    };
    catalog.tracks.set(r.id, track);
    catalog.analyses.set(r.id, calibrate(r.analysis, population));
    catalog.order.push(r.id);
  }
  return catalog;
}

export const isYouTubeTrack = (t: Track | undefined) => !!t?.providers.some((p) => p.provider === 'youtube');
export const clipOf = (t: Track | undefined): { start: number; end?: number } | null => {
  const p = t?.providers.find((x) => x.provider === 'youtube');
  return p && p.startSec !== undefined ? { start: p.startSec, end: p.endSec } : null;
};
export const videoIdOf = (t: Track | undefined) => t?.providers.find((p) => p.provider === 'youtube')?.externalId ?? null;
