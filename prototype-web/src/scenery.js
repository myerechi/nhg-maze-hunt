// Dresses the collapsed maze as a real place: wall and floor surfaces, things on the walls, in corners,
// over corridors and on top of the walls, and tall landmarks outside to find your way by.
// Everything is instanced. Only corner props are solid (see `solids`); the rest hugs walls or hangs high.
import * as THREE from 'three';
import { CFG } from './config.js';
import { THEMES } from './themes.js';

const T = CFG.TILE, H = CFG.WALL_H, PI = Math.PI;
const { BoxGeometry, CylinderGeometry, ConeGeometry, SphereGeometry, IcosahedronGeometry, TorusGeometry, CircleGeometry } = THREE;

/* ---------- small geometry kit: a prop is a list of coloured parts ---------- */

const part = (geo, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => ({ geo, color, x, y, z, rx, ry, rz });
const box = (w, h, d, c, x, y, z, rx, ry, rz) => part(new BoxGeometry(w, h, d), c, x, y, z, rx, ry, rz);
const cyl = (r, h, c, x, y, z, rx, ry, rz, r2 = r, n = 12) => part(new CylinderGeometry(r2, r, h, n), c, x, y, z, rx, ry, rz);
const cone = (r, h, c, x, y, z, rx, ry, rz, n = 6) => part(new ConeGeometry(r, h, n), c, x, y, z, rx, ry, rz);
const ball = (r, c, x, y, z) => part(new SphereGeometry(r, 10, 8), c, x, y, z);
const rock = (r, c, x, y, z, a = 0) => part(new IcosahedronGeometry(r, 0), c, x, y, z, a, a * 2);
const ring = (r, t, c, x, y, z, rx, ry, rz, arc = PI * 2) => part(new TorusGeometry(r, t, 6, 20, arc), c, x, y, z, rx, ry, rz);
const disc = (r, c, x, y, z, n = 14) => part(new CircleGeometry(r, n), c, x, y, z, -PI / 2);

/** One geometry with vertex colours. `shade` fakes side light for parts drawn without lighting. */
function merge(parts, shade = false) {
  const pos = [], nor = [], col = [], c = new THREE.Color(), v = new THREE.Vector3();
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), n3 = new THREE.Matrix3(), one = new THREE.Vector3(1, 1, 1);
  for (const p of parts) {
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo, a = g.attributes.position, b = g.attributes.normal;
    m.compose(new THREE.Vector3(p.x, p.y, p.z), q.setFromEuler(e.set(p.rx, p.ry, p.rz)), one);
    n3.getNormalMatrix(m);
    for (let i = 0; i < a.count; i++) {
      v.fromBufferAttribute(a, i).applyMatrix4(m);
      pos.push(v.x, v.y, v.z);
      v.fromBufferAttribute(b, i).applyMatrix3(n3).normalize();
      nor.push(v.x, v.y, v.z);
      c.set(p.color);
      if (shade) c.multiplyScalar(0.92 + 0.1 * v.x + 0.1 * v.y);
      col.push(c.r, c.g, c.b);
    }
    if (g !== p.geo) g.dispose();
    p.geo.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return out;
}

const many = (n, f) => Array.from({ length: n }, (_, i) => f(i)).flat();
/** Repeatable scatter for building props (0..1). */
const noise = (i) => { const s = Math.sin(i * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s); };

/* ---------- props. Wall props: x along the wall, y up, z away from it (at most 0.36 m). ---------- */

const LEAF = ['#5d7f38', '#4b6c30', '#769647', '#8aa653'];
const vine = (x, len, seed) => many(Math.round(len / 0.13), (i) => {
  const r = noise(seed + i);
  return box(0.11 + r * 0.11, 0.1, 0.04, LEAF[(i + seed) % 4], x + Math.sin(i * 0.9 + seed) * 0.1, H - 0.05 - i * 0.13, 0.05 + r * 0.06, 0.3, r - 0.5, r * 2 - 1);
});
const bush = (s) => many(6, (i) => rock(s * (0.34 + noise(i) * 0.2), LEAF[i % 4], Math.cos(i * 1.1) * s * 0.36, s * (0.3 + noise(i + 9) * 0.35), Math.sin(i * 1.1) * s * 0.36, i));
const STONE = ['#c9ba92', '#b8a980', '#a69871'];

const ruins = () => ({
  face: [
    { w: 5, lit: [...vine(-0.9, 2.6, 1), ...vine(-0.45, 1.5, 4), ...vine(0.8, 2.1, 7)] },
    { w: 4, lit: [...vine(-1.4, 1.3, 2), ...vine(0.1, 3.1, 5), ...vine(0.5, 1.9, 8), ...vine(1.3, 0.9, 3)] },
    { // half column
      w: 3, lit: [box(1, 0.28, 0.34, STONE[1], 0, 0.14, 0.17), cyl(0.33, 2.7, STONE[0], 0, 1.6, 0, 0, 0, 0, 0.29), box(0.94, 0.22, 0.36, STONE[1], 0, 3.05, 0.18), box(1.14, 0.16, 0.36, STONE[0], 0, 3.24, 0.18),
        ...many(5, (i) => box(0.05, 2.6, 0.03, STONE[2], Math.sin((i - 2) * 0.5) * 0.3, 1.6, Math.cos((i - 2) * 0.5) * 0.3))],
    },
    { // carved sun relief
      w: 2, lit: [box(1.9, 1.9, 0.08, STONE[1], 0, 1.9, 0.04), ring(0.5, 0.08, STONE[0], 0, 1.9, 0.1), ball(0.24, STONE[0], 0, 1.9, 0.06),
        ...many(8, (i) => box(0.1, 0.3, 0.07, STONE[2], Math.sin((i * PI) / 4) * 0.77, 1.9 + Math.cos((i * PI) / 4) * 0.77, 0.1, 0, 0, (-i * PI) / 4))],
    },
    { // torch
      w: 2, light: ['#ffb25a', 2.3], lit: [box(0.2, 0.42, 0.08, '#4a4038', 0, 1.95, 0.04), cyl(0.05, 0.6, '#5a4030', 0, 2.12, 0.2, 0.35, 0, 0), cyl(0.09, 0.14, '#3c342c', 0, 2.4, 0.3, 0, 0, 0, 0.14)],
      glow: [cone(0.12, 0.42, '#ffb43c', 0, 2.68, 0.3), cone(0.07, 0.28, '#fff0a8', 0, 2.62, 0.31)],
    },
  ],
  corner: [
    { w: 3, r: 0.42, lit: [box(0.86, 0.2, 0.86, STONE[1], 0, 0.1, 0), cyl(0.33, 1.1, STONE[0], 0, 0.75, 0, 0, 0, 0, 0.31), cyl(0.31, 0.3, STONE[2], 0.03, 1.42, 0, 0.16, 0, 0.2, 0.29, 7)] },
    { w: 3, r: 0.38, lit: [cyl(0.2, 0.5, '#a5573a', 0, 0.25, 0, 0, 0, 0, 0.36), cyl(0.36, 0.34, '#b7633f', 0, 0.67, 0, 0, 0, 0, 0.2), cyl(0.24, 0.1, '#8f4a30', 0, 0.89, 0), ...bush(0.8).map((p) => ({ ...p, y: p.y + 0.85 }))] },
    { w: 4, r: 0.45, lit: bush(1.3) },
    { w: 2, r: 0.45, lit: [rock(0.42, STONE[1], 0, 0.3, 0, 1), rock(0.26, STONE[2], 0.35, 0.18, 0.25, 2), rock(0.2, STONE[0], -0.3, 0.14, 0.3, 4)] },
  ],
  top: [
    { w: 4, lit: bush(1.6) },
    { w: 3, lit: many(3, (i) => box(0.85, 0.5 + noise(i) * 0.5, 0.9, STONE[i], -1.35 + i * 1.35, 0.3, 0, 0, noise(i) * 0.2)) },
    { // a tree that took over the wall
      w: 1.5, lit: [cyl(0.24, 2.6, '#6b523a', 0, 1.3, 0, 0.05, 0, 0.08, 0.14), ...many(7, (i) => rock(0.75 + noise(i) * 0.4, LEAF[i % 4], Math.cos(i * 0.9) * 0.95, 2.9 + noise(i + 3) * 1.1, Math.sin(i * 0.9) * 0.95, i)),
        ...many(4, (i) => cyl(0.07, 1.5, '#6b523a', Math.cos(i * 1.6) * 1.3, -0.2, Math.sin(i * 1.6) * 1.3, 0, 0, Math.cos(i * 1.6) * 0.8, 0.04, 5))],
    },
  ],
  ground: [
    { w: 5, lit: many(9, (i) => cone(0.035, 0.24 + noise(i) * 0.22, LEAF[i % 4], (noise(i + 1) - 0.5) * 0.9, 0.13, (noise(i + 5) - 0.5) * 0.9, noise(i) * 0.5 - 0.25, 0, noise(i + 2) * 0.6 - 0.3, 3)) },
    { w: 3, lit: [disc(0.8, '#7d9552', 0, 0.014, 0, 9), disc(0.5, '#6c8846', 0.6, 0.018, 0.4, 8), disc(0.4, '#8aa35c', -0.5, 0.02, 0.5, 7)] },
    { w: 2, lit: many(8, (i) => part(new CircleGeometry(0.09, 5), ['#d8913c', '#c46a34', '#e0b04c'][i % 3], (noise(i) - 0.5) * 2.4, 0.022, (noise(i + 4) - 0.5) * 2.4, -PI / 2, 0, i)) },
    { w: 2, lit: many(6, (i) => [cyl(0.012, 0.3, '#5d7f38', (noise(i) - 0.5) * 1.2, 0.15, (noise(i + 7) - 0.5) * 1.2, 0, 0, 0, 0.012, 4), ball(0.05, ['#f4f0e0', '#e9c94f', '#d98aa8'][i % 3], (noise(i) - 0.5) * 1.2, 0.31, (noise(i + 7) - 0.5) * 1.2)]) },
  ],
  arch: [
    { // stone gateway across a corridor
      w: 1, lit: [-1, 1].flatMap((s) => [box(0.34, 2.7, 0.8, STONE[1], s * 1.83, 1.35, 0), box(0.5, 0.2, 0.96, STONE[0], s * 1.75, 2.72, 0), box(0.9, 0.34, 0.7, STONE[2], s * 1.5, 2.95, 0, 0, 0, s * -0.5)])
        .concat([box(4, 0.55, 0.8, STONE[0], 0, 3.42, 0), box(0.44, 0.68, 0.9, STONE[1], 0, 3.38, 0), ...vine(-0.7, 0.9, 3).map((p) => ({ ...p, y: p.y - 0.35, z: p.z + 0.4 })), ...vine(0.9, 1.1, 6).map((p) => ({ ...p, y: p.y - 0.35, z: p.z + 0.4 }))]),
    },
  ],
});

const RUST = '#8d4a2c', STEEL = '#7c858c', DARK = '#33363a', YEL = '#e8b21e';
const pipe = (y, r, c) => [cyl(r, T, c, 0, y, r + 0.05, 0, 0, PI / 2), ...[-1.5, 0, 1.5].map((x) => cyl(r + 0.045, 0.1, DARK, x, y, r + 0.05, 0, 0, PI / 2))];
const barrel = (c, x = 0, z = 0, y = 0) => [cyl(0.3, 0.92, c, x, y + 0.46, z), ...[0.04, 0.32, 0.62, 0.9].map((h) => cyl(0.32, 0.05, DARK, x, y + h, z))];
const crate = (s, x, y, z, a = 0) => [box(s, s, s, '#a87c48', x, y + s / 2, z, 0, a), ...[0.06, s - 0.06].map((h) => box(s + 0.05, 0.1, s + 0.05, '#7f5a32', x, y + h, z, 0, a))];

const factory = () => ({
  face: [
    { w: 4, lit: [...pipe(2.75, 0.13, RUST), ...pipe(3.1, 0.09, STEEL)] },
    { w: 3, lit: [...pipe(0.35, 0.12, '#5f7f86'), cyl(0.12, 2.5, '#5f7f86', 1.2, 1.6, 0.17), ring(0.2, 0.035, '#b3271e', 1.2, 1.5, 0.32), cyl(0.03, 0.2, DARK, 1.2, 1.5, 0.24, PI / 2)] },
    { // fan vent
      w: 2, lit: [box(1.5, 1.5, 0.12, STEEL, 0, 2, 0.06), part(new CircleGeometry(0.62, 24), '#1d1f22', 0, 2, 0.13), ring(0.62, 0.06, DARK, 0, 2, 0.14), ...many(4, (i) => box(0.24, 1.1, 0.02, '#565c62', 0, 2, 0.15, 0, 0, (i * PI) / 4)), cyl(0.1, 0.08, YEL, 0, 2, 0.18, PI / 2)],
    },
    { // switch box with warning plate
      w: 2, lit: [box(0.8, 1.1, 0.24, '#5c6a5e', -0.5, 1.6, 0.12), box(0.05, 0.24, 0.07, '#b3271e', -0.24, 1.6, 0.27), part(new CircleGeometry(0.19, 3), YEL, -0.55, 1.75, 0.25, 0, 0, PI / 2), cyl(0.04, 1.5, DARK, -0.5, 2.9, 0.08), box(0.9, 0.55, 0.03, YEL, 0.75, 2, 0.02), ...many(4, (i) => box(0.1, 0.62, 0.035, DARK, 0.44 + i * 0.21, 2, 0.022, 0, 0, -0.5))],
      glow: [ball(0.045, '#5dff8c', -0.72, 1.98, 0.25), ball(0.045, '#ff5a4a', -0.58, 1.98, 0.25)],
    },
    { w: 3, light: ['#ffd9a0', 3], lit: [box(0.1, 0.1, 0.34, DARK, 0, 3.05, 0.17), cone(0.3, 0.22, '#2f5d50', 0, 2.95, 0.3, 0, 0, 0, 16)], glow: [ball(0.12, '#fff1c8', 0, 2.83, 0.3)] },
    { w: 2, lit: many(6, (i) => box(0.12, 0.09, 0.3, DARK, 0, 0.5 + i * 0.55, 0.15)).concat([-0.28, 0.28].map((x) => box(0.06, H, 0.06, STEEL, x, H / 2, 0.3)), many(6, (i) => box(0.56, 0.04, 0.05, STEEL, 0, 0.5 + i * 0.55, 0.3))) },
  ],
  corner: [
    { w: 3, r: 0.4, lit: barrel('#2f6690') },
    { w: 3, r: 0.4, lit: [...barrel('#b04a2c'), box(0.3, 0.3, 0.02, YEL, 0, 0.5, 0.31)] },
    { w: 3, r: 0.48, lit: [...crate(0.8, 0, 0, 0, 0.15), ...crate(0.5, 0.05, 0.8, 0.02, 0.6)] },
    { w: 2, r: 0.42, lit: many(4, (i) => part(new TorusGeometry(0.29, 0.12, 8, 18), '#24262a', noise(i) * 0.06, 0.12 + i * 0.22, noise(i + 2) * 0.06, PI / 2)) },
  ],
  top: [
    { w: 3, lit: [box(1.7, 1, 1.4, '#8d9499', 0, 0.55, 0), part(new CircleGeometry(0.4, 18), DARK, 0, 0.55, 0.71), ring(0.42, 0.04, STEEL, 0, 0.55, 0.72), cyl(0.1, 0.7, STEEL, 0.5, 1.3, 0)] },
    { w: 3, lit: [-1.9, 0, 1.9].map((x) => cyl(0.04, 1.1, YEL, x, 0.55, 1.7)).concat([0.55, 1.05].map((y) => cyl(0.035, T, YEL, 0, y, 1.7, 0, 0, PI / 2))) },
    { w: 1.2, lit: [cyl(0.62, 3.6, '#a2654c', 0, 1.8, 0, 0, 0, 0, 0.46, 14), cyl(0.52, 0.35, '#e7e0d6', 0, 3.1, 0, 0, 0, 0, 0.5, 14), cyl(0.52, 0.12, DARK, 0, 3.62, 0)] },
    { w: 1.2, lit: [...[[-0.6, -0.6], [0.6, -0.6], [-0.6, 0.6], [0.6, 0.6]].map(([x, z]) => cyl(0.06, 1.4, DARK, x, 0.7, z)), cyl(0.95, 1.5, '#8a9298', 0, 2.1, 0, 0, 0, 0, 0.95, 16), cone(1.05, 0.5, RUST, 0, 3.1, 0, 0, 0, 0, 16)] },
  ],
  ground: [
    { w: 3, lit: [disc(0.9, '#4d4a4c', 0, 0.014, 0, 12), disc(0.5, '#403d40', 0.7, 0.017, 0.3, 10)] },
    { w: 2, lit: [box(1.3, 0.02, 1.3, DARK, 0, 0.012, 0), ...many(8, (i) => box(0.06, 0.03, 1.2, STEEL, -0.53 + i * 0.15, 0.018, 0))] },
    { w: 3, lit: many(4, (i) => box(0.14, 0.012, 0.62, YEL, 0, 0.012, -1.5 + i)) },
    { w: 2, lit: [box(0.7, 0.05, 0.16, '#a87c48', 0.2, 0.03, 0.3, 0, 0.5), box(0.5, 0.05, 0.14, '#8f6a3c', -0.4, 0.03, -0.3, 0, -0.8), cyl(0.05, 0.5, RUST, -0.5, 0.06, 0.6, PI / 2, 0, 0.7), rock(0.1, '#8a8580', 0.6, 0.05, -0.4, 1)] },
  ],
  arch: [
    { // steel gantry with a lamp and pipes
      w: 1, light: ['#ffd9a0', 3.4], lit: [-1, 1].flatMap((s) => [box(0.2, 3.3, 0.24, YEL, s * 1.88, 1.65, 0), box(0.6, 0.12, 0.16, DARK, s * 1.62, 2.98, 0, 0, 0, s * -0.8), ...many(3, (i) => box(0.215, 0.2, 0.255, DARK, s * 1.88, 0.3 + i * 0.5, 0))])
        .concat([box(4, 0.34, 0.28, YEL, 0, 3.38, 0), cyl(0.12, T, RUST, 0, 3.7, 0.3, 0, 0, PI / 2), cyl(0.02, 0.3, DARK, 0, 3.08, 0), cone(0.36, 0.22, '#2f5d50', 0, 2.88, 0, 0, 0, 0, 18)]),
      glow: [ball(0.14, '#fff1c8', 0, 2.75, 0)],
    },
  ],
});

const NEON = ['#ff4f8b', '#35e0ff', '#ffd23f', '#8dff6a', '#b58cff'];
const tube = (w, h, d, c, x, y, z, a = 0) => box(w, h, d, c, x, y, z, 0, 0, a);
const sign = (c, c2, glyph) => ({
  lit: [box(1.7, 0.95, 0.12, '#17182b', 0, 2.75, 0.14), box(0.1, 0.1, 0.1, '#4b4d66', -0.6, 2.75, 0.05), box(0.1, 0.1, 0.1, '#4b4d66', 0.6, 2.75, 0.05)],
  glow: [tube(1.6, 0.05, 0.05, c, 0, 3.17, 0.22), tube(1.6, 0.05, 0.05, c, 0, 2.33, 0.22), tube(0.05, 0.86, 0.05, c, -0.78, 2.75, 0.22), tube(0.05, 0.86, 0.05, c, 0.78, 2.75, 0.22), ...glyph(c2)],
});
const lantern = (x, y, z, c = '#ff7a4a') => [part(new SphereGeometry(0.17, 10, 8), c, x, y, z), cyl(0.08, 0.05, '#ffd9a0', x, y - 0.17, z)];
const caps = (x, y, z) => [cyl(0.1, 0.05, '#17182b', x, y + 0.17, z), cyl(0.012, 0.2, '#17182b', x, y + 0.28, z)];

const night = () => ({
  face: [
    { w: 2, light: ['#ff4f8b', 2.6], ...sign(NEON[0], NEON[1], (c) => [part(new TorusGeometry(0.2, 0.03, 6, 20), c, -0.3, 2.75, 0.22), tube(0.5, 0.05, 0.05, c, 0.35, 2.87, 0.22), tube(0.35, 0.05, 0.05, c, 0.28, 2.65, 0.22)]) },
    { w: 2, light: ['#35e0ff', 2.6], ...sign(NEON[1], NEON[2], (c) => [tube(0.75, 0.06, 0.05, c, -0.1, 2.75, 0.22), tube(0.32, 0.06, 0.05, c, 0.32, 2.85, 0.22, -0.8), tube(0.32, 0.06, 0.05, c, 0.32, 2.65, 0.22, 0.8)]) },
    { w: 2, light: ['#b58cff', 2.6], ...sign(NEON[4], NEON[3], (c) => many(4, (i) => tube(0.06, 0.24 + i * 0.09, 0.05, c, -0.42 + i * 0.28, 2.55 + i * 0.045, 0.22))) },
    { // closed shop
      w: 4, lit: [box(2.7, 2.3, 0.06, '#5b5e7d', 0, 1.15, 0.03), ...many(9, (i) => box(2.6, 0.06, 0.04, '#73769a', 0, 0.2 + i * 0.25, 0.075)), box(2.9, 0.34, 0.22, '#3a3c58', 0, 2.45, 0.11), ...many(7, (i) => box(0.42, 0.42, 0.03, i % 2 ? '#e9e4d6' : '#c23b4a', -1.26 + i * 0.42, 2.5, 0.27, -0.45))],
    },
    { // lit window with a counter
      w: 2, light: ['#ffcf7a', 2.6], lit: [box(1.9, 1.25, 0.08, '#4a3a3a', 0, 1.75, 0.04), box(2.1, 0.09, 0.34, '#8a5f3c', 0, 1.08, 0.17), box(0.07, 1.1, 0.05, '#4a3a3a', 0, 1.75, 0.1), cyl(0.09, 0.22, '#c23b4a', -0.6, 1.24, 0.2), cyl(0.08, 0.17, '#e9e4d6', 0.5, 1.21, 0.2)],
      glow: [box(1.65, 1, 0.02, '#ffd48a', 0, 1.75, 0.085)],
    },
    { w: 3, light: ['#ff9a5a', 2.6], lit: [cyl(0.02, 3.4, '#17182b', 0, 3.2, 0.2, 0, 0, PI / 2), ...[-1.2, -0.4, 0.4, 1.2].flatMap((x) => caps(x, 2.85, 0.2))], glow: [-1.2, -0.4, 0.4, 1.2].flatMap((x) => lantern(x, 2.85, 0.19)) },
    { w: 2, lit: [...many(3, (i) => [box(0.62, 0.86, 0.02, ['#e9e4d6', '#c23b4a', '#3f7f9a'][i], -0.75 + i * 0.74, 1.7 + noise(i) * 0.12, 0.015, 0, 0, noise(i + 4) * 0.1 - 0.05), box(0.4, 0.07, 0.025, '#17182b', -0.75 + i * 0.74, 1.85, 0.02), part(new CircleGeometry(0.14, 12), '#ffd23f', -0.75 + i * 0.74, 1.56, 0.03)])] },
  ],
  corner: [
    { // vending machine
      w: 3, r: 0.48, light: ['#bfe9ff', 2.2], lit: [box(0.8, 1.85, 0.7, '#c23b4a', 0, 0.93, 0), box(0.16, 0.5, 0.03, '#17182b', 0.28, 0.95, 0.36), ...many(12, (i) => box(0.09, 0.17, 0.02, ['#c23b4a', '#3f7f9a', '#e0a92e'][i % 3], -0.29 + (i % 4) * 0.13, 0.98 + Math.floor(i / 4) * 0.27, 0.385))],
      glow: [box(0.56, 0.86, 0.02, '#e6f7ff', -0.09, 1.27, 0.36)],
    },
    { w: 2, r: 0.4, lit: [cyl(0.27, 0.8, '#4c5f6b', 0, 0.4, 0, 0, 0, 0, 0.32), cyl(0.35, 0.08, '#37454e', 0, 0.84, 0), rock(0.24, '#23242e', 0.38, 0.2, 0.2, 2)] },
    { w: 3, r: 0.4, lit: [cyl(0.26, 0.46, '#8a5f3c', 0, 0.23, 0, 0, 0, 0, 0.34), ...bush(1.05).map((p) => ({ ...p, y: p.y + 0.4 }))] },
    { w: 2, r: 0.48, lit: [...crate(0.7, 0, 0, 0, 0.2), ...many(7, (i) => ball(0.13, ['#e2703a', '#d9a441'][i % 2], Math.cos(i) * 0.2, 0.76, Math.sin(i) * 0.2))] },
  ],
  top: [
    { w: 2, lit: [box(0.12, 1, 0.12, '#17182b', -1.1, 0.5, 0), box(0.12, 1, 0.12, '#17182b', 1.1, 0.5, 0), box(3, 1.2, 0.16, '#20223a', 0, 1.5, 0)], glow: [-1, 1].flatMap((s) => [box(2.7, 0.06, 0.02, NEON[2], 0, 1.98, s * 0.1), box(2.7, 0.06, 0.02, NEON[2], 0, 1.02, s * 0.1), part(new CircleGeometry(0.3, 20), NEON[0], -0.8, 1.5, s * 0.1, 0, s < 0 ? PI : 0), box(1.2, 0.12, 0.02, NEON[1], 0.45, 1.62, s * 0.1), box(0.8, 0.12, 0.02, NEON[1], 0.25, 1.36, s * 0.1)]) },
    { w: 3, lit: [cyl(0.05, 2.4, '#6b6e88', 0, 1.2, 0), ...many(4, (i) => box(1.3 - i * 0.25, 0.04, 0.04, '#6b6e88', 0, 1.4 + i * 0.27, 0)), box(0.9, 0.7, 0.7, '#565a78', 1.1, 0.35, 0.3)], glow: [ball(0.08, '#ff4a4a', 0, 2.45, 0)] },
    { w: 2, lit: [box(T, 0.3, T, '#3a3c58', 0, 0.12, 0), part(new ConeGeometry(3.1, 1.5, 4), '#7a3344', 0, 1, 0, 0, PI / 4), box(0.3, 0.3, 0.3, '#d9a441', 0, 1.78, 0)] },
    { w: 2, lit: bush(1.3) },
  ],
  ground: [
    { w: 2, lit: [disc(0.42, '#3b3d52', 0, 0.014, 0, 20), part(new THREE.RingGeometry(0.34, 0.4, 20), '#6b6e88', 0, 0.018, 0, -PI / 2), ...many(3, (i) => box(0.5, 0.01, 0.05, '#6b6e88', 0, 0.016, -0.15 + i * 0.15))] },
    { w: 3, lit: many(5, (i) => box(0.36, 0.012, 2.4, '#c9c7d6', -1.3 + i * 0.65, 0.012, 0)) },
    { w: 3, lit: many(5, (i) => part(new CircleGeometry(0.1 + noise(i) * 0.06, 4), ['#e9e4d6', '#c23b4a', '#d9a441'][i % 3], (noise(i + 2) - 0.5) * 2, 0.02, (noise(i + 8) - 0.5) * 2, -PI / 2, 0, i)) },
  ],
  arch: [
    { // red gate with lanterns
      w: 1, light: ['#ff9a5a', 3.2], lit: [-1, 1].map((s) => cyl(0.16, 3.3, '#b5313f', s * 1.8, 1.65, 0)).concat([-1, 1].map((s) => cyl(0.2, 0.3, '#17182b', s * 1.8, 0.15, 0)), [box(4, 0.26, 0.3, '#b5313f', 0, 2.98, 0), box(4.6, 0.3, 0.44, '#17182b', 0, 3.6, 0), box(4.2, 0.2, 0.36, '#b5313f', 0, 3.38, 0), box(0.5, 0.42, 0.1, '#d9a441', 0, 3.18, 0.18)], [-0.95, 0.95].flatMap((x) => caps(x, 2.55, 0))),
      glow: [-0.95, 0.95].flatMap((x) => lantern(x, 2.55, 0)),
    },
    { // festival lights strung from wall to wall
      w: 1, light: ['#ffcf7a', 3.2], lit: many(12, (i) => cyl(0.012, 0.36, '#17182b', -1.83 + i * 0.333, 3.2 - Math.cos((i - 5.5) * 0.28) * 0.24, 0, 0, 0, PI / 2 + (i - 5.5) * -0.04)),
      glow: many(9, (i) => ball(0.07, NEON[i % 5], -1.7 + i * 0.425, 3.08 - Math.cos((i - 4) * 0.36) * 0.24, 0)),
    },
  ],
});
const KITS = { ruins, factory, night };

/* ---------- landmarks: one per side of the map, about 40 m tall, seen over the walls ---------- */

const LANDMARKS = {
  ruins: (a, b) => [
    [box(26, 8, 26, a, 0, 4, 0), box(20, 8, 20, a, 0, 12, 0), box(14, 8, 14, a, 0, 20, 0), box(8, 9, 8, a, 0, 28, 0), box(4, 34, 1, b, 0, 15, 13.5, -0.33)], // step pyramid
    [cyl(6, 34, a, 0, 17, 0, 0, 0, 0, 5), cyl(6.6, 3, b, 0, 33, 0), ...many(5, (i) => box(2.4, 4, 2.4, a, Math.cos(i * 1.05) * 5.4, 36, Math.sin(i * 1.05) * 5.4)), box(1.6, 5, 1, b, 0, 22, 5.6)], // round tower
    [cyl(3, 24, b, 0, 12, 0, 0, 0, 0.05, 1.8), ...many(9, (i) => rock(8 + noise(i) * 3, a, Math.cos(i * 0.8) * 8, 27 + noise(i + 3) * 9, Math.sin(i * 0.8) * 8, i))], // giant tree
    [...[-15, -5, 5, 15].map((x) => box(3, 26, 4, a, x, 13, 0)), box(36, 4, 5, a, 0, 28, 0), ...[-10, 0, 10].map((x) => ring(3.6, 1, a, x, 22.5, 0, 0, 0, 0, PI)), box(12, 3, 4, b, -9, 31.5, 0)], // aqueduct
  ],
  factory: (a, b) => [
    [-9, 0, 9].flatMap((x, i) => [cyl(2.6, 32 + i * 5, a, x, 16 + i * 2.5, 0, 0, 0, 0, 1.8), cyl(2.2, 3, '#e0a08a', x, 26 + i * 5, 0)]), // three chimneys
    [cyl(13, 14, a, 0, 7, 0, 0, 0, 0, 9, 24), cyl(9, 16, a, 0, 22, 0, 0, 0, 0, 10.5, 24), cyl(10.6, 1, b, 0, 30, 0, 0, 0, 0, 10.6, 24)], // cooling tower
    [box(2.4, 40, 2.4, b, 0, 20, 0), box(40, 2, 2, b, 8, 38, 0), box(5, 4, 4, a, -10, 36, 0), box(1.4, 8, 1.4, b, 0, 43, 0), box(0.3, 14, 0.3, b, 22, 30, 0), box(5, 3, 3, a, 22, 22, 0), box(20, 0.4, 0.4, b, 9, 42.5, 0, 0, 0, -0.38)], // crane
    [...[[-6, -6], [6, -6], [-6, 6], [6, 6]].map(([x, z]) => cyl(0.8, 26, b, x, 13, z)), ...[8, 18].map((y) => box(13, 0.8, 13, b, 0, y, 0)), cyl(9, 11, a, 0, 31, 0, 0, 0, 0, 9, 20), cone(9.6, 5, b, 0, 39, 0, 0, 0, 0, 20)], // water tower
  ],
  night: (a, b) => [
    [ring(16, 0.7, NEON[0], 0, 22, 0), ring(13.5, 0.35, NEON[1], 0, 22, 0), ...many(6, (i) => box(0.5, 32, 0.5, b, 0, 22, 0, 0, 0, (i * PI) / 6)), ...many(12, (i) => box(2.2, 2.2, 2, NEON[i % 5], Math.cos((i * PI) / 6) * 16, 22 + Math.sin((i * PI) / 6) * 16, 0)), box(1.4, 26, 1.4, b, -6, 11, -1, 0, 0, -0.5), box(1.4, 26, 1.4, b, 6, 11, -1, 0, 0, 0.5)], // ferris wheel
    [0, 1, 2, 3, 4].flatMap((i) => [box(13 - i * 1.8, 5.4, 13 - i * 1.8, a, 0, 3 + i * 7.4, 0), part(new ConeGeometry(12.5 - i * 1.6, 3, 4), b, 0, 7 + i * 7.4, 0, 0, PI / 4), box(7 - i, 1.6, 13.4 - i * 1.8, '#ffcf7a', 0, 3 + i * 7.4, 0)]).concat([cyl(0.5, 8, b, 0, 40, 0)]), // pagoda
    [-11, 0, 11].flatMap((x, i) => [box(9, 30 + i * 7, 9, i % 2 ? b : a, x, 15 + i * 3.5, i * 2), ...many(16, (j) => (noise(i * 20 + j) > 0.35 ? [box(1.3, 1.5, 9.3, ['#ffd48a', '#9fd8ff'][j % 2], x - 2.8 + (j % 4) * 1.9, 5 + Math.floor(j / 4) * 7, i * 2)] : []))]), // office towers
    [cone(5, 42, b, 0, 21, 0, 0, 0, 0, 4), ring(5, 0.5, NEON[2], 0, 14, 0, PI / 2), ring(3.4, 0.5, NEON[2], 0, 24, 0, PI / 2), ball(1.4, '#ff4a4a', 0, 42.5, 0), cyl(4, 2.5, a, 0, 30, 0)], // broadcast tower
  ],
};

/* ---------- surfaces ---------- */

const canvas = (w, h) => { const cv = document.createElement('canvas'); cv.width = w; cv.height = h; return [cv, cv.getContext('2d')]; };
const texture = (cv) => {
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
};
const R = Math.random;
function speckle(c, w, h, n, colors, size = 2) {
  for (let i = 0; i < n; i++) { c.fillStyle = colors[i % colors.length]; c.fillRect(R() * w, R() * h, 1 + R() * size, 1 + R() * size); }
}
function blob(c, x, y, r, color) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = g;
  c.fillRect(x - r, y - r, r * 2, r * 2);
}
/** Rows of stones or bricks that also line up at the texture's left and right edge. */
function courses(c, W, y0, y1, rows, per, joint, gap, shade) {
  c.fillStyle = joint;
  c.fillRect(0, y0, W, y1 - y0);
  const rh = (y1 - y0) / rows, bw = W / per;
  for (let r = 0; r < rows; r++) {
    for (let i = 0; i < per; i++) {
      const x = i * bw + (r % 2 ? bw / 2 : 0), col = shade(r, i);
      for (const ox of [x, x - W]) {
        c.fillStyle = col;
        c.fillRect(ox + gap / 2, y0 + r * rh + gap / 2, bw - gap, rh - gap);
        c.fillStyle = 'rgba(255,255,255,0.13)';
        c.fillRect(ox + gap / 2, y0 + r * rh + gap / 2, bw - gap, 2);
        c.fillStyle = 'rgba(0,0,0,0.13)';
        c.fillRect(ox + gap / 2, y0 + (r + 1) * rh - gap / 2 - 3, bw - gap, 3);
      }
    }
  }
}
const pick = (a) => a[Math.floor(R() * a.length)];

