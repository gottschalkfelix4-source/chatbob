import { useState } from "react";
import { Table2, ChartColumn, X } from "lucide-react";
import { t, region, type Obj } from "./api";
import { Icon } from "./ui";
import "./workbookChart.css";

type Point = {
  name: string;
  value: number | string | null;
  exactLabel?: string;
};
const palette = [
  "#2563a6",
  "#12826e",
  "#c47723",
  "#915bac",
  "#bc5374",
  "#357c9c",
];
const label = (v: Point["value"]) =>
  v == null
    ? "–"
    : typeof v === "number"
      ? v.toLocaleString(region, { maximumFractionDigits: 8 })
      : v;

function Plot({ chart }: { chart: Obj }) {
  const values = (chart.data as Point[]).slice(0, 40);
  if (
    !values.length ||
    values.some((x) => typeof x.value !== "number" || !Number.isFinite(x.value))
  )
    return (
      <span className="chartHint">
        {t(
          "Unvollständige Zahlenreihe · siehe Datentabelle",
          "Incomplete series · see data table",
        )}
      </span>
    );
  const series = values.map((x) => Number(x.value));
  const top = Math.max(...series, 0);
  const bottom = Math.min(...series, 0);
  const y = (v: number) => 22 + ((top - v) / (top - bottom || 1)) * 93;
  const step = 360 / values.length;
  const x = (n: number) => 15 + (n + 0.5) * step;
  const width = Math.min(42, step * 0.6);
  const sum = series.reduce((a, b) => a + b, 0);
  const pie = chart.kind === "PieChart";
  const line = chart.kind === "LineChart";
  const horizontal = chart.direction === "bar";
  const supported = pie
    ? sum > 0 && bottom >= 0 && chart.data.length <= 40
    : line || chart.kind === "BarChart";
  if (!supported)
    return (
      <span className="chartHint">
        {t("Grafik in der Druckansicht öffnen", "Open the chart in print view")}
      </span>
    );
  const gap = Math.max(1, Math.ceil(values.length / 5));
  const stepY = 126 / values.length;
  const posX = (v: number) => 100 + ((v - bottom) / (top - bottom || 1)) * 231;
  return (
    <svg viewBox="0 0 390 154" aria-hidden="true">
      {line && (
        <polyline
          stroke="#2563a6"
          strokeWidth="2.5"
          strokeLinejoin="round"
          fill="none"
          points={series.map((v, i) => x(i) + "," + y(v)).join(" ")}
        />
      )}
      {!pie && !horizontal && (
        <path d={"M15 " + y(0) + "H375"} stroke="currentColor" opacity=".26" />
      )}
      {values.map((p, i) => {
        const v = series[i],
          caption = String(p.name ?? "");
        const info = <title>{caption + " · " + label(v)}</title>;
        if (pie) {
          const offset = series.slice(0, i).reduce((a, b) => a + b, 0) / sum;
          const frac = v / sum;
          const color = palette[i % palette.length];
          return (
            <g key={i}>
              <circle
                cx="92"
                cy="77"
                r="32"
                fill="none"
                strokeWidth="64"
                stroke={color}
                pathLength={1}
                strokeDasharray={frac + " " + (1 - frac)}
                strokeDashoffset={-offset}
                transform="rotate(-90 92 77)"
              >
                {info}
              </circle>
              {i < 6 && (
                <>
                  <circle cx={199} cy={23 + i * 22} r={5} fill={color} />
                  <text x="213" y={27 + i * 22}>
                    {caption.slice(0, 14)}
                  </text>
                  <text x="374" y={27 + i * 22} textAnchor="end">
                    {label(Math.round(frac * 1000) / 10)} %
                  </text>
                </>
              )}
            </g>
          );
        }
        if (horizontal) {
          const center = 12 + stepY * (i + 0.5);
          return (
            <g key={i}>
              <rect
                x={Math.min(posX(0), posX(v))}
                y={center - stepY * 0.3}
                height={stepY * 0.6}
                width={Math.abs(posX(v) - posX(0))}
                fill={v < 0 ? "#bc5374" : "#2563a6"}
              >
                {info}
              </rect>
              {i % gap === 0 && (
                <>
                  <text x="89" y={center + 4} textAnchor="end">
                    {caption.slice(0, 12)}
                  </text>
                  <text x="380" textAnchor="end" y={center + 4}>
                    {label(v)}
                  </text>
                </>
              )}
            </g>
          );
        }
        return (
          <g key={i}>
            {line ? (
              <circle
                r="4"
                cx={x(i)}
                cy={y(v)}
                fill="#2563a6"
                stroke="white"
                strokeWidth="1.5"
              >
                {info}
              </circle>
            ) : (
              <rect
                x={x(i) - width / 2}
                y={Math.min(y(v), y(0))}
                width={width}
                height={Math.abs(y(v) - y(0))}
                fill={v < 0 ? "#bc5374" : "#2563a6"}
                rx={Math.min(3, width / 4)}
              >
                {info}
              </rect>
            )}
            {i % gap === 0 && (
              <>
                <text x={x(i)} y={y(v) + (v < 0 ? 14 : -8)} textAnchor="middle">
                  {label(v)}
                </text>
                <text x={x(i)} y="148" textAnchor="middle">
                  {caption.slice(0, 10)}
                </text>
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
}

export function WorkbookChart({
  chart,
  selected,
  select,
  close,
  changed,
}: {
  chart: Obj;
  selected?: boolean;
  select?: () => void;
  close?: () => void;
  changed?: boolean;
}) {
  const [table, show] = useState(false);
  const title = chart.title || chart.range;
  return (
    <figure
      className={
        "workChart" +
        (selected ? " selected" : "") +
        (changed ? " changed" : "")
      }
    >
      <div className="workPlot" onClick={select}>
        {select ? (
          <button
            type="button"
            className="chartHeading"
            aria-pressed={!!selected}
            aria-label={t("Diagramm auswählen", "Select chart") + " · " + title}
          >
            <b>{title}</b>
          </button>
        ) : (
          <b>{title}</b>
        )}
        {!table && <Plot chart={chart} />}
      </div>
      {table && (
        <table>
          <caption>
            {chart.categories ? chart.categories + " · " : ""}
            {chart.range}
          </caption>
          <thead>
            <tr>
              <th scope="col">{t("Kategorie", "Category")}</th>
              <th scope="col">{t("Wert", "Value")}</th>
            </tr>
          </thead>
          <tbody>
            {chart.data.map((p: Point, i: number) => (
              <tr key={i}>
                <th scope="row">{p.name}</th>
                <td>{p.exactLabel ?? label(p.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!table && chart.data.length > 40 && (
        <small>{t("Erste 40 Datenpunkte", "First 40 data points")}</small>
      )}
      <div className="chartActions">
        <Icon
          label={t("Datentabelle", "Data table")}
          aria-pressed={table}
          onClick={() => show(!table)}
        >
          {table ? <ChartColumn /> : <Table2 />}
        </Icon>
        {close && (
          <Icon
            label={t("Diagramme ausblenden", "Hide charts")}
            onClick={close}
          >
            <X />
          </Icon>
        )}
      </div>
    </figure>
  );
}
