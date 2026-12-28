import { useEffect, useRef, useState } from "react";
import {
  Globe,
  ArrowRight,
  ExternalLink,
  Download,
  ChevronLeft,
  ChevronRight,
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
import { Busy, Issue, Field, Icon, Modal } from "./ui";
import { useHub } from "./state";
import "./browser-space.css";

interface Policy {
  hosts: string[];
  rev: string;
}
interface Visit {
  url: string;
  ticket: string;
  action: "read" | "handoff";
  expires: number;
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
  const [session, setSession] = useState<Obj>(),
    [pages, history] = useState<PageData[]>([]),
    [index, show] = useState(0);
  const [values, update] = useState<Record<string, string>>({}),
    [url, address] = useState("");
  const [pending, preview] = useState<Visit>(),
    [external, handoff] = useState(""),
    [hosts, edit] = useState<string>();
  const [busy, wait] = useState(false),
    [error, report] = useState<unknown>();
  const active = useRef(""),
    controller = useRef<AbortController | null>(null);
  const page = pages[index],
    blocked = h.local || h.temp;
  const scope = [h.project?.id, h.cid, h.local, h.temp].join("/");
  function discard() {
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
    show(0);
    update({});
    address("");
    handoff("");
    wait(false);
  }
  useEffect(() => {
    clear();
    return discard;
  }, [scope]);
  useEffect(() => {
    if (!session) return;
    const path = active.current;
    let alive = true;
    const check = () => {
      void call(path).catch((err) => {
        if (alive && active.current === path) {
          clear();
          report(err);
        }
      });
    };
    const timer = setInterval(check, 12000);
    window.addEventListener("focus", check);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [session]);
  async function perform(fn: (signal: AbortSignal) => Promise<void>) {
    if (busy) return;
    const ac = new AbortController();
    controller.current = ac;
    report(undefined);
    wait(true);
    try {
      await fn(ac.signal);
    } catch (err) {
      if (!ac.signal.aborted) report(err);
    } finally {
      if (controller.current === ac) {
        controller.current = null;
        wait(false);
      }
    }
  }
  function plan(target: string, action: "read" | "handoff" = "read") {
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
    controller.current?.abort();
    controller.current = null;
    wait(false);
    preview(undefined);
    if (active.current) void post(active.current + "/cancel").catch(() => {});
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
      setSession(packet.session);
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
  if (policy.error)
    return <Issue error={policy.error} retry={() => void policy.refetch()} />;
  if (!policy.data) return <Busy />;
  const list = policy.data;
  return (
    <section className="readingRoom stack">
      <div className="row wrap">
        <Globe />
        <h2>{t("Browser", "Browser")}</h2>
        <div className="grow" />
        {session && (
          <>
            <small>
              {session.steps} / {session.limit} · {t("Ende", "Ends")}{" "}
              {date(session.expires)}
            </small>
            {page && (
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
                  !Object.values(values).some(Boolean) ||
                  confirm(
                    t(
                      "Sitzung beenden und lokale Entwürfe verwerfen?",
                      "End session and discard local drafts?",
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
          {t(
            "Der Browser bleibt in lokalen und temporären Chats ausgeschaltet.",
            "Browsing is unavailable in local and temporary chats.",
          )}
        </p>
      ) : (
        <>
          {h.user.role === "admin" && !session && (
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
                <small>
                  {t(
                    "Änderungen beenden alle laufenden Browsersitzungen der Instanz.",
                    "Changes end all active browsing sessions on this instance.",
                  )}
                </small>
                <button
                  disabled={busy || hosts === undefined}
                  onClick={() =>
                    void perform(async () => {
                      await put("browser/targets", {
                        hosts: hosts?.split(/\s+/).filter(Boolean),
                        rev: list.rev,
                      });
                      await policy.refetch();
                      edit(undefined);
                    })
                  }
                >
                  {t("Ziele speichern", "Save sites")}
                </button>
              </div>
            </details>
          )}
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
          ) : external ? (
            <div className="stack tight">
              <h3>{t("Du übernimmst", "Your turn")}</h3>
              <p>
                {t(
                  "Die Sitzung pausiert. Dein eigener Browser verwendet dort seine Cookies. Eingaben aus Chatbob werden nicht übertragen.",
                  "Paused. Your own browser uses its cookies there. Chatbob sends no draft fields.",
                )}
              </p>
              <a
                href={external}
                target="_blank"
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
              >
                <ExternalLink /> {external}
              </a>
              <button onClick={() => handoff("")}>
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
                  disabled={busy}
                  onChange={(e) => address(e.target.value)}
                />
                <Icon
                  label={t("Ziel prüfen", "Check destination")}
                  disabled={busy || !url.trim()}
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
                      disabled={busy}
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
                  <button onClick={cancel}>{t("Abbrechen", "Cancel")}</button>
                </div>
              )}
            </>
          )}
          {page && (
            <div className="readingColumns">
              <article key={index}>
                <small>
                  {page.url} · {date(page.fetched)}
                </small>
                <h2>{page.title}</h2>
                {!external && (
                  <button
                    disabled={busy}
                    onClick={() => plan(page.url, "handoff")}
                  >
                    <ExternalLink />
                    {t("Übernehmen", "Take over")}
                  </button>
                )}
                {page.blocks.map((b, i) =>
                  b.kind === "heading" ? (
                    <h3 key={i}>{b.text}</h3>
                  ) : (
                    <p key={i}>
                      {b.kind === "list" ? "• " : ""}
                      {b.text}
                    </p>
                  ),
                )}
                {page.limited && (
                  <small>{t("Auszug gekürzt", "Excerpt shortened")}</small>
                )}
              </article>
              <aside className="stack">
                <Field label={t("Notizen zur Quelle", "Source notes")}>
                  <textarea
                    maxLength={5000}
                    value={values[index + ".note"] || ""}
                    onChange={(e) =>
                      update({ ...values, [index + ".note"]: e.target.value })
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
                              value={value}
                              maxLength={2500}
                              onChange={(e) => set(e.target.value)}
                            />
                          ) : f.type === "checkbox" ? (
                            <input
                              type="checkbox"
                              checked={!!value}
                              onChange={(e) => set(e.target.checked ? "✓" : "")}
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
                  </details>
                ))}
                {!!page.links.length && (
                  <div>
                    <h3>{t("Weiterlesen", "Read more")}</h3>
                    {page.links.map((l) => (
                      <button
                        className="readerLink"
                        key={l.url}
                        disabled={!!external || busy}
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
                        disabled={busy || !!external}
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
      {error != null && <Issue error={error} />}
    </section>
  );
}
