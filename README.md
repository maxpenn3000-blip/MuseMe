# MuseMe — Sonic Landscape (Phase 1.5)

A music app where **the gradient is the interface**. Every track gets a musical
fingerprint; fingerprints become colour, texture, motion and a stable place in a
continuous, zoomable landscape. You explore music by moving through it.

- **Discover** — about 1,500 real, popular songs (ListenBrainz), each placed by how it sounds (timbre, rhythm and texture measured by AcousticBrainz) and coloured by mood. See [docs/DISCOVER.md](docs/DISCOVER.md).
- **My Library** — your personal universe; its gradient is generated only from what you add.
- **My Mood** — a lens that highlights matching regions without moving anything.
- **Search** connects the worlds.
- **Playlists** organise your library (Phase 1.5), and **Now Playing** expands from the mini-player.
- **Real music from YouTube** — paste a link or search YouTube from the normal search bar. Songs play in
  YouTube's own player, and their colour comes from real AcousticBrainz measurements when a
  match exists. See [docs/YOUTUBE.md](docs/YOUTUBE.md).
- **Sonic Listener for Windows** (test build): a tray app that measures the music your PC plays
  (tempo, key, energy, bands) on the PC itself and makes the landscape move with the real audio.
  Step by step: [docs/WINDOWS-LISTENER.md](docs/WINDOWS-LISTENER.md).
- **Colour is grounded in music–emotion research**: perceived valence and arousal drive
  colour first, and sound refines it. See [docs/RESEARCH.md](docs/RESEARCH.md). *Immerse*
  (in Now Playing) turns the same landscape into a full-screen visualizer.

![Library, level 1](docs/screenshots/01-library-level1.png)

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # engine unit tests (vitest)
npm run e2e        # end-to-end checks + screenshots (needs `npm run dev` running)
node scripts/e2e-discover.mjs   # Discover, Up Next, profiles
node scripts/e2e-library.mjs    # tags, moods, Library filters, backup, connection map
node scripts/e2e-phone.mjs      # phone layout: top bar, connection map by touch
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

### Playlists & Now Playing (Phase 1.5)

- **Playlists** (list icon in the top bar, My Library): create, rename, delete (with undo),
  open, Play or Shuffle. Reorder with ↑/↓ buttons, drag and drop (desktop), or
  `Alt+↑/↓`. Remove with ×. An open playlist draws its numbered path across the
  landscape — the landscape itself never changes.
- **Add to playlist** from search results (playlist icon on each row, or *Select songs*
  for several at once), song details, and Now Playing. Songs already in the playlist
  are skipped unless you choose *Add anyway*. Adding a Discover song to a playlist
  also files it in My Library.
- **Liked songs**: the ♥ in Now Playing / details; shown as the first playlist.
- **Now Playing**: tap or click anywhere on the mini-player (or focus it and press
  `Enter`). Large artwork, seek slider, previous / play-pause / next, shuffle,
  repeat (off → all → one), add to playlist, like, share, details, up next, musical
  family and similar songs. `Space` plays/pauses, `Esc` or ⌄ returns to the
  landscape at exactly the position and zoom you left.
- **Immerse** (Now Playing): the landscape fills the screen around the playing song and
  moves with it (bounded, smoothed). `Esc` or ⌄ goes back. Settings → *Colour model*
  compares the emotion-only vs emotion + sound models and the two blending methods.

### Library, tags, moods and connections

- **Library** (list icon in the top bar): All Music, Playlists, Liked, Albums,
  Artists, Tags, Collections. All Music searches songs, artists, albums,
  playlists, tags and collections at once, and filters by tags, liked, decade
  and artist (**Match all** or **Match any**, one tap to clear). **Select**
  tags, collects or adds many songs at once.
- **Tags** go on songs, artists, albums, playlists and collections. Details
  suggests genres (from MusicBrainz, Wikidata) and the decade; a suggestion
  is only yours when you accept it.
- **Moods**: Details shows fourteen moods, the ones the sound suggests dotted.
  Your moods tint the song's colour; its place on the map stays how it sounds.
- **Connections** (Library or Details): your library as a graph. Solid lines
  are yours (playlists, tags, likes, collections, artist and album), dashed
  ones were discovered (similar artists, sounds alike, same tempo, suggested
  moods). Expand node by node; density and line-type controls.
- **Up Next** plays more by the artist, then similar artists named by open
  sources, then songs that sound alike, then new finds; × skips a song.
- **Settings › Backup** saves everything you made to a file (never your keys).

Song profiles use only free sources that need no key (MusicBrainz, Wikidata,
Deezer, ListenBrainz when it answers); a source that fails is skipped. See
[docs/OVERHAUL-PLAN.md](docs/OVERHAUL-PLAN.md).

Search understands free text (typo tolerant), versions (`remix`, `cover`, `live`),
moods (`late night`), characteristics (`dark`, `fast`, `instrumental`), tempo
(`174 bpm`), keys (`a minor`), discovery (`trending`, `new`) and similarity
(`like Study Rain`).

## What is real and what is simulated

| Area | Status |
| --- | --- |
| Songs you add from YouTube | **Real** — played by YouTube's own player (needs your API key); metadata from YouTube |
| Their audio features | **Real** AcousticBrainz measurements when found (data ends 2022), or **measured on your PC** by Sonic Listener when you play the song; emotion is **estimated** from them with stated, low confidence; otherwise grey as "not analysed" |
| Discover songs | **Real**: popular recordings from ListenBrainz, measured features from AcousticBrainz (up to 2022); played from YouTube once found. The fictional demo catalog is only used with `?demo` (tests) |
| Demo catalog (`?demo` only) | **Simulated**: fictional songs, analysis and timer playback (no audio), kept for tests |
| Fingerprint → colour / texture / motion / position | Real engine (emotion-first OKLCH model, residualised acoustic refinements, gamut mapping). Its inputs are simulated; its weights are untested starting points — see docs/RESEARCH.md |
| Playback-driven visuals (waves, ripples, pulses) | Real smoothing and bounds. With Sonic Listener connected and hearing music: **measured** from your PC's audio. Otherwise **simulated** from the analysis |
| Sonic Listener (Windows) | **Real** loopback analysis on your PC (Essentia.js key/tempo, own DSP for bands, brightness, music detection). Song identification **not yet** |
| Listener validation study | **Not run** — proposed design in docs/RESEARCH.md |
| Search, mood scoring, recommendations, lineage graph | Real, running on the simulated data |
| Library, playlists, track order and likes | Real — `localStorage` on this device, references only (no audio) |
| Shuffle, repeat, queue / playlist advance | Real behaviour, driving the simulated playback timer |
| Share | Real system share sheet or clipboard where the browser allows; it shares song text only — there is no streaming link |
| WebGL2 gradient renderer (+ Canvas2D fallback) | Real |
| Time-of-day atmosphere | Real — local clock only, no permissions |
| Musi | **No direct import** — Musi has no export; share each song's YouTube link from Musi and paste it |
| Background / lock-screen playback | **Not possible** — YouTube's rules require the player to be visible; playback pauses when hidden |
| Apple Music / Spotify, weather, screen time | **Not connected** (interfaces prepared; see architecture doc) |

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the data model, rendering
pipeline, milestone report and known limitations, and
[docs/RESEARCH.md](docs/RESEARCH.md) for the research foundation of the colour engine.

## Licence

AGPL-3.0-or-later (see [LICENSE](LICENSE)), because the analysis uses Essentia.js. Personal, non-commercial project.
