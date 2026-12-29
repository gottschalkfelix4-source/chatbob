import { createContext, useContext } from "react";
import type { User, Item, Ref, Msg, Chat, Obj, Catalog, Boot } from "./api";
export interface Hub {
  user: User;
  boot: Boot;
  catalog: Catalog;
  catalogReady: boolean;
  catalogError?: Error;
  can: (k: string) => boolean;
  page: string;
  go: (page: string) => void;
  chats: Item[];
  projects: Item[];
  project?: Item;
  chat?: Chat;
  cid?: string;
  leaf?: string;
  select: (id: string, leaf?: string, anchor?: string) => void;
  anchor?: { id: string };
  fresh: (project?: string) => boolean | void;
  branch: (id?: string) => void;
  started: (id: string, tip: string) => void;
  liveId?: string;
  watchDraft: (m: Msg) => void;
  model: string;
  models: string[];
  choose: (ids: string[]) => void;
  dialog?: Obj;
  open: (name: string, opts?: Obj) => void;
  close: () => void;
  logout: () => void;
  docs: Ref[];
  doc?: Ref;
  show: (file: Ref) => void;
  hide: (id?: string) => void;
  attach: (file: Ref, edit?: boolean, prompt?: string) => void;
  insert: (text: string) => void;
  assistant?: Item;
  setAssistant: (item?: Item) => void;
  collection?: Item;
  setCollection: (item?: Item) => void;
  temp: boolean;
  setTemp: (t: boolean) => void;
  local: boolean;
  setLocal: (t: boolean) => void;
  showNav: () => void;
  collapsed: boolean;
  mobile: boolean;
  docView: boolean;
  setDocView: (b: boolean) => void;
}
export const Context = createContext<Hub>(null!);
export const useHub = () => useContext(Context);
export function lineage(msgs: Msg[], leaf?: string) {
  const map = new Map(msgs.map((m) => [m.id, m])),
    ids = new Set<string>(),
    out: Msg[] = [];
  let x = leaf && map.get(leaf);
  while (x && !ids.has(x.id)) {
    ids.add(x.id);
    out.push(x);
    x = x.parent && map.get(x.parent);
  }
  return out.reverse();
}
type Branch = { siblings: readonly string[]; idx: number };
// Every stream update and reconnect replaces the list. Keep only the IDs
// and their order for that exact list, released with the query data.
const branches = new WeakMap<readonly Msg[], Map<string, Branch>>();
export function siblingsFor(msgs: readonly Msg[], current: Msg): Branch {
  let members = branches.get(msgs);
  if (!members) {
    members = new Map<string, Branch>();
    const groups = new Map<string, Map<Msg["parent"], string[]>>();
    for (const { id, parent, role } of msgs) {
      let byParent = groups.get(role);
      if (!byParent) groups.set(role, (byParent = new Map()));
      let siblings = byParent.get(parent);
      if (!siblings) byParent.set(parent, (siblings = []));
      members.set(id, { siblings, idx: siblings.length });
      siblings.push(id);
    }
    branches.set(msgs, members);
  }
  return members.get(current.id) ?? { siblings: [current.id], idx: 0 };
}
export function descend(msgs: readonly Msg[], root: string) {
  const latest = new Map<string, string>();
  for (const { id, parent } of msgs) if (parent) latest.set(parent, id);
  const seen = new Set([root]);
  let id = root;
  for (;;) {
    const next = latest.get(id);
    if (!next || seen.has(next)) return id;
    seen.add(next);
    id = next;
  }
}
