// Tile maze: generation, path distances, spawn/item placement and wall collapse.
import { hasLOS } from './vision.js';
import { shapeMask } from './shapes.js';

export const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]]; // E S W N (y grows southward)
export const N8 = [
  [1, 0, 1], [0, 1, 1], [-1, 0, 1], [0, -1, 1],
  [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2],
];

export class Grid {
  constructor(w, h, tiles) {
    this.w = w;
    this.h = h;
    this.t = tiles ?? new Uint8Array(w * h).fill(1); // 1 = wall, 0 = floor
  }
  isWall(x, y) { return x < 0 || y < 0 || x >= this.w || y >= this.h || this.t[y * this.w + x] === 1; }
  isOpen(x, y) { return !this.isWall(x, y); }
  set(x, y, v) { this.t[y * this.w + x] = v; }
  clone() {
    const { shape, cells, mask, inner, void: v } = this;
    return Object.assign(new Grid(this.w, this.h, this.t.slice()), { shape, cells, mask, inner, void: v });
  }
  /** Is cell (cx, cy) part of the maze's shape? */
  has(cx, cy) { return cx >= 0 && cy >= 0 && cx < this.cells && cy < this.cells && this.mask[cy * this.cells + cx] === 1; }
  /** All cells of the shape as tile positions. */
  cellTiles() {
    const out = [];
    for (let cy = 0; cy < this.cells; cy++) for (let cx = 0; cx < this.cells; cx++) if (this.has(cx, cy)) out.push({ x: cx * 2 + 1, y: cy * 2 + 1 });
    return out;
  }
}

function openCount(g, x, y) {
  let n = 0;
  for (const [dx, dy] of DIRS) if (g.isOpen(x + dx, y + dy)) n++;
  return n;
}

/** An all-wall grid that knows its shape: inner = tiles that may be open, void = outside, never drawn. */
function shapedGrid(shape) {
  const n = shape.cells, w = n * 2 + 1, g = new Grid(w, w);
  Object.assign(g, { shape, cells: n, mask: shapeMask(shape), inner: new Uint8Array(w * w), void: new Uint8Array(w * w) });
  // A tile is inner when every cell it touches belongs to the shape.
  for (let y = 1; y < w - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const xs = x % 2 ? [x >> 1] : [(x >> 1) - 1, x >> 1], ys = y % 2 ? [y >> 1] : [(y >> 1) - 1, y >> 1];
      if (xs.every((cx) => ys.every((cy) => g.has(cx, cy)))) g.inner[y * w + x] = 1;
    }
  }
  const near = (x, y) => {
    for (let v = Math.max(0, y - 1); v <= Math.min(w - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) if (g.inner[v * w + u]) return true;
    return false;
  };
  // Void: flood in from the border. Enclosed gaps (the middle of the ring) stay solid wall.
  const todo = [];
  const visit = (x, y) => {
    if (x < 0 || y < 0 || x >= w || y >= w || g.void[y * w + x] || near(x, y)) return;
    g.void[y * w + x] = 1;
    todo.push([x, y]);
  };
  for (let i = 0; i < w; i++) { visit(i, 0); visit(i, w - 1); visit(0, i); visit(w - 1, i); }
  while (todo.length) {
    const [x, y] = todo.pop();
    for (const [dx, dy] of DIRS) visit(x + dx, y + dy);
  }
  return g;
}

