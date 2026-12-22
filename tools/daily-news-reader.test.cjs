const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');

const dir = join(__dirname, '../p/daily-news');
const script = readFileSync(join(dir, 'edition.js'), 'utf8');
const html = readFileSync(join(dir, 'index.html'), 'utf8');
const key = 'daily-news:last-edition:v2';
const legacyKey = 'daily-news:last-photo-edition:v1';
const cached = {
  date: '2025-01-02', updated: '2025-01-01T18:00:00Z',
  stories: Array.from({length: 10}, (_, i) => ({region: i < 4 ? '国内' : '国际',
    title: `News ${i}`, summary: 'A detailed report with sufficient additional context.',
    source: 'Source', url: 'https://example.org/', image_source: 'https://example.org/image',
    image: `./media/${String(i).padStart(12, 'a')}.webp`,
    image_width: i % 2 === 0 ? 320 : 640, image_height: i % 2 === 0 ? 180 : 360,
    published: '2025-01-01T17:00:00Z', score: 10 - i}))
};

function reader(cache, fetch, seedLegacy = false) {
  const store = new Map();
  if (cache !== null) store.set(key, JSON.stringify(cache));
  if (seedLegacy) store.set(legacyKey, 'legacy-huge-base64');
  function element(tag) {
    return {append(...children) { this.children = children; }, replaceChildren(...children) { this.children = children; },
      setAttribute() {}, addEventListener(event, fn) { this[event] = fn; },
      ...(tag === 'img' && {decode: async () => {}, naturalWidth: 320, naturalHeight: 180})};
  }
  const ui = Object.fromEntries([...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [id, element()]));
  let now = '2025-01-02T17:04:05Z';
  class Clock extends Date { constructor(...args) { super(...(args.length ? args : [now])); } }
  const document = {...element(), hidden: false, querySelector: selector => ui[selector.slice(1)], createElement: element, documentElement: {dataset: {}}};
  let tick, delay;
  vm.runInNewContext(script, {document, setInterval(fn, ms) { tick = fn; delay = ms; },
    localStorage: {
      getItem: k => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
      removeItem: k => store.delete(k)
    },
    matchMedia: () => ({matches: false}),
    fetch, Date: Clock, AbortController, URL, setTimeout, clearTimeout});
  return {ui, store, document, tick: () => tick(), delay, setNow(value) { now = value; }};
}

test('visible page automatically loads a new edition; hidden tabs wait until return', async () => {
  let requests = 0;
  const page = reader(null, async () => ({ok: true, json: async () => ++requests === 1 ? cached : {...cached, updated: '2025-01-02T01:00:00Z'}}), true);
  await new Promise(setImmediate);
  assert.equal(page.store.has(legacyKey), false);
  assert.equal(page.delay, 300000);
  const rows = page.ui.sections.children[1].children;
  assert.equal(rows.length, 10);
  const firstImg = rows[0].children[1].children[2].children[0];
  const thirdImg = rows[2].children[1].children[2].children[0];
  assert.equal(firstImg.loading, 'eager');
  assert.equal(firstImg.width, 320);
  assert.equal(firstImg.height, 180);
  assert.equal(thirdImg.loading, 'lazy');
  assert.equal(thirdImg.decoding, 'async');
  page.document.hidden = true;
  page.setNow('2025-01-02T17:10:05Z');
  await page.tick();
  assert.equal(requests, 1);
  page.document.hidden = false;
  await page.document.visibilitychange();
  assert.equal(requests, 2);
  assert.match(page.ui.date.textContent, /09:00/);
  await page.tick();
  assert.equal(requests, 2);
  page.setNow('2025-01-02T17:15:06Z');
  await page.tick();
  assert.equal(requests, 3);
});

test('page permits only same-origin connections', () => {
  assert.match(html, /connect-src 'self'\s*[;"]/);
});

test('one read per check with cache: no-cache; preserve complete edition and reject unsafe media paths', async () => {
  const calls = [];
  let reply = async () => { throw Error('offline'); };
  const {ui, store, setNow} = reader(cached, (url, options) => {
    calls.push([url, options.method ?? 'GET', options.cache]);
    return reply();
  });
  await new Promise(setImmediate);
  assert.deepEqual(calls, [['./edition.json', 'GET', 'no-cache']]);
  assert.match(ui.feedback.textContent, /检查失败/);
  assert.match(ui.date.textContent, /2025-01-02 02:00/);
  assert.match(ui.checked.textContent, /2025-01-03 01:04/);
  const original = ui.sections.children;
  assert.equal(original[1].children.length, 10);
  assert.deepEqual(JSON.parse(store.get(key)), cached);

  let finish;
  reply = () => new Promise(resolve => { finish = data => resolve({ok: true, json: async () => data}); });
  const pending = ui.refresh.click();
  setNow('2025-01-02T18:09:00Z');
  assert.match(ui.checked.textContent, /01:04/);
  finish(cached);
  await pending;
  assert.match(ui.feedback.textContent, /没有新一期/);
  assert.match(ui.checked.textContent, /02:09/);
  assert.equal(ui.sections.children, original);

  const updated = {...cached, updated: '2025-01-02T00:15:00Z'};
  reply = async () => ({ok: true, json: async () => updated});
  await ui.refresh.click();
  assert.match(ui.feedback.textContent, /已载入新版/);
  assert.match(ui.date.textContent, /2025-01-02 08:15/);
  assert.deepEqual(JSON.parse(store.get(key)), updated);

  for (const badImage of [
    'https://evil.example/a.webp',
    '../media/aaaaaaaaaaaa.webp',
    './media/UPPERCASE123.webp',
    './media/aaaaaaaaaaaa.jpg',
    'data:image/jpeg;base64,/9j/AAAA/9k='
  ]) {
    const poisoned = {...updated, updated: '2025-01-02T02:00:00Z', stories: updated.stories.map((s, i) => i === 0 ? {...s, image: badImage} : s)};
    reply = async () => ({ok: true, json: async () => poisoned});
    await ui.refresh.click();
    assert.match(ui.feedback.textContent, /检查失败/);
    assert.deepEqual(JSON.parse(store.get(key)), updated);
  }

  reply = async () => ({ok: true, json: async () => ({...updated, stories: []})});
  await ui.refresh.click();
  assert.match(ui.feedback.textContent, /检查失败/);
  assert.equal(ui.sections.children[1].children.length, 10);
  assert.deepEqual(JSON.parse(store.get(key)), updated);
  assert.equal(calls.length, 9);
  assert.ok(calls.every(([url, method, cache]) => url === './edition.json' && method === 'GET' && cache === 'no-cache'));
});
