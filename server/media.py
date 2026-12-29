"""Confirmed media jobs. Only the configured provider host is ever contacted."""

from __future__ import annotations

import asyncio
import base64
import binascii
import json
import re
import wave
from contextlib import suppress
from io import BytesIO
from typing import Literal

import aiohttp
from fastapi import APIRouter, HTTPException
from PIL import Image, ImageDraw, ImageOps
from pydantic import BaseModel, ConfigDict, Field

from .auth import User
from .chat import confirm
from .db import check, cipher, db, decode, digest, encode, ident, now, valid
from .documents import read, store
from .fileguard import IMAGES, LIMIT, MIME
from .formats import render
from .network import bounded, contains_secret, request, route
from .policy import current, info, listing, make, policy_local, require
from .providers import external, service_for
from .quotas import file_budget, record, reserve

router = APIRouter(prefix="/api/media")
workers: dict[str, asyncio.Task] = {}
ACTIVE = ("queued", "running")
POLL = 2.0


class Reference(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    id: str = Field(min_length=1, max_length=128)
    rev: int = Field(ge=1, le=2**53)


class Region(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)
    x: float = Field(ge=0, lt=1)
    y: float = Field(ge=0, lt=1)
    w: float = Field(gt=0, le=1)
    h: float = Field(gt=0, le=1)


class Generation(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)
    request: str = Field(pattern=r"^[a-zA-Z0-9_-]{12,100}$")
    kind: Literal["image", "video", "audio"]
    prompt: str = Field(min_length=1, max_length=3000)
    local: bool = False
    project: str | None = Field(default=None, min_length=1, max_length=128)
    references: list[Reference] = Field(default_factory=list, max_length=4)
    masks: list[Region] = Field(default_factory=list, max_length=12)
    size: str | None = Field(default=None, max_length=24)
    format: Literal["png", "jpeg", "webp", "legacy"] | None = None
    seconds: int | None = Field(default=None, ge=1, le=30)
    approval: str | None = Field(default=None, max_length=2048)

    def validate_options(self):
        valid(self.prompt, 3000)
        check(
            len({ref.id for ref in self.references}) == len(self.references), "Doppeltes Referenzbild", 422
        )
        if self.kind == "image":
            check(
                self.size in ("512x512", "1024x1024", "1024x1536", "1536x1024")
                and self.format
                and self.seconds is None,
                "Bildgröße und Format prüfen",
                422,
            )
            check(not self.masks or self.references, "Maske erfordert ein Referenzbild", 422)
            for box in self.masks:
                check(
                    box.x + box.w <= 1.000001 and box.y + box.h <= 1.000001,
                    "Maske außerhalb des Bildes",
                    422,
                )
        elif self.kind == "video":
            check(
                self.seconds in (4, 8, 12)
                and self.size in ("1280x720", "720x1280")
                and not self.masks
                and not self.format
                and len(self.references) <= 1,
                "Videoformat oder Laufzeit prüfen",
                422,
            )
        else:
            check(
                self.seconds
                and not self.size
                and not self.format
                and not self.references
                and not self.masks,
                "Audioformat oder Laufzeit prüfen",
                422,
            )

    def fingerprint(self):
        return digest(encode(self.model_dump(exclude={"approval"})))


def target(c, user, body):
    """Repeat the same access, file, model and price checks up to the final write."""
    user.need("media")
    user.need("upload")
    local = body.local
    refs = []
    project = require(c, user, body.project, "project", "edit") if body.project else None
    if project:
        local = local or policy_local(c, project)
    for ref in body.references:
        f = require(c, user, ref.id, "file", "use")
        check(not f["expires"] and f["meta"]["ext"] in IMAGES, "Dauerhaftes Referenzbild auswählen", 422)
        check(f["project"] == body.project, "Referenz und Ziel müssen im selben Bereich liegen", 403)
        check(ref.rev == f["rev"], "Referenzbild geändert · Auswahl aktualisieren", 409)
        check(f["meta"]["size"] <= 12 * 1024 * 1024, "Referenzbild über 12 MiB", 413)
        local = local or policy_local(c, f)
        refs.append({"id": ref.id, "rev": ref.rev, "name": f["name"], "size": f["meta"]["size"]})
    check(sum(r["size"] for r in refs) <= 24 * 1024 * 1024, "Referenzbilder über 24 MiB", 413)
    # This lookup itself never dispatches a request. The complete result forms
    # part of a session-bound preview that must be confirmed before execution.
    co, service, key = service_for(c, user, body.kind, local, True)
    cfg = co["meta"]
    check(
        not cfg.get("allowedModels") or service["model"] in cfg["allowedModels"], "Modell nicht freigegeben"
    )
    action = "editImage" if body.kind == "image" and refs else body.kind
    url = route(cfg, action, service["model"])
    price = service.get("unitPrice")
    cost = price * (body.seconds or 1) if price is not None else None
    plan = {
        "provider": co["name"],
        "connection": co["id"],
        "revision": co["rev"],
        "model": service["model"],
        "target": url,
        "external": external(co),
        "local": local,
        "project": project["name"] if project else None,
        "projectRev": project["rev"] if project else None,
        "references": refs,
        "masks": len(body.masks),
        "price": price,
        "cost": cost,
        "currency": "EUR",
        "kind": body.kind,
        "size": body.size,
        "seconds": body.seconds,
        "format": body.format,
    }
    return plan, co, key


def budget(c, user, body, plan, co):
    # Even the smallest valid result requires available file and storage capacity.
    # The complete size is charged only when the validated file is actually saved.
    file_budget(c, user, 1)
    values = {"cost": plan["cost"]}
    if body.kind == "image":
        values["images"] = 1
    elif body.kind == "audio":
        values["minutes"] = body.seconds / 60
    return reserve(c, user, values, conn=co)


def prepare(c, user, body):
    body.validate_options()
    plan, co, _ = target(c, user, body)
    reservation, warnings = budget(c, user, body, plan, co)
    signature = digest(encode(["media", user.session, body.fingerprint(), plan, warnings]))
    return plan, reservation, warnings, signature


@router.post("/plan")
def preview(body: Generation, p: User):
    with db() as c:
        plan, _, warnings, signature = prepare(c, current(c, p.session), body)
        return {**plan, "warnings": warnings, "approval": cipher().encrypt(signature.encode()).decode()}


def visible_file(c, user, oid):
    if not oid:
        return None
    try:
        item = require(c, user, oid, "file")
    except HTTPException as error:
        if error.status_code not in (403, 404):
            raise
        return None
    return None if item["expires"] or item["meta"].get("archive") else item


def public_job(c, user, row):
    params = decode(row["params"])
    params.pop("fingerprint", None)
    refs = params.get("references", [])
    params["references"] = [ref for ref in refs if visible_file(c, user, ref["id"])]
    result = row["result"]
    if result and not visible_file(c, user, result):
        result = None
    recorded = c.one("SELECT 1 FROM usage WHERE id=?", row["id"])
    accounting = "reserved" if row["state"] in ACTIVE else "estimated" if recorded else "released"
    if params.get("cancellation") == "unconfirmed" and (task := workers.get(row["id"])) and not task.done():
        params["cancellation"] = "pending"
    return {
        **{k: row[k] for k in ("id", "kind", "state", "created", "updated", "error")},
        **params,
        "result": result,
        "accounting": accounting,
    }


@router.get("/jobs")
def jobs(p: User):
    with db() as c:
        p = current(c, p.session)
        p.need("media")
        return [
            public_job(c, p, row)
            for row in c.all(
                """SELECT * FROM media_jobs WHERE owner=? AND (
                    state IN ('queued','running') OR id IN (
                        SELECT id FROM media_jobs WHERE owner=? AND state NOT IN ('queued','running')
                        ORDER BY updated DESC,rowid DESC LIMIT 50))
               ORDER BY state IN ('queued','running') DESC, updated DESC,rowid DESC""",
                p.id,
                p.id,
            )
        ]


def owned(c, user, jid):
    user.need("media")
    row = c.one("SELECT * FROM media_jobs WHERE id=? AND owner=?", jid, user.id)
    check(row, "Medienauftrag nicht verfügbar", 404)
    return row


@router.get("/jobs/{jid}")
def job(jid: str, p: User):
    with db() as c:
        p = current(c, p.session)
        return public_job(c, p, owned(c, p, jid))


@router.get("/gallery")
def gallery(p: User, offset: int = 0, limit: int = 100, kind: str = "", q: str = "", source: str = ""):
    check(
        kind in ("", "image", "audio", "video")
        and source in ("", "generated", "edited", "upload")
        and len(q) <= 180,
        "Medienfilter prüfen",
        422,
    )
    start = max(0, offset)
    end = start + max(1, min(300, limit))
    search = q.strip().casefold()
    with db() as c:
        p = current(c, p.session)
        p.need("media")
        items = []
        count = 0
        for f in listing(c, p, "file"):
            if f["meta"].get("archive") or f["meta"].get("type") not in ("image", "video", "audio"):
                continue
            if kind and f["meta"]["type"] != kind:
                continue
            media = f["meta"].get("media", {})
            if source == "generated" and not media.get("generated"):
                continue
            if source == "edited" and not media.get("edited"):
                continue
            if source == "upload" and (media.get("generated") or f["meta"].get("origin") != "upload"):
                continue
            tags = (
                f["name"],
                f["meta"].get("origin", ""),
                media.get("provider", ""),
                media.get("model", ""),
            )
            if search and not any(search in str(part).casefold() for part in tags):
                continue
            if start <= count < end:
                items.append({**info(c, p, f), "local": policy_local(c, f)})
            count += 1
        return {"items": items, "count": count}


def image_size(raw):
    with Image.open(BytesIO(raw)) as im:
        width, height = im.size
        if im.getexif().get(274) in (5, 6, 7, 8):
            width, height = height, width
        return {"width": width, "height": height}


@router.get("/files/{oid}")
def details(oid: str, p: User, rev: int | None = None):
    """Resolve the actual result and authorized input revisions, including older jobs."""
    with db() as c:
        p = current(c, p.session)
        p.need("media")
        file = visible_file(c, p, oid)
        check(
            file and file["meta"].get("type") in ("image", "audio", "video"), "Medium nicht verfügbar", 404
        )
        check(rev in (None, file["rev"]), "Dateistand geändert · Galerie aktualisieren", 409)
        attributes = {}
        if file["meta"]["type"] == "image":
            _, version = read(c, p, oid, file["rev"])
            try:
                attributes = image_size(version["data"])
            except (OSError, ValueError, Image.DecompressionBombError):
                raise HTTPException(422, "Bild nicht lesbar") from None
        row = c.one("SELECT * FROM media_jobs WHERE owner=? AND state='done' AND result=?", p.id, oid)
        sources = []
        job_info = None
        if row:
            job_info = public_job(c, p, row)
            # Never silently replace the first (masked) reference with another image.
            for index, ref in enumerate(decode(row["params"]).get("references", [])):
                obj = visible_file(c, p, ref["id"])
                if not obj or obj["project"] != file["project"] or obj["meta"]["type"] != "image":
                    continue
                version = c.one(
                    "SELECT length(data) AS size FROM versions WHERE object=? AND rev=?",
                    obj["id"],
                    ref["rev"],
                )
                if version:
                    sources.append(
                        {
                            "index": index,
                            "id": obj["id"],
                            "name": obj["name"],
                            "rev": ref["rev"],
                            "meta": {"type": "image", "ext": obj["meta"]["ext"], "size": version["size"]},
                            "actions": info(c, p, obj)["actions"],
                            "local": policy_local(c, obj),
                            "project": obj["project"],
                        }
                    )
        return {
            "item": {**info(c, p, file), "local": policy_local(c, file)},
            "attributes": attributes,
            "job": job_info,
            "sources": sources,
        }


def reference_payload(data, masks):
    """Normalize orientation, remove embedded metadata, preserve alpha and size."""
    try:
        with Image.open(BytesIO(data)) as original:
            check(
                original.format in IMAGES.values() and original.width * original.height <= 12_000_000,
                "Referenzbild größer als 12 Megapixel",
                413,
            )
            picture = ImageOps.exif_transpose(original).convert("RGBA")
            picture.info.clear()
            dest = BytesIO()
            picture.save(dest, format="PNG")
            check(dest.tell() <= 16 * 1024 * 1024, "PNG-Referenz über 16 MiB", 413)
            if not masks:
                return dest.getvalue(), None
            mask = Image.new("RGBA", picture.size, (255, 255, 255, 255))
            pen = ImageDraw.Draw(mask)
            width, height = mask.size
            for r in masks:
                x, y = int(width * r.x), int(height * r.y)
                right = min(width, max(x + 1, round(width * (r.x + r.w))))
                bottom = min(height, max(y + 1, round(height * (r.y + r.h))))
                pen.rectangle((x, y, right - 1, bottom - 1), fill=(0, 0, 0, 0))
            out = BytesIO()
            mask.save(out, format="PNG")
            return dest.getvalue(), out.getvalue()
    except (OSError, ValueError, Image.DecompressionBombError):
        raise HTTPException(422, "Referenzbild nicht lesbar") from None


async def payload(user, body, model, guard):
    images = []
    mask = None
    for i, ref in enumerate(body.references):
        guard()
        with db() as c:
            _, row = read(c, current(c, user.session), ref.id, ref.rev, "use")
        data, alpha = await asyncio.to_thread(reference_payload, row["data"], [] if i else body.masks)
        images.append(data)
        mask = mask or alpha
        check(sum(map(len, images)) <= 24 * 1024 * 1024, "PNG-Referenzen über 24 MiB", 413)
    opts = {"model": model, "prompt": body.prompt.strip()}
    if body.kind == "image":
        opts.update(n=1, size=body.size)
        if body.format == "legacy":
            opts["response_format"] = "b64_json"
        else:
            opts["output_format"] = body.format
        if images:
            form = aiohttp.FormData()
            for field, value in opts.items():
                form.add_field(field, str(value))
            for i, data in enumerate(images):
                form.add_field(
                    "image[]" if len(images) > 1 else "image",
                    data,
                    filename=f"image-{i + 1}.png",
                    content_type="image/png",
                )
            if mask:
                form.add_field("mask", mask, filename="mask.png", content_type="image/png")
            return {"data": form}
    elif body.kind == "video":
        opts.update(size=body.size, seconds=str(body.seconds))
        if images:
            opts["input_reference"] = {
                "image_url": "data:image/png;base64," + base64.b64encode(images[0]).decode()
            }
    else:
        opts.update(duration=body.seconds, response_format="wav")
    return {"json": opts}


def mp4_boxes(data):
    pos = 0
    count = 0
    while pos < len(data):
        count += 1
        check(count <= 4096, "Zu viele MP4-Boxen", 502)
        check(pos + 8 <= len(data), "MP4-Box unvollständig", 502)
        size = int.from_bytes(data[pos : pos + 4], "big")
        label = bytes(data[pos + 4 : pos + 8])
        header = 8
        if size == 1:
            size = int.from_bytes(data[pos + 8 : pos + 16], "big")
            header = 16
        elif size == 0:
            size = len(data) - pos
        check(header <= size <= len(data) - pos, "MP4-Box beschädigt", 502)
        yield label, data[pos + header : pos + size]
        pos += size


def video_dimensions(raw):
    """Require a self-contained movie with a video track and measurable duration."""
    top = dict(mp4_boxes(memoryview(raw)))
    check(top.get(b"ftyp") and top.get(b"mdat") and top.get(b"moov"), "Kein vollständiger MP4-Film", 502)
    duration, width, height = 0, 0, 0
    for kind, data in mp4_boxes(top[b"moov"]):
        if kind == b"mvhd" and len(data) >= 32:
            v1 = data[0] == 1
            offset = 20 if v1 else 12
            scale = int.from_bytes(data[offset : offset + 4], "big")
            duration = int.from_bytes(data[offset + 4 : offset + (12 if v1 else 8)], "big") / max(1, scale)
        if kind == b"trak":
            track = dict(mp4_boxes(data))
            handler = dict(mp4_boxes(track.get(b"mdia", b""))).get(b"hdlr", b"")
            header = track.get(b"tkhd", b"")
            if bytes(handler[8:12]) == b"vide" and len(header) >= 8:
                width = int.from_bytes(header[-8:-4], "big") >> 16
                height = int.from_bytes(header[-4:], "big") >> 16
    check(0 < width * height <= 32_000_000 and duration > 0, "Ungültige Videospur", 502)
    return {"width": width, "height": height, "seconds": duration}


def validate_result(raw, body):
    check(0 < len(raw) <= LIMIT, "Medienausgabe muss zwischen 1 Byte und 32 MiB liegen", 413)
    details = {}
    try:
        if body.kind == "image":
            ext = "png" if body.format == "legacy" else body.format
            with Image.open(BytesIO(raw)) as im:
                check(im.format == IMAGES[ext], "Ausgabeformat weicht vom Auftrag ab", 502)
                details = {"width": im.width, "height": im.height}
        elif body.kind == "video":
            ext = "mp4"
            details = video_dimensions(raw)
        else:
            ext = "wav"
            with wave.open(BytesIO(raw), "rb") as wav:
                n, hz = wav.getnframes(), wav.getframerate()
                check(
                    8000 <= hz <= 96000
                    and wav.getnchannels() in (1, 2)
                    and 1 <= wav.getsampwidth() <= 4
                    and 0 < n <= hz * 31
                    and wav.getcomptype() == "NONE",
                    "PCM-WAV erwartet",
                    502,
                )
                check(
                    len(wav.readframes(n)) == n * wav.getnchannels() * wav.getsampwidth(),
                    "WAV unvollständig",
                    502,
                )
                details = {"seconds": n / hz, "sampleRate": hz}
        if "seconds" in details:
            check(details["seconds"] <= body.seconds + 0.25, "Ausgabe länger als freigegeben", 502)
        return ext, render(raw, ext), details
    except (wave.Error, EOFError, OSError, ValueError, Image.DecompressionBombError):
        raise HTTPException(502, "Mediendaten beschädigt") from None


class MediaJob:
    def __init__(self, jid, session, body, plan):
        self.jid, self.session, self.body, self.plan = jid, session, body, plan
        self.dispatched = False
        self.remote = None
        self.rights = None

    def authorize(self, c, active=True):
        user = current(c, self.session)
        row = owned(c, user, self.jid)
        if active:
            check(row["state"] in ACTIVE, "Medienauftrag beendet", 409)
        fresh, co, key = target(c, user, self.body)
        check(fresh == self.plan, "Datenziel, Kosten oder Referenz geändert", 409)
        return user, co, key

    def guard(self):
        with db() as c:
            self.authorize(c)

    def before_send(self):
        if self.dispatched:
            self.guard()
            return
        with db(True) as c:
            user, co, _ = self.authorize(c)
            # A queued job may outlive a change of group, storage or cost limits.
            # Replace its reservation in one write transaction, without counting it twice.
            c.run("DELETE FROM usage WHERE id=?", self.jid)
            counts, _ = budget(c, user, self.body, self.plan, co)
            record(
                c, self.jid, {"owner": user.id, "model": co["id"], "reservation": counts}, False, 0, None
            )
            c.run("UPDATE media_jobs SET state='running',updated=? WHERE id=?", now(), self.jid)
        self.dispatched = True

    async def exchange(self, cfg, key, url, method="POST", **kwargs):
        async with request(cfg, key, url, method=method, guard=self.before_send, **kwargs) as resp:
            raw = await bounded(resp, 4 * ((LIMIT + 2) // 3) + 32768)
        self.guard()
        if not raw.lstrip().startswith(b"{"):
            return self.checked_data(raw, key)
        try:
            result = json.loads(raw)
            if key:
                check(not contains_secret(result, key), "Anbieterantwort mit Zugangsdaten blockiert", 502)
        except (ValueError, RecursionError):
            raise HTTPException(502, "Ungültige Medienantwort") from None
        check(isinstance(result, dict), "Ungültige Medienantwort", 502)
        if self.remote and url == self.remote and "id" in result:
            check(
                result["id"] == self.remote.rsplit("/", 1)[1],
                "Status gehört zu einem anderen Medienauftrag",
                502,
            )
        rights = result.get("license")
        if isinstance(rights, str) and rights.strip():
            self.rights = "".join(ch for ch in " ".join(rights.split()) if ch.isprintable())[:250]
        if "data" in result or "b64_json" in result:
            entries = result.get("data", [result])
            check(
                isinstance(entries, list) and len(entries) == 1 and isinstance(entries[0], dict),
                "Genau eine Mediendatei erforderlich",
                502,
            )
            encoded = entries[0].get("b64_json")
            check(
                isinstance(encoded, str),
                "Direkte Mediendaten erforderlich. Anbieterlinks bleiben gesperrt.",
                502,
            )
            try:
                return self.checked_data(base64.b64decode(encoded, validate=True), key)
            except (ValueError, binascii.Error):
                raise HTTPException(502, "Ungültige Mediendaten") from None
        return result

    @staticmethod
    def checked_data(data, key):
        check(
            not key or len(key) < 6 or key.encode() not in data,
            "Anbieterantwort mit Zugangsdaten blockiert",
            502,
        )
        return data

    async def generate(self):
        with db() as c:
            user, co, key = self.authorize(c)
            cfg = co["meta"]
        options = await payload(user, self.body, self.plan["model"], self.guard)
        base = self.plan["target"].rstrip("/")
        result = await self.exchange(cfg, key, base, **options)
        while isinstance(result, dict):
            # Build status URLs ourselves. Never follow a returned URL, including
            # redirects, downloadable links, or third-party polling addresses.
            status = result.get("status")
            if status in ("failed", "cancelled", "canceled", "error"):
                self.remote = None
                raise HTTPException(502, "Anbieter hat den Auftrag beendet")
            check(
                status in ("queued", "pending", "running", "in_progress", "completed"),
                "Anbieter liefert weder Mediendaten noch einen bekannten Auftragsstatus",
                502,
            )
            if not self.remote:
                token = result.get("id")
                check(
                    isinstance(token, str) and re.fullmatch(r"[a-zA-Z0-9_-]{1,120}", token),
                    "Ungültige Auftragskennung beim Anbieter",
                    502,
                )
                self.remote = base + "/" + token
            if status == "completed":
                result = await self.exchange(cfg, key, self.remote + "/content", "GET")
                check(isinstance(result, bytes), "Mediendaten fehlen", 502)
                break
            progress = result.get("progress")
            if type(progress) in (float, int) and 0 <= progress <= 100:
                with db(True) as c:
                    c.run(
                        """UPDATE media_jobs SET params=json_set(params,'$.progress',?),updated=?
                             WHERE id=? AND state='running'""",
                        int(progress),
                        now(),
                        self.jid,
                    )
            await asyncio.sleep(POLL)
            result = await self.exchange(cfg, key, self.remote, "GET")
        self.remote = None
        ext, parsed, details = await asyncio.to_thread(validate_result, result, self.body)
        self.save(result, ext, parsed, details)

    def save(self, data, ext, parsed, details):
        with db(True) as c:
            user, _, _ = self.authorize(c)
            label = {"image": "Bild", "video": "Video", "audio": "Audio"}[self.body.kind]
            media = {
                **details,
                "provider": self.plan["provider"],
                "model": self.plan["model"],
                "license": self.rights,
                "edited": bool(self.body.references),
                "generated": True,
            }
            metadata = {"ext": ext, "mime": MIME[ext], "media": media}
            file = make(
                c,
                user,
                "file",
                label + "-" + self.jid[:8] + "." + ext,
                metadata,
                self.body.project,
                self.plan["local"],
            )
            store(c, user, file, data, parsed, "Medienauftrag", origin=self.plan["model"])
            c.run(
                """UPDATE media_jobs SET result=?,state='done',updated=?,
                     params=json_set(params,'$.progress',100) WHERE id=?""",
                file["id"],
                now(),
                self.jid,
            )
            c.run("UPDATE usage SET duration=?-at WHERE id=?", now(), self.jid)
            c.audit(user.id, "media.done", self.jid)

    async def cancel_remote(self):
        def permitted():
            with db() as c:
                self.authorize(c, active=False)

        with db() as c:
            _, co, key = self.authorize(c, active=False)
            cfg = co["meta"]
        # This is an explicit cancellation extension for participating services.
        # A failure here never resumes the job and never triggers a retry.
        async with asyncio.timeout(4):
            async with request(cfg, key, self.remote + "/cancel", guard=permitted) as resp:
                data = json.loads(await bounded(resp, 16384))
                token = self.remote.rsplit("/", 1)[1]
                return (
                    isinstance(data, dict)
                    and data.get("status") in ("cancelled", "canceled")
                    and data.get("id", token) == token
                )

    async def run(self):
        state, reason = "failed", "Medienauftrag fehlgeschlagen"
        task = asyncio.create_task(self.generate())
        try:
            async with asyncio.timeout(900):
                while not task.done():
                    await asyncio.wait({task}, timeout=0.35)
                    if not task.done():
                        self.guard()
                await task
            return
        except asyncio.CancelledError:
            state, reason = "interrupted", "Medienauftrag unterbrochen"
        except TimeoutError:
            reason = "Zeitlimit für die Erzeugung erreicht"
        except HTTPException as e:
            reason = str(e.detail)[:260]
        except Exception as exc:  # noqa: BLE001 - record only the exception type at this job boundary
            import logging

            logging.getLogger(__name__).error("media job failed %s", type(exc).__name__)
        finally:
            if not task.done():
                task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        with db(True) as c:
            c.run(
                """UPDATE media_jobs SET state=?,error=?,updated=?
                     WHERE id=? AND state IN ('queued','running')""",
                state,
                reason,
                now(),
                self.jid,
            )
            if self.dispatched:
                c.run("UPDATE usage SET duration=?-at WHERE id=?", now(), self.jid)
            else:
                c.run("DELETE FROM usage WHERE id=?", self.jid)
            if self.remote:
                c.run(
                    "UPDATE media_jobs SET params=json_set(params,'$.cancellation','unconfirmed') WHERE id=?",
                    self.jid,
                )
            if state == "failed":
                c.audit(None, "media.failed", self.jid)
        if self.remote:
            with suppress(Exception):
                if await self.cancel_remote():
                    with db(True) as c:
                        c.run(
                            "UPDATE media_jobs SET params=json_set(params,'$.cancellation','confirmed') WHERE id=?",
                            self.jid,
                        )


@router.post("/jobs")
async def submit(body: Generation, p: User):
    with db(True) as c:
        user = current(c, p.session)
        user.need("media")
        old = c.one("SELECT * FROM media_jobs WHERE owner=? AND request=?", user.id, body.request)
        if old:
            check(
                decode(old["params"])["fingerprint"] == body.fingerprint(),
                "Kennung bereits für eine andere Anfrage verwendet",
                409,
            )
            return public_job(c, user, old)
        plan, reservation, _, signature = prepare(c, user, body)
        confirm(signature, body.approval)
        jid, started = ident(), now()
        params = {
            k: plan[k]
            for k in (
                "cost",
                "currency",
                "provider",
                "model",
                "local",
                "size",
                "seconds",
                "format",
                "external",
                "price",
                "masks",
            )
        }
        params.update(fingerprint=body.fingerprint(), references=[r.model_dump() for r in body.references])
        c.run(
            """INSERT INTO media_jobs(id,owner,request,kind,state,created,updated,params)
                 VALUES(?,?,?,?,'queued',?,?,?)""",
            jid,
            user.id,
            body.request,
            body.kind,
            started,
            started,
            encode(params),
        )
        record(
            c,
            jid,
            {"owner": user.id, "model": plan["connection"], "reservation": reservation},
            False,
            0,
            None,
        )
        c.audit(user.id, "media.submit", jid)
        response = public_job(c, user, owned(c, user, jid))
    task = asyncio.create_task(MediaJob(jid, user.session, body, plan).run())
    workers[jid] = task
    task.add_done_callback(lambda _: workers.pop(jid, None))
    return response


@router.post("/jobs/{jid}/stop")
async def stop(jid: str, p: User):
    with db(True) as c:
        p = current(c, p.session)
        row = owned(c, p, jid)
        if row["state"] not in ACTIVE:
            return public_job(c, p, row)
        if row["state"] == "queued":
            c.run("DELETE FROM usage WHERE id=?", jid)
        c.run(
            """UPDATE media_jobs SET state='stopped',updated=?,
             params=json_set(params,'$.cancellation',?) WHERE id=?""",
            now(),
            "not_sent" if row["state"] == "queued" else "unconfirmed",
            jid,
        )
        c.audit(p.id, "media.stop", jid)
        response = public_job(c, p, owned(c, p, jid))
    task = workers.get(jid)
    if task:
        task.cancel()
    return response


async def shutdown():
    tasks = list(workers.values())
    for task in tasks:
        task.cancel()
    await asyncio.gather(*tasks, return_exceptions=True)
