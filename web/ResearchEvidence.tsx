import { useLayoutEffect, useRef, useState } from "react";
import {
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
} from "lucide-react";
import { t, save, date, type Obj, type Msg } from "./api";
import { useHub } from "./state";
import { Action, Icon, Modal } from "./ui";
import { EvidenceStats } from "./researchControls";
import SourceRead from "./SourceRead";

type Passage = {
  text: string;
  truncated?: boolean;
  refs: number[];
  occurrences: number[];
  highlights: { number: number; span: [number, number] }[];
  missing: string[];
  excerptOnly: boolean;
  opinionOnly: boolean;
};

function Excerpt({ text, span }: { text: string; span?: [number, number] }) {
  if (!span) return <blockquote>{text}</blockquote>;
  // The server counts Unicode code points, so an emoji cannot shift the match.
  const chars = Array.from(text);
  return (
    <blockquote>
      {chars.slice(0, span[0]).join("")}
      <mark>{chars.slice(span[0], span[1]).join("")}</mark>
      {chars.slice(span[1]).join("")}
    </blockquote>
  );
}

function Warnings({ row }: { row: Passage }) {
  return (
    <>
      {row.truncated && (
        <small>
          {t(
            "Gekürzte Anzeige · ganzen Abschnitt in der Antwort prüfen",
            "Shortened preview · check the full passage in the reply",
          )}
        </small>
      )}
      {!row.refs.length && (
        <small className="sourceIssue">
          {t("Ohne Quellenverweis", "No citation")}
        </small>
      )}
      {row.missing.length > 0 && (
        <small className="sourceIssue">
          {t("Im zitierten Text nicht gefunden", "Missing from the cited text")}{" "}
          · {row.missing.join(", ")}
        </small>
      )}
      {row.excerptOnly && (
        <small>
          {t(
            "Nur Suchauszug · Original prüfen",
            "Snippet only · check the original",
          )}
        </small>
      )}
      {row.opinionOnly && (
        <small>{t("Nur Meinungsbeitrag", "Opinion only")}</small>
      )}
    </>
  );
}

function LinkButtons({
  sources,
  row,
  active,
  jump,
}: {
  sources: Obj[];
  row: Passage;
  active?: number;
  jump: (n: number) => void;
}) {
  return (
    <div className="row wrap citationLinks">
      {row.refs.map((n) => (
        <button
          type="button"
          key={n}
          aria-current={n === active ? "true" : undefined}
          onClick={() => jump(n)}
        >
          [{n}] {sources[n - 1].origin}
        </button>
      ))}
    </div>
  );
}

function DateLine({ source: s }: { source: Obj }) {
  const title: Obj = {
    fulltext: t("Volltextauszug", "Full-text extract"),
    snippet: t("Suchauszug", "Search snippet"),
    social: t("Öffentlicher Beitrag", "Public post"),
    connector: t("Konnektor", "Connector"),
  };
  const origin: Obj = {
    page: t("laut Originalseite", "from original page"),
    search: t("laut Suchdienst", "from search result"),
    post: t("laut Beitrag", "from post"),
  };
  return (
    <small>
      {s.origin} · {title[s.kind] || s.kind || t("Quellenverweis", "Reference")}
      {s.author ? " · " + s.author : ""}
      {s.published && !Number.isNaN(Date.parse(s.published))
        ? " · " +
          s.published +
          (origin[s.dateOrigin] ? " " + origin[s.dateOrigin] : "")
        : s.kind !== "connector"
          ? " · " + t("ohne Veröffentlichungsdatum", "publication date unknown")
          : ""}
      {s.searchDate && (
        <span className="sourceIssue">
          {t(
            "Abweichendes Datum laut Suchdienst",
            "Search index reports a different date",
          )}{" "}
          <span className="publishedDate">{s.searchDate}</span>
        </span>
      )}
    </small>
  );
}