/** Recursive-backtracker maze, then "braided": some dead ends are opened into loops. */
export function generateMaze(shape, braid, rng) {
  const g = shapedGrid(shape), cells = g.cells;
  const seen = new Uint8Array(cells * cells);
  const inside = (x, y) => g.has(x, y);
  const first = rng.pick(g.cellTiles()), start = [first.x >> 1, first.y >> 1];
  const stack = [start];
  seen[start[1] * cells + start[0]] = 1;
  g.set(start[0] * 2 + 1, start[1] * 2 + 1, 0);
  while (stack.length) {
    const [cx, cy] = stack[stack.length - 1];
    const options = DIRS.map(([dx, dy]) => [cx + dx, cy + dy]).filter(([x, y]) => inside(x, y) && !seen[y * cells + x]);
    if (!options.length) { stack.pop(); continue; }
    const [nx, ny] = rng.pick(options);
    seen[ny * cells + nx] = 1;
    g.set(cx + nx + 1, cy + ny + 1, 0);
    g.set(nx * 2 + 1, ny * 2 + 1, 0);
    stack.push([nx, ny]);
  }
  const order = [];
  for (let cy = 0; cy < cells; cy++) for (let cx = 0; cx < cells; cx++) if (inside(cx, cy)) order.push([cx, cy]);
  for (const [cx, cy] of rng.shuffle(order)) {
    const tx = cx * 2 + 1, ty = cy * 2 + 1;
    if (openCount(g, tx, ty) !== 1 || rng.next() > braid) continue;
    const walls = [];
    for (const [dx, dy] of DIRS) {
      if (!inside(cx + dx, cy + dy) || g.isOpen(tx + dx, ty + dy)) continue;
      walls.push({ dx, dy, deadEnd: openCount(g, tx + dx * 2, ty + dy * 2) === 1 });
    }
    if (!walls.length) continue;
    const pref = walls.filter((w) => w.deadEnd);
    const w = rng.pick(pref.length ? pref : walls);
    g.set(tx + w.dx, ty + w.dy, 0);
  }
  return g;
}

/** 4-neighbour step distances from (sx, sy); -1 = unreachable. */
export function bfs4(g, sx, sy) {
  const dist = new Int32Array(g.w * g.h).fill(-1);
  if (g.isWall(sx, sy)) return dist;
  const q = new Int32Array(g.w * g.h);
  let head = 0, tail = 0;
  dist[sy * g.w + sx] = 0;
  q[tail++] = sy * g.w + sx;
  while (head < tail) {
    const i = q[head++], x = i % g.w, y = (i / g.w) | 0;
    for (const [dx, dy] of DIRS) {
      const nx = x + dx, ny = y + dy;
      if (g.isWall(nx, ny)) continue;
      const j = ny * g.w + nx;
      if (dist[j] !== -1) continue;
      dist[j] = dist[i] + 1;
      q[tail++] = j;
    }
  }
  return dist;
}

/** Diagonal steps are allowed only when both side tiles are open (no corner cutting). */
export function canStep8(g, x, y, dx, dy) {
  if (g.isWall(x + dx, y + dy)) return false;
  return dx === 0 || dy === 0 || (g.isOpen(x + dx, y) && g.isOpen(x, y + dy));
}

class MinHeap {
  constructor() { this.ids = []; this.keys = []; }
  get size() { return this.ids.length; }
  push(id, key) {
    const { ids, keys } = this;
    let i = ids.length;
    ids.push(id); keys.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p] <= key) break;
      ids[i] = ids[p]; keys[i] = keys[p]; i = p;
    }
    ids[i] = id; keys[i] = key;
  }
  pop() {
    const { ids, keys } = this;
    const top = [ids[0], keys[0]];
    const lastId = ids.pop(), lastKey = keys.pop();
    const n = ids.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && keys[c + 1] < keys[c]) c++;
        if (keys[c] >= lastKey) break;
        ids[i] = ids[c]; keys[i] = keys[c]; i = c;
      }
      ids[i] = lastId; keys[i] = lastKey;
    }
    return top;
  }
}

/**
 * Multi-source Dijkstra over 8 neighbours. `init` holds each tile's starting cost
 * (Infinity = not a source) and is overwritten with the result.
 */
