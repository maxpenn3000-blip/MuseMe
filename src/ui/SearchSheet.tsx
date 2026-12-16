import { useEffect, useMemo, useRef, useState } from 'react';
import type { TrackId } from '../data/types';
import { isNewRelease, searchTracks, trendingScore } from '../engine/search';
import { addToLibrary, focusTrack, getState, loadTrack, openSearch, requestAddToPlaylist, select, setSearch, useStore } from '../state/store';
import { CloseIcon, SearchIcon } from './icons';
import { TrackRow } from './TrackRow';
import { importFromYouTube } from '../state/store';
import { parseYouTubeLinks } from '../services/youtube';
import { ImportStatus, YouTubeResults } from './YouTubeSearch';

/** The search bar takes YouTube links too: anything mentioning youtu(.be/be.com). */
const looksLikeLink = (q: string) => /youtu\.?be|youtube\.com/i.test(q) && parseYouTubeLinks(q).videoIds.length + parseYouTubeLinks(q).playlistIds.length > 0;

const DISCOVER_CHIPS = ['trending', 'new releases', 'remixes', 'covers', 'late night', 'dreamy', 'like Study Rain', '174 bpm', 'a minor', 'acoustic'];
const LIBRARY_CHIPS = ['melancholic', 'energetic', 'remix', 'instrumental', 'dark', 'bright', 'focus'];

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function SearchSheet() {
  const open = useStore((s) => s.search.open);
  const scope = useStore((s) => s.search.scope);
  const query = useStore((s) => s.search.query);
  const index = useStore((s) => s.index);
  const libraryIds = useStore((s) => s.libraryIds);
  const recommendations = useStore((s) => s.recommendations);
  const library = useStore((s) => s.library);
  const inputRef = useRef<HTMLInputElement>(null);
  const debounced = useDebounced(query, 120);
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<TrackId[]>([]);
  const toggle = (id: TrackId) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const rowProps = { selecting, onToggle: toggle };
  const pending = debounced !== query;
  const [submitNonce, setSubmitNonce] = useState(0);

  // a pasted link is added (and played) straight away
  useEffect(() => {
    if (!open || !looksLikeLink(query)) return;
    const links = parseYouTubeLinks(query);
    setSearch({ query: '' });
    void importFromYouTube(query, { play: links.videoIds.length === 1 && !links.playlistIds.length });
  }, [query, open]);

  useEffect(() => {
    if (open) window.setTimeout(() => inputRef.current?.focus(), 50);
  }, [open, scope]);

  const result = useMemo(() => {
    if (!index || !debounced.trim()) return null;
    const ids = scope === 'library' ? [...libraryIds] : index.allIds;
    return searchTracks(index, debounced, { ids, limit: 50 });
  }, [index, debounced, scope, libraryIds]);

  const sections = useMemo(() => {
    if (!index) return [];
    if (scope === 'library') {
      const recent = [...library].sort((a, b) => b.addedAt - a.addedAt).slice(0, 12).map((e) => e.trackId);
      return [{ title: 'Recently added', ids: recent, notes: new Map<TrackId, string>() }];
    }
    const trending = [...index.allIds]
      .sort((a, b) => trendingScore(index.get(b)!) - trendingScore(index.get(a)!))
      .slice(0, 6);
    const fresh = index.allIds.filter((id) => isNewRelease(index.get(id)!)).sort((a, b) => index.get(b)!.track.releaseDate.localeCompare(index.get(a)!.track.releaseDate)).slice(0, 6);
    const recs = recommendations.slice(0, 8);
    return [
      { title: 'Recommended for you', ids: recs.map((r) => r.id), notes: new Map(recs.map((r) => [r.id, r.explanation])) },
      { title: 'Trending', ids: trending, notes: new Map<TrackId, string>() },
      { title: 'New releases', ids: fresh, notes: new Map(fresh.map((id) => [id, index.get(id)!.track.releaseDate])) },
    ];
  }, [index, scope, recommendations, library]);

  if (!open) return null;

  /** Tapping a result adds it to My Library (if it isn't there yet) and plays it. */
  const openTrack = (id: TrackId) => {
    if (!getState().libraryIds.has(id)) addToLibrary(id);
    loadTrack(id, { autoplay: true });
    focusTrack(id, 'library');
    select(id);
    openSearch(false);
  };

  return (
    <section className="sheet search-sheet" role="dialog" aria-label="Search music" aria-modal="false">
      <div className="sheet-head">
        <form
          className="search-field"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            // Enter opens a clear local match; otherwise it searches YouTube now
            const top = result?.hits[0] && index?.get(result.hits[0].id);
            const q = query.trim().toLowerCase();
            if (top && q && (top.track.title.toLowerCase().includes(q) || top.artistName.toLowerCase().includes(q))) openTrack(top.track.id);
            else if (scope === 'library' && top) openTrack(top.track.id);
            else if (scope !== 'library') setSubmitNonce((n) => n + 1);
          }}
        >
          <SearchIcon />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setSearch({ query: e.target.value })}
            onKeyDown={(e) => e.key === 'Escape' && openSearch(false)}
            placeholder={scope === 'library' ? 'Search My Library, or paste a link to add' : 'Songs, artists, moods, or paste a YouTube link'}
            aria-label={scope === 'library' ? 'Search My Library' : 'Search Discover'}
            enterKeyHint="search"
            autoComplete="off"
            spellCheck={false}
          />
          {query && (
            <button type="button" className="icon-btn small" onClick={() => setSearch({ query: '' })} aria-label="Clear search">
              <CloseIcon width={16} height={16} />
            </button>
          )}
        </form>
        <button className="icon-btn" onClick={() => openSearch(false)} aria-label="Close search">
          <CloseIcon />
        </button>
      </div>
      <div className="scope-toggle" role="tablist" aria-label="Search scope">
        <button role="tab" aria-selected={scope === 'discover'} className={scope === 'discover' ? 'on' : ''} onClick={() => setSearch({ scope: 'discover' })}>
          Discover
        </button>
        <button role="tab" aria-selected={scope === 'library'} className={scope === 'library' ? 'on' : ''} onClick={() => setSearch({ scope: 'library' })}>
          My Library <span className="count">{libraryIds.size}</span>
        </button>
      </div>
      <div className="select-bar">
        <button
          className={'text-btn' + (selecting ? ' on' : '')}
          onClick={() => {
            setSelecting(!selecting);
            setPicked([]);
          }}
          aria-pressed={selecting}
        >
          {selecting ? 'Done selecting' : 'Select songs'}
        </button>
        {selecting && (
          <span className="select-actions">
            <span className="muted small">{picked.length} selected</span>
            <button className="pill-btn" disabled={!picked.length} onClick={() => { picked.forEach((id) => getState().libraryIds.has(id) || addToLibrary(id)); setPicked([]); setSelecting(false); }}>
              + Library
            </button>
            <button className="pill-btn primary" disabled={!picked.length} onClick={() => { requestAddToPlaylist(picked); setPicked([]); setSelecting(false); }}>
              Add to playlist
            </button>
          </span>
        )}
      </div>
      <div className="chips" aria-label="Suggestions">
        {(scope === 'library' ? LIBRARY_CHIPS : DISCOVER_CHIPS).map((c) => (
          <button key={c} className="chip" onClick={() => setSearch({ query: c })}>
            {c}
          </button>
        ))}
      </div>
      <div className="sheet-body" aria-live="polite" aria-busy={pending}>
        {pending && <div className="loading-line" aria-label="Searching" />}
        <ImportStatus />
        {result ? (
          <>
            {result.interpretation.length > 0 && (
              <div className="interpretation">
                {result.interpretation.map((t) => (
                  <span key={t}>{t}</span>
                ))}
              </div>
            )}
            {(result.artists.length > 0 || result.albums.length > 0) && (
              <div className="entity-row">
                {result.artists.map((a) => (
                  <button key={a.id} className="entity" onClick={() => setSearch({ query: a.name })}>
                    <span className="entity-kind">Artist</span>
                    {a.name}
                    <span className="count">{a.count}</span>
                  </button>
                ))}
                {result.albums.map((a) => (
                  <button key={a.id} className="entity" onClick={() => setSearch({ query: a.title })}>
                    <span className="entity-kind">Album</span>
                    {a.title}
                    <span className="count">{a.count}</span>
                  </button>
                ))}
              </div>
            )}
            {result.hits.length === 0 ? (
              <div className="empty-results">
                <p>No matches in {scope === 'library' ? 'My Library' : 'Discover'}.</p>
                {scope === 'library' && (
                  <button className="text-btn" onClick={() => setSearch({ scope: 'discover' })}>
                    Search Discover and YouTube instead
                  </button>
                )}
              </div>
            ) : (
              <ul className="track-list">
                {result.hits.map((h) => (
                  <TrackRow key={h.id} id={h.id} note={h.reasons[0]} onOpen={openTrack} {...rowProps} selected={picked.includes(h.id)} />
                ))}
              </ul>
            )}
          </>
        ) : (
          sections.map((sec) =>
            sec.ids.length ? (
              <div key={sec.title} className="section">
                <h3>{sec.title}</h3>
                <ul className="track-list">
                  {sec.ids.map((id) => (
                    <TrackRow key={id} id={id} note={sec.notes.get(id)} onOpen={openTrack} {...rowProps} selected={picked.includes(id)} />
                  ))}
                </ul>
              </div>
            ) : scope === 'library' ? (
              <div key={sec.title} className="empty-results">
                <p>Your library is empty. Search Discover and add songs to grow your landscape.</p>
                <button className="text-btn" onClick={() => setSearch({ scope: 'discover' })}>
                  Search Discover
                </button>
              </div>
            ) : null,
          )
        )}
        {/* My Library searches only your own songs; YouTube is searched from Discover */}
        {scope !== 'library' && <YouTubeResults query={debounced} submitNonce={submitNonce} />}
        <p className="provenance">
          Discover holds real popular songs (ListenBrainz) placed by measured features (AcousticBrainz). Songs play in YouTube’s own player; your own songs get their colour from AcousticBrainz or from Sonic Listener on your PC.
        </p>
      </div>
    </section>
  );
}
