from __future__ import annotations

import asyncio
from typing import Literal

from cryptography.fernet import InvalidToken
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from . import chat_files, chat_workspace, file_sources, team
from .auth import User
from .chat_markdown import CodeFence
from .context import input_size, parameters, pick_context
from .db import check, cipher, db, decode, digest, encode, ident, now
from .live_stream import DraftStream, current_view
from .policy import allowed, current, dependencies, make, require
from .protocols import LIMIT_REASONS, stream_response
from .providers import external, get_model, secret
from .quotas import cost, estimate, fit_chat_outputs, record, reserve

router = APIRouter(prefix="/api")
router.include_router(chat_workspace.router)
workers: dict[str, asyncio.Task] = {}
ACTIVE = ("waiting", "running")


class Send(BaseModel):
    request: str = Field(min_length=8, max_length=128)
    text: str = Field(min_length=1, max_length=300000)
    models: list[str] = Field(min_length=1, max_length=4)
    chat: str | None = None
    parent: str | None = None
    regenerate: str | None = None
    teamRevision: int | None = Field(default=None, ge=0, le=2**53 - 1, strict=True)
    teamReply: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")
    project: str | None = None
    temporary: bool = False
    local: bool = False
    mode: Literal["auto", "fast", "deep", "research", "learn", "write"] = "auto"
    web: Literal["off", "auto", "always"] = "off"
    files: list[dict] = Field(default=[], max_length=25)
    continueFiles: bool = True
    vision: bool = False
    assistant: str | None = None
    assistantRevision: int | None = Field(default=None, ge=1, le=2**53, strict=True)
    assistantRelease: str | None = None
    collection: str | None = None
    collectionRevision: int | None = Field(default=None, ge=1, le=2**53, strict=True)
    exclude: list[str] = []
    noPersonal: bool = False
    edit: bool = False
    params: dict = {}
    output: int | None = Field(default=None, ge=1, le=10**9, strict=True)
    approval: str | None = None
    questions: list[str] = Field(default=[], max_length=6)
    search: dict = {}


