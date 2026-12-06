/**
 * Builds the real Discover catalog: public/discover/catalog.json
 *
 *   1. ListenBrainz (CC0 data) → the most-listened artists and their most-listened recordings.
 *   2. AcousticBrainz → measured features for those that were analysed
 *      (the AcousticBrainz project stopped collecting in 2022, so newer songs
 *      are skipped rather than guessed).
 *   3. The same mapping as songs you add (analysisFromAcousticBrainz).
 *
 * At most PER_ARTIST songs per artist keep one artist from filling the map.
 * No audio is involved. Run:  npm run build:discover   (takes ~25 min, rate limited)
 * Env: DISCOVER_ARTISTS (popular artists to scan, default 700), DISCOVER_MAX (songs to keep, default 3000)
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { analysisFromAcousticBrainz, type ABHigh, type ABLow } from '../src/services/acousticbrainz';
import type { DiscoverFile, DiscoverSong } from '../src/services/discoverCatalog';

const ARTISTS = Number(process.env.DISCOVER_ARTISTS ?? 700);
const PER_ARTIST_SCAN = 14;
const MAX = Number(process.env.DISCOVER_MAX ?? 3000);
const PER_ARTIST = 8;
const UA = 'SonicLandscape-catalog-builder/0.1 (personal, non-commercial)';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function getJson(url: string, tries = 5): Promise<any> {
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(url, { headers: { 'user-agent': UA } });
      if (res.status === 429 || res.status >= 500) throw new Error('HTTP ' + res.status);
      if (!res.ok) return null;
      return await res.json();
    } catch (e) {
      if (i >= tries) throw e;
      await sleep(2000 * 2 ** i);
    }
  }
}

interface LbRec {
  recording_mbid?: string;
  artist_name: string;
  track_name: string;
  release_name?: string;
  listen_count: number;
  caa_id?: number;
  caa_release_mbid?: string;
}

async function main() {
  // 1. popular artists, then each artist's most-listened recordings
  //    (sitewide recording stats stop at 1000; per-artist lists go deeper)
  const artists: { artist_mbid: string; artist_name: string }[] = [];
  for (let offset = 0; offset < ARTISTS; offset += 1000) {
    const j = await getJson(`https://api.listenbrainz.org/1/stats/sitewide/artists?range=all_time&count=${Math.min(1000, ARTISTS - offset)}&offset=${offset}`);
    const page = j?.payload?.artists ?? [];
    artists.push(...page.filter((a: any) => a.artist_mbid));
    if (page.length < 1000) break;
  }
  console.log(`ListenBrainz: ${artists.length} popular artists`);
  const recs: LbRec[] = [];
  for (const [i, a] of artists.entries()) {
    const top = ((await getJson(`https://api.listenbrainz.org/1/popularity/top-recordings-for-artist/${a.artist_mbid}`)) ?? []) as any[];
    for (const r of top.slice(0, PER_ARTIST_SCAN))
      if (r.recording_mbid)
        recs.push({
          recording_mbid: r.recording_mbid,
          artist_name: r.artist_name ?? a.artist_name,
          track_name: r.recording_name,
          release_name: r.release_name,
          listen_count: r.total_listen_count ?? 0,
          caa_id: r.caa_id,
          caa_release_mbid: r.caa_release_mbid,
        });
    if (i % 50 === 49) console.log(`ListenBrainz: ${i + 1}/${artists.length} artists · ${recs.length} recordings`);
    await sleep(400); // 30 requests per 10 s allowed
  }
  // most-listened first, so the per-artist cap keeps each artist's best-known songs
  recs.sort((x, y) => y.listen_count - x.listen_count);
  // dedupe by mbid and by artist+title (same song on several releases)
  const seen = new Set<string>();
  const perArtist = new Map<string, number>();
  const candidates = recs.filter((r) => {
    const k = `${r.artist_name.toLowerCase()}|${r.track_name.toLowerCase().replace(/\s*[([].*$/, '')}`;
    if (seen.has(r.recording_mbid!) || seen.has(k)) return false;
    seen.add(r.recording_mbid!);
    seen.add(k);
    return true;
  });
  // 2. which have AcousticBrainz analyses, then their features
  const songs: DiscoverSong[] = [];
  for (let i = 0; i < candidates.length && songs.length < MAX; i += 25) {
    const batch = candidates.slice(i, i + 25).filter((r) => (perArtist.get(r.artist_name) ?? 0) < PER_ARTIST);
    if (!batch.length) continue;
    // cheap check first (a tiny field), then full documents only for songs we keep
    const probe = await getJson(`https://acousticbrainz.org/api/v1/low-level?recording_ids=${batch.map((r) => r.recording_mbid).join(';')}&features=rhythm.bpm`);
    await sleep(1100);
    const counts = new Map(perArtist);
    const chosen = batch.filter((r) => {
      if (!probe?.[r.recording_mbid!]) return false;
      const n = counts.get(r.artist_name) ?? 0;
      if (n >= PER_ARTIST) return false;
      counts.set(r.artist_name, n + 1);
      return true;
    });
    if (!chosen.length) continue;
    const ids = chosen.map((r) => r.recording_mbid!).join(';');
    const low = await getJson(`https://acousticbrainz.org/api/v1/low-level?recording_ids=${ids}`);
    await sleep(1100);
    const ok = (l: any) => l?.lowlevel?.spectral_centroid && l?.rhythm?.bpm && l?.tonal?.key_key;
    const hits = chosen.filter((r) => Object.values(low?.[r.recording_mbid!] ?? {}).some(ok));
    if (!hits.length) continue;
    const high = await getJson(`https://acousticbrainz.org/api/v1/high-level?recording_ids=${hits.map((r) => r.recording_mbid).join(';')}`);
    await sleep(1100);
    for (const r of hits) {
      const n = perArtist.get(r.artist_name) ?? 0;
      if (n >= PER_ARTIST || songs.length >= MAX) continue;
      const lows = (Object.values(low[r.recording_mbid!]) as ABLow[]).filter(ok).slice(0, 5);
      const highs = high?.[r.recording_mbid!] ? (Object.values(high[r.recording_mbid!]) as ABHigh[]) : [];
      const a = analysisFromAcousticBrainz('lb:' + r.recording_mbid, lows, highs);
      const len = lows[0]?.metadata?.audio_properties?.length;
      perArtist.set(r.artist_name, n + 1);
      songs.push({
        id: r.recording_mbid!,
        title: r.track_name,
        artist: r.artist_name,
        release: r.release_name ?? '',
        listens: r.listen_count,
        durationSec: len ? Math.round(len) : 0,
        caa: r.caa_id && r.caa_release_mbid ? [r.caa_release_mbid, r.caa_id] : undefined,
        f: compact(a),
      });
    }
    console.log(`scanned ${Math.min(i + 25, candidates.length)}/${candidates.length} · kept ${songs.length}`);
  }

  const out: DiscoverFile = {
    version: 1,
    builtAt: new Date().toISOString(),
    sources: {
      popularity: 'ListenBrainz sitewide all-time recording stats (CC0)',
      features: 'AcousticBrainz low/high-level data (CC0), mapped by analysisFromAcousticBrainz',
    },
    songs,
  };
  mkdirSync('public/discover', { recursive: true });
  writeFileSync('public/discover/catalog.json', JSON.stringify(out));
  console.log(`wrote ${songs.length} songs`);
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;
function compact(a: ReturnType<typeof analysisFromAcousticBrainz>): DiscoverSong['f'] {
  return [
    a.key,
    a.mode === 'minor' ? 1 : 0,
    a.bpm,
    r3(a.energy),
    r3(a.valence),
    r3(a.danceability),
    r3(a.acousticness),
    r3(a.instrumentalness),
    r3(a.brightness),
    r3(a.timbre.roughness),
    Math.round(a.spectralCentroidHz ?? 0),
  ];
}

void main();
