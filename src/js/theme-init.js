(() => {
  'use strict';
  const r = document.documentElement;
  const ok = v => v === 'spring' || v === 'summer' || v === 'autumn' || v === 'winter';
  const get = k => { try { return (localStorage.getItem(k) || '').toLowerCase(); } catch { return ''; } };
  const sc = get('StackColorScheme');
  let dark = sc === 'dark';
  if (sc !== 'dark' && sc !== 'light') {
    try { dark = matchMedia('(prefers-color-scheme: dark)').matches; } catch {}
  }
  r.dataset.scheme = dark ? 'dark' : 'light';
  let s = get('TachikaSeason');
  if (!ok(s)) {
    try { const q = (new URLSearchParams(location.search).get('season') || '').toLowerCase(); if (ok(q)) s = q; } catch {}
  }
  if (!ok(s)) {
    const m = new Date().getMonth() + 1;
    s = m === 12 || m <= 2 ? 'winter' : m <= 5 ? 'spring' : m <= 8 ? 'summer' : 'autumn';
  }
  r.dataset.season = s;
  r.dataset.sound = get('TachikaSound') === 'on' ? 'on' : 'off';
})();
