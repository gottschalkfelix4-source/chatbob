"""Opt-in local first-run preset. No default provider or credentials in a fresh install."""

import json
import sys
from getpass import getpass

from .db import check, db, encode, folder, now, seal, unseal
from .model_catalog import (
    AI_ROUTER_CONTEXT,
    AI_ROUTER_OUTPUT,
    PRESET_URL,
    cache_catalog,
    cached_report,
    preset,
    refresh,
)
from .model_info import model_info
from .network import contains_secret
from .policy import grant, make, principal, resource
from .providers import Connection, Model, can_connect, secret

TARGET = PRESET_URL
CHAT = "Qwen4-35B-A3B"
SERVICES = {
    "embedding": "Qwen3-Embedding",
    "rerank": "Qwen3-Reranker",
    "stt": "whisper-large-v3-turbo",
    "tts": "kokoro",
}
TICKET = "local.bootstrap.airouter"


def stage(key):
    key = key.strip()
    check(
        12 <= len(key) <= 8192 and key.isascii() and all(32 < ord(s) < 127 for s in key),
        "Schlüssel prüfen",
        422,
    )
    with db(True) as c:
        check(not c.one("SELECT 1 FROM accounts"), "Bereits eingerichtet. Bitte Verwaltung verwenden.", 409)
        check(not c.one("SELECT 1 FROM tickets WHERE token=?", TICKET), "Vorgabe bereits vorhanden", 409)
        c.run("INSERT INTO tickets VALUES(?,'provider','',?,?)", TICKET, now() + 90 * 86400000, seal(key))


def apply_preset(c, uid):
    record = c.one(
        "SELECT data FROM tickets WHERE kind='provider' AND token=? AND expires>?", TICKET, now()
    )
    if not record:
        return
    p = principal(c, uid)
    p.require_admin()
    cfg = Connection(
        name="AI Router", url=TARGET, allowedUsers=[uid], restricted=True, autoServices=True
    ).model_dump(exclude={"name", "key", "removeKey", "approved"})
    cfg["ips"] = []
    cfg["preset"] = "airouter"
    conn = make(c, p, "connection", "AI Router", cfg)
    c.run("INSERT INTO vault VALUES(?,?)", conn["id"], seal(unseal(record["data"])))
    model = Model(
        name=CHAT,
        connection=conn["id"],
        exact=CHAT,
        context=AI_ROUTER_CONTEXT[CHAT],
        output=AI_ROUTER_OUTPUT,
        manualLimits=[],
        description="Chat und Dokumente. Startprofil mit automatischen Modellgrenzen.",
        allowedUsers=[uid],
    )
    profile = {**model.model_dump(exclude={"name"}), "personal": False}
    refresh(profile, None, set())
    m = make(c, p, "model", CHAT, profile)
    grant(c, m, "user", uid, ["use"])
    services = c.setting("services", {})
    for kind, value in SERVICES.items():
        services.setdefault(kind, {"connection": conn["id"], "model": value, "voice": "af_heart"})
    c.set("services", services)
    c.run("UPDATE accounts SET prefs=? WHERE id=?", encode({"model": m["id"]}), uid)
    c.run("DELETE FROM tickets WHERE token=?", TICKET)
    c.audit(uid, "connection.bootstrap", conn["id"])


def add_preset_chats(c, p, co, rows):
    """Only add missing chat IDs on the original owner-only connection. Never change grants."""
    cfg = co["meta"]
    if not (
        preset(c, co)
        and cfg["restricted"]
        and set(cfg["allowedUsers"]) == {p.id}
        and not cfg["allowedGroups"]
        and p.id == co["owner"]
    ):
        return []
    seen = {
        r["exact"]
        for r in c.all(
            """SELECT json_extract(meta,'$.exact') AS exact
          FROM resources WHERE kind='model' AND json_extract(meta,'$.connection')=?""",
            co["id"],
        )
    }
    created = []
    for row in rows:
        exact = row["id"]
        if row["kind"] != "chat" or exact in seen:
            continue
        model = Model(
            name=exact[:240], connection=co["id"], exact=exact, manualLimits=[], allowedUsers=[p.id]
        )
        profile = {**model.model_dump(exclude={"name"}), "personal": False}
        refresh(profile, cached_report(co, exact), set())
        obj = make(c, p, "model", model.name, profile)
        grant(c, obj, "user", p.id, ["use"])
        c.audit(p.id, "model.bootstrap", obj["id"])
        created.append(obj["id"])
        seen.add(exact)
    return created


