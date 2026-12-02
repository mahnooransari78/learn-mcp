import { createHandler } from "./handler";

// Created once, when the Worker starts. The handler keeps only the server factory and
// calls it again for every request, so nothing about a request is stored in module scope.
// It answers at /mcp (its default route); other paths get a 404. The notification wiring
// lives in handler.ts so the tests can build the exact same handler.
const handler = createHandler();

// Wrangler treats a function default export as a WorkerEntrypoint class, so we
// export an object with fetch() and call the handler inside it.
export default {
  fetch(request, env, ctx) {
    return handler(request, env, ctx);
  },
} satisfies ExportedHandler;
