/*
 * Article and navigation helpers
 * - Code block copy buttons on .article-content div.highlight
 * - Graceful mobile menu fallback (only if season.js did not bind #toggle-menu)
 * - In-page hash scrolling that respects reduced motion
 */
(() => {
  'use strict';

  const reducedMql = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const isReduced = () => !!(reducedMql && reducedMql.matches);

  function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.className = 'sr-only';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch {}
    document.body.removeChild(ta);
    return ok;
  }

  function mountCopyButtons() {
    const blocks = document.querySelectorAll('.article-content div.highlight');
    for (const block of blocks) {
      if (block.querySelector('.copyCodeButton')) continue;
      const code = block.querySelector('code[data-lang]') || block.querySelector('code');
      if (!code) continue;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'copyCodeButton';
      btn.textContent = '复制';
      btn.setAttribute('aria-label', '复制代码');
      let timer = 0;

      const flash = label => {
        btn.textContent = label;
        if (timer) window.clearTimeout(timer);
        timer = window.setTimeout(() => { btn.textContent = '复制'; timer = 0; }, 1200);
      };

      btn.addEventListener('click', () => {
        const text = code.textContent || '';
        if (window.TachikaFX) window.TachikaFX.play('tap');
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          navigator.clipboard.writeText(text).then(
            () => flash('已复制'),
            () => flash(fallbackCopy(text) ? '已复制' : '失败')
          );
        } else {
          flash(fallbackCopy(text) ? '已复制' : '失败');
        }
      });
      block.appendChild(btn);
    }
  }

  function mountHashScroll() {
    document.addEventListener('click', e => {
      const a = e.target && e.target.closest ? e.target.closest('a[href^="#"]') : null;
      if (!a) return;
      const raw = a.getAttribute('href');
      if (!raw || raw.length < 2) return;
      let id;
      try { id = decodeURIComponent(raw.slice(1)); } catch { id = raw.slice(1); }
      const target = document.getElementById(id);
      if (!target) return;
      e.preventDefault();
      window.history.pushState(null, '', raw);
      target.scrollIntoView({ behavior: isReduced() ? 'auto' : 'smooth', block: 'start' });
    });
  }

  function fallbackMobileMenu() {
    const btn = document.getElementById('toggle-menu');
    const menu = document.getElementById('main-menu') || document.querySelector('.left-sidebar .menu');
    if (!btn || !menu || btn.dataset.menuBound) return;
    btn.dataset.menuBound = '1';
    btn.addEventListener('click', () => {
      const open = document.body.classList.toggle('show-menu');
      menu.classList.toggle('show', open);
      btn.classList.toggle('is-active', open);
      btn.setAttribute('aria-expanded', String(open));
    });
  }

  function init() {
    mountCopyButtons();
    mountHashScroll();
    fallbackMobileMenu();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
