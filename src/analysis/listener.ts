/**
 * The listening engine, independent of where audio comes from (Windows
 * loopback in the Sonic Listener, a test signal, later a microphone).
 *
 *   samples ─► FrameAnalyzer ─► live atmosphere (≈10 Hz, smoothed)
 *                         └──► music evidence (every 1 s, last 4 s)
 *                         └──► 12 s window every 8 s ─► Estimator (key, BPM)
 *                                                    └─► track-level summary
 *
 * Two timescales are kept apart on purpose:
 *  - LIVE values change with the music (chorus vs. verse) and only drive visuals;
 *  - TRACK values are medians over the stable part of a song and are what a
 *    profile may store.
 */
import { FrameAnalyzer, type FrameFeatures } from './frames';
import { musicEvidence, SILENCE_DB, type MusicEvidence } from './detect';

export interface KeyEstimate {
  tonic: number; // 0 = C
  mode: 'major' | 'minor';
  strength: number; // 0…1 from the estimator
}

/** Implemented with Essentia.js in the Sonic Listener; injectable for tests. */
export interface Estimator {
  key(samples: Float32Array, sampleRate: number): KeyEstimate | null;
  bpm(samples: Float32Array, sampleRate: number): number | null;
  readonly name: string;
}

export type ListenerState = 'idle' | 'listening' | 'analysing';

export interface LiveAtmosphere {
  t: number;
  /** 0…1 loudness, relative to the recent level (slow automatic gain) */
  energy: number;
  /** 0…1 relative band activity */
  bass: number;
  mid: number;
  high: number;
  /** 0…1 log-scaled spectral centroid (≈200 Hz … 6 kHz) */
  brightness: number;
  /** 0…1 onset pulse, decays between beats */
  pulse: number;
  db: number;
}

export interface Measured<T> {
  value: T;
  /** 0…1; for medians: agreement between windows */
  confidence: number;
  /** number of analysis windows behind the value */
  samples: number;
  method: string;
}

export interface TrackSummary {
  id: string;
  startedAt: number; // ms epoch
  durationSec: number;
  musicLikelihood: number;
  bpm?: Measured<number>;
  key?: Measured<{ tonic: number; mode: 'major' | 'minor' }>;
  loudnessDb?: Measured<number>;
  centroidHz?: Measured<number>;
  bands?: Measured<{ low: number; mid: number; high: number }>;
  /** dB spread between loud and quiet passages (p90 − p10 of 1 s levels) */
  dynamicsDb?: Measured<number>;
  /** mean chroma, for matching / novelty only */
  chroma?: number[];
  /** finished = ended by silence or a detected change */
  finished: boolean;
}

export interface ListenerEvents {
  state?(s: ListenerState, evidence: MusicEvidence): void;
  live?(a: LiveAtmosphere): void;
  track?(t: TrackSummary): void;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** Fold tempo into 70–180 BPM: estimators often report half or double tempo. */
export function foldTempo(bpm: number): number {
  let b = bpm;
  while (b < 70) b *= 2;
  while (b >= 180) b /= 2;
  return b;
}

interface Window {
  bpm: number | null;
  key: KeyEstimate | null;
  db: number;
  centroid: number;
  low: number;
  mid: number;
  high: number;
  chroma: number[];
}

export class ListenerCore {
  private fa: FrameAnalyzer;
  private hopSec: number;
  private recent: FrameFeatures[] = []; // last ~4 s
  private ring: Float32Array;
  private ringPos = 0;
  private ringFill = 0;
  private sinceWindow = 0;
  private sinceEvidence = 0;
  private sinceLive = 0;
  private silentFor = 0;
  private stateNow: ListenerState = 'idle';
  private evidence: MusicEvidence = { tonality: 0, pulse: 0, pauses: 1, syllabic: 0, likelihood: 0 };
  private musicRun = 0; // consecutive evidence checks saying music
  private track: { id: string; startedAt: number; startT: number; windows: Window[]; levels: number[]; lik: number[] } | null = null;
  private secFrames: FrameFeatures[] = [];
  // live smoothing state
  private agc = -30;
  private peak = { low: 0.3, mid: 0.5, high: 0.1, flux: 0.01 };
  private live: LiveAtmosphere = { t: 0, energy: 0, bass: 0, mid: 0, high: 0, brightness: 0, pulse: 0, db: -120 };
  private t = 0;
  private nextId = 1;
  /** for tests: a fixed clock */
  now: () => number = () => Date.now();

  constructor(readonly sampleRate: number, private estimator: Estimator | null, private on: ListenerEvents = {}) {
    this.fa = new FrameAnalyzer(sampleRate);
    this.hopSec = this.fa.hop / sampleRate;
    this.ring = new Float32Array(Math.round(sampleRate * 12));
  }

  get state() {
    return this.stateNow;
  }
  get lastEvidence() {
    return this.evidence;
  }
  get liveNow() {
    return this.live;
  }

