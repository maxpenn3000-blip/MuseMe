import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { cachedSongInfo, songInfo, type SongInfo } from '../services/songInfo';
import type { TrackId } from '../data/types';
import { linearToCss, mixRgb, type RGB } from '../engine/color';
import { upNext } from '../engine/queue';
import { RELATION_LABEL } from '../engine/relationships';
import { PROFILE_SOURCE_LABEL } from '../services/profiles';
import {
  addChapterSongs,
  artistProfileOf,
  notThis,
  openSearch,
  setSearch,
  songProfileOf,
  cyclePlayerRepeat,
  ensureChapters,
  focusTrack,
  getState,
  inspect,
  loadTrack,
  next,
  playQueue,
  playQueueIndex,
  prev,
  requestAddToPlaylist,
  seek,
  setImmersive,
  setNowPlaying,
  skipBy,
  toast,
  toggleLike,
  togglePlay,
  toggleShuffle,
  useStore,
} from '../state/store';
import { artworkCss, formatDuration } from './artwork';
import { isYouTubeTrack, trackIdForChapter } from '../services/userTracks';
import {
  ChevronDownIcon,
  HeartIcon,
  InfoIcon,
  NextIcon,
  PauseIcon,
  PlayIcon,
  PlaylistAddIcon,
  PrevIcon,
  RepeatIcon,
  ShareIcon,
  ImmerseIcon,
  ShuffleIcon,
  Skip10Icon,
  TargetIcon,
} from './icons';

async function shareTrack(title: string, artist: string, url?: string) {
  const text = url ? `${title} — ${artist} ${url}` : `${title} — ${artist} (from the simulated catalog in Sonic Landscape; no streaming link exists yet)`;
  try {
    if (navigator.share) {
      await navigator.share({ title: `${title} — ${artist}`, text });
      return;
    }
  } catch (e) {
    if ((e as DOMException)?.name === 'AbortError') return;
  }
  try {
    await navigator.clipboard.writeText(text);
    toast('Song details copied — there is no real streaming link to share yet');
  } catch {
    toast(`Sharing isn’t available here. ${title} — ${artist}`);
  }
}

