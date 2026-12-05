import { describe, expect, it } from 'vitest';
import { buildSimulatedCatalog } from '../data/buildCatalog';
import type { AudioAnalysis } from '../data/types';
import {
  blendOklab,
  deltaEOK,
  gamutMapOklch,
  inGamut,
  labToLch,
  lchToLab,
  linearSrgbToOklab,
  maxChroma,
  mixOklab,
  mixOklch,
  oklabToLinearSrgb,
} from './color';
import { affectHue, boundCalibration, colorIdentity, COLOR_MODEL } from './colorModel';
import { EXPRESSION_BOUNDS, ExpressionFollower, simulatedFrame } from './expression';
import {
  brightnessBarkNorm,
  chordTension,
  estimateAffect,
  extractAcoustic,
  extractFeatures,
  fitFeatureModel,
  FROZEN_FEATURE_MODEL,
  hzToBark,
  pearson,
  progressionTension,
} from './features';

const catalog = buildSimulatedCatalog();
const analyses = [...catalog.analyses.values()];
const base: AudioAnalysis = analyses[0];
const withAffect = (valence: number, energy: number, bpm = 110): AudioAnalysis => ({ ...base, valence, energy, bpm, danceability: 0.5, timbre: { ...base.timbre, roughness: 0.2 } });

describe('colour engine (OKLab / OKLCH)', () => {
  it('round-trips sRGB ↔ OKLab', () => {
    for (const c of [[1, 1, 1], [0, 0, 0], [1, 0, 0], [0.2, 0.5, 0.9], [0.04, 0.3, 0.07]] as [number, number, number][]) {
      const back = oklabToLinearSrgb(linearSrgbToOklab(c));
      for (let i = 0; i < 3; i++) expect(back[i]).toBeCloseTo(c[i], 4);
    }
    expect(linearSrgbToOklab([1, 1, 1])[0]).toBeCloseTo(1, 3);
  });

  it('gamut-maps by reducing chroma while keeping lightness and hue', () => {
    const want = { L: 0.7, C: 0.35, h: 145 }; // far outside sRGB
    const rgb = gamutMapOklch(want);
    expect(inGamut(rgb)).toBe(true);
    const got = labToLch(linearSrgbToOklab(rgb));
    expect(got.L).toBeCloseTo(want.L, 1.5);
    expect(Math.abs(got.h - want.h)).toBeLessThan(3);
    expect(got.C).toBeLessThan(want.C);
  });

  it('knows that displayable chroma depends on lightness and hue', () => {
    expect(maxChroma(0.9, 105)).toBeGreaterThan(maxChroma(0.9, 265) * 1.5); // light yellow vs light blue
    expect(maxChroma(0.45, 265)).toBeGreaterThan(maxChroma(0.45, 105)); // dark blue vs dark yellow
    expect(maxChroma(1, 30)).toBe(0);
  });

  it('interpolates hue along the shorter arc', () => {
    expect(mixOklch({ L: 0.5, C: 0.1, h: 350 }, { L: 0.5, C: 0.1, h: 20 }, 0.5).h).toBeCloseTo(5, 5);
    expect(mixOklch({ L: 0.5, C: 0, h: 0 }, { L: 0.5, C: 0.1, h: 200 }, 0.5).h).toBeCloseTo(200, 5); // achromatic end
  });

  it('chroma-preserving blending keeps distinct hues from going muddy', () => {
    const blue = lchToLab({ L: 0.55, C: 0.13, h: 260 });
    const green = lchToLab({ L: 0.55, C: 0.13, h: 140 }); // 120° apart
    const pair = [{ lab: blue, w: 1 }, { lab: green, w: 1 }];
    const plain = mixOklab(blue, green, 0.5);
    const kept = blendOklab(pair, 0.5);
    const C = (l: number[]) => Math.hypot(l[1], l[2]);
    expect(C(plain)).toBeLessThan(0.07); // plain OKLab loses half the chroma
    expect(C(kept)).toBeGreaterThan(C(plain) + 0.025);
    expect(kept[0]).toBeCloseTo(plain[0], 6); // lightness unchanged
    expect(labToLch(kept).h).toBeCloseTo(labToLch(plain).h, 6); // hue unchanged
  });

  it('falls back to plain OKLab where hues cancel (no pinwheel singularity)', () => {
    const blue = lchToLab({ L: 0.55, C: 0.13, h: 260 });
    const yellow = lchToLab({ L: 0.55, C: 0.13, h: 80 }); // opposite
    const plain = mixOklab(blue, yellow, 0.5);
    blendOklab([{ lab: blue, w: 1 }, { lab: yellow, w: 1 }], 0.5).forEach((x, i) => expect(x).toBeCloseTo(plain[i], 9));
    expect(blendOklab([{ lab: blue, w: 1 }, { lab: yellow, w: 1 }], 0)).toEqual(plain.map((x) => expect.closeTo(x, 9)));
  });
});

