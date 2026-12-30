import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  FileText,
  ImagePlus,
  Italic,
  Link,
  ListTree,
  MessageSquare,
  Plus,
  Table2,
  Underline,
} from "lucide-react";
import { type Obj, t } from "./api";
import { type EditorProps } from "./Grid";
import { Drop, Field, Icon, Modal } from "./ui";
import { Write, PickImage } from "./EditorFields";
import { paint, wordPaint, wordType } from "./officeAppearance";
import "./officeAppearance.css";
import "./word.css";

type TableRows = {
  table: number;
  columns: number;
  rows: Map<number, Map<number, Obj[]>>;
};

function layout(blocks: Obj[]) {
  const groups: (Obj | TableRows)[] = [];
  const grids = new Map<number, TableRows>();
  const numbers = new Map<string, number>();
  let count = 0;
  for (const b of blocks) {
    if (b.kind === "header" || b.kind === "footer") continue;
    if (b.style === "List Number") numbers.set(b.id, ++count);
    else count = 0;
    if (!b.cell) {
      groups.push(b);
      continue;
    }
    const { index, row, col, cols } = b.cell;
    let grid = grids.get(index);
    if (!grid) {
      grid = { table: index, columns: cols, rows: new Map() };
      grids.set(index, grid);
      groups.push(grid);
    }
    const cells = grid.rows.get(row) ?? new Map<number, Obj[]>();
    grid.rows.set(row, cells);
    const entries = cells.get(col) ?? [];
    entries.push(b);
    cells.set(col, entries);
  }
  return {
    groups: [
      ...blocks.filter((b) => b.kind === "header"),
      ...groups,
      ...blocks.filter((b) => b.kind === "footer"),
    ],
    numbers,
    tableCount: grids.size,
    paragraphCount: blocks.filter((b) => b.kind === "paragraph").length,
  };
}

function WordTable({
  grid,
  paragraph,
  appearance,
}: {
  grid: TableRows;
  paragraph: (b: Obj) => ReactNode;
  appearance?: Obj;
}) {
  const title = t("Tabelle", "Table") + " " + grid.table;
  const covered = new Map<number, number>();
  return (
    <div
      className="wordGrid scroll"
      role="region"
      aria-label={title}
      tabIndex={0}
    >
      <table aria-label={title} style={{ minWidth: grid.columns * 86 }}>
        <tbody>
          {Array.from(grid.rows, ([row, cols]) => {
            const cells = [];
            for (let col = 1; col <= grid.columns; col++) {
              if ((covered.get(col) ?? 0) >= row) continue;
              const items = cols.get(col);
              if (!items) {
                cells.push(<td key={col} />);
                continue;
              }
              const { rowSpan, colSpan } = items[0].cell;
              for (let index = col; index < col + colSpan; index++)
                covered.set(index, row + rowSpan - 1);
              cells.push(
                <td
                  rowSpan={rowSpan}
                  colSpan={colSpan}
                  key={col}
                  style={paint(appearance?.[items[0].id])}
                >
                  {items.map(paragraph)}
                </td>,
              );
            }
            return <tr key={row}>{cells}</tr>;
          })}
        </tbody>
      </table>
    </div>
  );
}

type Span = { start: number; end: number; style: string };

