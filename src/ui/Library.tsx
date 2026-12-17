import { useMemo, useState } from 'react';
import type { TrackId } from '../data/types';
import { decades, filterKey, filterSongs, groupBy, type LibraryFilter, type SongFacts } from '../engine/libraryFilter';
import { albumRef, itemsWith, songTags, TAG_CATEGORIES, type ItemRef, type TagCategory } from '../engine/tags';
import { normalize } from '../engine/world';
import { nodeId } from '../engine/connections';
import {
  albumOf,
  artistProfileOf,
  clearLibraryFilters,
  deleteCollectionById,
  deleteTagById,
  getState,
  inspect,
  mergeTagsById,
  openConnectionMap,
  openLibrary,
  playQueue,
  removeFromCollectionById,
  renameCollectionById,
  renameTagById,
  requestAddToPlaylist,
  setLibraryDetail,
  setLibraryMatch,
  setLibraryQuery,
  setPlaylistsOpen,
  setTagCategory,
  songProfileOf,
  songsOf,
  toggleLibraryFilter,
  useStore,
  type LibrarySection,
} from '../state/store';
import { artworkCss, formatDuration } from './artwork';
import { ChevronLeftIcon, CloseIcon, InfoIcon, PlayIcon, ShuffleIcon } from './icons';
import { PlaylistDetail, PlaylistList } from './Playlists';
import { CollectionPicker, TagEditor } from './Tags';

const SECTIONS: { id: LibrarySection; label: string }[] = [
  { id: 'all', label: 'All Music' },
  { id: 'playlists', label: 'Playlists' },
  { id: 'liked', label: 'Liked' },
  { id: 'albums', label: 'Albums' },
  { id: 'artists', label: 'Artists' },
  { id: 'tags', label: 'Tags' },
  { id: 'collections', label: 'Collections' },
];

/** Facts about every song in My Library, for filters and search. */
function useSongFacts(): SongFacts[] {
  const index = useStore((s) => s.index);
  const libraryIds = useStore((s) => s.libraryIds);
  const likes = useStore((s) => s.likes);
  const tags = useStore((s) => s.tags);
  const playlists = useStore((s) => s.playlists);
  const rev = useStore((s) => s.profilesRev);
  return useMemo(() => {
    if (!index) return [];
    const out: SongFacts[] = [];
    for (const id of libraryIds) {
      const v = index.get(id);
      if (!v) continue;
      const album = albumOf(id);
      const st = songTags(tags, {
        id,
        artist: v.artistName,
        album,
        playlists: playlists.filter((p) => p.trackIds.includes(id)).map((p) => p.id),
        collections: tags.collections.filter((c) => c.items.some((i) => i.kind === 'song' && i.ref === id)).map((c) => c.id),
      });
      const date = songProfileOf(id)?.releaseDate ?? (v.track.simulated || id.startsWith('yt:') ? undefined : v.track.releaseDate);
      const year = Number(date?.slice(0, 4)) || undefined;
      out.push({
        id,
        title: v.displayTitle,
        artist: v.artistName,
        album: album ? albumRef(v.artistName, album) : undefined,
        albumTitle: album,
        year,
        liked: likes.has(id),
        tagIds: new Set(st.map((x) => x.tag.id)),
        tagNames: st.map((x) => x.tag.name),
      });
    }
    return out.sort((a, b) => a.artist.localeCompare(b.artist) || a.title.localeCompare(b.title));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, libraryIds, likes, tags, playlists, rev]);
}

/** Open the connection map from the song playing (if it's yours), else your most-present artist. */
function openMap() {
  const s = getState();
  const playing = s.player.trackId;
  if (playing && s.libraryIds.has(playing)) return openConnectionMap(nodeId('song', playing));
  const top = groupBy([...s.libraryIds].map((id) => s.index?.get(id)?.artistName ?? ''), (a) => a || undefined)[0];
  if (top) openConnectionMap(nodeId('artist', top.key));
}

