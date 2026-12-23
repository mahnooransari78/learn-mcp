import assert from "node:assert/strict";
import { test } from "node:test";
import { environments, modes } from "../config/environments.js";
import { queueKind } from "../src/queue-routing.js";

// Queue routing must recognise each environment's own queue names. The Worker receives
// only batch.queue, so comparing against the development name drops staging and
// production events into the wrong consumer.

test("each environment's events and order-import queues route to their own consumer", () => {
  for (const mode of modes) {
    const env = {
      EVENTS_QUEUE_NAME: environments[mode].queues.events,
      ORDER_IMPORTS_QUEUE_NAME: environments[mode].queues.orderImports,
    };
    assert.equal(queueKind(environments[mode].queues.events, env), "events", mode);
    assert.equal(queueKind(environments[mode].queues.orderImports, env), "order-imports", mode);
  }
});

test("the staging and production names are the expected environment-specific queues", () => {
  assert.equal(environments.staging.queues.events, "events-step-18-staging");
  assert.equal(environments.staging.queues.orderImports, "order-imports-step-18-staging");
  assert.equal(environments.production.queues.events, "events-step-18-production");
  assert.equal(environments.production.queues.orderImports, "order-imports-step-18-production");
});

test("a queue from another environment or an unknown name is not routed", () => {
  const staging = {
    EVENTS_QUEUE_NAME: environments.staging.queues.events,
    ORDER_IMPORTS_QUEUE_NAME: environments.staging.queues.orderImports,
  };
  assert.equal(queueKind(environments.development.queues.events, staging), null);
  assert.equal(queueKind(environments.development.queues.orderImports, staging), null);
  assert.equal(queueKind(environments.production.queues.events, staging), null);
  assert.equal(queueKind(environments.production.queues.orderImports, staging), null);
  assert.equal(queueKind("events-step-18-unknown", staging), null);
  assert.equal(queueKind("order-imports-step-18-unknown", staging), null);
  assert.equal(queueKind("", staging), null);
});

test("missing deployment queue names fail closed", () => {
  assert.equal(queueKind("events-step-18", {}), null);
  assert.equal(queueKind("events-step-18", { EVENTS_QUEUE_NAME: "" }), null);
  assert.equal(queueKind("order-imports-step-18", {}), null);
  assert.equal(queueKind("order-imports-step-18", { ORDER_IMPORTS_QUEUE_NAME: "" }), null);
});

test("one configured queue name does not route the other queue", () => {
  const eventsOnly = {
    EVENTS_QUEUE_NAME: environments.staging.queues.events,
  };
  assert.equal(queueKind(environments.staging.queues.events, eventsOnly), "events");
  assert.equal(queueKind(environments.staging.queues.orderImports, eventsOnly), null);

  const importsOnly = {
    ORDER_IMPORTS_QUEUE_NAME: environments.staging.queues.orderImports,
  };
  assert.equal(queueKind(environments.staging.queues.orderImports, importsOnly), "order-imports");
  assert.equal(queueKind(environments.staging.queues.events, importsOnly), null);
});
