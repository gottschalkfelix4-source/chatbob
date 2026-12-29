import { useState } from "react";
import { type Obj, type Ref, post, put, t } from "./api";
import { Action, Modal } from "./ui";
import "./mergeDraft.css";

type Resolution = "mine" | "theirs";
type Value = string | number | boolean | null;
type Entry = {
  target: string;
  before: Value;
  current: Value;
  otherDraft: boolean;
  mine: Value;
  theirs: Value;
  conflict: boolean;
  choice: Resolution | null;
};
export type MergePlan = {
  base: number;
  original: number;
  _etag: string | null;
  draftBase?: number;
  cells: Entry[];
};

function display(value: Value) {
  if (value === null || value === "") return t("(leer)", "(empty)");
  if (typeof value === "boolean")
    return value ? t("Wahr", "True") : t("Falsch", "False");
  return String(value);
}

export default function MergeDraft({
  file,
  plan,
  owner,
  close,
  merged,
}: {
  file: Ref;
  plan: MergePlan;
  owner: string;
  close: () => void;
  merged: (base: number, tag: string | null, changes: Obj[]) => void;
}) {
  const [picked, choose] = useState<Record<string, Resolution>>({});
  const [busy, setBusy] = useState(false);
  const items = plan.cells;
  const pending = items.filter(
    (item) => !item.choice && !picked[item.target],
  ).length;
  const changes = items.flatMap((item) => {
    const key = item.choice ?? picked[item.target];
    const value = item[key];
    return !key || value === item.current
      ? []
      : [{ target: item.target, value }];
  });

  async function saveDraft() {
    if (busy || pending) return;
    setBusy(true);
    try {
      // Validate chosen values against the latest version before replacing any draft.
      // PUT checks the same base, user and draft token again inside the write lock.
      if (changes.length)
        await post("files/" + file.id + "/preview", {
          base: plan.base,
          changes,
        });
      const saved = await put("drafts/edit:" + file.id, {
        _ifMatch: plan._etag,
        _owner: owner,
        _resolveBase: plan.draftBase,
        ...(changes.length && { base: plan.base, changes }),
      });
      merged(plan.base, saved._etag ?? null, changes);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={t("Änderungen zusammenführen", "Merge changes")}
      close={() => !busy && close()}
      size="medium"
    >
      <div className="stack mergeDraft">
        <strong>
          {file.name} · v{plan.original} → v{plan.base}
        </strong>
        <p>
          {t(
            "Prüfe die Werte für den gemeinsamen Entwurf. Die gespeicherte Dateiversion bleibt unverändert.",
            "Review the combined draft. The saved file version stays unchanged.",
          )}
        </p>
        <section
          className="mergeList"
          aria-label={t("Vergleich", "Comparison")}
        >
          {items.map((item) => (
            <fieldset disabled={busy} key={item.target}>
              <legend>{item.target}</legend>
              <small>
                {t("Ausgangswert", "Original")} · {display(item.before)}
              </small>
              {item.conflict ? (
                <div className="mergeChoices">
                  {(["theirs", "mine"] as const).map((key) => (
                    <label key={key}>
                      <input
                        type="radio"
                        name={"merge-" + item.target}
                        checked={picked[item.target] === key}
                        onChange={() =>
                          choose((prev) => ({ ...prev, [item.target]: key }))
                        }
                      />
                      <span>
                        {key === "mine"
                          ? t("Meine Änderung", "My change")
                          : item.otherDraft
                            ? t("Anderer Entwurf", "Other draft")
                            : t("Aktuelle Version", "Latest version")}
                        <bdi>{display(item[key])}</bdi>
                      </span>
                    </label>
                  ))}
                </div>
              ) : (
                <div>
                  {item.choice === "mine"
                    ? t("Meine Änderung", "My change")
                    : item.otherDraft
                      ? t("Anderer Entwurf", "Other draft")
                      : t("Aktuelle Version", "Latest version")}{" "}
                  · <bdi>{display(item[item.choice!])}</bdi>
                </div>
              )}
            </fieldset>
          ))}
        </section>
        {pending > 0 && (
          <span role="status">
            {t("Noch zu entscheiden", "Choices left")} · {pending}
          </span>
        )}
        <div className="formbuttons">
          <button disabled={busy} onClick={close}>
            {t("Abbrechen", "Cancel")}
          </button>
          <Action
            className="primary"
            disabled={!!pending || busy}
            onRun={saveDraft}
          >
            {pending || changes.length
              ? t("Als Entwurf zusammenführen", "Merge into draft")
              : t(
                  "Entwurf verwerfen und aktuellen Stand öffnen",
                  "Discard draft and open latest version",
                )}
          </Action>
        </div>
      </div>
    </Modal>
  );
}
