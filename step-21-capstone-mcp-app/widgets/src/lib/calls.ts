import type { App } from "@modelcontextprotocol/ext-apps";
import { readStructuredContent, type ToolResult } from "./app";
import type {
  ConfirmationPending,
  PurchaseOrderDetail,
  PurchaseOrderResponse,
} from "./types";

/** Reads the two-call fallback confirmation from a tool result, if this was the first call. */
export function readPendingConfirmation(result: ToolResult): ConfirmationPending | null {
  const structured = readStructuredContent<Record<string, unknown>>(result);
  if (!structured || structured.confirmation_required !== true) return null;
  if (typeof structured.confirmation_token !== "string") return null;

  return {
    confirmation_required: true,
    confirmation_token: structured.confirmation_token,
    summary: typeof structured.summary === "string" ? structured.summary : "",
    expires_in_seconds:
      typeof structured.expires_in_seconds === "number" ? structured.expires_in_seconds : 300,
  };
}

/** Reads the updated purchase order from a create/action tool result. */
export function readPurchaseOrder(result: ToolResult): PurchaseOrderDetail | null {
  const structured = readStructuredContent<PurchaseOrderResponse>(result);
  return structured?.purchase_order ?? null;
}

/**
 * Some hosts handle a form elicitation on the widget's behalf and return the final
 * result; if a host hands back the raw multi-round-trip answer instead, tell the person
 * to finish the confirmation in their client.
 */
export function isInputRequired(result: ToolResult): boolean {
  return (result as unknown as { resultType?: unknown }).resultType === "input_required";
}

/** Tells the model what changed after a widget action, when the host supports it. */
export async function updateModelContextFromWidget(
  app: App,
  text: string,
  structuredContent: Record<string, unknown>,
): Promise<void> {
  if (!app.getHostCapabilities()?.updateModelContext) return;
  try {
    await app.updateModelContext({
      content: [{ type: "text", text }],
      structuredContent,
    });
  } catch (cause) {
    console.warn("[stockroom widget] could not update model context", cause);
  }
}