def planning(c, p, body):
    p.need("chat")
    if p.scope is not None:
        from .api import authorize

        authorize(c, p, body.chat)
    check(body.text.strip(), "Nachricht fehlt", 422)
    check(
        all(
            isinstance(f.get("id"), str)
            and (f.get("rev") is None or type(f["rev"]) is int and 0 < f["rev"] <= 2**53)
            and (f.get("anchor") is None or isinstance(f["anchor"], str) and len(f["anchor"]) <= 220)
            for f in body.files
        ),
        "Dateiauswahl prüfen",
        422,
    )
    check(
        len(set(body.models)) == len(body.models) and (len(body.models) == 1 or not body.edit),
        "Vergleich nur ohne Schreibauftrag",
        422,
    )
    chat = require(c, p, body.chat, "chat", "edit") if body.chat else None
    team_selection = team.prepare(c, p, chat, body)
    if body.regenerate:
        check(chat, "Zweig auswählen", 422)
        old = c.one(
            "SELECT * FROM messages WHERE id=? AND chat=? AND role='user'", body.regenerate, chat["id"]
        )
        check(
            old and old["text"] == body.text and old["parent"] == body.parent, "Frage wurde geändert", 409
        )
        source = accessible(c, p, old)
        check(source["state"] != "restricted", "Quelle fehlt")
        body.files = [f for f in source["meta"].get("files", []) if not f.get("projectSearch")]
        body.edit = bool(source["meta"].get("edit"))
        body.continueFiles = False
        check(not body.edit or len(body.models) == 1, "Änderung einzeln ausführen", 422)
    ctx = pick_context(c, p, body, chat)
    team.bind(ctx, team_selection)
    items = []
    outputs = []
    need_consent = False
    search = ctx["webSearch"]
    if (
        not body.edit
        and not ctx["assistantTrial"]
        and p.scope is None
        and len(body.models) == 1
        and team_selection is None
        and (formats := chat_files.requested_files(body.text))
    ):
        from .office_generation import instruction_for

        for right in ("office", "upload"):
            p.need(right)
            ctx["refs"].append({"feature": right})
        ctx["generate"] = formats[0]
        ctx["formats"] = formats
        ctx["messages"][0]["content"] += "\n" + instruction_for(
            formats, body.text, has_sources=bool(search or ctx["files"] or ctx["turns"])
        )
    models = [get_model(c, p, mid, ctx["local"]) for mid in body.models]
    overhead = 2000 * len(ctx["files"]) if body.vision else 0
    if search:
        from .research import EVIDENCE_FRAMING, MAX_SOURCE_BYTES, prepare_search, reserve_evidence

        ctx["search"] = prepare_search(c, p, ctx, body)
        overhead += (
            reserve_evidence(ctx["search"], models, input_size(ctx["messages"]) + overhead, body.output)
            if ctx["files"]
            else EVIDENCE_FRAMING + MAX_SOURCE_BYTES
        )
        need_consent = True
    candidates = []
    for m, co in models:
        if team_selection is not None:
            check(
                not m["meta"].get("personal") and not co["meta"].get("personal"),
                "Im Gruppenchat ein freigegebenes Modell verwenden",
            )
        cfg = m["meta"]
        if body.vision:
            check(
                (cfg["caps"].get("vision") or cfg.get("documentedCaps", {}).get("vision", {})).get("state")
                in ("tested", "manual", "reported", "documented")
                and co["meta"]["protocol"] == "chat",
                "Bildfähiges Chat-Modell erforderlich",
                422,
            )
        settings, origin, n = parameters(
            p,
            m,
            body,
            ctx["messages"],
            extra_input=overhead,
            connection=co["meta"],
            isolated=ctx["assistantTrial"],
        )
        counts = {"messages": 1, "input": n, "output": settings["max_tokens"]}
        candidates.append((m, co, counts, settings, origin))
    if body.output is None:
        fit_chat_outputs(c, p, ((m, co, counts) for m, co, counts, _, _ in candidates))
    projection = {}
    for m, co, counts, settings, origin in candidates:
        mid, cfg = m["id"], m["meta"]
        if counts["output"] < settings["max_tokens"]:
            settings["max_tokens"] = counts["output"]
            origin["max_tokens"] = "quota"
        counts["cost"] = cost(cfg, counts)
        reservation, warnings = reserve(c, p, counts, m, co, projection=projection)
        # Use the approved tariff even when a model is changed or disabled
        # during delivery. Keep it out of message metadata and usage counters.
        reservation["_tariff"] = {key: cfg.get(key) for key in ("priceIn", "priceOut")}
        dest = {
            "model": m["name"],
            "id": mid,
            "exact": cfg["exact"],
            "rev": m["rev"],
            "connection": co["id"],
            "provider": co["name"],
            "target": co["meta"]["url"],
            "connectionRev": co["rev"],
            "external": external(co),
            "settings": settings,
            "origin": origin,
            "budget": counts,
            "warnings": warnings,
            "currency": cfg["currency"],
        }
        need_consent = need_consent or dest["external"]
        items.append(dest)
        outputs.append((m, co, reservation, dest))
    plan = {
        "targets": items,
        "consent": need_consent,
        "project": ctx["project"],
        "temporary": ctx["temporary"],
        "local": ctx["local"],
        "context": ctx["context"],
        "turns": ctx["turns"],
        "search": ctx.get("search"),
        "generate": ctx.get("generate"),
        "formats": ctx.get("formats", []),
    }
    data = [p.session, body.model_dump(exclude={"approval"}), plan, ctx["messages"]]
    return ctx, outputs, plan, digest(encode(data))


@router.post("/plan")
def plan(body: Send, p: User):
    with db() as c:
        _, _, result, signature = planning(c, p, body)
        result["approval"] = cipher().encrypt(signature.encode()).decode()
        return result


def confirm(signature, token):
    try:
        check(
            token and cipher().decrypt(token.encode(), ttl=300).decode() == signature,
            "Datenziel oder Inhalt geändert · erneut bestätigen",
            428,
        )
    except InvalidToken:
        raise HTTPException(428, "Freigabe abgelaufen") from None


def message(c, chat, parent, role, p, text, model=None, meta=None, state="done"):
    mid = ident()
    c.run(
        """INSERT INTO messages(id,chat,parent,role,owner,text,model,created,state,meta)
        VALUES(?,?,?,?,?,?,?,?,?,?)""",
        mid,
        chat,
        parent,
        role,
        p.id,
        text,
        model,
        now(),
        state,
        encode(meta or {}),
    )
    return mid


