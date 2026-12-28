"""Catalogue fixtures exercise reported fields only. No provider or DNS access."""

import pytest
from fastapi import HTTPException

from server import protocols
from server.model_info import model_info


@pytest.mark.parametrize(
    ("mid", "inputs", "outputs"),
    [
        ("DeepSeek-V4.1-Flash", 1048576, 65536),
        ("Qwen4-35B-A3B", 262144, 100000),
    ],
)
def test_reported_chat_input_does_not_invent_a_combined_limit(mid, inputs, outputs):
    row = model_info({"id": mid, "mode": "chat", "max_input_tokens": inputs, "max_output_tokens": outputs})
    assert row == {
        "id": mid,
        "kind": "chat",
        "context": None,
        "input": inputs,
        "output": outputs,
        "params": [],
        "caps": {"text": True},
        "effort": [],
    }


@pytest.mark.parametrize(
    ("mode", "kind"),
    [
        ("embedding", "embedding"),
        ("rerank", "rerank"),
        ("audio_transcription", "stt"),
        ("audio_speech", "tts"),
        ("image_generation", "image"),
        ("video_generation", "video"),
        ("audio_generation", "audio"),
        ("realtime", "realtime"),
    ],
)
def test_non_chat_modes_are_never_inferred_from_the_name(mode, kind):
    row = model_info({"id": "text-chat-stream-large-vision", "mode": mode, "max_input_tokens": 8192})
    assert row["kind"] == kind and row["input"] == 8192
    assert row["context"] is row["output"] is None
    assert not set(row["caps"]) & {"text", "stream", "vision", "tools", "reasoning"}


def test_only_id_or_name_and_ambiguous_defaults_give_no_capability_claim():
    row = model_info(
        {
            "model": "vendor/vision-tools-256k-realtime",
            "parameters": {"temperature": 0.5},
            "reasoning_effort": "medium",
            "max_tokens": 5000,
            "context": "128k",
            "displayName": "Text chat, native video",
            "description": "reasoning",
        }
    )
    assert row == {
        "id": "vendor/vision-tools-256k-realtime",
        "kind": "unknown",
        "context": None,
        "input": None,
        "output": None,
        "caps": {},
        "params": [],
        "effort": [],
    }
    assert model_info({"id": "models/Case-Sensitive:1.2"})["id"] == "models/Case-Sensitive:1.2"
    assert model_info({"name": "models/Case-Sensitive:1.2"})["id"] == "Case-Sensitive:1.2"


def test_openrouter_modalities_and_parameter_support_with_independent_provider_limits():
    row = model_info(
        {
            "id": "vendor/some-model",
            "name": "Human label",
            "context_length": 131072,
            "architecture": {
                "input_modalities": ["text", "image", "audio", "file", "video"],
                "output_modalities": ["text", "image", "audio"],
            },
            "top_provider": {"context_length": 128000, "max_completion_tokens": 65536},
            "supported_parameters": [
                "temperature",
                "top_p",
                "top_k",
                "tools",
                "tool_choice",
                "parallel_tool_calls",
                "structured_outputs",
                "reasoning",
                "response_format",
                "seed",
                "frequency_penalty",
                "presence_penalty",
                "stop",
                "vendor_extension",
                "temperature",
            ],
        }
    )
    assert row["id"] == "vendor/some-model" and row["context"] == 128000 and row["output"] == 65536
    assert row["kind"] == "unknown" and row["input"] is None
    assert row["caps"] == {
        "text": True,
        "vision": True,
        "audio": True,
        "file": True,
        "video": True,
        "imageOut": True,
        "audioOut": True,
        "tools": True,
        "parallel": True,
        "structured": True,
        "reasoning": True,
    }
    assert row["params"] == [
        "temperature",
        "top_p",
        "top_k",
        "response_format",
        "seed",
        "frequency_penalty",
        "presence_penalty",
        "stop",
    ]
    assert row["effort"] == []


def test_gemini_methods_and_distinct_token_limits():
    info = model_info(
        {
            "name": "models/generic-2.5",
            "inputTokenLimit": "1048576",
            "outputTokenLimit": 65536,
            "supportedGenerationMethods": ["generateContent", "countTokens", "createCachedContent"],
        }
    )
    assert (
        info["id"] == "generic-2.5"
        and info["kind"] == "chat"
        and info["caps"] == {"text": True, "cache": True}
    )
    assert info["input"] == 1048576 and info["output"] == 65536 and info["context"] is None
    embed = model_info(
        {"name": "models/emb", "supportedGenerationMethods": ["embedContent", "batchEmbedContents"]}
    )
    assert embed["kind"] == "embedding" and not embed["caps"]
    stream = model_info({"name": "models/stream", "supportedGenerationMethods": ["streamGenerateContent"]})
    assert stream["kind"] == "chat" and stream["caps"]["stream"]
    mixed = model_info({"id": "multi", "supported_endpoints": ["/v1/audio/speech", "/v1/chat/completions"]})
    assert mixed["kind"] == "unknown"


