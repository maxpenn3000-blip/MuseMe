import { describe, expect, it } from 'vitest';
import fixture from './__fixtures__/acousticbrainz.json';
import { buildSimulatedCatalog } from '../data/buildCatalog';
import { extractFeatures } from '../engine/features';
import { trackColor } from '../engine/colorModel';
import { CatalogIndex } from '../engine/world';
import { UNANALYSED_HARBOUR } from '../engine/neighborhoods';
import { AB_CONFIDENCE, analyseSong, analysisFromAcousticBrainz, unanalysed, type ABHigh, type ABLow } from './acousticbrainz';
import { isoDuration, oEmbed, parseMusicTitle, parseYouTubeLinks, playlistVideoIds, videosDetails, YouTubeError } from './youtube';
import { loadUserTracks, mergeUserTracks, saveUserTracks, staleRecords, trackIdForVideo, type UserTrackRecord } from './userTracks';
import type { YouTubeVideo } from './youtube';

const songs = (fixture as any).songs as Record<string, { id: string; low: ABLow; high: ABHigh }>;
const ab = (name: string) => analysisFromAcousticBrainz('t:' + name, [songs[name].low], [songs[name].high]);

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

class MemKV {
  m = new Map<string, string>();
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

const video = (id: string, over: Partial<YouTubeVideo> = {}): YouTubeVideo => ({
  videoId: id,
  rawTitle: 'Artist - Song',
  channel: 'Artist',
  thumbnail: '',
  durationSec: 200,
  madeForKids: false,
  fetchedAt: Date.now(),
  ...over,
});

describe('YouTube link parsing', () => {
  it('recognises the common link shapes', () => {
    const r = parseYouTubeLinks(`
      https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42
      https://youtu.be/9bZkp7q19f0?si=abc
      https://music.youtube.com/watch?v=kJQP7kiw5Fk&feature=share
      https://www.youtube.com/shorts/aaaaaaaaaaa
      https://m.youtube.com/watch?v=bbbbbbbbbbb
      youtube.com/embed/ccccccccccc
      ddddddddddd
    `);
    expect(r.videoIds).toEqual(['dQw4w9WgXcQ', '9bZkp7q19f0', 'kJQP7kiw5Fk', 'aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd']);
    expect(r.unrecognised).toEqual([]);
  });
  it('reads playlists, skips personal mixes, dedupes and reports junk', () => {
    const r = parseYouTubeLinks(
      'https://www.youtube.com/playlist?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG, https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ https://youtu.be/dQw4w9WgXcQ https://example.com/x hello',
    );
    expect(r.playlistIds).toEqual(['PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG']);
    expect(r.videoIds).toEqual(['dQw4w9WgXcQ']);
    expect(r.unrecognised).toEqual(['https://example.com/x', 'hello']);
  });
});

describe('music title parsing', () => {
  it.each([
    ['Queen – Bohemian Rhapsody (Official Video Remastered)', 'Queen Official', 'Queen', 'Bohemian Rhapsody'],
    ['Mark Ronson - Uptown Funk (Official Video) ft. Bruno Mars', 'Mark Ronson', 'Mark Ronson', 'Uptown Funk'],
    ['Someone Like You', 'Adele - Topic', 'Adele', 'Someone Like You'],
    ['Teardrop', 'MassiveAttackVEVO', 'MassiveAttack', 'Teardrop'],
    ['Avicii - Levels | Official Audio', 'AviciiOfficialVEVO', 'Avicii', 'Levels'],
    ['Beauty in the Dark (Groove with You) - Mos Def', 'Mos Def - Topic', 'Mos Def', 'Beauty in the Dark (Groove with You)'],
    ['Hurt - Johnny Cash', 'JohnnyCashVEVO', 'Johnny Cash', 'Hurt'],
  ])('%s', (raw, channel, artist, title) => {
    const p = parseMusicTitle(raw, channel);
    expect(p.artist).toBe(artist);
    expect(p.title).toBe(title);
  });
  it('pulls out featured artists', () => {
    expect(parseMusicTitle('Mark Ronson - Uptown Funk (Official Video) ft. Bruno Mars', '').featuring).toEqual(['Bruno Mars']);
  });
});

describe('YouTube Data API client (mocked)', () => {
  it('parses durations', () => {
    expect(isoDuration('PT4M33S')).toBe(273);
    expect(isoDuration('PT1H2M')).toBe(3720);
    expect(isoDuration('nonsense')).toBeNull();
  });
  it('reads Made-for-Kids status and duration, batching 50 ids per call', async () => {
    const calls: string[] = [];
    const f = (async (url: string) => {
      calls.push(url);
      const ids = new URL(url).searchParams.get('id')!.split(',');
      return json({
        items: ids.map((id) => ({ id, snippet: { title: 'A - B', channelTitle: 'A' }, contentDetails: { duration: 'PT3M' }, status: { madeForKids: id === 'kidsvideo01' } })),
      });
    }) as typeof fetch;
    const ids = Array.from({ length: 60 }, (_, i) => `vid${String(i).padStart(8, '0')}`);
    ids.push('kidsvideo01');
    const out = await videosDetails(ids, 'KEY', f);
    expect(calls.length).toBe(2);
    expect(out.get('kidsvideo01')!.madeForKids).toBe(true);
    expect(out.get(ids[0])!.durationSec).toBe(180);
  });
  it('maps quota and key errors to clear messages', async () => {
    const quota = (async () => json({ error: { errors: [{ reason: 'quotaExceeded' }] } }, 403)) as typeof fetch;
    await expect(videosDetails(['x'], 'KEY', quota)).rejects.toMatchObject({ kind: 'quota' });
    const bad = (async () => json({ error: { errors: [{ reason: 'keyInvalid' }] } }, 400)) as typeof fetch;
    await expect(videosDetails(['x'], 'KEY', bad)).rejects.toMatchObject({ kind: 'bad-key' });
    await expect(videosDetails(['x'], '', bad)).rejects.toBeInstanceOf(YouTubeError);
  });
  it('pages through playlists', async () => {
    const f = (async (url: string) => {
      const u = new URL(url);
      if (u.pathname.endsWith('/playlists')) return json({ items: [{ snippet: { title: 'Mine' } }] });
      const page = u.searchParams.get('pageToken');
      return page ? json({ items: [{ contentDetails: { videoId: 'bbbbbbbbbbb' } }] }) : json({ items: [{ contentDetails: { videoId: 'aaaaaaaaaaa' } }], nextPageToken: 'p2' });
    }) as typeof fetch;
    expect(await playlistVideoIds('PLabcdefghij', 'KEY', f)).toEqual({ title: 'Mine', ids: ['aaaaaaaaaaa', 'bbbbbbbbbbb'] });
  });
  it('keyless oEmbed: title and channel, and "not found" for removed videos', async () => {
    const ok = (async () => json({ title: 'Adele - Hello', author_name: 'AdeleVEVO' })) as typeof fetch;
    const v = await oEmbed('YQHsXMglC9A', ok);
    expect(v).toMatchObject({ rawTitle: 'Adele - Hello', channel: 'AdeleVEVO', durationSec: null, madeForKids: null });
    const gone = (async () => new Response('Not Found', { status: 404 })) as typeof fetch;
    await expect(oEmbed('YQHsXMglC9A', gone)).rejects.toMatchObject({ kind: 'not-found' });
  });
});

describe('AcousticBrainz → analysis (real CC0 fixtures)', () => {
  it('ranks arousal sensibly across real songs', () => {
    const ar = (n: string) => ab(n).affect!.arousal;
    // high-energy songs above calm ones
    for (const hi of ['Uptown_Funk', 'Master_of_Puppets', 'Levels']) {
      for (const lo of ['Hallelujah', 'Someone_Like_You', 'Teardrop']) expect(ar(hi), `${hi} > ${lo}`).toBeGreaterThan(ar(lo));
    }
  });
  it('marks every estimate with its (low) confidence and method', () => {
    const a = ab('Hurt');
    expect(a.source).toBe('acousticbrainz');
    expect(a.affect).toMatchObject({ valenceConfidence: AB_CONFIDENCE.valence, arousalConfidence: AB_CONFIDENCE.arousal, method: 'acousticbrainz-heuristic-v1' });
    expect(a.chordProgression).toBe('');
    expect(a.spectralCentroidHz).toBeGreaterThan(0);
  });
  it('lower confidence gives less saturated colour than the same affect with full confidence', () => {
    const a = ab('Uptown_Funk');
    const sure = { ...a, affect: { ...a.affect!, valenceConfidence: 1, arousalConfidence: 1 } };
    expect(trackColor(a).lch.C).toBeLessThan(trackColor(sure).lch.C);
    expect(trackColor(a).lch.C).toBeGreaterThan(0.02);
  });
  it('takes the median across versions, robust to one outlier', () => {
    const base = songs.Hallelujah.low;
    const outlier: ABLow = { ...base, rhythm: { ...base.rhythm, onset_rate: 9 }, lowlevel: { ...base.lowlevel, spectral_flux: { mean: 0.5 } } };
    const one = analysisFromAcousticBrainz('h', [base], [songs.Hallelujah.high]);
    const three = analysisFromAcousticBrainz('h', [base, base, outlier], [songs.Hallelujah.high]);
    expect(three.affect!.arousal).toBeCloseTo(one.affect!.arousal, 6);
  });
  it('“no chords known” adds no tension residual', () => {
    expect(extractFeatures(ab('Hurt')).residual.tension).toBe(0);
  });
});

describe('unanalysed songs are honest', () => {
  it('are grey and sit in the “Not yet analysed” harbour', () => {
    const u = unanalysed('yt:aaaaaaaaaaa', 'test');
    expect(trackColor(u).lch.C).toBe(0);
    const base = buildSimulatedCatalog();
    const rec: UserTrackRecord = { id: 'yt:aaaaaaaaaaa', video: video('aaaaaaaaaaa'), artist: 'Nobody', title: 'Unknown', analysis: u, addedAt: 1, status: 'ready' };
    const index = new CatalogIndex(mergeUserTracks(base, [rec]));
    const c = index.coords('yt:aaaaaaaaaaa')!;
    expect(Math.hypot(c.x - UNANALYSED_HARBOUR.anchor.x, c.y - UNANALYSED_HARBOUR.anchor.y)).toBeLessThan(6);
  });
});

describe('analyseSong pipeline (mocked network)', () => {
  it('MusicBrainz → AcousticBrainz → analysis with provenance', async () => {
    const name = 'Someone_Like_You';
    const rid = songs[name].id;
    const f = (async (url: string) => {
      const u = new URL(url);
      if (u.hostname === 'musicbrainz.org') return json({ recordings: [{ id: rid, title: 'Someone Like You', score: 100, 'artist-credit': [{ name: 'Adele' }] }, { id: 'low-score', title: 'x', score: 40 }] });
      if (u.pathname.endsWith('high-level')) return json({ [rid]: { '0': songs[name].high } });
      return json({ [rid]: { '0': songs[name].low } });
    }) as typeof fetch;
    const a = await analyseSong('yt:x', 'Someone Like You', 'Adele', f);
    expect(a.source).toBe('acousticbrainz');
    expect(a.provenance).toMatchObject({ kind: 'acousticbrainz', recordingIds: [rid], matched: { title: 'Someone Like You', artist: 'Adele', score: 100 } });
  });
  it('no AcousticBrainz data → unanalysed with a reason', async () => {
    const f = (async (url: string) => {
      const u = new URL(url);
      if (u.hostname === 'musicbrainz.org') return json({ recordings: [{ id: 'r1', title: 'New Song', score: 100, 'artist-credit': [{ name: 'A' }] }] });
      return json({});
    }) as typeof fetch;
    const a = await analyseSong('yt:y', 'New Song', 'A', f);
    expect(a.source).toBe('none');
    expect(a.provenance).toMatchObject({ kind: 'none' });
    expect((a.provenance as any).reason).toMatch(/2022/);
  });
});

describe('user track persistence', () => {
  it('round-trips, drops corrupt records, finds stale metadata', () => {
    const kv = new MemKV();
    const now = Date.now();
    const recs: UserTrackRecord[] = [
      { id: trackIdForVideo('aaaaaaaaaaa'), video: video('aaaaaaaaaaa'), artist: 'A', title: 'S', analysis: ab('Happy'), addedAt: now, status: 'ready' },
      { id: trackIdForVideo('bbbbbbbbbbb'), video: video('bbbbbbbbbbb', { fetchedAt: now - 31 * 864e5 }), artist: 'B', title: 'T', analysis: unanalysed('yt:bbbbbbbbbbb', 'x'), addedAt: now, status: 'pending' },
    ];
    saveUserTracks(recs, kv);
    const raw = JSON.parse(kv.getItem('sonic-landscape:youtube-tracks:v1')!);
    raw.tracks.push({ id: 'broken' }, raw.tracks[0]);
    kv.setItem('sonic-landscape:youtube-tracks:v1', JSON.stringify(raw));
    const back = loadUserTracks(kv);
    expect(back.map((r) => r.id)).toEqual(['yt:aaaaaaaaaaa', 'yt:bbbbbbbbbbb']);
    expect(back[1].status).toBe('pending');
    expect(staleRecords(back, 30 * 864e5, now).map((r) => r.id)).toEqual(['yt:bbbbbbbbbbb']);
  });
  it('merging keeps existing catalog coordinates and marks tracks as YouTube, not simulated', () => {
    const before = new CatalogIndex(buildSimulatedCatalog());
    const rec: UserTrackRecord = { id: 'yt:aaaaaaaaaaa', video: video('aaaaaaaaaaa'), artist: 'Adele', title: 'Someone Like You', analysis: ab('Someone_Like_You'), addedAt: 1, status: 'ready' };
    const after = new CatalogIndex(mergeUserTracks(buildSimulatedCatalog(), [rec]));
    const t = after.get('yt:aaaaaaaaaaa')!.track;
    expect(t.simulated).toBe(false);
    expect(t.providers[0]).toMatchObject({ provider: 'youtube', externalId: 'aaaaaaaaaaa', simulatedPlayback: false });
    const sample = before.allIds.slice(0, 20);
    for (const id of sample) {
      const a = before.coords(id)!;
      const b = after.coords(id)!;
      expect(Math.hypot(a.x - b.x, a.y - b.y), id).toBeLessThan(1e-9);
    }
  });
});

describe('floating player geometry', async () => {
  const { floatSize, settleTarget, clampCentre } = await import('../ui/floatGeometry');
  it('is never smaller than YouTube’s 200×200 minimum', () => {
    for (const [vw, vh] of [[320, 568], [375, 667], [390, 844], [430, 932], [844, 390], [1280, 800], [250, 400]]) {
      const s = floatSize(vw, vh);
      expect(s.w, `${vw}×${vh}`).toBeGreaterThanOrEqual(200);
      expect(s.h, `${vw}×${vh}`).toBeGreaterThanOrEqual(200);
    }
  });
  it('fits a 16:9 window on a 390-pt iPhone in portrait', () => {
    const s = floatSize(390, 844);
    expect(s.w).toBeLessThanOrEqual(390 - 32);
    expect(Math.abs(s.w / s.h - 16 / 9)).toBeLessThan(0.02);
  });
  it('snaps to the centre when released near it, stays put when far, always on screen', () => {
    const vw = 390, vh = 844;
    const size = floatSize(vw, vh);
    expect(settleTarget({ x: 210, y: 440 }, { x: 0, y: 0 }, vw, vh, size)).toEqual({ x: 195, y: 422 });
    const far = settleTarget({ x: 195, y: 780 }, { x: 0, y: 0 }, vw, vh, size);
    expect(far.y).toBeGreaterThan(422 + 100);
    const flung = settleTarget({ x: 195, y: 422 }, { x: 0, y: 9000 }, vw, vh, size);
    const c = clampCentre(flung, vw, vh, size);
    expect(flung).toEqual(c);
    expect(flung.y + size.h / 2).toBeLessThanOrEqual(vh);
  });
});

describe('resizable floating player', async () => {
  const { floatSize, MIN_FLOAT_W } = await import('../ui/floatGeometry');
  it('follows the size the user chose, within the screen and above 200×200', () => {
    expect(floatSize(1280, 800, 900)).toEqual({ w: 900, h: 506 });
    expect(floatSize(1280, 800, 50).w).toBe(MIN_FLOAT_W);
    expect(floatSize(1280, 800, 50).h).toBeGreaterThanOrEqual(200);
    const big = floatSize(390, 844, 5000);
    expect(big.w).toBeLessThanOrEqual(390 - 32);
    expect(big.h).toBeGreaterThanOrEqual(200);
  });
});
