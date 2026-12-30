import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowRight, CalendarClock } from "lucide-react";
import { ApiError, cache, invalidate, post, t, useData, type Obj } from "./api";
import { useHub } from "./state";
import { Busy, Field, Issue, Modal } from "./ui";
import { type TaskChange, matchTask } from "./taskIntent";
import { movedStart, wallTime } from "./taskSchedule";
import { channelName, occurrenceLabel } from "./taskLabels";
import { price } from "./TaskChannels";

type Props = {
  d: Obj;
  intent: TaskChange;
  edit: (o: Obj) => ReactNode;
};

export default function TaskMove(props: Props) {
  const h = useHub();
  const { data, error, refetch } = useData<Obj[]>("tasks?owner=" + h.user.id);
  if (error || !data)
    return (
      <Modal title={t("Aufgaben", "Tasks")} close={h.close}>
        {error ? <Issue error={error} retry={refetch} /> : <Busy />}
      </Modal>
    );
  const tasks = data.filter(
    (a) =>
      props.intent.action === "edit" ||
      (a.next &&
        a.state === "active" &&
        !a.unavailable &&
        a.schedule.repeat !== "event"),
  );
  return <Choose {...props} tasks={tasks} />;
}

function Choose({ d, intent, tasks, edit }: Props & { tasks: Obj[] }) {
  const h = useHub();
  const moving = intent.action === "move";
  const [picked, choose] = useState<string>(
    () =>
      d.move?.id ||
      matchTask(
        intent.title,
        tasks.map(({ id, title }) => ({ id, title })),
      ) ||
      "",
  );
  const a = tasks.find((x) => x.id === picked);
  if (!moving && a) return edit(a);
  return (
    <Modal
      title={
        moving
          ? t("Termin verschieben", "Move appointment")
          : t("Aufgabe bearbeiten", "Edit task")
      }
      close={h.close}
      size="medium"
    >
      <div className="taskForm stack">
        {!tasks.length || (d.move && !a) ? (
          <p role="status">
            {moving
              ? t(
                  "Kein aktiver Termin verfügbar. Prüfe, ob die Aufgabe pausiert ist oder der Dateizugriff fehlt.",
                  "No active appointment available. Check for paused tasks or missing file access.",
                )
              : t("Keine Aufgaben vorhanden.", "No tasks found.")}
          </p>
        ) : (
          <>
            {!d.move && (
              <Field
                label={t("Aufgabe auswählen", "Choose task")}
                hint={
                  !a
                    ? t(
                        "Wähle die gemeinte Aufgabe anhand von Titel und Termin.",
                        "Select the task by title and date.",
                      )
                    : undefined
                }
              >
                <select
                  value={a?.id || ""}
                  onChange={(e) => choose(e.target.value)}
                >
                  <option value="">
                    {t("Bitte auswählen", "Choose a task")}
                  </option>
                  {tasks.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.title}
                      {x.project ? " · " + x.project.name : ""}
                      {x.next
                        ? " · " + occurrenceLabel(x.next, x.schedule.zone)
                        : ""}
                      {x.file ? " · " + x.file.name : ""}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {a && moving && (
              <MoveFields
                key={a.id + "." + a.rev + "." + a.next}
                a={a}
                when={intent.when}
                d={d}
              />
            )}
          </>
        )}
        {!a && (
          <div className="formbuttons">
            <button type="button" onClick={h.close}>
              {t("Abbrechen", "Cancel")}
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}

function MoveFields({ a, when, d }: { a: Obj; when: string; d: Obj }) {
  const h = useHub(),
    tz = a.schedule.zone;
  const [start, change] = useState(() =>
    when ? movedStart(when, tz, a.next) : wallTime(new Date(a.next), tz),
  );
  const [fold, choose] = useState("ask");
  const [plan, preview] = useState<Obj>();
  const [error, issue] = useState<unknown>();
  const [busy, disable] = useState(false);
  const submit = useRef<HTMLButtonElement>(null);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useEffect(() => {
    if (!busy && plan) submit.current?.focus();
  }, [plan, busy]);
  function setTime(next: string, offset = "ask") {
    change(next);
    choose(offset);
    preview(undefined);
    issue(undefined);
  }
  async function send() {
    if (busy || !start) return;
    disable(true);
    issue(undefined);
    try {
      const data = await post(
        "tasks/" + a.id + "/move/" + (plan ? "confirm" : "preview"),
        {
          owner: h.user.id,
          rev: a.rev,
          start,
          fold,
          preview: plan?.preview,
        },
      );
      if (!active.current) return;
      if (!plan) {
        preview(data);
        return;
      }
      cache.setQueryData(["task-saved", h.user.id], data.id);
      d.onSaved?.();
      h.go("tasks");
      await invalidate("tasks", "notifications");
    } catch (e) {
      if (active.current) {
        issue(e);
        preview(undefined);
      }
    } finally {
      if (active.current) disable(false);
    }
  }
  const tomorrow = () => {
    const wall = new Date(wallTime(new Date(a.next), tz) + "Z");
    wall.setUTCDate(wall.getUTCDate() + 1);
    setTime(wall.toISOString().slice(0, 16));
  };
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.repeat || e.nativeEvent.isComposing))
          e.preventDefault();
      }}
    >
      <div className="taskMoveTime">
        <CalendarClock aria-hidden />
        <div>
          <strong>{a.title}</strong>
          <p>
            {t("Bisher", "Current")} · {occurrenceLabel(a.next, tz)}
          </p>
          <small>
            {tz}
            {a.project ? " · " + a.project.name : ""}
          </small>
        </div>
      </div>
      {a.schedule.repeat !== "once" && (
        <small>
          {t(
            "Nur dieser Termin ändert sich. Für die ganze Serie wähle „Bearbeiten“.",
            "Only this occurrence will move. Choose Edit for the entire series.",
          )}
        </small>
      )}
      {when && !start && (
        <p role="status">
          {t(
            "Wann genau? Trage die neue Uhrzeit in der Zeitzone dieser Aufgabe ein.",
            "Enter the new time in the task’s time zone.",
          )}
        </p>
      )}
      <fieldset className="stack" disabled={busy}>
        <Field label={t("Neuer Termin", "New date and time")}>
          <input
            required
            type="datetime-local"
            value={start}
            onChange={(e) => setTime(e.target.value)}
          />
        </Field>
        <div className="row wrap taskMoveQuick">
          {[15, 60].map((minutes) => (
            <button
              type="button"
              key={minutes}
              onClick={() =>
                setTime(wallTime(new Date(a.next + minutes * 60000), tz))
              }
            >
              {minutes === 15
                ? t("15 Minuten später", "15 minutes later")
                : t("1 Stunde später", "1 hour later")}
            </button>
          ))}
          <button type="button" onClick={tomorrow}>
            {t("1 Tag später", "1 day later")}
          </button>
        </div>
        <Field
          label={t(
            "Doppelte Uhrzeit bei Zeitumstellung",
            "Repeated local time",
          )}
        >
          <select value={fold} onChange={(e) => setTime(start, e.target.value)}>
            <option value="ask">
              {t("Bei Bedarf nachfragen", "Ask if necessary")}
            </option>
            <option value="first">
              {t("Erste Uhrzeit", "First occurrence")}
            </option>
            <option value="second">
              {t("Zweite Uhrzeit", "Second occurrence")}
            </option>
          </select>
        </Field>
      </fieldset>
      {plan && (
        <div className="callout taskPreview" role="status">
          <strong>
            {t("Neuer Termin", "New appointment")} ·{" "}
            {occurrenceLabel(plan.move.at, tz)}
          </strong>
          {plan.following && (
            <p>
              {t("Danach wie geplant", "Back on schedule")} ·{" "}
              {occurrenceLabel(plan.following, tz)}
            </p>
          )}
          <p>
            {plan.owner} · {channelName(a.schedule.channel)}
            {a.schedule.channel === "email" ? " · " + plan.target : ""}
          </p>
          {plan.source && (
            <p>
              {plan.source.name} · v{plan.source.rev}
              {plan.anchor && " · " + plan.anchor}
            </p>
          )}
          <p>
            {t("Ohne Modellaufruf", "No model call")} ·{" "}
            {t("Je Zustellung", "Per delivery")} {price(plan.cost)}
          </p>
        </div>
      )}
      {error != null && <Issue error={error} />}
      {error instanceof ApiError && [409, 428].includes(error.status) && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void invalidate("tasks")}
        >
          {t("Aktuellen Termin laden", "Load current appointment")}
        </button>
      )}
      <div className="formbuttons">
        <button type="button" onClick={h.close} disabled={busy}>
          {t("Abbrechen", "Cancel")}
        </button>
        <button
          ref={submit}
          className="primary"
          type="submit"
          disabled={busy || !start}
        >
          {plan
            ? t("Termin verschieben", "Move appointment")
            : t("Vorschau", "Preview")}
          <ArrowRight aria-hidden />
        </button>
      </div>
    </form>
  );
}
