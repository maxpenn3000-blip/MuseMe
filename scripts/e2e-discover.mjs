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
check('no demo songs remain', (await page.evaluate(() => window.__sonic.track('glasshouse-summer'))) == null);
check('first launch: My Library starts empty, not with demo songs', (await page.evaluate(() => window.__sonic.libraryCount())) === 0);
await page.screenshot({ path: 'docs/screenshots/56-real-discover.png' });

// search finds it
await page.getByRole('button', { name: 'Search', exact: true }).click();
await page.getByLabel(/Search Discover/).fill(song.title);
await page.waitForTimeout(600);
check('search finds the real song', (await page.locator('.sheet', { hasText: song.artist }).count()) > 0);
await page.keyboard.press('Escape');

// play: found on YouTube once, then plays
await page.evaluate((id) => window.__sonic.play(id), id);
await page.waitForFunction(() => window.__yt && window.__yt.state === 1, null, { timeout: 10000 }).catch(() => {});
const yt = await page.evaluate(() => window.__yt);
check('first play searches YouTube once and plays the real recording (not karaoke)', searches === 1 && yt?.calls.some((c) => c[0] === 'load' && c[1] === 'realVideo01'), JSON.stringify(yt?.calls) + ` searches=${searches}`);
await page.screenshot({ path: 'docs/screenshots/57-discover-playing.png' });

// second play: remembered, no new search
await page.reload();
await page.waitForFunction(() => window.__sonic && !document.querySelector('.boot-screen'));
await page.evaluate((id) => window.__sonic.play(id), id);
await page.waitForFunction(() => window.__yt && window.__yt.state === 1, null, { timeout: 10000 }).catch(() => {});
check('the match is remembered (no second search)', searches === 1, `searches=${searches}`);
check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
