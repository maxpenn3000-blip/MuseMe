/**
 * Universal tags and collections.
 *
 * A tag (genre, mood, activity, era or your own) can be put on songs,
 * artists, albums, playlists and collections, many-to-many. Tags are only
 * labels: deleting or merging one never deletes music. A song also carries
 * the tags of its artist and album ("inherited"), which filters use.
 *
 * Suggestions (genres from the music profile, moods from the sound) are
 * shown separately and only become tags when you accept them. Automatic
 * updates never change your tags. A suggestion you dismiss stays dismissed.
 */
export type TagCategory = 'genre' | 'mood' | 'activity' | 'era' | 'custom';
export type ItemKind = 'song' | 'artist' | 'album' | 'playlist' | 'collection';

export const TAG_CATEGORIES: { id: TagCategory; label: string }[] = [
  { id: 'genre', label: 'Genre' },
  { id: 'mood', label: 'Mood' },
  { id: 'activity', label: 'Activity' },
  { id: 'era', label: 'Era' },
  { id: 'custom', label: 'Other' },
];

export interface Tag {
  id: string;
  name: string;
  category: TagCategory;
  createdAt: number;
}

export interface ItemRef {
  kind: ItemKind;
  /** track id, artist name, "artist — album", playlist id, collection id */
  ref: string;
}

export interface Assignment extends ItemRef {
  tagId: string;
  at: number;
}

export interface Collection {
  id: string;
  name: string;
  items: ItemRef[];
  createdAt: number;
}

export interface TagState {
  tags: Tag[];
  assignments: Assignment[];
  collections: Collection[];
  /** suggestion keys ("song:<id>:<tag name>") you said no to */
  dismissed: string[];
}

export const emptyTags = (): TagState => ({ tags: [], assignments: [], collections: [], dismissed: [] });

export const tagKey = (name: string) => name.toLowerCase().replace(/[\s_-]+/g, ' ').trim();
const tidy = (name: string) => name.replace(/\s+/g, ' ').trim().slice(0, 40);
const same = (a: ItemRef, b: ItemRef) => a.kind === b.kind && a.ref === b.ref;
let n = 0;
const newId = (p: string) => `${p}${Date.now().toString(36)}${(n++).toString(36)}`;

export function findTag(s: TagState, name: string): Tag | undefined {
  const k = tagKey(name);
  return s.tags.find((t) => tagKey(t.name) === k);
}

/** Create a tag, or return the one with that name already (names are unique, case aside). */
export function ensureTag(s: TagState, name: string, category: TagCategory = 'custom'): [TagState, Tag | null] {
  const clean = tidy(name);
  if (!clean) return [s, null];
  const have = findTag(s, clean);
  if (have) return [s, have];
  const tag: Tag = { id: newId('t'), name: clean, category, createdAt: Date.now() };
  return [{ ...s, tags: [...s.tags, tag] }, tag];
}

/** Put a tag on items (duplicates ignored). */
export function assign(s: TagState, tagId: string, items: ItemRef[]): TagState {
  const add = items.filter((it, i) => !s.assignments.some((a) => a.tagId === tagId && same(a, it)) && items.findIndex((x) => same(x, it)) === i);
  if (!add.length) return s;
  return { ...s, assignments: [...s.assignments, ...add.map((it) => ({ tagId, kind: it.kind, ref: it.ref, at: Date.now() }))] };
}

export function unassign(s: TagState, tagId: string, items: ItemRef[]): TagState {
  return { ...s, assignments: s.assignments.filter((a) => !(a.tagId === tagId && items.some((it) => same(a, it)))) };
}

/** Rename; if another tag already has the new name, the two are merged. */
export function renameTag(s: TagState, tagId: string, name: string): TagState {
  const clean = tidy(name);
  const other = findTag(s, clean);
  if (!clean) return s;
  if (other && other.id !== tagId) return mergeTags(s, tagId, other.id);
  return { ...s, tags: s.tags.map((t) => (t.id === tagId ? { ...t, name: clean } : t)) };
}

export function setCategory(s: TagState, tagId: string, category: TagCategory): TagState {
  return { ...s, tags: s.tags.map((t) => (t.id === tagId ? { ...t, category } : t)) };
}

/** Move every use of `from` onto `into`, then remove `from`. */
export function mergeTags(s: TagState, from: string, into: string): TagState {
  if (from === into || !s.tags.some((t) => t.id === into)) return s;
  let out: TagState = { ...s, tags: s.tags.filter((t) => t.id !== from), assignments: s.assignments.filter((a) => a.tagId !== from) };
  out = assign(out, into, s.assignments.filter((a) => a.tagId === from));
  return out;
}

/** Remove a tag and its uses. Music, playlists and collections are untouched. */
export function deleteTag(s: TagState, tagId: string): TagState {
  return { ...s, tags: s.tags.filter((t) => t.id !== tagId), assignments: s.assignments.filter((a) => a.tagId !== tagId) };
}

export function tagsOn(s: TagState, item: ItemRef): Tag[] {
  const ids = new Set(s.assignments.filter((a) => same(a, item)).map((a) => a.tagId));
  return s.tags.filter((t) => ids.has(t.id));
}

export function itemsWith(s: TagState, tagId: string): ItemRef[] {
  return s.assignments.filter((a) => a.tagId === tagId).map(({ kind, ref }) => ({ kind, ref }));
}

export const albumRef = (artist: string, album: string) => `${artist} — ${album}`;

/**
 * Every tag a song carries: its own, its artist's, its album's, and those of
 * playlists and collections it is in. `own` marks the ones put on the song itself.
 */
