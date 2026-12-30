from datetime import UTC, datetime

import pytest

from server.db import migrate


@pytest.fixture
def totp_time(monkeypatch):
    """Keep the test authenticator and verifier in one time step across HTTP and password checks."""
    from server import auth

    instant = datetime(2026, 1, 1, 12, 0, 15, tzinfo=UTC)

    class Clock:
        @staticmethod
        def now(tz):
            return instant.astimezone(tz)

    monkeypatch.setattr(auth, "datetime", Clock)
    return instant


@pytest.fixture(autouse=True)
def workspace(tmp_path, monkeypatch):
    monkeypatch.setenv("CHATBOB_DATA", str(tmp_path))
    monkeypatch.delenv("CHATBOB_MASTER_KEY", raising=False)
    monkeypatch.setenv("CHATBOB_SETUP_CODE", "OnlyForTests.2026")
    migrate()
