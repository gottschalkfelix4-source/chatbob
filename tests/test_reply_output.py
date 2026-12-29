"""Public phases in a real local chat backed by an in-process Markdown fixture."""

import asyncio
from itertools import pairwise

import pytest

from server import chat
from server.chat_markdown import CodeFence
from server.protocols import Chunk

from .helpers import account, ok, provider, start
from .test_chat import finish, question


@pytest.mark.parametrize(
    ("parts", "expected"),
    [
        (
            ["Im Satz ```", " und dann \r\n  ```py", "\r\nprint(2)\n", "   ````", "x", "\n```\n"],
            [False, True, True, False, True, False],
        ),
        (
            ["    ~~~\n", "~~", "~~tex", "\n~~~\n", "```\n", "~~~~ "],
            [False, False, True, True, True, False],
        ),
        (
            ["``", "`", "`sh`", "\r\n``", "`\r\n", "a" * 80000, "\n```"],
            [False, True, False, False, True, True, False],
        ),
    ],
)
def test_partial_fences(parts, expected):
    fence = CodeFence()
    text = ""
    for part, state in zip(parts, expected, strict=True):
        text += part
        assert fence.active(text) is state
        assert fence.active(text) is state


def test_T07_public_code_transitions(monkeypatch):
    async def stream(cfg, key, mid, messages, settings, guard, stream):
        guard()
        for part in ["Im Satz ```\n", "~~~python\nprint(3)\n", "~~~\nEnde"]:
            yield Chunk(part)
            await asyncio.sleep(0.115)
        yield Chunk("", {"prompt_tokens": 70, "completion_tokens": 12}, "stop")

    monkeypatch.setattr(chat, "stream_response", stream)
    with start() as admin:
        uid, user = account(admin)
        _, mid = provider(admin, "http://127.0.0.1:18462", users=[uid])
        with user:
            receipt = ok(user.post("/api/send", json=question(mid, "Beispiel")))
            row = finish(user, receipt)[0]
            assert row["state"] == "done"
            assert row["text"].endswith("~~~\nEnde")
            steps = row["meta"]["steps"]
            assert [v["phase"] for v in steps] == ["thinking", "writing", "code", "writing"]
            assert all(set(v) == {"phase", "ms"} for v in steps)
            assert all(a["ms"] <= b["ms"] <= row["meta"]["durationMs"] for a, b in pairwise(steps))
