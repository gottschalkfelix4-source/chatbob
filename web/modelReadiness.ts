import { t, type Obj } from "./api";

export function modelBlock(model: Obj, local = false) {
  if (local && model.external)
    return t("Nur lokales Modell zulässig", "Only local models allowed");
  if (model.wireOutput?.blocked)
    return t(
      "Ausgabefeld nicht unterstützt · Modellprofil prüfen",
      "Output field not supported · check the model profile",
    );
  if (model.caps?.text?.state === "unsupported")
    return t(
      "Textausgabe nicht unterstützt · Modellprofil prüfen",
      "Text output not supported · check the model profile",
    );
  return "";
}

export function modelHint(model: Obj) {
  if (model.catalogStatus === "partial")
    return t(
      "Frühere Grenzen oder Ausschlüsse aktiv",
      "Previous limits or exclusions in use",
    );
  if (model.catalogStatus === "missing")
    return t(
      "In letzter Liste nicht enthalten",
      "Missing from the latest list",
    );
  return "";
}

export function modelStatus(model: Obj, local = false) {
  return modelBlock(model, local) || modelHint(model);
}

export function earlierProbe(entry?: Obj, model?: Obj) {
  if (!entry?.exact) return false;
  return (
    !model ||
    (entry.modelRev !== undefined
      ? entry.modelRev !== model.rev
      : entry.at < model.updated) ||
    entry.at < model.created ||
    (!!entry.outputField && entry.outputField !== model.meta.wireOutput?.name)
  );
}
