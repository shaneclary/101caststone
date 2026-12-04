// Shared setup for the QA scripts: finds Playwright, Chromium and axe-core wherever they are installed.
// Needs Playwright (project or global install) and, for audit.mjs, axe-core:
//   npm install --no-save axe-core@4.10.2
import { createRequire } from "node:module";
import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

function requireFrom(paths, id) {
  for (const base of paths) {
    try {
      return createRequire(join(base, "noop.js"))(id);
    } catch {
      // try the next location
    }
  }
  throw new Error(`Cannot find ${id}; install it (npm install --no-save ${id}) or globally.`);
}

const globalRoot = (() => {
  try {
    return execSync("npm root -g", { encoding: "utf8" }).trim();
  } catch {
    return "/opt/node22/lib/node_modules";
  }
})();
const searchPaths = [process.cwd(), globalRoot];

export const { chromium } = requireFrom(searchPaths, "playwright");

const KNOWN_CHROMIUM = "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
export function launchBrowser(options = {}) {
  const executablePath = process.env.CHROMIUM_PATH || (existsSync(KNOWN_CHROMIUM) ? KNOWN_CHROMIUM : undefined);
  return chromium.launch({ ...(executablePath ? { executablePath } : {}), ...options });
}

export function axeSource() {
  for (const base of searchPaths) {
    const file = join(base, "node_modules/axe-core/axe.min.js");
    if (existsSync(file)) return readFileSync(file, "utf8");
  }
  throw new Error("axe-core not found: npm install --no-save axe-core@4.10.2");
}

/**
 * Requests every image size the given routes reference, once and to completion, before a browser runs.
 * `next start` (14.2) stops answering an image size for good when the first request for it is aborted
 * mid-optimization (a page closing or navigating away), and a browser run does that all the time. With
 * the sizes already cached there is nothing in flight to abort. Vercel's image service is not affected.
 */
export async function warmImages(baseUrl, routes) {
  const variants = new Set();
  for (const route of routes) {
    const html = await (await fetch(baseUrl + route)).text();
    for (const match of html.match(/\/_next\/image\?url=[^"\s,]+/g) ?? []) variants.add(match.replace(/&amp;/g, "&"));
  }
  const queue = [...variants];
  const failed = [];
  const worker = async () => {
    for (let path = queue.pop(); path; path = queue.pop()) {
      const response = await fetch(baseUrl + path, { headers: { accept: "image/webp,*/*" } }).catch(() => null);
      if (!response?.ok) failed.push(path);
      else await response.arrayBuffer();
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  if (failed.length > 0) throw new Error(`${failed.length} image sizes failed to load, e.g. ${failed[0]}`);
  return variants.size;
}
