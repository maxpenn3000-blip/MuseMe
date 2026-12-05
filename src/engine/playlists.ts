/**
 * Playlists: ordered collections of REFERENCES to tracks (track ids).
 * Pure functions over immutable data so the store, persistence and tests
 * share one implementation. A track may appear twice only when the caller
 * explicitly allows duplicates.
 */
import type { TrackId } from '../data/types';

export interface Playlist {
  id: string;
  name: string;
  trackIds: TrackId[];
  createdAt: number;
  updatedAt: number;
}

export const MAX_NAME = 80;

export function cleanName(name: string): string {
  return name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
}

let counter = 0;
export function newPlaylistId(now = Date.now()): string {
  return `pl-${now.toString(36)}-${(counter++).toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
}

export function createPlaylist(name: string, trackIds: TrackId[] = [], now = Date.now()): Playlist {
  const n = cleanName(name) || 'Untitled playlist';
  return { id: newPlaylistId(now), name: n, trackIds: dedupe(trackIds), createdAt: now, updatedAt: now };
}

function dedupe(ids: TrackId[]): TrackId[] {
  return [...new Set(ids)];
}

export interface AddResult {
  playlist: Playlist;
  added: TrackId[];
  /** Ids that were already in the playlist (skipped unless duplicates allowed). */
  duplicates: TrackId[];
}

/** Append tracks. Duplicates are skipped unless `allowDuplicates` is set. */
export function addTracks(p: Playlist, ids: TrackId[], opts: { allowDuplicates?: boolean; now?: number } = {}): AddResult {
  const existing = new Set(p.trackIds);
  const added: TrackId[] = [];
  const duplicates: TrackId[] = [];
  const seenInBatch = new Set<TrackId>();
  for (const id of ids) {
    if (seenInBatch.has(id) && !opts.allowDuplicates) continue;
    seenInBatch.add(id);
    if (existing.has(id)) {
      duplicates.push(id);
      if (!opts.allowDuplicates) continue;
    }
    added.push(id);
  }
  if (!added.length) return { playlist: p, added, duplicates };
  return {
    playlist: { ...p, trackIds: [...p.trackIds, ...added], updatedAt: opts.now ?? Date.now() },
    added,
    duplicates,
  };
}

/** Remove the entry at a position (positions matter when duplicates exist). */
export function removeAt(p: Playlist, index: number, now = Date.now()): Playlist {
  if (index < 0 || index >= p.trackIds.length) return p;
  const trackIds = p.trackIds.slice();
  trackIds.splice(index, 1);
  return { ...p, trackIds, updatedAt: now };
}

/** Move an entry from one position to another. */
export function moveTrack(p: Playlist, from: number, to: number, now = Date.now()): Playlist {
  const n = p.trackIds.length;
  if (from < 0 || from >= n) return p;
  const target = Math.max(0, Math.min(n - 1, to));
  if (target === from) return p;
  const trackIds = p.trackIds.slice();
  const [id] = trackIds.splice(from, 1);
  trackIds.splice(target, 0, id);
  return { ...p, trackIds, updatedAt: now };
}

export function renamePlaylist(p: Playlist, name: string, now = Date.now()): Playlist {
  const n = cleanName(name);
  if (!n || n === p.name) return p;
  return { ...p, name: n, updatedAt: now };
}

/** Validate untrusted (persisted) data. Unknown track ids are dropped. */
export function sanitizePlaylists(raw: unknown, isKnown: (id: TrackId) => boolean): Playlist[] {
  if (!Array.isArray(raw)) return [];
  const out: Playlist[] = [];
  const ids = new Set<string>();
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    if (typeof o.id !== 'string' || ids.has(o.id) || typeof o.name !== 'string' || !Array.isArray(o.trackIds)) continue;
    ids.add(o.id);
    out.push({
      id: o.id,
      name: cleanName(o.name) || 'Untitled playlist',
      trackIds: o.trackIds.filter((t): t is string => typeof t === 'string' && isKnown(t)),
      createdAt: typeof o.createdAt === 'number' ? o.createdAt : 0,
      updatedAt: typeof o.updatedAt === 'number' ? o.updatedAt : 0,
    });
  }
  return out;
}
