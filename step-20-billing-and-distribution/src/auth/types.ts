// The few Better Auth calls this app makes outside the library's own routes, as small
// structural types. Plugin endpoints (like createOrganization) are added to the auth object
// by the plugins, but the auth options below refer to `auth` before it exists, so a plain
// inferred type would be circular. These types say exactly what we use and nothing more.

export interface WhereClause {
  field: string;
  value: unknown;
  operator?: "in" | "eq";
}

export interface AdapterLike {
  findOne<T>(args: { model: string; where: WhereClause[] }): Promise<T | null>;
  findMany<T>(args: { model: string; where?: WhereClause[]; limit?: number }): Promise<T[]>;
  create<T = unknown>(args: { model: string; data: Record<string, unknown> }): Promise<T>;
  update<T = unknown>(args: { model: string; where: WhereClause[]; update: Record<string, unknown> }): Promise<T | null>;
  deleteMany(args: { model: string; where: WhereClause[] }): Promise<number>;
}

export interface AuthLike {
  $context: Promise<{ adapter: AdapterLike }>;
  api: {
    createOrganization(args: { body: { name: string; slug: string; userId: string } }): Promise<{ id: string } | null>;
    listOrganizations(args: { headers: Headers }): Promise<{ id: string }[]>;
    // Used by the browser upgrade page to identify the signed-in caller from Better Auth's
    // session cookie. Optional because small test doubles do not implement it.
    getSession?(args: { headers: Headers }): Promise<{
      user: { id: string };
      session: { activeOrganizationId?: string | null };
    } | null>;
  };
}
