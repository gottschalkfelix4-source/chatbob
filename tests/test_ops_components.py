"""Verify the documented direct dependency inventory entirely from project-local files."""

import json
import re
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TABLE = (ROOT / "docs" / "COMPONENTS.md").read_text(encoding="utf-8")


def inventory():
    rows = {}
    for line in TABLE.splitlines():
        if line.startswith("| `"):
            _, name, version, license_name, role, _ = [s.strip() for s in line.split("|")]
            name, version = name.strip("`"), version.strip("`")
            assert name not in rows and license_name and role, name
            rows[name] = (version, license_name)
    return rows


def test_direct_packages_and_lock_versions_match_documented_inventory():
    rows = inventory()
    project = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))
    locked = tomllib.loads((ROOT / "uv.lock").read_text(encoding="utf-8"))
    py = [*project["project"]["dependencies"], *project["dependency-groups"]["dev"]]
    for requirement in py:
        name = re.split("[^a-zA-Z0-9._-]", requirement, maxsplit=1)[0].lower()
        pin, _ = rows.pop(name)
        assert {p["version"] for p in locked["package"] if p["name"] == name} == {pin}, name
    app = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    js = json.loads((ROOT / "package-lock.json").read_text(encoding="utf-8"))["packages"]
    for field in ("dependencies", "devDependencies"):
        assert js[""][field] == app[field]
        for name in app[field]:
            metadata = js["node_modules/" + name]
            assert rows.pop(name) == (metadata["version"], metadata["license"]), name
    assert rows == {}


def test_operational_reference_links_are_project_files():
    for name in (
        "COMPONENTS",
        "DATA",
        "OPERATIONS",
        "OPERATIONS-TESTS",
        "PROVIDER-CHECKS",
        "UPGRADE-CHECKS",
    ):
        source = ROOT / "docs" / (name + ".md")
        for href in re.findall(r"\]\(([^)]+)\)", source.read_text(encoding="utf-8")):
            if "://" in href or href.startswith("#"):
                continue
            path = (source.parent / href.split("#")[0]).resolve()
            assert path.is_relative_to(ROOT) and path.is_file(), (source.name, href)
            if "#" in href and path.suffix == ".md":
                anchors = {
                    re.sub(r"[^\w -]", "", heading.lower()).replace(" ", "-")
                    for heading in re.findall(r"^#+ (.+)$", path.read_text(encoding="utf-8"), re.MULTILINE)
                }
                assert href.split("#", 1)[1] in anchors, (source.name, href)


def test_data_matrix_includes_every_storage_table():
    schema = "\n".join(
        (ROOT / "server" / name).read_text(encoding="utf-8") for name in ("schema.sql", "task_events.py")
    )
    tables = set(re.findall(r"CREATE TABLE IF NOT EXISTS\s+(\w+)", schema, re.IGNORECASE))
    data = (ROOT / "docs" / "DATA.md").read_text(encoding="utf-8")
    matrix = data.split("## Daten- und Zustandsmatrix", 1)[1].split("\n## ", 1)[0]
    assert {"accounts", "task_event_sources", "usage", "library_visits"} <= tables
    assert tables <= set(re.findall(r"`(\w+)`", matrix))
