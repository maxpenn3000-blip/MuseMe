import { CollectionPicker, MoodPicker, TagEditor } from './Tags';
import { ensureProfiles, openConnectionMap } from '../state/store';
import { mapStartFor } from './ConnectionMap';
import { FACT_SOURCE_LABEL, type FactSource } from '../services/songFacts';
import { useEffect, useMemo, useState } from 'react';
import type { AudioAnalysis } from '../data/types';
import { isYouTubeTrack } from '../services/userTracks';
import { YouTubeBadge } from './YouTubeBadge';
import { RELATION_LABEL } from '../engine/relationships';
import {
  addToLibrary,
  focusTrack,
  getState,
  inspect,
  loadTrack,
  removeFromLibrary,
  removeUserTrack,
  retryAnalysis,
  requestAddToPlaylist,
  toggleLike,
  useStore,
} from '../state/store';
import { artworkCss, formatDuration } from './artwork';
import { CloseIcon, HeartIcon, PlayIcon, PlaylistAddIcon, TargetIcon } from './icons';
import { linearToCss } from '../engine/color';
import { MOODS, moodScore } from '../engine/moods';

function Meter({ label, value }: { label: string; value: number }) {
  return (
    <div className="meter">
      <span className="meter-label">{label}</span>
      <span className="meter-track" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)} aria-label={label}>
        <span className="meter-fill" style={{ width: `${Math.round(value * 100)}%` }} />
      </span>
    </div>
  );
}

const KEY_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

