# Sonic Landscape — research foundation and how the colour engine uses it

**Source.** The research foundation was compiled by Gemini (Deep Research plus a
research audit) and supplied by the project owner. The owner reports checking
Palmer et al. (2013) and Whiteford et al. (2018) against their published records.
The other references below are listed as they were supplied and were not checked
independently while building this. Nothing in this repository is a new empirical
finding. **The listener study in §6 has not been run.**

## 1. What the research supports, and what we take from it

| Finding (as supplied) | What the engine does with it |
| --- | --- |
| Music–colour associations in non-synaesthetes are largely **mediated by emotion** (Palmer et al., 2013, *PNAS*, doi:10.1073/pnas.1212562110; Whiteford et al., 2018, *i-Perception*, doi:10.1177/2041669518808535). | Colour is driven first by **perceived valence and arousal estimates**, not directly by audio measurements. |
| Faster, major-mode music → lighter, more saturated, yellower colours; slower, minor-mode music → darker, less saturated, bluer colours (Palmer et al., 2013; 18 classical orchestral excerpts). | Valence → blue ↔ yellow and lightness; arousal → saturation (and some lightness). Only the **directions** come from the research. The magnitudes are ours. |
| Lower-level musical features relate to colour choice, but emotion largely accounts for those relationships (Whiteford et al., 2018; 34 excerpts, several genres). | Acoustic features are **residualised** against valence and arousal before they refine colour, so the same information is not counted twice. |
| Crossmodal correspondences can be structural, statistical or semantic (Spence, 2011, doi:10.3758/s13414-010-0073-7). | Used as a framing only. No specific coefficient comes from it. |
| Synaesthetic colour mappings are individual (Ward, Huckstep & Tsakanikos, 2006, *Cortex*, doi:10.1016/S0010-9452(08)70352-6). | No single person's mapping is used. Personal calibration is a bounded, optional layer (Stage D). |

