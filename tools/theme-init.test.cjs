const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const code = readFileSync(join(__dirname, '../src/js/theme-init.js'), 'utf8');
const origin = 'https://kanatachika.github.io';

function page({ storage = {}, search = '', dark = false, reduced = false, internal = true, native = true,
                readyState = 'complete', connection, cached = false } = {}) {
  const window = new EventTarget();
  window.navigator = { connection };
  if (native) window.onpagereveal = null;
  const dataset = {}, classes = new Set(), timers = new Set();
  const images = [];
  const classList = set => ({
    add: name => set.add(name),
    remove: (...names) => names.forEach(name => set.delete(name)),
  });
  const wallpaperClasses = new Set();
  const layer = { classList: classList(wallpaperClasses) };
  vm.runInNewContext(code, {
    window, location: { origin, search }, URLSearchParams,
    document: { readyState, documentElement: { dataset, classList: classList(classes) }, referrer: internal ? origin + '/from/' : '',
      querySelector: selector => selector === '.season-bg' ? layer : null },
    getComputedStyle: () => ({ backgroundImage: `url("${origin}/assets/season/winter-mobile.webp")` }),
    Image: class { constructor() { this.complete = cached; images.push(this); } },
    localStorage: { getItem: key => storage[key] }, // null storage simulates blocked access
    matchMedia: query => ({ matches: query.includes('reduced-motion') ? reduced : dark }),
    setTimeout(fn) { timers.add(fn); return fn; }, clearTimeout: fn => timers.delete(fn),
  });
  return {
    dataset, images, wallpaperClasses, modes: () => [...classes],
    fire: (type, viewTransition) => window.dispatchEvent(Object.assign(new Event(type), { viewTransition })),
    settle: () => { for (const fn of timers) fn(); timers.clear(); },
  };
}

test('prefers validated stored choices and tolerates blocked storage', () => {
  const storage = { StackColorScheme: 'LIGHT', TachikaSeason: 'Autumn', TachikaSound: 'on' };
  assert.deepEqual(page({ storage, dark: true }).dataset, { scheme: 'light', season: 'autumn', sound: 'on' });
  const p = page({ storage: null, dark: true, search: '?season=Summer' });
  assert.deepEqual(p.dataset, { scheme: 'dark', season: 'summer', sound: 'off' });
});

test('the first paint selects a small wallpaper for data saving and slow connections', () => {
  for (const connection of [{ saveData: true }, { effectiveType: '2g' }, { effectiveType: 'slow-2g' }]) {
    assert.equal(page({ connection }).dataset.saveData, 'true');
  }
  assert.equal(page({ connection: { effectiveType: '4g' } }).dataset.saveData, undefined);
});

test('both templates put the transition stylesheet before synchronous theme-init', () => {
  for (const name of ['base.html', 'daily-news.html']) {
    const html = readFileSync(join(__dirname, '../src/templates', name), 'utf8');
    const css = html.indexOf('href="{{css_href}}"');
    const script = html.match(/<script\s+src="\{\{js_theme_init\}\}"[^>]*>/);
    assert.ok(script && css >= 0 && css < script.index, name);
    assert.doesNotMatch(script[0], /\b(?:defer|async)\b/);
  }
});

test('only the selected wallpaper holds the previous background; the text enters immediately', async () => {
  const p = page({ readyState: 'interactive' });
  p.fire('pagereveal', { finished: Promise.resolve() });
  assert.deepEqual(p.modes(), ['page-arriving', 'page-loading']);
  assert.equal(p.images[0].src, origin + '/assets/season/winter-mobile.webp');
  p.images[0].onload();
  p.settle();
  assert.equal(p.wallpaperClasses.size, 0);
  assert.deepEqual(p.modes(), ['page-arriving']);
  await Promise.resolve();
  assert.deepEqual(p.modes(), ['page-settling']);
});

test('a stalled wallpaper cannot hold the snapshot indefinitely and can arrive after it ends', async () => {
  const p = page({ readyState: 'loading' });
  p.fire('pagereveal', { finished: Promise.resolve() });
  p.settle();
  assert.deepEqual(p.modes(), ['page-arriving']);
  assert.ok(p.wallpaperClasses.has('is-pending'));
  await Promise.resolve();
  assert.deepEqual(p.modes(), ['page-settling']);
  p.images[0].onload();
  assert.equal(p.wallpaperClasses.size, 0);
});

test('cached images, failed requests and reduced motion do not keep the wallpaper paused', () => {
  for (const opts of [{ cached: true }, { reduced: true }, {}]) {
    const p = page({ ...opts, readyState: 'interactive' });
    p.fire('pagereveal', { finished: Promise.resolve() });
    if (opts.reduced) assert.equal(p.images.length, 0);
    else if (!opts.cached) p.images[0].onerror();
    assert.deepEqual(p.modes(), ['page-arriving']);
    p.settle();
    assert.equal(p.wallpaperClasses.size, 0);
  }
});

test('rapid navigation clears pending backgrounds; cached restores do not fade from blank', async () => {
  const p = page({ readyState: 'loading' });
  p.fire('pagereveal', { finished: Promise.resolve() });
  p.fire('pageswap', {});
  p.settle();
  assert.equal(p.wallpaperClasses.size, 0);
  p.images[0].onload();
  await Promise.resolve();
  assert.deepEqual(p.modes(), ['page-leaving']);
  p.fire('pagereveal', null);
  assert.deepEqual(p.modes(), []);
});

test('restoring a cached document never replays the previous page over it', () => {
  const p = page({ internal: false });
  p.fire('pagereveal', null);
  let skipped = 0;
  for (let i = 0; i < 3; i++) {
    p.fire('pageswap', {});
    assert.deepEqual(p.modes(), ['page-leaving']);
    const ready = Promise.reject(new DOMException('Skipped', 'AbortError'));
    p.fire('pagereveal', { ready, skipTransition() { skipped++; } });
    assert.deepEqual(p.modes(), []);
  }
  assert.equal(skipped, 3);
  assert.equal(p.images.length, 0);
});

test('finished and interrupted transitions both release the snapshot', async () => {
  for (const finished of [Promise.resolve(), Promise.reject(new Error('interrupted'))]) {
    const p = page();
    p.fire('pagereveal', { finished });
    assert.deepEqual(p.modes(), ['page-arriving']);
    await Promise.resolve();
    assert.deepEqual(p.modes(), ['page-settling']);
    p.settle();
    assert.deepEqual(p.modes(), []);
  }
});

test('fallback is transient and only applies to internal navigation with motion enabled', () => {
  const skipped = page();
  skipped.fire('pagereveal', null);
  assert.deepEqual(skipped.modes(), ['page-enter']);
  const p = page({ native: false });
  assert.deepEqual(p.modes(), ['page-enter']);
  p.settle();
  assert.deepEqual(p.modes(), []);
  assert.deepEqual(page({ native: false, internal: false }).modes(), []);
  assert.deepEqual(page({ native: false, reduced: true }).modes(), []);
});
