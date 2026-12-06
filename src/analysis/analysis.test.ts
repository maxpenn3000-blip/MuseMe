import { describe, expect, it } from 'vitest';
import { FrameAnalyzer } from './frames';
import { musicEvidence } from './detect';
import { foldTempo, isNewSong, ListenerCore, type LiveAtmosphere, type ListenerState, type TrackSummary } from './listener';
import { essentiaEstimator } from './essentia';
// @ts-expect-error no types shipped
import { Essentia, EssentiaWASM } from 'essentia.js';

const SR = 44100;
const last = <T,>(a: T[]): T => a[a.length - 1];
const estimator = essentiaEstimator(new Essentia(EssentiaWASM));

// deterministic noise
let seed = 1;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;

const NOTE = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
/** Chords + kick + hats at a tempo; `root` is a MIDI note, minor triads if minor. */
function music(sec: number, bpm = 120, root = 57, minor = true, gain = 0.25): Float32Array {
  const x = new Float32Array(Math.round(sec * SR));
  const third = minor ? 3 : 4;
  const beat = 60 / bpm;
  for (let i = 0; i < x.length; i++) {
    const t = i / SR;
    let s = 0;
    for (const iv of [0, third, 7, 12]) s += Math.sin(2 * Math.PI * NOTE(root + iv) * t) * (iv === 12 ? 0.5 : 1);
    s *= 0.5;
    const ph = t % beat;
    s += Math.sin(2 * Math.PI * (55 + 60 * Math.exp(-ph * 30)) * ph) * Math.exp(-ph * 12) * 1.2; // kick
    const ph8 = t % (beat / 2);
    s += rnd() * Math.exp(-ph8 * 60) * 0.3; // hats
    x[i] = s * gain;
  }
  return x;
}
/** Speech-like: noise through vowel-ish resonances, 4–5 syllables/s, with pauses. */
function speech(sec: number): Float32Array {
  const x = new Float32Array(Math.round(sec * SR));
  let y1 = 0, y2 = 0, z1 = 0, z2 = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / SR;
    const syl = 0.12 + 0.88 * Math.max(0, Math.sin(2 * Math.PI * 4.3 * t)) ** 2;
    const phrase = (t % 2.6) < 1.9 ? 1 : 0; // pauses between phrases
    const f1 = 2 * Math.PI * (500 + 200 * Math.sin(t * 7)) / SR, f2 = 2 * Math.PI * (1500 + 400 * Math.sin(t * 5)) / SR;
    const src = rnd() + 0.6 * Math.sign(Math.sin(2 * Math.PI * 120 * t));
    const r = 0.97;
    const a = src - (-2 * r * Math.cos(f1)) * y1 - r * r * y2; y2 = y1; y1 = a;
    const b = src - (-2 * r * Math.cos(f2)) * z1 - r * r * z2; z2 = z1; z1 = b;
    x[i] = (a * 0.02 + b * 0.015) * syl * phrase * 0.3;
  }
  return x;
}
function noise(sec: number, gain = 0.1) {
  const x = new Float32Array(Math.round(sec * SR));
  for (let i = 0; i < x.length; i++) x[i] = rnd() * gain;
  return x;
}
const silence = (sec: number) => new Float32Array(Math.round(sec * SR));

function feed(core: ListenerCore, x: Float32Array) {
  for (let i = 0; i < x.length; i += 4800) core.push(x.subarray(i, Math.min(x.length, i + 4800)));
}
function evidenceOf(x: Float32Array) {
  const fa = new FrameAnalyzer(SR);
  const frames = fa.push(x);
  return musicEvidence(frames.slice(-Math.round(4 / (fa.hop / SR))), fa.hop / SR);
}

describe('frame measurements', () => {
  it('a bass tone is mostly low band, a hiss mostly high band', () => {
    const fa = new FrameAnalyzer(SR);
    const tone = new Float32Array(SR).map((_, i) => 0.3 * Math.sin((2 * Math.PI * 80 * i) / SR));
    const f = last(fa.push(tone))!;
    expect(f.low).toBeGreaterThan(0.9);
    expect(f.centroidHz).toBeLessThan(200);
    expect(f.db).toBeCloseTo(20 * Math.log10(0.3 / Math.SQRT2), 0);
    const fb = new FrameAnalyzer(SR);
    let p = 0;
    const hiss = new Float32Array(SR).map(() => { const n = rnd(); const h = n - p; p = n; return h * 0.1; });
    const g = last(fb.push(hiss))!;
    expect(g.high).toBeGreaterThan(g.low);
    expect(g.flatness).toBeGreaterThan(0.2);
  });
  it('chroma of an A minor triad peaks on A, C and E', () => {
    const fa = new FrameAnalyzer(SR);
    const x = new Float32Array(SR).map((_, i) => [57, 60, 64].reduce((a, m) => a + Math.sin((2 * Math.PI * NOTE(m) * i) / SR), 0) * 0.2);
    const c = last(fa.push(x))!.chroma;
    const top = [...c].map((v, i) => [v, i]).sort((a, b) => b[0] - a[0]).slice(0, 3).map((p) => p[1]).sort((a, b) => a - b);
    expect(top).toEqual([0, 4, 9]);
  });
});

