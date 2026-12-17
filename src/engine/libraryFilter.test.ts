import { describe, expect, it } from 'vitest';
import { decades, filterSongs, groupBy, type LibraryFilter, type SongFacts } from './libraryFilter';

const song = (id: string, o: Partial<SongFacts>): SongFacts => ({ id, title: id, artist: 'A', liked: false, tagIds: new Set(), tagNames: [], ...o });
const songs = [
  song('Teardrop', { artist: 'Massive Attack', album: 'Massive Attack — Mezzanine', albumTitle: 'Mezzanine', year: 1998, tagIds: new Set(['dreamy', 'night']), tagNames: ['dreamy', 'night'], liked: true }),
  song('Angel', { artist: 'Massive Attack', album: 'Massive Attack — Mezzanine', albumTitle: 'Mezzanine', year: 1998, tagIds: new Set(['night']), tagNames: ['night'] }),
  song('Karma Police', { artist: 'Radiohead', year: 1997, tagIds: new Set(['dreamy']), tagNames: ['dreamy'] }),
  song('Free Mind', { artist: 'Tems', year: 2020 }),
];
const tag = (id: string): LibraryFilter => ({ kind: 'tag', id, label: id });
const ids = (x: SongFacts[]) => x.map((s) => s.id);

describe('library filters', () => {
  it('match all narrows, match any widens', () => {
    expect(ids(filterSongs(songs, [tag('dreamy'), tag('night')], 'all'))).toEqual(['Teardrop']);
    expect(ids(filterSongs(songs, [tag('dreamy'), tag('night')], 'any'))).toEqual(['Teardrop', 'Angel', 'Karma Police']);
  });

  it('combines tags with liked, artist, album and decade', () => {
    expect(ids(filterSongs(songs, [tag('night'), { kind: 'liked', label: 'Liked' }], 'all'))).toEqual(['Teardrop']);
    expect(ids(filterSongs(songs, [{ kind: 'decade', decade: 1990, label: '1990s' }, { kind: 'artist', name: 'Radiohead', label: 'Radiohead' }], 'all'))).toEqual(['Karma Police']);
    expect(ids(filterSongs(songs, [{ kind: 'album', ref: 'Massive Attack — Mezzanine', label: 'Mezzanine' }], 'all'))).toEqual(['Teardrop', 'Angel']);
    expect(ids(filterSongs(songs, [{ kind: 'decade', decade: 2020, label: '2020s' }, { kind: 'liked', label: 'Liked' }], 'any'))).toEqual(['Teardrop', 'Free Mind']);
  });

  it('no filters: everything; search words can match title, artist, album or tag', () => {
    expect(filterSongs(songs, [], 'all')).toHaveLength(4);
    expect(ids(filterSongs(songs, [], 'all', 'mezz'))).toEqual(['Teardrop', 'Angel']);
    expect(ids(filterSongs(songs, [], 'all', 'massive night'))).toEqual(['Teardrop', 'Angel']);
    expect(ids(filterSongs(songs, [], 'all', 'dreamy radiohead'))).toEqual(['Karma Police']);
    expect(ids(filterSongs(songs, [tag('night')], 'all', 'angel'))).toEqual(['Angel']);
  });

  it('groups and lists decades', () => {
    expect(groupBy(songs, (s) => s.artist).map((g) => [g.key, g.items.length])).toEqual([
      ['Massive Attack', 2],
      ['Radiohead', 1],
      ['Tems', 1],
    ]);
    expect(decades(songs)).toEqual([2020, 1990]);
  });
});
