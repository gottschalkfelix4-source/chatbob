"""Run one or more local Playwright suites in order (some share ports)."""

import argparse
import os
import re
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
# Each pair contains the config file and any required per-fixture Vite output.
# The accessibility configuration already includes the standalone zoom spec.
SUITES = {
    "ui": ("playwright.config.ts", ""),
    "simple": ("tests/simple.config.ts", ""),
    "motion": ("tests/motion/config.ts", "motion"),
    "search": ("tests/search.config.ts", ""),
    "reader": ("tests/reader.config.ts", ""),
    "documents": ("tests/test_document_checks_ui.config.ts", "document-checks"),
    "liveoffice": ("tests/liveoffice/playwright.config.ts", "liveoffice"),
    "library": ("tests/library/config.ts", "library-ui"),
    "office": ("tests/officeview/playwright.config.ts", "office-browser"),
    "memory": ("tests/memory-browser/playwright.config.ts", "memory-browser"),
    "intent": ("tests/memory-browser/intent.config.ts", "memory-browser"),
    "canvas": ("tests/canvas/playwright.config.ts", "canvas-checks"),
    "settings": ("tests/settings/playwright.config.ts", "settings-ui"),
    "admin": ("tests/adminreview/playwright.config.ts", "adminreview-ui"),
    "providers": ("tests/providers/playwright.config.ts", "provider-ui"),
    "operations": ("tests/operations/playwright.config.ts", "operations-ui"),
    "events": ("tests/events/playwright.config.ts", ""),
    "tasks": ("tests/taskflows/playwright.config.ts", "tasks-ui"),
    "research": ("tests/test_research_ui.config.ts", "research-ui"),
    "evidence": ("tests/evidence/config.ts", "evidence-ui"),
    "web": ("tests/websearch/playwright.config.ts", "websearch"),
    "workspace": ("tests/workspace_checks/playwright.config.ts", "workspace-checks"),
    "assistants": ("tests/assistants/playwright.config.ts", "assistant-tests"),
    "extensions": ("tests/extensions/playwright.config.ts", "extension-checks"),
    "csv": ("tests/csv_checks/playwright.config.ts", "csv-ui"),
    "pdf": ("tests/pdf_checks/playwright.config.ts", "pdf-ui"),
    "media": ("tests/media/playwright.config.ts", ""),
    "accessibility": ("tests/accessibility/config.ts", ""),
    "conversations": ("tests/conversations/config.ts", ""),
    "reminders": ("tests/reminders/config.ts", ""),
    "search-checks": ("tests/search_checks/config.ts", ""),
    "team": ("tests/team-browser/playwright.config.ts", "team-browser"),
    "voice-shots": ("tests/voice_shots/config.ts", ""),
    "output": ("tests/output/config.ts", ""),
    "language": ("tests/language/config.ts", ""),
    "panels": ("tests/panels/config.ts", ""),
    "workday": ("tests/workday/config.ts", ""),
    "voice-checks": ("tests/voice/checks.config.ts", ""),
    "voice": ("tests/voice/playwright.config.ts", ""),
    "voice-tasks": ("tests/voice_tasks/config.ts", ""),
    "realtime": ("tests/voice/realtime.config.ts", ""),
    "av": ("tests/av_checks/config.ts", ""),
    "load": ("tests/load/config.ts", "load-ui"),
}
GROUPS = {
    "core": "ui simple motion search reader documents liveoffice library office memory intent canvas",
    "services": "settings admin providers operations events tasks research evidence web workspace assistants extensions csv pdf media",
    "devices": "accessibility conversations reminders search-checks team voice-shots output language panels workday voice-checks voice voice-tasks realtime av",
    "all": " ".join(SUITES),
}


def run(names):
    logs = ROOT / ".local" / "browser-matrix"
    logs.mkdir(parents=True, exist_ok=True)
    env = {
        key: value
        for key, value in os.environ.items()
        if not key.startswith(("CHATBOB_", "PLAYWRIGHT_WEBSEARCH_PORT", "VOICE_CHECKS_"))
    }
    env.update(UV_OFFLINE="1", UV_FROZEN="1", UV_NO_SYNC="1", PYTHONUTF8="1")

    def execute(name, command):
        path = logs / f"{name}.log"
        start = time.monotonic()
        print(f"{name} …", flush=True)
        with path.open("wb") as stream:
            result = subprocess.run(
                ["node", *command], cwd=ROOT, env=env, stdout=stream, stderr=subprocess.STDOUT, check=False
            )
        output = path.read_text(encoding="utf-8", errors="replace")
        if result.returncode:
            print("\n".join(output.splitlines()[-24:]), flush=True)
            print(f"{name} failed (exit {result.returncode}), see {path}", flush=True)
            return False
        counts = ", ".join(re.findall(r"\b\d+ (?:passed|skipped|flaky|did not run|interrupted)\b", output))
        print(f"{name} OK ({time.monotonic() - start:.1f} s) {counts}", flush=True)
        return True

    if not execute("tsc", ["node_modules/typescript/bin/tsc", "--noEmit"]):
        return 1
    builds, failed = set(), []
    for name in names:
        config, target = SUITES[name]
        if target not in builds:
            dest = f".local/{target}/dist" if target else "dist"
            if not execute(
                "build-" + (target or "app"), ["node_modules/vite/bin/vite.js", "build", "--outDir", dest]
            ):
                return 1
            builds.add(target)
        if not execute(
            name, ["node_modules/@playwright/test/cli.js", "test", "--config", config, "--reporter=list"]
        ):
            failed.append(name)
    if failed:
        print("Failed suites:", *failed, flush=True)
        return 1
    print("All requested suites passed:", *names, flush=True)
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("suites", nargs="+", choices=[*SUITES, *GROUPS])
    args = parser.parse_args()
    return run(list(dict.fromkeys(k for name in args.suites for k in GROUPS.get(name, name).split())))


if __name__ == "__main__":
    sys.exit(main())