describe('feature extraction (Stage A)', () => {
  it('uses a perceptual (Bark) frequency scale', () => {
    expect(hzToBark(1000)).toBeCloseTo(8.5, 0);
    // not linear in Hz: the same 800 Hz step matters far more low down than high up
    expect(brightnessBarkNorm(1200) - brightnessBarkNorm(400)).toBeGreaterThan(5 * (brightnessBarkNorm(8000) - brightnessBarkNorm(7200)));
  });

  it('rates dominant and diminished chords as more tense than the tonic', () => {
    expect(chordTension('I')).toBeLessThan(chordTension('V7'));
    expect(chordTension('V')).toBeLessThan(chordTension('vii°'));
    expect(progressionTension('I–IV–V–I')).toBeLessThan(progressionTension('ii7–V7'));
  });

  it('keeps affect estimates separate from acoustic measurements', () => {
    const f = extractFeatures(base);
    expect(Object.keys(f.affect).sort()).toEqual(['arousal', 'valence']);
    expect(f.acoustic.proxy.brightness).toBe(true); // simulated data: flagged as proxy
    const measured = extractAcoustic({ ...base, spectralCentroidHz: 3000, percussiveRatio: 0.4 });
    expect(measured.proxy).toMatchObject({ brightness: false, percussive: false });
    expect(measured.percussive).toBe(0.4);
  });

  it('residualises acoustic features so affect is not counted twice', () => {
    const model = fitFeatureModel(analyses);
    const rows = analyses.map((a) => ({ af: estimateAffect(a), f: extractFeatures(a, model) }));
    const v = rows.map((r) => r.af.valence);
    const ar = rows.map((r) => r.af.arousal);
    const rawBright = analyses.map((a) => extractAcoustic(a).brightnessBark);
    expect(Math.abs(pearson(rawBright, v))).toBeGreaterThan(0.3); // the overlap is real…
    for (const k of ['brightness', 'percussive', 'tension'] as const) {
      const res = rows.map((r) => r.f.residual[k]);
      expect(Math.abs(pearson(res, v))).toBeLessThan(1e-6); // …and removed
      expect(Math.abs(pearson(res, ar))).toBeLessThan(1e-6);
    }
  });

  it('frozen model matches a refit on the base catalog (no silent drift)', () => {
    const m = fitFeatureModel(analyses);
    expect(m.n).toBe(FROZEN_FEATURE_MODEL.n);
    for (const k of ['brightness', 'percussive', 'tension'] as const) {
      m[k].coef.forEach((c, i) => expect(c).toBeCloseTo(FROZEN_FEATURE_MODEL[k].coef[i], 3));
      expect(m[k].residualSd).toBeCloseTo(FROZEN_FEATURE_MODEL[k].residualSd, 3);
    }
  });
});

