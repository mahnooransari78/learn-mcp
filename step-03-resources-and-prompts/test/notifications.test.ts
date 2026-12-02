import { createMcpHandler, type StatelessMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createHandler } from "../src/handler";
import { notifyResourcesChanged, type ResourceNotifier } from "../src/notify";
import { createServer } from "../src/server";
import {
  type Send,
  type StreamMessage,
  buildRequest,
  callTool,
  createNote,
  noteOf,
  openListen,
  parseResponse,
  textOf,
  toolResult,
  uniqueAccount,
} from "./helpers";

const TIMEOUT = 30_000;
const LIST_CHANGED = "notifications/resources/list_changed";
const ACKNOWLEDGED = "notifications/subscriptions/acknowledged";

afterEach(() => {
  vi.restoreAllMocks();
});

function listChangedCount(messages: StreamMessage[]): number {
  return messages.filter((message) => message.method === LIST_CHANGED).length;
}

const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;

// Why these tests call the handler directly instead of going through exports.default.fetch:
//
// A subscriptions/listen response is a stream that stays open, and it belongs to the request
// that opened it. Cloudflare Workers does not let one request write to a stream owned by
// another request ("Cannot perform I/O on behalf of a different request"). Through
// exports.default.fetch every call is its own request, so a create_note made that way cannot
// push its notification into a listen stream opened by an earlier call, and the test
// would hang. Here the listen stream, the creates and the deletes are all made from this one
// test context, with a handler from createHandler(), the same factory the deployed Worker
// uses. That is the real handler, the real createServer() and the real notify wiring.
function sendTo(handler: StatelessMcpHandler): Send {
  return (request) => handler(request, env as never, ctx);
}

function viaTool(send: Send, id: number, tool: string, args: Record<string, unknown>) {
  return send(buildRequest(id, "tools/call", { name: tool, arguments: args }, tool)).then(parseResponse);
}

describe("list-changed notifications over subscriptions/listen", () => {
  it(
    "acknowledges the subscription, then sends one notification per create and per delete",
    async () => {
      const send = sendTo(createHandler());
      const listenId = 700;
      const listen = await openListen(listenId, { resourcesListChanged: true }, send);
      try {
        expect(listen.response.status).toBe(200);
        expect(listen.response.headers.get("content-type") ?? "").toContain("text/event-stream");

        // The acknowledgment is always the first message, and it says which of the
        // requested notification types the server agreed to send.
        const [first] = await listen.until((seen) => seen.length >= 1);
        expect(first.method).toBe(ACKNOWLEDGED);
        expect(first.params?._meta?.["io.modelcontextprotocol/subscriptionId"]).toBe(listenId);
        expect(first.params?.notifications?.resourcesListChanged).toBe(true);
        expect(listChangedCount(listen.messages)).toBe(0); // nothing has changed yet

        // Creating a note, in a different request, sends a list-changed notification.
        const created = await viaTool(send, 1, "create_note", {
          account: uniqueAccount("Notify"),
          text: "Notification test note",
          category: "call",
        });
        expect(toolResult(created.body)?.isError, created.raw).not.toBe(true);
        const note = noteOf(toolResult(created.body));
        await listen.until((seen) => listChangedCount(seen) >= 1);
        expect(listChangedCount(listen.messages)).toBe(1);

        // Deleting it sends another.
        const deleted = await viaTool(send, 2, "delete_note", { id: note.id });
        expect(toolResult(deleted.body)?.isError, deleted.raw).not.toBe(true);
        const seen = await listen.until((all) => listChangedCount(all) >= 2);
        expect(listChangedCount(seen)).toBe(2);

        // Every notification carries the id of the listen request it belongs to.
        for (const message of seen.filter((m) => m.method === LIST_CHANGED)) {
          expect(message.params?._meta?.["io.modelcontextprotocol/subscriptionId"]).toBe(listenId);
        }
      } finally {
        await listen.close();
      }
    },
    TIMEOUT,
  );

  it(
    "does not send a resources notification to a stream that did not ask for one",
    async () => {
      const send = sendTo(createHandler());
      // Stream A subscribes to tool-list changes only. Stream B asks for resource changes and
      // is the control: when B gets its notification, we know the create really published one.
      const notAsked = await openListen(701, { toolsListChanged: true }, send);
      const asked = await openListen(702, { resourcesListChanged: true }, send);
      try {
        await notAsked.until((seen) => seen.length >= 1); // acknowledgments
        await asked.until((seen) => seen.length >= 1);

        const created = await viaTool(send, 1, "create_note", {
          account: uniqueAccount("NotAsked"),
          text: "Only the stream that asked should hear this",
          category: "other",
        });
        expect(toolResult(created.body)?.isError, created.raw).not.toBe(true);

        await asked.until((seen) => listChangedCount(seen) >= 1); // the control was notified

        // Let anything wrongly sent to stream A arrive, then check it did not.
        await expect(notAsked.until(() => false, 400)).rejects.toThrow();
        expect(listChangedCount(notAsked.messages)).toBe(0);
      } finally {
        await notAsked.close();
        await asked.close();
      }
    },
    TIMEOUT,
  );

  it(
    "is wired into the deployed Worker entry point, which acknowledges a listen stream",
    async () => {
      // Through the real exports.default: only the acknowledgment, which the listen request
      // itself writes. (Notifications from other requests are covered above; see the comment
      // at the top of this group for why they cannot be tested across exports.default.fetch.)
      const listen = await openListen(703, { resourcesListChanged: true });
      try {
        expect(listen.response.status).toBe(200);
        const [first] = await listen.until((seen) => seen.length >= 1);
        expect(first.method).toBe(ACKNOWLEDGED);
        expect(first.params?.notifications?.resourcesListChanged).toBe(true);
      } finally {
        await listen.close();
      }
    },
    TIMEOUT,
  );

  it(
    "still creates and deletes notes when nobody is listening",
    async () => {
      const note = await createNote(1, uniqueAccount("NoListener"), "No stream is open");
      const deleted = await callTool(2, "delete_note", { id: note.id });
      expect(deleted.body?.error, deleted.raw).toBeUndefined();
      expect(toolResult(deleted.body)?.isError, deleted.raw).not.toBe(true);
    },
    TIMEOUT,
  );
});

