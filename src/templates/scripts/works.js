(() => {
  'use strict';
  const grid = document.querySelector('.works-grid');
  if (!grid) return;

  const FALLBACK_WORKS_API = 'https://kanatachika.cloud.run/api/works';
  const BVID_RE = /^BV[0-9A-Za-z]{6,20}$/;

  function isSafeHttpsUrl(value) {
    if (typeof value !== 'string') return false;
    try {
      const u = new URL(value);
      return u.protocol === 'https:' && !u.username && !u.password && !u.port;
    } catch {
      return false;
    }
  }

  function buildWorkCard(item) {
    if (!item || !BVID_RE.test(item.bvid || '')) return null;
    if (!isSafeHttpsUrl(item.cover) || !isSafeHttpsUrl(item.url)) return null;

    const card = document.createElement('div');
    card.className = 'work-item';
    card.setAttribute('data-bvid', item.bvid);
    if (Number.isSafeInteger(item.pubdate) && item.pubdate > 0) {
      card.setAttribute('data-pubdate', String(item.pubdate));
    }

    const videoBox = document.createElement('div');
    videoBox.className = 'work-video';

    const img = document.createElement('img');
    img.className = 'work-cover';
    img.src = item.cover;
    img.alt = item.title || item.bvid;
    img.width = 480;
    img.height = 270;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';

    const playBtn = document.createElement('button');
    playBtn.className = 'work-play';
    playBtn.type = 'button';
    playBtn.setAttribute('aria-label', `播放：${item.title || item.bvid}`);

    const playIcon = document.createElement('span');
    playIcon.className = 'work-play-icon';
    playIcon.setAttribute('aria-hidden', 'true');

    const dur = document.createElement('span');
    dur.className = 'work-duration';
    dur.textContent = item.duration || '';

    playBtn.append(playIcon, dur);
    videoBox.append(img, playBtn);

    const meta = document.createElement('div');
    meta.className = 'work-meta';

    const link = document.createElement('a');
    link.className = 'work-title';
    link.href = item.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = item.title || item.bvid;

    const sub = document.createElement('div');
    sub.className = 'work-sub';
    const views = document.createElement('span');
    views.textContent = item.views || '';
    const date = document.createElement('span');
    date.textContent = item.date || '';
    sub.append(views, date);

    meta.append(link, sub);
    card.append(videoBox, meta);
    return card;
  }

  async function syncWorksOnStaticMirror() {
    const host = typeof window !== 'undefined' && window.location ? window.location.hostname : '';
    if (!host.endsWith('github.io')) return;
    try {
      const res = await fetch(FALLBACK_WORKS_API, {
        method: 'GET',
        cache: 'no-cache',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return;
      const data = await res.json();
      if (!data || !Array.isArray(data.items) || data.items.length === 0) return;
      // Preserve any currently playing iframe card if the user already started playback.
      if (grid.querySelector('iframe')) return;
      const frag = document.createDocumentFragment();
      let built = 0;
      for (const item of data.items) {
        const card = buildWorkCard(item);
        if (card) {
          frag.appendChild(card);
          built += 1;
        }
      }
      if (built > 0) grid.replaceChildren(frag);
    } catch {
      // Static build-time works stay intact when API is unreachable.
    }
  }

  grid.addEventListener('click', (event) => {
    const button = event.target.closest('.work-play');
    if (!button) return;
    const item = button.closest('.work-item');
    if (!item || item.querySelector('iframe')) return;
    const bvid = item.getAttribute('data-bvid');
    if (!bvid) return;
    const frame = document.createElement('iframe');
    frame.src =
      'https://player.bilibili.com/player.html?bvid=' +
      encodeURIComponent(bvid) +
      '&page=1&high_quality=1&danmaku=0&autoplay=1';
    frame.setAttribute('scrolling', 'no');
    frame.setAttribute('frameborder', '0');
    frame.setAttribute('allowfullscreen', 'true');
    const titleEl = item.querySelector('.work-title');
    frame.setAttribute('title', titleEl ? titleEl.textContent.trim() : bvid);
    button.remove();
    const host = item.querySelector('.work-video');
    if (host) host.appendChild(frame);
  });

  syncWorksOnStaticMirror();
})();
