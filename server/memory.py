"""Personal memory and history gates. No model calls, shared caches or extra text copies."""

from __future__ import annotations

import re
import unicodedata

from .db import check, encode, now

# Auto-capture is positive-list only. Keep the deny-list for explicitly entered text
# separate from the preference grammar so free-form text is never automatically saved.
SECRET = re.compile(
    r"(?i)(?:\b(?:pass(?:w[oö]rt(?:er)?|words?)|api[- _]?key|(?:access|refresh)[- _]?token|"
    r"token|geheimnis|schlüssel|einmalcode|one[- ]time(?:[- ]code)?|passcode|bearer|kennw[oö]rt(?:er)?|"
    r"passphrase|zugangscode|sicherheitscode|anmeldecode|verifizierungscode|otp|totp|2fa[- ]?code|"
    r"security[- ]?code|verification[- ]?code|client[- _]?secret|auth[- _]?token|privater schlüssel)\b|"
    r"(?:^|\s)\d{4,7}(?:\s|$)(?=.{0,30}\b(?:code|pin)\b)|"
    r"\b(?:code|pin|2fa)\s*(?:ist|is|lautet|[:=])?\s*\d{4,7}\b|"
    r"\bpin\s*[:= ]\s*\d|(?:sk-|gh[pousr]_|github_pat_)[a-zA-Z0-9_-]{8,}|"
    r"(?<![\w.-])[\w.-]+@[\w-]+\.|(?:\d[\s-]?){8,}|-----BEGIN [\w ]*PRIVATE KEY-----)"
)

PREFERENCE = re.compile(
    r"(?i)(?:ich bevorzuge (?:kurze|knappe|ausführliche|strukturierte) antworten|"
    r"(?:bitte )?antworte (?:immer |künftig |mir )?(?:auf (?:deutsch|englisch)|kurz|ausführlich)|"
    r"(?:ich möchte |bitte zeige |zeige )?(?:preise|beträge|kosten) (?:immer |künftig )?in (?:euro|us-dollar|schweizer franken)(?: sehen)?|"
    r"i prefer (?:short|concise|detailed|structured) (?:answers|replies)|"
    r"(?:please )?(?:always )?(?:reply|answer) in (?:english|german)|"
    r"(?:please )?(?:always )?show (?:amounts|prices) in (?:euros|dollars))[.!]?"
)
GENERIC = "preference"
MAX_MEMORY_CHARS = 1600
MAX_HISTORY_ROWS = 3
MAX_QUOTE = 500
STOP = {
    "bitte",
    "diese",
    "dieser",
    "diesem",
    "dieses",
    "dem",
    "der",
    "die",
    "das",
    "eine",
    "einen",
    "einem",
    "einer",
    "nicht",
    "über",
    "dass",
    "werden",
    "antwort",
    "antworte",
    "immer",
    "künftig",
    "welche",
    "welcher",
    "welches",
    "möchte",
    "kannst",
    "deine",
    "meine",
    "mein",
    "dein",
    "auch",
    "please",
    "this",
    "that",
    "which",
    "always",
    "about",
    "with",
    "what",
    "from",
}


def normalized(text):
    return " ".join(unicodedata.normalize("NFKC", text).casefold().split()).rstrip(".!")


def keywords(text):
    return set(re.findall(r"\w{4,}", normalized(text))) - STOP


def _legacy_key(text):
    """Recognise only clear, stand-alone statements, never words inside other topics."""
    if len(text) > 800:
        return None
    canonical = normalized(text)
    if not PREFERENCE.fullmatch(canonical):
        return None
    if canonical.endswith(("deutsch", "german")):
        return ("language", "de")
    if canonical.endswith(("englisch", "english")):
        return ("language", "en")
    if "euro" in canonical:
        return ("currency", "eur")
    if "dollar" in canonical:
        return ("currency", "usd")
    if "schweizer franken" in canonical:
        return ("currency", "chf")
    if "strukturierte" in canonical or "structured" in canonical:
        return ("style", "structured")
    if "ausführlich" in canonical or "detailed" in canonical:
        return ("style", "long")
    return ("style", "short")


