"""Static DockerMan checks. The installer itself runs only in tests.ops_unraid's isolated Linux fixture."""

import hashlib
import json
import re
import tomllib
from pathlib import Path
from xml.etree import ElementTree

import pytest

ROOT = Path(__file__).resolve().parents[1]
DEPLOY = ROOT / "deploy" / "unraid"
VERSION = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]


def test_release_version_agrees_across_both_builds_and_boot():
    from fastapi.testclient import TestClient

    from server.main import app

    assert re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", VERSION)
    project = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))
    assert project["project"]["version"] == VERSION
    lock = json.loads((ROOT / "package-lock.json").read_text(encoding="utf-8"))
    assert lock["version"] == lock["packages"][""]["version"] == VERSION
    uv_lock = tomllib.loads((ROOT / "uv.lock").read_text(encoding="utf-8"))
    assert [row["version"] for row in uv_lock["package"] if row["name"] == "chatbob"] == [VERSION]
    assert TestClient(app).get("/api/boot").json()["version"] == VERSION


@pytest.mark.parametrize("name", ["chatbob", "chatbob-office"])
def test_xml_and_install_script_agree(name):
    script = (DEPLOY / "install.sh").read_text(encoding="utf-8")
    payload = (DEPLOY / (name + ".xml")).read_bytes().replace(b"\r\n", b"\n")
    root = ElementTree.fromstring(payload)
    assert root.tag == "Container" and root.get("version") == "2"
    assert root.findtext("Name") == name and root.findtext("Privileged") == "false"
    assert root.findtext("Repository") == f"ghcr.io/gottschalkfelix4-source/{name}:{VERSION}"
    assert root.findtext("TemplateURL").endswith(f"/v{VERSION}/deploy/unraid/{name}.xml")
    assert root.findtext("Icon").endswith(f"/v{VERSION}/public/bob.png")
    assert f'verify_file "$stage/{name}.xml" {hashlib.sha256(payload).hexdigest()}' in script
    assert script.rstrip().endswith('install_chatbob "$@"')
    assert not re.search(r"\b(?:eval|sudo)\b|--privileged|--network=host", script)
    assert not re.search(r"CHATBOB_(MASTER_KEY|SETUP_CODE)|\bsk-[a-zA-Z0-9_]{8}", script + payload.decode())
    extra = root.findtext("ExtraParams").split()
    assert {
        "--user=10001:10001",
        "--read-only",
        "--cap-drop=ALL",
        "--init",
        "--security-opt=no-new-privileges:true",
        "--pids-limit=192",
    } <= set(extra)
    assert any(p.startswith("--tmpfs=/tmp:rw,noexec,nosuid,nodev,") for p in extra)
    if name == "chatbob":
        assert root.findtext("Network") == "bridge"
        assert "--volume=chatbob-office-socket:/bridge:ro" in extra
        assert "--publish=127.0.0.1:8177:8177/tcp" in extra
        config = {row.attrib["Target"]: row.text for row in root.findall("Config")}
        assert config["/data"] == "/mnt/user/appdata/chatbob/data"
        assert config["CHATBOB_DATA"] == "/data/main"
        assert config["CHATBOB_ORIGIN"] == root.findtext("WebUI").rstrip("/")
    else:
        assert root.findtext("Network") == "none"
        assert "--volume=chatbob-office-socket:/bridge:rw" in extra
        assert not any(p.startswith("--publish") for p in extra)
        assert not root.findall("Config") and not root.findtext("WebUI")
        assert "/data" not in root.findtext("ExtraParams")


def test_browser_release_is_opt_in_and_limited_to_one_socket():
    name = "chatbob-browser"
    script = (DEPLOY / "prepare-browser.sh").read_text(encoding="utf-8")
    payload = (DEPLOY / f"{name}.xml").read_bytes().replace(b"\r\n", b"\n")
    profile = (DEPLOY.parent / "browser-seccomp.json").read_bytes().replace(b"\r\n", b"\n")
    root = ElementTree.fromstring(payload)
    assert root.findtext("Name") == name and root.findtext("Privileged") == "false"
    assert root.findtext("Repository") == f"ghcr.io/gottschalkfelix4-source/chatbob:browser-{VERSION}"
    assert root.findtext("TemplateURL").endswith(f"/v{VERSION}/deploy/unraid/{name}.xml")
    assert root.findtext("Network") == "none" and not root.findall("Config") and not root.findtext("WebUI")
    extra = root.findtext("ExtraParams").split()
    assert {
        "--init",
        "--read-only",
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges:true",
        "--user=10001:10001",
        "--pids-limit=256",
        "--memory=2g",
        "--shm-size=256m",
        f"--security-opt=seccomp=/boot/config/plugins/dockerMan/chatbob/browser-seccomp-{VERSION}.json",
    } <= set(extra)
    assert [v for v in extra if v.startswith("--volume")] == [
        "--volume=chatbob-browser-socket:/browser-bridge:rw"
    ]
    assert not any(
        v.startswith(("--publish", "--mount", "--privileged", "--cap-add", "--network", "--device"))
        for v in extra
    )
    assert f"local version={VERSION} " in script and script.rstrip().endswith('prepare_browser "$@"')
    assert f'verify_file "$stage/{name}.xml" {hashlib.sha256(payload).hexdigest()}' in script
    assert f'verify_file "$stage/browser-seccomp.json" {hashlib.sha256(profile).hexdigest()}' in script
    assert not re.search(r"\b(?:eval|sudo)\b|--privileged|--network=host", script)
    policy = json.loads(profile)
    assert policy["defaultAction"] == "SCMP_ACT_ERRNO"
    sockets = [r for r in policy["syscalls"] if "socket" in r["names"] and r["action"] == "SCMP_ACT_ALLOW"]
    assert [r["args"] for r in sockets] == [[{"index": 0, "op": "SCMP_CMP_EQ", "value": 1}]]


@pytest.mark.parametrize(
    "filename", ["Dockerfile", "deploy/office.Dockerfile", "deploy/browser.Dockerfile"]
)
def test_version_and_revision_on_the_runtime_image(filename):
    runtime = (ROOT / filename).read_text(encoding="utf-8").rsplit("\nFROM ", 1)[-1]
    assert "ARG CHATBOB_REVISION=local" in runtime
    assert f'org.opencontainers.image.version="{VERSION}"' in runtime
    assert 'org.opencontainers.image.revision="$CHATBOB_REVISION"' in runtime
