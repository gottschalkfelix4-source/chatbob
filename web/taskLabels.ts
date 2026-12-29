import { date, region, t } from "./api";

export const channelName = (name: string) =>
  name === "push"
    ? t("Browser-Push", "Browser push")
    : name === "email"
      ? t("E-Mail", "Email")
      : "Chatbob";

export function occurrenceLabel(instant: number, tz: string) {
  const parts = new Intl.DateTimeFormat(region, {
    weekday: "short",
    timeZone: tz,
    timeZoneName: "shortOffset",
  }).formatToParts(instant);
  return [
    parts.find((x) => x.type === "weekday")?.value,
    date(instant, tz),
    parts.find((x) => x.type === "timeZoneName")?.value,
  ]
    .filter(Boolean)
    .join(" · ");
}
