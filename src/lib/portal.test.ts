import { test } from "node:test";
import assert from "node:assert/strict";
import { INQUIRY_STATUSES, PIECE_STATUSES, emptyPieceForm, formatDimensions, mediaSummary, parseInches, pieceFormFrom, readPieceForm, statusLabel } from "./portal.ts";

test("status lists match the database's allowed values, in working order", () => {
  assert.deepEqual(INQUIRY_STATUSES.map((s) => s.value), ["new", "contacted", "quoted", "won", "closed"]);
  assert.deepEqual(PIECE_STATUSES.map((s) => s.value), ["draft", "ready", "archived"]);
  assert.equal(statusLabel(INQUIRY_STATUSES, "quoted"), "Quoted");
  assert.equal(statusLabel(PIECE_STATUSES, "archived"), "Archived");
  // An unknown value (a status added later in the database) is shown as it is rather than hidden.
  assert.equal(statusLabel(INQUIRY_STATUSES, "on_hold"), "on_hold");
});

test("reads a dimension typed in inches; blank means not measured", () => {
  assert.deepEqual(parseInches(""), { ok: true, value: null });
  assert.deepEqual(parseInches("  "), { ok: true, value: null });
  assert.deepEqual(parseInches("72"), { ok: true, value: 72 });
  assert.deepEqual(parseInches(" 54.5 "), { ok: true, value: 54.5 });
  assert.deepEqual(parseInches("54.25"), { ok: true, value: 54.25 });
  for (const bad of ["0", "-4", "six", "54.125", "12 1/2", "100000", "5e3"]) {
    assert.equal(parseInches(bad).ok, false, `expected ${bad} to be rejected`);
  }
});

test("writes dimensions as width × height × depth, leaving out what was not measured", () => {
  assert.equal(formatDimensions({ width_in: 72, height_in: 54.5, depth_in: 12 }), "72 W × 54.5 H × 12 D in");
  assert.equal(formatDimensions({ width_in: 72, height_in: null, depth_in: 12 }), "72 W × 12 D in");
  assert.equal(formatDimensions({ width_in: null, height_in: 30, depth_in: null }), "30 H in");
  assert.equal(formatDimensions({ width_in: null, height_in: null, depth_in: null }), "");
});

test("a piece needs only a name; everything typed is trimmed and sizes become numbers", () => {
  const blank = readPieceForm(emptyPieceForm());
  assert.equal(blank.ok, false);
  if (!blank.ok) assert.deepEqual(Object.keys(blank.errors), ["name"]);

  const minimal = readPieceForm({ ...emptyPieceForm(), name: "  Heritage mantel " });
  assert.deepEqual(minimal, {
    ok: true,
    details: {
      name: "Heritage mantel", category: "", product_slug: "", width_in: null, height_in: null, depth_in: null,
      color: "", texture: "", location: "", notes: "",
    },
  });

  const full = readPieceForm({
    name: "Heritage mantel", category: "Fireplace Mantels", product_slug: "heritage", width: "72", height: " 54.5 ", depth: "12",
    color: " Limestone ", texture: "Old World", location: "Showroom", notes: " By the front window. ",
  });
  assert.equal(full.ok, true);
  if (!full.ok) return;
  assert.deepEqual(full.details, {
    name: "Heritage mantel", category: "Fireplace Mantels", product_slug: "heritage", width_in: 72, height_in: 54.5, depth_in: 12,
    color: "Limestone", texture: "Old World", location: "Showroom", notes: "By the front window.",
  });
});

test("a piece form points at each field that cannot be saved", () => {
  const outcome = readPieceForm({ ...emptyPieceForm(), name: "x".repeat(121), width: "wide", depth: "0", notes: "n".repeat(5001), color: "c".repeat(61) });
  assert.equal(outcome.ok, false);
  if (outcome.ok) return;
  assert.deepEqual(Object.keys(outcome.errors).sort(), ["color", "depth", "name", "notes", "width"]);
});

test("an existing piece fills the form with what was saved", () => {
  const form = pieceFormFrom({
    name: "Column pair", category: "Architectural Elements", product_slug: "columns", width_in: 14, height_in: 96.25, depth_in: null,
    color: "Bisque", texture: "", location: "Yard", notes: "",
  });
  assert.deepEqual(form, {
    name: "Column pair", category: "Architectural Elements", product_slug: "columns", width: "14", height: "96.25", depth: "",
    color: "Bisque", texture: "", location: "Yard", notes: "",
  });
  const back = readPieceForm(form);
  assert.equal(back.ok, true);
});

test("summarises a piece's media in a few words", () => {
  assert.equal(mediaSummary([]), "No video or photos yet");
  assert.equal(mediaSummary([{ kind: "video" }]), "1 video");
  assert.equal(mediaSummary([{ kind: "photo" }, { kind: "photo" }]), "2 photos");
  assert.equal(mediaSummary([{ kind: "video" }, { kind: "video" }, { kind: "photo" }]), "2 videos · 1 photo");
});
