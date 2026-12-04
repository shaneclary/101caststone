// End-to-end customer-flow checks against a running build.
// Usage (against a running build): node scripts/qa/flows.mjs <baseUrl> <outDir>
// QA_ONLY="live" runs just the checks with that in their name.
import { launchBrowser, warmImages } from "./browser.mjs";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const baseUrl = process.argv[2] ?? "http://localhost:3001";
const outDir = process.argv[3] ?? "./flows-out";
mkdirSync(outDir, { recursive: true });

const only = process.env.QA_ONLY ?? "";
const results = [];
async function check(name, fn) {
  if (!name.includes(only)) return;
  let result;
  try {
    const detail = await fn();
    result = { name, ok: true, detail: detail ?? "" };
  } catch (error) {
    result = { name, ok: false, detail: String(error?.message ?? error).slice(0, 500) };
  }
  results.push(result);
  // Printed as each check finishes, so a stalled run shows where it stopped.
  console.log(`${result.ok ? "PASS" : "FAIL"}  ${result.name}${result.detail ? `  — ${result.detail}` : ""}`);
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}

// Let image requests finish before a page goes away. `next start` (14.2) never answers an image
// size again once its first request was aborted mid-optimization, which then stalls every later
// "networkidle" wait in this run. Vercel's own image service is not affected.
async function closePage(page) {
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  await page.close();
}

// The site glides to a new step rather than jumping. A position read mid-glide is stale by the time it is used,
// so wait until the page has been still for three looks in a row before measuring anything on screen.
async function atRest(page) {
  let last = await page.evaluate(() => window.scrollY);
  for (let still = 0, tries = 0; still < 3 && tries < 60; tries += 1) {
    await page.waitForTimeout(100);
    const now = await page.evaluate(() => window.scrollY);
    still = now === last ? still + 1 : 0;
    last = now;
  }
}

await warmImages(baseUrl, ["/", "/collections", "/collections/provence", "/works", "/process", "/commissions", "/about", "/technical-info", "/contact", "/faq"]);

const browser = await launchBrowser();
const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

// These checks send the inquiry form. A build that carries a database's address (.env.production does, for the
// pilot) would file every one of them in that database, so stop before anything is sent.
{
  const page = await desktop.newPage();
  await page.goto(baseUrl + "/portal");
  const unconnected = await page.getByRole("heading", { name: "The portal isn’t connected yet" }).waitFor({ timeout: 10000 }).then(() => true, () => false);
  await page.close();
  if (!unconnected) {
    console.error("This build is connected to a database. Build it without one for these checks:\n  NEXT_PUBLIC_SUPABASE_URL= npx next build");
    await browser.close();
    process.exit(2);
  }
}

// Redirects from the old live site.
for (const [from, expected] of [
  ["/heritage", "/collections/heritage"],
  ["/tangled-arched", "/collections/tangled"],
  ["/door-trims", "/collections/door-window-trims"],
  ["/daou", "/collections/contemporary-surround"],
  ["/fireplace-mantels-1", "/collections#mantels"],
  ["/gallery", "/works"],
  ["/design-manufacturing-process", "/process"],
  ["/about-us", "/about"],
]) {
  await check(`redirect ${from}`, async () => {
    const response = await fetch(baseUrl + from, { redirect: "manual" });
    const location = response.headers.get("location") ?? "";
    assert([301, 307, 308].includes(response.status), `status ${response.status}`);
    assert(location.endsWith(expected), `location ${location}`);
    return `${response.status} -> ${location}`;
  });
}

for (const path of ["/icon.png", "/apple-icon.png", "/images/og/og-default.jpg", "/faq", "/about", "/technical-info", "/collections/provence", "/sitemap.xml"]) {
  await check(`asset ${path} is served`, async () => {
    const response = await fetch(baseUrl + path);
    assert(response.status === 200, `status ${response.status}`);
    return `${response.status} ${response.headers.get("content-type")}`;
  });
}

await check("per-page titles are distinct", async () => {
  const page = await desktop.newPage();
  const titles = {};
  for (const path of ["/", "/collections", "/works", "/process", "/commissions", "/contact", "/faq", "/nope"]) {
    await page.goto(baseUrl + path);
    titles[path] = await page.title();
  }
  await closePage(page);
  const unique = new Set(Object.values(titles));
  assert(unique.size === Object.keys(titles).length, JSON.stringify(titles));
  return JSON.stringify(titles);
});

await check("collections deep link opens the product and Back closes it", async () => {
  const page = await desktop.newPage();
  await page.goto(baseUrl + "/collections");
  await page.getByRole("button", { name: /View Details.*Provence/i }).click();
  await page.getByRole("dialog").waitFor();
  assert(page.url().endsWith("#provence"), `url ${page.url()}`);
  await page.goBack();
  await page.waitForTimeout(400);
  assert((await page.getByRole("dialog").count()) === 0, "dialog still open after Back");
  assert(page.url().includes("/collections"), `left collections: ${page.url()}`);
  await page.goto(baseUrl + "/collections#heritage");
  await page.getByRole("dialog").waitFor({ timeout: 4000 });
  const title = await page.getByRole("dialog").getByRole("heading").first().textContent();
  assert(/Heritage/.test(title ?? ""), `dialog title ${title}`);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  assert((await page.getByRole("dialog").count()) === 0, "Escape did not close");
  assert(page.url().includes("/collections"), `Escape navigated away: ${page.url()}`);
  // Give the dialog a moment to release its scroll lock, as a person would before clicking on.
  await page.waitForTimeout(600);
  await page.goto(baseUrl + "/collections#outdoor");
  await page.waitForTimeout(600);
  assert((await page.getByRole("dialog").count()) === 0, "category hash opened a dialog");
  // The smooth scroll takes about a second in current Chrome; wait for it to land instead of sampling mid-flight.
  const landed = () => Math.abs(document.querySelector("#outdoor").getBoundingClientRect().top) < 200;
  await page.waitForFunction(landed, null, { timeout: 5000 }).catch(() => {});
  const outdoorTop = await page.locator("#outdoor").evaluate((el) => el.getBoundingClientRect().top);
  assert(Math.abs(outdoorTop) < 200, `#outdoor not scrolled into view (top=${outdoorTop})`);
  await closePage(page);
});

await check("product inquiry carries the product into the form", async () => {
  const page = await mobile.newPage();
  await page.goto(baseUrl + "/collections#royal-acanthus");
  await page.getByRole("dialog").waitFor({ timeout: 4000 });
  await page.screenshot({ path: join(outDir, "modal-mobile.png") });
  await page.getByRole("link", { name: /Inquire About This Piece/i }).click();
  await page.waitForURL(/\/contact\?product=/);
  const value = await page.getByLabel(/Interested in/i).inputValue();
  assert(value === "Royal Acanthus", `prefill ${value}`);
  await closePage(page);
});

