import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as Click,
  type KeyboardEvent,
} from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowLeftToLine,
  ArrowRightToLine,
  CornerDownLeft,
  Maximize2,
  Minimize2,
  CirclePause,
  KeyRound,
  List,
  Play,
  RotateCw,
  ShieldCheck,
  X,
} from "lucide-react";
import { type Obj, timeOfDay, t, useData } from "./api";
import { Busy, Field, Icon, Issue } from "./ui";
import { BrowserRequests } from "./BrowserRequests";
import { useBrowserSession } from "./browserSession";
import "./interactiveBrowser.css";

const keyboard: Record<string, string> = {
  Enter: "Enter",
  " ": "Space",
  ArrowDown: "ArrowDown",
  ArrowUp: "ArrowUp",
  ArrowLeft: "ArrowLeft",
  ArrowRight: "ArrowRight",
  PageDown: "PageDown",
  PageUp: "PageUp",
  Backspace: "Backspace",
  Delete: "Delete",
  Home: "Home",
  End: "End",
};
function website(host: string) {
  return "https://" + host + "/";
}

export default function InteractiveBrowser({
  scope,
  sites,
  active,
  administrator,
}: {
  scope: Obj;
  sites: string[];
  active: (value: boolean) => void;
  administrator: boolean;
}) {
  const engine = useData<{ secure: boolean; ready: boolean }>("browser/engine");
  const { frame, busy, start, end, control, decide, error, hidden, status } =
    useBrowserSession(active);
  const [address, change] = useState(
    sites.length === 1 ? website(sites[0]) : "",
  );
  const [target, edit] = useState("");
  const [maximized, maximize] = useState(false);
  const holder = useRef<HTMLDivElement>(null);
  const screen = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const keyDown = useRef(false);
  const select = useRef<HTMLButtonElement>(null);
  const session = frame?.session;
  const paused = hidden || session?.paused;
  const view = frame?.view;
  const pending = !!frame?.requests.length;
  const lock = busy || pending || paused;
  const current = frame?.url;
  const ready = engine.data?.ready && engine.data.secure;
  const exhausted =
    session &&
    (session.steps >= session.limit || session.bytes >= session.maxBytes);

  useEffect(() => {
    if (!session) maximize(false);
    edit(current || (session ? address : ""));
  }, [session?.id, current]);
  useEffect(() => {
    if (view?.editable && !pending && !paused) {
      input.current?.focus({ preventScroll: true });
      input.current?.scrollIntoView({ block: "nearest" });
    }
  }, [view?.focus, view?.editable, view?.secret, pending, paused]);
  useEffect(() => {
    if (!maximized) return;
    const siblings: HTMLElement[] = [];
    let node: HTMLElement | null = holder.current;
    while (node?.parentElement && node.parentElement !== document.body) {
      for (const sibling of node.parentElement.children) {
        if (
          sibling instanceof HTMLElement &&
          sibling !== node &&
          !sibling.inert
        ) {
          sibling.inert = true;
          siblings.push(sibling);
        }
      }
      node = node.parentElement;
    }
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        maximize(false);
        select.current?.focus();
      }
    };
    window.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("keydown", escape, true);
      for (const sibling of siblings) sibling.inert = false;
    };
  }, [maximized]);
  useEffect(() => {
    const el = screen.current;
    if (!el || !session || !maximized || paused || pending) return;
    let timer: number | undefined;
    let dy = 0;
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.altKey || !e.deltaY) return;
      e.preventDefault();
      dy +=
        e.deltaY *
        (e.deltaMode === 1 ? 20 : e.deltaMode === 2 ? session.height : 1);
      if (timer === undefined)
        timer = window.setTimeout(() => {
          const bounds = el.getBoundingClientRect();
          const x = Math.max(
            0,
            Math.min(
              session.width - 1,
              Math.floor(
                ((e.clientX - bounds.left) * session.width) / bounds.width,
              ),
            ),
          );
          const y = Math.max(
            0,
            Math.min(
              session.height - 1,
              Math.floor(
                ((e.clientY - bounds.top) * session.height) / bounds.height,
              ),
            ),
          );
          if (Math.round(dy))
            void control("scroll", {
              x,
              y,
              dy: Math.max(-1200, Math.min(1200, Math.round(dy))),
            });
          dy = 0;
          timer = undefined;
        }, 70);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", wheel);
      window.clearTimeout(timer);
    };
  }, [
    session?.id,
    maximized,
    frame?.generation,
    !!frame?.image,
    paused,
    pending,
  ]);
  function open(value: string) {
    const width = Math.max(
      320,
      Math.min(1280, (holder.current?.clientWidth ?? 940) - 2),
    );
    const height = Math.max(420, Math.min(800, window.innerHeight - 274));
    change(value);
    void start({ url: value.trim(), width, height, scope });
  }
  function stop() {
    change("");
    edit("");
    end();
  }
  function key(key: string) {
    void control("key", { key });
  }
  function move(direction: number) {
    if (session)
      void control("scroll", {
        x: Math.floor(session.width / 2),
        y: Math.floor(session.height / 2),
        dy: direction * Math.round(0.7 * session.height),
      });
  }
  function click(event: Click<HTMLButtonElement>) {
    if (!session || !frame?.image || lock) return;
    if (event.detail === 0) {
      key("Enter");
      return;
    }
    const bounds = event.currentTarget
      .querySelector("img")!
      .getBoundingClientRect();
    const x = Math.floor(
      ((event.clientX - bounds.left) * session.width) / bounds.width,
    );
    const y = Math.floor(
      ((event.clientY - bounds.top) * session.height) / bounds.height,
    );
    if (x >= 0 && y >= 0 && x < session.width && y < session.height)
      void control("click", { x, y });
  }
  function shortcut(event: KeyboardEvent) {
    if (
      lock ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey ||
      !keyboard[event.key]
    )
      return;
    event.preventDefault();
    if (!event.repeat) key(keyboard[event.key]);
  }
  async function insert() {
    if (
      !input.current ||
      !view ||
      !input.current.value ||
      lock ||
      keyDown.current
    )
      return;
    keyDown.current = true;
    const value = input.current.value;
    input.current.value = "";
    try {
      await control("insert", {
        value,
        secret: view.secret,
        focus: view.focus,
      });
      next.current?.focus({ preventScroll: true });
    } finally {
      keyDown.current = false;
    }
  }

  return (
    <div
      ref={holder}
      className={
        "interactiveBrowser stack" + (maximized ? " expandedBrowser" : "")
      }
    >
      {!frame || !session ? (
        <>
          <div>
            <h3>
              {t(
                "Mit eigener Anmeldung surfen",
                "Browse with a separate sign-in",
              )}
            </h3>
            <p>
              {t(
                "Öffne eine freigegebene Seite in einem leeren Browserprofil. Nach dem Beenden verwirft Chatbob Cookies, Eingaben und Verlauf.",
                "Open an approved site in a fresh profile. When the session ends, Chatbob discards its cookies, input and history.",
              )}
            </p>
          </div>
          {engine.error ? (
            <Issue error={engine.error} retry={() => void engine.refetch()} />
          ) : !engine.data ? (
            <Busy />
          ) : !engine.data.ready ? (
            <div className="browserUnavailable">
              <p>
                {t(
                  "Der Browserdienst ist nicht verbunden. Der Lesemodus bleibt verfügbar.",
                  "The browser service is disconnected. Reading mode is available.",
                )}
              </p>
              {administrator && (
                <p>
                  {t(
                    "Starte den Dienst chatbob-browser und prüfe das gemeinsame Socket-Volume. Unter Windows startet die Vorschau mit der Option -MitBrowser.",
                    "Start chatbob-browser and check the shared socket volume. Use -MitBrowser for the Windows preview.",
                  )}
                </p>
              )}
              <button onClick={() => void engine.refetch()}>
                <RotateCw />
                {t("Erneut prüfen", "Check again")}
              </button>
            </div>
          ) : !engine.data.secure ? (
            <p role="status">
              {t(
                "Öffne Chatbob über HTTPS oder localhost, um Anmeldedaten geschützt zu übertragen.",
                "Open Chatbob over HTTPS or localhost to protect login details.",
              )}
            </p>
          ) : !sites.length ? (
            <p role="status">
              {administrator
                ? t(
                    "Wähle unter „Erlaubte Ziele verwalten“ die Domains mit interaktiver Anmeldung aus und speichere die Auswahl.",
                    "Use Manage allowed sites to select and save sites for interactive sign-in.",
                  )
                : t(
                    "Die Verwaltung hat noch keine interaktiven Ziele freigegeben.",
                    "No sites have been approved for interactive use.",
                  )}
            </p>
          ) : (
            <>
              <form
                className="readerAddress"
                onSubmit={(e) => {
                  e.preventDefault();
                  open(address);
                }}
              >
                <ShieldCheck aria-hidden="true" />
                <input
                  aria-label={t("Interaktive Adresse", "Interactive address")}
                  type="url"
                  required
                  pattern="https://.*"
                  value={address}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  onChange={(e) => change(e.target.value)}
                  placeholder={website(sites[0])}
                />
                <button
                  type="submit"
                  className="primary"
                  disabled={!ready || busy || !address.trim()}
                >
                  {t("Öffnen", "Open")}
                  <ArrowRight />
                </button>
              </form>
              <div className="row wrap browserSiteList">
                {sites.map((host) => (
                  <button
                    key={host}
                    disabled={busy}
                    onClick={() => open(website(host))}
                  >
                    {host}
                  </button>
                ))}
              </div>
              <small>
                {t(
                  "Eine Domain pro Sitzung. Chatbob übermittelt deine Eingaben an den isolierten Browser. Die Seite kann sie dort sofort lesen. Nutze nur einen vertrauten Chatbob-Server und vertraute Ziele. Du bestätigst jeden Abruf und Versand.",
                  "One site per session. Chatbob relays your input to the isolated browser, where the site can read it immediately. Only use a trusted Chatbob server and trusted sites. Review each request before it is sent.",
                )}
              </small>
            </>
          )}
          {busy && (
            <Busy
              text={t(
                "Separates Profil wird geöffnet …",
                "Opening a separate profile…",
              )}
            />
          )}
        </>
      ) : (
        <>
          <div className="liveHead">
            <div className="liveSite">
              <ShieldCheck aria-hidden="true" />
              <div>
                <strong dir="ltr">{session.host}</strong>
                <small>
                  {t("Eigenes Profil", "Separate profile")} ·{" "}
                  {t("bis", "until")} {timeOfDay(session.expires)}
                </small>
              </div>
            </div>
            <div className="row liveActions">
              <button
                aria-label={
                  paused ? t("Fortsetzen", "Resume") : t("Pausieren", "Pause")
                }
                title={
                  paused ? t("Fortsetzen", "Resume") : t("Pausieren", "Pause")
                }
                disabled={busy || hidden}
                onClick={() => void control(paused ? "resume" : "pause")}
              >
                {paused ? <Play /> : <CirclePause />}
                <span>
                  {paused ? t("Fortsetzen", "Resume") : t("Pausieren", "Pause")}
                </span>
              </button>
              <button
                onClick={stop}
                aria-label={t("Sitzung beenden", "End session")}
                title={t("Sitzung beenden", "End session")}
              >
                <X />
                <span>{t("Sitzung beenden", "End session")}</span>
              </button>
            </div>
          </div>
          {paused ? (
            <div className="livePrivacy">
              <CirclePause aria-hidden="true" />
              <h3>{t("Sitzung pausiert", "Session paused")}</h3>
              <p>
                {t(
                  "Die Ansicht ist verdeckt. Offene Anfragen wurden verworfen. Nach fünf Minuten ohne Bedienung endet die Sitzung.",
                  "The screen is hidden. Pending requests were discarded. Five minutes of inactivity ends the session.",
                )}
              </p>
            </div>
          ) : (
            <>
              <form
                className="liveNavigation"
                onSubmit={(e) => {
                  e.preventDefault();
                  void control("go", { url: target.trim() });
                }}
              >
                <Icon
                  disabled={lock}
                  label={t("Zurück auf der Seite", "Go back")}
                  onClick={() => void control("back")}
                >
                  <ArrowLeft />
                </Icon>
                <Icon
                  disabled={lock}
                  label={t("Im Verlauf vor", "Go forward")}
                  onClick={() => void control("forward")}
                >
                  <ArrowRight />
                </Icon>
                <Icon
                  disabled={lock || !current}
                  label={t("Seite neu abrufen", "Reload page")}
                  onClick={() => void control("reload")}
                >
                  <RotateCw />
                </Icon>
                <input
                  type="url"
                  required
                  maxLength={2048}
                  value={target}
                  onChange={(e) => edit(e.target.value)}
                  disabled={lock}
                  dir="ltr"
                  autoCapitalize="none"
                  onFocus={(event) => event.currentTarget.select()}
                  aria-label={t(
                    "Adresse in dieser Sitzung",
                    "Address in this session",
                  )}
                  placeholder={website(session.host)}
                  autoComplete="off"
                  spellCheck={false}
                />
                <Icon
                  label={t("Adresse aufrufen", "Go to address")}
                  disabled={lock || !target.trim()}
                  type="submit"
                >
                  <ArrowRightToLine />
                </Icon>
              </form>
              <BrowserRequests
                requests={frame.requests}
                warnings={frame.warnings}
                busy={busy}
                decide={decide}
              />
              {busy && pending && (
                <Busy
                  text={t("Anfrage wird bearbeitet …", "Processing request…")}
                />
              )}
              {exhausted && (
                <p role="status">
                  {t(
                    "Sitzungslimit erreicht. Für weitere Seiten die Sitzung beenden und neu beginnen.",
                    "Limit reached. End the session and start a new one to browse further.",
                  )}
                </p>
              )}
              {frame.image ? (
                <div className="liveContent">
                  <div className="liveTools">
                    <Icon
                      label={t("Auf der Seite nach oben", "Scroll up on page")}
                      disabled={lock}
                      onClick={() => move(-1)}
                    >
                      <ArrowUp />
                    </Icon>
                    <Icon
                      label={t(
                        "Auf der Seite nach unten",
                        "Scroll down on page",
                      )}
                      disabled={lock}
                      onClick={() => move(1)}
                    >
                      <ArrowDown />
                    </Icon>
                    <button
                      aria-label={t("Vorheriges Feld", "Previous field")}
                      title={t("Vorheriges Feld", "Previous field")}
                      disabled={lock}
                      onClick={() => key("Shift+Tab")}
                    >
                      <ArrowLeftToLine />
                      <span>{t("Vorheriges Feld", "Previous field")}</span>
                    </button>
                    <button
                      ref={next}
                      aria-label={t("Nächstes Feld", "Next field")}
                      title={t("Nächstes Feld", "Next field")}
                      disabled={lock}
                      onClick={() => key("Tab")}
                    >
                      <ArrowRightToLine />
                      <span>{t("Nächstes Feld", "Next field")}</span>
                    </button>
                    <button
                      aria-label="Enter"
                      title="Enter"
                      disabled={lock}
                      onClick={() => key("Enter")}
                    >
                      <CornerDownLeft />
                      <span>Enter</span>
                    </button>
                    <span className="grow" />
                    <button
                      ref={select}
                      title={
                        maximized
                          ? t("Verkleinern", "Shrink")
                          : t("Vergrößern", "Enlarge")
                      }
                      aria-label={
                        maximized
                          ? t("Verkleinern", "Shrink")
                          : t("Vergrößern", "Enlarge")
                      }
                      aria-pressed={maximized}
                      onClick={() => maximize(!maximized)}
                    >
                      {maximized ? <Minimize2 /> : <Maximize2 />}
                      <span>
                        {maximized
                          ? t("Verkleinern", "Shrink")
                          : t("Vergrößern", "Enlarge")}
                      </span>
                    </button>
                  </div>
                  {view?.editable && !pending && (
                    <form
                      key={view.focus + String(view.secret)}
                      className="liveInput"
                      autoComplete="off"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void insert();
                      }}
                    >
                      <Field
                        label={
                          view.secret
                            ? t("Geschützte Eingabe", "Private input")
                            : t(
                                "Text für das gewählte Feld",
                                "Text for focused field",
                              )
                        }
                      >
                        <input
                          ref={input}
                          type={view.secret ? "password" : "text"}
                          maxLength={4096}
                          required
                          readOnly={busy}
                          autoComplete={view.secret ? "new-password" : "off"}
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                        />
                      </Field>
                      <button type="submit" disabled={busy}>
                        {view.secret && <KeyRound />}
                        {t("Einsetzen", "Insert")}
                      </button>
                      <Icon
                        label={t(
                          "Bisherigen Feldinhalt markieren",
                          "Select current field text",
                        )}
                        disabled={busy}
                        onClick={() => key("Control+a")}
                      >
                        <List />
                      </Icon>
                    </form>
                  )}
                  <button
                    type="button"
                    ref={screen}
                    aria-disabled={!!lock}
                    className="browserScreen"
                    onKeyDown={shortcut}
                    onClick={click}
                    aria-label={
                      t("Interaktive Seite", "Interactive page") +
                      " · " +
                      session.host
                    }
                  >
                    <img
                      src={"data:image/jpeg;base64," + frame.image}
                      width={session.width}
                      height={session.height}
                      draggable={false}
                      alt=""
                    />
                  </button>
                  {view && view.visible.length > 0 && (
                    <details className="surfaceControls">
                      <summary>
                        {t(
                          "Sichtbare Texte und Bedienelemente",
                          "Visible text and controls",
                        )}
                      </summary>
                      <div>
                        {view.visible.map((item, i) =>
                          item.action ? (
                            <button
                              key={i}
                              disabled={lock}
                              onClick={() =>
                                void control("click", { x: item.x, y: item.y })
                              }
                            >
                              {item.label}
                            </button>
                          ) : (
                            <p key={i}>{item.label}</p>
                          ),
                        )}
                      </div>
                    </details>
                  )}
                </div>
              ) : (
                !pending && (
                  <p role="status">
                    {frame.blocked
                      ? t(
                          "Der Inhalt wurde blockiert. Prüfe die Adresse oder öffne eine andere Seite dieser Domain.",
                          "Content was blocked. Check the URL or open another page on this site.",
                        )
                      : t(
                          "Warte auf die Website. Du kannst jederzeit eine andere Adresse der Domain aufrufen.",
                          "Waiting for the website. You can enter another address on this domain.",
                        )}
                  </p>
                )
              )}
            </>
          )}
          <div className="liveFoot">
            <small>
              {session.steps}/{session.limit} {t("Abrufe", "requests")} ·{" "}
              {Math.ceil(session.bytes / 1024)} KiB
              {" · "}
              {frame.blocked} {t("gesperrt", "blocked")}
              {" · "}
              {t("Bei Inaktivität bis", "Idle timeout at")}{" "}
              {timeOfDay(Math.min(session.idle, session.expires))}
            </small>
            {!!status.length && (
              <small role="status">
                {t("Letzte Antwort", "Last response")} · HTTP{" "}
                {status.join(", ")}
              </small>
            )}
          </div>
          {!paused && (
            <small>
              {t(
                "Wähle ein Feld direkt auf der Seite und setze den Text über der Ansicht ein. Die Seite kann den Text dann lesen. Für die Übertragung ist eine eigene Freigabe nötig.",
                "Select a field on the page and insert text above the view. The site can then read it. Sending requires a separate approval.",
              )}
            </small>
          )}
        </>
      )}
      {error != null && <Issue error={error} />}
    </div>
  );
}
