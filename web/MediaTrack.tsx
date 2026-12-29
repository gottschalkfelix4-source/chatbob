import { useEffect, useId, useRef, useState, type RefObject } from "react";
import {
  Captions,
  Camera,
  ScanText,
  SkipBack,
  SkipForward,
  Search,
  MessageSquarePlus,
} from "lucide-react";
import { t, type Obj } from "./api";
import { Icon } from "./ui";

export function time(value: number) {
  const n = Math.floor(Number.isFinite(value) ? Math.max(0, value) : 0);
  return [Math.floor(n / 3600), Math.floor(n / 60) % 60, n % 60]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
}
function sourceName(origin: string) {
  return origin === "audio"
    ? t("Transkript", "Transcript")
    : origin === "ocr"
      ? t("Bildtext · OCR", "On-screen text · OCR")
      : t("Bildbeschreibung", "Frame description");
}
const percent = (value: number, total: number) =>
  Math.max(0, Math.min(100, (100 * value) / total)) + "%";

type TrackProps = {
  entries: Obj[];
  media: RefObject<HTMLMediaElement | null>;
  position: number;
  duration: number;
  jump: (entry: Obj) => void;
  showCaptions: boolean;
  toggleCaptions: () => void;
};
export function MediaTrack({
  entries,
  media,
  position,
  duration,
  jump,
  showCaptions,
  toggleCaptions,
}: TrackProps) {
  const [speed, changeSpeed] = useState(1);
  useEffect(() => {
    const player = media.current;
    if (!player) return;
    const update = () => changeSpeed(player.playbackRate);
    update();
    player.addEventListener("ratechange", update);
    return () => player.removeEventListener("ratechange", update);
  }, [media]);
  const hasCaptions = entries.some(
    (e) => e.origin === "audio" && e.end != null,
  );
  const previous = entries.filter((a) => a.start < position - 0.18).at(-1);
  const next = entries.find((a) => a.start > position + 0.18);
  const lanes = ["audio", "frames", "ocr"].filter((origin) =>
    entries.some((a) => a.origin === origin),
  );
  const measured = Number.isFinite(duration) && duration > 0;
  return (
    <div className="avTrack">
      <div className="avTrackControls">
        <Icon
          label={t("Vorherige Zeitmarke", "Previous marker")}
          disabled={!previous}
          onClick={() => previous && jump(previous)}
        >
          <SkipBack />
        </Icon>
        <span className="avTime">
          {time(position)} <span>/ {measured ? time(duration) : "–"}</span>
        </span>
        <Icon
          label={t("Nächste Zeitmarke", "Next marker")}
          disabled={!next}
          onClick={() => next && jump(next)}
        >
          <SkipForward />
        </Icon>
        <span className="grow" />
        <select
          aria-label={t("Wiedergabetempo", "Playback speed")}
          value={speed}
          onChange={(event) => {
            if (media.current) {
              const rate = Number(event.currentTarget.value);
              media.current.playbackRate = rate;
              changeSpeed(rate);
            }
          }}
        >
          {[0.5, 0.75, 1, 1.25, 1.5, 2].map((n) => (
            <option key={n} value={n}>
              {n}×
            </option>
          ))}
        </select>
        {hasCaptions && (
          <Icon
            label={t("Untertitel einblenden", "Show captions")}
            aria-pressed={showCaptions}
            onClick={toggleCaptions}
          >
            <Captions />
          </Icon>
        )}
      </div>
      {measured && (
        <div className="avSeek">
          <div aria-hidden className="avLanes">
            {(lanes.length ? lanes : ["empty"]).map((origin) => (
              <div key={origin} className={"avLane " + origin}>
                {entries
                  .filter((a) => a.origin === origin)
                  .map((a) => (
                    <i
                      key={a.anchor}
                      style={{
                        left: percent(a.start, duration),
                        width: percent(
                          (a.end ?? a.start + 1) - a.start,
                          duration,
                        ),
                      }}
                    />
                  ))}
              </div>
            ))}
            <strong style={{ left: percent(position, duration) }} />
          </div>
          <input
            type="range"
            min={0}
            step={0.1}
            max={duration}
            value={Math.min(position, duration)}
            aria-label={t("Wiedergabeposition", "Playback position")}
            aria-valuetext={time(position) + " / " + time(duration)}
            onChange={(e) => {
              if (media.current)
                media.current.currentTime = Number(e.currentTarget.value);
            }}
          />
        </div>
      )}
    </div>
  );
}

