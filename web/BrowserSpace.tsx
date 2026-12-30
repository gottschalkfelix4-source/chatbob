import { useEffect, useRef, useState } from "react";
import {
  Globe,
  ArrowRight,
  ExternalLink,
  Download,
  ChevronLeft,
  ChevronRight,
  Bookmark,
  BookmarkCheck,
} from "lucide-react";
import {
  type Obj,
  call,
  date,
  del,
  post,
  put,
  saveText,
  t,
  useData,
} from "./api";
import { Busy, Issue, Field, Icon, Modal, Tabs } from "./ui";
import { useHub } from "./state";
import InteractiveBrowser from "./InteractiveBrowser";
import "./browser-space.css";

interface Policy {
  hosts: string[];
  interactive?: string[];
  rev: string;
}
interface Visit {
  url: string;
  ticket: string;
  action: "read" | "handoff";
  expires: number;
  limit: number;
  warnings: { key: string; limit: string }[];
}
interface PageData {
  title: string;
  url: string;
  fetched: number;
  blocks: { kind: string; text: string }[];
  links: { name: string; url: string }[];
  forms: { label: string; type: string; options: string[] }[][];
  limited: boolean;
  blocked: number;
}
const base = "browser/sessions";
export default function BrowserSpace() {
  const h = useHub(),
    policy = useData<Policy>("browser/targets");
  const [mode, choose] = useState("read");
  const [interactiveHosts, activate] = useState<string[]>();
  const [live, setLive] = useState(false);
  const [session, setSession] = useState<Obj>(),
    [pages, history] = useState<PageData[]>([]),
    [index, show] = useState(0);
  const [values, update] = useState<Record<string, string>>({}),
    [url, address] = useState("");
  const [pins, mark] = useState<string[]>([]),
    [query, search] = useState(""),
    [focus, jump] = useState("");
  const article = useRef<HTMLElement>(null);
  const [pending, preview] = useState<Visit>(),
    [external, handoff] = useState(""),
    [hosts, edit] = useState<string>();
  const [busy, wait] = useState(false),
    [error, report] = useState<unknown>();
  const active = useRef(""),
    sequence = useRef(0),
    controller = useRef<AbortController | null>(null);
  const page = pages[index],
    isolated = !!h.project?.meta?.isolated,
    blocked = h.local || h.temp || isolated;
  const paused = !!external || !!session?.paused;
  const scope = [
    h.user.id,
    h.project?.id,
    h.cid,
    h.local,
    h.temp,
    isolated,
  ].join("/");
  const exhausted =
    session &&
    (session.steps >= session.limit || session.bytes >= session.maxBytes);
  const canExport = h.can("export");
  function discard() {
    sequence.current++;
    controller.current?.abort();
    controller.current = null;
    const path = active.current;
    active.current = "";
    if (path) void del(path).catch(() => {});
  }
  function clear() {
    discard();
    setSession(undefined);
    preview(undefined);
    history([]);
    mark([]);
    search("");
    jump("");
    show(0);
    update({});
    address("");
    handoff("");
    wait(false);
  }
  useEffect(() => {
    clear();
    setLive(false);
    choose("read");
    edit(undefined);
    activate(undefined);
    return discard;
  }, [scope]);
  function applyStatus(status: Obj) {
    setSession(status);
    if (!status.paused) handoff("");
    else preview(undefined);
  }
  async function refresh(path: string) {
    if (!path || active.current !== path) return;
    const operation = ++sequence.current;
    try {
      const current = await call<Obj>(path);
      if (active.current === path && operation === sequence.current)
        applyStatus(current);
    } catch (err) {
      if (active.current === path && operation === sequence.current) {
        clear();
        report(err);
      }
    }
  }
  useEffect(() => {
    if (!session) return;
    const path = active.current;
    const check = () => {
      if (!controller.current) void refresh(path);
    };
    const timer = setInterval(check, 12000);
    const expiry = setTimeout(
      () => {
        if (active.current === path) {
          clear();
          report(t("Browsersitzung beendet.", "Browser session ended."));
        }
      },
      Math.max(0, session.expires - Date.now()),
    );
    window.addEventListener("focus", check);
    return () => {
      clearTimeout(expiry);
      clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [session?.id, session?.expires]);
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(
      () => {
        preview(undefined);
        report(
          t(
            "Prüfung abgelaufen. Ziel erneut prüfen.",
            "Preview expired. Check the destination again.",
          ),
        );
      },
      Math.max(0, pending.expires - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [pending]);
  useEffect(() => {
    if (!focus) return;
    const target = article.current?.querySelector<HTMLElement>(
      '[data-passage="' + focus + '"]',
    );
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center" });
    jump("");
  }, [focus]);
  async function perform(fn: (signal: AbortSignal) => Promise<void>) {
    if (busy || controller.current) return;
    sequence.current++;
    const ac = new AbortController();
    controller.current = ac;
    report(undefined);
    wait(true);
    try {
      await fn(ac.signal);
    } catch (err) {
      if (!ac.signal.aborted) {
        report(err);
        await refresh(active.current);
      }
    } finally {
      if (controller.current === ac) {
        controller.current = null;
        wait(false);
      }
    }
  }
  function plan(target: string, action: "read" | "handoff" = "read") {
    if (paused || exhausted || pending) return;
    void perform(async (signal) => {
      if (!active.current) {
        const fresh = await post(base, {
          project: h.project?.id,
          chat: h.cid,
          local: h.local,
          temporary: h.temp,
        });
        const path = base + "/" + fresh.id;
        if (signal.aborted) {
          void del(path).catch(() => {});
          return;
        }
        active.current = path;
        setSession(fresh);
      }
      const p = await call<Visit>(
        active.current + "/plan",
        "POST",
        { url: target, action },
        signal,
      );
      if (!signal.aborted) preview(p);
    });
  }
  function cancel() {
    sequence.current++;
    controller.current?.abort();
    controller.current = null;
    preview(undefined);
    const path = active.current;
    if (!path) {
      wait(false);
      return;
    }
    wait(true);
    void post(path + "/cancel")
      .catch(() => {})
      .then(() => refresh(path))
      .finally(() => {
        if (active.current === path) wait(false);
      });
  }
  function resume() {
    void perform(async (signal) => {
      const status = await call<Obj>(
        active.current + "/resume",
        "POST",
        {},
        signal,
      );
      if (!signal.aborted) applyStatus(status);
    });
  }
  function visit(v: Visit) {
    void perform(async (signal) => {
      preview(undefined);
      const packet = await call(
        active.current + "/visit",
        "POST",
        { url: v.url, ticket: v.ticket, action: v.action },
        signal,
      );
      if (signal.aborted) return;
      applyStatus(packet.session);
      if (packet.handoff) {
        handoff(packet.handoff);
        return;
      }
      history([...pages, packet.page]);
      show(pages.length);
      address(packet.page.url);
    });
  }
  function switchTo(i: number) {
    show(i);
    address(pages[i].url);
    report(undefined);
  }
  function exportNotes() {
    const notes = pages.map((p, i) =>
      [
        p.title,
        p.url,
        date(p.fetched),
        values[i + ".note"] || "",
        ...p.forms.flatMap((form, j) =>
          form.map(
            (f, k) => f.label + " — " + (values[[i, j, k].join(".")] || ""),
          ),
        ),
      ].join("\n"),
    );
    saveText(notes.join("\n\n"), "Chatbob-Notizen.txt");
  }
  function toggle(key: string) {
    mark((prev) =>
      prev.includes(key)
        ? prev.filter((k) => k !== key)
        : prev.length < 36
          ? [...prev, key]
          : prev,
    );
  }
  const all = pages.flatMap((p, index) =>
    p.blocks.map((block, position) => ({
      p,
      index,
      position,
      key: index + "." + position,
      text: block.text,
    })),
  );
  const selected = all.filter((b) => pins.includes(b.key));
  const needle = query.trim().toLocaleLowerCase();
  const visible = needle
    ? all.filter((b) => b.text.toLocaleLowerCase().includes(needle))
    : selected;
  function bookmark(key: string, i: number) {
    const pinned = pins.includes(key);
    const label =
      (pinned
        ? t("Beleg entfernen", "Remove evidence")
        : t("Absatz merken", "Save passage")) +
      " · " +
      (i + 1);
    return (
      <Icon
        label={label}
        aria-pressed={pinned}
        disabled={!pinned && pins.length >= 36}
        onClick={() => toggle(key)}
      >
        {pinned ? <BookmarkCheck /> : <Bookmark />}
      </Icon>
    );
  }
  function exportEvidence() {
    const notes = selected.map(({ p, index, position, text }) =>
      [
        index + 1 + ". " + p.title,
        p.url,
        new Date(p.fetched).toISOString() +
          " · " +
          t("Absatz ", "Passage ") +
          (position + 1),
        text,
      ].join("\n"),
    );
    saveText(notes.join("\n\n"), "Chatbob-Belege.txt");
  }
  if (policy.error)
    return <Issue error={policy.error} retry={() => void policy.refetch()} />;
  if (!policy.data) return <Busy />;
  const list = policy.data;
  const candidates = Array.from(
    new Set(
      (hosts ?? list.hosts.join("\n"))
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean),
    ),
  );
  const enabled = interactiveHosts ?? list.interactive ?? [];
  return (
    <section className="readingRoom stack">
      <div className="row wrap">
        <Globe />
        <h2>{t("Browser", "Browser")}</h2>
        <div className="grow" />
        {session && (
          <>
            <small>
              {session.steps} / {session.limit} {t("Schritte", "steps")} ·{" "}
              {Math.ceil(session.bytes / 1024)} / {session.maxBytes / 1024} KiB
              · {t("Ende", "Ends")} {date(session.expires)}
            </small>
            {page && canExport && (
              <Icon
                label={t(
                  "Notizen und Entwürfe speichern",
                  "Save notes and drafts",
                )}
                onClick={exportNotes}
              >
                <Download />
              </Icon>
            )}
            <button
              onClick={() => {
                if (
                  (!pins.length && !Object.values(values).some(Boolean)) ||
                  confirm(
                    t(
                      "Sitzung beenden und lokale Belege und Entwürfe verwerfen?",
                      "End session and discard local evidence and drafts?",
                    ),
                  )
                )
                  clear();
              }}
            >
              {t("Beenden", "End session")}
            </button>
          </>
        )}
      </div>
      {blocked ? (
        <p>
          {isolated
            ? t(
                "Nur Projektwissen · Der Browser bleibt in diesem Projekt ausgeschaltet.",
                "Project knowledge only · The browser is disabled in this project.",
              )
            : t(
                "Der Browser bleibt in lokalen und temporären Chats ausgeschaltet.",
                "Browsing is unavailable in local and temporary chats.",
              )}
        </p>
      ) : (
        <>
          {!session && !live && (
            <Tabs
              tabs={{
                read: t("Lesen", "Read"),
                live: t("Interaktiv", "Interactive"),
              }}
              value={mode}
              change={choose}
            />
          )}
          {h.user.role === "admin" && !session && !live && (
            <details className="expand" open={!list.hosts.length || undefined}>
              <summary>
                {t("Erlaubte Ziele verwalten", "Manage allowed sites")}
              </summary>
              <div className="stack tight">
                <Field
                  label={t(
                    "Eine Domain pro Zeile, ohne Pfad oder Protokoll",
                    "One hostname per line, without a path or protocol",
                  )}
                >
                  <textarea
                    value={hosts ?? list.hosts.join("\n")}
                    placeholder="docs.example.org"
                    onChange={(e) => edit(e.target.value)}
                  />
                </Field>
                {candidates.length > 0 && (
                  <fieldset className="interactiveHosts">
                    <legend>
                      {t(
                        "Interaktive Anmeldung erlauben",
                        "Allow interactive sign-in",
                      )}
                    </legend>
                    <small>
                      {t(
                        "Nur für vertrauenswürdige Seiten aktivieren. Jede Sitzung bleibt auf eine Domain begrenzt.",
                        "Enable only for trusted sites. Each session is restricted to one hostname.",
                      )}
                    </small>
                    {candidates.map((host) => (
                      <label key={host} className="row">
                        <input
                          type="checkbox"
                          checked={enabled.includes(host)}
                          onChange={(e) =>
                            activate(
                              e.target.checked
                                ? [...enabled, host]
                                : enabled.filter((value) => value !== host),
                            )
                          }
                        />
                        {host}
                      </label>
                    ))}
                  </fieldset>
                )}
                <small>
                  {t(
                    "Änderungen beenden alle laufenden Browsersitzungen der Instanz.",
                    "Changes end all active browsing sessions on this instance.",
                  )}
                </small>
                <button
                  disabled={
                    busy ||
                    (hosts === undefined && interactiveHosts === undefined)
                  }
                  onClick={() =>
                    void perform(async () => {
                      await put("browser/targets", {
                        hosts: candidates,
                        interactive: candidates.filter((host) =>
                          enabled.includes(host),
                        ),
                        rev: list.rev,
                      });
                      await policy.refetch();
                      edit(undefined);
                      activate(undefined);
                    })
                  }
                >
                  {t("Ziele speichern", "Save sites")}
                </button>
              </div>
            </details>
          )}
          {mode === "live" ? (
            <InteractiveBrowser
              key={scope + "/" + list.rev}
              scope={{
                project: h.project?.id,
                chat: h.cid,
                local: h.local,
                temporary: h.temp,
              }}
              sites={list.interactive ?? []}
              active={setLive}
              administrator={h.user.role === "admin"}
            />
          ) : (
            <>
              {!session && (
                <p>
                  {t(
                    "Lies öffentliche Seiten und sammle Quellen. Jeder Abruf braucht deine Freigabe. Notizen und Formularentwürfe bleiben bis zum Verlassen dieser Ansicht im Tab.",
                    "Read public pages and collect sources. Approve each request. Notes and form drafts stay in this tab until you leave this view.",
                  )}
                </p>
              )}
              {list.hosts.length === 0 ? (
                <p>
                  {t(
                    "Noch keine Ziele freigegeben.",
                    "No sites have been approved.",
                  )}
                </p>
              ) : paused ? (
                <div className="stack tight">
                  <h3>{t("Du übernimmst", "Your turn")}</h3>
                  <p>
                    {t(
                      "Die Sitzung pausiert. Dein eigener Browser verwendet dort seine Cookies. Eingaben aus Chatbob werden nicht übertragen.",
                      "Paused. Your own browser uses its cookies there. Chatbob sends no draft fields.",
                    )}
                  </p>
                  {external && (
                    <a
                      href={external}
                      target="_blank"
                      rel="noopener noreferrer"
                      referrerPolicy="no-referrer"
                    >
                      <ExternalLink /> {external}
                    </a>
                  )}
                  <button disabled={busy} onClick={resume}>
                    {t("Lesen fortsetzen", "Resume reading")}
                  </button>
                </div>
              ) : (
                <>
                  <form
                    className="readerAddress"
                    onSubmit={(e) => {
                      e.preventDefault();
                      plan(url.trim());
                    }}
                  >
                    {pages.length > 1 && (
                      <div className="row">
                        <Icon
                          label={t("Zurück", "Back")}
                          disabled={index === 0 || busy}
                          onClick={() => switchTo(index - 1)}
                        >
                          <ChevronLeft />
                        </Icon>
                        <Icon
                          label={t("Vor", "Forward")}
                          disabled={index + 1 === pages.length || busy}
                          onClick={() => switchTo(index + 1)}
                        >
                          <ChevronRight />
                        </Icon>
                      </div>
                    )}
                    <input
                      type="url"
                      aria-label="URL"
                      placeholder={"https://" + list.hosts[0] + "/"}
                      value={url}
                      autoComplete="off"
                      spellCheck={false}
                      required
                      maxLength={2048}
                      disabled={busy || exhausted}
                      onChange={(e) => address(e.target.value)}
                    />
                    <Icon
                      label={t("Ziel prüfen", "Check destination")}
                      disabled={busy || exhausted || !url.trim()}
                      type="submit"
                    >
                      <ArrowRight />
                    </Icon>
                  </form>
                  {!page && (
                    <div className="row wrap">
                      {list.hosts.map((host) => (
                        <button
                          key={host}
                          disabled={busy || exhausted}
                          onClick={() => {
                            address("https://" + host + "/");
                            plan("https://" + host + "/");
                          }}
                        >
                          {host}
                        </button>
                      ))}
                    </div>
                  )}
                  {busy && (
                    <div className="row">
                      <Busy />
                      <button onClick={cancel}>
                        {t("Abbrechen", "Cancel")}
                      </button>
                    </div>
                  )}
                </>
              )}
              {exhausted && (
                <small role="status">
                  {t(
                    "Sitzungslimit erreicht. Gelesene Seiten und Entwürfe bleiben bis zum Ende dieser Sitzung verfügbar.",
                    "Session limit reached. Pages and drafts remain available until this session ends.",
                  )}
                </small>
              )}
              {page && (
                <details className="expand readerStudy">
                  <summary>
                    {t(
                      "Seiten durchsuchen und Belege vergleichen",
                      "Search pages and compare evidence",
                    )}{" "}
                    · {pins.length} / 36
                  </summary>
                  <div className="stack tight">
                    <Field
                      label={t(
                        "In gelesenen Seiten suchen",
                        "Search read pages",
                      )}
                    >
                      <input
                        type="search"
                        autoComplete="off"
                        maxLength={120}
                        value={query}
                        onChange={(e) => search(e.target.value)}
                      />
                    </Field>
                    <div className="spread wrap">
                      <small role="status">
                        {needle
                          ? visible.length +
                            " " +
                            t("Treffer", "matches") +
                            (visible.length > 40
                              ? t(
                                  " · erste 40 angezeigt",
                                  " · first 40 displayed",
                                )
                              : "")
                          : t(
                              "Markiere Absätze mit dem Lesezeichen. Gespeichert werden nur markierte Texte mit Quellenangabe.",
                              "Bookmark paragraphs. Only marked passages and their citations are exported.",
                            )}
                      </small>
                      {needle && (
                        <button onClick={() => search("")}>
                          {t(
                            "Nur gemerkte Absätze",
                            "Bookmarked passages only",
                          )}
                        </button>
                      )}
                      {canExport && (
                        <button
                          disabled={!pins.length}
                          onClick={exportEvidence}
                        >
                          <Download />
                          {t("Belege speichern", "Save evidence")}
                        </button>
                      )}
                    </div>
                    <div className="readerEvidence">
                      {visible.slice(0, 40).map((b) => (
                        <div className="readerPassage" key={b.key}>
                          {bookmark(b.key, b.position)}
                          <div>
                            <button
                              className="readerLink"
                              disabled={busy || paused}
                              onClick={() => {
                                switchTo(b.index);
                                jump(b.key);
                              }}
                            >
                              {b.index + 1}. {b.p.title} ·{" "}
                              {t("Absatz", "Passage")} {b.position + 1}
                              <small>
                                {b.p.url} · {date(b.p.fetched)}
                              </small>
                            </button>
                            <blockquote>{b.text}</blockquote>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </details>
              )}
              {page && (
                <div className="readingColumns">
                  <article key={index} ref={article}>
                    <small>
                      {page.url} · {date(page.fetched)}
                    </small>
                    <h2>{page.title}</h2>
                    {!paused && (
                      <button
                        disabled={busy || exhausted}
                        onClick={() => plan(page.url, "handoff")}
                      >
                        <ExternalLink />
                        {t("Übernehmen", "Take over")}
                      </button>
                    )}
                    {page.blocks.map((b, i) => {
                      const key = index + "." + i;
                      return (
                        <div
                          key={i}
                          tabIndex={-1}
                          data-passage={key}
                          className={
                            "readerPassage" +
                            (pins.includes(key) ? " pinned" : "")
                          }
                        >
                          {bookmark(key, i)}
                          {b.kind === "heading" ? (
                            <h3>{b.text}</h3>
                          ) : (
                            <p>
                              {b.kind === "list" ? "• " : ""}
                              {b.text}
                            </p>
                          )}
                        </div>
                      );
                    })}
                    {page.limited && (
                      <small>{t("Auszug gekürzt", "Excerpt shortened")}</small>
                    )}
                  </article>
                  <aside className="stack">
                    <Field label={t("Notizen zur Quelle", "Source notes")}>
                      <textarea
                        autoComplete="off"
                        maxLength={5000}
                        value={values[index + ".note"] || ""}
                        onChange={(e) =>
                          update({
                            ...values,
                            [index + ".note"]: e.target.value,
                          })
                        }
                      />
                    </Field>
                    {page.forms.map((form, j) => (
                      <details key={index + "." + j} className="expand">
                        <summary>
                          {t("Formularentwurf", "Form draft")} {j + 1}
                        </summary>
                        <small>
                          {t(
                            "Nur in diesem Tab. Keine Anmeldedaten eintragen.",
                            "Only in this tab. Never enter credentials.",
                          )}
                        </small>
                        {form.map((f, k) => {
                          const id = [index, j, k].join("."),
                            value = values[id] || "",
                            set = (s: string) => update({ ...values, [id]: s });
                          return (
                            <Field label={f.label} key={id}>
                              {f.type === "select" ? (
                                <select
                                  value={value}
                                  onChange={(e) => set(e.target.value)}
                                >
                                  <option value="">–</option>
                                  {f.options.map((o, l) => (
                                    <option key={l}>{o}</option>
                                  ))}
                                </select>
                              ) : f.type === "textarea" ? (
                                <textarea
                                  autoComplete="off"
                                  value={value}
                                  maxLength={2500}
                                  onChange={(e) => set(e.target.value)}
                                />
                              ) : f.type === "checkbox" ? (
                                <input
                                  type="checkbox"
                                  checked={!!value}
                                  onChange={(e) =>
                                    set(e.target.checked ? "✓" : "")
                                  }
                                />
                              ) : (
                                <input
                                  type={f.type}
                                  autoComplete="off"
                                  value={value}
                                  maxLength={500}
                                  onChange={(e) =>
                                    set(e.target.value.slice(0, 500))
                                  }
                                />
                              )}
                            </Field>
                          );
                        })}
                        <button
                          className="readerClear"
                          disabled={
                            !form.some(
                              (_, k) => values[[index, j, k].join(".")],
                            )
                          }
                          onClick={() => {
                            if (
                              confirm(
                                t(
                                  "Alle Eingaben in diesem Formular löschen?",
                                  "Clear all fields of this form?",
                                ),
                              )
                            ) {
                              const next = { ...values };
                              form.forEach(
                                (_, k) => delete next[[index, j, k].join(".")],
                              );
                              update(next);
                            }
                          }}
                        >
                          {t("Felder leeren", "Clear fields")}
                        </button>
                      </details>
                    ))}
                    {!!page.links.length && (
                      <div>
                        <h3>{t("Weiterlesen", "Read more")}</h3>
                        {page.links.map((l) => (
                          <button
                            className="readerLink"
                            key={l.url}
                            disabled={paused || busy || exhausted}
                            onClick={() => plan(l.url)}
                          >
                            {l.name}
                            <small>{new URL(l.url).hostname}</small>
                          </button>
                        ))}
                      </div>
                    )}
                    {!!page.blocked && (
                      <small>
                        {page.blocked} {t("Links gesperrt", "blocked links")}
                      </small>
                    )}
                    {pages.length > 1 && (
                      <div>
                        <h3>{t("Verlauf", "History")}</h3>
                        {pages.map((x, i) => (
                          <button
                            key={i}
                            className="readerLink"
                            disabled={busy || paused}
                            aria-current={i === index ? "page" : undefined}
                            onClick={() => switchTo(i)}
                          >
                            {i + 1}. {x.title}
                          </button>
                        ))}
                      </div>
                    )}
                  </aside>
                </div>
              )}
              {pending && (
                <Modal
                  title={
                    pending.action === "read"
                      ? t("Seite abrufen?", "Read page?")
                      : t("Seite übernehmen?", "Take over?")
                  }
                  close={cancel}
                >
                  <p>{pending.url}</p>
                  <small>
                    {t("Gültig bis", "Valid until")} {date(pending.expires)}
                    {pending.action === "read"
                      ? " · " + Math.floor(pending.limit / 1024) + " KiB"
                      : ""}
                  </small>
                  {pending.warnings?.length > 0 && (
                    <p role="status">
                      {t(
                        "Kontingent fast ausgeschöpft",
                        "Quota nearly exhausted",
                      )}{" "}
                      ·{" "}
                      {pending.warnings
                        .map((x) => x.limit + " (" + x.key + ")")
                        .join(", ")}
                    </p>
                  )}
                  <p>
                    {pending.action === "read"
                      ? t(
                          "Ein öffentlicher GET-Abruf von diesem Server. Keine Cookies, Skripte oder Anmeldedaten. Externe Kosten unbekannt.",
                          "One public GET from this server. No cookies, scripts or credentials. External costs unknown.",
                        )
                      : t(
                          "Chatbob prüft die Adresse und pausiert. Du öffnest die Seite anschließend selbst.",
                          "Chatbob checks the destination and pauses. Open the page yourself afterwards.",
                        )}
                  </p>
                  <div className="row end">
                    <button onClick={cancel}>{t("Abbrechen", "Cancel")}</button>
                    <button className="primary" onClick={() => visit(pending)}>
                      {pending.action === "read"
                        ? t("Einmal abrufen", "Read once")
                        : t("Übernahme vorbereiten", "Prepare handoff")}
                    </button>
                  </div>
                </Modal>
              )}
            </>
          )}
        </>
      )}
      {error != null && <Issue error={error} />}
    </section>
  );
}
