# CleanFeed

A free, private feed cleaner for **Instagram, YouTube and X**, made for **iPhone** (Safari) and also usable on desktop.

### Instagram

- **No ads.** Removes "Sponsored" posts, including localised labels such as *Bersponsor*.
- **No Reels.** Hides the Reels tab, the endless Reels player and "Suggested reels" blocks. **Videos from people you follow stay.** Opening a single Reel shows it as a normal post.
- **No suggestions.** Hides suggested posts, Reels from accounts you don't follow, and "Suggested for you" account lists.
- **Watched and muted stories are removed** from the stories tray. New stories and your own stay.
- **Seen posts are removed.** A post counts as seen once at least half of it has been on screen for about a second. Next time you open the feed it's gone.
- **Explore is switched off.** The grid is hidden, but search, search results and hashtag pages still work.
- **No Threads or promos.** Removes Threads posts and links and "Open the app" banners, and dismisses "Turn on notifications" / "Save login info" pop-ups.
- **"You're all caught up."** When you've seen everything, you get a clear message instead of an empty or endless feed. You can tap *Check for new posts* or *Show posts I've seen*.
### YouTube (m.youtube.com)
- **No ads.** Removes ads in the feed and search. Video ads are muted, skipped to the end, and the Skip button is pressed for you.
- **No Shorts.** Removes Shorts shelves, the Shorts tab and the Shorts filter chip. Shorts links open in the normal player.
- **No promos.** Hides "Open app" banners and YouTube Premium pop-ups.
- **No news or Playables shelves** on Home. Other recommendations stay.
- Off by default, with a switch in settings: hiding videos you've already seen.

### X / Twitter (x.com)
- **No "For you".** The algorithmic tab is hidden and Home always opens on **Following**.
- **No ads or suggestions.** Removes promoted posts, "Who to follow", topics and trends.
- **Seen posts are removed** from Home, with the same "You're all caught up" screen.
- **Explore is switched off.** Trends and tabs are hidden, but search still works.
- **No promos.** Hides Premium, Grok and "open the app" prompts.

Everything **stays on your device**. There is no server, account or tracking.

