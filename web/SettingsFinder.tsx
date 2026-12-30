import { useRef, useState } from "react";
import { ChevronRight, Search } from "lucide-react";
import { Find, Icon, Modal } from "./ui";
import { t } from "./api";
import { useHub } from "./state";
import { matchesSetting } from "./SettingsState";
import "./Settings.css";

type Location = [
  section: string,
  key: string,
  de: string,
  en: string,
  terms?: string,
  right?: string,
];

const personal: Location[] = [
  ["profile", "name", "Anzeigename", "Display name", "Profil Konto Account"],
  [
    "profile",
    "theme",
    "Darstellung",
    "Appearance",
    "Design System Hell Dunkel Dark Light Theme Farbschema Nachtmodus",
  ],
  [
    "profile",
    "lang",
    "Bedienoberfläche",
    "Interface language",
    "Sprache UI English Deutsch Englisch",
  ],
  [
    "profile",
    "locale",
    "Zahlen und Datum",
    "Numbers and dates",
    "Format Region locale Tausender Dezimal Dezimaltrennzeichen Swiss Schweiz",
  ],
  [
    "profile",
    "zone",
    "Zeitzone",
    "Time zone",
    "Ortszeit timezone Sommerzeit Uhrzeit",
  ],
  [
    "profile",
    "units",
    "Einheiten",
    "Units",
    "Metrisch imperial Masseinheiten metric",
  ],
  [
    "profile",
    "startOfWeek",
    "Wochenbeginn",
    "Week starts on",
    "Montag Sonntag Kalender monday sunday",
  ],
  [
    "profile",
    "greet",
    "Begrüßung im neuen Chat",
    "New chat greeting",
    "Start Willkommen",
  ],
  [
    "profile",
    "ctrlEnter",
    "Mit Strg + Enter senden",
    "Send with Ctrl + Enter",
    "Tastatur Tastenkürzel Shortcut keyboard return",
  ],
  [
    "profile",
    "autoOpen",
    "KI-Entwürfe und erstellte Dateien automatisch öffnen",
    "Open AI drafts and generated files automatically",
    "Upload Vorschau Live Entwurf preview draft Dokumente Anhang",
  ],
  [
    "answers",
    "model",
    "Standardmodell",
    "Default model",
    "Provider KI Anbieter Gruppe Vererbung group inheritance",
  ],
  [
    "answers",
    "mode",
    "Antwortmodus",
    "Response mode",
    "Schnell Lernen Schreiben Recherche Nachdenken fast deep research learn write",
  ],
  [
    "answers",
    "params",
    "Modellparameter",
    "Model parameters",
    "temperature reasoning Aufwand Denkaufwand Temperatur",
  ],
  [
    "answers",
    "web",
    "Websuche",
    "Web search",
    "Webseiten Internet Quellen online Werkzeug Tool",
  ],
  [
    "answers",
    "answerLanguage",
    "Antwortsprache",
    "Reply language",
    "KI Sprache Deutsch English",
  ],
  [
    "answers",
    "instructions",
    "Persönliche Anweisungen",
    "Personal instructions",
    "Personalisierung Verhalten Stil Prompts Custom",
  ],
  [
    "voice",
    "microphone",
    "Mikrofon",
    "Microphone",
    "Gerät Audio Device Eingang input",
  ],
  [
    "voice",
    "speechLang",
    "Spracherkennung",
    "Speech recognition",
    "STT Transkription Diktat Sprache",
  ],
  [
    "voice",
    "voice",
    "Stimme",
    "Voice",
    "Audio Sprachausgabe Hörprobe TTS Vorlesen",
  ],
  ["voice", "speed", "Sprechtempo", "Speed", "Geschwindigkeit Ausgabe TTS"],
  [
    "voice",
    "threshold",
    "Mikrofonschwelle",
    "Microphone threshold",
    "Empfindlichkeit sensitivity",
  ],
  [
    "voice",
    "silence",
    "Pause bis Satzende",
    "Pause until end of sentence",
    "Stille silence",
  ],
  ["voice", "push", "Sprechtaste", "Push-to-talk", "Freisprechen"],
  [
    "voice",
    "voiceReview",
    "Sprachtext vor dem Senden prüfen",
    "Review transcript before sending",
    "Transkript korrigieren Spracheingabe correction voice",
  ],
  [
    "voice",
    "voicePreview",
    "Live-Untertitel",
    "Live captions",
    "Teilaufnahmen",
  ],
  [
    "memory",
    "",
    "Erinnerungen und Verlaufssuche",
    "Memories and history search",
    "Vergessen Vorlieben automatisch frühere Chats Historie Personalisierung",
  ],
  [
    "notifications",
    "channels",
    "Zustellwege",
    "Delivery channels",
    "Browser Push E-Mail Aufgaben Erinnerungen Alerts Nachrichten",
  ],
  [
    "personal",
    "",
    "Persönliche Integrationen",
    "Personal integrations",
    "API Schlüssel Modelle Anbieter Provider eigener Endpunkt",
  ],
  [
    "security",
    "devices",
    "Verbundene Geräte",
    "Connected devices",
    "Browser Anmeldung Sitzungen Sessions Abmelden",
  ],
  [
    "security",
    "password",
    "Passwort ändern",
    "Change password",
    "Kennwort login",
  ],
  [
    "security",
    "mfa",
    "Zwei-Faktor-Anmeldung",
    "Two-factor sign-in",
    "TOTP 2FA MFA Ersatzcodes Authenticator",
  ],
  [
    "security",
    "",
    "Anmeldekonto verknüpfen",
    "Link sign-in account",
    "SSO OIDC Identität",
  ],
  [
    "security",
    "api",
    "Persönliche API-Schlüssel",
    "Personal API keys",
    "Zugriff Token",
    "api",
  ],
  [
    "privacy",
    "export",
    "Persönliche Daten exportieren",
    "Export personal data",
    "Datenexport ZIP Aktivität Verlauf Aufgabenläufe activity records history",
    "export",
  ],
  [
    "privacy",
    "",
    "Unterhaltungen importieren",
    "Import conversations",
    "Chat Import",
    "upload",
  ],
  [
    "privacy",
    "drafts",
    "Entwürfe löschen",
    "Delete drafts",
    "Aufbewahrung Daten entfernen",
  ],
];

