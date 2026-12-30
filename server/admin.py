"""Instance administration. Revalidate the session in the same transaction as each decision."""

import os
import re
import secrets
from collections import deque
from typing import Annotated, Literal

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from . import monitor, retention
from .accounts import is_removed
from .auth import User, add_account, invalidate_challenges, new_password, normalize_email
from .db import FEATURES, GENERAL, check, db, decode, digest, encode, ident, now, valid
from .policy import all_groups, current, expand, grants, listing, principal

router = APIRouter(prefix="/api/admin")


def checked_limits(values):
    keys = {
        "concurrent",
        "messages",
        "input",
        "output",
        "minutes",
        "images",
        "fileMB",
        "storageMB",
        "toolSeconds",
        "cost",
        "periodHours",
        "warn",
    }
    check(
        isinstance(values, dict)
        and set(values) <= keys
        and all(type(v) in (int, float) and 0 <= v <= 10**12 for v in values.values())
        and values.get("periodHours", 24) >= 1
        and values.get("warn", 80) <= 100,
        "Kontingente prüfen",
        422,
    )
    return values


def operator(c, p, *, change=False):
    live = current(c, p.session)
    check(live.id == p.id, "Sitzung geändert", 401)
    live.require_admin()
    if change:
        live.recent()
    return live


def group_data(c, p):
    direct = {row["gid"] for row in c.all("SELECT gid FROM members WHERE owner=?", p.id)}
    return [{"id": g["id"], "name": g["name"], "direct": g["id"] in direct} for g in p.groups]


def policy_revision(c, actor):
    """Concurrency token for the admin view. No usage, activity or personal providers."""
    stamp = now()
    targets = c.all(
        """
        SELECT r.id,r.rev,r.owner,r.kind,g.audience,g.target,g.actions,g.expires
        FROM resources r
        JOIN resources co ON co.id=CASE WHEN r.kind='model' THEN json_extract(r.meta,'$.connection') ELSE r.id END
        LEFT JOIN grants g ON g.object=r.id AND (g.expires IS NULL OR g.expires>?)
        WHERE r.kind IN ('connection','model') AND r.deleted IS NULL AND co.deleted IS NULL
          AND (r.expires IS NULL OR r.expires>?) AND (co.expires IS NULL OR co.expires>?)
          AND NOT coalesce(json_extract(co.meta,'$.personal'),0)
          AND NOT coalesce(json_extract(r.meta,'$.personal'),0)
          AND (NOT coalesce(json_extract(co.meta,'$.restricted'),0) OR co.owner=?)
        ORDER BY r.id,g.audience,g.target
    """,
        stamp,
        stamp,
        stamp,
        actor.id,
    )
    return digest(
        encode(
            [
                c.all("""SELECT id,name,email,role,state,limits,identity IS NOT NULL sso,password<>'' ready
                 FROM accounts ORDER BY id"""),
                c.all("SELECT * FROM groups ORDER BY id"),
                c.all("SELECT owner,gid FROM members ORDER BY owner,gid"),
                c.setting("allowInternal", False),
                targets,
            ]
        )
    )


def check_revision(c, actor, expected):
    if expected is not None:
        check(
            expected == policy_revision(c, actor),
            "Die Rechte oder Konten wurden inzwischen geändert. Erneut öffnen und Vorschau prüfen.",
            409,
        )


def membership_paths(c, p):
    """One shortest inheritance path per effective group, never another member's data."""
    groups = {g["id"]: g for g in p.groups}
    direct = {r["gid"] for r in c.all("SELECT gid FROM members WHERE owner=?", p.id)} | {"all"}
    pending = deque((gid, []) for gid in groups if gid in direct)
    paths = {}
    while pending:
        gid, trail = pending.popleft()
        if gid in paths:
            continue
        group = groups[gid]
        paths[gid] = [*trail, group["name"]]
        pending.extend((parent, paths[gid]) for parent in group["parents"] if parent in groups)
    return paths


