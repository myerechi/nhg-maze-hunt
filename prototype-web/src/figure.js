// The players' bodies: four different people with jointed limbs, and what the hunter puts on.
// Every moving part is merged into one mesh with vertex colours, so a figure costs about a dozen draw calls.
import * as THREE from 'three';

const { BoxGeometry, SphereGeometry, CylinderGeometry, CapsuleGeometry, TorusGeometry, LatheGeometry, ConeGeometry } = THREE;
const V2 = (list) => list.map(([x, y]) => new THREE.Vector2(x, y));

/** One coloured piece: position, rotation and scale are applied when the pieces are merged. */
const piece = (geo, color, x = 0, y = 0, z = 0, { r = [0, 0, 0], s = [1, 1, 1] } = {}) => ({ geo, color, m: new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(...r)), new THREE.Vector3(...s)) });
const ball = (r, color, x, y, z, o) => piece(r < 0.03 ? new SphereGeometry(r, 10, 7) : r < 0.09 ? new SphereGeometry(r, 14, 10) : new SphereGeometry(r, 22, 15), color, x, y, z, o);
const box = (w, h, d, color, x, y, z, o) => piece(new BoxGeometry(w, h, d), color, x, y, z, o);
const tube = (top, bottom, h, color, x, y, z, o) => piece(new CylinderGeometry(top, bottom, h, 18), color, x, y, z, o);
const pill = (r, l, color, x, y, z, o) => piece(new CapsuleGeometry(r, l, 3, 8), color, x, y, z, o);
const ring = (r, t, color, x, y, z, o) => piece(new TorusGeometry(r, t, 6, 22), color, x, y, z, o);

function merge(pieces) {
  const pos = [], nor = [], col = [], c = new THREE.Color();
  for (const { geo, color, m } of pieces) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    g.applyMatrix4(m);
    c.set(color);
    for (const v of g.attributes.position.array) pos.push(v);
    for (const v of g.attributes.normal.array) nor.push(v);
    for (let i = 0; i < g.attributes.position.count; i++) col.push(c.r, c.g, c.b);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return out;
}

const shade = (color, k) => new THREE.Color(color).multiplyScalar(k);
const tint = (color, k) => new THREE.Color(color).lerp(new THREE.Color(0xffffff), k);
const BLACK = 0x1c1e23, SOLE = 0xf0ede6, GLOVE = 0x2a2c32, STEEL = 0xb9bec7;

/** Who sits in which seat. */
const PEOPLE = [
  { skin: 0xe0a47c, hair: 0x3a2418, pants: 0x39414f, shoe: 0xd9482b, look: 'cap' },
  { skin: 0x8d5a3b, hair: 0x15110f, pants: 0x4c4636, shoe: 0x6b4a2f, look: 'beanie' },
  { skin: 0xf0c3a0, hair: 0xb98a3e, pants: 0x2b2f3a, shoe: 0xf2f2f2, look: 'glasses' },
  { skin: 0xc98f68, hair: 0x20161f, pants: 0x3c3348, shoe: 0x20232a, look: 'ponytail' },
];

/** Closed fist around something, centred on the grip; `side` = 1 for a right hand. */
export function fist(side = 1, color = GLOVE) {
  const out = [box(0.05, 0.085, 0.06, color, 0.014 * side, 0, 0.012), ball(0.046, color, 0.016 * side, 0, 0.02, { s: [0.75, 1.02, 0.9] })];
  for (let i = 0; i < 4; i++) {
    const y = 0.033 - i * 0.0225;
    out.push(pill(0.0125, 0.032, color, 0.004 * side, y, -0.026, { r: [0, 0, Math.PI / 2] }), pill(0.0115, 0.02, shade(color, 1.25), -0.021 * side, y, -0.008, { r: [Math.PI / 2, 0, 0] }));
  }
  out.push(pill(0.0135, 0.03, color, -0.012 * side, 0.05, -0.004, { r: [0.9, 0, 0.5 * side] }), tube(0.036, 0.04, 0.03, shade(color, 0.7), 0.016 * side, 0, 0.056, { r: [Math.PI / 2, 0, 0] }));
  return merge(out);
}

