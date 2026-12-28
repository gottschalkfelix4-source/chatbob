import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  Bot,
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
  type Chat,
  type Msg,
  type Obj,
} from "./api";
import { useHub } from "./state";
import { Rich } from "./Answer";
import { Streaming } from "./ChatView";
import { Transfer } from "./ComposerMenus";
import { Action, Busy, Icon, Issue, Modal } from "./ui";
import TeamNote from "./TeamNote";
import { useTeamDraft } from "./teamDraft";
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

function Composer({
  state,
  room,
  reply,
  clear,
  sent,
}: {
  state: State;
  room: Chat;
  reply?: Msg;
  clear: () => void;
  sent: () => void;
}) {
  const h = useHub();
  const [draft, write] = useState(""),
    [chosen, select] = useState(""),
    [busy, sending] = useState(false),
    [pending, preview] = useState<Obj>(),
    [error, issue] = useState<Error>();
  const input = useRef<HTMLTextAreaElement>(null),
    token = useRef<{ text: string; request: string } | undefined>(undefined),
    lock = useRef(false);
  const text = draft.trim();
  useTeamDraft(!!text && !busy);
  const ai = mention.test(text),
    local = !!(state.local || room.local || h.local);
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
  }, [pending, state.version, state.role, local, reply?.id]);
  async function send(approved?: Obj) {
    if (lock.current || changed || !text || (!approved && pending)) return;
    lock.current = true;
    sending(true);
    issue(undefined);
    try {
      if (approved)
        await post("send", {
          ...approved.body,
          approval: approved.plan.approval,
        });
      else {
        const body: Obj = ai
          ? {
              text,
              chat: room.id,
              project: state.project,
              parent: state.leaf,
              models: [model?.id],
              teamRevision: state.version,
              teamReply: reply?.id,
              noPersonal: true,
              continueFiles: false,
              local,
            }
          : { text, base: state.version, replyTo: reply?.id };
        const fingerprint = JSON.stringify(body);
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
          await post("send", body);
        } else await post(key + "/messages", body);
      }
      write("");
      clear();
      preview(undefined);
      token.current = undefined;
      sent();
      await invalidate(key, "items", "chats/" + room.id);
      if (!h.mobile) requestAnimationFrame(() => input.current?.focus());
    } catch (e) {
      issue(e as Error);
      preview(undefined);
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
                disabled={busy}
                label={t("Antwortbezug lösen", "Remove reply")}
                onClick={clear}
              >
                <X />
              </Icon>
            </div>
          )}
          <textarea
            ref={input}
            aria-label={t("Nachricht an die Gruppe", "Group message")}
            maxLength={16000}
            placeholder={t("Nachricht an die Gruppe", "Message the group")}
            rows={2}
            value={draft}
            disabled={busy}
            onChange={(e) => {
              write(e.target.value);
              issue(undefined);
            }}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                !h.mobile
              ) {
                e.preventDefault();
                if (canSend) run(() => send());
              }
            }}
          />
          <div className="teamTools">
            {editable(state) && (
              <button
                type="button"
                className="quiet"
                disabled={busy}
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
                  disabled={busy}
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
}: {
  room: Chat;
  visible: boolean;
}) {
  const h = useHub(),
    path = "team/" + room.id;
  const activeTab = useForeground(visible);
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
    show = !!state && !query.error;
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
    if (query.error || (state && room.meta.teamRev !== state.version))
      void invalidate("chats/" + room.id, "items");
  }, [query.error, state?.version, room.meta.teamRev, room.id]);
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
  if (query.error)
    return (
      <div className="stack pad">
        <Issue error={query.error} retry={() => void query.refetch()} />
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
        <button
          className="quiet"
          onClick={() => open("roster")}
          aria-label={t("Teilnehmende", "Participants")}
        >
          <Users />
          {state.participants.length}
        </button>
      </header>
      <div className="teamLayout">
        <div className="teamMain">
          <div
            ref={feed}
            className="teamFeed"
            role="log"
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
                      <div className="teamHuman">{m.text}</div>
                    )}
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
