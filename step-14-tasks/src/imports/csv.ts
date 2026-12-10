// Parsing and validation for the bulk order import CSV.
//
// This module is deliberately free of Workers, Neon and MCP imports so it can be
// tested with plain Node. It either returns a complete, structurally valid import
// or throws CsvValidationError with line-numbered reasons. Nothing is written to
// the database until this succeeds.
//
// One `source_ref` is one order. Rows that share a source_ref must agree on the
// customer and date; they become the lines of that order. That lets a customer
// export an order with several products from a normal spreadsheet.

import { isCalendarDate } from "../tools/date-range";

export const MAX_CSV_BYTES = 200_000;
export const MAX_ROWS = 1_000;
export const MAX_LINES_PER_ORDER = 100;
export const MAX_SOURCE_REF_LENGTH = 100;
export const MAX_EMAIL_LENGTH = 254;
export const MAX_PRODUCT_NAME_LENGTH = 200;
export const MAX_QUANTITY = 100_000;

const MAX_ISSUES = 50;
const EXPECTED_HEADER = [
  "source_ref",
  "customer_email",
  "order_date",
  "product_name",
  "quantity",
] as const;

export interface ParsedOrderLine {
  productName: string;
  quantity: number;
}

export interface ParsedOrder {
  /** Physical CSV line where the order starts (the header is line 1). */
  rowNumber: number;
  /** Physical CSV line where the order's last row sits. */
  lastRowNumber: number;
  /** How many CSV rows this order occupies. */
  rowCount: number;
  sourceRef: string;
  customerEmail: string;
  orderDate: string;
  lines: ParsedOrderLine[];
}

export interface ParsedImport {
  orders: ParsedOrder[];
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

// A small RFC 4180 parser: quoted fields may contain commas, quotes ("") and
// newlines. It trims blank records, which makes a trailing newline harmless.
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
  lines.push("Fix the rows and call bulk_import_orders again.");
  return [heading, ...lines].join("\n");
}

function hasControlCharacters(value: string): boolean {
  return /[\u0000-\u001F\u007F]/.test(value);
}

function isEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export function parseOrderImportCsv(input: string): ParsedImport {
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
  const issues: CsvIssue[] = [];
  const addIssue = (line: number, message: string) => {
    if (issues.length < MAX_ISSUES) issues.push({ line, message });
  };

  if (new Set(header).size !== header.length) {
    addIssue(headerRecord.line, "The header contains a duplicate column name.");
  }
  for (const expected of EXPECTED_HEADER) {
    if (!header.includes(expected)) {
      addIssue(headerRecord.line, `The header is missing the "${expected}" column.`);
    }
  }
  for (const actual of header) {
    if (!(EXPECTED_HEADER as readonly string[]).includes(actual)) {
      addIssue(headerRecord.line, `The header has an unexpected column "${actual}".`);
    }
  }

  if (issues.length > 0) {
    throw new CsvValidationError(issues);
  }

  const sourceIndex = header.indexOf("source_ref");
  const emailIndex = header.indexOf("customer_email");
  const dateIndex = header.indexOf("order_date");
  const productIndex = header.indexOf("product_name");
  const quantityIndex = header.indexOf("quantity");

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

  const orders = new Map<string, ParsedOrder>();

  for (const record of dataRecords) {
    if (record.fields.length !== header.length) {
      addIssue(
        record.line,
        `Expected ${header.length} columns but found ${record.fields.length}. Check for an unquoted comma.`,
      );
      continue;
    }

    const sourceRef = record.fields[sourceIndex].trim();
    const customerEmail = record.fields[emailIndex].trim();
    const orderDate = record.fields[dateIndex].trim();
    const productName = record.fields[productIndex].trim();
    const quantityText = record.fields[quantityIndex].trim();

    let rowOk = true;
    const fail = (message: string) => {
      addIssue(record.line, message);
      rowOk = false;
    };

    if (sourceRef === "") {
      fail("source_ref is required.");
    } else if (sourceRef.length > MAX_SOURCE_REF_LENGTH) {
      fail(`source_ref is longer than ${MAX_SOURCE_REF_LENGTH} characters.`);
    } else if (hasControlCharacters(sourceRef)) {
      fail("source_ref contains a control character. Use plain text.");
    }

    if (customerEmail === "") {
      fail("customer_email is required.");
    } else if (customerEmail.length > MAX_EMAIL_LENGTH) {
      fail(`customer_email is longer than ${MAX_EMAIL_LENGTH} characters.`);
    } else if (!isEmail(customerEmail)) {
      fail(`customer_email "${customerEmail}" is not a valid email address.`);
    } else if (hasControlCharacters(customerEmail)) {
      fail("customer_email contains a control character. Use plain text.");
    }

    if (!isCalendarDate(orderDate)) {
      fail("order_date must be a real calendar date in YYYY-MM-DD format, for example 2025-03-31.");
    }

    if (productName === "") {
      fail("product_name is required.");
    } else if (productName.length > MAX_PRODUCT_NAME_LENGTH) {
      fail(`product_name is longer than ${MAX_PRODUCT_NAME_LENGTH} characters.`);
    } else if (hasControlCharacters(productName)) {
      fail("product_name contains a control character. Use plain text.");
    }

    const quantity = Number(quantityText);
    if (!/^\d+$/.test(quantityText) || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
      fail(`quantity must be a whole number from 1 to ${MAX_QUANTITY.toLocaleString()}.`);
    }

    if (!rowOk) continue;

    const existing = orders.get(sourceRef);
    if (!existing) {
      orders.set(sourceRef, {
        rowNumber: record.line,
        lastRowNumber: record.line,
        rowCount: 1,
        sourceRef,
        customerEmail,
        orderDate,
        lines: [{ productName, quantity }],
      });
      continue;
    }

    if (existing.customerEmail !== customerEmail) {
      addIssue(
        record.line,
        `source_ref "${sourceRef}" was first used on row ${existing.rowNumber} with a different customer_email.`,
      );
      continue;
    }
    if (existing.orderDate !== orderDate) {
      addIssue(
        record.line,
        `source_ref "${sourceRef}" was first used on row ${existing.rowNumber} with a different order_date.`,
      );
      continue;
    }
    if (existing.lines.length >= MAX_LINES_PER_ORDER) {
      addIssue(
        record.line,
        `Order "${sourceRef}" already has ${MAX_LINES_PER_ORDER} lines, the maximum for one order.`,
      );
      continue;
    }
    if (existing.lines.some((line) => line.productName === productName)) {
      addIssue(
        record.line,
        `Product "${productName}" appears twice in order "${sourceRef}". Combine the rows into one quantity.`,
      );
      continue;
    }

    existing.lines.push({ productName, quantity });
    existing.lastRowNumber = record.line;
    existing.rowCount += 1;
  }

  if (issues.length > 0) {
    throw new CsvValidationError(issues);
  }

  const parsedOrders = [...orders.values()];
  if (parsedOrders.length === 0) {
    throw new CsvValidationError([
      { line: headerRecord.line, message: "The CSV has a header but no usable data rows." },
    ]);
  }

  return {
    orders: parsedOrders,
    totalRows: parsedOrders.reduce((count, order) => count + order.rowCount, 0),
  };
}
