/**
 * Immersive visualizer. It is not a separate renderer: the landscape itself
 * fills the screen around the playing track, with stronger (still bounded)
 * playback expression. Same colour identities as the home gradient.
 */
import { useEffect, useRef, useState } from 'react';
import { getState, next, prev, setImmersive, togglePlay, useStore } from '../state/store';
import { isYouTubeTrack } from '../services/userTracks';
import { ChevronDownIcon, NextIcon, PauseIcon, PlayIcon, PrevIcon } from './icons';

export function Immersive() {
  const on = useStore((s) => s.immersive);
  const p = useStore((s) => s.player);
  const index = useStore((s) => s.index);
  const [chrome, setChrome] = useState(true);
  const timer = useRef<number>();
  const rootRef = useRef<HTMLDivElement>(null);

  const wake = () => {
    setChrome(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setChrome(false), 3500);
  };

  useEffect(() => {
    if (!on) return;
    wake();
    rootRef.current?.querySelector<HTMLElement>('.imm-exit')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (!getState().immersive) return;
      wake();
      if (e.key === ' ' && !(e.target as HTMLElement).closest('button')) {
        e.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.clearTimeout(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on]);

  if (!on || !p.trackId || !index) return null;
  const v = index.get(p.trackId);
  if (!v) return null;

  return (
    <div
      ref={rootRef}
      className={'immersive-layer' + (chrome ? ' chrome' : '')}
      role="dialog"
      aria-modal="true"
      aria-label={`Immersive view: ${v.displayTitle} by ${v.artistName}`}
      onPointerMove={wake}
      onPointerDown={wake}
    >
      <button className="icon-btn imm-exit" onClick={() => setImmersive(false)} aria-label="Leave immersive view">
        <ChevronDownIcon />
      </button>
      {isYouTubeTrack(v.track) && !p.notice && <div className="imm-yt-slot" data-yt-slot="imm" />}
      <div className="imm-meta">
        <div className="imm-title">{v.displayTitle}</div>
        <div className="imm-artist">{v.artistName}</div>
        <div className="imm-note">
          {isYouTubeTrack(v.track)
            ? 'YouTube playback · visuals follow estimated features of this song, not its live audio'
            : 'Simulated playback · visuals follow a simulated feature timeline, not audio'}
        </div>
      </div>
      <div className="imm-controls">
        <button className="icon-btn" onClick={prev} aria-label="Previous">
          <PrevIcon />
        </button>
        <button className="icon-btn imm-play" onClick={togglePlay} aria-label={p.playing ? 'Pause' : 'Play'}>
          {p.playing ? <PauseIcon /> : <PlayIcon />}
        </button>
        <button className="icon-btn" onClick={next} aria-label="Next">
          <NextIcon />
        </button>
      </div>
    </div>
  );
}
