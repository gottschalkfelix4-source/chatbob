"""Normalize reported catalogue metadata without probing a model or interpreting its name."""

from __future__ import annotations

import re
from itertools import islice


def field(value):
    """Treat common JSON key spellings alike, while leaving the exact model ID alone."""
    if not isinstance(value, str) or not 1 <= len(value) <= 96:
        return ""
    return re.sub("[^a-z0-9]+", "_", re.sub(r"(?<=[a-z0-9])(?=[A-Z])", "_", value).lower()).strip("_")


def fields(value):
    if not isinstance(value, dict):
        return {}
    result = {}
    for k, v in islice(value.items(), 256):
        key = field(k)
        if key in result:
            # Aliases such as maxOutputTokens and max_output_tokens can both
            # occur in gateway metadata. Their order must not widen a limit.
            if type(v) is bool and type(result[key]) is bool:
                v = v and result[key]
            elif x := limit([{key: result[key]}, {key: v}], key):
                v = x
        result[key] = v
    return result


def aliases(rows):
    return {label: name for name, labels in rows.items() for label in [field(name), *labels.split()]}


KINDS = aliases(
    {
        "chat": "chat_completion chat_completions chatcompletions responses conversational generate_content stream_generate_content",
        "embedding": "embeddings text_embedding text_embeddings embed embed_content batch_embed_contents",
        "rerank": "rerankings reranking reranker re_rank",
        "tts": "audio_speech text_to_speech speech text_to_audio",
        "stt": "audio_transcription audio_transcriptions transcription transcriptions speech_to_text audio_to_text",
        "image": "images image_generation images_generations text_to_image",
        "video": "videos video_generation videos_generations text_to_video",
        "audio": "audio_generation audio_generations",
        "realtime": "real_time bidi_generate_content",
    }
)
CAPS = aliases(
    {
        "text": "text_input input_text",
        "stream": "streaming stream_generate_content",
        "vision": "image_input input_image image_url image_understanding",
        "audio": "audio_input input_audio",
        "video": "video_input input_video",
        "file": "file_input input_file pdf_input input_pdf native_file_input",
        "imageOut": "output_image image_output image_generation",
        "audioOut": "output_audio audio_output audio_generation",
        "tools": "tool_calling function_calling function_calls tool_choice",
        "parallel": "parallel_tool_calls parallel_tools parallel_function_calling",
        "structured": "structured_outputs structured_output response_schema json_schema",
        "reasoning": "reasoning_effort thinking reasoning_tokens",
        "cache": "prompt_cache prompt_caching context_caching create_cached_content",
        "realtime": "real_time bidi_generate_content",
    }
)
PARAMS = aliases(
    {
        "temperature": "",
        "top_p": "",
        "top_k": "",
        "seed": "",
        "frequency_penalty": "",
        "presence_penalty": "",
        "stop": "stop_sequences",
        "reasoning_effort": "",
        "response_format": "",
    }
)
LEVELS = {"none", "minimal", "low", "medium", "high", "xhigh", "max", "auto"}
OUTPUT_FIELDS = ("max_tokens", "max_completion_tokens")
INPUTS = {
    "image": "vision",
    "images": "vision",
    "text": "text",
    "audio": "audio",
    "video": "video",
    "file": "file",
    "files": "file",
    "pdf": "file",
    "document": "file",
}
OUTPUTS = {"image": "imageOut", "images": "imageOut", "audio": "audioOut", "text": "text"}


def names(values):
    """Accept name lists, documented flags and supported-parameter descriptors."""
    if isinstance(values, list):
        for v in values[:128]:
            if isinstance(v, str):
                yield field(v), True
            elif isinstance(v, dict):
                entry = fields(v)
                flag = entry.get("supported", True)
                if type(flag) is bool:
                    yield field(entry.get("name") or entry.get("id")), flag
    elif isinstance(values, dict):
        for k, v in fields(values).items():
            if isinstance(v, dict):
                v = fields(v).get("supported")
            if type(v) is bool:
                yield k, v


def limit(sources, keys):
    """Separate input, output and combined limits. A bare max_tokens has ambiguous scope."""
    values = []
    for src in sources:
        for key in keys.split():
            x = src.get(key)
            if isinstance(x, str) and re.fullmatch(r"[0-9]{1,10}", x.strip()):
                x = int(x)
            if type(x) in (float, int) and 0 < x <= 10**9 and x == int(x):
                values.append(int(x))
    return min(values, default=None)


