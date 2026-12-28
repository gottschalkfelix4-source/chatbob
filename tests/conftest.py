import pytest

from server.db import migrate


@pytest.fixture(autouse=True)
def workspace(tmp_path, monkeypatch):
    monkeypatch.setenv("CHATBOB_DATA", str(tmp_path))
    monkeypatch.delenv("CHATBOB_MASTER_KEY", raising=False)
    monkeypatch.setenv("CHATBOB_SETUP_CODE", "OnlyForTests.2026")
    migrate()
