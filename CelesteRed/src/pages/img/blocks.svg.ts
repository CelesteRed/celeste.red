// A tile of dark, slightly varied Minecraft-style blocks for the page backdrop,
// generated at build time from a fixed seed and served as /img/blocks.svg.
import type { APIRoute } from "astro";

const COLS = 24;
const ROWS = 10;
const TILE = 16;

function blocksSvg() {
  let seed = 0x5eedc0de;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const shades = ["#151014", "#18121a", "#1b151a", "#1e171c", "#120e11"];
  const accents = ["#3a1520", "#2a1118", "#173322", "#22151b"];
  const pick = (list: string[]) => list[Math.floor(random() * list.length)]!;

  let rects = "";
  for (let y = 0; y < ROWS; y += 1) {
    for (let x = 0; x < COLS; x += 1) {
      const px = x * TILE;
      const py = y * TILE;
      rects += `<rect x="${px}" y="${py}" width="${TILE}" height="${TILE}" fill="${random() > 0.94 ? pick(accents) : pick(shades)}"/>`;
      // A lighter top edge and darker bottom edge, like a block face.
      if (random() > 0.45) {
        rects += `<rect x="${px}" y="${py}" width="${TILE}" height="1" fill="#fff" fill-opacity=".035"/>`;
        rects += `<rect x="${px}" y="${py + TILE - 1}" width="${TILE}" height="1" fill="#000" fill-opacity=".25"/>`;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${COLS * TILE}" height="${ROWS * TILE}" shape-rendering="crispEdges">${rects}</svg>`;
}

export const GET: APIRoute = () =>
  new Response(blocksSvg(), { headers: { "content-type": "image/svg+xml" } });
