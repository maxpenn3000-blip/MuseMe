/**
 * "About this song": a short description of what is playing.
 *
 * 1. Wikipedia (free, no key): the song's own article if there is one, and
 *    the artist's. Text is CC BY-SA, so it is always shown with a link back.
 * 2. If Wikipedia has no article on the song and the user saved an Anthropic
 *    API key in Settings, Claude searches the web and writes two or three
 *    sentences, with its sources listed. That costs the user a little per song,
 *    so each answer is kept on this device and never asked for twice.
 */

export interface InfoSource {
  title: string;
  url: string;
}

export interface SongInfo {
  /** Song (or album / tape) article, if Wikipedia has one. */
  song?: { title: string; text: string; url: string };
  /** Artist article. */
  artist?: { title: string; text: string; url: string };
  /** Written by Claude from a web search, when Wikipedia had no song article. */
  ai?: { text: string; sources: InfoSource[] };
  /** Why there is nothing (or less than hoped). */
  note?: string;
  fetchedAt: number;
}

const CACHE_KEY = 'sonic-landscape:song-info:v1';
const WIKI_MAX_AGE = 30 * 24 * 3600 * 1000;

type Fetch = typeof fetch;

/* ───────────── cache ───────────── */

function readCache(): Record<string, SongInfo> {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

function writeCache(id: string, info: SongInfo) {
  try {
    const all = readCache();
    all[id] = info;
    // keep the newest 400
    const keys = Object.keys(all).sort((a, b) => all[b].fetchedAt - all[a].fetchedAt);
    for (const k of keys.slice(400)) delete all[k];
    localStorage.setItem(CACHE_KEY, JSON.stringify(all));
  } catch {
    /* storage full or unavailable: fine, just not cached */
  }
}

export function cachedSongInfo(id: string): SongInfo | null {
  const c = readCache()[id];
  if (!c) return null;
  // AI answers are kept (they cost money); Wikipedia text is refreshed monthly
  if (!c.ai && Date.now() - c.fetchedAt > WIKI_MAX_AGE) return null;
  return c;
}

/* ───────────── Wikipedia ───────────── */

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const MUSIC_WORK = /\b(song|single|album|mixtape|ep|extended play|track|soundtrack|compilation)\b/i;
const MUSICIAN = /\b(singer|rapper|musician|band|producer|songwriter|dj|group|composer|duo|trio|artist|vocalist|record producer|guitarist|pianist|drummer|emcee|mc)\b/i;

interface WikiPage {
  title: string;
  description?: string;
  extract?: string;
  index?: number;
}

async function wikiSearch(q: string, f: Fetch, limit = 6): Promise<WikiPage[]> {
  const qs = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    origin: '*',
    redirects: '1',
    generator: 'search',
    gsrsearch: q,
    gsrlimit: String(limit),
    prop: 'description|extracts',
    exintro: '1',
    explaintext: '1',
    exsentences: '4',
    exlimit: String(limit),
  });
  const res = await f(`https://en.wikipedia.org/w/api.php?${qs}`);
  if (!res.ok) throw new Error(`Wikipedia answered ${res.status}`);
  const j = await res.json();
  const pages: WikiPage[] = j?.query?.pages ?? [];
  return pages.sort((a, b) => (a.index ?? 99) - (b.index ?? 99));
}

