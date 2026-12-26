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
import { taskInputRoleRefusal } from "../src/tasks/register.js";

// The protocol faces that are not tools (events/*, tasks/*, resources/* and skills/*)
// must enforce the same least-privilege scopes as tools. These tests drive the resolver
// without the Workers runtime; test/protocol-scopes.worker.test.ts proves the challenge
// reaches the HTTP 403 on the real server.

test("every guarded protocol method has a scope", () => {
  for (const method of [
    "events/list",
    "events/poll",
    "events/subscribe",
    "events/unsubscribe",
    "tasks/get",
    "tasks/update",
    "tasks/cancel",
    "resources/list",
    "resources/templates/list",
    "resources/read",
    "resources/directory/read",
    "skills/list",
    "skills/get",
  ]) {
    assert.ok(PROTOCOL_SCOPES[method], `${method} must have a scope`);
  }

  // Read methods need sales:read; state-changing methods need sales:write.
  assert.equal(PROTOCOL_SCOPES["events/list"], SCOPES.SALES_READ);
  assert.equal(PROTOCOL_SCOPES["events/poll"], SCOPES.SALES_READ);
  assert.equal(PROTOCOL_SCOPES["events/subscribe"], SCOPES.SALES_WRITE);
  assert.equal(PROTOCOL_SCOPES["events/unsubscribe"], SCOPES.SALES_WRITE);
  assert.equal(PROTOCOL_SCOPES["tasks/get"], SCOPES.SALES_READ);
  assert.equal(PROTOCOL_SCOPES["tasks/cancel"], SCOPES.SALES_WRITE);
  assert.equal(PROTOCOL_SCOPES["resources/read"], SCOPES.SALES_READ);
  assert.equal(PROTOCOL_SCOPES["resources/directory/read"], SCOPES.SALES_READ);
  assert.equal(PROTOCOL_SCOPES["skills/list"], SCOPES.SALES_READ);
  assert.equal(PROTOCOL_SCOPES["skills/get"], SCOPES.SALES_READ);
});

test("tasks/update asks for admin:members only when answering the report approval gate", () => {
  assert.deepEqual(requiredProtocolScopes("tasks/update", { inputResponses: { confirm_report: { confirmed: true } } }), [SCOPES.SALES_WRITE]);
  assert.deepEqual(requiredProtocolScopes("tasks/update", { inputResponses: { approve_report: { confirmed: true } } }), [SCOPES.ADMIN_MEMBERS]);
  assert.deepEqual(
    requiredProtocolScopes("tasks/update", {
      inputResponses: { approve_report: { confirmed: true }, confirm_report: { confirmed: true } },
    }),
    [SCOPES.ADMIN_MEMBERS, SCOPES.SALES_WRITE],
  );
  assert.deepEqual(requiredProtocolScopes("tasks/update", { inputResponses: {} }), [SCOPES.SALES_WRITE]);
  assert.deepEqual(requiredProtocolScopes("tools/call", { name: "list_orders" }), []);
  assert.deepEqual(requiredProtocolScopes("tools/list", {}), []);
});

test("an unauthenticated request is left to the authentication gate", () => {
  assert.equal(
    protocolScopeChallenge({ request: { method: "events/list" } }),
    undefined,
  );
});

test("a token without the method's scope gets a challenge naming that scope", () => {
  const challenge = protocolScopeChallenge({
    request: { method: "events/list", params: {} },
    authInfo: { scopes: [SCOPES.SALES_WRITE] },
  });
  assert.deepEqual(challenge, {
    scopes: [SCOPES.SALES_READ],
    errorDescription: `This request needs the ${SCOPES.SALES_READ} scope.`,
  });

  const writeChallenge = protocolScopeChallenge({
    request: { method: "events/subscribe", params: {} },
    authInfo: { scopes: [SCOPES.SALES_READ] },
  });
  assert.deepEqual(writeChallenge, {
    scopes: [SCOPES.SALES_WRITE],
    errorDescription: `This request needs the ${SCOPES.SALES_WRITE} scope.`,
  });
});

test("a token holding the method's scope passes", () => {
  assert.equal(
    protocolScopeChallenge({
      request: { method: "skills/list", params: {} },
      authInfo: { scopes: [SCOPES.SALES_READ] },
    }),
    undefined,
  );
  assert.equal(
    protocolScopeChallenge({
      request: { method: "tasks/cancel", params: { taskId: "r1" } },
      authInfo: { scopes: [SCOPES.SALES_WRITE] },
    }),
    undefined,
  );
});

test("report approval needs admin:members and a mixed answer needs both scopes", () => {
  const approveOnly = { inputResponses: { approve_report: { confirmed: true } } };
  assert.deepEqual(
    protocolScopeChallenge({
      request: { method: "tasks/update", params: approveOnly },
      authInfo: { scopes: [SCOPES.SALES_WRITE] },
    }),
    {
      scopes: [SCOPES.ADMIN_MEMBERS],
      errorDescription: `This request needs the ${SCOPES.ADMIN_MEMBERS} scope.`,
    },
  );
  assert.equal(
    protocolScopeChallenge({
      request: { method: "tasks/update", params: approveOnly },
      authInfo: { scopes: [SCOPES.ADMIN_MEMBERS] },
    }),
    undefined,
  );

  const mixed = protocolScopeChallenge({
    request: {
      method: "tasks/update",
      params: {
        inputResponses: { approve_report: { confirmed: true }, confirm_report: { confirmed: true } },
      },
    },
    authInfo: { scopes: [SCOPES.ADMIN_MEMBERS] },
  });
  assert.deepEqual(mixed, {
    scopes: [SCOPES.SALES_WRITE],
    errorDescription: `This request needs the ${SCOPES.SALES_WRITE} scope.`,
  });
});

test("the approval gate also requires the admin role, not only the admin:members scope", () => {
  assert.equal(taskInputRoleRefusal({ role: "member" }, ["approve_report"]), "Only a company admin can approve a report.");
  assert.equal(taskInputRoleRefusal({ role: "member" }, ["confirm_report"]), undefined);
  assert.equal(taskInputRoleRefusal({ role: "member" }, ["nonsense"]), undefined);
  assert.equal(taskInputRoleRefusal({ role: "admin" }, ["approve_report"]), undefined);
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
    request: { method: "tools/call", params: { name: "list_orders" } },
    authInfo: { scopes: [SCOPES.SALES_READ] },
  } as never);
  assert.deepEqual(toolAllowedByProtocol, {
    scopes: ["tool:own"],
    errorDescription: "The tool's own scope check.",
  });
  assert.equal(originalCalls.length, 1);

  const refused = await resolve({
    request: { method: "events/list", params: {} },
    authInfo: { scopes: [SCOPES.SALES_WRITE] },
  } as never);
  assert.deepEqual(refused, {
    scopes: [SCOPES.SALES_READ],
    errorDescription: `This request needs the ${SCOPES.SALES_READ} scope.`,
  });
  assert.equal(originalCalls.length, 1, "a refused protocol call must not reach the original resolver");

  const allowed = await resolve({
    request: { method: "resources/read", params: { uri: "ui://stockroom/sales-chart.html" } },
    authInfo: { scopes: [SCOPES.SALES_READ] },
  } as never);
  assert.deepEqual(allowed, {
    scopes: ["tool:own"],
    errorDescription: "The tool's own scope check.",
  });
  assert.equal(originalCalls.length, 2, "an allowed resource read still gets the SDK resource check");
});
