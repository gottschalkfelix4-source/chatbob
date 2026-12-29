import re
from dataclasses import dataclass

from fastapi import Request

from .db import ACTIONS, FEATURES, check, db, decode, digest, encode, ident, now, valid


@dataclass
class Principal:
    id: str
    session: str
    account: dict
    groups: list
    rights: set
    scope: dict | None
    confirmed: int = 0

    @property
    def admin(self):
        return self.account["role"] == "admin" and self.scope is None

    @property
    def prefs(self):
        return {} if self.scope is not None else decode(self.account["prefs"])

    @property
    def gids(self):
        return {g["id"] for g in self.groups}

    def need(self, feature):
        check(feature in self.rights, "Funktionsrecht fehlt · " + feature)

    def require_admin(self):
        check(self.admin, "Nur für die Verwaltung")

    def recent(self):
        check(
            self.confirmed > now() - 600000 and self.scope is None, "Bitte Anmeldung erneut bestätigen", 428
        )

    def default(self, key, otherwise=None):
        for g in self.groups:
            if key in g["defaults"]:
                return g["defaults"][key]
        return otherwise

    def summary(self):
        # The same priority order as default(). Expose the source of each
        # effective setting, never other groups' overridden model choices.
        origins = {
            key: group["id"]
            for group in reversed(self.groups)
            for key in ("model", "params")
            if key in group["defaults"]
        }
        sources = {}
        for key, group_id in origins.items():
            sources.setdefault(group_id, []).append(key)
        return {
            **{k: self.account[k] for k in ("id", "email", "name", "role", "state")},
            "prefs": self.prefs,
            "mfa": bool(self.account["totp"]),
            "rights": sorted(self.rights),
            "groups": [
                {
                    "id": g["id"],
                    "name": g["name"],
                    **({"provides": sources[g["id"]]} if g["id"] in sources else {}),
                }
                for g in self.groups
            ],
            "defaults": {k: v for g in reversed(self.groups) for k, v in g["defaults"].items()},
        }


def all_groups(c):
    return {
        row["id"]: {**row, **{k: decode(row[k]) for k in ("parents", "rights", "defaults", "limits")}}
        for row in c.all("SELECT * FROM groups ORDER BY priority DESC, name")
    }


def expand(groups, initial):
    result = set()

    def visit(gid, path):
        check(gid in groups and gid not in path and len(path) < 32, "Ungültige Gruppenvererbung", 422)
        if gid in result:
            return
        for parent in groups[gid]["parents"]:
            visit(parent, path | {gid})
        result.add(gid)

    for gid in initial:
        visit(gid, set())
    return [g for g in groups.values() if g["id"] in result]


def principal(c, uid, sid="", scope=None, confirmed=0, allow_inactive=False, group_override=None):
    account = c.one("SELECT * FROM accounts WHERE id=?", uid)
    check(account and (allow_inactive or account["state"] == "active"), "Konto nicht aktiv", 403)
    ids = (
        [m["gid"] for m in c.all("SELECT gid FROM members WHERE owner=?", uid)]
        if group_override is None
        else group_override
    )
    groups = expand(all_groups(c), ["all", *ids])
    rights = set(FEATURES) if account["role"] == "admin" else {r for g in groups for r in g["rights"]}
    if account["state"] != "active":
        rights = set()
    if scope is not None:
        check("api" in rights and account["state"] == "active")
        rights.intersection_update(scope["actions"])
    return Principal(uid, sid, account, groups, rights, scope, confirmed)


def current(c, sid, pending=False):
    row = c.one("SELECT * FROM sessions WHERE id=? AND expires>?", sid, now())
    check(row, "Anmeldung erforderlich", 401)
    person = principal(
        c,
        row["owner"],
        sid,
        None if row["kind"] == "browser" else decode(row["scope"]),
        row["confirmed"],
        pending,
    )
    check(person.account["state"] in ("active", "pending"), "Sitzung beendet", 401)
    return person


