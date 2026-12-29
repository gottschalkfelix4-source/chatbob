import { useQuery } from "@tanstack/react-query";
import {
  CheckCircle2,
  CirclePause,
  Files,
  FileText,
  LibraryBig,
  ShieldAlert,
} from "lucide-react";
import {
  type Item,
  type Msg,
  type Obj,
  type Ref,
  call,
  t,
  readableState,
} from "./api";
import { useDeniedFiles } from "./FileAccess";
import { useHub } from "./state";
import { outputFiles } from "./GeneratedFile";
import { duration } from "./AnswerActivity";

// A saved activity log is not a lasting capability to display a filename.
// Read the same small, actor-bound endpoint used by the document viewer.
function Version({ file, source }: { file: Ref; source: boolean }) {
  const h = useHub();
  const actor = h.user.id;
  const denied = useDeniedFiles(actor, file);
  const path =
    "files/" +
    file.id +
    "/access?rev=" +
    file.rev +
    "&actor=" +
    encodeURIComponent(actor);
  const q = useQuery<Item>({
    queryKey: [path],
    queryFn: ({ signal }) => call<Item>(path, "GET", undefined, signal),
    gcTime: 0,
    staleTime: 0,
    refetchOnMount: "always",
    refetchInterval: 5000,
    retry: false,
  });
  const current = q.isFetchedAfterMount && !q.error ? q.data : undefined;
  if (q.isLoading) return <small>{t("Prüfe Datei …", "Checking file…")}</small>;
  if (
    !current ||
    current.id !== file.id ||
    current.rev < file.rev ||
    !current.actions?.includes("view") ||
    denied(file)
  )
    return <small>{t("Datei nicht verfügbar", "File unavailable")}</small>;
  const name = current.name;
  return (
    <button
      type="button"
      className="activityFile"
      onClick={() => h.show({ id: file.id, rev: file.rev, name, source })}
    >
      <FileText aria-hidden="true" />
      <span>{name}</span>
      <b>v{file.rev}</b>
    </button>
  );
}

function usedFiles(meta: Obj): Ref[] {
  const refs = new Map<string, Ref>();
  if (Array.isArray(meta.context))
    for (const f of meta.context) {
      if (
        f?.kind === "file" &&
        !f.blocked &&
        typeof f.id === "string" &&
        /^[a-z0-9_-]{1,80}$/iu.test(f.id) &&
        Number.isSafeInteger(f.rev) &&
        f.rev > 0
      )
        refs.set(f.id + ":" + f.rev, { id: f.id, rev: f.rev, name: "" });
    }
  return Array.from(refs.values());
}

export function ActivityFacts({ m }: { m: Msg }) {
  const h = useHub();
  const { meta, state } = m;
  const inputs = usedFiles(meta),
    outputs = outputFiles(m);
  const sources = Array.isArray(meta.sources) ? meta.sources.length : 0;
  const unavailable = Array.isArray(meta.failed) ? meta.failed.length : 0;
  const live = state === "waiting" || state === "running";
  const Result =
    state === "done"
      ? CheckCircle2
      : state === "stopped"
        ? CirclePause
        : ShieldAlert;
  const outcome =
    meta.proposal && !meta.proposalState && state === "done"
      ? t("Vorschlag zur Prüfung bereit", "Proposal ready for review")
      : readableState(state);
  return (
    <div className="activityFacts">
      {!live && (
        <div className="activityOutcome" data-state={state}>
          <Result aria-hidden="true" />
          <strong>{outcome}</strong>
          {Number.isSafeInteger(meta.first) && meta.first >= 0 && (
            <span>
              {t("Erste Ausgabe nach ", "First output after ") +
                duration(meta.first)}
            </span>
          )}
        </div>
      )}
      {sources > 0 && (
        <button
          type="button"
          className="activitySources"
          onClick={() => h.open("sources", { m, index: -1 })}
        >
          <LibraryBig aria-hidden="true" />
          {t("Belege öffnen", "Open evidence")} · {sources}
        </button>
      )}
      {unavailable > 0 && (
        <span>
          {t("Nicht erreichbare Quellen", "Unavailable sources")} ·{" "}
          {unavailable}
        </span>
      )}
      {[inputs, outputs].map(
        (files, i) =>
          files.length > 0 && (
            <div className="activityFiles" key={i}>
              <span>
                <Files aria-hidden="true" />
                {i === 0
                  ? t("Verwendete Dateien", "Files used")
                  : t("Erstellte Dateien", "Created files")}{" "}
                · {files.length}
              </span>
              {files.slice(0, 8).map((f) => (
                <Version key={f.id + ":" + f.rev} file={f} source={i === 0} />
              ))}
              {files.length > 8 && (
                <small>
                  {t(
                    "Weitere Dateien im verwendeten Kontext.",
                    "Additional files in the context details.",
                  )}
                </small>
              )}
            </div>
          ),
      )}
    </div>
  );
}
