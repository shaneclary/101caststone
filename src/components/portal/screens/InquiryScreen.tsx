"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { INQUIRY_FILES_BUCKET } from "@/lib/backend";
import { composeInquiryEmail, type Inquiry } from "@/lib/inquiry";
import { INQUIRY_STATUSES } from "@/lib/portal";
import type { InquiryRow } from "@/lib/database.types";
import { usePortal } from "../PortalShell";
import { CONTROL, ERROR_TEXT, Failure, LABEL, Loading, PageHeader, formatWhen, useLoad } from "../ui";

interface Attachment {
  name: string;
  url: string;
  isImage: boolean;
}

const ATTACHMENT_LINK_SECONDS = 60 * 60;

/** The inquiry in the form's own shape, to reuse the subject line the studio's email would carry. */
const asInquiry = (row: InquiryRow): Inquiry => ({
  name: row.name,
  email: row.email,
  phone: row.phone,
  role: row.role,
  company: row.company,
  projectType: row.project_type,
  product: row.product,
  location: row.location,
  timeline: row.timeline,
  installation: row.installation,
  fireboxWidth: row.firebox_width_in === null ? "" : String(row.firebox_width_in),
  fireboxHeight: row.firebox_height_in === null ? "" : String(row.firebox_height_in),
  message: row.message,
});

