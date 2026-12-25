// Weapon balance check: plays many full rounds without graphics and prints how each weapon performs.
// Usage: node tools/balance.mjs [rounds per cell] [weapon,weapon,...]   (one process per weapon)
// Try numbers without editing the game: set TRY='{"speed":1.2}' and name a single weapon.
//
// Two kinds of hunters are measured against the game's own runner bots:
//   bot    - the game's bot hunter
//   low/mid/high - a scripted stand-in for a human hunter, using the player's attack code with
//                  reaction time, limited turn speed and aim error (it is NOT a real player).
import { register } from 'node:module';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// world.js imports three.js from a CDN import map; the simulation never draws, so an empty module will do.
const STUB = 'data:text/javascript,export default 0';
register('data:text/javascript,' + encodeURIComponent(
  `export async function resolve(s, c, n) { return s === 'three' ? { url: ${JSON.stringify(STUB)}, shortCircuit: true } : n(s, c); }`));

const src = new URL('../prototype-web/src/', import.meta.url);
const { CFG } = await import(new URL('config.js', src));
const { WEAPONS, WEAPON_IDS, derive } = await import(new URL('weapons.js', src));
const { Game } = await import(new URL('game.js', src));
const { settings } = await import(new URL('settings.js', src));
if (process.env.SHAPE) settings.shape = process.env.SHAPE; // e.g. SHAPE=ring, default: a random shape every round
const { distFrom8, N8, canStep8 } = await import(new URL('maze.js', src));
const { hasLOS } = await import(new URL('vision.js', src));
const { throwPitch, track } = await import(new URL('bots.js', src));
const { yawFromTheta } = await import(new URL('world.js', src));

const stub = (extra = {}) => new Proxy(extra, { get: (o, k) => (k in o ? o[k] : () => {}), set: (o, k, v) => ((o[k] = v), true) });
const SKILL = { low: { err: 0.055, react: 0.5 }, mid: { err: 0.03, react: 0.35 }, high: { err: 0.015, react: 0.25 } };
const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const DT = 1 / 30;

/** Scripted hunter: sets the view and "presses" keys the way a player would. */
function driver(game, keys, skill) {
  const mem = {};
  let field = null, target = null, plan = 0, seen = null, react = 0, err = 0, errP = 0, hot = 0;
  return () => {
    const me = game.human, g = game.grid, w = game.weapon;
    keys.clear();
    game.input.fire = false;
    const runners = game.runnersAlive();
    if (!runners.length) return;
    const fetch = game.axe && game.axe.state !== 'hand';
    const k = Math.exp(-DT / 0.25);
    err = err * k + gauss() * skill.err * Math.sqrt(1 - k * k);
    errP = errP * k + gauss() * skill.err * Math.sqrt(1 - k * k);
    plan -= DT;
    if (plan <= 0 || !target || (!fetch && target.runner && !target.runner.alive)) {
      plan = 0.25;
      if (fetch) target = game.axe;
      else target = track(me, game, mem); // the same knowledge the game gives a hunter
      if (target.runner && game.sees(me.x, me.y, target.runner.x, target.runner.y)) target = Object.assign(Object.create(target.runner), { runner: target.runner });
      field = distFrom8(g, Math.floor(target.x), Math.floor(target.y));
    }
    // Where to walk.
    const tx = Math.floor(me.x), ty = Math.floor(me.y);
    let go = { x: target.x, y: target.y };
    if (!(Math.hypot(target.x - me.x, target.y - me.y) < 1.5 && hasLOS(g, me.x, me.y, target.x, target.y))) {
      let best = field[ty * g.w + tx];
      go = { x: tx + 0.5, y: ty + 0.5 };
      for (const [dx, dy] of N8) {
        if (!canStep8(g, tx, ty, dx, dy)) continue;
        const v = field[(ty + dy) * g.w + tx + dx];
        if (v < best - 1e-3) { best = v; go = { x: tx + dx + 0.5, y: ty + dy + 0.5 }; }
      }
    }
    const walk = Math.atan2(go.y - me.y, go.x - me.x);
    // Where to look.
    let vis = null, vd = Infinity;
    if (!fetch) for (const r of runners) {
      const d = Math.hypot(r.x - me.x, r.y - me.y);
      if (d < vd && game.sees(me.x, me.y, r.x, r.y)) { vis = r; vd = d; }
    }
    let look = walk;
    me.pitch = 0;
    if (vis) {
      if (seen !== vis) { seen = vis; react = skill.react; }
      react -= DT;
      const lead = w.kind === 'throw' ? (vd * CFG.TILE) / w.flySpeed : 0;
      look = Math.atan2(vis.y + (vis.vy || 0) * lead - me.y, vis.x + (vis.vx || 0) * lead - me.x) + err;
      if (w.kind === 'throw') me.pitch = throwPitch(w, vd) + errP * 0.5;
      else if (w.kind === 'gun') me.pitch = -0.03 + errP * 0.5;
    } else seen = null;
    const d = wrap(look - me.theta), step = 7 * DT;
    me.theta += Math.max(-step, Math.min(step, d));
    me.yaw = yawFromTheta(me.theta);
    const rel = wrap(walk - me.theta), f = Math.cos(rel), s = Math.sin(rel);
    if (Math.hypot(go.x - me.x, go.y - me.y) > 0.05) {
      if (f > 0.38) keys.add('KeyW');
      if (f < -0.38) keys.add('KeyS');
      if (s > 0.38) keys.add('KeyD');
      if (s < -0.38) keys.add('KeyA');
    }
    // When to attack.
    if (!vis || react > 0 || !game.canAttack()) { hot = 0; return; }
    if (w.kind === 'melee' || w.kind === 'blast') {
      const on = w.kind === 'melee' ? !!game.meleeTarget(me) : game.blastTargets(me, 0).length > 0;
      hot = on ? hot + DT : 0; // the crosshair turned red: react to it
      game.input.fire = hot >= 0.12 + skill.react * 0.2;
    } else game.input.fire = vd <= w.reach && Math.abs(d) < 0.04;
  };
}

