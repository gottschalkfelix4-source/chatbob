import hmac
import os
import re
import secrets
import threading
import time
from collections import defaultdict, deque
from typing import Annotated, Literal

import pyotp
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field

from .db import check, db, decode, digest, encode, folder, ident, now, seal, setup_code, unseal, valid
from .policy import Principal, actor, current, principal, session_id

router = APIRouter(prefix="/api")
User = Annotated[Principal, Depends(actor)]
hasher = PasswordHasher()
dummy = hasher.hash(secrets.token_urlsafe(24))
attempts = defaultdict(deque)
login_lock = threading.Lock()
EMAIL = r"^[^@\s]{1,120}@[^@\s]{1,128}$"


class Login(BaseModel):
    email: str = Field(max_length=250)
    password: str = Field(max_length=512)
    name: str = Field(default="", max_length=100)
    code: str = Field(default="", max_length=256)
    otp: str = Field(default="", max_length=100)
    registration: Literal["closed", "pending", "invite"] = "invite"


def normalize_email(s):
    email = s.strip().lower()
    check(
        re.fullmatch(EMAIL, email) and not email.endswith("@removed.invalid"), "E-Mail-Adresse prüfen", 422
    )
    return email


def new_password(s):
    check(12 <= len(s) <= 512 and len(s.strip()) >= 12, "Mindestens 12 Zeichen für das Passwort", 422)
    return hasher.hash(s)


def throttle(req, email):
    with login_lock:
        stamp = time.monotonic()
        for k, limit in (
            (("ip", req.client.host if req.client else "local"), 60),
            (("user", digest(email)), 12),
        ):
            bucket = attempts[k]
            while bucket and stamp - bucket[0] > 300:
                bucket.popleft()
            check(len(bucket) < limit, "Zu viele Versuche · später erneut anmelden", 429)
            bucket.append(stamp)
        if len(attempts) > 5000:
            attempts.pop(next(iter(attempts)))


def verify(c, account, password, otp):
    try:
        ok = hasher.verify(account["password"] if account and account["password"] else dummy, password)
    except (VerificationError, InvalidHashError):
        ok = False
    check(ok and account, "Anmeldedaten oder Code ungültig", 401)
    second_factor(c, account, otp)


