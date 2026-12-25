// Which props go where in a collapsed maze. No graphics here: the online server needs the same solid
// corner props as every browser, so this runs on both and scenery.js only draws the result.
import { CFG } from './config.js';

const T = CFG.TILE;
export const DIR4 = [[1, 0], [0, 1], [-1, 0], [0, -1]];
/** Corner props per theme, in the order of the kits in scenery.js: [weight, radius in metres]. */
const CORNERS = {
  ruins: [[3, 0.42], [3, 0.38], [4, 0.45], [2, 0.45]],
  factory: [[3, 0.4], [3, 0.4], [3, 0.48], [2, 0.42]],
  night: [[3, 0.48], [2, 0.4], [3, 0.4], [2, 0.48]],
};
const ARCHES = { ruins: 1, factory: 1, night: 2 }; // number of kinds
const INSET = T / 2 - 0.58; // corner props stand this far from the tile centre along both axes

const weighted = (list, rng) => {
  let r = rng.next() * list.reduce((s, p) => s + p[0], 0);
  for (let i = 0; i < list.length; i++) if ((r -= list[i][0]) <= 0) return i;
  return 0;
};

/**
 * arches: [{ x, y, ns, k }] over corridors, corners: [{ x, y, sx, sy, k, yaw }] where two walls meet
 * (px, py: position in tiles), solids: Map(tile index -> [{ x, y, r }]) in tiles, for moveFree.
 */
export function planProps(theme, g, rng) {
  const arches = [], corners = [], solids = new Map();
  for (let y = 1; y < g.h - 1; y++) {
    for (let x = 1; x < g.w - 1; x++) {
      if (g.isWall(x, y)) continue;
      const wall = DIR4.map(([dx, dy]) => g.isWall(x + dx, y + dy));
      // Over a corridor: walls on two opposite sides, open along the other axis, not too close to the last one.
      const ns = wall[1] && wall[3] && !wall[0] && !wall[2], ew = wall[0] && wall[2] && !wall[1] && !wall[3];
      if ((ns || ew) && rng.next() < 0.22 && !arches.some((a) => Math.hypot(a.x - x, a.y - y) < 3)) {
        arches.push({ x, y, ns, k: rng.int(ARCHES[theme]) });
        continue;
      }
      for (let d = 0; d < 4; d++) {
        const e = (d + 1) % 4;
        if (!wall[d] || !wall[e] || rng.next() > 0.42) continue;
        const k = weighted(CORNERS[theme], rng), sx = DIR4[d][0] + DIR4[e][0], sy = DIR4[d][1] + DIR4[e][1];
        const [fx, fy] = DIR4[rng.next() < 0.5 ? d : e], i = y * g.w + x;
        const c = { x, y, sx, sy, k, yaw: Math.atan2(-fx, -fy), px: x + 0.5 + (sx * INSET) / T, py: y + 0.5 + (sy * INSET) / T };
        corners.push(c);
        if (!solids.has(i)) solids.set(i, []);
        solids.get(i).push({ x: c.px, y: c.py, r: CORNERS[theme][k][1] / T });
      }
    }
  }
  return { arches, corners, solids };
}
