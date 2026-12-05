/**
 * End-to-end check of the Phase 1 definition of done, with screenshots.
 *   npm run dev   (in another shell)    then    npm run e2e
 * Env: BASE_URL (default http://localhost:5173/), SHOTS (default docs/screenshots)
 */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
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
  await page.locator('button[aria-label="Playlists"]').click();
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
  await page.locator('button[aria-label="Playlists"]').click();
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
  check('Now Playing shows title, progress and controls', (await page.locator('.np-title-text h2').textContent()).length > 0 && (await page.locator('.np-progress input[type=range]').count()) === 1 && (await page.locator('.np-controls button').count()) === 5);
  check('Now Playing says playback is simulated', /Simulated playback/.test(await page.locator('.np-sim').textContent()));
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
  await page.locator('button[aria-label="Playlists"]').click();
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
  await page.locator('button[aria-label="Playlists"]').tap();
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