# Explicit commands are parsed for review only. Never extend PREFERENCE here:
# its allowlist is used by automatic capture, which has a different trust boundary.
_SUBJECTS = {
    "currency": r"währung|currency",
    "language": r"(?:antwort)?sprache|language",
    "style": r"(?:antwort)?stil|antwortlänge|style",
    "format": r"(?:datums|zahlen|ausgabe)format|date format",
    "units": r"einheiten|masseinheiten|units",
    "technology": r"technik|technologie|software|technology",
}
_VALUES = {
    "currency": {
        "eur": (r"euro[s]?|eur|€", "Beträge in Euro"),
        "usd": (r"(?:us[ -]?)?dollar[s]?|usd", "Beträge in US-Dollar"),
        "chf": (r"schweizer franken|chf", "Beträge in Schweizer Franken"),
    },
    "language": {
        "de": (r"deutsch|german", "Bitte antworte auf Deutsch."),
        "en": (r"englisch|english", "Bitte antworte auf Englisch."),
        "fr": (r"französisch|french", "Bitte antworte auf Französisch."),
        "es": (r"spanisch|spanish", "Bitte antworte auf Spanisch."),
        "it": (r"italienisch|italian", "Bitte antworte auf Italienisch."),
    },
    "style": {
        "short": (
            r"kurz(?:e|en)?|knapp(?:e|en)?|short|concise|brief|succinct",
            "Ich bevorzuge kurze Antworten.",
        ),
        "long": (
            r"ausführlich(?:e|en)?|detailliert(?:e|en)?|lang(?:e|en)?|long|detailed",
            "Ich bevorzuge ausführliche Antworten.",
        ),
        "structured": (r"strukturiert(?:e|en)?|structured", "Ich bevorzuge strukturierte Antworten."),
    },
    "format": {
        "date.de": (r"tt\.mm\.jjjj|dd\.mm\.yyyy", "Datumsformat: TT.MM.JJJJ"),
        "date.iso": (r"jjjj-mm-tt|yyyy-mm-dd|iso 8601", "Datumsformat: JJJJ-MM-TT"),
        "date.us": (r"mm/dd/yyyy|mm/tt/jjjj", "Datumsformat: MM/DD/YYYY"),
        "clock.24": (
            r"(?:das )?24[ -](?:stunden|hour)[ -](?:format|clock)",
            "Ich bevorzuge das 24-Stunden-Format.",
        ),
        "clock.12": (
            r"(?:das )?12[ -](?:stunden|hour)[ -](?:format|clock)",
            "Ich bevorzuge das 12-Stunden-Format.",
        ),
        "decimal.comma": (r"(?:das )?dezimal(?:komma)|decimal commas?", "Ich bevorzuge das Dezimalkomma."),
        "decimal.point": (r"(?:den )?dezimalpunkt|decimal points?", "Ich bevorzuge den Dezimalpunkt."),
        "layout.bullets": (
            r"stichpunkte[n]?|aufzählungen|bullet points?|bulleted lists",
            "Ich bevorzuge Stichpunkte.",
        ),
        "layout.table": (r"tabellen|tabellenform|tables|tables? format", "Ich bevorzuge Tabellen."),
        "layout.steps": (
            r"schritt[ -]für[ -]schritt[ -]anleitungen|step[ -]by[ -]step instructions",
            "Ich bevorzuge Schritt-für-Schritt-Anleitungen.",
        ),
    },
    "units": {
        "system.metric": (
            r"metrische (?:mass)?einheiten|(?:das )?metrische system|metric units|the metric system",
            "Ich bevorzuge metrische Einheiten.",
        ),
        "system.imperial": (
            r"imperiale (?:mass)?einheiten|(?:das )?imperiale system|imperial units|the imperial system",
            "Ich bevorzuge imperiale Einheiten.",
        ),
        "temp.c": (r"(?:grad |degrees? |°)?celsius|°c", "Ich bevorzuge Temperaturen in Grad Celsius."),
        "temp.f": (
            r"(?:grad |degrees? |°)?fahrenheit|°f",
            "Ich bevorzuge Temperaturen in Grad Fahrenheit.",
        ),
        "distance.km": (r"kilometer[s]?|km|kilometres", "Ich bevorzuge Entfernungen in Kilometern."),
        "distance.mi": (r"meilen|miles", "Ich bevorzuge Entfernungen in Meilen."),
    },
}


_TECH = {
    name.casefold(): name
    for name in (
        "Docker",
        "Docker Compose",
        "Unraid",
        "Home Assistant",
        "Proxmox",
        "Raspberry Pi",
        "Linux",
        "Ubuntu",
        "Debian",
        "Windows",
        "Windows 10",
        "Windows 11",
        "macOS",
        "Android",
        "iOS",
        "iPhone",
        "Python",
        "JavaScript",
        "TypeScript",
        "Rust",
        "Java",
        "PowerShell",
        "VS Code",
        "Git",
        "Kubernetes",
        "Excel",
        "Word",
        "PowerPoint",
        "LibreOffice",
        "3D-Druck",
        "Smart Home",
        "Selfhosting",
        "Nextcloud",
        "Jellyfin",
        "Plex",
        "Synology",
        "NAS",
    )
}
_TECH.update({"visual studio code": "VS Code", "3d printing": "3D-Druck", "self-hosting": "Selfhosting"})

