import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// The Worker's Hyperdrive binding needs a local connection string to start under
// Miniflare. These tests never query Neon, so a placeholder is enough and no network
// connection is opened. It is only a default, so a real local value still wins.
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ??=
  "postgresql://test:test@localhost:5432/test";

// Runs the tests inside workerd (the Workers runtime), using the same entry point
// and compatibility settings as the real Worker, read from wrangler.jsonc.
export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      // The AI binding has no local simulator, so the plugin would otherwise open a
      // remote session to Cloudflare (and fail without a workers.dev subdomain). These
      // tests never call AI, so keep the whole suite local and offline.
      remoteBindings: false,
      // The workerd binary bundled with the installed Vitest plugin supports dates up to
      // 2026-12-04, while the Worker deploys with 2026-12-14. Tests do not need anything
      // newer, so this only pins the local test runtime; wrangler.jsonc is unchanged.
      miniflare: {
        compatibilityDate: "2026-12-04",
        // A fixed local value for the confirmation secret, so the Worker mints and verifies
        // sealed state under workerd the same way it does in production. This is a test
        // value, not a deployable secret; the real one is set with `wrangler secret put`.
        bindings: {
          MCP_CONFIRMATION_SECRET: "local-test-confirmation-secret-0123456789abcdef",
          // A fixed local value for the Stripe webhook signing secret, so the route's
          // signature checks run under workerd. Not a real secret.
          STRIPE_WEBHOOK_SECRET: "whsec_local_test_webhook_secret_0123456789",
          // The billing gate needs a plan; offline tests have no Neon branch, so use
          // Starter here. Production never sets this binding and reads Neon instead.
          BILLING_TEST_PLAN: "starter",
        },
      },
    }),
  ],
  test: {
    // Apply the D1 control-plane migration the router reads on every request.
    setupFiles: ["./test/setup.ts"],
    // Several tests make 20 back-to-back MCP calls through workerd to prove the write
    // limiter. That is more than Vitest's 5-second default allows on a loaded machine, so
    // give every Worker test a realistic ceiling; a real hang still fails the run.
    testTimeout: 30_000,
    // Only the tests written for the Workers runtime. The other test files use Node's
    // test runner and are listed in the package.json test script.
    include: [
      "test/auth-gate.test.ts",
      "test/cimd.test.ts",
      "test/real-auth.test.ts",
      "test/security-headers.test.ts",
      "test/sign-out.test.ts",
      "test/**/*.worker.test.ts",
    ],
  },
});