// Use an in-memory text track for fullscreen video. Each cue contains escaped
// plain text, never HTML or an untrusted track URL.
export function useVideoCaptions(
  video: RefObject<HTMLMediaElement | null>,
  enabled: boolean,
  entries?: Obj[],
) {
  const target = useRef<{ node: HTMLVideoElement; track: TextTrack } | null>(
    null,
  );
  useEffect(() => {
    const el = video.current;
    if (
      !(el instanceof HTMLVideoElement) ||
      typeof VTTCue !== "function" ||
      !entries?.some((a) => a.origin === "audio" && a.end != null)
    )
      return;
    if (!target.current || target.current.node !== el)
      target.current = {
        node: el,
        track: el.addTextTrack("captions", t("Transkript", "Transcript")),
      };
    const { track } = target.current;
    const cues: VTTCue[] = [];
    try {
      track.mode = "hidden";
      for (const entry of entries) {
        if (
          entry.origin !== "audio" ||
          entry.end == null ||
          entry.end <= entry.start
        )
          continue;
        const text = entry.text
          .replaceAll("&", "&amp;")
          .replaceAll("<", "&lt;")
          .replaceAll(">", "&gt;");
        const cue = new VTTCue(entry.start, entry.end, text);
        track.addCue(cue);
        cues.push(cue);
      }
      track.mode = enabled ? "showing" : "disabled";
    } catch {
      track.mode = "disabled";
    }
    return () => {
      track.mode = "hidden";
      for (const cue of cues) track.removeCue(cue);
      track.mode = "disabled";
    };
  }, [video, entries, enabled]);
}

type MarkProps = {
  entries: Obj[];
  selected: string;
  position: number;
  jump: (entry: Obj) => void;
  attach?: () => void;
};
export function Markers({
  entries,
  selected,
  position,
  jump,
  attach,
}: MarkProps) {
  const [filter, choose] = useState("");
  const [query, search] = useState("");
  const selectedRow = useRef<HTMLLIElement>(null);
  const root = useId();
  const key = query.toLocaleLowerCase().trim();
  const shown = entries.filter(
    (a) =>
      (!filter || a.origin === filter) &&
      (!key ||
        a.text.toLocaleLowerCase().includes(key) ||
        time(a.start).includes(key)),
  );
  const active = shown.find((e) => e.anchor === selected);
  const kinds = ["audio", "frames", "ocr"].filter((kind) =>
    entries.some((e) => e.origin === kind),
  );
  useEffect(() => {
    if (selected && !active && entries.some((e) => e.anchor === selected)) {
      choose("");
      search("");
    }
    selectedRow.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  return (
    <>
      <div className="avFilter">
        <label>
          <Search aria-hidden />
          <input
            type="search"
            aria-label={t("Zeitmarken durchsuchen", "Search markers")}
            placeholder={t("Text oder Zeit suchen", "Find text or time")}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        {kinds.length > 1 && (
          <select
            aria-label={t("Art der Zeitmarke", "Marker type")}
            value={filter}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="">{t("Alle Spuren", "All tracks")}</option>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {sourceName(k)}
              </option>
            ))}
          </select>
        )}
      </div>
      {(filter || key) && (
        <div className="avRow">
          <small role="status">
            {shown.length} {t("von", "of")} {entries.length}{" "}
            {t("Zeitmarken", "markers")}
          </small>
          <button
            className="link"
            onClick={() => {
              choose("");
              search("");
            }}
          >
            {t("Alle zeigen", "Show all")}
          </button>
        </div>
      )}
      <ol className="avMarks">
        {shown.map((a, i) => {
          const Icon =
            a.origin === "audio"
              ? Captions
              : a.origin === "ocr"
                ? ScanText
                : Camera;
          const playing = a.start <= position && a.end > position;
          const id = root + "-" + i;
          return (
            <li
              key={a.anchor}
              data-origin={a.origin}
              data-active={playing ? "true" : undefined}
              ref={a === active ? selectedRow : undefined}
              className={a === active ? "chosen" : ""}
            >
              <div className="avRow">
                <button
                  onClick={() => jump(a)}
                  aria-current={a === active ? "true" : undefined}
                  aria-describedby={id}
                >
                  <Icon aria-hidden />
                  {time(a.start)}
                  {a.origin === "audio" && a.end != null
                    ? " – " + time(a.end)
                    : ""}
                </button>
                <small id={id}>{sourceName(a.origin)}</small>
                {playing && (
                  <small className="avNow">{t("Aktuell", "Current")}</small>
                )}
                {a === active && attach && (
                  <button className="avAttach" onClick={attach}>
                    <MessageSquarePlus />
                    {t("Im Chat verwenden", "Use in chat")}
                  </button>
                )}
              </div>
              <p>{a.text}</p>
            </li>
          );
        })}
      </ol>
    </>
  );
}