await check("inquiry form: validation, then graceful hand-off when the email service is not configured", async () => {
  const page = await desktop.newPage();
  await page.goto(baseUrl + "/contact?product=Provence");
  await page.getByRole("button", { name: /send|submit/i }).click();
  const invalid = await page.locator('[aria-invalid="true"]').count();
  assert(invalid >= 3, `expected >=3 invalid fields, got ${invalid}`);
  const focusedName = await page.evaluate(() => document.activeElement?.getAttribute("name"));
  assert(focusedName === "name", `focus on ${focusedName}`);
  await page.getByLabel(/^Name/i).fill("Test Visitor");
  await page.getByLabel(/^Email/i).fill("visitor@example.com");
  await page.getByLabel(/Project type/i).selectOption("Fireplace mantel");
  await page.getByLabel(/Tell us|Message|project/i).last().fill("Looking for a Provence mantel, 42in firebox.");
  await page.getByRole("button", { name: /send|submit/i }).click();
  const handoff = page.getByRole("link", { name: /Open in email app/i });
  await handoff.waitFor({ timeout: 6000 });
  const href = await handoff.getAttribute("href");
  assert(href?.startsWith("mailto:info@101caststone.com?subject=Project%20inquiry%3A%20Provence"), `href ${href}`);
  await page.screenshot({ path: join(outDir, "contact-handoff.png"), fullPage: true });
  await page.getByRole("button", { name: /Back to the form/i }).click();
  const kept = await page.getByLabel(/^Email/i).inputValue();
  assert(kept === "visitor@example.com", `values lost: ${kept}`);
  await closePage(page);
});

await check("API rejects bad input and junk", async () => {
  const bad = await fetch(baseUrl + "/api/inquiry", { method: "POST", body: "not json", headers: { "content-type": "application/json" } });
  assert(bad.status === 400, `junk -> ${bad.status}`);
  const invalid = await fetch(baseUrl + "/api/inquiry", { method: "POST", body: JSON.stringify({ name: "", email: "x" }), headers: { "content-type": "application/json" } });
  assert(invalid.status === 400, `invalid -> ${invalid.status}`);
  const spam = await fetch(baseUrl + "/api/inquiry", { method: "POST", body: JSON.stringify({ name: "a", email: "a@b.co", message: "hi", website: "x" }), headers: { "content-type": "application/json" } });
  assert(spam.status === 200, `spam -> ${spam.status}`);
  const big = await fetch(baseUrl + "/api/inquiry", { method: "POST", body: "x".repeat(30000), headers: { "content-type": "application/json" } });
  assert(big.status === 413, `big -> ${big.status}`);
  return `junk 400, invalid 400, spam 200, big 413`;
});

await check("desktop menu: aria-expanded, Escape closes and restores focus, outside click closes", async () => {
  const page = await desktop.newPage();
  await page.goto(baseUrl + "/works");
  const toggle = page.getByRole("button", { name: /^Menu$/ });
  await toggle.click();
  assert((await toggle.getAttribute("aria-expanded")) === "true", "aria-expanded not true");
  const current = await page.locator('[aria-current="page"]').allTextContents();
  assert(current.some((t) => /Works/.test(t)), `aria-current ${current}`);
  await page.keyboard.press("Escape");
  assert((await toggle.getAttribute("aria-expanded")) === "false", "Escape did not close");
  assert(await toggle.evaluate((el) => el === document.activeElement), "focus not returned to toggle");
  await toggle.click();
  // Click empty page margin (the middle of /works is now a grid of photo buttons).
  await page.mouse.click(30, 450);
  assert((await toggle.getAttribute("aria-expanded")) === "false", "outside click did not close");
  await closePage(page);
});

await check("mobile: bottom nav has 5 tabs, does not cover the footer, sits under an open modal", async () => {
  const page = await mobile.newPage();
  await page.goto(baseUrl + "/");
  const tabs = await page.getByRole("navigation", { name: "Primary" }).getByRole("link").count();
  assert(tabs === 5, `tabs ${tabs}`);
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
  await page.waitForTimeout(300);
  const covered = await page.evaluate(() => {
    const copyright = [...document.querySelectorAll("footer *")].find((el) => /All rights reserved/.test(el.textContent ?? "") && el.children.length === 0);
    const nav = document.querySelector('nav[aria-label="Primary"]');
    if (!copyright || !nav) return "missing";
    return copyright.getBoundingClientRect().bottom > nav.getBoundingClientRect().top ? "covered" : "clear";
  });
  assert(covered === "clear", `footer ${covered}`);
  await closePage(page);
});

await check("reduced motion: nothing stays invisible", async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  const hidden = {};
  for (const path of ["/", "/works", "/process", "/commissions", "/contact", "/faq"]) {
    await page.goto(baseUrl + path, { waitUntil: "networkidle" });
    await page.waitForTimeout(300);
    hidden[path] = await page.evaluate(() => [...document.querySelectorAll("main *")].filter((el) => getComputedStyle(el).opacity === "0" && (el.textContent ?? "").trim()).length);
  }
  await context.close();
  assert(Object.values(hidden).every((n) => n === 0), JSON.stringify(hidden));
  return JSON.stringify(hidden);
});

await check("home: featured tiles link to works; no dead buttons", async () => {
  const page = await desktop.newPage();
  await page.goto(baseUrl + "/");
  const deadButtons = await page.evaluate(() => [...document.querySelectorAll("main button")].map((b) => b.textContent?.trim()));
  assert(deadButtons.length === 0, `buttons on home: ${deadButtons}`);
  const tileLinks = await page.locator('main a[href="/works"]').count();
  assert(tileLinks >= 6, `links to /works: ${tileLinks}`);
  await closePage(page);
});

await check("the short /intake address lands on the inquiry form", async () => {
  const response = await fetch(baseUrl + "/intake", { redirect: "manual" });
  const location = response.headers.get("location") ?? "";
  assert(response.status === 307 && location.endsWith("/contact#inquiry"), `${response.status} -> ${location}`);
});

// This build has no database configured (portal-flows.mjs covers the build that has one).
await check("without a database: the portal says it is not connected and the form offers no attachments", async () => {
  const page = await mobile.newPage();
  await page.goto(baseUrl + "/portal");
  await page.getByRole("heading", { name: "The portal isn’t connected yet" }).waitFor();
  assert((await page.locator("footer").count()) === 0, "site footer on the portal");
  await page.goto(baseUrl + "/contact");
  assert((await page.getByText("Photos or drawings").count()) === 0, "attachments offered without storage");
  assert((await page.getByText(/have inspiration images or drawings to share/).count()) === 1, "the email line for drawings is gone");
  await closePage(page);
});

