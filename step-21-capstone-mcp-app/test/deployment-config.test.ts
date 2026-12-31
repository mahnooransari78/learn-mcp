import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  cloudflareConfigMismatches,
  parseJsonc,
  wranglerDevMismatches,
  type WranglerConfig,
} from "../config/deployment-check.js";
import { environments, modes } from "../config/environments.js";
import { workerConfigFor } from "../config/worker-config.js";

const root = dirname(fileURLToPath(import.meta.url));
const wranglerText = readFileSync(join(root, "..", "wrangler.jsonc"), "utf8");

test("wrangler.jsonc matches the development resources", () => {
  assert.deepEqual(wranglerDevMismatches(wranglerText, environments.development), []);
});

test("every environment's cf config matches config/environments.ts", () => {
  for (const mode of modes) {
    const env = environments[mode];
    const config = workerConfigFor(env, {});
    assert.deepEqual(cloudflareConfigMismatches(mode, env, config), [], mode);

    const bindings = config.worker.env as unknown as Record<
      string,
      { type?: string; id?: string; name?: string; value?: unknown }
    >;
    assert.deepEqual(bindings.DB, {
      type: "d1",
      id: env.d1.id,
      name: env.d1.name,
    });
    assert.deepEqual(bindings.HYPERDRIVE, {
      type: "hyperdrive",
      id: env.hyperdriveId,
    });
    assert.deepEqual(bindings.BETTER_AUTH_URL, {
      type: "text",
      value: env.publicUrl,
    });
    assert.equal(bindings.BETTER_AUTH_SECRET?.type, "secret");
    assert.equal(bindings.MCP_CONFIRMATION_SECRET?.type, "secret");
    assert.deepEqual(bindings.STOCK_IMPORTS, {
      type: "queue",
      name: env.importsQueueName,
    });
    assert.deepEqual(bindings.READ_LIMIT, {
      type: "rate-limit",
      namespace: env.readLimitNamespaceId,
      simple: { limit: 120, period: 60 },
    });
    assert.deepEqual(bindings.WRITE_LIMIT, {
      type: "rate-limit",
      namespace: env.writeLimitNamespaceId,
      simple: { limit: 20, period: 60 },
    });
    for (const removed of ["SETTINGS_CACHE", "AI", "USER_STATE", "SALES_REPORT", "ORDER_IMPORTS", "EVENTS"]) {
      assert.equal(bindings[removed], undefined, `${mode} still binds ${removed}`);
    }
  }
});

test("every environment uses distinct resources", () => {
  for (const key of ["workerName", "publicUrl"] as const) {
    const values = modes.map((mode) => environments[mode][key]);
    assert.equal(new Set(values).size, values.length, `${key} must be distinct`);
  }
  for (const key of ["id", "name"] as const) {
    const values = modes.map((mode) => environments[mode].d1[key]);
    assert.equal(new Set(values).size, values.length, `d1.${key} must be distinct`);
  }
  const hyperdrives = modes.map((mode) => environments[mode].hyperdriveId);
  assert.equal(new Set(hyperdrives).size, hyperdrives.length, "hyperdriveId must be distinct");
  const queueAndDlqNames = modes.flatMap((mode) => [
    environments[mode].importsQueueName,
    environments[mode].importsDlqName,
  ]);
  assert.equal(
    new Set(queueAndDlqNames).size,
    queueAndDlqNames.length,
    "importsQueueName and importsDlqName must be distinct across all environments",
  );
  const rateLimitNamespaces = modes.flatMap((mode) => [
    environments[mode].readLimitNamespaceId,
    environments[mode].writeLimitNamespaceId,
  ]);
  assert.equal(
    new Set(rateLimitNamespaces).size,
    rateLimitNamespaces.length,
    "read and write rate limit namespaces must be distinct within and across environments",
  );
});

