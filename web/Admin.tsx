import { useRef, useState } from "react";
import {
  Plus,
  Pencil,
  Trash2,
  Mail,
  KeyRound,
  LogOut,
  UserRound,
  UserPlus,
  Shield,
  Check,
  Lock,
} from "lucide-react";
import { useHub } from "./state";
import {
  ApiError,
  type Obj,
  call,
  invalidate,
  post,
  patch,
  del,
  t,
  good,
  run,
  useData,
  readableState,
  date,
} from "./api";
import {
  Action,
  Drop,
  Icon,
  Modal,
  CheckBox,
  Field,
  Find,
  Busy,
  Issue,
} from "./ui";
import { Connections, Services, Limits, Multi } from "./Connections";
import Operations, { QuotaView } from "./Operations";
import SettingsFinder from "./SettingsFinder";
import { Page } from "./Page";
import Backup from "./Backup";
import Retention, { retentionDays, removalWarning } from "./Retention";
import Accounts from "./Accounts";
import OidcAdmin from "./Oidc";
export const featureLabels = (): Obj => ({
  chat: t("Chat und Modelle", "Chat and models"),
  personal: t("Eigene Endpunkte", "Personal connections"),
  web: t("Websuche", "Web search"),
  research: t("Recherche", "Research"),
  tools: t("Werkzeuge", "Tools"),
  code: "Code",
  upload: "Upload",
  office: "Office",
  voice: t("Sprache", "Voice"),
  media: t("Medien", "Media"),
  knowledge: t("Wissen", "Knowledge"),
  memory: t("Gedächtnis", "Memory"),
  tasks: t("Aufgaben", "Tasks"),
  share: t("Teilen", "Sharing"),
  public: t("Öffentliche Links", "Public links"),
  api: "API",
  export: "Export",
  delete: t("Löschen", "Delete"),
});
function grantPath(entries: Obj[]) {
  return entries
    .map((item) => {
      if (item.kind === "admin") return t("Administrator", "Administrator");
      if (item.kind === "direct") return t("Direkte Freigabe", "Direct grant");
      if (item.kind === "workspace") return t("Arbeitsbereich", "Workspace");
      return t("Gruppe", "Group") + " " + item.path.join(" → ");
    })
    .join(", ");
}

function RightsDelta({ before, after }: { before: Obj; after: Obj }) {
  const changes = (one: Obj, other: Obj) => [
    ...Object.keys(one.rights)
      .filter((k) => !(k in other.rights))
      .map((k) => featureLabels()[k]),
    ...one.models
      .filter((m: Obj) => !other.models.some((x: Obj) => x.id === m.id))
      .map((m: Obj) => m.name + " · " + m.connectionName),
  ];
  const added = changes(after, before),
    removed = changes(before, after);
  const label = (view: Obj) =>
    view.models.find((m: Obj) => m.id === view.defaults.model)?.name ||
    t("Keine Vorgabe", "None");
  return (
    <section role="status" className="stack tight">
      {!!added.length && (
        <p>
          <b>{t("Neu verfügbar", "Added")}</b> · {added.join(", ")}
        </p>
      )}
      {!!removed.length && (
        <p>
          <b>{t("Entfällt", "Removed")}</b> · {removed.join(", ")}
        </p>
      )}
      {before.defaults.model !== after.defaults.model && (
        <p>
          {t("Gruppenstandard", "Group default")} · {label(before)} →{" "}
          {label(after)}
        </p>
      )}
      {!added.length &&
        !removed.length &&
        before.defaults.model === after.defaults.model && (
          <small>
            {t(
              "Funktionsrechte und verfügbare Modelle bleiben unverändert.",
              "Feature access and available models are unchanged.",
            )}
          </small>
        )}
    </section>
  );
}

