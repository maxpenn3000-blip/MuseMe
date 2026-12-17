/**
 * Landscape: the interactive surface. Owns the field renderer, camera,
 * gestures, the overlay canvas (dots, lineage lines, rings) and the label
 * layer. Runs its own rAF loop and reads app state directly — React is not
 * involved per frame.
 */
import type { TrackId } from '../data/types';
import { linearToCss, type RGB } from '../engine/color';
import { similarity } from '../engine/fingerprint';
import { ExpressionFollower, NEUTRAL_MODULATION, simulatedFrame, type Modulation } from '../engine/expression';
import { groupNeighborhoods, type NeighborhoodInstance } from '../engine/neighborhoods';
import { RELATION_LABEL } from '../engine/relationships';
import { boundsOf } from '../engine/spatial';
import type { CatalogIndex } from '../engine/world';
import { atmosphere } from '../services/context';
import { liveAtmosphere } from '../services/listenerClient';
import {
  addToLibrary,
  getState,
  inspect,
  loadTrack,
  moodListeningPath,
  removeFromLibrary,
  select,
  subscribe,
  type AppState,
} from '../state/store';
import { artworkCss } from '../ui/artwork';
import { Canvas2DRenderer } from './Canvas2DRenderer';
import { WebGLGradientRenderer } from './GradientRenderer';
import type { CameraState, FieldRenderer, RenderPoint } from './types';

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Zoom thresholds (in "u" — zoom relative to a ~20-unit view). */
export const LEVEL2 = 1.5;
export const LEVEL3 = 3.2;
const MAX_U = 14;
const LONG_PRESS_MS = 520;

interface Pointer {
  id: number;
  x: number;
  y: number;
  startX: number;
  startY: number;
  t0: number;
}

interface LabelEl {
  el: HTMLDivElement;
  art: HTMLDivElement;
  title: HTMLDivElement;
  sub: HTMLDivElement;
  id: TrackId | null;
}

export class Landscape {
  readonly fieldCanvas: HTMLCanvasElement;
  private overlay: HTMLCanvasElement;
  private octx: CanvasRenderingContext2D;
  private labelLayer: HTMLDivElement;
  private hoodLayer: HTMLDivElement;
  private focusCard: HTMLDivElement;
  private renderer: FieldRenderer;
  private points = new Map<TrackId, RenderPoint>();
  private active: RenderPoint[] = [];
  private cam: CameraState = { x: 0, y: 0, scale: 20 };
  private target: CameraState | null = null;
  private w = 1;
  private h = 1;
  private dpr = 1;
  private raf = 0;
  private lastT = 0;
  private time = 0;
  private lastState: AppState | null = null;
  private lastCmdNonce = -1;
  private dirty = true;
  private pointers = new Map<number, Pointer>();
  private longPressTimer: number | undefined;
  private moved = false;
  private velocity = { x: 0, y: 0 };
  private lastMove = { t: 0, x: 0, y: 0 };
  private lastTap = { t: 0, x: 0, y: 0 };
  private pinchStart: { dist: number; scale: number; world: { x: number; y: number } } | null = null;
  private labels: LabelEl[] = [];
  private hoodEls = new Map<string, HTMLDivElement>();
  private hoods: NeighborhoodInstance[] = [];
  private screen = new Map<TrackId, { x: number; y: number }>();
  private labelRects: { id: TrackId; x: number; y: number; w: number; h: number }[] = [];
  private moodPathIds: TrackId[] = [];
  private reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  private unsub: () => void;
  private resizeObs: ResizeObserver;
  private focusCardId: TrackId | null = null;
  private meanColor: RGB = [0.1, 0.08, 0.12];
  private fps = { frames: 0, t: 0, value: 0 };
  /** Playback expression (Stage C): smoothed, bounded modulation. */
  private expr = new ExpressionFollower(0.5);
  /** Measured audio: shorter fast timescale so beats stay visible. */
  private liveExpr = new ExpressionFollower(0.5, { sectionSec: 2, shortSec: 0.07 });
  private exprTrack: TrackId | null = null;
  private exprPos = 0;
  private mod: Modulation = NEUTRAL_MODULATION;
  private immersiveTrack: TrackId | null = null;

  constructor(private container: HTMLElement) {
    this.fieldCanvas = document.createElement('canvas');
    this.fieldCanvas.className = 'field-canvas';
    this.fieldCanvas.setAttribute('aria-hidden', 'true');
    this.overlay = document.createElement('canvas');
    this.overlay.className = 'overlay-canvas';
    this.overlay.setAttribute('aria-hidden', 'true');
    this.hoodLayer = document.createElement('div');
    this.hoodLayer.className = 'hood-layer';
    this.hoodLayer.setAttribute('aria-hidden', 'true');
    this.labelLayer = document.createElement('div');
    this.labelLayer.className = 'label-layer';
    this.labelLayer.setAttribute('aria-hidden', 'true');
    this.focusCard = document.createElement('div');
    this.focusCard.className = 'focus-card';
    this.focusCard.hidden = true;
    container.append(this.fieldCanvas, this.overlay, this.hoodLayer, this.labelLayer, this.focusCard);
    this.octx = this.overlay.getContext('2d')!;

    let renderer: FieldRenderer;
    try {
      renderer = new WebGLGradientRenderer(this.fieldCanvas);
    } catch (e) {
      console.warn('[sonic] WebGL2 field unavailable, using Canvas2D fallback:', e);
      renderer = new Canvas2DRenderer(this.fieldCanvas);
      container.classList.add('fallback-renderer');
    }
    this.renderer = renderer;

    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(container);
    this.resize();
    this.bindInput();
    this.unsub = subscribe(() => (this.dirty = true));
    this.raf = requestAnimationFrame(this.frame);
    (window as any).__sonic = this.debugApi();
  }

