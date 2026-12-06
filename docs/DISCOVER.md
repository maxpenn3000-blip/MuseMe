# Discover: real songs

Discover holds about 1,500 real, popular songs from about 340 artists. Each one is coloured and
placed in the landscape from measurements of its audio, the same way the songs
you add are.

| Step | Source | What it gives | Licence |
| --- | --- | --- | --- |
| Which songs | [ListenBrainz](https://listenbrainz.org) listening statistics: the ~700 most-listened artists and each artist's most-listened recordings | title, artist, release, listen count, MusicBrainz recording id | CC0 |
| How they sound | [AcousticBrainz](https://acousticbrainz.org) analyses of those recordings | tempo, key, spectral centroid, flux, dissonance, onset rate, danceability, mood classifiers | CC0 |
| Colour and place | `analysisFromAcousticBrainz`, the same mapping used for songs you add | energy, valence (low confidence), brightness, … | — |
| Playback | YouTube Data API search (`artist title`) on the **first** play of each song | a video id, kept on this device for 30 days | YouTube API terms |

- At most 8 songs per artist, so no single artist fills the map.
- AcousticBrainz stopped collecting in 2022, so songs released later aren't in
  Discover. Songs without measurements are left out rather than guessed. Your
  own newer songs still get measured by Sonic Listener on your PC.
- A first play costs one YouTube search: 100 of the 10,000 free daily quota
  units, so about 100 new songs a day. Replays use the saved match. Covers,
  karaoke, "slowed" versions and the like are skipped when choosing the match.
- Nothing is invented: a song that isn't found on YouTube says so.

## Rebuilding the list

```
npm run build:discover        # ~25 minutes, rate limited; writes public/discover/catalog.json
DISCOVER_ARTISTS=1000 DISCOVER_MAX=5000 npm run build:discover   # bigger
```

The script is `scripts/build-discover.ts`. It identifies itself to the
MetaBrainz services and stays under their rate limits.

## Demo catalog

The original fictional catalog is still available for tests and demos: add
`?demo` to the address. Automated tests set it themselves.

## Calibration

AcousticBrainz-based energy and mood estimates bunch up around the middle:
most popular songs land between 0.4 and 0.7. Taken as-is, 1,500 songs
crowded together and blended into beige. So each song's energy, valence,
brightness and danceability are replaced by its **rank among the Discover
songs** (`src/engine/calibration.ts`): the calmest becomes ~0.03, the most
energetic ~0.97. Your own songs (from AcousticBrainz or measured by Sonic
Listener) are ranked against the same population, so they stay comparable.
Stored values remain raw; calibration happens when songs enter the
landscape. It is relative to popular music on ListenBrainz, and the mood
estimates underneath are rough, so some neighbours will surprise you.
