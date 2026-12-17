/**
 * Sonic Landscape — core data model.
 *
 * These systems are deliberately kept separate (see docs/ARCHITECTURE.md):
 *   catalog (Track, Artist, Album)  ·  audio analysis  ·  fingerprints
 *   relationships  ·  playback references  ·  personal library
 *   spatial coordinates  ·  recommendations  ·  mood / context
 *
 * A Track has exactly one identity (`id`) no matter which world it appears in.
 * The personal library only stores references (LibraryEntry) — never audio.
 */

export type TrackId = string;
export type ArtistId = string;
export type AlbumId = string;

/** Where a record came from. Phase 1 only ships `simulated`. */
export type ProviderName = 'simulated' | 'spotify' | 'apple-music' | 'youtube' | 'local';

export type VersionType =
  | 'original'
  | 'remix'
  | 'cover'
  | 'live'
  | 'acoustic'
  | 'alternate'
  | 'edit';

export interface Artist {
  id: ArtistId;
  name: string;
  /** Simulated data is always flagged so the UI never presents it as real. */
  simulated: boolean;
}

export interface Album {
  id: AlbumId;
  title: string;
  artistId: ArtistId;
  year: number;
  simulated: boolean;
}

/**
 * A playback reference: how (and whether) a provider lets us play the track.
 * We never assume unrestricted playback or audio extraction.
 */
export interface ProviderRef {
  provider: ProviderName;
  externalId: string;
  /** Can this provider play (or preview) the track for this user? */
  playback: 'full' | 'preview' | 'none';
  /** True when "playback" is a simulation (no actual audio is produced). */
  simulatedPlayback: boolean;
  url?: string;
  /** Part of a longer video (a chapter): play from startSec to endSec of it. */
  startSec?: number;
  endSec?: number;
}

/** Reference to artwork — either a remote URL or a generated descriptor. */
export interface ArtworkRef {
  kind: 'generated' | 'url';
  /** For generated artwork: a seed used to draw a deterministic cover. */
  seed?: number;
  url?: string;
}

export interface Track {
  id: TrackId;
  title: string;
  artistIds: ArtistId[];
  albumId: AlbumId;
  durationSec: number;
  releaseDate: string; // ISO date
  version: { type: VersionType; label?: string };
  genres: string[];
  /** 0..1 – used for "trending" and label priority. Simulated. */
  popularity: number;
  artwork: ArtworkRef;
  providers: ProviderRef[];
  simulated: boolean;
}

export type Mode = 'major' | 'minor';

/** Pitch class names, index = semitone above C. */
export const PITCH_CLASSES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'] as const;

/**
 * Audio analysis results. In Phase 1 every field is simulated
 * (`source: 'simulated'`); the shape matches what a real analysis
 * pipeline (key detection, beat tracking, spectral features, embeddings)
 * would produce, so it can be swapped in without touching the engine.
 */
export interface AudioAnalysis {
  trackId: TrackId;
  source: 'simulated' | 'provider' | 'analyzed' | 'acousticbrainz' | 'measured' | 'facts' | 'none';
  /**
   * Direct perceived-emotion estimates with confidence (0..1), when the
   * source provides a better route than the simulated fields. If absent,
   * estimateAffect() derives affect from the fields below.
   */
  affect?: { valence: number; arousal: number; valenceConfidence: number; arousalConfidence: number; method: string };
  /** Where these numbers came from (shown to the user). */
  provenance?: AnalysisProvenance;
  key: number; // 0..11 pitch class
  mode: Mode;
  bpm: number;
  energy: number; // 0..1
  valence: number; // 0..1 (sad → happy)
  danceability: number; // 0..1
  acousticness: number; // 0..1
  instrumentalness: number; // 0..1
  /** Spectral centroid proxy, 0 (dark/muffled) .. 1 (bright/airy). */
  brightness: number;
  timbre: {
    warmth: number; // 0..1
    roughness: number; // 0..1 (distortion, grit)
    airiness: number; // 0..1 (reverb, space)
  };
  instrumentation: string[];
  chordProgression: string; // roman numerals, e.g. "i–VI–III–VII"
  /** Measured spectral centroid in Hz (real analysis). Simulated data omits it. */
  spectralCentroidHz?: number;
  /** Measured percussive share of energy (HPSS), 0..1. Simulated data omits it. */
  percussiveRatio?: number;
  /** Sound description (AcousticBrainz timbre, rhythm and style features, engine/soundMap.ts): places a song on the sound map. */
  embedding?: number[];
}