**Removed because of this research:** Phase 1 mapped musical key to hue (circle of
fifths). It also used hand-picked "aggressive = red" and "electronic = magenta"
hue anchors. Both are gone. Key and mode are still used for **similarity and
position**, but never for colour (`research.test.ts`: "does not map musical key
or mode to hue").

## 2. The four-stage model in code

```
AudioAnalysis ──► Stage A  engine/features.ts      affect estimates │ acoustic features │ residuals
              ──► Stage B  engine/colorModel.ts    canonical OKLCH identity (gamut-mapped)
              ──► Stage C  engine/expression.ts    bounded, two-timescale playback modulation
              ──► Stage D  colorModel.Calibration  optional, bounded listener calibration (hook only)
                  render/GradientRenderer.ts       OKLab field blending, home gradient AND immersive view
```

### Stage A — feature extraction (`engine/features.ts`)

- **Affect** (estimates of *perceived* emotion — not expressed or induced emotion):
  - `valence`: the analysis's valence estimate. Mode is **not** added on top: major/minor effects are culturally contingent, and where they are real they are already part of the valence estimate.
  - `arousal`: 0.55·energy + 0.20·tempo + 0.15·roughness + 0.10·rhythmic drive. These weights are a *heuristic*. A real system should use a model trained on perceived-arousal ratings.
- **Acoustic** (physical descriptors):
  - **Brightness** on the **Bark** scale (Traunmüller 1990), normalised over a 400 Hz – 8 kHz centroid range. A measured `spectralCentroidHz` is used when present. Simulated data only has a 0–1 proxy, which is read as a log-spaced centroid and **flagged as a proxy**.
  - **Percussive / harmonic balance**: uses a measured `percussiveRatio` (from harmonic/percussive source separation) when present; otherwise a flagged proxy.
  - **Harmonic tension**: the mean tension of the roman-numeral progression. The per-chord values are heuristics from functional harmony, not a validated perceptual scale.
- **No whole-track loudness or RMS.** Mastering and loudness normalisation make it a poor intensity signal.
- **Residualisation.** Each acoustic feature is regressed (OLS) on `[1, valence, arousal]`. Only the standardised residual moves on to colour. The fit is **frozen**, like the spatial projection: `FROZEN_FEATURE_MODEL`. A unit test refits it on the base catalog and fails on drift.

Feature overlap in the simulated catalog (Pearson r, n = 170). This shows the
overlap is real and that removing it matters:

| Raw feature | r with valence | r with arousal | After residualisation |
| --- | --- | --- | --- |
| Bark brightness | 0.52 | 0.50 | 0 (tested to < 1e-6) |
| Percussive balance (proxy) | 0.23 | 0.78 | 0 |
| Harmonic tension | 0.19 | 0.07 | 0 |

These correlations describe **simulated** data and say nothing about real music.

### Stage B — canonical colour identity (`engine/colorModel.ts`)

All parameters live in one `COLOR_MODEL` object. Each one is tagged
`research-direction` (the direction follows §1 and the magnitude is ours) or
`heuristic` (our design choice, untested). A unit test enforces that every
parameter carries a tag.

| Parameter | Basis | Current value |
| --- | --- | --- |
| Lightness ← valence, arousal | research-direction | L = 0.30 + 0.34·v + 0.12·a, limited to 0.24–0.86 |
| Hue axis: negative → blue, positive → yellow | research-direction | 260° ↔ 110° (OKLCH). The angles are ours. |
| How the hue axis bends with arousal | **heuristic** | Calm passes through teal, energetic through red and orange. Corners: 260°, 125°, 88°, 25°. |
| Chroma ← arousal (and slightly valence) | research-direction | 0.42 + 0.50·a + 0.08·v, as a share of the **maximum displayable chroma at that L and h** |
| Hue confidence | **heuristic** | Where the emotion corners disagree, chroma × 0.75–1 instead of an unstable hue |
| Residual brightness → lightness | **heuristic** | ±0.022 per SD, capped at ±0.045 |
| Residual tension → hue toward red | **heuristic** | Up to 10% of the way to 25° |

The acoustic refinements change no track's colour by more than ΔE_OK 0.07 compared
with the emotion-only variant (tested). Every canonical colour is in gamut (tested).

### Stage C — playback expression (`engine/expression.ts`)

- **Two smoothing timescales**, exponential moving averages:
  - about **2 s**, section level: lightness, chroma and a tiny hue drift
  - about **0.25 s**, short level: bass waves, ripples and pulses
  - These are starting parameters, not established values.
- **Hard bounds**: lightness ±0.05, chroma ×0.90–1.12, hue ±4°. At the extreme, the modulated colour stays within ΔE_OK 0.08 of the canonical one (tested). Per-frame change at 60 fps stays below 0.002 L and 0.1° hue (tested). Expression fades in and out over about 0.6 s with play and pause.
- **Design hypotheses** (to be tested, not laws):
  - bass → broad radial waves
  - high-frequency activity → fine ripples
  - rhythmic onsets → luminance pulses
  - section energy → luminosity and saturation
- **Simulated input.** No audio is decoded. `simulatedFrame` builds a deterministic timeline (sections of about 16 bars with 1.5 s crossfades, beat-locked onsets, band energies) from the analysis. A real version would feed analyser frames into the same `ExpressionFollower`.
- **Reduced motion**: expression is switched off completely.

### Stage D — listener calibration (hook only)

`Calibration { hueShiftDeg, chromaScale, lightnessShift }` is limited to ±12°,
×0.85–1.15 and ±0.04 L, so it can only *refine* the canonical model. There is no
calibration UI yet, and nothing depends on one.

## 3. Colour mathematics (`engine/color.ts`)

- OKLab / OKLCH ↔ linear sRGB using Ottosson's matrices; round-trip tested.
- **Gamut mapping** in the CSS Color 4 style: keep L and h, binary-search the chroma, and accept a clipped colour once it is within a just-noticeable difference (ΔE_OK < 0.02). No naive RGB clipping.
- `maxChroma(L, h)`: the displayable chroma varies with lightness and hue. For example, light yellow can be far more saturated than light blue. The identity model uses it.
- Hue-aware OKLCH interpolation along the shorter arc; an achromatic end takes the other end's hue.
- **Chroma-preserving blend** (heuristic, under test): C = mix(|ā, b̄|, mean C, k) with k = 0.5, keeping L and h. Two findings came out of implementing it:
  1. Where hues nearly cancel (for example blue and yellow), the mean hue is undefined. Preserving chroma there produced a sharp **pinwheel** artefact. k therefore fades to 0 as |ā, b̄| / mean C falls from 0.45 to 0.12, and opposing hues blend through a soft neutral, as plain OKLab does.
  2. For hues up to about 120° apart, it keeps noticeably more chroma than plain OKLab (tested).

  Settings → *Colour model* switches between chroma-preserving and standard OKLab blending, and between the emotion-only and emotion + sound models, so the comparisons in §6 can be seen side by side.

## 4. Rendering (`render/GradientRenderer.ts`)

- **WebGL2, continuous Gaussian influence fields.** Each track is an instanced, broad Gaussian splat. Fields overlap additively in half-float targets, accumulating Σw·OKLab, Σw·chroma and Σw (plus mood, discovery, texture and motion). There are no thresholds or metaball edges.
- **Nearby anchors only.** Anchors whose broadest kernel cannot reach the view are culled on the CPU. Each kernel is finite (3σ), so a pixel only sums the anchors near it. This is the splat equivalent of the audit's "12–16 nearby anchors per pixel"; we don't cap the count at a fixed number.
- **Multi-scale interpolation.** Far from every anchor, a normalised Gaussian field degenerates into hard, Voronoi-like cells: the ratio of two tiny Gaussians changes exponentially with distance. This caused visible hard edges in Phase 1, most clearly under the mood lens. Every normalised channel (colour, chroma, mood highlight, discovery, texture) is now blended from a fine and a broad scale, weighted by how much fine-field support a pixel has. The defect is gone.
- **Resolve pass**, in order:
  - normalise the field
  - chroma-preserving blend (§3)
  - bounded two-octave **simplex** domain warp (amplitude capped at 0.03 of the view)
  - playback expression around the playing track
  - **in-shader gamut mapping** (chroma binary search)
  - mood lens, discovery veil, time-of-day tint, vignette
  - sRGB output with timbre grain and **triangular-PDF dither** against banding
- The ambient backdrop is blended in OKLab as well.
- **Canvas2D fallback:** radial gradients at one-third resolution, scaled up smoothly by the browser. It uses the same canonical colours but no playback expression.

## 5. One identity, two experiences

The home gradient and the immersive view are **the same renderer and the same
colour identities**. *Immerse* (in Now Playing) hides the chrome, flies into the
playing track and strengthens the bounded expression around it. Leaving returns
to Now Playing, then to the exact landscape view you left (both tested).

## 6. Validation plan (proposed — not run)

Proposed in the research audit:

- **Participants:** about 60–80 listeners.
- **Excerpts:** about 20, three repeats each, covering the valence/arousal quadrants, several timbres and styles, and original/remix pairs. Audio loudness-normalised.
- **Measures:** colour choice, plus perceived-emotion ratings. Perceived and induced emotion measured separately.
- **Analysis:** mixed-effects regression with listener and track as random effects. Generalisation tested on held-out tracks.
- **Comparisons**, all already switchable or isolated in code:
  - emotion-only vs emotion + acoustic: Settings, `ColorModelVariant`
  - standard OKLab vs chroma-preserving blending: Settings, `chromaPreserve`
  - static identity vs dynamic playback modulation: compare reduced motion with full motion
  - general model vs bounded calibration: `Calibration`

Until such a study is run, every magnitude in §2 is a starting point, not a result.

## 7. Limitations (preserved from the audit, plus what we found)

1. The literature supports **directions**, not coefficients. Every number here is ours.
2. Major/minor associations are culturally contingent. Mode is not used for colour.
3. Brightness and affect overlap. This is handled by residualisation, but the overlap structure of real music will differ from the simulated catalog's.
4. Whole-track RMS is not used (mastering and loudness normalisation).
5. Gamut limits vary with hue and lightness. Handled by `maxChroma` and gamut mapping.
6. Timbre findings from isolated instrument notes may not carry over to dense mixes.
7. Speech-vowel research is not used as evidence for spectral-centroid effects in polyphonic music.
8. Expressed, perceived and induced emotion are different things. Our affect values are *perceived* estimates.
9. The 2 s and 0.25 s timescales, the chroma-preservation factor and every model weight are engineering starting points.
10. **Simulated inputs (demo catalog).** Valence, energy, brightness, chords and every playback timeline in the demo catalog are simulated. Percussive balance and centroid are proxies.
13. **Real inputs (YouTube songs).** These use real AcousticBrainz measurements, but valence and arousal are still *estimated* from them with a hand-made mapping (`services/acousticbrainz.ts`: `AB_RANGES`, `AB_AROUSAL_WEIGHTS`, `AB_VALENCE_WEIGHTS`, calibrated by inspecting nine real songs, not fitted). Confidence is stated (arousal 0.6, valence 0.3) and lowers chroma via `COLOR_MODEL.uncertainty` (heuristic). Chords are unknown, so the tension refinement is off for them. Songs with no data are shown grey rather than guessed. See docs/YOUTUBE.md.
11. **Palette consequence.** An emotion-first palette is less varied than Phase 1's hand-tuned palette. Music near neutral valence and arousal reads as muted olive or teal, and the simulated catalog has few strongly negative, calm tracks, so blue is rare (hue histogram: 132 of 170 tracks fall between 0° and 120°). This is a design question to settle with the study, not something to tune away silently.
12. **Performance is unverified on target hardware.** Every check ran in headless Chromium with software GL. Windows GPUs and iPhone Safari still need on-device testing (this was step 7 of the audit's priorities).