/** The head and, apart from it, the hair and headgear that go under the hunter's hood. */
function headPieces(p, jacket) {
  const { skin, hair, look } = p, dark = shade(skin, 0.78);
  const out = [
    ball(0.155, skin, 0, 0.17, 0, { s: [0.94, 1.06, 1] }), ball(0.115, skin, 0, 0.085, -0.03, { s: [0.98, 0.8, 0.95] }), // skull and jaw
    tube(0.062, 0.07, 0.12, dark, 0, 0.0, 0.012),
    ball(0.03, dark, -0.148, 0.15, 0.008, { s: [0.5, 1.1, 0.8] }), ball(0.03, dark, 0.148, 0.15, 0.008, { s: [0.5, 1.1, 0.8] }),
    ball(0.024, shade(skin, 0.9), 0, 0.135, -0.156, { s: [0.85, 1.1, 1] }),
    box(0.056, 0.011, 0.012, shade(skin, 0.5), 0, 0.076, -0.137),
  ];
  for (const s of [-1, 1]) {
    out.push(ball(0.03, 0xffffff, 0.055 * s, 0.172, -0.128, { s: [1, 1.05, 0.6] }), ball(0.0165, 0x2a1c14, 0.053 * s, 0.171, -0.143, { s: [1, 1.1, 0.5] }), ball(0.005, 0xffffff, 0.047 * s, 0.178, -0.1505));
    out.push(box(0.05, 0.012, 0.016, hair, 0.056 * s, 0.216, -0.139, { r: [0, -0.3 * s, -0.12 * s] }));
  }
  const face = [...out];
  out.length = 0;
  const cap = (r, color, y, cut) => piece(new SphereGeometry(r, 26, 14, 0, Math.PI * 2, 0, cut), color, 0, y, 0);
  if (look === 'cap') {
    out.push(ball(0.158, hair, 0, 0.165, 0.022, { s: [0.96, 0.98, 0.98] }), cap(0.171, jacket, 0.195, 1.5));
    out.push(tube(0.118, 0.118, 0.014, shade(jacket, 0.62), 0, 0.212, -0.185, { s: [1.02, 1, 0.95], r: [-0.12, 0, 0] }), ball(0.014, BLACK, 0, 0.367, 0));
    out.push(ring(0.1, 0.021, BLACK, 0, 0.005, 0.0, { r: [Math.PI / 2 - 0.25, 0, 0] }), tube(0.045, 0.045, 0.035, 0xe9e9ea, -0.1, -0.005, -0.05, { r: [0, 0.4, 1.3] }), tube(0.045, 0.045, 0.035, 0xe9e9ea, 0.1, -0.005, -0.05, { r: [0, -0.4, -1.3] })); // headphones
  } else if (look === 'beanie') {
    out.push(cap(0.174, jacket, 0.19, 1.55), piece(new CylinderGeometry(0.176, 0.17, 0.058, 28), shade(jacket, 0.62), 0, 0.213, 0), ball(0.036, tint(jacket, 0.65), 0, 0.378, 0));
    for (let i = 0; i < 12; i++) { const a = (i * Math.PI) / 6; out.push(box(0.012, 0.05, 0.01, shade(jacket, 0.5), Math.sin(a) * 0.177, 0.213, Math.cos(a) * 0.177, { r: [0, a, 0] })); }
    for (const s of [-1, 1]) out.push(tube(0.043, 0.043, 0.04, BLACK, 0.05 * s, 0.262, -0.162, { r: [Math.PI / 2 - 0.35, 0, -0.18 * s] }), tube(0.034, 0.034, 0.044, 0xffb43c, 0.05 * s, 0.263, -0.166, { r: [Math.PI / 2 - 0.35, 0, -0.18 * s] })); // goggles pushed up
    out.push(ball(0.09, hair, 0, 0.05, -0.075, { s: [1.05, 0.55, 0.75] })); // beard
  } else if (look === 'glasses') {
    out.push(ball(0.162, hair, 0, 0.19, 0.028, { s: [0.97, 0.95, 0.95] }));
    for (let i = 0; i < 9; i++) { const x = (i % 5 - 2) * 0.052, back = i > 4; out.push(piece(new ConeGeometry(0.046, 0.14, 9), i % 2 ? hair : shade(hair, 0.85), x, 0.325 - Math.abs(x) * 0.5, back ? 0.03 : -0.075, { r: [back ? 0.3 : -0.75, 0, -x * 5] })); }
    for (const s of [-1, 1]) out.push(ring(0.04, 0.0075, BLACK, 0.056 * s, 0.168, -0.156), box(0.008, 0.012, 0.15, BLACK, 0.142 * s, 0.175, -0.075), box(0.052, 0.012, 0.01, BLACK, 0.12 * s, 0.175, -0.148, { r: [0, 0.25 * s, 0] }));
    out.push(box(0.03, 0.009, 0.009, BLACK, 0, 0.172, -0.16));
  } else {
    out.push(ball(0.165, hair, 0, 0.185, 0.02, { s: [0.97, 1, 0.98] }), ball(0.075, hair, 0.05, 0.27, -0.09, { s: [1.3, 0.7, 0.7], r: [0, 0, -0.5] }), ball(0.05, hair, -0.08, 0.26, -0.09, { s: [1, 0.9, 0.7] }));
    out.push(ring(0.036, 0.016, jacket, 0, 0.27, 0.16, { r: [0.5, 0, 0] }), ball(0.06, hair, 0, 0.23, 0.21, { s: [0.9, 1.1, 0.9] }), ball(0.052, hair, 0, 0.13, 0.225, { s: [0.85, 1.5, 0.8] }), piece(new ConeGeometry(0.04, 0.15, 12), hair, 0, 0.0, 0.215, { r: [Math.PI, 0, 0] }));
    out.push(ring(0.088, 0.038, tint(jacket, 0.55), 0, -0.01, 0, { r: [Math.PI / 2, 0, 0], s: [1, 1, 0.9] }), box(0.055, 0.2, 0.022, tint(jacket, 0.45), 0.06, -0.12, -0.155, { r: [-0.08, 0, 0.08] })); // scarf
  }
  return [face, out];
}

