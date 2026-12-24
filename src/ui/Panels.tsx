import { demoMode } from '../services/catalogProvider';
import { ListenerSection } from './ListenerChip';
import { useMemo, useState } from 'react';
import { MOODS, MOOD_BY_ID, MOOD_MATCH } from '../engine/moods';
import { contextSignals, contextSuggestion } from '../services/context';
import {
  dismissToast,
  fitView,
  moodListeningPath,
  next,
  openSearch,
  playQueue,
  prev,
  resetDemoLibrary,
  seek,
  setMood,
  setOverlay,
  setPanel,
  setWorld,
  togglePlay,
  updateSettings,
  useStore,
  focusTrack,
  setNowPlaying,
  setPlaylistsOpen,
  skipBy,
  toast,
  clearNotThis,
  upNextAvoided,
} from '../state/store';
import { makeBackup, readBackup, restoreBackup } from '../services/backup';
import { artworkCss, formatDuration } from './artwork';
import { isYouTubeTrack } from '../services/userTracks';
import { YouTubeBadge } from './YouTubeBadge';
import { CloseIcon, ListIcon, MoodIcon, MoreIcon, NextIcon, PauseIcon, PlayIcon, PrevIcon, SearchIcon, Skip10Icon, SparkIcon } from './icons';

// ── Top bar ───────────────────────────────────────────────────────────────

export function TopBar() {
  const world = useStore((s) => s.world);
  const overlay = useStore((s) => s.overlay);
  const mood = useStore((s) => s.mood);
  const moodOpen = useStore((s) => s.moodOpen);
  const libCount = useStore((s) => s.libraryIds.size);
  const catCount = useStore((s) => s.index?.allIds.length ?? 0);
  const playlistsOpen = useStore((s) => s.playlistsOpen);
  return (
    <header className="topbar">
      <div className="brand" aria-hidden="true">
        Sonic<span>Landscape</span>
      </div>
      <nav className="world-switch" aria-label="Musical world">
        <button className={world === 'library' ? 'on' : ''} aria-pressed={world === 'library'} onClick={() => setWorld('library')}>
          <span className="ws-my">My </span>Library<span className="count">{libCount}</span>
        </button>
        <button className={world === 'discover' ? 'on' : ''} aria-pressed={world === 'discover'} onClick={() => setWorld('discover')}>
          Discover<span className="count">{catCount}</span>
        </button>
      </nav>
      <div className="top-actions">
        <button className="icon-btn" onClick={() => openSearch(true, world === 'library' ? 'library' : 'discover')} aria-label="Search">
          <SearchIcon />
        </button>
        <button className={'icon-btn' + (mood || moodOpen ? ' on' : '')} onClick={() => setPanel(moodOpen ? null : 'mood')} aria-label="My Mood" aria-expanded={moodOpen}>
          <MoodIcon />
        </button>
        <button
          className={'icon-btn' + (playlistsOpen ? ' on' : '')}
          onClick={() => setPlaylistsOpen(!playlistsOpen)}
          aria-expanded={playlistsOpen}
          aria-label="Library"
          title="My Library: songs, playlists, albums, artists, tags, collections"
        >
          <ListIcon />
        </button>
        {world === 'library' && (
          <button
            className={'icon-btn overlay-btn' + (overlay ? ' on' : '')}
            onClick={() => setOverlay(!overlay)}
            aria-pressed={overlay}
            aria-label={overlay ? 'Hide discovery overlay' : 'Show discovery overlay'}
            title="Discovery overlay"
          >
            <SparkIcon />
          </button>
        )}
        <button className="icon-btn" onClick={() => setPanel('settings')} aria-label="Context and settings">
          <MoreIcon />
        </button>
      </div>
    </header>
  );
}

