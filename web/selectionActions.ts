import { t, type Obj } from "./api";

export type SelectionAction = { label: string; text: string; edit: boolean };

// Keep the document reference separate from the prompt. No file value or
// formula is copied into the composer, and nothing sends on menu activation.
export function actionsFor(v: Obj, anchor: string): SelectionAction[] {
  const explain = {
    label: t("Auswahl erklären", "Explain selection"),
    text: t(
      "Erkläre mir die markierte Stelle kurz und verständlich.",
      "Explain the selection in plain language.",
    ),
    edit: false,
  };
  if (v.type === "sheet" || /\.v\d+$/.test(anchor)) {
    if (/!Diagramm \d+$/.test(anchor))
      return [
        {
          label: t("Diagramm erklären", "Explain chart"),
          text: t(
            "Erkläre das ausgewählte Diagramm und die wichtigsten Unterschiede.",
            "Explain the selected chart and the main differences.",
          ),
          edit: false,
        },
        {
          label: t("Titel präzisieren", "Clarify title"),
          text: t(
            "Gib dem ausgewählten Diagramm einen kurzen, aussagekräftigen Titel. Lass alle Daten unverändert.",
            "Give the chart a short, descriptive title. Keep all data unchanged.",
          ),
          edit: true,
        },
      ];
    const split = anchor.lastIndexOf("!");
    const sheet = v.sheets?.find((s: Obj) => s.name === anchor.slice(0, split));
    const cell = sheet?.cells[anchor.slice(split + 1)];
    if (cell?.type === "f")
      return [
        {
          label: t("Formel erklären", "Explain formula"),
          text: t(
            "Erkläre mir die markierte Formel, ihre Bezüge und das Ergebnis.",
            "Explain the selected formula, its references and its result.",
          ),
          edit: false,
        },
        {
          label: t("Formel korrigieren", "Correct formula"),
          text: t(
            "Korrigiere ausschließlich die markierte Formel. Erhalte die übrigen Formeln und Werte.",
            "Correct only the selected formula. Keep all other formulas and values unchanged.",
          ),
          edit: true,
        },
      ];
    return [
      explain,
      {
        label: t("Wert ändern", "Change value"),
        text: t("Ändere die markierte Auswahl auf ", "Set the selection to "),
        edit: true,
      },
      ...(v.type === "sheet"
        ? [
            {
              label: t("Werte vergleichen", "Compare values"),
              text: t(
                "Vergleiche die markierten Werte und erkläre die Unterschiede.",
                "Compare the selected values and explain the differences.",
              ),
              edit: false,
            },
          ]
        : []),
    ];
  }
  return [
    {
      label: t("Kürzen", "Shorten"),
      text: t(
        "Kürze die markierte Textstelle. Behalte die Kernaussage und alle Zahlen bei.",
        "Shorten the selected text. Keep the main point and every figure.",
      ),
      edit: true,
    },
    {
      label: t("Umformulieren", "Rephrase"),
      text: t(
        "Formuliere die markierte Textstelle klarer und direkter.",
        "Rewrite the selected text in clear, direct language.",
      ),
      edit: true,
    },
    {
      label: t("Rechtschreibung korrigieren", "Correct spelling"),
      text: t(
        "Korrigiere nur Rechtschreibung und Grammatik in der Auswahl.",
        "Correct only spelling and grammar in the selection.",
      ),
      edit: true,
    },
    explain,
  ];
}
