const root = document.getElementById('guestbook-app');
const form = document.getElementById('guestbook-form');
const nickInput = document.getElementById('guestbook-nick');
const messageInput = document.getElementById('guestbook-message');
const websiteInput = document.getElementById('guestbook-website');
const counterEl = document.getElementById('guestbook-counter');
const submitBtn = document.getElementById('guestbook-submit');
const submitLabel = (submitBtn && submitBtn.querySelector('.ren-label')) || submitBtn;
const submitStatus = document.getElementById('guestbook-submit-status');
const countEl = document.getElementById('guestbook-count');
const refreshBtn = document.getElementById('guestbook-refresh');
const loadingEl = document.getElementById('guestbook-loading');
const errorBox = document.getElementById('guestbook-error');
const errorText = document.getElementById('guestbook-error-text');
const retryBtn = document.getElementById('guestbook-retry');
const emptyEl = document.getElementById('guestbook-empty');
const listEl = document.getElementById('guestbook-list');

const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_LEN = 500;
const clockFmt = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

let notesState = [];
let serverOffsetMs = 0;
let loading = false;
let submitting = false;

function resolveApiUrl() {
  if (!root) return '/api/guestbook';
  const primary = (root.dataset.apiUrl || '/api/guestbook').trim();
  const fallback = (root.dataset.fallbackApiUrl || '').trim();
  const host = typeof window !== 'undefined' && window.location ? window.location.hostname : '';
  if (fallback && host.endsWith('github.io')) {
    return fallback;
  }
  return primary;
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function formatRemaining(ms) {
  if (ms <= 60 * 1000) return '即将到期';
  const totalMin = Math.ceil(ms / (60 * 1000));
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours <= 0) return `余 ${mins} 分钟`;
  if (mins === 0) return `余 ${hours} 小时`;
  return `余 ${hours} 小时 ${mins} 分`;
}

function formatPostedAt(iso) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  return `${clockFmt.format(new Date(ms))} 寄出`;
}

function syncCounter() {
  if (!messageInput || !counterEl) return;
  const len = messageInput.value.length;
  counterEl.textContent = `${len} / ${MAX_LEN}`;
  counterEl.classList.toggle('is-near-limit', len >= 450);
}

function setSubmitFeedback(text, isError) {
  if (!submitStatus) return;
  submitStatus.textContent = text || '';
  submitStatus.classList.toggle('is-error', Boolean(isError));
}

function renderNotes() {
  if (!listEl || !emptyEl || !countEl) return;
  const nowMs = Date.now() + serverOffsetMs;
  const active = notesState.filter((item) => Date.parse(item.expiresAt) > nowMs);
  notesState = active;

  countEl.textContent =
    active.length > 0 ? `今日公开纸片：${active.length} 张` : '今日信匣暂空';

  if (active.length === 0) {
    listEl.replaceChildren();
    listEl.hidden = true;
    emptyEl.hidden = false;
    return;
  }

  emptyEl.hidden = true;
  listEl.hidden = false;

  const fragment = document.createDocumentFragment();
  for (const note of active) {
    const expiresMs = Date.parse(note.expiresAt);
    const remainingMs = Math.max(0, expiresMs - nowMs);
    const pct = Math.min(100, Math.max(0, (remainingMs / TTL_MS) * 100));

    const li = el('li', undefined, 'guestbook-note');
    const head = el('div', undefined, 'guestbook-note__head');
    const author = el('strong', note.nick || '无名来客', 'guestbook-note__nick');
    const meta = el('div', undefined, 'guestbook-note__meta');
    const time = el('time', formatPostedAt(note.createdAt), 'guestbook-note__time');
    time.dateTime = note.createdAt;
    const ttl = el('span', formatRemaining(remainingMs), 'guestbook-note__ttl');
    meta.append(time, ttl);
    head.append(author, meta);

    const body = el('p', note.message, 'guestbook-note__body');

    const meter = el('div', undefined, 'guestbook-note__meter');
    meter.setAttribute('aria-hidden', 'true');
    const fill = el('span', undefined, 'guestbook-note__meter-fill');
    fill.style.width = `${pct.toFixed(1)}%`;
    meter.append(fill);

    li.append(head, body, meter);
    fragment.append(li);
  }
  listEl.replaceChildren(fragment);
}

