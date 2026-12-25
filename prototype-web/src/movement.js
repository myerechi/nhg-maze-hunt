// Movement: rail movement for the 2D phase, free movement with wall collision for the 3D phase.
import { DIRS } from './maze.js';

const C_EPS = 1e-4;

/** The rules use theta (0 = east, clockwise on the map), three.js cameras use yaw. */
export const yawFromTheta = (th) => Math.atan2(-Math.cos(th), -Math.sin(th));
export const thetaFromYaw = (yw) => Math.atan2(-Math.cos(yw), -Math.sin(yw));

export function angleDiff(a, b) {
  const d = b - a;
  return Math.atan2(Math.sin(d), Math.cos(d));
}

export function turnToward(e, target, maxStep) {
  const d = angleDiff(e.theta, target);
  e.theta += Math.max(-maxStep, Math.min(maxStep, d));
}

/**
 * Grid movement along tile-centre lines (Pac-Man style), used in the 2D phase.
 * chooseDir(tileX, tileY) returns the wanted direction 0..3 (E S W N) or -1 to stop.
 * A sideways wish is kept until the next centre where that turn is open.
 */
export function moveOnRails(e, dist, g, chooseDir) {
  for (let guard = 0; guard < 8 && dist > 1e-6; guard++) {
    const fx = Math.floor(e.x), fy = Math.floor(e.y);
    const cx = fx + 0.5, cy = fy + 0.5;
    const offX = e.x - cx, offY = e.y - cy;
    if (Math.abs(offX) < C_EPS && Math.abs(offY) < C_EPS) {
      e.x = cx;
      e.y = cy;
      const want = chooseDir(fx, fy);
      if (want < 0) { e.dir = -1; return; }
      if (g.isOpen(fx + DIRS[want][0], fy + DIRS[want][1])) e.dir = want;
      else if (!(e.dir >= 0 && g.isOpen(fx + DIRS[e.dir][0], fy + DIRS[e.dir][1]))) { e.dir = -1; return; }
      const step = Math.min(dist, 1);
      e.x = cx + DIRS[e.dir][0] * step;
      e.y = cy + DIRS[e.dir][1] * step;
      dist -= step;
      continue;
    }
    const alongX = Math.abs(offX) >= Math.abs(offY);
    if (alongX) e.y = cy; else e.x = cx;
    const want = chooseDir(fx, fy);
    if (want < 0) { e.dir = -1; return; }
    const isAlong = (d) => d >= 0 && (alongX ? DIRS[d][0] !== 0 : DIRS[d][1] !== 0);
    const pos = alongX ? e.x : e.y;
    const c = alongX ? cx : cy;
    if (isAlong(want)) e.dir = want;
    else if (!isAlong(e.dir)) {
      // Stopped between centres with a sideways wish: head for the nearer centre where that turn is open.
      const lo = pos >= c ? c : c - 1, hi = lo + 1;
      const turnOpen = (center) => {
        const tx = alongX ? Math.floor(center) : fx, ty = alongX ? fy : Math.floor(center);
        return g.isOpen(tx + DIRS[want][0], ty + DIRS[want][1]);
      };
      const okLo = turnOpen(lo), okHi = turnOpen(hi);
      const goHi = okLo !== okHi ? okHi : hi - pos < pos - lo;
      e.dir = alongX ? (goHi ? 0 : 2) : goHi ? 1 : 3;
    }
    const s = alongX ? DIRS[e.dir][0] : DIRS[e.dir][1];
    const ahead = s > 0 ? (pos < c ? c : c + 1) : pos > c ? c : c - 1;
    const dc = Math.abs(ahead - pos);
    if (dist >= dc) {
      if (alongX) e.x = ahead; else e.y = ahead;
      dist -= dc;
    } else {
      if (alongX) e.x += s * dist; else e.y += s * dist;
      dist = 0;
    }
  }
}

/** Free movement with circle-vs-tile collision, in small sub-steps so nothing tunnels. */
export function moveFree(e, vx, vy, dt, g, r) {
  const n = Math.max(1, Math.ceil((Math.hypot(vx, vy) * dt) / 0.15));
  for (let i = 0; i < n; i++) {
    e.x += (vx * dt) / n;
    e.y += (vy * dt) / n;
    resolveCircle(e, g, r);
    const solids = g.solids?.get(Math.floor(e.y) * g.w + Math.floor(e.x));
    if (solids) for (const s of solids) {
      const dx = e.x - s.x, dy = e.y - s.y, d = Math.hypot(dx, dy) || 1e-6, gap = r + s.r - d;
      if (gap > 0) { e.x += (dx / d) * gap; e.y += (dy / d) * gap; }
    }
    resolveCircle(e, g, r);
  }
}

export function resolveCircle(e, g, r) {
  const x0 = Math.floor(e.x - r), x1 = Math.floor(e.x + r);
  const y0 = Math.floor(e.y - r), y1 = Math.floor(e.y + r);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (!g.isWall(x, y)) continue;
      const nx = Math.max(x, Math.min(e.x, x + 1)), ny = Math.max(y, Math.min(e.y, y + 1));
      const dx = e.x - nx, dy = e.y - ny, d2 = dx * dx + dy * dy;
      if (d2 >= r * r) continue;
      if (d2 > 1e-12) {
        const d = Math.sqrt(d2);
        e.x += (dx / d) * (r - d);
        e.y += (dy / d) * (r - d);
      } else {
        const l = e.x - x, rt = x + 1 - e.x, t = e.y - y, b = y + 1 - e.y;
        const m = Math.min(l, rt, t, b);
        if (m === l) e.x = x - r;
        else if (m === rt) e.x = x + 1 + r;
        else if (m === t) e.y = y - r;
        else e.y = y + 1 + r;
      }
    }
  }
}
