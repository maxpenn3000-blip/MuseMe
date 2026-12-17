/**
 * Tags, collections and the Library sheet (sections, search, filters that
 * combine with Match all / Match any, bulk tagging), with real Discover songs.
 * Outside sources are mocked.   node scripts/e2e-library.mjs   (dev server on :5173)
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
const pick = (artist, title) => file.songs.find((s) => s.artist === artist && s.title === title);
const songs = { karma: pick('Radiohead', 'Karma Police'), nude: pick('Radiohead', 'Nude'), teardrop: pick('Massive Attack', 'Teardrop'), adele: pick('Adele', 'Someone Like You') };
const id = (s) => 'lb:' + s.id;

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
// profiles: MusicBrainz knows the songs' genres and years; nothing else answers
await ctx.route('https://musicbrainz.org/**', (r) => {
  const u = new URL(r.request().url());
  if (u.pathname.startsWith('/ws/2/recording/')) {
    const rid = u.pathname.split('/')[4];
    const s = Object.values(songs).find((x) => x.id === rid);
    const genre = s?.artist === 'Massive Attack' ? 'trip hop' : s?.artist === 'Adele' ? 'soul' : 'alternative rock';
    return r.fulfill({ json: { id: rid, 'first-release-date': s?.artist === 'Adele' ? '2011-01-24' : '1997-06-16', genres: [{ name: genre, count: 5 }], releases: [{ title: s?.release ?? 'Album', date: '1997', status: 'Official' }] } });
  }
  return r.fulfill({ json: { artists: [], recordings: [] } });
});
for (const host of ['https://api.listenbrainz.org/**', 'https://www.wikidata.org/**']) await ctx.route(host, (r) => r.fulfill({ status: 503, body: '' }));
await ctx.route('https://api.deezer.com/**', (r) => r.fulfill({ contentType: 'text/javascript', body: `${new URL(r.request().url()).searchParams.get('callback')}({"data":[]})` }));
await ctx.route('https://en.wikipedia.org/**', (r) => r.fulfill({ json: { query: { pages: [] } } }));
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(BASE);
await page.waitForFunction(() => window.__sonic && !document.querySelector('.boot-screen'));
for (const s of Object.values(songs)) await page.evaluate((x) => window.__sonic.add(x), id(s));
check('four songs in My Library', (await page.evaluate(() => window.__sonic.libraryCount())) === 4);

// tags in Details
const details = async (s) => {
  await page.evaluate((x) => window.__sonic.inspect(x), id(s));
  await page.waitForSelector('.inspect-tags');
};
const addTag = async (name, kind) => {
  const form = page.locator('.inspect-tags .tag-editor').first().locator('.tag-add');
  await form.locator('input').fill(name);
  if (kind && (await form.locator('select').count())) await form.locator('select').selectOption(kind);
  await form.getByRole('button', { name: 'Add' }).click();
};
await details(songs.teardrop);
await addTag('Rainy', 'mood');
await addTag('Night', 'activity');
const chips = await page.locator('.inspect-tags .tag-editor').first().locator('.np-chips').first().textContent();
check('tags can be put on a song (with a kind)', /Rainy/.test(chips) && /Night/.test(chips), chips);
await page.waitForSelector('.tag-suggest', { timeout: 8000 }).catch(() => {});
const sugg = await page.locator('.tag-suggest').textContent().catch(() => '');
check('suggested tags come from the song’s profile (genre, decade) and are not applied by themselves', /trip hop/.test(sugg) && /1990s/.test(sugg) && !(await page.evaluate(() => window.__sonic.tags().tags.some((t) => t.name === 'trip hop'))), sugg);
await page.locator('.tag-suggest .tag-accept', { hasText: 'trip hop' }).click();
await page.locator('.tag-suggest .tag-x').first().click(); // dismiss the decade
const t1 = await page.evaluate(() => window.__sonic.tags());
check('accepting a suggestion makes it your tag (as a genre); dismissing hides it', t1.tags.some((t) => t.name === 'trip hop' && t.category === 'genre') && !(await page.locator('.tag-suggest').count()) && t1.dismissed.length === 1, JSON.stringify(t1.tags.map((t) => t.name)));
await page.keyboard.press('Escape');

await details(songs.karma);
await addTag('rainy'); // same tag, any case
await page.locator('.tag-more summary').click();
const artistForm = page.locator('.tag-more .tag-add');
await artistForm.locator('input').fill('Art rock');
await artistForm.locator('select').selectOption('genre');
await artistForm.getByRole('button', { name: 'Add' }).click();
const t2 = await page.evaluate(() => window.__sonic.tags());
check('tag names are reused, not duplicated; an artist can be tagged too', t2.tags.filter((t) => t.name.toLowerCase() === 'rainy').length === 1 && t2.assignments.some((a) => a.kind === 'artist' && a.ref === 'Radiohead'));
await page.keyboard.press('Escape');
await details(songs.nude);
const inherited = await page.locator('.inspect-tags .tag-chip.inherited').allTextContents();
check('another Radiohead song carries the artist’s tag', inherited.some((x) => /Art rock/.test(x)), inherited.join(','));
await page.keyboard.press('Escape');

// moods: suggested from the sound, yours tint the colour but never move the song
await details(songs.adele);
const suggestedMoods = await page.locator('.mood-chip.suggested').allTextContents();
check('the fourteen moods are offered, with the ones the sound suggests marked', (await page.locator('.mood-chip').count()) === 14 && suggestedMoods.length > 0, suggestedMoods.join(','));
const before = await page.evaluate((x) => window.__sonic.track(x), id(songs.adele));
const want = suggestedMoods.includes('Euphoric') ? 'Dark' : 'Euphoric';
await page.locator('.mood-chip', { hasText: want }).click();
await page.waitForTimeout(800);
const after = await page.evaluate((x) => window.__sonic.track(x), id(songs.adele));
const dLab = Math.hypot(...after.lab.map((v, i) => v - before.lab[i]));
check('a mood you give a song refines its colour, and it stays where its sound put it', dLab > 0.01 && Math.hypot(after.x - before.x, after.y - before.y) < 1e-6, `Δcolour ${dLab.toFixed(3)}, moved ${Math.hypot(after.x - before.x, after.y - before.y)}`);
check('…and it is a mood tag like any other', await page.evaluate((w) => window.__sonic.tags().tags.some((t) => t.name === w && t.category === 'mood'), want));
await page.locator('.mood-chip', { hasText: want }).click();
await page.waitForTimeout(800);
const back = await page.evaluate((x) => window.__sonic.track(x), id(songs.adele));
check('taking the mood away restores the measured colour', Math.hypot(...back.lab.map((v, i) => v - before.lab[i])) < 1e-6);
await page.locator('.mood-chip', { hasText: want }).click();
await page.keyboard.press('Escape');

// Library: sections, filters, search
await page.locator('button[aria-label="Library"]').click();
await page.waitForSelector('.library-sheet');
const tabs = await page.locator('.lib-tabs button').allTextContents();
check('the Library has its sections', tabs.join('|') === 'All Music|Playlists|Liked|Albums|Artists|Tags|Collections', tabs.join('|'));
const count = async () => Number((await page.locator('.lib-actions .muted').first().textContent()).match(/\d+/)[0]);
check('All Music lists every song', (await count()) === 4);
await page.getByRole('button', { name: /^Filters/ }).click();
await page.locator('.lib-filter-panel button', { hasText: 'Rainy' }).click();
await page.locator('.lib-filter-panel button', { hasText: 'Night' }).click();
const all = await count();
await page.getByRole('radio', { name: 'Match any' }).click();
const any = await count();
check('filters combine: Match all narrows, Match any widens', all === 1 && any === 2, `all=${all} any=${any}`);
await page.locator('.lib-filter-panel button', { hasText: 'Art rock' }).click();
check('…and update as filters change', (await count()) === 3, `${await count()}`);
await page.getByRole('button', { name: 'Clear' }).click();
check('one tap clears them', (await count()) === 4);
await page.getByLabel('Search My Library').fill('art rock');
await page.waitForTimeout(200);
const also = await page.locator('[aria-label="Also found"]').textContent().catch(() => '');
check('search covers tags too (inherited ones included) and finds the tag itself', (await count()) === 2 && /Tag:\s*Art rock/.test(also), `${await count()} · ${also}`);
await page.screenshot({ path: 'docs/screenshots/61-library-filters.png' });
await page.getByRole('button', { name: 'Clear' }).click();

// bulk: select two songs, tag them and make a collection
await page.getByRole('button', { name: 'Select', exact: true }).click();
await page.getByLabel(`Select ${songs.adele.title}`).check();
await page.getByLabel(`Select ${songs.teardrop.title}`).check();
const bulk = page.locator('.lib-bulk');
await bulk.locator('.tag-add input').fill('Favourites');
await bulk.locator('.tag-add').getByRole('button', { name: 'Add' }).click();
await bulk.getByRole('button', { name: 'New collection' }).click();
await bulk.getByLabel('Collection name').fill('Road trip');
await bulk.getByRole('button', { name: 'Create' }).click();
const t3 = await page.evaluate(() => window.__sonic.tags());
const fav = t3.tags.find((t) => t.name === 'Favourites');
check('several songs can be tagged at once', fav && t3.assignments.filter((a) => a.tagId === fav.id).length === 2);
check('…and gathered in a new collection', t3.collections.length === 1 && t3.collections[0].items.length === 2);
await page.getByRole('button', { name: 'Done' }).click();

await page.locator('.lib-tabs button', { hasText: 'Collections' }).click();
await page.locator('.pl-list button', { hasText: 'Road trip' }).click();
await page.locator('.lib-section .pill-btn.primary', { hasText: 'Play' }).click();
const q = await page.evaluate(() => window.__sonic.player());
check('a collection plays its songs', q.queue.length === 2 && q.queueLabel === 'Road trip', `${q.queue.length} ${q.queueLabel}`);

// tag management: rename, merge, delete with undo
await page.locator('.lib-tabs button', { hasText: 'Tags' }).click();
const tagList = await page.locator('.lib-section').textContent();
check('Tags lists your tags by kind with counts', /Mood/.test(tagList) && /Genre/.test(tagList) && /Activity/.test(tagList), tagList.slice(0, 160));
const tagsBefore = (await page.evaluate(() => window.__sonic.tags())).tags.length;
await page.locator('.lib-section .chip', { hasText: 'Rainy' }).click();
await page.getByLabel('Tag name').fill('Rainy days');
await page.getByRole('button', { name: 'Rename' }).click();
await page.locator('.lib-section select[aria-label="Merge into"]').selectOption({ label: 'Night' });
await page.getByRole('button', { name: 'Merge' }).click();
const t4 = await page.evaluate(() => window.__sonic.tags());
const night = t4.tags.find((t) => t.name === 'Night');
check('rename and merge keep every use', t4.tags.length === tagsBefore - 1 && !t4.tags.some((t) => /rainy/i.test(t.name)) && t4.assignments.filter((a) => a.tagId === night.id).length === 2, JSON.stringify(t4.tags.map((t) => t.name)));
await page.getByRole('button', { name: 'Delete tag' }).click();
await page.waitForTimeout(100);
const afterDel = await page.evaluate(() => ({ tags: window.__sonic.tags().tags.length, lib: window.__sonic.libraryCount() }));
await page.locator('.toast button', { hasText: 'Undo' }).click();
const afterUndo = await page.evaluate(() => window.__sonic.tags().tags.length);
check('deleting a tag never deletes music, and can be undone', afterDel.lib === 4 && afterUndo === afterDel.tags + 1, JSON.stringify({ afterDel, afterUndo }));

// albums and artists
await page.locator('.lib-tabs button', { hasText: 'Artists' }).click();
const artists = await page.locator('.pl-list .fam-title').allTextContents();
check('Artists groups the library', artists[0] === 'Radiohead' && artists.length === 3, artists.join(','));
await page.locator('.lib-tabs button', { hasText: 'Albums' }).click();
const albums = await page.locator('.pl-list .fam-title').allTextContents();
check('Albums lists the albums songs were identified on', albums.length >= 3, albums.join(','));
await page.screenshot({ path: 'docs/screenshots/62-library-albums.png' });

// the Music Connection Map (with two more songs that sound like Karma Police, so there is something to discover)
const near = await page.evaluate((x) => window.__sonic.similar(x, 2), id(songs.karma));
for (const n of near) await page.evaluate((x) => window.__sonic.add(x), n.id);
await page.locator('.library-sheet').getByRole('button', { name: 'Connections' }).click();
await page.waitForSelector('.conn-map .cm-node');
check('the Library opens the connection map', (await page.locator('.cm-node').count()) >= 3);
await page.keyboard.press('Escape');
await details(songs.karma);
await page.locator('.inspect-actions').getByRole('button', { name: 'Connections' }).click();
await page.waitForSelector('.conn-map .cm-node');
const nodes0 = await page.locator('.cm-node').count();
const kinds = await page.locator('.cm-node').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
check('a song’s Details opens the map from that song, with its connections', nodes0 >= 3 && kinds.some((k) => /^Artist: Radiohead/.test(k)) && kinds.some((k) => k === `Song: ${songs.karma.title}`), kinds.slice(0, 8).join(' | '));
await page.locator('.cm-node[aria-label="Artist: Radiohead"]').click();
await page.getByRole('button', { name: 'Show its connections' }).click();
await page.waitForTimeout(200);
const nodes1 = await page.locator('.cm-node').count();
const why = await page.locator('.cm-why').textContent();
check('expanding a node adds its connections, each saying why', nodes1 > nodes0 && /song and artist|tagged|sounds alike|same tempo|in the collection/.test(why), `${nodes0}→${nodes1}: ${why.slice(0, 120)}`);
await page.getByRole('radio', { name: 'Many' }).click();
for (const label of [`Song: ${songs.nude.title}`, `Song: ${songs.teardrop.title}`]) {
  const n = page.locator(`.cm-node[aria-label="${label}"]`);
  if (await n.count()) await n.dblclick();
}
await page.waitForTimeout(200);
const yoursN = await page.locator('.cm-svg line.cm-edge.yours').count();
const foundN = await page.locator('.cm-svg line.cm-edge.discovered').count();
const dash = async (k) => page.locator(`.cm-svg line.cm-edge.${k}`).first().evaluate((e) => getComputedStyle(e).strokeDasharray);
check('your connections and discovered ones are both drawn, differently', yoursN > 0 && foundN > 0 && (await dash('yours')) !== (await dash('discovered')), `yours ${yoursN}, discovered ${foundN}`);
const found = await page.locator('.cm-svg line.cm-edge.discovered title').allTextContents();
check('discovered lines come from measurements and sources (sound, tempo, similar artists, suggested moods)', found.every((t) => /sounds alike|same tempo|similar artists|^sounds /.test(t)), [...new Set(found)].join(', '));
const nodesMany = await page.locator('.cm-node').count();
await page.getByRole('checkbox', { name: /Discovered/ }).uncheck();
const noFound = await page.locator('.cm-svg line.cm-edge.discovered').count();
await page.getByRole('radio', { name: 'Few' }).click();
const few = await page.locator('.cm-node').count();
check('line-type and density controls filter the map', noFound === 0 && few < nodesMany, `discovered ${noFound}, nodes ${nodesMany}→${few}`);
await page.screenshot({ path: 'docs/screenshots/63-connection-map.png' });
await page.locator('.cm-panel').getByRole('button', { name: /Play/ }).click();
const pl = await page.evaluate(() => window.__sonic.player());
check('a node plays from the map', pl.queue.length >= 1 && pl.trackId,  `${pl.queue.length} ${pl.queueLabel}`);
await page.keyboard.press('Escape');
check('Escape closes the map', !(await page.locator('.conn-map').count()));
for (const n of near) await page.evaluate((x) => window.__sonic.remove(x), n.id);

// everything survives a reload
await page.reload();
await page.waitForFunction(() => window.__sonic && !document.querySelector('.boot-screen'));
const t5 = await page.evaluate(() => window.__sonic.tags());
check('tags and collections are kept on the device', t5.tags.length === afterUndo && t5.collections.length === 1);
// backup: save to a file (no keys), then restore onto a "new device"
await page.evaluate(() => {
  const k = 'sonic-landscape:settings:v1';
  localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k) || '{}'), youtubeApiKey: 'MY-SECRET-KEY' }));
});
await page.reload();
await page.waitForFunction(() => window.__sonic && !document.querySelector('.boot-screen'));
await page.getByRole('button', { name: 'Context and settings' }).click();
const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save a backup' }).click()]);
const backupPath = await dl.path();
const backupText = readFileSync(backupPath, 'utf8');
check('a backup file holds your tags and collections but never your keys', /Road trip/.test(backupText) && /Favourites/.test(backupText) && !/MY-SECRET-KEY/.test(backupText), dl.suggestedFilename());
await page.evaluate(() => {
  for (const k of Object.keys(localStorage)) if (!k.endsWith('settings:v1')) localStorage.removeItem(k);
});
await page.reload();
await page.waitForFunction(() => window.__sonic && !document.querySelector('.boot-screen'));
const empty = await page.evaluate(() => ({ lib: window.__sonic.libraryCount(), tags: window.__sonic.tags().tags.length }));
await page.getByRole('button', { name: 'Context and settings' }).click();
await page.locator('.file-btn input').setInputFiles(backupPath);
const confirmText = await page.locator('[aria-label="Restore backup"]').textContent();
await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Restore', exact: true }).click()]);
await page.waitForFunction(() => window.__sonic && !document.querySelector('.boot-screen'));
const restored = await page.evaluate(() => ({ lib: window.__sonic.libraryCount(), tags: window.__sonic.tags().tags.length, cols: window.__sonic.tags().collections.length, key: JSON.parse(localStorage.getItem('sonic-landscape:settings:v1')).youtubeApiKey }));
check('restoring brings everything back and keeps this device’s key', empty.lib === 0 && empty.tags === 0 && restored.lib === 4 && restored.tags === afterUndo && restored.cols === 1 && restored.key === 'MY-SECRET-KEY', `${confirmText} → ${JSON.stringify(restored)}`);
check('a file that isn’t a backup is refused', await (async () => {
  await page.getByRole('button', { name: 'Context and settings' }).click();
  await page.locator('.file-btn input').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') });
  return /isn’t a Sonic Landscape backup/.test(await page.locator('[role=alert]').textContent());
})());
check('no page errors', !errors.length, errors.join(' | '));

await browser.close();
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