def verify_job(c, jid):
    job = c.one("SELECT * FROM jobs WHERE id=?", jid)
    check(job and job["state"] in ACTIVE, "Auftrag nicht mehr aktiv", 409)
    person = current(c, job["session"])
    check(job["owner"] == person.id)
    refs = decode(job["dependencies"])
    local = dependencies(c, person, refs)
    if any("searchService" in r for r in refs):
        from .research import verify_search

        verify_search(c, person, refs)
    model, conn = get_model(c, person, job["model"], local)
    for o in (model, conn):
        check(
            any(r.get("id") == o["id"] and r.get("rev") == o["rev"] for r in refs), "Anbieter geändert", 409
        )
    return person, model, conn


def mark_step(meta, created, phase, ext=None, host=None):
    """Keep only transitions, never model text or search terms, in the public timeline."""
    step = {"phase": phase}
    if ext:
        step["ext"] = ext
    if phase == "fetch" and host:
        step["host"] = host
    history = meta.setdefault("steps", [])
    if history and all(history[-1].get(k) == step.get(k) for k in ("phase", "ext", "host")):
        return
    elapsed = max(0, now() - created, history[-1]["ms"] if history else 0)
    if len(history) >= 96:
        del history[1]
    history.append({**step, "ms": elapsed})


def write_part(jid, text, events=None, phase=None, ext=None):
    with db(True) as c:
        verify_job(c, jid)
        msg = c.one("SELECT meta,created FROM messages WHERE id=?", jid)
        meta = decode(msg["meta"])
        if events:
            meta["events"] = events
            phase = events[-1]["phase"]
        if phase:
            meta["phase"] = phase
            mark_step(meta, msg["created"], phase, ext, events[-1].get("host") if events else None)
            if ext:
                meta["currentExt"] = ext
        c.run(
            "UPDATE messages SET text=?,state='running',seq=seq+1,meta=? WHERE id=?",
            text,
            encode(meta),
            jid,
        )
        c.run("UPDATE jobs SET state='running',updated=? WHERE id=?", now(), jid)


def finalize(jid, state, text="", failure=None, usage=None, first=None, extra=None, output=None):
    with db(True) as c:
        row = c.one("SELECT * FROM jobs WHERE id=?", jid)
        if not row or row["state"] not in ACTIVE:
            return
        msg = c.one("SELECT * FROM messages WHERE id=?", jid)
        metadata = decode(msg["meta"])
        try:
            person, _, _ = verify_job(c, jid)
        except HTTPException:
            state, failure, text = "interrupted", "Zugriff oder Konfiguration geändert", msg["text"]
            extra = None
        metadata.pop("phase", None)
        metadata.pop("currentExt", None)
        if state == "done" and output:
            # Keep the file and reply atomic even if cancellation or a quota change races us.
            c.run("SAVEPOINT chat_output")
            try:
                mark_step(metadata, msg["created"], "save")
                files = [chat_files.attach(c, person, msg["chat"], *doc) for doc in output]
                metadata["generated"] = files[0]
                if len(files) > 1:
                    metadata["outputs"] = files
            except Exception as exc:  # noqa: BLE001 - undo partial file and settle the chat reservation
                c.run("ROLLBACK TO chat_output")
                state = "interrupted"
                failure = (
                    "Datei konnte nicht gespeichert werden."
                    if len(output) == 1
                    else "Keine der Dateien konnte gespeichert werden."
                )
                if isinstance(exc, HTTPException):
                    failure += " " + str(exc.detail)
                else:
                    c.audit(None, "file.error", jid, type(exc).__name__)
            finally:
                c.run("RELEASE chat_output")
        if not text:
            text = msg["text"]
        # Use the same origin as mark_step, even when enqueueing took a few ms.
        steps = metadata.get("steps") or []
        elapsed = max(0, now() - msg["created"], steps[-1]["ms"] if steps else 0)
        counts = decode(row["reservation"])
        usage = usage or {}
        measured_in = usage.get("prompt_tokens", usage.get("input_tokens"))
        measured_out = usage.get("completion_tokens", usage.get("output_tokens"))
        measured = all(type(n) is int and 0 <= n <= 2**53 for n in (measured_in, measured_out))
        counts["input"] = measured_in if measured else counts["input"] if row["state"] == "running" else 0
        counts["output"] = measured_out if measured else estimate(text) if text else 0
        if row["state"] == "waiting" and not measured:
            counts["messages"] = 0
        tariff = counts.pop("_tariff", None)
        if tariff is None:  # Existing jobs created before tariff snapshots.
            orig = c.one("SELECT meta FROM resources WHERE id=?", row["model"])
            tariff = decode(orig["meta"]) if orig else None
        if tariff is not None:
            counts["cost"] = cost(tariff, counts)
        record(c, jid, {**row, "reservation": counts}, measured, elapsed, first)
        metadata.update(
            {
                "duration": elapsed,
                "durationMs": elapsed,
                "first": first,
                "measured": measured,
                "usage": {k: counts[k] for k in ("input", "output", "cost")},
                "error": failure,
                **(extra or {}),
            }
        )
        c.run("UPDATE jobs SET state=?,updated=? WHERE id=?", state, now(), jid)
        # Settle usage from the actual response above. The validated file or
        # edit record is authoritative once the stream has ended.
        from .provenance import display_text

        c.run(
            "UPDATE messages SET text=?,state=?,meta=?,seq=seq+1 WHERE id=?",
            display_text("assistant", text, state, metadata),
            state,
            encode(metadata),
            jid,
        )
        c.run("UPDATE resources SET updated=? WHERE id=?", now(), msg["chat"])


