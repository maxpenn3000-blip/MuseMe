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
import { buildUpNext, type UpNextMix } from '../engine/upNext';
import { CatalogIndex } from '../engine/world';
import { demoMode, realDiscoverProvider, simulatedProvider } from '../services/catalogProvider';
import { dayPhase, type DayPhase } from '../services/context';
import { loadLibrary, loadLikes, loadPlaylistsRaw, loadSettings, saveLibrary, saveLikes, savePlaylists, saveSettings } from '../services/libraryRepo';
import { addTracks, createPlaylist, moveTrack, removeAt, renamePlaylist, sanitizePlaylists, type AddResult, type Playlist } from '../engine/playlists';
import { cycleRepeat, makeQueue, nextIndex, prevIndex, setShuffle, type QueueState, type RepeatMode } from '../engine/queue';
import type { AudioAnalysis, Catalog } from '../data/types';
import { betterMeasurement } from '../services/measuredAnalysis';
import type { Population } from '../engine/calibration';
import { analyseSong, unanalysed } from '../services/acousticbrainz';
import { analysisFromFacts, consensus, FACT_SOURCE_LABEL, gatherFacts, readingFromAnalysis, type SongFacts } from '../services/songFacts';
import { clipOf, isYouTubeTrack, loadUserTracks, mergeUserTracks, saveUserTracks, staleRecords, trackIdForChapter, trackIdForVideo, type UserTrackRecord } from '../services/userTracks';
import * as T from '../engine/tags';
import { moodTagByName, refineWithMoods, suggestMoods } from '../engine/moodTags';
import { filterKey, type LibraryFilter, type MatchMode } from '../engine/libraryFilter';
import { artistKey, fetchArtistProfile, fetchSongProfile, isStale, loadProfiles, saveProfiles, type ArtistProfile, type SongProfile } from '../services/profiles';
import { METADATA_MAX_AGE_MS, oEmbed, parseMusicTitle, parseYouTubeLinks, playlistVideoIds, videosDetails, YouTubeError, type YouTubeVideo } from '../services/youtube';

export type SearchScope = 'discover' | 'library';
export type LibrarySection = 'all' | 'playlists' | 'liked' | 'albums' | 'artists' | 'tags' | 'collections';
export type DiscoveryDirection = 'balanced' | 'trending' | 'new';

export interface Settings {
  timeAtmosphere: boolean;
  /** Colour identity model (research comparison; see docs/RESEARCH.md). */
  colorModel: 'affect+acoustic' | 'affect';
  /** Gradient blending: chroma-preserving OKLab or plain OKLab. */
  blend: 'chroma' | 'oklab';
  /** The user's own YouTube Data API key — stored only in this browser. */
  youtubeApiKey: string;
  /** The user's own Anthropic API key (song descriptions when Wikipedia has none) — stored only in this browser. */
  anthropicApiKey: string;
  /** The user's own GetSongBPM key (tempo / key lookups) — stored only in this browser. */
  getSongBpmKey: string;
  /** Show how songs were identified and measured (sources, confidence, lookups). Off: the interface shows music only. */
  showDetails: boolean;
  /** Up Next: more of the artist, balanced, or more discovery. */
  upNextMix: UpNextMix;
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
  /** Incremented on every user seek, so a real player knows to jump. */
  seekNonce: number;
  /** Why each Up Next song was chosen ("More by Tems"…), for queues the app built. */
  reasons?: Record<TrackId, string>;
  /** The app built this queue (Up Next): it keeps going when it runs out. */
  auto?: boolean;
}

export interface ImportItem {
  key: string;
  label: string;
  status: 'fetching' | 'analysing' | 'done' | 'unanalysed' | 'error';
  message?: string;
  trackId?: TrackId;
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
  /** The Library sheet (sections: all music, playlists, liked, albums, artists, tags, collections). */
  playlistsOpen: boolean;
  openPlaylistId: string | null;
  librarySection: LibrarySection;
  /** An album, artist, tag or collection opened inside its section. */
  libraryDetail: string | null;
  libraryFilters: LibraryFilter[];
  libraryMatch: MatchMode;
  libraryQuery: string;
  /** Non-null while the "Add to playlist" picker is open. */
  addToPlaylistIds: TrackId[] | null;
  nowPlayingOpen: boolean;
  /** Songs brought in from YouTube (persisted). */
  userTracks: UserTrackRecord[];
  /** Progress of the current / last import, for the Add music sheet. */
  imports: ImportItem[];
  /** Immersive visualizer: the landscape itself, around the playing track. */
  immersive: boolean;
  /** World to return to when the immersive view closes (if it switched). */
  immersiveReturnWorld: WorldId | null;
  /** Zen: in the immersive view, hide everything but the landscape and the player. */
  zen: boolean;
  /** The Music Connection Map, open from this node (null: closed). */
  mapStart: string | null;
  /** Your tags and collections (engine/tags.ts), saved as tags:v1. */
  tags: T.TagState;
  /** Bumped when a music profile arrives (profiles live outside the state; see artistProfileOf). */
  profilesRev: number;
}

const DEFAULT_SETTINGS: Settings = {
  timeAtmosphere: true,
  colorModel: 'affect+acoustic',
  blend: 'chroma',
  youtubeApiKey: '',
  anthropicApiKey: '',
  getSongBpmKey: '',
  showDetails: false,
  upNextMix: 'balanced',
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
  player: { trackId: null, playing: false, position: 0, queue: [], base: [], index: 0, shuffle: false, repeat: 'off', queueLabel: '', source: null, notice: null, seekNonce: 0 },
  userTracks: [],
  imports: [],
  playlists: [],
  likes: new Set(loadLikes()),
  playlistsOpen: false,
  openPlaylistId: null,
  librarySection: 'all',
  libraryDetail: null,
  libraryFilters: [],
  libraryMatch: 'all',
  libraryQuery: '',
  addToPlaylistIds: null,
  nowPlayingOpen: false,
  immersive: false,
  immersiveReturnWorld: null,
  zen: false,
  settings: loadSettings(DEFAULT_SETTINGS),
  phase: dayPhase(),
  toast: null,
  cameraCommand: null,
  lastAdded: null,
  plays: 0,
  profilesRev: 0,
  mapStart: null,
  tags: loadTags(),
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
  if (mood) {
    const tagged = new Set<TrackId>();
    const tag = s.tags.tags.find((t) => t.category === 'mood' && moodTagByName(t.name)?.id === mood.id);
    if (tag) for (const it of T.itemsWith(s.tags, tag.id)) if (it.kind === 'song') tagged.add(it.ref);
    for (const id of s.index.allIds) moodScores.set(id, tagged.has(id) ? 1 : moodScore(mood, measuredBeforeMoods.get(id) ?? s.index.get(id)!.analysis));
  }
  const recommendations = recommend(s.index, [...s.libraryIds], { mood: s.mood, direction: s.settings.discoveryDirection });
  return { ...patch, moodScores, recommendations };
}

