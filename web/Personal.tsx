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
import "./memoryIntent.css";
import { MemoryPreview } from "./MemoryPreview";
import { Helper } from "./Helper";
import { zone, wallTime } from "./Tasks";
export { parseTask, TaskModal, Tasks } from "./Tasks";

export function MemoryModal({ d }: { d: Obj }) {
  if (d.command) return <MemoryCommand key={d.text} d={d} />;
  return <MemoryEditor d={d} />;
}

function MemoryCommand({ d }: { d: Obj }) {
  const h = useHub();
  const [result, setResult] = useState<Obj>();
  const [error, setError] = useState<Error>();
  const [selected, select] = useState<Obj>();
  const [all, overview] = useState(false);
  const off = !h.user.prefs.memoryMode || h.user.prefs.memoryMode === "off";
  useEffect(() => {
    if (off || h.temp || h.project) return;
    const controller = new AbortController();
    void call<Obj>(
      "memory/intent",
      "POST",
      { text: d.text, source: d.source || null },
      controller.signal,
    )
      .then((data) => {
        if (!controller.signal.aborted) setResult(data);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e);
      });
    return () => controller.abort();
  }, [d.text, d.source, h.temp, h.project, off]);
  const title = t("Persönliches Gedächtnis", "Personal memory");
  if (h.temp || h.project)
    return (
      <Modal title={title} close={h.close}>
        <p>
          {t(
            "Dafür ist ein privater Chat erforderlich.",
            "This requires a private chat.",
          )}
        </p>
      </Modal>
    );
  if (off || all || result?.action === "overview")
    return (
      <Modal title={t("Gedächtnis", "Memory")} close={h.close} size="medium">
        <Memory />
      </Modal>
    );
  if (error || !result)
    return (
      <Modal title={title} close={h.close}>
        {error ? <Issue error={error} /> : <Busy />}
      </Modal>
    );
  const matches: Obj[] = result.matches;
  if (result.action === "remember") {
    return (
      <MemoryEditor
        d={{
          ...d,
          text: result.text,
          initial: matches.some((m) => m.duplicate) ? [] : matches,
        }}
      />
    );
  }
  const picked =
    selected ||
    (!result.choose && matches.length === 1 ? matches[0] : undefined);
  if (picked && result.action === "forget")
    return (
      <ForgetDialog
        entry={picked}
        close={h.close}
        onDeleted={() => {
          h.close();
          d.onSaved?.();
        }}
      />
    );
  if (picked)
    return (
      <MemoryEditor d={{ ...d, o: picked, text: result.text || picked.text }} />
    );
  return (
    <Modal title={title} close={h.close}>
      <div className="stack">
        <strong>
          {matches.length
            ? result.action === "forget"
              ? t(
                  "Welche Erinnerung möchtest du vergessen?",
                  "Which memory do you want to forget?",
                )
              : t(
                  "Welche Erinnerung möchtest du ändern?",
                  "Which memory do you want to change?",
                )
            : t(
                "Keine passende Erinnerung gefunden.",
                "No matching memory found.",
              )}
        </strong>
        {!matches.length && result.subject && <small>{result.subject}</small>}
        {result.text && (
          <p>
            {t("Neuer Inhalt", "New content")} · {result.text}
          </p>
        )}
        {matches.map((m) => (
          <button
            type="button"
            className="memoryCandidate"
            key={m.id}
            onClick={() => select(m)}
          >
            <span>{m.text}</span>
            <small>
              {date(m.updated)}
              {m.local && " · " + t("Nur lokal", "Local only")}
              {m.paused && " · " + t("Pausiert", "Paused")}
            </small>
          </button>
        ))}
        <small>
          {t("Bisher wurde nichts geändert.", "No changes have been made.")}
        </small>
        <button onClick={() => overview(true)}>
          {t("Alle Erinnerungen ansehen", "View all memories")}
        </button>
      </div>
    </Modal>
  );
}

