"""Generate a silent six-second video entirely from constant test text and zeros."""

import io
import subprocess

from PIL import Image, ImageDraw, ImageFont

from deploy.office_worker import convert
from tests.av_fixtures import FFMPEG
from tests.document_checks_worker import ocr_bridge


def frame(text: str):
    sheet = Image.new("RGB", (720, 360), "white")
    draw = ImageDraw.Draw(sheet)
    draw.text((360, 185), text, fill="black", font=ImageFont.load_default(size=60), anchor="mm")
    return sheet


def jpeg(text: str):
    buf = io.BytesIO()
    frame(text).save(buf, "JPEG", quality=95)
    return buf.getvalue()


def fixture(folder):
    assert FFMPEG, "Local ffmpeg required"
    dest = folder / "rechnung.webm"
    data = frame("RECHNUNG 4711").tobytes() * 6 + frame("SUMME 385 EUR").tobytes() * 6
    subprocess.run(
        [
            FFMPEG,
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostdin",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "-s",
            "720x360",
            "-framerate",
            "2",
            "-i",
            "pipe:0",
            "-f",
            "lavfi",
            "-i",
            "anullsrc=r=16000:cl=mono",
            "-t",
            "6",
            "-c:v",
            "libvpx",
            "-g",
            "2",
            "-b:v",
            "640k",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "libopus",
            "-threads",
            "1",
            "-map_metadata",
            "-1",
            "-y",
            str(dest),
        ],
        check=True,
        input=data,
        timeout=18,
    )
    return dest.read_bytes()


def worker(allowed):
    def run(raw: bytes, task: str):
        if task == "png":
            return ocr_bridge(raw, task)
        # Native test ffmpeg is restricted to this exact synthetic fixture.
        if raw != allowed or task not in {"av-audio-webm", *(f"av-frame-{i}-webm" for i in range(6))}:
            raise ValueError("Only the generated test clip may be processed")
        return convert(task, raw)

    return run
