-- Two sample tenant companies for Stockroom Inventory:
--   org_brightline_supply  (Brightline Supply)
--   org_cedar_ridge        (Cedar Ridge)
--
-- Each gets 5 suppliers, 40 products, 10 purchase orders across the statuses, stock
-- movements for every product (with 5 low-stock items), and a purchase-order timeline.

insert into public.company_settings
  (org_id, currency, default_lead_time_days, low_stock_email, updated_at)
values
  ('org_brightline_supply', 'USD', 5, 'ops@brightline.example.com', now() - interval '45 days'),
  ('org_cedar_ridge', 'USD', 5, 'ops@cedarridge.example.com', now() - interval '45 days')
on conflict (org_id) do nothing;

insert into public.suppliers
  (org_id, id, name, contact_email, contact_phone, lead_time_days, payment_terms, notes, created_at, updated_at)
values
  ('org_brightline_supply', 'sup_bl_01', 'Meridian Office Supply Co.', 'orders@meridian.example.com', '+1-555-0101', 5, 'Net 30', 'Primary office and paper supplier.', now() - interval '44 days', now() - interval '40 days'),
  ('org_brightline_supply', 'sup_bl_02', 'Harbor Packaging Group', 'sales@harborpack.example.com', '+1-555-0102', 7, 'Net 30', 'Packaging and shipping materials.', now() - interval '44 days', now() - interval '39 days'),
  ('org_brightline_supply', 'sup_bl_03', 'CleanLine Janitorial', 'orders@cleanline.example.com', '+1-555-0103', 4, 'Net 15', 'Cleaning supplies and PPE.', now() - interval '44 days', now() - interval '38 days'),
  ('org_brightline_supply', 'sup_bl_04', 'SafeGuard Industrial', 'accounts@safeguard.example.com', '+1-555-0104', 6, 'Net 30', 'Safety equipment and tools.', now() - interval '44 days', now() - interval '37 days'),
  ('org_brightline_supply', 'sup_bl_05', 'Northstar Electronics', 'orders@northstar.example.com', '+1-555-0105', 8, 'Net 30', 'Cables, batteries and desk electronics.', now() - interval '44 days', now() - interval '36 days'),

  ('org_cedar_ridge', 'sup_cr_01', 'Cedar Grove Nursery Supply', 'orders@cedargrove.example.com', '+1-555-0201', 4, 'Net 30', 'Nursery and garden supplies.', now() - interval '44 days', now() - interval '40 days'),
  ('org_cedar_ridge', 'sup_cr_02', 'Ridgeline Outdoor Gear', 'sales@ridgeline.example.com', '+1-555-0202', 7, 'Net 30', 'Camping and outdoor equipment.', now() - interval '44 days', now() - interval '39 days'),
  ('org_cedar_ridge', 'sup_cr_03', 'Hearth & Timber Hardware', 'orders@hearthtimber.example.com', '+1-555-0203', 5, 'Net 30', 'Hardware, fasteners and tools.', now() - interval '44 days', now() - interval '38 days'),
  ('org_cedar_ridge', 'sup_cr_04', 'BlueSky Garden Products', 'accounts@blueskygarden.example.com', '+1-555-0204', 6, 'Net 15', 'Outdoor garden and patio goods.', now() - interval '44 days', now() - interval '37 days'),
  ('org_cedar_ridge', 'sup_cr_05', 'Summit Home Goods', 'orders@summithome.example.com', '+1-555-0205', 8, 'Net 30', 'Seasonal home and storage goods.', now() - interval '44 days', now() - interval '36 days');

