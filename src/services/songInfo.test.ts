import { describe, expect, it } from 'vitest';
import { pickArtistPage, pickSongPage, wikipediaInfo } from './songInfo';

const QUEEN_PAGES = [
  { title: 'Bohemian Rhapsody (film)', index: 2, description: '2018 film by Bryan Singer', extract: 'Bohemian Rhapsody is a 2018 biographical film about Queen.' },
  { title: 'Bohemian Rhapsody', index: 1, description: '1975 single by Queen', extract: '"Bohemian Rhapsody" is the penultimate song from British rock band Queen\'s fourth studio album, A Night at the Opera.' },
];

describe('Wikipedia song info', () => {
  it('picks the song article, not the film', () => {
    const sorted = [...QUEEN_PAGES].sort((a, b) => a.index - b.index);
    expect(pickSongPage(sorted, 'Bohemian Rhapsody', 'Queen')?.title).toBe('Bohemian Rhapsody');
    expect(pickSongPage(QUEEN_PAGES, 'Bohemian Rhapsody', 'Queen')?.title).toBe('Bohemian Rhapsody');
  });

  it('rejects a same-titled song by someone else', () => {
    const pages = [{ title: 'Intro (The xx song)', description: '2009 song by The xx', extract: '"Intro" is a song by English indie pop band the xx.' }];
    expect(pickSongPage(pages, 'Intro', "Pi'erre Bourne")).toBeNull();
  });

  it('picks the artist only when the page is about a musician of that name', () => {
    const pages = [
      { title: 'Queen (band)', description: 'British rock band', extract: 'Queen are a British rock band formed in London in 1970.' },
      { title: 'Queen Elizabeth II', description: 'Queen of the United Kingdom', extract: 'Elizabeth II was Queen of the United Kingdom.' },
    ];
    expect(pickArtistPage(pages, 'Queen')?.title).toBe('Queen (band)');
    expect(pickArtistPage(pages.slice(1), 'Queen')).toBeNull();
  });

  it('asks Wikipedia and shapes the answer, with a link back', async () => {
    const f = (async (url: string) => {
      const q = new URL(url).searchParams.get('gsrsearch') ?? '';
      const pages = q.includes('musician') ? [{ title: 'Queen (band)', index: 1, description: 'British rock band', extract: 'Queen are a British rock band.' }] : QUEEN_PAGES;
      return new Response(JSON.stringify({ query: { pages } }), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await wikipediaInfo('Bohemian Rhapsody', 'Queen', f);
    expect(r.song?.url).toBe('https://en.wikipedia.org/wiki/Bohemian_Rhapsody');
    expect(r.song?.text).toMatch(/penultimate song/);
    expect(r.artist?.title).toBe('Queen (band)');
  });

  it('returns nothing (not an error) when Wikipedia is unavailable', async () => {
    const f = (async () => new Response('', { status: 429 })) as unknown as typeof fetch;
    const r = await wikipediaInfo('Ivy', 'Frank Ocean', f);
    expect(r.song).toBeUndefined();
    expect(r.artist).toBeUndefined();
  });
});
