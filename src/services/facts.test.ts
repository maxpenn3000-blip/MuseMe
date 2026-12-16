import { describe, expect, it } from 'vitest';
import { analysisFromFacts, consensus, deezerReading, gatherFacts, getSongBpmReading, parseKeyName, type FactReading } from './songFacts';

describe('tempo / key agreement', () => {
  it('three sources at ~90 BPM agree, even when one reports double time', () => {
    const c = consensus([
      { source: 'deezer', bpm: 90.2 },
      { source: 'getsongbpm', bpm: 180 },
      { source: 'listener', bpm: 89.6, key: { tonic: 9, mode: 'minor' } },
    ]);
    expect(c.bpm?.agreed).toBe(true);
    expect(c.bpm?.sources.sort()).toEqual(['deezer', 'getsongbpm', 'listener']);
    expect(Math.abs(c.bpm!.value - 90)).toBeLessThan(1);
    expect(c.key?.agreed).toBe(false); // one key source only
  });

  it('the majority wins over an outlier', () => {
    const c = consensus([
      { source: 'deezer', bpm: 128 },
      { source: 'getsongbpm', bpm: 100 },
      { source: 'acousticbrainz', bpm: 100.5, key: { tonic: 2, mode: 'major' } },
    ]);
    expect(Math.round(c.bpm!.value)).toBe(100);
    expect(c.bpm!.sources).not.toContain('deezer');
  });

  it('reads key names as published', () => {
    expect(parseKeyName('Em')).toEqual({ tonic: 4, mode: 'minor' });
    expect(parseKeyName('C♯m')).toEqual({ tonic: 1, mode: 'minor' });
    expect(parseKeyName('Bb')).toEqual({ tonic: 10, mode: 'major' });
    expect(parseKeyName('F# minor')).toEqual({ tonic: 6, mode: 'minor' });
    expect(parseKeyName('A major')).toEqual({ tonic: 9, mode: 'major' });
    expect(parseKeyName('?')).toBeUndefined();
  });

  it('a song with agreed public facts gets a soft, low-confidence analysis', () => {
    const readings: FactReading[] = [
      { source: 'deezer', bpm: 140, gain: -11 },
      { source: 'getsongbpm', bpm: 140, key: { tonic: 7, mode: 'minor' }, danceability: 0.8, acousticness: 0.05 },
    ];
    const a = analysisFromFacts('yt:x', { readings, consensus: consensus(readings), checkedAt: 1 })!;
    expect(a.source).toBe('facts');
    expect(a.bpm).toBe(140);
    expect(a.mode).toBe('minor');
    expect(a.energy).toBeGreaterThan(0.6); // fast, loud, not acoustic
    expect(a.affect!.arousalConfidence).toBeLessThan(0.45);
    expect(analysisFromFacts('yt:y', { readings: [], consensus: {}, checkedAt: 1 })).toBeNull();
  });
});

describe('public sources', () => {
  it('Deezer: picks the matching song of the right length and reads its tempo', async () => {
    const get = async (url: string) =>
      url.includes('/search')
        ? { data: [{ id: 1, title: 'Ivy (Live)', title_short: 'Ivy', duration: 330, artist: { name: 'Frank Ocean' } }, { id: 2, title: 'Ivy', title_short: 'Ivy', duration: 249, artist: { name: 'Frank Ocean' } }, { id: 3, title: 'Ivy', duration: 249, artist: { name: 'Someone Else' } }] }
        : { id: 2, bpm: 116.46, gain: -10.4, link: 'https://www.deezer.com/track/2' };
    const r = await deezerReading('Ivy', 'Frank Ocean', 250, get);
    expect(r).toEqual({ source: 'deezer', bpm: 116.46, gain: -10.4, url: 'https://www.deezer.com/track/2' });
  });

  it('Deezer: no match, no reading', async () => {
    const r = await deezerReading('Ivy', 'Frank Ocean', 250, async () => ({ data: [] }));
    expect(r).toBeNull();
  });

  it('GetSongBPM: tempo, key and percentages', async () => {
    const f = (async (url: string) => {
      const u = new URL(url);
      if (u.pathname === '/search/') return new Response(JSON.stringify({ search: [{ id: 'abc', title: 'Ivy', artist: { name: 'Frank Ocean' } }] }));
      return new Response(JSON.stringify({ song: { id: 'abc', title: 'Ivy', tempo: '116', key_of: 'F#', danceability: 52, acousticness: 41, uri: 'https://getsongbpm.com/song/ivy/abc' } }));
    }) as unknown as typeof fetch;
    const r = await getSongBpmReading('Ivy', 'Frank Ocean', 'k', f);
    expect(r).toMatchObject({ source: 'getsongbpm', bpm: 116, key: { tonic: 6, mode: 'major' }, danceability: 0.52, acousticness: 0.41 });
  });

  it('gathers in parallel and skips catalogues for full-length tapes', async () => {
    let asked = 0;
    const get = async () => {
      asked++;
      return { data: [] };
    };
    await gatherFacts({ title: 'The Life Of Pierre 3', artist: 'X', durationSec: 38 * 60 }, { get });
    expect(asked).toBe(0);
    const f = await gatherFacts({ title: 'Ivy', artist: 'Frank Ocean', durationSec: 249, measured: { source: 'measured', bpm: 116, key: 6, mode: 'major' } as any }, { get });
    expect(asked).toBe(2); // field search, then a plain search
    expect(f.consensus.bpm?.value).toBe(116);
    expect(f.consensus.bpm?.agreed).toBe(false);
  });
});
