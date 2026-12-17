import { describe, expect, it } from 'vitest';
import catalogJson from '../../public/discover/catalog.json';
import { catalogFromDiscover, type DiscoverFile } from '../services/discoverCatalog';
import { CatalogIndex } from './world';
import { buildUpNext } from './upNext';

const file = structuredClone(catalogJson) as unknown as DiscoverFile;
const index = new CatalogIndex(catalogFromDiscover(file));
const idOf = (artist: string, title?: string) => 'lb:' + file.songs.find((s) => s.artist === artist && (!title || s.title === title))!.id;
const artist = (id: string) => index.get(id)!.artistName;
const ROCK = /Metallica|Slayer|Megadeth|Iron Maiden|System of a Down|Rage Against|Slipknot|Linkin Park|Foo Fighters|AC\/DC|Black Sabbath|Avenged|Korn|Pantera|Tool|Muse|Nirvana|Rammstein|Queens of the Stone Age|Green Day|Audioslave|Deftones|Guns|Five Finger|Soundgarden|Deep Purple|Dream Theater|Disturbed|Led Zeppelin|Alice in Chains|Pearl Jam|Smashing|Offspring|blink|Papa Roach|Breaking Benjamin|Evanescence|Godsmack|Mastodon|Ghost|Judas|Motörhead|Def Leppard|Bon Jovi|Van Halen|Arctic Monkeys|Red Hot|White Stripes|Killers|Paramore|My Chemical|Fall Out|Sum 41|Bullet|Trivium|System|Kings of Leon|Incubus|Strokes|Queen|Kiss|Aerosmith|Rolling Stones|Who|Doors|Ramones|Clash|Sex Pistols|Bring Me|Ozzy|Scorpions|Alter Bridge|Shinedown|Three Days Grace|Creed|Nickelback|Stone|Bush|Weezer|Pixies|Radiohead|Oasis|Blur/;

describe('Up Next', () => {
  const seed = idOf('Metallica', 'Master of Puppets');
  const picks = buildUpNext(index, seed);

  it('starts with the same artist and says why', () => {
    expect(picks[0].reason).toBe('artist');
    expect(artist(picks[0].id)).toBe('Metallica');
    expect(picks[0].label).toBe('More by Metallica');
    expect(picks.length).toBe(25);
  });

  it('never repeats the song, never repeats a pick, never plays one artist twice in a row outside “more by”', () => {
    const ids = picks.map((p) => p.id);
    expect(ids).not.toContain(seed);
    expect(new Set(ids).size).toBe(ids.length);
    for (let i = 1; i < picks.length; i++)
      if (picks[i].reason !== 'artist') expect(artist(picks[i].id)).not.toBe(artist(picks[i - 1].id));
  });

  it('stays in the same world: similar artists of a metal song are mostly rock and metal', () => {
    const sim = picks.filter((p) => p.reason === 'similar-artist').map((p) => artist(p.id));
    expect(sim.length).toBeGreaterThanOrEqual(4);
    expect(sim.filter((a) => ROCK.test(a)).length / sim.length).toBeGreaterThanOrEqual(0.5);
  });

  it('weaves the tiers together and includes discoveries from artists not yet heard', () => {
    const first7 = picks.slice(0, 7).map((p) => p.reason);
    expect(new Set(first7).size).toBeGreaterThanOrEqual(3);
    const disc = picks.filter((p) => p.reason === 'discover');
    expect(disc.length).toBeGreaterThan(0);
    const others = new Set(picks.filter((p) => p.reason !== 'discover').map((p) => artist(p.id)));
    for (const d of disc) expect(others.has(artist(d.id))).toBe(false);
  });

  it('skips recently played songs and keeps to the given scope', () => {
    const recent = picks.slice(0, 5).map((p) => p.id);
    const again = buildUpNext(index, seed, { exclude: recent });
    for (const r of recent) expect(again.map((p) => p.id)).not.toContain(r);
    const scope = new Set(index.allIds.slice(0, 60));
    const inScope = buildUpNext(index, index.allIds[0], { scope });
    for (const p of inScope) expect(scope.has(p.id)).toBe(true);
  });

  it('your preference moves the balance between the artist and discovery', () => {
    const count = (mix: 'artist' | 'discover', r: string) => buildUpNext(index, seed, { mix }).filter((p) => p.reason === r).length;
    expect(count('artist', 'artist')).toBeGreaterThan(count('discover', 'artist'));
    expect(count('discover', 'discover')).toBeGreaterThan(count('artist', 'discover'));
  });

  it('puts similar artists named by public sources first', () => {
    const named = buildUpNext(index, seed, { similarArtists: ['Black Sabbath', 'Queen'] });
    const sim = named.filter((p) => p.reason === 'similar-artist').map((p) => artist(p.id));
    expect(sim.slice(0, 2).sort()).toEqual(['Black Sabbath', 'Queen']);
    expect(named.find((p) => p.reason === 'similar-artist')!.label).toBe('Similar to Metallica');
  });

  it('leaves out songs and artists you said “not this” to', () => {
    const first = picks.find((p) => p.reason === 'similar-artist')!;
    const again = buildUpNext(index, seed, { avoid: { tracks: [picks[0].id], artists: [artist(first.id)] } });
    expect(again.map((p) => p.id)).not.toContain(picks[0].id);
    expect(again.map((p) => artist(p.id))).not.toContain(artist(first.id));
  });
});