function MemoryEditor({ d }: { d: Obj }) {
  const h = useHub();
  const [o, select] = useState<Obj | undefined>(d.o);
  const [matches, review] = useState<Obj[]>(d.initial || []);
  const [value, set] = useState(d.text ?? o?.text ?? "");
  const [until, expires] = useState(
    o?.expires ? wallTime(new Date(o.expires), zone()) : "",
  );
  const [suggest, assist] = useState(false);
  const off = !h.user.prefs.memoryMode || h.user.prefs.memoryMode === "off";
  if (off || d.focus)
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
          if (matches.length) return;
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
        {d.command && (
          <small>
            {t(
              "Erst beim Speichern wird das persönliche Gedächtnis geändert.",
              "Your personal memory changes only when you save.",
            )}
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
                className="memoryCandidate"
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
    [deleting, remove] = useState<Obj>();
  useEffect(() => {
    void invalidate("memory");
  }, [focus]);
  const preview = (entry: Obj) => remove(entry);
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
        hint={
          mode === "off"
            ? t(
                "Aus stoppt das Speichern und Verwenden. Deine bisherigen Einträge bleiben erhalten.",
                "Off stops saving and using memories. Your existing entries are kept.",
              )
            : mode === "explicit"
              ? t(
                  "Mit „Merk dir …“ oder „Eintrag“ öffnest du den Speicher-Dialog.",
                  "Use “Remember …” or “Memory” to open the save dialog.",
                )
              : mode === "ask"
                ? t(
                    "Du prüfst jeden Vorschlag im Chat und entscheidest, was gespeichert wird.",
                    "Review each suggestion in chat and decide what to save.",
                  )
                : t(
                    "Chatbob merkt sich klare Vorlieben und zeigt dir den gespeicherten Satz im Chat. Mit „Rückgängig“ entfernst du ihn sofort.",
                    "Chatbob saves clear preferences and shows the saved sentence in chat. Choose “Undo” to remove it immediately.",
                  )
        }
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
            "Nur eindeutige Sätze im privaten Chat, etwa zu Sprache, Antwortstil, Format, Währung, Einheiten oder genutzter Technik. Bei Widersprüchen fragt Chatbob nach.",
            "Only clear statements in private chats, such as preferences for language, style, format, currency, units or technology. Chatbob asks before replacing conflicting preferences.",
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
      {mode !== "off" && (
        <small>
          {t(
            "Dieser Schalter bestimmt, ob vorhandene Einträge Antworten beeinflussen. Automatisch gespeicherte Vorlieben werden passend zur Frage ausgewählt. Neue Erinnerungen kannst du unabhängig davon speichern. Temporäre Chats und Projekte bleiben ausgenommen.",
            "This controls whether existing entries inform replies. Automatic preferences are selected based on the question. You can still save new memories separately. Temporary chats and projects are excluded.",
          )}
        </small>
      )}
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
      {h.can("chat") && data && !focused && (
        <MemoryPreview
          key={JSON.stringify([
            h.user.id,
            mode,
            prefs.useMemory,
            prefs.historySearch,
            data.map((m) => [m.id, m.updated, m.paused, m.local]),
          ])}
          entries={data}
        />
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
          <option value="units">{t("Einheiten", "Units")}</option>
          <option value="technology">{t("Technik", "Technology")}</option>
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
        <ForgetDialog
          entry={deleting}
          close={() => remove(undefined)}
          onDeleted={() => remove(undefined)}
        />
      )}
    </div>
  );
}

function ForgetDialog({
  entry,
  close,
  onDeleted,
}: {
  entry: Obj;
  close: () => void;
  onDeleted: () => void;
}) {
  const [source, both] = useState(false);
  const [deleting, ready] = useState<Obj>();
  const [error, setError] = useState<Error>();
  useEffect(() => {
    const controller = new AbortController();
    void call<Obj>(
      "memory/" + entry.id + "/impact",
      "GET",
      undefined,
      controller.signal,
    )
      .then((data) => {
        if (!data.count)
          throw new Error(
            t(
              "Diese Erinnerung ist nicht mehr verfügbar.",
              "This memory is no longer available.",
            ),
          );
        if (!controller.signal.aborted) ready({ ...entry, ...data });
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e);
      });
    return () => controller.abort();
  }, [entry]);
  if (!deleting)
    return (
      <Modal title={t("Löschung prüfen", "Review deletion")} close={close}>
        {error ? <Issue error={error} /> : <Busy />}
      </Modal>
    );
  return (
    <Modal title={t("Erinnerungen löschen?", "Delete memories?")} close={close}>
      <div className="stack">
        <p>
          {deleting.text ||
            t(
              "Alle persönlichen Erinnerungen werden entfernt.",
              "All your memories will be removed.",
            )}
        </p>
        <small>
          {deleting.count} {t("Erinnerungen ausgewählt", "memories selected")}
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
                  {row.name} · {row.messages} {t("Nachrichten", "messages")} ·{" "}
                  {row.grants} {t("Freigaben", "shares")}{" "}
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
            onDeleted();
            good(
              t(
                "Aus dem persönlichen Gedächtnis entfernt",
                "Removed from personal memory",
              ),
            );
            await invalidate("memory", "items", "chats");
          }}
        >
          {t("Jetzt vergessen", "Forget now")}
        </Action>
      </div>
    </Modal>
  );
}
