import { authConfigFromEnv } from "./auth/config";
import { createAuth } from "./auth/auth";
import { authDirectory } from "./auth/directory";
import { createGuard } from "./auth/guard";
import type { AuthLike } from "./auth/types";
import { createApp } from "./app";
import { routeTenant } from "./db/router";
import { createHandler } from "./handler";
import { handleOrderImportsQueue } from "./imports/queue";
import { handleEventsQueue } from "./events/queue";
import { queueKind } from "./queue-routing";
import { setTracer, type SpanLike, type TracerLike } from "./telemetry";
import { tracing } from "cloudflare:workers";

// Custom spans (step 17, prompt 5). The tracing object is installed here, once, rather
// than imported by every module that makes a span: database, queue and workflow helpers are
// also loaded by the Node test runner, which has no `cloudflare:workers`. The adapter keeps
// the real API at arm's length (it accepts any Span shape) so the rest of the code is typed
// against the small interfaces in src/telemetry.ts.
const spanAdapter: TracerLike = {
  enterSpan: (name, callback) => tracing.enterSpan(name, (span) => callback(span as SpanLike)),
};
setTracer(spanAdapter);

// Created once, when the Worker starts. The handler keeps only the server factory and
// calls it again for every request, so nothing about a request is stored in module scope.
// It answers at /mcp; app.ts only sends it requests whose access token has been verified.
const handler = createHandler();

// Wrangler treats a function default export as a WorkerEntrypoint class, so we export an
// object with fetch(). Better Auth is built per request from that request's own bindings.
const app = createApp((env) => {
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

// The same Worker consumes two queues. Better Auth is built once per batch from that
// batch's bindings, exactly as the fetch handler builds it per request, so messages are
// checked against the current membership in D1. No request context is involved: the
// company and user come from each message's tenant envelope and are re-verified here.
export default {
  fetch: app.fetch,
  async queue(batch, env) {
    // Each environment has its own queue names, supplied as deployment vars. A batch from a
    // queue this deployment does not know is never acknowledged: retrying keeps it visible
    // (and eventually sends it to the dead-letter queue) instead of silently dropping it.
    const kind = queueKind(batch.queue, env);
    if (!kind) {
      console.error("Refusing a batch from an unknown queue", {
        operation: "queue.unknown",
        queue: batch.queue,
        messages: batch.messages.length,
      });
      for (const message of batch.messages) message.retry();
      return;
    }

    const config = authConfigFromEnv(env);
    const auth = createAuth(config, env.DB);
    const directory = authDirectory(auth as unknown as AuthLike);

    if (kind === "events") {
      await handleEventsQueue(batch, {
        directory,
        resolveTenant: (orgId) => routeTenant(orgId, env),
        userState: env.USER_STATE,
        eventCache: env.SETTINGS_CACHE,
      });
      return;
    }

    await handleOrderImportsQueue(batch, {
      directory,
      resolveTenant: (orgId) => routeTenant(orgId, env),
    });
  },
} satisfies ExportedHandler<Env>;

// Wrangler provisions this class from the `exports` entry in wrangler.jsonc. Keeping the
// named export here is required: the class must be exported by the Worker's entry module.
export { UserState } from "./user-state/durable-object";

// The sales report Workflow, bound as SALES_REPORT in wrangler.jsonc. It must be exported
// from this entry module for Wrangler to find the class.
export { GenerateSalesReportWorkflow } from "./workflows/generate-sales-report";