const pageUrl = (title: string) => `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;

function clip(text: string, max = 520): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const end = cut.lastIndexOf('. ');
  return end > 120 ? cut.slice(0, end + 1) : cut.trimEnd() + '…';
}

/** The song's article: a music work whose title matches and whose text names the artist. */
export function pickSongPage(pages: WikiPage[], title: string, artist: string): WikiPage | null {
  const t = norm(title);
  const a = norm(artist);
  if (!t) return null;
  for (const p of pages) {
    const pt = norm(p.title);
    const about = `${p.description ?? ''} ${p.extract ?? ''}`;
    if (!MUSIC_WORK.test(p.description ?? '') && !MUSIC_WORK.test((p.extract ?? '').slice(0, 300))) continue;
    if (!(pt === t || pt.startsWith(t + ' '))) continue;
    if (a && !norm(about).includes(a)) continue;
    return p;
  }
  return null;
}

/** The artist's article: a musician whose page title is their name. */
export function pickArtistPage(pages: WikiPage[], artist: string): WikiPage | null {
  const a = norm(artist);
  if (!a) return null;
  for (const p of pages) {
    const pt = norm(p.title);
    if (!(pt === a || pt.startsWith(a + ' '))) continue;
    if (!MUSICIAN.test(p.description ?? '') && !MUSICIAN.test((p.extract ?? '').slice(0, 300))) continue;
    return p;
  }
  return null;
}

export async function wikipediaInfo(title: string, artist: string, f: Fetch = fetch): Promise<Pick<SongInfo, 'song' | 'artist'>> {
  const [songPages, artistPages] = await Promise.all([
    title ? wikiSearch(`"${title}" ${artist} song`, f).catch(() => []) : Promise.resolve([]),
    artist ? wikiSearch(`${artist} musician`, f).catch(() => []) : Promise.resolve([]),
  ]);
  const s = pickSongPage(songPages, title, artist);
  const a = pickArtistPage(artistPages, artist) ?? pickArtistPage(songPages, artist);
  return {
    song: s?.extract ? { title: s.title, text: clip(s.extract), url: pageUrl(s.title) } : undefined,
    artist: a?.extract ? { title: a.title, text: clip(a.extract), url: pageUrl(a.title) } : undefined,
  };
}

/* ───────────── Claude (web search) ───────────── */

const SYSTEM = `You write the "About this song" note in a music player.
Search the web, then write 2 or 3 plain sentences about the recording that is playing: who made it, when and where it came out (single, album, mixtape, tape), its style or sound, and anything notable about it. If the song itself is obscure, describe the artist briefly instead and say so.
Only state facts you found in your search results. Never guess dates, chart positions or collaborators.
No headings, lists, quotes or markdown. Do not mention searching, sources or yourself.
If you find nothing reliable about this song or artist, reply with exactly: NONE`;

export async function aiInfo(
  q: { title: string; artist: string; youtubeTitle?: string; channel?: string },
  apiKey: string,
): Promise<SongInfo['ai'] | null> {
  // Loaded only when needed, so the app stays small for everyone else.
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  // The key is the user's own and stays in this browser; requests go straight to Anthropic.
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 1 });
  const lines = [`Song: ${q.title}`, `Artist: ${q.artist}`];
  if (q.youtubeTitle && q.youtubeTitle !== q.title) lines.push(`YouTube title: ${q.youtubeTitle}`);
  if (q.channel) lines.push(`YouTube channel: ${q.channel}`);
  type Params = Parameters<typeof client.beta.messages.create>[0];
  const messages: Params['messages'] = [{ role: 'user', content: lines.join('\n') }];

  let text = '';
  const sources = new Map<string, InfoSource>();
  // Server-side web search can pause a long turn; continue it a couple of times.
  for (let turn = 0; turn < 3; turn++) {
    const res = await client.beta.messages.create({
      model: 'claude-opus-5-5',
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low' },
      system: SYSTEM,
      tools: [{ type: 'web_search_20260318', name: 'web_search', max_uses: 3 }],
      messages,
    });
    if (res.stop_reason === 'refusal') return null;
    for (const b of res.content) {
      if (b.type !== 'text') continue;
      text += b.text;
      for (const c of b.citations ?? []) {
        if (c.type === 'web_search_result_location' && c.url && !sources.has(c.url)) sources.set(c.url, { title: c.title || new URL(c.url).hostname, url: c.url });
      }
    }
    if (res.stop_reason !== 'pause_turn') break;
    messages.push({ role: 'assistant', content: res.content as any });
  }
  text = text.replace(/\s+/g, ' ').trim();
  if (!text || /^NONE\.?$/i.test(text)) return null;
  return { text, sources: [...sources.values()].slice(0, 4) };
}

/* ───────────── together ───────────── */

export interface InfoQuery {
  id: string;
  title: string;
  artist: string;
  youtubeTitle?: string;
  channel?: string;
}

const inflight = new Map<string, Promise<SongInfo>>();

/** Wikipedia first; Claude if there is no song article and a key is saved. Cached per song. */
export function songInfo(q: InfoQuery, anthropicKey: string, f: Fetch = fetch): Promise<SongInfo> {
  const cached = cachedSongInfo(q.id);
  // a key saved since the last look can still fill a gap
  if (cached && (cached.song || cached.ai || !anthropicKey)) return Promise.resolve(cached);
  const running = inflight.get(q.id);
  if (running) return running;
  const p = (async (): Promise<SongInfo> => {
    let wiki: Pick<SongInfo, 'song' | 'artist'> = {};
    let note: string | undefined;
    let transient = false;
    try {
      wiki = await wikipediaInfo(q.title, q.artist, f);
    } catch {
      note = 'Wikipedia couldn’t be reached.';
      transient = true;
    }
    let ai: SongInfo['ai'] | null = null;
    if (!wiki.song && anthropicKey) {
      try {
        ai = await aiInfo(q, anthropicKey);
        if (!ai && !wiki.artist) note = 'Nothing reliable was found about this one.';
      } catch (e) {
        note = aiErrorText(e);
        transient = true;
      }
    } else if (!wiki.song && !wiki.artist) {
      note = 'Wikipedia has nothing on this song yet. Add an Anthropic API key in Settings to have Claude look it up on the web.';
    }
    const info: SongInfo = { ...wiki, ...(ai ? { ai } : {}), ...(note ? { note } : {}), fetchedAt: Date.now() };
    // don't remember failures caused by the network or a bad key
    if (!transient) writeCache(q.id, info);
    return info;
  })().finally(() => inflight.delete(q.id));
  inflight.set(q.id, p);
  return p;
}

function aiErrorText(e: unknown): string {
  const status = (e as { status?: number })?.status;
  if (status === 401) return 'Anthropic rejected the API key. Check it in Settings.';
  if (status === 402 || status === 403) return 'Your Anthropic account has no credit left for this key.';
  if (status === 429) return 'Anthropic asked to slow down (rate limit, or quota). Try again later.';
  return 'Claude couldn’t be reached.';
}
