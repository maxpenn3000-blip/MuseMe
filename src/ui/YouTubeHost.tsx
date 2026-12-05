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
 * The player sits in a "slot": the immersive view's corner, else the Now
 * Playing artwork, else a small dock above the mini-player. It is one iframe
 * that moves between slots, so playback never restarts.
 */
import { useEffect, useRef, useState } from 'react';
import { getState, subscribe, updateVideoMeta, useStore, ytReport } from '../state/store';
import { isYouTubeTrack, videoIdOf } from '../services/userTracks';
import { videosDetails } from '../services/youtube';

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

const SLOT_ORDER = ['imm', 'np'];
const ERRORS: Record<number, string> = {
  2: 'YouTube couldn’t play this video (bad id).',
  5: 'YouTube’s player failed on this video.',
  100: 'This video was removed or made private.',
  101: 'The owner doesn’t allow this video to be played in other apps.',
  150: 'The owner doesn’t allow this video to be played in other apps.',
};

export function YouTubeHost() {
  const trackId = useStore((s) => s.player.trackId);
  const isYt = useStore((s) => !!s.player.trackId && isYouTubeTrack(s.index?.get(s.player.trackId)?.track));
  const hasKey = useStore((s) => !!s.settings.youtubeApiKey.trim());
  const playing = useStore((s) => s.player.playing);
  const [collapsed, setCollapsed] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const mountRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<any>(null);
  const readyRef = useRef(false);
  const loadedRef = useRef<string | null>(null);
  const active = isYt && hasKey;
  const shown = active && !collapsed;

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
      let slot: HTMLElement | null = null;
      for (const name of SLOT_ORDER) {
        const el = document.querySelector<HTMLElement>(`[data-yt-slot="${name}"]`);
        if (!el || el.offsetParent === null) continue;
        // only use a slot that is mostly on screen (e.g. not scrolled away)
        const r = el.getBoundingClientRect();
        const visW = Math.min(r.right, window.innerWidth) - Math.max(r.left, 0);
        const visH = Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0);
        if (visW > 0 && visH > 0 && visW * visH >= 0.75 * r.width * r.height) {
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
  }, [shown]);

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
              if (e.data === 1) ytReport({ playing: true, duration: p?.getDuration?.() || undefined });
              else if (e.data === 2) ytReport({ playing: false });
              else if (e.data === 0) ytReport({ ended: true });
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

  // Store → player.
  async function sync() {
    const p = playerRef.current;
    if (!p || !readyRef.current) return;
    const s = getState();
    const t = s.player.trackId ? s.index?.get(s.player.trackId)?.track : undefined;
    const vid = isYouTubeTrack(t) ? videoIdOf(t) : null;
    if (!vid || !s.settings.youtubeApiKey.trim()) {
      if (loadedRef.current) p.pauseVideo?.();
      return;
    }
    if (loadedRef.current !== vid) {
      loadedRef.current = vid;
      await ensureKidsStatus(t!.id, vid);
      if (loadedRef.current !== vid) return;
      if (s.player.playing && document.visibilityState === 'visible') p.loadVideoById({ videoId: vid, startSeconds: s.player.position });
      else p.cueVideoById({ videoId: vid, startSeconds: s.player.position });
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
        playerRef.current?.seekTo?.(s.player.position, true);
      }
      void sync();
    });
    // position reports while playing
    const iv = window.setInterval(() => {
      const p = playerRef.current;
      if (!p || !readyRef.current || !loadedRef.current) return;
      if (p.getPlayerState?.() === 1) ytReport({ position: p.getCurrentTime() });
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
    <div ref={boxRef} className={'yt-host docked' + (shown ? '' : ' off')} aria-hidden={!shown}>
      <div className="yt-frame">
        <div ref={mountRef} />
      </div>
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

/** YouTube requires checking each embedded video's Made-for-Kids status. */
async function ensureKidsStatus(trackId: string, videoId: string) {
  const r = getState().userTracks.find((x) => x.id === trackId);
  if (!r || r.video.madeForKids !== null) return;
  try {
    const d = (await videosDetails([videoId], getState().settings.youtubeApiKey.trim())).get(videoId);
    if (d) updateVideoMeta(trackId, { madeForKids: d.madeForKids, durationSec: d.durationSec ?? r.video.durationSec });
  } catch {
    /* the privacy-enhanced host is used either way */
  }
}
