import { InvalidCursorError } from "../inventory/cursor";
import { InventoryError } from "../inventory/util";
import type { Identity } from "../tenant";
import { logDatabaseFailure, toolError, type ToolError } from "./errors";

// Shared behaviour for the inventory tool handlers: role refusals come before any database
// work, and domain errors are returned as recoverable messages while unexpected database
// errors are logged safely and never echoed to the model.

export function managerOnly(identity: Identity, action: string): ToolError | null {
  if (identity.role !== "manager") {
    return toolError(`403: only company managers can ${action}.`);
  }
  return null;
}

export function inventoryFailure(tool: string, error: unknown, fallback: string): ToolError {
  if (error instanceof InvalidCursorError) {
    return toolError(
      "Invalid cursor. Leave cursor out of the call to start again from the first page.",
    );
  }
  if (error instanceof InventoryError) {
    return toolError(error.message);
  }
  logDatabaseFailure(tool, error);
  return toolError(fallback);
}
