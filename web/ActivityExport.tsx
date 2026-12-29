import { useEffect, useRef } from "react";
import { Download } from "lucide-react";
import { call, download, t } from "./api";
import { Action } from "./ui";

export default function ActivityExport({ owner }: { owner: string }) {
  const operation = useRef<AbortController | null>(null);
  useEffect(() => {
    const cancel = () => {
      operation.current?.abort();
      operation.current = null;
    };
    window.addEventListener("bob:exit", cancel);
    return () => {
      cancel();
      window.removeEventListener("bob:exit", cancel);
    };
  }, [owner]);
  return (
    <div className="stack tight">
      <Action
        onRun={async () => {
          if (
            !confirm(
              t(
                "Persönliche Aktivität als unverschlüsselte JSON-Datei auf diesem Gerät speichern?",
                "Save personal activity as an unencrypted JSON file on this device?",
              ),
            )
          )
            return;
          const task = new AbortController();
          operation.current = task;
          try {
            const data = await call<Blob>(
              "profile/activity",
              "POST",
              { owner, confirm: true },
              task.signal,
              true,
            );
            if (!task.signal.aborted && operation.current === task)
              download(data, "Chatbob-activity.json");
          } catch (error) {
            if (!task.signal.aborted) throw error;
          } finally {
            if (operation.current === task) operation.current = null;
          }
        }}
      >
        <Download />
        {t("Meine Aktivität exportieren", "Export my activity")}
      </Action>
      <small>
        {t(
          "Eigener Verbrauch je UTC-Tag und Währung. Je nach Berechtigung auch Gedächtnisstatus, persönliche Aufgabenläufe und Zeitpunkte von Benachrichtigungen. Eine kürzlich bestätigte Anmeldung ist erforderlich.",
          "Your usage by UTC day and currency. Depending on permissions it also includes memory status, personal task runs and notification timestamps. Requires a recently confirmed sign-in.",
        )}
      </small>
    </div>
  );
}
