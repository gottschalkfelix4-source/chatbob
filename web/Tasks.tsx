import { useEffect, useRef, useState } from "react";
import { skipToken, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import TaskEvents from "./TaskEvents";
import TaskMove from "./TaskMove";
import { taskChange, taskSource, watchIntent } from "./taskIntent";
import { channelName, occurrenceLabel } from "./taskLabels";
import {
  Clock,
  CalendarClock,
  Bell,
  Play,
  Pause,
  Plus,
  Pencil,
  Trash2,
  ArrowRight,
  History,
  Check,
  FileText,
  AlarmClock,
  Mail,
  MailOpen,
  X,
} from "lucide-react";
import { useHub } from "./state";
import { displayError } from "./errorMessages";
import {
  type Obj,
  type Ref,
  ApiError,
  call,
  post,
  del,
  put,
  t,
  date,
  run,
  readableState,
  useData,
  invalidate,
  cache,
} from "./api";
import {
  Action,
  Drop,
  Icon,
  CheckBox,
  Tabs,
  Empty,
  Busy,
  Issue,
  Modal,
  Field,
} from "./ui";
import {
  zone,
  parseTask,
  displayWeekdays,
  nextWorkdayStart,
} from "./taskSchedule";
import TaskChannels, { price } from "./TaskChannels";
import "./tasks.css";
export { zone, wallTime, parseTask } from "./taskSchedule";
const days = () =>
  t(
    "Montag Dienstag Mittwoch Donnerstag Freitag Samstag Sonntag",
    "Monday Tuesday Wednesday Thursday Friday Saturday Sunday",
  ).split(" ");
export function TaskNotifications() {
  const h = useHub();
  const [unread, filter] = useState(false),
    [pages, page] = useState<string[]>([]);
  const before = pages.at(-1);
  const owner = "?owner=" + h.user.id;
  const path =
    "notifications/feed" +
    owner +
    (before ? "&before=" + encodeURIComponent(before) : "") +
    (unread ? "&unread=true" : "");
  const { data, error, refetch } = useData<Obj>(
    h.can("tasks") ? path : "",
    30000,
  );
  const items: Obj[] = data?.items || [];
  async function mark(id: string, read = true) {
    try {
      const changed = await post("notifications/read" + owner, { id, read });
      if (id === "all" || (unread && read && items.length === 1)) page([]);
      return changed.item;
    } catch (error) {
      await invalidate("tasks");
      throw error;
    } finally {
      await invalidate("notifications");
    }
  }
  return (
    <Modal title={t("Benachrichtigungen", "Notifications")} close={h.close}>
      <div className="taskInbox stack">
        {!h.can("tasks") ? (
          <Empty
            icon={Check}
            title={t("Keine Benachrichtigungen", "No notifications")}
          />
        ) : (
          <>
            <div className="row wrap">
              <button
                type="button"
                aria-pressed={unread}
                onClick={() => {
                  filter((v) => !v);
                  page([]);
                }}
              >
                {unread ? <Mail /> : <MailOpen />}
                {t("Nur ungelesene", "Unread only")}
              </button>
              <Action disabled={!items.length} onRun={() => mark("all")}>
                {t("Alle als gelesen markieren", "Mark all read")}
              </Action>
            </div>
            {error ? (
              <Issue error={error} retry={before ? () => page([]) : refetch} />
            ) : !data ? (
              <Busy />
            ) : items.length ? (
              <div className="dataList">
                {items.map((n) => (
                  <div key={n.id} className="entry">
                    <button
                      className="grow"
                      onClick={() =>
                        run(async () => {
                          const current = await mark(n.id);
                          cache.setQueryData(["task-focus", h.user.id], {
                            id: current.task,
                            due: current.due,
                            notification: current.task ? undefined : current.id,
                          });
                          await invalidate("tasks");
                          h.go("tasks");
                        })
                      }
                    >
                      <div className="entryName">
                        {n.read ? (
                          <span>{n.text}</span>
                        ) : (
                          <strong>{n.text}</strong>
                        )}
                        <small>
                          {n.project && n.project.name + " · "}
                          {n.file?.anchor &&
                            n.file.anchor + " · v" + n.sourceRev + " · "}
                          {date(n.created)} ·{" "}
                          {n.read
                            ? t("Gelesen", "Read")
                            : t("Ungelesen", "Unread")}{" "}
                          · {t("Zum Lauf", "Open run")}
                        </small>
                      </div>
                    </button>
                    {n.file && (
                      <Icon
                        label={
                          t("Bezugsdatei öffnen", "Open file") +
                          " · " +
                          n.file.name
                        }
                        onClick={() =>
                          run(async () => {
                            const current = await mark(n.id);
                            if (!current.file)
                              throw new Error(
                                t(
                                  "Datei nicht mehr verfügbar",
                                  "File is no longer available",
                                ),
                              );
                            h.show({
                              ...current.file,
                              rev: current.sourceRev || current.file.rev,
                              comparedRev: current.comparedRev,
                            });
                          })
                        }
                      >
                        <FileText />
                      </Icon>
                    )}
                    <Icon
                      label={
                        n.read
                          ? t("Als ungelesen markieren", "Mark unread")
                          : t("Als gelesen markieren", "Mark read")
                      }
                      onClick={() =>
                        run(async () => {
                          await mark(n.id, !n.read);
                        })
                      }
                    >
                      {n.read ? <Mail /> : <MailOpen />}
                    </Icon>
                  </div>
                ))}
              </div>
            ) : (
              <Empty
                icon={Check}
                title={
                  unread
                    ? t("Keine ungelesenen Hinweise", "No unread notifications")
                    : t("Keine Benachrichtigungen", "No notifications")
                }
              />
            )}
            {(before || data?.older) && (
              <div className="row wrap">
                <button
                  type="button"
                  disabled={!before}
                  onClick={() => page((p) => p.slice(0, -1))}
                >
                  {t("Neuere", "Newer")}
                </button>
                <span>
                  {t("Seite", "Page")} {pages.length + 1}
                </span>
                <button
                  type="button"
                  disabled={!data?.older}
                  onClick={() => page((p) => [...p, data?.older])}
                >
                  {t("Ältere", "Older")}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
const frequencies = (): Obj => ({
  once: t("Einmalig", "Once"),
  daily: t("Täglich", "Daily"),
  weekly: t("Wöchentlich", "Weekly"),
  monthly: t("Monatlich", "Monthly"),
  hourly: t("Stündlich", "Hourly"),
  minutes: t("Minuten", "Minutes"),
  event: t("Bei neuer Dateiversion", "On a new file version"),
});
function status(s: string) {
  return (
    (
      {
        baseline: t("Ausgangsstand gemerkt", "Baseline recorded"),
        unchanged: t("Unverändert", "Unchanged"),
        skipped: t("Übersprungen", "Skipped"),
        queued: t("Vorgemerkt", "Queued"),
        sending: t("Übergabe läuft", "Sending"),
        submitted: t("An Dienst übergeben", "Submitted to service"),
        delivered: t(
          "Anzeige vom Gerät bestätigt",
          "Display confirmed by device",
        ),
        removed: t("Kanal getrennt", "Channel disconnected"),
        unknown: t("Übergabe unklar", "Transfer uncertain"),
      } as Obj
    )[s] || readableState(s)
  );
}
function scheduleText(s: Obj, startOfWeek?: string) {
  const units: Obj = {
    minutes: t("Minuten", "minutes"),
    hourly: t("Stunden", "hours"),
    daily: t("Tage", "days"),
    weekly: t("Wochen", "weeks"),
    monthly: t("Monate", "months"),
  };
  const interval =
    s.interval > 1 && units[s.repeat]
      ? t("Alle ", "Every ") + s.interval + " " + units[s.repeat]
      : s.repeat === "minutes"
        ? t("Jede Minute", "Every minute")
        : frequencies()[s.repeat];
  const names = days();
  const on =
    s.repeat === "weekly" && s.weekdays?.length
      ? " · " +
        displayWeekdays(startOfWeek, s.weekdays)
          .map((i) => names[i])
          .join(", ")
      : "";
  const month =
    s.repeat !== "monthly"
      ? ""
      : s.monthDay === -1
        ? t(" · letzter Kalendertag", " · last calendar day")
        : t(" · Tag ", " · day ") +
          (s.monthDay || Number(s.start.slice(8, 10)));
  return interval + on + month + " · " + s.zone;
}

export function TaskModal({ d }: { d: Obj }) {
  const intent = d.move
    ? { action: "move" as const, title: "", when: "" }
    : !d.o && d.text
      ? taskChange(d.text)
      : undefined;
  return intent ? (
    <TaskMove
      d={d}
      intent={intent}
      edit={(o) => <TaskEditor d={{ o, onSaved: d.onSaved }} />}
    />
  ) : (
    <TaskEditor d={d} />
  );
}

type TaskFile = Ref & { local: boolean; project?: string; updated: number };
function editable(o: Obj) {
  const { id, title, rev, source, schedule } = o;
  return {
    id,
    title,
    rev,
    source,
    schedule,
    sourceRev: schedule.anchor ? o.file?.rev : undefined,
  };
}
function TaskEditor({ d }: { d: Obj }) {
  const h = useHub(),
    names = days();
  const [o, replace] = useState<Obj | undefined>(d.o);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const [parsed] = useState(() =>
    parseTask(d.text || "", h.user.prefs.zone || zone()),
  );
  const [fields, set] = useState<Obj>(() =>
    o
      ? editable(o)
      : {
          title: parsed.title,
          source:
            d.selection?.id ??
            (d.relatedFiles ? undefined : d.relatedFile || null),
          sourceRev: d.selection?.rev,
          origin: d.source || null,
          schedule: {
            ...parsed.schedule,
            anchor: d.selection?.anchor,
            local: !!d.local,
            project: d.project?.id,
          },
        },
  );
  const [work, chooseWork] = useState(
    parsed.nextWorkday && !parsed.invalid ? "5" : "",
  );
  const projectId = fields.schedule.project;
  const targets = h.projects.filter(
    (item) =>
      !item.expires &&
      !item.meta.archive &&
      (item.owner === h.user.id ||
        item.usable ||
        item.actions?.includes("use")),
  );
  const project =
    targets.find((item) => item.id === projectId) || d.project || o?.project;
  const filePath =
    "tasks/sources?owner=" +
    h.user.id +
    (projectId ? "&project=" + encodeURIComponent(projectId) : "") +
    (fields.schedule.anchor && fields.source
      ? "&selected=" + encodeURIComponent(fields.source)
      : "");
  const [plan, preview] = useState<Obj>(),
    fs = useInfiniteQuery({
      queryKey: [filePath],
      staleTime: 0,
      gcTime: 0,
      refetchInterval: 15000,
      initialPageParam: 0,
      queryFn: ({ pageParam, signal }) =>
        call<{ items: TaskFile[]; offset: number | null }>(
          filePath + "&offset=" + pageParam,
          "GET",
          undefined,
          signal,
        ),
      getNextPageParam: (last) => last.offset ?? undefined,
    }),
    channels = useData<Obj>("task-channels?owner=" + h.user.id);
  const available = fs.error
    ? []
    : [
        ...new Map(
          fs.data?.pages
            .flatMap((page) => page.items)
            .map((file) => [file.id, file]),
        ).values(),
      ];
  const occurrences = new Map<string, number>();
  for (const file of available)
    occurrences.set(file.name, (occurrences.get(file.name) || 0) + 1);
  const watch = watchIntent(d.text || "");
  const related: Ref[] = d.relatedFiles?.length
    ? d.relatedFiles
    : watch.request && h.doc
      ? [h.doc]
      : [];
  const suggested =
    fields.source === undefined
      ? taskSource(d.text || "", related, available, !fs.hasNextPage)
      : undefined;
  const task: Obj = {
    ...fields,
    source: fields.source === undefined ? suggested || null : fields.source,
  };
  const [busy, disable] = useState(false),
    [error, issue] = useState<unknown>();
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (plan || error) bottom.current?.scrollIntoView({ block: "end" });
    if (plan && !busy)
      bottom.current
        ?.querySelector<HTMLButtonElement>(".primary")
        ?.focus({ preventScroll: true });
  }, [plan, error, busy]);
  const s = task.schedule,
    event = s.repeat === "event",
    onceWorkday = parsed.nextWorkday && s.repeat === "once",
    needChoice = parsed.workdays && s.repeat === "weekly" && !work;
  const selectedFile = available.find((f) => f.id === task.source);
  const missingSelection = !!s.anchor && !selectedFile;
  const staleSelection =
    !!s.anchor && !!selectedFile && selectedFile.rev !== task.sourceRev;
  const restricted = watch.request && watch.external && !task.source;
  const unavailable =
    !!task.source &&
    fs.isFetched &&
    (!fs.hasNextPage || !!s.anchor) &&
    !selectedFile;
  useEffect(() => {
    if (
      plan?.source &&
      (fs.error ||
        unavailable ||
        (selectedFile && selectedFile.rev > plan.source.rev))
    ) {
      preview(undefined);
      issue(
        t(
          "Dateistand oder Zugriff geändert. Prüfe die Bezugsdatei erneut.",
          "File or access changed. Check the source file again.",
        ),
      );
    }
  }, [plan, unavailable, fs.error, selectedFile?.rev]);
  const local = s.local || project?.local || selectedFile?.local;
  const options =
    channels.data?.items.filter((x: Obj) => x.verified && x.usable) || [];
  const missingDestination =
    s.channel !== "internal" &&
    (!options.some((x: Obj) => x.id === s.destination) || local);
  function update(changes: Obj) {
    set({ ...fields, ...changes });
    preview(undefined);
    issue(undefined);
  }
  function schedule(values: Obj) {
    const next = { ...s, ...values };
    if (onceWorkday && next.repeat === "once" && work) {
      if (
        values.start !== undefined &&
        values.start.slice(0, 10) !== s.start.slice(0, 10)
      )
        chooseWork("");
      else if (values.zone !== undefined || values.exceptDates) {
        try {
          next.start = nextWorkdayStart(
            new Date(),
            next.zone,
            s.start.slice(11, 16) || "09:00",
            work === "6" ? 6 : 5,
            next.exceptDates,
          );
        } catch {
          /* An incomplete time zone remains editable until preview. */
        }
      }
    }
    update({ schedule: next });
  }
  async function reload() {
    if (busy || !o) return;
    disable(true);
    try {
      const current = (await call<Obj[]>("tasks?owner=" + h.user.id)).find(
        (task) => task.id === o.id,
      );
      if (!current)
        throw Error(
          t("Aufgabe nicht mehr verfügbar.", "Task no longer available."),
        );
      if (!active.current) return;
      replace(current);
      set(editable(current));
      preview(undefined);
      issue(undefined);
      void fs.refetch();
    } catch (e) {
      if (active.current) issue(e);
    } finally {
      if (active.current) disable(false);
    }
  }
  async function submit() {
    if (busy || restricted || unavailable || missingSelection || staleSelection)
      return;
    issue(undefined);
    disable(true);
    try {
      if (!plan) {
        set(task);
        preview(await post("tasks/preview", { ...task, owner: h.user.id }));
        return;
      }
      const saved = await put("tasks/" + (o?.id || "new"), {
        ...task,
        owner: h.user.id,
        preview: plan.preview,
      });
      if (!active.current) return;
      cache.setQueryData(["task-saved", h.user.id], saved.id);
      await invalidate("tasks");
      if (!active.current) return;
      d.onSaved?.();
      if (d.keepProject) {
        h.close();
        return;
      }
      h.go("tasks");
    } catch (e) {
      if (!active.current) return;
      issue(e);
      preview(undefined);
      if (
        task.source &&
        e instanceof ApiError &&
        [403, 404, 409, 428].includes(e.status)
      )
        void fs.refetch();
    } finally {
      if (active.current) disable(false);
    }
  }
  return (
    <Modal
      title={
        o
          ? t("Aufgabe bearbeiten", "Edit task")
          : t("Erinnerung planen", "Schedule reminder")
      }
      close={h.close}
      size="medium"
    >
      <form
        className="taskForm stack"
        onKeyDown={(e) => {
          // A held Enter key used for the preview is not a second decision.
          if (e.key === "Enter" && (e.repeat || e.nativeEvent.isComposing))
            e.preventDefault();
        }}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <fieldset className="stack" disabled={busy}>
          {!o &&
            !d.project &&
            !d.relatedFile &&
            !d.source &&
            targets.length > 0 && (
              <Field label={t("Projekt (optional)", "Project (optional)")}>
                <select
                  value={projectId || ""}
                  onChange={(e) => {
                    const next = targets.find(
                      (item) => item.id === e.target.value,
                    );
                    update({
                      source: null,
                      schedule: {
                        ...s,
                        project: next?.id,
                        changesOnly: false,
                        ...(next?.local
                          ? { channel: "internal", destination: null }
                          : {}),
                      },
                    });
                  }}
                >
                  <option value="">{t("Ohne Projekt", "No project")}</option>
                  {targets.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          {projectId && (
            <div className="taskTimeChange">
              <strong>{project?.name}</strong> · {t("Nur für dich", "Only you")}
              <p>
                {t(
                  "Mit dem Projekt verknüpft. Bei Entzug des Zugriffs werden Erinnerungen gestoppt.",
                  "Linked to this project. Reminders stop when access is revoked.",
                )}
              </p>
              {local && <small>{t("Nur lokal", "Local only")}</small>}
            </div>
          )}
          <Field
            label={t(
              "Woran möchtest du erinnert werden?",
              "What should we remind you about?",
            )}
          >
            <input
              required
              maxLength={350}
              value={task.title}
              onChange={(e) => update({ title: e.target.value })}
            />
          </Field>
          {parsed.invalid && (!s.start || !s.zone) && (
            <p role="alert">
              {parsed.uncertainZone
                ? t(
                    "Welche Zeitzone ist gemeint? Wähle eine Region und prüfe Datum und Uhrzeit dort.",
                    "Which time zone did you mean? Choose a region and check the local date and time.",
                  )
                : parsed.clockConflict
                  ? t(
                      "Welche Uhrzeit ist gemeint? Trage für den Beginn eine eindeutige Uhrzeit ein.",
                      "Which time did you mean? Enter one unambiguous start time.",
                    )
                  : t(
                      "Wann genau? Wähle den Beginn und prüfe Wiederholung und Ausnahmen. Feiertage bitte einzeln eintragen.",
                      "When exactly? Set a start and check the repeat rule and exceptions. Add holidays individually.",
                    )}
            </p>
          )}
          {parsed.explicitZone &&
            !o &&
            s.zone === parsed.schedule.zone &&
            s.zone !== (h.user.prefs.zone || zone()) && (
              <small>
                {t(
                  "Nur für diese Aufgabe gilt die angegebene Zeitzone",
                  "This time zone applies to this task only",
                )}{" "}
                · {s.zone}
              </small>
            )}
          <div className="cols">
            <Field label={t("Beginn", "Start")}>
              <input
                type="datetime-local"
                value={s.start}
                onChange={(e) => schedule({ start: e.target.value })}
                required
              />
            </Field>
            <Field label={t("Zeitzone", "Time zone")}>
              <input
                list="zones"
                value={s.zone}
                required
                onChange={(e) => schedule({ zone: e.target.value })}
              />
              <datalist id="zones">
                {Intl.supportedValuesOf("timeZone").map((z) => (
                  <option key={z}>{z}</option>
                ))}
              </datalist>
            </Field>
            <Field label={t("Wiederholung", "Repeat")}>
              <select
                value={s.repeat}
                onChange={(e) => {
                  const repeat = e.target.value;
                  schedule({
                    repeat,
                    weekdays: repeat === "weekly" ? s.weekdays : [],
                    monthDay: repeat === "monthly" ? s.monthDay : null,
                    interval:
                      repeat === "once" || repeat === "event" ? 1 : s.interval,
                    changesOnly: repeat !== "event" && s.changesOnly,
                  });
                  chooseWork("");
                }}
              >
                {Object.entries(frequencies()).map(([v, n]) => (
                  <option value={v} key={v}>
                    {n}
                  </option>
                ))}
              </select>
            </Field>
            {!event && s.repeat !== "once" && (
              <Field label={t("Intervall", "Interval")}>
                <input
                  value={s.interval}
                  min={1}
                  max={5000}
                  required
                  type="number"
                  onChange={(e) =>
                    schedule({ interval: Number(e.target.value) })
                  }
                />
              </Field>
            )}
            {s.repeat === "monthly" && (
              <Field
                label={t("Monatstag", "Day of month")}
                hint={t(
                  "Fehlt der gewählte Tag, entfällt dieser Monat.",
                  "Months without this day are skipped.",
                )}
              >
                <select
                  value={s.monthDay ?? ""}
                  onChange={(e) =>
                    schedule({
                      monthDay: e.target.value ? Number(e.target.value) : null,
                    })
                  }
                >
                  <option value="">
                    {t("Wie am Startdatum", "Same as start date")}
                  </option>
                  <option value="-1">
                    {t("Letzter Kalendertag", "Last calendar day")}
                  </option>
                  {Array.from({ length: 31 }, (_, i) => (
                    <option key={i} value={i + 1}>
                      {i + 1}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          </div>
          {(onceWorkday || (parsed.workdays && s.repeat === "weekly")) && (
            <Field
              label={t(
                "Welche Tage zählen als Werktage?",
                "Which days count as working days?",
              )}
              hint={
                onceWorkday
                  ? t(
                      "Einmalig am nächsten passenden Tag. Feiertage bitte als Ausnahmen ergänzen.",
                      "Once on the next matching day. Add holidays as exceptions.",
                    )
                  : t(
                      "Feiertage als Ausnahmen ergänzen.",
                      "Add holidays as exceptions.",
                    )
              }
            >
              <select
                required={!onceWorkday}
                value={work}
                onChange={(e) => {
                  const v = e.target.value;
                  chooseWork(v);
                  if (onceWorkday) {
                    if (v)
                      try {
                        update({
                          schedule: {
                            ...s,
                            start: nextWorkdayStart(
                              new Date(),
                              s.zone,
                              s.start.slice(11, 16) || "09:00",
                              v === "6" ? 6 : 5,
                              s.exceptDates,
                            ),
                            weekdays: [],
                          },
                        });
                      } catch {
                        chooseWork("");
                        issue(
                          new Error(t("Zeitzone prüfen", "Check time zone")),
                        );
                      }
                    return;
                  }
                  schedule({
                    weekdays: Array.from({ length: Number(v) }, (_, i) => i),
                  });
                }}
              >
                <option value="">
                  {onceWorkday
                    ? t("Datum manuell festlegen", "Choose date manually")
                    : t("Bitte auswählen", "Choose days")}
                </option>
                <option value="5">
                  {t("Montag bis Freitag", "Monday to Friday")}
                </option>
                <option value="6">
                  {t("Montag bis Samstag", "Monday to Saturday")}
                </option>
              </select>
            </Field>
          )}
          {parsed.suggestedTime && s.start.endsWith("T09:00") && (
            <small>
              {t(
                "09:00 Uhr ist ein Vorschlag. Prüfe die Uhrzeit vor dem Speichern.",
                "09:00 is a suggestion. Check the time before saving.",
              )}
            </small>
          )}
          {s.repeat === "weekly" && !needChoice && (
            <div className="row wrap">
              {displayWeekdays(h.user.prefs.startOfWeek).map((i) => (
                <CheckBox
                  label={names[i]}
                  key={i}
                  value={s.weekdays.includes(i)}
                  onChange={(x) =>
                    schedule({
                      weekdays: x
                        ? [...s.weekdays, i].sort()
                        : s.weekdays.filter((v: number) => v !== i),
                    })
                  }
                />
              ))}
            </div>
          )}
          {watch.request && watch.external && (
            <p className="taskTimeChange">
              {t(
                "Webseiten werden nicht automatisch abgerufen. Wähle zum Beobachten eine in Chatbob gespeicherte Datei.",
                "Websites are not fetched automatically. Choose a file saved in Chatbob to monitor instead.",
              )}
            </p>
          )}
          {related.length > 1 && !task.source && (
            <p role="status">
              {t(
                "Mehrere Dateien im Chat. Wähle die gemeinte Datei aus.",
                "Multiple files in this chat. Select the intended file.",
              )}
            </p>
          )}
          <Field
            label={
              event
                ? t("Beobachtete Datei", "Watched file")
                : s.changesOnly
                  ? t("Bezugsdatei", "Related file")
                  : t("Bezugsdatei (optional)", "Related file (optional)")
            }
            hint={
              event
                ? t(
                    "Bei einer neuen Version dieser Datei in Chatbob. Mehrere Änderungen bis zum nächsten Prüflauf werden zusammengefasst.",
                    "Triggers on a new Chatbob file version. Multiple edits before the next check are combined.",
                  )
                : undefined
            }
          >
            <select
              value={task.source || ""}
              disabled={!!s.anchor}
              required={event || s.changesOnly}
              onChange={(e) => {
                const f = available.find((x) => x.id === e.target.value);
                update({
                  source: e.target.value || null,
                  schedule: {
                    ...s,
                    ...(f?.local
                      ? { channel: "internal", destination: null }
                      : {}),
                  },
                });
              }}
            >
              <option value="">{t("Keine Datei", "No file")}</option>
              {task.source && !selectedFile && (
                <option value={task.source}>
                  {t("Zugeordnete Datei", "Attached file")}
                </option>
              )}
              {available.map((f) => (
                <option value={f.id} key={f.id}>
                  {f.name}
                  {occurrences.get(f.name)! > 1
                    ? " · v" + f.rev + " · " + date(f.updated)
                    : ""}
                </option>
              ))}
            </select>
          </Field>
          {fs.error && (
            <>
              <Issue error={fs.error} />
              <button type="button" onClick={() => void fs.refetch()}>
                {t("Dateien neu laden", "Reload files")}
              </button>
            </>
          )}
          {fs.hasNextPage && (
            <button
              type="button"
              className="quiet"
              disabled={fs.isFetching}
              onClick={() => void fs.fetchNextPage()}
            >
              {t("Weitere Dateien laden", "Load more files")}
            </button>
          )}
          {s.anchor && !missingSelection && (
            <div className="taskSelection">
              <strong>
                {t("Markierung", "Selection")} · {s.anchor} · v{task.sourceRev}
              </strong>
              <p>
                {t(
                  "Die Position bleibt fest, auch wenn Zeilen verschoben werden. Jede Prüfung verwendet die dann aktuelle Version.",
                  "The location stays fixed even if rows move. Each check uses the latest version at that time.",
                )}
              </p>
              {staleSelection && (
                <p role="alert">
                  {t(
                    "Die Datei wurde geändert. Öffne den aktuellen Stand und wähle die Stelle erneut.",
                    "The file has changed. Open the latest version and select the location again.",
                  )}
                </p>
              )}
              <button
                type="button"
                className="quiet"
                onClick={() =>
                  update({
                    sourceRev: undefined,
                    schedule: { ...s, anchor: undefined },
                  })
                }
              >
                {t(
                  "Stattdessen ganze Datei verwenden",
                  "Use entire file instead",
                )}
              </button>
            </div>
          )}
          {missingSelection && (unavailable || fs.error) && (
            <button
              type="button"
              className="quiet"
              onClick={() =>
                update({
                  source: null,
                  sourceRev: undefined,
                  schedule: { ...s, anchor: undefined },
                })
              }
            >
              {t(
                "Markierung lösen und Datei neu wählen",
                "Remove selection and choose another file",
              )}
            </button>
          )}
          {!s.anchor &&
            selectedFile &&
            related.some(
              (f) => f.id === selectedFile.id && f.rev !== selectedFile.rev,
            ) && (
              <small>
                {t(
                  "Die Datei hat inzwischen eine andere Version. Die Prüfung verwendet immer den aktuellen Stand.",
                  "The file has a different version now. Each check uses the latest version.",
                )}
              </small>
            )}
          {(unavailable || (o?.unavailable && !task.source)) && (
            <p role="alert">
              {event || s.changesOnly
                ? t(
                    "Die Datei ist nicht verfügbar. Wähle eine dauerhaft gespeicherte Datei mit Nutzungsrecht.",
                    "File unavailable. Choose a permanent file you can use.",
                  )
                : t(
                    "Bisherige Datei nicht mehr verfügbar. Wähle eine neue Datei oder speichere ohne Bezug.",
                    "Previous file unavailable. Choose a new file or save without it.",
                  )}
            </p>
          )}
          {!event && (s.repeat !== "once" || task.source || s.changesOnly) && (
            <CheckBox
              label={
                s.anchor
                  ? t(
                      "Nur bei Änderungen der Auswahl benachrichtigen",
                      "Notify only when the selection changes",
                    )
                  : t(
                      "Nur bei Dateiänderungen benachrichtigen. Der Vergleich beginnt beim Speichern.",
                      "Notify only when file content changes. Monitoring starts when you save.",
                    )
              }
              value={s.changesOnly}
              onChange={(changesOnly) => schedule({ changesOnly })}
            />
          )}
          <Field
            label={t("Zustellung", "Delivery")}
            hint={
              local
                ? t(
                    "Nur lokal. Externe Kanäle sind gesperrt.",
                    "Local only. External channels are disabled.",
                  )
                : t(
                    "Weitere Kanäle unter Aufgaben → Zustellwege verbinden.",
                    "Connect more channels under Tasks → Delivery channels.",
                  )
            }
          >
            <select
              value={s.destination || ""}
              onChange={(e) =>
                schedule({
                  destination: e.target.value || null,
                  channel:
                    options.find((x: Obj) => x.id === e.target.value)?.kind ||
                    "internal",
                })
              }
            >
              <option value="">Chatbob</option>
              {missingDestination && (
                <option disabled value={s.destination}>
                  {t("Kanal nicht verfügbar", "Channel unavailable")}
                </option>
              )}
              {!local &&
                options.map((x: Obj) => (
                  <option value={x.id} key={x.id}>
                    Chatbob + {channelName(x.kind)} ·{" "}
                    {x.kind === "email"
                      ? h.user.email
                      : t("Dieses Gerät", "This device")}
                  </option>
                ))}
            </select>
          </Field>
          <details
            className="expand"
            open={!!(s.until || s.exceptDates.length || error)}
          >
            <summary>
              {t(
                "Ende, Ausnahmen und Zeitumstellung",
                "End, exceptions and DST",
              )}
            </summary>
            <div className="cols">
              <Field label={t("Ende", "End")}>
                <input
                  type="datetime-local"
                  value={s.until || ""}
                  onChange={(e) => schedule({ until: e.target.value || null })}
                />
              </Field>
              <Field
                label={t(
                  "Ausnahmen (JJJJ-MM-TT, …)",
                  "Exceptions (YYYY-MM-DD, …)",
                )}
              >
                <input
                  value={s.exceptDates.join(",")}
                  onChange={(e) =>
                    schedule({
                      exceptDates: e.target.value
                        ? e.target.value.split(",").map((d) => d.trim())
                        : [],
                    })
                  }
                />
              </Field>
              <Field label={t("Doppelte Uhrzeit", "Ambiguous time")}>
                <select
                  value={s.fold}
                  onChange={(e) => schedule({ fold: e.target.value })}
                >
                  <option value="ask">{t("Nachfragen", "Ask")}</option>
                  <option value="first">{t("Erste", "First")}</option>
                  <option value="second">{t("Zweite", "Second")}</option>
                </select>
              </Field>
              <Field label={t("Fehlende Uhrzeit", "Missing time")}>
                <select
                  value={s.gap}
                  onChange={(e) => schedule({ gap: e.target.value })}
                >
                  <option value="ask">{t("Nachfragen", "Ask")}</option>
                  <option value="next">{t("Verschieben", "Shift")}</option>
                  <option value="skip">{t("Überspringen", "Skip")}</option>
                </select>
              </Field>
              <Field label={t("Verpasste Termine", "Missed runs")}>
                <select
                  value={s.missed}
                  onChange={(e) => schedule({ missed: e.target.value })}
                >
                  <option value="once">
                    {t("Einmal nachholen", "Catch up once")}
                  </option>
                  <option value="skip">{t("Überspringen", "Skip")}</option>
                </select>
              </Field>
            </div>
          </details>
        </fieldset>
        {plan && (
          <div className="callout taskPreview" role="status">
            <strong>{plan.title}</strong>
            {plan.state === "paused" && (
              <p>
                {t(
                  "Die Aufgabe bleibt pausiert, bis du sie fortsetzt.",
                  "This task stays paused until you resume it.",
                )}
              </p>
            )}
            {plan.move && (
              <p>
                {t(
                  "Der verschobene Termin bleibt erhalten.",
                  "The moved occurrence is preserved.",
                )}
              </p>
            )}
            <p>{scheduleText(plan.schedule, h.user.prefs.startOfWeek)}</p>
            <p>
              {t("Ab ", "From ")}
              {plan.schedule.start.replace("T", " ")}
              {plan.schedule.until &&
                t(" bis ", " through ") + plan.schedule.until.replace("T", " ")}
            </p>
            {plan.schedule.exceptDates.length > 0 && (
              <p>
                {t("Ausnahmen", "Exceptions")} ·{" "}
                {plan.schedule.exceptDates.join(", ")}
              </p>
            )}
            {plan.clock?.map((decision: Obj) => (
              <p key={decision.wall} className="taskTimeChange">
                {t("Zeitumstellung", "Clock change")} ·{" "}
                {decision.wall.replace("T", " ")} ·{" "}
                {
                  (
                    {
                      first: t("erste Uhrzeit", "first occurrence"),
                      second: t("zweite Uhrzeit", "second occurrence"),
                      next: t("verschoben", "shifted"),
                      skip: t("übersprungen", "skipped"),
                    } as Obj
                  )[decision.policy]
                }
                {decision.at &&
                  " → " + occurrenceLabel(decision.at, plan.schedule.zone)}
              </p>
            ))}
            {plan.schedule.anchor &&
            (plan.event || plan.schedule.changesOnly) ? (
              <p>
                {t(
                  "Nur bei geänderten Inhalten, Formeln oder berechneten Werten in der Markierung. Reine Gestaltung löst keine Meldung aus.",
                  "Only changes to content, formulas or calculated results at this location trigger a notification. Formatting is ignored.",
                )}
              </p>
            ) : (
              plan.schedule.changesOnly && (
                <p>
                  {t(
                    "Nur bei geändertem Dateiinhalt. Bei derselben Bezugsdatei bleibt der bisherige Vergleichsstand erhalten.",
                    "Only notify on content changes. The previous baseline is kept when watching the same file.",
                  )}
                </p>
              )
            )}
            <p>
              {plan.owner} · {channelName(plan.schedule.channel)}
              {plan.schedule.channel !== "internal" &&
                " · " +
                  (plan.schedule.channel === "push"
                    ? t("Dieses Gerät", "This device")
                    : plan.target)}
            </p>
            {plan.project && (
              <p>
                {t("Projekt", "Project")} · {plan.project.name} ·{" "}
                {t("Nur für dich", "Only you")}
                {plan.local && " · " + t("Nur lokal", "Local only")}
              </p>
            )}
            <p>
              {t("Ohne Modellaufruf", "No model call")} ·{" "}
              {t("Je Zustellung", "Per delivery")} {price(plan.cost)}
            </p>
            {plan.source && !missingSelection && (
              <p>
                {plan.source.name} · v{plan.source.rev}
                {plan.schedule.anchor && " · " + plan.schedule.anchor}
                {plan.local ? " · " + t("Nur lokal", "Local only") : ""}
              </p>
            )}
            {plan.event ? (
              <p>
                {plan.schedule.anchor
                  ? t(
                      "Jede neue Dateiversion löst eine Prüfung aus.",
                      "Each new file version triggers a check.",
                    )
                  : t(
                      "Auslöser ist die nächste Dateiversion.",
                      "The next file version triggers this task.",
                    )}
              </p>
            ) : (
              <ol>
                {plan.next.map((x: number) => (
                  <li key={x}>{occurrenceLabel(x, s.zone)}</li>
                ))}
              </ol>
            )}
          </div>
        )}
        {error != null && <Issue error={error} />}
        {o && error instanceof ApiError && error.status === 409 && (
          <button type="button" disabled={busy} onClick={() => void reload()}>
            {t(
              "Änderungen verwerfen und aktuellen Stand laden",
              "Discard edits and load the latest version",
            )}
          </button>
        )}
        <div ref={bottom} className="formbuttons">
          <button type="button" onClick={h.close} disabled={busy}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button
            disabled={
              busy ||
              restricted ||
              unavailable ||
              missingSelection ||
              staleSelection ||
              needChoice ||
              missingDestination ||
              !s.zone ||
              !s.start
            }
            className="primary"
          >
            {plan
              ? t("Zeitplan speichern", "Save schedule")
              : t("Vorschau", "Preview")}
            <ArrowRight />
          </button>
        </div>
      </form>
    </Modal>
  );
}

function SourceLabel({ a }: { a: Obj }) {
  if (a.unavailable)
    return (
      <small>
        {t("Datei nicht mehr verfügbar", "File no longer available")}
      </small>
    );
  if (!a.file) return null;
  return (
    <small>
      {a.file.name} · v{a.file.rev}
      {a.schedule.anchor && " · " + a.schedule.anchor}
      {a.schedule.changesOnly &&
        t(" · Nur bei Änderungen", " · Only on changes")}
    </small>
  );
}
function Next({ a }: { a: Obj }) {
  return (
    <>
      {a.state === "active" && a.schedule.repeat === "event"
        ? t("Bei neuer Dateiversion", "On a new file version")
        : date(a.next, a.schedule.zone)}
    </>
  );
}
function TaskHistory({
  a,
  due,
  close,
}: {
  a: Obj;
  due?: number;
  close: () => void;
}) {
  const h = useHub();
  const versionNames: Obj = {
    create: t("Erstellt", "Created"),
    edit: t("Bearbeitet", "Edited"),
    pause: t("Pausiert", "Paused"),
    resume: t("Fortgesetzt", "Resumed"),
    snooze: t("Schlummern", "Snoozed"),
    move: t("Termin verschoben", "Appointment moved"),
    done: t("Erledigt", "Completed"),
    prior: t("Bisherige Fassung", "Previous version"),
  };
  const historical = useData<Obj>(
    due != null && !a.runs.some((x: Obj) => x.due === due)
      ? "tasks/" + a.id + "/runs/" + due + "?owner=" + h.user.id
      : "",
  );
  const runs =
    due == null
      ? a.runs
      : [
          ...(historical.data ? [historical.data] : []),
          ...a.runs.filter((x: Obj) => x.due === due),
          ...a.runs.filter((x: Obj) => x.due !== due),
        ];
  return (
    <Modal title={a.title} close={close} size="medium">
      <div className="taskHistory stack">
        <div>
          {a.project && (
            <p>
              {t("Projekt", "Project")} · {a.project.name}
            </p>
          )}
          <p>{scheduleText(a.schedule, h.user.prefs.startOfWeek)}</p>
          <p>
            {t("Letzter Lauf", "Last run")} · {date(a.last, a.schedule.zone)}
          </p>
          <p>
            {t("Nächster Lauf", "Next run")} · <Next a={a} />
          </p>
          <p>
            {t("Zustellung", "Delivery")} · {channelName(a.schedule.channel)}
          </p>
        </div>
        {a.file && (
          <Action
            onRun={async () => {
              try {
                const file = await call<Ref>(
                  "tasks/" +
                    a.id +
                    "/file?owner=" +
                    h.user.id +
                    "&rev=" +
                    a.rev,
                );
                close();
                h.show(file);
              } finally {
                await invalidate("tasks");
              }
            }}
          >
            <FileText />
            {a.file.name}
            {a.schedule.anchor && " · " + a.schedule.anchor}
          </Action>
        )}
        {a.unavailable && (
          <small>
            {t("Datei nicht mehr verfügbar", "File no longer available")}
          </small>
        )}
        <details className="expand">
          <summary>
            {t("Änderungen", "Changes")} · {a.versions.length}
          </summary>
          {a.versions.map((v: Obj) => (
            <section key={v.rev}>
              <strong>
                v{v.rev} · {versionNames[v.action]} ·{" "}
                {date(v.changed, v.schedule.zone)}
              </strong>
              <p>
                {v.title} · {scheduleText(v.schedule, h.user.prefs.startOfWeek)}
                {v.schedule.anchor && " · " + v.schedule.anchor}
              </p>
              <p>
                {v.schedule.start.replace("T", " ")} ·{" "}
                {channelName(v.schedule.channel)} · {status(v.state)}
              </p>
              {v.move && ["move", "snooze"].includes(v.action) && (
                <p>
                  {v.move.from &&
                    occurrenceLabel(v.move.from, v.schedule.zone) + " → "}
                  {occurrenceLabel(v.move.at, v.schedule.zone)}
                </p>
              )}
            </section>
          ))}
        </details>
        <div>
          <h3>{t("Ausführungen", "Runs")}</h3>
          {!runs.length && <p>{t("Noch kein Lauf.", "No runs yet.")}</p>}
          {historical.error && (
            <Issue error={historical.error} retry={historical.refetch} />
          )}
          {historical.isFetching && <Busy />}
          {runs.map((r: Obj) => (
            <section key={r.due} className={due === r.due ? "callout" : ""}>
              <strong>
                {date(r.executed, a.schedule.zone)} · v{r.rev} ·{" "}
                {status(r.state)}
              </strong>
              <p>
                {r.detail.manual
                  ? t("Manuell gestartet", "Manual run")
                  : (r.detail.event
                      ? t("Dateiereignis", "File event")
                      : t("Geplant", "Scheduled")) +
                    " · " +
                    date(r.due, a.schedule.zone)}
                {r.detail.sourceRev
                  ? " · " + t("Datei", "File") + " v" + r.detail.sourceRev
                  : ""}
              </p>
              {r.file?.anchor && (
                <div className="taskRunLinks">
                  {Array.from(
                    new Set<number>(
                      [r.detail.comparedRev, r.file.rev].filter(Boolean),
                    ),
                  ).map((rev) => (
                    <Action
                      key={rev}
                      onRun={async () => {
                        const run = await call<Obj>(
                          "tasks/" +
                            a.id +
                            "/runs/" +
                            r.due +
                            "?owner=" +
                            h.user.id,
                        );
                        if (
                          !run.file ||
                          (rev !== run.file.rev &&
                            rev !== run.detail.comparedRev)
                        )
                          throw new Error(
                            t(
                              "Bezugsdatei nicht verfügbar",
                              "File is unavailable",
                            ),
                          );
                        close();
                        h.show({
                          ...run.file,
                          rev,
                          comparedRev:
                            rev === run.file.rev
                              ? run.detail.comparedRev
                              : undefined,
                        });
                      }}
                    >
                      <FileText /> {r.file.anchor} · v{rev}
                    </Action>
                  ))}
                </div>
              )}
              {r.detail.reason && (
                <small>{displayError(r.detail.reason, t("de", "en"))}</small>
              )}
              {r.detail.timeChoice && (
                <small>
                  {displayError(r.detail.timeChoice, t("de", "en"))}
                </small>
              )}
              {r.delivery && (
                <p>
                  {channelName(r.detail.channel)} · {status(r.delivery.state)}
                  {r.delivery.updated
                    ? " · " + date(r.delivery.updated, a.schedule.zone)
                    : ""}
                </p>
              )}
              {r.delivery?.reason && (
                <small>{displayError(r.delivery.reason, t("de", "en"))}</small>
              )}
            </section>
          ))}
        </div>
      </div>
    </Modal>
  );
}
export function Tasks() {
  const h = useHub(),
    { data, error } = useData<Obj[]>("tasks?owner=" + h.user.id, 12000),
    [tab, show] = useState("all");
  const [channels, manage] = useState(false);
  const focusKey = ["task-focus", h.user.id],
    savedKey = ["task-saved", h.user.id];
  const { data: focus } = useQuery<Obj>({
    queryKey: focusKey,
    queryFn: skipToken,
    enabled: false,
  });
  const { data: saved } = useQuery<string>({
    queryKey: savedKey,
    queryFn: skipToken,
    enabled: false,
  });
  const selected = data?.find((a) => a.id === focus?.id),
    latest = data?.find((a) => a.id === saved);
  const edit = (a: Obj) => h.open("task", { o: a });
  const move = (a: Obj) => h.open("task", { move: { id: a.id } });
  async function send(a: Obj, k: string, minutes?: number) {
    const external = k === "now" && a.schedule.channel !== "internal";
    if (
      external &&
      !confirm(
        t(
          "Jetzt eine zusätzliche Zustellung auslösen? Es können Kosten entstehen.",
          "Trigger an additional delivery now? Charges may apply.",
        ) +
          " · " +
          channelName(a.schedule.channel),
      )
    )
      return;
    await post("tasks/" + a.id + "/" + k + "?owner=" + h.user.id, {
      rev: a.rev,
      minutes,
      confirm: external,
    });
    await invalidate("tasks", "notifications");
  }
  async function remove(a: Obj) {
    if (
      confirm(t("Aufgabe mit Verlauf löschen?", "Delete task and history?"))
    ) {
      await del("tasks/" + a.id + "?rev=" + a.rev + "&owner=" + h.user.id);
      await invalidate("tasks", "notifications");
    }
  }
  const visible = data?.filter(
    (a) =>
      tab === "all" ||
      a.state === tab ||
      (tab === "soon" &&
        a.next &&
        a.next > Date.now() &&
        a.next < Date.now() + 86400000) ||
      (tab === "due" && a.next && a.next <= Date.now()) ||
      (tab === "failed" &&
        ["failed", "unknown"].includes(a.runs[0]?.delivery?.state)),
  );
  return (
    <div className="taskPage">
      <div className="formbar">
        <h2>{t("Meine Erinnerungen", "My reminders")}</h2>
        <div className="row wrap">
          <TaskEvents />
          <button onClick={() => manage(true)}>
            <Bell />
            {t("Zustellwege", "Delivery channels")}
          </button>
          <button className="primary" onClick={() => h.open("task")}>
            <Plus />
            {t("Neue Aufgabe", "New task")}
          </button>
        </div>
      </div>
      {latest && (
        <section
          className="taskConfirmation callout"
          aria-label={t("Gespeicherte Aufgabe", "Saved task")}
        >
          <div className="row">
            <strong className="grow" role="status">
              {t("Gespeichert", "Saved")} · {latest.title}
            </strong>
            <Icon
              label={t("Bestätigung schließen", "Dismiss confirmation")}
              onClick={() => cache.setQueryData(savedKey, null)}
            >
              <X />
            </Icon>
          </div>
          <p>
            {status(latest.state)} · <Next a={latest} /> ·{" "}
            {latest.schedule.zone} · {channelName(latest.schedule.channel)}
          </p>
          <SourceLabel a={latest} />
          <div className="row wrap">
            <button onClick={() => edit(latest)}>
              <Pencil />
              {t("Bearbeiten", "Edit")}
            </button>
            {latest.state === "active" &&
              latest.next &&
              !latest.unavailable && (
                <button onClick={() => move(latest)}>
                  <Clock />
                  {t("Verschieben", "Postpone")}
                </button>
              )}
            {latest.state === "active" && (
              <Action onRun={() => send(latest, "pause")}>
                <Pause />
                {t("Pausieren", "Pause")}
              </Action>
            )}
            <Action onRun={() => remove(latest)}>
              <Trash2 />
              {t("Löschen", "Delete")}
            </Action>
          </div>
        </section>
      )}
      <Tabs
        tabs={{
          all: t("Alle", "All"),
          soon: t("Demnächst", "Upcoming"),
          active: t("Aktiv", "Active"),
          paused: t("Pausiert", "Paused"),
          due: t("Fällig", "Due"),
          done: t("Erledigt", "Done"),
          failed: t("Fehler", "Failed"),
        }}
        value={tab}
        change={show}
      />
      {error ? (
        <Issue error={error} />
      ) : !visible ? (
        <Busy />
      ) : visible.length ? (
        <div className="dataList">
          {visible.map((a) => (
            <div key={a.id} className="entry">
              <button className="grow" onClick={() => edit(a)}>
                <CalendarClock />
                <div className="entryName">
                  <strong>{a.title}</strong>
                  {a.project && (
                    <small>
                      {t("Projekt", "Project")} · {a.project.name}
                    </small>
                  )}
                  <small>
                    <Next a={a} /> · {a.schedule.zone} · {status(a.state)}
                  </small>
                  <SourceLabel a={a} />
                  {a.state === "paused" && a.runs[0]?.detail?.timeChoice && (
                    <small>{a.runs[0].detail.timeChoice}</small>
                  )}
                  {a.runs[0]?.delivery && (
                    <small>
                      {channelName(a.runs[0].detail.channel)} ·{" "}
                      {status(a.runs[0].delivery.state)}
                    </small>
                  )}
                </div>
              </button>
              {["active", "paused"].includes(a.state) && (
                <Icon
                  label={
                    a.state === "active"
                      ? t("Pausieren", "Pause")
                      : t("Fortsetzen", "Resume")
                  }
                  onClick={() =>
                    run(() =>
                      send(a, a.state === "active" ? "pause" : "resume"),
                    )
                  }
                >
                  {a.state === "active" ? <Pause /> : <Play />}
                </Icon>
              )}
              <Drop
                align="end"
                items={[
                  {
                    icon: Pencil,
                    label: t("Bearbeiten", "Edit"),
                    click: () => edit(a),
                  },
                  {
                    icon: Play,
                    label: t("Jetzt ausführen", "Run now"),
                    click: () => send(a, "now"),
                  },
                  a.schedule.repeat !== "event" && {
                    icon: AlarmClock,
                    label: t("10 Minuten schlummern", "Snooze 10 min"),
                    click: () => send(a, "snooze", 10),
                  },
                  a.next &&
                    a.state === "active" &&
                    !a.unavailable && {
                      icon: Clock,
                      label: t("Verschieben", "Postpone"),
                      click: () => move(a),
                    },
                  {
                    icon: History,
                    label: t("Verlauf", "History"),
                    click: () => {
                      cache.setQueryData(focusKey, { id: a.id });
                    },
                  },
                  {
                    icon: Check,
                    label: t("Erledigt", "Complete"),
                    click: () => send(a, "done"),
                  },
                  {
                    icon: Trash2,
                    label: t("Löschen", "Delete"),
                    danger: true,
                    click: () => remove(a),
                  },
                ]}
              />
            </div>
          ))}
        </div>
      ) : (
        <Empty
          icon={Bell}
          title={t("Keine Aufgaben in dieser Ansicht", "No tasks here")}
        >
          <p>
            {t(
              "Eine Erinnerung läuft auch bei geschlossenem Browser.",
              "Reminders run even when your browser is closed.",
            )}
          </p>
        </Empty>
      )}
      {selected && !h.dialog && (
        <TaskHistory
          a={selected}
          due={focus?.due}
          close={() => cache.setQueryData(focusKey, null)}
        />
      )}
      {channels && <TaskChannels close={() => manage(false)} />}
    </div>
  );
}
