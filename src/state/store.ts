/**
 * Application state. A tiny observable store (no framework dependency) so
 * the render loop can read it directly every frame while React UI
 * subscribes via useSyncExternalStore.
 */
import { useSyncExternalStore } from 'react';
import { STARTER_LIBRARY } from '../data/seedTracks';
import type { LibraryEntry, MoodId, TrackId, WorldId } from '../data/types';
import { MOOD_BY_ID, moodPath, moodScore } from '../engine/moods';
import { recommend, type Recommendation } from '../engine/recommend';
import { CatalogIndex } from '../engine/world';
import { simulatedProvider } from '../services/catalogProvider';
import { dayPhase, type DayPhase } from '../services/context';
import { loadLibrary, loadLikes, loadPlaylistsRaw, loadSettings, saveLibrary, saveLikes, savePlaylists, saveSettings } from '../services/libraryRepo';
import { addTracks, createPlaylist, moveTrack, removeAt, renamePlaylist, sanitizePlaylists, type AddResult, type Playlist } from '../engine/playlists';
import { cycleRepeat, makeQueue, nextIndex, prevIndex, setShuffle, type QueueState, type RepeatMode } from '../engine/queue';

export type SearchScope = 'discover' | 'library';
export type DiscoveryDirection = 'balanced' | 'trending' | 'new';

export interface Settings {
  timeAtmosphere: boolean;
  /** Colour identity model (research comparison; see docs/RESEARCH.md). */
  colorModel: 'affect+acoustic' | 'affect';
  /** Gradient blending: chroma-preserving OKLab or plain OKLab. */
  blend: 'chroma' | 'oklab';
  reducedMotion: 'system' | 'reduce' | 'full';
  discoveryDirection: DiscoveryDirection;
  dismissedSuggestions: string[];
}

export interface PlayerState {
  trackId: TrackId | null;
  playing: boolean;
  position: number; // seconds
  /** Current play order (shuffled when shuffle is on). */
  queue: TrackId[];
  /** Order the user chose (playlist order, sonic path…). */
  base: TrackId[];
  /** Position of the current track in `queue` (playlists may repeat a track). */
  index: number;
  shuffle: boolean;
  repeat: RepeatMode;
  queueLabel: string;
  source: { kind: 'playlist'; id: string } | null;
  /** Set when a track cannot be previewed. */
  notice: string | null;
}

export interface AppState {
  status: 'loading' | 'ready' | 'error';
  error: string | null;
  index: CatalogIndex | null;
  library: LibraryEntry[];
  libraryIds: Set<TrackId>;
  world: WorldId;
  overlay: boolean;
  mood: MoodId | null;
  moodScores: Map<TrackId, number>;
  recommendations: Recommendation[];
  selectedId: TrackId | null;
  inspectId: TrackId | null;
  search: { open: boolean; scope: SearchScope; query: string };
  moodOpen: boolean;
  settingsOpen: boolean;
  player: PlayerState;
  settings: Settings;
  phase: DayPhase;
  toast: { id: number; text: string; action?: { label: string; run: () => void } } | null;
  /** Camera commands for the landscape (consumed by the render loop). */
  cameraCommand: { kind: 'fit' | 'focus'; id?: TrackId; nonce: number } | null;
  /** Last track added — the landscape gives it an arrival glow. */
  lastAdded: { id: TrackId; at: number } | null;
  plays: number;
  playlists: Playlist[];
  likes: Set<TrackId>;
  playlistsOpen: boolean;
  openPlaylistId: string | null;
  /** Non-null while the "Add to playlist" picker is open. */
  addToPlaylistIds: TrackId[] | null;
  nowPlayingOpen: boolean;
  /** Immersive visualizer: the landscape itself, around the playing track. */
  immersive: boolean;
  /** World to return to when the immersive view closes (if it switched). */
  immersiveReturnWorld: WorldId | null;
}

const DEFAULT_SETTINGS: Settings = {
  timeAtmosphere: true,
  colorModel: 'affect+acoustic',
  blend: 'chroma',
  reducedMotion: 'system',
  discoveryDirection: 'balanced',
  dismissedSuggestions: [],
};