def test_provider_flags_negative_claims_and_explicit_effort_levels_only():
    row = model_info(
        {
            "id": "m",
            "mode": "chat",
            "model_info": {"supports_vision": False, "supports_prompt_caching": True},
            "supportsStreaming": True,
            "supports_tool_choice": True,
            "supports_parallel_tool_calls": False,
            "supports_function_calling": "false",
            "architecture": {"modality": "text+image->text"},
            "supports_reasoning_effort": True,
            "supported_reasoning_efforts": ["low", "medium", "high", "xhigh", "low", None],
            "supported_parameters": [
                {"name": "topP", "supported": True},
                {"name": "topK", "supported": False},
            ],
            "capabilities": {
                "file": {"supported": True},
                "audio_output": False,
                "vision": True,
                "custom": True,
            },
        }
    )
    assert row["caps"] == {
        "text": True,
        "vision": False,
        "cache": True,
        "stream": True,
        "tools": True,
        "parallel": False,
        "reasoning": True,
        "file": True,
        "audioOut": False,
    }
    assert row["effort"] == ["low", "medium", "high", "xhigh"] and row["params"] == [
        "reasoning_effort",
        "top_p",
    ]
    denied = model_info(
        {
            "id": "m",
            "supports_reasoning": False,
            "supported_parameters": ["reasoning_effort"],
            "reasoning_efforts": ["low", "high"],
        }
    )
    assert denied["caps"]["reasoning"] is False and denied["effort"] == denied["params"] == []


def test_modality_direction_parameter_descriptors_and_malformed_ancillary_data():
    row = model_info(
        {
            "id": "m",
            "modalities": {"input": ["text", "image", "pdf"], "output": ["audio"]},
            "supported_parameters": [
                {"name": "reasoning_effort", "values": ["none", "low", "high"]},
                {"name": "reasoning", "levels": ["minimal"]},
                None,
                [],
            ],
            "caps": [1, {}, False, "streaming", "unsupported_vendor_field"],
            "extra": {},
        }
    )
    assert row["caps"] == {
        "text": True,
        "vision": True,
        "file": True,
        "audioOut": True,
        "reasoning": True,
        "stream": True,
    }
    assert row["params"] == ["reasoning_effort"] and row["effort"] == ["none", "low", "high"]
    nested = model_info(
        {
            "id": "m",
            "supported_parameters": {
                "reasoning_effort": {"enum": ["low", "high"]},
                "top_p": True,
                "temperature": False,
            },
        }
    )
    assert nested["params"] == ["top_p", "reasoning_effort"] and nested["effort"] == ["low", "high"]


def test_reject_invalid_bounds_identifiers_and_unknown_descriptors():
    for value in (
        None,
        False,
        [],
        0,
        {},
        {"id": ""},
        {"id": "bad\nid"},
        {"id": "bad\u202eid"},
        {"id": {}},
        {"id": "A" * 301},
        {"name": "models/"},
        {"id": " padded "},
    ):
        assert model_info(value) is None
    row = model_info(
        {
            "id": "safe",
            "max_input_tokens": True,
            "max_output_tokens": -1,
            "context_length": "...",
            "top_provider": {"context_length": 2.5, "max_completion_tokens": float("inf")},
            "model_info": {"max_input_tokens": 10**18},
            "supports_stream": "false",
            "architecture": None,
            "supported_parameters": ["unsupported", "", {"name": []}],
            "capabilities": [None, True, {"supported": "yes", "name": "tools"}],
        }
    )
    assert row["context"] is row["input"] is row["output"] is None
    assert not row["caps"] and not row["params"] and not row["effort"]


@pytest.mark.asyncio
async def test_catalogue_uses_exact_unique_ids_with_one_read_and_no_model_call(monkeypatch):
    calls = []

    def guard():
        calls.append("guard")

    async def fake(cfg, key, url, method, guard):
        assert method == "GET" and url == "https://example.test/v1/models"
        guard()
        return {
            "data": [
                {"id": "A", "mode": "chat"},
                {"id": "A", "mode": "rerank"},
                {"id": "a"},
                None,
                {"id": "B", "mode": "embedding", "input_token_limit": 65536},
            ]
        }

    monkeypatch.setattr(protocols, "get_json", fake)
    rows = await protocols.models({"protocol": "chat", "url": "https://example.test/v1"}, "", guard)
    assert [r["id"] for r in rows] == ["A", "a", "B"] and calls == ["guard"]
    assert rows[0]["kind"] == "chat" and rows[2]["input"] == 65536

    async def wrong(*a, **kw):
        return {"data": "unsupported shape"}

    monkeypatch.setattr(protocols, "get_json", wrong)
    with pytest.raises(HTTPException) as e:
        await protocols.models({"protocol": "chat", "url": "https://example.test/v1"}, "", guard)
    assert e.value.status_code == 502