// ── lifecycle ─────────────────────────────────────────────────────────────

const USER_LAYOUT_KEY = 'sonic-landscape:user-layout:v3';
function readFlag(k: string) {
  try {
    return localStorage.getItem(k) === '1';
  } catch {
    return true;
  }
}
function writeFlag(k: string) {
  try {
    localStorage.setItem(k, '1');
  } catch {
    /* private mode: try again next time */
  }
}

export async function boot() {
  set({ status: 'loading', error: null });
  try {
    const demo = demoMode();
    if (demo) baseCatalog = await simulatedProvider.load();
    else
      try {
        const real = (await realDiscoverProvider.load()) as Catalog & { population?: Population | null };
        baseCatalog = real;
        basePopulation = real.population ?? null;
      } catch (e) {
        // never strand the app: fall back to an empty Discover with an explanation
        baseCatalog = { tracks: new Map(), artists: new Map(), albums: new Map(), analyses: new Map(), relationships: [], order: [] };
        queueMicrotask(() => toast(`Discover couldn’t load: ${e instanceof Error ? e.message : String(e)}`));
      }
    const userTracks = loadUserTracks();
    const catalog = composeCatalog(userTracks);
    const snap = loadLibrary();
    // Layout v3 places songs by how they sound (the sound map): place your songs once more, then pin again.
    const relayout = !readFlag(USER_LAYOUT_KEY);
    const isOwn = (id: TrackId) => id.startsWith('yt:') || (!!catalog.soundMap && id.startsWith('lb:'));
    const pinned = new Map(snap.entries.filter((e) => !(relayout && isOwn(e.trackId))).map((e) => [e.trackId, e.coords]));
    const index = new CatalogIndex(catalog, pinned);
    let library = snap.entries.filter((e) => catalog.tracks.has(e.trackId));
    if (relayout) {
      library = library.map((e) => (isOwn(e.trackId) ? { ...e, coords: { ...index.coords(e.trackId)! } } : e));
      if (snap.initialized) saveLibrary(library);
      writeFlag(USER_LAYOUT_KEY);
    }
    if (!snap.initialized && demo) {
      // Demo mode, first launch: seed a demo library so the personal landscape isn't empty.
      library = STARTER_LIBRARY.map((id, i) => entryFor(index, id, Date.now() - (STARTER_LIBRARY.length - i) * 60000));
      saveLibrary(library);
    }
    const libraryIds = new Set(library.map((e) => e.trackId));
    const known = (id: TrackId) => catalog.tracks.has(id);
    const playlists = sanitizePlaylists(loadPlaylistsRaw(), known);
    const likes = new Set([...state.likes].filter(known));
    set(recomputeDerived({ status: 'ready', index, library, libraryIds, playlists, likes, userTracks, cameraCommand: { kind: 'fit', nonce: ++nonce } }));
    void maintainUserTracks();
  } catch (e) {
    set({ status: 'error', error: e instanceof Error ? e.message : String(e) });
  }
}

// ── real music (YouTube + AcousticBrainz) ─────────────────────────────────

let baseCatalog: Catalog | null = null;
/** Real Discover songs: what measured values are ranked against (engine/calibration.ts). */
let basePopulation: Population | null = null;

/** The simulated catalog plus the user's own songs, in a stable order. */
function composeCatalog(userTracks: UserTrackRecord[]): Catalog {
  const b = baseCatalog!;
  const c: Catalog = {
    tracks: new Map(b.tracks),
    artists: new Map(b.artists),
    albums: new Map(b.albums),
    analyses: new Map(b.analyses),
    relationships: b.relationships,
    order: [...b.order],
    soundMap: b.soundMap,
  };
  return applyMoodTags(mergeUserTracks(c, userTracks, basePopulation));
}

/** Measured analyses of songs whose colour your mood tags refined (mood suggestions read these). */
const measuredBeforeMoods = new Map<TrackId, AudioAnalysis>();

/** Your mood tags per song: on the song itself, or on its artist. */
function moodTagsBySong(c: Catalog, tags: T.TagState): Map<TrackId, string[]> {
  const out = new Map<TrackId, string[]>();
  const moodTags = new Map(tags.tags.filter((t) => t.category === 'mood' && moodTagByName(t.name)).map((t) => [t.id, t.name]));
  if (!moodTags.size) return out;
  const byArtist = new Map<string, string[]>();
  for (const a of tags.assignments) {
    const name = moodTags.get(a.tagId);
    if (!name) continue;
    if (a.kind === 'song') out.set(a.ref, [...(out.get(a.ref) ?? []), name]);
    else if (a.kind === 'artist') byArtist.set(a.ref, [...(byArtist.get(a.ref) ?? []), name]);
  }
  if (byArtist.size)
    for (const [id, t] of c.tracks) {
      const names = byArtist.get(c.artists.get(t.artistIds[0])?.name ?? '');
      if (names) out.set(id, [...new Set([...(out.get(id) ?? []), ...names])]);
    }
  return out;
}

function applyMoodTags(c: Catalog): Catalog {
  measuredBeforeMoods.clear();
  for (const [id, names] of moodTagsBySong(c, state.tags)) {
    const a = c.analyses.get(id);
    if (!a) continue;
    measuredBeforeMoods.set(id, a);
    c.analyses.set(id, refineWithMoods(a, names));
  }
  return c;
}
const moodSignature = (tags: T.TagState) => {
  const ids = new Set(tags.tags.filter((t) => t.category === 'mood' && moodTagByName(t.name)).map((t) => t.id + ':' + t.name));
  return tags.assignments
    .map((a) => tags.tags.find((t) => t.id === a.tagId))
    .map((t, i) => (t && ids.has(t.id + ':' + t.name) ? `${t.name}>${tags.assignments[i].kind}:${tags.assignments[i].ref}` : ''))
    .filter(Boolean)
    .sort()
    .join('|');
};
let moodRebuild: number | undefined;

/**
 * Rebuild the index after user tracks change. Library coordinates stay
 * pinned (nothing the user owns moves), except for tracks listed in
 * `replace`, whose analysis just changed and must be placed again.
 */
function rebuildWith(userTracks: UserTrackRecord[], replace: TrackId[] = []) {
  saveUserTracks(userTracks);
  const redo = new Set(replace);
  const pinned = new Map(state.library.filter((e) => !redo.has(e.trackId)).map((e) => [e.trackId, e.coords]));
  const index = new CatalogIndex(composeCatalog(userTracks), pinned);
  const known = new Set(index.allIds);
  const library = state.library.filter((e) => known.has(e.trackId)).map((e) => (redo.has(e.trackId) ? { ...e, coords: { ...index.coords(e.trackId)! } } : e));
  if (redo.size || library.length !== state.library.length) saveLibrary(library);
  set(recomputeDerived({ index, userTracks, library, libraryIds: new Set(library.map((e) => e.trackId)) }));
}

