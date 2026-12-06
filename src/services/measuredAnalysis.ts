/**
 * Songs measured by the Sonic Listener on your PC → an AudioAnalysis the
 * colour and layout engine can use.
 *
 * Measured directly (shown as measured): tempo, key and mode (Essentia.js),
 * spectral centroid, band energy shares, loudness spread.
 * Estimated from those (shown as estimates, low confidence): energy/arousal,
 * valence, danceability, acousticness, timbre. The weights below are
 * starting heuristics, not validated values.
 *
 * Attribution: a measurement belongs to a song only if that song played in
 * Sonic Landscape for (almost) the whole listening session the listener
 * measured. See `MeasurementMatcher`.
 */
import type { AudioAnalysis } from '../data/types';
import type { TrackSummary } from '../analysis/listener';
import { brightnessBarkNorm } from '../engine/features';
import { tempoNorm } from '../engine/fingerprint';

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const norm = (x: number, lo: number, hi: number) => clamp01((x - lo) / (hi - lo));

export const MEASURED_CONFIDENCE = { arousal: 0.45, valence: 0.2 } as const;
/** Minimum listening before a measurement is used. */
export const MIN_MEASURED_SEC = 40;

/** True when a summary has what the landscape needs (tempo and key). */
export function usableSummary(s: TrackSummary | null | undefined): s is TrackSummary {
  return !!s && !!s.bpm && !!s.key && s.durationSec >= MIN_MEASURED_SEC && s.musicLikelihood > 0.5;
}

export function analysisFromMeasurement(trackId: string, s: TrackSummary): AudioAnalysis {
  const bpm = s.bpm!.value;
  const key = s.key!.value;
  const keyConf = s.key!.confidence;
  const centroid = s.centroidHz?.value ?? 1500;
  const bands = s.bands?.value ?? { low: 0.4, mid: 0.5, high: 0.05 };
  const dyn = s.dynamicsDb?.value ?? 8;

  const t = tempoNorm(bpm);
  const bright = brightnessBarkNorm(centroid);
  const nHigh = norm(bands.high, 0.01, 0.15);
  const nLow = norm(bands.low, 0.2, 0.7);
  // dense, compressed mixes (small loud–quiet spread) read as more intense
  const nDense = norm(14 - dyn, 0, 10);

  const arousal = clamp01(0.35 * t + 0.25 * bright + 0.15 * nHigh + 0.25 * nDense);
  const major = key.mode === 'major' ? 1 : -1;
  const valence = clamp01(0.5 + 0.12 * major * keyConf + 0.15 * (t - 0.5) + 0.1 * (bright - 0.5));
  const danceability = clamp01(0.5 * (1 - Math.abs(bpm - 120) / 60) + 0.5 * nLow);

  return {
    trackId,
    source: 'measured',
    key: key.tonic,
    mode: key.mode,
    bpm,
    energy: arousal,
    valence,
    danceability,
    acousticness: clamp01(1 - (0.5 * nDense + 0.3 * nLow + 0.2 * nHigh)),
    instrumentalness: 0.2,
    brightness: bright,
    timbre: {
      warmth: clamp01(0.6 * nLow + 0.4 * (1 - bright)),
      roughness: clamp01(0.5 * nHigh + 0.3 * nDense),
      airiness: 0.4,
    },
    instrumentation: [],
    chordProgression: '',
    spectralCentroidHz: centroid,
    affect: {
      valence,
      arousal,
      valenceConfidence: MEASURED_CONFIDENCE.valence,
      arousalConfidence: MEASURED_CONFIDENCE.arousal * Math.min(1, s.durationSec / 90),
      method: 'listener-heuristic-v1',
    },
    provenance: {
      kind: 'listener',
      measuredAt: s.startedAt,
      durationSec: Math.round(s.durationSec),
      bpmConfidence: s.bpm!.confidence,
      keyConfidence: keyConf,
      method: s.bpm!.method,
    },
  };
}

/** Is `next` a better measurement than the one a song already has? */
export function betterMeasurement(prev: AudioAnalysis | undefined, next: AudioAnalysis): boolean {
  if (!prev || prev.provenance?.kind !== 'listener') return true;
  const p = prev.provenance;
  const n = next.provenance as Extract<NonNullable<AudioAnalysis['provenance']>, { kind: 'listener' }>;
  return n.durationSec >= p.durationSec + 20 || n.keyConfidence + n.bpmConfidence > p.keyConfidence + p.bpmConfidence + 0.2;
}

/**
 * Decides whether the listener's current session is one song played in the
 * app. Feed it the app's playback (track, playing, position) and the
 * listener's sessions; it returns a session to keep when the evidence holds:
 *  - the session started after that song started here (±3 s),
 *  - the song's position advanced for ≥ 80 % of the session (so ads, pauses
 *    and other sounds don't count),
 *  - the song didn't change in between.
 */
export class MeasurementMatcher {
  private trackId: string | null = null;
  private since = 0; // when the current track started playing here
  private lastPos = 0;
  private lastAt = 0;
  /** seconds the app's position advanced, by second (epoch ms → advanced) */
  private advanced: { at: number; sec: number }[] = [];

  /** Call on every playback update. */
  playback(trackId: string | null, playing: boolean, position: number, now = Date.now()) {
    if (trackId !== this.trackId) {
      this.trackId = trackId;
      this.since = now;
      this.advanced = [];
      this.lastPos = position;
      this.lastAt = now;
      return;
    }
    const dPos = position - this.lastPos;
    const dT = (now - this.lastAt) / 1000;
    // real playback: position moves about as fast as the clock
    if (playing && dPos > 0 && dPos <= dT * 1.5 + 0.5) this.advanced.push({ at: now, sec: dPos });
    if (dPos < -2) {
      // seeked back: count from here
      this.since = now;
      this.advanced = [];
    }
    this.lastPos = position;
    this.lastAt = now;
    if (this.advanced.length > 4000) this.advanced.splice(0, 1000);
  }

  /** The track a finished or ongoing session belongs to, or null. */
  attribute(s: TrackSummary, now = Date.now()): string | null {
    if (!this.trackId || !usableSummary(s)) return null;
    if (s.startedAt < this.since - 3000) return null; // session began before this song
    const sessionEnd = Math.min(now, s.startedAt + s.durationSec * 1000 + 3000);
    const played = this.advanced.filter((a) => a.at >= s.startedAt && a.at <= sessionEnd).reduce((x, a) => x + a.sec, 0);
    return played >= 0.8 * s.durationSec ? this.trackId : null;
  }

  get current() {
    return this.trackId;
  }
}