export function songTags(
  s: TagState,
  song: { id: string; artist: string; album?: string; playlists?: string[]; collections?: string[] },
): { tag: Tag; own: boolean }[] {
  const refs: ItemRef[] = [
    { kind: 'song', ref: song.id },
    { kind: 'artist', ref: song.artist },
    ...(song.album ? [{ kind: 'album' as const, ref: albumRef(song.artist, song.album) }] : []),
    ...(song.playlists ?? []).map((ref) => ({ kind: 'playlist' as const, ref })),
    ...(song.collections ?? []).map((ref) => ({ kind: 'collection' as const, ref })),
  ];
  const own = new Set(s.assignments.filter((a) => a.kind === 'song' && a.ref === song.id).map((a) => a.tagId));
  const ids = new Set(s.assignments.filter((a) => refs.some((r) => same(a, r))).map((a) => a.tagId));
  return s.tags.filter((t) => ids.has(t.id)).map((tag) => ({ tag, own: own.has(tag.id) }));
}

/* ───────────── suggestions ───────────── */

export interface Suggestion {
  name: string;
  category: TagCategory;
  /** where it comes from, in words ("MusicBrainz genres", "how it sounds") */
  from: string;
}

/** Suggestions not yet on the item and not dismissed. */
export function openSuggestions(s: TagState, item: ItemRef, candidates: Suggestion[]): Suggestion[] {
  const have = new Set(tagsOn(s, item).map((t) => tagKey(t.name)));
  const seen = new Set<string>();
  return candidates.filter((c) => {
    const k = tagKey(c.name);
    if (have.has(k) || seen.has(k) || s.dismissed.includes(dismissKey(item, c.name))) return false;
    seen.add(k);
    return true;
  });
}

export const dismissKey = (item: ItemRef, name: string) => `${item.kind}:${item.ref}:${tagKey(name)}`;

export function dismiss(s: TagState, item: ItemRef, name: string): TagState {
  const k = dismissKey(item, name);
  return s.dismissed.includes(k) ? s : { ...s, dismissed: [...s.dismissed, k].slice(-2000) };
}

/* ───────────── collections ───────────── */

export function createCollection(s: TagState, name: string, items: ItemRef[] = []): [TagState, Collection | null] {
  const clean = tidy(name);
  if (!clean) return [s, null];
  const c: Collection = { id: newId('c'), name: clean, items: [], createdAt: Date.now() };
  const out = { ...s, collections: [...s.collections, c] };
  return [addToCollection(out, c.id, items), c];
}

export function addToCollection(s: TagState, id: string, items: ItemRef[]): TagState {
  return {
    ...s,
    collections: s.collections.map((c) => (c.id === id ? { ...c, items: [...c.items, ...items.filter((it) => !c.items.some((x) => same(x, it)) && !(it.kind === 'collection' && it.ref === id))] } : c)),
  };
}

export function removeFromCollection(s: TagState, id: string, items: ItemRef[]): TagState {
  return { ...s, collections: s.collections.map((c) => (c.id === id ? { ...c, items: c.items.filter((x) => !items.some((it) => same(x, it))) } : c)) };
}

export function renameCollection(s: TagState, id: string, name: string): TagState {
  const clean = tidy(name);
  return clean ? { ...s, collections: s.collections.map((c) => (c.id === id ? { ...c, name: clean } : c)) } : s;
}

/** Remove a collection (its music stays) and its tags' uses on it. */
export function deleteCollection(s: TagState, id: string): TagState {
  return {
    ...s,
    collections: s.collections.filter((c) => c.id !== id).map((c) => ({ ...c, items: c.items.filter((x) => !(x.kind === 'collection' && x.ref === id)) })),
    assignments: s.assignments.filter((a) => !(a.kind === 'collection' && a.ref === id)),
  };
}

/* ───────────── storage ───────────── */

/** Repair whatever was stored: drop malformed entries and uses of tags that no longer exist. */
export function sanitizeTags(raw: unknown): TagState {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<TagState>;
  const cats = new Set(TAG_CATEGORIES.map((c) => c.id));
  const kinds = new Set<ItemKind>(['song', 'artist', 'album', 'playlist', 'collection']);
  const tags: Tag[] = [];
  for (const t of Array.isArray(r.tags) ? r.tags : [])
    if (t && typeof t.id === 'string' && typeof t.name === 'string' && t.name.trim() && !tags.some((x) => x.id === t.id || tagKey(x.name) === tagKey(t.name)))
      tags.push({ id: t.id, name: tidy(t.name), category: cats.has(t.category) ? t.category : 'custom', createdAt: Number(t.createdAt) || 0 });
  const ids = new Set(tags.map((t) => t.id));
  const assignments = (Array.isArray(r.assignments) ? r.assignments : []).filter(
    (a) => a && ids.has(a.tagId) && kinds.has(a.kind) && typeof a.ref === 'string',
  );
  const collections = (Array.isArray(r.collections) ? r.collections : [])
    .filter((c) => c && typeof c.id === 'string' && typeof c.name === 'string')
    .map((c) => ({ id: c.id, name: c.name, createdAt: Number(c.createdAt) || 0, items: (Array.isArray(c.items) ? c.items : []).filter((it) => it && kinds.has(it.kind) && typeof it.ref === 'string') }));
  const dismissed = (Array.isArray(r.dismissed) ? r.dismissed : []).filter((x): x is string => typeof x === 'string');
  return { tags, assignments, collections, dismissed };
}
