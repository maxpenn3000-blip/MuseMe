/**
 * Stage B — canonical colour identity of a track (+ Stage D calibration hook).
 *
 * Emotion first: perceived valence and arousal estimates set lightness,
 * hue and chroma. Residual acoustic features (what affect does NOT already
 * explain — see features.ts) then refine the colour within tight bounds.
 *
 * There is NO key→hue, note→hue or genre→hue mapping.
 *
 * Every parameter below carries a `basis`:
 *   'research-direction' — the DIRECTION of the effect follows the literature
 *                          summarised in docs/RESEARCH.md (chiefly Palmer et
 *                          al. 2013). The magnitude is still our choice.
 *   'heuristic'          — an engineering/design choice. Untested. To be
 *                          evaluated in the listener study (docs/RESEARCH.md).
 * Nothing here is a scientifically established coefficient.
 */
import { gamutMapOklch, maxChroma, type LCH, type RGB } from './color';
import { extractFeatures, type FeatureModel, type MusicalFeatures } from './features';
import type { AudioAnalysis } from '../data/types';

type Basis = 'research-direction' | 'heuristic';
interface Param<T> {
  value: T;
  basis: Basis;
  note: string;
}

export const COLOR_MODEL = {
  lightness: {
    value: { base: 0.3, valence: 0.34, arousal: 0.12, min: 0.24, max: 0.86 },
    basis: 'research-direction',
    note: 'Faster, major-mode music was matched with lighter colours (Palmer 2013); we route this through the valence/arousal estimates, as emotion mediated the associations (Palmer 2013; Whiteford 2018). Magnitudes are ours.',
  } as Param<{ base: number; valence: number; arousal: number; min: number; max: number }>,
  hueValenceAxis: {
    value: { negative: 260, positive: 110 },
    basis: 'research-direction',
    note: 'Faster/major ↔ yellower, slower/minor ↔ bluer (Palmer 2013), interpreted through valence as the mediating dimension. Exact hue angles are ours; major/minor effects are culturally contingent.',
  } as Param<{ negative: number; positive: number }>,
  hueArousalSpread: {
    value: { calmNegative: 260, calmPositive: 125, energeticPositive: 88, energeticNegative: 25 },
    basis: 'heuristic',
    note: 'How the blue↔yellow axis bends with arousal: calm passes through teal, energetic through red/orange. Design choice for a legible landscape; uncertain.',
  } as Param<{ calmNegative: number; calmPositive: number; energeticPositive: number; energeticNegative: number }>,
  chroma: {
    value: { base: 0.42, arousal: 0.5, valence: 0.08 },
    basis: 'research-direction',
    note: 'Faster/major music ↔ more saturated colours (Palmer 2013). Assigning this mainly to arousal is our interpretation. Expressed as a fraction of the displayable chroma at that L and h.',
  } as Param<{ base: number; arousal: number; valence: number }>,
  hueConfidence: {
    value: { min: 0.75, from: 0.25, to: 0.8 },
    basis: 'heuristic',
    note: 'Where the valence/arousal corners pull hue in different directions, chroma is reduced (×0.75–1) so ambiguous emotion reads as less saturated, not as an unstable hue.',
  } as Param<{ min: number; from: number; to: number }>,
  residualBrightness: {
    value: { perZ: 0.022, maxDelta: 0.045 },
    basis: 'heuristic',
    note: 'Brightness not explained by affect nudges lightness. Bounded so it refines, never overrides.',
  } as Param<{ perZ: number; maxDelta: number }>,
  residualTension: {
    value: { towardHue: 25, perZ: 0.05, max: 0.1 },
    basis: 'heuristic',
    note: 'Unexplained harmonic tension pulls the hue slightly toward the tense (red) corner. Untested.',
  } as Param<{ towardHue: number; perZ: number; max: number }>,
  uncertainty: {
    value: { min: 0.5 },
    basis: 'heuristic',
    note: 'Less certain emotion estimates are shown less saturated (chroma × 0.5–1 by confidence); unanalysed songs are neutral grey. Communicates uncertainty instead of a confident wrong colour.',
  } as Param<{ min: number }>,
} as const;

export type ColorModelVariant = 'affect' | 'affect+acoustic';

