from server.db import db
from server.policy import grant

from .helpers import account, ok, start
from .test_library import upload
from .test_project_knowledge import project


def test_move_requires_current_destination_instructions_and_actual_audience():
    with start() as admin:
        _, author = account(admin, "Leni")
        other, viewer = account(admin, "Sven")
        target = project(author, instructions="Nur blau")["id"]
        second = project(author, instructions="Nur rot")["id"]
        doc = upload(author, "Skizze.txt")
        path = "/api/items/" + doc["id"]

        def preview(to):
            return ok(author.get(path + "/impact", params={"destination": to}))

        def move(to, review):
            return author.patch(path, json={"project": to, "impact": review["version"]})

        assert move(target, ok(author.get(path + "/impact"))).status_code == 428
        before = preview(target)
        assert before["before"]["id"] is None
        assert before["after"]["readers"] == 1 and before["after"]["instructions"] == "Nur blau"
        assert move(second, before).status_code == 428
        with db(True) as c:
            grant(c, {"id": target}, "user", other, ["view"])
        assert move(target, before).status_code == 428
        assert viewer.get(path).status_code == 404
        changed = preview(target)
        assert changed["after"]["readers"] == 2
        assert other not in str(changed) and "Sven" not in str(changed)
        ok(author.patch("/api/items/" + target, json={"meta": {"instructions": "Andere Farbe"}}))
        assert move(target, changed).status_code == 428
        ok(move(target, preview(target)))
        assert ok(viewer.get(path))["project"] == target
        old = preview("")
        assert old["before"]["instructions"] == "Andere Farbe" and old["after"]["readers"] == 1
        ok(move(None, old))
        assert viewer.get(path).status_code == 404
        assert ok(author.get(path))["project"] is None


def test_file_dependencies_visible_to_owners_only_and_collections_must_match():
    with start() as admin:
        _, author = account(admin, "Leni")
        other, viewer = account(admin, "Sven")
        pid = project(author)["id"]
        shared = upload(author, "Plan.txt", project=pid)
        blind = upload(author, "Privat.txt")
        with db(True) as c:
            grant(c, {"id": pid}, "user", other, ["view", "use", "edit"])

        def collection(client, name, file, project=None):
            return client.post(
                "/api/items",
                json={
                    "kind": "collection",
                    "project": project,
                    "name": name,
                    "meta": {"files": [{"id": file["id"]}]},
                },
            )

        assert collection(author, "Ungültig", blind, pid).status_code == 422
        col = ok(collection(author, "Gemeinsam", shared, pid))
        assert (
            author.patch(
                "/api/items/" + col["id"], json={"meta": {"files": [{"id": blind["id"]}]}}
            ).status_code
            == 422
        )
        priv = ok(collection(viewer, "Privates Wissen", shared))
        path = "/api/items/" + shared["id"]
        preview = ok(author.get(path + "/impact"))
        assert [x["id"] for x in preview["linked"]] == [col["id"]]
        assert priv["id"] not in str(preview)
        assert author.delete(path).status_code == 428
        ok(collection(author, "Weiterer Bezug", shared, pid))
        assert author.delete(path + "?impact=" + preview["version"]).status_code == 428
        assert ok(author.get(path))["rev"] == 1


def seed_private_chat(c, author, attachment, suffix="", local=True):
    from server.chat import message
    from server.db import encode
    from server.policy import make

    obj = make(c, author, "chat", "Privater Plan" + suffix, local=local)
    cid = obj["id"]
    root = message(c, cid, None, "user", author, "Welche Arbeitsschritte sind sinnvoll?")
    hidden = message(
        c,
        cid,
        root,
        "assistant",
        author,
        "Private Antwort",
        meta={
            "context": [{"kind": "preferences", "name": "Privater Stil"}],
            "generated": {"id": attachment["id"], "name": attachment["name"], "rev": 1},
        },
    )
    sibling = message(c, cid, hidden, "user", author, "Alternativer Zweig")
    q = message(c, cid, hidden, "user", author, "Liste nur die Termine auf.")
    attached = message(
        c,
        cid,
        q,
        "user",
        author,
        "Vertraulicher Anhang",
        meta={"files": [{"id": attachment["id"], "name": attachment["name"], "rev": 1}]},
    )
    leaf = message(
        c, cid, attached, "user", author, "An meinen Standort erinnern", meta={"memorySaved": "x"}
    )
    c.run("UPDATE resources SET meta=? WHERE id=?", encode({"leaf": leaf}), cid)
    return cid, root, hidden, sibling, q, attached, leaf


