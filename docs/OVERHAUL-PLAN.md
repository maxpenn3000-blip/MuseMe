# Music Experience & Intelligence Overhaul: audit and plan

This document covers what exists today, what was fixed first (P0), and the plan
for the rest, in stages. Each stage ships on its own, keeps everything that
works, and adds tests.

## 1. Audit: what exists

| Area | Where | State |
| --- | --- | --- |
| Playback engine | `state/store.ts` (player, queue, history of plays), `ui/YouTubeHost.tsx` (one YouTube iframe that moves between Now Playing, a floating window and a docked spot) | Works. Playback never waits for analysis. |
| Music intelligence | `services/acousticbrainz.ts` (MusicBrainz → AcousticBrainz), `services/songFacts.ts` (tempo / key from Deezer, GetSongBPM; kept when sources agree), Sonic Listener (measures on the PC), `services/songInfo.ts` (Wikipedia, then Claude) | Works. Runs in the background, per song. Provenance is stored per song. |
| Discovery & visualisation | `engine/soundMap.ts` + `scripts/build-discover-sound.ts` (songs placed by how they sound), `engine/fingerprint.ts` (colour = mood), `engine/recommend.ts`, `render/Landscape.ts` | Works. Discover has 1,498 real songs. |
| Library | `services/persistence.ts`: library entries, likes (a set), playlists, user tracks, settings | One flat list plus playlists and likes. No albums, artists or tags views. |
| Storage | **No server database.** Everything is saved in the browser (`localStorage`), per device, under versioned keys (`…:v1`, layout `…:v3`). | "Migrations" are versioned keys plus one-time upgrade steps on start. No backup or export yet. |

### Causes of the reported bugs (fixed in P0)

1. **Search added songs to the library.** `SearchSheet.openTrack` called
   `addToLibrary`, and `importFromYouTube` filed every pasted or tapped
   YouTube song in My Library and turned YouTube playlists into playlists. This
   had been requested earlier; the new brief reverses it.
2. **Internal messages in the interface.** The import list, track rows,
   Details ("Where the colour comes from") and Now Playing showed lookup
   results and analysis states by design (transparency). They are now behind a
   setting.
3. **Video not returning to Now Playing.** The pop-out state is remembered and
   was not cleared when Now Playing opened, so the video kept floating.

## 2. P0: done

- **Play means play.** Tapping any search result (Discover, My Library,
  YouTube video, YouTube playlist, pasted link) plays it. Nothing is added
  and no playlist is created. Saving is explicit: the **+** button on a row,
  **+ Add to My Library** in Details, **+ Add all** or **Save as playlist** on
  a YouTube playlist, and "Add all to My Library" on the note shown when a
  playlist starts. Songs you only played are still known to the app, so they
  can play and be analysed in the background. They appear in Discover, not
  in My Library.
- **Clean interface.** Analysis states, lookup sources, confidence, MusicBrainz
  and AcousticBrainz wording, "Not analysed" tags and missing-description notes
  are hidden. **Settings › Technical details › Show** brings all of it back for
  diagnostics. Nothing was removed from the processing.
  The map area for songs not yet placed is now called "Still finding their
  place".
- **Now Playing restores the video.** Opening Now Playing returns a popped-out
  player to its spot there. It is the same player, so there is no reload and
  playback carries on. Pop-out still works from Now Playing.

## 3. External sources: what is possible

