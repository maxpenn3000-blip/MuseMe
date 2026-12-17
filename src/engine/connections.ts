/**
 * Music Connection Map: a graph of your library, built only from real
 * relationships in your data. Nothing is invented.
 *
 * Two kinds of lines:
 *   yours       you made them: songs in playlists and collections, tags,
 *               likes, plus the plain facts of who sings a song and which
 *               album it is on
 *   discovered  found by the app: similar artists (named by public sources),
 *               songs that sound alike (sound map, the 3 closest that are at
 *               least moderately alike), the same tempo (measured, ±2 BPM),
 *               and moods the sound suggests (for moods you use as tags)
 *
 * You start from one node and expand step by step; density limits how many
 * lines each node shows (yours first, then the strongest discovered ones).
 */
export type NodeKind = 'song' | 'artist' | 'album' | 'playlist' | 'tag' | 'mood' | 'collection' | 'liked';
export type EdgeKind = 'yours' | 'discovered';

export interface MapNode {
  id: string;
  kind: NodeKind;
  label: string;
  /** what the node stands for in the app (track id, artist name, playlist id…) */
  ref: string;
}

export interface MapEdge {
  a: string;
  b: string;
  kind: EdgeKind;
  /** in words: "by", "in playlist", "tagged", "sounds alike", "same tempo · 92 BPM"… */
  why: string;
  /** 0..1, for ordering discovered lines */
  weight: number;
}

export interface ConnectionGraph {
  nodes: Map<string, MapNode>;
  edges: MapEdge[];
  /** node id → its edges */
  adj: Map<string, MapEdge[]>;
}

export interface GraphSong {
  id: string;
  title: string;
  artist: string;
  album?: string;
  liked: boolean;
  /** measured tempo, when the song was analysed */
  bpm?: number;
  /** closest-sounding library songs (0..1), best first */
  soundsLike: { id: string; s: number }[];
  /** moods the sound suggests */
  suggestedMoods: string[];
}

export interface GraphInput {
  songs: GraphSong[];
  playlists: { id: string; name: string; trackIds: string[] }[];
  collections: { id: string; name: string; items: { kind: string; ref: string }[] }[];
  tags: { id: string; name: string; category: string }[];
  assignments: { tagId: string; kind: string; ref: string }[];
  /** artist → similar artists named by public sources */
  similarArtists: Map<string, string[]>;
  /** names of the fourteen moods (lower case), so mood tags are drawn as moods */
  moodNames: Set<string>;
}

export const nodeId = (kind: NodeKind, ref: string) => `${kind}:${ref}`;

