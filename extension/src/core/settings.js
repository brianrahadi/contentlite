/*
 * CleanFeed — settings, seen-history, stats and usage stores.
 * Storage keys:
 *   settings          { global: {...}, sites: { <id>: {...} } }
 *   seen:<site>       { clearedAt, ids: { <itemId>: <unix seconds> } }
 *   stats:<site>      { ads, shorts, suggested, seen }
 *   usage:<site>      { date: 'YYYY-MM-DD', seconds, bonusMin }
 */
(function (g) {
  'use strict';
  const CF = g.CleanFeed;
  const now = () => Math.floor(Date.now() / 1000);
  const today = () => {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };

  // ---------------------------------------------------------------- settings
  function defaults() {
    const sites = {};
    for (const site of Object.values(CF.sites)) {
      const features = {};
      for (const key of Object.keys(site.features)) {
        const own = site.features[key] || {};
        features[key] = own.default !== undefined ? own.default : CF.FEATURES[key].default;
      }
      sites[site.id] = { enabled: true, features, seenMode: 'hide', dailyLimitMin: 0 };
    }
    return {
      global: {
        seenRetentionDays: 30,
        // Extensions have a toolbar popup; userscripts/WebViews need a button.
        floatingButton: CF.storage.kind !== 'extension',
      },
      sites,
    };
  }

  function merge(base, over) {
    if (!over || typeof over !== 'object') return base;
    const out = Array.isArray(base) ? base.slice() : Object.assign({}, base);
    for (const k of Object.keys(over)) {
      if (base && typeof base[k] === 'object' && base[k] !== null && !Array.isArray(base[k])) {
        out[k] = merge(base[k], over[k]);
      } else if (base && k in base) {
        out[k] = over[k];
      }
    }
    return out;
  }

  CF.settings = {
    defaults,
    async load() {
      return merge(defaults(), await CF.storage.get('settings', {}));
    },
    async update(mutator) {
      const s = await CF.settings.load();
      mutator(s);
      await CF.storage.set('settings', s);
      return s;
    },
  };

  // ------------------------------------------------------------ seen history
  const MAX_SEEN = 10000;

  class SeenStore {
    constructor(siteId) {
      this.key = 'seen:' + siteId;
      this.ids = {};
      this.clearedAt = 0;
      this.dirty = false;
      this.timer = null;
    }
    async load(retentionDays) {
      const data = await CF.storage.get(this.key, { clearedAt: 0, ids: {} });
      this.clearedAt = data.clearedAt || 0;
      this.ids = this.prune(data.ids || {}, retentionDays);
    }
    prune(ids, retentionDays) {
      const cutoff = now() - (retentionDays || 30) * 86400;
      let entries = Object.entries(ids).filter(([, t]) => t >= cutoff);
      if (entries.length > MAX_SEEN) {
        entries.sort((a, b) => b[1] - a[1]);
        entries = entries.slice(0, MAX_SEEN);
      }
      return Object.fromEntries(entries);
    }
    /** Was this item seen before `since` (unix seconds)? */
    seenBefore(id, since) {
      const t = this.ids[id];
      return t !== undefined && t < since;
    }
    has(id) { return this.ids[id] !== undefined; }
    add(id) {
      if (this.ids[id] !== undefined) return;
      this.ids[id] = now();
      this.dirty = true;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.flush(), 1500);
    }
    async flush() {
      if (!this.dirty) return;
      this.dirty = false;
      const stored = await CF.storage.get(this.key, { clearedAt: 0, ids: {} });
      if ((stored.clearedAt || 0) > this.clearedAt) {
        // History was cleared from settings: forget what we had before that.
        this.clearedAt = stored.clearedAt;
        for (const [k, t] of Object.entries(this.ids)) if (t < stored.clearedAt) delete this.ids[k];
      }
      this.ids = Object.assign({}, stored.ids || {}, this.ids);
      await CF.storage.set(this.key, { clearedAt: this.clearedAt, ids: this.ids });
    }
    applyExternal(value) {
      if (value && (value.clearedAt || 0) > this.clearedAt) {
        this.clearedAt = value.clearedAt;
        this.ids = Object.assign({}, value.ids || {});
      }
    }
    static async clear(siteId) {
      await CF.storage.set('seen:' + siteId, { clearedAt: now() + 1, ids: {} });
    }
    static async count(siteId) {
      const d = await CF.storage.get('seen:' + siteId, { ids: {} });
      return Object.keys(d.ids || {}).length;
    }
  }
  CF.SeenStore = SeenStore;

  // ------------------------------------------------------------------- stats
  class Stats {
    constructor(siteId) {
      this.key = 'stats:' + siteId;
      this.delta = {};
      this.timer = null;
    }
    bump(feature, n) {
      this.delta[feature] = (this.delta[feature] || 0) + (n || 1);
      if (!this.timer) this.timer = setTimeout(() => this.flush(), 3000);
    }
    async flush() {
      this.timer = null;
      const d = this.delta;
      this.delta = {};
      if (!Object.keys(d).length) return;
      const s = await CF.storage.get(this.key, {});
      for (const k of Object.keys(d)) s[k] = (s[k] || 0) + d[k];
      await CF.storage.set(this.key, s);
    }
  }
  CF.Stats = Stats;

  // ------------------------------------------------------------------- usage
  CF.usage = {
    today,
    async get(siteId) {
      const u = await CF.storage.get('usage:' + siteId, null);
      return u && u.date === today() ? u : { date: today(), seconds: 0, bonusMin: 0 };
    },
    async add(siteId, seconds) {
      const u = await CF.usage.get(siteId);
      u.seconds += seconds;
      await CF.storage.set('usage:' + siteId, u);
      return u;
    },
    async addBonus(siteId, minutes) {
      const u = await CF.usage.get(siteId);
      u.bonusMin += minutes;
      await CF.storage.set('usage:' + siteId, u);
      return u;
    },
  };
})(globalThis);
