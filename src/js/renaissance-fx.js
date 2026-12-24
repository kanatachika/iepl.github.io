/*
 * Tachika interaction effects, ambient animation activity and procedural audio.
 * - Passive touch and mouse listeners
 * - Instant .is-tap-flash + gold-rose .ren-ripple + subtle touch vibrate(10)
 * - Pooled stardust sparks (16) + SVG rose petals (12)
 * - .ren-crown hover/tap petal shedding (2-4 petals off rim)
 * - Pointer-fine desktop only: astrolabe cursor, magnetic pull (<=3.5px), ±3.5° 3D tilt
 * - Zero-byte Web Audio harp/lyre & wax-seal synth (default muted)
 */
(() => {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const BTN_SEL = '.ren-btn,.ren-crown,.ren-crest,.menu a,#season-toggle,#scheme-toggle,#sound-toggle,.news-pill-btn,.news-filter-btn,.letter-enter,.page-link,.tagCloud-tags a,.article-category a,.waifu-badge';
  const TILT_SEL = '.article-list > article,.oracle-scroll,.work-item,.story-card';
  const TAP_SEL = `${BTN_SEL},${TILT_SEL}`;
  const ORN_SEL = '.article-list > article,.oracle-scroll,.work-item,.ornament-divider,.letter-fleuron,.section-title';
  const INTERACTIVE_SEL = 'a,button,[role="button"],input,textarea,select';
  const SPARK_MAX = 16;
  const PETAL_MAX = 12;
  const TAP_MS = 420;
  const IDLE_MS = 5000;
  const NOTES = [587.33, 659.25, 739.99, 880, 987.77, 1174.66];

  const root = document.documentElement;
  const reducedMql = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const fineMql = window.matchMedia ? window.matchMedia('(hover: hover) and (pointer: fine)') : null;

  const isReduced = () => !!(reducedMql && reducedMql.matches);
  const isFine = () => !!(fineMql && fineMql.matches);
  const desktopFx = () => isFine() && !isReduced();
  const isSoundOn = () => root.dataset.sound === 'on';
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  // Freeze the last frame while reading or scrolling. Use a single deadline rather
  // than scheduling another timer or writing a DOM attribute on every pointer move.
  let idleTimer = 0, scrollTimer = 0, lastActivity = 0;
  function setPaused(paused, scrolling = false) {
    if (root.classList.contains('ambient-paused') === paused &&
        root.classList.contains('ambient-scrolling') === scrolling) return;
    root.classList.toggle('ambient-paused', paused);
    root.classList.toggle('ambient-scrolling', scrolling);
    window.dispatchEvent(new Event('tachika:motionchange'));
  }

  function checkIdle() {
    const left = IDLE_MS - (performance.now() - lastActivity);
    idleTimer = left > 0 ? window.setTimeout(checkIdle, left) : 0;
    if (!idleTimer) setPaused(true);
  }

  function wake() {
    if (document.hidden) return;
    lastActivity = performance.now();
    if (idleTimer || scrollTimer) return;
    setPaused(false);
    idleTimer = window.setTimeout(checkIdle, IDLE_MS);
  }

  function onScroll() {
    if (!scrollTimer) {
      window.clearTimeout(idleTimer);
      idleTimer = 0;
      setPaused(true, true);
    }
    window.clearTimeout(scrollTimer);
    scrollTimer = window.setTimeout(() => {
      scrollTimer = 0;
      wake();
    }, 180);
  }

  /* ---------------- Zero-byte Web Audio ("音韵") ---------------- */

  let audioCtx = null;
  let noiseBuf = null;
  let lastHoverAt = 0;
  let lastTapAt = 0;
  let noteIdx = 0;

  function ensureAudio(allowCreate) {
    if (!isSoundOn()) return null;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!audioCtx) {
      if (!allowCreate) return null;
      audioCtx = new AC();
    }
    if (audioCtx.state === 'suspended' && allowCreate) audioCtx.resume().catch(() => {});
    return audioCtx;
  }

  function getNoise(ctx) {
    if (noiseBuf) return noiseBuf;
    const len = Math.floor(ctx.sampleRate * 0.08);
    noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return noiseBuf;
  }

  function pluck(ctx, freq, delay, dur, peak, type = 'triangle') {
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const flt = ctx.createBiquadFilter();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    flt.type = 'lowpass';
    flt.frequency.setValueAtTime(freq * 3.2, t);
    flt.frequency.exponentialRampToValueAtTime(freq * 1.1, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(flt); flt.connect(g); g.connect(ctx.destination);
    osc.start(t); osc.stop(t + dur + 0.02);
  }

  function noiseTap(ctx, freq, q, dur, peak) {
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = getNoise(ctx);
    const flt = ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(freq, t);
    flt.Q.setValueAtTime(q, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(peak, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(flt); flt.connect(g); g.connect(ctx.destination);
    src.start(t); src.stop(t + dur + 0.01);
  }

  function play(kind) {
    try {
      if (!isSoundOn()) return;
      const now = performance.now();
      const isHover = kind === 'hover';
      if (isHover) {
        if (now - lastHoverAt < 90) return;
        lastHoverAt = now;
      } else if (kind === 'tap' || kind === 'click') {
        if (now - lastTapAt < 45) return;
        lastTapAt = now;
      }
      const ctx = ensureAudio(!isHover);
      if (!ctx || (isHover && ctx.state !== 'running')) return;

      if (isHover) {
        pluck(ctx, NOTES[noteIdx++ % NOTES.length], 0, 0.22, 0.022, 'sine');
      } else if (kind === 'tap' || kind === 'click') {
        noiseTap(ctx, 1100, 1.4, 0.035, 0.045);
        pluck(ctx, 293.66, 0, 0.09, 0.028, 'sine');
      } else if (kind === 'season') {
        pluck(ctx, 440, 0, 0.36, 0.038);
        pluck(ctx, 659.25, 0.06, 0.42, 0.034, 'sine');
      } else if (kind === 'scheme') {
        const dark = root.dataset.scheme === 'dark';
        pluck(ctx, dark ? 523.25 : 440, 0, 0.34, 0.036);
        pluck(ctx, dark ? 392 : 587.33, 0.06, 0.4, 0.032, 'sine');
      } else if (kind === 'chord' || kind === 'enter') {
        [293.66, 440, 587.33, 739.99].forEach((f, i) => {
          pluck(ctx, f, i * 0.065, 0.58, 0.036 - i * 0.004, i & 1 ? 'sine' : 'triangle');
        });
      } else if (kind === 'seal') {
        noiseTap(ctx, 1850, 2.2, 0.028, 0.065);
        pluck(ctx, 440, 0.015, 0.72, 0.04, 'sine');
        pluck(ctx, 659.25, 0.03, 0.64, 0.028, 'triangle');
      }
    } catch {}
  }

  /* ---------------- Pooled Particles (16 Sparks + 12 Petals = 28) ---------------- */

  let sparkPool = null, sparkIdx = 0;
  let petalPool = null, petalIdx = 0;
  let fxRaf = 0, fxLast = 0;

  function hideParticle(el) {
    el.style.opacity = '0';
    el.style.transform = 'translate3d(-99px,-99px,0)';
  }

  function ensureSparks() {
    if (sparkPool || !document.body) return sparkPool;
    sparkPool = [];
    for (let i = 0; i < SPARK_MAX; i++) {
      const el = document.createElement('span');
      el.className = 'ren-stardust';
      el.setAttribute('aria-hidden', 'true');
      hideParticle(el);
      document.body.appendChild(el);
      sparkPool.push({ el, x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 520, rot: 0, vrot: 0.25, sc: 1, g: 0.00022 });
    }
    return sparkPool;
  }

  function makePetalNode(i) {
    const hasSym = !!(document.getElementById && document.getElementById('orn-rose-petal-a'));
    if (hasSym) {
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('class', 'ren-petal-burst');
      svg.setAttribute('viewBox', '0 0 20 24');
      svg.setAttribute('aria-hidden', 'true');
      const use = document.createElementNS(SVG_NS, 'use');
      use.setAttribute('href', i & 1 ? '#orn-rose-petal-b' : '#orn-rose-petal-a');
      svg.appendChild(use);
      return svg;
    }
    const span = document.createElement('span');
    span.className = 'ren-petal-burst';
    span.setAttribute('aria-hidden', 'true');
    return span;
  }

  function ensurePetals() {
    if (petalPool || !document.body) return petalPool;
    petalPool = [];
    for (let i = 0; i < PETAL_MAX; i++) {
      const el = makePetalNode(i);
      hideParticle(el);
      document.body.appendChild(el);
      petalPool.push({ el, x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 820, rot: 0, vrot: 0.2, sway: 0, sc: 1, g: 0.00011 });
    }
    return petalPool;
  }

  function stepPool(pool, dt, isPetal) {
    let alive = 0;
    for (const p of pool) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.life = 0;
        p.el.style.opacity = '0';
        continue;
      }
      alive++;
      const t = 1 - p.life / p.max;
      p.vy += p.g * dt;
      if (isPetal) {
        p.sway += 0.008 * dt;
        p.x += (p.vx + Math.sin(p.sway) * 0.032) * dt;
      } else {
        p.x += p.vx * dt;
      }
      p.y += p.vy * dt;
      p.rot += p.vrot * dt;
      const sc = p.sc * (isPetal ? 1 - t * 0.35 : 1 - t * 0.65);
      const op = isPetal ? (t < 0.12 ? t / 0.12 : 1 - ((t - 0.12) / 0.88) ** 2) : 1 - t * t;
      p.el.style.opacity = op.toFixed(3);
      p.el.style.transform = `translate3d(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px,0) rotate(${p.rot.toFixed(0)}deg) scale(${sc.toFixed(2)})`;
    }
    return alive;
  }

  function tickFx(now) {
    const dt = fxLast ? Math.min(48, now - fxLast) : 16;
    fxLast = now;
    let alive = 0;
    if (sparkPool) alive += stepPool(sparkPool, dt, false);
    if (petalPool) alive += stepPool(petalPool, dt, true);
    if (alive > 0 && !document.hidden) {
      fxRaf = window.requestAnimationFrame(tickFx);
    } else {
      fxRaf = 0;
      fxLast = 0;
    }
  }

  function startFxLoop() {
    if (!fxRaf && !document.hidden) {
      fxLast = 0;
      fxRaf = window.requestAnimationFrame(tickFx);
    }
  }

  function burst(x, y, count = 6) {
    if (isReduced() || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const pool = ensureSparks();
    if (!pool) return;
    const n = Math.min(count, 12);
    for (let i = 0; i < n; i++) {
      const p = pool[sparkIdx++ % SPARK_MAX];
      const ang = (Math.PI * 2 * i) / n + (Math.random() - 0.5) * 0.6;
      const spd = 0.045 + Math.random() * 0.11;
      p.x = x; p.y = y;
      p.vx = Math.cos(ang) * spd;
      p.vy = Math.sin(ang) * spd - 0.04;
      p.max = 380 + Math.random() * 240;
      p.life = p.max;
      p.rot = Math.random() * 360;
      p.vrot = (Math.random() - 0.5) * 0.45;
      p.sc = 0.7 + Math.random() * 0.75;
    }
    startFxLoop();
  }

  function petals(x, y, count = 3, spread = 24) {
    if (isReduced() || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const pool = ensurePetals();
    if (!pool) return;
    const n = Math.min(count, 8);
    for (let i = 0; i < n; i++) {
      const p = pool[petalIdx++ % PETAL_MAX];
      const ang = (Math.PI * 2 * i) / n + (Math.random() - 0.5) * 0.9;
      const spd = 0.025 + Math.random() * 0.055;
      p.x = x + (Math.random() - 0.5) * spread;
      p.y = y + (Math.random() - 0.5) * (spread * 0.5);
      p.vx = Math.cos(ang) * spd;
      p.vy = Math.sin(ang) * spd * 0.6 - 0.035;
      p.max = 680 + Math.random() * 320;
      p.life = p.max;
      p.rot = Math.random() * 360;
      p.vrot = (Math.random() < 0.5 ? -1 : 1) * (0.14 + Math.random() * 0.18);
      p.sway = Math.random() * 6.28;
      p.sc = 0.68 + Math.random() * 0.52;
    }
    startFxLoop();
  }

  function shedFromCrown(el, count) {
    if (!el || isReduced()) return;
    const r = el.getBoundingClientRect();
    if (r.width < 12) return;
    petals(r.left + r.width / 2, r.top + r.height * 0.45, count, Math.min(r.width * 0.75, 96));
  }

  /* ---------------- Tap Flash (Touch + Mouse, Never Stuck) ---------------- */

  const flashTimers = new Map();
  function triggerTapFlash(el) {
    if (!el || !el.classList) return;
    const prev = flashTimers.get(el);
    if (prev) window.clearTimeout(prev);
    el.classList.add('is-tap-flash');
    const id = window.setTimeout(() => {
      el.classList.remove('is-tap-flash');
      flashTimers.delete(el);
    }, TAP_MS);
    flashTimers.set(el, id);
  }

  function clearTapFlashes() {
    for (const [el, id] of flashTimers) {
      window.clearTimeout(id);
      el.classList.remove('is-tap-flash');
    }
    flashTimers.clear();
  }

  /* ---------------- Custom Astrolabe Cursor (Desktop Fine Only) ---------------- */

  let curRing = null, curDot = null, curRaf = 0;
  let rx = 0, ry = 0, curReady = false, cursorTime = 0;
  let tiltX = 0, tiltY = 0, targetX = 0, targetY = 0;

  // Smooth the ring and card together, without restarting a CSS transition per pointer event.
  function tickCursor(now) {
    curRaf = 0;
    if (!curReady || !desktopFx()) return;
    if (now - cursorTime < 1000 / 60 - 1) {
      curRaf = window.requestAnimationFrame(tickCursor);
      return;
    }
    const amount = 1 - Math.exp(-Math.min(32, now - cursorTime) / 52);
    cursorTime = now;
    const dx = ptrX - rx, dy = ptrY - ry;
    rx += dx * amount; ry += dy * amount;
    curRing.style.translate = `${rx.toFixed(1)}px ${ry.toFixed(1)}px`;
    let moving = Math.abs(dx) > 0.2 || Math.abs(dy) > 0.2;
    if (activeCard) {
      tiltX += (targetX - tiltX) * amount;
      tiltY += (targetY - tiltY) * amount;
      activeCard.style.setProperty('--rx', `${tiltX.toFixed(2)}deg`);
      activeCard.style.setProperty('--ry', `${tiltY.toFixed(2)}deg`);
      moving ||= Math.abs(targetX - tiltX) > 0.01 || Math.abs(targetY - tiltY) > 0.01;
    }
    if (moving) curRaf = window.requestAnimationFrame(tickCursor);
  }

  function syncCursorState() {
    const enable = desktopFx();
    root.classList.toggle('has-ren-cursor', enable);
    if (!enable) {
      if (curRing) curRing.classList.add('is-hidden');
      if (curDot) curDot.classList.add('is-hidden');
      return;
    }
    if (!curRing && document.body) {
      curRing = document.createElement('span');
      curRing.className = 'ren-cursor is-hidden';
      curRing.setAttribute('aria-hidden', 'true');
      curDot = document.createElement('span');
      curDot.className = 'ren-cursor-dot is-hidden';
      curDot.setAttribute('aria-hidden', 'true');
      document.body.append(curRing, curDot);
    }
  }

  /* ---------------- Magnetic / Tilt / Specular (Desktop Fine Only) ---------------- */

  let ptrX = 0, ptrY = 0, ptrTarget = null, ptrRaf = 0;
  let activeBtn = null, activeCard = null;
  let lastCrownHover = 0;

  function resetBtn(el) {
    if (!el) return;
    el.style.transform = '';
    el.style.removeProperty('--mx');
    el.style.removeProperty('--my');
  }

  function resetCard(el) {
    if (!el) return;
    tiltX = tiltY = targetX = targetY = 0;
    el.style.removeProperty('--rx');
    el.style.removeProperty('--ry');
  }

  function flushPointer() {
    ptrRaf = 0;
    if (!desktopFx()) return;
    const t = ptrTarget;
    if (!t || !t.closest) return;

    // Read both rectangles before changing the cursor, button or card styles.
    const nextBtn = t.closest(BTN_SEL);
    const nextCard = t.closest(TILT_SEL);
    const btnRect = nextBtn?.getBoundingClientRect();
    const cardRect = nextCard?.getBoundingClientRect();
    if (curDot && curRing) {
      if (!curReady) {
        rx = ptrX; ry = ptrY; curReady = true;
        curRing.style.translate = `${rx}px ${ry}px`;
      }
      curDot.style.transform = `translate3d(${ptrX.toFixed(1)}px,${ptrY.toFixed(1)}px,0)`;
      curDot.classList.remove('is-hidden');
      curRing.classList.remove('is-hidden');
      curRing.classList.toggle('is-hover', !!t.closest(INTERACTIVE_SEL));
      if (!curRaf) curRaf = window.requestAnimationFrame(tickCursor);
    }

    if (activeBtn && activeBtn !== nextBtn) resetBtn(activeBtn);
    activeBtn = nextBtn;
    if (activeBtn) {
      const r = btnRect;
      if (r.width > 0 && r.height > 0) {
        const px = clamp((ptrX - r.left) / r.width, 0, 1);
        const py = clamp((ptrY - r.top) / r.height, 0, 1);
        activeBtn.style.setProperty('--mx', `${(px * 100).toFixed(1)}%`);
        activeBtn.style.setProperty('--my', `${(py * 100).toFixed(1)}%`);
        activeBtn.style.transform = `translate3d(${clamp((px - 0.5) * 7, -3.5, 3.5).toFixed(2)}px,${clamp((py - 0.5) * 7, -3.5, 3.5).toFixed(2)}px,0)`;
      }
    }

    if (activeCard && activeCard !== nextCard) resetCard(activeCard);
    activeCard = nextCard;
    if (activeCard) {
      const r = cardRect;
      if (r.width > 0 && r.height > 0) {
        const px = clamp((ptrX - r.left) / r.width, 0, 1);
        const py = clamp((ptrY - r.top) / r.height, 0, 1);
        targetX = -(py - 0.5) * 7;
        targetY = (px - 0.5) * 7;
      }
    }
  }

  function spawnRipple(target, x, y) {
    const r = target.getBoundingClientRect();
    if (r.width < 12 || r.height < 12) return;
    const size = Math.round(Math.max(r.width, r.height) * 1.45);
    const span = document.createElement('span');
    span.className = 'ren-ripple';
    span.setAttribute('aria-hidden', 'true');
    // Stay in viewport coordinates while the button scales or its parent tilts.
    // CSS centers the circle once, at the pointerdown position.
    span.style.width = span.style.height = `${size}px`;
    span.style.left = `${x}px`;
    span.style.top = `${y}px`;
    document.body.appendChild(span);
    const remove = () => span.remove();
    span.addEventListener('animationend', remove, { once: true });
    span.addEventListener('animationcancel', remove, { once: true });
    window.setTimeout(remove, 650);
  }

  /* ---------------- Season Emblem ---------------- */

  let dismissEmblem = () => {};

  function emblem(name) {
    dismissEmblem();
    if (isReduced() || document.hidden) return;
    const veil = document.createElement('div');
    veil.className = 'season-emblem';
    veil.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.className = 'season-emblem__name';
    label.textContent = name;
    veil.appendChild(label);
    document.body.appendChild(veil);
    let fallback = 0;
    const remove = () => { window.clearTimeout(fallback); veil.remove(); };
    veil.addEventListener('animationend', remove, { once: true });
    veil.addEventListener('animationcancel', remove, { once: true });
    // animationend never fires if styles are missing or the page is frozen.
    fallback = window.setTimeout(remove, 950);
    dismissEmblem = remove;
  }

  /* ---------------- Ornament Draw-In ---------------- */

  function initOrnaments() {
    const els = document.querySelectorAll(ORN_SEL);
    if (!els.length) return;
    if (isReduced() || !('IntersectionObserver' in window)) {
      for (const el of els) el.classList.add('is-ornament-in');
      return;
    }
    const io = new IntersectionObserver(entries => {
      for (const e of entries) {
        if (e.isIntersecting) { e.target.classList.add('is-ornament-in'); io.unobserve(e.target); }
      }
    }, { rootMargin: '120px 0px 40px 0px', threshold: 0.01 });
    for (const el of els) io.observe(el);
  }

  /* ---------------- Touch, pointer and page lifecycle ---------------- */

  function onPointerMove(e) {
    wake();
    if (!desktopFx() || e.pointerType === 'touch') return;
    ptrX = e.clientX; ptrY = e.clientY; ptrTarget = e.target;
    if (!ptrRaf) ptrRaf = window.requestAnimationFrame(flushPointer);
  }

  function onPointerOver(e) {
    if (e.pointerType === 'touch' || !e.target || !e.target.closest) return;
    const hit = e.target.closest(BTN_SEL);
    if (!hit || (e.relatedTarget && hit.contains(e.relatedTarget))) return;
    play('hover');
    if (hit.classList && hit.classList.contains('ren-crown') && !isReduced()) {
      const now = performance.now();
      if (now - lastCrownHover > 220) {
        lastCrownHover = now;
        shedFromCrown(hit, 2 + Math.floor(Math.random() * 2));
      }
    }
  }

  function onPointerDown(e) {
    wake();
    const isTouch = e.pointerType === 'touch';
    if (!isTouch && e.button !== 0) return;
    const target = e.target && e.target.closest ? e.target.closest(TAP_SEL) : null;
    const btn = e.target && e.target.closest ? e.target.closest(BTN_SEL) : null;

    if (target) triggerTapFlash(target);
    if (btn && !isReduced()) spawnRipple(btn, e.clientX, e.clientY);
    if (!isReduced()) {
      burst(e.clientX, e.clientY, isTouch ? 5 : 6);
      if (btn && btn.classList && btn.classList.contains('ren-crown')) {
        shedFromCrown(btn, 3);
      } else if (btn || isTouch) {
        petals(e.clientX, e.clientY, isTouch ? 3 : 2, 18);
      }
    }
    if (isTouch) {
      try { navigator.vibrate && navigator.vibrate(10); } catch {}
    }
    if (curRing) curRing.classList.add('is-pressed');
    if (isSoundOn()) {
      const id = (btn && btn.id) || '';
      if (btn && id !== 'season-toggle' && id !== 'scheme-toggle' && id !== 'sound-toggle') play('tap');
      else try { ensureAudio(true); } catch {}
    }
  }

  function onPointerUp() {
    if (curRing) curRing.classList.remove('is-pressed');
  }

  function onLeave() {
    curReady = false;
    if (curRaf) { window.cancelAnimationFrame(curRaf); curRaf = 0; }
    if (ptrRaf) { window.cancelAnimationFrame(ptrRaf); ptrRaf = 0; }
    resetBtn(activeBtn); activeBtn = null;
    resetCard(activeCard); activeCard = null;
    clearTapFlashes();
    if (curRing) { curRing.classList.remove('is-pressed'); curRing.classList.add('is-hidden'); }
    if (curDot) curDot.classList.add('is-hidden');
  }

  function onVisibility() {
    if (document.hidden) {
      window.clearTimeout(idleTimer);
      window.clearTimeout(scrollTimer);
      idleTimer = scrollTimer = 0;
      setPaused(true);
      onLeave();
      for (const ripple of document.querySelectorAll('.ren-ripple')) ripple.remove();
      dismissEmblem();
      if (fxRaf) {
        window.cancelAnimationFrame(fxRaf);
        fxRaf = 0;
        // A cached page must not come back with stale click particles.
        for (const pool of [sparkPool, petalPool]) {
          if (pool) for (const p of pool) { p.life = 0; hideParticle(p.el); }
        }
      }
    } else wake();
  }

  function boot() {
    wake();
    document.addEventListener('keydown', wake);
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('tachika:seasonchange', wake);
    reducedMql?.addEventListener('change', wake);
    syncCursorState();
    initOrnaments();
    document.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('pointerover', onPointerOver, { passive: true });
    document.addEventListener('pointerdown', onPointerDown, { passive: true });
    document.addEventListener('pointerup', onPointerUp, { passive: true });
    document.addEventListener('pointercancel', onLeave, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    document.documentElement.addEventListener('mouseleave', onLeave);
    window.addEventListener('blur', onLeave);
    if (reducedMql && reducedMql.addEventListener) {
      reducedMql.addEventListener('change', () => { if (isReduced()) onLeave(); syncCursorState(); });
    }
    if (fineMql && fineMql.addEventListener) fineMql.addEventListener('change', syncCursorState);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  window.TachikaFX = { play, burst, petals, emblem };
})();
