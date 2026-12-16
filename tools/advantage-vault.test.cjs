const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync, statSync } = require('node:fs');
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
    if (entry === '.git' || entry === 'live2d') continue;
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
  assert.deepEqual(merged[0].tags, ['完整包']);
  assert.equal(merged[0].mirrors.length, 1);
});

test('navigation includes 优势在我 directly below 留言板 across all pages', () => {
  const files = collectHtmlFiles(repoRoot);
  let menuPages = 0;
  for (const file of files) {
    const content = readFileSync(file, 'utf8');
    const menuStart = content.indexOf('id="main-menu"');
    if (menuStart > -1) {
      menuPages += 1;
      const menuSlice = content.slice(menuStart);
      const guestbookIdx = menuSlice.indexOf('/iepl.github.io/p/guestbook/');
      const advantageIdx = menuSlice.indexOf('/iepl.github.io/p/advantage/');
      assert.ok(guestbookIdx > -1, `missing guestbook nav in ${file}`);
      assert.ok(advantageIdx > guestbookIdx, `missing advantage nav after guestbook in ${file}`);
    }
  }
  assert.ok(menuPages >= 40, `expected >= 40 menu pages, got ${menuPages}`);

  const dailyNewsHtml = readFileSync(join(repoRoot, 'p', 'daily-news', 'index.html'), 'utf8');
  assert.match(dailyNewsHtml, /<a href="\.\.\/guestbook\/">留言板<\/a>\s*<a href="\.\.\/advantage\/">优势在我<\/a>/);
  assert.match(htmlSrc, /id="advantage-app"/);
});
