// A stand-in for the few Supabase endpoints the website calls, so the browser flows in
// portal-flows.mjs can run without a Supabase project: sign-in, the three tables, the submit_inquiry
// and is_staff functions, and storage (plain, signed-link and resumable TUS uploads).
//
// It keeps everything in memory and applies the same access rules in spirit (public: submit and attach
// only; staff: everything; other signed-in users: nothing). It is NOT the authority on those rules:
// supabase/tests/access.sql checks the real ones against Postgres. Run the same flows against a real
// project before trusting a change to how the site talks to Supabase.
//
// Usage: node scripts/qa/supabase-stub.mjs      (port 54321, or STUB_PORT)
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";

const port = Number(process.env.STUB_PORT ?? 54321);
const origin = `http://localhost:${port}`;
const MB = 1024 * 1024;

export const STUB_KEY = "sb_publishable_stub";
export const STAFF = { email: "clark@example.test", password: "cast-stone-staff" };
export const STRANGER = { email: "stranger@example.test", password: "cast-stone-guest" };

const users = [
  { id: randomUUID(), ...STAFF, staff: true },
  { id: randomUUID(), ...STRANGER, staff: false },
];
const tables = { inquiries: [], pieces: [], piece_media: [] };
// The site may be built for a project shared with other sites: tables under a schema of its own, buckets
// prefixed with the same name (NEXT_PUBLIC_SUPABASE_SCHEMA, src/lib/backend.ts). The stand-in then insists on both.
const SCHEMA = process.env.NEXT_PUBLIC_SUPABASE_SCHEMA || "public";
export const INQUIRY_BUCKET = `${SCHEMA === "public" ? "" : `${SCHEMA}-`}inquiry-files`;
export const MEDIA_BUCKET = `${SCHEMA === "public" ? "" : `${SCHEMA}-`}piece-media`;
const buckets = {
  [INQUIRY_BUCKET]: { limit: 15 * MB, types: ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf"] },
  [MEDIA_BUCKET]: { limit: 50 * MB, types: ["video/mp4", "video/quicktime", "video/webm", "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"] },
};
const objects = new Map(); // "bucket/name" -> { bytes, type, created }
const resumable = new Map(); // id -> { bucket, name, type, length, chunks, offset }
let refuseResumable = 0; // test hook: how many resumable requests to refuse outright
let resumableRequests = 0;

// ------------------------------------------------------------------ helpers

const b64url = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const tokenFor = (user) => `${b64url({ alg: "none", typ: "JWT" })}.${b64url({ sub: user.id, email: user.email, role: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 })}.stub`;

function callerOf(request) {
  const token = (request.headers.authorization ?? "").replace(/^Bearer /i, "");
  if (!token || token === STUB_KEY) return null;
  try {
    const claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
    return users.find((user) => user.id === claims.sub) ?? null;
  } catch {
    return null;
  }
}

const session = (user) => ({
  access_token: tokenFor(user),
  token_type: "bearer",
  expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  refresh_token: `refresh-${user.id}`,
  user: publicUser(user),
});
const publicUser = (user) => ({
  id: user.id,
  aud: "authenticated",
  role: "authenticated",
  email: user.email,
  email_confirmed_at: "2026-01-01T00:00:00Z",
  phone: "",
  app_metadata: { provider: "email", providers: ["email"] },
  user_metadata: {},
  identities: [],
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
});

async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks);
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,HEAD,OPTIONS",
  "access-control-allow-headers": "*",
  "access-control-expose-headers": "Location, Upload-Offset, Upload-Length, Tus-Resumable, Content-Range, Content-Length, Accept-Ranges",
  "access-control-max-age": "600",
};

function send(response, status, body, headers = {}) {
  const payload = body === undefined ? "" : Buffer.isBuffer(body) ? body : JSON.stringify(body);
  response.writeHead(status, { ...CORS, ...(body !== undefined && !Buffer.isBuffer(body) ? { "content-type": "application/json" } : {}), ...headers });
  response.end(payload);
}

