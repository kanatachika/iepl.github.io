"""CSP, JS hygiene, and CSS damask/lace mask checks."""
import os
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PATTERNS_CSS = ROOT / 'src' / 'styles' / 'patterns.css'
DIST_DIR = ROOT / 'dist'
DIST_CSS_DIR = DIST_DIR / 'assets' / 'css'
OLD_BRASS_RE = re.compile(r'(?:#|%23)(?:c9a45a|b48a3a)\b', re.I)
DATA_SVG_RE = re.compile(r'data:image/svg\+xml[^"\'\)\s]*', re.I)
EXT_URL_RE = re.compile(r'https?://(?!www\.w3\.org/2000/svg\b)[^\s"\'\)]+', re.I)
HARDCODED_COLOR_RE = re.compile(r'#[0-9a-f]{3,8}\b|\brgba?\s*\(|\bhsla?\s*\(', re.I)

REQUIRED_PATTERN_VARS = (
    '--damask-spring',
    '--damask-summer',
    '--damask-autumn',
    '--damask-winter',
    '--watermark-spring',
    '--watermark-summer',
    '--watermark-autumn',
    '--watermark-winter',
    '--lace-edge-h',
    '--lace-edge-h-b',
    '--lace-edge-v',
    '--lace-edge-v-r',
    '--lace-corner-tl',
    '--lace-corner-tr',
    '--lace-corner-bl',
    '--lace-corner-br',
    '--lace-clasp',
    '--mask-fleuron',
    '--mask-swash',
    '--mask-leaf',
    '--mask-rivet',
    '--mask-wax-seal',
    '--silk-under',
    '--silk-shadow',
    '--silk-over-a',
    '--silk-over-b',
    '--silk-over-c',
    '--silk-glint',
)


def _check_css_data_uris(test: unittest.TestCase, label: str, text: str) -> None:
    for match in DATA_SVG_RE.finditer(text):
        uri = match.group(0)
        test.assertIsNone(OLD_BRASS_RE.search(uri), f'old brass hex in {label}: {uri[:120]}')
    ext = [m.group(0) for m in EXT_URL_RE.finditer(text)]
    test.assertEqual(ext, [], f'external URLs found in {label}: {ext[:5]}')


def _rules_with_context(css: str):
    """Yield (enclosing preludes, declarations) for every style rule."""
    stack, buf = [], ''
    for token in re.split(r'([{}])', re.sub(r'/\*.*?\*/', '', css, flags=re.S)):
        if token == '{':
            stack.append(buf.strip())
        elif token == '}':
            if stack:
                prelude = stack.pop()
                if not prelude.startswith('@'):
                    yield stack + [prelude], buf
            buf = ''
        else:
            buf = token


def _extract_csp(html: str) -> str:
    match = re.search(
        r'<meta\s+[^>]*http-equiv=["\']Content-Security-Policy["\'][^>]*content=(?:"([^"]+)"|\'([^\']+)\')',
        html,
        re.I,
    )
    return (match.group(1) or match.group(2)) if match else ''


