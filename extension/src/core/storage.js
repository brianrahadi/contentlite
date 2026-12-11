/*
 * CleanFeed — storage abstraction.
 * Picks the best backend available:
 *   extension  -> browser.storage.local / chrome.storage.local (shared by tabs + popup)
 *   userscript -> GM.getValue / GM.setValue (shared across sites)
 *   page       -> localStorage (per site; used for tests or WebView injection)
 * Values are JSON-serialisable objects.
 */
(function (g) {
  'use strict';
  const CF = g.CleanFeed;
  const PREFIX = 'cleanfeed:';

  const ext =
    (g.browser && g.browser.storage && g.browser.storage.local && g.browser) ||
    (g.chrome && g.chrome.storage && g.chrome.storage.local && g.chrome) ||
    null;
  const gm = typeof GM !== 'undefined' && GM && typeof GM.getValue === 'function' ? GM : null;

  const listeners = [];
  const emit = (key, value) => listeners.forEach((cb) => { try { cb(key, value); } catch (e) { console.error(e); } });

  let backend;

  if (ext) {
    backend = {
      kind: 'extension',
      async get(key) {
        const r = await ext.storage.local.get(PREFIX + key);
        return r[PREFIX + key];
      },
      async set(key, value) {
        await ext.storage.local.set({ [PREFIX + key]: value });
      },
    };
    ext.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      for (const k of Object.keys(changes)) {
        if (k.startsWith(PREFIX)) emit(k.slice(PREFIX.length), changes[k].newValue);
      }
    });
  } else if (gm) {
    backend = {
      kind: 'userscript',
      async get(key) {
        const raw = await gm.getValue(PREFIX + key);
        if (raw == null) return undefined;
        try { return JSON.parse(raw); } catch (_) { return undefined; }
      },
      async set(key, value) {
        await gm.setValue(PREFIX + key, JSON.stringify(value));
      },
    };
    if (typeof GM_addValueChangeListener === 'function') {
      // Fires for changes made in other tabs (remote === true).
      g.__cfWatch = (key) =>
        GM_addValueChangeListener(PREFIX + key, (_n, _o, nv, remote) => {
          if (remote) { try { emit(key, JSON.parse(nv)); } catch (_) {} }
        });
    }
  } else {
    backend = {
      kind: 'page',
      async get(key) {
        try {
          const raw = g.localStorage.getItem(PREFIX + key);
          return raw == null ? undefined : JSON.parse(raw);
        } catch (_) { return undefined; }
      },
      async set(key, value) {
        try { g.localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch (_) {}
      },
    };
    g.addEventListener && g.addEventListener('storage', (e) => {
      if (e.key && e.key.startsWith(PREFIX)) {
        try { emit(e.key.slice(PREFIX.length), JSON.parse(e.newValue)); } catch (_) {}
      }
    });
  }

  CF.storage = {
    kind: backend.kind,
    async get(key, fallback) {
      const v = await backend.get(key);
      return v === undefined ? fallback : v;
    },
    async set(key, value) {
      await backend.set(key, value);
      // chrome.storage notifies every context including this one; the other
      // backends only notify other tabs, so notify this context ourselves.
      if (backend.kind !== 'extension') emit(key, value);
    },
    /** cb(key, newValue) — called for changes from popup/other tabs. */
    onChange(cb, keys) {
      listeners.push(cb);
      if (g.__cfWatch && keys) keys.forEach((k) => g.__cfWatch(k));
    },
  };
})(globalThis);