def second_factor(c, account, otp):
    if not account["totp"]:
        return
    check(otp, "Zweiten Faktor eingeben", 428)
    now_slot = int(time.time() // 30)
    totp = pyotp.TOTP(unseal(account["totp"]))
    if totp.verify(otp) and (account["last_otp"] or 0) < now_slot:
        c.run("UPDATE accounts SET last_otp=? WHERE id=?", now_slot, account["id"])
    else:
        codes = decode(account["recovery"])
        check(digest(otp) in codes, "Anmeldedaten oder Code ungültig", 401)
        codes.remove(digest(otp))
        c.run("UPDATE accounts SET recovery=? WHERE id=?", encode(codes), account["id"])


def cookie_path():
    return os.getenv("CHATBOB_PREFIX", "").rstrip("/") + "/"


def issue(c, uid, req, res, *, session_scope=None):
    raw = secrets.token_urlsafe(40)
    sid = digest(raw)
    c.run("DELETE FROM sessions WHERE id=?", session_id(req))
    c.run(
        "INSERT INTO sessions(id,owner,expires,device,created,confirmed,scope) VALUES(?,?,?,?,?,?,?)",
        sid,
        uid,
        now() + 7 * 86400000,
        req.headers.get("user-agent", "")[:160],
        now(),
        now(),
        encode(session_scope or {}),
    )
    c.run("UPDATE accounts SET seen=? WHERE id=?", now(), uid)
    c.audit(uid, "login")
    res.set_cookie(
        "chatbob",
        raw,
        httponly=True,
        secure=req.url.scheme == "https" or os.getenv("CHATBOB_HTTPS") == "1",
        samesite="strict",
        path=cookie_path(),
        max_age=7 * 86400,
    )
    return current(c, sid, True).summary()


def add_account(c, email, name, password, role="user", state="active", groups=None):
    uid = ident()
    check(
        not c.one("SELECT 1 FROM accounts WHERE email=?", email), "Konto konnte nicht angelegt werden", 409
    )
    c.run(
        "INSERT INTO accounts(id,email,name,password,role,state,created) VALUES(?,?,?,?,?,?,?)",
        uid,
        email,
        valid(name or email.split("@")[0], 100),
        password,
        role,
        state,
        now(),
    )
    for gid in set(groups or []):
        check(c.one("SELECT 1 FROM groups WHERE id=?", gid), "Unbekannte Gruppe", 422)
        c.run("INSERT INTO members VALUES(?,?)", uid, gid)
    return uid


@router.get("/boot")
def boot(req: Request):
    with db() as c:
        configured = bool(c.one("SELECT 1 FROM accounts"))
        person = None
        sid = session_id(req)
        if c.one("SELECT id FROM sessions WHERE id=? AND kind='browser' AND expires>?", sid, now()):
            person = current(c, sid, True).summary()
        return {
            "setup": not configured,
            "user": person,
            "registration": c.setting("registration", "closed"),
            "office": os.path.exists(os.getenv("CHATBOB_BRIDGE", "/bridge/office.sock")),
            "oidc": bool(c.setting("oidc")),
            "name": c.setting("name", "Chatbob"),
            "workspace": c.setting("name", "Chatbob"),
            "version": "0.6.0",
        }


@router.post("/setup")
def setup(body: Login, req: Request, res: Response):
    throttle(req, "setup")
    with db(True) as c:
        check(not c.one("SELECT 1 FROM accounts"), "Einrichtung bereits abgeschlossen", 409)
        check(hmac.compare_digest(body.code.encode(), setup_code().encode()), "Einrichtungscode ungültig")
        uid = add_account(c, normalize_email(body.email), body.name, new_password(body.password), "admin")
        from .bootstrap import apply_preset

        apply_preset(c, uid)
        c.set("registration", body.registration)
        c.audit(uid, "setup")
        user = issue(c, uid, req, res)
    (folder() / "setup.txt").unlink(missing_ok=True)
    return user


@router.post("/login")
def login(body: Login, req: Request, res: Response):
    email = normalize_email(body.email)
    throttle(req, email)
    with db(True) as c:
        account = c.one("SELECT * FROM accounts WHERE email=?", email)
        verify(c, account, body.password, body.otp)
        check(account["state"] in ("pending", "active"), "Konto nicht aktiv")
        return issue(c, account["id"], req, res)


@router.post("/register")
def register(body: Login, req: Request):
    email = normalize_email(body.email)
    throttle(req, email)
    hashed = new_password(body.password)
    with db(True) as c:
        invite = c.one(
            "SELECT * FROM tickets WHERE kind='invite' AND email=? AND token=? AND expires>?",
            email,
            digest(body.code),
            now(),
        )
        mode = c.setting("registration", "closed")
        check(
            mode != "closed" and (invite or (mode == "pending" and not body.code)),
            "Registrierung geschlossen oder Einladung ungültig",
        )
        if not c.one("SELECT 1 FROM accounts WHERE email=?", email):
            uid = add_account(
                c,
                email,
                body.name,
                hashed,
                state="active" if invite else "pending",
                groups=decode(invite["data"]).get("groups") if invite else [],
            )
            c.audit(uid, "register")
        if invite:
            c.run("DELETE FROM tickets WHERE token=?", digest(body.code))
    return {"ok": True}


@router.post("/reset")
def reset(body: Login, req: Request):
    email = normalize_email(body.email)
    throttle(req, email)
    with db(True) as c:
        ticket = c.one(
            "SELECT * FROM tickets WHERE kind='reset' AND email=? AND token=? AND expires>?",
            email,
            digest(body.code),
            now(),
        )
        check(ticket, "Wiederherstellungscode ungültig")
        acc = c.one("SELECT * FROM accounts WHERE email=? AND identity IS NULL", email)
        check(acc, "Wiederherstellung nicht möglich")
        if acc["totp"]:
            check(
                digest(body.otp) in decode(acc["recovery"]),
                "Wiederherstellungscode des zweiten Faktors erforderlich",
                428,
            )
            c.run("UPDATE accounts SET totp=NULL,recovery='[]' WHERE id=?", acc["id"])
        c.run("DELETE FROM tickets WHERE email=? AND kind='reset'", email)
        c.run("DELETE FROM sessions WHERE owner=?", acc["id"])
        c.run("UPDATE accounts SET password=? WHERE id=?", new_password(body.password), acc["id"])
        c.audit(acc["id"], "reset")
    return {"ok": True}


def notification_scope(sid: str) -> str:
    """Opaque grouping label for already displayed notifications, never an access token."""
    return digest("chatbob/push-display/1:" + sid)


@router.post("/logout")
def logout(req: Request, res: Response):
    sid = session_id(req)
    with db(True) as c:
        c.run("DELETE FROM sessions WHERE id=?", sid)
    res.delete_cookie("chatbob", path=cookie_path())
    return {"ok": True, "display": notification_scope(sid) if sid else None}


@router.post("/confirm")
def confirm(body: dict, p: User, req: Request):
    throttle(req, p.account["email"])
    with db(True) as c:
        acc = c.one("SELECT * FROM accounts WHERE id=?", p.id)
        verify(c, acc, body.get("password", ""), body.get("otp", ""))
        c.run("UPDATE sessions SET confirmed=? WHERE id=?", now(), p.session)
    return {"ok": True}


@router.post("/security/{action}")
def security(action: Literal["password", "prepare", "enable", "disable", "api"], body: dict, p: User):
    p.recent()
    with db(True) as c:
        if action == "password":
            c.run("UPDATE accounts SET password=? WHERE id=?", new_password(body.get("password", "")), p.id)
            c.run("DELETE FROM sessions WHERE owner=? AND id!=?", p.id, p.session)
        if action == "prepare":
            check(not p.account["totp"], "Zweiter Faktor bereits aktiv", 409)
            secret = pyotp.random_base32()
            c.run(
                "INSERT OR REPLACE INTO tickets VALUES(?,'totp',?,?,?)",
                digest(p.session),
                p.account["email"],
                now() + 300000,
                seal(secret),
            )
            return {
                "secret": secret,
                "uri": pyotp.TOTP(secret).provisioning_uri(p.account["email"], issuer_name="Chatbob"),
            }
        if action == "enable":
            ticket = c.one(
                "SELECT * FROM tickets WHERE token=? AND kind='totp' AND expires>?",
                digest(p.session),
                now(),
            )
            check(
                ticket and pyotp.TOTP(unseal(ticket["data"])).verify(body.get("otp", "")),
                "Code ungültig",
                422,
            )
            codes = [secrets.token_hex(8) for _ in range(10)]
            c.run(
                "UPDATE accounts SET totp=?,recovery=? WHERE id=?",
                ticket["data"],
                encode([digest(k) for k in codes]),
                p.id,
            )
            c.run("DELETE FROM tickets WHERE token=?", digest(p.session))
            c.run("DELETE FROM sessions WHERE owner=? AND id!=?", p.id, p.session)
            c.audit(p.id, "mfa.enable")
            return {"codes": codes}
        if action == "disable":
            c.run("UPDATE accounts SET totp=NULL,recovery='[]' WHERE id=?", p.id)
        if action == "api":
            p.need("api")
            actions = set(body.get("actions", []))
            models = body.get("models", [])
            check(
                "chat" in actions
                and actions <= p.rights
                and actions <= {"chat", "export"}
                and isinstance(models, list)
                and 0 < len(models) <= 200,
                "Umfang prüfen",
                422,
            )
            from .providers import get_model

            for m in models:
                get_model(c, p, m)
            raw = "cb_" + secrets.token_urlsafe(36)
            days = max(1, min(90, int(body.get("days", 7))))
            c.run(
                "INSERT INTO sessions VALUES(?,?,?,?,?,0,'api',?)",
                digest("api:" + raw),
                p.id,
                now() + days * 86400000,
                valid(body.get("name", "API")),
                now(),
                encode({"actions": sorted(actions), "models": models}),
            )
            c.audit(p.id, "api.issue")
            return {"token": raw}
        c.audit(p.id, "security." + action)
    return {"ok": True}


@router.get("/sessions")
def sessions(p: User):
    with db() as c:
        return [
            {**s, "current": s["id"] == p.session}
            for s in c.all(
                "SELECT id,kind,device,created,expires,scope FROM sessions WHERE owner=? AND expires>? ORDER BY created DESC",
                p.id,
                now(),
            )
        ]


@router.delete("/sessions/{sid}")
def revoke(sid: str, p: User):
    with db(True) as c:
        c.run("DELETE FROM sessions WHERE owner=? AND (id=? OR ?='all')", p.id, sid, sid)
        c.audit(p.id, "session.revoke")
    return {"ok": True}


@router.patch("/profile")
def profile(body: dict, p: User):
    choices = {
        "theme": ("system", "light", "dark"),
        "lang": ("de", "en"),
        "locale": ("de-DE", "de-AT", "de-CH", "en-US", "en-GB"),
        "answerLanguage": ("", "Deutsch", "English"),
        "speechLang": ("auto", "de", "en"),
        "startOfWeek": ("monday", "sunday"),
        "units": ("metric", "imperial"),
        "memoryMode": ("off", "explicit", "ask", "auto"),
        "web": ("off", "auto", "always"),
        "mode": ("auto", "fast", "deep", "research", "learn", "write"),
    }
    booleans = {"greet", "ctrlEnter", "autoOpen", "useMemory", "historySearch", "push", "voicePreview"}
    ranges = {"speed": (0.5, 2), "threshold": (0.005, 0.12), "silence": (250, 2200)}
    strings = {"name": 100, "instructions": 4000, "model": 160, "voice": 80, "zone": 100}
    selections = {"recent": 8, "favorites": 1000}
    check(
        body.keys() <= set(choices) | booleans | set(ranges) | set(strings) | set(selections) | {"params"},
        "Unbekannte Einstellung",
        422,
    )
    for k, v in body.items():
        if k in choices:
            check(v in choices[k], "Auswahl prüfen · " + k, 422)
        if k in booleans:
            check(type(v) is bool, "Schalter prüfen · " + k, 422)
        if k in strings:
            check(
                isinstance(v, str) and len(v) <= strings[k] and "\x00" not in v, "Text prüfen · " + k, 422
            )
        if k in ranges:
            check(type(v) in (float, int) and ranges[k][0] <= v <= ranges[k][1], "Wert prüfen · " + k, 422)
        if k in selections:
            check(
                isinstance(v, list)
                and len(v) <= selections[k]
                and all(isinstance(s, str) and len(s) <= 160 for s in v),
                "Modellliste prüfen",
                422,
            )
    if "zone" in body:
        from zoneinfo import available_timezones

        check(body["zone"] in available_timezones(), "Zeitzone prüfen", 422)
    if "params" in body:
        from .providers import validate_params

        check(isinstance(body["params"], dict), "Modellparameter prüfen", 422)
        validate_params(body["params"])
    with db(True) as c:
        p = current(c, p.session)
        prefs = {**p.prefs, **body}
        check(len(encode(prefs)) <= 65536, "Einstellungen zu groß", 422)
        c.run(
            "UPDATE accounts SET prefs=?,name=? WHERE id=?",
            encode(prefs),
            valid(prefs.get("name", p.account["name"]), 100),
            p.id,
        )
        return principal(c, p.id).summary()
