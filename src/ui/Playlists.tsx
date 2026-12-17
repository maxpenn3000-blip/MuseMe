import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { TrackId } from '../data/types';
import { addTracks, type Playlist } from '../engine/playlists';
import {
  addToPlaylist,
  closeAddToPlaylist,
  createPlaylistWith,
  deletePlaylist,
  getState,
  LIKED_ID,
  likedPlaylist,
  movePlaylistTrack,
  openPlaylist,
  playPlaylist,
  removeFromPlaylistAt,
  renamePlaylistById,
  setPlaylistsOpen,
  toggleLike,
  useStore,
} from '../state/store';
import { artworkCss, formatDuration } from './artwork';
import { ChevronLeftIcon, CloseIcon, DownIcon, PlayIcon, PlusIcon, ShuffleIcon, TrashIcon, UpIcon } from './icons';

/** 2×2 mosaic of the first four tracks' generated artwork. */
export function PlaylistArt({ ids, size = 46, liked }: { ids: TrackId[]; size?: number; liked?: boolean }) {
  const index = useStore((s) => s.index);
  const style: CSSProperties = { width: size, height: size };
  if (liked) return <span className="pl-art liked" style={style} aria-hidden="true">♥</span>;
  const views = ids.slice(0, 4).map((id) => index?.get(id)).filter(Boolean);
  if (views.length < 4)
    return <span className="pl-art" style={{ ...style, background: views[0] ? artworkCss(views[0]) : undefined }} aria-hidden="true" />;
  return (
    <span className="pl-art mosaic" style={style} aria-hidden="true">
      {views.map((v, i) => (
        <span key={i} style={{ background: artworkCss(v!) }} />
      ))}
    </span>
  );
}

function totalDuration(ids: TrackId[]): string {
  const idx = getState().index;
  const sec = ids.reduce((s, id) => s + (idx?.get(id)?.track.durationSec ?? 0), 0);
  const m = Math.round(sec / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
}

function NewPlaylistForm({ ids, onDone, autoFocus = true }: { ids: TrackId[]; onDone: (p: Playlist) => void; autoFocus?: boolean }) {
  const [name, setName] = useState('');
  return (
    <form
      className="new-pl"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        onDone(createPlaylistWith(name, ids));
        setName('');
      }}
    >
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="New playlist name"
        aria-label="New playlist name"
        maxLength={80}
        autoFocus={autoFocus}
      />
      <button className="pill-btn primary" disabled={!name.trim()} type="submit">
        Create
      </button>
    </form>
  );
}

// ── Add-to-playlist picker (one or many tracks) ───────────────────────────