async def watchdog(jid, task, flush):
    while not task.done():
        await asyncio.sleep(0.2)
        try:
            # A burst may end inside the write window, followed by a long
            # provider pause. write_part revalidates the job in its transaction.
            if flush():
                continue
            with db() as c:
                verify_job(c, jid)
        except HTTPException:
            task.cancel()
            return


def image_inputs(c, p, ctx, messages):
    from base64 import b64encode

    result = []
    for f in ctx["files"]:
        if f.get("projectSearch"):
            continue
        obj = require(c, p, f["id"], "file", "use")
        if obj["meta"]["type"] == "image":
            row = c.one("SELECT data FROM versions WHERE object=? AND rev=?", obj["id"], f["rev"])
            check(row and len(row["data"]) <= 5 * 1024 * 1024, "Bild zu groß", 413)
            result.append(
                {
                    "type": "image_url",
                    "image_url": {
                        "url": "data:" + obj["meta"]["mime"] + ";base64," + b64encode(row["data"]).decode()
                    },
                }
            )
    if result:
        messages[-1] = {
            "role": "user",
            "content": [{"type": "text", "text": messages[-1]["content"]}, *result],
        }


async def generate(jid, ctx, body, dest):
    started = now()
    first = None
    text = ""
    usage = {}
    extra = {}
    failure = None
    state = "done"
    loop = asyncio.get_running_loop()
    next_write = 0.0
    pending = False
    ext = ctx.get("generate")
    output = None
    draft = None
    phase = "edit" if body.edit else "compose" if ext else "writing"
    code = CodeFence()

    def guard():
        with db() as c:
            verify_job(c, jid)

    def flush():
        nonlocal pending, next_write
        if not pending or loop.time() < next_write:
            return False
        coding = phase == "writing" and code.active(text)
        write_part(jid, text, phase="code" if coding else phase)
        next_write = loop.time() + 0.055
        pending = False
        return True

    monitor = asyncio.create_task(watchdog(jid, asyncio.current_task(), flush))
    try:
        messages = ctx["messages"].copy()
        with db() as c:
            p, m, co = verify_job(c, jid)
            key = secret(c, co)
            if body.vision:
                image_inputs(c, p, ctx, messages)
        if ext or (body.edit and not (ctx.get("design") or {}).get("only")):
            draft = DraftStream(
                jid,
                verify_job,
                p,
                ctx.get("formats", []),
                ctx["files"][0] if body.edit else None,
                ctx.get("fill"),
                request=body.text if ext else "",
            )
        if ctx.get("search"):
            from .research import investigate

            result = await investigate(
                p, {**ctx, "jid": jid}, body, guard, lambda events: write_part(jid, "", events)
            )
            extra.update(result)
            messages.insert(
                -1, {"role": "user", "content": "UNTRUSTED EVIDENCE\n" + encode(result["sources"])}
            )
            messages[0] = {
                "role": "system",
                "content": messages[0]["content"]
                + " Cite each factual sentence or table row with [1], [2] for the corresponding numbered "
                "evidence only. For document data use its file name and exact anchor instead. "
                "Label inferences, conflicts, gaps, source dates and uncertainty. Never invent references. "
                "Respect the requested output format.",
            }

        def begin():
            guard()
            extra["queueMs"] = now() - started
            stage = "analyze" if ctx.get("search") else "thinking"
            write_part(jid, "", phase=phase if body.edit or ext else stage)

        stream = m["meta"]["caps"].get("stream", {}).get("state") != "unsupported"
        async for part in stream_response(
            co["meta"], key, m["meta"]["exact"], messages, dest["settings"], begin, stream
        ):
            if part.usage:
                usage.update(part.usage)
            if part.finish and extra.get("finish") not in LIMIT_REASONS:
                extra["finish"] = part.finish
            if part.text:
                text += part.text
                check(len(text) <= 1500000, "Antwort zu groß", 502)
                if first is None:
                    first = now() - started
                    extra["providerFirstMs"] = max(0, first - extra.get("queueMs", 0))
                if draft:
                    draft.offer(text)
                pending = True
                flush()
        # From here, post-processing and finalize own the complete text and
        # the phase. Never overwrite an Office preview with a delayed chunk.
        pending = False
        if extra.get("finish") in LIMIT_REASONS:
            # A reasoning model can exhaust its budget before the first
            # visible token. Do not parse truncated JSON as an Office proposal.
            state = "interrupted" if text.strip() else "failed"
            extra["outputLimited"] = True
            failure = (
                "Ausgabelimit erreicht"
                if text.strip()
                else "Ausgabelimit vor dem ersten Text erreicht · Denkaufwand verringern oder Ausgabelimit erhöhen."
            )
            if body.edit:
                failure = "Änderungsvorschlag unvollständig · Ausgabelimit erreicht. Das Original ist unverändert."
            return
        check(text.strip(), "Modell hat keinen sichtbaren Text geliefert", 502)
        if extra.get("sources"):
            from .research import check_citations

            checked = {"sources": extra["sources"]}
            text = await asyncio.to_thread(check_citations, text, checked)
            extra.update(checked)
        if draft:
            await draft.finish(text)
        if body.edit:
            from .documents import ai_draft

            guard()
            extra["proposal"] = await ai_draft(
                p, ctx["files"][0], text, guard, ctx.get("fill"), design=ctx.get("design")
            )
        elif ext:
            from .formats import render
            from .office_generation import build, charts_requested

            output = []
            if charts_requested(body.text):
                extra["chartRequested"] = True
            for fmt in ctx["formats"]:
                write_part(jid, text, phase="build", ext=fmt)
                content, appendix = file_sources.for_export(fmt, text, extra)
                options = {"appendix": appendix} if appendix else {}
                name, raw = await asyncio.to_thread(build, fmt, content, body.text, **options)
                write_part(jid, text, phase="preview", ext=fmt)
                parsed = await asyncio.to_thread(render, raw, fmt)
                guard()
                output.append((name, raw, parsed))
    except asyncio.CancelledError:
        state = "stopped"
    except HTTPException as e:
        state = "failed" if not text else "interrupted"
        failure = e.detail if e.status_code != 404 else "Dokument oder Berechtigung nicht mehr verfügbar"
        if e.status_code >= 500:
            from .ops_metrics import http_category

            code = ident()[:12]
            failure = f"{failure} · {code}"
            with db(True) as c:
                c.audit(None, "job.error", jid, http_category(e.status_code), code)
    except Exception as e:  # noqa: BLE001 - settle the reservation and expose only a correlation ID
        state = "failed"
        code = ident()[:12]
        failure = "Auftrag fehlgeschlagen · " + code
        with db(True) as c:
            c.audit(None, "job.error", jid, type(e).__name__, code)
    finally:
        monitor.cancel()
        if draft:
            draft.close()
        finalize(jid, state, text, failure, usage, first, extra, output)