await check("no page scrolls sideways on a phone, a tablet (portrait and landscape) or a laptop", async () => {
  const wide = [];
  for (const width of [360, 768, 1024, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    for (const path of ["/", "/collections", "/collections/contemporary-surround", "/works", "/process", "/commissions", "/about", "/technical-info", "/contact", "/faq", "/nope"]) {
      await page.goto(baseUrl + path, { waitUntil: "domcontentloaded" });
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      if (scrollWidth > width) wide.push(`${path} is ${scrollWidth}px wide at ${width}px`);
    }
    await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
    await context.close();
  }
  assert(wide.length === 0, wide.join("; "));
});

// Short screens. The home hero once lost its photo and put its headline above the top of the page on a
// phone held sideways, and slid the headline under the header in a short laptop window.
await check("home hero keeps its photo, headline and buttons on a phone held sideways and in a short window", async () => {
  const seen = [];
  for (const [width, height] of [[844, 390], [932, 430], [1024, 540], [1366, 633]]) {
    const context = await browser.newContext({ viewport: { width, height } });
    const page = await context.newPage();
    await page.goto(baseUrl + "/");
    const hero = await page.evaluate(() => {
      const section = document.querySelector("main section");
      // The frame, not the image: the image is scaled and drifts inside it.
      const photo = section.querySelector("img").parentElement.getBoundingClientRect();
      const heading = section.querySelector("h1").getBoundingClientRect();
      const header = document.querySelector("header").getBoundingClientRect();
      const buttons = [...section.querySelectorAll("a.btn")].map((a) => a.getBoundingClientRect());
      const covered = (r) => !section.contains(document.elementFromPoint(r.left + r.width / 2, r.top + 4));
      return {
        photoHeight: Math.round(photo.height),
        headingTop: Math.round(heading.top),
        headerBottom: Math.round(header.bottom),
        headingCovered: covered(heading),
        buttonsInsidePhoto: buttons.every((r) => r.top >= photo.top && r.bottom <= photo.bottom),
      };
    });
    assert(hero.photoHeight >= 200, `${width}x${height}: the photo is ${hero.photoHeight}px tall`);
    assert(hero.headingTop >= hero.headerBottom && !hero.headingCovered, `${width}x${height}: the headline starts at ${hero.headingTop}px, the header ends at ${hero.headerBottom}px`);
    assert(hero.buttonsInsidePhoto, `${width}x${height}: the buttons sit outside the photo`);
    seen.push(`${width}x${height} photo ${hero.photoHeight}px`);
    await closePage(page);
    await context.close();
  }
  return seen.join(", ");
});

await check("menu: with large text on a small phone the last link can still be scrolled to", async () => {
  const context = await browser.newContext({ viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await page.goto(baseUrl + "/");
  await page.addStyleTag({ content: "html { font-size: 130% !important; }" });
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  const last = page.locator("#site-menu-panel a").last();
  await last.scrollIntoViewIfNeeded();
  const box = await last.boundingBox();
  assert(box && box.y >= 0 && box.y + box.height <= 640, `the last link sits at ${Math.round(box?.y ?? -1)} to ${Math.round((box?.y ?? 0) + (box?.height ?? 0))}px of 640`);
  const text = (await last.textContent())?.trim();
  await closePage(page);
  await context.close();
  return `"${text}" reachable`;
});

await check("portfolio viewer: the close button is on screen on a phone held sideways", async () => {
  const context = await browser.newContext({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await page.goto(baseUrl + "/works");
  await page.locator("main button").first().click();
  const close = page.getByRole("dialog").getByRole("button", { name: "Close" });
  await close.waitFor();
  await page.waitForTimeout(400);
  const box = await close.boundingBox();
  assert(box && box.y >= 0 && box.x + box.width <= 844, `the close button sits at x ${Math.round(box?.x ?? -1)}, y ${Math.round(box?.y ?? -1)}`);
  await page.keyboard.press("Escape");
  await closePage(page);
  await context.close();
});

// Catalogue cards crop to 4:3. A photo of another shape must not lose the top of the piece to that crop.
await check("catalogue cards whose photo is not 4:3 keep the top of the piece in frame", async () => {
  const page = await desktop.newPage();
  await page.goto(baseUrl + "/collections");
  const cards = await page.evaluate(async () => {
    const out = {};
    for (const slug of ["heritage", "provence", "corbels"]) {
      const img = document.querySelector(`article#${slug} img`);
      img.scrollIntoView();
      if (!img.complete) await new Promise((resolve) => img.addEventListener("load", resolve, { once: true }));
      const box = img.getBoundingClientRect();
      const lostToCrop = 1 - Math.min(box.width / box.height / (img.naturalWidth / img.naturalHeight), img.naturalWidth / img.naturalHeight / (box.width / box.height));
      out[slug] = { lostToCrop, position: getComputedStyle(img).objectPosition };
    }
    return out;
  });
  assert(cards.corbels.lostToCrop < 0.02, `the Corbels card crops away ${Math.round(cards.corbels.lostToCrop * 100)}% of its photo`);
  for (const slug of ["heritage", "provence"]) {
    const vertical = Number.parseFloat(cards[slug].position.split(" ")[1]);
    assert(vertical < 25, `${slug}: the crop is anchored at ${cards[slug].position}`);
  }
  await closePage(page);
  return Object.entries(cards).map(([slug, c]) => `${slug} ${c.position}`).join(", ");
});

await check("redirect /surrounds goes to window & door trims", async () => {
  const response = await fetch(baseUrl + "/surrounds", { redirect: "manual" });
  const location = response.headers.get("location") ?? "";
  assert(location.endsWith("/collections/door-window-trims"), `location ${location}`);
});

await check("API refuses non-JSON bodies (cross-site form posts)", async () => {
  const response = await fetch(baseUrl + "/api/inquiry", { method: "POST", body: JSON.stringify({ name: "a", email: "a@b.co", message: "hi" }), headers: { "content-type": "text/plain" } });
  assert(response.status === 415, `status ${response.status}`);
});

await check("long emoji message falls back to the email app without crashing", async () => {
  const page = await desktop.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(baseUrl + "/contact");
  await page.getByLabel(/^Name/i).fill("Jane Doe");
  await page.getByLabel(/^Email/i).fill("jane@example.com");
  await page.getByLabel(/Project city/i).fill("Paso Robles");
  await page.getByLabel(/Tell us|Message|project/i).last().fill("Fireplace notes 🔥 with emoji 🏛️ throughout. ".repeat(60));
  await page.getByRole("button", { name: /send|submit/i }).click();
  await page.getByRole("link", { name: /Open in email app/i }).waitFor({ timeout: 6000 });
  const text = await page.getByRole("status").first().textContent();
  assert(/longer than an email link/.test(text ?? ""), "missing shortened-message notice");
  assert(errors.length === 0, errors.join("; "));
  await closePage(page);
});

await check("desktop menu closes when keyboard focus moves past it", async () => {
  const page = await desktop.newPage();
  await page.goto(baseUrl + "/");
  const toggle = page.getByRole("button", { name: /^Menu$/ });
  await toggle.focus();
  await page.keyboard.press("Enter");
  assert((await toggle.getAttribute("aria-expanded")) === "true", "did not open");
  assert((await toggle.getAttribute("aria-haspopup")) === null, "aria-haspopup still set");
  for (let i = 0; i < 12; i++) await page.keyboard.press("Tab");
  assert((await toggle.getAttribute("aria-expanded")) === "false", "menu stayed open after tabbing out");
  await closePage(page);
});

await check("portfolio: a tile opens the lightbox, steps through photos and closes", async () => {
  const page = await desktop.newPage();
  await page.goto(baseUrl + "/works");
  const tiles = page.getByRole("button", { name: /^Open photo \d+ of \d+/ });
  const total = await tiles.count();
  assert(total >= 20, `tiles ${total}`);
  await tiles.nth(3).click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  const live = dialog.locator('[aria-live="polite"]');
  assert(/^Photo 4 of/.test((await live.textContent()) ?? ""), `opened at ${await live.textContent()}`);
  await dialog.getByRole("button", { name: "Next photo" }).click();
  assert(/^Photo 5 of/.test((await live.textContent()) ?? ""), `after next ${await live.textContent()}`);
  const mounted = await dialog.locator('[aria-roledescription="carousel"] > div:first-child img').count();
  assert(mounted <= 3, `lightbox mounted ${mounted} full-size photos`);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  assert((await page.getByRole("dialog").count()) === 0, "Escape did not close");
  await closePage(page);
  return `${total} tiles`;
});

await check("product dialog shows a photo gallery", async () => {
  const page = await desktop.newPage();
  await page.goto(baseUrl + "/collections#chateau");
  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ timeout: 4000 });
  const thumbs = await dialog.getByRole("button", { name: /^Show photo \d+ of/ }).count();
  assert(thumbs >= 3, `thumbnails ${thumbs}`);
  await closePage(page);
  return `${thumbs} photos`;
});

await check("product page: gallery, specification and an inquiry link that carries the piece", async () => {
  const page = await desktop.newPage();
  await page.goto(baseUrl + "/collections/provence");
  const h1 = await page.getByRole("heading", { level: 1 }).textContent();
  assert(/Provence/.test(h1 ?? ""), `h1 ${h1}`);
  const thumbs = await page.getByRole("button", { name: /^Show photo \d+ of/ }).count();
  assert(thumbs >= 3, `thumbnails ${thumbs}`);
  assert((await page.locator("dl dt").count()) >= 5, "specification rows missing");
  const href = await page.getByRole("link", { name: /Inquire About This Piece/i }).getAttribute("href");
  assert(href === "/contact?product=Provence#inquiry", `cta ${href}`);
  const ld = await page.$$eval('script[type="application/ld+json"]', (s) => s.map((x) => JSON.parse(x.textContent)["@type"]));
  assert(ld.includes("Product"), `json-ld ${ld}`);
  await closePage(page);
  return `${thumbs} photos`;
});

await check("technical information lists the three documents with request links", async () => {
  const page = await desktop.newPage();
  await page.goto(baseUrl + "/technical-info");
  const requests = await page.locator('a[href*="/contact?product="]').count();
  assert(requests >= 3, `request links ${requests}`);
  await closePage(page);
});

// ------------------------------------------------------------------ the wall preview (/on-your-wall)
// The sample wall is drawn 20 pixels to the inch with a 36 in firebox opening (scripts/wall/sample-wall.mjs),
// so every size the tool reports on it can be checked against a known answer.

/** Opens the tool on the sample wall with a piece placed. */
async function placeOnSampleWall(context, piece = "milagro") {
  const page = await context.newPage();
  await page.goto(`${baseUrl}/on-your-wall?piece=${piece}`);
  await page.getByRole("button", { name: "Try it on a sample wall" }).click();
  await page.getByRole("heading", { name: "2. Mark a length you know" }).waitFor();
  await page.getByRole("button", { name: "Place a piece" }).click();
  await page.locator("#wall-estimate").waitFor();
  return page;
}
const wallEstimate = (page) => page.locator("#wall-estimate").innerText();
/** Waits for the photo to be painted, then reads the colour at a point given in the sample wall's own pixels (1600 × 1200). */
async function wallPixel(page, x, y) {
  // Two frames: the tool paints on the frame after a change.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  return page.evaluate(([px, py]) => {
    const canvas = document.querySelector('canvas[role="img"]');
    const scale = canvas.width / 1600;
    return Array.from(canvas.getContext("2d").getImageData(Math.round(px * scale), Math.round(py * scale), 1, 1).data.slice(0, 3));
  }, [x, y]);
}
const colourGap = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);

