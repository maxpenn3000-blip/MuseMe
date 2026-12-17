import { describe, expect, it } from 'vitest';
import mbArtist from './__fixtures__/mb-artist-radiohead.json';
import dzRelated from './__fixtures__/deezer-related-radiohead.json';
import { activeYears, fetchArtistProfile, fetchSongProfile, genreKey, isStale, loadProfiles, mergeGenres, mergeSimilar, saveProfiles } from './profiles';

const json = (body: unknown, type = 'application/json') => new Response(typeof body === 'string' ? body : JSON.stringify(body), { headers: { 'content-type': type } });

/** A fake network: real MusicBrainz and Deezer answers, ListenBrainz behind a browser check, Wikidata answering. */
function fakeNet(opts: { lb?: 'check' | 'ok'; wikidata?: boolean } = {}) {
  const calls: string[] = [];
  const f = (async (url: string) => {
    calls.push(url);
    if (url.includes('musicbrainz.org/ws/2/artist?')) return json({ artists: [{ id: mbArtist.id, name: 'Radiohead', score: 100 }, { id: 'x', name: 'DJ Radiohead', score: 57 }] });
    if (url.includes(`musicbrainz.org/ws/2/artist/${mbArtist.id}`)) return json(mbArtist);
    if (url.includes('listenbrainz')) {
      if (opts.lb !== 'ok') return json('<!DOCTYPE html><title>Verifying your browser</title>', 'text/html');
      return json({
        'b1': [{ similar_artist_name: 'Muse', similar_artist_mbid: 'b1', recording_name: 'Uprising' }],
        'b2': [{ similar_artist_name: 'Portishead', similar_artist_mbid: 'b2' }],
        'b3': [{ similar_artist_name: 'Björk', similar_artist_mbid: 'b3' }],
      });
    }
    if (url.includes('wikidata.org') && opts.wikidata) {
      if (url.includes('props=claims')) return json({ entities: { Q44190: { claims: { P136: [{ mainsnak: { datavalue: { value: { id: 'Q1' } } } }, { mainsnak: { datavalue: { value: { id: 'Q2' } } } }] } } } });
      return json({ entities: { Q1: { labels: { en: { value: 'art rock' } } }, Q2: { labels: { en: { value: 'Electronic music' } } } } });
    }
    return new Response('nope', { status: 404 });
  }) as typeof fetch;
  const jsonp = async (url: string) => (url.includes('/search/artist') ? { data: [{ id: 399, name: 'Radiohead' }] } : dzRelated);
  return { f, jsonp, calls };
}

describe('profiles: combining sources', () => {
  it('keeps genres with two votes or two sources, best first', () => {
    const g = mergeGenres(
      [
        { name: 'alternative rock', count: 43 },
        { name: 'ambient pop', count: 1 },
        { name: 'Art Rock', count: 30 },
        { name: 'IDM', count: 1 },
      ],
      [{ source: 'wikidata', names: ['art rock', 'idm'] }],
    );
    expect(g.map((x) => x.name)).toEqual(['art rock', 'idm', 'alternative rock']);
    expect(g[0].sources).toEqual(['musicbrainz', 'wikidata']);
    expect(g.find((x) => x.name === 'ambient pop')).toBeUndefined(); // one vote, one source: dropped
  });

  it('treats spelling variants as one genre', () => {
    expect(genreKey('Hip-Hop')).toBe(genreKey('hip hop'));
    expect(genreKey('Electronic music')).toBe('electronic');
  });

  it('ranks similar artists by agreement and leaves out the artist itself', () => {
    const s = mergeSimilar(
      [
        { source: 'listenbrainz', artists: [{ name: 'Muse' }, { name: 'Portishead' }, { name: 'Radiohead' }] },
        { source: 'deezer', artists: [{ name: 'Blur' }, { name: 'Muse' }] },
      ],
      'Radiohead',
    );
    expect(s[0]).toMatchObject({ name: 'Muse', sources: ['listenbrainz', 'deezer'] });
    expect(s.map((x) => x.name)).not.toContain('Radiohead');
    expect(s).toHaveLength(3);
  });

  it('reads active years', () => {
    expect(activeYears({ begin: '1991', end: null })).toBe('1991');
    expect(activeYears({ begin: '1966-08', end: '1970-04-10', ended: true })).toBe('1966–1970');
    expect(activeYears(undefined)).toBeUndefined();
  });
});

