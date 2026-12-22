const test = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, readFileSync, readdirSync, statSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const repoRoot = join(__dirname, '..');
const advantageDir = join(repoRoot, 'p', 'advantage');
const scriptSrc = readFileSync(join(advantageDir, 'advantage.js'), 'utf8');
const htmlSrc = readFileSync(join(advantageDir, 'index.html'), 'utf8');

function loadCore() {
  const ctx = {
    window: {},
    Intl,
    URL,
    Date,
    Number,
    Array,
    Object,
    String,
    Math,
    RegExp,
    Promise
  };
  vm.runInNewContext(scriptSrc, ctx);
  return ctx.window.TachikaAdvantageCore;
}

function collectHtmlFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === '.git' || entry === 'live2d' || entry === '.cache' || entry === 'node_modules' || entry === 'src' || entry === 'dist') continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) collectHtmlFiles(full, out);
    else if (entry.endsWith('.html')) out.push(full);
  }
  return out;
}

test('URL safety validator accepts only clean HTTPS URLs', () => {
  const core = loadCore();
  assert.equal(core.isSafeHttpsUrl('https://github.com/kanatachika/iepl.github.io/releases/download/v1/pack.zip'), true);
  assert.equal(core.isSafeHttpsUrl('http://example.com/a.zip'), false);
  assert.equal(core.isSafeHttpsUrl('javascript:alert(1)'), false);
  assert.equal(core.isSafeHttpsUrl('https://user:pass@example.com/a.zip'), false);
  assert.equal(core.isSafeHttpsUrl('https://example.com:8443/a.zip'), false);
  assert.equal(core.isSafeHttpsUrl(''), false);
});

test('byte formatter formats B, KB, MB, and ~1GB archives cleanly', () => {
  const core = loadCore();
  assert.equal(core.formatBytes(0), '0 B');
  assert.equal(core.formatBytes(512 * 1024), '512 KB');
  assert.equal(core.formatBytes(842.5 * 1024 * 1024), '842.5 MB');
  assert.equal(core.formatBytes(1024 * 1024 * 1024), '1 GB');
  assert.equal(core.formatBytes(Math.round(1.25 * 1024 * 1024 * 1024)), '1.25 GB');
});

test('parseGitHubReleases filters drafts and non-zip assets and normalizes sha256 digest', () => {
  const core = loadCore();
  const sampleDigest = 'sha256:' + 'a'.repeat(64);
  const releases = [
    {
      draft: true,
      tag_name: 'draft-v1',
      name: 'Draft',
      assets: [{ id: 1, name: 'draft.zip', size: 100, browser_download_url: 'https://example.com/draft.zip' }]
    },
    {
      draft: false,
      prerelease: false,
      tag_name: 'v1.0',
      name: '优势整合包 v1.0',
      body: '第一行说明\n第二行说明',
      html_url: 'https://github.com/kanatachika/iepl.github.io/releases/tag/v1.0',
      published_at: '2026-12-07T08:00:00Z',
      assets: [
        {
          id: 10,
          name: 'readme.txt',
          size: 128,
          state: 'uploaded',
          browser_download_url: 'https://github.com/kanatachika/iepl.github.io/releases/download/v1.0/readme.txt'
        },
        {
          id: 11,
          name: 'advantage-pack.zip',
          size: 912680550,
          download_count: 42,
          state: 'uploaded',
          digest: sampleDigest,
          updated_at: '2026-12-07T09:00:00Z',
          browser_download_url: 'https://github.com/kanatachika/iepl.github.io/releases/download/v1.0/advantage-pack.zip'
        }
      ]
    }
  ];

  const items = core.parseGitHubReleases(releases);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, '优势整合包 v1.0');
  assert.equal(items[0].filename, 'advantage-pack.zip');
  assert.equal(items[0].version, 'v1.0');
  assert.equal(items[0].downloads, 42);
  assert.equal(items[0].sha256, 'a'.repeat(64));
  assert.equal(items[0].sizeText, '870.4 MB');
});

test('mergeArchiveItems deduplicates snapshot + live API and enriches with manual metadata', () => {
  const core = loadCore();
  const url = 'https://github.com/kanatachika/iepl.github.io/releases/download/v1.0/advantage-pack.zip';
  const snapshot = [{
    id: 'gh-11',
    title: 'advantage-pack',
    filename: 'advantage-pack.zip',
    url,
    version: 'v1.0',
    sizeBytes: 912680550,
    sizeText: '870.4 MB',
    updatedAt: '2026-12-07T09:00:00Z',
    downloads: 10,
    sha256: '',
    description: 'snapshot desc',
    tags: [],
    mirrors: [],
    pinned: false,
    source: 'GitHub Releases'
  }];
  const live = [{
    ...snapshot[0],
    downloads: 55
  }];
  const manual = [
    core.normalizeManualItem({
      title: '精编中文包名',
      filename: 'advantage-pack.zip',
      url,
      tags: ['完整包'],
      pinned: true,
      progress: 11,
      progressLabel: '已完成进度',
      mirrors: [{ label: '备用线路', url: 'https://mirror.example.com/advantage-pack.zip' }]
    })
  ];

  const merged = core.mergeArchiveItems(manual, snapshot, live);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].title, '精编中文包名');
  assert.equal(merged[0].downloads, 55);
  assert.equal(merged[0].pinned, true);
  assert.equal(merged[0].progress, 11);
  assert.equal(merged[0].progressLabel, '已完成进度');
  assert.deepEqual(Array.from(merged[0].tags), ['完整包']);
  assert.equal(merged[0].mirrors.length, 1);
});

