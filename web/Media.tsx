import {
  useDeferredValue,
  useEffect,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AudioLines,
  ArrowUp,
  Check,
  Download,
  FileImage,
  Film,
  Images,
  Maximize2,
  Microscope,
  Paperclip,
  Plus,
  RefreshCw,
  ScanText,
  Square,
  Undo2,
  Upload,
  X,
} from "lucide-react";
import {
  type Item,
  type List,
  type Obj,
  acceptsImages,
  call,
  date,
  fail,
  good,
  id,
  invalidate,
  post,
  readableState,
  run,
  save,
  size,
  region,
  t,
  url,
  useData,
} from "./api";
import { useHub } from "./state";
import { displayError } from "./errorMessages";
import {
  Action,
  Busy,
  CheckBox,
  Empty,
  Field,
  Find,
  Icon,
  Issue,
  Modal,
} from "./ui";
import "./media.css";

type Kind = "image" | "video" | "audio";
type Area = { x: number; y: number; w: number; h: number };
type Job = {
  id: string;
  kind: Kind;
  state: string;
  created: number;
  updated: number;
  result?: string;
  model: string;
  provider: string;
  cost: number | null;
  progress?: number;
  error?: string;
  references: { id: string; rev: number }[];
  cancellation?: "not_sent" | "pending" | "confirmed" | "unconfirmed";
  accounting?: "estimated" | "reserved" | "released";
  external?: boolean;
  masks?: number;
  size?: string;
  seconds?: number;
  price?: number | null;
};
type Detail = {
  item: Item;
  sources: (Item & { index: number })[];
  job?: Job;
  attributes: Obj;
};
const labels = () => ({
  image: t("Bild", "Image"),
  video: "Video",
  audio: "Audio",
});
const types: Kind[] = ["image", "video", "audio"];
const icon = { image: FileImage, video: Film, audio: AudioLines };
const active = (job: Job) => ["queued", "running"].includes(job.state);
const cost = (n: number | null) =>
  n == null
    ? t("Preis unbekannt", "Price unknown")
    : n.toLocaleString(region, {
        style: "currency",
        currency: "EUR",
        maximumFractionDigits: 6,
      });
const preview = (o: Pick<Item, "id" | "rev">) =>
  url("files/" + o.id + "/preview?rev=" + o.rev);
const download = (o: Item) => "files/" + o.id + "/download?rev=" + o.rev;
const dimensions = (o: Item, attributes?: Obj) => {
  const info = { ...o.meta.media, ...attributes };
  return [
    info?.width && info?.height && info.width + " × " + info.height,
    info?.seconds && Number(info.seconds).toLocaleString(region, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + " s",
    o.meta.ext?.toUpperCase(),
    size(o.meta.size),
  ]
    .filter(Boolean)
    .join(" · ");
};

function Mask({
  file,
  areas,
  change,
}: {
  file: Item;
  areas: Area[];
  change: (r: Area[]) => void;
}) {
  const start = useRef<{ x: number; y: number; pointer: number } | null>(null);
  const [drag, move] = useState<Area>(),
    [selected, setSelected] = useState(-1),
    [fields, edit] = useState<Area>({ x: 20, y: 20, w: 40, h: 40 });
  function chooseRegion(index: number) {
    setSelected(index);
    const r = areas[index];
    if (r) {
      const percent = (n: number) => Math.round(n * 10000) / 100;
      const x = percent(r.x),
        y = percent(r.y);
      edit({
        x,
        y,
        w: Math.min(100 - x, percent(r.w)),
        h: Math.min(100 - y, percent(r.h)),
      });
    }
  }
  const point = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
    };
  };
  function rect(e: PointerEvent<HTMLDivElement>) {
    const a = start.current,
      b = point(e);
    if (!a || a.pointer !== e.pointerId) return;
    return {
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      w: Math.abs(a.x - b.x),
      h: Math.abs(a.y - b.y),
    };
  }
  function clear() {
    start.current = null;
    move(undefined);
  }
  return (
    <div className="mediaMask stack tight">
      <div className="spread wrap">
        <h3>{t("Bereiche markieren", "Mark regions")}</h3>
        <div className="row">
          <small>{areas.length} / 12</small>
          <Icon
            label={t("Letzte Markierung entfernen", "Undo last region")}
            disabled={!areas.length}
            onClick={() => {
              setSelected(-1);
              change(areas.slice(0, -1));
            }}
          >
            <Undo2 />
          </Icon>
        </div>
      </div>
      <div className="mediaSurface">
        <div
          className="mediaDrawing"
          onPointerDown={(e) => {
            if (areas.length === 12 || !e.isPrimary || e.button !== 0) return;
            if (!e.currentTarget.querySelector("img")?.naturalWidth) return;
            setSelected(-1);
            e.currentTarget.setPointerCapture(e.pointerId);
            start.current = { ...point(e), pointer: e.pointerId };
          }}
          onPointerMove={(e) => {
            if (start.current) move(rect(e));
          }}
          onPointerUp={(e) => {
            const box = rect(e);
            if (box && box.w > 0.002 && box.h > 0.002) change([...areas, box]);
            clear();
          }}
          onPointerCancel={clear}
          onLostPointerCapture={clear}
        >
          <img alt={file.name} src={preview(file)} draggable={false} />
          {[...areas, ...(drag ? [drag] : [])].map((r, i) => (
            <span
              key={i}
              className={selected === i ? "selected" : ""}
              aria-hidden="true"
              style={{
                left: r.x * 100 + "%",
                top: r.y * 100 + "%",
                width: r.w * 100 + "%",
                height: r.h * 100 + "%",
              }}
            >
              {i + 1}
            </span>
          ))}
        </div>
      </div>
      <small>
        {t(
          "Ziehe ein Rechteck über den zu ändernden Bereich. Ohne Markierung kann das ganze Bild verändert werden.",
          "Drag over the area to change. Without a region, the whole image may change.",
        )}
      </small>
      <details>
        <summary>
          {t("Bereich in Prozent eingeben", "Enter a region in percent")}
        </summary>
        {!!areas.length && (
          <div className="row wrap mediaSelectRegion">
            <select
              aria-label={t("Markierung bearbeiten", "Edit region")}
              value={selected}
              onChange={(e) => chooseRegion(Number(e.target.value))}
            >
              <option value={-1}>{t("Neue Markierung", "New region")}</option>
              {areas.map((_, i) => (
                <option key={i} value={i}>
                  {t("Bereich", "Region")} {i + 1}
                </option>
              ))}
            </select>
            {selected >= 0 && (
              <button
                onClick={() => {
                  change(areas.filter((_, i) => i !== selected));
                  setSelected(-1);
                }}
              >
                {t("Bereich löschen", "Remove region")}
              </button>
            )}
          </div>
        )}
        <div className="mediaCoordinates">
          {(["x", "y", "w", "h"] as const).map((field, i) => (
            <Field
              key={field}
              label={
                [
                  t("Links", "Left"),
                  t("Oben", "Top"),
                  t("Breite", "Width"),
                  t("Höhe", "Height"),
                ][i]
              }
            >
              <input
                type="number"
                step={0.01}
                min={i < 2 ? 0 : 0.01}
                max={100}
                value={fields[field]}
                onChange={(e) =>
                  edit({ ...fields, [field]: Number(e.target.value) })
                }
              />
            </Field>
          ))}
        </div>
        <button
          type="button"
          disabled={
            (areas.length >= 12 && selected < 0) ||
            fields.x < 0 ||
            fields.y < 0 ||
            fields.w <= 0 ||
            fields.h <= 0 ||
            fields.w + fields.x > 100 ||
            fields.h + fields.y > 100
          }
          onClick={() => {
            const next = {
              x: fields.x / 100,
              y: fields.y / 100,
              w: fields.w / 100,
              h: fields.h / 100,
            };
            change(
              selected < 0
                ? [...areas, next]
                : areas.map((r, i) => (i === selected ? next : r)),
            );
            setSelected(-1);
          }}
        >
          {selected < 0 ? <Plus /> : <Check />}
          {selected < 0
            ? t("Bereich hinzufügen", "Add region")
            : t("Bereich übernehmen", "Apply region")}
        </button>
      </details>
    </div>
  );
}