def session_id(req):
    auth = req.headers.get("authorization", "")
    if auth:
        check(auth.startswith("Bearer cb_"), "Persönlicher API-Schlüssel erforderlich", 401)
        return digest("api:" + auth[7:])
    cookie = req.cookies.get("chatbob", "")
    return digest(cookie if re.fullmatch(r"[a-zA-Z0-9_-]+", cookie) else "")


def actor(req: Request):
    with db() as c:
        p = current(c, session_id(req))
        check((p.scope is not None) == bool(req.headers.get("authorization")), "Ungültige Sitzungsart", 401)
        return p


def unpack(row):
    return {**row, "meta": decode(row["meta"])}


def resource(c, oid, kind=None, trashed=False):
    row = c.one("SELECT * FROM resources WHERE id=? AND (expires IS NULL OR expires>?)", oid, now())
    check(
        row and (trashed or not row["deleted"]) and (not kind or row["kind"] == kind),
        "Eintrag nicht verfügbar",
        404,
    )
    return unpack(row)


def grants(c, p, obj):
    items = c.all(
        "SELECT * FROM grants WHERE object=? AND (expires IS NULL OR expires>?)", obj["id"], now()
    )
    return [
        g
        for g in items
        if (g["audience"] == "user" and g["target"] == p.id)
        or (g["audience"] == "group" and g["target"] in p.gids)
    ]


def allowed(c, p, obj, action="view", inherited=False):
    if (
        p.account["state"] != "active"
        or obj.get("deleted")
        or (obj.get("expires") and obj["expires"] <= now())
    ):
        return False
    if obj["kind"] in ("model", "connection", "tool"):
        if obj["meta"].get("personal") and obj["owner"] != p.id:
            return False
        if obj["meta"].get("personal") and "personal" not in p.rights:
            return False
        if obj["kind"] == "model" and p.scope is not None and obj["id"] not in p.scope["models"]:
            return False
        if p.admin or (
            p.account["role"] == "admin"
            and p.scope is not None
            and obj["kind"] == "model"
            and action == "use"
        ):
            return True
        if not obj["meta"].get("personal"):
            return any(action in decode(g["actions"]) for g in grants(c, p, obj))
    if obj["kind"] == "chat" and obj["meta"].get("team"):
        # A former editor must not keep room privileges through ownership.
        if inherited or not obj["project"] or p.scope is not None or "chat" not in p.rights:
            return False
        row = c.one("SELECT * FROM resources WHERE id=? AND kind='project'", obj["project"])
        if not row or action == "share":
            return False
        project = unpack(row)
        return allowed(c, p, project, "view", True) and allowed(c, p, project, action, True)
    if obj["project"]:
        if inherited:
            return False
        row = c.one("SELECT * FROM resources WHERE id=? AND kind='project'", obj["project"])
        if not row:
            return False
        project = unpack(row)
        if not allowed(c, p, project, "view", True):
            return False
        if allowed(c, p, project, action, True) and action not in ("delete", "manage", "share"):
            return True
    if obj["owner"] == p.id:
        return True
    if obj.get("expires"):
        return False
    return any(action in decode(g["actions"]) for g in grants(c, p, obj))


def require(c, p, oid, kind=None, action="view"):
    obj = resource(c, oid, kind)
    check(allowed(c, p, obj, action), "Eintrag nicht verfügbar", 404)
    return obj


def info(c, p, obj):
    return {**obj, "actions": [a for a in ACTIONS if allowed(c, p, obj, a)]}


def listing(c, p, kind, action="view", temp=False):
    query = "SELECT * FROM resources WHERE kind=? AND deleted IS NULL "
    args = [kind]
    if kind not in ("model", "connection", "tool"):
        # A non-owner needs an explicit grant or inherited project rights.
        query += " AND (owner=? OR project IS NOT NULL OR EXISTS (SELECT 1 FROM grants g WHERE g.object=resources.id)) "
        args.append(p.id)
    if not temp:
        query += "AND expires IS NULL "
    for row in c.execute(query + "ORDER BY updated DESC", args):
        obj = unpack(row)
        if allowed(c, p, obj, action):
            yield obj


