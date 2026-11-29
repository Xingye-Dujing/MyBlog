# -*- coding: utf-8 -*-
"""Build plugin bundles, a development plugin root, and the online catalog.

    python desktop/build_plugins.py
    python desktop/build_plugins.py --tag v1.0.2

Outputs:
    build/plugin-dirs/<id>/                 # for running the hub from source
    dist/plugins/plugin-<id>-<version>.zip  # release assets
    dist/catalog.json                       # release asset (catalog.json)
"""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import tempfile
import zipfile
from pathlib import Path

from plugin_specs import BUILTIN_PLUGINS, DESKTOP_EXE_NAMES, VERSION
import offline

ROOT = Path(__file__).resolve().parent.parent
BUILD = ROOT / "build" / "plugin-dirs"
DIST = ROOT / "dist"
OUT = DIST / "plugins"
REPO = "Xingye-Dujing/my-blog"
GITHUB_REPO = "Xingye-Dujing/MyBlog"
# Gitee rejects attachments larger than 100 MB.  Oversized Windows assets are
# hosted on GitHub instead; catalog entries still pin version and checksum.
GITEE_MAX_ATTACHMENT = 100 * 1024 * 1024

FRAMEWORKS = {
    "win64": "OMM-ZEN-Framework-win64.zip",
    "macos-arm64": "OMM-ZEN-Framework-macOS-arm64.zip",
    "macos-x86_64": "OMM-ZEN-Framework-macOS-x86_64.zip",
}


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def zip_dir(source: Path, target: Path) -> None:
    """Zip a directory deterministically.

    The entries are written in a fixed order with a fixed timestamp, so
    rebuilding the same sources yields the same bytes (and therefore the same
    SHA-256).  Without this, every rebuild changed the archive only by its
    timestamps, and the published catalog checksum no longer matched the
    uploaded bundle.
    """
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists():
        target.unlink()
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for path in sorted(source.rglob("*")):
            if not path.is_file():
                continue
            name = path.relative_to(source).as_posix()
            info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            zf.writestr(info, path.read_bytes())


