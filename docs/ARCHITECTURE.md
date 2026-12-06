# Sonic Landscape — architecture & build report

## Starting point

The repository contained only a README. There was no existing code to preserve,
so Phase 1 starts with **Vite + React 18 + TypeScript**, a custom **WebGL2**
renderer, and no other runtime dependencies. React renders the UI chrome only;
the landscape runs its own `requestAnimationFrame` loop and reads state directly
so pan/zoom never trigger React renders.

```
src/
  data/       types.ts (data model), seedTracks.ts, proceduralTracks.ts, buildCatalog.ts, rng.ts
  engine/     fingerprint, color (OKLCH), spatial, neighborhoods, relationships,
              search, moods, recommend, world (CatalogIndex)   ← pure, unit-tested
  services/   catalogProvider (simulated), libraryRepo (localStorage), context (time of day)
  state/      store.ts — observable app state, library actions, simulated playback
  render/     GradientRenderer (WebGL2), Canvas2DRenderer (fallback), Landscape (camera, gestures, overlay, labels)
  ui/         TopBar, SearchSheet, InspectSheet, MoodPanel, SettingsPanel, MiniPlayer, generated artwork
scripts/e2e.mjs   Playwright end-to-end checks + screenshots
```

## Data model (kept separate, one identity per track)

| System | Where | Notes |
| --- | --- | --- |
| Global catalog | `Catalog.tracks / artists / albums` | One `Track.id` per recording; same record used in every world |
| Personal library | `LibraryEntry[]` (localStorage) | Track id, provider reference, frozen coordinates, timestamp. **No audio.** |
| Track metadata | `Track` | Version type/label, genres, release date, artwork ref |
| Audio analysis | `AudioAnalysis` (`source: simulated / provider / analyzed`) | Swap in real analysis without touching the engine |
| Fingerprints | `Fingerprint` (derived) | Feature vector, colour, texture, motion |
| Relationships | `Relationship` (`remix_of`, `cover_of`, `samples`, `live_of`, `alternate_of`, `acoustic_of`) | Lineage, independent of similarity |
| Playback references | `ProviderRef` (`playback: full / preview / none`, `simulatedPlayback`) | Never assumes unrestricted playback |
| Recommendations | `engine/recommend.ts` | Computed, never auto-added |
| Spatial coordinates | `SpatialIndex` | Stable; see below |
| Mood & context | `engine/moods.ts`, `services/context.ts` | Lenses only — never move tracks |
| Colour features | `MusicalFeatures` (`engine/features.ts`) | Affect estimates, acoustic features, residuals. Frozen model. |
| Playlists | `Playlist` (`engine/playlists.ts`), key `sonic-landscape:playlists:v1` | Ordered track-id references; duplicates only when explicitly allowed |
| Likes | `Set<TrackId>`, key `sonic-landscape:likes:v1` | Surfaced as the virtual “Liked songs” playlist |
| Play queue | `QueueState` (`engine/queue.ts`) | Chosen order, play order (shuffled or not), position, repeat mode |

Provider integrations implement `CatalogProvider` (`services/catalogProvider.ts`)
and declare their capabilities (search / playback level / analysis).

## Musical fingerprint → visual identity

Colour comes from the research-grounded engine described in
[RESEARCH.md](RESEARCH.md). It works in four stages:

- `engine/features.ts`: estimates perceived valence and arousal, and measures acoustic features (Bark brightness, percussive balance, harmonic tension). Each acoustic feature is residualised against affect with a frozen least-squares fit, so the same information is not counted twice.
- `engine/colorModel.ts`: valence and arousal set lightness, hue (blue ↔ yellow) and chroma, with chroma as a share of the displayable maximum. Residual acoustics refine the colour within bounds. There is no key→hue or genre→hue mapping, and every parameter is tagged research-direction or heuristic.
- `engine/expression.ts`: bounded playback modulation on two timescales.
- `engine/color.ts`: OKLab/OKLCH, gamut mapping, hue-aware and chroma-preserving interpolation.

Texture (shader grain) follows timbral roughness plus residual percussive
balance. Motion (flow speed) follows the arousal estimate and tempo.

## Stable spatial layout

`engine/spatial.ts`. Position = a **fixed linear projection** of the fingerprint
(x: dark/melancholic ↔ bright/euphoric, y: still/acoustic ↔ intense/driven), so
coordinates don't depend on which other tracks exist. When a new track would
overlap, only the **new** track is nudged (grid-accelerated, deterministic);
existing tracks never move. Library entries also store their coordinates, which
are pinned on load. Neighbourhoods are prototype sounds projected the same way;
a track belongs to the nearest one.