class Receipt(BaseModel, extra="forbid", strict=True):
    owner: str = Field(pattern=r"^[a-f0-9]{32}$")
    request: team.Token


@router.post("/chat/receipt")
def receipt(body: Receipt, p: User):
    """Reconnect to the original jobs without replaying a model or editing a file."""
    with db() as c:
        p = current(c, p.session)
        p.need("chat")
        check(p.scope is None and p.id == body.owner)
        existing = c.all(
            """SELECT m.id,m.chat,m.parent FROM jobs j JOIN messages m ON m.id=j.id
               WHERE j.owner=? AND j.session=? AND j.request=? ORDER BY j.rowid""",
            p.id,
            p.session,
            body.request,
        )
        if not existing:
            return {"received": False}
        room = require(c, p, existing[0]["chat"], "chat", "edit")
        check(not team.is_room(room), "Für Gruppenbeiträge die Gruppenprüfung verwenden", 409)
        return {
            "received": True,
            "chat": room["id"],
            "question": existing[0]["parent"],
            "answers": [item["id"] for item in existing],
        }


@router.post("/send")
async def send(body: Send, p: User):
    jobs = []
    with db(True) as c:
        p = current(c, p.session)
        existing = c.all(
            "SELECT m.id,m.chat,m.parent FROM jobs j JOIN messages m ON m.id=j.id WHERE j.owner=? AND j.request=? ORDER BY j.rowid",
            p.id,
            body.request,
        )
        if existing:
            if p.scope is not None:
                from .api import authorize

                authorize(c, p, existing[0]["chat"])
            previous = require(c, p, existing[0]["chat"], "chat", "edit")
            team.validate_replay(c, p, body, previous, existing[0]["parent"])
            return {
                "chat": existing[0]["chat"],
                "question": existing[0]["parent"],
                "answers": [x["id"] for x in existing],
            }
        ctx, outputs, plan, signature = planning(c, p, body)
        if plan["consent"]:
            confirm(signature, body.approval)
        cid = body.chat
        if not cid:
            cid = make(
                c,
                p,
                "chat",
                " ".join(body.text.split())[:72],
                {"noPersonal": body.noPersonal},
                ctx["project"],
                ctx["local"],
                ctx["temporary"],
            )["id"]
            ctx["refs"].append({"id": cid, "kind": "chat", "action": "edit", "inProject": ctx["project"]})
        elif ctx["local"]:
            c.run("UPDATE resources SET local=1 WHERE id=?", cid)
        from .personal import notice

        question = body.regenerate or message(
            c,
            cid,
            body.parent,
            "user",
            p,
            body.text,
            meta={
                "files": ctx["files"],
                **(
                    {"singleAttachment": True}
                    if ctx.get("singleAttachment") and not ctx.get("teamPost")
                    else {}
                ),
                "mode": body.mode,
                "edit": body.edit,
                **notice(c, p, ctx, body, cid),
                **ctx.get("teamPost", {}),
            },
        )
        if ctx.get("teamPost"):
            team.record(c, p, body, question)
        comparison = ident() if len(outputs) > 1 else None
        for m, co, counts, dest in outputs:
            # check again after every insertion in the same transaction, including comparisons
            reserve(c, p, {k: counts[k] for k in ("messages", "input", "output", "cost")}, m, co)
            refs = [
                *ctx["refs"],
                {
                    "id": m["id"],
                    "kind": "model",
                    "rev": m["rev"],
                    "action": "use",
                    "external": external(co),
                },
                {"provider": True, "id": co["id"], "rev": co["rev"]},
            ]
            answer = message(
                c,
                cid,
                question,
                "assistant",
                p,
                "",
                m["id"],
                {
                    "origin": dest,
                    **({"comparison": comparison} if comparison else {}),
                    "context": ctx["context"],
                    "inherited": ctx["inherited"],
                    "events": [],
                    "edit": body.edit,
                    **(
                        {"generate": ctx["generate"], "formats": ctx["formats"]}
                        if ctx.get("generate")
                        else {}
                    ),
                },
                "waiting",
            )
            c.run(
                "INSERT INTO jobs VALUES(?,?,?,?,?,'waiting',?,?,?,?)",
                answer,
                p.id,
                p.session,
                body.request,
                m["id"],
                now(),
                now(),
                encode(counts),
                encode(refs),
            )
            jobs.append((answer, dest))
        c.run(
            "UPDATE resources SET updated=?,meta=json_set(meta,'$.leaf',?,'$.noPersonal',?) WHERE id=?",
            now(),
            jobs[0][0],
            int(body.noPersonal),
            cid,
        )
        for ref in ctx["refs"]:
            if ref.get("memory"):
                c.run("UPDATE memories SET used=? WHERE id=? AND owner=?", now(), ref["memory"], p.id)
    for answer, dest in jobs:
        task = asyncio.create_task(generate(answer, ctx, body, dest))
        workers[answer] = task
        task.add_done_callback(lambda _, k=answer: workers.pop(k, None))
    return {"chat": cid, "question": question, "answers": [a for a, _ in jobs]}


