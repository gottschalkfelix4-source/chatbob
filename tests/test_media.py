from io import BytesIO
from time import monotonic, sleep
from uuid import uuid4

import pytest
from PIL import Image

from server import media
from server.db import db, decode, migrate, now

from .helpers import account, ok, provider, start
from .test_media_gateway import MP4, media_server, picture


def configure(a, server, *, price=0.02, **opts):
    co, _ = provider(a, server.base, **opts)
    for k in ("image", "video", "audio"):
        ok(
            a.put(
                "/api/services/" + k, json={"connection": co, "model": "fixture-" + k, "unitPrice": price}
            )
        )
    return co


def body(kind="image", **opts):
    spec = {
        "image": {"format": "png", "size": "1024x1024"},
        "video": {"seconds": 4, "size": "1280x720"},
        "audio": {"seconds": 6},
    }
    return {"request": uuid4().hex, "kind": kind, "prompt": "Neutraler Test", **spec[kind], **opts}


def reviewed(client, request):
    plan = ok(client.post("/api/media/plan", json=request))
    return {**request, "approval": plan["approval"]}


def dispatch(client, request):
    return ok(client.post("/api/media/jobs", json=reviewed(client, request)))


def wait(client, job, expected="done"):
    start_time = monotonic()
    while monotonic() - start_time < 6:
        row = ok(client.get("/api/media/jobs/" + job["id"]))
        if row["state"] not in ("queued", "running"):
            assert row["state"] == expected, row
            return row
        sleep(0.025)
    raise AssertionError("Media job did not finish")


@pytest.fixture(autouse=True)
def fast_poll(monkeypatch):
    monkeypatch.setattr(media, "POLL", 0.05)


def test_media_confirmation_is_precise_and_idempotent():
    with media_server() as server, start() as a:
        co = configure(a, server, forwarding=True)
        req = body()
        plan = ok(a.post("/api/media/plan", json=req))
        assert plan["external"] and plan["target"] == server.base + "/images/generations"
        assert plan["cost"] == 0.02 and plan["model"] == "fixture-image"
        assert a.post("/api/media/jobs", json=req).status_code == 428
        signed = {**req, "approval": plan["approval"]}
        assert a.post("/api/media/jobs", json={**signed, "size": "512x512"}).status_code == 428
        ok(a.put("/api/services/image", json={"connection": co, "model": "fixture-image", "unitPrice": 2}))
        assert a.post("/api/media/jobs", json=signed).status_code == 428
        assert not server.calls
        cmd = reviewed(a, req)
        job = ok(a.post("/api/media/jobs", json=cmd))
        result = wait(a, job)
        assert ok(a.post("/api/media/jobs", json=cmd))["id"] == job["id"]
        assert a.post("/api/media/jobs", json={**cmd, "prompt": "Anderer Text"}).status_code == 409
        assert len(server.calls) == 1
        gallery = ok(a.get("/api/media/gallery"))
        assert gallery["count"] == 1
        item = gallery["items"][0]
        assert item["id"] == result["result"]
        assert item["meta"]["media"]["width"] == 128
        assert item["meta"]["media"]["license"] == "Synthetic fixture"
        assert a.get("/api/files/" + item["id"] + "/download").content == picture()
        assert "Neutraler Test" not in a.get("/api/media/jobs").text
        with db() as c:
            assert "Neutraler Test" not in c.one("SELECT params FROM media_jobs")["params"]
            counts = decode(c.one("SELECT counters FROM usage")["counters"])
            assert counts["images"] == 1 and counts["cost"] == 2


