import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, PanelLeft } from "lucide-react";
import { type Obj, type Ref, invalidate, post, t } from "./api";
import { Icon } from "./ui";

function pageName(n: number) {
  return t("Seite ", "Page ") + n;
}

function status(page: Obj) {
  return page.ocr ? "OCR" : page.scan ? t("Scan", "Scan") : t("Text", "Text");
}

export default function PdfPages({
  file,
  pages,
  index,
  move,
  ocrAllowed,
  tools,
  children,
}: {
  file: Ref;
  pages: Obj[];
  index: number;
  move: (page: number) => void;
  ocrAllowed: boolean;
  tools: ReactNode;
  children: ReactNode;
}) {
  const page = pages[index - 1];
  const pending = pages.filter((p) => p.scan).map((p) => p.page as number);
  const [sidebar, setSidebar] = useState(
    !window.matchMedia("(max-width: 600px)").matches,
  );
  const [progress, update] = useState("");
  const [errors, setErrors] = useState<Record<number, string>>({});
  const active = useRef<{ stop: boolean } | null>(null);
  const list = useRef<HTMLElement>(null);
  const failed = pending.filter((n) => errors[n]);
  useEffect(
    () => () => {
      if (active.current) active.current.stop = true;
    },
    [],
  );
  useEffect(() => {
    const current = list.current?.querySelector('[aria-current="page"]');
    current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [index, sidebar]);

  async function recognize(targets: number[]) {
    if (!ocrAllowed || active.current) return;
    const run = { stop: false };
    active.current = run;
    const base = "files/" + file.id;
    try {
      for (const [step, n] of targets.entries()) {
        if (run.stop) break;
        move(n);
        update(
          "OCR · " + pageName(n) + " · " + (step + 1) + "/" + targets.length,
        );
        setErrors((state) => ({ ...state, [n]: "" }));
        try {
          await post(base + "/ocr", { rev: file.rev, page: n });
          await invalidate(base, "items", "knowledge");
        } catch (e) {
          setErrors((state) => ({ ...state, [n]: (e as Error).message }));
          // A blank page only affects itself. Stop on lost access, version or service errors.
          if ((e as Obj).status !== 422) break;
        }
      }
    } finally {
      active.current = null;
      update("");
    }
  }

  return (
    <>
      <div className="formatBar pdfTools">
        {pages.length > 1 && (
          <Icon
            label={t("Seitenleiste", "Page list")}
            aria-pressed={sidebar}
            onClick={() => setSidebar(!sidebar)}
          >
            <PanelLeft />
          </Icon>
        )}
        <Icon
          label={t("Vorige Seite", "Previous page")}
          disabled={index <= 1}
          onClick={() => move(index - 1)}
        >
          <ChevronLeft />
        </Icon>
        {pages.length ? (
          <select
            aria-label={t("PDF-Seite", "PDF page")}
            value={index}
            onChange={(e) => move(Number(e.target.value))}
          >
            {pages.map((p) => (
              <option key={p.page} value={p.page}>
                {p.page} / {pages.length} · {status(p)}
              </option>
            ))}
          </select>
        ) : (
          <span>{index}</span>
        )}
        <Icon
          label={t("Nächste Seite", "Next page")}
          disabled={pages.length > 0 && index >= pages.length}
          onClick={() => move(index + 1)}
        >
          <ChevronRight />
        </Icon>
        {tools}
      </div>
      {(progress || !!pending.length) && (
        <div className="pdfWork">
          {progress ? (
            <>
              <span role="status">{progress}</span>
              <button
                onClick={() => {
                  if (active.current) active.current.stop = true;
                }}
              >
                {t("Nach dieser Seite stoppen", "Stop after this page")}
              </button>
            </>
          ) : (
            <>
              {ocrAllowed && page?.scan && (
                <button onClick={() => void recognize([index])}>
                  {errors[index]
                    ? t("OCR wiederholen", "Retry OCR")
                    : t("Lokale OCR", "Local OCR")}
                  {" · " + pageName(index)}
                </button>
              )}
              {ocrAllowed && pending.length > 1 && (
                <button onClick={() => void recognize(pending)}>
                  {t("Alle Scans lesen", "Read all scans")} ({pending.length})
                </button>
              )}
              {(!ocrAllowed || !page?.scan) && (
                <button className="quiet" onClick={() => move(pending[0])}>
                  {t("Scan prüfen", "Review scan")} · {pageName(pending[0])}
                </button>
              )}
              {failed.length > 0 && (
                <button className="quiet" onClick={() => move(failed[0])}>
                  {t("Nicht gelesen", "Unread")} ({failed.length})
                </button>
              )}
            </>
          )}
        </div>
      )}
      {errors[index] && page?.scan && (
        <div className="pdfError" role="alert">
          {pageName(index)} · {errors[index]}
        </div>
      )}
      <div className="pdfReader">
        {pages.length > 1 && sidebar && (
          <nav
            ref={list}
            className="pdfPages scroll"
            aria-label={t("PDF-Seiten", "PDF pages")}
          >
            {pages.map((p) => (
              <button
                key={p.page}
                aria-current={p.page === index ? "page" : undefined}
                aria-label={pageName(p.page) + " · " + status(p)}
                onClick={() => move(p.page)}
                className="quiet"
              >
                <span>{p.page}</span>
                <small>
                  {errors[p.page] && p.scan ? t("Prüfen", "Review") : status(p)}
                </small>
              </button>
            ))}
          </nav>
        )}
        <div className="pdfBody" key={index}>
          <div className="pdfScroll scroll" data-source={!!file.source}>
            {children}
          </div>
          {page?.text && (
            <details className="recognition" open={!!page.ocr || !!file.source}>
              <summary>
                {pageName(index)} ·{" "}
                {page.ocr
                  ? t(
                      "OCR · mit dem Original vergleichen",
                      "OCR · compare with original",
                    )
                  : t("Seitentext", "Page text")}
              </summary>
              <pre>{page.text}</pre>
            </details>
          )}
        </div>
      </div>
    </>
  );
}
