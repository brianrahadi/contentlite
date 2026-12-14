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
    else if (u.pathname === '/explore/') body = fixture('instagram-explore.html');
    else if (u.pathname.startsWith('/p/')) body = `<!DOCTYPE html><title>post</title><h1 id="post">Post ${u.pathname}</h1>`;
    else body = `<!DOCTYPE html><title>page</title><h1>${u.pathname}</h1>`;
    r.fulfill({ status: 200, contentType: 'text/html', body });
  });
  await ctx.route('https://m.youtube.com/**', (r) => {
    const u = new URL(r.request().url());
    const body = u.pathname === '/' ? fixture('youtube-mobile.html')
      : `<!DOCTYPE html><title>yt</title><h1 id="page">${u.pathname}${u.search}</h1>`;
    r.fulfill({ status: 200, contentType: 'text/html', body });
  });
  await ctx.route('https://x.com/**', (r) => {
    const u = new URL(r.request().url());
    const body = u.pathname === '/home' ? fixture('x-home.html')
      : u.pathname.startsWith('/explore') ? fixture('x-explore.html')
      : `<!DOCTYPE html><title>x</title><h1>${u.pathname}</h1>`;
    r.fulfill({ status: 200, contentType: 'text/html', body });
  });
}
const shown = (page, sel) => page.$eval(sel, (el) => {
  for (let n = el; n; n = n.parentElement) if (getComputedStyle(n).display === 'none') return false;
  return true;
});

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
  check('Threads post in feed hidden', h['threads-promo'] === 'threads', h['threads-promo']);
  check('"Open app" banner hidden', !(await shown(page, '#open-app-banner')));
  check('"Turn on notifications" pop-up dismissed with Not Now', await page.evaluate(() => window.__dismissed === true && !document.getElementById('notif-dialog')));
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
  await popup.setViewportSize({ width: 360, height: 760 });
  await popup.goto(`chrome-extension://${extId}/popup/popup.html`);
  await popup.waitForSelector('.cf-site');
  // Opened as a tab there's no "current site", so expand the Instagram card.
  const igCard = popup.locator('.cf-site', { hasText: 'Instagram' });
  if (!(await igCard.evaluate((c) => c.classList.contains('open')))) await igCard.locator('.cf-site-name').click();
  await popup.screenshot({ path: path.join(shots, 'popup.png') });
  check('popup lists Instagram, YouTube and X', (await popup.$$eval('.cf-site-name', (n) => n.map((x) => x.textContent).join())) === 'Instagram,YouTube,X (Twitter)');
  check('no time limit row (turned off in config)', (await popup.locator('.cf-row', { hasText: 'Daily time limit' }).count()) === 0);
  check('no seen-mode picker (seen posts are always removed)', (await popup.locator('select').count()) === 0);

  await page.reload();
  await sleep(1500);
  const rowToggle = (label) => igCard.locator('.cf-row', { hasText: label }).locator('.cf-sw');
  await rowToggle('Hide suggested').click();
  await sleep(800);
  h = await hiddenMap(page);
  check('turning off "suggested" in popup shows them live', h['suggested-text'] === '' && h['suggested-accounts'] === '', JSON.stringify(h));
  await rowToggle('Hide suggested').click();
  await sleep(800);
  h = await hiddenMap(page);
  check('turning it back on hides them again', h['suggested-text'] === 'suggested');

  // Clear history -> posts come back on next load.
  await igCard.locator('.cf-row', { hasText: 'Seen history' }).locator('button').click();
  await sleep(500);
  await page.reload();
  await sleep(1500);
  h = await hiddenMap(page);
  check('clearing seen history shows posts again', h['normal-a'] === '', JSON.stringify(h));

  // ---- 5. explore
  await page.goto('https://www.instagram.com/explore/');
  await sleep(1200);
  check('Explore grid hidden', !(await shown(page, 'a[href="/p/EXP001/"]')) && !(await shown(page, 'a[href="/reel/EXP005/"]')));
  check('Explore search box still there', await shown(page, '#search-input'));
  await page.screenshot({ path: path.join(shots, 'explore.png') });

  // ---- 6. reels pages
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

