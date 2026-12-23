#!/usr/bin/env python3
"""Copy the Latin fonts and generate self-hosted LXGW WenKai WOFF2 subsets.

Generates:
   - fonts/pinyon-script-latin-400-normal.woff2
   - fonts/im-fell-english-latin-400-{normal,italic}.woff2
   - fonts/im-fell-english-sc-latin-400-normal.woff2
  - fonts/lxgw-wenkai-{reg,med}-{0..N}.woff2           (Tiered unicode-range CJK subsets)
  - src/styles/fonts.css                               (@font-face declarations)

Run after build.py to extract the static text from dist/. Rebuild to publish the new fonts.
"""
from __future__ import annotations

import argparse
import gzip
import html.parser
import os
import pathlib
import re
import shutil
import sys
from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
FONTS_DIR = ROOT / "fonts"
DIST_DIR = ROOT / "dist"
OUT_CSS = ROOT / "src" / "styles" / "fonts.css"

LATIN_RANGE = (
    "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,"
    "U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2212,U+FEFF,U+FFFD"
)

# Core CJK punctuation, arrows & editorial marks rendered in LXGW WenKai
CORE_PUNCT = set(
    "—…·‘’“”•「」『』《》〈〉【】〔〕、。，：；！？（）～￥×÷±→←↑↓▾▴✦◆◇·〇"
)

# Modern/news extra characters outside GB2312 Level-1
EXTRA_MODERN = set(
    "啰喔嗯啥暨岚娅琪昊沐宸睿祎翊翎曦玥璇瑾瑜璃飒飙穹骁骥魅魇丨〇々〆"
)


