import { describe, expect, it } from 'vitest';
import {
  addToCollection,
  assign,
  createCollection,
  deleteCollection,
  deleteTag,
  dismiss,
  emptyTags,
  ensureTag,
  itemsWith,
  mergeTags,
  openSuggestions,
  renameTag,
  sanitizeTags,
  songTags,
  tagsOn,
  unassign,
  type ItemRef,
} from './tags';

const song = (ref: string): ItemRef => ({ kind: 'song', ref });

describe('tags', () => {
  it('creates unique tags (case and spacing aside) and puts them on many items at once', () => {
    let s = emptyTags();
    let t;
    [s, t] = ensureTag(s, 'Late  night', 'activity');
    const [s2, again] = ensureTag(s, 'late night');
    expect(again!.id).toBe(t!.id);
    expect(s2.tags).toHaveLength(1);
    expect(t!.name).toBe('Late night');
    s = assign(s, t!.id, [song('a'), song('b'), song('a')]);
    expect(itemsWith(s, t!.id)).toHaveLength(2);
    s = unassign(s, t!.id, [song('a')]);
    expect(tagsOn(s, song('a'))).toEqual([]);
    expect(tagsOn(s, song('b')).map((x) => x.name)).toEqual(['Late night']);
  });

  it('rename onto an existing name merges; merge and delete never touch the music', () => {
    let s = emptyTags();
    let a, b;
    [s, a] = ensureTag(s, 'chill');
    [s, b] = ensureTag(s, 'relaxed');
    s = assign(s, a!.id, [song('x'), song('y')]);
    s = assign(s, b!.id, [song('y'), song('z')]);
    s = renameTag(s, b!.id, 'Chill');
    expect(s.tags.map((t) => t.name)).toEqual(['chill']);
    expect(itemsWith(s, a!.id).map((i) => i.ref).sort()).toEqual(['x', 'y', 'z']);
    s = deleteTag(s, a!.id);
    expect(s.tags).toEqual([]);
    expect(s.assignments).toEqual([]);
    expect(mergeTags(s, 'nope', 'missing')).toBe(s);
  });

  it('a song carries its own tags and those of its artist, album, playlists and collections', () => {
    let s = emptyTags();
    let g, m, p;
    [s, g] = ensureTag(s, 'trip hop', 'genre');
    [s, m] = ensureTag(s, 'dreamy', 'mood');
    [s, p] = ensureTag(s, 'study', 'activity');
    s = assign(s, g!.id, [{ kind: 'artist', ref: 'Massive Attack' }]);
    s = assign(s, m!.id, [song('teardrop')]);
    s = assign(s, p!.id, [{ kind: 'playlist', ref: 'pl1' }]);
    const t = songTags(s, { id: 'teardrop', artist: 'Massive Attack', playlists: ['pl1'] });
    expect(t.map((x) => [x.tag.name, x.own])).toEqual([
      ['trip hop', false],
      ['dreamy', true],
      ['study', false],
    ]);
  });

  it('suggestions are only suggestions: hidden once accepted or dismissed', () => {
    let s = emptyTags();
    const item = song('k');
    const cands = [
      { name: 'Art rock', category: 'genre' as const, from: 'MusicBrainz' },
      { name: 'art rock', category: 'genre' as const, from: 'Wikidata' },
      { name: 'Melancholic', category: 'mood' as const, from: 'how it sounds' },
    ];
    expect(openSuggestions(s, item, cands).map((c) => c.name)).toEqual(['Art rock', 'Melancholic']);
    let t;
    [s, t] = ensureTag(s, 'art rock', 'genre');
    s = assign(s, t!.id, [item]);
    s = dismiss(s, item, 'Melancholic');
    expect(openSuggestions(s, item, cands)).toEqual([]);
    expect(openSuggestions(s, song('other'), cands)).toHaveLength(2);
  });

  it('collections hold any mix of items, never themselves, and deleting one keeps the music', () => {
    let s = emptyTags();
    let c;
    [s, c] = createCollection(s, 'Road trip', [song('a'), { kind: 'artist', ref: 'Tems' }]);
    s = addToCollection(s, c!.id, [song('a'), { kind: 'playlist', ref: 'pl1' }, { kind: 'collection', ref: c!.id }]);
    expect(s.collections[0].items.map((i) => i.kind)).toEqual(['song', 'artist', 'playlist']);
    let t;
    [s, t] = ensureTag(s, 'summer');
    s = assign(s, t!.id, [{ kind: 'collection', ref: c!.id }]);
    s = deleteCollection(s, c!.id);
    expect(s.collections).toEqual([]);
    expect(s.assignments).toEqual([]);
    expect(s.tags).toHaveLength(1);
  });

  it('repairs damaged storage', () => {
    const s = sanitizeTags({
      tags: [{ id: 't1', name: 'Jazz', category: 'genre' }, { id: 't2', name: 'jazz' }, { id: 't3', name: '' }, null, { id: 't4', name: 'x', category: 'bogus' }],
      assignments: [{ tagId: 't1', kind: 'song', ref: 'a' }, { tagId: 'gone', kind: 'song', ref: 'a' }, { tagId: 't1', kind: 'weird', ref: 'a' }],
      collections: [{ id: 'c', name: 'C', items: [{ kind: 'song', ref: 'a' }, 5] }],
      dismissed: ['x', 3],
    });
    expect(s.tags.map((t) => [t.id, t.category])).toEqual([
      ['t1', 'genre'],
      ['t4', 'custom'],
    ]);
    expect(s.assignments).toHaveLength(1);
    expect(s.collections[0].items).toHaveLength(1);
    expect(s.dismissed).toEqual(['x']);
    expect(sanitizeTags('garbage')).toEqual(emptyTags());
  });
});
