import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Plus,
  Trash2,
  BookOpen,
  Download,
  ExternalLink,
  Search,
  CheckCheck,
} from "lucide-react";
import {
  t,
  lang,
  post,
  save,
  date,
  good,
  useData,
  type Obj,
  type Msg,
} from "./api";
import { useHub } from "./state";
import { Action, CheckBox, Field, Icon, Issue, Modal } from "./ui";
import "./research.css";

function domainList(v: string) {
  return v.split(/[,\s]+/).filter(Boolean);
}
function initialPlan(text: string) {
  const term = text
    .replace(
      /https?:\/\/\S+|\S+@\S+|(?:[A-Za-z]:[\\/]|\/|\\\\)\S+|(?:sk-|bearer\s+)\S+/gi,
      " ",
    )
    .replace(/[^\p{N}\p{L}\s-]/gu, " ")
    .split(/\s+/)
    .filter(
      (w) =>
        w.length >= 3 &&
        !/^(wie|bitte|welche|what|the|eine|und|oder|ist|über|gibt|was|aus|für|please|are|wer|hat|dem|der|das|die|and|mit|zum|von|show|find|recherchiere)$/i.test(
          w,
        ),
    )
    .slice(0, 12)
    .join(" ")
    .slice(0, 180);
  return term
    ? [
        term,
        term + t(" Primärquelle Daten", " primary source data"),
        term + t(" Kritik Gegenbelege", " criticism counterevidence"),
      ]
    : [""];
}
export function ResearchDialog({ d }: { d: Obj }) {
  const h = useHub(),
    services = h.catalog.services;
  const [questions, setQuestions] = useState<string[]>(() =>
    initialPlan(d.text || ""),
  );
  const [addresses, setAddresses] = useState(() =>
    ((d.text as string).match(/https:\/\/[^\s<>]+/g) || [])
      .slice(0, 6)
      .join("\n"),
  );
  const [allow, include] = useState(""),
    [deny, exclude] = useState("");
  const [prefs, setPrefs] = useState<Obj>({
    web: !!services.search && !addresses,
    social: false,
    fulltext: true,
    language: lang,
    region: lang === "de" ? "DE" : "US",
    period: "",
    limit: 6,
    timeout: 40,
    connector: "",
  });
  const [test, report] = useState<Obj>();
  const resultList = useData<Obj[]>(
    h.can("tools") && !h.temp ? "tool-actions" : "",
  );
  const results =
    resultList.data?.filter(
      (x) =>
        x.source &&
        x.project === (h.project?.id || null) &&
        (!x.chat || x.chat === h.cid),
    ) || [];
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
  };
  const plan = questions.map((x) => x.trim()).filter(Boolean);
  const invalid =
    h.local ||
    (!prefs.web && !prefs.social && !urls.length) ||
    ((prefs.web || prefs.social) && !plan.length) ||
    urls.length + Number(!!prefs.connector) > prefs.limit;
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
            void d.run(plan, body);
          }
        }}
      >
        <strong className="researchHeading">{d.text}</strong>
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
            value={prefs.fulltext}
            onChange={(v) => update("fulltext", v)}
          />
        </div>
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
                  disabled={questions.length >= 6}
                  onClick={() => setQuestions([...questions, ""])}
                >
                  <Plus />
                  {t("Teilfrage", "Add query")}
                </button>
                {prefs.web && (
                  <Action
                    disabled={invalid}
                    onRun={async () => {
                      if (
                        !confirm(
                          t(
                            "Erste Suchfrage senden an ",
                            "Send first query to ",
                          ) +
                            services.search.target +
                            " · " +
                            services.search.model +
                            "?",
                        )
                      )
                        return;
                      report(
                        await post("research/test", {
                          query: plan[0],
                          chat: h.cid,
                          project: h.project?.id,
                          search: {
                            ...body,
                            urls: [],
                            social: false,
                            connector: "",
                            fulltext: false,
                          },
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
                  {test.message}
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
        {results.length > 0 && (
          <Field
            label={t(
              "Zusätzlicher Lesezugriff aus einem Konnektor",
              "Add a connector result",
            )}
            hint={t(
              "Nur das vorhandene Ergebnis wird verwendet. Es wird kein neues Werkzeug ausgeführt.",
              "Only the existing result is used. No new tool is run.",
            )}
          >
            <select
              value={prefs.connector}
              onChange={(e) => update("connector", e.target.value)}
            >
              <option value="">–</option>
              {results.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name} · {date(x.created)}
                </option>
              ))}
            </select>
          </Field>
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
          </div>
        </details>
        <div className="researchInfo caption">
          {prefs.web && <p>{services.search?.target}</p>}
          {prefs.social && <p>{services.social?.target}</p>}
          <p>
            {t("Je Modell bis zu ", "Per model up to ")}
            {(Number(prefs.web) + Number(prefs.social)) * plan.length}{" "}
            {t("Suchaufrufe und ", "search requests and ")}
            {prefs.fulltext && prefs.web ? prefs.limit : urls.length}{" "}
            {t("Seitenabrufe", "page requests")} · {prefs.timeout} s.
          </p>
          {urls.length + Number(!!prefs.connector) > prefs.limit && (
            <Issue
              error={t(
                "Erhöhe das Quellenlimit oder entferne eine Quelle.",
                "Increase the source limit or remove a source.",
              )}
            />
          )}
          <p>
            {t(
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
export function ResearchActivity({ m }: { m: Msg }) {
  const h = useHub(),
    e = currentEvidence(m),
    [finishing, set] = useState(false);
  if (!e.sources?.length) return null;
  const running = ["waiting", "running"].includes(m.state);
  return (
    <div className="researchStage">
      {e.conflicts?.length > 0 && (
        <span className="tag warn">
          {e.conflicts.length}{" "}
          {t("mögliche Widersprüche", "possible conflicts")}
        </span>
      )}
      {m.meta.uncited && (
        <small>
          {t(
            "Die Antwort enthält unbelegte Stellen.",
            "Some statements lack citations.",
          )}
        </small>
      )}
      <button onClick={() => h.open("sources", { m, index: -1 })}>
        <BookOpen />
        {t("Quellen", "Sources")} ({e.sources.length})
      </button>
      {running && m.owner === h.user.id && !m.text && (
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
export function SourcesDialog({ d }: { d: Obj }) {
  const h = useHub(),
    m = d.m as Msg,
    evidence = currentEvidence(m),
    found = evidence.sources || [];
  const active = useRef<HTMLElement | null>(null);
  useEffect(() => {
    active.current?.scrollIntoView({ block: "nearest" });
  }, [d.index]);
  const labels: Obj = {
    fulltext: t("Volltextauszug", "Full-text extract"),
    snippet: t("Suchauszug", "Snippet"),
    social: t("Öffentlicher Beitrag", "Public post"),
    connector: t("Konnektor", "Connector"),
  };
  return (
    <Modal
      title={t("Recherche und Quellen", "Research and sources")}
      close={h.close}
      size="medium"
    >
      <div className="stack researchText">
        {h.can("export") && (
          <div className="row wrap">
            {["docx", "pdf"].map((x) => (
              <Action
                key={x}
                onRun={() =>
                  save(
                    "research/" + m.id + "/report?format=" + x,
                    "Chatbob-" + t("Recherche", "Research") + "." + x,
                  )
                }
              >
                <Download />
                {x.toUpperCase()}
              </Action>
            ))}
          </div>
        )}
        <small>
          {t(
            "Die Antwort ist eine Modellschlussfolgerung. Prüfe die Belege im Kontext.",
            "The reply is a model inference. Check each source in context.",
          )}
        </small>
        {evidence.conflicts?.length > 0 && (
          <div className="stack tight">
            <h3>{t("Mögliche Widersprüche", "Potential conflicts")}</h3>
            {evidence.conflicts.map((x: string, i: number) => (
              <p key={i}>{x}</p>
            ))}
          </div>
        )}
        {evidence.failed?.length > 0 && (
          <details className="expand">
            <summary>
              {t("Nicht zugänglich", "Unavailable")} ({evidence.failed.length})
            </summary>
            {evidence.failed.map((x: Obj, i: number) => (
              <p key={i} className="break">
                {x.origin} · {x.reason}
              </p>
            ))}
          </details>
        )}
        <div>
          {found.map((s: Obj, i: number) => (
            <section
              key={i}
              ref={i === d.index ? active : undefined}
              className={
                "researchCitation " + (i === d.index ? "selected" : "")
              }
            >
              <strong>
                [{i + 1}] {s.title}
              </strong>
              <small>
                {s.origin} · {labels[s.kind] || s.kind}
                {s.author ? " · " + s.author : ""}
                {s.published ? " · " + s.published : ""}
              </small>
              {s.kind === "social" && (
                <small>
                  {t(
                    "Meinungsbeitrag. Aussagen unabhängig prüfen.",
                    "Opinion. Verify the claims independently.",
                  )}
                </small>
              )}
              <p>{s.text}</p>
              {typeof s.url === "string" && s.url.startsWith("https://") && (
                <a
                  href={s.url}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                >
                  <ExternalLink />
                  {s.url}
                </a>
              )}
              <small>
                {t("Abgerufen", "Retrieved")} {date(s.fetched)}
              </small>
            </section>
          ))}
        </div>
      </div>
    </Modal>
  );
}
