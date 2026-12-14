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

  // ------------------------------------------------- Following only
  // Home has "For you" (algorithmic) and "Following" tabs. Hide "For you" and,
  // if X opens on it, switch to Following. While switching, the timeline is
  // hidden so no "For you" posts flash up.
  const FOR_YOU_RE = /^(For you|Untuk Anda|Untukmu|Para ti|Pour vous|Für dich|Per te)$/i;
  const FOLLOWING_RE = /^(Following|Mengikuti|Siguiendo|Abonnements|Folge ich|Seguiti)$/i;
  let lastSwitch = 0;

  function followingOnly(ctx) {
    const root = document.documentElement;
    if (!ctx.on('forYou') || location.pathname !== '/home') { root.removeAttribute('data-cf-switching'); return; }
    const list = document.querySelector('[data-testid="primaryColumn"] [role="tablist"]') || document.querySelector('[role="tablist"]');
    const tabs = list ? Array.from(list.querySelectorAll('[role="tab"]')) : [];
    if (tabs.length < 2) return;
    // Match by name; X always lists "For you" first and "Following" second.
    const forYou = tabs.find((t) => FOR_YOU_RE.test(dom.text(t))) || tabs[0];
    const following = tabs.find((t) => FOLLOWING_RE.test(dom.text(t))) || tabs[1];
    if (forYou === following) return;
    const item = forYou.closest('[role="presentation"]') || forYou;
    if (!item.hasAttribute('data-cf-hidden')) item.setAttribute('data-cf-hidden', 'forYou');
    if (forYou.getAttribute('aria-selected') === 'true') {
      root.setAttribute('data-cf-switching', '');
      // Only tap once the page has finished loading (before that, the tab is a
      // plain link and tapping it would reload Home), at most once a second,
      // and give up after 3 tries in 30s so we can never loop.
      if (document.readyState !== 'complete' || Date.now() - lastSwitch < 1000) return;
      let tries = [];
      try { tries = JSON.parse(sessionStorage.getItem('cleanfeed:x-switch') || '[]'); } catch (_) {}
      tries = tries.filter((t) => Date.now() - t < 30000);
      if (tries.length >= 3) { root.removeAttribute('data-cf-switching'); return; }
      tries.push(Date.now());
      try { sessionStorage.setItem('cleanfeed:x-switch', JSON.stringify(tries)); } catch (_) {}
      lastSwitch = Date.now();
      following.click();
    } else {
      root.removeAttribute('data-cf-switching');
    }
  }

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
      forYou: { label: 'Hide "For you" (Home shows Following only)' },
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
      // Only while switching away from "For you" (see followingOnly).
      forYou: ['html[data-cf-switching] [data-testid="primaryColumn"] section',
        'html[data-cf-switching] [data-testid="primaryColumn"] [data-testid="cellInnerDiv"]'],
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

    caughtUpText: "You've seen all the new posts from people you follow.",

    onTick: followingOnly,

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
      followingOnly(ctx);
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
