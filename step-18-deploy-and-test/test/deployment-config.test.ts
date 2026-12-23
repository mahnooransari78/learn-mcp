import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  cloudflareConfigMismatches,
  deploymentQueueMismatches,
  parseJsonc,
  queueDeploymentMismatches,
  wranglerQueueMismatches,
  type WranglerQueueConfig,
} from "../config/deployment-check.js";
import { environments, modes } from "../config/environments.js";
import { queueDeploymentFor } from "../config/queue-deployment.js";
import { workerConfigFor } from "../config/worker-config.js";

const root = dirname(fileURLToPath(import.meta.url));
const wranglerText = readFileSync(join(root, "..", "wrangler.jsonc"), "utf8");

test("queue deployment config matches every environment and wrangler.jsonc", () => {
  assert.deepEqual(deploymentQueueMismatches(wranglerText), []);

  for (const mode of modes) {
    const env = environments[mode];
    const deployment = queueDeploymentFor(env);
    assert.equal(deployment.bindings.ORDER_IMPORTS, env.queues.orderImports, mode);
    assert.equal(deployment.bindings.EVENTS, env.queues.events, mode);
    assert.equal(deployment.vars.EVENTS_QUEUE_NAME, env.queues.events, mode);
    assert.equal(deployment.vars.ORDER_IMPORTS_QUEUE_NAME, env.queues.orderImports, mode);
    assert.equal(deployment.triggers.orderImports.name, env.queues.orderImports, mode);
    assert.equal(
      deployment.triggers.orderImports.deadLetterQueue,
      env.queues.orderImportsDlq,
      mode,
    );
    assert.equal(deployment.triggers.events.name, env.queues.events, mode);
    assert.equal(deployment.triggers.events.deadLetterQueue, env.queues.eventsDlq, mode);

    const config = workerConfigFor(env, {});
    assert.deepEqual(cloudflareConfigMismatches(mode, env, config), [], mode);
    const envBindings = config.worker.env as unknown as Record<
      string,
      { type?: string; name?: string; value?: unknown }
    >;
    assert.deepEqual(envBindings.ORDER_IMPORTS, {
      type: "queue",
      name: env.queues.orderImports,
    });
    assert.deepEqual(envBindings.EVENTS, {
      type: "queue",
      name: env.queues.events,
    });
    assert.deepEqual(envBindings.EVENTS_QUEUE_NAME, {
      type: "text",
      value: env.queues.events,
    });
    assert.deepEqual(envBindings.ORDER_IMPORTS_QUEUE_NAME, {
      type: "text",
      value: env.queues.orderImports,
    });
  }
});

test("every environment uses distinct queue and DLQ names", () => {
  const seen = new Set<string>();
  for (const mode of modes) {
    for (const key of ["orderImports", "orderImportsDlq", "events", "eventsDlq"] as const) {
      const name = environments[mode].queues[key];
      assert.equal(seen.has(name), false, `${mode} queues.${key} duplicates ${name}`);
      seen.add(name);
    }
  }
});

test("drift checks reject mismatched bindings, vars, triggers, DLQs, and duplicate names", () => {
  const env = environments.staging;
  const deployment = structuredClone(queueDeploymentFor(env));
  deployment.bindings.EVENTS = "events-step-18";
  deployment.vars.EVENTS_QUEUE_NAME = "events-step-18";
  deployment.triggers.orderImports.deadLetterQueue = "order-imports-step-18-dlq";

  const mismatches = queueDeploymentMismatches("staging", env, deployment);
  assert.ok(mismatches.some((message) => message.includes("EVENTS binding")));
  assert.ok(mismatches.some((message) => message.includes("EVENTS_QUEUE_NAME")));
  assert.ok(mismatches.some((message) => message.includes("order-imports DLQ")));

  const duplicateEnv = structuredClone(env);
  duplicateEnv.queues.orderImports = duplicateEnv.queues.events;
  const duplicateMismatches = queueDeploymentMismatches(
    "staging",
    duplicateEnv,
    queueDeploymentFor(duplicateEnv),
  );
  assert.ok(duplicateMismatches.some((message) => message.includes("must all be distinct")));
});

test("cloudflare config drift checks reject binding, var, trigger, and DLQ mismatches", () => {
  const env = environments.staging;
  const base = workerConfigFor(env, {});
  type Config = ReturnType<typeof workerConfigFor>;

  const drift = (mutate: (copy: Config) => void): string[] => {
    const copy = structuredClone(base);
    mutate(copy);
    return cloudflareConfigMismatches("staging", env, copy);
  };

  const binding = drift((copy) => {
    const envBindings = copy.worker.env as unknown as Record<string, unknown>;
    envBindings.EVENTS = { type: "queue", name: "events-step-18" };
  });
  assert.ok(binding.some((message) => message.includes("EVENTS binding")));

  const vars = drift((copy) => {
    const envBindings = copy.worker.env as unknown as Record<string, unknown>;
    envBindings.ORDER_IMPORTS_QUEUE_NAME = {
      type: "text",
      value: "order-imports-step-18",
    };
  });
  assert.ok(vars.some((message) => message.includes("ORDER_IMPORTS_QUEUE_NAME")));

  const trigger = drift((copy) => {
    const triggers = copy.worker.triggers as unknown as Array<{
      name?: string;
      deadLetterQueue?: string;
      maxBatchSize?: number;
    }>;
    const orderImports = triggers.find((entry) => entry.name === env.queues.orderImports);
    assert.ok(orderImports);
    orderImports.deadLetterQueue = "order-imports-step-18-dlq";
    orderImports.maxBatchSize = 99;
  });
  assert.ok(trigger.some((message) => message.includes("order-imports trigger DLQ")));
  assert.ok(trigger.some((message) => message.includes("order-imports trigger maxBatchSize")));
});

test("wrangler drift checks reject producer, consumer, var, DLQ, and setting mismatches", () => {
  const config = parseJsonc(wranglerText) as WranglerQueueConfig;
  const drift = (mutate: (copy: WranglerQueueConfig) => void): string[] => {
    const copy = structuredClone(config);
    mutate(copy);
    return wranglerQueueMismatches(JSON.stringify(copy), environments.development);
  };

  const producer = drift((copy) => {
    copy.queues!.producers![1]!.queue = "events-step-18-wrong";
  });
  assert.ok(producer.some((message) => message.includes("EVENTS producer queue")));

  const consumer = drift((copy) => {
    copy.queues!.consumers![0]!.queue = "order-imports-step-18-wrong";
  });
  assert.ok(consumer.some((message) => message.includes("order-imports consumer")));

  const dlq = drift((copy) => {
    copy.queues!.consumers![1]!.dead_letter_queue = "events-step-18-wrong-dlq";
  });
  assert.ok(dlq.some((message) => message.includes("events DLQ")));

  const vars = drift((copy) => {
    copy.vars!.ORDER_IMPORTS_QUEUE_NAME = "order-imports-step-18-wrong";
  });
  assert.ok(vars.some((message) => message.includes("ORDER_IMPORTS_QUEUE_NAME")));

  const settings = drift((copy) => {
    copy.queues!.consumers![0]!.max_batch_size = 99;
    copy.queues!.consumers![1]!.retry_delay = 99;
  });
  assert.ok(settings.some((message) => message.includes("max_batch_size")));
  assert.ok(settings.some((message) => message.includes("retry_delay")));
});
