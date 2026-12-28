import { useEffect, useRef, useState } from "react";
import { skipToken, useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  History,
  KeyRound,
  Pause,
  Pencil,
  Play,
  Plus,
  Radio,
  Unplug,
} from "lucide-react";
import { cache, call, date, good, invalidate, t, url } from "./api";
import { useHub } from "./state";
import { Action, Busy, Field, Icon, Issue, Modal } from "./ui";
import "./taskEvents.css";

type Status = "active" | "paused" | "revoked";
type Change = "pause" | "resume" | "rotate" | "revoke";
type Draft = { name: string; message: string; dayLimit: number };
type Source = Draft & {
  id: string;
  owner: string;
  state: Status;
  rev: number;
  sequence: number;
  lastState: string | null;
  lastEvent: number | null;
  lastSuccess: number | null;
  keyVersion: number;
  used?: number;
  nextFree?: number | null;
};
type Listing = {
  items: Source[];
  limit: number;
  sourceLimit: number;
  used: number;
  nextFree: number | null;
};
type Receipt = { source: Source; key?: string };
type Run = {
  sequence: number;
  rev: number;
  signed: number;
  received: number;
  result: string;
  notification?: string;
};
type Version = Draft & {
  rev: number;
  changed: number;
  action: string;
  state: Status;
  keyVersion: number;
};
interface Journal {
  source: Source;
  runs: Run[];
  versions: Version[];
}
type View = "list" | "create" | "edit" | "detail" | "history";
const ROOT = "task-events";
function status(value: Status) {
  return {
    active: t("Aktiv", "Active"),
    paused: t("Pausiert", "Paused"),
    revoked: t("Widerrufen", "Revoked"),
  }[value];
}
function outcome(value: string) {
  const values: Record<string, string> = {
    delivered: t("In Chatbob zugestellt", "Delivered in Chatbob"),
    paused: t("Pausiert", "Paused"),
    denied: t(
      "Kontostatus oder Berechtigung prüfen",
      "Check account status and permissions",
    ),
    source_limit: t("Quellenlimit erreicht", "Source limit reached"),
    account_limit: t("Kontolimit erreicht", "Account limit reached"),
  };
  return values[value] || value;
}
function versionAction(value: string) {
  const values: Record<string, string> = {
    create: t("Erstellt", "Created"),
    edit: t("Bearbeitet", "Edited"),
    pause: t("Pausiert", "Paused"),
    resume: t("Fortgesetzt", "Resumed"),
    rotate: t("Schlüssel gewechselt", "Key rotated"),
    revoke: t("Widerrufen", "Revoked"),
  };
  return values[value] || value;
}
function State({ item }: { item: Source }) {
  return (
    <span className="eventState" data-state={item.state}>
      {status(item.state)}
    </span>
  );
}

function Editor({
  initial,
  max,
  save,
  busy,
  cancel,
}: {
  initial?: Source;
  max: number;
  save: (value: Draft) => void;
  busy: boolean;
  cancel: () => void;
}) {
  const { user } = useHub();
  const [name, label] = useState(initial?.name || "");
  const [message, change] = useState(initial?.message || "");
  const [daily, limit] = useState(
    String(initial?.dayLimit ?? Math.min(20, max)),
  );
  return (
    <form
      className="stack eventEditor"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy)
          save({
            name: name.trim(),
            message: message.trim(),
            dayLimit: Number(daily),
          });
      }}
    >
      <div className="eventFields">
        <Field label={t("Name der Quelle", "Source name")}>
          <input
            autoComplete="off"
            maxLength={96}
            required
            value={name}
            onChange={(e) => label(e.target.value)}
            placeholder={t("z. B. Sicherung", "e.g. Backup")}
          />
        </Field>
        <Field label={t("Limit pro 24 h", "24-hour limit")}>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={max}
            step={1}
            required
            value={daily}
            onChange={(e) => limit(e.target.value)}
          />
        </Field>
      </div>
      <Field label={t("Feste Nachricht", "Fixed message")}>
        <input
          maxLength={350}
          required
          value={message}
          onChange={(e) => change(e.target.value)}
          placeholder={t(
            "Die Sicherung ist abgeschlossen.",
            "Your backup is complete.",
          )}
        />
      </Field>
      <div className="eventPreview stack tight" aria-live="polite">
        <small>
          {t("Vorschau", "Preview")} ·{" "}
          {name.trim() || t("Neue Quelle", "New source")}
        </small>
        <strong>
          {message.trim() ||
            t("Hier erscheint deine Nachricht.", "Your message appears here.")}
        </strong>
        <small>
          {t("Nur an", "Only to")} {user.name} · Chatbob ·{" "}
          {t("Keine Modellkosten", "No model costs")}
        </small>
      </div>
      <p>
        {t(
          "Beim nächsten signierten Ereignis erhältst nur du diesen Hinweis. Der Absender liefert ausschließlich eine Ereignisnummer. Es werden keine Werkzeuge, Modelle oder externen Zustellungen gestartet.",
          "Only you receive this notice on the next signed event. The sender provides only an event number. No tools, models or external deliveries are started.",
        )}
      </p>
      <div className="row end wrap">
        <button
          type="button"
          className="quiet"
          disabled={busy}
          onClick={cancel}
        >
          {t("Abbrechen", "Cancel")}
        </button>
        <button
          type="submit"
          className="primary"
          disabled={busy || !name.trim() || !message.trim()}
        >
          {initial
            ? t("Änderungen speichern", "Save changes")
            : t("Quelle erstellen", "Create source")}
        </button>
      </div>
    </form>
  );
}

