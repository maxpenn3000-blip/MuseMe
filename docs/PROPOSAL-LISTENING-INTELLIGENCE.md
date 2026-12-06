# Sonic Landscape — Listening Intelligence: audit & architecture proposal

Status: **proposal, nothing in it is built yet.** Written 2026-12-06 against
branch `claude/sonic-landscape-phase-1-v82okk`.

Labels used throughout:
**[confirmed]** checked in this repo or in an official source ·
**[assumption]** believed true, not checked ·
**[experiment]** must be tried on real hardware before we rely on it.

---

## Status (December 2026)

Decisions: personal and non-commercial; **Essentia** (so the project is AGPL-3.0); sync later; loopback analysis of
YouTube in the browser is OK; you test the `.exe` on Windows.

Built so far:
- **Floating listening window + Zen** (Phase D, first part) — done.
- **Windows Sonic Listener** (Phase B) — done as a test build. It's Electron, not C#: it reuses the same TypeScript
  analysis core (`src/analysis/`) as the web app, and Electron provides WASAPI loopback. It's built and
  self-tested on a Windows runner by `.github/workflows/listener.yml`. Real loopback on your PC is not yet tested.
- **App ↔ listener**: pairing link, status chip, Settings section, and live measured visuals. Tested end to end
  on Linux with a test signal.
- Next: Phase C (profile v2, identification, unidentified sessions), after your Windows test.

## 1. Audit — current project status

### What exists and works
| Area | State | Where |
| --- | --- | --- |
| Web app (Vite + React + TypeScript), hosted on GitHub Pages | Works; deploys from `main` | `.github/workflows/pages.yml` |
| Landscape renderer: WebGL2 Gaussian fields in OKLab, simplex warp, dithering, Canvas2D fallback | Works | `render/GradientRenderer.ts`, `render/Landscape.ts` |
| Colour engine: emotion-first (valence/arousal) → OKLCH, residualised acoustic refinements, gamut mapping, confidence → chroma | Works, unit-tested | `engine/features.ts`, `engine/colorModel.ts`, `engine/color.ts` |
| Playback expression: 2 s / 0.25 s followers, bounded | Works, but driven by a **generated** timeline, not audio | `engine/expression.ts` |
| Immersive view (full-screen landscape around the playing song) | Works | `ui/Immersive.tsx` |
| Library, playlists, likes | Works; **`localStorage` on one device only** | `services/libraryRepo.ts`, `state/store.ts` |
| YouTube: link parsing, oEmbed, Data API (search, playlists, durations, Made-for-Kids) | Works (tested on your iPhone) | `services/youtube.ts` |
| One visible YouTube IFrame player moving between slots (Now Playing → immersive corner → dock), ≥200×200, pauses when hidden | Works | `ui/YouTubeHost.tsx` |
| MusicBrainz → AcousticBrainz lookup, median of versions, confidences, provenance | Works; partial coverage (data frozen 2022) | `services/acousticbrainz.ts` |
| Unanalysed songs: grey, own region, reason shown; fix title / retry / remove | Works | `engine/neighborhoods.ts`, `ui/InspectSheet.tsx` |
| Tests: 80 unit, 111 browser checks | Pass | `src/**/*.test.ts`, `scripts/e2e.mjs` |

### Unmerged work [confirmed]
Two commits on the branch are **not on `main` / your site yet**: the single
search bar (paste links or search YouTube in one place) and the "Song - Artist"
title fix.

### What does not exist [confirmed]
- No Windows/desktop component, no native iOS app, no service worker, no background processing of any kind.
- No measurement of real audio anywhere. Every "live" visual today follows a generated timeline.
- No cross-device storage. Nothing leaves the browser except API lookups.
- No artwork for YouTube songs (generated art only), no artwork palettes.
- No audio fingerprinting.
- The repository has **no licence file**, which matters for Essentia (§5).

