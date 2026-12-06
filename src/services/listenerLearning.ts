/**
 * Connects Sonic Listener measurements to the songs you play here: when a
 * song played in Sonic Landscape for a whole measured session, its
 * measurement is saved to it (see measuredAnalysis.ts for the rules).
 */
import { applyMeasurement, getState, subscribe } from '../state/store';
import { onSummary } from './listenerClient';
import { analysisFromMeasurement, MeasurementMatcher } from './measuredAnalysis';

let started_ = false;
export function initListenerLearning() {
  if (started_) return;
  started_ = true;
  const matcher = new MeasurementMatcher();
  const feed = () => {
    const p = getState().player;
    const id = p.trackId && p.trackId.startsWith('yt:') ? p.trackId : null;
    matcher.playback(id, p.playing, p.position);
  };
  subscribe(feed);
  // the store only updates on change: keep the clock going while paused or idle
  window.setInterval(feed, 1000);

  // ongoing sessions are used once long enough; finished ones always get a final look
  const lastApplied = new Map<string, number>();
  onSummary((s, finished) => {
    const id = matcher.attribute(s);
    if (!id) return;
    const prev = lastApplied.get(s.id) ?? 0;
    // ongoing: once at ≥ 40 s, then again at most every 60 s of extra listening
    if (!finished && prev && s.durationSec < prev + 60) return;
    lastApplied.set(s.id, s.durationSec);
    applyMeasurement(id, analysisFromMeasurement(id, s));
  });
}
