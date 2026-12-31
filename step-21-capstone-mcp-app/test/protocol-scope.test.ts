import assert from "node:assert/strict";
import { test } from "node:test";
import type { McpServer } from "@modelcontextprotocol/server";
import { SCOPES } from "../src/auth/config.js";
import {
  installProtocolScopeGuard,
  PROTOCOL_SCOPES,
  protocolScopeChallenge,
  requiredProtocolScopes,
} from "../src/protocol-scope.js";

// The protocol faces that are not tools (resources/*) must enforce the same least-privilege
// scopes as tools. These tests drive the resolver without the Workers runtime;
// test/protocol-scopes.worker.test.ts proves the challenge reaches the HTTP 403 on the real
// server.

test("every guarded protocol method has a scope", () => {
  for (const method of [
    "resources/list",
    "resources/templates/list",
    "resources/read",
    "resources/directory/read",
  ]) {
    assert.equal(PROTOCOL_SCOPES[method], SCOPES.INVENTORY_READ, `${method} must need inventory:read`);
  }
});

test("unknown and tool methods are left to the SDK's own tool checks", () => {
  assert.deepEqual(requiredProtocolScopes("tools/call", { name: "list_company_members" }), []);
  assert.deepEqual(requiredProtocolScopes("tools/list", {}), []);
  assert.deepEqual(requiredProtocolScopes("events/list", {}), []);
});

test("an unauthenticated request is left to the authentication gate", () => {
  assert.equal(
    protocolScopeChallenge({ request: { method: "resources/read" } }),
    undefined,
  );
});

test("a token without inventory:read gets a challenge naming that scope", () => {
  const challenge = protocolScopeChallenge({
    request: { method: "resources/read", params: { uri: "ui://stockroom/a.html" } },
    authInfo: { scopes: [SCOPES.INVENTORY_WRITE] },
  });
  assert.deepEqual(challenge, {
    scopes: [SCOPES.INVENTORY_READ],
    errorDescription: `This request needs the ${SCOPES.INVENTORY_READ} scope.`,
  });
});

test("a token holding inventory:read passes", () => {
  for (const method of ["resources/list", "resources/templates/list", "resources/read"]) {
    assert.equal(
      protocolScopeChallenge({
        request: { method, params: {} },
        authInfo: { scopes: [SCOPES.INVENTORY_READ] },
      }),
      undefined,
      method,
    );
  }
});

test("the installed resolver keeps the SDK's own tool and resource checks", async () => {
  const originalCalls: unknown[] = [];
  const fake = {
    resolveScopeChallenge(context: unknown) {
      originalCalls.push(context);
      return { scopes: ["tool:own"], errorDescription: "The tool's own scope check." };
    },
  } as unknown as McpServer;

  installProtocolScopeGuard(fake);
  const resolve = fake.resolveScopeChallenge;

  const toolAllowedByProtocol = await resolve({
    request: { method: "tools/call", params: { name: "list_company_members" } },
    authInfo: { scopes: [SCOPES.ADMIN_MEMBERS] },
  } as never);
  assert.deepEqual(toolAllowedByProtocol, {
    scopes: ["tool:own"],
    errorDescription: "The tool's own scope check.",
  });
  assert.equal(originalCalls.length, 1);

  const refused = await resolve({
    request: { method: "resources/read", params: { uri: "ui://stockroom/a.html" } },
    authInfo: { scopes: [SCOPES.INVENTORY_WRITE] },
  } as never);
  assert.deepEqual(refused, {
    scopes: [SCOPES.INVENTORY_READ],
    errorDescription: `This request needs the ${SCOPES.INVENTORY_READ} scope.`,
  });
  assert.equal(originalCalls.length, 1, "a refused protocol call must not reach the original resolver");

  const allowed = await resolve({
    request: { method: "resources/read", params: { uri: "ui://stockroom/a.html" } },
    authInfo: { scopes: [SCOPES.INVENTORY_READ] },
  } as never);
  assert.deepEqual(allowed, {
    scopes: ["tool:own"],
    errorDescription: "The tool's own scope check.",
  });
  assert.equal(originalCalls.length, 2, "an allowed resource read still gets the SDK resource check");
});