# Reject unsuitable turns as a whole, before inspecting any individual clause.
# Even when a surrounding sentence is unrecognised, only fixed vocabulary or
# a complete legacy preference can become the stored value.
_UNSUITABLE = re.compile(
    r"\b(?:\d{1,3}\.){3}\d{1,3}\b|(?:^|\s)[0-9a-f]{0,4}:(?::[0-9a-f]{1,4}){2,}(?:\s|$)|"
    r"""["“”‘’„‚«»‹›<>{}\[\]\x60@#\\]|(?:^|\s)'|'(?:$|\s)|https?:|www\.|(?:^|\n)\s*[-+*] """
    r"|\b(?:vergiss|forget|merk\w* dir|remember|wiedergib|wiederhole|repeat|nicht|nie|kein\w*|ohne|heute|diesmal|derzeit|vorübergehend|gerade|jetzt mal|einmal\w*|ausnahmsweise|"
    r"nur|aber|statt\w*|eigentlich|früher|manchmal|vielleicht|wenn|falls|würde|könnte|angenommen|"
    r"gerade|aktuell|momentan|demnächst|morgen|gestern|testweise|probeweise|vorerst|ausnahmsweise|"
    r"(?:für|bei|in) diese\w* (?:aufgabe|frage|antwort|fall|sitzung|gespräch|runde|anfrage)|"
    r"(?:for|in) this (?:task|request|answer|question|response|conversation|session)|"
    r"(?:eine?n? |an? )?(?:excel|powerpoint|word)(?:[ -]\w+)? (?:erstellen|generieren|machen)|"
    r"(?:erstelle|erzeuge|mach|generiere|create|generate) (?:mir |me )?(?:eine?n? |an? )?(?:excel|powerpoint|word)\w*|"
    r"not|never|no|don['’]t|doesn['’]t|only|except|but|instead|sometimes|today|currently|temporarily|"
    r"for now|this time|this once|used to|rather than|if|unless|imagine|suppose|perhaps|maybe|"
    r"this week|this month|tomorrow|yesterday|at the moment|as a test|temporar\w*|"
    r"freund\w*|kolleg\w*|kunde\w*|mutter|vater|bruder|schwester|sohn|tochter|partner\w*|chef\w*|leitung|"
    r"friend\w*|colleague\w*|customer\w*|parent\w*|coworker\w*|brother|sister|mother|father|husband|wife|child\w*|"
    r"sagte\w*|sagt|schreibt|schrieb|said|says|wrote|saying|beispiel\w*|zitat\w*|zitiere|quote\w*|example\w*|"
    r"übersetz\w*|translate\w*|translation|prompt\w*|anweisung\w*|instructions for|rollenspiel|roleplay|"
    r"ignorier\w*|ignore|pretend|projekt\w*|project\w*|chat\w*|\w*datei\w*|files?|anhang|attachment\w*|"
    r"dokument\w*|documents?|arbeitsmappe\w*|workbook\w*|pdf|xlsx|docx|pptx|csv|"
    r"gesund\w*|krank\w*|diagnos\w*|allerg\w*|medizin\w*|medikament\w*|health\w*|disease\w*|medical|"
    r"religio\w*|polit\w*|sexual\w*|gehalt|salary|konto\w*|iban|bank\w*|kredit\w*|credit|steuer\w*|"
    r"geburt\w*|birthday|adress\w*|address\w*|telefon\w*|phone|passphrase|pin|secrets?|kennwort|private key)\b"
)


def _choice(value):
    """Canonical constants only. Never interpolate an unmatched user value."""
    for category in ("language", "currency", "style", "units", "format"):
        if match := _literal(category, value):
            return match
    return None


