import { describe, expect, it } from 'vitest';
import type { TrackSummary } from '../analysis/listener';
import { analysisFromMeasurement, betterMeasurement, MeasurementMatcher, usableSummary } from './measuredAnalysis';
import { projectAnalysis } from '../engine/spatial';
import { computeFingerprint } from '../engine/fingerprint';

const T0 = 1_800_000_000_000;
function summary(over: Partial<TrackSummary> = {}): TrackSummary {
  return {
    id: 's1',
    startedAt: T0 + 2000,
    durationSec: 60,
    musicLikelihood: 0.95,
    bpm: { value: 128, confidence: 0.9, samples: 7, method: 'test' },
    key: { value: { tonic: 9, mode: 'minor' }, confidence: 0.8, samples: 7, method: 'test' },
    centroidHz: { value: 2400, confidence: 0.9, samples: 7, method: 'test' },
    bands: { value: { low: 0.6, mid: 0.35, high: 0.05 }, confidence: 0.9, samples: 7, method: 'test' },
    dynamicsDb: { value: 5, confidence: 0.9, samples: 60, method: 'test' },
    finished: false,
    ...over,
  };
}
/** the app plays `id` from T0, reporting position every second */
function played(m: MeasurementMatcher, id: string, fromSec: number, toSec: number, opts: { playing?: (t: number) => boolean } = {}) {
  let pos = 0;
  for (let t = fromSec; t <= toSec; t++) {
    const playing = opts.playing ? opts.playing(t) : true;
    m.playback(id, playing, pos, T0 + t * 1000);
    if (playing) pos += 1;
  }
}

describe('measured songs', () => {
  it('maps a measurement to a usable, real analysis', () => {
    const a = analysisFromMeasurement('yt:x', summary());
    expect(a.source).toBe('measured');
    expect(a.bpm).toBe(128);
    expect([a.key, a.mode]).toEqual([9, 'minor']);
    expect(a.provenance?.kind).toBe('listener');
    for (const v of [a.energy, a.valence, a.danceability, a.acousticness, a.brightness]) expect(v).toBeGreaterThanOrEqual(0), expect(v).toBeLessThanOrEqual(1);
    const fp = computeFingerprint(a);
    expect(fp.color.every((c) => Number.isFinite(c))).toBe(true);
  });

  it('places different-sounding songs in different places', () => {
    const fast = projectAnalysis(analysisFromMeasurement('a', summary()));
    const slow = projectAnalysis(
      analysisFromMeasurement('b', summary({ bpm: { value: 72, confidence: 0.9, samples: 7, method: 't' }, centroidHz: { value: 700, confidence: 1, samples: 7, method: 't' }, dynamicsDb: { value: 14, confidence: 1, samples: 60, method: 't' } })),
    );
    expect(Math.hypot(fast.x - slow.x, fast.y - slow.y)).toBeGreaterThan(2);
    expect(fast.y).toBeGreaterThan(slow.y); // more intense sits higher
  });

  it('needs tempo, key and at least 40 s of music', () => {
    expect(usableSummary(summary())).toBe(true);
    expect(usableSummary(summary({ durationSec: 30 }))).toBe(false);
    expect(usableSummary(summary({ key: undefined }))).toBe(false);
  });

  it('attributes a session to the song that played here the whole time', () => {
    const m = new MeasurementMatcher();
    played(m, 'yt:a', 0, 63);
    expect(m.attribute(summary(), T0 + 63000)).toBe('yt:a');
  });

  it('rejects a session that started before the song', () => {
    const m = new MeasurementMatcher();
    played(m, 'yt:a', 0, 70);
    expect(m.attribute(summary({ startedAt: T0 - 10000 }), T0 + 63000)).toBeNull();
  });

  it('rejects a session when the song was mostly paused (other audio, ads)', () => {
    const m = new MeasurementMatcher();
    played(m, 'yt:a', 0, 63, { playing: (t) => t < 20 });
    expect(m.attribute(summary(), T0 + 63000)).toBeNull();
  });

  it('rejects a session after the song changed', () => {
    const m = new MeasurementMatcher();
    played(m, 'yt:a', 0, 30);
    played(m, 'yt:b', 31, 63);
    expect(m.attribute(summary(), T0 + 63000)).toBeNull();
  });

  it('only replaces a measurement with a clearly better one', () => {
    const short = analysisFromMeasurement('x', summary({ durationSec: 45 }));
    const long = analysisFromMeasurement('x', summary({ durationSec: 120 }));
    expect(betterMeasurement(undefined, short)).toBe(true);
    expect(betterMeasurement(short, long)).toBe(true);
    expect(betterMeasurement(long, short)).toBe(false);
  });
});