/** Small chips under the top bar showing active lenses, each clearable. */
export function LensChips() {
  const mood = useStore((s) => s.mood);
  const overlay = useStore((s) => s.overlay);
  const world = useStore((s) => s.world);
  const phase = useStore((s) => s.phase);
  const dismissed = useStore((s) => s.settings.dismissedSuggestions);
  const status = useStore((s) => s.status);
  const sugg = contextSuggestion(phase);
  const showSugg = status === 'ready' && !mood && !dismissed.includes(sugg.id);
  return (
    <div className="lens-chips">
      {mood && (
        <span className="lens-chip">
          <span className="swatch" style={{ background: MOOD_BY_ID.get(mood)!.swatch }} />
          Mood: {MOOD_BY_ID.get(mood)!.label}
          <button onClick={() => setMood(null)} aria-label="Clear mood">
            <CloseIcon width={14} height={14} />
          </button>
        </span>
      )}
      {overlay && world === 'library' && (
        <span className="lens-chip discovery">
          ✦ Discovery overlay
          <button onClick={() => setOverlay(false)} aria-label="Turn off discovery overlay">
            <CloseIcon width={14} height={14} />
          </button>
        </span>
      )}
      {showSugg && (
        <span className="lens-chip suggestion">
          <button className="sugg-accept" onClick={() => sugg.mood && setMood(sugg.mood)}>
            {sugg.text}
          </button>
          <button
            onClick={() => updateSettings({ dismissedSuggestions: [...dismissed, sugg.id] })}
            aria-label="Dismiss suggestion"
          >
            <CloseIcon width={14} height={14} />
          </button>
        </span>
      )}
    </div>
  );
}

// ── My Mood ───────────────────────────────────────────────────────────────

export function MoodPanel() {
  const open = useStore((s) => s.moodOpen);
  const mood = useStore((s) => s.mood);
  const moodScores = useStore((s) => s.moodScores);
  const world = useStore((s) => s.world);
  const libraryIds = useStore((s) => s.libraryIds);
  const overlay = useStore((s) => s.overlay);
  const recs = useStore((s) => s.recommendations);
  const index = useStore((s) => s.index);
  const path = useMemo(() => (mood ? moodListeningPath() : []), [mood, moodScores, world, libraryIds]);
  const matches = useMemo(() => {
    const ids = world === 'library' ? [...libraryIds] : index?.allIds ?? [];
    return ids.filter((id) => (moodScores.get(id) ?? 0) >= MOOD_MATCH).length;
  }, [moodScores, world, libraryIds, index]);
  if (!open) return null;
  const moodRecs = mood ? recs.filter((r) => r.reason === 'mood').slice(0, 3) : [];
  return (
    <section className="popover mood-panel" role="dialog" aria-label="My Mood">
      <div className="popover-head">
        <h2>My Mood</h2>
        <button className="icon-btn small" onClick={() => setPanel(null)} aria-label="Close mood picker">
          <CloseIcon width={18} height={18} />
        </button>
      </div>
      <p className="muted small">A lens on your landscape — it highlights matching regions without moving anything.</p>
      <div className="mood-grid">
        {MOODS.map((m) => (
          <button
            key={m.id}
            className={'mood-chip' + (mood === m.id ? ' on' : '')}
            onClick={() => setMood(mood === m.id ? null : m.id)}
            aria-pressed={mood === m.id}
            title={m.hint}
          >
            <span className="swatch" style={{ background: m.swatch }} />
            {m.label}
          </button>
        ))}
      </div>
      {mood && (
        <div className="mood-detail">
          <p>
            <strong>{matches}</strong> {world === 'library' ? 'tracks in your library' : 'tracks in Discover'} fit {MOOD_BY_ID.get(mood)!.label.toLowerCase()}.
          </p>
          {path.length > 1 && (
            <button className="pill-btn primary" onClick={() => { playQueue(path, `Mood path · ${MOOD_BY_ID.get(mood)!.label}`); setPanel(null); }}>
              <PlayIcon width={16} height={16} /> Play suggested path ({path.length})
            </button>
          )}
          {world === 'library' && (
            <div className="mood-recs">
              {overlay ? (
                moodRecs.length > 0 && (
                  <>
                    <h3>Discoveries for this mood</h3>
                    {moodRecs.map((r) => {
                      const v = index!.get(r.id)!;
                      return (
                        <button key={r.id} className="mini-rec" onClick={() => { focusTrack(r.id, 'library'); setPanel(null); }}>
                          <span className="tr-art" style={{ background: artworkCss(v) }} />
                          <span>{v.displayTitle} <span className="muted">· {v.artistName}</span></span>
                        </button>
                      );
                    })}
                  </>
                )
              ) : (
                <button className="text-btn" onClick={() => setOverlay(true)}>
                  ✦ Show recommendations for this mood
                </button>
              )}
            </div>
          )}
          <button className="text-btn" onClick={() => setMood(null)}>
            Clear mood — return to the full landscape
          </button>
        </div>
      )}
    </section>
  );
}