function richText(b: Obj, range?: EditorProps["range"], marks: Obj[] = []) {
  const runs: Span[] = b.runs ?? [];
  if (!runs.length && !marks.length && !range) return b.text || "\u00a0";
  const chars = Array.from(b.text as string);
  const cuts = new Set([0, chars.length]);
  if (range) {
    cuts.add(range.start);
    cuts.add(range.end);
  }
  for (const s of [...runs, ...marks]) {
    cuts.add(s.start);
    cuts.add(s.end);
  }
  const positions = Array.from(cuts).sort((a, b) => a - b);
  let pointer = 0;
  let mark = 0;
  return positions.slice(1).map((end, i) => {
    const start = positions[i];
    while (runs[pointer]?.end <= start) pointer++;
    const run = runs[pointer];
    const flags = run?.start <= start ? run.style : "";
    let segment: ReactNode = chars.slice(start, end).join("");
    if (flags.includes("b")) segment = <strong>{segment}</strong>;
    if (flags.includes("i")) segment = <em>{segment}</em>;
    if (flags.includes("u")) segment = <u>{segment}</u>;
    // Keep imported links inert. Addresses are available on selection.
    if (flags.includes("a"))
      segment = <span className="wordLink">{segment}</span>;
    while (marks[mark]?.end <= start) mark++;
    if (marks[mark]?.start <= start)
      segment = <mark style={paint(marks[mark])}>{segment}</mark>;
    else if (range && start >= range.start && end <= range.end)
      segment = <mark>{segment}</mark>;
    return <span key={start}>{segment}</span>;
  });
}

function hasMark(runs: Span[], style: string, start: number, end: number) {
  let index = start;
  for (const r of runs) {
    if (r.end <= index) continue;
    if (r.start > index || !r.style.includes(style[0])) return false;
    index = r.end;
    if (index >= end) return true;
  }
  return false;
}

