/*
 * Tachika First-Visit Renaissance Wax-Seal Envelope Intro
 * - Shown once per browser (localStorage 'TachikaEnvelopeSeen'); skipped if storage blocked
 * - ?intro=1 or ?envelope=1 replays it
 * - Zero inline styles, zero innerHTML, CSP-safe (strict style-src 'self' / script-src 'self')
 * - Flush SVG geometry: back/front 300x200, flap 300x124 aligned cleanly at y=0
 * - Keyboard accessible (role=dialog, focus trap, Esc/Enter/Space/Click close, reduced-motion skip)
 */
(() => {
  'use strict';

  const KEY = 'TachikaEnvelopeSeen';
  const AUTO_CLOSE_MS = 9000;
  const SEAL_BREAK_MS = 420;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const replay = /[?&](?:intro|envelope)=1(?:&|$)/.test(window.location.search);
  const reducedMql = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const isReduced = () => !!(reducedMql && reducedMql.matches);

  let store = null;
  try {
    store = window.localStorage;
    store.setItem('__tachika_probe', '1');
    store.removeItem('__tachika_probe');
  } catch {
    store = null;
  }

  if (!replay) {
    if (!store) return;
    try {
      if (store.getItem(KEY)) return;
      if (isReduced()) {
        store.setItem(KEY, String(Date.now()));
        return;
      }
    } catch {
      return;
    }
  }

  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v !== null && v !== undefined && v !== false) node.setAttribute(k, String(v));
      }
    }
    for (const ch of children) {
      if (ch !== null && ch !== undefined && ch !== false) node.append(ch);
    }
    return node;
  }

  function svgEl(tag, attrs, ...children) {
    const node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v !== null && v !== undefined && v !== false) node.setAttribute(k, String(v));
      }
    }
    for (const ch of children) {
      if (ch !== null && ch !== undefined && ch !== false) node.append(ch);
    }
    return node;
  }

  function makeGrad(id, stops, x2, y2) {
    return svgEl('linearGradient', { id, x1: '0', y1: '0', x2, y2 },
      ...stops.map(([offset, color]) => svgEl('stop', { offset, 'stop-color': color }))
    );
  }

  function buildUse(cls, id, viewBox) {
    if (!document.getElementById || !document.getElementById(id)) return null;
    return svgEl('svg', { class: cls, viewBox, 'aria-hidden': 'true', focusable: 'false' },
      svgEl('use', { href: `#${id}` })
    );
  }

  function buildFace(real) {
    const label = el('span', { class: 'ren-label' }, '进入 · ', el('span', { lang: 'en' }, 'Enter'));
    const btn = real
      ? el('button', { type: 'button', class: 'letter-enter ren-crown' },
          buildUse('ren-orn-crown', 'orn-crown-crest', '0 0 120 26'),
          buildUse('ren-orn-vine ren-orn-vine--l', 'orn-vine-left', '0 0 88 48'),
          buildUse('ren-orn-vine ren-orn-vine--r', 'orn-vine-right', '0 0 88 48'),
          label
        )
      : el('span', { class: 'letter-enter ren-crown' }, el('span', { class: 'ren-label' }, '进入 · Enter'));

    return el('div', { class: real ? 'letter-face letter-face--real' : 'letter-face' },
      el('span', { class: 'letter-corner letter-corner--tl' }),
      el('span', { class: 'letter-corner letter-corner--tr' }),
      el('span', { class: 'letter-corner letter-corner--bl' }),
      el('span', { class: 'letter-corner letter-corner--br' }),
      el('p', { class: 'letter-kicker' }, 'Tachika'),
      el('h2', { class: 'letter-zh', lang: 'zh-CN', id: real ? 'envelope-intro-title' : null },
        el('span', { class: 'letter-drop' }, '好'), '久不见，欢迎回来。'
      ),
      el('div', { class: 'letter-fleuron' }),
      el('p', { class: 'letter-ja', lang: 'ja', id: real ? 'envelope-intro-ja' : null },
        'お久しぶりです、おかえりなさい。'
      ),
      el('p', { class: 'letter-en', lang: 'en', id: real ? 'envelope-intro-en' : null },
        el('span', { class: 'letter-drop' }, 'L'), 'ong time no see. Welcome back.'
      ),
      btn
    );
  }

  function readEnvelopePalette() {
    const s = (document.documentElement.dataset.season || 'winter').toLowerCase();
    const fallbacks = {
      spring: { back0: '#233b39', back1: '#12201f', front0: '#2e4e4a', front1: '#1b312f', flap0: '#274440', flap1: '#162928', gold: '#c8c6b2', goldHi: '#ecebe0', lining: '#e7ebe3' },
      summer: { back0: '#133752', back1: '#091d2e', front0: '#194666', front1: '#0e2b42', flap0: '#153d59', flap1: '#0b2337', gold: '#cbb484', goldHi: '#ece0c0', lining: '#ede6d8' },
      autumn: { back0: '#4a1828', back1: '#240b14', front0: '#632236', front1: '#3b1320', flap0: '#541c2d', flap1: '#300f1a', gold: '#c9a693', goldHi: '#ebd6c8', lining: '#efe3dc' },
      winter: { back0: '#192642', back1: '#0c1322', front0: '#223354', front1: '#121c31', flap0: '#1d2b49', flap1: '#10182b', gold: '#c5cbd8', goldHi: '#eaeef6', lining: '#e7ebf2' }
    };
    const p = { ...(fallbacks[s] || fallbacks.winter) };
    try {
      const cs = window.getComputedStyle(document.documentElement);
      const read = name => (cs.getPropertyValue(name) || '').trim();
      const g = read('--orn-gold');
      const gh = read('--orn-gold-hi');
      const ln = read('--parchment-lining') || read('--card-bg-solid');
      if (g) p.gold = g;
      if (gh) p.goldHi = gh;
      if (ln && document.documentElement.dataset.scheme !== 'dark') p.lining = ln;
    } catch {}
    return p;
  }

  function buildEnvelope() {
    const p = readEnvelopePalette();
    const back = svgEl('svg', { class: 'env-part env-back', viewBox: '0 0 300 200', 'aria-hidden': 'true', focusable: 'false' },
      svgEl('defs', null, makeGrad('tachika-env-back', [['0', p.back0], ['1', p.back1]], '1', '1')),
      svgEl('rect', { x: '1', y: '1', width: '298', height: '198', rx: '8', fill: 'url(#tachika-env-back)', stroke: p.gold, 'stroke-width': '1.5' })
    );

    const front = svgEl('svg', { class: 'env-part env-front', viewBox: '0 0 300 200', 'aria-hidden': 'true', focusable: 'false' },
      svgEl('defs', null, makeGrad('tachika-env-front', [['0', p.front0], ['1', p.front1]], '0', '1')),
      svgEl('path', {
        d: 'M1 2 L150 112 L299 2 V190 Q299 199 290 199 H10 Q1 199 1 190 Z',
        fill: 'url(#tachika-env-front)', stroke: p.gold, 'stroke-width': '1.5'
      }),
      svgEl('g', { fill: 'none', stroke: p.goldHi, 'stroke-width': '1', 'stroke-linecap': 'round', opacity: '0.86' },
        svgEl('path', { d: 'M10 18 L150 121 L290 18' }),
        svgEl('path', { d: 'M14 187 H286' }),
        svgEl('path', { d: 'M14 183 H286', opacity: '0.56' }),
        svgEl('path', { d: 'M116 174 c12 -12 56 -12 68 0 M128 180 c8 -5 36 -5 44 0' }),
        svgEl('path', { d: 'M14 187 c0 -10 8 -14 14 -10 c4 3 2 8 -2 8 M286 187 c0 -10 -8 -14 -14 -10 c-4 3 -2 8 2 8' })
      ),
      svgEl('circle', { cx: '150', cy: '172', r: '2.6', fill: p.goldHi })
    );

    // Flap anchored flush at y=0 matching front pocket top edge (1,2)-(299,2)
    const flapOut = svgEl('svg', { class: 'flap-outside', viewBox: '0 0 300 124', focusable: 'false' },
      svgEl('defs', null, makeGrad('tachika-env-flap', [['0', p.flap0], ['1', p.flap1]], '0', '1')),
      svgEl('path', {
        d: 'M1 1 H299 L158 117 Q150 123 142 117 Z',
        fill: 'url(#tachika-env-flap)', stroke: p.gold, 'stroke-width': '1.5'
      }),
      svgEl('g', { fill: 'none', stroke: p.goldHi, 'stroke-width': '1', 'stroke-linecap': 'round', opacity: '0.86' },
        svgEl('path', { d: 'M20 8 H280 L156 104 Q150 109 144 104 Z' }),
        svgEl('path', { d: 'M150 18 c-16 0 -28 9 -44 9 c-9 0 -14 -6 -8 -10 c4 -2 8 1 6 4 M150 18 c16 0 28 9 44 9 c9 0 14 -6 8 -10 c-4 -2 -8 1 -6 4' }),
        svgEl('path', { d: 'M150 26 c-6 8 -6 18 0 26 c6 -8 6 -18 0 -26 Z' })
      )
    );

    const flapIn = svgEl('svg', { class: 'flap-inside', viewBox: '0 0 300 124', focusable: 'false' },
      svgEl('defs', null,
        svgEl('pattern', { id: 'tachika-env-damask', width: '20', height: '20', patternUnits: 'userSpaceOnUse' },
          svgEl('path', { d: 'M10 3 c3 3 3 11 0 14 c-3 -3 -3 -11 0 -14 Z', fill: p.gold, opacity: '0.28' })
        )
      ),
      svgEl('path', {
        d: 'M1 1 H299 L158 117 Q150 123 142 117 Z',
        fill: p.lining, stroke: p.gold, 'stroke-width': '1.5'
      }),
      svgEl('path', {
        d: 'M1 1 H299 L158 117 Q150 123 142 117 Z',
        fill: 'url(#tachika-env-damask)'
      })
    );

    const seal = el('div', { class: 'env-seal', 'aria-hidden': 'true' },
      el('span', { class: 'seal-half seal-left' }, 'T'),
      el('span', { class: 'seal-half seal-right' }, 'T')
    );

    return el('div', { class: 'env' }, back, front, el('div', { class: 'env-part env-flap', 'aria-hidden': 'true' }, flapOut, flapIn), seal);
  }

  let root = null;
  let prevFocus = null;
  let timers = [];
  let closed = false;

  function onKey(e) {
    if (!root) return;
    const k = e.key;
    if (k === 'Escape' || k === 'Esc' || k === 'Enter' || k === ' ' || k === 'Spacebar') {
      e.preventDefault();
      close();
    } else if (k === 'Tab') {
      e.preventDefault();
      const btn = root.querySelector('button.letter-enter');
      if (btn) btn.focus();
    }
  }

  function remove() {
    for (const t of timers) window.clearTimeout(t);
    timers = [];
    document.removeEventListener('keydown', onKey, true);
    document.documentElement.classList.remove('envelope-open');
    if (root && root.parentNode) root.parentNode.removeChild(root);
    root = null;
    if (prevFocus && prevFocus !== document.body && document.contains(prevFocus) && prevFocus.focus) {
      try { prevFocus.focus({ preventScroll: true }); } catch {}
    }
  }

  function close() {
    if (closed || !root) return;
    closed = true;
    const fx = window.TachikaFX;
    if (fx) {
      fx.play('enter');
      const btn = root.querySelector('button.letter-enter');
      if (btn && !isReduced()) {
        const r = btn.getBoundingClientRect();
        if (r.width > 0) {
          const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
          fx.burst(cx, cy, 8);
          if (fx.petals) fx.petals(cx, cy, 6, 48);
        }
      }
    }
    if (isReduced()) {
      remove();
      return;
    }
    root.classList.add('is-closing');
    timers.push(window.setTimeout(remove, 480));
  }

  function open() {
    const fold = el('div', { class: 'letter-fold', 'aria-hidden': 'true' },
      el('div', { class: 'letter-half letter-half--left' }, buildFace(false)),
      el('div', { class: 'letter-half letter-half--right' },
        el('div', { class: 'letter-clip' }, buildFace(false)),
        el('div', { class: 'letter-back' })
      ),
      el('div', { class: 'letter-crease' })
    );

    const env = buildEnvelope();
    root = el('div', {
      class: 'envelope-intro',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'envelope-intro-title',
      'aria-describedby': 'envelope-intro-ja envelope-intro-en'
    },
      el('div', { class: 'envelope-intro__veil' }),
      el('div', { class: 'envelope-intro__stage' }, env, el('div', { class: 'env-letter' }, fold, buildFace(true)))
    );

    root.addEventListener('click', close);
    prevFocus = document.activeElement;
    document.body.appendChild(root);
    document.documentElement.classList.add('envelope-open');
    document.addEventListener('keydown', onKey, true);

    const button = root.querySelector('button.letter-enter');
    if (button) {
      try { button.focus({ preventScroll: true }); } catch { button.focus(); }
    }

    if (!isReduced()) {
      timers.push(window.setTimeout(() => {
        const seal = env.querySelector('.env-seal');
        const fx = window.TachikaFX;
        if (!seal || closed || !fx) return;
        const r = seal.getBoundingClientRect();
        if (r.width > 0) {
          const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
          fx.burst(cx, cy, 12);
          if (fx.petals) fx.petals(cx, cy, 6, 36);
        }
        fx.play('seal');
      }, SEAL_BREAK_MS));
    }

    timers.push(window.setTimeout(close, AUTO_CLOSE_MS));
    timers.push(window.setTimeout(remove, AUTO_CLOSE_MS + 4000));
  }

  function start() {
    try {
      if (store) {
        try { store.setItem(KEY, String(Date.now())); } catch {}
      }
      open();
    } catch {
      try { remove(); } catch {}
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
