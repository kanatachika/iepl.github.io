const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const code = readFileSync(join(__dirname, '../src/js/ambient.js'), 'utf8');
const DATA = { anchors: '/anchors.js', backdrop: '/backdrop.js', particles: '/particles.js' };
const count = (p, src) => p.urls().filter(u => u === src).length;
const stats = p => p.urls().filter(u => /vercount/i.test(u)).length;

function page({ dataset = DATA, hidden = false, reduced = false, saveData = false, complete = false, activeViewTransition } = {}) {
  const scripts = [], idle = [];
  const document = Object.assign(new EventTarget(), {
    currentScript: { dataset: { ...dataset } }, hidden, activeViewTransition, readyState: complete ? 'complete' : 'loading',
    createElement: tag => ({ tagName: tag.toUpperCase() }), head: { appendChild: s => scripts.push(s) },
  });
  const motion = Object.assign(new EventTarget(), { matches: reduced });
  const window = Object.assign(new EventTarget(), {
    matchMedia: () => motion, requestIdleCallback: fn => idle.push(fn),
  });
  vm.runInNewContext(code, { window, document, navigator: { connection: { saveData } } });
  const fire = (target, type) => target.dispatchEvent(new Event(type));
  return {
    scripts, urls: () => scripts.map(s => s.src),
    load: () => fire(window, 'load'),
    restore: () => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })),
    idle: () => { for (const fn of idle.splice(0)) fn(); },
    show(value) { document.hidden = value; fire(document, 'visibilitychange'); },
    motion(value) { motion.matches = value; fire(motion, 'change'); },
  };
}

test('waits for window load, idle time, and a visible tab', () => {
  const early = page();
  early.idle();
  assert.deepEqual(early.urls(), [], 'nothing scheduled before window load');
  const p = page({ hidden: true });
  p.load();
  assert.deepEqual(p.urls(), [], 'nothing appended synchronously on load');
  p.idle();
  assert.deepEqual(p.urls(), [], 'hidden tab defers after idle');
  p.show(false);
  assert.deepEqual(p.urls(), [DATA.anchors, DATA.backdrop, DATA.particles]);
  p.load(); p.show(true); p.show(false);
  assert.equal(p.urls().length, 3, 'repeated events do not duplicate requests');
});

test('incoming navigation finishes before decorative scripts start', async () => {
  let finish;
  const finished = new Promise(resolve => { finish = resolve; });
  const p = page({ activeViewTransition: { finished } });
  p.load();
  p.idle();
  assert.deepEqual(p.urls(), []);
  finish();
  await finished;
  p.idle();
  assert.deepEqual(p.urls(), [DATA.anchors, DATA.backdrop, DATA.particles]);
});

test('interrupted navigation and cached restores start optional scripts only once', async () => {
  const p = page({
    dataset: { ...DATA, widget: '/widget.js', vercount: '' },
    activeViewTransition: { finished: Promise.reject(new Error('interrupted')) },
  });
  p.load();
  p.restore();
  await Promise.resolve();
  p.idle();
  p.restore();
  await Promise.resolve();
  p.idle();
  assert.equal(p.scripts.length, 5);
  assert.equal(count(p, '/widget.js'), 1);
  assert.equal(stats(p), 1);
});

test('inserts anchors before backdrop with ordered execution', () => {
  const p = page({ complete: true });
  p.idle();
  const pair = p.scripts.filter(s => s.src !== DATA.particles);
  assert.deepEqual(pair.map(s => s.src), [DATA.anchors, DATA.backdrop]);
  assert.deepEqual(pair.map(s => s.async), [false, false]);
});

test('reduced motion and saveData suppress canvas scripts', () => {
  const reduced = page({ reduced: true, complete: true });
  reduced.idle(); reduced.show(true); reduced.show(false);
  const saving = page({ saveData: true, complete: true });
  saving.idle(); saving.motion(true); saving.motion(false); saving.show(true); saving.show(false);
  for (const p of [reduced, saving]) {
    for (const src of Object.values(DATA)) assert.equal(count(p, src), 0);
  }
});

test('restoring motion starts canvases once and detaches listeners', () => {
  const p = page({ reduced: true, complete: true });
  p.idle();
  p.show(true);
  p.motion(false);
  assert.deepEqual(p.urls(), [], 'restored while hidden still waits for visibility');
  p.show(false);
  const started = p.urls();
  assert.equal(started.length, 3);
  p.motion(true); p.motion(false); p.show(true); p.show(false);
  assert.deepEqual(p.urls(), started, 'later motion and visibility events do not reload');
});

