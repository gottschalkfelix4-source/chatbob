"""T27: isolated upgrades from a trusted local image or an exact local Git release.

Never contact a registry or fetch Git objects. The source-only path uses this Python
environment for both generations and new directories under the OS temporary directory.
A Docker run uses only one local runtime, receives test inputs via stdin and has no mounts.
"""

from __future__ import annotations

import argparse
import io
import re
import subprocess
import sys
import tarfile
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
LOADER = r"""
import os,subprocess,sys,tarfile
assert os.geteuid()==10001 and not sys.flags.optimize
os.umask(0o077)
with tarfile.open(fileobj=sys.stdin.buffer,mode="r|gz") as bundle:
    bundle.extractall("/tmp",filter="data")
subprocess.run([sys.executable,"-I","-B","/tmp/driver.py",sys.argv[1]],cwd="/tmp",check=True)
"""


def reference_source(commit):
    if not re.fullmatch(r"[a-f0-9]{40}", commit):
        raise ValueError("Provide the full trusted release commit hash.")
    archive = subprocess.check_output(
        ["git", "--no-lazy-fetch", "archive", "--format=tar", commit, "--", "server"],
        cwd=ROOT,
        timeout=30,
    )
    files = {}
    with tarfile.open(fileobj=io.BytesIO(archive), mode="r:") as source:
        for member in source:
            if member.isdir():
                continue
            if not member.isfile() or not re.fullmatch(
                r"server/(?:[\w-]+/)*[\w-]+\.(?:py|sql)", member.name
            ):
                if member.name.endswith((".py", ".sql")):
                    raise RuntimeError("Unexpected archive path")
                continue
            files["legacy/" + member.name] = source.extractfile(member).read()
    if not {"legacy/server/main.py", "legacy/server/schema.sql"} <= files.keys():
        raise ValueError("Incomplete release source")
    print("Local reference", commit, flush=True)
    return files


def payload(commit=None, *, candidate=False):
    out = io.BytesIO()
    with tarfile.open(mode="w:gz", fileobj=out) as bundle:
        paths = {
            "scenario.py": ROOT / "tests" / "ops_upgrade_scenario.py",
            "driver.py": ROOT / "tests" / "ops_upgrade_runner.py",
        }
        if not candidate:
            paths["current/server/schema.sql"] = ROOT / "server" / "schema.sql"
            for source in sorted((ROOT / "server").rglob("*.py")):
                paths["current/" + source.relative_to(ROOT).as_posix()] = source
        content = reference_source(commit) if commit else {}
        for name, source in paths.items():
            source.resolve().relative_to(ROOT)
            if source.is_symlink() or not source.is_file():
                raise RuntimeError("Only ordinary source files are permitted.")
            content[name] = source.read_bytes()
        digest = sha256()
        for name, body in sorted(content.items()):
            if name.startswith("current/"):
                digest.update(name.encode() + b"\x00" + sha256(body).digest())
            info = tarfile.TarInfo(name)
            info.size = len(body)
            info.mode = 0o600
            bundle.addfile(info, io.BytesIO(body))
    if not candidate:
        print("Current server source digest", digest.hexdigest(), flush=True)
    return out.getvalue()


def sources(commit):
    with TemporaryDirectory(prefix="chatbob-t27-") as workdir:
        with tarfile.open(fileobj=io.BytesIO(payload(commit)), mode="r:gz") as bundle:
            bundle.extractall(workdir, filter="data")
        subprocess.run(
            [sys.executable, "-I", "-B", "driver.py", "sources"],
            cwd=workdir,
            check=True,
            timeout=300,
        )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--image", action="append", help="Local reference image. Repeat to check multiple generations."
    )
    parser.add_argument("--source-commit", help="Exact trusted local release SHA, no remote access")
    parser.add_argument(
        "--candidate-image", help="Use this local candidate image instead of the current source"
    )
    opts = parser.parse_args()
    if opts.source_commit:
        if opts.image:
            parser.error("Choose a reference commit or reference images, not both.")
        if opts.candidate_image:
            run(parser, opts.candidate_image, commit=opts.source_commit)
        else:
            sources(opts.source_commit)
        return
    if opts.candidate_image:
        parser.error("--candidate-image requires --source-commit")
    images = opts.image or ["chatbob-web:rollback-0.1.1", "chatbob-web:release-0.1.2"]
    for image in images:
        run(parser, image)


def run(parser, image, *, commit=None):
    if not re.fullmatch(r"[a-z0-9][A-Za-z0-9_./:@-]{0,255}", image):
        parser.error("Expected a local image.")
    content_id = subprocess.check_output(
        ["docker", "image", "inspect", "--format", "{{.Id}}", image], text=True, timeout=15
    ).strip()
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", content_id):
        raise RuntimeError("No matching local image.")
    print("Candidate image" if commit else "Local reference", image, content_id, flush=True)
    subprocess.run(
        [
            "docker",
            "run",
            "--rm",
            "--pull=never",
            "--network=none",
            "--read-only",
            "--tmpfs",
            "/tmp:rw,noexec,nosuid,nodev,size=256m,uid=10001,gid=10001,mode=700",
            "--cap-drop=ALL",
            "--security-opt=no-new-privileges",
            "--pids-limit=64",
            "--cpus=1",
            "--memory=768m",
            "--user=10001:10001",
            "--no-healthcheck",
            "-i",
            "--entrypoint",
            "python",
            content_id,
            "-c",
            LOADER,
            "candidate" if commit else "reference",
        ],
        input=payload(commit, candidate=bool(commit)),
        check=True,
        timeout=300,
    )


if __name__ == "__main__":
    main()
