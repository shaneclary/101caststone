import assert from "node:assert/strict";
import { test } from "node:test";
import { handoffImageBytes, handoffMessage, readHandoff, type WallHandoff } from "./wall-handoff.ts";

const handoff: WallHandoff = {
  piece: "Milagro",
  widthIn: 63.6,
  heightIn: 51.2,
  opening: { widthIn: 42.2, heightIn: 33.7 },
  giveOrTakeIn: 2,
  fireboxWidth: "36",
  image: "data:image/jpeg;base64,/9j/4AAQ",
};

test("the message says what was placed, how big, and that the numbers come from a photo", () => {
  assert.equal(
    handoffMessage(handoff),
    "From the wall preview: the Milagro, about 64 in wide × 51 in tall, with an opening about 42 × 34 in. These are estimates from a photo, give or take 2 in.",
  );
  assert.equal(
    handoffMessage({ ...handoff, piece: "", opening: null }),
    "From the wall preview: a piece, about 64 in wide × 51 in tall. These are estimates from a photo, give or take 2 in.",
  );
});

test("a stored hand-off is read back whole", () => {
  assert.deepEqual(readHandoff(JSON.stringify(handoff)), handoff);
});

test("nothing stored, or something that is not a hand-off, reads as none", () => {
  assert.equal(readHandoff(null), null);
  assert.equal(readHandoff(""), null);
  assert.equal(readHandoff("not json"), null);
  assert.equal(readHandoff("[1,2]"), null);
  assert.equal(readHandoff(JSON.stringify({ ...handoff, widthIn: "64" })), null);
  assert.equal(readHandoff(JSON.stringify({ ...handoff, heightIn: -1 })), null);
  assert.equal(readHandoff(JSON.stringify({ ...handoff, opening: { widthIn: 40 } })), null);
});

test("a picture that is not a JPEG data URL, or a width that is not a plain number of inches, is dropped, not passed on", () => {
  const read = readHandoff(JSON.stringify({ ...handoff, image: "https://example.com/x.jpg", fireboxWidth: "36 inches <b>" }))!;
  assert.equal(read.image, "");
  assert.equal(read.fireboxWidth, "");
  assert.equal(read.piece, "Milagro");
});

test("the picture comes back out as the JPEG file's bytes, and anything else as none", () => {
  // "/9j/4AAQ" is base64 for FF D8 FF E0 00 10: the first bytes of every JPEG.
  assert.deepEqual(Array.from(handoffImageBytes(handoff)!), [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  assert.equal(handoffImageBytes({ ...handoff, image: "" }), null);
  assert.equal(handoffImageBytes({ ...handoff, image: "data:image/jpeg;base64,not base64!" }), null);
  assert.equal(handoffImageBytes({ ...handoff, image: "data:image/jpeg;base64,iVBORw0KGgo=" }), null); // a PNG under a JPEG label
});

test("a size set by hand, with no photo behind it, says so and makes no claim of accuracy", () => {
  const byHand = readHandoff(JSON.stringify({ ...handoff, giveOrTakeIn: 0 }));
  assert.ok(byHand);
  assert.equal(
    handoffMessage(byHand),
    handoffMessage(handoff).replace(/These are estimates from a photo, give or take \d+ in\.$/, "Sized by eye in the live view, not measured."),
  );
  assert.ok(handoffMessage(byHand).endsWith("Sized by eye in the live view, not measured."));
  assert.equal(readHandoff(JSON.stringify({ ...handoff, giveOrTakeIn: -1 })), null);
});