  push(samples: Float32Array) {
    // keep the last 12 s for key/tempo estimation
    for (let i = 0; i < samples.length; ) {
      const n = Math.min(samples.length - i, this.ring.length - this.ringPos);
      this.ring.set(samples.subarray(i, i + n), this.ringPos);
      this.ringPos = (this.ringPos + n) % this.ring.length;
      this.ringFill = Math.min(this.ring.length, this.ringFill + n);
      i += n;
    }
    for (const f of this.fa.push(samples)) this.frame(f);
  }

  private frame(f: FrameFeatures) {
    this.t = f.t;
    this.recent.push(f);
    const keep = Math.round(4 / this.hopSec);
    if (this.recent.length > keep) this.recent.splice(0, this.recent.length - keep);
    this.updateLive(f);
    this.secFrames.push(f);

    // silence handling
    if (f.db < SILENCE_DB) this.silentFor += this.hopSec;
    else this.silentFor = 0;
    if (this.silentFor >= 1.5) {
      if (this.track) this.endTrack();
      if (this.stateNow !== 'idle') this.setState('idle');
      this.musicRun = 0;
    }

    this.sinceEvidence += this.hopSec;
    if (this.sinceEvidence >= 1) {
      this.sinceEvidence = 0;
      this.levelSecond();
      if (this.recent.length >= keep * 0.9 && this.silentFor < 1.5) {
        this.evidence = musicEvidence(this.recent, this.hopSec);
        const isMusic = this.evidence.likelihood >= 0.5;
        this.musicRun = isMusic ? this.musicRun + 1 : Math.min(this.musicRun, 0) - 1;
        if (this.musicRun >= 2 && !this.track) this.startTrack();
        // three seconds of non-music ends a track (speech, a video, a call)
        if (this.musicRun <= -3 && this.track) this.endTrack();
        const want: ListenerState = this.track ? 'analysing' : 'listening';
        if (want !== this.stateNow) this.setState(want);
        else this.on.state?.(this.stateNow, this.evidence);
      }
    }

    if (this.track) {
      this.sinceWindow += this.hopSec;
      if (this.sinceWindow >= 8 && this.ringFill >= this.ring.length * 0.9) {
        this.sinceWindow = 0;
        this.analyseWindow();
      }
    }
  }

  private levelSecond() {
    if (!this.secFrames.length) return;
    const pw = this.secFrames.reduce((a, f) => a + Math.pow(10, f.db / 10), 0) / this.secFrames.length;
    const db = pw > 0 ? 10 * Math.log10(pw) : -120;
    this.secFrames = [];
    if (this.track && db > SILENCE_DB) {
      this.track.levels.push(db);
      this.track.lik.push(this.evidence.likelihood);
    }
  }

  private updateLive(f: FrameFeatures) {
    const a = this.live;
    const k = (tau: number) => 1 - Math.exp(-this.hopSec / tau);
    if (f.db > SILENCE_DB) this.agc += (f.db - this.agc) * k(8);
    const rel = clamp01((f.db - (this.agc - 18)) / 24);
    for (const b of ['low', 'mid', 'high'] as const) this.peak[b] = Math.max(this.peak[b] * (1 - k(10)), f[b], 1e-4);
    this.peak.flux = Math.max(this.peak.flux * (1 - k(6)), f.flux, 1e-6);
    a.energy += (rel - a.energy) * k(0.35);
    a.bass += (clamp01((f.low / this.peak.low) * rel) - a.bass) * k(0.15);
    a.mid += (clamp01((f.mid / this.peak.mid) * rel) - a.mid) * k(0.25);
    a.high += (clamp01((f.high / this.peak.high) * rel) - a.high) * k(0.1);
    const br = f.centroidHz > 0 ? clamp01(Math.log(f.centroidHz / 200) / Math.log(6000 / 200)) : 0;
    a.brightness += (br - a.brightness) * k(0.6);
    const onset = clamp01(f.flux / this.peak.flux);
    a.pulse = Math.max(onset * rel, a.pulse * Math.exp(-this.hopSec / 0.18));
    a.db = f.db;
    a.t = f.t;
    this.sinceLive += this.hopSec;
    if (this.sinceLive >= 0.1) {
      this.sinceLive = 0;
      this.on.live?.({ ...a });
    }
  }

  private setState(s: ListenerState) {
    this.stateNow = s;
    this.on.state?.(s, this.evidence);
  }

  private startTrack() {
    this.track = { id: `session-${this.now()}-${this.nextId++}`, startedAt: this.now() - 4000, startT: this.t - 4, windows: [], levels: [], lik: [] };
    this.sinceWindow = 0;
  }

  private ringSamples(): Float32Array {
    const out = new Float32Array(this.ringFill);
    const start = (this.ringPos - this.ringFill + this.ring.length) % this.ring.length;
    for (let i = 0; i < this.ringFill; i++) out[i] = this.ring[(start + i) % this.ring.length];
    return out;
  }

