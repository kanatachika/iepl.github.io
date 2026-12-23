/*
 * Tachika Mythological Realm Particle Engine (offscreen sprites, 30fps cap)
 * - Flora (spring): 3-depth tumbling crimson-blush rose & sakura petals with breeze gusts
 * - Apollo (summer): gilded sun motes (light) / warm laurel-ember fireflies (dark)
 * - Dionysus (autumn): burgundy vine-maple & antique-gold ginkgo pendulum leaves
 * - Hyperborea (winter): 3-depth silver frost snow with bokeh near layer (no shadowBlur)
 * - DPR <= 2, 30fps cap, visibilitychange pause, mobile halve, prefers-reduced-motion stop
 */
(() => {
  'use strict';

  const SEASONS = ['spring', 'summer', 'autumn', 'winter'];
  const STORAGE_KEY = 'TachikaSeason';
  const FRAME_MS = 1000 / 30;
  const reducedMql = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

  let sessionSeason = '';
  let canvas = null, ctx = null, width = 0, height = 0, dpr = 1;
  let rafId = 0, lastTime = 0, lastDraw = 0, sceneKey = '', schemeKey = '', paused = false;
  let particles = [], fadeTimer = 0, resizeTimer = 0;
  const sprites = Object.create(null);

  const byMonth = m => (m === 12 || m <= 2 ? 'winter' : m <= 5 ? 'spring' : m <= 8 ? 'summer' : 'autumn');
  const isDark = () => document.documentElement.dataset.scheme === 'dark';
  const isReduced = () => !!(reducedMql && reducedMql.matches);
  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = arr => arr[Math.floor(Math.random() * arr.length)];
  const pickLayer = () => { const r = Math.random(); return r < 0.44 ? 0 : r < 0.82 ? 1 : 2; };

  function resolveSeason() {
    if (SEASONS.includes(sessionSeason)) return sessionSeason;
    const attr = (document.documentElement.dataset.season || '').toLowerCase();
    if (SEASONS.includes(attr)) return attr;
    try {
      const saved = (localStorage.getItem(STORAGE_KEY) || '').toLowerCase();
      if (SEASONS.includes(saved)) return saved;
    } catch {}
    try {
      const q = (new URLSearchParams(location.search).get('season') || '').toLowerCase();
      if (SEASONS.includes(q)) return q;
    } catch {}
    return byMonth(new Date().getMonth() + 1);
  }

  function mkCanvas(size) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    return c;
  }

  function petalSprite(c1, c2) {
    const c = mkCanvas(36), g = c.getContext('2d');
    g.translate(18, 18);
    const gr = g.createLinearGradient(-10, -14, 10, 14);
    gr.addColorStop(0, c1);
    gr.addColorStop(1, c2);
    g.fillStyle = gr;
    g.beginPath();
    g.moveTo(0, 13);
    g.bezierCurveTo(-11, 6, -12, -8, -4.5, -13);
    g.quadraticCurveTo(-1.2, -10.2, 0, -8.5);
    g.quadraticCurveTo(1.2, -10.2, 4.5, -13);
    g.bezierCurveTo(12, -8, 11, 6, 0, 13);
    g.closePath();
    g.fill();
    return c;
  }

  function mapleSprite(fill, vein) {
    const c = mkCanvas(44), g = c.getContext('2d');
    g.translate(22, 22);
    g.fillStyle = fill;
    g.beginPath();
    g.moveTo(0, -17); g.lineTo(3.2, -7.5); g.lineTo(12.5, -10); g.lineTo(7.2, -1.8);
    g.lineTo(16, 2.5); g.lineTo(5.8, 5.2); g.lineTo(8.5, 11.5); g.lineTo(1.2, 8.8);
    g.lineTo(0, 16.5); g.lineTo(-1.2, 8.8); g.lineTo(-8.5, 11.5); g.lineTo(-5.8, 5.2);
    g.lineTo(-16, 2.5); g.lineTo(-7.2, -1.8); g.lineTo(-12.5, -10); g.lineTo(-3.2, -7.5);
    g.closePath();
    g.fill();
    g.strokeStyle = vein;
    g.lineWidth = 0.9;
    g.beginPath();
    g.moveTo(0, -13); g.lineTo(0, 15);
    g.moveTo(0, 1); g.lineTo(9, -5);
    g.moveTo(0, 1); g.lineTo(-9, -5);
    g.stroke();
    return c;
  }

  function ginkgoSprite(fill, vein) {
    const c = mkCanvas(40), g = c.getContext('2d');
    g.translate(20, 22);
    g.fillStyle = fill;
    g.beginPath();
    g.moveTo(0, 12);
    g.bezierCurveTo(-14, 2, -15, -12, -3, -15);
    g.quadraticCurveTo(-1, -11, 0, -10);
    g.quadraticCurveTo(1, -11, 3, -15);
    g.bezierCurveTo(15, -12, 14, 2, 0, 12);
    g.closePath();
    g.fill();
    g.strokeStyle = vein;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(0, 11); g.lineTo(0, 16);
    g.stroke();
    return c;
  }

  function glowSprite(size, inner, mid, outer) {
    const c = mkCanvas(size), g = c.getContext('2d'), h = size / 2;
    const gr = g.createRadialGradient(h, h, 0, h, h, h);
    gr.addColorStop(0, inner);
    gr.addColorStop(0.35, mid);
    gr.addColorStop(1, outer);
    g.fillStyle = gr;
    g.beginPath();
    g.arc(h, h, h, 0, Math.PI * 2);
    g.fill();
    return c;
  }

  function sparkSprite(size, core, halo, outer) {
    const c = mkCanvas(size), g = c.getContext('2d'), h = size / 2;
    const gr = g.createRadialGradient(h, h, 0, h, h, h);
    gr.addColorStop(0, core);
    gr.addColorStop(0.24, halo);
    gr.addColorStop(1, outer);
    g.fillStyle = gr;
    g.beginPath(); g.arc(h, h, h, 0, Math.PI * 2); g.fill();
    g.strokeStyle = core;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(h, h * 0.14); g.lineTo(h, h * 1.86);
    g.moveTo(h * 0.14, h); g.lineTo(h * 1.86, h);
    g.stroke();
    return c;
  }

  function toRgb(color, fb) {
    const s = (color || '').trim();
    const h3 = /^#([0-9a-f]{3})$/i.exec(s);
    if (h3) return [parseInt(h3[1][0] + h3[1][0], 16), parseInt(h3[1][1] + h3[1][1], 16), parseInt(h3[1][2] + h3[1][2], 16)];
    const h6 = /^#([0-9a-f]{6})$/i.exec(s);
    if (h6) return [parseInt(h6[1].slice(0, 2), 16), parseInt(h6[1].slice(2, 4), 16), parseInt(h6[1].slice(4, 6), 16)];
    const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(s);
    if (rgb) return [Math.round(+rgb[1]), Math.round(+rgb[2]), Math.round(+rgb[3])];
    return fb;
  }

  const rgba = (rgb, a) => `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;

  const REALM_FALLBACKS = {
    spring: { goldHi: [236, 235, 224], rose: [186, 128, 142], roseHi: [230, 206, 212], roseCore: [106, 62, 74], jewel: [152, 198, 188] },
    summer: { goldHi: [236, 224, 194], rose: [198, 134, 122], roseHi: [228, 192, 178], roseCore: [122, 74, 64], jewel: [148, 206, 218] },
    autumn: { goldHi: [236, 216, 202], rose: [158, 56, 76], roseHi: [232, 194, 202], roseCore: [96, 28, 44], jewel: [214, 172, 152] },
    winter: { goldHi: [234, 238, 246], rose: [196, 146, 98], roseHi: [226, 212, 186], roseCore: [118, 86, 56], jewel: [204, 218, 240] }
  };

  function readRealmPalette(season) {
    const fb = REALM_FALLBACKS[season] || REALM_FALLBACKS.winter;
    const p = { ...fb };
    try {
      const cs = window.getComputedStyle(document.documentElement);
      const r = name => cs.getPropertyValue(name);
      p.goldHi = toRgb(r('--orn-gold-hi'), fb.goldHi);
      p.rose = toRgb(r('--orn-rose'), fb.rose);
      p.roseHi = toRgb(r('--orn-rose-hi'), fb.roseHi);
      p.roseCore = toRgb(r('--orn-rose-core'), fb.roseCore);
      p.jewel = toRgb(r('--orn-jewel'), fb.jewel);
    } catch {}
    return p;
  }

  let activeSprites = [];

  function getSprites(season, dark) {
    const key = `${season}-${dark ? 'dark' : 'light'}`;
    if (sprites[key]) return sprites[key];
    const p = readRealmPalette(season);
    if (season === 'spring') {
      // Artemis: cool champagne moon-silver-gold + misty blush moon-rose + celadon jade
      sprites[key] = [
        petalSprite(rgba(p.goldHi, 0.88), rgba(p.roseHi, 0.76)),
        petalSprite(rgba(p.roseHi, 0.86), rgba(p.jewel, 0.70)),
        glowSprite(20, rgba(p.goldHi, 0.84), rgba(p.jewel, 0.34), rgba(p.jewel, 0))
      ];
    } else if (season === 'autumn') {
      // Cupid: dusty rose antique gold + dark crimson rose + warm blush champagne
      sprites[key] = [
        petalSprite(rgba(p.rose, 0.86), rgba(p.roseCore, 0.80)),
        petalSprite(rgba(p.roseHi, 0.84), rgba(p.rose, 0.76)),
        ginkgoSprite(rgba(p.goldHi, 0.84), rgba(p.roseCore, 0.38))
      ];
    } else if (season === 'winter') {
      // Zeus: platinum cool silver × faint starlight gold + bronze-amber spark + ice-platinum
      sprites[key] = [
        glowSprite(16, rgba(p.goldHi, 0.88), rgba(p.jewel, 0.42), rgba(p.jewel, 0)),
        glowSprite(26, rgba(p.jewel, 0.86), rgba(p.goldHi, 0.34), rgba(p.goldHi, 0)),
        sparkSprite(28, rgba(p.goldHi, 0.88), rgba(p.roseHi, 0.28), rgba(p.jewel, 0))
      ];
    } else if (!dark) {
      // Poseidon (light): antique warm sand-gold + pale sea-aqua mist sparkles
      sprites[key] = [
        glowSprite(30, rgba(p.goldHi, 0.82), rgba(p.jewel, 0.28), rgba(p.jewel, 0)),
        glowSprite(38, rgba(p.jewel, 0.72), rgba(p.roseHi, 0.24), rgba(p.roseHi, 0))
      ];
    } else {
      // Poseidon (dark): pelagic sea-aqua & antique sand-gold glints
      sprites[key] = [
        glowSprite(36, rgba(p.jewel, 0.88), rgba(p.jewel, 0.36), rgba(p.jewel, 0)),
        glowSprite(32, rgba(p.goldHi, 0.86), rgba(p.rose, 0.28), rgba(p.rose, 0))
      ];
    }
    return sprites[key];
  }

  function mkSpring(init) {
    const l = pickLayer();
    const sp = [rand(0.32, 0.58), rand(0.68, 1.08), rand(1.15, 1.65)][l];
    return {
      l, sp: pick(activeSprites),
      x: init ? rand(0, width) : (Math.random() > 0.3 ? rand(0, width * 1.15) : width + rand(10, 40)),
      y: init ? rand(0, height) : (Math.random() > 0.3 ? -rand(16, 60) : rand(0, height * 0.55)),
      s: [rand(0.28, 0.45), rand(0.52, 0.78), rand(0.88, 1.18)][l],
      vx: -sp * rand(0.55, 1.05), vy: sp * rand(0.85, 1.35),
      rot: rand(0, 6.28), vrot: rand(-0.022, 0.022),
      tilt: rand(0, 6.28), vtilt: rand(0.025, 0.055),
      a: [rand(0.30, 0.48), rand(0.52, 0.72), rand(0.66, 0.82)][l]
    };
  }

  function mkAutumn(init) {
    const l = pickLayer();
    return {
      l, sp: pick(activeSprites),
      x: rand(-20, width + 20), y: init ? rand(0, height) : -rand(24, height * 0.25),
      s: [rand(0.32, 0.48), rand(0.56, 0.80), rand(0.88, 1.16)][l],
      vy: [rand(0.38, 0.65), rand(0.68, 1.05), rand(1.05, 1.52)][l],
      drift: rand(0.12, 0.34), sway: rand(0, 6.28),
      swayV: rand(0.014, 0.028), swayA: rand(0.55, 1.45) * (0.7 + l * 0.25),
      rot: rand(-0.6, 0.6), tilt: rand(0, 6.28), vtilt: rand(0.012, 0.028),
      a: [rand(0.34, 0.54), rand(0.58, 0.76), rand(0.70, 0.86)][l]
    };
  }

  function mkWinter(init) {
    const l = pickLayer();
    return {
      l, sp: activeSprites[l] || activeSprites[0],
      x: rand(0, width), y: init ? rand(0, height) : -rand(16, 60),
      sz: [rand(5, 9), rand(10, 16), rand(14, 24)][l],
      vy: [rand(0.30, 0.56), rand(0.62, 1.08), rand(0.95, 1.45)][l],
      drift: rand(0.18, 0.58), ph: rand(0, 6.28), phV: rand(0.012, 0.028),
      a: [rand(0.38, 0.62), rand(0.58, 0.80), rand(0.22, 0.44)][l]
    };
  }

  function mkSummerLight(init) {
    const l = pickLayer();
    return {
      l, sp: pick(activeSprites),
      x: rand(0, width), y: init ? rand(0, height) : height + rand(12, 50),
      sz: [rand(10, 18), rand(18, 28), rand(28, 42)][l],
      vx: rand(-0.18, 0.26), vy: -rand(0.14, 0.40) * (0.75 + l * 0.25),
      ph: rand(0, 6.28), phV: rand(0.008, 0.02),
      a: l === 2 ? rand(0.20, 0.36) : rand(0.28, 0.54)
    };
  }

  function mkFirefly() {
    const l = pickLayer();
    return {
      l, sp: pick(activeSprites),
      x: rand(0, width), y: rand(height * 0.12, height * 0.95),
      sz: [rand(12, 18), rand(18, 26), rand(26, 36)][l],
      ang: rand(0, 6.28), turn: rand(-0.022, 0.022),
      spd: rand(0.22, 0.52) * (0.7 + l * 0.22),
      ph: rand(0, 6.28), phV: rand(0.014, 0.032),
      a: l === 2 ? rand(0.58, 0.80) : rand(0.42, 0.68)
    };
  }

  function buildParticles(season, dark) {
    activeSprites = getSprites(season, dark);
    const k = width < 768 ? 0.5 : 1;
    let n, fn;
    if (season === 'spring') { n = 26; fn = mkSpring; }
    else if (season === 'autumn') { n = 22; fn = mkAutumn; }
    else if (season === 'winter') { n = 38; fn = mkWinter; }
    else if (dark) { n = 22; fn = mkFirefly; }
    else { n = 24; fn = mkSummerLight; }
    const list = [];
    for (let i = 0; i < Math.round(n * k); i++) list.push(fn(true));
    return list.sort((a, b) => a.l - b.l);
  }

  function tick(now) {
    if (!canvas || !ctx || paused) { rafId = 0; return; }
    if (!lastTime) { lastTime = now; lastDraw = 0; }
    if (lastDraw && now - lastDraw < FRAME_MS - 1.5) {
      rafId = window.requestAnimationFrame(tick);
      return;
    }
    lastDraw = now;
    const dt = Math.min(2.5, Math.max(0.25, (now - lastTime) / 16.6667));
    lastTime = now;
    ctx.clearRect(0, 0, width, height);

    if (sceneKey === 'spring') {
      const gust = Math.sin(now * 0.00042) * 0.45 + Math.sin(now * 0.0011) * 0.18;
      for (const p of particles) {
        p.x += (p.vx + gust * (0.5 + p.l * 0.35)) * dt;
        p.y += p.vy * dt;
        p.rot += p.vrot * dt;
        p.tilt += p.vtilt * dt;
        if (p.y > height + 36 || p.x < -48 || p.x > width + 60) {
          const f = mkSpring(false);
          p.x = f.x; p.y = f.y; p.vx = f.vx; p.vy = f.vy;
        }
        const w = p.sp.width * p.s, h = p.sp.height * p.s;
        ctx.save();
        ctx.globalAlpha = p.a;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.scale(0.28 + 0.72 * Math.abs(Math.cos(p.tilt)), 1);
        ctx.drawImage(p.sp, -w / 2, -h / 2, w, h);
        ctx.restore();
      }
    } else if (sceneKey === 'autumn') {
      for (const p of particles) {
        p.sway += p.swayV * dt;
        p.tilt += p.vtilt * dt;
        const sw = Math.sin(p.sway);
        p.x += (sw * p.swayA + p.drift) * dt;
        p.y += p.vy * dt;
        p.rot = sw * 0.55;
        if (p.y > height + 40 || p.x < -64 || p.x > width + 64) {
          const f = mkAutumn(false);
          p.x = f.x; p.y = f.y; p.sway = f.sway;
        }
        const w = p.sp.width * p.s, h = p.sp.height * p.s;
        ctx.save();
        ctx.globalAlpha = p.a;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.scale(1, 0.45 + 0.55 * Math.abs(Math.cos(p.tilt)));
        ctx.drawImage(p.sp, -w / 2, -h / 2, w, h);
        ctx.restore();
      }
    } else if (sceneKey === 'winter') {
      const breeze = Math.sin(now * 0.0003) * 0.22;
      for (const p of particles) {
        p.ph += p.phV * dt;
        p.x += (Math.sin(p.ph) * p.drift + breeze * (0.6 + p.l * 0.3)) * dt;
        p.y += p.vy * dt;
        if (p.y > height + p.sz) { p.y = -p.sz; p.x = rand(0, width); }
        if (p.x < -p.sz) p.x = width + p.sz * 0.5;
        else if (p.x > width + p.sz) p.x = -p.sz * 0.5;
        ctx.globalAlpha = p.a;
        ctx.drawImage(p.sp, p.x - p.sz / 2, p.y - p.sz / 2, p.sz, p.sz);
      }
      ctx.globalAlpha = 1;
    } else if (schemeKey === 'dark') {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const p of particles) {
        p.ph += p.phV * dt;
        p.ang += (p.turn + Math.sin(p.ph * 0.6) * 0.01) * dt;
        p.x += Math.cos(p.ang) * p.spd * dt;
        p.y += Math.sin(p.ang) * p.spd * dt - 0.04 * dt;
        if (p.x < -30) p.x = width + 24; else if (p.x > width + 30) p.x = -24;
        if (p.y < -30) p.y = height + 24; else if (p.y > height + 30) p.y = -24;
        const br = 0.5 + 0.5 * Math.sin(p.ph);
        ctx.globalAlpha = p.a * (0.12 + 0.88 * br * br);
        ctx.drawImage(p.sp, p.x - p.sz / 2, p.y - p.sz / 2, p.sz, p.sz);
      }
      ctx.restore();
    } else {
      for (const p of particles) {
        p.ph += p.phV * dt;
        p.x += (p.vx + Math.sin(p.ph) * 0.16) * dt;
        p.y += p.vy * dt;
        if (p.y < -p.sz) { p.y = height + p.sz; p.x = rand(0, width); }
        if (p.x < -p.sz) p.x = width + p.sz; else if (p.x > width + p.sz) p.x = -p.sz;
        ctx.globalAlpha = p.a * (0.55 + 0.45 * Math.sin(p.ph));
        ctx.drawImage(p.sp, p.x - p.sz / 2, p.y - p.sz / 2, p.sz, p.sz);
      }
      ctx.globalAlpha = 1;
    }
    rafId = window.requestAnimationFrame(tick);
  }

  function resizeCanvas() {
    if (!canvas || !ctx) return;
    width = window.innerWidth;
    height = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.max(1, Math.floor(height * dpr));
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function ensureCanvas() {
    if (canvas && canvas.parentNode) return canvas;
    canvas = document.getElementById('canvas_sakura');
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.id = 'canvas_sakura';
      canvas.setAttribute('aria-hidden', 'true');
      canvas.style.position = 'fixed';
      canvas.style.inset = '0';
      canvas.style.pointerEvents = 'none';
      canvas.style.zIndex = '-2';
      canvas.style.opacity = '0';
      canvas.style.transition = 'opacity 260ms ease';
      document.body.appendChild(canvas);
    }
    ctx = canvas.getContext('2d');
    resizeCanvas();
    return canvas;
  }

  function stopEngine() {
    if (rafId) { window.cancelAnimationFrame(rafId); rafId = 0; }
    if (fadeTimer) { window.clearTimeout(fadeTimer); fadeTimer = 0; }
    if (canvas && canvas.parentNode) canvas.parentNode.removeChild(canvas);
    canvas = ctx = null;
    particles = [];
    lastTime = 0;
    lastDraw = 0;
  }

  function applyScene(season, smooth) {
    if (isReduced()) { stopEngine(); return; }
    const el = ensureCanvas();
    const dark = isDark();
    const nextScheme = dark ? 'dark' : 'light';

    const swap = () => {
      sceneKey = season;
      schemeKey = nextScheme;
      el.dataset.season = season;
      particles = buildParticles(season, dark);
      lastTime = 0;
      lastDraw = 0;
      if (!rafId && !paused) rafId = window.requestAnimationFrame(tick);
      window.requestAnimationFrame(() => { if (canvas) canvas.style.opacity = '1'; });
    };

    if (fadeTimer) { window.clearTimeout(fadeTimer); fadeTimer = 0; }
    if (smooth && sceneKey) {
      el.style.opacity = '0';
      fadeTimer = window.setTimeout(() => { fadeTimer = 0; swap(); }, 260);
    } else {
      swap();
    }
  }

  function setSeason(season) {
    if (!SEASONS.includes(season)) return;
    if (season === sceneKey && schemeKey === (isDark() ? 'dark' : 'light')) return;
    sessionSeason = season;
    try { localStorage.setItem(STORAGE_KEY, season); } catch {}
    document.documentElement.dataset.season = season;
    if (document.body) applyScene(season, true);
  }

  function syncFromDom() {
    const nextSeason = resolveSeason();
    const nextScheme = isDark() ? 'dark' : 'light';
    if (isReduced()) { stopEngine(); return; }
    if (nextSeason !== sceneKey || nextScheme !== schemeKey) applyScene(nextSeason, true);
  }

  window.addEventListener('tachika:seasonchange', e => {
    const s = e && e.detail && e.detail.season;
    if (SEASONS.includes(s)) sessionSeason = s;
    syncFromDom();
  });
  window.addEventListener('onColorSchemeChange', syncFromDom);

  if (typeof MutationObserver === 'function') {
    new MutationObserver(syncFromDom).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-season', 'data-scheme']
    });
  }

  document.addEventListener('visibilitychange', () => {
    paused = !!document.hidden;
    if (paused) {
      if (rafId) { window.cancelAnimationFrame(rafId); rafId = 0; }
    } else if (canvas && !isReduced() && !rafId) {
      lastTime = 0;
      lastDraw = 0;
      rafId = window.requestAnimationFrame(tick);
    }
  });

  window.addEventListener('resize', () => {
    if (resizeTimer) window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      resizeTimer = 0;
      if (!canvas || isReduced()) return;
      const prevMob = width < 768;
      resizeCanvas();
      if (prevMob !== (width < 768) && sceneKey) particles = buildParticles(sceneKey, isDark());
    }, 150);
  }, { passive: true });

  if (reducedMql && typeof reducedMql.addEventListener === 'function') {
    reducedMql.addEventListener('change', () => {
      if (isReduced()) stopEngine();
      else if (document.body) applyScene(resolveSeason(), false);
    });
  }

  window.TachikaSeason = {
    names: SEASONS.slice(),
    current: resolveSeason,
    set: setSeason,
    byMonth
  };

  const boot = () => {
    const s = resolveSeason();
    document.documentElement.dataset.season = s;
    applyScene(s, false);
  };
  if (document.body) boot();
  else document.addEventListener('DOMContentLoaded', boot);
})();