export function dijkstra8(g, init) {
  const dist = init, heap = new MinHeap();
  for (let i = 0; i < dist.length; i++) if (dist[i] < Infinity) heap.push(i, dist[i]);
  while (heap.size) {
    const [i, d] = heap.pop();
    if (d > dist[i]) continue;
    const x = i % g.w, y = (i / g.w) | 0;
    for (const [dx, dy, c] of N8) {
      if (!canStep8(g, x, y, dx, dy)) continue;
      const j = (y + dy) * g.w + x + dx, nd = Math.fround(d + c); // same precision as the Float32Array, or valid steps get dropped
      if (nd < dist[j]) { dist[j] = nd; heap.push(j, nd); }
    }
  }
  return dist;
}

export function distFrom8(g, x, y) {
  const init = new Float32Array(g.w * g.h).fill(Infinity);
  if (!g.isWall(x, y)) init[y * g.w + x] = 0;
  return dijkstra8(g, init);
}

/** One spawn cell far out in each diagonal direction. */
export function pickSpawns(g, rng) {
  return [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sy]) => {
    const far = g.cellTiles().sort((a, b) => sx * (b.x - a.x) + sy * (b.y - a.y));
    return rng.pick(far.slice(0, 8));
  });
}

/**
 * Item cell whose path distance is about equal from every spawn (spread <= 12%),
 * not too close to anyone and not visible from any spawn at the start.
 */
export function pickItemTile(g, spawns, viewRange, rng) {
  const fields = spawns.map((s) => bfs4(g, s.x, s.y));
  const options = [];
  for (let y = 1; y < g.h - 1; y += 2) {
    for (let x = 1; x < g.w - 1; x += 2) {
      const i = y * g.w + x;
      const d = fields.map((f) => f[i]);
      const lo = Math.min(...d), hi = Math.max(...d);
      if (lo < 14) continue; // also skips unreachable (-1)
      const seenAtStart = spawns.some(
        (s) => Math.hypot(s.x - x, s.y - y) <= viewRange + 1 && hasLOS(g, s.x + 0.5, s.y + 0.5, x + 0.5, y + 0.5),
      );
      if (seenAtStart) continue;
      const mean = d.reduce((a, b) => a + b, 0) / d.length;
      options.push({ x, y, spread: (hi - lo) / mean });
    }
  }
  if (!options.length) {
    return { ...rng.pick(g.cellTiles()), spread: 1 };
  }
  options.sort((a, b) => a.spread - b.spread);
  const fair = options.filter((o) => o.spread <= 0.12);
  return rng.pick(fair.length >= 3 ? fair : options.slice(0, 5));
}

/** Pick k points from pool that are at least minSep apart (farthest-point sampling), or null. */
function spreadOut(pool, k, minSep, rng) {
  const chosen = [rng.pick(pool)];
  while (chosen.length < k) {
    let best = null, bestD = -1;
    for (const c of pool) {
      let m = Infinity;
      for (const s of chosen) m = Math.min(m, Math.hypot(c.x - s.x, c.y - s.y));
      if (m > bestD) { bestD = m; best = c; }
    }
    if (bestD < minSep) return null;
    chosen.push(best);
  }
  return chosen;
}

/**
 * Fair round layout: the item goes near the middle, then four spawns far apart from each other
 * whose path distance to the item is (almost) the same for everyone.
 * Falls back to corner spawns + the fairest item cell if no such layout exists.
 */