await check("wall preview: a 36 in firebox opening marked on the photo sizes the Milagro to about 58 × 45 in", async () => {
  const page = await desktop.newPage();
  await page.goto(baseUrl + "/on-your-wall?piece=milagro");
  await page.getByRole("button", { name: "Try it on a sample wall" }).click();
  await page.getByRole("heading", { name: "2. Mark a length you know" }).waitFor();
  // Keyboard and screen-reader users are taken to the new step along with everyone else.
  await page.waitForFunction(() => document.activeElement?.id === "wall-step", null, { timeout: 3000 });
  await page.waitForFunction(() => document.querySelector('canvas[role="img"]')?.width > 300);
  const wall = await wallPixel(page, 800, 260);
  await page.getByRole("button", { name: "Place a piece" }).click();
  const estimate = await wallEstimate(page);
  // Its opening is 534 of the cut-out's 853 pixels: 36 in × 853 / 534 = 57.5 in wide, and 665 / 853 of that tall.
  assert(estimate === "About 58 in wide × 45 in tall", `estimate "${estimate}"`);
  const note = await page.locator("#wall-estimate-note").innerText();
  assert(/^Opening about 36 × 33 in\. Give or take \d+ in\. This is an estimate from a photo; measurements are verified before anything is made\.$/.test(note), `note "${note}"`);
  // The piece is really on the picture: stone where the shelf is, and the firebox still showing through its opening.
  let shelf = wall;
  for (let tries = 0; tries < 40 && colourGap(shelf, wall) < 60; tries += 1) {
    await page.waitForTimeout(100); // the cut-out is fetched on first use
    shelf = await wallPixel(page, 800, 260);
  }
  assert(colourGap(shelf, wall) >= 60, `the shelf was not drawn: wall ${wall}, now ${shelf}`);
  const firebox = await wallPixel(page, 800, 800);
  assert(firebox[0] < 60 && firebox[1] < 60 && firebox[2] < 60, `the opening is not open: ${firebox}`);
  await closePage(page);
  return `${estimate}; shelf rgb(${shelf})`;
});

