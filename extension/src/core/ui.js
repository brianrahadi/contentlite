/*
 * CleanFeed — UI building blocks.
 *  - CF.h(): tiny element builder (no innerHTML, CSP-safe)
 *  - CF.settingsUI.render(): the settings form, used by the extension popup
 *    and by the in-page panel (userscript / WebView builds)
 *  - CF.ui: in-page shadow-DOM overlay, floating button and panel
 */
(function (g) {
  'use strict';
  const CF = g.CleanFeed;

  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (k in el && k !== 'list') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat()) {
      if (c == null || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }
  CF.h = h;

  // ------------------------------------------------------------ settings form
  const CSS = `
  :host, .cf { all: initial; }
  .cf { display:block; font: 14px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
        color:#1c1e21; --accent:#1a7f5a; --muted:#65676b; --line:#e4e6eb; --bg:#fff; --soft:#f5f6f7; }
  .cf * { box-sizing:border-box; }
  .cf-head { display:flex; align-items:center; gap:8px; padding:14px 16px 10px; }
  .cf-logo { width:26px; height:26px; border-radius:7px; background:var(--accent); color:#fff;
             display:grid; place-items:center; font-weight:700; font-size:13px; }
  .cf-title { font-weight:700; font-size:16px; }
  .cf-sub { color:var(--muted); font-size:12px; margin-left:auto; }
  .cf-site { margin:0 12px 10px; border:1px solid var(--line); border-radius:12px; background:var(--bg); overflow:hidden; }
  .cf-site-h { display:flex; align-items:center; gap:10px; padding:12px 14px; cursor:pointer; user-select:none; }
  .cf-site-name { font-weight:600; font-size:15px; }
  .cf-site-stat { color:var(--muted); font-size:12px; }
  .cf-site-h .cf-sw { margin-left:auto; }
  .cf-chev { color:var(--muted); font-size:12px; width:12px; transition:transform .15s; }
  .cf-site.open .cf-chev { transform:rotate(90deg); }
  .cf-site-b { display:none; padding:2px 14px 12px; border-top:1px solid var(--line); background:var(--soft); }
  .cf-site.open .cf-site-b { display:block; }
  .cf-site.off .cf-site-b { opacity:.5; pointer-events:none; }
  .cf-row { display:flex; align-items:center; gap:10px; padding:9px 0; border-bottom:1px solid var(--line); }
  .cf-row:last-child { border-bottom:0; }
  .cf-row > label:not(.cf-sw) { flex:1; }
  .cf-row small { display:block; color:var(--muted); font-size:12px; }
  .cf-sw { position:relative; width:38px; height:22px; flex:none; }
  .cf-sw input { opacity:0; width:0; height:0; position:absolute; }
  .cf-sw span { position:absolute; inset:0; border-radius:22px; background:#ccd0d5; transition:.15s; cursor:pointer; }
  .cf-sw span::after { content:""; position:absolute; width:18px; height:18px; left:2px; top:2px;
                       border-radius:50%; background:#fff; transition:.15s; box-shadow:0 1px 2px rgba(0,0,0,.25); }
  .cf-sw input:checked + span { background:var(--accent); }
  .cf-sw input:checked + span::after { transform:translateX(16px); }
  .cf-sw input:focus-visible + span { outline:2px solid var(--accent); outline-offset:2px; }
  .cf select, .cf input[type=number] { font:inherit; padding:4px 6px; border:1px solid #ccd0d5; border-radius:6px; background:#fff; color:inherit; }
  .cf input[type=number] { width:64px; }
  .cf button.cf-btn { font:inherit; font-size:13px; padding:6px 10px; border-radius:8px; border:1px solid #ccd0d5;
                      background:#fff; cursor:pointer; color:inherit; }
  .cf button.cf-btn:hover { background:#f0f2f5; }
  .cf-foot { padding:4px 16px 14px; color:var(--muted); font-size:12px; }
  .cf-global { margin:0 12px 10px; padding:2px 14px; border:1px solid var(--line); border-radius:12px; }
  @media (prefers-color-scheme: dark) {
    .cf { color:#e4e6eb; --muted:#b0b3b8; --line:#3a3b3c; --bg:#242526; --soft:#1c1d1e; }
    .cf select, .cf input[type=number], .cf button.cf-btn { background:#3a3b3c; border-color:#4e4f50; }
    .cf button.cf-btn:hover { background:#4e4f50; }
  }`;

  function toggle(checked, onchange, label) {
    return h('label', { class: 'cf-sw' },
      h('input', { type: 'checkbox', checked, 'aria-label': label, onchange: (e) => onchange(e.target.checked) }),
      h('span', {}));
  }

  function fmtStats(site, stats) {
    const parts = [];
    const name = { ads: ['ad', 'ads'], shorts: site.id === 'youtube' ? ['short', 'shorts'] : ['reel', 'reels'],
      suggested: ['suggested', 'suggested'], seen: ['seen', 'seen'], stories: ['story', 'stories'],
      explore: ['explore item', 'explore items'], promos: ['promo', 'promos'] };
    for (const k of Object.keys(site.features)) {
      if (stats[k]) parts.push(stats[k].toLocaleString() + ' ' + name[k][stats[k] === 1 ? 0 : 1]);
    }
    return parts.length ? 'Removed ' + parts.join(' · ') : 'Nothing removed yet';
  }

  CF.settingsUI = {
    css: CSS,
    /**
     * Render settings into `root` (an element or shadow root).
     * opts: { siteIds?: string[] order, open?: string[] expanded ids, compact?: bool }
     */
    async render(root, opts) {
      opts = opts || {};
      const settings = await CF.settings.load();
      const ids = (opts.siteIds || Object.keys(CF.sites)).filter((id) => CF.sites[id]);
      const open = new Set(opts.open || []);
      const save = (fn) => CF.settings.update(fn);

      const wrap = h('div', { class: 'cf' },
        h('style', {}, CSS),
        h('div', { class: 'cf-head' },
          h('div', { class: 'cf-logo' }, 'CF'),
          h('div', { class: 'cf-title' }, 'CleanFeed'),
          h('div', { class: 'cf-sub' }, 'v' + CF.version)));

      for (const id of ids) {
        const site = CF.sites[id];
        const cfg = settings.sites[id];
        const [stats, usage, seenCount] = await Promise.all([
          CF.storage.get('stats:' + id, {}), CF.usage.get(id), CF.SeenStore.count(id)]);

        const card = h('div', { class: 'cf-site' + (open.has(id) ? ' open' : '') + (cfg.enabled ? '' : ' off') });
        const head = h('div', { class: 'cf-site-h', onclick: (e) => { if (!e.target.closest('.cf-sw')) card.classList.toggle('open'); } },
          h('span', { class: 'cf-chev' }, '▶'),
          h('div', {}, h('div', { class: 'cf-site-name' }, site.name), h('div', { class: 'cf-site-stat' }, fmtStats(site, stats))),
          toggle(cfg.enabled, (v) => { card.classList.toggle('off', !v); save((s) => { s.sites[id].enabled = v; }); }, 'Enable on ' + site.name));

        const body = h('div', { class: 'cf-site-b' });
        for (const key of Object.keys(site.features)) {
          body.append(h('div', { class: 'cf-row' },
            h('label', {}, CF.featureLabel(site, key)),
            toggle(!!cfg.features[key], (v) => save((s) => { s.sites[id].features[key] = v; }), CF.featureLabel(site, key))));
        }
        if (site.features.seen) {
          const clearBtn = h('button', { class: 'cf-btn', onclick: async () => {
            await CF.SeenStore.clear(id); clearBtn.textContent = 'Cleared'; clearBtn.disabled = true; } }, 'Clear');
          body.append(
            h('div', { class: 'cf-row' },
              h('label', {}, 'Seen history', h('small', {}, seenCount.toLocaleString() + (seenCount === 1 ? ' post' : ' posts') + ' remembered')), clearBtn));
        }
        const usedMin = Math.floor(usage.seconds / 60);
        if (CF.options.timeLimit) body.append(h('div', { class: 'cf-row' },
          h('label', {}, 'Daily time limit (minutes)',
            h('small', {}, 'Used today: ' + usedMin + ' min' + (cfg.dailyLimitMin ? '' : ' · 0 = no limit'))),
          h('input', { type: 'number', min: '0', max: '1440', step: '5', value: String(cfg.dailyLimitMin),
            onchange: (e) => save((s) => { s.sites[id].dailyLimitMin = Math.max(0, parseInt(e.target.value, 10) || 0); }) })));

        card.append(head, body);
        wrap.append(card);
      }

      if (!opts.compact) {
        const gl = settings.global;
        wrap.append(h('div', { class: 'cf-global' },
          h('div', { class: 'cf-row' },
            h('label', {}, 'Remember seen posts for (days)'),
            h('input', { type: 'number', min: '1', max: '365', value: String(gl.seenRetentionDays),
              onchange: (e) => save((s) => { s.global.seenRetentionDays = Math.max(1, parseInt(e.target.value, 10) || 30); }) })),
          // Only offer to hide the button where there is another way back to
          // settings (toolbar popup or userscript menu). On iPhone there isn't.
          (CF.storage.kind === 'extension' || typeof GM_registerMenuCommand === 'function') &&
          h('div', { class: 'cf-row' },
            h('label', {}, 'Show floating settings button on sites'),
            toggle(gl.floatingButton, (v) => save((s) => { s.global.floatingButton = v; }), 'Floating button'))));
      }
      wrap.append(h('div', { class: 'cf-foot' }, 'Changes apply instantly. Everything stays on this device.'));

      root.replaceChildren(wrap);
    },
  };

  // ------------------------------------------------------------ in-page UI
  const PAGE_CSS = `
  .ov { position:fixed; inset:0; z-index:2147483647; background:rgba(16,18,20,.92); display:grid; place-items:center;
        font: 15px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color:#fff; }
  .ov-box { max-width:360px; padding:28px; text-align:center; }
  .ov h2 { margin:0 0 8px; font-size:22px; }
  .ov p { margin:0 0 20px; color:#c9ccd1; }
  .ov button { font:inherit; margin:4px; padding:10px 16px; border-radius:10px; border:0; cursor:pointer; background:#3a3b3c; color:#fff; }
  .ov button.primary { background:#1a7f5a; }
  /* Bottom-right, above Instagram's bottom tab bar and the iPhone home indicator. */
  .fab { position:fixed; right:12px; bottom:calc(64px + env(safe-area-inset-bottom, 0px)); z-index:2147483646;
         width:36px; height:36px; border-radius:50%; border:0; background:#1a7f5a; color:#fff;
         font:700 12px system-ui, -apple-system, sans-serif; cursor:pointer; box-shadow:0 2px 8px rgba(0,0,0,.3);
         opacity:.75; -webkit-tap-highlight-color:transparent; }
  .fab:hover { opacity:1; }
  .panel { position:fixed; right:12px; bottom:calc(108px + env(safe-area-inset-bottom, 0px)); z-index:2147483647;
           width:min(360px, calc(100vw - 24px)); max-height:calc(100vh - 160px); overflow:auto;
           -webkit-overflow-scrolling:touch; border-radius:14px; background:#fff; box-shadow:0 8px 30px rgba(0,0,0,.3); }
  @media (min-width: 768px) {
    .fab { bottom:84px; }
    .panel { bottom:128px; }
  }

  /* "You're all caught up" */
  .cu { position:fixed; left:50%; top:50%; transform:translate(-50%,-50%); z-index:2147483640;
        width:min(320px, calc(100vw - 40px)); padding:28px 22px 22px; text-align:center; border-radius:18px;
        background:#fff; color:#1c1e21; box-shadow:0 10px 40px rgba(0,0,0,.18);
        font:15px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  .cu-ic { width:64px; height:64px; margin:0 auto 14px; border-radius:50%; display:grid; place-items:center;
           background:linear-gradient(135deg,#f9ce34,#ee2a7b 55%,#6228d7); }
  .cu-ic span { width:58px; height:58px; border-radius:50%; background:#fff; display:grid; place-items:center;
                color:#1a7f5a; font-size:30px; font-weight:700; }
  .cu h2 { margin:0 0 6px; font-size:20px; }
  .cu p { margin:0 0 18px; color:#65676b; font-size:14px; }
  .cu button { font:inherit; font-size:14px; display:block; width:100%; margin-top:8px; padding:11px; border-radius:10px;
               border:0; cursor:pointer; background:#f0f2f5; color:inherit; }
  .cu button.primary { background:#1a7f5a; color:#fff; font-weight:600; }
  .cu-bar { position:fixed; left:50%; transform:translateX(-50%); bottom:calc(64px + env(safe-area-inset-bottom, 0px));
            z-index:2147483640; display:flex; align-items:center; gap:10px; padding:10px 14px; border-radius:999px;
            background:#1c1e21; color:#fff; font:14px system-ui, -apple-system, sans-serif; white-space:nowrap;
            box-shadow:0 4px 16px rgba(0,0,0,.25); }
  .cu-bar button { font:inherit; font-size:13px; border:0; background:none; color:#7fd8b3; cursor:pointer; padding:0; }
  @media (prefers-color-scheme: dark) {
    .panel { background:#18191a; }
    .cu { background:#242526; color:#e4e6eb; }
    .cu p { color:#b0b3b8; }
    .cu-ic span { background:#242526; }
    .cu button { background:#3a3b3c; }
  }`;

  let host, shadow;
  function mount() {
    if (shadow && host.isConnected) return shadow;
    host = document.createElement('cleanfeed-ui');
    host.style.cssText = 'all:initial;position:static;';
    shadow = host.attachShadow({ mode: 'open' });
    shadow.append(h('style', {}, PAGE_CSS));
    (document.body || document.documentElement).append(host);
    return shadow;
  }

  CF.ui = {
    /** Full-screen blocking message. Returns a close() function. */
    overlay({ title, message, actions }) {
      const root = mount();
      const box = h('div', { class: 'ov', role: 'dialog', 'aria-modal': 'true' },
        h('div', { class: 'ov-box' },
          h('h2', {}, title),
          h('p', {}, message),
          (actions || []).map((a) => h('button', { class: a.primary ? 'primary' : '', onclick: () => a.onClick(close) }, a.label))));
      function close() { box.remove(); }
      root.append(box);
      return close;
    },

    /** mode: 'empty' (centred card), 'end' (bottom banner) or null (remove). */
    caughtUp(mode, opts) {
      const root = mount();
      root.querySelectorAll('.cu, .cu-bar').forEach((n) => n.remove());
      if (!mode) return;
      const text = (opts && opts.text) || "You've seen everything new here.";
      if (mode === 'empty') {
        root.append(h('div', { class: 'cu', role: 'status' },
          h('div', { class: 'cu-ic' }, h('span', {}, '✓')),
          h('h2', {}, "You're all caught up"),
          h('p', {}, text + ' Check back later.'),
          h('button', { class: 'primary', onclick: opts.onReload }, 'Check for new posts'),
          h('button', { onclick: opts.onShowSeen }, 'Show posts I’ve seen')));
      } else {
        root.append(h('div', { class: 'cu-bar', role: 'status' },
          h('span', {}, '✓ You’re all caught up'),
          h('button', { onclick: opts.onShowSeen }, 'Show seen')));
      }
    },

    floatingButton(show) {
      const root = mount();
      let fab = root.querySelector('.fab');
      if (!show) { if (fab) fab.remove(); const p = root.querySelector('.panel'); if (p) p.remove(); return; }
      if (fab) return;
      fab = h('button', { class: 'fab', title: 'CleanFeed settings', onclick: () => CF.ui.togglePanel() }, 'CF');
      root.append(fab);
    },

    async togglePanel(force) {
      const root = mount();
      let panel = root.querySelector('.panel');
      if (panel && force !== true) { panel.remove(); return; }
      if (!panel) { panel = h('div', { class: 'panel' }); root.append(panel); }
      const site = CF.siteForHost(location.hostname);
      await CF.settingsUI.render(panel, { siteIds: site ? [site.id] : undefined, open: site ? [site.id] : [] });
    },
  };
})(globalThis);
