/**
 * Generated cover art. The prototype has no licensed artwork, so each track
 * gets a deterministic abstract cover derived from its fingerprint colour.
 * A real provider's artwork URL would replace this (ArtworkRef.kind = 'url').
 */
import { linearToCss, mixRgb, type RGB } from '../engine/color';
import type { TrackView } from '../engine/world';

const cache = new Map<string, string>();

export function artworkCss(v: TrackView): string {
  if (v.track.artwork.kind === 'url' && v.track.artwork.url) return `center/cover url("${v.track.artwork.url}")`;
  const hit = cache.get(v.track.id);
  if (hit) return hit;
  const seed = v.track.artwork.seed ?? 0;
  const c = v.fingerprint.color as RGB;
  const dark = mixRgb(c, [0.005, 0.004, 0.01], 0.72);
  const light = mixRgb(c, [1, 0.97, 0.92], 0.35);
  const angle = seed % 360;
  const x = 20 + (seed >> 9) % 60;
  const y = 20 + (seed >> 15) % 60;
  const style = seed % 3;
  let css: string;
  if (style === 0)
    css = `radial-gradient(circle at ${x}% ${y}%, ${linearToCss(light)} 0%, ${linearToCss(c)} 32%, ${linearToCss(dark)} 100%)`;
  else if (style === 1)
    css = `linear-gradient(${angle}deg, ${linearToCss(dark)} 0%, ${linearToCss(c)} 55%, ${linearToCss(light)} 100%)`;
  else
    css = `conic-gradient(from ${angle}deg at ${x}% ${y}%, ${linearToCss(c)}, ${linearToCss(dark)}, ${linearToCss(light)}, ${linearToCss(c)})`;
  cache.set(v.track.id, css);
  return css;
}

export function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}