// These tests build their own handler so they can hand createServer() a notifier that
// counts calls or fails on purpose. It is the same createServer() and the same KV store
// the deployed Worker uses; only the notifier differs.
function handlerWith(notifier: ResourceNotifier) {
  const handler = createMcpHandler(() => createServer(notifier));
  return async (id: number, method: string, params: Record<string, unknown>, name?: string) =>
    parseResponse(await handler(buildRequest(id, method, params, name), env as never, ctx));
}

function call(send: ReturnType<typeof handlerWith>, id: number, tool: string, args: Record<string, unknown>) {
  return send(id, "tools/call", { name: tool, arguments: args }, tool);
}

describe("when the notification fires", () => {
  it(
    "notifies once per successful create and delete, and not for a failed call",
    async () => {
      let notifications = 0;
      const send = handlerWith({
        resourcesChanged() {
          notifications += 1;
        },
      });

      const created = await call(send, 1, "create_note", {
        account: uniqueAccount("Count"),
        text: "Counting notifications",
        category: "call",
      });
      expect(toolResult(created.body)?.isError, created.raw).not.toBe(true);
      expect(notifications).toBe(1);

      // Invalid input: nothing was saved, so nothing is announced.
      const invalid = await call(send, 2, "create_note", { account: "", text: "x" });
      expect(invalid.body?.error !== undefined || toolResult(invalid.body)?.isError === true, invalid.raw).toBe(true);
      expect(notifications).toBe(1);

      const id = noteOf(toolResult(created.body)).id;
      const deleted = await call(send, 3, "delete_note", { id });
      expect(toolResult(deleted.body)?.isError, deleted.raw).not.toBe(true);
      expect(notifications).toBe(2);

      // The note is already gone: this delete is an error and changes nothing.
      const again = await call(send, 4, "delete_note", { id });
      expect(toolResult(again.body)?.isError, again.raw).toBe(true);
      expect(notifications).toBe(2);
    },
    TIMEOUT,
  );
});

describe("when the notification fails", () => {
  const failures: [string, ResourceNotifier][] = [
    [
      "throws",
      {
        resourcesChanged() {
          throw new Error("notify exploded");
        },
      },
    ],
    ["returns a rejected promise", { resourcesChanged: () => Promise.reject(new Error("notify rejected")) }],
  ];

  for (const [label, notifier] of failures) {
    it(
      `still creates and deletes the note when the notifier ${label}`,
      async () => {
        const errors = vi.spyOn(console, "error").mockImplementation(() => {});
        const send = handlerWith(notifier);

        // Create succeeds, and says so, even though the notification failed.
        const created = await call(send, 1, "create_note", {
          account: uniqueAccount("Failing"),
          text: "Saved despite a failing notification",
          category: "meeting",
        });
        expect(created.body?.error, created.raw).toBeUndefined();
        const createdResult = toolResult(created.body);
        expect(createdResult?.isError, created.raw).not.toBe(true);
        const note = noteOf(createdResult);
        expect(textOf(createdResult)).toContain(note.id);

        // The note really is saved: a different request, with no failing notifier, reads it.
        const read = await callTool(2, "get_note", { id: note.id });
        expect(toolResult(read.body)?.isError, read.raw).not.toBe(true);
        expect(noteOf(toolResult(read.body)).text).toBe("Saved despite a failing notification");

        // Delete succeeds the same way, and the note is gone afterwards.
        const deleted = await call(send, 3, "delete_note", { id: note.id });
        expect(deleted.body?.error, deleted.raw).toBeUndefined();
        expect(toolResult(deleted.body)?.isError, deleted.raw).not.toBe(true);
        expect(textOf(toolResult(deleted.body))).toContain(`Deleted note ${note.id}`);

        const gone = await callTool(4, "get_note", { id: note.id });
        expect(toolResult(gone.body)?.isError, gone.raw).toBe(true);

        // Each failure was logged for the Worker's logs, once per call.
        expect(errors).toHaveBeenCalledTimes(2);
      },
      TIMEOUT,
    );
  }

  it(
    "notifyResourcesChanged never throws, whether the notifier throws or rejects",
    async () => {
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      await expect(notifyResourcesChanged(failures[0][1])).resolves.toBeUndefined();
      await expect(notifyResourcesChanged(failures[1][1])).resolves.toBeUndefined();
      expect(errors).toHaveBeenCalledTimes(2);
    },
    TIMEOUT,
  );
});