function Content({ file }: { file: Item }) {
  if (file.meta.type === "image")
    return <img alt={file.name} src={preview(file)} />;
  if (file.meta.type === "audio")
    return <audio controls preload="metadata" src={preview(file)} />;
  return <video controls playsInline preload="metadata" src={preview(file)} />;
}

function Wipe({ left, right }: { left: Item; right: Item }) {
  const [split, position] = useState(50);
  return (
    <div className="mediaWipe stack tight">
      <div>
        <img src={preview(right)} alt={right.name} />
        <img
          src={preview(left)}
          alt={left.name}
          style={{ clipPath: "inset(0 " + (100 - split) + "% 0 0)" }}
        />
        <i aria-hidden="true" style={{ left: split + "%" }} />
      </div>
      <input
        type="range"
        min="0"
        max="100"
        step="1"
        value={split}
        aria-label={t("Anteil des linken Bilds", "Left image portion")}
        aria-valuetext={split + " % · " + left.name}
        onChange={(e) => position(Number(e.target.value))}
      />
      <small>
        {left.name} · v{left.rev} / {right.name} · v{right.rev}
      </small>
      <small>
        {t(
          "Beide Bilder sind proportional eingepasst. Verschiebe die Trennlinie mit dem Regler.",
          "Both images retain their aspect ratio. Move the divider with the slider.",
        )}
      </small>
    </div>
  );
}

function useMediaDetail(file?: Item) {
  const path = file ? "media/files/" + file.id + "?rev=" + file.rev : "";
  return useQuery<Detail, Error>({
    queryKey: [path || "media/inactive"],
    queryFn: ({ signal }) => call<Detail>(path, "GET", undefined, signal),
    enabled: !!path,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: 15000,
  });
}

