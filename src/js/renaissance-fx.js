/*
 * Tachika Renaissance FX & "音韵" Procedural Web Audio Engine
 * - Magnetic buttons + specular spotlight (--mx / --my)
 * - Card micro-3D tilt (±3.5deg via --rx / --ry)
 * - Wax-gold click ripple (.ren-ripple)
 * - Classical astrolabe/quill cursor + pooled gold stardust bursts (max 24 nodes)
 * - Zero-byte Web Audio harp/lyre & wax-seal synthesizer (default muted)
 * - Ornament draw-in observer (.is-ornament-in)
 */
(() => {
  'use strict';

  const BTN_SEL = '.ren-btn,.menu a,#season-toggle,#scheme-toggle,#sound-toggle,.news-pill-btn,.news-filter-btn,.letter-enter,.page-link,.tagCloud-tags a,.article-category a';
  const TILT_SEL = '.article-list > article,.oracle-scroll,.work-item,.adv-card';
  const ORN_SEL = '.article-list > article,.oracle-scroll,.work-item,.adv-card,.ornament-divider,.letter-fleuron,.section-title';
  const INTERACTIVE_SEL = 'a,button,[role="button"],input,textarea,select';
  const DUST_MAX = 24;
  const NOTES = [587.33, 659.25, 739.99, 880, 987.77, 1174.66]; // D Dorian/major harp

  const root = document.documentElement;
  const reducedMql = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const fineMql = window.matchMedia ? window.matchMedia('(hover: hover) and (pointer: fine)') : null;

  const isReduced = () => !!(reducedMql && reducedMql.matches);
  const isFine = () => !!(fineMql && fineMql.matches);
  const fxActive = () => isFine() && !isReduced();
  const isSoundOn = () => root.dataset.sound === 'on';
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  /* ---------------- Zero-byte Web Audio ("音韵") ---------------- */

  let audioCtx = null;
  let noiseBuf = null;
  let lastHoverAt = 0;
  let noteIdx = 0;

  function ensureAudio(allowCreate) {
    if (!isSoundOn()) return null;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!audioCtx) {
      if (!allowCreate) return null;
      audioCtx = new AC();
    }
    if (audioCtx.state === 'suspended' && allowCreate) {
      audioCtx.resume().catch(() => {});
    }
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

  function pluck(ctx, freq, delay, dur, gainPeak, type = 'triangle') {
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
    g.gain.linearRampToValueAtTime(gainPeak, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(flt);
    flt.connect(g);
    g.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  function noiseTap(ctx, freq, q, dur, gainPeak) {
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = getNoise(ctx);
    const flt = ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(freq, t);
    flt.Q.setValueAtTime(q, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gainPeak, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(flt);
    flt.connect(g);
    g.connect(ctx.destination);
    src.start(t);
    src.stop(t + dur + 0.01);
  }

  function play(kind) {
    try {
      if (!isSoundOn()) return;
      const isHover = kind === 'hover';
      if (isHover) {
        const now = performance.now();
        if (now - lastHoverAt < 90) return;
        lastHoverAt = now;
      }
      const ctx = ensureAudio(!isHover);
      if (!ctx || (isHover && ctx.state !== 'running')) return;

      if (kind === 'hover') {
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

  /* ---------------- Stardust Pool (max 24 nodes) ---------------- */

  let dustPool = null;
  let dustCursor = 0;
  let dustRaf = 0;
  let dustLast = 0;

  function ensureDustPool() {
    if (dustPool || !document.body) return dustPool;
    dustPool = [];
    for (let i = 0; i < DUST_MAX; i++) {
      const el = document.createElement('span');
      el.className = 'ren-stardust';
      el.setAttribute('aria-hidden', 'true');
      el.style.opacity = '0';
      el.style.transform = 'translate3d(-99px,-99px,0)';
      document.body.appendChild(el);
      dustPool.push({ el, x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 520, rot: 0, sc: 1 });
    }
    return dustPool;
  }

  function tickDust(now) {
    if (!dustPool) { dustRaf = 0; return; }
    const dt = dustLast ? Math.min(48, now - dustLast) : 16;
    dustLast = now;
    let alive = 0;
    for (const p of dustPool) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.life = 0;
        p.el.style.opacity = '0';
        continue;
      }
      alive++;
      const t = 1 - p.life / p.max;
      p.vy += 0.00022 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += 0.25 * dt;
      const sc = p.sc * (1 - t * 0.65);
      p.el.style.opacity = (1 - t * t).toFixed(3);
      p.el.style.transform = `translate3d(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px,0) rotate(${p.rot.toFixed(0)}deg) scale(${sc.toFixed(2)})`;
    }
    if (alive > 0) {
      dustRaf = window.requestAnimationFrame(tickDust);
    } else {
      dustRaf = 0;
      dustLast = 0;
    }
  }

  function burst(x, y, count = 8) {
    if (!fxActive() || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const pool = ensureDustPool();
    if (!pool) return;
    const n = Math.min(count, 14);
    for (let i = 0; i < n; i++) {
      const p = pool[dustCursor++ % DUST_MAX];
      const ang = (Math.PI * 2 * i) / n + (Math.random() - 0.5) * 0.65;
      const spd = 0.045 + Math.random() * 0.11;
      p.x = x;
      p.y = y;
      p.vx = Math.cos(ang) * spd;
      p.vy = Math.sin(ang) * spd - 0.04;
      p.max = 380 + Math.random() * 240;
      p.life = p.max;
      p.rot = Math.random() * 360;
      p.sc = 0.7 + Math.random() * 0.8;
    }
    if (!dustRaf) {
      dustLast = 0;
      dustRaf = window.requestAnimationFrame(tickDust);
    }
  }

  /* ---------------- Custom Astrolabe Cursor ---------------- */

  let curRing = null, curDot = null, curRaf = 0;
  let tx = -100, ty = -100, rx = -100, ry = -100, curReady = false;

  function tickCursor() {
    curRaf = 0;
    if (!curRing || !fxActive()) return;
    const dx = tx - rx;
    const dy = ty - ry;
    rx += dx * 0.22;
    ry += dy * 0.22;
    curRing.style.transform = `translate3d(${rx.toFixed(1)}px,${ry.toFixed(1)}px,0)`;
    if (Math.abs(dx) > 0.2 || Math.abs(dy) > 0.2) {
      curRaf = window.requestAnimationFrame(tickCursor);
    }
  }

  function syncCursorState() {
    const enable = fxActive();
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

  /* ---------------- Magnetic / Tilt / Specular (Single rAF) ---------------- */

  let ptrX = 0, ptrY = 0, ptrTarget = null, ptrRaf = 0;
  let activeBtn = null, activeCard = null;

  function resetBtn(el) {
    if (!el) return;
    el.style.transform = '';
    el.style.removeProperty('--mx');
    el.style.removeProperty('--my');
  }

  function resetCard(el) {
    if (!el) return;
    el.style.removeProperty('--rx');
    el.style.removeProperty('--ry');
    el.style.removeProperty('--mx');
    el.style.removeProperty('--my');
  }

  function flushPointer() {
    ptrRaf = 0;
    if (!fxActive()) return;
    const t = ptrTarget;
    if (!t || !t.closest) return;

    if (curDot && curRing) {
      if (!curReady) { rx = tx = ptrX; ry = ty = ptrY; curReady = true; }
      tx = ptrX; ty = ptrY;
      curDot.style.transform = `translate3d(${ptrX.toFixed(1)}px,${ptrY.toFixed(1)}px,0)`;
      curDot.classList.remove('is-hidden');
      curRing.classList.remove('is-hidden');
      curRing.classList.toggle('is-hover', !!t.closest(INTERACTIVE_SEL));
      if (!curRaf) curRaf = window.requestAnimationFrame(tickCursor);
    }

    const nextBtn = t.closest(BTN_SEL);
    if (activeBtn && activeBtn !== nextBtn) resetBtn(activeBtn);
    activeBtn = nextBtn;
    if (activeBtn) {
      const r = activeBtn.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        const px = clamp((ptrX - r.left) / r.width, 0, 1);
        const py = clamp((ptrY - r.top) / r.height, 0, 1);
        activeBtn.style.setProperty('--mx', `${(px * 100).toFixed(1)}%`);
        activeBtn.style.setProperty('--my', `${(py * 100).toFixed(1)}%`);
        const dx = clamp((px - 0.5) * 7, -3.5, 3.5);
        const dy = clamp((py - 0.5) * 7, -3.5, 3.5);
        activeBtn.style.transform = `translate3d(${dx.toFixed(2)}px,${dy.toFixed(2)}px,0)`;
      }
    }

    const nextCard = t.closest(TILT_SEL);
    if (activeCard && activeCard !== nextCard) resetCard(activeCard);
    activeCard = nextCard;
    if (activeCard) {
      const r = activeCard.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        const px = clamp((ptrX - r.left) / r.width, 0, 1);
        const py = clamp((ptrY - r.top) / r.height, 0, 1);
        activeCard.style.setProperty('--mx', `${(px * 100).toFixed(1)}%`);
        activeCard.style.setProperty('--my', `${(py * 100).toFixed(1)}%`);
        activeCard.style.setProperty('--rx', `${(-(py - 0.5) * 7).toFixed(2)}deg`);
        activeCard.style.setProperty('--ry', `${((px - 0.5) * 7).toFixed(2)}deg`);
      }
    }
  }

  function spawnRipple(target, x, y) {
    if (isReduced()) return;
    const r = target.getBoundingClientRect();
    if (r.width < 12 || r.height < 12) return;
    const size = Math.max(r.width, r.height) * 1.4;
    const span = document.createElement('span');
    span.className = 'ren-ripple';
    span.setAttribute('aria-hidden', 'true');
    span.style.width = `${size.toFixed(0)}px`;
    span.style.height = `${size.toFixed(0)}px`;
    span.style.left = `${(x - r.left - size / 2).toFixed(1)}px`;
    span.style.top = `${(y - r.top - size / 2).toFixed(1)}px`;
    target.classList.add('ren-has-ripple');
    target.appendChild(span);
    let removed = false;
    const kill = () => {
      if (removed) return;
      removed = true;
      if (span.parentNode) span.parentNode.removeChild(span);
    };
    span.addEventListener('animationend', kill, { once: true });
    window.setTimeout(kill, 650);
  }

  /* ---------------- SVG Ornament Draw-In ---------------- */

  function initOrnaments() {
    const els = document.querySelectorAll(ORN_SEL);
    if (!els.length) return;
    if (isReduced() || !('IntersectionObserver' in window)) {
      for (const el of els) el.classList.add('is-ornament-in');
      return;
    }
    const io = new IntersectionObserver(entries => {
      for (const e of entries) {
        if (e.isIntersecting) {
          e.target.classList.add('is-ornament-in');
          io.unobserve(e.target);
        }
      }
    }, { rootMargin: '120px 0px 40px 0px', threshold: 0.01 });
    for (const el of els) io.observe(el);
  }

  /* ---------------- Events & Boot ---------------- */

  function onPointerMove(e) {
    if (!fxActive() || e.pointerType === 'touch') return;
    ptrX = e.clientX;
    ptrY = e.clientY;
    ptrTarget = e.target;
    if (!ptrRaf) ptrRaf = window.requestAnimationFrame(flushPointer);
  }

  function onPointerOver(e) {
    if (e.pointerType === 'touch' || !e.target.closest) return;
    const hit = e.target.closest(BTN_SEL);
    if (hit && (!e.relatedTarget || !hit.contains(e.relatedTarget))) {
      play('hover');
    }
  }

  function onPointerDown(e) {
    const btn = e.target && e.target.closest ? e.target.closest(BTN_SEL) : null;
    if (btn && !isReduced()) spawnRipple(btn, e.clientX, e.clientY);
    if (e.button === 0 && fxActive() && e.pointerType !== 'touch') {
      burst(e.clientX, e.clientY, 7);
    }
    if (curRing) curRing.classList.add('is-pressed');
    if (btn && isSoundOn()) {
      const id = btn.id || '';
      if (id !== 'season-toggle' && id !== 'scheme-toggle' && id !== 'sound-toggle') play('tap');
    } else if (e.button === 0 && isSoundOn()) {
      try { ensureAudio(true); } catch {}
    }
  }

  function onPointerUp() {
    if (curRing) curRing.classList.remove('is-pressed');
  }

  function onLeave() {
    resetBtn(activeBtn); activeBtn = null;
    resetCard(activeCard); activeCard = null;
    if (curRing) curRing.classList.add('is-hidden');
    if (curDot) curDot.classList.add('is-hidden');
  }

  function boot() {
    syncCursorState();
    initOrnaments();
    document.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('pointerover', onPointerOver, { passive: true });
    document.addEventListener('pointerdown', onPointerDown, { passive: true });
    document.addEventListener('pointerup', onPointerUp, { passive: true });
    document.addEventListener('pointercancel', onLeave, { passive: true });
    document.documentElement.addEventListener('mouseleave', onLeave);
    window.addEventListener('blur', onLeave);

    if (reducedMql && reducedMql.addEventListener) {
      reducedMql.addEventListener('change', () => {
        if (isReduced()) onLeave();
        syncCursorState();
      });
    }
    if (fineMql && fineMql.addEventListener) {
      fineMql.addEventListener('change', syncCursorState);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  window.TachikaFX = { play, burst };
})();
