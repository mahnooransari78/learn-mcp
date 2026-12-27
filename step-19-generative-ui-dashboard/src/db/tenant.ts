import { Client } from "pg";
import { withSpan } from "../telemetry";

// The company a database call is allowed to see, taken from the verified access token
// (see tenant.ts and context.ts), never from tool input.
export interface TenantContext {
  readonly connectionString: string;
  readonly orgId: string;
}

// One database session, bound to one company. A query can only reach Postgres through
// this helper, so there is no path that forgets the company setting.
export type TenantTransaction = Client;

// Runs `fn` in ONE transaction whose company setting is local to that transaction.
//
// Two details matter (book lessons 19.8 and 19.9):
//   * set_config(..., true) is `is_local = true`, so COMMIT or ROLLBACK clears it. A pooled
//     connection cannot carry one company's setting into the next request.
//   * The company is a bound parameter ($1), never pasted into the SQL text.
//
// If `fn` throws, the transaction rolls back and the error is passed on. A query run with no
// company set would see no rows, because the policies compare against a missing setting.
export async function forTenant<T>(
  ctx: TenantContext,
  fn: (client: TenantTransaction) => Promise<T>,
): Promise<T> {
  if (!ctx.orgId) {
    throw new Error("forTenant() needs the company from the verified access token.");
  }

  // A custom span around every tenant transaction: connect, the tenant setting, the work
  // and the commit or rollback all belong to this one operation in a trace.
  return withSpan(
    "db.transaction",
    async () => {
      // A new session per transaction is cheap through Hyperdrive, and it makes "one company per
      // transaction" obvious: no other call can be sharing this session's setting.
      const client = new Client({ connectionString: ctx.connectionString });
      await client.connect();

      let committed = false;
      try {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [ctx.orgId]);
        const result = await fn(client);
        await client.query("COMMIT");
        committed = true;
        return result;
      } catch (error) {
        if (!committed) {
          // The transaction may already be aborted, so a failed rollback must not hide the
          // original error: the caller needs the real reason the tool failed.
          await client.query("ROLLBACK").catch(() => undefined);
        }
        throw error;
      } finally {
        await client.end().catch(() => undefined);
      }
    },
    { "db.system": "postgresql", "org.id": ctx.orgId.slice(0, 128) },
  );
}
