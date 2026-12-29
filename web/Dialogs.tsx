import { useEffect, useRef, useState, lazy, Suspense } from "react";
import {
  Star,
  Check,
  Lock,
  Cloud,
  Shield,
  Plus,
  FileText,
  Search,
  Upload,
  Camera,
  Monitor,
  ClipboardPaste,
  Library,
  BookOpen,
  Wrench,
  ImagePlus,
  FilePlus2,
  ArrowRight,
  UserRound,
  Users,
  Trash2,
  RefreshCw,
  Download,
  PanelRightOpen,
  Bot,
  Paperclip,
  Share2,
  Globe,
  Eye,
  Copy,
  ArrowUpRight,
  ArrowDown,
  Clock,
  History,
} from "lucide-react";
import {
  type Obj,
  type List,
  type Item,
  type Msg,
  type Model,
  type Ref,
  call,
  t,
  region,
  date,
  run,
  good,
  fail,
  save,
  saveText,
  useData,
  invalidate,
  post,
  patch,
  del,
  put,
} from "./api";
import { useHub, lineage } from "./state";
import { ShortcutList } from "./WorkspaceAccess";
import { ShareVisibility, useRecipients, useShareReview } from "./ShareReview";
import OfficeStatus from "./OfficeStatus";
import {
  Modal,
  Issue,
  Busy,
  Field,
  CheckBox,
  Find,
  Icon,
  Action,
  Drop,
  Tabs,
  Empty,
  KindIcon,
} from "./ui";
import { FilePicker, Resources } from "./Pages";
import { Multi, JsonField } from "./Connections";
import { ParameterValues, useParameterPreview } from "./ProviderControls";
import { modelBlock, modelStatus } from "./modelReadiness";
import Links from "./Links";
import { HelperDialog } from "./Helper";
import { MemoryModal, TaskModal } from "./Personal";
import { MemoryReason } from "./MemoryPreview";
import { ResearchDialog, SourcesDialog } from "./Research";
import { Rich, copy } from "./Answer";
const Analysis = lazy(() => import("./Analysis"));
const SearchDialog = lazy(() => import("./WorkspaceSearch"));

