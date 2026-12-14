/*
 * CleanFeed — core registry.
 * Every other file hangs off the global `CleanFeed` namespace, so the same
 * sources work as an extension content script, a userscript, a popup page,
 * or code injected into an app's WebView.
 */
(function (g) {
  'use strict';
  const CF = (g.CleanFeed = g.CleanFeed || {});
  CF.version = '0.5.0';
  CF.sites = CF.sites || {};
  // Build-time options (set from cleanfeed.config.json by scripts/build.mjs).
  CF.options = Object.assign({ timeLimit: false }, CF.options);

  /**
   * Generic features. A site adapter declares which of these it supports and
   * can override the label/default. Adding a new generic feature here makes it
   * available to every adapter.
   */
  CF.FEATURES = {
    ads:       { label: 'Block ads & sponsored posts', default: true },
    shorts:    { label: 'Hide short videos (Reels / Shorts)', default: true },
    suggested: { label: 'Hide suggested content', default: false },
    seen:      { label: 'Hide posts you have already seen', default: true },
    stories:   { label: 'Hide stories you have watched or muted', default: true },
    explore:   { label: 'Hide the Explore feed (search still works)', default: true },
    forYou:    { label: 'Hide the algorithmic "For you" feed', default: true },
    promos:    { label: 'Hide promos ("open the app" banners, upsells, nag pop-ups)', default: true },
  };

  /**
   * Register a site adapter. Shape (all functions optional unless noted):
   * {
   *   id: 'instagram',                     // required, unique
   *   name: 'Instagram',                   // required, shown in settings
   *   hosts: ['instagram.com'],            // required, matched incl. subdomains
   *   features: { ads: {}, shorts: { label: 'Hide Reels' } },   // supported features
   *   itemSelector: 'css',                 // required: a "post" in any feed
   *   rules: [{ id, feature, test(el, ctx) -> bool }],          // classify posts
   *   css: { ads: ['selector', ...], shorts: [...] },           // always-hidden page parts
   *   pageCss: [{ feature, match: /path-regex/, selectors: [...] }], // hidden only on matching pages
   *   blockedPaths: [{ feature, match: /regex/, redirect?(m) -> url, what?: 'Reels', home?: '/' }],
   *   getItemId(el) -> string|null,        // stable id for "seen" tracking
   *   isFeedPage(location) -> bool,        // where seen posts get hidden
   *   isWatched(el) -> bool,               // site's own "already watched" marker
   *   caughtUpText: 'string',              // message on the "all caught up" screen
   *   onScan(ctx), onTick(ctx)             // escape hatches for odd cases
   * }
   */
  CF.registerSite = function (def) {
    if (!def || !def.id || !def.hosts || !def.itemSelector) {
      throw new Error('CleanFeed: site adapter needs id, hosts and itemSelector');
    }
    def.name = def.name || def.id;
    def.features = def.features || {};
    def.rules = def.rules || [];
    def.css = def.css || {};
    def.pageCss = def.pageCss || [];
    def.blockedPaths = def.blockedPaths || [];
    def.isFeedPage = def.isFeedPage || (() => true);
    CF.sites[def.id] = def;
    return def;
  };

  CF.siteForHost = function (host) {
    host = String(host || '').toLowerCase();
    return Object.values(CF.sites).find((s) =>
      s.hosts.some((h) => host === h || host.endsWith('.' + h))
    ) || null;
  };

  CF.featureLabel = function (site, key) {
    return (site.features[key] && site.features[key].label) || CF.FEATURES[key].label;
  };
})(globalThis);