with input(org_id, prefix, sku_prefix, sku_base, supplier_prefix, price_offset, names) as (
  values
    (
      'org_brightline_supply', 'bl', 'BL', 1000, 'sup_bl', 0::numeric,
      array[
        'Heavy-Duty Copy Paper Case',
        'Black Gel Pens (12-pack)',
        'Cardboard Storage Boxes (10-pack)',
        'Nitrile Exam Gloves (100-pack)',
        'Multi-Surface Cleaner (1 gal)',
        'Shipping Tape Rolls (6-pack)',
        'Thermal Label Rolls (4-pack)',
        'Bubble Wrap Roll',
        'Padded Mailers (25-pack)',
        'Binder Clips (12-pack)',
        'Stainless Steel Scissors',
        'Desktop Stapler',
        'Staples Box (5000)',
        'File Folders (50-pack)',
        'Three-Ring Binders (6-pack)',
        'Sticky Notes Cube',
        'Dry Erase Markers (12-pack)',
        'Whiteboard Cleaner Spray',
        'Trash Liners (100-pack)',
        'Paper Towel Rolls (12-pack)',
        'Hand Sanitizer Gel (6-pack)',
        'Disinfectant Wipes (6-pack)',
        'Safety Goggles',
        'Cut-Resistant Gloves',
        'Hi-Vis Safety Vest',
        'First Aid Kit',
        'Batteries AA (24-pack)',
        'Batteries AAA (24-pack)',
        'LED Flashlight',
        'Extension Cord 25 ft',
        'Packing Tape Dispenser',
        'Utility Knife',
        'Replacement Blades (10-pack)',
        'Stretch Wrap Roll',
        'Shipping Scale',
        'Inventory Tags (100-pack)',
        'Label Printer Ribbon',
        'Mouse Pad',
        'USB-C Cable 6 ft',
        'Keyboard and Mouse Set'
      ]::text[]
    ),
    (
      'org_cedar_ridge', 'cr', 'CR', 2000, 'sup_cr', 3.25::numeric,
      array[
        'Cedar Mulch Bag',
        'Potting Soil Bag',
        'Garden Gloves',
        'Pruning Shears',
        'Hand Trowel',
        'Garden Hose 50 ft',
        'Nozzle Sprayer',
        'Bird Feeder',
        'Wild Bird Seed Bag',
        'Patio Chair Cushion',
        'Charcoal Grill Cover',
        'Fire Pit Poker',
        'Outdoor String Lights',
        'Citronella Candle',
        'Camping Lantern',
        'Insulated Water Bottle',
        'Trail Mix Case',
        'First Aid Pouch',
        'Folding Camp Stool',
        'Sleeping Bag Liner',
        'Picnic Blanket',
        'Cooler Ice Pack',
        'Wood Stain Quart',
        'Paint Brush Set',
        'Sandpaper Sheets (10-pack)',
        'Wood Screws (100-pack)',
        'Deck Screws (100-pack)',
        'Door Mat',
        'Welcome Sign',
        'Planter Pot',
        'Trellis Panel',
        'Plant Food Bag',
        'Rain Gauge',
        'Downspout Extension',
        'Gutter Guard Pack',
        'Snow Shovel',
        'Ice Melt Bag',
        'Work Gloves',
        'Utility Cart',
        'Storage Tote'
      ]::text[]
    )
)
insert into public.products
  (org_id, id, sku, name, description, unit, unit_cost, reorder_point,
   reorder_quantity, supplier_id, active, created_at, updated_at)
select
  i.org_id,
  'prod_' || i.prefix || '_' || lpad(u.ord::text, 3, '0'),
  i.sku_prefix || '-' || (i.sku_base + u.ord)::text,
  u.name,
  'Stockroom item: ' || u.name || '.',
  (array['each', 'case', 'box', 'pack', 'roll', 'pair'])[1 + (((u.ord - 1) % 6)::int)],
  round((8 + ((u.ord * 37) % 140) + ((u.ord * 13) % 100) / 100.0 + i.price_offset)::numeric, 2),
  10 + ((u.ord * 7) % 25),
  10 + ((u.ord * 5) % 30),
  i.supplier_prefix || '_' || lpad((((u.ord - 1) % 5) + 1)::text, 2, '0'),
  true,
  now() - interval '44 days',
  now() - interval '30 days'
from input i
cross join lateral unnest(i.names) with ordinality as u(name, ord);

insert into public.purchase_orders
  (org_id, id, po_number, supplier_id, status, requested_by, approved_by,
   approved_at, sent_at, expected_delivery_date, notes, created_at, updated_at)
