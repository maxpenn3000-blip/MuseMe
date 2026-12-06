import { useEffect, useMemo, useRef, type CSSProperties } from 'react';
import type { TrackId } from '../data/types';
import { linearToCss, mixRgb, type RGB } from '../engine/color';
import { similarity } from '../engine/fingerprint';
import { upNext } from '../engine/queue';
import { RELATION_LABEL } from '../engine/relationships';
import {
  cyclePlayerRepeat,
  focusTrack,
  getState,
  inspect,
  loadTrack,
  next,
  playQueueIndex,
  prev,
  requestAddToPlaylist,
  seek,
  setImmersive,
  setNowPlaying,
  toast,
  toggleLike,
  togglePlay,
  toggleShuffle,
  useStore,
} from '../state/store';
import { artworkCss, formatDuration } from './artwork';
import { isYouTubeTrack } from '../services/userTracks';
import { YouTubeBadge } from './YouTubeBadge';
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

function MiniList({ ids, onPick, note }: { ids: TrackId[]; onPick: (id: TrackId, i: number) => void; note?: (id: TrackId) => string }) {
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
                  {note ? ` · ${note(id)}` : ''}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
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
    const similar = index.allIds
      .filter((x) => x !== v.track.id)
      .map((x) => ({ x, s: similarity(v.fingerprint.vector, index.get(x)!.fingerprint.vector) }))
      .sort((a, b) => b.s - a.s)
      .slice(0, 6)
      .map((e) => e.x);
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
  const qn = upNext({ base: p.base, order: p.queue, index: p.index, shuffle: p.shuffle, repeat: p.repeat }, 5);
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

          <p className="np-sim" role="note">
            {p.notice ? p.notice : yt ? <>Playing from <YouTubeBadge /> in its own player. Colour comes from measurements of this song; with Sonic Listener connected, the landscape follows this audio.</> : 'Simulated playback — progress is a timer, no audio is streaming'}
          </p>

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
            <button className="icon-btn np-play" onClick={togglePlay} disabled={!playable} aria-label={p.playing ? 'Pause' : 'Play'}>
              {p.playing ? <PauseIcon width={30} height={30} /> : <PlayIcon width={30} height={30} />}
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
        </div>
      </div>

      <div className="np-related">
        {qn.length > 0 && (
          <div className="section">
            <h3>Up next {p.shuffle ? '· shuffled' : ''}</h3>
            <MiniList ids={qn} onPick={(_, i) => playQueueIndex((p.index + 1 + i) % p.queue.length)} />
          </div>
        )}
        {related.family.length > 0 && (
          <div className="section">
            <h3>Musical family</h3>
            <MiniList ids={related.family.map((f) => f.id)} note={(id) => related.family.find((f) => f.id === id)!.label} onPick={(id) => loadTrack(id, { autoplay: true })} />
          </div>
        )}
        <div className="section">
          <h3>Sounds similar</h3>
          <MiniList
            ids={related.similar}
            note={(id) => (getState().libraryIds.has(id) ? 'in library' : 'Discover')}
            onPick={(id) => loadTrack(id, { autoplay: true })}
          />
        </div>
        <p className="provenance">
          {yt ? 'Audio and video are streamed by YouTube in its own player. Nothing is downloaded or stored.' : 'Simulated catalog and playback. No real music provider is connected.'}
        </p>
      </div>
    </section>
  );
}
