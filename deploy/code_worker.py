"""Single-job, networkless worker. Only immutable, build-time WASI modules can be launched."""
import json
import os
from pathlib import Path
import resource
import socket
import socketserver
import subprocess
import tempfile
import time

ADDRESS="/code-bridge/runner.sock"
LIMIT=1024*1024
OUT=65536
MAX_WALL=4
RUN=["/runtime/wasmtime","run","--allow-precompiled","-C","cache=n","-W","fuel=16000000000",
     "-W","timeout=3s","-W","max-memory-size=100663296","-S","tcp=n","-S","udp=n","-S","inherit-network=n"]
COMMANDS={
    "py":[*RUN,"--env","PYTHONHOME=/","--dir","/runtime/lib::/lib","/runtime/python.cwasm","-B","-S","-"],
    "js":[*RUN,"/runtime/qjs.cwasm","-"]
}


def limits():
    for k,n in [(resource.RLIMIT_FSIZE,OUT),(resource.RLIMIT_CPU,4),(resource.RLIMIT_CORE,0),
                (resource.RLIMIT_NOFILE,64)]:
        resource.setrlimit(k,(n,n))


def evaluate(job,closed=lambda:False):
    start=time.monotonic()
    files=job["files"]
    if not isinstance(files,dict) or not all(isinstance(k,str) and isinstance(v,str) for k,v in files.items()):
        raise ValueError()
    lang=job["lang"]
    command=COMMANDS[lang]
    if lang=="py":
        data="files="+ascii(files)+"\nexec(compile("+ascii(job["code"])+", 'editor.py', 'exec'))\n"
    else:
        data="const files=JSON.parse("+json.dumps(json.dumps(files))+");\n"+job["code"]+"\n"
    with tempfile.TemporaryFile() as src,tempfile.TemporaryFile() as out,tempfile.TemporaryFile() as err:
        src.write(data.encode())
        src.seek(0)
        proc=subprocess.Popen(command,stdin=src,stdout=out,stderr=err,env={"HOME":"/tmp"},cwd="/",
                              preexec_fn=limits,close_fds=True)
        status="done"
        try:
            while proc.poll() is None:
                if closed():
                    status="cancelled"
                    break
                if time.monotonic()-start>MAX_WALL:
                    status="limit"
                    break
                if os.fstat(out.fileno()).st_size>=OUT or os.fstat(err.fileno()).st_size>=OUT:
                    status="output"
                    break
                time.sleep(.015)
        finally:
            if proc.poll() is None:
                proc.kill()
            proc.wait()
        out.seek(0)
        err.seek(0)
        stdout=out.read(OUT).decode("utf-8","replace")
        stderr=err.read(OUT).decode("utf-8","replace")
        if status=="done" and proc.returncode:
            status="failed"
        if len(stdout)>=OUT or len(stderr)>=OUT:
            status="output"
        if "wasm trap:" in stderr or "Error: failed to run main module" in stderr:
            status="limit"
            stderr=""
        return {"state":status,"stdout":stdout,"stderr":stderr[:6000],"ms":round((time.monotonic()-start)*1000)}


class Job(socketserver.StreamRequestHandler):
    def handle(self):
        try:
            self.request.settimeout(4)
            line=self.rfile.readline(24)
            if line==b"PING\n":
                self.wfile.write(b"PONG\n")
                return
            count=int(line)
            if not 0<count<=LIMIT:
                raise ValueError()
            data=self.rfile.read(count)
            if len(data)!=count:
                return
            def closed():
                import select
                return bool(select.select([self.request],[],[],0)[0])
            result=evaluate(json.loads(data),closed)
        except Exception:
            result={"state":"error","stdout":"","stderr":"","ms":0}
        try:
            self.wfile.write(json.dumps(result,ensure_ascii=False).encode("utf-8","replace")+b"\n")
        except OSError:
            pass


if __name__=="__main__":
    Path(ADDRESS).unlink(missing_ok=True)
    with socketserver.UnixStreamServer(ADDRESS,Job) as server:
        os.chmod(ADDRESS,0o600)
        server.serve_forever()
