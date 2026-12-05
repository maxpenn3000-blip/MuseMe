import { describe, expect, it } from 'vitest';
import { loadLikes, loadPlaylistsRaw, saveLikes, savePlaylists, type KV } from '../services/libraryRepo';
import { addTracks, cleanName, createPlaylist, moveTrack, removeAt, renamePlaylist, sanitizePlaylists } from './playlists';
import { cycleRepeat, makeQueue, nextIndex, prevIndex, setShuffle, upNext } from './queue';

const memory = (): KV & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
};

describe('playlists', () => {
  it('creates with a cleaned custom name and de-duplicated tracks', () => {
    const p = createPlaylist('  Late   drive  ', ['a', 'b', 'a']);
    expect(p.name).toBe('Late drive');
    expect(p.trackIds).toEqual(['a', 'b']);
    expect(createPlaylist('   ').name).toBe('Untitled playlist');
    expect(cleanName('x'.repeat(200)).length).toBe(80);
  });

  it('adds multiple songs and skips duplicates by default', () => {
    const p = createPlaylist('P', ['a']);
    const r = addTracks(p, ['b', 'a', 'c', 'b']);
    expect(r.playlist.trackIds).toEqual(['a', 'b', 'c']);
    expect(r.added).toEqual(['b', 'c']);
    expect(r.duplicates).toEqual(['a']);
  });

  it('adds duplicates only when explicitly allowed', () => {
    const p = createPlaylist('P', ['a']);
    const r = addTracks(p, ['a'], { allowDuplicates: true });
    expect(r.playlist.trackIds).toEqual(['a', 'a']);
    expect(addTracks(p, ['a']).playlist).toBe(p); // unchanged
  });

  it('removes by position and reorders', () => {
    let p = createPlaylist('P', ['a', 'b', 'c', 'd']);
    p = moveTrack(p, 0, 2);
    expect(p.trackIds).toEqual(['b', 'c', 'a', 'd']);
    p = moveTrack(p, 3, -5); // clamps
    expect(p.trackIds).toEqual(['d', 'b', 'c', 'a']);
    p = removeAt(p, 1);
    expect(p.trackIds).toEqual(['d', 'c', 'a']);
    expect(removeAt(p, 9)).toBe(p);
  });

  it('removes the right entry when a track appears twice', () => {
    const p = addTracks(createPlaylist('P', ['a', 'b']), ['a'], { allowDuplicates: true }).playlist;
    expect(removeAt(p, 2).trackIds).toEqual(['a', 'b']);
    expect(removeAt(p, 0).trackIds).toEqual(['b', 'a']);
  });

  it('renames, ignoring blank names', () => {
    const p = createPlaylist('Old');
    expect(renamePlaylist(p, 'New').name).toBe('New');
    expect(renamePlaylist(p, '   ')).toBe(p);
  });

  it('persists playlists, order and likes through storage and restores them', () => {
    const kv = memory();
    const a = moveTrack(createPlaylist('Mix', ['x', 'y', 'z']), 2, 0);
    const b = createPlaylist('Other', ['y']);
    savePlaylists([a, b], kv);
    saveLikes(['y', 'z'], kv);
    const restored = sanitizePlaylists(loadPlaylistsRaw(kv), () => true);
    expect(restored.map((p) => p.name)).toEqual(['Mix', 'Other']);
    expect(restored[0].trackIds).toEqual(['z', 'x', 'y']);
    expect(loadLikes(kv)).toEqual(['y', 'z']);
  });

  it('drops unknown tracks and malformed records from storage', () => {
    const kv = memory();
    kv.setItem('sonic-landscape:playlists:v1', JSON.stringify({ playlists: [{ id: 'p1', name: 'ok', trackIds: ['known', 'gone', 3] }, { nope: true }, 'junk'] }));
    const r = sanitizePlaylists(loadPlaylistsRaw(kv), (id) => id === 'known');
    expect(r).toHaveLength(1);
    expect(r[0].trackIds).toEqual(['known']);
    kv.setItem('sonic-landscape:playlists:v1', '{broken');
    expect(sanitizePlaylists(loadPlaylistsRaw(kv), () => true)).toEqual([]);
  });
});

describe('playback queue', () => {
  const ids = ['a', 'b', 'c', 'd'];

  it('advances in order and stops at the end with repeat off', () => {
    const q = makeQueue(ids, 0);
    expect(nextIndex(q, false)).toBe(1);
    expect(nextIndex({ ...q, index: 3 }, true)).toBeNull();
    expect(prevIndex(q)).toBeNull();
    expect(prevIndex({ ...q, index: 2 })).toBe(1);
  });

  it('wraps with repeat all and replays with repeat one (auto only)', () => {
    const all = makeQueue(ids, 3, false, 'all');
    expect(nextIndex(all, true)).toBe(0);
    expect(prevIndex({ ...all, index: 0 })).toBe(3);
    const one = makeQueue(ids, 1, false, 'one');
    expect(nextIndex(one, true)).toBe(1); // track ended → replay
    expect(nextIndex(one, false)).toBe(2); // user pressed next → skip
  });

  it('cycles repeat modes', () => {
    expect(cycleRepeat('off')).toBe('all');
    expect(cycleRepeat('all')).toBe('one');
    expect(cycleRepeat('one')).toBe('off');
  });

  it('shuffles every track once, keeps the current track playing, and restores order', () => {
    const q = makeQueue(ids, 2);
    const s = setShuffle(q, true, 42);
    expect(s.order[s.index]).toBe('c');
    expect([...s.order].sort()).toEqual([...ids].sort());
    const back = setShuffle({ ...s, index: s.order.indexOf('a') }, false);
    expect(back.order).toEqual(ids);
    expect(back.order[back.index]).toBe('a');
  });

  it('keeps duplicate entries when shuffling', () => {
    const s = setShuffle(makeQueue(['a', 'b', 'a'], 0), true, 7);
    expect([...s.order].sort()).toEqual(['a', 'a', 'b']);
  });

  it('lists up-next tracks in play order', () => {
    expect(upNext(makeQueue(ids, 1), 5)).toEqual(['c', 'd']);
    expect(upNext(makeQueue(ids, 3, false, 'all'), 2)).toEqual(['a', 'b']);
  });
});