async function iphoneYouTubeAndX() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 15'] });
  await route(ctx);
  await ctx.addInitScript({ content: fs.readFileSync(path.join(root, 'dist/cleanfeed.user.js'), 'utf8') });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  // ---- YouTube
  await page.goto('https://m.youtube.com/');
  await sleep(1500);
  const yt = await page.$$eval('ytm-rich-item-renderer, ytm-reel-shelf-renderer, ytm-rich-section-renderer',
    (els) => Object.fromEntries(els.map((e) => [e.id, e.getAttribute('data-cf-hidden') || ''])));
  check('[YouTube] normal videos stay', yt['yt-normal'] === '' && yt['yt-normal-2'] === '', JSON.stringify(yt));
  check('[YouTube] feed ad hidden', yt['yt-ad'] === 'ad-slot');
  check('[YouTube] Shorts shelf + Shorts section hidden', yt['yt-shorts-shelf'] === 'shorts' && yt['yt-shorts-section'] === 'shorts');
  check('[YouTube] Shorts tab in bottom bar hidden', !(await shown(page, '#tab-shorts')) && await shown(page, '#tab-subs'));
  check('[YouTube] "Shorts" filter chip hidden', !(await shown(page, '#chip-shorts')));
  check('[YouTube] "Breaking news" + Playables shelves hidden', yt['yt-news'] === 'shelf' && yt['yt-playables'] === 'shelf', JSON.stringify(yt));
  check('[YouTube] other recommendation shelves stay', yt['yt-other-shelf'] === '');
  check('[YouTube] Premium promo bar hidden', !(await shown(page, '#yt-mealbar')));
  check('[YouTube] video ad: Skip pressed and muted', await page.evaluate(() => window.__skipped >= 1 && document.getElementById('vid').muted));
  await sleep(1500);
  check('[YouTube] sound restored after the ad', await page.evaluate(() => !document.getElementById('vid').muted));
  check('[YouTube] seen videos NOT hidden (you left that off)', yt['yt-normal'] === '');
  await page.screenshot({ path: path.join(shots, 'iphone-youtube.png') });
  await page.goto('https://m.youtube.com/shorts/SHORT00001');
  await page.waitForURL('**/watch?v=SHORT00001', { timeout: 5000 }).catch(() => {});
  check('[YouTube] /shorts/<id> opens in the normal player', page.url().endsWith('/watch?v=SHORT00001'), page.url());

  // ---- X
  const xh = () => page.$$eval('[data-testid="cellInnerDiv"]', (els) => Object.fromEntries(els.map((e) => [e.id, e.getAttribute('data-cf-hidden') || ''])));
  await page.goto('https://x.com/home');
  await sleep(1500);
  let x = await xh();
  check('[X] normal posts stay (incl. one that says "Ad" in its text)', x['x-normal-1'] === '' && x['x-normal-2'] === '', JSON.stringify(x));
  check('[X] promoted post hidden', x['x-ad'] === 'promoted');
  check('[X] switched from "For you" to Following', await page.evaluate(() =>
    window.__tab === 'tab-following' && document.getElementById('tab-following').getAttribute('aria-selected') === 'true'));
  check('[X] "For you" tab hidden, Following tab shown', !(await shown(page, '#tab-foryou')) && await shown(page, '#tab-following'));
  check('[X] timeline visible again after switching', !(await page.evaluate(() => document.documentElement.hasAttribute('data-cf-switching'))) && await shown(page, '#x-normal-1'));
  check('[X] "Who to follow" hidden', x['x-wtf-head'] === 'who-to-follow' && x['x-wtf-user'] === 'who-to-follow');
  check('[X] Premium + Grok promos hidden', !(await shown(page, '#x-premium')) && !(await shown(page, '#x-grok')));
  await page.screenshot({ path: path.join(shots, 'iphone-x.png') });
  await viewPosts(page, ['x-normal-1', 'x-normal-2']);
  await sleep(2000);
  await page.reload();
  await sleep(4500);
  x = await xh();
  check('[X] seen posts removed after reload', x['x-normal-1'] === 'seen' && x['x-normal-2'] === 'seen', JSON.stringify(x));
  check('[X] "You\'re all caught up" shown', (await shadowText(page, '.cu h2')) === "You're all caught up", await shadowText(page, '.cu h2'));

  await page.goto('https://x.com/explore');
  await sleep(1200);
  check('[X] Explore trends + tabs hidden', !(await shown(page, '#x-trends')) && !(await shown(page, '#x-tabs')));
  check('[X] Explore search box still there', await shown(page, '#x-search'));
  check('[YouTube/X] no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
}

await extensionTests();
await iphoneUserscriptTests();
await iphoneYouTubeAndX();
console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
