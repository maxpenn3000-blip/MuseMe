/**
 * Play queue navigation with shuffle and repeat. Pure and position-based
 * (a playlist may contain the same track twice).
 */
import type { TrackId } from '../data/types';
import { mulberry32 } from '../data/rng';

export type RepeatMode = 'off' | 'all' | 'one';

export interface QueueState {
  /** Order the user chose (playlist order, sonic path, …). */
  base: TrackId[];
  /** Current play order: `base`, or a shuffle of it. */
  order: TrackId[];
  /** Position of the current track within `order`. */
  index: number;
  shuffle: boolean;
  repeat: RepeatMode;
}

export function makeQueue(base: TrackId[], startIndex = 0, shuffle = false, repeat: RepeatMode = 'off', seed = Date.now()): QueueState {
  const q: QueueState = { base, order: base, index: Math.max(0, Math.min(base.length - 1, startIndex)), shuffle: false, repeat };
  return shuffle ? setShuffle(q, true, seed) : q;
}

/** Fisher–Yates shuffle that keeps the current track first. */
export function setShuffle(q: QueueState, on: boolean, seed = Date.now()): QueueState {
  if (!q.order.length) return { ...q, shuffle: on };
  const current = q.order[q.index];
  if (on) {
    // remove ONE occurrence of the current entry, shuffle the rest
    const rest = q.base.slice();
    const at = q.shuffle ? rest.indexOf(current) : q.index;
    rest.splice(at >= 0 ? at : rest.indexOf(current), 1);
    const rng = mulberry32(seed >>> 0);
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    return { ...q, order: [current, ...rest], index: 0, shuffle: true };
  }
  // back to the chosen order, continuing from the current track
  const idx = q.base.indexOf(current);
  return { ...q, order: q.base, index: idx >= 0 ? idx : 0, shuffle: false };
}

export function cycleRepeat(r: RepeatMode): RepeatMode {
  return r === 'off' ? 'all' : r === 'all' ? 'one' : 'off';
}

/**
 * Where to go next.
 *  - `auto` = the track finished by itself: repeat-one replays it.
 *  - manual "next" always skips forward (repeat-one doesn't trap the user).
 * Returns null when playback should stop (end of queue, repeat off).
 */
export function nextIndex(q: QueueState, auto: boolean): number | null {
  if (!q.order.length) return null;
  if (auto && q.repeat === 'one') return q.index;
  if (q.index + 1 < q.order.length) return q.index + 1;
  return q.repeat === 'off' ? null : 0;
}

export function prevIndex(q: QueueState): number | null {
  if (!q.order.length) return null;
  if (q.index > 0) return q.index - 1;
  return q.repeat === 'all' ? q.order.length - 1 : null;
}

/** The tracks after the current one, in play order (for "Up next"). */
export function upNext(q: QueueState, n = 5): TrackId[] {
  const out = q.order.slice(q.index + 1, q.index + 1 + n);
  if (out.length < n && q.repeat === 'all') out.push(...q.order.slice(0, Math.min(q.index, n - out.length)));
  return out;
}