function Rights({ data }: { data: Obj }) {
  const preferred = data.models.find((m: Obj) => m.id === data.defaults?.model);
  return (
    <div className="rights">
      <div>
        <span>{t("Wirksame Gruppenvorgabe", "Effective group default")}</span>
        <span>
          {preferred?.name ||
            t("Kein freigegebenes Gruppenmodell", "No available group model")}
        </span>
      </div>
      {Object.entries(data.rights).map(([k, v]: [string, any]) => (
        <div key={k}>
          <span>{featureLabels()[k]}</span>
          <span>{v.join(", ")}</span>
        </div>
      ))}
      {data.models.map((m: Obj) => (
        <div key={m.id}>
          <div className="stack tight">
            <b>{m.name}</b>
            <small>
              {m.connectionName} ·{" "}
              {m.external ? t("Extern", "External") : t("Lokal", "Local")}
            </small>
          </div>
          <details>
            <summary>{m.via.join(", ")}</summary>
            <div className="stack tight">
              <span>
                {t("Modell", "Model")} · {grantPath(m.modelPath)}
              </span>
              <span>
                {t("Verbindung", "Connection")} · {grantPath(m.connectionPath)}
              </span>
              {m.external && (
                <small>
                  {t(
                    "In lokalen Projekten gesperrt.",
                    "Blocked in local-only projects.",
                  )}
                </small>
              )}
            </div>
          </details>
        </div>
      ))}
    </div>
  );
}
async function reviewChange<T>(request: Promise<T>) {
  try {
    return await request;
  } catch (error) {
    if (error instanceof ApiError && [409, 412].includes(error.status))
      await invalidate("admin/state", "catalog", "boot");
    throw error;
  }
}

function useAccessDraft(data: Obj) {
  const [d, write] = useState<Obj>();
  const active = useRef<Obj | undefined>(undefined);
  const [basis, stamp] = useState("");
  function set(value: Obj | undefined) {
    active.current = value;
    if (value && !d) stamp(data.policyRevision);
    write(value);
  }
  const changed = !!d && basis !== data.policyRevision;
  const query = "?expected=" + basis;
  const notice = changed && (
    <p role="alert">
      {t(
        "Rechte oder Konten wurden geändert. Schließe das Fenster und prüfe den aktuellen Stand.",
        "Accounts or permissions changed. Close this window and review the current settings.",
      )}
    </p>
  );
  return {
    d,
    set,
    changed,
    query,
    notice,
    sameDraft: () => active.current === d,
  };
}