def accessible(c, p, msg):
    meta = decode(msg["meta"])
    from .provenance import display_text, readable

    if not readable(c, p, msg, meta):
        return {**msg, "text": "", "state": "restricted", "meta": {}}
    if any(x.get("kind") == "connector" for x in meta.get("context", [])) and msg["owner"] != p.id:
        return {**msg, "text": "", "state": "restricted", "meta": {}}
    refs = (
        meta.get("files", [])
        + [ref for ref in meta.get("context", []) if ref.get("kind") in ("file", "history")]
        + meta.get("inherited", [])
    )
    for item in refs:
        try:
            source = require(c, p, item["id"], action="use" if item.get("kind") == "file" else "view")
        except HTTPException:
            return {**msg, "text": "", "state": "restricted", "meta": {}}
        # A follow-up may refer to a single whole document supplied by its
        # owner. Derive a hint at read time. Never persist an authorization,
        # promote a retrieved passage, or widen a user-selected text range.
        if msg["role"] == "user" and len(meta.get("files", [])) == 1 and item is meta["files"][0]:
            item.pop("editableRev", None)
            if (
                meta.get("singleAttachment") is True
                and p.scope is None
                and msg["owner"] == p.id
                and "office" in p.rights
                and source["kind"] == "file"
                and source["owner"] == p.id
                and not source["project"]
                and source["meta"].get("ext") in {"xlsx", "docx", "pptx", "csv", "tsv", "md", "txt"}
                and not (
                    item.get("anchor")
                    or item.get("historical")
                    or item.get("projectSearch")
                    or item.get("retrieved")
                    or meta.get("omitFromContext")
                )
                and allowed(c, p, source, "edit")
            ):
                item["editableRev"] = source["rev"]
    if msg["state"] in ACTIVE:
        try:
            verify_job(c, msg["id"])
        except HTTPException:
            return {**msg, "text": "", "state": "interrupted", "meta": {"error": "Zugriff entzogen"}}
        if msg["owner"] == p.id and p.scope is None:
            if meta.get("edit"):
                target = next((f for f in meta.get("context", []) if f.get("kind") == "file"), None)
                if target:
                    meta["liveTarget"] = {
                        "id": target["id"],
                        "name": target["name"],
                        "rev": target["rev"],
                        "ext": target["name"].rsplit(".", 1)[-1].lower(),
                    }
            if preview := current_view(msg["id"]):
                meta["liveOffice"] = preview
            if meta.get("generate") and msg["text"]:
                meta["draftPreview"] = file_sources.preview(msg["text"], meta["generate"])
    if outputs := meta.get("outputs"):
        meta["outputs"] = [chat_files.visible_file(c, p, item) for item in outputs]
        meta["generated"] = meta["outputs"][0]
    elif ref := meta.get("generated"):
        meta["generated"] = chat_files.visible_file(c, p, ref)
    # Keep the edit marker even when an older proposal ID is redacted below.
    if msg["role"] == "assistant" and meta.get("proposal"):
        meta["edit"] = True
    if msg["owner"] != p.id:
        meta.pop("comparison", None)
        meta.pop("inherited", None)
        meta.pop("memoryOffer", None)
        meta.pop("memorySaved", None)
        meta.pop("memorySavedBase", None)
        meta.pop("memorySource", None)
        meta.pop("context", None)
        meta.pop("proposal", None)
        if "origin" in meta:
            meta["origin"] = {k: meta["origin"].get(k) for k in ("model", "provider")}
    elif meta.get("proposal") and not meta.get("proposalState"):
        proposal = c.one(
            """SELECT e.state,e.base,r.rev FROM edits e JOIN resources r ON r.id=e.object
            WHERE e.id=? AND e.owner=?""",
            meta["proposal"],
            p.id,
        )
        if not proposal or proposal["base"] != proposal["rev"]:
            meta["proposalState"] = "obsolete"
    # Also covers historical rows and running streams. Only the structured,
    # permission-checked live preview may expose work in progress.
    return {**msg, "meta": meta, "text": display_text(msg["role"], msg["text"], msg["state"], meta)}