Original and remix therefore land wherever their sound puts them —
*Glasshouse Summer* (bright, A major, 124 BPM) sits in Sunlit Heights while its
*Nightfall Remix* (F♯ minor, 82 BPM, dark) sits in Nocturne Basin — and the
lineage graph draws a labelled line between them.

## Rendering pipeline

`render/GradientRenderer.ts`:

1. **Splat pass** (only when the camera or points change): each track is an instanced Gaussian influence field, blended additively into RGBA16F targets at up to 560 px.
   - `A = Σw·OKLab, Σw`
   - `B = Σw·discovery, Σw·highlight, Σw·texture, Σw·motion`
   - `C = Σw·chroma`

   Anchors whose kernel can't reach the view are culled on the CPU first. Cost scales with the area covered, not with tracks × pixels.
2. **Ambient pass**: the same splats with a much broader kernel, into a tiny target, so the gradient fills the screen edge to edge. It is also blended in OKLab.
3. **Resolve pass** (every frame):
   - normalise the field, with chroma-preserving OKLab blending that fades out where hues cancel
   - multi-scale fallback: where fine-field support is weak, colour and mood/discovery values come from the broad ambient field (removes the hard edges of normalised Gaussians far from any track)
   - bounded two-octave simplex domain warp (faster where the music is more aroused)
   - playback expression around the playing track
   - in-shader gamut mapping
   - mood lens, discovery veil, timbre grain, time-of-day tint, vignette
   - sRGB output with triangular dither against banding

Zooming shrinks the kernel (`sigma ∝ zoom^-0.75`), so the gradient progressively
reveals smaller colour regions — while labels and artwork float on top
(`Landscape.ts`) with priority + collision-avoidance, never a grid.
Fallback: `Canvas2DRenderer` when WebGL2 float targets are unavailable.
Reduced motion (system setting or in-app): no flow, no inertia, instant camera.

## Phase 1.5 — playlists & Now Playing

- **Playlists are references.** `engine/playlists.ts` holds pure functions
  (create, add with duplicate detection, remove by position, move, rename,
  sanitise persisted data). The store wraps them and persists through
  `services/libraryRepo.ts`, which now accepts an injectable key-value store so
  persistence is unit-tested without a browser. Unknown track ids and malformed
  records are dropped on load.
- **Playlists organise the library.** Adding a Discover track to a playlist also
  files it in My Library. Removing a song from the library keeps it in its
  playlists (marked “not in library”). An open playlist draws its numbered path
  over the landscape; coordinates never change.
- **Queue.** `engine/queue.ts` is position-based (a playlist may repeat a track).
  Shuffle keeps the current track and shuffles the rest; turning it off returns to
  the chosen order at the current track. Repeat one replays when a track ends but
  manual *Next* still skips; repeat all wraps both ways; repeat off stops at the
  end. Editing the playing playlist updates the queue in place.
- **One player state.** Mini-player and Now Playing render the same
  `state.player`, so play state, position, shuffle and repeat always agree.
- **Now Playing** (`ui/NowPlaying.tsx`) is a full-screen layer over the live
  landscape: a translucent blur plus gradients from the track’s fingerprint colour
  and its two nearest sonic neighbours. On open, `App` snapshots the landscape
  camera; on close it restores it exactly (`Landscape.snapshotCamera/restoreCamera`).
  The landscape is `inert` while Now Playing is open.

## Research colour engine & immersive view

See [RESEARCH.md](RESEARCH.md) for the full mapping from research to code, every
parameter's evidential basis, the proposed validation study and the limitations.
The immersive view (`ui/Immersive.tsx`) is **not** a second renderer. It is the
same landscape, centred on the playing track, with the chrome hidden and stronger
(still bounded) playback expression. That way the home gradient and the
visualizer always share one colour identity.

## Real music (YouTube + AcousticBrainz)

- `services/youtube.ts` — link parsing, title → artist/song, keyless oEmbed, Data API (videos incl. Made-for-Kids, search, playlists).
- `services/acousticbrainz.ts` — MusicBrainz match → AcousticBrainz features → `AudioAnalysis` with `affect` confidences and `provenance`; rate-limited.
- `services/userTracks.ts` — the user's songs (`yt:<videoId>`), persisted separately and merged into the catalog in a fixed order so coordinates stay stable; library coordinates stay pinned, except a song whose analysis just arrived.
- `state/store.ts` — `importFromYouTube`, background analysis, 30-day metadata refresh, retry/edit/remove, key gating, and `ytReport` (the real player reports position/duration/end; the simulated timer skips YouTube tracks).
- `ui/YouTubeHost.tsx` — one IFrame player that moves between slots (immersive → Now Playing → dock), pauses when hidden.
- `ui/AddMusic.tsx`, Settings → YouTube, provenance in Details.

