import type { WorkerConfig } from "cf/config";
import {
  READ_LIMIT_PER_MINUTE,
  RATE_LIMIT_PERIOD_SECONDS,
  WRITE_LIMIT_PER_MINUTE,
} from "../src/rate-limit.ts";
import type { EnvironmentResources } from "./environments.ts";
import { queueDeploymentFor } from "./queue-deployment.ts";

export interface WorkerConfigShape {
  worker: WorkerConfig;
}

// Drift checks between wrangler.jsonc, config/environments.ts and cloudflare.config.ts.
// The two deployment paths must point at the same D1 database, Hyperdrive config, Workflow,
// stock-import Queue (binding, consumer trigger and dead-letter queue) and Rate Limiting
// namespaces/limits, and wrangler.jsonc must not still bind resources this step removed
// (KV, AI, Durable Objects, and the step 12/15 queue bindings).
//
// Every mode's bindings are compared by the same checks, so staging or production cannot
// quietly point at development's database or queue.

export interface WranglerD1 {
  binding?: string;
  database_name?: string;
  database_id?: string;
}

export interface WranglerHyperdrive {
  binding?: string;
  id?: string;
}

export interface WranglerWorkflow {
  name?: string;
  binding?: string;
  class_name?: string;
}

export interface WranglerQueueProducer {
  binding?: string;
  queue?: string;
}

export interface WranglerQueueConsumer {
  queue?: string;
  dead_letter_queue?: string;
  max_batch_size?: number;
  max_batch_timeout?: number;
  max_retries?: number;
  retry_delay?: number;
}

export interface WranglerRateLimit {
  name?: string;
  namespace_id?: string;
  simple?: {
    limit?: number;
    period?: number;
  };
}

export interface WranglerConfig {
  d1_databases?: WranglerD1[];
  hyperdrive?: WranglerHyperdrive[];
  vars?: Record<string, unknown>;
  kv_namespaces?: unknown[];
  ai?: unknown;
  durable_objects?: unknown;
  workflows?: WranglerWorkflow[];
  queues?: {
    producers?: WranglerQueueProducer[];
    consumers?: WranglerQueueConsumer[];
  };
  ratelimits?: WranglerRateLimit[];
}

const PURCHASE_ORDER_WORKFLOW_CLASS = "PurchaseOrderApprovalWorkflow";

/** Minimal JSONC reader: strips line/block comments and trailing commas, then parses. */
export function parseJsonc(text: string): unknown {
  let output = "";
  let inString = false;
  let escaped = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    const next = text[index + 1];
    if (inString) {
      output += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      output += char;
      continue;
    }
    if (char === "/" && next === "/") {
      while (index < text.length && text[index] !== "\n") index++;
      output += "\n";
      continue;
    }
    if (char === "/" && next === "*") {
      index += 2;
      while (index < text.length - 1 && !(text[index] === "*" && text[index + 1] === "/")) index++;
      index++;
      continue;
    }
    output += char;
  }
  output = output
    .replace(/,\s*([}\]])/g, "$1")
    .replace(/,(\s*[}\]])/g, "$1");
  return JSON.parse(output);
}

