import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type WheelEvent as RWheelEvent } from 'react';
import { buildConnections, layout, nodeId, visible, type MapNode, type NodeKind } from '../engine/connections';
import { linearToCss } from '../engine/color';
import { MOOD_TAGS } from '../engine/moodTags';
import { albumOf, artistProfileOf, getState, inspect, moodSuggestions, openConnectionMap, openLibrary, playQueue, songsOf, useStore } from '../state/store';
import { CloseIcon, PlayIcon } from './icons';

const KIND_LABEL: Record<NodeKind, string> = { song: 'Song', artist: 'Artist', album: 'Album', playlist: 'Playlist', tag: 'Tag', mood: 'Mood', collection: 'Collection', liked: 'Liked' };
const KIND_COLOR: Record<NodeKind, string> = {
  song: '#cfc8ff',
  artist: '#9cc6ff',
  album: '#ffd59a',
  playlist: '#a6f0c0',
  tag: '#e0e0e0',
  mood: '#ffb1d4',
  collection: '#c7b3ff',
  liked: '#ff8fa8',
};
const DENSITY = [5, 10, 20] as const;
const MOOD_NAMES = new Set(MOOD_TAGS.map((m) => m.name.toLowerCase()));

/** The Music Connection Map: your library as a graph you explore from one node. */
export function ConnectionMap() {
  const start = useStore((s) => s.mapStart);
  if (!start) return null;
  return <MapView key={start} start={start} />;
}

