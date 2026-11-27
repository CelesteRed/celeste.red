#!/usr/bin/env node
// Build the favicon and social preview image from the Minecraft skin's face
// (base face 8,8 plus the hat layer 40,8), scaled with nearest-neighbour.

import sharp from "sharp";

const skin = new URL("../public/img/celeste-skin.png", import.meta.url).pathname;
const out = (name) => new URL(`../public/img/${name}`, import.meta.url).pathname;

const crop = (left) => sharp(skin).extract({ left, top: 8, width: 8, height: 8 }).png().toBuffer();
const face = await sharp(await crop(8))
  .composite([{ input: await crop(40) }])
  .png()
  .toBuffer();

const scaled = (size) => sharp(face).resize(size, size, { kernel: "nearest" }).png().toBuffer();

await sharp(await scaled(64)).toFile(out("favicon.png"));
await sharp(await scaled(180)).toFile(out("apple-touch-icon.png"));

const text = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
  <style>
    .t { font: 800 84px 'Nunito', 'DejaVu Sans', sans-serif; fill: #ece4e8; }
    .s { font: 600 38px 'Nunito', 'DejaVu Sans', sans-serif; fill: #a3949c; }
    .u { font: 800 34px 'Nunito', 'DejaVu Sans', sans-serif; fill: #e63e5c; }
  </style>
  <text x="470" y="290" class="t">Celeste Red</text>
  <text x="470" y="350" class="s">Minecraft &amp; web developer</text>
  <text x="470" y="420" class="u">celeste.red</text>
</svg>`);

await sharp({ create: { width: 1200, height: 630, channels: 4, background: "#0f0b0e" } })
  .composite([
    { input: await scaled(320), left: 110, top: 155 },
    { input: text, left: 0, top: 0 },
  ])
  .png()
  .toFile(out("og.png"));

console.log("favicon.png, apple-touch-icon.png, og.png written");