export function cloudflareConfigMismatches(
  mode: string,
  env: EnvironmentResources,
  config: WorkerConfigShape,
): string[] {
  const mismatches: string[] = [];
  const bindings = (config.worker.env ?? {}) as Record<
    string,
    | {
        type?: string;
        id?: string;
        name?: string;
        value?: unknown;
        worker?: string;
        exportName?: string;
        namespace?: string;
        simple?: { limit?: number; period?: number };
      }
    | undefined
  >;

  const db = bindings.DB;
  if (!db || db.type !== "d1") {
    mismatches.push(`${mode}: DB must be a D1 binding`);
  } else {
    if (db.id !== env.d1.id) mismatches.push(`${mode}: DB id (${db.id}) != ${env.d1.id}`);
    if (db.name !== env.d1.name) {
      mismatches.push(`${mode}: DB database name (${db.name}) != ${env.d1.name}`);
    }
  }

  const hyperdrive = bindings.HYPERDRIVE;
  if (!hyperdrive || hyperdrive.type !== "hyperdrive") {
    mismatches.push(`${mode}: HYPERDRIVE must be a Hyperdrive binding`);
  } else if (hyperdrive.id !== env.hyperdriveId) {
    mismatches.push(`${mode}: HYPERDRIVE id (${hyperdrive.id}) != ${env.hyperdriveId}`);
  }

  const authUrl = bindings.BETTER_AUTH_URL;
  if (!authUrl || authUrl.type !== "text" || authUrl.value !== env.publicUrl) {
    mismatches.push(
      `${mode}: BETTER_AUTH_URL (${String(authUrl?.value)}) != ${env.publicUrl}`,
    );
  }

  for (const secret of ["BETTER_AUTH_SECRET", "MCP_CONFIRMATION_SECRET"]) {
    const binding = bindings[secret];
    if (!binding || binding.type !== "secret") {
      mismatches.push(`${mode}: ${secret} must be declared as a secret binding`);
    }
  }

  const workflow = bindings.PO_APPROVAL;
  if (!workflow || workflow.type !== "workflow") {
    mismatches.push(`${mode}: PO_APPROVAL must be a Workflow binding`);
  } else {
    if (workflow.name !== env.workflowName) {
      mismatches.push(`${mode}: PO_APPROVAL name (${workflow.name}) != ${env.workflowName}`);
    }
    if (workflow.worker !== env.workerName) {
      mismatches.push(`${mode}: PO_APPROVAL worker (${workflow.worker}) != ${env.workerName}`);
    }
    if (workflow.exportName !== PURCHASE_ORDER_WORKFLOW_CLASS) {
      mismatches.push(
        `${mode}: PO_APPROVAL exportName (${workflow.exportName}) != ${PURCHASE_ORDER_WORKFLOW_CLASS}`,
      );
    }
  }

  const workflowExport = (
    config.worker.exports as Record<string, { type?: string; name?: string }> | undefined
  )?.[PURCHASE_ORDER_WORKFLOW_CLASS];
  if (!workflowExport || workflowExport.type !== "workflow") {
    mismatches.push(`${mode}: ${PURCHASE_ORDER_WORKFLOW_CLASS} must be exported as a Workflow`);
  } else if (workflowExport.name !== env.workflowName) {
    mismatches.push(
      `${mode}: ${PURCHASE_ORDER_WORKFLOW_CLASS} export name (${workflowExport.name}) != ${env.workflowName}`,
    );
  }

  const importsQueue = bindings.STOCK_IMPORTS;
  if (!importsQueue || importsQueue.type !== "queue" || importsQueue.name !== env.importsQueueName) {
    mismatches.push(
      `${mode}: STOCK_IMPORTS must be a queue binding for ${env.importsQueueName}`,
    );
  }

  const rateLimits: Array<{
    binding: string;
    namespace: string;
    limit: number;
  }> = [
    { binding: "READ_LIMIT", namespace: env.readLimitNamespaceId, limit: READ_LIMIT_PER_MINUTE },
    { binding: "WRITE_LIMIT", namespace: env.writeLimitNamespaceId, limit: WRITE_LIMIT_PER_MINUTE },
  ];
  if (env.readLimitNamespaceId === env.writeLimitNamespaceId) {
    mismatches.push(`${mode}: READ_LIMIT and WRITE_LIMIT must not share a namespace id`);
  }
  for (const expected of rateLimits) {
    const binding = bindings[expected.binding];
    if (!binding || binding.type !== "rate-limit") {
      mismatches.push(`${mode}: ${expected.binding} must be a Rate Limiting binding`);
      continue;
    }
    if (binding.namespace !== expected.namespace) {
      mismatches.push(
        `${mode}: ${expected.binding} namespace (${binding.namespace}) != ${expected.namespace}`,
      );
    }
    if (binding.simple?.limit !== expected.limit) {
      mismatches.push(
        `${mode}: ${expected.binding} limit (${binding.simple?.limit}) != ${expected.limit}`,
      );
    }
    if (binding.simple?.period !== RATE_LIMIT_PERIOD_SECONDS) {
      mismatches.push(
        `${mode}: ${expected.binding} period (${binding.simple?.period}) != ${RATE_LIMIT_PERIOD_SECONDS}`,
      );
    }
  }
  const readNamespace = bindings.READ_LIMIT?.namespace;
  const writeNamespace = bindings.WRITE_LIMIT?.namespace;
  if (readNamespace && writeNamespace && readNamespace === writeNamespace) {
    mismatches.push(`${mode}: READ_LIMIT and WRITE_LIMIT must not share a namespace`);
  }

  const expectedTrigger = queueDeploymentFor(env).trigger;
  const queueTriggers = (
    (config.worker.triggers ?? []) as unknown as Array<{
      type?: string;
      name?: string;
      deadLetterQueue?: string;
      maxBatchSize?: number;
      maxBatchTimeout?: number;
      maxRetries?: number;
      retryDelay?: number;
    }>
  ).filter((trigger) => trigger.type === "queue");
  const matchingTriggers = queueTriggers.filter(
    (trigger) => trigger.name === expectedTrigger.name,
  );
  if (matchingTriggers.length !== 1) {
    mismatches.push(
      `${mode}: must have exactly one stock-import queue trigger for ${expectedTrigger.name}, found ${matchingTriggers.length}`,
    );
  } else {
    const trigger = matchingTriggers[0]!;
    if (trigger.deadLetterQueue !== expectedTrigger.deadLetterQueue) {
      mismatches.push(
        `${mode}: stock-import queue trigger DLQ is ${String(trigger.deadLetterQueue)}, expected ${expectedTrigger.deadLetterQueue}`,
      );
    }
    if (trigger.maxBatchSize !== expectedTrigger.maxBatchSize) {
      mismatches.push(
        `${mode}: stock-import queue trigger maxBatchSize is ${String(trigger.maxBatchSize)}, expected ${expectedTrigger.maxBatchSize}`,
      );
    }
    if (trigger.maxBatchTimeout !== expectedTrigger.maxBatchTimeout) {
      mismatches.push(
        `${mode}: stock-import queue trigger maxBatchTimeout is ${String(trigger.maxBatchTimeout)}, expected ${expectedTrigger.maxBatchTimeout}`,
      );
    }
    if (trigger.maxRetries !== expectedTrigger.maxRetries) {
      mismatches.push(
        `${mode}: stock-import queue trigger maxRetries is ${String(trigger.maxRetries)}, expected ${expectedTrigger.maxRetries}`,
      );
    }
    if (trigger.retryDelay !== expectedTrigger.retryDelay) {
      mismatches.push(
        `${mode}: stock-import queue trigger retryDelay is ${String(trigger.retryDelay)}, expected ${expectedTrigger.retryDelay}`,
      );
    }
  }
  if (queueTriggers.length !== 1) {
    mismatches.push(`${mode}: has ${queueTriggers.length} queue triggers, expected 1`);
  }

  for (const removed of [
    "SETTINGS_CACHE",
    "AI",
    "USER_STATE",
    "SALES_REPORT",
    "ORDER_IMPORTS",
    "EVENTS",
  ]) {
    if (bindings[removed]) mismatches.push(`${mode}: removed binding ${removed} is still present`);
  }

  return mismatches;
}