export function pickLayout(g, viewRange, rng, count = 4) {
  const all = g.cellTiles(), r = (p) => Math.max(Math.abs(p.x - g.w / 2 + 0.5), Math.abs(p.y - g.h / 2 + 0.5)) / 2;
  let centre = all.filter((p) => r(p) <= 3), outer = all.filter((p) => r(p) >= 3);
  if (centre.length < 20) { centre = [...all]; outer = all; } // the ring has no middle: anywhere fair will do
  rng.shuffle(centre);
  const minSep = 12.4; // tiles between any two spawns
  // Distances to try: a comfortable walk first (about 6-15 s at full speed), then anything.
  const Ds = [];
  for (let D = 20; D <= 160; D += 2) Ds.push(D);
  rng.shuffle(Ds);
  const pref = (D) => (D >= 28 && D <= 72 ? 0 : 1);
  Ds.sort((a, b) => pref(a) - pref(b));
  for (const frac of [0.02, 0.05, 0.08]) {
    for (const item of centre) {
      const f = bfs4(g, item.x, item.y);
      const cand = [];
      for (const c of outer) {
        const d = f[c.y * g.w + c.x];
        if (d < 20) continue;
        if (Math.hypot(c.x - item.x, c.y - item.y) <= viewRange + 1 && hasLOS(g, c.x + 0.5, c.y + 0.5, item.x + 0.5, item.y + 0.5)) continue;
        cand.push({ x: c.x, y: c.y, d });
      }
      for (const D of Ds) {
        const tol = Math.max(1, Math.floor(D * frac));
        const pool = cand.filter((c) => Math.abs(c.d - D) <= tol);
        if (pool.length < count) continue;
        const spawns = spreadOut(pool, count, minSep, rng);
        if (!spawns) continue;
        const ds = spawns.map((s) => s.d);
        const mean = ds.reduce((a, b) => a + b, 0) / ds.length;
        return { item, spawns: spawns.map(({ x, y }) => ({ x, y })), spread: (Math.max(...ds) - Math.min(...ds)) / mean };
      }
    }
  }
  const spawns = pickSpawns(g, rng);
  const it = pickItemTile(g, spawns, viewRange, rng);
  return { item: { x: it.x, y: it.y }, spawns, spread: it.spread };
}

/**
 * Inner wall tiles that fall when the item is picked up at (cx, cy).
 * Weighted sampling: walls near the pickup point are much more likely to fall.
 * More walls fall wherever getting to the other side would take more than `detour` steps, so nobody is
 * next to a player they cannot get to.
 * Returned nearest first, so the collapse spreads out like a shockwave.
 */
export function pickCollapse(g, cx, cy, ratio, falloff, rng, detour = Infinity) {
  const walls = [];
  for (let y = 1; y < g.h - 1; y++) {
    for (let x = 1; x < g.w - 1; x++) {
      if (!g.isWall(x, y) || !g.inner[y * g.w + x]) continue; // the outer wall always stands
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      const weight = 0.2 + 2.2 * Math.exp(-d / falloff);
      walls.push({ x, y, d, key: Math.pow(rng.next(), 1 / weight) });
    }
  }
  walls.sort((a, b) => b.key - a.key);
  const n = Math.round(walls.length * ratio), out = walls.slice(0, n), after = g.clone();
  for (const w of out) after.set(w.x, w.y, 0);
  for (const w of rng.shuffle(walls.slice(n))) {
    const far = [[1, 0], [0, 1]].some(([dx, dy]) => after.isOpen(w.x - dx, w.y - dy) && after.isOpen(w.x + dx, w.y + dy)
      && !within(after, w.x - dx, w.y - dy, w.x + dx, w.y + dy, detour));
    if (!far) continue;
    after.set(w.x, w.y, 0);
    out.push(w);
  }
  return out.sort((a, b) => a.d - b.d);
}

/** Is (bx, by) at most `max` steps from (ax, ay)? */
function within(g, ax, ay, bx, by, max) {
  const seen = new Set([ay * g.w + ax]);
  let edge = [[ax, ay]];
  for (let n = 0; n < max && edge.length; n++) {
    const next = [];
    for (const [x, y] of edge) {
      for (const [dx, dy] of DIRS) {
        const u = x + dx, v = y + dy, i = v * g.w + u;
        if (g.isWall(u, v) || seen.has(i)) continue;
        if (u === bx && v === by) return true;
        seen.add(i);
        next.push([u, v]);
      }
    }
    edge = next;
  }
  return false;
}

/** Grid as text and back, to send a maze without its seed (the seed would give away where the weapon is). */
export const gridText = (g) => g.t.join('');
export function gridFromText(shape, text) {
  const g = shapedGrid(shape);
  if (text.length !== g.t.length) throw new Error('maze size');
  for (let i = 0; i < text.length; i++) g.t[i] = text[i] === '0' ? 0 : 1;
  return g;
}
