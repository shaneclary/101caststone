import { test } from "node:test";
import assert from "node:assert/strict";
import {
  INQUIRY_EMAIL,
  INSTALLATION_OPTIONS,
  MAILTO_MAX_LENGTH,
  PROJECT_TYPE_OPTIONS,
  mailtoFitsWhole,
  buildMailtoHref,
  composeInquiryEmail,
  validateInquiry,
} from "./inquiry.ts";

const complete = {
  name: "  Helena Marsh ",
  email: "Helena@Example.com ",
  phone: "(805) 555-0100",
  role: "Homeowner",
  projectType: "Fireplace mantel",
  product: "Provence",
  location: "Paso Robles, CA",
  timeline: "3–6 months",
  message: "Looking for a Provence mantel for a 42in firebox in our living room.",
  website: "",
};

test("accepts a complete inquiry and trims every field", () => {
  const outcome = validateInquiry(complete);
  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  assert.equal(outcome.inquiry.name, "Helena Marsh");
  assert.equal(outcome.inquiry.email, "Helena@Example.com");
  assert.equal(outcome.inquiry.product, "Provence");
  assert.equal(outcome.isSpam, false);
});

test("requires name, a valid email and a message; everything else is optional", () => {
  const outcome = validateInquiry({ name: " ", email: "not-an-email", message: "" });
  assert.equal(outcome.ok, false);
  if (outcome.ok) return;
  assert.deepEqual(Object.keys(outcome.errors).sort(), ["email", "message", "name"]);

  const minimal = validateInquiry({ name: "Ana", email: "ana@example.com", message: "A mantel, please." });
  assert.equal(minimal.ok, true);
  if (!minimal.ok) return;
  assert.equal(minimal.inquiry.phone, "");
  assert.equal(minimal.inquiry.projectType, "");
});

test("rejects values outside the allowed option lists instead of passing them through", () => {
  const outcome = validateInquiry({ ...complete, role: "Hacker", projectType: "<script>", timeline: "yesterday" });
  assert.equal(outcome.ok, false);
  if (outcome.ok) return;
  assert.deepEqual(Object.keys(outcome.errors).sort(), ["projectType", "role", "timeline"]);
});

test("bounds field lengths so a single request cannot carry an unbounded payload", () => {
  const outcome = validateInquiry({ ...complete, name: "x".repeat(121), message: "y".repeat(5001) });
  assert.equal(outcome.ok, false);
  if (outcome.ok) return;
  assert.ok(outcome.errors.name);
  assert.ok(outcome.errors.message);
});

test("ignores non-string input without throwing", () => {
  const outcome = validateInquiry({ name: 42, email: ["a@b.co"], message: { text: "hi" } });
  assert.equal(outcome.ok, false);
  assert.equal(validateInquiry(null).ok, false);
  assert.equal(validateInquiry("name=a").ok, false);
});

test("flags a filled honeypot as spam but still validates the rest", () => {
  const outcome = validateInquiry({ ...complete, website: "http://spam.example" });
  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  assert.equal(outcome.isSpam, true);
});

test("composes a subject that leads with the product, and a body listing only provided fields", () => {
  const outcome = validateInquiry({ name: "Ana", email: "ana@example.com", product: "Heritage", message: "Hello" });
  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  const email = composeInquiryEmail(outcome.inquiry);
  assert.equal(email.subject, "Project inquiry: Heritage (Ana)");
  assert.match(email.text, /^Name: Ana$/m);
  assert.match(email.text, /^Product: Heritage$/m);
  assert.doesNotMatch(email.text, /^Phone:/m);
  assert.match(email.text, /Hello$/);
});

test("subject falls back to project type, then to a generic label", () => {
  const typed = validateInquiry({ name: "Ana", email: "ana@example.com", projectType: "Outdoor & garden", message: "Hi" });
  assert.equal(typed.ok, true);
  if (!typed.ok) return;
  assert.equal(composeInquiryEmail(typed.inquiry).subject, "Project inquiry: Outdoor & garden (Ana)");

  const bare = validateInquiry({ name: "Ana", email: "ana@example.com", message: "Hi" });
  assert.equal(bare.ok, true);
  if (!bare.ok) return;
  assert.equal(composeInquiryEmail(bare.inquiry).subject, "Project inquiry (Ana)");
});

test("strips line breaks from single-line fields so they cannot forge extra headers", () => {
  const outcome = validateInquiry({ ...complete, name: "Ana\r\nBcc: victim@example.com" });
  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  assert.doesNotMatch(outcome.inquiry.name, /[\r\n]/);
  assert.doesNotMatch(composeInquiryEmail(outcome.inquiry).subject, /[\r\n]/);
});

