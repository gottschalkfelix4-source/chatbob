"""Build-stage-only pinned Wasmtime and WASI interpreters. No network at runtime."""
import hashlib
from io import BytesIO
from pathlib import Path
import sys
import tarfile
import time
from urllib.request import urlopen
from zipfile import ZipFile


def artifact(path,sha):
    for i in range(3):
        try:
            with urlopen("https://github.com/"+path,timeout=60) as r:
                body=r.read(100*1024*1024)
        except OSError:
            if i==2:
                raise
            time.sleep(2**i)
            continue
        if hashlib.sha256(body).hexdigest()!=sha:
            raise RuntimeError("Release checksum mismatch")
        return body


arch,digest={
    "amd64":("x86_64","d9ba28a44c5eef07c6ca9290264433087895a601aef48ba7ea37d92922fdca9b"),
    "arm64":("aarch64","58149ae79333e859908004dfeeac34648bf47b69a82e255a7971693365f829ca")
}[sys.argv[1]]
dist=f"wasmtime-v52.0.1-{arch}-linux"
with tarfile.open(fileobj=BytesIO(artifact(f"bytecodealliance/wasmtime/releases/download/v52.0.1/{dist}.tar.xz",digest))) as tar:
    for name in ("wasmtime","LICENSE"):
        file=Path(name if name=="wasmtime" else "LICENSE.wasmtime")
        file.write_bytes(tar.extractfile(dist+"/"+name).read())
        file.chmod(0o755)
with ZipFile(BytesIO(artifact("brettcannon/cpython-wasi-build/releases/download/v3.15.3/python-3.15.3-wasi_sdk-33.zip",
      "5c16423350e8ea3fc91d197ba17a3bff79e3ff17e4378c8e47f8f69be277ae09"))) as archive:
    for name in archive.namelist():
        if name.startswith("lib/") or name in ("python.wasm","LICENSE"):
            archive.extract(name)
Path("qjs.wasm").write_bytes(artifact("quickjs-ng/quickjs/releases/download/v0.19.0/qjs-wasi.wasm",
      "bfc10fe54bea5428cc25c90284eefa06e91f48ec57c4c5c2407f838da61d4f22"))
