import { useState } from "react";
import { t, type Obj } from "./api";
import { themes } from "./ChangeReview";
import { Modal, Field } from "./ui";
import "./officeAppearance.css";

export function supportsDesign(ext: string, anchor: string) {
  if (ext === "xlsx") return /![A-Z]{1,3}\d+(?::[A-Z]{1,3}\d+)?$/.test(anchor);
  if (ext === "docx")
    return /^(?:P\d+|(?:P\d+|T\d+\.R\d+C\d+\.P\d+) · \d+–\d+)$/.test(anchor);
  return ext === "pptx" && /^S\d+\.\d+$/.test(anchor);
}

export default function OfficeDesign({
  area,
  ext,
  close,
  preview,
}: {
  area: string;
  ext: string;
  close: () => void;
  preview: (op: Obj) => void;
}) {
  const [scope, chooseScope] = useState(area);
  const [theme, choose] = useState("green");
  return (
    <Modal title={t("Gestaltung", "Formatting")} close={close}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          preview({
            op: "design",
            target: "@design",
            value: theme,
            ...(scope ? { scope } : {}),
          });
        }}
      >
        <Field label={t("Anwenden auf", "Apply to")}>
          <select value={scope} onChange={(e) => chooseScope(e.target.value)}>
            {area && (
              <option value={area}>
                {t("Auswahl", "Selection")} · {area}
              </option>
            )}
            <option value="">{t("Gesamte Datei", "Entire file")}</option>
          </select>
        </Field>
        <fieldset className="officeColors">
          <legend>{t("Farbschema", "Colour scheme")}</legend>
          {Object.entries(themes).map(([name, [de, en, color]]) => (
            <label key={name}>
              <input
                type="radio"
                name="palette"
                value={name}
                checked={theme === name}
                onChange={() => choose(name)}
              />
              <span aria-hidden="true" style={{ backgroundColor: color }} />
              {t(de, en)}
            </label>
          ))}
        </fieldset>
        <p>
          {scope && ext === "xlsx"
            ? t(
                "Nur ausgefüllte Zellen der Auswahl werden hervorgehoben. Formeln und Zahlenformate bleiben erhalten.",
                "Only populated cells in the selection are highlighted. Formulas and number formats stay intact.",
              )
            : scope
              ? t(
                  "Die Gestaltung gilt nur für die Auswahl. Der Text bleibt erhalten.",
                  "Only the selection is formatted. Its wording stays intact.",
                )
              : t(
                  "Chatbob gestaltet die gesamte Datei. Prüfe den Entwurf vor dem Speichern.",
                  "Chatbob formats the entire file. Review the draft before saving.",
                )}
        </p>
        <div className="formbuttons">
          <button type="button" onClick={close}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button type="submit" className="primary">
            {t("Vorschau erstellen", "Preview formatting")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