class CspAndCssHygieneTest(unittest.TestCase):
    def test_daily_news_csp_allows_svg_data_masks_and_stays_strict(self) -> None:
        targets = [ROOT / 'src' / 'templates' / 'daily-news.html']
        dist_news = DIST_DIR / 'p' / 'daily-news' / 'index.html'
        if dist_news.is_file():
            targets.append(dist_news)
        for path in targets:
            with self.subTest(path=str(path.relative_to(ROOT))):
                html = path.read_text(encoding='utf-8')
                csp = _extract_csp(html)
                self.assertTrue(csp, 'missing CSP meta tag')
                for required in (
                    "default-src 'none'",
                    "script-src 'self'",
                    "style-src 'self'",
                    "font-src 'self'",
                    "connect-src 'self'",
                ):
                    self.assertIn(required, csp)
                img_match = re.search(r"img-src\s+([^;]+)", csp)
                self.assertIsNotNone(img_match, 'missing img-src directive')
                tokens = img_match.group(1).split()
                self.assertIn("'self'", tokens)
                self.assertIn('data:', tokens)
                if path == dist_news:
                    self.assertIsNone(re.search(r'<style\b', html, re.I), 'inline <style> in daily-news')
                    self.assertIsNone(re.search(r'\son[a-z]+\s*=', html, re.I), 'inline event handler in daily-news')
                    for script in re.finditer(r'<script\b([^>]*)>(.*?)</script>', html, re.I | re.S):
                        self.assertIn('src=', script.group(1), 'inline <script> without src in daily-news')
                        self.assertEqual(script.group(2).strip(), '', 'inline <script> body in daily-news')
                    self.assertEqual(EXT_URL_RE.findall(html), [], 'external URL in daily-news HTML')

    def test_daily_news_and_advantage_js_hygiene(self) -> None:
        edition_js = (ROOT / 'p' / 'daily-news' / 'edition.js').read_text(encoding='utf-8')
        reader_js = (ROOT / 'p' / 'daily-news' / 'reader-ui.js').read_text(encoding='utf-8')
        adv_js = (ROOT / 'p' / 'advantage' / 'advantage.js').read_text(encoding='utf-8')

        self.assertIn("querySelector('.ren-label')", edition_js)
        self.assertIn('refreshLabel.textContent', edition_js)
        self.assertIn(r'/^\.\/media\/[a-f0-9]{12}\.webp$/', edition_js)
        self.assertIn("region--domestic", edition_js)
        self.assertIn("region--intl", edition_js)
        self.assertIn("rank-seal", edition_js)

        for name, src in (('edition.js', edition_js), ('reader-ui.js', reader_js), ('advantage.js', adv_js)):
            with self.subTest(file=name):
                self.assertIsNone(re.search(r'\b(?:innerHTML|outerHTML|eval)\s*[=(]', src), f'unsafe sink in {name}')
                self.assertIsNone(re.search(r'\bnew\s+Function\b', src), f'new Function in {name}')
                self.assertEqual(HARDCODED_COLOR_RE.findall(src), [], f'hardcoded color in {name}')

    def test_patterns_css_contract_and_no_old_brass(self) -> None:
        text = PATTERNS_CSS.read_text(encoding='utf-8')
        for var in REQUIRED_PATTERN_VARS:
            self.assertIn(f'{var}:', text, f'missing {var} in patterns.css')
        self.assertIn('data:image/svg+xml', text)
        _check_css_data_uris(self, 'src/styles/patterns.css', text)

    def test_glass_fills_need_backdrop_support_and_a_wide_viewport(self) -> None:
        used = 0
        for name in ('base.css', 'components.css', 'waifu.css'):
            css = (ROOT / 'src' / 'styles' / name).read_text(encoding='utf-8')
            for context, body in _rules_with_context(css):
                if not re.search(r'background(?:-color)?:\s*var\(--crystal-[a-z-]+-bg\)', body):
                    continue
                used += 1
                with self.subTest(file=name, rule=context[-1]):
                    outer = ' '.join(context[:-1])
                    self.assertRegex(outer, r'@supports .*backdrop-filter')
                    self.assertIn('color-mix(', outer)
                    self.assertIn('min-width: 768px', outer)
        self.assertGreaterEqual(used, 8)

    def test_theme_switch_fades_panels_together_with_their_text(self) -> None:
        css = (ROOT / 'src' / 'styles' / 'base.css').read_text(encoding='utf-8')
        fading = {selector.strip()
                  for context, body in _rules_with_context(css)
                  if len(context) == 1 and re.search(r'transition:[^;]*background-color[^;]*\bcolor\b', body)
                  for selector in re.split(r',(?![^()]*\))', context[0])}
        for target in (
            '.section-header',
            '.search-panel',
            '.article-list--compact',
            '.article-list--compact :is(.article-title, .article-preview, .article-time > *)',
        ):
            with self.subTest(target=target):
                self.assertIn(f'html.is-theme-switching {target}', fading)

    def test_left_sidebar_sticks_only_when_the_window_is_tall_enough(self) -> None:
        css = (ROOT / 'src' / 'styles' / 'base.css').read_text(encoding='utf-8')
        sticky = [context[:-1] for context, body in _rules_with_context(css)
                  if context[-1] == '.left-sidebar.sticky' and 'position: sticky' in body]
        self.assertEqual(sticky, [['@media (min-width: 768px) and (min-height: 37.5em)']])

    def test_accessibility_preferences_get_solid_unblurred_surfaces(self) -> None:
        css = (ROOT / 'src' / 'styles' / 'tokens.css').read_text(encoding='utf-8')
        rules = [(context[0], body) for context, body in _rules_with_context(css)
                 if context[-1] == 'html[data-season][data-scheme]' and 'prefers-reduced-transparency' in context[0]]
        self.assertEqual(len(rules), 1)
        query, body = rules[0]
        for feature in ('(prefers-reduced-transparency: reduce)', '(forced-colors: active)', '(prefers-contrast: more)'):
            self.assertIn(feature, query)
        for name in ('card-background', 'glass-sidebar-bg', 'glass-subtle-bg', 'glass-chip-bg'):
            self.assertIn(f'--{name}: var(--card-background-solid);', body)
        for name in ('glass-blur', 'glass-blur-lite', 'crystal-float-filter', 'crystal-card-filter', 'crystal-page-filter'):
            self.assertIn(f'--{name}: none;', body)
        emblem = [body for context, body in _rules_with_context(css)
                  if context == ['@media (forced-colors: active)', '.season-emblem::before']]
        self.assertEqual(len(emblem), 1)
        self.assertIn('background: CanvasText', emblem[0])

    def test_cjk_is_never_synthetically_slanted(self) -> None:
        for name in ('base.css', 'news.css'):
            css = (ROOT / 'src' / 'styles' / name).read_text(encoding='utf-8')
            rules = [body for context, body in _rules_with_context(css) if context == ['body']]
            self.assertTrue(any('font-synthesis-style: none' in body for body in rules), name)

    def test_built_css_bundles_include_masks_without_old_brass(self) -> None:
        if not DIST_CSS_DIR.is_dir():
            self.skipTest('dist/assets/css not built yet')
        patterns_mtime = PATTERNS_CSS.stat().st_mtime
        for prefix in ('site', 'news', 'advantage'):
            matches = sorted(DIST_CSS_DIR.glob(f'{prefix}.*.css'))
            self.assertEqual(len(matches), 1, f'expected one built {prefix}.*.css bundle, found {matches}')
            bundle = matches[0]
            if patterns_mtime and bundle.stat().st_mtime < patterns_mtime and os.getenv('STRICT_V3_CSS') != '1':
                self.skipTest(f'{bundle.name} predates src/styles/patterns.css; awaiting rebuild')
            text = bundle.read_text(encoding='utf-8')
            with self.subTest(bundle=bundle.name):
                self.assertIn('--damask-spring:', text)
                self.assertIn('--lace-edge-h:', text)
                self.assertIn('--lace-corner-tl:', text)
                self.assertIn('--silk-over-a:', text)
                self.assertIn('Pinyon Script', text)
                self.assertIn('IM Fell English', text)
                self.assertIn('LXGW WenKai', text)
                self.assertIn('data:image/svg+xml', text)
                _check_css_data_uris(self, bundle.name, text)


if __name__ == '__main__':
    unittest.main()