/** Upper body from the waist up; y = 0 is the waist. */
function torsoPieces(p, jacket) {
  const lo = shade(jacket, 0.6), hi = tint(jacket, 0.75), flat = { s: [1, 1, 0.7] };
  const body = new LatheGeometry(V2([[0, -0.06], [0.178, -0.06], [0.186, -0.02], [0.18, 0.04], [0.192, 0.16], [0.216, 0.3], [0.218, 0.38], [0.19, 0.46], [0.11, 0.515], [0.07, 0.53], [0, 0.53]]), 28);
  const out = [
    piece(body, jacket, 0, 0, 0, flat), ring(0.181, 0.017, lo, 0, -0.04, 0, { r: [Math.PI / 2, 0, 0], s: [1, 0.7, 1.3] }), // hem
    ring(0.088, 0.026, lo, 0, 0.51, 0, { r: [Math.PI / 2 - 0.12, 0, 0] }), // collar
    box(0.012, 0.46, 0.014, STEEL, 0, 0.23, -0.142, { r: [-0.05, 0, 0] }), box(0.02, 0.034, 0.014, BLACK, 0, 0.42, -0.156), // zip
    ball(0.085, jacket, -0.205, 0.42, 0, { s: [0.95, 0.9, 0.9] }), ball(0.085, jacket, 0.205, 0.42, 0, { s: [0.95, 0.9, 0.9] }),
    box(0.082, 0.07, 0.014, lo, 0.1, 0.3, -0.137, { r: [0, -0.35, 0] }), box(0.086, 0.018, 0.018, hi, 0.1, 0.333, -0.139, { r: [0, -0.35, 0] }), // chest pocket
    box(0.095, 0.013, 0.012, lo, -0.105, 0.08, -0.117, { r: [0, 0.35, 0.5] }), box(0.095, 0.013, 0.012, lo, 0.105, 0.08, -0.117, { r: [0, -0.35, -0.5] }),
    ring(0.2, 0.0075, hi, 0, 0.205, 0, { r: [Math.PI / 2, 0, 0], s: [1, 0.7, 2.6] }), // reflective band
  ];
  // Backpack with straps, a pocket and a rolled mat.
  const bag = shade(p.pants, 1.15), strap = shade(p.pants, 0.7);
  out.push(box(0.27, 0.32, 0.12, bag, 0, 0.27, 0.195), piece(new CylinderGeometry(0.06, 0.06, 0.27, 16), bag, 0, 0.43, 0.195, { r: [0, 0, Math.PI / 2] }), box(0.2, 0.15, 0.04, shade(p.pants, 0.85), 0, 0.2, 0.268), box(0.2, 0.012, 0.046, STEEL, 0, 0.262, 0.268));
  out.push(piece(new CylinderGeometry(0.052, 0.052, 0.34, 16), tint(jacket, 0.3), 0, 0.075, 0.2, { r: [0, 0, Math.PI / 2] }));
  for (const s of [-1, 1]) {
    out.push(box(0.036, 0.3, 0.014, strap, 0.115 * s, 0.32, -0.134, { r: [-0.09, -0.3 * s, 0.1 * s] }), box(0.036, 0.016, 0.25, strap, 0.105 * s, 0.492, 0.03, { r: [-0.1, 0, 0] }));
    out.push(ring(0.054, 0.009, strap, 0.1 * s, 0.075, 0.2, { r: [0, Math.PI / 2, 0] }), box(0.028, 0.026, 0.02, STEEL, 0.12 * s, 0.25, -0.143, { r: [0, -0.3 * s, 0] }));
  }
  return out;
}

