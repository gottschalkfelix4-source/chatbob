import { useState } from "react";
import { Users } from "lucide-react";
import { type Chat, type Item, id, invalidate, post, t } from "./api";
import { Action, Modal } from "./ui";
import { useHub } from "./state";

export function StartTeam({ project }: { project: Item }) {
  const h = useHub(),
    [name, set] = useState(""),
    [token, show] = useState("");
  return (
    <>
      <button
        onClick={() => {
          set("");
          show(id());
        }}
      >
        <Users /> {t("Gruppenchat starten", "Start group chat")}
      </button>
      {token && (
        <Modal
          title={t("Neuer Gruppenchat", "New group chat")}
          close={() => show("")}
        >
          <div className="stack">
            <p>{project.name}</p>
            <small>
              {t(
                "Alle Personen mit Zugriff auf das Projekt können mitlesen. Gruppenbeiträge bleiben unverändert. Die KI antwortet nur auf @KI.",
                "Everyone with project access can read along. Posts cannot be edited. The AI answers only when mentioned with @AI.",
              )}
            </small>
            <label>
              {t("Name des Gruppenchats", "Group chat name")}
              <input
                value={name}
                onChange={(e) => set(e.target.value)}
                maxLength={120}
              />
            </label>
            <Action
              className="primary"
              disabled={!name.trim()}
              onRun={async () => {
                const room = await post<Chat>(
                  "projects/" + project.id + "/team",
                  { name: name.trim(), request: token },
                );
                show("");
                h.select(room.id);
                await invalidate("items");
              }}
            >
              {t("Gruppenchat erstellen", "Create group chat")}
            </Action>
          </div>
        </Modal>
      )}
    </>
  );
}
