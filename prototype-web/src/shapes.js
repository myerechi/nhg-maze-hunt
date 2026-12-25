// Outer shapes of the maze. Each outline is a polygon in -1..1 (y grows southward); a maze cell belongs
// to the maze when its centre lies inside. `cells` = cells across, chosen so every shape has about the
// same floor area as the 15 x 15 square (225 cells) and rounds take equally long.
const arc = (n, f) => Array.from({ length: n }, (_, i) => f((i / n) * Math.PI * 2));
const circle = arc(96, (a) => [Math.cos(a), Math.sin(a)]);
const heart = (() => {
  const p = arc(120, (a) => [16 * Math.sin(a) ** 3, -(13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a))]);
  const ys = p.map((q) => q[1]), lo = Math.min(...ys), hi = Math.max(...ys);
  return p.map(([x, y]) => [x / 16, ((y - lo) / (hi - lo)) * 2 - 1]);
})();
const A = 0.53; // half width of the cross's arms

export const SHAPES = {
  circle: { name: '원', cells: 17, poly: circle },
  hexagon: { name: '육각형', cells: 19, poly: arc(6, (a) => [Math.sin(a), -Math.cos(a)]) },
  diamond: { name: '마름모', cells: 21, poly: [[0, -1], [1, 0], [0, 1], [-1, 0]] },
  cross: { name: '십자', cells: 17, poly: [[-A, -1], [A, -1], [A, -A], [1, -A], [1, A], [A, A], [A, 1], [-A, 1], [-A, A], [-1, A], [-1, -A], [-A, -A]] },
  heart: { name: '하트', cells: 19, poly: heart },
  ring: { name: '고리', cells: 19, poly: circle, hole: 0.42 },
  square: { name: '네모', cells: 15, poly: [[-1, -1], [1, -1], [1, 1], [-1, 1]] },
};
/** Shapes the random setting draws from. */
export const RANDOM_SHAPES = Object.keys(SHAPES).filter((id) => id !== 'square');

export function inPoly(poly, x, y) {
  let on = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) on = !on;
  }
  return on;
}

/** 1 for every cell inside the shape (largest connected piece only). */
export function shapeMask(shape) {
  const n = shape.cells, m = new Uint8Array(n * n), at = (c) => ((c + 0.5) / n) * 2 - 1;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (inPoly(shape.poly, at(x), at(y)) && Math.hypot(at(x), at(y)) >= (shape.hole || 0)) m[y * n + x] = 1;
    }
  }
  let best = [];
  const seen = new Uint8Array(n * n);
  for (let s = 0; s < m.length; s++) {
    if (!m[s] || seen[s]) continue;
    const part = [s];
    seen[s] = 1;
    for (let k = 0; k < part.length; k++) {
      const x = part[k] % n, y = (part[k] / n) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const u = x + dx, v = y + dy, j = v * n + u;
        if (u < 0 || v < 0 || u >= n || v >= n || !m[j] || seen[j]) continue;
        seen[j] = 1;
        part.push(j);
      }
    }
    if (part.length > best.length) best = part;
  }
  m.fill(0);
  for (const i of best) m[i] = 1;
  return m;
}

/** Tile-edge polygon around everything that is not void, in tiles. */
export function tracedEdge(g) {
  const solid = (x, y) => x >= 0 && y >= 0 && x < g.w && y < g.h && !g.void[y * g.w + x];
  const next = new Map(), W = g.w + 1;
  const edge = (ax, ay, bx, by) => { const k = ay * W + ax; next.set(k, [...(next.get(k) || []), [bx, by]]); };
  for (let y = 0; y < g.h; y++) {
    for (let x = 0; x < g.w; x++) {
      if (!solid(x, y)) continue;
      if (!solid(x, y - 1)) edge(x, y, x + 1, y);
      if (!solid(x + 1, y)) edge(x + 1, y, x + 1, y + 1);
      if (!solid(x, y + 1)) edge(x + 1, y + 1, x, y + 1);
      if (!solid(x - 1, y)) edge(x, y + 1, x, y);
    }
  }
  let best = [];
  while (next.size) {
    const k0 = next.keys().next().value, loop = [];
    let k = k0;
    do {
      const outs = next.get(k), [bx, by] = outs.pop();
      if (!outs.length) next.delete(k);
      loop.push([k % W, (k / W) | 0]);
      k = by * W + bx;
    } while (k !== k0 && next.has(k));
    if (loop.length > best.length) best = loop;
  }
  return best;
}

/** The shape's smooth outline in tiles, grown until it encloses the stepped tile edge. */
export function outline(g, edge) {
  const poly = g.shape.poly, c = g.w / 2;
  let s = 1;
  while (s < 1.6 && !edge.every(([x, y]) => inPoly(poly, (x - c) / (c * s), (y - c) / (c * s)))) s += 0.01;
  return poly.map(([x, y]) => [c + x * c * (s + 0.02), c + y * c * (s + 0.02)]);
}

/** Icon for the menu. */
export function shapeIcon(id) {
  const s = SHAPES[id], d = (p, k) => `M${p.map(([x, y]) => `${(32 + x * k).toFixed(1)} ${(32 + y * k).toFixed(1)}`).join('L')}z`;
  return `<svg class="ic" viewBox="0 0 64 64" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="${d(s.poly, 26)}${s.hole ? d(s.poly, 26 * s.hole) : ''}"/></svg>`;
}
