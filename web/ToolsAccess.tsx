import { useState } from "react";
import { Database, Eye, Play, Trash2, Unplug } from "lucide-react";
import { call, date, del, invalidate, post, t, useData, type Obj } from "./api";
import { useHub } from "./state";
import { Action, Busy, Issue } from "./ui";

const refresh = () =>
  invalidate("tools", "tool-actions", "tool-rules", "tool-access");
export function SavedResult({ item }: { item: Obj }) {
  const [shown, show] = useState<Obj>();
  const root = "tool-actions/" + item.id;
  return (
    <div className="stack tight">
      <small>
        {t("Verfügbar bis", "Available until")} {date(item.expires)}
      </small>
      <div className="row wrap">
        <Action
          onRun={async () =>
            show(shown ? undefined : await call(root + "/result"))
          }
        >
          <Eye />
          {shown
            ? t("Ausblenden", "Hide")
            : t("Ergebnis anzeigen", "View result")}
        </Action>
        {item.source && (
          <Action
            onRun={async () => {
              if (item.indexed) {
                if (
                  !confirm(
                    t(
                      "Nur den lokalen Suchindex entfernen? Das gespeicherte Ergebnis bleibt erhalten.",
                      "Remove just the local search index? The stored result is kept.",
                    ),
                  )
                )
                  return;
                await del(root + "/index");
              } else await post(root + "/index");
              await refresh();
            }}
          >
            <Database />
            {item.indexed
              ? t("Suchindex entfernen", "Remove search index")
              : t("Lokal durchsuchbar machen", "Enable local search")}
          </Action>
        )}
        <Action
          className="danger"
          onRun={async () => {
            if (
              !confirm(
                t(
                  "Gespeichertes Ergebnis und Suchindex löschen? Chatantworten, Zugang und Leseregeln bleiben erhalten.",
                  "Delete the result and search index? Chat replies, access and read rules are retained.",
                ),
              )
            )
              return;
            await del(root + "/result");
            show(undefined);
            await refresh();
          }}
        >
          <Trash2 />
          {t("Ergebnis löschen", "Delete result")}
        </Action>
      </div>
      {shown && (
        <pre className="toolRun">{JSON.stringify(shown.result, null, 2)}</pre>
      )}
      {item.source && (
        <small>
          {item.indexed
            ? t(
                "Der persönliche Suchindex ist aktiv. Im Rechercheplan kannst du gezielt eine Fundstelle auswählen.",
                "Your personal index is active. Select a matching passage in the research plan.",
              )
            : t(
                "Mit dem optionalen Suchindex lassen sich längere Ergebnisse bis zum Ablauf lokal durchsuchen.",
                "Create an optional index to search longer results locally until they expire.",
              )}
        </small>
      )}
    </div>
  );
}

export function AccessList({
  tools,
  start,
}: {
  tools: Obj[];
  start: (tool: Obj) => void;
}) {
  const h = useHub();
  const keys = useData<Obj[]>("tool-access", 15000);
  const rules = useData<Obj[]>("tool-rules", 15000);
  if (keys.error || rules.error)
    return <Issue error={keys.error || rules.error} />;
  if (!keys.data || !rules.data) return <Busy />;
  return (
    <section className="stack toolAccess">
      <h3>{t("Persönliche Zugänge", "Personal access")}</h3>
      {!keys.data.length && (
        <p>{t("Keine persönlichen Zugänge.", "No personal connections.")}</p>
      )}
      {keys.data.map((key) => (
        <div key={key.id} className="entry">
          <div className="entryName">
            <strong>{key.name}</strong>
            <small>
              {key.available
                ? t("Verbunden", "Connected")
                : t("Nicht mehr verfügbar", "No longer available")}{" "}
              · {date(key.created)}
            </small>
          </div>
          <Action
            onRun={async () => {
              if (
                !confirm(
                  t(
                    "Zugang trennen und eigene Ergebnisse, Suchindizes und Leseregeln löschen?",
                    "Disconnect and delete your results, search indexes and read rules?",
                  ),
                )
              )
                return;
              await del("tools/" + key.tool + "/credential?ifMatch=" + key.id);
              await refresh();
            }}
          >
            <Unplug />
            {t("Trennen", "Disconnect")}
          </Action>
        </div>
      ))}
      <h3>{t("Meine Leseregeln", "My read rules")}</h3>
      <small>
        {t(
          "Diese Regeln gelten nur für denselben kostenfreien GET-Aufruf mit identischer Eingabe, Ziel und Kontext. Jeder Abruf wird von dir gestartet.",
          "Each rule applies only to the same free GET request, input, target and context. You start each call.",
        )}
      </small>
      {!rules.data.length && (
        <p>{t("Keine aktiven Leseregeln.", "No active read rules.")}</p>
      )}
      {rules.data.map((rule) => {
        const tool = tools.find(
          (x) =>
            x.id === rule.tool && x.rev === rule.rev && x.connected && x.active,
        );
        const same =
          !h.temp &&
          (h.project?.id || h.chat?.project || null) === rule.project &&
          (h.cid || null) === rule.chat &&
          !!h.local === rule.local;
        return (
          <details key={rule.id} className="expand">
            <summary>
              {rule.name} · {t("bis", "until")} {date(rule.expires)}
            </summary>
            <div className="stack tight">
              {rule.available && tool ? (
                <>
                  <small>
                    {rule.localPolicy
                      ? t("Nur lokal", "Local only")
                      : t("Standard", "Standard")}{" "}
                    ·{" "}
                    {rule.chat
                      ? t("Gespräch", "Chat")
                      : rule.project
                        ? t("Projekt", "Project")
                        : t("Ohne Gespräch", "No chat")}{" "}
                    · v{rule.rev}
                  </small>
                  <code className="route">{rule.target}</code>
                  <pre className="toolRun">
                    {JSON.stringify(rule.args, null, 2)}
                  </pre>
                  {!same && (
                    <small>
                      {t(
                        "Zum erneuten Aufruf den ursprünglichen Kontext öffnen.",
                        "Return to the original context to reuse this request.",
                      )}
                    </small>
                  )}
                </>
              ) : (
                <small>
                  {t(
                    "Die Regel ist nicht mehr ausführbar. Du kannst sie widerrufen.",
                    "This rule is no longer available for use. You can revoke it.",
                  )}
                </small>
              )}
              <div className="row wrap">
                {rule.available && tool && same && (
                  <button
                    type="button"
                    onClick={() =>
                      start({
                        ...tool,
                        releaseId: rule.release,
                        savedRule: rule,
                      })
                    }
                  >
                    <Play />
                    {t("Erneut prüfen", "Review again")}
                  </button>
                )}
                <Action
                  onRun={async () => {
                    await del("tools/" + rule.tool + "/rule?ruleId=" + rule.id);
                    await refresh();
                  }}
                >
                  {t("Diese Leseregel widerrufen", "Revoke this read rule")}
                </Action>
              </div>
            </div>
          </details>
        );
      })}
    </section>
  );
}
