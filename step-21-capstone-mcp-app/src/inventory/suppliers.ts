import type { Client } from "pg";
import { forTenant, type TenantContext } from "../db/tenant";
import { decodeCursor, encodeCursor } from "./cursor";
import type { Supplier } from "./schemas";
import { InventoryError, likePattern, newId, pgConstraint, pgErrorCode } from "./util";

type SupplierRow = {
  id: string;
  name: string;
  contact_email: string | null;
  contact_phone: string | null;
  lead_time_days: number;
  payment_terms: string | null;
  notes: string | null;
  product_count: number;
};

const SUPPLIER_SELECT = `
  SELECT s.id, s.name, s.contact_email, s.contact_phone, s.lead_time_days,
         s.payment_terms, s.notes, COALESCE(pc.product_count, 0)::int AS product_count
  FROM public.suppliers s
  LEFT JOIN (
    SELECT supplier_id, COUNT(*)::int AS product_count
    FROM public.products
    WHERE org_id = $1
    GROUP BY supplier_id
  ) pc ON pc.supplier_id = s.id
`;

function supplierRowToModel(row: SupplierRow): Supplier {
  return {
    id: row.id,
    name: row.name,
    contact_email: row.contact_email,
    contact_phone: row.contact_phone,
    lead_time_days: Number(row.lead_time_days),
    payment_terms: row.payment_terms,
    notes: row.notes,
    product_count: Number(row.product_count),
  };
}

async function selectSupplier(
  client: Client,
  orgId: string,
  supplierId: string,
): Promise<Supplier | null> {
  const result = await client.query<SupplierRow>(
    `${SUPPLIER_SELECT}
     WHERE s.org_id = $1 AND s.id = $2
     LIMIT 1`,
    [orgId, supplierId],
  );
  const row = result.rows[0];
  return row ? supplierRowToModel(row) : null;
}

export interface SupplierPage {
  suppliers: Supplier[];
  nextCursor: string | null;
}

export async function listSuppliers(
  ctx: TenantContext,
  options: { query?: string; cursor?: string; limit: number },
): Promise<SupplierPage> {
  const cursor = decodeCursor(options.cursor, ["name", "id"]);
  return forTenant(ctx, async (client) => {
    const pattern = options.query ? likePattern(options.query) : null;
    const result = await client.query<SupplierRow>(
      `${SUPPLIER_SELECT}
       WHERE s.org_id = $1
         AND ($2::text IS NULL OR (
           s.name ILIKE $2 ESCAPE '\\'
           OR COALESCE(s.contact_email, '') ILIKE $2 ESCAPE '\\'
           OR COALESCE(s.payment_terms, '') ILIKE $2 ESCAPE '\\'
         ))
         AND ($3::text IS NULL OR (s.name, s.id) > ($3::text, $4::text))
       ORDER BY s.name, s.id
       LIMIT $5`,
      [
        ctx.orgId,
        pattern,
        cursor?.name ?? null,
        cursor?.id ?? null,
        options.limit + 1,
      ],
    );
    const hasMore = result.rows.length > options.limit;
    const rows = hasMore ? result.rows.slice(0, options.limit) : result.rows;
    const last = rows[rows.length - 1];
    return {
      suppliers: rows.map(supplierRowToModel),
      nextCursor: hasMore && last ? encodeCursor({ name: last.name, id: last.id }) : null,
    };
  });
}

export interface CreateSupplierInput {
  name: string;
  contactEmail?: string | null;
  contactPhone?: string | null;
  leadTimeDays: number;
  paymentTerms?: string | null;
  notes?: string | null;
}

export async function createSupplier(
  ctx: TenantContext,
  input: CreateSupplierInput,
): Promise<Supplier> {
  return forTenant(ctx, async (client) => {
    const id = newId("sup");
    try {
      await client.query(
        `INSERT INTO public.suppliers
           (org_id, id, name, contact_email, contact_phone, lead_time_days, payment_terms, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          ctx.orgId,
          id,
          input.name,
          input.contactEmail ?? null,
          input.contactPhone ?? null,
          input.leadTimeDays,
          input.paymentTerms ?? null,
          input.notes ?? null,
        ],
      );
    } catch (error) {
      if (pgErrorCode(error) === "23505" && pgConstraint(error) === "suppliers_org_name_key") {
        throw new InventoryError(
          "duplicate_supplier",
          "A supplier with that name already exists in this company.",
        );
      }
      throw error;
    }
    const created = await selectSupplier(client, ctx.orgId, id);
    if (!created) throw new Error("Created supplier could not be read back");
    return created;
  });
}

export interface UpdateSupplierPatch {
  name?: string;
  contactEmail?: string | null;
  contactPhone?: string | null;
  leadTimeDays?: number;
  paymentTerms?: string | null;
  notes?: string | null;
}

export async function updateSupplier(
  ctx: TenantContext,
  supplierId: string,
  patch: UpdateSupplierPatch,
): Promise<Supplier | null> {
  return forTenant(ctx, async (client) => {
    const sets: string[] = [];
    const values: unknown[] = [ctx.orgId, supplierId];
    const set = (column: string, value: unknown) => {
      values.push(value);
      sets.push(`${column} = $${values.length}`);
    };
    if (patch.name !== undefined) set("name", patch.name);
    if (patch.contactEmail !== undefined) set("contact_email", patch.contactEmail);
    if (patch.contactPhone !== undefined) set("contact_phone", patch.contactPhone);
    if (patch.leadTimeDays !== undefined) set("lead_time_days", patch.leadTimeDays);
    if (patch.paymentTerms !== undefined) set("payment_terms", patch.paymentTerms);
    if (patch.notes !== undefined) set("notes", patch.notes);
    sets.push("updated_at = now()");

    try {
      const result = await client.query(
        `UPDATE public.suppliers
         SET ${sets.join(", ")}
         WHERE org_id = $1 AND id = $2`,
        values,
      );
      if (result.rowCount === 0) return null;
    } catch (error) {
      if (pgErrorCode(error) === "23505" && pgConstraint(error) === "suppliers_org_name_key") {
        throw new InventoryError(
          "duplicate_supplier",
          "A supplier with that name already exists in this company.",
        );
      }
      throw error;
    }
    return selectSupplier(client, ctx.orgId, supplierId);
  });
}