async function copy(value: string) {
  if (!navigator.clipboard)
    throw new Error(
      t("Bitte den Wert manuell kopieren.", "Please copy the value manually."),
    );
  await navigator.clipboard.writeText(value);
  good(t("Kopiert", "Copied"));
}

function Secret({ token, clear }: { token: string; clear: () => void }) {
  const [show, reveal] = useState(false);
  return (
    <section className="eventCredential stack tight">
      <strong role="status">
        {t("Neuer Schlüssel · nur jetzt sichtbar", "New key · shown once")}
      </strong>
      <small>
        {t(
          "Speichere ihn im sendenden Dienst. Nach dem Schließen kannst du nur einen anderen Schlüssel erzeugen.",
          "Save it in the sending service. After closing, you can only issue a replacement.",
        )}
      </small>
      <div className="row">
        <code className="grow" translate="no">
          {show ? token : "••••••••••••••••"}
        </code>
        <Icon
          label={
            show
              ? t("Schlüssel verbergen", "Hide key")
              : t("Schlüssel anzeigen", "Reveal key")
          }
          onClick={() => reveal(!show)}
        >
          {show ? <EyeOff /> : <Eye />}
        </Icon>
      </div>
      <div className="row wrap">
        <Action onRun={() => copy(token)}>
          <Copy />
          {t("Schlüssel kopieren", "Copy key")}
        </Action>
        <button className="quiet" onClick={clear}>
          {t("Ausblenden", "Dismiss")}
        </button>
      </div>
    </section>
  );
}

function Signing({ item }: { item: Source }) {
  const address = url(ROOT + "/incoming/" + item.id);
  return (
    <section className="stack tight">
      <div className="row">
        <strong className="grow">{t("Empfangsadresse", "Receiver URL")}</strong>
        <Action onRun={() => copy(address)}>
          <Copy />
          {t("Adresse kopieren", "Copy URL")}
        </Action>
      </div>
      <code className="eventAddress" translate="no">
        {address}
      </code>
      <details className="eventSetup">
        <summary>
          {t("Signatur und Anfrageformat", "Signature and request format")}
        </summary>
        <p>
          {t(
            "Sende einen serverseitigen POST ohne Cookies. Erhöhe die Nummer je Quelle auch nach Pause oder Schlüsselwechsel. Bereits verwendete und kleinere Nummern werden abgewiesen.",
            "Send a server-side POST without cookies. Increase the number for each source even after pausing or key rotation. Reused and lower numbers are rejected.",
          )}
        </p>
        <pre translate="no">
          {[
            "Content-Type: application/json",
            "X-Chatbob: 1",
            "X-Chatbob-Time: <unix-seconds>",
            "X-Chatbob-Signature: v1=<hex>",
            "",
            JSON.stringify({ id: item.sequence + 1 }),
          ].join("\n")}
        </pre>
        <p>
          {t(
            "Berechne HMAC-SHA256 mit dem Schlüssel als ASCII-Text und den folgenden Bytes. Ersetze jede Folge \\n durch einen Zeilenumbruch und hänge den unveränderten JSON-Body an. Verwende Kleinbuchstaben für die Hex-Signatur.",
            "Compute HMAC-SHA256 using the key as ASCII text and the following bytes. Replace each \\n with a newline and append the unmodified JSON body. Use lower-case hexadecimal.",
          )}
        </p>
        <code translate="no">
          {"chatbob.task-events.v1\\n" + item.id + "\\n<unix-seconds>\\n<body>"}
        </code>
        <p>
          {t(
            "Die Uhr darf höchstens fünf Minuten abweichen. Bei unklarer Antwort den Verlauf prüfen und dieselbe Nummer verwenden.",
            "Clocks must be within five minutes. If the reply is unclear, check history and use the same number.",
          )}
        </p>
      </details>
    </section>
  );
}

