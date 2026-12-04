// Where the intake form and the staff portal keep their data: a Supabase project (docs/BACKEND.md).
// Both values are public by design. They ship to the browser, and the database's own access rules
// (supabase/migrations) decide what a visitor or a staff member can do with them.

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
// The Vercel–Supabase integration names the key either way, depending on the project's age.
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

/** Null until both values are set: the form then works as before (email only) and the portal says so. */
export const backend: { url: string; key: string } | null = url && key ? { url, key } : null;

// In a project shared with other sites, everything of this site goes under one name: its tables and functions
// in a schema of that name rather than "public", its storage buckets prefixed with it
// (supabase/tools/shared-install.mjs writes that SQL). Unset in a project of its own.
const namespace = process.env.NEXT_PUBLIC_SUPABASE_SCHEMA || "public";

/** The Postgres schema that holds this site's tables and functions. */
export const DB_SCHEMA = namespace;

const bucketPrefix = namespace === "public" ? "" : `${namespace}-`;
export const INQUIRY_FILES_BUCKET = `${bucketPrefix}inquiry-files`;
export const PIECE_MEDIA_BUCKET = `${bucketPrefix}piece-media`;

/** Largest video or photo the portal accepts. Keep equal to the piece-media bucket's limit (50 MB on Supabase's Free plan). */
export const MAX_MEDIA_BYTES = (Number(process.env.NEXT_PUBLIC_MAX_MEDIA_MB) || 50) * 1024 * 1024;