  private analyseWindow() {
    const tr = this.track!;
    const x = this.ringSamples();
    const fr = this.recent;
    const pw = fr.reduce((a, f) => a + Math.pow(10, f.db / 10), 0) / fr.length;
    const chroma = new Array(12).fill(0);
    for (const f of fr) for (let i = 0; i < 12; i++) chroma[i] += f.chroma[i] / fr.length;
    const w: Window = {
      bpm: this.estimator?.bpm(x, this.sampleRate) ?? null,
      key: this.estimator?.key(x, this.sampleRate) ?? null,
      db: 10 * Math.log10(pw || 1e-12),
      centroid: median(fr.map((f) => f.centroidHz)),
      low: fr.reduce((a, f) => a + f.low, 0) / fr.length,
      mid: fr.reduce((a, f) => a + f.mid, 0) / fr.length,
      high: fr.reduce((a, f) => a + f.high, 0) / fr.length,
      chroma,
    };
    // a big change in harmony AND tempo between windows suggests a new song (gapless mixes)
    const prev = tr.windows[tr.windows.length - 1];
    if (prev && tr.windows.length >= 3 && isNewSong(prev, w)) {
      this.endTrack();
      this.startTrack();
      this.track!.windows.push(w);
      return;
    }
    tr.windows.push(w);
    this.on.track?.(this.summary(false));
  }

  private endTrack() {
    const s = this.track ? this.summary(true) : null;
    this.track = null;
    if (s && s.durationSec >= 20) this.on.track?.(s);
  }

  /** Track-level values: medians over windows, skipping the first (intro) when there are enough. */
  summary(finished: boolean): TrackSummary {
    const tr = this.track!;
    const ws = tr.windows.length >= 3 ? tr.windows.slice(1) : tr.windows;
    const s: TrackSummary = {
      id: tr.id,
      startedAt: tr.startedAt,
      durationSec: Math.round(this.t - tr.startT),
      musicLikelihood: tr.lik.length ? median(tr.lik) : this.evidence.likelihood,
      finished,
    };
    if (!ws.length) return s;
    const bpms = ws.map((w) => w.bpm).filter((b): b is number => !!b).map(foldTempo);
    if (bpms.length) {
      const m = median(bpms);
      const agree = bpms.filter((b) => Math.abs(b - m) / m < 0.04).length / bpms.length;
      s.bpm = { value: Math.round(m * 10) / 10, confidence: bpms.length === 1 ? 0.4 : agree, samples: bpms.length, method: `${this.estimator?.name ?? 'none'} tempo, folded to 70–180, median of windows` };
    }
    const keys = ws.map((w) => w.key).filter((k): k is KeyEstimate => !!k);
    if (keys.length) {
      const votes = new Map<string, number>();
      for (const k of keys) votes.set(`${k.tonic}:${k.mode}`, (votes.get(`${k.tonic}:${k.mode}`) ?? 0) + k.strength);
      const [best, score] = [...votes.entries()].sort((a, b) => b[1] - a[1])[0];
      const total = [...votes.values()].reduce((a, b) => a + b, 0);
      const [tonic, mode] = best.split(':');
      const meanStrength = keys.reduce((a, k) => a + k.strength, 0) / keys.length;
      s.key = { value: { tonic: +tonic, mode: mode as 'major' | 'minor' }, confidence: clamp01((score / total) * meanStrength * (keys.length === 1 ? 0.6 : 1)), samples: keys.length, method: `${this.estimator?.name ?? 'none'} key, strength-weighted vote` };
    }
    const n = ws.length;
    const conf = clamp01(n / 4);
    s.loudnessDb = { value: Math.round(median(ws.map((w) => w.db)) * 10) / 10, confidence: conf, samples: n, method: 'RMS dBFS of the system mix (depends on volume)' };
    s.centroidHz = { value: Math.round(median(ws.map((w) => w.centroid))), confidence: conf, samples: n, method: 'median spectral centroid' };
    s.bands = { value: { low: median(ws.map((w) => w.low)), mid: median(ws.map((w) => w.mid)), high: median(ws.map((w) => w.high)) }, confidence: conf, samples: n, method: 'energy share 20–250 / 250–4k / 4–16k Hz' };
    if (tr.levels.length >= 10) {
      const lv = [...tr.levels].sort((a, b) => a - b);
      s.dynamicsDb = { value: Math.round((lv[Math.floor(lv.length * 0.9)] - lv[Math.floor(lv.length * 0.1)]) * 10) / 10, confidence: clamp01(tr.levels.length / 60), samples: tr.levels.length, method: 'p90 − p10 of 1 s levels' };
    }
    const ch = new Array(12).fill(0);
    for (const w of ws) for (let i = 0; i < 12; i++) ch[i] += w.chroma[i] / ws.length;
    s.chroma = ch.map((v) => Math.round(v * 1000) / 1000);
    return s;
  }
}

function cosine(a: number[], b: number[]) {
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) {
    ab += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return aa && bb ? ab / Math.sqrt(aa * bb) : 0;
}

/** Heuristic boundary for songs that run into each other (DJ mixes, gapless albums). */
export function isNewSong(a: { bpm: number | null; chroma: number[] }, b: { bpm: number | null; chroma: number[] }): boolean {
  const harmony = cosine(a.chroma, b.chroma) < 0.75;
  const tempo = a.bpm && b.bpm ? Math.abs(foldTempo(a.bpm) - foldTempo(b.bpm)) / foldTempo(a.bpm) > 0.06 : false;
  return harmony && tempo;
}
