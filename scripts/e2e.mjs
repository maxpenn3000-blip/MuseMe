/**
 * End-to-end check of the Phase 1 definition of done, with screenshots.
 *   npm run dev   (in another shell)    then    npm run e2e
 * Env: BASE_URL (default http://localhost:5173/), SHOTS (default docs/screenshots)
 */
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const BASE = process.env.BASE_URL ?? 'http://localhost:5173/';
const SHOTS = process.env.SHOTS ?? 'docs/screenshots';
mkdirSync(SHOTS, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
};

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

async function newPage(opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, ...opts });
  // these checks use the fictional demo catalog (stable ids); real Discover has its own test
  await ctx.addInitScript(() => localStorage.setItem('sonic-landscape:demo', '1'));
  // Wikipedia (song descriptions): canned answers, never the real site
  await ctx.route('https://en.wikipedia.org/**', (r) => {
    const q = new URL(r.request().url()).searchParams.get('gsrsearch') ?? '';
    const pages = /someone like you/i.test(q) && /adele/i.test(q)
      ? [{ title: 'Someone Like You (Adele song)', index: 1, description: '2011 single by Adele', extract: '"Someone Like You" is a song by English singer-songwriter Adele, from her second studio album, 21.' }]
      : /adele/i.test(q)
      ? [{ title: 'Adele', index: 1, description: 'English singer-songwriter (born 1988)', extract: 'Adele Laurie Blue Adkins is an English singer-songwriter.' }]
      : [];
    r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ query: { pages } }) });
  });
  // Deezer (public tempo data, JSONP): only "Angel" by Massive Attack is known
  await ctx.route('https://api.deezer.com/**', (r) => {
    const u = new URL(r.request().url());
    const cb = u.searchParams.get('callback');
    const q = u.searchParams.get('q') ?? '';
    const data = u.pathname.startsWith('/track/')
      ? { id: 77, bpm: 80.1, gain: -9.5, link: 'https://www.deezer.com/track/77' }
      : /angel/i.test(q) ? { data: [{ id: 77, title: 'Angel', title_short: 'Angel', duration: 285, artist: { name: 'Massive Attack' } }] } : { data: [] };
    r.fulfill({ contentType: 'text/javascript', body: `${cb}(${JSON.stringify(data)})` });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  return { ctx, page, errors };
}

const ready = (page) => page.waitForFunction(() => window.__sonic && !document.querySelector('.boot-screen'), null, { timeout: 15000 });
const settle = (page, ms = 1400) => page.waitForTimeout(ms);
const shot = (page, name) => page.screenshot({ path: `${SHOTS}/${name}.png` });
const fieldHash = async (page) => createHash('md5').update(await page.locator('.field-canvas').screenshot()).digest('hex');

// ── Desktop ───────────────────────────────────────────────────────────────
{
  const { ctx, page, errors } = await newPage({ reducedMotion: 'reduce' }); // deterministic frames for comparisons
  await page.goto(BASE);
  await ready(page);
  await settle(page);
  check('WebGL2 gradient renderer active', (await page.evaluate(() => window.__sonic.renderer())) === 'webgl2');
  await shot(page, '01-library-level1');
  check('Level 1: no track labels visible', (await page.locator('.track-label:visible').count()) === 0);

  // Level 2 — neighbourhoods
  await page.evaluate(() => window.__sonic.zoomTo(2.1));
  await settle(page, 600);
  const hoods = await page.locator('.hood-label').evaluateAll((els) => els.filter((e) => +e.style.opacity > 0.3).map((e) => e.textContent));
  check('Level 2: neighbourhood names appear', hoods.length >= 3, hoods.join(', '));
  const l2labels = await page.locator('.track-label:visible').count();
  check('Level 2: a selective set of song titles appears', l2labels > 0 && l2labels < 20, `${l2labels} labels`);
  await shot(page, '02-library-level2');

  // Level 3 — individual tracks around the bright original
  await page.evaluate(() => window.__sonic.zoomTo(4.6, 'glasshouse-summer'));
  await settle(page, 600);
  const l3labels = await page.locator('.track-label:visible').count();
  check('Level 3: individual tracks with artwork', l3labels >= 3, `${l3labels} labels`);
  const pt = await page.evaluate(() => window.__sonic.screenOf('glasshouse-summer'));
  await page.mouse.click(pt.x, pt.y);
  await settle(page, 500);
  const playerTitle = await page.locator('.mp-title').textContent();
  check('Tap selects a song and the mini-player updates', playerTitle?.includes('Glasshouse Summer'), playerTitle);
  check('Player is labelled as simulated', (await page.locator('.sim-badge').textContent())?.includes('Simulated'));
  await page.evaluate(() => window.__sonic.zoomTo(1.8));
  await settle(page, 600);
  await shot(page, '03-selected-lineage');

  // long press → inspect
  const pt2 = await page.evaluate(() => window.__sonic.screenOf('glasshouse-summer'));
  await page.mouse.move(pt2.x, pt2.y);
  await page.mouse.down();
  await page.waitForTimeout(800);
  await page.mouse.up();
  await settle(page, 400);
  check('Long press opens the inspector', await page.locator('.inspect-sheet').isVisible());
  const fam = await page.locator('.inspect-sheet .family').first().textContent();
  check('Inspector shows the musical family (original/remix/cover)', /Remix/.test(fam) && /Cover/.test(fam));
  await shot(page, '04-inspect-family');
  await page.keyboard.press('Escape');

  // Original & remix live in different regions but stay connected
  const pos = await page.evaluate(() => [window.__sonic.screenOf('glasshouse-summer'), window.__sonic.screenOf('glasshouse-summer-nightfall')]);
  check('Remix sits far from its original', Math.hypot(pos[0].x - pos[1].x, pos[0].y - pos[1].y) > 150, `${Math.round(Math.hypot(pos[0].x - pos[1].x, pos[0].y - pos[1].y))}px apart at this zoom`);

  // Search Discover → add to library → gradient changes
  await page.locator('button[aria-label="Show everything"]').click();
  await settle(page, 800);
  await page.keyboard.press('Escape');
  const before = await fieldHash(page);
  await page.keyboard.press('/');
  await page.locator('.scope-toggle button', { hasText: 'Discover' }).click();
  await page.locator('.search-field input').fill('riot in velvet');
  await settle(page, 500);
  const rows = await page.locator('.search-sheet .track-row').count();
  check('Discover search returns results', rows >= 2, `${rows} rows`);
  await shot(page, '05-search-discover');
  const addBtn = page.locator('.search-sheet .track-row', { hasText: 'Hollow Lo-fi Rework' }).locator('.tr-add:not(.ghost)');
  await addBtn.click();
  await settle(page, 300);
  const libCount = await page.locator('.world-switch button', { hasText: 'My Library' }).locator('.count').textContent();
  check('Add to My Library increments the library', libCount === '21', libCount);
  await addBtn.click(); // second click = remove (toggle) …
  await settle(page, 200);
  await addBtn.click(); // … and add again
  await settle(page, 200);
  const libCount2 = await page.locator('.world-switch button', { hasText: 'My Library' }).locator('.count').textContent();
  check('No duplicate library entries', libCount2 === '21', libCount2);
  await page.locator('.scope-toggle button', { hasText: 'My Library' }).click();
  await page.locator('.search-field input').fill('riot');
  await settle(page, 400);
  const libRows = await page.locator('.search-sheet .track-row').count();
  check('My Library search finds the newly added track', libRows === 2, `${libRows} rows`);
  await page.locator('.search-field input').fill('glashouse');
  await settle(page, 400);
  check('Library search tolerates typos', (await page.locator('.search-sheet .track-row').count()) >= 2);
  await page.keyboard.press('Escape');
  await settle(page, 1200);
  const after = await fieldHash(page);
  check('Personal gradient updates after adding a track', before !== after);
  await shot(page, '06-library-after-add');

  // My Mood
  await page.locator('button[aria-label="My Mood"]').click();
  await page.locator('.mood-chip', { hasText: 'Melancholic' }).click();
  await settle(page, 900);
  check('Mood lens chip is shown', await page.locator('.lens-chip', { hasText: 'Melancholic' }).isVisible());
  const moodHash = await fieldHash(page);
  check('Mood highlights change the landscape', moodHash !== after);
  const coordsBefore = await page.evaluate(() => window.__sonic.screenOf('paper-boats'));
  await page.evaluate(() => window.__sonic.zoomTo(1.9));
  await settle(page, 600);
  await shot(page, '07-mood-melancholic');
  await page.locator('button[aria-label="My Mood"]').click();
  const pathBtn = page.locator('.mood-panel .pill-btn', { hasText: 'Play suggested path' });
  check('Mood offers a suggested listening path', await pathBtn.isVisible());
  await pathBtn.click();
  check('Mood path loads into the player queue', /Mood path/.test((await page.locator('.mp-queue').textContent()) ?? ''));
  await page.locator('.lens-chip button[aria-label="Clear mood"]').click();
  await settle(page, 300);
  check('Mood can be cleared', !(await page.locator('.lens-chip', { hasText: 'Melancholic' }).count()));
  void coordsBefore;

  // Discovery overlay
  const noOverlay = await page.evaluate(() => window.__sonic.activePoints());
  await page.locator('button[aria-label="Show discovery overlay"]').click();
  await settle(page, 1200);
  const withOverlay = await page.evaluate(() => window.__sonic.activePoints());
  check('Discovery overlay adds recommendations to the view', withOverlay > noOverlay, `${noOverlay} → ${withOverlay} points`);
  await shot(page, '08-discovery-overlay');
  check('Recommendations are marked as discoveries', (await page.locator('.track-label.discovery').count()) > 0);
  await page.locator('button[aria-label="Hide discovery overlay"]').click();

  // Discover world
  await page.locator('.world-switch button', { hasText: 'Discover' }).click();
  await settle(page, 1500);
  await shot(page, '09-discover-level1');
  await page.evaluate(() => window.__sonic.zoomTo(4.2, 'study-rain'));
  await settle(page, 800);
  check('Discover marks library tracks distinctly', (await page.locator('.track-label.owned').count()) > 0);
  await shot(page, '10-discover-level3');

  // Wheel zoom + drag pan
  const cam0 = await page.evaluate(() => window.__sonic.camera());
  await page.mouse.move(640, 400);
  await page.mouse.wheel(0, 400);
  await settle(page, 200);
  const cam1 = await page.evaluate(() => window.__sonic.camera());
  check('Scroll-wheel zoom works', cam1.scale < cam0.scale);
  await page.mouse.move(640, 400);
  await page.mouse.down();
  await page.mouse.move(500, 330, { steps: 6 });
  await page.mouse.up();
  const cam2 = await page.evaluate(() => window.__sonic.camera());
  check('Drag pans the landscape', Math.abs(cam2.x - cam1.x) > 0.5);

  // Empty state
  await page.locator('.world-switch button', { hasText: 'My Library' }).click();
  await page.locator('button[aria-label="Context and settings"]').click();
  await shot(page, '11-settings-context');
  await page.locator('.settings-sheet .pill-btn', { hasText: 'Clear library' }).click();
  await settle(page, 1200);
  check('Empty library state', await page.locator('.empty-state').isVisible());
  await shot(page, '12-empty-library');
  await page.locator('button[aria-label="Context and settings"]').click();
  await page.locator('.settings-sheet .pill-btn', { hasText: 'Reset demo library' }).click();

  check('No runtime errors (desktop)', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// ── Mobile (iPhone & Android sized, touch) ─────────────────────────────────
for (const [name, device] of [
  ['iphone', devices['iPhone 13']],
  ['android', devices['Pixel 7']],
]) {
  const { ctx, page, errors } = await newPage({ ...device });
  await page.goto(BASE);
  await ready(page);
  await settle(page, 1500);
  await shot(page, `20-${name}-library`);
  await page.evaluate(() => window.__sonic.zoomTo(4.4, 'study-rain'));
  await settle(page, 1000);
  const p = await page.evaluate(() => window.__sonic.screenOf('study-rain'));
  await page.touchscreen.tap(p.x, p.y);
  await settle(page, 700);
  // two-finger pinch (synthetic pointer events — Playwright has no multi-touch API)
  const s0 = await page.evaluate(() => window.__sonic.camera().scale);
  await page.evaluate(() => {
    const el = document.querySelector('.landscape');
    const ev = (type, id, x, y) => el.dispatchEvent(new PointerEvent(type, { pointerId: id, clientX: x, clientY: y, pointerType: 'touch', bubbles: true, isPrimary: id === 1 }));
    ev('pointerdown', 1, 150, 400);
    ev('pointerdown', 2, 240, 400);
    for (let i = 1; i <= 8; i++) {
      ev('pointermove', 1, 150 - i * 6, 400);
      ev('pointermove', 2, 240 + i * 6, 400);
    }
    ev('pointerup', 1, 102, 400);
    ev('pointerup', 2, 288, 400);
  });
  const s1 = await page.evaluate(() => window.__sonic.camera().scale);
  check(`${name}: pinch zooms`, s1 > s0 * 1.5, `${s0.toFixed(1)} → ${s1.toFixed(1)} px/unit`);
  check(`${name}: tap selects a song`, ((await page.locator('.mp-title').textContent()) ?? '').includes('Study Rain'));
  await shot(page, `21-${name}-level3-selected`);
  await page.locator('button[aria-label="Search"]').tap();
  await page.locator('.search-field input').fill('remix');
  await settle(page, 500);
  check(`${name}: search sheet usable`, (await page.locator('.search-sheet .track-row').count()) > 0);
  await shot(page, `22-${name}-search`);
  check(`No runtime errors (${name})`, errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// ── Phase 1.5: playlists & Now Playing ───────────────────────────────────
{
  const { ctx, page, errors } = await newPage({ reducedMotion: 'reduce' });
  await page.goto(BASE);
  await ready(page);
  await settle(page, 800);
  const titles = () => page.locator('.pl-tracks .fam-title').allTextContents();
  const libCount = () => page.locator('.world-switch button', { hasText: 'My Library' }).locator('.count').textContent();
  const lib0 = Number(await libCount());

  // multi-select from Discover search → new playlist
  await page.keyboard.press('/');
  await page.locator('.scope-toggle button', { hasText: 'Discover' }).click();
  await page.locator('.search-field input').fill('dreamy');
  await settle(page, 400);
  await page.locator('.select-bar button', { hasText: 'Select songs' }).click();
  const rows = page.locator('.search-sheet .track-row .tr-main');
  for (const i of [0, 1, 2]) await rows.nth(i).click();
  check('Multi-select shows the selection count', /3 selected/.test(await page.locator('.select-actions').textContent()));
  await page.locator('.select-actions .pill-btn', { hasText: 'Add to playlist' }).click();
  check('Add-to-playlist dialog opens for several songs', /Add 3 songs/.test(await page.locator('.modal h2').textContent()));
  await page.locator('.modal input[aria-label="New playlist name"]').fill('Night Drive');
  await shot(page, '15-add-to-playlist');
  await page.locator('.modal button', { hasText: 'Create' }).click();
  await settle(page, 300);
  check('Creating a playlist with songs from Discover files them in My Library', Number(await libCount()) >= lib0, `${lib0} → ${await libCount()}`);

  // open playlists
  await page.keyboard.press('Escape');
  await page.locator('button[aria-label="Library"]').click();
  await page.locator('.lib-tabs button', { hasText: 'Playlists' }).click();
  check('Playlists appear in My Library', await page.locator('.pl-list .fam-title', { hasText: 'Night Drive' }).isVisible());
  await shot(page, '13-playlists');
  await page.locator('.pl-list button', { hasText: 'Night Drive' }).click();
  const order0 = await titles();
  check('Playlist contains the 3 selected songs', order0.length === 3, order0.join(' / '));

  // duplicate handling from the details sheet
  const first = order0[0];
  await page.locator('.pl-tracks li').first().locator('.pl-row-main').click(); // plays it → selected
  await settle(page, 200);
  await page.evaluate(() => document.querySelector('.mini-player .mp-track').click());
  await page.locator('.np-action', { hasText: 'Details' }).click();
  await page.locator('.inspect-sheet .pill-btn', { hasText: 'Add to playlist' }).click();
  await page.locator('.modal .pl-pick button', { hasText: 'Night Drive' }).click();
  check('Duplicate is detected and the user is asked', await page.locator('.dupe-confirm').isVisible());
  await page.locator('.dupe-confirm button', { hasText: 'Don’t add' }).click();
  await page.locator('.modal .pl-pick button', { hasText: 'Night Drive' }).click();
  await page.locator('.dupe-confirm button', { hasText: 'Add anyway' }).click();
  await page.keyboard.press('Escape'); // inspect
  await page.locator('button[aria-label="Back to the landscape"]').click();
  await settle(page, 200);
  check('Explicit duplicate is added', (await titles()).length === 4);
  await page.locator('.pl-tracks li').nth(3).locator('button[aria-label^="Remove"]').click();
  check('Removing a song works', (await titles()).length === 3);

  // reorder + rename
  await page.locator('.pl-tracks li').first().locator('button[aria-label^="Move"][aria-label$="down"]').click();
  const order1 = await titles();
  check('Reordering moves a song down', order1[1] === first && order1[0] === order0[1], order1.join(' / '));
  await page.locator('.pl-tracks li').nth(2).locator('.pl-row-main').focus();
  await page.keyboard.press('Alt+ArrowUp');
  const order2 = await titles();
  check('Keyboard reordering (Alt+↑)', order2[1] === order1[2], order2.join(' / '));
  await page.locator('.pl-hero .text-btn', { hasText: 'Rename' }).click();
  await page.locator('.rename-form input').fill('Night Drive II');
  await page.locator('.rename-form button').click();
  check('Rename works', (await page.locator('.pl-title').textContent()) === 'Night Drive II');
  await shot(page, '14-playlist-detail');

  // persistence across reload
  await page.reload();
  await ready(page);
  await page.locator('button[aria-label="Library"]').click();
  await page.locator('.lib-tabs button', { hasText: 'Playlists' }).click();
  await page.locator('.pl-list button', { hasText: 'Night Drive II' }).click();
  const order3 = await titles();
  check('Playlist name and order persist after reload', JSON.stringify(order3) === JSON.stringify(order2), order3.join(' / '));

  // playlist playback advances through the playlist
  await page.locator('.pl-hero .pill-btn', { hasText: 'Play' }).first().click();
  await settle(page, 200);
  const mpTitle = () => page.locator('.mp-title').textContent();
  const q = await page.locator('.mp-queue').textContent();
  check('Playlist playback starts at track 1', /Playlist · Night Drive II · 1\/3/.test(q) && (await mpTitle()).startsWith(order3[0]), q);
  await page.locator('.mini-player button[aria-label="Next"]').click();
  check('Next advances within the playlist', (await mpTitle()).startsWith(order3[1]));
  await page.locator('.mini-player button[aria-label="Next"]').click();
  await page.locator('.mini-player button[aria-label="Next"]').click();
  check('Repeat off: playback stops after the last track', !(await page.locator('.mini-player button[aria-label="Pause"]').count()) && (await mpTitle()).startsWith(order3[2]));
  await page.locator('button[aria-label="Close playlists"]').click();

  // mini-player expansion + camera restore
  await page.evaluate(() => window.__sonic.zoomTo(3.3, 'neon-tide'));
  await settle(page, 300);
  const camBefore = await page.evaluate(() => window.__sonic.camera());
  await page.locator('.mini-player .mp-time').click(); // tapping anywhere on the mini-player
  check('Tapping the mini-player opens Now Playing', await page.locator('.now-playing').isVisible());
  check('Now Playing shows title, progress and controls', (await page.locator('.np-title-text h2').textContent()).length > 0 && (await page.locator('.np-progress input[type=range]').count()) === 1 && (await page.locator('.np-controls button').count()) === 7);
  check('Now Playing hides the mechanics (no provenance note) and has ±10 s skip', (await page.locator('.np-sim').count()) === 0 && (await page.locator('.np-controls button[aria-label="Forward 10 seconds"]').count()) === 1);
  {
    const before = await page.locator('.np-progress input').inputValue();
    await page.locator('.np-controls button[aria-label="Forward 10 seconds"]').click();
    await page.waitForTimeout(150);
    const after = await page.locator('.np-progress input').inputValue();
    check('Forward 10 s moves the position on by about 10 s', Number(after) - Number(before) >= 9 && Number(after) - Number(before) <= 12);
  }
  await page.locator('.np-controls button[aria-label="Repeat off"]').click();
  check('Repeat cycles to "all"', await page.locator('.np-controls button[aria-label="Repeat all"]').isVisible());
  await page.locator('.np-controls button[aria-label="Next"]').click();
  check('Repeat all wraps to the first track', (await page.locator('.np-title-text h2').textContent()) === order3[0].replace(/ \(.+\)$/, '') || order3[0].startsWith(await page.locator('.np-title-text h2').textContent()));
  await page.locator('.np-controls button[aria-label="Shuffle off"]').click();
  check('Shuffle has real state', (await page.locator('.np-controls button[aria-label="Shuffle on"]').getAttribute('aria-pressed')) === 'true');
  await page.locator('.np-controls button[aria-label="Shuffle on"]').click();
  // auto-advance at the end of a track
  const t0 = await page.locator('.np-title-text h2').textContent();
  await page.locator('.np-progress input').evaluate((el) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    set.call(el, String(Number(el.max) - 1));
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForTimeout(1600);
  check('Track end auto-advances through the playlist', (await page.locator('.np-title-text h2').textContent()) !== t0);
  // play/pause consistency
  await page.locator('.np-play').click();
  const npLabel = await page.locator('.np-play').getAttribute('aria-label');
  await page.locator('.np-like').click();
  await shot(page, '16-now-playing');
  await page.locator('button[aria-label="Back to the landscape"]').click();
  await settle(page, 300);
  const mpLabel = await page.locator('.mini-player .play').getAttribute('aria-label');
  check('Play state is consistent between Now Playing and mini-player', npLabel === mpLabel, `${npLabel} / ${mpLabel}`);
  const camAfter = await page.evaluate(() => window.__sonic.camera());
  check('Closing Now Playing restores landscape position and zoom', Math.abs(camAfter.x - camBefore.x) < 1e-6 && Math.abs(camAfter.scale - camBefore.scale) < 1e-6);
  await page.locator('.mini-player .mp-track').focus();
  await page.keyboard.press('Enter');
  check('Keyboard opens Now Playing', await page.locator('.now-playing').isVisible());
  await page.keyboard.press('Escape');
  check('Escape returns to the landscape', !(await page.locator('.now-playing').count()));

  // liked songs + delete with undo
  await page.locator('button[aria-label="Library"]').click();
  await page.locator('.lib-tabs button', { hasText: 'Playlists' }).click();
  check('Liked songs collects likes', /1 song/.test(await page.locator('.pl-list li').first().textContent()));
  await page.locator('.pl-list button', { hasText: 'Night Drive II' }).click();
  await page.locator('.pl-hero .text-btn', { hasText: 'Delete' }).click();
  await page.locator('.dupe-confirm .pill-btn', { hasText: 'Delete' }).click();
  check('Delete removes the playlist', !(await page.locator('.pl-list .fam-title', { hasText: 'Night Drive II' }).count()));
  await page.locator('.toast button', { hasText: 'Undo' }).click();
  check('Undo restores a deleted playlist', await page.locator('.pl-list .fam-title', { hasText: 'Night Drive II' }).isVisible());
  check('No runtime errors (playlists / Now Playing)', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// ── Phase 1.5 on iPhone ───────────────────────────────────────────────────
{
  const { ctx, page, errors } = await newPage({ ...devices['iPhone 13'] });
  await page.goto(BASE);
  await ready(page);
  await settle(page, 800);
  await page.evaluate(() => window.__sonic.zoomTo(4.4, 'paper-boats'));
  await settle(page, 600);
  const p = await page.evaluate(() => window.__sonic.screenOf('paper-boats'));
  await page.touchscreen.tap(p.x, p.y);
  await settle(page, 400);
  await page.locator('.mini-player .mp-text').tap();
  await settle(page, 600);
  check('iphone: tapping the mini-player opens Now Playing', await page.locator('.now-playing').isVisible());
  const small = await page.locator('.np-controls button, .np-action, .np-head button').evaluateAll((els) => els.filter((e) => { const r = e.getBoundingClientRect(); return r.width < 44 || r.height < 44; }).length);
  check('iphone: Now Playing controls are at least 44px', small === 0, `${small} too small`);
  await shot(page, '23-iphone-now-playing');
  await page.locator('.np-action', { hasText: 'Add to playlist' }).tap();
  await page.locator('.modal input').fill('Morning');
  await page.locator('.modal button', { hasText: 'Create' }).tap();
  await page.locator('button[aria-label="Back to the landscape"]').tap();
  await page.locator('button[aria-label="Library"]').tap();
  await page.locator('.lib-tabs button', { hasText: 'Playlists' }).tap();
  await page.locator('.pl-list button', { hasText: 'Morning' }).tap();
  await settle(page, 300);
  await shot(page, '24-iphone-playlist');
  check('iphone: playlist created from Now Playing', (await page.locator('.pl-tracks li').count()) === 1);
  check('No runtime errors (iphone Now Playing)', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// ── Research colour engine, playback expression & immersive view ─────────
{
  const { ctx, page, errors } = await newPage({ reducedMotion: 'reduce' });
  await page.goto(BASE);
  await ready(page);
  await settle(page);
  const settingsBtn = page.locator('.topbar button[aria-label="Context and settings"]');
  await settingsBtn.click();
  await settle(page, 600);
  const h0 = await fieldHash(page); // reference with the sheet open (screenshots include overlapping UI)
  await page.locator('.settings-sheet button', { hasText: 'Emotion only' }).click();
  await settle(page, 900);
  const h1 = await fieldHash(page);
  check('Colour model comparison: emotion-only variant renders differently', h1 !== h0);
  await page.locator('.settings-sheet button', { hasText: 'Emotion + sound' }).click();
  await page.locator('.settings-sheet button', { hasText: 'Standard OKLab blend' }).click();
  await settle(page, 900);
  const h2 = await fieldHash(page);
  check('Blend comparison: standard OKLab differs from chroma-preserving', h2 !== h0);
  await page.locator('.settings-sheet button', { hasText: 'Chroma-preserving blend' }).click();
  await settle(page, 900);
  check('Settings return to the canonical field', (await fieldHash(page)) === h0);
  await shot(page, '17-settings-colour-model');
  // reduced motion: no playback modulation at all
  await page.locator('button[aria-label="Close settings"]').click();
  await page.evaluate(() => window.__sonic.zoomTo(4.4, 'paper-boats'));
  await settle(page, 600);
  const p0 = await page.evaluate(() => window.__sonic.screenOf('paper-boats'));
  await page.mouse.click(p0.x, p0.y);
  await settle(page, 1500);
  const mr = await page.evaluate(() => window.__sonic.modulation());
  check('Reduced motion: playback expression is off', mr.bass + mr.ripple + mr.pulse + Math.abs(mr.lightness) < 1e-6);
  // full motion
  await settingsBtn.click();
  await page.locator('.settings-sheet button[role="radio"]', { hasText: 'Full' }).click();
  await page.locator('button[aria-label="Close settings"]').click();
  await settle(page, 2500);
  const m = await page.evaluate(() => window.__sonic.modulation());
  check('Playback drives bounded expression (bass / ripple / pulse)', m.bass + m.ripple + m.pulse > 0.05 && Math.abs(m.lightness) <= 0.05 && m.chroma >= 0.9 && m.chroma <= 1.12 && Math.abs(m.hueDeg) <= 4, JSON.stringify(m, (k, v) => (typeof v === 'number' ? +v.toFixed(3) : v)));
  // immersive view from Now Playing
  const camBefore = await page.evaluate(() => window.__sonic.camera());
  await page.evaluate(() => document.querySelector('.mini-player .mp-track').click());
  await settle(page, 500);
  await page.locator('.np-action', { hasText: 'Immerse' }).click();
  await settle(page, 2500);
  check('Immersive view opens from Now Playing', await page.locator('.immersive-layer').isVisible());
  const topOpacity = await page.locator('.topbar').evaluate((el) => getComputedStyle(el).opacity);
  check('Immersive view hides the landscape chrome', topOpacity === '0');
  const sc = await page.evaluate(() => window.__sonic.screenOf('paper-boats'));
  check('Immersive view centres the playing track', Math.abs(sc.x - 640) < 40 && Math.abs(sc.y - 400) < 40, `${sc.x.toFixed(0)},${sc.y.toFixed(0)}`);
  check('Immersive view uses the same WebGL landscape renderer', (await page.evaluate(() => window.__sonic.renderer())) === 'webgl2');
  await page.mouse.move(600, 300);
  await shot(page, '18-immersive');
  await page.keyboard.press('Escape');
  await settle(page, 400);
  check('Escape leaves immersive back to Now Playing', (await page.locator('.now-playing').isVisible()) && !(await page.locator('.immersive-layer').count()));
  await page.keyboard.press('Escape');
  await settle(page, 300);
  const camAfter = await page.evaluate(() => window.__sonic.camera());
  check('Returning from immersive restores landscape position and zoom', Math.abs(camAfter.x - camBefore.x) < 1e-6 && Math.abs(camAfter.scale - camBefore.scale) < 1e-6);
  await page.locator('.mini-player .play').click(); // pause
  await settle(page, 4000);
  const mp = await page.evaluate(() => window.__sonic.modulation());
  check('Expression fades out when paused', mp.bass + mp.ripple + mp.pulse < 0.02, JSON.stringify(mp, (k, v) => (typeof v === 'number' ? +v.toFixed(3) : v)));
  check('No runtime errors (colour engine / immersive)', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// ── Real music: YouTube links → AcousticBrainz colour → YouTube player ───
// Every network service is mocked (fixtures are real CC0 AcousticBrainz data);
// the YouTube IFrame API is replaced by a fake player that records calls.
{
  const fx = JSON.parse(readFileSync(new URL('../src/services/__fixtures__/acousticbrainz.json', import.meta.url), 'utf8')).songs;
  const VIDS = { adele: 'hLQl3WQQoQ0', unknown: 'zzzzzzzzzz1', search: 'fJ9rUzIMcZQ' };
  const fakeYT = `
    window.__yt = { calls: [], state: -1, time: 0 };
    window.YT = { Player: function (el, opts) {
      const f = document.createElement('iframe'); f.className = 'fake-yt'; f.src = 'about:blank';
      f.style.cssText = 'width:100%;height:100%;border:0;background:#200';
      el.replaceWith(f);
      const y = window.__yt; let iv = null;
      const set = (s) => { y.state = s; opts.events.onStateChange({ data: s });
        clearInterval(iv); if (s === 1) iv = setInterval(() => (y.time += 0.25), 250); };
      Object.assign(this, {
        loadVideoById: (o) => { y.calls.push(['load', o.videoId, o.startSeconds, o.endSeconds]); y.time = o.startSeconds || 0; setTimeout(() => set(1), 30); },
        cueVideoById: (o) => { y.calls.push(['cue', o.videoId, o.startSeconds, o.endSeconds]); y.time = o.startSeconds || 0; set(5); },
        playVideo: () => { y.calls.push(['play']); set(1); },
        pauseVideo: () => { y.calls.push(['pause']); if (y.state === 1) set(2); },
        seekTo: (t) => { y.calls.push(['seek', t]); y.time = t; },
        getPlayerState: () => y.state, getCurrentTime: () => y.time, getDuration: () => 285,
      });
      y.host = opts.host;
      setTimeout(() => opts.events.onReady(), 10);
    } };
    setTimeout(() => window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady(), 0);`;
  const routes = async (ctx) => {
    await ctx.route('https://www.youtube.com/iframe_api', (r) => r.fulfill({ contentType: 'text/javascript', body: fakeYT }));
    await ctx.route('https://www.youtube.com/oembed**', (r) => {
      const v = new URL(new URL(r.request().url()).searchParams.get('url')).searchParams.get('v');
      const t = { [VIDS.adele]: ['Adele - Someone Like You (Official Music Video)', 'AdeleVEVO'], [VIDS.unknown]: ['Nobody Yet - Brand New Song (Official Audio)', 'Nobody Yet'] }[v];
      return t ? r.fulfill({ json: { title: t[0], author_name: t[1] } }) : r.fulfill({ status: 404, body: 'Not Found' });
    });
    await ctx.route('https://www.googleapis.com/youtube/v3/**', (r) => {
      const u = new URL(r.request().url());
      if (u.pathname.endsWith('/search') && u.searchParams.get('type') === 'playlist')
        return r.fulfill({ json: { items: [{ id: { playlistId: 'PLmezzanine0' }, snippet: { title: 'Mezzanine (Full Album)', channelTitle: 'Massive Attack', thumbnails: {} } }] } });
      if (u.pathname.endsWith('/search'))
        return r.fulfill({ json: { items: [{ id: { videoId: VIDS.search }, snippet: { title: 'Teardrop', channelTitle: 'Massive Attack - Topic', thumbnails: {} } }] } });
      if (u.pathname.endsWith('/playlists')) return r.fulfill({ json: { items: [{ snippet: { title: 'Mezzanine (Full Album)' } }] } });
      if (u.pathname.endsWith('/playlistItems')) return r.fulfill({ json: { items: [{ contentDetails: { videoId: VIDS.search } }, { contentDetails: { videoId: 'angelvideo1' } }] } });
      const ids = u.searchParams.get('id').split(',');
      const titles = { [VIDS.search]: 'Teardrop', angelvideo1: 'Massive Attack - Angel' };
      return r.fulfill({ json: { items: ids.map((id) => ({ id, snippet: { title: titles[id] ?? 'Adele - Someone Like You', channelTitle: 'x', description: id === VIDS.adele ? 'Lyrics below\n0:00 Verse\n1:30 Chorus\n3:00 Bridge' : '' }, contentDetails: { duration: 'PT4M45S' }, status: { madeForKids: false } })) } });
    });
    const map = { 'Someone Like You': 'Someone_Like_You', Teardrop: 'Teardrop' };
    await ctx.route('https://musicbrainz.org/**', (r) => {
      const q = new URL(r.request().url()).searchParams.get('query') ?? '';
      const hit = Object.keys(map).find((k) => q.includes(k));
      return r.fulfill({ json: { recordings: hit ? [{ id: fx[map[hit]].id, title: hit, score: 100, 'artist-credit': [{ name: hit === 'Teardrop' ? 'Massive Attack' : 'Adele' }] }] : [] } });
    });
    await ctx.route('https://acousticbrainz.org/**', (r) => {
      const u = new URL(r.request().url());
      const ids = u.searchParams.get('recording_ids').split(';');
      const out = {};
      for (const [, song] of Object.entries(fx)) if (ids.includes(song.id)) out[song.id] = { 0: u.pathname.includes('high') ? song.high : song.low };
      return r.fulfill({ json: out });
    });
  };

  const { ctx, page, errors } = await newPage({ reducedMotion: 'reduce' });
  await routes(ctx);
  await page.goto(BASE);
  await ready(page);
  const before = await page.evaluate(() => window.__sonic.libraryCount());
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  // links go straight into the normal search bar
  await page.getByLabel('Search My Library').fill(`https://youtu.be/${VIDS.adele} https://www.youtube.com/watch?v=${VIDS.unknown} https://www.youtube.com/playlist?list=PLabcdefghijkl not-a-link`);
  check('YouTube: a pasted link is taken by the search bar and cleared', (await page.getByLabel('Search My Library').inputValue()) === '');
  const toastText = await page.locator('.toast').first().textContent({ timeout: 5000 }).catch(() => '');
  await page.waitForFunction((v) => window.__sonic.track('yt:' + v.adele)?.source === 'acousticbrainz' && window.__sonic.track('yt:' + v.unknown) && window.__sonic.track('yt:' + v.unknown).source === 'none', VIDS, { timeout: 15000 });
  await settle(page, 600);
  await shot(page, '40-search-paste-links');
  check('Listening is not saving: pasted links play, nothing is added to My Library', (await page.evaluate(() => window.__sonic.libraryCount())) === before && (await page.locator('.import-list li').count()) === 0);
  check('YouTube: junk and a playlist without a key are explained in a short note', /isn’t a YouTube link/.test(toastText) && /API key/.test(toastText), toastText);
  const adele = await page.evaluate((id) => window.__sonic.track('yt:' + id), VIDS.adele);
  const unk = await page.evaluate((id) => window.__sonic.track('yt:' + id), VIDS.unknown);
  check('YouTube: a played song is still analysed in the background (AcousticBrainz)', adele?.source === 'acousticbrainz' && adele.chroma > 0.03, JSON.stringify(adele));
  check('YouTube: unmatched song is grey, off the map until placed', unk?.source === 'none' && unk.chroma < 0.002 && unk.hood === 'unanalysed', JSON.stringify(unk));
  await page.keyboard.press('Escape');
  // saving is explicit: the Add button in Details
  for (const v of [VIDS.adele, VIDS.unknown]) {
    await page.evaluate((id) => window.__sonic.inspect('yt:' + id), v);
    await page.getByRole('button', { name: '+ Add to My Library' }).click();
    await page.getByRole('button', { name: 'Close details' }).click();
  }
  check('YouTube: “Add to My Library” saves them', (await page.evaluate(() => window.__sonic.libraryCount())) === before + 2);
  const inspText = await (async () => {
    await page.evaluate((id) => window.__sonic.inspect('yt:' + id), VIDS.unknown);
    await settle(page, 300);
    const t = await page.locator('.inspect-sheet').textContent();
    await page.getByRole('button', { name: 'Close details' }).click();
    return t;
  })();
  check('Clean interface: no analysis or lookup messages by default', !/analys|MusicBrainz|AcousticBrainz|BPM|confidence/i.test(inspText), inspText.slice(0, 160));

  // play without key → explained, nothing loads
  await page.evaluate((id) => window.__sonic.play('yt:' + id), VIDS.adele);
  await settle(page, 500);
  let pl = await page.evaluate(() => window.__sonic.player());
  check('YouTube: playing without a key asks for one', pl.trackId === 'yt:' + VIDS.adele && !pl.playing && /API key/.test(pl.notice ?? ''), pl.notice);
  check('YouTube: player is not shown without a key', await page.locator('.yt-host.off').count() === 1);

  // add a key in Settings
  await page.getByRole('button', { name: 'Context and settings' }).click();
  await page.getByLabel('YouTube Data API key').fill('test-key-not-real');
  await page.locator('.key-row').filter({ has: page.getByLabel('YouTube Data API key') }).getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: 'Close settings' }).click();
  await page.locator('.mini-player .mp-track').click(); // opens Now Playing
  await settle(page, 400);
  await page.locator('.np-play').click();
  await page.waitForFunction(() => window.__yt && window.__yt.state === 1, null, { timeout: 8000 });
  await settle(page, 1200);
  pl = await page.evaluate(() => window.__sonic.player());
  const yt = await page.evaluate(() => window.__yt);
  check('YouTube: privacy-enhanced player loads the video', yt.calls.some((c) => (c[0] === 'load' || c[0] === 'cue') && c[1] === VIDS.adele) && yt.host === 'https://www.youtube-nocookie.com', JSON.stringify(yt.calls));
  check('YouTube: real position drives the player UI', pl.playing && pl.position > 0.4, `${pl.position.toFixed(2)} s`);
  const geo = await page.evaluate(() => {
    const h = document.querySelector('.yt-host').getBoundingClientRect();
    const s = document.querySelector('[data-yt-slot="np"]').getBoundingClientRect();
    const top = document.elementFromPoint(h.left + h.width / 2, h.top + h.height / 2);
    return { w: h.width, h: h.height, dx: Math.abs(h.left - s.left), dy: Math.abs(h.top - s.top), onTop: !!top?.closest('.yt-host') };
  });
  check('YouTube: player sits in the Now Playing artwork, ≥200×200, nothing on top', geo.w >= 200 && geo.h >= 200 && geo.dx < 2 && geo.dy < 2 && geo.onTop, JSON.stringify(geo));
  const dur = await page.evaluate((id) => window.__sonic.track('yt:' + id).durationSec, VIDS.adele);
  check('YouTube: duration learned from the player / API', dur > 200, `${dur} s`);
  await shot(page, '41-youtube-now-playing');

  // immersive
  await page.locator('.np-action', { hasText: 'Immerse' }).click();
  await settle(page, 800);
  await settle(page, 600);
  const box = () => page.evaluate(() => {
    const r = document.querySelector('.yt-host').getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, cls: document.querySelector('.yt-host').className, onTop: !!top?.closest('.yt-host') };
  });
  const ig = await box();
  check('Listening window floats over the landscape, centred, ≥200×200, nothing on top',
    ig.cls.includes('floating') && ig.w >= 200 && ig.h >= 200 && Math.abs(ig.x - 640) < 3 && Math.abs(ig.y - 400) < 3 && ig.onTop, JSON.stringify(ig));
  await shot(page, '42-listening-window');
  const callsBefore = (await page.evaluate(() => window.__yt.calls.length));
  // drag by the grip (outside the video) far down-right, release → stays there
  const grip = await page.locator('.yt-grip').boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(grip.x + grip.width / 2 + i * 25, grip.y + grip.height / 2 + i * 12);
  await page.waitForTimeout(150); // pause before release: no fling
  await page.mouse.up();
  await settle(page, 900);
  const moved = await box();
  check('Listening window: drag by the grip moves it and it stays where dropped', moved.x > ig.x + 200 && moved.y > ig.y + 60, `${moved.x.toFixed(0)},${moved.y.toFixed(0)}`);
  // drop near the centre → magnet snaps exactly to centre
  const g2 = await page.locator('.yt-grip').boundingBox();
  await page.mouse.move(g2.x + g2.width / 2, g2.y + g2.height / 2);
  await page.mouse.down();
  const tx = g2.x + g2.width / 2 - (moved.x - 640) + 40;
  const ty = g2.y + g2.height / 2 - (moved.y - 400) + 30;
  for (let i = 1; i <= 10; i++) await page.mouse.move(g2.x + g2.width / 2 + ((tx - g2.x - g2.width / 2) * i) / 10, g2.y + g2.height / 2 + ((ty - g2.y - g2.height / 2) * i) / 10);
  await page.waitForTimeout(150);
  await page.mouse.up();
  await settle(page, 1200);
  const snapped = await box();
  check('Listening window: released near the centre, it is pulled to the centre', Math.abs(snapped.x - 640) < 2 && Math.abs(snapped.y - 400) < 2, `${snapped.x.toFixed(1)},${snapped.y.toFixed(1)}`);
  const yt2 = await page.evaluate(() => window.__yt);
  check('Listening window: moving it never interrupts playback', yt2.state === 1 && yt2.calls.slice(callsBefore).every((c) => c[0] !== 'pause' && c[0] !== 'load' && c[0] !== 'cue'), JSON.stringify(yt2.calls.slice(callsBefore)));
  // Zen
  await page.mouse.move(100, 100);
  await page.locator('.imm-zen').click();
  await settle(page, 900);
  const zen = await page.evaluate(() => ({
    hidden: [...document.querySelectorAll('.immersive-layer > *')].every((e) => getComputedStyle(e).opacity === '0'),
    host: document.querySelector('.yt-host').className,
  }));
  const zb = await box();
  check('Zen: everything but the landscape and the player is hidden; player still visible and on top', zen.hidden && zb.onTop && zb.w >= 200 && !zen.host.includes('off'), JSON.stringify(zen));
  check('Zen: playback continues', (await page.evaluate(() => window.__yt.state)) === 1);
  await shot(page, '46-zen');
  await page.mouse.click(60, 700); // tap the landscape
  await settle(page, 500);
  check('Zen: a tap on the landscape brings the controls back', (await page.locator('.immersive-layer.zen').count()) === 0);
  check('YouTube: immersive note says visuals are estimated, not live audio', (await page.locator('.imm-note').textContent()).includes('not its live audio'));
  await shot(page, '42-youtube-immersive');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await settle(page, 600);
  const docked = await page.evaluate(() => document.querySelector('.yt-host').className);
  check('YouTube: player docks above the mini-player in the landscape', docked.includes('docked') && !docked.includes('off'), docked);

  // no background playback
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await settle(page, 300);
  pl = await page.evaluate(() => window.__sonic.player());
  check('YouTube: hiding the tab pauses (no background playback)', !pl.playing && (await page.evaluate(() => window.__yt.state)) === 2);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  });
  await page.locator('.mini-player .play').click();
  await settle(page, 400);
  await page.locator('.yt-collapse').click();
  await settle(page, 300);
  pl = await page.evaluate(() => window.__sonic.player());
  check('YouTube: hiding the player pauses it', !pl.playing && (await page.locator('.yt-host.off').count()) === 1);
  await shot(page, '43-youtube-docked-paused');

  // search (with key)
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByLabel('Search My Library').fill(`https://youtu.be/${VIDS.adele}`);
  await page.waitForFunction((id) => window.__sonic.player().trackId === 'yt:' + id && window.__sonic.player().playing, VIDS.adele, { timeout: 8000 }).catch(() => {});
  pl = await page.evaluate(() => window.__sonic.player());
  check('YouTube: pasting one link plays it right away', pl.trackId === 'yt:' + VIDS.adele && pl.playing, `${pl.trackId} playing=${pl.playing}`);
  await page.locator('.yt-collapse').click().catch(() => {});
  await page.getByRole('button', { name: 'Search', exact: true }).click().catch(() => {});
  await page.getByLabel('Search My Library').fill('teardrop massive attack');
  await page.getByLabel('Search My Library').press('Enter');
  await page.waitForTimeout(1200);
  check('My Library search stays in My Library (no YouTube or Discover results)', (await page.locator('.yt-section').count()) === 0 && (await page.getByRole('button', { name: /Search Discover and YouTube instead/ }).count()) === 1);
  await page.getByRole('button', { name: /Search Discover and YouTube instead/ }).click();
  await page.getByLabel('Search Discover').press('Enter');
  await page.locator('.yt-results li').first().waitFor();
  check('YouTube: the same search bar searches YouTube, with attribution', (await page.locator('.yt-section .yt-badge').count()) >= 1);
  await page.locator('.yt-results li').first().getByRole('button', { name: /Add/ }).click();
  await page.waitForFunction((id) => window.__sonic.track('yt:' + id)?.source === 'acousticbrainz', VIDS.search, { timeout: 10000 });
  check('YouTube: a searched song is added and analysed', true);
  await shot(page, '44-youtube-in-search');
  await page.getByRole('button', { name: 'Close search' }).click();

  // provenance + persistence + removal (technical details switched on in Settings)
  await page.evaluate(() => {
    const k = 'sonic-landscape:settings:v1';
    localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k) || '{}'), showDetails: true }));
  });
  await page.reload();
  await ready(page);
  await settle(page, 600);
  const kept = await page.evaluate((v) => [window.__sonic.track('yt:' + v.adele)?.source, window.__sonic.track('yt:' + v.unknown)?.source, window.__sonic.track('yt:' + v.search)?.source], VIDS);
  check('YouTube: songs and analyses persist across reloads', kept.join() === 'acousticbrainz,none,acousticbrainz', kept.join());
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByPlaceholder('Search My Library').fill('Brand New Song');
  await settle(page, 400);
  check('YouTube: rows show the YouTube badge and “Not analysed”', (await page.locator('.track-row', { hasText: 'Brand New Song' }).locator('.yt-badge').count()) === 1 && (await page.locator('.track-row', { hasText: 'Brand New Song' }).getByText('Not analysed').count()) === 1);
  await page.getByRole('button', { name: 'Close search' }).click().catch(() => {});
  await page.evaluate((id) => window.__sonic.inspect('yt:' + id), VIDS.unknown);
  await settle(page, 400);
  const prov = await page.locator('.inspect-sheet').textContent();
  check('YouTube: inspector explains why a song is not analysed', /Not analysed yet \(No MusicBrainz recording matched/.test(prov) && /Sonic Listener/.test(prov), prov.slice(0, 120));
  await shot(page, '45-youtube-unanalysed-inspect');
  await page.getByRole('button', { name: 'Remove song' }).click();
  await settle(page, 300);
  check('YouTube: Remove song deletes it', (await page.evaluate((id) => window.__sonic.track('yt:' + id), VIDS.unknown)) === null);

  // playlists in search: album-ish queries also find playlists; tapping one adds and plays it, and files it as a playlist
  await page.keyboard.press('Escape').catch(() => {});
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.locator('.scope-toggle').getByRole('tab', { name: /Discover/ }).click();
  await page.locator('.search-field input').fill('mezzanine album');
  await page.locator('.yt-playlists li').first().waitFor({ timeout: 8000 });
  check('YouTube: search finds playlists and albums', (await page.locator('.yt-playlists li').count()) >= 1);
  const libBeforePl = await page.evaluate(() => window.__sonic.libraryCount());
  await page.locator('.yt-playlists .yt-r-main').first().click();
  await page.waitForFunction(() => !!window.__sonic.track('yt:angelvideo1') && window.__sonic.player().queueLabel === 'Mezzanine (Full Album)', null, { timeout: 8000 });
  pl = await page.evaluate(() => window.__sonic.player());
  check('YouTube: tapping a playlist plays it, without saving songs or making a playlist', pl.queue.includes('yt:angelvideo1') && (await page.evaluate(() => window.__sonic.libraryCount())) === libBeforePl && !/Mezzanine/.test((await page.evaluate(() => localStorage.getItem('sonic-landscape:playlists:v1'))) ?? ''), pl.queueLabel);
  await page.getByRole('button', { name: /Save Mezzanine \(Full Album\) as a playlist/ }).click();
  await page.waitForFunction(() => /Mezzanine/.test(localStorage.getItem('sonic-landscape:playlists:v1') ?? ''), null, { timeout: 8000 });
  check('YouTube: “Save as playlist” keeps it as a playlist and its songs in My Library', (await page.evaluate(() => window.__sonic.libraryCount())) >= libBeforePl + 1);
  await page.waitForFunction(() => window.__sonic.track('yt:angelvideo1')?.source === 'facts', null, { timeout: 10000 });
  check('A song AcousticBrainz doesn’t know is placed from public tempo data (Deezer)', (await page.evaluate(() => window.__sonic.track('yt:angelvideo1').source)) === 'facts');
  await page.keyboard.press('Escape').catch(() => {});

  // song description, chapters, pop-out window
  await page.evaluate((id) => window.__sonic.play('yt:' + id), VIDS.adele);
  await settle(page, 300);
  await page.locator('.mini-player .mp-track').click();
  await page.locator('.np-about a', { hasText: 'Wikipedia' }).first().waitFor({ timeout: 8000 });
  check('Now Playing describes the song from Wikipedia, with a link back', /from her second studio album, 21/.test(await page.locator('.np-about').textContent()));
  await page.locator('.np-chapters li').first().waitFor({ timeout: 8000 });
  check('Now Playing lists the video’s chapters', (await page.locator('.np-chapters li').count()) === 3 && /Chorus/.test(await page.locator('.np-chapters').textContent()));
  await page.locator('.np-chapters li', { hasText: 'Bridge' }).locator('button').click();
  await settle(page, 300);
  pl = await page.evaluate(() => window.__sonic.player());
  check('Tapping a chapter jumps to it', Math.abs(pl.position - 180) < 2, `${pl.position.toFixed(1)} s`);
  const libBefore = await page.evaluate(() => window.__sonic.libraryCount());
  await page.getByRole('button', { name: /Add the 3 chapters as songs/ }).click();
  await page.waitForFunction((n) => window.__sonic.libraryCount() === n + 3, libBefore, { timeout: 8000 });
  check('Chapters become songs of their own, in My Library', true);
  await page.evaluate((id) => window.__sonic.play('yt:' + id + '~90'), VIDS.adele);
  await page.waitForFunction(() => window.__yt.calls.some((c) => c[0] === 'load' && c[2] === 90 && c[3] === 180), null, { timeout: 8000 });
  const chap = await page.evaluate((id) => window.__sonic.track('yt:' + id + '~90'), VIDS.adele);
  check('A chapter song plays only its part of the video (1:30–3:00)', chap.durationSec === 90, JSON.stringify({ d: chap.durationSec }));
  await page.locator('.yt-pop').click();
  await settle(page, 600);
  const popped = await page.evaluate(() => document.querySelector('.yt-host').className);
  check('The player pops out to float in any view', /floating/.test(popped), popped);
  const r0 = await page.evaluate(() => document.querySelector('.yt-host').getBoundingClientRect().toJSON());
  const handle = await page.locator('.yt-resize').boundingBox();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + 160, handle.y + 60, { steps: 8 });
  await page.mouse.up();
  await settle(page, 600);
  const r1 = await page.evaluate(() => document.querySelector('.yt-host').getBoundingClientRect().toJSON());
  check('Dragging the corner resizes the player (16:9, ≥200 high)', r1.width > r0.width + 100 && r1.height >= 200 && Math.abs(r1.width / r1.height - 16 / 9) < 0.03, `${Math.round(r0.width)}→${Math.round(r1.width)}×${Math.round(r1.height)}`);
  // leave Now Playing: the popped-out player keeps floating; open Now Playing again: it goes back to its place, without reloading
  const loadsBefore = await page.evaluate(() => window.__yt.calls.filter((c) => c[0] === 'load').length);
  await page.getByRole('button', { name: 'Back to the landscape' }).click();
  await settle(page, 500);
  const outside = await page.evaluate(() => document.querySelector('.yt-host').className);
  await page.locator('.mini-player .mp-track').click();
  await settle(page, 700);
  const restored = await page.evaluate(() => document.querySelector('.yt-host').className);
  const slot = await page.evaluate(() => {
    const a = document.querySelector('[data-yt-slot="np"]').getBoundingClientRect();
    const b = document.querySelector('.yt-host').getBoundingClientRect();
    return Math.abs(a.left - b.left) < 3 && Math.abs(a.top - b.top) < 3;
  });
  const loadsAfter = await page.evaluate(() => window.__yt.calls.filter((c) => c[0] === 'load').length);
  check('Opening Now Playing restores a popped-out player to its window there (same player, no reload)', /floating/.test(outside) && !/floating/.test(restored) && slot && loadsAfter === loadsBefore, `${outside} → ${restored} · loads ${loadsBefore}→${loadsAfter}`);
  // Details opened over Now Playing on a phone: the player must not cover it
  await page.setViewportSize({ width: 390, height: 844 });
  await settle(page, 500);
  await page.locator('.np-action', { hasText: 'Details' }).click();
  await settle(page, 600);
  const over = await page.evaluate(() => {
    const b = document.querySelector('.inspect-close').getBoundingClientRect();
    const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    return { closeOnTop: !!top?.closest('.inspect-close'), host: document.querySelector('.yt-host').className };
  });
  check('Details over Now Playing (phone): the player moves out of the way, Close stays reachable', over.closeOnTop && /docked/.test(over.host), JSON.stringify(over));
  await shot(page, '59-details-over-now-playing-phone');
  await page.getByRole('button', { name: 'Close details' }).click();
  await settle(page, 500);
  const back = await page.evaluate(() => document.querySelector('.yt-host').className);
  check('Closing Details puts the player back in Now Playing', !/docked|floating/.test(back), back);
  await page.setViewportSize({ width: 1280, height: 800 });
  await settle(page, 300);
  await page.getByRole('button', { name: 'Back to the landscape' }).click().catch(() => {});
  await settle(page, 300);
  const leaked = await page.evaluate(() => JSON.stringify(localStorage));
  check('YouTube: no audio/video is cached, only metadata', !/blob:|data:audio|data:video/.test(leaked) && leaked.length < 200000, `${(leaked.length / 1024).toFixed(1)} KB stored`);
  check('No runtime errors (YouTube)', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// ── Scale: a much larger catalog ───────────────────────────────────────────
{
  const { ctx, page, errors } = await newPage();
  await page.goto(BASE + '?stress=1500');
  await ready(page);
  await page.locator('.world-switch button', { hasText: 'Discover' }).click();
  await settle(page, 3000);
  const n = await page.evaluate(() => window.__sonic.activePoints());
  const fps = await page.evaluate(() => window.__sonic.fps());
  check('Large catalog renders (1,600+ tracks)', n > 1500, `${n} points · ${fps.toFixed(1)} fps in software GL`);
  await page.evaluate(() => window.__sonic.zoomTo(3.6));
  await settle(page, 1500);
  await shot(page, '30-stress-discover');
  check('No runtime errors (stress)', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
