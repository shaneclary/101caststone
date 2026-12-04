// Draws the sample wall the wall preview offers ("Try it on a sample wall"): a plain illustration at a known
// scale, 20 pixels to the inch, so the preview can be tried without a photo and tested against known sizes.
//   node scripts/wall/sample-wall.mjs      # writes public/images/wall/sample-wall.jpg
// What is on it, in inches from the top-left corner of the picture (80 wide, 60 tall):
//   firebox opening 36 wide by 30 tall, its foot on the hearth line 55 down; a sheet of letter paper,
//   8.5 by 11, taped upright to the right of it. src/data/wall-pieces.ts repeats these numbers.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const sharp = createRequire(join(root, "package.json"))("sharp");
const IN = 20;
const px = (inches) => inches * IN;

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${px(80)}" height="${px(60)}" viewBox="0 0 ${px(80)} ${px(60)}">
  <defs>
    <linearGradient id="wall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ebe5da"/><stop offset="1" stop-color="#e2dbce"/></linearGradient>
    <linearGradient id="floor" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8c6a4a"/><stop offset="1" stop-color="#6f5239"/></linearGradient>
    <linearGradient id="fire" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1b1917"/><stop offset="1" stop-color="#0d0c0b"/></linearGradient>
  </defs>
  <rect width="${px(80)}" height="${px(55)}" fill="url(#wall)"/>
  <rect y="${px(55)}" width="${px(80)}" height="${px(5)}" fill="url(#floor)"/>
  <rect y="${px(51)}" width="${px(80)}" height="${px(4)}" fill="#f4f0e8"/>
  <rect y="${px(51)}" width="${px(80)}" height="3" fill="#d8d0c2"/>
  <rect x="${px(22)}" y="${px(25)}" width="${px(36)}" height="${px(30)}" fill="url(#fire)"/>
  <rect x="${px(22)}" y="${px(25)}" width="${px(36)}" height="${px(30)}" fill="none" stroke="#3a3632" stroke-width="10"/>
  <rect x="${px(26)}" y="${px(48)}" width="${px(28)}" height="${px(1)}" fill="#2a2724"/>
  <g transform="translate(${px(66)} ${px(16)})">
    <rect width="${px(8.5)}" height="${px(11)}" fill="#fdfdfb" stroke="#cfc8ba" stroke-width="2"/>
    <rect x="${px(3.25)}" y="-8" width="${px(2)}" height="22" fill="#d9c98f" opacity="0.9"/>
    <text x="${px(4.25)}" y="${px(5.2)}" font-family="Helvetica, Arial, sans-serif" font-size="26" text-anchor="middle" fill="#6b655c">letter paper</text>
    <text x="${px(4.25)}" y="${px(6.9)}" font-family="Helvetica, Arial, sans-serif" font-size="26" text-anchor="middle" fill="#6b655c">8.5 × 11 in</text>
  </g>
  <text x="${px(1.2)}" y="${px(2.6)}" font-family="Helvetica, Arial, sans-serif" font-size="30" fill="#8a8275">Sample wall (an illustration, not a photograph)</text>
</svg>`;

const out = join(root, "public", "images", "wall", "sample-wall.jpg");
await sharp(Buffer.from(svg)).jpeg({ quality: 84, mozjpeg: true }).toFile(out);
console.log(out);
