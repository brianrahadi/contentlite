/* CleanFeed — DOM helpers shared by all site adapters. */
(function (g) {
  'use strict';
  const CF = g.CleanFeed;

  // "Sponsored" / "Ad" in many languages. Normalised (lowercase, no spaces).
  const AD_WORDS_RAW = [
    'Sponsored', 'Promoted', 'Gesponsert', 'Sponsorisé', 'Sponsorise', 'Patrocinado',
    'Patrocinada', 'Sponsorizzato', 'Gesponsord', 'Sponsrad', 'Sponset', 'Sponsoreret',
    'Sponsoroitu', 'Sponsorowane', 'Sponzorováno', 'Sponzorované', 'Szponzorált',
    'Sponsorizat', 'Реклама', 'Спонсорирано', 'Спонсорована', 'Χορηγούμενη',
    'Bersponsor', 'Disponsori', 'Dipromosikan', 'Được tài trợ', 'ได้รับการสนับสนุน',
    'Sponsorlu', 'ממומן', 'مُموَّل', 'ممول', '広告', '스폰서', '赞助内容', '贊助',
    'प्रायोजित', 'Publicidad', 'Annonce', 'Pubblicità', 'Anzeige', 'Promovido',
  ];
  // Short words only count on an exact match ("Ad" must not match "Admin").
  const AD_WORDS_EXACT = ['Ad', 'Ads', 'Iklan', 'Anuncio', 'Pub'];

  const norm = (s) =>
    String(s || '')
      .normalize('NFKC')
      .replace(/[\s ​-‏⁠﻿·•|:,.\-–—]/g, '')
      .toLowerCase();

  const AD_PREFIX = AD_WORDS_RAW.map(norm);
  const AD_EXACT = new Set(AD_WORDS_EXACT.map(norm).concat(AD_PREFIX));

  const dom = {
    norm,

    has(el, selector) {
      try { return !!(el && el.querySelector(selector)); } catch (_) { return false; }
    },

    text(el) {
      return el ? String(el.textContent || '').replace(/\s+/g, ' ').trim() : '';
    },

    /** innerText respects CSS (hidden obfuscation spans), textContent does not. */
    visibleText(el) {
      if (!el) return '';
      const t = typeof el.innerText === 'string' ? el.innerText : el.textContent;
      return String(t || '').replace(/\s+/g, ' ').trim();
    },

    textMatches(el, re, maxChars) {
      const t = dom.text(el);
      return re.test(maxChars ? t.slice(0, maxChars) : t);
    },

    /** True if `s` reads like a "Sponsored"/"Ad" label in any known language. */
    isAdLabel(s) {
      const n = norm(s);
      if (!n || n.length > 32) return false;
      if (AD_EXACT.has(n)) return true;
      return AD_PREFIX.some((w) => w.length >= 6 && n.startsWith(w));
    },

    /** Leaf elements (no element children) matching selector, first `limit`. */
    leaves(el, selector, limit) {
      const out = [];
      if (!el) return out;
      const all = el.querySelectorAll(selector || '*');
      for (let i = 0; i < all.length && out.length < (limit || 200); i++) {
        if (all[i].childElementCount === 0) out.push(all[i]);
      }
      return out;
    },

    /** Any heading-ish element whose text matches. */
    headingMatches(el, re) {
      if (!el) return false;
      const hs = el.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"]');
      for (const h of hs) if (re.test(dom.text(h))) return true;
      return false;
    },

    /** Small, fast, stable string hash (FNV-1a, base36). */
    hash(str) {
      let h = 0x811c9dc5;
      for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
      }
      return (h >>> 0).toString(36);
    },

    /**
     * Walk up from `el` to the ancestor that sits directly inside a container
     * with several children: a good guess at the "card" holding an element.
     */
    cardOf(el, stopAt) {
      let cur = el;
      while (cur && cur.parentElement && cur.parentElement !== stopAt) {
        if (cur.parentElement.childElementCount > 1) return cur;
        cur = cur.parentElement;
      }
      return cur;
    },

    whenRoot(fn) {
      if (document.documentElement) return fn();
      const mo = new MutationObserver(() => {
        if (document.documentElement) { mo.disconnect(); fn(); }
      });
      mo.observe(document, { childList: true });
    },
  };

  CF.dom = dom;
})(globalThis);