const administration: Location[] = [
  [
    "connections",
    "",
    "Anbieter und Modelle",
    "Providers and models",
    "Modellpreise API Adresse Protokoll Schlüssel Zeitlimit Verbindungstest model prices timeout connection key",
  ],
  [
    "status",
    "",
    "Dienststatus und Kapazität",
    "Service health and capacity",
    "CPU RAM Speicherplatz Fehlerquote Wartezeiten Latenz Festplatte memory disk latency errors queue",
  ],
  [
    "users",
    "",
    "Konten und Zugriff",
    "Accounts and access",
    "Benutzer Einladung Kontingent Gruppe Passwort Anmeldung CSV Import Export Sperren Übergabe Löschung quota invite login transfer",
  ],
  [
    "groups",
    "",
    "Gruppenrechte und Prioritäten",
    "Group permissions and priorities",
    "Vererbung Standardmodell Gruppenlimits Modellfreigabe Kontingent quota default model",
  ],
  [
    "services",
    "",
    "Suche und Wissen",
    "Search and knowledge",
    "Websuche Internet Index Embedding Reranking Dokumente",
  ],
  [
    "services",
    "",
    "Sprache und Medien",
    "Speech and media",
    "STT TTS Sprachchat Bilder Audio Video image generation",
  ],
  [
    "rules",
    "name",
    "Name des Arbeitsbereichs",
    "Workspace name",
    "Instanz Organisation",
  ],
  [
    "rules",
    "registration",
    "Registrierung",
    "Registration",
    "Einladung Freigabe Zulassung invitation",
  ],
  [
    "rules",
    "internal",
    "Interne Endpunkte",
    "Internal endpoints",
    "Netzwerk Lokale Ziele Verbindungen",
  ],
  [
    "rules",
    "code",
    "Code-Dienst",
    "Code service",
    "Python JavaScript Sandbox Werkzeuge Tools",
  ],
  [
    "rules",
    "public",
    "Öffentliche Textlinks",
    "Public text links",
    "Freigabe Teilen Sharing HTTPS",
  ],
  [
    "rules",
    "trash",
    "Aufbewahrung in Tagen",
    "Retention in days",
    "Papierkorb Entwürfe Vorschläge Audit Benachrichtigungen Suchindizes Löschvorschau Zuletzt geöffnet drafts proposals trash notifications indexes cleanup recent",
  ],
  [
    "usage",
    "",
    "Verbrauch und Kosten",
    "Usage and costs",
    "Token Kontingente Zeitraum Reservierungen Modelle Budget quota reservations",
  ],
  [
    "jobs",
    "",
    "Aufträge und Warteschlange",
    "Jobs and queue",
    "Wartende laufende fehlgeschlagene Anfragen requests errors",
  ],
  [
    "audit",
    "",
    "Sicherheitsereignisse",
    "Security events",
    "Protokoll Supportcode Diagnose Aktionen logs",
  ],
  [
    "backups",
    "",
    "Sicherung und Wiederherstellung",
    "Backups and restore",
    "Prüfung Aktualisierung Recovery Updates",
  ],
  [
    "sso",
    "",
    "Zentrale Anmeldung",
    "Single sign-on",
    "Identitätsanbieter OIDC SSO Verknüpfungen identity provider links",
  ],
];

