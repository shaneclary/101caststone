// Project inquiry: shared by the contact form (client) and /api/inquiry (server).
// Kept dependency-free so it runs under `node --test` without a bundler.

export const INQUIRY_EMAIL = "info@101caststone.com";

export const ROLE_OPTIONS = ["Homeowner", "Architect or designer", "Builder or contractor", "Other"] as const;

export const PROJECT_TYPE_OPTIONS = [
  "Fireplace mantel",
  "Architectural elements",
  "Outdoor & garden",
  "Kitchen hood",
  "Functional elements",
  "Stone masonry",
  "Custom piece",
  "Not sure yet",
] as const;

export const TIMELINE_OPTIONS = ["Within 3 months", "3–6 months", "6–12 months", "Just planning"] as const;

export const INSTALLATION_OPTIONS = ["Installation by your team", "Installed by others", "Not sure yet"] as const;

export type InquiryField =
  | "name"
  | "email"
  | "phone"
  | "role"
  | "company"
  | "projectType"
  | "product"
  | "location"
  | "timeline"
  | "installation"
  | "fireboxWidth"
  | "fireboxHeight"
  | "message";

export type Inquiry = Record<InquiryField, string>;

export type InquiryErrors = Partial<Record<InquiryField, string>>;

export type ValidationOutcome =
  | { ok: true; inquiry: Inquiry; isSpam: boolean }
  | { ok: false; errors: InquiryErrors };

const MAX_LENGTH: Record<InquiryField, number> = {
  name: 120,
  email: 254,
  phone: 40,
  role: 60,
  company: 120,
  projectType: 60,
  product: 120,
  location: 120,
  timeline: 60,
  installation: 60,
  fireboxWidth: 6,
  fireboxHeight: 6,
  message: 5000,
};

const SINGLE_LINE_FIELDS: InquiryField[] = [
  "name",
  "email",
  "phone",
  "role",
  "company",
  "projectType",
  "product",
  "location",
  "timeline",
  "installation",
  "fireboxWidth",
  "fireboxHeight",
];

