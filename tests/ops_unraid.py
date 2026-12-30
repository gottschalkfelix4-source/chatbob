"""Run with uv run --frozen python -m tests.ops_unraid. No Unraid access, host paths or Docker socket in test."""

import json
import os
import re
import subprocess
import tempfile
from pathlib import Path
from xml.etree import ElementTree

BASE = "python:3.12-slim-trixie@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76"
FIXTURE = Path("/fixture")
STUB = r"""#!/usr/local/bin/python
import hashlib, json, os, sys
from pathlib import Path
program = Path(sys.argv[0]).name
args = sys.argv[1:]
case, work = os.environ["CASE"], Path(os.environ["HOME"])
version = os.environ["EXPECTED_VERSION"]
with (work / "actions").open("a") as out:
    print(json.dumps([program, *args]), file=out)
if program=="ip":
    print("55: docker0 inet 172.17.0.1/16 brd 172.17.255.255 scope global")
    print("56: br0 inet 192.168.11.17/24 brd 192.168.11.255 scope global")
elif program=="curl":
    dest=Path(args[args.index("--output")+1])
    asset=dest.name
    assert "--proto" in args and args[args.index("--proto")+1]=="=https"
    if asset in {"browser-seccomp.json","chatbob-browser.xml"}:
        assert args[-1]==f"https://github.com/gottschalkfelix4-source/chatbob/releases/download/v{version}/"+asset
        original=Path("/fixture", asset) if asset.endswith("xml") else Path("/browser-seccomp.json")
        dest.write_bytes(b"changed" if case=="bad-"+asset else original.read_bytes())
    elif asset.endswith(".xml"):
        assert args[-1]==f"https://raw.githubusercontent.com/gottschalkfelix4-source/chatbob/v{version}/deploy/unraid/"+asset
        data=Path("/fixture", asset).read_bytes()
        dest.write_bytes(data)
        if asset=="chatbob-office.xml":
            if case=="badxml": dest.write_bytes(data[:80])
            if case=="transfer": raise SystemExit(18)
    else:
        assert args[-1]==f"https://github.com/gottschalkfelix4-source/chatbob/releases/download/v{version}/"+asset
        names=["chatbob-amd64.tar.gz", "chatbob-office-amd64.tar.gz"]
        if asset=="SHA256SUMS":
            data="".join(hashlib.sha256(n.encode()).hexdigest()+"  "+n+"\n" for n in names)
            if case=="duplicate": data=data+data
            dest.write_text(data)
        else:
            assert asset in names
            dest.write_text("invalid" if case=="badsha" else asset)
elif program=="docker":
    cmd=args[0]
    if cmd=="context":
        print("ssh://not-a-local-context" if case=="remote" else "unix:///var/run/docker.sock")
    elif cmd=="info": print("linux/arm64" if case=="arm" else "linux/x86_64")
    elif cmd=="container": raise SystemExit(0 if case=="container" else 1)
    elif cmd=="volume":
        nonce=work/"nonce"
        if args[1]=="inspect":
            if nonce.exists(): print(nonce.read_text())
            elif case!="volume": raise SystemExit(1)
        elif args[1]=="create":
            nonce.write_text("other" if case=="race" else args[args.index("--label")+1].split("=")[1])
        elif args[1]=="rm":
            assert nonce.read_text()!="other"
            nonce.unlink()
        else: raise AssertionError(args)
    elif cmd=="pull":
        assert args[1:3]==["--platform","linux/amd64"]
        if case in {"fallback","badsha","duplicate"}: raise SystemExit(1)
    elif cmd=="load":
        path=Path(args[-1])
        assert path.read_text()==path.name
    elif cmd=="image": print("linux/amd64")
    elif cmd=="run":
        assert args[-2:]==[f"ghcr.io/gottschalkfelix4-source/chatbob:browser-{version}", "check"]
        assert {"--pull=never","--network=none","--rm","--init","--user=10001:10001","--read-only",
                "--cap-drop=ALL","--security-opt=no-new-privileges:true"} <= set(args)
        assert not any(a.startswith(("--volume","-v","--mount","--privileged","--publish")) for a in args)
        seccomp=next(a.split("=",2)[2] for a in args if a.startswith("--security-opt=seccomp="))
        assert Path(seccomp).read_bytes()==Path("/browser-seccomp.json").read_bytes()
        if case=="no-sandbox": raise SystemExit(1)
        print("Sandboxed Chromium is ready.")
    elif cmd=="create":
        name=args[args.index("--name")+1]
        assert args[-1]==f"ghcr.io/gottschalkfelix4-source/{name}:{version}"
        assert "--pull=never" in args
        print(("1" if name=="chatbob" else "2")*64)
    elif cmd=="start":
        if case=="appfail" and args[-1]=="1"*64:
            data=Path(os.environ["CHATBOB_APPDATA"], "data", "main")
            data.mkdir()
            (data/"saved").write_text("keep")
            raise SystemExit(1)
    elif cmd=="inspect":
        print("unhealthy" if case=="officefail" else "healthy")
    elif cmd=="rm": assert args[-1] in ["1"*64, "2"*64]
    elif cmd=="exec":
        assert args[-4:]==["python","-m","server.maintenance","setup-code"]
        print("SYNTHETIC_TTY_ONLY")
    else: raise AssertionError(args)
else: raise AssertionError(program)
"""


