import type { McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import { useApp, useHostStyles } from "@modelcontextprotocol/ext-apps/react";
import { useEffect, useState, type ReactNode } from "react";
import "./styles.css";

/**
 * The shape of a tool result as a widget sees it.
 *
 * Only the fields every MCP Apps widget needs are typed: the structured content
 * (preferred) and the text fallback. The host passes the tool's real
 * CallToolResult, so the extra fields are simply ignored here.
 */
export interface ToolResult {
  content?: Array<{ type: string; text?: string }>;
  structuredContent?: unknown;
  isError?: boolean;
}

/**
 * Reads a tool result as T.
 *
 * structuredContent is the contract: tools return the same object they put in
 * outputSchema. Older or stricter hosts may only forward the text block, so we
 * fall back to parsing it instead of rendering an empty widget.
 */
export function readStructuredContent<T>(result: ToolResult | null): T | null {
  if (!result) return null;
  if (result.structuredContent != null) return result.structuredContent as T;

  const textBlock = result.content?.find((block) => block.type === "text" && block.text);
  if (!textBlock?.text) return null;

  try {
    return JSON.parse(textBlock.text) as T;
  } catch {
    return null;
  }
}

/** Joins the text blocks of a tool result, which is how tools report recoverable errors. */
export function resultText(result: ToolResult): string {
  const text = (result.content ?? [])
    .filter((block) => block.type === "text" && block.text)
    .map((block) => block.text)
    .join("\n")
    .trim();

  return text || "The server returned an error without details.";
}

/**
 * Connects a widget to the host and keeps the tool result and host context in
 * React state.
 *
 * Everything here is the standard MCP Apps surface:
 * - useApp creates the App, registers handlers, and connects to the host.
 * - ontoolresult delivers the result of the tool that pointed at this resource.
 * - onhostcontextchanged delivers theme, fonts, safe areas and display mode.
 * - useHostStyles applies the host's CSS variables, theme and fonts to :root.
 *
 * No host-specific API is used, so the same widget runs in Claude and ChatGPT.
 */
export function useWidget<T>(name: string) {
  const [result, setResult] = useState<ToolResult | null>(null);
  const [input, setInput] = useState<Record<string, unknown> | null>(null);
  const [hostContext, setHostContext] = useState<McpUiHostContext | undefined>(undefined);

  const { app, error } = useApp({
    appInfo: { name, version: "1.0.0" },
    capabilities: {},
    onAppCreated: (created) => {
      created.ontoolinput = (notification) => setInput(notification.arguments ?? null);
      created.ontoolresult = (toolResult) => setResult(toolResult);
      created.onhostcontextchanged = (context) => {
        setHostContext((previous) => ({ ...previous, ...context }));
      };
      created.onerror = (appError) => {
        console.error("[stockroom widget]", appError);
      };
    },
  });

  // The first host context arrives during connect(), before onAppCreated's
  // handler can see it, so read it once the App exists.
  useEffect(() => {
    if (app) setHostContext(app.getHostContext());
  }, [app]);

  useHostStyles(app, app?.getHostContext());

  return {
    app,
    data: readStructuredContent<T>(result),
    result,
    /** The arguments the tool was called with, when the host announces them. */
    input,
    hostContext,
    error,
  };
}

/**
 * Small wrapper every widget shares: the host's safe-area insets, so content
 * is not hidden behind a notch or the composer on mobile.
 */
export function WidgetShell({
  children,
  hostContext,
}: {
  children: ReactNode;
  hostContext?: McpUiHostContext;
}) {
  const insets = hostContext?.safeAreaInsets;

  return (
    <main
      className="widget"
      style={{
        paddingTop: insets?.top,
        paddingRight: insets?.right,
        paddingBottom: insets?.bottom,
        paddingLeft: insets?.left,
      }}
    >
      {children}
    </main>
  );
}

/** Shown while the iframe handshake runs, so the widget is never a blank box. */
export function Connecting() {
  return (
    <p className="widget-status" role="status">
      Connecting…
    </p>
  );
}

/** Shown after connecting, until the host delivers the tool result. */
export function Waiting() {
  return (
    <p className="widget-status" role="status">
      Waiting for the tool result…
    </p>
  );
}

/** Shown when the host refuses or the handshake fails. */
export function ConnectionError({ error }: { error: Error }) {
  return (
    <p className="widget-status widget-status-error" role="alert">
      Could not connect to the host: {error.message}
    </p>
  );
}
