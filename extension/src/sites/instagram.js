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
    },

    itemSelector: 'article',

    isFeedPage: (loc) => loc.pathname === '/',

    rules: [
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

    caughtUpText: "You've seen all the new posts from people you follow.",

    // "Suggested for you" account carousels (feed) and the desktop sidebar list.
    onScan(ctx) {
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