const hipPieces = (p) => [
  piece(new SphereGeometry(0.175, 22, 14), p.pants, 0, 0, 0, { s: [1, 0.72, 0.74] }),
  piece(new CylinderGeometry(0.17, 0.174, 0.045, 26), BLACK, 0, 0.055, 0, { s: [1, 1, 0.74] }), box(0.055, 0.04, 0.016, STEEL, 0, 0.055, -0.13),
  box(0.06, 0.09, 0.05, shade(p.pants, 0.6), 0.165, 0.01, -0.02), box(0.045, 0.075, 0.04, 0x6b4a2f, -0.165, 0.015, 0.02),
];

const thighPieces = (p, s) => [
  tube(0.092, 0.068, 0.4, p.pants, 0, -0.2, 0), ball(0.092, p.pants, 0, -0.01, 0), ball(0.07, p.pants, 0, -0.4, 0),
  box(0.03, 0.12, 0.11, shade(p.pants, 0.82), 0.08 * s, -0.22, 0.005), box(0.034, 0.03, 0.115, shade(p.pants, 0.65), 0.082 * s, -0.165, 0.005), // cargo pocket
];
const shinPieces = (p, s, jacket) => [
  tube(0.07, 0.05, 0.36, p.pants, 0, -0.18, 0), ring(0.053, 0.014, shade(p.pants, 0.7), 0, -0.335, 0, { r: [Math.PI / 2, 0, 0] }),
  ball(0.062, BLACK, 0, -0.015, -0.028, { s: [0.95, 1.15, 0.75] }), box(0.05, 0.05, 0.015, shade(jacket, 0.85), 0, -0.015, -0.075), // knee pad
  tube(0.042, 0.045, 0.06, 0xe8e6df, 0, -0.365, 0.004), // sock
  ball(0.066, p.shoe, 0, -0.42, 0.012, { s: [0.82, 0.85, 1] }), ball(0.066, p.shoe, 0, -0.43, -0.085, { s: [0.82, 0.62, 1.15] }), box(0.1, 0.03, 0.245, SOLE, 0, -0.466, -0.04),
  ball(0.051, SOLE, 0, -0.466, -0.16, { s: [0.98, 0.3, 0.6] }),
  ...[0, 1, 2].map((i) => box(0.05, 0.007, 0.011, 0xffffff, 0, -0.388 - i * 0.008, -0.052 - i * 0.026, { r: [0.4, 0, 0] })),
  box(0.012, 0.03, 0.07, 0xffffff, 0.054 * s, -0.42, -0.02),
];
const upperPieces = (jacket) => [tube(0.066, 0.055, 0.25, jacket, 0, -0.125, 0), ball(0.07, jacket, 0, 0, 0), ball(0.056, jacket, 0, -0.26, 0), ring(0.06, 0.009, tint(jacket, 0.75), 0, -0.16, 0, { r: [Math.PI / 2, 0, 0], s: [1, 1, 2] })];
function forePieces(jacket, s, watch) {
  const out = [tube(0.055, 0.042, 0.2, jacket, 0, -0.1, 0), ring(0.043, 0.012, shade(jacket, 0.6), 0, -0.2, 0, { r: [Math.PI / 2, 0, 0], s: [1, 1, 1.6] })];
  out.push(ball(0.045, GLOVE, 0, -0.255, 0, { s: [0.72, 1.05, 1] }), box(0.05, 0.02, 0.07, shade(GLOVE, 1.5), 0, -0.222, 0));
  for (let i = 0; i < 4; i++) out.push(pill(0.0125, 0.034, GLOVE, -0.004 * s, -0.3, -0.03 + i * 0.02, { r: [0, 0, -0.25 * s] }), pill(0.0115, 0.02, shade(GLOVE, 1.2), -0.02 * s, -0.325, -0.03 + i * 0.02, { r: [0, 0, -1.1 * s] }));
  out.push(pill(0.0135, 0.032, GLOVE, -0.012 * s, -0.262, -0.047, { r: [0.5, 0, -0.3 * s] }));
  if (watch) out.push(ring(0.046, 0.009, BLACK, 0, -0.17, 0, { r: [Math.PI / 2, 0, 0] }), box(0.012, 0.035, 0.035, 0x5fd3ff, 0.05 * s, -0.17, 0));
  return out;
}