def interactive(env):
    import pty
    import select

    pid, fd = pty.fork()
    if pid == 0:
        os.execve("/bin/bash", ["bash", "/fixture/install.sh"], env)
    try:
        # Simulate the choices of an operator in a local terminal.
        os.write(fd, b"2\nj\n")
        output = b""
        while True:
            if not select.select([fd], [], [], 20)[0]:
                raise TimeoutError("Interactive installer stalled")
            try:
                block = os.read(fd, 4096)
            except OSError:
                break
            if not block:
                break
            output += block
    finally:
        os.close(fd)
    return os.waitpid(pid, 0)[1], output.decode()


def scenario(case):
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        appdata, templates = work / "chatbob", work / "templates"
        stubs = work / "stubs"
        stubs.mkdir()
        for name in ("docker", "curl", "ip"):
            cmd = stubs / name
            cmd.write_text(STUB)
            cmd.chmod(0o700)
        env = {
            "PATH": f"{stubs}:/usr/local/bin:/usr/bin:/bin",
            "HOME": str(work),
            "CASE": case,
            "EXPECTED_VERSION": os.environ["EXPECTED_VERSION"],
            "CHATBOB_APPDATA": str(appdata),
            "CHATBOB_TEMPLATES": str(templates),
            "CHATBOB_PORT": "18128",
        }
        if case == "remote_env":
            env["DOCKER_HOST"] = "ssh://invalid"
        if case == "badport":
            env["CHATBOB_PORT"] = "8177; false"
        if case == "global":
            env["CHATBOB_BIND"] = "0.0.0.0"
        if case == "template":
            templates.mkdir()
            (templates / "my-chatbob.xml").write_text("keep")
        if case == "occupied":
            appdata.mkdir()
            (appdata / "saved").write_text("keep")
        if case == "link":
            appdata.symlink_to(work)
        if case == "tty":
            rc, output = interactive(env)
        else:
            script = (FIXTURE / "install.sh").read_text()
            if case == "partial":
                script = script.rsplit('\ninstall_chatbob "$@"', 1)[0]
            p = subprocess.run(
                ["/bin/bash"],
                check=False,
                input=script,
                env=env,
                capture_output=True,
                text=True,
                timeout=20,
            )
            rc, output = p.returncode, p.stdout + p.stderr
            assert "SYNTHETIC_TTY_ONLY" not in output
        actions = work / "actions"
        calls = [json.loads(line) for line in actions.read_text().splitlines()] if actions.exists() else []
        docker = [row[1:] for row in calls if row[0] == "docker"]
        loads = [row for row in docker if row[0] == "load"]
        created = [row for row in docker if row[0] == "create"]
        removed = [row[-1] for row in docker if row[0] == "rm"]
        if case == "partial":
            assert not calls and not appdata.exists()
            return
        if case in {"success", "fallback", "tty"}:
            assert rc == 0, (case, output)
            assert len(loads) == (2 if case == "fallback" else 0)
            assert len(created) == 2 and not removed
            bind = "192.168.11.17" if case == "tty" else "127.0.0.1"
            origin = f"http://{bind}:18128"
            assert ("SYNTHETIC_TTY_ONLY" in output) == (case == "tty")
            assert any(row[0] == "exec" for row in docker) == (case == "tty")
            for row, name in zip(created, ("chatbob-office", "chatbob"), strict=True):
                template = (templates / f"my-{name}.xml").read_text()
                root = ElementTree.fromstring(template)
                assert root.findtext("Name") == name and row[-1] == root.findtext("Repository")
                assert root.findtext("Network") == row[row.index("--network") + 1]
                assert set(root.findtext("ExtraParams").split()) <= set(row)
                assert "net.unraid.docker.managed=dockerman" in row
                assert "SYNTHETIC_TTY_ONLY" not in template
                if name == "chatbob":
                    assert f"--publish={bind}:18128:8177/tcp" in row and origin + "/" == root.findtext(
                        "WebUI"
                    )
                    assert f"{appdata}/data:/data:rw" in row
                    for entry in root.findall("Config"):
                        target = entry.get("Target")
                        if target == "/data":
                            assert entry.text == str(appdata / "data")
                        else:
                            assert f"{target}={entry.text or ''}" in row
                else:
                    assert str(appdata) not in template and not any(str(appdata) in arg for arg in row)
            for name in ("data", "backups"):
                s = (appdata / name).stat()
                assert s.st_uid == s.st_gid == 10001 and s.st_mode & 0o777 == 0o700
            assert not list(appdata.glob(".install*"))
            return
        assert rc != 0, (case, output)
        if case in {"badxml", "transfer"}:
            assert not any(row[0] == "pull" for row in docker)
        if case in {"badsha", "duplicate"}:
            assert not loads
        if case == "appfail":
            assert removed == ["1" * 64, "2" * 64]
            assert (appdata / "data" / "main" / "saved").read_text() == "keep"
        elif case == "officefail":
            assert removed == ["2" * 64]
        else:
            assert not created and not removed
        if case == "template":
            assert (templates / "my-chatbob.xml").read_text() == "keep"
        else:
            assert not templates.exists()
        if case == "occupied":
            assert (appdata / "saved").read_text() == "keep"
        elif case == "link":
            assert appdata.is_symlink()
        elif case != "appfail":
            assert not appdata.exists()
        if case == "race":
            assert (work / "nonce").read_text() == "other"
        else:
            assert not (work / "nonce").exists()


