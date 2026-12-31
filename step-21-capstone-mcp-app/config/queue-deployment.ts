import type { EnvironmentResources } from "./environments.ts";

// The queue part of the deployment config for one environment. cloudflare.config.ts builds
// its producer binding and consumer trigger from this shape, and the drift checks compare
// it with config/environments.ts and wrangler.jsonc so queue names and the DLQ cannot drift.

export interface QueueTriggerConfig {
  name: string;
  maxBatchSize: number;
  maxBatchTimeout: number;
  maxRetries: number;
  retryDelay: number;
  deadLetterQueue: string;
}

export interface QueueDeploymentConfig {
  // Name of the queue the STOCK_IMPORTS producer binding sends to.
  queue: string;
  trigger: QueueTriggerConfig;
}

export function queueDeploymentFor(env: EnvironmentResources): QueueDeploymentConfig {
  return {
    queue: env.importsQueueName,
    trigger: {
      name: env.importsQueueName,
      maxBatchSize: 5,
      maxBatchTimeout: 10,
      maxRetries: 5,
      retryDelay: 60,
      deadLetterQueue: env.importsDlqName,
    },
  };
}