| Source | Gives | Access | Use |
| --- | --- | --- | --- |
| MusicBrainz | genres and tags (community-voted), release date, album, artist ids | free, no key, 1 request/s | yes: stage 2 |
| ListenBrainz | similar artists, popularity | free, no key; since late 2026 it sometimes answers automated requests with a browser check | optional: used when it answers plainly, skipped otherwise |
| Wikidata | genres, origin (a second, independent vote) | free, no key | yes: stage 2 (browser only; not reachable from the build server) |
| Deezer | related artists | official public API, no key (JSONP) | yes: stage 2 |
| Last.fm | track and artist tags, similar artists and tracks | free API key (user's own) | not built; optional later |
| TinyFish, RYM, AOTY, Reddit pages | — | TinyFish needs a key and credits; RYM and AOTY block automated reads; Reddit's terms require permission for automated collection | **not used**. Manual research can go into your own tags |
| AcousticBrainz | measured sound features (to 2022) | free | already used |
| Deezer / GetSongBPM | tempo, key | free | already used |
| YouTube related videos / Up Next | — | **not available**: the Data API removed related-video search in 2023, and the embedded player exposes no recommendations | fall back to our own engine |
| Spotify | — | needs a Spotify developer app and sign-in; its audio-features and recommendations endpoints are closed to new apps | not used (you have no Spotify) |
| Google Search | — | no free, permitted way to automate it | Claude web search (your key) for text facts only; measured values (tempo, key, energy) never come from search |

Network: `musicbrainz.org` and `api.listenbrainz.org` are already allowed;
Last.fm (`ws.audioscrobbler.com`) would need to be added to the environment
for testing.

## 4. Plan, in stages

### Stage 1 (P1): Up Next that stays on course: **done**
Built in `engine/upNext.ts`. It follows the order below. Similar artists are
currently the artists whose songs sound closest overall on the sound map.
Similar-artist data from ListenBrainz and Last.fm joins in stage 2. Up Next
queues continue on their own when they run out. Plays are kept as history
(`history:v1`), and the last 30 are skipped. **Settings › Up Next** chooses
*More of the artist*, *Balanced* or *More discovery*. A song YouTube can't
find is remembered and not searched again. Songs skipped within 0.7 s cost no
search. Still to come: "not this" on a single song.

- Order: **same artist** → **similar artists** (ListenBrainz/Last.fm similar
  artists, plus artists close on the sound map) → **sounds similar** (sound
  map: timbre, rhythm, style; tempo and key compatibility; mood) → **new
  discoveries** that fit.
- Never repeats the current song or the last ~30 played. No random popular
  songs. Transitions move gradually (tempo and energy steps are limited).
- Each Up Next song says why: "Same artist", "Similar to Tems", "Sounds like
  Burning".
- Preferences: more of this artist / more discovery, and "not this" on a song.
- Plays are recorded as playback history (separate from the library).

### Stage 2 (P1): one music profile per song: **done**
Built in `services/profiles.ts`, cached on the device in `profiles:v1` with a
link to every source. **No mandatory paid service and no mandatory key**: the
sources are MusicBrainz, Wikidata, Deezer and (when it answers) ListenBrainz.
A source that fails is skipped and retried the next day; nothing waits for it.
Now Playing shows album and year, origin, the genres the sources agree on and
the similar artists (tap one to search). Up Next plays the named similar
artists first. **Not this** (× on an Up Next song) skips a song, with a
one-tap option to skip the artist; Settings › Up Next lists and clears them.

- Unified profile: title, artist, album, release date, genres and subgenres,
  tempo, key, energy, danceability, mood, acoustic character, similar artists
  and tracks.
- Each field keeps its sources and a confidence. Measured values come from
  measurement only (AcousticBrainz, Sonic Listener, agreeing tempo sources).
  Text facts (genre, release, album) come from MusicBrainz, Last.fm and
  Wikipedia.
- Builds on the existing per-song facts and provenance. Missing fields are
  simply absent and never block playback.

### Stage 3 (P1): universal tags: **done**
Built in `engine/tags.ts` (pure, tested) and saved as `tags:v1`. Tags have a
kind (genre, mood, activity, era, other) and go on songs, artists, albums,
playlists and collections; a song also carries its artist's, album's,
playlists' and collections' tags. Details has a tag editor (autocomplete,
suggestions from the profile and the release decade, each accepted or
dismissed by you), artist tags, and a collection picker.
- Central tag store: `tags` (id, name, category: genre, mood, activity, era or
  custom) and `assignments` (tag ↔ song, album, artist, playlist or
  collection). Many-to-many. Deleting a tag never deletes music.
- Create, rename, merge, delete, search and reuse tags; tag many items at once.
- Suggested tags (genres from MusicBrainz/Last.fm, moods from the sound) are
  shown as suggestions. A suggestion becomes yours only when you accept it.
  Automatic updates never overwrite your tags.
- Collections: named groups of anything, like playlists but unordered and mixed.

### Stage 4 (P2): Library as a filterable space: **done**
The Library button (top bar, both worlds) opens sections: All Music,
Playlists, Liked, Albums, Artists, Tags, Collections. All Music has one search
over songs, artists, albums, playlists, tags and collections, filter chips
(tags by kind, liked, decade, artist) with Match all / Match any and Clear,
and Select for tagging, collecting or adding many songs to a playlist at
once. Tags has rename, change kind, merge and delete (with undo).
**Settings › Backup** saves one JSON file (never your keys) and restores it
after showing what it holds. Filters live in `engine/libraryFilter.ts`.
- Sections: All Music, Playlists, Liked, Albums, Artists, Tags, Collections.
- One search over songs, artists, albums, playlists and tags.
- Filter chips you can combine: tags, liked, artist, album, decade. **Match
  all** or **match any**. Results update as you change filters, and one tap
  clears them.

### Stage 5 (P2): moods and the gradient: **done**
Built in `engine/moodTags.ts`. Details shows the fourteen moods as chips; the
ones the measured sound suggests are dotted, and a tap makes a mood yours (a
mood tag like any other, also on whole artists). Your moods move the song's
emotion estimate 45% of the way toward them, which refines its colour; its
place on the map (how it sounds) never changes, and removing the mood brings
the measured colour back. The My Mood lens counts songs you tagged with a
mood as fully in it, and Library filters use the same tags. Six moods were
added to the lens (Chill, Dark, Mysterious, Uplifting, Atmospheric,
Introspective).
- Fourteen moods: Dreamy, Romantic, Melancholic, Energetic, Chill, Dark,
  Euphoric, Nostalgic, Aggressive, Peaceful, Mysterious, Uplifting,
  Atmospheric, Introspective. They are suggested from the sound and are
  editable. A song can have several.
- The gradient colour stays mood-based (never genre). Your mood tags refine
  it. Mood listening sessions and mood filters use the same tags.

### Stage 6 (P3): Music Connection Map: **done**
Built in `engine/connections.ts` (graph, neighbours, deterministic layout;
tested) and `ui/ConnectionMap.tsx` (SVG). Opens from the Library
(**Connections**, starting from the song playing or your most-present artist)
or from a song's Details. Nodes: songs (in their colour), artists, albums,
playlists, tags, moods, collections, Liked. Solid lines are yours; dashed lines
were discovered (similar artists named by sources, the 3 closest-sounding
songs at least moderately alike, ±2 BPM, suggested moods for moods you use).
Tap to select (the panel says why each neighbour is connected; Play, Open,
Start from here), double-tap or Enter to expand. Few / Some / Many density,
line-type toggles, drag to pan, scroll to zoom, Reset.
- An interactive graph of your library: songs, albums, artists, playlists,
  tags and moods.
- Two kinds of lines, drawn differently: **yours** (tags, likes, playlists,
  collections) and **discovered** (similar artists, shared sound, tempo, mood).
- Start from one node and expand step by step. Density and line-type
  controls, zoom and pan. Every node opens its library view or plays it.
- Built only from real relationships in your data. Nothing is invented.

### Storage for the stages
New data goes in new versioned keys (`tags:v1`, `tag-assignments:v1`,
`history:v1`, `profiles:v1`), so nothing existing is rewritten. Each stage
adds an **Export / import backup** (one JSON file) before it changes anything
that already exists.