const storageError = (response, status, error, message) => send(response, status, { statusCode: String(status), error, message });

// ------------------------------------------------------------------ storage rules

function mayUpload(caller, bucket, name) {
  if (bucket === MEDIA_BUCKET) return !!caller?.staff;
  if (bucket !== INQUIRY_BUCKET) return false;
  const [folder, ...rest] = name.split("/");
  if (rest.length !== 1) return false;
  const inquiry = tables.inquiries.find((row) => row.upload_key === folder);
  const already = [...objects.keys()].filter((key) => key.startsWith(`${INQUIRY_BUCKET}/${folder}/`)).length;
  return !!inquiry && Date.now() - new Date(inquiry.created_at).getTime() < 30 * 60 * 1000 && already < 6;
}

function storeObject(response, caller, bucket, name, bytes, type) {
  const rules = buckets[bucket];
  if (!rules) return storageError(response, 404, "Bucket not found", "Bucket not found");
  if (!mayUpload(caller, bucket, name)) return storageError(response, 403, "Unauthorized", "new row violates row-level security policy");
  if (objects.has(`${bucket}/${name}`)) return storageError(response, 409, "Duplicate", "The resource already exists");
  if (bytes.length > rules.limit) return storageError(response, 413, "Payload too large", "The object exceeded the maximum allowed size");
  if (!rules.types.includes(type)) return storageError(response, 415, "invalid_mime_type", `mime type ${type} is not supported`);
  objects.set(`${bucket}/${name}`, { bytes, type, created: new Date().toISOString() });
  return send(response, 200, { Id: randomUUID(), Key: `${bucket}/${name}` });
}

// ------------------------------------------------------------------ tables

const now = () => new Date().toISOString();
const PIECE_DEFAULTS = { status: "draft", category: "", product_slug: "", width_in: null, height_in: null, depth_in: null, color: "", texture: "", location: "", notes: "" };

function selectRows(table, query) {
  let rows = [...tables[table]];
  for (const [column, condition] of query) {
    if (["select", "order", "limit", "offset"].includes(column)) continue;
    const [operator, ...rest] = condition.split(".");
    const value = rest.join(".");
    if (operator === "eq") rows = rows.filter((row) => String(row[column]) === value);
    else if (operator === "neq") rows = rows.filter((row) => String(row[column]) !== value);
    else throw new Error(`stub: unsupported filter ${column}=${condition}`);
  }
  const order = query.get("order");
  if (order) {
    const [column, direction] = order.split(".");
    rows.sort((a, b) => String(a[column]).localeCompare(String(b[column])) * (direction === "desc" ? -1 : 1));
  }
  if (query.get("limit")) rows = rows.slice(0, Number(query.get("limit")));
  if (table === "pieces" && (query.get("select") ?? "").includes("piece_media(")) {
    rows = rows.map((row) => ({ ...row, piece_media: tables.piece_media.filter((media) => media.piece_id === row.id) }));
  }
  return rows;
}

// ------------------------------------------------------------------ server