describe('profiles: fetching with graceful fallback', () => {
  it('builds a Radiohead profile from real MusicBrainz and Deezer data, skipping a ListenBrainz browser check', async () => {
    const net = fakeNet({ lb: 'check' });
    const p = await fetchArtistProfile('Radiohead', { fetch: net.f, jsonp: net.jsonp });
    expect(p.mbid).toBe(mbArtist.id);
    expect(p.origin).toBe('United Kingdom');
    expect(p.active).toBe('1991');
    expect(p.genres.slice(0, 3).map((g) => g.name)).toEqual(['alternative rock', 'art rock', 'rock']);
    expect(p.similar.map((s) => s.name)).toEqual(expect.arrayContaining(['Muse', 'Blur', 'Thom Yorke']));
    expect(p.failed).toContain('listenbrainz');
    expect(p.links.map((l) => l.source)).toEqual(['musicbrainz', 'deezer']);
  });

  it('uses Wikidata and ListenBrainz when they answer', async () => {
    const net = fakeNet({ lb: 'ok', wikidata: true });
    const p = await fetchArtistProfile('Radiohead', { fetch: net.f, jsonp: net.jsonp });
    expect(p.failed).toEqual([]);
    expect(p.genres[0]).toMatchObject({ name: 'art rock', sources: ['musicbrainz', 'wikidata'] });
    // Muse and Björk are named by both ListenBrainz and Deezer
    expect(p.similar.slice(0, 2).map((s) => s.name).sort()).toEqual(['Björk', 'Muse']);
  });

  it('never throws: everything down gives an empty profile', async () => {
    const down = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    const p = await fetchArtistProfile('Nobody', { fetch: down, jsonp: async () => Promise.reject(new Error('offline')) });
    expect(p).toMatchObject({ name: 'Nobody', genres: [], similar: [] });
    expect(p.failed).toEqual(expect.arrayContaining(['musicbrainz', 'deezer']));
    expect(isStale(p, p.fetchedAt + 25 * 3600 * 1000)).toBe(true); // retried the next day
    const s = await fetchSongProfile({ title: 'X', artist: 'Y' }, { fetch: down });
    expect(s.genres).toEqual([]);
  });

  it('reads album and first release date from a recording', async () => {
    const f = (async () =>
      json({
        id: 'r1',
        'first-release-date': '1997-05-21',
        genres: [{ name: 'art rock', count: 3 }],
        releases: [
          { title: 'Paranoid Android', date: '1997-05-26', status: 'Official' },
          { title: 'OK Computer', date: '1997-05-21', status: 'Official' },
        ],
      })) as unknown as typeof fetch;
    const s = await fetchSongProfile({ title: 'Paranoid Android', artist: 'Radiohead', recordingMbid: 'r1' }, { fetch: f });
    expect(s).toMatchObject({ album: 'OK Computer', releaseDate: '1997-05-21', recordingMbid: 'r1' });
    expect(s.genres[0].name).toBe('art rock');
  });

  it('caches on the device and keeps going if storage is broken', () => {
    const mem = new Map<string, string>();
    const kv = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    saveProfiles({ artists: { radiohead: { name: 'Radiohead', genres: [], similar: [], links: [], failed: [], fetchedAt: 1 } }, songs: {} }, kv);
    expect(loadProfiles(kv).artists.radiohead.name).toBe('Radiohead');
    const broken = { getItem: () => '{bad', setItem: () => { throw new Error('full'); } };
    expect(loadProfiles(broken)).toEqual({ artists: {}, songs: {} });
    expect(() => saveProfiles({ artists: {}, songs: {} }, broken)).not.toThrow();
  });
});
