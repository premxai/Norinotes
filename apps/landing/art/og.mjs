// The link-preview image (spec section 15): the homepage film's opening shot — Elena's desk at dusk, the open laptop
// showing the dashboard, Nori on the notebook — with the headline in Geist Serif Triangle, 1200 × 630. Written to
// app/opengraph-image.png and app/twitter-image.png, which Next serves as static metadata.
//   node art/og.mjs
// The laptop is placed exactly as components/film/AutopilotFilm.tsx places it, in the room picture's own pixels.
// The serif ships only as WOFF2, which text rendering can't read, so art/fonts/ holds TTF copies (SIL OFL, see OFL.txt).
// To remake one: fontTools' TTFont(woff2) with flavor None, saved as .ttf.
import { copyFileSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const NORI = resolve(APP, "..", "..", "nori-pet", "assets");
const FILM = join(APP, "public", "film");
const W = 1200;
const H = 630;
const FONT = join(APP, "art", "fonts", "GeistSerif-Triangle.ttf");

// The 1200 × 630 crop of the 1280 × 720 room, and the film's own coordinates (AutopilotFilm.tsx).
const CROP = { left: 40, top: 76 };
const HINGE = 548;
const LID = { x: 400, y: HINGE - 322, w: 480, h: 322 };
const DECK = { w: 595, h: Math.round((595 * 164) / 838) };
const SEAT = { x: 286, y: 586 };
const NORI_SIZE = 80;
const at = (x, y) => ({ left: Math.round(x - CROP.left), top: Math.round(y - CROP.top) });

const room = await sharp(join(FILM, "evening.webp")).extract({ ...CROP, width: W, height: H }).toBuffer();

// Darker at the top so the headline reads over the window, as the page's shade does.
const shade = Buffer.from(
  `<svg width="${W}" height="${H}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
  <stop offset="0" stop-color="#08151a" stop-opacity=".78"/><stop offset=".3" stop-color="#101b23" stop-opacity=".42"/>
  <stop offset=".55" stop-color="#101b23" stop-opacity="0"/></linearGradient></defs>
  <rect width="${W}" height="${H}" fill="url(#g)"/></svg>`,
);

// The lid: bezel, screen and silver edge, as .face in the film's stylesheet.
const pad = { x: Math.round(LID.w * 0.0145), top: Math.round(LID.w * 0.019), bottom: Math.round(LID.w * 0.025) };
const screenW = LID.w - pad.x * 2;
const screenH = LID.h - pad.top - pad.bottom;
const screen = await sharp(join(FILM, "20.webp")).resize(screenW, screenH, { fit: "cover", position: "left top" }).toBuffer();
const bezel = Buffer.from(
  `<svg width="${LID.w + 4}" height="${LID.h + 2}"><rect x="1" y="1" width="${LID.w + 2}" height="${LID.h + 2}" rx="11" fill="#b0aba2"/>
  <rect x="2" y="2" width="${LID.w}" height="${LID.h}" rx="10" fill="#0d1010"/></svg>`,
);
const deck = await sharp(join(FILM, "keyboard.webp")).resize(DECK.w, DECK.h, { fit: "fill" }).toBuffer();

const manifest = JSON.parse(readFileSync(join(NORI, "nori.json"), "utf8"));
const nori = await sharp(join(NORI, manifest.rows.idle.src))
  .extract({ left: 0, top: 0, width: manifest.cell, height: manifest.cell })
  .resize(NORI_SIZE, NORI_SIZE)
  .toBuffer();

const text = (markup, size) =>
  sharp({ text: { text: markup, font: `Geist Serif Triangle ${size}`, fontfile: FONT, width: 1000, align: "centre", rgba: true, dpi: 72 } })
    .png()
    .toBuffer();
const line1 = await text(`<span foreground="#FFFAF0" letter_spacing="-1400">Close your laptop.</span>`, 60);
const line2 = await text(`<span foreground="#FFDFAE" letter_spacing="-1400">Nori keeps applying.</span>`, 60);
const [m1, m2] = await Promise.all([sharp(line1).metadata(), sharp(line2).metadata()]);

const out = join(APP, "app", "opengraph-image.png");
await sharp(room)
  .composite([
    { input: shade },
    { input: deck, ...at(LID.x + LID.w / 2 - DECK.w / 2, HINGE - 1) },
    { input: bezel, ...at(LID.x - 2, LID.y - 1) },
    { input: screen, ...at(LID.x + pad.x, LID.y + pad.top) },
    { input: nori, ...at(SEAT.x - NORI_SIZE / 2, SEAT.y - NORI_SIZE) },
    { input: line1, left: Math.round((W - m1.width) / 2), top: 22 },
    { input: line2, left: Math.round((W - m2.width) / 2), top: 22 + Math.round(m1.height * 0.95) },
  ])
  .png({ compressionLevel: 9 })
  .toFile(out);
copyFileSync(out, join(APP, "app", "twitter-image.png"));
console.log(`Wrote app/opengraph-image.png and app/twitter-image.png (${W}x${H})`);
