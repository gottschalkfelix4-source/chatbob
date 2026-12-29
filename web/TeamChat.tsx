import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  Bot,
  FileText,
  FilePenLine,
  Folder,
  Lock,
  PanelLeft,
  Reply,
  Square,
  Users,
  X,
} from "lucide-react";
import {
  ApiError,
  call,
  date,
  id,
  invalidate,
  post,
  readableState,
  run,
  t,
  useData,
  type Chat,
  type List,
  type Msg,
  type Obj,
  type Ref,
} from "./api";
import { useHub } from "./state";
import { Rich } from "./Answer";
import { Streaming } from "./ChatView";
import { Transfer } from "./ComposerMenus";
import { Action, Busy, Icon, Issue, Modal } from "./ui";
import TeamNote from "./TeamNote";
import { useTeamDraft } from "./teamDraft";
import { referenceAt, withoutToken, type Token } from "./referenceToken";
import "./team.css";

type Member = {
  id: string;
  name: string;
  online: boolean;
  role: "owner" | "editor" | "commenter" | "reader";
};
type State = {
  name: string;
  id: string;
  project: string;
  local: boolean;
  knowledge: boolean;
  role: Member["role"];
  participants: Member[];
  version: number;
  leaf: string | null;
  noteVersion: number;
};
const mention = /^@(?:ki|ai)(?=[\s:,]|$)/i;
const active = (m: Msg) => m.state === "waiting" || m.state === "running";
const editable = (s: State) => s.role === "owner" || s.role === "editor";
const author = (s: State, uid: string) =>
  s.participants.find((x) => x.id === uid)?.name ||
  t("Ehemaliges Mitglied", "Former member");
const label = (s: State, m: Msg) =>
  m.role === "assistant"
    ? m.meta.origin?.model || t("KI", "AI")
    : author(s, m.owner);

function useForeground(visible: boolean) {
  const focused = () =>
    document.visibilityState === "visible" && document.hasFocus();
  const [focus, set] = useState(focused);
  useEffect(() => {
    const change = () => set(focused());
    const hide = () => set(false);
    change();
    document.addEventListener("visibilitychange", change);
    window.addEventListener("focus", change);
    window.addEventListener("blur", hide);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", change);
    return () => {
      document.removeEventListener("visibilitychange", change);
      window.removeEventListener("focus", change);
      window.removeEventListener("blur", hide);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", change);
    };
  }, []);
  return visible && focus;
}

function usePresence(path: string, active: boolean) {
  useEffect(() => {
    if (!active) return;
    const tab = id(),
      route = path + "/presence";
    let stopped = false,
      busy = false;
    const leave = () =>
      post(route, { tab, active: false }).catch(() => undefined);
    const beat = async () => {
      if (stopped || busy) return;
      busy = true;
      try {
        await post(route, { tab, active: true });
      } catch {
        if (!stopped) void invalidate(path);
      } finally {
        busy = false;
        if (stopped) void leave();
      }
    };
    void beat();
    const timer = setInterval(beat, 8000);
    return () => {
      stopped = true;
      clearInterval(timer);
      if (!busy) void leave();
    };
  }, [path, active]);
}

function Roster({ state }: { state: State }) {
  const roles = {
    owner: t("Eigentümer", "Owner"),
    editor: t("Bearbeiten", "Editor"),
    commenter: t("Beiträge", "Contributor"),
    reader: t("Lesen", "Reader"),
  };
  return (
    <div className="teamRoster">
      {state.participants.map((p) => (
        <div key={p.id} className="teamPerson">
          <span className="teamInitial" aria-hidden>
            {p.name.slice(0, 1).toUpperCase()}
            {p.online && <i />}
          </span>
          <div className="entryName">
            <strong>{p.name}</strong>
            <small>
              {roles[p.role]}
              {p.online && " · " + t("Hier", "Here")}
            </small>
          </div>
        </div>
      ))}
      <small>
        {t(
          "„Hier“ gilt nur für einen geöffneten, sichtbaren Gruppenchat.",
          "“Here” applies only to visible, open group chats.",
        )}
      </small>
    </div>
  );
}