function setImport(key: string, patch: Partial<ImportItem>) {
  const imports = state.imports.map((it) => (it.key === key ? { ...it, ...patch } : it));
  set({ imports });
}


const videoMeta = async (ids: string[]): Promise<Map<string, YouTubeVideo | YouTubeError>> => {
  const key = state.settings.youtubeApiKey.trim();
  const out = new Map<string, YouTubeVideo | YouTubeError>();
  if (key) {
    try {
      const found = await videosDetails(ids, key);
      for (const id of ids) out.set(id, found.get(id) ?? new YouTubeError('Video not found or private.', 'not-found'));
      return out;
    } catch (e) {
      if (!(e instanceof YouTubeError) || e.kind === 'network') throw e;
      // bad key / quota: fall back to keyless metadata, and say why
      toast(e.message);
    }
  }
  for (const id of ids) {
    try {
      out.set(id, await oEmbed(id));
    } catch (e) {
      out.set(id, e instanceof YouTubeError ? e : new YouTubeError(String(e), 'network'));
    }
  }
  return out;
};

/**
 * Play songs from YouTube (links, search results, playlists). Listening is
 * not saving: unless `save` is set, nothing is added to My Library and no
 * playlist is made. The songs still become known here (so they can play and
 * be analysed in the background); saving is an explicit action.
 *   save: file the songs in My Library
 *   asPlaylist: also keep a YouTube playlist as a playlist here (explicit)
 */
export async function importFromYouTube(text: string, opts: { play?: boolean; save?: boolean; asPlaylist?: boolean } = {}): Promise<void> {
  const parsed = parseYouTubeLinks(text);
  const key = state.settings.youtubeApiKey.trim();
  const save = !!opts.save;
  const items: ImportItem[] = [];
  const problems: string[] = [];
  for (const u of parsed.unrecognised) problems.push(`“${u}” isn’t a YouTube link`);
  let videoIds = [...parsed.videoIds];
  const groups: { id: string; title: string; ids: string[] }[] = [];
  for (const pl of parsed.playlistIds) {
    if (!key) {
      problems.push('Playlists need your YouTube API key (Settings)');
      continue;
    }
    try {
      const { title, ids } = await playlistVideoIds(pl, key);
      groups.push({ id: pl, title: title || 'YouTube playlist', ids });
      for (const id of ids) if (!videoIds.includes(id)) videoIds.push(id);
    } catch (e) {
      problems.push(e instanceof Error ? e.message : String(e));
    }
  }
  if (problems.length) toast(problems.join(' · '));
  const whole = state.userTracks.filter((r) => !r.clip);
  const known = new Set(whole.map((r) => r.video.videoId));
  const fileInLibrary = (tids: TrackId[]) => {
    const missing = tids.filter((t) => !state.libraryIds.has(t) && state.index?.get(t));
    if (!missing.length) return 0;
    const lib = [...state.library, ...missing.map((t) => entryFor(state.index!, t))];
    saveLibrary(lib);
    set(recomputeDerived({ library: lib, libraryIds: new Set(lib.map((e) => e.trackId)), lastAdded: { id: missing[missing.length - 1], at: performance.now() } }));
    return missing.length;
  };
  const allTids = () => videoIds.map(trackIdForVideo).filter((t) => state.index?.get(t));
  const finish = () => {
    const tids = allTids();
    if (save) {
      const n = fileInLibrary(tids);
      const title = n === 1 ? state.index?.get(tids.find((t) => state.libraryIds.has(t))!)?.track.title : '';
      if (n) toast(n === 1 && title ? `Added “${title}” to My Library` : `Added ${n} songs to My Library`);
      else if (tids.length) toast(tids.length === 1 ? 'Already in My Library' : 'Already in My Library');
    }
    if (opts.asPlaylist)
      for (const g of groups) {
        const ids = g.ids.map(trackIdForVideo).filter((t) => state.index?.get(t));
        if (ids.length && !state.playlists.some((p) => p.name === g.title)) createPlaylistWith(g.title, ids);
      }
    if (!opts.play || !tids.length) return;
    if (groups.length) {
      const first = groups[0].ids.map(trackIdForVideo).filter((t) => state.index?.get(t));
      playQueue(first, groups[0].title);
      if (!save) toast(`Playing “${groups[0].title}”`, { label: 'Add all to My Library', run: () => fileInLibrary(first) && toast(`Added ${first.length} songs to My Library`) });
    } else {
      if (tids.length > 1) playQueue(tids, 'From YouTube');
      else loadTrack(tids[0], { autoplay: true });
    }
  };
  const fresh = videoIds.filter((id) => !known.has(id));
  if (save) for (const id of fresh) items.push({ key: 'v:' + id, label: id, status: 'fetching' });
  if (items.length) set({ imports: [...items, ...state.imports.filter((i) => !items.some((n) => n.key === i.key))] });
  if (!fresh.length) return finish();

  let meta: Map<string, YouTubeVideo | YouTubeError>;
  try {
    meta = await videoMeta(fresh);
  } catch {
    for (const id of fresh) setImport('v:' + id, { status: 'error', message: 'Could not reach YouTube.' });
    if (!save) toast('Could not reach YouTube.');
    return;
  }
  const added: UserTrackRecord[] = [];
  for (const id of fresh) {
    const m = meta.get(id)!;
    if (m instanceof YouTubeError) {
      setImport('v:' + id, { status: 'error', message: m.message });
      if (!save && fresh.length === 1) toast(m.message);
      continue;
    }
    const { artist, title } = parseMusicTitle(m.rawTitle, m.channel);
    const tid = trackIdForVideo(id);
    added.push({ id: tid, video: m, artist, title, analysis: unanalysed(tid, 'Looking up audio analysis…'), addedAt: Date.now(), status: 'pending' });
    setImport('v:' + id, { label: `${title} — ${artist}`, status: 'analysing', trackId: tid });
  }
  if (added.length) rebuildWith([...state.userTracks, ...added]);
  finish();
  // the music intelligence works in the background, whether or not the songs were saved
  for (const r of added) await analyseRecord(r.id);
}

const importKey = (r: UserTrackRecord) => (r.clip ? 'c:' + r.id : 'v:' + r.video.videoId);

/**
 * Look up a video's chapters once (1 quota unit), for songs added before
 * chapters were read, or added without a key.
 */
