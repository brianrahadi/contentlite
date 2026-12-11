#!/usr/bin/env node
/*
 * End-to-end test: loads the real unpacked extension in Chromium and serves
 * fixture pages on https://www.instagram.com via request interception, then
 * runs the userscript build in an emulated iPhone.
 *   node scripts/build.mjs && node test/run.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const extDir = path.join(root, 'extension');
const fixture = (f) => fs.readFileSync(path.join(root, 'test/fixtures', f), 'utf8');
const shots = process.env.SHOTS_DIR || path.join(root, 'test/screenshots');
fs.mkdirSync(shots, { recursive: true });

let failed = 0;
const check = (name, ok, extra) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra && !ok ? '  ' + extra : ''}`);
  if (!ok) failed++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Chrome derives an unpacked extension's id from the sha256 of its path.
const extId = [...crypto.createHash('sha256').update(extDir).digest('hex').slice(0, 32)]
  .map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');

const VISIBLE_POSTS = ['normal-a', 'followed-video', 'normal-b'];

async function route(ctx) {
  await ctx.route('https://www.instagram.com/**', (r) => {
    const u = new URL(r.request().url());
    let body;
    if (u.pathname === '/') body = fixture('instagram-feed.html');
    else if (u.pathname.startsWith('/p/')) body = `<!DOCTYPE html><title>post</title><h1 id="post">Post ${u.pathname}</h1>`;
    else body = `<!DOCTYPE html><title>page</title><h1>${u.pathname}</h1>`;
    r.fulfill({ status: 200, contentType: 'text/html', body });
  });
}

const hiddenMap = (page) => page.$$eval('article, #suggested-accounts', (as) =>
  Object.fromEntries(as.map((a) => [a.id, a.getAttribute('data-cf-hidden') || ''])));
const shadowText = (page, sel) => page.evaluate((sel) => {
  const n = document.querySelector('cleanfeed-ui')?.shadowRoot.querySelector(sel);
  return n ? n.textContent : null;
}, sel);
const shadowClick = (page, sel, text) => page.evaluate(([sel, text]) => {
  const all = [...document.querySelector('cleanfeed-ui').shadowRoot.querySelectorAll(sel)];
  (text ? all.find((b) => b.textContent.includes(text)) : all[0]).click();
}, [sel, text]);
/** Scroll each post into view long enough to count as seen. */
async function viewPosts(page, ids) {
  for (const id of ids) {
    await page.$eval('#' + id, (el) => el.scrollIntoView({ block: 'start' }));
    await sleep(1400);
  }
}

