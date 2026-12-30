import { QueryClient, useQuery } from "@tanstack/react-query";
import { displayError } from "./errorMessages";
import { reconcileChat } from "./messageStream";
export type Obj = Record<string, any>;
export interface User {
  id: string;
  name: string;
  email: string;
  role: string;
  state: string;
  rights: string[];
  prefs: Obj;
  defaults: Obj;
  groups: Obj[];
  mfa: boolean;
}
export interface Boot {
  user?: User;
  setup: boolean;
  registration: string;
  name: string;
  version: string;
  office: boolean;
  oidc: boolean;
}
export interface Ref {
  id: string;
  name: string;
  rev: number;
  anchor?: string;
  source?: boolean;
  ext?: string;
  proposal?: string;
  gridProposal?: boolean;
  comparedRev?: number;
}
export interface Item extends Obj {
  id: string;
  kind: string;
  name: string;
  owner: string;
  meta: Obj;
  rev: number;
  updated: number;
  project?: string;
  expires?: number;
  local: boolean;
}
export interface Model extends Obj {
  id: string;
  name: string;
  provider: string;
  exact: string;
  external: boolean;
  caps: Obj;
  context: number;
  output: number;
  target: string;
  connectionRev: number;
  rev: number;
}
export function acceptsImages(model?: Model) {
  return (
    model?.protocol === "chat" &&
    ["tested", "manual", "reported", "documented"].includes(
      (model.caps.vision ?? model.documentedCaps?.vision)?.state,
    )
  );
}
export interface Catalog {
  models: Model[];
  services: Obj;
}
export interface Msg {
  id: string;
  chat: string;
  parent?: string;
  owner: string;
  role: string;
  text: string;
  model: string;
  state: string;
  meta: Obj;
  created: number;
  seq: number;
}
export interface Chat extends Item {
  messages: Msg[];
  editable: boolean;
}
export interface List {
  items: Item[];
  count: number;
}

export let lang = "de";
// Numbers and dates are a profile preference independent of the UI language.
export let region = "de-DE";
let dateZone: string | undefined;
export function locale(code: string, prefs?: Obj) {
  lang = code;
  document.documentElement.lang = lang;
  region = prefs?.locale || (lang === "en" ? "en-US" : "de-DE");
  dateZone = prefs?.zone;
}
export function decimalMark() {
  return (1.5).toLocaleString(region).includes(",") ? "," : ".";
}
export const t = (de: string, en: string) => (lang === "en" ? en : de);
export function timeOfDay(v: number) {
  try {
    return new Date(v).toLocaleTimeString(region, {
      timeStyle: "short",
      timeZone: dateZone,
    });
  } catch {
    return new Date(v).toLocaleTimeString(lang, { timeStyle: "short" });
  }
}
export function date(v: number, zone?: string) {
  if (!v) return "–";
  try {
    return new Date(v).toLocaleString(region, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: zone || dateZone,
    });
  } catch {
    return new Date(v).toLocaleString(lang);
  }
}
export function size(v: number) {
  if (v < 1024) return v + " B";
  const mb = v >= 1048576;
  const value = v / (mb ? 1048576 : 1024);
  return (
    value.toLocaleString(region, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }) + (mb ? " MB" : " KB")
  );
}
export function id() {
  return (
    crypto.randomUUID?.() ||
    Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-")
  );
}
export const base = new URL("./api/", document.baseURI).href;
export const url = (path: string) => base + path.replace(/^\//, "");
export const cache = new QueryClient({
  defaultOptions: {
    queries: { retry: false, staleTime: 10000, refetchOnWindowFocus: true },
  },
});
export function invalidate(...paths: string[]) {
  return cache.invalidateQueries({
    predicate: (q) =>
      !paths.length || paths.some((k) => String(q.queryKey[0]).startsWith(k)),
  });
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public detail: string,
    public meter?: string,
    public limitUntil?: number,
    public limitCurrency?: string,
  ) {
    super(displayError(detail, lang));
  }
}
export function notify(message: string, kind = "error") {
  window.dispatchEvent(
    new CustomEvent("bob:toast", { detail: { message, kind } }),
  );
}
export function fail(error: unknown) {
  if ((error as Error).name !== "AbortError")
    notify((error as Error).message || String(error));
}
export const good = (s: string) => notify(s, "ok");
export const undoable = (message: string, undo: () => Promise<unknown>) =>
  window.dispatchEvent(
    new CustomEvent("bob:toast", { detail: { message, kind: "ok", undo } }),
  );
