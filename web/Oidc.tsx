import { useState } from "react";
import {
  ArrowUpRight,
  KeyRound,
  Link2,
  ShieldCheck,
  Unlink,
} from "lucide-react";
import {
  fail,
  good,
  invalidate,
  post,
  put,
  run,
  t,
  useData,
  type Obj,
} from "./api";
import { Action, Brand, Busy, CheckBox, Field, Issue } from "./ui";

interface State {
  enabled: boolean;
  callback: string;
  linked: number;
  issuer?: string;
  clientId?: string;
  confidential?: boolean;
  revision?: string;
  internal?: boolean;
  allowedInternal: boolean;
}

export default function OidcAdmin() {
  const result = useData<State>("admin/oidc");
  if (result.error)
    return <Issue error={result.error} retry={result.refetch} />;
  if (!result.data) return <Busy />;
  return (
    <Configuration key={result.data.revision || "off"} current={result.data} />
  );
}

function Configuration({ current }: { current: State }) {
  const [issuer, setIssuer] = useState(current.issuer || "");
  const [internal, setInternal] = useState(current.internal || false);
  const [preview, setPreview] = useState<Obj>();
  const [approved, approve] = useState(false);
  const [busy, working] = useState(false);
  const target = issuer.trim();
  const matches = preview?.issuer === target && preview?.internal === internal;
  function reset() {
    setPreview(undefined);
    approve(false);
  }
  async function refresh() {
    await invalidate(
      "admin/oidc",
      "oidc/identity",
      "boot",
      "sessions",
      "admin/state",
    );
  }
  return (
    <section className="stack wide">
      <div className="subheading">
        <h2>{t("Zentrale Anmeldung", "Single sign-on")}</h2>
        <span className="caption">
          {current.enabled ? t("Aktiv", "Enabled") : t("Aus", "Off")}
        </span>
      </div>
      <p>
        {t(
          "OpenID Connect ergänzt die lokale Anmeldung. Mitglieder verknüpfen ihr bestehendes Konto mit einer bestätigten Identität unter Anmeldung und Geräte.",
          "OpenID Connect adds another way to sign in. Members link a verified identity to their existing account under Sign-in and devices.",
        )}
      </p>
      {!current.callback ? (
        <Issue
          error={t(
            "Für SSO am Server CHATBOB_ORIGIN und CHATBOB_HTTPS=1 einrichten.",
            "Configure CHATBOB_ORIGIN and CHATBOB_HTTPS=1 on the server first.",
          )}
        />
      ) : (
        <>
          <div className="stack tight">
            <strong>
              {t(
                "Rückrufadresse für den Anbieter",
                "Callback URL for the provider",
              )}
            </strong>
            <code className="route">{current.callback}</code>
            <span className="caption">
              {t(
                "Diese Adresse exakt registrieren. Benötigt werden Authorization Code, PKCE S256 und die Berechtigungen openid und email.",
                "Register this exact URL. The client needs authorization code, PKCE S256 and the openid and email scopes.",
              )}
            </span>
          </div>
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy || !approved || !matches) return;
              const form = e.currentTarget;
              const fields = Object.fromEntries(new FormData(form));
              working(true);
              try {
                await put("admin/oidc", {
                  ...fields,
                  issuer: target,
                  internal,
                  revision: current.revision || "",
                  ips: preview?.ips,
                  approved,
                });
                form.reset();
                reset();
                await refresh();
                good(
                  t(
                    "Anbieter geprüft und gespeichert",
                    "Provider verified and saved",
                  ),
                );
              } catch (error) {
                fail(error);
              } finally {
                working(false);
              }
            }}
          >
            <Field
              label={t("Herausgeber (Issuer)", "Issuer")}
              hint={t(
                "HTTPS-Adresse aus der OIDC-Konfiguration des Anbieters.",
                "HTTPS URL from the provider’s OIDC configuration.",
              )}
            >
              <input
                required
                type="url"
                readOnly={current.enabled}
                placeholder="https://login.example.org"
                autoComplete="off"
                value={issuer}
                onChange={(e) => {
                  setIssuer(e.target.value);
                  reset();
                }}
              />
            </Field>
            <CheckBox
              label={t(
                "Interner Anbieter im privaten Netz",
                "Internal provider on a private network",
              )}
              value={internal}
              disabled={current.enabled || !current.allowedInternal}
              onChange={(x) => {
                setInternal(x);
                reset();
              }}
            />
            <Field label="Client ID">
              <input
                required
                readOnly={current.enabled}
                name="clientId"
                defaultValue={current.clientId}
                autoComplete="off"
                maxLength={240}
              />
            </Field>
            <Field
              label={t("Client-Geheimnis", "Client secret")}
              hint={
                current.confidential
                  ? t(
                      "Beim Aktualisieren erneut eingeben. Die bisherige Eingabe bleibt verborgen.",
                      "Re-enter to update the configuration. The previous value is never shown.",
                    )
                  : t(
                      "Bei öffentlichen Clients leer lassen.",
                      "Leave blank for public clients.",
                    )
              }
            >
              <input
                type="password"
                name="clientSecret"
                required={!!current.confidential}
                autoComplete="new-password"
                maxLength={4096}
              />
            </Field>
            <div className="row">
              <Action
                disabled={!target || busy}
                onRun={async () => {
                  reset();
                  setPreview(
                    await post("admin/oidc/preview", {
                      issuer: target,
                      internal,
                    }),
                  );
                }}
              >
                {t("Adresse prüfen", "Check address")}
              </Action>
            </div>
            {matches && (
              <>
                <code className="route">{preview?.ips.join(", ")}</code>
                <CheckBox
                  label={t(
                    "Ziel freigeben und OIDC-Metadaten sowie öffentliche Schlüssel abrufen.",
                    "Approve this destination and fetch OIDC metadata and public keys.",
                  )}
                  value={approved}
                  onChange={approve}
                />
              </>
            )}
            <button
              type="submit"
              className="primary"
              disabled={!matches || !approved || busy}
            >
              <ShieldCheck />
              {busy
                ? t("Prüfung läuft …", "Checking…")
                : t("Prüfen und aktivieren", "Verify and enable")}
            </button>
          </form>
        </>
      )}
      {current.enabled && (
        <div className="stack tight">
          <h3>
            {t("Verknüpfungen", "Linked identities")} · {current.linked}
          </h3>
          <p className="caption">
            {t(
              "Das Abschalten entfernt alle Verknüpfungen und beendet zentrale Sitzungen. Für einen Wechsel des Anbieters zuerst abschalten.",
              "Disabling removes all identity links and ends SSO sessions. Disable the current provider before switching.",
            )}
          </p>
          <Action
            onRun={async () => {
              if (
                !confirm(
                  t(
                    "Zentrale Anmeldung abschalten und alle Verknüpfungen entfernen?",
                    "Disable SSO and remove all identity links?",
                  ),
                )
              )
                return;
              await post("admin/oidc/disable", {
                revision: current.revision,
                confirm: true,
              });
              await refresh();
              good(t("Zentrale Anmeldung abgeschaltet", "SSO disabled"));
            }}
          >
            <Unlink />
            {t("SSO abschalten", "Disable SSO")}
          </Action>
        </div>
      )}
    </section>
  );
}