/** Stage D — bounded per-listener calibration (not used by default). */
export interface Calibration {
  hueShiftDeg: number;
  chromaScale: number;
  lightnessShift: number;
}
export const CALIBRATION_BOUNDS = { hueShiftDeg: 12, chromaScale: [0.85, 1.15], lightnessShift: 0.04 } as const;
export const NO_CALIBRATION: Calibration = { hueShiftDeg: 0, chromaScale: 1, lightnessShift: 0 };

export function boundCalibration(c: Calibration): Calibration {
  const B = CALIBRATION_BOUNDS;
  const cl = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(x) ? x : 0));
  return {
    hueShiftDeg: cl(c.hueShiftDeg, -B.hueShiftDeg, B.hueShiftDeg),
    chromaScale: cl(c.chromaScale || 1, B.chromaScale[0], B.chromaScale[1]),
    lightnessShift: cl(c.lightnessShift, -B.lightnessShift, B.lightnessShift),
  };
}

const DEG = Math.PI / 180;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * Hue from the four valence/arousal corners, blended as unit vectors.
 * `strength` (0..1) is the length of the blended vector: where the corners
 * pull in different directions the hue is less determined.
 */
export function affectHueVector(valence: number, arousal: number): { h: number; strength: number } {
  const s = COLOR_MODEL.hueArousalSpread.value;
  const corners: [number, number][] = [
    [s.calmNegative, (1 - valence) * (1 - arousal)],
    [s.calmPositive, valence * (1 - arousal)],
    [s.energeticPositive, valence * arousal],
    [s.energeticNegative, (1 - valence) * arousal],
  ];
  let x = 0;
  let y = 0;
  for (const [h, w] of corners) {
    x += Math.cos(h * DEG) * w;
    y += Math.sin(h * DEG) * w;
  }
  return { h: (Math.atan2(y, x) / DEG + 360) % 360, strength: Math.hypot(x, y) };
}

export function affectHue(valence: number, arousal: number): number {
  return affectHueVector(valence, arousal).h;
}

function mixHue(a: number, b: number, t: number): number {
  let d = b - a;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return (a + d * t + 360) % 360;
}

export interface ColorIdentity {
  /** Canonical OKLCH (before gamut mapping; C is already within gamut). */
  lch: LCH;
  /** Linear sRGB, gamut-mapped. */
  rgb: RGB;
}

export function colorIdentity(f: MusicalFeatures, variant: ColorModelVariant = 'affect+acoustic', cal: Calibration = NO_CALIBRATION): ColorIdentity {
  const M = COLOR_MODEL;
  const { valence: v, arousal: a } = f.affect;
  const lv = M.lightness.value;
  let L = lv.base + lv.valence * v + lv.arousal * a;
  const hv = affectHueVector(v, a);
  let h = hv.h;
  if (variant === 'affect+acoustic') {
    const rb = M.residualBrightness.value;
    L += clamp(f.residual.brightness * rb.perZ, -rb.maxDelta, rb.maxDelta);
    const rt = M.residualTension.value;
    h = mixHue(h, rt.towardHue, clamp(f.residual.tension * rt.perZ, 0, rt.max));
  }
  const c = boundCalibration(cal);
  L = clamp(L + c.lightnessShift, lv.min, lv.max);
  h = (h + c.hueShiftDeg + 360) % 360;
  const cv = M.chroma.value;
  // where the affect corners disagree the hue is weakly determined: show
  // less chroma there instead of a confident, unstable hue (heuristic)
  const hc = M.hueConfidence.value;
  const hueConfidence = hc.min + (1 - hc.min) * smoothstep(hc.from, hc.to, hv.strength);
  const rel = clamp((cv.base + cv.arousal * a + cv.valence * v) * hueConfidence * c.chromaScale, 0.1, 0.95);
  const um = M.uncertainty.value.min;
  const certainty = f.confidence <= 0 ? 0 : um + (1 - um) * clamp(f.confidence, 0, 1);
  const C = rel * certainty * maxChroma(L, h);
  const lch = { L, C, h };
  return { lch, rgb: gamutMapOklch(lch) };
}

export function trackColor(a: AudioAnalysis, variant?: ColorModelVariant, model?: FeatureModel): ColorIdentity {
  return colorIdentity(extractFeatures(a, model), variant);
}
