"""Isolated regional-format checks with one permitted synthetic chat model."""

from tempfile import TemporaryDirectory

from tests.workday import server

if __name__ == "__main__":
    # The workshop model must still fail with a visible provider diagnostic.
    server.ANSWERS = ["The source card contains the local calculation."] * 8
    with TemporaryDirectory(prefix="chatbob-language-") as home:
        server.run(home)
