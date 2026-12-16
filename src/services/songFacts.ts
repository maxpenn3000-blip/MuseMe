/**
 * Tempo and key from several public sources, kept only when they agree.
 *
 * Sources (per song, whichever answer):
 *  - AcousticBrainz   measured by Essentia, via the MusicBrainz match
 *  - Deezer           tempo and loudness gain from its public catalogue (no key)
 *  - GetSongBPM       tempo, key, danceability, acousticness (needs the
 *                     user's own free key; credited where shown)
 *  - Sonic Listener   measured on the user's PC while the song played here
 *
 * Agreement: tempos agree within 4 % (allowing for half / double time, which
 * sources often disagree on); keys agree when tonic and mode are the same.
 * The value with the most independent sources wins. With one source only, it
 * is still used, but marked "one source" and given lower confidence.
 */
import type { AudioAnalysis, Mode } from '../data/types';
import { tempoNorm } from '../engine/fingerprint';

export type FactSource = 'acousticbrainz' | 'deezer' | 'getsongbpm' | 'listener';

export const FACT_SOURCE_LABEL: Record<FactSource, string> = {
  acousticbrainz: 'AcousticBrainz',
  deezer: 'Deezer',
  getsongbpm: 'GetSongBPM',
  listener: 'Sonic Listener',
};

export interface FactReading {
  source: FactSource;
  bpm?: number;
  key?: { tonic: number; mode: Mode };
  /** Deezer's ReplayGain (dB; more negative = louder master). */
  gain?: number;
  /** 0..1 */
  danceability?: number;
  /** 0..1 */
  acousticness?: number;
  /** Link to the source's page for this song, when there is one. */
  url?: string;
}

export interface Agreed<T> {
  value: T;
  sources: FactSource[];
  /** True when two or more sources agree. */
  agreed: boolean;
}

export interface Consensus {
  bpm?: Agreed<number>;
  key?: Agreed<{ tonic: number; mode: Mode }>;
}

export interface SongFacts {
  readings: FactReading[];
  consensus: Consensus;
  checkedAt: number;
}

/* ───────────── agreement ───────────── */

const sameTempo = (a: number, b: number) => {
  for (const f of [1, 2, 0.5]) if (Math.abs(a * f - b) / b <= 0.04) return true;
  return false;
};

/** Fold a tempo to the octave of a reference (90 vs 180 → 90 when ref is ~90). */
const fold = (bpm: number, ref: number) => {
  let best = bpm;
  for (const f of [0.5, 2]) if (Math.abs(bpm * f - ref) < Math.abs(best - ref)) best = bpm * f;
  return best;
};

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// Measured sources win ties over catalogue values.
const TRUST: Record<FactSource, number> = { listener: 1.2, acousticbrainz: 1.1, getsongbpm: 1, deezer: 0.9 };

export function consensus(readings: FactReading[]): Consensus {
  const out: Consensus = {};
  const tempos = readings.filter((r) => r.bpm && r.bpm > 30 && r.bpm < 300);
  if (tempos.length) {
    let best: { members: FactReading[]; score: number } | null = null;
    for (const seed of tempos) {
      const members = tempos.filter((r) => sameTempo(r.bpm!, seed.bpm!));
      const distinct = new Set(members.map((m) => m.source));
      const score = distinct.size * 10 + [...distinct].reduce((x, s) => x + TRUST[s], 0);
      if (!best || score > best.score) best = { members, score };
    }
    const m = best!.members;
    // the octave most members report (ties: the one inside 70–180)
    const octaveVotes = m.map((r) => m.filter((o) => Math.abs(o.bpm! - r.bpm!) / r.bpm! <= 0.04).length);
    let ref = m[0].bpm!;
    let top = -1;
    m.forEach((r, i) => {
      const v = octaveVotes[i] + (r.bpm! >= 70 && r.bpm! <= 180 ? 0.5 : 0);
      if (v > top) {
        top = v;
        ref = r.bpm!;
      }
    });
    const sources = [...new Set(m.map((r) => r.source))];
    out.bpm = { value: Math.round(median(m.map((r) => fold(r.bpm!, ref))) * 10) / 10, sources, agreed: sources.length >= 2 };
  }
  const keys = readings.filter((r) => r.key);
  if (keys.length) {
    const groups = new Map<string, FactReading[]>();
    for (const r of keys) {
      const k = `${r.key!.tonic}:${r.key!.mode}`;
      groups.set(k, [...(groups.get(k) ?? []), r]);
    }
    const scored = [...groups.values()].map((g) => {
      const distinct = [...new Set(g.map((r) => r.source))];
      return { g, distinct, score: distinct.length * 10 + distinct.reduce((x, s) => x + TRUST[s], 0) };
    });
    scored.sort((a, b) => b.score - a.score);
    const w = scored[0];
    out.key = { value: { ...w.g[0].key! }, sources: w.distinct, agreed: w.distinct.length >= 2 };
  }
  return out;
}

/* ───────────── key names ───────────── */

const PITCH: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

