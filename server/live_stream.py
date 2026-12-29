"""One coalescing, disposable Office preview per running job."""

import asyncio
import logging
import sqlite3

from fastapi import HTTPException

from .db import db

# Same lifetime and process as chat.workers. Nothing here enters history, exports or backups.
_views: dict[str, dict] = {}


def current_view(jid):
    return _views.get(jid)


class DraftStream:
    def __init__(self, jid, verify, person, formats, ref=None, fill=None, *, request=""):
        self.jid = jid
        self.verify = verify
        self.person = person
        self.formats = formats
        self.ref = ref
        self.fill = fill
        self.request = request
        self.pending = None
        self.task = None

    def offer(self, text):
        # Keep at most one conversion and the most recent pending prefix. A slow
        # workbook must never hold up receiving the rest of the model stream.
        self.pending = text
        if not self.task or self.task.done():
            self.task = asyncio.create_task(self._run())

    def _render(self, text, final):
        from . import live_office

        if self.ref:
            return live_office.edit(self.person, self.ref, text, self.fill, final=final)
        return live_office.creation(text, self.formats, final=final, request=self.request)

    async def _update(self, text, final=False):
        with db() as c:
            self.verify(c, self.jid)
        try:
            view = await asyncio.to_thread(self._render, text, final)
        except Exception as exc:  # noqa: BLE001 - isolate optional renderers from the file job
            # Preview is optional. Only the canonical final validator can approve an edit.
            logging.getLogger(__name__).warning("Office preview unavailable (%s)", type(exc).__name__)
            view = None
        if view == current_view(self.jid):
            return
        with db(True) as c:
            self.verify(c, self.jid)
            if view:
                _views[self.jid] = view
            else:
                _views.pop(self.jid, None)
            # Notify existing SSE consumers, including when the provider is paused.
            c.run("UPDATE messages SET seq=seq+1 WHERE id=?", self.jid)

    async def _run(self):
        try:
            while self.pending is not None:
                text, self.pending = self.pending, None
                await self._update(text)
                await asyncio.sleep(0.23 if self.ref else 0.12)
        except (HTTPException, sqlite3.Error):
            # Stops and revocation also end the main job through its own guard.
            _views.pop(self.jid, None)

    async def finish(self, text):
        self.pending = None
        if self.task:
            self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)
        if not self.ref:
            await self._update(text, final=True)

    def close(self):
        if self.task:
            self.task.cancel()
        self.pending = None
        _views.pop(self.jid, None)
