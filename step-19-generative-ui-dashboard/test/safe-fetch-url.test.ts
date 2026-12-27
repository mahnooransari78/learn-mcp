import assert from "node:assert/strict";
import { test } from "node:test";
import { assertSafeFetchUrl } from "../src/safe-fetch-url.js";

// Step 16, prompt 7: R2 (SSRF). The server fetches two addresses that a person chooses, a
// webhook callback and an OIDC issuer/discovery document. These tests pin the policy that
// keeps that fetch away from the machine, the private network and the metadata service.
//
// A Worker cannot resolve DNS before it fetches, so the policy is about the shape of the
// address: https, a public-looking hostname, no credentials, the standard port. The caller
// must also fetch with `redirect: "manual"`; test/events-webhook.test.ts pins that.

test("a public https hostname is accepted", () => {
  for (const url of [
    "https://hooks.example.com/stockroom",
    "https://hooks.example.com:443/stockroom",
    "https://acme.webhook.office.com/webhookb2/abc",
    "https://idp.example.com/.well-known/openid-configuration",
  ]) {
    assert.doesNotThrow(() => assertSafeFetchUrl(url, "The webhook URL"), url);
  }
});

test("plain http is refused", () => {
  assert.throws(
    () => assertSafeFetchUrl("http://hooks.example.com/stockroom", "The webhook URL"),
    /must use https/,
  );
});

test("loopback and internal names are refused", () => {
  for (const url of [
    "https://localhost/hook",
    "https://LOCALHOST/hook",
    "https://api.localhost/hook",
    "https://printer.local/hook",
    "https://billing.internal/hook",
    "https://router.home.arpa/hook",
    // A trailing dot is the same host, so it must not slip past the suffix check.
    "https://localhost./hook",
  ]) {
    assert.throws(
      () => assertSafeFetchUrl(url, "The webhook URL"),
      /internal|public hostname/,
      url,
    );
  }
});

test("IP literals are refused, including the private and metadata ranges", () => {
  for (const url of [
    "https://127.0.0.1/hook",
    "https://10.0.0.5/hook",
    "https://192.168.1.10/hook",
    "https://169.254.169.254/latest/meta-data/",
    "https://[::1]/hook",
  ]) {
    assert.throws(
      () => assertSafeFetchUrl(url, "The webhook URL"),
      /hostname, not an IP|internal/,
      url,
    );
  }
});

test("credentials in the URL and non-standard ports are refused", () => {
  assert.throws(
    () => assertSafeFetchUrl("https://user:pass@hooks.example.com/hook", "The SSO issuer"),
    /username or password/,
  );
  assert.throws(
    () => assertSafeFetchUrl("https://hooks.example.com:8443/hook", "The webhook URL"),
    /standard https port/,
  );
  assert.throws(
    () => assertSafeFetchUrl("https://hooks.example.com:80/hook", "The webhook URL"),
    /standard https port/,
  );
});

test("a value that is not a URL is refused without repeating it", () => {
  // The message names the label only: a URL can carry a token in its path or query.
  assert.throws(
    () => assertSafeFetchUrl("not a url with ?token=abc", "The webhook URL"),
    (error: unknown) =>
      error instanceof Error &&
      /not a valid URL/.test(error.message) &&
      !error.message.includes("abc"),
  );
});
