# tachika (`iepl.github.io`)

Baroque Chiaroscuro × Western Mythology Renaissance static site built with pure Python 3 stdlib — zero npm, zero Hugo, zero CDN font bloat.

## Build

Requires Python 3.10+ (standard library only).

### GitHub Pages (project subpath `/iepl.github.io/`)

```bash
python3 build.py --base-path /iepl.github.io/ --output dist --news-dir .cache/news-data
```

### Cloudflare Pages (root domain `/`)

```bash
python3 build.py --base-path / --output dist --news-dir .cache/news-data
```

- **Build command**: `python3 build.py --base-path / --output dist --news-dir .cache/news-data`
- **Build output directory**: `dist`
- `_headers` and `_redirects` are copied automatically into `dist/`.

If `.cache/news-data/edition.json` is not present locally, `build.py` falls back to `p/daily-news/`.

## Directory Structure

- `build.py` — Pure stdlib static builder (SHA-256 content-hashed CSS/JS, HTML rendering, RSS, sitemap, search index).
- `src/templates/` — HTML layout shells, inline SVG icon/ornament sprite, and small page scripts (`works.js`, `guestbook.js`, `not-found.js`).
- `src/content/` — Extracted real posts and pages (`posts/`, `pages/`).
- `src/styles/` — Modular Vanilla CSS (`tokens.css`, `base.css`, `components.css`, `envelope.css`, `news.css`, `advantage.css`, `waifu.css`).
- `src/js/` — Zero-dependency runtime modules (`theme-init.js`, `season.js`, `sakura.js`, `renaissance-fx.js`, `envelope.js`, `news-preview.js`, `search.js`, `main-enhancers.js`).
- `src/assets/` — Optimized seasonal WebP wallpapers, avatars, article images, and favicons.
- `fonts/` — Self-hosted `.woff2` fonts (`Playfair Display`, `EB Garamond`, `Cinzel`), copied to `dist/assets/fonts/`.
- `live2d/` — Downsampled Live2D mascot runtime and idle/click-to-load `loader.js`.
- `tools/` — News collector, Advantage Vault sync script, and unit tests.
- `news-data` (orphan branch) — Decoupled daily news snapshot (`edition.json`, `preview.json`, `media/*.webp`).

## Tests

```bash
node --test tools/advantage-vault.test.cjs
node --test tools/daily-news-reader.test.cjs
python3 -B -m unittest discover -s tools -p 'test_*.py'
```

## Deploy

- **GitHub Pages**: `.github/workflows/deploy-pages.yml` checks out `main` and orphan branch `news-data`, builds into `dist/`, and deploys via `actions/deploy-pages`.
- **Daily News**: `.github/workflows/daily-news.yml` publishes text-only `edition.json` / `preview.json` and deduplicated WebP images to `news-data` without polluting `main`.
- **Advantage Vault**: `.github/workflows/sync-advantage-releases.yml` refreshes `p/advantage/releases-cache.json`.
