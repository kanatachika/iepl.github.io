"""Build one complete Beijing-day edition; never replace a good file with a partial one."""
import argparse
import base64
import hashlib
import json
import os
import re
import tempfile
import unicodedata
from datetime import datetime, timedelta, timezone
from difflib import SequenceMatcher
from math import log2
from pathlib import Path
from urllib.parse import urlsplit

BEIJING = timezone(timedelta(hours=8))
OUTPUT = Path(__file__).resolve().parents[1] / 'p/daily-news/edition.json'
QUOTAS = {'国内': 4, '国际': 6}
MAX_MEDIA_BYTES = 120 * 1024
MAX_MEDIA_DIMENSION = 640
MEDIA_RE = re.compile(r'^\./media/([a-f0-9]{12})\.webp$')
DATA_URI_RE = re.compile(r'^data:image/(?:jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$')


def title_key(title):
    return ''.join(c for c in unicodedata.normalize('NFKC', title).lower() if c.isalnum())


def _valid_dim(value):
    return type(value) is int and 0 < value <= MAX_MEDIA_DIMENSION


def _valid_media_row(row):
    image = row.get('image')
    if not isinstance(image, str):
        return False
    match = MEDIA_RE.fullmatch(image)
    if not match:
        return False
    raw = row.get('image_bytes')
    if raw is not None:
        if (not isinstance(raw, (bytes, bytearray)) or len(raw) > MAX_MEDIA_BYTES
                or raw[:4] != b'RIFF' or raw[8:12] != b'WEBP'
                or hashlib.sha256(raw).hexdigest()[:12] != match.group(1)):
            return False
    return True


def build_edition(rows, now):
    now = now.astimezone(BEIJING)
    groups = []
    for row in rows:
        try:
            dt = datetime.fromisoformat(row['published'].replace('Z', '+00:00'))
            url = urlsplit(row['url'])
            if (dt.tzinfo is None or dt > now or dt.astimezone(BEIJING).date() != now.date()
                    or row['region'] not in QUOTAS or url.scheme != 'https' or not url.hostname
                    or url.username or url.password or not row['source'].strip()):
                continue
            key = title_key(row['title'])
            if len(key) < 4:
                continue
        except (ValueError, KeyError, TypeError, AttributeError):
            continue
        rank = row.get('rank')
        row = {**row, 'rank': rank if type(rank) is int and rank > 0 else None,
               'published': dt.astimezone(BEIJING).isoformat(timespec='seconds')}
        event = row.get('event')
        for group in groups:
            first, initial = group[0]
            if (row['url'] == first['url'] or (event and event == first.get('event')) or key == initial
                    or (min(len(key), len(initial)) >= 10 and SequenceMatcher(None, key, initial).ratio() >= .78)):
                group.append((row, key))
                break
        else:
            groups.append([(row, key)])
    stories = []
    media_lookup = {}
    for group in groups:
        items = [r for r, _ in group]
        eligible = [r for r in items if _valid_media_row(r)
                    and isinstance(r.get('image_source'), str) and r['image_source'].startswith('https://')
                    and isinstance(r.get('summary'), str)
                    and len(title_key(r['summary']).replace(title_key(r['title']), '')) >= 16]
        if not eligible:
            continue
        best = max(eligible, key=lambda r: r['published'])
        sources = sorted({r['source'] for r in items})
        rank = min((r['rank'] for r in items if r['rank']), default=None)
        # Each extra publisher outweighs any single placement. Recency is only a tie-break.
        likes = max((r['likes'] for r in items if type(r.get('likes')) is int and r['likes'] >= 0), default=0)
        comments = max((r['comments'] for r in items if type(r.get('comments')) is int and r['comments'] >= 0), default=0)
        score = round(100 * (len(sources) - 1) + (90 / rank if rank else 0) + min(9, log2(1 + likes + comments)), 2)
        story = {k: best.get(k) for k in ('region', 'title', 'url', 'source', 'published', 'summary', 'image', 'image_source')} | {
            'sources': sources,
            'rank': best['rank'],
            'likes': best.get('likes', 0),
            'comments': best.get('comments', 0),
            'score': score,
        }
        if _valid_dim(best.get('image_width')) and _valid_dim(best.get('image_height')):
            story['image_width'] = best['image_width']
            story['image_height'] = best['image_height']
        if best.get('image_bytes') is not None:
            filename = story['image'].removeprefix('./media/')
            media_lookup[filename] = bytes(best['image_bytes'])
        stories.append(story)
    stories.sort(key=lambda s: (-s['score'], -datetime.fromisoformat(s['published']).timestamp(), s['url']))
    counts = dict.fromkeys(QUOTAS, 0)
    selected = []
    for story in stories:
        region = story['region']
        if counts[region] < QUOTAS[region]:
            selected.append(story)
            counts[region] += 1
    if counts != QUOTAS:
        raise ValueError(f'Incomplete edition {now.date()}: {counts}; existing snapshot unchanged')
    media = {}
    for story in selected:
        filename = story['image'].removeprefix('./media/')
        if filename in media_lookup:
            media[filename] = media_lookup[filename]
    result = {'date': now.date().isoformat(), 'updated': now.isoformat(timespec='seconds'), 'stories': selected}
    return result, media


