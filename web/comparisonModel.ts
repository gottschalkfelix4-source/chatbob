import type { Msg, Model } from "./api";

// A parent can have many independent retries. Only a single, identified run
// belongs together; old conversations without a run ID keep branch navigation.
export function comparisonFor(
  all: Msg[],
  current: Msg | undefined,
  owner: string,
): Msg[] {
  const run = current?.meta.comparison;
  if (
    !current?.parent ||
    current.owner !== owner ||
    current.role !== "assistant" ||
    typeof run !== "string" ||
    !run
  )
    return [];
  const answers = all.filter(
    (m) =>
      m.chat === current.chat &&
      m.parent === current.parent &&
      m.owner === owner &&
      m.role === "assistant" &&
      m.state !== "restricted" &&
      m.meta.comparison === run,
  );
  return answers.length >= 2 &&
    answers.length <= 4 &&
    answers.some((m) => m.id === current.id) &&
    new Set(answers.map((m) => m.model)).size === answers.length
    ? answers
    : [];
}

export function permittedModels(models: Model[], local: boolean) {
  return models.filter((m) => !local || !m.external);
}

export function canContinue(m: Msg) {
  return (
    !!m.text.trim() && ["done", "stopped", "interrupted"].includes(m.state)
  );
}

// Never combine currencies or show an unknown charge as zero.
export function comparisonTotals(answers: Msg[]) {
  const totals = new Map<string, number>();
  let unknown = 0,
    pending = 0,
    estimated = false;
  for (const { state, meta } of answers) {
    if (state === "waiting" || state === "running") {
      pending++;
      continue;
    }
    const cost = meta.usage?.cost,
      currency = meta.origin?.currency;
    if (
      !Number.isFinite(cost) ||
      typeof currency !== "string" ||
      !currency.trim()
    ) {
      unknown++;
      continue;
    }
    if (!meta.measured) estimated = true;
    totals.set(currency, (totals.get(currency) ?? 0) + cost);
  }
  return { totals, pending, unknown, estimated };
}
