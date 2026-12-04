import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { INQUIRY_EMAIL, composeInquiryEmail, validateInquiry, type Inquiry } from "@/lib/inquiry";
import { ATTACHMENT_MAX_FILES } from "@/lib/uploads";
import { DB_SCHEMA, backend } from "@/lib/backend";
import type { Database } from "@/lib/database.types";

// Generous for a 5,000-character message plus the other fields, small enough to refuse junk early.
const MAX_BODY_LENGTH = 20000;

/**
 * Receives the contact-page inquiry. It is saved to the database, where the staff portal lists it,
 * and emailed to the studio through Resend; either one succeeding is a received inquiry. With
 * neither configured it answers 503 and the form hands the message to the visitor's email app.
 * Inquiry content is never logged.
 */
export async function POST(request: Request) {
  // JSON only: a cross-site form can't send it without a CORS preflight this route never approves.
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return NextResponse.json({ error: "unsupported_media_type" }, { status: 415 });
  }
  if (Number(request.headers.get("content-length")) > MAX_BODY_LENGTH) {
    return NextResponse.json({ error: "too_large" }, { status: 413 });
  }
  const body = await request.text();
  if (body.length > MAX_BODY_LENGTH) {
    return NextResponse.json({ error: "too_large" }, { status: 413 });
  }

  let input: unknown;
  try {
    input = JSON.parse(body);
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const outcome = validateInquiry(input);
  if (!outcome.ok) {
    return NextResponse.json({ errors: outcome.errors }, { status: 400 });
  }
  // Honeypot filled in: look successful to the bot, save and send nothing.
  if (outcome.isSpam) {
    return NextResponse.json({ ok: true });
  }

  const saved = await saveInquiry(outcome.inquiry);
  // The files themselves go from the browser straight to storage, into the folder `saved` names.
  const attachmentCount = saved ? announcedAttachments(input) : 0;
  const emailed = await emailInquiry(outcome.inquiry, attachmentCount);

  if (saved) return NextResponse.json({ ok: true, uploadKey: saved.uploadKey });
  if (emailed === "sent") return NextResponse.json({ ok: true });
  return emailed === "not_configured"
    ? NextResponse.json({ error: "not_configured" }, { status: 503 })
    : NextResponse.json({ error: "send_failed" }, { status: 502 });
}

/** How many files the form says it is about to upload; only used to mention them in the studio's email. */
function announcedAttachments(input: unknown): number {
  const count = (input as { attachments?: unknown } | null)?.attachments;
  return typeof count === "number" && Number.isInteger(count) && count > 0 ? Math.min(count, ATTACHMENT_MAX_FILES) : 0;
}

async function saveInquiry(inquiry: Inquiry): Promise<{ uploadKey: string } | null> {
  if (!backend) return null;
  try {
    const supabase = createClient<Database>(backend.url, backend.key, {
      auth: { persistSession: false, autoRefreshToken: false },
      db: { schema: DB_SCHEMA as "public" },
    });
    const { data, error } = await supabase.rpc("submit_inquiry", { inquiry });
    if (error) {
      // The code only: Postgres error details can quote the submitted row.
      console.error(`Inquiry not saved: database answered ${error.code || "an error"}`);
      return null;
    }
    const uploadKey = (data as { upload_key?: unknown } | null)?.upload_key;
    return typeof uploadKey === "string" ? { uploadKey } : null;
  } catch {
    console.error("Inquiry not saved: the database could not be reached");
    return null;
  }
}

async function emailInquiry(inquiry: Inquiry, attachmentCount: number): Promise<"sent" | "failed" | "not_configured"> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.INQUIRY_FROM_EMAIL;
  const to = process.env.INQUIRY_TO_EMAIL || INQUIRY_EMAIL;
  if (!apiKey || !from) return "not_configured";

  const { subject, text } = composeInquiryEmail(inquiry, { attachmentCount });
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from, to: [to], reply_to: inquiry.email, subject, text }),
    });
    if (!response.ok) {
      console.error(`Inquiry email not sent: Resend responded with status ${response.status}`);
      return "failed";
    }
  } catch {
    console.error("Inquiry email not sent: Resend could not be reached");
    return "failed";
  }
  return "sent";
}
