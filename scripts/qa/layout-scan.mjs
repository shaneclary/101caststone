// Layout scan: finds text and controls that are cut off, covered, off-screen or impossible to scroll to,
// on every route in the sitemap at many screen sizes, and in the opened menu, product dialog, photo viewer
// and inquiry form. It looks at what flows.mjs's sideways-scroll check cannot see: content a parent clips,
// a bar covers, or a fixed box holds off-screen (a hero with no photo on a phone held sideways was one).
// Usage (against a running build): node scripts/qa/layout-scan.mjs <baseUrl> [sizes] [routes]
//   sizes and routes are optional comma-separated filters, e.g. 844x390,360x640@1.3 /,/works
// Exits 1 when anything other than an intended three-line clamp is found. The full run takes about ten minutes.
import { launchBrowser } from "./browser.mjs";

const base = process.argv[2] ?? "http://localhost:3001";
const onlyViewports = process.argv[3] ? process.argv[3].split(",") : null;
const onlyRoutes = process.argv[4] ? process.argv[4].split(",") : null;

const sitemap = await (await fetch(base + "/sitemap.xml")).text();
const allRoutes = [...[...sitemap.matchAll(/<loc>https:\/\/101caststone\.com([^<]*)<\/loc>/g)].map((m) => m[1] || "/"), "/nope"];
const routes = onlyRoutes ?? allRoutes;

// [label, width, height, touch, text scale]
const allViewports = [
  // phones, upright
  ["320x568", 320, 568, true],
  ["360x740", 360, 740, true],
  ["390x844", 390, 844, true],
  ["412x915", 412, 915, true],
  ["390x520", 390, 520, true], // split-screen
  // phones, sideways
  ["667x375", 667, 375, true],
  ["844x390", 844, 390, true],
  ["915x412", 915, 412, true],
  ["932x430", 932, 430, true],
  // tablets
  ["768x1024", 768, 1024, true],
  ["1024x768", 1024, 768, true],
  // laptop and desktop windows, short ones included (a 1366x768 laptop shows about 1366x625)
  ["1024x540", 1024, 540, false],
  ["1024x600", 1024, 600, false],
  ["1280x580", 1280, 580, false],
  ["1280x600", 1280, 600, false],
  ["1366x625", 1366, 625, false],
  ["1280x720", 1280, 720, false],
  ["1440x900", 1440, 900, false],
  ["1920x1080", 1920, 1080, false],
  // larger text (the browser's font-size setting scales every rem-based size)
  ["360x640@1.3", 360, 640, true, 1.3],
  ["390x844@1.3", 390, 844, true, 1.3],
  ["768x1024@1.3", 768, 1024, true, 1.3],
  ["1280x720@1.25", 1280, 720, false, 1.25],
];
const viewports = onlyViewports ? allViewports.filter(([label]) => onlyViewports.includes(label)) : allViewports;

