/*
 * CleanFeed adapter — YouTube (www.youtube.com and m.youtube.com).
 * Shorts links are rewritten to the normal player, ad slots are removed,
 * and video ads are muted, sped through and skipped as soon as possible.
 */
(function (g) {
  'use strict';
  const CF = g.CleanFeed;
  const { dom } = CF;

  const AD_SEL = [
    'ytd-ad-slot-renderer', 'ytd-in-feed-ad-layout-renderer', 'ytd-promoted-sparkles-web-renderer',
    'ytd-promoted-video-renderer', 'ytd-display-ad-renderer', 'ytd-search-pyv-renderer',
    'ytm-promoted-sparkles-web-renderer', 'ytm-companion-ad-renderer', 'ad-slot-renderer',
  ].join(',');

  const SHORTS_SEL = [
    'a[href^="/shorts/"]', 'ytd-reel-shelf-renderer', 'ytd-rich-shelf-renderer[is-shorts]',
    'ytm-reel-shelf-renderer', 'ytm-shorts-lockup-view-model', 'ytm-shorts-lockup-view-model-v2',
    'ytd-reel-item-renderer',
  ].join(',');

  const WATCHED_SEL = [
    'ytd-thumbnail-overlay-resume-playback-renderer', 'yt-thumbnail-overlay-progress-bar-view-model',
    'ytm-thumbnail-overlay-resume-playback-renderer', '.ytThumbnailOverlayProgressBarHostWatchedProgressBarSegment',
  ].join(',');

  const player = { inAd: false, muted: false, rate: 1, counted: false };

  CF.registerSite({
    id: 'youtube',
    name: 'YouTube',
    hosts: ['youtube.com'],
    features: {
      ads: { label: 'Block ads (feed, sidebar & skip video ads)' },
      shorts: { label: 'Hide Shorts' },
      suggested: { label: 'Hide home shelves (news, trending, playables…)' },
      seen: { label: 'Hide videos you have already seen or watched' },
    },

    itemSelector: [
      'ytd-rich-item-renderer', 'ytd-video-renderer', 'ytd-compact-video-renderer', 'ytd-grid-video-renderer',
      'ytd-reel-shelf-renderer', 'ytd-rich-section-renderer', 'ytd-ad-slot-renderer', 'yt-lockup-view-model',
      'ytm-rich-item-renderer', 'ytm-video-with-context-renderer', 'ytm-compact-video-renderer',
      'ytm-reel-shelf-renderer', 'ytm-rich-section-renderer', 'ytm-item-section-renderer',
    ].join(','),

    isFeedPage: (loc) => loc.pathname === '/' || loc.pathname === '/feed/subscriptions',

    rules: [
      { id: 'ad-slot', feature: 'ads', test: (el) => el.matches(AD_SEL) || dom.has(el, AD_SEL) },
      { id: 'shorts', feature: 'shorts', test: (el) => el.matches(SHORTS_SEL) || dom.has(el, SHORTS_SEL) },
      {
        id: 'shelf', feature: 'suggested',
        test: (el) => /^yt[dm]-rich-section-renderer$/i.test(el.tagName) && location.pathname === '/',
      },
    ],

    css: {
      ads: [
        '#masthead-ad', 'ytd-banner-promo-renderer', '#player-ads', 'ytd-merch-shelf-renderer',
        'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-ads"]',
        '.ytp-ad-overlay-container', '.ytp-ad-overlay-slot', 'ytd-statement-banner-renderer',
        'ytm-promoted-sparkles-web-renderer', 'ytm-companion-slot',
      ],
      shorts: [
        'ytd-guide-entry-renderer:has(a[title="Shorts"])',
        'ytd-mini-guide-entry-renderer[aria-label="Shorts"]',
        'yt-chip-cloud-chip-renderer:has(yt-formatted-string[title="Shorts"])',
        'ytm-pivot-bar-item-renderer:has(.pivot-shorts)',
        'yt-tab-shape[tab-title="Shorts"]',
      ],
    },

    blockedPaths: [
      // Open Shorts in the regular player (no endless swipe feed).
      { feature: 'shorts', match: /^\/shorts\/([\w-]{6,})/, redirect: (m) => '/watch?v=' + m[1] },
    ],

    getItemId(el) {
      const a = el.querySelector('a[href*="watch?v="]');
      const m = a && a.getAttribute('href').match(/[?&]v=([\w-]{6,})/);
      return m ? 'v:' + m[1] : null;
    },

    isWatched: (el) => dom.has(el, WATCHED_SEL),

    // Video ads inside the player.
    onTick(ctx) {
      if (!ctx.on('ads')) return;
      const p = document.querySelector('.html5-video-player, #movie_player');
      const video = p && p.querySelector('video');
      if (!video) return;
      const adShowing = p.classList.contains('ad-showing') || p.classList.contains('ad-interrupting');
      if (adShowing) {
        if (!player.inAd) {
          player.inAd = true;
          player.muted = video.muted;
          player.rate = video.playbackRate || 1;
          ctx.count('ads');
        }
        video.muted = true;
        try { video.playbackRate = 16; } catch (_) {}
        const skip = document.querySelector('.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, button[id^="skip-button"]');
        if (skip) skip.click();
      } else if (player.inAd) {
        player.inAd = false;
        video.muted = player.muted;
        try { video.playbackRate = player.rate; } catch (_) {}
      }
    },
  });
})(globalThis);
