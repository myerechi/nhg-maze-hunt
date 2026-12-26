// Bot brains. Bots obey the same vision rules as the player in phase 1.
import { CFG } from './config.js';
import { OBJ } from './skills.js';
import { DIRS, N8, bfs4, canStep8, dijkstra8, distFrom8 } from './maze.js';
import { castRay, canSee, hasLOS } from './vision.js';
import { moveFree, turnToward, angleDiff } from './movement.js';
import { DIFFS } from './settings.js';

const HALF = (CFG.VIEW_ANGLE * Math.PI) / 360;
const ORB_PULL = 8; // tiles of safety a runner bot gives up to reach an orb
const diff = (game) => DIFFS[game.diff];
const tileIdx = (g, p) => Math.floor(p.y) * g.w + Math.floor(p.x);

/* ---------------- Phase 1: search the maze ---------------- */

export function initBotPhase1(bot, g) {
  bot.ai = { seen: new Uint8Array(g.w * g.h), field: null, target: null, mode: '', reached: false, replan: 0, scan: 0, knows: false };
}

export function botPhase1(bot, game, dt) {
  const ai = bot.ai, g = game.grid, item = game.item;
  ai.scan -= dt;
  if (ai.scan <= 0) {
    ai.scan = 0.08;
    for (let i = 0; i < 15; i++) {
      const a = bot.theta - HALF + (2 * HALF * i) / 14;
      castRay(g, bot.x, bot.y, Math.cos(a), Math.sin(a), CFG.VIEW_RANGE, ai.seen);
    }
    if (!ai.knows && canSee(g, bot.x, bot.y, bot.theta, item.x + 0.5, item.y + 0.5, HALF, CFG.VIEW_RANGE)) ai.knows = true;
  }
  if (game.revealed) ai.knows = true;
  ai.replan -= dt;

  if (ai.knows) {
    if (ai.replan > 0 && !ai.reached) return;
    ai.replan = 0.4;
    const f = game.itemField, mine = f[tileIdx(g, bot)];
    let other = Infinity;
    for (const p of game.players) if (p !== bot) other = Math.min(other, f[tileIdx(g, p)]);
    // Before the reveal this bot may be the only one who knows: go unless someone is right on top of it.
    // After the reveal everyone knows: contest only if it can win the race, otherwise get away from the item.
    const go = game.revealed ? mine <= other + 3 : other > 4 || mine <= other + 1;
    if (go) setTarget(bot, g, item.x, item.y, 'item');
    else if (ai.mode !== 'retreat') {
      const r = retreatTile(bot, game);
      setTarget(bot, g, r.x, r.y, 'retreat');
    }
    return;
  }

  const t = ai.target;
  if (!t || ai.reached || ai.seen[t.y * g.w + t.x] || ai.replan <= 0) {
    ai.replan = 3;
    const n = exploreTile(bot, game);
    setTarget(bot, g, n.x, n.y, 'explore');
  }
}

function setTarget(bot, g, x, y, mode) {
  const ai = bot.ai;
  if (ai.target && ai.target.x === x && ai.target.y === y && ai.mode === mode && !ai.reached) return;
  ai.target = { x, y };
  ai.mode = mode;
  ai.reached = false;
  ai.field = bfs4(g, x, y);
}

/** Direction for moveOnRails: step down the distance field toward the target. */
export function botChooseDir(bot, g, x, y) {
  const ai = bot.ai, f = ai.field;
  if (!f) return -1;
  const here = f[y * g.w + x];
  if (here <= 0) {
    if (here === 0) ai.reached = true;
    return -1;
  }
  let best = -1, bestV = here;
  for (let d = 0; d < 4; d++) {
    const nx = x + DIRS[d][0], ny = y + DIRS[d][1];
    if (g.isWall(nx, ny)) continue;
    const v = f[ny * g.w + nx];
    if (v >= 0 && v < bestV) { bestV = v; best = d; }
  }
  return best;
}

/** Nearest unseen cell, spreading away from other players; the hint zone pulls hard once it shows. */
function exploreTile(bot, game) {
  const g = game.grid, ai = bot.ai;
  const d = bfs4(g, Math.floor(bot.x), Math.floor(bot.y));
  const hint = game.hintOn ? game.hint : null;
  let best = null, bestScore = Infinity;
  for (let y = 1; y < g.h - 1; y += 2) {
    for (let x = 1; x < g.w - 1; x += 2) {
      const i = y * g.w + x;
      if (d[i] <= 0 || ai.seen[i]) continue;
      let near = Infinity;
      for (const p of game.players) if (p !== bot) near = Math.min(near, Math.abs(p.x - x - 0.5) + Math.abs(p.y - y - 0.5));
      let score = d[i] + Math.random() * 5 - 0.5 * Math.min(near, 14);
      if (hint && Math.hypot(x + 0.5 - hint.x, y + 0.5 - hint.y) <= hint.r) score -= 30;
      if (score < bestScore) { bestScore = score; best = { x, y }; }
    }
  }
  if (best) return best;
  const all = g.cellTiles();
  return all[Math.floor(Math.random() * all.length)];
}

