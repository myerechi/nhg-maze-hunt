// Line of sight on the tile grid.

/**
 * DDA ray march. (dx, dy) must be a unit vector.
 * Returns the distance to the first wall, or maxDist if none is closer.
 * If `mark` is given, every open tile the ray passes through gets mark[i] = 1.
 */
export function castRay(g, ox, oy, dx, dy, maxDist, mark) {
  let mx = Math.floor(ox), my = Math.floor(oy);
  if (g.isWall(mx, my)) return 0;
  if (mark) mark[my * g.w + mx] = 1;
  if (dx === 0 && dy === 0) return 0;
  const sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1;
  const tdx = dx !== 0 ? Math.abs(1 / dx) : Infinity;
  const tdy = dy !== 0 ? Math.abs(1 / dy) : Infinity;
  let tx = dx > 0 ? (mx + 1 - ox) * tdx : dx < 0 ? (ox - mx) * tdx : Infinity;
  let ty = dy > 0 ? (my + 1 - oy) * tdy : dy < 0 ? (oy - my) * tdy : Infinity;
  for (;;) {
    let t;
    if (tx < ty) { t = tx; tx += tdx; mx += sx; } else { t = ty; ty += tdy; my += sy; }
    if (t >= maxDist) return maxDist;
    if (g.isWall(mx, my)) return t;
    if (mark) mark[my * g.w + mx] = 1;
  }
}

/** Like castRay for a bullet that gets through `budget` tiles of inner wall in total. */
export function pierceRay(g, ox, oy, dx, dy, maxDist, budget) {
  const step = 0.04;
  for (let s = 0; s < maxDist; s += step) {
    const x = Math.floor(ox + dx * s), y = Math.floor(oy + dy * s);
    if (!g.isWall(x, y)) continue;
    budget -= step;
    if (budget < 0 || !g.inner[y * g.w + x]) return s;
  }
  return maxDist;
}

export function hasLOS(g, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, d = Math.hypot(dx, dy);
  if (d < 1e-6) return true;
  return castRay(g, ax, ay, dx / d, dy / d, d) >= d - 1e-6;
}

export function inCone(px, py, theta, tx, ty, half, range) {
  const dx = tx - px, dy = ty - py, d = Math.hypot(dx, dy);
  if (d > range) return false;
  if (d < 0.75) return true;
  const a = Math.atan2(dy, dx) - theta;
  return Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) <= half;
}

export function canSee(g, px, py, theta, tx, ty, half, range) {
  return inCone(px, py, theta, tx, ty, half, range) && hasLOS(g, px, py, tx, ty);
}

/** End points of n rays fanned across the cone, written into out[2n]. */
export function conePoints(g, px, py, theta, half, range, n, out) {
  for (let i = 0; i < n; i++) {
    const a = theta - half + (2 * half * i) / (n - 1);
    const dx = Math.cos(a), dy = Math.sin(a);
    const d = castRay(g, px, py, dx, dy, range);
    out[i * 2] = px + dx * d;
    out[i * 2 + 1] = py + dy * d;
  }
  return out;
}