async function fetchNotes({ silent = false } = {}) {
  if (!root || loading) return;
  loading = true;
  if (!silent && loadingEl) loadingEl.hidden = false;
  if (errorBox) errorBox.hidden = true;
  if (refreshBtn) refreshBtn.disabled = true;

  try {
    const res = await fetch(resolveApiUrl(), {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !Array.isArray(data.notes)) {
      throw new Error((data && data.error) || '读取留言失败');
    }
    const serverMs = Date.parse(data.serverTime);
    if (Number.isFinite(serverMs)) {
      serverOffsetMs = serverMs - Date.now();
    }
    notesState = data.notes;
    if (loadingEl) loadingEl.hidden = true;
    renderNotes();
  } catch (err) {
    if (loadingEl) loadingEl.hidden = true;
    if (notesState.length === 0 && errorBox) {
      if (errorText) {
        errorText.textContent =
          (err && err.message) || '纸片未能载入，请检查网络连接后重试。';
      }
      errorBox.hidden = false;
      if (emptyEl) emptyEl.hidden = true;
      if (listEl) listEl.hidden = true;
      if (countEl) countEl.textContent = '信匣暂时离线';
    } else {
      setSubmitFeedback('刷新失败，仍保留已展开的纸片。', true);
    }
  } finally {
    loading = false;
    if (refreshBtn) refreshBtn.disabled = false;
  }
}

async function handleSubmit(event) {
  event.preventDefault();
  if (submitting || !messageInput) return;

  const message = messageInput.value.trim();
  const nick = nickInput ? nickInput.value.trim() : '';
  const website = websiteInput ? websiteInput.value : '';

  if (!message) {
    setSubmitFeedback('先写下想说的话再寄出吧。', true);
    messageInput.focus();
    return;
  }

  submitting = true;
  if (submitBtn) submitBtn.disabled = true;
  if (submitLabel) submitLabel.textContent = '寄出中…';
  setSubmitFeedback('', false);

  try {
    const res = await fetch(resolveApiUrl(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ nick, message, website }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !data.note) {
      throw new Error((data && data.error) || '纸片未能寄出，请稍后重试。');
    }
    const serverMs = Date.parse(data.serverTime);
    if (Number.isFinite(serverMs)) {
      serverOffsetMs = serverMs - Date.now();
    }
    notesState = [data.note, ...notesState.filter((item) => item.id !== data.note.id)];
    messageInput.value = '';
    syncCounter();
    if (errorBox) errorBox.hidden = true;
    renderNotes();
    setSubmitFeedback('纸片已寄出，将在 24 小时内公开。', false);
    if (window.TachikaFX && typeof window.TachikaFX.play === 'function') {
      window.TachikaFX.play('chord');
    }
  } catch (err) {
    setSubmitFeedback((err && err.message) || '纸片未能寄出，请稍后重试。', true);
  } finally {
    submitting = false;
    if (submitBtn) submitBtn.disabled = false;
    if (submitLabel) submitLabel.textContent = '寄出纸片';
  }
}

if (messageInput) {
  messageInput.addEventListener('input', syncCounter);
  syncCounter();
}
if (form) form.addEventListener('submit', handleSubmit);
if (refreshBtn) refreshBtn.addEventListener('click', () => fetchNotes({ silent: true }));
if (retryBtn) retryBtn.addEventListener('click', () => fetchNotes());

fetchNotes();
window.setInterval(() => {
  if (!document.hidden && notesState.length > 0) renderNotes();
}, 60 * 1000);
