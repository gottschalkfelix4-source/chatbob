import { region, t, type Obj } from "./api";

const money = (value: number | undefined) =>
  (value ?? 0).toLocaleString(region, { maximumSignificantDigits: 9 });

export function splitCurrency(scope: Obj) {
  const rows = scope.currencies ?? [];
  return rows.length > 1 || (rows.length === 1 && !rows[0].currency);
}

export function costUnit(scope: Obj) {
  const unit = scope.currencies?.length === 1 && scope.currencies[0].currency;
  return unit ? " · " + unit : "";
}

export function QuotaCosts({ scope }: { scope: Obj }) {
  if (!splitCurrency(scope)) return null;
  return (
    <div className="stack tight quotaCosts">
      <strong>{t("Kosten nach Währung", "Cost by currency")}</strong>
      {scope.currencies.map((entry: Obj) => (
        <small key={entry.currency || "unknown"}>
          <strong>
            {entry.currency || t("Währung unbekannt", "Currency unknown")}
          </strong>
          {" · "}
          {t("Gemessen", "Measured")} {money(entry.measured)}
          {" · "}
          {t("Geschätzt", "Estimated")} {money(entry.estimated)}
          {" · "}
          {t("Reserviert", "Reserved")} {money(entry.reserved)}
        </small>
      ))}
      {scope.limits.cost != null && (
        <small>
          {t("Gemeinsames Kostenlimit", "Shared cost limit")} ·{" "}
          {money(scope.limits.cost)}.{" "}
          {t(
            "Im laufenden Zeitraum ist die Währung uneindeutig. Kostenlose Modelle bleiben möglich.",
            "There is no single known currency for this window. Free models remain available.",
          )}
        </small>
      )}
    </div>
  );
}
