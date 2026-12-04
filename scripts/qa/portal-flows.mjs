// End-to-end checks of the intake form's saving and attachments and of the staff portal: sign-in,
// the inquiry inbox, and scanning a piece with the camera (Chrome's stand-in camera records a real clip).
//
// By default it runs against the in-memory Supabase stand-in (supabase-stub.mjs), which it starts itself:
//
//   NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_stub NEXT_PUBLIC_SUPABASE_SCHEMA= npx next build
//   npx next start -p 3000 &
//   node scripts/qa/portal-flows.mjs http://localhost:3000 ./qa-out
//
// Against a real project (the build then carries that project's URL and key), pass staff credentials and
// it skips what only the stand-in can do (inspecting stored rows, forcing a failed upload):
//
//   QA_STAFF_EMAIL=… QA_STAFF_PASSWORD=… node scripts/qa/portal-flows.mjs https://<preview-url> ./qa-out
//
// Needs Playwright, sharp (a project dev dependency) and ffmpeg on the PATH (for a test video).
// With axe-core installed (npm install --no-save axe-core@4.10.2) each portal screen is also audited.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { launchBrowser, axeSource } from "./browser.mjs";

const baseUrl = process.argv[2] ?? "http://localhost:3000";
const outDir = resolve(process.argv[3] ?? "./qa-out");
mkdirSync(outDir, { recursive: true });

const real = !!process.env.QA_STAFF_EMAIL;
let stub = null;
let buckets = { inquiry: "inquiry-files", media: "piece-media" }; // prefixed when the build targets a shared project
let staff = { email: process.env.QA_STAFF_EMAIL, password: process.env.QA_STAFF_PASSWORD };
let stranger = process.env.QA_OTHER_EMAIL ? { email: process.env.QA_OTHER_EMAIL, password: process.env.QA_OTHER_PASSWORD } : null;
if (!real) {
  const module = await import("./supabase-stub.mjs");
  stub = await module.startStub();
  buckets = { inquiry: module.INQUIRY_BUCKET, media: module.MEDIA_BUCKET };
  staff = module.STAFF;
  stranger = module.STRANGER;
}
const stubState = async () => (stub ? (await fetch(`${stub.origin}/__stub/state`)).json() : null);

let axe = null;
try {
  axe = axeSource();
} catch {
  console.log("NOTE  axe-core not installed: accessibility checks skipped");
}

const results = [];
async function check(name, fn) {
  let result;
  try {
    const detail = await fn();
    result = { name, ok: true, detail: detail ?? "" };
  } catch (error) {
    result = { name, ok: false, detail: String(error?.message ?? error).slice(0, 700) };
  }
  results.push(result);
  console.log(`${result.ok ? "PASS" : "FAIL"}  ${result.name}${result.detail ? `  — ${result.detail}` : ""}`);
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}

// ------------------------------------------------------------------ test files

const assets = join(outDir, "assets");
mkdirSync(assets, { recursive: true });
const sharp = createRequire(join(process.cwd(), "noop.js"))("sharp");
const noisy = (width, height) => sharp({ create: { width, height, channels: 3, background: "#b9a58c", noise: { type: "gaussian", mean: 128, sigma: 40 } } }).jpeg({ quality: 85 }).toBuffer();
const photo = join(assets, "Living Room.jpg");
writeFileSync(photo, await noisy(1600, 1200));
const piecePhoto = join(assets, "IMG_0042.JPG");
writeFileSync(piecePhoto, await noisy(1200, 1600));
const plan = join(assets, "plan.pdf");
writeFileSync(plan, "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");
const notes = join(assets, "notes.txt");
writeFileSync(notes, "not a photo");
// About 8 MB: over the 6 MB threshold, so it travels as a resumable upload in two parts.
const bigVideo = join(assets, "walkaround.mp4");
execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30", "-f", "lavfi", "-i", "sine=frequency=440", "-t", "8", "-c:v", "libx264", "-b:v", "9M", "-minrate", "9M", "-maxrate", "9M", "-bufsize", "2M", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", bigVideo]);
// 51 MB of nothing with a video name: refused in the browser before anything is read.
const hugeVideo = join(assets, "showroom-tour.mp4");
writeFileSync(hugeVideo, Buffer.alloc(51 * 1024 * 1024));

// ------------------------------------------------------------------ browser

// Chrome's stand-in camera and microphone: a moving test pattern and a beep, with permission pre-granted.
const browser = await launchBrowser({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, permissions: ["camera", "microphone"] });
const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 } });

