"""T27: run a local 0.1.1 or 0.1.2 and the working tree in one disposable, isolated container.

The only accepted input is an existing local image name or digest. Nothing is mounted.
The current app files are passed through stdin to a tmpfs with the synthetic fixture.
"""

from __future__ import annotations

import argparse
import io
import re
import subprocess
import tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LOADER = r"""
import os,subprocess,sys,tarfile
assert os.geteuid()!=0 and not sys.flags.optimize
os.umask(0o077)
with tarfile.open(fileobj=sys.stdin.buffer,mode="r|gz") as bundle:
    bundle.extractall("/tmp",filter="data")
env={k:v for k,v in os.environ.items() if not k.startswith("CHATBOB_")}
env.update(PYTHONDONTWRITEBYTECODE="1",HOME="/tmp",TMPDIR="/tmp")
for action,program,slot in (
    ("seed","/app","live"),
    ("upgrade","/tmp/current","live"),
    ("reject","/app","live"),
    ("rollback","/app","absent"),
    ("rollforward","/tmp/current","rollback"),
    ("changes","/tmp/current","live"),
    ("offline","/tmp/current","absent"),
    ("verify","/tmp/current","restore-old-online"),
    ("verify","/tmp/current","restore-new-online"),
    ("verify","/tmp/current","restore-old-offline"),
    ("verify","/tmp/current","restore-new-offline"),
):
    env["CHATBOB_DATA"]="/tmp/"+slot
    subprocess.run([sys.executable,"-c","import runpy;runpy.run_path('/tmp/scenario.py',run_name='__main__')",action],
                   cwd=program,check=True,env=env,timeout=90)
print("T27 OK")
"""


def payload():
    out = io.BytesIO()
    with tarfile.open(mode="w:gz", fileobj=out) as bundle:
        paths = {
            "scenario.py": ROOT / "tests" / "ops_upgrade_scenario.py",
            "current/server/schema.sql": ROOT / "server" / "schema.sql",
        }
        for source in sorted((ROOT / "server").rglob("*.py")):
            paths["current/" + source.relative_to(ROOT).as_posix()] = source
        for name, source in paths.items():
            source.resolve().relative_to(ROOT)
            if source.is_symlink() or not source.is_file():
                raise RuntimeError("Only ordinary source files are permitted.")
            body = source.read_bytes()
            info = tarfile.TarInfo(name)
            info.size = len(body)
            info.mode = 0o600
            bundle.addfile(info, io.BytesIO(body))
    return out.getvalue()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--image", action="append", help="Local reference image. Repeat to check multiple generations."
    )
    images = parser.parse_args().image or ["chatbob-web:rollback-0.1.1", "chatbob-web:release-0.1.2"]
    for image in images:
        run(parser, image)


def run(parser, image):
    if not re.fullmatch(r"[a-z0-9][A-Za-z0-9_./:@-]{0,255}", image):
        parser.error("Expected a local 0.1.1 or 0.1.2 image.")
    content_id = subprocess.check_output(
        ["docker", "image", "inspect", "--format", "{{.Id}}", image], text=True, timeout=15
    ).strip()
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", content_id):
        raise RuntimeError("No matching local image.")
    print("Local reference", image, content_id, flush=True)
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
        ],
        input=payload(),
        check=True,
        timeout=300,
    )


if __name__ == "__main__":
    main()