test('navigation includes 优势在我 directly below 留言板 across all pages', () => {
  const distDir = join(repoRoot, 'dist');
  const scanRoot = existsSync(join(distDir, 'index.html')) ? distDir : repoRoot;
  const files = collectHtmlFiles(scanRoot);
  let menuPages = 0;
  for (const file of files) {
    const content = readFileSync(file, 'utf8');
    const menuStart = content.indexOf('id="main-menu"');
    if (menuStart > -1) {
      menuPages += 1;
      const menuSlice = content.slice(menuStart);
      const guestbookMatch = menuSlice.match(/href=["'](?:\/iepl\.github\.io)?\/p\/guestbook\/["']/);
      const advantageMatch = menuSlice.match(/href=["'](?:\/iepl\.github\.io)?\/p\/advantage\/["']/);
      assert.ok(guestbookMatch, `missing guestbook nav in ${file}`);
      assert.ok(advantageMatch && advantageMatch.index > guestbookMatch.index, `missing advantage nav after guestbook in ${file}`);
    }
  }
  const minPages = scanRoot === distDir ? 5 : 5;
  assert.ok(menuPages >= minPages, `expected >= ${minPages} menu pages in ${scanRoot}, got ${menuPages}`);

  const newsHtmlPath = existsSync(join(distDir, 'p', 'daily-news', 'index.html'))
    ? join(distDir, 'p', 'daily-news', 'index.html')
    : join(repoRoot, 'p', 'daily-news', 'index.html');
  const dailyNewsHtml = readFileSync(newsHtmlPath, 'utf8');
  assert.match(dailyNewsHtml, /<a href="(?:\.\.\/|\/(?:iepl\.github\.io\/)?p\/)guestbook\/">留言板<\/a>\s*<a href="(?:\.\.\/|\/(?:iepl\.github\.io\/)?p\/)advantage\/">优势在我<\/a>/);
  assert.match(htmlSrc, /id="advantage-app"/);
});

test('default load uses only local JSON snapshots; live GitHub API runs only on manual refresh or when both local files fail', async () => {
  function mountVault(fetchImpl) {
    const makeEl = (id = '') => ({
      id,
      dataset: id === 'advantage-app' ? { repo: 'kanatachika/iepl.github.io' } : {},
      hidden: false,
      disabled: false,
      textContent: '',
      children: [],
      style: {},
      classList: { add() {}, remove() {}, toggle() {} },
      setAttribute() {},
      addEventListener(evt, fn) { this[evt] = fn; },
      appendChild(child) { this.children.push(child); return child; },
      replaceChildren(...nodes) { this.children = nodes; },
      querySelector() { return null; },
      querySelectorAll() { return []; }
    });
    const ids = [
      'advantage-app', 'vault-count', 'vault-total-size', 'vault-synced',
      'vault-status', 'vault-toolbar', 'vault-search', 'vault-list',
      'vault-empty', 'vault-empty-title', 'vault-empty-desc', 'vault-error',
      'vault-refresh', 'vault-retry', 'vault-repo-releases-link'
    ];
    const els = Object.fromEntries(ids.map(id => [id, makeEl(id)]));
    const store = new Map();
    const document = {
      readyState: 'complete',
      getElementById: id => els[id] || null,
      createElement: () => makeEl(),
      createElementNS: () => makeEl(),
      createDocumentFragment: () => makeEl(),
      addEventListener() {}
    };
    const ctx = {
      window: {
        localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
        setTimeout,
        clearTimeout
      },
      document,
      fetch: fetchImpl,
      navigator: {},
      AbortController,
      Intl,
      URL,
      Date,
      Number,
      Array,
      Object,
      String,
      Math,
      RegExp,
      Promise
    };
    vm.runInNewContext(scriptSrc, ctx);
    return els;
  }

  const calls1 = [];
  const els1 = mountVault(async url => {
    calls1.push(url);
    if (url === './files.json') return { ok: true, json: async () => ({ repo: 'kanatachika/iepl.github.io', items: [] }) };
    if (url === './releases-cache.json') return { ok: true, json: async () => ({ repo: 'kanatachika/iepl.github.io', syncedAt: '2026-12-21T11:14:24Z', items: [] }) };
    return { ok: true, json: async () => [] };
  });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(calls1.sort(), ['./files.json', './releases-cache.json']);

  els1['vault-refresh'].click();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(calls1.some(u => u.startsWith('https://api.github.com/repos/kanatachika/iepl.github.io/releases')));

  const calls2 = [];
  mountVault(async url => {
    calls2.push(url);
    if (url.startsWith('./')) return { ok: false, status: 500, json: async () => ({}) };
    return { ok: true, json: async () => [] };
  });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(calls2.some(u => u.startsWith('https://api.github.com/repos/kanatachika/iepl.github.io/releases')));
});
