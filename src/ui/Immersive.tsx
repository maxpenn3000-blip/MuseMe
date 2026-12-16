/**
 * Immersive visualizer. It is not a separate renderer: the landscape itself
 * fills the screen around the playing track, with stronger (still bounded)
 * playback expression. Same colour identities as the home gradient.
 */
import { useEffect, useRef, useState } from 'react';
import { getState, next, prev, setImmersive, setZen, skipBy, togglePlay, useStore } from '../state/store';
import { isYouTubeTrack } from '../services/userTracks';
import { useListener } from '../services/listenerClient';
import { ChevronDownIcon, NextIcon, PauseIcon, PlayIcon, PrevIcon, Skip10Icon } from './icons';

export function Immersive() {
  const on = useStore((s) => s.immersive);
  const p = useStore((s) => s.player);
  const index = useStore((s) => s.index);
  const zen = useStore((s) => s.zen);
  const lv = useListener();
  const hearing = lv.conn === 'connected' && !!lv.status && !lv.status.paused && lv.status.state !== 'idle';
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
      className={'immersive-layer' + (chrome && !zen ? ' chrome' : '') + (zen ? ' zen' : '')}
      role="dialog"
      aria-modal="true"
      aria-label={`Immersive view: ${v.displayTitle} by ${v.artistName}`}
      onPointerMove={() => !zen && wake()}
      onPointerDown={(e) => {
        // in Zen, a tap on the landscape itself brings the controls back
        if (zen && e.target === e.currentTarget) setZen(false);
        wake();
      }}
    >
      <button className="icon-btn imm-exit" onClick={() => setImmersive(false)} aria-label="Leave immersive view">
        <ChevronDownIcon />
      </button>
      <button className="pill-btn imm-zen" onClick={() => setZen(true)} aria-label="Zen mode: only the landscape and the player" title="Zen mode">
        Zen
      </button>
      {zen && <p className="sr-only" role="status">Zen mode. Tap the landscape or press Escape to show controls.</p>}
      <div className="imm-meta">
        <div className="imm-title">{v.displayTitle}</div>
        <div className="imm-artist">{v.artistName}</div>
        <div className="imm-note">
          {hearing && p.playing
            ? 'Live: measured from your PC\'s audio by Sonic Listener'
            : isYouTubeTrack(v.track)
            ? 'YouTube playback · visuals follow estimated features of this song, not its live audio'
            : 'Simulated playback · visuals follow a simulated feature timeline, not audio'}
        </div>
      </div>
      <div className="imm-controls">
        <button className="icon-btn" onClick={prev} aria-label="Previous">
          <PrevIcon />
        </button>
        <button className="icon-btn" onClick={() => skipBy(-10)} aria-label="Back 10 seconds" title="Back 10 s (J)">
          <Skip10Icon dir={-1} />
        </button>
        <button className="icon-btn imm-play" onClick={togglePlay} aria-label={p.playing ? 'Pause' : 'Play'}>
          {p.playing ? <PauseIcon /> : <PlayIcon />}
        </button>
        <button className="icon-btn" onClick={() => skipBy(10)} aria-label="Forward 10 seconds" title="Forward 10 s (L)">
          <Skip10Icon dir={1} />
        </button>
        <button className="icon-btn" onClick={next} aria-label="Next">
          <NextIcon />
        </button>
      </div>
    </div>
  );
}
