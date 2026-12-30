import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Check, Pencil, Sigma, Undo2, X } from "lucide-react";
import { t, type Obj } from "./api";
import { ruleColors, ruleText } from "./sheetRules";
import "./changeReview.css";

type Group = { label: string; targets: string[] };
type Props = {
  groups: Group[];
  original: Obj[];
  selected: Obj[];
  changes: Obj[];
  onSelect: (ops: Obj[]) => void;
  onPreview?: (scope?: string) => void;
  correcting?: string;
  onCorrect?: (target?: string) => void;
  disabled: boolean;
};
type Fragment = { text: string; changed: boolean };

export const themes: Record<string, [string, string, string]> = {
  blue: ["Blau", "Blue", "#164780"],
  green: ["Grün", "Green", "#145440"],
  orange: ["Orange", "Orange", "#873D0C"],
  red: ["Rot", "Red", "#8E273C"],
  teal: ["Petrol", "Teal", "#08565F"],
  violet: ["Violett", "Violet", "#502F86"],
  slate: ["Schiefergrau", "Slate", "#293B54"],
};

export function DesignSummary({
  theme,
  scope,
}: {
  theme: string;
  scope?: string;
}) {
  const [de, en, color] = themes[theme] ?? [
    "Standard",
    "Default",
    "currentColor",
  ];
  return (
    <span className="designSummary">
      <span aria-hidden="true" style={{ backgroundColor: color }} />
      {t(de, en)} · {scope || t("Gesamte Datei", "Entire file")}
    </span>
  );
}

function text(value: unknown) {
  if (value == null || value === "") return t("Leer", "Empty");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function formula(value: unknown): value is `=${string}` {
  return typeof value === "string" && value.startsWith("=");
}

// Every approved target appears once. Group metadata cannot create operations,
// and older proposals without groups remain individually selectable.
export function reviewGroups(groups: Group[], original: Obj[]): Group[] {
  const pending = new Set<string>(original.map((op) => op.target));
  const result: Group[] = [];
  for (const g of groups) {
    const targets = g.targets.filter((x) => pending.delete(x));
    if (targets.length) result.push({ label: g.label || targets[0], targets });
  }
  for (const target of pending)
    result.push({ label: target, targets: [target] });
  return result;
}

export function selectTargets(
  original: Obj[],
  selected: Obj[],
  remembered: Map<string, Obj>,
  targets: string[],
  include: boolean,
) {
  const wanted = new Set(selected.map((op) => op.target));
  for (const target of targets)
    if (include) wanted.add(target);
    else wanted.delete(target);
  const known = new Set(original.map((op) => op.target));
  const active = new Map(selected.map((op) => [op.target, op]));
  const next = original
    .filter((op) => wanted.has(op.target))
    .map((op) => {
      const chosen = active.get(op.target) ?? remembered.get(op.target);
      return chosen ? { ...op, value: chosen.value } : op;
    });
  // Manual work outside the proposal cannot be removed by a group action.
  return next.concat(selected.filter((op) => !known.has(op.target)));
}

export function correction(
  value: string | number,
  input: string,
): string | number | undefined {
  if (typeof value === "string") return input;
  const number = input.trim().replace(",", ".");
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(number)) return;
  const result = Number(number);
  if (
    !Number.isFinite(result) ||
    (Number.isInteger(result) && !Number.isSafeInteger(result))
  )
    return;
  return result;
}

