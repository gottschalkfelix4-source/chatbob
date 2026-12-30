import type { Obj } from "./api";

export function col(n: number): string {
  return n < 1
    ? ""
    : col(Math.floor((n - 1) / 26)) + String.fromCharCode(65 + ((n - 1) % 26));
}
export function coord(cell: string) {
  const m = /^([A-Z]+)(\d+)$/i.exec(cell);
  if (!m) return [1, 1];
  return [
    Array.from(m[1].toUpperCase()).reduce(
      (a, c) => a * 26 + c.charCodeAt(0) - 64,
      0,
    ),
    Number(m[2]),
  ];
}
export function display(c: Obj | undefined, locale: string) {
  if (!c || c.value == null) return c?.state === "unknown" ? "#?" : "";
  if (c.type === "d")
    return new Date(c.value).toLocaleDateString(locale, {
      // ISO date-only strings are parsed at UTC midnight. A worksheet day
      // must not move to the previous day in a browser west of UTC.
      timeZone: /^\d{4}-\d\d-\d\d$/.test(c.value) ? "UTC" : undefined,
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
  if (typeof c.value !== "number") return String(c.value);
  const fmt = c.format || "";
  const currency =
    fmt.includes("€") || fmt.includes("EUR")
      ? "EUR"
      : fmt.includes("CHF")
        ? "CHF"
        : fmt.includes("GBP") || fmt.includes("£")
          ? "GBP"
          : fmt.includes("USD") || fmt.includes('"$"')
            ? "USD"
            : "";
  if (currency)
    return c.value.toLocaleString(locale, {
      style: "currency",
      currency,
    });
  if (fmt.includes("%"))
    return c.value.toLocaleString(locale, {
      style: "percent",
      maximumFractionDigits: 2,
    });
  return c.value.toLocaleString(locale, {
    maximumFractionDigits: 10,
    minimumFractionDigits: fmt.includes(".00") ? 2 : 0,
  });
}
