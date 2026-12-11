/*
 * CleanFeed — the engine. Site-agnostic: everything site-specific comes from
 * the adapter passed to `new CF.Engine(site)`.
 *
 * What it does:
 *  1. injects CSS that hides fixed page parts (nav links to Reels, ad rails…)
 *  2. watches the page; for every feed item runs the adapter's rules and hides
 *     ads / short videos / suggested posts
 *  3. tracks which items you actually looked at (≥ half visible for ~1s) and
 *     hides them on the next visit to the feed
 *  4. blocks or redirects whole pages (e.g. /reels/, /shorts/)
 *  5. enforces an optional daily time limit
 */
(function (g) {
  'use strict';
  const CF = g.CleanFeed;

  const SETTLE_MS = 10000;   // keep re-checking a new item for this long (sites render lazily)
  const SCAN_GAP_MS = 250;   // minimum gap between scans
  const VIEW_MS = 1000;      // how long an item must be on screen to count as "seen"
  const TICK_MS = 500;

  const HIDDEN = 'data-cf-hidden';
  const COLLAPSED = 'data-cf-collapsed';

  const BASE_CSS = `
  [${HIDDEN}] { display: none !important; }
  [${COLLAPSED}] { position: relative !important; max-height: 44px !important; min-height: 44px !important;
    overflow: hidden !important; cursor: pointer !important; }
  [${COLLAPSED}] > * { visibility: hidden !important; }
  [${COLLAPSED}]::after { content: attr(data-cf-label); position: absolute; inset: 4px; display: flex;
    align-items: center; justify-content: center; border-radius: 8px; background: rgba(127,127,127,.12);
    color: #888; font: 13px system-ui, sans-serif; visibility: visible; pointer-events: none; }`;

  class Engine {
    constructor(site) {
      this.site = site;
      this.state = new WeakMap();
      this.counted = new WeakSet(); // count each element once, even if re-hidden
      this.gen = 0;
      this.sessionStart = Math.floor(Date.now() / 1000);
      this.lastScan = 0;
      this.scanTimer = null;
      this.href = location.href;
      this.allowedPath = null;
      this.limitOverlay = null;
      this.pageStart = Date.now();
      this.showSeen = false;    // "Show seen posts" pressed on the caught-up screen
      this.caught = { mode: null, pending: null };
      this.ctx = {
        site,
        dom: CF.dom,
        engine: this,
        on: (f) => this.on(f),
        count: (f, n) => this.stats.bump(f, n),
        hide: (el, f, why) => this.hide(el, f, why),
      };
    }

    // ------------------------------------------------------------ lifecycle
    async start() {
      this.settings = await CF.settings.load();
      this.seen = new CF.SeenStore(this.site.id);
      await this.seen.load(this.settings.global.seenRetentionDays);
      this.stats = new CF.Stats(this.site.id);

      CF.storage.onChange((key, value) => {
        if (key === 'settings') this.reloadSettings();
        else if (key === this.seen.key) { this.seen.applyExternal(value); }
      }, ['settings', this.seen.key]);

      CF.dom.whenRoot(() => {
        this.injectStyle();
        this.checkPath();
        this.observe();
        this.scan();
      });

      const ready = () => CF.ui.floatingButton(!!this.settings.global.floatingButton);
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready, { once: true });
      else ready();

      this.ticker = setInterval(() => this.tick(), TICK_MS);
      this.usageTimer = setInterval(() => this.trackUsage(5), 5000);
      addEventListener('pagehide', () => { this.seen.flush(); this.stats.flush(); });
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') { this.seen.flush(); this.stats.flush(); }
      });
      this.trackUsage(0);
      return this;
    }

    get cfg() { return this.settings.sites[this.site.id]; }

    on(feature) {
      const c = this.cfg;
      return !!(c && c.enabled && this.site.features[feature] && c.features[feature]);
    }

    async reloadSettings() {
      this.settings = await CF.settings.load();
      CF.ui.floatingButton(!!this.settings.global.floatingButton);
      this.refresh();
    }

    /** Re-evaluate everything from scratch (after settings change / navigation). */
    refresh() {
      document.querySelectorAll(`[${HIDDEN}],[${COLLAPSED}]`).forEach((el) => {
        el.removeAttribute(HIDDEN);
        el.removeAttribute(COLLAPSED);
      });
      this.gen++;
      this.pageStart = Date.now();
      this.injectStyle();
      this.checkPath();
      this.scan(true);
      this.trackUsage(0);
    }

    // ------------------------------------------------------------------ CSS
    injectStyle() {
      let style = document.getElementById('cleanfeed-style');
      if (!style) {
        style = document.createElement('style');
        style.id = 'cleanfeed-style';
        (document.head || document.documentElement).append(style);
      }
      let css = BASE_CSS;
      for (const [feature, selectors] of Object.entries(this.site.css)) {
        if (!this.on(feature) || !selectors.length) continue;
        // One rule per selector so a selector a browser doesn't support
        // (e.g. :has on old engines) can't knock out the others.
        for (const sel of selectors) css += `\n${sel} { display: none !important; }`;
      }
      for (const pc of this.site.pageCss) {
        if (!this.on(pc.feature) || !pc.match.test(location.pathname)) continue;
        for (const sel of pc.selectors) css += `\n${sel} { display: none !important; }`;
      }
      style.textContent = css;
    }

    // ------------------------------------------------------------- watching
    observe() {
      const mo = new MutationObserver(() => this.scheduleScan());
      mo.observe(document.documentElement, { childList: true, subtree: true });

      this.io = new IntersectionObserver((entries) => {
        for (const e of entries) {
          const st = this.state.get(e.target);
          if (!st || !st.id) continue;
          const visible = e.isIntersecting &&
            (e.intersectionRatio >= 0.5 || e.intersectionRect.height >= innerHeight * 0.4);
          if (visible && !st.viewTimer) {
            st.viewTimer = setTimeout(() => { this.seen.add(st.id); this.io.unobserve(e.target); }, VIEW_MS);
          } else if (!visible && st.viewTimer) {
            clearTimeout(st.viewTimer);
            st.viewTimer = null;
          }
        }
      }, { threshold: [0, 0.25, 0.5, 0.75, 1] });
    }

    scheduleScan() {
      if (this.scanTimer) return;
      const wait = Math.max(0, SCAN_GAP_MS - (Date.now() - this.lastScan));
      this.scanTimer = setTimeout(() => { this.scanTimer = null; this.scan(); }, wait);
    }

    tick() {
      if (location.href !== this.href) {
        // Single-page-app navigation. When you come back to the feed after a
        // while elsewhere, posts you saw before leaving count as "seen".
        // Short trips (opening a photo, a comment thread) don't reshuffle the feed.
        const wasFeed = this.safe(() => this.site.isFeedPage(new URL(this.href)));
        const isFeed = this.safe(() => this.site.isFeedPage(location));
        const nowS = Math.floor(Date.now() / 1000);
        if (wasFeed && !isFeed) this.leftFeedAt = nowS;
        if (isFeed && !wasFeed && this.leftFeedAt && nowS - this.leftFeedAt > 30) this.sessionStart = this.leftFeedAt;
        this.href = location.href;
        this.allowedPath = null;
        if (isFeed && !wasFeed) this.showSeen = false;
        this.seen.flush();
        this.refresh();
        return;
      }
      if (this.site.onTick) this.safe(() => this.site.onTick(this.ctx));
      if (Date.now() - this.lastScan > 1500) this.scan();
      this.checkCaughtUp();
    }

    // ----------------------------------------------------------- caught up
    /**
     * When every post in the feed is one you've already seen, say so instead
     * of leaving an empty page or an endless loading spinner.
     *   'empty' - everything on the page was hidden  -> centred card
     *   'end'   - you scrolled to the end of the posts left from this visit -> bottom banner
     */
    checkCaughtUp() {
      let mode = null;
      const feed = this.safe(() => this.site.isFeedPage(location));
      if (feed && this.on('seen') && !this.showSeen && this.site.caughtUp !== false &&
          Date.now() - this.pageStart > 2500) {
        // Only real posts count (hidden ones, or ones with an id): spacers,
        // loaders and "show more" rows are ignored.
        let total = 0, visible = 0, unseen = 0;
        for (const el of document.querySelectorAll(this.site.itemSelector)) {
          const hidden = !!el.closest(`[${HIDDEN}]`);
          const st = this.state.get(el);
          if (!hidden && !(st && st.id)) continue;
          total++;
          if (hidden) continue;
          visible++;
          if (!this.seen.has(st.id)) unseen++;
        }
        const doc = document.documentElement;
        const nearBottom = innerHeight + scrollY >= doc.scrollHeight - innerHeight * 1.5;
        if (total > 0 && visible === 0) mode = 'empty';
        else if (visible > 0 && unseen === 0 && nearBottom) mode = 'end';
      }
      // Require the same answer twice in a row so loading states don't flash it.
      if (mode !== this.caught.mode) {
        if (this.caught.pending === mode) {
          this.caught.mode = mode;
          CF.ui.caughtUp(mode, {
            text: this.site.caughtUpText,
            onReload: () => location.reload(),
            onShowSeen: () => { this.showSeen = true; this.refresh(); this.checkCaughtUp(); },
          });
        }
        this.caught.pending = mode;
      } else {
        this.caught.pending = mode;
      }
    }

    // ----------------------------------------------------------------- scan
    scan(force) {
      this.lastScan = Date.now();
      if (!this.cfg || !this.cfg.enabled) return;
      if (this.site.onScan) this.safe(() => this.site.onScan(this.ctx));
      let items;
      try { items = document.querySelectorAll(this.site.itemSelector); } catch (e) { console.error('[CleanFeed]', e); return; }
      const feed = this.safe(() => this.site.isFeedPage(location));
      for (const el of items) this.process(el, feed, force);
    }

    process(el, feedPage, force) {
      const now = Date.now();
      let st = this.state.get(el);
      if (!st || st.gen !== this.gen || force) {
        if (st && st.viewTimer) clearTimeout(st.viewTimer);
        st = { gen: this.gen, first: now, done: false, id: null, observed: false, viewTimer: null };
        this.state.set(el, st);
      }
      if (st.done) return;
      if (el.parentElement && el.parentElement.closest(`[${HIDDEN}]`)) { st.done = true; return; }

      for (const rule of this.site.rules) {
        if (!this.on(rule.feature)) continue;
        if (this.safe(() => rule.test(el, this.ctx))) {
          this.hide(el, rule.feature, rule.id);
          st.done = true;
          return;
        }
      }

      if (this.on('seen') && this.site.getItemId) {
        if (!st.id) st.id = this.safe(() => this.site.getItemId(el)) || null;
        if (st.id && feedPage) {
          const watched = this.site.isWatched && this.safe(() => this.site.isWatched(el));
          if (!this.showSeen && (watched || this.seen.seenBefore(st.id, this.sessionStart))) {
            this.hide(el, 'seen', watched ? 'watched' : 'seen');
            st.done = true;
            return;
          }
          if (!st.observed && !this.seen.has(st.id)) { this.io.observe(el); st.observed = true; }
        }
      }

      if (now - st.first > SETTLE_MS) st.done = true;
    }

    hide(el, feature, why) {
      if (el.hasAttribute(HIDDEN) || el.hasAttribute(COLLAPSED) || el.hasAttribute('data-cf-revealed')) return;
      if (feature === 'seen' && this.cfg.seenMode === 'collapse') {
        el.setAttribute(COLLAPSED, why || feature);
        el.setAttribute('data-cf-label', 'Already seen · tap to show');
        const reveal = (e) => {
          if (!el.hasAttribute(COLLAPSED)) return;
          e.preventDefault(); e.stopPropagation();
          el.removeAttribute(COLLAPSED);
          el.setAttribute('data-cf-revealed', '');
          el.removeEventListener('click', reveal, true);
        };
        el.addEventListener('click', reveal, true);
      } else {
        el.setAttribute(HIDDEN, why || feature);
      }
      if (!this.counted.has(el)) { this.counted.add(el); this.stats.bump(feature); }
    }

    // -------------------------------------------------------- blocked pages
    checkPath() {
      const path = location.pathname + location.search;
      for (const bp of this.site.blockedPaths) {
        if (!this.on(bp.feature)) continue;
        const m = path.match(bp.match);
        if (!m || this.allowedPath === location.pathname) continue;
        if (bp.redirect) {
          const to = bp.redirect(m);
          // Guard against loops if the site redirects us straight back.
          let last = null;
          try { last = JSON.parse(sessionStorage.getItem('cleanfeed:redirect') || 'null'); } catch (_) {}
          const looping = last && last.from === path && Date.now() - last.at < 15000;
          if (to && to !== path && !looping) {
            try { sessionStorage.setItem('cleanfeed:redirect', JSON.stringify({ from: path, at: Date.now() })); } catch (_) {}
            location.replace(to);
            return;
          }
        }
        if (this.blockOverlay) return;
        this.stats.bump(bp.feature);
        this.blockOverlay = CF.ui.overlay({
          title: 'Blocked by CleanFeed',
          message: (bp.what || 'This page') + ' ' + (bp.what ? 'are' : 'is') + ' turned off in your CleanFeed settings.',
          actions: [
            { label: 'Go to feed', primary: true, onClick: () => location.assign(bp.home || '/') },
            { label: 'Show once', onClick: (close) => { this.allowedPath = location.pathname; close(); this.blockOverlay = null; } },
          ],
        });
        return;
      }
      if (this.blockOverlay) { this.blockOverlay(); this.blockOverlay = null; }
    }

    // ---------------------------------------------------------- time limits
    async trackUsage(seconds) {
      if (!CF.options.timeLimit || !this.cfg || !this.cfg.enabled) return;
      const visible = document.visibilityState === 'visible';
      const u = seconds && visible ? await CF.usage.add(this.site.id, seconds) : await CF.usage.get(this.site.id);
      const limitMin = this.cfg.dailyLimitMin;
      const over = limitMin > 0 && u.seconds >= (limitMin + u.bonusMin) * 60;
      if (over && !this.limitOverlay && visible) {
        const mins = Math.round(u.seconds / 60);
        this.limitOverlay = CF.ui.overlay({
          title: "That's enough for today",
          message: `You've spent ${mins} minutes on ${this.site.name} today (your limit is ${limitMin}).`,
          actions: [
            { label: 'Leave', primary: true, onClick: () => { location.href = 'about:blank'; } },
            { label: '5 more minutes', onClick: async (close) => {
              await CF.usage.addBonus(this.site.id, 5); close(); this.limitOverlay = null; } },
          ],
        });
      } else if (!over && this.limitOverlay) {
        this.limitOverlay(); this.limitOverlay = null;
      }
    }

    safe(fn) {
      try { return fn(); } catch (e) { if (CF.debug) console.warn('[CleanFeed]', e); return undefined; }
    }
  }

  CF.Engine = Engine;
})(globalThis);
