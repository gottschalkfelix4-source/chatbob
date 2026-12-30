import asyncio
import logging
import os
import sqlite3
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from . import (
    accounts,
    admin,
    analysis,
    api,
    assistants,
    auth,
    av,
    browser_live,
    browser_space,
    chat,
    code,
    csv_import,
    documents,
    exports,
    helpers,
    imports,
    library,
    links,
    media,
    oidc,
    ops,
    personal,
    providers,
    realtime,
    research,
    services,
    task_delivery,
    task_events,
    team,
    tools,
    workspace,
    workspace_search,
)
from .db import ROOT, cleanup, db, ident, migrate

log = logging.getLogger("chatbob")
PREFIX = os.getenv("CHATBOB_PREFIX", "").rstrip("/")


async def housekeeping():
    n = 0
    while True:
        try:
            await asyncio.to_thread(personal.tick)
            if n % 5 == 0:
                browser_space.collect()
            if n % 60 == 0:
                with db(True) as c:
                    cleanup(c)
            n += 1
        except Exception as exc:  # noqa: BLE001 - keep the maintenance loop running, log type only
            log.error("maintenance %s", type(exc).__name__)
        await asyncio.sleep(1)


@asynccontextmanager
async def lifespan(app):
    migrate()
    task = asyncio.create_task(housekeeping())
    delivery = asyncio.create_task(task_delivery.worker())
    yield
    task.cancel()
    delivery.cancel()
    browser_space.shutdown()
    await chat.shutdown()
    await media.shutdown()
    with suppress(asyncio.CancelledError):
        await task
    with suppress(asyncio.CancelledError):
        await delivery


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


def rejected(request: Request):
    path = request.scope["path"]
    if not path.startswith(PREFIX + "/api/"):
        return None
    site = request.headers.get("sec-fetch-site", "")
    auth_header = request.headers.get("authorization", "")
    if len(request.headers.getlist("authorization")) > 1:
        return JSONResponse({"detail": "Genau eine Anmeldung verwenden"}, 401)
    if auth_header and not path.startswith(PREFIX + "/api/v1/"):
        return JSONResponse({"detail": "API-Zugang nur unter /api/v1"}, 403)
    if path.startswith(PREFIX + "/api/v1/") and not auth_header:
        return JSONResponse({"detail": "Persönlicher API-Schlüssel erforderlich"}, 401)
    if site == "cross-site":
        return JSONResponse({"detail": "Ungültige Herkunft"}, 403)
    if request.method not in ("GET", "OPTIONS", "HEAD") and not auth_header:
        if request.headers.get("x-chatbob") != "1" or site == "same-site":
            return JSONResponse({"detail": "Ungültige Anfrage"}, 403)
        origin = request.headers.get("origin")
        if origin and origin.rstrip("/") != os.environ.get(
            "CHATBOB_ORIGIN", str(request.base_url).rstrip("/")
        ).rstrip("/"):
            return JSONResponse({"detail": "Ursprung prüfen"}, 403)
    if int(request.headers.get("content-length", "0")) > 50 * 1024 * 1024:
        return JSONResponse({"detail": "Anfrage zu groß"}, 413)
    return None


@app.middleware("http")
async def boundary(request: Request, call_next):
    code = ident()[:12]
    try:
        response = rejected(request)
        if response is None:
            response = await call_next(request)
    except Exception as exc:  # noqa: BLE001 - the HTTP boundary must never echo raw exception data
        log.error("request %s %s", code, type(exc).__name__)
        with suppress(Exception), db(True) as c:
            c.audit(None, "request.error", None, type(exc).__name__, code)
        response = JSONResponse({"detail": "Verarbeitung fehlgeschlagen · " + code}, 500)
    else:
        if response.status_code >= 500:
            from .ops_metrics import http_category

            with suppress(Exception), db(True) as c:
                c.audit(None, "request.error", None, http_category(response.status_code), code)
    response.headers.update(
        {
            "Content-Security-Policy": "default-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' blob: data:; media-src 'self' blob:; worker-src 'self' blob:; frame-src 'self' blob:; frame-ancestors 'none'; form-action 'self'; base-uri 'self'; object-src 'none'",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
            "X-Frame-Options": "DENY",
            "Permissions-Policy": "microphone=(self), camera=(self), display-capture=(self), geolocation=()",
            "Cache-Control": "no-store, no-transform"
            if response.headers.get("content-type", "").startswith("text/event-stream")
            else "no-store",
            "Cross-Origin-Resource-Policy": "same-origin",
            "X-Support-Code": code,
        }
    )
    return response


@app.exception_handler(RequestValidationError)
async def validation(req, exc):
    return JSONResponse(
        {"detail": "Eingabe prüfen · " + ", ".join(".".join(map(str, e["loc"])) for e in exc.errors()[:4])},
        422,
    )


@app.exception_handler(sqlite3.IntegrityError)
async def collision(req, exc):
    return JSONResponse({"detail": "Eintrag bereits vorhanden oder noch in Verwendung"}, 409)


@app.exception_handler(ValueError)
@app.exception_handler(KeyError)
async def bad_value(req, exc):
    return JSONResponse({"detail": "Wert oder Format prüfen"}, 422)


for mod in (
    auth,
    admin,
    providers,
    chat,
    library,
    workspace,
    workspace_search,
    documents,
    personal,
    services,
    ops,
    task_events,
    team,
    research,
    browser_live,
    browser_space,
    tools,
    exports,
    api,
    oidc,
    analysis,
    media,
    code,
    accounts,
    imports,
    csv_import,
    links,
    helpers,
    realtime,
    av,
    assistants,
):
    app.include_router(mod.router, prefix=PREFIX)


@app.get(PREFIX + "/api/ping")
def ping():
    return {"ok": True}


@app.get(PREFIX + "/")
def index():
    file = ROOT / "dist" / "index.html"
    if not file.exists():
        return JSONResponse({"detail": "Web-App mit npm run build erstellen"}, 503)
    return FileResponse(file)


if PREFIX:

    @app.get(PREFIX)
    def slash():
        return RedirectResponse(PREFIX + "/")


if (ROOT / "dist").is_dir():
    app.mount(PREFIX + "/", StaticFiles(directory=ROOT / "dist"), name="web")
