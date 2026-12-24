"""Offline stdlib tests for build.py fonts, preview HTML, deferred assets and markers."""
import contextlib
import hashlib
import html
import io
import json
import posixpath
import re
import struct
import sys
import tempfile
import unittest
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import build  # noqa: E402

BASES = ("/", "/iepl.github.io/")
ORIGIN = "https://kanatachika.github.io"
UPDATED = "2026-12-22T04:30:00Z"  # 2026-12-22 12:30 Asia/Shanghai
DEFERRED = ("data-anchors", "data-backdrop", "data-particles", "data-widget")
FONT_URL_RE = re.compile(r"""url\(\s*["']?([^"')]+\.woff2)["']?\s*\)""")


def attrs(tag: str) -> dict[str, str]:
    return dict(re.findall(r'([\w-]+)="([^"]*)"', tag))


def preview_json(items: list[dict]) -> str:
    return json.dumps({"date": "2026-12-22", "updated": UPDATED, "items": items}, ensure_ascii=False)


def write_news(d: Path, preview_raw: str) -> Path:
    d.mkdir(parents=True, exist_ok=True)
    (d / "edition.json").write_text('{"date":"2026-12-22","stories":[]}', encoding="utf-8")
    (d / "preview.json").write_text(preview_raw, encoding="utf-8")
    return d


