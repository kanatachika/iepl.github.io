const root = document.getElementById('guestbook-app');
const unconfigured = document.getElementById('guestbook-unconfigured');
const loading = document.getElementById('guestbook-loading');
const errorBox = document.getElementById('guestbook-error');
const retry = document.getElementById('guestbook-retry');
const mount = document.getElementById('waline');
let booting = false;

function ensureWalineStyle() {
  if (document.getElementById('waline-client-style')) return;
  const link = document.createElement('link');
  link.id = 'waline-client-style';
  link.rel = 'stylesheet';
  link.href = 'https://unpkg.com/@waline/client@v3/dist/waline.css';
  document.head.appendChild(link);
}

async function bootGuestbook() {
  if (!root || booting) return;
  const serverURL = (root.dataset.serverUrl || '').trim();
  if (!serverURL) {
    unconfigured.hidden = false;
    loading.hidden = true;
    errorBox.hidden = true;
    return;
  }

  booting = true;
  unconfigured.hidden = true;
  errorBox.hidden = true;
  loading.hidden = false;
  mount.replaceChildren();
  try {
    ensureWalineStyle();
    const { init } = await import('https://unpkg.com/@waline/client@v3/dist/waline.js');
    init({
      el: mount,
      serverURL,
      path: root.dataset.path,
      lang: 'zh-CN',
      dark: 'html[data-scheme="dark"]',
      login: 'disable',
      meta: ['nick'],
      requiredMeta: [],
      commentSorting: 'latest',
      pageSize: 10,
      wordLimit: [1, 500],
      emoji: false,
      imageUploader: false,
      search: false,
      reaction: false,
      noRss: true,
      turnstileKey: root.dataset.turnstileKey || undefined
    });
    loading.hidden = true;
  } catch (error) {
    console.error('Waline 客户端载入失败', error);
    loading.hidden = true;
    errorBox.hidden = false;
  } finally {
    booting = false;
  }
}

if (retry) retry.addEventListener('click', bootGuestbook);
bootGuestbook();
