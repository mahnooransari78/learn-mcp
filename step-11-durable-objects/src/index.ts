import { authConfigFromEnv } from "./auth/config";
import { createAuth } from "./auth/auth";
import { authDirectory } from "./auth/directory";
import { createGuard } from "./auth/guard";
import type { AuthLike } from "./auth/types";
import { createApp } from "./app";
import { createHandler } from "./handler";

// Created once, when the Worker starts. The handler keeps only the server factory and
// calls it again for every request, so nothing about a request is stored in module scope.
// It answers at /mcp; app.ts only sends it requests whose access token has been verified.
const handler = createHandler();

// Wrangler treats a function default export as a WorkerEntrypoint class, so we export an
// object with fetch(). Better Auth is built per request from that request's own bindings.
export default createApp((env) => {
  const config = authConfigFromEnv(env);
  const auth = createAuth(config, env.DB);
  return {
    guard: createGuard(auth, config),
    directory: authDirectory(auth as unknown as AuthLike),
    auth: auth as unknown as AuthLike,
    authHandler: (request) => auth.handler(request),
    settingsCache: (env as unknown as { SETTINGS_CACHE?: KVNamespace }).SETTINGS_CACHE,
    userState: env.USER_STATE,
  };
}, handler);

// Wrangler provisions this class from the `exports` entry in wrangler.jsonc. Keeping the
// named export here is required: the class must be exported by the Worker's entry module.
export { UserState } from "./user-state/durable-object";