type Listener = () => void;
const listeners = new Set<Listener>();

let state: AppState = {
  status: 'loading',
  error: null,
  index: null,
  library: [],
  libraryIds: new Set(),
  world: 'library',
  overlay: false,
  mood: null,
  moodScores: new Map(),
  recommendations: [],
  selectedId: null,
  inspectId: null,
  search: { open: false, scope: 'discover', query: '' },
  moodOpen: false,
  settingsOpen: false,
  player: { trackId: null, playing: false, position: 0, queue: [], base: [], index: 0, shuffle: false, repeat: 'off', queueLabel: '', source: null, notice: null },
  playlists: [],
  likes: new Set(loadLikes()),
  playlistsOpen: false,
  openPlaylistId: null,
  addToPlaylistIds: null,
  nowPlayingOpen: false,
  immersive: false,
  immersiveReturnWorld: null,
  settings: loadSettings(DEFAULT_SETTINGS),
  phase: dayPhase(),
  toast: null,
  cameraCommand: null,
  lastAdded: null,
  plays: 0,
};

export function getState(): AppState {
  return state;
}

function set(patch: Partial<AppState>) {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

export function subscribe(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useStore<T>(selector: (s: AppState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state));
}

let nonce = 0;
let toastTimer: number | undefined;

export function toast(text: string, action?: { label: string; run: () => void }) {
  window.clearTimeout(toastTimer);
  set({ toast: { id: ++nonce, text, action } });
  toastTimer = window.setTimeout(() => set({ toast: null }), action ? 5200 : 2600);
}

// ── derived data ──────────────────────────────────────────────────────────

function recomputeDerived(patch: Partial<AppState> = {}): Partial<AppState> {
  const s = { ...state, ...patch };
  if (!s.index) return patch;
  const mood = s.mood ? MOOD_BY_ID.get(s.mood) : undefined;
  const moodScores = new Map<TrackId, number>();
  if (mood) for (const id of s.index.allIds) moodScores.set(id, moodScore(mood, s.index.get(id)!.analysis));
  const recommendations = recommend(s.index, [...s.libraryIds], { mood: s.mood, direction: s.settings.discoveryDirection });
  return { ...patch, moodScores, recommendations };
}

// ── lifecycle ─────────────────────────────────────────────────────────────

export async function boot() {
  set({ status: 'loading', error: null });
  try {
    const catalog = await simulatedProvider.load();
    const snap = loadLibrary();
    const pinned = new Map(snap.entries.map((e) => [e.trackId, e.coords]));
    const index = new CatalogIndex(catalog, pinned);
    let library = snap.entries.filter((e) => catalog.tracks.has(e.trackId));
    if (!snap.initialized) {
      // First launch: seed a demo library so the personal landscape isn't empty.
      library = STARTER_LIBRARY.map((id, i) => entryFor(index, id, Date.now() - (STARTER_LIBRARY.length - i) * 60000));
      saveLibrary(library);
    }
    const libraryIds = new Set(library.map((e) => e.trackId));
    const known = (id: TrackId) => catalog.tracks.has(id);
    const playlists = sanitizePlaylists(loadPlaylistsRaw(), known);
    const likes = new Set([...state.likes].filter(known));
    set(recomputeDerived({ status: 'ready', index, library, libraryIds, playlists, likes, cameraCommand: { kind: 'fit', nonce: ++nonce } }));
  } catch (e) {
    set({ status: 'error', error: e instanceof Error ? e.message : String(e) });
  }
}

function entryFor(index: CatalogIndex, id: TrackId, addedAt = Date.now()): LibraryEntry {
  const v = index.get(id)!;
  return { trackId: id, addedAt, coords: { ...index.coords(id)! }, providerRef: v.track.providers[0] };
}

// ── library ───────────────────────────────────────────────────────────────

export function addToLibrary(id: TrackId) {
  const { index, libraryIds } = state;
  if (!index || !index.get(id)) return;
  if (libraryIds.has(id)) {
    toast('Already in My Library');
    return;
  }
  const library = [...state.library, entryFor(index, id)];
  saveLibrary(library);
  const v = index.get(id)!;
  set(recomputeDerived({ library, libraryIds: new Set(library.map((e) => e.trackId)), lastAdded: { id, at: performance.now() } }));
  toast(`Added “${v.track.title}” to My Library`, {
    label: 'See it',
    run: () => focusTrack(id, 'library'),
  });
}

export function removeFromLibrary(id: TrackId) {
  if (!state.libraryIds.has(id)) return;
  const removed = state.library.find((e) => e.trackId === id)!;
  const library = state.library.filter((e) => e.trackId !== id);
  saveLibrary(library);
  const v = state.index?.get(id);
  set(recomputeDerived({ library, libraryIds: new Set(library.map((e) => e.trackId)) }));
  toast(`Removed “${v?.track.title ?? 'track'}” from My Library`, {
    label: 'Undo',
    run: () => {
      if (state.libraryIds.has(id)) return;
      const lib = [...state.library, removed];
      saveLibrary(lib);
      set(recomputeDerived({ library: lib, libraryIds: new Set(lib.map((e) => e.trackId)) }));
    },
  });
}

export function resetDemoLibrary(empty = false) {
  const { index } = state;
  if (!index) return;
  const library = empty ? [] : STARTER_LIBRARY.map((id) => entryFor(index, id));
  saveLibrary(library);
  set(recomputeDerived({ library, libraryIds: new Set(library.map((e) => e.trackId)), cameraCommand: { kind: 'fit', nonce: ++nonce } }));
}

// ── worlds, overlay, mood ─────────────────────────────────────────────────

export function setWorld(world: WorldId) {
  if (world === state.world) return;
  set({ world, cameraCommand: { kind: 'fit', nonce: ++nonce }, search: { ...state.search, scope: world === 'library' ? 'library' : 'discover' } });
}

export function setOverlay(overlay: boolean) {
  set({ overlay });
  if (overlay) toast('Discovery overlay on — recommendations shimmer between your music');
}

export function setMood(mood: MoodId | null) {
  set(recomputeDerived({ mood, moodOpen: false }));
}

export function moodListeningPath(): TrackId[] {
  const { index, mood, moodScores, world } = state;
  if (!index || !mood) return [];
  const ids = world === 'library' ? [...state.libraryIds] : index.allIds;
  return moodPath(ids, moodScores, index.spatial.all());
}

// ── selection ─────────────────────────────────────────────────────────────

export function select(id: TrackId | null, opts: { play?: boolean } = {}) {
  set({ selectedId: id });
  if (id && opts.play !== false) loadTrack(id, { autoplay: true });
}

export function inspect(id: TrackId | null) {
  set({ inspectId: id, selectedId: id ?? state.selectedId });
}

/** Fly the camera to a track, switching worlds if it isn't visible in the current one. */
export function focusTrack(id: TrackId, world?: WorldId) {
  const target: WorldId = world ?? (state.world === 'library' && !state.libraryIds.has(id) && !state.overlay ? 'discover' : state.world);
  const patch: Partial<AppState> = { selectedId: id, cameraCommand: { kind: 'focus', id, nonce: ++nonce } };
  if (target !== state.world) patch.world = target;
  set(patch);
}

export function fitView() {
  set({ cameraCommand: { kind: 'fit', nonce: ++nonce } });
}

export function openSearch(open: boolean, scope?: SearchScope) {
  set({ search: { ...state.search, open, scope: scope ?? state.search.scope }, moodOpen: false, settingsOpen: false });
}

export function setSearch(patch: Partial<AppState['search']>) {
  set({ search: { ...state.search, ...patch } });
}

export function setPanel(panel: 'mood' | 'settings' | null) {
  set({ moodOpen: panel === 'mood', settingsOpen: panel === 'settings', search: { ...state.search, open: false } });
}

export function updateSettings(patch: Partial<Settings>) {
  const settings = { ...state.settings, ...patch };
  saveSettings(settings);
  set(recomputeDerived({ settings }));
}

export function dismissToast() {
  set({ toast: null });
}

// ── playback (SIMULATED) ──────────────────────────────────────────────────
// No audio is produced. Position advances on a timer so the UI states
// (play / pause / progress / next) can be exercised honestly.

let tickTimer: number | undefined;
let lastTick = 0;

function ensureTicker() {
  window.clearInterval(tickTimer);
  if (!state.player.playing) return;
  lastTick = performance.now();
  tickTimer = window.setInterval(() => {
    const now = performance.now();
    const dt = (now - lastTick) / 1000;
    lastTick = now;
    const p = state.player;
    const v = p.trackId ? state.index?.get(p.trackId) : undefined;
    if (!v || !p.playing) return;
    const position = p.position + dt;
    if (position >= v.track.durationSec) advance(true);
    else set({ player: { ...p, position } });
  }, 250);
}

function sonicPath(start: TrackId, ids: TrackId[]): TrackId[] {
  const index = state.index!;
  const coords = index.spatial.all();
  const path = [start];
  const left = new Set(ids.filter((x) => x !== start));
  while (left.size) {
    const c = coords.get(path[path.length - 1])!;
    let best: TrackId = start;
    let bd = Infinity;
    for (const x of left) {
      const p = coords.get(x)!;
      const d = Math.hypot(p.x - c.x, p.y - c.y);
      if (d < bd) {
        bd = d;
        best = x;
      }
    }
    path.push(best);
    left.delete(best);
  }
  return path;
}

function defaultQueue(id: TrackId): { queue: TrackId[]; label: string } {
  const { index } = state;
  if (!index) return { queue: [id], label: '' };
  if (state.libraryIds.has(id) && state.world === 'library') {
    // walk the library by sonic proximity, starting from the chosen track
    return { queue: sonicPath(id, [...state.libraryIds]), label: 'My Library · sonic path' };
  }
  // Discover: nearest neighbours in the wider catalog
  const v = index.get(id)!;
  const near = index.allIds
    .filter((x) => x !== id)
    .map((x) => ({ x, d: dist(index, id, x) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, 15)
    .map((e) => e.x);
  return { queue: [id, ...near], label: `Around ${v.track.title}` };
}

function dist(index: CatalogIndex, a: TrackId, b: TrackId) {
  const p = index.coords(a)!;
  const q = index.coords(b)!;
  return Math.hypot(p.x - q.x, p.y - q.y);
}

function queueOf(p: PlayerState): QueueState {
  return { base: p.base, order: p.queue, index: p.index, shuffle: p.shuffle, repeat: p.repeat };
}

const isPlayable = (id: TrackId) => !!state.index?.get(id)?.track.providers.some((p) => p.playback !== 'none');

/** Load the entry at `index` of the current play order. */
function loadAt(q: QueueState, index: number, autoplay: boolean, extra: Partial<PlayerState> = {}) {
  const id = q.order[index];
  const playable = isPlayable(id);
  set({
    player: {
      ...state.player,
      ...extra,
      trackId: id,
      base: q.base,
      queue: q.order,
      index,
      shuffle: q.shuffle,
      repeat: q.repeat,
      playing: autoplay && playable,
      position: 0,
      notice: playable ? null : 'Preview unavailable from this provider',
    },
    plays: state.plays + (autoplay && playable ? 1 : 0),
  });
  ensureTicker();
}

/**
 * Play a track. Without an explicit queue, a track already in the current
 * queue is played in place (so the queue/playlist keeps advancing);
 * otherwise a contextual queue is built (library sonic path, or neighbours).
 */
export function loadTrack(id: TrackId, opts: { autoplay?: boolean; queue?: TrackId[]; queueLabel?: string; startIndex?: number; source?: PlayerState['source'] } = {}) {
  const v = state.index?.get(id);
  if (!v) return;
  const p = state.player;
  if (!opts.queue) {
    const at = p.queue[p.index] === id ? p.index : p.queue.indexOf(id);
    if (at >= 0) {
      loadAt(queueOf(p), at, !!opts.autoplay);
      return;
    }
  }
  const q = opts.queue ? { queue: opts.queue, label: opts.queueLabel ?? '' } : defaultQueue(id);
  const start = opts.startIndex ?? Math.max(0, q.queue.indexOf(id));
  const queue = makeQueue(q.queue, start, p.shuffle, p.repeat);
  loadAt(queue, queue.index, !!opts.autoplay, { queueLabel: q.label, source: opts.source ?? null });
}

export function playQueue(ids: TrackId[], label: string, opts: { shuffle?: boolean; source?: PlayerState['source'] } = {}) {
  if (!ids.length) return;
  const p = state.player;
  const shuffle = opts.shuffle ?? p.shuffle;
  // shuffling a whole collection should not always start on its first track
  const start = shuffle ? Math.floor(Math.random() * ids.length) : 0;
  const q = makeQueue(ids, start, shuffle, p.repeat);
  loadAt(q, q.index, true, { queueLabel: label, source: opts.source ?? null });
  set({ selectedId: q.order[q.index] });
}

export function togglePlay() {
  const p = state.player;
  if (!p.trackId || !isPlayable(p.trackId)) return;
  set({ player: { ...p, playing: !p.playing } });
  ensureTicker();
}

export function seek(fraction: number) {
  const p = state.player;
  const v = p.trackId ? state.index?.get(p.trackId) : undefined;
  if (!v) return;
  set({ player: { ...p, position: Math.max(0, Math.min(1, fraction)) * v.track.durationSec } });
}

function advance(auto: boolean) {
  const p = state.player;
  if (!p.trackId) return;
  const q = queueOf(p);
  const i = nextIndex(q, auto);
  if (i === null) {
    set({ player: { ...p, playing: false, position: 0 } });
    ensureTicker();
    return;
  }
  loadAt(q, i, true);
  set({ selectedId: q.order[i] });
}

export function next() {
  advance(false);
}

export function prev() {
  const p = state.player;
  if (!p.trackId) return;
  if (p.position > 3) {
    set({ player: { ...p, position: 0 } });
    return;
  }
  const q = queueOf(p);
  const i = prevIndex(q);
  if (i === null) {
    set({ player: { ...p, position: 0 } });
    return;
  }
  loadAt(q, i, p.playing);
  set({ selectedId: q.order[i] });
}

/** Jump to a position in the current play order ("Up next"). */
export function playQueueIndex(i: number) {
  const q = queueOf(state.player);
  if (i < 0 || i >= q.order.length) return;
  loadAt(q, i, true);
}

export function toggleShuffle() {
  const p = state.player;
  const q = setShuffle(queueOf(p), !p.shuffle);
  set({ player: { ...p, base: q.base, queue: q.order, index: q.index, shuffle: q.shuffle } });
}

export function cyclePlayerRepeat() {
  const p = state.player;
  set({ player: { ...p, repeat: cycleRepeat(p.repeat) } });
}

// ── Now Playing ───────────────────────────────────────────────────────────

export function setNowPlaying(open: boolean) {
  if (open === state.nowPlayingOpen) return;
  if (open && !state.player.trackId) return;
  set({ nowPlayingOpen: open, moodOpen: false, settingsOpen: false, search: { ...state.search, open: false } });
}

/**
 * Immersive visualizer. Uses the same landscape renderer and colour
 * identities as the home gradient — one musical identity, two views.
 * Opened from Now Playing; closing it returns to Now Playing.
 */
export function setImmersive(on: boolean) {
  if (on === state.immersive) return;
  if (on) {
    const id = state.player.trackId;
    if (!id) return;
    // the playing track must be part of the visible landscape
    const needDiscover = state.world === 'library' && !state.libraryIds.has(id);
    set({
      immersive: true,
      nowPlayingOpen: false,
      immersiveReturnWorld: needDiscover ? 'library' : null,
      ...(needDiscover ? { world: 'discover' as WorldId } : {}),
      moodOpen: false,
      settingsOpen: false,
      inspectId: null,
      search: { ...state.search, open: false },
    });
  } else {
    const back = state.immersiveReturnWorld;
    set({ immersive: false, immersiveReturnWorld: null, nowPlayingOpen: true, ...(back ? { world: back } : {}) });
  }
}

// ── Likes ─────────────────────────────────────────────────────────────────

export function toggleLike(id: TrackId) {
  const likes = new Set(state.likes);
  const liked = !likes.has(id);
  if (liked) likes.add(id);
  else likes.delete(id);
  saveLikes([...likes]);
  set({ likes });
  toast(liked ? 'Added to Liked songs' : 'Removed from Liked songs');
}

// ── Playlists ─────────────────────────────────────────────────────────────

function commitPlaylists(playlists: Playlist[], patch: Partial<AppState> = {}) {
  savePlaylists(playlists);
  set({ playlists, ...patch });
  syncPlayingPlaylist();
}

/** If the playing playlist was edited, the queue follows its new order (current track keeps playing). */
function syncPlayingPlaylist() {
  const p = state.player;
  if (p.source?.kind !== 'playlist' || p.source.id === LIKED_ID || !p.trackId) return;
  const pl = state.playlists.find((x) => x.id === p.source!.id);
  if (!pl || pl.trackIds === p.base) return;
  const base = pl.trackIds;
  if (p.shuffle) {
    // keep the shuffled order, minus removed tracks, plus new ones at the end
    const order = p.queue.filter((id) => base.includes(id) || id === p.trackId);
    for (const id of base) if (!order.includes(id)) order.push(id);
    set({ player: { ...p, base, queue: order, index: Math.max(0, order.indexOf(p.trackId)) } });
    return;
  }
  const at = base.indexOf(p.trackId);
  if (at < 0) set({ player: { ...p, base, queue: [p.trackId, ...base], index: 0 } });
  else set({ player: { ...p, base, queue: base, index: at } });
}

/** Adding to a playlist also files the track in My Library (playlists organise the library). */
function ensureInLibrary(ids: TrackId[]): number {
  const { index } = state;
  if (!index) return 0;
  const missing = [...new Set(ids)].filter((id) => !state.libraryIds.has(id) && index.get(id));
  if (!missing.length) return 0;
  const library = [...state.library, ...missing.map((id) => entryFor(index, id))];
  saveLibrary(library);
  set(recomputeDerived({ library, libraryIds: new Set(library.map((e) => e.trackId)), lastAdded: { id: missing[0], at: performance.now() } }));
  return missing.length;
}

export function createPlaylistWith(name: string, ids: TrackId[] = []): Playlist {
  const p = createPlaylist(name, ids);
  const filed = ensureInLibrary(ids);
  commitPlaylists([...state.playlists, p]);
  toast(`Created “${p.name}”` + (ids.length ? ` with ${p.trackIds.length} song${p.trackIds.length === 1 ? '' : 's'}` : '') + (filed ? ` · ${filed} added to My Library` : ''));
  return p;
}

/**
 * Add tracks to a playlist. Duplicates are skipped and reported unless
 * `allowDuplicates` is true; the caller decides whether to ask the user.
 */
export function addToPlaylist(playlistId: string, ids: TrackId[], opts: { allowDuplicates?: boolean; quiet?: boolean } = {}): AddResult | null {
  const pl = state.playlists.find((p) => p.id === playlistId);
  if (!pl) return null;
  const res = addTracks(pl, ids, { allowDuplicates: opts.allowDuplicates });
  if (res.added.length) {
    const filed = ensureInLibrary(res.added);
    commitPlaylists(state.playlists.map((p) => (p.id === playlistId ? res.playlist : p)));
    if (!opts.quiet)
      toast(`Added ${res.added.length === 1 ? 'song' : res.added.length + ' songs'} to “${pl.name}”` + (res.duplicates.length && !opts.allowDuplicates ? ` · ${res.duplicates.length} already there` : '') + (filed ? ` · also in My Library` : ''));
  } else if (!opts.quiet) toast(`Already in “${pl.name}”`);
  return res;
}

export function removeFromPlaylistAt(playlistId: string, index: number) {
  const pl = state.playlists.find((p) => p.id === playlistId);
  if (!pl) return;
  const removedId = pl.trackIds[index];
  commitPlaylists(state.playlists.map((p) => (p.id === playlistId ? removeAt(p, index) : p)));
  const v = state.index?.get(removedId);
  toast(`Removed “${v?.track.title ?? 'song'}” from “${pl.name}”`, {
    label: 'Undo',
    run: () => {
      const cur = state.playlists.find((p) => p.id === playlistId);
      if (!cur) return;
      const trackIds = cur.trackIds.slice();
      trackIds.splice(Math.min(index, trackIds.length), 0, removedId);
      commitPlaylists(state.playlists.map((p) => (p.id === playlistId ? { ...cur, trackIds, updatedAt: Date.now() } : p)));
    },
  });
}

export function movePlaylistTrack(playlistId: string, from: number, to: number) {
  commitPlaylists(state.playlists.map((p) => (p.id === playlistId ? moveTrack(p, from, to) : p)));
}

export function renamePlaylistById(playlistId: string, name: string) {
  commitPlaylists(state.playlists.map((p) => (p.id === playlistId ? renamePlaylist(p, name) : p)));
}

export function deletePlaylist(playlistId: string) {
  const at = state.playlists.findIndex((p) => p.id === playlistId);
  if (at < 0) return;
  const removed = state.playlists[at];
  commitPlaylists(
    state.playlists.filter((p) => p.id !== playlistId),
    state.openPlaylistId === playlistId ? { openPlaylistId: null } : {},
  );
  toast(`Deleted “${removed.name}”`, {
    label: 'Undo',
    run: () => {
      const list = state.playlists.slice();
      list.splice(Math.min(at, list.length), 0, removed);
      commitPlaylists(list);
    },
  });
}

/** Play a playlist (or Liked songs) in order or shuffled; playback advances through it. */
export function playPlaylist(playlistId: string, opts: { shuffle?: boolean; startIndex?: number } = {}) {
  const pl = playlistId === LIKED_ID ? likedPlaylist() : state.playlists.find((p) => p.id === playlistId);
  if (!pl || !pl.trackIds.length) return;
  const p = state.player;
  const shuffle = opts.shuffle ?? p.shuffle;
  const start = opts.startIndex ?? (shuffle ? Math.floor(Math.random() * pl.trackIds.length) : 0);
  const q = makeQueue(pl.trackIds, start, shuffle, p.repeat);
  loadAt(q, q.index, true, { queueLabel: `Playlist · ${pl.name}`, source: { kind: 'playlist', id: playlistId } });
  set({ selectedId: q.order[q.index] });
}

export const LIKED_ID = 'liked';

/** "Liked songs" is a virtual playlist derived from likes (newest last). */
export function likedPlaylist(): Playlist {
  return { id: LIKED_ID, name: 'Liked songs', trackIds: [...state.likes], createdAt: 0, updatedAt: 0 };
}

export function setPlaylistsOpen(open: boolean, playlistId: string | null = null) {
  set({ playlistsOpen: open, openPlaylistId: open ? playlistId : null, moodOpen: false, settingsOpen: false, search: { ...state.search, open: false } });
}

export function openPlaylist(playlistId: string | null) {
  set({ openPlaylistId: playlistId });
}

/** Tracks waiting for the "Add to playlist" picker (one or many). */
export function requestAddToPlaylist(ids: TrackId[]) {
  if (ids.length) set({ addToPlaylistIds: ids });
}

export function closeAddToPlaylist() {
  set({ addToPlaylistIds: null });
}

/** Re-evaluate day phase periodically (cheap; no permissions). */
export function startClock() {
  window.setInterval(() => {
    const phase = dayPhase();
    if (phase !== state.phase) set({ phase });
  }, 60_000);
}