test('news skips Live2D and stats; stats require data-vercount', () => {
  const news = page({ dataset: { anchors: DATA.anchors, backdrop: DATA.backdrop }, complete: true });
  news.idle();
  assert.deepEqual(news.urls(), [DATA.anchors, DATA.backdrop], 'news loads only its canvases');
  const base = { ...DATA, widget: '/live2d/loader.js' };
  const plain = page({ dataset: base, complete: true });
  plain.idle();
  assert.equal(count(plain, base.widget), 1, 'widget loads independently of stats');
  assert.equal(stats(plain), 0, 'no stats without data-vercount');
  const article = page({ dataset: { ...base, vercount: '' }, complete: true });
  article.idle();
  assert.equal(stats(article), 1, 'empty data-vercount attribute enables stats');
});

function effectsPage({ reduced = false } = {}) {
  const fx = readFileSync(join(__dirname, '../src/js/renaissance-fx.js'), 'utf8');
  const classes = new Set();
  const root = Object.assign(new EventTarget(), {
    dataset: {},
    classList: {
      contains: name => classes.has(name),
      toggle: (name, on) => on ? classes.add(name) : classes.delete(name),
    },
  });
  const document = Object.assign(new EventTarget(), {
    documentElement: root, querySelectorAll: () => [], hidden: false,
  });
  let now = 0;
  const timers = new Map();
  const window = Object.assign(new EventTarget(), {
    setTimeout(fn, ms) { timers.set(fn, now + ms); return fn; },
    clearTimeout(id) { timers.delete(id); },
    requestAnimationFrame() { return 1; }, cancelAnimationFrame() {},
  });
  if (reduced) {
    window.matchMedia = query => Object.assign(new EventTarget(), { matches: query.includes('reduced-motion') });
  }
  const changes = [];
  window.addEventListener('tachika:motionchange', () => changes.push(classes.has('ambient-paused')));
  vm.runInNewContext(fx, { window, document, Event, performance: { now: () => now } });
  function advance(ms) {
    now += ms;
    for (const [fn, due] of [...timers]) {
      if (due <= now) { timers.delete(fn); fn(); }
    }
  }
  return { document, window, advance, timers, changes };
}

test('activity extends one idle deadline; scroll and hidden tabs suspend all renderers', () => {
  const { document, window, advance, timers, changes } = effectsPage();
  advance(4000);
  document.dispatchEvent(new Event('pointermove'));
  advance(1000);
  assert.deepEqual(changes, []);
  assert.equal(timers.size, 1);
  advance(4000);
  assert.deepEqual(changes, [true]);
  assert.equal(timers.size, 0);

  document.dispatchEvent(new Event('keydown'));
  window.dispatchEvent(new Event('scroll'));
  document.dispatchEvent(new Event('pointermove'));
  assert.deepEqual(changes, [true, false, true]);
  advance(200);
  assert.equal(changes.at(-1), false);
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(timers.size, 0);
  document.dispatchEvent(new Event('pointermove'));
  assert.equal(changes.at(-1), true);
  document.hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(changes.at(-1), false);
});

test('a ripple keeps the pointer coordinates outside a transformed button and clears on hide', () => {
  const { document } = effectsPage();
  const children = new Set();
  document.body = { appendChild: child => children.add(child) };
  document.createElement = () => Object.assign(new EventTarget(), {
    style: {}, setAttribute() {}, remove() { children.delete(this); },
  });
  document.querySelectorAll = selector => [...children].filter(el => `.${el.className}` === selector);
  document.closest = () => ({
    classList: { add() {}, remove() {}, contains: () => false },
    getBoundingClientRect: () => ({ left: 172, top: 260, width: 192, height: 40 }),
  });
  document.dispatchEvent(Object.assign(new Event('pointerdown'), {
    pointerType: 'mouse', button: 0, clientX: 188.5, clientY: 275,
  }));
  const [ripple] = document.querySelectorAll('.ren-ripple');
  assert.equal(ripple.style.left, '188.5px');
  assert.equal(ripple.style.top, '275px');
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(document.querySelectorAll('.ren-ripple').length, 0);
});

