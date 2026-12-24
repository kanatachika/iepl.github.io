(() => {
  'use strict';
  const r = document.documentElement;
  const internal = document.referrer.startsWith(location.origin + '/');
  // Give each snapshot its own position, even across different columns or scroll offsets.
  let enterTimer, wallpaperTimer, settleTimer, incoming;
  let revealed = false;
  function waitForWallpaper(transition) {
    const layer = document.querySelector('.season-bg');
    const url = layer && getComputedStyle(layer).backgroundImage.match(/^url\("(.+)"\)$/);
    if (!url) return;
    // Follow the image already selected by CSS. A slow embed must not hold the page.
    const image = new Image();
    image.onload = image.onerror = () => {
      layer.classList.remove('is-pending');
      if (incoming !== transition) return;
      clearTimeout(wallpaperTimer);
      r.classList.remove('page-loading');
    };
    image.src = url[1];
    if (image.complete) return;
    r.classList.add('page-loading');
    wallpaperTimer = setTimeout(() => {
      // Release the snapshot even on a stalled request. Fade in a late image separately.
      layer.classList.add('is-pending');
      r.classList.remove('page-loading');
    }, 800);
  }
  function reset() {
    incoming = null;
    clearTimeout(enterTimer);
    clearTimeout(wallpaperTimer);
    clearTimeout(settleTimer);
    r.classList.remove('page-enter', 'page-arriving', 'page-leaving', 'page-loading', 'page-settling');
  }
  // Glass panels stay solid during a transition; this window lets their fill ease back.
  function settle() {
    reset();
    r.classList.add('page-settling');
    settleTimer = setTimeout(() => r.classList.remove('page-settling'), 450);
  }
  function fallback() {
    if (!internal || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    r.classList.add('page-enter');
    enterTimer = setTimeout(settle, 450);
  }
  if ('onpagereveal' in window) {
    window.addEventListener('pageswap', ({ viewTransition }) => {
      reset(); // A second click may interrupt the incoming transition.
      if (viewTransition) r.classList.add('page-leaving');
    });
    window.addEventListener('pagereveal', ({ viewTransition }) => {
      reset();
      // A cached document can be visible before pagereveal. Replaying the old
      // snapshot here would briefly show the page the user just left.
      if (revealed) {
        if (viewTransition) {
          // Skipping before the first frame rejects ready with AbortError.
          viewTransition.ready.catch(() => {});
          viewTransition.skipTransition();
        }
        return;
      }
      revealed = true;
      if (!viewTransition) return fallback();
      incoming = viewTransition;
      r.classList.add('page-arriving');
      if (document.readyState !== 'complete' && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        waitForWallpaper(viewTransition);
      }
      const done = () => {
        if (incoming === viewTransition) settle();
      };
      viewTransition.finished.then(done, done);
    });
  } else fallback();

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
  const network = window.navigator?.connection || window.navigator?.mozConnection || window.navigator?.webkitConnection;
  if (network?.saveData || network?.effectiveType === '2g' || network?.effectiveType === 'slow-2g') {
    r.dataset.saveData = 'true';
  }
  r.dataset.sound = get('TachikaSound') === 'on' ? 'on' : 'off';
})();