// ── Settings & context ────────────────────────────────────────────────────

export function SettingsPanel({ rendererKind }: { rendererKind: string }) {
  const open = useStore((s) => s.settingsOpen);
  const settings = useStore((s) => s.settings);
  const phase = useStore((s) => s.phase);
  const plays = useStore((s) => s.plays);
  const overlay = useStore((s) => s.overlay);
  if (!open) return null;
  return (
    <section className="sheet settings-sheet" role="dialog" aria-label="Context and settings">
      <div className="sheet-head">
        <h2>Context &amp; settings</h2>
        <button className="icon-btn" onClick={() => setPanel(null)} aria-label="Close settings">
          <CloseIcon />
        </button>
      </div>
      <div className="sheet-body">
        <div className="section">
          <h3>Atmosphere</h3>
          <label className="toggle-row">
            <input type="checkbox" checked={settings.timeAtmosphere} onChange={(e) => updateSettings({ timeAtmosphere: e.target.checked })} />
            <span>Tint the landscape by time of day <span className="muted">(now: {phase})</span></span>
          </label>
          <p className="muted small">Context changes atmosphere and suggestions only — it never rearranges your music.</p>
        </div>
        <div className="section">
          <h3>Colour model</h3>
          <div className="segmented" role="radiogroup" aria-label="Colour model">
            {(['affect+acoustic', 'affect'] as const).map((m) => (
              <button key={m} role="radio" aria-checked={settings.colorModel === m} className={settings.colorModel === m ? 'on' : ''} onClick={() => updateSettings({ colorModel: m })}>
                {m === 'affect' ? 'Emotion only' : 'Emotion + sound'}
              </button>
            ))}
          </div>
          <div className="segmented" role="radiogroup" aria-label="Gradient blending">
            {(['chroma', 'oklab'] as const).map((m) => (
              <button key={m} role="radio" aria-checked={settings.blend === m} className={settings.blend === m ? 'on' : ''} onClick={() => updateSettings({ blend: m })}>
                {m === 'chroma' ? 'Chroma-preserving blend' : 'Standard OKLab blend'}
              </button>
            ))}
          </div>
          <p className="muted small">
            Colour follows the emotion music is likely to be heard as expressing (valence → blue–yellow and lightness, arousal → saturation), then small refinements from
            sound not already explained by emotion. These are research directions, not proven formulas — the comparisons here are for evaluating them.
          </p>
        </div>
        <div className="section">
          <h3>Discovery direction</h3>
          <div className="segmented" role="radiogroup" aria-label="Discovery direction">
            {(['balanced', 'trending', 'new'] as const).map((d) => (
              <button key={d} role="radio" aria-checked={settings.discoveryDirection === d} className={settings.discoveryDirection === d ? 'on' : ''} onClick={() => updateSettings({ discoveryDirection: d })}>
                {d === 'balanced' ? 'Balanced' : d === 'trending' ? 'Trending' : 'New releases'}
              </button>
            ))}
          </div>
          <p className="muted small">Shapes the discovery overlay. You choose it — we don’t infer it from screen time.</p>
          <label className="toggle-row">
            <input type="checkbox" checked={overlay} onChange={(e) => setOverlay(e.target.checked)} />
            <span>Show Discover songs over My Library <span className="muted">(the discovery overlay)</span></span>
          </label>
        </div>
        <div className="section">
          <h3>Context signals</h3>
          <ul className="signals">
            {contextSignals(phase, plays).map((s) => (
              <li key={s.id}>
                <span className={'sig-dot ' + s.status} aria-hidden="true" />
                <span>
                  <strong>{s.label}</strong> <span className={'sig-status ' + s.status}>{s.status.replace('-', ' ')}</span>
                  <br />
                  <span className="muted small">{s.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div className="section">
          <h3>Motion</h3>
          <div className="segmented" role="radiogroup" aria-label="Motion">
            {(['system', 'reduce', 'full'] as const).map((m) => (
              <button key={m} role="radio" aria-checked={settings.reducedMotion === m} className={settings.reducedMotion === m ? 'on' : ''} onClick={() => updateSettings({ reducedMotion: m })}>
                {m === 'system' ? 'System' : m === 'reduce' ? 'Reduced' : 'Full'}
              </button>
            ))}
          </div>
        </div>
        <div className="section">
          <h3>Up Next</h3>
          <div className="segmented" role="radiogroup" aria-label="Up Next">
            {(['artist', 'balanced', 'discover'] as const).map((m) => (
              <button key={m} role="radio" aria-checked={settings.upNextMix === m} className={settings.upNextMix === m ? 'on' : ''} onClick={() => updateSettings({ upNextMix: m })}>
                {m === 'artist' ? 'More of the artist' : m === 'balanced' ? 'Balanced' : 'More discovery'}
              </button>
            ))}
          </div>
          <p className="muted small">After a song you pick, Up Next plays more by the artist, then similar artists, then songs that sound alike, then a few new finds. Recently played songs are skipped, and so is anything you tapped × (Not this) on.</p>
          <SkippedInUpNext />
        </div>
        <BackupSection />
        <div className="section">
          <h3>Technical details</h3>
          <div className="segmented" role="radiogroup" aria-label="Technical details">
            {([false, true] as const).map((on) => (
              <button key={String(on)} role="radio" aria-checked={settings.showDetails === on} className={settings.showDetails === on ? 'on' : ''} onClick={() => updateSettings({ showDetails: on })}>
                {on ? 'Show' : 'Hide'}
              </button>
            ))}
          </div>
          <p className="muted small">Show how each song was identified and measured: sources, lookups and confidence. Hidden, the app shows only the music.</p>
        </div>
        <YouTubeKeySection />
        <AnthropicKeySection />
        <GetSongBpmKeySection />
        <ListenerSection />
        <div className="section">
          <h3>Library</h3>
          <div className="row-btns">
            {demoMode() && <button className="pill-btn" onClick={() => { resetDemoLibrary(false); setPanel(null); }}>Reset demo library</button>}
            <button className="pill-btn" onClick={() => { resetDemoLibrary(true); setPanel(null); }}>Clear library</button>
          </div>
        </div>
        <div className="section">
          <h3>What’s real in this prototype</h3>
          <ul className="honesty">
            {demoMode() ? (
              <li><strong>Demo mode:</strong> the demo catalog (its artists, titles, artwork), its audio analysis, popularity and playback (a timer — no sound) are simulated.</li>
            ) : (
              <li><strong>Discover:</strong> real popular songs (ListenBrainz listening statistics) placed by measured features (AcousticBrainz, which stopped collecting in 2022, so newer songs aren’t in Discover yet). Each plays from YouTube once it’s found there.</li>
            )}
            <li><strong>Real:</strong> songs you add from YouTube (played by YouTube’s own player), their measured features from AcousticBrainz or from your PC (Sonic Listener), the fingerprint → colour/position engine, search, library persistence (on this device), mood scoring, recommendations, the gradient renderer ({rendererKind}).</li>
            <li><strong>Estimated:</strong> the emotion behind each colour — even for real songs it’s inferred from measurements, with low confidence for valence.</li>
            <li><strong>Not connected:</strong> Musi (it has no way to export), Apple Music, Spotify, weather, screen time.</li>
          </ul>
        </div>
      </div>
    </section>
  );
}

type KeyField = 'youtubeApiKey' | 'anthropicApiKey' | 'getSongBpmKey';

function KeySection({ field, title, intro, placeholder, saved, help }: { field: KeyField; title: string; intro: string; placeholder: string; saved: string; help: import('react').ReactNode }) {
  const key = useStore((s) => s.settings[field]);
  const [draft, setDraft] = useState(key);
  const [shown, setShown] = useState(false);
  return (
    <div className="section">
      <h3>{title}</h3>
      <p className="muted small">{intro}</p>
      <form
        className="key-row"
        onSubmit={(e) => {
          e.preventDefault();
          updateSettings({ [field]: draft.trim() } as Partial<Record<KeyField, string>>);
          toast(draft.trim() ? `${saved} saved on this device` : `${saved} removed`);
        }}
      >
        <input
          type={shown ? 'text' : 'password'}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
          autoComplete="off"
          spellCheck={false}
        />
        <button type="button" className="pill-btn" onClick={() => setShown(!shown)}>{shown ? 'Hide' : 'Show'}</button>
        <button type="submit" className="pill-btn primary" disabled={draft.trim() === key}>Save</button>
      </form>
      <details className="small muted">
        <summary>How to get a key</summary>
        {help}
      </details>
    </div>
  );
}

function YouTubeKeySection() {
  return (
    <KeySection
      field="youtubeApiKey"
      title="YouTube"
      intro="Playing YouTube songs, searching YouTube and importing playlists need a free YouTube Data API key of your own. It stays in this browser only and is sent only to Google."
      placeholder="YouTube Data API key"
      saved="YouTube key"
      help={
        <ol>
          <li>Open console.cloud.google.com, create a project, and enable “YouTube Data API v3”.</li>
          <li>Under Credentials, create an API key.</li>
          <li>Restrict it: Application restrictions → Websites, add this site’s address; API restrictions → YouTube Data API v3.</li>
          <li>Paste it here. The free quota allows about 100 searches a day; pasting links costs almost nothing.</li>
        </ol>
      }
    />
  );
}

function AnthropicKeySection() {
  return (
    <KeySection
      field="anthropicApiKey"
      title="Song descriptions (Claude)"
      intro="Now Playing describes each song from Wikipedia, free. When Wikipedia has nothing on a song, Claude can search the web and write a short description instead, if you add an Anthropic API key of your own. Each new song costs a few cents at most, billed to your Anthropic account; answers are kept on this device so a song is never looked up twice. The key stays in this browser and is sent only to Anthropic."
      placeholder="Anthropic API key"
      saved="Anthropic key"
      help={
        <ol>
          <li>Sign in at platform.claude.com (a Claude Console account, separate from the Claude app) and add a little credit under Billing.</li>
          <li>Open API keys and create a key. Setting a monthly spend limit for it is a good idea.</li>
          <li>Paste it here.</li>
        </ol>
      }
    />
  );
}

function GetSongBpmKeySection() {
  return (
    <KeySection
      field="getSongBpmKey"
      title="Tempo & key lookups (GetSongBPM)"
      intro="Songs are given tempo and key from several public sources, and a value is only kept when sources agree. Adding a free GetSongBPM key adds their large database as one more source. The key stays in this browser and is sent only to GetSongBPM."
      placeholder="GetSongBPM API key"
      saved="GetSongBPM key"
      help={
        <ol>
          <li>Open getsongbpm.com/api and register (free).</li>
          <li>Copy your API key and paste it here. Tempo data from them is credited in each song’s details.</li>
        </ol>
      }
    />
  );
}

// ── Mini-player ───────────────────────────────────────────────────────────

export function MiniPlayer() {
  const p = useStore((s) => s.player);
  const v = useStore((s) => (s.player.trackId ? s.index?.get(s.player.trackId) : undefined));
  const npOpen = useStore((s) => s.nowPlayingOpen);
  if (!v) {
    return (
      <footer className="mini-player empty" aria-label="Player">
        <span className="mp-hint">Tap a song in the landscape to listen</span>
      </footer>
    );
  }
  const yt = isYouTubeTrack(v.track);
  const dur = Math.max(1, v.track.durationSec || 0);
  const frac = Math.min(1, p.position / dur);
  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
  return (
    <footer
      className={'mini-player' + (npOpen ? ' hidden-behind' : '')}
      aria-label="Player"
      onClick={() => setNowPlaying(true)}
    >
      <div
        className="mp-progress"
        role="slider"
        aria-label="Playback position"
        aria-valuemin={0}
        aria-valuemax={Math.round(dur)}
        aria-valuenow={Math.round(p.position)}
        aria-valuetext={`${formatDuration(p.position)} of ${formatDuration(dur)}`}
        tabIndex={0}
        onClick={(e) => {
          e.stopPropagation();
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          seek((e.clientX - r.left) / r.width);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') seek(frac + 10 / dur);
          if (e.key === 'ArrowLeft') seek(frac - 10 / dur);
        }}
      >
        <span style={{ width: `${frac * 100}%` }} />
      </div>
      <button className="mp-track" onClick={(e) => { e.stopPropagation(); setNowPlaying(true); }} aria-label={`Open Now Playing: ${v.displayTitle} by ${v.artistName}`} aria-haspopup="dialog">
        <span className={'mp-art' + (p.playing ? ' playing' : '')} style={{ background: artworkCss(v) }} />
        <span className="mp-text">
          <span className="mp-title">{v.displayTitle}</span>
          <span className="mp-sub">
            {v.artistName}
            {yt && !p.notice ? (
              <YouTubeBadge />
            ) : (
              <span className="sim-badge" title={yt ? undefined : 'No audio is playing — playback is simulated in this prototype'}>
                {p.notice ? p.notice : 'Simulated preview · no audio'}
              </span>
            )}
          </span>
        </span>
      </button>
      <span className="mp-time" aria-hidden="true">
        {formatDuration(p.position)} / {formatDuration(dur)}
      </span>
      <div className="mp-controls" onClick={stop}>
        <button className="icon-btn" onClick={prev} aria-label="Previous">
          <PrevIcon />
        </button>
        <button className="icon-btn mp-skip" onClick={() => skipBy(-10)} aria-label="Back 10 seconds" title="Back 10 s (J)">
          <Skip10Icon dir={-1} />
        </button>
        <button className="icon-btn play" onClick={togglePlay} aria-label={p.playing ? 'Pause' : 'Play'} disabled={!!p.notice}>
          {p.playing ? <PauseIcon /> : <PlayIcon />}
        </button>
        <button className="icon-btn mp-skip" onClick={() => skipBy(10)} aria-label="Forward 10 seconds" title="Forward 10 s (L)">
          <Skip10Icon dir={1} />
        </button>
        <button className="icon-btn" onClick={next} aria-label="Next">
          <NextIcon />
        </button>
      </div>
      {p.queueLabel && (
        <span className="mp-queue">
          {p.queueLabel} · {p.index + 1}/{p.queue.length}
          {p.shuffle ? ' · shuffle' : ''}
          {p.repeat !== 'off' ? ` · repeat ${p.repeat}` : ''}
        </span>
      )}
    </footer>
  );
}

export function Toast() {
  const t = useStore((s) => s.toast);
  return (
    <div className="toast-region" aria-live="polite">
      {t && (
        <div className="toast" key={t.id}>
          <span>{t.text}</span>
          {t.action && (
            <button
              className="text-btn"
              onClick={() => {
                t.action!.run();
                dismissToast();
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function ZoomControls({ onZoom }: { onZoom: (f: number) => void }) {
  return (
    <div className="zoom-controls" aria-label="Zoom">
      <button className="icon-btn" onClick={() => onZoom(1.6)} aria-label="Zoom in">+</button>
      <button className="icon-btn" onClick={() => onZoom(1 / 1.6)} aria-label="Zoom out">−</button>
      <button className="icon-btn" onClick={fitView} aria-label="Show everything" title="Show everything">⤢</button>
    </div>
  );
}

export function EmptyLibrary() {
  const world = useStore((s) => s.world);
  const empty = useStore((s) => s.status === 'ready' && s.libraryIds.size === 0);
  if (world !== 'library' || !empty) return null;
  return (
    <div className="empty-state" role="status">
      <h2>Your landscape is waiting</h2>
      <p>Every song you add becomes part of your own gradient. Search for music or wander through Discover.</p>
      <div className="row-btns">
        <button className="pill-btn primary" onClick={() => openSearch(true, 'discover')}>
          <SearchIcon width={16} height={16} /> Search music
        </button>
        <button className="pill-btn" onClick={() => setWorld('discover')}>Explore Discover</button>
      </div>
    </div>
  );
}

export function Hint() {
  const status = useStore((s) => s.status);
  if (status !== 'ready') return null;
  return (
    <p className="gesture-hint" aria-hidden="true">
      <span className="desk">Scroll to zoom · drag to explore · click a song · hold to inspect</span>
      <span className="touch">Pinch to zoom · drag to explore · tap a song · hold to inspect</span>
    </p>
  );
}

/** How many songs and artists Up Next leaves out, with a way to bring them back. */
function SkippedInUpNext() {
  const [, bump] = useState(0);
  const a = upNextAvoided();
  const n = a.tracks.length + a.artists.length;
  if (!n) return null;
  return (
    <p className="muted small">
      Skipping {a.tracks.length ? `${a.tracks.length} song${a.tracks.length === 1 ? '' : 's'}` : ''}
      {a.tracks.length && a.artists.length ? ' and ' : ''}
      {a.artists.length ? a.artists.join(', ') : ''}.{' '}
      <button
        className="link-btn"
        onClick={() => {
          clearNotThis();
          bump((x) => x + 1);
        }}
      >
        Allow them again
      </button>
    </p>
  );
}

/** Save everything you made to a file, or bring it back (on this or another device). Keys are never in the file. */
function BackupSection() {
  const [pending, setPending] = useState<{ text: string; summary: string } | null>(null);
  const [msg, setMsg] = useState('');
  const download = () => {
    const file = makeBackup(localStorage);
    const blob = new Blob([JSON.stringify(file, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `sonic-landscape-backup-${file.createdAt.slice(0, 10)}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  return (
    <div className="section">
      <h3>Backup</h3>
      <p className="muted small">One file with your library, playlists, likes, tags, collections, history and settings. Your API keys are never put in it.</p>
      <div className="row-btns">
        <button className="pill-btn" onClick={download}>
          Save a backup
        </button>
        <label className="pill-btn file-btn">
          Restore from a backup…
          <input
            type="file"
            accept="application/json,.json"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              const text = await f.text();
              const r = readBackup(text);
              if (!r.ok) {
                setMsg(r.reason);
                setPending(null);
              } else {
                setMsg('');
                setPending({ text, summary: r.summary });
              }
            }}
          />
        </label>
      </div>
      {msg && <p className="muted small" role="alert">{msg}</p>}
      {pending && (
        <div className="dupe-confirm inline" role="alertdialog" aria-label="Restore backup">
          <p>Replace what’s on this device with the backup ({pending.summary})? Your keys stay as they are.</p>
          <div className="row-btns">
            <button className="pill-btn" onClick={() => setPending(null)}>Cancel</button>
            <button
              className="pill-btn primary"
              onClick={() => {
                const r = readBackup(pending.text);
                if (r.ok) {
                  restoreBackup(r.file, localStorage);
                  window.location.reload();
                }
              }}
            >
              Restore
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