### What is incomplete / needs to change
1. **Analysis schema is per-track, not per-feature.** `AudioAnalysis` has one `source` and one `provenance`. Your brief needs provenance and confidence *per feature* (measured BPM next to tag-derived mood next to artwork-derived palette).
2. **"Grey" is all-or-nothing.** `source: 'none'` zeroes chroma. With per-feature data, a song with a palette but no measurements should still have a colour.
3. **Track identity is a YouTube video id** (`yt:<id>`). It needs a recording identity (MusicBrainz id, ISRC, fingerprint) with the YouTube video as one *source* of it, so a Windows listen and an iPhone play land on the same profile.
4. **The player is slot-based.** It can't yet float, be dragged or be centred.

---

## 2. Proposed architecture

```
 ┌──────────────── Windows PC (user session) ─────────────────┐
 │                                                            │
 │  Sonic Listener (tray app, starts at login)                │
 │   WASAPI loopback ─► ring buffer ─► activity gate          │
 │        (default output, 48 kHz float)     │ silence → idle │
 │                                           ▼                │
 │                              music/speech classifier       │
 │                                           │ music          │
 │                                           ▼                │
 │        short-window features (≈23 ms frames, 1 s hops)     │
 │        RMS/loudness · band energies · centroid · flux ·    │
 │        onsets · tempo · chroma → key · HPSS ratio          │
 │              │ live stream               │ ~20 s window    │
 │              ▼                           ▼                 │
 │      local WebSocket            Chromaprint fingerprint    │
 │      (live visuals)                      │                 │
 │              │                           ▼                 │
 │              │                 AcoustID → MusicBrainz id   │
 │              │                           │                 │
 │              │         ┌─────────────────┴───────────┐     │
 │              │         ▼                             ▼     │
 │              │   identified: profile store   unknown: session store
 │              │   (SQLite, merge rules)       (kept, user can link later)
 │              ▼         │                                   │
 │   127.0.0.1 HTTP + WS API (token-authenticated)            │
 └──────────────┬─────────┴───────────────────────────────────┘
                │ same PC: browser ↔ localhost
                ▼                                   ┌───────────────┐
        Sonic Landscape web app  ◄──── profile sync (§6) ────► │ iPhone (web)  │
        (PC browser)                                │ floating YouTube window │
                                                    │ + landscape     │
                                                    └───────────────┘
```

Principles: the listener is infrastructure (no UI beyond a tray icon and an
in-app status chip); one shared **profile** per recording; the web app stays
the one interface on both platforms.

---

## 3. Windows background listener — recommendation

**A per-user background process (tray app) started at sign-in, not a Windows service.**

- Microsoft documents that system loopback can be captured from a session-0 service **[confirmed]**, so a service is *possible*. But it gains nothing here and costs a lot: it can't show a tray icon, has no per-user data location, needs an elevated installer, and per-app capture from session 0 is reported to fail **[confirmed: reported, unresolved]**.
- A user-session process sees exactly the audio the listener hears, gets device-change notifications directly, can be paused from the tray, and is installed per user without admin rights **[assumption: standard practice]**.
- It stays running when the Sonic Landscape window or tab closes. It stops when the user signs out, which is the honest lifecycle for "music I'm listening to".

**Language/runtime: C# on .NET 8 with NAudio** (MIT licence;
`WasapiLoopbackCapture`, device enumeration, MMDevice notifications)
**[assumption: NAudio still maintained, to verify]**. The DSP is our own code
(FFT, filters, onset, chroma) so licensing stays simple. Alternatives: Rust
(`wasapi`/`cpal` crates) gives a smaller binary at more effort. Python is ruled
out because Essentia's Python bindings don't support Windows **[confirmed]**.

**Local interface:** HTTP + WebSocket on `127.0.0.1` on a fixed port, with a
random per-install token. Pairing works by the tray menu opening the web app
with the token in the URL fragment. Browsers allow an HTTPS page to call
`http://localhost` (it counts as a secure origin) **[assumption]**. Chrome's newer
local-network-access permission prompt may appear **[experiment]**.

---

## 4. Audio capture — approach & limitations

