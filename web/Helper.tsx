import { useEffect, useRef, useState } from "react";
import { useHub } from "./state";
import { type Obj, t, call, patch, invalidate, good } from "./api";
import { Issue, Busy, Modal, Action, Field } from "./ui";
import { serviceLabels } from "./Connections";

export function Helper({
  body,
  close,
  accept,
}: {
  body: Obj;
  close: () => void;
  accept?: (v: string) => void;
}) {
  const [plan, preview] = useState<Obj>(),
    [result, change] = useState<string>(),
    [error, fail] = useState(""),
    [request, refresh] = useState(0),
    [running, run] = useState(false);
  const ref = useRef<AbortController | null>(null);
  const input = JSON.stringify(body);
  useEffect(() => {
    const c = new AbortController();
    ref.current = c;
    preview(undefined);
    change(undefined);
    fail("");
    call<Obj>("helpers/preview", "POST", JSON.parse(input), c.signal)
      .then((p) => {
        if (!c.signal.aborted) preview(p);
      })
      .catch((e) => {
        if (!c.signal.aborted) fail(e.message);
      });
    return () => c.abort();
  }, [input, request]);
  async function send() {
    if (!ref.current || !plan || running) return;
    const { signal } = ref.current;
    run(true);
    try {
      const r = await call<Obj>(
        "helpers/run",
        "POST",
        { ...body, approval: plan.approval },
        signal,
      );
      if (!signal.aborted) change(r.text);
    } catch (e) {
      if (!signal.aborted) fail((e as Error).message);
    } finally {
      if (!signal.aborted) run(false);
    }
  }
  async function take() {
    const value = result?.trim();
    if (!value || !plan) return;
    if (body.kind === "title") {
      await patch("items/" + body.source, {
        name: value,
        updated: plan.scope.updated,
      });
      await invalidate("items", "chats");
    } else if (accept) accept(value);
    else {
      await navigator.clipboard.writeText(value);
      good(t("Kopiert", "Copied"));
    }
    close();
  }
  const max =
    body.kind === "title" ? 240 : body.kind === "memory" ? 800 : 40000;
  return (
    <Modal
      title={(serviceLabels() as Obj)[body.kind]}
      close={close}
      size="medium"
    >
      <div className="stack">
        {error ? (
          <Issue error={error} retry={() => refresh((i) => i + 1)} />
        ) : !plan ? (
          <Busy />
        ) : (
          <>
            <div>
              <b>
                {plan.provider} · {plan.model}
              </b>
              <p className="break">
                {plan.external ? t("Extern", "External") : t("Lokal", "Local")}{" "}
                · {plan.target}
              </p>
            </div>
            {plan.scope.name && (
              <strong>
                {plan.scope.name} ·{" "}
                {body.kind === "ocr"
                  ? "V" + body.rev + " · " + t("Seite ", "Page ") + body.page
                  : plan.scope.turns + t(" Nachrichten", " messages")}
              </strong>
            )}
            {result === undefined ? (
              <>
                <p>
                  {body.kind === "ocr"
                    ? t(
                        "Nur ein neu kodiertes Bild der ausgewählten Seite wird gesendet.",
                        "Only the selected page will be sent as a re-encoded image.",
                      )
                    : body.kind === "memory"
                      ? t(
                          "Gesendet wird nur der eingegebene Text. Anschließend entscheidest du, was du speicherst.",
                          "Only your text will be sent. Review before saving.",
                        )
                      : t(
                          "Auswahl aus den letzten zwölf Beiträgen dieses Zweigs, ohne Anhänge und persönliche Erinnerungen.",
                          "Selection from the last twelve messages of this branch, excluding attachments and personal memories.",
                        )}
                </p>
                <details className="expand">
                  <summary>
                    {t(
                      "Auftrag und Text prüfen",
                      "Review instruction and text",
                    )}
                  </summary>
                  <p>{plan.instruction}</p>
                  <pre
                    style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
                  >
                    {plan.input}
                  </pre>
                </details>
                <small>
                  {t("Geschätzte Eingabe", "Estimated input")} ≤{" "}
                  {plan.budget.input} · {t("Ausgabe bis", "Output up to")}{" "}
                  {plan.budget.output} Tokens ·{" "}
                  {plan.budget.cost == null
                    ? t("Kosten unbekannt", "Cost unknown")
                    : plan.budget.cost + " " + plan.currency}
                </small>
                {plan.warnings.length > 0 && (
                  <strong>
                    {t("Kontingent bald erreicht", "Approaching quota")}
                  </strong>
                )}
                {running && <Busy />}
                <div className="formbuttons">
                  <button type="button" onClick={close}>
                    {t("Abbrechen", "Cancel")}
                  </button>
                  <button
                    type="button"
                    disabled={running}
                    className="primary"
                    onClick={send}
                  >
                    {t("Einmal senden", "Send once")}
                  </button>
                </div>
              </>
            ) : (
              <>
                <Field label={t("Vorschlag prüfen", "Review suggestion")}>
                  <textarea
                    rows={body.kind === "title" ? 2 : 8}
                    value={result}
                    onChange={(e) => change(e.target.value)}
                  />
                </Field>
                {result.length > max && (
                  <Issue
                    error={
                      t("Bitte kürzen auf maximal ", "Please shorten to ") + max
                    }
                  />
                )}
                <div className="formbuttons">
                  <button type="button" onClick={close}>
                    {t("Verwerfen", "Discard")}
                  </button>
                  <Action
                    type="button"
                    className="primary"
                    disabled={!result.trim() || result.length > max}
                    onRun={take}
                  >
                    {body.kind === "title"
                      ? t("Titel übernehmen", "Use title")
                      : accept
                        ? t("Text übernehmen", "Use text")
                        : t("Kopieren", "Copy")}
                  </Action>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
export function HelperDialog({ d }: { d: Obj }) {
  const h = useHub();
  return <Helper body={d.body} close={h.close} />;
}
