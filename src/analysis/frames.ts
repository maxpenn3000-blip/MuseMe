/**
 * Short-window spectral measurements (≈46 ms windows, ≈23 ms hop at 44.1/48 kHz).
 * Everything here is MEASURED from the samples given; nothing is inferred.
 */
import { fft, hann } from './fft';

export interface FrameFeatures {
  /** seconds since the analyser started */
  t: number;
  /** RMS level in dBFS (−120 for digital silence) */
  db: number;
  /** share of spectral energy per band (sum ≈ 1): 20–250 Hz, 250–4000 Hz, 4–16 kHz */
  low: number;
  mid: number;
  high: number;
  /** spectral centroid, Hz */
  centroidHz: number;
  /** spectral flatness 0 (tonal) … 1 (noise), 100 Hz–5 kHz */
  flatness: number;
  /** positive spectral flux (onset strength), log-magnitude */
  flux: number;
  /** 12-bin chroma (C…B), normalised to max 1; zeros when silent */
  chroma: Float32Array;
}

export class FrameAnalyzer {
  readonly size = 2048;
  readonly hop = 1024;
  private win = hann(this.size);
  private buf = new Float32Array(this.size);
  private fill = 0;
  private re = new Float32Array(this.size);
  private im = new Float32Array(this.size);
  private prevLog = new Float32Array(this.size / 2);
  private pcOfBin: Int8Array;
  private frames = 0;

  constructor(readonly sampleRate: number) {
    const bins = this.size / 2;
    this.pcOfBin = new Int8Array(bins).fill(-1);
    for (let k = 1; k < bins; k++) {
      const f = (k * sampleRate) / this.size;
      if (f < 55 || f > 5000) continue;
      const midi = 69 + 12 * Math.log2(f / 440);
      this.pcOfBin[k] = ((Math.round(midi) % 12) + 12) % 12;
    }
  }

  /** Feed mono samples; returns the frames completed by them. */
  push(samples: Float32Array): FrameFeatures[] {
    const out: FrameFeatures[] = [];
    let i = 0;
    while (i < samples.length) {
      const take = Math.min(samples.length - i, this.size - this.fill);
      this.buf.set(samples.subarray(i, i + take), this.fill);
      this.fill += take;
      i += take;
      if (this.fill === this.size) {
        out.push(this.analyse());
        this.buf.copyWithin(0, this.hop);
        this.fill = this.size - this.hop;
      }
    }
    return out;
  }

  private analyse(): FrameFeatures {
    const n = this.size;
    const sr = this.sampleRate;
    let sq = 0;
    for (let i = 0; i < n; i++) {
      const x = this.buf[i];
      sq += x * x;
      this.re[i] = x * this.win[i];
      this.im[i] = 0;
    }
    const rms = Math.sqrt(sq / n);
    const db = rms > 1e-6 ? 20 * Math.log10(rms) : -120;
    fft(this.re, this.im);
    const bins = n / 2;
    let eLow = 0, eMid = 0, eHigh = 0, eAll = 0, cNum = 0;
    let flatLog = 0, flatLin = 0, flatN = 0, flux = 0;
    const chroma = new Float32Array(12);
    for (let k = 1; k < bins; k++) {
      const p = this.re[k] * this.re[k] + this.im[k] * this.im[k];
      const f = (k * sr) / n;
      const mag = Math.sqrt(p);
      if (f >= 20 && f < 250) eLow += p;
      else if (f >= 250 && f < 4000) eMid += p;
      else if (f >= 4000 && f < 16000) eHigh += p;
      if (f >= 20 && f < 16000) {
        eAll += p;
        cNum += p * f;
      }
      if (f >= 100 && f <= 5000) {
        flatLog += Math.log(p + 1e-12);
        flatLin += p + 1e-12;
        flatN++;
      }
      const lg = Math.log(1 + 100 * mag);
      const d = lg - this.prevLog[k];
      if (d > 0) flux += d;
      this.prevLog[k] = lg;
      const pc = this.pcOfBin[k];
      if (pc >= 0) chroma[pc] += p;
    }
    const tot = eLow + eMid + eHigh || 1e-12;
    const flatness = flatN ? Math.exp(flatLog / flatN) / (flatLin / flatN) : 1;
    let cmax = 0;
    for (let i = 0; i < 12; i++) cmax = Math.max(cmax, chroma[i]);
    if (cmax > 0) for (let i = 0; i < 12; i++) chroma[i] /= cmax;
    const t = (this.frames++ * this.hop) / sr;
    return {
      t,
      db,
      low: eLow / tot,
      mid: eMid / tot,
      high: eHigh / tot,
      centroidHz: eAll > 0 ? cNum / eAll : 0,
      flatness,
      flux: flux / bins,
      chroma,
    };
  }
}
