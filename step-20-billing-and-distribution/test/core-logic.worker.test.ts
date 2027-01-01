import { describe, expect, it } from "vitest";
import { isValidWebhookSecret, webhookSubscriptionId } from "../src/events/register";
import { ORDER_CREATED } from "../src/events/catalog";
import { getSecurityHeaders, withSecurityHeaders } from "../src/security-headers";
import { widgetUri } from "../src/ui/widgets";
import {
  WIDGET_DESCRIPTIONS,
  WIDGET_HTML,
  WIDGET_TITLES,
  type WidgetName,
} from "../widgets/generated/widget-html";

// Unit tests for the core logic that has no database and no MCP call in it. These run in the
// Workers runtime, so they use the same Response, URL and crypto implementations as the
// deployed Worker rather than Node's approximations.

describe("security headers", () => {
  it("sets the baseline set on every response", () => {
    const headers = getSecurityHeaders({ includeHSTS: false });
    expect(headers).toMatchObject({
      "X-Frame-Options": "DENY",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "X-Permitted-Cross-Domain-Policies": "none",
    });
    // HSTS is only meaningful over HTTPS; sending it from localhost would pin a browser
    // to a scheme the local server does not serve.
    expect(headers["Strict-Transport-Security"]).toBeUndefined();
  });

  it("adds HSTS only when the request was served over HTTPS", () => {
    expect(getSecurityHeaders({ includeHSTS: true })["Strict-Transport-Security"]).toBe(
      "max-age=31536000; includeSubDomains",
    );
  });

  it("keeps the response's status, body and route-specific headers", async () => {
    const original = new Response("created", {
      status: 201,
      headers: { "x-route": "orders", "X-Frame-Options": "SAMEORIGIN" },
    });

    const wrapped = withSecurityHeaders(original, { includeHSTS: false });

    expect(wrapped.status).toBe(201);
    expect(await wrapped.text()).toBe("created");
    expect(wrapped.headers.get("x-route")).toBe("orders");
    // A more specific value set by the route wins over the default.
    expect(wrapped.headers.get("X-Frame-Options")).toBe("SAMEORIGIN");
    expect(wrapped.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });
});

describe("the widget manifest", () => {
  const names = Object.keys(WIDGET_HTML).sort() as WidgetName[];

  it("builds exactly the six widgets this step ships", () => {
    expect(names).toEqual([
      "kpi-card",
      "order-form",
      "orders-table",
      "plan-card",
      "sales-chart",
      "task-status",
    ]);
  });

  it("gives each widget a stable uri, a title and a description", () => {
    const uris = new Set<string>();
    for (const name of names) {
      const uri = widgetUri(name);
      expect(uri).toBe(`ui://stockroom/${name}.html`);
      expect(uris.has(uri), `${uri} must be unique`).toBe(false);
      uris.add(uri);
      expect(WIDGET_TITLES[name].length).toBeGreaterThan(0);
      // The description is what the host and the model see before opening the widget.
      expect(WIDGET_DESCRIPTIONS[name].length).toBeGreaterThan(20);
    }
  });

  it("inlines a complete, self-contained HTML document for each widget", () => {
    for (const name of names) {
      const html = WIDGET_HTML[name];
      // The host renders this in a sandbox, so an external file reference would 404.
      expect(html).toMatch(/^<!doctype html>/i);
      expect(html).toContain("<script");
      expect(html.length).toBeGreaterThan(1_000);
    }
  });
});

describe("webhook subscriptions", () => {
  const url = "https://hooks.example.com/stockroom";
  const principal = { orgId: "org_a", userId: "user_1" };

  it("accepts only a Standard Webhooks secret of the right size", () => {
    expect(isValidWebhookSecret(`whsec_${btoa("x".repeat(24))}`)).toBe(true);
    expect(isValidWebhookSecret(`whsec_${btoa("x".repeat(64))}`)).toBe(true);

    for (const bad of [
      "not-a-secret",
      "whsec_",
      `whsec_${btoa("x".repeat(23))}`, // too short
      `whsec_${btoa("x".repeat(65))}`, // too long
      "whsec_!!!not-base64!!!",
    ]) {
      expect(isValidWebhookSecret(bad), bad).toBe(false);
    }
  });

  it("is deterministic over the same arguments in any order", async () => {
    const one = await webhookSubscriptionId(principal, url, ORDER_CREATED, {
      minTotal: 1000,
      region: "eu",
    });
    const reordered = await webhookSubscriptionId(principal, url, ORDER_CREATED, {
      region: "eu",
      minTotal: 1000,
    });
    expect(reordered).toBe(one);
  });

  it("changes when the company, user, endpoint or arguments change", async () => {
    const base = await webhookSubscriptionId(principal, url, ORDER_CREATED, { minTotal: 1000 });
    const ids = await Promise.all([
      webhookSubscriptionId({ ...principal, orgId: "org_b" }, url, ORDER_CREATED, { minTotal: 1000 }),
      webhookSubscriptionId({ ...principal, userId: "user_2" }, url, ORDER_CREATED, { minTotal: 1000 }),
      webhookSubscriptionId(principal, "https://hooks.example.com/other", ORDER_CREATED, { minTotal: 1000 }),
      webhookSubscriptionId(principal, url, ORDER_CREATED, { minTotal: 2000 }),
    ]);
    for (const id of ids) expect(id).not.toBe(base);
    // The id is a routing handle, not a secret: a fixed prefix and a short hex digest.
    expect(base).toMatch(/^sub_[0-9a-f]{24}$/);
  });
});
