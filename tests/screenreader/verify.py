"""Orca announcements in a throwaway Firefox desktop and a networkless test instance."""

import os
import subprocess
import time
from pathlib import Path

import pyatspi as at
from gi.repository import GLib

LOG = Path("/tmp/orca-debug")
PASSWORD = "Synthetic Chatbob 358!"
FORM = "Fiktives-Museum-321!"


def tree(node, depth=0):
    if node is None or depth > 25:
        return
    yield node
    if node.getRoleName() in (
        "menu bar",
        "tool bar",
        "menu",
        "entry",
        "password text",
        "status bar",
        "text",
    ):
        return
    for child in node:
        yield from tree(child, depth + 1)


def wait(condition, message, timeout=14):
    until = time.monotonic() + timeout
    while time.monotonic() < until:
        ctx = GLib.MainContext.default()
        for _ in range(300):
            if not ctx.iteration(False):
                break
        try:
            obj = condition()
        except (GLib.Error, LookupError, RuntimeError):
            # Controls get replaced after React updates and navigation.
            obj = None
        if obj:
            return obj
        time.sleep(0.25)
    raise AssertionError(message)


def document():
    app = next((x for x in at.Registry.getDesktop(0) if x and x.name == "Firefox"), None)
    return next(
        (x for x in tree(app) if x.getRoleName() == "document web" and x.name.startswith("Chatbob")), None
    )


def lookup(label, roles, focused=False):
    return next(
        (
            x
            for x in tree(document())
            if x.getRoleName() in roles
            and x.name == label
            and (not focused or x.getState().contains(at.STATE_FOCUSED))
        ),
        None,
    )


def keyboard(*args):
    subprocess.run(["xdotool", *args], check=True, timeout=8)
    time.sleep(0.8)


def key(name):
    keyboard("key", "--clearmodifiers", name)


def enter(label, value, secret=False):
    role = "password text" if secret else "entry"
    wait(lambda: lookup(label, [role], True), "Expected focus on " + label)
    keyboard("type", "--clearmodifiers", "--delay", "55", "--", value)


def speech():
    if not LOG.exists():
        return []
    return [
        l.split("SPEECH OUTPUT: ", 1)[1]
        for l in LOG.read_text(errors="replace").splitlines()
        if "SPEECH OUTPUT: " in l
    ]


def announce(text):
    wait(lambda: any(text in s for s in speech()), "Missing Orca output for " + text)
    print("Orca:", text)


def use(label):
    nodes = ("button", "toggle button", "page tab", "radio button")
    n = wait(lambda: lookup(label, nodes), "Missing control " + label)
    assert n.queryAction().doAction(0), label
    time.sleep(0.9)


def main():
    if (
        not __debug__
        or not Path("/.dockerenv").is_file()
        or os.geteuid() != 10001
        or os.getenv("HOME") != "/tmp/user"
        or {p.name for p in Path("/sys/class/net").iterdir()} != {"lo"}
    ):
        raise RuntimeError("Only in the isolated Orca fixture")
    subprocess.run(["dpkg-query", "-W", "orca", "firefox-esr"], check=True)
    announce("Finished loading Chatbob")
    time.sleep(2)
    for _ in range(6):
        key("Tab")
        if any("E-Mail-Adresse" in s for s in speech()):
            break
    announce("E-Mail-Adresse")
    enter("E-Mail-Adresse", "nika@example.test")
    key("Tab")
    announce("Passwort password text")
    enter("Passwort", PASSWORD, True)
    key("Return")
    use("Entdecken")
    use("Browser")
    use("Interaktiv")
    use("museum.example")
    announce("Abruf prüfen")
    use("Einmal abrufen")
    use("Nächstes Feld")
    announce("Text für das gewählte Feld")
    enter("Text für das gewählte Feld", "Nika")
    key("Return")
    use("Nächstes Feld")
    announce("Geschützte Eingabe password text")
    enter("Geschützte Eingabe", FORM, True)
    key("Return")
    use("Enter")
    announce("Übertragung prüfen")
    use("Ablehnen")
    use("Sitzung beenden")
    wait(lambda: lookup("Interaktive Adresse", ["entry"]), "Session did not end")
    assert not any(term in line for line in speech() for term in (FORM, PASSWORD, "Passwort Passwort"))
    print("Orca, Firefox, sign-in, approval and refusal passed.")


if __name__ == "__main__":
    main()