def main() -> None:
    parser = argparse.ArgumentParser(description="Build OMM-ZEN plugin bundles")
    parser.add_argument("--tag", default="v" + VERSION, help="release tag for download URLs")
    parser.add_argument("--base", default="", help="override release download base URL")
    args = parser.parse_args()

    if BUILD.exists():
        shutil.rmtree(BUILD)
    BUILD.mkdir(parents=True)
    OUT.mkdir(parents=True, exist_ok=True)

    base = args.base or "https://gitee.com/%s/releases/download/%s" % (REPO, args.tag)
    github_base = "https://github.com/%s/releases/download/%s" % (GITHUB_REPO, args.tag)
    # Version-independent addresses.  Both hosts resolve "latest" to the
    # newest published Release, so these links always yield the current
    # build without anyone having to update a version number by hand.
    gitee_latest = "https://gitee.com/%s/releases/download/latest" % REPO
    github_latest = "https://github.com/%s/releases/latest/download" % GITHUB_REPO
    catalog = {
        "schema": 1,
        "version": VERSION,
        "tag": args.tag,
        # macOS assets are too large for Gitee's 1 GB attachment quota and are
        # hosted on GitHub; Windows/plugins stay on Gitee for fast access,
        # except individual files above GITEE_MAX_ATTACHMENT.
        "base_url": github_base,
        "gitee_url": base,
        # Stable links that always point at the newest release.
        "latest_url": github_latest,
        "gitee_latest_url": gitee_latest,
        "plugins": [],
        "frameworks": {},
        "apps": {},
    }

    print("Building %d plugin bundles" % len(BUILTIN_PLUGINS))
    offline.ensure_tex2word_helper()
    for item in BUILTIN_PLUGINS:
        plugin_dir = offline.stage_plugin(item["id"], BUILD / item["id"])
        bundle_name = "plugin-%s-%s.zip" % (item["id"], item["version"] if "version" in item else VERSION)
        target = OUT / bundle_name
        zip_dir(plugin_dir, target)
        manifest = json.loads((plugin_dir / "plugin.json").read_text(encoding="utf-8"))
        catalog["plugins"].append(
            {
                "id": manifest["id"],
                "name": manifest["name"],
                "version": manifest["version"],
                "description": manifest["description"],
                "glyph": manifest["glyph"],
                "runtime": manifest["runtime"],
                "order": manifest["order"],
                "bundle": bundle_name,
                "url": base + "/" + bundle_name,
                "sha256": sha256(target),
                "size": target.stat().st_size,
            }
        )
        print(
            "  %-14s %-30s %6.1f MB"
            % (manifest["id"], manifest["name"], target.stat().st_size / 1024 / 1024)
        )

    for platform, asset in FRAMEWORKS.items():
        # "url" stays pinned to this release: it carries the SHA-256 of
        # exactly this file.  "latest_url" is the version-independent
        # address for people who just want the newest build.
        local = DIST / asset
        size = local.stat().st_size if local.is_file() else 0
        on_gitee = platform == "win64" and size <= GITEE_MAX_ATTACHMENT
        entry = {
            "url": ((base if on_gitee else github_base) + "/" + asset),
            "latest_url": ((gitee_latest if on_gitee else github_latest) + "/" + asset),
            "bundle": asset,
        }
        if local.is_file():
            entry["sha256"] = sha256(local)
            entry["size"] = size
        catalog["frameworks"][platform] = entry

    for app_id, name in DESKTOP_EXE_NAMES.items():
        local = DIST / (name + ".exe")
        if not local.is_file():
            continue
        bundle = name + ".exe"
        size = local.stat().st_size
        # The full workbench can exceed Gitee's attachment limit; use GitHub
        # for those binaries so self-update never points at a missing file.
        on_gitee = size <= GITEE_MAX_ATTACHMENT
        catalog["apps"][app_id] = {
            "version": VERSION,
            "url": ((base if on_gitee else github_base) + "/" + bundle),
            "latest_url": ((gitee_latest if on_gitee else github_latest) + "/" + bundle),
            "bundle": bundle,
            "sha256": sha256(local),
            "size": size,
        }

    catalog_path = DIST / "catalog.json"
    catalog_path.write_text(
        json.dumps(catalog, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    template_zip = DIST / "plugin-template.zip"
    # The template page consumes the shared visual assets via ../zen/*,
    # so the zip must carry the template and those trees.
    with tempfile.TemporaryDirectory() as tmp:
        stage = Path(tmp)
        shutil.copytree(ROOT / "plugin-template", stage / "plugin-template")
        for tree in ("foundation", "features", "products", "components", "canvas"):
            shutil.copytree(ROOT / "zen" / tree, stage / "zen" / tree)
        shutil.copy2(ROOT / "zen/zen.css", stage / "zen/zen.css")
        zip_dir(stage, template_zip)
    # 发布副本脱离 public/ 目录，相对链接会失效，改成绝对 GitHub 链接。
    spec_text = (ROOT / "plugin-spec.md").read_text(encoding="utf-8")
    spec_base = "https://github.com/Xingye-Dujing/MyBlog/blob/production/public/"
    spec_text = spec_text.replace(
        "desktop/PLUGIN-GUIDE.md", spec_base + "desktop/PLUGIN-GUIDE.md"
    ).replace("desktop/README.md", spec_base + "desktop/README.md")
    (DIST / "plugin-spec.md").write_text(spec_text, encoding="utf-8")
    print("\nCatalog: %s" % catalog_path)
    print("Template: %s" % template_zip)
    print("Spec: %s" % (DIST / "plugin-spec.md"))
    print("Plugin root for source runs: %s" % BUILD)
    print("Next: upload dist/plugins/*.zip, dist/catalog.json and dist/plugin-template.zip")


if __name__ == "__main__":
    main()
