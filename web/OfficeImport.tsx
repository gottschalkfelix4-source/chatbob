import { useRef, useState } from "react";
import { t, type Obj, type Ref, date } from "./api";
import { Action, KindIcon } from "./ui";
import { useOriginal, type ReplaceOriginal } from "./officeImportSlot";
import { useHub } from "./state";

export default function OfficeImport({
  file,
  obj,
  target,
  permitted,
  onImport,
}: {
  file: Ref;
  obj: Obj;
  target: string;
  permitted: boolean;
  onImport: (replace?: ReplaceOriginal) => Promise<void>;
}) {
  const { user } = useHub();
  const replace = useOriginal(user.id, file);
  const active = useRef(false);
  const [busy, wait] = useState(false);
  async function create(swap?: ReplaceOriginal) {
    if (active.current) return;
    active.current = true;
    wait(true);
    try {
      await onImport(swap);
    } finally {
      active.current = false;
      wait(false);
    }
  }
  const limits =
    target === "xlsx"
      ? t(
          "Prüfe Formeln, Datums- und Zahlenformate sowie Diagramme.",
          "Check formulas, date and number formats, and charts.",
        )
      : target === "docx"
        ? t(
            "Prüfe Seitenumbrüche, Schriften, Felder und Kopfzeilen.",
            "Check page breaks, fonts, fields and headers.",
          )
        : t(
            "Prüfe Positionen, Schriften, Animationen und Foliennotizen.",
            "Check object placement, fonts, animations and slide notes.",
          );
  return (
    <section className="empty">
      <KindIcon ext={target} />
      <h3>
        {obj.meta.ext.toUpperCase()} · v{file.rev} → {target.toUpperCase()}
      </h3>
      <p>
        {t(
          "Das Original bleibt unverändert. Chatbob erstellt eine separate Kopie mit dem lokalen Office-Dienst. Makros werden nicht unterstützt.",
          "The original stays unchanged. Chatbob creates a separate copy using the local Office service. Macros are not supported.",
        )}
      </p>
      <p>{limits}</p>
      <p>
        {obj.expires
          ? t("Temporäre Kopie bis ", "Temporary copy until ") +
            date(obj.expires)
          : obj.project
            ? t(
                "Die Kopie wird im selben Projekt für dessen Mitglieder sichtbar.",
                "Members of the same project will see the copy.",
              )
            : t(
                "Die Kopie kommt in deine persönliche Bibliothek.",
                "The copy goes to your personal library.",
              )}
        {!!obj.local &&
          t(" Nur lokale Verarbeitung.", " Local processing only.")}
      </p>
      {obj.rev !== file.rev ? (
        <p>
          {t(
            "Zum Import die aktuelle Version öffnen.",
            "Open the current version to import.",
          )}
        </p>
      ) : permitted ? (
        <div className="stack">
          {replace && (
            <Action
              className="primary"
              disabled={busy}
              onRun={() => create(replace)}
            >
              {t(
                "Importieren und Anhang ersetzen",
                "Import and replace attachment",
              )}
            </Action>
          )}
          <Action disabled={busy} onRun={() => create()}>
            {t("Als Kopie importieren", "Import a copy")} ·{" "}
            {target.toUpperCase()}
          </Action>
        </div>
      ) : (
        <p>
          {t(
            "Für den Import brauchst du Nutzungs-, Download-, Upload-, Export- und Office-Rechte sowie Schreibzugriff auf das Ziel.",
            "Import requires use, download, upload, export, Office and destination write access.",
          )}
        </p>
      )}
    </section>
  );
}
