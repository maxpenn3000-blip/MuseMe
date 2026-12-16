/**
 * YouTube inside the main search: results for what you typed, and the
 * progress of songs being added (from results or pasted links).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { focusTrack, importFromYouTube, openSearch, setPanel, useStore, type ImportItem } from '../state/store';
import { searchPlaylists, searchVideos, wantsPlaylists, YouTubeError, type PlaylistResult, type SearchResult } from '../services/youtube';
import { trackIdForVideo } from '../services/userTracks';
import { YouTubeBadge } from './YouTubeBadge';

const STATUS_LABEL: Record<ImportItem['status'], string> = {
  fetching: 'Adding…',
  analysing: 'Added · analysing…',
  done: 'Added',
  unanalysed: 'Added · not analysed',
  error: 'Not added',
};

// Results per query for this session: a YouTube search costs 1% of the daily quota.
const cache = new Map<string, SearchResult[]>();
const plCache = new Map<string, PlaylistResult[]>();

/** Playlists on YouTube for the query: searched at once for album / tape / playlist queries, else on request. */
function PlaylistResults({ q, apiKey }: { q: string; apiKey: string }) {
  const k = q.toLowerCase();
  const [asked, setAsked] = useState(false);
  const [list, setList] = useState<PlaylistResult[] | null>(plCache.get(k) ?? null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const auto = wantsPlaylists(q);
  useEffect(() => {
    setAsked(false);
    setList(plCache.get(k) ?? null);
    setErr(null);
  }, [k]);
  useEffect(() => {
    if (!(auto || asked) || plCache.has(k)) return;
    let live = true;
    setBusy(true);
    searchPlaylists(q, apiKey)
      .then((r) => {
        plCache.set(k, r);
        if (live) setList(r);
      })
      .catch((e) => live && setErr(e instanceof YouTubeError ? e.message : 'Playlist search failed.'))
      .finally(() => live && setBusy(false));
    return () => {
      live = false;
    };
  }, [auto, asked, k, q, apiKey]);

  if (!list && !auto && !asked) {
    return (
      <button className="text-btn yt-pl-more" onClick={() => setAsked(true)}>
        Show playlists and albums for “{q}”
      </button>
    );
  }
  return (
    <div className="yt-playlists">
      <h4>Playlists &amp; albums</h4>
      {busy && !list && <div className="loading-line" aria-label="Searching YouTube playlists" />}
      {err && <p className="error-text" role="alert">{err}</p>}
      {list && list.length === 0 && <p className="muted small">No playlists found.</p>}
      {list && list.length > 0 && (
        <ul className="yt-results">
          {list.map((r) => (
            <li key={r.playlistId}>
              <button
                className="yt-r-main"
                onClick={() => void importFromYouTube(`https://www.youtube.com/playlist?list=${r.playlistId}`, { play: true })}
                aria-label={`Play the playlist ${r.title} and add its songs to My Library`}
              >
                {r.thumbnail ? <img src={r.thumbnail} alt="" width={128} height={72} loading="lazy" /> : <span className="yt-r-ph" />}
                <span className="yt-r-text">
                  <span className="yt-r-title">{r.title}</span>
                  <span className="yt-r-sub">Playlist · {r.channel}</span>
                </span>
              </button>
              <button className="pill-btn" onClick={() => void importFromYouTube(`https://www.youtube.com/playlist?list=${r.playlistId}`)} aria-label={`Add every song of ${r.title} to My Library`}>
                + Add all
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Typing pauses longer than this search YouTube (Enter searches at once). */
export const YT_DEBOUNCE_MS = 900;

export function ImportStatus() {
  const imports = useStore((s) => s.imports);
  if (!imports.length) return null;
  return (
    <ul className="import-list" aria-live="polite" aria-label="Songs being added">
      {imports.map((it) => (
        <li key={it.key} className={'imp-' + it.status}>
          <span className="imp-dot" aria-hidden="true" />
          <span className="imp-text">
            <span className="imp-label">{it.label}</span>
            <span className="imp-status">
              {STATUS_LABEL[it.status]}
              {it.message && it.status !== 'done' ? ` — ${it.message}` : ''}
            </span>
          </span>
          {it.trackId && it.status !== 'error' && it.status !== 'fetching' && (
            <button className="link-btn" onClick={() => { openSearch(false); focusTrack(it.trackId!, 'library'); }}>
              Show
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

export function YouTubeResults({ query, submitNonce }: { query: string; submitNonce: number }) {
  const key = useStore((s) => s.settings.youtubeApiKey.trim());
  const userTracks = useStore((s) => s.userTracks);
  const have = useMemo(() => new Set(userTracks.filter((r) => !r.clip).map((r) => r.video.videoId)), [userTracks]);
  const q = query.trim();
  const [results, setResults] = useState<SearchResult[] | null>(cache.get(q.toLowerCase()) ?? null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const reqId = useRef(0);

  const run = async (text: string) => {
    const k = text.toLowerCase();
    if (cache.has(k)) {
      setResults(cache.get(k)!);
      setErr(null);
      return;
    }
    const id = ++reqId.current;
    setBusy(true);
    try {
      const r = await searchVideos(text, key);
      cache.set(k, r);
      if (id === reqId.current) {
        setResults(r);
        setErr(null);
      }
    } catch (e) {
      if (id === reqId.current) setErr(e instanceof YouTubeError ? e.message : 'YouTube search failed.');
    } finally {
      if (id === reqId.current) setBusy(false);
    }
  };

  // search when typing pauses
  useEffect(() => {
    if (!key || q.length < 2) {
      setResults(null);
      return;
    }
    const cached = cache.get(q.toLowerCase());
    if (cached) {
      setResults(cached);
      return;
    }
    const t = window.setTimeout(() => void run(q), YT_DEBOUNCE_MS);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, key]);

  // Enter: search now
  useEffect(() => {
    if (submitNonce && key && q.length >= 2) void run(q);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [submitNonce]);

  if (q.length < 2) return null;
  return (
    <div className="section yt-section">
      <h3>
        On <YouTubeBadge />
      </h3>
      {!key ? (
        <p className="muted small">
          Add your YouTube API key to search YouTube here. You can still paste a YouTube link into the search bar.{' '}
          <button className="link-btn" onClick={() => setPanel('settings')}>Settings</button>
        </p>
      ) : (
        <>
          {busy && !results && <div className="loading-line" aria-label="Searching YouTube" />}
          {err && <p className="error-text" role="alert">{err}</p>}
          <PlaylistResults q={q} apiKey={key} />
          {results && results.length === 0 && <p className="muted small">No music videos found.</p>}
          {results && results.length > 0 && (
            <ul className="yt-results">
              {results.map((r) => {
                const added = have.has(r.videoId);
                const play = () => {
                  if (added) {
                    openSearch(false);
                    focusTrack(trackIdForVideo(r.videoId), 'library');
                  }
                  void importFromYouTube(r.videoId, { play: true });
                };
                return (
                  <li key={r.videoId}>
                    <button className="yt-r-main" onClick={play} aria-label={`Play ${r.rawTitle}${added ? '' : ' and add it to My Library'}`}>
                      <img src={r.thumbnail} alt="" width={128} height={72} loading="lazy" />
                      <span className="yt-r-text">
                        <span className="yt-r-title">{r.rawTitle}</span>
                        <span className="yt-r-sub">{r.channel}</span>
                      </span>
                    </button>
                    <button
                      className={'pill-btn' + (added ? ' on' : '')}
                      onClick={() => (added ? play() : void importFromYouTube(r.videoId))}
                      aria-label={added ? `${r.rawTitle} is in My Library` : `Add ${r.rawTitle} to My Library`}
                    >
                      {added ? '✓' : '+ Add'}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
