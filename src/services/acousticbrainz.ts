/**
 * Real audio features for real songs: MusicBrainz match → AcousticBrainz.
 *
 * AcousticBrainz (CC0) holds Essentia analyses of millions of recordings,
 * keyed by MusicBrainz recording id. It stopped accepting new data in 2022,
 * so newer releases won't be found.
 *
 * Reliability (checked against real data while building this):
 *   - low-level MEASUREMENTS (spectral centroid, flux, dissonance, onset
 *     rate, key/mode) are usable, but vary between versions of the same song
 *     (e.g. centroid 589–1240 Hz across releases of one song) → we take the
 *     MEDIAN over every matched version;
 *   - tempo is often doubled (octave error) → it is not used for arousal;
 *   - high-level mood CLASSIFIERS (happy/sad/aggressive…) are weak; they
 *     only feed the valence estimate, which is marked low confidence.
 *
 * All normalisation ranges below were calibrated by inspecting a handful of
 * real songs; they are heuristics, documented in docs/RESEARCH.md.
 */
import type { AudioAnalysis, Mode } from '../data/types';
import { brightnessBarkNorm } from '../engine/features';
import { soundFeatures } from '../engine/soundMap';

/* ───────────── pure mapping (unit-tested with real fixtures) ───────────── */

/** The subset of an AcousticBrainz low-level document we read. */
export interface ABLow {
  lowlevel: { spectral_centroid: { mean: number }; spectral_flux: { mean: number }; dissonance: { mean: number }; dynamic_complexity?: number };
  rhythm: { bpm: number; onset_rate: number; danceability: number };
  tonal: { key_key: string; key_scale: string; key_strength: number };
  metadata?: { audio_properties?: { length?: number } };
}
/** The subset of an AcousticBrainz high-level document we read. */
export interface ABHigh {
  highlevel: Record<string, { all: Record<string, number> }>;
}

export const AB_RANGES = {
  onsetRate: [1.5, 5.0], // onsets per second
  flux: [0.03, 0.12],
  dissonance: [0.38, 0.49],
  danceability: [0.8, 1.6], // Essentia rhythm.danceability
} as const;

/** Heuristic weights for the arousal estimate from measurements. */
export const AB_AROUSAL_WEIGHTS = { onsets: 0.3, flux: 0.25, brightness: 0.15, dissonance: 0.1, rhythm: 0.1, aggressive: 0.1 } as const;
/** Heuristic weights for the (low-confidence) valence estimate. */
export const AB_VALENCE_WEIGHTS = { happyMinusSad: 0.3, mode: 0.08, aggressive: 0.1 } as const;
export const AB_CONFIDENCE = { valence: 0.3, arousal: 0.6 } as const;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const norm = (x: number, [lo, hi]: readonly [number, number]) => clamp01((x - lo) / (hi - lo));
const median = (xs: number[]) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return NaN;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const prob = (h: ABHigh | undefined, model: string, cls: string): number => {
  const v = h?.highlevel?.[model]?.all?.[cls];
  return typeof v === 'number' ? v : NaN;
};
const PITCH: Record<string, number> = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };

/**
 * Combine the analyses of every matched version (median) into one
 * AudioAnalysis with explicit affect estimates and confidences.
 */