The design is reusable: one generic engine plus a small adapter file per site. See [Adding / enabling sites](#adding--enabling-sites).

## How it works (and why it's not a plain website)

A website can't change instagram.com, and nothing can change the Instagram **app**. So CleanFeed runs inside your browser when you visit **instagram.com**, the same trick apps like SocialLite use. The same code is built two ways:

| Build | Use it on | File |
|---|---|---|
| Userscript | **iPhone / iPad** (Safari + the free *Userscripts* app), and any desktop browser with Tampermonkey/Violentmonkey | `dist/cleanfeed.user.js` |
| Browser extension | Chrome, Edge, Brave, Firefox (desktop + Android) | `extension/` or `dist/cleanfeed-extension.zip` |

## Install on iPhone

1. Install **Userscripts** from the App Store. It's free and open source, by Justin Wasack.
2. Open the Userscripts app and pick a folder for your scripts, for example *iCloud Drive › Userscripts*.
3. In Safari, open https://raw.githubusercontent.com/brianrahadi/contentlite/main/dist/cleanfeed.user.js, tap the **Userscripts** icon in the address bar, then **Install**. (Or copy the file into the folder with the Files app.) Updates come from the same link.
4. Go to **Settings › Apps › Safari › Extensions › Userscripts**. Turn it on and set **instagram.com** to *Allow*.
5. Do the same for **youtube.com** and **x.com**: open each in Safari, tap **aA** › **Userscripts** › **Always Allow on This Website**.
6. Open **instagram.com** in Safari and log in. You'll see a small green **CF** button above the bottom bar; tap it for settings.

Tips:
- Use Instagram, YouTube and X in **Safari tabs**, not their apps. Safari extensions don't run inside the app or in Home Screen web apps. Adding instagram.com to your Safari Favourites makes it one tap away.
- You can delete the Instagram app, or move it off your Home Screen, so you're not tempted back into Reels.

## Install on a computer

Build first (needs Node 18+): `node scripts/build.mjs`

- **Chrome / Edge / Brave**: open `chrome://extensions`, turn on Developer mode, click *Load unpacked*, and pick the `extension/` folder. Click the toolbar icon for settings.
- **Firefox**: open `about:debugging#/runtime/this-firefox`, click *Load Temporary Add-on*, and pick `extension/manifest.json`.
- **Any browser with Tampermonkey/Violentmonkey**: open `dist/cleanfeed.user.js`.

## Project layout

```
cleanfeed.config.json     which sites to ship  ← edit this
scripts/build.mjs         builds manifest, bundle, userscript, zip
extension/
  src/core/registry.js    site registry + generic feature list
  src/core/engine.js      watches the page, hides items, seen tracking, blocked pages, time limit
  src/core/dom.js         helpers (multi-language "Sponsored" detection, hashing…)
  src/core/storage.js     chrome.storage / GM storage / localStorage, picked automatically
  src/core/settings.js    settings, seen history, stats, usage
  src/core/ui.js          settings screen (popup + in-page panel), overlays
  src/sites/*.js          one adapter per site
  src/content.js          entry point
  popup/                  toolbar popup
test/                     end-to-end test with fixture pages
```

## Adding / enabling sites

**Choose sites:** list them in `cleanfeed.config.json`, then rebuild:

```json
{ "sites": ["instagram", "youtube", "twitter"], "timeLimit": false }
```

(`"timeLimit": true` brings back an optional daily time limit per site.)

- **YouTube**: hides ad slots, mutes/skips/fast-forwards video ads, hides Shorts (`/shorts/<id>` opens in the normal player), hides home shelves, and hides seen/watched videos.
- **X**: hides promoted posts, "Who to follow", trends and Premium upsells, and posts you've seen on /home.

**Add a new site:** create `extension/src/sites/<id>.js`:

```js
CleanFeed.registerSite({
  id: 'example', name: 'Example', hosts: ['example.com'],
  features: { ads: {}, shorts: { label: 'Hide clips' }, seen: {} },   // only what the site needs
  itemSelector: 'article',                                             // one post in the feed
  isFeedPage: (loc) => loc.pathname === '/',
  rules: [
    { id: 'sponsored', feature: 'ads', test: (el, { dom }) => dom.leaves(el, 'span').some(n => dom.isAdLabel(dom.text(n))) },
    { id: 'clips', feature: 'shorts', test: (el, { dom }) => dom.has(el, 'a[href*="/clip/"]') },
  ],
  css: { shorts: ['a[href="/clips"]'] },                               // always hide these page parts
  blockedPaths: [{ feature: 'shorts', match: /^\/clips/, what: 'Clips' }],
  getItemId: (el) => el.querySelector('a[href*="/post/"]')?.getAttribute('href') || null,
});
```

Add the id to `cleanfeed.config.json` and rebuild. The settings screen, stats, seen history, time limit and permissions all follow automatically.

## Testing

```bash
node scripts/build.mjs && node test/run.mjs
```

The test loads the real extension in Chromium and serves pages that mimic Instagram's markup. It then runs the userscript build in an emulated iPhone. It covers:
- ads, including the "Sponsored"-in-caption false positive and ads added by infinite scroll
- followed videos staying while suggested Reels and accounts go
- seen posts being removed across reloads
- the caught-up card and banner, and "Show posts I've seen"
- live settings changes and clearing history
- the reel redirect and the `/reels/` block
- the iPhone settings button and panel

## Maintenance note

Instagram changes its page structure from time to time. CleanFeed avoids Instagram's scrambled CSS class names and relies on links, ARIA labels and visible text, which change less often. If something slips through, the fix is usually one line in `extension/src/sites/instagram.js`.
