import type { FullConfig } from "@playwright/test";

// Playwright otherwise force-terminates the Windows process tree and skips
// TemporaryDirectory cleanup. Wait for the disposable server to confirm it.
export default async function teardown(config: FullConfig) {
  const request = await fetch("http://127.0.0.1:18462/_checks/finish", {
    method: "POST",
    headers: { "X-Checks-Run": config.metadata.runId },
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!request.ok)
    throw new Error("Unable to dispose of the voice test server");
}
