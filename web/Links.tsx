import { useEffect, useState } from "react";
import { Copy, Globe, Link2Off } from "lucide-react";
import { date, del, good, post, t, url, useData } from "./api";
import { Action, Brand, Busy, CheckBox, Field, Issue, Modal } from "./ui";

type Row = { role: "user" | "assistant"; text: string };
type Choice = Row & { id: string; length: number };
type Entry = { id: string; created: number; expires: number };
type Inspection = {
  enabled: boolean;
  available: boolean;
  choices: Choice[];
  entries: Entry[];
};
type Snapshot = { messages: Row[]; expires: number };
type Preview = Snapshot & { ticket: string };
type Created = { url: string; id: string; expires: number };

function role(name: Row["role"]) {
  return name === "user" ? t("Frage", "Question") : t("Antwort", "Answer");
}

function TextOnly({ data }: { data: Snapshot }) {
  return (
    <div className="stack">
      {data.messages.map((row, i) => (
        <section className="stack" key={i} style={{ gap: 6 }}>
          <h3>{role(row.role)}</h3>
          <p
            className="break"
            style={{ whiteSpace: "pre-wrap", lineHeight: 1.55 }}
          >
            {row.text}
          </p>
        </section>
      ))}
      <small>
        {t("Gültig bis", "Expires")} {date(data.expires)}
      </small>
    </div>
  );
}

