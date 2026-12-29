import { useEffect, useState } from "react";
import { Bell, Check, Mail, Unplug } from "lucide-react";
import {
  type Obj,
  call,
  useData,
  t,
  put,
  post,
  del,
  good,
  invalidate,
  run,
} from "./api";
import { useHub } from "./state";
import { Action, Busy, CheckBox, Field, Issue, Modal } from "./ui";

const changed = () => invalidate("task-channels", "tasks");
export const price = (v: number | null) =>
  v == null ? t("Preis unbekannt", "Price unknown") : v + " EUR";
function Setup({ close }: { close: () => void }) {
  const h = useHub(),
    cn = useData<Obj>("connections"),
    settings = useData<Obj>("task-channels/config?owner=" + h.user.id);
  const [input, set] = useState<Obj>();
  const draft = input || settings.data;
  const items = cn.data?.items?.filter((x: Obj) => !x.meta.personal) || [];
  if (settings.error || cn.error)
    return <Issue error={settings.error || cn.error} />;
  if (!draft || !cn.data) return <Busy />;
  const update = (k: string, v: any) => set({ ...draft, [k]: v });
  const selected = items.find((x: Obj) => x.id === draft.email);
  function cost(k: string) {
    return (
      <Field
        label={t(
          "Preisobergrenze je Zustellung in EUR",
          "Cost ceiling per delivery in EUR",
        )}
      >
        <input
          type="number"
          step="any"
          min={0}
          value={draft?.[k] ?? ""}
          placeholder={t("Unbekannt", "Unknown")}
          onChange={(e) =>
            update(k, e.target.value === "" ? null : Number(e.target.value))
          }
        />
      </Field>
    );
  }
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          if (
            !confirm(
              t(
                "Geänderte Kanäle müssen für alle betroffenen Konten neu verbunden werden. Deaktivieren von Push löscht den Signaturschlüssel. Speichern?",
                "Affected accounts will need to reconnect changed channels. Disabling push deletes the signing key. Save?",
              ),
            )
          )
            return;
          await put("task-channels/config?owner=" + h.user.id, {
            ...draft,
            emailRev: selected?.rev || null,
            confirm: true,
          });
          await changed();
          good(t("Zustellung gespeichert", "Delivery settings saved"));
          close();
        });
      }}
    >
      <Field
        label={t("E-Mail-Verbindung", "Email connection")}
        hint={t(
          "Die Basis-URL muss direkt auf den Resend-kompatiblen Versandendpunkt zeigen.",
          "Use the full Resend-compatible send endpoint as the base URL.",
        )}
      >
        <select
          value={draft.email || ""}
          onChange={(e) => update("email", e.target.value || null)}
        >
          <option value="">{t("Deaktiviert", "Disabled")}</option>
          {items.map((o: Obj) => (
            <option value={o.id} key={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      </Field>
      {draft.email && (
        <>
          <code className="route">{selected?.meta.url}</code>
          <Field
            label={t("Verifizierte Absenderadresse", "Verified sender address")}
          >
            <input
              type="email"
              required
              value={draft.sender || ""}
              onChange={(e) => update("sender", e.target.value)}
            />
          </Field>
          {cost("emailPrice")}
        </>
      )}
      <CheckBox
        label={t("Web Push aktivieren", "Enable Web Push")}
        value={!!draft.push}
        onChange={(v) => update("push", v)}
      />
      {draft.push && (
        <>
          <Field
            label={t("Öffentliche Kontaktadresse", "Public contact address")}
            hint={t(
              "Die Kontaktadresse wird dem Push-Dienst zur Serverkennung übermittelt.",
              "The push service receives this contact address as server identification.",
            )}
          >
            <input
              type="email"
              required
              value={draft.contact || ""}
              onChange={(e) => update("contact", e.target.value)}
            />
          </Field>
          {cost("pushPrice")}
        </>
      )}
      <button className="primary" disabled={!!draft.email && !selected}>
        {t("Zustellwege speichern", "Save delivery settings")}
      </button>
    </form>
  );
}

function workerUrl() {
  return new URL("./task-worker.js", document.baseURI);
}
function pushScope() {
  return new URL("./task-notifications/", document.baseURI).href;
}
async function enrollPush(key: string, owner: string) {
  if (!(
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window &&
    window.isSecureContext
  ))
    throw Error(
      t(
        "Web Push benötigt einen unterstützten Browser und HTTPS oder localhost.",
        "Web Push requires a supported browser and HTTPS or localhost.",
      ),
    );
  if ((await Notification.requestPermission()) !== "granted")
    throw Error(
      t(
        "Benachrichtigungen im Browser erlauben.",
        "Allow notifications in this browser.",
      ),
    );
  const registration = await navigator.serviceWorker.register(workerUrl(), {
    scope: pushScope(),
  });
  const worker = registration.installing || registration.waiting;
  if (!registration.active && worker) {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(
        () => reject(Error(t("Dienst nicht aktiviert", "Worker not active"))),
        10000,
      );
      const done = () => {
        if (worker.state === "activated") {
          clearTimeout(timer);
          worker.removeEventListener("statechange", done);
          resolve();
        }
      };
      worker.addEventListener("statechange", done);
      done();
    });
  }
  const raw = atob(
    key.replace(/-/g, "+").replace(/_/g, "/") +
      "=".repeat((4 - (key.length % 4)) % 4),
  );
  const applicationServerKey = Uint8Array.from(raw, (x) => x.charCodeAt(0));
  const active = await call<Obj>("task-channels?owner=" + owner);
  if (active.publicKey !== key || !active.push)
    throw Error(
      t(
        "Verbindung geändert. Ansicht neu öffnen.",
        "Connection changed. Reopen this view.",
      ),
    );
  const old = await registration.pushManager.getSubscription();
  if (old) {
    const current = old.options.applicationServerKey;
    if (
      current &&
      new Uint8Array(current).every((n, i) => applicationServerKey[i] === n)
    )
      return old.toJSON();
    await old.unsubscribe();
  }
  return (
    await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey,
    })
  ).toJSON();
}

