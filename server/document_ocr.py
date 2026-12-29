"""OCR is a local, page-bound derivative. Source bytes and native PDF text stay intact."""

import re

from .db import check

SCAN_NOTICE = "OCR erforderlich · "


def possible_scan(page, text, coverage=None):
    """Include a large scanned attachment beside a native heading or paragraph."""
    if not text.strip():
        return True
    substantial = len(text.strip()) > 80
    coverage = coverage or {}
    if coverage.get("INLINE IMAGE", 0) >= 0.18:
        return True
    resources = page.get("/Resources")
    objects = resources.get_object().get("/XObject") if resources else None
    if objects:
        for name, ref in objects.get_object().items():
            if substantial and coverage.get(name, 0) < 0.18:
                continue  # Do not mark a native article because of a small logo.
            image = ref.get_object()
            if (
                image.get("/Subtype") == "/Image"
                and int(image.get("/Width", 0)) >= 300
                and int(image.get("/Height", 0)) >= 100
            ):
                return True
    return False


def recognition(data):
    check(len(data) <= 2_000_000, "OCR-Ergebnis zu groß", 413)
    text = data.decode("utf-8", errors="replace").replace("\0", "").strip()
    check(len(text) < 500_000, "OCR-Ergebnis zu groß", 413)
    check(
        any(ch.isalnum() for ch in text),
        "Kein lesbarer Text erkannt · leere oder schwer lesbare Seite prüfen",
        422,
    )
    return text


def pending(parsed):
    return [page["page"] for page in parsed.get("pages", []) if page["scan"]]


def keep_native(native, recognized):
    """Keep existing text missed by OCR without duplicating matching lines."""

    def key(line):
        value = " ".join(line.split())
        # A printed title separator often comes back as a dash. Only fold
        # separators between letters. Keep numeric signs and amounts exact.
        return re.sub(r"(?<=[^\W\d_]) [·•–—-] (?=[^\W\d_])", " · ", value)

    original = {key(line): line for line in native.splitlines() if line.strip()}
    lines = recognized.splitlines()
    existing = {key(line) for line in lines}
    extra = [line for line in native.splitlines() if line.strip() and key(line) not in existing]
    return "\n".join([*extra, *(original.get(key(line), line) for line in lines)])


def update_metadata(meta, anchors, remaining):
    """Keep library status and page warnings consistent after individual successes."""
    meta["searchable"] = bool(anchors)
    if meta["type"] == "pdf":
        meta["ocrPending"] = remaining
        meta["warnings"] = [s for s in meta["warnings"] if not s.startswith(SCAN_NOTICE)]
        if remaining:
            meta["warnings"].append(SCAN_NOTICE + ", ".join(map(str, remaining)))
    return meta


def apply_ocr(parsed, entries):
    """Reconstruct the search and display state for a *specific* file version."""
    if parsed["type"] not in ("image", "pdf"):
        return parsed
    results = {a["anchor"]: a for a in entries if a.get("ocr")}
    if parsed["type"] == "image":
        if result := results.get("Bild"):
            parsed["anchors"] = [result]
            parsed["ocrText"] = result["text"]
        return parsed
    anchors = []
    for page in parsed["pages"]:
        key = "PDF" + str(page["page"])
        if result := results.get(key):
            page.update(text=result["text"], ocr=True, scan=False)
            anchors.append(result)
        else:
            if page["text"].strip():
                anchors.append({"anchor": key, "text": page["text"]})
    parsed["anchors"] = anchors
    update_metadata(parsed, anchors, pending(parsed))
    return parsed
