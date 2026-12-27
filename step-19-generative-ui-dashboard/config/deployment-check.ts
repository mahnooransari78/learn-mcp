import type { WorkerConfig } from "cf/config";
import { environments, modes, type EnvironmentResources, type Mode } from "./environments.ts";
import {
  queueDeploymentFor,
  type QueueDeploymentConfig,
  type QueueTriggerConfig,
} from "./queue-deployment.ts";
import { workerConfigFor } from "./worker-config.ts";

// Drift checks for queue routing and queue resources. The Worker routes on the
// EVENTS_QUEUE_NAME and ORDER_IMPORTS_QUEUE_NAME vars, so those vars, the producer
// bindings, the consumer triggers, and the dead-letter queues must all agree with
// config/environments.ts in every environment and with wrangler.jsonc locally.

interface WranglerQueueProducer {
  binding?: string;
  queue?: string;
}

interface WranglerQueueConsumer {
  queue?: string;
  dead_letter_queue?: string;
  max_batch_size?: number;
  max_batch_timeout?: number;
  max_retries?: number;
  retry_delay?: number;
}

export interface WranglerQueueConfig {
  vars?: Record<string, unknown>;
  queues?: {
    producers?: WranglerQueueProducer[];
    consumers?: WranglerQueueConsumer[];
  };
}

// The runtime shape of a cf/config binding or trigger after the builders run. The
// builders return plain objects, so the drift check can inspect them without `cf`.
interface RuntimeBinding {
  type?: string;
  name?: string;
  value?: unknown;
  deadLetterQueue?: string;
  maxBatchSize?: number;
  maxBatchTimeout?: number;
  maxRetries?: number;
  retryDelay?: number;
}

const QUEUE_KEYS: Array<keyof EnvironmentResources["queues"]> = [
  "orderImports",
  "orderImportsDlq",
  "events",
  "eventsDlq",
];

// Parse the JSONC in wrangler.jsonc without adding a dependency. This strips comments
// outside strings; the file has no trailing commas.
export function parseJsonc(text: string): unknown {
  let result = "";
  let inString = false;
  let escaped = false;

  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    const next = text[index + 1];

    if (inString) {
      result += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }

    if (char === '"') {
      inString = true;
      result += char;
      continue;
    }

    if (char === "/" && next === "/") {
      while (index < text.length && text[index] !== "\n") index++;
      result += "\n";
      continue;
    }

    if (char === "/" && next === "*") {
      index += 2;
      while (index < text.length && !(text[index] === "*" && text[index + 1] === "/")) {
        index++;
      }
      index++;
      continue;
    }

    result += char;
  }

  return JSON.parse(result);
}

export function queueDeploymentMismatches(
  mode: Mode,
  env: EnvironmentResources,
  deployment: QueueDeploymentConfig,
): string[] {
  const mismatches: string[] = [];
  const queues = env.queues;

  if (deployment.bindings.ORDER_IMPORTS !== queues.orderImports) {
    mismatches.push(
      `${mode} ORDER_IMPORTS binding is ${deployment.bindings.ORDER_IMPORTS}, expected ${queues.orderImports}`,
    );
  }
  if (deployment.bindings.EVENTS !== queues.events) {
    mismatches.push(
      `${mode} EVENTS binding is ${deployment.bindings.EVENTS}, expected ${queues.events}`,
    );
  }
  if (deployment.vars.EVENTS_QUEUE_NAME !== queues.events) {
    mismatches.push(
      `${mode} EVENTS_QUEUE_NAME is ${deployment.vars.EVENTS_QUEUE_NAME}, expected ${queues.events}`,
    );
  }
  if (deployment.vars.ORDER_IMPORTS_QUEUE_NAME !== queues.orderImports) {
    mismatches.push(
      `${mode} ORDER_IMPORTS_QUEUE_NAME is ${deployment.vars.ORDER_IMPORTS_QUEUE_NAME}, expected ${queues.orderImports}`,
    );
  }

  const expectedTriggers = [
    {
      label: "order-imports",
      trigger: deployment.triggers.orderImports,
      queue: queues.orderImports,
      dlq: queues.orderImportsDlq,
    },
    {
      label: "events",
      trigger: deployment.triggers.events,
      queue: queues.events,
      dlq: queues.eventsDlq,
    },
  ];
  for (const expected of expectedTriggers) {
    if (expected.trigger.name !== expected.queue) {
      mismatches.push(
        `${mode} ${expected.label} trigger queue is ${expected.trigger.name}, expected ${expected.queue}`,
      );
    }
    if (expected.trigger.deadLetterQueue !== expected.dlq) {
      mismatches.push(
        `${mode} ${expected.label} DLQ is ${expected.trigger.deadLetterQueue}, expected ${expected.dlq}`,
      );
    }
  }

  const names = QUEUE_KEYS.map((key) => queues[key]);
  if (new Set(names).size !== names.length) {
    mismatches.push(`${mode} queue and DLQ names must all be distinct: ${names.join(", ")}`);
  }

  return mismatches;
}

