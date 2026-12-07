#!/usr/bin/env python3
"""Sync public GitHub Releases .zip assets into p/advantage/releases-cache.json."""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import sys
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

DEFAULT_REPO = "kanatachika/iepl.github.io"
SHA256_RE = re.compile(r"^(?:sha256:)?([a-fA-F0-9]{64})$")


def is_safe_https_url(value: Any) -> bool:
    if not isinstance(value, str):
        return False
    cleaned = value.strip()
    if not cleaned:
        return False
    try:
        parsed = urllib.parse.urlsplit(cleaned)
    except ValueError:
        return False
    return (
        parsed.scheme == "https"
        and bool(parsed.hostname)
        and parsed.username is None
        and parsed.password is None
        and parsed.port is None
    )


def is_zip_asset(name: str, url: str) -> bool:
    if name.strip().lower().endswith(".zip"):
        return True
    try:
        path = urllib.parse.unquote(urllib.parse.urlsplit(url).path)
        return path.lower().endswith(".zip")
    except ValueError:
        return False


def normalize_sha256(raw: Any) -> str:
    if not isinstance(raw, str):
        return ""
    match = SHA256_RE.match(raw.strip())
    return match.group(1).lower() if match else ""


def extract_zip_items(
    releases: list[dict[str, Any]],
    *,
    tag_prefix: str = "",
) -> list[dict[str, Any]]:
    prefix = tag_prefix.strip()
    items: list[dict[str, Any]] = []

    for rel in releases:
        if not isinstance(rel, dict) or rel.get("draft") is True:
            continue
        tag = str(rel.get("tag_name") or "").strip()
        if prefix and not tag.startswith(prefix):
            continue

        raw_assets = rel.get("assets")
        if not isinstance(raw_assets, list):
            continue

        zip_assets: list[dict[str, Any]] = []
        for asset in raw_assets:
            if not isinstance(asset, dict):
                continue
            state = asset.get("state")
            if state and state != "uploaded":
                continue
            url = str(asset.get("browser_download_url") or "").strip()
            name = str(asset.get("name") or "").strip()
            if not is_safe_https_url(url) or not is_zip_asset(name, url):
                continue
            zip_assets.append(asset)

        rel_name = str(rel.get("name") or "").strip()
        rel_body = str(rel.get("body") or "").strip()
        rel_html_url = str(rel.get("html_url") or "").strip()
        rel_published = str(rel.get("published_at") or rel.get("created_at") or "").strip()
        is_prerelease = rel.get("prerelease") is True

        for asset in zip_assets:
            asset_url = str(asset["browser_download_url"]).strip()
            asset_name = str(asset.get("name") or "").strip()
            if not asset_name:
                asset_name = urllib.parse.unquote(
                    urllib.parse.urlsplit(asset_url).path.rsplit("/", 1)[-1]
                ) or "archive.zip"

            display_title = (
                rel_name
                if len(zip_assets) == 1 and rel_name
                else re.sub(r"\.zip$", "", asset_name, flags=re.IGNORECASE)
            )
            size_val = asset.get("size")
            size_bytes = int(size_val) if isinstance(size_val, int) and size_val >= 0 else None
            dl_val = asset.get("download_count")
            downloads = int(dl_val) if isinstance(dl_val, int) and dl_val >= 0 else None
            updated_at = str(asset.get("updated_at") or "").strip() or rel_published
            description = str(asset.get("label") or "").strip() or rel_body

            items.append(
                {
                    "id": f"gh-{asset.get('id') or asset_url}",
                    "title": display_title,
                    "filename": asset_name,
                    "url": asset_url,
                    "releaseUrl": rel_html_url if is_safe_https_url(rel_html_url) else "",
                    "version": tag,
                    "sizeBytes": size_bytes,
                    "updatedAt": updated_at,
                    "downloads": downloads,
                    "sha256": normalize_sha256(asset.get("digest")),
                    "description": description,
                    "tags": ["预览版"] if is_prerelease else [],
                    "source": "GitHub Releases",
                }
            )

    items.sort(key=lambda item: (item.get("updatedAt") or "", item.get("filename") or ""), reverse=True)
    return items


def fetch_releases(repo: str, token: str | None = None) -> list[dict[str, Any]]:
    url = f"https://api.github.com/repos/{repo}/releases?per_page=100"
    headers = {
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "tachika-advantage-sync",
    }
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=20) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    if not isinstance(data, list):
        raise ValueError("Unexpected GitHub Releases response shape")
    return data


def build_snapshot(
    repo: str,
    releases: list[dict[str, Any]],
    *,
    tag_prefix: str = "",
    synced_at: str | None = None,
) -> dict[str, Any]:
    timestamp = synced_at or dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    return {
        "repo": repo,
        "syncedAt": timestamp,
        "items": extract_zip_items(releases, tag_prefix=tag_prefix),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", DEFAULT_REPO))
    parser.add_argument("--manifest", default="p/advantage/files.json")
    parser.add_argument("--output", default="p/advantage/releases-cache.json")
    args = parser.parse_args(argv)

    repo = args.repo.strip() or DEFAULT_REPO
    tag_prefix = ""
    manifest_path = Path(args.manifest)
    if manifest_path.is_file():
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        if isinstance(manifest, dict):
            if isinstance(manifest.get("repo"), str) and manifest["repo"].strip():
                repo = manifest["repo"].strip()
            if isinstance(manifest.get("releaseTagPrefix"), str):
                tag_prefix = manifest["releaseTagPrefix"].strip()

    token = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN")
    releases = fetch_releases(repo, token=token)
    snapshot = build_snapshot(repo, releases, tag_prefix=tag_prefix)

    out_path = Path(args.output)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(snapshot, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Synced {len(snapshot['items'])} zip asset(s) from {repo} -> {out_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
