import { describe, expect, it } from 'vitest';
import { makeBackup, readBackup, restoreBackup } from './backup';

function mem(init: Record<string, unknown> = {}) {
  const m = new Map(Object.entries(init).map(([k, v]) => [k, JSON.stringify(v)]));
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

describe('backup', () => {
  const device = () =>
    mem({
      'sonic-landscape:library:v1': { entries: [{ trackId: 'a' }, { trackId: 'b' }] },
      'sonic-landscape:tags:v1': { tags: [{ id: 't', name: 'Night' }], collections: [], assignments: [] },
      'sonic-landscape:settings:v1': { youtubeApiKey: 'SECRET-1', upNextMix: 'discover' },
      'sonic-landscape:song-info:v1': { a: { text: 'cache' } },
    });

  it('never writes your keys into the file, and leaves caches out', () => {
    const file = makeBackup(device(), new Date('2026-12-17T00:00:00Z'));
    const text = JSON.stringify(file);
    expect(text).not.toContain('SECRET-1');
    expect(text).not.toContain('song-info');
    expect(file.data['sonic-landscape:settings:v1']).toEqual({ upNextMix: 'discover' });
  });

  it('reads a backup, says what it holds, and refuses anything else', () => {
    const file = makeBackup(device());
    const r = readBackup(JSON.stringify(file));
    expect(r.ok && r.summary).toBe('2 songs, 0 playlists, 0 likes, 1 tags, 0 collections');
    expect(readBackup('not json').ok).toBe(false);
    expect(readBackup('{"app":"other"}').ok).toBe(false);
    expect(readBackup(JSON.stringify({ ...file, version: 9 })).ok).toBe(false);
  });

  it('restores onto another device and keeps that device’s keys', () => {
    const file = makeBackup(device());
    const other = mem({ 'sonic-landscape:settings:v1': { youtubeApiKey: 'OTHER-KEY' }, 'sonic-landscape:likes:v1': ['zzz'] });
    restoreBackup(file, other);
    expect(JSON.parse(other.getItem('sonic-landscape:library:v1')!).entries).toHaveLength(2);
    expect(JSON.parse(other.getItem('sonic-landscape:settings:v1')!)).toEqual({ upNextMix: 'discover', youtubeApiKey: 'OTHER-KEY' });
    expect(other.getItem('sonic-landscape:likes:v1')).toBeNull(); // the backup had none
  });
});