- **Default render endpoint loopback**: captures the mix of everything playing (browser YouTube, desktop apps). Shared-mode format is usually 48 kHz float stereo; downmix to mono, resample to 22.05 kHz for analysis **[assumption]**.
- **Per-application loopback** (`AUDCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK`, Windows 10 2004+/11) could isolate the browser from a game or a call **[confirmed: API exists]**. One public report says it failed where device loopback worked **[experiment]**. It's a later option, not the default.
- **What it can't hear**: exclusive-mode apps (some DAWs and audiophile players bypass the mix), apps that output to a different device, and headsets on Bluetooth hands-free profile **[assumption]**. Some ARM64 machines report empty packets **[confirmed: reported]**.
- **Mixed audio**: a notification sound or video call over the music pollutes the window. The classifier and the "stable segment" logic (§5) have to tolerate it.
- **Lifecycle**: re-open the stream on default-device change and on resume from sleep. Idle on silence, using roughly zero CPU while waiting for packets. Target well under 2% of one core while analysing **[experiment]**.
- **Privacy**: audio exists only in a ring buffer of about 30 s in memory. Nothing is recorded to disk or uploaded. Only the fingerprint (a compact hash) goes to AcoustID, and only when identification is enabled.

**YouTube policy note — your call.** Analysing what your own speakers output is
*outside* the YouTube API, and nothing is extracted, stored or redistributed.
YouTube's terms are still broad about "accessing content" other than through
its player, and I can't rule out that they apply. I'd flag this as a judgement
call rather than call it clearly fine. It applies equally to Spotify or anything
else playing on the PC.

---

## 5. Analysis libraries — recommendation & licensing

| Option | Fit | Licence | Verdict |
| --- | --- | --- | --- |
| **Own DSP in the C# agent** (FFT, band energies, centroid, flux, onsets, autocorrelation tempo, chroma + key profiles, median-filter HPSS) | Covers everything in §5 of your brief at modest accuracy | ours | **Recommended for Phase B/C** |
| **Meyda** (JS) | Real-time spectral features in the browser (centroid, flatness, loudness, chroma, MFCC) | MIT | **Recommended for the optional iPhone microphone mode** (in the web app) |
| **Essentia / Essentia.js** | Best accuracy (key, BPM, HPCP, rhythm), research-grade | **AGPL-3.0** (commercial licence on request); its **pre-trained models are CC BY-NC-ND** (non-commercial) **[confirmed]** | Only if Sonic Landscape is released as AGPL open source or a licence is bought. Decision needed (Q1). |
| **YAMNet** (music vs speech vs other, 521 AudioSet classes) via ONNX Runtime | The music detector | Apache-2.0 model **[assumption: to verify]**, ONNX Runtime MIT | Recommended for Phase C; Phase B uses cheap heuristics first |
| **Chromaprint + AcoustID** (fingerprint → MusicBrainz recording id) | Identification | Chromaprint LGPL **[assumption: verify in repo]**; AcoustID **free for non-commercial use, commercial via AcoustID OÜ** **[confirmed]**, about 3 requests/s | Recommended (non-commercial for now) |
| **MusicBrainz** | Identity, ISRC, versions (live/remix/cover relationships) | data CC0 / CC BY-NC-SA parts; about 1 request/s | Already used; keep for identity only |
| **AcousticBrainz** | Historical analyses, frozen 2022 | CC0; downloadable dumps exist | Keep as the "historical" source |
| **Last.fm tags** | Listener mood tags | **commercial use needs an agreement** with Last.fm **[confirmed]**; caching rules to check | OK for personal/non-commercial; stored as "listener tags" |
| **Cover Art Archive** | Official artwork by MusicBrainz release | images © rights holders; free API **[assumption: CORS allows canvas reads → experiment]** | Recommended for base-environment palettes |

Expected accuracy (to measure, not to promise): tempo within ±4% or at double/half
tempo on most popular music; key detection right roughly 60–75% of the time on pop
with simple key-profile methods **[assumption, from MIR literature, to measure on
your music]**.