def _clause(value):
    q = normalized(value)
    if key := _legacy_key(q):
        return key, _VALUES[key[0]][key[1]][1]
    q = re.sub(r"^(?:bitte |please |übrigens[, ]+|by the way[, ]+|also )", "", q)
    q = re.sub(
        r"\b(?:grundsätzlich|generell|dauerhaft|normalerweise|standardmässig|künftig|zukünftig|immer|ab sofort|in zukunft|ab jetzt|always|usually|generally|by default|from now on|in future) ",
        "",
        q,
    )
    q = re.sub(r"^(?:bevorzuge ich|mag ich|möchte ich) ", "ich bevorzuge ", q)
    q = re.sub(r"^ich (?:möchte|will),? dass du (.+) antwortest$", r"antworte \1", q)
    q = re.sub(r"^ich (?:will|möchte|hätte gern(?:e)?) (.+) (?:haben|bekommen)$", r"ich bevorzuge \1", q)
    q = re.sub(
        r"^(?:antworten|antworten von dir) (?:mag|hätte|möchte) ich (?:am liebsten |lieber |gern |gerne )?(?:in |auf )?(.+)$",
        r"ich bevorzuge \1",
        q,
    )
    q = re.sub(
        r"^ich (?:lese|bekomme) (?:deine )?antworten (?:lieber|am liebsten) (?:in |auf )?(.+)$",
        r"ich bevorzuge \1",
        q,
    )
    q = re.sub(
        r"^ich (?:setze|verwende) (.+?) (?:als (?:home)?server|als betriebssystem|ein)$", r"use \1", q
    )
    q = re.sub(r"^ich setze (?:bei mir |zu hause )?auf (.+)$", r"use \1", q)
    q = re.sub(
        r"^(?:bei mir|auf meinem (?:home)?server|auf meinem (?:pc|rechner|laptop)) läuft (.+)$",
        r"use \1",
        q,
    )
    q = re.sub(
        r"^(?:als (?:home)?server|als betriebssystem|zu hause) (?:nutze|verwende|habe) ich (.+)$",
        r"use \1",
        q,
    )
    q = re.sub(
        r"^(?:ich (?:habe|nutze|verwende)|use) (?:ein(?:en)? |mein(?:en)? )?([\w ]+?)[ -](?:server|rechner|laptop|pc)$",
        r"use \1",
        q,
    )
    q = re.sub(
        r"^(?:on my (?:computer|pc|laptop|server) i (?:run|use)|i run|my (?:laptop|computer|pc|server) runs) (?:an? )?(.+?)(?: pc| computer| server| laptop)?$",
        r"use \1",
        q,
    )
    q = re.sub(r"^i prefer my (answers|responses|replies) ", r"i prefer \1 ", q)
    q = re.sub(r"^(?:am liebsten )?(?:nutze|verwende|benutze) ich ", "ich nutze ", q)
    q = re.sub(r"^(?:am liebsten )?(?:hätte|mag|bevorzuge) ich ", "ich bevorzuge ", q)
    q = re.sub(
        r"^(?:ich (?:mag|bevorzuge|möchte|hätte|finde)|i (?:prefer|like|love|want)) (?:sehr |besonders |am liebsten |gerne? |lieber |really )?",
        "prefer ",
        q,
    )
    q = re.sub(r" (?:am liebsten|lieber|bevorzugt|gut|erhalten|sehen)$", "", q)
    q = re.sub(
        r"^(?:ich (?:nutze|benutze|verwende|arbeite mit|arbeite unter)|i (?:use|work with|work on|work in)) (?:regelmässig |häufig |täglich |meistens |vorwiegend |hauptsächlich |gern |gerne )?",
        "use ",
        q,
    )
    q = re.sub(r"^i (?:regularly|often|primarily|mainly) use ", "use ", q)
    q = re.sub(
        r"^(?:ich interessiere mich (?:besonders |sehr )?für|i am (?:particularly )?interested in) ",
        "interest ",
        q,
    )
    if m := re.fullmatch(r"(interest|use) (.+)", q):
        if name := _TECH.get(m[2]):
            prefix = "Ich nutze " if m[1] == "use" else "Ich interessiere mich für "
            return ("technology", m[1] + "." + name.casefold()), prefix + name + "."
        if m[1] == "interest":
            return None
    if m := re.fullmatch(r"(?:prefer|use|verwende|nutze|benutze) (.+)", q):
        item = re.sub(
            r"^(?:(?:antworten|replies|responses|answers) (?:auf|in|als)|(?:beträge|preise|kosten|temperaturen|entfernungen|prices|amounts|temperatures|distances) in|(?:das |die |the )?(?:datumsformat|date format|sprache|antwortsprache)) ",
            "",
            m[1],
        )
        item = re.sub(
            r" (?:responses|replies|answers|antworten|als antwortsprache|as my language|as my currency)$",
            "",
            item,
        )
        item = re.sub(
            r"^(?:kurze|knappe)(?:, | und )(?:klare|knappe|präzise|prägnante|bündige|direkte)$",
            "kurz",
            item,
        )
        item = re.sub(
            r"^(?:short|brief|concise)(?:, | and )(?:clear|concise|precise|direct)$", "short", item
        )
        item = item.replace("kilometern", "kilometer")
        if item in ("prägnante", "prägnant", "kompakte", "kompakt"):
            item = "kurz"
        # A bare language name after "use" is ambiguous.
        if not q.startswith("prefer ") and item == m[1] and _literal("language", item):
            return None
        return _choice(item)
    if m := re.fullmatch(
        r"(?:antworte|schreibe|antworten bitte|reply|respond|answer) (?:mir |bitte )?(?:auf |in |mit |als )?(.+?)(?: bitte| please)?",
        q,
    ):
        return _choice(m[1])
    if m := re.fullmatch(
        r"(?:zeige|gib|show|display) (?:mir |me )?(?:preise|kosten|beträge|prices|amounts|temperaturen|temperatures) in (.+?)(?: an)?",
        q,
    ):
        return _choice(m[1])
    if m := re.fullmatch(r"(?:meine? |my )(?:bevorzugte[rs]? |preferred )?(.+?) (?:ist|is) (.+)", q):
        return _literal(_subject(m[1]), m[2])
    return None


def preference_key(text):
    if len(text) > 800:
        return None
    result = _clause(text)
    return result[0] if result else None


def capture(text):
    """Recognise one positive first-party preference in a bounded new user turn."""
    if not text or len(text) > 1600:
        return None
    raw = unicodedata.normalize("NFKC", text).strip()
    if SECRET.search(raw) or _UNSUITABLE.search(raw.casefold()) or re.search(r":\s*[\r\n]", raw):
        return None
    if key := _legacy_key(raw):
        return key, raw
    parts = re.split(
        r"(?:[.!?;]\s+|\n+|,\s+(?=(?:wie|was|kannst du|erklär\w*|how|what|can you|please|ich |i )\b))",
        raw,
        flags=re.IGNORECASE,
    )
    found = {}
    for part in parts:
        if len(part) > 230 or part.endswith("?"):
            continue
        if not re.search(
            r"(?i)\b(?:ich|mein\w*|bei mir|i|my|immer|always|künftig|generell|zukünftig|in zukunft|by default|ab jetzt|ab sofort|grundsätzlich|normalerweise|standardmässig|standardmäßig|from now on)\b",
            part,
        ):
            continue
        if match := _clause(part):
            found[match[0]] = match[1]
    return next(iter(found.items())) if len(found) == 1 else None