test("cloudflare config drift checks reject binding mismatches and removed bindings", () => {
  const env = environments.development;
  const base = workerConfigFor(env, {});
  const drift = (mutate: (copy: ReturnType<typeof workerConfigFor>) => void): string[] => {
    const copy = structuredClone(base);
    mutate(copy);
    return cloudflareConfigMismatches("development", env, copy);
  };

  const db = drift((copy) => {
    const bindings = copy.worker.env as unknown as Record<string, unknown>;
    bindings.DB = { type: "d1", id: "wrong-id", name: env.d1.name };
  });
  assert.ok(db.some((message) => message.includes("DB id")));

  const hyperdrive = drift((copy) => {
    const bindings = copy.worker.env as unknown as Record<string, unknown>;
    bindings.HYPERDRIVE = { type: "hyperdrive", id: "wrong-id" };
  });
  assert.ok(hyperdrive.some((message) => message.includes("HYPERDRIVE id")));

  const authUrl = drift((copy) => {
    const bindings = copy.worker.env as unknown as Record<string, unknown>;
    bindings.BETTER_AUTH_URL = { type: "text", value: "https://wrong.example.com" };
  });
  assert.ok(authUrl.some((message) => message.includes("BETTER_AUTH_URL")));

  const removed = drift((copy) => {
    const bindings = copy.worker.env as unknown as Record<string, unknown>;
    bindings.ORDER_IMPORTS = { type: "queue", name: "old-queue" };
  });
  assert.ok(removed.some((message) => message.includes("removed binding ORDER_IMPORTS")));

  const queueBinding = drift((copy) => {
    const bindings = copy.worker.env as unknown as Record<string, unknown>;
    bindings.STOCK_IMPORTS = { type: "queue", name: "wrong-imports-queue" };
  });
  assert.ok(queueBinding.some((message) => message.includes("STOCK_IMPORTS")));

  const queueTrigger = drift((copy) => {
    const triggers = copy.worker.triggers as unknown as Array<{
      name?: string;
      deadLetterQueue?: string;
      maxRetries?: number;
    }>;
    const trigger = triggers.find((entry) => entry.name === env.importsQueueName);
    assert.ok(trigger);
    trigger.deadLetterQueue = "wrong-dlq";
    trigger.maxRetries = 99;
  });
  assert.ok(queueTrigger.some((message) => message.includes("trigger DLQ")));
  assert.ok(queueTrigger.some((message) => message.includes("trigger maxRetries")));

  const readLimit = drift((copy) => {
    const bindings = copy.worker.env as unknown as Record<string, unknown>;
    bindings.READ_LIMIT = {
      type: "rate-limit",
      namespace: "wrong-namespace",
      simple: { limit: 999, period: 10 },
    };
  });
  assert.ok(readLimit.some((message) => message.includes("READ_LIMIT namespace")));
  assert.ok(readLimit.some((message) => message.includes("READ_LIMIT limit")));
  assert.ok(readLimit.some((message) => message.includes("READ_LIMIT period")));

  const writeLimitMissing = drift((copy) => {
    const bindings = copy.worker.env as unknown as Record<string, unknown>;
    delete bindings.WRITE_LIMIT;
  });
  assert.ok(
    writeLimitMissing.some((message) => message.includes("WRITE_LIMIT must be a Rate Limiting binding")),
  );

  const sharedRateNamespace = drift((copy) => {
    const bindings = copy.worker.env as unknown as Record<string, unknown>;
    bindings.WRITE_LIMIT = {
      type: "rate-limit",
      namespace: env.readLimitNamespaceId,
      simple: { limit: 20, period: 60 },
    };
  });
  assert.ok(sharedRateNamespace.some((message) => message.includes("must not share a namespace")));
});

test("wrangler drift checks reject mismatched resources and removed sections", () => {
  const config = parseJsonc(wranglerText) as WranglerConfig;
  const drift = (mutate: (copy: WranglerConfig) => void): string[] => {
    const copy = structuredClone(config);
    mutate(copy);
    return wranglerDevMismatches(JSON.stringify(copy), environments.development);
  };

  const db = drift((copy) => {
    copy.d1_databases![0]!.database_id = "wrong-id";
  });
  assert.ok(db.some((message) => message.includes("DB database_id")));

  const hyperdrive = drift((copy) => {
    copy.hyperdrive![0]!.id = "wrong-id";
  });
  assert.ok(hyperdrive.some((message) => message.includes("HYPERDRIVE id")));

  const removed = drift((copy) => {
    copy.kv_namespaces = [{ binding: "SETTINGS_CACHE" }];
    copy.ai = { binding: "AI" };
    copy.queues = { producers: [] };
  });
  assert.ok(removed.some((message) => message.includes("kv_namespaces")));
  assert.ok(removed.some((message) => message.includes("ai binding")));
  assert.ok(removed.some((message) => message.includes("STOCK_IMPORTS queue producer")));

  const queueDrift = drift((copy) => {
    copy.queues!.producers![0]!.queue = "wrong-imports-queue";
    copy.queues!.consumers![0]!.dead_letter_queue = "wrong-dlq";
    copy.queues!.consumers![0]!.max_batch_size = 99;
  });
  assert.ok(queueDrift.some((message) => message.includes("STOCK_IMPORTS producer queue")));
  assert.ok(queueDrift.some((message) => message.includes("stock-import DLQ")));
  assert.ok(queueDrift.some((message) => message.includes("max_batch_size")));

  const rateLimitDrift = drift((copy) => {
    copy.ratelimits![0]!.namespace_id = "wrong-namespace";
    copy.ratelimits![0]!.simple!.limit = 999;
    copy.ratelimits![1]!.simple!.period = 10;
  });
  assert.ok(rateLimitDrift.some((message) => message.includes("READ_LIMIT namespace_id")));
  assert.ok(rateLimitDrift.some((message) => message.includes("READ_LIMIT limit")));
  assert.ok(rateLimitDrift.some((message) => message.includes("WRITE_LIMIT period")));

  const missingRateLimit = drift((copy) => {
    copy.ratelimits = copy.ratelimits!.filter((entry) => entry.name !== "WRITE_LIMIT");
  });
  assert.ok(missingRateLimit.some((message) => message.includes("exactly one WRITE_LIMIT")));
  assert.ok(missingRateLimit.some((message) => message.includes("expected 2")));
});