def test_media_mask_is_same_size_and_original_is_unmodified():
    with media_server() as server, start() as a:
        configure(a, server)
        refs = []
        for color in ("white", "black"):
            f = ok(a.post("/api/files", files={"file": (color + ".png", picture(color), "image/png")}))
            refs.append({"id": f["id"], "rev": f["rev"]})
        masks = [{"x": 0.25, "y": 0.25, "w": 0.5, "h": 0.5}]
        result = wait(a, dispatch(a, body(references=refs, masks=masks, format="webp")))
        assert result["references"] == refs and result["result"] not in [f["id"] for f in refs]
        method, path, fields = server.calls[0]
        assert (method, path) == ("POST", "/v1/images/edits")
        assert fields["model"] == "fixture-image"
        assert len(fields["image[]"]) == 2
        with Image.open(BytesIO(fields["mask"][0])) as mask:
            assert mask.size == (128, 96) and mask.mode == "RGBA"
            assert mask.getpixel((64, 48))[-1] == 0
            assert mask.getpixel((1, 1))[-1] == 255
        data = a.get("/api/files/" + refs[0]["id"] + "/download").content
        assert data == picture("white")
        assert ok(a.get("/api/items/" + result["result"]))["meta"]["ext"] == "webp"


def test_media_audio_and_async_video():
    with media_server() as server, start() as a:
        configure(a, server)
        audio = wait(a, dispatch(a, body("audio")))
        assert audio["cost"] == pytest.approx(0.12)
        response = a.get("/api/files/" + audio["result"] + "/preview")
        assert response.headers["Content-Type"] == "audio/wav" and response.content.startswith(b"RIFF")
        vid = wait(a, dispatch(a, body("video")))
        assert vid["progress"] == 100
        assert a.get("/api/files/" + vid["result"] + "/download").content == MP4
        assert [x[1] for x in server.calls] == [
            "/v1/audio/generations",
            "/v1/videos",
            "/v1/videos/job_1",
            "/v1/videos/job_1/content",
        ]
        info = ok(a.get("/api/items/" + vid["result"]))["meta"]["media"]
        assert (info["width"], info["height"], info["seconds"]) == (32, 24, 1)
        assert ok(a.get("/api/media/gallery?kind=video&q=fixture-video"))["count"] == 1
        assert ok(a.get("/api/media/gallery?kind=audio&q=fixture-video"))["count"] == 0
        assert len(ok(a.get("/api/media/gallery?offset=1&limit=1"))["items"]) == 1


def test_media_only_owner_can_stop_and_remote_cancellation_is_propagated():
    with media_server() as server, start() as a:
        configure(a, server)
        group = ok(a.post("/api/admin/groups", json={"name": "Test", "rights": ["upload", "media"]}))["id"]
        _, b = account(a, groups=[group])
        server.mode = "pending"
        job = dispatch(a, body("video"))
        path = "/api/media/jobs/" + job["id"]
        try:
            assert server.polled.wait(4)
            assert b.get(path).status_code == 404 and b.post(path + "/stop").status_code == 404
            assert b.get("/api/media/jobs").json() == []
            assert ok(a.post(path + "/stop"))["state"] == "stopped"
            assert server.cancelled.wait(4)
            assert not ok(a.get("/api/media/gallery"))["items"]
        finally:
            b.close()


def test_media_permissions_scope_and_revocation_while_running():
    with media_server() as server, start() as a:
        co = configure(a, server, forwarding=True)
        f = ok(
            a.post(
                "/api/files", data={"local": True}, files={"file": ("sample.png", picture(), "image/png")}
            )
        )
        req = body(references=[{"id": f["id"], "rev": 1}])
        assert a.post("/api/media/plan", json=req).status_code == 403
        assert a.post("/api/media/plan", json=body(local=True)).status_code == 403
        group = ok(a.post("/api/admin/groups", json={"name": "Bilder", "rights": ["media", "upload"]}))[
            "id"
        ]
        _, b = account(a, groups=[group])
        try:
            assert b.post("/api/media/plan", json=req).status_code == 404
            assert ok(b.get("/api/media/gallery"))["count"] == 0
        finally:
            b.close()
        assert not server.calls
        server.release.clear()
        job = dispatch(a, body())
        try:
            assert server.started.wait(3)
            with db(True) as c:
                c.run("UPDATE resources SET rev=rev+1 WHERE id=?", co)
            wait(a, job, "failed")
        finally:
            server.release.set()
        assert ok(a.get("/api/media/gallery"))["count"] == 1