// Token-level longest common subsequence. Bound both memory and work on
// very long passages while retaining the complete original and edited text.
export function compareWords(
  before: string,
  after: string,
): [Fragment[], Fragment[]] {
  const whole = (s: string) => [{ text: s, changed: before !== after }];
  if (before === after || Math.max(before.length, after.length) > 6000)
    return [whole(before), whole(after)];
  const tokens = (s: string) => s.match(/[\p{L}\p{M}\p{N}]+|\s+|[^\s]/gu) ?? [];
  const a = tokens(before),
    b = tokens(after);
  if (!a.length || !b.length || a.length * b.length > 65536)
    return [whole(before), whole(after)];
  const stride = b.length + 1;
  const lengths = new Uint16Array((a.length + 1) * stride);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) {
      const k = i * stride + j;
      lengths[k] =
        a[i] === b[j]
          ? lengths[k + stride + 1] + 1
          : Math.max(lengths[k + 1], lengths[k + stride]);
    }
  const left: Fragment[] = [],
    right: Fragment[] = [];
  function append(out: Fragment[], s: string, changed: boolean) {
    const previous = out.at(-1);
    if (previous && previous.changed === changed) previous.text += s;
    else out.push({ text: s, changed });
  }
  let i = 0,
    j = 0;
  while (i < a.length || j < b.length) {
    const k = i * stride + j;
    if (i < a.length && j < b.length && a[i] === b[j]) {
      append(left, a[i++], false);
      append(right, b[j++], false);
    } else if (
      j === b.length ||
      (i < a.length && lengths[k + stride] >= lengths[k + 1])
    ) {
      append(left, a[i++], true);
    } else append(right, b[j++], true);
  }
  return [left, right];
}

function Parts({ items }: { items: Fragment[] }) {
  return (
    <>
      {items.map((s, i) =>
        s.changed ? <mark key={i}>{s.text}</mark> : s.text,
      )}
    </>
  );
}

function Pair({ before, value }: { before: unknown; value: unknown }) {
  const words = useMemo(() => {
    if (
      typeof before === "string" &&
      typeof value === "string" &&
      before &&
      value &&
      !formula(before) &&
      !formula(value) &&
      /\s/.test(before + value)
    )
      return compareWords(before, value);
  }, [before, value]);
  return (
    <div className="reviewPair" data-words={!!words}>
      <del dir="auto">
        {words ? (
          <Parts items={words[0]} />
        ) : formula(before) ? (
          <code>{before}</code>
        ) : (
          text(before)
        )}
      </del>
      <ArrowRight aria-hidden="true" />
      <ins dir="auto">
        {words ? (
          <Parts items={words[1]} />
        ) : formula(value) ? (
          <code>{value}</code>
        ) : (
          text(value)
        )}
      </ins>
    </div>
  );
}

function Comparison({ change: c }: { change: Obj }) {
  const sameFormula = c.before === c.value && formula(c.value);
  const result =
    (c.old !== c.before || c.new !== c.value) &&
    (c.old != null || c.new != null);
  return (
    <>
      {sameFormula ? (
        <code className="reviewFormula">{c.value}</code>
      ) : (
        <Pair before={c.before} value={c.value} />
      )}
      {result && (
        <div className="reviewResult">
          <small>{t("Ergebnis", "Result")}</small>
          <Pair before={c.old} value={c.new} />
        </div>
      )}
    </>
  );
}