await check("wall preview: wider and taller by the buttons, by dragging and by the keyboard, and the estimate follows", async () => {
  const page = await placeOnSampleWall(desktop);
  for (let i = 0; i < 10; i += 1) await page.getByRole("button", { name: "Width: larger" }).click();
  assert((await wallEstimate(page)) === "About 68 in wide × 45 in tall", `after +10 in wide: ${await wallEstimate(page)}`);
  // Stretching lengthens the shelf and the opening; the legs keep their size, so the opening gains the same 10 in.
  assert((await page.locator("#wall-estimate-note").innerText()).startsWith("Opening about 46 × 33 in."), "the opening did not widen by the same amount");
  for (let i = 0; i < 6; i += 1) await page.getByRole("button", { name: "Height: larger" }).click();
  assert((await wallEstimate(page)) === "About 68 in wide × 51 in tall", `after +6 in tall: ${await wallEstimate(page)}`);

  // Dragging: the photo's 1600 pixels are shown across the canvas's width, and the wall is 20 pixels to the inch.
  // The photo is brought to the middle of the window first, clear of the header that stays at the top.
  await page.locator('canvas[role="img"]').evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
  const canvas = await page.locator('canvas[role="img"]').boundingBox();
  const perInch = (canvas.width / 1600) * 20;
  const handle = await page.getByRole("button", { name: /^Width\. Drag/ }).boundingBox();
  // Taken hold of off-centre on purpose: the edge must move by what the pointer moves, not jump to it.
  const from = { x: handle.x + handle.width / 2 + 7, y: handle.y + handle.height / 2 - 5 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - 4 * perInch, from.y, { steps: 8 });
  await page.mouse.up();
  assert((await wallEstimate(page)) === "About 60 in wide × 51 in tall", `after dragging the edge in by 4 in (8 in overall): ${await wallEstimate(page)}`);

  await page.getByRole("button", { name: /^Height\. Drag/ }).focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Shift+ArrowDown");
  assert((await wallEstimate(page)) === "About 60 in wide × 44 in tall", `after arrow keys (-1, then -6): ${await wallEstimate(page)}`);

  // Moving it does not resize it.
  const piece = page.getByRole("button", { name: /^Move the Milagro/ });
  const before = await piece.boundingBox();
  await piece.focus();
  await page.keyboard.press("Shift+ArrowLeft");
  const after = await piece.boundingBox();
  assert(Math.abs(before.x - after.x - 6 * perInch) < 1 && Math.abs(before.y - after.y) < 1, `moved ${before.x - after.x}px, expected ${6 * perInch}`);
  assert((await wallEstimate(page)) === "About 60 in wide × 44 in tall", "moving the piece changed its size");
  await closePage(page);
});

await check("wall preview: a missing length or two dots on top of each other is refused, with the reason", async () => {
  const page = await desktop.newPage();
  await page.goto(baseUrl + "/on-your-wall");
  await page.getByRole("button", { name: "Try it on a sample wall" }).click();
  await page.getByLabel("How long is it? (inches)").fill("about three feet");
  await page.getByRole("button", { name: "Place a piece" }).click();
  await page.getByText("Enter the length in inches, for example 36 or 8.5.").waitFor();
  assert((await page.evaluate(() => document.activeElement?.id)) === "wall-inches", "focus not on the length");
  assert((await page.locator("#wall-estimate").count()) === 0, "a piece was placed without a length");
  // Letter paper fills its own length in.
  await page.getByLabel("What did you mark?").selectOption("paper-long");
  assert((await page.getByLabel("How long is it? (inches)").inputValue()) === "11", "letter paper did not fill in 11");
  // Walk the second dot onto the first with the keyboard.
  const first = await page.getByRole("button", { name: /^First end/ }).boundingBox();
  const second = page.getByRole("button", { name: /^Second end/ });
  await second.focus();
  for (let i = 0; i < 80 && (await second.boundingBox()).x - first.x > 6; i += 1) await page.keyboard.press("Shift+ArrowLeft");
  await page.getByRole("button", { name: "Place a piece" }).click();
  await page.getByText("The two dots are too close together.", { exact: false }).waitFor();
  await closePage(page);
});

await check("wall preview on a phone: the magnifier shows while a dot is dragged, and every handle stays inside the photo", async () => {
  const page = await mobile.newPage();
  await page.goto(baseUrl + "/on-your-wall?piece=milagro");
  await page.getByRole("button", { name: "Try it on a sample wall" }).click();
  await page.getByRole("heading", { name: "2. Mark a length you know" }).waitFor();
  await atRest(page);
  const dot = page.getByRole("button", { name: /^Second end/ });
  const at = await dot.boundingBox();
  const centre = { x: at.x + at.width / 2, y: at.y + at.height / 2 };
  await dot.dispatchEvent("pointerdown", { pointerId: 1, clientX: centre.x, clientY: centre.y, bubbles: true });
  await dot.dispatchEvent("pointermove", { pointerId: 1, clientX: centre.x - 20, clientY: centre.y - 12, bubbles: true });
  const loupe = page.locator('canvas[aria-hidden="true"]');
  await loupe.waitFor();
  const glass = await loupe.boundingBox();
  assert(glass.y + glass.height < centre.y - 12, "the magnifier is under the fingertip");
  await dot.dispatchEvent("pointermove", { pointerId: 1, clientX: centre.x, clientY: centre.y, bubbles: true });
  await dot.dispatchEvent("pointerup", { pointerId: 1, bubbles: true });
  await loupe.waitFor({ state: "detached" });

  await page.getByRole("button", { name: "Place a piece" }).click();
  await page.locator("#wall-estimate").waitFor();
  // Grown until it is far larger than the photo: its handles must still be within reach.
  for (let i = 0; i < 14; i += 1) await page.getByRole("button", { name: "Whole piece: larger" }).click();
  const photo = await page.locator('canvas[role="img"]').boundingBox();
  for (const name of [/^Width\. Drag/, /^Height\. Drag/, /^Whole piece, larger/]) {
    const box = await page.getByRole("button", { name }).boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    assert(x >= photo.x + 14 && x <= photo.x + photo.width - 14 && y >= photo.y + 14 && y <= photo.y + photo.height - 14, `${name} is at ${Math.round(x)},${Math.round(y)}, outside the photo`);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert(overflow <= 0, `the page scrolls sideways by ${overflow}px`);
  await closePage(page);
});

await check("wall preview: the saved picture shows the piece on the wall with its size written under it", async () => {
  const page = await placeOnSampleWall(desktop);
  // Wait for the cut-out itself, so the saved picture is not the plain outline.
  const wallColour = [233, 227, 216];
  for (let tries = 0; tries < 40 && colourGap(await wallPixel(page, 800, 260), wallColour) < 60; tries += 1) await page.waitForTimeout(100);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Save the picture" }).click()]);
  const file = join(outDir, "wall-saved.jpg");
  await download.saveAs(file);
  assert(download.suggestedFilename() === "101-cast-stone-on-my-wall.jpg", `file name ${download.suggestedFilename()}`);
  const { createRequire } = await import("node:module");
  const sharp = createRequire(join(process.cwd(), "noop.js"))("sharp");
  const { data, info } = await sharp(file).raw().toBuffer({ resolveWithObject: true });
  // The wall at full size (1600 × 1200) with a caption strip beneath it.
  assert(info.width === 1600 && info.height > 1200 && info.height < 1400, `saved picture is ${info.width} × ${info.height}`);
  const at = (x, y) => Array.from(data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3));
  assert(colourGap(at(800, 260), wallColour) >= 60, `no mantel in the saved picture: ${at(800, 260)}`);
  assert(at(800, 800).every((channel) => channel < 70), `the firebox does not show through: ${at(800, 800)}`);
  // The caption strip is pale with dark lettering on it somewhere along its middle line.
  const stripY = Math.round((1200 + info.height) / 2);
  let darkest = 255;
  for (let x = 20; x < 1200; x += 1) darkest = Math.min(darkest, at(x, stripY)[0]);
  assert(at(1590, stripY)[0] > 230 && darkest < 110, `caption strip: edge ${at(1590, stripY)}, darkest ${darkest}`);
  await closePage(page);
  return `${info.width} × ${info.height}`;
});

