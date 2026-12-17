import type { Identity } from "../tenant";
import { tenantObjectName } from "../tenant";
import type { UserState } from "./durable-object";

// The one place that turns a verified caller into a UserState stub.
//
// The object name comes ONLY from the company (orgId) and user (userId) that the access
// token proved, never from a tool argument. A tool that accepted an org or user id could
// be asked for someone else's draft; a name built from the verified identity cannot.
//
// `namespace` is a parameter, rather than imported here, so a test can pass a fake and
// assert which name is used without starting the Workers runtime. src/user-state/client.ts
// passes the real USER_STATE binding.
export function userStateStub(
  identity: Pick<Identity, "orgId" | "userId">,
  namespace: DurableObjectNamespace<UserState>,
): DurableObjectStub<UserState> {
  return namespace.getByName(tenantObjectName(identity));
}
