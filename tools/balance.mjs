// Weapon balance check: plays many full rounds without graphics and prints how each weapon performs.
// Usage: node tools/balance.mjs [rounds per cell] [weapon,weapon,...]   (one process per weapon)
// Try numbers without editing the game: set TRY='{"speed":1.2}' and name a single weapon.
//
// Two kinds of hunters are measured against the game's own runner bots:
//   bot    - the game's bot hunter
//   low/mid/high - a scripted stand-in for a human hunter, using the player's attack code with
//                  reaction time, limited turn speed and aim error (it is NOT a real player).
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const src = new URL('../prototype-web/src/', import.meta.url);
const { CFG } = await import(new URL('config.js', src));
const { WEAPONS, WEAPON_IDS, derive } = await import(new URL('weapons.js', src));
const { Rules } = await import(new URL('rules.js', src));
const { HUNTER_SKILLS } = await import(new URL('skills.js', src));
const { distFrom8, N8, canStep8 } = await import(new URL('maze.js', src));
const { hasLOS } = await import(new URL('vision.js', src));
const { throwPitch, track, skillWish } = await import(new URL('bots.js', src));

const SKILL = { low: { err: 0.055, react: 0.5 }, mid: { err: 0.03, react: 0.35 }, high: { err: 0.015, react: 0.25 } };
const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const DT = 1 / 30;

