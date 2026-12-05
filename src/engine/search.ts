/**
 * Music search. Runs against any set of track ids (the Discover catalog or
 * My Library) so both scopes share one engine.
 *
 * Understands:
 *   free text ............ titles, artists, albums, genres, versions, instruments (typo tolerant)
 *   versions ............. "remix", "cover", "live", "acoustic", "edit"
 *   similarity ........... "like <song>", "similar to <song>", "sounds like <song>"
 *   moods ................ "melancholic", "late night", "dreamy", …
 *   characteristics ...... "dark", "bright", "fast", "slow", "heavy", "instrumental", "chill", …
 *   tempo / key .......... "120 bpm", "a minor", "f# major"
 *   discovery ............ "new", "trending"
 */
import type { MoodId, TrackId, VersionType } from '../data/types';
import { similarity } from './fingerprint';
import { MOODS, moodScore } from './moods';
import { normalize, type CatalogIndex, type TrackView } from './world';

export interface SearchHit {
  id: TrackId;
  score: number;
  reasons: string[];
}

export interface SearchResult {
  hits: SearchHit[];
  artists: { id: string; name: string; count: number }[];
  albums: { id: string; title: string; artist: string; count: number }[];
  /** Human-readable interpretation of the query ("Similar to …", "Mood: …"). */
  interpretation: string[];
}

/** Reference "today" for the simulated catalog's release dates. */
export const CATALOG_NOW = Date.parse('2026-12-05');

type Trait = { label: string; score: (v: TrackView) => number };

const TRAITS: Record<string, Trait> = {
  dark: { label: 'dark', score: (v) => 1 - (v.analysis.brightness * 0.6 + v.analysis.valence * 0.4) },
  bright: { label: 'bright', score: (v) => v.analysis.brightness * 0.7 + v.analysis.valence * 0.3 },
  happy: { label: 'happy', score: (v) => v.analysis.valence },
  upbeat: { label: 'upbeat', score: (v) => (v.analysis.valence + v.analysis.energy) / 2 },
  sad: { label: 'sad', score: (v) => 1 - v.analysis.valence },
  fast: { label: 'fast tempo', score: (v) => Math.min(1, Math.max(0, (v.analysis.bpm - 70) / 110)) },
  slow: { label: 'slow tempo', score: (v) => 1 - Math.min(1, Math.max(0, (v.analysis.bpm - 55) / 90)) },
  heavy: { label: 'heavy', score: (v) => (v.analysis.timbre.roughness + v.analysis.energy) / 2 },
  loud: { label: 'loud', score: (v) => v.analysis.energy },
  calm: { label: 'calm', score: (v) => 1 - v.analysis.energy },
  chill: { label: 'chill', score: (v) => (1 - v.analysis.energy) * 0.7 + v.analysis.danceability * 0.3 },
  instrumental: { label: 'instrumental', score: (v) => v.analysis.instrumentalness },
  danceable: { label: 'danceable', score: (v) => v.analysis.danceability },
  warm: { label: 'warm', score: (v) => v.analysis.timbre.warmth },
  spacious: { label: 'spacious', score: (v) => v.analysis.timbre.airiness },
  electronic: { label: 'electronic', score: (v) => 1 - v.analysis.acousticness },
  minor: { label: 'minor key', score: (v) => (v.analysis.mode === 'minor' ? 1 : 0) },
  major: { label: 'major key', score: (v) => (v.analysis.mode === 'major' ? 1 : 0) },
};
TRAITS.dance = TRAITS.danceable;
TRAITS.energetic = TRAITS.loud;
TRAITS.mellow = TRAITS.calm;
TRAITS.quiet = TRAITS.calm;
TRAITS.gritty = TRAITS.heavy;

const VERSION_WORDS: Record<string, VersionType> = {
  remix: 'remix',
  remixes: 'remix',
  rework: 'remix',
  cover: 'cover',
  covers: 'cover',
  live: 'live',
  edit: 'edit',
  edits: 'edit',
  version: 'alternate',
  versions: 'alternate',
  alternate: 'alternate',
};

