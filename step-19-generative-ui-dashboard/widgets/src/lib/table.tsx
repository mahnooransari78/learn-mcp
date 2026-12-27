import type { ReactNode } from "react";
import { displayText } from "./text";

export type TableColumn<Row> = {
  key: string;
  label: string;
  align?: "left" | "right";
  render: (row: Row) => ReactNode;
};

/**
 * The shared table primitive used by the table widget and by future approved
 * table presets (events, business answers). Columns are server-defined and
 * cells are React nodes built with displayText, never raw HTML.
 */
export function DataTable<Row>({
  columns,
  rows,
  rowKey,
  emptyText = "No rows matched those filters.",
}: {
  columns: Array<TableColumn<Row>>;
  rows: Row[];
  rowKey: (row: Row) => string;
  emptyText?: string;
}) {
  if (rows.length === 0) {
    return <p className="widget-muted">{displayText(emptyText)}</p>;
  }

  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={column.align === "right" ? "num" : undefined}
              >
                {displayText(column.label)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)}>
              {columns.map((column) => (
                <td
                  key={column.key}
                  className={column.align === "right" ? "num" : undefined}
                >
                  {column.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
