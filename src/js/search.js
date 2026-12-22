/*
 * Tachika Slim Client-Side Search Reader
 * - Zero dependencies, zero innerHTML (all highlights built via text nodes & <mark>)
 * - Validates permalink and image URLs strictly before binding
 */
(() => {
  'use strict';

  const form = document.querySelector('.search-form');
  const input = form && form.querySelector('input');
  const list = document.querySelector('.search-result--list');
  const titleEl = document.querySelector('.search-result--title');
  if (!form || !input || !list || !titleEl) return;

  const titleTpl = window.searchResultTitleTemplate || '#PAGES_COUNT 个结果（用时 #TIME_SECONDS 秒）';
  const jsonUrl = form.dataset.json || './index.json';
  let dataset = null;
  let loadPromise = null;
  let lastQuery = '';

  const escapeRegExp = s => s.replace(/[.*+\-?^${}()|[\]\\]/g, '\\$&');

  function safeUrl(raw) {
    if (typeof raw !== 'string' || !raw.trim()) return '';
    try {
      const u = new URL(raw.trim(), window.location.href);
      return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '';
    } catch {
      return '';
    }
  }

  function stripHtml(html) {
    if (typeof html !== 'string') return '';
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      return (doc.body && doc.body.textContent) || '';
    } catch {
      return html.replace(/<[^>]*>/g, '');
    }
  }

  function getData() {
    if (dataset) return Promise.resolve(dataset);
    if (loadPromise) return loadPromise;
    loadPromise = fetch(jsonUrl, { cache: 'no-cache', credentials: 'same-origin' })
      .then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then(rows => {
        if (!Array.isArray(rows)) throw new Error('Invalid search index');
        dataset = rows.map(r => ({
          title: typeof r.title === 'string' ? r.title : '',
          content: stripHtml(r.content),
          permalink: safeUrl(r.permalink),
          image: safeUrl(r.image)
        })).filter(r => r.permalink);
        return dataset;
      })
      .catch(err => {
        loadPromise = null;
        throw err;
      });
    return loadPromise;
  }

  function findMatches(text, re) {
    const out = [];
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      if (!m[0].length) { re.lastIndex++; continue; }
      out.push({ start: m.index, end: m.index + m[0].length });
      if (out.length > 40) break;
    }
    return out;
  }

  function appendHighlighted(target, text, matches, truncate, maxLen = 140, pad = 20) {
    if (!matches.length) {
      const s = truncate && text.length > maxLen ? `${text.slice(0, maxLen)}…` : text;
      target.append(document.createTextNode(s));
      return;
    }
    matches.sort((a, b) => a.start - b.start);
    let pos = 0;
    let used = 0;
    for (let i = 0; i < matches.length; ) {
      const m = matches[i];
      if (truncate && m.start - pad > pos) {
        if (pos > 0 || used > 0) target.append(document.createTextNode(' […] '));
        target.append(document.createTextNode(text.slice(m.start - pad, m.start)));
        used += pad;
      } else if (m.start > pos) {
        const chunk = text.slice(pos, m.start);
        target.append(document.createTextNode(chunk));
        used += chunk.length;
      }
      let end = m.end;
      let j = i + 1;
      while (j < matches.length && matches[j].start <= end) {
        if (matches[j].end > end) end = matches[j].end;
        j++;
      }
      const mark = document.createElement('mark');
      mark.textContent = text.slice(m.start, end);
      target.append(mark);
      used += end - m.start;
      pos = end;
      i = j;
      if (truncate && used >= maxLen) break;
    }
    if (pos < text.length) {
      const endPos = truncate ? Math.min(text.length, pos + pad) : text.length;
      target.append(document.createTextNode(text.slice(pos, endPos)));
      if (truncate && endPos < text.length) target.append(document.createTextNode(' […]'));
    }
  }

  function renderCard(item, titleMatches, bodyMatches) {
    const article = document.createElement('article');
    const link = document.createElement('a');
    link.href = item.permalink;

    const details = document.createElement('div');
    details.className = 'article-details';
    const h2 = document.createElement('h2');
    h2.className = 'article-title';
    appendHighlighted(h2, item.title, titleMatches, false);
    const preview = document.createElement('section');
    preview.className = 'article-preview';
    appendHighlighted(preview, item.content, bodyMatches, true);
    details.append(h2, preview);
    link.append(details);

    if (item.image) {
      const imgWrap = document.createElement('div');
      imgWrap.className = 'article-image';
      const img = document.createElement('img');
      img.src = item.image;
      img.alt = item.title;
      img.loading = 'lazy';
      img.decoding = 'async';
      imgWrap.append(img);
      link.append(imgWrap);
    }

    article.append(link);
    return article;
  }

  function clear() {
    list.replaceChildren();
    titleEl.textContent = '';
  }

  async function doSearch(raw) {
    const q = raw.trim();
    const terms = q.split(/\s+/).filter(Boolean).map(escapeRegExp);
    if (!terms.length) { clear(); return; }

    const t0 = performance.now();
    try {
      const rows = await getData();
      const re = new RegExp(terms.join('|'), 'gi');
      const hits = [];
      for (const item of rows) {
        const tm = findMatches(item.title, re);
        const bm = findMatches(item.content, re);
        const score = tm.length * 3 + bm.length;
        if (score > 0) hits.push({ item, tm, bm, score });
      }
      hits.sort((a, b) => b.score - a.score);

      const frag = document.createDocumentFragment();
      for (const h of hits) frag.append(renderCard(h.item, h.tm, h.bm));
      list.replaceChildren(frag);
      const sec = ((performance.now() - t0) / 1000).toFixed(3);
      titleEl.textContent = titleTpl
        .replace('#PAGES_COUNT', String(hits.length))
        .replace('#TIME_SECONDS', sec);
    } catch {
      list.replaceChildren();
      titleEl.textContent = '搜索索引加载失败，请稍后重试。';
    }
  }

  function syncUrl(q) {
    const u = new URL(window.location.href);
    if (q) u.searchParams.set('keyword', q);
    else u.searchParams.delete('keyword');
    window.history.replaceState(null, '', u.toString());
  }

  function handleQuery() {
    const q = new URL(window.location.href).searchParams.get('keyword') || '';
    input.value = q;
    lastQuery = q.trim();
    if (lastQuery) doSearch(lastQuery);
    else clear();
  }

  const onInput = () => {
    const q = input.value.trim();
    syncUrl(q);
    if (!q) { lastQuery = ''; clear(); return; }
    if (q !== lastQuery) { lastQuery = q; doSearch(q); }
  };

  form.addEventListener('submit', e => { e.preventDefault(); onInput(); });
  input.addEventListener('input', onInput);
  input.addEventListener('compositionend', onInput);
  window.addEventListener('popstate', handleQuery);

  handleQuery();
})();
