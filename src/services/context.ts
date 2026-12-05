/**
 * Environmental & behavioural context.
 *
 * Context only influences ATMOSPHERE (a subtle tint) and OPTIONAL
 * suggestions. It never moves tracks. Nothing here requests permissions or
 * monitors the device: Phase 1 reads only the local clock. Other signals are
 * declared so the architecture is ready, but report themselves honestly as
 * not connected.
 */
import type { MoodId } from '../data/types';

export type DayPhase = 'dawn' | 'day' | 'dusk' | 'night';

export interface ContextSignal {
  id: 'time' | 'weather' | 'temperature' | 'screen-time' | 'listening';
  label: string;
  status: 'active' | 'not-connected' | 'unavailable';
  detail: string;
}

export function dayPhase(date = new Date()): DayPhase {
  const h = date.getHours() + date.getMinutes() / 60;
  if (h >= 5 && h < 8) return 'dawn';
  if (h >= 8 && h < 17.5) return 'day';
  if (h >= 17.5 && h < 21) return 'dusk';
  return 'night';
}

/** Subtle atmosphere per phase: [tint rgb], exposure. */
export function atmosphere(phase: DayPhase): { tint: [number, number, number]; exposure: number } {
  switch (phase) {
    case 'dawn':
      return { tint: [1.04, 0.99, 1.0], exposure: 1.0 };
    case 'day':
      return { tint: [1, 1, 1], exposure: 1.04 };
    case 'dusk':
      return { tint: [1.05, 0.98, 0.94], exposure: 0.98 };
    case 'night':
      return { tint: [0.95, 0.97, 1.05], exposure: 0.9 };
  }
}

export interface ContextSuggestion {
  id: string;
  text: string;
  mood?: MoodId;
  direction?: 'trending' | 'new';
}

/** Optional, dismissible suggestion. Never applied automatically. */
export function contextSuggestion(phase: DayPhase): ContextSuggestion {
  switch (phase) {
    case 'dawn':
      return { id: 'dawn-peaceful', text: 'Early hours — explore Peaceful?', mood: 'peaceful' };
    case 'day':
      return { id: 'day-focus', text: 'Daytime — explore Focus?', mood: 'focus' };
    case 'dusk':
      return { id: 'dusk-nostalgic', text: 'Evening — explore Nostalgic?', mood: 'nostalgic' };
    case 'night':
      return { id: 'night-late', text: 'It’s late — explore Late Night?', mood: 'late-night' };
  }
}

export function contextSignals(phase: DayPhase, playsTracked: number): ContextSignal[] {
  return [
    { id: 'time', label: 'Time of day', status: 'active', detail: `Local clock · ${phase} (no permission needed)` },
    { id: 'weather', label: 'Local weather', status: 'not-connected', detail: 'Not connected. Would require opt-in location — not requested in Phase 1.' },
    { id: 'temperature', label: 'Temperature', status: 'not-connected', detail: 'Not connected (depends on weather).' },
    {
      id: 'screen-time',
      label: 'Screen-time patterns',
      status: 'unavailable',
      detail: 'Browsers cannot read other apps’ usage, and we do not monitor devices. Use “Discovery direction” to tell us instead.',
    },
    { id: 'listening', label: 'Listening habits', status: 'active', detail: `Stored only on this device · ${playsTracked} plays` },
  ];
}
