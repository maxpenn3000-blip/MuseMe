/**
 * Status of the Sonic Listener on this computer. Shown only once paired;
 * the listener itself stays out of sight (tray icon on Windows).
 */
import { setPanel } from '../state/store';
import { forgetListener, listenerLabel, reconnectNow, useListener } from '../services/listenerClient';

const NOTES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

export function ListenerChip() {
  const v = useListener();
  const l = listenerLabel(v);
  if (!l) return null;
  return (
    <button className={'listener-chip tone-' + l.tone} onClick={() => setPanel('settings')} aria-label={l.text + '. Open listener settings'} title={l.text}>
      <span className="lc-dot" aria-hidden="true" />
      <span className="lc-text">{l.text}</span>
    </button>
  );
}

export function ListenerSection() {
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
          <p className="muted small">While the listener hears music, the landscape moves with it: around the song playing here, or across the whole view when nothing plays here. If it stays still, set Motion (above) to Full.</p>
          <div className="row-btns">
            {v.conn !== 'connected' && <button className="pill-btn" onClick={reconnectNow}>Try again</button>}
            <button className="pill-btn" onClick={forgetListener}>Disconnect</button>
          </div>
        </>
      )}
    </div>
  );
}