def test_move_clean_copy_preserves_only_selected_independent_prompts_and_local_policy():
    from server.policy import principal

    with start() as admin:
        uid, author = account(admin, "Leni")
        other, viewer = account(admin, "Sven")
        target = project(author)
        doc = upload(author, "Intern.txt")
        with db(True) as c:
            grant(c, target, "user", other, ["view", "use", "edit"])
            cid, root, hidden, sibling, q, attached, leaf = seed_private_chat(c, principal(c, uid), doc)
        path = "/api/items/" + cid
        check = ok(author.get(path + "/impact", params={"destination": target["id"]}))
        assert check["blocked"] == ["files", "personal"]
        assert check["after"]["readers"] == 2 and check["after"]["editors"] == 2
        assert {x["id"] for x in check["linked"] if x.get("canCopy")} == {root, sibling, q}
        assert check["linked"][1]["files"] == [{"id": doc["id"], "rev": 1, "name": doc["name"]}]
        data = {"project": target["id"], "impact": check["version"]}
        assert author.patch(path, json=data).status_code == 409
        assert author.patch(path, json={"project": False}).status_code == 422
        assert viewer.get(path).status_code == 404
        copy = f"/api/chats/{cid}/copy"
        data.update(clean=True, leaf=leaf)
        for selection in ([hidden], [root, root], [], [leaf], [q, sibling], [attached], [["bad"]]):
            assert author.post(copy, json={**data, "selection": selection}).status_code in (409, 422)
        assert viewer.post(copy, json={**data, "selection": [q]}).status_code == 404
        created = ok(author.post(copy, json={**data, "selection": [q, root]}))
        assert created["project"] == target["id"] and created["local"]
        assert created["meta"]["noPersonal"] and created["meta"]["exclude"]
        assert created["name"] == "Bereinigte Kopie"
        assert ok(author.get(path))["project"] is None
        visible = ok(viewer.get("/api/chats/" + created["id"]))
        assert [x["text"] for x in visible["messages"]] == [
            "Welche Arbeitsschritte sind sinnvoll?",
            "Liste nur die Termine auf.",
        ]
        for value in (cid, root, q, doc["id"], doc["name"], "Privater Plan", "Private Antwort"):
            assert value not in str(visible)
        assert viewer.get(path).status_code == 404
        assert viewer.get("/api/items/" + doc["id"]).status_code == 404
        with db(True) as c:
            c.run("UPDATE messages SET text='Geänderte Frage' WHERE id=?", root)
        assert author.post(copy, json={**data, "selection": [root]}).status_code == 428


def test_move_respects_every_branch_unavailable_indirect_sources_and_active_jobs():
    from server.chat import message
    from server.db import encode
    from server.policy import principal

    from .test_provenance import branch

    with start() as admin:
        uid, author = account(admin, "Leni")
        pid = project(author)["id"]
        doc = upload(author, "Muster.txt")
        with db(True) as c:
            p = principal(c, uid)
            obj, leaf = branch(c, p, {"inherited": [{"kind": "file", "id": doc["id"]}]})
            cid = obj["id"]
            active = message(c, cid, None, "assistant", p, "", state="waiting")
        path = "/api/items/" + cid

        def review():
            return ok(author.get(path + "/impact", params={"destination": pid}))

        first = review()
        assert first["blocked"] == ["busy", "files"]
        with db(True) as c:
            c.run("UPDATE messages SET state='done' WHERE id=?", active)
            c.run("UPDATE resources SET project=? WHERE id=?", pid, doc["id"])
        assert author.patch(path, json={"project": pid, "impact": first["version"]}).status_code == 428
        clean = review()
        assert clean["blocked"] == []
        with db(True) as c:
            c.run(
                "UPDATE messages SET meta=? WHERE id=?",
                encode({"inherited": [{"kind": "assistant", "id": "gone"}]}),
                leaf,
            )
        inaccessible = review()
        assert inaccessible["blocked"] == ["source"]
        assert inaccessible["linked"][1]["name"] == ""
        assert (
            author.patch(path, json={"project": pid, "impact": inaccessible["version"]}).status_code == 409
        )


def test_project_assistant_requires_active_audience_on_dispatch_and_across_turns():
    import pytest
    from fastapi import HTTPException

    from server.policy import dependencies, make, principal

    from .test_project_knowledge import context
    from .test_provenance import branch
    from .test_provenance import context as resume

    with start() as admin:
        uid, author = account(admin, "Leni")
        other, _ = account(admin, "Sven")
        pr = project(author)
        with db(True) as c:
            p = principal(c, uid)
            a = make(
                c,
                p,
                "assistant",
                "Nora",
                {"instructions": "Nenne nur Fakten", "draft": False, "verifiedRevision": 1},
            )
            grant(c, pr, "user", other, ["view", "use", "edit"])
        with pytest.raises(HTTPException, match="allen Mitgliedern"):
            context(uid, pr["id"], "Test", assistant=a["id"])
        with db(True) as c:
            grant(c, a, "user", other, ["view", "use"])
        checked, _ = context(uid, pr["id"], "Test", assistant=a["id"])
        with db(True) as c:
            dependencies(c, p, checked["refs"])
            obj, leaf = branch(
                c,
                p,
                {"context": [{"kind": "project", "id": pr["id"]}, {"kind": "assistant", "id": a["id"]}]},
            )
            c.run("UPDATE resources SET project=? WHERE id=?", pr["id"], obj["id"])
            resumed = resume(c, p, obj["id"], leaf)
            grant(c, a, "user", other, [])
            for request in (checked, resumed):
                with pytest.raises(HTTPException, match="allen Mitgliedern"):
                    dependencies(c, p, request["refs"])
            with pytest.raises(HTTPException, match="allen Mitgliedern"):
                resume(c, p, obj["id"], leaf)
