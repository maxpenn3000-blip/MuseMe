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
import { loadLibrary, loadSettings, saveLibrary, saveSettings } from '../services/libraryRepo';

export type SearchScope = 'discover' | 'library';
export type DiscoveryDirection = 'balanced' | 'trending' | 'new';

export interface Settings {
  timeAtmosphere: boolean;
  reducedMotion: 'system' | 'reduce' | 'full';
  discoveryDirection: DiscoveryDirection;
  dismissedSuggestions: string[];
}

export interface PlayerState {
  trackId: TrackId | null;
  playing: boolean;
  position: number; // seconds
  queue: TrackId[];
  queueLabel: string;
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
}

const DEFAULT_SETTINGS: Settings = {
  timeAtmosphere: true,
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
  player: { trackId: null, playing: false, position: 0, queue: [], queueLabel: '', notice: null },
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
    set(recomputeDerived({ status: 'ready', index, library, libraryIds, cameraCommand: { kind: 'fit', nonce: ++nonce } }));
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
    if (position >= v.track.durationSec) next();
    else set({ player: { ...p, position } });
  }, 250);
}

function defaultQueue(id: TrackId): { queue: TrackId[]; label: string } {
  const { index } = state;
  if (!index) return { queue: [id], label: '' };
  if (state.libraryIds.has(id) && state.world === 'library') {
    // walk the library by sonic proximity, starting from the chosen track
    const ids = [...state.libraryIds];
    const coords = index.spatial.all();
    const path = [id];
    const left = new Set(ids.filter((x) => x !== id));
    while (left.size) {
      const c = coords.get(path[path.length - 1])!;
      let best: TrackId = id;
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
    return { queue: path, label: 'My Library · sonic path' };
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

export function loadTrack(id: TrackId, opts: { autoplay?: boolean; queue?: TrackId[]; queueLabel?: string } = {}) {
  const v = state.index?.get(id);
  if (!v) return;
  const inQueue = state.player.queue.includes(id);
  const q = opts.queue ? { queue: opts.queue, label: opts.queueLabel ?? '' } : inQueue ? { queue: state.player.queue, label: state.player.queueLabel } : defaultQueue(id);
  const playable = v.track.providers.some((p) => p.playback !== 'none');
  set({
    player: {
      trackId: id,
      playing: !!opts.autoplay && playable,
      position: 0,
      queue: q.queue,
      queueLabel: q.label,
      notice: playable ? null : 'Preview unavailable from this provider',
    },
    plays: state.plays + (opts.autoplay && playable ? 1 : 0),
  });
  ensureTicker();
}

export function playQueue(ids: TrackId[], label: string) {
  if (!ids.length) return;
  loadTrack(ids[0], { autoplay: true, queue: ids, queueLabel: label });
  set({ selectedId: ids[0] });
}

export function togglePlay() {
  const p = state.player;
  if (!p.trackId) return;
  const v = state.index?.get(p.trackId);
  if (!v || !v.track.providers.some((x) => x.playback !== 'none')) return;
  set({ player: { ...p, playing: !p.playing } });
  ensureTicker();
}

export function seek(fraction: number) {
  const p = state.player;
  const v = p.trackId ? state.index?.get(p.trackId) : undefined;
  if (!v) return;
  set({ player: { ...p, position: Math.max(0, Math.min(1, fraction)) * v.track.durationSec } });
}

export function next() {
  const p = state.player;
  if (!p.trackId) return;
  const i = p.queue.indexOf(p.trackId);
  const nextId = p.queue[i + 1];
  if (!nextId) {
    set({ player: { ...p, playing: false, position: 0 } });
    ensureTicker();
    return;
  }
  loadTrack(nextId, { autoplay: true });
  set({ selectedId: nextId });
}

export function prev() {
  const p = state.player;
  if (!p.trackId) return;
  if (p.position > 3) {
    set({ player: { ...p, position: 0 } });
    return;
  }
  const i = p.queue.indexOf(p.trackId);
  const prevId = p.queue[i - 1];
  if (!prevId) {
    set({ player: { ...p, position: 0 } });
    return;
  }
  loadTrack(prevId, { autoplay: p.playing });
  set({ selectedId: prevId });
}

/** Re-evaluate day phase periodically (cheap; no permissions). */
export function startClock() {
  window.setInterval(() => {
    const phase = dayPhase();
    if (phase !== state.phase) set({ phase });
  }, 60_000);
}
