import type { TrackId } from '../data/types';

/** Per-track state the renderer animates. Coordinates are world units. */
export interface RenderPoint {
  id: TrackId;
  x: number;
  y: number;
  color: [number, number, number]; // linear sRGB
  texture: number;
  motion: number;
  /** 0..1 animated fade (add/remove, world switch). */
  presence: number;
  presenceTarget: number;
  /** 0..1 mood highlight; 1 when no mood is active. */
  highlight: number;
  highlightTarget: number;
  /** 1 = external discovery recommendation (not in the library). */
  discovery: number;
  discoveryTarget: number;
  /** In the user's library (used for markers in Discover). */
  owned: boolean;
  priority: number;
}

export interface CameraState {
  x: number;
  y: number;
  /** CSS pixels per world unit. */
  scale: number;
}

export interface FieldUniforms {
  /** Gaussian sigma in world units. */
  sigma: number;
  /** True when a mood lens is active. */
  moodActive: boolean;
  /** Mean colour of the visible collection (linear). */
  meanColor: [number, number, number];
  time: number;
  animate: boolean;
  /** Time-of-day atmosphere. */
  tint: [number, number, number];
  exposure: number;
}

export interface FieldRenderer {
  readonly kind: 'webgl2' | 'canvas2d';
  resize(cssW: number, cssH: number, dpr: number): void;
  /** Re-accumulate the splats (only needed when camera/points change). */
  render(points: RenderPoint[], cam: CameraState, u: FieldUniforms, splatsDirty: boolean): void;
  dispose(): void;
}
