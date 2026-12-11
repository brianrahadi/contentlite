/* CleanFeed — entry point. Picks the adapter for this site and starts the engine. */
(function (g) {
  'use strict';
  const CF = g.CleanFeed;
  if (!CF || CF.started) return;
  if (g.top !== g.self) return; // ignore iframes
  const site = CF.siteForHost(location.hostname);
  if (!site) return;
  CF.started = true;
  CF.engine = new CF.Engine(site);
  CF.engine.start().catch((e) => console.error('[CleanFeed] failed to start', e));

  // Userscript managers: add a menu entry to open settings.
  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('CleanFeed settings', () => CF.ui.togglePanel(true));
  }
})(globalThis);
