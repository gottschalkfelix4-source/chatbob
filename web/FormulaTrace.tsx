import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ArrowUpRight,
} from "lucide-react";
import { type Obj, type Ref, t, region } from "./api";
import { Modal, Icon } from "./ui";
import { display } from "./gridValues";
import {
  inputPage,
  traceable,
  traceCell,
  traceTabs,
  pageSize,
  priorRevision,
  type TabCells,
} from "./formulaInputs";
import { readVersion } from "./readVersion";
import "./formulaTrace.css";

type Location = { address: string; offset: number };
export type TraceSource = { file: Ref; original?: Obj; allowPrevious: boolean };

function Amount({
  address,
  cell,
  prior,
}: {
  address: string;
  cell?: Obj;
  prior?: TabCells;
}) {
  const name = address.slice(0, address.lastIndexOf("!"));
  const old = prior && traceCell(prior, address);
  const known = prior?.has(name);
  const text = (c?: Obj) => display(c, region) || t("Leer", "Empty");
  const unavailable = old?.state || old?.type === "e";
  const updated =
    prior &&
    (!known ||
      unavailable ||
      old?.raw !== cell?.raw ||
      old?.value !== cell?.value ||
      old?.type !== cell?.type);
  const exact =
    updated && old?.value !== cell?.value && text(old) === text(cell);
  return (
    <span className="formulaAmount">
      {updated && (
        <span className="formulaPrior">
          {!known
            ? t("Blatt fehlt", "Sheet missing")
            : unavailable
              ? t("Nicht berechnet", "Not computed")
              : exact
                ? String(old?.value)
                : text(old)}
          {" → "}
        </span>
      )}
      <strong>{exact ? String(cell?.value) : text(cell)}</strong>
    </span>
  );
}

