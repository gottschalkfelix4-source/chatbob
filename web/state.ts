import { createContext, useContext } from "react";
import type { User, Item, Ref, Msg, Chat, Obj, Catalog, Boot } from "./api";
export interface Hub {
  user: User;
  boot: Boot;
  catalog: Catalog;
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
  fresh: (project?: string) => void;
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
  attach: (file: Ref, edit?: boolean) => void;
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
export function descend(msgs: Msg[], root: string) {
  let id = root;
  for (let i = 0; i < msgs.length; i++) {
    const kids = msgs.filter((m) => m.parent === id);
    if (!kids.length) break;
    id = kids.at(-1)!.id;
  }
  return id;
}