function EvidenceReader({ evidence, d }: { evidence: Obj; d: Obj }) {
  const h = useHub();
  const sources: Obj[] = evidence.sources;
  const rows: Passage[] = evidence.review?.rows || [];
  const counts = evidence.review?.counts;
  const [picked, choose] = useState(() => {
    const n = Number(d.index) + 1;
    const i = rows.findIndex(
      (r) =>
        r.refs.includes(n) &&
        (d.occurrence == null || r.occurrences.includes(d.occurrence)),
    );
    return { n, i };
  });
  const active = useRef<HTMLElement | null>(null);
  const overview = useRef<HTMLDetailsElement>(null);
  const [filter, setFilter] = useState("all");
  const [opened, setOpened] = useState(false);
  const selected = rows[picked.i];
  const canCheck =
    d.researchAgain &&
    d.m.state === "done" &&
    d.m.owner === h.user.id &&
    !d.m.meta.omitFromContext &&
    h.chat?.editable &&
    h.chat.owner === h.user.id &&
    h.chat.id === d.m.chat &&
    !h.local &&
    h.models.length === 1 &&
    h.can("web") &&
    h.can("research");
  const related = rows.filter((r) => r.refs.includes(picked.n));
  const position = related.indexOf(selected);
  const filtered = rows.filter((row) =>
    filter === "unlinked"
      ? !row.refs.length
      : filter === "numbers"
        ? row.missing.length
        : filter === "snippet"
          ? row.excerptOnly
          : filter === "opinion"
            ? row.opinionOnly
            : true,
  );
  function jump(row: Passage, n: number) {
    choose({ n, i: rows.indexOf(row) });
  }
  useLayoutEffect(() => {
    const node = active.current;
    if (!node) return;
    node.focus({ preventScroll: true });
    node.scrollIntoView({ block: "start" });
    const dialog = node.closest(".dialog")?.getBoundingClientRect();
    const match = node.querySelector("mark");
    if (
      dialog &&
      match &&
      match.getBoundingClientRect().bottom > dialog.bottom - 20
    )
      match.scrollIntoView({ block: "center" });
  }, [picked]);
  function back() {
    const details = overview.current;
    if (!details) return;
    setFilter("all");
    details.open = true;
    details.querySelector("summary")?.focus({ preventScroll: true });
    details.scrollIntoView({ block: "start" });
  }
  return (
    <div className="stack researchText researchReader">
      <EvidenceStats evidence={evidence} />
      {h.can("export") && (
        <div className="row wrap">
          {["docx", "pdf"].map((x) => (
            <Action
              key={x}
              onRun={() =>
                save(
                  "research/" + d.m.id + "/report?format=" + x,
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
        {evidence.artifact
          ? t(
              "Bei Dateiaufträgen zeigt diese Ansicht die verwendeten Belege. Prüfe Angaben und Zuordnung direkt in der Datei.",
              "For file requests, this view lists the evidence used. Check each claim and reference in the file.",
            )
          : t(
              "Die Antwort enthält Modellschlussfolgerungen. Markierungen zeigen gemeinsame Wörter oder Zahlen. Prüfe jede Aussage am Original.",
              "The answer contains model inferences. Highlights indicate shared words or numbers. Verify each claim against the original.",
            )}
      </small>
      {counts && (!!rows.length || counts.limited) && (
        <details
          ref={overview}
          className="proofMap"
          onToggle={(e) => setOpened(e.currentTarget.open)}
        >
          <summary>
            {t("Textstellen prüfen", "Review passages")} ·{" "}
            {rows.length - counts.unlinked} {t("von", "of")} {rows.length}{" "}
            {t("mit Verweis", "cited")}
            {(!!counts.numbers || !!counts.unlinked) && (
              <small className="sourceIssue">
                {[
                  counts.unlinked &&
                    counts.unlinked +
                      " " +
                      t("ohne Verweis", "without a citation"),
                  counts.numbers &&
                    counts.numbers +
                      " " +
                      t("mit fehlenden Zahlen", "with missing numbers"),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
            )}
          </summary>
          {opened && (
            <div className="proofContent">
              <small>
                {t(
                  "Geprüft werden die abgerufenen Belegtexte. Berechnungen und angehängte Dateien bitte getrennt prüfen.",
                  "Only the retrieved evidence is compared. Check calculations and attached files separately.",
                )}
              </small>
              {counts.limited && (
                <small>
                  {t(
                    "Nur ein Teil der Antwort wurde geprüft.",
                    "Only part of this answer was reviewed.",
                  )}
                </small>
              )}
              <div
                className="row wrap proofFilters"
                role="group"
                aria-label={t("Textstellen filtern", "Filter passages")}
              >
                {[
                  ["all", t("Alle", "All")],
                  ["unlinked", t("Ohne Verweis", "Uncited")],
                  ["numbers", t("Zahlen prüfen", "Check numbers")],
                  ["snippet", t("Nur Suchauszug", "Snippet only")],
                  ["opinion", t("Nur Meinungen", "Opinions only")],
                ].map(([k, label]) => {
                  const n = k === "all" ? rows.length : counts[k];
                  if (!n) return null;
                  return (
                    <button
                      type="button"
                      key={k}
                      aria-pressed={filter === k}
                      onClick={() => setFilter(k)}
                    >
                      {label} ({n})
                    </button>
                  );
                })}
              </div>
              <ol className="claimRows">
                {filtered.map((row) => (
                  <li key={rows.indexOf(row)}>
                    <p>{row.text}</p>
                    <Warnings row={row} />
                    {!!row.refs.length && (
                      <LinkButtons
                        sources={sources}
                        row={row}
                        jump={(n) => jump(row, n)}
                      />
                    )}
                  </li>
                ))}
              </ol>
            </div>
          )}
        </details>
      )}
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
        {sources.map((s, i) => {
          const n = i + 1;
          const current = n === picked.n;
          const span = current
            ? selected?.highlights.find((m) => m.number === n)?.span
            : undefined;
          return (
            <section
              aria-label={t("Quelle ", "Source ") + n + " · " + s.title}
              tabIndex={-1}
              key={n}
              ref={current ? active : undefined}
              className={"researchCitation " + (current ? "selected" : "")}
            >
              <strong>
                [{n}] {s.title}
              </strong>
              <DateLine source={s} />
              {s.tableRows && (
                <small>
                  {t(
                    "Tabellen auf dieser Seite wurden mit Spaltennamen je Zeile aufbereitet.",
                    "Tables on this page were formatted with column names on each row.",
                  )}
                </small>
              )}
              {i < (evidence.research?.reused || 0) && (
                <small>
                  {t(
                    "Übernommener Beleg · kein neuer Abruf",
                    "Retained evidence · not fetched again",
                  )}
                </small>
              )}
              {Array.isArray(evidence.citations) && (
                <small>
                  {evidence.citations.includes(n)
                    ? t("In der Antwort zitiert", "Cited in the answer")
                    : t(
                        "Abgerufen, in der Antwort ohne Verweis",
                        "Retrieved, no reference in the answer",
                      )}
                </small>
              )}
              {s.kind === "social" && (
                <small>
                  {t(
                    "Meinungsbeitrag. Aussagen unabhängig prüfen.",
                    "Opinion. Verify the claims independently.",
                  )}
                </small>
              )}
              {current && selected && (
                <div className="claimFocus">
                  <div className="row wrap">
                    <small>{t("Aus der Antwort", "In the answer")}</small>
                    {related.length > 1 && (
                      <div className="row">
                        <Icon
                          label={t("Vorherige Textstelle", "Previous passage")}
                          disabled={position <= 0}
                          onClick={() => jump(related[position - 1], n)}
                        >
                          <ChevronLeft />
                        </Icon>
                        <small>
                          {position + 1} / {related.length}
                        </small>
                        <Icon
                          label={t("Nächste Textstelle", "Next passage")}
                          disabled={
                            position < 0 || position >= related.length - 1
                          }
                          onClick={() => jump(related[position + 1], n)}
                        >
                          <ChevronRight />
                        </Icon>
                      </div>
                    )}
                  </div>
                  <div aria-live="polite" aria-atomic="true">
                    <p>{selected.text}</p>
                    <Warnings row={selected} />
                    {!span && (
                      <small>
                        {t(
                          "Keine eindeutige Textübereinstimmung. Quelle im Zusammenhang prüfen.",
                          "No clear text match. Review the source in context.",
                        )}
                      </small>
                    )}
                  </div>
                  {selected.refs.length > 1 && (
                    <LinkButtons
                      sources={sources}
                      row={selected}
                      active={n}
                      jump={(target) => jump(selected, target)}
                    />
                  )}
                </div>
              )}
              {typeof s.text === "string" && s.text.trim() ? (
                <Excerpt text={s.text} span={span} />
              ) : (
                <small className="sourceIssue">
                  {t("Kein Textauszug verfügbar.", "No excerpt available.")}
                </small>
              )}
              {typeof s.url === "string" && s.url.startsWith("https://") && (
                <a
                  href={s.url}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                >
                  <ExternalLink />
                  <span>{s.url}</span>
                </a>
              )}
              {s.fetched ? (
                <small>
                  {t("Abgerufen", "Retrieved")} {date(s.fetched)}
                </small>
              ) : null}
              {current &&
                canCheck &&
                selected &&
                !selected.truncated &&
                ["fulltext", "snippet"].includes(s.kind) && (
                  <details key={picked.i} className="proofMap readOriginal">
                    <summary>
                      {t(
                        "An Originalseite prüfen",
                        "Check against original page",
                      )}
                    </summary>
                    <p>{selected.text}</p>
                    <small>
                      {t(
                        "Nur die Abrufregeln (robots.txt) und diese Seite neu laden. Die Aussage, der neue Auszug und der zulässige Verlauf gehen an das gewählte Modell. Es startet keine weitere Websuche. Prüfe Ziel und Kosten vor dem Senden.",
                        "Retrieve the site's rules (robots.txt) and this page only. The selected model will receive the claim, new excerpt and permitted history. No additional web search. Review destination and costs before sending.",
                      )}
                    </small>
                    <button
                      type="button"
                      className="primary"
                      onClick={() => {
                        h.close();
                        d.researchAgain(
                          t(
                            "Prüfe die ausgewählte Aussage der letzten Antwort anhand der Originalseite zu Quelle [" +
                              n +
                              "]. Was ist dort belegt und was bleibt offen?",
                            "Check the selected claim from the last reply against the original page for source [" +
                              n +
                              "]. What does it support and what remains open?",
                          ),
                          [],
                          {
                            web: false,
                            urls: [s.url],
                            pages: 1,
                            limit: 1,
                            recheck: {
                              message: d.m.id,
                              source: n,
                              passage: picked.i,
                            },
                          },
                        );
                      }}
                    >
                      {t("Versand prüfen", "Review before sending")}
                    </button>
                  </details>
                )}
              {current && !!rows.length && (
                <button type="button" className="backToClaims" onClick={back}>
                  <ArrowUp /> {t("Alle Textstellen", "All passages")}
                </button>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

export function SourcesDialog({ d }: { d: Obj }) {
  const h = useHub(),
    m = d.m as Msg;
  const returnToReply = useRef(false);
  return (
    <Modal
      title={t("Recherche und Quellen", "Research and sources")}
      close={() => {
        returnToReply.current = true;
        h.close();
      }}
      restoreFocus={() => {
        // The last streamed Markdown can be replaced while the reader is open.
        // Restore the exact occurrence, unless navigation opened a new dialog.
        if (
          !returnToReply.current ||
          document.activeElement?.closest('[role="dialog"]')
        )
          return false;
        if (!(d.occurrence >= 0)) return true;
        const target = document
          .getElementById("msg-" + m.id)
          ?.querySelectorAll<HTMLButtonElement>(".prose .researchRef")[
          d.occurrence
        ];
        if (
          !target ||
          target.textContent !== String(d.index + 1) ||
          target.closest("[hidden],[inert],:disabled") ||
          !target.getClientRects().length
        )
          return true;
        target.focus();
        return false;
      }}
      size="medium"
    >
      <SourceRead path={"research/" + m.id + "/evidence"}>
        {(evidence) => <EvidenceReader evidence={evidence} d={d} />}
      </SourceRead>
    </Modal>
  );
}