def browser_scenario(case):
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        base = work / "dockerMan"
        base.mkdir()
        version = os.environ["EXPECTED_VERSION"]
        xml = base / "templates-user" / "my-chatbob-browser.xml"
        profile = base / "chatbob" / f"browser-seccomp-{version}.json"
        script = work / "prepare-browser.sh"
        script.write_text(
            (FIXTURE / script.name).read_text().replace("/boot/config/plugins/dockerMan", str(base))
        )
        for name in ("docker", "curl"):
            cmd = work / name
            cmd.write_text(STUB)
            cmd.chmod(0o700)
        env = {
            "PATH": f"{work}:/usr/local/bin:/usr/bin:/bin",
            "HOME": str(work),
            "CASE": case,
            "EXPECTED_VERSION": version,
        }
        command = ["bash", str(script)]
        if case == "offline":
            (work / "browser-seccomp.json").write_bytes(Path("/browser-seccomp.json").read_bytes())
            (work / "chatbob-browser.xml").write_bytes((FIXTURE / "chatbob-browser.xml").read_bytes())
            command.append("--offline")
        if case == "existing":
            xml.parent.mkdir()
            xml.write_text("custom")
        if case == "changed":
            profile.parent.mkdir()
            profile.write_text("custom")
        if case == "link":
            xml.parent.symlink_to(work)
        if case == "remote_env":
            env["DOCKER_HOST"] = "ssh://invalid"
        for _ in range(2 if case == "success" else 1):
            proc = subprocess.run(command, env=env, text=True, capture_output=True, timeout=20, check=False)
            success = case in {"success", "offline"}
            assert (proc.returncode == 0) == success, (case, proc.stdout, proc.stderr)
            if success:
                assert "Sandboxed Chromium is ready." in proc.stdout
                assert xml.read_bytes() == (FIXTURE / "chatbob-browser.xml").read_bytes()
                assert profile.read_bytes() == Path("/browser-seccomp.json").read_bytes()
            elif case == "existing":
                assert xml.read_text() == "custom"
            elif case == "changed":
                assert profile.read_text() == "custom" and not xml.exists()
            else:
                assert not xml.exists() and not profile.exists()
        actions = work / "actions"
        calls = [json.loads(line) for line in actions.read_text().splitlines()] if actions.exists() else []
        assert all(
            row[1] in ("context", "info", "pull", "image", "run") for row in calls if row[0] == "docker"
        )
        if case in {"offline", "remote", "remote_env", "arm", "link"}:
            assert all(row[0] != "curl" and row[1] != "pull" for row in calls)
        if case.startswith("bad-"):
            assert all(row[1] not in ("pull", "run") for row in calls)