function playRound(weapon, hunterKind) {
  const keys = new Set();
  const input = { fire: false, key: (c) => keys.has(c), consumeMouse: () => [0, 0], waiting: () => false, needsClick: () => false, p1Dir: () => -1 };
  input.consumeFire = () => { const f = input.fire; input.fire = false; return f; };
  const game = new Game(stub(), stub(), stub(input), stub(), {});
  const all = game.players, ghost = { ...all[0], x: 1.5, y: 1.5, alive: false, human: true };
  all[0].human = false;
  game.human = ghost;
  game.bots = all;
  game.mode = weapon;
  game.startMatch(null);
  game.bots = all;
  let guard = 0, drive = null;
  while ((game.state === 'ready' || game.state === 'phase1') && guard++ < 3000) game.frame(DT);
  const h = game.hunter;
  if (hunterKind !== 'bot') {
    h.human = true;
    game.human = h;
    game.bots = all.filter((p) => p !== h);
    drive = driver(game, keys, SKILL[hunterKind]);
  }
  let first = null, attacks = 0;
  const orig = game.attack.bind(game);
  game.attack = (...a) => { const r = orig(...a); if (r) attacks++; return r; };
  let skills = 0;
  const use = game.useSkill.bind(game);
  game.useSkill = (p) => { if (p.skill) skills++; use(p); };
  while (game.state !== 'results' && guard++ < 6000) {
    if (drive && game.state === 'phase2') drive();
    game.frame(DT);
    if (first === null && h.kills) first = game.t;
  }
  if (game.state !== 'results') throw new Error('round did not finish');
  const surv = all.filter((p) => p.role === 'runner').reduce((s, p) => s + p.roundPts, 0) / 3;
  return { kills: h.kills, pts: h.roundPts, surv, first, attacks, skills };
}

export function measure(weapon, kind, n) {
  const r = Array.from({ length: n }, () => playRound(weapon, kind));
  const avg = (f) => r.reduce((s, x) => s + f(x), 0) / n;
  const f = r.filter((x) => x.first !== null).map((x) => x.first).sort((a, b) => a - b);
  return {
    kills: avg((x) => x.kills), se: Math.sqrt(avg((x) => x.kills ** 2) - avg((x) => x.kills) ** 2) / Math.sqrt(n),
    zero: avg((x) => (x.kills === 0 ? 1 : 0)), ace: avg((x) => (x.kills === 3 ? 1 : 0)),
    pts: avg((x) => x.pts), surv: avg((x) => x.surv), first: f[f.length >> 1] ?? NaN, acc: avg((x) => x.kills) / Math.max(1e-9, avg((x) => x.attacks)), skills: avg((x) => x.skills),
  };
}

const n = Number(process.argv[2] ?? 60);
const ids = process.argv[3] ? process.argv[3].split(',') : WEAPON_IDS;
if (ids.length > 1) {
  console.log(`${n} rounds per cell\nweapon    hunter  kills  (±se)  0-kill   ace   hunterPts  runnerPts  1st kill  kills/attack  skills used`);
  const outs = await Promise.all(ids.map((id) => new Promise((done) => {
    let out = '';
    const c = spawn(process.execPath, [fileURLToPath(import.meta.url), String(n), id], { stdio: ['ignore', 'pipe', 'inherit'] });
    c.stdout.on('data', (d) => { out += d; });
    c.on('close', () => done(out));
  })));
  process.stdout.write(outs.join(''));
} else {
  const id = ids[0], all = [];
  if (process.env.TRYOBJ) Object.assign((await import(new URL('skills.js', src))).OBJ, JSON.parse(process.env.TRYOBJ)); // e.g. {"PORTAL_CD":99}
  if (process.env.TRYCFG) Object.assign(CFG, JSON.parse(process.env.TRYCFG)); // e.g. {"HUNTER_FREEZE":3}
  if (process.env.TRY) { Object.assign(WEAPONS[id], JSON.parse(process.env.TRY)); derive(WEAPONS[id]); }
  const row = (kind, m) => console.log(`${id.padEnd(9)} ${kind.padEnd(6)} ${m.kills.toFixed(2).padStart(6)}  ±${m.se.toFixed(2)}  ${(m.zero * 100).toFixed(0).padStart(5)}% ${(m.ace * 100).toFixed(0).padStart(5)}%  ${m.pts.toFixed(0).padStart(8)}  ${m.surv.toFixed(0).padStart(9)}  ${m.first.toFixed(1).padStart(7)}s  ${m.acc.toFixed(2).padStart(9)}  ${m.skills.toFixed(1).padStart(9)}`);
  for (const kind of ['bot', 'low', 'mid', 'high']) {
    const m = measure(id, kind, n);
    all.push(m);
    row(kind, m);
  }
  const mean = {};
  for (const k of Object.keys(all[0])) mean[k] = all.reduce((s, m) => s + m[k], 0) / all.length;
  mean.se /= Math.sqrt(all.length);
  row('MEAN', mean);
}