const SURFACE = {
  ruins: {
    wall(c, W, H2) {
      courses(c, W, 0, H2, 6, 4, '#7d7252', 6, () => pick(['#cdbd94', '#c2b287', '#d6c8a2', '#b9a97f', '#c8b88c']));
      speckle(c, W, H2, 4200, ['rgba(70,60,35,0.14)', 'rgba(255,250,225,0.18)'], 3);
      for (let i = 0; i < 26; i++) blob(c, R() * W, H2 - R() ** 2 * 170, 24 + R() * 44, 'rgba(92,120,52,0.5)');
      for (let i = 0; i < 8; i++) blob(c, R() * W, R() * 60, 20 + R() * 40, 'rgba(96,122,56,0.4)');
    },
    floor(c, S) {
      c.fillStyle = '#6f8349';
      c.fillRect(0, 0, S, S);
      speckle(c, S, S, 5000, ['#5f763c', '#83975a', '#768b4e'], 3);
      const n = 4, s = S / n;
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        if (R() < 0.12) continue; // missing slab: grass
        const g = 5 + R() * 5;
        c.fillStyle = pick(['#c5b88f', '#b9ac84', '#cfc39c', '#b0a37c']);
        c.beginPath();
        c.roundRect(x * s + g, y * s + g, s - g * 2, s - g * 2, 12);
        c.fill();
      }
      speckle(c, S, S, 2600, ['rgba(70,60,35,0.14)', 'rgba(255,250,225,0.2)'], 2);
      for (let i = 0; i < 9; i++) blob(c, 60 + R() * (S - 120), 60 + R() * (S - 120), 30 + R() * 30, 'rgba(104,130,62,0.45)');
    },
  },
  factory: {
    wall(c, W, H2) {
      const m = 150; // corrugated metal above brick
      for (let x = 0; x < W; x += 32) {
        const g = c.createLinearGradient(x, 0, x + 32, 0);
        g.addColorStop(0, '#7b9094'); g.addColorStop(0.5, '#a9bbbd'); g.addColorStop(1, '#6d8286');
        c.fillStyle = g;
        c.fillRect(x, 0, 32, m);
      }
      for (let i = 0; i < 16; i++) { const x = R() * W, l = 30 + R() * 110, g = c.createLinearGradient(0, 0, 0, l); g.addColorStop(0, 'rgba(150,72,34,0.6)'); g.addColorStop(1, 'rgba(150,72,34,0)'); c.fillStyle = g; c.fillRect(x, 0, 5 + R() * 18, l); }
      courses(c, W, m, H2, 12, 8, '#a08c7c', 4, () => pick(['#b0644a', '#a65a42', '#bd7256', '#9a523d', '#b56a4e']));
      c.fillStyle = '#4a4744';
      c.fillRect(0, m - 6, W, 14);
      speckle(c, W, H2, 3800, ['rgba(40,25,20,0.16)', 'rgba(255,235,215,0.13)'], 2);
      for (let x = -40; x < W; x += 64) { // hazard band at the foot
        c.fillStyle = '#e2ad22';
        c.fillRect(x + 40, H2 - 30, 64, 30);
      }
      c.fillStyle = '#2b2c2e';
      for (let x = -64; x < W + 64; x += 64) { c.beginPath(); c.moveTo(x, H2); c.lineTo(x + 30, H2 - 30); c.lineTo(x + 62, H2 - 30); c.lineTo(x + 32, H2); c.fill(); }
      for (let i = 0; i < 6; i++) blob(c, R() * W, H2 - 60 - R() * 100, 50 + R() * 50, 'rgba(40,30,28,0.24)');
    },
    floor(c, S) {
      c.fillStyle = '#b3aca4';
      c.fillRect(0, 0, S, S);
      for (const [x, y] of [[0, 0], [1, 1]]) { c.fillStyle = 'rgba(70,60,54,0.07)'; c.fillRect((x * S) / 2, (y * S) / 2, S / 2, S / 2); }
      speckle(c, S, S, 6500, ['rgba(60,50,45,0.13)', 'rgba(255,248,238,0.22)'], 2);
      for (let i = 0; i < 7; i++) blob(c, 70 + R() * (S - 140), 70 + R() * (S - 140), 26 + R() * 44, 'rgba(58,48,44,0.32)');
      c.fillStyle = 'rgba(58,50,46,0.55)';
      for (const p of [0, S / 2]) { c.fillRect(p, 0, 4, S); c.fillRect(0, p, S, 4); }
      c.strokeStyle = 'rgba(58,50,46,0.4)';
      c.lineWidth = 1.6;
      for (let i = 0; i < 3; i++) { let x = 80 + R() * 350, y = 80 + R() * 350; c.beginPath(); c.moveTo(x, y); for (let j = 0; j < 7; j++) c.lineTo((x += R() * 44 - 22), (y += R() * 34 - 8)); c.stroke(); }
    },
  },
  night: {
    wall(c, W, H2) {
      const g = c.createLinearGradient(0, 0, 0, H2);
      g.addColorStop(0, '#8f93bb'); g.addColorStop(1, '#a5a7c9');
      c.fillStyle = g;
      c.fillRect(0, 0, W, H2);
      speckle(c, W, H2, 4200, ['rgba(35,35,75,0.13)', 'rgba(240,240,255,0.12)'], 3);
      for (let i = 0; i < 12; i++) { const x = R() * W, l = 60 + R() * 170, q = c.createLinearGradient(0, 0, 0, l); q.addColorStop(0, 'rgba(38,38,78,0.3)'); q.addColorStop(1, 'rgba(38,38,78,0)'); c.fillStyle = q; c.fillRect(x, 0, 6 + R() * 26, l); }
      const y0 = H2 - 140; // tiled lower wall
      courses(c, W, y0, H2, 5, 16, '#4b4f78', 3, (r) => (r === 0 ? '#c9566a' : pick(['#5f79a0', '#6783ab', '#587196', '#6e8bb3'])));
      c.fillStyle = '#33365a';
      c.fillRect(0, y0 - 8, W, 8);
      c.fillRect(0, 0, W, 14);
      c.fillRect(0, 0, 10, H2);
    },
    floor(c, S) {
      c.fillStyle = '#565877';
      c.fillRect(0, 0, S, S);
      const n = 8, s = S / n;
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        c.fillStyle = pick(['#8385a6', '#8c8eb0', '#7a7c9d', '#9092b3']);
        c.fillRect(x * s + 2, y * s + 2, s - 4, s - 4);
        c.fillStyle = 'rgba(255,255,255,0.1)';
        c.fillRect(x * s + 2, y * s + 2, s - 4, 2);
      }
      speckle(c, S, S, 4200, ['rgba(35,35,75,0.13)', 'rgba(240,240,255,0.12)'], 2);
      for (let i = 0; i < 4; i++) blob(c, 90 + R() * (S - 180), 90 + R() * (S - 180), 50 + R() * 40, 'rgba(48,52,104,0.42)');
    },
  },
};

