"""Opt-in native Office checks against new, synthetic, read-only API downloads."""

import argparse
import os
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from server.db import migrate

from . import fixtures, test_documents
from .helpers import start
from .independent import generated_workbook, selected_samples


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("app", choices=["Excel", "Word", "PowerPoint"])
    app = parser.parse_args().app
    if os.name != "nt":
        parser.error("This test uses the Windows desktop applications.")
    script = Path(__file__).with_suffix(".ps1").resolve()
    with TemporaryDirectory(prefix="chatbob-desktop-") as directory:
        root = Path(directory).resolve()
        source, exports = root / "synthetic", root / "downloads"
        exports.mkdir()
        # Do not open files already present in the checkout or a user profile.
        with (
            patch.object(fixtures, "DIR", source),
            patch.object(test_documents, "DIR", source),
            patch.dict(
                os.environ, CHATBOB_DATA=str(root / "data"), CHATBOB_SETUP_CODE="office-local-test-45"
            ),
        ):
            fixtures.generate()
            migrate()
            with start() as client:
                selected_samples(client, exports)
                if app == "Excel":
                    generated_workbook(client, exports)
        original = {p: p.read_bytes() for p in exports.iterdir()}
        subprocess.run(
            [
                "powershell.exe",
                "-NoProfile",
                "-NonInteractive",
                "-STA",
                "-File",
                str(script),
                "-App",
                app,
                "-Root",
                str(exports),
            ],
            check=True,
            timeout=120,
        )
        assert all(p.read_bytes() == data for p, data in original.items())
        print(f"{app}: all input files are unchanged.")


if __name__ == "__main__":
    main()
