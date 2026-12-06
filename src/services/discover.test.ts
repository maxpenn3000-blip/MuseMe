import { describe, expect, it } from 'vitest';
import fixture from './__fixtures__/acousticbrainz.json';
import { analysisFromAcousticBrainz } from './acousticbrainz';
import { analysisFromCompact, bestVideoMatch, catalogFromDiscover, type CompactFeatures, type DiscoverFile } from './discoverCatalog';
import { computeFingerprint } from '../engine/fingerprint';
import { CatalogIndex } from '../engine/world';

const fx = (fixture as any).songs;
const r3 = (x: number) => Math.round(x * 1000) / 1000;
// same packing as scripts/build-discover.ts
const pack = (a: ReturnType<typeof analysisFromAcousticBrainz>): CompactFeatures => [
  a.key, a.mode === 'minor' ? 1 : 0, a.bpm, r3(a.energy), r3(a.valence), r3(a.danceability), r3(a.acousticness), r3(a.instrumentalness), r3(a.brightness), r3(a.timbre.roughness), Math.round(a.spectralCentroidHz ?? 0),
];

describe('real Discover catalog', () => {
  const songs = Object.entries(fx).map(([name, s]: [string, any]) => ({ name, full: analysisFromAcousticBrainz('lb:' + s.id, [s.low], [s.high]), id: s.id }));

  it('compact features give the same colour as the full AcousticBrainz analysis', () => {
    for (const s of songs) {
      const back = analysisFromCompact(s.full.trackId, pack(s.full));
      const a = computeFingerprint(s.full).lab;
      const b = computeFingerprint(back).lab;
      expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeLessThan(0.003);
      expect([back.key, back.mode, back.bpm]).toEqual([s.full.key, s.full.mode, s.full.bpm]);
    }
  });

  it('builds a catalog of real (not simulated) songs that the engine can place', () => {
    const file: DiscoverFile = {
      version: 1,
      builtAt: 'test',
      sources: { popularity: 'x', features: 'y' },
      songs: songs.map((s, i) => ({ id: s.id, title: s.name.replace(/_/g, ' '), artist: 'Artist ' + i, release: 'R', listens: 1000 * (i + 1), durationSec: 200, f: pack(s.full) })),
    };
    const c = catalogFromDiscover(file);
    expect(c.order.length).toBe(songs.length);
    const t = c.tracks.get(c.order[0])!;
    expect(t.simulated).toBe(false);
    expect(t.providers[0].provider).toBe('youtube');
    expect(t.providers[0].simulatedPlayback).toBe(false);
    const idx = new CatalogIndex(c);
    for (const id of c.order) expect(idx.coords(id)).toBeTruthy();
    // most-listened = most popular
    expect(c.tracks.get(c.order[c.order.length - 1])!.popularity).toBe(1);
  });

  it('picks the real recording on YouTube and skips covers and karaoke', () => {
    const results = [
      { videoId: 'karaoke', rawTitle: 'Karma Police (Karaoke Version)', channel: 'Sing King' },
      { videoId: 'cover', rawTitle: 'Radiohead - Karma Police (cover)', channel: 'Someone' },
      { videoId: 'real', rawTitle: 'Radiohead - Karma Police', channel: 'Radiohead' },
    ];
    expect(bestVideoMatch('Karma Police', 'Radiohead', results)?.videoId).toBe('real');
    expect(bestVideoMatch('Karma Police', 'Radiohead', [{ videoId: 'x', rawTitle: 'Totally different', channel: 'Nobody' }])).toBeNull();
  });
});

import { buildPopulation, calibrate, rank } from '../engine/calibration';
describe('population calibration', () => {
  const base = analysisFromCompact('x', [0, 0, 120, 0.5, 0.5, 0.5, 0.3, 0.2, 0.4, 0.4, 1500]);
  const pop = buildPopulation(Array.from({ length: 200 }, (_, i) => ({ ...base, energy: 0.4 + (i / 199) * 0.3, valence: 0.35 + (i / 199) * 0.35 })))!;
  it('spreads bunched-up values across the full range, keeping their order', () => {
    expect(calibrate({ ...base, energy: 0.4 }, pop).energy).toBeLessThan(0.05);
    expect(calibrate({ ...base, energy: 0.7 }, pop).energy).toBeGreaterThan(0.95);
    expect(calibrate({ ...base, energy: 0.55 }, pop).energy).toBeCloseTo(0.5, 1);
    const a = calibrate({ ...base, valence: 0.45 }, pop).valence;
    const b = calibrate({ ...base, valence: 0.5 }, pop).valence;
    expect(b).toBeGreaterThan(a);
  });
  it('leaves demo and unanalysed songs alone', () => {
    const demo = { ...base, source: 'simulated' as const, energy: 0.42 };
    expect(calibrate(demo, pop)).toBe(demo);
    expect(rank(new Float64Array([1, 2, 3]), 2)).toBeCloseTo(0.5);
  });
});
