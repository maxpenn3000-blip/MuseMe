/** Geometry of the floating YouTube window (pure; unit-tested). */

/** Smallest width the user can resize to (16:9 at YouTube's 200 px minimum height). */
export const MIN_FLOAT_W = Math.round((200 * 16) / 9);

/**
 * Floating window size: 16:9, never below 200×200 (YouTube minimum), never
 * larger than the screen. `preferredW` is the width the user resized it to;
 * without it, as large as comfortably fits.
 */
export function floatSize(vw: number, vh: number, preferredW?: number): { w: number; h: number } {
  const margin = 16;
  const maxW = Math.min(vw - 2 * margin, ((vh - 80) * 16) / 9);
  let w = preferredW ? Math.min(maxW, Math.max(MIN_FLOAT_W, preferredW)) : Math.min(vw - 2 * margin, 640, (vh * 0.42 * 16) / 9);
  let h = (w * 9) / 16;
  if (h < 200) {
    // keep 200 px of height; letterbox if the screen is too narrow for 16:9 at that height
    h = 200;
    w = Math.max(200, Math.min(vw - 2 * margin, (200 * 16) / 9));
  }
  return { w: Math.round(w), h: Math.round(h) };
}

/** Snap points as fractions of the viewport (centre of the window). */
const SNAPS = [
  { x: 0.5, y: 0.5 },
  { x: 0.5, y: 0.3 },
  { x: 0.5, y: 0.68 },
];

/** Where a released window settles: fling projection, then the nearest snap point if close, clamped on screen. */
export function settleTarget(
  pos: { x: number; y: number },
  vel: { x: number; y: number },
  vw: number,
  vh: number,
  size: { w: number; h: number },
): { x: number; y: number } {
  let x = pos.x + vel.x * 0.18;
  let y = pos.y + vel.y * 0.18;
  const radius = Math.min(vw, vh) * 0.2;
  let best: { x: number; y: number } | null = null;
  let bestD = Infinity;
  for (const s of SNAPS) {
    const d = Math.hypot(x - s.x * vw, y - s.y * vh);
    if (d < bestD) {
      bestD = d;
      best = { x: s.x * vw, y: s.y * vh };
    }
  }
  if (best && bestD < radius) ({ x, y } = best);
  return clampCentre({ x, y }, vw, vh, size);
}

export function clampCentre(p: { x: number; y: number }, vw: number, vh: number, size: { w: number; h: number }) {
  const m = 8;
  return {
    x: Math.min(vw - m - size.w / 2, Math.max(m + size.w / 2, p.x)),
    // leave room for the grip below the window
    y: Math.min(vh - m - 40 - size.h / 2, Math.max(m + size.h / 2, p.y)),
  };
}