type Receipt = { request: string; ai: boolean };
function useTeamInput() {
  const [draft, write] = useState(""),
    [member, tag] = useState<Pick<Member, "id" | "name">>(),
    [chosen, select] = useState(""),
    [source, attach] = useState(""),
    [busy, sending] = useState(false),
    [pending, preview] = useState<Obj>(),
    [error, issue] = useState<Error>(),
    [uncertain, verify] = useState<Receipt>();
  const token = useRef<{ text: string; request: string } | undefined>(
      undefined,
    ),
    lock = useRef(false);
  useTeamDraft(!!draft.trim());
  function clearDraft() {
    write("");
    attach("");
    tag(undefined);
    preview(undefined);
    verify(undefined);
    issue(undefined);
    token.current = undefined;
  }
  return {
    draft,
    write,
    member,
    tag,
    chosen,
    select,
    source,
    attach,
    busy,
    sending,
    pending,
    preview,
    error,
    issue,
    uncertain,
    verify,
    token,
    lock,
    clearDraft,
  };
}

function Composer({
  compose,
  state,
  room,
  reply,
  clear,
  sent,
}: {
  compose: ReturnType<typeof useTeamInput>;
  state: State;
  room: Chat;
  reply?: Msg;
  clear: () => void;
  sent: () => void;
}) {
  const h = useHub();
  const {
    draft,
    write,
    member,
    tag,
    chosen,
    select,
    source,
    attach,
    busy,
    sending,
    pending,
    preview,
    error,
    issue,
    uncertain,
    verify,
    token,
    lock,
    clearDraft,
  } = compose;
  const input = useRef<HTMLTextAreaElement>(null);
  const text = draft.trim();
  const ai = mention.test(text);
  const [lookup, find] = useState<Token>(),
    [highlight, pick] = useState(-1);
  useEffect(() => {
    if (!draft || busy) find(undefined);
  }, [draft, busy]);
  useEffect(() => {
    if (highlight >= 0)
      document
        .getElementById("member-" + highlight)
        ?.scrollIntoView({ block: "nearest" });
  }, [highlight]);
  const candidates =
    lookup?.trigger === "@" && !ai && !busy && !uncertain && !member
      ? state.participants
          .filter(
            (x) =>
              x.id !== h.user.id &&
              x.name.toLowerCase().includes(lookup.query.toLowerCase()),
          )
          .slice(0, 6)
      : [];
  const staleMember =
    !!member &&
    (ai ||
      !state.participants.some(
        (x) => x.id === member.id && x.name === member.name,
      ));
  function chooseMember(person: Member) {
    if (!lookup) return;
    const result = withoutToken(draft, lookup);
    tag({ id: person.id, name: person.name });
    find(undefined);
    write(result.text);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(result.cursor, result.cursor);
    });
  }
  const listing = useData<List>(
    ai && editable(state)
      ? "items?kind=file&project=" + state.project + "&limit=500"
      : "",
    30000,
  );
  const sources = listing.error
    ? []
    : (listing.data?.items || []).filter(
        (f) =>
          f.kind === "file" &&
          f.project === state.project &&
          !f.expires &&
          f.meta.searchable &&
          f.actions?.includes("use"),
      );
  const file = ai
    ? sources.find((x) => x.id + "." + x.rev === source)
    : undefined;
  const staleFile = !!(ai && source && !file);
  const local = !!(state.local || room.local || h.local || file?.local);
  const models = h.catalog.models.filter(
    (m) => !m.personal && !(local && m.external),
  );
  const model =
    models.find((m) => m.id === chosen) ||
    models.find((m) => m.id === h.project?.meta.model) ||
    models[0];
  const key = "team/" + room.id;
  const changed = room.meta.teamRev !== state.version;
  useEffect(() => {
    if (reply) input.current?.focus();
  }, [reply?.id]);
  useEffect(() => {
    if (
      pending &&
      (pending.body.teamRevision !== state.version ||
        pending.body.teamReply !== reply?.id ||
        (!listing.isLoading && staleFile) ||
        pending.body.models[0] !== model?.id ||
        !editable(state) ||
        (local && pending.plan.targets[0].external))
    ) {
      preview(undefined);
      issue(
        new Error(
          t(
            "Der Verlauf oder die Freigabe hat sich geändert. Prüfe deinen Entwurf erneut.",
            "The conversation or permissions changed. Review your draft again.",
          ),
        ),
      );
    }
  }, [
    pending,
    state.version,
    state.role,
    local,
    reply?.id,
    model?.id,
    listing.isLoading,
    staleFile,
  ]);
  useEffect(() => {
    if (!ai) attach("");
  }, [ai, attach]);
  async function accepted() {
    clearDraft();
    clear();
    sent();
    await invalidate(key, "items", "chats/" + room.id);
    if (!h.mobile) requestAnimationFrame(() => input.current?.focus());
  }
  async function checkReceipt(last: Receipt) {
    verify(last);
    try {
      const result = await post<{ received: boolean }>(key + "/receipt", last);
      if (result.received) await accepted();
      else {
        verify(undefined);
        issue(
          new Error(
            t(
              "Der Beitrag ist noch nicht eingegangen. Prüfe deinen Entwurf und sende ihn erneut.",
              "Your post has not arrived. Review your draft and send it again.",
            ),
          ),
        );
        await invalidate(key, "chats/" + room.id);
      }
    } catch (e) {
      if (e instanceof ApiError && [401, 403, 404].includes(e.status))
        await invalidate(key, "chats/" + room.id);
    }
  }
  async function retryCheck() {
    if (lock.current || !uncertain) return;
    lock.current = true;
    sending(true);
    try {
      await checkReceipt(uncertain);
    } finally {
      lock.current = false;
      sending(false);
    }
  }
  async function send(approved?: Obj) {
    if (
      lock.current ||
      changed ||
      uncertain ||
      staleFile ||
      staleMember ||
      !text ||
      (!approved && pending)
    )
      return;
    lock.current = true;
    sending(true);
    issue(undefined);
    let delivery: Receipt | undefined;
    try {
      if (approved) {
        delivery = { request: approved.body.request, ai: true };
        await post("send", {
          ...approved.body,
          approval: approved.plan.approval,
        });
      } else {
        const body: Obj = ai
          ? {
              text,
              chat: room.id,
              project: state.project,
              parent: state.leaf,
              models: [model?.id],
              files: file ? [{ id: file.id, rev: file.rev }] : [],
              teamRevision: state.version,
              teamReply: reply?.id,
              noPersonal: true,
              continueFiles: false,
              local,
            }
          : { text, base: state.version, replyTo: reply?.id, member };
        // Keep the key stable across background polls. If an earlier delivery
        // won the race, the server won't start a second request at a new base.
        const fingerprint = JSON.stringify([
          text,
          reply?.id,
          body.models,
          body.files,
          body.member,
          body.local,
        ]);
        if (token.current?.text !== fingerprint)
          token.current = { text: fingerprint, request: id() };
        body.request = token.current.request;
        if (ai) {
          if (!editable(state) || !model)
            throw new Error(
              t(
                "Bitte ein freigegebenes Modell auswählen.",
                "Select an approved model.",
              ),
            );
          const plan = await post("plan", body);
          if (plan.consent) {
            preview({ body, plan });
            return;
          }
        }
        delivery = { request: body.request, ai };
        await post(ai ? "send" : key + "/messages", body);
      }
      await accepted();
    } catch (e) {
      preview(undefined);
      if (
        delivery &&
        (!(e instanceof ApiError) || e.status >= 500 || e.status === 408)
      ) {
        await checkReceipt(delivery);
        return;
      }
      issue(e as Error);
      if (e instanceof ApiError && [403, 404, 409, 428].includes(e.status))
        await invalidate(key, "chats/" + room.id);
    } finally {
      lock.current = false;
      sending(false);
    }
  }
  if (state.role === "reader")
    return (
      <div className="teamRead">
        <Lock />
        {t(
          "Du kannst in diesem Gruppenchat mitlesen.",
          "You have read access to this group chat.",
        )}
      </div>
    );
  const canSend =
    !busy &&
    !uncertain &&
    !staleFile &&
    !staleMember &&
    !!text &&
    !changed &&
    (!ai ||
      !!(
        editable(state) &&
        model &&
        text.replace(mention, "").replace(/^[\s,:]+/, "")
      ));
  return (
    <div className="teamComposer">
      {error && <Issue error={error} />}
      {uncertain && (
        <div className="teamReceipt" role="status">
          <span>
            {busy
              ? t("Zustellung wird geprüft …", "Checking delivery…")
              : t(
                  "Zustellung unklar. Der Entwurf bleibt in diesem Tab.",
                  "Delivery uncertain. Your draft stays in this tab.",
                )}
          </span>
          <button type="button" disabled={busy} onClick={retryCheck}>
            {t("Zustellung prüfen", "Check delivery")}
          </button>
        </div>
      )}
      {pending ? (
        <Transfer
          pending={pending}
          cancel={() => preview(undefined)}
          submit={() => send(pending)}
        />
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (canSend) run(() => send());
          }}
        >
          {reply && (
            <div className="teamRespond">
              <Reply />
              <span className="ellipsis grow">
                {label(state, reply)} · {reply.text.slice(0, 180)}
              </span>
              <Icon
                disabled={busy || !!uncertain}
                label={t("Antwortbezug lösen", "Remove reply")}
                onClick={clear}
              >
                <X />
              </Icon>
            </div>
          )}
          {member && (
            <div className="teamRespond">
              <span className="grow">
                {staleMember
                  ? t(
                      "Erwähnung prüfen oder entfernen",
                      "Check or remove mention",
                    )
                  : "@" +
                    member.name +
                    t(
                      " · sichtbar für die ganze Gruppe",
                      " · visible to the entire group",
                    )}
              </span>
              <Icon
                label={t("Erwähnung entfernen", "Remove mention")}
                disabled={busy || !!uncertain}
                onClick={() => tag(undefined)}
              >
                <X />
              </Icon>
            </div>
          )}
          {candidates.length > 0 && (
            <div
              className="teamCandidates"
              id="team-candidates"
              role="listbox"
              aria-label={t("Projektmitglieder", "Project members")}
            >
              {candidates.map((person, i) => (
                <div
                  id={"member-" + i}
                  key={person.id}
                  role="option"
                  aria-selected={highlight === i}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => chooseMember(person)}
                >
                  @{person.name} <small>{state.name}</small>
                </div>
              ))}
            </div>
          )}
          <textarea
            ref={input}
            aria-label={t("Nachricht an die Gruppe", "Group message")}
            aria-controls={candidates.length ? "team-candidates" : undefined}
            aria-activedescendant={
              candidates[highlight] ? "member-" + highlight : undefined
            }
            maxLength={16000}
            placeholder={t("Nachricht an die Gruppe", "Message the group")}
            rows={2}
            value={draft}
            disabled={busy}
            readOnly={!!uncertain}
            onChange={(e) => {
              write(e.target.value);
              pick(-1);
              find(
                (e.nativeEvent as InputEvent).isComposing
                  ? undefined
                  : referenceAt(
                      e.target.value,
                      e.target.selectionStart,
                      e.target.selectionEnd,
                    ),
              );
              issue(undefined);
            }}
            onKeyDown={(e) => {
              if (candidates.length && !e.nativeEvent.isComposing) {
                if (e.key === "Escape" || e.key === "Tab") {
                  find(undefined);
                  return;
                }
                if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                  e.preventDefault();
                  pick(
                    e.key === "ArrowDown"
                      ? (highlight + 1) % candidates.length
                      : highlight <= 0
                        ? candidates.length - 1
                        : highlight - 1,
                  );
                  return;
                }
                if (e.key === "Enter" && !e.shiftKey && candidates[highlight]) {
                  e.preventDefault();
                  chooseMember(candidates[highlight]);
                  return;
                }
              }
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                (e.ctrlKey ||
                  e.metaKey ||
                  (!h.mobile && !h.user.prefs.ctrlEnter))
              ) {
                e.preventDefault();
                if (canSend) run(() => send());
              }
            }}
          />
          {ai && editable(state) && (
            <div className="teamSource">
              <label>
                <FileText aria-hidden />
                <select
                  aria-label={t(
                    "Projektdatei für die Gruppe",
                    "Project file for the group",
                  )}
                  disabled={busy || !!uncertain || (!source && !sources.length)}
                  value={source}
                  onChange={(e) => attach(e.target.value)}
                >
                  <option value="">
                    {listing.isLoading
                      ? t("Dateien werden geladen …", "Loading files…")
                      : !sources.length
                        ? t(
                            "Keine nutzbare Projektdatei",
                            "No available project file",
                          )
                        : t("Projektdatei hinzufügen", "Add project file")}
                  </option>
                  {staleFile && (
                    <option disabled value={source}>
                      {t("Version nicht verfügbar", "Version unavailable")}
                    </option>
                  )}
                  {sources.map((x) => (
                    <option key={x.id} value={x.id + "." + x.rev}>
                      {x.name} · v{x.rev}
                      {x.local ? t(" · lokal", " · local") : ""}
                    </option>
                  ))}
                </select>
              </label>
              {!!source && (
                <Icon
                  label={t("Projektdatei entfernen", "Remove project file")}
                  disabled={busy || !!uncertain}
                  onClick={() => attach("")}
                >
                  <X />
                </Icon>
              )}
              {listing.error && (
                <Issue
                  error={listing.error}
                  retry={() => void listing.refetch()}
                />
              )}
              {staleFile && !listing.isLoading && (
                <small role="alert">
                  {t(
                    "Bitte Datei erneut auswählen oder entfernen.",
                    "Select the file again or remove it.",
                  )}
                </small>
              )}
              {state.knowledge && (
                <small>
                  {t(
                    "Projektwissen ist aktiv. Bis zu acht weitere Projektdateien können einfließen.",
                    "Project knowledge is on. Up to eight more project files may be included.",
                  )}
                </small>
              )}
            </div>
          )}
          <div className="teamTools">
            {editable(state) && (
              <button
                type="button"
                className="quiet"
                disabled={busy || !!uncertain || !!member}
                aria-pressed={ai}
                onClick={() => {
                  write(
                    ai
                      ? text.replace(mention, "").replace(/^[\s,:]+/, "")
                      : t("@KI ", "@AI ") + draft,
                  );
                  input.current?.focus();
                }}
              >
                <Bot />
                {t("@KI", "@AI")}
              </button>
            )}
            {ai ? (
              !editable(state) ? (
                <small>
                  {t(
                    "KI nur mit Bearbeitungsrecht",
                    "Editor access required for AI",
                  )}
                </small>
              ) : !model ? (
                <small>
                  {t("Kein Modell verfügbar", "No model available")}
                </small>
              ) : (
                <select
                  aria-label={t("Modell für die Gruppe", "Group model")}
                  disabled={busy || !!uncertain}
                  value={model.id}
                  onChange={(e) => select(e.target.value)}
                >
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                      {m.external ? t(" · extern", " · external") : ""}
                    </option>
                  ))}
                </select>
              )
            ) : (
              <small>{t("Nur an die Gruppe", "Group only")}</small>
            )}
            <Icon
              className="primary"
              type="submit"
              disabled={!canSend}
              label={
                ai
                  ? t("Modellanfrage prüfen", "Review AI request")
                  : t("Beitrag senden", "Send post")
              }
            >
              <ArrowUp />
            </Icon>
          </div>
        </form>
      )}
    </div>
  );
}