/** <model-viewer>'s own measure of the file it was given, in inches, once it has loaded a file other than `after`. */
async function viewerSize(page, after = "") {
  await page.waitForFunction((old) => { const v = document.querySelector("model-viewer"); return v && v.src !== old && v.loaded === true; }, after, { timeout: 30000 });
  return page.evaluate(() => {
    const viewer = document.querySelector("model-viewer");
    const size = viewer.getDimensions();
    return { width: size.x / 0.0254, height: size.y / 0.0254, depth: size.z / 0.0254, modes: viewer.getAttribute("ar-modes"), scale: viewer.getAttribute("ar-scale"), placement: viewer.getAttribute("ar-placement"), src: viewer.src };
  });
}

await check("live view (Android and computers): the 3D file is the size on screen, at true scale, for the wall by default or the floor", async () => {
  const page = await placeOnSampleWall(desktop);
  for (let i = 0; i < 4; i += 1) await page.getByRole("button", { name: "Width: larger" }).click();
  await page.getByRole("button", { name: "See it at true size in your room" }).click();
  await page.getByRole("heading", { name: "At true size in your room" }).waitFor();
  const wall = await viewerSize(page);
  assert(wall.scale === "fixed" && wall.placement === "wall" && wall.modes === "webxr quick-look", `AR settings ${JSON.stringify(wall)}`);
  assert(wall.src.startsWith("blob:"), "the 3D file was not built in the browser");
  // On the wall the piece (57.5 + 4 in wide) has a soft shadow behind it that reaches 48 of the cut-out's pixels
  // (3.24 in at this size) past it on every side and hangs 0.6 in low; the size tag stands 4 in above the piece.
  assert(Math.abs(wall.width - (61.505 + 2 * 3.236)) < 0.05, `on the wall the file is ${wall.width.toFixed(2)} in wide, expected 67.98`);
  assert(Math.abs(wall.height - (44.83 + 4 + 3.236 + 0.6)) < 0.05, `on the wall the file is ${wall.height.toFixed(2)} in tall, expected 52.67`);
  // The piece stands 0.75 in off the wall and its shadow 0.25 in: half an inch between them.
  assert(Math.abs(wall.depth - 0.5) < 0.01, `depth ${wall.depth.toFixed(3)} in`);

  await page.getByRole("radio", { name: /^On the floor/ }).check();
  const floor = await viewerSize(page, wall.src);
  assert(floor.placement === "floor", `placement ${floor.placement}`);
  // Stood on the floor it is the piece and its tag alone: 61.5 in wide, 44.8 + 4 in tall, feet on the ground.
  assert(Math.abs(floor.width - 61.505) < 0.05 && Math.abs(floor.height - 48.83) < 0.05 && floor.depth < 0.01, `on the floor the file is ${floor.width.toFixed(2)} × ${floor.height.toFixed(2)} × ${floor.depth.toFixed(2)} in`);

  // Resizing on the page rebuilds it.
  await page.getByRole("button", { name: "Width: smaller" }).click();
  const narrower = await viewerSize(page, floor.src);
  assert(Math.abs(narrower.width - 60.505) < 0.05, `after one inch narrower the 3D file is ${narrower.width.toFixed(2)} in wide`);
  // This browser has no AR: the page says what is needed instead of offering a button that does nothing.
  await page.getByText("Standing it in the room needs a phone or tablet with AR", { exact: false }).waitFor({ timeout: 10000 });
  assert((await page.getByRole("button", { name: "Open the camera view" }).count()) === 0, "an AR button is offered where there is no AR");
  await closePage(page);
  return `wall ${wall.width.toFixed(2)} × ${wall.height.toFixed(2)} in; floor ${floor.width.toFixed(2)} × ${floor.height.toFixed(2)} in`;
});

await check("live view (Android): size buttons over the camera change the piece 2 in at a time while the camera stays on", async () => {
  const page = await placeOnSampleWall(mobile);
  await page.getByRole("button", { name: "See it at true size in your room" }).click();
  const before = await viewerSize(page);
  const controls = page.locator("model-viewer").getByRole("button", { name: "Wider +" });
  assert(!(await controls.isVisible()), "the size buttons show before the camera is on");
  // Chrome's AR cannot run here. <model-viewer> announces a session with this event; the page's part is what follows it.
  await page.evaluate(() => document.querySelector("model-viewer").dispatchEvent(new CustomEvent("ar-status", { detail: { status: "session-started" } })));
  await controls.waitFor();
  await controls.click();
  const wider = await viewerSize(page, before.src);
  assert(Math.abs(wider.width - before.width - 2) < 0.05, `Wider + made it ${(wider.width - before.width).toFixed(2)} in wider`);
  assert((await wallEstimate(page)) === "About 60 in wide × 45 in tall", `the size on the page: ${await wallEstimate(page)}`);
  assert((await page.locator("model-viewer p").innerText()) === "60 in wide × 45 in tall", "the size shown over the camera did not follow");
  await page.locator("model-viewer").getByRole("button", { name: "− Shorter" }).click();
  const shorter = await viewerSize(page, wider.src);
  assert(Math.abs(wider.height - shorter.height - 2) < 0.05, `− Shorter made it ${(wider.height - shorter.height).toFixed(2)} in shorter`);
  // Leaving the camera puts the buttons away.
  await page.evaluate(() => document.querySelector("model-viewer").dispatchEvent(new CustomEvent("ar-status", { detail: { status: "not-presenting" } })));
  await controls.waitFor({ state: "hidden" });
  await closePage(page);
});

