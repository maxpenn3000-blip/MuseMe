/**
 * The Sonic Listener's local interface (http://127.0.0.1:<port>), shared by the
 * listener and the web app. Every request needs the pairing token:
 *   Authorization: Bearer <token>   or   ?token=<token>
 *
 *   GET /status  → ListenerStatus
 *   GET /tracks  → TrackSummary[] (recent listening sessions, newest first)
 *   WS  /live    → ListenerMessage stream (≈10 live frames per second)
 */
import type { LiveAtmosphere, ListenerState, TrackSummary } from './listener';
import type { MusicEvidence } from './detect';

export const LISTENER_PORTS = [47800, 47801, 47802, 47803];
export const LISTENER_VERSION = '0.1.0';

export interface CaptureInfo {
  ok: boolean;
  source: 'loopback' | 'test-signal' | 'none';
  sampleRate?: number;
  error?: string;
  since?: number;
}

export interface ListenerStatus {
  app: 'sonic-listener';
  version: string;
  state: ListenerState;
  paused: boolean;
  capture: CaptureInfo;
  evidence: MusicEvidence;
  /** CPU of the whole listener, % of one core, averaged over ~2 s */
  cpu: number;
  memoryMB: number;
  current: TrackSummary | null;
  recent: TrackSummary[];
}

export type ListenerMessage =
  | { type: 'status'; status: ListenerStatus }
  | { type: 'live'; live: LiveAtmosphere }
  | { type: 'track'; track: TrackSummary };