function emblemPage(options) {
  const page = effectsPage(options);
  const overlays = new Set();
  page.document.createElement = () => {
    const el = Object.assign(new EventTarget(), {
      attrs: {}, children: [],
      setAttribute(name, value) { el.attrs[name] = value; },
      appendChild: child => el.children.push(child),
      remove() { overlays.delete(el); },
    });
    return el;
  };
  page.document.body = { appendChild: el => overlays.add(el) };
  return { ...page, overlays, idleTimers: page.timers.size };
}

test('season emblem never stacks and leaves no node or timer behind', () => {
  const { window, advance, timers, overlays, idleTimers } = emblemPage();
  for (const name of ['波塞冬 · 夏', '狄俄尼索斯 · 秋', '宙斯 · 冬']) window.TachikaFX.emblem(name);
  assert.equal(overlays.size, 1);
  const [veil] = overlays;
  assert.equal(veil.className, 'season-emblem');
  assert.equal(veil.attrs['aria-hidden'], 'true');
  assert.equal(veil.children[0].textContent, '宙斯 · 冬');
  assert.equal(timers.size, idleTimers + 1, 'replaced emblems cancel their fallback');
  veil.dispatchEvent(new Event('animationend'));
  assert.equal(overlays.size, 0);
  assert.equal(timers.size, idleTimers);

  window.TachikaFX.emblem('阿尔忒弥斯 · 春');
  advance(999);
  assert.equal(overlays.size, 0, 'gone within a second even without animation events');
});

test('season emblem clears when the tab hides and is skipped for reduced motion', () => {
  const shown = emblemPage();
  shown.window.TachikaFX.emblem('宙斯 · 冬');
  shown.document.hidden = true;
  shown.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(shown.overlays.size, 0);
  assert.equal(shown.timers.size, 0);
  shown.window.TachikaFX.emblem('宙斯 · 冬');
  assert.equal(shown.overlays.size, 0);

  const still = emblemPage({ reduced: true });
  still.window.TachikaFX.emblem('宙斯 · 冬');
  assert.equal(still.overlays.size, 0);
  assert.equal(still.timers.size, still.idleTimers);
});

// Enough of the DOM for season.js and reader-ui.js to bind their season buttons.
function seasonButtonPage(file, buttonId) {
  const element = () => {
    const listeners = {}, children = [];
    return {
      listeners, dataset: {}, style: {}, children,
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      setAttribute() {}, getAttribute: () => null,
      addEventListener(type, fn) { listeners[type] = fn; },
      appendChild(child) { children.push(child); return child; },
      append(...nodes) { children.push(...nodes); },
      replaceChildren(...nodes) { children.splice(0, children.length, ...nodes); },
      insertBefore(child) { children.unshift(child); return child; },
      querySelector: () => null, querySelectorAll: () => [],
    };
  };
  const button = element(), names = [];
  const root = Object.assign(element(), { dataset: { season: 'spring' } });
  const document = Object.assign(element(), {
    documentElement: root, body: element(), readyState: 'complete', currentScript: null,
    createElement: element, createElementNS: element,
    getElementById: id => id === buttonId ? button : null,
  });
  const window = {
    TachikaFX: { emblem: name => names.push(name), play() {} },
    location: { origin: 'https://example.org', pathname: '/', search: '' },
    innerWidth: 1280, scrollY: 0,
    addEventListener() {}, dispatchEvent() {},
    setTimeout: () => 1, clearTimeout() {}, requestAnimationFrame: () => 1,
  };
  vm.runInNewContext(readFileSync(join(__dirname, '..', file), 'utf8'), {
    window, document, URL, URLSearchParams, Image: class {}, CustomEvent: class {},
    localStorage: { getItem: () => null, setItem() {} },
  });
  return { names, click: () => button.listeners.click() };
}

for (const [file, buttonId] of [['src/js/season.js', 'season-toggle'], ['p/daily-news/reader-ui.js', 'news-season-toggle']]) {
  test(`${file}: the season button shows the emblem, deity first`, () => {
    const { names, click } = seasonButtonPage(file, buttonId);
    assert.deepEqual(names, [], 'nothing on page load');
    click(); click(); click(); click();
    assert.deepEqual(names, ['波塞冬 · 夏', '丘比特 · 秋', '宙斯 · 冬', '阿尔忒弥斯 · 春']);
  });
}
