import { createRoot } from "react-dom/client";
import {
  useEffect,
  useId,
  useRef,
  useState,
  Component,
  lazy,
  Suspense,
  type ReactNode,
} from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import "@fontsource-variable/inter/index.css";
import "@fontsource/ibm-plex-mono/400.css";
import "./base.css";
import {
  Check,
  ArrowRight,
  ShieldCheck,
  Globe,
  Eye,
  EyeOff,
  LogOut,
  Clock3,
} from "lucide-react";
import {
  cache,
  locale,
  t,
  post,
  call,
  ApiError,
  invalidate,
  useData,
  type Boot,
  type User,
  run,
  good,
} from "./api";
import { Brand, Busy, Issue, Field, Icon, Toasts, Modal } from "./ui";
import { OidcLogin, OidcFinish } from "./Oidc";
import { SharedPage } from "./Links";

// First setup, sign-in, pending accounts and public links don't need the
// chat editor. Load its code only after boot confirms an active session.
const Workspace = lazy(() =>
  import("./Workspace").then((module) => ({ default: module.Workspace })),
);

function clearTabData() {
  try {
    Object.keys(sessionStorage)
      .filter((key) => key.startsWith("chatbob."))
      .forEach((key) => sessionStorage.removeItem(key));
  } catch {
    // Storage may be disabled. End the session and clear the in-memory cache regardless.
  }
}