const server = createServer(async (request, response) => {
  const url = new URL(request.url, origin);
  const path = url.pathname;
  if (request.method === "OPTIONS") return send(response, 204);
  const caller = callerOf(request);

  try {
    // ---- test hooks
    if (path === "/__stub/state") {
      return send(response, 200, {
        inquiries: tables.inquiries,
        pieces: tables.pieces,
        piece_media: tables.piece_media,
        objects: [...objects].map(([key, value]) => ({ key, size: value.bytes.length, type: value.type })),
        resumableUploads: resumable.size,
        resumableRequests,
      });
    }
    if (path === "/__stub/refuse-resumable") {
      refuseResumable = Number(url.searchParams.get("times") ?? 1);
      return send(response, 200, { refuseResumable });
    }

    // ---- auth
    if (path === "/auth/v1/token") {
      const body = JSON.parse((await readBody(request)).toString() || "{}");
      const user =
        url.searchParams.get("grant_type") === "password"
          ? users.find((candidate) => candidate.email === String(body.email).toLowerCase() && candidate.password === body.password)
          : users.find((candidate) => `refresh-${candidate.id}` === body.refresh_token);
      if (!user) return send(response, 400, { code: 400, error_code: "invalid_credentials", msg: "Invalid login credentials" });
      return send(response, 200, session(user));
    }
    if (path === "/auth/v1/logout") return send(response, 204);
    if (path === "/auth/v1/user") return caller ? send(response, 200, publicUser(caller)) : send(response, 401, { msg: "not signed in" });

    // ---- the Data API serves one schema here; a request for another is refused the way PostgREST refuses it
    if (path.startsWith("/rest/v1/") && (request.headers["content-profile"] ?? request.headers["accept-profile"] ?? "public") !== SCHEMA) {
      return send(response, 406, { code: "PGRST106", message: `The schema must be one of the following: ${SCHEMA}` });
    }

    // ---- functions
    if (path === "/rest/v1/rpc/is_staff") return send(response, 200, !!caller?.staff);
    if (path === "/rest/v1/rpc/submit_inquiry") {
      const { inquiry } = JSON.parse((await readBody(request)).toString());
      if (!inquiry?.name || !inquiry?.email || !inquiry?.message) return send(response, 400, { code: "23514", message: "check constraint" });
      const row = {
        id: randomUUID(),
        created_at: now(),
        updated_at: now(),
        status: "new",
        name: inquiry.name,
        email: inquiry.email,
        phone: inquiry.phone ?? "",
        company: inquiry.company ?? "",
        role: inquiry.role ?? "",
        project_type: inquiry.projectType ?? "",
        product: inquiry.product ?? "",
        location: inquiry.location ?? "",
        timeline: inquiry.timeline ?? "",
        installation: inquiry.installation ?? "",
        firebox_width_in: inquiry.fireboxWidth ? Number(inquiry.fireboxWidth) : null,
        firebox_height_in: inquiry.fireboxHeight ? Number(inquiry.fireboxHeight) : null,
        message: inquiry.message,
        staff_notes: "",
        upload_key: randomUUID(),
      };
      tables.inquiries.push(row);
      return send(response, 200, { id: row.id, upload_key: row.upload_key });
    }

    // ---- tables (staff only; anyone else sees an empty table, as row-level security would show them)
    const table = /^\/rest\/v1\/(inquiries|pieces|piece_media)$/.exec(path)?.[1];
    if (table) {
      const wantsObject = (request.headers.accept ?? "").includes("vnd.pgrst.object");
      const wantsRows = (request.headers.prefer ?? "").includes("return=representation");
      const reply = (rows, status = 200) => {
        if (!wantsObject) return send(response, status, rows);
        return rows.length === 1 ? send(response, status, rows[0]) : send(response, 406, { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" });
      };
      if (request.method === "GET") return reply(caller?.staff ? selectRows(table, url.searchParams) : []);
      if (!caller?.staff) return send(response, 403, { code: "42501", message: "new row violates row-level security policy" });

      if (request.method === "POST") {
        const body = JSON.parse((await readBody(request)).toString());
        const created = (Array.isArray(body) ? body : [body]).map((input) => {
          if (table === "inquiries") throw new Error("stub: inquiries are created through submit_inquiry");
          if (table === "pieces") return { id: randomUUID(), created_at: now(), updated_at: now(), created_by: caller.id, ...PIECE_DEFAULTS, ...input };
          if (!String(input.storage_path).startsWith(`${input.piece_id}/`)) throw new Error("stub: media path outside the piece's folder");
          if (!objects.has(`${MEDIA_BUCKET}/${input.storage_path}`)) throw new Error(`stub: media row for a file that was never stored: ${input.storage_path}`);
          return { created_at: now(), ...input };
        });
        tables[table].push(...created);
        return wantsRows ? reply(created, 201) : send(response, 201);
      }
      if (request.method === "PATCH") {
        const change = JSON.parse((await readBody(request)).toString());
        if (table === "inquiries" && Object.keys(change).some((column) => !["status", "staff_notes"].includes(column))) {
          return send(response, 403, { code: "42501", message: "permission denied for table inquiries" });
        }
        const targets = selectRows(table, url.searchParams).map((row) => row.id);
        for (const row of tables[table]) if (targets.includes(row.id)) Object.assign(row, change, { updated_at: now() });
        return wantsRows ? reply(tables[table].filter((row) => targets.includes(row.id))) : send(response, 204);
      }
      if (request.method === "DELETE") {
        if (table !== "piece_media") return send(response, 403, { code: "42501", message: `permission denied for table ${table}` });
        const targets = selectRows(table, url.searchParams).map((row) => row.id);
        tables[table] = tables[table].filter((row) => !targets.includes(row.id));
        return send(response, 204);
      }
    }

    // ---- storage: resumable (TUS 1.0, creation-with-upload)
    if (path.startsWith("/storage/v1/upload/resumable")) {
      const tusHeaders = { "tus-resumable": "1.0.0" };
      resumableRequests += 1;
      if (refuseResumable > 0) {
        refuseResumable -= 1;
        return storageError(response, 403, "Unauthorized", "stub: refused on request");
      }
      const id = path.split("/")[5];
      if (request.method === "POST" && !id) {
        const metadata = Object.fromEntries(
          (request.headers["upload-metadata"] ?? "").split(",").map((pair) => {
            const [key, value = ""] = pair.trim().split(" ");
            return [key, Buffer.from(value, "base64").toString()];
          }),
        );
        const length = Number(request.headers["upload-length"]);
        const rules = buckets[metadata.bucketName];
        if (!rules || !mayUpload(caller, metadata.bucketName, metadata.objectName)) return storageError(response, 403, "Unauthorized", "new row violates row-level security policy");
        if (objects.has(`${metadata.bucketName}/${metadata.objectName}`)) return storageError(response, 409, "Duplicate", "The resource already exists");
        if (length > rules.limit) return storageError(response, 413, "Payload too large", "Maximum size exceeded");
        const first = await readBody(request);
        const upload = { bucket: metadata.bucketName, name: metadata.objectName, type: metadata.contentType, length, chunks: [first], offset: first.length };
        const uploadId = randomUUID();
        resumable.set(uploadId, upload);
        if (upload.offset === upload.length) objects.set(`${upload.bucket}/${upload.name}`, { bytes: Buffer.concat(upload.chunks), type: upload.type, created: now() });
        return send(response, 201, undefined, { ...tusHeaders, location: `${origin}/storage/v1/upload/resumable/${uploadId}`, "upload-offset": String(upload.offset) });
      }
      const upload = resumable.get(id);
      if (!upload) return send(response, 404, undefined, tusHeaders);
      if (request.method === "HEAD") return send(response, 200, undefined, { ...tusHeaders, "upload-offset": String(upload.offset), "upload-length": String(upload.length), "cache-control": "no-store" });
      if (request.method === "PATCH") {
        if (Number(request.headers["upload-offset"]) !== upload.offset) return send(response, 409, undefined, tusHeaders);
        const chunk = await readBody(request);
        upload.chunks.push(chunk);
        upload.offset += chunk.length;
        if (upload.offset === upload.length) objects.set(`${upload.bucket}/${upload.name}`, { bytes: Buffer.concat(upload.chunks), type: upload.type, created: now() });
        return send(response, 204, undefined, { ...tusHeaders, "upload-offset": String(upload.offset) });
      }
    }

    // ---- storage: objects
    const objectPath = /^\/storage\/v1\/object\/(.*)$/.exec(path)?.[1];
    if (objectPath !== undefined) {
      const [first, ...rest] = objectPath.split("/").map(decodeURIComponent);

      if (first === "sign" && request.method === "GET") {
        // A signed link: whoever holds it may read the file, with ranges so a <video> can seek.
        const stored = objects.get(rest.join("/"));
        if (!stored || !url.searchParams.get("token")) return storageError(response, 404, "not_found", "Object not found");
        const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? "");
        if (!range) return send(response, 200, stored.bytes, { "content-type": stored.type, "accept-ranges": "bytes", "content-length": String(stored.bytes.length) });
        const start = Number(range[1]);
        const end = range[2] ? Math.min(Number(range[2]), stored.bytes.length - 1) : stored.bytes.length - 1;
        return send(response, 206, stored.bytes.subarray(start, end + 1), {
          "content-type": stored.type,
          "accept-ranges": "bytes",
          "content-range": `bytes ${start}-${end}/${stored.bytes.length}`,
          "content-length": String(end - start + 1),
        });
      }
      if (first === "sign" && request.method === "POST") {
        const [bucket, ...nameParts] = rest;
        const body = JSON.parse((await readBody(request)).toString() || "{}");
        if (!caller?.staff) return storageError(response, 400, "not_found", "Object not found");
        const link = (name) => (objects.has(`${bucket}/${name}`) ? { error: null, path: name, signedURL: `/object/sign/${bucket}/${name}?token=stub` } : { error: "Either the object does not exist or you do not have access to it", path: name, signedURL: null });
        return nameParts.length > 0 ? send(response, 200, link(nameParts.join("/"))) : send(response, 200, body.paths.map(link));
      }
      if (first === "list" && request.method === "POST") {
        const bucket = rest[0];
        const { prefix = "" } = JSON.parse((await readBody(request)).toString() || "{}");
        if (!caller?.staff) return send(response, 200, []);
        const folder = `${bucket}/${prefix.replace(/\/$/, "")}/`;
        const listed = [...objects]
          .filter(([key]) => key.startsWith(folder))
          .map(([key, stored]) => ({ name: key.slice(folder.length), id: randomUUID(), created_at: stored.created, updated_at: stored.created, last_accessed_at: stored.created, metadata: { size: stored.bytes.length, mimetype: stored.type } }))
          .sort((a, b) => a.name.localeCompare(b.name));
        return send(response, 200, listed);
      }
      if (request.method === "DELETE") {
        const { prefixes = [] } = JSON.parse((await readBody(request)).toString() || "{}");
        if (!caller?.staff) return storageError(response, 403, "Unauthorized", "not allowed");
        for (const name of prefixes) objects.delete(`${first}/${name}`);
        return send(response, 200, prefixes.map((name) => ({ name })));
      }
      if (request.method === "HEAD") return send(response, caller?.staff && objects.has(objectPath.split("/").map(decodeURIComponent).join("/")) ? 200 : 404);
      if (request.method === "POST") {
        const name = rest.join("/");
        const raw = await readBody(request);
        const contentType = request.headers["content-type"] ?? "";
        if (!contentType.startsWith("multipart/form-data")) return storeObject(response, caller, first, name, raw, contentType.split(";")[0]);
        // supabase-js sends a File or Blob as multipart form data, the file under an empty field name.
        const form = await new Request(origin, { method: "POST", headers: { "content-type": contentType }, body: raw }).formData();
        const file = [...form.values()].find((value) => typeof value !== "string");
        if (!file) return storageError(response, 400, "invalid_request", "no file in the form");
        return storeObject(response, caller, first, name, Buffer.from(await file.arrayBuffer()), file.type);
      }
    }

    send(response, 404, { message: `stub: no handler for ${request.method} ${path}` });
  } catch (error) {
    console.error(`stub error on ${request.method} ${path}:`, error);
    send(response, 500, { message: String(error?.message ?? error) });
  }
});

/** Starts the stand-in; resolves with its address and a way to stop it. */
export function startStub() {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, () => resolve({ origin, close: () => new Promise((done) => server.close(done)) }));
  });
}

// Run directly (rather than imported by portal-flows.mjs): just serve.
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  startStub().then(() => console.log(`Supabase stand-in listening on ${origin}`));
}
