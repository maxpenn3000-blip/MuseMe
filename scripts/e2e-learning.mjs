/**
 * Sonic Listener measures a grey (unanalysed) YouTube song playing in the app,
 * and the song gets its colour and place. Uses the real listener with
 * --test-signal (started by this script AFTER the song starts playing here,
 * as a real song would start) and a fake YouTube player.
 *   node scripts/e2e-learning.mjs     (dev server on :5173; agent built)
 */
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
const { chromium } = createRequire(import.meta.url)('playwright');

const BASE = process.env.BASE_URL ?? 'http://localhost:5173/';
const CFG = `${homedir()}/.config/Sonic Listener/config.json`;
const results = [];
const check = (name, ok, detail = '') => {
  results.push(!!ok);
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
};
const VID = 'zzzzzzzzzz1';
const fakeYT = `
  window.__yt = { calls: [], state: -1, time: 0 };
  window.YT = { Player: function (el, opts) {
    const f = document.createElement('iframe'); f.className = 'fake-yt'; f.src = 'about:blank';
    f.style.cssText = 'width:100%;height:100%;border:0;background:#200'; el.replaceWith(f);
    const y = window.__yt; let iv = null;
    const set = (s) => { y.state = s; opts.events.onStateChange({ data: s }); clearInterval(iv); if (s === 1) iv = setInterval(() => (y.time += 0.25), 250); };
    Object.assign(this, {
      loadVideoById: (o) => { y.calls.push(['load', o.videoId]); y.time = o.startSeconds || 0; setTimeout(() => set(1), 30); },
      cueVideoById: (o) => { y.calls.push(['cue', o.videoId]); set(5); },
      playVideo: () => set(1), pauseVideo: () => { if (y.state === 1) set(2); }, seekTo: (t) => { y.time = t; },
      getPlayerState: () => y.state, getCurrentTime: () => y.time, getDuration: () => 285,
    });
    setTimeout(() => opts.events.onReady(), 10);
  } };
  setTimeout(() => window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady(), 0);`;

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
await ctx.route('https://www.youtube.com/iframe_api', (r) => r.fulfill({ contentType: 'text/javascript', body: fakeYT }));
await ctx.route('https://www.youtube.com/oembed**', (r) => r.fulfill({ json: { title: 'Nobody Yet - Brand New Song (Official Audio)', author_name: 'Nobody Yet' } }));
await ctx.route('https://www.googleapis.com/youtube/v3/**', (r) =>
  r.fulfill({ json: { items: [{ id: VID, snippet: { title: 'Nobody Yet - Brand New Song', channelTitle: 'Nobody Yet' }, contentDetails: { duration: 'PT4M45S' }, status: { madeForKids: false } }] } }),
);
await ctx.route('https://musicbrainz.org/**', (r) => r.fulfill({ json: { recordings: [] } }));
await ctx.route('https://acousticbrainz.org/**', (r) => r.fulfill({ json: {} }));
// this test checks the measurement explanations, which are technical details (Settings › Technical details › Show)
await ctx.addInitScript(() => {
  const k = 'sonic-landscape:settings:v1';
  if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify({ showDetails: true }));
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

// listener pairing (config exists from an earlier run of the listener)
if (!existsSync(CFG)) throw new Error('run the listener once first to create ' + CFG);
const token = JSON.parse(readFileSync(CFG, 'utf8')).token;
await page.goto(`${BASE}#listener=47800.${token}`);
await page.waitForFunction(() => window.__sonic && !document.querySelector('.boot-screen'));

// add a song nobody has analysed
await page.getByRole('button', { name: 'Search', exact: true }).click();
await page.getByLabel('Search My Library').fill(`https://www.youtube.com/watch?v=${VID}`);
await page.waitForFunction((id) => window.__sonic.track('yt:' + id)?.source === 'none', VID, { timeout: 15000 });
const before = await page.evaluate((id) => window.__sonic.track('yt:' + id), VID);
const posBefore = await page.evaluate((id) => window.__sonic.screenOf('yt:' + id) && window.__sonic.coords?.('yt:' + id), VID);
check('new song starts grey and unanalysed', before.source === 'none' && before.hood === 'unanalysed', JSON.stringify(before));
await page.keyboard.press('Escape');

// key, then play it here
await page.getByRole('button', { name: 'Context and settings' }).click();
await page.getByLabel('YouTube Data API key').fill('test-key-not-real');
await page.locator('.key-row').filter({ has: page.getByLabel('YouTube Data API key') }).getByRole('button', { name: 'Save' }).click();
await page.getByRole('button', { name: 'Close settings' }).click();
await page.evaluate((id) => window.__sonic.play('yt:' + id), VID);
await page.waitForFunction(() => window.__yt && window.__yt.state === 1, null, { timeout: 8000 });

// now the "song" reaches the PC's speakers: start the listener
const agent = spawn('xvfb-run', ['-a', 'npx', 'electron', '.', '--no-sandbox', '--test-signal'], { cwd: new URL('../agent/', import.meta.url).pathname, stdio: 'ignore', detached: true });
try {
  await page.waitForFunction(() => /analysing|listening/.test(document.querySelector('.listener-chip')?.textContent ?? ''), null, { timeout: 40000 });
  check('listener connected and hears the song', true);
  // ≥ 40 s of music, then the next status update carries it
  await page.waitForFunction((id) => window.__sonic.track('yt:' + id)?.source === 'measured', VID, { timeout: 120000 }).catch(() => {});
  const after = await page.evaluate((id) => window.__sonic.track('yt:' + id), VID);
  check('song is measured on the PC and gets a real colour', after.source === 'measured' && after.chroma > 0.01, JSON.stringify(after));
  check('song leaves “Not yet analysed” for a real place', after.hood !== 'unanalysed', after.hood);
  const toast = await page.locator('.toast').textContent().catch(() => '');
  check('you are told what was measured', /Measured .*112 BPM · A minor/.test(toast ?? ''), toast);
  await page.locator('.toast').getByRole('button', { name: 'Show' }).click().catch(() => {});
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'docs/screenshots/54-measured-song-placed.png' });
  await page.evaluate((id) => window.__sonic.inspect('yt:' + id), VID);
  await page.waitForTimeout(800);
  const prov = await page.locator('.inspect-sheet').textContent();
  check('details explain the measurement', /Measured on your PC by Sonic Listener/.test(prov) && /112 BPM/.test(prov), prov.slice(0, 120));
  await page.locator('.inspect-sheet').screenshot({ path: 'docs/screenshots/55-measured-details.png' });
  // survives a reload
  await page.reload();
  await page.waitForFunction(() => window.__sonic && !document.querySelector('.boot-screen'));
  const kept = await page.evaluate((id) => window.__sonic.track('yt:' + id), VID);
  check('measurement is saved on this device', kept.source === 'measured', kept.source);
} finally {
  try { process.kill(-agent.pid); } catch {}
}
check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
