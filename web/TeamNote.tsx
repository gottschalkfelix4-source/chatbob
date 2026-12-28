import { useState } from "react";
import { ArrowLeft, ArrowRight, History, Save } from "lucide-react";
import { ApiError, date, invalidate, put, t, useData } from "./api";
import { Action, Busy, Icon, Issue, Modal } from "./ui";
import { useTeamDraft } from "./teamDraft";

type Note = { rev: number; text: string; author?: string; changed?: number };
type Editing = { base: number; value: string };

export default function TeamNote({
  path,
  version,
  editable,
  author,
  close,
}: {
  path: string;
  version: number;
  editable: boolean;
  author: (id: string) => string;
  close: () => void;
}) {
  const [edit, write] = useState<Editing>(),
    [history, show] = useState<number>(),
    [pending, save] = useState(false);
  const route = path + "/note";
  const rev = history ?? version;
  const query = useData<Note>(route + (rev ? "?rev=" + rev : ""));
  const note = query.data;
  const draft = edit?.value ?? note?.text ?? "";
  const stale = !!edit && !!note && edit.base !== note.rev;
  const dirty = !!edit && (!note || draft !== note.text);
  useTeamDraft(dirty && !pending);
  function discard() {
    return (
      !dirty ||
      window.confirm(
        t("Ungesicherte Fassung verwerfen?", "Discard unsaved edits?"),
      )
    );
  }
  return (
    <Modal
      title={t("Projektnotiz", "Project note")}
      close={() => {
        if (!pending && discard()) close();
      }}
    >
      <div className="stack teamNote">
        <small>
          {t(
            "Gemeinsam in allen Gruppenchats dieses Projekts. Die Notiz wird der KI nicht mitgesendet.",
            "Shared across this project’s group chats. The note stays out of AI requests.",
          )}
        </small>
        {query.error ? (
          <Issue error={query.error} retry={() => void query.refetch()} />
        ) : !note ? (
          <Busy />
        ) : (
          <>
            <div className="row">
              <strong>
                {note.rev
                  ? t("Version ", "Version ") + note.rev
                  : t("Erste Fassung", "First draft")}
              </strong>
              <small className="grow ellipsis">
                {note.author
                  ? author(note.author)
                  : note.rev
                    ? t("Entfernt", "Removed")
                    : ""}{" "}
                {note.changed ? " · " + date(note.changed) : ""}
              </small>
              {version > 1 && (
                <>
                  <Icon
                    label={t("Ältere Fassung", "Older version")}
                    disabled={pending || dirty || rev <= 1}
                    onClick={() => {
                      write(undefined);
                      show(rev - 1);
                    }}
                  >
                    <ArrowLeft />
                  </Icon>
                  <Icon
                    label={t("Neuere Fassung", "Newer version")}
                    disabled={pending || dirty || rev >= version}
                    onClick={() =>
                      show(rev + 1 === version ? undefined : rev + 1)
                    }
                  >
                    <ArrowRight />
                  </Icon>
                </>
              )}
            </div>
            {history !== undefined || !editable ? (
              <>
                <div className="teamNoteText">
                  {note.text || t("Noch keine Notiz", "No note yet")}
                </div>
                {history !== undefined && (
                  <button onClick={() => show(undefined)}>
                    <History />
                    {t("Aktuelle Fassung", "Current version")}
                  </button>
                )}
              </>
            ) : (
              <>
                {stale && (
                  <>
                    <strong role="alert">
                      {t("Inzwischen gespeichert", "Saved in the meantime")}
                    </strong>
                    <div className="teamNoteText">
                      {note.text || t("Leere Fassung", "Empty version")}
                    </div>
                    <div className="row">
                      <button
                        disabled={pending}
                        onClick={() => {
                          if (discard()) write(undefined);
                        }}
                      >
                        {t("Neuere Fassung laden", "Load latest version")}
                      </button>
                      <button
                        disabled={pending}
                        onClick={() => write({ base: note.rev, value: draft })}
                      >
                        {t(
                          "Meine Fassung weiterbearbeiten",
                          "Keep editing my draft",
                        )}
                      </button>
                    </div>
                  </>
                )}
                <label>
                  {t("Meine Fassung", "My draft")}
                  <textarea
                    maxLength={24000}
                    rows={7}
                    disabled={pending}
                    value={draft}
                    onChange={(e) =>
                      write({
                        base: edit?.base ?? note.rev,
                        value: e.target.value,
                      })
                    }
                  />
                </label>
                <Action
                  className="primary"
                  disabled={!dirty || stale}
                  onRun={async () => {
                    if (!edit || stale) return;
                    save(true);
                    try {
                      await put(route, { base: edit.base, text: draft });
                      await invalidate(path);
                      close();
                    } catch (err) {
                      if (err instanceof ApiError && err.status === 409)
                        await invalidate(path);
                      throw err;
                    } finally {
                      save(false);
                    }
                  }}
                >
                  <Save />
                  {t("Version speichern", "Save version")}
                </Action>
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
