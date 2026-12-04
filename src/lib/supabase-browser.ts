import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { DB_SCHEMA, backend } from "@/lib/backend";
import type { Database } from "@/lib/database.types";

export type PortalClient = SupabaseClient<Database>;

let client: PortalClient | null = null;

/** The portal's connection, carrying the signed-in staff member's session (kept in this browser). Null until the backend is configured. */
export function portalClient(): PortalClient | null {
  if (!backend) return null;
  // The types describe the tables under the name "public"; in a shared project the same tables sit in DB_SCHEMA.
  client ??= createClient<Database>(backend.url, backend.key, { db: { schema: DB_SCHEMA as "public" } });
  return client;
}