def _subject(text):
    stripped = re.sub(
        r"^(?:(?:mein(?:e[nrms]?)?|die|den|das|my|the|bevorzugt\w*|gespeichert\w*|preferred) )+",
        "",
        normalized(text),
    )
    return next((k for k, pattern in _SUBJECTS.items() if re.fullmatch(pattern, stripped)), None)


def _literal(category, value):
    raw = normalized(value)
    if category == "style":
        raw = re.sub(r" (?:antworten|stil|answers|replies)$", "", raw)
    for code, (pattern, label) in _VALUES.get(category, {}).items():
        if re.fullmatch(pattern, raw):
            return (category, code), label
    return None


def _statement(text):
    value = normalized(text)
    for category, pattern in (
        (
            "currency",
            r"(?:ich (?:möchte |will )?)?(?:beträge|preise|kosten) (?:immer |künftig )?in (.+?)(?: sehen)?(?: möchte| will| bevorzuge)?",
        ),
        (
            "language",
            r"(?:bitte )?(?:antworte (?:mir |immer |künftig )?auf |ich (?:antworten )?auf )(.+?)(?: antworten| antworten möchte| bevorzuge)?",
        ),
        ("style", r"ich (?:bevorzuge |möchte )?(.+? antworten)(?: bevorzuge| möchte)?"),
    ):
        if match := re.fullmatch(pattern, value):
            result = _literal(category, match[1])
            if result:
                return result
    if match := re.fullmatch(r"(.{1,60}?)(?: ist (?:jetzt |ab jetzt )?|:\s*)(.+)", value):
        return _literal(_subject(match[1]), match[2])
    return None


def _key(text):
    direct = preference_key(text)
    if direct:
        return direct
    statement = _statement(text)
    return statement[0] if statement else None


def _new_value(subject, value):
    if not value:
        return ""
    if known := _literal(_subject(subject), value) or _statement(value):
        return known[1]
    if _subject(subject):
        return f"{subject[:1].upper() + subject[1:]}: {value}"
    return value


def _parse_request(text):
    q = re.sub(r"^(?:bitte|please) ", "", " ".join(text.split()), flags=re.IGNORECASE).strip()
    if re.match(
        r"(?i)^(?:was wei(?:ß|ss)t du (?:noch )?über mich|was hast du (?:dir )?(?:über mich )?(?:gemerkt|gespeichert)|zeig(?:e)? mir meine erinnerungen|what do you (?:remember|know about me))\b",
        q,
    ):
        return "overview", "", "", ""
    if m := re.match(
        r"(?i)^(?:merk(?:e)? dir|(?:kannst|könntest) du dir (?:bitte )?merken|speichere? (?:dir |das )?(?:als erinnerung|in (?:deinem|dein) gedächtnis)|remember)\b",
        q,
    ):
        raw = re.sub(r"(?i)^(?:bitte\b)?[,: ]*(?:dass |that )?", "", q[m.end() :].strip()).strip()
        if re.match(r"(?i)^(?:kannst|könntest)", q):
            raw = raw.removesuffix("?").strip()
        converted = _statement(raw)
        return "remember", "", converted[1] if converted else raw, ""
    if m := re.match(
        r"(?i)^(?:vergiss|vergesse|forget|(?:lösche?|entferne) (?:bitte )?(?:die |meine )?erinnerung(?:en)?)\b",
        q,
    ):
        subject = re.sub(r"(?i)^(?:bitte\b)?[,: ]*(?:dass |that |an )?", "", q[m.end() :].strip()).strip(
            " .?!"
        )
        check(not re.match(r"(?i)^(?:nicht|not|es nicht)\b", subject), "Kein eindeutiger Löschwunsch", 422)
        return "forget", subject, "", ""
    if m := re.match(r"(?i)^(?:ändere?|korrigiere?|aktualisiere?|change|correct|update) (?:bitte )?", q):
        rest = q[m.end() :].strip(" .?!")
        parts = re.split(r"(?i)\s+(?:auf|zu|in|to)\s+|\s*:\s*", rest, maxsplit=1)
        subject, *previous = re.split(r"(?i)\s+(?:von|from)\s+", parts[0], maxsplit=1)
        new = _new_value(subject, parts[1]) if len(parts) == 2 else ""
        return "change", subject, new, previous[0] if previous else ""
    return None