test("builds a mailto link to the studio that round-trips subject and body", () => {
  const outcome = validateInquiry(complete);
  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  const href = buildMailtoHref(outcome.inquiry);
  assert.ok(href.startsWith(`mailto:${INQUIRY_EMAIL}?`));
  const params = new URLSearchParams(href.slice(href.indexOf("?") + 1));
  const email = composeInquiryEmail(outcome.inquiry);
  assert.equal(params.get("subject"), email.subject);
  assert.equal(params.get("body"), email.text);
  assert.doesNotMatch(href, /\+/, "spaces must be %20, not +, for mail clients");
});

test("keeps the mailto link short enough for desktop mail apps, shortening only the message", () => {
  const outcome = validateInquiry({ ...complete, message: "Detailed notes about the room. ".repeat(160) });
  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  const href = buildMailtoHref(outcome.inquiry);
  assert.ok(href.length <= MAILTO_MAX_LENGTH, `href is ${href.length} characters`);
  const body = new URLSearchParams(href.slice(href.indexOf("?") + 1)).get("body") ?? "";
  assert.match(body, /^Name: Helena Marsh$/m, "contact details survive");
  assert.match(body, /^Product: Provence$/m);
  assert.match(body, /\[Message shortened/);
});

test("does not shorten a mailto link that already fits", () => {
  const outcome = validateInquiry(complete);
  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  assert.doesNotMatch(decodeURIComponent(buildMailtoHref(outcome.inquiry)), /Message shortened/);
});

test("never throws when shortening cuts through an emoji or other surrogate pair", () => {
  for (let offset = 0; offset < 30; offset++) {
    const message = "x".repeat(offset) + "Fireplace notes 🔥 with emoji 🏛️ throughout. ".repeat(60);
    const outcome = validateInquiry({ ...complete, message });
    assert.equal(outcome.ok, true);
    if (!outcome.ok) return;
    assert.doesNotThrow(() => buildMailtoHref(outcome.inquiry));
    assert.ok(buildMailtoHref(outcome.inquiry).length <= MAILTO_MAX_LENGTH);
  }
  const brokenProduct = validateInquiry({ ...complete, product: "a".repeat(10) + "\uD83D" });
  assert.equal(brokenProduct.ok, true);
  if (!brokenProduct.ok) return;
  assert.doesNotThrow(() => buildMailtoHref(brokenProduct.inquiry));
});

test("reports whether the whole message fits in the mailto link", () => {
  const short = validateInquiry(complete);
  const long = validateInquiry({ ...complete, message: "Detailed notes about the room. ".repeat(160) });
  assert.equal(short.ok && long.ok, true);
  if (!short.ok || !long.ok) return;
  assert.equal(mailtoFitsWhole(short.inquiry), true);
  assert.equal(mailtoFitsWhole(long.inquiry), false);
});

test("offers exactly three installation choices", () => {
  assert.deepEqual([...INSTALLATION_OPTIONS], ["Installation by your team", "Installed by others", "Not sure yet"]);
});

test("installation is optional, and each listed choice is accepted", () => {
  const minimal = validateInquiry({ name: "Ana", email: "ana@example.com", message: "A mantel, please." });
  assert.equal(minimal.ok, true);
  if (!minimal.ok) return;
  assert.equal(minimal.inquiry.installation, "");

  for (const installation of INSTALLATION_OPTIONS) {
    const outcome = validateInquiry({ ...complete, installation: ` ${installation} ` });
    assert.equal(outcome.ok, true, installation);
    if (!outcome.ok) return;
    assert.equal(outcome.inquiry.installation, installation);
  }
});

test("rejects an installation value outside the listed choices", () => {
  for (const installation of ["DIY", "<script>", "installed by others"]) {
    const outcome = validateInquiry({ ...complete, installation });
    assert.equal(outcome.ok, false, installation);
    if (outcome.ok) return;
    assert.deepEqual(Object.keys(outcome.errors), ["installation"]);
  }
});

test("bounds the installation field length", () => {
  const outcome = validateInquiry({ ...complete, installation: "x".repeat(5000) });
  assert.equal(outcome.ok, false);
  if (outcome.ok) return;
  assert.match(outcome.errors.installation ?? "", /under \d+ characters/);
});

test("keeps installation on a single line like the other choice fields", () => {
  const outcome = validateInquiry({ ...complete, installation: "Installed by\r\nothers" });
  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  assert.equal(outcome.inquiry.installation, "Installed by others");
});

test("lists installation in the email body directly after the timeline, and only when provided", () => {
  const outcome = validateInquiry({ ...complete, installation: "Installed by others" });
  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  const lines = composeInquiryEmail(outcome.inquiry).text.split("\n");
  const timeline = lines.indexOf("Timeline: 3–6 months");
  assert.ok(timeline >= 0, "timeline line present");
  assert.equal(lines[timeline + 1], "Installation: Installed by others");

  const without = validateInquiry(complete);
  assert.equal(without.ok, true);
  if (!without.ok) return;
  assert.doesNotMatch(composeInquiryEmail(without.inquiry).text, /^Installation:/m);
});

test("accepts stone masonry as a project type, listed after functional elements", () => {
  const outcome = validateInquiry({ name: "Ana", email: "ana@example.com", projectType: "Stone masonry", message: "Stone veneer for an entry." });
  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  assert.equal(composeInquiryEmail(outcome.inquiry).subject, "Project inquiry: Stone masonry (Ana)");
  assert.equal(PROJECT_TYPE_OPTIONS.indexOf("Stone masonry"), PROJECT_TYPE_OPTIONS.indexOf("Functional elements") + 1);
});

test("company and the firebox opening are optional, and kept when given", () => {
  const without = validateInquiry(complete);
  assert.equal(without.ok, true);
  if (!without.ok) return;
  assert.equal(without.inquiry.company, "");
  assert.equal(without.inquiry.fireboxWidth, "");
  assert.equal(without.inquiry.fireboxHeight, "");

  const withAll = validateInquiry({ ...complete, company: " Marsh Design ", fireboxWidth: " 42.5 ", fireboxHeight: "30" });
  assert.equal(withAll.ok, true);
  if (!withAll.ok) return;
  assert.equal(withAll.inquiry.company, "Marsh Design");
  assert.equal(withAll.inquiry.fireboxWidth, "42.5");
  assert.equal(withAll.inquiry.fireboxHeight, "30");
});

test("firebox sizes must be plain inch numbers the database can store", () => {
  for (const value of ["42", "42.5", "42.25", "7", "240"]) {
    const outcome = validateInquiry({ ...complete, fireboxWidth: value });
    assert.equal(outcome.ok, true, `expected ${value} to be accepted`);
  }
  for (const value of ["wide", "0", "-3", "1000", "42.125", "42 1/2", "42in", "4e2"]) {
    const outcome = validateInquiry({ ...complete, fireboxHeight: value });
    assert.equal(outcome.ok, false, `expected ${value} to be rejected`);
    if (outcome.ok) return;
    assert.deepEqual(Object.keys(outcome.errors), ["fireboxHeight"]);
  }
});

test("bounds the company length and keeps it on a single line", () => {
  const long = validateInquiry({ ...complete, company: "x".repeat(121) });
  assert.equal(long.ok, false);
  const multiline = validateInquiry({ ...complete, company: "Marsh\r\nBcc: someone@example.com" });
  assert.equal(multiline.ok, true);
  if (!multiline.ok) return;
  assert.equal(multiline.inquiry.company, "Marsh Bcc: someone@example.com");
});

test("lists the company after the role and the firebox opening after the installation line", () => {
  const outcome = validateInquiry({
    ...complete,
    company: "Marsh Design",
    installation: "Installation by your team",
    fireboxWidth: "42.5",
    fireboxHeight: "30",
  });
  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  const lines = composeInquiryEmail(outcome.inquiry).text.split("\n");
  assert.equal(lines[lines.indexOf("I am a: Homeowner") + 1], "Company: Marsh Design");
  assert.equal(lines[lines.indexOf("Installation: Installation by your team") + 1], "Firebox opening: 42.5 in wide × 30 in high");

  const widthOnly = validateInquiry({ ...complete, fireboxWidth: "36" });
  assert.equal(widthOnly.ok, true);
  if (!widthOnly.ok) return;
  assert.match(composeInquiryEmail(widthOnly.inquiry).text, /^Firebox opening: 36 in wide$/m);
  assert.doesNotMatch(composeInquiryEmail(validateInquiryOrThrow(complete)).text, /Firebox|Company/);
});

test("mentions attachments in the email so a reader knows to look in the portal", () => {
  const inquiry = validateInquiryOrThrow(complete);
  assert.doesNotMatch(composeInquiryEmail(inquiry).text, /attach/i);
  assert.match(composeInquiryEmail(inquiry, { attachmentCount: 1 }).text, /^1 file attached; see the inquiry in the portal\.$/m);
  assert.match(composeInquiryEmail(inquiry, { attachmentCount: 3 }).text, /^3 files attached; see the inquiry in the portal\.$/m);
});

function validateInquiryOrThrow(input: unknown) {
  const outcome = validateInquiry(input);
  if (!outcome.ok) throw new Error(`expected a valid inquiry: ${JSON.stringify(outcome.errors)}`);
  return outcome.inquiry;
}
