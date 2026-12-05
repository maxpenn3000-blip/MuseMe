/**
 * Personal library persistence (localStorage). Stores references only:
 * track id, provider reference, frozen coordinates, timestamp. No audio.
 */
import type { LibraryEntry, TrackId } from '../data/types';

const KEY = 'sonic-landscape:library:v1';

export interface LibrarySnapshot {
  entries: LibraryEntry[];
  /** False on first launch, so the demo library can be seeded once. */
  initialized: boolean;
}

function storage(): Storage | null {
  try {
    const s = window.localStorage;
    s.getItem(KEY);
    return s;
  } catch {
    return null;
  }
}

export function loadLibrary(): LibrarySnapshot {
  const s = storage();
  if (!s) return { entries: [], initialized: false };
  const raw = s.getItem(KEY);
  if (!raw) return { entries: [], initialized: false };
  try {
    const parsed = JSON.parse(raw) as { entries: LibraryEntry[] };
    // de-duplicate defensively
    const seen = new Set<TrackId>();
    const entries = parsed.entries.filter((e) => e && typeof e.trackId === 'string' && !seen.has(e.trackId) && seen.add(e.trackId));
    return { entries, initialized: true };
  } catch {
    return { entries: [], initialized: false };
  }
}

export function saveLibrary(entries: LibraryEntry[]): void {
  storage()?.setItem(KEY, JSON.stringify({ entries, version: 1 }));
}

const SETTINGS_KEY = 'sonic-landscape:settings:v1';

export function loadSettings<T extends object>(defaults: T): T {
  try {
    const raw = storage()?.getItem(SETTINGS_KEY);
    return raw ? { ...defaults, ...JSON.parse(raw) } : defaults;
  } catch {
    return defaults;
  }
}

export function saveSettings(settings: object): void {
  storage()?.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

// ── Playlists & likes (same storage, separate keys; references only) ─────

const PLAYLISTS_KEY = 'sonic-landscape:playlists:v1';
const LIKES_KEY = 'sonic-landscape:likes:v1';

/** Minimal storage surface so persistence can be tested without a browser. */
export type KV = Pick<Storage, 'getItem' | 'setItem'>;

function kv(s?: KV | null): KV | null {
  return s === undefined ? (typeof window === 'undefined' ? null : storage()) : s;
}

export function loadPlaylistsRaw(s?: KV | null): unknown {
  try {
    const raw = kv(s)?.getItem(PLAYLISTS_KEY);
    return raw ? JSON.parse(raw).playlists : [];
  } catch {
    return [];
  }
}

export function savePlaylists(playlists: unknown[], s?: KV | null): void {
  kv(s)?.setItem(PLAYLISTS_KEY, JSON.stringify({ playlists, version: 1 }));
}

export function loadLikes(s?: KV | null): string[] {
  try {
    const raw = kv(s)?.getItem(LIKES_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function saveLikes(ids: string[], s?: KV | null): void {
  kv(s)?.setItem(LIKES_KEY, JSON.stringify(ids));
}