function Channel({ kind, data }: { kind: "push" | "email"; data: Obj }) {
  const h = useHub(),
    [code, set] = useState("");
  const item = data.items.find((v: Obj) => v.kind === kind);
  const push = kind === "push";
  useEffect(() => {
    if (!push || !item || item.verified || item.expires < Date.now()) return;
    const timer = setInterval(() => {
      if (item.expires < Date.now()) clearInterval(timer);
      else void invalidate("task-channels");
    }, 4000);
    return () => clearInterval(timer);
  }, [push, item?.id, item?.verified, item?.expires]);
  const target = push ? t("Aktuelles Gerät", "This device") : h.user.email;
  async function test() {
    if (
      !confirm(
        t("Einmalige Testzustellung an ", "Send one verification message to ") +
          target +
          " · " +
          price(data[kind + "Price"]) +
          "?",
      )
    )
      return;
    const subscription = push
      ? await enrollPush(data.publicKey, h.user.id)
      : undefined;
    await post("task-channels/challenge?owner=" + h.user.id, {
      kind,
      subscription,
      consent: true,
      revision: data.revision,
    });
    await changed();
    good(t("Test an den Dienst übergeben", "Test submitted to the service"));
  }
  return (
    <div className="stack tight taskChannel">
      <div className="row wrap">
        {push ? <Bell /> : <Mail />}
        <strong>
          {push ? t("Browser-Push", "Browser push") : t("E-Mail", "Email")}
        </strong>
        {item?.usable && item.verified && (
          <small className="row">
            <Check />
            {t("Bestätigt", "Verified")}
          </small>
        )}
      </div>
      <small>
        {target} · {price(data[kind + "Price"])}
      </small>
      {push ? (
        <small>
          {t(
            "Gilt bis zur Abmeldung auf diesem Gerät. Die Zustellung nutzt den Push-Dienst deines Browsers.",
            "Active until sign-out on this device. Delivery uses the push service provided by your browser.",
          )}
        </small>
      ) : (
        <small className="break">{data.emailTarget}</small>
      )}
      {item && !item.usable ? (
        <Issue
          error={t(
            "Dienst geändert. Trennen und neu einrichten.",
            "Service changed. Disconnect and set up again.",
          )}
        />
      ) : item && !item.verified ? (
        item.expires < Date.now() ? (
          <Issue
            error={t(
              "Testcode abgelaufen. Trennen und erneut versuchen.",
              "Test expired. Disconnect and try again.",
            )}
          />
        ) : push ? (
          <p role="status">
            {t(
              "Warte auf Bestätigung des Geräts …",
              "Waiting for device confirmation…",
            )}
          </p>
        ) : (
          <>
            <Field
              label={t(
                "Bestätigungscode aus der E-Mail",
                "Code from the verification email",
              )}
            >
              <input
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(e) => set(e.target.value)}
                maxLength={8}
              />
            </Field>
            <Action
              disabled={!/^\d{8}$/.test(code)}
              onRun={async () => {
                await post("task-channels/verify?owner=" + h.user.id, {
                  id: item.id,
                  proof: code,
                });
                set("");
                await changed();
              }}
            >
              {t("Adresse bestätigen", "Verify address")}
            </Action>
          </>
        )
      ) : null}
      {item ? (
        <Action
          onRun={async () => {
            if (
              !confirm(
                t(
                  "Kanal trennen? Aufgaben mit diesem Kanal müssen anschließend neu eingestellt werden.",
                  "Disconnect this channel? Linked tasks will need a new delivery channel.",
                ),
              )
            )
              return;
            await del("task-channels/" + item.id + "?owner=" + h.user.id);
            if (push && "serviceWorker" in navigator) {
              const sw =
                await navigator.serviceWorker.getRegistration(pushScope());
              if (sw?.scope === pushScope()) {
                const sub = await sw.pushManager.getSubscription();
                const active = await call<Obj>(
                  "task-channels?owner=" + h.user.id,
                );
                if (!active.items.some((x: Obj) => x.kind === "push")) {
                  await sub?.unsubscribe();
                  await sw.unregister();
                }
              }
            }
            await changed();
          }}
        >
          <Unplug />
          {t("Trennen", "Disconnect")}
        </Action>
      ) : data[kind] ? (
        <Action disabled={h.local || h.temp} onRun={test}>
          {push
            ? t("Push testen und verbinden", "Test and connect push")
            : t("Testcode anfordern", "Request verification code")}
        </Action>
      ) : (
        <small>{t("Nicht eingerichtet", "Not configured")}</small>
      )}
    </div>
  );
}

