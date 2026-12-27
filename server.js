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
  mediaCacheDir = DEFAULT_MEDIA_CACHE_DIR,
  fetchFn = global.fetch,
  newsCacheTtlMs = NEWS_CACHE_TTL_MS,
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
  createRateLimiter,
  validateEdition,
  validatePreview,
  buildPreviewFromEdition,
  injectOracleScrollIntoHomeHtml,
  validateGuestbookInput,
  isValidWebpForHash,
  getSecurityAndCacheHeaders,
};
