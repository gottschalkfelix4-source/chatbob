import { useMemo, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { type Obj, type Ref, t } from "./api";
import { useHub } from "./state";
import { KindIcon } from "./ui";
import { pageNumber, sourceLocations } from "./sourceLocations";
import "./document-sources.css";

export default function DocumentSources({
  file,
  text,
}: {
  file: Obj;
  text: string;
}) {
  const h = useHub();
  const { first, other } = useMemo(
    () => sourceLocations(file, text),
    [file, text],
  );
  const [expanded, setExpanded] = useState(false);
  const [query, search] = useState("");
  const ocr = new Set<string>(file.ocrSources ?? []);
  const ref = {
    id: file.id,
    name: file.name,
    rev: file.rev,
    source: true,
  } as Ref;
  function location(anchor?: string) {
    if (!anchor) return "";
    const page = pageNumber(anchor);
    return (
      (page ? t("Seite ", "Page ") + page : anchor) +
      (ocr.has(anchor) ? " · OCR" : "")
    );
  }
  function button(anchor?: string, compact = false) {
    const name = file.name + " · v" + file.rev;
    const label = name + (anchor ? " · " + location(anchor) : "");
    return (
      <button
        key={anchor || name}
        type="button"
        aria-label={label}
        title={label}
        onClick={() => h.show({ ...ref, anchor })}
      >
        {!compact && <KindIcon ext={file.name.split(".").at(-1)} />}
        <span>{compact ? location(anchor) : label}</span>
        {!compact && <ArrowUpRight />}
      </button>
    );
  }
  return (
    <div className="documentSources">
      {first.length ? first.map((a) => button(a)) : button()}
      {!!other.length && (
        <details onToggle={(e) => setExpanded(e.currentTarget.open)}>
          <summary>
            {t("Weitere Fundstellen", "More locations")} ({other.length})
          </summary>
          {expanded && (
            <div className="documentLocations">
              {other.length > 12 && (
                <input
                  type="search"
                  placeholder={t("Fundstellen filtern", "Filter locations")}
                  aria-label={t("Fundstellen filtern", "Filter locations")}
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
              )}
              {other
                .filter((a) =>
                  location(a)
                    .toLowerCase()
                    .includes(query.trim().toLowerCase()),
                )
                .map((a) => button(a, true))}
            </div>
          )}
        </details>
      )}
    </div>
  );
}
