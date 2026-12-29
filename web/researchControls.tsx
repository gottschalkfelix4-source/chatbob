import { useEffect, useState } from "react";
import { Pause, Play } from "lucide-react";
import { call, post, t, type Obj } from "./api";
import { Action, CheckBox, Issue } from "./ui";

function Remaining({ flow }: { flow: Obj }) {
  // Start from the server's elapsed duration, independent of the client's clock.
  const [now, tick] = useState(() => Date.now());
  const [start] = useState(() => Date.now() - flow.elapsed);
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil(flow.seconds - (now - start) / 1000));
  return (
    <small>
      {seconds} s {t("verbleibend", "remaining")}
    </small>
  );
}

function WaitForReview({ path, revision }: { path: string; revision: number }) {
  const [tasks, setTasks] = useState<Obj[]>();
  const [skip, setSkip] = useState<number[]>([]);
  const [error, setError] = useState<Error>();
  useEffect(() => {
    const controller = new AbortController();
    void call<Obj>(path, "GET", undefined, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted && result.revision === revision)
          setTasks(result.pending);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e);
      });
    return () => controller.abort();
  }, [path, revision]);
  return (
    <div className="researchDecision">
      <strong>{t("Recherche pausiert", "Research paused")}</strong>
      {error && <Issue error={error} />}
      {tasks && tasks.length > 0 && (
        <small>
          {t(
            "Welche Suchläufe sollen noch stattfinden?",
            "Which searches should still run?",
          )}
        </small>
      )}
      {tasks?.map((step) => (
        <CheckBox
          key={step.number}
          label={
            <>
              {step.number}. {step.kind === "social" ? "Social" : "Web"} ·{" "}
              {step.query}
            </>
          }
          value={!skip.includes(step.number)}
          onChange={(checked) =>
            setSkip((items) =>
              checked
                ? items.filter((i) => i !== step.number)
                : [...items, step.number],
            )
          }
        />
      ))}
      <small>
        {t(
          "Das Zeitlimit läuft weiter. Bei Ablauf bleibt der Zwischenstand ohne Auswertung erhalten.",
          "The timer continues. If it expires, the evidence is saved without generating a summary.",
        )}
      </small>
      <Action
        className="primary"
        disabled={!tasks}
        onRun={() => post(path, { action: "resume", revision, skip })}
      >
        <Play />
        {t("Recherche fortsetzen", "Resume research")}
      </Action>
    </div>
  );
}

export function ResearchProgress({
  id,
  flow,
  owner,
  running,
  count,
}: {
  id: string;
  flow: Obj;
  owner: boolean;
  running: boolean;
  count: number;
}) {
  const [requested, request] = useState<number>();
  const active =
    running && ["running", "pausing", "paused"].includes(flow.status);
  const path = "research/" + id + "/control";
  const locked = requested === flow.revision || flow.status === "pausing";
  const done = flow.steps.filter((step: Obj) =>
    ["done", "failed", "empty"].includes(step.status),
  ).length;
  return (
    <div className="researchProgress">
      <div className="researchStats">
        {flow.steps.length > 0 && (
          <span>
            {t("Suchläufe", "Searches")} {done}/{flow.steps.length}
          </span>
        )}
        {flow.pageLimit > 0 && (
          <span>
            {t("Seiten", "Pages")} {flow.pages}/{flow.pageLimit}
          </span>
        )}
        <span>
          {t("Belege", "Sources")} {count}/{flow.limit}
        </span>
        {active ? (
          <Remaining flow={flow} />
        ) : (
          <span>{Math.ceil(flow.elapsed / 1000)} s</span>
        )}
      </div>
      {active && owner && flow.status === "paused" ? (
        <WaitForReview
          key={flow.revision}
          revision={flow.revision}
          path={path}
        />
      ) : (
        active &&
        owner && (
          <Action
            disabled={locked}
            onRun={async () => {
              await post(path, { action: "pause", revision: flow.revision });
              request(flow.revision);
            }}
          >
            <Pause />
            {locked
              ? t("Pause nach aktuellem Abruf", "Pausing after this request")
              : t("Recherche pausieren", "Pause research")}
          </Action>
        )
      )}
      {!running && flow.status === "timeout" && (
        <small>{t("Zeitlimit erreicht.", "Time limit reached.")}</small>
      )}
    </div>
  );
}

export function EvidenceStats({ evidence }: { evidence: Obj }) {
  const q = evidence.quality,
    flow = evidence.research;
  const labels: Obj = {
    done: t("Abgerufen", "Retrieved"),
    empty: t("Keine Treffer", "No matches"),
    failed: t("Fehlgeschlagen", "Failed"),
    skipped: t("Abgewählt", "Skipped"),
    limit: t("Quellenlimit erreicht", "Source limit reached"),
    active: t("In Bearbeitung oder unterbrochen", "In progress or interrupted"),
    pending: t("Offen", "Pending"),
  };
  return (
    <>
      {q && q.originals + q.snippets > 0 && (
        <div className="researchStats">
          <span>
            {t("Domains", "Domains")} {q.domains}
          </span>
          <span>
            {t("Volltexte", "Full texts")} {q.originals}
          </span>
          <span>
            {t("Suchauszüge", "Snippets")} {q.snippets}
          </span>
          <span>
            {t("Ohne Datum", "Undated")} {q.undated}
          </span>
        </div>
      )}
      {flow && (
        <details className="expand">
          <summary>
            {t("Suchläufe und Auswahl", "Searches and selection")}
          </summary>
          {flow.steps.map((step: Obj) => (
            <p key={step.number}>
              {step.number}. {step.kind === "social" ? "Social" : "Web"} ·{" "}
              {labels[step.status]}
              {step.hits > 0
                ? " · " + step.hits + " " + t("Treffer", "matches")
                : ""}
            </p>
          ))}
          <small>
            {t("Übernommen", "Retained")} {flow.reused} ·{" "}
            {t("Dubletten", "Duplicates")} {flow.duplicates} ·{" "}
            {t("Ohne Datum verworfen", "Excluded as undated")}{" "}
            {flow.undatedRejected}
          </small>
        </details>
      )}
      {flow?.originalCheck && q?.originals > 0 && (
        <small>
          {t(
            "Originalseite zur ausgewählten Aussage erneut abgerufen",
            "Original page retrieved again to check the selected claim",
          )}
        </small>
      )}
    </>
  );
}