async function begin(params: Obj) {
  const result = await post("oidc/start", params);
  const url = new URL(result.url);
  if (url.protocol !== "https:")
    throw Error(t("Ungültige Adresse", "Invalid URL"));
  location.assign(url.href);
}

export function OidcLogin() {
  return (
    <Action className="tall" onRun={() => begin({ purpose: "login" })}>
      <KeyRound />
      {t("Zentral anmelden", "Sign in with SSO")}
      <ArrowUpRight />
    </Action>
  );
}

export function OidcIdentity() {
  const result = useData<Obj>("oidc/identity");
  const current = result.data;
  const [busy, setBusy] = useState(false);
  if (result.error)
    return <Issue error={result.error} retry={result.refetch} />;
  if (!current?.enabled && !current?.linked) return null;
  const linked = current.linked;
  return (
    <details className="expand">
      <summary>
        {t("Zentrale Anmeldung", "Single sign-on")} ·{" "}
        {linked ? t("Verknüpft", "Linked") : t("Einrichten", "Set up")}
      </summary>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (busy) return;
          const form = e.currentTarget;
          const data = Object.fromEntries(new FormData(form));
          setBusy(true);
          run(async () => {
            try {
              if (linked) {
                await post("oidc/unlink", data);
                form.reset();
                await invalidate("oidc/identity", "sessions");
                good(t("Verknüpfung entfernt", "Identity unlinked"));
              } else {
                await begin({ purpose: "link", ...data });
              }
            } finally {
              setBusy(false);
            }
          });
        }}
      >
        <code className="route">{current.issuer}</code>
        <p>
          {linked
            ? t(
                "Dein lokales Passwort bleibt gültig. Beim Trennen werden andere Sitzungen und persönliche API-Schlüssel widerrufen.",
                "Your local password stays valid. Unlinking revokes other sessions and personal API keys.",
              )
            : t(
                "Bestätige dein lokales Passwort und melde dich danach beim Anbieter an. Die dort bestätigte E-Mail-Adresse muss mit deinem Konto übereinstimmen. Andere Sitzungen und persönliche API-Schlüssel werden bei der Verknüpfung widerrufen.",
                "Confirm your local password, then sign in with the provider. The verified email address must match your account. Linking revokes other sessions and personal API keys.",
              )}
        </p>
        <Field label={t("Lokales Passwort", "Local password")}>
          <input
            type="password"
            name="password"
            autoComplete="current-password"
            required
          />
        </Field>
        <Field
          label={t("Zweiter Faktor, falls aktiv", "Second factor if enabled")}
        >
          <input name="otp" autoComplete="one-time-code" />
        </Field>
        <button type="submit" disabled={busy}>
          {linked ? (
            <>
              <Unlink />
              {t("Verknüpfung entfernen", "Unlink account")}
            </>
          ) : (
            <>
              <Link2 />
              {t("Zum Anbieter", "Continue to provider")}
            </>
          )}
        </button>
      </form>
    </details>
  );
}