export function FormulaTrace({
  sheets,
  anchor,
  source,
  jump,
  close,
}: {
  sheets: Obj[];
  anchor: string;
  source: TraceSource;
  jump: (address: string) => void;
  close: () => void;
}) {
  const { file, original, allowPrevious } = source;
  const [trail, update] = useState<Location[]>([
    { address: anchor, offset: 0 },
  ]);
  const { address, offset } = trail.at(-1)!;
  const tabs = useMemo(() => traceTabs(sheets), [sheets]);
  const [prior, setPrior] = useState<TabCells | undefined>(() =>
    original ? traceTabs(original.sheets) : undefined,
  );
  const [busy, work] = useState(false),
    [error, fail] = useState(false);
  const cancel = useRef<AbortController | null>(null);
  const head = useRef<HTMLButtonElement>(null);
  const jumping = useRef(false);
  useEffect(() => () => cancel.current?.abort(), []);
  const rev = original
    ? file.rev
    : allowPrevious
      ? priorRevision(file.rev, file.comparedRev)
      : undefined;
  const root = traceCell(tabs, address);
  const old = prior && traceCell(prior, address);
  const page = inputPage(tabs, address, offset);
  const active = original ? t("Entwurf", "Draft") : "v" + file.rev;
  async function compare() {
    if (!rev || busy || prior) return;
    const controller = new AbortController();
    cancel.current = controller;
    work(true);
    fail(false);
    try {
      const view = await readVersion(file.id, rev, controller.signal);
      if (view.type !== "sheet" || !Array.isArray(view.sheets))
        throw Error("sheet");
      setPrior(traceTabs(view.sheets));
    } catch {
      if (!controller.signal.aborted) fail(true);
    } finally {
      if (!controller.signal.aborted) work(false);
    }
  }
  function show(next: Location[]) {
    update(next);
    requestAnimationFrame(() => head.current?.focus());
  }
  function move(n: number) {
    show([...trail.slice(0, -1), { address, offset: n }]);
  }
  function open(key: string) {
    jumping.current = true;
    close();
    jump(key);
  }
  return (
    <Modal
      title={t("Rechenweg", "Calculation steps")}
      size="medium"
      close={close}
      restoreFocus={() => !jumping.current}
    >
      <div className="formulaTrace">
        <div className="formulaPath">
          {trail.length > 1 && (
            <button
              className="quiet"
              type="button"
              onClick={() => show(trail.slice(0, -1))}
            >
              <ArrowLeft />
              {trail.at(-2)?.address}
            </button>
          )}
          <span>
            {file.name} · {prior && "v" + rev + " → "}
            {active}
          </span>
          {!prior && rev && (
            <button type="button" onClick={compare} disabled={busy}>
              {busy
                ? t("Lädt …", "Loading…")
                : t("Mit v", "Compare with v") + rev + t(" vergleichen", "")}
            </button>
          )}
        </div>
        {error && (
          <p role="alert">
            {t(
              "Vergleichsversion nicht verfügbar. Zugriff und Verbindung prüfen.",
              "Comparison version unavailable. Check access and connection.",
            )}
          </p>
        )}
        <div className="formulaRoot">
          <div>
            <button
              ref={head}
              className="quiet"
              type="button"
              onClick={() => open(address)}
            >
              {address}
              <ArrowUpRight />
            </button>
            <Amount address={address} cell={root} prior={prior} />
          </div>
          {old?.type === "f" && old.raw !== root?.raw && (
            <code className="formulaPrior">
              v{rev} · {old.raw}
            </code>
          )}
          <code>{root?.raw}</code>
        </div>
        {prior && old?.raw !== root?.raw && (
          <p>
            {t(
              "Die Formel hat sich geändert. Die Eingaben gehören zur neueren Fassung.",
              "The formula changed. Inputs refer to the newer version.",
            )}
          </p>
        )}
        {!page ? (
          <p>
            {t(
              "Für diese Formel ist kein vollständiger Zellbezug verfügbar.",
              "The full input list is unavailable for this formula.",
            )}
          </p>
        ) : (
          <>
            <div className="formulaPage">
              <h4 aria-live="polite">
                {t("Eingaben", "Inputs")} ·{" "}
                {page.count > pageSize &&
                  offset + 1 + "–" + (offset + page.items.length) + " / "}
                {page.count.toLocaleString(region)}
              </h4>
              {page.count > pageSize && (
                <div>
                  <Icon
                    label={t("Vorige Eingaben", "Previous inputs")}
                    disabled={offset === 0}
                    onClick={() => move(offset - pageSize)}
                  >
                    <ChevronLeft />
                  </Icon>
                  <Icon
                    label={t("Weitere Eingaben", "Next inputs")}
                    disabled={offset + pageSize >= page.count}
                    onClick={() => move(offset + pageSize)}
                  >
                    <ChevronRight />
                  </Icon>
                </div>
              )}
            </div>
            <ol start={offset + 1}>
              {page.items.map(({ key, cell, via }, i) => {
                const previous = prior && traceCell(prior, key);
                return (
                  <li key={i + "-" + key}>
                    <div>
                      <button
                        type="button"
                        className="quiet"
                        onClick={() => open(key)}
                      >
                        {key}
                        <ArrowUpRight />
                      </button>
                      <Amount address={key} cell={cell} prior={prior} />
                    </div>
                    {previous?.type === "f" && previous.raw !== cell?.raw && (
                      <code className="formulaPrior">
                        v{rev} · {previous.raw}
                      </code>
                    )}
                    {cell?.type === "f" && <code>{cell.raw}</code>}
                    {via !== key && (
                      <small>
                        {t("Aus", "From")} {via}
                      </small>
                    )}
                    {traceable(cell) &&
                      trail.length < 50 &&
                      !trail.some((l) => l.address === key) && (
                        <button
                          type="button"
                          className="quiet traceFurther"
                          onClick={() =>
                            show([...trail, { address: key, offset: 0 }])
                          }
                        >
                          {t("Eingaben von ", "Inputs to ")}
                          {key}
                          <ChevronRight />
                        </button>
                      )}
                  </li>
                );
              })}
            </ol>
            <small>
              {t(
                "Lokal neu berechnet. Die Liste zeigt verwendete Zellbezüge, auch innerhalb eines Bereichs.",
                "Recalculated locally. The list shows referenced cells, including individual cells within a range.",
              )}
            </small>
          </>
        )}
      </div>
    </Modal>
  );
}