export async function ensureChapters(id: TrackId): Promise<void> {
  const r = state.userTracks.find((x) => x.id === id);
  const key = state.settings.youtubeApiKey.trim();
  if (!r || r.clip || r.video.chapters !== undefined || !key || chapterLookups.has(id)) return;
  chapterLookups.add(id);
  try {
    const d = (await videosDetails([r.video.videoId], key)).get(r.video.videoId);
    updateVideoMeta(id, { chapters: d?.chapters ?? [], ...(d?.durationSec ? { durationSec: d.durationSec } : {}) });
  } catch {
    chapterLookups.delete(id); // try again later
  }
}
const chapterLookups = new Set<TrackId>();

/**
 * Turn a long video's chapters into songs of their own (each plays just its
 * part of the video), file them in My Library and in a playlist named after
 * the video, then look each one up for analysis.
 */
export async function addChapterSongs(id: TrackId): Promise<void> {
  const r = state.userTracks.find((x) => x.id === id);
  const chapters = r?.video.chapters ?? [];
  const total = r?.video.durationSec ?? state.index?.get(id)?.track.durationSec ?? 0;
  if (!r || r.clip || !chapters.length || !total) return;
  const have = new Set(state.userTracks.map((x) => x.id));
  const now = Date.now();
  const parts: UserTrackRecord[] = chapters.map((c, i) => {
    const end = i + 1 < chapters.length ? chapters[i + 1].start : total;
    const tid = trackIdForChapter(r.video.videoId, c.start);
    return { id: tid, video: r.video, artist: r.artist, title: c.title, analysis: unanalysed(tid, 'Looking up audio analysis…'), addedAt: now + i, status: 'pending' as const, clip: { start: c.start, end, parentId: r.id } };
  });
  const added = parts.filter((p) => !have.has(p.id));
  if (added.length) rebuildWith([...state.userTracks, ...added]);
  const lib = [...state.library];
  for (const p of added) if (!state.libraryIds.has(p.id)) lib.push(entryFor(state.index!, p.id));
  saveLibrary(lib);
  set(recomputeDerived({ library: lib, libraryIds: new Set(lib.map((e) => e.trackId)), lastAdded: added.length ? { id: added[0].id, at: performance.now() } : state.lastAdded }));
  const ids = parts.map((p) => p.id);
  const name = r.title;
  const existingList = state.playlists.find((p) => p.name === name);
  if (existingList) addToPlaylist(existingList.id, ids, { quiet: true });
  else createPlaylistWith(name, ids);
  if (!added.length) toast(`The ${parts.length} parts of “${r.title}” are already in My Library`);
  set({ imports: [...added.map((p) => ({ key: importKey(p), label: `${p.title} — ${p.artist}`, status: 'analysing' as const, trackId: p.id })), ...state.imports] });
  for (const p of added) await analyseRecord(p.id);
}

async function analyseRecord(id: TrackId) {
  const r = state.userTracks.find((x) => x.id === id);
  if (!r) return;
  const analysis = await analyseSong(id, r.title, r.artist);
  // tempo / key from public sources too, kept when they agree
  let facts: SongFacts | undefined;
  try {
    const dur = r.clip ? r.clip.end - r.clip.start : r.video.durationSec;
    facts = await gatherFacts({ title: r.title, artist: r.artist, durationSec: dur, existing: analysis, measured: r.measured, getSongBpmKey: state.settings.getSongBpmKey.trim() });
  } catch {
    facts = undefined;
  }
  const now = state.userTracks.find((x) => x.id === id);
  if (!now) return; // removed meanwhile
  // never replace a measurement from your PC with "unanalysed"; public facts fill a gap
  let use = analysis.source === 'none' && now.measured ? now.measured : analysis;
  const fromFacts = use.source === 'none' && facts ? analysisFromFacts(id, facts) : null;
  if (fromFacts) use = fromFacts;
  rebuildWith(
    state.userTracks.map((x) => (x.id === id ? { ...x, analysis: use, status: 'ready' as const, ...(facts ? { facts } : {}) } : x)),
    [id],
  );
  const ok = use.source !== 'none';
  const bpm = facts?.consensus.bpm;
  const factText = bpm ? ` · ${Math.round(bpm.value)} BPM (${bpm.sources.map((s) => FACT_SOURCE_LABEL[s]).join(', ')}${bpm.agreed ? ' agree' : ', one source'})` : '';
  setImport(importKey(r), {
    status: ok ? 'done' : 'unanalysed',
    message: use.source === 'acousticbrainz'
      ? 'Colour from AcousticBrainz measurements' + factText
      : use.source === 'facts'
      ? 'Placed from public tempo / key data' + factText
      : use.source === 'measured'
      ? 'Colour from your PC’s measurement'
      : analysis.provenance?.kind === 'none' ? analysis.provenance.reason : 'Not analysed',
  });
}

/** Try the analysis again (e.g. after a network error, or after editing the title). */
export async function retryAnalysis(id: TrackId, edit?: { title: string; artist: string }) {
  const r = state.userTracks.find((x) => x.id === id);
  if (!r) return;
  if (edit) rebuildWith(state.userTracks.map((x) => (x.id === id ? { ...x, title: edit.title.trim() || x.title, artist: edit.artist.trim() || x.artist } : x)));
  set({ imports: [{ key: importKey(r), label: `${edit?.title ?? r.title} — ${edit?.artist ?? r.artist}`, status: 'analysing', trackId: id }, ...state.imports.filter((i) => i.key !== importKey(r))] });
  await analyseRecord(id);
}

/**
 * Sonic Listener measured a song you played here. Grey (unanalysed) songs
 * take the measurement as their analysis and move to their place; songs with
 * AcousticBrainz data keep it and store the measurement alongside.
 * Returns what happened, for tests and the toast.
 */
export function applyMeasurement(id: TrackId, measured: AudioAnalysis): 'placed' | 'refined' | 'kept' | 'ignored' {
  const r = state.userTracks.find((x) => x.id === id);
  if (!r || r.status === 'pending' || !betterMeasurement(r.measured, measured)) return 'ignored';
  const takes = r.analysis.source === 'none' || r.analysis.source === 'measured' || r.analysis.source === 'facts';
  const outcome = !takes ? 'kept' : r.analysis.source === 'none' ? 'placed' : 'refined';
  // the measurement is one more voice in the tempo / key agreement
  const facts = r.facts
    ? (() => {
        const readings = [...r.facts.readings.filter((x) => x.source !== 'listener'), readingFromAnalysis(measured)!];
        return { readings, consensus: consensus(readings), checkedAt: r.facts.checkedAt };
      })()
    : undefined;
  rebuildWith(
    state.userTracks.map((x) => (x.id === id ? { ...x, measured, analysis: takes ? measured : x.analysis, ...(facts ? { facts } : {}) } : x)),
    takes ? [id] : [],
  );
  const names = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
  const what = `${Math.round(measured.bpm)} BPM · ${names[measured.key]} ${measured.mode}`;
  if (!state.settings.showDetails) {
    /* quietly: the song simply gets its colour and place */
  } else if (outcome === 'placed') toast(`Measured “${r.title}” on your PC (${what}) — it now has its own colour and place`, { label: 'Show', run: () => focusTrack(id) });
  else if (outcome === 'refined') toast(`Updated “${r.title}” with a longer measurement (${what})`);
  return outcome;
}

