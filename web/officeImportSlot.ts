import { useSyncExternalStore } from "react";
import type { Ref, Item } from "./api";

export type ReplaceOriginal = (copy: Item) => boolean;
const bindings = new Map<string, ReplaceOriginal>();
const subscribers = new Set<() => void>();
function subscribe(notify: () => void) {
  subscribers.add(notify);
  return () => {
    subscribers.delete(notify);
  };
}
function key(actor: string, file: Ref) {
  return JSON.stringify([actor, file.id, file.rev]);
}

// Only the mounted composer can offer a binding. Invalidating the draft, scope,
// user or exact attachment also invalidates a conversion that is still in flight.
export function bindOriginals(
  actor: string,
  files: Ref[],
  apply: (source: Ref, copy: Item) => boolean,
) {
  const registered = new Map<string, ReplaceOriginal>();
  for (const file of files) {
    if (
      file.anchor ||
      file.source ||
      !/\.(?:odt|ods|odp|doc|xls|ppt)$/i.test(file.name)
    )
      continue;
    const id = key(actor, file);
    const submit: ReplaceOriginal = (copy) => {
      if (
        bindings.get(id) !== submit ||
        copy.id === file.id ||
        copy.owner !== actor ||
        copy.meta?.origin !== "conversion" ||
        copy.meta?.conversion?.rev !== file.rev ||
        copy.meta?.conversion?.from !==
          file.name.split(".").at(-1)?.toLowerCase()
      )
        return false;
      return apply(file, copy);
    };
    registered.set(id, submit);
    bindings.set(id, submit);
  }
  if (!registered.size) return;
  subscribers.forEach((fn) => fn());
  return () => {
    for (const [id, submit] of registered)
      if (bindings.get(id) === submit) bindings.delete(id);
    subscribers.forEach((fn) => fn());
  };
}

export function useOriginal(actor: string, file: Ref) {
  return useSyncExternalStore(subscribe, () => bindings.get(key(actor, file)));
}

// Pin the originating composer at the start of a manual save. Resolving a
// delayed request must never replace a file in a different branch or draft.
const saves = new Map<string, ReplaceOriginal>();

export function bindSave(
  actor: string,
  active: Ref | undefined,
  files: Ref[],
  apply: (source: Ref, saved: Item) => boolean,
) {
  if (!active || active.source || active.proposal) return;
  const source = files.find(
    (f) =>
      f.id === active.id &&
      f.rev === active.rev &&
      !f.anchor &&
      !f.source &&
      !f.proposal,
  );
  if (!source) return;
  const id = key(actor, source);
  const submit: ReplaceOriginal = (saved) =>
    saves.get(id) === submit &&
    saved.id === source.id &&
    saved.rev === source.rev + 1 &&
    saved.kind === "file" &&
    saved.actions?.includes("use") === true &&
    apply(source, saved);
  saves.set(id, submit);
  return () => {
    if (saves.get(id) === submit) saves.delete(id);
  };
}

export function pendingSave(actor: string, file: Ref) {
  if (!file.source && !file.proposal) return saves.get(key(actor, file));
}
