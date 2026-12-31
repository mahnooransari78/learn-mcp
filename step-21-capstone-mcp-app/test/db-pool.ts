// Node test preload: reuse pooled Postgres connections for `new Client(...)`.
//
// Why this exists: the integration tests talk to a remote Neon branch. Every new TLS
// connection costs several network round trips, and on a slow or lossy link (the
// development network here has 300+ ms RTT to us-east-2, several seconds per TLS
// handshake, and occasional ECONNRESETs) opening a fresh Client for every forTenant()
// transaction makes the suite take an hour and drop connections at random.
//
// The Worker opens a new Client per transaction because Hyperdrive pools connections at
// the edge. In Node there is no Hyperdrive, so this preload swaps pg's Client for a thin
// wrapper around pg.Pool (one pool per connection string). Each Client still owns its own
// session and transaction: connect() checks a real connection out of the pool, end()
// returns it. A connection reset before a transaction starts (for example the BEGIN
// itself) is retried on a fresh connection; a failure inside an open transaction is never
// replayed. Loaded by the Node test scripts only, never by the Worker.

import { createRequire } from "node:module";

interface ClientConfig {
  connectionString?: string;
  [key: string]: unknown;
}

interface PoolConfig extends ClientConfig {
  max?: number;
  idleTimeoutMillis?: number;
  connectionTimeoutMillis?: number;
  keepAlive?: boolean;
  keepAliveInitialDelayMillis?: number;
  allowExitOnIdle?: boolean;
}

interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number | null;
  command: string;
  [key: string]: unknown;
}

interface PooledConnection {
  query<T = Record<string, unknown>>(...args: unknown[]): Promise<QueryResult<T>>;
  release(error?: Error | boolean): void;
  end(): Promise<void>;
  on?(event: "error", listener: (error: Error) => void): unknown;
}

interface PoolLike {
  connect(): Promise<PooledConnection>;
  on(event: "error", listener: (error: Error) => void): unknown;
}

interface PgModule {
  Client: new (config?: string | ClientConfig) => unknown;
  Pool: new (config: PoolConfig) => PoolLike;
}

const require = createRequire(import.meta.url);
const pg = require("pg") as PgModule;

// System-level network errors that mean "the socket died", not "the SQL is wrong".
const TRANSIENT_ERROR_CODES = new Set([
  "ECONNABORTED",
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "EPIPE",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "57014", // query_canceled / statement timeout
  "08000", // connection_exception
  "08003", // connection_does_not_exist
  "08006", // connection_failure
  "08P01", // protocol_violation
  "57P01", // admin_shutdown
  "57P02", // crash_shutdown
  "57P03", // cannot_connect_now
]);

function isTransientConnectionError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { code?: unknown; message?: unknown; errors?: unknown };
  if (typeof candidate.code === "string" && TRANSIENT_ERROR_CODES.has(candidate.code)) {
    return true;
  }
  // A 5-character SQLSTATE is a statement error, never a transport failure.
  if (typeof candidate.code === "string" && /^[0-9A-Z]{5}$/.test(candidate.code)) {
    return false;
  }
  if (Array.isArray(candidate.errors) && candidate.errors.some(isTransientConnectionError)) {
    return true;
  }
  const message = typeof candidate.message === "string" ? candidate.message : "";
  return /Connection terminated|connection error|not queryable|ECONNRESET|socket hang up|timeout expired|timed out|Authentication timed out|Client was closed/i.test(
    message,
  );
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const RETRY_DELAYS_MS = [500, 1500, 3000];

// pg-pool removes its idle error listener while a connection is checked out. Our
// PooledClient keeps a connection checked out for the whole tenant transaction, so a socket
// reset between two queries would otherwise emit an unhandled 'error' event and crash the
// test process. Keep one listener on every connection we hand out; the pending query (if
// any) still rejects and the next query is retried or rolled back as usual.
const guardedConnections = new WeakSet<PooledConnection>();
function guardConnection(connection: PooledConnection): PooledConnection {
  if (!guardedConnections.has(connection) && typeof connection.on === "function") {
    guardedConnections.add(connection);
    connection.on("error", (error: Error) => {
      console.warn(`[db-pool] checked-out connection dropped: ${error.message}`);
    });
  }
  return connection;
}

async function acquire(pool: PoolLike): Promise<PooledConnection> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      return guardConnection(await pool.connect());
    } catch (error) {
      lastError = error;
      if (attempt === RETRY_DELAYS_MS.length || !isTransientConnectionError(error)) {
        throw error;
      }
      const delay = RETRY_DELAYS_MS[attempt]!;
      console.warn(
        `[db-pool] connect failed (${errorMessage(error)}); retrying in ${delay}ms`,
      );
      await sleep(delay);
    }
  }
  throw lastError;
}

function normalizeConfig(config?: string | ClientConfig): {
  connectionString?: string;
  client: ClientConfig;
} {
  if (typeof config === "string") {
    return { connectionString: config, client: { connectionString: config } };
  }
  if (config && typeof config === "object") {
    return { connectionString: config.connectionString, client: { ...config } };
  }
  return { client: {} };
}

const pools = new Map<string, PoolLike>();