export function LibrarySheet() {
  const open = useStore((s) => s.playlistsOpen);
  const section = useStore((s) => s.librarySection);
  const openId = useStore((s) => s.openPlaylistId);
  const count = useStore((s) => s.libraryIds.size);
  if (!open) return null;
  if (openId && (section === 'playlists' || section === 'liked'))
    return (
      <section className="sheet playlists-sheet" role="dialog" aria-label="Playlist">
        <PlaylistDetail id={openId} />
      </section>
    );
  return (
    <section className="sheet playlists-sheet library-sheet" role="dialog" aria-label="My Library">
      <div className="sheet-head">
        <h2>
          My Library <span className="muted small">{count} songs</span>
        </h2>
        <button className="chip small" onClick={() => openMap()} disabled={!count} title="See how your music connects">
          Connections
        </button>
        <button className="icon-btn" onClick={() => setPlaylistsOpen(false)} aria-label="Close library">
          <CloseIcon />
        </button>
      </div>
      <nav className="chips lib-tabs" aria-label="Library sections">
        {SECTIONS.map((s) => (
          <button key={s.id} className={'chip' + (section === s.id ? ' on' : '')} aria-pressed={section === s.id} onClick={() => openLibrary(s.id)}>
            {s.label}
          </button>
        ))}
      </nav>
      <div className="sheet-body">
        {section === 'all' && <AllMusic />}
        {section === 'playlists' && <PlaylistList embedded />}
        {section === 'albums' && <Groups kind="album" />}
        {section === 'artists' && <Groups kind="artist" />}
        {section === 'tags' && <TagsSection />}
        {section === 'collections' && <CollectionsSection />}
      </div>
    </section>
  );
}

/* ───────────── All Music: search, filters, bulk actions ───────────── */

