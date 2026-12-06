/**
 * App ↔ Sonic Listener, end to end on one machine: the listener (running with
 * --test-signal) and the dev server must already be up.
 *   LISTENER_CONFIG=<path to the listener's config.json> node scripts/e2e-listener.mjs
 */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { readFileSync } from 'node:fs';

const BASE = process.env.BASE_URL ?? 'http://localhost:5173/';
const cfg = JSON.parse(readFileSync(process.env.LISTENER_CONFIG, 'utf8'));
const PORT = Number(process.env.LISTENER_PORT ?? 47800);
const results = [];
const check = (name, ok, detail = '') => {
  results.push(!!ok);
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
};

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
await ctx.addInitScript(() => localStorage.setItem('sonic-landscape:demo', '1'));
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(`${BASE}#listener=${PORT}.${cfg.token}`);
await page.waitForFunction(() => window.__sonic && !document.querySelector('.boot-screen'), null, { timeout: 15000 });
check('pairing removed from the address bar', !page.url().includes('listener='), page.url());
await page.waitForFunction(() => /analysing|listening/.test(document.querySelector('.listener-chip')?.textContent ?? ''), null, { timeout: 15000 });
check('chip shows the listener hearing music', true, await page.locator('.listener-chip').textContent());
await page.waitForTimeout(800);
const meter = await page.evaluate(() => [...document.querySelectorAll('.lc-meter i')].map((e) => e.style.transform));
check('chip meter moves with the PC audio', meter.length === 3 && meter.some((t) => t && t !== 'scaleY(0.15)'), meter.join(' '));
await page.screenshot({ path: 'docs/screenshots/51-listener-chip.png' });

// nothing playing here: the whole view follows the PC's audio
await page.waitForFunction(() => window.__sonic.measured(), null, { timeout: 8000 }).catch(() => {});
check('live atmosphere without a song playing here', await page.evaluate(() => window.__sonic.measured()));
await page.waitForTimeout(2500);
const g = await page.evaluate(() => window.__sonic.modulation());
check('live atmosphere actually modulates', g.bass + g.ripple + g.pulse > 0.05, JSON.stringify(g));

// play a demo song: the whole view keeps following the measured audio
await page.evaluate(() => window.__sonic.play('glasshouse-summer'));
await page.waitForTimeout(1500);
check('expression follows measured audio while a song plays', await page.evaluate(() => window.__sonic.measured()));
const m = await page.evaluate(() => window.__sonic.modulation());
check('modulation stays bounded', Math.abs(m.lightness) <= 0.05 && m.chroma >= 0.9 && m.chroma <= 1.12, JSON.stringify(m));

await page.locator('.listener-chip').click();
await page.waitForSelector('text=Sonic Listener (Windows)');
const sec = await page.locator('.section', { hasText: 'Sonic Listener (Windows)' }).textContent();
check('settings show CPU and version', /CPU .*%.*v0\./.test(sec), sec.slice(0, 160));
await page.locator('.section', { hasText: 'Sonic Listener (Windows)' }).screenshot({ path: 'docs/screenshots/52-listener-settings.png' });

// wrong token is refused
const bad = await page.evaluate(
  (port) =>
    new Promise((res) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/live?token=wrongwrongwrongwrong`);
      ws.onopen = () => res('open');
      ws.onerror = () => res('refused');
    }),
  PORT,
);
check('wrong token refused', bad === 'refused');

await page.getByRole('button', { name: 'Disconnect' }).click();
check('disconnect hides the chip', (await page.locator('.listener-chip').count()) === 0);
check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
