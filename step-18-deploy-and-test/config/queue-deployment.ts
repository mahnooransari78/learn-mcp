import type { EnvironmentResources } from "./environments.ts";

// The queue part of the deployment config for one environment. cloudflare.config.ts
// builds its bindings, vars, and triggers from this shape, and the deploy-target check
// compares it with config/environments.ts so queue names and DLQs cannot drift.

export interface QueueTriggerConfig {
  name: string;
  maxBatchSize: number;
  maxBatchTimeout: number;
  maxRetries: number;
  retryDelay: number;
  deadLetterQueue: string;
}

export interface QueueDeploymentConfig {
  bindings: {
    ORDER_IMPORTS: string;
    EVENTS: string;
  };
  vars: {
    EVENTS_QUEUE_NAME: string;
    ORDER_IMPORTS_QUEUE_NAME: string;
  };
  triggers: {
    orderImports: QueueTriggerConfig;
    events: QueueTriggerConfig;
  };
}

export function queueDeploymentFor(env: EnvironmentResources): QueueDeploymentConfig {
  return {
    bindings: {
      ORDER_IMPORTS: env.queues.orderImports,
      EVENTS: env.queues.events,
    },
    vars: {
      EVENTS_QUEUE_NAME: env.queues.events,
      ORDER_IMPORTS_QUEUE_NAME: env.queues.orderImports,
    },
    triggers: {
      orderImports: {
        name: env.queues.orderImports,
        maxBatchSize: 5,
        maxBatchTimeout: 10,
        maxRetries: 5,
        retryDelay: 60,
        deadLetterQueue: env.queues.orderImportsDlq,
      },
      events: {
        name: env.queues.events,
        maxBatchSize: 10,
        maxBatchTimeout: 5,
        maxRetries: 5,
        retryDelay: 30,
        deadLetterQueue: env.queues.eventsDlq,
      },
    },
  };
}