/** What the hunter wears on top: a mask with burning eyes, a hood, spiked shoulders and a torn cape. */
function gearPieces() {
  const cloth = 0x17181c, bone = 0xece6d8, red = 0xc4122b;
  const head = [
    piece(new SphereGeometry(0.19, 28, 18, Math.PI * 0.12, Math.PI * 0.76, 0.5, 1.95), bone, 0, 0.155, -0.004, { r: [0, Math.PI, 0], s: [0.9, 1.05, 0.98] }), // mask, front only
    piece(new SphereGeometry(0.2, 28, 18, Math.PI * 0.8, Math.PI * 1.4, 0, 2.5), cloth, 0, 0.165, 0.014, { r: [0, Math.PI, 0], s: [0.97, 1.1, 1.06] }),
    piece(new SphereGeometry(0.2, 28, 8, 0, Math.PI * 2, 0, 0.95), cloth, 0, 0.165, 0.014, { s: [0.97, 1.1, 1.06] }),
    piece(new ConeGeometry(0.12, 0.2, 16), cloth, 0, 0.31, 0.14, { r: [0.95, 0, 0] }),
    ring(0.13, 0.034, cloth, 0, 0.0, 0.0, { r: [Math.PI / 2 - 0.15, 0, 0] }), // collar of the hood
    box(0.016, 0.07, 0.012, red, 0, 0.245, -0.176, { r: [0.35, 0, 0] }),
  ];
  for (const s of [-1, 1]) {
    head.push(ball(0.042, 0x0b0b0d, 0.063 * s, 0.17, -0.168, { s: [1.15, 0.8, 0.5], r: [0, -0.35 * s, 0.35 * s] }), box(0.013, 0.08, 0.012, red, 0.085 * s, 0.085, -0.156, { r: [-0.25, -0.4 * s, 0.12 * s] }));
    head.push(piece(new ConeGeometry(0.03, 0.17, 10), 0x35363c, 0.11 * s, 0.375, -0.05, { r: [-0.35, 0, -0.45 * s] })); // horns
  }
  for (let i = 0; i < 5; i++) head.push(box(0.008, 0.032, 0.012, 0x0b0b0d, (i - 2) * 0.021, 0.055, -0.166 + Math.abs(i - 2) * 0.004));
  const torso = [];
  for (const s of [-1, 1]) {
    torso.push(ball(0.11, 0x2b2d33, 0.225 * s, 0.44, 0, { s: [1, 0.7, 1.05] }), ring(0.1, 0.012, red, 0.23 * s, 0.415, 0, { r: [Math.PI / 2, 0.25 * s, 0] }));
    for (const z of [-0.055, 0.055]) torso.push(piece(new ConeGeometry(0.024, 0.11, 8), STEEL, 0.25 * s, 0.54, z, { r: [z * 5, 0, -0.45 * s] }));
  }
  torso.push(box(0.05, 0.56, 0.02, 0x2b2d33, 0, 0.24, -0.16, { r: [0, 0, 0.72] }), ball(0.03, red, 0, 0.24, -0.17));
  const cape = [];
  for (let i = 0; i < 7; i++) {
    const x = (i - 3) * 0.082, l = 0.95 - (i % 2) * 0.16 - Math.abs(i - 3) * 0.03;
    cape.push(piece(new BoxGeometry(0.088, l, 0.014), i % 2 ? 0x1f2025 : cloth, x, -l / 2, -Math.abs(x) * 0.25, { r: [0, -x * 0.9, 0] }), piece(new ConeGeometry(0.044, 0.12, 4), red, x, -l - 0.05, -Math.abs(x) * 0.25, { r: [Math.PI, Math.PI / 4, 0], s: [1, 1, 0.2] }));
  }
  return { head: merge(head), torso: merge(torso), cape: merge(cape) };
}

