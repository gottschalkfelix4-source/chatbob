export type FieldKind =
  "text" | "number" | "date" | "period" | "file" | "choice" | "multiline";
export type InputSpec = {
  key: string;
  name: string;
  type: FieldKind;
  options: string[];
};
export type Settings = {
  mode?: string;
  tone?: string;
  audience?: string;
  length?: string;
  correction?: string;
};
type Translate = (de: string, en: string) => string;
const tokens = /\{\{([^{}]+)\}\}/g;

export function templateFields(text: string): InputSpec[] {
  const fields = new Map<string, InputSpec>();
  for (const match of text.matchAll(tokens)) {
    if (fields.has(match[0])) continue;
    const [label, definition = "text"] = match[1].split(":", 2);
    const [type, ...options] = definition.split("|").map((s) => s.trim());
    const choices = options.filter(Boolean);
    const known =
      ["text", "number", "date", "period", "file", "multiline"].includes(
        type,
      ) ||
      (type === "choice" && choices.length > 0);
    fields.set(match[0], {
      key: match[0],
      name: label.trim() || match[1],
      type: known ? (type as FieldKind) : "text",
      options: choices,
    });
  }
  return [...fields.values()];
}

export function previewTemplate(
  text: string,
  values: Map<string, string>,
  format: string | undefined,
  settings: Settings,
  t: Translate,
) {
  // One pass. A field value containing another placeholder is always literal text.
  const output = [text.replace(tokens, (key) => values.get(key) || key)];
  if (format?.trim())
    output.push(t("Ausgabeformat", "Output format") + " · " + format.trim());
  if (settings.mode === "learn")
    output.push(
      t(
        "Lernmodus. Frage nach dem Vorwissen. Gib zuerst einen kleinen Hinweis, dann eine Hilfestellung und eine Übung. Warte vor der Auflösung auf meinen Versuch.",
        "Learning mode. Ask about my current knowledge. Offer a small hint, then a scaffold and an exercise. Wait for my attempt before revealing the solution.",
      ),
    );
  if (settings.mode === "write") {
    output.push(t("Schreibauftrag", "Writing task"));
    for (const [name, value] of [
      [t("Ton", "Tone"), settings.tone],
      [t("Zielgruppe", "Audience"), settings.audience],
      [t("Länge", "Length"), settings.length],
      [t("Korrekturen", "Corrections"), settings.correction],
    ]) {
      if (value?.trim()) output.push(name + " · " + value.trim());
    }
  }
  return output.join("\n\n");
}
