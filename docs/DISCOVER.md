# Discover: real songs

Discover holds about 1,500 real, popular songs from about 340 artists. Each one is
**coloured by mood** and **placed by how it sounds**, from measurements of its
audio. The songs you add go through the same steps.

| Step | Source | What it gives | Licence |
| --- | --- | --- | --- |
| Which songs | [ListenBrainz](https://listenbrainz.org) listening statistics: the ~700 most-listened artists and each artist's most-listened recordings | title, artist, release, listen count, MusicBrainz recording id | CC0 |
| How they sound | [AcousticBrainz](https://acousticbrainz.org) analyses of those recordings | tempo, key, spectral centroid, flux, dissonance, onset rate, danceability, mood classifiers | CC0 |
| Colour | `analysisFromAcousticBrainz`, the same mapping used for songs you add | energy, valence (low confidence), brightness, … | — |
| Place | the sound map (below), `scripts/build-discover-sound.ts` | an x/y position and a sound vector per song, named regions | — |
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

## The sound map (where songs sit)

Before December 2026, a song's place came from a fixed formula over energy,
mood, brightness and tempo. Two songs could share a mood and a tempo and still
sound nothing alike: a metal track beside a dance-pop hit. Now songs are
placed by **how they sound**, using the AcousticBrainz features that describe
timbre and texture, not only mood:

| Group | Features | Weight |
| --- | --- | --- |
| Timbre | MFCC means, spectral contrast | 1.0 |
| Spectrum | centroid, rolloff, flux, complexity, entropy, dissonance, zero-crossing rate, pitch salience, loudness, dynamic complexity, energy per band | 0.7 |
| Rhythm | tempo, onset rate, danceability, beat loudness, beat steadiness | 0.8 |
| Tonal | chord change rate, key strength, harmonic entropy, major / minor | 0.3 |
| Style | AcousticBrainz style classifiers (probabilities, used only as one sound feature among many) | 1.2 |
| Mood | AcousticBrainz mood classifiers | 0.8 |
| Voice and texture | voice / instrumental, bright timbre, danceable, female voice, tonal / atonal classifiers | 0.6 |

Each feature is standardised across the Discover songs and weighted by its
group. The weighted features are reduced to 16 components (PCA, about 75% of
the variance). Then t-SNE lays the songs out in 2-D so that songs that sound
alike end up close together. The map is rotated to line up with the old layout
as far as it can, so the overall picture stays familiar. Colour is still mood
and never genre.

- **Regions** are clusters on the map (k-means, 14 of them). Each is named
  after two of its best-known artists, such as *Metallica · System of a Down*
  or *Creedence Clearwater Revival · Johnny Cash*, and described in plain
  words (fast, calm, acoustic, electric, heavy …). AcousticBrainz's genre
  guesses are too noisy to name anything.
- **Your songs** that AcousticBrainz knows are projected into the same 16
  components in the browser and placed among their 6 nearest Discover songs.
  Songs known only from public tempo and key data, or from Sonic Listener,
  are placed among the Discover songs with the closest basic values.
  Unanalysed songs still wait in *Not yet analysed*.
- **Sounds similar** in Now Playing and Details uses the same distance. Now
  Playing lists 12 songs and has **Play similar**, which queues the song
  followed by its sound-alikes.
- A test (`src/engine/soundMap.test.ts`) checks this on real data. Metallica's
  12 nearest songs are mostly rock and metal, Adele's are quieter than
  average, and a song you add lands on its own Discover twin.

Rebuild the map after rebuilding the list:

```
npm run build:discover-sound   # ~2 minutes for new songs (AcousticBrainz, rate limited), then ~20 s
```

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
