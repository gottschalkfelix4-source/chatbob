"""Networkless conversion worker. Only fixed format pairs and bounded byte frames."""
import os
import re
import shutil
import socketserver
import subprocess
import tempfile
from pathlib import Path

SOCKET = "/bridge/office.sock"
FORMATS = {"xlsx":"pdf", "docx":"pdf", "pptx":"pdf", "odt":"docx", "ods":"xlsx", "odp":"pptx",
           "doc":"docx", "xls":"xlsx", "ppt":"pptx", "png":"txt"}
LIMIT = 48*1024*1024
AV_LIMIT = 32 * 1024 * 1024
AV = re.compile(r"av-(audio|frame-(0|[1-9][0-9]{0,4}))-(wav|mp3|ogg|mp4|webm)")
DEMUX = {"wav": "wav", "mp3": "mp3", "ogg": "ogg", "mp4": "mov", "webm": "matroska"}


def av_limits():
    # The Unix socket server is single-threaded. Apply the limits only in the child.
    import resource

    for kind, limit in (
        (resource.RLIMIT_CPU, 25),
        (resource.RLIMIT_AS, 1280 * 1024 * 1024),
        (resource.RLIMIT_FSIZE, 22 * 1024 * 1024),
        (resource.RLIMIT_NOFILE, 64),
        (resource.RLIMIT_CORE, 0),
    ):
        resource.setrlimit(kind, (limit, limit))


def convert_av(match, data):
    _, timestamp, ext = match.groups()
    frame = timestamp is not None
    if not 0 < len(data) <= AV_LIMIT or (frame and (ext not in ("mp4", "webm") or int(timestamp) >= 36000)):
        raise ValueError()
    with tempfile.TemporaryDirectory() as work:
        src = Path(work) / ("input." + ext)
        dst = Path(work) / ("frame.jpg" if frame else "clip.wav")
        src.write_bytes(data)
        binary = "/usr/bin/ffmpeg" if os.name == "posix" else shutil.which("ffmpeg")
        cmd = [
            binary, "-nostdin", "-hide_banner", "-loglevel", "error", "-nostats",
            "-max_alloc", "67108864", "-protocol_whitelist", "file",
            "-probesize", "8388608", "-analyzeduration", "5000000",
            "-threads", "1", "-filter_threads", "1", "-max_pixels", "16777216", "-f", DEMUX[ext],
        ]
        if ext == "mp4":
            cmd += ["-enable_drefs", "0", "-use_absolute_path", "0"]
        if frame:
            cmd += ["-ss", timestamp]
        cmd += ["-i", str(src), "-map_metadata", "-1", "-map_chapters", "-1", "-sn", "-dn", "-threads", "1"]
        if frame:
            cmd += [
                "-map", "0:v:0", "-an", "-vf",
                r"scale=w=min(768\,iw):h=min(768\,ih):force_original_aspect_ratio=decrease",
                "-frames:v", "1", "-q:v", "3", "-c:v", "mjpeg", "-f", "image2",
            ]
        else:
            # One second beyond the server limit lets the caller reject overlong inputs.
            cmd += ["-map", "0:a:0", "-vn", "-t", "601", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", "-f", "wav"]
        env = {"HOME": work, "TMPDIR": work, "OMP_NUM_THREADS": "1", "OPENBLAS_NUM_THREADS": "1"}
        if os.name == "nt":
            env["SystemRoot"] = os.environ["SystemRoot"]
        proc = subprocess.Popen(
            [*cmd, str(dst)], cwd=work, env=env, stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True,
            preexec_fn=av_limits if os.name == "posix" else None,  # noqa: PLW1509 - single-threaded UnixStreamServer
        )
        try:
            proc.wait(timeout=30)
        except subprocess.TimeoutExpired:
            if os.name == "posix":
                os.killpg(proc.pid, 9)
            else:
                proc.kill()
            proc.wait()
            raise
        limit = (2 if frame else 20) * 1024 * 1024
        if proc.returncode or dst.is_symlink() or not dst.is_file() or not 0 < dst.stat().st_size <= limit:
            raise ValueError()
        return dst.read_bytes()


def convert(ext, data):
    if match := AV.fullmatch(ext):
        return convert_av(match, data)
    if ext not in FORMATS:
        raise ValueError()
    with tempfile.TemporaryDirectory() as work:
        base=Path(work)
        src=base/("input."+ext)
        src.write_bytes(data)
        if ext=="png":
            cmd=["tesseract", str(src), str(base/"input"), "-l","deu+eng"]
        else:
            profile=base/"profile"
            (profile/"user").mkdir(parents=True)
            (profile/"user"/"registrymodifications.xcu").write_text(
                '<oor:items xmlns:oor="http://openoffice.org/2001/registry">'
                '<item oor:path="/org.openoffice.Office.Common/Security/Scripting">'
                '<prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item>'
                '</oor:items>')
            cmd=["soffice","-env:UserInstallation="+profile.as_uri(),"--headless","--nologo","--nodefault",
                 "--norestore","--convert-to",FORMATS[ext],"--outdir",work,str(src)]
        proc=subprocess.Popen(cmd,cwd=work,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,
                              stdin=subprocess.DEVNULL,start_new_session=True)
        try:
            proc.wait(timeout=45)
        except subprocess.TimeoutExpired:
            os.killpg(proc.pid,9)
            proc.wait()
            raise
        dst=src.with_suffix("."+FORMATS[ext])
        if proc.returncode or dst.is_symlink() or dst.stat().st_size>LIMIT:
            raise ValueError()
        return dst.read_bytes()


class Job(socketserver.StreamRequestHandler):
    def handle(self):
        try:
            self.request.settimeout(55)
            line=self.rfile.readline(64)
            if line==b"PING\n":
                self.wfile.write(b"PONG\n")
                return
            ext,size=line.decode("ascii").split()
            limit = AV_LIMIT if AV.fullmatch(ext) else LIMIT if ext in FORMATS else 0
            if not 0<int(size)<=limit:
                raise ValueError()
            raw=self.rfile.read(int(size))
            if len(raw)!=int(size):
                raise ValueError()
            result=convert(ext,raw)
            self.wfile.write(str(len(result)).encode()+b"\n"+result)
        except (ValueError, OSError, subprocess.SubprocessError):
            self.wfile.write(b"-1\n")

    def finish(self):
        try:
            super().finish()
        except OSError:
            pass


if __name__=="__main__":
    Path(SOCKET).unlink(missing_ok=True)
    with socketserver.UnixStreamServer(SOCKET,Job) as server:
        os.chmod(SOCKET,0o600)
        server.serve_forever()
