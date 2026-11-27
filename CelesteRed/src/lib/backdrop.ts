// The two background layers, after the "Abstract Geometric 3D" reference pattern
// (white tops, navy left faces, pink right faces), darkened to sit behind text.
//   back  - the dense pattern, fixed, scrolls at BACK_RATE of the page (depth)
//   front - sparse floating staircases on the same lattice, scrolls with the page

import { isoPattern, seeded } from "./isoPattern";

export const BACK_RATE = 0.3;
/** Both layers share one cube size so the front shapes match the back. */
const SCALE = 1.4;

const BACK_PERIOD = 12;
const backNoise = (() => {
  const random = seeded(5);
  return Array.from({ length: BACK_PERIOD }, () => random());
})();

export const back = isoPattern({
  period: BACK_PERIOD,
  height: (x, y) => (x % 3) + Math.floor(backNoise[y]! * 2),
  colors: { top: "#2b2330", left: "#161830", right: "#30131f" },
  scale: SCALE,
});

// Front: floating staircase chains (one cube per step, rising up-right like the
// back pattern's bands) scattered over a larger period.
const FRONT_PERIOD = 22;
const frontCubes = (() => {
  const random = seeded(23);
  const cells = new Map<string, number>();
  const taken = new Set<string>();
  let placed = 0;
  for (let attempt = 0; attempt < 200 && placed < 7; attempt += 1) {
    const x0 = Math.floor(random() * FRONT_PERIOD);
    const y0 = Math.floor(random() * FRONT_PERIOD);
    const length = 3 + Math.floor(random() * 4);
    const base = Math.floor(random() * 2);
    const footprint = Array.from({ length }, (_, i) => [(x0 + i) % FRONT_PERIOD, y0] as const);
    // Keep a one-cell gap around each staircase so they read as separate shapes.
    const near = footprint.flatMap(([x, y]) =>
      [-1, 0, 1].flatMap((dx) => [-1, 0, 1].map((dy) => `${(x + dx + FRONT_PERIOD) % FRONT_PERIOD},${(y + dy + FRONT_PERIOD) % FRONT_PERIOD}`)),
    );
    if (near.some((key) => taken.has(key))) continue;
    footprint.forEach(([x, y], i) => cells.set(`${x},${y}`, base + i));
    near.forEach((key) => taken.add(key));
    placed += 1;
  }
  return cells;
})();

export const front = isoPattern({
  period: FRONT_PERIOD,
  height: (x, y) => frontCubes.get(`${x},${y}`) ?? null,
  colors: { top: "#433446", left: "#252a52", right: "#5a1a34" },
  floating: true,
  scale: SCALE,
});