function AllMusic() {
  const facts = useSongFacts();
  const filters = useStore((s) => s.libraryFilters);
  const match = useStore((s) => s.libraryMatch);
  const query = useStore((s) => s.libraryQuery);
  const tags = useStore((s) => s.tags);
  const playlists = useStore((s) => s.playlists);
  const [showFilters, setShowFilters] = useState(false);
  const [selected, setSelected] = useState<Set<TrackId> | null>(null);
  const shown = useMemo(() => filterSongs(facts, filters, match, query), [facts, filters, match, query]);
  const ids = shown.map((s) => s.id);
  const active = new Set(filters.map(filterKey));

  // universal search: artists, albums, playlists, tags and collections whose name matches
  const q = normalize(query);
  const found = useMemo(() => {
    if (q.length < 2) return [];
    const hit = (s: string) => normalize(s).includes(q);
    const out: { label: string; kind: string; go: () => void }[] = [];
    for (const g of groupBy(facts, (f) => f.artist)) if (hit(g.key)) out.push({ kind: 'Artist', label: g.key, go: () => openLibrary('artists', g.key) });
    for (const g of groupBy(facts, (f) => f.album)) if (hit(g.items[0].albumTitle ?? '')) out.push({ kind: 'Album', label: g.items[0].albumTitle!, go: () => openLibrary('albums', g.key) });
    for (const p of playlists) if (hit(p.name)) out.push({ kind: 'Playlist', label: p.name, go: () => openLibrary('playlists', p.id) });
    for (const t of tags.tags) if (hit(t.name)) out.push({ kind: 'Tag', label: t.name, go: () => openLibrary('tags', t.id) });
    for (const c of tags.collections) if (hit(c.name)) out.push({ kind: 'Collection', label: c.name, go: () => openLibrary('collections', c.id) });
    return out.slice(0, 12);
  }, [q, facts, playlists, tags]);

  const options: { group: string; items: LibraryFilter[] }[] = [
    { group: 'Liked', items: [{ kind: 'liked', label: 'Liked' } as LibraryFilter] },
    ...TAG_CATEGORIES.map((c) => ({ group: c.label + ' tags', items: tags.tags.filter((t) => t.category === c.id && itemsWith(tags, t.id).length).map((t): LibraryFilter => ({ kind: 'tag', id: t.id, label: t.name })) })),
    { group: 'Decade', items: decades(facts).map((d): LibraryFilter => ({ kind: 'decade', decade: d, label: `${d}s` })) },
    { group: 'Artist', items: groupBy(facts, (f) => f.artist).slice(0, 30).map((g): LibraryFilter => ({ kind: 'artist', name: g.key, label: g.key })) },
  ].filter((o) => o.items.length);

  const sel = selected ? [...selected] : [];
  const selItems: ItemRef[] = sel.map((ref) => ({ kind: 'song', ref }));
  return (
    <div className="lib-section">
      <input
        className="lib-search"
        type="search"
        value={query}
        onChange={(e) => setLibraryQuery(e.target.value)}
        placeholder="Search songs, artists, albums, playlists, tags"
        aria-label="Search My Library"
      />
      {found.length > 0 && (
        <div className="np-chips" aria-label="Also found">
          {found.map((f) => (
            <button key={f.kind + f.label} className="chip small" onClick={f.go}>
              <span className="muted">{f.kind}:</span> {f.label}
            </button>
          ))}
        </div>
      )}
      <div className="lib-filterbar">
        <button className={'chip' + (showFilters ? ' on' : '')} onClick={() => setShowFilters(!showFilters)} aria-expanded={showFilters}>
          Filters{filters.length ? ` · ${filters.length}` : ''}
        </button>
        {filters.map((f) => (
          <button key={filterKey(f)} className="chip on" onClick={() => toggleLibraryFilter(f)} aria-label={`Remove filter ${f.label}`}>
            {f.label} ×
          </button>
        ))}
        {filters.length > 1 && (
          <span className="segmented small" role="radiogroup" aria-label="Match">
            {(['all', 'any'] as const).map((m) => (
              <button key={m} role="radio" aria-checked={match === m} className={match === m ? 'on' : ''} onClick={() => setLibraryMatch(m)}>
                {m === 'all' ? 'Match all' : 'Match any'}
              </button>
            ))}
          </span>
        )}
        {(filters.length > 0 || query) && (
          <button className="text-btn" onClick={clearLibraryFilters}>
            Clear
          </button>
        )}
      </div>
      {showFilters && (
        <div className="lib-filter-panel">
          {options.map((o) => (
            <div key={o.group}>
              <span className="muted small">{o.group}</span>
              <div className="np-chips">
                {o.items.map((f) => (
                  <button key={filterKey(f)} className={'chip small' + (active.has(filterKey(f)) ? ' on' : '')} aria-pressed={active.has(filterKey(f))} onClick={() => toggleLibraryFilter(f)}>
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
          ))}
          {options.length <= 1 && <p className="muted small">Add tags to songs (in their Details) to filter by them here.</p>}
        </div>
      )}
      <div className="lib-actions">
        <span className="muted small">
          {shown.length} song{shown.length === 1 ? '' : 's'}
        </span>
        <button className="pill-btn" disabled={!ids.length} onClick={() => playQueue(ids, filters.length || query ? 'My Library · filtered' : 'My Library', { shuffle: false })}>
          <PlayIcon width={14} height={14} /> Play
        </button>
        <button className="pill-btn" disabled={!ids.length} onClick={() => playQueue(ids, 'My Library', { shuffle: true })}>
          <ShuffleIcon width={14} height={14} /> Shuffle
        </button>
        <button className={'pill-btn' + (selected ? ' on' : '')} onClick={() => setSelected(selected ? null : new Set())}>
          {selected ? 'Done' : 'Select'}
        </button>
      </div>
      {selected && (
        <div className="lib-bulk">
          <div className="lib-actions">
            <span className="muted small">{sel.length} selected</span>
            <button className="text-btn" onClick={() => setSelected(new Set(ids))}>
              Select all {ids.length}
            </button>
            <button className="pill-btn" disabled={!sel.length} onClick={() => requestAddToPlaylist(sel)}>
              Add to playlist
            </button>
          </div>
          {sel.length > 0 && (
            <>
              <TagEditor items={selItems} label={`Tag ${sel.length} song${sel.length === 1 ? '' : 's'}`} />
              <CollectionPicker items={selItems} />
            </>
          )}
        </div>
      )}
      <SongList ids={ids} label="My Library" selected={selected} onSelect={(id) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; })} />
      {!shown.length && <p className="empty-results">{facts.length ? 'Nothing matches. Try Match any, or clear the filters.' : 'My Library is empty. Add songs with + in search or Details.'}</p>}
    </div>
  );
}

function SongList({ ids, label, selected, onSelect, onRemove }: { ids: TrackId[]; label: string; selected?: Set<TrackId> | null; onSelect?: (id: TrackId) => void; onRemove?: (id: TrackId) => void }) {
  const index = useStore((s) => s.index);
  const current = useStore((s) => s.player.trackId);
  if (!index) return null;
  return (
    <ul className="np-list lib-songs">
      {ids.map((id, i) => {
        const v = index.get(id);
        if (!v) return null;
        return (
          <li key={id} className={current === id ? 'current' : ''}>
            {selected && (
              <input type="checkbox" checked={selected.has(id)} onChange={() => onSelect?.(id)} aria-label={`Select ${v.displayTitle}`} />
            )}
            <button onClick={() => (selected ? onSelect?.(id) : playQueue(ids.slice(i).concat(ids.slice(0, i)), label, { shuffle: false }))} aria-label={`Play ${v.displayTitle} by ${v.artistName}`}>
              <span className="fam-art" style={{ background: artworkCss(v) }} />
              <span className="fam-text">
                <span className="fam-title">{v.displayTitle}</span>
                <span className="fam-sub">
                  {v.artistName}
                  {v.track.durationSec ? ` · ${formatDuration(v.track.durationSec)}` : ''}
                </span>
              </span>
            </button>
            {onRemove ? (
              <button className="icon-btn small" onClick={() => onRemove(id)} aria-label={`Remove ${v.displayTitle}`}>
                <CloseIcon width={14} height={14} />
              </button>
            ) : (
              <button className="icon-btn small" onClick={() => inspect(id)} aria-label={`Details for ${v.displayTitle}`}>
                <InfoIcon width={16} height={16} />
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function PlayButtons({ ids, label }: { ids: TrackId[]; label: string }) {
  return (
    <div className="row-btns">
      <button className="pill-btn primary" disabled={!ids.length} onClick={() => playQueue(ids, label, { shuffle: false })}>
        <PlayIcon width={16} height={16} /> Play
      </button>
      <button className="pill-btn" disabled={!ids.length} onClick={() => playQueue(ids, label, { shuffle: true })}>
        <ShuffleIcon width={16} height={16} /> Shuffle
      </button>
    </div>
  );
}

function DetailHead({ title, sub, onBack }: { title: string; sub?: string; onBack: () => void }) {
  return (
    <div className="lib-detail-head">
      <button className="icon-btn" onClick={onBack} aria-label="Back">
        <ChevronLeftIcon />
      </button>
      <div>
        <h3>{title}</h3>
        {sub && <span className="muted small">{sub}</span>}
      </div>
    </div>
  );
}

/* ───────────── Albums and Artists ───────────── */

function Groups({ kind }: { kind: 'album' | 'artist' }) {
  const facts = useSongFacts();
  const detail = useStore((s) => s.libraryDetail);
  const index = useStore((s) => s.index);
  useStore((s) => s.profilesRev);
  const groups = useMemo(() => groupBy(facts, (f) => (kind === 'album' ? f.album : f.artist)), [facts, kind]);
  const open = detail ? groups.find((g) => g.key === detail) : undefined;
  if (open && index) {
    const ids = open.items.map((f) => f.id);
    const title = kind === 'album' ? open.items[0].albumTitle ?? open.key : open.key;
    const item: ItemRef = { kind, ref: open.key };
    const prof = kind === 'artist' ? artistProfileOf(open.key) : undefined;
    return (
      <div className="lib-section">
        <DetailHead title={title} sub={`${kind === 'album' ? open.items[0].artist + ' · ' : ''}${ids.length} song${ids.length === 1 ? '' : 's'}`} onBack={() => setLibraryDetail(null)} />
        <PlayButtons ids={ids} label={title} />
        {prof && (prof.genres.length > 0 || prof.origin) && (
          <p className="muted small">{[prof.origin, prof.active && `since ${prof.active.split('–')[0]}`, prof.genres.slice(0, 4).map((g) => g.name).join(', ')].filter(Boolean).join(' · ')}</p>
        )}
        <TagEditor items={[item]} label={kind === 'album' ? 'Album tags' : 'Artist tags'} />
        <CollectionPicker items={[item]} />
        <SongList ids={ids} label={title} />
        {kind === 'artist' && prof && prof.similar.length > 0 && (
          <p className="muted small">Similar artists: {prof.similar.slice(0, 8).map((x) => x.name).join(', ')}</p>
        )}
      </div>
    );
  }
  return (
    <div className="lib-section">
      {kind === 'album' && <p className="muted small">Albums appear as songs are identified (MusicBrainz). Songs from YouTube without a known album aren’t listed here.</p>}
      <ul className="pl-list">
        {groups.map((g) => {
          const v = index?.get(g.items[0].id);
          return (
            <li key={g.key}>
              <button onClick={() => setLibraryDetail(g.key)}>
                <span className="fam-art" style={{ background: v ? artworkCss(v) : undefined }} />
                <span className="fam-text">
                  <span className="fam-title">{kind === 'album' ? g.items[0].albumTitle : g.key}</span>
                  <span className="fam-sub">
                    {kind === 'album' ? `${g.items[0].artist} · ` : ''}
                    {g.items.length} song{g.items.length === 1 ? '' : 's'}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {!groups.length && <p className="empty-results">Nothing here yet.</p>}
    </div>
  );
}

/* ───────────── Tags ───────────── */

function TagsSection() {
  const tags = useStore((s) => s.tags);
  const detail = useStore((s) => s.libraryDetail);
  const tag = detail ? tags.tags.find((t) => t.id === detail) : undefined;
  if (tag) return <TagDetail id={tag.id} />;
  return (
    <div className="lib-section">
      <p className="muted small">Tags label songs, artists, albums, playlists and collections. Deleting a tag never deletes music. Add tags from a song’s Details, or select several songs in All Music.</p>
      {TAG_CATEGORIES.map((c) => {
        const list = tags.tags.filter((t) => t.category === c.id).sort((a, b) => a.name.localeCompare(b.name));
        if (!list.length) return null;
        return (
          <div key={c.id} className="section">
            <h3>{c.label}</h3>
            <div className="np-chips">
              {list.map((t) => (
                <button key={t.id} className={`chip small tag-chip cat-${t.category}`} onClick={() => setLibraryDetail(t.id)}>
                  {t.name} <span className="muted">{itemsWith(tags, t.id).length}</span>
                </button>
              ))}
            </div>
          </div>
        );
      })}
      {!tags.tags.length && <p className="empty-results">No tags yet.</p>}
    </div>
  );
}

function TagDetail({ id }: { id: string }) {
  const tags = useStore((s) => s.tags);
  const facts = useSongFacts();
  const tag = tags.tags.find((t) => t.id === id)!;
  const [name, setName] = useState(tag.name);
  const [mergeInto, setMergeInto] = useState('');
  const songs = facts.filter((f) => f.tagIds.has(id)).map((f) => f.id);
  const direct = itemsWith(tags, id).filter((i) => i.kind !== 'song');
  return (
    <div className="lib-section">
      <DetailHead title={tag.name} sub={`${songs.length} song${songs.length === 1 ? '' : 's'} in My Library`} onBack={() => setLibraryDetail(null)} />
      <PlayButtons ids={songs} label={`Tag: ${tag.name}`} />
      <div className="row-btns">
        <button className="pill-btn" onClick={() => toggleLibraryFilter({ kind: 'tag', id, label: tag.name })}>
          Filter All Music by this tag
        </button>
      </div>
      <form
        className="tag-add"
        onSubmit={(e) => {
          e.preventDefault();
          renameTagById(id, name);
        }}
      >
        <input value={name} onChange={(e) => setName(e.target.value)} aria-label="Tag name" maxLength={40} />
        <select value={tag.category} onChange={(e) => setTagCategory(id, e.target.value as TagCategory)} aria-label="Kind of tag">
          {TAG_CATEGORIES.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
        <button className="pill-btn" type="submit" disabled={!name.trim() || name.trim() === tag.name}>
          Rename
        </button>
      </form>
      {tags.tags.length > 1 && (
        <form
          className="tag-add"
          onSubmit={(e) => {
            e.preventDefault();
            if (mergeInto) {
              mergeTagsById(id, mergeInto);
              setLibraryDetail(mergeInto);
            }
          }}
        >
          <select value={mergeInto} onChange={(e) => setMergeInto(e.target.value)} aria-label="Merge into">
            <option value="">Merge into…</option>
            {tags.tags
              .filter((t) => t.id !== id)
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
          </select>
          <button className="pill-btn" type="submit" disabled={!mergeInto}>
            Merge
          </button>
          <button
            className="text-btn danger"
            type="button"
            onClick={() => {
              setLibraryDetail(null);
              deleteTagById(id);
            }}
          >
            Delete tag
          </button>
        </form>
      )}
      {tags.tags.length <= 1 && (
        <button className="text-btn danger" onClick={() => { setLibraryDetail(null); deleteTagById(id); }}>
          Delete tag
        </button>
      )}
      {direct.length > 0 && (
        <p className="muted small">
          Also on: {direct.map((d) => (d.kind === 'collection' ? getState().tags.collections.find((c) => c.id === d.ref)?.name : d.kind === 'playlist' ? getState().playlists.find((p) => p.id === d.ref)?.name : d.ref)).filter(Boolean).join(', ')}
        </p>
      )}
      <SongList ids={songs} label={`Tag: ${tag.name}`} />
    </div>
  );
}

/* ───────────── Collections ───────────── */

const KIND_LABEL: Record<ItemRef['kind'], string> = { song: 'Song', artist: 'Artist', album: 'Album', playlist: 'Playlist', collection: 'Collection' };

function CollectionsSection() {
  const collections = useStore((s) => s.tags.collections);
  const detail = useStore((s) => s.libraryDetail);
  const c = detail ? collections.find((x) => x.id === detail) : undefined;
  if (c) return <CollectionDetail id={c.id} />;
  return (
    <div className="lib-section">
      <p className="muted small">Collections group anything (songs, artists, albums, playlists) without an order. Add to one from Details or by selecting songs in All Music.</p>
      <ul className="pl-list">
        {collections.map((x) => (
          <li key={x.id}>
            <button onClick={() => setLibraryDetail(x.id)}>
              <span className="pl-art" aria-hidden="true">
                ◇
              </span>
              <span className="fam-text">
                <span className="fam-title">{x.name}</span>
                <span className="fam-sub">
                  {x.items.length} item{x.items.length === 1 ? '' : 's'} · {songsOf({ kind: 'collection', ref: x.id }).length} songs
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {!collections.length && <p className="empty-results">No collections yet.</p>}
    </div>
  );
}

function CollectionDetail({ id }: { id: string }) {
  const c = useStore((s) => s.tags.collections.find((x) => x.id === id))!;
  const index = useStore((s) => s.index);
  const playlists = useStore((s) => s.playlists);
  const collections = useStore((s) => s.tags.collections);
  const [name, setName] = useState(c.name);
  const songs = songsOf({ kind: 'collection', ref: id });
  const others = c.items.filter((i) => i.kind !== 'song');
  const label = (i: ItemRef) =>
    i.kind === 'playlist' ? playlists.find((p) => p.id === i.ref)?.name ?? 'Deleted playlist' : i.kind === 'collection' ? collections.find((x) => x.id === i.ref)?.name ?? 'Deleted collection' : i.ref;
  return (
    <div className="lib-section">
      <DetailHead title={c.name} sub={`${c.items.length} items · ${songs.length} songs`} onBack={() => setLibraryDetail(null)} />
      <PlayButtons ids={songs} label={c.name} />
      <form
        className="tag-add"
        onSubmit={(e) => {
          e.preventDefault();
          renameCollectionById(id, name);
        }}
      >
        <input value={name} onChange={(e) => setName(e.target.value)} aria-label="Collection name" maxLength={40} />
        <button className="pill-btn" type="submit" disabled={!name.trim() || name.trim() === c.name}>
          Rename
        </button>
        <button className="text-btn danger" type="button" onClick={() => { setLibraryDetail(null); deleteCollectionById(id); }}>
          Delete collection
        </button>
      </form>
      <TagEditor items={[{ kind: 'collection', ref: id }]} label="Collection tags" />
      {others.length > 0 && (
        <div className="np-chips">
          {others.map((i) => (
            <span key={i.kind + i.ref} className="tag-chip">
              <span className="muted">{KIND_LABEL[i.kind]}:</span>&nbsp;
              {i.kind === 'album' ? i.ref.split(' — ').slice(1).join(' — ') || i.ref : label(i)}
              <button className="tag-x" onClick={() => removeFromCollectionById(id, [i])} aria-label={`Remove ${label(i)} from the collection`}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      {index && (
        <SongList
          ids={c.items.filter((i) => i.kind === 'song' && index.get(i.ref)).map((i) => i.ref)}
          label={c.name}
          onRemove={(sid) => removeFromCollectionById(id, [{ kind: 'song', ref: sid }])}
        />
      )}
    </div>
  );
}
