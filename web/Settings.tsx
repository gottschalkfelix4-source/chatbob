import { useEffect, useState } from "react";
import {
  Laptop,
  Trash2,
  ArrowRight,
  Volume2,
  KeyRound,
  Plus,
  Lock,
  ShieldCheck,
  Check,
  Download,
  RefreshCw,
  LogOut,
} from "lucide-react";
import {
  type Obj,
  type List,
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
  saveText,
  url,
  call,
} from "./api";
import {
  Icon,
  Drop,
  CheckBox,
  Tabs,
  Field,
  Action,
  Find,
  Modal,
  Issue,
  Busy,
} from "./ui";
import { useHub } from "./state";
import { Page } from "./Page";
import { OidcIdentity } from "./Oidc";
import { Memory } from "./Personal";
import { Connections, Multi } from "./Connections";
import ImportChats from "./Import";
import { chosenMicrophone, saveMicrophone } from "./microphone";

function Security() {
  const h = useHub(),
    sessions = useData<Obj[]>("sessions"),
    [second, show] = useState<Obj>(),
    [api, key] = useState<Obj>();
  return (
    <div className="stack wide">
      <div className="subheading">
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
            </div>
            {!s.current && (
              <Action
                onRun={async () => {
                  await del("sessions/" + s.id);
                  await invalidate("sessions");
                }}
              >
                {t("Beenden", "Revoke")}
              </Action>
            )}
          </div>
        ))}
      </div>
      <OidcIdentity />
      <details className="expand">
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
      <div className="subheading">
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
      {h.can("api") && (
        <div className="subheading">
          <h3>{t("Persönliche API-Schlüssel", "Personal API keys")}</h3>
          <button
            onClick={() =>
              key({ models: [], name: "API", days: 7, actions: ["chat"] })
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
            </div>
          ) : (
            <div className="stack">
              <Field label={t("Bezeichnung", "Label")}>
                <input
                  value={api.name}
                  onChange={(e) => key({ ...api, name: e.target.value })}
                />
              </Field>
              <Field label={t("Gültigkeit in Tagen", "Expires in days")}>
                <input
                  min={1}
                  max={90}
                  type="number"
                  value={api.days}
                  onChange={(e) =>
                    key({ ...api, days: Number(e.target.value) })
                  }
                />
              </Field>
              <Multi
                items={h.catalog.models}
                value={api.models}
                change={(models) => key({ ...api, models })}
              />
              {h.can("export") && (
                <CheckBox
                  label={t(
                    "Export der mit diesem Schlüssel erstellten Chats erlauben",
                    "Allow export of chats created with this key",
                  )}
                  value={api.actions.includes("export")}
                  onChange={(v) =>
                    key({ ...api, actions: v ? ["chat", "export"] : ["chat"] })
                  }
                />
              )}
              <Action
                className="primary"
                disabled={!api.models.length}
                onRun={async () => {
                  key(await post("security/api", api));
                  await invalidate("sessions");
                }}
              >
                {t("Schlüssel erzeugen", "Create key")}
              </Action>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}
function SettingsForm({ tab }: { tab: string }) {
  const h = useHub(),
    prefs = h.user.prefs;
  const [d, set] = useState<Obj>({ ...prefs });
  const update = (k: string, v: any) => set((old) => ({ ...old, [k]: v }));
  const choose = (k: string, label: string, options: Obj, initial: string) => (
    <Field label={label}>
      <select
        value={d[k] ?? initial}
        onChange={(e) => update(k, e.target.value)}
      >
        {Object.entries(options).map(([v, n]) => (
          <option key={v} value={v}>
            {n}
          </option>
        ))}
      </select>
    </Field>
  );
  const voice = h.catalog.services.tts;
  const [microphone, selectMic] = useState(() => chosenMicrophone(h.user.id));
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
      className="stack wide"
      onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          await patch("profile", d);
          if (tab === "voice" && microphone !== chosenMicrophone(h.user.id))
            saveMicrophone(h.user.id, microphone);
          await invalidate("boot");
          good(t("Einstellungen gespeichert", "Settings saved"));
        });
      }}
    >
      {tab === "profile" && (
        <>
          <h2>{t("Profil und Darstellung", "Profile and appearance")}</h2>
          <div className="cols">
            <Field label={t("Anzeigename", "Display name")}>
              <input
                value={d.name ?? h.user.name}
                onChange={(e) => update("name", e.target.value)}
              />
            </Field>
            {choose(
              "theme",
              t("Darstellung", "Appearance"),
              {
                system: "System",
                light: t("Hell", "Light"),
                dark: t("Dunkel", "Dark"),
              },
              "system",
            )}
            {choose(
              "lang",
              t("Bedienoberfläche", "Interface"),
              { de: "Deutsch", en: "English" },
              "de",
            )}
            {choose(
              "locale",
              t("Zahlen und Datum", "Numbers and dates"),
              {
                "de-DE": "Deutsch (DE)",
                "de-CH": "Deutsch (CH)",
                "de-AT": "Deutsch (AT)",
                "en-US": "English (US)",
                "en-GB": "English (GB)",
              },
              "de-DE",
            )}
            <Field label={t("Zeitzone", "Time zone")}>
              <select
                value={
                  d.zone || Intl.DateTimeFormat().resolvedOptions().timeZone
                }
                onChange={(e) => update("zone", e.target.value)}
              >
                {["UTC", ...Intl.supportedValuesOf("timeZone")].map((z) => (
                  <option key={z}>{z}</option>
                ))}
              </select>
            </Field>
            {choose(
              "answerLanguage",
              t("Antwortsprache", "Reply language"),
              {
                "": t("Automatisch", "Automatic"),
                Deutsch: "Deutsch",
                English: "English",
              },
              "",
            )}
            {choose(
              "startOfWeek",
              t("Wochenbeginn", "Week starts on"),
              { monday: t("Montag", "Monday"), sunday: t("Sonntag", "Sunday") },
              "monday",
            )}
            {choose(
              "units",
              t("Einheiten", "Units"),
              {
                metric: t("Metrisch", "Metric"),
                imperial: t("Imperial", "Imperial"),
              },
              "metric",
            )}
          </div>
          <CheckBox
            label={t(
              "Begrüßung im neuen Chat anzeigen",
              "Show greeting in a new chat",
            )}
            value={d.greet !== false}
            onChange={(v) => update("greet", v)}
          />
          <CheckBox
            label={t("Mit Strg + Enter senden", "Send with Ctrl + Enter")}
            value={!!d.ctrlEnter}
            onChange={(v) => update("ctrlEnter", v)}
          />
          <CheckBox
            label={t(
              "Live-Entwürfe, neue Dateien und Uploads automatisch öffnen",
              "Open live drafts, generated files and uploads automatically",
            )}
            value={d.autoOpen !== false}
            onChange={(v) => update("autoOpen", v)}
          />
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
              onChange={(e) => update("instructions", e.target.value)}
            />
          </Field>
          {choose(
            "model",
            t("Standardmodell", "Default model"),
            {
              "": t("Gruppenstandard", "Group default"),
              ...Object.fromEntries(
                h.catalog.models.map((m) => [
                  m.id,
                  m.name + " · " + m.provider,
                ]),
              ),
            },
            "",
          )}
        </>
      )}
      {tab === "voice" && (
        <>
          <h2>{t("Sprache und Audio", "Voice and audio")}</h2>
          <Field
            label={t("Mikrofon", "Microphone")}
            hint={t(
              "Nur in diesem Browser gespeichert. Weitere Geräte erscheinen nach der Mikrofonfreigabe.",
              "Saved in this browser only. Additional devices appear after microphone permission.",
            )}
          >
            <select
              value={microphone}
              onChange={(e) => selectMic(e.target.value)}
            >
              <option value="">{t("Systemstandard", "System default")}</option>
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
          </Field>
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
            <Field
              label={t("Stimme", "Voice")}
              hint={
                voice?.model === "espeak-ng"
                  ? "de · de+f3 · de+m3 · en-us · en-us+f3 · en-us+m3"
                  : t("Stimmen-ID des Dienstes", "Voice ID for your service")
              }
            >
              <input
                maxLength={80}
                placeholder={voice?.voice || t("Standard", "Default")}
                value={d.voice || ""}
                onChange={(e) => update("voice", e.target.value)}
              />
            </Field>
          </div>
          {Object.entries({
            speed: [t("Sprechtempo", "Speed"), 0.5, 2, 0.05, 1],
            threshold: [
              t("Mikrofonschwelle", "Microphone threshold"),
              0.005,
              0.12,
              0.005,
              0.028,
            ],
            silence: [
              t("Pause bis Satzende (ms)", "Pause until end of sentence (ms)"),
              250,
              2200,
              50,
              750,
            ],
          }).map(([k, a]) => (
            <Field key={k} label={a[0] + " · " + (d[k] ?? a[4])}>
              <input
                type="range"
                min={a[1]}
                max={a[2]}
                step={a[3]}
                value={d[k] ?? a[4]}
                onChange={(e) => update(k, Number(e.target.value))}
              />
            </Field>
          ))}
          <CheckBox
            label={t("Sprechtaste statt Freisprechen", "Use push-to-talk")}
            value={d.push}
            onChange={(v) => update("push", v)}
          />
          <CheckBox
            label={t(
              "Zusätzliche Teilaufnahmen für Live-Untertitel senden",
              "Send extra partial recordings for live captions",
            )}
            value={!!d.voicePreview}
            onChange={(v) => update("voicePreview", v)}
          />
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
                  {sv.external ? t("Extern", "External") : t("Lokal", "Local")}{" "}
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
      <div className="formbuttons">
        <button
          type="button"
          onClick={() => {
            set({ ...prefs });
            selectMic(chosenMicrophone(h.user.id));
          }}
        >
          {t("Zurücksetzen", "Reset")}
        </button>
        <button className="primary">{t("Speichern", "Save")}</button>
      </div>
    </form>
  );
}
export function Settings() {
  const h = useHub(),
    [tab, show] = useState("profile");
  const tabs = {
    profile: t("Profil", "Profile"),
    ...(h.can("voice") ? { voice: t("Sprache", "Voice") } : {}),
    ...(h.can("memory") ? { memory: t("Gedächtnis", "Memory") } : {}),
    ...(h.can("personal")
      ? { personal: t("Verbindungen", "Connections") }
      : {}),
    security: t("Sicherheit", "Security"),
    privacy: t("Datenschutz", "Privacy"),
  };
  return (
    <Page
      title={t("Einstellungen", "Settings")}
      tabs={tabs}
      value={tab}
      change={show}
    >
      {tab === "security" ? (
        <Security />
      ) : tab === "personal" ? (
        <Connections personal />
      ) : tab === "memory" ? (
        <Memory />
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
            <Action onRun={() => save("profile/export", "chatbob.zip")}>
              <Download />
              {t("Persönliche Daten exportieren", "Export personal data")}
            </Action>
          )}
          {h.can("chat") && h.can("upload") && <ImportChats />}
          <Action
            onRun={async () => {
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
        <SettingsForm key={tab} tab={tab} />
      )}
    </Page>
  );
}
