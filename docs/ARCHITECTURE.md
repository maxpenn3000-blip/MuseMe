# Sonic Landscape — Phase 1 / 1.5 architecture & build report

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
| Playlists | `Playlist` (`engine/playlists.ts`), key `sonic-landscape:playlists:v1` | Ordered track-id references; duplicates only when explicitly allowed |
| Likes | `Set<TrackId>`, key `sonic-landscape:likes:v1` | Surfaced as the virtual “Liked songs” playlist |
| Play queue | `QueueState` (`engine/queue.ts`) | Chosen order, play order (shuffled or not), position, repeat mode |

Provider integrations implement `CatalogProvider` (`services/catalogProvider.ts`)
and declare their capabilities (search / playback level / analysis).

## Musical fingerprint → visual identity

`engine/fingerprint.ts`. Colour is **not** a genre lookup. Hue is a weighted
circular vote between valence (blue → violet → rose → amber), key position on
the circle of fifths, airiness (cyan), acoustic warmth (amber-earth),
aggression = roughness × energy × low valence (deep red), electronic
danceability (magenta) and cold timbre (teal). Chroma follows energy; lightness
follows spectral brightness and valence. Texture (shader grain) follows timbral
roughness; motion (shader flow speed) follows tempo and energy. Colours are
computed in OKLCH and gamut-mapped.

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

1. **Splat pass** (only when camera/points change): each track is an instanced
   Gaussian splat, additively blended into two RGBA16F targets at ≤560 px:
   `A = Σw·colour, Σw` and `B = Σw·discovery, Σw·highlight, Σw·texture, Σw·motion`.
   Cost scales with covered area, not tracks × pixels.
2. **Ambient pass**: the same splats with a much broader kernel into a tiny target,
   so the gradient fills the screen edge to edge.
3. **Resolve pass** (every frame): normalise, domain-warp with flow noise
   (organic movement, faster where music is faster), mood lens (matching regions
   brighten, others recede), discovery veil (pearlescent speckle), timbre grain,
   time-of-day tint, vignette, sRGB.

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

`npm run e2e` runs 72 checks covering the Phase 1 and 1.5 definitions of done
(screenshots in `docs/screenshots/`). `npm test` runs 32 unit tests (engine,
playlists, persistence, queue navigation).

## Known limitations (honest list)

- **No real music.** Catalog, analysis and playback are simulated; no audio plays.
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