// Runs in the page. `rootSelector` limits the scan to one subtree (an open dialog or menu).
function scan(rootSelector) {
  document.documentElement.style.scrollBehavior = "auto";
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;
  const root = rootSelector ? document.querySelector(rootSelector) : document.body;
  if (!root) return [{ category: "missing", who: rootSelector, text: "", by: "" }];

  const describe = (el) =>
    `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${[...el.classList].slice(0, 3).map((c) => "." + c).join("")}`;
  const textOf = (el) => (el.innerText ?? el.textContent ?? el.getAttribute("aria-label") ?? "").trim().replace(/\s+/g, " ").slice(0, 34);

  const hiddenByState = (el) => {
    for (let p = el; p && p !== document.documentElement; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.display === "none" || s.visibility !== "visible" || Number(s.opacity) === 0) return true;
      if (p.getAttribute("aria-hidden") === "true" || p.hasAttribute("inert") || p.classList.contains("sr-only")) return true;
    }
    return false;
  };
  const ownTextRects = (el) => {
    const rects = [];
    for (const node of el.childNodes) {
      if (node.nodeType !== 3 || node.textContent.trim().length < 2) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) if (r.width > 1 && r.height > 1) rects.push(r);
    }
    return rects;
  };
  const noPointer = (el) => {
    for (let p = el; p && p !== document.documentElement; p = p.parentElement) if (getComputedStyle(p).pointerEvents === "none") return true;
    return false;
  };

  const findings = [];
  const add = (category, el, by = "", detail = "") => findings.push({ category, who: describe(el), text: textOf(el), by, detail });

  const candidates = [];
  for (const el of root.querySelectorAll("*")) {
    if (el.closest("script,style,noscript,template,svg")) continue;
    const isControl = el.matches("a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button]");
    const rects = ownTextRects(el);
    if (!isControl && rects.length === 0) continue;
    if (hiddenByState(el)) continue;
    const box = el.getBoundingClientRect();
    if (box.width <= 1 || box.height <= 1) continue;
    candidates.push({ el, isControl });
  }

  for (const { el, isControl } of candidates) {
    const style = getComputedStyle(el);

    // 1. Text cut inside its own box.
    if (ownTextRects(el).length > 0 && (/hidden|clip/.test(style.overflowX) || /hidden|clip/.test(style.overflowY))) {
      if (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1) {
        const clamped = style.webkitLineClamp && style.webkitLineClamp !== "none";
        add(clamped ? "line-clamp (intended)" : "truncated in own box", el, "", `${el.scrollWidth}x${el.scrollHeight} in ${el.clientWidth}x${el.clientHeight}`);
        continue;
      }
    }

    // 2. Cut by an ancestor that hides overflow. Absolutely positioned boxes skip static ancestors; fixed boxes skip all.
    const pieces = ownTextRects(el);
    const boxes = pieces.length > 0 ? pieces : [el.getBoundingClientRect()];
    let left = Math.min(...boxes.map((r) => r.left));
    let right = Math.max(...boxes.map((r) => r.right));
    let top = Math.min(...boxes.map((r) => r.top));
    let bottom = Math.max(...boxes.map((r) => r.bottom));
    let cut = false;
    let escaping = false;
    let fixed = false;
    for (let node = el; node && node !== document.documentElement; node = node.parentElement) {
      const s = getComputedStyle(node);
      if (node !== el) {
        const containsAbsolute = s.position !== "static" || s.transform !== "none" || s.filter !== "none";
        if (!(escaping && !containsAbsolute)) {
          escaping = false;
          const r = node.getBoundingClientRect();
          const innerLeft = r.left + node.clientLeft;
          const innerTop = r.top + node.clientTop;
          const innerRight = innerLeft + node.clientWidth;
          const innerBottom = innerTop + node.clientHeight;
          if (/hidden|clip/.test(s.overflowX) && (left < innerLeft - 1.5 || right > innerRight + 1.5)) {
            add("cut sideways by a parent", el, describe(node), `${Math.round(Math.max(innerLeft - left, right - innerRight))}px hidden`);
            cut = true;
            break;
          }
          if (/hidden|clip/.test(s.overflowY) && (top < innerTop - 1.5 || bottom > innerBottom + 1.5)) {
            add("cut top/bottom by a parent", el, describe(node), `${Math.round(Math.max(innerTop - top, bottom - innerBottom))}px hidden`);
            cut = true;
            break;
          }
          // Inside a scrolling box the content is reachable; from here on what matters is the box itself.
          if (/auto|scroll/.test(s.overflowX)) { left = r.left; right = r.right; }
          if (/auto|scroll/.test(s.overflowY)) { top = r.top; bottom = r.bottom; }
        }
      }
      if (s.position === "fixed") { fixed = true; break; }
      if (s.position === "absolute") escaping = true;
    }
    if (cut) continue;

    // 3. Off the side of the screen (the page itself does not scroll sideways).
    if (left < -1.5 || right > vw + 1.5) {
      add("off the side of the screen", el, "", `left ${Math.round(left)}, right ${Math.round(right)} of ${vw}`);
      continue;
    }

    // 4. Cannot be scrolled into view, or sits under something opaque once it is as central as it can get.
    // Each point tested is first brought as near the middle of the screen as the page (and any scrolling box around
    // it) allows, so a tall card that merely passes under the header is not a finding; only something that is still
    // off-screen or under a bar when it can go no further is.
    el.scrollIntoView({ block: "center", inline: "nearest" });
    const scrollers = [];
    for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight + 1) scrollers.push(p);
    }
    const rectsNow = () => {
      const rects = ownTextRects(el);
      return rects.length > 0 ? rects : [el.getBoundingClientRect()];
    };
    const centre = (measureY) => {
      for (const box of scrollers) box.scrollTop += measureY() - (box.getBoundingClientRect().top + box.clientHeight / 2);
      window.scrollBy(0, measureY() - vh / 2);
    };
    const topY = () => Math.min(...rectsNow().map((r) => r.top));
    const bottomY = () => Math.max(...rectsNow().map((r) => r.bottom));
    centre(topY);
    const reachedTop = topY();
    centre(bottomY);
    const reachedBottom = bottomY();
    if (reachedTop < -1.5 || reachedTop > vh + 1.5 || reachedBottom < -1.5 || reachedBottom > vh + 1.5) {
      add("cannot be scrolled into view", el, fixed ? "inside a fixed box" : "", `top edge reaches ${Math.round(reachedTop)}, bottom edge ${Math.round(reachedBottom)}, screen is ${vh} tall`);
      continue;
    }
    if (noPointer(el)) continue;
    const lineCount = rectsNow().length;
    const samples = [];
    for (const line of lineCount > 1 ? [0, lineCount - 1] : [0]) for (const fraction of [0.1, 0.5, 0.9]) samples.push([line, fraction]);
    for (const [line, fraction] of samples) {
      const point = () => {
        const list = rectsNow();
        const r = list[Math.min(line, list.length - 1)];
        return [Math.min(vw - 1, Math.max(0, r.left + r.width / 2)), r.top + r.height * fraction];
      };
      centre(() => point()[1]);
      const [x, y] = point();
      if (y < 0 || y >= vh) continue;
      const hit = document.elementFromPoint(x, y);
      if (!hit || hit === el || el.contains(hit) || hit.contains(el)) continue;
      // A drag handle sits on the edge of the thing it sizes and is meant to lie over it (the wall preview's piece).
      if (hit.closest("[data-handle]")) continue;
      // A see-through cover (a stretched link's hit area) hides nothing; a bar with a background does.
      let seeThrough = true;
      for (let p = hit; p && !p.contains(el); p = p.parentElement) {
        const ps = getComputedStyle(p);
        if (!/rgba\(.*,\s*0\)|transparent/.test(ps.backgroundColor) || ps.backgroundImage !== "none" || (ps.backdropFilter && ps.backdropFilter !== "none") || /^(IMG|VIDEO|CANVAS|PICTURE)$/.test(p.tagName)) { seeThrough = false; break; }
      }
      if (seeThrough) {
        // Only another control's hit area lying over this control matters (the tap would go to the wrong one).
        const otherControl = hit.closest("a[href],button,input,select,textarea,summary,[role=button]");
        if (!(isControl && otherControl && !otherControl.contains(el) && !el.contains(otherControl))) continue;
        add("control under another control's hit area", el, describe(otherControl));
        break;
      }
      let bar = "";
      for (let p = hit; p && p !== document.documentElement; p = p.parentElement) {
        const position = getComputedStyle(p).position;
        if (position === "fixed" || position === "sticky") { bar = ` (${position})`; break; }
      }
      add("covered by something else", el, describe(hit) + bar, `at ${Math.round(x)},${Math.round(y)}`);
      break;
    }
  }
  window.scrollTo(0, 0);
  return findings;
}