function MapView({ start }: { start: string }) {
  const index = useStore((s) => s.index);
  const libraryIds = useStore((s) => s.libraryIds);
  const likes = useStore((s) => s.likes);
  const playlists = useStore((s) => s.playlists);
  const tags = useStore((s) => s.tags);
  const rev = useStore((s) => s.profilesRev);

  const graph = useMemo(() => {
    if (!index) return null;
    const ids = [...libraryIds].filter((id) => index.get(id));
    const songs = ids.map((id) => {
      const v = index.get(id)!;
      const measured = v.analysis.source !== 'none' && v.analysis.source !== 'simulated';
      return {
        id,
        title: v.displayTitle,
        artist: v.artistName,
        album: albumOf(id),
        liked: likes.has(id),
        bpm: measured ? v.analysis.bpm : undefined,
        soundsLike: index.soundsLike(id, 4, ids),
        suggestedMoods: moodSuggestions(id),
      };
    });
    const similarArtists = new Map<string, string[]>();
    for (const a of new Set(songs.map((s) => s.artist))) {
      const p = artistProfileOf(a);
      if (p?.similar.length) similarArtists.set(a, p.similar.map((x) => x.name));
    }
    return buildConnections({ songs, playlists, collections: tags.collections, tags: tags.tags, assignments: tags.assignments, similarArtists, moodNames: MOOD_NAMES });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, libraryIds, likes, playlists, tags, rev]);

  const [expanded, setExpanded] = useState<string[]>([start]);
  const [density, setDensity] = useState<(typeof DENSITY)[number]>(10);
  const [show, setShow] = useState({ yours: true, discovered: true });
  const [selected, setSelected] = useState<string | null>(start);
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const posRef = useRef(new Map<string, { x: number; y: number }>());
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; k: number } | null>(null);
  const lastTap = useRef<{ id: string; t: number } | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const coarse = useMemo(() => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches, []);

  const shown = useMemo(() => (graph ? visible(graph, expanded, density, show) : { nodes: [], edges: [] }), [graph, expanded, density, show]);
  const pos = useMemo(() => {
    const p = layout(shown.nodes, shown.edges, posRef.current);
    posRef.current = p;
    return p;
  }, [shown]);

  useEffect(() => {
    svgRef.current?.closest('section')?.querySelector<HTMLElement>('.cm-node')?.focus();
  }, []);
  // the smallest area the map shows follows the screen, so a phone isn't shown a desktop-sized view
  useEffect(() => {
    const el = svgRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => {
      const { width, height } = e.contentRect;
      if (width > 0 && height > 0) setSize({ w: width, h: height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [graph]);

  const fit = useMemo(() => {
    const pts = [...pos.values()];
    if (!pts.length) return { x: -400, y: -300, w: 800, h: 600 };
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const pad = 70;
    const x0 = Math.min(...xs) - pad;
    const y0 = Math.min(...ys) - pad;
    const gw = Math.max(...xs) + pad - x0;
    const gh = Math.max(...ys) + pad - y0;
    // at most 1.5× natural size, so a small graph isn't blown up and a big one still fits
    const minW = size ? size.w / 1.5 : 640;
    const minH = size ? size.h / 1.5 : 440;
    const w = Math.max(minW, gw);
    const h = Math.max(minH, gh);
    return { x: x0 - (w - gw) / 2, y: y0 - (h - gh) / 2, w, h };
  }, [pos, size]);

  if (!graph || !index) return null;
  const startNode = graph.nodes.get(start);
  const sel = selected ? graph.nodes.get(selected) : undefined;
  const nodeColor = (n: MapNode) => {
    if (n.kind === 'song') {
      const v = index.get(n.ref);
      if (v) return linearToCss(v.fingerprint.color, 1);
    }
    return KIND_COLOR[n.kind];
  };
  const expand = (id: string) => setExpanded((x) => (x.includes(id) ? x : [...x, id]));
  const songsFor = (n: MapNode): string[] =>
    n.kind === 'liked'
      ? [...getState().likes].filter((id) => getState().libraryIds.has(id))
      : n.kind === 'tag' || n.kind === 'mood'
        ? [...new Set(tags.assignments.filter((a) => a.tagId === n.ref).flatMap((a) => songsOf({ kind: a.kind, ref: a.ref })))]
        : songsOf({ kind: n.kind as 'song', ref: n.ref });
  const open = (n: MapNode) => {
    openConnectionMap(null);
    if (n.kind === 'song') inspect(n.ref);
    else if (n.kind === 'artist') openLibrary('artists', n.ref);
    else if (n.kind === 'album') openLibrary('albums', n.ref);
    else if (n.kind === 'playlist') openLibrary('playlists', n.ref);
    else if (n.kind === 'tag' || n.kind === 'mood') openLibrary('tags', n.ref);
    else if (n.kind === 'collection') openLibrary('collections', n.ref);
    else openLibrary('liked');
  };
  const why = (id: string) =>
    shown.edges
      .filter((e) => (e.a === id || e.b === id) && (e.a === selected || e.b === selected) && id !== selected)
      .map((e) => (e.kind === 'discovered' ? `found: ${e.why}` : e.why))
      .join(', ');

  const zoomTo = (k: number) => setView((v) => ({ ...v, k: Math.min(4, Math.max(0.25, k)) }));
  const onWheel = (e: RWheelEvent) => zoomTo(view.k * Math.exp(-e.deltaY * 0.0015));
  const spread = () => {
    const [a, b] = [...pointers.current.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const onDown = (e: RPointerEvent) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      pinch.current = { d: spread(), k: view.k };
      drag.current = null;
      return;
    }
    if ((e.target as Element).closest('.cm-node')) return;
    drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  };
  const onMove = (e: RPointerEvent) => {
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current && pointers.current.size === 2) {
      zoomTo((pinch.current.k * spread()) / Math.max(1, pinch.current.d));
      return;
    }
    const d = drag.current;
    if (!d) return;
    d.moved = true;
    // screen pixels → map units, so the map follows the finger at any zoom
    const el = svgRef.current;
    const unit = el && el.clientWidth && el.clientHeight ? Math.max(fit.w / el.clientWidth, fit.h / el.clientHeight) : 1;
    setView({ ...view, x: d.vx + ((e.clientX - d.x) * unit) / view.k, y: d.vy + ((e.clientY - d.y) * unit) / view.k });
  };
  const onUp = (e: RPointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    drag.current = null;
  };
  // a second tap on the same node shows its connections (touch screens don't all send double-clicks)
  const tapNode = (id: string) => {
    const now = Date.now();
    if (lastTap.current?.id === id && now - lastTap.current.t < 600) {
      expand(id);
      lastTap.current = null;
    } else lastTap.current = { id, t: now };
    setSelected(id);
  };
  const cx = fit.x + fit.w / 2;
  const cy = fit.y + fit.h / 2;

  return (
    <section className="conn-map" role="dialog" aria-label="Music Connection Map">
      <header className="cm-head">
        <div>
          <h2>Connections</h2>
          <span className="muted small">
            from {startNode ? `${KIND_LABEL[startNode.kind].toLowerCase()} “${startNode.label}”` : 'your library'} · {shown.nodes.length} of {graph.nodes.size}
          </span>
        </div>
        <div className="cm-controls">
          <label className="cm-toggle">
            <input type="checkbox" checked={show.yours} onChange={(e) => setShow({ ...show, yours: e.target.checked })} />
            <svg width="26" height="8" aria-hidden="true"><line x1="0" y1="4" x2="26" y2="4" className="cm-edge yours" /></svg> Yours
          </label>
          <label className="cm-toggle">
            <input type="checkbox" checked={show.discovered} onChange={(e) => setShow({ ...show, discovered: e.target.checked })} />
            <svg width="26" height="8" aria-hidden="true"><line x1="0" y1="4" x2="26" y2="4" className="cm-edge discovered" /></svg> Discovered
          </label>
          <span className="segmented small" role="radiogroup" aria-label="Density">
            {DENSITY.map((d) => (
              <button key={d} role="radio" aria-checked={density === d} className={density === d ? 'on' : ''} onClick={() => setDensity(d)}>
                {d === 5 ? 'Few' : d === 10 ? 'Some' : 'Many'}
              </button>
            ))}
          </span>
          <button className="chip small" onClick={() => { setExpanded([start]); setSelected(start); setView({ x: 0, y: 0, k: 1 }); }}>
            Reset
          </button>
          <button className="icon-btn" onClick={() => openConnectionMap(null)} aria-label="Close connections">
            <CloseIcon />
          </button>
        </div>
      </header>
      {!startNode ? (
        <p className="empty-results">Add songs to My Library to see how they connect.</p>
      ) : (
        <svg
          ref={svgRef}
          className="cm-svg"
          viewBox={`${fit.x} ${fit.y} ${fit.w} ${fit.h}`}
          preserveAspectRatio="xMidYMid meet"
          onWheel={onWheel}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
        >
          <g transform={`translate(${cx} ${cy}) scale(${view.k}) translate(${view.x - cx} ${view.y - cy})`}>
            {shown.edges.map((e) => {
              const a = pos.get(e.a);
              const b = pos.get(e.b);
              if (!a || !b) return null;
              const hot = selected && (e.a === selected || e.b === selected);
              return <line key={`${e.a}|${e.b}|${e.kind}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className={`cm-edge ${e.kind}${hot ? ' hot' : ''}`}><title>{e.why}</title></line>;
            })}
            {shown.nodes.map((n) => {
              const p = pos.get(n.id)!;
              const r = n.kind === 'song' ? 7 : n.kind === 'artist' ? 11 : 9;
              const isSel = n.id === selected;
              const label = n.label.length > 22 ? n.label.slice(0, 21) + '…' : n.label;
              return (
                <g
                  key={n.id}
                  className={'cm-node' + (isSel ? ' sel' : '') + (expanded.includes(n.id) ? ' open' : '')}
                  transform={`translate(${p.x} ${p.y})`}
                  onClick={() => tapNode(n.id)}
                  onDoubleClick={() => expand(n.id)}
                  role="button"
                  tabIndex={0}
                  aria-label={`${KIND_LABEL[n.kind]}: ${n.label}`}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') expand(n.id);
                    if (e.key === ' ') {
                      e.preventDefault();
                      setSelected(n.id);
                    }
                  }}
                >
                  <circle r={20} className="cm-hit" />
                  {n.kind === 'song' ? <circle r={r} fill={nodeColor(n)} /> : <rect x={-r} y={-r} width={r * 2} height={r * 2} rx={n.kind === 'artist' ? r : 3} fill={nodeColor(n)} />}
                  <text y={r + 12} textAnchor="middle">{label}</text>
                </g>
              );
            })}
          </g>
        </svg>
      )}
      {sel && (
        <div className="cm-panel" aria-live="polite">
          <div>
            <span className="muted small">{KIND_LABEL[sel.kind]}</span>
            <strong>{sel.label}</strong>
            <span className="muted small">
              {(graph.adj.get(sel.id) ?? []).length} connection{(graph.adj.get(sel.id) ?? []).length === 1 ? '' : 's'}
            </span>
          </div>
          <div className="row-btns">
            {!expanded.includes(sel.id) && (
              <button className="pill-btn primary" onClick={() => expand(sel.id)}>
                Show its connections
              </button>
            )}
            <button className="pill-btn" onClick={() => { const ids = songsFor(sel); if (ids.length) playQueue(ids, sel.label); }} disabled={!songsFor(sel).length}>
              <PlayIcon width={14} height={14} /> Play
            </button>
            <button className="pill-btn" onClick={() => open(sel)}>
              Open
            </button>
            {sel.id !== start && (
              <button className="text-btn" onClick={() => openConnectionMap(sel.id)}>
                Start from here
              </button>
            )}
          </div>
          {selected && (
            <ul className="cm-why">
              {shown.nodes
                .filter((n) => n.id !== selected && why(n.id))
                .slice(0, 8)
                .map((n) => (
                  <li key={n.id}>
                    <button className="link-btn" onClick={() => setSelected(n.id)}>{n.label}</button> <span className="muted small">· {KIND_LABEL[n.kind].toLowerCase()} · {why(n.id)}</span>
                  </li>
                ))}
            </ul>
          )}
        </div>
      )}
      <p className="cm-hint muted small">
        {coarse
          ? 'Tap to select · tap twice to show a node’s connections · drag to move · pinch to zoom'
          : 'Click to select · double-click or Enter to show a node’s connections · drag to move · scroll to zoom'}
      </p>
    </section>
  );
}

/** Where the map starts for a song: the song if it's in My Library, else its artist if any of theirs is. */
export function mapStartFor(trackId: string): string | null {
  const s = getState();
  if (s.libraryIds.has(trackId)) return nodeId('song', trackId);
  const a = s.index?.get(trackId)?.artistName;
  if (a && [...s.libraryIds].some((id) => s.index?.get(id)?.artistName === a)) return nodeId('artist', a);
  return null;
}