function HistoryView({ log, focus }: { log: Journal; focus?: string }) {
  const [versions, showVersions] = useState(false);
  const marker = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (focus && !versions)
      marker.current?.scrollIntoView({ block: "nearest" });
  }, [focus, versions, log.source.id]);
  return (
    <div className="stack tight">
      <div className="row eventTabs">
        <button aria-pressed={!versions} onClick={() => showVersions(false)}>
          {t("Eingänge", "Events")}
        </button>
        <button aria-pressed={versions} onClick={() => showVersions(true)}>
          {t("Änderungen", "Changes")}
        </button>
      </div>
      {versions ? (
        <ol className="eventLog">
          {log.versions.map((v) => (
            <li key={v.rev}>
              <strong>
                v{v.rev} · {versionAction(v.action)}
              </strong>
              <small>
                {date(v.changed)} · {status(v.state)} · {t("Schlüssel", "Key")}{" "}
                {v.keyVersion}
              </small>
              <span>
                {v.name} · {v.message}
              </span>
              <small>{v.dayLimit} / 24 h</small>
            </li>
          ))}
        </ol>
      ) : log.runs.length ? (
        <ol className="eventLog">
          {log.runs.map((r) => {
            const selected = !!focus && r.notification === focus;
            return (
              <li
                key={r.sequence}
                ref={selected ? marker : undefined}
                aria-current={selected || undefined}
              >
                <strong>
                  #{r.sequence} · {outcome(r.result)}
                </strong>
                <small
                  title={
                    t("Signiert", "Signed") +
                    " · " +
                    new Date(r.signed).toISOString()
                  }
                >
                  {date(r.received)} · v{r.rev}
                </small>
              </li>
            );
          })}
        </ol>
      ) : (
        <p>
          {t(
            "Noch keine signierten Ereignisse erhalten.",
            "No signed events received yet.",
          )}
        </p>
      )}
    </div>
  );
}