def modality(values, direction, flag):
    if isinstance(values, str):
        values = values[:384].split("+")
    for value, enabled in names(values):
        cap = direction.get(value)
        if cap:
            flag(cap, enabled)


def reported_capabilities(sources, kind, methods):
    caps = {}
    params = {}
    output_fields = {}
    explicit_list = False
    effort = []

    def flag(name, enabled):
        # An explicit negative claim wins when two provider fields disagree.
        if name and type(enabled) is bool:
            caps[name] = enabled and caps.get(name, True)

    def parameter(name, enabled):
        if name in OUTPUT_FIELDS and type(enabled) is bool:
            output_fields[name] = enabled and output_fields.get(name, True)
        if name in PARAMS and type(enabled) is bool:
            normalized = PARAMS[name]
            params[normalized] = enabled and params.get(normalized, True)

    if kind == "chat":
        flag("text", True)
    if kind in ("stt", "tts", "realtime"):
        flag({"stt": "audio", "tts": "audioOut", "realtime": "realtime"}[kind], True)
    for method in sorted(methods):
        flag(CAPS.get(method), True)
    for src in sources:
        for k, v in src.items():
            if k.startswith(("supports_", "support_")):
                name = k.split("_", 1)[1]
                flag(CAPS.get(name), v)
                parameter(name, v)
        for key in ("caps", "capabilities", "features", "supported_features"):
            for name, enabled in names(src.get(key)):
                flag(CAPS.get(name.removeprefix("supports_")), enabled)
        modalities = src.get("modalities")
        modal = fields(modalities)
        for raw in (src.get("input_modalities"), modal.get("input"), modal.get("inputs")):
            modality(raw, INPUTS, flag)
        for raw in (src.get("output_modalities"), modal.get("output"), modal.get("outputs")):
            modality(raw, OUTPUTS, flag)
        if isinstance(modalities, list):
            # A flat list has no output direction. Only explicitly named output fields imply generation.
            for name, enabled in names(modalities):
                flag(INPUTS.get(name) or CAPS.get(name), enabled)
        mode = src.get("modality")
        if isinstance(mode, str) and len(mode) <= 384 and mode.count("->") == 1:
            before, after = mode.split("->")
            modality(before, INPUTS, flag)
            modality(after, OUTPUTS, flag)
        enums = []
        for key in (
            "supported_parameters",
            "supported_params",
            "supported_generation_parameters",
            "parameters",
        ):
            raw = src.get(key)
            if key == "parameters" and not isinstance(raw, list):
                continue
            # A declared, empty list differs from no information at all.
            if isinstance(raw, list) and key != "parameters":
                explicit_list = True
            descriptors = raw[:128] if isinstance(raw, list) else [fields(raw).get("reasoning_effort")]
            for entry in descriptors:
                details = fields(entry)
                if details and (
                    not isinstance(raw, list)
                    or field(details.get("name") or details.get("id")) == "reasoning_effort"
                ):
                    enums.extend([details.get("enum"), details.get("values"), details.get("options")])
            for name, enabled in names(raw):
                parameter(name, enabled)
                if name in (
                    "tools",
                    "tool_choice",
                    "parallel_tool_calls",
                    "function_calling",
                    "structured_outputs",
                    "json_schema",
                    "response_schema",
                    "reasoning",
                    "reasoning_effort",
                    "stream",
                ):
                    flag(CAPS[name], enabled)
        reasoning = fields(src.get("reasoning"))
        choices = (
            [
                src.get(key)
                for key in (
                    "reasoning_efforts",
                    "reasoning_effort",
                    "supported_reasoning_efforts",
                    "supported_reasoning_effort",
                    "reasoning_effort_levels",
                    "reasoning_levels",
                )
            ]
            + [reasoning.get(key) for key in ("efforts", "effort", "supported_efforts", "levels")]
            + enums
        )
        for values in choices:
            for name, enabled in names(values):
                if enabled and name in LEVELS and name not in effort:
                    effort.append(name)
    if effort:
        flag("reasoning", True)
        params.setdefault("reasoning_effort", True)
    if caps.get("reasoning") is False:
        params["reasoning_effort"] = False
        effort = []
    result = {
        "caps": caps,
        "params": [name for name, allowed in params.items() if allowed],
        "effort": effort,
    }
    if explicit_list or result["params"]:
        # A lone supports_seed flag says nothing about temperature. Complete
        # supported_parameters arrays, including empty arrays, are different.
        result["paramsRestricted"] = explicit_list
    if denied := sorted(name for name, allowed in params.items() if not allowed):
        result["deniedParams"] = denied
    if output_fields:
        result["outputFields"] = output_fields
    return result