describe('colour identity (Stage B)', () => {
  const lch = (a: AudioAnalysis, variant?: 'affect' | 'affect+acoustic') => colorIdentity(extractFeatures(a), variant).lch;

  it('follows the reported directions: positive → lighter and yellower, negative → darker and bluer', () => {
    const happy = lch(withAffect(0.9, 0.75, 140));
    const sad = lch(withAffect(0.1, 0.2, 70));
    expect(happy.L).toBeGreaterThan(sad.L + 0.2);
    const toward = (h: number, target: number) => Math.abs(((h - target + 540) % 360) - 180);
    expect(toward(happy.h, 100)).toBeLessThan(40);
    expect(toward(sad.h, 260)).toBeLessThan(40);
  });

  it('higher arousal → more saturated (relative to what the display can show)', () => {
    const calm = lch(withAffect(0.5, 0.1, 60));
    const excited = lch(withAffect(0.5, 0.95, 170));
    expect(excited.C / maxChroma(excited.L, excited.h)).toBeGreaterThan(calm.C / maxChroma(calm.L, calm.h) + 0.25);
  });

  it('does not map musical key or mode to hue', () => {
    const a = withAffect(0.5, 0.5);
    const keys = [0, 3, 7, 11].flatMap((key) => (['major', 'minor'] as const).map((mode) => lch({ ...a, key, mode })));
    for (const k of keys) {
      expect(k.h).toBeCloseTo(keys[0].h, 9);
      expect(k.L).toBeCloseTo(keys[0].L, 9);
    }
  });

  it('acoustic refinements stay small relative to the emotional identity', () => {
    for (const a of analyses) {
      const f = extractFeatures(a);
      const d = deltaEOK(lchToLab(colorIdentity(f, 'affect').lch), lchToLab(colorIdentity(f, 'affect+acoustic').lch));
      expect(d).toBeLessThan(0.07);
    }
  });

  it('every track colour is displayable', () => {
    for (const a of analyses) expect(inGamut(colorIdentity(extractFeatures(a)).rgb)).toBe(true);
  });

  it('labels every parameter with its evidential basis', () => {
    for (const p of Object.values(COLOR_MODEL)) {
      expect(['research-direction', 'heuristic']).toContain(p.basis);
      expect(p.note.length).toBeGreaterThan(20);
    }
  });

  it('hue varies continuously over the valence/arousal plane', () => {
    let prev = affectHue(0, 0.5);
    for (let v = 0.05; v <= 1.0001; v += 0.05) {
      const h = affectHue(v, 0.5);
      expect(Math.abs(((h - prev + 540) % 360) - 180)).toBeLessThan(25);
      prev = h;
    }
  });

  it('bounds listener calibration so it can only refine the canonical model', () => {
    const c = boundCalibration({ hueShiftDeg: 90, chromaScale: 3, lightnessShift: -1 });
    expect(c).toEqual({ hueShiftDeg: 12, chromaScale: 1.15, lightnessShift: -0.04 });
  });
});

describe('playback expression (Stage C)', () => {
  const a = analyses.find((x) => x.energy > 0.7)!;
  const f = extractFeatures(a);

  it('is deterministic', () => {
    expect(simulatedFrame(a, f, 12.34)).toEqual(simulatedFrame(a, f, 12.34));
  });

  it('stays within bounds and changes smoothly at 60 fps', () => {
    const fol = new ExpressionFollower(0.5);
    let prev = fol.update(simulatedFrame(a, f, 0), 1 / 60);
    let maxStepL = 0;
    let maxStepH = 0;
    for (let i = 1; i < 60 * 90; i++) {
      const m = fol.update(simulatedFrame(a, f, i / 60), 1 / 60);
      expect(Math.abs(m.lightness)).toBeLessThanOrEqual(EXPRESSION_BOUNDS.lightness + 1e-9);
      expect(m.chroma).toBeGreaterThanOrEqual(EXPRESSION_BOUNDS.chroma[0] - 1e-9);
      expect(m.chroma).toBeLessThanOrEqual(EXPRESSION_BOUNDS.chroma[1] + 1e-9);
      expect(Math.abs(m.hueDeg)).toBeLessThanOrEqual(EXPRESSION_BOUNDS.hueDeg + 1e-9);
      for (const k of ['bass', 'ripple', 'pulse'] as const) expect(m[k]).toBeGreaterThanOrEqual(0), expect(m[k]).toBeLessThanOrEqual(1);
      maxStepL = Math.max(maxStepL, Math.abs(m.lightness - prev.lightness));
      maxStepH = Math.max(maxStepH, Math.abs(m.hueDeg - prev.hueDeg));
      prev = m;
    }
    // section-level colour never jumps: < 0.002 L and < 0.1° per frame
    expect(maxStepL).toBeLessThan(0.002);
    expect(maxStepH).toBeLessThan(0.1);
  });

  it('keeps the track recognisable: modulated colour stays near the canonical one', () => {
    const id = colorIdentity(f).lch;
    const B = EXPRESSION_BOUNDS;
    const worst = lchToLab({ L: id.L + B.lightness, C: id.C * B.chroma[1], h: id.h + B.hueDeg });
    expect(deltaEOK(lchToLab(id), worst)).toBeLessThan(0.08);
  });

  it('fades out when playback stops', () => {
    const fol = new ExpressionFollower(0.5);
    for (let i = 0; i < 300; i++) fol.update(simulatedFrame(a, f, i / 60), 1 / 60);
    let m = fol.update(null, 1 / 60);
    for (let i = 0; i < 300; i++) m = fol.update(null, 1 / 60);
    expect(m.bass + m.ripple + m.pulse + Math.abs(m.lightness)).toBeLessThan(0.01);
  });
});
