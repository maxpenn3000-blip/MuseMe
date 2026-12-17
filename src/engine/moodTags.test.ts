import { describe, expect, it } from 'vitest';
import catalogJson from '../../public/discover/catalog.json';
import { catalogFromDiscover, type DiscoverFile } from '../services/discoverCatalog';
import { unanalysed } from '../services/acousticbrainz';
import { computeFingerprint } from './fingerprint';
import { MOOD_TAGS, refineWithMoods, suggestMoods } from './moodTags';
import { MOOD_BY_ID } from './moods';
import { CatalogIndex } from './world';

const file = structuredClone(catalogJson) as unknown as DiscoverFile;
const index = new CatalogIndex(catalogFromDiscover(file));
const song = (artist: string, title: string) => index.get('lb:' + file.songs.find((s) => s.artist === artist && s.title === title)!.id)!;

describe('mood tags', () => {
  it('has the fourteen moods, each with a sound profile for suggestions', () => {
    expect(MOOD_TAGS.map((m) => m.name)).toEqual([
      'Dreamy', 'Romantic', 'Melancholic', 'Energetic', 'Chill', 'Dark', 'Euphoric',
      'Nostalgic', 'Aggressive', 'Peaceful', 'Mysterious', 'Uplifting', 'Atmospheric', 'Introspective',
    ]);
    for (const m of MOOD_TAGS) expect(MOOD_BY_ID.get(m.id)).toBeDefined();
  });

  it('suggests moods that fit how real songs sound', () => {
    const metal = suggestMoods(song('Metallica', 'Master of Puppets').analysis).map((m) => m.name);
    expect(metal.length).toBeGreaterThan(0);
    expect(metal).not.toContain('Peaceful');
    // across the catalog, high-energy suggestions go to higher-energy songs
    const energyOf = (name: string) => {
      const xs = index.allIds.map((id) => index.get(id)!.analysis).filter((a) => suggestMoods(a).some((m) => m.name === name));
      return xs.reduce((t, a) => t + a.energy, 0) / Math.max(1, xs.length);
    };
    expect(energyOf('Energetic')).toBeGreaterThan(energyOf('Peaceful') + 0.2);
    expect(suggestMoods(unanalysed('x', 'none'))).toEqual([]);
  });

  it('your mood tags move the colour, not the place', () => {
    const v = song('Adele', 'Someone Like You');
    const happy = refineWithMoods(v.analysis, ['Euphoric']);
    const sad = refineWithMoods(v.analysis, ['melancholic', 'not a mood']);
    expect(happy.affect!.valence).toBeGreaterThan(v.analysis.affect!.valence);
    expect(sad.affect!.valence).toBeLessThan(happy.affect!.valence);
    expect(happy.energy).toBe(v.analysis.energy); // features that place the song are untouched
    const c0 = computeFingerprint(v.analysis).lab;
    const c1 = computeFingerprint(happy).lab;
    expect(Math.hypot(c1[0] - c0[0], c1[1] - c0[1], c1[2] - c0[2])).toBeGreaterThan(0.01);
    expect(refineWithMoods(v.analysis, [])).toBe(v.analysis);
  });
});
