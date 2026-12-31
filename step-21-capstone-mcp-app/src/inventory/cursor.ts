// Opaque keyset-pagination cursors.
//
// A cursor encodes the sort key of the last row on a page. The next page asks for rows
// strictly after that key, so pages neither repeat nor skip rows when data changes between
// calls. Encoding keeps clients from editing the key by accident; a malformed cursor is
// refused rather than treated as the first page.

export class InvalidCursorError extends Error {
  constructor() {
    super("Invalid cursor");
    this.name = "InvalidCursorError";
  }
}

export function encodeCursor(value: Record<string, string>): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeCursor(
  cursor: string | undefined,
  keys: readonly string[],
): Record<string, string> | null {
  if (!cursor) return null;
  try {
    const padded =
      cursor.replace(/-/g, "+").replace(/_/g, "/") +
      "=".repeat((4 - (cursor.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const value = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    const record = value as Record<string, unknown>;
    const result: Record<string, string> = {};
    for (const key of keys) {
      const part = record[key];
      if (typeof part !== "string" || part.length === 0) throw new Error();
      result[key] = part;
    }
    return result;
  } catch {
    throw new InvalidCursorError();
  }
}
