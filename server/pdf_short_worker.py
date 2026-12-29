"""One-shot rasterization. No files, forms, scripts, text extraction or saved document."""

import base64
import io
import json
import sys


def limits():
    if sys.platform.startswith("linux"):
        import resource

        for key, cap in (
            (resource.RLIMIT_AS, 640 * 1024**2),
            (resource.RLIMIT_CPU, 8),
            (resource.RLIMIT_CORE, 0),
            (resource.RLIMIT_FSIZE, 0),
        ):
            _, hard = resource.getrlimit(key)
            bound = cap if hard == resource.RLIM_INFINITY else min(cap, hard)
            resource.setrlimit(key, (bound, bound))


def run():
    limits()
    import pypdfium2 as pdf

    envelope = sys.stdin.buffer.read(12 * 1024**2 + 517)
    n = int.from_bytes(envelope[:2], "big")
    start = int.from_bytes(envelope[2:4], "big")
    if not 0 < n <= 512 or not 1 <= start <= 400 or len(envelope) > 12 * 1024**2 + n + 4:
        return 10
    password = envelope[4 : 4 + n].decode("utf-8")
    if not password or "\0" in password:
        return 10
    data = envelope[4 + n :]
    del envelope
    with pdf.PdfDocument(data, password=password) as doc:
        del password
        if pdf.raw.FPDF_GetSecurityHandlerRevision(doc) < 0:
            return 10
        if not start <= len(doc) <= 400:
            return 11
        images = []
        total = 0
        for index in range(start - 1, min(len(doc), start + 5)):
            page = doc[index]
            try:
                w, h = page.get_size()
                if not 0 < w <= 100_000 or not 0 < h <= 100_000:
                    return 12
                bmp = page.render(scale=min(2, 1600 / max(w, h)), draw_annots=False)
                try:
                    output = io.BytesIO()
                    bmp.to_pil().convert("RGB").save(output, "JPEG", quality=91)
                finally:
                    bmp.close()
                total += output.tell()
                if total > 6 * 1024**2:
                    return 12
                images.append(base64.b64encode(output.getvalue()).decode("ascii"))
            finally:
                page.close()
        sys.stdout.write(json.dumps({"count": len(doc), "start": start, "pages": images}))
        return 0


if __name__ == "__main__":
    try:
        status = run()
    except Exception:  # noqa: BLE001 - never emit buffer, password or parser diagnostics
        status = 10
    sys.exit(status)