  /** Exact camera, e.g. to restore the view after the Now Playing page. */
  snapshotCamera(): CameraState {
    return { ...(this.target ?? this.cam) };
  }

  restoreCamera(c: CameraState) {
    this.cam = { ...c };
    this.target = null;
    this.velocity = { x: 0, y: 0 };
    this.dirty = true;
  }

  /** Zoom around the centre of the view (buttons, keyboard). */
  zoomBy(factor: number) {
    this.zoomAnimated(this.w / 2, this.h / 2, factor);
  }

  get rendererKind() {
    return this.renderer.kind;
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.unsub();
    this.resizeObs.disconnect();
    this.renderer.dispose();
    this.container.replaceChildren();
  }

  // ── helpers ──────────────────────────────────────────────────────────────

  private get reducedMotion(): boolean {
    const pref = getState().settings.reducedMotion;
    if (pref === 'reduce') return true;
    if (pref === 'full') return false;
    return this.reducedMotionQuery.matches;
  }

  /** Zoom relative to a ~20-world-unit view of the shorter screen side. */
  private get u(): number {
    return this.cam.scale / (Math.min(this.w, this.h) / 20);
  }

  private toScreen(x: number, y: number) {
    return { x: (x - this.cam.x) * this.cam.scale + this.w / 2, y: this.h / 2 - (y - this.cam.y) * this.cam.scale };
  }

  private toWorld(sx: number, sy: number) {
    return { x: (sx - this.w / 2) / this.cam.scale + this.cam.x, y: (this.h / 2 - sy) / this.cam.scale + this.cam.y };
  }

  private resize() {
    const r = this.container.getBoundingClientRect();
    const firstSize = this.w <= 1;
    this.w = Math.max(1, r.width);
    this.h = Math.max(1, r.height);
    this.dpr = window.devicePixelRatio || 1;
    this.renderer.resize(this.w, this.h, this.dpr);
    const od = Math.min(this.dpr, 2);
    this.overlay.width = Math.round(this.w * od);
    this.overlay.height = Math.round(this.h * od);
    this.octx.setTransform(od, 0, 0, od, 0, 0);
    if (firstSize) this.fit(true);
    this.dirty = true;
  }

  private visibleIdsFor(s: AppState): { ids: TrackId[]; fitIds: TrackId[] } {
    if (!s.index) return { ids: [], fitIds: [] };
    if (s.world === 'discover') return { ids: s.index.allIds, fitIds: s.index.allIds };
    const lib = [...s.libraryIds];
    const ids = s.overlay ? [...lib, ...s.recommendations.map((r) => r.id)] : lib;
    return { ids, fitIds: lib.length ? lib : s.index.allIds };
  }

  private fitBounds() {
    const s = getState();
    const { fitIds } = this.visibleIdsFor(s);
    const pts = fitIds.map((id) => s.index?.coords(id)).filter(Boolean) as { x: number; y: number }[];
    const b = boundsOf(pts) ?? { minX: -8, minY: -8, maxX: 8, maxY: 8 };
    // Never frame less than ~12 units: tiny libraries still read as a landscape.
    const cx = (b.minX + b.maxX) / 2;
    const cy = (b.minY + b.maxY) / 2;
    const ex = Math.max(12, b.maxX - b.minX + 3);
    const ey = Math.max(12, b.maxY - b.minY + 3);
    return { cx, cy, ex, ey };
  }

  private fitScale() {
    const { ex, ey } = this.fitBounds();
    // leave room for the top bar and mini-player
    const availH = this.h - 150;
    return Math.min(this.w / ex, Math.max(120, availH) / ey);
  }

  private fit(instant = false) {
    const { cx, cy } = this.fitBounds();
    const t = { x: cx, y: cy - 10 / this.fitScale(), scale: this.fitScale() };
    this.animateTo(t, instant);
  }

  private animateTo(t: CameraState, instant = false) {
    if (instant || this.reducedMotion) {
      this.cam = { ...t };
      this.target = null;
    } else this.target = t;
    this.dirty = true;
  }

  private clampScale(scale: number) {
    const minDim = Math.min(this.w, this.h);
    const minScale = this.fitScale() * 0.6;
    const maxScale = (minDim / 20) * MAX_U;
    return Math.min(maxScale, Math.max(minScale, scale));
  }

  private zoomAt(sx: number, sy: number, factor: number) {
    const before = this.toWorld(sx, sy);
    this.cam.scale = this.clampScale(this.cam.scale * factor);
    const after = this.toWorld(sx, sy);
    this.cam.x += before.x - after.x;
    this.cam.y += before.y - after.y;
    this.target = null;
    this.dirty = true;
  }

  private focusOn(id: TrackId) {
    const p = getState().index?.coords(id);
    if (!p) return;
    const minDim = Math.min(this.w, this.h);
    const scale = Math.max(this.cam.scale, (minDim / 20) * 4.2);
    // offset slightly so the focus card and player don't cover the track
    this.animateTo({ x: p.x, y: p.y - 30 / scale, scale: this.clampScale(scale) });
  }

  // ── state → render points ────────────────────────────────────────────────