export function run(work: () => Promise<unknown>) {
  void work().catch(fail);
}

export async function call<T = any>(
  path: string,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
  raw = false,
  ifMatch?: string,
): Promise<T> {
  const form = body instanceof FormData;
  const r = await fetch(url(path), {
    method,
    body: body === undefined ? undefined : form ? body : JSON.stringify(body),
    headers: {
      "X-Chatbob": "1",
      ...(ifMatch ? { "If-Match": '"' + ifMatch + '"' } : {}),
      ...(!form && body !== undefined
        ? { "Content-Type": "application/json" }
        : {}),
    },
    cache: "no-store",
    signal,
  });
  if (!r.ok) {
    if (r.status === 401 && !["login", "confirm", "setup"].includes(path))
      window.dispatchEvent(new Event("bob:exit"));
    let message = String(
      (await r.json().catch(() => ({}))).detail || r.statusText,
    );
    const support = r.headers.get("X-Support-Code");
    if (
      r.status >= 500 &&
      support &&
      /^[0-9a-f]{12}$/.test(support) &&
      !message.includes(support)
    )
      message += " · " + support;
    if (r.status === 428 && message.includes("Anmeldung erneut"))
      window.dispatchEvent(new Event("bob:confirm"));
    throw new ApiError(
      r.status,
      message,
      r.headers.get("X-Chatbob-Limit") || undefined,
      Number(r.headers.get("X-Chatbob-Limit-Until")) || undefined,
      r.headers.get("X-Chatbob-Limit-Currency") || undefined,
    );
  }
  return raw
    ? ((await r.blob()) as T)
    : r.status === 204
      ? (undefined as T)
      : r.json();
}
export const post = <T = any>(p: string, b: unknown = {}) =>
  call<T>(p, "POST", b);
export const put = <T = any>(p: string, b: unknown = {}) =>
  call<T>(p, "PUT", b);
export const patch = <T = any>(p: string, b: unknown = {}) =>
  call<T>(p, "PATCH", b);
export const del = (p: string) => call(p, "DELETE");
export async function readChat(path: string, signal: AbortSignal) {
  const key = [path];
  const before = cache.getQueryData<Chat>(key);
  const snapshot = await call<Chat>(path, "GET", undefined, signal);
  return reconcileChat(snapshot, before, cache.getQueryData<Chat>(key));
}
export function useChat(id: string | undefined) {
  const path = id ? "chats/" + id : "";
  return useQuery<Chat, Error>({
    queryKey: [path],
    queryFn: ({ signal }) => readChat(path, signal),
    enabled: !!id,
    refetchInterval: 30000,
  });
}
export function useData<T = any>(path: string, interval?: number) {
  return useQuery<T, Error>({
    queryKey: [path],
    queryFn: ({ signal }) => call<T>(path, "GET", undefined, signal),
    enabled: !!path,
    refetchInterval: interval || false,
  });
}
export function download(data: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(data);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
export async function save(path: string, name: string) {
  download(await call<Blob>(path, "GET", undefined, undefined, true), name);
}
export function saveText(text: string, name: string) {
  download(new Blob([text], { type: "text/plain;charset=utf-8" }), name);
}
export function readableState(s: string) {
  return (
    (
      {
        running: t("Antwort läuft", "Responding"),
        waiting: t("Wartet", "Waiting"),
        done: t("Fertig", "Done"),
        failed: t("Fehlgeschlagen", "Failed"),
        interrupted: t("Unterbrochen", "Interrupted"),
        stopped: t("Gestoppt", "Stopped"),
        restricted: t("Zugriff entzogen", "Access revoked"),
        active: t("Aktiv", "Active"),
        pending: t("Ausstehend", "Pending"),
        archived: t("Archiviert", "Archived"),
        blocked: t("Gesperrt", "Blocked"),
        paused: t("Pausiert", "Paused"),
        scheduled: t("Geplant", "Scheduled"),
        sent: t("Übergeben", "Handed off"),
        runningTask: t("Läuft", "Running"),
      } as Obj
    )[s] || s
  );
}
