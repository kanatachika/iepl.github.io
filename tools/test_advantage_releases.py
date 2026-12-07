import unittest

from sync_advantage_releases import (
    build_snapshot,
    extract_zip_items,
    is_safe_https_url,
    normalize_sha256,
)


class AdvantageReleasesSyncTest(unittest.TestCase):
    def test_url_safety(self) -> None:
        self.assertTrue(
            is_safe_https_url(
                "https://github.com/kanatachika/iepl.github.io/releases/download/v1/demo.zip"
            )
        )
        self.assertFalse(is_safe_https_url("http://example.com/demo.zip"))
        self.assertFalse(is_safe_https_url("javascript:alert(1)"))
        self.assertFalse(is_safe_https_url("https://user:pw@example.com/demo.zip"))

    def test_normalize_sha256(self) -> None:
        digest = "A" * 64
        self.assertEqual(normalize_sha256(f"sha256:{digest}"), "a" * 64)
        self.assertEqual(normalize_sha256("not-a-hash"), "")

    def test_extract_zip_items_filters_drafts_and_non_zip(self) -> None:
        releases = [
            {
                "draft": True,
                "tag_name": "draft",
                "assets": [
                    {
                        "id": 1,
                        "name": "secret.zip",
                        "browser_download_url": "https://example.com/secret.zip",
                    }
                ],
            },
            {
                "draft": False,
                "prerelease": False,
                "tag_name": "v1.0",
                "name": "主归档包",
                "body": "测试说明",
                "html_url": "https://github.com/kanatachika/iepl.github.io/releases/tag/v1.0",
                "published_at": "2026-12-07T08:00:00Z",
                "assets": [
                    {
                        "id": 2,
                        "name": "checksums.txt",
                        "size": 100,
                        "state": "uploaded",
                        "browser_download_url": "https://github.com/kanatachika/iepl.github.io/releases/download/v1.0/checksums.txt",
                    },
                    {
                        "id": 3,
                        "name": "archive-900mb.zip",
                        "size": 943718400,
                        "download_count": 7,
                        "state": "uploaded",
                        "digest": "sha256:" + ("f" * 64),
                        "updated_at": "2026-12-07T09:00:00Z",
                        "browser_download_url": "https://github.com/kanatachika/iepl.github.io/releases/download/v1.0/archive-900mb.zip",
                    },
                ],
            },
        ]

        items = extract_zip_items(releases)
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["title"], "主归档包")
        self.assertEqual(items[0]["filename"], "archive-900mb.zip")
        self.assertEqual(items[0]["sizeBytes"], 943718400)
        self.assertEqual(items[0]["sha256"], "f" * 64)

        snap = build_snapshot(
            "kanatachika/iepl.github.io",
            releases,
            synced_at="2026-12-07T09:30:00Z",
        )
        self.assertEqual(snap["syncedAt"], "2026-12-07T09:30:00Z")
        self.assertEqual(len(snap["items"]), 1)


if __name__ == "__main__":
    unittest.main()