const OPTION_FIELDS: Partial<Record<InquiryField, readonly string[]>> = {
  role: ROLE_OPTIONS,
  projectType: PROJECT_TYPE_OPTIONS,
  timeline: TIMELINE_OPTIONS,
  installation: INSTALLATION_OPTIONS,
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Firebox opening, in inches: a plain number with up to two decimals, as the database stores it.
const INCH_FIELDS: InquiryField[] = ["fireboxWidth", "fireboxHeight"];
const INCHES_PATTERN = /^\d{1,3}(\.\d{1,2})?$/;
const MAX_INCHES = 300;

function readField(source: Record<string, unknown>, field: InquiryField): string {
  const raw = source[field];
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  return SINGLE_LINE_FIELDS.includes(field) ? trimmed.replace(/[\r\n]+/g, " ") : trimmed;
}

/** Validates untrusted input (form state or a JSON request body). `website` is the honeypot. */
export function validateInquiry(input: unknown): ValidationOutcome {
  const source = input !== null && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const inquiry = Object.fromEntries(
    (Object.keys(MAX_LENGTH) as InquiryField[]).map((field) => [field, readField(source, field)])
  ) as Inquiry;

  const errors: InquiryErrors = {};
  if (!inquiry.name) errors.name = "Please tell us your name.";
  if (!inquiry.email) errors.email = "Please add an email so we can reply.";
  else if (!EMAIL_PATTERN.test(inquiry.email)) errors.email = "That email address doesn't look complete.";
  if (!inquiry.message) errors.message = "A few words about your project help us prepare.";

  for (const field of Object.keys(OPTION_FIELDS) as InquiryField[]) {
    const allowed = OPTION_FIELDS[field];
    if (inquiry[field] && allowed && !allowed.includes(inquiry[field])) errors[field] = "Please choose one of the listed options.";
  }
  for (const field of Object.keys(MAX_LENGTH) as InquiryField[]) {
    if (inquiry[field].length > MAX_LENGTH[field]) errors[field] = `Please keep this under ${MAX_LENGTH[field]} characters.`;
  }
  for (const field of INCH_FIELDS) {
    const value = inquiry[field];
    if (value && !(INCHES_PATTERN.test(value) && Number(value) > 0 && Number(value) <= MAX_INCHES)) {
      errors[field] = "Please enter inches as a number, for example 42.5.";
    }
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const honeypot = typeof source.website === "string" ? source.website.trim() : "";
  return { ok: true, inquiry, isSpam: honeypot.length > 0 };
}

const BODY_LABELS: [InquiryField, string][] = [
  ["name", "Name"],
  ["email", "Email"],
  ["phone", "Phone"],
  ["role", "I am a"],
  ["company", "Company"],
  ["projectType", "Project type"],
  ["product", "Product"],
  ["location", "Project location"],
  ["timeline", "Timeline"],
  ["installation", "Installation"],
];

function fireboxLine(inquiry: Inquiry): string {
  const sizes = [
    inquiry.fireboxWidth && `${inquiry.fireboxWidth} in wide`,
    inquiry.fireboxHeight && `${inquiry.fireboxHeight} in high`,
  ].filter(Boolean);
  return sizes.length > 0 ? `Firebox opening: ${sizes.join(" × ")}` : "";
}

/** `attachmentCount` is for the studio's copy: the files themselves stay in the portal, not in the email. */
export function composeInquiryEmail(inquiry: Inquiry, options: { attachmentCount?: number } = {}): { subject: string; text: string } {
  const topic = inquiry.product || inquiry.projectType;
  const subject = topic ? `Project inquiry: ${topic} (${inquiry.name})` : `Project inquiry (${inquiry.name})`;
  const details = BODY_LABELS.filter(([field]) => inquiry[field]).map(([field, label]) => `${label}: ${inquiry[field]}`);
  const firebox = fireboxLine(inquiry);
  if (firebox) details.push(firebox);
  const attached = options.attachmentCount ?? 0;
  if (attached > 0) details.push(`${attached} ${attached === 1 ? "file" : "files"} attached; see the inquiry in the portal.`);
  return { subject, text: `${details.join("\n")}\n\n${inquiry.message}` };
}

/** Some desktop mail handlers (Outlook, the Windows shell) truncate or refuse longer mailto links. */
export const MAILTO_MAX_LENGTH = 2000;

const SHORTENED_NOTE = "\n\n[Message shortened to fit your email app. Please paste the rest from the form.]";

// Drops unpaired UTF-16 surrogates (an emoji cut in half by slice) so encodeURIComponent cannot throw.
const wellFormed = (value: string) =>
  value.replace(/([\uD800-\uDBFF][\uDC00-\uDFFF])|[\uD800-\uDFFF]/g, (_match, pair: string | undefined) => pair ?? "");

function mailtoHref(subject: string, text: string): string {
  return `mailto:${INQUIRY_EMAIL}?subject=${encodeURIComponent(wellFormed(subject))}&body=${encodeURIComponent(wellFormed(text))}`;
}

/** False when buildMailtoHref has to shorten the message to fit MAILTO_MAX_LENGTH. */
export function mailtoFitsWhole(inquiry: Inquiry): boolean {
  const { subject, text } = composeInquiryEmail(inquiry);
  return mailtoHref(subject, text).length <= MAILTO_MAX_LENGTH;
}

/** Fallback for when the inquiry service is unavailable: hands the same message to the visitor's mail app. */
export function buildMailtoHref(inquiry: Inquiry): string {
  const { subject, text } = composeInquiryEmail(inquiry);
  const href = mailtoHref(subject, text);
  if (href.length <= MAILTO_MAX_LENGTH) return href;

  // Trim only the free-text message; the contact details above it always survive.
  let message = inquiry.message;
  let shortened = href;
  while (shortened.length > MAILTO_MAX_LENGTH && message.length > 0) {
    const overflow = shortened.length - MAILTO_MAX_LENGTH;
    message = message.slice(0, Math.max(0, message.length - Math.max(20, Math.ceil(overflow / 3)))).trimEnd();
    shortened = mailtoHref(subject, composeInquiryEmail({ ...inquiry, message }).text + SHORTENED_NOTE);
  }
  return shortened;
}