export default function SettingsFinder({
  tabs,
  change,
  admin = false,
}: {
  tabs: Record<string, string>;
  change: (tab: string) => boolean | void;
  admin?: boolean;
}) {
  const h = useHub();
  const [open, show] = useState(false),
    [query, search] = useState("");
  const leaving = useRef(false);
  const scope = useRef<HTMLSpanElement>(null);
  const results = (admin ? administration : personal).filter(
    ([tab, key, de, en, terms, right]) =>
      tabs[tab] &&
      (!right || h.can(right)) &&
      (right !== "upload" || h.can("chat")) &&
      !(tab === "security" && !key && !h.boot.oidc) &&
      matchesSetting(query, tabs[tab], de, en, terms || ""),
  );
  function choose([tab, key]: Location) {
    if (change(tab) === false) return;
    leaving.current = true;
    show(false);
    requestAnimationFrame(() => {
      const view = scope.current?.closest(".page");
      if (!view) return;
      const target =
        key && view.querySelector<HTMLElement>('[data-setting="' + key + '"]');
      const fallback = view.querySelector<HTMLElement>(
        '.tabs [aria-pressed="true"]',
      );
      if (!target) {
        fallback?.focus();
        fallback?.scrollIntoView({ block: "nearest", inline: "nearest" });
        return;
      }
      if (target instanceof HTMLDetailsElement) target.open = true;
      const focus = target.matches("input,select,button,textarea")
        ? target
        : target.querySelector<HTMLElement>(
            "input,select,textarea,summary,button",
          );
      if (focus && !focus.matches(":disabled"))
        focus.focus({ preventScroll: true });
      else {
        target.tabIndex = -1;
        target.focus({ preventScroll: true });
      }
      target.scrollIntoView({ block: "center", inline: "nearest" });
    });
  }
  const title = t("Einstellungen suchen", "Search settings");
  return (
    <span ref={scope} className="settingsSearchButton">
      <Icon
        label={title}
        onClick={() => {
          leaving.current = false;
          search("");
          show(true);
        }}
      >
        <Search />
      </Icon>
      {open && (
        <Modal
          title={title}
          close={() => show(false)}
          restoreFocus={() => !leaving.current}
          size="medium"
        >
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              if (results[0]) choose(results[0]);
            }}
          >
            <Find
              value={query}
              onChange={search}
              placeholder={
                admin
                  ? t("Verwaltung durchsuchen", "Search administration")
                  : t(
                      "Persönliche Einstellungen durchsuchen",
                      "Search personal settings",
                    )
              }
              autoFocus
            />
            <div className="choiceList scroll settingsResultList">
              {results.map((item, i) => (
                <button
                  type="button"
                  className="quiet"
                  key={item[0] + item[2]}
                  onClick={() => choose(item)}
                >
                  <span>
                    <small>{tabs[item[0]]}</small>
                    {t(item[2], item[3])}
                  </span>
                  {i === 0 && query && <kbd aria-hidden="true">↵</kbd>}
                  <ChevronRight aria-hidden="true" />
                </button>
              ))}
              {!results.length && (
                <p role="status">
                  {t(
                    "Keine passende Einstellung gefunden.",
                    "No matching settings.",
                  )}
                </p>
              )}
            </div>
          </form>
        </Modal>
      )}
    </span>
  );
}
