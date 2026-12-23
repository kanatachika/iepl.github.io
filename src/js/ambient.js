// Keep decorative canvases and optional integrations out of the initial page load.
(() => {
  'use strict';
  const options = document.currentScript.dataset;
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let started = false;

  function load(src, ordered = false) {
    const script = document.createElement('script');
    script.async = !ordered;
    script.src = src;
    document.head.appendChild(script);
  }

  function startMotion() {
    if (motion.matches || document.hidden) return;
    motion.removeEventListener('change', startMotion);
    document.removeEventListener('visibilitychange', startMotion);
    // Fetch together, execute anchors before the engine. Both read the current theme on boot.
    load(options.anchors, true);
    load(options.backdrop, true);
    if (options.particles) load(options.particles);
  }

  function start() {
    if (started) return;
    if (document.hidden) {
      document.addEventListener('visibilitychange', start, { once: true });
      return;
    }
    started = true;
    if (!navigator.connection?.saveData) {
      motion.addEventListener('change', startMotion);
      document.addEventListener('visibilitychange', startMotion);
      startMotion();
    }
    if (options.widget) load(options.widget);
    if ('vercount' in options) load('https://cn.vercount.one/js');
  }

  function schedule() {
    if (started) return;
    if (window.requestIdleCallback) window.requestIdleCallback(start, { timeout: 1500 });
    else window.setTimeout(start, 200);
  }
  function afterLoad() {
    // Keep model setup and canvas initialization out of the page entrance.
    const transition = document.activeViewTransition;
    if (transition) transition.finished.then(schedule, schedule);
    else schedule();
  }
  if (document.readyState === 'complete') afterLoad();
  else window.addEventListener('load', afterLoad, { once: true });
  window.addEventListener('pageshow', event => {
    if (event.persisted && !started) afterLoad();
  });
})();