def make(c, p, kind, name, meta=None, project=None, local=False, temp=False, oid=None):
    if project:
        check(not temp and kind in ("chat", "file", "collection"), "Projektzuordnung nicht möglich", 422)
        pr = require(c, p, project, "project", "edit")
        local = local or pr["local"]
    key = oid or ident()
    t = now()
    c.run(
        "INSERT INTO resources(id,owner,kind,name,project,local,meta,created,updated,expires) VALUES(?,?,?,?,?,?,?,?,?,?)",
        key,
        p.id,
        kind,
        valid(name, 240),
        project,
        int(local),
        encode(meta or {}),
        t,
        t,
        t + 3600000 if temp else None,
    )
    return resource(c, key)


def policy_local(c, obj):
    return bool(obj["local"] or (obj["project"] and resource(c, obj["project"], "project")["local"]))


def grant(c, obj, audience, target, actions, expires=None):
    check(
        audience in ("user", "group") and isinstance(actions, list) and set(actions) <= set(ACTIONS),
        "Freigabe prüfen",
        422,
    )
    table = "accounts" if audience == "user" else "groups"
    check(c.one(f"SELECT id FROM {table} WHERE id=?", target), "Empfänger unbekannt", 422)
    check(
        expires is None or (type(expires) == int and now() < expires < now() + 3660 * 86400000),
        "Ablaufdatum prüfen",
        422,
    )
    if actions:
        c.run(
            "INSERT OR REPLACE INTO grants VALUES(?,?,?,?,?)",
            obj["id"],
            audience,
            target,
            encode(sorted({"view", *actions})),
            expires,
        )
    else:
        c.run("DELETE FROM grants WHERE object=? AND audience=? AND target=?", obj["id"], audience, target)


def dependencies(c, p, refs, force_local=False):
    """Check links every time. Do not trust a cached list of groups."""
    local = force_local
    for ref in refs:
        if ref.get("connectorResult"):
            from .tools import verify_connector

            verify_connector(c, p, ref)
        if ref.get("feature"):
            p.need(ref["feature"])
        if ref.get("memory") or ref.get("memorySource"):
            from .memory import enabled, entry

            row = entry(c, p.id, ref.get("memory") or ref["memorySource"])
            check(
                row
                and (ref.get("memorySource") or (enabled(p) and not row["paused"]))
                and (not ref.get("updated") or row["updated"] == ref["updated"]),
                "Erinnerung nicht mehr verfügbar",
            )
            local = local or bool(row["local"])
        if ref.get("history"):
            from .memory import history_available

            check(history_available(c, p, ref), "Verlaufsquelle nicht mehr verfügbar")
        if ref.get("id") and not ref.get("provider"):
            obj = require(c, p, ref["id"], ref.get("kind"), ref.get("action", "view"))
            if "editBase" in ref:
                check(obj["rev"] == ref["editBase"], "Die Basisversion hat sich geändert", 409)
            if "policyRev" in ref:
                check(obj["rev"] == ref["policyRev"], "Projekteinstellungen geändert", 409)
            if "inProject" in ref:
                check(obj["project"] == ref["inProject"], "Quelle gehört nicht mehr zum Projekt", 409)
            if obj["kind"] == "assistant" and "sharedIn" in ref:
                from .project_knowledge import common_assistant

                common_assistant(c, p, ref["sharedIn"], obj)
            if ref.get("rev") and obj["kind"] in ("connection", "model", "tool", "assistant", "collection"):
                check(obj["rev"] == ref["rev"], "Konfiguration geändert", 409)
            if obj["kind"] == "assistant" and "assistantAccess" in ref:
                from .assistants import verify_access

                verify_access(c, p, obj, ref)
            if obj["kind"] in ("project", "file", "chat", "collection", "assistant"):
                local = local or policy_local(c, obj)
    check(
        not (local and any(r.get("external") for r in refs)), "Nur lokal · dieses Ziel ist ausgeschlossen"
    )
    return local


def limited_string(value, length=8000):
    return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", str(value))[:length]
