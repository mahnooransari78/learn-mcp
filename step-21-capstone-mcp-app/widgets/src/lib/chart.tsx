import { displayText } from "./text";

export type BarChartRow = {
  key: string;
  label: string;
  value: number;
  detail?: string;
};

/**
 * The shared horizontal bar chart primitive. Every widget that compares
 * grouped values maps its rows into this shape; the primitive owns the scale
 * and value formatting so chart widgets stay visually consistent.
 */
export function BarChart({
  rows,
  formatValue,
  emptyText = "No data matched those filters.",
  totalLabel = "Total",
  showTotal = true,
}: {
  rows: BarChartRow[];
  formatValue: (value: number) => string;
  emptyText?: string;
  totalLabel?: string;
  showTotal?: boolean;
}) {
  if (rows.length === 0) {
    return <p className="widget-muted">{displayText(emptyText)}</p>;
  }

  const safeRows = rows.map((row) => ({
    ...row,
    value: Number.isFinite(row.value) ? row.value : 0,
  }));
  const total = safeRows.reduce((sum, row) => sum + row.value, 0);
  const largest = safeRows.reduce((max, row) => Math.max(max, row.value), 0);

  return (
    <>
      <ul className="chart">
        {safeRows.map((row) => (
          <li className="chart-row" key={row.key}>
            <span className="chart-label" title={displayText(row.label)}>
              {displayText(row.label)}
            </span>
            <span className="chart-track" aria-hidden="true">
              <span
                className="chart-bar"
                style={{
                  width: `${largest > 0 ? Math.max((row.value / largest) * 100, 2) : 0}%`,
                }}
              />
            </span>
            <span className="chart-value">{formatValue(row.value)}</span>
            {row.detail ? (
              <span className="chart-detail">{displayText(row.detail)}</span>
            ) : null}
          </li>
        ))}
      </ul>

      {showTotal ? (
        <div className="total-row">
          <span>{totalLabel}</span>
          <span className="num">{formatValue(total)}</span>
        </div>
      ) : null}
    </>
  );
}