def access_path(paths, groups, direct):
    result = [{"kind": "direct"}] if direct else []
    result.extend({"kind": "group", "path": path} for gid, path in paths.items() if gid in groups)
    return result


def reasons(c, p, viewer=None):
    """Show only usable models, and never leak another person's private provider setup."""
    from .model_evidence import require_text_profile
    from .providers import external, get_model

    if p.account["state"] != "active":
        return {"rights": {}, "models": [], "defaults": {}}
    paths = membership_paths(c, p)
    models = []
    for item in listing(c, p, "model", "use") if "chat" in p.rights else []:
        if item["meta"].get("personal"):
            continue
        try:
            model, connection = get_model(c, p, item["id"])
            require_text_profile(model["meta"])
        except HTTPException:
            continue
        if (
            connection["meta"].get("personal")
            or connection["meta"].get("restricted")
            and (viewer is None or viewer.id != connection["owner"])
        ):
            continue
        active = [g for g in grants(c, p, model) if "use" in decode(g["actions"])]
        targets = {g["target"] for g in active if g["audience"] == "group"}
        names = [g["name"] for g in p.groups if g["id"] in targets]
        direct = any(g["audience"] == "user" and g["target"] == p.id for g in active)
        if direct:
            names.append("Direkt")
        cfg = connection["meta"]
        connection_via = access_path(paths, cfg["allowedGroups"], p.id in cfg["allowedUsers"])
        if not cfg.get("restricted"):
            if p.admin:
                connection_via = [{"kind": "admin"}]
            elif not cfg["allowedGroups"] and not cfg["allowedUsers"]:
                connection_via = [{"kind": "workspace"}]
        models.append(
            {
                "id": model["id"],
                "name": model["name"],
                "via": ["Admin"] if p.admin else names,
                "modelPath": [{"kind": "admin"}] if p.admin else access_path(paths, targets, direct),
                "connectionPath": connection_via,
                "connectionName": connection["name"],
                "external": external(connection),
            }
        )
    defaults = p.summary()["defaults"]
    if defaults.get("model") and defaults["model"] not in {model["id"] for model in models}:
        defaults.pop("model")
    return {
        "rights": {
            r: ["Admin"] if p.admin else [g["name"] for g in p.groups if r in g["rights"]]
            for r in sorted(p.rights)
        },
        "models": models,
        "defaults": defaults,
    }


def settings_revision(c):
    return digest(
        encode(
            [
                c.setting(key)
                for key in (
                    "name",
                    "registration",
                    "allowInternal",
                    "allowCode",
                    "allowPublic",
                    "retention",
                )
            ]
        )
    )


@router.get("/state")
def state(p: User):
    from .links import address

    with db() as c:
        operator_view = operator(c, p)
        users = []
        counts = {
            u["owner"]: u
            for u in c.all("""SELECT owner,count(*) count,
               coalesce(sum(coalesce(json_extract(counters,'$.input'),0)+coalesce(json_extract(counters,'$.output'),0)),0) tokens
               FROM usage GROUP BY owner""")
        }
        for a in c.all(
            "SELECT id,name,email,role,state,seen,created,limits,identity IS NOT NULL AS sso FROM accounts ORDER BY name"
        ):
            if is_removed(a):
                continue
            user = principal(c, a["id"], allow_inactive=True)
            usage = counts.get(a["id"], {})
            users.append(
                {
                    **a,
                    "limits": decode(a["limits"]),
                    "groups": group_data(c, user),
                    "usage": {"count": usage.get("count", 0), "tokens": usage.get("tokens", 0)},
                    "effective": reasons(c, user, operator_view),
                }
            )
        services = {}
        for kind, service in c.setting("services", {}).items():
            record = c.one(
                "SELECT owner,meta FROM resources WHERE id=? AND kind='connection' AND deleted IS NULL",
                service.get("connection"),
            )
            if not record:
                continue
            meta = decode(record["meta"])
            if meta.get("personal") or meta.get("restricted") and record["owner"] != operator_view.id:
                continue
            services[kind] = {
                k: service[k] for k in ("connection", "model", "voice", "unitPrice") if k in service
            }
        return {
            "users": users,
            "policyRevision": policy_revision(c, operator_view),
            "settingsRevision": settings_revision(c),
            "groups": list(all_groups(c).values()),
            "features": FEATURES,
            "registration": c.setting("registration", "closed"),
            "name": c.setting("name", "Chatbob"),
            "retention": c.setting("retention", {}),
            "services": services,
            "builtinSearch": c.setting("builtinSearch", True) and "search" not in c.setting("services", {}),
            "defaultRights": GENERAL,
            "internal": c.setting("allowInternal", False),
            "bundledText": os.environ.get("CHATBOB_BUNDLED_TEXT") == "1",
            "bundledWhisper": os.environ.get("CHATBOB_BUNDLED_WHISPER") == "1",
            "allowCode": c.setting("allowCode", False),
            "allowPublic": c.setting("allowPublic", False),
            "canPublish": bool(address()),
            "labels": monitor.providers(c, operator_view, labels=True),
        }


