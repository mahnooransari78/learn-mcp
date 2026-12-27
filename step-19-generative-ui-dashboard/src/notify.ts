import { safeErrorMessage } from "./tools/errors";

// How the notes tools tell clients that the list of resources changed.
//
// The McpServer is created fresh for every request (see server.ts), so it cannot hold
// the open subscriptions/listen streams of other requests. Those belong to the handler
// that index.ts creates once. The handler exposes `notify`, a set of methods that publish
// an event to every open stream that asked for it. index.ts wraps that in this small
// interface and passes it into createServer(), so the tools never import the handler.
//
// Notifications are a courtesy. They only reach clients that opened a listen stream on the
// same Worker isolate, so a client must never be able to tell a note was saved or deleted
// only by whether a notification arrived. The notes are in KV either way.
export interface ResourceNotifier {
  // Called after a note is created or deleted. The handler's own method may return a
  // value or a promise, so the return type is open; callers use notifyResourcesChanged().
  resourcesChanged(): unknown;
}

// Calls the notifier and swallows any failure. A note that was saved or deleted is a
// success, so a broken notification (a throw or a rejected promise) is logged for the
// Worker's logs and never turned into a tool error.
export async function notifyResourcesChanged(notifier: ResourceNotifier): Promise<void> {
  try {
    await notifier.resourcesChanged();
  } catch (error) {
    console.error(
      "The resources list-changed notification failed. The note change itself succeeded:",
      safeErrorMessage(error),
    );
  }
}