function Inspect({
  file: selectedFile,
  pair,
  close,
  variant,
  chat,
}: {
  file: Item;
  pair?: Item;
  close: () => void;
  variant: (item: Item, job?: Job) => void;
  chat: (items: Item[]) => void;
}) {
  const h = useHub(),
    detail = useMediaDetail(selectedFile),
    custom = useMediaDetail(pair),
    file = detail.data?.item || selectedFile,
    data = file.meta.media,
    job = detail.data?.job,
    attributes = detail.data?.attributes,
    sources = detail.data?.sources || [];
  const [full, show] = useState(false),
    [which, choose] = useState(0),
    [wipe, overlay] = useState(false),
    [source, set] = useState(""),
    [error, err] = useState("");
  const before = pair
    ? custom.data?.item
    : sources.find((r) => r.index === which);
  const canDownload =
    !!detail.data &&
    !detail.error &&
    h.can("export") &&
    file.actions?.includes("download");
  const image = file.meta.type === "image";
  const canAttach = (item: Item) =>
    h.can("chat") &&
    item.actions?.includes("use") &&
    (!h.project || h.project.id === item.project);
  const requestedSize = job?.size?.replace("x", " × ");
  const actualSize = attributes?.width ? attributes : data;
  const mismatch =
    job &&
    ((requestedSize &&
      actualSize?.width &&
      requestedSize !== actualSize.width + " × " + actualSize.height) ||
      (job.seconds &&
        data?.seconds &&
        Math.abs(job.seconds - data.seconds) > 0.25));
  useEffect(() => {
    if (!full || !canDownload) return;
    const ctrl = new AbortController();
    let blob = "";
    void call<Blob>(download(file), "GET", undefined, ctrl.signal, true)
      .then((b) => {
        if (!ctrl.signal.aborted) {
          blob = URL.createObjectURL(b);
          set(blob);
        }
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) err(e.message);
      });
    return () => {
      ctrl.abort();
      if (blob) URL.revokeObjectURL(blob);
    };
  }, [full, file.id, file.rev, canDownload]);
  const failed = detail.error || custom.error;
  if (failed || !detail.data || (pair && !custom.data)) {
    return (
      <Modal
        title={t("Medienvorschau", "Media preview")}
        close={close}
        size="wide"
      >
        {failed ? <Issue error={failed} /> : <Busy />}
      </Modal>
    );
  }
  return (
    <Modal title={file.name} close={close} size="wide">
      <div className="stack mediaInspection">
        {!full && before && image && (
          <div className="row wrap">
            <button aria-pressed={!wipe} onClick={() => overlay(false)}>
              {t("Nebeneinander", "Side by side")}
            </button>
            <button aria-pressed={wipe} onClick={() => overlay(true)}>
              {t("Überblenden", "Split view")}
            </button>
          </div>
        )}
        {!full &&
          !pair &&
          sources.length > 0 &&
          (sources.length > 1 || sources[0].index !== 0) && (
            <select
              aria-label={t("Vergleichsvorlage", "Comparison reference")}
              value={which}
              onChange={(e) => choose(Number(e.target.value))}
            >
              {!before && (
                <option disabled value={which}>
                  {t("Vorlage wählen", "Choose reference")}
                </option>
              )}
              {sources.map((r) => (
                <option value={r.index} key={r.id}>
                  {r.index + 1}. {r.name} · v{r.rev}
                </option>
              ))}
            </select>
          )}
        {!full && !pair && job && data?.edited && !before && (
          <small>
            {t(
              "Diese Vorlage ist nicht mehr verfügbar.",
              "This reference is no longer available.",
            )}
          </small>
        )}
        {full && canDownload ? (
          <div className="mediaFull">
            {error ? (
              <Issue error={error} />
            ) : source ? (
              <img alt={file.name} src={source} />
            ) : (
              <Busy />
            )}
          </div>
        ) : before && image && wipe ? (
          <Wipe left={before} right={file} />
        ) : (
          <div className={"mediaCompare " + (before ? "two" : "")}>
            {before && (
              <figure>
                <Content file={before} />
                <figcaption>
                  {pair ? t("Bild A", "Image A") : t("Vorher", "Before")} ·{" "}
                  {before.name} · v{before.rev}
                </figcaption>
              </figure>
            )}
            <figure>
              <Content file={file} />
              {before && (
                <figcaption>
                  {pair ? t("Bild B", "Image B") : t("Nachher", "After")} ·{" "}
                  {file.name} · v{file.rev}
                </figcaption>
              )}
            </figure>
          </div>
        )}
        <div className="stack tight">
          <strong>
            {dimensions(file, attributes)} · v{file.rev}
          </strong>
          <small>
            {date(file.created, h.user.prefs.zone)} ·{" "}
            {data
              ? [data.provider, data.model].join(" · ")
              : file.meta.origin === "upload"
                ? t("Hochgeladen", "Uploaded")
                : t("Bibliothek", "Library")}
            {file.local ? " · " + t("Nur lokal", "Local only") : ""}
          </small>
          {job && (
            <small>
              {t("Auftrag", "Job")} ·{" "}
              {job.external === true
                ? t("Extern", "External")
                : job.external === false
                  ? t("Lokal", "Local")
                  : null}{" "}
              {job.masks
                ? " · " +
                  job.masks +
                  " " +
                  (job.masks === 1
                    ? t("Markierung", "region")
                    : t("Markierungen", "regions"))
                : ""}{" "}
              · {t("Geschätzt", "Estimate")} {cost(job.cost)}
            </small>
          )}
          {!!mismatch && (
            <small className="mediaMismatch">
              {t(
                "Ergebnis weicht vom Auftrag ab. Angefordert waren",
                "Result differs from the requested settings of",
              )}{" "}
              {[requestedSize, job?.seconds && job.seconds + " s"]
                .filter(Boolean)
                .join(" · ")}
              .
            </small>
          )}
          <small>
            {t("Nutzungsrechte", "Usage rights")} ·{" "}
            {data?.license
              ? data.license +
                t(
                  " · Ungeprüfte Anbieterangabe",
                  " · Unverified provider statement",
                )
              : t(
                  "Keine Angaben. Vor Veröffentlichung prüfen.",
                  "Not provided. Check before publishing.",
                )}
          </small>
        </div>
        <div className="row wrap">
          {!image && (
            <button
              onClick={() => {
                close();
                h.show({ id: file.id, rev: file.rev, name: file.name });
              }}
            >
              <ScanText />
              {t("Zeitleiste öffnen", "Open timeline")}
            </button>
          )}
          {canDownload && image && (
            <button
              onClick={() => {
                show(!full);
                set("");
                err("");
              }}
            >
              <Maximize2 />
              {full
                ? t("Einpassen", "Fit")
                : t("Originalgröße", "Original size")}
            </button>
          )}
          {canDownload && (
            <Action onRun={() => save(download(file), file.name)}>
              <Download />
              {t("Herunterladen", "Download")}
            </Action>
          )}
          {image && file.actions?.includes("edit") && h.can("knowledge") && (
            <Action
              onRun={async () => {
                const r = await post("files/" + file.id + "/ocr", {
                  rev: file.rev,
                });
                close();
                h.open("extraction", { text: r.text, title: "OCR" });
              }}
            >
              <ScanText />
              {t("Text erkennen", "Recognize text")}
            </Action>
          )}
          {image &&
            file.actions?.includes("use") &&
            h.catalog.services.image &&
            h.can("upload") && (
              <button onClick={() => variant(file, job)}>
                <Images />
                {t("Variante erstellen", "Create variant")}
              </button>
            )}
          {before && image && canAttach(file) && canAttach(before) && (
            <button onClick={() => chat([before, file])}>
              <Microscope />
              {t("Im Chat vergleichen", "Compare in chat")}
            </button>
          )}
          {canAttach(file) && (
            <button className="primary" onClick={() => chat([file])}>
              <Paperclip />
              {t("Im Chat weiterverwenden", "Use in chat")}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}

function Activity({
  jobs,
  open,
  stop,
  now,
}: {
  jobs: Job[];
  open: (job: Job) => void;
  stop: (job: Job) => Promise<void>;
  now: number;
}) {
  const [more, expand] = useState(false);
  if (!jobs.length) return null;
  const visible = more
    ? jobs
    : jobs.slice(0, Math.max(3, jobs.filter(active).length));
  return (
    <section className="stack tight mediaActivity">
      <div className="spread">
        <h3>{t("Aufträge", "Jobs")}</h3>
        {jobs.length > 3 && (
          <button className="link" onClick={() => expand(!more)}>
            {more ? t("Weniger", "Less") : t("Alle anzeigen", "Show all")}
          </button>
        )}
      </div>
      <div className="dataList">
        {visible.map((job) => {
          const I = icon[job.kind];
          const elapsed = Math.max(
            0,
            ((active(job) ? now : job.updated) - job.created) / 1000,
          );
          return (
            <div className="entry" key={job.id}>
              <I />
              <div className="entryName">
                <strong>
                  {job.model} ·{" "}
                  {job.state === "queued"
                    ? t("In Warteschlange", "Queued")
                    : readableState(job.state)}
                  {active(job) && job.progress != null
                    ? " · " + job.progress + " %"
                    : ""}
                </strong>
                {active(job) && job.progress != null && (
                  <progress
                    value={job.progress}
                    max={100}
                    aria-label={
                      t("Fortschritt", "Progress") + " · " + job.model
                    }
                  />
                )}
                <small>
                  {date(job.created)} · {elapsed.toLocaleString(region, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s ·{" "}
                  {job.accounting === "released"
                    ? t("Reservierung freigegeben", "Reservation released")
                    : (job.cost == null
                        ? ""
                        : job.accounting === "reserved"
                          ? t("Reserviert ", "Reserved ")
                          : t("Geschätzt ", "Estimate ")) + cost(job.cost)}
                </small>
                {job.error && (
                  <small className="danger">
                    {displayError(job.error, t("de", "en"))}
                  </small>
                )}
                {job.cancellation && (
                  <small role="status">
                    {
                      {
                        not_sent: t(
                          "Vor dem Versand gestoppt.",
                          "Stopped before dispatch.",
                        ),
                        pending: t(
                          "Stopp beim Dienst wird geprüft …",
                          "Checking cancellation with the provider…",
                        ),
                        confirmed: t(
                          "Dienst hat den Abbruch bestätigt.",
                          "Provider confirmed cancellation.",
                        ),
                        unconfirmed: t(
                          "Nur lokal gestoppt. Der Dienst kann weiterrechnen.",
                          "Stopped locally. The provider may continue processing.",
                        ),
                      }[job.cancellation]
                    }
                  </small>
                )}
                {job.state === "done" && !job.result && (
                  <small>
                    {t(
                      "Ergebnis nicht mehr verfügbar.",
                      "Output no longer available.",
                    )}
                  </small>
                )}
                {job.accounting !== "released" &&
                  ["interrupted", "stopped", "failed"].includes(job.state) && (
                    <small>
                      {t(
                        "Die Schätzung zählt weiterhin zum Kontingent. Abrechnung prüfen.",
                        "The estimate still counts against your quota. Check the provider's charges.",
                      )}
                    </small>
                  )}
              </div>
              {active(job) && (
                <Action onRun={() => stop(job)}>
                  <Square />
                  {t("Abbrechen", "Cancel")}
                </Action>
              )}
              {job.result && (
                <button onClick={() => open(job)}>{t("Öffnen", "Open")}</button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export default function Media() {
  const h = useHub(),
    services = h.catalog.services;
  const [kind, pick] = useState<Kind>(
    types.find((k) => !!services[k]) || "image",
  );
  const [prompt, describe] = useState(""),
    [format, chooseFormat] = useState("png"),
    [imageSize, chooseSize] = useState("1024x1024");
  const [videoSize, resize] = useState("1280x720"),
    [videoSeconds, length] = useState(4),
    [audioSeconds, duration] = useState(8);
  const [refs, select] = useState<Item[]>([]),
    [areas, mark] = useState<Area[]>([]),
    [local, restrict] = useState(false);
  const [filter, search] = useState(""),
    [type, view] = useState(""),
    [origin, filterOrigin] = useState(""),
    [offset, page] = useState(0);
  const [focused, inspect] = useState<Item>(),
    [pair, compare] = useState<Item>(),
    [approval, review] = useState<{ body: Obj; plan: Obj; snapshot: string }>();
  const [error, err] = useState(""),
    [now, tick] = useState(Date.now),
    [uploading, busy] = useState(false);
  const input = useRef<HTMLInputElement>(null),
    studio = useRef<HTMLDivElement>(null),
    pending = useRef(false);
  const limit = 60,
    query = useDeferredValue(filter);
  const gallery = useData<List>(
      "media/gallery?limit=" +
        limit +
        "&offset=" +
        offset +
        "&kind=" +
        type +
        "&source=" +
        origin +
        "&q=" +
        encodeURIComponent(query),
    ),
    history = useData<Job[]>("media/jobs");
  const items = gallery.data?.items || [],
    jobs = history.data || [],
    running = jobs.some((job) => active(job) || job.cancellation === "pending");
  const finished = jobs
    .filter((j) => j.result)
    .map((j) => j.result)
    .join("/");
  const service = services[kind],
    bound = h.local || local || refs.some((x) => x.local),
    blocked = bound && service?.external;
  const price = service?.unitPrice;
  const seconds = kind === "audio" ? audioSeconds : videoSeconds;
  const quote = price != null ? price * (kind === "image" ? 1 : seconds) : null;
  const editable = (o: Item) =>
    o.meta.type === "image" &&
    o.actions?.includes("use") &&
    (o.project || undefined) === h.project?.id;
  const max = kind === "image" ? 4 : kind === "video" ? 1 : 0;
  const vision = h.catalog.models.find(
    (m) => m.id === h.model && acceptsImages(m),
  );
  const ready = h.can("media") && h.can("upload") && !h.temp;
  const snapshot = JSON.stringify([
    h.user.id,
    h.project?.id,
    h.project?.rev,
    h.temp,
    h.local,
    local,
    ready,
    kind,
    prompt,
    format,
    imageSize,
    videoSize,
    seconds,
    refs.map((x) => [x.id, x.rev]),
    areas,
    service?.connection,
    service?.rev,
    service?.model,
    service?.unitPrice,
  ]);
  const draft = useRef(snapshot);
  draft.current = snapshot;
  useEffect(() => {
    review((current) => (current?.snapshot === snapshot ? current : undefined));
  }, [snapshot]);
  const scope = JSON.stringify([h.user.id, h.project?.id, h.local, h.temp]);
  const previousScope = useRef(scope);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      tick(Date.now());
      void history.refetch();
    }, 1250);
    return () => clearInterval(timer);
  }, [running, history.refetch]);
  useEffect(() => {
    if (finished) void invalidate("media/gallery", "items");
  }, [finished]);
  useEffect(() => {
    if (previousScope.current === scope) return;
    previousScope.current = scope;
    mark([]);
    select([]);
    inspect(undefined);
    compare(undefined);
    describe("");
    review(undefined);
  }, [scope]);
  function closeInspector() {
    inspect(undefined);
    compare(undefined);
  }
  function choose(k: Kind) {
    if (kind === k) return;
    pick(k);
    err("");
    mark([]);
    select([]);
  }
  function reference(o: Item) {
    const found = refs.some((r) => r.id === o.id);
    if (refs[0]?.id === o.id) mark([]);
    select(found ? refs.filter((r) => r.id !== o.id) : [...refs, o]);
  }
  async function upload(f: File) {
    if (!ready || uploading) return;
    busy(true);
    err("");
    try {
      const form = new FormData();
      form.append("file", f);
      form.append("local", String(h.local || local));
      if (h.project) form.append("project", h.project.id);
      const item = await post<Item>("files", form);
      await invalidate("media/gallery", "items");
      if (
        draft.current === snapshot &&
        service &&
        editable(item) &&
        refs.length < max
      )
        reference(item);
      good(
        t("Datei in der Galerie gespeichert.", "File saved in the gallery."),
      );
    } finally {
      busy(false);
    }
  }
  async function plan() {
    err("");
    const body = {
      request: id(),
      kind,
      prompt: prompt.trim(),
      local: h.local || local,
      project: h.project?.id,
      references: refs.map(({ id, rev }) => ({ id, rev })),
      masks: areas,
      size:
        kind === "image" ? imageSize : kind === "video" ? videoSize : undefined,
      format: kind === "image" ? format : undefined,
      seconds: kind === "image" ? undefined : seconds,
    };
    try {
      const plan = await post("media/plan", body);
      if (snapshot !== draft.current) {
        err(
          t(
            "Auswahl geändert. Auftrag nochmals prüfen.",
            "Selection changed. Review the job again.",
          ),
        );
        return;
      }
      review({ body, plan, snapshot });
    } catch (e) {
      err((e as Error).message);
    }
  }
  async function submit() {
    if (
      !approval ||
      pending.current ||
      approval.snapshot !== draft.current ||
      !ready ||
      blocked
    )
      return;
    pending.current = true;
    try {
      await post("media/jobs", {
        ...approval.body,
        approval: approval.plan.approval,
      });
      review(undefined);
      err("");
      tick(Date.now());
      await invalidate("media/jobs");
    } catch (e) {
      await invalidate("media/jobs");
      throw e;
    } finally {
      pending.current = false;
    }
  }
  function chat(files: Item[]) {
    closeInspector();
    for (const file of files)
      h.attach({
        id: file.id,
        rev: file.rev,
        name: file.name,
        ext: file.meta.ext,
      });
    if (files.every((f) => f.meta.type === "image")) {
      good(
        vision
          ? t(
              "Bilder angehängt. Stelle deine Frage im Chat.",
              "Images attached. Ask your question in chat.",
            )
          : t(
              "Für Bildinhalte ein Modell mit bestätigter Bildeingabe auswählen.",
              "Choose a model with confirmed image input to inspect the images.",
            ),
      );
    }
  }
  function variant(file: Item, job?: Job) {
    if (!editable(file)) {
      fail(
        Error(
          t(
            "Öffne zuerst den zugehörigen Projektbereich.",
            "Open the matching project first.",
          ),
        ),
      );
      return;
    }
    pick("image");
    if (["png", "jpeg", "webp"].includes(file.meta.ext))
      chooseFormat(file.meta.ext);
    if (file.meta.ext === "jpg") chooseFormat("jpeg");
    if (
      job?.size &&
      ["512x512", "1024x1024", "1024x1536", "1536x1024"].includes(job.size)
    )
      chooseSize(job.size);
    select([file]);
    mark([]);
    closeInspector();
    err("");
    if (!prompt.trim() || kind !== "image")
      describe(
        t(
          "Erstelle eine Variante mit ähnlicher Bildkomposition.",
          "Create a variant with a similar composition.",
        ),
      );
    studio.current?.scrollIntoView({ block: "start" });
  }
  const compareButton = refs.length === 2 && (
    <button
      className="quiet"
      onClick={() => {
        compare(refs[0]);
        inspect(refs[1]);
      }}
    >
      <Images />
      {t("Bilder nebeneinander", "Compare side by side")}
    </button>
  );
  const titles = labels();
  return (
    <div className="mediaPage stack wide">
      <div ref={studio} className="stack">
        <div className="spread wrap">
          <h2>{t("Medien erstellen", "Create media")}</h2>
          <div
            className="mediaTypes row wrap"
            role="group"
            aria-label={t("Medientyp", "Media type")}
          >
            {types.map((k) => {
              const I = icon[k];
              return (
                <button
                  key={k}
                  aria-pressed={kind === k}
                  className="quiet"
                  onClick={() => choose(k)}
                >
                  <I />
                  {titles[k]}
                </button>
              );
            })}
          </div>
        </div>
        {!ready ? (
          <p className="callout">
            {h.temp
              ? t(
                  "Temporärer Chat aktiv. Wechsle vor dem dauerhaften Speichern in einen normalen Chat.",
                  "Switch to a regular chat before creating persistent media.",
                )
              : t(
                  "Zum Speichern benötigst du das Upload-Recht.",
                  "Saving files requires upload permission.",
                )}
          </p>
        ) : !service ? (
          <p className="callout">
            {t(
              "Für diesen Medientyp ist kein Dienst verfügbar. In Verwaltung → Dienste einrichten.",
              "No provider available for this media type. Configure one in Administration → Services.",
            )}
          </p>
        ) : (
          <div className={"mediaStudio " + (refs.length ? "hasRef" : "")}>
            <div className="stack">
              <Field
                label={
                  kind === "image"
                    ? t("Bildbeschreibung", "Image prompt")
                    : kind === "video"
                      ? t("Videobeschreibung", "Video prompt")
                      : t("Audiobeschreibung", "Audio prompt")
                }
                hint={
                  service.model +
                  " · " +
                  service.provider +
                  " · " +
                  (service.external
                    ? t("Extern", "External")
                    : t("Lokal", "Local"))
                }
              >
                <textarea
                  maxLength={3000}
                  rows={4}
                  value={prompt}
                  onChange={(e) => describe(e.target.value)}
                  placeholder={
                    kind === "image"
                      ? t(
                          "Motiv, Licht oder gewünschte Änderung …",
                          "Subject, lighting or desired change…",
                        )
                      : kind === "video"
                        ? t(
                            "Szene, Bewegung und Kameraführung …",
                            "Scene, motion and camera…",
                          )
                        : t(
                            "Geräusch, Umgebung und Verlauf …",
                            "Sound, environment and development…",
                          )
                  }
                />
              </Field>
              {kind === "image" ? (
                <div className="cols">
                  <Field label={t("Seitenverhältnis", "Aspect ratio")}>
                    <select
                      value={imageSize}
                      onChange={(e) => chooseSize(e.target.value)}
                    >
                      <option value="1024x1024">1:1 · 1024 × 1024</option>
                      <option value="1536x1024">3:2 · 1536 × 1024</option>
                      <option value="1024x1536">2:3 · 1024 × 1536</option>
                      <option value="512x512">1:1 · 512 × 512</option>
                    </select>
                  </Field>
                  <Field label={t("Ausgabeformat", "Output format")}>
                    <select
                      value={format}
                      onChange={(e) => chooseFormat(e.target.value)}
                    >
                      <option value="png">PNG</option>
                      <option value="jpeg">JPEG</option>
                      <option value="webp">WebP</option>
                      <option value="legacy">
                        {t(
                          "PNG · klassisch (b64_json)",
                          "PNG · legacy (b64_json)",
                        )}
                      </option>
                    </select>
                  </Field>
                </div>
              ) : kind === "video" ? (
                <div className="cols">
                  <Field label={t("Seitenverhältnis", "Aspect ratio")}>
                    <select
                      value={videoSize}
                      onChange={(e) => resize(e.target.value)}
                    >
                      <option value="1280x720">16:9 · 1280 × 720</option>
                      <option value="720x1280">9:16 · 720 × 1280</option>
                    </select>
                  </Field>
                  <Field label={t("Dauer", "Duration")}>
                    <select
                      value={videoSeconds}
                      onChange={(e) => length(Number(e.target.value))}
                    >
                      {[4, 8, 12].map((i) => (
                        <option key={i} value={i}>
                          {i} s
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
              ) : (
                <Field
                  label={
                    t("Dauer", "Duration") + " · " + audioSeconds + " s · WAV"
                  }
                >
                  <input
                    type="range"
                    min={1}
                    max={30}
                    value={audioSeconds}
                    onChange={(e) => duration(Number(e.target.value))}
                  />
                </Field>
              )}
              {kind !== "audio" && (
                <div className="stack tight">
                  <div className="row wrap">
                    <button
                      type="button"
                      disabled={uploading || refs.length >= max}
                      onClick={() => input.current?.click()}
                    >
                      <Upload />
                      {t("Referenz hochladen", "Upload reference")}
                    </button>
                    <small>
                      {t(
                        "Oder unten aus der Galerie wählen.",
                        "Or choose one from the gallery below.",
                      )}
                    </small>
                  </div>
                  {refs.map((o, i) => (
                    <div className="row mediaRef" key={o.id}>
                      <img alt="" src={preview(o)} />
                      <span className="grow ellipsis">
                        {i + 1}. {o.name} · v{o.rev}
                      </span>
                      {i > 0 && (
                        <Icon
                          label={
                            t(
                              "Als Hauptbild verwenden",
                              "Use as primary image",
                            ) +
                            " · " +
                            o.name
                          }
                          disabled={!!areas.length}
                          onClick={() =>
                            select([o, ...refs.filter((r) => r.id !== o.id)])
                          }
                        >
                          <ArrowUp />
                        </Icon>
                      )}
                      <Icon
                        label={t("Entfernen", "Remove") + " " + o.name}
                        onClick={() => reference(o)}
                      >
                        <X />
                      </Icon>
                    </div>
                  ))}
                  {areas.length > 0 && refs.length > 1 && (
                    <small>
                      {t(
                        "Entferne vor dem Wechsel des Hauptbilds dessen Markierungen.",
                        "Clear regions before changing the primary image.",
                      )}
                    </small>
                  )}
                  {compareButton}
                  {refs.length > 0 && h.can("chat") && (
                    <button className="quiet" onClick={() => chat(refs)}>
                      <Microscope />
                      {refs.length > 1
                        ? t("Im Chat vergleichen", "Compare in chat")
                        : t("Im Chat beschreiben", "Describe in chat")}
                    </button>
                  )}
                </div>
              )}
              <CheckBox
                label={t("Nur lokale Verarbeitung", "Local processing only")}
                value={bound}
                disabled={h.local || refs.some((o) => o.local)}
                onChange={restrict}
              />
              {blocked && (
                <Issue
                  error={t(
                    "Lokale Inhalte dürfen diesen externen Dienst nicht verwenden.",
                    "Local content cannot be sent to this external service.",
                  )}
                />
              )}
              {error && <Issue error={error} />}
              <div className="spread wrap">
                <small>
                  {quote == null ? "" : t("Geschätzt ", "Estimate ")}
                  {cost(quote)}
                </small>
                <Action
                  disabled={!prompt.trim() || blocked || uploading}
                  className="primary"
                  onRun={plan}
                >
                  {t("Auftrag prüfen", "Review job")}
                </Action>
              </div>
            </div>
            {refs.length > 0 &&
              (kind === "image" ? (
                <Mask
                  key={refs[0].id + refs[0].rev}
                  file={refs[0]}
                  areas={areas}
                  change={mark}
                />
              ) : (
                <div className="mediaSurface">
                  <img src={preview(refs[0])} alt={refs[0].name} />
                </div>
              ))}
          </div>
        )}
      </div>
      {history.error ? (
        <Issue error={history.error} retry={history.refetch} />
      ) : (
        <Activity
          jobs={jobs}
          now={now}
          open={(job) =>
            run(async () => inspect(await call<Item>("items/" + job.result)))
          }
          stop={async (job) => {
            await post("media/jobs/" + job.id + "/stop");
            await invalidate("media/jobs");
          }}
        />
      )}
      <section className="stack">
        <div className="spread wrap">
          <h2>{t("Galerie", "Gallery")}</h2>
          <div className="row wrap">
            <Find
              value={filter}
              onChange={(s) => {
                search(s.slice(0, 180));
                page(0);
              }}
              placeholder={t("Galerie durchsuchen", "Search gallery")}
            />
            <select
              className="mediaFilter"
              aria-label={t("Herkunft filtern", "Filter origin")}
              value={origin}
              onChange={(e) => {
                filterOrigin(e.target.value);
                page(0);
              }}
            >
              <option value="">{t("Alle Quellen", "All sources")}</option>
              <option value="upload">{t("Hochgeladen", "Uploaded")}</option>
              <option value="generated">{t("Generiert", "Generated")}</option>
              <option value="edited">
                {t("Mit Vorlage", "With reference")}
              </option>
            </select>
            <select
              className="mediaFilter"
              aria-label={t("Galerie filtern", "Filter gallery")}
              value={type}
              onChange={(e) => {
                view(e.target.value);
                page(0);
              }}
            >
              <option value="">{t("Alle", "All")}</option>
              {types.map((k) => (
                <option value={k} key={k}>
                  {titles[k]}
                </option>
              ))}
            </select>
            <Icon
              label={t("Galerie aktualisieren", "Refresh gallery")}
              onClick={() => {
                void gallery.refetch();
                void history.refetch();
              }}
            >
              <RefreshCw />
            </Icon>
            {ready && (
              <Icon
                label={t("Bild hochladen", "Upload image")}
                disabled={uploading}
                onClick={() => input.current?.click()}
              >
                <Upload />
              </Icon>
            )}
          </div>
        </div>
        <input
          type="file"
          hidden
          accept="image/png,image/jpeg,image/webp"
          ref={input}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) run(() => upload(f));
          }}
        />
        {(!ready || !service) && h.can("chat") && refs.length > 0 && (
          <div className="row wrap">
            {refs.map((o) => (
              <button key={o.id} onClick={() => reference(o)}>
                {o.name}
                <X />
              </button>
            ))}
            {compareButton}
            <button onClick={() => chat(refs)}>
              <Microscope />
              {refs.length > 1
                ? t("Im Chat vergleichen", "Compare in chat")
                : t("Im Chat beschreiben", "Describe in chat")}
            </button>
          </div>
        )}
        {gallery.error ? (
          <Issue error={gallery.error} retry={gallery.refetch} />
        ) : !gallery.data ? (
          <Busy />
        ) : !items.length ? (
          <Empty
            icon={Images}
            title={t("Keine passenden Medien", "No matching media")}
          >
            <p>
              {t(
                "Bilder, Videos und Audiodateien aus deiner Bibliothek erscheinen hier.",
                "Images, videos and audio from your library appear here.",
              )}
            </p>
          </Empty>
        ) : (
          <div className="mediaGallery">
            {items.map((o) => {
              const I = icon[o.meta.type as Kind],
                checked = refs.some((x) => x.id === o.id);
              return (
                <article key={o.id}>
                  <button className="mediaThumb" onClick={() => inspect(o)}>
                    {o.meta.type === "image" ? (
                      <img src={preview(o)} alt="" loading="lazy" />
                    ) : (
                      <I />
                    )}
                    <span className="ellipsis">{o.name}</span>
                  </button>
                  {o.meta.media?.generated && (
                    <small className="mediaOrigin">
                      {o.meta.media.edited
                        ? t("Mit Vorlage", "With reference")
                        : t("Generiert", "Generated")}{" "}
                      · {o.meta.media.model}
                    </small>
                  )}
                  <div className="spread">
                    <small>
                      {dimensions(o)} · v{o.rev}
                    </small>
                    {((ready && service) ||
                      (h.can("chat") && kind === "image")) &&
                      max > 0 &&
                      editable(o) && (
                        <Icon
                          label={
                            (checked
                              ? t("Referenz entfernen", "Remove reference")
                              : t(
                                  "Als Referenz verwenden",
                                  "Use as reference",
                                )) +
                            " · " +
                            o.name
                          }
                          disabled={!checked && refs.length >= max}
                          aria-pressed={checked}
                          className={checked ? "active" : ""}
                          onClick={() => reference(o)}
                        >
                          {checked ? <Check /> : <Plus />}
                        </Icon>
                      )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
        {gallery.data && (offset > 0 || gallery.data.count > items.length) && (
          <div className="spread">
            <button disabled={!offset} onClick={() => page(offset - limit)}>
              {t("Zurück", "Back")}
            </button>
            <small>
              {offset + 1}–{offset + items.length} / {gallery.data.count}
            </small>
            <button
              disabled={offset + items.length >= gallery.data.count}
              onClick={() => page(offset + limit)}
            >
              {t("Weiter", "Next")}
            </button>
          </div>
        )}
      </section>
      {focused && (
        <Inspect
          key={focused.id + focused.rev}
          file={focused}
          pair={pair}
          close={closeInspector}
          variant={variant}
          chat={chat}
        />
      )}
      {approval && approval.snapshot === snapshot && (
        <Modal
          title={t("Medienauftrag prüfen", "Review media job")}
          close={() => {
            if (!pending.current) review(undefined);
          }}
        >
          <div className="stack mediaApproval">
            <div className="stack tight">
              <strong>
                {approval.plan.model} · {approval.plan.provider}
              </strong>
              <small>
                {approval.plan.external
                  ? t("Extern", "External")
                  : t("Lokal", "Local")}{" "}
                · {approval.plan.target}
              </small>
              <small>
                {approval.plan.project ||
                  t("Privater Bereich", "Private workspace")}{" "}
                ·{" "}
                {[
                  approval.plan.size,
                  approval.plan.format,
                  approval.plan.seconds && approval.plan.seconds + " s",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
            </div>
            <p>{approval.body.prompt}</p>
            {approval.plan.references.map((o: Obj) => (
              <p key={o.id}>
                {o.name} · v{o.rev} · {size(o.size)}
              </p>
            ))}
            {!!approval.plan.masks && approval.plan.references[0] && (
              <>
                <small>
                  {t(
                    "Markierungen im ersten Bild",
                    "Regions on the first image",
                  )}{" "}
                  · {approval.plan.masks}
                </small>
                <div className="mediaSurface">
                  <div className="mediaDrawing">
                    <img
                      src={preview(approval.plan.references[0])}
                      alt={approval.plan.references[0].name}
                    />
                    {approval.body.masks.map((r: Area, i: number) => (
                      <span
                        key={i}
                        style={{
                          left: r.x * 100 + "%",
                          top: r.y * 100 + "%",
                          width: r.w * 100 + "%",
                          height: r.h * 100 + "%",
                        }}
                      >
                        {i + 1}
                      </span>
                    ))}
                  </div>
                </div>
              </>
            )}
            {approval.plan.external && (
              <p>
                {t(
                  "Beschreibung und ausgewählte Bilddaten gehen an den externen Dienst. Seine Speicher- und Abrechnungsregeln gelten.",
                  "The external provider receives your prompt and selected images. Its retention and billing terms apply.",
                )}
              </p>
            )}
            <strong>
              {approval.plan.cost == null
                ? ""
                : t("Kostenschätzung", "Estimated cost") + " · "}
              {cost(approval.plan.cost)}
            </strong>
            <small>
              {approval.plan.kind === "image"
                ? t("1 Bild", "1 image")
                : approval.plan.seconds + " s"}
              {approval.plan.price != null && " × " + cost(approval.plan.price)}
              {approval.plan.price == null &&
                t(
                  " · Keine verlässliche Kostenschätzung verfügbar.",
                  " · A cost estimate is unavailable.",
                )}
            </small>
            {approval.plan.warnings.map((w: Obj, i: number) => (
              <small key={i}>
                {t("Kontingentwarnung", "Quota warning")} · {w.limit} · {w.key}{" "}
                · {date(w.until)}
              </small>
            ))}
            <small>
              {t(
                "Die Ausgabe wird als neue Datei gespeichert. Ein Abbruch kann bereits angefallene Kosten nicht rückgängig machen.",
                "Output is saved as a new file. Cancellation may still incur charges.",
              )}
            </small>
            <div className="row wrap end">
              <button
                onClick={() => {
                  if (!pending.current) review(undefined);
                }}
              >
                {t("Zurück", "Back")}
              </button>
              <Action className="primary" onRun={submit}>
                {t(
                  titles[kind] + " erzeugen",
                  "Generate " + titles[kind].toLowerCase(),
                )}
              </Action>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