async function extensionTests() {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-'));
  const ctx = await chromium.launchPersistentContext(userDir, {
    channel: 'chromium',
    headless: true,
    viewport: { width: 900, height: 800 },
    args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
  });
  await route(ctx);
  const page = await ctx.newPage();

  // ---- 1. classification with default settings
  await page.goto('https://www.instagram.com/');
  await sleep(1800);
  let h = await hiddenMap(page);
  check('normal post visible', h['normal-a'] === '', JSON.stringify(h));
  check('video from an account you follow stays', h['followed-video'] === '', JSON.stringify(h));
  check('"Sponsored" post hidden', h['sponsored-en'] === 'sponsored');
  check('"Bersponsor" (Indonesian) post hidden', h['sponsored-id'] === 'sponsored');
  check('"Suggested reels" block hidden', h['suggested-reels'] !== '', h['suggested-reels']);
  check('"Suggested for you" post hidden', h['suggested-text'] === 'suggested');
  check('reel from an account you don\'t follow hidden', h['suggested-follow'] === 'suggested');
  check('"Suggested for you" accounts carousel hidden', h['suggested-accounts'] === 'accounts', h['suggested-accounts']);
  check('caption mentioning "Sponsored" NOT hidden', h['normal-b'] === '');
  check('ad added later (infinite scroll) hidden', h['late-ad'] === 'sponsored');
  check('Reels tab hidden', await page.$eval('#nav-reels', (a) => getComputedStyle(a).display === 'none'));
  const story = (page) => page.$$eval('.stories li', (ls) => Object.fromEntries(ls.map((l) => [l.id, l.getAttribute('data-cf-hidden') || ''])));
  let st = await story(page);
  check('your own story stays', st['story-own'] === '', JSON.stringify(st));
  check('new story stays', st['story-new'] === '' && st['story-ring-new'] === '' && st['story-later'] === '', JSON.stringify(st));
  check('watched story hidden (label)', st['story-seen'] === 'story-seen');
  check('watched story hidden (grey ring, no label)', st['story-ring-seen'] === 'story-seen');
  check('muted story hidden', st['story-muted'] === 'story-muted');
  await page.$eval('#story-later [role=button]', (b) => b.setAttribute('aria-label', 'Story by frank, seen'));
  await sleep(2500);
  st = await story(page);
  check('story hidden once you have watched it (no reload)', st['story-later'] === 'story-seen', JSON.stringify(st));
  check('no caught-up message while there are new posts', (await shadowText(page, '.cu, .cu-bar')) === null);

  // ---- 2. seen tracking
  await sleep(2000);
  await page.reload();
  await sleep(1500);
  h = await hiddenMap(page);
  check('post seen on previous visit is removed after reload', h['normal-a'] === 'seen', JSON.stringify(h));
  check('unseen post still visible', h['normal-b'] === '');

  // ---- 3. "you're all caught up"
  await viewPosts(page, ['followed-video', 'normal-b']);
  await sleep(1500);
  check('end-of-feed banner when everything left is already seen',
    ((await shadowText(page, '.cu-bar')) || '').includes('caught up'), await shadowText(page, '.cu-bar'));
  await sleep(1500);
  await page.reload();
  await sleep(4500);
  h = await hiddenMap(page);
  check('all seen posts removed on next visit', VISIBLE_POSTS.every((id) => h[id] === 'seen'), JSON.stringify(h));
  check('"You\'re all caught up" card shown', (await shadowText(page, '.cu h2')) === "You're all caught up");
  await page.screenshot({ path: path.join(shots, 'caught-up-desktop.png') });
  await shadowClick(page, '.cu button', 'Show posts');
  await sleep(600);
  h = await hiddenMap(page);
  check('"Show posts I\'ve seen" brings them back', VISIBLE_POSTS.every((id) => h[id] === ''), JSON.stringify(h));
  check('...and closes the card', (await shadowText(page, '.cu')) === null);
  check('...ads stay hidden', h['sponsored-en'] === 'sponsored');

  // ---- 4. popup
  const popup = await ctx.newPage();
  await popup.setViewportSize({ width: 360, height: 560 });
  await popup.goto(`chrome-extension://${extId}/popup/popup.html`);
  await popup.waitForSelector('.cf-site');
  await popup.screenshot({ path: path.join(shots, 'popup.png') });
  check('popup renders Instagram card', (await popup.textContent('.cf-site-name')) === 'Instagram');
  check('no time limit row (turned off in config)', (await popup.locator('.cf-row', { hasText: 'Daily time limit' }).count()) === 0);
  check('no seen-mode picker (seen posts are always removed)', (await popup.locator('select').count()) === 0);

  await page.reload();
  await sleep(1500);
  const rowToggle = (label) => popup.locator('.cf-row', { hasText: label }).locator('.cf-sw');
  await rowToggle('Hide suggested').click();
  await sleep(800);
  h = await hiddenMap(page);
  check('turning off "suggested" in popup shows them live', h['suggested-text'] === '' && h['suggested-accounts'] === '', JSON.stringify(h));
  await rowToggle('Hide suggested').click();
  await sleep(800);
  h = await hiddenMap(page);
  check('turning it back on hides them again', h['suggested-text'] === 'suggested');

  // Clear history -> posts come back on next load.
  await popup.locator('.cf-row', { hasText: 'Seen history' }).locator('button').click();
  await sleep(500);
  await page.reload();
  await sleep(1500);
  h = await hiddenMap(page);
  check('clearing seen history shows posts again', h['normal-a'] === '', JSON.stringify(h));

  // ---- 5. reels pages
  await page.goto('https://www.instagram.com/reel/REEL01/');
  await page.waitForURL('**/p/REEL01/', { timeout: 5000 }).catch(() => {});
  check('/reel/<code> opens as a normal post /p/<code>', page.url().endsWith('/p/REEL01/'), page.url());
  await page.goto('https://www.instagram.com/reels/');
  await sleep(1000);
  check('/reels/ player is blocked', (await shadowText(page, '.ov h2')) === 'Blocked by CleanFeed');

  await sleep(3500);
  const stats = await popup.evaluate(async () => (await chrome.storage.local.get('cleanfeed:stats:instagram'))['cleanfeed:stats:instagram']);
  check('stats are recorded', stats && stats.ads >= 3 && stats.suggested >= 3, JSON.stringify(stats));
  await ctx.close();
}

async function iphoneUserscriptTests() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 15'] });
  await route(ctx);
  await ctx.addInitScript({ content: fs.readFileSync(path.join(root, 'dist/cleanfeed.user.js'), 'utf8') });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('https://www.instagram.com/');
  await sleep(1800);
  let h = await hiddenMap(page);
  check('[iPhone] ads, suggested and suggested reels hidden; followed video stays',
    h['sponsored-en'] === 'sponsored' && h['suggested-follow'] === 'suggested' &&
    h['suggested-reels'] !== '' && h['suggested-accounts'] !== '' && h['followed-video'] === '', JSON.stringify(h));
  const stI = await page.$$eval('.stories li', (ls) => ls.filter((l) => !l.hasAttribute('data-cf-hidden')).map((l) => l.id));
  check('[iPhone] only your own and new stories remain', stI.join() === 'story-own,story-new,story-ring-new,story-later', stI.join());
  check('[iPhone] Reels tab in bottom bar hidden', await page.$eval('#nav-reels', (a) => getComputedStyle(a).display === 'none'));
  await page.screenshot({ path: path.join(shots, 'iphone-feed.png') });

  check('[iPhone] settings button shown', (await shadowText(page, '.fab')) === 'CF');
  await shadowClick(page, '.fab');
  await sleep(500);
  check('[iPhone] settings panel opens', (await shadowText(page, '.panel .cf-site-name')) === 'Instagram');
  check('[iPhone] no "hide settings button" option (no other way back on iOS)',
    !((await shadowText(page, '.panel')) || '').includes('floating'));
  await page.screenshot({ path: path.join(shots, 'iphone-settings.png') });
  await shadowClick(page, '.fab');

  await viewPosts(page, VISIBLE_POSTS);
  await sleep(2000);
  await page.reload();
  await sleep(4500);
  check('[iPhone] caught-up card after everything is seen', (await shadowText(page, '.cu h2')) === "You're all caught up");
  await page.screenshot({ path: path.join(shots, 'iphone-caught-up.png') });
  check('[iPhone] no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
}

await extensionTests();
await iphoneUserscriptTests();
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
