import { requestContext } from "../context";
import type { Identity } from "../tenant";
import type { UserState } from "./durable-object";
import { userStateStub } from "./stub";

// The runtime helper tools use to reach the caller's own object. The identity and the
// binding both come from the per-request context, which src/app.ts fills only after the
// token is verified. Reading them from there also keeps this module free of the
// Workers-only `cloudflare:workers` import, so tool modules still load in Node tests.
export function userStateFor(
  identity: Pick<Identity, "orgId" | "userId">,
): DurableObjectStub<UserState> {
  return userStateStub(identity, requestContext().userState);
}

export function currentUserState(): DurableObjectStub<UserState> {
  return userStateFor(requestContext().identity);
}
