import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./server";

// Created once, when the Worker starts. The handler keeps only the factory and
// calls it again for every request, so nothing about a request is stored in
// module scope. It answers at /mcp (its default route); other paths get a 404.
const handler = createMcpHandler(createServer);

// Wrangler treats a function default export as a WorkerEntrypoint class, so we
// export an object with fetch() and call the handler inside it.
export default {
  fetch(request, env, ctx) {
    return handler(request, env, ctx);
  },
} satisfies ExportedHandler;