class SiteBuildTest(unittest.TestCase):
    def render(self, base: str, path: Path) -> str:
        with contextlib.redirect_stderr(io.StringIO()):
            return build.render_oracle_scroll(base, path)

    def local_file(self, out: Path, rel_page: str, base: str, url: str) -> Path:
        u = urlsplit(url)
        self.assertEqual((u.scheme, u.netloc), ("", ""), url)
        self.assertTrue("{{" not in url and "\\" not in url, url)
        p = unquote(u.path)
        if p.startswith("/"):
            self.assertTrue(p.startswith(base), (url, base))
            rel = p[len(base):]
        else:
            rel = posixpath.normpath(posixpath.join(posixpath.dirname(rel_page), p))
        target = (out / rel).resolve()
        self.assertTrue(rel and target.is_relative_to(out.resolve()), url)
        if p.endswith("/"):
            target /= "index.html"
        self.assertTrue(target.is_file(), f"missing local target: {url} -> {target}")
        return target

    def check_fonts(self, out: Path, base: str) -> None:
        seen = set()
        for css in (out / "assets" / "css").glob("*.css"):
            rel = css.relative_to(out).as_posix()
            for u in FONT_URL_RE.findall(css.read_text(encoding="utf-8")):
                f = self.local_file(out, rel, base, u)
                self.assertEqual(f.parent, (out / "assets" / "fonts").resolve())
                if f not in seen:
                    raw = f.read_bytes()
                    m = re.search(r"\.([0-9a-f]{8})\.woff2$", f.name)
                    self.assertIsNotNone(m, f.name)
                    self.assertEqual(raw[:4], b"wOF2", f.name)
                    self.assertEqual(struct.unpack(">I", raw[8:12])[0], len(raw), f.name)
                    self.assertEqual(hashlib.sha256(raw).hexdigest()[:8], m.group(1), f.name)
                    seen.add(f)
        self.assertEqual(seen, set((out / "assets" / "fonts").resolve().glob("*.woff2")))
        self.assertTrue(any(f.name.startswith("lxgw-wenkai-") for f in seen))

    def check_wallpapers(self, out: Path, base: str) -> None:
        expected = {f"{season}-{size}.webp" for season in ("spring", "summer", "autumn", "winter")
                    for size in ("mobile", "desktop")}
        for bundle in ("site", "advantage", "news"):
            css, = (out / "assets" / "css").glob(f"{bundle}.*.css")
            rel = css.relative_to(out).as_posix()
            urls = re.findall(r'url\("([^"]*/season/[^"]+\.webp)"\)', css.read_text(encoding="utf-8"))
            self.assertEqual({self.local_file(out, rel, base, u).name for u in urls}, expected, bundle)

    def test_preview_first_four_escaping_and_invalid_fallback(self) -> None:
        items = [
            {"region": "国内", "source": "甲", "title": '头条 {{base}} <b>x</b> & "引号" \'s\''},
            {"region": "国际", "source": "乙", "title": "次条 {{unknown}} <script>alert(1)</script>"},
            {"region": "国内", "source": "丙", "title": "第三 &amp; {{page_title}}"},
            {"region": "国际", "source": "丁", "title": "第四 {base} {{base_path}}"},
            {"region": "国内", "source": "戊", "title": "第五哨兵不应出现"},
        ]
        titles = [it["title"] for it in items]
        with tempfile.TemporaryDirectory() as td:
            pfile = Path(td) / "preview.json"
            pfile.write_text(preview_json(items), encoding="utf-8")
            for base in BASES:
                frag = self.render(base, pfile)
                lead = [html.unescape(t) for t in re.findall(r'oracle-scroll__lead-title[^>]*>(.*?)</strong>', frag)]
                rest = [html.unescape(t) for t in re.findall(r'oracle-scroll__headline[^>]*>(.*?)</span>', frag)]
                self.assertEqual(lead + rest, titles[:4])
                self.assertNotIn(titles[4], frag)
                self.assertIsNone(re.search(r"<(?:script|b)\b", frag), frag)
                self.assertIn("2026-12-22T12:30", frag)
                self.assertEqual(frag.count(f'href="{base}p/daily-news/"'), 5)

            bad_cases = [
                "{broken", "[]", preview_json([]),
                json.dumps({"date": "2026-12-21", "updated": UPDATED, "items": items[:1]}),
                json.dumps({"date": "2026-12-22", "updated": "2026-12-22T12:30:00", "items": items[:1]}),
                preview_json([items[0], {"region": "国际", "source": "乙", "title": " "}]),
            ]
            for i, raw in enumerate(bad_cases):
                pfile.write_text(raw, encoding="utf-8")
                base = BASES[i % 2]
                frag = self.render(base, pfile)
                with self.subTest(case=i, base=base):
                    self.assertIn(f'href="{base}p/daily-news/"', frag)
                    self.assertIn("阅读每日速报", frag)
                    self.assertNotIn("oracle-scroll__lead-title", frag)
                    self.assertNotIn(titles[0], frag)

    def test_dual_base_fonts_scripts_and_markers(self) -> None:
        posts = [json.loads(p.read_text(encoding="utf-8")) for p in (ROOT / "src/content/posts").glob("*.json")]
        self.assertTrue(any(p.get("vercount") for p in posts), "expected a vercount post fixture")
        items = [{"region": "国内", "source": "源" + str(i), "title": "标题" + str(i) + " {{base}}"} for i in range(5)]
        with tempfile.TemporaryDirectory() as td:
            news = write_news(Path(td) / "news", preview_json(items))
            for base, name in zip(BASES, ("out-root", "out-sub")):
                out = Path(td) / name
                with self.subTest(base=base):
                    build.build_site(base, out, news, ORIGIN)
                    self.check_fonts(out, base)
                    self.check_wallpapers(out, base)
                    for page in out.rglob("*.html"):
                        rel = page.relative_to(out).as_posix()
                        text = page.read_text(encoding="utf-8")
                        scripts = [attrs(t) for t in re.findall(r"<script\b[^>]*>", text)]
                        for a in scripts:
                            self.assertIn("src", a, rel)
                            self.assertNotIn("news-preview", a["src"])
                            self.local_file(out, rel, base, a["src"])
                            for key in DEFERRED:
                                if key in a:
                                    self.local_file(out, rel, base, a[key])
                        self.assertTrue(any("data-anchors" in a and "data-backdrop" in a for a in scripts), rel)
                        # Load @view-transition before the theme script runs, even on a cold cache.
                        self.assertLess(text.index('rel="stylesheet"'), text.index("/theme-init."), rel)
                        for tag in re.findall(r"<link\b[^>]*>", text):
                            if 'rel="stylesheet"' in tag:
                                self.local_file(out, rel, base, attrs(tag)["href"])

                    home = (out / "index.html").read_text(encoding="utf-8")
                    lead = [html.unescape(t) for t in re.findall(r'oracle-scroll__lead-title[^>]*>(.*?)</strong>', home)]
                    self.assertEqual(lead, [items[0]["title"]])  # {{base}} untouched by render_template
                    self.assertIn("标题3", home)
                    self.assertNotIn("标题4", home)  # only first 4 rendered on homepage
                    self.assertNotIn("vercount", home.lower())
                    news_html = (out / "p" / "daily-news" / "index.html").read_text(encoding="utf-8")
                    self.assertNotIn("vercount", news_html.lower())
                    self.assertNotIn("live2d", news_html.lower())
                    self.assertIn("data-text-only", news_html)
                    for p in posts:
                        body = (out / p["url_path"] / "index.html").read_text(encoding="utf-8")
                        self.assertEqual("data-vercount" in body, bool(p.get("vercount")), p["url_path"])

    def test_cover_frames_keep_wide_banners_uncropped(self) -> None:
        post = {"url_path": "p/x/", "title": "t", "date": "2025-07-03", "display_date": "Jul 03, 2025"}
        for size, wide in (((1600, 900), False), ((855, 360), True), ((800, 400), True)):
            cover = {"src": "img/c.webp", "width": size[0], "height": size[1]}
            card = build.render_post_card({**post, "cover": cover}, "/", "01")
            with self.subTest(size=size):
                self.assertEqual("article-image--wide" in card, wide)

    def test_search_panels_and_deal_notes(self) -> None:
        items = [{"region": "国内", "source": "源", "title": "标题"}]
        with tempfile.TemporaryDirectory() as td:
            news = write_news(Path(td) / "news", preview_json(items))
            out = Path(td) / "out"
            build.build_site("/", out, news, ORIGIN)
            for rel in ("search/index.html", "404.html"):
                page = (out / rel).read_text(encoding="utf-8")
                form = re.search(r'<form[^>]*class="search-form search-panel".*?</form>', page, re.S)
                with self.subTest(page=rel):
                    self.assertIsNotNone(form)
                    label = re.search(r'<label for="([^"]+)">', form.group(0))
                    self.assertIn(f'<input id="{label.group(1)}" name="keyword"', form.group(0))
                    self.assertIn('type="submit"', form.group(0))
            post = (out / "p" / "test-chinese" / "index.html").read_text(encoding="utf-8")
            self.assertIn('<p class="deal-note">', post)
            self.assertNotIn("<pre", post)

    def test_news_dir_missing_preview_does_not_mix_bundled_snapshot(self) -> None:
        bundled = ROOT / "p" / "daily-news"
        items = [{"region": "国内", "source": "独立源", "title": "独立源预览"}]
        with tempfile.TemporaryDirectory() as td:
            news = write_news(Path(td) / "news", preview_json(items))
            out = Path(td) / "out"
            reader = out / "p" / "daily-news"
            # A custom edition without a preview keeps just the homepage link.
            (news / "preview.json").unlink()
            with contextlib.redirect_stderr(io.StringIO()):
                build.build_site("/iepl.github.io/", out, news, ORIGIN)
            self.assertEqual((reader / "edition.json").read_bytes(), (news / "edition.json").read_bytes())
            self.assertFalse((reader / "preview.json").exists())
            home = (out / "index.html").read_text(encoding="utf-8")
            self.assertIn('href="/iepl.github.io/p/daily-news/"', home)
            self.assertNotIn("oracle-scroll__lead-title", home)
            self.assertNotIn("oracle-scroll__date", home)

            # A preview alone cannot replace the bundled snapshot.
            (news / "edition.json").unlink()
            (news / "preview.json").write_text(preview_json(items), encoding="utf-8")
            build.build_site("/", out, news, ORIGIN)
            for name in ("edition.json", "preview.json"):
                self.assertEqual((reader / name).read_bytes(), (bundled / name).read_bytes())
            self.assertNotIn("独立源预览", (out / "index.html").read_text(encoding="utf-8"))