export default function Links({ chat, leaf }: { chat: string; leaf: string }) {
  const endpoint = "links/" + chat;
  const { data, refetch, error } = useData<Inspection>(
    endpoint + "?leaf=" + encodeURIComponent(leaf),
  );
  const [open, show] = useState(false);
  const [selected, choose] = useState<string[]>([]);
  const [hours, duration] = useState(24);
  const [preview, review] = useState<Preview>();
  const [created, published] = useState<Created>();
  const [confirmed, confirm] = useState(false);
  const [busy, working] = useState(false);
  if (error) return <Issue error={error} retry={() => refetch()} />;
  if (!data || (!data.enabled && !data.entries.length)) return null;
  const messages = data.choices
    .filter((row) => selected.includes(row.id))
    .map((row) => row.id);
  function reset() {
    choose([]);
    review(undefined);
    confirm(false);
    published(undefined);
  }
  function close() {
    if (busy) return;
    reset();
    show(false);
  }
  async function publish() {
    if (busy) return;
    working(true);
    try {
      const selection = { leaf, messages, hours };
      if (!preview) {
        review(await post<Preview>(endpoint + "/preview", selection));
        return;
      }
      const result = await post<Created>(endpoint + "/publish", {
        ...selection,
        ticket: preview.ticket,
        confirm: confirmed,
        audience: "public",
      });
      reset();
      published(result);
      await refetch();
    } finally {
      working(false);
    }
  }
  async function revoke(id: string) {
    working(true);
    try {
      await del(endpoint + "/" + id);
      if (created?.id === id) reset();
      await refetch();
      good(t("Link widerrufen", "Link revoked"));
    } finally {
      working(false);
    }
  }
  return (
    <>
      <button
        type="button"
        onClick={() => {
          show(true);
          void refetch();
        }}
      >
        <Globe />
        {t("Öffentliche Textlinks", "Public text links")}
        {data.entries.length ? " · " + data.entries.length : ""}
      </button>
      {open && (
        <Modal
          title={t("Öffentliche Textlinks", "Public text links")}
          size="medium"
          close={close}
        >
          <div className="stack">
            {created ? (
              <div className="stack">
                <p>
                  {t(
                    "Kopiere den Link jetzt. Nach dem Schließen ist nur noch der Widerruf möglich.",
                    "Copy the link now. After closing, you can only revoke it.",
                  )}
                </p>
                <Field
                  label={t(
                    "Link für alle mit der Adresse",
                    "Link for anyone with the address",
                  )}
                  hint={
                    t("Gültig bis", "Expires") + " " + date(created.expires)
                  }
                >
                  <input
                    readOnly
                    autoComplete="off"
                    value={created.url}
                    spellCheck={false}
                    onFocus={(e) => e.currentTarget.select()}
                  />
                </Field>
                <Action
                  className="primary"
                  onRun={async () => {
                    await navigator.clipboard.writeText(created.url);
                    good(t("Link kopiert", "Link copied"));
                  }}
                >
                  <Copy />
                  {t("Link kopieren", "Copy link")}
                </Action>
              </div>
            ) : data.enabled && data.available && data.choices.length > 0 ? (
              <div className="stack">
                {preview ? (
                  <>
                    <p>
                      {t(
                        "Diese Textauswahl kann jede Person mit dem Link ohne Anmeldung lesen. Kopien bleiben auch nach einem Widerruf erhalten.",
                        "Anyone with the link can read this text without signing in. Copies may remain after revocation.",
                      )}
                    </p>
                    <div
                      className="scroll block"
                      style={{ maxHeight: "40dvh" }}
                    >
                      <TextOnly data={preview} />
                    </div>
                    <CheckBox
                      value={confirmed}
                      disabled={busy}
                      onChange={confirm}
                      label={t(
                        "Ich habe den vollständigen Text geprüft. Er enthält keine vertraulichen Angaben und darf öffentlich geteilt werden.",
                        "I reviewed the entire text. It has no confidential information and may be shared publicly.",
                      )}
                    />
                  </>
                ) : (
                  <>
                    <p>
                      {t(
                        "Wähle einzelne Texte dieses Zweigs. Anhänge, Projektinhalte und Antworten mit privatem Kontext sind ausgeschlossen. Auffällige Zeilen werden ausgeblendet. Prüfe die Vorschau auf persönliche Angaben.",
                        "Choose text from this branch. Attachments, project data and answers using private context are excluded. Some sensitive lines are hidden. Check the preview for personal details.",
                      )}
                    </p>
                    <div
                      className="stack scroll block"
                      style={{ maxHeight: "36dvh" }}
                    >
                      {data.choices.map((row) => (
                        <CheckBox
                          key={row.id}
                          value={selected.includes(row.id)}
                          disabled={
                            busy ||
                            (!selected.includes(row.id) &&
                              selected.length >= 25)
                          }
                          onChange={(value) =>
                            choose(
                              value
                                ? [...selected, row.id]
                                : selected.filter((id) => id !== row.id),
                            )
                          }
                          label={
                            <span className="break">
                              <b>{role(row.role)}</b> · {row.text}
                              {row.length > 256 ? "…" : ""}
                            </span>
                          }
                        />
                      ))}
                    </div>
                    <Field label={t("Ablauf nach", "Expires after")}>
                      <select
                        value={hours}
                        disabled={busy}
                        onChange={(e) => duration(Number(e.target.value))}
                      >
                        <option value="1">{t("1 Stunde", "1 hour")}</option>
                        <option value="24">
                          {t("24 Stunden", "24 hours")}
                        </option>
                        <option value="168">{t("7 Tagen", "7 days")}</option>
                      </select>
                    </Field>
                  </>
                )}
                <div className="formbuttons">
                  {preview && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        review(undefined);
                        confirm(false);
                      }}
                    >
                      {t("Auswahl ändern", "Edit selection")}
                    </button>
                  )}
                  <Action
                    className="primary"
                    disabled={
                      busy || !messages.length || (!!preview && !confirmed)
                    }
                    onRun={publish}
                  >
                    {preview
                      ? t("Öffentlichen Link erstellen", "Create public link")
                      : t("Textvorschau prüfen", "Review text preview")}
                  </Action>
                </div>
              </div>
            ) : (
              <p>
                {t(
                  "Für diesen Zweig gibt es keine freigabefähigen Texte. Öffentliche Links sind nur für eigene dauerhafte Einzelchats ohne lokale Bindung verfügbar.",
                  "No text is eligible in this branch. Only your own permanent, unrestricted individual conversations are eligible.",
                )}
              </p>
            )}
            {data.entries.length > 0 && (
              <div className="stack">
                <h3>
                  {t("Aktive Links dieses Chats", "Active links for this chat")}
                </h3>
                {data.entries.map((entry, i) => (
                  <div className="entry wrap" key={entry.id}>
                    <div className="grow">
                      <strong>
                        {t("Link", "Link")} {data.entries.length - i} ·{" "}
                        {date(entry.created)}
                      </strong>
                      <div>
                        <small>
                          {t("Gültig bis", "Expires")} {date(entry.expires)}
                        </small>
                      </div>
                    </div>
                    <Action disabled={busy} onRun={() => revoke(entry.id)}>
                      <Link2Off />
                      {t("Widerrufen", "Revoke")}
                    </Action>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}

export function SharedPage({ token }: { token: string }) {
  const [snapshot, show] = useState<Snapshot>();
  const [unavailable, fail] = useState(false);
  useEffect(() => {
    const title = document.title;
    document.title = t("Öffentliche Textauswahl", "Public text selection");
    let closed = false;
    let timer = 0;
    let request: AbortController | undefined;
    function stop() {
      clearTimeout(timer);
      request?.abort();
      show(undefined);
    }
    async function load() {
      if (closed || document.hidden) return;
      if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
        fail(true);
        return;
      }
      const controller = new AbortController();
      request = controller;
      try {
        const response = await fetch(url("links/open"), {
          method: "POST",
          body: JSON.stringify({ token }),
          credentials: "omit",
          cache: "no-store",
          referrerPolicy: "no-referrer",
          redirect: "error",
          signal: controller.signal,
          headers: { "X-Chatbob": "1", "Content-Type": "application/json" },
        });
        if (!response.ok) throw Error();
        const value: Snapshot = await response.json();
        if (closed || controller.signal.aborted) return;
        show(value);
        fail(false);
        timer = window.setTimeout(() => void load(), 15000);
      } catch {
        if (!closed && !controller.signal.aborted) {
          show(undefined);
          fail(true);
        }
      }
    }
    function refresh() {
      stop();
      void load();
    }
    window.addEventListener("pagehide", stop);
    window.addEventListener("pageshow", refresh);
    document.addEventListener("visibilitychange", refresh);
    void load();
    return () => {
      closed = true;
      document.title = title;
      stop();
      window.removeEventListener("pagehide", stop);
      window.removeEventListener("pageshow", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [token]);
  return (
    <main className="scroll" style={{ height: "100dvh" }}>
      <article
        className="stack"
        style={{
          maxWidth: 760,
          margin: "0 auto",
          padding: "clamp(20px,5vw,56px) clamp(18px,4vw,36px)",
          gap: 26,
        }}
      >
        <Brand />
        <h1>{t("Öffentliche Textauswahl", "Public text selection")}</h1>
        {unavailable ? (
          <p role="alert">
            {t(
              "Dieser Link ist nicht verfügbar, abgelaufen oder widerrufen.",
              "This link is unavailable, expired or revoked.",
            )}
          </p>
        ) : snapshot ? (
          <TextOnly data={snapshot} />
        ) : (
          <Busy />
        )}
      </article>
    </main>
  );
}