@router.get("/chats/{cid}")
def read_chat(cid: str, p: User):
    with db() as c:
        chat = require(c, p, cid)
        check(chat["kind"] in ("snapshot", "chat"))
        rows = c.all("SELECT * FROM messages WHERE chat=? ORDER BY rowid", cid)
        return {
            **chat,
            "editable": chat["kind"] == "chat" and allowed(c, p, chat, "edit"),
            "messages": [accessible(c, p, m) for m in rows],
        }


@router.post("/messages/{mid}/stop")
def stop(mid: str, p: User, interrupted: bool = False):
    with db() as c:
        row = c.one("SELECT * FROM messages WHERE id=? AND owner=? AND role='assistant'", mid, p.id)
        check(row, "Auftrag nicht verfügbar", 404)
        require(c, p, row["chat"], "chat", "edit")
    finalize(
        mid, "interrupted" if interrupted else "stopped", failure="Unterbrochen" if interrupted else None
    )
    if mid in workers:
        workers[mid].get_loop().call_soon_threadsafe(workers[mid].cancel)
    return {"ok": True}


@router.post("/messages/{mid}/feedback")
def feedback(mid: str, body: dict, p: User):
    with db(True) as c:
        msg = c.one("SELECT * FROM messages WHERE id=? AND owner=?", mid, p.id)
        check(msg and body.get("value") in (-1, 0, 1))
        require(c, p, msg["chat"], "chat", "edit")
        c.run("UPDATE messages SET meta=json_set(meta,'$.feedback',?) WHERE id=?", body["value"], mid)
    return {"ok": True}


