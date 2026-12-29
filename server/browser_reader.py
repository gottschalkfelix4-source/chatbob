"""Convert public pages into inert reading material and empty local form outlines."""

from __future__ import annotations

import re
from urllib.parse import urljoin, urlsplit

from bs4 import BeautifulSoup
from fastapi import HTTPException

from .db import check
from .research import PRIVATE_QUERY, SENSITIVE, Search, clean_text, domain, public_url

TEXT_BUDGET = 32000
ALLOWED_FIELDS = {"text", "textarea", "search", "url", "number", "date", "time", "checkbox", "select"}
PRIVATE_FIELD = re.compile(
    r"password|passwort|passcode|secret|authentication|passphrase|pin(?:code)?\b|token|otp|"
    r"login|sign.?in|anmeld|credit|kredit|card|cvv|cc-|iban|bank|cookie|csrf|captcha|"
    r"e.?mail|telephone|telefon|signature|unterschrift|user.?name|benutzername|account",
    re.IGNORECASE,
)


def allowed_url(value, targets):
    """Match the exact normalized HTTPS hostname. No wildcards or inherited subdomains."""
    url, host = public_url(value, Search())
    split = urlsplit(url)
    check(
        host in targets and domain(host) == host and split.port is None,
        "Dieses Ziel ist für den Browser nicht freigegeben",
        403,
    )
    return url


def text(node, limit):
    value = clean_text(node.get_text(" ", strip=True), limit)
    return "" if SENSITIVE.search(value) else value


def label_text(node):
    return clean_text(
        " ".join(
            str(s)
            for s in node.find_all(string=True)
            if not s.find_parent(["textarea", "option", "button", "select"])
        ),
        100,
    )


def form_outline(soup, form):
    # Never echo default values, hidden fields, HTML, handlers, credentials or form destinations.
    fields = []
    controls = form.find_all(["input", "select", "textarea"], limit=41)
    if len(controls) > 40 or any(
        item.get("type", "").lower() in ("password", "file")
        or PRIVATE_FIELD.search(item.get("autocomplete", ""))
        for item in controls
    ):
        return []
    for item in controls:
        kind = item.get("type", "text").lower() if item.name == "input" else item.name
        if kind not in ALLOWED_FIELDS or item.has_attr("disabled") or item.has_attr("readonly"):
            continue
        label = item.get("aria-label", "")
        if not label and (key := item.get("id")):
            outer = soup.find("label", attrs={"for": key})
            if outer:
                label = label_text(outer)
        if not label:
            outer = item.find_parent("label")
            if outer:
                label = label_text(outer)
        label = clean_text(label or item.get("name", ""), 100)
        hint = label + " " + item.get("name", "") + " " + item.get("id", "")
        if not label or PRIVATE_FIELD.search(hint) or PRIVATE_QUERY.search(hint) or SENSITIVE.search(hint):
            continue
        options = []
        if kind == "select":
            options = [v for opt in item.find_all("option", limit=20) if (v := text(opt, 80))]
            if not options:
                continue
        fields.append({"type": kind, "label": label, "options": options})
        if len(fields) == 16:
            break
    return fields


def parse(data, mime, encoding, url, targets):
    check(mime in ("text/html", "application/xhtml+xml", "text/plain"), "Format nicht lesbar", 502)
    try:
        # Keep the accepted decoder set small, even for an attacker-controlled Content-Type.
        charset = (encoding or "").lower()
        if charset not in ("utf-8", "iso-8859-1", "windows-1252"):
            charset = "utf-8"
        decoded = data.decode(charset, errors="replace")
        if mime == "text/plain":
            # Plain text gets the same secret filter and bounded excerpt sizes as HTML.
            blocks = []
            lines = decoded[:TEXT_BUDGET].splitlines()
            limited = len(decoded) > TEXT_BUDGET
            for line in lines:
                content = clean_text(line, TEXT_BUDGET)
                if not content or SENSITIVE.search(content):
                    continue
                for start in range(0, len(content), 4000):
                    if len(blocks) == 180:
                        limited = True
                        break
                    blocks.append({"kind": "text", "text": content[start : start + 4000]})
                if len(blocks) == 180:
                    limited = True
                    break
            check(blocks, "Keine lesbaren Inhalte", 502)
            return {
                "title": urlsplit(url).hostname,
                "blocks": blocks,
                "links": [],
                "forms": [],
                "blocked": 0,
                "limited": limited,
            }
        soup = BeautifulSoup(decoded, "html.parser")
        check(len(soup.find_all(True, limit=12001)) <= 12000, "Seite ist zu komplex", 413)
        title = text(soup.title, 150) if soup.title else ""
        for el in soup.select(
            "script, style, noscript, template, iframe, object, embed, svg, math, head, canvas, audio, video, "
            "img, [hidden], [aria-hidden=true]"
        ):
            if el.parent:
                el.decompose()
        forms = []
        for form in soup.find_all("form", limit=4):
            outline = form_outline(soup, form)
            if outline:
                forms.append(outline)
        for tag in soup.find_all(["form", "input", "select", "textarea", "button"]):
            if tag.parent:
                tag.decompose()
        links = {}
        blocked = 0
        # Ignore document base URLs. Links never start a request or trigger navigation.
        for link in soup.find_all("a", href=True, limit=240):
            href = link.get("href", "").strip()
            if not href or href.startswith("#"):
                continue
            try:
                target = allowed_url(urljoin(url, href), targets)
            except (HTTPException, ValueError, UnicodeError):
                blocked += 1
                continue
            if target != url and target not in links:
                links[target] = text(link, 140) or target[:140]
            if len(links) == 60:
                break
        root = soup.find("article") or soup.find("main") or soup
        blocks = []
        left = TEXT_BUDGET
        limited = False
        for el in root.find_all(["h1", "h2", "h3", "h4", "p", "li", "pre", "blockquote", "tr"], limit=300):
            if el.find_parent(["li", "tr", "blockquote"]):
                continue
            value = text(el, 4001)
            if not value:
                continue
            size = min(left, 4000)
            limited |= len(value) > size
            blocks.append(
                {
                    "kind": "heading" if el.name.startswith("h") else "list" if el.name == "li" else "text",
                    "text": value[:size],
                }
            )
            left -= len(value[:size])
            if not left or len(blocks) >= 180:
                limited = True
                break
        if not blocks and (value := text(root, TEXT_BUDGET + 1)):
            limited |= len(value) > TEXT_BUDGET
            blocks.append({"kind": "text", "text": value[:TEXT_BUDGET]})
        check(blocks or links or forms, "Keine lesbaren Inhalte. Aktive Skripte bleiben deaktiviert.", 502)
        return {
            "title": title or urlsplit(url).hostname,
            "blocks": blocks,
            "forms": forms,
            "blocked": blocked,
            "links": [{"url": k, "name": v} for k, v in links.items()],
            "limited": limited,
        }
    except (ValueError, RecursionError, AssertionError, UnicodeError, IndexError):
        raise HTTPException(502, "Seite nicht lesbar") from None