/** Forget a YouTube song completely (library, playlists, likes, stored metadata). */
export function removeUserTrack(id: TrackId) {
  if (!state.userTracks.some((r) => r.id === id)) return;
  if (state.player.trackId === id) set({ player: { ...state.player, trackId: null, playing: false, position: 0, queue: [], base: [], index: 0 } });
  const library = state.library.filter((e) => e.trackId !== id);
  saveLibrary(library);
  const playlists = state.playlists.map((p) => (p.trackIds.includes(id) ? { ...p, trackIds: p.trackIds.filter((t) => t !== id), updatedAt: Date.now() } : p));
  savePlaylists(playlists);
  const likes = new Set(state.likes);
  likes.delete(id);
  saveLikes([...likes]);
  set({ library, playlists, likes, inspectId: state.inspectId === id ? null : state.inspectId, selectedId: state.selectedId === id ? null : state.selectedId });
  rebuildWith(state.userTracks.filter((r) => r.id !== id));
}

/**
 * On start: finish interrupted analyses, and refresh YouTube metadata older
 * than 30 days (or delete it, if the video is gone) — a YouTube API policy.
 */
async function maintainUserTracks() {
  const stale = staleRecords(state.userTracks, METADATA_MAX_AGE_MS);
  if (stale.length) {
    try {
      const meta = await videoMeta(stale.map((r) => r.video.videoId));
      let tracks = state.userTracks;
      const gone: TrackId[] = [];
      for (const r of stale) {
        const m = meta.get(r.video.videoId);
        if (m instanceof YouTubeError) {
          if (m.kind === 'not-found' || m.kind === 'unavailable') gone.push(r.id);
        } else if (m) tracks = tracks.map((x) => (x.id === r.id ? { ...x, video: { ...m, madeForKids: m.madeForKids ?? x.video.madeForKids } } : x));
      }
      rebuildWith(tracks);
      for (const id of gone) removeUserTrack(id);
      if (gone.length) toast(`${gone.length} YouTube ${gone.length === 1 ? 'video is' : 'videos are'} no longer available and ${gone.length === 1 ? 'was' : 'were'} removed`);
    } catch {
      /* offline: try again next start */
    }
  }
  for (const r of state.userTracks.filter((x) => x.status === 'pending')) await analyseRecord(r.id);
  // grey songs from before public tempo / key lookups existed: try them once
  for (const r of state.userTracks.filter((x) => x.analysis.source === 'none' && !x.facts && !x.measured)) await analyseRecord(r.id);
  // songs matched before the sound map existed: fetch their full sound description once, so they sit among songs that sound alike
  if (state.index?.catalog.soundMap)
    for (const r of state.userTracks.filter((x) => x.analysis.source === 'acousticbrainz' && !x.analysis.embedding && !x.clip)) await refreshSoundDescription(r.id);
}

/** Quietly add the sound description to a song analysed before the sound map existed (and place it again). */
async function refreshSoundDescription(id: TrackId) {
  const r = state.userTracks.find((x) => x.id === id);
  if (!r) return;
  const a = await analyseSong(id, r.title, r.artist);
  if (a.source !== 'acousticbrainz' || !a.embedding) return; // offline, or no longer matched: keep what it has
  const now = state.userTracks.find((x) => x.id === id);
  if (!now || now.analysis.source !== 'acousticbrainz') return;
  rebuildWith(state.userTracks.map((x) => (x.id === id ? { ...x, analysis: { ...x.analysis, embedding: a.embedding } } : x)), [id]);
}

/** Update the stored YouTube metadata of a track (duration, Made-for-Kids). */
export function updateVideoMeta(id: TrackId, patch: Partial<YouTubeVideo>) {
  const r = state.userTracks.find((x) => x.id === id);
  if (!r) return;
  const tracks = state.userTracks.map((x) => (x.id === id ? { ...x, video: { ...x.video, ...patch } } : x));
  saveUserTracks(tracks);
  const t = state.index?.get(id)?.track;
  if (t && patch.durationSec && !r.clip) t.durationSec = patch.durationSec; // display only; no re-layout needed
  set({ userTracks: tracks });
}

// ── reports from the YouTube player (ui/YouTubeHost) ───────────────────────

export function ytReport(r: { position?: number; duration?: number; playing?: boolean; ended?: boolean; error?: string }) {
  const p = state.player;
  if (!p.trackId) return;
  if (r.duration && p.trackId) {
    const t = state.index?.get(p.trackId)?.track;
    if (t && !clipOf(t) && Math.abs(t.durationSec - r.duration) > 1) updateVideoMeta(p.trackId, { durationSec: Math.round(r.duration) });
  }
  if (r.ended) {
    advance(true);
    return;
  }
  if (r.error) {
    set({ player: { ...state.player, playing: false, notice: r.error } });
    return;
  }
  const patch: Partial<PlayerState> = {};
  if (r.position !== undefined && Math.abs(r.position - p.position) > 0.05) patch.position = r.position;
  if (r.playing !== undefined && r.playing !== p.playing) patch.playing = r.playing;
  if (Object.keys(patch).length) set({ player: { ...state.player, ...patch } });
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
  set({
    search: { ...state.search, open, scope: scope ?? state.search.scope },
    moodOpen: false,
    settingsOpen: false,
    // finished imports drop out of the list once search closes
    ...(open ? {} : { imports: state.imports.filter((i) => i.status === 'fetching' || i.status === 'analysing') }),
  });
}

export function setSearch(patch: Partial<AppState['search']>) {
  set({ search: { ...state.search, ...patch } });
}

export function setPanel(panel: 'mood' | 'settings' | null) {
  set({ moodOpen: panel === 'mood', settingsOpen: panel === 'settings', search: { ...state.search, open: false } });
}

const NEEDS_KEY = 'Add your YouTube API key in Settings to play YouTube songs';

export function updateSettings(patch: Partial<Settings>) {
  const settings = { ...state.settings, ...patch };
  saveSettings(settings);
  const p = state.player;
  // a key added (or removed) changes whether the current YouTube song can play
  const yt = !!p.trackId && isYouTubeTrack(state.index?.get(p.trackId)?.track);
  const hasKey = !!settings.youtubeApiKey.trim();
  const player =
    yt && hasKey && p.notice === NEEDS_KEY ? { ...p, notice: null } : yt && !hasKey && !p.notice ? { ...p, playing: false, notice: NEEDS_KEY } : p;
  set(recomputeDerived({ settings, player }));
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
    if (isYouTubeTrack(v.track)) return; // the real player reports its own position
    const position = p.position + dt;
    if (position >= v.track.durationSec) advance(true);
    else set({ player: { ...p, position } });
  }, 250);
}

