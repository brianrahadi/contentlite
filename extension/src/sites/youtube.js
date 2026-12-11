/*
 * CleanFeed adapter — YouTube. Built for m.youtube.com (iPhone Safari), and
 * also covers desktop www.youtube.com.
 * Shorts links are rewritten to the normal player, ad slots are removed,
 * and video ads are muted, skipped to the end, and the Skip button pressed.
 */
(function (g) {
  'use strict';
  const CF = g.CleanFeed;
  const { dom } = CF;

  const AD_SEL = [
    'ytd-ad-slot-renderer', 'ytd-in-feed-ad-layout-renderer', 'ytd-promoted-sparkles-web-renderer',
    'ytd-promoted-video-renderer', 'ytd-display-ad-renderer', 'ytd-search-pyv-renderer',
    'ytm-promoted-sparkles-web-renderer', 'ytm-companion-ad-renderer', 'ad-slot-renderer',
    'ytm-promoted-video-renderer', 'ytm-display-ad-renderer', 'ytm-promoted-sparkles-text-search-renderer',
    'ytm-in-feed-ad-layout-renderer',
  ].join(',');
  const SHELF_TITLE_RE = /^(Breaking news|Top news|Latest news|News|Playables|YouTube Playables|Berita terkini|Berita utama|Berita terbaru)$/i;
  const PLAYABLES_LINK = 'a[href^="/playables"], a[href*="/gaming/games"]';
  const OPEN_APP_RE = /^(Open App|Open the app|Open in app|Open YouTube|Buka aplikasi|Buka Aplikasi)$/i;
  const NAG_RE = /(try youtube premium|get youtube premium|youtube premium.*(free|trial)|coba youtube premium|open the youtube app)/i;
  const NOT_NOW_RE = /^(not now|no thanks|skip trial|dismiss|lain kali|tidak, terima kasih|nanti saja)$/i;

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
      ads: { label: 'Block ads (feed, search & skip video ads)' },
      shorts: { label: 'Hide Shorts (Shorts links open in the normal player)' },
      promos: { label: 'Hide promos ("open the app", Premium pop-ups)' },
      suggested: { label: 'Hide news & Playables (games) shelves', default: true },
      seen: { label: 'Hide videos you have already seen or watched', default: false },
    },

    itemSelector: [
      'ytd-rich-item-renderer', 'ytd-video-renderer', 'ytd-compact-video-renderer', 'ytd-grid-video-renderer',
      'ytd-reel-shelf-renderer', 'ytd-rich-section-renderer', 'ytd-ad-slot-renderer', 'yt-lockup-view-model',
      'ytm-rich-item-renderer', 'ytm-video-with-context-renderer', 'ytm-compact-video-renderer',
      'ytm-reel-shelf-renderer', 'ytm-rich-section-renderer', 'ytm-shorts-lockup-view-model',
      'ytm-shorts-lockup-view-model-v2', 'ytm-promoted-sparkles-web-renderer', 'ad-slot-renderer',
      'ytm-shelf-renderer', 'ytd-shelf-renderer', 'ytm-rich-shelf-renderer', 'ytd-rich-shelf-renderer',
    ].join(','),

    isFeedPage: (loc) => loc.pathname === '/' || loc.pathname === '/feed/subscriptions',

    rules: [
      { id: 'ad-slot', feature: 'ads', test: (el) => el.matches(AD_SEL) || dom.has(el, AD_SEL) },
      { id: 'shorts', feature: 'shorts', test: (el) => el.matches(SHORTS_SEL) || dom.has(el, SHORTS_SEL) },
      {
        // Only the news and Playables (games) shelves; other recommendations stay.
        id: 'shelf', feature: 'suggested',
        test: (el) => /^yt[dm]-(rich-section|shelf|rich-shelf)-renderer$/i.test(el.tagName) &&
          (dom.has(el, PLAYABLES_LINK) || dom.headingMatches(el, SHELF_TITLE_RE) ||
           dom.leaves(el, 'span, yt-formatted-string, div', 40).slice(0, 12).some((n) => SHELF_TITLE_RE.test(dom.text(n)))),
      },
    ],

    css: {
      ads: [
        '#masthead-ad', 'ytd-banner-promo-renderer', '#player-ads', 'ytd-merch-shelf-renderer',
        'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-ads"]',
        '.ytp-ad-overlay-container', '.ytp-ad-overlay-slot', 'ytd-statement-banner-renderer',
        'ytm-promoted-sparkles-web-renderer', 'ytm-companion-slot', 'ytm-companion-ad-renderer',
        '.ytp-ad-image-overlay', '.ytp-ad-text-overlay', 'ytm-promoted-sparkles-text-search-renderer',
      ],
      shorts: [
        'ytd-guide-entry-renderer:has(a[title="Shorts"])',
        'ytd-mini-guide-entry-renderer[aria-label="Shorts"]',
        'yt-chip-cloud-chip-renderer:has(yt-formatted-string[title="Shorts"])',
        'ytm-pivot-bar-item-renderer:has(.pivot-shorts)',
        'ytm-pivot-bar-item-renderer:has([class*="pivot-shorts"])',
        'ytm-pivot-bar-item-renderer:has(a[href="/shorts"])',
        'ytm-pivot-bar-item-renderer:has(a[href^="/shorts/"])',
        'yt-tab-shape[tab-title="Shorts"]',
      ],
      promos: [
        'ytm-mealbar-promo-renderer', 'ytd-mealbar-promo-renderer',
        'ytm-statement-banner-renderer', 'ytd-statement-banner-renderer',
        'ytm-upsell-dialog-renderer', 'ytd-banner-promo-renderer',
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

    onScan(ctx) {
      // "Shorts" filter chips (home, search) — matched by text.
      if (ctx.on('shorts')) {
        for (const c of document.querySelectorAll('ytm-chip-cloud-chip-renderer, yt-chip-cloud-chip-renderer, chip-shape, ytm-search-filter-chip-renderer')) {
          if (/^shorts$/i.test(dom.text(c)) && !c.closest('[data-cf-hidden]')) ctx.hide(c, 'shorts', 'chip');
        }
      }
      if (ctx.on('promos')) {
        dom.hideBanners(ctx, 'promos', OPEN_APP_RE, 'a[href*="apps.apple.com"], a[href*="itunes.apple.com"]');
        dom.dismissDialogs(NAG_RE, NOT_NOW_RE);
      }
    },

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
        // iPhone Safari caps the playback rate, so also jump to the end of the ad.
        if (isFinite(video.duration) && video.duration > 0 && video.currentTime < video.duration - 0.3) {
          try { video.currentTime = video.duration - 0.1; } catch (_) {}
        }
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
