/**
 * Connection to the Sonic Listener on this computer (Windows tray app).
 *
 * Pairing: the listener's tray menu opens this app with
 *   #listener=<port>.<token>
 * which is stored locally and removed from the address bar. The app then
 * connects to ws://127.0.0.1:<port>/live?token=<token>. Nothing leaves the
 * computer: the listener only accepts this site's origin and the token.
 */
import { useSyncExternalStore } from 'react';
import type { ListenerMessage, ListenerStatus } from '../analysis/protocol';
import type { LiveAtmosphere, TrackSummary } from '../analysis/listener';

const KEY = 'sonic-landscape:listener:v1';

export type ListenerConn = 'off' | 'connecting' | 'connected' | 'unreachable';

export interface ListenerView {
  paired: boolean;
  conn: ListenerConn;
  status: ListenerStatus | null;
  lastTrack: TrackSummary | null;
  error: string | null;
}

interface Pairing {
  port: number;
  token: string;
}

let view: ListenerView = { paired: false, conn: 'off', status: null, lastTrack: null, error: null };
let live: LiveAtmosphere | null = null;
let liveAt = 0;
let ws: WebSocket | null = null;
let retry = 0;
let retryTimer: number | undefined;
const listeners = new Set<() => void>();
const summaryListeners = new Set<(s: TrackSummary, finished: boolean) => void>();

/** Song measurements from the listener: ongoing (from status) and finished sessions. */
export function onSummary(cb: (s: TrackSummary, finished: boolean) => void): () => void {
  summaryListeners.add(cb);
  return () => summaryListeners.delete(cb);
}

function set(patch: Partial<ListenerView>) {
  view = { ...view, ...patch };
  listeners.forEach((l) => l());
}

export function parsePairing(hash: string): Pairing | null {
  const m = /(?:^#|&)listener=(\d{4,5})\.([A-Za-z0-9_-]{16,})/.exec(hash);
  if (!m) return null;
  const port = Number(m[1]);
  if (port < 1024 || port > 65535) return null;
  return { port, token: m[2] };
}

function loadPairing(): Pairing | null {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || 'null');
    return p && typeof p.port === 'number' && typeof p.token === 'string' ? p : null;
  } catch {
    return null;
  }
}

/** Call once at start-up: picks up a pairing link and connects if paired. */
let started_ = false;
export function initListener() {
  if (started_) return;
  started_ = true;
  if (typeof window === 'undefined') return;
  const takePairing = () => {
    const fromUrl = parsePairing(window.location.hash);
    if (fromUrl) {
      localStorage.setItem(KEY, JSON.stringify(fromUrl));
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    return fromUrl;
  };
  const p = takePairing() ?? loadPairing();
  if (p) {
    set({ paired: true });
    connect(p);
  }
  // a pairing link opened in a tab that already shows the app
  window.addEventListener('hashchange', () => {
    const q = takePairing();
    if (q) {
      retry = 0;
      set({ paired: true });
      connect(q);
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && view.paired && view.conn === 'unreachable') reconnectNow();
  });
}

function connect(p: Pairing) {
  window.clearTimeout(retryTimer);
  try {
    ws?.close();
  } catch {
    /* ignore */
  }
  set({ conn: 'connecting', error: null });
  let sock: WebSocket;
  try {
    sock = new WebSocket(`ws://127.0.0.1:${p.port}/live?token=${encodeURIComponent(p.token)}`);
  } catch (e) {
    set({ conn: 'unreachable', error: 'This browser blocked the connection to the listener.' });
    return;
  }
  ws = sock;
  sock.onopen = () => {
    retry = 0;
    set({ conn: 'connected', error: null });
  };
  sock.onmessage = (ev) => {
    let msg: ListenerMessage;
    try {
      msg = JSON.parse(String(ev.data));
    } catch {
      return;
    }
    if (msg.type === 'live') {
      live = msg.live;
      liveAt = performance.now();
    } else if (msg.type === 'status') {
      set({ status: msg.status });
      if (msg.status.current) summaryListeners.forEach((l) => l(msg.status.current!, false));
    } else if (msg.type === 'track') {
      set({ lastTrack: msg.track });
      summaryListeners.forEach((l) => l(msg.track, true));
    }
  };
  sock.onclose = () => {
    if (ws !== sock) return;
    ws = null;
    live = null;
    set({ conn: 'unreachable', error: retry > 2 ? 'Sonic Listener is not running on this computer, or the browser blocked local access.' : null });
    // back off: 2 s, 4 s … up to 60 s
    const delay = Math.min(60000, 2000 * 2 ** Math.min(retry, 5));
    retry++;
    if (view.paired) retryTimer = window.setTimeout(() => connect(p), delay);
  };
}

export function reconnectNow() {
  const p = loadPairing();
  if (!p) return;
  retry = 0;
  connect(p);
}

export function forgetListener() {
  localStorage.removeItem(KEY);
  window.clearTimeout(retryTimer);
  const s = ws;
  ws = null;
  s?.close();
  live = null;
  set({ paired: false, conn: 'off', status: null, lastTrack: null, error: null });
}

/** Latest live frame (≤ 1 s old) whatever the listener's state: for the meter. */
export function latestLive(): LiveAtmosphere | null {
  return live && performance.now() - liveAt < 1000 ? live : null;
}

/** Live frame if one arrived in the last half second and the listener hears music. */
export function liveAtmosphere(): LiveAtmosphere | null {
  if (!live || performance.now() - liveAt > 500) return null;
  const st = view.status;
  if (st && (st.paused || st.state === 'idle')) return null;
  return live;
}

export function getListener(): ListenerView {
  return view;
}

export function useListener(): ListenerView {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => view,
  );
}

/** Short status label for the chip. */
export function listenerLabel(v: ListenerView): { text: string; tone: 'ok' | 'busy' | 'idle' | 'warn' } | null {
  if (!v.paired) return null;
  if (v.conn === 'connecting') return { text: 'Listener: connecting', tone: 'idle' };
  if (v.conn !== 'connected') return { text: 'Listener: not reachable', tone: 'warn' };
  const s = v.status;
  if (!s) return { text: 'Listener: running', tone: 'ok' };
  if (s.paused) return { text: 'Listener: paused', tone: 'idle' };
  if (!s.capture.ok && s.capture.source !== 'test-signal') return { text: 'Listener: no audio', tone: 'warn' };
  if (s.state === 'analysing') return { text: 'Listener: analysing music', tone: 'busy' };
  if (s.state === 'listening') return { text: 'Listener: listening', tone: 'ok' };
  return { text: 'Listener: idle', tone: 'idle' };
}
