/**
 * Add music: paste YouTube links (videos or playlists), or search YouTube.
 * Musi has no export, so this is how a Musi library is rebuilt here.
 */
import { useEffect, useRef, useState } from 'react';
import { focusTrack, importFromYouTube, setAddMusicOpen, setPanel, useStore } from '../state/store';
import { searchVideos, YouTubeError, type SearchResult } from '../services/youtube';
import { trackIdForVideo } from '../services/userTracks';
import { CloseIcon, SearchIcon } from './icons';
import { YouTubeBadge } from './YouTubeBadge';

const STATUS_LABEL = {
  fetching: 'Fetching from YouTube…',
  analysing: 'Looking up audio analysis…',
  done: 'Added',
  unanalysed: 'Added · not analysed',
  error: 'Not added',
} as const;

export function AddMusicSheet() {
  const open = useStore((s) => s.addMusicOpen);
  const imports = useStore((s) => s.imports);
  const key = useStore((s) => s.settings.youtubeApiKey.trim());
  const userTracks = useStore((s) => s.userTracks);
  const [tab, setTab] = useState<'paste' | 'search'>('paste');
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [searchErr, setSearchErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement & HTMLInputElement>(null);

  useEffect(() => {
    if (open) window.setTimeout(() => inputRef.current?.focus(), 50);
  }, [open, tab]);

  if (!open) return null;
  const have = new Set(userTracks.map((r) => r.video.videoId));

  const runSearch = async () => {
    if (!q.trim()) return;
    setBusy(true);
    setSearchErr(null);
    try {
      setResults(await searchVideos(q.trim(), key));
    } catch (e) {
      setResults(null);
      setSearchErr(e instanceof YouTubeError ? e.message : 'Search failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="sheet add-music-sheet" role="dialog" aria-label="Add music">
      <div className="sheet-head">
        <h2>Add music</h2>
        <button className="icon-btn" onClick={() => setAddMusicOpen(false)} aria-label="Close add music">
          <CloseIcon />
        </button>
      </div>
      <div className="sheet-body">
        <div className="segmented" role="tablist" aria-label="How to add">
          <button role="tab" aria-selected={tab === 'paste'} className={tab === 'paste' ? 'on' : ''} onClick={() => setTab('paste')}>
            Paste links
          </button>
          <button role="tab" aria-selected={tab === 'search'} className={tab === 'search' ? 'on' : ''} onClick={() => setTab('search')}>
            Search YouTube
          </button>
        </div>

        {tab === 'paste' ? (
          <form
            className="section"
            onSubmit={(e) => {
              e.preventDefault();
              if (!text.trim()) return;
              void importFromYouTube(text);
              setText('');
            }}
          >
            <p className="muted small">
              Paste YouTube or YouTube Music links — one or many, videos or playlists. In Musi, open a song’s menu and use Share to copy its YouTube link.
            </p>
            <textarea
              ref={inputRef}
              className="paste-box"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={'https://youtu.be/…\nhttps://www.youtube.com/watch?v=…\nhttps://www.youtube.com/playlist?list=…'}
              aria-label="YouTube links"
              rows={4}
            />
            <div className="row-btns">
              <button type="submit" className="pill-btn primary" disabled={!text.trim()}>
                Add to My Library
              </button>
            </div>
            {!key && <p className="muted small">Without a YouTube API key, single videos can be added and coloured, but playlists can’t be read and songs can’t play yet. <button type="button" className="link-btn" onClick={() => setPanel('settings')}>Add a key in Settings</button></p>}
          </form>
        ) : (
          <div className="section">
            {!key ? (
              <p className="muted small">
                Searching YouTube needs your own API key. <button className="link-btn" onClick={() => setPanel('settings')}>Add one in Settings</button>
              </p>
            ) : (
              <>
                <form
                  className="search-field"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void runSearch();
                  }}
                >
                  <SearchIcon />
                  <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Song, artist…" aria-label="Search YouTube" enterKeyHint="search" />
                  <button type="submit" className="pill-btn" disabled={busy || !q.trim()}>
                    {busy ? 'Searching…' : 'Search'}
                  </button>
                </form>
                <p className="muted small">Each search uses 1% of the free daily quota.</p>
                {searchErr && <p className="error-text" role="alert">{searchErr}</p>}
                {results && results.length === 0 && <p className="muted">No music videos found.</p>}
                {results && results.length > 0 && (
                  <ul className="yt-results">
                    {results.map((r) => {
                      const added = have.has(r.videoId);
                      return (
                        <li key={r.videoId}>
                          <img src={r.thumbnail} alt="" width={128} height={72} loading="lazy" />
                          <span className="yt-r-text">
                            <span className="yt-r-title">{r.rawTitle}</span>
                            <span className="yt-r-sub">
                              {r.channel} · <YouTubeBadge href={`https://www.youtube.com/watch?v=${r.videoId}`} />
                            </span>
                          </span>
                          <button
                            className={'pill-btn' + (added ? ' on' : '')}
                            onClick={() => (added ? focusTrack(trackIdForVideo(r.videoId), 'library') : void importFromYouTube(r.videoId))}
                            aria-label={added ? `Show ${r.rawTitle} in My Library` : `Add ${r.rawTitle}`}
                          >
                            {added ? '✓ Added' : '+ Add'}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </>
            )}
          </div>
        )}

        {imports.length > 0 && (
          <div className="section">
            <h3>This session</h3>
            <ul className="import-list" aria-live="polite">
              {imports.map((it) => (
                <li key={it.key} className={'imp-' + it.status}>
                  <span className="imp-dot" aria-hidden="true" />
                  <span className="imp-text">
                    <span className="imp-label">{it.label}</span>
                    <span className="imp-status">
                      {STATUS_LABEL[it.status]}
                      {it.message ? ` — ${it.message}` : ''}
                    </span>
                  </span>
                  {it.trackId && (it.status === 'done' || it.status === 'unanalysed') && (
                    <button className="link-btn" onClick={() => { setAddMusicOpen(false); focusTrack(it.trackId!, 'library'); }}>
                      Show
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        <p className="provenance">
          Songs play in YouTube’s own player, which must stay visible while it plays — so playback stops when the app is in the background or the screen is locked.
          Colours come from AcousticBrainz measurements (a frozen 2022 dataset) when the song is found there; otherwise the song is shown grey in “Not yet analysed”.
        </p>
      </div>
    </section>
  );
}
