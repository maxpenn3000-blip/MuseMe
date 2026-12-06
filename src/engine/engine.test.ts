import { describe, expect, it } from 'vitest';
import { buildSimulatedCatalog } from '../data/buildCatalog';
import { SEED_TRACKS, STARTER_LIBRARY } from '../data/seedTracks';
import { similarity } from './fingerprint';
import { MOOD_BY_ID, moodPath, moodScore } from './moods';
import { recommend } from './recommend';
import { searchTracks } from './search';
import { MIN_SPACING, SpatialIndex } from './spatial';
import { CatalogIndex } from './world';

const catalog = buildSimulatedCatalog();
const index = new CatalogIndex(catalog);
const dist = (a: string, b: string) => {
  const p = index.coords(a)!;
  const q = index.coords(b)!;
  return Math.hypot(p.x - q.x, p.y - q.y);
};

describe('simulated catalog', () => {
  it('has at least 40 hand-authored tracks and a larger discovery catalog', () => {
    expect(SEED_TRACKS.length).toBeGreaterThanOrEqual(40);
    expect(catalog.tracks.size).toBeGreaterThan(STARTER_LIBRARY.length * 4);
  });
  it('flags every record as simulated', () => {
    for (const t of catalog.tracks.values()) {
      expect(t.simulated).toBe(true);
      expect(t.providers.every((p) => p.simulatedPlayback)).toBe(true);
    }
  });
  it('is deterministic', () => {
    const again = new CatalogIndex(buildSimulatedCatalog());
    for (const id of catalog.order) expect(again.coords(id)).toEqual(index.coords(id));
  });
});

describe('fingerprints & layout', () => {
  it('places a dark remix far from its bright original', () => {
    expect(dist('glasshouse-summer', 'glasshouse-summer-nightfall')).toBeGreaterThan(6);
    const orig = index.get('glasshouse-summer')!.fingerprint.color;
    const remix = index.get('glasshouse-summer-nightfall')!.fingerprint.color;
    const lum = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    expect(lum(orig)).toBeGreaterThan(lum(remix) * 2);
  });
  it('keeps the lineage relationship even though they are far apart', () => {
    const fam = index.graph.family('glasshouse-summer-nightfall').map((m) => m.id);
    expect(fam).toContain('glasshouse-summer');
    expect(fam).toContain('glasshouse-summer-harlow');
  });
  it('rates similar-sounding tracks as more similar than contrasting ones', () => {
    const v = (id: string) => index.get(id)!.fingerprint.vector;
    expect(similarity(v('study-rain'), v('soft-focus'))).toBeGreaterThan(similarity(v('study-rain'), v('riot-in-velvet')));
  });
  it('keeps every pair of tracks at least the minimum spacing apart', () => {
    const pts = [...index.spatial.all().values()];
    for (let i = 0; i < pts.length; i++)
      for (let j = i + 1; j < pts.length; j++)
        expect(Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y)).toBeGreaterThan(MIN_SPACING * 0.95);
  });
  it('never moves existing tracks when new ones are placed', () => {
    const s = new SpatialIndex();
    const a = s.place('a', { x: 0, y: 0 });
    const b = s.place('b', { x: 0.1, y: 0 });
    const snapshot = { ...a };
    for (let i = 0; i < 50; i++) s.place('n' + i, { x: 0.05 * i, y: 0.02 * i });
    expect(s.get('a')).toEqual(snapshot);
    expect(s.get('b')).toEqual(b);
  });
  it('restores pinned coordinates exactly', () => {
    const pinned = new Map([['glasshouse-summer', { x: 99, y: -99 }]]);
    const idx = new CatalogIndex(catalog, pinned);
    expect(idx.coords('glasshouse-summer')).toEqual({ x: 99, y: -99 });
  });
});

