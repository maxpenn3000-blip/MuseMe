# Real music: YouTube playback + AcousticBrainz features

Sonic Landscape can now hold real songs. Musi (the app this was built around)
has no export or API, so songs come in the way Musi itself gets them: as
YouTube videos. Everything goes through the normal **search bar**: paste a
YouTube link (it is added at once, and a single link starts playing), or type
an artist or song: your own results show first, YouTube results below (after a
short pause in typing, or straight away with Enter).

```
YouTube link / search ──► video metadata (oEmbed, or Data API with a key)
                     └──► "Artist - Title" parsed from the video title
                             │
                             ▼
             MusicBrainz recording search (score ≥ 85)
                             │  recording ids
                             ▼
     AcousticBrainz high-level + low-level (median of ≤ 5 versions)
                             │
                             ▼
        AudioAnalysis { source: 'acousticbrainz', affect + confidence }
        ── or ── { source: 'none', reason }  → grey, "Not yet analysed"
                             │
                             ▼
     same colour engine as everything else (docs/RESEARCH.md)
```

## What is real, what is estimated

| | |
| --- | --- |
| Audio | **Real**, streamed by YouTube in its own player. Never downloaded, cached or separated from the video. |
| Title, artist, duration | Real (YouTube metadata). Artist/title are parsed from the video title and can be fixed in Details. |
| Measured features | Real **AcousticBrainz** measurements (Essentia: spectral centroid, flux, dissonance, onset rate, key/mode, danceability), median across every matched version of the recording. |
| Emotion (valence, arousal) | **Estimated** from those measurements by a documented heuristic (`services/acousticbrainz.ts`). Arousal confidence 0.6, valence confidence 0.3. Lower confidence makes the colour greyer (`COLOR_MODEL.uncertainty`). |
| Songs with no match | Shown grey in the **Not yet analysed** region with the reason. They are never given an invented colour. |
| Immersive visuals | Follow the song's estimated features over a generated timeline, **not** the live audio (the YouTube player gives no access to audio). Labelled. |

### Coverage
AcousticBrainz stopped collecting data in 2022 and covers only part of
MusicBrainz, so newer songs and some older ones aren't found. Its high-level
mood classifiers are unreliable (checked by hand: e.g. *Bohemian Rhapsody* came
out "electronic"), which is why they only nudge the low-confidence valence.
Tempo is often doubled, so it is not used for arousal.

## YouTube's rules and how the app follows them

Read on developers.google.com on 2026-12-05 (YouTube API Services Developer
Policies, Required Minimum Functionality, IFrame API reference). Not legal
advice; the branding guidelines were not reviewed in detail.

| Rule | How it's met |
| --- | --- |
| Embedded player at least 200×200 px | The single player (`ui/YouTubeHost.tsx`) is never smaller than 200×200: Now Playing artwork, an immersive corner, or a dock above the mini-player. |
| Nothing may overlay or obscure the player | It has the highest z-index; its hide button sits outside its frame. e2e checks `elementFromPoint` at its centre. |
| No background playback (a player not visible to the user) | Hiding the player pauses it; the tab going to the background (`visibilitychange`) pauses it; a slot that scrolls off screen sends the player back to the dock. **So there is no lock-screen or background listening — unlike Musi.** |
| Don't separate audio from video | The video plays as is; no audio extraction. |
| Look up Made-for-Kids status of each embedded video | Looked up with the Data API before a video first plays (and on import with a key). The privacy-enhanced `youtube-nocookie.com` host is always used. Playback therefore needs a key. |
| Store API data ≤ 30 days; check for deleted videos | Metadata carries `fetchedAt`; on start, anything older than 30 days is refreshed, and videos that are gone are removed. |
| Don't download or cache audiovisual content | Only ids, titles, durations and analyses are stored (`localStorage`); e2e checks this. |
| Attribution | A YouTube badge sits next to YouTube content (rows, player, results, details). |
| Thumbnails that start playback ≥ 120×70 | Search results use 128×72 thumbnails; landscape tiles use generated art instead. |

## The API key

Searching, playlist import and playback need a **YouTube Data API v3** key of
the user's own (free; ~10,000 units/day: a search costs 100, reading 50 videos
costs 1). Settings → YouTube explains how to create one. It is kept only in
this browser's `localStorage` and only sent to Google. **Restrict it** in Google
Cloud to this site's address (HTTP referrer) and to the YouTube Data API.

Without a key, single videos can still be added (keyless oEmbed) and coloured,
but not played.

## Rate limits

MusicBrainz allows about one request a second; requests are queued with 1.1 s
spacing and retried with back-off on 503/429. Imports are analysed one at a
time, so a long playlist fills in gradually (roughly 2–3 s per song).

## Testing

- Unit (`services/realmusic.test.ts`): link and title parsing, Data API client
  (batching, Made-for-Kids, quota and key errors, playlist paging), the
  AcousticBrainz mapping on **real CC0 fixtures** of nine songs, unanalysed →
  grey + harbour, persistence and 30-day staleness, stable coordinates.
- e2e (`scripts/e2e.mjs`, "Real music" section): the full flow with every
  service mocked and a fake IFrame player.
- Not testable here: real playback in a real YouTube iframe (headless browsers
  can't play it). **Verify on a device.**
