/**
 * Real Discover: songs come from public/discover/catalog.json (ListenBrainz +
 * AcousticBrainz), and a Discover song is found on YouTube on first play.
 * YouTube is mocked.   node scripts/e2e-discover.mjs   (dev server on :5173)
 */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const BASE = process.env.BASE_URL ?? 'http://localhost:5173/';
const file = JSON.parse(readFileSync(new URL('../public/discover/catalog.json', import.meta.url), 'utf8'));
const results = [];
const check = (name, ok, detail = '') => {
  results.push(!!ok);
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
};
const song = file.songs.find((s) => s.title === 'Karma Police') ?? file.songs[0];
const fakeYT = readFileSync(new URL('./fake-yt.js', import.meta.url), 'utf8');

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
let searches = 0;
await ctx.route('https://www.youtube.com/iframe_api', (r) => r.fulfill({ contentType: 'text/javascript', body: fakeYT }));
await ctx.route('https://www.googleapis.com/youtube/v3/**', (r) => {
  const u = new URL(r.request().url());
  if (u.pathname.endsWith('/search')) {
    searches++;
    return r.fulfill({
      json: {
        items: [
          { id: { videoId: 'karaokeVid1' }, snippet: { title: `${song.title} (Karaoke Version)`, channelTitle: 'Sing King' } },
          { id: { videoId: 'realVideo01' }, snippet: { title: `${song.artist} - ${song.title}`, channelTitle: song.artist } },
        ],
      },
    });
  }
  const ids = (u.searchParams.get('id') ?? '').split(',');
  return r.fulfill({ json: { items: ids.map((id) => ({ id, snippet: { title: song.title, channelTitle: song.artist }, contentDetails: { duration: 'PT4M' }, status: { madeForKids: false } })) } });
});
// music profiles: MusicBrainz, Wikidata and Deezer answer (canned); ListenBrainz shows a browser check
const mbArtist = JSON.parse(readFileSync(new URL('../src/services/__fixtures__/mb-artist-radiohead.json', import.meta.url), 'utf8'));
let lbAsked = 0;
await ctx.route('https://musicbrainz.org/**', (r) => {
  const u = new URL(r.request().url());
  if (u.pathname === '/ws/2/artist') return r.fulfill({ json: { artists: [{ id: mbArtist.id, name: song.artist, score: 100 }] } });
  if (u.pathname.startsWith('/ws/2/artist/')) return r.fulfill({ json: { ...mbArtist, name: song.artist } });
  if (u.pathname.startsWith('/ws/2/recording/'))
    return r.fulfill({ json: { id: song.id, 'first-release-date': '1997-08-25', genres: [{ name: 'alternative rock', count: 4 }], releases: [{ title: 'OK Computer', date: '1997-05-21', status: 'Official' }] } });
  return r.fulfill({ json: { recordings: [], artists: [] } });
});
await ctx.route('https://api.listenbrainz.org/**', (r) => (lbAsked++, r.fulfill({ contentType: 'text/html', body: '<!DOCTYPE html><title>Verifying your browser</title>' })));
await ctx.route('https://www.wikidata.org/**', (r) => {
  const u = new URL(r.request().url());
  if (u.searchParams.get('props') === 'claims') return r.fulfill({ json: { entities: { Q44190: { claims: { P136: [{ mainsnak: { datavalue: { value: { id: 'Q1' } } } }] } } } } });
  return r.fulfill({ json: { entities: { Q1: { labels: { en: { value: 'art rock' } } } } } });
});
await ctx.route('https://api.deezer.com/**', (r) => {
  const u = new URL(r.request().url());
  const cb = u.searchParams.get('callback');
  const data = u.pathname === '/search/artist' ? { data: [{ id: 399, name: song.artist }] } : u.pathname.endsWith('/related') ? { data: [{ name: 'Muse' }, { name: 'Blur' }, { name: 'Pixies' }] } : { data: [] };
  r.fulfill({ contentType: 'text/javascript', body: `${cb}(${JSON.stringify(data)})` });
});
await ctx.addInitScript(() => localStorage.setItem('sonic-landscape:settings:v1', JSON.stringify({ youtubeApiKey: 'test-key-not-real' })));
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(BASE);
await page.waitForFunction(() => window.__sonic && !document.querySelector('.boot-screen'));
await page.getByRole('button', { name: /^Discover/ }).click();
await page.waitForTimeout(1500);
const count = await page.locator('.world-switch button', { hasText: 'Discover' }).locator('.count').textContent();
check('Discover holds the real songs', Number(count) === file.songs.length, `${count} songs`);
const id = 'lb:' + song.id;
const t = await page.evaluate((id) => window.__sonic.track(id), id);
check('a Discover song is real and coloured from measurements', t?.source === 'acousticbrainz' && t.chroma > 0.01, JSON.stringify(t));
check('Discover songs sit on the sound map (by how they sound)', Math.hypot(t.x - song.xy[0], t.y - song.xy[1]) < 1.5, `at ${t.x?.toFixed(2)},${t.y?.toFixed(2)} vs ${song.xy}`);
check('the song’s region is a sound-map region', file.regions.some((r) => r.name === t.hoodName), t.hoodName);
const labels = await page.locator('.hood-layer > *').allTextContents();
check('region labels on the map name sound regions', labels.length > 0 && labels.every((l) => file.regions.some((r) => r.name === l) || l === 'Still finding their place'), labels.join(' | '));
check('no demo songs remain', (await page.evaluate(() => window.__sonic.track('glasshouse-summer'))) == null);
check('first launch: My Library starts empty, not with demo songs', (await page.evaluate(() => window.__sonic.libraryCount())) === 0);
await page.screenshot({ path: 'docs/screenshots/56-real-discover.png' });

