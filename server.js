'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { URL } = require('node:url');

const ROOT = __dirname;
const DEFAULT_DIST_DIR = path.join(ROOT, 'dist');
const DEFAULT_CONFIG_PATH = path.join(ROOT, 'firebase-applet-config.json');
const DEFAULT_NEWS_UPSTREAM =
  process.env.NEWS_UPSTREAM_BASE ||
  'https://raw.githubusercontent.com/kanatachika/iepl.github.io/news-data';
const DEFAULT_MEDIA_CACHE_DIR = path.join(os.tmpdir(), 'tachika-news-media');

const GUESTBOOK_COLLECTION = 'guestbook_notes';
const NEWS_CACHE_COLLECTION = 'news_cache';
const NEWS_CACHE_DOC_ID = 'latest';
const GUESTBOOK_TTL_MS = 24 * 60 * 60 * 1000;
const GUESTBOOK_LIMIT = 50;
const GUESTBOOK_MAX_BODY_BYTES = 16 * 1024;
const GUESTBOOK_MAX_NICK = 40;
const GUESTBOOK_MAX_MESSAGE = 500;
const GUESTBOOK_DEFAULT_NICK = '无名来客';
const GUESTBOOK_CLEANUP_INTERVAL_MS = 15 * 60 * 1000;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX_POSTS = 5;
const RATE_LIMIT_MIN_INTERVAL_MS = 5 * 1000;

const NEWS_CACHE_TTL_MS = 5 * 60 * 1000;
const NEWS_FETCH_TIMEOUT_MS = 6000;
const HOME_NEWS_COLD_TIMEOUT_MS = 1800;
const MAX_MEDIA_BYTES = 120 * 1024;
const MAX_MEDIA_CACHE_FILES = 100;
const MEDIA_PATH_RE = /^\.\/media\/([a-f0-9]{12})\.webp$/;
const MEDIA_FILENAME_RE = /^([a-f0-9]{12})\.webp$/;

const DEFAULT_BILIBILI_UID = process.env.BILIBILI_UID || '227479506';
const DEFAULT_BILIBILI_API_BASE =
  process.env.BILIBILI_API_BASE || 'https://api.bilibili.com';
const WORKS_CACHE_COLLECTION = 'works_cache';
const WORKS_CACHE_DOC_ID = 'latest';
const WORKS_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const WORKS_ERROR_BACKOFF_MS = 10 * 60 * 1000;
const WORKS_FORCE_COOLDOWN_MS = 60 * 1000;
const WORKS_FETCH_TIMEOUT_MS = 6000;
const WORKS_PAGE_COLD_TIMEOUT_MS = 2000;
const WORKS_MAX_ITEMS = 200;
const BVID_RE = /^BV[0-9A-Za-z]{6,20}$/;
const BILIBILI_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const ALLOWED_CORS_ORIGINS = new Set([
  'https://kanatachika.cloud.run',
  'https://kanatachika.github.io',
  'http://localhost:8080',
  'http://127.0.0.1:8080',
]);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.moc3': 'application/octet-stream',
  '.wasm': 'application/wasm',
};

const NEWS_CSP =
  "default-src 'none'; base-uri 'none'; form-action 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'";

const BEIJING_DAY_FMT = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const BEIJING_STAMP_FMT = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function loadFirebaseConfig(configPath = DEFAULT_CONFIG_PATH) {
  try {
    const raw = fs.readFileSync(configPath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function createFirestoreClient(firebaseConfig) {
  if (!firebaseConfig || !firebaseConfig.projectId || !firebaseConfig.firestoreDatabaseId) {
    return null;
  }
  const { initializeApp, getApps } = require('firebase-admin/app');
  const { getFirestore, Timestamp } = require('firebase-admin/firestore');
  const app = getApps().length
    ? getApps()[0]
    : initializeApp({ projectId: firebaseConfig.projectId });
  const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
  return { db, Timestamp };
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');
}

function isSafeHttpsUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port;
  } catch {
    return false;
  }
}

function isSameBeijingDay(timestamp, date) {
  if (typeof timestamp !== 'string' || !/(?:Z|[+-]\d\d:\d\d)$/.test(timestamp)) {
    return false;
  }
  const ms = Date.parse(timestamp);
  if (!Number.isFinite(ms)) return false;
  return BEIJING_DAY_FMT.format(new Date(ms)) === date;
}

function compactWords(text) {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

function hasSubstantiveSummary(title, summary) {
  if (typeof title !== 'string' || typeof summary !== 'string') return false;
  const t = compactWords(title);
  const s = compactWords(summary);
  return t.length > 0 && !t.includes(s) && [...s.replaceAll(t, '')].length >= 16;
}

function isValidMediaDim(value) {
  return value === undefined || (Number.isSafeInteger(value) && value > 0 && value <= 640);
}

function validateEdition(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.stories)) return false;
  if (data.date === null && data.updated === null) return data.stories.length === 0;
  if (typeof data.date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(data.date)) return false;
  if (!isSameBeijingDay(data.updated, data.date)) return false;
  if (data.stories.length !== 10) return false;
  const counts = { 国内: 0, 国际: 0 };
  const limits = { 国内: 4, 国际: 6 };
  for (let i = 0; i < data.stories.length; i += 1) {
    const s = data.stories[i];
    if (!s || typeof s !== 'object') return false;
    if (!Object.prototype.hasOwnProperty.call(limits, s.region)) return false;
    counts[s.region] += 1;
    if (counts[s.region] > limits[s.region]) return false;
    if (typeof s.source !== 'string' || !s.source.trim()) return false;
    if (!hasSubstantiveSummary(s.title, s.summary)) return false;
    if (!isSafeHttpsUrl(s.url) || !isSafeHttpsUrl(s.image_source)) return false;
    if (typeof s.image !== 'string' || !MEDIA_PATH_RE.test(s.image)) return false;
    if (!isValidMediaDim(s.image_width) || !isValidMediaDim(s.image_height)) return false;
    if (!Number.isFinite(s.score)) return false;
    if (i > 0 && data.stories[i - 1].score < s.score) return false;
    if (!isSameBeijingDay(s.published, data.date)) return false;
  }
  return counts['国内'] === 4 && counts['国际'] === 6;
}

function validatePreview(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.items) || data.items.length === 0) {
    return false;
  }
  if (typeof data.date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(data.date)) return false;
  if (!isSameBeijingDay(data.updated, data.date)) return false;
  return data.items.every(
    (item) =>
      item &&
      typeof item === 'object' &&
      typeof item.region === 'string' &&
      item.region.trim().length > 0 &&
      typeof item.source === 'string' &&
      item.source.trim().length > 0 &&
      typeof item.title === 'string' &&
      item.title.trim().length > 0
  );
}

