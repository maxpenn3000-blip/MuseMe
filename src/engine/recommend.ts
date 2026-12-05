/**
 * Discovery recommendations: tracks from the wider catalog that are NOT in
 * the library. Never added automatically — the user must choose to add them.
 */
import type { MoodId, TrackId } from '../data/types';
import { similarity } from './fingerprint';
import { MOOD_BY_ID, moodScore } from './moods';
import { isNewRelease, trendingScore } from './search';
import type { CatalogIndex } from './world';

export type RecReason = 'similar' | 'trending' | 'new' | 'mood' | 'unexpected';

export interface Recommendation {
  id: TrackId;
  score: number;
  reason: RecReason;
  /** e.g. "Similar to Paper Boats" */
  explanation: string;
}

export interface RecommendOptions {
  mood?: MoodId | null;
  /** Bias towards trending, e.g. from an opt-in context suggestion. */
  direction?: 'balanced' | 'trending' | 'new';
  limit?: number;
}

export function recommend(index: CatalogIndex, libraryIds: TrackId[], opts: RecommendOptions = {}): Recommendation[] {
  const limit = opts.limit ?? 14;
  const lib = new Set(libraryIds);
  const mood = opts.mood ? MOOD_BY_ID.get(opts.mood) : undefined;
  const libViews = libraryIds.map((id) => index.get(id)!).filter(Boolean);
  const out: Recommendation[] = [];

  for (const id of index.allIds) {
    if (lib.has(id)) continue;
    const v = index.get(id)!;
    // similarity to the closest library tracks
    let best = 0;
    let bestId: TrackId | null = null;
    let second = 0;
    for (const lv of libViews) {
      const s = similarity(v.fingerprint.vector, lv.fingerprint.vector);
      if (s > best) {
        second = best;
        best = s;
        bestId = lv.track.id;
      } else if (s > second) second = s;
    }
    const sim = libViews.length ? best * 0.7 + second * 0.3 : 0.3;
    const trend = trendingScore(v);
    const fresh = isNewRelease(v) ? 1 : 0;
    const m = mood ? moodScore(mood, v.analysis) : 0;
    const dir = opts.direction ?? 'balanced';

    let score = sim * 1.0 + trend * (dir === 'trending' ? 1.6 : 0.45) + fresh * (dir === 'new' ? 1.2 : 0.25) + m * (mood ? 1.4 : 0);
    let reason: RecReason = 'similar';
    let explanation = bestId ? `Sounds like ${index.get(bestId)!.track.title}` : 'Popular now';
    if (mood && m > 0.5 && m * 1.4 > sim) {
      reason = 'mood';
      explanation = `Fits ${mood.label}`;
    } else if (dir === 'trending' || (trend > 0.45 && trend * 0.45 > sim * 0.6)) {
      reason = 'trending';
      explanation = 'Trending now';
    } else if (fresh && (dir === 'new' || sim < 0.5)) {
      reason = 'new';
      explanation = 'New release';
    }
    // a pinch of serendipity: well-liked but far from the user's taste
    if (libViews.length && sim < 0.18 && v.track.popularity > 0.55) {
      score = Math.max(score, 0.55 + v.track.popularity * 0.2);
      reason = 'unexpected';
      explanation = 'Something different';
    }
    out.push({ id, score, reason, explanation });
  }
  out.sort((a, b) => b.score - a.score);
  // keep at most 2 "unexpected" so they stay surprising
  const picked: Recommendation[] = [];
  let unexpected = 0;
  for (const r of out) {
    if (r.reason === 'unexpected' && unexpected >= 2) continue;
    if (r.reason === 'unexpected') unexpected++;
    picked.push(r);
    if (picked.length >= limit) break;
  }
  return picked;
}