const KEY_RE = /\b([a-g])\s?(#|♯|b|♭|sharp|flat)?\s?(major|minor|maj|min)\b/;
const BPM_RE = /\b(\d{2,3})\s?bpm\b|\bbpm\s?(\d{2,3})\b/;
const SIMILAR_RE = /^(?:songs?\s+)?(?:like|similar\s+to|sounds?\s+like|more\s+like)\s+(.+)$/;
const NOTE: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

function editDistanceAtMost1(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/** How well a single token matches a field (0..1). */
function tokenFieldScore(token: string, field: string): number {
  if (!field) return 0;
  if (field === token) return 1;
  const words = field.split(' ');
  let best = 0;
  for (const w of words) {
    if (w === token) return 0.95;
    if (w.startsWith(token)) best = Math.max(best, token.length >= 2 ? 0.8 : 0.4);
    else if (token.length >= 4 && editDistanceAtMost1(token, w)) best = Math.max(best, 0.6);
  }
  if (!best && token.length >= 3 && field.includes(token)) best = 0.5;
  return best;
}

const FIELD_WEIGHTS: [keyof TrackView['search'], number][] = [
  ['title', 3],
  ['artist', 2.6],
  ['album', 1.6],
  ['genre', 1.8],
  ['version', 1.4],
  ['extra', 0.8],
];

function textScore(tokens: string[], v: TrackView, phrase: string): { score: number; matched: number } {
  let total = 0;
  let matched = 0;
  for (const t of tokens) {
    let best = 0;
    for (const [f, w] of FIELD_WEIGHTS) best = Math.max(best, tokenFieldScore(t, v.search[f]) * w);
    if (best > 0) matched++;
    total += best;
  }
  // whole-phrase bonuses
  if (phrase.length > 2) {
    if (v.search.title === phrase) total += 6;
    else if (v.search.title.startsWith(phrase)) total += 3;
    if (v.search.artist === phrase) total += 4;
    if (v.search.album === phrase) total += 2;
  }
  return { score: total, matched };
}

export interface SearchOptions {
  /** Ids to search (catalog or library). */
  ids: TrackId[];
  limit?: number;
}

export function searchTracks(index: CatalogIndex, rawQuery: string, opts: SearchOptions): SearchResult {
  const limit = opts.limit ?? 40;
  let q = normalize(rawQuery);
  const interpretation: string[] = [];
  const result: SearchResult = { hits: [], artists: [], albums: [], interpretation };
  if (!q) return result;

  // ── "like <song>" — sonic similarity ──────────────────────────────────
  const sim = q.match(SIMILAR_RE);
  if (sim) {
    const anchorQuery = sim[1];
    const anchorRes = searchTracks(index, anchorQuery, { ids: index.allIds, limit: 1 });
    const anchorId = anchorRes.hits[0]?.id;
    if (anchorId) {
      const anchor = index.get(anchorId)!;
      interpretation.push(`Sounds like “${anchor.displayTitle}” — ${anchor.artistName}`);
      result.hits = opts.ids
        .filter((id) => id !== anchorId)
        .map((id) => {
          const s = similarity(anchor.fingerprint.vector, index.get(id)!.fingerprint.vector);
          return { id, score: s, reasons: [`${Math.round(s * 100)}% sonic match`] };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);
      return result;
    }
    interpretation.push(`No song found for “${anchorQuery}”`);
  }

  const filters: ((v: TrackView) => number)[] = [];
  const hard: ((v: TrackView) => boolean)[] = [];
  let sortByNew = false;
  let sortByTrending = false;

  // ── key ───────────────────────────────────────────────────────────────
  const km = q.match(KEY_RE);
  if (km) {
    let pc = NOTE[km[1]];
    if (km[2] === '#' || km[2] === '♯' || km[2] === 'sharp') pc = (pc + 1) % 12;
    if (km[2] === 'b' || km[2] === '♭' || km[2] === 'flat') pc = (pc + 11) % 12;
    const mode = km[3].startsWith('min') ? 'minor' : 'major';
    hard.push((v) => v.analysis.key === pc && v.analysis.mode === mode);
    interpretation.push(`Key: ${km[1].toUpperCase()}${km[2] ? (km[2].startsWith('s') || km[2] === '#' ? '♯' : '♭') : ''} ${mode}`);
    q = q.replace(km[0], ' ');
  }
  // ── bpm ───────────────────────────────────────────────────────────────
  const bm = q.match(BPM_RE);
  if (bm) {
    const bpm = Number(bm[1] ?? bm[2]);
    hard.push((v) => {
      const b = v.analysis.bpm;
      return Math.abs(b - bpm) <= 8 || Math.abs(b * 2 - bpm) <= 8 || Math.abs(b / 2 - bpm) <= 6;
    });
    interpretation.push(`Tempo ≈ ${bpm} BPM`);
    q = q.replace(bm[0], ' ');
  }
  // ── moods (incl. two-word "late night") ───────────────────────────────
  for (const m of MOODS) {
    const word = normalize(m.label);
    if (new RegExp(`\\b${word}\\b`).test(q)) {
      filters.push((v) => moodScore(m, v.analysis) * 4);
      hard.push((v) => moodScore(m, v.analysis) > 0.2);
      interpretation.push(`Mood: ${m.label}`);
      q = q.replace(word, ' ');
    }
  }

  const tokens = q.split(' ').filter(Boolean);
  const textTokens: string[] = [];
  for (const t of tokens) {
    if (t === 'new' || t === 'latest') {
      sortByNew = true;
      interpretation.push('New releases');
      continue;
    }
    if (t === 'trending' || t === 'popular' || t === 'hot') {
      sortByTrending = true;
      interpretation.push('Trending');
      continue;
    }
    if (VERSION_WORDS[t]) {
      const type = VERSION_WORDS[t];
      hard.push((v) =>
        type === 'alternate' ? v.track.version.type !== 'original' : v.track.version.type === type || (type === 'remix' && v.track.version.type === 'edit'),
      );
      interpretation.push(`Version: ${t}`);
      continue;
    }
    // "acoustic" is both a version and a trait — treat as a trait (+ genre text)
    if (TRAITS[t] && !(t === 'acoustic')) {
      const trait = TRAITS[t];
      filters.push((v) => trait.score(v) * 3);
      hard.push((v) => trait.score(v) > 0.45);
      interpretation.push(`Character: ${trait.label}`);
      continue;
    }
    if (t === 'acoustic') {
      filters.push((v) => v.analysis.acousticness * 3);
      hard.push((v) => v.analysis.acousticness > 0.5 || v.track.version.type === 'acoustic');
      interpretation.push('Character: acoustic');
      continue;
    }
    if (['songs', 'song', 'music', 'tracks', 'track', 'by', 'the', 'and', 'releases', 'with'].includes(t) && tokens.length > 1) continue;
    textTokens.push(t);
  }
  const phrase = textTokens.join(' ');

  const artistCounts = new Map<string, { id: string; name: string; count: number }>();
  const albumCounts = new Map<string, { id: string; title: string; artist: string; count: number }>();

  for (const id of opts.ids) {
    const v = index.get(id);
    if (!v) continue;
    if (!hard.every((h) => h(v))) continue;
    let score = 0;
    const reasons: string[] = [];
    if (textTokens.length) {
      const ts = textScore(textTokens, v, phrase);
      // require most tokens to match something
      if (ts.matched < Math.ceil(textTokens.length * 0.67)) continue;
      score += ts.score;
      if (v.search.artist.includes(phrase)) reasons.push('Artist match');
      else if (v.search.genre.includes(textTokens[0])) reasons.push(v.track.genres.join(' · '));
    } else if (!filters.length && !hard.length && !sortByNew && !sortByTrending) {
      continue;
    }
    for (const f of filters) score += f(v);
    if (sortByNew) {
      const age = (CATALOG_NOW - Date.parse(v.track.releaseDate)) / 86400000;
      if (age > 120) continue;
      score += 3 - age / 60;
      reasons.push(`Released ${v.track.releaseDate}`);
    }
    if (sortByTrending) score += trendingScore(v) * 4;
    score += v.track.popularity * 0.3; // light tie-breaker
    result.hits.push({ id, score, reasons });

    if (textTokens.length) {
      const aid = v.track.artistIds[0];
      if (textTokens.every((t) => tokenFieldScore(t, v.search.artist) > 0.5)) {
        const e = artistCounts.get(aid) ?? { id: aid, name: v.artistName, count: 0 };
        e.count++;
        artistCounts.set(aid, e);
      }
      if (textTokens.every((t) => tokenFieldScore(t, v.search.album) > 0.5)) {
        const e = albumCounts.get(v.track.albumId) ?? { id: v.track.albumId, title: v.albumTitle, artist: v.artistName, count: 0 };
        e.count++;
        albumCounts.set(v.track.albumId, e);
      }
    }
  }
  result.hits.sort((a, b) => b.score - a.score);
  result.hits = result.hits.slice(0, limit);
  result.artists = [...artistCounts.values()];
  result.albums = [...albumCounts.values()];
  return result;
}

export function trendingScore(v: TrackView): number {
  const ageDays = Math.max(0, (CATALOG_NOW - Date.parse(v.track.releaseDate)) / 86400000);
  return v.track.popularity * Math.exp(-ageDays / 240);
}

export function isNewRelease(v: TrackView): boolean {
  return (CATALOG_NOW - Date.parse(v.track.releaseDate)) / 86400000 <= 60;
}

export const MOOD_IDS: MoodId[] = MOODS.map((m) => m.id);
