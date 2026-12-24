/**
 * Phone layout: the top bar fits on one row at phone widths, the connection map
 * is sized for the screen and works by touch, the discovery overlay switch is in
 * Settings, and tags read as typed.   node scripts/e2e-phone.mjs   (dev server on :5173)
 */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const BASE = process.env.BASE_URL ?? 'http://localhost:5173/';
const file = JSON.parse(readFileSync(new URL('../public/discover/catalog.json', import.meta.url), 'utf8'));
const results = [];
const check = (name, ok, detail = '') => {
  results.push(!!ok);
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
};
const args = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const browser = await chromium.launch({ args });
const ready = (page) => page.waitForFunction(() => window.__sonic && !document.querySelector('.boot-screen'));
const quiet = (ctx) => ctx.route(/musicbrainz|listenbrainz|wikidata|wikipedia|deezer/, (r) => r.fulfill({ status: 503, body: '' }));

// the top bar at common phone widths
const cut = [];
for (const w of [320, 360, 375, 390, 430]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 700 }, hasTouch: true, isMobile: true });
  await quiet(ctx);
  const page = await ctx.newPage();
  await page.goto(BASE);
  await ready(page);
  const over = await page.evaluate(() =>
    [...document.querySelectorAll('.topbar button')]
      .filter((b) => b.offsetParent)
      .filter((b) => { const r = b.getBoundingClientRect(); return r.right > innerWidth || r.left < 0; })
      .map((b) => b.getAttribute('aria-label') || b.textContent),
  );
  if (over.length) cut.push(`${w}px: ${over.join(', ')}`);
  await ctx.close();
}
check('every top-bar button is on screen from 320 to 430 px wide', !cut.length, cut.join(' | '));

const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 1 });
await quiet(ctx);
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(BASE);
await ready(page);
const ids = file.songs.slice(0, 10).map((s) => 'lb:' + s.id);
for (const x of ids) await page.evaluate((x) => window.__sonic.add(x), x);
const names = await page.evaluate(() => [...document.querySelectorAll('.world-switch button')].map((b) => b.textContent));
check('the world switch still reads “My Library” to screen readers', /My Library/.test(names[0]), names.join(' / '));

// a tag keeps the case it was typed in
await page.evaluate((x) => window.__sonic.inspect(x), ids[0]);
await page.waitForSelector('.inspect-tags');
const form = page.locator('.inspect-tags .tag-editor').first().locator('.tag-add');
await form.locator('input').fill('late night iPod mix');
await form.getByRole('button', { name: 'Add' }).click();
const chip = await page.locator('.inspect-tags .tag-chip', { hasText: 'iPod' }).first().innerText();
check('tags read as typed', chip.includes('late night iPod mix'), chip.split('\n')[0]);

// the map: readable size, touch hint, tap twice to expand, a steady layout
await page.locator('.inspect-actions').getByRole('button', { name: 'Connections' }).tap();
await page.waitForSelector('.cm-node');
const r = await page.locator('.cm-node circle:not(.cm-hit)').first().boundingBox();
check('map nodes are drawn at a readable size on a phone', r && r.width >= 11, `song dot ${r?.width.toFixed(1)} px`);
check('the map explains touch, not mouse', /pinch to zoom/.test(await page.locator('.cm-hint').textContent()));
const svgH0 = (await page.locator('.cm-svg').boundingBox()).height;
const node = page.locator('.cm-node[aria-label^="Artist:"]').first();
await node.tap();
const svgH1 = (await page.locator('.cm-svg').boundingBox()).height;
await node.tap();
await page.waitForTimeout(200);
check('selecting a node doesn’t resize the map', Math.abs(svgH0 - svgH1) < 1, `${svgH0} → ${svgH1}`);
check('tapping a node twice shows its connections', (await node.getAttribute('class')).includes('open'));
const g0 = await page.locator('.cm-svg > g').getAttribute('transform');
const box = await page.locator('.cm-svg').boundingBox();
await page.mouse.move(box.x + 20, box.y + 20);
await page.mouse.down();
await page.mouse.move(box.x + 80, box.y + 60, { steps: 5 });
await page.mouse.up();
check('dragging the background moves the map', g0 !== (await page.locator('.cm-svg > g').getAttribute('transform')));
await page.locator('.cm-head').getByRole('button', { name: 'Close connections' }).tap();
await page.keyboard.press('Escape');

// the overlay switch: not in the top bar on a phone, but in Settings
check('the discovery overlay button is left out of the phone top bar', !(await page.locator('.topbar .overlay-btn').isVisible()));
await page.getByRole('button', { name: 'Context and settings' }).tap();
const box2 = page.locator('.settings-sheet').getByRole('checkbox', { name: /Show Discover songs over My Library/ });
await box2.check();
await page.getByRole('button', { name: 'Close settings' }).tap();
check('Settings turns the discovery overlay on, and its chip shows', await page.locator('.lens-chips', { hasText: 'Discovery overlay' }).isVisible());
check('no page errors', !errors.length, errors.join(' | '));

await browser.close();
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
