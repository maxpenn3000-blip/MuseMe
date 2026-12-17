import type { TrackId } from '../data/types';
import { addToLibrary, removeFromLibrary, requestAddToPlaylist, useStore } from '../state/store';
import { artworkCss, formatDuration } from './artwork';
import { YouTubeBadge } from './YouTubeBadge';
import { CheckIcon, PlaylistAddIcon, PlusIcon } from './icons';

const VERSION_NAMES: Record<string, string> = {
  remix: 'Remix',
  cover: 'Cover',
  live: 'Live',
  acoustic: 'Acoustic',
  alternate: 'Alt. version',
  edit: 'Edit',
};

/** One search / list result. Clicking the body selects; the trailing button adds/removes. */
export function TrackRow({
  id,
  note,
  onOpen,
  selecting,
  selected,
  onToggle,
}: {
  id: TrackId;
  note?: string;
  onOpen: (id: TrackId) => void;
  selecting?: boolean;
  selected?: boolean;
  onToggle?: (id: TrackId) => void;
}) {
  const v = useStore((s) => s.index?.get(id));
  const owned = useStore((s) => s.libraryIds.has(id));
  const details = useStore((s) => s.settings.showDetails);
  if (!v) return null;
  const preview = v.track.providers[0];
  const versionType = v.track.version.type;
  return (
    <li className={'track-row' + (selected ? ' selected' : '')}>
      <button
        className="tr-main"
        onClick={() => (selecting ? onToggle?.(id) : onOpen(id))}
        aria-label={selecting ? `Select ${v.displayTitle} by ${v.artistName}` : `${v.displayTitle} by ${v.artistName}. Show in landscape`}
        aria-pressed={selecting ? !!selected : undefined}
      >
        {selecting && <span className={'tr-check' + (selected ? ' on' : '')} aria-hidden="true">{selected ? '✓' : ''}</span>}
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
            <span>{v.track.durationSec ? formatDuration(v.track.durationSec) : '–:––'}</span>
            <span className="dot-sep">·</span>
            {preview.provider === 'youtube' ? (
              <>
                <YouTubeBadge />
                {details && v.analysis.source === 'measured' && (
                  <>
                    <span className="dot-sep">·</span>
                    <span title="Measured on your PC by Sonic Listener">Measured</span>
                  </>
                )}
                {details && v.analysis.source === 'facts' && (
                  <>
                    <span className="dot-sep">·</span>
                    <span title="Placed from public tempo / key data (Deezer, GetSongBPM…); rough until measured">{Math.round(v.analysis.bpm)} BPM · public data</span>
                  </>
                )}
                {details && v.analysis.source === 'none' && (
                  <>
                    <span className="dot-sep">·</span>
                    <span className="unavail" title="No audio analysis yet, so it is shown grey. Play it here with Sonic Listener connected to measure it">Not analysed</span>
                  </>
                )}
              </>
            ) : (
              <>
                <span className="sim-tag" title="Simulated catalog data — not a real music provider">Simulated</span>
                <span className="dot-sep">·</span>
                <span className={preview.playback === 'none' ? 'unavail' : ''}>
                  {preview.playback === 'none' ? 'No preview' : 'Sim. preview'}
                </span>
              </>
            )}
            {note && (
              <>
                <span className="dot-sep">·</span>
                <span className="tr-note">{note}</span>
              </>
            )}
          </span>
        </span>
      </button>
      {!selecting && (
        <button className="tr-add ghost" onClick={() => requestAddToPlaylist([id])} aria-label={`Add ${v.track.title} to a playlist`} title="Add to playlist">
          <PlaylistAddIcon width={18} height={18} />
        </button>
      )}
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
