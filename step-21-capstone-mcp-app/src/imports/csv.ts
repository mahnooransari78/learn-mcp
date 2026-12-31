// Parsing and structural validation for CSV stock imports.
//
// This module is deliberately free of Workers, Neon and MCP imports so it can be tested with
// plain Node. The producer checks the file size, the header and the number of columns, then
// queues rows in batches. Per-row data problems (an unknown SKU, an invalid cost or count)
// are recorded by the consumer in import_rows and reported through get_import_status, so one
// bad row never rejects the whole file.

export const MAX_CSV_BYTES = 200_000;
export const MAX_ROWS = 1_000;
export const MAX_FILE_NAME_LENGTH = 200;
const MAX_ISSUES = 50;

export const IMPORT_KINDS = ["supplier_price_list", "stock_count"] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

// The exact two-column contract for each kind. A price list carries unit costs; a stock
// count carries counted quantities.
export const EXPECTED_COLUMNS: Record<ImportKind, readonly [string, string]> = {
  supplier_price_list: ["sku", "unit_cost"],
  stock_count: ["sku", "counted_quantity"],
};

export interface ParsedImportRow {
  /** Physical CSV line where the data row starts (the header is line 1). */
  rowNumber: number;
  sku: string;
  value: string;
  rawRow: string;
}

export interface ParsedImport {
  kind: ImportKind;
  rows: ParsedImportRow[];
  totalRows: number;
}

export interface CsvIssue {
  line: number;
  message: string;
}

export class CsvValidationError extends Error {
  readonly issues: CsvIssue[];

  constructor(issues: CsvIssue[]) {
    super(formatIssues(issues));
    this.name = "CsvValidationError";
    this.issues = issues;
  }
}

// Internal parser failure (usually an unclosed quote). It is converted into a
// CsvValidationError so the tool has one error type to handle.
class CsvParseError extends Error {
  readonly line: number;

  constructor(message: string, line: number) {
    super(message);
    this.name = "CsvParseError";
    this.line = line;
  }
}

export interface CsvRecord {
  /** Physical line where the record starts. */
  line: number;
  fields: string[];
}

// A small RFC 4180 parser: quoted fields may contain commas, quotes ("") and newlines. It
// trims blank records, which makes a trailing newline harmless.
export function parseCsvRecords(input: string): CsvRecord[] {
  const text = input.startsWith("\uFEFF") ? input.slice(1) : input;
  const records: CsvRecord[] = [];
  let fields: string[] = [];
  let field = "";
  let inQuotes = false;
  let quoteClosed = false;
  let atFieldStart = true;
  let line = 1;
  let recordLine = 1;

  const pushField = () => {
    fields.push(field);
    field = "";
    atFieldStart = true;
    quoteClosed = false;
  };

  const pushRecord = () => {
    pushField();
    if (fields.some((value) => value.trim() !== "")) {
      records.push({ line: recordLine, fields });
    }
    fields = [];
    recordLine = line;
  };

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];

    if (inQuotes) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
          quoteClosed = true;
        }
      } else {
        if (character === "\n") line += 1;
        field += character;
      }
      continue;
    }

    if (quoteClosed) {
      // Tolerate whitespace after the closing quote, then require a separator.
      if (character === " " || character === "\t") continue;
      if (character === ",") {
        pushField();
        continue;
      }
      if (character === "\r" || character === "\n") {
        if (character === "\r" && text[index + 1] === "\n") index += 1;
        line += 1;
        pushRecord();
        continue;
      }
      throw new CsvParseError(
        "Unexpected text after a closing quote. Put commas and line breaks outside the quotes.",
        line,
      );
    }

    if (character === '"') {
      if (!atFieldStart) {
        throw new CsvParseError(
          "A quote appeared in the middle of an unquoted value. Wrap the whole value in quotes.",
          line,
        );
      }
      inQuotes = true;
      atFieldStart = false;
      continue;
    }

    if (character === ",") {
      pushField();
      continue;
    }

    if (character === "\r" || character === "\n") {
      if (character === "\r" && text[index + 1] === "\n") index += 1;
      line += 1;
      pushRecord();
      continue;
    }

    field += character;
    atFieldStart = false;
  }

  if (inQuotes) {
    throw new CsvParseError("A quoted value is not closed.", line);
  }

  if (field !== "" || fields.length > 0) {
    pushRecord();
  }

  return records;
}