export function buildConnections(input: GraphInput): ConnectionGraph {
  const nodes = new Map<string, MapNode>();
  const edges: MapEdge[] = [];
  const seen = new Set<string>();
  const node = (kind: NodeKind, ref: string, label: string) => {
    const id = nodeId(kind, ref);
    if (!nodes.has(id)) nodes.set(id, { id, kind, ref, label });
    return id;
  };
  const edge = (a: string, b: string, kind: EdgeKind, why: string, weight = 1) => {
    if (a === b) return;
    const k = (a < b ? a + '|' + b : b + '|' + a) + '|' + kind;
    if (seen.has(k)) return;
    seen.add(k);
    edges.push({ a, b, kind, why, weight });
  };
  const songIds = new Set(input.songs.map((s) => s.id));
  const artists = new Set(input.songs.map((s) => s.artist));
  const albums = new Map<string, string>();

  // yours (and plain facts)
  for (const s of input.songs) {
    const sn = node('song', s.id, s.title);
    edge(sn, node('artist', s.artist, s.artist), 'yours', 'song and artist');
    if (s.album) {
      const ref = `${s.artist} — ${s.album}`;
      albums.set(ref, s.album);
      edge(sn, node('album', ref, s.album), 'yours', 'on the album');
    }
    if (s.liked) edge(node('liked', 'liked', 'Liked songs'), sn, 'yours', 'liked');
  }
  for (const p of input.playlists) {
    const pn = node('playlist', p.id, p.name);
    for (const t of new Set(p.trackIds)) if (songIds.has(t)) edge(pn, nodeId('song', t), 'yours', 'in the playlist');
  }
  const itemNode = (kind: string, ref: string): string | null => {
    if (kind === 'song') return songIds.has(ref) ? nodeId('song', ref) : null;
    if (kind === 'artist') return artists.has(ref) ? nodeId('artist', ref) : null;
    if (kind === 'album') return albums.has(ref) ? nodeId('album', ref) : null;
    if (kind === 'playlist') return nodes.has(nodeId('playlist', ref)) ? nodeId('playlist', ref) : null;
    if (kind === 'collection') return input.collections.some((c) => c.id === ref) ? node('collection', ref, input.collections.find((c) => c.id === ref)!.name) : null;
    return null;
  };
  for (const c of input.collections) {
    const cn = node('collection', c.id, c.name);
    for (const it of c.items) {
      const n = itemNode(it.kind, it.ref);
      if (n) edge(cn, n, 'yours', 'in the collection');
    }
  }
  const moodNode = new Map<string, string>();
  for (const t of input.tags) {
    const isMood = t.category === 'mood' && input.moodNames.has(t.name.toLowerCase());
    const uses = input.assignments.filter((a) => a.tagId === t.id);
    const targets = uses.map((a) => itemNode(a.kind, a.ref)).filter((x): x is string => !!x);
    if (!targets.length && !isMood) continue;
    const tn = node(isMood ? 'mood' : 'tag', t.id, t.name);
    if (isMood) moodNode.set(t.name.toLowerCase(), tn);
    for (const n of targets) edge(tn, n, 'yours', isMood ? 'your mood' : 'tagged');
  }

  // discovered
  for (const [a, sims] of input.similarArtists) {
    if (!artists.has(a)) continue;
    for (const b of sims) if (artists.has(b)) edge(nodeId('artist', a), nodeId('artist', b), 'discovered', 'similar artists', 0.9);
  }
  for (const s of input.songs) {
    for (const x of s.soundsLike.slice(0, 3)) if (songIds.has(x.id) && x.s >= 0.45) edge(nodeId('song', s.id), nodeId('song', x.id), 'discovered', 'sounds alike', x.s);
    if (s.bpm) {
      const close = input.songs
        .filter((o) => o.id !== s.id && o.bpm && Math.abs(o.bpm - s.bpm!) <= 2)
        .sort((x, y) => Math.abs(x.bpm! - s.bpm!) - Math.abs(y.bpm! - s.bpm!))
        .slice(0, 2);
      for (const o of close) edge(nodeId('song', s.id), nodeId('song', o.id), 'discovered', `same tempo · ${Math.round(s.bpm)} BPM`, 0.5);
    }
    for (const m of s.suggestedMoods) {
      const mn = moodNode.get(m.toLowerCase());
      if (mn) edge(mn, nodeId('song', s.id), 'discovered', `sounds ${m.toLowerCase()}`, 0.6);
    }
  }

  const adj = new Map<string, MapEdge[]>();
  for (const e of edges) {
    adj.set(e.a, [...(adj.get(e.a) ?? []), e]);
    adj.set(e.b, [...(adj.get(e.b) ?? []), e]);
  }
  return { nodes, edges, adj };
}

/** A node's lines, yours first, then discovered by strength; at most `max`, of the kinds shown. */
export function neighbours(g: ConnectionGraph, id: string, max: number, show: { yours: boolean; discovered: boolean }): MapEdge[] {
  return (g.adj.get(id) ?? [])
    .filter((e) => show[e.kind])
    .sort((x, y) => (x.kind === y.kind ? y.weight - x.weight : x.kind === 'yours' ? -1 : 1))
    .slice(0, max);
}