function Registry({
  close,
  notification,
}: {
  close: () => void;
  notification?: string;
}) {
  const h = useHub();
  const [view, setView] = useState<View>(notification ? "history" : "list");
  const [selected, select] = useState("");
  const [editBase, setEditBase] = useState<Source>();
  const [secret, setSecret] = useState<{
    id: string;
    generation: number;
    token: string;
  }>();
  const [busy, working] = useState(false);
  const [error, setError] = useState<unknown>();
  const operation = useRef<AbortController | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const account = h.user.id;
  const list = useQuery<Listing>({
    queryKey: [ROOT, account],
    queryFn: ({ signal }) => call(ROOT, "GET", undefined, signal),
    refetchInterval: 12000,
    staleTime: 0,
  });
  const detailPath =
    notification && !selected
      ? ROOT + "/by-notification/" + notification
      : ROOT + "/" + selected;
  const log = useQuery<Journal>({
    queryKey: [detailPath, account],
    queryFn: ({ signal }) => call(detailPath, "GET", undefined, signal),
    enabled: view === "history" && !!(selected || notification),
    refetchInterval: 10000,
    staleTime: 0,
  });
  const id = selected || log.data?.source.id;
  const rows = list.data?.items.filter((item) => item.owner === account) || [];
  const item = rows.find((source) => source.id === id);
  useEffect(() => {
    const discard = () => {
      operation.current?.abort();
      setSecret(undefined);
    };
    window.addEventListener("pagehide", discard);
    window.addEventListener("bob:exit", discard);
    return () => {
      operation.current?.abort();
      window.removeEventListener("pagehide", discard);
      window.removeEventListener("bob:exit", discard);
    };
  }, []);
  useEffect(() => {
    if (
      secret &&
      item &&
      (item.id !== secret.id ||
        item.keyVersion !== secret.generation ||
        item.state === "revoked")
    )
      setSecret(undefined);
  }, [item?.id, item?.keyVersion, item?.state, secret]);
  useEffect(() => {
    top.current?.closest(".dialog")?.scrollTo({ top: 0 });
  }, [view, selected, secret?.generation]);
  function go(next: View, oid = "") {
    if (operation.current) return;
    setEditBase(next === "edit" ? item : undefined);
    setSecret(undefined);
    setError(undefined);
    select(oid);
    setView(next);
  }
  async function mutate(path: string, method: "POST" | "PUT", body: object) {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    working(true);
    setError(undefined);
    setSecret(undefined);
    try {
      const answer = await call<Receipt>(
        path,
        method,
        { ...body, owner: account },
        controller.signal,
      );
      if (controller.signal.aborted || answer.source.owner !== account) return;
      const fresh = answer.source;
      cache.setQueryData<Listing>([ROOT, account], (current) =>
        current
          ? {
              ...current,
              items: [
                fresh,
                ...current.items.filter((other) => other.id !== fresh.id),
              ],
            }
          : current,
      );
      if (answer.key)
        setSecret({
          id: fresh.id,
          generation: fresh.keyVersion,
          token: answer.key,
        });
      select(fresh.id);
      setView("detail");
      void invalidate(ROOT);
    } catch (e) {
      if (!controller.signal.aborted) {
        setError(e);
        void invalidate(ROOT);
      }
    } finally {
      if (!controller.signal.aborted) {
        operation.current = null;
        working(false);
      }
    }
  }
  function change(action: Change) {
    if (item)
      void mutate(ROOT + "/" + item.id + "/" + action, "POST", {
        rev: item.rev,
      });
  }
  const editing = view === "edit";
  const missing = view !== "list" && view !== "create" && !item;
  const title =
    view === "list"
      ? t("Ereignisquellen", "Event sources")
      : view === "create"
        ? t("Neue Ereignisquelle", "New event source")
        : editing
          ? t("Quelle bearbeiten", "Edit source")
          : view === "history"
            ? t("Ereignisverlauf", "Event history")
            : t("Ereignisquelle", "Event source");
  return (
    <Modal title={title} close={close} size="medium eventDialog">
      <div ref={top} className="stack eventContent">
        {view !== "list" && (
          <div className="row wrap">
            <button
              className="quiet"
              disabled={busy}
              onClick={() => go("list")}
            >
              <ArrowLeft />
              {t("Alle Quellen", "All sources")}
            </button>
            {view === "history" && item && (
              <button onClick={() => go("detail", item.id)}>
                {t("Quelle öffnen", "Open source")}
              </button>
            )}
          </div>
        )}
        {error ? <Issue error={error} /> : null}
        {list.error ? (
          <Issue error={list.error} retry={() => void list.refetch()} />
        ) : !list.data ? (
          <Busy />
        ) : view === "history" && log.error ? (
          <Issue error={log.error} retry={() => void log.refetch()} />
        ) : missing ? (
          view === "history" && !log.data ? (
            <Busy />
          ) : (
            <Issue
              error={
                new Error(t("Quelle nicht verfügbar.", "Source unavailable."))
              }
            />
          )
        ) : view === "create" || editing ? (
          <Editor
            key={item?.id || "new"}
            initial={editing ? editBase : undefined}
            busy={busy}
            max={list.data.sourceLimit}
            cancel={() =>
              editing && item ? go("detail", item.id) : go("list")
            }
            save={(draft) =>
              editing && item
                ? void mutate(ROOT + "/" + item.id, "PUT", {
                    ...draft,
                    rev: editBase?.rev,
                  })
                : void mutate(ROOT, "POST", draft)
            }
          />
        ) : view === "list" ? (
          <>
            <div className="row wrap eventToolbar">
              <div className="grow">
                <strong>
                  {list.data.used} / {list.data.limit} ·{" "}
                  {t("letzte 24 h", "last 24 hours")}
                </strong>
                <small>
                  {t("Private Hinweise an", "Private notifications for")}{" "}
                  {h.user.name}
                </small>
              </div>
              <button className="primary" onClick={() => go("create")}>
                <Plus />
                {t("Quelle hinzufügen", "Add source")}
              </button>
            </div>
            {rows.length ? (
              <div className="eventList">
                {rows.map((source) => (
                  <button
                    className="quiet eventItem"
                    key={source.id}
                    onClick={() => go("detail", source.id)}
                  >
                    <span className="grow">
                      <strong>{source.name}</strong>
                      <small>
                        {source.lastEvent
                          ? date(source.lastEvent) +
                            " · " +
                            outcome(source.lastState!)
                          : t("Noch kein Ereignis", "No events yet")}
                      </small>
                    </span>
                    <State item={source} />
                    <ChevronRight aria-hidden="true" />
                  </button>
                ))}
              </div>
            ) : (
              <p>
                {t(
                  "Lass dich in Chatbob benachrichtigen, wenn ein anderer Dienst einen signierten Hinweis sendet. Du bestimmst den Nachrichtentext und das Limit.",
                  "Get a Chatbob notification when another service sends a signed event. You control the message and the limit.",
                )}
              </p>
            )}
          </>
        ) : item ? (
          <>
            <div className="eventTitle row wrap">
              <strong className="grow">{item.name}</strong>
              <State item={item} />
            </div>
            {view === "history" ? (
              log.data?.source.owner === account &&
              log.data.source.id === item.id ? (
                <HistoryView log={log.data} focus={notification} />
              ) : (
                <Busy />
              )
            ) : (
              <>
                {secret?.id === item.id &&
                  item.state !== "revoked" &&
                  secret.generation === item.keyVersion && (
                    <Secret
                      token={secret.token}
                      clear={() => setSecret(undefined)}
                    />
                  )}
                <div className="stack tight eventPreview">
                  <strong>{item.message}</strong>
                  <small>
                    {h.user.name} · Chatbob ·{" "}
                    {t("Keine Modellkosten", "No model costs")}
                  </small>
                  <small>
                    {item.used ?? 0} / {item.dayLimit} ·{" "}
                    {t("letzte 24 h", "last 24 hours")} · v{item.rev}
                  </small>
                  {item.lastEvent ? (
                    <small>
                      {t("Letzter Eingang", "Last event")} #{item.sequence} ·{" "}
                      {date(item.lastEvent)} · {outcome(item.lastState!)}
                    </small>
                  ) : null}
                  {(item.used ?? 0) >= item.dayLimit && item.nextFree ? (
                    <small>
                      {t("Wieder frei ab", "Available from")}{" "}
                      {date(item.nextFree)}
                    </small>
                  ) : null}
                  {list.data.used >= list.data.limit && list.data.nextFree ? (
                    <small>
                      {t("Kontolimit bis", "Account at limit until")}{" "}
                      {date(list.data.nextFree)}
                    </small>
                  ) : null}
                </div>
                <div className="row wrap">
                  {item.state !== "revoked" && (
                    <>
                      <button
                        disabled={busy}
                        onClick={() =>
                          change(item.state === "active" ? "pause" : "resume")
                        }
                      >
                        {item.state === "active" ? (
                          <>
                            <Pause />
                            {t("Pausieren", "Pause")}
                          </>
                        ) : (
                          <>
                            <Play />
                            {t("Fortsetzen", "Resume")}
                          </>
                        )}
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => go("edit", item.id)}
                      >
                        <Pencil />
                        {t("Bearbeiten", "Edit")}
                      </button>
                    </>
                  )}
                  <button
                    disabled={busy}
                    onClick={() => go("history", item.id)}
                  >
                    <History />
                    {t("Verlauf", "History")}
                  </button>
                </div>
                {item.state !== "revoked" ? (
                  <>
                    <Signing item={item} />
                    <details className="eventSetup eventAdmin">
                      <summary>
                        {t("Schlüssel verwalten", "Manage key")} · v
                        {item.keyVersion}
                      </summary>
                      <p>
                        {t(
                          "Ein Wechsel macht den bisherigen Schlüssel sofort ungültig. Ein Widerruf legt die Quelle endgültig still. Der Verlauf bleibt erhalten.",
                          "Rotation immediately invalidates the previous key. Revoking permanently disables this source and keeps its history.",
                        )}
                      </p>
                      <div className="row wrap">
                        <button
                          disabled={busy}
                          onClick={() => change("rotate")}
                        >
                          <KeyRound />
                          {t("Schlüssel wechseln", "Rotate key")}
                        </button>
                        <button
                          className="danger"
                          disabled={busy}
                          onClick={() => change("revoke")}
                        >
                          <Unplug />
                          {t("Quelle widerrufen", "Revoke source")}
                        </button>
                      </div>
                    </details>
                  </>
                ) : (
                  <p>
                    {t(
                      "Diese Quelle ist dauerhaft deaktiviert. Ihr Schlüssel wurde entfernt.",
                      "This source is permanently disabled. Its key has been removed.",
                    )}
                  </p>
                )}
              </>
            )}
          </>
        ) : null}
      </div>
    </Modal>
  );
}

export default function TaskEvents() {
  const h = useHub(),
    key = ["task-focus", h.user.id];
  const { data: focus } = useQuery<{ notification?: string }>({
    queryKey: key,
    queryFn: skipToken,
    enabled: false,
  });
  const [open, show] = useState(false);
  return (
    <>
      <button onClick={() => show(true)}>
        <Radio />
        {t("Ereignisquellen", "Event sources")}
      </button>
      {(open || focus?.notification) && !h.dialog && (
        <Registry
          key={h.user.id}
          notification={focus?.notification}
          close={() => {
            show(false);
            if (focus?.notification) cache.setQueryData(key, null);
          }}
        />
      )}
    </>
  );
}