/** Closest cell that is far (by path) from the item. */
function retreatTile(bot, game) {
  const g = game.grid, f = game.itemField;
  const d = bfs4(g, Math.floor(bot.x), Math.floor(bot.y));
  let maxF = 0;
  for (const v of f) if (v > maxF) maxF = v;
  let best = { x: Math.floor(bot.x), y: Math.floor(bot.y) }, bestD = Infinity;
  for (let y = 1; y < g.h - 1; y += 2) {
    for (let x = 1; x < g.w - 1; x += 2) {
      const i = y * g.w + x;
      if (f[i] < maxF * 0.7 || d[i] < 0) continue;
      if (d[i] < bestD) { bestD = d[i]; best = { x, y }; }
    }
  }
  return best;
}

/* ---------------- Phase 2: hunt ---------------- */

export function initBotPhase2(bot) {
  bot.ai2 = { wp: null, repick: 0, retarget: 0, chase: null, target: null, aimAt: null, react: 0, fetch: false, useT: 0 };
}

/**
 * Shared maps, refreshed a few times per second:
 * dH = path distance from the hunter, los = tiles the hunter's weapon can reach right now,
 * flee = "safety" field runners walk down (far from the hunter, out of reach, avoiding dead ends).
 */
export function analyze(game) {
  const g = game.grid, h = game.hunter;
  const dH = distFrom8(g, Math.floor(h.x), Math.floor(h.y));
  const los = new Uint8Array(g.w * g.h);
  const init = new Float32Array(g.w * g.h).fill(Infinity);
  const range = game.threatRange(), cost = game.weapon.threatCost;
  for (let y = 1; y < g.h - 1; y++) {
    for (let x = 1; x < g.w - 1; x++) {
      const i = y * g.w + x;
      if (g.t[i] || dH[i] === Infinity) continue;
      const cx = x + 0.5, cy = y + 0.5;
      if (Math.hypot(cx - h.x, cy - h.y) <= range && game.sees(h.x, h.y, cx, cy)) los[i] = 1;
      init[i] = -1.25 * dH[i] + (los[i] ? cost : 0);
    }
  }
  game.ai2 = { dH, los, init, flee: [] };
}

/** Safety field for one runner. Orbs pull runners with an empty hand; a ready portal is as safe as its other end. */
function fleeField(bot, game) {
  const { init, flee } = game.ai2, g = game.grid, o = game.objects;
  const wantsOrb = !bot.skill && o.orbs.length > 0, canPort = o.portalCD <= 0 && o.portals.length === 2;
  const key = (wantsOrb ? 1 : 0) + (canPort ? 2 : 0);
  if (!flee[key]) {
    const f = init.slice();
    if (canPort) {
      const [a, b] = o.portals.map((p) => tileIdx(g, p));
      f[a] = Math.min(f[a], init[b] + OBJ.PORTAL_COST);
      f[b] = Math.min(f[b], init[a] + OBJ.PORTAL_COST);
    }
    if (wantsOrb) for (const q of o.orbs) f[tileIdx(g, q)] -= ORB_PULL;
    flee[key] = dijkstra8(g, f);
  }
  return flee[key];
}

/** Use the held skill when the hunter gets dangerous, after a short human-like delay. */
function botSkill(bot, game, dt) {
  const ai = bot.ai2, i = tileIdx(game.grid, bot), d = game.ai2.dH[i], exposed = !!game.ai2.los[i];
  const now = {
    dash: d < 4 || (exposed && d < 7),
    smoke: exposed && d > 1.2,
    trap: d < 5,
    shield: d < 2 || (exposed && d < 9),
  }[bot.skill];
  if (!now) { ai.useT = (0.25 + Math.random() * 0.5) * diff(game).skill; return; }
  ai.useT -= dt;
  if (ai.useT <= 0) game.useSkill(bot);
}

function crowd(bot, game, x, y) {
  let c = 0;
  for (const p of game.players) {
    if (p === bot || !p.alive || p.role !== 'runner') continue;
    const d = Math.hypot(p.x - x - 0.5, p.y - y - 0.5);
    if (d < 2.5) c += (2.5 - d) * 1.5;
  }
  return c;
}

function steer(bot, wp, speed, g, dt, face) {
  const dx = wp.x - bot.x, dy = wp.y - bot.y, d = Math.hypot(dx, dy);
  if (d < 1e-3) return;
  const sp = Math.min(speed, d / dt);
  moveFree(bot, (dx / d) * sp, (dy / d) * sp, dt, g, CFG.PLAYER_R);
  if (face) turnToward(bot, Math.atan2(dy, dx), CFG.BOT_TURN * dt);
}