values
  ('org_brightline_supply', 'po_bl_01', 'PO-0001', 'sup_bl_01', 'received', 'user_bl_staff', 'user_bl_manager', now() - interval '18 days', now() - interval '17 days', current_date - 5, 'Monthly restock.', now() - interval '20 days', now() - interval '5 days'),
  ('org_brightline_supply', 'po_bl_02', 'PO-0002', 'sup_bl_02', 'partially_received', 'user_bl_staff', 'user_bl_manager', now() - interval '8 days', now() - interval '7 days', current_date + 1, 'Packaging restock; second line arrived short.', now() - interval '9 days', now() - interval '1 day'),
  ('org_brightline_supply', 'po_bl_03', 'PO-0003', 'sup_bl_03', 'sent', 'user_bl_staff', 'user_bl_manager', now() - interval '3 days', now() - interval '2 days', current_date + 4, 'Urgent cleaning supplies.', now() - interval '4 days', now() - interval '2 days'),
  ('org_brightline_supply', 'po_bl_04', 'PO-0004', 'sup_bl_04', 'approved', 'user_bl_staff', 'user_bl_manager', now() - interval '1 day', null, current_date + 6, 'Safety equipment replenishment.', now() - interval '2 days', now() - interval '1 day'),
  ('org_brightline_supply', 'po_bl_05', 'PO-0005', 'sup_bl_05', 'pending_approval', 'user_bl_staff', null, null, null, current_date + 7, 'Desk electronics order.', now() - interval '1 day', now() - interval '1 day'),
  ('org_brightline_supply', 'po_bl_06', 'PO-0006', 'sup_bl_01', 'draft', 'user_bl_staff', null, null, null, current_date + 5, null, now() - interval '6 hours', now() - interval '6 hours'),
  ('org_brightline_supply', 'po_bl_07', 'PO-0007', 'sup_bl_02', 'cancelled', 'user_bl_staff', null, null, null, current_date + 7, 'Duplicate request.', now() - interval '12 days', now() - interval '11 days'),
  ('org_brightline_supply', 'po_bl_08', 'PO-0008', 'sup_bl_03', 'sent', 'user_bl_staff', 'user_bl_manager', now() - interval '10 days', now() - interval '9 days', current_date - 2, 'Overdue cleaning supplies.', now() - interval '11 days', now() - interval '9 days'),
  ('org_brightline_supply', 'po_bl_09', 'PO-0009', 'sup_bl_04', 'pending_approval', 'user_bl_staff', null, null, null, current_date + 6, null, now() - interval '2 days', now() - interval '2 days'),
  ('org_brightline_supply', 'po_bl_10', 'PO-0010', 'sup_bl_05', 'received', 'user_bl_staff', 'user_bl_manager', now() - interval '25 days', now() - interval '24 days', current_date - 15, 'Quarterly electronics stock.', now() - interval '26 days', now() - interval '15 days'),

  ('org_cedar_ridge', 'po_cr_01', 'PO-0001', 'sup_cr_01', 'received', 'user_cr_staff', 'user_cr_manager', now() - interval '18 days', now() - interval '17 days', current_date - 5, 'Spring nursery stock.', now() - interval '20 days', now() - interval '5 days'),
  ('org_cedar_ridge', 'po_cr_02', 'PO-0002', 'sup_cr_02', 'partially_received', 'user_cr_staff', 'user_cr_manager', now() - interval '8 days', now() - interval '7 days', current_date + 1, 'Camping gear restock; one line short.', now() - interval '9 days', now() - interval '1 day'),
  ('org_cedar_ridge', 'po_cr_03', 'PO-0003', 'sup_cr_03', 'sent', 'user_cr_staff', 'user_cr_manager', now() - interval '3 days', now() - interval '2 days', current_date + 4, 'Hardware restock.', now() - interval '4 days', now() - interval '2 days'),
  ('org_cedar_ridge', 'po_cr_04', 'PO-0004', 'sup_cr_04', 'approved', 'user_cr_staff', 'user_cr_manager', now() - interval '1 day', null, current_date + 6, 'Patio season preparation.', now() - interval '2 days', now() - interval '1 day'),
  ('org_cedar_ridge', 'po_cr_05', 'PO-0005', 'sup_cr_05', 'pending_approval', 'user_cr_staff', null, null, null, current_date + 7, 'Storage goods order.', now() - interval '1 day', now() - interval '1 day'),
  ('org_cedar_ridge', 'po_cr_06', 'PO-0006', 'sup_cr_01', 'draft', 'user_cr_staff', null, null, null, current_date + 5, null, now() - interval '6 hours', now() - interval '6 hours'),
  ('org_cedar_ridge', 'po_cr_07', 'PO-0007', 'sup_cr_02', 'cancelled', 'user_cr_staff', null, null, null, current_date + 7, 'Duplicate request.', now() - interval '12 days', now() - interval '11 days'),
  ('org_cedar_ridge', 'po_cr_08', 'PO-0008', 'sup_cr_03', 'sent', 'user_cr_staff', 'user_cr_manager', now() - interval '10 days', now() - interval '9 days', current_date - 2, 'Overdue hardware order.', now() - interval '11 days', now() - interval '9 days'),
  ('org_cedar_ridge', 'po_cr_09', 'PO-0009', 'sup_cr_04', 'pending_approval', 'user_cr_staff', null, null, null, current_date + 6, null, now() - interval '2 days', now() - interval '2 days'),
  ('org_cedar_ridge', 'po_cr_10', 'PO-0010', 'sup_cr_05', 'received', 'user_cr_staff', 'user_cr_manager', now() - interval '25 days', now() - interval '24 days', current_date - 15, 'Seasonal home goods stock.', now() - interval '26 days', now() - interval '15 days');

