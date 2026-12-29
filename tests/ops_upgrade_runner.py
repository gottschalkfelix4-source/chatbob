"""Inner T27 driver, installed only in a freshly allocated scratch directory."""

import os
import subprocess
import sys
from pathlib import Path

CHILD = """
import os,runpy,sys
def network_guard(event, arguments):
    if event=="socket.getaddrinfo":
        raise RuntimeError("The fixture must never resolve a service")
    # Windows asyncio creates a socketpair via an ephemeral loopback listener.
    if event=="socket.connect":
        target=arguments[1]
        if not (isinstance(target,tuple) and target[0] in ("127.0.0.1","::1") and target[1]>=49152):
            raise RuntimeError("No outbound connections permitted in T27")
sys.addaudithook(network_guard)
sys.path.insert(0,os.getcwd())
runpy.run_path(sys.argv.pop(1),run_name="__main__")
"""


def execute():
    root = Path(__file__).resolve().parent
    mode = sys.argv[1]
    if mode == "sources":
        assert root.name.startswith("chatbob-t27-")
    else:
        assert mode in ("reference", "candidate") and root == Path("/tmp") and os.geteuid() == 10001
    assert not sys.flags.optimize
    legacy = Path("/app") if mode == "reference" else root / "legacy"
    current = Path("/app") if mode == "candidate" else root / "current"
    allowed = {"PATH", "SYSTEMROOT", "WINDIR", "COMSPEC", "LANG", "LC_ALL", "TZ"}
    env = {k: v for k, v in os.environ.items() if k.upper() in allowed}
    env.update(HOME=str(root), USERPROFILE=str(root), TMPDIR=str(root), TEMP=str(root), TMP=str(root))
    for action, program, slot in (
        ("seed", legacy, "live"),
        ("upgrade", current, "live"),
        ("reject", legacy, "live"),
        ("rollback", legacy, "absent"),
        ("rollforward", current, "rollback"),
        ("changes", current, "live"),
        ("offline", current, "absent"),
        ("verify", current, "restore-old-online"),
        ("verify", current, "restore-new-online"),
        ("verify", current, "restore-old-offline"),
        ("verify", current, "restore-new-offline"),
    ):
        env["CHATBOB_DATA"] = str(root / slot)
        subprocess.run(
            [sys.executable, "-I", "-B", "-c", CHILD, str(root / "scenario.py"), action],
            cwd=program,
            check=True,
            env=env,
            timeout=90,
        )
    print("T27 OK")


if __name__ == "__main__":
    execute()
