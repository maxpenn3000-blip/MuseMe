# MuseMe — Sonic Landscape (Phase 1)

A music app where **the gradient is the interface**. Every track gets a musical
fingerprint; fingerprints become colour, texture, motion and a stable place in a
continuous, zoomable landscape. You explore music by moving through it.

- **Discover** — the wider (simulated) music universe.
- **My Library** — your personal universe; its gradient is generated only from what you add.
- **My Mood** — a lens that highlights matching regions without moving anything.
- **Search** connects the worlds.

![Library, level 1](docs/screenshots/01-library-level1.png)

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # engine unit tests (vitest)
npm run e2e        # end-to-end checks + screenshots (needs `npm run dev` running)
npm run build      # typecheck + production build into dist/
```

Useful URL flags: `?stress=1500` adds 1,500 extra simulated tracks (scale test);
`?failCatalog` simulates a catalog load failure (error state).

## How to use it

| Gesture | Desktop | Touch |
| --- | --- | --- |
| Zoom | scroll wheel / trackpad pinch, `+` `−` buttons or keys | pinch |
| Explore | drag, arrow keys | drag |
| Select a song (updates the mini-player) | click | tap |
| Inspect characteristics & relationships | hold (long press), **Details**, or `Enter` | long press |
| Back to the whole landscape | `0` or ⤢ | pinch out |
| Search | `/` or the search icon | search icon |

Zoom levels: **1** one continuous gradient → **2** neighbourhood names, a few
floating titles, smaller colour regions → **3** individual songs with artwork,
lineage lines (remix / cover / sample) and dotted links to similar-sounding tracks.

Search understands free text (typo tolerant), versions (`remix`, `cover`, `live`),
moods (`late night`), characteristics (`dark`, `fast`, `instrumental`), tempo
(`174 bpm`), keys (`a minor`), discovery (`trending`, `new`) and similarity
(`like Study Rain`).

## What is real and what is simulated

| Area | Status |
| --- | --- |
| Catalog: artists, titles, albums, artwork, popularity | **Simulated** (all fictional; 60 hand-authored + 110 generated tracks) |
| Audio analysis (key, BPM, chords, energy, timbre…) | **Simulated** values, in the shape a real analysis pipeline would produce |
| Playback | **Simulated** — a timer advances progress; **no audio plays**. Labelled in the player. Some tracks intentionally have “no preview”. |
| Fingerprint → colour / texture / motion / position | Real (deterministic engine) |
| Search, mood scoring, recommendations, lineage graph | Real, running on the simulated data |
| Library persistence | Real — `localStorage` on this device, references only (no audio) |
| WebGL2 gradient renderer (+ Canvas2D fallback) | Real |
| Time-of-day atmosphere | Real — local clock only, no permissions |
| Apple Music / Spotify / YouTube, weather, screen time | **Not connected** (interfaces prepared; see architecture doc) |

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the data model, rendering
pipeline, milestone report and known limitations.