with lines(org_id, po_id, line_no, product_id, quantity, received_quantity) as (
  values
    ('org_brightline_supply', 'po_bl_01', 1, 'prod_bl_001', 20, 20),
    ('org_brightline_supply', 'po_bl_01', 2, 'prod_bl_006', 10, 10),
    ('org_brightline_supply', 'po_bl_02', 1, 'prod_bl_002', 15, 15),
    ('org_brightline_supply', 'po_bl_02', 2, 'prod_bl_007', 12, 5),
    ('org_brightline_supply', 'po_bl_03', 1, 'prod_bl_008', 25, 0),
    ('org_brightline_supply', 'po_bl_04', 1, 'prod_bl_004', 30, 0),
    ('org_brightline_supply', 'po_bl_04', 2, 'prod_bl_014', 10, 0),
    ('org_brightline_supply', 'po_bl_05', 1, 'prod_bl_005', 8, 0),
    ('org_brightline_supply', 'po_bl_06', 1, 'prod_bl_011', 12, 0),
    ('org_brightline_supply', 'po_bl_06', 2, 'prod_bl_016', 6, 0),
    ('org_brightline_supply', 'po_bl_07', 1, 'prod_bl_012', 4, 0),
    ('org_brightline_supply', 'po_bl_08', 1, 'prod_bl_013', 18, 0),
    ('org_brightline_supply', 'po_bl_08', 2, 'prod_bl_018', 9, 0),
    ('org_brightline_supply', 'po_bl_09', 1, 'prod_bl_019', 7, 0),
    ('org_brightline_supply', 'po_bl_10', 1, 'prod_bl_010', 20, 20),
    ('org_brightline_supply', 'po_bl_10', 2, 'prod_bl_015', 15, 15),
    ('org_brightline_supply', 'po_bl_10', 3, 'prod_bl_020', 5, 5),

    ('org_cedar_ridge', 'po_cr_01', 1, 'prod_cr_001', 20, 20),
    ('org_cedar_ridge', 'po_cr_01', 2, 'prod_cr_006', 10, 10),
    ('org_cedar_ridge', 'po_cr_02', 1, 'prod_cr_002', 15, 15),
    ('org_cedar_ridge', 'po_cr_02', 2, 'prod_cr_007', 12, 5),
    ('org_cedar_ridge', 'po_cr_03', 1, 'prod_cr_008', 25, 0),
    ('org_cedar_ridge', 'po_cr_04', 1, 'prod_cr_004', 30, 0),
    ('org_cedar_ridge', 'po_cr_04', 2, 'prod_cr_014', 10, 0),
    ('org_cedar_ridge', 'po_cr_05', 1, 'prod_cr_005', 8, 0),
    ('org_cedar_ridge', 'po_cr_06', 1, 'prod_cr_011', 12, 0),
    ('org_cedar_ridge', 'po_cr_06', 2, 'prod_cr_016', 6, 0),
    ('org_cedar_ridge', 'po_cr_07', 1, 'prod_cr_012', 4, 0),
    ('org_cedar_ridge', 'po_cr_08', 1, 'prod_cr_013', 18, 0),
    ('org_cedar_ridge', 'po_cr_08', 2, 'prod_cr_018', 9, 0),
    ('org_cedar_ridge', 'po_cr_09', 1, 'prod_cr_019', 7, 0),
    ('org_cedar_ridge', 'po_cr_10', 1, 'prod_cr_010', 20, 20),
    ('org_cedar_ridge', 'po_cr_10', 2, 'prod_cr_015', 15, 15),
    ('org_cedar_ridge', 'po_cr_10', 3, 'prod_cr_020', 5, 5)
)
insert into public.purchase_order_items
  (org_id, po_id, line_no, product_id, quantity, unit_cost, received_quantity)
