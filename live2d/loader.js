// ambient.js runs this after load. Only the first expansion needs the Cubism runtime.
(() => {
  'use strict';
  if (!window.WebGL2RenderingContext) {
    document.body.classList.add('no-waifu');
    return;
  }
  const base = new URL('.', document.currentScript.src).pathname;
  const homePath = document.querySelector('meta[name="site-base"]')?.content || '/';
  const scripts = new Map();

  function script(file) {
    if (!scripts.has(file)) {
      scripts.set(file, new Promise((resolve, reject) => {
        const tag = document.createElement('script');
        tag.src = base + file;
        tag.onload = resolve;
        tag.onerror = () => {
          scripts.delete(file);
          tag.remove();
          reject(new Error(`Failed to load ${file}`));
        };
        document.head.appendChild(tag);
      }));
    }
    return scripts.get(file);
  }

  const style = new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = base + 'waifu.css';
    link.onload = resolve;
    link.onerror = reject;
    document.head.appendChild(link);
  });
  Promise.all([style, script('waifu-tips.js')]).then(() => {
    window.initWidget({
      homePath,
      waifuPath: base + 'waifu-tips.json',
      cdnPath: base + 'Resources/',
      async loadRuntime() {
        await script('Core/live2dcubismcore.js');
        await script('live2d-sdk.js');
      }
    });
  }).catch(() => document.body.classList.add('no-waifu'));
})();
