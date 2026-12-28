"""Generate small local, unvoiced single-colour video fixtures only."""

import shutil
import subprocess

FFMPEG = shutil.which("ffmpeg")


def silent_film(tmp_path, ext="mp4"):
    out = tmp_path / ("synthetic." + ext)
    video, audio = ("libx264", "aac") if ext == "mp4" else ("libvpx", "libopus")
    subprocess.run(
        [
            FFMPEG,
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostdin",
            "-f",
            "lavfi",
            "-i",
            "color=c=blue:s=64x48:r=1:d=3",
            "-f",
            "lavfi",
            "-i",
            "anullsrc=r=16000:cl=mono",
            "-t",
            "3",
            "-c:v",
            video,
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            audio,
            "-threads",
            "1",
            "-y",
            str(out),
        ],
        check=True,
        timeout=12,
    )
    return out.read_bytes()