def model_info(raw: dict) -> dict | None:
    if not isinstance(raw, dict):
        return None
    mid = raw.get("id") or raw.get("model")
    if mid is None and isinstance(raw.get("name"), str):
        mid = raw["name"].removeprefix("models/")
    if (
        not isinstance(mid, str)
        or not 1 <= len(mid) <= 300
        or mid != mid.strip()
        or re.search(r"[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ud800-\udfff]", mid)
    ):
        return None
    src = fields(raw)
    sources = [src] + [fields(src.get(key)) for key in ("model_info", "architecture", "top_provider")]
    bounds = [*sources, fields(src.get("limits")), fields(src.get("token_limits"))]
    methods = {
        name
        for data in sources
        for key in ("supported_generation_methods", "supported_methods", "supported_endpoints")
        for name, enabled in names(data.get(key))
        if enabled
    }
    methods = {k.removeprefix("v1_") for k in methods}
    kind = next(
        (
            KINDS[field(data.get(k))]
            for data in sources
            for k in ("mode", "kind", "model_type", "task", "type")
            if field(data.get(k)) in KINDS
        ),
        None,
    )
    if not kind:
        families = {KINDS[m] for m in methods if m in KINDS}
        kind = next(iter(families)) if len(families) == 1 else "unknown"
    evidence = reported_capabilities(sources, kind, methods)
    return {
        "id": mid,
        "context": limit(
            bounds,
            "context_length context_window max_context_length max_context_tokens max_context_window context_token_limit context_window_size max_model_len",
        ),
        "input": limit(
            bounds,
            "max_input_tokens input_token_limit max_input_token_limit input_tokens_limit max_prompt_tokens max_input_length",
        ),
        "output": limit(
            bounds,
            "max_output_tokens output_token_limit max_output_token_limit output_tokens_limit max_completion_tokens max_output_length",
        ),
        "kind": kind,
        **evidence,
    }


def merge_model_info(first, other):
    """Combine duplicate exact IDs. A later row may narrow an earlier grant, never widen it."""
    for key in ("context", "input", "output"):
        if other.get(key):
            first[key] = min(first.get(key) or other[key], other[key])
    for name, allowed in other.get("caps", {}).items():
        first["caps"][name] = allowed and first["caps"].get(name, True)
    fields_a = first.get("outputFields", {})
    fields_b = other.get("outputFields", {})
    if fields_b:
        # An explicit list of supported output fields narrows the available
        # choices. Two disjoint lists must not cause a speculative request.
        first["outputFields"] = {
            key: fields_a.get(key, not any(fields_a.values()))
            and fields_b.get(key, not any(fields_b.values()))
            for key in fields_a.keys() | fields_b.keys()
        }
    deny = set(first.get("deniedParams", ())) | set(other.get("deniedParams", ()))
    if first.get("paramsRestricted"):
        if other.get("paramsRestricted"):
            first["params"] = [v for v in first["params"] if v in other["params"]]
    elif other.get("paramsRestricted"):
        first["params"] = other["params"].copy()
        first["paramsRestricted"] = True
    elif other["params"]:
        first["params"] = list(dict.fromkeys(first["params"] + other["params"]))
        first["paramsRestricted"] = False
    if first["effort"] and other["effort"]:
        first["effort"] = [v for v in first["effort"] if v in other["effort"]]
        if not first["effort"]:
            first["caps"]["reasoning"] = False
    elif other["effort"]:
        first["effort"] = other["effort"].copy()
    if first["caps"].get("reasoning") is False:
        deny.add("reasoning_effort")
    if deny:
        first["deniedParams"] = sorted(deny)
        first["params"] = [name for name in first["params"] if name not in deny]
    if "reasoning_effort" in deny or (
        first.get("paramsRestricted") and "reasoning_effort" not in first["params"]
    ):
        first["effort"] = []
    if first["kind"] != other["kind"]:
        first["kindConflict"] = True
        # Preserve the first descriptor for display. Conflicting service types
        # must not silently become the default transcription/embedding service.
        if first["kind"] in ("embedding", "rerank", "stt", "tts"):
            first["kind"] = "unknown"
