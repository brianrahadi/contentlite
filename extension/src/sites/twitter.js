/*
 * CleanFeed adapter — X / Twitter (x.com, twitter.com). Built for mobile x.com
 * in iPhone Safari; the same markup is used on desktop.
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
      suggested: { label: 'Hide "Who to follow", topics & trends', default: true },
      seen: { label: 'Hide posts you have already seen (Home)' },
      explore: { label: 'Hide Explore / trending (search still works)' },
      promos: { label: 'Hide Premium, Grok & "open the app" promos' },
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
      ],
      promos: [
        '[data-testid="sidebarColumn"] div:has(> aside[aria-label="Subscribe to Premium"])',
        'aside[aria-label="Subscribe to Premium"]',
        '[data-testid="super-upsell-UpsellCardRenderedNotifications"]',
        'a[href="/i/premium_sign_up"]', 'a[href="/i/verified-choose"]', 'a[href^="/i/premium"]',
        'a[href="/i/grok"]', 'a[href^="/i/grok"]', '[data-testid="GrokDrawer"]',
        'a[href="/i/verified-orgs-signup"]', 'a[href="/jobs"]',
        '[role="navigation"] a[aria-label="Grok"]', '[role="navigation"] a[aria-label="Premium"]',
      ],
    },

    caughtUpText: "You've seen all the new posts on your timeline.",

    // Explore: keep the search box (and /search results), hide tabs + trends.
    pageCss: [
      {
        feature: 'explore', match: /^\/explore(\/|$)/,
        selectors: [
          '[data-testid="primaryColumn"] [role="tablist"]',
          '[data-testid="primaryColumn"] section',
          '[data-testid="primaryColumn"] [aria-label^="Timeline: Explore"]',
          '[data-testid="primaryColumn"] [aria-label^="Timeline: Trending"]',
        ],
      },
    ],

    onScan(ctx) {
      if (!ctx.on('promos')) return;
      dom.hideBanners(ctx, 'promos', /^(Open app|Open in app|Get the app|Use the app|Buka aplikasi)$/i,
        'a[href*="apps.apple.com"], a[href*="itunes.apple.com"]');
      dom.dismissDialogs(/(turn on notifications|subscribe to premium|get verified|upgrade to premium|try premium|aktifkan notifikasi)/i,
        /^(not now|maybe later|no thanks|lain kali|nanti saja)$/i);
    },

    getItemId(el) {
      const time = el.querySelector('a[href*="/status/"] time');
      const a = time ? time.closest('a') : el.querySelector('a[href*="/status/"]');
      const m = a && a.getAttribute('href').match(/\/status\/(\d+)/);
      return m ? 't:' + m[1] : null;
    },
  });
})(globalThis);
