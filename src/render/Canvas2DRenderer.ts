/**
 * Fallback field renderer for devices without WebGL2 float targets.
 * Lower fidelity (no domain warp / grain) but the same layout and colours.
 */
import { linearToCss } from '../engine/color';
import type { CameraState, FieldRenderer, FieldUniforms, RenderPoint } from './types';

export class Canvas2DRenderer implements FieldRenderer {
  readonly kind = 'canvas2d' as const;
  private ctx: CanvasRenderingContext2D;
  private w = 1;
  private h = 1;

  constructor(private canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D unavailable');
    this.ctx = ctx;
  }

  resize(cssW: number, cssH: number) {
    // render small and let CSS upscale — it's a soft field anyway
    this.w = Math.max(16, Math.round(cssW / 3));
    this.h = Math.max(16, Math.round(cssH / 3));
    this.canvas.width = this.w;
    this.canvas.height = this.h;
  }

  render(points: RenderPoint[], cam: CameraState, u: FieldUniforms, splatsDirty: boolean) {
    // measured audio (Sonic Listener): cheap whole-view response via CSS
    const pl = u.play;
    const live = pl.fxGain > 1.5 && pl.amount > 0;
    const st = this.canvas.style;
    if (live) {
      const anim = u.animate ? 1 : 0;
      st.filter = `brightness(${(1 + pl.lightness * 2 + 0.25 * pl.pulse * anim).toFixed(3)}) saturate(${(pl.chroma * (1 + 0.2 * pl.bass * anim)).toFixed(3)})`;
      st.transform = `scale(${(1 + 0.05 * pl.bass * anim).toFixed(4)})`;
      this.liveStyled = true;
    } else if (this.liveStyled) {
      st.filter = '';
      st.transform = '';
      this.liveStyled = false;
    }
    if (!splatsDirty) return;
    const { ctx, w, h } = this;
    const k = w / (this.canvas.clientWidth || w * 3);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = linearToCss([u.meanColor[0] * 0.18, u.meanColor[1] * 0.18, u.meanColor[2] * 0.18]);
    ctx.fillRect(0, 0, w, h);
    const r = u.sigma * 2.6 * cam.scale * k;
    for (const p of points) {
      if (p.presence < 0.01) continue;
      const sx = ((p.x - cam.x) * cam.scale) * k + w / 2;
      const sy = h / 2 - (p.y - cam.y) * cam.scale * k;
      if (sx < -r || sy < -r || sx > w + r || sy > h + r) continue;
      const moodW = u.moodActive ? (p.highlight > 0.5 ? 1 : 0.25) : 1;
      const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, r);
      g.addColorStop(0, linearToCss(p.color, 0.55 * p.presence * moodW * (p.discovery ? 0.6 : 1)));
      g.addColorStop(1, linearToCss(p.color, 0));
      ctx.fillStyle = g;
      ctx.fillRect(sx - r, sy - r, r * 2, r * 2);
    }
  }

  private liveStyled = false;

  dispose() {}
}