/**
 * The queue after a song you picked yourself (not a playlist): Up Next keeps
 * to the artist, similar artists and similar sound (engine/upNext.ts), within
 * My Library when you play from it, else across everything.
 */
function defaultQueue(id: TrackId): { queue: TrackId[]; label: string; reasons: Record<TrackId, string> } {
  const { index } = state;
  if (!index) return { queue: [id], label: '', reasons: {} };
  const v = index.get(id)!;
  const inLibrary = state.libraryIds.has(id) && state.world === 'library';
  const picks = buildUpNext(index, id, { scope: inLibrary ? state.libraryIds : undefined, exclude: recentlyPlayed(), mix: state.settings.upNextMix, ...upNextHints(id) });
  return {
    queue: [id, ...picks.map((p) => p.id)],
    label: inLibrary ? `My Library · based on “${v.track.title}”` : `Based on “${v.track.title}”`,
    reasons: Object.fromEntries(picks.map((p) => [p.id, p.label])),
  };
}

// ── tags and collections (engine/tags.ts) ──
// a function declaration (hoisted): the initial state above reads it
function tagsKey() {
  return 'sonic-landscape:tags:v1';
}
function loadTags(): T.TagState {
  try {
    return T.sanitizeTags(JSON.parse(localStorage.getItem(tagsKey()) || '{}'));
  } catch {
    return T.emptyTags();
  }
}
function commitTags(tags: T.TagState) {
  const moodsChanged = moodSignature(tags) !== moodSignature(state.tags);
  set({ tags });
  if (moodsChanged && state.index) {
    // your moods refine colours: rebuild the landscape once the tagging settles
    window.clearTimeout(moodRebuild);
    moodRebuild = window.setTimeout(() => rebuildWith(state.userTracks), 250);
  }
  try {
    localStorage.setItem(tagsKey(), JSON.stringify({ version: 1, ...tags }));
  } catch {
    toast('Couldn’t save tags on this device (storage is full)');
  }
}

/** The album a song belongs to, for tagging: its real album when known. */
export function albumOf(id: TrackId): string | undefined {
  const v = state.index?.get(id);
  if (!v) return undefined;
  const t = v.albumTitle;
  return songProfileOf(id)?.album ?? (t && t !== 'YouTube' && t !== v.track.title ? t : undefined);
}

/** Put a tag (made if new) on items. */
export function tagItems(name: string, items: T.ItemRef[], category: T.TagCategory = 'custom'): T.Tag | null {
  const [s1, tag] = T.ensureTag(state.tags, name, category);
  if (!tag) return null;
  commitTags(T.assign(s1, tag.id, items));
  return tag;
}
export function untagItems(tagId: string, items: T.ItemRef[]) {
  commitTags(T.unassign(state.tags, tagId, items));
}
export function renameTagById(tagId: string, name: string) {
  commitTags(T.renameTag(state.tags, tagId, name));
}
export function setTagCategory(tagId: string, category: T.TagCategory) {
  commitTags(T.setCategory(state.tags, tagId, category));
}
export function mergeTagsById(from: string, into: string) {
  commitTags(T.mergeTags(state.tags, from, into));
}
export function deleteTagById(tagId: string) {
  const before = state.tags;
  const tag = before.tags.find((t) => t.id === tagId);
  commitTags(T.deleteTag(before, tagId));
  if (tag) toast(`Tag “${tag.name}” deleted. Your music is untouched.`, { label: 'Undo', run: () => commitTags(before) });
}
export function dismissSuggestion(item: T.ItemRef, name: string) {
  commitTags(T.dismiss(state.tags, item, name));
}

/** Tag suggestions for a song: genres from its profile, its decade, and moods from how it sounds. Never applied on their own. */
export function suggestedTags(id: TrackId): T.Suggestion[] {
  const v = state.index?.get(id);
  if (!v) return [];
  const out: T.Suggestion[] = [];
  const sp = songProfileOf(id);
  const ap = artistProfileOf(v.artistName);
  for (const g of [...(sp?.genres ?? []), ...(ap?.genres ?? [])].slice(0, 6)) out.push({ name: g.name, category: 'genre', from: g.sources.length > 1 ? 'agreed by public sources' : 'MusicBrainz genres' });
  const year = Number(sp?.releaseDate?.slice(0, 4));
  if (year > 1900) out.push({ name: `${Math.floor(year / 10) * 10}s`, category: 'era', from: 'release date' });
  return T.openSuggestions(state.tags, { kind: 'song', ref: id }, out);
}
/** Moods the measured sound suggests (before your own mood tags refined it). */
export function moodSuggestions(id: TrackId): string[] {
  const a = measuredBeforeMoods.get(id) ?? state.index?.get(id)?.analysis;
  return a ? suggestMoods(a).map((m) => m.name) : [];
}
/** Your mood tags on a song (its own and its artist's). */
export function moodTagsOf(id: TrackId): string[] {
  const v = state.index?.get(id);
  if (!v) return [];
  const names = new Set<string>();
  for (const a of state.tags.assignments) {
    if (!((a.kind === 'song' && a.ref === id) || (a.kind === 'artist' && a.ref === v.artistName))) continue;
    const t = state.tags.tags.find((x) => x.id === a.tagId);
    if (t?.category === 'mood' && moodTagByName(t.name)) names.add(moodTagByName(t.name)!.name);
  }
  return [...names];
}

export function createCollectionWith(name: string, items: T.ItemRef[] = []): T.Collection | null {
  const [s1, c] = T.createCollection(state.tags, name, items);
  if (c) commitTags(s1);
  return c;
}
export function addToCollectionById(id: string, items: T.ItemRef[]) {
  commitTags(T.addToCollection(state.tags, id, items));
}
export function removeFromCollectionById(id: string, items: T.ItemRef[]) {
  commitTags(T.removeFromCollection(state.tags, id, items));
}
export function renameCollectionById(id: string, name: string) {
  commitTags(T.renameCollection(state.tags, id, name));
}
export function deleteCollectionById(id: string) {
  const before = state.tags;
  const c = before.collections.find((x) => x.id === id);
  commitTags(T.deleteCollection(before, id));
  if (c) toast(`Collection “${c.name}” deleted. Your music is untouched.`, { label: 'Undo', run: () => commitTags(before) });
}