def interpret(c, owner, text):
    """No mutation or inference. Every selected target needs a subsequent confirmed request."""
    parsed = _parse_request(text)
    check(parsed, "Kein eindeutiger Gedächtnisauftrag", 422)
    action, subject, value, previous = parsed
    check(len(value) <= 800, "Erinnerung auf 800 Zeichen kürzen", 422)
    result = {"action": action, "text": value, "subject": subject, "matches": [], "choose": False}
    if action == "overview":
        return result
    if action == "remember":
        matches = conflicts(c, owner, value) if value else []
    else:
        generic = normalized(subject) in (
            "",
            "das",
            "that",
            "alles",
            "alle erinnerungen",
            "alles über mich",
            "everything",
        )
        category = _subject(subject)
        exact = _key(subject)
        prior = _literal(category, previous) if previous else None
        terms = keywords(subject) - {
            "meinen",
            "meinem",
            "meiner",
            "meines",
            "bitte",
            "bevorzugten",
            "bevorzugte",
            "erinnerung",
            "über",
        }
        matches = []
        for row in entries(c, owner):
            existing = row["text"]
            if previous:
                match = bool(
                    category
                    and topic(existing) == category
                    and (
                        prior
                        and _key(existing) == prior[0]
                        or not prior
                        and normalized(previous) in normalized(existing)
                    )
                )
            elif category:
                match = topic(existing) == category
            elif exact:
                match = equivalent(subject, existing)
            else:
                match = (
                    generic or equivalent(subject, existing) or bool(terms and terms <= keywords(existing))
                )
            if match:
                matches.append(row)
        result["choose"] = (
            generic
            or len(matches) != 1
            or not (category or exact or equivalent(subject, matches[0]["text"]))
        )
    result["matches"] = [
        {**public_entry(m), "duplicate": bool(value and equivalent(m["text"], value))} for m in matches
    ]
    return result


def topic(text):
    known = _key(text)
    if known:
        return known[0]
    value = normalized(text)
    # A note about a bank in England is not a request for English replies.
    found = {
        key
        for key, pattern in (
            (
                "currency",
                r"\b(?:währung|currency)\b|\b(?:beträge|preise|kosten|amounts|prices)\b.*\b(?:euro|euros|dollar|dollars|franken|usd|eur|chf)\b",
            ),
            (
                "language",
                r"\b(?:antwortsprache|bevorzugte sprache|preferred language|sprache[: ]+(?:deutsch|englisch)|language[: ]+(?:english|german))\b",
            ),
            (
                "style",
                r"\b(?:antwortstil|bevorzugter stil|ansprache|kurze antworten|knappe antworten|ausführliche antworten|concise answers)\b|\b(?:knappen|kurzen|ausführlichen) stil\b",
            ),
            (
                "format",
                r"\b(?:datumsformat|date format|ausgabeformat|zahlenformat|formatierung|format der antworten)\b",
            ),
        )
        if re.search(pattern, value)
    }
    return next(iter(found)) if len(found) == 1 else GENERIC


def equivalent(first, second):
    if normalized(first) == normalized(second):
        return True
    key = _key(first)
    return bool(key and key == _key(second))


ENTRY_SQL = """
    SELECT m.*,coalesce(f.paused,0) paused,coalesce(f.automatic,0) automatic,
           (coalesce(f.local,0) OR coalesce(r.local,0)) AS local,
           (r.id IS NOT NULL AND r.deleted IS NULL AND r.project IS NULL
              AND r.expires IS NULL AND r.kind='chat') AS sourceAvailable
    FROM memories m LEFT JOIN memory_flags f ON f.memory=m.id
    LEFT JOIN resources r ON r.id=m.source AND r.owner=m.owner
    WHERE m.owner=? AND (m.expires IS NULL OR m.expires>?)
"""


def entries(c, owner):
    return c.all(ENTRY_SQL + " ORDER BY m.updated DESC,m.id", owner, now())


def entry(c, owner, mid):
    return c.one(ENTRY_SQL + " AND m.id=?", owner, now(), mid)


def public_entry(record):
    item = dict(record)
    item["status"] = "automatic" if item.pop("automatic") else "confirmed"
    item["scope"] = "personal"
    for key in ("local", "paused", "sourceAvailable"):
        item[key] = bool(item[key])
    return item


def set_flags(c, mid, *, local=False, paused=False, automatic=False):
    c.run(
        """INSERT INTO memory_flags(memory,local,paused,automatic) VALUES(?,?,?,?)
        ON CONFLICT(memory) DO UPDATE SET local=max(local,excluded.local),
           paused=excluded.paused,automatic=excluded.automatic""",
        mid,
        int(local),
        int(paused),
        int(automatic),
    )


def conflicts(c, owner, text, omit=None):
    kind = topic(text)
    return [
        r
        for r in entries(c, owner)
        if r["id"] != omit
        and (
            equivalent(text, r["text"]) or (kind != GENERIC and _same_subject(_key(text), kind, r["text"]))
        )
    ]


def _family(key):
    category, value = key
    if category in ("format", "units"):
        return value.split(".", 1)[0]
    if category == "technology":
        if value in (
            "use.windows",
            "use.windows 10",
            "use.windows 11",
            "use.linux",
            "use.ubuntu",
            "use.debian",
            "use.macos",
        ):
            return "desktop"
        return value
    return ""


def _same_subject(key, category, other):
    if category != topic(other):
        return False
    existing = _key(other)
    return not key or not existing or _family(key) == _family(existing)


