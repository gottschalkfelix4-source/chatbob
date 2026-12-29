import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Plus,
  Trash2,
  BookOpen,
  Search,
  CheckCheck,
  ListRestart,
} from "lucide-react";
import { t, lang, post, date, good, type Obj, type Msg } from "./api";
import { useHub } from "./state";
import { Action, CheckBox, Field, Icon, Issue, Modal } from "./ui";
import { ResearchProgress } from "./researchControls";
import "./research.css";
import ToolsSources from "./ToolsSources";

function domainList(v: string) {
  return v.split(/[,\s]+/).filter(Boolean);
}
function directLinks(text: string) {
  const found = new Set<string>();
  for (const match of text.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    let url = match[0].replace(/[.,;!?»”’]+$/u, "");
    const excess =
      (url.match(/\)/g)?.length || 0) - (url.match(/\(/g)?.length || 0);
    const trim = Math.min(excess, url.match(/\)+$/)?.[0].length || 0);
    if (trim > 0) url = url.slice(0, -trim);
    found.add(url);
    if (found.size === 6) break;
  }
  return [...found].join("\n");
}
function initialPlan(text: string) {
  const term = text.slice(0, 180);
  return term
    ? [
        term,
        term +
          (/\b(preis\w*|kosten\w*|kauf\w*|prices?|costs?)\b/i.test(term)
            ? t(" Hersteller Preislisten", " manufacturer price lists")
            : t(" Primärquelle Daten", " primary source data")),
        term +
          (/\b(preis\w*|kosten\w*|kauf\w*|prices?|costs?)\b/i.test(term)
            ? t(
                " unabhängiger Vergleich Nebenkosten",
                " independent comparison additional costs",
              )
            : t(" Kritik Gegenbelege", " criticism counterevidence")),
      ]
    : [""];
}
export function ResearchDialog({ d }: { d: Obj }) {
  const h = useHub(),
    services = h.catalog.services;
  const previous = d.previous as Msg | undefined;
  const prior: Obj[] = previous ? currentEvidence(previous).sources || [] : [];
  const [keep, select] = useState<number[]>(() =>
    prior.flatMap((s, i) =>
      ["snippet", "fulltext"].includes(s.kind) ? [i + 1] : [],
    ),
  );
  const [request, changeRequest] = useState<string>(d.text || "");
  const [questions, setQuestions] = useState<string[]>(previous ? [""] : []);
  const [removed, markRemoved] = useState(false);
  const [prepareError, setPrepareError] = useState("");
  const startText = String(d.text || "");
  const live = useRef(false);
  useEffect(() => {
    let active = true;
    live.current = true;
    if (!previous) {
      // Only our local parser sees the unmodified text. Never split it into
      // words here, which would disguise paths and encoded contact details.
      void post("research/terms", {
        text: Array.from(startText).slice(0, 4096).join(""),
        auto: true,
      })
        .then((preview) => {
          if (!active) return;
          markRemoved(preview.redacted);
          setQuestions(initialPlan(preview.query));
        })
        .catch(() => {
          if (!active) return;
          setQuestions([""]);
          setPrepareError(
            t(
              "Bitte öffentliche Suchbegriffe selbst eingeben.",
              "Please type public search terms.",
            ),
          );
        });
    }
    return () => {
      active = false;
      live.current = false;
    };
  }, [startText, previous?.id]);
  const [addresses, setAddresses] = useState(() => directLinks(startText));
  const [allow, include] = useState(""),
    [deny, exclude] = useState("");
  const [prefs, setPrefs] = useState<Obj>({
    web: !previous && !!services.search && !addresses,
    social: false,
    fulltext: true,
    language: lang,
    region: lang === "de" ? "DE" : "US",
    period: "",
    limit: Math.min(12, Math.max(6, keep.length + 2)),
    timeout: 40,
    connector: "",
    datedOnly: false,
    checkpoints: false,
    pages: null,
  });
  const [test, report] = useState<Obj>();
  const [waitingForSource, waiting] = useState(false);
  function update(key: string, value: unknown) {
    setPrefs((p) => ({ ...p, [key]: value }));
    report(undefined);
  }
  const urls = addresses
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean);
  const body = {
    ...prefs,
    allow: domainList(allow),
    deny: domainList(deny),
    urls,
    ...(previous && keep.length ? { previous: previous.id, keep } : {}),
  };
  const plan = [...new Set(questions.map((x) => x.trim()).filter(Boolean))];
  const minimum = urls.length + Number(!!prefs.connector) + keep.length;
  const tooMany =
    minimum > prefs.limit ||
    ((prefs.web || prefs.social) &&
      keep.length + Number(!!prefs.connector) >= prefs.limit);
  const pageLimit = prefs.pages ?? prefs.limit;
  const rounds = plan.length * (Number(prefs.web) + Number(prefs.social));
  const visits =
    prefs.fulltext && prefs.web
      ? Math.max(
          0,
          Math.min(
            prefs.limit - keep.length - Number(!!prefs.connector),
            pageLimit,
          ),
        )
      : urls.length;
  const invalid =
    waitingForSource ||
    h.local ||
    !request.trim() ||
    (!prefs.web && !prefs.social && !urls.length && !keep.length) ||
    ((prefs.web || prefs.social) && !plan.length) ||
    tooMany ||
    urls.length > pageLimit;
  return (
    <Modal
      title={t("Rechercheplan", "Research plan")}
      close={h.close}
      size="medium"
    >
      <form
        className="researchList"
        onSubmit={(e) => {
          e.preventDefault();
          if (!invalid) {
            h.close();
            void d.run(plan, body, request.trim());
          }
        }}
      >
        {previous ? (
          <>
            <Field label={t("Weiterführende Frage", "Follow-up question")}>
              <textarea
                rows={2}
                className="searchText"
                maxLength={4000}
                value={request}
                onChange={(e) => changeRequest(e.target.value)}
              />
            </Field>
            <fieldset className="researchSelection">
              <legend>{t("Gespeicherte Belege", "Saved sources")}</legend>
              <small>
                {t(
                  "Diese Auszüge werden mit ihrem bisherigen Abrufdatum übernommen. Neue Suchläufe sind optional. Der bisherige Chat bleibt im Verlauf.",
                  "Reuse these excerpts with their original retrieval dates. New searches are optional. Chat history is retained.",
                )}
              </small>
              {prior.map(
                (s, i) =>
                  ["snippet", "fulltext"].includes(s.kind) && (
                    <CheckBox
                      key={i}
                      label={
                        <>
                          <b>
                            [{i + 1}] {s.title}
                          </b>
                          <small>
                            {s.origin} · {date(s.fetched)}
                          </small>
                        </>
                      }
                      value={keep.includes(i + 1)}
                      onChange={(v) =>
                        select((old) =>
                          v ? [...old, i + 1] : old.filter((n) => n !== i + 1),
                        )
                      }
                    />
                  ),
              )}
            </fieldset>
          </>
        ) : (
          <strong className="researchHeading">{d.text}</strong>
        )}
        {h.local && (
          <Issue
            error={t(
              "Dieses Gespräch ist auf lokale Verarbeitung beschränkt.",
              "This conversation requires local processing.",
            )}
          />
        )}
        <div className="row wrap">
          <CheckBox
            label={t("Websuche", "Web search")}
            disabled={!services.search}
            value={prefs.web}
            onChange={(v) => update("web", v)}
          />
          <CheckBox
            label={t("Social-Suche", "Social search")}
            disabled={!services.social}
            value={prefs.social}
            onChange={(v) => update("social", v)}
          />
          <CheckBox
            label={t("Originalseiten aufrufen", "Open original sources")}
            disabled={!prefs.web}
            value={prefs.web && prefs.fulltext}
            onChange={(v) => update("fulltext", v)}
          />
          {(prefs.web || prefs.social) && (
            <CheckBox
              label={t(
                "Zwischen Suchläufen pausieren",
                "Pause between searches",
              )}
              value={prefs.checkpoints}
              onChange={(v) => update("checkpoints", v)}
            />
          )}
        </div>
        {prefs.checkpoints && (prefs.web || prefs.social) && (
          <small>
            {t(
              "Das Zeitlimit läuft während der Pause weiter. Du kannst offene Suchläufe abwählen oder bisherige Belege auswerten.",
              "The timer continues while paused. You can deselect pending searches or summarize the evidence so far.",
            )}
          </small>
        )}
        {!services.search && (
          <p className="caption">
            {t(
              "Kein Suchdienst eingerichtet. Du kannst öffentliche HTTPS-Seiten direkt prüfen.",
              "No search provider configured. You can still check public HTTPS pages directly.",
            )}
          </p>
        )}
        {!services.social && (
          <small>
            {t(
              "Kein autorisierter Social-Dienst.",
              "No authorized social service.",
            )}
          </small>
        )}
        {(prefs.web || prefs.social) && (
          <>
            <div className="stack tight">
              <small>
                {t(
                  "Nur diese Suchbegriffe gehen an die ausgewählten Suchdienste. Entferne persönliche Angaben.",
                  "Only the terms below are sent to the selected search services. Remove personal data.",
                )}
              </small>
              {!questions.length && (
                <small role="status">
                  {t(
                    "Suchbegriffe werden vorbereitet …",
                    "Preparing search terms…",
                  )}
                </small>
              )}
              {removed && (
                <small role="status">
                  {t(
                    "Mögliche private Angaben oder Links wurden aus den Suchbegriffen entfernt. Bitte prüfe die Auswahl.",
                    "Potentially private details or links were removed from the search terms. Please review them.",
                  )}
                </small>
              )}
              {prepareError && <small role="status">{prepareError}</small>}
              {questions.map((v, i) => (
                <div className="row" key={i}>
                  <span>{i + 1}.</span>
                  <input
                    aria-label={t("Suchfrage ", "Search query ") + (i + 1)}
                    value={v}
                    maxLength={260}
                    onChange={(e) => {
                      setQuestions(
                        questions.map((q, j) => (i === j ? e.target.value : q)),
                      );
                      report(undefined);
                    }}
                  />
                  <Icon
                    disabled={questions.length < 2}
                    label={t("Teilfrage entfernen", "Remove query")}
                    onClick={() =>
                      setQuestions(questions.filter((_, k) => k !== i))
                    }
                  >
                    <Trash2 />
                  </Icon>
                </div>
              ))}
              <div className="row wrap">
                <button
                  type="button"
                  className="quiet"
                  disabled={!questions.length || questions.length >= 6}
                  onClick={() => setQuestions([...questions, ""])}
                >
                  <Plus />
                  {t("Teilfrage", "Add query")}
                </button>
                {prefs.web && (
                  <Action
                    disabled={invalid}
                    onRun={async () => {
                      const settings = {
                        ...body,
                        previous: "",
                        keep: [],
                        urls: [],
                        social: false,
                        connector: "",
                        fulltext: false,
                      };
                      const source = services.search;
                      const preview = await post("research/terms", {
                        text: plan[0],
                        builtin: source.builtin ? settings : undefined,
                      });
                      if (!live.current) return;
                      if (!preview.query)
                        throw new Error(
                          t(
                            "Bitte öffentliche Suchbegriffe eingeben.",
                            "Please type public search terms.",
                          ),
                        );
                      if (
                        !confirm(
                          t(
                            "Erste Suchfrage senden an ",
                            "Send first query to ",
                          ) +
                            source.target +
                            " · " +
                            source.model +
                            "?\n\n" +
                            preview.query +
                            (preview.targets
                              ? "\n\n" + preview.targets.join("\n")
                              : ""),
                        )
                      )
                        return;
                      report(
                        await post("research/test", {
                          query: preview.query,
                          chat: h.cid,
                          project: h.project?.id,
                          search: settings,
                          consent: true,
                          connection: services.search.connection,
                          rev: services.search.rev,
                          profile: services.search.model,
                        }),
                      );
                    }}
                  >
                    <Search />
                    {t("Erste Frage testen", "Test first query")}
                  </Action>
                )}
              </div>
              {test && (
                <p role="status">
                  {test.count} {t("Treffer", "matches")} · {test.ms} ms ·{" "}
                  {test.message} · {test.query}
                </p>
              )}
            </div>
          </>
        )}
        <Field
          label={t("HTTPS-Seiten direkt prüfen", "Check HTTPS pages directly")}
          hint={t(
            "Eine Adresse pro Zeile. Keine privaten Links oder Sitzungscodes.",
            "One URL per line. Never include private links or session codes.",
          )}
        >
          <textarea
            className="searchText"
            rows={2}
            placeholder="https://…"
            value={addresses}
            onChange={(e) => setAddresses(e.target.value)}
          />
        </Field>
        {h.can("tools") && !h.temp && !h.local && (
          <ToolsSources
            select={(id) => update("connector", id)}
            waiting={waiting}
          />
        )}
        <details className="expand">
          <summary>
            {t(
              "Sprache, Region, Zeitraum und Domains",
              "Language, region, time period and domains",
            )}
          </summary>
          <div className="cols">
            <Field label={t("Sprache", "Language")}>
              <select
                value={prefs.language}
                onChange={(e) => update("language", e.target.value)}
              >
                <option value="de">Deutsch</option>
                <option value="en">English</option>
                <option value="fr">Français</option>
                <option value="it">Italiano</option>
                <option value="es">Español</option>
              </select>
            </Field>
            <Field label={t("Region (Ländercode)", "Region (country code)")}>
              <input
                pattern="[A-Z]{2}"
                maxLength={2}
                value={prefs.region}
                onChange={(e) => update("region", e.target.value.toUpperCase())}
              />
            </Field>
            <Field label={t("Zeitraum", "Time period")}>
              <select
                value={prefs.period}
                onChange={(e) => update("period", e.target.value)}
              >
                {Object.entries({
                  "": t("Beliebig", "Any"),
                  day: t("Tag", "Day"),
                  week: t("Woche", "Week"),
                  month: t("Monat", "Month"),
                  year: t("Jahr", "Year"),
                }).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("Quellenlimit", "Source limit")}>
              <input
                type="number"
                min={1}
                max={12}
                value={prefs.limit}
                onChange={(e) => update("limit", Number(e.target.value))}
              />
            </Field>
            <Field label={t("Erlaubte Domains", "Allowed domains")}>
              <input
                value={allow}
                placeholder="example.org, news.example"
                onChange={(e) => include(e.target.value)}
              />
            </Field>
            <Field label={t("Gesperrte Domains", "Blocked domains")}>
              <input value={deny} onChange={(e) => exclude(e.target.value)} />
            </Field>
            <Field label={t("Zeitlimit in Sekunden", "Time limit in seconds")}>
              <input
                type="number"
                min={3}
                max={120}
                value={prefs.timeout}
                onChange={(e) => update("timeout", Number(e.target.value))}
              />
            </Field>
            <Field
              label={t("Seitenlimit je Modell", "Page limit per model")}
              hint={t(
                "Leer lassen für das Quellenlimit. Direkte Links zählen mit.",
                "Leave blank to use the source limit. Direct links count toward this limit.",
              )}
            >
              <input
                type="number"
                min={0}
                max={12}
                placeholder={String(prefs.limit)}
                value={prefs.pages ?? ""}
                onChange={(e) =>
                  update(
                    "pages",
                    e.target.value === "" ? null : Number(e.target.value),
                  )
                }
              />
            </Field>
            <CheckBox
              label={t(
                "Nur Treffer mit Veröffentlichungsdatum",
                "Only results with a publication date",
              )}
              value={prefs.datedOnly}
              onChange={(v) => update("datedOnly", v)}
            />
          </div>
        </details>
        <div className="researchInfo caption">
          {prefs.web && <p>{services.search?.target}</p>}
          {prefs.social && <p>{services.social?.target}</p>}
          {(rounds > 0 || visits > 0) && (
            <p>
              {t("Je Modell maximal", "Per model, up to")} {rounds}{" "}
              {rounds === 1
                ? t("Suchlauf", "search")
                : t("Suchläufe", "searches")}{" "}
              · {visits}{" "}
              {visits === 1
                ? t("Seitenabruf", "page visit")
                : t("Seitenabrufe", "page visits")}{" "}
              · {prefs.timeout} s
              {h.models.length > 1 && (
                <>
                  {" "}
                  · {h.models.length} {t("Modelle", "models")}
                </>
              )}
            </p>
          )}
          {prefs.web && services.search?.builtin && (
            <small>
              {t(
                "Ein Suchlauf kann mehrere öffentliche Suchdienste anfragen. Die Versandvorschau zeigt alle Ziele.",
                "A search may contact multiple public services. Review all recipients before sending.",
              )}
            </small>
          )}
          {tooMany && (
            <Issue
              error={t(
                "Erhöhe das Quellenlimit oder entferne eine Quelle.",
                "Increase the source limit or remove a source.",
              )}
            />
          )}
          {urls.length > pageLimit && (
            <Issue
              error={t(
                "Das Seitenlimit muss alle direkten Links abdecken.",
                "The page limit must cover all direct links.",
              )}
            />
          )}
          <p>
            {!rounds && !urls.length
              ? t(
                  "Keine neuen Webabrufe. Die Modellkosten folgen in der Versandvorschau.",
                  "No new web requests. See the sending preview for model costs.",
                )
              : t(
                  "Suchkosten und Preise für Seitenzugriffe sind unbekannt. Die Modellkosten folgen in der Versandvorschau.",
                  "Search and page fees are unknown. See the sending preview for model costs.",
                )}
          </p>
        </div>
        <div className="formbuttons">
          <button type="button" onClick={h.close}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="primary" disabled={invalid}>
            {t("Versand prüfen", "Review before sending")}
            <ArrowRight />
          </button>
        </div>
      </form>
    </Modal>
  );
}
function currentEvidence(m: Msg): Obj {
  return m.meta.sources?.length
    ? m.meta
    : m.meta.events
        ?.slice()
        .reverse()
        .find((e: Obj) => e.packet)?.packet || {};
}
export function ResearchActivity({
  m,
  researchAgain,
}: {
  m: Msg;
  researchAgain?: (text: string, questions: string[], search: Obj) => void;
}) {
  const h = useHub(),
    e = currentEvidence(m),
    [finishing, set] = useState(false);
  if (!e.sources?.length && !e.research) return null;
  const running = ["waiting", "running"].includes(m.state);
  const active =
    running &&
    !m.text &&
    (!e.research ||
      ["running", "pausing", "paused"].includes(e.research.status));
  const owner = m.owner === h.user.id && h.can("research") && h.can("web");
  const again =
    researchAgain &&
    owner &&
    h.can("web") &&
    h.can("research") &&
    !running &&
    h.chat?.editable &&
    h.chat.owner === h.user.id &&
    !h.local &&
    !m.meta.omitFromContext &&
    e.sources?.some((s: Obj) => ["snippet", "fulltext"].includes(s.kind));
  return (
    <div className="researchStage">
      {e.research && (
        <ResearchProgress
          id={m.id}
          flow={e.research}
          owner={owner}
          running={running}
          count={e.sources?.length || 0}
        />
      )}
      {e.conflicts?.length > 0 && (
        <span className="tag warn">
          {e.conflicts.length}{" "}
          {t("mögliche Widersprüche", "possible conflicts")}
        </span>
      )}
      {m.meta.citationReview?.numbers > 0 && (
        <small className="sourceIssue">
          {t(
            "Einzelne Zahlen fehlen im zitierten Text.",
            "Some numbers are missing from the cited text.",
          )}
        </small>
      )}
      {m.meta.uncited && (
        <small>
          {t(
            "Einzelne Quellenverweise fehlen oder sind ungültig.",
            "Some citations are missing or invalid.",
          )}
        </small>
      )}
      {e.sources?.length > 0 && (
        <button
          onClick={() => h.open("sources", { m, index: -1, researchAgain })}
        >
          <BookOpen />
          {t("Quellen", "Sources")} ({e.sources.length})
        </button>
      )}
      {again && (
        <button
          type="button"
          onClick={() =>
            h.open("research", {
              previous: m,
              text: t(
                "Werte die ausgewählten Belege aus. Welche Fragen bleiben offen?",
                "Evaluate the selected evidence. Which questions remain open?",
              ),
              run: (questions: string[], search: Obj, text: string) =>
                researchAgain?.(text, questions, search),
            })
          }
        >
          <ListRestart />
          {t("Mit Belegen weiterarbeiten", "Continue with evidence")}
        </button>
      )}
      {active && m.owner === h.user.id && e.sources?.length > 0 && (
        <Action
          disabled={finishing}
          onRun={async () => {
            await post("research/" + m.id + "/complete");
            set(true);
            good(t("Auswertung angefordert", "Summary requested"));
          }}
        >
          <CheckCheck />
          {t("Jetzt auswerten", "Summarize now")}
        </Action>
      )}
    </div>
  );
}
export { SourcesDialog } from "./ResearchEvidence";
