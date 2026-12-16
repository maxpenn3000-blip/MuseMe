/**
 * CatalogIndex: derived, read-only view over a Catalog — fingerprints,
 * stable coordinates, neighbourhoods, lineage and text search fields.
 * Recomputed only when the catalog itself changes, never per frame.
 */
import type { AudioAnalysis, Catalog, Fingerprint, Point, Track, TrackId } from '../data/types';
import { PITCH_CLASSES } from '../data/types';
import { computeFingerprint, similarity } from './fingerprint';
import { NEIGHBORHOODS, nearestNeighborhood, UNANALYSED_HARBOUR, type Neighborhood } from './neighborhoods';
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

  /** Named areas: sound-map regions for the real catalog, mood neighbourhoods otherwise. */
  readonly hoods: Neighborhood[];

  constructor(readonly catalog: Catalog, pinned?: Map<TrackId, Point>) {
    const regions = catalog.soundMap?.regions ?? [];
    this.hoods = regions.length
      ? [...regions.map((r) => ({ id: r.id, name: r.name, description: r.description, anchor: { x: r.x, y: r.y } })), UNANALYSED_HARBOUR]
      : NEIGHBORHOODS;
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
    const ideal = analysis.source === 'none' ? UNANALYSED_HARBOUR.anchor : this.catalog.soundMap?.position(id, analysis) ?? projectAnalysis(analysis);
    const p = this.spatial.place(id, ideal, own ? USER_SPACING : undefined);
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
      hood: analysis.source === 'none' ? UNANALYSED_HARBOUR : this.hoodAt(p),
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

  /** The named area a point belongs to. */
  hoodAt = (p: Point): Neighborhood => nearestNeighborhood(p, this.hoods);

  /**
   * The songs that sound most like this one, best first, with a 0..1 match.
   * Uses the sound map (timbre, rhythm, style) when the catalog has one, else
   * the colour fingerprint. Songs with no analysis are never suggested.
   */
  soundsLike(id: TrackId, k: number, scope: Iterable<TrackId> = this.catalog.order): { id: TrackId; s: number }[] {
    const v = this.views.get(id);
    if (!v || v.analysis.source === 'none') return [];
    const map = this.catalog.soundMap;
    const out: { id: TrackId; s: number }[] = [];
    for (const x of scope) {
      if (x === id) continue;
      const o = this.views.get(x);
      if (!o || o.analysis.source === 'none') continue;
      const s = map?.match({ id, analysis: v.analysis }, { id: x, analysis: o.analysis }) ?? similarity(v.fingerprint.vector, o.fingerprint.vector);
      out.push({ id: x, s });
    }
    return out.sort((a, b) => b.s - a.s).slice(0, k);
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
