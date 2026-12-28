import type { FullConfig } from "@playwright/test";
import { access, rename } from "node:fs/promises";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";

// Windows taskkill would skip Python's TemporaryDirectory cleanup.
export default async function teardown(config: FullConfig) {
  const id = config.metadata.runId;
  if (!/^[a-f0-9-]{36}$/.test(id)) throw Error("Invalid event fixture");
  const marker = path.resolve(
    import.meta.dirname,
    "../../.local/event-checks",
    id,
  );
  await rename(marker + ".running", marker + ".stop");
  for (let n = 0; n < 100; n++) {
    try {
      await access(marker + ".stop");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
      throw e;
    }
    await wait(100);
  }
  throw Error("Event fixture did not close");
}
