"""Verify the Vite output or a copy of the exact dist directory from the built image."""

import argparse
import json
import re
from html.parser import HTMLParser
from pathlib import Path, PurePosixPath

PUBLIC = Path(__file__).resolve().parents[1] / "public"
ESSENTIAL = {"bob.png", "bob.svg", "capture.js", "chatbob.webmanifest", "task-worker.js"}


class Entry(HTMLParser):
    def __init__(self):
        super().__init__()
        self.files = set()

    def handle_starttag(self, tag, attrs):
        if tag in {"link", "script"}:
            values = dict(attrs)
            self.files.add(values["src" if tag == "script" else "href"])


def check_assets(dist, public=PUBLIC):
    """No HTTP or redirects. Only check local relative paths in the target directory."""
    expected = {p.relative_to(public) for p in public.rglob("*") if p.is_file()}
    assert ESSENTIAL <= {p.as_posix() for p in expected}, "Required public asset missing from source"
    for path in expected:
        data = (public / path).read_bytes()
        assert data and data == (dist / path).read_bytes(), f"Stale or empty public asset: {path}"
    html = Entry()
    html.feed((dist / "index.html").read_text(encoding="utf-8"))
    html.close()
    assert {"./chatbob.webmanifest", "./bob.png", "./bob.svg"} <= html.files
    assert any(p.startswith("./assets/") and p.endswith(".js") for p in html.files)
    assert any(p.startswith("./assets/") and p.endswith(".css") for p in html.files)
    manifest = json.loads((dist / "chatbob.webmanifest").read_text(encoding="utf-8"))
    assert manifest["start_url"] == manifest["scope"] == "./" and manifest["display"] == "standalone"
    icons = {icon["src"] for icon in manifest["icons"]}
    assert {"./bob.png", "./bob.svg"} <= icons
    for name in sorted(html.files | icons):
        assert name.startswith("./") and ".." not in PurePosixPath(name).parts, name
        path = dist / name
        assert path.resolve().is_relative_to(dist.resolve()) and path.is_file() and path.stat().st_size
        if name.endswith(".css"):
            for match in re.finditer(r"""url\(['"]?([^'")]+)""", path.read_text(encoding="utf-8")):
                url = match[1]
                if url.startswith(("data:", "#")):
                    continue
                asset = (path.parent / url.split("?", 1)[0].split("#", 1)[0]).resolve()
                assert asset.is_relative_to(dist.resolve()) and asset.is_file() and asset.stat().st_size, (
                    url
                )
    return len(expected)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dist", type=Path)
    if not __debug__:
        parser.error("Checks require assertions")
    print(
        f"Web entry point, styles, icons, manifest and {check_assets(parser.parse_args().dist)} public assets verified."
    )
