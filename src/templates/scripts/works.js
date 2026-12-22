(() => {
  'use strict';
  const grid = document.querySelector('.works-grid');
  if (!grid) return;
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
})();
