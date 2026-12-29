import { useEffect, useRef, useState } from "react";
import { ApiError, post, t, type Obj } from "./api";

type Result = { chat: string; question: string; answers: string[] };
type RecordId = {
  key: string;
  request: string;
  version?: number;
  keep?: boolean;
};
type Status = ({ received: true } & Result) | { received: false };
export class DeliveryError extends Error {}

function previous(key: string, temporary: boolean): RecordId | undefined {
  if (!key || temporary) return;
  try {
    const request = sessionStorage.getItem(key);
    if (request && /^[a-zA-Z0-9_-]{8,128}$/.test(request))
      return { key, request };
  } catch {
    /* Optional storage. */
  }
}

export function useChatDelivery(
  owner: string,
  scope: string,
  temporary: boolean,
) {
  const key = scope ? "chatbob.delivery." + owner + "." + scope : "";
  const [unresolved, mark] = useState<RecordId>();
  const current = useRef(key),
    retry = useRef<
      { key: string; payload: string; request: string } | undefined
    >(undefined);
  current.current = key;
  useEffect(() => {
    retry.current = undefined;
    mark(previous(key, temporary));
  }, [key, temporary]);

  function forget(item: RecordId) {
    mark((v) => (v?.request === item.request ? undefined : v));
    try {
      if (
        !temporary &&
        item.key &&
        sessionStorage.getItem(item.key) === item.request
      )
        sessionStorage.removeItem(item.key);
    } catch {
      /* No persistent storage is needed for receipts. */
    }
  }

  async function check(item: RecordId): Promise<Result> {
    let status: Status;
    try {
      status = await post<Status>("chat/receipt", {
        owner,
        request: item.request,
      });
    } catch (error) {
      if (
        error instanceof ApiError &&
        [401, 403, 404, 409].includes(error.status)
      ) {
        forget(item);
        throw error;
      }
      if (item.key === current.current) mark(item);
      throw new DeliveryError(
        t(
          "Keine Empfangsbestätigung. Bitte prüfe die Zustellung vor dem erneuten Senden.",
          "No acknowledgement. Check delivery before sending again.",
        ),
      );
    }
    forget(item);
    if (!status.received)
      throw new DeliveryError(
        t(
          "Bisher kein Eingang bestätigt. Prüfe deinen Entwurf und sende ihn bei Bedarf erneut.",
          "No delivery confirmed. Review your draft and send it again if needed.",
        ),
      );
    retry.current = undefined;
    return status;
  }

  async function submit(
    data: Obj,
    version: number,
    keep: boolean,
  ): Promise<Result> {
    // Keep an identical retry on the same ID even when a delayed write races a
    // negative receipt. Never persist text, files, destinations or approvals.
    const payload = JSON.stringify({
      ...data,
      approval: undefined,
      request: undefined,
    });
    const request =
      retry.current?.key === key && retry.current.payload === payload
        ? retry.current.request
        : data.request;
    const item = { key, request, version, keep };
    if (key && !temporary) {
      try {
        sessionStorage.setItem(key, request);
      } catch {
        /* In-memory only. */
      }
    }
    try {
      const result = await post<Result>("send", { ...data, request });
      forget(item);
      retry.current = undefined;
      return result;
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status < 500 &&
        error.status !== 408
      ) {
        forget(item);
        throw error;
      }
      if (key === current.current) retry.current = { key, payload, request };
      // A receipt check is read-only. Only an explicit user action can resend.
      return check(item);
    }
  }
  return {
    submit,
    check,
    unresolved: unresolved?.key === key ? unresolved : undefined,
  };
}