/** Scripted hunter: sets the view and "presses" keys the way a player would. */
function driver(game, me, skill) {
  const mem = {};
  let field = null, target = null, plan = 0, known = null, wishT = 0, seen = null, react = 0, err = 0, errP = 0, hot = 0;
  /** Returns [forward, right, attack, skill]. */
  return () => {
    const g = game.grid, w = game.weapon, keys = [0, 0, false, false];
    const runners = game.runnersAlive();
    if (!runners.length) return keys;
    const fetch = game.axe && game.axe.state !== 'hand';
    const k = Math.exp(-DT / 0.25);
    err = err * k + gauss() * skill.err * Math.sqrt(1 - k * k);
    errP = errP * k + gauss() * skill.err * Math.sqrt(1 - k * k);
    plan -= DT;
    if (plan <= 0 || !target || (!fetch && target.runner && !target.runner.alive)) {
      plan = 0.25;
      if (fetch) target = game.axe;
      else target = known = track(me, game, mem); // the same knowledge the game gives a hunter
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
      if (d < vd && (game.sees(me.x, me.y, r.x, r.y) || game.pierces(me, r))) { vis = r; vd = d; }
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
    const wish = fetch || known?.runner?.alive === false ? null : skillWish(me, game, known, vis);
    wishT = wish ? wishT + DT : 0;
    if (wish && wish.th !== null && !vis) look = wish.th;
    const d = wrap(look - me.theta), step = 7 * DT;
    me.theta += Math.max(-step, Math.min(step, d));
    const rel = wrap(walk - me.theta), f = Math.cos(rel), s = Math.sin(rel);
    if (Math.hypot(go.x - me.x, go.y - me.y) > 0.05) {
      if (Math.abs(f) > 0.38) keys[0] = Math.sign(f);
      if (Math.abs(s) > 0.38) keys[1] = Math.sign(s);
    }
    if (wish && wishT > skill.react) keys[3] = wish.th === null || Math.abs(wrap(wish.th - me.theta)) < 0.12;
    // When to attack.
    if (!vis || react > 0 || !game.canAttack()) { hot = 0; return keys; }
    if (w.kind === 'melee' || w.kind === 'blast') {
      const on = w.kind === 'melee' ? !!game.meleeTarget(me) : game.blastTargets(me, 0).length > 0;
      hot = on ? hot + DT : 0; // the crosshair turned red: react to it
      keys[2] = hot >= 0.12 + skill.react * 0.2;
    } else keys[2] = vd <= w.reach && Math.abs(d) < 0.04;
    return keys;
  };
}

function playRound(weapon, hunterKind) {
  const game = new Rules(), all = game.players;
  game.shapeMode = process.env.SHAPE || 'mix'; // e.g. SHAPE=ring, default: a random shape every round
  game.deck = [weapon];
  game.nextRound();
  let guard = 0;
  while ((game.state === 'ready' || game.state === 'phase1') && guard++ < 3000) game.update(DT);
  const h = game.hunter;
  if (hunterKind !== 'bot') {
    h.human = true;
    const drive = driver(game, h, SKILL[hunterKind]);
    game.drivePeople = () => {
      const [f, s, fire, special] = drive();
      game.walk2(h, f, s, DT);
      if (special) game.actSkill(h);
      if (fire) game.act(h);
    };
  }
  let first = null, attacks = 0, specials = 0;
  const useH = game.useHunterSkill.bind(game);
  game.useHunterSkill = (p) => { const r = useH(p); if (r) specials++; return r; };
  const orig = game.attack.bind(game);
  game.attack = (...a) => { const r = orig(...a); if (r) attacks++; return r; };
  let skills = 0;
  const use = game.useSkill.bind(game);
  game.useSkill = (p) => { if (p.skill) skills++; use(p); };
  while (game.state !== 'results' && guard++ < 6000) {
    game.update(DT);
    if (first === null && h.kills) first = game.t;
  }
  if (game.state !== 'results') throw new Error('round did not finish');
  const surv = all.filter((p) => p.role === 'runner').reduce((s, p) => s + p.roundPts, 0) / 3;
  return { kills: h.kills, pts: h.roundPts, surv, first, attacks, skills, specials, walls: game.broken.length };
}

export function measure(weapon, kind, n) {
  const r = Array.from({ length: n }, () => playRound(weapon, kind));
  const avg = (f) => r.reduce((s, x) => s + f(x), 0) / n;
  const f = r.filter((x) => x.first !== null).map((x) => x.first).sort((a, b) => a - b);
  return {
    kills: avg((x) => x.kills), se: Math.sqrt(avg((x) => x.kills ** 2) - avg((x) => x.kills) ** 2) / Math.sqrt(n),
    zero: avg((x) => (x.kills === 0 ? 1 : 0)), ace: avg((x) => (x.kills === 3 ? 1 : 0)),
    pts: avg((x) => x.pts), surv: avg((x) => x.surv), first: f[f.length >> 1] ?? NaN, acc: avg((x) => x.kills) / Math.max(1e-9, avg((x) => x.attacks)), skills: avg((x) => x.skills), specials: avg((x) => x.specials), walls: avg((x) => x.walls),
  };
}

const n = Number(process.argv[2] ?? 60);
const ids = process.argv[3] ? process.argv[3].split(',') : WEAPON_IDS;
if (ids.length > 1) {
  console.log(`${n} rounds per cell\nweapon    hunter  kills  (±se)  0-kill   ace   hunterPts  runnerPts  1st kill  kills/attack  skills used  hunter skill  walls broken`);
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
  if (process.env.TRYSKILL) Object.assign(HUNTER_SKILLS[id], JSON.parse(process.env.TRYSKILL)); // e.g. {"cd":99}
  if (process.env.TRY) { Object.assign(WEAPONS[id], JSON.parse(process.env.TRY)); derive(WEAPONS[id]); }
  const row = (kind, m) => console.log(`${id.padEnd(9)} ${kind.padEnd(6)} ${m.kills.toFixed(2).padStart(6)}  ±${m.se.toFixed(2)}  ${(m.zero * 100).toFixed(0).padStart(5)}% ${(m.ace * 100).toFixed(0).padStart(5)}%  ${m.pts.toFixed(0).padStart(8)}  ${m.surv.toFixed(0).padStart(9)}  ${m.first.toFixed(1).padStart(7)}s  ${m.acc.toFixed(2).padStart(9)}  ${m.skills.toFixed(1).padStart(9)}  ${m.specials.toFixed(1).padStart(12)}  ${m.walls.toFixed(1).padStart(12)}`);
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
