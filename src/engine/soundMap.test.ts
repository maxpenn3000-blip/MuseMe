import { describe, expect, it } from 'vitest';
import catalogJson from '../../public/discover/catalog.json';
import rawFixture from './__fixtures__/sound-raw.json';
import { catalogFromDiscover, type DiscoverFile } from '../services/discoverCatalog';
import { unanalysed } from '../services/acousticbrainz';
import { embedSound, SOUND_DIMS } from './soundMap';
import { CatalogIndex } from './world';
import { UNANALYSED_HARBOUR } from './neighborhoods';
import type { AudioAnalysis, Track } from '../data/types';

const file = structuredClone(catalogJson) as unknown as DiscoverFile;
const cat = catalogFromDiscover(file);
const map = cat.soundMap!;
const artistOf = (id: string) => cat.artists.get(cat.tracks.get(id)!.artistIds[0])!.name;
/** Full feature vectors of a few Discover songs, exactly as scripts/build-discover-sound.ts read them from AcousticBrainz. */
const raws = Object.entries(rawFixture as Record<string, { artist: string; title: string; raw: (number | null)[] }>).map(([id, r]) => ({
  id: 'lb:' + id,
  ...r,
  raw: r.raw.map((x) => (x === null ? NaN : x)),
}));
/** The same song as if you had added it yourself from YouTube. */
const asYours = (r: (typeof raws)[number]): AudioAnalysis => ({ ...cat.analyses.get(r.id)!, trackId: 'yt:' + r.id, embedding: r.raw });

describe('sound map (Discover placed by how songs sound)', () => {
  it('ships a place and a sound vector for every Discover song, and named regions', () => {
    expect(file.sound?.dims).toBe(SOUND_DIMS);
    expect(map.entries.length).toBe(file.songs.length);
    expect(file.regions!.length).toBeGreaterThanOrEqual(8);
    for (const r of file.regions!) {
      expect(r.name).toMatch(/\S · \S/); // named after two of its artists
      expect(r.description).toMatch(/sounds like/);
    }
  });

  it('the browser projects features exactly as the build did', () => {
    for (const r of raws) {
      const v = embedSound(r.raw, file.sound!)!;
      const shipped = file.songs.find((s) => 'lb:' + s.id === r.id)!.v!;
      v.forEach((x, j) => expect(Math.abs(x - shipped[j])).toBeLessThan(0.011));
    }
  });

  it('a song you add lands where the same song sits in Discover', () => {
    for (const r of raws) {
      const a = asYours(r);
      expect(map.nearest(a.trackId, a, 1)[0].id).toBe(r.id);
      const p = map.position(a.trackId, a)!;
      const own = map.position(r.id, cat.analyses.get(r.id)!)!;
      expect(Math.hypot(p.x - own.x, p.y - own.y)).toBeLessThan(0.6);
    }
  });

  it('neighbours sound alike: a metal song sits among rock and metal, a ballad among quiet songs', () => {
    const metal = raws.find((r) => r.artist === 'Metallica')!;
    const nn = map.nearest(metal.id, cat.analyses.get(metal.id)!, 12).map((n) => artistOf(n.id));
    const rock = /Metallica|Slayer|Megadeth|Iron Maiden|System of a Down|Rage Against|Slipknot|Linkin Park|Foo Fighters|AC\/DC|Black Sabbath|Avenged|Korn|Pantera|Tool|Muse|Nirvana|Rammstein|Queens of the Stone Age|Green Day|Audioslave|Deftones|Guns|Five Finger|Soundgarden|Deep Purple|Dream Theater|Disturbed|Led Zeppelin|Alice in Chains|Pearl Jam|Smashing|Offspring|blink|Papa Roach|Breaking Benjamin|Evanescence|Godsmack|Mastodon|Gojira|Ghost|Judas|Motörhead|Def Leppard|Bon Jovi|Kiss|Van Halen|Arctic Monkeys|Red Hot|White Stripes|Killers|Paramore|My Chemical|Fall Out|Sum 41|Bullet|Trivium|Lamb of God|Opeth|Avenged/;
    expect(nn.filter((a) => rock.test(a)).length).toBeGreaterThanOrEqual(8);
    const ballad = raws.find((r) => r.artist === 'Adele')!;
    const quiet = map.nearest(ballad.id, cat.analyses.get(ballad.id)!, 12).map((n) => cat.analyses.get(n.id)!);
    const avgEnergy = quiet.reduce((a, x) => a + x.energy, 0) / quiet.length;
    const allEnergy = [...cat.analyses.values()].reduce((a, x) => a + x.energy, 0) / cat.analyses.size;
    expect(avgEnergy).toBeLessThan(allEnergy - 0.1);
  });

  it('match % is high for near neighbours and low across the map', () => {
    const metal = raws.find((r) => r.artist === 'Metallica')!;
    const ballad = raws.find((r) => r.artist === 'Adele')!;
    const m = (a: string, b: string) => map.match({ id: a, analysis: cat.analyses.get(a)! }, { id: b, analysis: cat.analyses.get(b)! })!;
    const nn = map.nearest(metal.id, cat.analyses.get(metal.id)!, 1)[0].id;
    expect(m(metal.id, nn)).toBeGreaterThan(m(metal.id, ballad.id) + 0.2);
  });

  it('songs with only basic values (no AcousticBrainz) are placed among songs with similar values', () => {
    const r = raws.find((x) => x.artist === 'Johnny Cash')!;
    const a: AudioAnalysis = { ...cat.analyses.get(r.id)!, trackId: 'yt:basic', source: 'facts', embedding: undefined };
    expect(map.nearest('yt:basic', a, 1)[0].id).toBe(r.id); // identical basic values
  });

  it('the landscape uses the sound map: regions name areas, unanalysed songs wait in the harbour', () => {
    const c = catalogFromDiscover(file);
    const grey: Track = { ...c.tracks.get(raws[0].id)!, id: 'yt:grey', providers: [{ provider: 'youtube', externalId: 'abc', playback: 'full', simulatedPlayback: false, url: '' }] };
    c.tracks.set(grey.id, grey);
    c.analyses.set(grey.id, unanalysed(grey.id, 'test'));
    c.order.push(grey.id);
    const index = new CatalogIndex(c);
    const names = new Set(file.regions!.map((r) => r.name));
    expect(names.has(index.get(raws[0].id)!.hood.name)).toBe(true);
    expect(index.get('yt:grey')!.hood.id).toBe(UNANALYSED_HARBOUR.id);
    const p = index.coords(raws[0].id)!;
    const xy = file.songs.find((s) => 'lb:' + s.id === raws[0].id)!.xy!;
    expect(Math.hypot(p.x - xy[0], p.y - xy[1])).toBeLessThan(1.5);
    // "Sounds like" uses the sound map and never suggests unanalysed songs
    const like = index.soundsLike(raws[0].id, 12);
    expect(like).toHaveLength(12);
    expect(like.some((x) => x.id === 'yt:grey')).toBe(false);
    expect(like[0].s).toBeGreaterThanOrEqual(like[11].s);
  });
});