select l.org_id, l.po_id, l.line_no, l.product_id, l.quantity, p.unit_cost, l.received_quantity
from lines l
join public.products p on p.org_id = l.org_id and p.id = l.product_id;

-- Purchase-order timeline entries matching each seeded status.
insert into public.purchase_order_events (org_id, id, po_id, seq, type, detail, created_at)
select po.org_id, 'evt_' || po.id || '_1', po.id, 1, 'submitted',
  'Submitted for approval.', po.created_at + interval '1 hour'
from public.purchase_orders po
where po.status in ('pending_approval', 'approved', 'sent', 'partially_received', 'received');

insert into public.purchase_order_events (org_id, id, po_id, seq, type, detail, created_at)
select po.org_id, 'evt_' || po.id || '_2', po.id, 2, 'approved',
  'Approved by a manager.', po.approved_at
from public.purchase_orders po
where po.status in ('approved', 'sent', 'partially_received', 'received');

insert into public.purchase_order_events (org_id, id, po_id, seq, type, detail, created_at)
select po.org_id, 'evt_' || po.id || '_3', po.id, 3, 'sent',
  'Purchase order sent to the supplier.', po.sent_at
from public.purchase_orders po
where po.status in ('sent', 'partially_received', 'received');

insert into public.purchase_order_events (org_id, id, po_id, seq, type, detail, created_at)
select po.org_id, 'evt_' || po.id || '_4', po.id, 4, 'delivery_received',
  case when po.status = 'received' then 'All lines received.' else 'Partial delivery received.' end,
  po.updated_at
from public.purchase_orders po
where po.status in ('partially_received', 'received');

insert into public.purchase_order_events (org_id, id, po_id, seq, type, detail, created_at)
select po.org_id, 'evt_' || po.id || '_1', po.id, 1, 'cancelled',
  'Cancelled before approval.', po.updated_at
from public.purchase_orders po
where po.status = 'cancelled';

-- Opening stock count for every product. Five products per company (rows 3, 9, 17,
-- 26 and 34) start below their reorder point so low-stock and reorder views have data.
insert into public.stock_movements
  (org_id, id, product_id, quantity_delta, reason, note, created_by, created_at)
select
  p.org_id,
  'mv_' || substr(p.id, 6),
  p.id,
  case
    when p.rn in (3, 9, 17, 26, 34) then greatest(p.reorder_point - 2, 1)
    else p.reorder_point + 20 + (p.rn * 2)
  end,
  'count',
  'Opening stock count.',
  case when p.org_id = 'org_brightline_supply' then 'user_bl_manager' else 'user_cr_manager' end,
  now() - interval '30 days'
from (
  select
    products.*,
    row_number() over (partition by org_id order by id) as rn
  from public.products
) p;

-- Receipt movements for the seeded received and partially received purchase orders.
insert into public.stock_movements
  (org_id, id, product_id, quantity_delta, reason, purchase_order_id, note, created_by, created_at)
select
  poi.org_id,
  'mv_' || poi.po_id || '_' || poi.line_no::text,
  poi.product_id,
  poi.received_quantity,
  'receipt',
  poi.po_id,
  'Received on ' || po.po_number || '.',
  po.requested_by,
  coalesce(po.sent_at, po.created_at) + interval '2 days'
from public.purchase_order_items poi
join public.purchase_orders po on po.org_id = poi.org_id and po.id = poi.po_id
where poi.received_quantity > 0;