function Correct({
  op,
  source,
  disabled,
  commit,
  onCorrect,
}: {
  op: Obj;
  onCorrect?: (target?: string) => void;
  source: Obj;
  disabled: boolean;
  commit: (value: string | number) => void;
}) {
  const [draft, setDraft] = useState<string>();
  const button = useRef<HTMLButtonElement>(null);
  const errorId = useId();
  if (typeof op.value !== "string" && typeof op.value !== "number") return null;
  const editLabel = t("Wert ändern", "Edit value") + " · " + op.target;
  const restoreLabel =
    t("Vorschlag wiederherstellen", "Restore suggestion") + " · " + op.target;
  const submitLabel =
    t("Korrektur übernehmen", "Apply correction") + " · " + op.target;
  const cancelLabel =
    t("Korrektur abbrechen", "Cancel correction") + " · " + op.target;
  const changed = op.value !== source.value;
  if (draft === undefined)
    return (
      <div className="reviewEditActions">
        {changed && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => commit(source.value)}
            title={restoreLabel}
            aria-label={restoreLabel}
          >
            <Undo2 aria-hidden="true" />
          </button>
        )}
        <button
          ref={button}
          type="button"
          disabled={disabled}
          onClick={() => {
            onCorrect?.(op.target);
            setDraft(String(op.value));
          }}
          title={editLabel}
          aria-label={editLabel}
        >
          <Pencil aria-hidden="true" />
        </button>
      </div>
    );
  const parsed = correction(op.value, draft);
  const multiline =
    typeof op.value === "string" &&
    (/[\r\n]/.test(op.value) ||
      op.value.length > 60 ||
      /^(P\d+|T\d+\.|S\d+\.|L\d+)/.test(op.target));
  const finish = () => {
    onCorrect?.();
    setDraft(undefined);
    requestAnimationFrame(() => button.current?.focus({ preventScroll: true }));
  };
  const submit = () => {
    if (disabled || parsed === undefined) return;
    if (parsed !== op.value) commit(parsed);
    finish();
  };
  const props = {
    autoFocus: true,
    disabled,
    value: draft,
    "aria-label": op.target,
    "aria-invalid": parsed === undefined,
    "aria-describedby": parsed === undefined ? errorId : undefined,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setDraft(e.target.value),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.nativeEvent.isComposing) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        finish();
      }
      if (e.key === "Enter" && (!multiline || e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        e.stopPropagation();
        submit();
      }
    },
  };
  return (
    <div className="reviewCorrection">
      {multiline ? (
        <textarea {...props} rows={3} />
      ) : (
        <input
          {...props}
          type="text"
          inputMode={typeof op.value === "number" ? "decimal" : "text"}
        />
      )}
      <button
        type="button"
        aria-label={submitLabel}
        title={submitLabel}
        className="reviewApply"
        disabled={disabled || parsed === undefined}
        onClick={submit}
      >
        <Check aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label={cancelLabel}
        title={cancelLabel}
        onClick={finish}
      >
        <X aria-hidden="true" />
      </button>
      {parsed === undefined && (
        <small role="alert" id={errorId}>
          {t(
            "Gib eine gültige Zahl ohne Tausendertrennzeichen ein.",
            "Enter a valid number without thousands separators.",
          )}
        </small>
      )}
    </div>
  );
}