def sandbox():
    assert Path("/.dockerenv").exists() and not Path("/var/run/docker.sock").exists()
    assert [d.name for d in Path("/sys/class/net").iterdir()] == ["lo"]
    subprocess.run(["bash", "-n", FIXTURE / "install.sh"], check=True)
    cases = [
        "partial",
        "success",
        "tty",
        "fallback",
        "transfer",
        "badxml",
        "badsha",
        "duplicate",
        "arm",
        "remote",
        "remote_env",
        "container",
        "volume",
        "race",
        "appfail",
        "officefail",
        "occupied",
        "template",
        "link",
        "badport",
        "global",
    ]
    for case in cases:
        scenario(case)
    browser_cases = [
        "success",
        "offline",
        "no-sandbox",
        "arm",
        "remote",
        "remote_env",
        "existing",
        "changed",
        "link",
        "bad-chatbob-browser.xml",
        "bad-browser-seccomp.json",
    ]
    for case in browser_cases:
        browser_scenario(case)
    print(
        json.dumps(
            {
                "isolatedLinux": True,
                "network": "none",
                "docker": "stub",
                "passed": len(cases) + len(browser_cases),
                "browser": browser_cases,
                "cases": cases,
            }
        )
    )


def host():
    here = Path(__file__).resolve()
    root = here.parents[1]
    version = json.loads((root / "package.json").read_text(encoding="utf-8"))["version"]
    assert re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version)
    endpoint = subprocess.check_output(
        ["docker", "context", "inspect", "--format", "{{.Endpoints.docker.Host}}"], text=True
    ).strip()
    if os.getenv("DOCKER_HOST") and not os.getenv("DOCKER_CONTEXT"):
        endpoint = os.environ["DOCKER_HOST"]
    assert endpoint.startswith(("npipe:////./pipe/", "unix:///")), "Local Docker only"
    subprocess.run(
        [
            "docker",
            "run",
            "--rm",
            "--network",
            "none",
            "--read-only",
            "--cap-drop=ALL",
            "--cap-add=CHOWN",
            "--cap-add=FOWNER",
            "--cap-add=DAC_OVERRIDE",
            "--security-opt=no-new-privileges",
            "--tmpfs",
            "/tmp:rw,exec,nosuid,nodev,size=24m,mode=1777",
            "--memory=128m",
            "--pids-limit=24",
            "--env",
            f"EXPECTED_VERSION={version}",
            "--mount",
            f"type=bind,source={root / 'deploy' / 'unraid'},target=/fixture,readonly",
            "--mount",
            f"type=bind,source={here},target=/proof.py,readonly",
            "--mount",
            f"type=bind,source={root / 'deploy' / 'browser-seccomp.json'},target=/browser-seccomp.json,readonly",
            BASE,
            "python",
            "-I",
            "/proof.py",
        ],
        check=True,
        timeout=180,
    )


if __name__ == "__main__":
    if str(__file__) == "/proof.py":
        sandbox()
    else:
        host()
