/**
 * Backup: everything you made on this device, in one JSON file you keep.
 *
 * Included: My Library, playlists, likes, songs added from YouTube, tags and
 * collections, play history, Up Next preferences, and settings. Left out: your
 * API keys (secrets never go into a file) and caches that are rebuilt on their
 * own (song descriptions, profiles, YouTube matches).
 *
 * Importing replaces those things with the file's copy after a check that it
 * really is a Sonic Landscape backup. Your keys stay as they are.
 */
export const BACKUP_KEYS = [
  'sonic-landscape:library:v1',
  'sonic-landscape:playlists:v1',
  'sonic-landscape:likes:v1',
  'sonic-landscape:youtube-tracks:v1',
  'sonic-landscape:tags:v1',
  'sonic-landscape:history:v1',
  'sonic-landscape:upnext-avoid:v1',
  'sonic-landscape:settings:v1',
  'sonic-landscape:user-layout:v3',
] as const;

const SECRET_SETTINGS = ['youtubeApiKey', 'anthropicApiKey', 'getSongBpmKey'];
const SETTINGS = 'sonic-landscape:settings:v1';

export interface BackupFile {
  app: 'sonic-landscape';
  kind: 'backup';
  version: 1;
  createdAt: string;
  data: Record<string, unknown>;
}

type KV = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function makeBackup(s: KV, now = new Date()): BackupFile {
  const data: Record<string, unknown> = {};
  for (const k of BACKUP_KEYS) {
    const raw = s.getItem(k);
    if (raw == null) continue;
    try {
      let v = JSON.parse(raw);
      if (k === SETTINGS && v && typeof v === 'object') v = Object.fromEntries(Object.entries(v).filter(([key]) => !SECRET_SETTINGS.includes(key)));
      data[k] = v;
    } catch {
      /* unreadable entry: skipped */
    }
  }
  return { app: 'sonic-landscape', kind: 'backup', version: 1, createdAt: now.toISOString(), data };
}

/** What a file would restore, or why it can't be used. */
export function readBackup(text: string): { ok: true; file: BackupFile; summary: string } | { ok: false; reason: string } {
  let j: any;
  try {
    j = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'That file isn’t a Sonic Landscape backup (it isn’t JSON).' };
  }
  if (!j || j.app !== 'sonic-landscape' || j.kind !== 'backup' || typeof j.data !== 'object' || !j.data) return { ok: false, reason: 'That file isn’t a Sonic Landscape backup.' };
  if (j.version !== 1) return { ok: false, reason: 'This backup comes from a newer version of the app.' };
  const d = j.data as Record<string, any>;
  const n = (x: unknown) => (Array.isArray(x) ? x.length : 0);
  const parts = [
    `${n(d['sonic-landscape:library:v1']?.entries)} songs`,
    `${n(d['sonic-landscape:playlists:v1']?.playlists)} playlists`,
    `${n(d['sonic-landscape:likes:v1'])} likes`,
    `${n(d['sonic-landscape:tags:v1']?.tags)} tags`,
    `${n(d['sonic-landscape:tags:v1']?.collections)} collections`,
  ];
  return { ok: true, file: j as BackupFile, summary: parts.join(', ') };
}

/** Replace this device's data with the backup's (keys kept). */
export function restoreBackup(file: BackupFile, s: KV) {
  let keys: Record<string, unknown> = {};
  try {
    const cur = JSON.parse(s.getItem(SETTINGS) ?? '{}');
    keys = Object.fromEntries(Object.entries(cur).filter(([k]) => SECRET_SETTINGS.includes(k)));
  } catch {
    /* no settings yet */
  }
  for (const k of BACKUP_KEYS) {
    if (!(k in file.data)) {
      s.removeItem(k);
      continue;
    }
    let v = file.data[k];
    if (k === SETTINGS && v && typeof v === 'object') v = { ...(v as object), ...keys };
    s.setItem(k, JSON.stringify(v));
  }
}
