/**
 * The fourteen moods as tags.
 *
 * Moods are suggested from how a song sounds (engine/moods.ts scores) and
 * become yours only when you accept them; you can add any of them yourself.
 * A song can have several. The landscape colour stays mood-based (never
 * genre): your mood tags refine it by moving the song's emotion estimate
 * (valence, arousal) part of the way toward the moods you gave it. Where a
 * song sits on the map is not changed: that is how it sounds.
 */
import type { AudioAnalysis, MoodId } from '../data/types';
import { MOOD_BY_ID, MOOD_MATCH, moodScore } from './moods';

export interface MoodTag {
  id: MoodId;
  name: string;
  /** where the mood sits in emotion space (valence, arousal), 0..1 */
  valence: number;
  arousal: number;
}

export const MOOD_TAGS: MoodTag[] = [
  { id: 'dreamy', name: 'Dreamy', valence: 0.6, arousal: 0.35 },
  { id: 'romantic', name: 'Romantic', valence: 0.72, arousal: 0.4 },
  { id: 'melancholic', name: 'Melancholic', valence: 0.18, arousal: 0.3 },
  { id: 'energetic', name: 'Energetic', valence: 0.65, arousal: 0.9 },
  { id: 'chill', name: 'Chill', valence: 0.6, arousal: 0.28 },
  { id: 'dark', name: 'Dark', valence: 0.12, arousal: 0.55 },
  { id: 'euphoric', name: 'Euphoric', valence: 0.92, arousal: 0.88 },
  { id: 'nostalgic', name: 'Nostalgic', valence: 0.5, arousal: 0.4 },
  { id: 'aggressive', name: 'Aggressive', valence: 0.2, arousal: 0.95 },
  { id: 'peaceful', name: 'Peaceful', valence: 0.68, arousal: 0.12 },
  { id: 'mysterious', name: 'Mysterious', valence: 0.32, arousal: 0.42 },
  { id: 'uplifting', name: 'Uplifting', valence: 0.85, arousal: 0.68 },
  { id: 'atmospheric', name: 'Atmospheric', valence: 0.45, arousal: 0.32 },
  { id: 'introspective', name: 'Introspective', valence: 0.35, arousal: 0.22 },
];

const BY_NAME = new Map(MOOD_TAGS.map((m) => [m.name.toLowerCase(), m]));
export const moodTagByName = (name: string) => BY_NAME.get(name.trim().toLowerCase());

/**
 * Up to `max` moods the sound suggests, best first: those that clearly match,
 * or the closest ones when none does (if they fit at all). Nothing for a song
 * we couldn't analyse.
 */
export function suggestMoods(a: AudioAnalysis, max = 3): MoodTag[] {
  if (a.source === 'none') return [];
  const scored = MOOD_TAGS.map((m) => ({ m, s: moodScore(MOOD_BY_ID.get(m.id)!, a) })).sort((a, b) => b.s - a.s);
  const bar = Math.min(MOOD_MATCH, Math.max(0.25, scored[0].s * 0.85));
  return scored
    .filter((x) => x.s >= bar)
    .slice(0, max)
    .map((x) => x.m);
}

/** How far your mood tags move the emotion estimate (the rest stays measured). */
export const MOOD_TAG_WEIGHT = 0.45;

/**
 * The analysis with its emotion estimate moved toward the moods you tagged.
 * Unknown names are ignored; with no moods the same object is returned.
 */
export function refineWithMoods(a: AudioAnalysis, names: string[]): AudioAnalysis {
  const moods = names.map(moodTagByName).filter((m): m is MoodTag => !!m);
  if (!moods.length) return a;
  const tv = moods.reduce((t, m) => t + m.valence, 0) / moods.length;
  const ta = moods.reduce((t, m) => t + m.arousal, 0) / moods.length;
  const base = a.affect ?? { valence: a.valence, arousal: a.energy, valenceConfidence: 0, arousalConfidence: 0, method: 'none' };
  // an unanalysed song has nothing measured: your moods are all there is
  const w = a.source === 'none' ? 0.85 : MOOD_TAG_WEIGHT;
  const valence = base.valence * (1 - w) + tv * w;
  const arousal = base.arousal * (1 - w) + ta * w;
  return {
    ...a,
    affect: {
      ...base,
      valence,
      arousal,
      valenceConfidence: Math.max(base.valenceConfidence, 0.6),
      arousalConfidence: Math.max(base.arousalConfidence, 0.6),
      method: `${base.method}+mood-tags`,
    },
  };
}
