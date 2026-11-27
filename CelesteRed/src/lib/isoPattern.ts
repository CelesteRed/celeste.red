// Seamless isometric "stacked blocks" patterns for the page background.
//
// A periodic height map of unit cubes (period N along both iso axes) is drawn in
// isometric projection. Grid steps map to screen vectors (+HALF_W, +STEP_Y) and
// (-HALF_W, +STEP_Y), so N steps along both axes give the rectangular period
// (2·HALF_W·N) × (2·STEP_Y·N): the tile repeats with no seams. Faces line up on
// one triangular lattice, which produces the staircase bands of the reference
// "Abstract Geometric 3D" pattern: top faces, left faces, right faces.

export const EDGE = 18; // cube edge on screen
export const HALF_W = (EDGE * Math.sqrt(3)) / 2; // 15.588…
export const STEP_Y = EDGE / 2; // 9

export type FaceColors = { top: string; left: string; right: string };

export type PatternOptions = {
  /** Period in cubes along each iso axis; the tile is 2·HALF_W·N by EDGE·N. */
  period: number;
  /** Cube height at (x, y), both already wrapped into [0, period). `null` = no column. */
  height: (x: number, y: number) => number | null;
  colors: FaceColors;
  /** Draw only the top cube of each cell (floating blocks) instead of full columns. */
  floating?: boolean;
  /** Scale of the drawn tile (1 = 18px cube edges). */
  scale?: number;
};

export function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const round = (n: number) => Math.round(n * 100) / 100;

/** Returns an SVG document plus its tile size in CSS pixels. */
export function isoPattern({ period: n, height, colors, scale = 1, floating = false }: PatternOptions) {
  const width = 2 * HALF_W * n;
  const tall = EDGE * n;
  const wrap = (v: number) => ((v % n) + n) % n;

  type Cube = { x: number; y: number; z: number; sx: number; sy: number };
  const cubes: Cube[] = [];
  // Cover the tile plus a margin so cubes crossing the edges are drawn on both sides.
  const span = 3 * n;
  for (let x = -span; x <= span; x += 1) {
    for (let y = -span; y <= span; y += 1) {
      const h = height(wrap(x), wrap(y));
      if (h === null) continue;
      for (let z = floating ? h : 0; z <= h; z += 1) {
        const sx = (x - y) * HALF_W;
        const sy = (x + y) * STEP_Y - z * EDGE;
        if (sx < -2 * HALF_W || sx > width + 2 * HALF_W || sy < -2 * EDGE || sy > tall + 2 * EDGE) continue;
        cubes.push({ x, y, z, sx, sy });
      }
    }
  }
  // Painter's order: far to near (x + y), then bottom to top.
  cubes.sort((a, b) => a.x + a.y - (b.x + b.y) || a.z - b.z);

  const uses = cubes.map((cube) => `<use href="#c" x="${round(cube.sx)}" y="${round(cube.sy)}"/>`).join("");
  const w = round(HALF_W);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${round(width * scale)}" height="${round(tall * scale)}" viewBox="0 0 ${round(width)} ${round(tall)}" shape-rendering="geometricPrecision">` +
    `<defs><g id="c">` +
    // A thin stroke in each face's own colour hides antialiasing seams between faces.
    `<path fill="${colors.top}" stroke="${colors.top}" stroke-width=".6" stroke-linejoin="round" d="M0 -18L${w} -9L0 0L-${w} -9Z"/>` +
    `<path fill="${colors.left}" stroke="${colors.left}" stroke-width=".6" stroke-linejoin="round" d="M-${w} -9L0 0V18L-${w} 9Z"/>` +
    `<path fill="${colors.right}" stroke="${colors.right}" stroke-width=".6" stroke-linejoin="round" d="M${w} -9V9L0 18V0Z"/>` +
    `</g></defs>${uses}</svg>`;
  return { svg, width: round(width * scale), height: round(tall * scale) };
}