const pageErrors = [];
function watch(page) {
  page.on("pageerror", (error) => pageErrors.push(`${page.url()}: ${error}`));
  page.on("console", (message) => {
    // A refused request logs "Failed to load resource" for its status code; the flows assert on those themselves.
    if (message.type() === "error" && !/Failed to load resource/.test(message.text())) pageErrors.push(`${page.url()}: ${message.text()}`);
  });
  return page;
}

const axeFindings = [];
async function audit(page, label) {
  // A control pressed a moment ago is still fading between its two colours (0.2s, globals.css); a contrast
  // reading taken mid-fade fails on colours no one ever reads. Let transitions finish first.
  // eslint-disable-next-line no-undef
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a instanceof CSSTransition).map((a) => a.finished.catch(() => {}))));
  await page.screenshot({ path: join(outDir, `portal-${label}.png`), fullPage: true });
  if (!axe) return;
  await page.addScriptTag({ content: axe });
  const violations = await page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const run = await axe.run(document, { resultTypes: ["violations"] });
    return run.violations.map((v) => `${v.id} ×${v.nodes.length} (${v.nodes[0].target.join(" ")})`);
  });
  if (violations.length > 0) axeFindings.push(`${label}: ${violations.join("; ")}`);
}

async function signIn(page, who) {
  await page.getByLabel("Email").fill(who.email);
  await page.getByLabel("Password").fill(who.password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

// ------------------------------------------------------------------ the public intake form

const visitor = { name: `Jane Doe ${Date.now() % 100000}`, email: "jane.doe@example.com" };

await check("intake: a mantel inquiry with measurements, a photo and a plan is received", async () => {
  const page = watch(await phone.newPage());
  await page.goto(`${baseUrl}/contact?product=Provence`);
  await page.getByLabel(/^Name/).fill(visitor.name);
  await page.getByLabel(/^Email/).fill(visitor.email);
  await page.getByLabel("Phone").fill("(805) 555-0100");

  assert((await page.getByLabel("Company or firm").count()) === 0, "company asked before a trade role was chosen");
  await page.getByLabel("I am a").selectOption("Architect or designer");
  await page.getByLabel("Company or firm").fill("Doe Design Studio");

  assert((await page.getByLabel("Width (in)").count()) === 0, "firebox asked before a mantel was chosen");
  await page.getByLabel("Project type").selectOption("Fireplace mantel");
  await page.getByLabel("Width (in)").fill("forty");
  await page.getByLabel("Height (in)").fill("30");
  await page.getByLabel("Message").fill("A Provence mantel for our living room. The opening is 42.5 by 30.");

  // A file that is neither a photo nor a PDF is refused where it is chosen, and nothing is added.
  await page.locator("#inquiry-files").setInputFiles(notes);
  await page.getByText("“notes.txt” is not a photo or a PDF.").waitFor();
  await page.locator("#inquiry-files").setInputFiles([photo, plan]);
  await page.getByRole("button", { name: "Remove Living Room.jpg" }).waitFor();
  await page.getByRole("button", { name: "Remove plan.pdf" }).waitFor();
  assert((await page.getByText("is not a photo or a PDF").count()) === 0, "old file error still shown");

  // The bad measurement is caught before anything is sent.
  await page.getByRole("button", { name: "Send Inquiry" }).click();
  await page.getByText("Please enter inches as a number, for example 42.5.", { exact: true }).waitFor();
  assert((await page.evaluate(() => document.activeElement?.id)) === "inquiry-fireboxWidth", "focus not on the bad measurement");
  await page.getByLabel("Width (in)").fill("42.5");
  await audit(page, "intake-filled-phone");

  await page.getByRole("button", { name: "Send Inquiry" }).click();
  await page.getByRole("heading", { name: `Thank you, ${visitor.name}.` }).waitFor({ timeout: 30000 });
  assert((await page.getByText(/did not upload/).count()) === 0, "the form says files did not upload");
  await page.screenshot({ path: join(outDir, "portal-intake-sent-phone.png") });

  const state = await stubState();
  if (state) {
    const saved = state.inquiries.find((row) => row.name === visitor.name);
    assert(saved, "inquiry not stored");
    assert(saved.company === "Doe Design Studio" && saved.product === "Provence" && saved.project_type === "Fireplace mantel", `stored fields ${JSON.stringify(saved)}`);
    assert(saved.firebox_width_in === 42.5 && saved.firebox_height_in === 30, `firebox ${saved.firebox_width_in} × ${saved.firebox_height_in}`);
    const files = state.objects.filter((object) => object.key.startsWith(`${buckets.inquiry}/${saved.upload_key}/`));
    assert(files.length === 2, `stored files ${JSON.stringify(files)}`);
    assert(files.some((file) => file.key.endsWith("/1-living-room.jpg") && file.type === "image/jpeg" && file.size > 10000), `photo ${JSON.stringify(files)}`);
    assert(files.some((file) => file.key.endsWith("/2-plan.pdf") && file.type === "application/pdf"), `plan ${JSON.stringify(files)}`);
  }
  await page.close();
});

await check("intake: an answer to a question that is no longer shown is not sent", async () => {
  const page = watch(await desktop.newPage());
  await page.goto(`${baseUrl}/contact`);
  await page.getByLabel(/^Name/).fill("Hidden Answers");
  await page.getByLabel(/^Email/).fill("hidden@example.com");
  await page.getByLabel("I am a").selectOption("Builder or contractor");
  await page.getByLabel("Company or firm").fill("Should Not Be Sent Inc");
  await page.getByLabel("I am a").selectOption("Homeowner");
  await page.getByLabel("Project type").selectOption("Fireplace mantel");
  await page.getByLabel("Width (in)").fill("36");
  await page.getByLabel("Project type").selectOption("Outdoor & garden");
  await page.getByLabel("Message").fill("A fountain for the courtyard.");
  await audit(page, "intake-desktop");
  await page.getByRole("button", { name: "Send Inquiry" }).click();
  await page.getByRole("heading", { name: "Thank you, Hidden Answers." }).waitFor({ timeout: 30000 });
  const state = await stubState();
  if (state) {
    const saved = state.inquiries.find((row) => row.name === "Hidden Answers");
    assert(saved && saved.company === "" && saved.firebox_width_in === null, `stored ${JSON.stringify(saved)}`);
  }
  await page.close();
});

await check("intake: a wall preview sent from /on-your-wall arrives with its sizes in the message and its picture attached", async () => {
  const page = watch(await phone.newPage());
  await page.goto(`${baseUrl}/on-your-wall?piece=milagro`);
  await audit(page, "wall-photo-phone");
  await page.getByRole("button", { name: "Try it on a sample wall" }).click();
  await page.getByRole("heading", { name: "2. Mark a length you know" }).waitFor();
  await audit(page, "wall-marking-phone");
  await page.getByRole("button", { name: "Place a piece" }).click();
  await page.locator("#wall-estimate").waitFor();
  await audit(page, "wall-placed-phone");
  await page.getByRole("button", { name: "Send this to 101 Cast Stone" }).click();
  await page.waitForURL(/\/contact\?product=Milagro#inquiry$/);
  // The picture of their wall is already on the list of files, and can be taken off like any other.
  await page.getByRole("button", { name: "Remove wall-preview.jpg" }).waitFor();
  const sent = { name: `Wall Preview ${Date.now() % 100000}`, email: "wall.preview@example.com" };
  await page.getByLabel(/^Name/).fill(sent.name);
  await page.getByLabel(/^Email/).fill(sent.email);
  await page.getByRole("button", { name: "Send Inquiry" }).click();
  await page.getByRole("heading", { name: `Thank you, ${sent.name}.` }).waitFor({ timeout: 30000 });
  assert((await page.getByText(/did not upload/).count()) === 0, "the form says the picture did not upload");

  const state = await stubState();
  if (state) {
    const saved = state.inquiries.find((row) => row.name === sent.name);
    assert(saved, "inquiry not stored");
    assert(saved.product === "Milagro" && saved.project_type === "Fireplace mantel" && saved.firebox_width_in === 36 && saved.firebox_height_in === null, `stored fields ${JSON.stringify(saved)}`);
    assert(/^From the wall preview: the Milagro, about 58 in wide × 45 in tall, with an opening about 36 × 33 in\. These are estimates from a photo, give or take \d+ in\.$/.test(saved.message), `stored message "${saved.message}"`);
    const files = state.objects.filter((object) => object.key.startsWith(`${buckets.inquiry}/${saved.upload_key}/`));
    assert(files.length === 1 && files[0].key.endsWith("/1-wall-preview.jpg") && files[0].type === "image/jpeg" && files[0].size > 10000, `stored files ${JSON.stringify(files)}`);
  }
  await page.close();
});

await check("wall preview: the live view passes the accessibility audit, with the 3D viewer in it and as an iPhone sees it", async () => {
  const page = watch(await desktop.newPage());
  await page.goto(`${baseUrl}/on-your-wall?piece=contemporary-surround`);
  await page.getByRole("button", { name: "Try it on a sample wall" }).click();
  await page.getByRole("button", { name: "Place a piece" }).click();
  await page.locator("#wall-estimate").waitFor();
  await page.getByRole("button", { name: "See it at true size in your room" }).click();
  await page.waitForFunction(() => document.querySelector("model-viewer")?.loaded === true, null, { timeout: 30000 });
  await page.getByText("Standing it in the room needs a phone or tablet with AR", { exact: false }).waitFor({ timeout: 10000 });
  await audit(page, "wall-live-desktop");
  await page.close();

  // An iPhone gets no 3D viewer: a width, then two buttons that hand a file to Apple's AR viewer. This browser
  // is made to say it opens AR links, which is how the page tells an iPhone from the rest.
  const iphone = watch(await phone.newPage());
  await iphone.addInitScript(() => {
    const supports = DOMTokenList.prototype.supports;
    DOMTokenList.prototype.supports = function (token) { return token === "ar" ? true : supports.call(this, token); };
  });
  await iphone.goto(`${baseUrl}/on-your-wall?piece=milagro`);
  await iphone.getByLabel("Firebox opening width (inches)").fill("42");
  await iphone.getByRole("button", { name: "Size it for the camera" }).click();
  await iphone.getByText("With size buttons, four buttons hang above the piece", { exact: false }).waitFor({ timeout: 30000 });
  await audit(iphone, "wall-live-iphone");
  await iphone.close();
});

// ------------------------------------------------------------------ portal: getting in

await check("portal: not indexed, and it carries none of the public site's header, footer or tab bar", async () => {
  const page = watch(await phone.newPage());
  await page.goto(`${baseUrl}/portal`);
  await page.getByRole("heading", { name: "Sign in" }).waitFor();
  assert((await page.locator('meta[name="robots"]').getAttribute("content")) === "noindex, nofollow", "robots meta missing");
  assert((await page.locator("footer").count()) === 0, "site footer on the portal");
  assert((await page.getByRole("navigation", { name: "Primary" }).count()) === 0, "site tab bar on the portal");
  assert((await page.getByRole("link", { name: "Begin a Conversation" }).count()) === 0, "site header on the portal");
  const robots = await (await fetch(`${baseUrl}/robots.txt`)).text();
  assert(/Disallow: \/portal/.test(robots), `robots.txt: ${robots}`);
  await audit(page, "sign-in-phone");
  // The public site keeps its own.
  await page.goto(`${baseUrl}/contact`);
  assert((await page.locator("footer").count()) === 1 && (await page.getByRole("navigation", { name: "Primary" }).count()) === 1, "public chrome missing");
  await page.close();
});

await check("portal: a wrong password is refused; an account that is not staff is turned away", async () => {
  const page = watch(await desktop.newPage());
  await page.goto(`${baseUrl}/portal/inquiries`);
  await page.getByRole("heading", { name: "Sign in" }).waitFor();
  await signIn(page, { email: staff.email, password: "not-the-password" });
  await page.getByRole("alert").filter({ hasText: "That email and password don’t match." }).waitFor();
  if (!stranger) return "no second account supplied: non-staff check skipped";
  await signIn(page, stranger);
  await page.getByRole("heading", { name: "This account doesn’t have access" }).waitFor();
  assert((await page.getByText(visitor.name).count()) === 0, "inquiry data visible to a non-staff account");
  await audit(page, "not-staff-desktop");
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("heading", { name: "Sign in" }).waitFor();
  await page.close();
});

// ------------------------------------------------------------------ portal: inquiries

let inquiryUrl = "";
await check("portal: staff sign in on a phone and find the new inquiry with its measurements and files", async () => {
  const page = watch(await phone.newPage());
  await page.goto(`${baseUrl}/portal`);
  await signIn(page, staff);
  await page.getByRole("heading", { name: "Workshop portal" }).waitFor();
  await page.getByRole("heading", { name: /new inquir/ }).waitFor();
  await audit(page, "home-phone");
  await page.getByRole("link", { name: new RegExp(visitor.name) }).click();
  await page.getByRole("heading", { name: visitor.name }).waitFor();
  inquiryUrl = page.url();

  await page.getByText("A Provence mantel for our living room. The opening is 42.5 by 30.").waitFor();
  await page.getByText("42.5 in wide × 30 in high").waitFor();
  await page.getByText("Doe Design Studio").waitFor();
  assert((await page.getByRole("link", { name: "Call (805) 555-0100" }).getAttribute("href")) === "tel:8055550100", "call link");
  const mail = await page.getByRole("link", { name: `Email ${visitor.email}` }).getAttribute("href");
  assert(mail?.startsWith(`mailto:${visitor.email}?subject=Re%3A%20Project%20inquiry%3A%20Provence`), `email link ${mail}`);

  // Both attachments are listed; the photo shows, and its link serves the file that was sent.
  const image = page.getByRole("img", { name: "Attachment 1-living-room.jpg" });
  await image.waitFor();
  await page.waitForFunction((el) => el.complete && el.naturalWidth === 1600, await image.elementHandle());
  await page.getByRole("link", { name: /2-plan\.pdf/ }).waitFor();
  await audit(page, "inquiry-phone");
  await page.close();
});

await check("portal: an inquiry's status and notes are saved and still there after a reload", async () => {
  const page = watch(await desktop.newPage());
  await page.goto(inquiryUrl);
  await signIn(page, staff);
  await page.getByRole("heading", { name: visitor.name }).waitFor();
  await page.getByLabel("Status").selectOption("quoted");
  await page.getByText("Status saved.").waitFor();
  await page.getByLabel("Notes").fill("Called Jane. Quote for a Provence in Limestone goes out Friday.");
  await page.getByRole("button", { name: "Save notes" }).click();
  await page.getByText("Notes saved.").waitFor();
  await audit(page, "inquiry-desktop");

  await page.reload();
  await page.getByRole("heading", { name: visitor.name }).waitFor();
  assert((await page.getByLabel("Status").inputValue()) === "quoted", "status lost on reload");
  assert((await page.getByLabel("Notes").inputValue()).startsWith("Called Jane."), "notes lost on reload");

  await page.getByRole("link", { name: "Inquiries" }).first().click();
  await page.getByRole("heading", { name: "Inquiries", exact: true }).waitFor();
  await page.getByRole("button", { name: /^Quoted \(1\)/ }).click();
  assert((await page.getByRole("link", { name: new RegExp(visitor.name) }).count()) === 1, "quoted filter does not show the inquiry");
  await page.getByRole("button", { name: /^New \(/ }).click();
  assert((await page.getByRole("link", { name: new RegExp(visitor.name) }).count()) === 0, "inquiry still listed as new");
  await audit(page, "inquiries-desktop");
  await page.close();
});

// ------------------------------------------------------------------ portal: scanning a piece

const pieceName = `Heritage ${Date.now() % 100000}`;
let pieceUrl = "";
await check("portal: scan a piece on a phone — record in the page, name it, upload, and the video plays back", async () => {
  const page = watch(await phone.newPage());
  await page.goto(`${baseUrl}/portal`);
  await page.getByRole("heading", { name: "Workshop portal" }).waitFor(); // still signed in from the earlier phone page
  await page.getByRole("navigation", { name: "Portal" }).getByRole("link", { name: "Scan" }).click();
  await page.getByRole("heading", { name: "Scan a piece" }).waitFor();
  await audit(page, "scan-empty-phone");

  await page.getByRole("button", { name: "Record a video" }).click();
  const recorder = page.getByRole("dialog", { name: "Record a video" });
  await recorder.getByRole("button", { name: "Start recording" }).waitFor({ timeout: 15000 });
  // The live view is showing camera frames, not a black box.
  await page.waitForFunction(() => {
    const live = document.querySelector('[role="dialog"] video');
    return live && live.videoWidth > 0 && !live.paused;
  });
  await page.screenshot({ path: join(outDir, "portal-recorder-ready-phone.png") });
  // The clock shows the longest clip that fits the 50 MB upload limit at the recorder's bitrate.
  await recorder.getByText("0:00 / 1:14").waitFor();
  await recorder.getByRole("button", { name: "Start recording" }).click();
  await recorder.getByText("Recording. Tap the square to stop.").waitFor();
  await page.waitForTimeout(3200);
  await page.screenshot({ path: join(outDir, "portal-recorder-recording-phone.png") });
  await recorder.getByRole("button", { name: "Stop recording" }).click();
  await recorder.getByRole("button", { name: "Use this video" }).waitFor();
  await page.screenshot({ path: join(outDir, "portal-recorder-review-phone.png") });
  await recorder.getByRole("button", { name: "Use this video" }).click();
  await recorder.waitFor({ state: "detached" });

  const tile = page.getByRole("list", { name: "Captured" }).getByRole("listitem");
  await tile.waitFor();
  const tileText = await tile.textContent();
  assert(/Video0:0[3-4] · \d+(\.\d)? (KB|MB)/.test(tileText ?? ""), `captured tile reads "${tileText}"`);
  assert(await tile.locator("img").evaluate((img) => img.complete && img.naturalWidth > 0), "captured tile has no thumbnail");

  // Saving without a name points at the name.
  await page.getByRole("button", { name: /^Save piece/ }).click();
  await page.getByText("Give the piece a name.").waitFor();
  // Choosing the catalogue design fills the name and the collection.
  await page.getByLabel("Catalogue design").selectOption({ label: "Heritage" });
  assert((await page.getByLabel(/^Name/).inputValue()) === "Heritage", "design did not fill the name");
  assert((await page.getByLabel("Collection").inputValue()) === "Fireplace Mantels", "design did not fill the collection");
  await page.getByLabel(/^Name/).fill(pieceName);
  await page.getByLabel("Width").fill("72");
  await page.getByLabel("Height").fill("54.5");
  await page.getByLabel("Where it is").fill("Showroom");
  await audit(page, "scan-filled-phone");

  await page.getByRole("button", { name: "Save piece and upload 1 file" }).click();
  await page.waitForURL(/\/portal\/pieces\/[0-9a-f-]{36}$/);
  pieceUrl = page.url();
  await page.getByRole("heading", { name: pieceName }).waitFor();
  const video = page.getByLabel(`Video of ${pieceName}`);
  await video.waitFor({ timeout: 60000 });
  await page.getByRole("heading", { name: "Uploading" }).waitFor({ state: "detached" });

  // The stored clip is a real, playable video: the browser decodes it from the signed link.
  const played = await video.evaluate(async (el) => {
    el.muted = true;
    await el.play();
    await new Promise((done) => setTimeout(done, 1200));
    return { width: el.videoWidth, height: el.videoHeight, time: el.currentTime, poster: el.poster.length > 0 };
  });
  assert(played.width > 0 && played.time > 0.5, `playback ${JSON.stringify(played)}`);
  assert(played.poster, "video has no poster thumbnail");
  await audit(page, "piece-phone");

  const state = await stubState();
  if (state) {
    const piece = state.pieces.find((row) => row.name === pieceName);
    assert(piece && piece.product_slug === "heritage" && piece.category === "Fireplace Mantels" && piece.width_in === 72 && piece.height_in === 54.5 && piece.location === "Showroom", `piece ${JSON.stringify(piece)}`);
    const media = state.piece_media.filter((row) => row.piece_id === piece.id);
    assert(media.length === 1 && media[0].kind === "video" && media[0].duration_seconds >= 3 && media[0].width_px > 0, `media ${JSON.stringify(media)}`);
    const stored = state.objects.find((object) => object.key === `${buckets.media}/${media[0].storage_path}`);
    assert(stored && stored.size === media[0].size_bytes && /^video\/(mp4|webm)$/.test(stored.type), `stored ${JSON.stringify(stored)}`);
    assert(state.objects.some((object) => object.key === `${buckets.media}/${media[0].thumb_path}` && object.type === "image/jpeg"), "thumbnail not stored");
    return `recorded ${stored.type}, ${Math.round(stored.size / 1024)} KB, ${media[0].duration_seconds}s, ${media[0].width_px}×${media[0].height_px}`;
  }
  await page.close();
});

await check("portal: a photo and an 8 MB video from the phone upload (the video resumably); a 51 MB file is refused with the reason", async () => {
  const page = watch(await phone.newPage());
  await page.goto(pieceUrl);
  await page.getByRole("heading", { name: pieceName }).waitFor();
  const before = await stubState();
  await page.getByLabel("Choose from phone").setInputFiles([piecePhoto, bigVideo, hugeVideo]);
  await page.getByText("“showroom-tour.mp4” is 51 MB. The limit is 50 MB per file, so record it here in the portal or trim it first.").waitFor({ timeout: 30000 });
  await page.getByRole("heading", { name: "Uploading" }).waitFor();
  await page.getByRole("heading", { name: "Uploading" }).waitFor({ state: "detached", timeout: 120000 });
  // The moment the upload rows go, the photo and the second video are already on the page.
  assert((await page.getByRole("img", { name: new RegExp(`^Photo of ${pieceName}`) }).count()) === 1, "the photo is not on the piece");
  assert((await page.getByLabel(`Video of ${pieceName}`).count()) === 2, "expected two videos on the piece");

  // The 8-second test clip reports its real length and size, read from the file itself.
  await page.getByText(/Video · 0:08 · 7\.9 MB/).waitFor();
  const state = await stubState();
  if (state) {
    const added = state.piece_media.length - before.piece_media.length;
    assert(added === 2, `media rows added: ${added}`);
    const video = state.piece_media.find((row) => row.kind === "video" && row.mime_type === "video/mp4" && row.size_bytes > 6 * 1024 * 1024);
    assert(video && video.width_px === 1280 && video.height_px === 720 && Math.round(video.duration_seconds) === 8, `video row ${JSON.stringify(video)}`);
    const photoRow = state.piece_media.find((row) => row.kind === "photo");
    assert(photoRow && photoRow.width_px === 1200 && photoRow.height_px === 1600 && photoRow.thumb_path, `photo row ${JSON.stringify(photoRow)}`);
    assert(state.resumableUploads - before.resumableUploads === 1, "the large video did not go through the resumable endpoint");
    assert(state.resumableRequests - before.resumableRequests >= 2, "the large video was not sent in parts");
    assert(!state.objects.some((object) => object.size > 50 * 1024 * 1024), "an oversize file was stored");
  }
  await audit(page, "piece-with-media-phone");
  await page.close();
});

await check("portal: an upload the server refuses is shown as not uploaded, and Try again sends it", async () => {
  if (!stub) return "stand-in only: skipped";
  const page = watch(await phone.newPage());
  await page.goto(pieceUrl);
  await page.getByRole("heading", { name: pieceName }).waitFor();
  await fetch(`${stub.origin}/__stub/refuse-resumable?times=1`);
  await page.getByLabel("Choose from phone").setInputFiles(bigVideo);
  await page.getByText("Not uploaded").waitFor({ timeout: 30000 });
  await page.getByText("The upload did not finish. The file is still on this page.").waitFor();
  await page.screenshot({ path: join(outDir, "portal-upload-failed-phone.png"), fullPage: true });
  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByRole("heading", { name: "Uploading" }).waitFor({ state: "detached", timeout: 120000 });
  assert((await page.getByLabel(`Video of ${pieceName}`).count()) === 3, "the retried video is not on the piece");
  await page.close();
});

await check("portal: with no camera available the recorder says so and hands over to the phone's own camera", async () => {
  // A second browser without the stand-in camera: asking for the camera fails, as it does when access is blocked.
  const plain = await launchBrowser();
  try {
    const context = await plain.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = watch(await context.newPage());
    await page.goto(`${baseUrl}/portal/pieces/new`);
    await signIn(page, staff);
    await page.getByRole("heading", { name: "Scan a piece" }).waitFor();
    await page.getByRole("button", { name: "Record a video" }).click();
    const recorder = page.getByRole("dialog", { name: "Record a video" });
    await recorder.getByText(/The camera is blocked or busy\./).waitFor({ timeout: 15000 });
    await page.screenshot({ path: join(outDir, "portal-recorder-blocked-phone.png") });
    const chooser = page.waitForEvent("filechooser");
    await recorder.getByRole("button", { name: "Use the phone’s camera" }).click();
    await (await chooser).setFiles(bigVideo);
    await recorder.waitFor({ state: "detached" });
    const tile = page.getByRole("list", { name: "Captured" }).getByRole("listitem");
    await tile.waitFor({ timeout: 30000 });
    assert(/Video0:08 · 7\.9 MB/.test((await tile.textContent()) ?? ""), `captured tile reads "${await tile.textContent()}"`);
    await tile.getByRole("button", { name: "Remove this video" }).click();
    await tile.waitFor({ state: "detached" });
  } finally {
    await plain.close();
  }
});

await check("portal: details are edited and saved; a bad size is refused; a photo is removed after confirming", async () => {
  const page = watch(await desktop.newPage());
  await page.goto(pieceUrl);
  await signIn(page, staff).catch(() => {}); // the desktop context may still be signed in
  await page.getByRole("heading", { name: pieceName }).waitFor();
  await page.getByLabel("Depth").fill("a foot");
  await page.getByRole("button", { name: "Save details" }).click();
  await page.getByText("Inches as a number, for example 54.5.").waitFor();
  await page.getByLabel("Depth").fill("12");
  await page.getByLabel("Color").fill("Limestone");
  await page.getByLabel("Texture").selectOption("Old World");
  await page.getByLabel("Notes").fill("By the front window.");
  await page.getByRole("button", { name: "Save details" }).click();
  await page.getByText("Details saved.").waitFor();
  await audit(page, "piece-desktop");

  await page.getByRole("button", { name: "Remove this photo" }).click();
  await page.getByText("Remove for good?").waitFor();
  await page.getByRole("button", { name: "Keep" }).click();
  assert((await page.getByRole("img", { name: new RegExp(`^Photo of ${pieceName}`) }).count()) === 1, "Keep removed the photo");
  await page.getByRole("button", { name: "Remove this photo" }).click();
  await page.getByRole("button", { name: "Yes, remove" }).click();
  await page.getByRole("img", { name: new RegExp(`^Photo of ${pieceName}`) }).waitFor({ state: "detached" });

  const state = await stubState();
  if (state) {
    const piece = state.pieces.find((row) => row.name === pieceName);
    assert(piece.depth_in === 12 && piece.color === "Limestone" && piece.texture === "Old World" && piece.notes === "By the front window.", `piece ${JSON.stringify(piece)}`);
    assert(!state.piece_media.some((row) => row.kind === "photo"), "photo row still there");
    assert(!state.objects.some((object) => object.key.startsWith(`${buckets.media}/`) && /\.(jpg|JPG)$/.test(object.key) && !object.key.includes(".thumb.")), "photo file still stored");
  }
  await page.close();
});

await check("portal: the pieces list shows the piece with its thumbnail; archived pieces are tucked away", async () => {
  const page = watch(await desktop.newPage());
  await page.goto(`${baseUrl}/portal/pieces`);
  await page.getByRole("heading", { name: "Pieces", exact: true }).waitFor();
  const card = page.getByRole("link", { name: new RegExp(pieceName) });
  await card.waitFor();
  assert(/72 W × 54\.5 H × 12 D in/.test((await card.textContent()) ?? ""), `card reads "${await card.textContent()}"`);
  await page.waitForFunction((el) => el.complete && el.naturalWidth > 0, await card.locator("img").elementHandle());
  await audit(page, "pieces-desktop");

  await card.click();
  await page.getByRole("heading", { name: pieceName }).waitFor();
  await page.getByLabel("Status").selectOption("archived");
  await page.getByText("Status saved.").waitFor();
  await page.getByRole("link", { name: "Pieces" }).first().click();
  await page.getByRole("heading", { name: "Pieces", exact: true }).waitFor();
  await page.getByLabel(/Show archived \(\d+\)/).waitFor();
  assert((await page.getByRole("link", { name: new RegExp(pieceName) }).count()) === 0, "archived piece listed by default");
  await page.getByLabel(/Show archived/).check();
  await page.getByRole("link", { name: new RegExp(pieceName) }).waitFor();
  await page.close();
});

await check("portal: signing out returns to the sign-in and the pages no longer show anything", async () => {
  const page = watch(await desktop.newPage());
  await page.goto(`${baseUrl}/portal/pieces`);
  await page.getByRole("heading", { name: "Pieces", exact: true }).waitFor();
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("heading", { name: "Sign in" }).waitFor();
  await page.goto(inquiryUrl);
  await page.getByRole("heading", { name: "Sign in" }).waitFor();
  assert((await page.getByText(visitor.name).count()) === 0, "inquiry visible after signing out");
  await page.close();
});

await check("no page errors or console errors anywhere in these flows", async () => {
  assert(pageErrors.length === 0, pageErrors.slice(0, 5).join(" | "));
});

await check("accessibility: no axe violations on the intake form, the wall preview or any portal screen", async () => {
  if (!axe) return "axe-core not installed: skipped";
  assert(axeFindings.length === 0, axeFindings.join(" || "));
});

await browser.close();
if (stub) await stub.close();
writeFileSync(join(outDir, "portal-flows.json"), JSON.stringify(results, null, 2));
const passed = results.filter((result) => result.ok).length;
console.log(`${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