function formatIssues(issues: CsvIssue[]): string {
  const shown = issues.slice(0, 20);
  const heading =
    issues.length === 1
      ? "The CSV could not be imported and nothing was queued:"
      : `The CSV has ${issues.length} problems and nothing was queued:`;
  const lines = shown.map((issue) => `- Row ${issue.line}: ${issue.message}`);
  if (issues.length > shown.length) {
    lines.push(`- ...and ${issues.length - shown.length} more.`);
  }
  lines.push("Fix the file and call start_stock_import again.");
  return [heading, ...lines].join("\n");
}

// Keep message payloads small and always invalid when the original field was absurdly long:
// a value longer than 100 characters cannot be a valid cost or count, and an SKU longer than
// 64 characters cannot exist. Truncation keeps the row visible in the report.
function capForMessage(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 3)}...` : value;
}

export function parseStockImportCsv(input: string, kind: ImportKind): ParsedImport {
  const bytes = new TextEncoder().encode(input).byteLength;
  if (bytes > MAX_CSV_BYTES) {
    throw new CsvValidationError([
      {
        line: 1,
        message: `The CSV is ${bytes.toLocaleString()} bytes. The limit is ${MAX_CSV_BYTES.toLocaleString()} bytes; split it into smaller files.`,
      },
    ]);
  }

  let records: CsvRecord[];
  try {
    records = parseCsvRecords(input);
  } catch (error) {
    if (error instanceof CsvParseError) {
      throw new CsvValidationError([{ line: error.line, message: error.message }]);
    }
    throw error;
  }

  if (records.length === 0) {
    throw new CsvValidationError([{ line: 1, message: "The CSV is empty." }]);
  }

  const headerRecord = records[0];
  const header = headerRecord.fields.map((value) => value.trim().toLowerCase());
  const expected = EXPECTED_COLUMNS[kind];
  const issues: CsvIssue[] = [];
  const addIssue = (line: number, message: string) => {
    if (issues.length < MAX_ISSUES) issues.push({ line, message });
  };

  if (new Set(header).size !== header.length) {
    addIssue(headerRecord.line, "The header contains a duplicate column name.");
  }
  for (const column of expected) {
    if (!header.includes(column)) {
      addIssue(headerRecord.line, `The header is missing the "${column}" column.`);
    }
  }
  for (const actual of header) {
    if (!(expected as readonly string[]).includes(actual)) {
      addIssue(headerRecord.line, `The header has an unexpected column "${actual}".`);
    }
  }
  if (issues.length === 0 && header.length !== expected.length) {
    addIssue(
      headerRecord.line,
      `The header must be exactly "${expected.join(",")}".`,
    );
  }
  if (issues.length > 0) {
    throw new CsvValidationError(issues);
  }

  const skuIndex = header.indexOf("sku");
  const valueIndex = header.indexOf(expected[1]);

  const dataRecords = records.slice(1);
  if (dataRecords.length === 0) {
    throw new CsvValidationError([
      { line: headerRecord.line, message: "The CSV has a header but no data rows." },
    ]);
  }
  if (dataRecords.length > MAX_ROWS) {
    throw new CsvValidationError([
      {
        line: dataRecords[MAX_ROWS].line,
        message: `The CSV has ${dataRecords.length.toLocaleString()} data rows. The limit is ${MAX_ROWS.toLocaleString()}; split it into smaller files.`,
      },
    ]);
  }

  const rows: ParsedImportRow[] = [];
  for (const record of dataRecords) {
    if (record.fields.length !== header.length) {
      addIssue(
        record.line,
        `Expected ${header.length} columns but found ${record.fields.length}. Check for an unquoted comma.`,
      );
      continue;
    }
    rows.push({
      rowNumber: record.line,
      sku: capForMessage(record.fields[skuIndex].trim(), 200),
      value: capForMessage(record.fields[valueIndex].trim(), 100),
      rawRow: capForMessage(record.fields.join(",").trim(), 500),
    });
  }

  if (issues.length > 0) {
    throw new CsvValidationError(issues);
  }

  return {
    kind,
    rows,
    totalRows: rows.length,
  };
}