/** The songs an item stands for (a song, an artist's songs, an album, a playlist, a collection…). */
export function songsOf(item: T.ItemRef, seen = new Set<string>()): TrackId[] {
  const { index } = state;
  if (!index) return [];
  const key = item.kind + ':' + item.ref;
  if (seen.has(key)) return [];
  seen.add(key);
  const inLib = (ids: TrackId[]) => ids.filter((id) => index.get(id));
  switch (item.kind) {
    case 'song':
      return index.get(item.ref) ? [item.ref] : [];
    case 'artist':
      return inLib([...state.libraryIds].filter((id) => index.get(id)?.artistName === item.ref));
    case 'album':
      return inLib([...state.libraryIds].filter((id) => T.albumRef(index.get(id)?.artistName ?? '', albumOf(id) ?? '') === item.ref));
    case 'playlist':
      return inLib(state.playlists.find((p) => p.id === item.ref)?.trackIds ?? []);
    case 'collection': {
      const c = state.tags.collections.find((x) => x.id === item.ref);
      return [...new Set((c?.items ?? []).flatMap((it) => songsOf(it, seen)))];
    }
  }
}

// ── music profiles (services/profiles.ts): looked up in the background, never needed to play ──
let profiles = loadProfiles();
const profileTried = new Set<string>();
let profileChain: Promise<unknown> = Promise.resolve();

export function artistProfileOf(name: string): ArtistProfile | undefined {
  return profiles.artists[artistKey(name)];
}
export function songProfileOf(id: TrackId): SongProfile | undefined {
  return profiles.songs[id];
}

function recordingOf(id: TrackId): string | undefined {
  if (id.startsWith('lb:')) return id.slice(3);
  const pr = state.index?.get(id)?.analysis.provenance;
  return pr?.kind === 'acousticbrainz' ? pr.recordingIds[0] : undefined;
}

/** Look up the artist's and the song's profiles once, one song at a time, in the background. */
export function ensureProfiles(id: TrackId) {
  const v = state.index?.get(id);
  if (!v || v.track.simulated || typeof window === 'undefined' || (window as { __SL_NO_PROFILES__?: boolean }).__SL_NO_PROFILES__) return;
  const name = v.artistName;
  const ak = artistKey(name);
  const needArtist = !!ak && !profileTried.has('a:' + ak) && isStale(profiles.artists[ak]);
  const needSong = !profileTried.has('s:' + id) && isStale(profiles.songs[id]);
  if (!needArtist && !needSong) return;
  if (needArtist) profileTried.add('a:' + ak);
  if (needSong) profileTried.add('s:' + id);
  profileChain = profileChain.then(async () => {
    if (needArtist) {
      const a = await fetchArtistProfile(name);
      profiles = { ...profiles, artists: { ...profiles.artists, [ak]: a } };
    }
    if (needSong) {
      const sp = await fetchSongProfile({ title: v.track.title, artist: name, recordingMbid: recordingOf(id) });
      profiles = { ...profiles, songs: { ...profiles.songs, [id]: sp } };
    }
    saveProfiles(profiles);
    set({ profilesRev: state.profilesRev + 1 });
    if (needArtist) refreshUpNext(id);
  }).catch(() => undefined);
}

/** Similar artists arrived for the song playing: rebuild what's still to come in its Up Next. */
function refreshUpNext(seed: TrackId) {
  const p = state.player;
  if (!p.auto || p.trackId !== seed || p.shuffle || !state.index) return;
  const played = p.queue.slice(0, p.index + 1);
  const inLibrary = p.queueLabel.startsWith('My Library');
  const picks = buildUpNext(state.index, seed, {
    scope: inLibrary ? state.libraryIds : undefined,
    exclude: new Set([...played, ...recentlyPlayed()]),
    mix: state.settings.upNextMix,
    n: Math.max(15, p.queue.length - played.length),
    ...upNextHints(seed),
  });
  if (!picks.length) return;
  const queue = [...played, ...picks.map((x) => x.id)];
  set({ player: { ...p, queue, base: queue, reasons: { ...p.reasons, ...Object.fromEntries(picks.map((x) => [x.id, x.label])) } } });
}

// ── "not this": songs and artists Up Next leaves out (this device) ──
const AVOID_KEY = 'sonic-landscape:upnext-avoid:v1';
let avoid: { tracks: TrackId[]; artists: string[] } = (() => {
  try {
    const j = JSON.parse(localStorage.getItem(AVOID_KEY) || '{}');
    return { tracks: Array.isArray(j.tracks) ? j.tracks : [], artists: Array.isArray(j.artists) ? j.artists : [] };
  } catch {
    return { tracks: [], artists: [] };
  }
})();
function saveAvoid() {
  try {
    localStorage.setItem(AVOID_KEY, JSON.stringify(avoid));
  } catch {
    /* only a preference */
  }
}
export const upNextAvoided = () => avoid;

function upNextHints(seed: TrackId) {
  const name = state.index?.get(seed)?.artistName ?? '';
  const prof = artistProfileOf(name);
  return { similarArtists: prof?.similar.map((x) => x.name), avoid };
}

/** Take a song (or its whole artist) out of Up Next, now and later. Undo is offered. */
export function notThis(id: TrackId, what: 'song' | 'artist' = 'song') {
  const v = state.index?.get(id);
  if (!v) return;
  const before = { ...avoid };
  if (what === 'song') avoid = { ...avoid, tracks: [...avoid.tracks.filter((x) => x !== id), id].slice(-500) };
  else avoid = { ...avoid, artists: [...avoid.artists.filter((x) => x !== v.artistName), v.artistName] };
  saveAvoid();
  const p = state.player;
  const gone = (x: TrackId) => (what === 'song' ? x === id : state.index?.get(x)?.artistName === v.artistName);
  const keep = p.queue.filter((x, i) => i <= p.index || !gone(x));
  if (keep.length !== p.queue.length) set({ player: { ...p, queue: keep, base: p.shuffle ? p.base.filter((x) => keep.includes(x)) : keep } });
  toast(what === 'song' ? `Up Next will skip “${v.track.title}”` : `Up Next will skip ${v.artistName}`, {
    label: what === 'song' ? `Skip ${v.artistName} too` : 'Undo',
    run: () => {
      if (what === 'song') notThis(id, 'artist');
      else {
        avoid = before;
        saveAvoid();
        toast(`${v.artistName} can come up again`);
      }
    },
  });
}

/** Clear every "not this" (Settings). */
export function clearNotThis() {
  avoid = { tracks: [], artists: [] };
  saveAvoid();
}

// ── playback history (kept apart from the library: listening is not saving) ──
const HISTORY_KEY = 'sonic-landscape:history:v1';
let history: { id: TrackId; at: number }[] = (() => {
  try {
    const h = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    return Array.isArray(h) ? h.filter((x) => x && typeof x.id === 'string') : [];
  } catch {
    return [];
  }
})();
function recordPlay(id: TrackId) {
  if (history[history.length - 1]?.id === id) return;
  history = [...history, { id, at: Date.now() }].slice(-200);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
  } catch {
    /* storage full: history is only a hint */
  }
}
/** The last ~30 songs played: Up Next avoids them. */
export function recentlyPlayed(n = 30): Set<TrackId> {
  return new Set(history.slice(-n).map((h) => h.id));
}
export const playHistory = () => history;

