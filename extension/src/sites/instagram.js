/*
 * CleanFeed adapter — Instagram (www.instagram.com, desktop and iPhone/Android
 * mobile web).
 * Videos from accounts you follow stay in the feed (Instagram calls every
 * video a Reel). "Hide Reels" removes the Reels tab, the Reels player and
 * suggested-Reels blocks; Reels from accounts you don't follow are caught by
 * "Hide suggested".
 */
(function (g) {
  'use strict';
  const CF = g.CleanFeed;
  const { dom } = CF;

  const CODE_RE = /\/(?:p|reel|tv)\/([\w-]{5,})/;
  const SUGGESTED_RE = /^(Suggested for you|Suggested posts|Suggested reels|Disarankan untuk Anda|Postingan yang disarankan|Reels yang disarankan)$/i;
  const SUGGESTED_REELS_RE = /^(Suggested reels|Reels for you|Reels yang disarankan|Reels untuk Anda)$/i;
  const SUGGESTED_ACCOUNTS_RE = /^(Suggested for you|Suggestions for you|Disarankan untuk Anda|Saran untuk Anda)$/i;
  const FOLLOW_RE = /^(Follow|Ikuti)$/i;
  const THREADS_LINK = 'a[href*="threads.net"], a[href*="threads.com"]';
  const OPEN_APP_RE = /^(Open app|Open the app|Open in app|Use the app|Get the app|Get app|Switch to the app|Open Instagram|Use app|Buka aplikasi|Buka di aplikasi|Gunakan aplikasi|Dapatkan aplikasi)$/i;
  const APP_STORE_LINK = 'a[href*="apps.apple.com"], a[href*="itunes.apple.com"], a[href*="play.google.com"], a[href^="https://www.instagram.com/download"]';
  const NAG_RE = /(turn on notifications|save your login info|save login info|add instagram to your home screen|get the full experience|aktifkan notifikasi|simpan info login)/i;
  const NOT_NOW_RE = /^(not now|lain kali|nanti saja|bukan sekarang|cancel|batal)$/i;

  // ------------------------------------------------------------- stories
  // Instagram labels story buttons like "Story by alice, not seen" / "…, seen".
  const STORY_LABEL_RE = /\b(stor(y|ies)|cerita)\b/i;
  const NOT_SEEN_RE = /\b(not seen|unseen|belum dilihat)\b/i;
  const SEEN_RE = /\b(seen|viewed|dilihat|sudah dilihat)\b/i;
  const MUTED_RE = /\b(muted|dibisukan)\b/i;
  const OWN_STORY_RE = /\b(your story|cerita anda|cerita kamu)\b/i;
  const storyChecked = new WeakMap(); // item -> { t: last check time, known: state was readable }

  /**
   * The ring around a story avatar is drawn on a <canvas>: colourful
   * (gradient / green) = new, grey = watched. Returns 'unseen' | 'seen' | null.
   */
  function ringState(item) {
    for (const c of item.querySelectorAll('canvas')) {
      if (!c.width || !c.height) continue;
      let data;
      try { data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; } catch (_) { continue; }
      let opaque = 0, colourful = 0;
      for (let i = 0; i < data.length; i += 16) { // sample every 4th pixel
        if (data[i + 3] < 128) continue;
        opaque++;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        if (max > 40 && (max - min) / max > 0.35) colourful++;
      }
      if (opaque < 20) continue;
      if (colourful / opaque > 0.3) return 'unseen';
      if (colourful / opaque < 0.05) return 'seen';
    }
    return null;
  }

  const faded = (el) => {
    for (let n = el, i = 0; n && i < 4; n = n.firstElementChild, i++) {
      if (parseFloat(getComputedStyle(n).opacity) <= 0.6) return true;
    }
    return false;
  };

  function hideWatchedStories(ctx) {
    const now = Date.now();
    const seenItems = new Set();
    const candidates = document.querySelectorAll(
      'a[href^="/stories/"], button[aria-label], div[role="button"][aria-label], [role="menuitem"][aria-label]');
    for (const el of candidates) {
      const label = el.getAttribute('aria-label') || '';
      const isStory = el.matches('a[href^="/stories/"]') || STORY_LABEL_RE.test(label);
      if (!isStory || el.closest('article') || el.closest('[data-cf-hidden]')) continue;
      if (/\/stories\/highlights\//.test(el.getAttribute('href') || '')) continue;
      const item = el.closest('li') || el;
      if (seenItems.has(item)) continue;
      seenItems.add(item);
      if (OWN_STORY_RE.test(label) || OWN_STORY_RE.test(dom.text(item))) continue;
      // Re-check every 1.5s (a story can become "watched"); sooner while the
      // ring hasn't been drawn yet and the state is still unknown.
      const last = storyChecked.get(item);
      if (last && now - last.t < (last.known ? 1500 : 300)) continue;

      let why = null, known = true;
      if (MUTED_RE.test(label) || faded(item)) why = 'story-muted';
      else if (NOT_SEEN_RE.test(label)) why = null;
      else if (SEEN_RE.test(label)) why = 'story-seen';
      else {
        const ring = ringState(item);
        if (ring === 'seen') why = 'story-seen';
        known = ring !== null;
      }
      storyChecked.set(item, { t: now, known });
      if (why) ctx.hide(item, 'stories', why);
    }
  }

  /** The part of an <article> above the media: avatar, username, labels. */
  const headerOf = (el) => el.querySelector('header') || el.firstElementChild || el;

  CF.registerSite({
    id: 'instagram',
    name: 'Instagram',
    hosts: ['instagram.com'],
    features: {
      ads: {},
      shorts: { label: 'Hide Reels (tab, Reels player & suggested Reels)' },
      suggested: { label: 'Hide suggested posts, Reels & accounts', default: true },
      seen: {},
      stories: {},
      explore: {},
      promos: { label: 'Hide Threads & promos ("open the app", nag pop-ups)' },
    },

    itemSelector: 'article',

    isFeedPage: (loc) => loc.pathname === '/',

    rules: [
      {
        // Threads posts / "Discover more on Threads" blocks pushed into the feed.
        id: 'threads', feature: 'promos',
        test: (el) => dom.has(el, THREADS_LINK) || dom.leaves(el, 'span, div', 60).some((n) => /^(threads|more on threads|discover more on threads)$/i.test(dom.text(n))),
      },
      {
        id: 'sponsored', feature: 'ads',
        test: (el) => {
          if (dom.has(el, 'a[href*="/ads/"], a[href*="l.instagram.com"][href*="utm_medium=paid"]')) return true;
          return dom.leaves(headerOf(el), 'span, a, div', 60).some((n) => dom.isAdLabel(dom.text(n)));
        },
      },
      {
        id: 'suggested', feature: 'suggested',
        test: (el) => {
          const head = headerOf(el);
          if (dom.leaves(el, 'span, div', 120).some((n) => SUGGESTED_RE.test(dom.text(n)))) return true;
          // A "Follow" button next to the username = an account you don't follow.
          return Array.from(head.querySelectorAll('button, div[role="button"]')).some((b) => FOLLOW_RE.test(dom.text(b)));
        },
      },
      {
        // Blocks of Reels pushed into the feed. A followed account's video is left alone.
        id: 'reels', feature: 'shorts',
        test: (el) => dom.leaves(el, 'span, div, h2, h3', 80).some((n) => SUGGESTED_REELS_RE.test(dom.text(n))),
      },
    ],

    // Explore: hide the grid of recommended posts on /explore/ only. The search
    // box stays, and search results / hashtag / place pages are untouched.
    pageCss: [
      {
        feature: 'explore', match: /^\/explore\/?$/,
        selectors: [
          'main a[href^="/p/"]', 'main a[href^="/reel/"]',
          'main div:has(> a[href^="/p/"])', 'main div:has(> a[href^="/reel/"])',
          'main [data-visualcompletion="loading-state"]', 'main [role="progressbar"]',
        ],
      },
    ],

    caughtUpText: "You've seen all the new posts from people you follow.",

    // "Suggested for you" account carousels (feed) and the desktop sidebar list.
    onScan(ctx) {
      if (ctx.on('stories')) hideWatchedStories(ctx);
      if (ctx.on('promos')) {
        dom.hideBanners(ctx, 'promos', OPEN_APP_RE, APP_STORE_LINK + ', ' + THREADS_LINK);
        dom.dismissDialogs(NAG_RE, NOT_NOW_RE);
        // Full-page "Save your login info?" screen after logging in.
        if (/^\/accounts\/onetap/.test(location.pathname)) {
          const b = Array.from(document.querySelectorAll('button, [role="button"]')).find((x) => NOT_NOW_RE.test(dom.text(x)));
          if (b && !b.__cfClicked) { b.__cfClicked = true; b.click(); }
        }
      }
      if (!ctx.on('suggested')) return;
      const main = document.querySelector('main') || document.body;
      for (const a of document.querySelectorAll('a[href^="/explore/people"]')) {
        if (a.closest('[data-cf-hidden]')) continue;
        // Climb to the smallest box holding both the "Suggested for you"
        // heading and the account cards (which have Follow buttons).
        const hasHeading = (n) => dom.leaves(n, 'span, div, h4', 80).some((x) => SUGGESTED_ACCOUNTS_RE.test(dom.text(x)));
        const hasFollow = (n) => Array.from(n.querySelectorAll('button, div[role="button"]')).some((b) => FOLLOW_RE.test(dom.text(b)));
        const tooBig = (n) => !n || n === document.body || n.contains(main) || n.querySelector('article') || dom.text(n).length > 3000;
        let box = a.parentElement;
        while (!tooBig(box) && !(hasHeading(box) && hasFollow(box))) box = box.parentElement;
        if (tooBig(box)) continue;
        ctx.hide(box, 'suggested', 'accounts');
      }
    },

    css: {
      shorts: [
        'a[href="/reels/"]',
        'div:has(> span > div > a[href="/reels/"])',
      ],
    },

    blockedPaths: [
      // Open single reels as normal posts instead of the endless reels player.
      { feature: 'shorts', match: /^\/reels?\/([\w-]{5,})/, redirect: (m) => '/p/' + m[1] + '/' },
      { feature: 'shorts', match: /^\/reels\/?($|\?)/, home: '/', what: 'Reels' },
    ],

    getItemId(el) {
      for (const a of el.querySelectorAll('a[href]')) {
        const m = a.getAttribute('href').match(CODE_RE);
        if (m) return 'p:' + m[1];
      }
      return null;
    },
  });
})(globalThis);