type EntryType = "table" | "comment" | "link";
function Entry({
  kind,
  close,
  add,
  selected,
}: {
  kind: EntryType;
  close: () => void;
  add: (value: unknown, label?: string) => void;
  selected: string;
}) {
  const [text, set] = useState(""),
    [label, rename] = useState(""),
    [nr, rows] = useState("3"),
    [nc, columns] = useState("3");
  const table = kind === "table",
    link = kind === "link";
  const split = text.includes("\t") ? "\t" : ";";
  const data = text
    .replace(/\r?\n$/, "")
    .split(/\r?\n/)
    .map((row) => row.split(split));
  const pasted = table && !!text.trim();
  const valid = table
    ? pasted
      ? data.length <= 100 &&
        data[0].length <= 30 &&
        data.every(
          (row) =>
            row.length === data[0].length && row.every((s) => s.length <= 5000),
        )
      : Number.isInteger(+nr) &&
        +nr > 0 &&
        +nr <= 100 &&
        Number.isInteger(+nc) &&
        +nc > 0 &&
        +nc <= 30
    : link
      ? /^https?:\/\/[^\s\\]+$/.test(text.trim())
      : !!text.trim();
  return (
    <Modal
      title={
        table
          ? t("Tabelle einfügen", "Insert table")
          : link
            ? t("Link einfügen", "Insert link")
            : t("Kommentieren", "Add comment")
      }
      close={close}
    >
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (valid) {
            add(
              table ? (pasted ? data : [+nr, +nc]) : text.trim(),
              !selected && link ? label : undefined,
            );
            close();
          }
        }}
      >
        {selected && !table && <q className="wordSelection">{selected}</q>}
        {table && !pasted && (
          <div className="cols">
            <Field label={t("Zeilen", "Rows")}>
              <input
                type="number"
                min={1}
                max={100}
                value={nr}
                onChange={(e) => rows(e.target.value)}
              />
            </Field>
            <Field label={t("Spalten", "Columns")}>
              <input
                type="number"
                min={1}
                max={30}
                value={nc}
                onChange={(e) => columns(e.target.value)}
              />
            </Field>
          </div>
        )}
        {link ? (
          <>
            {!selected && (
              <Field label={t("Linktext", "Link text")}>
                <input
                  value={label}
                  maxLength={2048}
                  onChange={(e) => rename(e.target.value)}
                />
              </Field>
            )}
            <Field label={t("Webadresse", "Web address")}>
              <input
                type="url"
                required
                autoFocus
                value={text}
                maxLength={2048}
                placeholder="https://"
                onChange={(e) => set(e.target.value)}
              />
            </Field>
          </>
        ) : (
          <Field
            label={
              table
                ? t(
                    "Oder Zellen aus Excel einfügen",
                    "Or paste cells from Excel",
                  )
                : t("Kommentar", "Comment")
            }
          >
            <textarea
              value={text}
              rows={5}
              autoFocus
              maxLength={table ? 60000 : 4000}
              onChange={(e) => set(e.target.value)}
            />
          </Field>
        )}
        {table && (
          <small>
            {pasted && valid
              ? data.length + " × " + data[0].length
              : t(
                  "Spalten mit Tabulator oder Semikolon trennen. Bis zu 100 Zeilen und 30 Spalten.",
                  "Separate columns with tabs or semicolons. Up to 100 rows and 30 columns.",
                )}
          </small>
        )}
        <div className="row end">
          <button type="button" onClick={close}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button type="submit" className="primary" disabled={!valid}>
            {t("Einfügen", "Insert")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function Word({
  v,
  anchor,
  range,
  select,
  apply,
  activity,
  editable,
  zoom,
  query,
  changed,
}: EditorProps) {
  const active = v.blocks.find((b: Obj) => b.id === anchor) || v.blocks[0];
  const [dialog, open] = useState<EntryType | "image">(),
    [outline, set] = useState(false);
  const [reading, read] = useState(false);
  const root = useRef<HTMLDivElement>(null),
    pending = useRef<string | null>(null);
  const { groups, numbers, paragraphCount, tableCount } = useMemo(
    () => layout(v.blocks),
    [v.blocks],
  );
  const activeRange = range && range.key === active?.id ? range : undefined;
  const text = Array.from((active?.text ?? "") as string);
  const span = activeRange
    ? {
        start: activeRange.start,
        end: activeRange.end,
        before: text.slice(activeRange.start, activeRange.end).join(""),
      }
    : undefined;
  const close = () => open(undefined);
  const op = (kind: string, value: unknown, label?: string) => {
    if (kind === "append") pending.current = "P" + (paragraphCount + 1);
    if (kind === "table") pending.current = "T" + (tableCount + 1) + ".R1C1.P1";
    if (kind === "pageBreak") pending.current = "P" + (paragraphCount + 1);
    apply({
      op: kind,
      value,
      target: active?.id || "P1",
      ...(span &&
      ["bold", "italic", "underline", "link", "comment"].includes(kind)
        ? { span }
        : {}),
      ...(label ? { label } : {}),
    });
  };
  useEffect(() => {
    const key = pending.current;
    if (key && v.blocks.some((x: Obj) => x.id === key)) {
      pending.current = null;
      select(key);
      requestAnimationFrame(() =>
        root.current
          ?.querySelector<HTMLTextAreaElement>(".selected textarea")
          ?.focus({ preventScroll: true }),
      );
    }
  }, [v.blocks, select]);
  useEffect(() => {
    root.current
      ?.querySelector(".selected")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [anchor, reading]);
  useEffect(() => {
    if (query)
      root.current
        ?.querySelector(".match")
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [query]);
  const marked = (k: string) =>
    hasMark(active?.runs ?? [], k, span?.start ?? 0, span?.end ?? text.length);
  const paragraph = (b: Obj) => {
    const editing =
      active === b && editable && !reading && !b.field && !b.break;
    const tagged = range?.key === b.id ? range : undefined;
    const title =
      b.kind === "header"
        ? t("Kopfzeile", "Header")
        : b.kind === "footer"
          ? t("Fußzeile", "Footer")
          : b.id;
    const common = (b.style ?? "").replaceAll(" ", "");
    const design = v.appearance?.[b.id];
    const number = numbers.get(b.id);
    const state = active === b;
    return (
      <div
        key={b.id}
        data-anchor={b.id}
        className={
          "paragraph " +
          b.kind +
          (state ? " selected" : "") +
          (changed.has(b.id) ? " changed" : "") +
          (query && b.text.toLowerCase().includes(query.toLowerCase())
            ? " match"
            : "")
        }
        style={
          {
            ...wordPaint(design),
            textAlign: b.align || undefined,
          } as CSSProperties
        }
        tabIndex={editing ? undefined : 0}
        role={editing ? "group" : "button"}
        onClick={() => {
          if (!state) select(b.id);
        }}
        onKeyDown={(e) => {
          if (["Enter", " "].includes(e.key) && e.target === e.currentTarget) {
            e.preventDefault();
            select(b.id);
            const el = e.currentTarget;
            requestAnimationFrame(() => el.querySelector("textarea")?.focus());
          }
        }}
      >
        <small aria-hidden="true" title={title}>
          {b.kind === "header" || b.kind === "footer"
            ? (b.kind === "header" ? t("Kopf", "Hdr") : t("Fuß", "Ftr")) +
              (b.id.startsWith("first_page_")
                ? " 1"
                : b.id.startsWith("even_page_")
                  ? " 2"
                  : "")
            : b.id}
        </small>
        {b.break && (
          <span className="wordBreak">{t("Seitenumbruch", "Page break")}</span>
        )}
        {editing ? (
          <div
            className={
              "wordInput " +
              common +
              (b.runs?.length || design?.marks?.length ? " styled" : "")
            }
            style={{
              fontWeight: marked("bold") ? 650 : undefined,
              ...wordType(design),
              fontStyle: marked("italic") ? "italic" : undefined,
              textDecoration: marked("underline") ? "underline" : undefined,
            }}
          >
            <Write
              key={b.id}
              label={b.id}
              value={b.text}
              mark={select}
              target={b.id}
              range={range}
              apply={apply}
              activity={activity}
            />
            {(b.runs?.length > 0 || design?.marks?.length > 0) && (
              <p className="wordReview" aria-hidden="true">
                {richText(b, tagged, design?.marks)}
              </p>
            )}
          </div>
        ) : (
          <p className={common} style={wordType(design)}>
            {number && <span className="wordNumber">{number}. </span>}
            {richText(b, tagged, design?.marks)}
          </p>
        )}
        {b.images.map((src: string, i: number) => (
          <img
            key={i}
            src={src}
            alt={t("Eingebettetes Bild", "Embedded image")}
          />
        ))}
      </div>
    );
  };
  const styles = [
    "Normal",
    "Title",
    "Heading 1",
    "Heading 2",
    "Heading 3",
    "List Bullet",
    "List Number",
    "Quote",
  ];
  const typeNames = [
    "Normal",
    "Titel",
    "Überschrift 1",
    "Überschrift 2",
    "Überschrift 3",
    "Aufzählung",
    "Nummeriert",
    "Zitat",
  ];
  const headings = v.blocks.filter((x: Obj) =>
    /Heading|Title|Überschrift/.test(x.style),
  );
  const controls = editable && !reading;
  const textAction = !!active && !active.field && !active.break;
  return (
    <>
      <div
        className="formatBar wordBar"
        role="group"
        aria-label={t("Text und Format", "Text and formatting")}
      >
        <Icon
          label={t("Gliederung", "Outline")}
          aria-pressed={outline}
          onClick={() => set(!outline)}
        >
          <ListTree />
        </Icon>
        {editable && (
          <button
            className="quiet"
            aria-pressed={reading}
            onClick={() => read(!reading)}
          >
            {reading ? t("Bearbeiten", "Edit") : t("Lesen", "Read")}
          </button>
        )}
        {controls && (
          <>
            <select
              aria-label={t("Formatvorlage", "Style")}
              disabled={!textAction}
              value={active?.style || "Normal"}
              onChange={(e) => op("style", e.target.value)}
            >
              {active?.style && !styles.includes(active.style) && (
                <option value={active.style}>{active.style}</option>
              )}
              {styles.map((s, i) => (
                <option value={s} key={s}>
                  {t(typeNames[i], s)}
                </option>
              ))}
            </select>
            {(
              [
                ["bold", t("Fett", "Bold"), Bold],
                ["italic", t("Kursiv", "Italic"), Italic],
                ["underline", t("Unterstrichen", "Underline"), Underline],
              ] as const
            ).map(([field, label, Symbol]) => (
              <Icon
                key={field}
                label={label}
                disabled={!textAction || !text.length}
                aria-pressed={marked(field)}
                onClick={() => op(field, !marked(field))}
              >
                <Symbol />
              </Icon>
            ))}
            <Drop
              trigger={
                <Icon
                  disabled={!textAction}
                  label={t("Ausrichtung", "Alignment")}
                >
                  <AlignLeft />
                </Icon>
              }
              items={(
                [
                  ["left", t("Linksbündig", "Align left"), AlignLeft],
                  ["center", t("Zentriert", "Center"), AlignCenter],
                  ["right", t("Rechtsbündig", "Align right"), AlignRight],
                  ["justify", t("Blocksatz", "Justify"), AlignJustify],
                ] as const
              ).map(([k, label, icon]) => ({
                label,
                icon,
                click: () => op("align", k),
              }))}
            />
            <Icon
              label={t("Absatz hinzufügen", "Add paragraph")}
              onClick={() => op("append", "")}
            >
              <Plus />
            </Icon>
            <Drop
              label={t("Einfügen", "Insert")}
              items={[
                {
                  label: t("Tabelle", "Table"),
                  icon: Table2,
                  click: () => open("table"),
                },
                {
                  label: t("Seitenumbruch", "Page break"),
                  icon: FileText,
                  click: () => op("pageBreak", ""),
                },
                textAction && {
                  label: t("Bild einfügen", "Insert image"),
                  icon: ImagePlus,
                  click: () => open("image"),
                },
                textAction && {
                  label: "Link",
                  icon: Link,
                  click: () => open("link"),
                },
                textAction &&
                  text.length > 0 &&
                  ["paragraph", "table"].includes(active.kind) && {
                    label: t("Kommentar", "Comment"),
                    icon: MessageSquare,
                    click: () => open("comment"),
                  },
              ]}
            />
          </>
        )}
      </div>
      {outline && (
        <div className="formatBar wordOutline">
          {headings.map((x: Obj) => (
            <button key={x.id} onClick={() => select(x.id)}>
              {x.text.slice(0, 40) || x.id}
            </button>
          ))}
          {!headings.length && (
            <span className="caption">
              {t("Keine Überschriften vorhanden", "No headings yet")}
            </span>
          )}
        </div>
      )}
      {active?.links?.length > 0 && (
        <div className="wordAddresses">
          {active.links.map((link: string, i: number) => (
            <code key={i}>{link}</code>
          ))}
        </div>
      )}
      {active?.field && (
        <small className="caption">
          {t("Geschütztes Feld · nur lesen", "Protected field · read only")}
        </small>
      )}
      <div className="paperScroll scroll" ref={root}>
        <div
          className={
            Object.keys(v.appearance ?? {}).length
              ? "wordPage printColors"
              : "wordPage"
          }
          style={{ fontSize: zoom * 16 }}
        >
          {groups.map((b) =>
            b.table ? (
              <WordTable
                key={"grid" + b.table}
                grid={b as TableRows}
                appearance={v.appearance}
                paragraph={paragraph}
              />
            ) : (
              paragraph(b)
            ),
          )}
          {v.comments.length > 0 && (
            <section className="wordComments">
              <h3>
                {t("Kommentare", "Comments")} · {v.comments.length}
              </h3>
              {v.comments.map((x: Obj) => (
                <div key={x.id} className="commentNote">
                  {x.anchor && (
                    <button className="link" onClick={() => select(x.anchor)}>
                      {x.anchor}
                    </button>
                  )}
                  <strong>{x.author}</strong>
                  <p>{x.text}</p>
                </div>
              ))}
            </section>
          )}
        </div>
      </div>
      {dialog === "image" ? (
        <PickImage close={close} set={(s) => op("image", s)} />
      ) : (
        dialog && (
          <Entry
            kind={dialog}
            close={close}
            selected={span?.before || ""}
            add={(value, label) => op(dialog, value, label)}
          />
        )
      )}
    </>
  );
}