function poolFor(connectionString: string, client: ClientConfig): PoolLike {
  let pool = pools.get(connectionString);
  if (!pool) {
    pool = new pg.Pool({
      ...client,
      connectionString,
      // Enough concurrent sessions for the RLS matrix's parallel store calls without
      // opening more TLS connections than a slow link can handle.
      max: 12,
      idleTimeoutMillis: 60_000,
      connectionTimeoutMillis: 30_000,
      // Keep the NAT / firewall mapping alive between short tests.
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000,
      // Do not keep the test process alive once every client has been released.
      allowExitOnIdle: true,
    });
    // An idle Neon connection can be reset at any time. pg removes it from the pool; if
    // nobody listens for the pool's error event, Node would crash on it.
    pool.on("error", (error: Error) => {
      console.warn(`[db-pool] idle connection dropped: ${error.message}`);
    });
    pools.set(connectionString, pool);
  }
  return pool!;
}

function queryText(first: unknown): string {
  if (typeof first === "string") return first;
  if (first && typeof first === "object" && "text" in first) {
    const text = (first as { text?: unknown }).text;
    return typeof text === "string" ? text : "";
  }
  return "";
}

function firstKeyword(text: string): string {
  const stripped = text.replace(/^(?:\s|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/, "");
  const match = /^[A-Za-z]+/.exec(stripped);
  return match ? match[0]!.toUpperCase() : "";
}

// The replacement for pg's Client. Tests only ever use connect(), query() and end() on a
// pg Client (directly or through src/db/tenant.ts and src/billing/store.ts).
class PooledClient {
  private readonly pool: PoolLike | null;
  private readonly flat: PooledConnection | null;
  private inner: PooledConnection | null = null;
  private inTransaction = false;

  constructor(config?: string | ClientConfig) {
    const { connectionString, client } = normalizeConfig(config);
    if (connectionString) {
      this.pool = poolFor(connectionString, client);
      this.flat = null;
    } else {
      // Rare callers that rely on PG* environment variables keep a plain unpooled client.
      this.pool = null;
      this.flat = guardConnection(
        new (pg.Client as unknown as new (config?: ClientConfig) => PooledConnection)(client),
      );
    }
  }

  async connect(): Promise<this> {
    if (this.flat) {
      await (this.flat as unknown as { connect(): Promise<void> }).connect();
      return this;
    }
    if (!this.inner) {
      this.inner = await acquire(this.pool!);
      this.inTransaction = false;
    }
    return this;
  }

  async query<T = Record<string, unknown>>(...args: unknown[]): Promise<QueryResult<T>> {
    const text = queryText(args[0]);
    const wasInTransaction = this.inTransaction;

    if (!this.inner) {
      // A stale connection was discarded after a transport error, or connect() was not
      // called. Only a pooled Client can silently recover; an unconnected caller should
      // see the same error pg would give it.
      if (!this.pool) {
        const flat = this.flat as PooledConnection | null;
        if (!flat) throw new Error("Client has not been connected");
        return flat.query<T>(...args);
      }
      // If a previous query failed before a transaction began (e.g. the BEGIN on a dead
      // idle socket), get a fresh connection and run this statement once.
      return this.queryOnFreshConnection<T>(args, text);
    }

    const inner = this.inner;
    try {
      const result = await inner.query<T>(...args);
      this.updateTransactionState(text);
      return result;
    } catch (error) {
      if (!isTransientConnectionError(error)) {
        throw error;
      }
      this.discardInner(error);
      // Never replay a statement that failed inside an open transaction: part of the
      // work may already have run and the caller must roll back.
      if (wasInTransaction) {
        throw error;
      }
      return this.queryOnFreshConnection<T>(args, text);
    }
  }

  private async queryOnFreshConnection<T>(args: unknown[], text: string): Promise<QueryResult<T>> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const inner = await acquire(this.pool!);
      this.inner = inner;
      this.inTransaction = false;
      try {
        const result = await inner.query<T>(...args);
        this.updateTransactionState(text);
        return result;
      } catch (error) {
        lastError = error;
        this.discardInner(error);
        if (!isTransientConnectionError(error)) {
          throw error;
        }
      }
    }
    throw lastError;
  }

  private updateTransactionState(text: string): void {
    const keyword = firstKeyword(text);
    if (keyword === "BEGIN" || keyword === "START") {
      this.inTransaction = true;
    } else if (keyword === "COMMIT" || keyword === "ROLLBACK" || keyword === "END") {
      this.inTransaction = false;
    }
  }

  private discardInner(error: unknown): void {
    const inner = this.inner;
    this.inner = null;
    this.inTransaction = false;
    if (!inner) return;
    try {
      inner.release(error instanceof Error ? error : new Error("connection discarded"));
    } catch {
      // The pool already removed a connection that failed while idle.
    }
  }

  async end(): Promise<void> {
    if (this.flat) {
      await this.flat.end().catch(() => undefined);
      return;
    }
    const inner = this.inner;
    this.inner = null;
    if (!inner) return;
    try {
      if (this.inTransaction) {
        await inner.query("ROLLBACK");
      }
      this.inTransaction = false;
      inner.release();
    } catch (error) {
      try {
        inner.release(error instanceof Error ? error : new Error("rollback failed"));
      } catch {
        // Already removed by the pool.
      }
    }
  }
}

pg.Client = PooledClient as unknown as PgModule["Client"];