function ModelDialog() {
  const h = useHub(),
    [q, set] = useState(""),
    [compare, toggle] = useState(h.models.length > 1),
    [ids, pick] = useState(h.models);
  const favorites: string[] = h.user.prefs.favorites || [],
    recent: string[] = h.user.prefs.recent || [];
  const models = h.catalog.models.filter((x) =>
    [x.name, x.exact, x.provider, x.description, ...x.tags]
      .join(" ")
      .toLowerCase()
      .includes(q.toLowerCase()),
  );
  const score = (m: Model) =>
    Number(favorites.includes(m.id)) * 20 +
    (recent.includes(m.id) ? 10 - recent.indexOf(m.id) : 0);
  function choose(chosen: string[]) {
    h.choose(chosen);
    h.close();
    run(async () => {
      await patch("profile", {
        recent: Array.from(new Set([...chosen, ...recent])).slice(0, 8),
      });
      await invalidate("boot");
    });
  }
  return (
    <Modal
      title={t("Modell wählen", "Select model")}
      close={h.close}
      size="medium"
    >
      <div className="stack">
        <Find
          value={q}
          onChange={set}
          autoFocus
          placeholder={t(
            "Name, Modell-ID oder Anbieter",
            "Name, model ID or provider",
          )}
        />
        <CheckBox
          label={t(
            "Zwei bis vier Modelle vergleichen",
            "Compare two to four models",
          )}
          value={compare}
          onChange={(v) => {
            toggle(v);
            pick(v ? h.models : []);
          }}
        />
        <div className="choiceList">
          {models.length ? (
            models
              .sort((a, b) => score(b) - score(a))
              .map((m) => {
                const selected = ids.includes(m.id),
                  blocked = modelBlock(m, h.local),
                  status = modelStatus(m, h.local),
                  input = m.effectiveLimits?.input || m.input;
                return (
                  <div
                    key={m.id}
                    className={"entry " + (selected ? "selected" : "")}
                  >
                    <button
                      className="grow"
                      disabled={
                        (!!blocked && !(compare && selected)) ||
                        (compare && !selected && ids.length >= 4)
                      }
                      onClick={() => {
                        if (!compare) choose([m.id]);
                        else
                          pick(
                            selected
                              ? ids.filter((x) => x !== m.id)
                              : ids.concat(m.id),
                          );
                      }}
                    >
                      {m.external ? <Cloud /> : <Lock />}
                      <div className="entryName">
                        <strong>{m.name}</strong>
                        <small>
                          {m.provider} ·{" "}
                          {m.external
                            ? t("Extern", "External")
                            : t("Lokal", "Local")}{" "}
                          ·{" "}
                          {(
                            input ||
                            m.effectiveLimits?.context ||
                            m.context
                          ).toLocaleString(region)}{" "}
                          {input
                            ? t("Eingabe", "input")
                            : t("Kontext", "context")}{" "}
                          ·{" "}
                          {(
                            m.effectiveLimits?.output ?? m.output
                          ).toLocaleString(region)}{" "}
                          {t("Ausgabe", "output")}
                          {input &&
                            m.effectiveLimits?.context &&
                            (!m.separateLimits ||
                              m.documentedLimits?.context ||
                              m.runtime) &&
                            " · " +
                              m.effectiveLimits.context.toLocaleString(region) +
                              " " +
                              t("Kontext", "context")}
                        </small>
                        <small>
                          {m.exact} · {m.target}
                        </small>
                        {status && <small>{status}</small>}
                        {m.description && <small>{m.description}</small>}
                      </div>
                      {selected && <Check />}
                    </button>
                    <Icon
                      label={t("Favorit", "Favorite") + " " + m.name}
                      onClick={() =>
                        run(async () => {
                          await patch("profile", {
                            favorites: favorites.includes(m.id)
                              ? favorites.filter((x) => x !== m.id)
                              : favorites.concat(m.id),
                          });
                          await invalidate("boot");
                        })
                      }
                    >
                      <Star
                        fill={
                          favorites.includes(m.id) ? "currentColor" : "none"
                        }
                      />
                    </Icon>
                  </div>
                );
              })
          ) : (
            <Empty
              icon={Search}
              title={t("Keine passenden Modelle", "No matching models")}
            />
          )}
        </div>
        <div className="formbar">
          {h.user.role === "admin" && (
            <button onClick={() => h.go("admin")}>
              <Shield />
              {t("Verbindungen verwalten", "Manage connections")}
            </button>
          )}
          {compare && (
            <button
              className="primary"
              disabled={
                ids.length < 2 ||
                ids.length > 4 ||
                ids.some(
                  (id) =>
                    !h.catalog.models.some(
                      (m) => m.id === id && !modelBlock(m, h.local),
                    ),
                )
              }
              onClick={() => choose(ids)}
            >
              {t("Vergleichen", "Compare")} ({ids.length})
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
function Attach({ d }: { d: Obj }) {
  const h = useHub(),
    [q, set] = useState("");
  const entries = [
    {
      icon: Upload,
      label: t("Datei hochladen", "Upload file"),
      act: d.upload,
      enabled: h.can("upload"),
    },
    {
      icon: ClipboardPaste,
      label: t("Aus Zwischenablage", "Paste from clipboard"),
      enabled: true,
      act: async () => {
        const entries = await navigator.clipboard.read();
        for (const e of entries) {
          const mime = e.types.find((s) => s.startsWith("image/"));
          if (mime) {
            const blob = await e.getType(mime);
            d.receive([new File([blob], "Bild.png", { type: mime })]);
          } else if (e.types.includes("text/plain"))
            h.insert(await (await e.getType("text/plain")).text());
        }
      },
    },
    {
      icon: Camera,
      label: t("Foto aufnehmen", "Take photo"),
      act: () =>
        h.open("camera", {
          receive: d.receive,
          camera: d.camera,
          type: "camera",
        }),
      enabled: h.can("upload"),
    },
    {
      icon: Monitor,
      label: t("Bildschirmfoto aufnehmen", "Capture screenshot"),
      act: () => h.open("screen", { receive: d.receive, type: "screen" }),
      enabled: h.can("upload"),
    },
    {
      icon: Library,
      label: t("Aus Bibliothek", "From library"),
      act: () => h.open("filePicker"),
      enabled: true,
    },
    {
      icon: FilePlus2,
      label: t("Neues Dokument", "New document"),
      act: () => h.open("newFile"),
      enabled: h.can("office"),
    },
    {
      icon: PanelRightOpen,
      label: t("Tabellen analysieren", "Analyze tables"),
      act: () => h.open("analysis"),
      enabled: h.can("office"),
    },
    {
      icon: FileText,
      label: t("Code-Arbeitsbereich", "Code workspace"),
      act: () => h.open("code", { src: "", lang: "py" }),
      enabled: h.can("code"),
    },
    {
      icon: BookOpen,
      label: t("Wissenssammlung", "Knowledge collection"),
      act: () => h.open("references", { type: "collection" }),
      enabled: h.can("knowledge"),
    },
    {
      icon: Bot,
      label: t("Assistent oder Vorlage", "Assistant or template"),
      act: () => h.open("references", { type: "@" }),
      enabled: true,
    },
    {
      icon: Wrench,
      label: t("Werkzeuge", "Tools"),
      act: () => h.go("explore"),
      enabled: h.can("tools"),
    },
  ];
  return (
    <Modal
      title={t("Anhänge und Werkzeuge", "Attachments and tools")}
      close={h.close}
    >
      <div className="stack tight">
        <Find value={q} onChange={set} autoFocus />
        {entries
          .filter(
            (x) => x.enabled && x.label.toLowerCase().includes(q.toLowerCase()),
          )
          .map((x) => (
            <button
              key={x.label}
              style={{ justifyContent: "start" }}
              className="quiet"
              onClick={() => {
                h.close();
                run(async () => x.act());
              }}
            >
              <x.icon />
              {x.label}
            </button>
          ))}
      </div>
    </Modal>
  );
}
function NewFile({ d }: { d: Obj }) {
  const creating = useRef(false);
  const [busy, wait] = useState(false),
    [error, issue] = useState("");
  const h = useHub(),
    [format, choose] = useState(d.lang || "docx"),
    [name, type] = useState(d.title || ""),
    [example, set] = useState(false),
    [content, write] = useState(d.src || "");
  const base = [
    "docx",
    "xlsx",
    "pptx",
    "pdf",
    "csv",
    "tsv",
    "md",
    "txt",
    "board",
  ];
  return (
    <Modal
      title={t("Dokument erstellen", "Create document")}
      close={() => {
        if (!creating.current) h.close();
      }}
    >
      <form
        className="stack officeCreate"
        aria-busy={busy}
        onSubmit={(e) => {
          e.preventDefault();
          if (creating.current) return;
          run(async () => {
            const raw = name.trim();
            const suffix = raw.split(".").at(-1)?.toLowerCase();
            const n = example
              ? "Kosten"
              : raw.includes(".") &&
                  suffix &&
                  [...base, format].includes(suffix)
                ? raw.slice(0, -suffix.length - 1).trim()
                : raw;
            if (
              !n ||
              n.startsWith(".") ||
              /[\\/:*?"<>|]/.test(n) ||
              n.length + format.length + 1 > 200
            ) {
              issue(
                t(
                  "Bitte einen gültigen Dateinamen ohne Pfad eingeben.",
                  "Enter a valid filename without a path.",
                ),
              );
              return;
            }
            creating.current = true;
            wait(true);
            issue("");
            try {
              const r = await post("files/new", {
                name: n + "." + format,
                title: n,
                text: example ? "" : content,
                example,
                project: h.project?.id,
                temporary: h.temp,
                local: h.local,
              });
              void invalidate("items");
              h.show(r);
              if (format !== "board") h.attach({ ...r, ext: r.meta.ext });
              else h.close();
              h.setDocView(true);
            } catch (err) {
              issue((err as Error).message);
            } finally {
              creating.current = false;
              wait(false);
            }
          });
        }}
      >
        <fieldset disabled={busy} className="stack">
          <div className="officeFormats">
            {Object.entries({
              docx: "Word",
              xlsx: "Excel",
              pptx: "PowerPoint",
            }).map(([ext, label]) => (
              <button
                type="button"
                key={ext}
                aria-pressed={format === ext}
                onClick={() => {
                  choose(ext);
                  set(false);
                  issue("");
                }}
              >
                <KindIcon ext={ext} />
                {label}
              </button>
            ))}
          </div>
          <Field label={t("Format", "Format")}>
            <select
              value={format}
              onChange={(e) => {
                choose(e.target.value);
                set(false);
              }}
            >
              {[...new Set([...base, format])].map((x) => (
                <option value={x} key={x}>
                  {x === "board" ? "Whiteboard" : x.toUpperCase()}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("Dateiname", "File name")}>
            <input
              value={example ? "Kosten" : name}
              placeholder={t("Name ohne Dateiendung", "Name without extension")}
              required
              disabled={example}
              onChange={(e) => type(e.target.value)}
            />
          </Field>
          {format === "board" ? (
            <Field
              label={t("Erster Text (optional)", "First label (optional)")}
            >
              <input
                maxLength={54}
                value={content}
                onChange={(e) => write(e.target.value)}
              />
            </Field>
          ) : format === "xlsx" ? (
            <>
              <CheckBox
                label={t(
                  "Beispiel „Kosten.xlsx“ mit Formeln und Diagramm",
                  "Example “Kosten.xlsx” with formulas and chart",
                )}
                value={example}
                onChange={set}
              />
              {!example && (
                <Field
                  label={t("Tabellendaten (optional)", "Table data (optional)")}
                  hint={t(
                    "Markdown-Tabelle oder mit Tabulatoren getrennte Spalten einfügen. Leer lassen für eine neue Arbeitsmappe.",
                    "Paste a Markdown table or tab-separated columns. Leave blank for an empty workbook.",
                  )}
                >
                  <textarea
                    rows={5}
                    value={content}
                    placeholder={"Artikel\tMenge\nPapier\t3"}
                    onChange={(e) => write(e.target.value)}
                  />
                </Field>
              )}
            </>
          ) : (
            <Field
              label={t("Inhalt", "Content")}
              hint={
                format === "pptx"
                  ? t(
                      "Folien mit einer eigenen Zeile --- trennen",
                      "Separate slides with --- on its own line",
                    )
                  : undefined
              }
            >
              <textarea
                value={content}
                onChange={(e) => write(e.target.value)}
                rows={6}
              />
            </Field>
          )}
        </fieldset>
        {error && <Issue error={error} />}
        <button type="submit" className="primary" disabled={busy}>
          {busy ? (
            <OfficeStatus
              inline
              text={
                format.toUpperCase() +
                t(" wird erstellt …", " is being created…")
              }
            />
          ) : (
            t("Erstellen und öffnen", "Create and open")
          )}
        </button>
      </form>
    </Modal>
  );
}
function Permissions({ d }: { d: Obj }) {
  const h = useHub(),
    o = d.o as Item;
  const recipients = useRecipients(d.name === "share");
  const [dest, target] = useState<string>(
      d.name === "move" ? d.targetProject || "" : "",
    ),
    [role, access] = useState("use"),
    [expires, until] = useState(""),
    [copyOnly, copy] = useState(false),
    [selection, selectQuestions] = useState<string[]>([]),
    [agreed, agree] = useState(false);
  const moving = d.name === "move";
  const impact = useData<Obj>(
    "items/" +
      o.id +
      "/impact" +
      (moving ? "?destination=" + encodeURIComponent(dest) : ""),
  );
  const r =
      d.name === "share"
        ? recipients.options?.find((x) => x.id === dest)
        : undefined,
    v = impact.data;
  const leaf = h.cid === o.id ? h.leaf || o.meta.leaf : o.meta.leaf;
  const share = useShareReview(o, v?.version, r, role, expires, leaf);
  const refreshShare = async () => {
    agree(false);
    recipients.retry();
    await impact.refetch();
    if (r) await share.review.refetch();
  };
  useEffect(() => agree(false), [share.result?.version]);
  useEffect(() => {
    agree(false);
    copy(!!d.clean);
    selectQuestions([]);
  }, [v?.version, leaf, d.clean]);
  const titles: Obj = {
    share: t("Teilen", "Share"),
    move: t("Verschieben", "Move"),
    keep: t("Dauerhaft übernehmen", "Keep permanently"),
    remove: t("In den Papierkorb legen", "Move to trash"),
  };
  const snap = d.name === "share" && o.kind === "chat";
  const branch =
    v && (snap || (moving && o.kind === "chat")) ? lineage(v.linked, leaf) : [];
  const prompts = branch.filter((x: Obj) => x.canCopy);
  const rows = copyOnly ? prompts : snap ? branch : v?.linked;
  const reasons: Record<string, string> = {
    busy: t("Eine Antwort läuft noch.", "A reply is still in progress."),
    personal: t(
      "Der Chat verwendet persönliche Angaben.",
      "This chat uses personal context.",
    ),
    files: t(
      "Anhänge oder erzeugte Dateien liegen außerhalb des Ziels. Verschiebe diese Dateien zuerst.",
      "Move the attachments or generated files to the destination first.",
    ),
    source: t(
      "Mindestens eine Quelle kann im Ziel nicht verwendet werden.",
      "At least one source is unavailable at the destination.",
    ),
    other: t(
      "Der Chat enthält Beiträge anderer Personen.",
      "This chat contains other people's posts.",
    ),
  };
  const send = async () => {
    if (!v) return;
    if (d.name === "share") {
      if (!share.ready) return;
      try {
        await post("items/" + o.id + "/share", {
          ...share.payload,
          impact: share.result?.version,
        });
      } catch (error) {
        await refreshShare();
        throw error;
      }
      good(
        snap
          ? t(
              "Momentaufnahme geteilt. Widerruf unter Entdecken → Freigaben.",
              "Snapshot shared. Revoke in Explore → Shared.",
            )
          : t("Freigabe gespeichert", "Sharing saved"),
      );
    }
    if (moving) {
      try {
        const request = { project: dest || null, impact: v.version };
        if (copyOnly) {
          const item = await post("chats/" + o.id + "/copy", {
            ...request,
            clean: true,
            selection,
            leaf,
          });
          h.select(item.id);
          good(t("Bereinigte Kopie erstellt", "Selected prompts copied"));
        } else {
          await patch("items/" + o.id, request);
          if (h.cid === o.id) h.select(o.id);
        }
      } catch (error) {
        agree(false);
        await impact.refetch();
        throw error;
      }
    }
    if (d.name === "keep")
      await post("chats/" + o.id + "/keep", { impact: v.version });
    if (d.name === "remove") {
      await del("items/" + o.id + "?impact=" + v.version);
      if (h.cid === o.id || h.project?.id === o.id) h.fresh();
      if (h.doc?.id === o.id) h.hide(o.id);
    }
    await invalidate("items", "chats", "files", "search");
    h.close();
  };
  return (
    <Modal title={titles[d.name]} close={h.close} size="medium">
      {impact.error ? (
        <>
          <Issue error={impact.error} retry={impact.refetch} />
          {moving && !!dest && (
            <button onClick={() => target("")}>
              {t("Ziel ändern", "Change destination")}
            </button>
          )}
        </>
      ) : !v ? (
        <Busy />
      ) : (
        <div className="stack">
          <strong>{o.name}</strong>
          {d.name === "share" && (
            <>
              {snap && (
                <p>
                  {t(
                    "Du teilst eine feste Textkopie dieses Zweigs ohne Dateianhänge.",
                    "Share a fixed text snapshot of this branch without attachments.",
                  )}
                </p>
              )}
              {snap && o.owner === h.user.id && leaf && (
                <Links key={o.id + leaf} chat={o.id} leaf={leaf} />
              )}
              {o.kind === "project" && (
                <p>
                  {t(
                    "Alle mit Projektzugriff können die Gruppenchats und frühere Fassungen der Projektnotiz lesen. Zum Ansprechen der KI und zum Ändern der Notiz ist das Recht „Bearbeiten“ nötig.",
                    "Everyone with project access can read group chats and earlier versions of the project note. Editor access is required to ask the AI and change the note.",
                  )}
                </p>
              )}
              {v.shares.map((s: Obj) => (
                <div className="entry" key={s.target}>
                  <span className="grow">
                    {recipients.directory?.find((x) => x.id === s.target)
                      ?.name || s.target}{" "}
                    · {s.actions.join(", ")}
                  </span>
                  <Action
                    onRun={async () => {
                      await post("items/" + o.id + "/share", {
                        ...s,
                        actions: [],
                      });
                      await impact.refetch();
                    }}
                  >
                    {t("Widerrufen", "Revoke")}
                  </Action>
                </div>
              ))}
              <input
                type="search"
                autoComplete="off"
                maxLength={320}
                aria-label={t(
                  "Konto oder Gruppe suchen",
                  "Find account or group",
                )}
                placeholder={t(
                  "Name oder E-Mail-Adresse",
                  "Name or exact email address",
                )}
                value={recipients.query}
                onChange={(event) => {
                  recipients.search(event.target.value);
                  target("");
                  agree(false);
                }}
              />
              {recipients.error ? (
                <Issue error={recipients.error} retry={recipients.retry} />
              ) : !recipients.options ? (
                <Busy />
              ) : recipients.options.length === 0 ? (
                <small>
                  {t(
                    "Kein passendes Konto oder Gruppe gefunden.",
                    "No matching account or group found.",
                  )}
                </small>
              ) : null}
              <Field label={t("Empfänger", "Recipient")}>
                <select
                  value={dest}
                  onChange={(e) => {
                    target(e.target.value);
                    agree(false);
                  }}
                >
                  <option value="">–</option>
                  {recipients.options?.map((x) => (
                    <option value={x.id} key={x.id}>
                      {x.audience === "group"
                        ? t("Gruppe", "Group")
                        : t("Konto", "Account")}{" "}
                      · {x.name}
                      {x.ambiguous ? " · " + x.id.slice(0, 8) : ""}
                    </option>
                  ))}
                </select>
              </Field>
              {r?.ambiguous && !r.exact && r.audience === "user" && (
                <small>
                  {t(
                    "Mehrere Konten haben diesen Namen. Suche mit der vollständigen E-Mail-Adresse.",
                    "Several accounts have this name. Enter the exact email address.",
                  )}
                </small>
              )}
              <div className="cols">
                <Field label={t("Berechtigung", "Permission")}>
                  <select
                    value={role}
                    onChange={(e) => {
                      access(e.target.value);
                      agree(false);
                    }}
                  >
                    <option value="view">{t("Ansehen", "View")}</option>
                    {o.kind === "project" && (
                      <option value="comment">
                        {t("Im Gruppenchat schreiben", "Post in group chats")}
                      </option>
                    )}
                    <option value="use">{t("Verwenden", "Use")}</option>
                    <option value="download">
                      {t("Herunterladen", "Download")}
                    </option>
                    {!snap && !["assistant", "template"].includes(o.kind) && (
                      <option value="edit">{t("Bearbeiten", "Edit")}</option>
                    )}
                  </select>
                </Field>
                <Field label={t("Gültig bis (optional)", "Expires (optional)")}>
                  <input
                    type="datetime-local"
                    value={expires}
                    onChange={(e) => {
                      until(e.target.value);
                      agree(false);
                    }}
                  />
                </Field>
              </div>
              {r && (
                <ShareVisibility
                  state={share}
                  refresh={refreshShare}
                  clean={
                    snap ? () => h.open("move", { o, clean: true }) : undefined
                  }
                />
              )}
            </>
          )}
          {d.name === "move" && (
            <>
              <Field label={t("Zielprojekt", "Destination project")}>
                <select
                  value={dest}
                  onChange={(e) => {
                    target(e.target.value);
                    agree(false);
                  }}
                >
                  <option value="">
                    {o.project
                      ? t(
                          "Aus Projekt lösen · Privat",
                          "Detach from project · Private",
                        )
                      : t("Privat", "Private")}
                  </option>
                  {v.destinations.map((p: Obj) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </Field>
              {[v.before, v.after].map((s: Obj, i: number) => (
                <div className="stack tight" key={i}>
                  <strong>
                    {i ? t("Danach", "After") : t("Bisher", "Before")} ·{" "}
                    {s.name || t("Privat", "Private")}
                  </strong>
                  <small>
                    {s.id || s.readers > 1
                      ? t("Berechtigte Konten", "Accounts with access") +
                        " · " +
                        s.readers +
                        " · " +
                        t("Bearbeiten", "Edit") +
                        " " +
                        s.editors +
                        " · " +
                        t("Download", "Download") +
                        " " +
                        s.downloaders
                      : t("Eigener Bereich", "Your workspace")}
                    {s.isolated
                      ? " · " + t("Nur Projektwissen", "Project knowledge only")
                      : s.knowledge
                        ? " · " +
                          t("Automatische Dateisuche", "Automatic file search")
                        : ""}
                  </small>
                  {o.kind === "chat" && (
                    <div style={{ whiteSpace: "pre-wrap" }}>
                      {s.instructions ||
                        t(
                          "Keine Projektanweisungen",
                          "No project instructions",
                        )}
                    </div>
                  )}
                </div>
              ))}
              {v.local && (
                <strong>
                  {t(
                    "Nur lokal bleibt verbindlich.",
                    "Local processing remains required.",
                  )}
                </strong>
              )}
              {!copyOnly &&
                (dest || o.project) &&
                dest !== o.project &&
                (v.blocked?.length ? (
                  <div className="stack tight" role="status">
                    <strong>{t("Verschieben gesperrt", "Move blocked")}</strong>
                    {v.blocked.map((b: string) => (
                      <span key={b}>{reasons[b]}</span>
                    ))}
                  </div>
                ) : (
                  <>
                    {(v.shares.length > 0 || v.publicLinks > 0) && (
                      <p>
                        {t(
                          "Diese Zugänge entfallen",
                          "Access that will be revoked",
                        )}{" "}
                        · {v.shares.length}{" "}
                        {t("direkte Freigaben", "direct grants")} ·{" "}
                        {v.publicLinks} {t("öffentliche Links", "public links")}
                      </p>
                    )}
                    {dest && (
                      <p>
                        {o.kind === "chat"
                          ? t(
                              "Alle Zweige ziehen mit um. Für verknüpfte Quellen gelten weiterhin deren eigene Rechte.",
                              "All branches move with the chat. Linked sources keep their own access requirements.",
                            )
                          : t(
                              "Im Zielprojekt erben alle Mitglieder Zugriff auf die vorhandenen Versionen.",
                              "All members of the destination project inherit access to existing versions.",
                            )}
                      </p>
                    )}
                  </>
                ))}
              {prompts.length > 0 &&
                !d.clean &&
                ((dest || null) !== o.project || !dest) && (
                  <CheckBox
                    label={t(
                      "Bereinigte Kopie erstellen",
                      "Create a redacted copy",
                    )}
                    value={copyOnly}
                    onChange={(next) => {
                      copy(next);
                      selectQuestions([]);
                      agree(false);
                    }}
                  />
                )}
              {copyOnly && !prompts.length && (
                <span>
                  {t(
                    "In diesem Zweig gibt es keine unabhängigen eigenen Fragen.",
                    "This branch has no independent prompts of your own.",
                  )}
                </span>
              )}
              {copyOnly && !!prompts.length && (
                <p>
                  {t(
                    "Nur die ausgewählten Fragen werden kopiert. Prüfe sie auf persönliche Angaben. Antworten, Dateien und Freigaben bleiben beim Original.",
                    "Only the selected prompts are copied. Check them for private details. Answers, files and grants stay with the original.",
                  )}
                </p>
              )}
            </>
          )}
          {d.name === "keep" && (
            <p>
              {t(
                "Chat und eigene temporäre Anhänge dauerhaft in Verlauf und Bibliothek übernehmen.",
                "Keep the conversation and your temporary uploads in history and the library.",
              )}
            </p>
          )}
          {d.name === "remove" && (
            <p>
              {t(
                "Freigaben werden widerrufen. Verknüpfte Inhalte können nicht mehr erreichbar sein.",
                "Grants are revoked. Linked content may become unavailable.",
              )}
            </p>
          )}
          <details className="expand" open={rows.length > 0}>
            <summary>
              {copyOnly
                ? t("Eigene Fragen", "Your prompts") +
                  " · " +
                  selection.length +
                  " / "
                : snap && r
                  ? t("Vorschau der Momentaufnahme", "Snapshot preview") + " · "
                  : d.name === "share" && o.kind === "file"
                    ? t(
                        "Verknüpfungen bleiben unverändert",
                        "References stay unchanged",
                      ) + " · "
                    : t("Betroffene Inhalte", "Affected items") + " · "}
              {rows.length}
            </summary>
            <div className="scroll" style={{ maxHeight: 210 }}>
              {rows.map((x: Obj) =>
                copyOnly ? (
                  <CheckBox
                    key={x.id}
                    label={
                      <span
                        className="break"
                        style={{ whiteSpace: "pre-wrap" }}
                      >
                        {x.name}
                      </span>
                    }
                    value={selection.includes(x.id)}
                    onChange={(next) => {
                      selectQuestions((prev) =>
                        next
                          ? [...prev, x.id]
                          : prev.filter((id) => id !== x.id),
                      );
                      agree(false);
                    }}
                  />
                ) : (
                  <p
                    key={x.kind + x.id}
                    className="caption break"
                    style={{ whiteSpace: "pre-wrap" }}
                  >
                    {x.kind === "user"
                      ? t("Frage", "Prompt")
                      : x.kind === "assistant" && o.kind === "chat"
                        ? t("Antwort", "Answer")
                        : x.kind}{" "}
                    ·{" "}
                    {x.state === "restricted" ||
                    (snap && share.counts.get(x.id) === 0)
                      ? t("Kein Zugriff", "Access restricted")
                      : x.name}{" "}
                    {snap && share.result && share.result.active > 1 && (
                      <small>
                        {" "}
                        · {share.counts.get(x.id)} / {share.result.active}{" "}
                        {t("können lesen", "can read")}
                      </small>
                    )}
                    {!snap &&
                      x.files
                        ?.map((f: Ref) => f.name + " v" + f.rev)
                        .join(", ")}
                  </p>
                ),
              )}
            </div>
          </details>
          {(d.name !== "share" || share.ready) && (
            <CheckBox
              label={t(
                "Inhalt und Auswirkungen geprüft",
                "I have reviewed the content and consequences",
              )}
              value={agreed}
              onChange={agree}
            />
          )}
          <div className="formbuttons">
            <button onClick={h.close}>{t("Abbrechen", "Cancel")}</button>
            <Action
              className={d.name === "remove" ? "danger" : "primary"}
              disabled={
                !agreed ||
                (moving &&
                  (copyOnly ? !selection.length : !!v.blocked?.length)) ||
                (d.name === "share" && !share.ready) ||
                (moving &&
                  !copyOnly &&
                  ((!dest && !o.project) || dest === o.project))
              }
              onRun={send}
            >
              {copyOnly
                ? t("Auswahl kopieren", "Copy selection")
                : titles[d.name]}
            </Action>
          </div>
        </div>
      )}
    </Modal>
  );
}

const AssistantEditor = lazy(() =>
  import("./Assistants").then((m) => ({ default: m.ResourceEditor })),
);
function EditResource({ d }: { d: Obj }) {
  if (d.name === "assistant" || d.name === "template")
    return <AssistantEditor d={d} />;
  return <BasicResource d={d} />;
}
function BasicResource({ d }: { d: Obj }) {
  const h = useHub(),
    kind = d.name,
    o = d.o;
  const [name, set] = useState(o?.name || ""),
    [meta, update] = useState<Obj>({
      files: d.ids?.map((id: string) => ({ id })) || [],
      ...o?.meta,
    });
  const [local, only] = useState(!!o?.local);
  const f = (k: string, v: any) => update({ ...meta, [k]: v });
  const projectId = o?.project || d.project;
  const list = useData<List>(
    kind === "collection"
      ? "items?kind=file&limit=500" + (projectId ? "&project=" + projectId : "")
      : "",
  );
  const manage =
    !o?.id ||
    o.owner === h.user.id ||
    o.manageable ||
    o.actions?.includes("manage");
  const tools = useData<Obj[]>(
    kind === "project" && manage && h.can("tools") ? "tools" : "",
  );
  const label = (
    {
      project: t("Projekt", "Project"),
      collection: t("Wissenssammlung", "Knowledge collection"),
    } as Obj
  )[kind];
  return (
    <Modal title={label} close={h.close} size="medium">
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            const changes = { ...meta };
            if (
              kind === "project" &&
              o?.id &&
              JSON.stringify(meta.tools) === JSON.stringify(o.meta.tools)
            )
              delete changes.tools;
            const body = {
              kind,
              name,
              meta: changes,
              local,
              rev: o?.rev,
              project: kind === "collection" ? projectId : undefined,
            };
            const item = o?.id
              ? await patch("items/" + o.id, body)
              : await post("items", body);
            await invalidate("items");
            h.close();
            good(label + " · " + t("Gespeichert", "Saved"));
            d.onSaved?.();
            if (kind === "project" && !o?.id) h.fresh(item.id);
          });
        }}
      >
        <Field label="Name">
          <input value={name} onChange={(e) => set(e.target.value)} required />
        </Field>
        {d.fromTemplate && (
          <small>
            {t(
              "Übernimmt die Anweisungen und Datenschutzeinstellungen. Dateien, Chats, Berechtigungen und Zugänge bleiben im Original.",
              "Copies instructions and privacy settings. Files, chats, grants and connections stay in the original.",
            )}
          </small>
        )}
        {kind !== "project" && (
          <Field label={t("Beschreibung", "Description")}>
            <input
              value={meta.description || ""}
              onChange={(e) => f("description", e.target.value)}
            />
          </Field>
        )}
        {["project", "assistant"].includes(kind) && (
          <>
            <Field label={t("Anweisungen", "Instructions")}>
              <textarea
                autoFocus={!!d.focusInstructions}
                value={meta.instructions || ""}
                onChange={(e) => f("instructions", e.target.value)}
                rows={5}
              />
            </Field>
            <Field label={t("Bevorzugtes Modell", "Preferred model")}>
              <select
                value={meta.model || ""}
                onChange={(e) => f("model", e.target.value)}
              >
                <option value="">–</option>
                {h.catalog.models
                  .filter((m) => !local || !m.external)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} · {m.provider}
                    </option>
                  ))}
              </select>
            </Field>
          </>
        )}
        {kind === "project" ? (
          <>
            <CheckBox
              label={t(
                "Nur lokal · dauerhaft für dieses Projekt und seine Inhalte",
                "Local only · permanent for this project and its contents",
              )}
              value={local}
              onChange={only}
              disabled={!!o?.local}
            />
            <CheckBox
              label={t(
                "Projektdateien automatisch als Wissen verwenden",
                "Use project files automatically",
              )}
              value={!!meta.knowledge || !!meta.isolated}
              disabled={!manage || !h.can("knowledge") || !!meta.isolated}
              onChange={(v) => f("knowledge", v)}
            />
            <CheckBox
              label={t("Nur Projektwissen", "Project knowledge only")}
              value={!!meta.isolated}
              disabled={!manage || (!h.can("knowledge") && !meta.isolated)}
              onChange={(v) => f("isolated", v)}
            />
            {meta.isolated && (
              <small>
                {t(
                  "Nutzt die Projektdateien und den aktuellen Verlauf. Websuche, Assistenten und Werkzeuge sind ausgeschaltet. Das gewählte Modell kann extern laufen.",
                  "Uses project files and this conversation. Web search, assistants and tools are off. The selected model can still run externally.",
                )}
              </small>
            )}
            <small>
              {t(
                "Im Projekt wird kein persönliches Gedächtnis verwendet.",
                "Personal memory is excluded in project chats.",
              )}
            </small>
            {!meta.isolated && manage && h.can("tools") && (
              <details className="expand">
                <summary>{t("Werkzeuge im Projekt", "Project tools")}</summary>
                <div className="stack tight">
                  <CheckBox
                    label={t("Auswahl einschränken", "Restrict allowed tools")}
                    value={Array.isArray(meta.tools)}
                    onChange={(v) => f("tools", v ? [] : null)}
                  />
                  {Array.isArray(meta.tools) && (
                    <>
                      <small>
                        {t(
                          "Nur ausgewählte Werkzeuge mit persönlicher Freigabe sind nutzbar. Eine leere Auswahl sperrt alle.",
                          "Only the selected tools are available to users with access. Leave empty to block all tools.",
                        )}
                      </small>
                      {tools.error ? (
                        <Issue error={tools.error} />
                      ) : (
                        <Multi
                          items={(tools.data || []).filter(
                            (tool) => tool.active && (!local || !tool.external),
                          )}
                          value={meta.tools}
                          change={(v) => f("tools", v)}
                        />
                      )}
                    </>
                  )}
                </div>
              </details>
            )}
          </>
        ) : (
          <>
            <h3>{t("Referenzdateien", "Reference files")}</h3>
            <Multi
              items={[
                ...new Map<string, Item>(
                  [...(d.selected || []), ...(list.data?.items || [])].map(
                    (item) => [item.id, item],
                  ),
                ).values(),
              ]}
              value={meta.files.map((x: Ref) => x.id)}
              change={(ids) =>
                f(
                  "files",
                  ids.map((id) => ({
                    id,
                    rev:
                      list.data?.items.find((i) => i.id === id)?.rev ||
                      d.selected?.find((i: Item) => i.id === id)?.rev,
                  })),
                )
              }
            />
            <small>
              {t(
                "Dateirechte werden für jedes Konto separat geprüft.",
                "File permissions are checked separately for each account.",
              )}
            </small>
          </>
        )}
        <button type="submit" className="primary">
          {t("Speichern", "Save")}
        </button>
      </form>
    </Modal>
  );
}
function Misc({ d }: { d: Obj }) {
  const h = useHub(),
    o = d.o as Item,
    n = d.name;
  const [v, set] = useState(
    n === "section"
      ? o.meta.section || ""
      : n === "folder"
        ? o.meta.folder || ""
        : o?.name || "",
  );
  const [tags, update] = useState(o?.meta.tags?.join(", ") || "");
  const title = (
    {
      section: t("Abschnitt ändern", "Change section"),
      rename: t("Umbenennen", "Rename"),
      folder: t("Ordner und Tags", "Folder and tags"),
    } as Obj
  )[n];
  return (
    <Modal title={title} close={h.close}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            await patch(
              "items/" + o.id,
              n === "rename"
                ? { name: v }
                : {
                    meta:
                      n === "folder"
                        ? {
                            folder: v,
                            tags: tags
                              .split(",")
                              .map((x: string) => x.trim())
                              .filter(Boolean),
                          }
                        : { section: v },
                  },
            );
            await invalidate("items", "files", "chats");
            h.close();
          });
        }}
      >
        <Field label={n === "folder" ? t("Ordner", "Folder") : title}>
          <input
            autoFocus
            value={v}
            required={n === "rename"}
            onFocus={(e) => e.target.select()}
            onChange={(e) => set(e.target.value)}
          />
        </Field>
        {n === "folder" && (
          <Field label="Tags">
            <input value={tags} onChange={(e) => update(e.target.value)} />
          </Field>
        )}
        <button className="primary">{t("Speichern", "Save")}</button>
      </form>
    </Modal>
  );
}
const TemplateForm = lazy(() =>
  import("./Assistants").then((m) => ({ default: m.UseTemplate })),
);
const AssistantUse = lazy(() =>
  import("./Assistants").then((m) => ({ default: m.UseAssistant })),
);
const SearchCollection = lazy(() => import("./Knowledge"));
function Template({ o }: { o: Item }) {
  return <TemplateForm o={o} />;
}
const ReferenceTool = lazy(() =>
  import("./Tools").then((m) => ({ default: m.ToolRun })),
);
function References({ type }: { type: string }) {
  const h = useHub(),
    [tab, show] = useState(
      type === "/"
        ? "template"
        : type === "collection"
          ? "collection"
          : "assistant",
    );
  if (type === "tool" && h.dialog?.tool)
    return <ReferenceTool tool={h.dialog.tool} close={h.close} />;
  return (
    <Modal title={t("Einfügen", "Insert")} close={h.close} size="medium">
      <div className="stack">
        <Tabs
          tabs={{
            assistant: t("Assistenten", "Assistants"),
            template: t("Vorlagen", "Templates"),
            file: t("Dateien", "Files"),
            collection: t("Wissen", "Knowledge"),
          }}
          value={tab}
          change={show}
        />
        {tab === "file" ? <FilePicker /> : <Resources kind={tab} key={tab} />}
      </div>
    </Modal>
  );
}
import { TaskNotifications as Notifications } from "./Tasks";
const CsvImport = lazy(() => import("./CsvImport"));
const Capture = lazy(() => import("./Capture"));
const Code = lazy(() => import("./Code"));
function Parameters({ d }: { d: Obj }) {
  const h = useHub(),
    m = h.catalog.models.find((m) => m.id === d.model.id) || d.model;
  const selected = h.models.length ? h.models : [m.id];
  const profiles = h.catalog.models.filter((model) =>
    selected.includes(model.id),
  );
  const defaults = Object.fromEntries(
    Object.entries(m.params || {}).filter(([key]) =>
      profiles.every(
        (model) =>
          !model.availableParams || model.availableParams.includes(key),
      ),
    ),
  );
  const [noPersonal, privacy] = useState<boolean>(!!d.params.noPersonal);
  const [values, set] = useState<Obj>(d.params.settings || {}),
    [out, change] = useState(d.params.output || "");
  const [reset, redo] = useState(0);
  const preview = useParameterPreview(
    selected,
    values,
    d.mode,
    h.local,
    out ? Number(out) : undefined,
  );
  const resolved: Obj[] = preview?.value?.items || profiles;
  const available =
    resolved.find((item) => item.id === m.id)?.effectiveLimits ||
    m.effectiveLimits ||
    m;
  const maximum = Math.min(
    ...resolved.map((model) => (model.effectiveLimits || model).output),
    available.output,
  );
  return (
    <Modal title={t("Modellparameter", "Model parameters")} close={h.close}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (!preview?.value) return;
          d.options({
            ...d.params,
            noPersonal,
            settings: values,
            output: out ? Number(out) : undefined,
          });
          h.close();
        }}
      >
        <strong>
          {m.name} · {m.provider}
        </strong>
        <small>
          {available.context.toLocaleString(region)}{" "}
          {m.separateLimits && !m.documentedLimits?.context && !m.runtime
            ? t("Planungsgrenze", "Planning ceiling")
            : t("Kontext", "context")}{" "}
          / {available.output.toLocaleString(region)} {t("Ausgabe", "output")}
        </small>
        <Field label={t("Ausgabelimit", "Output limit")}>
          <input
            value={out}
            placeholder={
              t("Automatisch", "Automatic") +
              " · " +
              maximum.toLocaleString(region)
            }
            type="number"
            min={1}
            max={maximum}
            step={1}
            onChange={(e) => change(e.target.value)}
          />
        </Field>
        {selected.length > 1 && (
          <small>
            {t(
              "Festes Limit für alle Modelle bis ",
              "Fixed limit across models up to ",
            )}
            {maximum.toLocaleString(region)}
          </small>
        )}
        {out !== "" && (
          <button type="button" className="link" onClick={() => change("")}>
            {t("Antwortlänge automatisch wählen", "Use automatic reply length")}
          </button>
        )}
        <small>
          {t(
            "Leer lassen, um die verfügbare Antwortlänge automatisch zu nutzen. Kontext und Kontingente gelten weiterhin.",
            "Leave blank to use the available output budget. Context and quotas still apply.",
          )}
        </small>
        {!h.temp && !h.project && (
          <CheckBox
            label={t(
              "Ohne persönliche Anweisungen, Gedächtnis und frühere Chats",
              "Exclude personal instructions, memory and previous chats",
            )}
            value={noPersonal}
            onChange={privacy}
          />
        )}
        {(Object.keys(defaults).length > 0 ||
          Object.keys(values).length > 0) && (
          <JsonField
            key={reset}
            label={t("Abweichende Werte", "Overrides")}
            hint={JSON.stringify(defaults)}
            value={values}
            update={set}
          />
        )}
        <ParameterValues preview={preview} />
        {(out !== "" || Object.keys(values).length > 0) && (
          <button
            type="button"
            onClick={() => {
              set({});
              change("");
              redo((n) => n + 1);
            }}
          >
            {t("Chatwerte zurücksetzen", "Reset chat overrides")}
          </button>
        )}
        <button className="primary" disabled={!preview?.value}>
          {t("Für diesen Chat übernehmen", "Apply to this chat")}
        </button>
      </form>
    </Modal>
  );
}
function VersionList({ o }: { o: Item }) {
  const h = useHub(),
    q = useData<Obj[]>("files/" + o.id + "/versions");
  return (
    <Modal title={t("Versionen", "Versions")} close={h.close}>
      {q.error ? (
        <Issue error={q.error} />
      ) : (
        q.data?.map((x) => (
          <div key={x.rev} className="entry">
            <div className="entryName">
              v{x.rev} · {x.author}
              <small>{date(x.created)}</small>
            </div>
            {x.rev !== o.rev && o.actions?.includes("edit") && (
              <Action
                onRun={async () => {
                  await post("files/" + o.id + "/restore", {
                    rev: x.rev,
                    base: o.rev,
                  });
                  await invalidate("items");
                  h.close();
                }}
              >
                {t("Wiederherstellen", "Restore")}
              </Action>
            )}
          </div>
        ))
      )}
    </Modal>
  );
}
export function Dialogs() {
  const h = useHub(),
    d = h.dialog!,
    n = d.name;
  const m = d.m as Msg;
  if (n === "models") return <ModelDialog />;
  if (n === "search") return <SearchDialog />;
  if (n === "attach") return <Attach d={d} />;
  if (n === "newFile") return <NewFile d={d} />;
  if (n === "analysis") return <Analysis d={d} />;
  if (n === "filePicker")
    return (
      <Modal
        title={t("Datei anhängen", "Attach file")}
        close={h.close}
        size="medium"
      >
        <FilePicker />
      </Modal>
    );
  if (n === "task") return <TaskModal d={d} />;
  if (n === "memory") return <MemoryModal d={d} />;
  if (["rename", "folder", "section"].includes(n)) return <Misc d={d} />;
  if (["share", "move", "remove", "keep"].includes(n))
    return <Permissions d={d} />;
  if (["assistant", "project", "collection", "template"].includes(n))
    return <EditResource d={d} />;
  if (n === "templateUse") return <Template o={d.o} />;
  if (n === "assistantUse") return <AssistantUse o={d.o} close={h.close} />;
  if (n === "collectionUse")
    return (
      <Modal title={d.o.name} close={h.close} size="medium">
        <SearchCollection o={d.o} />
      </Modal>
    );
  if (n === "versions") return <VersionList o={d.o} />;
  if (n === "references") return <References type={d.type} />;
  if (n === "notifications") return <Notifications />;
  if (n === "research") return <ResearchDialog d={d} />;
  if (n === "sources") return <SourcesDialog d={d} />;
  if (n === "params") return <Parameters d={d} />;
  if (n === "helper") return <HelperDialog d={d} />;
  if (n === "csvImport") return <CsvImport d={d} />;
  if (n === "camera" || n === "screen") return <Capture d={d} />;
  if (n === "code") return <Code d={d} />;
  if (n === "extraction")
    return (
      <Modal title={d.title} close={h.close}>
        <pre>{d.text}</pre>
      </Modal>
    );
  if (n === "shortcuts")
    return (
      <Modal title={t("Tastenkürzel", "Shortcuts")} close={h.close}>
        <ShortcutList />
      </Modal>
    );
  if (n === "export")
    return (
      <Modal title={t("Exportieren", "Export")} close={h.close}>
        <div className="stack">
          {["md", "txt", "json", "pdf", "docx"].map((ext) => (
            <Action
              key={ext}
              onRun={async () => {
                await save(
                  "chats/" +
                    d.o.id +
                    "/export?format=" +
                    ext +
                    "&leaf=" +
                    (h.cid === d.o.id ? h.leaf || "" : ""),
                  "Chatbob." + ext,
                );
                h.close();
              }}
            >
              <Download />
              {ext.toUpperCase()}
            </Action>
          ))}
        </div>
      </Modal>
    );
  if (n === "context")
    return (
      <Modal title={t("Verwendeter Kontext", "Context used")} close={h.close}>
        <div className="stack">
          <p>
            {m.meta.origin?.model} · {m.meta.origin?.provider}
          </p>
          <small>
            {m.meta.duration} ms · {m.meta.usage?.input} /{" "}
            {m.meta.usage?.output} Tokens ·{" "}
            {m.meta.measured
              ? t("gemessen", "measured")
              : t("geschätzt", "estimated")}{" "}
            · {m.meta.usage?.cost ?? t("Preis unbekannt", "Price unknown")}
          </small>
          {m.meta.context?.map((x: Obj, i: number) => (
            <div className="entry wrap" key={i}>
              <span className="grow">
                {x.kind === "history"
                  ? t("Früherer Chat", "Previous chat")
                  : x.kind === "memory"
                    ? t("Persönliche Erinnerung", "Personal memory")
                    : [x.kind, x.name].filter(Boolean).join(" · ")}
                {x.count && " · " + x.count + "/" + x.total}
                {x.kind === "project" && x.search && (
                  <small className="block">
                    {x.search.scanned} / {x.search.files}{" "}
                    {t(
                      "zusätzliche Projektdateien durchsucht",
                      "additional project files searched",
                    )}{" "}
                    · {x.search.included} {t("verwendet", "used")}
                  </small>
                )}
              </span>
              {x.kind === "memory" && (
                <>
                  <MemoryReason reason={x.reason} />
                  <button onClick={() => h.open("memory", { focus: x.id })}>
                    {t("Eintrag ansehen", "View memory")}
                  </button>
                </>
              )}
              {x.kind === "history" && (
                <button
                  onClick={() => {
                    h.close();
                    h.select(x.id, x.anchor);
                  }}
                >
                  {t("Ursprung öffnen", "Open source")}
                </button>
              )}
              {(x.kind === "memory" || x.kind === "history") && (
                <button
                  onClick={() => {
                    h.close();
                    d.redo(m, undefined, [x.id]);
                  }}
                >
                  {x.kind === "memory"
                    ? t(
                        "Ohne diesen Eintrag erneut beantworten",
                        "Retry without this memory",
                      )
                    : t("Erneut ohne diesen Chat", "Retry without this chat")}
                </button>
              )}
              {x.kind === "file" && (
                <button onClick={() => h.show(x as Ref)}>
                  {t("Öffnen", "Open")}
                </button>
              )}
            </div>
          ))}
          <pre>
            {JSON.stringify(
              {
                settings: m.meta.origin?.settings,
                origin: m.meta.origin?.origin,
              },
              null,
              2,
            )}
          </pre>
        </div>
      </Modal>
    );
  return null;
}