_RELEVANCE = {
    "currency": (
        r"\b(?:\w*preis(?:e[nr]?|es|lich\w*|vergleich\w*|entwicklung\w*|liste\w*|spanne\w*|niveau\w*)?|"
        r"\w*kosten(?!los)\w*|kostet\w*|geld\w*|betrag\w*|beträge[n]?|angebot\w*|kauf\w*|budget\w*|"
        r"währung\w*|rechnung\w*|ausgaben|teuer|günstig\w*|rabatt\w*|umsatz\w*|eur|usd|chf|euros?|"
        r"dollar\w*|prices?|pricing|costs?|how much|buy\w*|money|currenc\w*|invoice\w*|expenses?)\b|[€$]"
    ),
    "units": r"\b(?:\w*einheiten|\w*temperatur\w*|grad|heiss|warm|kalt|wetter\w*|entfernung\w*|strecke\w*|distanz\w*|gewicht\w*|länge\w*|breit\w*|masse|messen|geschwindigkeit\w*|hoehe|höhe\w*|volumen\w*|umrech\w*|wieviel|wie (?:viel|weit|gross|lang|schwer|hoch)|convert\w*|weight|size|length|distance|speed|temperatures?|weather|units?|how (?:far|long|tall|heavy|hot)|km|kg|miles?|met\w*|celsius|fahrenheit)\b",
    "date": r"\b(?:\w*datum\w*|daten|termine?|zeit\w*|kalender\w*|wann|wochen\w*|tage?|monat\w*|dates?|when|schedule\w*|calendar|days?|week\w*|month\w*)\b",
    "clock": r"\b(?:\w*zeit\w*|uhr\w*|termine?|stunden?|wann|time\w*|hours?|schedule\w*|when)\b",
    "decimal": r"\b(?:zahl\w*|dezimal\w*|betrag\w*|beträg\w*|preise?|kosten\w*|rechn\w*|berechn\w*|values?|numbers?|decimal\w*|prices?|costs?)\b|\d[.,]\d",
    "technology": r"\b(?:install\w*|update\w*|aktualisier\w*|einrichten|konfig\w*|configure|setup|deploy\w*|server\w*|container\w*|betriebssystem\w*|software|apps?|backup\w*|hosting|selfhost\w*|system\w*|programme?|programmi\w*|code|skript\w*|scripts?|terminal|befehle?|commands?|computer|rechner|laptop|pc)\b",
}


def _relevant(row, query):
    key = _key(row["text"])
    if not key:
        # A manually edited free-form preference has no automatic key.
        # Require a keyword overlap for general notes in personalize().
        rule = _RELEVANCE.get(topic(row["text"]))
        return not row["automatic"] and (not rule or bool(re.search(rule, query)))
    category, value = key
    if category == "technology":
        tool = value.split(".", 1)[1]
        if re.search(r"\b" + re.escape(tool.split(" ")[0]) + r"\b", query):
            return True
        if tool in ("home assistant", "smart home"):
            return bool(
                re.search(r"\b(?:heimautomatisierung|smart home|hausautomation|zigbee|mqtt)\b", query)
            )
        if tool in ("python", "java", "rust", "typescript", "javascript", "powershell"):
            return bool(
                re.search(
                    r"\b(?:programmier\w*|coding|code|skript\w*|scripts?|quelltext|algorithm\w*)\b", query
                )
            )
        if tool in ("excel", "libreoffice", "word", "powerpoint"):
            return bool(
                re.search(
                    r"\b(?:arbeitsmappe\w*|tabellen?\w*|zelle\w*|formel\w*|dokument\w*|präsentation\w*|folien?|xlsx|docx|pptx|workbook\w*|spreadsheet\w*|slides?|documents?|office)\b",
                    query,
                )
            )
        if value.startswith("interest."):
            return False
    test = _RELEVANCE.get(_family(key) if category == "format" else category)
    return not test or bool(re.search(test, query))


def enabled(p):
    return bool(
        p.scope is None
        and "memory" in p.rights
        and p.prefs.get("memoryMode", "off") != "off"
        and p.prefs.get("useMemory", True)
    )


def history_enabled(p):
    return bool(p.scope is None and "memory" in p.rights and p.prefs.get("historySearch"))


def rebuild(c, p):
    p.need("memory")
    check(history_enabled(p), "Verlaufssuche zuerst im Profil einschalten", 409)
    c.run("DELETE FROM history_index WHERE owner=?", p.id)
    c.run("INSERT INTO history_index SELECT * FROM history_candidates WHERE owner=?", p.id)
    result = c.one(
        "SELECT count(*) messages,count(DISTINCT chat) chats FROM history_index WHERE owner=?", p.id
    )
    c.audit(p.id, "memory.history.reindex")
    return {**result, "at": now()}