function queueBindingMismatch(
  mode: Mode,
  label: string,
  binding: RuntimeBinding | false | null | undefined,
  expected: string,
): string | null {
  if (!binding || binding.type !== "queue" || binding.name !== expected) {
    return `${mode} ${label} binding is ${JSON.stringify(binding)}, expected queue ${expected}`;
  }
  return null;
}

function textBindingMismatch(
  mode: Mode,
  label: string,
  binding: RuntimeBinding | false | null | undefined,
  expected: string,
): string | null {
  if (!binding || binding.type !== "text" || binding.value !== expected) {
    return `${mode} ${label} is ${JSON.stringify(binding)}, expected text ${expected}`;
  }
  return null;
}

function triggerSettingMismatches(
  mode: Mode,
  label: string,
  actual: RuntimeBinding,
  expected: QueueTriggerConfig,
  dlq: string,
): string[] {
  const mismatches: string[] = [];
  if (actual.deadLetterQueue !== dlq) {
    mismatches.push(
      `${mode} ${label} trigger DLQ is ${String(actual.deadLetterQueue)}, expected ${dlq}`,
    );
  }
  if (actual.maxBatchSize !== expected.maxBatchSize) {
    mismatches.push(
      `${mode} ${label} trigger maxBatchSize is ${String(actual.maxBatchSize)}, expected ${expected.maxBatchSize}`,
    );
  }
  if (actual.maxBatchTimeout !== expected.maxBatchTimeout) {
    mismatches.push(
      `${mode} ${label} trigger maxBatchTimeout is ${String(actual.maxBatchTimeout)}, expected ${expected.maxBatchTimeout}`,
    );
  }
  if (actual.maxRetries !== expected.maxRetries) {
    mismatches.push(
      `${mode} ${label} trigger maxRetries is ${String(actual.maxRetries)}, expected ${expected.maxRetries}`,
    );
  }
  if (actual.retryDelay !== expected.retryDelay) {
    mismatches.push(
      `${mode} ${label} trigger retryDelay is ${String(actual.retryDelay)}, expected ${expected.retryDelay}`,
    );
  }
  return mismatches;
}

export function cloudflareConfigMismatches(
  mode: Mode,
  env: EnvironmentResources,
  config: { worker: WorkerConfig },
): string[] {
  const mismatches: string[] = [];
  const deployment = queueDeploymentFor(env);
  const envBindings = (config.worker.env ?? {}) as unknown as Record<
    string,
    RuntimeBinding | false | null | undefined
  >;

  const bindingChecks = [
    queueBindingMismatch(
      mode,
      "ORDER_IMPORTS",
      envBindings.ORDER_IMPORTS,
      env.queues.orderImports,
    ),
    queueBindingMismatch(mode, "EVENTS", envBindings.EVENTS, env.queues.events),
    textBindingMismatch(
      mode,
      "EVENTS_QUEUE_NAME",
      envBindings.EVENTS_QUEUE_NAME,
      env.queues.events,
    ),
    textBindingMismatch(
      mode,
      "ORDER_IMPORTS_QUEUE_NAME",
      envBindings.ORDER_IMPORTS_QUEUE_NAME,
      env.queues.orderImports,
    ),
  ];
  for (const mismatch of bindingChecks) {
    if (mismatch) mismatches.push(mismatch);
  }

  const queueTriggers = (
    (config.worker.triggers ?? []) as unknown as RuntimeBinding[]
  ).filter((trigger) => trigger.type === "queue");
  const expectedTriggers = [
    {
      label: "order-imports",
      trigger: deployment.triggers.orderImports,
      queue: env.queues.orderImports,
      dlq: env.queues.orderImportsDlq,
    },
    {
      label: "events",
      trigger: deployment.triggers.events,
      queue: env.queues.events,
      dlq: env.queues.eventsDlq,
    },
  ];
  for (const expected of expectedTriggers) {
    const matches = queueTriggers.filter((trigger) => trigger.name === expected.queue);
    if (matches.length !== 1) {
      mismatches.push(
        `${mode} must have exactly one ${expected.label} queue trigger for ${expected.queue}, found ${matches.length}`,
      );
      continue;
    }
    mismatches.push(
      ...triggerSettingMismatches(
        mode,
        expected.label,
        matches[0]!,
        expected.trigger,
        expected.dlq,
      ),
    );
  }
  if (queueTriggers.length !== expectedTriggers.length) {
    mismatches.push(
      `${mode} has ${queueTriggers.length} queue triggers, expected ${expectedTriggers.length}`,
    );
  }

  return mismatches;
}