export function OidcFinish({ switched }: { switched: () => void }) {
  const failed = location.hash === "#oidc-error";
  const info = useData<Obj>(failed ? "" : "oidc/pending");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const data = info.data;
  function back() {
    history.replaceState(null, "", location.pathname);
    location.reload();
  }
  return (
    <main className="authPage">
      <section className="login">
        <Brand />
        <h1>{t("Zentrale Anmeldung", "Single sign-on")}</h1>
        {failed || info.error ? (
          <div className="stack">
            <Issue
              error={t(
                "Die Identität konnte nicht bestätigt werden. Melde dich lokal an und prüfe deine Verknüpfung unter Anmeldung und Geräte.",
                "Could not verify this identity. Sign in locally and check your link under Sign-in and devices.",
              )}
            />
            <button onClick={back}>
              {t("Zurück zu Chatbob", "Back to Chatbob")}
            </button>
          </div>
        ) : !data ? (
          <Busy />
        ) : (
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy) return;
              const fields = Object.fromEntries(new FormData(e.currentTarget));
              setBusy(true);
              setError("");
              try {
                await post("oidc/finish", { confirm: true, ...fields });
                switched();
                back();
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <p>
              {data.link
                ? t(
                    "Diese bestätigte Identität mit deinem Chatbob-Konto verknüpfen?",
                    "Link this verified identity to your Chatbob account?",
                  )
                : t(
                    "Mit diesem Konto fortfahren?",
                    "Continue with this account?",
                  )}
            </p>
            <strong>{data.email}</strong>
            {data.mfa && (
              <Field
                label={t(
                  "Zweiter Faktor oder Ersatzcode",
                  "Second factor or recovery code",
                )}
              >
                <input name="otp" required autoComplete="one-time-code" />
              </Field>
            )}
            {error && <Issue error={error} />}
            <button className="primary tall" type="submit" disabled={busy}>
              {data.link
                ? t("Verknüpfen", "Link account")
                : t("Anmelden", "Sign in")}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                try {
                  await post("oidc/finish", { confirm: false });
                } finally {
                  back();
                }
              }}
            >
              {t("Abbrechen", "Cancel")}
            </button>
          </form>
        )}
      </section>
    </main>
  );
}
