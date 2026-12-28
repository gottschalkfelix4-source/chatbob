"""Run with the same constraints as the optional docker sidecar, no outside data."""

import subprocess

PROGRAM = r"""
import sys
sys.path.insert(0,"/")
import worker

def run(lang,code,files=None):
    data=worker.evaluate(dict(lang=lang,code=code,files=files or {}))
    print(lang,data["state"],data["ms"],data["stdout"][:95],data["stderr"][:60])
    return data

values={"Wert.txt":"4"}
assert run("py","print(int(files['Wert.txt'])*150)",values)["stdout"].strip()=="600"
assert run("js","console.log(Number(files['Wert.txt'])*150)",values)["stdout"].strip()=="600"
assert run("py","import csv,statistics;print(statistics.mean([1,2,3]))")["stdout"].strip()=="2"
assert run("py","print(len(files))")["stdout"].strip()=="0"
assert run("py","import os;print(os.path.exists('/worker.py'), os.path.exists('/code-bridge'), os.getenv('CHATBOB_TEST_MARKER'))")["stdout"].strip()=="False False None"
assert run("js","console.log(typeof fetch, typeof process, Object.keys(files).length)")["stdout"].strip()=="undefined undefined 0"
assert run("py","print('A'*150000)")["state"]=="output"
assert run("py","while True: pass")["state"]=="limit"
assert run("js","for (;;) {}")["state"]=="limit"
assert run("py","raise ValueError('Beispiel')")["state"]=="failed"
assert run("js","console.log(3+4)")["stdout"].strip()=="7"
"""
if __name__ == "__main__":
    subprocess.run(
        [
            "docker",
            "run",
            "-i",
            "--rm",
            "--network",
            "none",
            "--read-only",
            "--memory",
            "384m",
            "--cpus=1",
            "--cap-drop",
            "ALL",
            "--security-opt",
            "no-new-privileges",
            "--tmpfs",
            "/tmp:rw,noexec,nosuid,nodev,size=16m,mode=1777",
            "--pids-limit",
            "32",
            "--env",
            "CHATBOB_TEST_MARKER=test",
            "--entrypoint",
            "python",
            "chatbob-code:dev",
            "-I",
            "-",
        ],
        input=PROGRAM.encode(),
        check=True,
        timeout=60,
    )
