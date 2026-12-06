// Runs the analysis off the main thread: PCM in, events out.
import { parentPort } from 'node:worker_threads';
import { ListenerCore } from '../../src/analysis/listener';
import { essentiaEstimator } from '../../src/analysis/essentia';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { Essentia, EssentiaWASM } = require('essentia.js');
const estimator = essentiaEstimator(new Essentia(EssentiaWASM));

let core: ListenerCore | null = null;
const make = (sr: number) =>
  new ListenerCore(sr, estimator, {
    state: (state, evidence) => parentPort!.postMessage({ type: 'state', state, evidence }),
    live: (live) => parentPort!.postMessage({ type: 'live', live }),
    track: (track) => parentPort!.postMessage({ type: 'track', track }),
  });

parentPort!.on('message', (m: { type: 'pcm'; sr: number; data: Float32Array } | { type: 'reset' }) => {
  if (m.type === 'reset') {
    core = null;
    return;
  }
  if (!core || core.sampleRate !== m.sr) core = make(m.sr);
  const t0 = performance.now();
  core.push(m.data);
  const ms = performance.now() - t0;
  if (ms > 50) parentPort!.postMessage({ type: 'slow', ms });
});
parentPort!.postMessage({ type: 'ready', estimator: estimator.name });
