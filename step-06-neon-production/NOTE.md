# Step 06: Production Data Tools on Neon - Project Documentation

**Project:** Build and Sell MCP Apps: The CCDV-F Bootcamp Part I  
**Step:** 06 - Neon Production (Hyperdrive, RLS, Paginated and Transactional Tools)  
**Worker Name:** learn-mcp-step-06  
**Deployment URL:** https://learn-mcp-step-06.learn-mcp-step01.workers.dev

---

## Table of Contents

1. [Project Overview](#project-overview)
2. [Architecture](#architecture)
3. [Technology Stack](#technology-stack)
4. [Database Design](#database-design)
5. [Multi-Tenancy & Security](#multi-tenancy--security)
6. [MCP Tools](#mcp-tools)
7. [File Structure](#file-structure)
8. [Configuration](#configuration)
9. [Development Workflow](#development-workflow)
10. [Testing Strategy](#testing-strategy)
11. [Deployment](#deployment)
12. [Key Learnings](#key-learnings)

---

## Project Overview

### Purpose
Step 06 transforms the basic sales data server from Step 05 into a production-ready MCP server with:
- **Connection pooling** via Cloudflare Hyperdrive for fast, scalable database access
- **Row-level security (RLS)** enforcing tenant isolation at the database level
- **Cursor-based pagination** for handling large result sets efficiently
- **Transactional writes** with validation and rollback support
- **Least-privilege database roles** separating migration and runtime permissions

### Business Context: Stockroom
Stockroom is a fictional AI-native back-office software startup serving small distributors and retailers. This step prepares the sales assistant for real customers with:
- Thousands of orders per tenant
- Concurrent access from multiple users
- Strict data isolation requirements between companies
- Production-grade security and performance

### What Changed from Step 05
- ✅ Added Hyperdrive connection pooling (production branch)
- ✅ Implemented row-level security on all business tables
- ✅ Created least-privilege `app_connector` role (no BYPASSRLS)
- ✅ Built paginated `list_orders` tool with cursor pagination
- ✅ Built summary `get_sales_summary` tool (by month/product/customer)
- ✅ Built transactional `create_order` tool with validation
- ✅ Added comprehensive tenant isolation test suite
- ✅ Closed RLS gaps (error messages, caching, TRUNCATE, functions)

---

## Architecture

### High-Level Architecture

```
┌─────────────────┐
│  Claude / GPT   │
│   (MCP Client)  │
└────────┬────────┘
         │ HTTPS + OAuth
         │
┌────────▼────────────────────────────────────────────┐
│          Cloudflare Worker                          │
│  ┌──────────────────────────────────────────────┐  │
│  │  /mcp Endpoint (MCP Server)                  │  │
│  │  - Verifies access token                     │  │
│  │  - Resolves identity (orgId, userId, role)   │  │
│  │  - Creates per-request McpServer             │  │
│  └──────────────────────────────────────────────┘  │
│  ┌──────────────────────────────────────────────┐  │
│  │  Better Auth (OAuth Provider)                │  │
│  │  - /api/auth/* endpoints                     │  │
│  │  - Sign-in, consent, company selection       │  │
│  │  - Issues access tokens with org_id claim    │  │
│  └──────────────────────────────────────────────┘  │
└───────────┬────────────────────────┬────────────────┘
            │                        │
            │                        │
     ┌──────▼─────┐          ┌──────▼─────────────────┐
     │ Hyperdrive │          │   D1 Database          │
     │  (Pooling) │          │   (Auth Data)          │
     └──────┬─────┘          │   - users              │
            │                │   - sessions           │
            │                │   - organizations      │
            │                │   - members            │
     ┌──────▼─────────────┐ │   - oauth_clients      │
     │  Neon Postgres     │ └────────────────────────┘
     │  (Business Data)   │
     │  - step-06 branch  │
     │  - app_connector   │
     │  - RLS enforced    │
     └────────────────────┘
```

### Request Flow

1. **Client connects** to Worker at `/mcp` with Bearer token
2. **Guard verifies** token (signature, audience, scopes)
3. **resolveIdentity** extracts orgId/userId from claims, re-checks role in DB
4. **runWithRequestContext** stores identity in AsyncLocalStorage
5. **createServer** factory reads context, creates scoped SalesStore
6. **SalesStore** wraps every query with `forTenant(ctx, fn)`
7. **forTenant** opens transaction, sets `app.tenant_id` to orgId, runs fn, commits
8. **RLS policies** filter all queries to current org_id automatically

### Key Design Patterns

#### Stateless Per-Request Architecture
- MCP handler created once at module level
- McpServer created fresh for every request
- No state shared between requests in memory
- Identity travels via AsyncLocalStorage (thread-safe, per-request)

#### Fail-Closed Security
- If no company is set → RLS returns zero rows (NULL never matches)
- If token missing/invalid → 401 with OAuth challenge
- If user removed from company → 403 on next request (role re-checked)
- If validation fails → transaction rolls back, nothing saved

#### Hyperdrive Pooling Strategy
- **Production**: Hyperdrive pools connections to `step-06` branch
- **Local dev**: Direct connection to `step-06-dev` branch (no pool)
- **Query caching disabled**: Prevents one company seeing another's cached results
- **New client per transaction**: Makes "one company per transaction" explicit

---

## Technology Stack

### Runtime & Deployment
| Component | Technology | Version | Purpose |
|-----------|-----------|---------|---------|
| **Runtime** | Cloudflare Workers | N/A | Serverless edge compute |
| **Language** | TypeScript | 7.0.2 | Type-safe code (noEmit, strict mode) |
| **MCP SDK** | @modelcontextprotocol/server | 2.4.0 | MCP protocol implementation |
| **Agents SDK** | agents | 0.34.1 | Cloudflare MCP handler (`createMcpHandler`) |
| **Build Tool** | Wrangler | 4.168.0 | Build, dev, deploy |

### Database & Storage
| Component | Technology | Purpose |
|-----------|-----------|---------|
| **Business DB** | Neon Serverless Postgres | Production data (orders, customers, products) |
| **Connection Pool** | Cloudflare Hyperdrive | Pooled, cached connections to Neon |
| **Auth DB** | Cloudflare D1 (SQLite) | Better Auth data (users, sessions, orgs) |
| **DB Client** | pg | 8.23.1 | PostgreSQL driver |

### Authentication & Authorization
| Component | Technology | Version | Purpose |
|-----------|-----------|---------|---------|
| **Auth Framework** | Better Auth | 1.7.29 | OAuth provider, session management |
| **MCP Plugin** | @better-auth/mcp | 1.7.29 | MCP-specific OAuth endpoints |
| **Plugins** | jwt, organization | Built-in | Access tokens, multi-tenant orgs |

### Validation & Testing
| Component | Technology | Version | Purpose |
|-----------|-----------|---------|---------|
| **Schema Validation** | Zod | 4.6.7 | Input/output schema validation |
| **Test Runner** | Node.js test runner | Built-in | Unit and integration tests |
| **Test Executor** | tsx | 4.23.15 | TypeScript test execution |

### Compatibility
- **Compatibility Date**: 2026-11-27
- **Node.js Version**: >=24
- **Node.js Compat**: On by default (no flag needed from 2026-08-04)

---

## Database Design

### Schema Overview

The database uses **Third Normal Form (3NF)** with strict multi-tenant isolation via `org_id` on every row.

#### Business Tables (public schema)

```sql
-- Categories: Product classification per organization
public.categories (
  org_id TEXT NOT NULL,
  category_id UUID NOT NULL DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, category_id),
  UNIQUE (org_id, name)
)

-- Customers: One per email per organization
public.customers (
  org_id TEXT NOT NULL,
  customer_id UUID NOT NULL DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  city TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, customer_id),
  UNIQUE (org_id, email)
)

-- Products: Catalog with current price
public.products (
  org_id TEXT NOT NULL,
  product_id UUID NOT NULL DEFAULT gen_random_uuid(),
  category_id UUID NOT NULL,
  name TEXT NOT NULL,
  current_price DECIMAL(10,2) NOT NULL CHECK (current_price >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, product_id),
  FOREIGN KEY (org_id, category_id) REFERENCES categories,
  UNIQUE (org_id, name)
)

-- Orders: Sales order header
public.orders (
  org_id TEXT NOT NULL,
  order_id UUID NOT NULL DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL,
  order_date DATE NOT NULL,
  source_ref TEXT NOT NULL,  -- User's reference (must be unique)
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, order_id),
  FOREIGN KEY (org_id, customer_id) REFERENCES customers,
  UNIQUE (org_id, source_ref)
)

-- Order Items: Line items with frozen price
public.order_items (
  org_id TEXT NOT NULL,
  order_id UUID NOT NULL,
  line_number INTEGER NOT NULL,
  product_id UUID NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price DECIMAL(10,2) NOT NULL CHECK (unit_price >= 0),
  line_total DECIMAL(10,2) GENERATED ALWAYS AS (quantity * unit_price) STORED,
  PRIMARY KEY (org_id, order_id, line_number),
  FOREIGN KEY (org_id, order_id) REFERENCES orders ON DELETE CASCADE,
  FOREIGN KEY (org_id, product_id) REFERENCES products
)
```

#### Staging Tables (staging schema)
- `staging.flat_sales` - Original denormalized import data
- `staging.flat_sales_1nf` - First normal form (atomic values)
- `staging.orders_2nf` - Second normal form (order headers)
- `staging.order_lines_2nf` - Second normal form (line items)

**All tables have RLS policies applied** (see Multi-Tenancy section).

### Migrations

| Migration | Purpose |
|-----------|---------|
| **0001_staging.sql** | Create staging schema and flat_sales table |
| **0002_1nf.sql** | First Normal Form transformation |
| **0003_2nf.sql** | Second Normal Form transformation |
| **0004_3nf.sql** | Third Normal Form (public tables) + demo org seed |
| **0005_seed.sql** | Seed second demo organization for testing |
| **0006_rls.sql** | Row-level security policies on all tables |

**Better Auth migrations**: `migrations/0001_better_auth.sql` (D1)

### Database Branches

| Branch | Purpose | Role | Access |
|--------|---------|------|--------|
| **step-06** | Production | app_connector | Via Hyperdrive (deployed) |
| **step-06-dev** | Development | app_connector | Direct connection (local) |

Each branch runs all migrations independently.

### Database Roles

#### Owner Role (`neondb_owner`)
- **Purpose**: Run migrations only
- **Permissions**: Full schema access, including `CREATE`, `ALTER`, `DROP`
- **Has BYPASSRLS**: Yes (can see all rows regardless of RLS)
- **Used by**: Migration scripts, seeding scripts
- **Connection**: `DATABASE_URL` environment variable
- **Never used by Worker runtime**

#### Connector Role (`app_connector`)
- **Purpose**: Worker runtime queries
- **Permissions**: 
  - `SELECT, INSERT, UPDATE, DELETE` on business tables
  - `SELECT` only on staging tables
  - **NO** `CREATE`, `ALTER`, `DROP`, `TRUNCATE`
  - **NO** `BYPASSRLS`
  - **NO** `EXECUTE` on functions
  - **NO** access to `_migrations` table
- **Used by**: Worker (via Hyperdrive), tests
- **Connection**: `APP_DATABASE_URL` or Hyperdrive binding
- **Safety**: Cannot accidentally bypass RLS or modify schema

**Setup**: `npm run db:connector` (runs `scripts/setup-connector-role.ts`)

---

## Multi-Tenancy & Security

### Row-Level Security (RLS)

Every business table has a **tenant isolation policy**:

```sql
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON public.orders
  FOR ALL
  TO app_connector
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
```

#### How It Works

1. **USING clause**: Filters `SELECT`, `UPDATE`, `DELETE` to current org only
2. **WITH CHECK clause**: Blocks `INSERT`/`UPDATE` if org_id doesn't match
3. **Fails closed**: If `app.tenant_id` not set → `NULL` → matches nothing → zero rows
4. **FORCE RLS**: Applies even to table owner (no accidental bypass)

#### Setting the Tenant Context

**All queries flow through `forTenant()` helper**:

```typescript
export async function forTenant<T>(
  ctx: TenantContext,
  fn: (client: TenantTransaction) => Promise<T>
): Promise<T> {
  const client = new Client({ connectionString: ctx.connectionString });
  await client.connect();
  
  await client.query("BEGIN");
  // Set org_id for THIS transaction only (is_local = true)
  await client.query("SELECT set_config('app.tenant_id', $1, true)", [ctx.orgId]);
  const result = await fn(client);
  await client.query("COMMIT");
  
  return result;
}
```

**Key properties**:
- `is_local = true` → setting cleared on COMMIT/ROLLBACK
- New client per transaction → no connection reuse across tenants
- orgId from verified token only, never from tool input
- Pooling via Hyperdrive happens transparently

### Closing the RLS Gaps

Row-level security doesn't cover everything. This implementation closes **all 7 gaps** from book lesson 19.10:

| Gap | Solution |
|-----|----------|
| **1. Keys (KV, cache)** | Prefix with `org:<orgId>:` via tenant helpers |
| **2. Error messages** | Identical "not found" for missing vs. wrong-org rows |
| **3. Roles that skip RLS** | Connector has no BYPASSRLS; owner never used at runtime |
| **4. TRUNCATE** | Both roles have TRUNCATE revoked (RLS doesn't apply to it) |
| **5. Functions** | All EXECUTE revoked from connector and PUBLIC |
| **6. Views** | Connector can't read any views or materialized views |
| **7. Caching** | Hyperdrive query cache disabled (doesn't see tenant setting) |

### Identity Resolution

```typescript
// 1. Guard verifies token signature, audience, scopes
// 2. Extract claims from verified token
const claims = { sub: userId, org_id: orgId }

// 3. Re-check membership in database (never cached, never from token)
const role = await directory.roleOf(orgId, userId);
if (!role) return 403; // User removed since token issued

// 4. Build identity
const identity = { userId, orgId, role };

// 5. Store in AsyncLocalStorage for this request only
runWithRequestContext({ identity, directory }, () => mcp(request, env, ctx));
```

**Security properties**:
- Role checked on every request (removal takes effect immediately)
- Company from token only (chosen at connect time)
- No switch-company tool (would need new token)
- Identity never null (createServer throws if accessed outside context)

### Validation & Error Handling

#### Input Validation (Zod schemas)
- UUIDs validated before queries
- Dates validated as calendar dates (2025-02-30 rejected)
- Quantities and prices checked for ranges
- Duplicate products in order rejected

#### Database Validation
- Foreign keys enforce referential integrity
- Check constraints enforce business rules
- Unique constraints prevent duplicates
- Generated columns (line_total) prevent calculation errors

#### Error Messages
- **Recoverable errors**: Clear, actionable messages (e.g., "customer_id not found")
- **Non-recoverable errors**: Generic message, details in logs only
- **Tenant leaks prevented**: "not found" identical whether row missing or wrong org

---

## MCP Tools

### Tool: `list_orders`

**Purpose**: Paginated list of orders, newest first

**Features**:
- Cursor-based pagination (keyset: order_date, order_id)
- Filters: date range, customer_id, product_id
- Returns summary rows (not line items)
- Limit: 1-100 orders per page (default 20)

**Input**:
```typescript
{
  start_date?: "YYYY-MM-DD",
  end_date?: "YYYY-MM-DD",
  customer_id?: UUID,
  product_id?: UUID,
  cursor?: string,  // from previous response
  limit?: number    // 1-100, default 20
}
```

**Output**:
```typescript
{
  orders: [
    {
      order_id: UUID,
      order_date: "YYYY-MM-DD",
      source_ref: string,
      customer_id: UUID,
      customer_name: string,
      line_count: number,
      total: "decimal"
    }
  ],
  next_cursor: string | null,
  has_more: boolean
}
```

**Pagination approach**: Fetches `limit + 1`, returns `limit`, sets `has_more` if extra row exists. Cursor is opaque base64-encoded JSON.

---

### Tool: `get_sales_summary`

**Purpose**: Aggregated sales totals grouped by dimension

**Groupings**:
- **by: "month"** → Revenue per month (12 months default)
- **by: "product"** → Top products by revenue (with IDs)
- **by: "customer"** → Best customers by total spent (with IDs)

**Input**:
```typescript
{
  by: "month" | "product" | "customer",
  start_date?: "YYYY-MM-DD",
  end_date?: "YYYY-MM-DD",
  limit?: number  // 1-50, default 12
}
```

**Output** (varies by grouping):
```typescript
// by: "month"
{ by: "month", rows: [
  { month: "YYYY-MM", order_count: number, revenue: "decimal" }
]}

// by: "product"
{ by: "product", rows: [
  { product_id: UUID, name: string, order_count: number,
    total_quantity: number, total_revenue: "decimal" }
]}

// by: "customer"
{ by: "customer", rows: [
  { customer_id: UUID, name: string, email: string,
    order_count: number, total_spent: "decimal" }
]}
```

**Use case**: Get IDs to pass to `list_orders` filters.

---

### Tool: `create_order`

**Purpose**: Create sales order with validation, in one transaction

**Features**:
- Validates customer and products exist in this org
- Checks source_ref uniqueness
- Copies current_price to unit_price (frozen at sale time)
- Inserts order + order_items in one transaction
- Returns created order with generated IDs and totals

**Input**:
```typescript
{
  customer_id: UUID,           // from get_sales_summary
  order_date: "YYYY-MM-DD",
  source_ref: string,          // unique within org, 1-100 chars
  items: [
    { product_id: UUID, quantity: number }  // 1-100 items per order
  ]
}
```

**Output**:
```typescript
{
  order_id: UUID,
  order_date: "YYYY-MM-DD",
  source_ref: string,
  customer_id: UUID,
  customer_name: string,
  items: [
    {
      line_number: number,
      product_id: UUID,
      product_name: string,
      quantity: number,
      unit_price: "decimal",    // frozen from catalog
      line_total: "decimal"     // computed
    }
  ],
  total: "decimal"
}
```

**Error handling**:
- `OrderValidationError` → recoverable, specific message
- Database errors → generic "try again" message, logged

---

### Tool: `describe_schema` (read-only)

Lists columns of all tables in public and staging schemas.

---

### Tool: `answer_business_question` (read-only)

Legacy tool from Step 05, now delegates to summary queries where possible.

---

### Tool: `compare_designs` (read-only)

Shows flat vs. normalized data side-by-side for teaching purposes.

---

### Tool: `list_company_members`

Lists members of the authenticated user's company (from Better Auth directory).

---

## File Structure

```
step-06-neon-production/
├── src/
│   ├── index.ts                    # Worker entry point
│   ├── app.ts                      # Request router (createApp)
│   ├── handler.ts                  # MCP handler factory
│   ├── server.ts                   # McpServer factory (per request)
│   ├── context.ts                  # AsyncLocalStorage for identity
│   ├── tenant.ts                   # Identity types, resolution, key helpers
│   ├── env.d.ts                    # TypeScript env declarations
│   ├── notify.ts                   # Notification helpers
│   ├── pages.ts                    # HTML pages (sign-in, consent, etc.)
│   ├── security-headers.ts         # Security header middleware
│   │
│   ├── auth/
│   │   ├── auth.ts                 # Better Auth factory
│   │   ├── config.ts               # Auth configuration
│   │   ├── directory.ts            # Membership lookup
│   │   ├── guard.ts                # Token verification middleware
│   │   ├── redirects.ts            # Allowed OAuth redirect URIs
│   │   └── types.ts                # Auth type utilities
│   │
│   ├── db/
│   │   ├── migrate.ts              # Neon migration runner
│   │   ├── tenant.ts               # forTenant() helper
│   │   └── verify.ts               # Schema verification
│   │
│   ├── sales/
│   │   ├── store.ts                # SalesStore class (all business queries)
│   │   └── cursor.ts               # Pagination cursor encoding/decoding
│   │
│   └── tools/
│       ├── list-orders.ts          # Paginated order listing
│       ├── get-sales-summary.ts    # Aggregated summaries
│       ├── create-order.ts         # Transactional order creation
│       ├── describe-schema.ts      # Schema introspection
│       ├── answer-business-question.ts  # Legacy question tool
│       ├── compare-designs.ts      # Flat vs. normalized comparison
│       ├── list-company-members.ts # Team member listing
│       ├── date-range.ts           # Date validation utilities
│       └── errors.ts               # Error handling utilities
│
├── db/migrations/
│   ├── 0001_staging.sql            # Staging schema
│   ├── 0002_1nf.sql                # First normal form
│   ├── 0003_2nf.sql                # Second normal form
│   ├── 0004_3nf.sql                # Third normal form + org 1 seed
│   ├── 0005_seed.sql               # Org 2 seed for testing
│   └── 0006_rls.sql                # Row-level security policies
│
├── migrations/
│   └── 0001_better_auth.sql        # Better Auth D1 schema
│
├── scripts/
│   ├── dev-with-hyperdrive.mjs     # Local dev with Hyperdrive binding
│   ├── setup-connector-role.ts     # Create least-privilege role
│   ├── seed-user-company.ts        # Seed demo users and companies
│   └── _prod-probe.ts              # Production connectivity test
│
├── test/
│   ├── tenant-isolation.test.ts    # Org 1 vs Org 2 isolation tests
│   ├── rls-matrix.test.ts          # RLS policy verification matrix
│   ├── auth-gate.test.ts           # Token verification tests
│   ├── tools.test.ts               # Tool behavior tests
│   └── [other test files]
│
├── package.json                    # Dependencies and scripts
├── wrangler.jsonc                  # Cloudflare Worker config
├── tsconfig.json                   # TypeScript compiler config
├── vitest.config.ts                # Test framework config
├── .dev.vars.example               # Environment variable template
└── .gitignore                      # Git ignore rules
```

---

## Configuration

### Environment Variables

**Required secrets** (`.dev.vars` locally, `wrangler secret put` deployed):

```bash
# Owner role: migrations only (has BYPASSRLS - never used by Worker)
DATABASE_URL=postgresql://neondb_owner:pwd@ep-name.neon.tech/neondb?sslmode=require

# Connector role: Worker runtime (no BYPASSRLS, least privilege)
APP_DATABASE_URL=postgresql://app_connector:pwd@ep-name.neon.tech/neondb?sslmode=require

# Better Auth configuration
BETTER_AUTH_SECRET=<long-random-string>  # openssl rand -base64 32
BETTER_AUTH_URL=http://localhost:8787    # or deployed URL
```

### Wrangler Configuration (`wrangler.jsonc`)

```jsonc
{
  "name": "learn-mcp-step-06",
  "main": "src/index.ts",
  "compatibility_date": "2026-11-27",
  
  // D1 for Better Auth
  "d1_databases": [{
    "binding": "DB",
    "database_name": "learn-mcp-step-04-auth",
    "database_id": "d97b5ef4-694e-4cfb-9b9d-842f1dc6ece8",
    "migrations_dir": "migrations"
  }],
  
  // Hyperdrive for Neon (caching disabled)
  "hyperdrive": [{
    "binding": "HYPERDRIVE",
    "id": "21f49c3e087540ceb908e64a2d384b01"
  }],
  
  "vars": {
    "BETTER_AUTH_URL": "https://learn-mcp-step-06.learn-mcp-step01.workers.dev"
  }
}
```

**Note**: Query caching is disabled on the Hyperdrive config itself (not in wrangler.jsonc) because the cache key doesn't include `app.tenant_id`.

### TypeScript Configuration

- **Target**: ES2022
- **Module**: ESNext
- **Module Resolution**: bundler
- **Strict**: true
- **isolatedModules**: true
- **noEmit**: true (Wrangler bundles with esbuild)

---

## Development Workflow

### Setup

```bash
# 1. Clone and navigate
cd step-06-neon-production

# 2. Install dependencies
npm install

# 3. Configure environment
cp .dev.vars.example .dev.vars
# Edit .dev.vars with your Neon and Better Auth credentials

# 4. Create Neon branches (if not exists)
# - step-06-dev (development)
# - step-06 (production)

# 5. Set up connector role
npm run db:connector

# 6. Run migrations
npm run migrate

# 7. Seed demo data (optional)
npm run seed

# 8. Apply D1 migrations
npm run db:migrate:local
```

### Development Server

```bash
# Start local dev server with Hyperdrive
npm run dev

# Server runs at http://localhost:8787
# MCP endpoint: http://localhost:8787/mcp
```

**How it works**: `scripts/dev-with-hyperdrive.mjs` reads `APP_DATABASE_URL` from `.dev.vars` and passes it to Wrangler's local Hyperdrive binding.

### Type Checking

```bash
npm run typecheck
# Runs: wrangler types && tsc && tsc -p test/tsconfig.json
```

### Testing

```bash
# Run tenant isolation and RLS tests
npm test

# Runs:
# - test/tenant-isolation.test.ts
# - test/rls-matrix.test.ts
```

**Test requirements**:
- Must use `APP_DATABASE_URL` (connector role, not owner)
- Tests verify Org 1 never sees Org 2 data
- RLS matrix tries every table/tool combination
- Planted bugs must be caught before removal

### Migrations

```bash
# Run Neon migrations (owner role)
npm run migrate

# Generate Better Auth migration
npm run auth:generate

# Apply D1 migrations locally
npm run db:migrate:local

# Apply D1 migrations to deployed D1
npm run db:migrate:remote
```

---

## Testing Strategy

### Tenant Isolation Tests

**File**: `test/tenant-isolation.test.ts`

**Coverage**:
- Every `answerBusinessQuestion` query tested with both orgs
- Verifies Org 1 results contain no Org 2 identifiers
- Verifies Org 2 results contain no Org 1 identifiers
- Verifies different orgs return different totals

**Key assertion**:
```typescript
const resultsStr = JSON.stringify(results);
assert.ok(!resultsStr.includes(ORG_2), "Org 1 leaked Org 2 data");
```

### RLS Matrix Tests

**File**: `test/rls-matrix.test.ts`

**Coverage**:
- Acts as Org 1, tries to access every table
- Verifies zero rows from Org 2 visible
- Tests with no company set → sees nothing
- Verifies RLS enabled and forced on all business tables

### Planted Bug Tests

Three bugs deliberately planted and caught:
1. **Missing WHERE clause**: Tool query without org_id filter
2. **Policy without WITH CHECK**: Insert allowed for wrong org
3. **Query outside forTenant()**: Company setting not applied

All must be caught by tests before removal.

### Test Execution

```bash
npm test
# --test-concurrency=1  → run serially (database state dependent)
# --env-file=.dev.vars  → load connection strings
```

---

## Deployment

### Pre-Deployment Checklist

- [ ] All tests passing locally
- [ ] Migrations applied to production branch (`step-06`)
- [ ] Hyperdrive created and bound to production branch
- [ ] Connector role created on production branch
- [ ] Secrets set: `BETTER_AUTH_SECRET`, `DATABASE_URL`, `APP_DATABASE_URL`
- [ ] `BETTER_AUTH_URL` updated in `wrangler.jsonc`

### Deploy

```bash
# Deploy to Cloudflare Workers
npm run deploy

# Or manually:
wrangler deploy
```

### Post-Deployment

1. **Test in Claude**:
   - Add connector at `/mcp` endpoint
   - Authorize with OAuth
   - Test `list_orders`, `get_sales_summary`, `create_order`

2. **Test in ChatGPT**:
   - Add custom MCP server
   - Same endpoint and OAuth flow
   - Verify tools work identically

3. **Verify Hyperdrive**:
   - Check Cloudflare dashboard for connection pool stats
   - Monitor query performance

4. **Tag and push**:
   ```bash
   # In GitHub Desktop:
   # History → right-click commit → Create Tag → "step-06-done"
   # Push origin
   ```

### Monitoring

**Metrics to watch**:
- Hyperdrive connection pool usage
- Request latency (should be faster than Step 05)
- Database connection errors
- RLS policy violations (should be zero)

**Logs**:
- Worker logs in Cloudflare dashboard
- Database slow query log in Neon console

---

## Key Learnings

### Production-Ready Database Access

1. **Hyperdrive pooling** eliminates connection exhaustion on serverless
2. **Least-privilege roles** prevent accidental schema changes at runtime
3. **Branch per environment** isolates dev experiments from production
4. **Connection string security**: Owner role never exposed to Worker

### Row-Level Security

1. **RLS is a second guard**, not a replacement for application filtering
2. **Fail closed** design: missing setting → zero rows, not everything
3. **FORCE RLS** prevents accidental bypass by table owner
4. **Seven gaps exist** outside RLS (keys, errors, TRUNCATE, functions, views, caching, roles)

### Pagination

1. **Cursor-based** (keyset) > offset-based for large datasets
2. **Opaque cursors** prevent client manipulation
3. **Fetch limit+1** tells if more pages exist without COUNT
4. **Sort key must be unique** (date alone insufficient → add ID)

### Transactions

1. **set_config(..., true)** = local to transaction, cleared on COMMIT
2. **New client per transaction** makes "one tenant" guarantee obvious
3. **Read-back in same transaction** shows exactly what committed
4. **Validation before INSERT** gives specific error messages

### Error Handling

1. **Identical "not found"** for missing vs. wrong-org prevents leaks
2. **Recoverable errors** (validation) get specific messages
3. **Unrecoverable errors** (database down) get generic messages
4. **Never echo tenant IDs in errors** unless caller owns them

### Testing Multi-Tenant Systems

1. **Seed two orgs** with known data
2. **Test each org independently** (should see own data only)
3. **Test cross-org** (should see zero from other org)
4. **Plant bugs** test must catch (no WHERE, no WITH CHECK, no forTenant)
5. **Use connector role in tests** (owner has BYPASSRLS → false negative)

---

## References

### Official Documentation
- [Cloudflare Hyperdrive with Neon](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-database-providers/neon/)
- [Neon: Connection Pooling](https://neon.com/docs/connect/connection-pooling)
- [Neon: Branching](https://neon.com/docs/introduction/branching)
- [PostgreSQL: Row Security Policies](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)
- [Model Context Protocol Specification](https://modelcontextprotocol.io/docs/2026-07-28/getting-started/intro)

### Book Lessons (The AI Agent Factory)
- 19.8: What if a query forgets its company filter?
- 19.9: What if the last call's company is still set?
- 19.10: What can still leak when the rows are safe?
- 19.12: How do you prove the data stays apart?
- 19.17: What if the database is slow or asleep?

---

## Summary

Step 06 transforms a working sales server into a **production-ready multi-tenant MCP server** with:

✅ **Scalability**: Hyperdrive connection pooling handles thousands of concurrent requests  
✅ **Security**: Row-level security + least-privilege role + 7 gap closures  
✅ **Performance**: Cursor pagination, indexed queries, context-sized responses  
✅ **Reliability**: Transactional writes, validation, clear error messages  
✅ **Verifiability**: Comprehensive test suite proves tenant isolation  

**Next Steps**: Step 07 will add multi-tenancy routing (shared vs. dedicated databases per tier) and tenant-scoped helpers for background work.

---

**Live MCP Server**: https://learn-mcp-step-06.learn-mcp-step01.workers.dev/mcp  
**Repository**: https://github.com/panaversity/learn-mcp  
**Completed**: 2024-12-06
