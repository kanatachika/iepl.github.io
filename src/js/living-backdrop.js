/*
 * Tachika Living Oil-Painting Backdrop Engine
 * Zero-dependency, CSP-safe ES2020 canvas engine aligned pixel-for-pixel to
 * the active .season-bg wallpaper via background-size: cover projection.
 *
 * Effects (single HiDPI canvas, <=30fps, zero shadowBlur, pre-baked sprites):
 *   1. Flowing Water (dual counter-drifting caustic web + perspective shimmers + lamp reflections)
 *   2. Breathing Lanterns / Braziers / Candlelight (multi-sine flicker + rising sparks)
 *   3. Rising Steam / Mist / Incense / Spray / Heat Plumes (multi-lobe offscreen wisp sprites)
 *   4. Twinkling Stars / Fireflies / Bioluminescence / Slow Sacred Eye Blinking
 *   5. Zeus Distant Storm-Cloud Sheet Lightning (winter only, double-flicker + pool reflection)
 *
 * Accessibility & Perf:
 *   - DPR <= 1.5 mobile / <= 2 desktop
 *   - Throttled <= 30fps
 *   - Halved/lightened particles on mobile & Save-Data
 *   - Paused immediately on document.hidden
 *   - Single calm static frame on prefers-reduced-motion: reduce (no loop, no lightning)
 *   - Scheme-aware (light/dark) blending intensity so cards stay >= 4.5:1 readable
 *   - Internal canvas cross-fade between seasons (zero inline style attributes / CSS mutation)
 */
