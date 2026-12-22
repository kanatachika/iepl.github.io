import hashlib
import tempfile
import unittest
from datetime import datetime, timedelta
from io import BytesIO
from pathlib import Path
from PIL import Image
from update_news import BEIJING, build_edition, build_preview, edition, sync_media

NOW = datetime(2025, 7, 1, 16, tzinfo=BEIJING)

_buf = BytesIO()
Image.new('RGB', (320, 180), 'navy').save(_buf, 'WEBP', quality=75, method=6)
PHOTO_BYTES = _buf.getvalue()
PHOTO_HASH = hashlib.sha256(PHOTO_BYTES).hexdigest()[:12]
PHOTO = f'./media/{PHOTO_HASH}.webp'


def sample():
    # Distinct event titles in both sections; these never enter a published file.
    titles = ['城市发布汛期预警', '铁路调整暑运班次', '科考队完成采样', '博物馆开设新展', '山村修通公路', '代表团举行磋商', '旱灾影响咖啡收成', '火山喷发导致疏散', '海洋公约今日生效', '国际电影节开幕', '议会通过能源法案', '探测器完成着陆']
    return [dict(title=t, region='国内' if i < 5 else '国际', url=f'https://example.org/{i}',
                 source='测试来源', rank=12-i, published=(NOW-timedelta(minutes=i)).isoformat(), summary=t+'。这份报道介绍相关事件的背景以及目前已经核实的具体进展。',
                 image=PHOTO, image_width=320, image_height=180, image_bytes=PHOTO_BYTES, image_source=f'https://example.org/img/{i}.jpg')
            for i, t in enumerate(titles)]


class EditionTest(unittest.TestCase):
    def test_no_image_or_no_text_cannot_fill_quota(self):
        for bad in ({'image': None}, {'image': 'https://evil.example/a.webp'}, {'image': '../media/aaaaaaaaaaaa.webp'}, {'image': f'./media/{"0"*12}.webp'}, {'summary': '  '}, {'image_source': None}):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                edition([dict(r, **bad) if r['region']=='国内' else r for r in sample()], NOW)

    def test_highest_rank_text_only_is_replaced_by_an_illustrated_runner_up(self):
        rows = sample()
        rows[-1].pop('image')
        stories = edition(rows, NOW)['stories']
        self.assertEqual(len(stories),10)
        self.assertNotIn(rows[-1]['url'],[s['url'] for s in stories])
        self.assertTrue(all(s['image'] and s['summary'] and 'video' not in s and 'image_bytes' not in s for s in stories))

    def test_quota_and_combined_order(self):
        stories = edition(sample(), NOW)['stories']
        self.assertEqual([sum(s['region']==r for s in stories) for r in ('国内','国际')], [4,6])
        self.assertEqual([s['rank'] for s in stories], [1,2,3,4,5,6,8,9,10,11])

    def test_duplicate_reporting_adds_heat_not_an_extra_slot(self):
        rows = sample()
        extra = dict(rows[0], source='独立来源', url='https://example.net/1')
        first = edition(rows+[extra, extra], NOW)['stories'][0]
        self.assertEqual(first['title'],rows[0]['title'])
        self.assertEqual(len(first['sources']),2)

    def test_other_publishers_likes_influence_score_but_not_displayed_primary_metrics(self):
        rows = sample()
        duplicate = dict(rows[0], source='第二来源', url='https://second.example/1', likes=99, summary='')
        first = edition(rows+[duplicate], NOW)['stories'][0]
        self.assertEqual(first['source'],rows[0]['source'])
        self.assertEqual(first['likes'],0)
        self.assertGreater(first['score'], 100 + 90 / rows[0]['rank'])

    def test_midnight_and_invalid_stories_do_not_fill(self):
        for ts in ('2025-06-30T15:59:59Z','2025-07-01T18:00:00+08:00','2025-07-01T07:00:00'):
            with self.subTest(ts=ts):
                with self.assertRaises(ValueError):
                    edition([dict(r,published=ts) if r['region']=='国内' else r for r in sample()],NOW)
        with self.assertRaises(ValueError):
            edition([dict(r,url='javascript:alert(1)') for r in sample()],NOW)

    def test_equal_heat_tiebreak_is_latest(self):
        stories = edition([dict(r,rank=None) for r in sample()], NOW)['stories']
        self.assertEqual(stories[0]['published'], NOW.isoformat())
        self.assertEqual(stories[0]['score'],0)

    def test_media_dedup_prune_and_preview(self):
        result, media = build_edition(sample(), NOW)
        self.assertEqual(list(media.keys()), [f'{PHOTO_HASH}.webp'])
        preview = build_preview(result)
        self.assertEqual((preview['date'], preview['updated']), (result['date'], result['updated']))
        self.assertEqual(len(preview['items']), 4)
        for item in preview['items']:
            self.assertEqual(sorted(item.keys()), ['region', 'source', 'title'])
        with tempfile.TemporaryDirectory() as tmp:
            media_dir = Path(tmp)
            stale = media_dir / ('deadbeef0000.webp')
            stale.write_bytes(b'old')
            sync_media(media_dir, media)
            self.assertEqual([p.name for p in sorted(media_dir.iterdir())], [f'{PHOTO_HASH}.webp'])
            self.assertFalse(stale.exists())

if __name__ == '__main__':
    unittest.main()
