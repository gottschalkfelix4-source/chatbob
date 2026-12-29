"""Optional, explicitly linked OIDC identities. No e-mail-based account provisioning."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import time
from typing import Literal
from urllib.parse import quote_plus, urlencode, urlsplit

import jwt
from cryptography.fernet import InvalidToken
from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, ConfigDict, Field

from . import network
from .auth import (
    User,
    cookie_path,
    invalidate_challenges,
    issue,
    normalize_email,
    second_factor,
    throttle,
    verify,
)
from .db import check, db, decode, digest, encode, ident, now, seal, unseal
from .policy import current, make, session_id

router = APIRouter()
COOKIE = "chatbob_oidc"
FAIL = "Zentrale Anmeldung nicht möglich. Lokale Anmeldung und Verknüpfung prüfen."
STALE = "SSO-Konfiguration geändert. Bitte neu starten."
ALGS = {"RS256": "RSA", "ES256": "EC"}
FLOW_MS = 300_000
FINISH_MS = 90_000


class Issuer(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    issuer: str = Field(min_length=8, max_length=512)
    internal: bool = False


class Configuration(Issuer):
    clientId: str = Field(min_length=1, max_length=240)
    clientSecret: str = Field(default="", max_length=4096, repr=False)
    revision: str = Field(default="", max_length=64)
    ips: list[str] = Field(default_factory=list, max_length=32)
    approved: bool = False


class Credentials(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    password: str = Field(default="", max_length=512, repr=False)
    otp: str = Field(default="", max_length=100, repr=False)


class Start(Credentials):
    purpose: Literal["login", "link"] = "login"


class Finish(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    confirm: bool
    otp: str = Field(default="", max_length=100, repr=False)


class Disable(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    revision: str = Field(min_length=32, max_length=32)
    confirm: bool


def callback_url() -> str:
    """Never infer the authentication callback from a request or forwarded header."""
    origin = os.getenv("CHATBOB_ORIGIN", "").rstrip("/")
    if (
        not re.fullmatch(r"https://[A-Za-z0-9.-]+(?::[0-9]{1,5})?", origin)
        or os.getenv("CHATBOB_HTTPS") != "1"
    ):
        return ""
    return origin + cookie_path() + "oidc/callback"


def canonical(address):
    check(isinstance(address, str) and address.startswith("https://"), "OIDC erfordert HTTPS", 422)
    base = network.normalize(address)
    check(address in (base, base + "/"), "Kanonische HTTPS-Adresse ohne Abfrage erforderlich", 422)
    return address


def endpoint(issuer, address):
    url = canonical(address)
    check(
        urlsplit(url).netloc == urlsplit(issuer).netloc,
        "Alle OIDC-Endpunkte müssen am Issuer-Host liegen",
        422,
    )
    return url


def admin_guard(c, sid, revision=None, internal=False):
    person = current(c, sid)
    person.require_admin()
    person.recent()
    cfg = c.setting("oidc", {})
    if revision is not None:
        check(cfg.get("revision", "") == revision, STALE, 409)
    if internal:
        check(c.setting("allowInternal", False), "Interne Ziele sind gesperrt")
    return person


def network_cfg(issuer, internal, ips):
    return {
        "url": issuer,
        "internal": internal,
        "ips": ips,
        "timeout": 15,
        "connect": 6,
        "idle": 8,
        "queue": 15,
    }


async def fetch(cfg, url, guard, *, form=None, auth=None):
    """The shared network boundary pins DNS, forbids redirects and serializes per host."""
    options = {"data": form} if form else {}
    if auth is not None:
        options["basic_auth"] = auth
    async with network.request(
        cfg, None, url, method="POST" if form else "GET", guard=guard, **options
    ) as reply:
        raw = await network.bounded(reply, 256 * 1024)
    guard()
    try:
        data = json.loads(raw)
    except (ValueError, TypeError, RecursionError):
        raise HTTPException(502, "Ungültige OIDC-Antwort") from None
    check(isinstance(data, dict), "Ungültige OIDC-Antwort", 502)
    return data


@router.get("/api/admin/oidc")
def status(p: User):
    with db() as c:
        current(c, p.session).require_admin()
        config = c.setting("oidc", {})
        return {
            "callback": callback_url(),
            "allowedInternal": bool(c.setting("allowInternal", False)),
            "enabled": bool(config),
            "linked": c.one("SELECT count(*) AS n FROM accounts WHERE identity LIKE 'oidc:%'")["n"],
            **{
                name: config[name]
                for name in ("issuer", "clientId", "internal", "revision", "confidential")
                if name in config
            },
        }


@router.post("/api/admin/oidc/preview")
async def preview(body: Issuer, p: User):
    with db() as c:
        admin_guard(c, p.session, internal=body.internal)
    issuer = canonical(body.issuer)
    ips = await network.resolve(issuer, body.internal)
    with db() as c:
        admin_guard(c, p.session, internal=body.internal)
    return {"ips": ips, "issuer": issuer, "internal": body.internal}


def strings(data, key, defaults=()):
    values = data.get(key, list(defaults))
    check(
        isinstance(values, list) and all(isinstance(s, str) for s in values),
        "Unvollständige OIDC-Metadaten",
        422,
    )
    return values


def discover(issuer, doc, confidential):
    check(doc.get("issuer") == issuer, "Issuer stimmt nicht überein", 422)
    check(
        "code" in strings(doc, "response_types_supported")
        and "S256" in strings(doc, "code_challenge_methods_supported", ["S256"]),
        "Authorization Code mit PKCE S256 erforderlich",
        422,
    )
    supported = strings(doc, "token_endpoint_auth_methods_supported", ["client_secret_basic", "none"])
    method = "client_secret_basic" if confidential else "none"
    check(method in supported, "Authentifizierungsmethode des Clients prüfen", 422)
    algs = sorted(set(strings(doc, "id_token_signing_alg_values_supported")) & ALGS.keys())
    check(algs, "Signatur mit RS256 oder ES256 erforderlich", 422)
    return {
        "authorize": endpoint(issuer, doc.get("authorization_endpoint")),
        "token": endpoint(issuer, doc.get("token_endpoint")),
        "jwks": endpoint(issuer, doc.get("jwks_uri")),
        "algs": algs,
        "requireIssuer": doc.get("authorization_response_iss_parameter_supported") is True,
    }


def drop_flows(c):
    c.run("DELETE FROM tickets WHERE kind IN ('oidc.start','oidc.finish')")
    c.run("DELETE FROM sessions WHERE kind='browser' AND json_extract(scope,'$.oidc') IS NOT NULL")


@router.put("/api/admin/oidc")
async def configure(body: Configuration, p: User):
    def guard():
        with db() as c:
            admin_guard(c, p.session, body.revision, body.internal)

    guard()
    callback = callback_url()
    check(callback, "CHATBOB_ORIGIN und CHATBOB_HTTPS für SSO einrichten", 422)
    issuer = canonical(body.issuer)
    check(
        re.fullmatch(r"[\x21-\x7e]+", body.clientId) and re.fullmatch(r"[\x20-\x7e]*", body.clientSecret),
        "Client-ID oder Geheimnis prüfen",
        422,
    )
    check(body.approved, "Ziel ausdrücklich freigeben", 422)
    with db() as c:
        old = c.setting("oidc", {})
        check(
            not old
            or (
                old["issuer"] == issuer
                and old["clientId"] == body.clientId
                and old["internal"] == body.internal
            ),
            "Vor einem Anbieterwechsel SSO deaktivieren und Verknüpfungen entfernen",
            409,
        )
    ips = await network.resolve(issuer, body.internal)
    if body.internal:
        check(len(ips) > 0 and set(ips) == set(body.ips), "Interne Adresse erneut bestätigen", 409)
    cfg = network_cfg(issuer, body.internal, ips)
    metadata = await fetch(cfg, issuer.rstrip("/") + "/.well-known/openid-configuration", guard)
    confidential = bool(body.clientSecret)
    info = discover(issuer, metadata, confidential)
    # Verify availability and signing key type before activation. Never send client credentials here.
    jwks = await fetch(cfg, info["jwks"], guard)
    check(
        any(
            isinstance(k, dict)
            and k.get("kty") in [ALGS[a] for a in info["algs"]]
            and k.get("use", "sig") == "sig"
            for k in key_list(jwks)
        ),
        "Kein geeigneter öffentlicher Signaturschlüssel",
        422,
    )
    with db(True) as c:
        admin = admin_guard(c, p.session, body.revision, body.internal)
        drop_flows(c)
        rid = old.get("ref") or make(c, admin, "oidc", "OpenID Connect", local=True)["id"]
        c.run("DELETE FROM vault WHERE id=?", rid)
        if confidential:
            c.run("INSERT INTO vault VALUES(?,?)", rid, seal(body.clientSecret))
        c.set(
            "oidc",
            {
                **info,
                "ref": rid,
                "revision": ident(),
                "issuer": issuer,
                "clientId": body.clientId,
                "confidential": confidential,
                "internal": body.internal,
                "ips": ips if body.internal else [],
                "callback": callback,
            },
        )
        c.audit(p.id, "oidc.configure")
    return {"ok": True}


@router.post("/api/admin/oidc/disable")
def disable(body: Disable, p: User):
    p.require_admin()
    with db(True) as c:
        admin_guard(c, p.session, body.revision)
        cfg = c.setting("oidc")
        check(cfg and body.confirm, "Entfernung aller SSO-Verknüpfungen bestätigen", 422)
        drop_flows(c)
        c.run("UPDATE accounts SET identity=NULL WHERE identity LIKE 'oidc:%'")
        c.run("DELETE FROM settings WHERE key='oidc'")
        c.run("DELETE FROM resources WHERE id=? AND kind='oidc'", cfg["ref"])
        c.audit(p.id, "oidc.disable")
    return {"ok": True}


def local_binding(account):
    # This digest stays inside the sealed flow. In-flight callbacks must see
    # the very same local credentials used for the proof, even if a password
    # rotation kept the current browser session alive.
    return digest(encode([account[key] for key in ("id", "email", "role", "password", "totp", "identity")]))


def live_config(c, flow=None):
    cfg = c.setting("oidc")
    check(cfg and cfg.get("callback") and cfg["callback"] == callback_url(), FAIL)
    check(not cfg["internal"] or c.setting("allowInternal", False), FAIL)
    if flow:
        check(flow["revision"] == cfg["revision"] and flow["expiry"] > now(), FAIL)
        if flow["sid"]:
            linked = current(c, flow["sid"])
            check(
                linked.scope is None
                and not linked.account["identity"]
                and linked.id == flow["owner"]
                and linked.account["email"] == flow["localMail"]
                and match_secret(flow.get("proof"), local_binding(linked.account)),
                FAIL,
            )
    return cfg


def match_secret(a, b):
    return isinstance(a, str) and isinstance(b, str) and hmac.compare_digest(a.encode(), b.encode())


def challenge(raw):
    return base64.urlsafe_b64encode(hashlib.sha256(raw.encode("ascii")).digest()).rstrip(b"=").decode()


def set_flow_cookie(response, raw, expiry, lax):
    response.set_cookie(
        COOKIE,
        raw,
        httponly=True,
        secure=True,
        samesite="lax" if lax else "strict",
        path=cookie_path(),
        max_age=expiry // 1000,
    )


def get_cookie(req):
    raw = req.cookies.get(COOKIE, "")
    check(re.fullmatch("[a-zA-Z0-9_-]{43}", raw), FAIL)
    return raw


def ticket_key(kind, raw):
    return digest(kind + ":" + raw)


def save_ticket(c, kind, token, flow):
    c.run(
        "INSERT INTO tickets VALUES(?,?,?,?,?)",
        ticket_key(kind, token),
        kind,
        "oidc:" + flow["owner"] if flow["owner"] else "",
        flow["expiry"],
        seal(encode(flow)),
    )


def ticket(c, kind, token):
    key = ticket_key(kind, token)
    entry = c.one("SELECT data FROM tickets WHERE token=? AND kind=? AND expires>?", key, kind, now())
    check(entry, FAIL)
    try:
        return key, decode(unseal(entry["data"]))
    except (InvalidToken, ValueError):
        raise HTTPException(403, FAIL) from None


def local_proof(c, req, p, body):
    check(p.scope is None, FAIL)
    throttle(req, p.account["email"])
    try:
        verify(c, p.account, body.password, body.otp)
    except HTTPException as e:
        raise HTTPException(403 if e.status_code == 401 else e.status_code, e.detail) from None


@router.get("/api/oidc/identity")
def identity(p: User):
    with db() as c:
        p = current(c, p.session)
        check(p.scope is None, "Browseranmeldung erforderlich")
        cfg = c.setting("oidc", {})
        return {
            "enabled": bool(cfg),
            "linked": bool(p.account["identity"]),
            "issuer": cfg.get("issuer"),
            "email": p.account["email"],
        }


@router.post("/api/oidc/unlink")
def unlink(body: Credentials, req: Request, p: User):
    with db(True) as c:
        who = current(c, p.session)
        local_proof(c, req, who, body)
        check((who.account["identity"] or "").startswith("oidc:"), FAIL)
        invalidate_challenges(c, who.account)
        c.run("UPDATE accounts SET identity=NULL WHERE id=?", p.id)
        c.run("DELETE FROM sessions WHERE owner=? AND id!=?", p.id, p.session)
        c.run("UPDATE sessions SET scope='{}',confirmed=? WHERE id=?", now(), p.session)
        c.audit(p.id, "oidc.unlink")
    return {"ok": True}


@router.post("/api/oidc/start")
def start(body: Start, req: Request, res: Response):
    state, nonce, binding = (secrets.token_urlsafe(32) for _ in range(3))
    verifier = secrets.token_urlsafe(64)
    with db(True) as c:
        cfg = live_config(c)
        stamp = now()
        who = None
        if body.purpose == "link":
            who = current(c, session_id(req))
            local_proof(c, req, who, body)
            check(not who.account["identity"], "Bereits verknüpft", 409)
        else:
            throttle(req, "oidc.start:" + req.headers.get("user-agent", "")[:160])
            check(
                not c.one("SELECT 1 FROM sessions WHERE id=? AND expires>?", session_id(req), stamp),
                "Vor einer neuen Anmeldung zuerst abmelden",
                409,
            )
        flow = {
            "revision": cfg["revision"],
            "expiry": stamp + FLOW_MS,
            "issued": stamp,
            "nonce": nonce,
            "bind": digest(binding),
            "verifier": verifier,
            "sid": who.session if who else "",
            "owner": who.id if who else "",
            "localMail": who.account["email"] if who else "",
            "proof": local_binding(who.account) if who else "",
        }
        save_ticket(c, "oidc.start", state, flow)
    set_flow_cookie(res, binding, FLOW_MS, True)
    args = {
        "response_type": "code",
        "client_id": cfg["clientId"],
        "redirect_uri": cfg["callback"],
        "scope": "openid email",
        "state": state,
        "nonce": nonce,
        "code_challenge": challenge(verifier),
        "code_challenge_method": "S256",
        "prompt": "login" if who else "select_account",
    }
    return {"url": cfg["authorize"] + "?" + urlencode(args)}


def key_list(jwks):
    values = jwks.get("keys")
    check(isinstance(values, list) and 0 < len(values) <= 128, "OIDC-Schlüssel prüfen", 422)
    return values


def validate_id_token(data, jwks, cfg, flow, code):
    """Only allow advertised asymmetric signatures and keys from the configured issuer."""
    token = data.get("id_token")
    check(isinstance(token, str) and len(token) < 64 * 1024, FAIL)
    header = jwt.get_unverified_header(token)
    alg = header.get("alg")
    kid = header.get("kid")
    check(
        isinstance(alg, str)
        and alg in ALGS
        and alg in cfg["algs"]
        and isinstance(kid, str)
        and 0 < len(kid) <= 256
        and not {"jku", "jwk", "x5u", "crit"} & header.keys(),
        FAIL,
    )
    candidates = [k for k in key_list(jwks) if isinstance(k, dict) and k.get("kid") == kid]
    check(len(candidates) == 1, FAIL)
    key = candidates[0]
    check(
        key.get("use", "sig") == "sig"
        and key.get("alg", alg) == alg
        and key.get("kty") == ALGS[alg]
        and "verify" in strings(key, "key_ops", ["verify"])
        and "d" not in key
        and (alg != "ES256" or key.get("crv") == "P-256"),
        FAIL,
    )
    public_key = jwt.PyJWK.from_dict(key, algorithm=alg).key
    check(alg != "RS256" or public_key.key_size >= 2048, FAIL)
    payload = jwt.decode(
        token,
        public_key,
        algorithms=[alg],
        audience=cfg["clientId"],
        issuer=cfg["issuer"],
        leeway=30,
        options={"require": ["exp", "iat", "aud", "iss", "sub", "nonce", "email", "email_verified"]},
    )
    aud = payload["aud"]
    check(
        isinstance(aud, str) or isinstance(aud, list) and aud and all(isinstance(a, str) for a in aud), FAIL
    )
    if "azp" in payload or isinstance(aud, list) and len(aud) > 1:
        check(payload.get("azp") == cfg["clientId"], FAIL)
    check(match_secret(payload["nonce"], flow["nonce"]) and payload["email_verified"] is True, FAIL)
    check(
        type(payload["iat"]) is int
        and type(payload["exp"]) is int
        and flow["issued"] // 1000 - 30 <= payload["iat"] <= int(time.time()) + 30
        and payload["exp"] > payload["iat"],
        FAIL,
    )
    check(isinstance(payload["sub"], str) and re.fullmatch(r"[\x21-\x7e]{1,255}", payload["sub"]), FAIL)
    check(isinstance(payload["email"], str) and len(payload["email"]) <= 250, FAIL)
    for field, value in (("at_hash", data.get("access_token")), ("c_hash", code)):
        if field in payload:
            check(isinstance(value, str) and value, FAIL)
            expected = (
                base64.urlsafe_b64encode(hashlib.sha256(value.encode("ascii")).digest()[:16])
                .rstrip(b"=")
                .decode()
            )
            check(match_secret(payload[field], expected), FAIL)
    return "oidc:" + digest(encode([cfg["issuer"], payload["sub"]])), normalize_email(payload["email"])


async def exchange(flow, code):
    def guard():
        with db() as c:
            live_config(c, flow)

    with db() as c:
        cfg = live_config(c, flow)
        auth = None
        if cfg["confidential"]:
            record = c.one("SELECT secret FROM vault WHERE id=?", cfg["ref"])
            check(record, FAIL)
            auth = (quote_plus(cfg["clientId"]), quote_plus(unseal(record["secret"])))
    channels = network_cfg(cfg["issuer"], cfg["internal"], cfg["ips"])
    params = {
        "grant_type": "authorization_code",
        "code": code,
        "redirect_uri": cfg["callback"],
        "code_verifier": flow["verifier"],
    }
    if not auth:
        params["client_id"] = cfg["clientId"]
    tokens = await fetch(channels, cfg["token"], guard, form=params, auth=auth)
    check("error" not in tokens, FAIL)
    jwks = await fetch(channels, cfg["jwks"], guard)
    return validate_id_token(tokens, jwks, cfg, flow, code)


def target(c, flow):
    live_config(c, flow)
    if flow["sid"]:
        check(
            flow["email"] == flow["localMail"]
            and not c.one("SELECT 1 FROM accounts WHERE identity=?", flow["identity"]),
            FAIL,
        )
        account = c.one("SELECT * FROM accounts WHERE id=?", flow["owner"])
    else:
        account = c.one("SELECT * FROM accounts WHERE identity=?", flow["identity"])
    check(account and account["state"] == "active" and account["email"] == flow["email"], FAIL)
    return account


def parameter(req, key, required=True):
    values = req.query_params.getlist(key)
    if not values and not required:
        return None
    check(len(values) == 1 and 0 < len(values[0]) <= 4096, FAIL)
    return values[0]


@router.get("/oidc/callback")
async def callback(req: Request):
    # A Lax, one-use binding crosses the provider redirect. Strict app cookies stay Strict.
    # No account or session changes happen on this GET.
    try:
        state = parameter(req, "state")
        check(re.fullmatch("[a-zA-Z0-9_-]{43}", state), FAIL)
        binding = get_cookie(req)
        with db(True) as c:
            key, flow = ticket(c, "oidc.start", state)
            check(match_secret(flow["bind"], digest(binding)), FAIL)
            cfg = live_config(c, flow)
            c.run("DELETE FROM tickets WHERE token=?", key)
        code = parameter(req, "code")
        check("error" not in req.query_params and re.fullmatch(r"[\x20-\x7e]+", code), FAIL)
        issuer = parameter(req, "iss", cfg["requireIssuer"])
        check(issuer is None or issuer == cfg["issuer"], FAIL)
        stable, mail = await exchange(flow, code)
        challenge_token = secrets.token_urlsafe(32)
        finish_flow = {k: flow[k] for k in ("revision", "owner", "sid", "localMail", "proof")}
        finish_flow.update(identity=stable, email=mail, expiry=min(flow["expiry"], now() + FINISH_MS))
        with db(True) as c:
            account = target(c, finish_flow)
            finish_flow.update(owner=account["id"], proof=local_binding(account))
            save_ticket(c, "oidc.finish", challenge_token, finish_flow)
        response = RedirectResponse(cookie_path() + "#oidc", 303)
        set_flow_cookie(response, challenge_token, FINISH_MS, False)
        return response
    except (
        HTTPException,
        jwt.PyJWTError,
        ValueError,
        TypeError,
        KeyError,
        AttributeError,
        InvalidToken,
        OverflowError,
        RecursionError,
    ):
        # Never put provider text, authorization parameters or token data into logs or redirects.
        with db(True) as c:
            c.audit(None, "oidc.callback", None, "denied")
        return RedirectResponse(cookie_path() + "#oidc-error", 303)


def pending(c, req):
    key, flow = ticket(c, "oidc.finish", get_cookie(req))
    acct = target(c, flow)
    check(flow["owner"] == acct["id"] and match_secret(flow.get("proof"), local_binding(acct)), FAIL)
    if flow["sid"]:
        check(match_secret(session_id(req), flow["sid"]), FAIL)
    else:
        check(not c.one("SELECT 1 FROM sessions WHERE id=? AND expires>?", session_id(req), now()), FAIL)
    return key, flow, acct


@router.get("/api/oidc/pending")
def review(req: Request):
    with db() as c:
        _, flow, account = pending(c, req)
        return {
            "link": bool(flow["sid"]),
            "email": account["email"],
            "mfa": bool(account["totp"] and not flow["sid"]),
        }


@router.post("/api/oidc/finish")
def finish(body: Finish, req: Request, res: Response):
    with db(True) as c:
        key, flow, account = pending(c, req)
        uid = account["id"]
        if body.confirm:
            if flow["sid"]:
                check(
                    c.run(
                        "UPDATE accounts SET identity=? WHERE id=? AND identity IS NULL",
                        flow["identity"],
                        uid,
                    )
                    == 1,
                    FAIL,
                )
                invalidate_challenges(c, account)
                c.run("DELETE FROM sessions WHERE owner=? AND id!=?", uid, flow["sid"])
                c.audit(uid, "oidc.link")
            else:
                throttle(req, account["email"])
                try:
                    second_factor(c, account, body.otp)
                except HTTPException as e:
                    raise HTTPException(403 if e.status_code == 401 else e.status_code, e.detail) from None
                issue(c, uid, req, res, session_scope={"oidc": flow["revision"]})
                c.audit(uid, "oidc.login")
        c.run("DELETE FROM tickets WHERE token=?", key)
    res.delete_cookie(COOKIE, path=cookie_path(), secure=True, httponly=True, samesite="strict")
    return {"ok": True}
