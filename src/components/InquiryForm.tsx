"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  INQUIRY_EMAIL,
  INSTALLATION_OPTIONS,
  PROJECT_TYPE_OPTIONS,
  ROLE_OPTIONS,
  TIMELINE_OPTIONS,
  buildMailtoHref,
  mailtoFitsWhole,
  validateInquiry,
  type Inquiry,
  type InquiryErrors,
  type InquiryField,
} from "@/lib/inquiry";
import {
  ATTACHMENT_ACCEPT,
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_MAX_FILES,
  attachmentMimeType,
  attachmentObjectName,
  checkAttachments,
  formatBytes,
} from "@/lib/uploads";
import { INQUIRY_FILES_BUCKET, backend } from "@/lib/backend";
import { WALL_HANDOFF_KEY, handoffImageBytes, handoffMessage, readHandoff } from "@/lib/wall-handoff";

type FormValues = Inquiry & { website: string };
type Status = "editing" | "sending" | "uploading" | "sent" | "fallback";

// Order of the fields on the page; the first invalid one receives focus.
const FIELD_ORDER: InquiryField[] = [
  "name",
  "email",
  "phone",
  "role",
  "company",
  "projectType",
  "product",
  "fireboxWidth",
  "fireboxHeight",
  "location",
  "timeline",
  "installation",
  "message",
];

// Two questions only make sense for some visitors, so they appear with the answer that calls for them.
const TRADE_ROLES: string[] = ["Architect or designer", "Builder or contractor"];
const MANTEL_PROJECT = "Fireplace mantel";

const PHONE_HREF = "tel:+18056109278";
const PHONE_DISPLAY = "(805) 610-9278";

const PRIMARY_BUTTON = "btn btn-primary w-full sm:w-auto";
const SECONDARY_BUTTON = "btn btn-secondary w-full sm:w-auto";
const LABEL = "block text-small font-medium text-basalt";
// scroll-mt keeps a focused field clear of the sticky header (h-20).
const CONTROL = "mt-2 block w-full scroll-mt-28 rounded bg-ivory-50 px-4 py-3 text-[16px] text-basalt focus:ring-2";
// Solid ring with an offset in the card colour, so focus stays visible next to the field border.
// border-sienna is the only palette border that clears 3:1 for a form-field outline on ivory.
const CONTROL_OK = "border-sienna focus:border-sienna-700 focus:ring-sienna-700 focus:ring-offset-2 focus:ring-offset-ivory-50";
const CONTROL_INVALID = "border-[#9b2c2c] focus:border-[#9b2c2c] focus:ring-[#9b2c2c] focus:ring-offset-2 focus:ring-offset-ivory-50";
// Selects: px-4 would otherwise cancel the forms plugin's right padding and let long options run under the chevron.
const SELECT = "pr-10";
const HELP = "mt-1 text-caption text-clay";
const ERROR = "mt-2 text-caption text-[#9b2c2c]";
const PANEL = "rounded border border-ecru bg-ivory-50 p-6 sm:p-8";
const PANEL_HEADING = "scroll-mt-28 text-heading focus:outline-none";
const RESULT_HEADING_ID = "inquiry-result";
const INLINE_LINK = "text-link underline decoration-nickel underline-offset-4";

const fieldId = (field: InquiryField) => `inquiry-${field}`;
const errorId = (field: InquiryField) => `inquiry-${field}-error`;

/** Sends the chosen files straight to storage, into the folder the saved inquiry opened. Returns how many arrived. */
async function uploadAttachments(uploadKey: string, files: File[], onProgress: (done: number) => void): Promise<number> {
  if (!backend) return 0;
  // Loaded only now, so the page itself never carries the storage client.
  const { createClient } = await import("@supabase/supabase-js");
  const supabase = createClient(backend.url, backend.key, { auth: { persistSession: false, autoRefreshToken: false } });
  let uploaded = 0;
  for (const [index, file] of files.entries()) {
    onProgress(index);
    // Storage files a File under its own type, and some phones hand photos over with none: name it.
    const type = attachmentMimeType(file) ?? file.type;
    const body = file.type === type ? file : new File([file], file.name, { type });
    const { error } = await supabase.storage.from(INQUIRY_FILES_BUCKET).upload(attachmentObjectName(uploadKey, index, file), body);
    if (!error) uploaded += 1;
  }
  return uploaded;
}