function Groups({ data }: { data: Obj }) {
  const h = useHub(),
    { d, set, changed, query, notice, sameDraft } = useAccessDraft(data),
    [deletion, remove] = useState<Obj>(),
    [preview, view] = useState<Obj[]>();
  const f = (k: string, v: any) => {
    remove(undefined);
    view(undefined);
    set({ ...d, [k]: v });
  };
  const close = () => {
    remove(undefined);
    set(undefined);
    view(undefined);
  };
  const groupModels = h.catalog.models.filter((m) => !m.personal);
  const previous = data.groups.find((g: Obj) => g.id === d?.id);
  const modelChanged = d && previous?.defaults.model !== d.defaults.model;
  const selected = groupModels.find((m) => m.id === d?.defaults.model);
  const changeLabel = (before: Obj, after: Obj) => {
    if (before.defaults.model === after.defaults.model) return "";
    const name = (row: Obj) =>
      row.models.find((m: Obj) => m.id === row.defaults.model)?.name ||
      t("ohne Gruppenmodell", "no group model");
    return (
      t("Gruppenstandard", "Group default") +
      " · " +
      name(before) +
      " → " +
      name(after)
    );
  };
  return (
    <div className="stack">
      <div className="formbar">
        <h2>{t("Gruppen und Rechte", "Groups and permissions")}</h2>
        <button
          className="primary"
          onClick={() =>
            set({
              name: "",
              rights: [],
              parents: [],
              priority: 1,
              defaults: {},
              limits: {},
            })
          }
        >
          <Plus /> {t("Gruppe", "Group")}
        </button>
      </div>
      <p className="caption">
        {t(
          "Rechte addieren sich. Höhere Prioritäten bestimmen die Standardwerte. Modellfreigaben verwaltest du an der jeweiligen Verbindung.",
          "Permissions are additive. Higher priorities determine defaults. Share models from the relevant connection.",
        )}
      </p>
      <div className="dataList">
        {data.groups.map((g: Obj) => (
          <div key={g.id} className="entry">
            <button className="grow" onClick={() => set(g)}>
              <div className="entryName">
                <strong>{g.name}</strong>
                <small>
                  {g.rights.map((k: string) => featureLabels()[k]).join(" · ")}
                </small>
              </div>
            </button>
            <span className="tag">
              {t("Priorität", "Priority")} {g.priority}
            </span>
            <Icon
              label={t("Gruppe bearbeiten", "Edit group") + " " + g.name}
              onClick={() => set(g)}
            >
              <Pencil />
            </Icon>
          </div>
        ))}
      </div>
      {d && (
        <Modal
          title={
            d.id
              ? t("Gruppe bearbeiten", "Edit group")
              : t("Neue Gruppe", "New group")
          }
          close={close}
          size="medium"
        >
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              if (changed || deletion) return;
              run(async () => {
                if (!preview) {
                  const result = await reviewChange(
                    post("admin/groups" + query + "&preview=true", d),
                  );
                  if (sameDraft()) view(result);
                  return;
                }
                if (
                  ((modelChanged && selected?.external) ||
                    preview.some(
                      (a) =>
                        a.before.defaults.model !== a.after.defaults.model &&
                        (!a.after.defaults.model ||
                          groupModels.find(
                            (m) => m.id === a.after.defaults.model,
                          )?.external !== false),
                    )) &&
                  !confirm(
                    t(
                      "Die Modellvorgabe kann sich zu einem externen Ziel ändern. Gruppenvorgaben übernehmen?",
                      "The model default could change to an external destination. Apply group settings?",
                    ),
                  )
                )
                  return;
                await reviewChange(post("admin/groups" + query, d));
                await invalidate("admin", "boot", "catalog");
                close();
              });
            }}
          >
            <div className="cols">
              <Field label={t("Name", "Name")}>
                <input
                  required
                  maxLength={100}
                  value={d.name}
                  onChange={(e) => f("name", e.target.value)}
                />
              </Field>
              <Field label={t("Priorität", "Priority")}>
                <input
                  type="number"
                  required
                  min={-10000}
                  max={10000}
                  value={d.priority}
                  onChange={(e) => f("priority", Number(e.target.value))}
                />
              </Field>
            </div>
            <div>
              <h3>{t("Funktionsrechte", "Feature access")}</h3>
              <Multi
                items={data.features.map((k: string) => ({
                  id: k,
                  name: featureLabels()[k],
                }))}
                value={d.rights}
                change={(v) => f("rights", v)}
              />
            </div>
            {d.id !== "all" && (
              <div>
                <h3>
                  {t(
                    "Zusätzlich Rechte übernehmen von",
                    "Also inherit permissions from",
                  )}
                </h3>
                <Multi
                  items={data.groups.filter(
                    (g: Obj) => g.id !== d.id && g.id !== "all",
                  )}
                  value={d.parents}
                  change={(v) => f("parents", v)}
                />
              </div>
            )}
            <Field
              label={t("Standardmodell", "Default model")}
              hint={t(
                "Erteilt keinen Modellzugriff.",
                "Does not grant access.",
              )}
            >
              <select
                value={d.defaults.model ?? "inherit"}
                onChange={(e) => {
                  const defaults = { ...d.defaults };
                  if (e.target.value === "inherit") delete defaults.model;
                  else defaults.model = e.target.value;
                  f("defaults", defaults);
                }}
              >
                <option value="inherit">
                  {t(
                    "Vorgabe anderen Gruppen überlassen",
                    "Inherit from other groups",
                  )}
                </option>
                <option value="">
                  {t(
                    "Keine Modellvorgabe aus nachrangigen Gruppen",
                    "Ignore lower-priority group defaults",
                  )}
                </option>
                {d.defaults.model && !selected && (
                  <option disabled value={d.defaults.model}>
                    {t(
                      "Gespeicherte Wahl nicht verfügbar",
                      "Saved choice unavailable",
                    )}
                  </option>
                )}
                {groupModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} · {m.provider} ·{" "}
                    {m.external ? t("Extern", "External") : t("Lokal", "Local")}
                  </option>
                ))}
              </select>
            </Field>
            {selected && <small className="break">{selected.target}</small>}
            <small>
              {t(
                "Die erste Gruppe mit einer Vorgabe entscheidet, nach Priorität und dann Gruppenname. Eine persönliche Wahl bleibt vorrangig.",
                "The first group with a default wins, ordered by priority then by name. A personal choice takes precedence.",
              )}
            </small>
            <Limits v={d.limits} change={(v) => f("limits", v)} />
            {d.id && <QuotaView id={d.id} kind="group" inline />}
            {notice}
            {deletion && (
              <div role="status" className="block">
                <h3>{t("Gruppe löschen", "Delete group")}</h3>
                <p>
                  {t("Mitgliedschaften", "Memberships")} · {deletion.members} ·{" "}
                  {t("Freigaben", "Grants")} · {deletion.grants} ·{" "}
                  {t("Einladungen", "Invitations")} · {deletion.invitations}
                </p>
                <small>
                  {t(
                    "Die Löschung widerruft diese Freigaben und Einladungen. Verbleibende Gruppen können andere Modellvorgaben bestimmen. Nicht gespeicherte Änderungen gehen verloren.",
                    "Deletion revokes these grants and invitations. Other groups may determine a different model default. Unsaved edits are discarded.",
                  )}
                </small>
              </div>
            )}
            {preview && (
              <div className="block">
                <h3>
                  {t("Auswirkungen", "Impact")} · {preview.length}{" "}
                  {t("Konten", "accounts")}
                </h3>
                {preview.map((a) => {
                  const added = a.after.models.filter(
                    (m: Obj) =>
                      !a.before.models.some((x: Obj) => x.id === m.id),
                  );
                  const lost = a.before.models.filter(
                    (m: Obj) => !a.after.models.some((x: Obj) => x.id === m.id),
                  );
                  return (
                    <p key={a.id}>
                      {a.name} ·{" "}
                      {[
                        ...a.added.map(
                          (k: string) => "+ " + featureLabels()[k],
                        ),
                        ...a.removed.map(
                          (k: string) => "− " + featureLabels()[k],
                        ),
                        ...added.map((m: Obj) => "+ " + m.name),
                        ...lost.map((m: Obj) => "− " + m.name),
                        changeLabel(a.before, a.after),
                      ]
                        .filter(Boolean)
                        .join(", ") ||
                        t("Zugriff unverändert", "Access unchanged")}
                    </p>
                  );
                })}
              </div>
            )}
            <div className="formbuttons">
              {d.id && d.id !== "all" && (
                <Action
                  className="danger"
                  disabled={changed}
                  onRun={async () => {
                    if (!deletion) {
                      const result = await reviewChange(
                        post(
                          "admin/groups/" + d.id + "/deletion-preview" + query,
                        ),
                      );
                      if (!sameDraft()) return;
                      remove(result);
                      view(result.changes);
                      return;
                    }
                    if (
                      confirm(
                        t(
                          "Gruppe und ihre Freigaben löschen?",
                          "Delete group and its grants?",
                        ),
                      )
                    ) {
                      await reviewChange(
                        del(
                          "admin/groups/" +
                            d.id +
                            query +
                            "&impact=" +
                            deletion.impact,
                        ),
                      );
                      await invalidate("admin", "catalog", "boot");
                      close();
                    }
                  }}
                >
                  <Trash2 />
                  {deletion
                    ? t("Gruppe endgültig löschen", "Delete group permanently")
                    : t("Löschen", "Delete")}
                </Action>
              )}
              {deletion ? (
                <button
                  type="button"
                  onClick={() => {
                    remove(undefined);
                    view(undefined);
                  }}
                >
                  {t("Abbrechen", "Cancel")}
                </button>
              ) : (
                <button className="primary" disabled={changed}>
                  {preview
                    ? t("Speichern", "Save")
                    : t("Auswirkungen prüfen", "Preview impact")}
                </button>
              )}
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
function Users({ data }: { data: Obj }) {
  const [sort, order] = useState("name"),
    [method, authMethod] = useState(""),
    [role, filterRole] = useState(""),
    [group, filterGroup] = useState("");
  const [q, search] = useState(""),
    { d, set, changed, query, notice, sameDraft } = useAccessDraft(data),
    [filter, state] = useState(""),
    [preview, view] = useState<Obj>(),
    [ticket, code] = useState<Obj>(),
    [position, move] = useState(0);
  const currentQuery = "?expected=" + data.policyRevision;
  const options = ["pending", "active", "blocked", "archived"];
  const close = () => {
    set(undefined);
    view(undefined);
    code(undefined);
  };
  const update = (k: string, v: any) => {
    view(undefined);
    set({ ...d, [k]: v });
  };
  const visible = data.users
    .filter(
      (x: Obj) =>
        (x.name + " " + x.email).toLowerCase().includes(q.toLowerCase()) &&
        (!filter || x.state === filter) &&
        (!role || x.role === role) &&
        (!method || !!x.sso === (method === "sso")) &&
        (!group || x.groups.some((g: Obj) => g.id === group)),
    )
    .sort((a: Obj, b: Obj) =>
      sort === "seen"
        ? (b.seen || 0) - (a.seen || 0)
        : sort === "usage"
          ? b.usage.tokens - a.usage.tokens
          : a[sort].localeCompare(b[sort]),
    );
  const page = Math.min(
    position,
    Math.max(Math.ceil(visible.length / 30) - 1, 0),
  );
  return (
    <div className="stack">
      <div className="formbar">
        <Find
          value={q}
          onChange={(v) => {
            search(v);
            move(0);
          }}
        />
        <select
          aria-label="Status"
          style={{ width: "auto" }}
          value={filter}
          onChange={(e) => {
            state(e.target.value);
            move(0);
          }}
        >
          <option value="">{t("Alle", "All")}</option>
          {options.map((s) => (
            <option key={s} value={s}>
              {readableState(s)}
            </option>
          ))}
        </select>
        <select
          aria-label={t("Gruppe", "Group")}
          style={{ width: "auto" }}
          value={group}
          onChange={(e) => {
            filterGroup(e.target.value);
            move(0);
          }}
        >
          <option value="">{t("Alle Gruppen", "All groups")}</option>
          {data.groups.map((g: Obj) => (
            <option value={g.id} key={g.id}>
              {g.name}
            </option>
          ))}
        </select>
        <select
          aria-label={t("Rolle", "Role")}
          style={{ width: "auto" }}
          value={role}
          onChange={(e) => {
            filterRole(e.target.value);
            move(0);
          }}
        >
          <option value="">{t("Alle Rollen", "All roles")}</option>
          <option value="admin">Admin</option>
          <option value="user">{t("Nutzer", "User")}</option>
        </select>
        <select
          aria-label={t("Anmeldung", "Sign-in method")}
          style={{ width: "auto" }}
          value={method}
          onChange={(e) => {
            authMethod(e.target.value);
            move(0);
          }}
        >
          <option value="">
            {t("Alle Anmeldearten", "All sign-in methods")}
          </option>
          <option value="local">{t("Lokal", "Local")}</option>
          <option value="sso">SSO</option>
        </select>
        <select
          aria-label={t("Sortierung", "Order by")}
          style={{ width: "auto" }}
          value={sort}
          onChange={(e) => {
            order(e.target.value);
            move(0);
          }}
        >
          <option value="name">Name</option>
          <option value="email">{t("E-Mail", "Email")}</option>
          <option value="seen">{t("Letzte Anmeldung", "Last sign-in")}</option>
          <option value="usage">{t("Verbrauch", "Usage")}</option>
        </select>
        <button onClick={() => set({ kind: "invite", groups: [] })}>
          <Mail />
          {t("Einladen", "Invite")}
        </button>
        <button
          className="primary"
          onClick={() => set({ kind: "add", groups: [] })}
        >
          <UserPlus />
          {t("Konto", "Account")}
        </button>
      </div>
      <Accounts data={data} />
      <div className="dataList">
        {visible.slice(page * 30, (page + 1) * 30).map((u: Obj) => (
          <div key={u.id} className="entry">
            <button
              className="grow"
              onClick={() =>
                set({
                  ...u,
                  groups: u.groups
                    .filter((x: Obj) => x.direct)
                    .map((x: Obj) => x.id),
                })
              }
            >
              {u.role === "admin" ? <Shield /> : <UserRound />}
              <div className="entryName">
                <strong>
                  {u.name} · {readableState(u.state)}
                </strong>
                <small>{u.email}</small>
                <small>
                  {u.groups.map((x: Obj) => x.name).join(" · ")} ·{" "}
                  {u.usage.tokens} Tokens
                </small>
              </div>
            </button>
            <small className="optional">
              {u.sso ? "SSO" : t("Lokal", "Local")} · {date(u.seen)}
            </small>
            {u.state === "pending" && (
              <Action
                onRun={async () => {
                  await reviewChange(
                    patch("admin/accounts/" + u.id + currentQuery, {
                      state: "active",
                    }),
                  );
                  await invalidate("admin/state");
                }}
              >
                <Check />
                {t("Freigeben", "Approve")}
              </Action>
            )}
            <Drop
              align="end"
              items={[
                {
                  icon: Pencil,
                  label: t("Rechte und Konto", "Permissions and account"),
                  click: () =>
                    set({
                      ...u,
                      groups: u.groups
                        .filter((x: Obj) => x.direct)
                        .map((x: Obj) => x.id),
                    }),
                },
                {
                  icon: LogOut,
                  label: t("Sitzungen beenden", "Revoke sessions"),
                  click: async () => {
                    await reviewChange(
                      patch("admin/accounts/" + u.id + currentQuery, {
                        revoke: true,
                      }),
                    );
                    good(t("Sitzungen beendet", "Sessions revoked"));
                  },
                },
                {
                  icon: KeyRound,
                  label: t("Wiederherstellungscode", "Recovery code"),
                  disabled: !!u.sso || !["active", "pending"].includes(u.state),
                  click: () =>
                    set({ kind: "reset", email: u.email, groups: [] }),
                },
                {
                  icon: Lock,
                  label:
                    u.state === "blocked"
                      ? t("Reaktivieren", "Reactivate")
                      : t("Sperren", "Block"),
                  danger: true,
                  click: async () => {
                    if (
                      confirm(
                        u.name + " · " + t("Status ändern?", "Change status?"),
                      )
                    ) {
                      await reviewChange(
                        patch("admin/accounts/" + u.id + currentQuery, {
                          state: u.state === "blocked" ? "active" : "blocked",
                        }),
                      );
                      await invalidate("admin/state");
                    }
                  },
                },
              ]}
            />
          </div>
        ))}
      </div>
      {visible.length > 30 && (
        <div className="row">
          <button disabled={page === 0} onClick={() => move(page - 1)}>
            ←
          </button>
          {page + 1}
          <button
            disabled={visible.length <= (page + 1) * 30}
            onClick={() => move(page + 1)}
          >
            →
          </button>
        </div>
      )}
      {d && (
        <Modal
          title={
            d.name ||
            {
              add: t("Konto anlegen", "Create account"),
              invite: t("Einladung", "Invitation"),
              reset: t("Zugang wiederherstellen", "Account recovery"),
            }[d.kind as "add"]
          }
          close={close}
          size="medium"
        >
          {ticket ? (
            <div className="stack">
              <p>
                {d.email} · {t("Gültig bis", "Valid until")}{" "}
                {date(ticket.expires)}
              </p>
              <code className="route">{ticket.code}</code>
              <small>
                {t(
                  "Der Code wird nur einmal angezeigt. Gib ihn über einen sicheren Kanal weiter.",
                  "Shown once. Share this code securely.",
                )}
              </small>
            </div>
          ) : (
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault();
                if (changed) return;
                run(async () => {
                  if (d.kind === "invite" || d.kind === "reset") {
                    code(
                      await reviewChange(
                        post("admin/tickets/" + d.kind + query, d),
                      ),
                    );
                    return;
                  }
                  if (d.id) {
                    const body = {
                      groups: d.groups,
                      state: d.state,
                      role: d.role,
                      limits: d.limits,
                    };
                    if (!preview) {
                      const result = await reviewChange(
                        patch(
                          "admin/accounts/" + d.id + query + "&preview=true",
                          body,
                        ),
                      );
                      if (sameDraft()) view(result);
                      return;
                    }
                    await reviewChange(
                      patch("admin/accounts/" + d.id + query, body),
                    );
                  } else await reviewChange(post("admin/accounts" + query, d));
                  await invalidate("admin", "catalog", "boot");
                  close();
                });
              }}
            >
              {d.kind === "add" && (
                <Field label="Name">
                  <input
                    required
                    onChange={(e) => update("name", e.target.value)}
                  />
                </Field>
              )}
              {!d.id ? (
                <Field label={t("E-Mail-Adresse", "Email address")}>
                  <input
                    type="email"
                    required
                    readOnly={d.kind === "reset"}
                    defaultValue={d.email}
                    onChange={(e) => update("email", e.target.value)}
                  />
                </Field>
              ) : (
                <div className="cols">
                  <Field label={t("Rolle", "Role")}>
                    <select
                      value={d.role}
                      onChange={(e) => update("role", e.target.value)}
                    >
                      <option value="user">{t("Benutzer", "User")}</option>
                      <option value="admin">Admin</option>
                    </select>
                  </Field>
                  <Field label="Status">
                    <select
                      value={d.state}
                      onChange={(e) => update("state", e.target.value)}
                    >
                      {options.map((k) => (
                        <option value={k} key={k}>
                          {readableState(k)}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
              )}
              {d.kind === "invite" && data.registration === "closed" && (
                <p role="status">
                  {t(
                    "Registrierung geschlossen. Vor Einlösung unter Richtlinien den Einladungsmodus aktivieren.",
                    "Registration is closed. Enable invitation mode under Policies before redemption.",
                  )}
                </p>
              )}
              {d.kind === "add" && (
                <Field label={t("Passwort", "Password")}>
                  <input
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={12}
                    onChange={(e) => update("password", e.target.value)}
                  />
                </Field>
              )}
              {d.kind !== "reset" && (
                <>
                  <h3>{t("Gruppen", "Groups")}</h3>
                  <Multi
                    items={data.groups.filter((g: Obj) => g.id !== "all")}
                    value={d.groups}
                    change={(v) => update("groups", v)}
                  />
                </>
              )}
              {d.id && (
                <>
                  <Limits v={d.limits} change={(v) => update("limits", v)} />
                  <QuotaView id={d.id} kind="account" inline />
                  <h3>
                    {preview
                      ? t(
                          "Vorschau der Gruppenrechte",
                          "Group permission preview",
                        )
                      : t(
                          "Wirksame Rechte und Herkunft",
                          "Effective access and origin",
                        )}
                  </h3>
                  {preview && (
                    <RightsDelta
                      before={preview.before}
                      after={preview.after}
                    />
                  )}
                  <Rights data={preview?.after || d.effective} />
                  <small>
                    {t(
                      "Modellfreigaben lassen sich für den genauen Vererbungsweg aufklappen. Kontingente und Datenziel werden je Auftrag geprüft. Persönliche Verbindungen bleiben privat.",
                      "Expand model grants for the inheritance path. Quotas and destinations are checked per job. Personal connections remain private.",
                    )}
                  </small>
                </>
              )}
              {notice}
              <button className="primary" disabled={changed}>
                {d.id && !preview
                  ? t("Vorschau", "Preview")
                  : d.kind === "invite" || d.kind === "reset"
                    ? t("Einmalcode erstellen", "Generate single-use code")
                    : t("Speichern", "Save")}
              </button>
            </form>
          )}
        </Modal>
      )}
    </div>
  );
}
function policies(data: Obj) {
  return {
    name: data.name,
    registration: data.registration,
    allowInternal: data.internal,
    allowCode: data.allowCode,
    allowPublic: data.allowPublic,
    retention: data.retention as Obj,
  };
}
function Rules({ data }: { data: Obj }) {
  const [baseline, load] = useState<Obj>(() => policies(data));
  const [d, set] = useState<Obj>(baseline);
  const [submitting, wait] = useState(false);
  const defaults = {
    name: "Chatbob",
    registration: "closed",
    allowInternal: false,
    allowCode: false,
    allowPublic: false,
    retention: retentionDays,
  };
  const delta = Object.fromEntries(
    Object.entries(d).filter(
      ([k, v]) => k !== "retention" && v !== baseline[k],
    ),
  );
  const retention = Object.fromEntries(
    Object.entries(defaults.retention)
      .filter(
        ([k, n]) => (d.retention[k] ?? n) !== (baseline.retention[k] ?? n),
      )
      .map(([k, n]) => [k, d.retention[k] ?? n]),
  );
  const changed =
    Object.keys(delta).length > 0 || Object.keys(retention).length > 0;
  const shorter = Object.entries(defaults.retention).some(([k, fallback]) => {
    const current = baseline.retention[k] ?? fallback;
    const proposed = d.retention[k] ?? fallback;
    return proposed > 0 && (current === 0 || proposed < current);
  });
  const [impact, showImpact] = useState<Obj>();
  const impactKey = JSON.stringify([baseline.retention, d.retention]);
  const preview = async () => {
    const report = await post("admin/retention/preview", retention);
    showImpact({ key: impactKey, report });
    return report;
  };
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          if (
            baseline.allowPublic &&
            !d.allowPublic &&
            !confirm(
              t(
                "Alle öffentlichen Textlinks dauerhaft widerrufen?",
                "Permanently revoke all public text links?",
              ),
            )
          )
            return;
          if (submitting || !changed) return;
          wait(true);
          try {
            if (shorter && !confirm(removalWarning(await preview()))) return;
            const state = await call<Obj>("admin/state");
            const current: Obj = policies(state);
            if (
              Object.keys(delta).some((k) => current[k] !== baseline[k]) ||
              Object.keys(retention).some(
                (k) => current.retention[k] !== baseline.retention[k],
              )
            ) {
              await invalidate("admin");
              throw Error(
                t(
                  "Die Richtlinien wurden zwischenzeitlich geändert. Verwirf deine Änderungen und prüfe den aktuellen Stand.",
                  "Policies changed since you opened this page. Discard these edits and review the current settings.",
                ),
              );
            }
            if (Object.keys(retention).length)
              delta.retention = { ...current.retention, ...retention };
            await reviewChange(
              call(
                "admin/settings",
                "PATCH",
                delta,
                undefined,
                false,
                state.settingsRevision,
              ),
            );
            await invalidate("boot", "admin", "links", "catalog");
            const saved = { ...current, ...delta };
            load(saved);
            set(saved);
            good(t("Gespeichert", "Saved"));
          } finally {
            wait(false);
          }
        });
      }}
    >
      <Field label={t("Name des Arbeitsbereichs", "Workspace name")}>
        <input
          data-setting="name"
          required
          maxLength={70}
          value={d.name}
          onChange={(e) => set({ ...d, name: e.target.value })}
        />
      </Field>
      <Field label={t("Registrierung", "Registration")}>
        <select
          data-setting="registration"
          value={d.registration}
          onChange={(e) => set({ ...d, registration: e.target.value })}
        >
          <option value="closed">{t("Geschlossen", "Closed")}</option>
          <option value="pending">
            {t("Manuelle Freigabe", "Manual approval")}
          </option>
          <option value="invite">{t("Einladung", "Invitation")}</option>
        </select>
      </Field>
      <div data-setting="internal">
        {" "}
        <CheckBox
          label={t(
            "Einzeln bestätigte interne Endpunkte erlauben",
            "Allow explicitly approved internal endpoints",
          )}
          value={d.allowInternal}
          onChange={(v) => set({ ...d, allowInternal: v })}
        />
      </div>
      <div data-setting="code">
        {" "}
        <CheckBox
          label={t(
            "Python und JavaScript im isolierten Code-Dienst erlauben",
            "Allow Python and JavaScript in the isolated code service",
          )}
          value={d.allowCode}
          onChange={(v) => set({ ...d, allowCode: v })}
        />
      </div>
      <small>
        {t(
          "Erfordert Docker-Profil code und das Gruppenrecht Code. Programme laufen ohne Netzwerk.",
          "Requires the code Docker profile and code permission. Programs have no network access.",
        )}
      </small>
      <div data-setting="public">
        {" "}
        <CheckBox
          label={t("Öffentliche Textlinks erlauben", "Allow public text links")}
          value={d.allowPublic}
          disabled={!data.canPublish && !d.allowPublic}
          onChange={(v) => set({ ...d, allowPublic: v })}
        />
      </div>
      <small>
        {data.canPublish
          ? t(
              "Abschalten widerruft alle öffentlichen Links. Zusätzlich ist das Recht „Öffentliche Links“ nötig.",
              "Disabling revokes all public links. Accounts also need the Public links permission.",
            )
          : t(
              "Zuerst CHATBOB_ORIGIN und CHATBOB_HTTPS für HTTPS einrichten.",
              "Configure HTTPS with CHATBOB_ORIGIN and CHATBOB_HTTPS first.",
            )}
      </small>
      <Retention
        value={d.retention}
        impact={impact?.key === impactKey ? impact.report : null}
        edit={(k, n) => set({ ...d, retention: { ...d.retention, [k]: n } })}
        preview={preview}
      />
      <small>
        {t(
          "Standardwerte schließen die Registrierung, deaktivieren interne Ziele, öffentliche Links und Code und setzen Name und Aufbewahrung zurück. Änderungen gelten nach dem Speichern.",
          "Defaults close registration, disable internal destinations, public links and code, and reset the name and retention. Changes apply when saved.",
        )}
      </small>
      <div className="formbuttons">
        <button
          type="button"
          disabled={submitting}
          onClick={() => set(defaults)}
        >
          {t("Standardwerte einsetzen", "Load defaults")}
        </button>
        <button
          type="button"
          disabled={submitting}
          onClick={() => {
            const latest = policies(data);
            load(latest);
            set(latest);
          }}
        >
          {t("Verwerfen", "Discard")}
        </button>
        <button className="primary" disabled={!changed || submitting}>
          {t("Speichern", "Save")}
        </button>
      </div>
    </form>
  );
}
export default function Admin({ setup }: { setup: boolean }) {
  const [tab, change] = useState("connections");
  const { data, error, refetch } = useData<Obj>("admin/state");
  const tabs = {
    connections: t("Verbindungen", "Connections"),
    status: t("Zustand", "Status"),
    users: t("Konten", "Accounts"),
    groups: t("Gruppen", "Groups"),
    services: t("Dienste", "Services"),
    rules: t("Richtlinien", "Policies"),
    jobs: t("Aufträge", "Jobs"),
    usage: t("Verbrauch", "Usage"),
    audit: "Audit",
    sso: "SSO",
    backups: t("Sicherungen", "Backups"),
  };
  return (
    <Page
      title={t("Verwaltung", "Administration")}
      tools={<SettingsFinder admin tabs={tabs} change={change} />}
      tabs={tabs}
      value={tab}
      change={change}
    >
      {error ? (
        <Issue error={error} retry={refetch} />
      ) : !data ? (
        <Busy />
      ) : tab === "connections" ? (
        <Connections
          setup={setup}
          admin={data}
          permissions={() => change("groups")}
        />
      ) : tab === "users" ? (
        <Users data={data} />
      ) : tab === "groups" ? (
        <Groups data={data} />
      ) : tab === "services" ? (
        <Services admin={data} />
      ) : tab === "rules" ? (
        <Rules data={data} />
      ) : tab === "sso" ? (
        <OidcAdmin />
      ) : tab === "backups" ? (
        <Backup />
      ) : (
        <Operations key={tab} tab={tab} admin={data} />
      )}
    </Page>
  );
}