  private sync(s: AppState) {
    const index = s.index;
    if (!index) return;
    const prev = this.lastState;
    const structural =
      !prev ||
      prev.index !== s.index ||
      prev.libraryIds !== s.libraryIds ||
      prev.world !== s.world ||
      prev.overlay !== s.overlay ||
      prev.recommendations !== s.recommendations ||
      prev.moodScores !== s.moodScores ||
      prev.settings.colorModel !== s.settings.colorModel;
    if (structural) {
      const { ids } = this.visibleIdsFor(s);
      const visible = new Set(ids);
      const recs = new Set(s.world === 'library' && s.overlay ? s.recommendations.map((r) => r.id) : []);
      const affectOnly = s.settings.colorModel === 'affect';
      for (const id of index.allIds) {
        let p = this.points.get(id);
        const v = index.get(id)!;
        if (!p) {
          if (!visible.has(id)) continue;
          const c = index.coords(id)!;
          p = {
            id,
            x: c.x,
            y: c.y,
            color: v.fingerprint.color,
            lab: v.fingerprint.lab,
            texture: v.fingerprint.texture,
            motion: v.fingerprint.motion,
            presence: 0,
            presenceTarget: 0,
            highlight: 1,
            highlightTarget: 1,
            discovery: 0,
            discoveryTarget: 0,
            owned: false,
            priority: v.track.popularity,
          };
          this.points.set(id, p);
        }
        p.color = affectOnly ? v.fingerprint.colorAffectOnly : v.fingerprint.color;
        p.lab = affectOnly ? v.fingerprint.labAffectOnly : v.fingerprint.lab;
        p.presenceTarget = visible.has(id) ? 1 : 0;
        p.discoveryTarget = recs.has(id) ? 1 : 0;
        if (recs.has(id) && p.presence < 0.01) p.discovery = 1;
        p.owned = s.libraryIds.has(id);
        const ms = s.mood ? s.moodScores.get(id) ?? 0 : 1;
        p.highlightTarget = s.mood ? smoothstep(0.22, 0.6, ms) : 1;
      }
      this.active = [...this.points.values()].filter((p) => p.presence > 0.001 || p.presenceTarget > 0);
      // mean colour of the visible collection for the background atmosphere
      let r = 0, g = 0, b = 0, n = 0;
      for (const id of ids) {
        const fp = index.get(id)!.fingerprint;
        const c = affectOnly ? fp.colorAffectOnly : fp.color;
        r += c[0]; g += c[1]; b += c[2]; n++;
      }
      if (n) this.meanColor = [r / n, g / n, b / n];
      const hoodIds = s.world === 'library' ? [...s.libraryIds] : index.allIds;
      this.hoods = groupNeighborhoods(index.spatial.all(), hoodIds, index.hoodAt).filter((h) => h.members.length >= (s.world === 'discover' ? 3 : 1));
      this.moodPathIds = s.mood ? moodListeningPath() : [];
    }
    // immersive view: fly into the playing track (and follow it when it changes)
    const immTrack = s.immersive ? s.player.trackId : null;
    if (immTrack !== this.immersiveTrack) {
      this.immersiveTrack = immTrack;
      if (immTrack) this.flyInto(immTrack);
    }
    if (s.cameraCommand && s.cameraCommand.nonce !== this.lastCmdNonce) {
      this.lastCmdNonce = s.cameraCommand.nonce;
      if (s.cameraCommand.kind === 'fit') this.fit(!prev || prev.status !== 'ready');
      else if (s.cameraCommand.id) this.focusOn(s.cameraCommand.id);
    }
    this.lastState = s;
  }

  // ── frame loop ───────────────────────────────────────────────────────────

  private frame = (t: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.05, (t - (this.lastT || t)) / 1000);
    this.lastT = t;
    const reduced = this.reducedMotion;
    if (!reduced) this.time += dt;
    this.fps.frames++;
    if (t - this.fps.t > 1000) {
      this.fps.value = (this.fps.frames * 1000) / (t - this.fps.t);
      this.fps.frames = 0;
      this.fps.t = t;
    }

    const s = getState();
    if (s.status !== 'ready' || !s.index) return;
    let splatsDirty = this.dirty;
    if (this.dirty || s !== this.lastState) this.sync(s);
    this.dirty = false;

    // animate per-point values
    const k = reduced ? 1 : 1 - Math.exp(-dt * 4.5);
    let animating = false;
    for (const p of this.active) {
      for (const [cur, tgt] of [
        ['presence', 'presenceTarget'],
        ['highlight', 'highlightTarget'],
        ['discovery', 'discoveryTarget'],
      ] as const) {
        const d = p[tgt] - p[cur];
        if (Math.abs(d) > 0.002) {
          p[cur] += d * k;
          animating = true;
        } else p[cur] = p[tgt];
      }
    }
    if (animating) splatsDirty = true;
    else if (this.active.some((p) => p.presence === 0 && p.presenceTarget === 0))
      this.active = this.active.filter((p) => p.presence > 0 || p.presenceTarget > 0);

    // camera: fly-to animation or inertia
    if (this.target) {
      const a = 1 - Math.exp(-dt * 5);
      const ls = Math.log(this.cam.scale);
      const lt = Math.log(this.target.scale);
      this.cam.scale = Math.exp(ls + (lt - ls) * a);
      this.cam.x += (this.target.x - this.cam.x) * a;
      this.cam.y += (this.target.y - this.cam.y) * a;
      if (Math.abs(lt - ls) < 0.002 && Math.hypot(this.target.x - this.cam.x, this.target.y - this.cam.y) * this.cam.scale < 0.5) {
        this.cam = { ...this.target };
        this.target = null;
      }
      splatsDirty = true;
    } else if (!this.pointers.size && (Math.abs(this.velocity.x) > 0.01 || Math.abs(this.velocity.y) > 0.01)) {
      this.cam.x -= (this.velocity.x * dt * 1000) / this.cam.scale;
      this.cam.y += (this.velocity.y * dt * 1000) / this.cam.scale;
      const decay = Math.exp(-dt * 5);
      this.velocity.x *= decay;
      this.velocity.y *= decay;
      splatsDirty = true;
    }

    const play = this.updateExpression(s, dt, reduced);

    const arrival = s.lastAdded && t - s.lastAdded.at < 2200;
    const pulse = !reduced && !!s.selectedId;
    const needsResolve = splatsDirty || !reduced || this.measured || this.liveExpr.active;
    if (!needsResolve && !pulse && !arrival) return;

