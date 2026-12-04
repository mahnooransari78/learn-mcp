# Step 05: Relational Databases - Implementation Notes

## Database Normalization Walkthrough

This step demonstrates the progression from unnormalized data through First, Second, and Third Normal Forms (1NF, 2NF, 3NF).

### Starting Point: staging.flat_sales (Unnormalized)

**The Problem:** A flat spreadsheet-style table with multiple anomalies:
- Some rows contain multiple products in a single cell (violates 1NF)
- Order header data repeats for every line item (violates 2NF)
- Customer and product attributes depend on non-key columns (violates 3NF)

**Key columns:**
```
org_id, order_ref, order_date, customer_name, customer_email, customer_city,
product_name, category, unit_price, quantity, line_total
```

### Migration 0002: First Normal Form (1NF)

**Rule:** Each cell must contain atomic (single) values. No repeating groups.

**Breaking columns:** `product_name` in some rows contains comma-separated multi-product data:
```
"Laptop:1:999.99:Electronics, Mouse:2:29.99:Electronics"
```

**What 0002 does:**
1. Creates `staging.flat_sales_1nf` with the same structure but all atomic values
2. Copies normal rows (where category IS NOT NULL) directly
3. Splits multi-product rows using `string_to_array()` and `unnest()`, parsing the format `Name:qty:price:Category`
4. Result: 260 normal rows + 12 split from 10 multi-product rows = 272 total rows

**After 1NF:** Every row represents exactly one product on one order. Still has redundancy.

### Migration 0003: Second Normal Form (2NF)

**Rule:** No partial dependencies. Every non-key column must depend on the ENTIRE primary key, not just part of it.

**Breaking columns in flat_sales_1nf:**
- The natural key is `(org_id, order_ref, product_name)` for unique identification
- Order header data (`order_date`, `customer_name`, `customer_email`, `customer_city`) depends only on `order_ref`, not the full key
- This is a partial dependency

**What 0003 does:**
1. Creates `staging.orders_2nf` with order headers (one row per order):
   - Primary key: `(org_id, order_id)`
   - Unique: `(org_id, order_ref)`
   - Columns: order_ref, order_date, customer info
2. Creates `staging.order_lines_2nf` with line items (one row per product per order):
   - Primary key: `(org_id, order_id, line_number)`
   - Foreign key: references orders_2nf
   - Columns: product_name, category, unit_price, quantity, line_total
3. Separates the 272 rows into 260 orders + 272 order lines

**After 2NF:** Order headers stored once; line items reference them. Customer data still repeats.

### Migration 0004: Third Normal Form (3NF)

**Rule:** No transitive dependencies. Non-key columns must depend on the key, not on other non-key columns.

**Breaking columns in orders_2nf:**
- `customer_city` depends on `customer_email`, not on the order
- If Alice moves, we'd have to update many order rows (update anomaly)

**Breaking columns in order_lines_2nf:**
- `category` depends on `product_name`, not on the order line
- Product and category are entity attributes, not order attributes

**What 0004 does:**
1. Creates `public.categories` (3 categories):
   - Primary key: `(org_id, category_id)`
   - Unique: `(org_id, name)`
2. Creates `public.customers` (5 customers):
   - Primary key: `(org_id, customer_id)`
   - Unique: `(org_id, email)`
   - Each customer appears once with their latest city
3. Creates `public.products` (19 products):
   - Primary key: `(org_id, product_id)`
   - Foreign key: `(org_id, category_id)` references categories
   - Unique: `(org_id, name)`
4. Creates `public.orders` (260 orders):
   - Primary key: `(org_id, order_id)`
   - Foreign key: `(org_id, customer_id)` references customers
   - Unique: `(org_id, source_ref)` -- the original order_ref
5. Creates `public.order_items` (272 items):
   - Primary key: `(org_id, order_id, line_number)`
   - Foreign keys: references orders and products
   - **Important:** `unit_price` is intentionally a copy (see below)

**After 3NF:** Entities (customers, products, categories) exist independently. Orders reference them.

## The Three Data Anomalies

