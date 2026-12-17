import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppResource, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import {
  WIDGET_DESCRIPTIONS,
  WIDGET_HTML,
  WIDGET_TITLES,
  type WidgetName,
} from "../../widgets/generated/widget-html";

/**
 * The ui:// address of a widget.
 *
 * The path is stable and opaque to the host: it only fetches whatever the tool
 * pointed at. Keeping it in one function stops a tool and its resource from
 * drifting apart, and WidgetName makes a typo a compile error.
 */
export function widgetUri(name: WidgetName): string {
  return `ui://stockroom/${name}.html`;
}

/**
 * Serves every widget built by scripts/build-widgets.mjs.
 *
 * The HTML is inlined into the Worker at build time (see WIDGET_HTML), so a
 * resources/read costs no disk or network access. The MIME type is the standard
 * MCP Apps one; a host that does not support the extension simply ignores it
 * and shows the tool's text content instead.
 */
export function registerWidgetResources(server: McpServer): void {
  for (const name of Object.keys(WIDGET_HTML) as WidgetName[]) {
    const uri = widgetUri(name);

    registerAppResource(
      server,
      WIDGET_TITLES[name],
      uri,
      { description: WIDGET_DESCRIPTIONS[name] },
      async () => ({
        contents: [{ uri, mimeType: RESOURCE_MIME_TYPE, text: WIDGET_HTML[name] }],
      }),
    );
  }
}