const texCache = {};
/** Wall and floor textures of a theme, painted once on first use. */
export function themeTextures(id) {
  if (!texCache[id]) {
    const [w, wc] = canvas(512, 460), [f, fc] = canvas(512, 512);
    SURFACE[id].wall(wc, 512, 460);
    SURFACE[id].floor(fc, 512);
    texCache[id] = { wall: texture(w), floor: texture(f) };
  }
  return texCache[id];
}

/** Recolours the sky dome; its sun or moon (and the stars at night) hang on it. */
export function tintSky(sky, th) {
  const pos = sky.geometry.attributes.position, col = sky.geometry.attributes.color;
  const a = new THREE.Color(th.dusk), b = new THREE.Color(th.zenith), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    c.copy(a).lerp(b, Math.min(1, Math.max(0, pos.getY(i) / 220 - 0.04) * 1.5) ** 0.7);
    col.setXYZ(i, c.r, c.g, c.b);
  }
  col.needsUpdate = true;
  if (!sky.userData.disc) {
    const mat = () => new THREE.MeshBasicMaterial({ fog: false, transparent: true, depthWrite: false });
    const d = (sky.userData.disc = new THREE.Mesh(new CircleGeometry(1, 40), mat()));
    d.position.set(-0.34, 0.4, 0.62).normalize().multiplyScalar(205); // same side as the light
    d.lookAt(0, 0, 0);
    d.renderOrder = -8;
    const p = [];
    for (let i = 0; i < 420; i++) {
      const t = noise(i) * PI * 2, y = 0.12 + noise(i + 500) * 0.85, r = Math.sqrt(1 - y * y);
      p.push(Math.cos(t) * r * 208, y * 208, Math.sin(t) * r * 208);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    const s = (sky.userData.stars = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xe8ecff, size: 1.8, sizeAttenuation: false, fog: false, transparent: true, depthWrite: false })));
    s.renderOrder = -9;
    sky.add(s, d);
  }
  sky.userData.disc.material.color.set(th.disc[0]);
  sky.userData.disc.scale.setScalar(th.disc[1]);
  sky.userData.stars.visible = th === THEMES.night;
}

