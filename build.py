#!/usr/bin/env python3
"""Pure Python 3 stdlib static site builder for tachika (iepl.github.io).

Builds the Renaissance Baroque redesign into `dist/` (or `--output`) with:
- Content-hashed CSS, JavaScript and fonts under `assets/`
- Dual subpath/root support via `--base-path /iepl.github.io/` or `--base-path /`
- Daily News preview and reader data from `--news-dir` (default `.cache/news-data`)
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import html
import json
import os
import re
import shutil
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote
import xml.etree.ElementTree as ET
from xml.sax.saxutils import escape as xml_escape

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "src"
TEMPLATES = SRC / "templates"
CONTENT = SRC / "content"
STYLES_DIR = SRC / "styles"
JS_DIR = SRC / "js"
TEMPLATE_SCRIPTS_DIR = TEMPLATES / "scripts"
ASSETS_DIR = SRC / "assets"
FONTS_DIR = ROOT / "fonts"
LIVE2D_DIR = ROOT / "live2d"

CSS_BUNDLES: dict[str, list[str]] = {
    "site": ["fonts.css", "tokens.css", "patterns.css", "base.css", "components.css", "envelope.css"],
    "news": ["fonts.css", "tokens.css", "patterns.css", "news.css", "envelope.css"],
    "advantage": ["fonts.css", "tokens.css", "patterns.css", "base.css", "components.css", "advantage.css", "envelope.css"],
    "waifu": ["waifu.css"],
}

NAV_ITEMS = [
    ("home", "主页", "", "icon-home"),
    ("news", "每日新闻", "p/daily-news/", "icon-news"),
    ("works", "作品", "作品/", "icon-works"),
    ("guestbook", "留言板", "p/guestbook/", "icon-guestbook"),
    ("advantage", "优势在我", "p/advantage/", "icon-vault"),
]


def normalize_base_path(value: str) -> str:
    v = value.strip()
    if not v or v == "/":
        return "/"
    if not v.startswith("/"):
        v = "/" + v
    if not v.endswith("/"):
        v += "/"
    return v


def encode_rel_url(path: str) -> str:
    if not path:
        return ""
    return quote(path, safe="/#%:@!$&'()*+,;=-._~")


def sha256_8(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()[:8]


def minify_css(css: str) -> str:
    """Safe stdlib CSS minifier that preserves strings, data URIs, and calc() operators."""
    out: list[str] = []
    i = 0
    n = len(css)
    in_str: str | None = None
    in_url = False

    while i < n:
        ch = css[i]
        if in_str:
            out.append(ch)
            if ch == "\\" and i + 1 < n:
                i += 1
                out.append(css[i])
            elif ch == in_str:
                in_str = None
            i += 1
            continue

        if ch in ("'", '"'):
            in_str = ch
            out.append(ch)
            i += 1
            continue

        if ch == "/" and i + 1 < n and css[i + 1] == "*":
            end = css.find("*/", i + 2)
            i = n if end == -1 else end + 2
            continue

        # Detect unquoted url(...) so data URIs remain untouched.
        if not in_url and ch in ("u", "U") and css[i : i + 4].lower() == "url(":
            in_url = True
            out.append(css[i : i + 4])
            i += 4
            continue

        if in_url:
            if ch in ("'", '"'):
                in_str = ch
                out.append(ch)
                i += 1
                continue
            out.append(ch)
            if ch == ")":
                in_url = False
            i += 1
            continue

        if ch.isspace():
            if out and out[-1] not in (" ", "{", "}", ";", ",", ">", "~"):
                # Keep space before '(' after keywords like `not (` / `and (` / `or (`,
                # and inside calc()/var()/min()/max()/clamp() around +/-.
                out.append(" ")
            i += 1
            continue

        if ch in ("{", "}", ";", ","):
            while out and out[-1] == " ":
                out.pop()
            out.append(ch)
            i += 1
            continue

        if ch == ":":
            out.append(":")
            i += 1
            while i < n and css[i].isspace():
                i += 1
            continue

        out.append(ch)
        i += 1

    text = "".join(out).strip()
    text = text.replace(";}", "}")
    return text


def strip_html_text(fragment: str) -> str:
    text = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", fragment, flags=re.S | re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    text = html.unescape(text)
    return re.sub(r"\s+", " ", text).strip()


def write_text(path: Path, content: str) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    data = content.encode("utf-8")
    path.write_bytes(data)
    return len(data)


def copy_hashed_asset(src: Path, dest_dir: Path, name: str, suffix: str) -> tuple[str, int, int]:
    raw = src.read_bytes()
    if suffix == ".js":
        raw = raw.replace(b"\r\n", b"\n")
    digest = sha256_8(raw)
    filename = f"{name}.{digest}{suffix}"
    dest = dest_dir / filename
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(raw)
    return filename, len(raw), len(gzip.compress(raw, compresslevel=9))


def render_template(template: str, mapping: dict[str, str]) -> str:
    result = template
    for key, val in mapping.items():
        result = result.replace("{{" + key + "}}", val)
    leftover = re.findall(r"\{\{[a-zA-Z0-9_]+\}\}", result)
    if leftover:
        raise ValueError(f"Unresolved template placeholders: {sorted(set(leftover))}")
    return result


CROWN_ORNAMENTS = (
    '<svg class="ren-orn-crown" viewBox="0 0 120 26" aria-hidden="true"><use href="#orn-crown-crest"/></svg>'
    '<svg class="ren-orn-vine ren-orn-vine--l" viewBox="0 0 88 48" aria-hidden="true"><use href="#orn-vine-left"/></svg>'
    '<svg class="ren-orn-vine ren-orn-vine--r" viewBox="0 0 88 48" aria-hidden="true"><use href="#orn-vine-right"/></svg>'
    '<svg class="ren-orn-corner ren-orn-corner--tl" viewBox="0 0 36 36" aria-hidden="true"><use href="#orn-filigree-corner"/></svg>'
    '<svg class="ren-orn-corner ren-orn-corner--tr" viewBox="0 0 36 36" aria-hidden="true"><use href="#orn-filigree-corner"/></svg>'
    '<svg class="ren-orn-corner ren-orn-corner--bl" viewBox="0 0 36 36" aria-hidden="true"><use href="#orn-filigree-corner"/></svg>'
    '<svg class="ren-orn-corner ren-orn-corner--br" viewBox="0 0 36 36" aria-hidden="true"><use href="#orn-filigree-corner"/></svg>'
)

CREST_ORNAMENTS = (
    '<svg class="ren-orn-end ren-orn-end--l" viewBox="0 0 28 32" aria-hidden="true"><use href="#orn-crest-end"/></svg>'
    '<svg class="ren-orn-end ren-orn-end--r" viewBox="0 0 28 32" aria-hidden="true"><use href="#orn-crest-end"/></svg>'
)


def load_merged_sprite() -> str:
    """Merge sprites.svg and ornaments.svg into a single hidden inline SVG sprite."""
    chunks: list[str] = []
    seen_ids: set[str] = set()
    for fname in ("sprites.svg", "ornaments.svg"):
        raw = (TEMPLATES / fname).read_text(encoding="utf-8").strip()
        m = re.search(r"<defs>\s*(.*?)\s*</defs>", raw, flags=re.S)
        if not m:
            raise ValueError(f"Missing <defs> block in {fname}")
        inner = m.group(1)
        for id_val in re.findall(r'\bid="([^"]+)"', inner):
            if id_val in seen_ids:
                raise ValueError(f"Duplicate SVG sprite id: {id_val!r} in {fname}")
            seen_ids.add(id_val)
        chunks.append(inner)
    merged = (
        '<svg xmlns="http://www.w3.org/2000/svg" class="ren-sprite" width="0" height="0" hidden="" aria-hidden="true">\n'
        "  <defs>\n" + "\n".join(chunks) + "\n  </defs>\n</svg>"
    )
    ET.fromstring(merged)
    return merged


def build_nav_html(base: str, active: str) -> str:
    rows: list[str] = []
    for key, label, rel_path, icon in NAV_ITEMS:
        href = f"{base}{encode_rel_url(rel_path)}"
        is_current = key == active
        cls = ' class="current"' if is_current else ""
        a_cls = "ren-crown" if is_current else "ren-crest"
        orn = CROWN_ORNAMENTS if is_current else CREST_ORNAMENTS
        aria = ' aria-current="page"' if is_current else ""
        rows.append(
            f'        <li{cls}>\n'
            f'          <a class="{a_cls}" href="{href}"{aria}>\n'
            f'            <svg width="20" height="20" aria-hidden="true"><use href="#{icon}"/></svg>\n'
            f'            <span class="ren-label">{html.escape(label)}</span>\n'
            f'            {orn}\n'
            f'          </a>\n'
            f'        </li>'
        )
    return "\n".join(rows)


def render_post_card(post: dict, base: str, index_label: str, is_lcp: bool = False) -> str:
    href = f"{base}{encode_rel_url(post['url_path'])}"
    cover = post.get("cover") or {}
    image_html = ""
    if cover.get("src"):
        src = f"{base}{encode_rel_url(cover['src'])}"
        srcset_tpl = cover.get("srcset", "")
        srcset = srcset_tpl.replace("{base}", base) if srcset_tpl else ""
        loading = "eager" if is_lcp else "lazy"
        fetchpriority = ' fetchpriority="high"' if is_lcp else ""
        srcset_attr = f' srcset="{srcset}" sizes="(max-width: 767px) 100vw, 760px"' if srcset else ""
        w = int(cover.get("width", 800))
        h = int(cover.get("height", 450))
        alt = html.escape(cover.get("alt", post["title"]))
        image_html = (
            f'      <div class="article-image">\n'
            f'        <a href="{href}">\n'
            f'          <img src="{src}"{srcset_attr} width="{w}" height="{h}" '
            f'loading="{loading}" decoding="async"{fetchpriority} alt="{alt}">\n'
            f'        </a>\n'
            f'      </div>\n'
        )

    cats_html = ""
    if post.get("categories"):
        cat_links = "\n".join(
            f'          <a class="ren-crest" href="{base}categories/{encode_rel_url(c)}/"><span class="ren-label">{html.escape(c)}</span></a>'
            for c in post["categories"]
        )
        cats_html = f'        <header class="article-category">\n{cat_links}\n        </header>\n'

    subtitle_html = ""
    if post.get("subtitle"):
        subtitle_html = f'          <h3 class="article-subtitle">{html.escape(post["subtitle"])}</h3>\n'

    return (
        f'  <article class="has-image" data-index="{index_label}">\n'
        f'    <header class="article-header">\n'
        f'{image_html}'
        f'      <div class="article-details">\n'
        f'{cats_html}'
        f'        <div class="article-title-wrapper">\n'
        f'          <h2 class="article-title"><a href="{href}">{html.escape(post["title"])}</a></h2>\n'
        f'{subtitle_html}'
        f'        </div>\n'
        f'        <footer class="article-time">\n'
        f'          <div>\n'
        f'            <svg width="16" height="16" aria-hidden="true"><use href="#icon-calendar"/></svg>\n'
        f'            <time class="article-time--published" datetime="{html.escape(post["date"])}">{html.escape(post["display_date"])}</time>\n'
        f'          </div>\n'
        f'        </footer>\n'
        f'      </div>\n'
        f'    </header>\n'
        f'  </article>'
    )


def render_compact_post(post: dict, base: str) -> str:
    href = f"{base}{encode_rel_url(post['url_path'])}"
    cover = post.get("cover") or {}
    thumb_html = ""
    if cover.get("src"):
        src = f"{base}{encode_rel_url(cover['src'])}"
        w = int(cover.get("width", 480))
        h = int(cover.get("height", 270))
        alt = html.escape(cover.get("alt", post["title"]))
        thumb_html = (
            f'      <div class="article-image">\n'
            f'        <img src="{src}" width="{w}" height="{h}" loading="lazy" decoding="async" alt="{alt}">\n'
            f'      </div>\n'
        )
    return (
        f'    <article>\n'
        f'      <a href="{href}">\n'
        f'        <div class="article-details">\n'
        f'          <h2 class="article-title">{html.escape(post["title"])}</h2>\n'
        f'          <footer class="article-time">\n'
        f'            <time datetime="{html.escape(post["date"])}">{html.escape(post["display_date"])}</time>\n'
        f'          </footer>\n'
        f'        </div>\n'
        f'{thumb_html}'
        f'      </a>\n'
        f'    </article>'
    )


def render_right_sidebar_home(base: str, posts: list[dict], categories: dict[str, list[dict]]) -> str:
    year_counts: dict[str, int] = {}
    for p in posts:
        y = p["year"]
        year_counts[y] = year_counts.get(y, 0) + 1
    archive_rows = "\n".join(
        f'            <div class="archives-year codex-row">\n'
        f'              <a href="{base}archives/#{y}">\n'
        f'                <span class="year">{y}</span>\n'
        f'                <span class="codex-leader" aria-hidden="true"></span>\n'
        f'                <span class="count">{cnt}</span>\n'
        f'              </a>\n'
        f'            </div>'
        for y, cnt in sorted(year_counts.items(), reverse=True)
    )
    cat_links = "\n".join(
        f'            <a href="{base}categories/{encode_rel_url(cat)}/" class="font_size_1 ren-crest"><span class="ren-label">{html.escape(cat)} ({len(items)})</span></a>'
        for cat, items in categories.items()
    )
    return (
        f'    <aside class="sidebar right-sidebar sticky">\n'
        f'      <div class="codex-panel">\n'
        f'        <form action="{base}search/" class="search-form widget codex-search">\n'
        f'          <div class="codex-head">\n'
        f'            <span class="codex-icon" aria-hidden="true"><svg width="16" height="16"><use href="#icon-search"/></svg></span>\n'
        f'            <label for="sidebar-search" class="codex-title">搜索</label>\n'
        f'          </div>\n'
        f'          <div class="codex-search-row">\n'
        f'            <input id="sidebar-search" name="keyword" required placeholder="输入关键词…">\n'
        f'            <button type="submit" title="搜索" aria-label="搜索" class="ren-crest">\n'
        f'              <svg width="16" height="16" aria-hidden="true"><use href="#icon-search"/></svg>\n'
        f'            </button>\n'
        f'          </div>\n'
        f'        </form>\n'
        f'        <section class="widget archives codex-section">\n'
        f'          <div class="codex-head">\n'
        f'            <span class="widget-icon codex-icon" aria-hidden="true"><svg width="16" height="16"><use href="#icon-archive"/></svg></span>\n'
        f'            <h2 class="widget-title section-title codex-title">归档</h2>\n'
        f'          </div>\n'
        f'          <div class="widget-archive--list codex-index">\n{archive_rows}\n          </div>\n'
        f'        </section>\n'
        f'        <section class="widget tagCloud codex-section">\n'
        f'          <div class="codex-head">\n'
        f'            <span class="widget-icon codex-icon" aria-hidden="true"><svg width="16" height="16"><use href="#icon-tag"/></svg></span>\n'
        f'            <h2 class="widget-title section-title codex-title">分类</h2>\n'
        f'          </div>\n'
        f'          <div class="tagCloud-tags codex-chips">\n{cat_links}\n          </div>\n'
        f'        </section>\n'
        f'      </div>\n'
        f'    </aside>'
    )


def render_right_sidebar_toc(toc_html: str) -> str:
    if not toc_html:
        return ""
    return (
        f'    <aside class="sidebar right-sidebar sticky">\n'
        f'      <div class="codex-panel">\n'
        f'        <section class="widget archives codex-section">\n'
        f'          <div class="codex-head">\n'
        f'            <span class="widget-icon codex-icon" aria-hidden="true"><svg width="16" height="16"><use href="#icon-toc"/></svg></span>\n'
        f'            <h2 class="widget-title section-title codex-title">目录</h2>\n'
        f'          </div>\n'
        f'          <div class="widget--toc">\n            {toc_html}\n          </div>\n'
        f'        </section>\n'
        f'      </div>\n'
        f'    </aside>'
    )


def render_oracle_scroll(base: str, preview: Path) -> str:
    """The preview and the reader are deployed together. Reserve their final layout in HTML."""
    news_href = f"{base}p/daily-news/"
    date_line = ""
    body = ""
    try:
        data = json.loads(preview.read_text(encoding="utf-8"))
        updated = datetime.fromisoformat(data["updated"].replace("Z", "+00:00"))
        if updated.tzinfo is None or not isinstance(data["items"], list):
            raise ValueError("Invalid preview")
        local = updated.astimezone(timezone(timedelta(hours=8)))
        if data["date"] != local.date().isoformat():
            raise ValueError("Mismatched preview date")

        def item_html(item: dict, lead: bool) -> str:
            def text(key: str) -> str:
                value = item[key]
                if not isinstance(value, str) or not value.strip():
                    raise ValueError(f"Invalid preview {key}")
                # Headlines are external text, including any literal template delimiters.
                return html.escape(value.strip()).replace("{", "&#123;")

            tag = f'<span class="oracle-scroll__tag">{text("region")}</span>'
            source = f'<span class="oracle-scroll__source">{text("source")}</span>'
            title = text("title")
            if lead:
                return (
                    f'<a class="oracle-scroll__lead" href="{news_href}">'
                    f'<div class="oracle-scroll__lead-meta">{tag}{source}</div>'
                    f'<strong class="oracle-scroll__lead-title">{title}</strong></a>'
                )
            return (
                f'<li><a href="{news_href}">{tag}'
                f'<span class="oracle-scroll__headline">{title}</span>{source}</a></li>'
            )

        first, *rest = data["items"][:4]
        body = (
            f'<div class="oracle-scroll__body">{item_html(first, True)}'
            f'<ul class="oracle-scroll__list">{"".join(item_html(row, False) for row in rest)}</ul></div>'
        )
        date_line = (
            f'<time class="oracle-scroll__date" datetime="{local.isoformat()}">'
            f'{local:%Y-%m-%d · %H:%M} 更新</time>'
        )
    except (OSError, ValueError, KeyError, TypeError, AttributeError, OverflowError) as exc:
        print(f"Skipping news preview ({exc}); keeping reader link", file=sys.stderr)

    return (
        f'  <section class="oracle-scroll" aria-labelledby="oracle-scroll-title">\n'
        f'    <div class="oracle-scroll__head">\n'
        f'      <span id="oracle-scroll-title" class="oracle-scroll__badge">ORACULUM · 神谕日报</span>\n'
        f'      {date_line}\n'
        f'    </div>\n'
        f'    {body}\n'
        f'    <div class="oracle-scroll__foot">\n'
        f'      <a class="oracle-scroll__cta ren-btn ren-crown" href="{news_href}"><span class="ren-label">阅读每日速报 →</span>{CROWN_ORNAMENTS}</a>\n'
        f'    </div>\n'
        f'  </section>'
    )


def load_posts() -> list[dict]:
    posts: list[dict] = []
    for meta_file in sorted((CONTENT / "posts").glob("*.json")):
        meta = json.loads(meta_file.read_text(encoding="utf-8"))
        body_file = CONTENT / "posts" / meta["body_file"]
        meta["body_html"] = body_file.read_text(encoding="utf-8")
        posts.append(meta)
    posts.sort(key=lambda p: p["date"], reverse=True)
    return posts


def build_rss(posts: list[dict], site_origin: str, base: str) -> str:
    site_url = f"{site_origin}{base}"
    last_date = posts[0]["rfc822_date"] if posts else "Mon, 01 Jan 2026 00:00:00 +0000"
    items: list[str] = []
    for p in posts:
        link = f"{site_url}{encode_rel_url(p['url_path'])}"
        desc_body = p["body_html"].replace("{{base}}", site_url)
        items.append(
            f"    <item>\n"
            f"      <title>{xml_escape(p['title'])}</title>\n"
            f"      <link>{xml_escape(link)}</link>\n"
            f"      <pubDate>{xml_escape(p['rfc822_date'])}</pubDate>\n"
            f"      <guid>{xml_escape(link)}</guid>\n"
            f"      <description>{xml_escape(desc_body)}</description>\n"
            f"    </item>"
        )
    return (
        '<?xml version="1.0" encoding="utf-8" standalone="yes"?>\n'
        '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">\n'
        '  <channel>\n'
        '    <title>tachika</title>\n'
        f'    <link>{xml_escape(site_url)}</link>\n'
        '    <description>来点有意思的 · tachika</description>\n'
        '    <language>zh-CN</language>\n'
        '    <copyright>立川-TA</copyright>\n'
        f'    <lastBuildDate>{xml_escape(last_date)}</lastBuildDate>\n'
        f'    <atom:link href="{xml_escape(site_url)}index.xml" rel="self" type="application/rss+xml" />\n'
        + "\n".join(items)
        + "\n  </channel>\n</rss>\n"
    )


def build_sitemap(urls: list[tuple[str, str]], site_origin: str, base: str) -> str:
    site_url = f"{site_origin}{base}"
    entries = []
    for rel_path, lastmod in urls:
        loc = f"{site_url}{encode_rel_url(rel_path)}"
        if not loc.endswith("/"):
            raise ValueError(f"Sitemap URL must end with trailing slash: {loc}")
        lm_tag = f"\n    <lastmod>{xml_escape(lastmod)}</lastmod>" if lastmod else ""
        entries.append(f"  <url>\n    <loc>{xml_escape(loc)}</loc>{lm_tag}\n  </url>")
    return (
        '<?xml version="1.0" encoding="utf-8" standalone="yes"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        + "\n".join(entries)
        + "\n</urlset>\n"
    )


def build_site(base_path: str, output_dir: Path, news_dir: Path, site_origin: str) -> dict:
    base = normalize_base_path(base_path)
    origin = site_origin.rstrip("/")
    canonical_root = f"{origin}{base}"

    # Check the stylesheet and script inputs before clearing the output directory.
    for bundle_files in CSS_BUNDLES.values():
        for fname in bundle_files:
            if not (STYLES_DIR / fname).exists():
                raise FileNotFoundError(f"Missing CSS source: {STYLES_DIR / fname}")

    required_js = [
        "theme-init.js",
        "season-anchors.js",
        "living-backdrop.js",
        "season.js",
        "sakura.js",
        "renaissance-fx.js",
        "envelope.js",
        "ambient.js",
        "search.js",
        "main-enhancers.js",
    ]
    for fname in required_js:
        if not (JS_DIR / fname).exists():
            raise FileNotFoundError(f"Missing JS source: {JS_DIR / fname}")

    if output_dir.exists():
        shutil.rmtree(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    css_out = output_dir / "assets" / "css"
    js_out = output_dir / "assets" / "js"
    fonts_out = output_dir / "assets" / "fonts"
    manifest: dict[str, dict] = {"css": {}, "js": {}, "pages": {}}

    # Fonts share the immutable /assets/ cache policy. Resolve their names before hashing CSS.
    font_names = {}
    fonts_out.mkdir(parents=True, exist_ok=True)
    for font in sorted(FONTS_DIR.glob("*.woff2")):
        raw = font.read_bytes()
        if not raw.startswith(b"wOF2"):
            raise ValueError(f"Expected WOFF2 data in {font.name}")
        name = f"{font.stem}.{sha256_8(raw)}.woff2"
        (fonts_out / name).write_bytes(raw)
        font_names[font.name] = name
    for license_file in FONTS_DIR.glob("OFL-*.txt"):
        shutil.copy2(license_file, fonts_out / license_file.name)

    # Resolve font URLs before minifying and hashing each CSS bundle.
    css_hrefs: dict[str, str] = {}
    for bundle, parts in CSS_BUNDLES.items():
        combined = "\n".join((STYLES_DIR / p).read_text(encoding="utf-8") for p in parts)
        combined = re.sub(r"(?<=\.\./fonts/)[\w.-]+\.woff2", lambda m: font_names[m[0]], combined)
        minified = minify_css(combined).encode("utf-8")
        digest = sha256_8(minified)
        fname = f"{bundle}.{digest}.css"
        (css_out / fname).parent.mkdir(parents=True, exist_ok=True)
        (css_out / fname).write_bytes(minified)
        css_hrefs[bundle] = fname
        manifest["css"][fname] = {
            "raw": len(minified),
            "gz": len(gzip.compress(minified, compresslevel=9)),
        }

    # Hash scripts from src/js/ and src/templates/scripts/.
    js_hrefs: dict[str, str] = {}
    for src_dir in (JS_DIR, TEMPLATE_SCRIPTS_DIR):
        for js_file in sorted(src_dir.glob("*.js")):
            hashed, raw_len, gz_len = copy_hashed_asset(js_file, js_out, js_file.stem, ".js")
            js_hrefs[js_file.stem] = hashed
            manifest["js"][hashed] = {"raw": raw_len, "gz": gz_len}

    # Copy optimized visual assets & favicons
    season_src = ASSETS_DIR / "season"
    if season_src.exists():
        shutil.copytree(season_src, output_dir / "assets" / "season", dirs_exist_ok=True)
    img_src = ASSETS_DIR / "img"
    if img_src.exists():
        shutil.copytree(img_src, output_dir / "assets" / "img", dirs_exist_ok=True)
    for fav in ("favicon.svg", "favicon.ico"):
        cand = ASSETS_DIR / fav
        if cand.exists():
            shutil.copy2(cand, output_dir / fav)
        elif (ROOT / fav).exists():
            shutil.copy2(ROOT / fav, output_dir / fav)

    # Copy the Live2D runtime. The widget stylesheet comes from src/styles/.
    l2d_out = output_dir / "live2d"
    for item in LIVE2D_DIR.rglob("*"):
        if item.is_dir():
            continue
        rel = item.relative_to(LIVE2D_DIR)
        if item.name == "README.md" or item.name.endswith(".cdi3.json") or rel.as_posix() == "waifu.css":
            continue
        dest = l2d_out / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(item, dest)
    # Place newly built waifu.css cleanly where live2d/loader.js expects it
    (l2d_out / "waifu.css").write_bytes((css_out / css_hrefs["waifu"]).read_bytes())

    # Copy Cloudflare Pages config (_headers, _redirects)
    for cfg in ("_headers", "_redirects"):
        if (ROOT / cfg).exists():
            shutil.copy2(ROOT / cfg, output_dir / cfg)

    # Copy p/daily-news/ scripts & decoupled news-data payload
    dn_out = output_dir / "p" / "daily-news"
    dn_out.mkdir(parents=True, exist_ok=True)
    for js_name in ("edition.js", "reader-ui.js"):
        shutil.copy2(ROOT / "p" / "daily-news" / js_name, dn_out / js_name)

    # Keep reader and homepage on the same snapshot even when a preview is missing.
    news_src = news_dir if (news_dir / "edition.json").is_file() else (ROOT / "p" / "daily-news")
    for json_name in ("edition.json", "preview.json"):
        src_j = news_src / json_name
        if src_j.is_file():
            shutil.copy2(src_j, dn_out / json_name)
    media_src = news_src / "media"
    if media_src.is_dir():
        media_out = dn_out / "media"
        media_out.mkdir(parents=True, exist_ok=True)
        for webp in sorted(media_src.glob("*.webp")):
            shutil.copy2(webp, media_out / webp.name)

    # Copy p/advantage/ runtime & local snapshot files
    adv_out = output_dir / "p" / "advantage"
    adv_out.mkdir(parents=True, exist_ok=True)
    for name in ("advantage.js", "files.json", "releases-cache.json"):
        src_f = ROOT / "p" / "advantage" / name
        if src_f.exists():
            shutil.copy2(src_f, adv_out / name)

    # Load templates & content
    base_tpl = (TEMPLATES / "base.html").read_text(encoding="utf-8")
    dn_tpl = (TEMPLATES / "daily-news.html").read_text(encoding="utf-8")
    sprites_svg = load_merged_sprite()

    posts = load_posts()
    categories: dict[str, list[dict]] = {}
    for p in posts:
        for cat in p.get("categories", []):
            categories.setdefault(cat, []).append(p)

    def write_page(
        rel_out: str,
        *,
        page_title: str,
        description: str,
        canonical_rel: str,
        active_nav: str,
        main_html: str,
        body_class: str = "",
        og_type: str = "website",
        extra_meta: str = "",
        right_sidebar_html: str = "",
        css_bundle: str = "site",
        extra_scripts: str = "",
        vercount: bool = False,
    ) -> None:
        html_out = render_template(
            base_tpl,
            {
                "base": base,
                "base_path": base,
                "page_title": html.escape(page_title),
                "og_title": html.escape(page_title),
                "description": html.escape(description),
                "canonical": f"{canonical_root}{encode_rel_url(canonical_rel)}",
                "og_type": og_type,
                "extra_meta": extra_meta,
                "css_href": f"{base}assets/css/{css_hrefs[css_bundle]}",
                "js_theme_init": f"{base}assets/js/{js_hrefs['theme-init']}",
                "js_ambient": f"{base}assets/js/{js_hrefs['ambient']}",
                "vercount": " data-vercount" if vercount else "",
                "js_season_anchors": f"{base}assets/js/{js_hrefs['season-anchors']}",
                "js_living_backdrop": f"{base}assets/js/{js_hrefs['living-backdrop']}",
                "js_season": f"{base}assets/js/{js_hrefs['season']}",
                "js_sakura": f"{base}assets/js/{js_hrefs['sakura']}",
                "js_fx": f"{base}assets/js/{js_hrefs['renaissance-fx']}",
                "js_envelope": f"{base}assets/js/{js_hrefs['envelope']}",
                "js_main": f"{base}assets/js/{js_hrefs['main-enhancers']}",
                "body_class": body_class,
                "sprites_svg": sprites_svg,
                "crown_ornaments": CROWN_ORNAMENTS,
                "crest_ornaments": CREST_ORNAMENTS,
                "nav_items_html": build_nav_html(base, active_nav),
                "right_sidebar_html": right_sidebar_html,
                "main_html": main_html,
                "extra_scripts": extra_scripts,
            },
        )
        size = write_text(output_dir / rel_out, html_out)
        manifest["pages"][rel_out] = {"raw": size, "gz": len(gzip.compress(html_out.encode("utf-8"), 9))}

    # Homepage
    lcp_preload = ""
    if posts and posts[0].get("cover", {}).get("src"):
        c0 = posts[0]["cover"]
        srcset0 = c0.get("srcset", "").replace("{base}", base)
        if srcset0:
            lcp_preload = (
                f'\n  <link rel="preload" as="image" href="{base}{encode_rel_url(c0["src"])}" '
                f'imagesrcset="{srcset0}" imagesizes="(max-width: 767px) 100vw, 760px" fetchpriority="high">'
            )
    cards = [
        render_post_card(p, base, f"{idx:02d}", is_lcp=(idx == 1))
        for idx, p in enumerate(posts, start=1)
    ]
    home_main = (
        f'{render_oracle_scroll(base, dn_out / "preview.json")}\n'
        f'  <section class="article-list">\n' + "\n".join(cards) + "\n  </section>"
    )
    write_page(
        "index.html",
        page_title="tachika",
        description="来点有意思的 · tachika 典藏手卷",
        canonical_rel="",
        active_nav="home",
        main_html=home_main,
        right_sidebar_html=render_right_sidebar_home(base, posts, categories),
        extra_meta=lcp_preload,
    )

    # Only articles with vercount enabled request the optional counter.
    for idx, p in enumerate(posts, start=1):
        href = f"{base}{encode_rel_url(p['url_path'])}"
        cover = p.get("cover") or {}
        extra_meta = ""
        image_html = ""
        if cover.get("src"):
            og_img = f"{canonical_root}{encode_rel_url(cover.get('src_lg') or cover['src'])}"
            extra_meta = (
                f'\n  <meta property="article:published_time" content="{html.escape(p["date"])}">'
                f'\n  <meta property="og:image" content="{og_img}">'
                f'\n  <meta name="twitter:card" content="summary_large_image">'
                f'\n  <meta name="twitter:image" content="{og_img}">'
            )
            srcset = cover.get("srcset", "").replace("{base}", base)
            srcset_attr = f' srcset="{srcset}" sizes="(max-width: 767px) 100vw, 820px"' if srcset else ""
            image_html = (
                f'      <div class="article-image">\n'
                f'        <img src="{base}{encode_rel_url(cover.get("src_lg") or cover["src"])}"{srcset_attr} '
                f'width="{int(cover.get("width", 1200))}" height="{int(cover.get("height", 800))}" '
                f'loading="eager" decoding="async" fetchpriority="high" alt="{html.escape(cover.get("alt", p["title"]))}">\n'
                f'      </div>\n'
            )
        cats_html = ""
        if p.get("categories"):
            cat_links = "\n".join(
                f'          <a class="ren-crest" href="{base}categories/{encode_rel_url(c)}/"><span class="ren-label">{html.escape(c)}</span></a>'
                for c in p["categories"]
            )
            cats_html = f'        <header class="article-category">\n{cat_links}\n        </header>\n'
        subtitle_html = (
            f'          <h3 class="article-subtitle">{html.escape(p["subtitle"])}</h3>\n'
            if p.get("subtitle")
            else ""
        )
        article_body = p["body_html"].replace("{{base}}", base)
        article_main = (
            f'  <article class="has-image main-article" data-index="{idx:02d}">\n'
            f'    <header class="article-header">\n'
            f'{image_html}'
            f'      <div class="article-details">\n'
            f'{cats_html}'
            f'        <div class="article-title-wrapper">\n'
            f'          <h2 class="article-title"><a href="{href}">{html.escape(p["title"])}</a></h2>\n'
            f'{subtitle_html}'
            f'        </div>\n'
            f'        <footer class="article-time">\n'
            f'          <div>\n'
            f'            <svg width="16" height="16" aria-hidden="true"><use href="#icon-calendar"/></svg>\n'
            f'            <time class="article-time--published" datetime="{html.escape(p["date"])}">{html.escape(p["display_date"])}</time>\n'
            f'          </div>\n'
            f'        </footer>\n'
            f'      </div>\n'
            f'    </header>\n'
            f'    <section class="article-content">\n{article_body}\n    </section>\n'
            f'    <footer class="article-footer"></footer>\n'
            f'  </article>'
        )
        write_page(
            f"{p['url_path']}index.html",
            page_title=f"{p['title']} · tachika",
            description=p["description"],
            canonical_rel=p["url_path"],
            active_nav="",
            body_class="article-page",
            og_type="article",
            extra_meta=extra_meta,
            right_sidebar_html=render_right_sidebar_toc(p.get("toc_html", "")),
            main_html=article_main,
            vercount=p.get("vercount", False),
        )

    # p/tachika/
    tk = json.loads((CONTENT / "pages" / "tachika.json").read_text(encoding="utf-8"))
    tk_body = (CONTENT / "pages" / tk["body_file"]).read_text(encoding="utf-8")
    tk_main = (
        f'  <article class="main-article">\n'
        f'    <header class="article-header">\n'
        f'      <div class="article-details">\n'
        f'        <div class="article-title-wrapper">\n'
        f'          <h2 class="article-title"><a href="{base}p/tachika/">{html.escape(tk["title"])}</a></h2>\n'
        f'        </div>\n'
        f'        <footer class="article-time">\n'
        f'          <div><svg width="16" height="16" aria-hidden="true"><use href="#icon-calendar"/></svg>'
        f'<time class="article-time--published" datetime="{html.escape(tk["date"])}">{html.escape(tk["display_date"])}</time></div>\n'
        f'          <div><svg width="16" height="16" aria-hidden="true"><use href="#icon-clock"/></svg>'
        f'<time class="article-time--reading">{html.escape(tk["reading_time"])}</time></div>\n'
        f'        </footer>\n'
        f'      </div>\n'
        f'    </header>\n'
        f'    <section class="article-content">\n{tk_body}\n    </section>\n'
        f'    <footer class="article-footer"></footer>\n'
        f'  </article>'
    )
    write_page(
        "p/tachika/index.html",
        page_title="Tachika · tachika",
        description=tk["description"],
        canonical_rel="p/tachika/",
        active_nav="",
        body_class="article-page",
        og_type="article",
        right_sidebar_html=render_right_sidebar_toc(tk.get("toc_html", "")),
        main_html=tk_main,
    )

    # 作品/ (all 42 Bilibili works with @480w_270h_1c.webp)
    wk_data = json.loads((CONTENT / "pages" / "works.json").read_text(encoding="utf-8"))
    work_cards = []
    for item in wk_data["items"]:
        pub_attr = f' data-pubdate="{int(item["pubdate"])}"' if "pubdate" in item else ""
        t_esc = html.escape(item["title"])
        work_cards.append(
            f'      <div class="work-item" data-bvid="{html.escape(item["bvid"])}"{pub_attr}>\n'
            f'        <div class="work-video">\n'
            f'          <img class="work-cover" src="{html.escape(item["cover"])}" alt="{t_esc}" '
            f'width="480" height="270" loading="lazy" decoding="async" referrerpolicy="no-referrer">\n'
            f'          <button class="work-play" type="button" aria-label="播放：{t_esc}">\n'
            f'            <span class="work-play-icon" aria-hidden="true"></span>\n'
            f'            <span class="work-duration">{html.escape(item["duration"])}</span>\n'
            f'          </button>\n'
            f'        </div>\n'
            f'        <div class="work-meta">\n'
            f'          <a class="work-title" href="{html.escape(item["url"])}" target="_blank" rel="noopener noreferrer">{t_esc}</a>\n'
            f'          <div class="work-sub">\n'
            f'            <span>{html.escape(item["views"])}</span>\n'
            f'            <span>{html.escape(item["date"])}</span>\n'
            f'          </div>\n'
            f'        </div>\n'
            f'      </div>'
        )
    works_main = (
        f'  <article class="main-article">\n'
        f'    <header class="article-header">\n'
        f'      <div class="article-details">\n'
        f'        <div class="article-title-wrapper">\n'
        f'          <h2 class="article-title"><a href="{base}{encode_rel_url("作品/")}">作品</a></h2>\n'
        f'        </div>\n'
        f'      </div>\n'
        f'    </header>\n'
        f'    <section class="article-content works-content">\n'
        f'      <p class="works-intro">{html.escape(wk_data["intro"])}</p>\n'
        f'      <div class="works-grid">\n' + "\n".join(work_cards) + "\n      </div>\n"
        f'    </section>\n'
        f'    <footer class="article-footer"></footer>\n'
        f'  </article>'
    )
    write_page(
        "作品/index.html",
        page_title="作品 · tachika",
        description=wk_data["description"],
        canonical_rel="作品/",
        active_nav="works",
        body_class="article-page works-page",
        main_html=works_main,
        extra_scripts=f'<script src="{base}assets/js/{js_hrefs["works"]}" defer></script>',
    )

    # p/guestbook/ (Waline preserved, ZERO PhotoSwipe/Lato/node-vibrant)
    gb_body = (CONTENT / "pages" / "guestbook.body.html").read_text(encoding="utf-8").replace(
        'class="guestbook-submit" type="submit" disabled>寄出纸片</button>',
        f'class="guestbook-submit ren-crown" type="submit" disabled><span class="ren-label">寄出纸片</span>{CROWN_ORNAMENTS}</button>',
    )
    gb_main = (
        f'  <article class="main-article guestbook-article">\n'
        f'    <header class="article-header">\n'
        f'      <div class="article-details">\n'
        f'        <div class="article-title-wrapper">\n'
        f'          <h2 class="article-title"><a href="{base}p/guestbook/">二十四小时的纸片</a></h2>\n'
        f'          <h3 class="article-subtitle">阅后到期 · 留言板</h3>\n'
        f'        </div>\n'
        f'      </div>\n'
        f'    </header>\n'
        f'    <section class="article-content guestbook-content">\n{gb_body}\n    </section>\n'
        f'    <footer class="article-footer"></footer>\n'
        f'  </article>'
    )
    write_page(
        "p/guestbook/index.html",
        page_title="二十四小时的纸片 · 留言板",
        description="二十四小时的纸片：匿名留言自服务端发布时间起满 24 小时后不再公开。",
        canonical_rel="p/guestbook/",
        active_nav="guestbook",
        body_class="article-page guestbook-page",
        og_type="article",
        main_html=gb_main,
        extra_scripts=f'<script type="module" src="{base}assets/js/{js_hrefs["guestbook"]}"></script>',
    )

    # p/advantage/ (unified Renaissance shell + advantage CSS bundle + advantage.js)
    adv_body = (CONTENT / "pages" / "advantage.body.html").read_text(encoding="utf-8").replace(
        'id="vault-repo-releases-link" class="advantage-btn-link"',
        'id="vault-repo-releases-link" class="advantage-btn-link ren-crest"',
    ).replace(
        'id="vault-refresh" class="advantage-pill-btn"',
        'id="vault-refresh" class="advantage-pill-btn ren-crest"',
    ).replace(
        'id="vault-retry" class="advantage-pill-btn"',
        'id="vault-retry" class="advantage-pill-btn ren-crest"',
    )
    adv_main = (
        f'  <article class="main-article advantage-article">\n'
        f'    <header class="article-header">\n'
        f'      <div class="article-details">\n'
        f'        <div class="article-title-wrapper">\n'
        f'          <h2 class="article-title"><a href="{base}p/advantage/">优势在我</a></h2>\n'
        f'          <h3 class="article-subtitle">归档藏阁 · ZIP 直链下载</h3>\n'
        f'        </div>\n'
        f'      </div>\n'
        f'    </header>\n'
        f'    <section class="article-content advantage-content">\n{adv_body}\n    </section>\n'
        f'    <footer class="article-footer"></footer>\n'
        f'  </article>'
    )
    write_page(
        "p/advantage/index.html",
        page_title="优势在我 · 归档藏阁",
        description="优势在我：大体积 ZIP 压缩包归档与直链下载，支持 2 GB 以内文件直链取用与 SHA-256 校验。",
        canonical_rel="p/advantage/",
        active_nav="advantage",
        body_class="article-page advantage-page",
        og_type="article",
        css_bundle="advantage",
        main_html=adv_main,
        extra_scripts='<script src="./advantage.js" defer></script>',
    )

    # p/daily-news/ (standalone CSP-strict reader, relative paths for universal same-origin)
    dn_html = render_template(
        dn_tpl,
        {
            "base_path": base,
            "css_href": f"../../assets/css/{css_hrefs['news']}",
            "news_media": "" if any((dn_out / "media").glob("*.webp")) else " data-text-only",
            "js_theme_init": f"../../assets/js/{js_hrefs['theme-init']}",
            "js_ambient": f"../../assets/js/{js_hrefs['ambient']}",
            "js_season_anchors": f"../../assets/js/{js_hrefs['season-anchors']}",
            "js_living_backdrop": f"../../assets/js/{js_hrefs['living-backdrop']}",
            "js_envelope": f"../../assets/js/{js_hrefs['envelope']}",
            "js_fx": f"../../assets/js/{js_hrefs['renaissance-fx']}",
            "sprites_svg": sprites_svg,
            "crown_ornaments": CROWN_ORNAMENTS,
            "crest_ornaments": CREST_ORNAMENTS,
        },
    )
    dn_size = write_text(dn_out / "index.html", dn_html)
    manifest["pages"]["p/daily-news/index.html"] = {
        "raw": dn_size,
        "gz": len(gzip.compress(dn_html.encode("utf-8"), 9)),
    }

    # Group articles by publication year.
    year_groups: dict[str, list[dict]] = {}
    for p in posts:
        year_groups.setdefault(p["year"], []).append(p)
    archive_sections = "\n".join(
        f'    <div class="archives-group" id="{y}">\n'
        f'      <h2 class="archives-date section-title"><a href="#{y}">{y}</a></h2>\n'
        f'      <div class="article-list--compact">\n'
        + "\n".join(render_compact_post(p, base) for p in group)
        + "\n      </div>\n    </div>"
        for y, group in sorted(year_groups.items(), reverse=True)
    )
    write_page(
        "archives/index.html",
        page_title="归档 · tachika",
        description="tachika 文章归档年表",
        canonical_rel="archives/",
        active_nav="",
        body_class="template-archives",
        main_html=(
            f'  <header class="section-header"><h2 class="section-title">归档年表</h2></header>\n'
            f'  <div class="archives-timeline">\n{archive_sections}\n  </div>'
        ),
    )

    # Search indexes articles, excluding standalone pages.
    search_index = [
        {
            "title": p["title"],
            "date": p["date"],
            "permalink": f"{base}{encode_rel_url(p['url_path'])}",
            "content": strip_html_text(p["body_html"]),
            **({"image": f"{base}{encode_rel_url(p['cover']['src'])}"} if p.get("cover", {}).get("src") else {}),
        }
        for p in posts
    ]
    write_text(output_dir / "search" / "index.json", json.dumps(search_index, ensure_ascii=False, separators=(",", ":")))
    search_main = (
        f'  <form action="{base}search/" class="search-form" data-json="{base}search/index.json">\n'
        f'    <p>\n'
        f'      <label for="search-keyword">搜索</label>\n'
        f'      <input id="search-keyword" name="keyword" placeholder="输入关键词…">\n'
        f'    </p>\n'
        f'    <button type="submit" title="搜索" aria-label="搜索">\n'
        f'      <svg width="20" height="20" aria-hidden="true"><use href="#icon-search"/></svg>\n'
        f'    </button>\n'
        f'  </form>\n'
        f'  <div class="search-result">\n'
        f'    <h3 class="search-result--title section-title"></h3>\n'
        f'    <div class="search-result--list article-list--compact"></div>\n'
        f'  </div>'
    )
    write_page(
        "search/index.html",
        page_title="搜索 · tachika",
        description="搜索 tachika 站点文章",
        canonical_rel="search/",
        active_nav="",
        body_class="template-search",
        main_html=search_main,
        extra_scripts=f'<script src="{base}assets/js/{js_hrefs["search"]}" defer></script>',
    )

    # Category pages follow the article metadata.
    cat_list_html = "\n".join(
        f'      <article><a href="{base}categories/{encode_rel_url(cat)}/">'
        f'<div class="article-details"><h2 class="article-title">{html.escape(cat)}</h2>'
        f'<footer class="article-time"><span>{len(items)} 篇</span></footer></div></a></article>'
        for cat, items in categories.items()
    )
    write_page(
        "categories/index.html",
        page_title="分类 · tachika",
        description="文章分类目录",
        canonical_rel="categories/",
        active_nav="",
        main_html=(
            f'  <header class="section-header"><h2 class="section-title">分类</h2></header>\n'
            f'  <div class="article-list--compact">\n{cat_list_html}\n  </div>'
        ),
    )
    for cat, items in categories.items():
        cat_rel = f"categories/{cat}/"
        write_page(
            f"{cat_rel}index.html",
            page_title=f"{cat} · 分类 · tachika",
            description=f"分类「{cat}」下的文章",
            canonical_rel=cat_rel,
            active_nav="",
            main_html=(
                f'  <header class="section-header"><h2 class="section-title">{html.escape(cat)}</h2></header>\n'
                f'  <div class="article-list--compact">\n'
                + "\n".join(render_compact_post(p, base) for p in items)
                + "\n  </div>"
            ),
        )

    # The tags page currently has no entries.
    write_page(
        "tags/index.html",
        page_title="标签 · tachika",
        description="文章标签目录",
        canonical_rel="tags/",
        active_nav="",
        main_html=(
            '  <header class="section-header"><h2 class="section-title">标签</h2></header>\n'
            '  <article class="main-article"><section class="article-content">'
            '<p>暂无标签，当前藏卷均按主题分类整理。</p>'
            f'<p><a href="{base}categories/">前往分类目录 →</a></p>'
            '</section></article>'
        ),
    )

    # 404.html
    not_found_main = (
        f'  <div class="not-found-card">\n'
        f'    <h1 class="article-title">404</h1>\n'
        f'    <h2 class="article-subtitle">此卷失落于时间长廊</h2>\n'
        f'    <p><a class="ren-btn ren-crown" href="{base}"><span class="ren-label">返回主页</span>{CROWN_ORNAMENTS}</a></p>\n'
        f'  </div>\n'
        f'  <form action="{base}search/" class="search-form widget" data-json="{base}search/index.json">\n'
        f'    <p>\n'
        f'      <label for="searchInput">搜索</label>\n'
        f'      <input id="searchInput" name="keyword" required placeholder="输入关键词…">\n'
        f'      <button type="submit" title="搜索" aria-label="搜索">\n'
        f'        <svg width="20" height="20" aria-hidden="true"><use href="#icon-search"/></svg>\n'
        f'      </button>\n'
        f'    </p>\n'
        f'  </form>\n'
        f'  <div class="search-result">\n'
        f'    <h3 class="search-result--title section-title"></h3>\n'
        f'    <div class="search-result--list article-list--compact"></div>\n'
        f'  </div>'
    )
    write_page(
        "404.html",
        page_title="404 · tachika",
        description="页面不存在",
        canonical_rel="404.html",
        active_nav="",
        main_html=not_found_main,
        extra_scripts=(
            f'<script src="{base}assets/js/{js_hrefs["search"]}" defer></script>\n'
            f'  <script src="{base}assets/js/{js_hrefs["not-found"]}" defer></script>'
        ),
    )

    # RSS index.xml & sitemap.xml (real URLs only, all trailing slashes!)
    write_text(output_dir / "index.xml", build_rss(posts, origin, base))
    sitemap_urls = [
        ("", posts[0]["date"] if posts else ""),
        ("p/daily-news/", ""),
        ("作品/", ""),
        ("p/guestbook/", ""),
        ("p/advantage/", ""),
        ("p/tachika/", tk["date"]),
        ("archives/", posts[0]["date"] if posts else ""),
        ("search/", ""),
        ("categories/", posts[0]["date"] if posts else ""),
        ("tags/", ""),
    ]
    for p in posts:
        sitemap_urls.append((p["url_path"], p["date"]))
    for cat in categories:
        sitemap_urls.append((f"categories/{cat}/", posts[0]["date"] if posts else ""))
    write_text(output_dir / "sitemap.xml", build_sitemap(sitemap_urls, origin, base))

    # Normalize permissions so copied cache files (e.g. 0600 news data) are world-readable
    os.chmod(output_dir, 0o755)
    for item in output_dir.rglob("*"):
        os.chmod(item, 0o755 if item.is_dir() else 0o644)

    total_files = sum(1 for f in output_dir.rglob("*") if f.is_file())
    total_bytes = sum(f.stat().st_size for f in output_dir.rglob("*") if f.is_file())
    manifest["summary"] = {
        "base_path": base,
        "output": str(output_dir),
        "total_files": total_files,
        "total_bytes": total_bytes,
    }
    return manifest


def main() -> int:
    parser = argparse.ArgumentParser(description="Build tachika static site into dist/.")
    parser.add_argument("--base-path", default="/iepl.github.io/", help="Site base path (e.g. /iepl.github.io/ or /)")
    parser.add_argument("--output", default="dist", help="Output directory")
    parser.add_argument("--news-dir", default=".cache/news-data", help="Directory containing daily-news edition.json, preview.json, media/")
    parser.add_argument("--site-origin", default="https://kanatachika.github.io", help="Canonical site origin without trailing slash")
    args = parser.parse_args()

    out = Path(args.output)
    if not out.is_absolute():
        out = ROOT / out
    news = Path(args.news_dir)
    if not news.is_absolute():
        news = ROOT / news

    manifest = build_site(args.base_path, out, news, args.site_origin)
    s = manifest["summary"]
    print(f"Built {s['total_files']} files ({s['total_bytes']:,} B) -> {s['output']} (base={s['base_path']})")
    for group in ("css", "js"):
        for fname, stats in sorted(manifest[group].items()):
            print(f"  {group}/{fname}: {stats['raw']:,} B raw | {stats['gz']:,} B gz")
    return 0


if __name__ == "__main__":
    sys.exit(main())