describe('search', () => {
  const all = catalog.order;
  it('finds by title, artist and album', () => {
    expect(searchTracks(index, 'glasshouse', { ids: all }).hits.map((h) => h.id)).toContain('glasshouse-summer');
    expect(searchTracks(index, 'Mira Vale', { ids: all }).hits[0].id).toMatch(/glasshouse-summer$|firstlight/);
    expect(searchTracks(index, 'prism weather', { ids: all }).albums[0]?.title).toBe('Prism Weather');
  });
  it('tolerates a typo', () => {
    expect(searchTracks(index, 'glashouse', { ids: all }).hits.length).toBeGreaterThan(0);
  });
  it('filters remixes and covers', () => {
    const remixes = searchTracks(index, 'glasshouse remix', { ids: all }).hits.map((h) => h.id);
    expect(remixes).toEqual(['glasshouse-summer-nightfall']);
    expect(searchTracks(index, 'cover', { ids: all }).hits.map((h) => h.id)).toContain('glasshouse-summer-harlow');
  });
  it('supports "like <song>" similarity search', () => {
    const r = searchTracks(index, 'like study rain', { ids: all });
    expect(r.interpretation[0]).toMatch(/Study Rain/);
    expect(r.hits[0].id).not.toBe('study-rain');
    expect(index.get(r.hits[0].id)!.analysis.energy).toBeLessThan(0.5);
  });
  it('understands keys, tempo and moods', () => {
    const am = searchTracks(index, 'a minor', { ids: all }).hits;
    expect(am.length).toBeGreaterThan(0);
    expect(am.every((h) => index.get(h.id)!.analysis.key === 9 && index.get(h.id)!.analysis.mode === 'minor')).toBe(true);
    expect(searchTracks(index, '174 bpm', { ids: all }).hits.map((h) => h.id)).toContain('cascade-runner');
    expect(searchTracks(index, 'melancholic', { ids: all }).hits.length).toBeGreaterThan(3);
  });
  it('only searches the provided scope', () => {
    const lib = ['paper-boats', 'study-rain'];
    const r = searchTracks(index, 'paper', { ids: lib });
    expect(r.hits.map((h) => h.id)).toEqual(['paper-boats']);
  });
});

describe('moods & recommendations', () => {
  it('scores matching tracks higher', () => {
    const mel = MOOD_BY_ID.get('melancholic')!;
    expect(moodScore(mel, catalog.analyses.get('unfinished-letters')!)).toBeGreaterThan(moodScore(mel, catalog.analyses.get('starling-protocol')!));
    const agg = MOOD_BY_ID.get('aggressive')!;
    expect(moodScore(agg, catalog.analyses.get('riot-in-velvet')!)).toBeGreaterThan(0.6);
  });
  it('builds a listening path without moving tracks', () => {
    const before = new Map(index.spatial.all());
    const mel = MOOD_BY_ID.get('melancholic')!;
    const scores = new Map(STARTER_LIBRARY.map((id) => [id, moodScore(mel, catalog.analyses.get(id)!)]));
    const path = moodPath(STARTER_LIBRARY, scores, index.spatial.all());
    expect(path.length).toBeGreaterThan(1);
    expect(new Map(index.spatial.all())).toEqual(before);
  });
  it('never recommends tracks already in the library', () => {
    const recs = recommend(index, STARTER_LIBRARY);
    expect(recs.length).toBeGreaterThan(5);
    for (const r of recs) expect(STARTER_LIBRARY).not.toContain(r.id);
  });
});

import { SpatialIndex as SI, USER_SPACING as US } from './spatial';
describe('room around your own songs', () => {
  it('unanalysed songs added at one spot spread at least USER_SPACING apart', () => {
    const sp = new SI();
    const pts = Array.from({ length: 12 }, (_, i) => sp.place('yt:v' + i, { x: 3, y: -2 }, US));
    for (let i = 0; i < pts.length; i++)
      for (let j = i + 1; j < pts.length; j++) expect(Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y)).toBeGreaterThan(US - 0.02);
  });
});