**1. Update Anomaly (Alice's city change):**
- In `staging.flat_sales`, Alice Johnson moved from Boston to Cambridge after day 100
- Flat data shows her with BOTH cities (depends on which order you look at)
- If we need to update her city, we must update many rows and risk inconsistency
- **3NF solution:** Alice appears once in `public.customers` with city = 'Cambridge' (most recent)

**2. Insertion Anomaly:**
- Cannot record a new product until someone orders it
- Cannot record a customer until they place an order
- **3NF solution:** Customers and products exist independently in their own tables

**3. Deletion Anomaly:**
- Deleting the last order for a product erases all knowledge of that product
- Deleting the last order for a customer erases that customer
- **3NF solution:** Deleting an order doesn't delete customers or products

**Verification in flat_sales:**
```sql
SELECT DISTINCT customer_name, customer_email, customer_city
FROM staging.flat_sales
WHERE customer_email = 'alice@example.com'
ORDER BY customer_city;

-- Returns TWO rows: Boston and Cambridge
```

**Verification in normalized:**
```sql
SELECT name, email, city
FROM public.customers
WHERE email = 'alice@example.com';

-- Returns ONE row: Cambridge (the most recent city)
```

## Why unit_price is Intentionally Copied

The `public.order_items` table stores `unit_price` even though `public.products` has `current_price`. This is **not** a violation of normalization. It's intentional:

**Reason:** Historical pricing integrity
- `products.current_price` = what the product costs NOW
- `order_items.unit_price` = what the product cost WHEN THE ORDER WAS PLACED
- Prices change over time. Orders are historical records and must reflect the price charged
- If a product's price increases, old orders must still show the old price

**Example:**
- 2024-01-01: Laptop costs $999.99, Alice orders it → order_items.unit_price = 999.99
- 2024-06-01: Laptop price increases to $1,099.99 → products.current_price = 1099.99
- Alice's order from January still shows $999.99 (what she actually paid)

This is a **denormalization by design** for auditability and regulatory compliance.

## Multi-Tenancy and Tenant Isolation

**Design:** Shared tables with row-level scoping (Book Lesson 19.7)

**Every table includes org_id:**
- Part of every primary key: `(org_id, entity_id)`
- Part of every foreign key: `(org_id, related_id)`
- Indexed on every table: `CREATE INDEX ON table(org_id)`

**Why org_id is TEXT:**
Better Auth's organization plugin generates 32-character string IDs like:
```
3fEYXhHzvYY8qWmIJyOyj0A1YhrIfTpV
```
Not UUIDs. So `org_id TEXT NOT NULL` throughout.

**Isolation guarantees:**
1. All queries filter by `org_id = $1` with bound parameters
2. The `org_id` comes from the verified auth token (identity.orgId), never tool input
3. SalesStore is constructed with one org_id per request and cannot access others
4. Foreign keys enforce `(org_id, id)` pairs, preventing cross-tenant references
5. Indexes start with org_id for query performance

**Example query pattern:**
```sql
SELECT p.name, SUM(oi.quantity) as total_sold
FROM public.products p
JOIN public.order_items oi
  ON p.org_id = oi.org_id AND p.product_id = oi.product_id
WHERE p.org_id = $1  -- Bound from identity, never tool input
GROUP BY p.product_id, p.name;
```

## Entity Relationship Diagram

```mermaid
erDiagram
    categories ||--o{ products : "categorizes"
    customers ||--o{ orders : "places"
    orders ||--o{ order_items : "contains"
    products ||--o{ order_items : "appears_in"

    categories {
        TEXT org_id PK
        UUID category_id PK
        TEXT name UK
        TIMESTAMPTZ created_at
    }

    customers {
        TEXT org_id PK
        UUID customer_id PK
        TEXT name
        TEXT email UK
        TEXT city
        TIMESTAMPTZ created_at
    }

    products {
        TEXT org_id PK
        UUID product_id PK
        UUID category_id FK
        TEXT name UK
        DECIMAL current_price
        TIMESTAMPTZ created_at
    }

    orders {
        TEXT org_id PK
        UUID order_id PK
        UUID customer_id FK
        DATE order_date
        TEXT source_ref UK
        TIMESTAMPTZ created_at
    }

    order_items {
        TEXT org_id PK
        UUID order_id PK,FK
        INTEGER line_number PK
        UUID product_id FK
        INTEGER quantity
        DECIMAL unit_price
        DECIMAL line_total GENERATED
    }
```

**Key relationships:**
- Each product belongs to one category
- Each order is placed by one customer
- Each order contains multiple order items
- Each order item references one product
- All foreign keys are composite: `(org_id, related_id)`

## Migration 0005: Second Demo Organization

Adds a second demo organization for tenant isolation testing:
- Org 2: `00000000000000000000000000000002`
- 25 orders, 30 items (20 normal + 10 from 5 multi-product rows)
- Different customers: Frank, Grace, Henry, Iris, Jack
- Total revenue: $5,499.55

Org 2 follows the same transformation path: flat_sales → 1NF → 2NF → public tables.

## Verification Numbers

After running `npm run migrate`, verify these counts:

**Organization 1** (`00000000000000000000000000000001`):
```sql
SELECT COUNT(*) FROM public.orders WHERE org_id = '00000000000000000000000000000001';
-- Expected: 260

SELECT COUNT(*), SUM(line_total)
FROM public.order_items WHERE org_id = '00000000000000000000000000000001';
-- Expected: 272 rows, sum = 76471.70
```

**Organization 2** (`00000000000000000000000000000002`):
```sql
SELECT COUNT(*) FROM public.orders WHERE org_id = '00000000000000000000000000000002';
-- Expected: 25

SELECT COUNT(*), SUM(line_total)
FROM public.order_items WHERE org_id = '00000000000000000000000000000002';
-- Expected: 30 rows, sum = 5499.55
```

**Cross-tenant isolation check:**
```sql
-- Should return 0 (no leaks)
SELECT COUNT(*) FROM public.orders
WHERE org_id = '00000000000000000000000000000001'
  AND order_id IN (
    SELECT order_id FROM public.order_items
    WHERE org_id = '00000000000000000000000000000002'
  );
```

## Tools Implementation

**Four read-only MCP tools:**
1. `describe_schema` - Lists all columns in public and staging schemas (hides _migrations)
2. `answer_business_question` - 10 predefined analytics queries (customer_count, top_products, etc.)
3. `compare_designs` - Shows normalization benefits (customer_city_consistency, etc.)
4. `list_company_members` - Admin-only member listing

All tools:
- Use bound parameters (neon SQL template literals)
- Hard LIMIT cap of 1000 rows
- Marked with `readOnlyHint: true`
- Scoped to the authenticated org_id (from Better Auth token)
- Never accept org_id as tool input

**Live server URL:** `https://learn-mcp-step-05.learn-mcp-step01.workers.dev/mcp`