const browser = await launchBrowser();
const seen = new Map();
const record = (viewport, route, state, findings) => {
  for (const f of findings) {
    const key = `${f.category} | ${state} | ${f.who} "${f.text}"${f.by ? " ← " + f.by : ""}`;
    const entry = seen.get(key) ?? { category: f.category, viewports: new Set(), routes: new Set(), detail: f.detail };
    entry.viewports.add(viewport);
    entry.routes.add(route);
    seen.set(key, entry);
  }
};

let pages = 0;
let states = 0;
for (const [label, width, height, touch, fontScale] of viewports) {
  const ctx = await browser.newContext({ viewport: { width, height }, isMobile: touch, hasTouch: touch, reducedMotion: "reduce" });
  // Layout does not depend on the pictures (every image has a reserved box); skipping them makes the run faster
  // and keeps `next start` from stalling on an aborted image request (see warmImages in browser.mjs).
  // The wall preview's own pictures are let through: its steps cannot be reached without the sample wall.
  await ctx.route(/\/_next\/image|\.(jpe?g|png|webp|avif)(\?|$)/, (r) => (r.request().url().includes("/images/wall/") ? r.continue() : r.abort()));
  const page = await ctx.newPage();
  for (const route of routes) {
    await page.goto(base + route, { waitUntil: "load" });
    // Larger text, as a browser's or phone's text-size setting gives: every rem-based size grows with it.
    if (fontScale) { await page.addStyleTag({ content: `html { font-size: ${fontScale * 100}% !important; }` }); await page.waitForTimeout(100); }
    await page.evaluate(async () => { for (let y = 0; y < document.documentElement.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 20)); } window.scrollTo(0, 0); });
    // Closed answers are judged as a visitor sees them once opened.
    await page.evaluate(() => { for (const d of document.querySelectorAll("details")) d.open = true; });
    record(label, route, "page", await page.evaluate(scan, null));
    pages += 1;

    // The menu, opened.
    if (["/", "/collections/provence", "/contact"].includes(route)) {
      await page.getByRole("button", { name: "Menu", exact: true }).click();
      await page.locator("#site-menu-panel").waitFor();
      record(label, route, "menu open", await page.evaluate(scan, "#site-menu-panel"));
      await page.keyboard.press("Escape");
      states += 1;
    }
    // The product dialog, opened from the catalogue.
    if (route === "/collections") {
      const quick = page.locator("main article button").first();
      if (await quick.count()) {
        await quick.click();
        const dialog = page.getByRole("dialog");
        if (await dialog.count()) {
          await dialog.waitFor();
          await page.waitForTimeout(250);
          record(label, route, "product dialog", await page.evaluate(scan, '[role="dialog"]'));
          await page.keyboard.press("Escape");
          states += 1;
        } else record(label, route, "product dialog", [{ category: "missing", who: "dialog did not open", text: "", by: "" }]);
      }
    }
    // The photo viewer, opened from the portfolio.
    if (route === "/works") {
      const tile = page.locator("main button").first();
      if (await tile.count()) {
        await tile.click();
        const dialog = page.getByRole("dialog");
        if (await dialog.count()) {
          await dialog.waitFor();
          await page.waitForTimeout(250);
          record(label, route, "photo viewer", await page.evaluate(scan, '[role="dialog"]'));
          await page.keyboard.press("Escape");
          states += 1;
        } else record(label, route, "photo viewer", [{ category: "missing", who: "viewer did not open", text: "", by: "" }]);
      }
    }
    // The form with its conditional questions and its errors showing.
    if (route === "/contact") {
      await page.getByLabel("Project type").selectOption("Fireplace mantel");
      await page.getByRole("button", { name: "Send Inquiry" }).click();
      await page.waitForTimeout(150);
      record(label, route, "form with errors", await page.evaluate(scan, "#inquiry"));
      states += 1;
    }
    // The wall preview at each of its steps, and with the live view open.
    if (route === "/on-your-wall") {
      await page.getByRole("button", { name: "Try it on a sample wall" }).click();
      await page.getByRole("heading", { name: "2. Mark a length you know" }).waitFor();
      await page.waitForTimeout(200);
      record(label, route, "wall: marking a length", await page.evaluate(scan, "main"));
      await page.getByRole("button", { name: "Place a piece" }).click();
      await page.locator("#wall-estimate").waitFor();
      await page.waitForTimeout(200);
      record(label, route, "wall: placing a piece", await page.evaluate(scan, "main"));
      await page.getByRole("button", { name: "See it at true size in your room" }).click();
      await page.getByRole("heading", { name: "At true size in your room" }).waitFor();
      await page.getByText("Standing it in the room needs a phone or tablet with AR", { exact: false }).waitFor({ timeout: 30000 });
      record(label, route, "wall: live view", await page.evaluate(scan, "main"));
      states += 3;

      // The live start: no photo, an opening width and straight to the camera's size. Once as Android and
      // computers see it (the 3D viewer), once as an iPhone does (two buttons for Apple's AR viewer).
      const liveStart = async (target) => {
        await target.goto(base + route, { waitUntil: "load" });
        if (fontScale) { await target.addStyleTag({ content: `html { font-size: ${fontScale * 100}% !important; }` }); await target.waitForTimeout(100); }
        await target.getByLabel("Firebox opening width (inches)").fill("42");
        await target.getByRole("button", { name: "Size it for the camera" }).click();
        await target.getByRole("heading", { name: "At true size in your room" }).waitFor();
      };
      await liveStart(page);
      await page.getByText("Standing it in the room needs a phone or tablet with AR", { exact: false }).waitFor({ timeout: 30000 });
      record(label, route, "wall: live start", await page.evaluate(scan, "main"));
      const iphone = await ctx.newPage();
      await iphone.addInitScript(() => {
        const supports = DOMTokenList.prototype.supports;
        DOMTokenList.prototype.supports = function (token) { return token === "ar" ? true : supports.call(this, token); };
      });
      await liveStart(iphone);
      await iphone.getByText("With size buttons, four buttons hang above the piece", { exact: false }).waitFor({ timeout: 30000 });
      record(label, route, "wall: live start (iPhone)", await iphone.evaluate(scan, "main"));
      await iphone.close();
      states += 2;
    }
  }
  await ctx.close();
  console.error(`  ${label} done`);
}
await browser.close();

console.log(`${routes.length} routes × ${viewports.length} viewports = ${pages} pages, plus ${states} opened states`);
const order = [...seen.entries()].sort((a, b) => a[1].category.localeCompare(b[1].category));
let lastCategory = "";
for (const [key, e] of order) {
  if (e.category !== lastCategory) { console.log(`\n=== ${e.category}`); lastCategory = e.category; }
  console.log(`• ${key.split(" | ").slice(1).join(" | ")}\n    ${e.detail ? e.detail + "; " : ""}viewports: ${[...e.viewports].join(", ")}\n    routes (${e.routes.size}): ${[...e.routes].slice(0, 5).join(", ")}${e.routes.size > 5 ? ", …" : ""}`);
}
const defects = [...seen.values()].filter((e) => !e.category.startsWith("line-clamp"));
if (defects.length === 0) console.log("\nnothing cut off, covered or unreachable");
else process.exitCode = 1;