describe('music detection (heuristic)', () => {
  it('music scores high; speech, noise and silence score low', () => {
    const m = evidenceOf(music(5));
    const s = evidenceOf(speech(5));
    const n = evidenceOf(noise(5));
    const z = evidenceOf(silence(5));
    expect(m.likelihood, JSON.stringify(m)).toBeGreaterThan(0.7);
    expect(s.likelihood, JSON.stringify(s)).toBeLessThan(0.3);
    expect(n.likelihood, JSON.stringify(n)).toBeLessThan(0.3);
    expect(z.likelihood).toBe(0);
  });
  it('quiet music still counts (level-independent)', () => {
    expect(evidenceOf(music(5, 120, 57, true, 0.02)).likelihood).toBeGreaterThan(0.7);
  });
});

describe('Essentia estimator', () => {
  it('finds key and tempo of a synthetic song', () => {
    const x = music(12, 128, 57, true);
    expect(estimator.key(x, SR)).toMatchObject({ tonic: 9, mode: 'minor' });
    expect(foldTempo(estimator.bpm(x, SR)!)).toBeCloseTo(128, -0.5);
  });
});

describe('listener core: states, live atmosphere and track summaries', () => {
  it('silence → idle, music → analysing with a track summary, speech ends it', () => {
    const states: ListenerState[] = [];
    const tracks: TrackSummary[] = [];
    const live: LiveAtmosphere[] = [];
    const core = new ListenerCore(SR, estimator, { state: (s) => last(states) !== s && states.push(s), track: (t) => tracks.push(t), live: (a) => live.push(a) });
    feed(core, silence(2));
    expect(core.state).toBe('idle');
    feed(core, music(40, 100, 60, false));
    expect(core.state).toBe('analysing');
    feed(core, speech(8));
    expect(states).toContain('analysing');
    const done = tracks.filter((t) => t.finished);
    expect(done.length).toBe(1);
    const t = done[0];
    expect(t.durationSec).toBeGreaterThan(30);
    expect(t.bpm!.value).toBeCloseTo(100, -0.5);
    expect(t.bpm!.confidence).toBeGreaterThan(0.6);
    expect(t.key!.value).toEqual({ tonic: 0, mode: 'major' });
    expect(t.bands!.value.low + t.bands!.value.mid + t.bands!.value.high).toBeCloseTo(1, 1);
    expect(live.length).toBeGreaterThan(400); // ≈10 per second
    expect(live.some((a) => a.pulse > 0.6)).toBe(true);
  });
  it('a gap of silence splits two songs; nothing is stored for speech alone', () => {
    const tracks: TrackSummary[] = [];
    const core = new ListenerCore(SR, estimator, { track: (t) => t.finished && tracks.push(t) });
    feed(core, music(30, 120, 57, true));
    feed(core, silence(3));
    feed(core, music(30, 90, 62, false));
    feed(core, silence(3));
    feed(core, speech(30));
    feed(core, silence(3));
    expect(tracks.length).toBe(2);
    expect(tracks[0].key!.value).toEqual({ tonic: 9, mode: 'minor' });
    expect(tracks[1].key!.value).toEqual({ tonic: 2, mode: 'major' });
    expect(Math.abs(tracks[1].bpm!.value - 90)).toBeLessThan(4);
  });
  it('live energy follows loudness changes within a song', () => {
    const live: LiveAtmosphere[] = [];
    const core = new ListenerCore(SR, null, { live: (a) => live.push(a) });
    feed(core, music(10, 120, 57, true, 0.05));
    const quiet = last(live)!.energy;
    feed(core, music(2, 120, 57, true, 0.4));
    expect(last(live)!.energy).toBeGreaterThan(quiet + 0.2);
  });
  it('song-change heuristic needs both harmony and tempo to change', () => {
    const a = { bpm: 120, chroma: [1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0] };
    expect(isNewSong(a, { bpm: 120, chroma: [0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0] })).toBe(false);
    expect(isNewSong(a, { bpm: 95, chroma: [0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0] })).toBe(true);
    expect(isNewSong(a, { bpm: 240, chroma: a.chroma })).toBe(false);
  });
});

import { parsePairing } from '../services/listenerClient';
describe('listener pairing link', () => {
  it('reads port and token from the fragment', () => {
    expect(parsePairing('#listener=47800.abcdef0123456789abcdef')).toEqual({ port: 47800, token: 'abcdef0123456789abcdef' });
    expect(parsePairing('#x=1&listener=47801.abcdef0123456789abcdef')?.port).toBe(47801);
  });
  it('rejects malformed links', () => {
    expect(parsePairing('#listener=80.abcdef0123456789abcdef')).toBeNull();
    expect(parsePairing('#listener=47800.short')).toBeNull();
    expect(parsePairing('')).toBeNull();
  });
});
