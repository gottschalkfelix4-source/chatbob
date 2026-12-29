import { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { call, type Obj, t, useData } from "./api";
import { Busy, Issue } from "./ui";

// An exact email search belongs in the body, never in URLs or query keys.
export function useRecipients(enabled: boolean) {
  const first = useData<Obj[]>(enabled ? "recipients" : "");
  const [query, search] = useState("");
  const [matches, show] = useState<{
    term: string;
    items: Obj[];
    error?: Error;
  }>();
  const [request, next] = useState(0);
  const term = query.trim();
  useEffect(() => {
    if (!enabled || !term) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      call<Obj[]>(
        "recipients/search",
        "POST",
        { query: term },
        controller.signal,
      )
        .then((items) => {
          if (!controller.signal.aborted) show({ term, items });
        })
        .catch((error) => {
          if (!controller.signal.aborted) show({ term, items: [], error });
        });
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [term, enabled, request]);
  const result = term === matches?.term ? matches : undefined;
  return {
    query,
    search,
    options: term ? result?.items : first.data,
    directory: first.data,
    error: term ? result?.error : first.error,
    retry: () => {
      if (term) {
        show(undefined);
        next((x) => x + 1);
      } else void first.refetch();
    },
  };
}

export function useShareReview(
  o: Obj,
  version: string | undefined,
  recipient: Obj | undefined,
  role: string,
  expires: string,
  leaf?: string,
) {
  const actions =
    role === "edit"
      ? ["view", "use", "edit", "download"]
      : role === "download"
        ? ["view", "use", "download"]
        : role === "use"
          ? ["view", "use"]
          : role === "comment" && o.kind === "project"
            ? ["view", "comment"]
            : ["view"];
  const payload = {
    target: recipient?.id,
    audience: recipient?.audience,
    actions,
    ...(o.kind === "chat" ? { leaf } : {}),
    expires: expires ? new Date(expires).getTime() : null,
  };
  const path = "items/" + o.id + "/share/review";
  const review = useQuery<Obj, Error>({
    queryKey: [path, version, payload],
    queryFn: ({ signal }) => call(path, "POST", payload, signal),
    enabled: !!version && !!recipient,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  const result = review.data;
  const stale =
    !!result && (result.impact !== version || result.name !== recipient?.name);
  const ready =
    !!result &&
    !stale &&
    !review.isFetching &&
    !review.isError &&
    !result.empty;
  const counts = new Map<string, number>(
    result?.rows.map((entry: Obj) => [entry.id, entry.readers]) ?? [],
  );
  return { payload, review, result, stale, ready, counts };
}

export function ShareVisibility({
  state,
  refresh,
  clean,
}: {
  state: ReturnType<typeof useShareReview>;
  refresh: () => void;
  clean?: () => void;
}) {
  const { payload, review, result, stale } = state;
  if (review.error)
    return (
      <div className="stack tight">
        <Issue error={review.error} retry={refresh} />
        {clean && (
          <button onClick={clean}>
            {t(
              "Eigene Fragen in eine private Kopie übernehmen",
              "Copy your prompts to a private chat",
            )}
          </button>
        )}
      </div>
    );
  if (!result || review.isFetching) return <Busy />;
  if (stale)
    return (
      <button onClick={refresh}>
        {t("Freigabevorschau aktualisieren", "Refresh sharing preview")}
      </button>
    );
  return (
    <div className="stack tight" role="status">
      <strong>
        {result.name} · {result.readers}{" "}
        {result.readers === 1
          ? t("berechtigtes Konto", "account with access")
          : t("berechtigte Konten", "accounts with access")}
      </strong>
      {payload.audience === "group" && (
        <small>
          {t(
            "Auch künftige Gruppenmitglieder erhalten Zugriff, solange die Freigabe gilt.",
            "New members will also have access while this grant is active.",
          )}
        </small>
      )}
      {result.active > result.readers && (
        <small>
          {t(
            "Für diese Inhalte ist zusätzlich Projektzugriff nötig.",
            "Project access is also required for this content.",
          )}
        </small>
      )}
      {result.empty && (
        <span>
          {t(
            "Kein Inhalt ist mit den aktuellen Rechten lesbar.",
            "Current permissions do not allow this recipient to read any of the content.",
          )}
        </span>
      )}
      {result.rows.length > 0 && (
        <small>
          {t(
            "Die Vorschau gilt für die aktuellen Zugriffsrechte der Empfänger.",
            "This preview reflects the recipients’ current permissions.",
          )}
        </small>
      )}
    </div>
  );
}
