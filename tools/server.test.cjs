'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  createAppServer,
  validateGuestbookInput,
  injectOracleScrollIntoHomeHtml,
  normalizeBilibiliArchive,
  mergeWorksItems,
  injectWorksGridIntoHtml,
  isValidWebpForHash,
  getSecurityAndCacheHeaders,
} = require('../server.js');

function makeMockWebp(payload = 'hello-webp') {
  const body = Buffer.from(payload, 'utf8');
  const header = Buffer.alloc(12);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(body.length + 4, 4);
  header.write('WEBP', 8, 'ascii');
  const buf = Buffer.concat([header, body]);
  const hash12 = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 12);
  return { buf, hash12, filename: `${hash12}.webp` };
}

function makeEdition(date, updated, imageFilename, leadTitle = '实时头条新闻 $100 测试') {
  return {
    date,
    updated,
    stories: Array.from({ length: 10 }, (_, i) => ({
      region: i < 4 ? '国内' : '国际',
      title: i === 0 ? leadTitle : `新闻标题 ${i}`,
      summary: '这是一段包含足够上下文信息的详细新闻摘要，确保满足校验规则。',
      source: i === 0 ? '央视网' : '观察者网',
      url: `https://example.org/story/${i}`,
      image_source: `https://example.org/img/${i}`,
      image: `./media/${imageFilename}`,
      image_width: 640,
      image_height: 360,
      published: updated,
      score: 100 - i,
      sources: ['央视网'],
      rank: i + 1,
      likes: 10,
      comments: 2,
    })),
  };
}

function makeFakeFirestore() {
  const collections = new Map();
  const getCol = (name) => {
    if (!collections.has(name)) collections.set(name, new Map());
    return collections.get(name);
  };
  let seq = 0;

  class FakeTimestamp {
    constructor(ms) {
      this._ms = ms;
    }
    toMillis() {
      return this._ms;
    }
    static fromMillis(ms) {
      return new FakeTimestamp(ms);
    }
  }

  const db = {
    collection(name) {
      const store = getCol(name);
      return {
        doc(id) {
          return {
            async get() {
              const val = store.get(id);
              return { exists: val !== undefined, id, data: () => val };
            },
            async set(data) {
              store.set(id, { ...data });
            },
          };
        },
        async add(data) {
          const id = `doc-${++seq}`;
          store.set(id, { ...data });
          return { id };
        },
        where(field, op, value) {
          const filters = [{ field, op, value }];
          let sortDir = null;
          let maxCount = Infinity;
          const query = {
            where(f, o, v) {
              filters.push({ field: f, op: o, value: v });
              return query;
            },
            orderBy(_field, dir = 'asc') {
              sortDir = dir;
              return query;
            },
            limit(n) {
              maxCount = n;
              return query;
            },
            async get() {
              const docs = [];
              for (const [id, data] of store.entries()) {
                let ok = true;
                for (const f of filters) {
                  const left = data[f.field]?.toMillis ? data[f.field].toMillis() : data[f.field];
                  const right = f.value?.toMillis ? f.value.toMillis() : f.value;
                  if (f.op === '>' && !(left > right)) ok = false;
                  if (f.op === '<=' && !(left <= right)) ok = false;
                }
                if (ok) {
                  docs.push({
                    id,
                    ref: { collection: name, id },
                    data: () => data,
                  });
                }
              }
              if (sortDir === 'desc') {
                docs.sort((a, b) => b.data().expiresAt.toMillis() - a.data().expiresAt.toMillis());
              }
              const sliced = docs.slice(0, maxCount);
              return { empty: sliced.length === 0, docs: sliced };
            },
          };
          return query;
        },
      };
    },
    batch() {
      const ops = [];
      return {
        delete(ref) {
          ops.push(ref);
        },
        async commit() {
          for (const ref of ops) {
            getCol(ref.collection).delete(ref.id);
          }
        },
      };
    },
  };
  return { db, Timestamp: FakeTimestamp, collections };
}