function buildPreviewFromEdition(edition) {
  if (!edition || !Array.isArray(edition.stories) || edition.stories.length === 0) {
    return null;
  }
  return {
    date: edition.date,
    updated: edition.updated,
    items: edition.stories.slice(0, 4).map((s) => ({
      region: s.region,
      title: s.title,
      source: s.source,
    })),
  };
}

function formatBeijingPreviewTime(isoTimestamp) {
  const ms = Date.parse(isoTimestamp);
  if (!Number.isFinite(ms)) return null;
  const parts = {};
  for (const p of BEIJING_STAMP_FMT.formatToParts(new Date(ms))) {
    parts[p.type] = p.value;
  }
  const isoLocal = `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:00+08:00`;
  const display = `${parts.year}-${parts.month}-${parts.day} · ${parts.hour}:${parts.minute} 更新`;
  return { isoLocal, display };
}

function renderOracleInnerHtml(preview, base = '/') {
  if (!validatePreview(preview)) return null;
  const formatted = formatBeijingPreviewTime(preview.updated);
  if (!formatted) return null;
  const newsHref = `${base}p/daily-news/`;
  const renderItem = (item, isLead) => {
    const region = escapeHtml(item.region.trim());
    const source = escapeHtml(item.source.trim());
    const title = escapeHtml(item.title.trim());
    const tagHtml = `<span class="oracle-scroll__tag">${region}</span>`;
    const sourceHtml = `<span class="oracle-scroll__source">${source}</span>`;
    if (isLead) {
      return `<a class="oracle-scroll__lead" href="${newsHref}"><div class="oracle-scroll__lead-meta">${tagHtml}${sourceHtml}</div><strong class="oracle-scroll__lead-title">${title}</strong></a>`;
    }
    return `<li><a href="${newsHref}">${tagHtml}<span class="oracle-scroll__headline">${title}</span>${sourceHtml}</a></li>`;
  };
  const [first, ...rest] = preview.items.slice(0, 4);
  const bodyHtml = `<div class="oracle-scroll__body">${renderItem(first, true)}<ul class="oracle-scroll__list">${rest
    .map((row) => renderItem(row, false))
    .join('')}</ul></div>`;
  const dateLineHtml = `<time class="oracle-scroll__date" datetime="${formatted.isoLocal}">${formatted.display}</time>`;
  return { dateLineHtml, bodyHtml };
}

function injectOracleScrollIntoHomeHtml(htmlText, preview, base = '/') {
  const rendered = renderOracleInnerHtml(preview, base);
  if (!rendered) return htmlText;
  const sectionRe =
    /(<section class="oracle-scroll" aria-labelledby="oracle-scroll-title">\s*<div class="oracle-scroll__head">\s*<span id="oracle-scroll-title" class="oracle-scroll__badge">[^<]*<\/span>)[\s\S]*?(<div class="oracle-scroll__foot">)/;
  if (!sectionRe.test(htmlText)) return htmlText;
  return htmlText.replace(
    sectionRe,
    (_, headOpen, footOpen) =>
      `${headOpen}\n      ${rendered.dateLineHtml}\n    </div>\n    ${rendered.bodyHtml}\n    ${footOpen}`
  );
}

function stripControlChars(value, allowNewlines) {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (allowNewlines && code === 10) {
      out += '\n';
    } else if (code >= 32 && code !== 127) {
      out += value[i];
    }
  }
  return out;
}

function validateGuestbookInput(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { error: '请求格式无效，请以 JSON 提交留言。' };
  }
  if (typeof payload.website === 'string' && payload.website.trim().length > 0) {
    return { error: '留言提交被拦截，请刷新页面后重试。', status: 400 };
  }
  const rawNick = payload.nick === undefined || payload.nick === null ? '' : payload.nick;
  if (typeof rawNick !== 'string') {
    return { error: '昵称格式无效。' };
  }
  const cleanNick = stripControlChars(rawNick, false).replace(/\s+/g, ' ').trim();
  if (cleanNick.length > GUESTBOOK_MAX_NICK) {
    return { error: `昵称不能超过 ${GUESTBOOK_MAX_NICK} 个字符。` };
  }
  if (typeof payload.message !== 'string') {
    return { error: '请填写留言内容。' };
  }
  const normalizedMsg = payload.message.replace(/\r\n?/g, '\n');
  const cleanMessage = stripControlChars(normalizedMsg, true).trim();
  if (cleanMessage.length === 0) {
    return { error: '留言内容不能为空。' };
  }
  if (cleanMessage.length > GUESTBOOK_MAX_MESSAGE) {
    return { error: `留言内容不能超过 ${GUESTBOOK_MAX_MESSAGE} 个字符。` };
  }
  return {
    nick: cleanNick || GUESTBOOK_DEFAULT_NICK,
    message: cleanMessage,
    path: '/p/guestbook/',
  };
}

function isValidWebpForHash(buf, expectedHash12) {
  if (!Buffer.isBuffer(buf) || buf.length <= 12 || buf.length > MAX_MEDIA_BYTES) {
    return false;
  }
  if (buf.subarray(0, 4).toString('ascii') !== 'RIFF') return false;
  if (buf.subarray(8, 12).toString('ascii') !== 'WEBP') return false;
  const digest = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 12);
  return digest === expectedHash12;
}

function getClientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function createRateLimiter({
  windowMs = RATE_LIMIT_WINDOW_MS,
  maxPosts = RATE_LIMIT_MAX_POSTS,
  minIntervalMs = RATE_LIMIT_MIN_INTERVAL_MS,
} = {}) {
  const buckets = new Map();
  return function check(ip, nowMs = Date.now()) {
    if (buckets.size > 2000) {
      for (const [key, stamps] of buckets.entries()) {
        const fresh = stamps.filter((t) => nowMs - t < windowMs);
        if (fresh.length) buckets.set(key, fresh);
        else buckets.delete(key);
      }
    }
    const existing = (buckets.get(ip) || []).filter((t) => nowMs - t < windowMs);
    if (existing.length > 0 && nowMs - existing[existing.length - 1] < minIntervalMs) {
      return { allowed: false, retryAfterSec: Math.ceil((minIntervalMs - (nowMs - existing[existing.length - 1])) / 1000) };
    }
    if (existing.length >= maxPosts) {
      const oldest = existing[0];
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((windowMs - (nowMs - oldest)) / 1000)) };
    }
    existing.push(nowMs);
    buckets.set(ip, existing);
    return { allowed: true, retryAfterSec: 0 };
  };
}