// search finds it
await page.getByRole('button', { name: 'Search', exact: true }).click();
await page.getByLabel(/Search Discover/).fill(song.title);
await page.waitForTimeout(600);
check('search finds the real song', (await page.locator('.sheet', { hasText: song.artist }).count()) > 0);
await page.locator('.track-row', { hasText: song.title }).first().locator('.tr-main').click();
await page.waitForTimeout(800);
const afterTap = await page.evaluate(() => ({ lib: window.__sonic.libraryCount(), playing: window.__sonic.player().trackId }));
check('Play means play: tapping a search result plays it and does not add it to My Library', afterTap.lib === 0 && afterTap.playing === 'lb:' + song.id, JSON.stringify(afterTap));
await page.keyboard.press('Escape');

// play: found on YouTube once, then plays
await page.evaluate((id) => window.__sonic.play(id), id);
await page.waitForFunction(() => window.__yt && window.__yt.state === 1, null, { timeout: 10000 }).catch(() => {});
const yt = await page.evaluate(() => window.__yt);
check('first play searches YouTube once and plays the real recording (not karaoke)', searches === 1 && yt?.calls.some((c) => c[0] === 'load' && c[1] === 'realVideo01'), JSON.stringify(yt?.calls) + ` searches=${searches}`);
await page.screenshot({ path: 'docs/screenshots/57-discover-playing.png' });

// Now Playing: more sound-alikes, and play them all
await page.getByRole('button', { name: /^Open Now Playing/ }).click();
await page.waitForSelector('.np-sim-head', { timeout: 5000 }).catch(() => {});
const simCount = await page.locator('.np-sim-head + .np-list > li').count();
check('Now Playing lists 12 songs that sound similar', simCount >= 12, `${simCount}`);
const upNextText = await page.locator('.np-related .section', { hasText: 'Up next' }).first().textContent();
check('Up Next keeps to the artist first and says why', upNextText.includes(`More by ${song.artist}`) && /Similar to|Sounds like/.test(upNextText), upNextText.slice(0, 200));
// the song's profile arrives in the background (MusicBrainz is asked about once a second)
await page.waitForSelector('.np-profile .tag-chip', { timeout: 15000 }).catch(() => {});
const prof = await page.locator('.np-profile').textContent().catch(() => '');
check('Now Playing shows the song’s profile: album, year, origin, genres agreed by sources, similar artists', /OK Computer \(1997\)/.test(prof) && /United Kingdom/.test(prof) && /art rock/i.test(prof) && /Muse/.test(prof), prof);
check('a source behind a browser check is skipped quietly (nothing about it in the interface)', lbAsked >= 1 && !/ListenBrainz|not answering/i.test(prof), `asked ${lbAsked}`);
await page.waitForTimeout(300);
const upNow = await page.evaluate(() => window.__sonic.player());
const simArtists = await page.evaluate((p) => p.queue.slice(p.index + 1).filter((id) => /^Similar to/.test(p.reasons?.[id] ?? '')).map((id) => window.__sonic.track(id)?.artist), upNow);
check('Up Next then plays the similar artists the sources named first', ['Muse', 'Blur', 'Pixies'].includes(simArtists[0]), simArtists.slice(0, 5).join(', '));
// "not this"
const firstNext = upNow.queue[upNow.index + 1];
await page.locator('.np-related .section', { hasText: 'Up next' }).first().locator('.np-not').first().click();
await page.waitForTimeout(200);
const afterNot = await page.evaluate(() => ({ p: window.__sonic.player(), avoid: JSON.parse(localStorage.getItem('sonic-landscape:upnext-avoid:v1') || '{}') }));
check('“Not this” takes a song out of Up Next and remembers it', !afterNot.p.queue.slice(afterNot.p.index + 1).includes(firstNext) && afterNot.avoid.tracks?.includes(firstNext), firstNext);
await page.screenshot({ path: 'docs/screenshots/60-song-profile.png' });
const qLen0 = (await page.evaluate(() => window.__sonic.player())).queue.length;
for (let i = 0; i < qLen0; i++) await page.locator('.np-controls').getByRole('button', { name: 'Next', exact: true }).click();
await page.waitForTimeout(300);
const cont = await page.evaluate(() => window.__sonic.player());
const hist = await page.evaluate(() => JSON.parse(localStorage.getItem('sonic-landscape:history:v1') || '[]').length);
check('Up Next never just stops: at the end it continues with more, and plays are kept as history (not saved)', cont.queue.length > qLen0 && cont.index >= qLen0 && hist >= 2 && (await page.evaluate(() => window.__sonic.libraryCount())) === 0, `queue ${qLen0}→${cont.queue.length}, at ${cont.index}, history ${hist}`);
await page.getByRole('button', { name: /Play similar/ }).click();
await page.waitForTimeout(400);
const pl = await page.evaluate(() => window.__sonic.player());
check('“Play similar” queues the song and its sound-alikes', pl.queue.length === 13, `queue=${pl.queue.length}`);
await page.screenshot({ path: 'docs/screenshots/58-sounds-similar.png' });
await page.keyboard.press('Escape');

// second play: remembered, no new search
const searchesBefore = searches;
await page.reload();
await page.waitForFunction(() => window.__sonic && !document.querySelector('.boot-screen'));
await page.evaluate((id) => window.__sonic.play(id), id);
await page.waitForFunction(() => window.__yt && window.__yt.state === 1, null, { timeout: 10000 }).catch(() => {});
check('the match is remembered (no second search), and a song not found is not searched again', searches === searchesBefore, `searches ${searchesBefore}→${searches}`);
check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
