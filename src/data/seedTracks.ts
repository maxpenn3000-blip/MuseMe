/**
 * Hand-authored SIMULATED tracks. Every artist, title and audio feature here
 * is fictional — invented for the Phase 1 prototype. Nothing is real
 * provider data.
 *
 * Keys: "A" = A major, "F#m" = F♯ minor.
 * e=energy v=valence d=danceability a=acousticness i=instrumentalness
 * b=brightness w=warmth r=roughness air=airiness pop=popularity
 */

export interface SeedTrack {
  id: string;
  title: string;
  artist: string;
  album: string;
  date: string;
  genres: string[];
  version?: { type: 'remix' | 'cover' | 'live' | 'acoustic' | 'alternate' | 'edit'; label: string; of: string; rel?: 'samples' };
  key: string;
  bpm: number;
  e: number;
  v: number;
  d: number;
  a: number;
  i: number;
  b: number;
  w: number;
  r: number;
  air: number;
  inst: string[];
  ch: string;
  pop: number;
  dur: number;
  noPreview?: boolean;
}

export const SEED_TRACKS: SeedTrack[] = [
  // ── Family 1: an upbeat original, a dark remix, an acoustic cover ─────────
  { id: 'glasshouse-summer', title: 'Glasshouse Summer', artist: 'Mira Vale', album: 'Prism Weather', date: '2025-06-13', genres: ['indie pop'], key: 'A', bpm: 124, e: 0.82, v: 0.9, d: 0.74, a: 0.12, i: 0.05, b: 0.86, w: 0.55, r: 0.15, air: 0.4, inst: ['bright synths', 'clean guitar', 'claps', 'vocals'], ch: 'I–V–vi–IV', pop: 0.92, dur: 203 },
  { id: 'glasshouse-summer-nightfall', title: 'Glasshouse Summer', artist: 'Oswin Gray', album: 'Nightfall Reworks', date: '2025-11-02', genres: ['downtempo', 'electronic'], version: { type: 'remix', label: 'Nightfall Remix', of: 'glasshouse-summer' }, key: 'F#m', bpm: 82, e: 0.34, v: 0.16, d: 0.48, a: 0.1, i: 0.35, b: 0.22, w: 0.4, r: 0.25, air: 0.85, inst: ['sub bass', 'pitched vocal chops', 'tape reverb'], ch: 'i–VI–III–VII', pop: 0.71, dur: 276 },
  { id: 'glasshouse-summer-harlow', title: 'Glasshouse Summer', artist: 'June Harlow', album: 'Front Porch Sessions', date: '2026-03-21', genres: ['folk', 'acoustic'], version: { type: 'cover', label: 'Acoustic Cover', of: 'glasshouse-summer' }, key: 'A', bpm: 96, e: 0.3, v: 0.62, d: 0.4, a: 0.93, i: 0.04, b: 0.52, w: 0.88, r: 0.08, air: 0.35, inst: ['acoustic guitar', 'harmonies', 'brushed snare'], ch: 'I–V–vi–IV', pop: 0.44, dur: 231 },

  // ── Family 2: rock original + live version ───────────────────────────────
  { id: 'copper-wires', title: 'Copper Wires', artist: 'The Lantern Club', album: 'Ampersand', date: '2024-09-20', genres: ['indie rock'], key: 'E', bpm: 138, e: 0.86, v: 0.6, d: 0.52, a: 0.08, i: 0.06, b: 0.7, w: 0.5, r: 0.62, air: 0.3, inst: ['overdriven guitars', 'live drums', 'bass', 'vocals'], ch: 'I–IV–vi–V', pop: 0.66, dur: 214 },
  { id: 'copper-wires-live', title: 'Copper Wires', artist: 'The Lantern Club', album: 'Live at Halden Hall', date: '2026-02-14', genres: ['indie rock', 'live'], version: { type: 'live', label: 'Live at Halden Hall', of: 'copper-wires' }, key: 'E', bpm: 144, e: 0.93, v: 0.64, d: 0.45, a: 0.12, i: 0.05, b: 0.62, w: 0.55, r: 0.74, air: 0.62, inst: ['overdriven guitars', 'live drums', 'crowd'], ch: 'I–IV–vi–V', pop: 0.38, dur: 262 },

  // ── Family 3: synthwave original + club remix ────────────────────────────
  { id: 'neon-tide', title: 'Neon Tide', artist: 'Kasimir', album: 'Chrome Littoral', date: '2023-11-10', genres: ['synthwave', 'electronic'], key: 'Dm', bpm: 108, e: 0.66, v: 0.42, d: 0.64, a: 0.04, i: 0.55, b: 0.58, w: 0.45, r: 0.2, air: 0.6, inst: ['analog pads', 'arpeggiator', 'gated drums'], ch: 'i–VI–VII–i', pop: 0.63, dur: 248 },
  { id: 'neon-tide-club', title: 'Neon Tide', artist: 'Ada Kowalczyk', album: 'Neon Tide (Remixes)', date: '2026-10-30', genres: ['house', 'electronic'], version: { type: 'remix', label: 'Kowalczyk Club Mix', of: 'neon-tide' }, key: 'Dm', bpm: 124, e: 0.88, v: 0.7, d: 0.92, a: 0.02, i: 0.7, b: 0.72, w: 0.45, r: 0.18, air: 0.4, inst: ['four-on-the-floor kick', 'piano stabs', 'arpeggiator'], ch: 'i–VI–VII–i', pop: 0.58, dur: 392 },

  // ── Family 4: R&B original sampled by a hip-hop track ─────────────────────
  { id: 'salt-and-static', title: 'Salt & Static', artist: 'Wren Okafor', album: 'Low Tide Hymns', date: '2022-04-08', genres: ['alt r&b', 'soul'], key: 'Ebm', bpm: 72, e: 0.38, v: 0.32, d: 0.58, a: 0.35, i: 0.1, b: 0.34, w: 0.82, r: 0.12, air: 0.55, inst: ['rhodes', 'vocals', 'soft drums', 'bass'], ch: 'i–iv–VII–III', pop: 0.57, dur: 225 },
  { id: 'static-bloom', title: 'Static Bloom', artist: 'Duo Paloma', album: 'Concrete Garden', date: '2026-08-22', genres: ['hip-hop'], version: { type: 'alternate', label: 'samples “Salt & Static”', of: 'salt-and-static', rel: 'samples' }, key: 'Ebm', bpm: 90, e: 0.68, v: 0.5, d: 0.82, a: 0.18, i: 0.08, b: 0.45, w: 0.7, r: 0.35, air: 0.3, inst: ['chopped soul sample', 'boom-bap drums', 'rap vocals'], ch: 'i–iv', pop: 0.79, dur: 188 },

  // ── Family 5: ambient original + trance edit ─────────────────────────────
  { id: 'low-orbit', title: 'Low Orbit', artist: 'Halcyon Array', album: 'Perigee', date: '2021-01-15', genres: ['ambient'], key: 'C', bpm: 60, e: 0.12, v: 0.5, d: 0.1, a: 0.3, i: 0.98, b: 0.45, w: 0.6, r: 0.04, air: 0.96, inst: ['granular pads', 'field recordings', 'sine bells'], ch: 'I–IVmaj7', pop: 0.4, dur: 512 },
  { id: 'low-orbit-ascend', title: 'Low Orbit', artist: 'Halcyon Array', album: 'Perigee (Edits)', date: '2026-11-18', genres: ['trance', 'electronic'], version: { type: 'edit', label: 'Ascend Edit', of: 'low-orbit' }, key: 'C', bpm: 138, e: 0.86, v: 0.66, d: 0.75, a: 0.05, i: 0.92, b: 0.8, w: 0.4, r: 0.1, air: 0.82, inst: ['supersaw leads', 'rolling bass', 'granular pads'], ch: 'vi–IV–I–V', pop: 0.55, dur: 336 },

  // ── Family 6: neoclassical original + alternate version ──────────────────
  { id: 'paper-boats', title: 'Paper Boats', artist: 'Elodie Marsh', album: 'Small Hours', date: '2024-02-02', genres: ['neoclassical', 'piano'], key: 'Bb', bpm: 68, e: 0.14, v: 0.44, d: 0.15, a: 0.97, i: 0.95, b: 0.4, w: 0.85, r: 0.02, air: 0.6, inst: ['felt piano'], ch: 'I–vi–IV–V', pop: 0.6, dur: 184 },
  { id: 'paper-boats-strings', title: 'Paper Boats', artist: 'Elodie Marsh', album: 'Small Hours (Expanded)', date: '2025-02-02', genres: ['neoclassical', 'orchestral'], version: { type: 'alternate', label: 'Strings Version', of: 'paper-boats' }, key: 'Bb', bpm: 64, e: 0.24, v: 0.36, d: 0.12, a: 0.9, i: 0.96, b: 0.48, w: 0.75, r: 0.04, air: 0.8, inst: ['string quartet', 'felt piano'], ch: 'I–vi–IV–V', pop: 0.33, dur: 242 },

  // ── Family 7: metalcore original + lo-fi rework ─────────────────────────
  { id: 'riot-in-velvet', title: 'Riot in Velvet', artist: 'Grief Engine', album: 'Weightless Iron', date: '2025-04-25', genres: ['metalcore', 'metal'], key: 'C#m', bpm: 172, e: 0.97, v: 0.18, d: 0.32, a: 0.02, i: 0.1, b: 0.6, w: 0.3, r: 0.97, air: 0.2, inst: ['down-tuned guitars', 'blast beats', 'screamed vocals'], ch: 'i–♭II–i', pop: 0.52, dur: 221 },
  { id: 'riot-in-velvet-hollow', title: 'Riot in Velvet', artist: 'Hollow Sunday', album: 'Rooms', date: '2026-07-11', genres: ['lo-fi', 'hip-hop'], version: { type: 'remix', label: 'Hollow Lo-fi Rework', of: 'riot-in-velvet' }, key: 'C#m', bpm: 78, e: 0.26, v: 0.38, d: 0.62, a: 0.4, i: 0.85, b: 0.25, w: 0.8, r: 0.3, air: 0.45, inst: ['dusty drums', 'muted guitar loop', 'vinyl crackle'], ch: 'i–♭II–i', pop: 0.47, dur: 154 },

  // ── Standalone tracks across the sonic spectrum ──────────────────────────
  { id: 'saffron-hour', title: 'Saffron Hour', artist: 'Bruno Tessaro Quartet', album: 'Late Set', date: '2019-10-04', genres: ['jazz'], key: 'F', bpm: 118, e: 0.42, v: 0.64, d: 0.5, a: 0.86, i: 0.9, b: 0.5, w: 0.86, r: 0.12, air: 0.45, inst: ['upright bass', 'brushes', 'tenor sax', 'piano'], ch: 'ii–V–I', pop: 0.36, dur: 318 },
  { id: 'agua-lenta', title: 'Água Lenta', artist: 'Lívia Sá', album: 'Varanda', date: '2023-05-19', genres: ['bossa nova'], key: 'G', bpm: 132, e: 0.36, v: 0.7, d: 0.62, a: 0.88, i: 0.2, b: 0.56, w: 0.9, r: 0.05, air: 0.4, inst: ['nylon guitar', 'shaker', 'vocals'], ch: 'Imaj7–ii7–V7', pop: 0.48, dur: 197 },
  { id: 'iron-meridian', title: 'Iron Meridian', artist: 'Sektor 9', album: 'Bunker Light', date: '2025-12-01', genres: ['techno'], key: 'Fm', bpm: 132, e: 0.9, v: 0.22, d: 0.86, a: 0.01, i: 0.97, b: 0.42, w: 0.2, r: 0.55, air: 0.5, inst: ['909 kick', 'industrial percussion', 'acid line'], ch: 'i', pop: 0.5, dur: 412 },
  { id: 'cascade-runner', title: 'Cascade Runner', artist: 'Bexley Shore', album: 'Overclock', date: '2026-09-05', genres: ['drum & bass'], key: 'Gm', bpm: 174, e: 0.94, v: 0.5, d: 0.7, a: 0.02, i: 0.75, b: 0.76, w: 0.3, r: 0.4, air: 0.45, inst: ['amen breaks', 'reese bass', 'pads'], ch: 'i–VI–VII', pop: 0.61, dur: 285 },
  { id: 'study-rain', title: 'Study Rain', artist: 'Tomo Kise', album: 'Desk Lamp', date: '2024-11-11', genres: ['lo-fi', 'hip-hop'], key: 'Ab', bpm: 80, e: 0.22, v: 0.52, d: 0.6, a: 0.5, i: 0.92, b: 0.3, w: 0.82, r: 0.22, air: 0.4, inst: ['jazzy keys', 'dusty drums', 'rain'], ch: 'IVmaj7–iii7–ii7', pop: 0.74, dur: 142 },
  { id: 'dust-road-letter', title: 'Dust Road Letter', artist: 'Callum Reyes', album: 'Mile Markers', date: '2022-07-29', genres: ['country', 'americana'], key: 'D', bpm: 92, e: 0.45, v: 0.48, d: 0.45, a: 0.78, i: 0.05, b: 0.55, w: 0.84, r: 0.2, air: 0.3, inst: ['pedal steel', 'acoustic guitar', 'vocals'], ch: 'I–IV–I–V', pop: 0.42, dur: 239 },
  { id: 'starling-protocol', title: 'Starling Protocol', artist: 'NOVA/KIM', album: 'Signal Bloom', date: '2026-11-21', genres: ['electropop', 'k-pop'], key: 'B', bpm: 128, e: 0.9, v: 0.84, d: 0.88, a: 0.03, i: 0.04, b: 0.92, w: 0.4, r: 0.18, air: 0.3, inst: ['layered vocals', 'big synths', 'trap hats'], ch: 'vi–IV–I–V', pop: 0.97, dur: 196 },
  { id: 'lagos-satellite', title: 'Lagos Satellite', artist: 'Temi Adeyemi', album: 'Orbit Street', date: '2026-06-06', genres: ['afrobeats'], key: 'Ab', bpm: 106, e: 0.72, v: 0.86, d: 0.9, a: 0.2, i: 0.1, b: 0.7, w: 0.75, r: 0.1, air: 0.35, inst: ['log drums', 'guitar licks', 'vocals'], ch: 'I–vi–ii–V', pop: 0.88, dur: 211 },
  { id: 'marea-alta', title: 'Marea Alta', artist: 'Sol Ibáñez', album: 'Fuego Lento', date: '2026-04-17', genres: ['latin pop', 'reggaeton'], key: 'Bm', bpm: 96, e: 0.78, v: 0.74, d: 0.92, a: 0.1, i: 0.02, b: 0.68, w: 0.65, r: 0.12, air: 0.25, inst: ['dembow rhythm', 'synth bass', 'vocals'], ch: 'i–VI–III–VII', pop: 0.9, dur: 204 },
  { id: 'velvet-static-sky', title: 'Velvet Static Sky', artist: 'Moth Parade', album: 'Soft Collapse', date: '2020-03-13', genres: ['shoegaze'], key: 'E', bpm: 110, e: 0.68, v: 0.4, d: 0.3, a: 0.05, i: 0.3, b: 0.5, w: 0.6, r: 0.8, air: 0.92, inst: ['walls of fuzz guitar', 'buried vocals', 'reverb'], ch: 'I–♭VII–IV', pop: 0.34, dur: 297 },
  { id: 'cloud-cartography', title: 'Cloud Cartography', artist: 'Lumen Fields', album: 'Weather Atlas', date: '2023-08-18', genres: ['dream pop'], key: 'Db', bpm: 88, e: 0.4, v: 0.55, d: 0.42, a: 0.25, i: 0.3, b: 0.66, w: 0.65, r: 0.15, air: 0.94, inst: ['chorus guitar', 'breathy vocals', 'drum machine'], ch: 'Imaj7–IVmaj7', pop: 0.53, dur: 255 },
  { id: 'black-ice-season', title: 'Black Ice Season', artist: 'Kxng Sable', album: 'Cold Money', date: '2026-10-09', genres: ['trap', 'hip-hop'], key: 'Gm', bpm: 142, e: 0.76, v: 0.2, d: 0.78, a: 0.04, i: 0.06, b: 0.36, w: 0.3, r: 0.42, air: 0.5, inst: ['808s', 'rolling hats', 'dark bells', 'rap vocals'], ch: 'i–♭II', pop: 0.86, dur: 173 },
  { id: 'hallelujah-engine', title: 'Hallelujah Engine', artist: 'Grace Okonjo & The Assembly', album: 'Sunday Machinery', date: '2021-12-03', genres: ['gospel', 'soul'], key: 'Eb', bpm: 100, e: 0.8, v: 0.92, d: 0.66, a: 0.55, i: 0.05, b: 0.64, w: 0.92, r: 0.3, air: 0.6, inst: ['choir', 'hammond organ', 'live drums'], ch: 'I–IV–V–IV', pop: 0.39, dur: 268 },
  { id: 'pocket-change', title: 'Pocket Change', artist: 'The Gilded Strut', album: 'Sweat Equity', date: '2022-09-23', genres: ['funk'], key: 'E', bpm: 112, e: 0.8, v: 0.82, d: 0.9, a: 0.3, i: 0.4, b: 0.7, w: 0.78, r: 0.3, air: 0.2, inst: ['slap bass', 'clavinet', 'horn section'], ch: 'I7–IV7', pop: 0.46, dur: 234 },
  { id: 'mirrorball-heart', title: 'Mirrorball Heart', artist: 'Celeste Duval', album: 'Satin Hours', date: '2025-08-15', genres: ['disco', 'dance'], key: 'F#', bpm: 120, e: 0.84, v: 0.9, d: 0.94, a: 0.08, i: 0.1, b: 0.82, w: 0.6, r: 0.1, air: 0.4, inst: ['string swells', 'octave bass', 'vocals'], ch: 'ii–V–I', pop: 0.77, dur: 247 },
  { id: 'glacier-choir', title: 'Glacier Choir', artist: 'Ylva Strand', album: 'Fjordlight', date: '2024-01-26', genres: ['ambient', 'choral'], key: 'Em', bpm: 56, e: 0.1, v: 0.3, d: 0.05, a: 0.6, i: 0.6, b: 0.38, w: 0.5, r: 0.02, air: 0.98, inst: ['choir', 'drones'], ch: 'i–VI', pop: 0.29, dur: 446 },
  { id: 'forty-rooms', title: 'Forty Rooms', artist: 'Arc of Tides', album: 'Lighthouse Keeper', date: '2019-05-31', genres: ['post-rock'], key: 'D', bpm: 96, e: 0.6, v: 0.42, d: 0.3, a: 0.2, i: 0.95, b: 0.54, w: 0.55, r: 0.5, air: 0.85, inst: ['delay guitars', 'swelling drums', 'glockenspiel'], ch: 'I–iii–IV', pop: 0.31, dur: 521 },
  { id: 'kick-the-sign', title: 'Kick the Sign', artist: 'Bad Mileage', album: 'Two Chords Short', date: '2025-03-07', genres: ['punk'], key: 'A', bpm: 186, e: 0.95, v: 0.66, d: 0.5, a: 0.03, i: 0.02, b: 0.7, w: 0.4, r: 0.88, air: 0.1, inst: ['buzzsaw guitar', 'fast drums', 'shouted vocals'], ch: 'I–IV–V', pop: 0.4, dur: 128 },
  { id: 'river-of-nickels', title: 'River of Nickels', artist: 'Otis Barrow', album: 'Delta Weather', date: '2018-06-22', genres: ['blues'], key: 'Em', bpm: 76, e: 0.44, v: 0.3, d: 0.42, a: 0.7, i: 0.2, b: 0.4, w: 0.88, r: 0.45, air: 0.3, inst: ['slide guitar', 'harmonica', 'vocals'], ch: 'i–iv–v', pop: 0.27, dur: 262 },
  { id: 'clockwork-moss', title: 'Clockwork Moss', artist: 'Pell & Quill', album: 'Subroutines', date: '2023-02-17', genres: ['idm', 'electronic'], key: 'F#m', bpm: 126, e: 0.58, v: 0.45, d: 0.5, a: 0.06, i: 0.98, b: 0.62, w: 0.3, r: 0.35, air: 0.6, inst: ['glitch percussion', 'modular synth', 'music box'], ch: 'i–III–VII', pop: 0.32, dur: 309 },
  { id: 'harbor-lights-1984', title: 'Harbor Lights 1984', artist: 'Aiko Tamura', album: 'Seaside Drive', date: '2024-07-19', genres: ['city pop'], key: 'Ab', bpm: 114, e: 0.66, v: 0.8, d: 0.78, a: 0.15, i: 0.15, b: 0.78, w: 0.72, r: 0.08, air: 0.5, inst: ['electric piano', 'slap bass', 'brass', 'vocals'], ch: 'IVmaj7–III7–vi7', pop: 0.6, dur: 262 },
  { id: 'vhs-sunset', title: 'VHS Sunset', artist: 'Palms on Tape', album: 'Rewind Coast', date: '2022-08-12', genres: ['chillwave'], key: 'C', bpm: 98, e: 0.44, v: 0.62, d: 0.6, a: 0.1, i: 0.6, b: 0.55, w: 0.7, r: 0.22, air: 0.75, inst: ['wobbly synths', 'drum machine', 'tape hiss'], ch: 'Imaj7–vi7', pop: 0.43, dur: 233 },
  { id: 'title-sequence', title: 'Title Sequence for a Storm', artist: 'Ines Valcourt', album: 'Scores, Vol. II', date: '2025-10-24', genres: ['cinematic', 'orchestral'], key: 'Dm', bpm: 84, e: 0.7, v: 0.25, d: 0.15, a: 0.7, i: 1, b: 0.5, w: 0.6, r: 0.3, air: 0.8, inst: ['full orchestra', 'taiko', 'brass'], ch: 'i–VI–iv–V', pop: 0.45, dur: 301 },
  { id: 'two-am-tram', title: '2 A.M. Tram', artist: 'Oswin Gray', album: 'Night Lines', date: '2024-10-18', genres: ['downtempo', 'electronic'], key: 'Bm', bpm: 86, e: 0.32, v: 0.24, d: 0.55, a: 0.12, i: 0.8, b: 0.24, w: 0.45, r: 0.2, air: 0.82, inst: ['sub bass', 'muted keys', 'city ambience'], ch: 'i–VI', pop: 0.5, dur: 264 },
  { id: 'honey-in-the-wires', title: 'Honey in the Wires', artist: 'Wren Okafor', album: 'Low Tide Hymns', date: '2022-04-08', genres: ['alt r&b', 'soul'], key: 'Db', bpm: 78, e: 0.4, v: 0.6, d: 0.66, a: 0.3, i: 0.05, b: 0.42, w: 0.9, r: 0.1, air: 0.5, inst: ['rhodes', 'vocals', 'bass'], ch: 'IVmaj7–iii7', pop: 0.55, dur: 219 },
  { id: 'firstlight', title: 'Firstlight', artist: 'Mira Vale', album: 'Prism Weather', date: '2025-06-13', genres: ['indie pop'], key: 'D', bpm: 116, e: 0.7, v: 0.78, d: 0.66, a: 0.25, i: 0.05, b: 0.8, w: 0.6, r: 0.1, air: 0.5, inst: ['jangly guitar', 'synths', 'vocals'], ch: 'I–iii–IV', pop: 0.7, dur: 221 },
  { id: 'august-polaroids', title: 'August Polaroids', artist: 'June Harlow', album: 'Front Porch Sessions', date: '2026-03-21', genres: ['folk'], key: 'G', bpm: 84, e: 0.26, v: 0.46, d: 0.35, a: 0.92, i: 0.06, b: 0.45, w: 0.9, r: 0.06, air: 0.4, inst: ['fingerpicked guitar', 'vocals', 'cello'], ch: 'I–vi–IV', pop: 0.41, dur: 244 },
  { id: 'cathedral-of-ash', title: 'Cathedral of Ash', artist: 'Grief Engine', album: 'Weightless Iron', date: '2025-04-25', genres: ['metal'], key: 'Dm', bpm: 96, e: 0.88, v: 0.12, d: 0.2, a: 0.02, i: 0.3, b: 0.36, w: 0.3, r: 0.94, air: 0.5, inst: ['doom riffs', 'choir', 'growled vocals'], ch: 'i–♭VI–♭II', pop: 0.36, dur: 388 },
  { id: 'phosphor', title: 'Phosphor', artist: 'Kasimir', album: 'Chrome Littoral', date: '2023-11-10', genres: ['synthwave'], key: 'Am', bpm: 100, e: 0.56, v: 0.34, d: 0.55, a: 0.04, i: 0.9, b: 0.5, w: 0.4, r: 0.18, air: 0.7, inst: ['analog pads', 'gated drums'], ch: 'i–VII–VI', pop: 0.42, dur: 271 },
  { id: 'blue-hour-voicemail', title: 'Blue Hour Voicemail', artist: 'Lumen Fields', album: 'Weather Atlas', date: '2023-08-18', genres: ['dream pop', 'indie'], key: 'F#m', bpm: 76, e: 0.28, v: 0.26, d: 0.38, a: 0.3, i: 0.2, b: 0.4, w: 0.6, r: 0.1, air: 0.9, inst: ['tremolo guitar', 'voicemail sample', 'vocals'], ch: 'i–iv', pop: 0.38, dur: 238 },
  { id: 'sundial-swing', title: 'Sundial Swing', artist: 'Bruno Tessaro Quartet', album: 'Late Set', date: '2019-10-04', genres: ['jazz', 'swing'], key: 'Bb', bpm: 168, e: 0.66, v: 0.8, d: 0.72, a: 0.9, i: 0.85, b: 0.62, w: 0.84, r: 0.15, air: 0.35, inst: ['walking bass', 'ride cymbal', 'trumpet'], ch: 'I–vi–ii–V', pop: 0.3, dur: 247 },
  { id: 'paper-moon-radio', title: 'Paper Moon Radio', artist: 'Aiko Tamura', album: 'Seaside Drive', date: '2024-07-19', genres: ['city pop'], key: 'Eb', bpm: 104, e: 0.55, v: 0.66, d: 0.7, a: 0.2, i: 0.2, b: 0.66, w: 0.78, r: 0.06, air: 0.55, inst: ['electric piano', 'saxophone', 'vocals'], ch: 'IVmaj7–iii7–ii7', pop: 0.46, dur: 274, noPreview: true },
  { id: 'heatwave-protocol', title: 'Heatwave Protocol', artist: 'NOVA/KIM', album: 'Signal Bloom', date: '2026-11-21', genres: ['electropop', 'k-pop'], key: 'G', bpm: 132, e: 0.94, v: 0.72, d: 0.86, a: 0.02, i: 0.05, b: 0.88, w: 0.35, r: 0.3, air: 0.25, inst: ['brass synths', 'trap hats', 'chant vocals'], ch: 'i–VII–VI–VII', pop: 0.91, dur: 183 },
  { id: 'unfinished-letters', title: 'Unfinished Letters', artist: 'Elodie Marsh', album: 'Small Hours', date: '2024-02-02', genres: ['neoclassical', 'piano'], key: 'Fm', bpm: 62, e: 0.1, v: 0.18, d: 0.1, a: 0.98, i: 0.98, b: 0.3, w: 0.82, r: 0.02, air: 0.65, inst: ['felt piano', 'room tone'], ch: 'i–VI–III–VII', pop: 0.47, dur: 206 },
  { id: 'gravel-and-gold', title: 'Gravel & Gold', artist: 'Callum Reyes', album: 'Mile Markers', date: '2022-07-29', genres: ['country'], key: 'G', bpm: 120, e: 0.72, v: 0.82, d: 0.62, a: 0.6, i: 0.05, b: 0.7, w: 0.82, r: 0.25, air: 0.25, inst: ['telecaster', 'fiddle', 'vocals'], ch: 'I–IV–V', pop: 0.5, dur: 199 },
  { id: 'warehouse-prayer', title: 'Warehouse Prayer', artist: 'Sektor 9', album: 'Bunker Light', date: '2025-12-01', genres: ['techno', 'industrial'], key: 'Cm', bpm: 138, e: 0.95, v: 0.14, d: 0.8, a: 0.01, i: 0.96, b: 0.3, w: 0.2, r: 0.75, air: 0.55, inst: ['distorted kick', 'metallic hits', 'drone'], ch: 'i', pop: 0.44, dur: 437 },
  { id: 'soft-focus', title: 'Soft Focus', artist: 'Tomo Kise', album: 'Desk Lamp', date: '2024-11-11', genres: ['lo-fi', 'chillhop'], key: 'Eb', bpm: 84, e: 0.24, v: 0.6, d: 0.62, a: 0.45, i: 0.94, b: 0.36, w: 0.84, r: 0.2, air: 0.45, inst: ['guitar loop', 'dusty drums', 'vinyl'], ch: 'Imaj7–vi7', pop: 0.66, dur: 131 },
  { id: 'kintsugi', title: 'Kintsugi', artist: 'Ylva Strand', album: 'Fjordlight', date: '2024-01-26', genres: ['ambient', 'neoclassical'], key: 'A', bpm: 64, e: 0.16, v: 0.58, d: 0.1, a: 0.7, i: 0.9, b: 0.6, w: 0.62, r: 0.03, air: 0.92, inst: ['harp', 'pads', 'glass harmonica'], ch: 'I–V/vi', pop: 0.28, dur: 358 },
  { id: 'carnival-at-dusk', title: 'Carnival at Dusk', artist: 'Temi Adeyemi', album: 'Orbit Street', date: '2026-06-06', genres: ['afrobeats', 'amapiano'], key: 'Fm', bpm: 112, e: 0.6, v: 0.58, d: 0.88, a: 0.15, i: 0.3, b: 0.5, w: 0.75, r: 0.12, air: 0.5, inst: ['log drums', 'shakers', 'piano'], ch: 'i–iv–VII', pop: 0.73, dur: 269 },
  { id: 'last-train-home', title: 'Last Train Home', artist: 'The Lantern Club', album: 'Ampersand', date: '2024-09-20', genres: ['indie rock', 'ballad'], key: 'C', bpm: 74, e: 0.42, v: 0.36, d: 0.3, a: 0.4, i: 0.05, b: 0.46, w: 0.7, r: 0.3, air: 0.55, inst: ['piano', 'clean guitar', 'vocals', 'strings'], ch: 'vi–IV–I–V', pop: 0.49, dur: 289 },
  { id: 'gloss', title: 'Gloss', artist: 'Celeste Duval', album: 'Satin Hours', date: '2025-08-15', genres: ['nu-disco', 'dance'], key: 'Am', bpm: 118, e: 0.74, v: 0.62, d: 0.9, a: 0.05, i: 0.3, b: 0.75, w: 0.55, r: 0.1, air: 0.45, inst: ['filtered strings', 'funky guitar', 'vocoder'], ch: 'i–iv–VII–III', pop: 0.59, dur: 231 },
  { id: 'monsoon-dial-tone', title: 'Monsoon Dial Tone', artist: 'Ravi Menon', album: 'Monsoon Circuits', date: '2026-11-28', genres: ['electronic', 'indian classical'], key: 'D', bpm: 102, e: 0.58, v: 0.56, d: 0.6, a: 0.45, i: 0.85, b: 0.6, w: 0.7, r: 0.2, air: 0.7, inst: ['sitar', 'tabla', 'modular synth'], ch: 'I (drone)', pop: 0.52, dur: 344 },
  { id: 'polar-night-drive', title: 'Polar Night Drive', artist: 'Bexley Shore', album: 'Overclock', date: '2026-09-05', genres: ['liquid drum & bass'], key: 'Ebm', bpm: 172, e: 0.7, v: 0.4, d: 0.65, a: 0.06, i: 0.7, b: 0.5, w: 0.5, r: 0.15, air: 0.85, inst: ['rolling breaks', 'warm pads', 'vocal wisps'], ch: 'i–VI–III', pop: 0.48, dur: 318 },
  { id: 'peach-fuzz', title: 'Peach Fuzz', artist: 'Moth Parade', album: 'Soft Collapse', date: '2020-03-13', genres: ['shoegaze', 'dream pop'], key: 'B', bpm: 124, e: 0.74, v: 0.66, d: 0.45, a: 0.05, i: 0.2, b: 0.62, w: 0.65, r: 0.7, air: 0.88, inst: ['fuzz guitars', 'vocals'], ch: 'I–IV', pop: 0.37, dur: 216 },
  { id: 'smoke-signals', title: 'Smoke Signals', artist: 'Kxng Sable', album: 'Cold Money', date: '2026-10-09', genres: ['trap', 'hip-hop'], key: 'Am', bpm: 140, e: 0.7, v: 0.3, d: 0.74, a: 0.05, i: 0.1, b: 0.4, w: 0.35, r: 0.35, air: 0.55, inst: ['808s', 'flute loop', 'rap vocals'], ch: 'i–VI', pop: 0.8, dur: 166 },
];

/** Tracks the prototype starts with in "My Library". */
export const STARTER_LIBRARY: string[] = [
  'glasshouse-summer',
  'glasshouse-summer-nightfall',
  'copper-wires',
  'neon-tide',
  'salt-and-static',
  'low-orbit',
  'paper-boats',
  'riot-in-velvet',
  'saffron-hour',
  'study-rain',
  'cloud-cartography',
  'starling-protocol',
  'velvet-static-sky',
  'two-am-tram',
  'firstlight',
  'august-polaroids',
  'unfinished-letters',
  'pocket-change',
  'title-sequence',
  'harbor-lights-1984',
];
