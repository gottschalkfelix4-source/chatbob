import { useState } from "react";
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
  type Obj,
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
import Operations, { QuotaView, SettingsSearch } from "./Operations";
import { Page } from "./Page";
import Backup from "./Backup";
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
function Rights({ data }: { data: Obj }) {
  return (
    <div className="rights">
      {Object.entries(data.rights).map(([k, v]: [string, any]) => (
        <div key={k}>
          <span>{featureLabels()[k]}</span>
          <span>{v.join(", ")}</span>
        </div>
      ))}
      {data.models.map((m: Obj) => (
        <div key={m.id}>
          <b>{m.name}</b>
          <span>{m.via.join(", ")}</span>
        </div>
      ))}
    </div>
  );
}
function Groups({ data }: { data: Obj }) {
  const h = useHub(),
    [d, set] = useState<Obj>(),
    [preview, view] = useState<Obj[]>();
  const f = (k: string, v: any) => {
    view(undefined);
    set({ ...d, [k]: v });
  };
  const close = () => {
    set(undefined);
    view(undefined);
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
              run(async () => {
                if (!preview) {
                  view(await post("admin/groups?preview=true", d));
                  return;
                }
                await post("admin/groups", d);
                await invalidate("admin", "boot", "catalog");
                close();
              });
            }}
          >
            <div className="cols">
              <Field label={t("Name", "Name")}>
                <input
                  required
                  value={d.name}
                  onChange={(e) => f("name", e.target.value)}
                />
              </Field>
              <Field label={t("Priorität", "Priority")}>
                <input
                  type="number"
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
                value={d.defaults.model || ""}
                onChange={(e) =>
                  f("defaults", { ...d.defaults, model: e.target.value })
                }
              >
                <option value="">–</option>
                {h.catalog.models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} · {m.provider}
                  </option>
                ))}
              </select>
            </Field>
            <Limits v={d.limits} change={(v) => f("limits", v)} />
            {d.id && <QuotaView id={d.id} kind="group" inline />}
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
                      ].join(", ") ||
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
                  onRun={async () => {
                    if (
                      confirm(
                        t(
                          "Gruppe und ihre Freigaben löschen?",
                          "Delete group and its grants?",
                        ),
                      )
                    ) {
                      await del("admin/groups/" + d.id);
                      await invalidate("admin", "catalog");
                      close();
                    }
                  }}
                >
                  <Trash2 />
                  {t("Löschen", "Delete")}
                </Action>
              )}
              <button className="primary">
                {preview
                  ? t("Speichern", "Save")
                  : t("Auswirkungen prüfen", "Preview impact")}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
