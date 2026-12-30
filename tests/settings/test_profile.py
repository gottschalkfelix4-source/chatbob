"""Profile defaults, isolation and optimistic edits. No network access."""

import pytest

from ..helpers import account, ok, provider, start
from ..test_chat import question


def user(client):
    return ok(client.get("/api/boot"))["user"]


def test_voice_review_is_private_explicit_and_resettable_without_affecting_partial_recordings():
    admin = start()
    _, a = account(admin, "Eva")
    _, b = account(admin, "Ida")
    assert "voiceReview" not in user(a)["prefs"]
    for bad in ["true", 1, None, {}]:
        assert a.patch("/api/profile", json={"voiceReview": bad}).status_code == 422
    ok(a.patch("/api/profile", json={"voiceReview": True, "voicePreview": False}))
    assert user(a)["prefs"] == {"voiceReview": True, "voicePreview": False}
    assert "voiceReview" not in user(b)["prefs"]
    assert "voiceReview" not in user(admin)["prefs"]
    ok(a.patch("/api/profile", json={"reset": ["voiceReview"], "expected": {"voiceReview": True}}))
    assert user(a)["prefs"] == {"voicePreview": False}


@pytest.mark.parametrize("units", ["metric", "imperial"])
def test_reset_drops_the_unit_preference_from_the_next_plan(units):
    a = start()
    _, model = provider(a, "http://127.0.0.1:18448/unused")

    def personal():
        plan = ok(a.post("/api/plan", json=question(model, "Wie weit ist der Weg?")))
        return [r["name"] for r in plan["context"] if r["kind"] == "preferences"]

    assert personal() == []
    ok(a.patch("/api/profile", json={"units": units}))
    assert personal() == ["Maßeinheiten"]
    ok(a.patch("/api/profile", json={"reset": ["units"], "expected": {"units": units}}))
    assert personal() == []
    assert "units" not in user(a)["prefs"]


def test_restore_profile_scope_and_preserve_unrelated_changes():
    admin = start()
    _, a = account(admin, "Eva")
    _, b = account(admin, "Ida")
    profile = {
        "theme": "dark",
        "lang": "en",
        "zone": "Europe/Vienna",
        "memoryMode": "ask",
        "historySearch": True,
        "instructions": "Listen bevorzugt",
        "favorites": ["test"],
        "name": "  Quartett  ",
        "web": "off",
    }
    ok(a.patch("/api/profile", json=profile))
    ok(b.patch("/api/profile", json={"theme": "dark"}))
    ok(a.patch("/api/profile", json={"voice": "Beispiel"}))
    changed = ok(
        a.patch(
            "/api/profile",
            json={
                "reset": ["theme", "zone"],
                "locale": "de-CH",
                "expected": {"theme": "dark", "zone": "Europe/Vienna", "locale": None},
            },
        )
    )
    assert changed["name"] == "Quartett"
    assert changed["prefs"] == {
        **{k: v for k, v in profile.items() if k not in ("theme", "zone")},
        "name": "Quartett",
        "voice": "Beispiel",
        "locale": "de-CH",
    }
    assert user(b)["prefs"] == {"theme": "dark"}
    assert user(admin)["prefs"] == {}


@pytest.mark.parametrize(
    "body",
    [
        {"reset": "zone"},
        {"reset": [{}]},
        {"reset": ["unknown"]},
        {"reset": ["memoryMode"]},
        {"reset": ["historySearch"]},
        {"reset": ["role"]},
        {"reset": ["name"]},
        {"reset": ["theme", "theme"]},
        {"reset": ["theme"], "theme": "light"},
        {"expected": {"name": "Eva"}, "theme": "dark"},
        {"expected": [], "theme": "dark"},
        {"name": " "},
        {"zone": "No/Such-Timezone"},
    ],
)
def test_bad_reset_is_atomic(body):
    admin = start()
    ok(admin.patch("/api/profile", json={"theme": "system"}))
    assert admin.patch("/api/profile", json=body).status_code == 422
    assert user(admin)["prefs"] == {"theme": "system"}


def test_previously_saved_edit_protected_against_stale_tab():
    client = start()
    ok(client.patch("/api/profile", json={"theme": "dark", "zone": "Europe/Berlin"}))
    ok(client.patch("/api/profile", json={"theme": "light", "expected": {"theme": "dark"}}))
    request = {"expected": {"theme": "dark", "zone": "Europe/Berlin"}, "reset": ["theme", "zone"]}
    assert client.patch("/api/profile", json=request).status_code == 409
    assert user(client)["prefs"] == {"theme": "light", "zone": "Europe/Berlin"}


def test_model_origin_and_reset_keep_access_checks():
    admin = start()
    parent = ok(admin.post("/api/admin/groups", json={"name": "Technik", "priority": 8}))
    sub = ok(
        admin.post("/api/admin/groups", json={"name": "Material", "parents": [parent["id"]], "priority": 3})
    )
    _, a = account(admin, "AdaTest", [sub["id"]])
    _, other = account(admin, "BobTest")
    _, model = provider(admin, "http://127.0.0.1:18448/unused", groups=[parent["id"]])
    ok(admin.post("/api/admin/groups", json={**parent, "defaults": {"model": model}}))
    ok(admin.post("/api/admin/groups", json={**sub, "defaults": {"params": {"temperature": 0.5}}}))
    data = user(a)
    assert data["defaults"] == {"model": model, "params": {"temperature": 0.5}}
    assert {g["name"]: g["provides"] for g in data["groups"] if "provides" in g} == {
        "Technik": ["model"],
        "Material": ["params"],
    }
    assert other.patch("/api/profile", json={"model": model}).status_code in (403, 404)
    assert all("provides" not in g for g in user(other)["groups"])
    ok(a.patch("/api/profile", json={"model": model, "params": {"temperature": 0.3}}))
    reset = ok(a.patch("/api/profile", json={"reset": ["model", "params"]}))
    assert reset["prefs"] == {}
    assert reset["defaults"] == data["defaults"]
    assert reset["rights"] == data["rights"]