/** "Em", "C♯m", "Bb", "F# minor", "A major" → tonic + mode. */
export function parseKeyName(s: string | undefined | null): { tonic: number; mode: Mode } | undefined {
  if (!s) return undefined;
  const m = /^\s*([A-Ga-g])\s*([#♯b♭]?)\s*(m(?:in(?:or)?)?|maj(?:or)?)?\s*$/.exec(s.trim());
  if (!m) return undefined;
  let tonic = PITCH[m[1].toLowerCase()];
  if (m[2] === '#' || m[2] === '♯') tonic += 1;
  if (m[2] === 'b' || m[2] === '♭') tonic -= 1;
  const minor = !!m[3] && /^m(in|$)/i.test(m[3]) && !/^maj/i.test(m[3]);
  return { tonic: (tonic + 12) % 12, mode: minor ? 'minor' : 'major' };
}

/* ───────────── matching helpers ───────────── */

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\(.*?\)|\[.*?\]|feat\.?.*$|ft\..*$/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

function sameSong(t1: string, a1: string, t2: string, a2: string): boolean {
  const ta = norm(t1);
  const tb = norm(t2);
  const aa = norm(a1);
  const ab = norm(a2);
  if (!ta || !tb) return false;
  const titleOk = ta === tb || ta.startsWith(tb + ' ') || tb.startsWith(ta + ' ');
  const artistOk = !aa || !ab || aa === ab || aa.includes(ab) || ab.includes(aa);
  return titleOk && artistOk;
}

/* ───────────── Deezer (JSONP: its API sends no CORS header) ───────────── */

let jsonpN = 0;
export function jsonp<T = any>(url: string, timeoutMs = 8000): Promise<T> {
  return new Promise((resolve, reject) => {
    const cb = `__sl_jsonp_${Date.now().toString(36)}_${jsonpN++}`;
    const s = document.createElement('script');
    const done = () => {
      delete (window as any)[cb];
      s.remove();
      window.clearTimeout(t);
    };
    const t = window.setTimeout(() => {
      done();
      reject(new Error('timeout'));
    }, timeoutMs);
    (window as any)[cb] = (data: T) => {
      done();
      resolve(data);
    };
    s.onerror = () => {
      done();
      reject(new Error('network'));
    };
    s.src = `${url}${url.includes('?') ? '&' : '?'}output=jsonp&callback=${cb}`;
    document.head.appendChild(s);
  });
}

type Get = (url: string) => Promise<any>;

export async function deezerReading(title: string, artist: string, durationSec: number | null, get: Get = jsonp): Promise<FactReading | null> {
  const q = artist ? `artist:"${artist}" track:"${title}"` : title;
  const res = await get(`https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=8`);
  let hits: any[] = res?.data ?? [];
  // the field syntax trips over some names (apostrophes, symbols): try a plain search too
  if (!hits.length && artist) hits = (await get(`https://api.deezer.com/search?q=${encodeURIComponent(`${artist} ${title}`)}&limit=8`))?.data ?? [];
  const ok = hits.filter((h) => sameSong(title, artist, h.title_short ?? h.title ?? '', h.artist?.name ?? ''));
  if (!ok.length) return null;
  if (durationSec) ok.sort((a, b) => Math.abs(a.duration - durationSec) - Math.abs(b.duration - durationSec));
  const pick = ok[0];
  if (durationSec && Math.abs(pick.duration - durationSec) > 25) return null; // a different version
  const t = await get(`https://api.deezer.com/track/${pick.id}`);
  const bpm = Number(t?.bpm);
  const gain = Number(t?.gain);
  if (!(bpm > 0) && !Number.isFinite(gain)) return null;
  return { source: 'deezer', ...(bpm > 0 ? { bpm } : {}), ...(Number.isFinite(gain) ? { gain } : {}), url: t?.link ?? `https://www.deezer.com/track/${pick.id}` };
}

/* ───────────── GetSongBPM (user's key; CORS allowed) ───────────── */

export async function getSongBpmReading(title: string, artist: string, apiKey: string, f: typeof fetch = fetch): Promise<FactReading | null> {
  const qs = new URLSearchParams({ api_key: apiKey, type: 'both', lookup: `song:${title} artist:${artist}`, limit: '8' });
  const res = await f(`https://api.getsong.co/search/?${qs}`);
  if (res.status === 401 || res.status === 403) throw new Error('GetSongBPM rejected the key');
  if (!res.ok) return null;
  const j = await res.json();
  const list: any[] = Array.isArray(j?.search) ? j.search : [];
  let s = list.find((x) => sameSong(title, artist, x.title ?? x.song_title ?? '', x.artist?.name ?? ''));
  if (!s) return null;
  if (!s.tempo && s.id) {
    const r2 = await f(`https://api.getsong.co/song/?${new URLSearchParams({ api_key: apiKey, id: String(s.id) })}`);
    if (r2.ok) s = (await r2.json())?.song ?? s;
  }
  const bpm = Number(s.tempo);
  const key = parseKeyName(s.key_of);
  const pct = (x: unknown) => (x === null || x === undefined || x === '' || !Number.isFinite(Number(x)) ? undefined : Math.min(1, Math.max(0, Number(x) / 100)));
  if (!(bpm > 0) && !key) return null;
  return {
    source: 'getsongbpm',
    ...(bpm > 0 ? { bpm } : {}),
    ...(key ? { key } : {}),
    ...(pct(s.danceability) !== undefined ? { danceability: pct(s.danceability) } : {}),
    ...(pct(s.acousticness) !== undefined ? { acousticness: pct(s.acousticness) } : {}),
    url: s.uri ?? 'https://getsongbpm.com',
  };
}

/** What an existing analysis says about tempo and key, as a reading. */
export function readingFromAnalysis(a: AudioAnalysis | undefined): FactReading | null {
  if (!a) return null;
  if (a.source === 'acousticbrainz') return { source: 'acousticbrainz', bpm: a.bpm, key: { tonic: a.key, mode: a.mode } };
  if (a.source === 'measured') return { source: 'listener', bpm: a.bpm, key: { tonic: a.key, mode: a.mode } };
  return null;
}

/* ───────────── facts → analysis (for songs nothing measured) ───────────── */

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const nrm = (x: number, lo: number, hi: number) => clamp01((x - lo) / (hi - lo));

/**
 * A rough analysis from public tempo / key facts, so a song without audio
 * features still gets a place and a colour. Low confidence by design: the
 * colour engine pulls uncertain songs toward neutral.
 */
export function analysisFromFacts(trackId: string, facts: SongFacts): AudioAnalysis | null {
  const c = facts.consensus;
  if (!c.bpm) return null;
  const bpm = c.bpm.value;
  const key = c.key?.value ?? { tonic: 0, mode: 'major' as Mode };
  const keyKnown = !!c.key;
  const avg = (k: 'gain' | 'danceability' | 'acousticness') => {
    const xs = facts.readings.map((r) => r[k]).filter((x): x is number => typeof x === 'number');
    return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined;
  };
  const gain = avg('gain');
  const dance = avg('danceability');
  const acoustic = avg('acousticness');
  const t = tempoNorm(bpm);
  const loud = gain !== undefined ? nrm(-gain, 3, 12) : 0.5;
  const arousal = clamp01(0.45 * t + 0.35 * loud + 0.2 * (1 - (acoustic ?? 0.4)));
  const major = key.mode === 'major' ? 1 : -1;
  const valence = clamp01(0.5 + (keyKnown ? 0.12 * major : 0) + 0.12 * (t - 0.5) + 0.12 * ((dance ?? 0.5) - 0.5));
  const agreed = c.bpm.agreed;
  return {
    trackId,
    source: 'facts',
    key: key.tonic,
    mode: key.mode,
    bpm,
    energy: arousal,
    valence,
    danceability: dance ?? clamp01(1 - Math.abs(bpm - 118) / 70),
    acousticness: acoustic ?? 0.4,
    instrumentalness: 0.2,
    brightness: clamp01(0.35 + 0.3 * loud),
    timbre: { warmth: 0.5, roughness: clamp01(0.2 + 0.3 * loud), airiness: 0.4 },
    instrumentation: [],
    chordProgression: '',
    affect: {
      valence,
      arousal,
      valenceConfidence: agreed && c.key?.agreed ? 0.15 : 0.08,
      arousalConfidence: agreed ? 0.3 : 0.18,
      method: 'public-facts-v1',
    },
    provenance: {
      kind: 'facts',
      bpmSources: c.bpm.sources,
      keySources: c.key?.sources ?? [],
      fetchedAt: facts.checkedAt,
    },
  };
}

/* ───────────── together ───────────── */

export interface FactQuery {
  title: string;
  artist: string;
  durationSec: number | null;
  existing?: AudioAnalysis;
  measured?: AudioAnalysis;
  getSongBpmKey?: string;
}

/** Ask every available source (in parallel) and work out what they agree on. */
export async function gatherFacts(q: FactQuery, deps: { get?: Get; fetch?: typeof fetch } = {}): Promise<SongFacts> {
  const readings: FactReading[] = [];
  const add = (r: FactReading | null): void => {
    if (r) readings.push(r);
  };
  add(readingFromAnalysis(q.existing));
  if (q.measured && q.existing?.source !== 'measured') add(readingFromAnalysis(q.measured));
  // Long videos (full tapes, mixes) aren't one song: catalogues can't know them.
  const single = !q.durationSec || q.durationSec < 15 * 60;
  const tasks: Promise<void>[] = [];
  if (single && q.title) {
    tasks.push(deezerReading(q.title, q.artist, q.durationSec, deps.get ?? jsonp).then(add, () => undefined));
    if (q.getSongBpmKey) tasks.push(getSongBpmReading(q.title, q.artist, q.getSongBpmKey, deps.fetch ?? fetch).then(add, () => undefined));
  }
  await Promise.all(tasks);
  return { readings, consensus: consensus(readings), checkedAt: Date.now() };
}
