// The URL policy for every address this server fetches at another party's request (R2).
//
// Two features let a member or an admin choose a URL the Worker later fetches:
//   * a webhook subscription (`events/subscribe`), which the Queue POSTs to, and
//   * an OIDC issuer / discovery endpoint (`link_company_oidc_provider`), which Better Auth
//     fetches.
// That is a server-side request forgery (SSRF) surface: the request leaves Cloudflare's
// network with the server's identity, so it must not reach loopback, a private range, a
// link-local metadata service, or an internal hostname.
//
// A Worker cannot resolve DNS before fetching, so this check cannot prove where a name
// points. What it can do is refuse the shapes an attacker reaches for (an IP literal, a
// local name, a non-standard port, credentials embedded in the URL) and insist on https.
// Cloudflare's egress then blocks the private ranges a public name might still resolve to,
// and every caller must use `redirect: "manual"`: a 30x must never turn a checked URL into
// an unchecked one.
//
// Messages name the label ("The webhook URL") but never the value: a URL can carry a token
// in its path or query, and an error is displayed to the model and the person.

// Names that only resolve inside a machine, a cluster or a home network. `localhost` is
// listed separately because it has no suffix to match.
const INTERNAL_HOST_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa", ".localdomain"];

// An IPv4 literal, including the private, loopback and link-local ranges. The point is not
// to enumerate those ranges: a hostname is required, so no literal is accepted at all.
const IPV4_LITERAL = /^\d{1,3}(?:\.\d{1,3}){3}$/;

// What makes an endpoint safe to fetch: https, a public-looking hostname, no credentials in
// the URL and the standard port. Throws a message fit for a tool result; the caller decides
// whether to return it as a tool error or a JSON-RPC error.
export function assertSafeFetchUrl(raw: string, label: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${label} is not a valid URL.`);
  }

  if (url.protocol !== "https:") {
    throw new Error(`${label} must use https.`);
  }

  // `https://user:pass@host/` would send the credentials with the request and can hide the
  // real host from a person reading it quickly.
  if (url.username !== "" || url.password !== "") {
    throw new Error(`${label} must not contain a username or password.`);
  }

  // Any port other than 443 is a way to reach a service that is not the public web endpoint
  // the host is known for, so only the default is accepted.
  if (url.port !== "" && url.port !== "443") {
    throw new Error(`${label} must use the standard https port (443).`);
  }

  // A trailing dot is the same host (`example.com.`), so normalise it before matching.
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (host === "") {
    throw new Error(`${label} must name a host.`);
  }
  if (host === "localhost" || INTERNAL_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    throw new Error(`${label} must point at a public hostname, not an internal one.`);
  }

  // WHATWG URLs keep the brackets on an IPv6 literal, so ":" catches both forms.
  if (IPV4_LITERAL.test(host) || host.startsWith("[") || host.includes(":")) {
    throw new Error(`${label} must use a hostname, not an IP address.`);
  }

  return url;
}
