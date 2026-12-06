/**
 * Status of the Sonic Listener on this computer. Shown only once paired;
 * the listener itself stays out of sight (tray icon on Windows).
 */
import { useEffect, useRef } from 'react';
import { setPanel, useStore } from '../state/store';
import { forgetListener, latestLive, listenerLabel, reconnectNow, useListener } from '../services/listenerClient';

const NOTES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

export function ListenerChip() {
  const v = useListener();
  const l = listenerLabel(v);
  if (!l) return null;
  return (
    <button className={'listener-chip tone-' + l.tone} onClick={() => setPanel('settings')} aria-label={l.text + '. Open listener settings'} title={l.text}>
      <span className="lc-dot" aria-hidden="true" />
      <span className="lc-text">{l.text}</span>
      {v.conn === 'connected' && <LiveMeter />}
    </button>
  );
}

/** Three bars (bass, mids, highs) straight from the listener: proof the page hears it. */
function LiveMeter() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      if (t - last < 66) return;
      last = t;
      const bars = ref.current?.children;
      if (!bars) return;
      const a = latestLive();
      const vals = a ? [a.bass, a.mid, a.high] : [0, 0, 0];
      for (let i = 0; i < 3; i++) (bars[i] as HTMLElement).style.transform = `scaleY(${0.15 + 0.85 * Math.min(1, vals[i])})`;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <span className="lc-meter" ref={ref} aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

function useReducedMotion() {
  const pref = useStore((s) => s.settings.reducedMotion);
  if (pref !== 'system') return pref === 'reduce';
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function ListenerSection() {
  const reduced = useReducedMotion();
  const v = useListener();
  const l = listenerLabel(v);
  const s = v.status;
  const t = s?.current ?? v.lastTrack;
  return (
    <div className="section">
      <h3>Sonic Listener (Windows)</h3>
      {!v.paired ? (
        <p className="muted small">
          A small app for your Windows PC that analyses music playing there (YouTube in a browser, any player) and sends live measurements to
          this page. Nothing is recorded or uploaded. To connect, choose <em>Open Sonic Landscape (connect)</em> in its tray menu.
        </p>
      ) : (
        <>
          <p className="small">
            <strong>{l?.text}</strong>
            {s && v.conn === 'connected' && (
              <span className="muted"> · CPU {s.cpu.toFixed(1)}% · {Math.round(s.memoryMB)} MB · v{s.version}</span>
            )}
          </p>
          {v.error && <p className="muted small">{v.error}</p>}
          {t && t.bpm && (
            <p className="muted small">
              {s?.current ? 'Now' : 'Last song'}: {Math.round(t.bpm.value)} BPM
              {t.key ? ` · ${NOTES[t.key.value.tonic]} ${t.key.value.mode}` : ''} · {Math.round(t.durationSec)} s heard (measured on your PC)
            </p>
          )}
          {reduced && (
            <p className="small warn-text">
              Motion is reduced (Motion setting above, or your computer's “reduce animations” setting), so the landscape only
              shifts colour slowly with the music. Set Motion to <strong>Full</strong> to see it move.
            </p>
          )}
          <p className="muted small">While the listener hears music, the whole landscape moves with it: it swells with the bass and brightens on beats. The bars in the status chip show the sound arriving.</p>
          <div className="row-btns">
            {v.conn !== 'connected' && <button className="pill-btn" onClick={reconnectNow}>Try again</button>}
            <button className="pill-btn" onClick={forgetListener}>Disconnect</button>
          </div>
        </>
      )}
    </div>
  );
}