let gear = null;

/**
 * Figure about 1.8 m tall, facing -z. Returns the joints that move:
 * torso, head, legs [{ hip, knee }], arms [{ shoulder, elbow }] (left first), and gear.show(on) for the hunter.
 */
export function buildFigure(color, seat = 0) {
  const p = PEOPLE[seat % PEOPLE.length], g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72 });
  // Drawn over everything while the hunter sees through walls.
  const ghost = new THREE.MeshBasicMaterial({ color: 0xff4a1c, depthTest: false, depthWrite: false, transparent: true, fog: false });
  ghost.visible = false;
  const joint = (to, x, y, z) => { const j = new THREE.Group(); j.position.set(x, y, z); to.add(j); return j; };
  const mesh = (to, geo) => {
    const m = new THREE.Mesh(geo, mat), h = new THREE.Mesh(geo, ghost);
    m.castShadow = m.receiveShadow = true;
    h.renderOrder = 60;
    m.add(h);
    to.add(m);
    return m;
  };
  mesh(joint(g, 0, 0.93, 0), merge(hipPieces(p)));
  const torso = joint(g, 0, 0.99, 0);
  mesh(torso, merge(torsoPieces(p, color)));
  const head = joint(torso, 0, 0.55, 0);
  const [face, hat] = headPieces(p, color).map(merge);
  mesh(head, face);
  const hair = mesh(head, hat);
  const legs = [-1, 1].map((s) => {
    const hip = joint(g, 0.095 * s, 0.9, 0), knee = joint(hip, 0, -0.41, 0);
    mesh(hip, merge(thighPieces(p, s)));
    mesh(knee, merge(shinPieces(p, s, color)));
    return { hip, knee };
  });
  const arms = [-1, 1].map((s) => {
    const shoulder = joint(torso, 0.255 * s, 0.43, 0), elbow = joint(shoulder, 0, -0.26, 0);
    mesh(shoulder, merge(upperPieces(color)));
    mesh(elbow, merge(forePieces(color, s, s < 0)));
    return { shoulder, elbow };
  });
  gear ??= gearPieces();
  const eyes = new THREE.MeshBasicMaterial({ color: 0xff2a1a, fog: false }), cape = joint(torso, 0, 0.5, 0.315);
  const worn = [mesh(head, gear.head), mesh(torso, gear.torso), mesh(cape, gear.cape)];
  for (const s of [-1, 1]) {
    const e = new THREE.Mesh(new SphereGeometry(0.019, 12, 8), eyes);
    e.position.set(0.06 * s, 0.17, -0.187);
    e.scale.set(1.35, 0.7, 0.6);
    e.rotation.z = 0.35 * s;
    head.add(e);
    worn.push(e);
  }
  const show = (on) => { for (const m of worn) m.visible = on; hair.visible = !on; };
  show(false);
  return { group: g, torso, head, legs, arms, cape, mat, ghost, gear: { show } };
}