**Stable vs momentary:** track-level values are medians over the stable middle
of the song, dropping the first and last ~10 s and outlier windows. Momentary
values (energy, brightness, bass, highs at ~10 Hz) feed live visuals and an
optional compressed 2 Hz timeline stored with the profile.

---

## 6. Shared analysis profile — proposal

Evolves the existing `AudioAnalysis` rather than replacing it.

```ts
type Provenance =
  | 'measured'      // our own analysis of audio the user played (Windows listener, mic)
  | 'historical'    // AcousticBrainz
  | 'metadata'      // MusicBrainz / YouTube facts (duration, ISRC, release year)
  | 'artwork'       // palette extracted from official artwork
  | 'listener-tags' // Last.fm
  | 'estimated';    // inferred from other features (e.g. valence from tags+mode)

interface Feature<T> { value: T; confidence: number; provenance: Provenance;
                       method: string; measuredAt: number; samples?: number }

interface RecordingIdentity {
  profileId: string;                 // ours, stable
  mbid?: string; isrc?: string; acoustid?: string;
  title: string; artist: string; durationSec?: number;
  version: 'original'|'remix'|'live'|'edit'|'cover'|'unknown';
  sources: { provider: 'youtube'; id: string }[];   // more providers later, only with approval
}

interface AnalysisProfile {
  schema: 2; identity: RecordingIdentity;
  bpm?: Feature<number>; key?: Feature<{ tonic: number; mode: 'major'|'minor' }>;
  brightness?: Feature<number>; bands?: Feature<{ low: number; mid: number; high: number }>;
  loudness?: Feature<number>; dynamics?: Feature<number>; percussive?: Feature<number>;
  arousal?: Feature<number>; valence?: Feature<number>;
  palette?: Feature<{ L: number; C: number; h: number; weight: number }[]>;
  tags?: Feature<{ name: string; weight: number }[]>;
  timeline?: { hz: 2; energy: number[]; brightness: number[]; low: number[]; high: number[] }; // measured only
  updatedAt: number; analysisVersion: string;
}
```

**Merge rules:** a value is replaced only by one with higher provenance rank
(measured > historical > metadata/artwork > listener-tags > estimated) or by the
same rank with higher confidence or more samples. Nothing is ever invented to
fill a gap.

**Duplicates:** match on `mbid` (then `isrc`, then `acoustid`). Title + artist
alone never merges recordings. Version type and duration (±3 s) must agree.

**Unidentified listens** go to `ListeningSession` (fingerprint, features, time,
candidate matches). The user can link one to a library song later. Nothing is
promoted to the library automatically.

**Colour engine with partial profiles:** valence/arousal from the best available
source. If neither is available, the base colour comes from the artwork palette,
labelled as such. Grey appears only when there is truly nothing.

**Sync between PC and iPhone — unresolved (Q3).** The web app on the PC can read
the listener directly over localhost. The iPhone can't reach the PC's localhost,
and an HTTPS site can't call a plain-HTTP LAN address **[assumption: mixed-content
rules]**. Options:
1. **Free cloud store** (e.g. Cloudflare Workers KV / D1 or Supabase free tier) holding profiles keyed by an account. Adds an account and a small backend; free tiers have limits.
2. **Export / import** (file or QR). No server, manual.
3. **Profiles only, no listening history**, synced through your GitHub repo or a private gist via a token. Hacky.

Recommendation: start with option 2 so nothing is blocked, and decide on option 1 once the listener proves useful.

---

## 7. iPhone listening experience — plan

Still the web app in Safari / home-screen. A native iOS app would need a Mac,
Xcode and the $99/year Apple developer account, and YouTube's rules are the
same inside it.

