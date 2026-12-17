import { useId, useState } from 'react';
import { TAG_CATEGORIES, songTags, tagsOn, type ItemRef, type Suggestion, type TagCategory } from '../engine/tags';
import type { TrackId } from '../data/types';
import { MOOD_TAGS } from '../engine/moodTags';
import { addToCollectionById, albumOf, moodSuggestions, moodTagsOf, createCollectionWith, dismissSuggestion, getState, suggestedTags, tagItems, untagItems, useStore } from '../state/store';

/** Tags on one item (or many at once): yours, inherited, suggested; add with autocomplete. */
export function TagEditor({ items, label, song }: { items: ItemRef[]; label?: string; song?: TrackId }) {
  const tags = useStore((s) => s.tags);
  useStore((s) => s.profilesRev);
  const playlists = useStore((s) => s.playlists);
  const [name, setName] = useState('');
  const [category, setCategory] = useState<TagCategory>('custom');
  const listId = useId();
  const single = items.length === 1 ? items[0] : null;
  // with several items, show the tags all of them share
  const own = single
    ? tagsOn(tags, single)
    : tags.tags.filter((t) => items.every((it) => tagsOn(tags, it).some((x) => x.id === t.id)));
  const v = song ? getState().index?.get(song) : undefined;
  const inherited =
    song && v
      ? songTags(tags, { id: song, artist: v.artistName, album: albumOf(song), playlists: playlists.filter((p) => p.trackIds.includes(song)).map((p) => p.id), collections: tags.collections.filter((c) => c.items.some((i) => i.kind === 'song' && i.ref === song)).map((c) => c.id) })
          .filter((x) => !x.own)
          .map((x) => x.tag)
      : [];
  const suggestions: Suggestion[] = song ? suggestedTags(song) : [];
  const existing = tags.tags.find((t) => t.name.toLowerCase() === name.trim().toLowerCase());

  const add = (n: string, c: TagCategory) => {
    if (tagItems(n, items, existing ? existing.category : c)) setName('');
  };

  return (
    <div className="tag-editor">
      {label && <h3>{label}</h3>}
      <div className="np-chips" aria-label="Tags">
        {own.map((t) => (
          <span key={t.id} className={`tag-chip cat-${t.category}`}>
            {t.name}
            <button className="tag-x" onClick={() => untagItems(t.id, items)} aria-label={`Remove tag ${t.name}`}>
              ×
            </button>
          </span>
        ))}
        {inherited.map((t) => (
          <span key={t.id} className={`tag-chip inherited cat-${t.category}`} title="From the artist, album, a playlist or a collection">
            {t.name}
          </span>
        ))}
        {!own.length && !inherited.length && <span className="muted small">No tags yet.</span>}
      </div>
      <form
        className="tag-add"
        onSubmit={(e) => {
          e.preventDefault();
          add(name, category);
        }}
      >
        <input value={name} onChange={(e) => setName(e.target.value)} list={listId} placeholder="Add a tag" aria-label="New tag" maxLength={40} />
        <datalist id={listId}>
          {tags.tags.map((t) => (
            <option key={t.id} value={t.name} />
          ))}
        </datalist>
        {!existing && (
          <select value={category} onChange={(e) => setCategory(e.target.value as TagCategory)} aria-label="Kind of tag">
            {TAG_CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        )}
        <button className="pill-btn" type="submit" disabled={!name.trim()}>
          Add
        </button>
      </form>
      {single && suggestions.length > 0 && (
        <div className="np-chips tag-suggest" aria-label="Suggested tags">
          <span className="muted small">Suggested:</span>
          {suggestions.map((s) => (
            <span key={s.name} className="tag-chip suggestion" title={`Suggested from ${s.from}`}>
              <button className="tag-accept" onClick={() => tagItems(s.name, [single], s.category)} aria-label={`Add tag ${s.name}`}>
                + {s.name}
              </button>
              <button className="tag-x" onClick={() => dismissSuggestion(single, s.name)} aria-label={`Not ${s.name}`}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** The fourteen moods for one song: tap to give it a mood (or take it away). Suggested ones are marked. */
export function MoodPicker({ id }: { id: TrackId }) {
  const tags = useStore((s) => s.tags);
  useStore((s) => s.index);
  const artist = getState().index?.get(id)?.artistName;
  const mine = new Set(moodTagsOf(id));
  const own = new Set(tagsOn(tags, { kind: 'song', ref: id }).filter((t) => t.category === 'mood').map((t) => t.name.toLowerCase()));
  const suggested = new Set(moodSuggestions(id));
  return (
    <div className="mood-picker">
      <h3>Mood</h3>
      <div className="np-chips" role="group" aria-label="Moods">
        {MOOD_TAGS.map((m) => {
          const on = mine.has(m.name);
          const fromArtist = on && !own.has(m.name.toLowerCase());
          return (
            <button
              key={m.id}
              className={'chip small mood-chip' + (on ? ' on' : '') + (suggested.has(m.name) && !on ? ' suggested' : '')}
              aria-pressed={on}
              disabled={fromArtist}
              title={fromArtist ? `From ${artist}’s tags` : suggested.has(m.name) ? 'Suggested by how it sounds' : undefined}
              onClick={() => {
                const t = tags.tags.find((x) => x.name.toLowerCase() === m.name.toLowerCase());
                if (on && t) untagItems(t.id, [{ kind: 'song', ref: id }]);
                else tagItems(m.name, [{ kind: 'song', ref: id }], 'mood');
              }}
            >
              {m.name}
            </button>
          );
        })}
      </div>
      <p className="muted small">Dotted: what the sound suggests. Your moods tint the song’s colour; where it sits stays how it sounds.</p>
    </div>
  );
}

/** Add items to a collection, or start a new one with them. */
export function CollectionPicker({ items }: { items: ItemRef[] }) {
  const collections = useStore((s) => s.tags.collections);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const isIn = (id: string) => items.every((it) => collections.find((c) => c.id === id)?.items.some((x) => x.kind === it.kind && x.ref === it.ref));
  return (
    <div className="np-chips collection-picker" aria-label="Collections">
      <span className="muted small">Collections:</span>
      {collections.map((c) => (
        <button key={c.id} className={'chip small' + (isIn(c.id) ? ' on' : '')} disabled={isIn(c.id)} onClick={() => addToCollectionById(c.id, items)}>
          {isIn(c.id) ? '✓ ' : '+ '}
          {c.name}
        </button>
      ))}
      {creating ? (
        <form
          className="tag-add"
          onSubmit={(e) => {
            e.preventDefault();
            if (createCollectionWith(name, items)) {
              setCreating(false);
              setName('');
            }
          }}
        >
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Collection name" aria-label="Collection name" maxLength={40} autoFocus />
          <button className="pill-btn" type="submit" disabled={!name.trim()}>
            Create
          </button>
        </form>
      ) : (
        <button className="chip small ghost" onClick={() => setCreating(true)}>
          New collection
        </button>
      )}
    </div>
  );
}