function Provenance({ id, a }: { id: string; a: AudioAnalysis }) {
  const rec = useStore((s) => s.userTracks.find((r) => r.id === id));
  const busy = useStore((s) => s.imports.some((i) => i.trackId === id && i.status === 'analysing'));
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(rec?.title ?? '');
  const [artist, setArtist] = useState(rec?.artist ?? '');
  const details = useStore((s) => s.settings.showDetails);
  if (!rec) return null;
  const p = a.provenance;
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const editRow = editing ? (
    <form
      className="edit-meta"
      onSubmit={(e) => {
        e.preventDefault();
        setEditing(false);
        void retryAnalysis(id, { title, artist });
      }}
    >
      <input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Song title" placeholder="Song title" />
      <input value={artist} onChange={(e) => setArtist(e.target.value)} aria-label="Artist" placeholder="Artist" />
      <button className="pill-btn primary" type="submit">Save</button>
      <button className="pill-btn" type="button" onClick={() => setEditing(false)}>Cancel</button>
    </form>
  ) : (
    <div className="row-btns">
      <button className="pill-btn" onClick={() => { setTitle(rec.title); setArtist(rec.artist); setEditing(true); }} disabled={busy}>Edit title / artist</button>
      {details && <button className="pill-btn" onClick={() => void retryAnalysis(id)} disabled={busy}>Look up again</button>}
      <button className="pill-btn danger" onClick={() => removeUserTrack(id)}>Remove song</button>
    </div>
  );
  // the listening experience shows music, not how it was looked up (Settings › Show technical details)
  if (!details) return <div className="section">{editRow}</div>;
  return (
    <div className="section">
      <h3>Where the colour comes from</h3>
      {busy ? (
        <p className="muted small">Looking up audio analysis…</p>
      ) : p?.kind === 'acousticbrainz' ? (
        <p className="small">
          Matched on MusicBrainz as “{p.matched.title}” by {p.matched.artist} (match score {p.matched.score}). Features are the median of {p.recordingIds.length}{' '}
          AcousticBrainz {p.recordingIds.length === 1 ? 'analysis' : 'analyses'} of that recording.
          {a.affect && (
            <>
              {' '}Emotion estimate: arousal {pct(a.affect.arousal)} (confidence {pct(a.affect.arousalConfidence)}), valence {pct(a.affect.valence)} (confidence{' '}
              {pct(a.affect.valenceConfidence)}). Lower confidence makes the colour greyer.
            </>
          )}
        </p>
      ) : p?.kind === 'listener' ? (
        <p className="small">
          Measured on your PC by Sonic Listener while it played here ({p.durationSec} s, {new Date(p.measuredAt).toLocaleDateString()}): tempo{' '}
          {Math.round(a.bpm)} BPM (confidence {pct(p.bpmConfidence)}) and key {KEY_NAMES[a.key]} {a.mode} (confidence {pct(p.keyConfidence)}), plus brightness and
          band balance. Energy and mood are estimated from those
          {a.affect ? ` — arousal ${pct(a.affect.arousal)}, valence ${pct(a.affect.valence)} (low confidence, so the colour is softer)` : ''}. Playing the
          song longer refines it.
        </p>
      ) : p?.kind === 'facts' ? (
        <p className="small">
          Placed from public data: tempo {Math.round(a.bpm)} BPM ({p.bpmSources.map(sourceName).join(', ')}
          {p.bpmSources.length > 1 ? ' agree' : ' — one source, not yet confirmed'})
          {p.keySources.length ? `, key ${KEY_NAMES[a.key]} ${a.mode} (${p.keySources.map(sourceName).join(', ')})` : ', key unknown'}. Energy and mood are rough estimates
          from tempo and loudness, so the colour stays soft. Sonic Listener can measure it properly while it plays.
        </p>
      ) : (
        <p className="small">
          Not analysed yet{p?.kind === 'none' ? ` (${p.reason.replace(/\.$/, '')})` : ''}. With Sonic Listener connected, play it here for about a minute
          and it gets measured, coloured and placed. Until then it sits in “Still finding their place”, grey, rather than being given an invented colour.
        </p>
      )}
      {rec.measured && a.source !== 'measured' && (
        <p className="muted small">
          Also measured on your PC: {Math.round(rec.measured.bpm)} BPM, {KEY_NAMES[rec.measured.key]} {rec.measured.mode}. The AcousticBrainz data is kept for the colour.
        </p>
      )}
      {rec.facts && rec.facts.readings.length > 0 && (
        <div className="facts small">
          <p className="muted small">Tempo and key, by source{rec.facts.consensus.bpm?.agreed ? ' (a value is kept when sources agree)' : ''}:</p>
          <ul>
            {rec.facts.readings.map((r) => (
              <li key={r.source}>
                {r.url ? <a href={r.url} target="_blank" rel="noreferrer">{FACT_SOURCE_LABEL[r.source]}</a> : FACT_SOURCE_LABEL[r.source]}:{' '}
                {r.bpm ? `${Math.round(r.bpm)} BPM` : 'no tempo'}
                {r.key ? ` · ${KEY_NAMES[r.key.tonic]} ${r.key.mode}` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="muted small">
        YouTube title: “{rec.video.rawTitle}” · {rec.video.channel}. Read as “{rec.title}” by {rec.artist}.
      </p>
      {editRow}
    </div>
  );
}

const sourceName = (s: string) => FACT_SOURCE_LABEL[s as FactSource] ?? s;

export function InspectSheet() {
  const id = useStore((s) => s.inspectId);
  const details = useStore((s) => s.settings.showDetails);
  const index = useStore((s) => s.index);
  const owned = useStore((s) => (id ? s.libraryIds.has(id) : false));
  const libraryIds = useStore((s) => s.libraryIds);
  const world = useStore((s) => s.world);
  const liked = useStore((s) => (id ? s.likes.has(id) : false));

  useEffect(() => {
    if (id) ensureProfiles(id); // genre suggestions for the tags
  }, [id]);
  const data = useMemo(() => {
    if (!id || !index) return null;
    const v = index.get(id)!;
    const family = index.graph.family(id);
    const scopeIds = world === 'library' ? [...libraryIds] : index.allIds;
    const similar = index.soundsLike(id, 8, scopeIds).map((e) => ({ x: e.id, s: e.s }));
    const moods = MOODS.map((m) => ({ m, s: moodScore(m, v.analysis) }))
      .sort((a, b) => b.s - a.s)
      .slice(0, 3);
    return { v, family, similar, moods };
  }, [id, index, libraryIds, world]);

  if (!data) return null;
  const { v, family, similar, moods } = data;
  const a = v.analysis;
  const yt = isYouTubeTrack(v.track);
  const unanalysed = a.source === 'none';
  const goTo = (x: string) => {
    focusTrack(x);
    inspect(x);
  };

  return (
    <section className="sheet inspect-sheet" role="dialog" aria-label={`Details for ${v.displayTitle}`}>
      <div className="inspect-hero" style={{ background: `linear-gradient(180deg, ${linearToCss(v.fingerprint.color, 0.55)}, transparent)` }}>
        <span className="inspect-art" style={{ background: artworkCss(v) }} />
        <div className="inspect-titles">
          <h2>{v.track.title}</h2>
          <p>{v.artistName}</p>
          <p className="muted">
            {yt ? <YouTubeBadge href={v.track.providers[0].url} /> : <>{v.albumTitle} · {v.track.releaseDate.slice(0, 4)}</>}
            {v.track.durationSec ? ` · ${formatDuration(v.track.durationSec)}` : ''}
          </p>
          {v.track.version.type !== 'original' && <span className="version-badge">{v.track.version.label ?? v.track.version.type}</span>}
        </div>
        <button className="icon-btn inspect-close" onClick={() => inspect(null)} aria-label="Close details">
          <CloseIcon />
        </button>
      </div>
      <div className="inspect-actions">
        <button className="pill-btn primary" onClick={() => loadTrack(v.track.id, { autoplay: true })} disabled={v.track.providers[0].playback === 'none'}>
          <PlayIcon width={16} height={16} /> {v.track.providers[0].playback === 'none' ? 'No preview' : yt ? 'Play' : 'Play (simulated)'}
        </button>
        <button className={'pill-btn' + (owned ? ' on' : '')} onClick={() => (owned ? removeFromLibrary(v.track.id) : addToLibrary(v.track.id))}>
          {owned ? '✓ In My Library' : '+ Add to My Library'}
        </button>
        <button className="pill-btn" onClick={() => requestAddToPlaylist([v.track.id])}>
          <PlaylistAddIcon width={16} height={16} /> Add to playlist
        </button>
        <button className={'pill-btn' + (liked ? ' on' : '')} onClick={() => toggleLike(v.track.id)} aria-pressed={liked} aria-label={liked ? 'Remove from Liked songs' : 'Add to Liked songs'}>
          <HeartIcon filled={liked} width={16} height={16} /> {liked ? 'Liked' : 'Like'}
        </button>
        <button className="pill-btn" onClick={() => { focusTrack(v.track.id); inspect(null); }}>
          <TargetIcon width={16} height={16} /> Show
        </button>
        {mapStartFor(v.track.id) && (
          <button className="pill-btn" onClick={() => openConnectionMap(mapStartFor(v.track.id))}>
            Connections
          </button>
        )}
      </div>
      <div className="sheet-body">
        <div className="section inspect-tags">
          <MoodPicker id={v.track.id} />
          <TagEditor items={[{ kind: 'song', ref: v.track.id }]} song={v.track.id} label="Tags" />
          <details className="tag-more">
            <summary>Tags for all of {v.artistName}</summary>
            <TagEditor items={[{ kind: 'artist', ref: v.artistName }]} />
          </details>
          <CollectionPicker items={[{ kind: 'song', ref: v.track.id }]} />
        </div>
        {yt && <Provenance id={v.track.id} a={a} />}
        {!unanalysed && <div className="section">
          <h3>Musical fingerprint</h3>
          <div className="facts">
            <div><span>Key</span>{v.keyLabel}</div>
            <div><span>Tempo</span>{a.bpm} BPM</div>
            {a.chordProgression && <div><span>Chords</span>{a.chordProgression}</div>}
            <div><span>Region</span>{v.hood.name}</div>
          </div>
          <div className="meters">
            <Meter label="Energy" value={a.energy} />
            <Meter label="Valence" value={a.valence} />
            <Meter label="Danceability" value={a.danceability} />
            <Meter label="Acousticness" value={a.acousticness} />
            <Meter label="Brightness" value={a.brightness} />
            <Meter label="Warmth" value={a.timbre.warmth} />
            <Meter label="Roughness" value={a.timbre.roughness} />
            <Meter label="Airiness" value={a.timbre.airiness} />
          </div>
          <div className="chips static">
            {a.instrumentation.map((x) => (
              <span key={x} className="chip">{x}</span>
            ))}
            {v.track.genres.map((g) => (
              <span key={g} className="chip ghost">{g}</span>
            ))}
          </div>
          <p className="muted small">Strongest moods: {moods.map((m) => `${m.m.label} ${Math.round(m.s * 100)}%`).join(' · ')}</p>
          {details && <p className="provenance">
            Analysis source: {a.source === 'simulated' ? 'simulated (no audio was analysed)' : a.source === 'acousticbrainz' ? 'AcousticBrainz measurements; valence, danceability, warmth etc. are estimates derived from them' : a.source === 'measured' ? 'measured on your PC by Sonic Listener (tempo, key, brightness, band balance); energy and mood are estimates derived from them' : a.source === 'facts' ? 'tempo and key from public sources (Deezer, GetSongBPM…); energy and mood are rough estimates from them' : a.source}
          </p>}
        </div>}

        {family.length > 1 && (
          <div className="section">
            <h3>Musical family</h3>
            <p className="muted small">Lineage is kept even when versions sound different and live in different regions.</p>
            <ul className="family">
              {family.map((m) => {
                const fv = index!.get(m.id)!;
                const inLib = libraryIds.has(m.id);
                return (
                  <li key={m.id} className={m.id === v.track.id ? 'current' : ''}>
                    <button onClick={() => goTo(m.id)}>
                      <span className="fam-art" style={{ background: artworkCss(fv) }} />
                      <span className="fam-text">
                        <span className="fam-title">{fv.displayTitle}</span>
                        <span className="fam-sub">
                          {m.relation ? RELATION_LABEL[m.relation] : 'Original'} · {fv.artistName} · {fv.hood.name}
                          {inLib ? ' · in library' : ''}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {!unanalysed && <div className="section">
          <h3>Sounds similar {getState().world === 'library' ? 'in My Library' : 'in Discover'}</h3>
          <ul className="family">
            {similar.map(({ x, s }) => {
              const sv = index!.get(x)!;
              return (
                <li key={x}>
                  <button onClick={() => goTo(x)}>
                    <span className="fam-art" style={{ background: artworkCss(sv) }} />
                    <span className="fam-text">
                      <span className="fam-title">{sv.displayTitle}</span>
                      <span className="fam-sub">
                        {sv.artistName} · {Math.round(s * 100)}% match
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>}
        {details && <p className="provenance">
          {yt
            ? v.track.providers[0].externalId
              ? `Provider: YouTube · video ${v.track.providers[0].externalId} · played in YouTube’s own player.`
              : `Real song from ListenBrainz (popularity) and AcousticBrainz (measured features) · found on YouTube the first time you play it · played in YouTube’s own player.`
            : `Provider: Simulated catalog · ref ${v.track.providers[0].externalId} · playback is simulated (no audio).`}
        </p>}
      </div>
    </section>
  );
}