async function withServer(options, fn) {
  const server = createAppServer(options);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('validateGuestbookInput normalizes defaults, enforces bounds, and blocks honeypot', () => {
  assert.deepEqual(validateGuestbookInput({ message: '  你好世界\r\n第二行  ' }), {
    nick: '无名来客',
    message: '你好世界\n第二行',
    path: '/p/guestbook/',
  });
  assert.ok(validateGuestbookInput({ message: '' }).error);
  assert.ok(validateGuestbookInput({ nick: 'a'.repeat(41), message: 'hi' }).error);
  assert.ok(validateGuestbookInput({ message: 'a'.repeat(501) }).error);
  assert.ok(validateGuestbookInput({ message: 'hi', website: 'https://spam.example' }).error);
});

test('injectOracleScrollIntoHomeHtml preserves dollar signs and escapes HTML', () => {
  const sampleHome = `
  <section class="oracle-scroll" aria-labelledby="oracle-scroll-title">
    <div class="oracle-scroll__head">
      <span id="oracle-scroll-title" class="oracle-scroll__badge">ORACULUM · 神谕日报</span>
      <time class="oracle-scroll__date" datetime="2026-12-25T10:00:00+08:00">2026-12-25 · 10:00 更新</time>
    </div>
    <div class="oracle-scroll__body">old</div>
    <div class="oracle-scroll__foot"><a href="/p/daily-news/">cta</a></div>
  </section>`;
  const preview = {
    date: '2026-12-26',
    updated: '2026-12-26T20:30:00+08:00',
    items: [
      { region: '国内', source: '甲', title: '价格 $100 $& <script>x</script>' },
      { region: '国际', source: '乙', title: '次条新闻' },
    ],
  };
  const updated = injectOracleScrollIntoHomeHtml(sampleHome, preview, '/');
  assert.match(updated, /2026-12-26 · 20:30 更新/);
  assert.ok(updated.includes('价格 $100 $&amp; &lt;script&gt;x&lt;/script&gt;'));
  assert.ok(updated.includes('<div class="oracle-scroll__foot">'));
});

test('server supports Firestore 24h guestbook, dynamic news, media proxy, redirects, headers, and 404', async () => {
  const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), 'tachika-dist-'));
  const tmpMediaCache = fs.mkdtempSync(path.join(os.tmpdir(), 'tachika-media-'));
  try {
    fs.mkdirSync(path.join(tmpDist, 'p', 'daily-news'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDist, 'index.html'),
      `<!doctype html><section class="oracle-scroll" aria-labelledby="oracle-scroll-title"><div class="oracle-scroll__head"><span id="oracle-scroll-title" class="oracle-scroll__badge">ORACULUM · 神谕日报</span></div><div class="oracle-scroll__body">old</div><div class="oracle-scroll__foot">foot</div></section>`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpDist, 'p', 'daily-news', 'index.html'),
      '<!doctype html><div id="sections" data-text-only></div>',
      'utf8'
    );
    fs.writeFileSync(path.join(tmpDist, '404.html'), '<h1>404 custom</h1>', 'utf8');

    const webp = makeMockWebp('live-news-photo-bytes');
    assert.equal(isValidWebpForHash(webp.buf, webp.hash12), true);
    assert.equal(isValidWebpForHash(webp.buf, '000000000000'), false);

    const liveEdition = makeEdition('2026-12-27', '2026-12-27T10:15:00+08:00', webp.filename);
    const livePreview = {
      date: liveEdition.date,
      updated: liveEdition.updated,
      items: liveEdition.stories.slice(0, 4).map((s) => ({
        region: s.region,
        title: s.title,
        source: s.source,
      })),
    };

    const fakeFs = makeFakeFirestore();
    let nowMs = Date.parse('2026-12-27T02:20:00Z');
    const mockFetch = async (url) => {
      if (url.endsWith('/edition.json')) {
        return { ok: true, status: 200, json: async () => liveEdition };
      }
      if (url.endsWith('/preview.json')) {
        return { ok: true, status: 200, json: async () => livePreview };
      }
      if (url.endsWith(`/media/${webp.filename}`)) {
        return { ok: true, status: 200, arrayBuffer: async () => webp.buf };
      }
      return { ok: false, status: 404 };
    };

    await withServer(
      {
        distDir: tmpDist,
        mediaCacheDir: tmpMediaCache,
        firebaseConfig: { projectId: 'demo', firestoreDatabaseId: 'tachika-site-db' },
        firestore: fakeFs,
        fetchFn: mockFetch,
        nowFn: () => nowMs,
      },
      async (baseUrl) => {
        // 1. Legacy subpath 301 redirect
        const redir = await fetch(`${baseUrl}/iepl.github.io/p/guestbook/`, { redirect: 'manual' });
        assert.equal(redir.status, 301);
        assert.equal(redir.headers.get('location'), '/p/guestbook/');

        // 2. Dynamic homepage oracle-scroll SSR
        const homeRes = await fetch(`${baseUrl}/`);
        assert.equal(homeRes.status, 200);
        const homeHtml = await homeRes.text();
        assert.ok(homeHtml.includes('实时头条新闻 $100 测试'));
        assert.equal(homeRes.headers.get('x-content-type-options'), 'nosniff');

        // 3. Dynamic daily-news edition.json & strict CSP header
        const edRes = await fetch(`${baseUrl}/p/daily-news/edition.json`);
        assert.equal(edRes.status, 200);
        assert.match(edRes.headers.get('content-security-policy'), /connect-src 'self'/);
        const edJson = await edRes.json();
        assert.equal(edJson.date, '2026-12-27');
        assert.equal(edJson.stories[0].title, '实时头条新闻 $100 测试');

        // 4. Dynamic media proxy + SHA-256 verification
        const mediaRes = await fetch(`${baseUrl}/p/daily-news/media/${webp.filename}`);
        assert.equal(mediaRes.status, 200);
        assert.equal(mediaRes.headers.get('content-type'), 'image/webp');
        const mediaBytes = Buffer.from(await mediaRes.arrayBuffer());
        assert.deepEqual(mediaBytes, webp.buf);

        // 5. Daily news page strips data-text-only for dynamic media support
        const readerHtml = await (await fetch(`${baseUrl}/p/daily-news/`)).text();
        assert.equal(readerHtml.includes('data-text-only'), false);

        // 6. Guestbook POST + GET + 24-hour expiry enforcement
        const emptyGb = await (await fetch(`${baseUrl}/api/guestbook`)).json();
        assert.deepEqual(emptyGb.notes, []);

        const postRes = await fetch(`${baseUrl}/api/guestbook`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: 'https://kanatachika.github.io' },
          body: JSON.stringify({ nick: '立川访客', message: '第一张二十四小时纸片' }),
        });
        assert.equal(postRes.status, 201);
        assert.equal(postRes.headers.get('access-control-allow-origin'), 'https://kanatachika.github.io');
        const created = await postRes.json();
        assert.equal(created.note.nick, '立川访客');
        assert.equal(created.note.remainingMs, 24 * 60 * 60 * 1000);

        // Rate-limit rapid follow-up within 5s
        const rapidRes = await fetch(`${baseUrl}/api/guestbook`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: '太快了' }),
        });
        assert.equal(rapidRes.status, 429);

        // Active before 24h
        nowMs += 23 * 60 * 60 * 1000;
        const activeGb = await (await fetch(`${baseUrl}/api/guestbook`)).json();
        assert.equal(activeGb.notes.length, 1);
        assert.equal(activeGb.notes[0].remainingMs, 60 * 60 * 1000);

        // Expired after 24h -> hidden by server
        nowMs += 2 * 60 * 60 * 1000;
        const expiredGb = await (await fetch(`${baseUrl}/api/guestbook`)).json();
        assert.equal(expiredGb.notes.length, 0);

        // 7. Custom 404 page
        const nf = await fetch(`${baseUrl}/no-such-page-xyz/`);
        assert.equal(nf.status, 404);
        assert.match(await nf.text(), /404 custom/);

        // 8. Static cache header contract
        assert.match(getSecurityAndCacheHeaders('/assets/css/site.12345678.css')['Cache-Control'], /immutable/);
      }
    );
  } finally {
    fs.rmSync(tmpDist, { recursive: true, force: true });
    fs.rmSync(tmpMediaCache, { recursive: true, force: true });
  }
});

