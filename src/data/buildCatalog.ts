import type { AudioAnalysis, Catalog, Relationship, RelationshipType, Track, VersionType } from './types';
import { generateProceduralTracks } from './proceduralTracks';
import { SEED_TRACKS, type SeedTrack } from './seedTracks';
import { hashString } from './rng';

const KEY_INDEX: Record<string, number> = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11,
};

export function parseKey(k: string): { key: number; mode: 'major' | 'minor' } {
  const minor = k.endsWith('m');
  const root = minor ? k.slice(0, -1) : k;
  const key = KEY_INDEX[root];
  if (key === undefined) throw new Error(`Unknown key "${k}"`);
  return { key, mode: minor ? 'minor' : 'major' };
}

export function slug(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

const REL_FOR_VERSION: Partial<Record<VersionType, RelationshipType>> = {
  remix: 'remix_of',
  cover: 'cover_of',
  live: 'live_of',
  acoustic: 'acoustic_of',
  alternate: 'alternate_of',
  edit: 'remix_of',
};

/**
 * Builds the SIMULATED global catalog. A real provider would populate the
 * same structure from API responses + an analysis pipeline.
 */
export function buildSimulatedCatalog(proceduralCount = 110): Catalog {
  const catalog: Catalog = {
    tracks: new Map(),
    artists: new Map(),
    albums: new Map(),
    analyses: new Map(),
    relationships: [],
    order: [],
  };
  const seeds: SeedTrack[] = [...SEED_TRACKS, ...generateProceduralTracks(proceduralCount)];

  for (const s of seeds) {
    if (catalog.tracks.has(s.id)) throw new Error(`Duplicate track id ${s.id}`);
    const artistId = 'artist:' + slug(s.artist);
    if (!catalog.artists.has(artistId)) catalog.artists.set(artistId, { id: artistId, name: s.artist, simulated: true });
    const albumId = 'album:' + slug(s.artist + ' ' + s.album);
    if (!catalog.albums.has(albumId))
      catalog.albums.set(albumId, { id: albumId, title: s.album, artistId, year: Number(s.date.slice(0, 4)), simulated: true });

    const track: Track = {
      id: s.id,
      title: s.title,
      artistIds: [artistId],
      albumId,
      durationSec: s.dur,
      releaseDate: s.date,
      version: s.version ? { type: s.version.type, label: s.version.label } : { type: 'original' },
      genres: s.genres,
      popularity: s.pop,
      artwork: { kind: 'generated', seed: hashString(s.id) },
      providers: [
        {
          provider: 'simulated',
          externalId: 'sim:' + s.id,
          playback: s.noPreview ? 'none' : 'preview',
          simulatedPlayback: true,
        },
      ],
      simulated: true,
    };
    catalog.tracks.set(s.id, track);
    catalog.order.push(s.id);

    const { key, mode } = parseKey(s.key);
    const analysis: AudioAnalysis = {
      trackId: s.id,
      source: 'simulated',
      key,
      mode,
      bpm: s.bpm,
      energy: s.e,
      valence: s.v,
      danceability: s.d,
      acousticness: s.a,
      instrumentalness: s.i,
      brightness: s.b,
      timbre: { warmth: s.w, roughness: s.r, airiness: s.air },
      instrumentation: s.inst,
      chordProgression: s.ch,
    };
    catalog.analyses.set(s.id, analysis);

    if (s.version) {
      const type: RelationshipType = s.version.rel ?? REL_FOR_VERSION[s.version.type] ?? 'alternate_of';
      const rel: Relationship = { from: s.id, to: s.version.of, type, simulated: true };
      catalog.relationships.push(rel);
    }
  }
  for (const r of catalog.relationships) {
    if (!catalog.tracks.has(r.to)) throw new Error(`Relationship target missing: ${r.to}`);
  }
  return catalog;
}