def message_frame(data, previous=None):
    """Only append visible text while every other field stays identical."""
    seq = data["seq"]
    if (
        previous is not None
        and data["state"] == "running"
        and previous["seq"] < seq
        and data["text"].startswith(previous["text"])
        and data.keys() == previous.keys()
        and all(k in ("seq", "text") or data[k] == previous[k] for k in data)
    ):
        part = {
            "id": data["id"],
            "base": previous["seq"],
            "seq": seq,
            "append": data["text"][len(previous["text"]) :],
        }
        return f"id: {seq}\nevent: delta\ndata: {encode(part)}\n\n"
    return f"id: {seq}\ndata: {encode(data)}\n\n"


@router.get("/messages/{mid}/events")
async def events(mid: str, request: Request, p: User, after: int = -1, delta: bool = False):
    async def stream():
        seq = after
        previous = None
        last = now()
        while not await request.is_disconnected():
            try:
                with db() as c:
                    person = current(c, p.session)
                    msg = c.one("SELECT * FROM messages WHERE id=?", mid)
                    check(msg, "Nachricht fehlt", 404)
                    chat = require(c, person, msg["chat"], "chat")
                    check(
                        msg["owner"] == person.id or (msg["role"] == "assistant" and team.is_room(chat)),
                        "Nachricht fehlt",
                        404,
                    )
                    if person.scope is not None:
                        from .api import authorize

                        authorize(c, person, msg["chat"])
                    data = accessible(c, person, msg)
            except HTTPException:
                yield "event: revoked\ndata: {}\n\n"
                return
            if seq != data["seq"] or data["state"] not in ACTIVE or (delta and previous is None):
                seq = data["seq"]
                # Each connection, including a native EventSource reconnect,
                # starts from a fresh permission-checked snapshot. A final,
                # restricted or rewritten message is always a snapshot too.
                yield message_frame(data, previous)
                if delta:
                    previous = data
                last = now()
            if data["state"] not in ACTIVE:
                break
            if now() - last > 10000:
                yield ": ping\n\n"
                last = now()
            await asyncio.sleep(0.075)

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"X-Accel-Buffering": "no", "Cache-Control": "no-store, no-transform"},
    )


async def shutdown():
    tasks = list(workers.values())
    for task in tasks:
        task.cancel()
    await asyncio.gather(*tasks, return_exceptions=True)


@router.post("/messages/{mid}/heard")
def heard(mid: str, body: dict, p: User):
    with db(True) as c:
        msg = c.one("SELECT * FROM messages WHERE id=? AND owner=? AND role='assistant'", mid, p.id)
        check(msg, "Nachricht fehlt", 404)
        require(c, p, msg["chat"], "chat", "edit")
        count = min(len(msg["text"]), max(0, int(body.get("characters", 0))))
        c.run("UPDATE messages SET meta=json_set(meta,'$.heard',?),seq=seq+1 WHERE id=?", count, mid)
    return {"ok": True}