@router.get("/health")
def health(
    p: User,
    hours: int = 24,
    code: str = "",
    by: Literal["model", "account", "group", "connection", "day"] = "model",
):
    with db() as c:
        actor = operator(c, p)
        check(hours in (1, 24, 168, 720), "Zeitraum prüfen", 422)
        check(not code or re.fullmatch(r"[a-fA-F0-9]{12}", code), "Supportcode prüfen", 422)
        return monitor.summary(c, actor, hours, code.lower(), by)


class Diagnostic(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    hours: int = 24
    code: str = Field(default="", pattern=r"^(?:[a-fA-F0-9]{12})?$")


@router.post("/diagnostics")
def diagnostics(body: Diagnostic, p: User):
    with db() as c:
        actor = operator(c, p, change=True)
        check(body.hours in (1, 24, 168, 720), "Zeitraum prüfen", 422)
        report = monitor.diagnostics(c, actor, body.hours, body.code.lower())
    with db(True) as c:
        actor = operator(c, p, change=True)
        c.audit(actor.id, "ops.diagnostics")
    return report


@router.post("/workers")
def worker_health(p: User):
    with db() as c:
        operator(c, p)
    # A worker may be busy rendering. Never wait for its response while holding the database.
    result = monitor.probes()
    with db(True) as c:
        return monitor.observe_workers(c, operator(c, p), result)


@router.get("/consumption/{kind}/{uid}")
def consumption_report(kind: Literal["account", "group"], uid: str, p: User):
    from .quotas import consumption

    with db() as c:
        operator(c, p)
        entries = []
        if kind == "account":
            target = principal(c, uid, allow_inactive=True)
            check(not is_removed(target.account), "Konto nicht verfügbar", 404)
            entries.append(
                ("account", uid, target.account["name"], decode(target.account["limits"]), {"owner": uid})
            )
            inherited = target.groups
        else:
            groups = all_groups(c)
            check(uid in groups, "Gruppe fehlt", 404)
            group = groups[uid]
            entries.append(("group", uid, group["name"], group["limits"], {"gid": uid}))
            inherited = expand(groups, ["all", *group["parents"]])
        for group in inherited:
            if group["id"] != uid and group["limits"]:
                entries.append(("group", group["id"], group["name"], group["limits"], {"gid": group["id"]}))
        rows = []
        for index, (scope, key, name, limits, selector) in enumerate(entries):
            result = consumption(c, selector, {"storageMB": 0, **limits})
            rows.append(
                {
                    "kind": scope,
                    "id": key,
                    "name": name,
                    "inherited": index > 0,
                    "limits": limits,
                    "warning": limits.get("warn", 80),
                    "hours": limits.get("periodHours", 24),
                    **result,
                }
            )
        return {"at": now(), "scopes": rows}


@router.post("/retention/preview")
def retention_preview(body: dict, p: User):
    with db() as c:
        operator(c, p)
        return retention.preview(c, body)


@router.patch("/settings")
def settings(body: dict, p: User, if_match: Annotated[str | None, Header()] = None):
    from .links import address, policy_changed

    with db(True) as c:
        actor = operator(c, p)
        if if_match is not None:
            check(
                if_match == '"' + settings_revision(c) + '"',
                "Richtlinien inzwischen geändert. Aktuellen Stand prüfen und erneut speichern.",
                412,
            )
        for k, v in body.items():
            check(
                k in ("registration", "name", "retention", "allowInternal", "allowCode", "allowPublic"),
                "Einstellung unbekannt",
                422,
            )
            if k == "registration":
                check(v in ("closed", "pending", "invite"), "Registrierungsmodus prüfen", 422)
            if k == "name":
                v = valid(v, 70)
            if k in ("allowInternal", "allowCode", "allowPublic"):
                check(type(v) is bool, "Wert prüfen", 422)
            if k == "retention":
                v = retention.merge(c, v)
            changed = v != c.setting(k, False if k.startswith("allow") else None)
            if k != "name" and changed:
                actor.recent()
            if k == "allowPublic" and changed and v:
                check(address(), "Für öffentliche Links CHATBOB_ORIGIN und CHATBOB_HTTPS einrichten", 422)
            c.set(k, v)
            if k == "allowPublic" and changed:
                policy_changed(c)
            c.audit(actor.id, "settings." + k)
    return {"ok": True}


class Group(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    id: str | None = None
    name: str = Field(max_length=100)
    rights: list[str] = Field(default_factory=list, max_length=128)
    parents: list[str] = Field(default_factory=list, max_length=256)
    priority: int = Field(default=0, ge=-10000, le=10000)
    defaults: dict = Field(default_factory=dict)
    limits: dict = Field(default_factory=dict)


def group_defaults(c, p, values, prior):
    from .model_evidence import require_text_profile
    from .providers import get_model, validate_params

    check(
        set(values) <= {"model", "params"}
        and isinstance(values.get("model", ""), str)
        and isinstance(values.get("params", {}), dict),
        "Gruppenstandards prüfen",
        422,
    )
    validate_params(values.get("params", {}))
    if values.get("model") and prior.get("model") != values["model"]:
        model, connection = get_model(c, p, values["model"])
        require_text_profile(model["meta"])
        check(
            not model["meta"].get("personal") and not connection["meta"].get("restricted"),
            "Geschützte Verbindungen sind kein Gruppenstandard",
            422,
        )


def group_ids(c, values):
    check(
        isinstance(values, list)
        and len(values) <= 256
        and all(isinstance(s, str) and 0 < len(s) <= 64 for s in values),
        "Gruppen prüfen",
        422,
    )
    expand(all_groups(c), values)
    return sorted(set(values) - {"all"})


def group_before(c, actor, gid):
    affected = []
    for row in c.all("SELECT id,name FROM accounts WHERE state='active' ORDER BY name,id"):
        user = principal(c, row["id"])
        if gid in user.gids:
            affected.append((row, user, reasons(c, user, actor)))
    c.execute("SAVEPOINT group_preview")
    return affected


def group_after(c, actor, affected):
    changes = []
    for row, old, before in affected:
        proposed = principal(c, row["id"])
        changes.append(
            {
                **row,
                "added": sorted(proposed.rights - old.rights),
                "removed": sorted(old.rights - proposed.rights),
                "groups": [g["name"] for g in proposed.groups],
                "before": before,
                "after": reasons(c, proposed, actor),
            }
        )
    c.execute("ROLLBACK TO group_preview")
    c.execute("RELEASE group_preview")
    return changes


@router.post("/groups")
def save_group(body: Group, p: User, preview: bool = False, expected: str | None = None):
    from .links import policy_changed

    gid = body.id or ident()
    with db(True) as c:
        actor = operator(c, p, change=not preview)
        check_revision(c, actor, expected)
        check(set(body.rights) <= set(FEATURES), "Funktionsrecht unbekannt", 422)
        gs = all_groups(c)
        check(body.id is None or gid in gs, "Gruppe fehlt", 404)
        check(gid != "all" or not body.parents, "Basisgruppe kann keine Eltern erben", 422)
        group_defaults(c, actor, body.defaults, gs.get(gid, {}).get("defaults", {}))
        proposal = {**body.model_dump(), "id": gid, "name": valid(body.name, 100)}
        check(
            not any(g["name"] == proposal["name"] and g["id"] != gid for g in gs.values()),
            "Gruppenname bereits vergeben",
            409,
        )
        gs[gid] = proposal
        expand(gs, [gid])
        verify_descendants(gs, gid)
        checked_limits(body.limits)
        if preview:
            affected = group_before(c, actor, gid)
        c.run(
            """INSERT INTO groups(id,name,rights,parents,priority,defaults,limits) VALUES(?,?,?,?,?,?,?)
             ON CONFLICT(id) DO UPDATE SET name=excluded.name,rights=excluded.rights,parents=excluded.parents,
             priority=excluded.priority,defaults=excluded.defaults,limits=excluded.limits""",
            gid,
            proposal["name"],
            encode(body.rights),
            encode(body.parents),
            body.priority,
            encode(body.defaults),
            encode(body.limits),
        )
        if preview:
            return group_after(c, actor, affected)
        policy_changed(c)
        c.audit(actor.id, "group.update", gid)
        return proposal


def verify_descendants(groups, changed):
    """A parent edit must not strand descendants beyond the login depth bound."""
    children = {}
    for gid, item in groups.items():
        for parent in item["parents"]:
            children.setdefault(parent, set()).add(gid)
    ancestors = {gid: g["parents"] for gid, g in groups.items()}

    def longest(edges):
        depths = {}

        def distance(gid, path):
            check(gid not in path and len(path) < 32, "Gruppenvererbung zu tief oder zyklisch", 422)
            if gid not in depths:
                depths[gid] = 1 + max(
                    (distance(other, path | {gid}) for other in edges.get(gid, ())), default=0
                )
            return depths[gid]

        return distance(changed, set())

    check(
        longest(ancestors) + longest(children) - 1 <= 32,
        "Eine Untergruppe würde mehr als 32 Ebenen erben",
        422,
    )


@router.post("/groups/{gid}/deletion-preview")
def deletion_preview(gid: str, p: User, expected: str | None = None):
    return remove_group(gid, p, expected, None, preview=True)


@router.delete("/groups/{gid}")
def delete_group(gid: str, p: User, expected: str | None = None, impact: str | None = None):
    return remove_group(gid, p, expected, impact, preview=False)


def remove_group(gid, p, expected, impact, *, preview):
    from .links import policy_changed

    with db(True) as c:
        actor = operator(c, p, change=not preview)
        check_revision(c, actor, expected)
        groups = all_groups(c)
        check(gid in groups, "Gruppe fehlt", 404)
        check(
            gid != "all" and not any(gid in g["parents"] for g in groups.values()),
            "Abhängige Gruppen vorhanden",
            409,
        )
        # Empty connection allowlists can mean instance-wide access. Require
        # explicit reassignment before retiring any referenced group.
        check(
            not c.one(
                """SELECT 1 FROM resources r,json_each(r.meta,'$.allowedGroups') j
                           WHERE r.kind='connection' AND j.value=? LIMIT 1""",
                gid,
            ),
            "Gruppe ist als Zugangsbeschränkung einer Verbindung gesetzt. Zuerst dort anpassen.",
            409,
        )
        invites = c.all(
            """SELECT token,expires FROM tickets
                           WHERE kind='invite' AND EXISTS (
                             SELECT 1 FROM json_each(tickets.data,'$.groups') WHERE value=?)
                           ORDER BY token""",
            gid,
        )
        sharing = c.all(
            """SELECT object,actions,expires FROM grants
                           WHERE audience='group' AND target=? ORDER BY object""",
            gid,
        )
        revision = digest(encode([policy_revision(c, actor), gid, invites, sharing]))
        if impact is not None:
            check(impact == revision, "Freigaben oder Einladungen geändert. Vorschau erneut prüfen.", 409)
        if preview:
            affected = group_before(c, actor, gid)
            members = c.one("SELECT count(*) n FROM members WHERE gid=?", gid)["n"]
        for ticket in invites:
            c.run("DELETE FROM tickets WHERE token=?", ticket["token"])
        for row in c.all(
            """SELECT id,meta FROM resources WHERE kind='model'
                            AND EXISTS (SELECT 1 FROM json_each(resources.meta,'$.allowedGroups') WHERE value=?)""",
            gid,
        ):
            meta = decode(row["meta"])
            meta["allowedGroups"] = [group for group in meta["allowedGroups"] if group != gid]
            c.run(
                "UPDATE resources SET rev=rev+1,updated=?,meta=? WHERE id=?", now(), encode(meta), row["id"]
            )
        c.run("DELETE FROM grants WHERE audience='group' AND target=?", gid)
        c.run("DELETE FROM groups WHERE id=?", gid)
        if preview:
            return {
                "changes": group_after(c, actor, affected),
                "members": members,
                "invitations": len(invites),
                "grants": len(sharing),
                "impact": revision,
            }
        policy_changed(c)
        c.audit(actor.id, "group.delete", gid)
    return {"ok": True}


@router.post("/accounts")
def create_user(body: dict, p: User, expected: str | None = None):
    with db(True) as c:
        actor = operator(c, p, change=True)
        check_revision(c, actor, expected)
        check(
            isinstance(body.get("email"), str) and isinstance(body.get("password"), str),
            "Kontodaten prüfen",
            422,
        )
        email = normalize_email(body["email"])
        groups = group_ids(c, body.get("groups", []))
        uid = add_account(c, email, body.get("name"), new_password(body["password"]), groups=groups)
        c.run("DELETE FROM tickets WHERE kind='invite' AND email=?", email)
        c.audit(actor.id, "account.add", uid)
    return {"id": uid}


def ticket_revision(ticket):
    return digest("chatbob/ticket/revoke/1:" + ticket["token"])


@router.get("/tickets")
def open_tickets(p: User, offset: int = 0):
    with db() as c:
        operator(c, p, change=True)
        check(0 <= offset <= 1000000, "Ungültige Seite", 422)
        groups = all_groups(c)
        stamp = now()
        rows = c.all(
            """SELECT token,kind,email,expires,data FROM tickets
                       WHERE kind IN ('invite','reset') AND expires>?
                       ORDER BY expires,email LIMIT 31 OFFSET ?""",
            stamp,
            offset,
        )
        return {
            "items": [
                {
                    "kind": r["kind"],
                    "email": r["email"],
                    "expires": r["expires"],
                    "revision": ticket_revision(r),
                    "groups": [
                        groups[k]["name"] for k in decode(r["data"]).get("groups", []) if k in groups
                    ]
                    if r["kind"] == "invite"
                    else [],
                }
                for r in rows[:30]
            ],
            "more": len(rows) > 30,
            "closed": c.setting("registration", "closed") == "closed",
        }


@router.post("/tickets/{kind}/revoke")
def revoke_ticket(kind: Literal["invite", "reset"], body: dict, p: User):
    with db(True) as c:
        actor = operator(c, p, change=True)
        check(isinstance(body.get("email"), str), "E-Mail-Adresse prüfen", 422)
        email = normalize_email(body["email"])
        row = c.one("SELECT token FROM tickets WHERE kind=? AND email=? AND expires>?", kind, email, now())
        check(
            row and ticket_revision(row) == body.get("revision"),
            "Code bereits verwendet, ersetzt oder abgelaufen. Liste aktualisieren.",
            409,
        )
        c.run("DELETE FROM tickets WHERE token=?", row["token"])
        subject = c.one("SELECT id FROM accounts WHERE email=?", email)
        c.audit(actor.id, "ticket.revoke." + kind, subject["id"] if subject else None)
    return {"ok": True}


@router.post("/tickets/{kind}")
def invite(kind: Literal["invite", "reset"], body: dict, p: User, expected: str | None = None):
    with db(True) as c:
        actor = operator(c, p, change=True)
        check_revision(c, actor, expected)
        check(isinstance(body.get("email"), str), "E-Mail-Adresse prüfen", 422)
        email = normalize_email(body["email"])
        a = c.one("SELECT * FROM accounts WHERE email=?", email)
        check(not a or not is_removed(a), "Konto nicht verfügbar", 404)
        check(
            (kind == "reset" and a and not a["identity"] and a["state"] in ("active", "pending"))
            or (kind == "invite" and not a),
            "Konto und Vorgang prüfen",
            422,
        )
        groups = group_ids(c, body.get("groups", [])) if kind == "invite" else []
        token = secrets.token_urlsafe(27)
        exp = now() + (86400000 if kind == "invite" else 900000)
        c.run("DELETE FROM tickets WHERE kind=? AND email=?", kind, email)
        c.run(
            "INSERT INTO tickets VALUES(?,?,?,?,?)",
            digest(token),
            kind,
            email,
            exp,
            encode({"groups": groups}),
        )
        c.audit(actor.id, "ticket." + kind, a["id"] if a else None)
        return {"code": token, "expires": exp}


@router.patch("/accounts/{uid}")
def update_user(uid: str, body: dict, p: User, preview: bool = False, expected: str | None = None):
    from .links import policy_changed

    with db(True) as c:
        actor = operator(c, p, change=not preview)
        check_revision(c, actor, expected)
        old = principal(c, uid, allow_inactive=True)
        a = old.account
        check(not is_removed(a), "Konto nicht verfügbar", 404)
        check(
            set(body) <= {"state", "role", "groups", "limits", "revoke"}
            and type(body.get("revoke", False)) is bool,
            "Kontoeinstellungen prüfen",
            422,
        )
        state = body.get("state", a["state"])
        role = body.get("role", a["role"])
        check(
            role in ("admin", "user") and state in ("active", "pending", "blocked", "archived"),
            "Status prüfen",
            422,
        )
        check(
            role != "admin" or state != "active" or a["password"],
            "Zuerst ein Kontopasswort einrichten",
            409,
        )
        groups = group_ids(c, body["groups"]) if "groups" in body else None
        limits = checked_limits(body.get("limits", decode(a["limits"])))
        if preview:
            before = reasons(c, old, actor)
            c.execute("SAVEPOINT account_preview")
        c.run("UPDATE accounts SET role=?,state=?,limits=? WHERE id=?", role, state, encode(limits), uid)
        check(
            c.one("SELECT id FROM accounts WHERE role='admin' AND state='active' AND password<>''"),
            "Letzter aktiver Administrator",
            409,
        )
        if groups is not None:
            c.run("DELETE FROM members WHERE owner=?", uid)
            for gid in groups:
                c.run("INSERT INTO members VALUES(?,?)", uid, gid)
        if preview:
            proposal = principal(c, uid, allow_inactive=True)
            after = reasons(c, proposal, actor)
            c.execute("ROLLBACK TO account_preview")
            c.execute("RELEASE account_preview")
            return {"before": before, "after": after}
        if state != "active" or role != a["role"] or body.get("revoke"):
            c.run("DELETE FROM sessions WHERE owner=?", uid)
            invalidate_challenges(c, a)
        policy_changed(c, uid)
        c.audit(actor.id, "account.update", uid)
    return {"ok": True}
