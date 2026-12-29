"""Synthetic Vite output used to check the release asset gate without building first."""

import shutil

import pytest

from .ops_assets import PUBLIC, check_assets


@pytest.fixture
def site(tmp_path):
    dist = tmp_path / "dist"
    shutil.copytree(PUBLIC, dist)
    assets = dist / "assets"
    assets.mkdir()
    (dist / "index.html").write_text(
        '<link rel="icon" href="./bob.svg">'
        '<link rel="apple-touch-icon" href="./bob.png">'
        '<link rel="manifest" href="./chatbob.webmanifest">'
        '<link rel="stylesheet" href="./assets/app.css">'
        '<script type="module" src="./assets/app.js"></script>',
        encoding="utf-8",
    )
    (assets / "app.js").write_text("1", encoding="utf-8")
    (assets / "app.css").write_text(
        '@font-face{src:url("./font.woff2")} .icon{background:url(data:image/png;base64,QQ==)}',
        encoding="utf-8",
    )
    (assets / "font.woff2").write_bytes(b"fixture")
    return dist


def test_assets_accept_current_manifest_and_reject_stale_worker(site):
    assert check_assets(site) >= 5
    (site / "task-worker.js").write_bytes(b"stale")
    with pytest.raises(AssertionError, match="task-worker.js"):
        check_assets(site)


@pytest.mark.parametrize("item", ["app.js", "app.css", "font.woff2"])
def test_assets_reject_missing_bundles_and_fonts(site, item):
    (site / "assets" / item).unlink()
    with pytest.raises(AssertionError):
        check_assets(site)


def test_assets_reject_origin_root_urls_under_proxy_prefix(site):
    html = site / "index.html"
    html.write_text(html.read_text(encoding="utf-8").replace("./assets/", "/assets/"), encoding="utf-8")
    with pytest.raises(AssertionError):
        check_assets(site)
