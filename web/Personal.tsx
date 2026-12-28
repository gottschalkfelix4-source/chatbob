import { useState } from "react";
import { Plus, Pencil, Trash2, History, Brain, Download } from "lucide-react";
import { useHub } from "./state";
import {
  type Obj,
  del,
  patch,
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
  const h = useHub(),
    o = d.o;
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
  if (forgetting || overview || off)
    return (
      <Modal title={t("Gedächtnis", "Memory")} close={h.close} size="medium">
        <Memory />
      </Modal>
    );
  if (suggest)
    return (
      <Helper
        body={{ kind: "memory", text: value, local: h.local }}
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
            const saved = await put("memory/" + (o?.id || "new"), {
              text: value,
              expires: until ? new Date(until).getTime() : null,
              source: d.source || null,
              base: o?.updated,
              message: d.message,
            });
            await invalidate("memory", "chats");
            h.close();
            d.onSaved?.();
            const label = t(
              "Im persönlichen Gedächtnis gespeichert",
              "Saved to personal memory",
            );
            if (saved.added || o)
              undoable(label, async () => {
                if (saved.added)
                  await del("memory/" + saved.id + "?base=" + saved.updated);
                else
                  await put("memory/" + o.id, {
                    text: o.text,
                    expires: o.expires,
                    source: o.source,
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
            onChange={(e) => set(e.target.value)}
          />
        </Field>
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
        <button className="primary">{t("Speichern", "Save")}</button>
      </form>
    </Modal>
  );
}
export function Memory() {
  const h = useHub(),
    prefs = h.user.prefs,
    { data, error } = useData<Obj[]>("memory"),
    [term, search] = useState(""),
    [deleting, remove] = useState<Obj>(),
    [source, both] = useState(false);
  const settings = (body: Obj) =>
    run(async () => {
      await patch("profile", body);
      await invalidate("boot");
    });
  const mode = prefs.memoryMode || "off";
  return (
    <div className="stack wide">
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
      <div className="formbar">
        <Find value={term} onChange={search} />
        <button
          onClick={() => saveText(JSON.stringify(data, null, 2), "memory.json")}
          disabled={!data?.length}
        >
          <Download />
          Export
        </button>
        <button
          className="danger"
          onClick={() => remove({ id: "all" })}
          disabled={!data?.length}
        >
          {t("Alle löschen", "Delete all")}
        </button>
      </div>
      {error ? (
        <Issue error={error} />
      ) : !data ? (
        <Busy />
      ) : data.length ? (
        <div className="dataList">
          {data
            .filter((a) => a.text.toLowerCase().includes(term.toLowerCase()))
            .map((a) => (
              <div className="entry" key={a.id}>
                <div className="entryName">
                  <strong>{a.text}</strong>
                  <small>
                    {a.status === "automatic"
                      ? t("Automatisch", "Automatic")
                      : t("Bestätigt", "Confirmed")}{" "}
                    · {date(a.updated)} · {t("Zuletzt verwendet", "Last used")}{" "}
                    {date(a.used)}
                    {a.expires
                      ? " · " + t("Bis", "Until") + " " + date(a.expires)
                      : ""}
                  </small>
                </div>
                {a.source && (
                  <Icon
                    label={t("Ursprung", "Source")}
                    onClick={() => h.select(a.source)}
                  >
                    <History />
                  </Icon>
                )}
                <Icon
                  label={t("Bearbeiten", "Edit")}
                  disabled={mode === "off"}
                  onClick={() => h.open("memory", { o: a })}
                >
                  <Pencil />
                </Icon>
                <Icon
                  label={t("Vergessen", "Forget")}
                  onClick={() => remove(a)}
                >
                  <Trash2 />
                </Icon>
              </div>
            ))}
        </div>
      ) : (
        <Empty
          icon={Brain}
          title={t("Noch keine Einträge", "No memories yet")}
        />
      )}
      {deleting && (
        <Modal
          title={t("Erinnerungen löschen?", "Delete memories?")}
          close={() => remove(undefined)}
        >
          <div className="stack">
            <p>
              {deleting.text ||
                t(
                  "Alle persönlichen Erinnerungen werden entfernt.",
                  "All your memories will be removed.",
                )}
            </p>
            <p>
              {t(
                "Der Ursprungschat bleibt erhalten und wird von der persönlichen Verlaufssuche ausgeschlossen.",
                "Source chats remain but are excluded from personal history search.",
              )}
            </p>
            {(deleting.source || deleting.id === "all") && (
              <CheckBox
                label={t(
                  "Zugehörige Ursprungschats ebenfalls in den Papierkorb legen",
                  "Also trash the source chats",
                )}
                value={source}
                onChange={both}
              />
            )}
            <Action
              className="danger"
              onRun={async () => {
                await del(
                  "memory/" +
                    deleting.id +
                    "?source=" +
                    source +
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
