/*
 * CleanFeed adapter — X / Twitter (x.com, twitter.com).
 * X has no Reels, so this adapter simply doesn't declare the "shorts"
 * feature, and the settings screen won't show that toggle.
 */
(function (g) {
  'use strict';
  const CF = g.CleanFeed;
  const { dom } = CF;

  const WHO_TO_FOLLOW_RE = /^(Who to follow|Topics to follow|Discover more|Untuk diikuti|Siapa yang harus diikuti)$/i;

  function isPromoted(el) {
    const article = el.querySelector('article');
    if (!article) return false;
    if (dom.has(article, '[data-testid="placementTracking"] a[href*="/i/ads"], a[href*="ads.x.com"], a[href*="ads.twitter.com"]')) return true;
    // A lone "Ad" / "Promoted" label in the tweet header (not in the tweet text).
    return dom.leaves(article, 'span, div', 150).some((n) =>
      !n.closest('[data-testid="tweetText"]') && dom.isAdLabel(dom.text(n)));
  }

  CF.registerSite({
    id: 'twitter',
    name: 'X (Twitter)',
    hosts: ['x.com', 'twitter.com'],
    features: {
      ads: { label: 'Block ads & promoted posts' },
      suggested: { label: 'Hide "Who to follow", trends & Premium upsells' },
      seen: {},
    },

    itemSelector: 'div[data-testid="cellInnerDiv"]',

    isFeedPage: (loc) => loc.pathname === '/home',

    rules: [
      { id: 'promoted', feature: 'ads', test: isPromoted },
      {
        id: 'who-to-follow', feature: 'suggested',
        test: (el) => location.pathname === '/home' && (
          dom.has(el, '[data-testid="UserCell"], a[href^="/i/connect_people"], a[href^="/i/topics"]') ||
          dom.headingMatches(el, WHO_TO_FOLLOW_RE)),
      },
    ],

    css: {
      suggested: [
        'aside[aria-label="Who to follow"]',
        '[data-testid="sidebarColumn"] section:has([aria-label="Timeline: Trending now"])',
        '[data-testid="sidebarColumn"] div:has(> aside[aria-label="Subscribe to Premium"])',
        '[data-testid="super-upsell-UpsellCardRenderedNotifications"]',
      ],
    },

    getItemId(el) {
      const time = el.querySelector('a[href*="/status/"] time');
      const a = time ? time.closest('a') : el.querySelector('a[href*="/status/"]');
      const m = a && a.getAttribute('href').match(/\/status\/(\d+)/);
      return m ? 't:' + m[1] : null;
    },
  });
})(globalThis);
