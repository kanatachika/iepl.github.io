# tachika (`iepl.github.io`)

`build.py` 用 Python 3.10+ 标准库把 `src/` 构建到 `dist/`，日常构建无需第三方 Python 依赖、npm 或字体 CDN。

## 本地构建与预览

在项目根执行（Linux/macOS 可把 `python` 换成 `python3`）：

```bash
python -B build.py --base-path / --output dist
python -m http.server 8765 --bind 127.0.0.1 --directory dist
```

访问 <http://127.0.0.1:8765/>。

- `--output`（默认 `dist`）会先清空再重建，勿指向 `.` 等非专用目录；相对路径均相对仓库根解析。
- 源码在 `src/`，部署产物是 `dist/`；仓库根的 `index.html`、`作品/` 等遗留 HTML 不是源码或部署入口。
- `http.server` 不套用 `_headers`/`_redirects` 和自定义 404 页；直接挂 `dist` 到根路径时请用 `--base-path /`。

Windows Git Bash 会把 `/` 开头的参数转成系统路径，构建须加前缀 `MSYS2_ARG_CONV_EXCL='*'`（PowerShell/CMD 不用）：
`MSYS2_ARG_CONV_EXCL='*' python -B build.py --base-path / --output dist`

## 部署

### GitHub Pages（`/iepl.github.io/` 子路径）

- 构建：`python -B build.py --base-path /iepl.github.io/ --output dist`（默认值即此；Git Bash 同样加 `MSYS2_ARG_CONV_EXCL='*'`）。
- `deploy-pages.yml` 在推送 `main`/`news-data` 或手动触发时运行：把 `news-data` 检出到 `.cache/news-data`，构建并发布 `dist/`。

### Cloudflare Pages（根路径 `/`）

- 构建命令 `python3 build.py --base-path / --output dist`，输出目录 `dist`。
- `_headers`、`_redirects` 自动拷入 `dist/`；旧 `/iepl.github.io/*` 链接由 `_redirects` 301 到根路径。
- 非默认域名时加 `--site-origin https://你的域名`（默认 `https://kanatachika.github.io`，影响 canonical/RSS/sitemap）。
- 在 Cloudflare 项目侧配置命令并自备新闻目录（仓库无 Cloudflare 部署工作流）。

## 数据流与页面交互

- **上游新闻**：`daily-news.yml` 定时（北京时间 08–22 点每 2 小时）或手动采集（需 Pillow/外网），将数据发到 orphan 分支 `news-data` 并触发 Pages 重建。
- **`--news-dir`**：默认 `.cache/news-data`，接收 `news-data` 快照（`edition.json`、`preview.json`、`media/`）。日常构建不联网采集。
- **来源与预览**：`<news-dir>/edition.json` 存在时选用 `--news-dir`（预览 `preview.json` 也只取同目录，缺失/无效则首页只留新闻入口）；否则回退 `p/daily-news/` 快照。
- **新闻配图**：`main` 内置快照未附 `media/`，页面直接显示文字与来源链接。完整配图来自 `news-data`；个别图片失效时保留该条正文。
- **刷新**：首页预览在构建时写入 HTML（前 4 条），改数据须重建部署；新闻页由浏览器读 `./edition.json`。
- **Advantage**：`sync-advantage-releases.yml` 更新 Release 缓存 `p/advantage/releases-cache.json` 并触发 Pages 重建。
- **文章统计**：仅 `"vercount": true` 的文章页带 `data-vercount`，延迟加载 Vercount 脚本；其他页面不请求。
- **欢迎信主动打开**：不自动弹出，需点击左侧社交栏信封图标，或访问带 `?intro=1` / `?envelope=1` 的地址。
- **延迟加载**：`ambient.js` 在 `load` 后页面可见且浏览器空闲时加载背景动效、粒子、看板娘与统计（新闻页只加载背景动效）。支持 `document.activeViewTransition` 的浏览器会等翻页完成再启动。开启省流或减少动态时跳过背景动效与粒子，看板娘默认收起。
- **空闲暂停**：背景动效、粒子与看板娘在滚动或页面隐藏时暂停。无输入 5 秒后停止连续绘制；用户主动触发的看板娘动作会播完。活动时目标帧率上限为 24 FPS。
- **翻页过渡**：支持跨文档 `@view-transition` 的浏览器分别处理正文、导航和背景。正文过渡无需等待壁纸。背景切换最多等 800 毫秒，超时后新壁纸加载完成再淡入。手机菜单在离开页面时收起，以免旧正文突然上移。浏览器从前进/后退缓存恢复页面时直接显示原内容，避免重播旧快照。开启 `prefers-reduced-motion` 后关闭翻页动画和持续装饰动效。
- **首屏样式**：主站与新闻页共用四季壁纸规则，按屏幕宽度和省流偏好选择图片。两个模板都须把样式表排在同步 `theme-init.js` 前，让浏览器在首次显示前读到过渡规则。
- **看板娘**：资源在 `live2d/`，来源、改动与授权说明见 `live2d/README.md`。

## 字体与可选重新分片

- `fonts/` 包含 Pinyon Script、IM Fell English、IM Fell English SC、霞鹜文楷分片及 OFL 许可。构建时为字体文件名加内容哈希，复制到 `dist/assets/fonts/`。
- 动态文本（`--font-live`）中文走系统字体、拉丁用自托管字体；其余界面用自托管字体加本机回退。
- 离线重分片（`tools/build_quill_fonts.py`）可选，日常构建与 CI 不用：
  1. 装可选依赖 `python -m pip install "fonttools[brotli]"`（或 `brotlicffi`），并先跑 `build.py` 生成 `dist/` 供提取字符。
  2. 运行 `python -B tools/build_quill_fonts.py --source-dir <目录>`；`<目录>` 需含霞鹜文楷 Regular/Medium TTF 及脚本要求的英文 WOFF2。
  3. 脚本改写 `fonts/lxgw-wenkai-*` 和 `src/styles/fonts.css`，完成后须重跑 `build.py`。

## 测试

Node 20+（无需 `npm install`；通配符需 shell 展开，PowerShell/CMD 请列具体文件）：

```bash
node --test tools/*.test.cjs
```

Python discover（全量含新闻测试，需 Pillow；只构建不需要）：

```bash
python -m pip install -r tools/requirements-news.txt
python -B -m unittest discover -s tools -p "test_*.py"
```

改样式后建议先构建再测（`test_css_hygiene.py` 读 `dist/`）。新闻与 Release 同步工作流只运行各自相关的测试，Pages 部署工作流直接构建发布。全量测试请在本地运行上述命令。
