import type { App, McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import type { ReactNode } from "react";
import { displayText } from "./text";

/**
 * The props every widget view in the library accepts.
 *
 * Each entry file (the React root for one ui:// resource) connects to the host
 * with useWidget(), then passes the tool's structured content and host context
 * straight into a view. Keeping the views as plain components with the same
 * props makes them composable: a view can be rendered alone in a test or
 * preview, or composed beside another approved widget without touching the
 * MCP connection code.
 */
export type WidgetProps<TData> = {
  data: TData;
  hostContext?: McpUiHostContext;
};

/** WidgetProps plus the connected App for views that call a server tool (paging, form submit). */
export type InteractiveWidgetProps<TData> = WidgetProps<TData> & {
  app: App;
};

/** The host locale, if it supplied one; Intl falls back to the runtime locale when undefined. */
export function widgetLocale(hostContext?: McpUiHostContext): string | undefined {
  return hostContext?.locale;
}

/**
 * The shared header for every widget: one title, an optional one-line subtitle
 * and optional trailing actions. Using one component keeps headings, spacing
 * and host theming identical across the library.
 */
export function WidgetHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="widget-header">
      <div className="widget-heading">
        <h2>{displayText(title)}</h2>
        {subtitle ? <p className="widget-muted">{displayText(subtitle)}</p> : null}
      </div>
      {actions ? <div className="widget-actions">{actions}</div> : null}
    </header>
  );
}
