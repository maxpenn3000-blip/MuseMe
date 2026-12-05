import { useMemo } from 'react';
import { similarity } from '../engine/fingerprint';
import { RELATION_LABEL } from '../engine/relationships';
import {
  addToLibrary,
  focusTrack,
  getState,
  inspect,
  loadTrack,
  removeFromLibrary,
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

export function InspectSheet() {
  const id = useStore((s) => s.inspectId);
  const index = useStore((s) => s.index);
  const owned = useStore((s) => (id ? s.libraryIds.has(id) : false));
  const libraryIds = useStore((s) => s.libraryIds);
  const world = useStore((s) => s.world);
  const liked = useStore((s) => (id ? s.likes.has(id) : false));

  const data = useMemo(() => {
    if (!id || !index) return null;
    const v = index.get(id)!;
    const family = index.graph.family(id);
    const scopeIds = world === 'library' ? [...libraryIds] : index.allIds;
    const similar = scopeIds
      .filter((x) => x !== id)
      .map((x) => ({ x, s: similarity(v.fingerprint.vector, index.get(x)!.fingerprint.vector) }))
      .sort((a, b) => b.s - a.s)
      .slice(0, 6);
    const moods = MOODS.map((m) => ({ m, s: moodScore(m, v.analysis) }))
      .sort((a, b) => b.s - a.s)
      .slice(0, 3);
    return { v, family, similar, moods };
  }, [id, index, libraryIds, world]);

  if (!data) return null;
  const { v, family, similar, moods } = data;
  const a = v.analysis;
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
            {v.albumTitle} · {v.track.releaseDate.slice(0, 4)} · {formatDuration(v.track.durationSec)}
          </p>
          {v.track.version.type !== 'original' && <span className="version-badge">{v.track.version.label ?? v.track.version.type}</span>}
        </div>
        <button className="icon-btn inspect-close" onClick={() => inspect(null)} aria-label="Close details">
          <CloseIcon />
        </button>
      </div>
      <div className="inspect-actions">
        <button className="pill-btn primary" onClick={() => loadTrack(v.track.id, { autoplay: true })} disabled={v.track.providers[0].playback === 'none'}>
          <PlayIcon width={16} height={16} /> {v.track.providers[0].playback === 'none' ? 'No preview' : 'Play (simulated)'}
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
      </div>
      <div className="sheet-body">
        <div className="section">
          <h3>Musical fingerprint</h3>
          <div className="facts">
            <div><span>Key</span>{v.keyLabel}</div>
            <div><span>Tempo</span>{a.bpm} BPM</div>
            <div><span>Chords</span>{a.chordProgression}</div>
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
          <p className="provenance">Analysis source: {a.source === 'simulated' ? 'simulated (no audio was analysed)' : a.source}</p>
        </div>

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

        <div className="section">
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
        </div>
        <p className="provenance">
          Provider: Simulated catalog · ref {v.track.providers[0].externalId} · playback is simulated (no audio).
        </p>
      </div>
    </section>
  );
}
