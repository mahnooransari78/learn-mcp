import assert from "node:assert";
import { test } from "node:test";
import { tenantObjectName } from "../src/tenant.js";
import type { UserState } from "../src/user-state/durable-object.js";
import { userStateStub } from "../src/user-state/stub.js";

const SAME_USER = "user_shared_1";

// The name is the isolation boundary. If the company were left out (or taken from tool
// input), the same user id in two companies would reach one object and could read the
// other company's draft. This test pins both the name and the stub helper.
test("the same user id in two companies resolves to different UserState objects", () => {
  const alpha = { orgId: "org_alpha", userId: SAME_USER };
  const beta = { orgId: "org_beta", userId: SAME_USER };

  assert.strictEqual(tenantObjectName(alpha), "org:org_alpha:user:user_shared_1");
  assert.strictEqual(tenantObjectName(beta), "org:org_beta:user:user_shared_1");
  assert.notStrictEqual(tenantObjectName(alpha), tenantObjectName(beta));

  // Exercise the real helper with a fake namespace so the test sees the exact names it
  // asks the binding for, without starting workerd or creating remote objects.
  const requested: string[] = [];
  const namespace = {
    getByName(name: string) {
      requested.push(name);
      return { name } as unknown as DurableObjectStub<UserState>;
    },
  } as unknown as DurableObjectNamespace<UserState>;

  userStateStub(alpha, namespace);
  userStateStub(beta, namespace);

  assert.deepStrictEqual(requested, [tenantObjectName(alpha), tenantObjectName(beta)]);
  assert.notStrictEqual(requested[0], requested[1]);
});

test("tenantObjectName rejects ids that could address another object", () => {
  // ":" is the separator between org and user, so an id containing one is never safe.
  assert.throws(() => tenantObjectName({ orgId: "org:alpha", userId: SAME_USER }));
  assert.throws(() => tenantObjectName({ orgId: "org_alpha", userId: "user:shared" }));
  assert.throws(() => tenantObjectName({ orgId: "org:alpha", userId: SAME_USER }, "org"));
});