export function wranglerQueueMismatches(
  wranglerText: string,
  env: EnvironmentResources,
): string[] {
  const config = parseJsonc(wranglerText) as WranglerQueueConfig;
  const mismatches: string[] = [];
  const queues = env.queues;
  const deployment = queueDeploymentFor(env);

  const vars = config.vars ?? {};
  if (vars.EVENTS_QUEUE_NAME !== queues.events) {
    mismatches.push(
      `wrangler.jsonc EVENTS_QUEUE_NAME is ${String(vars.EVENTS_QUEUE_NAME)}, expected ${queues.events}`,
    );
  }
  if (vars.ORDER_IMPORTS_QUEUE_NAME !== queues.orderImports) {
    mismatches.push(
      `wrangler.jsonc ORDER_IMPORTS_QUEUE_NAME is ${String(vars.ORDER_IMPORTS_QUEUE_NAME)}, expected ${queues.orderImports}`,
    );
  }

  const producers = config.queues?.producers ?? [];
  const expectedProducers = [
    { binding: "ORDER_IMPORTS", queue: queues.orderImports },
    { binding: "EVENTS", queue: queues.events },
  ];
  for (const expected of expectedProducers) {
    const matches = producers.filter((producer) => producer.binding === expected.binding);
    if (matches.length !== 1) {
      mismatches.push(
        `wrangler.jsonc must have exactly one ${expected.binding} producer, found ${matches.length}`,
      );
    } else if (matches[0]?.queue !== expected.queue) {
      mismatches.push(
        `wrangler.jsonc ${expected.binding} producer queue is ${String(matches[0]?.queue)}, expected ${expected.queue}`,
      );
    }
  }
  if (producers.length !== expectedProducers.length) {
    mismatches.push(
      `wrangler.jsonc has ${producers.length} queue producers, expected ${expectedProducers.length}`,
    );
  }

  const consumers = config.queues?.consumers ?? [];
  const expectedConsumers = [
    {
      label: "order-imports",
      queue: queues.orderImports,
      trigger: deployment.triggers.orderImports,
    },
    {
      label: "events",
      queue: queues.events,
      trigger: deployment.triggers.events,
    },
  ];
  for (const expected of expectedConsumers) {
    const matches = consumers.filter((consumer) => consumer.queue === expected.queue);
    if (matches.length !== 1) {
      mismatches.push(
        `wrangler.jsonc must have exactly one ${expected.label} consumer for ${expected.queue}, found ${matches.length}`,
      );
      continue;
    }
    const consumer = matches[0]!;
    if (consumer.dead_letter_queue !== expected.trigger.deadLetterQueue) {
      mismatches.push(
        `wrangler.jsonc ${expected.label} DLQ is ${String(consumer.dead_letter_queue)}, expected ${expected.trigger.deadLetterQueue}`,
      );
    }
    if (consumer.max_batch_size !== expected.trigger.maxBatchSize) {
      mismatches.push(
        `wrangler.jsonc ${expected.label} max_batch_size is ${String(consumer.max_batch_size)}, expected ${expected.trigger.maxBatchSize}`,
      );
    }
    if (consumer.max_batch_timeout !== expected.trigger.maxBatchTimeout) {
      mismatches.push(
        `wrangler.jsonc ${expected.label} max_batch_timeout is ${String(consumer.max_batch_timeout)}, expected ${expected.trigger.maxBatchTimeout}`,
      );
    }
    if (consumer.max_retries !== expected.trigger.maxRetries) {
      mismatches.push(
        `wrangler.jsonc ${expected.label} max_retries is ${String(consumer.max_retries)}, expected ${expected.trigger.maxRetries}`,
      );
    }
    if (consumer.retry_delay !== expected.trigger.retryDelay) {
      mismatches.push(
        `wrangler.jsonc ${expected.label} retry_delay is ${String(consumer.retry_delay)}, expected ${expected.trigger.retryDelay}`,
      );
    }
  }
  if (consumers.length !== expectedConsumers.length) {
    mismatches.push(
      `wrangler.jsonc has ${consumers.length} queue consumers, expected ${expectedConsumers.length}`,
    );
  }

  return mismatches;
}

export function deploymentQueueMismatches(wranglerText: string): string[] {
  const mismatches: string[] = [];

  for (const mode of modes) {
    const env = environments[mode];
    const deployment = queueDeploymentFor(env);
    mismatches.push(...queueDeploymentMismatches(mode, env, deployment));
    mismatches.push(
      ...cloudflareConfigMismatches(mode, env, workerConfigFor(env, {})),
    );
  }

  for (let leftIndex = 0; leftIndex < modes.length; leftIndex++) {
    for (let rightIndex = leftIndex + 1; rightIndex < modes.length; rightIndex++) {
      const leftMode = modes[leftIndex]!;
      const rightMode = modes[rightIndex]!;
      const left = environments[leftMode].queues;
      const right = environments[rightMode].queues;
      for (const key of QUEUE_KEYS) {
        if (left[key] === right[key]) {
          mismatches.push(`${leftMode} and ${rightMode} share queues.${key}: ${left[key]}`);
        }
      }
    }
  }

  mismatches.push(...wranglerQueueMismatches(wranglerText, environments.development));
  return mismatches;
}

export function assertDeploymentQueueConfig(wranglerText: string): void {
  const mismatches = deploymentQueueMismatches(wranglerText);
  if (mismatches.length > 0) {
    throw new Error(
      `Queue deployment configuration drift:\n  - ${mismatches.join("\n  - ")}`,
    );
  }
}
