/**
 * The one YouTube player in the app.
 *
 * YouTube's policies shape this component (see docs/YOUTUBE.md):
 *  - the player is always visible while it plays, at least 200×200 px, and
 *    nothing of ours is drawn on top of it (it has the highest z-index);
 *  - no background playback: hiding the player, or the tab, pauses it;
 *  - audio is never separated from the video;
 *  - each video's Made-for-Kids status is looked up before it is embedded,
 *    and the privacy-enhanced (youtube-nocookie) host is always used.
 *
 * Where it sits:
 *  - in the immersive / listening view it FLOATS over the landscape: centred by
 *    default, draggable by a grip outside the video, pulled to snap points
 *    (centre, upper, lower) when released near them, always fully on screen;
 *  - else in the Now Playing artwork slot;
 *  - else in a small dock above the mini-player.
 * It is one iframe that moves between these, so playback never restarts.
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { getState, subscribe, updateVideoMeta, useStore, ytReport } from '../state/store';
import { clipOf, isYouTubeTrack, videoIdOf } from '../services/userTracks';
import { YouTubeError } from '../services/youtube';
import { cachedDiscoverVideo, isDiscoverId, resolveDiscoverVideo } from '../services/discoverCatalog';
import { videosDetails } from '../services/youtube';
import { clampCentre, floatSize, MIN_FLOAT_W, settleTarget } from './floatGeometry';

declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let apiPromise: Promise<any> | null = null;
function loadApi(): Promise<any> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (!apiPromise) {
    apiPromise = new Promise((resolve, reject) => {
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        prev?.();
        resolve(window.YT);
      };
      const s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.async = true;
      s.onerror = () => {
        apiPromise = null;
        reject(new Error('Could not load the YouTube player.'));
      };
      document.head.appendChild(s);
    });
  }
  return apiPromise;
}

const SLOT_ORDER = ['np'];
const FLOAT_KEY = 'sonic-landscape:float-pos:v1';
/** Popped out: the player floats (movable, resizable) in every view, not only in Immersive. */
const POP_KEY = 'sonic-landscape:float-popped:v1';
const SIZE_KEY = 'sonic-landscape:float-size:v1';

function readNum(k: string): number | undefined {
  try {
    const v = Number(localStorage.getItem(k));
    return Number.isFinite(v) && v > 0 ? v : undefined;
  } catch {
    return undefined;
  }
}
function writeItem(k: string, v: string | null) {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* ignore */
  }
}

const ERRORS: Record<number, string> = {
  2: 'YouTube couldn’t play this video (bad id).',
  5: 'YouTube’s player failed on this video.',
  100: 'This video was removed or made private.',
  101: 'The owner doesn’t allow this video to be played in other apps.',
  150: 'The owner doesn’t allow this video to be played in other apps.',
};

/**
 * Is the slot hidden under another page (e.g. Details opened over Now
 * Playing)? Then the player must not sit there, on top of that page's
 * controls: it docks instead. Checks a few points of the slot, ignoring the
 * player itself.
 */
function covered(slot: HTMLElement, r: DOMRect, box: HTMLElement): boolean {
  const pts = [
    [0.5, 0.5],
    [0.2, 0.2],
    [0.8, 0.8],
  ];
  let hidden = 0;
  for (const [fx, fy] of pts) {
    const x = Math.min(window.innerWidth - 1, Math.max(0, r.left + r.width * fx));
    const y = Math.min(window.innerHeight - 1, Math.max(0, r.top + r.height * fy));
    const top = document.elementsFromPoint(x, y).find((e) => !box.contains(e));
    if (top && top !== slot && !slot.contains(top)) hidden++;
  }
  return hidden >= 2;
}