/* ---------- placing ---------- */

const weighted = (list, rng) => {
  let r = rng.next() * list.reduce((s, p) => s + p.w, 0);
  for (const p of list) if ((r -= p.w) <= 0) return p;
  return list[0];
};

export class Scenery {
  constructor() {
    this.group = new THREE.Group();
    this.group.visible = false;
    this.lit = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    this.glow = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
    this.far = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false });
    const [cv, c] = canvas(64, 64);
    blob(c, 32, 32, 32, 'rgba(255,255,255,0.95)');
    this.pool = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, opacity: 0.42, depthWrite: false, fog: false, blending: THREE.AdditiveBlending });
    this.poolGeo = new THREE.PlaneGeometry(2, 2);
    this.built = {}; // theme -> props with merged geometry
  }

  kit(id) {
    if (this.built[id]) return this.built[id];
    const out = {};
    for (const [slot, list] of Object.entries(KITS[id]())) {
      out[slot] = list.map((p) => ({ w: p.w, r: p.r, light: p.light, lit: p.lit && merge(p.lit), glow: p.glow && merge(p.glow) }));
    }
    const th = THEMES[id], a = new THREE.Color(th.far).lerp(new THREE.Color(th.dusk), 0.32), b = a.clone().multiplyScalar(0.8);
    out.landmarks = LANDMARKS[id](a, b).map((p) => merge(p, true));
    const hill = new THREE.Color(th.far).lerp(new THREE.Color(th.dusk), 0.62);
    out.hill = merge(id === 'ruins' ? [part(new SphereGeometry(1, 14, 8), hill)] : [box(1, 2, 1, hill)], true);
    return (this.built[id] = out);
  }

  clear() {
    for (const o of [...this.group.children]) {
      this.group.remove(o);
      if (o.isInstancedMesh) o.dispose();
    }
    this.group.visible = false;
  }

  /** k = 0: plan view, nothing shown; the dressing grows out of the ground as k goes to 1. */
  show(k) {
    this.group.visible = k > 0.02;
    this.group.scale.y = Math.max(0.02, k);
  }

  /** Returns the solid corner props per tile: Map(tile index -> [{ x, y, r }]) in tiles. */
  build(id, g, rng, reach) {
    this.clear();
    const kit = this.kit(id), put = new Map(), pools = [], solids = new Map();
    const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    const place = (p, x, y, z, yaw, s = 1) => {
      if (!put.has(p)) put.set(p, []);
      put.get(p).push(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q.setFromAxisAngle(up, yaw), new THREE.Vector3(s, s, s)));
    };
    const light = (p, x, z) => { if (p.light) pools.push([x, z, p.light[1], p.light[0]]); };
    const DIR = [[1, 0], [0, 1], [-1, 0], [0, -1]];
    const arches = [];

    for (let y = 1; y < g.h - 1; y++) {
      for (let x = 1; x < g.w - 1; x++) {
        const cx = (x + 0.5) * T, cz = (y + 0.5) * T;
        if (g.isWall(x, y)) {
          if (!g.void[y * g.w + x] && rng.next() < 0.3) place(weighted(kit.top, rng), cx, H, cz, (rng.int(4) * PI) / 2);
          continue;
        }
        const wall = DIR.map(([dx, dy]) => g.isWall(x + dx, y + dy));
        // Over a corridor: walls on two opposite sides, open along the other axis, not too close to the last one.
        const ns = wall[1] && wall[3] && !wall[0] && !wall[2], ew = wall[0] && wall[2] && !wall[1] && !wall[3];
        let arch = false;
        if ((ns || ew) && rng.next() < 0.22 && !arches.some((a) => Math.hypot(a[0] - x, a[1] - y) < 3)) {
          const p = weighted(kit.arch, rng);
          place(p, cx, 0, cz, ns ? PI / 2 : 0);
          light(p, cx, cz);
          arches.push([x, y]);
          arch = true;
        }
        // On the walls.
        if (!arch) for (let d = 0; d < 4; d++) {
          if (!wall[d] || rng.next() > 0.5) continue;
          const p = weighted(kit.face, rng), [dx, dy] = DIR[d];
          place(p, cx + (dx * T) / 2, 0, cz + (dy * T) / 2, Math.atan2(-dx, -dy));
          light(p, cx + dx * (T / 2 - 0.9), cz + dy * (T / 2 - 0.9));
        }
        // In corners between two walls.
        for (let d = 0; d < 4 && !arch; d++) {
          const e = (d + 1) % 4;
          if (!wall[d] || !wall[e] || rng.next() > 0.42) continue;
          const p = weighted(kit.corner, rng), sx = DIR[d][0] + DIR[e][0], sy = DIR[d][1] + DIR[e][1], off = T / 2 - 0.58;
          place(p, cx + sx * off, 0, cz + sy * off, rng.next() < 0.5 ? Math.atan2(-DIR[d][0], -DIR[d][1]) : Math.atan2(-DIR[e][0], -DIR[e][1]));
          light(p, cx + sx * (off - 0.6), cz + sy * (off - 0.6));
          const i = y * g.w + x;
          if (!solids.has(i)) solids.set(i, []);
          solids.get(i).push({ x: x + 0.5 + (sx * off) / T, y: y + 0.5 + (sy * off) / T, r: p.r / T });
        }
        if (rng.next() < 0.5) place(weighted(kit.ground, rng), cx + (rng.next() - 0.5) * 1.6, 0, cz + (rng.next() - 0.5) * 1.6, id === 'ruins' ? rng.next() * 6 : (rng.int(4) * PI) / 2);
      }
    }

    const add = (geo, mat, list, shadow) => {
      const m = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((v, i) => m.setMatrixAt(i, v));
      m.castShadow = shadow;
      m.receiveShadow = mat === this.lit;
      m.computeBoundingSphere();
      this.group.add(m);
      return m;
    };
    const flat = new Set([...kit.face, ...kit.ground]);
    for (const [p, list] of put) {
      if (p.lit) add(p.lit, this.lit, list, !flat.has(p));
      if (p.glow) add(p.glow, this.glow, list, false);
    }
    if (pools.length) {
      const lie = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -PI / 2), c = new THREE.Color();
      const m = add(this.poolGeo, this.pool, pools.map(([x, z, r], i) => new THREE.Matrix4().compose(new THREE.Vector3(x, 0.03 + (i % 5) * 0.002, z), lie, new THREE.Vector3(r, r, r))), false);
      pools.forEach((p, i) => m.setColorAt(i, c.set(p[3])));
    }

    // Outside: one landmark per side and a low skyline all round.
    const mid = (g.w * T) / 2, far = reach + 24;
    kit.landmarks.forEach((geo, i) => {
      const a = (i * PI) / 2, m = new THREE.Mesh(geo, this.far);
      m.position.set(mid + Math.sin(a) * far, -1, mid + Math.cos(a) * far);
      m.rotation.y = a + PI;
      this.group.add(m);
    });
    const ringOf = [];
    for (let i = 0; i < 44; i++) {
      const a = (i / 44) * PI * 2, d = far + 26 + rng.next() * 12, s = 8 + rng.next() * 9, h = id === 'ruins' ? 7 + rng.next() * 8 : 5 + rng.next() * 9;
      ringOf.push(new THREE.Matrix4().compose(new THREE.Vector3(mid + Math.sin(a) * d, 0, mid + Math.cos(a) * d), q.setFromAxisAngle(up, a), new THREE.Vector3(id === 'ruins' ? s * 1.7 : s, h, s)));
    }
    add(kit.hill, this.far, ringOf, false);
    return solids;
  }
}