/** Pick the neighbouring tile with the lowest value of `field` (+ optional extra cost). */
function nextWaypoint(bot, g, field, extra) {
  const tx = Math.floor(bot.x), ty = Math.floor(bot.y);
  let bestV = field[ty * g.w + tx] + (extra ? extra(tx, ty) : 0), best = null;
  for (const [dx, dy] of N8) {
    if (!canStep8(g, tx, ty, dx, dy)) continue;
    const nx = tx + dx, ny = ty + dy;
    const v = field[ny * g.w + nx] + (extra ? extra(nx, ny) : 0);
    if (v < bestV - 1e-3) { bestV = v; best = { x: nx + 0.5, y: ny + 0.5 }; }
  }
  return best || { x: tx + 0.5, y: ty + 0.5 };
}

export function botRunner(bot, game, dt) {
  const ai = bot.ai2, g = game.grid;
  ai.repick -= dt;
  const reached = ai.wp && Math.hypot(bot.x - ai.wp.x, bot.y - ai.wp.y) < 0.12;
  if (!ai.wp || reached || ai.repick <= 0) {
    ai.repick = 0.35;
    ai.wp = nextWaypoint(bot, g, fleeField(bot, game), (x, y) => crowd(bot, game, x, y));
  }
  if (bot.skill) botSkill(bot, game, dt);
  steer(bot, ai.wp, game.runnerSpeed(bot) * diff(game).runner, g, dt, true);
}

/**
 * What a hunter may know: positions shown by the last ping, runners in sight, and footsteps close by.
 * Returns the best spot to go to: { x, y, runner } (runner = null while searching). Keeps its notes in `mem`.
 */
export function track(h, game, mem) {
  const g = game.grid, know = (mem.know ??= new Map()), used = (mem.used ??= new WeakSet());
  for (const p of game.pings) { // every new mark on the map replaces what was known about that runner
    if (used.has(p)) continue;
    used.add(p);
    know.set(p.id, { x: p.x, y: p.y, t: p.t });
  }
  let best = null, bd = Infinity;
  for (const r of game.runnersAlive()) {
    const near = game.ai2.dH[tileIdx(g, r)] < 3;
    const live = near || (Math.hypot(r.x - h.x, r.y - h.y) <= CFG.SHOT_RANGE && game.sees(h.x, h.y, r.x, r.y));
    if (live) know.set(r.id, { x: r.x, y: r.y, t: game.t });
    const k = know.get(r.id);
    if (!k) continue;
    if (!live && Math.hypot(k.x - h.x, k.y - h.y) < 0.8) { know.delete(r.id); continue; } // been there, gone
    const d = game.ai2.dH[tileIdx(g, k)];
    if (d < bd) { bd = d; best = { x: k.x, y: k.y, t: k.t, runner: r }; }
  }
  if (best) { mem.roam = null; return best; }
  // Nobody known: look around in reachable places until the next ping.
  if (!mem.roam || Math.hypot(mem.roam.x - h.x, mem.roam.y - h.y) < 0.8) mem.roam = game.freeSpot(5);
  return { ...mem.roam, runner: null };
}

/**
 * Should the hunter use the skill now? `go` is what track() returned, `vis` the runner in sight.
 * Returns null, or { th }: the direction to face first (null = any).
 */
export function skillWish(h, game, go, vis) {
  const s = game.hunterSkill;
  if (!go || !go.runner || !game.skillReady()) return null;
  const at = vis || go, dx = at.x - h.x, dy = at.y - h.y, e = Math.hypot(dx, dy), th = Math.atan2(dy, dx);
  if (s.id === 'xray') return !vis && e < 7 ? { th: null } : null;
  if (vis) return s.id === 'rush' && e > 1 && e < 3.2 ? { th } : null; // close the gap
  if (e > s.reach || e < 0.8 || game.ai2.dH[tileIdx(game.grid, go)] - e < 2) return null; // walking is as quick
  if (s.id === 'smash' && game.t - go.t > 1) return null; // they have moved on, and the axe would be gone
  const n = game.wallsBetween(h, go.x, go.y);
  return n >= 1 && n <= s.walls ? { th } : null;
}

