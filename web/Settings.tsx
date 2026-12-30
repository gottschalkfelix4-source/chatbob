import { type ReactNode, useEffect, useState } from "react";
import {
  Laptop,
  Trash2,
  ExternalLink,
  RotateCcw,
  Volume2,
  KeyRound,
  Plus,
  Lock,
  ShieldCheck,
  Download,
  LogOut,
} from "lucide-react";
import {
  type Obj,
  ApiError,
  t,
  date,
  lang,
  patch,
  post,
  del,
  good,
  run,
  useData,
  invalidate,
  save,
  url,
  call,
} from "./api";
import { Icon, CheckBox, Field, Action, Modal, Issue, Busy } from "./ui";
import { useHub } from "./state";
import ActivityExport from "./ActivityExport";
import { Page } from "./Page";
import SettingsFinder from "./SettingsFinder";
import {
  type Changes,
  editPreference,
  modelDefault,
  profilePatch,
  previewPreferences,
  resetPreferences,
} from "./SettingsState";
import TaskChannels from "./TaskChannels";
import { OidcIdentity } from "./Oidc";
import { Memory } from "./Personal";
import { Connections } from "./Connections";
import { ApiForm, ApiSummary } from "./ApiScope";
import ImportChats from "./Import";
import { chosenMicrophone, saveMicrophone } from "./microphone";

function Security() {
  const h = useHub(),
    sessions = useData<Obj[]>("sessions"),
    [second, show] = useState<Obj>(),
    [api, key] = useState<Obj>();
  return (
    <div className="stack wide">
      <div className="subheading" data-setting="devices">
        <h2>{t("Anmeldung und Geräte", "Sign-in and devices")}</h2>
        <Action
          onRun={async () => {
            if (
              confirm(t("Von allen Geräten abmelden?", "Sign out everywhere?"))
            ) {
              await del("sessions/all");
              h.logout();
            }
          }}
        >
          <LogOut />
          {t("Alle abmelden", "Sign out all")}
        </Action>
      </div>
      <div className="dataList">
        {sessions.data?.map((s) => (
          <div className="entry" key={s.id}>
            {s.kind === "api" ? <KeyRound /> : <Laptop />}
            <div className="entryName">
              <strong>
                {s.kind === "api"
                  ? s.device
                  : s.device.includes("Firefox")
                    ? "Firefox"
                    : s.device.includes("Edg/")
                      ? "Edge"
                      : s.device.includes("Chrome")
                        ? "Chromium"
                        : s.device.includes("Safari")
                          ? "Safari"
                          : "Browser"}{" "}
                {s.current && " · " + t("Dieses Gerät", "This device")}
              </strong>
              <small>
                {date(s.created)} – {date(s.expires)}
              </small>
              {s.kind === "api" && <ApiSummary session={s} />}
            </div>
            {!s.current && (
              <Action
                onRun={async () => {
                  await del("sessions/" + s.id);
                  await invalidate("sessions");
                }}
              >
                {s.kind === "api"
                  ? t("Widerrufen", "Revoke")
                  : t("Beenden", "Revoke")}
              </Action>
            )}
          </div>
        ))}
      </div>
      <OidcIdentity />
      <details className="expand" data-setting="password">
        <summary>{t("Passwort ändern", "Change password")}</summary>
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            run(async () => {
              await post(
                "security/password",
                Object.fromEntries(new FormData(form)),
              );
              form.reset();
              await invalidate("sessions");
              good(t("Passwort geändert", "Password changed"));
            });
          }}
        >
          <Field
            label={t(
              "Neues Passwort (mindestens 12 Zeichen)",
              "New password (at least 12 characters)",
            )}
          >
            <input
              name="password"
              autoComplete="new-password"
              type="password"
              minLength={12}
              required
            />
          </Field>
          <button>
            {t(
              "Speichern und andere Sitzungen beenden",
              "Save and revoke other sessions",
            )}
          </button>
        </form>
      </details>
      <div className="subheading" data-setting="mfa">
        <h3>{t("Zwei-Faktor-Anmeldung", "Two-factor sign-in")}</h3>
        {h.user.mfa ? (
          <Action
            onRun={async () => {
              if (
                confirm(t("Zweiten Faktor entfernen?", "Remove second factor?"))
              ) {
                await post("security/disable");
                await invalidate("boot");
              }
            }}
          >
            {t("Deaktivieren", "Disable")}
          </Action>
        ) : (
          <Action onRun={async () => show(await post("security/prepare"))}>
            <ShieldCheck />
            {t("Einrichten", "Set up")}
          </Action>
        )}
      </div>
      {h.can("api") && h.can("chat") && (
        <div className="subheading" data-setting="api">
          <h3>{t("Persönliche API-Schlüssel", "Personal API keys")}</h3>
          <button
            onClick={() =>
              key({
                models: [],
                name: "API",
                days: 7,
                actions: ["chat"],
                localOnly: false,
                revisions: {},
              })
            }
          >
            <Plus />
            {t("Erstellen", "Create")}
          </button>
        </div>
      )}
      {second && (
        <Modal
          title={t("Zweiter Faktor", "Second factor")}
          close={() => show(undefined)}
        >
          {second.codes ? (
            <div className="stack">
              <p>
                {t(
                  "Ersatzcodes jetzt sicher aufbewahren. Jeder Code funktioniert einmal.",
                  "Store these recovery codes securely now. Each works once.",
                )}
              </p>
              <pre>{second.codes.join("\n")}</pre>
              <button onClick={() => show(undefined)}>
                {t("Gesichert", "Saved")}
              </button>
            </div>
          ) : (
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault();
                const code = new FormData(e.currentTarget).get("otp");
                run(async () => {
                  show(await post("security/enable", { otp: code }));
                  await invalidate("boot", "sessions");
                });
              }}
            >
              <p>
                {t(
                  "Diesen Einrichtungsschlüssel in deiner TOTP-App eintragen.",
                  "Enter this setup key in your TOTP app.",
                )}
              </p>
              <code className="route">{second.secret}</code>
              <Field label={t("Sechsstelliger Code", "Six-digit code")}>
                <input
                  name="otp"
                  required
                  autoComplete="one-time-code"
                  inputMode="numeric"
                />
              </Field>
              <button className="primary">{t("Aktivieren", "Enable")}</button>
            </form>
          )}
        </Modal>
      )}
      {api && (
        <Modal
          title={t("API-Zugang", "API access")}
          close={() => key(undefined)}
        >
          {api.token ? (
            <div className="stack">
              <p>
                {t(
                  "Einmalige Anzeige. Nur für diese Instanz.",
                  "Shown once. Valid only on this instance.",
                )}
              </p>
              <code className="route">{api.token}</code>
              <small>{url("v1/")}</small>
              <small>
                {t(
                  "Diesen Schlüssel nur an die angezeigte Chatbob-Adresse senden. GET /scope prüft seine wirksamen Rechte.",
                  "Use this key only with the Chatbob address shown above. GET /scope checks current permissions.",
                )}
              </small>
              <button onClick={() => key(undefined)}>
                {t("Gesichert", "Saved")}
              </button>
            </div>
          ) : (
            <ApiForm
              api={api}
              change={key}
              submit={async () => {
                key(await post("security/api", api));
                await invalidate("sessions");
              }}
            />
          )}
        </Modal>
      )}
    </div>
  );
}
type DraftEditor = {
  tab: string;
  changes: Changes;
  edit: (edits: Changes) => void;
};