function readJsonBody(req, maxBytes = GUESTBOOK_MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        const err = new Error('PAYLOAD_TOO_LARGE');
        err.statusCode = 413;
        req.destroy(err);
        reject(err);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(JSON.parse(text));
      } catch {
        const err = new Error('INVALID_JSON');
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function getSecurityAndCacheHeaders(pathname) {
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  };
  if (pathname.startsWith('/assets/') || pathname.startsWith('/fonts/') || pathname.startsWith('/live2d/Resources/')) {
    headers['Cache-Control'] = 'public, max-age=31536000, immutable';
  } else if (pathname.startsWith('/p/daily-news/')) {
    headers['Content-Security-Policy'] = NEWS_CSP;
    headers['Referrer-Policy'] = 'no-referrer';
    if (pathname.startsWith('/p/daily-news/media/')) {
      headers['Cache-Control'] = 'public, max-age=86400, immutable';
    } else if (pathname === '/p/daily-news/edition.json' || pathname === '/p/daily-news/preview.json') {
      headers['Cache-Control'] = 'public, max-age=60, must-revalidate';
    } else if (pathname === '/p/daily-news/' || pathname.endsWith('.html')) {
      headers['Cache-Control'] = 'public, max-age=60, must-revalidate';
    }
  } else if (
    pathname === '/p/advantage/releases-cache.json' ||
    pathname === '/p/advantage/files.json' ||
    pathname === '/' ||
    pathname.endsWith('/') ||
    pathname.endsWith('.html')
  ) {
    headers['Cache-Control'] = 'public, max-age=60, must-revalidate';
  } else if (pathname.startsWith('/api/')) {
    headers['Cache-Control'] = 'no-store';
  }
  return headers;
}

function applyCorsHeaders(req, headers) {
  const origin = req.headers.origin;
  if (typeof origin === 'string' && ALLOWED_CORS_ORIGINS.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type';
    headers['Access-Control-Max-Age'] = '600';
  }
}

function timestampToMs(ts) {
  if (!ts) return 0;
  if (typeof ts.toMillis === 'function') return ts.toMillis();
  if (ts instanceof Date) return ts.getTime();
  const parsed = Date.parse(ts);
  return Number.isFinite(parsed) ? parsed : 0;
}

function createTimestampFromMs(TimestampCtor, ms) {
  if (TimestampCtor && typeof TimestampCtor.fromMillis === 'function') {
    return TimestampCtor.fromMillis(ms);
  }
  return new Date(ms);
}