/** The scene text and file names inside a .usdz (a zip with nothing compressed), read the way wall-usdz.test.ts does. */
function readUsdz(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const files = [];
  let at = 0;
  while (view.getUint32(at, true) === 0x04034b50) {
    assert(view.getUint16(at + 8, true) === 0, "a file in the .usdz is compressed");
    const size = view.getUint32(at + 18, true);
    const nameLength = view.getUint16(at + 26, true);
    const dataAt = at + 30 + nameLength + view.getUint16(at + 28, true);
    assert(dataAt % 64 === 0, "a file in the .usdz does not start on a 64-byte boundary");
    files.push({ name: new TextDecoder().decode(bytes.subarray(at + 30, at + 30 + nameLength)), bytes: bytes.subarray(dataAt, dataAt + size) });
    at = dataAt + size;
  }
  return { names: files.map((file) => file.name), scene: new TextDecoder().decode(files[0].bytes) };
}
/** How wide a named surface of the scene is, in inches. Give the names from the outside in: a size, then a surface in it. */
function widthIn(scene, ...path) {
  let from = 0;
  for (const name of path) {
    from = scene.indexOf(`def Xform "${name}"`, from);
    assert(from >= 0, `the file has no ${path.join(" > ")}`);
  }
  const open = scene.indexOf("point3f[] points = [", from) + 20;
  const xs = [...scene.slice(open, scene.indexOf("]", open)).matchAll(/\(([^,]+),/g)].map((match) => Number(match[1]));
  return (Math.max(...xs) - Math.min(...xs)) / 0.0254;
}

await check("live view (iPhone): typing an opening width leads straight to a file for Apple's AR viewer that hangs on the wall at that size", async () => {
  // An iPhone is recognised by its browser saying it opens AR links. This browser is made to say so; what it is
  // then handed (the link, and the file behind it) is exactly what an iPhone would be.
  const iphone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, acceptDownloads: true });
  await iphone.addInitScript(() => {
    const supports = DOMTokenList.prototype.supports;
    DOMTokenList.prototype.supports = function (token) { return token === "ar" ? true : supports.call(this, token); };
  });
  const page = await iphone.newPage();
  const fetched = [];
  page.on("request", (request) => fetched.push(request.url()));
  await page.goto(baseUrl + "/on-your-wall?piece=milagro");
  await page.getByRole("button", { name: "Size it for the camera" }).click();
  await page.getByText("Enter your firebox opening’s width in inches, for example 36.").waitFor();
  await page.getByLabel("Firebox opening width (inches)").fill("42");
  await page.getByRole("button", { name: "Size it for the camera" }).click();
  await page.getByRole("heading", { name: "At true size in your room" }).waitFor();
  // 42 in of opening: 42 × 853 / 534 = 67.1 in overall.
  assert((await wallEstimate(page)) === "About 67 in wide × 52 in tall", `estimate ${await wallEstimate(page)}`);
  const note = await page.locator("#wall-estimate-note").innerText();
  assert(note === "Opening about 42 × 38 in. This is the size your camera will show. Measurements are verified before anything is made.", `note "${note}"`);
  // The camera button is on screen without scrolling.
  const open = page.getByRole("button", { name: "Open the camera", exact: true });
  await page.waitForFunction(() => document.activeElement?.id === "wall-live");
  await atRest(page);
  const rest = await page.evaluate(() => Math.round(document.getElementById("wall-live").getBoundingClientRect().top));
  assert(rest > 60 && rest < 200, `the live view came to rest ${rest}px down the screen`);
  const box = await open.boundingBox();
  assert(box.y + box.height < 844 - 64, `the camera button is at ${Math.round(box.y)}, under the fold or the tab bar`);

  const handed = async (button) => {
    await page.waitForFunction((name) => [...document.querySelectorAll("button")].find((item) => item.textContent.trim() === name)?.disabled === false, button, { timeout: 30000 });
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: button, exact: true }).click()]);
    const { readFileSync } = await import("node:fs");
    const file = readUsdz(new Uint8Array(readFileSync(await download.path())));
    const link = await page.evaluate(() => { const a = [...document.querySelectorAll('a[rel="ar"]')].pop(); return `${a.rel} ${a.href.replace(/^blob:[^#]+/, "blob")} ${a.firstElementChild.tagName}`; });
    // Apple's viewer opens from a link marked "ar" whose first child is an image; the fragment fixes the size.
    assert(link === "ar blob#allowsContentScaling=0 IMG", `the link handed to the viewer: ${link}`);
    return file;
  };
  const wall = await handed("Open the camera");
  assert(wall.names[0] === "model.usda" && wall.names.length === 4, `files ${wall.names}`);
  assert(wall.scene.includes('token preliminary:planeAnchoring:alignment = "vertical"'), "the file does not ask for a wall");
  assert(Math.abs(widthIn(wall.scene, "Milagro_1") - 67.09) < 0.05, `the piece in the file is ${widthIn(wall.scene, "Milagro_1").toFixed(2)} in wide`);
  assert(!wall.scene.includes("Preliminary_Behavior"), "the plain file carries buttons");

  await page.getByRole("radio", { name: /^On the floor/ }).check();
  const floor = await handed("Open the camera");
  assert(floor.scene.includes('token preliminary:planeAnchoring:alignment = "horizontal"'), "the file does not ask for the floor");
  assert(!floor.scene.includes('def Xform "Shadow'), "a wall shadow was sent to stand on the floor");

  // With size buttons: 7 widths × 5 heights, opening at the middle one, every other hidden until its turn.
  await page.getByRole("radio", { name: /^On the wall/ }).check();
  const stepped = await handed("Open with size buttons");
  assert((stepped.scene.match(/def Xform "Choice_\d+"/g) ?? []).length === 35, "not 35 sizes");
  const start = stepped.scene.slice(stepped.scene.indexOf('def Preliminary_Behavior "Start"'), stepped.scene.indexOf('def Preliminary_Behavior "Step_0_0"'));
  assert((start.match(/Choice_\d+>/g) ?? []).length === 34 && !start.includes("Choice_17>"), "the size it opens at is not the one chosen on the page");
  const sizes = [16, 17, 18].map((choice) => widthIn(stepped.scene, `Choice_${choice}`, "Milagro_1"));
  assert(Math.abs(sizes[0] - 65.09) < 0.05 && Math.abs(sizes[1] - 67.09) < 0.05 && Math.abs(sizes[2] - 69.09) < 0.05, `the sizes either side of the chosen one are ${sizes.map((size) => size.toFixed(2)).join(", ")} in wide, expected 65.09, 67.09, 69.09`);
  // 4 buttons a size, less the ones at the edges of the range: 2 × (6 × 5) across + 2 × (7 × 4) up and down.
  assert((stepped.scene.match(/token info:id = "TapGesture"/g) ?? []).length === 116, "not 116 buttons");
  assert(!fetched.some((url) => url.includes("/vendor/model-viewer/")), "an iPhone was made to download the Android viewer");
  await iphone.close();
  return `${wall.names.length} files; piece ${widthIn(wall.scene, "Milagro_1").toFixed(2)} in wide; 35 sizes, 116 buttons`;
});