function Auth({
  boot,
  language,
  change,
  ready,
}: {
  boot: Boot;
  language: string;
  change: (s: string) => void;
  ready: (setup: boolean) => void;
}) {
  const [mode, set] = useState(boot.setup ? "setup" : "login"),
    [error, err] = useState(""),
    [busy, setBusy] = useState(false),
    [otp, second] = useState(false),
    [visible, show] = useState(false);
  const alertId = useId();
  const passwordId = useId();
  const passwordHintId = useId();
  const form = useRef<HTMLFormElement>(null);
  const lastMode = useRef(mode);
  useEffect(() => {
    // Keep correction keyboard-accessible after a rejected sign-in, even
    // when the submitting button was temporarily disabled.
    if (error && mode === "login") {
      form.current
        ?.querySelector<HTMLInputElement>(
          otp ? 'input[name="otp"]' : 'input[name="password"]',
        )
        ?.focus();
    } else if (lastMode.current !== mode)
      form.current?.querySelector<HTMLInputElement>("input")?.focus();
    lastMode.current = mode;
  }, [mode, error, otp]);
  const setup = mode === "setup",
    signup = mode === "register",
    reset = mode === "reset";
  const heading = setup
    ? t("Chatbob einrichten", "Set up Chatbob")
    : signup
      ? t("Konto anlegen", "Create account")
      : reset
        ? t("Zugang wiederherstellen", "Recover account")
        : t("Willkommen zurück", "Welcome back");
  function go(m: string) {
    set(m);
    err("");
    second(false);
    show(false);
  }
  return (
    <main className="auth">
      <div className="authBar">
        <Brand name={boot.name} />
        <button
          className="quiet"
          onClick={() => change(language === "de" ? "en" : "de")}
        >
          <Globe />
          {t("English", "Deutsch")}
        </button>
      </div>
      <div className="authPage">
        <section className="login">
          {setup && (
            <div className="steps">
              <strong>1</strong>
              <span>{t("Konto", "Account")}</span>
              <i />2 <span>{t("Anbieter", "Provider")}</span>
              <i />3 <span>{t("Testchat", "Test chat")}</span>
            </div>
          )}
          <h1>{heading}</h1>
          {setup && (
            <>
              <p>
                {t(
                  "Erstelle das erste Administratorkonto für deinen Arbeitsbereich.",
                  "Create the first administrator for your workspace.",
                )}
              </p>
              <div className="checks">
                <span>
                  <Check />
                  {t("Server erreichbar", "Server online")}
                </span>
                <span>
                  <Check />
                  {t("Datenbank bereit", "Database ready")}
                </span>
                {boot.office && (
                  <span>
                    <Check />
                    {t("Office-Socket vorhanden", "Office socket present")}
                  </span>
                )}
              </div>
              {!boot.office && (
                <small>
                  {t(
                    "Office-Konvertierung ist optional. Derzeit wurde kein Office-Socket gefunden.",
                    "Office conversion is optional. No Office socket was detected.",
                  )}
                </small>
              )}
            </>
          )}
          <form
            className="stack"
            ref={form}
            key={mode}
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy) return;
              const body = Object.fromEntries(new FormData(e.currentTarget));
              setBusy(true);
              err("");
              try {
                await post(mode, body);
                if (signup || reset) {
                  go("login");
                  good(
                    t(
                      "Vorgang abgeschlossen. Bitte anmelden.",
                      "You can now sign in.",
                    ),
                  );
                } else ready(setup);
              } catch (ex) {
                if (ex instanceof ApiError && ex.status === 428) second(true);
                err((ex as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {(setup ||
              reset ||
              (signup && boot.registration !== "pending")) && (
              <Field
                label={
                  setup
                    ? t("Einrichtungscode", "Setup code")
                    : reset
                      ? t("Wiederherstellungscode", "Recovery code")
                      : t("Einladungscode", "Invitation code")
                }
                hint={
                  setup
                    ? t(
                        "Im Datenverzeichnis in setup.txt oder über den Startbefehl.",
                        "Find setup.txt in the data folder or use the startup command.",
                      )
                    : undefined
                }
              >
                <input
                  name="code"
                  required
                  autoComplete="off"
                  type="password"
                />
              </Field>
            )}
            {signup && boot.registration === "pending" && (
              <Field
                label={t(
                  "Einladungscode (optional)",
                  "Invitation code (optional)",
                )}
                hint={t(
                  "Ohne Einladung prüft die Verwaltung dein Konto.",
                  "Without an invitation an administrator reviews your account.",
                )}
              >
                <input name="code" autoComplete="off" type="password" />
              </Field>
            )}
            {(setup || signup) && (
              <Field label={t("Name", "Name")}>
                <input
                  name="name"
                  autoComplete="name"
                  maxLength={100}
                  required
                />
              </Field>
            )}
            <Field label={t("E-Mail-Adresse", "Email address")}>
              <input
                autoComplete="username"
                type="email"
                name="email"
                required
              />
            </Field>
            <div className="field">
              <label htmlFor={passwordId}>
                {reset
                  ? t("Neues Passwort", "New password")
                  : t("Passwort", "Password")}
              </label>
              <span className="secret">
                <input
                  id={passwordId}
                  autoComplete={
                    mode === "login" ? "current-password" : "new-password"
                  }
                  type={visible ? "text" : "password"}
                  aria-describedby={
                    mode !== "login"
                      ? passwordHintId
                      : error && !otp
                        ? alertId
                        : undefined
                  }
                  name="password"
                  minLength={mode !== "login" ? 12 : 1}
                  required
                />
                <Icon
                  label={t("Passwort anzeigen", "Show password")}
                  aria-pressed={visible}
                  onClick={() => show(!visible)}
                >
                  {visible ? <EyeOff /> : <Eye />}
                </Icon>
              </span>
              {mode !== "login" && (
                <small id={passwordHintId}>
                  {t("Mindestens 12 Zeichen", "At least 12 characters")}
                </small>
              )}
            </div>
            {otp && (
              <Field
                label={t(
                  "Zweiter Faktor oder Ersatzcode",
                  "Second factor or recovery code",
                )}
              >
                <input
                  autoFocus
                  name="otp"
                  aria-describedby={error ? alertId : undefined}
                  autoComplete="one-time-code"
                  required
                />
              </Field>
            )}
            {setup && (
              <Field label={t("Registrierung", "Registration")}>
                <select name="registration">
                  <option value="invite">
                    {t("Nur mit Einladung", "By invitation")}
                  </option>
                  <option value="pending">
                    {t("Mit manueller Freigabe", "Manual approval")}
                  </option>
                  <option value="closed">{t("Geschlossen", "Closed")}</option>
                </select>
              </Field>
            )}
            {error && <Issue id={alertId} error={error} />}
            <button type="submit" className="primary tall" disabled={busy}>
              {busy
                ? t("Einen Moment …", "Please wait…")
                : setup
                  ? t("Konto erstellen", "Create account")
                  : mode === "login"
                    ? t("Anmelden", "Sign in")
                    : heading}
              <ArrowRight />
            </button>
          </form>
          {!setup && (
            <div className="row spread authActions">
              {mode === "login" ? (
                <>
                  {boot.registration !== "closed" && (
                    <button className="link" onClick={() => go("register")}>
                      {t("Registrieren", "Register")}
                    </button>
                  )}
                  <button className="link" onClick={() => go("reset")}>
                    {t("Passwort vergessen?", "Forgot password?")}
                  </button>
                </>
              ) : (
                <button className="link" onClick={() => go("login")}>
                  {t("Zurück zur Anmeldung", "Back to sign in")}
                </button>
              )}
            </div>
          )}
          {boot.oidc && mode === "login" && <OidcLogin />}
        </section>
      </div>
      <div className="authFoot">
        <ShieldCheck />
        {t("Selbst gehosteter Arbeitsbereich", "Self-hosted workspace")} ·{" "}
        {boot.version}
      </div>
    </main>
  );
}

function Confirm({ close }: { close: () => void }) {
  return (
    <Modal title={t("Anmeldung bestätigen", "Confirm identity")} close={close}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          const data = Object.fromEntries(new FormData(e.currentTarget));
          run(async () => {
            await post("confirm", data);
            close();
            good(
              t(
                "Bestätigt. Aktion erneut ausführen.",
                "Confirmed. Retry your action.",
              ),
            );
          });
        }}
      >
        <Field label={t("Passwort", "Password")}>
          <input
            required
            name="password"
            type="password"
            autoComplete="current-password"
          />
        </Field>
        <Field
          label={t("Zweiter Faktor, falls aktiv", "Second factor if enabled")}
        >
          <input name="otp" autoComplete="one-time-code" />
        </Field>
        <button className="primary">{t("Bestätigen", "Confirm")}</button>
      </form>
    </Modal>
  );
}
const tabId = crypto.randomUUID?.() || String(Math.random());
function Root() {
  const { data: boot, error, refetch } = useData<Boot>("boot", 15000);
  const [language, change] = useState("de"),
    [setup, setSetup] = useState(false),
    [confirm, setConfirm] = useState(false);
  const user = boot?.user;
  locale(user?.prefs.lang || language, user?.prefs);
  const [systemDark, dark] = useState(
    matchMedia("(prefers-color-scheme: dark)").matches,
  );
  useEffect(() => {
    const q = matchMedia("(prefers-color-scheme: dark)"),
      handler = () => dark(q.matches);
    q.addEventListener("change", handler);
    return () => q.removeEventListener("change", handler);
  }, []);
  document.documentElement.dataset.theme =
    !user?.prefs.theme || user.prefs.theme === "system"
      ? systemDark
        ? "dark"
        : "light"
      : user.prefs.theme;
  useEffect(() => {
    function exit() {
      window.dispatchEvent(new Event("bob:hangup"));
      clearTabData();
      cache.clear();
      location.replace(location.pathname);
    }
    function ask() {
      setConfirm(true);
    }
    function restore(e: PageTransitionEvent) {
      if (e.persisted) exit();
    }
    window.addEventListener("bob:exit", exit);
    window.addEventListener("bob:confirm", ask);
    window.addEventListener("pageshow", restore);
    const bc = new BroadcastChannel("chatbob-session");
    bc.onmessage = (e) => {
      if (e.data !== tabId) exit();
    };
    return () => {
      window.removeEventListener("bob:exit", exit);
      window.removeEventListener("bob:confirm", ask);
      window.removeEventListener("pageshow", restore);
      bc.close();
    };
  }, []);
  function switched() {
    const chan = new BroadcastChannel("chatbob-session");
    chan.postMessage(tabId);
    chan.close();
  }
  async function logout() {
    window.dispatchEvent(new Event("bob:hangup"));
    clearTabData();
    const result = await post("logout");
    if (result.display && "serviceWorker" in navigator) {
      try {
        const scope = new URL("./task-notifications/", document.baseURI).href;
        const expected = new URL("./task-worker.js", document.baseURI).href;
        const registration =
          await navigator.serviceWorker.getRegistration(scope);
        if (
          registration?.scope === scope &&
          registration.active?.scriptURL === expected
        ) {
          registration.active.postMessage({
            type: "chatbob:signout",
            display: result.display,
          });
        }
      } catch {
        // A missing or disabled service worker must never block sign-out.
      }
    }
    switched();
    window.dispatchEvent(new Event("bob:exit"));
  }
  if (!boot)
    return error ? (
      <main className="authPage">
        <Issue error={error} retry={refetch} />
      </main>
    ) : (
      <Busy />
    );
  if (location.hash === "#oidc" || location.hash === "#oidc-error")
    return <OidcFinish switched={switched} />;
  if (!user)
    return (
      <Auth
        boot={boot}
        language={language}
        change={change}
        ready={(isSetup) => {
          switched();
          setSetup(isSetup);
          void refetch();
        }}
      />
    );
  if (user.state === "pending")
    return (
      <main className="authPage">
        <div className="login">
          <Brand />
          <h1>{t("Freigabe ausstehend", "Approval pending")}</h1>
          <p>
            {t(
              "Die Verwaltung prüft dein Konto. Diese Seite aktualisiert sich automatisch.",
              "An administrator will review your account. This page refreshes automatically.",
            )}
          </p>
          <button onClick={() => run(logout)}>
            <LogOut />
            {t("Abmelden", "Sign out")}
          </button>
        </div>
      </main>
    );
  return (
    <>
      <Suspense fallback={<Busy />}>
        <Workspace
          key={user.id}
          user={user}
          boot={boot}
          setup={setup}
          logout={() => run(logout)}
        />
      </Suspense>
      {confirm && <Confirm close={() => setConfirm(false)} />}
    </>
  );
}
class Safe extends Component<{ children: ReactNode }, { error: boolean }> {
  state = { error: false };
  static getDerivedStateFromError() {
    return { error: true };
  }
  render() {
    return this.state.error ? (
      <main className="authPage">
        <Issue
          error={t(
            "Ansicht konnte nicht geöffnet werden.",
            "Unable to open this view.",
          )}
          retry={() => location.reload()}
        />
      </main>
    ) : (
      this.props.children
    );
  }
}
// Keep public fragments out of the signed-in workspace and its account bootstrap.
const publicPage = /^#shared(?:\/|$)/.test(location.hash);
const token = publicPage ? location.hash.slice("#shared/".length) : "";
if (publicPage) history.replaceState(null, "", location.pathname + "#shared");
window.addEventListener("hashchange", () => {
  if (publicPage || /^#shared(?:\/|$)/.test(location.hash)) location.reload();
});
createRoot(document.getElementById("root")!).render(
  publicPage ? (
    <Safe>
      <SharedPage token={token} />
    </Safe>
  ) : (
    <QueryClientProvider client={cache}>
      <Safe>
        <Root />
      </Safe>
      <Toasts />
    </QueryClientProvider>
  ),
);