function createNewsService({
  distDir = DEFAULT_DIST_DIR,
  upstreamBase = DEFAULT_NEWS_UPSTREAM,
  mediaCacheDir = DEFAULT_MEDIA_CACHE_DIR,
  firestore = null,
  fetchFn = global.fetch,
  cacheTtlMs = NEWS_CACHE_TTL_MS,
  nowFn = () => Date.now(),
} = {}) {
  let state = {
    edition: null,
    preview: null,
    source: 'none',
    checkedAt: 0,
    firestoreLoaded: false,
  };
  let inflight = null;

  function loadBundledSnapshot() {
    const dnDir = path.join(distDir, 'p', 'daily-news');
    let edition = null;
    let preview = null;
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(dnDir, 'edition.json'), 'utf8'));
      if (validateEdition(parsed)) edition = parsed;
    } catch {}
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(dnDir, 'preview.json'), 'utf8'));
      if (validatePreview(parsed)) preview = parsed;
    } catch {}
    if (!preview && edition) {
      preview = buildPreviewFromEdition(edition);
    }
    return { edition, preview };
  }

  function isNewerEdition(candidate, current) {
    if (!candidate) return false;
    if (!current || !current.updated) return true;
    const candMs = Date.parse(candidate.updated);
    const curMs = Date.parse(current.updated);
    return Number.isFinite(candMs) && (!Number.isFinite(curMs) || candMs > curMs);
  }

  async function loadFromFirestoreOnce() {
    if (state.firestoreLoaded || !firestore || !firestore.db) return;
    state.firestoreLoaded = true;
    try {
      const snap = await firestore.db
        .collection(NEWS_CACHE_COLLECTION)
        .doc(NEWS_CACHE_DOC_ID)
        .get();
      if (!snap.exists) return;
      const data = snap.data() || {};
      const parsedEdition = typeof data.editionJson === 'string' ? JSON.parse(data.editionJson) : null;
      const parsedPreview = typeof data.previewJson === 'string' ? JSON.parse(data.previewJson) : null;
      if (validateEdition(parsedEdition) && isNewerEdition(parsedEdition, state.edition)) {
        state.edition = parsedEdition;
        state.preview = validatePreview(parsedPreview)
          ? parsedPreview
          : buildPreviewFromEdition(parsedEdition);
        state.source = 'firestore';
      }
    } catch (err) {
      console.error('Failed to read news cache from Firestore:', err.message);
    }
  }

  async function persistToFirestore(edition, preview) {
    if (!firestore || !firestore.db || !edition || !preview) return;
    try {
      await firestore.db
        .collection(NEWS_CACHE_COLLECTION)
        .doc(NEWS_CACHE_DOC_ID)
        .set({
          date: edition.date,
          updated: edition.updated,
          editionJson: JSON.stringify(edition),
          previewJson: JSON.stringify(preview),
          syncedAt: createTimestampFromMs(firestore.Timestamp, nowFn()),
        });
    } catch (err) {
      console.error('Failed to persist news cache to Firestore:', err.message);
    }
  }

  async function fetchJsonWithTimeout(url, timeoutMs = NEWS_FETCH_TIMEOUT_MS) {
    if (typeof fetchFn !== 'function') throw new Error('fetch unavailable');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchFn(url, {
        headers: { 'User-Agent': 'tachika-cloud-run/1.0' },
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async function refreshFromUpstream() {
    const base = upstreamBase.replace(/\/+$/, '');
    const [editionRes, previewRes] = await Promise.allSettled([
      fetchJsonWithTimeout(`${base}/edition.json`),
      fetchJsonWithTimeout(`${base}/preview.json`),
    ]);

    if (editionRes.status !== 'fulfilled' || !validateEdition(editionRes.value)) {
      throw new Error('Upstream edition unavailable or invalid');
    }
    const nextEdition = editionRes.value;
    let nextPreview = null;
    if (
      previewRes.status === 'fulfilled' &&
      validatePreview(previewRes.value) &&
      previewRes.value.date === nextEdition.date &&
      previewRes.value.updated === nextEdition.updated
    ) {
      nextPreview = previewRes.value;
    } else {
      nextPreview = buildPreviewFromEdition(nextEdition);
    }

    const updatedChanged =
      !state.edition || state.edition.updated !== nextEdition.updated || state.edition.date !== nextEdition.date;

    if (!state.edition || isNewerEdition(nextEdition, state.edition) || state.edition.updated === nextEdition.updated) {
      state.edition = nextEdition;
      state.preview = nextPreview;
      state.source = 'live';
    }
    state.checkedAt = nowFn();

    if (updatedChanged) {
      void persistToFirestore(state.edition, state.preview);
    }
    return state;
  }

  function ensureBundledFallback() {
    if (!state.edition || !state.preview) {
      const bundled = loadBundledSnapshot();
      if (!state.edition && bundled.edition) {
        state.edition = bundled.edition;
        state.source = 'bundled';
      }
      if (!state.preview && bundled.preview) {
        state.preview = bundled.preview;
      }
    }
  }

  async function getSnapshot({ force = false, maxWaitMs = NEWS_FETCH_TIMEOUT_MS } = {}) {
    ensureBundledFallback();
    const now = nowFn();
    const stale = force || now - state.checkedAt >= cacheTtlMs;

    if (!stale && state.edition) {
      return state;
    }

    if (!inflight) {
      inflight = (async () => {
        await loadFromFirestoreOnce();
        try {
          await refreshFromUpstream();
        } catch {
          state.checkedAt = nowFn();
        }
        return state;
      })().finally(() => {
        inflight = null;
      });
    }

    if (maxWaitMs > 0 && maxWaitMs < NEWS_FETCH_TIMEOUT_MS && state.edition) {
      await Promise.race([
        inflight,
        new Promise((resolve) => setTimeout(resolve, maxWaitMs)),
      ]);
      return state;
    }

    await inflight;
    return state;
  }

  async function pruneMediaCache() {
    try {
      const entries = await fsp.readdir(mediaCacheDir);
      if (entries.length <= MAX_MEDIA_CACHE_FILES) return;
      const stats = await Promise.all(
        entries.map(async (name) => {
          const full = path.join(mediaCacheDir, name);
          const st = await fsp.stat(full).catch(() => null);
          return st ? { full, mtimeMs: st.mtimeMs } : null;
        })
      );
      const valid = stats.filter(Boolean).sort((a, b) => a.mtimeMs - b.mtimeMs);
      const removeCount = valid.length - MAX_MEDIA_CACHE_FILES;
      for (let i = 0; i < removeCount; i += 1) {
        await fsp.unlink(valid[i].full).catch(() => {});
      }
    } catch {}
  }

  async function getMediaBuffer(filename) {
    const match = MEDIA_FILENAME_RE.exec(filename);
    if (!match) return null;
    const expectedHash = match[1];

    const distMediaPath = path.join(distDir, 'p', 'daily-news', 'media', filename);
    try {
      return await fsp.readFile(distMediaPath);
    } catch {}

    const cachedPath = path.join(mediaCacheDir, filename);
    try {
      return await fsp.readFile(cachedPath);
    } catch {}

    if (typeof fetchFn !== 'function') return null;
    const base = upstreamBase.replace(/\/+$/, '');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), NEWS_FETCH_TIMEOUT_MS);
    try {
      const res = await fetchFn(`${base}/media/${filename}`, {
        headers: { 'User-Agent': 'tachika-cloud-run/1.0' },
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      if (!isValidWebpForHash(buf, expectedHash)) {
        return null;
      }
      await fsp.mkdir(mediaCacheDir, { recursive: true });
      const tmpPath = `${cachedPath}.${process.pid}.${Date.now()}.tmp`;
      await fsp.writeFile(tmpPath, buf);
      await fsp.rename(tmpPath, cachedPath);
      void pruneMediaCache();
      return buf;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  return { getSnapshot, getMediaBuffer };
}

function formatBilibiliDuration(value) {
  if (typeof value === 'string' && /^\d{1,2}:\d{2}(?::\d{2})?$/.test(value.trim())) {
    return value.trim();
  }
  const total = Number(value);
  if (!Number.isFinite(total) || total < 0) return '00:00';
  const secs = Math.floor(total);
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function formatBilibiliViews(value) {
  if (typeof value === 'string' && value.trim()) {
    return value.trim();
  }
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return '0 播放';
  if (n >= 10000) {
    const wan = (n / 10000).toFixed(1).replace(/\.0$/, '');
    return `${wan} 万播放`;
  }
  return `${Math.floor(n)} 播放`;
}

function normalizeBilibiliCover(rawPic) {
  if (typeof rawPic !== 'string') return null;
  let trimmed = rawPic.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('//')) trimmed = `https:${trimmed}`;
  else if (trimmed.startsWith('http://')) trimmed = `https://${trimmed.slice('http://'.length)}`;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
    if (u.hostname !== 'hdslb.com' && !u.hostname.endsWith('.hdslb.com')) return null;
    if (!u.pathname.includes('@')) {
      u.pathname = `${u.pathname}@480w_270h_1c.webp`;
    }
    return u.toString();
  } catch {
    return null;
  }
}

function normalizeBilibiliArchive(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const bvid = typeof raw.bvid === 'string' ? raw.bvid.trim() : '';
  if (!BVID_RE.test(bvid)) return null;
  const title = typeof raw.title === 'string' ? raw.title.replace(/\s+/g, ' ').trim() : '';
  if (!title) return null;
  const cover = normalizeBilibiliCover(raw.cover || raw.pic);
  if (!cover) return null;

  const rawPub = Number(raw.pubdate ?? raw.created);
  const pubdate = Number.isSafeInteger(rawPub) && rawPub > 0 ? rawPub : undefined;
  let date = typeof raw.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.date.trim())
    ? raw.date.trim()
    : '';
  if (!date && pubdate) {
    date = BEIJING_DAY_FMT.format(new Date(pubdate * 1000));
  }
  if (!date) return null;

  const duration = formatBilibiliDuration(raw.duration ?? raw.length);
  const views = formatBilibiliViews(raw.views ?? raw.stat?.view ?? raw.play);

  const normalized = {
    bvid,
    cover,
    duration,
    url: `https://www.bilibili.com/video/${bvid}`,
    title,
    views,
    date,
  };
  if (pubdate) normalized.pubdate = pubdate;
  return normalized;
}

function workSortScore(item) {
  if (Number.isSafeInteger(item.pubdate) && item.pubdate > 0) {
    return item.pubdate * 1000;
  }
  const ms = Date.parse(`${item.date}T00:00:00+08:00`);
  return Number.isFinite(ms) ? ms : 0;
}

function mergeWorksItems(primaryItems, secondaryItems) {
  const byBvid = new Map();
  for (const raw of secondaryItems || []) {
    const item = normalizeBilibiliArchive(raw);
    if (item) byBvid.set(item.bvid, item);
  }
  for (const raw of primaryItems || []) {
    const item = normalizeBilibiliArchive(raw);
    if (!item) continue;
    const prev = byBvid.get(item.bvid);
    byBvid.set(item.bvid, {
      ...prev,
      ...item,
      pubdate: item.pubdate || prev?.pubdate,
    });
  }
  const merged = Array.from(byBvid.values());
  merged.sort((a, b) => {
    const diff = workSortScore(b) - workSortScore(a);
    if (diff !== 0) return diff;
    return a.bvid < b.bvid ? -1 : a.bvid > b.bvid ? 1 : 0;
  });
  return merged.slice(0, WORKS_MAX_ITEMS);
}

function renderWorksCardsHtml(items) {
  return items
    .map((item) => {
      const pubAttr =
        Number.isSafeInteger(item.pubdate) && item.pubdate > 0
          ? ` data-pubdate="${item.pubdate}"`
          : '';
      const tEsc = escapeHtml(item.title);
      return (
        `      <div class="work-item" data-bvid="${escapeHtml(item.bvid)}"${pubAttr}>\n` +
        `        <div class="work-video">\n` +
        `          <img class="work-cover" src="${escapeHtml(item.cover)}" alt="${tEsc}" ` +
        `width="480" height="270" loading="lazy" decoding="async" referrerpolicy="no-referrer">\n` +
        `          <button class="work-play" type="button" aria-label="播放：${tEsc}">\n` +
        `            <span class="work-play-icon" aria-hidden="true"></span>\n` +
        `            <span class="work-duration">${escapeHtml(item.duration)}</span>\n` +
        `          </button>\n` +
        `        </div>\n` +
        `        <div class="work-meta">\n` +
        `          <a class="work-title" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">${tEsc}</a>\n` +
        `          <div class="work-sub">\n` +
        `            <span>${escapeHtml(item.views)}</span>\n` +
        `            <span>${escapeHtml(item.date)}</span>\n` +
        `          </div>\n` +
        `        </div>\n` +
        `      </div>`
      );
    })
    .join('\n');
}

function injectWorksGridIntoHtml(htmlText, items) {
  if (!Array.isArray(items) || items.length === 0) return htmlText;
  const gridRe = /(<div class="works-grid">)[\s\S]*?(<\/div>\s*<\/section>)/;
  if (!gridRe.test(htmlText)) return htmlText;
  const cardsHtml = renderWorksCardsHtml(items);
  return htmlText.replace(gridRe, (_, open, close) => `${open}\n${cardsHtml}\n      ${close}`);
}

function createWorksService({
  distDir = DEFAULT_DIST_DIR,
  uid = DEFAULT_BILIBILI_UID,
  bilibiliApiBase = DEFAULT_BILIBILI_API_BASE,
  firestore = null,
  fetchFn = global.fetch,
  cacheTtlMs = WORKS_CACHE_TTL_MS,
  errorBackoffMs = WORKS_ERROR_BACKOFF_MS,
  forceCooldownMs = WORKS_FORCE_COOLDOWN_MS,
  nowFn = () => Date.now(),
} = {}) {
  let state = {
    uid: String(uid),
    items: [],
    source: 'none',
    syncedAt: null,
    checkedAt: 0,
    nextAllowedAt: 0,
    firestoreLoaded: false,
    persistedJson: '',
    persistedSyncedMs: 0,
  };
  let inflight = null;

  function loadBundledWorks() {
    const candidates = [
      path.join(distDir, '作品', 'works.json'),
      path.join(ROOT, 'src', 'content', 'pages', 'works.json'),
    ];
    for (const filePath of candidates) {
      try {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (parsed && Array.isArray(parsed.items)) {
          const items = mergeWorksItems(parsed.items, []);
          if (items.length > 0) return items;
        }
      } catch {}
    }
    return [];
  }

  function ensureBundledFallback() {
    if (state.items.length === 0) {
      const bundled = loadBundledWorks();
      if (bundled.length > 0) {
        state.items = bundled;
        state.source = 'bundled';
      }
    }
  }

  async function loadFromFirestoreOnce() {
    if (state.firestoreLoaded || !firestore || !firestore.db) return;
    state.firestoreLoaded = true;
    try {
      const snap = await firestore.db
        .collection(WORKS_CACHE_COLLECTION)
        .doc(WORKS_CACHE_DOC_ID)
        .get();
      if (!snap.exists) return;
      const data = snap.data() || {};
      if (data.uid && String(data.uid) !== state.uid) return;
      const parsedItems = typeof data.itemsJson === 'string' ? JSON.parse(data.itemsJson) : null;
      if (Array.isArray(parsedItems) && parsedItems.length > 0) {
        state.items = mergeWorksItems(parsedItems, state.items);
        state.persistedJson = JSON.stringify(state.items);
        const syncedMs = timestampToMs(data.syncedAt);
        if (syncedMs > 0) {
          state.syncedAt = new Date(syncedMs).toISOString();
          state.persistedSyncedMs = syncedMs;
          state.checkedAt = Math.max(state.checkedAt, syncedMs);
          state.nextAllowedAt = Math.max(state.nextAllowedAt, syncedMs + cacheTtlMs);
        } else {
          state.syncedAt = null;
        }
        state.source = 'firestore';
      }
    } catch (err) {
      console.error('Failed to read works cache from Firestore:', err.message);
    }
  }

  async function persistToFirestore(items, syncedMs) {
    if (!firestore || !firestore.db || !Array.isArray(items) || items.length === 0) return;
    const serialized = JSON.stringify(items);
    const unchanged = serialized === state.persistedJson;
    const syncStampFresh =
      state.persistedSyncedMs > 0 && syncedMs - state.persistedSyncedMs < cacheTtlMs;
    if (serialized.length > 200000 || (unchanged && syncStampFresh)) return;
    try {
      await firestore.db
        .collection(WORKS_CACHE_COLLECTION)
        .doc(WORKS_CACHE_DOC_ID)
        .set({
          uid: state.uid,
          total: items.length,
          itemsJson: serialized,
          syncedAt: createTimestampFromMs(firestore.Timestamp, syncedMs),
        });
      state.persistedJson = serialized;
      state.persistedSyncedMs = syncedMs;
    } catch (err) {
      console.error('Failed to persist works cache to Firestore:', err.message);
    }
  }

  async function fetchFromBilibili() {
    if (typeof fetchFn !== 'function') throw new Error('fetch unavailable');
    const base = bilibiliApiBase.replace(/\/+$/, '');
    const url = `${base}/x/series/recArchivesByKeywords?mid=${encodeURIComponent(state.uid)}&keywords=&ps=100&pn=1&orderby=pubdate`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), WORKS_FETCH_TIMEOUT_MS);
    try {
      const res = await fetchFn(url, {
        headers: {
          'User-Agent': BILIBILI_UA,
          Referer: `https://space.bilibili.com/${state.uid}/video`,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
      if (!res.ok) {
        const err = new Error(`Bilibili HTTP ${res.status}`);
        err.statusCode = res.status;
        throw err;
      }
      const text = await res.text();
      if (!text.trim().startsWith('{')) {
        const err = new Error('Bilibili returned non-JSON response');
        err.statusCode = 412;
        throw err;
      }
      const payload = JSON.parse(text);
      if (payload.code !== 0 || !Array.isArray(payload.data?.archives)) {
        const err = new Error(`Bilibili API code ${payload.code}`);
        err.code = payload.code;
        throw err;
      }
      const normalized = payload.data.archives
        .map(normalizeBilibiliArchive)
        .filter(Boolean);
      if (normalized.length === 0) {
        throw new Error('Bilibili archive list empty');
      }
      const nowMs = nowFn();
      state.items = mergeWorksItems(normalized, state.items);
      state.source = 'live';
      state.syncedAt = new Date(nowMs).toISOString();
      state.checkedAt = nowMs;
      state.nextAllowedAt = nowMs + cacheTtlMs;
      await persistToFirestore(state.items, nowMs);
      return state;
    } finally {
      clearTimeout(timer);
    }
  }

  async function getSnapshot({ force = false, maxWaitMs = WORKS_FETCH_TIMEOUT_MS } = {}) {
    ensureBundledFallback();
    const now = nowFn();
    const withinForceCooldown = now - state.checkedAt < forceCooldownMs;
    const due = force ? !withinForceCooldown : now >= state.nextAllowedAt;

    if (!due && state.items.length > 0 && (state.firestoreLoaded || !firestore || !firestore.db)) {
      return state;
    }

    if (!inflight) {
      inflight = (async () => {
        await loadFromFirestoreOnce();
        const checkNow = nowFn();
        const shouldFetch = force
          ? checkNow - state.checkedAt >= forceCooldownMs
          : checkNow >= state.nextAllowedAt;
        if (shouldFetch) {
          try {
            await fetchFromBilibili();
          } catch (err) {
            const failNow = nowFn();
            state.checkedAt = failNow;
            state.nextAllowedAt = failNow + errorBackoffMs;
            console.warn('Bilibili works sync skipped:', err.message);
          }
        }
        return state;
      })().finally(() => {
        inflight = null;
      });
    }

    if (maxWaitMs > 0 && maxWaitMs < WORKS_FETCH_TIMEOUT_MS && state.items.length > 0) {
      await Promise.race([
        inflight,
        new Promise((resolve) => setTimeout(resolve, maxWaitMs)),
      ]);
      return state;
    }

    await inflight;
    return state;
  }

  return { getSnapshot };
}

function createGuestbookService({
  firestore = null,
  rateLimiter = createRateLimiter(),
  nowFn = () => Date.now(),
} = {}) {
  let lastCleanupAt = 0;

  async function cleanupExpiredIfDue(nowMs) {
    if (!firestore || !firestore.db) return;
    if (nowMs - lastCleanupAt < GUESTBOOK_CLEANUP_INTERVAL_MS) return;
    lastCleanupAt = nowMs;
    try {
      const nowTs = createTimestampFromMs(firestore.Timestamp, nowMs);
      const snap = await firestore.db
        .collection(GUESTBOOK_COLLECTION)
        .where('expiresAt', '<=', nowTs)
        .limit(50)
        .get();
      if (snap.empty) return;
      const batch = firestore.db.batch();
      for (const doc of snap.docs) {
        batch.delete(doc.ref);
      }
      await batch.commit();
    } catch (err) {
      console.error('Guestbook cleanup warning:', err.message);
    }
  }

  function serializeDoc(id, data, nowMs) {
    const createdMs = timestampToMs(data.createdAt);
    const expiresMs = timestampToMs(data.expiresAt);
    return {
      id,
      nick: typeof data.nick === 'string' && data.nick.trim() ? data.nick.trim() : GUESTBOOK_DEFAULT_NICK,
      message: typeof data.message === 'string' ? data.message : '',
      createdAt: new Date(createdMs).toISOString(),
      expiresAt: new Date(expiresMs).toISOString(),
      remainingMs: Math.max(0, expiresMs - nowMs),
    };
  }

  async function listNotes() {
    if (!firestore || !firestore.db) {
      const err = new Error('Firestore not configured');
      err.statusCode = 503;
      throw err;
    }
    const nowMs = nowFn();
    const nowTs = createTimestampFromMs(firestore.Timestamp, nowMs);
    const snap = await firestore.db
      .collection(GUESTBOOK_COLLECTION)
      .where('expiresAt', '>', nowTs)
      .orderBy('expiresAt', 'desc')
      .limit(GUESTBOOK_LIMIT)
      .get();

    const notes = [];
    for (const doc of snap.docs) {
      const data = doc.data() || {};
      const expiresMs = timestampToMs(data.expiresAt);
      if (expiresMs > nowMs) {
        notes.push(serializeDoc(doc.id, data, nowMs));
      }
    }

    void cleanupExpiredIfDue(nowMs);

    return {
      serverTime: new Date(nowMs).toISOString(),
      ttlHours: 24,
      notes,
    };
  }

  async function createNote(payload, clientIp) {
    if (!firestore || !firestore.db) {
      const err = new Error('Firestore not configured');
      err.statusCode = 503;
      throw err;
    }
    const validated = validateGuestbookInput(payload);
    if (validated.error) {
      const err = new Error(validated.error);
      err.statusCode = validated.status || 400;
      throw err;
    }

    const nowMs = nowFn();
    const rate = rateLimiter(clientIp, nowMs);
    if (!rate.allowed) {
      const err = new Error(`寄出过于频繁，请 ${rate.retryAfterSec} 秒后再试。`);
      err.statusCode = 429;
      err.retryAfterSec = rate.retryAfterSec;
      throw err;
    }

    const expiresMs = nowMs + GUESTBOOK_TTL_MS;
    const record = {
      nick: validated.nick,
      message: validated.message,
      path: validated.path,
      createdAt: createTimestampFromMs(firestore.Timestamp, nowMs),
      expiresAt: createTimestampFromMs(firestore.Timestamp, expiresMs),
    };
    const ref = await firestore.db.collection(GUESTBOOK_COLLECTION).add(record);
    return {
      serverTime: new Date(nowMs).toISOString(),
      ttlHours: 24,
      note: serializeDoc(ref.id, record, nowMs),
    };
  }

  return { listNotes, createNote };
}

function sendJson(req, res, statusCode, body, extraHeaders = {}) {
  const payload = Buffer.from(JSON.stringify(body), 'utf8');
  const headers = {
    ...getSecurityAndCacheHeaders(req.url.split('?')[0]),
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(payload.length),
    ...extraHeaders,
  };
  applyCorsHeaders(req, headers);
  res.writeHead(statusCode, headers);
  if (req.method === 'HEAD') {
    res.end();
  } else {
    res.end(payload);
  }
}

function sendBuffer(req, res, statusCode, buf, contentType, pathname, extraHeaders = {}) {
  const headers = {
    ...getSecurityAndCacheHeaders(pathname),
    'Content-Type': contentType,
    'Content-Length': String(buf.length),
    ...extraHeaders,
  };
  res.writeHead(statusCode, headers);
  if (req.method === 'HEAD') {
    res.end();
  } else {
    res.end(buf);
  }
}

function createAppServer({
  distDir = DEFAULT_DIST_DIR,
  firebaseConfig = loadFirebaseConfig(),
  firestore = undefined,
  upstreamNewsBase = DEFAULT_NEWS_UPSTREAM,
  bilibiliUid = DEFAULT_BILIBILI_UID,
  bilibiliApiBase = DEFAULT_BILIBILI_API_BASE,
  mediaCacheDir = DEFAULT_MEDIA_CACHE_DIR,
  fetchFn = global.fetch,
  newsCacheTtlMs = NEWS_CACHE_TTL_MS,
  worksCacheTtlMs = WORKS_CACHE_TTL_MS,
  worksErrorBackoffMs = WORKS_ERROR_BACKOFF_MS,
  worksForceCooldownMs = WORKS_FORCE_COOLDOWN_MS,
  nowFn = () => Date.now(),
  rateLimiter = createRateLimiter(),
} = {}) {
  const resolvedDist = path.resolve(distDir);
  const resolvedFirestore =
    firestore !== undefined ? firestore : createFirestoreClient(firebaseConfig);

  const newsService = createNewsService({
    distDir: resolvedDist,
    upstreamBase: upstreamNewsBase,
    mediaCacheDir,
    firestore: resolvedFirestore,
    fetchFn,
    cacheTtlMs: newsCacheTtlMs,
    nowFn,
  });

  const worksService = createWorksService({
    distDir: resolvedDist,
    uid: bilibiliUid,
    bilibiliApiBase,
    firestore: resolvedFirestore,
    fetchFn,
    cacheTtlMs: worksCacheTtlMs,
    errorBackoffMs: worksErrorBackoffMs,
    forceCooldownMs: worksForceCooldownMs,
    nowFn,
  });

  const guestbookService = createGuestbookService({
    firestore: resolvedFirestore,
    rateLimiter,
    nowFn,
  });

  async function serveNotFound(req, res) {
    const notFoundPath = path.join(resolvedDist, '404.html');
    try {
      const htmlBuf = await fsp.readFile(notFoundPath);
      sendBuffer(req, res, 404, htmlBuf, MIME_TYPES['.html'], '/404.html');
    } catch {
      const fallback = Buffer.from('404 Not Found\n', 'utf8');
      sendBuffer(req, res, 404, fallback, MIME_TYPES['.txt'], '/404.html');
    }
  }

  return http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || '/', 'http://localhost');
      const rawPathname = urlObj.pathname;

      let decodedPathname;
      try {
        decodedPathname = decodeURIComponent(rawPathname);
      } catch {
        const msg = Buffer.from('Bad Request\n', 'utf8');
        sendBuffer(req, res, 400, msg, MIME_TYPES['.txt'], '/');
        return;
      }

      if (decodedPathname.includes('\0')) {
        const msg = Buffer.from('Bad Request\n', 'utf8');
        sendBuffer(req, res, 400, msg, MIME_TYPES['.txt'], '/');
        return;
      }

      // Legacy GitHub Pages subpath 301 compatibility redirect (matches _redirects)
      if (decodedPathname === '/iepl.github.io' || decodedPathname.startsWith('/iepl.github.io/')) {
        const stripped = decodedPathname.slice('/iepl.github.io'.length) || '/';
        const location = encodeURI(stripped) + (urlObj.search || '');
        res.writeHead(301, {
          Location: location,
          'Cache-Control': 'public, max-age=3600',
        });
        res.end();
        return;
      }

      // CORS preflight for API routes
      if (req.method === 'OPTIONS' && decodedPathname.startsWith('/api/')) {
        const headers = { 'Cache-Control': 'no-store' };
        applyCorsHeaders(req, headers);
        res.writeHead(204, headers);
        res.end();
        return;
      }

      // Health check
      if ((req.method === 'GET' || req.method === 'HEAD') && decodedPathname === '/api/health') {
        sendJson(req, res, 200, {
          status: 'ok',
          database: firebaseConfig?.firestoreDatabaseId || null,
          timestamp: new Date(nowFn()).toISOString(),
        });
        return;
      }

      // Guestbook API
      if (decodedPathname === '/api/guestbook') {
        if (req.method === 'GET' || req.method === 'HEAD') {
          try {
            const result = await guestbookService.listNotes();
            sendJson(req, res, 200, result);
          } catch (err) {
            console.error('GET /api/guestbook error:', err);
            sendJson(req, res, err.statusCode || 503, {
              error: '暂时无法读取留言，请稍后重试。',
            });
          }
          return;
        }
        if (req.method === 'POST') {
          try {
            const payload = await readJsonBody(req);
            const result = await guestbookService.createNote(payload, getClientIp(req));
            sendJson(req, res, 201, result);
          } catch (err) {
            const status = err.statusCode || 500;
            const extra = err.retryAfterSec ? { 'Retry-After': String(err.retryAfterSec) } : {};
            const msg =
              err.message === 'PAYLOAD_TOO_LARGE'
                ? '提交内容过大。'
                : err.message === 'INVALID_JSON'
                  ? '请求格式无效。'
                  : status >= 500
                    ? '暂时无法寄出纸片，请稍后重试。'
                    : err.message;
            if (status >= 500) console.error('POST /api/guestbook error:', err);
            sendJson(req, res, status, { error: msg }, extra);
          }
          return;
        }
        sendJson(req, res, 405, { error: 'Method Not Allowed' }, { Allow: 'GET, POST, OPTIONS' });
        return;
      }

      // Dynamic Bilibili works API
      if ((req.method === 'GET' || req.method === 'HEAD') && decodedPathname === '/api/works') {
        const force = urlObj.searchParams.get('fresh') === '1';
        const snap = await worksService.getSnapshot({ force });
        if (!snap.items || snap.items.length === 0) {
          sendJson(req, res, 503, { error: '暂无可用的作品列表。' });
          return;
        }
        sendJson(
          req,
          res,
          200,
          {
            uid: snap.uid,
            source: snap.source,
            syncedAt: snap.syncedAt,
            nextSyncAt: snap.nextAllowedAt > 0 ? new Date(snap.nextAllowedAt).toISOString() : null,
            count: snap.items.length,
            items: snap.items,
          },
          { 'Cache-Control': 'public, max-age=60, must-revalidate' }
        );
        return;
      }

      // Dynamic daily news API & same-origin reader JSON/media
      if ((req.method === 'GET' || req.method === 'HEAD') && decodedPathname === '/api/news') {
        const force = urlObj.searchParams.get('fresh') === '1';
        const snap = await newsService.getSnapshot({ force });
        if (!snap.edition) {
          sendJson(req, res, 503, { error: '暂无可用的每日新闻数据。' });
          return;
        }
        sendJson(req, res, 200, {
          date: snap.edition.date,
          updated: snap.edition.updated,
          source: snap.source,
          storyCount: snap.edition.stories.length,
          preview: snap.preview,
        });
        return;
      }

      if ((req.method === 'GET' || req.method === 'HEAD') && decodedPathname === '/p/daily-news/edition.json') {
        const force = urlObj.searchParams.get('fresh') === '1';
        const snap = await newsService.getSnapshot({ force });
        if (!snap.edition) {
          await serveNotFound(req, res);
          return;
        }
        const buf = Buffer.from(JSON.stringify(snap.edition), 'utf8');
        sendBuffer(req, res, 200, buf, MIME_TYPES['.json'], decodedPathname);
        return;
      }

      if ((req.method === 'GET' || req.method === 'HEAD') && decodedPathname === '/p/daily-news/preview.json') {
        const force = urlObj.searchParams.get('fresh') === '1';
        const snap = await newsService.getSnapshot({ force });
        if (!snap.preview) {
          await serveNotFound(req, res);
          return;
        }
        const buf = Buffer.from(JSON.stringify(snap.preview), 'utf8');
        sendBuffer(req, res, 200, buf, MIME_TYPES['.json'], decodedPathname);
        return;
      }

      if (
        (req.method === 'GET' || req.method === 'HEAD') &&
        decodedPathname.startsWith('/p/daily-news/media/')
      ) {
        const filename = decodedPathname.slice('/p/daily-news/media/'.length);
        const buf = await newsService.getMediaBuffer(filename);
        if (!buf) {
          await serveNotFound(req, res);
          return;
        }
        sendBuffer(req, res, 200, buf, MIME_TYPES['.webp'], decodedPathname);
        return;
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') {
        const msg = Buffer.from('Method Not Allowed\n', 'utf8');
        sendBuffer(req, res, 405, msg, MIME_TYPES['.txt'], decodedPathname, { Allow: 'GET, HEAD' });
        return;
      }

      // Homepage dynamic oracle-scroll injection
      if (decodedPathname === '/' || decodedPathname === '/index.html') {
        const homePath = path.join(resolvedDist, 'index.html');
        let htmlText = await fsp.readFile(homePath, 'utf8');
        const snap = await newsService.getSnapshot({ maxWaitMs: HOME_NEWS_COLD_TIMEOUT_MS });
        if (snap.preview) {
          htmlText = injectOracleScrollIntoHomeHtml(htmlText, snap.preview, '/');
        }
        sendBuffer(req, res, 200, Buffer.from(htmlText, 'utf8'), MIME_TYPES['.html'], decodedPathname);
        return;
      }

      // Works page dynamic Bilibili submissions SSR injection
      if (decodedPathname === '/作品/' || decodedPathname === '/作品/index.html') {
        const worksPagePath = path.join(resolvedDist, '作品', 'index.html');
        let htmlText = await fsp.readFile(worksPagePath, 'utf8');
        const snap = await worksService.getSnapshot({ maxWaitMs: WORKS_PAGE_COLD_TIMEOUT_MS });
        if (snap.items && snap.items.length > 0) {
          htmlText = injectWorksGridIntoHtml(htmlText, snap.items);
        }
        sendBuffer(req, res, 200, Buffer.from(htmlText, 'utf8'), MIME_TYPES['.html'], decodedPathname);
        return;
      }

      // Daily news reader page: ensure data-text-only is stripped since media proxy is live
      if (decodedPathname === '/p/daily-news/' || decodedPathname === '/p/daily-news/index.html') {
        const readerPath = path.join(resolvedDist, 'p', 'daily-news', 'index.html');
        let htmlText = await fsp.readFile(readerPath, 'utf8');
        htmlText = htmlText.replace('<div id="sections" data-text-only></div>', '<div id="sections"></div>');
        sendBuffer(req, res, 200, Buffer.from(htmlText, 'utf8'), MIME_TYPES['.html'], decodedPathname);
        return;
      }

      // Static file resolution within dist/
      const relPath = decodedPathname.replace(/^\/+/, '');
      // Block dotfiles / Cloudflare config files from direct download
      if (relPath === '_headers' || relPath === '_redirects' || relPath.split('/').some((seg) => seg.startsWith('.'))) {
        await serveNotFound(req, res);
        return;
      }

      const candidate = path.resolve(resolvedDist, relPath);
      if (candidate !== resolvedDist && !candidate.startsWith(resolvedDist + path.sep)) {
        await serveNotFound(req, res);
        return;
      }

      let targetFile = candidate;
      let stat = await fsp.stat(targetFile).catch(() => null);
      if (stat && stat.isDirectory()) {
        if (!decodedPathname.endsWith('/')) {
          res.writeHead(301, {
            Location: encodeURI(decodedPathname + '/') + (urlObj.search || ''),
            'Cache-Control': 'public, max-age=3600',
          });
          res.end();
          return;
        }
        targetFile = path.join(targetFile, 'index.html');
        stat = await fsp.stat(targetFile).catch(() => null);
      }

      if (!stat || !stat.isFile()) {
        await serveNotFound(req, res);
        return;
      }

      const ext = path.extname(targetFile).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      const buf = await fsp.readFile(targetFile);
      sendBuffer(req, res, 200, buf, contentType, decodedPathname);
    } catch (err) {
      console.error('Unhandled request error:', err);
      if (!res.headersSent) {
        const msg = Buffer.from('Internal Server Error\n', 'utf8');
        res.writeHead(500, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Length': String(msg.length),
          'Cache-Control': 'no-store',
        });
        res.end(msg);
      }
    }
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 8080;
  const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
  const server = createAppServer();
  server.listen(port, host, () => {
    console.log(`tachika server listening at http://localhost:${port}`);
  });
}

module.exports = {
  createAppServer,
  createGuestbookService,
  createNewsService,
  createWorksService,
  createRateLimiter,
  validateEdition,
  validatePreview,
  buildPreviewFromEdition,
  injectOracleScrollIntoHomeHtml,
  formatBilibiliDuration,
  formatBilibiliViews,
  normalizeBilibiliCover,
  normalizeBilibiliArchive,
  mergeWorksItems,
  injectWorksGridIntoHtml,
  validateGuestbookInput,
  isValidWebpForHash,
  getSecurityAndCacheHeaders,
};
