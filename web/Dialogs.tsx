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
  lang,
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
import Links from "./Links";
import { HelperDialog } from "./Helper";
import { MemoryModal, TaskModal } from "./Personal";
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
                  blocked = h.local && m.external;
                return (
                  <div
                    key={m.id}
                    className={"entry " + (selected ? "selected" : "")}
                  >
                    <button
                      className="grow"
                      disabled={
                        blocked || (compare && !selected && ids.length >= 4)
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
                            m.effectiveLimits?.input ||
                            m.input ||
                            m.effectiveLimits?.context ||
                            m.context
                          ).toLocaleString(lang)}{" "}
                          {m.input
                            ? t("Eingabe", "input")
                            : t("Kontext", "context")}{" "}
                          ·{" "}
                          {(
                            m.effectiveLimits?.output ?? m.output
                          ).toLocaleString(lang)}{" "}
                          {t("Ausgabe", "output")}
                          {m.input &&
                            m.effectiveLimits?.context &&
                            (!m.separateLimits ||
                              m.documentedLimits?.context ||
                              m.runtime) &&
                            " · " +
                              m.effectiveLimits.context.toLocaleString(lang) +
                              " " +
                              t("Kontext", "context")}
                        </small>
                        <small>
                          {m.exact} · {m.target}
                        </small>
                        {blocked && (
                          <small>
                            {t(
                              "Nur lokales Modell zulässig",
                              "Only local models allowed",
                            )}
                          </small>
                        )}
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
              disabled={ids.length < 2 || ids.length > 4}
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
    o = d.o as Item,
    impact = useData<Obj>("items/" + o.id + "/impact");
  const recipients = useData<Obj[]>(d.name === "share" ? "recipients" : "");
  const [dest, target] = useState(""),
    [role, access] = useState("use"),
    [expires, until] = useState(""),
    [agreed, agree] = useState(false);
  const r = recipients.data?.find((x) => x.id === dest),
    v = impact.data;
  useEffect(() => agree(false), [v?.version]);
  const project = h.projects.find((x) => x.id === dest);
  const titles: Obj = {
    share: t("Teilen", "Share"),
    move: t("Verschieben", "Move"),
    keep: t("Dauerhaft übernehmen", "Keep permanently"),
    remove: t("In den Papierkorb legen", "Move to trash"),
  };
  const snap = d.name === "share" && o.kind === "chat";
  const leaf = h.cid === o.id ? h.leaf || o.meta.leaf : o.meta.leaf;
  const rows =
    snap && v
      ? lineage(
          v.linked.map((x: Obj) => ({ ...x, parent: x.parent })),
          leaf,
        )
      : v?.linked;
  const send = async () => {
    if (!v) return;
    if (d.name === "share") {
      const actions =
        role === "edit"
          ? ["view", "use", "edit", "download"]
          : role === "download"
            ? ["view", "use", "download"]
            : role === "use"
              ? ["view", "use"]
              : role === "comment" && o.kind === "project"
                ? ["view", "comment"]
                : ["view"];
      try {
        await post("items/" + o.id + "/share", {
          target: dest,
          audience: r?.audience,
          impact: v.version,
          actions,
          leaf,
          expires: expires ? new Date(expires).getTime() : null,
        });
      } catch (error) {
        agree(false);
        await impact.refetch();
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
    if (d.name === "move")
      await patch("items/" + o.id, {
        project: dest || null,
        impact: v.version,
      });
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
        <Issue error={impact.error} />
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
                    "Du teilst eine unveränderliche Textkopie dieses Zweigs. Dateien werden nicht mitfreigegeben.",
                    "You share an immutable text snapshot of this branch. Attached files are excluded.",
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
                    {recipients.data?.find((x) => x.id === s.target)?.name ||
                      s.target}{" "}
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
              <Field label={t("Empfänger", "Recipient")}>
                <select
                  value={dest}
                  onChange={(e) => {
                    target(e.target.value);
                    agree(false);
                  }}
                >
                  <option value="">–</option>
                  {recipients.data?.map((x) => (
                    <option value={x.id} key={x.id}>
                      {x.audience === "group"
                        ? t("Gruppe", "Group")
                        : t("Konto", "Account")}{" "}
                      · {x.name}
                    </option>
                  ))}
                </select>
              </Field>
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
                  <option value="">{t("Privat", "Private")}</option>
                  {h.projects
                    .filter((p) => p.editable)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
              </Field>
              <p>
                {project?.meta.instructions}{" "}
                {t(
                  "Direkte Freigaben werden aufgehoben. Die Mitglieder des Zielprojekts erhalten dessen Zugriffsrechte.",
                  "Direct grants are removed. Members of the destination project inherit access.",
                )}
              </p>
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
              {t("Betroffene Inhalte", "Affected items")} · {rows.length}
            </summary>
            <div className="scroll" style={{ maxHeight: 210 }}>
              {rows.map((x: Obj) => (
                <p
                  key={x.id}
                  className="caption break"
                  style={{ whiteSpace: "pre-wrap" }}
                >
                  {x.kind} · {x.name}{" "}
                  {!snap &&
                    x.files?.map((f: Ref) => f.name + " v" + f.rev).join(", ")}
                </p>
              ))}
            </div>
          </details>
          <CheckBox
            label={t(
              "Inhalt und Auswirkungen geprüft",
              "I have reviewed the content and consequences",
            )}
            value={agreed}
            onChange={agree}
          />
          <div className="formbuttons">
            <button onClick={h.close}>{t("Abbrechen", "Cancel")}</button>
            <Action
              className={d.name === "remove" ? "danger" : "primary"}
              disabled={!agreed || (d.name === "share" && !dest)}
              onRun={send}
            >
              {titles[d.name]}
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
  const list = useData<List>("items?kind=file");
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
            const body = { kind, name, meta, local, rev: o?.rev };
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
              value={meta.knowledge}
              onChange={(v) => f("knowledge", v)}
            />
            <small>
              {t(
                "Im Projekt wird kein persönliches Gedächtnis verwendet.",
                "Personal memory is excluded in project chats.",
              )}
            </small>
          </>
        ) : (
          <>
            <h3>{t("Referenzdateien", "Reference files")}</h3>
            <Multi
              items={list.data?.items || []}
              value={meta.files.map((x: Ref) => x.id)}
              change={(ids) =>
                f(
                  "files",
                  ids.map((id) => ({
                    id,
                    rev: list.data?.items.find((i) => i.id === id)?.rev,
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
function References({ type }: { type: string }) {
  const h = useHub(),
    [tab, show] = useState(
      type === "/"
        ? "template"
        : type === "collection"
          ? "collection"
          : "assistant",
    );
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
    m = d.model;
  const available = m.effectiveLimits || m;
  const [noPersonal, privacy] = useState<boolean>(!!d.params.noPersonal);
  const [values, set] = useState<Obj>(d.params.settings || {}),
    [out, change] = useState(d.params.output || "");
  return (
    <Modal title={t("Modellparameter", "Model parameters")} close={h.close}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          d.options({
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
          {available.context.toLocaleString(lang)}{" "}
          {m.separateLimits && !m.documentedLimits?.context && !m.runtime
            ? t("Planungsgrenze", "Planning ceiling")
            : t("Kontext", "context")}{" "}
          / {available.output.toLocaleString(lang)} {t("Ausgabe", "output")}
        </small>
        <Field label={t("Ausgabelimit", "Output limit")}>
          <input
            value={out}
            placeholder={
              t("Automatisch", "Automatic") +
              " · " +
              available.output.toLocaleString(lang)
            }
            type="number"
            min={1}
            max={available.output}
            onChange={(e) => change(e.target.value)}
          />
        </Field>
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
        {Object.keys(m.params).length > 0 && (
          <JsonField
            label={t("Abweichende Werte", "Overrides")}
            hint={JSON.stringify(m.params)}
            value={values}
            update={set}
          />
        )}
        <button className="primary">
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
        {Object.entries({
          "Ctrl / Cmd K": t("Suchen", "Search"),
          "Ctrl / Cmd ⇧ O": t("Neuer Chat", "New chat"),
          "Ctrl / Cmd /": t("Tastenkürzel", "Shortcuts"),
          Enter: t("Senden", "Send"),
          "⇧ Enter": t("Neue Zeile", "New line"),
          "@": t("Referenz einfügen", "Insert reference"),
          "/": t("Vorlagen", "Templates"),
          Esc: t("Schließen", "Close"),
          F2: t("Zelle bearbeiten", "Edit cell"),
        }).map(([key, v]) => (
          <div className="entry" key={key}>
            <span className="grow">{v}</span>
            <kbd className="kbd">{key}</kbd>
          </div>
        ))}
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
              </span>
              {x.kind === "memory" && (
                <button onClick={() => h.open("memory", { focus: x.id })}>
                  {t("Eintrag ansehen", "View memory")}
                </button>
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
