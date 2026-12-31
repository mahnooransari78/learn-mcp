import { AsyncLocalStorage } from "node:async_hooks";
import type { Directory, Identity } from "./tenant";
import type { AuthLike } from "./auth/types";
import type { RequestRateLimiter } from "./rate-limit";

// How the verified caller reaches createServer().
//
// The MCP handler is created once, when the Worker starts, and calls createServer() for every
// request, but it does not hand createServer() the request. So the identity travels beside the
// request in an AsyncLocalStorage: app.ts runs the handler inside runWithRequestContext(), and
// createServer() reads the store while it builds that request's own McpServer.
//
// This is not memory shared between requests. Each run() has its own private store, and
// nothing is kept once the request ends. If createServer() is ever called outside an
// authenticated request, requestContext() throws, so the failure is "no access", never
// "someone else's access".
export interface RequestContext {
  identity: Identity;
  directory: Directory;
  requestId: string;
  auth: AuthLike;
  // Per-request limiter built from the Worker's Rate Limiting bindings and the verified
  // company/user ids. Required so a missing limiter fails closed instead of having no limit.
  rateLimit: RequestRateLimiter;
  // The request's ExecutionContext.waitUntil, when the runtime provides one. The audit log
  // uses it so an audit insert does not delay the tool's answer. Optional so a Node test
  // can build a context without the Workers runtime.
  waitUntil?: (promise: Promise<unknown>) => void;
}

const storage = new AsyncLocalStorage<RequestContext>();

export function runWithRequestContext<T>(context: RequestContext, fn: () => T): T {
  return storage.run(context, fn);
}

export function requestContext(): RequestContext {
  const context = storage.getStore();
  if (!context) {
    throw new Error("No authenticated request context: createServer() must run inside runWithRequestContext().");
  }
  return context;
}