/** Compares wrangler.jsonc (the local development config) with the development resources. */
export function wranglerDevMismatches(text: string, env: EnvironmentResources): string[] {
  const config = parseJsonc(text) as WranglerConfig;
  const mismatches: string[] = [];

  const db = config.d1_databases?.find((entry) => entry.binding === "DB");
  if (!db) {
    mismatches.push("DB D1 binding is missing from wrangler.jsonc");
  } else {
    if (db.database_id !== env.d1.id) {
      mismatches.push(`DB database_id (${db.database_id}) != ${env.d1.id}`);
    }
    if (db.database_name !== env.d1.name) {
      mismatches.push(`DB database_name (${db.database_name}) != ${env.d1.name}`);
    }
  }

  const hyperdrive = config.hyperdrive?.find((entry) => entry.binding === "HYPERDRIVE");
  if (!hyperdrive) {
    mismatches.push("HYPERDRIVE binding is missing from wrangler.jsonc");
  } else if (hyperdrive.id !== env.hyperdriveId) {
    mismatches.push(`HYPERDRIVE id (${hyperdrive.id}) != ${env.hyperdriveId}`);
  }

  const authUrl = config.vars?.BETTER_AUTH_URL;
  if (authUrl !== env.publicUrl) {
    mismatches.push(`BETTER_AUTH_URL (${String(authUrl)}) != ${env.publicUrl}`);
  }

  const workflow = config.workflows?.find((entry) => entry.binding === "PO_APPROVAL");
  if (!workflow) {
    mismatches.push("PO_APPROVAL workflow is missing from wrangler.jsonc");
  } else {
    if (workflow.name !== env.workflowName) {
      mismatches.push(`PO_APPROVAL workflow name (${workflow.name}) != ${env.workflowName}`);
    }
    if (workflow.class_name !== PURCHASE_ORDER_WORKFLOW_CLASS) {
      mismatches.push(
        `PO_APPROVAL workflow class_name (${workflow.class_name}) != ${PURCHASE_ORDER_WORKFLOW_CLASS}`,
      );
    }
  }

  const producers = config.queues?.producers ?? [];
  const stockProducers = producers.filter((entry) => entry.binding === "STOCK_IMPORTS");
  if (stockProducers.length !== 1) {
    mismatches.push(
      `wrangler.jsonc must have exactly one STOCK_IMPORTS queue producer, found ${stockProducers.length}`,
    );
  } else if (stockProducers[0]?.queue !== env.importsQueueName) {
    mismatches.push(
      `wrangler.jsonc STOCK_IMPORTS producer queue (${stockProducers[0]?.queue}) != ${env.importsQueueName}`,
    );
  }
  if (producers.length !== 1) {
    mismatches.push(`wrangler.jsonc has ${producers.length} queue producers, expected 1`);
  }

  const expectedTrigger = queueDeploymentFor(env).trigger;
  const consumers = config.queues?.consumers ?? [];
  const stockConsumers = consumers.filter((entry) => entry.queue === env.importsQueueName);
  if (stockConsumers.length !== 1) {
    mismatches.push(
      `wrangler.jsonc must have exactly one consumer for ${env.importsQueueName}, found ${stockConsumers.length}`,
    );
  } else {
    const consumer = stockConsumers[0]!;
    if (consumer.dead_letter_queue !== expectedTrigger.deadLetterQueue) {
      mismatches.push(
        `wrangler.jsonc stock-import DLQ is (${String(consumer.dead_letter_queue)}) != ${expectedTrigger.deadLetterQueue}`,
      );
    }
    if (consumer.max_batch_size !== expectedTrigger.maxBatchSize) {
      mismatches.push(
        `wrangler.jsonc stock-import max_batch_size (${String(consumer.max_batch_size)}) != ${expectedTrigger.maxBatchSize}`,
      );
    }
    if (consumer.max_batch_timeout !== expectedTrigger.maxBatchTimeout) {
      mismatches.push(
        `wrangler.jsonc stock-import max_batch_timeout (${String(consumer.max_batch_timeout)}) != ${expectedTrigger.maxBatchTimeout}`,
      );
    }
    if (consumer.max_retries !== expectedTrigger.maxRetries) {
      mismatches.push(
        `wrangler.jsonc stock-import max_retries (${String(consumer.max_retries)}) != ${expectedTrigger.maxRetries}`,
      );
    }
    if (consumer.retry_delay !== expectedTrigger.retryDelay) {
      mismatches.push(
        `wrangler.jsonc stock-import retry_delay (${String(consumer.retry_delay)}) != ${expectedTrigger.retryDelay}`,
      );
    }
  }
  if (consumers.length !== 1) {
    mismatches.push(`wrangler.jsonc has ${consumers.length} queue consumers, expected 1`);
  }

  const rateLimits = config.ratelimits ?? [];
  for (const expected of [
    { binding: "READ_LIMIT", namespace: env.readLimitNamespaceId, limit: READ_LIMIT_PER_MINUTE },
    { binding: "WRITE_LIMIT", namespace: env.writeLimitNamespaceId, limit: WRITE_LIMIT_PER_MINUTE },
  ]) {
    const matching = rateLimits.filter((entry) => entry.name === expected.binding);
    if (matching.length !== 1) {
      mismatches.push(
        `wrangler.jsonc must have exactly one ${expected.binding} rate limit binding, found ${matching.length}`,
      );
      continue;
    }
    const entry = matching[0]!;
    if (entry.namespace_id !== expected.namespace) {
      mismatches.push(
        `wrangler.jsonc ${expected.binding} namespace_id (${String(entry.namespace_id)}) != ${expected.namespace}`,
      );
    }
    if (entry.simple?.limit !== expected.limit) {
      mismatches.push(
        `wrangler.jsonc ${expected.binding} limit (${String(entry.simple?.limit)}) != ${expected.limit}`,
      );
    }
    if (entry.simple?.period !== RATE_LIMIT_PERIOD_SECONDS) {
      mismatches.push(
        `wrangler.jsonc ${expected.binding} period (${String(entry.simple?.period)}) != ${RATE_LIMIT_PERIOD_SECONDS}`,
      );
    }
  }
  if (rateLimits.length !== 2) {
    mismatches.push(`wrangler.jsonc has ${rateLimits.length} rate limit bindings, expected 2`);
  }

  if (config.kv_namespaces?.length) mismatches.push("kv_namespaces is no longer used");
  if (config.ai) mismatches.push("ai binding is no longer used");
  if (config.durable_objects) mismatches.push("durable_objects is no longer used");

  return mismatches;
}

export type { WorkerConfig };
