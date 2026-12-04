import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { backend } from "@/lib/backend";
import type { Database } from "@/lib/database.types";

export type PortalClient = SupabaseClient<Database>;

let client: PortalClient | null = null;

/** The portal's connection, carrying the signed-in staff member's session (kept in this browser). Null until the backend is configured. */
export function portalClient(): PortalClient | null {
  if (!backend) return null;
  client ??= createClient<Database>(backend.url, backend.key);
  return client;
}