def import_airouter(payload, connection_id=None):
    """Local operator import of the exact host's raw catalogue. No HTTP, DNS or startup migration."""
    data = payload
    if isinstance(payload, dict):
        for field in ("base_url", "baseUrl", "target"):
            check(field not in payload or payload[field] == TARGET, "Anderes Anbieterziel im Katalog", 422)
        data = payload.get("data", payload.get("models"))
    check(
        isinstance(data, list) and 0 < len(data) <= 2000, "Rohkatalog mit 1 bis 2000 Modellen erwartet", 422
    )
    rows = {}
    for item in data:
        entry = model_info(item)
        check(entry, "Modell-ID im Katalog prüfen", 422)
        check(entry["id"] not in rows, "Doppelte Modell-ID im Katalog", 422)
        rows[entry["id"]] = entry
    check((folder() / "chatbob.sqlite").is_file(), "Bestehende Installation nicht gefunden", 404)
    with db(True) as c:
        matches = c.all(
            """SELECT id FROM resources WHERE kind='connection' AND deleted IS NULL
                       AND json_extract(meta,'$.url')=? AND json_extract(meta,'$.personal')=0
                       AND json_extract(meta,'$.internal')=0 AND json_extract(meta,'$.protocol')='chat'
                       AND (? IS NULL OR id=?)""",
            TARGET,
            connection_id,
            connection_id,
        )
        check(
            len(matches) == 1,
            "Genau eine zentrale AI-Router-Verbindung erforderlich · Verbindungs-ID prüfen",
            409,
        )
        co = resource(c, matches[0]["id"], "connection")
        p = principal(c, co["owner"])
        p.require_admin()
        check(can_connect(c, p, co), "Eigentümer oder Freigabe prüfen", 403)
        check(
            not contains_secret(list(rows.values()), secret(c, co)), "Zugangsdaten im Katalog gesperrt", 422
        )
        result = cache_catalog(c, p, co, list(rows.values()), source="offline")
        created = add_preset_chats(c, p, co, result["models"])
        return {
            "connection": co["id"],
            "count": len(result["models"]),
            "created": created,
            "updated": result["updated"],
            "assigned": result["assigned"],
        }


def main():
    from fastapi import HTTPException

    try:
        if sys.argv[1:2] == ["--import-airouter"] and len(sys.argv) in (2, 3):
            check(not sys.stdin.isatty(), "Rohkatalog als JSON über die Standardeingabe übergeben", 422)
            raw = sys.stdin.buffer.read(12 * 1024 * 1024 + 1)
            check(0 < len(raw) <= 12 * 1024 * 1024, "Katalog fehlt oder ist größer als 12 MiB", 413)
            try:
                payload = json.loads(raw)
            except (ValueError, TypeError, RecursionError):
                raise SystemExit("Rohkatalog als gültiges JSON übergeben") from None
            print(encode(import_airouter(payload, sys.argv[2] if len(sys.argv) == 3 else None)))
            return
        if sys.argv[1:] == ["--status"]:
            with db() as c:
                row = c.one("SELECT data FROM tickets WHERE token=? AND expires>?", TICKET, now())
                if row and unseal(row["data"]):
                    print("AI Router zur Einrichtung hinterlegt. Tresor lesbar.")
                else:
                    print("Keine ausstehende Vorbelegung.")
            return
        if sys.argv[1:] != ["--airouter"]:
            raise SystemExit(
                "python -m server.bootstrap --airouter | --status | --import-airouter [connectionId]"
            )
        stage(getpass("AI Router: ") if sys.stdin.isatty() else sys.stdin.readline(8194))
        print("AI Router für das erste Administratorkonto hinterlegt. Kein Netzaufruf.")
    except HTTPException as e:
        raise SystemExit(e.detail) from None


if __name__ == "__main__":
    main()
