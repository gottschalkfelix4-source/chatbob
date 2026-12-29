import { useRef, useState } from "react";
import { type Obj, post, t } from "./api";
import { useHub } from "./state";
import { CheckBox, Action, Field } from "./ui";

export function MemoryReason({ reason }: { reason?: string }) {
  const value = (
    {
      topic: t(
        "Passt zum Thema der Frage",
        "Matches the topic of the question",
      ),
      branch: t(
        "Im aktiven Gesprächszweig verwendet",
        "Used earlier in this branch",
      ),
      word: t("Gemeinsame Stichwörter", "Matching keywords"),
      style: t("Allgemeine Antwortvorgabe", "General response preference"),
    } as Record<string, string>
  )[reason || ""];
  return value ? <small>{value}</small> : null;
}

export function MemoryPreview({ entries }: { entries: Obj[] }) {
  const h = useHub();
  const [text, change] = useState(""),
    [local, only] = useState(false);
  const [result, display] = useState<Obj>();
  const sequence = useRef(0);
  const reset = () => {
    sequence.current++;
    display(undefined);
  };
  async function check() {
    const attempt = ++sequence.current;
    const response = await post("memory/preview", {
      text,
      local,
      actor: h.user.id,
    });
    if (sequence.current === attempt) display(response);
  }
  const action = {
    off: t("Die Automatik ist ausgeschaltet.", "Automatic saving is off."),
    none: t(
      "Keine eindeutige neue Vorliebe erkannt.",
      "No clear new preference detected.",
    ),
    ask: t(
      "Chatbob würde vor dem Speichern fragen.",
      "Chatbob would ask before saving.",
    ),
    existing: t(
      "Diese Vorliebe ist bereits gespeichert.",
      "This preference is already saved.",
    ),
    save: t(
      "Chatbob würde sich diesen Satz merken.",
      "Chatbob would remember this sentence.",
    ),
  } as Record<string, string>;
  return (
    <details
      className="expand memoryPreview"
      onToggle={(e) => {
        if (!e.currentTarget.open) {
          reset();
          change("");
        }
      }}
    >
      <summary>
        {t("Was würde Chatbob verwenden?", "What would Chatbob use?")}
      </summary>
      <div className="stack tight">
        <small>
          {t(
            "Teste eine erste Nachricht im privaten Chat ohne Dateien und Werkzeuge. Die Prüfung läuft auf diesem Server, ohne Modellaufruf. Dein Beispiel wird nicht gespeichert.",
            "Try a first message in a private chat with no files or tools. The check runs on this server without calling a model. Your example is not saved.",
          )}
        </small>
        <Field label={t("Beispielnachricht", "Sample message")}>
          <textarea
            value={text}
            autoComplete="off"
            maxLength={1600}
            rows={2}
            placeholder={t(
              "Was kostet ein kleiner Server?",
              "How much does a small server cost?",
            )}
            onChange={(e) => {
              reset();
              change(e.target.value);
            }}
          />
        </Field>
        <div className="row wrap spread">
          <CheckBox
            label={t("Lokalen Chat simulieren", "Simulate local chat")}
            value={local}
            onChange={(v) => {
              reset();
              only(v);
            }}
          />
          <Action onRun={check} disabled={!text.trim()}>
            {t("Beispiel prüfen", "Check example")}
          </Action>
        </div>
        {result && (
          <div role="status" className="stack tight memoryResult">
            <strong>
              {result.used.length}{" "}
              {result.used.length === 1
                ? t("passende Erinnerung", "matching memory")
                : t("passende Erinnerungen", "matching memories")}
            </strong>
            {result.used.map((ref: Obj) => {
              const current = entries.find((x) => x.id === ref.id);
              return (
                current && (
                  <div key={ref.id}>
                    <span>{current.text}</span>
                    <br />
                    <MemoryReason reason={ref.reason} />
                  </div>
                )
              );
            })}
            {!!result.history && (
              <span>
                {result.history}{" "}
                {result.history === 1
                  ? t("passender früherer Beitrag", "matching earlier message")
                  : t("passende frühere Beiträge", "matching earlier messages")}
              </span>
            )}
            <span>{action[result.action]}</span>
            {result.proposal && <strong>{result.proposal}</strong>}
          </div>
        )}
      </div>
    </details>
  );
}
