/** Perceptual colour helpers (OKLCH ↔ sRGB). */

export type RGB = [number, number, number];

export function oklchToLinearSrgb(L: number, C: number, hDeg: number): RGB {
  const h = (hDeg * Math.PI) / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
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

const inGamut = (c: RGB) => c.every((v) => v >= -0.0005 && v <= 1.0005);

/** OKLCH → linear sRGB, reducing chroma until the colour is displayable. */
export function oklchToLinearSrgbMapped(L: number, C: number, h: number): RGB {
  let c = C;
  let rgb = oklchToLinearSrgb(L, c, h);
  let guard = 0;
  while (!inGamut(rgb) && guard++ < 24) {
    c *= 0.88;
    rgb = oklchToLinearSrgb(L, c, h);
  }
  return rgb.map((v) => Math.min(1, Math.max(0, v))) as RGB;
}

export function linearToSrgbChannel(x: number): number {
  return x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}

export function linearToCss(rgb: RGB, alpha = 1): string {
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
    x += Math.cos((h * Math.PI) / 180) * w;
    y += Math.sin((h * Math.PI) / 180) * w;
  }
  const deg = (Math.atan2(y, x) * 180) / Math.PI;
  return (deg + 360) % 360;
}
