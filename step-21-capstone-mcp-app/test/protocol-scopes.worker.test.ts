import { describe, expect, it } from "vitest";
import { SCOPES } from "../src/auth/config";
import { BOB, rpc } from "./helpers";

// The protocol faces that are not tools (resources/*) get the same per-method scope check
// as tools. These tests go through the real Worker and the real MCP transport, so they
// prove the 403 insufficient_scope challenge reaches the client before the handler runs,
// and that a token with the right scope is allowed through.

const TIMEOUT = 30_000;
const WIDGET_URI = "ui://stockroom/not-built-yet.html";
const SKILL_URI = "skill://stockroom/inventory/SKILL.md";

function expectScopeRefusal(
  response: Awaited<ReturnType<typeof rpc>>,
  scope: string,
  method: string,
) {
  expect(response.status, `${method}: ${response.raw}`).toBe(403);
  const challenge = response.response.headers.get("www-authenticate") ?? "";
  expect(challenge, method).toContain('error="insufficient_scope"');
  expect(challenge, method).toContain(`scope="${scope}"`);
  expect(challenge, method).toContain("resource_metadata=");
  expect(response.body?.result, `${method} must not return a result`).toBeUndefined();
}

describe("a write-only token cannot call read protocol methods", () => {
  const writeOnly = { ...BOB, scopes: [SCOPES.INVENTORY_WRITE] };

  it("is refused resources/* methods", async () => {
    for (const [id, method, params] of [
      [1, "resources/list", {}],
      [2, "resources/templates/list", {}],
      [3, "resources/read", { uri: WIDGET_URI }],
      [4, "resources/directory/read", { uri: SKILL_URI }],
    ] as const) {
      expectScopeRefusal(
        await rpc(id, method, params, undefined, writeOnly),
        SCOPES.INVENTORY_READ,
        method,
      );
    }
  }, TIMEOUT);

  it("is refused even with only the admin scope", async () => {
    const adminOnly = { ...BOB, scopes: [SCOPES.ADMIN_MEMBERS] };
    expectScopeRefusal(
      await rpc(5, "resources/list", {}, undefined, adminOnly),
      SCOPES.INVENTORY_READ,
      "resources/list",
    );
  }, TIMEOUT);
});

describe("a token with the right scope passes the scope gate", () => {
  it("is not refused with 403 for any resources/* method", async () => {
    const readOnly = { ...BOB, scopes: [SCOPES.INVENTORY_READ] };

    for (const [id, method, params] of [
      [30, "resources/list", {}],
      [31, "resources/templates/list", {}],
      [32, "resources/read", { uri: WIDGET_URI }],
      [33, "resources/directory/read", { uri: SKILL_URI }],
    ] as const) {
      const response = await rpc(id, method, params, undefined, readOnly);
      expect(response.status, `${method}: ${response.raw}`).not.toBe(403);
      expect(response.response.headers.get("www-authenticate"), method).toBeNull();
      // The scope gate ran. resources/list now returns the four widget resources;
      // the unknown widget URI and skill URI answer as resource errors or method errors,
      // which still proves the request passed the scope check.
      if (method === "resources/list") {
        const resources = (response.body?.result as { resources?: unknown[] } | undefined)
          ?.resources;
        expect(Array.isArray(resources), `${method}: ${response.raw}`).toBe(true);
        expect(resources?.length, `${method}: ${response.raw}`).toBe(4);
      }
    }
  }, TIMEOUT);
});