Policy decisions are recorded in [YOUTUBE.md](YOUTUBE.md).

## Sonic Listener (Windows) and the shared analysis core

```
system audio ─WASAPI loopback─► capture page (AudioWorklet, mono 100 ms)
   └─IPC─► worker thread: ListenerCore (src/analysis)
              FrameAnalyzer (FFT 2048/1024) ─► live atmosphere ≈10 Hz
              musicEvidence (tonality, pulse, pauses, syllabic) ─► idle / listening / analysing
              Essentia.js KeyExtractor + PercivalBpmEstimator every 8 s ─► track summary (medians, confidence)
   └─► 127.0.0.1:47800–47803  GET /status, GET /tracks, WS /live  (pairing token, origin allowlist)
web app: services/listenerClient.ts ─► status chip, Settings, Landscape expression (measured instead of simulated)
```

- `src/analysis/` is plain TypeScript with no DOM or Node APIs. The listener and the unit tests both use it.
- Tray app in the user session (not a Windows service), so it can capture the user's audio. Start-at-login
  is on by default; there's a watchdog that restarts capture.
- Stores summaries only (`sessions.json`, last 200), never audio.
- Measured visuals are used only while a song plays in the app and the listener hears music. They pass
  through the same bounded `ExpressionFollower` as the simulated timeline.
- Tests: `src/analysis/analysis.test.ts` (synthetic signals, Essentia key/tempo), `npm run self-test` in
  `agent/` (also on a Windows runner in CI), `scripts/e2e-listener.mjs` (app ↔ running listener).

## Milestone report

| Milestone | Status | Evidence |
| --- | --- | --- |
| 1 Core visual engine | Done | `01`, `02` screenshots; zoom/pan/pinch e2e checks |
| 2 Musical landscape | Done | Unit tests (stable placement, remix separation); `03`, `04` |
| 3 Discover & search | Done | `05`, `10`, `22-*`; search unit tests |
| 4 Personal library | Done | `06` (gradient after add), `12` (empty state); dedupe check |
| 5 My Mood & discovery | Done | `07` (mood lens + path), `08` (overlay), `09` (Discover) |
| 6 Mini-player & polish | Done | Player in all screenshots; mobile `20–22`; stress `30` |
| 1.5 Playlists & Now Playing | Done | `13`–`16`, `23`, `24`; playlist/queue unit tests |
| Research colour engine | Done (simulated inputs) | `17`, `18`; `research.test.ts` (23 tests) |

`npm run e2e` runs 85 checks covering the Phase 1 and 1.5 definitions of done
and the colour engine / immersive view (screenshots in `docs/screenshots/`).
`npm test` runs 55 unit tests (engine, playlists, persistence, queue navigation,
colour mathematics, feature residualisation, colour identity, playback expression).

## Known limitations (honest list)

- **Real music only via YouTube.** The demo catalog stays simulated. YouTube songs need the
  user's own API key to play, can't play in the background or on the lock screen (YouTube
  policy), and real playback in the iframe was **not** testable here (headless browser; a
  fake player stands in for e2e). AcousticBrainz coverage is partial and ends in 2022.
- **Verified in headless Chromium with software GL (SwiftShader)** at desktop,
  iPhone 13 and Pixel 7 viewports. Not yet tested on physical devices or in
  Safari/Firefox. Software-GL frame rate (≈4 fps with 1,670 tracks) says nothing
  about real-GPU performance; the splat pass is designed to scale but needs
  on-device profiling.
- Pinch is verified with synthetic pointer events (no multi-touch in Playwright).
- Neighbourhood names come from fixed prototypes; real embeddings may call for
  learned clustering.
- The feature projection is hand-tuned; with real audio embeddings it should be
  replaced by a learned, *frozen* projection (UMAP/PCA fitted once, then fixed)
  to keep coordinates stable.
- Weather, temperature and screen-time signals are declared but not connected,
  by design (no permissions requested).
- Library, playlists and likes live in `localStorage` on one device; no accounts or sync.
- Drag-and-drop reordering is desktop only (HTML5 drag events); touch uses the ↑/↓ buttons.
- Share sends text only: simulated tracks have no real link to share.
- Canvas text labels on the overlay (lineage tags) aren't screen-reader
  accessible; the search list and inspector provide an accessible equivalent.
