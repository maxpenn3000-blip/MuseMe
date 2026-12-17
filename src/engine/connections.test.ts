import { describe, expect, it } from 'vitest';
import { buildConnections, layout, neighbours, nodeId, visible, type GraphInput } from './connections';

const input = (): GraphInput => ({
  songs: [
    { id: 's1', title: 'Teardrop', artist: 'Massive Attack', album: 'Mezzanine', liked: true, bpm: 77, soundsLike: [{ id: 's3', s: 0.8 }, { id: 'not-in-library', s: 0.99 }], suggestedMoods: ['Dreamy'] },
    { id: 's2', title: 'Angel', artist: 'Massive Attack', album: 'Mezzanine', liked: false, bpm: 80, soundsLike: [{ id: 's3', s: 0.3 }], suggestedMoods: [] },
    { id: 's3', title: 'Glory Box', artist: 'Portishead', liked: false, bpm: 78, soundsLike: [{ id: 's1', s: 0.8 }], suggestedMoods: ['Dreamy'] },
    { id: 's4', title: 'Creep', artist: 'Radiohead', liked: false, soundsLike: [], suggestedMoods: [] },
  ],
  playlists: [{ id: 'p1', name: 'Night', trackIds: ['s1', 's3', 'gone'] }],
  collections: [{ id: 'c1', name: 'Bristol', items: [{ kind: 'artist', ref: 'Massive Attack' }, { kind: 'artist', ref: 'Portishead' }] }],
  tags: [{ id: 't1', name: 'Dreamy', category: 'mood' }, { id: 't2', name: 'trip hop', category: 'genre' }, { id: 't3', name: 'unused', category: 'custom' }],
  assignments: [{ tagId: 't1', kind: 'song', ref: 's1' }, { tagId: 't2', kind: 'artist', ref: 'Massive Attack' }, { tagId: 't2', kind: 'artist', ref: 'Portishead' }],
  similarArtists: new Map([['Massive Attack', ['Portishead', 'Tricky']]]),
  moodNames: new Set(['dreamy']),
});

describe('connection map', () => {
  const g = buildConnections(input());
  const has = (a: string, b: string, kind?: string) => g.edges.some((e) => ((e.a === a && e.b === b) || (e.a === b && e.b === a)) && (!kind || e.kind === kind));

  it('draws your connections: artist, album, playlist, collection, tags, likes', () => {
    expect(has('song:s1', 'artist:Massive Attack', 'yours')).toBe(true);
    expect(has('song:s1', 'album:Massive Attack — Mezzanine', 'yours')).toBe(true);
    expect(has('playlist:p1', 'song:s3', 'yours')).toBe(true);
    expect(has('collection:c1', 'artist:Portishead', 'yours')).toBe(true);
    expect(has('tag:t2', 'artist:Portishead', 'yours')).toBe(true);
    expect(has('liked:liked', 'song:s1', 'yours')).toBe(true);
    expect(g.nodes.get('mood:t1')?.kind).toBe('mood');
  });

  it('draws discovered connections only from real data, within your library', () => {
    expect(has('artist:Massive Attack', 'artist:Portishead', 'discovered')).toBe(true);
    expect(g.nodes.has('artist:Tricky')).toBe(false); // not in the library: not drawn
    expect(has('song:s1', 'song:s3', 'discovered')).toBe(true); // sounds alike (0.8)
    expect(has('song:s2', 'song:s3', 'discovered')).toBe(true); // same tempo (80 vs 78)
    expect(g.edges.find((e) => e.a === 'song:s2' && e.b === 'song:s3' || e.a === 'song:s3' && e.b === 'song:s2')!.why).toMatch(/same tempo/);
    expect(has('mood:t1', 'song:s3', 'discovered')).toBe(true); // sounds dreamy (suggested, not tagged)
    expect(has('song:s4', 'song:s1')).toBe(false); // Creep: no measured link to anything
    expect(g.nodes.has('song:gone')).toBe(false);
    expect(g.nodes.has('tag:t3')).toBe(false); // unused tag
    for (const e of g.edges) expect(g.nodes.has(e.a) && g.nodes.has(e.b)).toBe(true);
  });

  it('expands step by step, with density and line-type controls', () => {
    const both = { yours: true, discovered: true };
    const n = neighbours(g, nodeId('song', 's1'), 3, both);
    expect(n).toHaveLength(3);
    expect(n.every((e) => e.kind === 'yours')).toBe(true); // yours first
    const onlyFound = neighbours(g, nodeId('song', 's1'), 10, { yours: false, discovered: true });
    expect(onlyFound.length).toBeGreaterThan(0);
    expect(onlyFound.every((e) => e.kind === 'discovered')).toBe(true);
    const v1 = visible(g, ['song:s1'], 20, both);
    const v2 = visible(g, ['song:s1', 'artist:Massive Attack'], 20, both);
    expect(v2.nodes.length).toBeGreaterThan(v1.nodes.length);
    expect(v1.nodes.map((x) => x.id)).toContain('song:s1');
  });

  it('lays nodes out apart, keeping where existing ones were', () => {
    const v = visible(g, ['song:s1', 'artist:Massive Attack'], 20, { yours: true, discovered: true });
    const pos = layout(v.nodes, v.edges, new Map());
    const pts = [...pos.values()];
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) expect(Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y)).toBeGreaterThan(8);
    expect(layout(v.nodes, v.edges, new Map())).toEqual(pos); // deterministic
    const more = visible(g, ['song:s1', 'artist:Massive Attack', 'playlist:p1'], 20, { yours: true, discovered: true });
    const pos2 = layout(more.nodes, more.edges, pos, 0);
    expect(pos2.get('song:s1')).toEqual(pos.get('song:s1'));
  });
});