export default function InquiryForm({ initialProduct }: { initialProduct?: string }) {
  const [values, setValues] = useState<FormValues>({
    name: "",
    email: "",
    phone: "",
    role: "",
    company: "",
    projectType: "",
    product: initialProduct ?? "",
    location: "",
    timeline: "",
    installation: "",
    fireboxWidth: "",
    fireboxHeight: "",
    message: "",
    website: "",
  });
  const [errors, setErrors] = useState<InquiryErrors>({});
  const [status, setStatus] = useState<Status>("editing");
  const [submitted, setSubmitted] = useState<Inquiry | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [fileError, setFileError] = useState("");
  // While uploading: how many files are done. Afterwards: how many of them failed.
  const [filesDone, setFilesDone] = useState(0);
  const [filesFailed, setFilesFailed] = useState(0);
  // Screen-reader summary of validation errors; focus alone is silent when it lands on the field already focused.
  const [announcement, setAnnouncement] = useState("");

  // Arriving from the wall preview ("Send this to 101 Cast Stone"): its sizes open the message and its
  // picture is attached. Read once and removed, so a later visit to this form starts clean.
  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = sessionStorage.getItem(WALL_HANDOFF_KEY);
      sessionStorage.removeItem(WALL_HANDOFF_KEY);
    } catch {
      return; // storage is switched off: nothing was handed over
    }
    const handoff = readHandoff(stored);
    if (!handoff) return;
    setValues((current) => ({
      ...current,
      projectType: current.projectType || (handoff.opening ? MANTEL_PROJECT : ""),
      // Only the visitor's own tape measure goes in the measurement field; the estimate stays in the message.
      fireboxWidth: current.fireboxWidth || handoff.fireboxWidth,
      message: current.message || `${handoffMessage(handoff)}\n\n`,
    }));
    const picture = backend ? handoffImageBytes(handoff) : null;
    if (picture) setFiles((current) => (current.length > 0 ? current : [new File([picture as BlobPart], "wall-preview.jpg", { type: "image/jpeg" })]));
  }, []);

  const showCompany = TRADE_ROLES.includes(values.role);
  const showFirebox = values.projectType === MANTEL_PROJECT;
  const busy = status === "sending" || status === "uploading";

  // Element to focus once the next render is on screen (first invalid field, or a result heading).
  const focusAfterRender = useRef<string | null>(null);
  useEffect(() => {
    if (!focusAfterRender.current) return;
    document.getElementById(focusAfterRender.current)?.focus();
    focusAfterRender.current = null;
  });

  function update(event: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) {
    const { name, value } = event.target;
    setValues((current) => ({ ...current, [name]: value }));
    if (name in errors) {
      setErrors((current) => {
        const next = { ...current };
        delete next[name as InquiryField];
        return next;
      });
    }
  }

  function addFiles(event: ChangeEvent<HTMLInputElement>) {
    const next = [...files, ...Array.from(event.target.files ?? [])];
    // Emptied so that picking the same file again (after removing it) still fires a change.
    event.target.value = "";
    const check = checkAttachments(next);
    if (!check.ok) {
      setFileError(check.error);
      return;
    }
    setFileError("");
    setFiles(next);
  }

  function removeFile(index: number) {
    setFileError("");
    setFiles((current) => current.filter((_, position) => position !== index));
  }

  function showErrors(found: InquiryErrors) {
    setErrors(found);
    const invalid = FIELD_ORDER.filter((field) => found[field]);
    focusAfterRender.current = invalid[0] ? fieldId(invalid[0]) : null;
    const summary = `${invalid.length === 1 ? "1 field needs" : `${invalid.length} fields need`} attention. ${invalid[0] ? found[invalid[0]] : ""}`;
    // A trailing zero-width space toggles so an identical repeat is still announced.
    setAnnouncement((previous) => (previous.endsWith("​") ? summary : `${summary}​`));
  }

  function showResult(next: Status) {
    setStatus(next);
    focusAfterRender.current = RESULT_HEADING_ID;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    // A question that is no longer on screen must not send the answer typed before it was hidden.
    const entered: FormValues = {
      ...values,
      company: showCompany ? values.company : "",
      fireboxWidth: showFirebox ? values.fireboxWidth : "",
      fireboxHeight: showFirebox ? values.fireboxHeight : "",
    };
    const outcome = validateInquiry(entered);
    if (!outcome.ok) {
      showErrors(outcome.errors);
      return;
    }

    setErrors({});
    setAnnouncement("");
    setSubmitted(outcome.inquiry);
    setFilesFailed(0);
    setStatus("sending");
    try {
      const response = await fetch("/api/inquiry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...entered, attachments: files.length }),
      });
      if (response.ok) {
        const data: { uploadKey?: unknown } | null = await response.json().catch(() => null);
        if (files.length > 0) {
          let uploaded = 0;
          if (typeof data?.uploadKey === "string") {
            setFilesDone(0);
            setStatus("uploading");
            uploaded = await uploadAttachments(data.uploadKey, files, setFilesDone).catch(() => 0);
          }
          setFilesFailed(files.length - uploaded);
        }
        showResult("sent");
        return;
      }
      if (response.status === 400) {
        const data: { errors?: Record<string, unknown> } | null = await response.json().catch(() => null);
        const serverErrors = data?.errors;
        if (serverErrors && FIELD_ORDER.some((field) => typeof serverErrors[field] === "string")) {
          setStatus("editing");
          showErrors(serverErrors as InquiryErrors);
          return;
        }
      }
      // Not configured (503), email provider failed (502) or anything else: hand off to the email app.
      showResult("fallback");
    } catch {
      showResult("fallback");
    }
  }

  function backToForm() {
    setStatus("editing");
    focusAfterRender.current = fieldId("name");
  }

  if (status === "sent" && submitted) {
    return (
      <div role="status" className={PANEL}>
        <h3 id={RESULT_HEADING_ID} tabIndex={-1} className={PANEL_HEADING}>
          Thank you, {submitted.name}.
        </h3>
        {filesFailed > 0 && (
          <p className="mt-4 text-body text-basalt">
            Your inquiry is with us, but {filesFailed === files.length ? "your" : `${filesFailed} of your ${files.length}`}{" "}
            {files.length === 1 ? "file" : "files"} did not upload. Please email {filesFailed === 1 ? "it" : "them"} to{" "}
            <a href={`mailto:${INQUIRY_EMAIL}`} className={INLINE_LINK}>
              {INQUIRY_EMAIL}
            </a>
            .
          </p>
        )}
        <p className="mt-4 text-body text-clay">We typically respond within 1–2 business days.</p>
        <p className="mt-2 text-body text-clay">
          Prefer to talk? Call{" "}
          <a href={PHONE_HREF} className={INLINE_LINK}>
            {PHONE_DISPLAY}
          </a>
          .
        </p>
      </div>
    );
  }

  if (status === "fallback" && submitted) {
    return (
      <div role="status" className={PANEL}>
        <h3 id={RESULT_HEADING_ID} tabIndex={-1} className={PANEL_HEADING}>
          Almost there
        </h3>
        <p className="mt-4 text-body text-clay">
          {mailtoFitsWhole(submitted)
            ? "Your inquiry hasn’t been sent yet. Send it from your email app — everything you entered is filled in."
            : "Your inquiry hasn’t been sent yet. Your message is longer than an email link can carry, so only the first part is filled in — use “Back to the form” to copy the rest."}
          {files.length > 0 && ` Please attach your ${files.length === 1 ? "file" : "files"} to that email.`}
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <a href={buildMailtoHref(submitted)} className={PRIMARY_BUTTON}>
            Open in email app
          </a>
          <button type="button" onClick={backToForm} className={SECONDARY_BUTTON}>
            Back to the form
          </button>
        </div>
        <p className="mt-4 text-body text-clay">
          Or call{" "}
          <a href={PHONE_HREF} className={INLINE_LINK}>
            {PHONE_DISPLAY}
          </a>
        </p>
      </div>
    );
  }

  // Shared props for every visible control: id, value, error state and descriptions.
  function control(field: InquiryField, helpId?: string, extraClass = "") {
    const error = errors[field];
    return {
      id: fieldId(field),
      name: field,
      value: values[field],
      onChange: update,
      "aria-invalid": error ? true : undefined,
      "aria-describedby": [helpId, error ? errorId(field) : undefined].filter(Boolean).join(" ") || undefined,
      className: `${CONTROL} ${error ? CONTROL_INVALID : CONTROL_OK} ${extraClass}`.trim(),
    };
  }

  function renderLabel(field: InquiryField, text: string, required = false) {
    return (
      <label htmlFor={fieldId(field)} className={LABEL}>
        {text}
        {required && (
          <span aria-hidden="true" className="text-sienna-700">
            {" *"}
          </span>
        )}
      </label>
    );
  }

  function renderError(field: InquiryField) {
    return errors[field] ? (
      <p id={errorId(field)} className={ERROR}>
        {errors[field]}
      </p>
    ) : null;
  }

  // method="post" keeps entries out of the URL if someone submits before the script has loaded.
  return (
    <form method="post" noValidate onSubmit={handleSubmit} className="grid gap-x-5 gap-y-6 sm:grid-cols-2">
      <p role="alert" className="sr-only">
        {announcement}
      </p>
      <p className="text-caption text-clay sm:col-span-2">Fields marked * are required.</p>

      <div>
        {renderLabel("name", "Name", true)}
        <input type="text" autoComplete="name" required {...control("name")} />
        {renderError("name")}
      </div>

      <div>
        {renderLabel("email", "Email", true)}
        <input type="email" autoComplete="email" spellCheck={false} required {...control("email")} />
        {renderError("email")}
      </div>

      <div>
        {renderLabel("phone", "Phone")}
        <input type="tel" autoComplete="tel" {...control("phone")} />
        {renderError("phone")}
      </div>

      <div>
        {renderLabel("role", "I am a")}
        <select {...control("role", undefined, SELECT)}>
          <option value="">Select…</option>
          {ROLE_OPTIONS.map((option) => (
            <option key={option}>{option}</option>
          ))}
        </select>
        {renderError("role")}
      </div>

      {showCompany && (
        <div className="sm:col-span-2">
          {renderLabel("company", "Company or firm")}
          <input type="text" autoComplete="organization" {...control("company")} />
          {renderError("company")}
        </div>
      )}

      <div>
        {renderLabel("projectType", "Project type")}
        <select {...control("projectType", undefined, SELECT)}>
          <option value="">Select…</option>
          {PROJECT_TYPE_OPTIONS.map((option) => (
            <option key={option}>{option}</option>
          ))}
        </select>
        {renderError("projectType")}
      </div>

      <div>
        {renderLabel("product", "Interested in")}
        <input type="text" autoComplete="off" {...control("product")} />
        {renderError("product")}
      </div>

      {showFirebox && (
        <fieldset className="sm:col-span-2">
          <legend className={LABEL}>Firebox opening</legend>
          <p id="inquiry-firebox-help" className={HELP}>
            Width and height of the opening in inches, if you have them.
          </p>
          <div className="grid grid-cols-2 gap-x-5">
            <div>
              <label htmlFor={fieldId("fireboxWidth")} className="mt-3 block text-caption text-clay">
                Width (in)
              </label>
              <input type="text" inputMode="decimal" autoComplete="off" {...control("fireboxWidth", "inquiry-firebox-help")} />
              {renderError("fireboxWidth")}
            </div>
            <div>
              <label htmlFor={fieldId("fireboxHeight")} className="mt-3 block text-caption text-clay">
                Height (in)
              </label>
              <input type="text" inputMode="decimal" autoComplete="off" {...control("fireboxHeight", "inquiry-firebox-help")} />
              {renderError("fireboxHeight")}
            </div>
          </div>
        </fieldset>
      )}

      <div>
        {renderLabel("location", "Project city or ZIP")}
        <input type="text" {...control("location")} />
        {renderError("location")}
      </div>

      <div>
        {renderLabel("timeline", "Timeline")}
        <select {...control("timeline", undefined, SELECT)}>
          <option value="">Select…</option>
          {TIMELINE_OPTIONS.map((option) => (
            <option key={option}>{option}</option>
          ))}
        </select>
        {renderError("timeline")}
      </div>

      <div>
        {renderLabel("installation", "Installation")}
        {/* Restates the Installation row of the specification in src/data/company.ts. */}
        <p id="inquiry-installation-help" className={HELP}>
          Fireplace products are quoted with installation by our team.
        </p>
        <select {...control("installation", "inquiry-installation-help", SELECT)}>
          <option value="">Select…</option>
          {INSTALLATION_OPTIONS.map((option) => (
            <option key={option}>{option}</option>
          ))}
        </select>
        {renderError("installation")}
      </div>

      <div className="sm:col-span-2">
        {renderLabel("message", "Message", true)}
        <p id="inquiry-message-help" className={HELP}>
          Tell us about the space and what you have in mind.
          {!showFirebox && " For a mantel, the firebox opening size (W × H) helps."}
        </p>
        <textarea rows={6} required {...control("message", "inquiry-message-help")} />
        {renderError("message")}
      </div>

      {/* Attachments need the storage backend; without it the page's "prefer email" line covers them. */}
      {backend && (
        <div className="sm:col-span-2">
          <p className={LABEL}>Photos or drawings</p>
          <p id="inquiry-files-help" className={HELP}>
            The room, the fireplace, a sketch or a plan. Up to {ATTACHMENT_MAX_FILES} photos or PDFs, {formatBytes(ATTACHMENT_MAX_BYTES)} each.
          </p>
          {files.length > 0 && (
            <ul className="mt-3 divide-y divide-ecru border-y border-ecru">
              {files.map((file, index) => (
                <li key={`${file.name}-${file.size}-${index}`} className="flex items-center justify-between gap-4 py-2 text-small">
                  <span className="min-w-0 truncate text-basalt">{file.name}</span>
                  <span className="flex shrink-0 items-center gap-4 text-clay">
                    {formatBytes(file.size)}
                    <button
                      type="button"
                      onClick={() => removeFile(index)}
                      aria-label={`Remove ${file.name}`}
                      className="text-link underline decoration-nickel underline-offset-4"
                    >
                      Remove
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {/* The input itself is visually hidden; its label is the button, and takes the focus ring from it. */}
          <input
            id="inquiry-files"
            type="file"
            multiple
            accept={ATTACHMENT_ACCEPT}
            onChange={addFiles}
            aria-describedby={`inquiry-files-help${fileError ? " inquiry-files-error" : ""}`}
            className="peer sr-only"
          />
          <label
            htmlFor="inquiry-files"
            className="btn btn-secondary btn-sm mt-3 cursor-pointer peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-[3px] peer-focus-visible:outline-clay"
          >
            {files.length > 0 ? "Add more files" : "Add photos or drawings"}
          </label>
          {fileError && (
            <p id="inquiry-files-error" role="alert" className={ERROR}>
              {fileError}
            </p>
          )}
        </div>
      )}

      {/* Honeypot: hidden from people and assistive tech; bots that fill it are dropped by /api/inquiry. */}
      <div className="hidden sm:col-span-2" aria-hidden="true">
        <label htmlFor="inquiry-website">Website</label>
        <input
          id="inquiry-website"
          name="website"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={values.website}
          onChange={update}
        />
      </div>

      <div className="sm:col-span-2">
        {/* aria-disabled rather than disabled keeps keyboard focus on the button while sending; handleSubmit ignores repeats. */}
        <button type="submit" aria-disabled={busy || undefined} className={`${PRIMARY_BUTTON} aria-disabled:cursor-wait`}>
          {status === "sending" ? "Sending…" : status === "uploading" ? `Uploading file ${filesDone + 1} of ${files.length}…` : "Send Inquiry"}
        </button>
        <p role="status" className="sr-only">
          {status === "sending" ? "Sending your inquiry…" : status === "uploading" ? "Uploading your files…" : ""}
        </p>
        <p className="mt-4 text-caption text-clay">We typically respond within 1–2 business days.</p>
        <p className="mt-2 text-caption text-clay">
          We use what you send only to answer you and work on your project.{" "}
          <Link href="/privacy" className="text-link">Privacy Policy</Link>
        </p>
      </div>
    </form>
  );
}
