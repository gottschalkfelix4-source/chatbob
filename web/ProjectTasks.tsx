import { CalendarClock, History, Plus } from "lucide-react";
import { useState } from "react";
import {
  type Item,
  type Obj,
  cache,
  date,
  readableState,
  t,
  useData,
} from "./api";
import { useHub } from "./state";
import { Busy, Icon, Issue } from "./ui";
import "./tasks.css";

export default function ProjectTasks({ project }: { project: Item }) {
  const h = useHub();
  const [expanded, expand] = useState(false);
  const usable =
    h.can("tasks") &&
    !project.expires &&
    !project.meta.archive &&
    (project.owner === h.user.id ||
      project.usable ||
      project.actions?.includes("use"));
  const { data, error, refetch } = useData<Obj[]>(
    usable
      ? "tasks?owner=" +
          h.user.id +
          "&project=" +
          encodeURIComponent(project.id)
      : "",
    12000,
  );
  if (!usable) return null;
  const title = t("Meine Aufgaben im Projekt", "My project tasks");
  function open(o?: Obj) {
    h.open("task", { project, o, local: project.local, keepProject: true });
  }
  return (
    <section className="projectTasks stack" aria-label={title}>
      <div className="row wrap">
        <h3 className="grow">{title}</h3>
        <button
          type="button"
          className="primary"
          disabled={!!error || !data}
          onClick={() => open()}
        >
          <Plus />
          {t("Projektaufgabe", "Project task")}
        </button>
      </div>
      <small>
        {t(
          "Nur du siehst diese Erinnerungen. Sie benötigen Zugriff auf dieses Projekt.",
          "Only you see these reminders. They require access to this project.",
        )}
      </small>
      {error ? (
        <Issue error={error} retry={refetch} />
      ) : !data ? (
        <Busy />
      ) : data.length === 0 ? (
        <p>{t("Noch keine Aufgaben", "No tasks yet")}</p>
      ) : (
        <div className="dataList">
          {data.slice(0, expanded ? data.length : 4).map((o) => (
            <div className="entry" key={o.id}>
              <button type="button" className="grow" onClick={() => open(o)}>
                <CalendarClock />
                <div className="entryName">
                  <strong>{o.title}</strong>
                  <small>
                    {readableState(o.state)}
                    {o.next
                      ? " · " + date(o.next, o.schedule.zone)
                      : o.schedule.repeat === "event"
                        ? " · " + t("Dateiereignis", "File event")
                        : ""}
                  </small>
                </div>
              </button>
              <Icon
                label={t("Verlauf", "History") + " · " + o.title}
                onClick={() => {
                  cache.setQueryData(["task-focus", h.user.id], { id: o.id });
                  h.go("tasks");
                }}
              >
                <History />
              </Icon>
            </div>
          ))}
        </div>
      )}
      {data && !error && data.length > 4 && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => expand(!expanded)}
        >
          {expanded
            ? t("Weniger anzeigen", "Show fewer")
            : t("Alle anzeigen", "Show all") + " · " + data.length}
        </button>
      )}
    </section>
  );
}