/** What's on screen: the start node and, for every expanded node, its strongest lines. */
export function visible(g: ConnectionGraph, expanded: string[], max: number, show: { yours: boolean; discovered: boolean }): { nodes: MapNode[]; edges: MapEdge[] } {
  const ids = new Set<string>();
  const es = new Map<string, MapEdge>();
  for (const x of expanded) {
    if (!g.nodes.has(x)) continue;
    ids.add(x);
    for (const e of neighbours(g, x, max, show)) {
      ids.add(e.a);
      ids.add(e.b);
      es.set(`${e.a}|${e.b}|${e.kind}`, e);
    }
  }
  // lines between nodes already on screen are shown too (of the kinds shown)
  for (const e of g.edges) if (show[e.kind] && ids.has(e.a) && ids.has(e.b)) es.set(`${e.a}|${e.b}|${e.kind}`, e);
  return { nodes: [...ids].map((i) => g.nodes.get(i)!), edges: [...es.values()] };
}

/**
 * Place nodes with a small force simulation: lines pull, nodes push apart.
 * Nodes already placed keep their spot as the start; new ones begin next to
 * the node they hang from. Deterministic (no randomness).
 */
export function layout(
  nodes: MapNode[],
  edges: MapEdge[],
  prev: Map<string, { x: number; y: number }>,
  iterations = 120,
): Map<string, { x: number; y: number }> {
  const pos = new Map<string, { x: number; y: number }>();
  const hash = (s: string) => {
    let h = 2166136261;
    for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    return (h >>> 0) / 4294967296;
  };
  for (const n of nodes) {
    const p = prev.get(n.id);
    if (p) {
      pos.set(n.id, { ...p });
      continue;
    }
    const parent = edges.find((e) => (e.a === n.id && prev.has(e.b)) || (e.b === n.id && prev.has(e.a)));
    const base = parent ? prev.get(parent.a === n.id ? parent.b : parent.a)! : { x: 0, y: 0 };
    const ang = hash(n.id) * Math.PI * 2;
    const r = parent ? 60 : 10 + hash(n.id + '#') * 40;
    pos.set(n.id, { x: base.x + Math.cos(ang) * r, y: base.y + Math.sin(ang) * r });
  }
  const ids = nodes.map((n) => n.id);
  for (let it = 0; it < iterations; it++) {
    const cool = 1 - it / iterations;
    const f = new Map(ids.map((i) => [i, { x: 0, y: 0 }]));
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) {
        const p = pos.get(ids[i])!;
        const q = pos.get(ids[j])!;
        let dx = p.x - q.x;
        let dy = p.y - q.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 1) {
          dx = hash(ids[i] + ids[j]) - 0.5;
          dy = hash(ids[j] + ids[i]) - 0.5;
          d2 = 1;
        }
        const rep = 2400 / d2;
        const d = Math.sqrt(d2);
        f.get(ids[i])!.x += (dx / d) * rep;
        f.get(ids[i])!.y += (dy / d) * rep;
        f.get(ids[j])!.x -= (dx / d) * rep;
        f.get(ids[j])!.y -= (dy / d) * rep;
      }
    for (const e of edges) {
      const p = pos.get(e.a);
      const q = pos.get(e.b);
      if (!p || !q) continue;
      const dx = q.x - p.x;
      const dy = q.y - p.y;
      const d = Math.max(1, Math.hypot(dx, dy));
      const want = e.kind === 'yours' ? 70 : 110;
      const k = 0.06 * (d - want);
      f.get(e.a)!.x += (dx / d) * k * d * 0.2;
      f.get(e.a)!.y += (dy / d) * k * d * 0.2;
      f.get(e.b)!.x -= (dx / d) * k * d * 0.2;
      f.get(e.b)!.y -= (dy / d) * k * d * 0.2;
    }
    for (const id of ids) {
      const p = pos.get(id)!;
      const v = f.get(id)!;
      v.x -= p.x * 0.01;
      v.y -= p.y * 0.01;
      const m = Math.hypot(v.x, v.y);
      const cap = 12 * cool + 0.5;
      const s = m > cap ? cap / m : 1;
      p.x += v.x * s;
      p.y += v.y * s;
    }
  }
  return pos;
}
