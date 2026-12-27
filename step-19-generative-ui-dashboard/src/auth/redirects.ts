// Which callbacks a dynamically registered client may use.
//
// Dynamic client registration lets anyone on the internet register a client, so the one thing
// we pin down is WHERE the authorization code can be sent: only to the callbacks that
// Claude and ChatGPT use. A client that registers any other redirect URI is refused.
const CLAUDE_AND_CHATGPT_CALLBACKS = new Set([
  "https://claude.ai/api/mcp/auth_callback",
  "https://claude.com/api/mcp/auth_callback",
  // ChatGPT's stable callback, used when the authorization server supports RFC 9207.
  "https://chatgpt.com/connector_platform_oauth_redirect",
]);

// ChatGPT's per-connector callback: https://chatgpt.com/connector/oauth/{callback_id}
const CHATGPT_CALLBACK_PREFIX = "https://chatgpt.com/connector/oauth/";
const CALLBACK_ID = /^[A-Za-z0-9_-]{1,128}$/;

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function isAllowedRedirectUri(value: string, allowLoopback: boolean): boolean {
  if (CLAUDE_AND_CHATGPT_CALLBACKS.has(value)) return true;
  if (value.startsWith(CHATGPT_CALLBACK_PREFIX) && CALLBACK_ID.test(value.slice(CHATGPT_CALLBACK_PREFIX.length))) {
    return true;
  }

  if (!allowLoopback) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname) && !url.username && !url.password && !url.hash;
}
