import { useEffect, useRef, useState } from "react";
import { ArrowDownRight, Columns2 } from "lucide-react";
import { invalidate, region, t, type Msg, readableState } from "./api";
import { useHub } from "./state";
import { Issue } from "./ui";
import {
  comparisonFor,
  comparisonTotals,
  canContinue,
  permittedModels,
} from "./comparisonModel";
import "./comparison.css";

type Choice = { key: string; answer: string; model: string };
export type ChooseAnswer = (answer: Msg, model: string) => void;

// The tab remembers IDs only. Temporary chats and unavailable browser storage
// use the in-memory choice, which disappears when leaving the application.
function stored(key: string, temporary: boolean): Choice {
  const empty = { key, answer: "", model: "" };
  if (!key || temporary) return empty;
  try {
    const [answer, model] = (sessionStorage.getItem(key) || "").split(".");
    return answer && model ? { key, answer, model } : empty;
  } catch {
    return empty;
  }
}
export function useComparison(all: Msg[], current?: Msg) {
  const h = useHub(),
    group = comparisonFor(all, current, h.user.id);
  const temporary = h.temp || !!h.chat?.expires;
  const key = group.length
    ? "chatbob.compare." +
      h.user.id +
      "." +
      current!.chat +
      "." +
      current!.meta.comparison
    : "";
  const [picked, setPicked] = useState<Choice>();
  const chosen = picked?.key === key ? picked : stored(key, temporary);
  const allowed = h.catalogReady
    ? permittedModels(h.catalog.models, h.local)
    : [];
  const selected =
    !!key &&
    current?.id === chosen.answer &&
    canContinue(current) &&
    allowed.some((m) => m.id === chosen.model);
  const loaded = useRef("");
  useEffect(() => {
    // Restore once for the exact branch only. Subsequent deliberate model
    // switches remain possible. A revoked model reopens the comparison.
    if (!selected) {
      loaded.current = "";
      return;
    }
    // Let Workspace initialise its default first when the catalogue and
    // chat arrive together. Otherwise its effect wins the same render.
    if (!h.model || loaded.current === chosen.answer) return;
    loaded.current = chosen.answer;
    if (h.model !== chosen.model || h.models.length !== 1)
      h.choose([chosen.model]);
  }, [
    selected,
    chosen.answer,
    chosen.model,
    h.model,
    h.models.length,
    h.choose,
  ]);
  function save(answer: string, model: string) {
    setPicked({ key, answer, model });
    if (!key || temporary) return;
    try {
      if (answer) sessionStorage.setItem(key, answer + "." + model);
      else sessionStorage.removeItem(key);
    } catch {
      /* Storage is optional. */
    }
  }
  function choose(answer: Msg, model: string) {
    if (
      !h.chat?.editable ||
      !group.some((m) => m.id === answer.id && canContinue(m)) ||
      !allowed.some((m) => m.id === model)
    )
      return false;
    save(answer.id, model);
    loaded.current = answer.id;
    h.choose([model]);
    h.branch(answer.id);
    return true;
  }
  return {
    group,
    visible: selected ? [] : group,
    reopen: () => save("", ""),
    choose,
  };
}

function currency(value: number, code: string) {
  const amount =
    value > 0 && value < 0.00000001
      ? "<" + (0.00000001).toLocaleString(region, { maximumFractionDigits: 8 })
      : value.toLocaleString(region, { maximumFractionDigits: 8 });
  return amount + " " + code;
}
function costs(answers: Msg[]) {
  const { totals, unknown, pending, estimated } = comparisonTotals(answers);
  const charges = Array.from(totals, ([code, value]) => currency(value, code));
  if (unknown)
    charges.push(
      (answers.length > 1 ? unknown + " × " : "") +
        t("Kosten unbekannt", "Cost unknown"),
    );
  if (pending) charges.push(pending + " " + t("ausstehend", "pending"));
  return (estimated ? "≈ " : "") + charges.join(" · ");
}

export function ComparisonHeader({ answers }: { answers: Msg[] }) {
  const h = useHub();
  const label = t("Antworten vergleichen", "Compare answers");
  return (
    <section className="comparisonHeader" aria-label={label}>
      <div>
        <strong>
          <Columns2 aria-hidden />
          {label}
        </strong>
        <span>
          {t("Kosten", "Cost")} · {costs(answers)}
        </span>
      </div>
      {h.catalogReady ? (
        <p>
          {t(
            "Wähle eine Antwort für den weiteren Verlauf. Die anderen bleiben als Zweige erhalten.",
            "Choose a reply to continue. Others remain available as branches.",
          )}
        </p>
      ) : h.catalogError ? (
        <Issue
          error={h.catalogError}
          retry={() => void invalidate("catalog")}
        />
      ) : (
        <p role="status">
          {t(
            "Verfügbare Modelle werden geprüft …",
            "Checking available models…",
          )}
        </p>
      )}
      <div className="comparisonLinks">
        {answers.map((m, i) => (
          <button
            type="button"
            className="quiet"
            key={m.id}
            aria-controls={"msg-" + m.id}
            onClick={() => {
              const target = document.getElementById("msg-" + m.id);
              target?.focus({ preventScroll: true });
              target?.scrollIntoView({ block: "start", inline: "center" });
            }}
          >
            <b>{i + 1}</b> {m.meta.origin?.model || t("Antwort", "Answer")} ·{" "}
            {readableState(m.state)}
          </button>
        ))}
      </div>
    </section>
  );
}
export function ComparisonChoice({
  m,
  select,
}: {
  m: Msg;
  select: ChooseAnswer;
}) {
  const h = useHub(),
    { usage, duration, measured } = m.meta;
  const options = h.catalogReady
    ? permittedModels(h.catalog.models, h.local)
    : [];
  const own = options.find((model) => model.id === m.model);
  const next =
    own || options.find((model) => model.id === h.model) || options[0];
  const metrics = [
    Number.isFinite(duration) ? duration.toLocaleString(region) + " ms" : "",
    Number.isFinite(usage?.input) && Number.isFinite(usage?.output)
      ? (measured ? "" : "≈ ") +
        (usage.input + usage.output).toLocaleString(region) +
        " Token" +
        t("", "s")
      : "",
    costs([m]),
  ];
  return (
    <footer className="comparisonChoice">
      <small>{metrics.filter(Boolean).join(" · ")}</small>
      {h.catalogReady && !own && (
        <small>
          {t(
            "Das bisherige Modell ist nicht mehr verfügbar.",
            "The previous model is no longer available.",
          )}
        </small>
      )}
      {h.chat?.editable && canContinue(m) && next && (
        <button type="button" onClick={() => select(m, next.id)}>
          <ArrowDownRight aria-hidden />
          {own
            ? t("Hier weiterchatten", "Continue here")
            : t(
                "Mit " + next.name + " weiterchatten",
                "Continue with " + next.name,
              )}
        </button>
      )}
    </footer>
  );
}