export type AnalysisProvenance =
  | {
      kind: 'acousticbrainz';
      /** MusicBrainz recording ids whose AcousticBrainz analyses were combined (median). */
      recordingIds: string[];
      /** How the YouTube title was matched in MusicBrainz. */
      matched: { title: string; artist: string; score: number };
      fetchedAt: number;
    }
  | {
      kind: 'listener';
      /** When Sonic Listener started measuring this song on your PC (ms epoch). */
      measuredAt: number;
      durationSec: number;
      bpmConfidence: number;
      keyConfidence: number;
      method: string;
    }
  | {
      kind: 'facts';
      /** Public sources whose tempo agreed (see services/songFacts.ts). */
      bpmSources: string[];
      keySources: string[];
      fetchedAt: number;
    }
  | { kind: 'none'; reason: string; fetchedAt: number };

/** Derived visual + similarity identity of a track. */
export interface Fingerprint {
  trackId: TrackId;
  /** Normalised feature vector used for similarity & projection. */
  vector: number[];
  /** Linear sRGB 0..1 canonical colour (affect + residual acoustic model). */
  color: [number, number, number];
  /** Same colour in OKLab (what the renderer blends). */
  lab: [number, number, number];
  /** Affect-only model variant, kept for side-by-side comparison. */
  colorAffectOnly: [number, number, number];
  labAffectOnly: [number, number, number];
  /** Stage A output the colour was derived from. */
  features: import('../engine/features').MusicalFeatures;
  /** 0..1 – surface grain derived from timbre roughness. */
  texture: number;
  /** 0..1 – movement speed derived from tempo & rhythmic energy. */
  motion: number;
}

export type RelationshipType = 'remix_of' | 'cover_of' | 'samples' | 'alternate_of' | 'live_of' | 'acoustic_of';

/** Musical lineage. Independent of sonic similarity. */
export interface Relationship {
  from: TrackId; // the derivative
  to: TrackId; // the source
  type: RelationshipType;
  simulated: boolean;
}

export interface Point {
  x: number;
  y: number;
}

/** The user's personal library stores references only. */
export interface LibraryEntry {
  trackId: TrackId;
  addedAt: number;
  /** Coordinates frozen at the moment of adding — stable forever. */
  coords: Point;
  /** Provider reference used for playback (no audio is downloaded). */
  providerRef: ProviderRef;
}

export type WorldId = 'library' | 'discover';

export type MoodId =
  | 'melancholic'
  | 'focus'
  | 'aggressive'
  | 'euphoric'
  | 'nostalgic'
  | 'peaceful'
  | 'romantic'
  | 'energetic'
  | 'late-night'
  | 'chill'
  | 'dark'
  | 'mysterious'
  | 'uplifting'
  | 'atmospheric'
  | 'introspective'
  | 'dreamy';

export interface Catalog {
  tracks: Map<TrackId, Track>;
  artists: Map<ArtistId, Artist>;
  albums: Map<AlbumId, Album>;
  analyses: Map<TrackId, AudioAnalysis>;
  relationships: Relationship[];
  /** Insertion order — drives stable incremental placement. */
  order: TrackId[];
  /** Where songs sit by how they sound (real Discover catalog only). */
  soundMap?: import('../engine/soundMap').SoundMap;
}