(() => {
  'use strict';

  const SEASONS = ['spring', 'summer', 'autumn', 'winter'];
  const STORAGE_KEY = 'TachikaSeason';
  const FRAME_MS = 1000 / 30;
  const FADE_MS = 650;
  const SCHEME_LERP_MS = 380;
  const RESIZE_DEBOUNCE_MS = 150;
  const TWO_PI = Math.PI * 2;

  const SEASON_WATER_PALETTE = {
    spring: {
      caustic: 'rgba(186, 232, 224, 0.50)',
      shimmer: [224, 246, 242],
      reflect: [232, 244, 255],
      speed: 0.72,
      causticAlpha: 0.24,
      shimmerAlpha: 0.28,
      rings: false,
      ice: false
    },
    summer: {
      caustic: 'rgba(255, 244, 198, 0.62)',
      shimmer: [168, 234, 252],
      reflect: [255, 224, 146],
      speed: 1.18,
      causticAlpha: 0.34,
      shimmerAlpha: 0.34,
      rings: false,
      ice: false
    },
    autumn: {
      caustic: 'rgba(255, 206, 152, 0.52)',
      shimmer: [255, 196, 144],
      reflect: [255, 178, 118],
      speed: 0.62,
      causticAlpha: 0.22,
      shimmerAlpha: 0.28,
      rings: true,
      ice: false
    },
    winter: {
      caustic: 'rgba(188, 214, 255, 0.36)',
      shimmer: [204, 222, 252],
      reflect: [255, 184, 108],
      speed: 0.26,
      causticAlpha: 0.14,
      shimmerAlpha: 0.19,
      rings: false,
      ice: true
    }
  };

  const LAMP_PALETTES = {
    amber: { inner: [255, 216, 134], mid: [242, 138, 48], outer: [190, 74, 20], warm: true },
    warm: { inner: [255, 212, 130], mid: [238, 132, 46], outer: [184, 70, 20], warm: true },
    gold: { inner: [255, 234, 168], mid: [236, 180, 78], outer: [182, 118, 28], warm: true },
    candle: { inner: [255, 224, 142], mid: [248, 138, 42], outer: [196, 68, 16], warm: true },
    fire: { inner: [255, 220, 132], mid: [255, 112, 34], outer: [188, 42, 12], warm: true },
    brazier: { inner: [255, 220, 132], mid: [255, 112, 34], outer: [188, 42, 12], warm: true },
    torch: { inner: [255, 216, 126], mid: [248, 116, 36], outer: [186, 48, 14], warm: true },
    rose: { inner: [255, 212, 206], mid: [232, 120, 128], outer: [162, 54, 74], warm: true },
    crimson: { inner: [255, 194, 178], mid: [222, 86, 92], outer: [148, 34, 52], warm: true },
    moon: { inner: [242, 250, 255], mid: [176, 214, 238], outer: [88, 136, 174], warm: false },
    silver: { inner: [242, 248, 255], mid: [184, 210, 236], outer: [96, 132, 172], warm: false },
    cool: { inner: [226, 244, 255], mid: [132, 188, 236], outer: [64, 112, 176], warm: false },
    blue: { inner: [218, 238, 255], mid: [108, 168, 242], outer: [46, 92, 176], warm: false },
    cyan: { inner: [224, 252, 255], mid: [104, 208, 238], outer: [34, 124, 176], warm: false },
    sea: { inner: [224, 252, 255], mid: [104, 208, 238], outer: [34, 124, 176], warm: false },
    sun: { inner: [255, 248, 208], mid: [248, 206, 112], outer: [198, 136, 44], warm: false },
    lightning: { inner: [248, 250, 255], mid: [188, 212, 255], outer: [88, 122, 216], warm: false }
  };

  const reducedMql = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const coarseMql = window.matchMedia ? window.matchMedia('(pointer: coarse)') : null;

  let canvas = null;
  let ctx = null;
  let waterBuf = null;
  let waterCtx = null;
  let vw = 0;
  let vh = 0;
  let dpr = 1;
  let isMobile = false;
  let isSaveData = false;
  let density = 1;

  let rafId = 0;
  let lastFrameMs = 0;
  let simTime = 0;
  let paused = false;
  let resizeTimer = 0;

  let currentSeason = '';
  let prevSeason = '';
  let fadeStartMs = 0;
  let fadeActive = false;
  let schemeBlend = 1; // 1 = dark, 0 = light
  let schemeTarget = 1;
  let variant = 'desktop';
  let lastBgEl = null;
  let projCache = Object.create(null);

  let sprites = null;
  const sceneCache = Object.create(null);
  let activeLightning = null;
  let nextLightningAt = 6.8 + Math.random() * 6.0;
  let lastFlashZone = -1;
  let frameCounter = 0;

  const isReduced = () => !!(reducedMql && reducedMql.matches);
  const isDarkScheme = () => document.documentElement.dataset.scheme === 'dark';
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const smoothstep = t => { const c = clamp(t, 0, 1); return c * c * (3 - 2 * c); };
  const lerp = (a, b, t) => a + (b - a) * t;
  const byMonth = m => (m === 12 || m <= 2 ? 'winter' : m <= 5 ? 'spring' : m <= 8 ? 'summer' : 'autumn');

  function hashSeed(n) {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
    return x - Math.floor(x);
  }

  function resolveSeason() {
    const attr = (document.documentElement.dataset.season || '').toLowerCase();
    if (SEASONS.includes(attr)) return attr;
    try {
      const saved = (localStorage.getItem(STORAGE_KEY) || '').toLowerCase();
      if (SEASONS.includes(saved)) return saved;
    } catch {}
    try {
      const q = (new URLSearchParams(window.location.search).get('season') || '').toLowerCase();
      if (SEASONS.includes(q)) return q;
    } catch {}
    return byMonth(new Date().getMonth() + 1);
  }

  function detectSaveData() {
    try {
      const c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
      return !!(c && (c.saveData === true || c.effectiveType === '2g' || c.effectiveType === 'slow-2g'));
    } catch {
      return false;
    }
  }

  function activeBgElement() {
    const root = document.getElementById('season-backdrop') || document.querySelector('.season-backdrop');
    if (!root) return null;
    return root.querySelector('.season-bg.is-shown') || root.querySelector('.season-bg') || null;
  }

  function invalidateProjectionCache() {
    projCache = Object.create(null);
  }

  function detectVariant(force) {
    const bgEl = activeBgElement();
    if (!force && bgEl === lastBgEl && variant) return variant;
    lastBgEl = bgEl;
    invalidateProjectionCache();
    if (bgEl && window.getComputedStyle) {
      const bg = window.getComputedStyle(bgEl).backgroundImage || '';
      if (bg.includes('-mobile.')) { variant = 'mobile'; return variant; }
      if (bg.includes('-desktop.')) { variant = 'desktop'; return variant; }
    }
    variant = (window.innerWidth <= 768 || isSaveData) ? 'mobile' : 'desktop';
    return variant;
  }

  function getAnchorsRoot() {
    const data = window.TachikaSeasonAnchors;
    return data && typeof data === 'object' ? data : null;
  }

  function getSeasonSpec(season, targetVariant) {
    const root = getAnchorsRoot();
    const s = root && root[season];
    if (!s) return null;
    return s[targetVariant] || s.desktop || s.mobile || null;
  }

  /**
   * Exact background-size: cover; background-position: center projection.
   * Uses the active .season-bg bounding box (handles both inset: 0 and inset: -14px).
   */
  function computeCoverRect(imgW, imgH, bgEl) {
    let bx = 0, by = 0, bw = vw, bh = vh;
    if (bgEl && typeof bgEl.getBoundingClientRect === 'function') {
      const r = bgEl.getBoundingClientRect();
      if (r.width > 10 && r.height > 10) {
        bx = r.left;
        by = r.top;
        bw = r.width;
        bh = r.height;
      }
    }
    const safeW = imgW > 0 ? imgW : (variant === 'mobile' ? 720 : 1600);
    const safeH = imgH > 0 ? imgH : (variant === 'mobile' ? 1280 : 900);
    const scale = Math.max(bw / safeW, bh / safeH);
    const drawW = safeW * scale;
    const drawH = safeH * scale;
    return {
      x: bx + (bw - drawW) * 0.5,
      y: by + (bh - drawH) * 0.5,
      w: drawW,
      h: drawH,
      scale,
      imgW: safeW,
      imgH: safeH
    };
  }

  function getProjection(season, targetVariant) {
    const sKey = season || currentSeason;
    const vKey = targetVariant || variant;
    const cacheKey = `${sKey}:${vKey}`;
    if (projCache[cacheKey]) return projCache[cacheKey];
    const spec = getSeasonSpec(sKey, vKey);
    const defW = vKey === 'mobile' ? 720 : 1600;
    const defH = vKey === 'mobile' ? 1280 : 900;
    const rect = computeCoverRect(spec && spec.w ? spec.w : defW, spec && spec.h ? spec.h : defH, activeBgElement());
    projCache[cacheKey] = rect;
    return rect;
  }

  /* ---------------- Offscreen Pre-Baked Sprite Atlas ---------------- */

  function mkCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }

  function rgba(rgb, a) {
    return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;
  }

  function parseHexRgb(hex) {
    if (typeof hex !== 'string') return null;
    const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
    if (!m) return null;
    const h = m[1].length === 3 ? m[1].split('').map(c => c + c).join('') : m[1];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }

  function resolveLampKey(color) {
    if (typeof color === 'string') {
      const k = color.toLowerCase();
      if (LAMP_PALETTES[k]) return k;
      if (k.includes('fire') || k.includes('brazier') || k.includes('ember')) return 'fire';
      if (k.includes('candle')) return 'candle';
      if (k.includes('gold') || k.includes('sun')) return 'gold';
      if (k.includes('rose') || k.includes('pink')) return 'rose';
      if (k.includes('crimson') || k.includes('red')) return 'crimson';
      if (k.includes('moon') || k.includes('silver')) return 'moon';
      if (k.includes('cyan') || k.includes('aqua') || k.includes('teal') || k.includes('sea')) return 'cyan';
      if (k.includes('blue') || k.includes('ice') || k.includes('lapis')) return 'blue';
      if (k.includes('light')) return 'lightning';
    }
    return 'amber';
  }

  function makeGlowSprite(size, pal) {
    const c = mkCanvas(size, size);
    const g = c.getContext('2d');
    const h = size * 0.5;
    const gr = g.createRadialGradient(h, h, 0, h, h, h);
    gr.addColorStop(0.0, rgba(pal.inner, 0.96));
    gr.addColorStop(0.16, rgba(pal.inner, 0.62));
    gr.addColorStop(0.36, rgba(pal.mid, 0.30));
    gr.addColorStop(0.64, rgba(pal.outer, 0.085));
    gr.addColorStop(1.0, rgba(pal.outer, 0.0));
    g.fillStyle = gr;
    g.fillRect(0, 0, size, size);
    return c;
  }

  function makeCustomGlow(rgb) {
    const pal = {
      inner: [Math.min(255, rgb[0] + 65), Math.min(255, rgb[1] + 65), Math.min(255, rgb[2] + 65)],
      mid: rgb,
      outer: [Math.max(0, rgb[0] - 48), Math.max(0, rgb[1] - 48), Math.max(0, rgb[2] - 48)]
    };
    return makeGlowSprite(128, pal);
  }

  function makeCoreSprite() {
    const size = 64;
    const c = mkCanvas(size, size);
    const g = c.getContext('2d');
    const h = size * 0.5;
    const gr = g.createRadialGradient(h, h, 0, h, h, h);
    gr.addColorStop(0.0, 'rgba(255,253,242,1)');
    gr.addColorStop(0.22, 'rgba(255,232,172,0.82)');
    gr.addColorStop(0.55, 'rgba(255,180,92,0.22)');
    gr.addColorStop(1.0, 'rgba(255,160,64,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, size, size);
    return c;
  }

  function makeFlareSprite() {
    const size = 96;
    const c = mkCanvas(size, size);
    const g = c.getContext('2d');
    const h = size * 0.5;

    // Soft core halo
    const gr = g.createRadialGradient(h, h, 0, h, h, h * 0.55);
    gr.addColorStop(0.0, 'rgba(255,255,255,0.95)');
    gr.addColorStop(0.22, 'rgba(255,248,228,0.48)');
    gr.addColorStop(1.0, 'rgba(255,244,216,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, size, size);

    // Subtle 4-point optical diffraction spikes
    const spike = (rot, len, thick) => {
      g.save();
      g.translate(h, h);
      g.rotate(rot);
      const sg = g.createLinearGradient(-len, 0, len, 0);
      sg.addColorStop(0.0, 'rgba(255,255,255,0)');
      sg.addColorStop(0.42, 'rgba(255,252,240,0.45)');
      sg.addColorStop(0.50, 'rgba(255,255,255,0.92)');
      sg.addColorStop(0.58, 'rgba(255,252,240,0.45)');
      sg.addColorStop(1.0, 'rgba(255,255,255,0)');
      g.fillStyle = sg;
      g.beginPath();
      g.moveTo(-len, 0);
      g.quadraticCurveTo(0, -thick, len, 0);
      g.quadraticCurveTo(0, thick, -len, 0);
      g.closePath();
      g.fill();
      g.restore();
    };
    spike(0, h * 0.94, 2.1);
    spike(Math.PI * 0.5, h * 0.94, 2.1);
    spike(Math.PI * 0.25, h * 0.44, 1.1);
    spike(-Math.PI * 0.25, h * 0.44, 1.1);
    return c;
  }

  function makeWispSprite(rgb, curled) {
    const size = 128;
    const c = mkCanvas(size, size);
    const g = c.getContext('2d');
    const lobes = curled
      ? [
          [64, 68, 36, 0.22], [50, 56, 30, 0.18], [78, 52, 28, 0.16],
          [60, 40, 25, 0.14], [46, 78, 26, 0.13], [82, 74, 24, 0.12],
          [68, 86, 22, 0.10], [56, 28, 19, 0.08]
        ]
      : [
          [64, 64, 48, 0.16], [42, 60, 34, 0.14], [86, 62, 34, 0.14],
          [56, 48, 28, 0.12], [74, 78, 30, 0.12], [32, 70, 24, 0.09],
          [96, 68, 24, 0.09], [64, 38, 24, 0.08]
        ];
    for (const [lx, ly, lr, la] of lobes) {
      const gr = g.createRadialGradient(lx, ly, 0, lx, ly, lr);
      gr.addColorStop(0.0, rgba(rgb, la));
      gr.addColorStop(0.45, rgba(rgb, la * 0.58));
      gr.addColorStop(1.0, rgba(rgb, 0));
      g.fillStyle = gr;
      g.beginPath();
      g.arc(lx, ly, lr, 0, TWO_PI);
      g.fill();
    }
    return c;
  }

  /**
   * Generates a seamless toroidal-wrapped caustic interference texture.
   * Dual counter-drifting tiled copies create organic rippling water caustics.
   */
  function makeCausticTile(rgb) {
    const w = 160;
    const h = 96;
    const c = mkCanvas(w, h);
    const g = c.getContext('2d');
    const img = g.createImageData(w, h);
    const d = img.data;
    const [r, gr, b] = rgb;
    for (let y = 0; y < h; y++) {
      const ny = (y / h) * TWO_PI;
      for (let x = 0; x < w; x++) {
        const nx = (x / w) * TWO_PI;
        const w1 = Math.sin(nx * 2 + Math.sin(ny * 2) * 1.15);
        const w2 = Math.sin(ny * 3 - Math.cos(nx * 2 + ny) * 1.1);
        const w3 = Math.cos(nx * 3 - ny * 2 + Math.sin(nx + ny * 2) * 0.8);
        const w4 = Math.sin(nx + ny * 2 + Math.cos(nx * 3 - ny) * 0.7);
        const sum = (Math.abs(w1 + w2 * 0.75) + Math.abs(w3 + w4 * 0.65)) * 0.5;
        const ridge = Math.max(0, 1 - sum * 0.92);
        const v = Math.pow(ridge, 2.35);
        const idx = (y * w + x) * 4;
        d[idx] = r;
        d[idx + 1] = gr;
        d[idx + 2] = b;
        d[idx + 3] = Math.min(255, Math.round(v * 235));
      }
    }
    g.putImageData(img, 0, 0);
    return c;
  }

  function buildSprites() {
    const glows = Object.create(null);
    for (const [k, pal] of Object.entries(LAMP_PALETTES)) {
      glows[k] = makeGlowSprite(128, pal);
    }
    return {
      glows,
      customGlows: Object.create(null),
      core: makeCoreSprite(),
      flare: makeFlareSprite(),
      wisps: {
        silverMist: makeWispSprite([224, 238, 242], false),
        silverCurl: makeWispSprite([228, 242, 246], true),
        seaSpray: makeWispSprite([222, 244, 250], false),
        warmIncense: makeWispSprite([248, 224, 198], true),
        warmVapor: makeWispSprite([252, 230, 210], false),
        frostMist: makeWispSprite([210, 226, 250], false),
        heatHaze: makeWispSprite([255, 196, 134], true)
      },
      caustics: {
        spring: makeCausticTile([192, 238, 228]),
        summer: makeCausticTile([234, 252, 236]),
        autumn: makeCausticTile([255, 212, 158]),
        winter: makeCausticTile([194, 218, 255])
      }
    };
  }

  function getLampSprite(color) {
    if (typeof color === 'string' && color.startsWith('#')) {
      if (!sprites.customGlows[color]) {
        const rgb = parseHexRgb(color);
        sprites.customGlows[color] = rgb ? makeCustomGlow(rgb) : sprites.glows.amber;
      }
      return sprites.customGlows[color];
    }
    const key = resolveLampKey(color);
    return sprites.glows[key] || sprites.glows.amber;
  }

  /* ---------------- Scene State Builders (Seeded, Zero GC Churn) ---------------- */

  function buildSceneState(season, targetVariant) {
    const spec = getSeasonSpec(season, targetVariant) || {
      w: targetVariant === 'mobile' ? 720 : 1600,
      h: targetVariant === 'mobile' ? 1280 : 900,
      waterZones: [],
      lamps: [],
      steamSources: [],
      blinkPoints: [],
      lightningZones: []
    };

    const waterZones = (spec.waterZones || []).map((z, i) => ({
      x: Number(z.x) || 0.5,
      y: Number(z.y) || 0.8,
      rx: Number(z.rx != null ? z.rx : (z.w != null ? z.w * 0.5 : 0.25)),
      ry: Number(z.ry != null ? z.ry : (z.h != null ? z.h * 0.5 : 0.12)),
      points: Array.isArray(z.points) && z.points.length >= 3 ? z.points : null,
      rot: Number(z.rot) || 0,
      kind: String(z.kind || ''),
      seed: i * 1.7 + hashSeed(i + season.length) * 10
    }));

    const lamps = (spec.lamps || []).map((l, i) => {
      const colorStr = String(l.color || 'amber').toLowerCase();
      const key = resolveLampKey(colorStr);
      const pal = LAMP_PALETTES[key] || LAMP_PALETTES.amber;
      const kind = String(l.kind || (key === 'fire' || key === 'brazier' ? 'brazier' : key === 'candle' ? 'candle' : key === 'moon' ? 'moon' : (key === 'sun' || key === 'gold') ? 'sun' : 'lantern')).toLowerCase();
      const isFlame = kind === 'brazier' || kind === 'fire' || kind === 'candle' || kind === 'torch';
      const baseSparkCount = (kind === 'brazier' || kind === 'fire' || kind === 'torch') ? 8
        : kind === 'candle' ? 2 : 0;
      const sparkCount = baseSparkCount > 0 ? Math.max(1, Math.round(baseSparkCount * density)) : 0;
      const sparks = [];
      for (let s = 0; s < sparkCount; s++) {
        sparks.push({
          phase: hashSeed(i * 31 + s * 7 + 1),
          speed: 0.24 + hashSeed(i * 19 + s * 11 + 2) * 0.34,
          driftX: (hashSeed(i * 23 + s * 5 + 3) - 0.5) * 0.65,
          amp: 0.08 + hashSeed(i * 13 + s * 17 + 4) * 0.16,
          size: 0.7 + hashSeed(i * 29 + s * 3 + 5) * 0.85,
          freq: 2.2 + hashSeed(i * 37 + s * 13 + 6) * 2.8
        });
      }
      return {
        x: Number(l.x) || 0.5,
        y: Number(l.y) || 0.5,
        r: Number(l.r) || 0.09,
        color: colorStr,
        key,
        kind,
        isFlame,
        isCelestial: kind === 'moon' || kind === 'sun',
        seed: i * 2.31 + hashSeed(i * 5 + season.charCodeAt(0)) * 12,
        sparks
      };
    });

    const steamSources = (spec.steamSources || []).map((st, i) => {
      const kind = String(st.kind || 'mist').toLowerCase();
      const baseCount = kind === 'incense' || kind === 'smoke' ? 8
        : kind === 'spray' || kind === 'sea' ? 7
        : kind === 'heat' ? 4
        : kind === 'fountain' ? 6 : 6;
      const count = Math.max(2, Math.round(baseCount * density));
      const puffs = [];
      for (let p = 0; p < count; p++) {
        puffs.push({
          phase: p / count + hashSeed(i * 17 + p * 7) * (0.6 / count),
          speed: 0.075 + hashSeed(i * 11 + p * 13 + 9) * 0.065,
          ox: (hashSeed(i * 23 + p * 5 + 4) - 0.5) * 0.72,
          scale0: 0.55 + hashSeed(i * 31 + p * 3 + 2) * 0.35,
          rot0: hashSeed(i * 41 + p * 19) * TWO_PI,
          rotSpd: (hashSeed(i * 43 + p * 2) - 0.5) * 0.25,
          curlAmp: 0.14 + hashSeed(i * 29 + p * 11) * 0.22
        });
      }
      return {
        x: Number(st.x) || 0.5,
        y: Number(st.y) || 0.7,
        w: Number(st.w != null ? st.w : (st.r != null ? st.r * 2 : 0.2)),
        h: Number(st.h != null ? st.h : (st.r != null ? st.r * 2 : 0.15)),
        kind,
        seed: i * 1.9 + hashSeed(i + 40) * 8,
        puffs
      };
    });

    const eyeGroups = [];
    const blinkPoints = (spec.blinkPoints || []).map((bp, i) => {
      const kind = String(bp.kind || 'star').toLowerCase();
      const s1 = hashSeed(i * 13 + season.charCodeAt(1));
      const s2 = hashSeed(i * 29 + season.charCodeAt(0) + 7);
      const isEye = kind === 'owl' || kind === 'eye' || kind === 'statue';
      const isFirefly = kind === 'firefly' || kind === 'mote' || kind === 'bio' || kind === 'bioluminescence' || kind === 'ember' || kind === 'spark';
      const bx = Number(bp.x) || 0.5;
      const by = Number(bp.y) || 0.3;
      let seed = s1 * TWO_PI;
      let period = isEye ? (4.0 + s2 * 3.2) : isFirefly ? (3.2 + s2 * 3.4) : (2.8 + s2 * 4.4);
      let doubleBlink = isEye && s2 > 0.62;
      if (isEye) {
        const mate = eyeGroups.find(g => Math.abs(g.x - bx) < 0.045 && Math.abs(g.y - by) < 0.018);
        if (mate) {
          seed = mate.seed;
          period = mate.period;
          doubleBlink = mate.doubleBlink;
        } else {
          eyeGroups.push({ x: bx, y: by, seed, period, doubleBlink });
        }
      }
      return {
        x: bx,
        y: by,
        kind,
        isEye,
        isFirefly,
        color: bp.color || (kind === 'owl' || kind === 'eye' ? 'amber' : kind === 'statue' ? 'gold' : kind === 'bio' || kind === 'bioluminescence' ? 'cyan' : kind === 'firefly' || kind === 'mote' ? 'gold' : kind === 'ember' || kind === 'spark' ? 'lightning' : 'silver'),
        seed,
        period,
        doubleBlink,
        driftX: isFirefly && kind !== 'spark' ? (10 + s2 * 16) : 0,
        driftY: isFirefly && kind !== 'spark' ? (6 + s1 * 12) : 0,
        r: Number(bp.r) || 0
      };
    });

    const lightningZones = (spec.lightningZones || []).map((lz, i) => ({
      x: Number(lz.x) || 0.5,
      y: Number(lz.y) || 0.2,
      rx: Number(lz.rx != null ? lz.rx : (lz.w != null ? lz.w * 0.5 : 0.22)),
      ry: Number(lz.ry != null ? lz.ry : (lz.h != null ? lz.h * 0.5 : 0.12)),
      horizonY: lz.horizonY != null ? Number(lz.horizonY) : null,
      poolY: lz.poolY != null ? Number(lz.poolY) : null,
      seed: i * 5.7 + 1.3
    }));

    return { season, variant: targetVariant, w: spec.w, h: spec.h, waterZones, lamps, steamSources, blinkPoints, lightningZones };
  }

  function getSceneState(season, targetVariant) {
    const key = `${season}:${targetVariant}:${density.toFixed(2)}`;
    if (!sceneCache[key]) sceneCache[key] = buildSceneState(season, targetVariant);
    return sceneCache[key];
  }

  /* ---------------- Canvas Setup & Sizing ---------------- */

  function ensureCanvas() {
    if (canvas && canvas.isConnected) return canvas;
    canvas = document.getElementById('living-backdrop');
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.id = 'living-backdrop';
      canvas.setAttribute('aria-hidden', 'true');
      const backdrop = document.getElementById('season-backdrop') || document.querySelector('.season-backdrop');
      if (backdrop) {
        const veil = backdrop.querySelector('.season-veil');
        if (veil) backdrop.insertBefore(canvas, veil);
        else backdrop.appendChild(canvas);
      } else if (document.body) {
        document.body.appendChild(canvas);
      }
    }
    ctx = canvas.getContext('2d', { alpha: true });
    if (!waterBuf) {
      waterBuf = document.createElement('canvas');
      waterCtx = waterBuf.getContext('2d', { alpha: true });
    }
    resizeCanvas();
    return canvas;
  }

  function resizeCanvas() {
    vw = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1280);
    vh = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 720);
    isSaveData = detectSaveData();
    isMobile = vw <= 768 || !!(coarseMql && coarseMql.matches);
    const rawDpr = window.devicePixelRatio || 1;
    dpr = Math.min(rawDpr, isMobile ? 1.5 : 2);
    density = isSaveData ? 0.45 : isMobile ? 0.62 : 1.0;

    if (canvas) {
      canvas.width = Math.max(1, Math.round(vw * dpr));
      canvas.height = Math.max(1, Math.round(vh * dpr));
    }
    if (waterBuf) {
      waterBuf.width = Math.max(64, Math.min(720, Math.round(vw * 0.5)));
      waterBuf.height = Math.max(48, Math.min(420, Math.round(vh * 0.5)));
    }
    variant = detectVariant(true);
  }

  /* ---------------- Effect 5: Zeus Storm-Cloud Sheet Lightning ---------------- */

  function sampleLightningEnvelope(elapsed, dur, secondSurge) {
    if (elapsed < 0 || elapsed > dur) return 0;
    const p = elapsed / dur;
    // Primary rapid cloud bloom
    if (p < 0.09) return smoothstep(p / 0.09) * 0.72;
    if (p < 0.22) return lerp(0.72, secondSurge ? 0.16 : 0.30, (p - 0.09) / 0.13);
    if (secondSurge && p < 0.31) return lerp(0.16, 0.94, smoothstep((p - 0.22) / 0.09));
    // Soft exponential atmospheric decay
    const tailStart = secondSurge ? 0.31 : 0.22;
    const tailPeak = secondSurge ? 0.94 : 0.30;
    const q = (p - tailStart) / (1 - tailStart);
    return tailPeak * Math.pow(Math.max(0, 1 - q), 2.25);
  }

  function makeLightningVeins(zone, seed) {
    const segs = [];
    const branches = 2 + (Math.floor(hashSeed(seed * 3.1) * 2));
    for (let b = 0; b < branches; b++) {
      const pts = [];
      let cx = zone.x + (hashSeed(seed + b * 11) - 0.5) * zone.rx * 0.7;
      let cy = zone.y - zone.ry * 0.55;
      const steps = 6;
      for (let s = 0; s <= steps; s++) {
        pts.push([cx, cy]);
        cx += (hashSeed(seed + b * 17 + s * 5) - 0.48) * zone.rx * 0.36;
        cy += (zone.ry * 1.15) / steps;
      }
      segs.push(pts);
      // One subtle fork
      if (b === 0) {
        const fork = [pts[2]];
        let fx = pts[2][0], fy = pts[2][1];
        for (let k = 1; k <= 3; k++) {
          fx += (hashSeed(seed + k * 23) > 0.5 ? 1 : -1) * zone.rx * 0.20;
          fy += zone.ry * 0.24;
          fork.push([fx, fy]);
        }
        segs.push(fork);
      }
    }
    return segs;
  }

  function updateLightning(scene, t) {
    if (scene.season !== 'winter' || !scene.lightningZones.length || isReduced()) {
      activeLightning = null;
      return 0;
    }
    if (!activeLightning && t >= nextLightningAt) {
      let idx = Math.floor(Math.random() * scene.lightningZones.length);
      if (scene.lightningZones.length > 1 && idx === lastFlashZone) {
        idx = (idx + 1) % scene.lightningZones.length;
      }
      lastFlashZone = idx;
      const dur = 0.56 + Math.random() * 0.30;
      const seed = Math.random() * 1000;
      activeLightning = {
        start: t,
        dur,
        zoneIdx: idx,
        secondSurge: Math.random() > 0.22,
        veins: makeLightningVeins(scene.lightningZones[idx], seed)
      };
      nextLightningAt = t + 6.5 + Math.random() * 7.0;
    }
    if (!activeLightning) return 0;
    const elapsed = t - activeLightning.start;
    if (elapsed > activeLightning.dur) {
      activeLightning = null;
      return 0;
    }
    return sampleLightningEnvelope(elapsed, activeLightning.dur, activeLightning.secondSurge);
  }

  function drawLightning(scene, proj, env, alpha, darkFactor) {
    if (env <= 0.005 || !activeLightning || !scene.lightningZones.length) return;
    const z = scene.lightningZones[activeLightning.zoneIdx % scene.lightningZones.length];
    const cx = proj.x + z.x * proj.w;
    const cy = proj.y + z.y * proj.h;
    const rx = z.rx * proj.w;
    const ry = z.ry * proj.h;
    const strength = env * alpha * lerp(0.55, 0.92, darkFactor);

    ctx.save();
    if (z.horizonY != null) {
      const hy = proj.y + z.horizonY * proj.h;
      ctx.beginPath();
      ctx.rect(0, 0, vw, Math.max(0, hy));
      ctx.clip();
    }
    ctx.globalCompositeOperation = 'screen';

    // Multi-lobe painterly sheet-lightning glow radiating behind storm cumulus
    const glowR = Math.max(rx, ry) * 2.1;
    ctx.globalAlpha = Math.min(0.48, strength * 0.52);
    ctx.drawImage(sprites.glows.lightning, cx - glowR, cy - glowR * 0.72, glowR * 2, glowR * 1.44);

    // Offset cumulus-rim scatter lobes (organic backlit cloud depth)
    const lobeOffsets = [
      [-0.32, -0.18, 0.92, 0.42],
      [0.24, -0.06, 0.85, 0.46],
      [-0.08, 0.22, 0.74, 0.38]
    ];
    for (let i = 0; i < lobeOffsets.length; i++) {
      const [ox, oy, sr, sa] = lobeOffsets[i];
      const lr = Math.max(rx, ry) * sr;
      const lx = cx + ox * rx + Math.sin(activeLightning.start * 3 + i * 2) * rx * 0.08;
      const ly = cy + oy * ry;
      ctx.globalAlpha = Math.min(0.50, strength * sa);
      ctx.drawImage(sprites.glows.silver, lx - lr, ly - lr * 0.68, lr * 2, lr * 1.36);
    }

    // Soft bright storm-heart discharge core (subtle sheet-flash peak, zero hard vector zig-zag)
    const coreR = Math.max(rx, ry) * 0.46;
    ctx.globalAlpha = Math.min(0.56, strength * 0.58);
    ctx.drawImage(sprites.core, cx - coreR, cy - coreR * 0.72, coreR * 2, coreR * 1.44);
    ctx.restore();
  }

  /* ---------------- Effect 1: Flowing Water (Feathered Offscreen Buffer) ---------------- */

  function drawWaterZone(zone, scene, proj, t, alpha, darkFactor, lightningEnv) {
    const pal = SEASON_WATER_PALETTE[scene.season] || SEASON_WATER_PALETTE.spring;
    const tile = sprites.caustics[scene.season] || sprites.caustics.spring;
    const cx = proj.x + zone.x * proj.w;
    const cy = proj.y + zone.y * proj.h;
    const rx = Math.max(18, zone.rx * proj.w);
    const ry = Math.max(12, zone.ry * proj.h);

    // Bounding region in viewport coordinates
    const x0 = cx - rx;
    const y0 = cy - ry;
    const zw = rx * 2;
    const zh = ry * 2;

    // Fit region into half-res scratch buffer for silky feathered blending & speed
    const bScale = Math.min(0.5, waterBuf.width / Math.max(1, zw), waterBuf.height / Math.max(1, zh));
    const bw = Math.max(16, Math.round(zw * bScale));
    const bh = Math.max(12, Math.round(zh * bScale));

    const wg = waterCtx;
    wg.save();
    wg.setTransform(1, 0, 0, 1, 0, 0);
    wg.globalCompositeOperation = 'source-over';
    wg.globalAlpha = 1;
    wg.clearRect(0, 0, bw, bh);

    // 1. Dual counter-drifting caustic web layers with subtle depth perspective
    const strips = Math.max(3, Math.round(5 * density));
    const cAlphaBase = pal.causticAlpha * lerp(0.84, 1.08, darkFactor);
    const tw = tile.width * bScale;
    const th = tile.height * bScale;

    wg.globalCompositeOperation = 'lighter';
    for (let s = 0; s < strips; s++) {
      const f0 = s / strips;
      const f1 = (s + 1) / strips;
      const sy = f0 * bh;
      const sh = (f1 - f0) * bh + 1;
      const depth = lerp(0.52, 1.28, (f0 + f1) * 0.5);
      const cellW = Math.max(24, tw * 1.15 * depth);
      const cellH = Math.max(12, th * 0.58 * depth);
      const drift1 = ((t * pal.speed * 14 * depth + zone.seed * 17) % cellW + cellW) % cellW;
      const drift2 = ((-t * pal.speed * 9.5 * depth + zone.seed * 31) % cellW + cellW) % cellW;
      const vShift = Math.sin(t * pal.speed * 0.7 + s * 1.3 + zone.seed) * 3 * bScale;

      wg.save();
      wg.beginPath();
      wg.rect(0, sy, bw, sh);
      wg.clip();

      wg.globalAlpha = cAlphaBase * lerp(0.65, 1.0, f0);
      for (let tx = -cellW + drift1; tx < bw + cellW; tx += cellW) {
        wg.drawImage(tile, tx, sy - cellH * 0.25 + vShift, cellW, cellH * 1.6);
      }
      wg.globalAlpha = cAlphaBase * 0.62 * lerp(0.65, 1.0, f0);
      for (let tx = -cellW + drift2; tx < bw + cellW; tx += cellW) {
        wg.drawImage(tile, tx, sy - cellH * 0.1 - vShift, cellW * 0.92, cellH * 1.4);
      }
      wg.restore();
    }

    // 2. Perspective horizontal wave shimmer bands
    const bandCount = Math.max(5, Math.round((pal.ice ? 6 : 11) * density));
    const [sr, sg, sb] = pal.shimmer;
    for (let i = 0; i < bandCount; i++) {
      const f = (i + 0.5) / bandCount;
      const depth = lerp(0.45, 1.22, f);
      const by = f * bh;
      const waveLen = bw * lerp(0.18, 0.42, hashSeed(i * 11 + zone.seed));
      const travel = bw + waveLen * 1.6;
      const speed = pal.speed * (pal.ice ? 6 : 18) * depth * (0.75 + hashSeed(i * 7 + zone.seed) * 0.5);
      const bx = ((hashSeed(i * 19 + zone.seed) * travel + t * speed) % travel) - waveLen * 0.8;
      const thick = Math.max(1.0, (pal.ice ? 1.8 : 2.6) * depth * bScale * 1.8);
      const pulse = 0.55 + 0.45 * Math.sin(t * (pal.ice ? 0.65 : 1.7) + i * 2.1 + zone.seed);
      const bandA = pal.shimmerAlpha * pulse * lerp(0.5, 1.0, f) * lerp(0.82, 1.0, darkFactor);
      const grad = wg.createLinearGradient(bx, by, bx + waveLen, by);
      grad.addColorStop(0.0, `rgba(${sr},${sg},${sb},0)`);
      grad.addColorStop(0.5, `rgba(${sr},${sg},${sb},${bandA.toFixed(3)})`);
      grad.addColorStop(1.0, `rgba(${sr},${sg},${sb},0)`);
      wg.fillStyle = grad;
      wg.fillRect(bx, by - thick * 0.5, waveLen, thick);
    }

    // 3. Concentric fountain ripples for Cupid's main raised basin (never foreground puddles)
    if (pal.rings && zone.y < 0.78) {
      const ringCount = isMobile ? 2 : 3;
      for (let r = 0; r < ringCount; r++) {
        const life = ((t * 0.24 + r / ringCount + zone.seed * 0.1) % 1);
        const rrX = lerp(bw * 0.04, bw * 0.36, life);
        const rrY = lerp(bh * 0.06, bh * 0.34, life);
        const ra = Math.sin(life * Math.PI) * 0.32 * lerp(0.75, 1.0, darkFactor);
        wg.strokeStyle = `rgba(${sr},${sg},${sb},${ra.toFixed(3)})`;
        wg.lineWidth = Math.max(1, 1.4 * bScale * 1.8);
        wg.beginPath();
        wg.ellipse(bw * 0.5, bh * 0.42, rrX, rrY, 0, 0, TWO_PI);
        wg.stroke();
      }
    }

    // 4. Reflected shimmer columns directly below painted lamps hovering above this water zone
    for (const lamp of scene.lamps) {
      const lx = proj.x + lamp.x * proj.w;
      const ly = proj.y + lamp.y * proj.h;
      if (ly < cy + ry * 0.35 && lx >= x0 - rx * 0.25 && lx <= x0 + zw + rx * 0.25) {
        const localX = (lx - x0) * bScale;
        const distY = Math.max(0.1, (cy - ly) / proj.h);
        if (distY > 0.72) continue;
        const refRgb = (LAMP_PALETTES[lamp.key] && LAMP_PALETTES[lamp.key].inner) || pal.reflect;
        const streakCount = Math.max(4, Math.round(7 * density));
        const streakAlpha = (lamp.isCelestial ? 0.24 : 0.20) * (1 - distY * 0.85) * lerp(0.7, 1.0, darkFactor);
        for (let k = 0; k < streakCount; k++) {
          const kf = (k + 0.3) / streakCount;
          const sy = kf * bh;
          const sway = Math.sin(t * (1.8 + k * 0.35) + lamp.seed + k * 1.7) * (3.5 + kf * 6) * bScale;
          const sw = (18 + kf * 42) * bScale * (lamp.isCelestial ? 1.45 : 1.0);
          const sh = Math.max(1.2, (2.2 + kf * 2.5) * bScale);
          const flick = 0.65 + 0.35 * Math.sin(t * 2.9 + lamp.seed * 2 + k);
          const rg = wg.createLinearGradient(localX + sway - sw, sy, localX + sway + sw, sy);
          rg.addColorStop(0.0, `rgba(${refRgb[0]},${refRgb[1]},${refRgb[2]},0)`);
          rg.addColorStop(0.5, `rgba(${refRgb[0]},${refRgb[1]},${refRgb[2]},${(streakAlpha * flick).toFixed(3)})`);
          rg.addColorStop(1.0, `rgba(${refRgb[0]},${refRgb[1]},${refRgb[2]},0)`);
          wg.fillStyle = rg;
          wg.fillRect(localX + sway - sw, sy - sh * 0.5, sw * 2, sh);
        }
      }
    }

    // 5. Faint silver horizon pulse inside Zeus's frozen pool during distant lightning
    if (lightningEnv > 0.01 && scene.season === 'winter') {
      const lz = (activeLightning && scene.lightningZones[activeLightning.zoneIdx % scene.lightningZones.length]) || scene.lightningZones[0];
      const poolYLocal = (lz && lz.poolY != null) ? clamp(((proj.y + lz.poolY * proj.h) - y0) / Math.max(1, zh), 0.1, 0.9) * bh : bh * 0.35;
      const lg = wg.createRadialGradient(
        lz ? clamp(((proj.x + lz.x * proj.w) - x0) / Math.max(1, zw), 0.15, 0.92) * bw : bw * 0.72,
        poolYLocal,
        bh * 0.04,
        bw * 0.55,
        poolYLocal,
        Math.max(bw, bh) * 0.72
      );
      lg.addColorStop(0.0, `rgba(218, 232, 255, ${(lightningEnv * 0.42).toFixed(3)})`);
      lg.addColorStop(0.55, `rgba(148, 186, 248, ${(lightningEnv * 0.18).toFixed(3)})`);
      lg.addColorStop(1.0, 'rgba(148, 186, 248, 0)');
      wg.fillStyle = lg;
      wg.fillRect(0, 0, bw, bh);
    }

    // Soft feathered elliptical (or polygon) mask — ZERO hard oval clipping seam!
    wg.globalCompositeOperation = 'destination-in';
    wg.globalAlpha = 1;
    if (zone.points) {
      const trace = () => {
        wg.beginPath();
        for (let i = 0; i < zone.points.length; i++) {
          const px = (proj.x + zone.points[i][0] * proj.w - x0) * bScale;
          const py = (proj.y + zone.points[i][1] * proj.h - y0) * bScale;
          if (i === 0) wg.moveTo(px, py);
          else wg.lineTo(px, py);
        }
        wg.closePath();
      };
      trace();
      wg.fillStyle = 'rgba(255,255,255,0.92)';
      wg.fill();
      wg.strokeStyle = 'rgba(255,255,255,0.45)';
      wg.lineWidth = Math.max(4, 12 * bScale);
      wg.stroke();
    } else {
      wg.save();
      wg.translate(bw * 0.5, bh * 0.5);
      if (zone.rot) wg.rotate(zone.rot);
      wg.scale(1, bh / bw);
      const mr = bw * 0.5;
      const mg = wg.createRadialGradient(0, 0, mr * 0.08, 0, 0, mr);
      mg.addColorStop(0.0, 'rgba(255,255,255,1)');
      mg.addColorStop(0.54, 'rgba(255,255,255,0.94)');
      mg.addColorStop(0.76, 'rgba(255,255,255,0.52)');
      mg.addColorStop(0.91, 'rgba(255,255,255,0.14)');
      mg.addColorStop(1.0, 'rgba(255,255,255,0)');
      wg.fillStyle = mg;
      wg.beginPath();
      wg.arc(0, 0, mr, 0, TWO_PI);
      wg.fill();
      wg.restore();
    }
    wg.restore();

    // Composite onto main canvas cleanly
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = clamp(alpha * lerp(0.84, 1.0, darkFactor), 0, 1);
    ctx.drawImage(waterBuf, 0, 0, bw, bh, x0, y0, zw, zh);
    ctx.restore();
  }

  /* ---------------- Effect 2: Breathing Lanterns / Braziers / Candlelight ---------------- */

  function drawLamps(scene, proj, t, alpha, darkFactor) {
    const minDim = Math.min(proj.w, proj.h);
    const schemeMul = lerp(0.68, 1.0, darkFactor);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (const lamp of scene.lamps) {
      const lx = proj.x + lamp.x * proj.w;
      const ly = proj.y + lamp.y * proj.h;
      const radius = Math.max(20, lamp.r * minDim);
      const sprite = getLampSprite(lamp.color);

      let pulse;
      let jx = 0;
      let jy = 0;
      if (lamp.isCelestial) {
        pulse = 0.88 + 0.12 * (0.6 * Math.sin(t * 0.42 + lamp.seed) + 0.4 * Math.sin(t * 0.91 + lamp.seed * 1.7));
      } else if (lamp.kind === 'brazier' || lamp.kind === 'fire' || lamp.kind === 'torch') {
        const w1 = Math.sin(t * 3.1 + lamp.seed);
        const w2 = Math.sin(t * 7.3 + lamp.seed * 2.1);
        const w3 = Math.sin(t * 13.7 + lamp.seed * 0.7);
        const gust = Math.max(0, Math.sin(t * 0.85 + lamp.seed * 3.3)) * 0.12;
        pulse = clamp(0.80 + 0.12 * w1 + 0.08 * w2 + 0.04 * w3 + gust, 0.58, 1.16);
        jx = Math.sin(t * 6.1 + lamp.seed) * 1.6;
        jy = Math.cos(t * 8.4 + lamp.seed) * 1.4;
      } else if (lamp.kind === 'candle') {
        pulse = clamp(0.84 + 0.10 * Math.sin(t * 4.3 + lamp.seed) + 0.06 * Math.sin(t * 9.7 + lamp.seed * 1.9), 0.66, 1.12);
        jx = Math.sin(t * 5.2 + lamp.seed) * 0.9;
        jy = Math.cos(t * 7.1 + lamp.seed) * 0.8;
      } else {
        pulse = 0.85 + 0.11 * Math.sin(t * 1.4 + lamp.seed) + 0.04 * Math.sin(t * 3.7 + lamp.seed * 2.3);
      }

      // Layer 1: Wide soft ambient aura warming surrounding stonework
      const rOuter = radius * (lamp.isCelestial ? 1.85 : 1.48) * (0.96 + 0.06 * pulse);
      ctx.globalAlpha = clamp((lamp.isCelestial ? 0.18 : 0.25) * pulse * alpha * schemeMul, 0, 0.55);
      ctx.drawImage(sprite, lx - rOuter, ly - rOuter, rOuter * 2, rOuter * 2);

      // Layer 2: Focused inner warm/cool halo
      const rInner = radius * (lamp.isCelestial ? 0.92 : 0.72) * (0.95 + 0.08 * pulse);
      ctx.globalAlpha = clamp((lamp.isCelestial ? 0.22 : 0.34) * pulse * alpha * schemeMul, 0, 0.65);
      ctx.drawImage(sprite, lx + jx - rInner, ly + jy - rInner, rInner * 2, rInner * 2);

      // Layer 3: Pinpoint flame core for lanterns/braziers/candles
      if (!lamp.isCelestial) {
        const rCore = Math.max(6, radius * 0.19) * (0.92 + 0.12 * pulse);
        ctx.globalAlpha = clamp(0.46 * pulse * alpha * schemeMul, 0, 0.72);
        ctx.drawImage(sprites.core, lx + jx - rCore, ly + jy - rCore, rCore * 2, rCore * 2);
      }

      // Layer 4: Soft painterly rising embers for open-flame braziers & candles
      if (lamp.sparks.length && !isReduced()) {
        const riseH = radius * (lamp.kind === 'brazier' || lamp.kind === 'fire' ? 1.55 : 0.72);
        for (const sp of lamp.sparks) {
          const life = (t * sp.speed + sp.phase) % 1;
          const env = Math.sin(life * Math.PI);
          if (env <= 0.02) continue;
          const sy = ly - life * riseH - radius * 0.04;
          const curl = Math.sin(life * sp.freq * Math.PI + lamp.seed + sp.phase * 11) * radius * sp.amp * (0.35 + life);
          const sx = lx + sp.driftX * radius * 0.42 * life + curl;
          const er = Math.max(2.6, (1 - life * 0.45) * 4.2 * sp.size * (lamp.kind === 'brazier' ? 1.05 : 0.72));
          ctx.globalAlpha = clamp(env * 0.72 * alpha * schemeMul, 0, 0.85);
          ctx.drawImage(life < 0.45 ? sprites.glows.amber : sprites.glows.fire, sx - er, sy - er, er * 2, er * 2);
          ctx.globalAlpha = clamp(env * (life < 0.55 ? 0.90 : 0.42) * alpha * schemeMul, 0, 0.95);
          const cr = er * 0.34;
          ctx.drawImage(sprites.core, sx - cr, sy - cr, cr * 2, cr * 2);
        }
      }
    }

    ctx.restore();
  }

  /* ---------------- Effect 3: Rising Steam / Mist / Incense / Spray / Heat ---------------- */

  function pickWispSprite(kind, season) {
    if (kind === 'incense' || kind === 'smoke') return sprites.wisps.warmIncense;
    if (kind === 'fountain') return sprites.wisps.warmVapor;
    if (kind === 'spray' || kind === 'sea') return sprites.wisps.seaSpray;
    if (kind === 'frost' || (kind === 'mist' && season === 'winter')) return sprites.wisps.frostMist;
    if (kind === 'mist' && season === 'autumn') return sprites.wisps.warmVapor;
    if (kind === 'heat') return sprites.wisps.heatHaze;
    return kind === 'curl' ? sprites.wisps.silverCurl : sprites.wisps.silverMist;
  }

  function drawSteam(scene, proj, t, alpha, darkFactor) {
    const schemeMul = lerp(0.76, 1.0, darkFactor);
    ctx.save();
    ctx.globalCompositeOperation = 'screen';

    for (const src of scene.steamSources) {
      const sprite = pickWispSprite(src.kind, scene.season);
      const cx = proj.x + src.x * proj.w;
      const cy = proj.y + src.y * proj.h;
      const sw = Math.max(28, src.w * proj.w);
      const sh = Math.max(28, src.h * proj.h);
      const isIncense = src.kind === 'incense' || src.kind === 'smoke';
      const isSpray = src.kind === 'spray' || src.kind === 'sea';
      const isHeat = src.kind === 'heat';
      const baseAlpha = isIncense ? 0.42 : isHeat ? 0.22 : isSpray ? 0.34 : 0.30;

      for (const p of src.puffs) {
        const life = isReduced() ? (p.phase % 1) : ((t * p.speed + p.phase) % 1);
        const env = Math.sin(life * Math.PI);
        if (env <= 0.02) continue;

        let px;
        let py;
        let sizeW;
        let sizeH;
        if (isIncense) {
          // Graceful S-curve curling incense plume rising vertically
          px = cx + p.ox * sw * 0.22 + Math.sin(life * Math.PI * 2.2 + src.seed + p.phase * 6) * sw * p.curlAmp * (0.35 + life * 1.1);
          py = cy - life * sh * 1.28;
          sizeW = sw * p.scale0 * (0.45 + life * 1.05);
          sizeH = sizeW * (1.1 + life * 0.25);
        } else if (isSpray) {
          // Diagonal billowing sea-spray haze drifting off breakers
          px = cx + p.ox * sw * 0.72 + life * sw * 0.36;
          py = cy - life * sh * 0.85;
          sizeW = sw * p.scale0 * (0.42 + life * 0.48);
          sizeH = sizeW * 0.78;
        } else if (isHeat) {
          px = cx + p.ox * sw * 0.35 + Math.sin(life * 7.2 + src.seed + p.phase * 9) * sw * 0.24;
          py = cy - life * sh * 1.05;
          sizeW = sw * p.scale0 * (0.65 + life * 0.45);
          sizeH = sizeW * 1.3;
        } else {
          // Slow low-lying water dew mist / fountain vapor / frozen-pool fog
          px = cx + p.ox * sw * 0.85 + Math.sin(life * Math.PI * 1.5 + src.seed + p.phase * 4) * sw * p.curlAmp * 0.55;
          py = cy - life * sh * 0.72;
          sizeW = sw * p.scale0 * (0.58 + life * 0.38);
          sizeH = sizeW * 0.62;
        }

        const rot = p.rot0 + life * p.rotSpd * TWO_PI;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(rot);
        ctx.globalAlpha = clamp(env * baseAlpha * alpha * schemeMul, 0, 0.55);
        ctx.drawImage(sprite, -sizeW * 0.5, -sizeH * 0.5, sizeW, sizeH);
        ctx.restore();
      }
    }

    ctx.restore();
  }

  /* ---------------- Effect 4: Twinkling Stars / Fireflies / Sacred Eye Blink ---------------- */

  function sampleEyeBlink(t, period, seed, doubleBlink) {
    const phase = ((t + seed * 3.1) % period) / period;
    // Stay gently open most of the time (0..0.84)
    const closeWindow = 0.095;
    const blinkAt = 0.86;
    const single = start => {
      const d = (phase - start) / closeWindow;
      if (d < 0 || d > 1) return 1;
      if (d < 0.38) return 1 - smoothstep(d / 0.38);
      if (d < 0.52) return 0;
      return smoothstep((d - 0.52) / 0.48);
    };
    let open = single(blinkAt);
    if (doubleBlink && phase > 0.72 && phase < 0.86) {
      open = Math.min(open, single(0.73));
    }
    // Subtle alive breathing when open
    return open * (0.78 + 0.22 * Math.sin(t * 1.3 + seed));
  }

  function drawBlinkPoints(scene, proj, t, alpha, darkFactor) {
    const minDim = Math.min(proj.w, proj.h);
    const schemeMul = lerp(0.70, 1.0, darkFactor);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (const bp of scene.blinkPoints) {
      let px = proj.x + bp.x * proj.w;
      let py = proj.y + bp.y * proj.h;
      const sprite = getLampSprite(bp.color);

      if (bp.isEye) {
        const open = isReduced() ? 0.65 : sampleEyeBlink(t, bp.period, bp.seed, bp.doubleBlink);
        if (open <= 0.03) continue;
        const r = Math.max(2.6, (bp.r ? bp.r * minDim : minDim * 0.0052));
        ctx.globalAlpha = clamp(open * 0.38 * alpha * schemeMul, 0, 0.56);
        ctx.drawImage(sprite, px - r * 1.85, py - r * 1.85, r * 3.7, r * 3.7);
        ctx.globalAlpha = clamp(open * 0.78 * alpha * schemeMul, 0, 0.88);
        ctx.drawImage(sprites.core, px - r * 0.56, py - r * 0.56, r * 1.12, r * 1.12);
        continue;
      }

      if (bp.isFirefly) {
        if (!isReduced()) {
          px += Math.sin(t * 0.68 + bp.seed) * bp.driftX;
          py += Math.sin(t * 0.94 + bp.seed * 1.7) * bp.driftY;
        }
        const wave = 0.5 + 0.5 * Math.sin((t * TWO_PI) / bp.period + bp.seed);
        const glow = Math.pow(wave, 2.4);
        if (glow <= 0.04) continue;
        const r = Math.max(6, (bp.r ? bp.r * minDim : minDim * 0.018));
        ctx.globalAlpha = clamp(glow * 0.52 * alpha * schemeMul, 0, 0.72);
        ctx.drawImage(sprite, px - r * 2.0, py - r * 2.0, r * 4.0, r * 4.0);
        ctx.globalAlpha = clamp(glow * 0.86 * alpha * schemeMul, 0, 0.95);
        ctx.drawImage(sprites.core, px - r * 0.48, py - r * 0.48, r * 0.96, r * 0.96);
        if (bp.kind === 'bio' || bp.kind === 'bioluminescence') {
          ctx.globalAlpha = clamp(glow * 0.55 * alpha * schemeMul, 0, 0.75);
          ctx.drawImage(sprites.flare, px - r * 1.15, py - r * 1.15, r * 2.3, r * 2.3);
        }
        continue;
      }

      // Stars & sunlit glints with graceful 4-point diffraction cross flare
      const w1 = 0.5 + 0.5 * Math.sin((t * TWO_PI) / bp.period + bp.seed);
      const w2 = 0.5 + 0.5 * Math.sin(t * 2.3 + bp.seed * 2.4);
      const twinkle = isReduced() ? 0.55 : clamp(0.22 + 0.58 * Math.pow(w1, 1.8) + 0.24 * w2, 0.14, 1.0);
      const isGlint = bp.kind === 'glint' || bp.kind === 'sun-glint';
      const baseR = Math.max(5, (bp.r ? bp.r * minDim : minDim * (isGlint ? 0.020 : 0.016)));
      const flareR = baseR * (0.75 + 0.58 * twinkle);
      ctx.globalAlpha = clamp(twinkle * (isGlint ? 0.42 : 0.34) * alpha * schemeMul, 0, 0.65);
      ctx.drawImage(sprite, px - flareR * 1.6, py - flareR * 1.6, flareR * 3.2, flareR * 3.2);
      ctx.globalAlpha = clamp(twinkle * (isGlint ? 0.88 : 0.78) * alpha * schemeMul, 0, 0.95);
      ctx.drawImage(sprites.flare, px - flareR, py - flareR, flareR * 2, flareR * 2);
    }

    ctx.restore();
  }

  /* ---------------- Main Frame Render & Lifecycle ---------------- */

  function renderSceneLayer(season, alpha, lightningEnv) {
    if (alpha <= 0.004) return;
    const scene = getSceneState(season, variant);
    const proj = getProjection(season, variant);
    const darkFactor = schemeBlend;

    // 1. Flowing water zones (with lamp reflections & Zeus storm pulse)
    for (const z of scene.waterZones) {
      drawWaterZone(z, scene, proj, simTime, alpha, darkFactor, season === 'winter' ? lightningEnv : 0);
    }
    // 2. Steam / mist / incense / spray / heat plumes
    drawSteam(scene, proj, simTime, alpha, darkFactor);
    // 3. Zeus distant storm-cloud lightning (winter only)
    if (season === 'winter' && lightningEnv > 0.005) {
      drawLightning(scene, proj, lightningEnv, alpha, darkFactor);
    }
    // 4. Breathing lanterns, braziers, candlelight & sparks
    drawLamps(scene, proj, simTime, alpha, darkFactor);
    // 5. Twinkling stars, fireflies, bio sparks & slow blinking owl/statue eyes
    drawBlinkPoints(scene, proj, simTime, alpha, darkFactor);
  }

  function renderNow(nowMs) {
    if (!ctx || !canvas || !sprites) return;
    const currentVariant = detectVariant();
    if (currentVariant !== variant) variant = currentVariant;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, vw, vh);

    // Smooth scheme intensity lerp (light <-> dark)
    if (Math.abs(schemeBlend - schemeTarget) > 0.005) {
      const step = clamp(FRAME_MS / SCHEME_LERP_MS, 0.05, 0.35);
      schemeBlend = lerp(schemeBlend, schemeTarget, step);
    } else {
      schemeBlend = schemeTarget;
    }

    // Update winter storm lightning timer if winter is visible
    const activeScene = getSceneState(currentSeason, variant);
    const lightningEnv = updateLightning(activeScene, simTime);

    if (fadeActive && prevSeason && prevSeason !== currentSeason) {
      const p = clamp((nowMs - fadeStartMs) / FADE_MS, 0, 1);
      const eased = smoothstep(p);
      renderSceneLayer(prevSeason, 1 - eased, prevSeason === 'winter' ? lightningEnv : 0);
      renderSceneLayer(currentSeason, eased, currentSeason === 'winter' ? lightningEnv : 0);
      if (p >= 1) {
        fadeActive = false;
        prevSeason = '';
      }
    } else {
      renderSceneLayer(currentSeason, 1, lightningEnv);
    }
    frameCounter++;
  }

  function tick(nowMs) {
    rafId = 0;
    if (paused || isReduced()) return;

    if (!lastFrameMs) {
      lastFrameMs = nowMs;
      renderNow(nowMs);
    } else {
      const delta = nowMs - lastFrameMs;
      if (delta >= FRAME_MS) {
        const dt = Math.min(0.1, delta / 1000);
        simTime += dt;
        lastFrameMs = nowMs;
        renderNow(nowMs);
      }
    }
    rafId = window.requestAnimationFrame(tick);
  }

  function startLoop() {
    if (paused || isReduced()) {
      stopLoop();
      renderNow(performance.now());
      return;
    }
    if (!rafId) {
      lastFrameMs = 0;
      rafId = window.requestAnimationFrame(tick);
    }
  }

  function stopLoop() {
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  function switchSeason(nextSeason, animate) {
    if (!SEASONS.includes(nextSeason)) return;
    if (nextSeason === currentSeason) return;
    if (animate && currentSeason && !isReduced()) {
      prevSeason = currentSeason;
      fadeStartMs = performance.now();
      fadeActive = true;
    } else {
      prevSeason = '';
      fadeActive = false;
    }
    currentSeason = nextSeason;
    if (nextSeason !== 'winter') {
      activeLightning = null;
    } else {
      nextLightningAt = simTime + 3.2 + Math.random() * 4.5;
    }
    if (isReduced()) renderNow(performance.now());
  }

  function syncFromDom(detail) {
    detectVariant(true);
    const nextSeason = (detail && SEASONS.includes(detail.season)) ? detail.season : resolveSeason();
    const nextDark = (detail && (detail.scheme === 'dark' || detail.scheme === 'light'))
      ? detail.scheme === 'dark'
      : isDarkScheme();
    schemeTarget = nextDark ? 1 : 0;
    if (isReduced()) schemeBlend = schemeTarget;
    if (nextSeason !== currentSeason) switchSeason(nextSeason, true);
    else if (isReduced()) renderNow(performance.now());
  }

  function triggerLightning() {
    if (currentSeason !== 'winter') return false;
    const scene = getSceneState('winter', variant);
    if (!scene.lightningZones.length) return false;
    const idx = Math.floor(Math.random() * scene.lightningZones.length);
    activeLightning = {
      start: simTime - 0.06,
      dur: 0.72,
      zoneIdx: idx,
      secondSurge: true,
      veins: makeLightningVeins(scene.lightningZones[idx], Math.random() * 1000)
    };
    nextLightningAt = simTime + 7.5 + Math.random() * 5.0;
    if (!isReduced()) renderNow(performance.now());
    return true;
  }

  /* ---------------- Event Wiring & Boot ---------------- */

  function bindEvents() {
    window.addEventListener('tachika:seasonchange', e => syncFromDom(e && e.detail));
    window.addEventListener('onColorSchemeChange', () => syncFromDom(null));

    if (typeof MutationObserver === 'function') {
      new MutationObserver(() => syncFromDom(null)).observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-season', 'data-scheme']
      });
    }

    document.addEventListener('visibilitychange', () => {
      paused = !!document.hidden;
      if (paused) stopLoop();
      else {
        lastFrameMs = 0;
        startLoop();
      }
    });

    window.addEventListener('resize', () => {
      if (resizeTimer) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        resizeTimer = 0;
        resizeCanvas();
        if (isReduced()) renderNow(performance.now());
      }, RESIZE_DEBOUNCE_MS);
    }, { passive: true });

    if (reducedMql && typeof reducedMql.addEventListener === 'function') {
      reducedMql.addEventListener('change', () => {
        if (isReduced()) {
          activeLightning = null;
          schemeBlend = schemeTarget;
          stopLoop();
          renderNow(performance.now());
        } else {
          startLoop();
        }
      });
    }
  }

  function boot() {
    if (!ensureCanvas()) return;
    if (!sprites) sprites = buildSprites();
    currentSeason = resolveSeason();
    schemeBlend = schemeTarget = isDarkScheme() ? 1 : 0;
    paused = !!document.hidden;
    bindEvents();
    renderNow(performance.now());
    if (!paused && !isReduced()) startLoop();
  }

  window.TachikaLivingBackdrop = {
    version: '2.0.0',
    getState: () => {
      const s = getSceneState(currentSeason || resolveSeason(), variant);
      return {
        season: currentSeason,
        scheme: schemeTarget > 0.5 ? 'dark' : 'light',
        variant,
        dpr,
        density,
        isMobile,
        isSaveData,
        fpsCap: 30,
        paused,
        reduced: isReduced(),
        running: !!rafId,
        frameCounter,
        simTime,
        counts: {
          waterZones: s.waterZones.length,
          lamps: s.lamps.length,
          steamSources: s.steamSources.length,
          blinkPoints: s.blinkPoints.length,
          lightningZones: s.lightningZones.length
        }
      };
    },
    getProjection: (season, targetVariant) => getProjection(season || currentSeason, targetVariant || variant),
    getAnchorPoint: (ax, ay, season, targetVariant) => {
      const p = getProjection(season || currentSeason, targetVariant || variant);
      return { x: p.x + ax * p.w, y: p.y + ay * p.h };
    },
    triggerLightning,
    pause: () => { paused = true; stopLoop(); },
    resume: () => { paused = !!document.hidden; if (!paused) startLoop(); },
    renderFrame: () => renderNow(performance.now()),
    reloadAnchors: () => {
      for (const k of Object.keys(sceneCache)) delete sceneCache[k];
      invalidateProjectionCache();
      detectVariant(true);
      renderNow(performance.now());
    }
  };

  if (document.body) boot();
  else document.addEventListener('DOMContentLoaded', boot);
})();