export default function InquiryScreen({ id }: { id: string }) {
  const { supabase } = usePortal();
  const { data, error, loading, reload } = useLoad(async () => {
    const { data: inquiry, error: failure } = await supabase.from("inquiries").select("*").eq("id", id).maybeSingle();
    if (failure) throw new Error(failure.message);
    if (!inquiry) return null;

    // Attachments live in storage under the inquiry's own folder; staff reach them through hour-long links.
    const bucket = supabase.storage.from(INQUIRY_FILES_BUCKET);
    const listing = await bucket.list(inquiry.upload_key, { sortBy: { column: "name", order: "asc" } });
    // Storage lists a hidden placeholder for folders made in the dashboard; it is not an attachment.
    const names = (listing.data ?? []).map((file) => file.name).filter((name) => !name.startsWith("."));
    let attachments: Attachment[] = [];
    if (names.length > 0) {
      const signed = await bucket.createSignedUrls(names.map((name) => `${inquiry.upload_key}/${name}`), ATTACHMENT_LINK_SECONDS);
      attachments = (signed.data ?? []).flatMap((link, index) =>
        link.signedUrl ? [{ name: names[index], url: link.signedUrl, isImage: /\.(jpe?g|png|webp)$/i.test(names[index]) }] : [],
      );
    }
    return { inquiry, attachments, attachmentsFailed: !!listing.error };
  });

  const [status, setStatus] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState<"" | "status" | "notes">("");
  const [saved, setSaved] = useState("");
  const [problem, setProblem] = useState("");
  const loaded = data?.inquiry;
  useEffect(() => {
    if (!loaded) return;
    setStatus(loaded.status);
    setNotes(loaded.staff_notes);
  }, [loaded]);

  async function save(change: { status?: string; staff_notes?: string }, what: "status" | "notes") {
    setSaving(what);
    setSaved("");
    setProblem("");
    const { error: failure } = await supabase.from("inquiries").update(change).eq("id", id);
    setSaving("");
    if (failure) setProblem(`That ${what === "status" ? "status" : "note"} was not saved. ${failure.message}`);
    else setSaved(what === "status" ? "Status saved." : "Notes saved.");
    return !failure;
  }

  async function changeStatus(next: string) {
    const previous = status;
    setStatus(next);
    if (!(await save({ status: next }, "status"))) setStatus(previous);
  }

  if (error) return <Failure message={error} onRetry={reload} />;
  if (loading && data === undefined) return <Loading />;
  if (!loaded || !data) {
    return (
      <>
        <PageHeader title="Inquiry not found" />
        <Link href="/portal/inquiries" className="text-link">
          Back to inquiries
        </Link>
      </>
    );
  }

  const inquiry = loaded;
  const facts: [string, string][] = [
    ["I am a", inquiry.role],
    ["Company", inquiry.company],
    ["Project type", inquiry.project_type],
    ["Interested in", inquiry.product],
    ["Project location", inquiry.location],
    ["Timeline", inquiry.timeline],
    ["Installation", inquiry.installation],
    [
      "Firebox opening",
      [inquiry.firebox_width_in !== null && `${inquiry.firebox_width_in} in wide`, inquiry.firebox_height_in !== null && `${inquiry.firebox_height_in} in high`]
        .filter(Boolean)
        .join(" × "),
    ],
  ];
  const replySubject = `Re: ${composeInquiryEmail(asInquiry(inquiry)).subject}`;
  // The address was typed by a stranger: encoded, it cannot smuggle extra mailto fields (cc, bcc, body) into the reply.
  const replyHref = `mailto:${encodeURIComponent(inquiry.email).replace("%40", "@")}?subject=${encodeURIComponent(replySubject)}`;

  return (
    <>
      <p className="mb-4 text-small">
        <Link href="/portal/inquiries" className="text-link">
          <span aria-hidden="true">←</span> Inquiries
        </Link>
      </p>
      <PageHeader eyebrow={`Received ${formatWhen(inquiry.created_at)}`} title={inquiry.name} />

      <div className="grid gap-10 lg:grid-cols-[3fr_2fr]">
        <div className="min-w-0">
          <div className="flex flex-wrap gap-3">
            {inquiry.phone && (
              <a href={`tel:${inquiry.phone.replace(/[^\d+]/g, "")}`} className="btn btn-primary">
                Call {inquiry.phone}
              </a>
            )}
            <a href={replyHref} className={`btn ${inquiry.phone ? "btn-secondary" : "btn-primary"} max-w-full`}>
              <span className="truncate">Email {inquiry.email}</span>
            </a>
          </div>

          <h2 className="mb-3 mt-10 text-heading">Message</h2>
          <p className="whitespace-pre-wrap break-words text-body text-basalt">{inquiry.message}</p>

          <dl className="mt-8 divide-y divide-ecru border-y border-ecru">
            {facts
              .filter(([, value]) => value)
              .map(([label, value]) => (
                <div key={label} className="grid grid-cols-[9.5rem_1fr] gap-4 py-3">
                  <dt className="eyebrow pt-1">{label}</dt>
                  <dd className="min-w-0 break-words text-body text-basalt">{value}</dd>
                </div>
              ))}
          </dl>

          <h2 className="mb-3 mt-10 text-heading">Photos and drawings</h2>
          {data.attachmentsFailed && <p className={ERROR_TEXT}>The attachments could not be listed. Try reloading the page.</p>}
          {!data.attachmentsFailed && data.attachments.length === 0 && <p className="text-small text-clay">None were attached.</p>}
          {data.attachments.length > 0 && (
            <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              {data.attachments.map((file) => (
                <li key={file.name}>
                  <a href={file.url} target="_blank" rel="noopener noreferrer" className="card block overflow-hidden no-underline">
                    {file.isImage ? (
                      // A customer's upload behind a signed link: next/image cannot fetch it.
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={file.url} alt={`Attachment ${file.name}`} loading="lazy" className="aspect-square w-full object-cover" />
                    ) : (
                      <span className="flex aspect-square items-center justify-center bg-ecru text-small font-medium text-basalt">
                        {file.name.split(".").pop()?.toUpperCase()}
                      </span>
                    )}
                    <span className="block truncate px-3 py-2 text-caption text-clay">
                      {file.name}
                      <span className="sr-only"> (opens in a new tab)</span>
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>

        <aside aria-label="Follow-up" className="card h-fit p-6 hover:border-ecru">
          <label htmlFor="inquiry-status" className={LABEL}>
            Status
          </label>
          <select id="inquiry-status" value={status} onChange={(event) => void changeStatus(event.target.value)} className={`${CONTROL} pr-10`}>
            {INQUIRY_STATUSES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>

          <label htmlFor="inquiry-notes" className={`${LABEL} mt-6`}>
            Notes
          </label>
          <textarea id="inquiry-notes" rows={6} value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={5000} className={CONTROL} />
          <button
            type="button"
            onClick={() => void save({ staff_notes: notes }, "notes")}
            aria-disabled={saving === "notes" || undefined}
            className="btn btn-secondary btn-sm mt-3 aria-disabled:cursor-wait"
          >
            {saving === "notes" ? "Saving…" : "Save notes"}
          </button>
          <p role="status" className="mt-3 min-h-[1.25rem] text-caption text-clay">
            {saved}
          </p>
          {problem && (
            <p role="alert" className={ERROR_TEXT}>
              {problem}
            </p>
          )}
        </aside>
      </div>
    </>
  );
}