function Users({ data }: { data: Obj }) {
  const [sort, order] = useState("name"),
    [group, filterGroup] = useState("");
  const [q, search] = useState(""),
    [d, set] = useState<Obj>(),
    [filter, state] = useState(""),
    [preview, view] = useState<Obj>(),
    [ticket, code] = useState<Obj>(),
    [page, move] = useState(0);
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
        (!group || x.groups.some((g: Obj) => g.id === group)),
    )
    .sort((a: Obj, b: Obj) =>
      sort === "seen"
        ? (b.seen || 0) - (a.seen || 0)
        : sort === "usage"
          ? b.usage.tokens - a.usage.tokens
          : a[sort].localeCompare(b[sort]),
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
          aria-label={t("Sortierung", "Order by")}
          style={{ width: "auto" }}
          value={sort}
          onChange={(e) => {
            order(e.target.value);
            move(0);
          }}
        >
          <option value="name">Name</option>
          <option value="email">E-Mail</option>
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
                  await patch("admin/accounts/" + u.id, { state: "active" });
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
                    await patch("admin/accounts/" + u.id, { revoke: true });
                    good(t("Sitzungen beendet", "Sessions revoked"));
                  },
                },
                {
                  icon: KeyRound,
                  label: t("Wiederherstellungscode", "Recovery code"),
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
                      await patch("admin/accounts/" + u.id, {
                        state: u.state === "blocked" ? "active" : "blocked",
                      });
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
                run(async () => {
                  if (d.kind === "invite" || d.kind === "reset") {
                    code(await post("admin/tickets/" + d.kind, d));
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
                      view(
                        await patch(
                          "admin/accounts/" + d.id + "?preview=true",
                          body,
                        ),
                      );
                      return;
                    }
                    await patch("admin/accounts/" + d.id, body);
                  } else await post("admin/accounts", d);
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
                  <Rights data={preview?.after || d.effective} />
                </>
              )}
              <button className="primary">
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
function Rules({ data }: { data: Obj }) {
  const [d, set] = useState<Obj>({
    name: data.name,
    registration: data.registration,
    allowInternal: data.internal,
    allowCode: data.allowCode,
    allowPublic: data.allowPublic,
    retention: data.retention,
  });
  const defaults = {
    name: "Chatbob",
    registration: "closed",
    allowInternal: false,
    allowCode: false,
    allowPublic: false,
    retention: {
      trash: 30,
      drafts: 14,
      edits: 14,
      audit: 90,
      notifications: 90,
    },
  };
  const shorter = Object.entries(defaults.retention).some(
    ([k, fallback]) =>
      (d.retention[k] ?? fallback) < (data.retention[k] ?? fallback),
  );
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          if (
            data.allowPublic &&
            !d.allowPublic &&
            !confirm(
              t(
                "Alle öffentlichen Textlinks dauerhaft widerrufen?",
                "Permanently revoke all public text links?",
              ),
            )
          )
            return;
          if (
            shorter &&
            !confirm(
              t(
                "Kürzere Fristen können bereits gespeicherte Daten bei der nächsten Bereinigung entfernen. Fortfahren?",
                "Shorter retention can remove existing data on the next cleanup. Continue?",
              ),
            )
          )
            return;
          await patch("admin/settings", d);
          await invalidate("boot", "admin", "links");
          good(t("Gespeichert", "Saved"));
        });
      }}
    >
      <Field label={t("Name des Arbeitsbereichs", "Workspace name")}>
        <input
          required
          maxLength={70}
          value={d.name}
          onChange={(e) => set({ ...d, name: e.target.value })}
        />
      </Field>
      <Field label={t("Registrierung", "Registration")}>
        <select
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
      <CheckBox
        label={t(
          "Einzeln bestätigte interne Endpunkte erlauben",
          "Allow explicitly approved internal endpoints",
        )}
        value={d.allowInternal}
        onChange={(v) => set({ ...d, allowInternal: v })}
      />
      <CheckBox
        label={t(
          "Python und JavaScript im isolierten Code-Dienst erlauben",
          "Allow Python and JavaScript in the isolated code service",
        )}
        value={d.allowCode}
        onChange={(v) => set({ ...d, allowCode: v })}
      />
      <small>
        {t(
          "Erfordert Docker-Profil code und das Gruppenrecht Code. Programme laufen ohne Netzwerk.",
          "Requires the code Docker profile and code permission. Programs have no network access.",
        )}
      </small>
      <CheckBox
        label={t("Öffentliche Textlinks erlauben", "Allow public text links")}
        value={d.allowPublic}
        disabled={!data.canPublish && !d.allowPublic}
        onChange={(v) => set({ ...d, allowPublic: v })}
      />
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
      <h3>{t("Aufbewahrung in Tagen", "Retention in days")}</h3>
      <div className="cols">
        {Object.entries({
          trash: t("Papierkorb", "Trash"),
          drafts: t("Chatentwürfe", "Chat drafts"),
          edits: t("Änderungsvorschläge", "Proposals"),
          audit: "Audit",
          notifications: t("Benachrichtigungen", "Notifications"),
        }).map(([k, l]) => (
          <Field key={k} label={l}>
            <input
              type="number"
              required
              min={1}
              max={3650}
              value={
                d.retention[k] ??
                (k === "trash"
                  ? 30
                  : k === "audit" || k === "notifications"
                    ? 90
                    : 14)
              }
              onChange={(e) =>
                set({
                  ...d,
                  retention: { ...d.retention, [k]: Number(e.target.value) },
                })
              }
            />
          </Field>
        ))}
      </div>
      <small>
        {t(
          "Standardwerte schließen die Registrierung, deaktivieren interne Ziele, öffentliche Links und Code und setzen Name und Aufbewahrung zurück. Änderungen gelten nach dem Speichern.",
          "Defaults close registration, disable internal destinations, public links and code, and reset the name and retention. Changes apply when saved.",
        )}
      </small>
      <div className="formbuttons">
        <button type="button" onClick={() => set(defaults)}>
          {t("Standardwerte einsetzen", "Load defaults")}
        </button>
        <button className="primary">{t("Speichern", "Save")}</button>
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
      tools={<SettingsSearch tabs={tabs} change={change} />}
      tabs={tabs}
      value={tab}
      change={change}
    >
      {error ? (
        <Issue error={error} retry={refetch} />
      ) : !data ? (
        <Busy />
      ) : tab === "connections" ? (
        <Connections setup={setup} admin={data} />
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
