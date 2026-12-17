/**
 * Library filters and search: combine tags, liked, artist, album and decade,
 * matching all of them or any of them. Pure, so it is tested on its own.
 */
import { normalize } from './world';

export type LibraryFilter =
  | { kind: 'tag'; id: string; label: string }
  | { kind: 'liked'; label: string }
  | { kind: 'artist'; name: string; label: string }
  | { kind: 'album'; ref: string; label: string }
  | { kind: 'decade'; decade: number; label: string };

export type MatchMode = 'all' | 'any';

export interface SongFacts {
  id: string;
  title: string;
  artist: string;
  /** "artist — album", when the album is known */
  album?: string;
  albumTitle?: string;
  year?: number;
  liked: boolean;
  /** every tag the song carries (own and inherited) */
  tagIds: Set<string>;
  tagNames: string[];
}

export const filterKey = (f: LibraryFilter) =>
  f.kind === 'tag' ? `tag:${f.id}` : f.kind === 'artist' ? `artist:${f.name}` : f.kind === 'album' ? `album:${f.ref}` : f.kind === 'decade' ? `decade:${f.decade}` : 'liked';

export function matchesFilter(s: SongFacts, f: LibraryFilter): boolean {
  switch (f.kind) {
    case 'tag':
      return s.tagIds.has(f.id);
    case 'liked':
      return s.liked;
    case 'artist':
      return s.artist === f.name;
    case 'album':
      return s.album === f.ref;
    case 'decade':
      return !!s.year && Math.floor(s.year / 10) * 10 === f.decade;
  }
}

/** Songs passing the filters (all, or any) and the search words (every word somewhere in title, artist, album or tags). */
export function filterSongs(songs: SongFacts[], filters: LibraryFilter[], mode: MatchMode, query = ''): SongFacts[] {
  const words = normalize(query).split(' ').filter(Boolean);
  return songs.filter((s) => {
    if (filters.length && !(mode === 'all' ? filters.every((f) => matchesFilter(s, f)) : filters.some((f) => matchesFilter(s, f)))) return false;
    if (!words.length) return true;
    const hay = normalize([s.title, s.artist, s.albumTitle ?? '', ...s.tagNames].join(' '));
    return words.every((w) => hay.includes(w));
  });
}

/** Group songs (e.g. into albums or artists), biggest groups first, then by name. */
export function groupBy<T>(items: T[], key: (x: T) => string | undefined): { key: string; items: T[] }[] {
  const m = new Map<string, T[]>();
  for (const x of items) {
    const k = key(x);
    if (!k) continue;
    m.set(k, [...(m.get(k) ?? []), x]);
  }
  return [...m.entries()].map(([k, v]) => ({ key: k, items: v })).sort((a, b) => b.items.length - a.items.length || a.key.localeCompare(b.key));
}

/** Decades present, newest first. */
export function decades(songs: SongFacts[]): number[] {
  return [...new Set(songs.filter((s) => s.year).map((s) => Math.floor(s.year! / 10) * 10))].sort((a, b) => b - a);
}