test('normalizeBilibiliArchive, mergeWorksItems, and injectWorksGridIntoHtml handle live payloads safely', () => {
  const liveItem = normalizeBilibiliArchive({
    bvid: 'BV1NewTest1234',
    title: '新投稿 $100 <script>alert(1)</script>',
    pic: 'http://i2.hdslb.com/bfs/archive/abc123.jpg',
    duration: 101,
    pubdate: 1798358400,
    stat: { view: 12345 },
  });
  assert.equal(liveItem.bvid, 'BV1NewTest1234');
  assert.equal(liveItem.cover, 'https://i2.hdslb.com/bfs/archive/abc123.jpg@480w_270h_1c.webp');
  assert.equal(liveItem.duration, '01:41');
  assert.equal(liveItem.views, '1.2 万播放');
  assert.equal(liveItem.url, 'https://www.bilibili.com/video/BV1NewTest1234');

  // Reject unsafe cover host
  assert.equal(
    normalizeBilibiliArchive({
      bvid: 'BV1BadHost1234',
      title: 'evil',
      pic: 'https://evil.example/x.jpg',
      duration: 10,
      pubdate: 1798358400,
    }),
    null
  );

  const olderBundled = {
    bvid: 'BV1OldVideo999',
    cover: 'https://i0.hdslb.com/bfs/archive/old.jpg@480w_270h_1c.webp',
    duration: '02:30',
    url: 'https://www.bilibili.com/video/BV1OldVideo999',
    title: '旧投稿',
    views: '4372 播放',
    date: '2019-01-13',
  };
  const merged = mergeWorksItems([liveItem], [olderBundled]);
  assert.deepEqual(
    merged.map((x) => x.bvid),
    ['BV1NewTest1234', 'BV1OldVideo999']
  );

  const samplePage = `<section class="article-content works-content"><div class="works-grid"><div class="work-item">old</div></div></section>`;
  const rendered = injectWorksGridIntoHtml(samplePage, merged);
  assert.ok(rendered.includes('新投稿 $100 &lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(rendered.includes('data-bvid="BV1NewTest1234"'));
  assert.ok(rendered.includes('data-bvid="BV1OldVideo999"'));
});

test('server dynamically syncs Bilibili works, renders /作品/ SSR, caches to Firestore, and backs off on 412', async () => {
  const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), 'tachika-works-dist-'));
  try {
    fs.mkdirSync(path.join(tmpDist, '作品'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDist, '作品', 'index.html'),
      '<!doctype html><section class="article-content works-content"><div class="works-grid"><div class="work-item">stale</div></div></section>',
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpDist, '作品', 'works.json'),
      JSON.stringify({
        items: [
          {
            bvid: 'BV1BundledOld1',
            cover: 'https://i0.hdslb.com/bfs/archive/old.jpg@480w_270h_1c.webp',
            duration: '01:00',
            url: 'https://www.bilibili.com/video/BV1BundledOld1',
            title: '历史存档视频',
            views: '10 播放',
            date: '2025-01-01',
          },
        ],
      }),
      'utf8'
    );

    const fakeFs = makeFakeFirestore();
    let nowMs = Date.parse('2026-12-27T05:00:00Z');
    let biliCalls = 0;
    let biliMode = 'ok';
    const mockFetch = async (url) => {
      if (url.includes('/x/series/recArchivesByKeywords')) {
        biliCalls += 1;
        if (biliMode === 'waf412') {
          return { ok: true, status: 200, text: async () => '<!DOCTYPE html><html>412</html>' };
        }
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              code: 0,
              data: {
                archives: [
                  {
                    bvid: 'BV1FreshUpload1',
                    title: '刚发的新视频',
                    pic: 'http://i2.hdslb.com/bfs/archive/fresh.jpg',
                    duration: 125,
                    pubdate: Math.floor(nowMs / 1000) - 60,
                    stat: { view: 88 },
                  },
                ],
              },
            }),
        };
      }
      return { ok: false, status: 404, text: async () => '' };
    };

    await withServer(
      {
        distDir: tmpDist,
        firebaseConfig: { projectId: 'demo', firestoreDatabaseId: 'tachika-site-db' },
        firestore: fakeFs,
        fetchFn: mockFetch,
        nowFn: () => nowMs,
      },
      async (baseUrl) => {
        // 1. SSR /作品/ fetches Bilibili live & merges with bundled archive
        const pageRes = await fetch(`${baseUrl}/${encodeURIComponent('作品')}/`);
        assert.equal(pageRes.status, 200);
        const pageHtml = await pageRes.text();
        assert.ok(pageHtml.includes('刚发的新视频'));
        assert.ok(pageHtml.includes('历史存档视频'));
        assert.equal(biliCalls, 1);

        // 2. /api/works serves cached merged list with CORS header without hitting Bilibili again
        const apiRes = await fetch(`${baseUrl}/api/works`, {
          headers: { Origin: 'https://kanatachika.github.io' },
        });
        assert.equal(apiRes.status, 200);
        assert.equal(apiRes.headers.get('access-control-allow-origin'), 'https://kanatachika.github.io');
        const apiJson = await apiRes.json();
        assert.equal(apiJson.source, 'live');
        assert.equal(apiJson.count, 2);
        assert.equal(apiJson.items[0].bvid, 'BV1FreshUpload1');
        assert.equal(apiJson.items[0].views, '88 播放');
        assert.equal(biliCalls, 1);

        // Firestore cache persisted
        const stored = await fakeFs.db.collection('works_cache').doc('latest').get();
        assert.equal(stored.exists, true);
        assert.equal(stored.data().total, 2);

        // 2b. Within 7-day TTL (e.g. 6 days later), do NOT hit Bilibili again
        nowMs += 6 * 24 * 60 * 60 * 1000;
        const stillCached = await (await fetch(`${baseUrl}/api/works`)).json();
        assert.equal(stillCached.count, 2);
        assert.equal(biliCalls, 1);

        // 3. After 7-day TTL expires and Bilibili returns 412 HTML, keep cached works and back off
        biliMode = 'waf412';
        nowMs += 24 * 60 * 60 * 1000 + 1000;
        const after412 = await (await fetch(`${baseUrl}/api/works`)).json();
        assert.equal(after412.count, 2);
        assert.equal(biliCalls, 2);

        // Within 10-minute backoff, do NOT hit Bilibili again
        nowMs += 2 * 60 * 1000;
        await fetch(`${baseUrl}/api/works`);
        assert.equal(biliCalls, 2);
      }
    );

    // 4. Simulate a Cloud Run cold start 2 days after the last Firestore sync:
    //    must hydrate from Firestore without hitting Bilibili, then refresh syncedAt once 7 days elapse.
    const coldNowStart = Date.parse('2026-12-29T05:00:00Z'); // 2 days after initial sync
    let coldNow = coldNowStart;
    let coldBiliCalls = 0;
    const coldFetch = async (url) => {
      if (url.includes('/x/series/recArchivesByKeywords')) {
        coldBiliCalls += 1;
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              code: 0,
              data: {
                archives: [
                  {
                    bvid: 'BV1FreshUpload1',
                    title: '刚发的新视频',
                    pic: 'http://i2.hdslb.com/bfs/archive/fresh.jpg',
                    duration: 125,
                    pubdate: Math.floor(Date.parse('2026-12-27T05:00:00Z') / 1000) - 60,
                    stat: { view: 88 },
                  },
                ],
              },
            }),
        };
      }
      return { ok: false, status: 404, text: async () => '' };
    };

    await withServer(
      {
        distDir: tmpDist,
        firebaseConfig: { projectId: 'demo', firestoreDatabaseId: 'tachika-site-db' },
        firestore: fakeFs,
        fetchFn: coldFetch,
        nowFn: () => coldNow,
      },
      async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/works`);
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.source, 'firestore');
        assert.equal(body.count, 2);
        assert.equal(body.syncedAt, '2026-12-27T05:00:00.000Z');
        assert.equal(body.nextSyncAt, '2027-01-03T05:00:00.000Z');
        assert.equal(coldBiliCalls, 0);

        // Advance past 7 days from initial sync: even with identical items, refreshes Firestore syncedAt
        coldNow = Date.parse('2027-01-03T05:00:01Z');
        const refreshed = await (await fetch(`${baseUrl}/api/works`)).json();
        assert.equal(refreshed.source, 'live');
        assert.equal(coldBiliCalls, 1);
        assert.equal(refreshed.syncedAt, '2027-01-03T05:00:01.000Z');
        assert.equal(refreshed.nextSyncAt, '2027-01-10T05:00:01.000Z');

        const updatedDoc = await fakeFs.db.collection('works_cache').doc('latest').get();
        assert.equal(updatedDoc.data().syncedAt.toMillis(), Date.parse('2027-01-03T05:00:01Z'));
      }
    );
  } finally {
    fs.rmSync(tmpDist, { recursive: true, force: true });
  }
});
