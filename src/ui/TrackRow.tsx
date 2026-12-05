import type { TrackId } from '../data/types';
import { addToLibrary, removeFromLibrary, useStore } from '../state/store';
import { artworkCss, formatDuration } from './artwork';
import { CheckIcon, PlusIcon } from './icons';

const VERSION_NAMES: Record<string, string> = {
  remix: 'Remix',
  cover: 'Cover',
  live: 'Live',
  acoustic: 'Acoustic',
  alternate: 'Alt. version',
  edit: 'Edit',
};

/** One search / list result. Clicking the body selects; the trailing button adds/removes. */
export function TrackRow({ id, note, onOpen }: { id: TrackId; note?: string; onOpen: (id: TrackId) => void }) {
  const v = useStore((s) => s.index?.get(id));
  const owned = useStore((s) => s.libraryIds.has(id));
  if (!v) return null;
  const preview = v.track.providers[0];
  const versionType = v.track.version.type;
  return (
    <li className="track-row">
      <button className="tr-main" onClick={() => onOpen(id)} aria-label={`${v.displayTitle} by ${v.artistName}. Show in landscape`}>
        <span className="tr-art" style={{ background: artworkCss(v) }} />
        <span className="tr-text">
          <span className="tr-title">
            {v.track.title}
            {versionType !== 'original' && <span className="version-badge">{v.track.version.label ?? VERSION_NAMES[versionType]}</span>}
          </span>
          <span className="tr-sub">
            {v.artistName} · {v.albumTitle}
          </span>
          <span className="tr-meta">
            <span>{formatDuration(v.track.durationSec)}</span>
            <span className="dot-sep">·</span>
            <span className="sim-tag" title="Simulated catalog data — not a real music provider">Simulated</span>
            <span className="dot-sep">·</span>
            <span className={preview.playback === 'none' ? 'unavail' : ''}>
              {preview.playback === 'none' ? 'No preview' : 'Sim. preview'}
            </span>
            {note && (
              <>
                <span className="dot-sep">·</span>
                <span className="tr-note">{note}</span>
              </>
            )}
          </span>
        </span>
      </button>
      <button
        className={'tr-add' + (owned ? ' on' : '')}
        onClick={() => (owned ? removeFromLibrary(id) : addToLibrary(id))}
        aria-label={owned ? `Remove ${v.track.title} from My Library` : `Add ${v.track.title} to My Library`}
        aria-pressed={owned}
        title={owned ? 'In My Library — click to remove' : 'Add to My Library'}
      >
        {owned ? <CheckIcon /> : <PlusIcon />}
      </button>
    </li>
  );
}