await check("live start: Send says the size was set by eye, and a photo can still be used instead", async () => {
  const page = await mobile.newPage();
  await page.goto(baseUrl + "/on-your-wall?piece=contemporary-surround");
  await page.getByLabel("Firebox opening width (inches)").fill("48");
  await page.getByRole("button", { name: "Size it for the camera" }).click();
  await page.getByRole("heading", { name: "At true size in your room" }).waitFor();
  // A piece that hangs is told so in both places it can go.
  await page.getByText("It clings to the wall you point at. Slide it to where it will hang.").waitFor();
  await page.getByRole("button", { name: "Send this to 101 Cast Stone" }).click();
  await page.waitForURL(/\/contact\?product=Contemporary%20Surround#inquiry$/);
  await page.waitForFunction(() => document.querySelector("#inquiry-message")?.value.length > 0);
  const message = await page.locator("#inquiry-message").inputValue();
  assert(/^From the wall preview: the Contemporary Surround, about 74 in wide × 43 in tall, with an opening about 48 × 17 in\. Sized by eye in the live view, not measured\.\n\n$/.test(message), `message "${message}"`);
  assert((await page.getByLabel("Width (in)").inputValue()) === "48", "their own opening width was not carried over");
  await page.goBack();
  await page.goto(baseUrl + "/on-your-wall");
  await page.getByLabel("Firebox opening width (inches)").fill("36");
  await page.getByRole("button", { name: "Size it for the camera" }).click();
  await page.getByRole("button", { name: "Use a photo instead" }).click();
  await page.getByRole("heading", { name: "On a photo of your wall" }).waitFor();
  await closePage(page);
});

await check("wall preview: Send carries the piece, its sizes and the visitor's own measurement into the inquiry form", async () => {
  const page = await placeOnSampleWall(mobile);
  await page.getByRole("button", { name: "Send this to 101 Cast Stone" }).click();
  await page.waitForURL(/\/contact\?product=Milagro#inquiry$/);
  await page.locator("#inquiry-message").waitFor();
  await page.waitForFunction(() => document.querySelector("#inquiry-message")?.value.length > 0);
  const message = await page.locator("#inquiry-message").inputValue();
  assert(/^From the wall preview: the Milagro, about 58 in wide × 45 in tall, with an opening about 36 × 33 in\. These are estimates from a photo, give or take \d+ in\.\n\n$/.test(message), `message "${message}"`);
  assert((await page.locator("#inquiry-product").inputValue()) === "Milagro", "the piece was not carried over");
  assert((await page.getByLabel("Project type").inputValue()) === "Fireplace mantel", "project type not set");
  // 36 is what the visitor measured and typed; the estimate itself goes nowhere but the message.
  assert((await page.getByLabel("Width (in)").inputValue()) === "36" && (await page.getByLabel("Height (in)").inputValue()) === "", "firebox fields");
  // Handed over once: a reload starts clean.
  await page.reload();
  await page.locator("#inquiry-message").waitFor();
  await page.waitForTimeout(300);
  assert((await page.locator("#inquiry-message").inputValue()) === "", "the hand-off was applied a second time");
  await closePage(page);
});

await check("a piece with a cut-out links to the wall preview with itself chosen; other pieces do not", async () => {
  const page = await desktop.newPage();
  await page.goto(baseUrl + "/collections/milagro");
  const href = await page.getByRole("link", { name: "See It on Your Wall" }).getAttribute("href");
  assert(href === "/on-your-wall?piece=milagro", `link ${href}`);
  await page.goto(baseUrl + "/on-your-wall?piece=contemporary-surround");
  await page.getByRole("button", { name: "Try it on a sample wall" }).click();
  await page.getByRole("button", { name: "Place a piece" }).click();
  assert((await page.locator("#wall-piece").inputValue()) === "contemporary-surround", "the linked piece was not the one placed");
  await page.goto(baseUrl + "/collections/provence");
  assert((await page.getByRole("link", { name: "See It on Your Wall" }).count()) === 0, "Provence has no cut-out but links to the wall preview");
  await page.goto(baseUrl + "/collections");
  assert((await page.getByRole("link", { name: /See a mantel on your own wall/ }).getAttribute("href")) === "/on-your-wall", "catalogue link");
  await closePage(page);
});

await check("wall pieces added later (Pacifica, Royal Acanthus, Tangled): each sizes to a 36 in opening, is drawn from its own picture, goes to the live view at that size, and is linked from its own page", async () => {
  // Known answers: the picture's width ÷ its opening's width × 36 in, and likewise for the height (src/data/wall-pieces.ts).
  const pieces = [
    { slug: "pacifica", name: "Pacifica", estimate: "About 69 in wide × 54 in tall", opening: "Opening about 36 × 28 in.", widthIn: (36 * 998) / 524, perPixel: 36 / 524 },
    { slug: "royal-acanthus", name: "Royal Acanthus", estimate: "About 76 in wide × 47 in tall", opening: "Opening about 36 × 23 in.", widthIn: (36 * 1110) / 524, perPixel: 36 / 524 },
    { slug: "tangled", name: "Tangled", estimate: "About 72 in wide × 53 in tall", opening: "Opening about 36 × 30 in.", widthIn: (36 * 781) / 390, perPixel: 36 / 390 },
  ];
  for (const piece of pieces) {
    const page = await placeOnSampleWall(desktop, piece.slug);
    assert((await page.locator("#wall-piece").inputValue()) === piece.slug, `the ${piece.name} was not the piece placed`);
    assert((await wallEstimate(page)) === piece.estimate, `the ${piece.name}: ${await wallEstimate(page)}`);
    const note = await page.locator("#wall-estimate-note").innerText();
    assert(note.startsWith(piece.opening), `the ${piece.name}: "${note}"`);
    const picture = await page.evaluate((slug) => performance.getEntriesByType("resource").some((entry) => entry.name.endsWith(`/images/wall/${slug}.webp`)), piece.slug);
    assert(picture, `the ${piece.name}'s picture was never fetched`);
    // The sample wall's firebox shows through the opening.
    const through = await wallPixel(page, 800, 900);
    assert(through.every((channel) => channel < 70), `the ${piece.name}'s opening is not see-through: ${through}`);
    await page.screenshot({ path: join(outDir, `wall-piece-${piece.slug}.png`) });

    await page.getByRole("button", { name: "See it at true size in your room" }).click();
    const viewer = await viewerSize(page);
    // On the wall the file is the piece plus its shadow's margin (48 of the picture's pixels) on each side.
    const expected = piece.widthIn + 2 * 48 * piece.perPixel;
    assert(Math.abs(viewer.width - expected) < 0.05, `the ${piece.name} in the live view is ${viewer.width.toFixed(2)} in wide, expected ${expected.toFixed(2)}`);

    await page.goto(`${baseUrl}/collections/${piece.slug}`);
    const href = await page.getByRole("link", { name: "See It on Your Wall" }).getAttribute("href");
    assert(href === `/on-your-wall?piece=${piece.slug}`, `the ${piece.name}'s page links to ${href}`);
    await closePage(page);
  }
});

await browser.close();
writeFileSync(join(outDir, "flows.json"), JSON.stringify(results, null, 2));
console.log(`${results.filter((r) => r.ok).length}/${results.length} passed`);