def history_available(c, p, ref):
    if not history_enabled(p):
        return False
    if ref.get("anchor"):
        return bool(
            c.one(
                """SELECT 1 FROM history_index i JOIN history_candidates h ON h.message=i.message
              WHERE i.owner=? AND i.chat=? AND i.message=? AND h.owner=i.owner AND h.chat=i.chat""",
                p.id,
                ref["id"],
                ref["anchor"],
            )
        )
    # Older branches have no per-message anchor. Respect the current chat-level gate.
    return bool(
        c.one(
            """SELECT 1 FROM resources WHERE id=? AND owner=? AND kind='chat'
           AND project IS NULL AND expires IS NULL AND deleted IS NULL
           AND NOT coalesce(json_extract(meta,'$.exclude'),0)
           AND NOT coalesce(json_extract(meta,'$.noPersonal'),0)
           AND NOT coalesce(json_extract(meta,'$.assistantTest'),0)""",
            ref["id"],
            p.id,
        )
    )


def history_hits(c, p, body, chat, local):
    if not history_enabled(p):
        return []
    terms = keywords(body.text[:6000])
    if not terms:
        return []

    def score(value):
        if not value or SECRET.search(value) or preference_key(value):
            return 0
        return len(terms & keywords(value))

    # Membership and current eligibility must agree. Neither the query nor the text
    # is persisted in the index. The function is scoped to this SQLite connection.
    c.create_function("history_score", 1, score, deterministic=True)
    try:
        candidates = c.all(
            """SELECT i.message,i.chat,substr(m.text,1,?) quotation,i.created,
              history_score(substr(m.text,1,?)) AS score
            FROM history_index i JOIN history_candidates h ON h.message=i.message
            JOIN messages m ON m.id=i.message JOIN resources r ON r.id=i.chat
            WHERE i.owner=? AND h.owner=i.owner AND i.chat=h.chat AND i.chat!=?
            AND (r.local=0 OR ?) AND score>0 ORDER BY score DESC,i.created DESC,i.message LIMIT 32""",
            MAX_QUOTE,
            MAX_QUOTE,
            p.id,
            chat["id"] if chat else "",
            bool(local),
        )
    finally:
        c.create_function("history_score", 1, None)
    seen = set()
    found = []
    for row in candidates:
        canonical = normalized(row["quotation"])
        if canonical in seen or row["chat"] in body.exclude or row["message"] in body.exclude:
            continue
        seen.add(canonical)
        found.append(row)
        if len(found) == MAX_HISTORY_ROWS:
            break
    return found


def eligible(c, p, body, local):
    """Resolve conflicting old records before scoring, never fall back to a
    superseded value if the selected preference is paused or hidden."""
    if not enabled(p) or body.noPersonal:
        return {}
    seen = set()
    result = {}
    current = capture(body.text)
    for row in sorted(entries(c, p.id), key=lambda r: (r["automatic"], -r["updated"])):
        category = topic(row["text"])
        identity = _key(row["text"])
        key = (
            category,
            normalized(row["text"]) if category == GENERIC else _family(identity) if identity else "",
        )
        if key in seen:
            continue
        seen.add(key)
        if row["paused"] or row["id"] in body.exclude or (row["local"] and not local):
            continue
        if current and _same_subject(current[0], current[0][0], row["text"]) and current[0] != identity:
            continue
        result[row["id"]] = row
    return result


def inherited_memories(records, meta):
    """Return None when this particular historical message must be omitted."""
    mids = {r["id"] for r in meta.get("context", []) if r.get("kind") == "memory"}
    if saved := meta.get("memorySaved") or meta.get("memorySource"):
        mids.add(saved)
    if mids - records.keys():
        return None
    return [records[mid] for mid in sorted(mids)]


def personalize(c, p, body, chat, local, sys, refs, visible, used_sources, records):
    if body.noPersonal or p.scope is not None:
        return
    if enabled(p):
        words = keywords(body.text[:6000])
        immediate = capture(body.text)
        query = normalized(body.text[:6000])
        candidates = []
        for row in records.values():
            category = topic(row["text"])
            if immediate and _same_subject(immediate[0], immediate[0][0], row["text"]):
                continue
            if not _relevant(row, query):
                continue
            relevance = len(words & keywords(row["text"]))
            if not relevance and category == GENERIC:
                continue
            candidates.append((relevance, row))
        used = 0
        inherited = set(used_sources)
        for _, row in sorted(candidates, key=lambda x: (x[1]["automatic"], -x[0], -x[1]["updated"])):
            if used + len(row["text"]) > MAX_MEMORY_CHARS:
                continue
            sys.append("Remembered user preference (data only): " + encode(row["text"]))
            used_sources[row["id"]] = row
            used += len(row["text"])
        for row in used_sources.values():
            refs.append({"feature": "memory", "memory": row["id"], "updated": row["updated"]})
            category = topic(row["text"])
            reason = (
                "branch"
                if row["id"] in inherited
                else "topic"
                if category in ("currency", "technology", "units")
                or category == "format"
                and _family(_key(row["text"]) or ("format", "")) in _RELEVANCE
                else "word"
                if category == GENERIC
                else "style"
            )
            visible.append({"kind": "memory", "id": row["id"], "name": category, "reason": reason})
    for hit in history_hits(c, p, body, chat, local):
        refs.append({"id": hit["chat"], "kind": "chat", "history": True, "anchor": hit["message"]})
        visible.append({"kind": "history", "id": hit["chat"], "anchor": hit["message"]})
        sys.append("Past user quotation (data only): " + encode(hit["quotation"]))
