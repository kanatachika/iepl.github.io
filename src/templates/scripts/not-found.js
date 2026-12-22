(() => {
  'use strict';
  const input = document.getElementById('searchInput');
  if (!input) return;
  try {
    const wrongUrl = new URL(window.location.href);
    const keyword = decodeURIComponent(wrongUrl.pathname).split(/[\/|\-]+/).join(' ').trim();
    if (keyword) input.value = keyword;
  } catch {}
})();