**Floating listening window** (`ui/ListeningView.tsx` + changes to `YouTubeHost`):
- The landscape fills the screen. The player defaults to centre-upper, 16:9, as large as the screen allows (≈ 358×201 on a 390-pt iPhone). It is never below 200×200 CSS px: a 16:9 window needs ≥ 356 px width to keep 200 px height, which fits every current iPhone in portrait.
  - **Limitation:** a landscape-orientation phone is fine.
  - **Limitation:** on very narrow screens (e.g. 320-pt SE 1st gen) the window becomes 200×200 with letterboxing. That is compliant.
- Soft layered shadow plus a faint glow sampled from the scene colour, so the window sits *in* the landscape.
- **Dragging** uses a grip bar on the frame *outside* the video. Touches on the video itself belong to YouTube's player; we can't intercept them, and we must not overlay it. On release, a spring with magnetic pull toward centre and soft snap points (centre, upper third). The window always stays fully on screen. Position persists across Now Playing ↔ Zen.
- **Zen mode:** hides top bar, lenses and controls; the landscape takes over; the window and YouTube's own controls stay. Tap to bring controls back. Same mechanism as today's immersive view, whose fade-out never touches the player.

**What drives the iPhone landscape (honestly):**
- Base environment: profile colour + artwork palette (Cover Art Archive via MusicBrainz release). YouTube thumbnails are kept out of palette extraction until the policy question about deriving data from them is checked.
- **Live atmosphere:** iOS can't hear YouTube's audio, and we won't try. Sources in order:
  1. **Measured timeline** from a Windows listen of the same recording, synced to the YouTube player's `currentTime`. Uploads differ in intros, so alignment uses duration and the first strong onset **[experiment]**.
  2. **Microphone mode** (opt-in, with a permission prompt): Meyda on the mic signal. Safari switches the audio session when the mic opens and may lower playback or apply echo cancellation to the very music we want to hear **[experiment, real risk]**.
  3. Otherwise a calm, slow expression derived from track-level features, labelled "estimated" (today's behaviour).
- YouTube's playback state (playing / paused / position) is a permitted signal and is used for transitions.

---

## 8. YouTube compliance considerations

Unchanged rules, already enforced in code: player visible, ≥200×200, nothing on
top (our grip and shadow sit outside the frame), YouTube's controls and branding
untouched, no ad interference, pause when hidden or backgrounded, Made-for-Kids
lookup, privacy-enhanced host, 30-day metadata refresh, no audio extraction.

New points:
- **Dragging** must never move the window partly off screen. That would count as "not displayed".
- **Zen mode** must not fade the player. Only our own interface fades.
- **Loopback analysis on Windows:** see §4.
- **Thumbnails:** see §7.

---

## 9. Phases & complexity

| Phase | Scope | Size | Can be tested here? |
| --- | --- | --- | --- |
| **0** | Merge the pending search-bar work (needs a PR you merge) | XS | already tested |
| **A** | This document; decisions Q1–Q5 | — | — |
| **B** | Windows capture spike: tray app, loopback, activity gate, heuristic music detection, basic features, live diagnostic window and a localhost `/status` endpoint; CPU/latency/device-change tests | M (≈1–2 weeks of work) | **No.** Needs your Windows PC. I can build the `.exe` here if the .NET SDK installs; you run it, or attach your PC to a session so I can run it there |
| **C** | Profile schema v2 in the app + migration; per-feature provenance; colour engine for partial profiles; fingerprint + AcoustID; merge/duplicate rules; unidentified sessions; status chip | L | Schema and colour engine here; identification needs the PC |
| **D** | iPhone floating window, drag/magnet, Zen, artwork palettes, timeline sync, optional mic | M–L | Layout and drag in the browser here; feel and playback on your iPhone |
| **E** | Sync choice (Q3), end-to-end checks, coverage report on your real music | M | Partly |

---

## 10. Files likely to change

- App: `data/types.ts` (profile v2), `engine/features.ts`, `engine/colorModel.ts` (partial profiles, palette), `engine/expression.ts` (measured timeline input), `services/acousticbrainz.ts` (emit per-feature values), `services/userTracks.ts` (identity vs source), `state/store.ts` (profiles, listener connection, status), `ui/YouTubeHost.tsx` (floating mode), new `ui/ListeningView.tsx`, `ui/ListenerStatus.tsx`, `services/listenerClient.ts`, `services/artwork.ts`, `services/lastfm.ts`; `render/Landscape.ts` (scene palette, live inputs).
- New: `agent/` (C# solution: `Capture/`, `Dsp/`, `Detect/`, `Identify/`, `Store/`, `Api/`, `Tray/`) with its own tests and CI job (Windows runner).

---

## 11. Risks & unresolved questions

**Risks**
1. Loopback analysis of YouTube audio may be argued to conflict with YouTube's terms (§4). Low technical risk, real policy uncertainty.
2. Identification coverage: AcoustID is strong for released music and weak for mixtapes, live bootlegs and YouTube-only uploads. Expect many "unidentified" sessions.
3. iPhone live visuals without a PC listen or the mic are estimated. Mic mode may disturb playback.
4. Accuracy of our own key/BPM estimates is moderate. Shown with confidence, never as fact.
5. Sync adds a backend and an account (if option 1).
6. Licensing: Essentia (AGPL, NC models), AcoustID and Last.fm are non-commercial by default. If Sonic Landscape becomes commercial, all three need agreements or replacements.
7. Windows testing depends on your machine. I can't run Windows here.

**Questions for you**
- **Q1** Licence: keep the project private/personal, or open-source it? This decides whether Essentia is usable. My recommendation: avoid Essentia for now and use our own DSP.
- **Q2** Is this personal / non-commercial for the foreseeable future? This affects AcoustID and Last.fm.
- **Q3** Sync: start with export/import, or set up a free cloud store now?
- **Q4** Is analysing YouTube playback through loopback on your PC acceptable to you given §4, or should the listener skip browser audio while a YouTube tab is playing?
- **Q5** Can you run a test `.exe` on your Windows PC, or attach the PC to a Claude session so I can run tests there?

---

## 12. Smallest useful first implementation

Two small, independent steps; the first can start today:

1. **Floating listening window + Zen mode (Phase D, first part)** in the existing web app. It builds on what already works on your iPhone, is fully compliant, and needs no new services. Done when you can drag the window, it settles to centre, playback never stops while moving, and Zen hides everything but the landscape and the player.
2. **Windows capture spike (Phase B)**: a single tray `.exe` that shows live loudness, brightness, bass/mid/high, music-likelihood, tempo and CPU use, and a `/status` endpoint the web app can show as a status chip. No identification, no storage. It answers the riskiest unknowns (capture reliability, CPU, device changes) before we design anything around them.

Then Phase C (profile v2 + identification), then the rest of D, then E.

---

### Sources
- Microsoft: [Loopback recording](https://learn.microsoft.com/en-us/windows/win32/coreaudio/loopback-recording) · [ActivateAudioInterfaceAsync](https://learn.microsoft.com/en-us/windows/desktop/api/mmdeviceapi/nf-mmdeviceapi-activateaudiointerfaceasync) · [Application loopback sample](https://learn.microsoft.com/en-us/samples/microsoft/windows-classic-samples/applicationloopbackaudio-sample/) · [Process-loopback issue report](https://github.com/microsoft/Windows-classic-samples/issues/414) · [ARM64 loopback report](https://learn.microsoft.com/en-us/answers/questions/5694431/coreaudio-wasapi-loopback-on-windows-11-arm-iaudio)
- Essentia: [Licensing](https://essentia.upf.edu/licensing_information.html) · [Installing (Python bindings not on Windows)](https://essentia.upf.edu/installing.html) · [Essentia.js](https://github.com/MTG/essentia.js) · Meyda: [repo](https://github.com/meyda/meyda)
- AcoustID: [acoustid.org](https://acoustid.org) · [pyacoustid (rate limit)](https://pypi.org/project/pyacoustid)
- Last.fm: [API Terms of Service](https://www.last.fm/api/tos)
- YouTube policies: see [YOUTUBE.md](YOUTUBE.md)
