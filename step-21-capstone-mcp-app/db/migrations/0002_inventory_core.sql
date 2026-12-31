-- Stockroom Inventory core business tables: suppliers, products, stock movements and
-- purchase orders, plus the durable purchase-order timeline.
--
-- Every table carries org_id NOT NULL and has row-level security enabled and forced.
-- Primary keys are composite (org_id, id), and every foreign key includes org_id, so a
-- row in one company can never reference a row in another company even before RLS runs.

create table public.suppliers (
  org_id text not null,
  id text not null,
  name text not null check (char_length(name) between 1 and 200),
  contact_email text check (contact_email is null or char_length(contact_email) <= 320),
  contact_phone text check (contact_phone is null or char_length(contact_phone) <= 40),
  lead_time_days integer not null default 5 check (lead_time_days between 0 and 365),
  payment_terms text check (payment_terms is null or char_length(payment_terms) <= 80),
  notes text check (notes is null or char_length(notes) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, id),
  constraint suppliers_org_name_key unique (org_id, name)
);

create index suppliers_org_name_idx on public.suppliers (org_id, name, id);

create table public.products (
  org_id text not null,
  id text not null,
  sku text not null check (sku ~ '^[A-Za-z0-9._-]{1,64}$'),
  name text not null check (char_length(name) between 1 and 200),
  description text check (description is null or char_length(description) <= 1000),
  unit text not null default 'each' check (char_length(unit) between 1 and 32),
  unit_cost numeric(12, 2) not null check (unit_cost >= 0),
  reorder_point integer not null default 0 check (reorder_point >= 0),
  reorder_quantity integer not null default 1 check (reorder_quantity > 0),
  supplier_id text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, id),
  constraint products_org_sku_key unique (org_id, sku),
  constraint products_supplier_fk foreign key (org_id, supplier_id)
    references public.suppliers (org_id, id)
);

create index products_org_supplier_idx on public.products (org_id, supplier_id);
create index products_org_active_idx on public.products (org_id, active);

create table public.purchase_orders (
  org_id text not null,
  id text not null,
  po_number text not null check (po_number ~ '^[A-Za-z0-9._-]{1,32}$'),
  supplier_id text not null,
  status text not null default 'draft'
    check (status in (
      'draft', 'pending_approval', 'approved', 'sent',
      'partially_received', 'received', 'cancelled'
    )),
  requested_by text not null,
  approved_by text,
  approved_at timestamptz,
  sent_at timestamptz,
  expected_delivery_date date,
  workflow_instance_id text,
  notes text check (notes is null or char_length(notes) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, id),
  constraint purchase_orders_org_po_number_key unique (org_id, po_number),
  constraint purchase_orders_supplier_fk foreign key (org_id, supplier_id)
    references public.suppliers (org_id, id)
);

create index purchase_orders_org_status_idx on public.purchase_orders (org_id, status);
create index purchase_orders_org_supplier_idx on public.purchase_orders (org_id, supplier_id);
create index purchase_orders_org_created_idx
  on public.purchase_orders (org_id, created_at desc, id desc);

create table public.purchase_order_items (
  org_id text not null,
  po_id text not null,
  line_no integer not null check (line_no > 0),
  product_id text not null,
  quantity integer not null check (quantity > 0),
  unit_cost numeric(12, 2) not null check (unit_cost >= 0),
  received_quantity integer not null default 0
    check (received_quantity >= 0 and received_quantity <= quantity),
  primary key (org_id, po_id, line_no),
  constraint purchase_order_items_po_fk foreign key (org_id, po_id)
    references public.purchase_orders (org_id, id) on delete cascade,
  constraint purchase_order_items_product_fk foreign key (org_id, product_id)
    references public.products (org_id, id)
);

create index purchase_order_items_org_product_idx
  on public.purchase_order_items (org_id, product_id);

-- The durable purchase-order timeline (used by the PO card and, later, the approval
-- Workflow reminders).
create table public.purchase_order_events (
  org_id text not null,
  id text not null,
  po_id text not null,
  seq integer not null check (seq > 0),
  type text not null
    check (type in (
      'submitted', 'approved', 'sent', 'reminder',
      'delivery_received', 'cancelled'
    )),
  detail text,
  created_at timestamptz not null default now(),
  primary key (org_id, id),
  constraint purchase_order_events_po_seq_key unique (org_id, po_id, seq),
  constraint purchase_order_events_po_fk foreign key (org_id, po_id)
    references public.purchase_orders (org_id, id) on delete cascade
);

create index purchase_order_events_org_po_idx
  on public.purchase_order_events (org_id, po_id, seq);

-- Stock is the sum of movements; there is no duplicated on-hand column.
create table public.stock_movements (
  org_id text not null,
  id text not null,
  product_id text not null,
  quantity_delta integer not null check (quantity_delta <> 0),
  reason text not null
    check (reason in ('receipt', 'sale', 'adjustment', 'return', 'count')),
  purchase_order_id text,
  note text check (note is null or char_length(note) <= 1000),
  created_by text not null,
  created_at timestamptz not null default now(),
  primary key (org_id, id),
  constraint stock_movements_product_fk foreign key (org_id, product_id)
    references public.products (org_id, id),
  constraint stock_movements_po_fk foreign key (org_id, purchase_order_id)
    references public.purchase_orders (org_id, id)
);

create index stock_movements_org_product_created_idx
  on public.stock_movements (org_id, product_id, created_at desc, id desc);
create index stock_movements_org_po_idx
  on public.stock_movements (org_id, purchase_order_id);

alter table public.suppliers enable row level security;
alter table public.suppliers force row level security;
create policy suppliers_tenant on public.suppliers
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

alter table public.products enable row level security;
alter table public.products force row level security;
create policy products_tenant on public.products
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

alter table public.stock_movements enable row level security;
alter table public.stock_movements force row level security;
create policy stock_movements_tenant on public.stock_movements
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

alter table public.purchase_orders enable row level security;
alter table public.purchase_orders force row level security;
create policy purchase_orders_tenant on public.purchase_orders
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

alter table public.purchase_order_items enable row level security;
alter table public.purchase_order_items force row level security;
create policy purchase_order_items_tenant on public.purchase_order_items
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

alter table public.purchase_order_events enable row level security;
alter table public.purchase_order_events force row level security;
create policy purchase_order_events_tenant on public.purchase_order_events
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));