class _VisibleHtmlText(html.parser.HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self._skip = 0
        self._preview_depth = 0
        self.chunks: list[str] = []

    def handle_starttag(self, tag: str, attrs) -> None:
        # Rendered headlines use local CJK fonts and change with every edition.
        if tag == "div" and (self._preview_depth or dict(attrs).get("class") == "oracle-scroll__body"):
            self._preview_depth += 1
        if self._preview_depth:
            return
        if tag in ("script", "style", "svg", "noscript"):
            self._skip += 1
        for k, v in attrs:
            if k in ("title", "aria-label", "placeholder", "alt") and v:
                self.chunks.append(v)

    def handle_endtag(self, tag: str) -> None:
        if tag == "div" and self._preview_depth:
            self._preview_depth -= 1
        if tag in ("script", "style", "svg", "noscript") and self._skip:
            self._skip -= 1

    def handle_data(self, data: str) -> None:
        if not self._skip and not self._preview_depth:
            self.chunks.append(data)


def is_cjk_target(ch: str) -> bool:
    cp = ord(ch)
    if ch in CORE_PUNCT:
        return True
    return (
        (0x3000 <= cp <= 0x303F)
        or (0x3400 <= cp <= 0x4DBF)
        or (0x4E00 <= cp <= 0x9FFF)
        or (0xFF00 <= cp <= 0xFFEF)
    )


def extract_html_cjk(path: pathlib.Path) -> set[str]:
    if not path.exists():
        return set()
    parser = _VisibleHtmlText()
    parser.feed(path.read_text("utf-8", errors="ignore"))
    return {ch for ch in "".join(parser.chunks) if is_cjk_target(ch)}


def extract_string_literals_cjk(path: pathlib.Path) -> set[str]:
    """Extract CJK chars from JS/JSON/Markdown string literals (skipping code comments)."""
    if not path.exists():
        return set()
    raw = path.read_text("utf-8", errors="ignore")
    if path.suffix in (".json", ".md", ".html"):
        return {ch for ch in raw if is_cjk_target(ch)}
    # Strip /* ... */ and // ... comments before harvesting string literals
    no_block = re.sub(r"/\*[\s\S]*?\*/", " ", raw)
    no_line = re.sub(r"//[^\n]*", " ", no_block)
    strings = re.findall(r"""(?:'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`)""", no_line)
    return {ch for s in strings for ch in s if is_cjk_target(ch)}


def gb2312_level1() -> list[str]:
    chars: list[str] = []
    for b1 in range(0xB0, 0xD8):
        for b2 in range(0xA1, 0xFF):
            if b1 == 0xD7 and b2 >= 0xFA:
                continue
            try:
                chars.append(bytes([b1, b2]).decode("gb2312"))
            except UnicodeDecodeError:
                pass
    return chars


def format_unicode_range(codepoints: list[int]) -> str:
    cps = sorted(set(codepoints))
    if not cps:
        return ""
    ranges: list[str] = []
    start = prev = cps[0]
    for cp in cps[1:]:
        if cp == prev + 1:
            prev = cp
        else:
            ranges.append(f"U+{start:X}" if start == prev else f"U+{start:X}-{prev:X}")
            start = prev = cp
    ranges.append(f"U+{start:X}" if start == prev else f"U+{start:X}-{prev:X}")
    return ",".join(ranges)


def subset_ttf(ttf_path: pathlib.Path, chars: list[str], out_path: pathlib.Path) -> tuple[int, list[int]]:
    font = TTFont(str(ttf_path), recalcTimestamp=False)
    cmap = font.getBestCmap() or {}
    present_cps = sorted({ord(ch) for ch in chars if ord(ch) in cmap})

    opts = Options()
    opts.layout_features = ["kern", "liga", "ccmp", "locl"]
    opts.hinting = False
    opts.desubroutinize = False
    opts.drop_tables = list(opts.drop_tables) + ["DSIG", "vhea", "vmtx"]

    subsetter = Subsetter(options=opts)
    subsetter.populate(unicodes=present_cps)
    subsetter.subset(font)
    # Subsetter only selects glyphs. TTFont.save reads the container format from the font.
    font.flavor = "woff2"
    font.save(str(out_path))
    font.close()
    os.chmod(out_path, 0o644)
    return out_path.stat().st_size, present_cps


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--source-dir", type=pathlib.Path, required=True, help="Directory containing source fonts and licenses")
    ap.add_argument("--ext-chunk-size", type=int, default=460, help="Glyphs per lazy GB2312 extension chunk")
    args = ap.parse_args()

    if args.ext_chunk_size < 1:
        ap.error("--ext-chunk-size must be positive")
    if not (DIST_DIR / "index.html").is_file():
        ap.error("Run build.py first: the core subset uses the rendered pages in dist/")
    src_dir = args.source_dir
    reg_ttf = src_dir / "LXGWWenKai-Regular.ttf"
    med_ttf = src_dir / "LXGWWenKai-Medium.ttf"
    for req in [
        reg_ttf,
        med_ttf,
        src_dir / "pinyon-script-latin-400-normal.woff2",
        src_dir / "im-fell-english-latin-400-normal.woff2",
        src_dir / "im-fell-english-latin-400-italic.woff2",
        src_dir / "im-fell-english-sc-latin-400-normal.woff2",
    ]:
        if not req.exists():
            print(f"Missing required font source: {req}", file=sys.stderr)
            return 1

    # Clean old unused V1-V3 fonts & previous LXGW chunks
    FONTS_DIR.mkdir(parents=True, exist_ok=True)
    for old in FONTS_DIR.glob("*"):
        if old.name.startswith(("playfair-display-", "eb-garamond-", "cinzel-", "lxgw-wenkai-", "OFL-Playfair", "OFL-EBGaramond", "OFL-Cinzel")):
            old.unlink()

    # Copy the Latin fonts and any supplied SIL OFL licenses.
    for name in [
        "pinyon-script-latin-400-normal.woff2",
        "im-fell-english-latin-400-normal.woff2",
        "im-fell-english-latin-400-italic.woff2",
        "im-fell-english-sc-latin-400-normal.woff2",
        "OFL-PinyonScript.txt",
        "OFL-IMFellEnglish.txt",
        "OFL-IMFellEnglishSC.txt",
        "OFL-LXGWWenKai.txt",
    ]:
        src = src_dir / name
        if src.exists():
            dst = FONTS_DIR / name
            shutil.copy2(src, dst)
            os.chmod(dst, 0o644)

    # Tier 0 (Core UI): Home + Daily News shell + shared UI scripts + CJK punctuation
    tier0: set[str] = set(CORE_PUNCT)
    tier0 |= extract_html_cjk(DIST_DIR / "index.html")
    tier0 |= extract_html_cjk(DIST_DIR / "p" / "daily-news" / "index.html")
    for rel in [
        "src/templates/base.html",
        "src/templates/daily-news.html",
        "src/js/season.js",
        "src/js/envelope.js",
        "src/js/main-enhancers.js",
        "src/js/search.js",
        "p/daily-news/edition.js",
        "p/daily-news/reader-ui.js",
    ]:
        tier0 |= extract_string_literals_cjk(ROOT / rel)

    # Tier 1 (Site pages, Advantage Vault, Works and Guestbook)
    tier1: set[str] = set()
    for html_file in DIST_DIR.rglob("*.html"):
        tier1 |= extract_html_cjk(html_file)
    for rel in [
        "p/advantage/files.json",
        "p/advantage/advantage.js",
        "src/templates/scripts/works.js",
        "src/templates/scripts/guestbook.js",
        "src/templates/scripts/not-found.js",
    ]:
        tier1 |= extract_string_literals_cjk(ROOT / rel)
    for md in (ROOT / "src" / "content").rglob("*"):
        if md.is_file() and md.suffix in (".md", ".html", ".json"):
            tier1 |= extract_string_literals_cjk(md)
    tier1 -= tier0

    # Tier 2..N: stable coverage independent of today's headlines and the local cache.
    ext_pool: set[str] = set(gb2312_level1()) | set(EXTRA_MODERN)
    ext_pool -= (tier0 | tier1)
    ext_sorted = sorted(ext_pool, key=ord)

    chunks: list[tuple[str, list[str]]] = [
        ("0", sorted(tier0, key=ord)),
        ("1", sorted(tier1, key=ord)),
    ]
    step = args.ext_chunk_size
    for idx, i in enumerate(range(0, len(ext_sorted), step), start=2):
        chunks.append((str(idx), ext_sorted[i : i + step]))

    css_lines: list[str] = [
        "/* ==========================================================================",
        "   tachika V4 — Self-Hosted 1800s British Quill & LXGW WenKai Font Suite",
        "   - Zero external CDNs; 100% CSP font-src 'self' compliant.",
        "   - Generated by tools/build_quill_fonts.py (SIL OFL 1.1).",
        "   ========================================================================== */",
        "",
        "@font-face {",
        '    font-family: "Pinyon Script";',
        "    font-style: normal;",
        "    font-weight: 400;",
        "    font-display: swap;",
        '    src: url("../fonts/pinyon-script-latin-400-normal.woff2") format("woff2");',
        f"    unicode-range: {LATIN_RANGE};",
        "}",
        "",
        "@font-face {",
        '    font-family: "IM Fell English";',
        "    font-style: normal;",
        "    font-weight: 400 700;",
        "    font-display: swap;",
        '    src: url("../fonts/im-fell-english-latin-400-normal.woff2") format("woff2");',
        f"    unicode-range: {LATIN_RANGE};",
        "}",
        "",
        "@font-face {",
        '    font-family: "IM Fell English";',
        "    font-style: italic;",
        "    font-weight: 400 700;",
        "    font-display: swap;",
        '    src: url("../fonts/im-fell-english-latin-400-italic.woff2") format("woff2");',
        f"    unicode-range: {LATIN_RANGE};",
        "}",
        "",
        "@font-face {",
        '    font-family: "IM Fell English SC";',
        "    font-style: normal;",
        "    font-weight: 400 700;",
        "    font-display: swap;",
        '    src: url("../fonts/im-fell-english-sc-latin-400-normal.woff2") format("woff2");',
        f"    unicode-range: {LATIN_RANGE};",
        "}",
        "",
    ]

    total_reg = 0
    total_med = 0
    print(f"Building {len(chunks)} tiered CJK chunks (tier0={len(tier0)}, tier1={len(tier1)}, ext={len(ext_sorted)})...")

    for cid, chars in chunks:
        reg_file = f"lxgw-wenkai-reg-{cid}.woff2"
        med_file = f"lxgw-wenkai-med-{cid}.woff2"
        sz_r, cps_r = subset_ttf(reg_ttf, chars, FONTS_DIR / reg_file)
        sz_m, cps_m = subset_ttf(med_ttf, chars, FONTS_DIR / med_file)
        total_reg += sz_r
        total_med += sz_m
        ur_r = format_unicode_range(cps_r)
        ur_m = format_unicode_range(cps_m)
        print(f"  chunk {cid:>2s}: {len(cps_r):>4d} glyphs | reg={sz_r:>7,d} B | med={sz_m:>7,d} B | ur_len={len(ur_r)}")

        css_lines.extend([
            "@font-face {",
            '    font-family: "LXGW WenKai";',
            "    font-style: normal;",
            "    font-weight: 300 500;",
            "    font-display: swap;",
            f'    src: url("../fonts/{reg_file}") format("woff2");',
            f"    unicode-range: {ur_r};",
            "}",
            "@font-face {",
            '    font-family: "LXGW WenKai";',
            "    font-style: normal;",
            "    font-weight: 600 900;",
            "    font-display: swap;",
            f'    src: url("../fonts/{med_file}") format("woff2");',
            f"    unicode-range: {ur_m};",
            "}",
        ])

    css_text = "\n".join(css_lines) + "\n"
    OUT_CSS.write_text(css_text, encoding="utf-8")
    os.chmod(OUT_CSS, 0o644)
    gz_len = len(gzip.compress(css_text.encode("utf-8"), compresslevel=9))
    print(f"\nWrote {OUT_CSS}: {len(css_text):,d} B raw / {gz_len:,d} B gz")
    print(f"Total LXGW WenKai Regular: {total_reg/1024:.1f} KiB | Medium: {total_med/1024:.1f} KiB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
