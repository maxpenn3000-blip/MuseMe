/**
 * Spatial layout of the sonic landscape.
 *
 * Positions come from a FIXED projection of the fingerprint (not from a
 * per-collection optimiser), so a track's coordinates never depend on which
 * other tracks are present. When a new track would overlap an existing one,
 * only the NEW track is nudged — existing tracks never move.
 *
 *   x axis: dark · melancholic  ←→  bright · euphoric
 *   y axis: still · acoustic    ←→  intense · driven
 */
import type { AudioAnalysis, Point, TrackId } from '../data/types';
import { hashString } from '../data/rng';
import { tempoNorm } from './fingerprint';

export const WORLD_SCALE = 12;
export const MIN_SPACING = 0.46;
/** Songs you add yourself keep more room around them, so each reads as its own place. */
export const USER_SPACING = 1.5;

export function projectAnalysis(a: AudioAnalysis): Point {
  const minor = a.mode === 'minor' ? 1 : 0;
  const t = tempoNorm(a.bpm);
  const x =
    1.0 * (a.valence - 0.5) +
    0.55 * (a.brightness - 0.5) -
    0.2 * minor +
    0.22 * (a.danceability - 0.5) +
    0.12 * (a.timbre.warmth - 0.5) -
    0.18 * (a.timbre.airiness - 0.5);
  const y =
    1.0 * (a.energy - 0.5) +
    0.3 * (t - 0.5) +
    0.38 * (a.timbre.roughness - 0.5) -
    0.32 * (a.acousticness - 0.5) -
    0.12 * (a.timbre.airiness - 0.5);
  return { x: x * WORLD_SCALE, y: y * WORLD_SCALE };
}

/**
 * Incremental placement with a uniform grid for neighbour lookups.
 * `place` is idempotent per id and never moves previously placed tracks.
 */
export class SpatialIndex {
  private coords = new Map<TrackId, Point>();
  private grid = new Map<string, TrackId[]>();
  constructor(private spacing = MIN_SPACING) {}

  private cellKey(x: number, y: number): string {
    return `${Math.floor(x / this.spacing)},${Math.floor(y / this.spacing)}`;
  }

  get(id: TrackId): Point | undefined {
    return this.coords.get(id);
  }

  has(id: TrackId): boolean {
    return this.coords.has(id);
  }

  all(): Map<TrackId, Point> {
    return this.coords;
  }

  /** Pin a known coordinate (e.g. one restored from the persisted library). */
  pin(id: TrackId, p: Point): void {
    if (this.coords.has(id)) return;
    this.insert(id, p);
  }

  private insert(id: TrackId, p: Point) {
    this.coords.set(id, p);
    const k = this.cellKey(p.x, p.y);
    const bucket = this.grid.get(k);
    if (bucket) bucket.push(id);
    else this.grid.set(k, [id]);
  }

  private nearestConflict(p: Point, minDist: number): Point | null {
    const cx = Math.floor(p.x / this.spacing);
    const cy = Math.floor(p.y / this.spacing);
    const r = Math.max(1, Math.ceil(minDist / this.spacing));
    let best: Point | null = null;
    let bestD = minDist;
    for (let dx = -r; dx <= r; dx++)
      for (let dy = -r; dy <= r; dy++) {
        const bucket = this.grid.get(`${cx + dx},${cy + dy}`);
        if (!bucket) continue;
        for (const id of bucket) {
          const q = this.coords.get(id)!;
          const d = Math.hypot(q.x - p.x, q.y - p.y);
          if (d < bestD) {
            bestD = d;
            best = q;
          }
        }
      }
    return best;
  }

  place(id: TrackId, ideal: Point, minDist = this.spacing): Point {
    const existing = this.coords.get(id);
    if (existing) return existing;
    let p = { ...ideal };
    const h = hashString(id);
    const iters = minDist > this.spacing ? 120 : 40;
    for (let iter = 0; iter < iters; iter++) {
      const q = this.nearestConflict(p, minDist);
      if (!q) break;
      let dx = p.x - q.x;
      let dy = p.y - q.y;
      let d = Math.hypot(dx, dy);
      if (d < 1e-6) {
        // identical spot: deterministic direction from the id hash
        const ang = ((h % 3600) / 3600) * Math.PI * 2 + iter;
        dx = Math.cos(ang);
        dy = Math.sin(ang);
        d = 1;
      }
      const push = minDist - d + 0.01;
      // slight deterministic rotation avoids ping-ponging between two neighbours
      const rot = ((h >> (iter % 16)) & 1 ? 1 : -1) * 0.35;
      const ux = dx / d;
      const uy = dy / d;
      p = {
        x: p.x + (ux * Math.cos(rot) - uy * Math.sin(rot)) * push,
        y: p.y + (ux * Math.sin(rot) + uy * Math.cos(rot)) * push,
      };
    }
    this.insert(id, p);
    return p;
  }
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function boundsOf(points: Iterable<Point>): Bounds | null {
  let b: Bounds | null = null;
  for (const p of points) {
    if (!b) b = { minX: p.x, minY: p.y, maxX: p.x, maxY: p.y };
    else {
      b.minX = Math.min(b.minX, p.x);
      b.minY = Math.min(b.minY, p.y);
      b.maxX = Math.max(b.maxX, p.x);
      b.maxY = Math.max(b.maxY, p.y);
    }
  }
  return b;
}