export function analysisFromAcousticBrainz(trackId: string, lows: ABLow[], highs: ABHigh[]): AudioAnalysis {
  const m = (f: (l: ABLow) => number) => median(lows.map(f));
  const mh = (model: string, cls: string) => median(highs.map((h) => prob(h, model, cls)));
  const centroid = m((l) => l.lowlevel.spectral_centroid.mean);
  const flux = m((l) => l.lowlevel.spectral_flux.mean);
  const diss = m((l) => l.lowlevel.dissonance.mean);
  const onsets = m((l) => l.rhythm.onset_rate);
  const dance = m((l) => l.rhythm.danceability);
  const bpm = m((l) => l.rhythm.bpm);
  const keyStrength = m((l) => l.tonal.key_strength);
  // key & mode: majority vote across versions
  const votes = new Map<string, number>();
  for (const l of lows) {
    const k = `${l.tonal.key_key} ${l.tonal.key_scale}`;
    votes.set(k, (votes.get(k) ?? 0) + 1);
  }
  const [keyName, scale] = ([...votes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'C major').split(' ');
  const mode: Mode = scale === 'minor' ? 'minor' : 'major';

  const happy = mh('mood_happy', 'happy');
  const sad = mh('mood_sad', 'sad');
  const aggressive = mh('mood_aggressive', 'aggressive');
  const acoustic = mh('mood_acoustic', 'acoustic');
  const instrumental = mh('voice_instrumental', 'instrumental');
  const or = (x: number, d: number) => (Number.isFinite(x) ? x : d);

  const bright = brightnessBarkNorm(or(centroid, 1200));
  const nOn = norm(or(onsets, 2.5), AB_RANGES.onsetRate);
  const nFlux = norm(or(flux, 0.06), AB_RANGES.flux);
  const nDiss = norm(or(diss, 0.43), AB_RANGES.dissonance);
  const nDance = norm(or(dance, 1.1), AB_RANGES.danceability);
  const W = AB_AROUSAL_WEIGHTS;
  const arousal = clamp01(W.onsets * nOn + W.flux * nFlux + W.brightness * bright + W.dissonance * nDiss + W.rhythm * nDance + W.aggressive * or(aggressive, 0));
  const V = AB_VALENCE_WEIGHTS;
  const valence = clamp01(0.5 + V.happyMinusSad * (or(happy, 0.5) - or(sad, 0.5)) + V.mode * (mode === 'major' ? 1 : -1) * or(keyStrength, 0.5) - V.aggressive * or(aggressive, 0));

  return {
    trackId,
    source: 'acousticbrainz',
    key: PITCH[keyName] ?? 0,
    mode,
    bpm: Math.round(or(bpm, 100)),
    // fields used by search, moods and similarity
    energy: arousal,
    valence,
    danceability: nDance,
    acousticness: or(acoustic, 0.3),
    instrumentalness: or(instrumental, 0.2),
    brightness: bright,
    spectralCentroidHz: Number.isFinite(centroid) ? centroid : undefined,
    timbre: { warmth: clamp01(1 - bright * 0.9), roughness: nDiss, airiness: 0.4 },
    instrumentation: [],
    chordProgression: '',
    affect: { valence, arousal, valenceConfidence: AB_CONFIDENCE.valence, arousalConfidence: AB_CONFIDENCE.arousal, method: 'acousticbrainz-heuristic-v1' },
  };
}

/** Neutral analysis for a song we couldn't analyse: grey, honest, labelled. */
export function unanalysed(trackId: string, reason: string): AudioAnalysis {
  return {
    trackId,
    source: 'none',
    key: 0,
    mode: 'major',
    bpm: 100,
    energy: 0.5,
    valence: 0.5,
    danceability: 0.5,
    acousticness: 0.5,
    instrumentalness: 0.2,
    brightness: 0.5,
    timbre: { warmth: 0.5, roughness: 0.2, airiness: 0.4 },
    instrumentation: [],
    chordProgression: '',
    affect: { valence: 0.5, arousal: 0.5, valenceConfidence: 0, arousalConfidence: 0, method: 'none' },
    provenance: { kind: 'none', reason, fetchedAt: Date.now() },
  };
}

/* ───────────── network (rate limited) ───────────── */

type Fetch = typeof fetch;

/**
 * MusicBrainz allows about one request per second per client; bursts are
 * answered with 503. Requests are queued one at a time with spacing and
 * retried with backoff.
 */
class Throttle {
  private last = 0;
  private chain: Promise<unknown> = Promise.resolve();
  constructor(private spacingMs: number) {}
  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(async () => {
      const wait = this.last + this.spacingMs - Date.now();
      if (wait > 0) await sleep(wait);
      this.last = Date.now();
      return fn();
    });
    this.chain = next.catch(() => undefined);
    return next;
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const mbThrottle = new Throttle(1100);
const abThrottle = new Throttle(150);

async function getJson(url: string, f: Fetch, throttle: Throttle, tries = 4): Promise<any> {
  for (let i = 0; ; i++) {
    let res: Response;
    try {
      res = await throttle.run(() => f(url, { headers: { Accept: 'application/json' } }));
    } catch (e) {
      if (i >= tries - 1) throw e;
      await sleep(1500 * (i + 1));
      continue;
    }
    if (res.ok) return res.json();
    if ((res.status === 503 || res.status === 429) && i < tries - 1) {
      await sleep(2000 * (i + 1));
      continue;
    }
    throw new Error(`${new URL(url).hostname} answered ${res.status}`);
  }
}

const luceneEscape = (s: string) => s.replace(/([+\-!(){}[\]^"~*?:\\/]|&&|\|\|)/g, '\\$1');

export interface MbCandidate {
  id: string;
  title: string;
  artist: string;
  score: number;
}

export async function musicBrainzCandidates(title: string, artist: string, f: Fetch = fetch): Promise<MbCandidate[]> {
  const q = `recording:"${luceneEscape(title)}"` + (artist ? ` AND artist:"${luceneEscape(artist)}"` : '');
  const j = await getJson(`https://musicbrainz.org/ws/2/recording?fmt=json&limit=25&query=${encodeURIComponent(q)}`, f, mbThrottle);
  return (j.recordings ?? [])
    .filter((r: any) => (r.score ?? 0) >= 85)
    .map((r: any) => ({ id: r.id, title: r.title, artist: (r['artist-credit'] ?? []).map((c: any) => c.name + (c.joinphrase ?? '')).join('').trim(), score: r.score }));
}

/** Look up a song; returns a real-feature analysis or an honest "unanalysed" one. */
export async function analyseSong(trackId: string, title: string, artist: string, f: Fetch = fetch): Promise<AudioAnalysis> {
  let cands: MbCandidate[];
  try {
    cands = await musicBrainzCandidates(title, artist, f);
    // titles in brackets (e.g. "(Remastered 2011)") often prevent a match
    if (!cands.length && /[([]/.test(title)) cands = await musicBrainzCandidates(title.replace(/\s*[([].*$/, ''), artist, f);
  } catch (e) {
    return unanalysed(trackId, `MusicBrainz lookup failed (${e instanceof Error ? e.message : e}). Try again later.`);
  }
  if (!cands.length) return unanalysed(trackId, `No MusicBrainz recording matched “${title}” by ${artist || 'unknown artist'}.`);
  const ids = cands.map((c) => c.id).slice(0, 25);
  let high: Record<string, any>;
  try {
    high = await getJson(`https://acousticbrainz.org/api/v1/high-level?recording_ids=${ids.join(';')}`, f, abThrottle);
  } catch (e) {
    return unanalysed(trackId, `AcousticBrainz lookup failed (${e instanceof Error ? e.message : e}). Try again later.`);
  }
  const hits = ids.filter((id) => high[id]?.['0']).slice(0, 5);
  if (!hits.length)
    return unanalysed(trackId, `Matched in MusicBrainz, but AcousticBrainz has no analysis of it (its data stops in 2022).`);
  let low: Record<string, any>;
  try {
    low = await getJson(`https://acousticbrainz.org/api/v1/low-level?recording_ids=${hits.join(';')}`, f, abThrottle);
  } catch (e) {
    return unanalysed(trackId, `AcousticBrainz lookup failed (${e instanceof Error ? e.message : e}). Try again later.`);
  }
  const lows = hits.map((id) => low[id]?.['0']).filter(Boolean) as ABLow[];
  if (!lows.length) return unanalysed(trackId, 'AcousticBrainz returned no measurements for the match.');
  const best = cands.find((c) => c.id === hits[0])!;
  const a = analysisFromAcousticBrainz(trackId, lows, hits.map((id) => high[id]['0']));
  // the full sound description, so the song can be placed among the Discover songs it sounds like
  a.embedding = soundFeatures(lows as never, hits.map((id) => high[id]['0'])) ?? undefined;
  a.provenance = { kind: 'acousticbrainz', recordingIds: hits, matched: { title: best.title, artist: best.artist, score: best.score }, fetchedAt: Date.now() };
  return a;
}