export function AddToPlaylistDialog() {
  const ids = useStore((s) => s.addToPlaylistIds);
  const playlists = useStore((s) => s.playlists);
  const index = useStore((s) => s.index);
  const [pending, setPending] = useState<{ pl: Playlist; dupes: TrackId[] } | null>(null);
  const [creating, setCreating] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setPending(null);
    setCreating(false);
    if (ids) window.setTimeout(() => dialogRef.current?.querySelector<HTMLElement>('button, input')?.focus(), 30);
  }, [ids]);
  if (!ids || !index) return null;
  const single = ids.length === 1 ? index.get(ids[0]) : null;

  const choose = (pl: Playlist) => {
    const dry = addTracks(pl, ids);
    if (dry.duplicates.length) {
      setPending({ pl, dupes: dry.duplicates });
      return;
    }
    addToPlaylist(pl.id, ids);
    closeAddToPlaylist();
  };

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && closeAddToPlaylist()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Add to playlist" ref={dialogRef} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), closeAddToPlaylist())}>
        <div className="popover-head">
          <h2>{single ? <>Add “{single.track.title}”</> : <>Add {ids.length} songs</>} to playlist</h2>
          <button className="icon-btn small" onClick={closeAddToPlaylist} aria-label="Cancel">
            <CloseIcon width={18} height={18} />
          </button>
        </div>
        {pending ? (
          <div className="dupe-confirm" role="alertdialog" aria-label="Duplicate songs">
            <p>
              {pending.dupes.length === ids.length
                ? ids.length === 1
                  ? <>This song is already in “{pending.pl.name}”.</>
                  : <>All {ids.length} songs are already in “{pending.pl.name}”.</>
                : <>{pending.dupes.length} of {ids.length} songs are already in “{pending.pl.name}”.</>}
            </p>
            <div className="row-btns">
              <button className="pill-btn" onClick={() => { addToPlaylist(pending.pl.id, ids, { allowDuplicates: true }); closeAddToPlaylist(); }}>
                Add anyway
              </button>
              {pending.dupes.length < ids.length ? (
                <button className="pill-btn primary" onClick={() => { addToPlaylist(pending.pl.id, ids); closeAddToPlaylist(); }}>
                  Skip duplicates
                </button>
              ) : (
                <button className="pill-btn primary" onClick={() => setPending(null)}>
                  Don’t add
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            <ul className="pl-pick">
              {playlists.map((pl) => {
                const contains = ids.every((id) => pl.trackIds.includes(id));
                return (
                  <li key={pl.id}>
                    <button onClick={() => choose(pl)}>
                      <PlaylistArt ids={pl.trackIds} size={40} />
                      <span className="fam-text">
                        <span className="fam-title">{pl.name}</span>
                        <span className="fam-sub">
                          {pl.trackIds.length} song{pl.trackIds.length === 1 ? '' : 's'}
                          {contains ? ' · already added' : ''}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {playlists.length === 0 || creating ? (
              <NewPlaylistForm ids={ids} onDone={() => closeAddToPlaylist()} />
            ) : (
              <button className="pill-btn" onClick={() => setCreating(true)}>
                <PlusIcon width={16} height={16} /> New playlist
              </button>
            )}
            <p className="provenance">Playlists store references to tracks — nothing is downloaded. Songs from Discover are also filed in My Library.</p>
          </>
        )}
      </div>
    </div>
  );
}

// ── Playlists sheet (list + detail) ───────────────────────────────────────

export function PlaylistsSheet() {
  const open = useStore((s) => s.playlistsOpen);
  const openId = useStore((s) => s.openPlaylistId);
  if (!open) return null;
  return (
    <section className="sheet playlists-sheet" role="dialog" aria-label="Playlists">
      {openId ? <PlaylistDetail id={openId} /> : <PlaylistList />}
    </section>
  );
}

export function PlaylistList({ embedded }: { embedded?: boolean } = {}) {
  const playlists = useStore((s) => s.playlists);
  const likes = useStore((s) => s.likes);
  const [creating, setCreating] = useState(false);
  return (
    <>
      {!embedded && (
        <div className="sheet-head">
          <h2>Playlists</h2>
          <button className="icon-btn" onClick={() => setPlaylistsOpen(false)} aria-label="Close playlists">
            <CloseIcon />
          </button>
        </div>
      )}
      <div className={embedded ? 'lib-section' : 'sheet-body'}>
        <p className="muted small">Playlists organise your library — the landscape stays one place. Open one to see its path through it.</p>
        {creating ? (
          <NewPlaylistForm ids={[]} onDone={(p) => { setCreating(false); openPlaylist(p.id); }} />
        ) : (
          <button className="pill-btn new-pl-btn" onClick={() => setCreating(true)}>
            <PlusIcon width={16} height={16} /> New playlist
          </button>
        )}
        <ul className="pl-list">
          <li>
            <button onClick={() => openPlaylist(LIKED_ID)}>
              <PlaylistArt ids={[]} liked />
              <span className="fam-text">
                <span className="fam-title">Liked songs</span>
                <span className="fam-sub">{likes.size} song{likes.size === 1 ? '' : 's'}</span>
              </span>
            </button>
          </li>
          {playlists.map((pl) => (
            <li key={pl.id}>
              <button onClick={() => openPlaylist(pl.id)}>
                <PlaylistArt ids={pl.trackIds} />
                <span className="fam-text">
                  <span className="fam-title">{pl.name}</span>
                  <span className="fam-sub">
                    {pl.trackIds.length} song{pl.trackIds.length === 1 ? '' : 's'} · {totalDuration(pl.trackIds)}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        {playlists.length === 0 && <p className="empty-results">No playlists yet. Create one, or use “Add to playlist” from search, song details or Now Playing.</p>}
      </div>
    </>
  );
}

export function PlaylistDetail({ id }: { id: string }) {
  const liked = id === LIKED_ID;
  const pl = useStore((s) => (liked ? null : s.playlists.find((p) => p.id === id) ?? null));
  const likes = useStore((s) => s.likes);
  const index = useStore((s) => s.index);
  const libraryIds = useStore((s) => s.libraryIds);
  const nowTrack = useStore((s) => (s.player.source?.id === id ? s.player.trackId : null));
  const playing = useStore((s) => s.player.source?.id === id && s.player.playing);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [drag, setDrag] = useState<number | null>(null);
  const playlist = useMemo(() => (liked ? likedPlaylist() : pl), [liked, pl, likes]);
  if (!playlist || !index) {
    return (
      <div className="sheet-body">
        <p className="empty-results">This playlist no longer exists.</p>
        <button className="text-btn" onClick={() => openPlaylist(null)}>Back to playlists</button>
      </div>
    );
  }
  const ids = playlist.trackIds;
  // which entry is playing (matched by track, so it survives reordering and shuffle)
  const currentEntry = nowTrack ? ids.indexOf(nowTrack) : -1;

  return (
    <>
      <div className="sheet-head">
        <button className="icon-btn" onClick={() => openPlaylist(null)} aria-label="Back to playlists">
          <ChevronLeftIcon />
        </button>
        {renaming ? (
          <form
            className="rename-form"
            onSubmit={(e) => {
              e.preventDefault();
              renamePlaylistById(playlist.id, name);
              setRenaming(false);
            }}
          >
            <input value={name} onChange={(e) => setName(e.target.value)} aria-label="Playlist name" maxLength={80} autoFocus onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setRenaming(false))} />
            <button className="pill-btn primary" type="submit" disabled={!name.trim()}>Save</button>
          </form>
        ) : (
          <h2 className="pl-title">{playlist.name}</h2>
        )}
        <button className="icon-btn" onClick={() => setPlaylistsOpen(false)} aria-label="Close playlists">
          <CloseIcon />
        </button>
      </div>
      <div className="pl-hero">
        <PlaylistArt ids={ids} size={88} liked={liked} />
        <div className="pl-hero-text">
          <span className="muted small">
            {ids.length} song{ids.length === 1 ? '' : 's'} · {totalDuration(ids)}
          </span>
          <div className="row-btns">
            <button className="pill-btn primary" disabled={!ids.length} onClick={() => playPlaylist(playlist.id, { shuffle: false })}>
              <PlayIcon width={16} height={16} /> Play
            </button>
            <button className="pill-btn" disabled={!ids.length} onClick={() => playPlaylist(playlist.id, { shuffle: true })}>
              <ShuffleIcon width={16} height={16} /> Shuffle
            </button>
          </div>
          {!liked && (
            <div className="row-btns subtle">
              <button className="text-btn" onClick={() => { setName(playlist.name); setRenaming(true); }}>Rename</button>
              <button className="text-btn danger" onClick={() => setConfirmDelete(true)}>Delete</button>
            </div>
          )}
        </div>
      </div>
      {confirmDelete && (
        <div className="dupe-confirm inline" role="alertdialog" aria-label="Delete playlist">
          <p>Delete “{playlist.name}”? The songs stay in your library.</p>
          <div className="row-btns">
            <button className="pill-btn" onClick={() => setConfirmDelete(false)}>Cancel</button>
            <button className="pill-btn danger" onClick={() => { deletePlaylist(playlist.id); setConfirmDelete(false); }}>
              <TrashIcon width={16} height={16} /> Delete
            </button>
          </div>
        </div>
      )}
      <div className="sheet-body">
        {ids.length === 0 ? (
          <p className="empty-results">{liked ? 'Tap ♥ in Now Playing or song details to like a song.' : 'This playlist is empty. Add songs from search, song details or Now Playing.'}</p>
        ) : (
          <ol className="pl-tracks">
            {ids.map((tid, i) => {
              const v = index.get(tid);
              if (!v) return null;
              const isCurrent = i === currentEntry;
              return (
                <li
                  key={`${tid}-${i}`}
                  className={(isCurrent ? 'current ' : '') + (drag === i ? 'dragging' : '')}
                  draggable={!liked}
                  onDragStart={(e) => { setDrag(i); e.dataTransfer.effectAllowed = 'move'; }}
                  onDragOver={(e) => { if (drag !== null) e.preventDefault(); }}
                  onDrop={(e) => { e.preventDefault(); if (drag !== null) movePlaylistTrack(playlist.id, drag, i); setDrag(null); }}
                  onDragEnd={() => setDrag(null)}
                >
                  <button
                    className="pl-row-main"
                    onClick={() => playPlaylist(playlist.id, { startIndex: i, shuffle: false })}
                    onKeyDown={(e) => {
                      if (liked || !e.altKey) return;
                      if (e.key === 'ArrowUp') { e.preventDefault(); movePlaylistTrack(playlist.id, i, i - 1); }
                      if (e.key === 'ArrowDown') { e.preventDefault(); movePlaylistTrack(playlist.id, i, i + 1); }
                    }}
                    aria-label={`Play ${v.displayTitle} by ${v.artistName}, position ${i + 1}${liked ? '' : '. Alt+arrow keys to reorder'}`}
                  >
                    <span className="pl-num">{isCurrent && playing ? '♪' : i + 1}</span>
                    <span className="fam-art" style={{ background: artworkCss(v) }} />
                    <span className="fam-text">
                      <span className="fam-title">{v.displayTitle}</span>
                      <span className="fam-sub">
                        {v.artistName} · {formatDuration(v.track.durationSec)}
                        {!libraryIds.has(tid) ? ' · not in library' : ''}
                      </span>
                    </span>
                  </button>
                  {!liked && (
                    <>
                      <button className="icon-btn small" onClick={() => movePlaylistTrack(playlist.id, i, i - 1)} disabled={i === 0} aria-label={`Move ${v.track.title} up`}>
                        <UpIcon width={16} height={16} />
                      </button>
                      <button className="icon-btn small" onClick={() => movePlaylistTrack(playlist.id, i, i + 1)} disabled={i === ids.length - 1} aria-label={`Move ${v.track.title} down`}>
                        <DownIcon width={16} height={16} />
                      </button>
                    </>
                  )}
                  <button
                    className="icon-btn small"
                    onClick={() => (liked ? toggleLike(tid) : removeFromPlaylistAt(playlist.id, i))}
                    aria-label={liked ? `Unlike ${v.track.title}` : `Remove ${v.track.title} from playlist`}
                  >
                    <CloseIcon width={16} height={16} />
                  </button>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </>
  );
}
