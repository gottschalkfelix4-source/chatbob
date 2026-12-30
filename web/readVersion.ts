import { call, type Obj } from "./api";

// A comparison is always explicit, revision-pinned and independently authorized.
export async function readVersion(
  id: string,
  rev: number,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const data = await call<Obj>(
    "files/" + encodeURIComponent(id) + "/view?rev=" + rev,
    "GET",
    undefined,
    signal,
  );
  signal.throwIfAborted();
  if (
    data.file?.id !== id ||
    data.rev !== rev ||
    !Array.isArray(data.file?.actions) ||
    !data.file.actions.includes("view") ||
    !data.view
  )
    throw new Error("view");
  return data.view;
}
