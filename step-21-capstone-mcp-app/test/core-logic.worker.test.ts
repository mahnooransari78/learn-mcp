import { describe, expect, it } from "vitest";
import { buildServerInstructions } from "../src/listing-surface";
import { getSecurityHeaders, withSecurityHeaders } from "../src/security-headers";
import {
  WIDGET_DESCRIPTIONS,
  WIDGET_HTML,
  WIDGET_TITLES,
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
  it("ships the four inventory widgets as self-contained documents", () => {
    const names = Object.keys(WIDGET_HTML).sort();
    expect(names).toEqual([
      "kpi-dashboard",
      "purchase-order-card",
      "reorder-form",
      "stock-table",
    ]);

    for (const name of names) {
      const html = WIDGET_HTML[name as keyof typeof WIDGET_HTML];
      expect(html.length, name).toBeGreaterThan(1_000);
      expect(html, name).toMatch(/^<!doctype html>/i);
      expect(html, name).not.toMatch(
        /<(script|link|img|source)[^>]+(src|href)="https?:\/\//i,
      );
      expect(WIDGET_TITLES[name as keyof typeof WIDGET_TITLES].length, name).toBeGreaterThan(0);
      expect(
        WIDGET_DESCRIPTIONS[name as keyof typeof WIDGET_DESCRIPTIONS].length,
        name,
      ).toBeGreaterThan(80);
    }
  });
});

describe("server instructions", () => {
  it("routes each inventory intent to its tool and widget", () => {
    const instructions = buildServerInstructions();
    for (const [tool, widget] of [
      ["get_stock_levels", "stock-table"],
      ["suggest_reorder", "reorder-form"],
      ["get_purchase_order", "purchase-order-card"],
      ["get_inventory_kpis", "kpi-dashboard"],
    ]) {
      expect(instructions, tool).toContain(tool);
      expect(instructions, widget).toContain(widget);
    }
  });
});