export default function TaskChannels({ close }: { close: () => void }) {
  const h = useHub(),
    data = useData<Obj>("task-channels?owner=" + h.user.id),
    [admin, setup] = useState(false);
  return (
    <Modal
      title={t("Zustellwege", "Delivery channels")}
      close={close}
      size="medium"
    >
      <div className="stack">
        {h.user.role === "admin" && (
          <button onClick={() => setup(!admin)}>
            {admin
              ? t("Zu meinen Kanälen", "My channels")
              : t("Zustellung verwalten", "Manage delivery")}
          </button>
        )}
        {admin ? (
          <Setup close={() => setup(false)} />
        ) : data.error ? (
          <Issue error={data.error} />
        ) : !data.data ? (
          <Busy />
        ) : (
          <>
            <p>
              {t(
                "Chatbob benachrichtigt dich immer intern. Zusätzlich kannst du neutrale Hinweise ohne Titel, Datei oder Aufgabeninhalt aktivieren.",
                "Chatbob always notifies you internally. You can also opt into neutral alerts without a title, file or task content.",
              )}
            </p>
            {(h.local || h.temp) && (
              <small>
                {t(
                  "Wechsle für externe Tests in ein reguläres Gespräch ohne lokale Einschränkung.",
                  "Use a regular conversation without local restrictions for external delivery tests.",
                )}
              </small>
            )}
            <Channel kind="email" data={data.data} />
            <Channel kind="push" data={data.data} />
          </>
        )}
      </div>
    </Modal>
  );
}
