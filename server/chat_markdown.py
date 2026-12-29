"""Recognise open top-level Markdown fences on a growing chat stream."""

import re

_FENCE = re.compile(r" {0,3}(\x60{3,}|~{3,})([^\r\n]*)")
_BREAK = re.compile(r"[\r\n]")


def _transition(text, start, fence):
    if not (match := _FENCE.match(text, start)):
        return fence
    token, info = match.groups()
    if fence:
        return "" if token.startswith(fence) and not info.strip() else fence
    if token[0] == "~" or "\x60" not in info:
        return token
    return ""


class CodeFence:
    """Commit terminated lines once. An incomplete closer can still turn into code."""

    def __init__(self):
        self._start = self._seen = 0
        self._fence = ""

    def active(self, text):
        # The caller accumulates chunks in one append-only string per generation.
        for br in _BREAK.finditer(text, self._seen):
            self._fence = _transition(text, self._start, self._fence)
            self._start = br.end()
        self._seen = len(text)
        return bool(_transition(text, self._start, self._fence))