export function YouTubeHost() {
  const trackId = useStore((s) => s.player.trackId);
  const isYt = useStore((s) => !!s.player.trackId && isYouTubeTrack(s.index?.get(s.player.trackId)?.track));
  const hasKey = useStore((s) => !!s.settings.youtubeApiKey.trim());
  const playing = useStore((s) => s.player.playing);
  const immersive = useStore((s) => s.immersive);
  const zen = useStore((s) => s.zen);
  const [collapsed, setCollapsed] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [popped, setPopped] = useState(() => readNum(POP_KEY) === 1);
  const poppedRef = useRef(popped);
  poppedRef.current = popped;
  // width the user resized the floating window to (height follows at 16:9)
  const sizeRef = useRef<{ w?: number; resize: null | { x0: number; w0: number; left: number; top: number } }>({ w: readNum(SIZE_KEY), resize: null });
  const curSize = () => floatSize(window.innerWidth, window.innerHeight, sizeRef.current.w);
  // floating window: centre position (px), target, velocity
  const fl = useRef({ x: NaN, y: NaN, tx: NaN, ty: NaN, vx: 0, vy: 0, drag: null as null | { dx: number; dy: number; lastX: number; lastY: number; lastT: number; vx: number; vy: number } });
  const boxRef = useRef<HTMLDivElement>(null);
  const mountRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<any>(null);
  const readyRef = useRef(false);
  const loadedRef = useRef<string | null>(null);
  const resolvingRef = useRef<string | null>(null);
  // chapter songs: the part of the video that is "the song" (seconds into the video)
  const clipRef = useRef<{ start: number; end?: number }>({ start: 0 });
  const endedRef = useRef(false);
  const active = isYt && hasKey;
  const shown = active && !collapsed;
  const floating = shown && (immersive || popped);

  // Asking to play brings a collapsed player back (it must be visible to play).
  useEffect(() => {
    if (playing && collapsed) setCollapsed(false);
  }, [playing, collapsed]);

  // Follow the current slot.
  useEffect(() => {
    if (!shown) return;
    let raf = 0;
    const box = boxRef.current!;
    const place = () => {
      if (getState().immersive || poppedRef.current) {
        placeFloat(box);
        raf = requestAnimationFrame(place);
        return;
      }
      box.classList.remove('floating');
      let slot: HTMLElement | null = null;
      for (const name of SLOT_ORDER) {
        const el = document.querySelector<HTMLElement>(`[data-yt-slot="${name}"]`);
        if (!el || el.offsetParent === null) continue;
        // only use a slot that is mostly on screen (e.g. not scrolled away)
        const r = el.getBoundingClientRect();
        const visW = Math.min(r.right, window.innerWidth) - Math.max(r.left, 0);
        const visH = Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0);
        if (visW > 0 && visH > 0 && visW * visH >= 0.75 * r.width * r.height && !covered(el, r, box)) {
          slot = el;
          break;
        }
      }
      if (slot) {
        const r = slot.getBoundingClientRect();
        const w = Math.max(200, r.width);
        const h = Math.max(200, r.height);
        box.classList.remove('docked');
        box.style.left = `${r.left + (r.width - w) / 2}px`;
        box.style.top = `${r.top + (r.height - h) / 2}px`;
        box.style.width = `${w}px`;
        box.style.height = `${h}px`;
      } else {
        box.classList.add('docked');
        box.style.left = box.style.top = box.style.width = box.style.height = '';
      }
      raf = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(raf);
  }, [shown, popped]);

  function placeFloat(box: HTMLDivElement) {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const size = curSize();
    const f = fl.current;
    if (Number.isNaN(f.x)) {
      let start = { x: vw / 2, y: vh / 2 };
      try {
        const saved = JSON.parse(localStorage.getItem(FLOAT_KEY) ?? 'null');
        if (saved && typeof saved.fx === 'number') start = { x: saved.fx * vw, y: saved.fy * vh };
      } catch {
        /* default */
      }
      start = clampCentre(start, vw, vh, size);
      Object.assign(f, { x: start.x, y: start.y, tx: start.x, ty: start.y, vx: 0, vy: 0 });
    }
    if (!f.drag) {
      // keep the target valid after rotation / resize
      const t = clampCentre({ x: f.tx, y: f.ty }, vw, vh, size);
      f.tx = t.x;
      f.ty = t.y;
      // critically damped spring toward the target (the "magnet")
      const k = 0.16;
      f.vx = (f.vx + (f.tx - f.x) * k) * 0.62;
      f.vy = (f.vy + (f.ty - f.y) * k) * 0.62;
      f.x += f.vx;
      f.y += f.vy;
      if (Math.abs(f.tx - f.x) < 0.3 && Math.abs(f.ty - f.y) < 0.3) {
        f.x = f.tx;
        f.y = f.ty;
      }
    }
    const c = clampCentre({ x: f.x, y: f.y }, vw, vh, size);
    box.classList.remove('docked');
    box.classList.add('floating');
    box.style.width = `${size.w}px`;
    box.style.height = `${size.h}px`;
    box.style.left = `${c.x - size.w / 2}px`;
    box.style.top = `${c.y - size.h / 2}px`;
  }

  const onGripDown = (e: import('react').PointerEvent) => {
    const f = fl.current;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    f.drag = { dx: e.clientX - f.x, dy: e.clientY - f.y, lastX: e.clientX, lastY: e.clientY, lastT: performance.now(), vx: 0, vy: 0 };
    setDragging(true);
  };
  const onGripMove = (e: import('react').PointerEvent) => {
    const f = fl.current;
    const d = f.drag;
    if (!d) return;
    const now = performance.now();
    const dt = Math.max(1, now - d.lastT) / 1000;
    d.vx = d.vx * 0.6 + ((e.clientX - d.lastX) / dt) * 0.4;
    d.vy = d.vy * 0.6 + ((e.clientY - d.lastY) / dt) * 0.4;
    d.lastX = e.clientX;
    d.lastY = e.clientY;
    d.lastT = now;
    const size = curSize();
    const c = clampCentre({ x: e.clientX - d.dx, y: e.clientY - d.dy }, window.innerWidth, window.innerHeight, size);
    f.x = f.tx = c.x;
    f.y = f.ty = c.y;
  };
  const onGripUp = () => {
    const f = fl.current;
    const d = f.drag;
    if (!d) return;
    f.drag = null;
    setDragging(false);
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // a pause before letting go means no fling
    const still = performance.now() - d.lastT > 80;
    const t = settleTarget({ x: f.x, y: f.y }, still ? { x: 0, y: 0 } : { x: d.vx, y: d.vy }, vw, vh, curSize());
    f.tx = t.x;
    f.ty = t.y;
    try {
      localStorage.setItem(FLOAT_KEY, JSON.stringify({ fx: t.x / vw, fy: t.y / vh }));
    } catch {
      /* ignore */
    }
  };
  const nudge = (dx: number, dy: number) => {
    const f = fl.current;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const t = clampCentre({ x: f.tx + dx, y: f.ty + dy }, vw, vh, curSize());
    f.tx = t.x;
    f.ty = t.y;
  };

  // Resizing: drag the corner handle; the window's top-left corner stays put.
  const onResizeDown = (e: import('react').PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const size = curSize();
    const f = fl.current;
    sizeRef.current.resize = { x0: e.clientX, w0: size.w, left: f.x - size.w / 2, top: f.y - size.h / 2 };
    setDragging(true);
  };
  const onResizeMove = (e: import('react').PointerEvent) => {
    const r = sizeRef.current.resize;
    if (!r) return;
    sizeRef.current.w = Math.max(MIN_FLOAT_W, r.w0 + (e.clientX - r.x0));
    const size = curSize();
    const f = fl.current;
    f.x = f.tx = r.left + size.w / 2;
    f.y = f.ty = r.top + size.h / 2;
  };
  const onResizeUp = () => {
    if (!sizeRef.current.resize) return;
    sizeRef.current.resize = null;
    setDragging(false);
    const w = curSize().w;
    sizeRef.current.w = w;
    writeItem(SIZE_KEY, String(Math.round(w)));
    const f = fl.current;
    writeItem(FLOAT_KEY, JSON.stringify({ fx: f.tx / window.innerWidth, fy: f.ty / window.innerHeight }));
  };
  const resizeBy = (dw: number) => {
    sizeRef.current.w = Math.max(MIN_FLOAT_W, curSize().w + dw);
    writeItem(SIZE_KEY, String(Math.round(curSize().w)));
  };

  const popOut = (on: boolean) => {
    if (on) {
      // start floating where the player is now, so it doesn't jump
      const r = boxRef.current?.getBoundingClientRect();
      if (r && r.width > 0) {
        if (!sizeRef.current.w) sizeRef.current.w = Math.max(MIN_FLOAT_W, r.width);
        const c = clampCentre({ x: r.left + r.width / 2, y: r.top + r.height / 2 }, window.innerWidth, window.innerHeight, curSize());
        Object.assign(fl.current, { x: c.x, y: c.y, tx: c.x, ty: c.y, vx: 0, vy: 0 });
      }
    }
    setPopped(on);
    writeItem(POP_KEY, on ? '1' : null);
  };

  // Opening Now Playing brings a popped-out player back to its place there
  // (the same player moves: no reload, playback carries on).
  const npOpen = useStore((s) => s.nowPlayingOpen);
  const wasNpOpen = useRef(npOpen);
  useEffect(() => {
    if (npOpen && !wasNpOpen.current && poppedRef.current) popOut(false);
    wasNpOpen.current = npOpen;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [npOpen]);

  // Create the player once it is first needed.
  useEffect(() => {
    if (!active || playerRef.current) return;
    let cancelled = false;
    loadApi()
      .then((YT) => {
        if (cancelled || playerRef.current) return;
        playerRef.current = new YT.Player(mountRef.current, {
          host: 'https://www.youtube-nocookie.com',
          width: '100%',
          height: '100%',
          playerVars: { playsinline: 1, rel: 0, origin: window.location.origin },
          events: {
            onReady: () => {
              readyRef.current = true;
              sync();
            },
            onStateChange: (e: any) => {
              const p = playerRef.current;
              const whole = clipRef.current.start === 0 && clipRef.current.end === undefined;
              if (e.data === 1) ytReport({ playing: true, duration: whole ? p?.getDuration?.() || undefined : undefined });
              else if (e.data === 2) ytReport({ playing: false });
              else if (e.data === 0) reportEnded();
            },
            onError: (e: any) => ytReport({ error: ERRORS[e.data] ?? 'YouTube couldn’t play this video.' }),
          },
        });
      })
      .catch((err) => ytReport({ error: String(err.message ?? err) }));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  function reportEnded() {
    if (endedRef.current) return;
    endedRef.current = true;
    ytReport({ ended: true });
  }

  // Store → player.
  async function sync() {
    const p = playerRef.current;
    if (!p || !readyRef.current) return;
    const s = getState();
    const t = s.player.trackId ? s.index?.get(s.player.trackId)?.track : undefined;
    let vid = isYouTubeTrack(t) ? videoIdOf(t) || cachedDiscoverVideo(t!.id) : null;
    // Discover songs: find the video on YouTube the first time one is played
    if (isYouTubeTrack(t) && !vid && isDiscoverId(t!.id) && s.settings.youtubeApiKey.trim()) {
      const id = t!.id;
      const v = s.index?.get(id);
      if (resolvingRef.current === id) return;
      resolvingRef.current = id;
      if (loadedRef.current) p.pauseVideo?.();
      // skipping quickly past songs shouldn't spend a YouTube search on each one
      await new Promise((r) => window.setTimeout(r, 700));
      if (getState().player.trackId !== id) {
        resolvingRef.current = null;
        if (getState().player.trackId) void sync();
        return;
      }
      try {
        const found = await resolveDiscoverVideo(id, t!.title, v?.artistName ?? '', s.settings.youtubeApiKey.trim());
        if (!found) ytReport({ error: 'Couldn’t find this song on YouTube. Try another one.' });
      } catch (e) {
        ytReport({ error: e instanceof YouTubeError ? e.message : 'YouTube search failed.' });
      } finally {
        resolvingRef.current = null;
      }
      if (getState().player.trackId === id) void sync();
      return;
    }
    if (!vid || !s.settings.youtubeApiKey.trim()) {
      if (loadedRef.current) p.pauseVideo?.();
      return;
    }
    const clip = clipOf(t) ?? { start: 0 };
    const loadKey = `${vid}@${clip.start}`;
    if (loadedRef.current !== loadKey) {
      loadedRef.current = loadKey;
      clipRef.current = clip;
      endedRef.current = false;
      await ensureKidsStatus(t!.id, vid);
      if (loadedRef.current !== loadKey) return;
      const opts = { videoId: vid, startSeconds: clip.start + s.player.position, ...(clip.end !== undefined ? { endSeconds: clip.end } : {}) };
      if (s.player.playing && document.visibilityState === 'visible') p.loadVideoById(opts);
      else p.cueVideoById(opts);
      return;
    }
    const state = p.getPlayerState?.();
    if (s.player.playing && state !== 1 && state !== 3) p.playVideo();
    if (!s.player.playing && (state === 1 || state === 3)) p.pauseVideo();
  }

  useEffect(() => {
    let lastNonce = getState().player.seekNonce;
    const unsub = subscribe(() => {
      const s = getState();
      if (s.player.seekNonce !== lastNonce) {
        lastNonce = s.player.seekNonce;
        endedRef.current = false;
        playerRef.current?.seekTo?.(clipRef.current.start + s.player.position, true);
      }
      void sync();
    });
    // position reports while playing
    const iv = window.setInterval(() => {
      const p = playerRef.current;
      if (!p || !readyRef.current || !loadedRef.current) return;
      if (p.getPlayerState?.() !== 1) return;
      const now = p.getCurrentTime();
      const { start, end } = clipRef.current;
      if (end !== undefined && now >= end - 0.3) reportEnded();
      else ytReport({ position: Math.max(0, now - start) });
    }, 250);
    // no background playback
    const onVis = () => {
      if (document.visibilityState === 'hidden' && getState().player.playing && loadedRef.current) {
        playerRef.current?.pauseVideo?.();
        ytReport({ playing: false });
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      unsub();
      window.clearInterval(iv);
      document.removeEventListener('visibilitychange', onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Hiding the player pauses it.
  useEffect(() => {
    if (!shown && loadedRef.current && playerRef.current && readyRef.current) {
      playerRef.current.pauseVideo?.();
      if (getState().player.playing) ytReport({ playing: false });
    }
  }, [shown, trackId]);

  return (
    <div
      ref={boxRef}
      className={'yt-host docked' + (shown ? '' : ' off') + (dragging ? ' dragging' : '') + (zen ? ' zen' : '')}
      aria-hidden={!shown}
      style={glowStyle(trackId)}
    >
      <div className="yt-frame">
        <div ref={mountRef} />
      </div>
      {floating && (
        <button
          className="yt-grip"
          onPointerDown={onGripDown}
          onPointerMove={onGripMove}
          onPointerUp={onGripUp}
          onPointerCancel={onGripUp}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 60 : 20;
            if (e.key === 'ArrowUp') nudge(0, -step);
            else if (e.key === 'ArrowDown') nudge(0, step);
            else if (e.key === 'ArrowLeft') nudge(-step, 0);
            else if (e.key === 'ArrowRight') nudge(step, 0);
            else if (e.key === 'Home') nudge(window.innerWidth / 2 - fl.current.tx, window.innerHeight / 2 - fl.current.ty);
            else return;
            e.preventDefault();
          }}
          aria-label="Move the player (drag, or use arrow keys; Home centres it)"
          title="Drag to move"
        >
          <span aria-hidden="true" />
        </button>
      )}
      {floating && (
        <button
          className="yt-resize"
          onPointerDown={onResizeDown}
          onPointerMove={onResizeMove}
          onPointerUp={onResizeUp}
          onPointerCancel={onResizeUp}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === '+' || e.key === '=') resizeBy(40);
            else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === '-') resizeBy(-40);
            else return;
            e.preventDefault();
          }}
          aria-label="Resize the player (drag, or use arrow keys)"
          title="Drag to resize"
        >
          <span aria-hidden="true" />
        </button>
      )}
      {shown && !immersive && (
        <button
          className="yt-pop"
          onClick={() => popOut(!popped)}
          aria-label={popped ? 'Put the player back in its place' : 'Pop the player out: move and resize it anywhere'}
          title={popped ? 'Put back' : 'Pop out (move & resize)'}
        >
          {popped ? '⇲' : '⤢'}
        </button>
      )}
      <button
        className="yt-collapse"
        onClick={() => {
          playerRef.current?.pauseVideo?.();
          ytReport({ playing: false });
          setCollapsed(true);
        }} aria-label="Hide the YouTube player (pauses playback)" title="Hide player (pauses)">
        ×
      </button>
    </div>
  );
}

/** A soft glow in the song's own colour, so the window sits in its landscape. */
function glowStyle(trackId: string | null): CSSProperties | undefined {
  const v = trackId ? getState().index?.get(trackId) : undefined;
  if (!v) return undefined;
  const [r, g, b] = v.fingerprint.color.map((c) => Math.round(255 * Math.pow(Math.min(1, Math.max(0, c)), 1 / 2.2)));
  return { ['--yt-glow' as string]: `rgba(${r}, ${g}, ${b}, 0.45)` };
}

/** YouTube requires checking each embedded video's Made-for-Kids status. */
async function ensureKidsStatus(trackId: string, videoId: string) {
  const r = getState().userTracks.find((x) => x.id === trackId);
  if (!r || r.video.madeForKids !== null) return;
  try {
    const d = (await videosDetails([videoId], getState().settings.youtubeApiKey.trim())).get(videoId);
    if (d) updateVideoMeta(trackId, { madeForKids: d.madeForKids, durationSec: d.durationSec ?? r.video.durationSec, ...(r.video.chapters === undefined ? { chapters: d.chapters } : {}) });
  } catch {
    /* the privacy-enhanced host is used either way */
  }
}