export function botHunter(bot, game, dt) {
  const ai = bot.ai2, g = game.grid, w = game.weapon, axe = game.axe;
  const runners = game.players.filter((p) => p.alive && p.role === 'runner');
  if (!runners.length) return;
  const frozen = game.t < CFG.HUNTER_FREEZE;

  // Thrown axe: nothing to attack with, go and fetch it.
  if (axe && axe.state !== 'hand') {
    if (axe.state === 'fly') return;
    if (!ai.fetch) {
      ai.fetch = true;
      ai.wp = null;
      ai.chase = distFrom8(g, Math.floor(axe.x), Math.floor(axe.y));
    }
    follow(bot, ai, g, dt, axe, game.hunterSpeed() * diff(game).hunter);
    return;
  }
  if (ai.fetch) { ai.fetch = false; ai.retarget = 0; ai.aimAt = null; }

  // Chase whoever is closest by path, as far as the hunter can know.
  ai.retarget -= dt;
  if (ai.retarget <= 0 || !ai.chase || (ai.target && !ai.target.alive)) {
    ai.retarget = 0.3;
    const go = track(bot, game, (ai.mem ??= {}));
    ai.target = go.runner;
    ai.go = go;
    ai.chase = distFrom8(g, Math.floor(go.x), Math.floor(go.y));
  }

  // Attack the nearest runner in sight, after a human-like reaction delay.
  let vis = null, vd = Infinity;
  for (const r of runners) {
    const d = Math.hypot(r.x - bot.x, r.y - bot.y);
    if (d <= CFG.SHOT_RANGE && d < vd && (game.sees(bot.x, bot.y, r.x, r.y) || game.pierces(bot, r))) { vd = d; vis = r; }
  }
  const wish = frozen ? null : skillWish(bot, game, ai.go, vis);
  ai.wishT = wish ? (ai.wishT || 0) + dt : 0;
  if (wish && !vis && wish.th !== null) turnToward(bot, wish.th, CFG.BOT_TURN * dt);
  if (wish && ai.wishT > 0.35 * diff(game).react && (wish.th === null || Math.abs(angleDiff(bot.theta, wish.th)) < 0.15)) {
    if (wish.th !== null) bot.theta = wish.th;
    if (game.useHunterSkill(bot)) { ai.wp = null; ai.retarget = 0; }
    if (axe && axe.state === 'fly') return;
  }
  if (vis) {
    if (ai.aimAt !== vis) {
      ai.aimAt = vis;
      ai.react = (CFG.BOT_REACT[0] + Math.random() * (CFG.BOT_REACT[1] - CFG.BOT_REACT[0])) * diff(game).react;
    }
    ai.react -= dt;
    // Lead a moving target when throwing.
    const lead = w.kind === 'throw' ? (vd * CFG.TILE) / w.flySpeed : 0;
    const ax = vis.x + (vis.vx || 0) * lead, ay = vis.y + (vis.vy || 0) * lead;
    const want = Math.atan2(ay - bot.y, ax - bot.x);
    turnToward(bot, want, CFG.BOT_TURN * dt);
    const near = w.kind === 'gun' || vd <= w.reach * 0.92;
    if (!frozen && near && ai.react <= 0 && game.canAttack() && Math.abs(angleDiff(bot.theta, want)) < 0.2) {
      if (w.kind === 'gun') game.attack(bot, 0, vis);
      else {
        const keep = bot.theta;
        bot.theta = want + gauss() * CFG.BOT_AIM_ERR * diff(game).err;
        game.attack(bot, w.kind === 'throw' ? throwPitch(w, vd) : 0);
        bot.theta = keep;
      }
    }
  } else ai.aimAt = null;
  if (frozen) return;
  if (bot.rushT > 0) { game.rush(bot, dt); ai.wp = null; return; }

  const speed = game.hunterSpeed() * diff(game).hunter * (vis ? w.aimSlow : 1);
  follow(bot, ai, g, dt, vis && vis === ai.target && vd < 1.5 ? vis : null, speed, !vis && !(wish && wish.th !== null));
}

/** Walk down ai.chase; go straight for `direct` once it is close and in sight. */
function follow(bot, ai, g, dt, direct, speed, face = true) {
  if (direct && Math.hypot(direct.x - bot.x, direct.y - bot.y) < 1.5 && hasLOS(g, bot.x, bot.y, direct.x, direct.y)) {
    ai.wp = null;
    steer(bot, direct, speed, g, dt, face);
    return;
  }
  ai.repick -= dt;
  const reached = ai.wp && Math.hypot(bot.x - ai.wp.x, bot.y - ai.wp.y) < 0.12;
  if (!ai.wp || reached || ai.repick <= 0) {
    ai.repick = 0.3;
    ai.wp = nextWaypoint(bot, g, ai.chase);
  }
  steer(bot, ai.wp, speed, g, dt, face);
}

const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());

/** Pitch that brings the axe to chest height after `d` tiles. */
export function throwPitch(w, d) {
  const t = Math.max(0.05, (d * CFG.TILE) / w.flySpeed);
  return Math.atan(((1.1 - 1.5) / t + (w.gravity * t) / 2) / w.flySpeed);
}
