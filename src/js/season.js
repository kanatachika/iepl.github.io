/*
 * Tachika Mythological Realm Theme & Chrome Controller
 * - 4 Mythological Realms x Light/Dark (Flora / Apollo / Dionysus / Hyperborea)
 * - Responsive desktop/mobile WebP cross-fade backdrop (zero white flash, zero inline style attrs)
 * - Bottom sidebar capsules: Season, Light/Dark, and 「音韵」 Sound toggle (default muted)
 * - Mobile hamburger menu (#toggle-menu), back-to-top ring (#site-backtop), reading progress bar
 * - Fixed below-fold card reveal (zero blank gap guarantee)
 */
(() => {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const SEASON_KEY = 'TachikaSeason';
  const SCHEME_KEY = 'StackColorScheme';
  const SOUND_KEY = 'TachikaSound';
  const FADE_MS = 700;
  const SPIN_DELAY_MS = 120;
  const SWITCH_MS = 450;
  const MOBILE_BP = 768;

  const SEASONS = [
    { key: 'spring', label: '春', full: '阿尔忒弥斯 · 春', realm: 'Artemis', icon: 'orn-deity-artemis' },
    { key: 'summer', label: '夏', full: '波塞冬 · 夏', realm: 'Poseidon', icon: 'orn-deity-poseidon' },
    { key: 'autumn', label: '秋', full: '丘比特 · 秋', realm: 'Cupid', icon: 'orn-deity-cupid' },
    { key: 'winter', label: '冬', full: '宙斯 · 冬', realm: 'Zeus', icon: 'orn-deity-zeus' }
  ];

  // Fallback paths if #orn-deity-* SVG sprite symbols are absent
  const SEASON_PATHS = {
    spring: ['M15.5 4.2a7.8 7.8 0 1 0 3.3 13.8a6.2 6.2 0 1 1 -3.3 -13.8z', 'M5 19l12-12m-3 0h3v3'],
    summer: ['M12 3v18', 'M7 7v4a5 5 0 0 0 10 0V7', 'M7 7l-1.5-2M17 7l1.5-2M12 3l-1.5 2M12 3l1.5 2M8 21h8'],
    autumn: ['M12 20s-7-4.5-7-9.5a4 4 0 0 1 7-2.6a4 4 0 0 1 7 2.6c0 5-7 9.5-7 9.5z', 'M4 20L20 4m-3 0h3v3'],
    winter: ['M13 2L5 13h6l-1 9 9-11h-6z']
  };

  const SCHEME_PATHS = {
    light: ['M12 12m-4 0a4 4 0 1 0 8 0a4 4 0 1 0 -8 0', 'M12 3v2m0 14v2M3 12h2m14 0h2M5.64 5.64l1.42 1.42m9.88 9.88l1.42 1.42M18.36 5.64l-1.42 1.42M7.06 16.94l-1.42 1.42'],
    dark: ['M12 3c.132 0 .263 0 .393 0a7.5 7.5 0 0 0 7.92 12.446a9 9 0 1 1 -8.313 -12.454z']
  };

  const SOUND_PATHS = {
    on: ['M11 5L6 9H3v6h3l5 4V5z', 'M15.54 8.46a5 5 0 0 1 0 7.07', 'M18.36 5.64a9 9 0 0 1 0 12.73'],
    off: ['M11 5L6 9H3v6h3l5 4V5z', 'M22 9l-6 6M16 9l6 6']
  };

  const root = document.documentElement;
  const SCRIPT_EL = document.currentScript;
  const SCRIPT_SRC = (SCRIPT_EL && SCRIPT_EL.src) || '';
  const darkMql = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  const reducedMql = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

  const seasonOf = key => SEASONS.find(s => s.key === key) || null;
  const seasonIdx = key => Math.max(0, SEASONS.findIndex(s => s.key === key));
  const readStore = key => { try { return localStorage.getItem(key) || ''; } catch { return ''; } };
  const writeStore = (key, val) => { try { localStorage.setItem(key, val); } catch {} };
  const isReduced = () => !!(reducedMql && reducedMql.matches);
  const seasonForMonth = m => (m === 12 || m <= 2 ? 'winter' : m <= 5 ? 'spring' : m <= 8 ? 'summer' : 'autumn');

  function makeIcon(cls, paths, symbolId) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', cls);
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '18');
    svg.setAttribute('height', '18');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    if (symbolId && document.getElementById && document.getElementById(symbolId)) {
      const use = document.createElementNS(SVG_NS, 'use');
      use.setAttribute('href', `#${symbolId}`);
      svg.appendChild(use);
      return svg;
    }
    for (const d of paths) {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', d);
      svg.appendChild(p);
    }
    return svg;
  }

  function normalizeBase(path) {
    if (!path) return '/';
    const p = path.startsWith('/') ? path : `/${path}`;
    return p.endsWith('/') ? p : `${p}/`;
  }

  function resolveSiteBase() {
    const meta = document.querySelector('meta[name="site-base"]');
    if (meta && meta.content) {
      try {
        const u = new URL(meta.content, window.location.origin);
        return normalizeBase(u.pathname);
      } catch {
        return normalizeBase(meta.content);
      }
    }
    if (SCRIPT_SRC) {
      try {
        const path = new URL(SCRIPT_SRC).pathname;
        const idxAssets = path.indexOf('/assets/js/');
        if (idxAssets >= 0) return normalizeBase(path.slice(0, idxAssets + 1));
        const idxJs = path.indexOf('/js/');
        if (idxJs >= 0) return normalizeBase(path.slice(0, idxJs + 1));
      } catch {}
    }
    const loc = window.location.pathname || '/';
    return (loc === '/iepl.github.io' || loc.startsWith('/iepl.github.io/')) ? '/iepl.github.io/' : '/';
  }

  const SITE_BASE = resolveSiteBase();

  function parseAssetMap() {
    const sources = [
      document.getElementById('season-backdrop'),
      SCRIPT_EL,
      document.body,
      root
    ];
    for (const node of sources) {
      const raw = node && node.getAttribute && node.getAttribute('data-season-assets');
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      } catch {}
    }
    return null;
  }

  function isSaveData() {
    try {
      const c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
      if (!c) return false;
      return c.saveData === true || c.effectiveType === '2g' || c.effectiveType === 'slow-2g';
    } catch {
      return false;
    }
  }

  function currentVariant() {
    return (window.innerWidth <= MOBILE_BP || isSaveData()) ? 'mobile' : 'desktop';
  }

  let assetMap = null;
  function seasonUrl(key, variant) {
    if (assetMap === null) assetMap = parseAssetMap() || false;
    const entry = assetMap && assetMap[key];
    if (typeof entry === 'string' && entry) return entry;
    if (entry && typeof entry === 'object') {
      const picked = entry[variant] || entry.desktop || entry.mobile;
      if (typeof picked === 'string' && picked) return picked;
    }
    return `${SITE_BASE}assets/season/${key}-${variant}.webp`;
  }

  function resolveSeason() {
    const saved = readStore(SEASON_KEY).toLowerCase();
    if (seasonOf(saved)) return saved;
    const attr = (root.dataset.season || '').toLowerCase();
    if (seasonOf(attr)) return attr;
    try {
      const q = (new URLSearchParams(window.location.search).get('season') || '').toLowerCase();
      if (seasonOf(q)) return q;
    } catch {}
    return seasonForMonth(new Date().getMonth() + 1);
  }

  let currentSeasonKey = resolveSeason();
  let lastVariant = currentVariant();
  root.dataset.season = currentSeasonKey;

  let switchTimer = 0;
  function pulseThemeTransition() {
    if (isReduced()) return;
    root.classList.add('is-theme-switching');
    if (switchTimer) window.clearTimeout(switchTimer);
    switchTimer = window.setTimeout(() => {
      root.classList.remove('is-theme-switching');
      switchTimer = 0;
    }, SWITCH_MS);
  }

  /* ---------------- Scheme (Light / Dark) ---------------- */

  function computeScheme() {
    const saved = readStore(SCHEME_KEY).toLowerCase();
    if (saved === 'dark' || saved === 'light') return saved;
    return darkMql && darkMql.matches ? 'dark' : 'light';
  }

  function currentScheme() {
    return root.dataset.scheme === 'dark' ? 'dark' : 'light';
  }

  function emit(name, detail) {
    try { window.dispatchEvent(new CustomEvent(name, { detail })); } catch {}
  }

  function refreshSchemeButton(scheme) {
    const btn = document.getElementById('scheme-toggle');
    if (!btn) return;
    const isDark = scheme === 'dark';
    const iconWrap = btn.querySelector('.scheme-toggle-icon');
    if (iconWrap) iconWrap.replaceChildren(makeIcon('scheme-icon-svg', isDark ? SCHEME_PATHS.dark : SCHEME_PATHS.light));
    const labelEl = btn.querySelector('.scheme-label-text');
    if (labelEl) labelEl.textContent = isDark ? '深色' : '浅色';
    const desc = isDark ? '切换为浅色模式（当前：深色）' : '切换为深色模式（当前：浅色）';
    btn.setAttribute('aria-pressed', String(isDark));
    btn.setAttribute('aria-label', desc);
    btn.setAttribute('title', desc);
  }

  function applyScheme(animate) {
    const next = computeScheme();
    const prev = root.dataset.scheme;
    if (animate && prev && prev !== next) pulseThemeTransition();
    if (prev !== next) {
      root.dataset.scheme = next;
      emit('onColorSchemeChange', next);
      emit('tachika:seasonchange', { season: currentSeasonKey, scheme: next, prev: currentSeasonKey, source: 'scheme' });
    }
    refreshSchemeButton(next);
    return next;
  }

  function setScheme(target, animate = true) {
    if (target !== 'light' && target !== 'dark' && target !== 'auto') return;
    writeStore(SCHEME_KEY, target);
    applyScheme(animate);
  }

  function toggleScheme() {
    const next = currentScheme() === 'dark' ? 'light' : 'dark';
    setScheme(next, true);
    if (window.TachikaFX) window.TachikaFX.play('scheme');
  }

  /* ---------------- Sound (「音韵」, default muted) ---------------- */

  function currentSound() {
    return root.dataset.sound === 'on' ? 'on' : 'off';
  }

  function refreshSoundButton(sound) {
    const btn = document.getElementById('sound-toggle');
    if (!btn) return;
    const isOn = sound === 'on';
    const iconWrap = btn.querySelector('.sound-toggle-icon');
    if (iconWrap) iconWrap.replaceChildren(makeIcon('sound-icon-svg', isOn ? SOUND_PATHS.on : SOUND_PATHS.off));
    const labelEl = btn.querySelector('.sound-label-text');
    if (labelEl) labelEl.textContent = '音韵';
    btn.classList.toggle('is-sound-on', isOn);
    const desc = isOn ? '关闭音韵音效（当前：开启）' : '开启音韵音效（当前：静音）';
    btn.setAttribute('aria-pressed', String(isOn));
    btn.setAttribute('aria-label', desc);
    btn.setAttribute('title', desc);
  }

  function setSound(state, persist = true, playConfirm = false) {
    const next = state === 'on' ? 'on' : 'off';
    root.dataset.sound = next;
    if (persist) writeStore(SOUND_KEY, next);
    refreshSoundButton(next);
    emit('tachika:soundchange', { sound: next });
    if (next === 'on' && playConfirm && window.TachikaFX) {
      window.TachikaFX.play('chord');
    }
  }

  function toggleSound() {
    const next = currentSound() === 'on' ? 'off' : 'on';
    setSound(next, true, next === 'on');
  }

  /* ---------------- Season Backdrop Cross-Fade ---------------- */

  const preloaded = new Set();
  let activeLayer = null;
  let fadeTimer = 0;
  let backdropSeq = 0;

  function ensureBackdrop() {
    let el = document.getElementById('season-backdrop') || document.querySelector('.season-backdrop');
    if (el) {
      if (!el.id) el.id = 'season-backdrop';
      if (!el.querySelector('.season-veil')) {
        const veil = document.createElement('div');
        veil.className = 'season-veil';
        el.appendChild(veil);
      }
      return el;
    }
    el = document.createElement('div');
    el.id = 'season-backdrop';
    el.className = 'season-backdrop';
    el.setAttribute('aria-hidden', 'true');
    const veil = document.createElement('div');
    veil.className = 'season-veil';
    el.appendChild(veil);
    document.body.insertBefore(el, document.body.firstChild);
    return el;
  }

  const preloadQueued = new Set();
  function preloadAdjacent(key, variant) {
    if (isSaveData()) return;
    const idx = seasonIdx(key);
    const urls = [
      seasonUrl(SEASONS[(idx + 1) % SEASONS.length].key, variant),
      seasonUrl(SEASONS[(idx + SEASONS.length - 1) % SEASONS.length].key, variant)
    ];
    for (const u of urls) {
      if (preloaded.has(u) || preloadQueued.has(u)) continue;
      preloadQueued.add(u);
      const img = new Image();
      img.onload = () => preloaded.add(u);
      img.onerror = () => preloadQueued.delete(u);
      img.src = u;
    }
  }

  function setBackdrop(key, opts = {}) {
    const s = seasonOf(key);
    if (!s) {
      if (opts.onDone) opts.onDone();
      return;
    }
    const el = ensureBackdrop();
    const veil = el.querySelector('.season-veil');
    const variant = currentVariant();
    lastVariant = variant;
    const url = seasonUrl(key, variant);
    const mySeq = ++backdropSeq;

    const swap = () => {
      if (mySeq !== backdropSeq) return;
      const oldLayers = Array.from(el.querySelectorAll('.season-bg'));
      const layer = document.createElement('div');
      layer.className = 'season-bg is-shown';
      layer.style.backgroundImage = `url("${url}")`;
      layer.style.opacity = '1';
      el.insertBefore(layer, oldLayers.length ? oldLayers[0] : veil);
      activeLayer = layer;

      for (const o of oldLayers) {
        o.classList.remove('is-shown');
        o.style.opacity = '0';
      }

      if (fadeTimer) window.clearTimeout(fadeTimer);
      const token = layer;
      fadeTimer = window.setTimeout(() => {
        if (token !== activeLayer) return;
        for (const o of oldLayers) {
          if (o !== activeLayer && o.parentNode) o.parentNode.removeChild(o);
        }
        fadeTimer = 0;
      }, isReduced() ? 20 : FADE_MS + 60);

      if (opts.onReady) opts.onReady();
      if (opts.onDone) opts.onDone();
    };

    if (preloaded.has(url)) {
      swap();
      return;
    }

    const spinTimer = opts.onSlow
      ? window.setTimeout(() => { if (mySeq === backdropSeq) opts.onSlow(); }, SPIN_DELAY_MS)
      : 0;

    const probe = new Image();
    probe.onload = () => {
      if (spinTimer) window.clearTimeout(spinTimer);
      preloaded.add(url);
      swap();
    };
    probe.onerror = () => {
      if (spinTimer) window.clearTimeout(spinTimer);
      if (mySeq === backdropSeq && opts.onDone) opts.onDone();
    };
    probe.src = url;
  }

  /* ---------------- Sidebar Controls ---------------- */

  function refreshSeasonButton(key, bump) {
    const btn = document.getElementById('season-toggle');
    const s = seasonOf(key || currentSeasonKey);
    if (!btn || !s) return;
    const iconWrap = btn.querySelector('.season-toggle-icon');
    if (iconWrap) {
      const spinner = document.createElement('span');
      spinner.className = 'season-spinner';
      iconWrap.replaceChildren(makeIcon('season-icon-svg', SEASON_PATHS[s.key], s.icon), spinner);
    }
    const labelEl = btn.querySelector('.season-current-label');
    if (labelEl && labelEl.textContent !== s.label) {
      labelEl.textContent = s.label;
      if (bump && !isReduced()) {
        labelEl.classList.remove('is-bump');
        void labelEl.offsetWidth;
        labelEl.classList.add('is-bump');
      }
    }
    const desc = `切换神域季节（当前：${s.full}）`;
    btn.setAttribute('title', desc);
    btn.setAttribute('aria-label', desc);
  }

  function makeCapsule(id, iconCls, labelCls) {
    const li = document.createElement('li');
    li.id = id;
    li.className = 'ren-crest';
    li.setAttribute('role', 'button');
    li.setAttribute('tabindex', '0');
    const icon = document.createElement('span');
    icon.className = iconCls;
    icon.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.className = labelCls;
    li.append(icon, label);
    return li;
  }

  function buildControls() {
    let seasonLi = document.getElementById('season-toggle');
    if (!seasonLi) {
      const legacy = document.getElementById('dark-mode-toggle');
      if (legacy) {
        legacy.id = 'season-toggle';
        seasonLi = legacy;
      }
    }
    if (!seasonLi) return null;

    const row = seasonLi.parentElement;
    if (row && (row.tagName === 'OL' || row.tagName === 'UL')) {
      row.classList.add('sidebar-controls-row');
    }

    seasonLi.classList.add('ren-crest');
    seasonLi.setAttribute('role', 'button');
    seasonLi.setAttribute('tabindex', '0');
    seasonLi.setAttribute('aria-live', 'polite');
    if (!seasonLi.querySelector('.season-toggle-icon')) {
      const icon = document.createElement('span');
      icon.className = 'season-toggle-icon';
      icon.setAttribute('aria-hidden', 'true');
      const wrap = document.createElement('span');
      wrap.className = 'season-label-wrap';
      const b = document.createElement('b');
      b.className = 'season-current-label';
      wrap.appendChild(b);
      seasonLi.replaceChildren(icon, wrap);
    }
    refreshSeasonButton(currentSeasonKey, false);

    let schemeLi = document.getElementById('scheme-toggle');
    if (!schemeLi && row) {
      schemeLi = makeCapsule('scheme-toggle', 'scheme-toggle-icon', 'scheme-label-text');
      row.appendChild(schemeLi);
    }
    if (schemeLi) schemeLi.classList.add('ren-crest');
    refreshSchemeButton(currentScheme());

    let soundLi = document.getElementById('sound-toggle');
    if (!soundLi && row) {
      soundLi = makeCapsule('sound-toggle', 'sound-toggle-icon', 'sound-label-text');
      row.appendChild(soundLi);
    }
    if (soundLi) soundLi.classList.add('ren-crest');
    refreshSoundButton(currentSound());

    return { seasonLi, schemeLi, soundLi };
  }

  function bindActivate(el, handler) {
    if (!el || el.dataset.bound) return;
    el.dataset.bound = '1';
    el.addEventListener('click', handler);
    el.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
        e.preventDefault();
        handler();
      }
    });
  }

  function applySeason(key, opts = {}, done) {
    const s = seasonOf(key);
    if (!s) {
      if (typeof done === 'function') done();
      return;
    }
    const li = opts.li || document.getElementById('season-toggle');
    const prev = currentSeasonKey;
    currentSeasonKey = s.key;
    if (opts.persist !== false) writeStore(SEASON_KEY, s.key);
    if (opts.animate !== false && prev !== s.key) pulseThemeTransition();
    root.dataset.season = s.key;

    const setBusy = on => {
      if (!li) return;
      li.classList.toggle('is-loading', on);
      li.setAttribute('aria-busy', String(on));
    };

    const url = seasonUrl(s.key, currentVariant());
    if (preloaded.has(url)) refreshSeasonButton(s.key, prev !== s.key);

    setBackdrop(s.key, {
      onSlow: () => setBusy(true),
      onReady: () => {
        setBusy(false);
        refreshSeasonButton(s.key, prev !== s.key);
      },
      onDone: () => {
        setBusy(false);
        if (typeof done === 'function') done();
      }
    });

    if (prev !== s.key) {
      emit('tachika:seasonchange', {
        season: s.key,
        scheme: currentScheme(),
        prev,
        source: opts.source || 'user'
      });
    }
  }

  /* ---------------- Mobile Menu ---------------- */

  function bindMobileMenu() {
    const btn = document.getElementById('toggle-menu');
    const menu = document.getElementById('main-menu') || document.querySelector('.left-sidebar .menu');
    if (!btn || !menu || btn.dataset.menuBound) return;
    btn.dataset.menuBound = '1';

    const setOpen = open => {
      document.body.classList.toggle('show-menu', open);
      menu.classList.toggle('show', open);
      btn.classList.toggle('is-active', open);
      btn.setAttribute('aria-expanded', String(open));
    };
    btn.setAttribute('aria-expanded', 'false');

    btn.addEventListener('click', () => {
      setOpen(!document.body.classList.contains('show-menu'));
      if (window.TachikaFX) window.TachikaFX.play('tap');
    });

    menu.addEventListener('click', e => {
      if (window.innerWidth <= MOBILE_BP && e.target.closest('a')) setOpen(false);
    });

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && document.body.classList.contains('show-menu')) setOpen(false);
    });
  }

  /* ---------------- Back-To-Top & Reading Progress ---------------- */

  function cleanupLegacyBackTop() {
    const oldBtn = document.getElementById('backTopBtn');
    if (oldBtn && oldBtn.parentNode) oldBtn.parentNode.removeChild(oldBtn);
    if (typeof window.onscroll === 'function') window.onscroll = null;
  }

  function mountScrollChrome() {
    cleanupLegacyBackTop();
    window.addEventListener('load', cleanupLegacyBackTop, { once: true });

    const r = 19;
    const c = 2 * Math.PI * r;
    let backTop = document.getElementById('site-backtop');
    if (!backTop) {
      backTop = document.createElement('button');
      backTop.id = 'site-backtop';
      backTop.type = 'button';
      backTop.setAttribute('aria-label', '返回顶部');
      backTop.setAttribute('title', '返回顶部');

      const ring = document.createElementNS(SVG_NS, 'svg');
      ring.setAttribute('class', 'site-backtop__ring');
      ring.setAttribute('viewBox', '0 0 42 42');
      ring.setAttribute('aria-hidden', 'true');
      const track = document.createElementNS(SVG_NS, 'circle');
      track.setAttribute('class', 'site-backtop__track');
      track.setAttribute('cx', '21');
      track.setAttribute('cy', '21');
      track.setAttribute('r', String(r));
      const prog = document.createElementNS(SVG_NS, 'circle');
      prog.setAttribute('class', 'site-backtop__progress');
      prog.setAttribute('cx', '21');
      prog.setAttribute('cy', '21');
      prog.setAttribute('r', String(r));
      prog.setAttribute('stroke-dasharray', c.toFixed(2));
      prog.setAttribute('stroke-dashoffset', c.toFixed(2));
      ring.append(track, prog);

      const arrow = makeIcon('site-backtop__arrow', ['M12 19V5M5 12l7-7 7 7']);
      backTop.append(ring, arrow);
      document.body.appendChild(backTop);

      backTop.addEventListener('click', () => {
        window.scrollTo({ top: 0, behavior: isReduced() ? 'auto' : 'smooth' });
      });
    }

    let progressWrap = null;
    let progressBar = null;
    if (document.body.classList.contains('article-page')) {
      progressWrap = document.querySelector('.reading-progress');
      if (!progressWrap) {
        progressWrap = document.createElement('div');
        progressWrap.className = 'reading-progress';
        progressWrap.setAttribute('aria-hidden', 'true');
        const bar = document.createElement('div');
        bar.className = 'reading-progress__bar';
        progressWrap.appendChild(bar);
        document.body.appendChild(progressWrap);
      }
      progressBar = progressWrap.querySelector('.reading-progress__bar');
    }

    const ringCircle = backTop.querySelector('.site-backtop__progress');
    let rafId = 0;

    const update = () => {
      rafId = 0;
      const y = window.scrollY || document.documentElement.scrollTop || 0;
      const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      const ratio = max > 0 ? Math.min(1, Math.max(0, y / max)) : 0;
      backTop.classList.toggle('is-visible', y > 240);
      if (ringCircle) ringCircle.style.strokeDashoffset = (c * (1 - ratio)).toFixed(2);
      if (progressWrap) progressWrap.classList.toggle('is-active', ratio > 0.002);
      if (progressBar) progressBar.style.width = `${(ratio * 100).toFixed(2)}%`;
    };

    const schedule = () => {
      if (!rafId) rafId = window.requestAnimationFrame(update);
    };
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });
    update();
  }

  /* ---------------- Below-Fold Reveal (Zero Blank Gap Fix) ---------------- */

  function initBelowFoldReveal() {
    if (isReduced() || !('IntersectionObserver' in window)) return;
    const cards = document.querySelectorAll('.article-list > article, .article-list--compact article, .work-item');
    if (!cards.length) return;

    const thresholdY = window.innerHeight * 1.15;
    const pending = new Set();
    for (const card of cards) {
      if (card.getBoundingClientRect().top > thresholdY) {
        card.classList.add('reveal-pending');
        pending.add(card);
      }
    }
    if (!pending.size) return;

    let io = null;
    const reveal = el => {
      if (!pending.has(el)) return;
      pending.delete(el);
      if (io) io.unobserve(el);
      el.classList.add('is-revealed');
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        el.removeEventListener('transitionend', onEnd);
        el.classList.remove('reveal-pending', 'is-revealed');
      };
      const onEnd = e => {
        if (e.target === el && (e.propertyName === 'opacity' || e.propertyName === 'transform')) finish();
      };
      el.addEventListener('transitionend', onEnd);
      window.setTimeout(finish, 550);
    };

    io = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) reveal(entry.target);
      }
    }, { rootMargin: '200px 0px 80px 0px', threshold: 0.01 });

    for (const el of pending) io.observe(el);

    let scrollRaf = 0;
    const sweepNear = (forceAll) => {
      scrollRaf = 0;
      const limit = forceAll ? Infinity : window.innerHeight * 1.3;
      for (const el of Array.from(pending)) {
        if (el.getBoundingClientRect().top <= limit) reveal(el);
      }
      if (!pending.size) {
        window.removeEventListener('scroll', onScroll);
        if (io) { io.disconnect(); io = null; }
      }
    };
    const onScroll = () => {
      if (!scrollRaf) scrollRaf = window.requestAnimationFrame(() => sweepNear(false));
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.setTimeout(() => sweepNear(false), 900);
    window.setTimeout(() => sweepNear(true), 2400);
  }

  /* ---------------- Global Sync & Init ---------------- */

  if (darkMql && typeof darkMql.addEventListener === 'function') {
    darkMql.addEventListener('change', () => {
      queueMicrotask(() => applyScheme(false));
      window.setTimeout(() => applyScheme(false), 0);
    });
  }

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    if (resizeTimer) window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      resizeTimer = 0;
      const v = currentVariant();
      if (v !== lastVariant) setBackdrop(currentSeasonKey);
    }, 180);
  }, { passive: true });

  window.addEventListener('storage', e => {
    if (!e) return;
    if (e.key === SEASON_KEY && e.newValue && seasonOf(e.newValue.toLowerCase())) {
      applySeason(e.newValue.toLowerCase(), { persist: false, source: 'storage' });
    } else if (e.key === SCHEME_KEY) {
      applyScheme(true);
    } else if (e.key === SOUND_KEY) {
      setSound(e.newValue === 'on' ? 'on' : 'off', false, false);
    }
  });

  function init() {
    applyScheme(false);
    setSound(readStore(SOUND_KEY) === 'on' ? 'on' : 'off', false, false);
    setBackdrop(currentSeasonKey);

    const controls = buildControls();
    if (controls) {
      if (controls.seasonLi && !controls.seasonLi.dataset.preloadBound) {
        controls.seasonLi.dataset.preloadBound = '1';
        const warmAdjacent = () => preloadAdjacent(currentSeasonKey, currentVariant());
        controls.seasonLi.addEventListener('pointerenter', warmAdjacent, { passive: true });
        controls.seasonLi.addEventListener('focus', warmAdjacent, { passive: true });
      }
      bindActivate(controls.seasonLi, () => {
        const next = SEASONS[(seasonIdx(currentSeasonKey) + 1) % SEASONS.length].key;
        applySeason(next, { li: controls.seasonLi, source: 'user' });
        preloadAdjacent(next, currentVariant());
        if (window.TachikaFX) window.TachikaFX.play('season');
      });
      bindActivate(controls.schemeLi, toggleScheme);
      bindActivate(controls.soundLi, toggleSound);
    }

    bindMobileMenu();
    mountScrollChrome();
    initBelowFoldReveal();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.TachikaSeasonUI = {
    set: applySeason,
    current: () => currentSeasonKey,
    setScheme,
    currentScheme,
    setSound,
    currentSound
  };
})();