function queueOf(p: PlayerState): QueueState {
  return { base: p.base, order: p.queue, index: p.index, shuffle: p.shuffle, repeat: p.repeat };
}

const isPlayable = (id: TrackId) => !!state.index?.get(id)?.track.providers.some((p) => p.playback !== 'none');

/** Load the entry at `index` of the current play order. */
function loadAt(q: QueueState, index: number, autoplay: boolean, extra: Partial<PlayerState> = {}) {
  const id = q.order[index];
  const yt = isYouTubeTrack(state.index?.get(id)?.track);
  const needsKey = yt && !state.settings.youtubeApiKey.trim();
  const playable = isPlayable(id) && !needsKey;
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
      notice: needsKey ? NEEDS_KEY : playable ? null : 'Preview unavailable from this provider',
    },
    plays: state.plays + (autoplay && playable ? 1 : 0),
  });
  if (autoplay && playable) recordPlay(id);
  ensureTicker();
  ensureProfiles(id);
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
  const q = opts.queue ? { queue: opts.queue, label: opts.queueLabel ?? '', reasons: undefined } : defaultQueue(id);
  const start = opts.startIndex ?? Math.max(0, q.queue.indexOf(id));
  const queue = makeQueue(q.queue, start, p.shuffle, p.repeat);
  loadAt(queue, queue.index, !!opts.autoplay, { queueLabel: q.label, source: opts.source ?? null, reasons: q.reasons, auto: !opts.queue });
}

export function playQueue(ids: TrackId[], label: string, opts: { shuffle?: boolean; source?: PlayerState['source'] } = {}) {
  if (!ids.length) return;
  const p = state.player;
  const shuffle = opts.shuffle ?? p.shuffle;
  // shuffling a whole collection should not always start on its first track
  const start = shuffle ? Math.floor(Math.random() * ids.length) : 0;
  const q = makeQueue(ids, start, shuffle, p.repeat);
  loadAt(q, q.index, true, { queueLabel: label, source: opts.source ?? null, reasons: undefined, auto: false });
  set({ selectedId: q.order[q.index] });
}

export function togglePlay() {
  const p = state.player;
  if (!p.trackId || !isPlayable(p.trackId)) return;
  if (isYouTubeTrack(state.index?.get(p.trackId)?.track) && !state.settings.youtubeApiKey.trim()) {
    set({ player: { ...p, playing: false, notice: NEEDS_KEY } });
    return;
  }
  set({ player: { ...p, playing: !p.playing } });
  ensureTicker();
}

export function seek(fraction: number) {
  const p = state.player;
  const v = p.trackId ? state.index?.get(p.trackId) : undefined;
  if (!v) return;
  set({ player: { ...p, position: Math.max(0, Math.min(1, fraction)) * v.track.durationSec, seekNonce: p.seekNonce + 1 } });
}

/** Jump forward or back by `sec` seconds (the ±10 s buttons, J/L and ←/→ keys). */
export function skipBy(sec: number) {
  const p = state.player;
  const v = p.trackId ? state.index?.get(p.trackId) : undefined;
  if (!v) return;
  const dur = v.track.durationSec || Infinity;
  const position = Math.max(0, Math.min(dur - 0.5, p.position + sec));
  set({ player: { ...p, position, seekNonce: p.seekNonce + 1 } });
}

function advance(auto: boolean) {
  const p = state.player;
  if (!p.trackId) return;
  const q = queueOf(p);
  let i = nextIndex(q, auto);
  if (i === null && p.auto && state.index) {
    // an Up Next queue never just stops: continue from the song that was playing
    const more = buildUpNext(state.index, p.trackId, { exclude: new Set([...q.order, ...recentlyPlayed()]), mix: state.settings.upNextMix, n: 15, ...upNextHints(p.trackId) });
    if (more.length) {
      const order = [...q.order, ...more.map((m) => m.id)];
      const base = q.shuffle ? [...q.base, ...more.map((m) => m.id)] : order;
      q.order = order;
      q.base = base;
      set({ player: { ...p, queue: order, base, reasons: { ...p.reasons, ...Object.fromEntries(more.map((m) => [m.id, m.label])) } } });
      i = q.index + 1;
    }
  }
  if (i === null) {
    set({ player: { ...state.player, playing: false, position: 0 } });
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
    set({ immersive: false, zen: false, immersiveReturnWorld: null, nowPlayingOpen: true, ...(back ? { world: back } : {}) });
  }
}

export function setZen(on: boolean) {
  if (on && !state.immersive) return;
  set({ zen: on });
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
  set({
    playlistsOpen: open,
    openPlaylistId: open ? playlistId : null,
    ...(playlistId ? { librarySection: playlistId === LIKED_ID ? ('liked' as const) : ('playlists' as const) } : {}),
    moodOpen: false,
    settingsOpen: false,
    search: { ...state.search, open: false },
  });
}

export function openPlaylist(playlistId: string | null) {
  set({ openPlaylistId: playlistId, ...(playlistId === null && state.librarySection === 'liked' ? { librarySection: 'all' as const } : {}) });
}

/** Open the Library at a section (and optionally one album, artist, tag or collection in it). */
export function openLibrary(section: LibrarySection, detail: string | null = null) {
  set({
    playlistsOpen: true,
    librarySection: section,
    libraryDetail: detail,
    openPlaylistId: section === 'liked' ? LIKED_ID : section === 'playlists' ? detail : null,
    moodOpen: false,
    settingsOpen: false,
    search: { ...state.search, open: false },
  });
}

/** Open the Music Connection Map from a node ("song:<id>", "artist:<name>"…), or close it. */
export function openConnectionMap(start: string | null) {
  set({ mapStart: start, ...(start ? { inspectId: null, nowPlayingOpen: false } : {}) });
}

export function setLibraryDetail(detail: string | null) {
  set({ libraryDetail: detail });
}

/** Add or remove one filter chip (All Music). */
export function toggleLibraryFilter(f: LibraryFilter) {
  const k = filterKey(f);
  const has = state.libraryFilters.some((x) => filterKey(x) === k);
  set({ libraryFilters: has ? state.libraryFilters.filter((x) => filterKey(x) !== k) : [...state.libraryFilters, f], librarySection: 'all', libraryDetail: null, openPlaylistId: null });
}
export function setLibraryMatch(m: MatchMode) {
  set({ libraryMatch: m });
}
export function clearLibraryFilters() {
  set({ libraryFilters: [], libraryQuery: '' });
}
export function setLibraryQuery(q: string) {
  set({ libraryQuery: q });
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
