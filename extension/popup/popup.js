/* CleanFeed — toolbar popup. Shows the current site's settings first. */
(async function () {
  'use strict';
  const CF = globalThis.CleanFeed;
  const api = globalThis.browser || globalThis.chrome;
  const ids = Object.keys(CF.sites);
  let current = null;
  try {
    const [tab] = await api.tabs.query({ active: true, currentWindow: true });
    const site = tab && tab.url && CF.siteForHost(new URL(tab.url).hostname);
    if (site) current = site.id;
  } catch (_) { /* no tab info: just show everything */ }

  const order = current ? [current, ...ids.filter((i) => i !== current)] : ids;
  const open = current ? [current] : ids.length === 1 ? ids : [];
  const app = document.getElementById('app');
  const render = () => CF.settingsUI.render(app, { siteIds: order, open });
  await render();
})();
