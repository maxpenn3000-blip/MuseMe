/**
 * Perceptual colour engine (OKLab / OKLCH ↔ linear sRGB).
 *
 * - Conversions use Björn Ottosson's published OKLab matrices.
 * - Gamut mapping follows the CSS Color 4 approach: keep lightness and hue,
 *   binary-search the chroma, and accept a clipped colour once it is within
 *   a just-noticeable difference (ΔE_OK < 0.02) of the unclipped one. This
 *   avoids the hue shifts and flat patches of naive RGB clipping.
 * - Displayable chroma depends on lightness AND hue (`maxChroma`), so the
 *   identity model specifies chroma relative to what the display can show.
 * - Interpolation: plain OKLab, hue-aware OKLCH (shorter arc), and a
 *   chroma-preserving OKLab variant (an engineering heuristic to compare,
 *   not an established result — see docs/RESEARCH.md).
 */

export type RGB = [number, number, number];
export type Lab = [number, number, number];
export interface LCH {
  L: number;
  C: number;
  h: number; // degrees
}

const DEG = Math.PI / 180;

export function oklabToLinearSrgb([L, a, b]: Lab): RGB {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ ** 3;
  const m = m_ ** 3;
  const s = s_ ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

export function linearSrgbToOklab([r, g, b]: RGB): Lab {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function lchToLab({ L, C, h }: LCH): Lab {
  return [L, C * Math.cos(h * DEG), C * Math.sin(h * DEG)];
}

export function labToLch([L, a, b]: Lab): LCH {
  const C = Math.hypot(a, b);
  const h = C < 1e-7 ? 0 : (Math.atan2(b, a) / DEG + 360) % 360;
  return { L, C, h };
}

export function oklchToLinearSrgb(L: number, C: number, hDeg: number): RGB {
  return oklabToLinearSrgb(lchToLab({ L, C, h: hDeg }));
}

const EPS = 0.0001;
export const inGamut = (c: RGB) => c.every((v) => v >= -EPS && v <= 1 + EPS);
const clip = (c: RGB): RGB => c.map((v) => Math.min(1, Math.max(0, v))) as RGB;

/** ΔE_OK: euclidean distance in OKLab. */
export function deltaEOK(a: Lab, b: Lab): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** Just-noticeable difference used by the gamut mapper (CSS Color 4). */
export const GAMUT_JND = 0.02;

/**
 * Map an OKLCH colour into the sRGB gamut, preserving lightness and hue.
 * Returns linear sRGB in 0..1.
 */
export function gamutMapOklch(c: LCH): RGB {
  if (c.L >= 1) return [1, 1, 1];
  if (c.L <= 0) return [0, 0, 0];
  const direct = oklchToLinearSrgb(c.L, c.C, c.h);
  if (inGamut(direct)) return clip(direct);
  let lo = 0;
  let hi = c.C;
  let best = clip(oklchToLinearSrgb(c.L, 0, c.h));
  while (hi - lo > 1e-4) {
    const mid = (lo + hi) / 2;
    const cand = oklchToLinearSrgb(c.L, mid, c.h);
    if (inGamut(cand)) {
      lo = mid;
      best = clip(cand);
    } else {
      const clipped = clip(cand);
      if (deltaEOK(linearSrgbToOklab(clipped), lchToLab({ L: c.L, C: mid, h: c.h })) < GAMUT_JND) {
        best = clipped;
        lo = mid;
      } else hi = mid;
    }
  }
  return best;
}

/** Back-compatible name used across the app. */
export function oklchToLinearSrgbMapped(L: number, C: number, h: number): RGB {
  return gamutMapOklch({ L, C, h });
}

/** Largest chroma displayable in sRGB at this lightness and hue. */
export function maxChroma(L: number, h: number): number {
  if (L <= 0 || L >= 1) return 0;
  let lo = 0;
  let hi = 0.4;
  for (let i = 0; i < 22; i++) {
    const mid = (lo + hi) / 2;
    if (inGamut(oklchToLinearSrgb(L, mid, h))) lo = mid;
    else hi = mid;
  }
  return lo;
}

/* ───────────── interpolation ───────────── */

export function mixOklab(a: Lab, b: Lab, t: number): Lab {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** Hue-aware OKLCH interpolation along the shorter arc. */
export function mixOklch(a: LCH, b: LCH, t: number): LCH {
  // an achromatic end takes the other end's hue (CSS "powerless hue")
  let ha = a.h;
  let hb = b.h;
  if (a.C < 1e-4) ha = hb;
  if (b.C < 1e-4) hb = ha;
  let d = hb - ha;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return { L: a.L + (b.L - a.L) * t, C: a.C + (b.C - a.C) * t, h: (ha + d * t + 360) % 360 };
}

/**
 * Weighted blend of many colours in OKLab, optionally chroma-preserving.
 *
 * Averaging a,b vectors of opposing hues cancels chroma (the "grey mud"
 * problem). With `preserve` = k ∈ [0,1] the blended chroma is pulled toward
 * the weighted mean of the source chromas: C = mix(|ā,b̄|, mean C, k), hue
 * unchanged. Where the hues almost cancel (|ā,b̄| ≪ mean C) the mean hue is
 * undefined, so k fades to 0 there and the blend falls back to plain OKLab. k is an engineering parameter to be tested, not a finding.
 * The renderer implements the same formula in its resolve shader.
 */
export function blendOklab(items: { lab: Lab; w: number }[], preserve = 0): Lab {
  let W = 0;
  let L = 0;
  let a = 0;
  let b = 0;
  let C = 0;
  for (const { lab, w } of items) {
    W += w;
    L += lab[0] * w;
    a += lab[1] * w;
    b += lab[2] * w;
    C += Math.hypot(lab[1], lab[2]) * w;
  }
  if (W <= 0) return [0, 0, 0];
  L /= W;
  a /= W;
  b /= W;
  C /= W;
  const mag = Math.hypot(a, b);
  // fade preservation where hues cancel (mean hue undefined → no pinwheel)
  const k = Math.min(1, preserve) * smoothstep(0.12, 0.45, mag / Math.max(1e-6, C));
  if (k <= 0 || mag < 1e-6) return [L, a, b];
  const target = mag + (C - mag) * k;
  return [L, (a / mag) * target, (b / mag) * target];
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/* ───────────── output helpers ───────────── */

export function linearToSrgbChannel(x: number): number {
  return x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}

export function linearToCss(rgb: RGB | number[], alpha = 1): string {
  const [r, g, b] = rgb.map((v) => Math.round(Math.min(1, Math.max(0, linearToSrgbChannel(v))) * 255));
  return alpha >= 1 ? `rgb(${r} ${g} ${b})` : `rgb(${r} ${g} ${b} / ${alpha})`;
}

export function mixRgb(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** Circular weighted mean of hues in degrees. */
export function circularMeanDeg(votes: { h: number; w: number }[]): number {
  let x = 0;
  let y = 0;
  for (const { h, w } of votes) {
    x += Math.cos(h * DEG) * w;
    y += Math.sin(h * DEG) * w;
  }
  return (Math.atan2(y, x) / DEG + 360) % 360;
}
