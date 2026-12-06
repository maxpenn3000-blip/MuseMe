/**
 * CatalogIndex: derived, read-only view over a Catalog — fingerprints,
 * stable coordinates, neighbourhoods, lineage and text search fields.
 * Recomputed only when the catalog itself changes, never per frame.
 */
import type { AudioAnalysis, Catalog, Fingerprint, Point, Track, TrackId } from '../data/types';
import { PITCH_CLASSES } from '../data/types';
import { computeFingerprint } from './fingerprint';
import { nearestNeighborhood, UNANALYSED_HARBOUR, type Neighborhood } from './neighborhoods';
import { RelationshipGraph } from './relationships';
import { projectAnalysis, SpatialIndex, USER_SPACING } from './spatial';

export interface TrackView {
  track: Track;
  analysis: AudioAnalysis;
  fingerprint: Fingerprint;
  artistName: string;
  albumTitle: string;
  /** "Title (Version Label)" */
  displayTitle: string;
  keyLabel: string;
  hood: Neighborhood;
  /** Normalised, accent-free search text per field. */
  search: { title: string; artist: string; album: string; genre: string; version: string; extra: string };
}

export function normalize(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9#♯♭ ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function keyLabel(a: AudioAnalysis): string {
  return `${PITCH_CLASSES[a.key]} ${a.mode}`;
}

export class CatalogIndex {
  readonly views = new Map<TrackId, TrackView>();
  readonly spatial = new SpatialIndex();
  readonly graph: RelationshipGraph;

  constructor(readonly catalog: Catalog, pinned?: Map<TrackId, Point>) {
    this.graph = new RelationshipGraph(catalog.relationships);
    // Pinned coordinates (from the persisted library) are restored first, so
    // tracks the user already owns keep exactly the place they had.
    if (pinned) for (const [id, p] of pinned) if (catalog.tracks.has(id)) this.spatial.pin(id, p);
    for (const id of catalog.order) this.addView(id);
  }

  private addView(id: TrackId) {
    const track = this.catalog.tracks.get(id)!;
    const analysis = this.catalog.analyses.get(id)!;
    const fingerprint = computeFingerprint(analysis);
    const own = track.providers.some((pr) => pr.provider === 'youtube');
    const p = this.spatial.place(id, analysis.source === 'none' ? UNANALYSED_HARBOUR.anchor : projectAnalysis(analysis), own ? USER_SPACING : undefined);
    const artistName = track.artistIds.map((a) => this.catalog.artists.get(a)?.name ?? 'Unknown artist').join(', ');
    const albumTitle = this.catalog.albums.get(track.albumId)?.title ?? '';
    const vLabel = track.version.label ?? '';
    const parent = this.graph.parent(id);
    const parentTitle = parent ? this.catalog.tracks.get(parent.to)?.title ?? '' : '';
    this.views.set(id, {
      track,
      analysis,
      fingerprint,
      artistName,
      albumTitle,
      displayTitle: vLabel && track.version.type !== 'original' ? `${track.title} (${vLabel})` : track.title,
      keyLabel: keyLabel(analysis),
      hood: nearestNeighborhood(p),
      search: {
        title: normalize(track.title),
        artist: normalize(artistName),
        album: normalize(albumTitle),
        genre: normalize(track.genres.join(' ')),
        version: normalize(`${track.version.type === 'original' ? '' : track.version.type} ${vLabel} ${parentTitle}`),
        extra: normalize(`${analysis.instrumentation.join(' ')} ${keyLabel(analysis)}`),
      },
    });
  }

  get(id: TrackId): TrackView | undefined {
    return this.views.get(id);
  }

  coords(id: TrackId): Point | undefined {
    return this.spatial.get(id);
  }

  relationships() {
    return this.catalog.relationships;
  }

  get allIds(): TrackId[] {
    return this.catalog.order;
  }
}