function MiniList({ ids, onPick, note, onDismiss }: { ids: TrackId[]; onPick: (id: TrackId, i: number) => void; note?: (id: TrackId) => string; onDismiss?: (id: TrackId) => void }) {
  const index = useStore((s) => s.index);
  if (!index || !ids.length) return null;
  return (
    <ul className="np-list">
      {ids.map((id, i) => {
        const v = index.get(id)!;
        return (
          <li key={id + i}>
            <button onClick={() => onPick(id, i)} aria-label={`Play ${v.displayTitle} by ${v.artistName}`}>
              <span className="fam-art" style={{ background: artworkCss(v) }} />
              <span className="fam-text">
                <span className="fam-title">{v.displayTitle}</span>
                <span className="fam-sub">
                  {v.artistName}
                  {note && note(id) ? ` · ${note(id)}` : ''}
                </span>
              </span>
            </button>
            {onDismiss && (
              <button className="np-not" onClick={() => onDismiss(id)} aria-label={`Not this: ${v.displayTitle}`} title="Not this (Up Next skips it from now on)">
                ×
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** A long video's chapters ("bookmarks"): jump between them, or make them songs of their own. */
function Chapters({ id }: { id: TrackId }) {
  const rec = useStore((s) => s.userTracks.find((r) => r.id === id));
  const position = useStore((s) => s.player.position);
  const libraryIds = useStore((s) => s.libraryIds);
  useEffect(() => {
    void ensureChapters(id);
  }, [id]);
  const chapters = rec?.video.chapters ?? [];
  if (!rec || !chapters.length) return null;
  const clip = rec.clip;
  // where we are, in seconds into the whole video
  const at = (clip?.start ?? 0) + position;
  let current = 0;
  for (let i = 0; i < chapters.length; i++) if (chapters[i].start <= at + 0.5) current = i;
  const allAdded = chapters.every((c) => libraryIds.has(trackIdForChapter(rec.video.videoId, c.start)));
  const total = rec.video.durationSec ?? 0;
  const jump = (start: number) => {
    const part = trackIdForChapter(rec.video.videoId, start);
    if (clip) {
      // in a chapter song: go to that part's own song
      if (getState().index?.get(part)) loadTrack(part, { autoplay: true });
      return;
    }
    if (total) seek(start / total);
    if (!getState().player.playing) togglePlay();
  };
  return (
    <div className="section np-chapters">
      <h3>
        Chapters <span className="count">{chapters.length}</span>
      </h3>
      <ol>
        {chapters.map((c, i) => (
          <li key={c.start} className={i === current ? 'on' : ''}>
            <button onClick={() => jump(c.start)} aria-current={i === current ? 'true' : undefined}>
              <span className="ch-time">{formatDuration(c.start)}</span>
              <span className="ch-title">{c.title}</span>
            </button>
          </li>
        ))}
      </ol>
      {!clip && (
        <button className="pill-btn" onClick={() => void addChapterSongs(id)} disabled={allAdded}>
          {allAdded ? 'Chapters are in My Library' : `Add the ${chapters.length} chapters as songs`}
        </button>
      )}
    </div>
  );
}

/** Search for an artist (from a similar-artist chip). */
function findArtist(name: string) {
  openSearch(true, 'discover');
  setSearch({ query: name });
}

/** The song's profile: album, year, genres, where the artist is from, similar artists. Open sources, cached. */
function SongProfileView({ id, artist }: { id: TrackId; artist: string }) {
  useStore((s) => s.profilesRev);
  const details = useStore((s) => s.settings.showDetails);
  const a = artistProfileOf(artist);
  const sp = songProfileOf(id);
  const genres = [...(sp?.genres ?? []), ...(a?.genres ?? [])].filter((g, i, all) => all.findIndex((x) => x.name === g.name) === i).slice(0, 5);
  const year = sp?.releaseDate?.slice(0, 4);
  const facts = [sp?.album && (year ? `${sp.album} (${year})` : sp.album), !sp?.album && year, a?.origin, a?.active && `since ${a.active.split('–')[0]}`].filter(Boolean) as string[];
  if (!genres.length && !facts.length && !a?.similar.length) return null;
  const links = [...(sp?.links ?? []), ...(a?.links ?? [])];
  return (
    <div className="np-profile">
      {facts.length > 0 && <p className="np-facts">{facts.join(' · ')}</p>}
      {genres.length > 0 && (
        <div className="np-chips" aria-label="Genres">
          {genres.map((g) => (
            <span key={g.name} className="tag-chip">
              {g.name}
            </span>
          ))}
        </div>
      )}
      {a && a.similar.length > 0 && (
        <div className="np-chips" aria-label="Similar artists">
          <span className="muted small">Similar artists:</span>
          {a.similar.slice(0, 8).map((x) => (
            <button key={x.name} className="chip small" onClick={() => findArtist(x.name)}>
              {x.name}
            </button>
          ))}
        </div>
      )}
      {details && links.length > 0 && (
        <p className="muted small">
          From{' '}
          {links.map((l, i) => (
            <a key={l.url} href={l.url} target="_blank" rel="noreferrer" className="np-src">
              {i ? ', ' : ''}
              {PROFILE_SOURCE_LABEL[l.source]}
            </a>
          ))}
          {a?.failed.length ? ` · not answering: ${a.failed.map((f) => PROFILE_SOURCE_LABEL[f]).join(', ')}` : ''}
        </p>
      )}
    </div>
  );
}

/** What's playing, in words: Wikipedia first, Claude (web search) when Wikipedia has nothing. */
function AboutSong({ id, title, artist }: { id: TrackId; title: string; artist: string }) {
  const apiKey = useStore((s) => s.settings.anthropicApiKey.trim());
  const rec = useStore((s) => s.userTracks.find((r) => r.id === id));
  const details = useStore((s) => s.settings.showDetails);
  const [info, setInfo] = useState<SongInfo | null>(() => cachedSongInfo(id));
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    setInfo(cachedSongInfo(id));
    setBusy(true);
    songInfo({ id, title, artist, youtubeTitle: rec?.video.rawTitle, channel: rec?.video.channel }, apiKey)
      .then((i) => live && setInfo(i))
      .catch(() => undefined)
      .finally(() => live && setBusy(false));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, title, artist, apiKey]);

  const main = info?.song ?? null;
  return (
    <div className="np-about" aria-live="polite" aria-busy={busy}>
      {busy && !info && <div className="loading-line" aria-label="Looking up this song" />}
      {main && (
        <p>
          {main.text}{' '}
          <a href={main.url} target="_blank" rel="noreferrer" className="np-src">Wikipedia</a>
        </p>
      )}
      {!main && info?.ai && (
        <p>
          {info.ai.text}{' '}
          {info.ai.sources.map((s, i) => (
            <a key={s.url} href={s.url} target="_blank" rel="noreferrer" className="np-src" title={s.title}>
              {i === 0 ? 'Sources: ' : ''}
              {new URL(s.url).hostname.replace(/^www\./, '')}
            </a>
          ))}
          <span className="np-src muted"> · written by Claude</span>
        </p>
      )}
      {info?.artist && (
        <details className="np-artist" open={!main && !info.ai}>
          <summary>About {info.artist.title}</summary>
          <p>
            {info.artist.text}{' '}
            <a href={info.artist.url} target="_blank" rel="noreferrer" className="np-src">Wikipedia</a>
          </p>
        </details>
      )}
      {details && info?.note && !main && !info.ai && <p className="muted small">{info.note}</p>}
    </div>
  );
}

export function NowPlaying() {
  const open = useStore((s) => s.nowPlayingOpen);
  const p = useStore((s) => s.player);
  const index = useStore((s) => s.index);
  const liked = useStore((s) => (s.player.trackId ? s.likes.has(s.player.trackId) : false));
  const owned = useStore((s) => (s.player.trackId ? s.libraryIds.has(s.player.trackId) : false));
  const closeRef = useRef<HTMLButtonElement>(null);
  const v = p.trackId && index ? index.get(p.trackId) : undefined;

  const related = useMemo(() => {
    if (!v || !index) return { similar: [] as TrackId[], family: [] as { id: TrackId; label: string }[] };
    const similar = index.soundsLike(v.track.id, 12).map((e) => e.id);
    const family = index.graph.hasFamily(v.track.id)
      ? index.graph.family(v.track.id).filter((m) => m.id !== v.track.id).map((m) => ({ id: m.id, label: m.relation ? RELATION_LABEL[m.relation] : 'Original' }))
      : [];
    return { similar, family };
  }, [v, index]);

  useEffect(() => {
    if (open) window.setTimeout(() => closeRef.current?.focus(), 60);
  }, [open]);

  if (!open || !v || !index) return null;

  const c = v.fingerprint.color as RGB;
  const [n1, n2] = related.similar.slice(0, 2).map((id) => index.get(id)!.fingerprint.color as RGB);
  const bg = [
    `radial-gradient(120% 80% at 20% 10%, ${linearToCss(mixRgb(c, [1, 1, 1], 0.08), 0.85)}, transparent 60%)`,
    `radial-gradient(90% 70% at 90% 30%, ${linearToCss(n1 ?? c, 0.6)}, transparent 65%)`,
    `radial-gradient(110% 80% at 50% 110%, ${linearToCss(n2 ?? c, 0.55)}, transparent 70%)`,
    `linear-gradient(180deg, ${linearToCss(mixRgb(c, [0.01, 0.01, 0.02], 0.6), 0.88)}, rgba(7, 6, 11, 0.94))`,
  ].join(', ');
  const yt = isYouTubeTrack(v.track);
  const dur = Math.max(1, v.track.durationSec || 0);
  const qn = upNext({ base: p.base, order: p.queue, index: p.index, shuffle: p.shuffle, repeat: p.repeat }, 8);
  const playable = !p.notice;
  const close = () => setNowPlaying(false);

  return (
    <section
      className="now-playing"
      role="dialog"
      aria-modal="true"
      aria-label={`Now playing: ${v.displayTitle}`}
      style={{ background: bg }}
      onKeyDown={(e) => {
        const tag = (e.target as HTMLElement).tagName;
        if (e.key === 'Escape') {
          if (getState().inspectId || getState().addToPlaylistIds) return;
          e.stopPropagation();
          close();
        } else if (e.key === ' ' && tag !== 'BUTTON' && tag !== 'INPUT') {
          e.preventDefault();
          togglePlay();
        }
      }}
    >
      <header className="np-head">
        <button ref={closeRef} className="icon-btn" onClick={close} aria-label="Back to the landscape">
          <ChevronDownIcon />
        </button>
        <div className="np-context">
          <span className="np-eyebrow">Playing from</span>
          <span className="np-source">{p.queueLabel || 'Sonic Landscape'}</span>
        </div>
        <button className="icon-btn" onClick={() => { close(); focusTrack(v.track.id, owned ? 'library' : getState().overlay ? 'library' : 'discover'); }} aria-label="Show in the landscape" title="Show in the landscape">
          <TargetIcon />
        </button>
      </header>

      <div className="np-main">
        <div className="np-art-wrap">
          {yt && p.notice === null ? (
            <div className="np-art yt-slot playing" data-yt-slot="np" />
          ) : (
            <span className={'np-art' + (p.playing ? ' playing' : '')} style={{ background: artworkCss(v) }} />
          )}
        </div>

        <div className="np-panel">
          <div className="np-titles">
            <div className="np-title-text">
              <h2>{v.track.title}</h2>
              <p>
                {v.artistName}
                {v.track.version.type !== 'original' && <span className="version-badge">{v.track.version.label ?? v.track.version.type}</span>}
              </p>
            </div>
            <button className={'icon-btn np-like' + (liked ? ' liked' : '')} onClick={() => toggleLike(v.track.id)} aria-pressed={liked} aria-label={liked ? 'Remove from Liked songs' : 'Add to Liked songs'}>
              <HeartIcon filled={liked} width={24} height={24} />
            </button>
          </div>

          {p.notice && (
            <p className="np-sim" role="note">
              {p.notice}
            </p>
          )}

          <div className="np-progress">
            <input
              type="range"
              min={0}
              max={dur}
              step={1}
              value={Math.min(dur, Math.round(p.position))}
              onChange={(e) => seek(Number(e.target.value) / dur)}
              aria-label="Seek"
              aria-valuetext={`${formatDuration(p.position)} of ${formatDuration(dur)}`}
              style={{ '--pct': `${(p.position / dur) * 100}%` } as CSSProperties}
            />
            <div className="np-times">
              <span>{formatDuration(p.position)}</span>
              <span>-{formatDuration(Math.max(0, dur - p.position))}</span>
            </div>
          </div>

          <div className="np-controls">
            <button className={'icon-btn' + (p.shuffle ? ' active' : '')} onClick={toggleShuffle} aria-pressed={p.shuffle} aria-label={p.shuffle ? 'Shuffle on' : 'Shuffle off'} title="Shuffle">
              <ShuffleIcon />
            </button>
            <button className="icon-btn big" onClick={prev} aria-label="Previous">
              <PrevIcon width={28} height={28} />
            </button>
            <button className="icon-btn" onClick={() => skipBy(-10)} aria-label="Back 10 seconds" title="Back 10 s (← or J)">
              <Skip10Icon dir={-1} width={26} height={26} />
            </button>
            <button className="icon-btn np-play" onClick={togglePlay} disabled={!playable} aria-label={p.playing ? 'Pause' : 'Play'}>
              {p.playing ? <PauseIcon width={30} height={30} /> : <PlayIcon width={30} height={30} />}
            </button>
            <button className="icon-btn" onClick={() => skipBy(10)} aria-label="Forward 10 seconds" title="Forward 10 s (→ or L)">
              <Skip10Icon dir={1} width={26} height={26} />
            </button>
            <button className="icon-btn big" onClick={next} aria-label="Next">
              <NextIcon width={28} height={28} />
            </button>
            <button
              className={'icon-btn' + (p.repeat !== 'off' ? ' active' : '')}
              onClick={cyclePlayerRepeat}
              aria-label={p.repeat === 'off' ? 'Repeat off' : p.repeat === 'all' ? 'Repeat all' : 'Repeat one'}
              title="Repeat"
            >
              <RepeatIcon one={p.repeat === 'one'} />
            </button>
          </div>

          <div className="np-actions">
            <button className="np-action" onClick={() => requestAddToPlaylist([v.track.id])}>
              <PlaylistAddIcon /> <span>Add to playlist</span>
            </button>
            <button className="np-action" onClick={() => shareTrack(v.track.title, v.artistName, yt ? v.track.providers[0].url : undefined)}>
              <ShareIcon /> <span>Share</span>
            </button>
            <button className="np-action" onClick={() => inspect(v.track.id)}>
              <InfoIcon /> <span>Details</span>
            </button>
            <button className="np-action" onClick={() => setImmersive(true)}>
              <ImmerseIcon /> <span>Immerse</span>
            </button>
          </div>

          {!v.track.simulated && <SongProfileView id={v.track.id} artist={v.artistName} />}
          {!v.track.simulated && <AboutSong id={v.track.id} title={v.track.title} artist={v.artistName} />}
        </div>
      </div>

      <div className="np-related">
        {yt && <Chapters id={v.track.id} />}
        {qn.length > 0 && (
          <div className="section">
            <h3>Up next {p.shuffle ? '· shuffled' : ''}</h3>
            <MiniList
              ids={qn}
              note={p.reasons ? (id) => p.reasons?.[id] ?? '' : undefined}
              onPick={(_, i) => playQueueIndex((p.index + 1 + i) % p.queue.length)}
              onDismiss={p.auto ? (id) => notThis(id) : undefined}
            />
          </div>
        )}
        {related.family.length > 0 && (
          <div className="section">
            <h3>Musical family</h3>
            <MiniList ids={related.family.map((f) => f.id)} note={(id) => related.family.find((f) => f.id === id)!.label} onPick={(id) => loadTrack(id, { autoplay: true })} />
          </div>
        )}
        <div className="section">
          <div className="np-sim-head">
            <h3>Sounds similar</h3>
            {related.similar.length > 1 && (
              <button className="chip" onClick={() => playQueue([v.track.id, ...related.similar], `Sounds like ${v.track.title}`)} title="Play this song, then the songs that sound like it">
                <PlayIcon width={14} height={14} /> Play similar
              </button>
            )}
          </div>
          <MiniList
            ids={related.similar}
            note={(id) => (getState().libraryIds.has(id) ? 'in library' : 'Discover')}
            onPick={(id) => loadTrack(id, { autoplay: true })}
          />
        </div>
        {!yt && <p className="provenance">Simulated catalog and playback. No real music provider is connected.</p>}
      </div>
    </section>
  );
}