export default function TeamChat({
  room,
  visible,
  interrupted,
}: {
  room: Chat;
  visible: boolean;
  interrupted?: Error | null;
}) {
  const h = useHub(),
    path = "team/" + room.id;
  const activeTab = useForeground(visible);
  const compose = useTeamInput();
  const [modal, open] = useState<"roster" | "note">(),
    [reply, setReply] = useState<string>(),
    [marked, mark] = useState<string>(),
    [below, more] = useState(false);
  const query = useQuery<State>({
    queryKey: [path],
    queryFn: ({ signal }) => call(path, "GET", undefined, signal),
    enabled: visible,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: activeTab ? 2400 : false,
  });
  const state = query.isFetchedAfterMount ? query.data : undefined,
    show = !!state && !query.error && !interrupted;
  usePresence(path, activeTab && show && !h.dialog);
  const feed = useRef<HTMLDivElement>(null),
    follow = useRef(true);
  const last = room.messages.at(-1),
    quote = room.messages.find(
      (m) => m.id === reply && m.text && m.state !== "restricted",
    );
  const lookup = new Map(room.messages.map((m) => [m.id, m]));
  const found = !!h.anchor && lookup.has(h.anchor.id);
  useEffect(() => {
    const denied =
      query.error instanceof ApiError &&
      [401, 403, 404].includes(query.error.status);
    if (denied || state?.role === "reader") {
      compose.clearDraft();
      open(undefined);
      setReply(undefined);
    }
    if (
      denied ||
      (!query.error &&
        !interrupted &&
        state &&
        room.meta.teamRev !== state.version)
    )
      void invalidate("chats/" + room.id, "items");
  }, [
    query.error,
    interrupted,
    state?.version,
    state?.role,
    room.meta.teamRev,
    room.id,
  ]);
  function jump(mid: string) {
    const el = document.getElementById("team-" + mid);
    if (!el) return;
    follow.current = false;
    el.scrollIntoView({ block: "center" });
    el.focus({ preventScroll: true });
    mark(mid);
  }
  function bottom() {
    follow.current = true;
    mark(undefined);
    more(false);
    if (feed.current) feed.current.scrollTop = feed.current.scrollHeight;
  }
  useEffect(() => {
    if (!show || !visible) return;
    if (follow.current) bottom();
    else if (last) more(true);
  }, [show, visible, last?.id, last?.seq]);
  useEffect(() => {
    if (!show || !visible || !h.anchor || !found) return;
    jump(h.anchor.id);
  }, [show, visible, h.anchor, found]);
  useEffect(() => {
    if (!marked) return;
    const timer = setTimeout(() => mark(undefined), 3400);
    return () => clearTimeout(timer);
  }, [marked]);
  if (query.error || interrupted)
    return (
      <div className="stack pad">
        <Issue
          error={query.error || interrupted}
          retry={() => void invalidate(path, "chats/" + room.id)}
        />
        {!!compose.draft && (
          <p>
            {t(
              "Dein Entwurf bleibt in diesem Tab, bis die Verbindung wiederhergestellt ist.",
              "Your draft stays in this tab while you reconnect.",
            )}
          </p>
        )}
        <button onClick={() => h.go("projects")}>
          {t("Projekte", "Projects")}
        </button>
      </div>
    );
  if (!state) return <Busy />;
  return (
    <section className="teamChat" aria-label={t("Gruppenchat", "Group chat")}>
      <header className="teamHead">
        {h.mobile && (
          <Icon
            label={t("Navigation öffnen", "Open navigation")}
            onClick={h.showNav}
          >
            <PanelLeft />
          </Icon>
        )}
        <div className="teamTitle">
          <strong className="ellipsis">{room.name}</strong>
          <button className="quiet" onClick={() => h.go("projects")}>
            <Folder />
            <span className="ellipsis">{state.name}</span>
          </button>
        </div>
        {!!(state.local || room.local) && (
          <span className="teamLocal">
            <Lock />
            {t("Nur lokal", "Local only")}
          </span>
        )}
        <button
          className="quiet"
          onClick={() => open("note")}
          aria-label={t("Projektnotiz", "Project note")}
        >
          <FilePenLine />
          <span>{t("Notiz", "Note")}</span>
        </button>
        <div className="teamPeople">
          <button
            type="button"
            className="quiet"
            onClick={() => open("roster")}
            aria-label={t("Teilnehmende", "Participants")}
            aria-describedby="team-head-count"
          >
            <Users />
          </button>
          <span id="team-head-count">{state.participants.length}</span>
        </div>
      </header>
      <div className="teamLayout">
        <div className="teamMain">
          <span className="srText" role="status" aria-atomic="true">
            {last &&
              t("Beitrag ", "Post ") +
                room.messages.length +
                " · " +
                label(state, last) +
                " · " +
                readableState(last.state)}
          </span>
          <div
            ref={feed}
            className="teamFeed"
            role="log"
            aria-live="off"
            aria-label={t("Gruppenverlauf", "Group conversation")}
            onScroll={(e) => {
              const el = e.currentTarget;
              follow.current =
                el.scrollHeight - el.scrollTop - el.clientHeight < 80;
              if (follow.current) more(false);
            }}
          >
            {!room.messages.length && (
              <div className="teamIntro">
                <Users />
                <h2>{room.name}</h2>
                <p>
                  {t(
                    "Alle im Projekt können mitlesen. Nutze Antworten für Rückfragen und Korrekturen.",
                    "Everyone in this project can read along. Reply to ask questions or make corrections.",
                  )}
                </p>
              </div>
            )}
            {room.messages.map((m) => {
              const target = lookup.get(m.meta.replyTo),
                ai = m.role === "assistant",
                who = label(state, m),
                running = active(m);
              return (
                <article
                  id={"team-" + m.id}
                  tabIndex={-1}
                  key={m.id}
                  className={"teamPost" + (marked === m.id ? " marked" : "")}
                >
                  {visible && running && <Streaming m={m} />}
                  <span
                    className={"teamInitial" + (ai ? " robot" : "")}
                    aria-hidden
                  >
                    {ai ? <Bot /> : who.slice(0, 1).toUpperCase()}
                  </span>
                  <div className="teamBody">
                    <div className="teamBy">
                      <strong className="ellipsis">{who}</strong>
                      <time dateTime={new Date(m.created).toISOString()}>
                        {date(m.created)}
                      </time>
                      {running && m.owner === h.user.id && editable(state) && (
                        <Action
                          className="quiet"
                          onRun={() => post("messages/" + m.id + "/stop")}
                        >
                          <Square />
                          {t("Stoppen", "Stop")}
                        </Action>
                      )}
                      {state.role !== "reader" &&
                        m.text &&
                        !running &&
                        m.state !== "failed" &&
                        !m.meta.omitFromContext && (
                          <Icon
                            label={t("Auf Beitrag antworten", "Reply to post")}
                            onClick={() => setReply(m.id)}
                          >
                            <Reply />
                          </Icon>
                        )}
                    </div>
                    {target && target.text && (
                      <button
                        className="teamQuote"
                        onClick={() => jump(target.id)}
                      >
                        <Reply />
                        <span className="ellipsis">
                          {label(state, target)} · {target.text.slice(0, 150)}
                        </span>
                      </button>
                    )}
                    {ai ? (
                      <Rich text={m.text} streaming={running} />
                    ) : (
                      <div className="teamHuman">
                        {m.meta.teamMember && (
                          <strong className="teamMention">
                            {"@" + author(state, m.meta.teamMember) + " "}
                          </strong>
                        )}
                        {m.text}
                      </div>
                    )}
                    {m.meta.files?.map((file: Ref) => (
                      <button
                        type="button"
                        className="quiet teamFile"
                        key={file.id}
                        onClick={() => h.show({ ...file, source: true })}
                      >
                        <FileText aria-hidden />
                        {file.name} · v{file.rev}
                      </button>
                    ))}
                    {m.state !== "done" && (
                      <small>
                        {m.state === "restricted"
                          ? t(
                              "Quelle nicht mehr freigegeben",
                              "Source no longer available",
                            )
                          : readableState(m.state)}
                      </small>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
          {below && (
            <button className="teamLatest" onClick={bottom}>
              <ArrowDown />
              {t("Zum Ende", "Jump to latest")}
            </button>
          )}
          <Composer
            compose={compose}
            room={room}
            state={state}
            reply={quote}
            clear={() => setReply(undefined)}
            sent={bottom}
          />
          <small className="teamHint">
            {t(
              "Nur @KI startet eine Modellanfrage. Persönliche Erinnerungen bleiben privat.",
              "Only @AI starts a model request. Personal memories stay private.",
            )}
          </small>
        </div>
        <aside className="teamSide">
          <strong>{t("Teilnehmende", "Participants")}</strong>
          <Roster state={state} />
          <button onClick={() => open("note")}>
            <FilePenLine />
            {t("Projektnotiz", "Project note")}
            {state.noteVersion > 0 && <small>v{state.noteVersion}</small>}
          </button>
        </aside>
      </div>
      {modal === "roster" && visible && (
        <Modal
          title={t("Teilnehmende", "Participants")}
          close={() => open(undefined)}
        >
          <Roster state={state} />
        </Modal>
      )}
      {modal === "note" && visible && (
        <TeamNote
          path={path}
          version={state.noteVersion}
          editable={editable(state)}
          author={(uid) => author(state, uid)}
          close={() => open(undefined)}
        />
      )}
    </section>
  );
}
