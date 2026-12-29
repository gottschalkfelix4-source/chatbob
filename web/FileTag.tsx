import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, FileLock2 } from "lucide-react";
import { type Item, type Ref, call, run, save, t, url } from "./api";
import { useHub } from "./state";
import { KindIcon, Icon } from "./ui";
import { useDeniedFiles, deniedStatus, signalFileAccess } from "./FileAccess";
import "./fileTag.css";

export function FileThumbnail({
  file,
  enabled,
}: {
  file: Ref;
  enabled: boolean;
}) {
  const h = useHub();
  const ext = (file.ext || file.name.split(".").at(-1) || "").toLowerCase();
  const [failed, setFailed] = useState(false);
  const office = /^(xlsx|docx|pptx)$/.test(ext);
  const render = office
    ? !!h.boot?.office
    : /^(pdf|jpg|jpeg|png|webp|gif|bmp|tiff?)$/.test(ext);
  return (
    <span className="fileThumb" data-format={ext} aria-hidden="true">
      <KindIcon ext={ext} />
      {enabled && render && !failed && (
        <img
          alt=""
          decoding="async"
          loading="lazy"
          src={url(
            "files/" +
              file.id +
              "/preview?rev=" +
              file.rev +
              "&scale=0.3&compact=true",
          )}
          onError={() => setFailed(true)}
        />
      )}
    </span>
  );
}

type TagProps = {
  file: Ref;
  readiness?: string;
  remove?: () => void;
  click?: () => void;
};

export function FileTag(props: TagProps) {
  const h = useHub();
  return (
    <CheckedTag
      key={h.user.id + ":" + props.file.id + ":" + props.file.rev}
      {...props}
    />
  );
}
function CheckedTag({ file, readiness, remove, click }: TagProps) {
  const h = useHub();
  const actor = h.user.id;
  const denied = useDeniedFiles(actor, file);
  const tag = useRef<HTMLDivElement>(null);
  const [near, observe] = useState(false);
  useEffect(() => {
    if (!tag.current) return;
    const monitor = new IntersectionObserver(
      ([entry]) => observe(entry.isIntersecting),
      { rootMargin: "80px" },
    );
    monitor.observe(tag.current);
    return () => monitor.disconnect();
  }, []);
  const path = "files/" + file.id;
  const access =
    path + "/access?rev=" + file.rev + "&actor=" + encodeURIComponent(actor);
  const valid =
    !(file as Ref & { blocked?: boolean }).blocked &&
    typeof file.id === "string" &&
    /^[a-z0-9_-]{1,80}$/iu.test(file.id) &&
    Number.isSafeInteger(file.rev) &&
    file.rev > 0 &&
    (file.ext === undefined || typeof file.ext === "string") &&
    typeof file.name === "string";
  const query = useQuery<Item, Error>({
    queryKey: [access],
    queryFn: ({ signal }) => call<Item>(access, "GET", undefined, signal),
    enabled: near && valid,
    refetchInterval: (q) =>
      near && q.state.data?.owner !== actor ? 5000 : false,
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
  });
  const info =
    query.isFetchedAfterMount && !query.error ? query.data : undefined;
  const visible =
    !!info &&
    info.id === file.id &&
    info.rev >= file.rev &&
    Array.isArray(info.actions) &&
    info.actions.includes("view");
  const forbidden = !valid || deniedStatus(query.error) || (!!info && !visible);
  useEffect(() => {
    if (!valid) return;
    if (forbidden) signalFileAccess(actor, file, false);
    else if (visible) signalFileAccess(actor, file, true);
  }, [
    file.id,
    file.rev,
    actor,
    valid,
    forbidden,
    visible,
    query.dataUpdatedAt,
  ]);
  const blocked = forbidden || denied(file);
  const download =
    visible &&
    !remove &&
    info?.actions?.includes("download") &&
    h.can("export");
  const ext = (
    (valid && (file.ext || file.name.split(".").at(-1))) ||
    ""
  ).toUpperCase();
  const status =
    readiness ||
    (visible && info!.rev !== file.rev
      ? t("Frühere Version", "Earlier version")
      : undefined);
  return (
    <div
      ref={tag}
      className="filetag"
      data-file-ref={file.id}
      data-version={file.rev}
    >
      {blocked ? (
        <small className="fileLocked">
          <FileLock2 aria-hidden="true" />
          {t("Datei nicht verfügbar", "File unavailable")}
        </small>
      ) : (
        <>
          <button
            type="button"
            className="fileTagOpen"
            onClick={click || (() => h.show(file))}
            title={t("Öffnen", "Open") + " · " + file.name + " · v" + file.rev}
          >
            <FileThumbnail file={file} enabled={visible} />
            <span>
              <b className="ellipsis">{file.name}</b>
              <small className="ellipsis">
                {file.anchor || ext} · v{file.rev}
                {status && " · " + status}
              </small>
            </span>
          </button>
          {download && (
            <Icon
              className="fileTagDownload"
              label={
                t("Herunterladen", "Download") +
                " · " +
                file.name +
                " · v" +
                file.rev
              }
              onClick={() =>
                run(() => save(path + "/download?rev=" + file.rev, file.name))
              }
            >
              <Download aria-hidden="true" />
            </Icon>
          )}
        </>
      )}
      {remove && (
        <Icon
          label={t("Entfernen", "Remove") + (blocked ? "" : " " + file.name)}
          onClick={remove}
        >
          ×
        </Icon>
      )}
    </div>
  );
}
