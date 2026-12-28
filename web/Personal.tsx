import { useEffect, useState } from "react";
import {
  Plus,
  Pencil,
  Trash2,
  History,
  Brain,
  Download,
  Pause,
  Play,
} from "lucide-react";
import { useHub } from "./state";
import {
  type Obj,
  call,
  del,
  patch,
  post,
  put,
  t,
  date,
  good,
  run,
  saveText,
  useData,
  invalidate,
  undoable,
} from "./api";
import {
  Action,
  Icon,
  Find,
  CheckBox,
  Empty,
  Busy,
  Issue,
  Modal,
  Field,
} from "./ui";
import { Helper } from "./Helper";
import { zone, wallTime } from "./Tasks";
export { parseTask, TaskModal, Tasks } from "./Tasks";

export function MemoryModal({ d }: { d: Obj }) {
  const h = useHub();
  const [o, select] = useState<Obj | undefined>(d.o);
  const [matches, review] = useState<Obj[]>([]);
  const [value, set] = useState(
    d.text?.replace(/^(merk[e]? dir,?( dass)? |remember (that )?)/i, "") ||
      o?.text ||
      "",
  );
  const [until, expires] = useState(
    o?.expires ? wallTime(new Date(o.expires), zone()) : "",
  );
  const [suggest, assist] = useState(false);
  const forgetting = /^(vergiss|forget)/i.test(d.text || ""),
    overview = /^was wei|^what do you|^ändere das|^change that/i.test(
      d.text || "",
    );
  const off = !h.user.prefs.memoryMode || h.user.prefs.memoryMode === "off";
  if (forgetting || overview || off || d.focus)
    return (
      <Modal title={t("Gedächtnis", "Memory")} close={h.close} size="medium">
        <Memory request={d.text} focus={d.focus} />
      </Modal>
    );
  if (suggest)
    return (
      <Helper
        body={{
          kind: "memory",
          text: value,
          local: !!(o?.local || h.local || d.local),
        }}
        close={() => assist(false)}
        accept={set}
      />
    );
  return (
    <Modal
      title={
        o
          ? t("Erinnerung bearbeiten", "Edit memory")
          : t("Im persönlichen Gedächtnis speichern", "Save to personal memory")
      }
      close={h.close}
    >
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            if (!o) {
              const { matches } = await post<{ matches: Obj[] }>(
                "memory/check",
                { text: value },
              );
              if (matches.length && !matches.some((m) => m.duplicate)) {
                review(matches);
                return;
              }
            }
            const saved = await put("memory/" + (o?.id || "new"), {
              text: value,
              expires: until ? new Date(until).getTime() : null,
              source: d.source || null,
              local: !!(o?.local || d.local || (!o && h.local)),
              base: o?.updated,
              message: d.message,
            });
            await invalidate("memory", "chats");
            h.close();
            d.onSaved?.();
            if (saved.duplicate) {
              good(
                t(
                  "Bereits gespeichert. Der bestehende Eintrag bleibt unverändert.",
                  "Already saved. The existing memory is unchanged.",
                ),
              );
              return;
            }
            const label = t(
              "Im persönlichen Gedächtnis gespeichert",
              "Saved to personal memory",
            );
            if (saved.added || o)
              undoable(label, async () => {
                if (saved.added)
                  await del("memory/" + saved.id + "?base=" + saved.updated);
                else if (o)
                  await put("memory/" + o.id, {
                    text: o.text,
                    expires: o.expires,
                    source: o.sourceAvailable ? o.source : null,
                    base: saved.updated,
                  });
                await invalidate("memory", "chats");
                good(t("Rückgängig gemacht", "Undone"));
              });
            else good(label);
          });
        }}
      >
        {o && o.text !== value && (
          <small>
            {t("Ersetzt", "Replaces")} · {o.text}
          </small>
        )}
        <Field label={t("Inhalt", "Content")}>
          <textarea
            autoFocus
            maxLength={800}
            required
            value={value}
            onChange={(e) => {
              set(e.target.value);
              review([]);
            }}
          />
        </Field>
        {!!matches.length && (
          <div className="stack" role="status">
            <strong>
              {t("Ähnliche Präferenz gefunden", "Similar preference found")}
            </strong>
            <small>
              {t(
                "Wähle den bisherigen Eintrag aus oder ändere deinen Text.",
                "Choose which entry to replace or edit your text.",
              )}
            </small>
            {matches.map((m) => (
              <button
                type="button"
                key={m.id}
                onClick={() => {
                  select(m);
                  if (!until && m.expires)
                    expires(wallTime(new Date(m.expires), zone()));
                  review([]);
                }}
              >
                {t("Ersetzen", "Replace")} · {m.text}
              </button>
            ))}
          </div>
        )}
        {o?.paused && (
          <small>
            {t("Der Eintrag bleibt pausiert.", "This memory will stay paused.")}
          </small>
        )}
        {(o?.local || d.local || (!o && h.local)) && (
          <small>{t("Nur für lokale Antworten", "Local answers only")}</small>
        )}
        {h.catalog.services.memory && !h.temp && !h.project && !d.source && (
          <button
            type="button"
            disabled={!value.trim()}
            onClick={() => assist(true)}
          >
            {t("Knapp formulieren lassen", "Rephrase concisely")}
          </button>
        )}
        <Field label={t("Gültig bis (optional)", "Expires (optional)")}>
          <input
            type="datetime-local"
            value={until}
            onChange={(e) => expires(e.target.value)}
          />
        </Field>
        <button className="primary" disabled={!!matches.length}>
          {t("Speichern", "Save")}
        </button>
      </form>
    </Modal>
  );
}
export function Memory({
  request = "",
  focus,
}: { request?: string; focus?: string } = {}) {
  const h = useHub(),
    prefs = h.user.prefs,
    { data, error } = useData<Obj[]>("memory"),
    [term, search] = useState(""),
    [focused, setFocused] = useState(focus),
    [filter, choose] = useState(
      /\b(stil|style)\b/i.test(request)
        ? "style"
        : /\b(sprache|language)\b/i.test(request)
          ? "language"
          : /\b(währung|currency)\b/i.test(request)
            ? "currency"
            : "",
    ),
    [index, measured] = useState<Obj>(),
    [deleting, remove] = useState<Obj>(),
    [source, both] = useState(false);
  useEffect(() => {
    void invalidate("memory");
  }, [focus]);
  const preview = (entry: Obj) =>
    run(async () => {
      both(false);
      remove({ ...entry, ...(await call("memory/" + entry.id + "/impact")) });
    });
  const settings = (body: Obj) =>
    run(async () => {
      await patch("profile", body);
      if ("historySearch" in body) measured(undefined);
      await invalidate("boot");
    });
  const mode = prefs.memoryMode || "off";
  const shown = data?.filter(
    (a) =>
      (!focused || a.id === focused) &&
      a.text.toLowerCase().includes(term.toLowerCase()) &&
      (!filter ||
        a.topic === filter ||
        a.status === filter ||
        (filter === "paused" && a.paused) ||
        (filter === "local" && a.local)),
  );
  return (
    <div className="stack wide">
      {focused && (
        <div className="row wrap">
          <small>
            {data && !data.some((x) => x.id === focused)
              ? t(
                  "Diese Erinnerung ist nicht mehr verfügbar.",
                  "This memory is no longer available.",
                )
              : t(
                  "Aktueller Stand der Erinnerung zu dieser Antwort",
                  "Current memory associated with this answer",
                )}
          </small>
          <button onClick={() => setFocused(undefined)}>
            {t("Alle anzeigen", "Show all")}
          </button>
        </div>
      )}
      <div className="subheading">
        <h2>{t("Persönliches Gedächtnis", "Personal memory")}</h2>
        <button
          disabled={mode === "off"}
          className="primary"
          onClick={() => h.open("memory")}
        >
          <Plus />
          {t("Eintrag", "Memory")}
        </button>
      </div>
      <Field
        label={t("Neue Erinnerungen", "New memories")}
        hint={t(
          "Ausschalten lässt vorhandene Einträge gespeichert. In temporären Chats und Projekten bleiben sie ungenutzt.",
          "Turning memory off keeps existing entries. Temporary chats and projects exclude them.",
        )}
      >
        <select
          value={mode}
          onChange={(e) => settings({ memoryMode: e.target.value })}
        >
          <option value="off">{t("Aus", "Off")}</option>
          <option value="explicit">
            {t("Nur auf ausdrücklichen Wunsch", "On explicit request")}
          </option>
          <option value="ask">
            {t("Vor dem Speichern fragen", "Ask before saving")}
          </option>
          <option value="auto">
            {t(
              "Automatisch für unkritische Präferenzen",
              "Automatic for low-risk preferences",
            )}
          </option>
        </select>
      </Field>
      {["ask", "auto"].includes(mode) && (
        <small>
          {t(
            "Nur eindeutige Sätze zur Sprache, Länge oder Währung im privaten Chat. Bei Widersprüchen entscheidet immer der Benutzer.",
            "Only clear, standalone preferences for language, length or currency in private chats. Conflicts always require confirmation.",
          )}
        </small>
      )}
      <CheckBox
        label={t(
          "Gespeicherte Präferenzen für Antworten verwenden",
          "Use preferences for replies",
        )}
        disabled={mode === "off"}
        value={mode !== "off" && prefs.useMemory !== false}
        onChange={(v) => settings({ useMemory: v })}
      />
      <CheckBox
        label={t(
          "In früheren privaten Chats suchen",
          "Search earlier private chats",
        )}
        value={prefs.historySearch}
        onChange={(v) => settings({ historySearch: v })}
      />
      <small>
        {t(
          "Diese Suche ist unabhängig vom Speichern. Beim Ausschalten wird der Suchindex entfernt. Chats und Erinnerungen bleiben erhalten.",
          "History search is separate from saving memories. Turning it off removes the index and keeps your conversations and memories.",
        )}
      </small>
      {prefs.historySearch && (
        <div className="row wrap">
          <Action onRun={async () => measured(await post("memory/reindex"))}>
            {t("Verlauf neu indexieren", "Rebuild history index")}
          </Action>
          {index && (
            <small role="status">
              {t("Lokal aktualisiert", "Rebuilt locally")} · {date(index.at)} ·{" "}
              {index.messages} {t("Beiträge aus", "messages from")}{" "}
              {index.chats} Chats
            </small>
          )}
        </div>
      )}
      <div className="formbar">
        <Find value={term} onChange={search} />
        <select
          aria-label={t("Erinnerungen filtern", "Filter memories")}
          value={filter}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="">{t("Alle Einträge", "All memories")}</option>
          <option value="automatic">{t("Automatisch", "Automatic")}</option>
          <option value="confirmed">{t("Bestätigt", "Confirmed")}</option>
          <option value="paused">{t("Pausiert", "Paused")}</option>
          <option value="local">{t("Nur lokal", "Local only")}</option>
          <option value="style">{t("Stil", "Style")}</option>
          <option value="language">{t("Sprache", "Language")}</option>
          <option value="currency">{t("Währung", "Currency")}</option>
          <option value="format">{t("Format", "Format")}</option>
        </select>
        <button
          onClick={() => saveText(JSON.stringify(data, null, 2), "memory.json")}
          disabled={!data?.length || !!focused}
        >
          <Download />
          Export
        </button>
        <button
          className="danger"
          onClick={() => preview({ id: "all" })}
          disabled={!data?.length || !!focused}
        >
          {t("Alle löschen", "Delete all")}
        </button>
      </div>
      {error ? (
        <Issue error={error} />
      ) : !data ? (
        <Busy />
      ) : shown?.length ? (
        <div className="dataList">
          {shown.map((a) => (
            <div className="entry" key={a.id} style={{ flexWrap: "wrap" }}>
              <div className="entryName" style={{ flex: "1 1 270px" }}>
                <strong>{a.text}</strong>
                <small>
                  {a.status === "automatic"
                    ? t("Automatisch", "Automatic")
                    : t("Bestätigt", "Confirmed")}{" "}
                  {a.paused && <> · {t("Pausiert", "Paused")}</>}
                  {a.local && <> · {t("Nur lokal", "Local only")}</>}
                  {a.source && !a.sourceAvailable && (
                    <>
                      {" "}
                      · {t("Ursprung nicht verfügbar", "Source unavailable")}
                    </>
                  )}
                </small>
                <small>
                  {t("Erstellt", "Created")} {date(a.created)} ·{" "}
                  {t("Geändert", "Updated")} {date(a.updated)} ·{" "}
                  {t("Zuletzt verwendet", "Last used")} {date(a.used)}
                  {a.expires
                    ? " · " + t("Bis", "Until") + " " + date(a.expires)
                    : ""}
                </small>
              </div>
              <div className="row wrap">
                {a.sourceAvailable && (
                  <Icon
                    label={t("Ursprung", "Source")}
                    onClick={() => h.select(a.source)}
                  >
                    <History />
                  </Icon>
                )}
                <Icon
                  label={
                    a.paused
                      ? t("Wieder verwenden", "Resume")
                      : t("Pausieren", "Pause")
                  }
                  onClick={() =>
                    run(async () => {
                      await patch("memory/" + a.id, {
                        base: a.updated,
                        paused: !a.paused,
                      });
                      await invalidate("memory", "chats");
                    })
                  }
                >
                  {a.paused ? <Play /> : <Pause />}
                </Icon>
                <Icon
                  label={t("Bearbeiten", "Edit")}
                  disabled={mode === "off"}
                  onClick={() => h.open("memory", { o: a })}
                >
                  <Pencil />
                </Icon>
                <Icon
                  label={t("Vergessen", "Forget")}
                  onClick={() => preview(a)}
                >
                  <Trash2 />
                </Icon>
              </div>
            </div>
          ))}
        </div>
      ) : data.length ? (
        <button
          onClick={() => {
            search("");
            choose("");
            setFocused(undefined);
          }}
        >
          {t(
            "Keine Treffer · Filter zurücksetzen",
            "No matches · Reset filters",
          )}
        </button>
      ) : (
        <Empty
          icon={Brain}
          title={t("Noch keine Einträge", "No memories yet")}
        />
      )}
      {deleting && (
        <Modal
          title={t("Erinnerungen löschen?", "Delete memories?")}
          close={() => {
            remove(undefined);
            both(false);
          }}
        >
          <div className="stack">
            <p>
              {deleting.text ||
                t(
                  "Alle persönlichen Erinnerungen werden entfernt.",
                  "All your memories will be removed.",
                )}
            </p>
            <small>
              {deleting.count}{" "}
              {t("Erinnerungen ausgewählt", "memories selected")}
            </small>
            <p>
              {t(
                "Betroffene Nachrichten und abgeleitete Antworten bleiben lesbar und werden künftig vom Modellkontext ausgeschlossen.",
                "Affected messages and derived answers stay readable and are excluded from future model context.",
              )}
            </p>
            {!!deleting.sources.length && (
              <>
                <p>
                  {t(
                    "Die folgenden Chats bleiben von der persönlichen Verlaufssuche ausgeschlossen. Im Papierkorb verlieren sie außerdem ihre Freigaben.",
                    "The following chats are excluded from history search. Moving them to trash also removes their shares.",
                  )}
                </p>
                <ul>
                  {deleting.sources.map((row: Obj) => (
                    <li key={row.id}>
                      {row.name} · {row.messages} {t("Nachrichten", "messages")}{" "}
                      · {row.grants} {t("Freigaben", "shares")}{" "}
                      {row.remaining > 0 && (
                        <>
                          {" "}
                          · {row.remaining}{" "}
                          {t(
                            "weitere Erinnerungen bleiben gespeichert",
                            "other memories stay saved",
                          )}
                        </>
                      )}{" "}
                      {row.busy && (
                        <> · {t("Antwort läuft", "Reply in progress")}</>
                      )}
                    </li>
                  ))}
                </ul>
                <CheckBox
                  label={t(
                    "Zugehörige Ursprungschats ebenfalls in den Papierkorb legen",
                    "Also trash the source chats",
                  )}
                  value={source}
                  disabled={!deleting.canTrash}
                  onChange={both}
                />
              </>
            )}
            <Action
              className="danger"
              onRun={async () => {
                await del(
                  "memory/" +
                    deleting.id +
                    "?source=" +
                    source +
                    "&impact=" +
                    deleting.version +
                    (deleting.updated ? "&base=" + deleting.updated : ""),
                );
                remove(undefined);
                both(false);
                await invalidate("memory", "items", "chats");
              }}
            >
              {t("Jetzt vergessen", "Forget now")}
            </Action>
          </div>
        </Modal>
      )}
    </div>
  );
}