    const u = this.u;
    // Kernel shrinks as you zoom: the gradient reveals smaller colour regions.
    const n = Math.max(1, this.active.filter((p) => p.presenceTarget > 0).length);
    const { ex, ey } = this.fitBounds();
    const base = Math.min(2.6, Math.max(1.25, 0.8 * Math.sqrt((ex * ey) / n)));
    const sigma = Math.max(0.4, base / Math.pow(Math.max(0.5, u), 0.75));
    this.lastSigma = sigma;
    const atm = s.settings.timeAtmosphere ? atmosphere(s.phase) : { tint: [1, 1, 1] as [number, number, number], exposure: 1 };
    this.renderer.render(
      this.active,
      this.cam,
      {
        sigma,
        moodActive: !!s.mood,
        meanColor: this.meanColor,
        time: this.time,
        animate: !reduced,
        tint: atm.tint,
        exposure: atm.exposure,
        // engineering parameter under test (docs/RESEARCH.md): 0.5 vs plain OKLab
        chromaPreserve: s.settings.blend === 'chroma' ? 0.5 : 0,
        play: { ...play, ...this.mod },
      },
      splatsDirty,
    );

    if (splatsDirty || pulse || arrival) this.drawOverlay(s, u, t);
  };

  // ── playback expression ──────────────────────────────────────────────────

  /**
   * Advance the two-timescale expression follower for the playing track and
   * return where (and how strongly) the renderer should apply it. Input is
   * measured audio from the Sonic Listener when it hears music, otherwise a
   * timeline simulated from the playing track's analysis.
   */
  private updateExpression(s: AppState, dt: number, reduced: boolean) {
    const p = s.player;
    const index = s.index!;
    const id = p.trackId;
    if (id !== this.exprTrack) {
      this.exprTrack = id;
      this.exprPos = p.position;
      const fp = id ? index.get(id)?.fingerprint : null;
      this.expr.reset(fp ? fp.features.affect.arousal * 0.6 + 0.2 : 0.5);
    }
    const v = id ? index.get(id) : null;
    const point = id ? this.points.get(id) : null;
    const visible = !!point && point.presence > 0.3;
    // local clock between the store's coarse playback ticks
    if (p.playing) this.exprPos += dt;
    if (Math.abs(this.exprPos - p.position) > 0.6 || !p.playing) this.exprPos = p.position;
    // Measured audio from the Sonic Listener, whenever it hears music on this PC:
    // the whole view follows it. With reduced motion, only slow light and colour
    // shifts remain (no waves, no beat flashes).
    const live = liveAtmosphere();
    this.measured = !!live;
    const frame = live
      ? { bass: reduced ? 0 : live.bass, high: reduced ? 0 : live.high, onset: reduced ? 0 : live.pulse, energy: live.energy }
      : v && p.playing && !reduced
        ? simulatedFrame(v.analysis, v.fingerprint.features, this.exprPos)
        : null;
    const immersive = s.immersive;
    if (live || this.liveExpr.active) {
      // measured audio (or its fade-out when the music stops)
      this.mod = this.liveExpr.update(live ? frame : null, dt);
      this.expr.update(null, dt);
      // centred on the camera, radius far beyond the screen
      return { at: { x: this.cam.x, y: this.cam.y }, radius: 1e5 / Math.max(1e-3, this.cam.scale), amount: 0.9, fxGain: 2.6 };
    }
    this.mod = this.expr.update(frame, dt);
    const at = visible && point ? { x: point.x, y: point.y } : null;
    const sigmaR = Math.max(1, (this.lastSigma || 1) * 0.8);
    return { at, radius: (immersive ? 9 : 4.5) * sigmaR, amount: reduced ? 0 : immersive ? 1 : 0.55, fxGain: 1 };
  }

  private lastSigma = 1;
  /** True while the expression follows measured audio from the listener. */
  measured = false;

  /** Immersive view: centre the playing track and zoom into its region. */
  private flyInto(id: TrackId) {
    const c = getState().index?.coords(id);
    if (!c) return;
    const scale = this.clampScale((Math.min(this.w, this.h) / 20) * 2.2);
    this.animateTo({ x: c.x, y: c.y, scale });
  }

  /** Current modulation (diagnostics / tests). */
  get modulation(): Modulation {
    return this.mod;
  }

  // ── overlay: dots, lines, rings, labels ─────────────────────────────────

  private drawOverlay(s: AppState, u: number, t: number) {
    const ctx = this.octx;
    const index = s.index!;
    ctx.clearRect(0, 0, this.w, this.h);
    this.screen.clear();
    const margin = 60;
    for (const p of this.active) {
      if (p.presence < 0.05) continue;
      const sp = this.toScreen(p.x, p.y);
      if (sp.x < -margin || sp.y < -margin || sp.x > this.w + margin || sp.y > this.h + margin) continue;
      this.screen.set(p.id, sp);
    }

    const dotAlpha = smoothstep(1.15, LEVEL2, u);
    const l3 = smoothstep(LEVEL3 - 0.4, LEVEL3 + 0.4, u);
    const sel = s.selectedId;

    // lineage lines: always for the selected family, and for every visible family at level 3
    const drawn = new Set<string>();
    const drawEdge = (from: TrackId, to: TrackId, type: keyof typeof RELATION_LABEL, strong: boolean) => {
      const key = from + '>' + to;
      if (drawn.has(key)) return;
      drawn.add(key);
      const a = index.coords(from)!;
      const b = index.coords(to)!;
      const pa = this.toScreen(a.x, a.y);
      const pb = this.toScreen(b.x, b.y);
      const pf = this.points.get(from);
      const pt = this.points.get(to);
      const alpha = (strong ? 0.85 : 0.35 * l3) * Math.min(1, Math.max(pf?.presence ?? 0.4, 0.4)) * Math.min(1, Math.max(pt?.presence ?? 0.4, 0.4));
      if (alpha < 0.02) return;
      const mx = (pa.x + pb.x) / 2;
      const my = (pa.y + pb.y) / 2;
      const dx = pb.x - pa.x;
      const dy = pb.y - pa.y;
      const len = Math.hypot(dx, dy) || 1;
      const bend = Math.min(120, len * 0.22);
      const cx = mx - (dy / len) * bend;
      const cy = my + (dx / len) * bend;
      const grad = ctx.createLinearGradient(pa.x, pa.y, pb.x, pb.y);
      grad.addColorStop(0, linearToCss(index.get(from)!.fingerprint.color, 1));
      grad.addColorStop(1, linearToCss(index.get(to)!.fingerprint.color, 1));
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = grad;
      ctx.lineWidth = strong ? 2 : 1.2;
      ctx.setLineDash(type === 'samples' ? [2, 5] : type === 'cover_of' ? [8, 5] : []);
      ctx.beginPath();
      ctx.moveTo(pa.x, pa.y);
      ctx.quadraticCurveTo(cx, cy, pb.x, pb.y);
      ctx.stroke();
      ctx.setLineDash([]);
      if (strong || l3 > 0.5) {
        // label at curve midpoint
        const lx = 0.25 * pa.x + 0.5 * cx + 0.25 * pb.x;
        const ly = 0.25 * pa.y + 0.5 * cy + 0.25 * pb.y;
        const text = RELATION_LABEL[type].toUpperCase();
        ctx.font = '600 9px Inter, system-ui, sans-serif';
        const tw = ctx.measureText(text).width;
        ctx.fillStyle = 'rgba(8,7,12,0.55)';
        ctx.beginPath();
        ctx.roundRect(lx - tw / 2 - 6, ly - 8, tw + 12, 16, 8);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, lx, ly + 0.5);
      }
      ctx.restore();
    };
    if (sel && index.graph.hasFamily(sel)) for (const r of index.graph.edgesFor(sel)) drawEdge(r.from, r.to, r.type, true);
    if (l3 > 0.02)
      for (const r of index.relationships())
        if ((this.screen.has(r.from) || this.screen.has(r.to)) && (this.points.get(r.from)?.presence ?? 0) > 0.3 && (this.points.get(r.to)?.presence ?? 0) > 0.3)
          drawEdge(r.from, r.to, r.type, false);

    // similar-sounding neighbours of the selection (dotted)
    if (sel && this.screen.has(sel) && u > LEVEL2 * 0.9) {
      const sv = index.get(sel)!;
      const sp = this.screen.get(sel)!;
      const cands = [...this.screen.keys()]
        .filter((id) => id !== sel)
        .map((id) => ({ id, s: similarity(sv.fingerprint.vector, index.get(id)!.fingerprint.vector) }))
        .sort((a, b) => b.s - a.s)
        .slice(0, 4);
      ctx.save();
      ctx.setLineDash([1, 5]);
      ctx.lineCap = 'round';
      for (const c of cands) {
        const q = this.screen.get(c.id)!;
        ctx.strokeStyle = `rgba(255,255,255,${0.15 + 0.45 * c.s})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(sp.x, sp.y);
        ctx.lineTo(q.x, q.y);
        ctx.stroke();
      }
      ctx.restore();
    }

    // the open playlist's path through the landscape (playlists organise, never relocate)
    const plIds = s.playlistsOpen && s.openPlaylistId
      ? s.openPlaylistId === 'liked'
        ? [...s.likes]
        : s.playlists.find((p) => p.id === s.openPlaylistId)?.trackIds ?? []
      : [];
    if (plIds.length > 0) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.lineWidth = 1.6;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      plIds.forEach((id, i) => {
        const c = index.coords(id);
        if (!c) return;
        const p = this.toScreen(c.x, c.y);
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.stroke();
      ctx.font = '600 10px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      plIds.forEach((id, i) => {
        const c = index.coords(id);
        if (!c) return;
        const p = this.toScreen(c.x, c.y);
        ctx.beginPath();
        ctx.arc(p.x, p.y, 8, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        ctx.fill();
        ctx.fillStyle = '#111';
        ctx.fillText(String(i + 1), p.x, p.y + 0.5);
      });
      ctx.restore();
    }

    // mood listening path
    if (s.mood && this.moodPathIds.length > 1 && dotAlpha > 0.05) {
      ctx.save();
      ctx.globalAlpha = 0.5 * dotAlpha;
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 6]);
      ctx.beginPath();
      this.moodPathIds.forEach((id, i) => {
        const c = index.coords(id)!;
        const p = this.toScreen(c.x, c.y);
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.stroke();
      ctx.restore();
    }

    // dots
    if (dotAlpha > 0.01) {
      for (const [id, sp] of this.screen) {
        const p = this.points.get(id)!;
        const a = dotAlpha * p.presence * (s.mood ? 0.35 + 0.65 * p.highlight : 1);
        const isDisc = p.discovery > 0.5;
        const ownedInDiscover = s.world === 'discover' && p.owned;
        const r = 2.2 + 1.4 * l3;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, r, 0, Math.PI * 2);
        if (isDisc || (s.world === 'discover' && !p.owned)) {
          ctx.strokeStyle = `rgba(255,255,255,${0.7 * a})`;
          ctx.lineWidth = 1.2;
          if (isDisc) ctx.setLineDash([2, 2]);
          ctx.stroke();
          ctx.setLineDash([]);
        } else {
          ctx.fillStyle = `rgba(255,255,255,${0.78 * a})`;
          ctx.fill();
          if (ownedInDiscover) {
            ctx.beginPath();
            ctx.arc(sp.x, sp.y, r + 3, 0, Math.PI * 2);
            ctx.strokeStyle = `rgba(255,255,255,${0.45 * a})`;
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        }
        if (s.mood && p.highlight > 0.6 && a > 0.1) {
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, r + 6, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(255,255,255,${0.22 * a * p.highlight})`;
          ctx.lineWidth = 3;
          ctx.stroke();
        }
      }
    }

    // arrival glow for a newly added track
    if (s.lastAdded && t - s.lastAdded.at < 2200) {
      const sp = this.screen.get(s.lastAdded.id);
      if (sp) {
        const k = Math.min(1, Math.max(0, (t - s.lastAdded.at) / 2200)); // the add can land after this frame began
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 10 + k * 90, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(255,255,255,${0.6 * (1 - k)})`;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    // selection ring
    if (sel && this.screen.has(sel)) {
      const sp = this.screen.get(sel)!;
      const ph = this.reducedMotion ? 0 : Math.sin(t / 380) * 0.5 + 0.5;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 11 + ph * 3, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
    }

    this.updateHoodLabels(u);
    this.updateLabels(s, u);
    this.updateFocusCard(s);
  }

  private hoodRects: { x: number; y: number; w: number; h: number }[] = [];

  private updateHoodLabels(u: number) {
    this.hoodRects = [];
    const alpha = smoothstep(1.2, 1.7, u) * (1 - 0.65 * smoothstep(3.5, 6, u));
    const seen = new Set<string>();
    for (const h of this.hoods) {
      seen.add(h.hood.id);
      let el = this.hoodEls.get(h.hood.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'hood-label';
        el.textContent = h.hood.name;
        el.title = h.hood.description;
        this.hoodLayer.append(el);
        this.hoodEls.set(h.hood.id, el);
      }
      const p = this.toScreen(h.centroid.x, h.centroid.y);
      el.style.opacity = String(alpha);
      el.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -50%)`;
      el.style.visibility = alpha < 0.01 ? 'hidden' : 'visible';
      if (alpha > 0.2) {
        const w = h.hood.name.length * 10.5;
        this.hoodRects.push({ x: p.x - w / 2, y: p.y - 10, w, h: 20 });
      }
    }
    for (const [id, el] of this.hoodEls)
      if (!seen.has(id)) {
        el.remove();
        this.hoodEls.delete(id);
      }
  }

  private getLabel(i: number): LabelEl {
    while (this.labels.length <= i) {
      const el = document.createElement('div');
      el.className = 'track-label';
      const art = document.createElement('div');
      art.className = 'tl-art';
      const text = document.createElement('div');
      text.className = 'tl-text';
      const title = document.createElement('div');
      title.className = 'tl-title';
      const sub = document.createElement('div');
      sub.className = 'tl-sub';
      text.append(title, sub);
      el.append(art, text);
      this.labelLayer.append(el);
      this.labels.push({ el, art, title, sub, id: null });
    }
    return this.labels[i];
  }

  private updateLabels(s: AppState, u: number) {
    const index = s.index!;
    const l2 = smoothstep(LEVEL2 - 0.15, LEVEL2 + 0.25, u);
    const l3 = smoothstep(LEVEL3 - 0.4, LEVEL3 + 0.4, u);
    this.labelRects = [];
    let used = 0;
    if (l2 > 0.01) {
      const sel = s.selectedId;
      const family = sel && index.graph.hasFamily(sel) ? new Set(index.graph.family(sel).map((m) => m.id)) : new Set<TrackId>();
      const cands = [...this.screen.entries()]
        .filter(([id]) => id !== sel && (this.points.get(id)?.presence ?? 0) > 0.5)
        .map(([id, sp]) => {
          const p = this.points.get(id)!;
          let pr = p.priority + (family.has(id) ? 2 : 0) + (s.mood ? p.highlight * 1.5 : 0) + (p.discovery > 0.5 ? 0.2 : 0);
          // favour tracks near the centre of the view
          pr -= (Math.hypot(sp.x - this.w / 2, sp.y - this.h / 2) / Math.max(this.w, this.h)) * 0.6;
          return { id, sp, pr };
        })
        .sort((a, b) => b.pr - a.pr);
      // How many labels may appear: selective at level 2, generous at level 3.
      const budget = Math.round(4 + (this.w * this.h) / 52000 + l3 * 50);
      // neighbourhood names are obstacles too
      const placed: { x: number; y: number; w: number; h: number }[] = this.hoodRects.slice();
      if (sel && this.screen.has(sel)) {
        const sp = this.screen.get(sel)!;
        placed.push({ x: sp.x - 20, y: sp.y - 20, w: 260, h: 90 }); // keep the focus card clear
      }
      const compact = l3 < 0.5;
      const lw = compact ? 130 : 170;
      const lh = compact ? 24 : 38;
      for (const c of cands) {
        if (used >= budget) break;
        const rect = { x: c.sp.x + 8, y: c.sp.y - lh / 2, w: lw, h: lh };
        if (rect.x + rect.w > this.w + 40 || rect.y < 50 || rect.y + rect.h > this.h - 80) continue;
        if (placed.some((r) => rect.x < r.x + r.w && rect.x + rect.w > r.x && rect.y < r.y + r.h && rect.y + rect.h > r.y)) continue;
        placed.push(rect);
        const lab = this.getLabel(used++);
        const v = index.get(c.id)!;
        const p = this.points.get(c.id)!;
        if (lab.id !== c.id) {
          lab.id = c.id;
          lab.title.textContent = v.track.title;
          lab.sub.textContent = v.track.version.type !== 'original' ? `${v.track.version.label ?? v.track.version.type} · ${v.artistName}` : v.artistName;
          lab.art.style.background = artworkCss(v);
        }
        lab.el.classList.toggle('compact', compact);
        lab.el.classList.toggle('discovery', p.discovery > 0.5);
        lab.el.classList.toggle('owned', s.world === 'discover' && p.owned);
        const a = l2 * p.presence * (s.mood ? 0.3 + 0.7 * p.highlight : 1);
        lab.el.style.opacity = a.toFixed(3);
        lab.el.style.transform = `translate(${rect.x}px, ${rect.y}px)`;
        lab.el.style.visibility = 'visible';
        this.labelRects.push({ id: c.id, ...rect });
      }
    }
    for (let i = used; i < this.labels.length; i++) {
      this.labels[i].el.style.visibility = 'hidden';
      this.labels[i].id = null;
    }
  }

  private updateFocusCard(s: AppState) {
    const sel = s.selectedId;
    const sp = sel ? this.screen.get(sel) : undefined;
    if (!sel || !sp || !s.index) {
      this.focusCard.hidden = true;
      this.focusCardId = null;
      return;
    }
    const v = s.index.get(sel)!;
    const owned = s.libraryIds.has(sel);
    const key = sel + (owned ? ':o' : '');
    if (this.focusCardId !== key) {
      this.focusCardId = key;
      this.focusCard.replaceChildren();
      const art = document.createElement('div');
      art.className = 'fc-art';
      art.style.background = artworkCss(v);
      const text = document.createElement('div');
      text.className = 'fc-text';
      const title = document.createElement('div');
      title.className = 'fc-title';
      title.textContent = v.track.title;
      const sub = document.createElement('div');
      sub.className = 'fc-sub';
      sub.textContent = v.artistName;
      text.append(title, sub);
      if (v.track.version.type !== 'original') {
        const badge = document.createElement('span');
        badge.className = 'version-badge';
        badge.textContent = v.track.version.label ?? v.track.version.type;
        text.append(badge);
      }
      const actions = document.createElement('div');
      actions.className = 'fc-actions';
      const add = document.createElement('button');
      add.className = 'fc-btn' + (owned ? ' on' : '');
      add.textContent = owned ? '✓ In library' : '+ Add';
      add.setAttribute('aria-label', owned ? `Remove ${v.track.title} from My Library` : `Add ${v.track.title} to My Library`);
      add.onclick = (e) => {
        e.stopPropagation();
        if (owned) removeFromLibrary(sel);
        else addToLibrary(sel);
      };
      const info = document.createElement('button');
      info.className = 'fc-btn';
      info.textContent = 'Details';
      info.setAttribute('aria-label', `Inspect ${v.track.title}`);
      info.onclick = (e) => {
        e.stopPropagation();
        inspect(sel);
      };
      actions.append(add, info);
      this.focusCard.append(art, text, actions);
      for (const b of [add, info]) b.addEventListener('pointerdown', (e) => e.stopPropagation());
    }
    const cardW = 250;
    let x = sp.x + 16;
    if (x + cardW > this.w - 8) x = sp.x - 16 - cardW;
    x = Math.max(8, x);
    const y = Math.min(Math.max(64, sp.y - 30), this.h - 170);
    this.focusCard.hidden = false;
    this.focusCard.style.transform = `translate(${x}px, ${y}px)`;
  }

  // ── input ────────────────────────────────────────────────────────────────

  private hitTest(sx: number, sy: number, radius: number): TrackId | null {
    for (const r of this.labelRects) if (sx >= r.x - 4 && sx <= r.x + r.w && sy >= r.y && sy <= r.y + r.h) return r.id;
    let best: TrackId | null = null;
    let bd = radius;
    for (const [id, p] of this.screen) {
      const d = Math.hypot(p.x - sx, p.y - sy);
      if (d < bd) {
        bd = d;
        best = id;
      }
    }
    return best;
  }

  private localXY(e: PointerEvent | WheelEvent | MouseEvent) {
    const r = this.container.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private onTap(x: number, y: number) {
    const u = this.u;
    const now = performance.now();
    const dbl = now - this.lastTap.t < 300 && Math.hypot(x - this.lastTap.x, y - this.lastTap.y) < 30;
    this.lastTap = { t: now, x, y };
    if (dbl) {
      this.zoomAnimated(x, y, 2);
      return;
    }
    if (u < LEVEL2 * 0.9) {
      // Level 1: tapping reveals — glide in towards that region.
      const hit = this.hitTest(x, y, 18);
      if (hit) {
        select(hit);
        return;
      }
      this.zoomAnimated(x, y, 2.1);
      return;
    }
    const hit = this.hitTest(x, y, u > LEVEL3 ? 30 : 24);
    if (hit) select(hit);
    else if (getState().selectedId) select(null);
  }

  private zoomAnimated(sx: number, sy: number, factor: number) {
    const w = this.toWorld(sx, sy);
    const scale = this.clampScale(this.cam.scale * factor);
    // keep the tapped world point under the finger after zooming
    const x = w.x - (sx - this.w / 2) / scale;
    const y = w.y + (sy - this.h / 2) / scale;
    this.animateTo({ x, y, scale });
  }

  private onLongPress(x: number, y: number) {
    const hit = this.hitTest(x, y, 44);
    if (hit) {
      navigator.vibrate?.(10);
      inspect(hit);
    }
  }

  private bindInput() {
    const el = this.container;
    el.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('.focus-card')) return;
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* synthetic or already-released pointer */
      }
      const { x, y } = this.localXY(e);
      this.pointers.set(e.pointerId, { id: e.pointerId, x, y, startX: x, startY: y, t0: performance.now() });
      this.velocity = { x: 0, y: 0 };
      this.target = null;
      this.lastMove = { t: performance.now(), x, y };
      if (this.pointers.size === 1) {
        this.moved = false;
        window.clearTimeout(this.longPressTimer);
        this.longPressTimer = window.setTimeout(() => {
          if (!this.moved && this.pointers.size === 1) {
            this.moved = true; // suppress the tap
            this.onLongPress(x, y);
          }
        }, LONG_PRESS_MS);
      } else if (this.pointers.size === 2) {
        window.clearTimeout(this.longPressTimer);
        this.moved = true;
        const [a, b] = [...this.pointers.values()];
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        this.pinchStart = { dist: Math.hypot(a.x - b.x, a.y - b.y), scale: this.cam.scale, world: this.toWorld(mid.x, mid.y) };
      }
    });
    el.addEventListener('pointermove', (e) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      const { x, y } = this.localXY(e);
      const dx = x - p.x;
      const dy = y - p.y;
      p.x = x;
      p.y = y;
      if (Math.hypot(x - p.startX, y - p.startY) > 6) {
        this.moved = true;
        window.clearTimeout(this.longPressTimer);
      }
      if (this.pointers.size === 1 && this.moved) {
        this.cam.x -= dx / this.cam.scale;
        this.cam.y += dy / this.cam.scale;
        const now = performance.now();
        const dtm = Math.max(1, now - this.lastMove.t);
        this.velocity = { x: (x - this.lastMove.x) / dtm, y: (y - this.lastMove.y) / dtm };
        this.lastMove = { t: now, x, y };
        this.dirty = true;
      } else if (this.pointers.size === 2 && this.pinchStart) {
        const [a, b] = [...this.pointers.values()];
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        this.cam.scale = this.clampScale(this.pinchStart.scale * (d / Math.max(1, this.pinchStart.dist)));
        // keep the pinch centre anchored to the same world point (zoom + pan)
        this.cam.x = this.pinchStart.world.x - (mid.x - this.w / 2) / this.cam.scale;
        this.cam.y = this.pinchStart.world.y + (mid.y - this.h / 2) / this.cam.scale;
        this.dirty = true;
      }
    });
    const end = (e: PointerEvent) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      this.pointers.delete(e.pointerId);
      window.clearTimeout(this.longPressTimer);
      if (this.pointers.size === 1) {
        // continue as a pan with the remaining finger
        const rest = [...this.pointers.values()][0];
        rest.startX = rest.x;
        rest.startY = rest.y;
        this.pinchStart = null;
      }
      if (this.pointers.size === 0) {
        this.pinchStart = null;
        if (!this.moved && e.type === 'pointerup' && performance.now() - p.t0 < LONG_PRESS_MS) this.onTap(p.x, p.y);
        if (this.reducedMotion || performance.now() - this.lastMove.t > 80) this.velocity = { x: 0, y: 0 };
      }
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const { x, y } = this.localXY(e);
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
        const factor = Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0016));
        this.zoomAt(x, y, factor);
      },
      { passive: false },
    );
    el.addEventListener('keydown', (e) => {
      const step = 70;
      const s = getState();
      switch (e.key) {
        case 'ArrowLeft':
          this.cam.x -= step / this.cam.scale;
          break;
        case 'ArrowRight':
          this.cam.x += step / this.cam.scale;
          break;
        case 'ArrowUp':
          this.cam.y += step / this.cam.scale;
          break;
        case 'ArrowDown':
          this.cam.y -= step / this.cam.scale;
          break;
        case '+':
        case '=':
          this.zoomAnimated(this.w / 2, this.h / 2, 1.5);
          break;
        case '-':
        case '_':
          this.zoomAnimated(this.w / 2, this.h / 2, 1 / 1.5);
          break;
        case '0':
          this.fit();
          break;
        case 'Enter':
          if (s.selectedId) inspect(s.selectedId);
          break;
        case 'Escape':
          select(null);
          break;
        default:
          return;
      }
      e.preventDefault();
      this.target = this.target && e.key !== '+' && e.key !== '-' && e.key !== '0' ? null : this.target;
      this.dirty = true;
    });
  }

  /** Hooks for automated tests & debugging (no effect on users). */
  private debugApi() {
    return {
      camera: () => ({ ...this.cam, u: this.u }),
      screenOf: (id: TrackId) => {
        const c = getState().index?.coords(id);
        return c ? this.toScreen(c.x, c.y) : null;
      },
      renderer: () => this.renderer.kind,
      fps: () => this.fps.value,
      activePoints: () => this.active.length,
      drawnAnchors: () => (this.renderer as { drawn?: number }).drawn ?? null,
      modulation: () => ({ ...this.mod }),
      measured: () => this.measured,
      track: (id: TrackId) => {
        const v = getState().index?.get(id);
        if (!v) return null;
        const lab = v.fingerprint.lab;
        const c = getState().index?.coords(id);
        return { source: v.analysis.source, chroma: Math.hypot(lab[1], lab[2]), hood: v.hood.id, hoodName: v.hood.name, lab: [...lab], artist: v.artistName, title: v.track.title, durationSec: v.track.durationSec, x: c?.x, y: c?.y };
      },
      player: () => ({ ...getState().player }),
      libraryCount: () => getState().libraryIds.size,
      add: (id: TrackId) => addToLibrary(id),
      remove: (id: TrackId) => removeFromLibrary(id),
      similar: (id: TrackId, k = 5) => getState().index?.soundsLike(id, k).map((x) => ({ id: x.id, s: x.s })) ?? [],
      tags: () => getState().tags,
      play: (id: TrackId) => loadTrack(id, { autoplay: true }),
      inspect: (id: TrackId) => inspect(id),
      zoomTo: (u: number, id?: TrackId) => {
        const c = id ? getState().index?.coords(id) : null;
        const scale = (Math.min(this.w, this.h) / 20) * u;
        this.animateTo({ x: c?.x ?? this.cam.x, y: c?.y ?? this.cam.y, scale }, true);
      },
    };
  }
}

export type { CatalogIndex };