def edition(rows, now):
    result, _ = build_edition(rows, now)
    return result


def build_preview(result):
    return {
        'date': result['date'],
        'updated': result['updated'],
        'items': [
            {'region': s['region'], 'title': s['title'], 'source': s['source']}
            for s in result['stories'][:4]
        ],
    }


def write_bytes_atomic(dest, data):
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode='wb', dir=dest.parent, delete=False) as f:
        f.write(data)
        tmp = f.name
    os.replace(tmp, dest)


def write_json_atomic(dest, payload, compact=False):
    text = (json.dumps(payload, ensure_ascii=False, separators=(',', ':'), allow_nan=False)
            if compact else json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False)) + '\n'
    write_bytes_atomic(dest, text.encode('utf-8'))


def sync_media(media_dir, media_map):
    media_dir.mkdir(parents=True, exist_ok=True)
    for filename, data in sorted(media_map.items()):
        if not re.fullmatch(r'[a-f0-9]{12}\.webp', filename):
            raise ValueError(f'Invalid media filename: {filename}')
        target = media_dir / filename
        if not target.exists() or target.read_bytes() != data:
            write_bytes_atomic(target, data)
    for existing in media_dir.iterdir():
        if existing.is_file() and existing.suffix.lower() == '.webp' and existing.name not in media_map:
            existing.unlink()


def migrate_legacy_edition(legacy_path):
    from news_images import normalize

    raw_data = json.loads(Path(legacy_path).read_text(encoding='utf-8'))
    stories = []
    media = {}
    for story in raw_data['stories']:
        new_story = dict(story)
        img_val = new_story.get('image', '')
        match = DATA_URI_RE.fullmatch(img_val)
        if not match:
            raise ValueError(f'Story image is not an inline data URI: {img_val[:40]!r}')
        img_raw = base64.b64decode(match.group(1), validate=True)
        photo = normalize(img_raw)
        filename = f'{photo.sha256}.webp'
        media[filename] = photo.data
        new_story['image'] = f'./media/{filename}'
        new_story['image_width'] = photo.width
        new_story['image_height'] = photo.height
        stories.append(new_story)
    result = {
        'date': raw_data['date'],
        'updated': raw_data['updated'],
        'stories': stories,
    }
    return result, media


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=OUTPUT)
    parser.add_argument('--preview-output', type=Path, default=None)
    parser.add_argument('--media-dir', type=Path, default=None)
    parser.add_argument('--allow-incomplete', action='store_true')
    parser.add_argument('--migrate-from', type=Path, default=None)
    args = parser.parse_args()

    dest = args.output
    preview_dest = args.preview_output or (dest.parent / 'preview.json')
    media_dir = args.media_dir or (dest.parent / 'media')

    if args.migrate_from is not None:
        result, media = migrate_legacy_edition(args.migrate_from)
        sync_media(media_dir, media)
        write_json_atomic(dest, result, compact=True)
        write_json_atomic(preview_dest, build_preview(result), compact=True)
        print(f"Migrated snapshot for {result['date']}: {len(result['stories'])} stories, {len(media)} unique WebP image(s)")
        return

    from news_sources import collect
    now = datetime.now(BEIJING)
    try:
        result, media = build_edition(collect(now), now)
    except ValueError as exc:
        if args.allow_incomplete and str(exc).startswith('Incomplete edition'):
            print(f'::notice::{exc}')
            print(f'Skipped incomplete edition: {exc}')
            return
        raise

    preview = build_preview(result)
    sync_media(media_dir, media)
    if dest.exists():
        old = json.loads(dest.read_text(encoding='utf-8'))
        if old.get('date') == result['date'] and old.get('stories') == result['stories']:
            if not preview_dest.exists():
                write_json_atomic(preview_dest, preview, compact=True)
            print('Same edition; no write')
            return
    write_json_atomic(dest, result, compact=True)
    write_json_atomic(preview_dest, preview, compact=True)
    print(f"Published snapshot for {result['date']}: {len(result['stories'])} stories, {len(media)} unique WebP image(s)")


if __name__ == '__main__':
    main()
