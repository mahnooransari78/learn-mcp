import type { McpUiAppToolConfig } from "@modelcontextprotocol/ext-apps/server";
import type { ScopeChallengeHandler } from "@modelcontextprotocol/server";

// The config `registerAppTool` accepts, plus the per-tool `scopeChallenge`.
//
// `registerAppTool` is a thin wrapper around `server.registerTool`: it adds the widget's
// `_meta.ui.resourceUri` and passes the rest of the config straight through. The MCP SDK's
// `registerTool` accepts `scopeChallenge`, but the wrapper's published types have not caught
// up yet, so this type widens the config without changing what runs.
export type AppToolConfig<TInput, TOutput> = McpUiAppToolConfig & {
  inputSchema?: TInput;
  outputSchema?: TOutput;
  scopeChallenge?: ScopeChallengeHandler;
};