function SettingsForm({ tab, changes, edit }: DraftEditor) {
  const h = useHub(),
    prefs = h.user.prefs;
  const [busy, wait] = useState(false);
  const [error, issue] = useState<unknown>();
  const savedMicrophone = tab === "voice" ? chosenMicrophone(h.user.id) : "";
  const { microphone: localMic, ...remote } = changes;
  const microphone = localMic ? String(localMic.next || "") : savedMicrophone;
  const d = previewPreferences(prefs, remote);
  const modified = Object.keys(changes).length > 0;
  const defaults = modelDefault(h.user, h.catalog.models, d);
  const groupParams = h.user.groups.find((g) => g.provides?.includes("params"));
  const search = h.catalog.services.search;
  const builtin = search?.builtin;
  const webDefault = builtin ? "auto" : "off";
  const canSearch = h.can("web") && !!search;
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const voice = h.catalog.services.tts;
  function update(key: string, value: unknown) {
    issue(undefined);
    edit(
      editPreference(
        changes,
        key === "microphone" ? { microphone: savedMicrophone || null } : prefs,
        key,
        value,
      ),
    );
  }
  function restore() {
    issue(undefined);
    const edits = resetPreferences(changes, prefs, tab);
    edit(
      tab === "voice"
        ? editPreference(
            edits,
            { microphone: savedMicrophone || null },
            "microphone",
            null,
          )
        : edits,
    );
  }
  const action = (
    key: string,
    label: string,
    content: ReactNode,
    source?: string,
  ) => {
    const has = key === "microphone" ? !!microphone : Object.hasOwn(d, key);
    return (
      <div
        key={key}
        className={"settingControl" + (changes[key] ? " modified" : "")}
        data-setting={key}
      >
        <div className="settingInput">
          {content}
          {source && <small className="settingOrigin">{source}</small>}
        </div>
        {key !== "name" && has && (
          <Icon
            label={
              t("Vorgabe wiederherstellen", "Restore default") + " · " + label
            }
            onClick={() => update(key, null)}
          >
            <RotateCcw />
          </Icon>
        )}
      </div>
    );
  };
  const choose = (
    key: string,
    label: string,
    options: Obj,
    initial: string,
    source?: string,
    disabled = false,
  ) => {
    const value = d[key] ?? initial;
    return action(
      key,
      label,
      <Field label={label}>
        <select
          value={value}
          onChange={(e) => update(key, e.target.value || null)}
          disabled={disabled}
        >
          {!Object.hasOwn(options, value) && (
            <option disabled value={value}>
              {t(
                "Gespeicherte Wahl nicht verfügbar",
                "Saved choice unavailable",
              )}
            </option>
          )}
          {Object.entries(options).map(([v, n]) => (
            <option key={v} value={v}>
              {n}
            </option>
          ))}
        </select>
      </Field>,
      source,
    );
  };
  const toggle = (key: string, label: string, fallback = false) =>
    action(
      key,
      label,
      <CheckBox
        label={label}
        value={d[key] ?? fallback}
        onChange={(v) => update(key, v)}
      />,
    );
  const params = defaults.effective?.params || {};
  const inherited = h.user.defaults.params || {};
  const modelOrigin = defaults.preferred
    ? t("Persönliche Auswahl", "Personal selection")
    : defaults.inherited
      ? t("Geerbt von ", "Inherited from ") +
        (defaults.group?.name || t("Gruppe", "Group"))
      : defaults.effective
        ? t("Erstes verfügbares Modell", "First available model")
        : t("Kein freigegebenes Modell", "No available model");
  const formatExample = () => {
    try {
      const region = d.locale || d.lang || lang;
      const formatter = new Intl.DateTimeFormat(region, {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: d.zone || zone,
      });
      return (
        new Intl.NumberFormat(region).format(12345.67) +
        " · " +
        formatter.format(new Date())
      );
    } catch {
      return t(
        "Zahlenformat und Zeitzone prüfen",
        "Check number format and time zone",
      );
    }
  };
  async function submit() {
    if (!modified || busy) return;
    const external = changes.model && defaults.effective?.external;
    const sendsSearch =
      (changes.web && (d.web ?? webDefault) !== "off") ||
      (changes.mode && d.mode === "research");
    if (
      (external || sendsSearch) &&
      !confirm(
        [
          t(
            "Diese Vorgabe kann Inhalte an externe Dienste senden.",
            "This default may send content to external services.",
          ),
          external
            ? defaults.effective?.provider + " · " + defaults.effective?.target
            : "",
          sendsSearch
            ? t(
                "Recherche oder Websuche kann Suchbegriffe und Seitenadressen übertragen.",
                "Research or web search can transmit search terms and page addresses.",
              )
            : "",
          t("Vorgabe speichern?", "Save this default?"),
        ]
          .filter(Boolean)
          .join("\n"),
      )
    )
      return;
    wait(true);
    issue(undefined);
    try {
      if (Object.keys(remote).length) {
        await patch("profile", profilePatch(remote));
        await invalidate("boot");
      }
      if (localMic) {
        try {
          saveMicrophone(h.user.id, microphone);
        } catch {
          edit({ microphone: localMic });
          throw Error(
            t(
              "Dieses Gerät konnte die Mikrofonwahl nicht speichern. Prüfe den Browserspeicher.",
              "This device could not save the selected microphone. Check browser storage.",
            ),
          );
        }
      }
      edit({});
      good(t("Einstellungen gespeichert", "Settings saved"));
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        await invalidate("boot");
        issue(
          t(
            "Der gespeicherte Wert hat sich inzwischen geändert. Verwirf deine Änderungen, um den aktuellen Stand zu sehen.",
            "The saved value has changed. Discard these edits to see the current settings.",
          ),
        );
      } else issue(e);
    } finally {
      wait(false);
    }
  }
  const [devices, list] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    if (tab !== "voice" || !navigator.mediaDevices?.enumerateDevices) return;
    let live = true;
    const refresh = async () => {
      try {
        const found = await navigator.mediaDevices.enumerateDevices();
        if (live)
          list(
            found.filter(
              (x) =>
                x.kind === "audioinput" &&
                x.deviceId &&
                x.deviceId !== "default",
            ),
          );
      } catch {
        if (live) list([]);
      }
    };
    void refresh();
    navigator.mediaDevices.addEventListener?.("devicechange", refresh);
    return () => {
      live = false;
      navigator.mediaDevices.removeEventListener?.("devicechange", refresh);
    };
  }, [tab]);
  const [sample] = useState(() => ({ cancel: () => {} }));
  useEffect(() => {
    if (tab !== "voice") return;
    const stop = () => sample.cancel();
    const hidden = () => {
      if (document.hidden) stop();
    };
    window.addEventListener("bob:hangup", stop);
    window.addEventListener("pagehide", stop);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      stop();
      window.removeEventListener("bob:hangup", stop);
      window.removeEventListener("pagehide", stop);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [tab, h.local, voice?.connection, voice?.rev, voice?.model, sample]);
  const play = async () => {
    if (!voice || (voice.external && h.local)) return;
    sample.cancel();
    const ctrl = new AbortController(),
      audio = new Audio();
    let url = "";
    const stop = () => {
      ctrl.abort();
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      if (url) URL.revokeObjectURL(url);
    };
    sample.cancel = stop;
    try {
      const english =
        d.speechLang === "en" || (d.speechLang !== "de" && lang === "en");
      const blob = await call<Blob>(
        "voice/tts",
        "POST",
        {
          text: english
            ? "Hello, this is a voice sample."
            : "Guten Tag, dies ist eine Hörprobe.",
          voice: d.voice,
          speed: d.speed,
          consent: true,
          local: h.local,
          connection: voice.connection,
          connectionRev: voice.rev,
          model: voice.model,
        },
        ctrl.signal,
        true,
      );
      if (ctrl.signal.aborted) return;
      url = URL.createObjectURL(blob);
      audio.onended = stop;
      audio.onerror = stop;
      audio.src = url;
      await audio.play();
    } catch (e) {
      if (!ctrl.signal.aborted) {
        stop();
        throw e;
      }
    }
  };
  return (
    <form
      className="settingsForm stack"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <fieldset disabled={busy} className="stack wide">
        {tab === "profile" && (
          <>
            <div className="stack tight">
              <h2>{t("Profil und Darstellung", "Profile and appearance")}</h2>
              <div className="cols">
                {action(
                  "name",
                  t("Anzeigename", "Display name"),
                  <Field label={t("Anzeigename", "Display name")}>
                    <input
                      required
                      maxLength={100}
                      pattern={".*\\S.*"}
                      autoComplete="nickname"
                      value={d.name ?? h.user.name}
                      onChange={(e) => update("name", e.target.value)}
                    />
                  </Field>,
                )}
                {choose(
                  "theme",
                  t("Darstellung", "Appearance"),
                  {
                    system: "System",
                    light: t("Hell", "Light"),
                    dark: t("Dunkel", "Dark"),
                  },
                  "system",
                  !d.theme || d.theme === "system"
                    ? t("Wie auf diesem Gerät", "Matches this device")
                    : undefined,
                )}
                {choose(
                  "lang",
                  t("Bedienoberfläche", "Interface"),
                  {
                    "": t("Wie bei der Anmeldung", "Match sign-in"),
                    de: "Deutsch",
                    en: "English",
                  },
                  "",
                )}
                {choose(
                  "locale",
                  t("Zahlen und Datum", "Numbers and dates"),
                  {
                    "": t("Wie Bedienoberfläche", "Match interface"),
                    "de-DE": "Deutsch (DE)",
                    "de-CH": "Deutsch (CH)",
                    "de-AT": "Deutsch (AT)",
                    "en-US": "English (US)",
                    "en-GB": "English (GB)",
                  },
                  "",
                )}
                {choose(
                  "zone",
                  t("Zeitzone", "Time zone"),
                  {
                    "": t("Gerät", "Device") + " · " + zone,
                    ...Object.fromEntries(
                      ["UTC", ...Intl.supportedValuesOf("timeZone")].map(
                        (z) => [z, z],
                      ),
                    ),
                  },
                  "",
                )}
                {choose(
                  "startOfWeek",
                  t("Wochenbeginn", "Week starts on"),
                  {
                    monday: t("Montag", "Monday"),
                    sunday: t("Sonntag", "Sunday"),
                  },
                  "monday",
                )}
                {choose(
                  "units",
                  t("Einheiten", "Units"),
                  {
                    "": t("Keine Vorgabe", "No preference"),
                    metric: t("Metrisch", "Metric"),
                    imperial: t("Imperial", "Imperial"),
                  },
                  "",
                )}
                <div className="settingsExample">
                  <small>{t("Vorschau", "Preview")}</small>
                  <span>{formatExample()}</span>
                </div>
              </div>
            </div>
            <div className="stack tight">
              <h3>{t("Bedienung", "Controls")}</h3>
              {toggle(
                "greet",
                t(
                  "Begrüßung im neuen Chat anzeigen",
                  "Show greeting in a new chat",
                ),
                true,
              )}
              {toggle(
                "ctrlEnter",
                t("Mit Strg + Enter senden", "Send with Ctrl + Enter"),
              )}
              {toggle(
                "autoOpen",
                t(
                  "KI-Entwürfe und erstellte Dateien automatisch öffnen",
                  "Open AI drafts and generated files automatically",
                ),
                true,
              )}
            </div>
          </>
        )}
        {tab === "answers" && (
          <>
            <div className="stack tight">
              <h2>{t("Modelle und Werkzeuge", "Models and tools")}</h2>
              <small>
                {t(
                  "Vorgaben für neue Chats. Eine bestehende Auswahl, Projektvorgaben und lokale Einschränkungen bleiben erhalten.",
                  "Defaults for new chats. Current selections, project defaults and local-only restrictions still apply.",
                )}
              </small>
              {choose(
                "model",
                t("Standardmodell", "Default model"),
                {
                  "": t(
                    "Gruppenstandard oder erstes verfügbares Modell",
                    "Group default or first available model",
                  ),
                  ...Object.fromEntries(
                    h.catalog.models.map((m) => [
                      m.id,
                      m.name +
                        " · " +
                        m.provider +
                        " · " +
                        (m.external
                          ? t("Extern", "External")
                          : t("Lokal", "Local")),
                    ]),
                  ),
                },
                "",
                modelOrigin,
              )}
              {defaults.effective && (
                <div className="settingsTarget">
                  {defaults.effective.external ? (
                    <ExternalLink aria-hidden="true" />
                  ) : (
                    <Lock aria-hidden="true" />
                  )}
                  <span>
                    <b>{defaults.effective.name}</b> ·{" "}
                    {defaults.effective.provider} ·{" "}
                    {defaults.effective.external
                      ? t("Extern", "External")
                      : t("Lokal", "Local")}
                    <small>{defaults.effective.target}</small>
                  </span>
                </div>
              )}
              {d.model && !defaults.preferred && (
                <small role="status">
                  {t(
                    "Deine Auswahl ist nicht mehr verfügbar. Die angezeigte Ersatzwahl gilt, bis du ein anderes Modell auswählst.",
                    "Your choice is unavailable. The displayed fallback applies until you select a different model.",
                  )}
                </small>
              )}
              {!d.model && h.user.defaults.model && !defaults.inherited && (
                <small>
                  {t(
                    "Das Gruppenmodell ist für dieses Konto nicht verfügbar.",
                    "The group model is unavailable for this account.",
                  )}
                </small>
              )}
              <div className="cols">
                {choose(
                  "mode",
                  t("Antwortmodus", "Response mode"),
                  {
                    auto: "Auto",
                    fast: t("Schnell", "Fast"),
                    deep: t("Gründlich", "Thorough"),
                    ...(h.can("research")
                      ? { research: t("Recherche", "Research") }
                      : {}),
                    learn: t("Lernen", "Learn"),
                    write: t("Schreiben", "Write"),
                  },
                  "auto",
                )}
                {choose(
                  "web",
                  t("Websuche", "Web search"),
                  {
                    "":
                      t("Vorgabe", "Default") +
                      " · " +
                      (builtin
                        ? t("Automatisch", "Automatic")
                        : t("Aus", "Off")),
                    off: t("Aus", "Off"),
                    auto: t("Automatisch", "Automatic"),
                    always: t("Immer", "Always"),
                  },
                  "",
                  !h.can("web")
                    ? t(
                        "Gesperrt · Webrecht fehlt",
                        "Locked · web permission required",
                      )
                    : !search
                      ? t(
                          "Gesperrt · kein Suchdienst",
                          "Locked · no search service",
                        )
                      : t(
                          "Bei lokaler Beschränkung bleibt die Suche aus.",
                          "Web search stays off in local-only chats.",
                        ),
                  !canSearch,
                )}
              </div>
              {canSearch && (
                <small>
                  {t(
                    "Automatisch sucht bei passenden Fragen im Internet. „Immer“ übergibt Suchbegriffe bei jeder geeigneten Nachricht.",
                    "Automatic searches the web for relevant questions. Always sends search terms for each eligible message.",
                  )}
                </small>
              )}
              {action(
                "params",
                t("Modellparameter", "Model parameters"),
                <details className="expand">
                  <summary>{t("Modellparameter", "Model parameters")}</summary>
                  <small>
                    {t(
                      "Ausgangspunkt vor Modus und Einstellungen im Chat. Nur für freigegebene Parameter.",
                      "Base values before mode and chat settings. Only supported parameters apply.",
                    )}
                  </small>
                  {Object.keys(params).length ? (
                    <dl className="settingsParams">
                      {Object.entries(params).map(([k, v]) => (
                        <div key={k}>
                          <dt>{k}</dt>
                          <dd>
                            {String(d.params?.[k] ?? inherited[k] ?? v)} ·{" "}
                            {d.params?.[k] != null
                              ? t("Persönlich", "Personal")
                              : inherited[k] != null
                                ? t("Gruppe", "Group") +
                                  " " +
                                  (groupParams?.name || "")
                                : t("Modell", "Model")}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  ) : (
                    <small>
                      {t(
                        "Keine Parameter im Modellprofil freigegeben.",
                        "No parameters enabled in this model profile.",
                      )}
                    </small>
                  )}
                  {d.params &&
                    Object.keys(d.params).some(
                      (k) => !Object.hasOwn(params, k),
                    ) && (
                      <small>
                        {t(
                          "Für weitere Modelle vorhandene persönliche Parameter werden bei einer Rücksetzung ebenfalls entfernt.",
                          "A reset also clears personal parameters stored for other models.",
                        )}
                      </small>
                    )}
                </details>,
              )}
            </div>
            <div className="stack tight">
              <h3>{t("Personalisierung", "Personalization")}</h3>
              {choose(
                "answerLanguage",
                t("Antwortsprache", "Reply language"),
                {
                  "": t("Automatisch", "Automatic"),
                  Deutsch: "Deutsch",
                  English: "English",
                },
                "",
                t(
                  "Unabhängig von Bedienoberfläche und Spracherkennung.",
                  "Independent of interface language and speech recognition.",
                ),
              )}
              {action(
                "instructions",
                t("Persönliche Anweisungen", "Personal instructions"),
                <Field
                  label={t("Persönliche Anweisungen", "Personal instructions")}
                  hint={t(
                    "Nur für persönliche, dauerhafte Chats. Keine Passwörter eintragen.",
                    "For persistent private chats only. Do not enter credentials.",
                  )}
                >
                  <textarea
                    value={d.instructions || ""}
                    maxLength={4000}
                    onChange={(e) =>
                      update("instructions", e.target.value || null)
                    }
                  />
                </Field>,
              )}
            </div>
          </>
        )}
        {tab === "voice" && (
          <>
            <h2>{t("Sprache und Audio", "Voice and audio")}</h2>
            {action(
              "microphone",
              t("Mikrofon", "Microphone"),
              <Field
                label={t("Mikrofon", "Microphone")}
                hint={t(
                  "Nur in diesem Browser gespeichert. Weitere Geräte erscheinen nach der Mikrofonfreigabe.",
                  "Saved in this browser only. Additional devices appear after microphone permission.",
                )}
              >
                <select
                  value={microphone}
                  onChange={(e) => update("microphone", e.target.value || null)}
                >
                  <option value="">
                    {t("Systemstandard", "System default")}
                  </option>
                  {microphone &&
                    !devices.some((x) => x.deviceId === microphone) && (
                      <option value={microphone}>
                        {t(
                          "Gespeichertes Gerät momentan nicht verfügbar",
                          "Saved device unavailable",
                        )}
                      </option>
                    )}
                  {devices.map((d, i) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || t("Mikrofon ", "Microphone ") + (i + 1)}
                    </option>
                  ))}
                </select>
              </Field>,
            )}
            <div className="cols">
              {choose(
                "speechLang",
                t("Spracherkennung", "Speech recognition"),
                {
                  auto: t("Automatisch", "Automatic"),
                  de: "Deutsch",
                  en: "English",
                },
                "auto",
              )}
              {action(
                "voice",
                t("Stimme", "Voice"),
                <Field
                  label={t("Stimme", "Voice")}
                  hint={
                    voice?.model === "espeak-ng"
                      ? "de · de+f3 · de+m3 · en-us · en-us+f3 · en-us+m3"
                      : t(
                          "Stimmen-ID des Dienstes",
                          "Voice ID for your service",
                        )
                  }
                >
                  <input
                    maxLength={80}
                    placeholder={voice?.voice || t("Standard", "Default")}
                    value={d.voice || ""}
                    onChange={(e) => update("voice", e.target.value || null)}
                  />
                </Field>,
                !d.voice && voice?.voice
                  ? t("Dienstvorgabe", "Service default") + " · " + voice.voice
                  : undefined,
              )}
            </div>
            {Object.entries({
              speed: [t("Sprechtempo", "Speed"), 0.5, 2, 0.05, 1],
              threshold: [
                t("Mikrofonschwelle", "Microphone threshold"),
                0.005,
                0.12,
                0.001,
                0.028,
              ],
              silence: [
                t(
                  "Pause bis Satzende (ms)",
                  "Pause until end of sentence (ms)",
                ),
                250,
                2200,
                50,
                750,
              ],
            }).map(([k, a]) =>
              action(
                k,
                String(a[0]),
                <Field key={k} label={a[0] + " · " + (d[k] ?? a[4])}>
                  <input
                    type="range"
                    min={a[1]}
                    max={a[2]}
                    step={a[3]}
                    value={d[k] ?? a[4]}
                    onChange={(e) => update(k, Number(e.target.value))}
                  />
                </Field>,
              ),
            )}
            {toggle(
              "push",
              t("Sprechtaste statt Freisprechen", "Use push-to-talk"),
            )}
            {toggle(
              "voiceReview",
              t(
                "Sprachtext vor dem Senden prüfen",
                "Review transcript before sending",
              ),
            )}
            <small>
              {t(
                "Im klassischen Sprachchat kannst du jeden erkannten Satz korrigieren. Bis zur Bestätigung bleibt die Aufnahme unterbrochen. Der direkte Echtzeitmodus ist davon ausgenommen.",
                "In standard voice chat you can correct each transcript. Recording pauses until you confirm. This setting does not affect direct realtime sessions.",
              )}
            </small>
            {toggle(
              "voicePreview",
              t(
                "Zusätzliche Teilaufnahmen für Live-Untertitel senden",
                "Send extra partial recordings for live captions",
              ),
            )}
            <small>
              {t(
                "Diktat und Sprachchat senden standardmäßig nur abgeschlossene Sätze. Teilaufnahmen können zusätzliche Kosten verursachen.",
                "Dictation and voice chat send only completed utterances by default. Partial recordings can cost extra.",
              )}
            </small>
            {["stt", "tts", "realtime"].map((k) => {
              const sv = h.catalog.services[k];
              return (
                sv && (
                  <small key={k}>
                    {k === "stt"
                      ? t("Erkennung", "Recognition")
                      : k === "tts"
                        ? t("Ausgabe", "Synthesis")
                        : t("Echtzeit", "Realtime")}{" "}
                    ·{" "}
                    {sv.external
                      ? t("Extern", "External")
                      : t("Lokal", "Local")}{" "}
                    · {sv.provider} · {sv.target}
                  </small>
                )
              );
            })}
            {voice ? (
              <div className="formbar">
                <span>
                  {voice.model} · {voice.provider}
                </span>
                {voice.external && h.local ? (
                  <span>
                    {t(
                      "Nur lokal · externe Hörprobe gesperrt",
                      "Local only · external sample blocked",
                    )}
                  </span>
                ) : (
                  <Action onRun={play}>
                    <Volume2 />
                    {t("Hörprobe", "Play sample")}
                  </Action>
                )}
              </div>
            ) : (
              <p className="caption">
                {t(
                  "Kein Sprachdienst für Hörproben eingerichtet.",
                  "No voice preview service configured.",
                )}
              </p>
            )}
          </>
        )}
      </fieldset>
      {error != null && <Issue error={error} />}
      <div className="settingsControls">
        <small>
          {modified && (
            <strong>
              {t("Vor dem Verlassen speichern. ", "Save before leaving. ")}
            </strong>
          )}
          {tab === "profile"
            ? t(
                "Vorgaben lassen den Anzeigenamen unverändert.",
                "Defaults leave the display name intact.",
              )
            : tab === "answers"
              ? t(
                  "Vorgaben behalten deine Anweisungen. Persönliche Modellparameter werden entfernt.",
                  "Defaults preserve your instructions and remove personal model parameters.",
                )
              : t(
                  "Vorgaben setzen hier auch die lokale Mikrofonwahl zurück.",
                  "Defaults also reset the local microphone selection.",
                )}
        </small>
        <div className="formbuttons">
          <button type="button" disabled={busy} onClick={restore}>
            {t("Standardwerte einsetzen", "Load defaults")}
          </button>
          <button
            type="button"
            disabled={busy || !modified}
            onClick={() => {
              edit({});
              issue(undefined);
            }}
          >
            {t("Verwerfen", "Discard")}
          </button>
          <button className="primary" disabled={busy || !modified}>
            {t("Speichern", "Save")}
          </button>
        </div>
      </div>
    </form>
  );
}
export function Settings() {
  const h = useHub(),
    [tab, show] = useState("profile");
  const [drafts, stage] = useState<Record<string, Changes>>({});
  const [channels, manage] = useState(false);
  const tabs: Record<string, string> = {
    profile: t("Profil", "Profile"),
    ...(h.can("chat") ? { answers: t("Antworten", "Replies") } : {}),
    ...(h.can("tasks")
      ? { notifications: t("Benachrichtigungen", "Notifications") }
      : {}),
    ...(h.can("voice") ? { voice: t("Sprache", "Voice") } : {}),
    ...(h.can("memory") ? { memory: t("Gedächtnis", "Memory") } : {}),
    ...(h.can("personal")
      ? { personal: t("Verbindungen", "Connections") }
      : {}),
    security: t("Sicherheit", "Security"),
    privacy: t("Datenschutz", "Privacy"),
  };
  const others = Object.keys(drafts).filter(
    (k) => k !== tab && tabs[k] && Object.keys(drafts[k]).length,
  );
  const active = !!tabs[tab];
  useEffect(() => {
    if (!active) show("profile");
  }, [active]);
  const pending = !!(others.length || Object.keys(drafts[tab] || {}).length);
  useEffect(() => {
    if (!pending) return;
    const leave = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, [pending]);
  return (
    <Page
      title={t("Einstellungen", "Settings")}
      tools={<SettingsFinder tabs={tabs} change={show} />}
      tabs={tabs}
      value={tab}
      change={show}
    >
      {others.length > 0 && (
        <div className="row wrap pendingSettings">
          <small>{t("Noch nicht gespeichert", "Unsaved edits")}</small>
          {others.map((k) => (
            <button
              type="button"
              className="link"
              key={k}
              onClick={() => show(k)}
            >
              {tabs[k]}
            </button>
          ))}
        </div>
      )}
      {!tabs[tab] ? null : tab === "security" ? (
        <Security />
      ) : tab === "personal" ? (
        <Connections personal />
      ) : tab === "memory" ? (
        <Memory />
      ) : tab === "notifications" ? (
        <div className="stack">
          <h2>{t("Benachrichtigungen für Aufgaben", "Task notifications")}</h2>
          <p>
            {t(
              "Hinweise erscheinen in Chatbob. Unter Zustellwege kannst du E-Mail und Browser-Push prüfen, verbinden oder trennen. Du wählst für jede Aufgabe, ob ein zusätzlicher Kanal verwendet wird.",
              "Notifications appear in Chatbob. In Delivery channels you can inspect, connect or disconnect email and browser push. Each task can use an additional channel you choose.",
            )}
          </p>
          <div className="row wrap">
            <button
              type="button"
              data-setting="channels"
              onClick={() => manage(true)}
            >
              {t("Zustellwege", "Delivery channels")}
            </button>
            <button type="button" onClick={() => h.go("tasks")}>
              {t("Aufgaben öffnen", "Open tasks")}
            </button>
          </div>
          {channels && <TaskChannels close={() => manage(false)} />}
        </div>
      ) : tab === "privacy" ? (
        <div className="stack">
          <h2>{t("Meine Daten", "My data")}</h2>
          <p>
            {t(
              "Temporäre Inhalte werden spätestens beim nächsten Bereinigungslauf nach einer Stunde entfernt. Die Aufbewahrung externer Verarbeitungsdienste richtet sich nach deren Regeln.",
              "Temporary content is purged on the next cleanup after an hour. External services apply their own retention policies.",
            )}
          </p>
          {h.can("export") && (
            <Action
              data-setting="export"
              onRun={() => save("profile/export", "chatbob.zip")}
            >
              <Download />
              {t("Persönliche Daten exportieren", "Export personal data")}
            </Action>
          )}
          {h.can("export") && (
            <ActivityExport key={h.user.id} owner={h.user.id} />
          )}
          {h.can("chat") && h.can("upload") && <ImportChats />}
          <Action
            data-setting="drafts"
            onRun={async () => {
              if (
                !confirm(
                  t(
                    "Alle persönlichen Chatentwürfe löschen?",
                    "Delete all your chat drafts?",
                  ),
                )
              )
                return;
              await del("profile/drafts");
              await invalidate("drafts");
              good(t("Entwürfe gelöscht", "Drafts deleted"));
            }}
          >
            {t("Entwürfe löschen", "Delete drafts")}
          </Action>
          <button onClick={h.logout}>
            <LogOut />
            {t("Abmelden", "Sign out")}
          </button>
        </div>
      ) : (
        <SettingsForm
          key={tab}
          tab={tab}
          changes={drafts[tab] || {}}
          edit={(next) => stage((old) => ({ ...old, [tab]: next }))}
        />
      )}
    </Page>
  );
}
