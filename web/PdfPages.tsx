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

function matched(text: string, query: string) {
  const term = query.trim();
  if (!term) return text;
  const source = text.toLowerCase(),
    needle = term.toLowerCase();
  const result: ReactNode[] = [];
  let pos = 0;
  for (let n = 0; n < 200; n++) {
    const offset = source.indexOf(needle, pos);
    if (offset < 0) break;
    result.push(
      text.slice(pos, offset),
      <mark key={offset}>{text.slice(offset, offset + term.length)}</mark>,
    );
    pos = offset + term.length;
  }
  result.push(text.slice(pos));
  return result;
}

export default function PdfPages({
  file,
  pages,
  index,
  move,
  query,
  ocrAllowed,
  tools,
  children,
}: {
  file: Ref;
  pages: Obj[];
  index: number;
  move: (page: number) => void;
  query: string;
  ocrAllowed: boolean;
  tools: ReactNode;
  children: ReactNode;
}) {
  const page = pages[index - 1];
  const notes: Obj[] = page?.annotations?.filter((a: Obj) => a.text) || [];
  const search = query.trim().toLowerCase();
  const hits = search
    ? pages
        .filter((p) => p.text.toLowerCase().includes(search))
        .map((p) => p.page as number)
    : [];
  const rank = hits.indexOf(index);
  const pending = pages.filter((p) => p.scan).map((p) => p.page as number);
  const [sidebar, setSidebar] = useState(
    !window.matchMedia("(max-width: 600px)").matches,
  );
  const [progress, update] = useState("");
  const [errors, setErrors] = useState<Record<number, string>>({});
  const active = useRef<{ stop: boolean } | null>(null);
  const list = useRef<HTMLElement>(null);
  const text = useRef<HTMLPreElement>(null);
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
  useEffect(() => {
    if (search)
      text.current?.querySelector("mark")?.scrollIntoView({ block: "nearest" });
  }, [search, index]);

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
        {search && pages.length > 0 && (
          <div className="pdfSearchState">
            <span role="status">
              {hits.length
                ? rank + 1 + " / " + hits.length + t(" Seiten", " pages")
                : t("Kein Treffer", "No match")}
            </span>
            {!!hits.length && (
              <>
                <Icon
                  label={t("Vorige Trefferseite", "Previous matching page")}
                  onClick={() =>
                    move(hits[rank < 1 ? hits.length - 1 : rank - 1])
                  }
                >
                  <ChevronLeft />
                </Icon>
                <Icon
                  label={t("Nächste Trefferseite", "Next matching page")}
                  onClick={() => move(hits[(rank + 1) % hits.length])}
                >
                  <ChevronRight />
                </Icon>
              </>
            )}
          </div>
        )}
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
              {page?.mixed && page?.scan && (
                <span>
                  {t("Text und möglicher Scan", "Text and possible scan")}
                </span>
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
          {(page?.text || notes.length > 0) && (
            <details
              className="recognition"
              open={!!page.ocr || !!file.source || !!search || !!notes.length}
            >
              <summary>
                {pageName(index)} ·{" "}
                {page.ocr
                  ? t(
                      "OCR · mit dem Original vergleichen",
                      "OCR · compare with original",
                    )
                  : t("Seitentext", "Page text")}
                {!!notes.length &&
                  " · " +
                    t("Kommentare", "Comments") +
                    " (" +
                    notes.length +
                    ")"}
              </summary>
              {!!notes.length && (
                <ul className="pdfNotes">
                  {notes.map((n, i) => (
                    <li key={i}>{n.text}</li>
                  ))}
                </ul>
              )}
              {page.text && <pre ref={text}>{matched(page.text, query)}</pre>}
            </details>
          )}
        </div>
      </div>
    </>
  );
}
