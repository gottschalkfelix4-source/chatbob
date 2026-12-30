import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Cookie, ShieldCheck, X } from "lucide-react";
import { type Offer } from "./browserSession";
import { t } from "./api";
import { Icon } from "./ui";

function kind(value: string) {
  const kinds: Record<string, string> = {
    Document: t("Seite", "Page"),
    Script: "JavaScript",
    Image: t("Bild", "Image"),
    Font: t("Schrift", "Font"),
    Stylesheet: "CSS",
    XHR: t("Seitenanfrage", "Page request"),
    Fetch: t("Seitenanfrage", "Page request"),
  };
  return kinds[value] ?? value;
}
export function BrowserRequests({
  requests,
  busy,
  decide,
  warnings,
}: {
  requests: Offer[];
  busy: boolean;
  decide: (offer: Offer[], approve: boolean) => void;
  warnings: { key: string; limit: string }[];
}) {
  const head = useRef<HTMLHeadingElement>(null);
  const [unlocked, setUnlocked] = useState("");
  const first = requests[0];
  const grouped = requests.slice(0, 8);
  const batch = grouped.length > 1 && grouped.every((r) => r.asset);
  const fingerprint = requests.map((r) => r.ticket).join("/");
  useEffect(() => {
    // Prevent a second click on page content from approving a newly appeared request.
    const timer = window.setTimeout(() => setUnlocked(fingerprint), 400);
    return () => window.clearTimeout(timer);
  }, [fingerprint]);
  useEffect(() => {
    if (!first) return;
    head.current?.focus({ preventScroll: true });
    head.current?.scrollIntoView({ block: "nearest" });
  }, [first?.ticket]);
  if (!first) return null;
  const sending = first.method === "POST";
  const single = requests.length === 1;
  return (
    <section className="browserGate" aria-labelledby="gate-title">
      <div className="row wrap">
        <ShieldCheck aria-hidden="true" />
        <h3 ref={head} tabIndex={-1} id="gate-title">
          {single
            ? sending
              ? t("Übertragung prüfen", "Review submission")
              : t("Abruf prüfen", "Review request")
            : t("Offene Anfragen", "Pending requests") +
              " (" +
              requests.length +
              ")"}
        </h3>
        <span className="grow" />
        {!single && (
          <button disabled={busy} onClick={() => decide(requests, false)}>
            {t("Alle ablehnen", "Deny all")}
          </button>
        )}
      </div>
      <div className="gateList">
        {requests.map((r, i) => (
          <div className="gateLine" key={r.ticket}>
            <div className="gateInfo">
              <div className="row wrap">
                <strong>{r.method}</strong> {kind(r.kind)}
                {(r.cookies || r.account) && (
                  <span>
                    <Cookie aria-hidden="true" />{" "}
                    {r.cookies && r.account
                      ? t(
                          "Cookies und Anmeldedaten",
                          "Cookies and authentication",
                        )
                      : r.cookies
                        ? t("Sitzungscookies", "Session cookies")
                        : t("Anmeldedaten", "Authentication")}
                  </span>
                )}
              </div>
              <bdi dir="ltr">{r.url}</bdi>
              {r.method === "POST" && (
                <>
                  <span>
                    {r.type || t("Daten", "Data")} · {r.size} Byte
                  </span>
                  {r.fields.length > 0 && (
                    <span>
                      {t("Felder", "Fields")} · {r.fields.join(", ")}
                    </span>
                  )}
                  <p>
                    {t(
                      "Der Versand kann eine verbindliche Aktion auslösen. Hier siehst du keine Feldwerte.",
                      "Submitting can trigger a binding action. Field values are hidden here.",
                    )}
                  </p>
                </>
              )}
            </div>
            <div className="row wrap">
              {single ? (
                <button disabled={busy} onClick={() => decide([r], false)}>
                  {t("Ablehnen", "Deny")}
                </button>
              ) : (
                <Icon
                  disabled={busy}
                  label={t("Ablehnen", "Deny") + " " + (i + 1)}
                  onClick={() => decide([r], false)}
                >
                  <X />
                </Icon>
              )}
              <button
                className={single ? "primary" : ""}
                disabled={busy || fingerprint !== unlocked}
                onClick={() => decide([r], true)}
              >
                {r.method === "GET"
                  ? t("Einmal abrufen", "Fetch once")
                  : t("Einmal senden", "Send once")}
                <ArrowUpRight aria-hidden="true" />
              </button>
            </div>
          </div>
        ))}
      </div>
      <div className="row wrap">
        <small className="grow">
          {t(
            "Nur die aufgeführten Anfragen. Externe Kosten sind unbekannt.",
            "Only the listed requests. External costs are unknown.",
          )}
        </small>
        {batch && (
          <button
            className="primary"
            disabled={busy || fingerprint !== unlocked}
            onClick={() => decide(grouped, true)}
          >
            {t("Dateien", "Files") +
              " 1–" +
              grouped.length +
              " " +
              t("einmal laden", "· load once")}
          </button>
        )}
      </div>
      {warnings.length > 0 && (
        <small role="status">
          {t("Kontingent fast ausgeschöpft", "Quota nearly exhausted")} ·{" "}
          {warnings.map((w) => w.limit + " (" + w.key + ")").join(", ")}
        </small>
      )}
    </section>
  );
}