@pytest.mark.parametrize(
    "kind,mode", [("image", "link"), ("video", "invalid"), ("audio", "text"), ("audio", "bad")]
)
def test_media_rejects_urls_malformed_and_descriptions(kind, mode):
    with media_server() as server, start() as a:
        configure(a, server)
        server.mode = mode
        result = wait(a, dispatch(a, body(kind)), "failed")
        assert not result["result"] and len(server.calls) == 1
        assert not ok(a.get("/api/media/gallery"))["count"]


def test_media_quota_rejects_unknown_cost_and_rechecks_limits_atomically():
    with media_server() as server, start() as a:
        co = configure(a, server, price=None, limits={"cost": 0.025, "images": 1})
        assert a.post("/api/media/plan", json=body()).status_code == 429
        for wrong in (-1, True, "unknown"):
            assert (
                a.put(
                    "/api/services/image",
                    json={"connection": co, "model": "fixture-image", "unitPrice": wrong},
                ).status_code
                == 422
            )
        ok(
            a.put(
                "/api/services/image", json={"connection": co, "model": "fixture-image", "unitPrice": 0.02}
            )
        )
        first = reviewed(a, body())
        second = reviewed(a, body())
        server.release.clear()
        job = ok(a.post("/api/media/jobs", json=first))
        try:
            assert server.started.wait(3)
            assert a.post("/api/media/jobs", json=second).status_code == 429
        finally:
            server.release.set()
        wait(a, job)
        assert len(server.calls) == 1


def test_media_revocation_stops_running_job_without_materializing_file():
    with media_server() as server, start() as a:
        group = ok(a.post("/api/admin/groups", json={"name": "Studio", "rights": ["media"]}))["id"]
        owner, b = account(a, groups=[group])
        configure(a, server)
        with b:
            server.release.clear()
            job = dispatch(b, body())
            try:
                assert server.started.wait(3)
                with db(True) as c:
                    c.run("DELETE FROM members WHERE owner=? AND gid=?", owner, group)
                assert b.get("/api/media/jobs/" + job["id"]).status_code == 403
                start_time = monotonic()
                while monotonic() - start_time < 5:
                    with db() as c:
                        state = c.one("SELECT state FROM media_jobs WHERE id=?", job["id"])["state"]
                    if state == "failed":
                        break
                    sleep(0.05)
                assert state == "failed"
                with db() as c:
                    assert not c.one("SELECT 1 FROM resources WHERE owner=? AND kind='file'", owner)
            finally:
                server.release.set()


def test_media_parallel_slot_survives_period_rollover():
    with media_server() as server, start() as a:
        configure(a, server, limits={"concurrent": 1})
        second = reviewed(a, body("audio"))
        server.release.clear()
        job = dispatch(a, body())
        try:
            assert server.started.wait(3)
            with db(True) as c:
                c.run("UPDATE usage SET at=? WHERE id=?", now() - 172800000, job["id"])
            assert a.post("/api/media/jobs", json=second).status_code == 429
        finally:
            server.release.set()
        wait(a, job)
        wait(a, ok(a.post("/api/media/jobs", json=second)))
        assert server.peak == 1


def test_media_restart_marks_uncertain_jobs_without_repeating():
    with start() as a:
        owner = ok(a.get("/api/boot"))["user"]["id"]
        with db(True) as c:
            c.run(
                "INSERT INTO media_jobs VALUES('fixture',?,'once','audio','running',1,1,'{}',NULL,NULL)",
                owner,
            )
            c.run(
                "INSERT INTO media_jobs VALUES('not_sent',?,'pending','audio','queued',1,1,'{}',NULL,NULL)",
                owner,
            )
            c.run("INSERT INTO usage VALUES('not_sent',?,'fixture',1,'{}',0,0,NULL)", owner)
        migrate()
        assert ok(a.get("/api/media/jobs/fixture"))["state"] == "interrupted"
        with db() as c:
            assert not c.one("SELECT 1 FROM usage WHERE id='not_sent'")