export default function ChangeReview({
  groups,
  original,
  selected,
  changes,
  onSelect,
  onPreview,
  correcting,
  onCorrect,
  disabled,
}: Props) {
  const ids = useMemo(() => original.map((op) => op.target), [original]);
  const all = useMemo(() => reviewGroups(groups, original), [groups, original]);
  const initial = new Map(original.map((op) => [op.target, op]));
  const chosen = new Map(selected.map((op) => [op.target, op]));
  const remembered = useRef(new Map<string, Obj>());
  // Remember confirmed corrections only for this proposal while it is open.
  // Never include remembered but unchecked entries in the outgoing selection.
  useLayoutEffect(() => {
    for (const op of selected) remembered.current.set(op.target, op);
  }, [selected]);
  const n = ids.filter((id) => chosen.has(id)).length;
  const direct = new Map(
    changes.filter((c) => c.direct).map((c) => [c.target, c]),
  );
  const manual = changes.filter((c) => c.direct && !initial.has(c.target));
  const computed = selected.length ? changes.filter((c) => !c.direct) : [];
  const choose = (targets: string[], include: boolean) => {
    if (!disabled)
      onSelect(
        selectTargets(original, selected, remembered.current, targets, include),
      );
  };
  return (
    <div className="changeReview">
      <div className="reviewTools">
        <span role="status">
          {t(
            `${n} von ${ids.length} ausgewählt`,
            `${n} of ${ids.length} selected`,
          )}
        </span>
        <div>
          <button
            type="button"
            disabled={disabled || !!correcting || n === ids.length}
            onClick={() => choose(ids, true)}
          >
            {t("Alle auswählen", "Select all")}
          </button>
          <button
            type="button"
            disabled={disabled || !!correcting || n === 0}
            onClick={() => choose(ids, false)}
          >
            {t("Keine auswählen", "Select none")}
          </button>
        </div>
      </div>
      <h4>{t("Direkte Änderungen", "Direct changes")}</h4>
      {all.map((group) => {
        const count = group.targets.filter((id) => chosen.has(id)).length;
        const multi = group.targets.length > 1;
        const mixed = count > 0 && count < group.targets.length;
        const label =
          group.targets[0] === "@design"
            ? t("Formatierung", "Formatting")
            : group.label;
        return (
          <section
            className="reviewGroup"
            key={group.targets[0]}
            data-selected={count > 0}
          >
            <label className="reviewGroupHead">
              <input
                type="checkbox"
                aria-label={label}
                disabled={disabled || !!correcting}
                checked={count === group.targets.length}
                ref={(el) => {
                  if (el) el.indeterminate = mixed;
                }}
                onChange={(e) => choose(group.targets, e.target.checked)}
              />
              <strong>{label}</strong>
              {multi && (
                <small>
                  {count} / {group.targets.length}
                </small>
              )}
            </label>
            {group.targets.map((id) => {
              const source = initial.get(id)!;
              const op = chosen.get(id);
              const comparison = op && direct.get(id);
              const proposal = op ?? remembered.current.get(id) ?? source;
              if (source.op === "design" || source.op === "conditional")
                return (
                  <div
                    key={id}
                    className="reviewItem"
                    data-target={id}
                    data-included={!!op}
                  >
                    {source.op === "conditional" ? (
                      <span className="designSummary">
                        <span
                          aria-hidden="true"
                          style={{
                            backgroundColor: ruleColors[source.tone]?.[2],
                          }}
                        />
                        {t("Bedingte Formatierung", "Conditional formatting")} ·{" "}
                        {ruleText({ ...source, threshold: source.value })}
                      </span>
                    ) : (
                      <DesignSummary
                        theme={source.value}
                        scope={source.scope}
                      />
                    )}
                    {op && onPreview && (
                      <button
                        type="button"
                        className="quiet"
                        disabled={!!correcting}
                        onClick={() =>
                          onPreview(
                            source.op === "conditional"
                              ? source.target
                              : source.scope,
                          )
                        }
                      >
                        {t("Im Dokument ansehen", "Preview in document")}
                      </button>
                    )}
                  </div>
                );
              return (
                <div
                  className={"reviewItem" + (comparison ? " diff" : "")}
                  data-target={id}
                  data-included={!!op}
                  key={id}
                >
                  {(multi || group.label !== id) && (
                    <b className="reviewTarget">{id}</b>
                  )}
                  <Comparison
                    change={
                      comparison || {
                        before: source.before,
                        value: proposal.value,
                      }
                    }
                  />
                  {op && (
                    <Correct
                      op={op}
                      source={source}
                      disabled={disabled || (!!correcting && correcting !== id)}
                      onCorrect={onCorrect}
                      commit={(value) => {
                        if (!disabled)
                          onSelect(
                            selected.map((item) =>
                              item === op ? { ...op, value } : item,
                            ),
                          );
                      }}
                    />
                  )}
                </div>
              );
            })}
          </section>
        );
      })}
      {manual.map((c, i) => (
        <div className="reviewExtra diff" key={i}>
          <b className="reviewTarget">{c.target}</b>
          <Comparison change={c} />
        </div>
      ))}
      {computed.length > 0 && (
        <section className="reviewComputed">
          <h4>
            <Sigma aria-hidden="true" />
            {t("Berechnete Änderungen", "Calculated changes")} ·{" "}
            {computed.length}
          </h4>
          {computed.map((c, i) => (
            <div
              className="diff"
              key={c.target + "-" + i}
              data-target={c.target}
            >
              <b className="reviewTarget">{c.target}</b>
              <Comparison change={c} />
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
