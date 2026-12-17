// The little bit of wiring a Workflow needs from the Worker, built from `env` alone.
//
// A Workflow has no request, so it cannot use requestContext(). It gets the same two
// things the queue consumer gets: Better Auth's directory (to re-check membership in D1)
// and, for each database step, the company's route to its Neon branch.

import { authConfigFromEnv } from "../auth/config";
import { createAuth } from "../auth/auth";
import { authDirectory } from "../auth/directory";
import type { AuthLike } from "../auth/types";
import type { TenantContext } from "../db/tenant";
import { routeTenant } from "../db/router";
import type { Directory } from "../tenant";

export function directoryFromEnv(env: Env): Directory {
  const auth = createAuth(authConfigFromEnv(env), env.DB);
  return authDirectory(auth as unknown as AuthLike);
}

// Resolved per step, never saved in a step result: step results are stored by Workflows,
// and a connection string is a secret. Routing is a small D1 lookup.
export async function tenantContextFromEnv(env: Env, orgId: string): Promise<TenantContext> {
  const route = await routeTenant(orgId, env);
  return { connectionString: route.connectionString, orgId };
}
