// The rules of a match, without a screen: maze, bots, weapons, skills, scores.
// Used three ways: game.js plays it in the browser, server/room.js runs it for an online room, and
// tools/balance.mjs measures it. Everything a player should see or hear is reported through emit(type, data)
// with plain data, so an online room can pass it on as it is.
import { CFG } from './config.js';
import { makeRng } from './rng.js';
import { DIRS, generateMaze, bfs4, distFrom8, pickLayout, pickCollapse } from './maze.js';
import { SHAPES, RANDOM_SHAPES } from './shapes.js';
import { nextTheme } from './themes.js';
import { planProps } from './props.js';
import { castRay, hasLOS, pierceRay } from './vision.js';
import { moveOnRails, moveFree, turnToward, resolveCircle, angleDiff } from './movement.js';
import { WEAPONS, makeDeck } from './weapons.js';
import { SKILLS, SKILL_IDS, OBJ, HUNTER_SKILLS, HUNTER_SKILL_FIRST } from './skills.js';
import { DIFFS } from './settings.js';
import * as Bots from './bots.js';

export const DIR_ANGLE = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
const PICKUP_R = 0.55;

export const SEATS = [
  { name: '주황', color: 0xff7a00, css: '#ff7a00' },
  { name: '초록', color: 0x1f9d55, css: '#1f9d55' },
  { name: '파랑', color: 0x1f6feb, css: '#1f6feb' },
  { name: '보라', color: 0x8e44ad, css: '#8e44ad' },
];

export const openDir = (g, x, y) => {
  for (let d = 0; d < 4; d++) if (g.isOpen(x + DIRS[d][0], y + DIRS[d][1])) return d;
  return 0;
};
export const newStats = () => ({ kills: 0, shots: 0, hits: 0, hunts: 0, runs: 0, survived: 0, skills: 0 });

export class Rules {
  constructor() {
    this.players = SEATS.map((d, id) => ({
      ...d, id, human: false, x: 1.5, y: 1.5, dir: -1, theta: 0, yaw: 0, pitch: 0,
      alive: true, role: null, score: 0, kills: 0, roundPts: 0, deathT: 0, stats: newStats(),
    }));
    this.state = 'menu';
    this.rounds = 5;
    this.diff = 'normal';    // bot difficulty, see DIFFS
    this.shapeMode = 'mix';  // 'mix' or a maze shape id
    this.mode = 'mix';       // 'mix' or a weapon id
    this.round = 0;
    this.done = 0;
    this.t = 0;
    this.fireCD = 0;
    this.slowT = 0;          // hunter is slowed after a knife swing
    this.slowK = 1;
    this.skillCD = 0;        // s until the hunter's skill is ready
    this.xrayT = 0;          // s the hunter still sees and shoots through walls
    this.broken = [];        // walls broken during the hunt: [x, y]
    this.trapped = false;    // ... or by a trap
    this.objN = 0;           // numbers the orbs, smokes and traps
    this.clearObjects();
    this.axe = null;         // throwing axe: { state: 'hand' | 'fly' | 'ground', x, y, h, ... }
    this.deck = makeDeck(this.mode, this.rounds);
  }

  /** Something happened that players may see or hear. */
  emit() {}

  /** Moves everyone who is not a bot, in phase 1 and phase 2 (see walk1, walk2 and act). */
  drivePeople() {}

  get bots() { return this.players.filter((p) => !p.human); }

  /** Tiles within which runners are in danger right now (0 while the axe is out of the hunter's hand). */
  threatRange() { return this.axe && this.axe.state !== 'hand' ? 0 : this.weapon.threat; }

  hunterSpeed() { return CFG.P2_SPEED * this.weapon.speed * (this.slowT > 0 ? this.slowK : 1); }

  /** Hands a seat to a person or back to a bot, at any moment of a round. */
  setHuman(p, human) {
    if (p.human === human) return;
    p.human = human;
    if (human) return;
    if (this.state === 'ready' || this.state === 'phase1') Bots.initBotPhase1(p, this.grid);
    else Bots.initBotPhase2(p);
  }

  /* ---------- round setup ---------- */

  /** The chosen shape, or a random one that differs from the last. */
  pickShape() {
    const pool = RANDOM_SHAPES.filter((id) => id !== this.shape);
    this.shape = SHAPES[this.shapeMode] ? this.shapeMode : pool[Math.floor(Math.random() * pool.length)];
    return SHAPES[this.shape];
  }

  setupRound() {
    this.weapon = WEAPONS[this.deck[Math.min(this.done, this.deck.length - 1)]];
    this.seed = (Math.random() * 2 ** 32) >>> 0;
    const rng = makeRng(this.seed);
    const shape = this.pickShape();
    let g, layout;
    for (let i = 0; i < 12; i++) { // redraw the maze until everyone is equally far from the weapon
      const g2 = generateMaze(shape, CFG.BRAID, rng), l2 = pickLayout(g2, CFG.VIEW_RANGE, rng);
      if (!layout || l2.spread < layout.spread) { g = g2; layout = l2; }
      if (layout.spread <= 0.1) break;
    }
    this.grid = g;
    const spawns = rng.shuffle(layout.spawns);
    this.item = layout.item;
    this.spread = layout.spread;
    this.itemField = bfs4(g, this.item.x, this.item.y);
    this.clearRound();
    this.players.forEach((p, i) => {
      const s = spawns[i];
      p.x = s.x + 0.5;
      p.y = s.y + 0.5;
      p.theta = DIR_ANGLE[openDir(g, s.x, s.y)];
      if (!p.human) Bots.initBotPhase1(p, g);
    });
  }

  /** Everything that starts over with a new round, apart from the maze and the starting positions. */
  clearRound() {
    for (const p of this.players) Object.assign(p, { dir: -1, alive: true, role: null, kills: 0, roundPts: 0, deathT: 0, pitch: 0, skill: null, dashT: 0, shieldT: 0, dazeT: 0, rushT: 0, rushA: 0, rushN: 0, rushAt: -1, walked: 0, lx: null, wk: -1, wd: -1 });
    Object.assign(this, { hunter: null, grid2: null, ai2: null, hint: null, hintOn: false, revealed: false, tickAt: -1, heartT: 0, ammo: 0, axe: null, fireCD: 0, slowT: 0, trapped: false, skillCD: 0, xrayT: 0, broken: [], endTimer: -1, endReason: '', pings: [], pingN: 0, pingT: 0 });
    this.clearObjects();
  }

  nextRound() {
    this.round = this.done + 1;
    this.setupRound();
    this.state = 'ready';
    this.t = 0;
  }

  /** One step of the running round. */
  update(dt) {
    if (this.fireCD > 0) this.fireCD -= dt;
    if (this.skillCD > 0) this.skillCD -= dt;
    if (this.xrayT > 0) this.xrayT -= dt;
    if (this.slowT > 0) this.slowT -= dt;
    else this.trapped = false;
    this.t += dt;
    if (this.state === 'ready') {
      if (this.t < CFG.READY) return;
      this.state = 'phase1';
      this.t = 0;
      this.tickAt = -1;
    } else if (this.state === 'phase1') this.updatePhase1(dt);
    else if (this.state === 'transition') { if (this.t >= CFG.TRANSITION) this.beginPhase2(); }
    else if (this.state === 'phase2') this.updatePhase2(dt);
  }

  /* ---------- phase 1: 2D search ---------- */

  /** Walk along the corridors; dir = wanted direction 0..3 or -1. */
  walk1(p, dir, dt) {
    moveOnRails(p, CFG.P1_SPEED * dt, this.grid, () => dir);
    if (p.dir >= 0) turnToward(p, DIR_ANGLE[p.dir], 14 * dt);
  }

  updatePhase1(dt) {
    const g = this.grid, step = CFG.P1_SPEED * dt;
    this.drivePeople(dt);
    for (const b of this.bots) {
      Bots.botPhase1(b, this, dt);
      moveOnRails(b, step, g, (x, y) => Bots.botChooseDir(b, g, x, y));
      if (b.dir >= 0) turnToward(b, DIR_ANGLE[b.dir], 14 * dt);
    }

    if (!this.hintOn && this.t >= CFG.P1_HINT) {
      const a = Math.random() * Math.PI * 2, r = Math.random() * 2;
      this.hint = { x: this.item.x + 0.5 + Math.cos(a) * r, y: this.item.y + 0.5 + Math.sin(a) * r, r: CFG.HINT_RADIUS };
      this.hintOn = true;
      this.emit('hint', this.hint);
    }
    if (!this.revealed && this.t >= CFG.P1_REVEAL) {
      this.revealed = true;
      this.emit('reveal', {});
    }

    const ix = this.item.x + 0.5, iy = this.item.y + 0.5;
    let best = null, bd = PICKUP_R; // nearest one gets it, so the order of the seats does not matter
    for (const p of this.players) {
      const d = Math.hypot(p.x - ix, p.y - iy);
      if (d < bd) { bd = d; best = p; }
    }
    if (!best && this.t >= CFG.P1_MAX) {
      bd = Infinity;
      for (const p of this.players) {
        const v = this.itemField[Math.floor(p.y) * g.w + Math.floor(p.x)];
        if (v >= 0 && v < bd) { bd = v; best = p; }
      }
    }
    if (best) this.pickup(best);
  }

  pickup(p) {
    const ix = this.item.x + 0.5, iy = this.item.y + 0.5;
    const list = pickCollapse(this.grid, ix, iy, CFG.COLLAPSE_RATIO, CFG.COLLAPSE_FALLOFF, makeRng(this.seed ^ 0x9e3779b9), CFG.DETOUR_MAX);
    const d = { id: p.id, list: list.map((w) => [w.x, w.y]), theme: nextTheme(this.theme), ps: (Math.random() * 2 ** 32) >>> 0, ix, iy };
    this.applyPickup(d);
    this.emit('pickup', d);
  }

  /** The weapon was found: roles, fallen walls and props. Also run by online players on the server's message. */
  applyPickup(d) {
    this.pick = d;
    const p = (this.hunter = this.players[d.id]);
    for (const q of this.players) {
      q.role = q === p ? 'hunter' : 'runner';
      q.dir = -1;
    }
    this.ammo = this.weapon.ammo || Infinity;
    this.fireCD = 0;
    this.axe = this.weapon.kind === 'throw' ? { state: 'hand', x: p.x, y: p.y, h: 0 } : null;
    this.grid2 = this.grid.clone();
    for (const [x, y] of d.list) this.grid2.set(x, y, 0);
    this.theme = d.theme;
    this.plan = planProps(d.theme, this.grid2, makeRng(d.ps));
    this.grid2.solids = this.plan.solids;
    this.state = 'transition';
    this.t = 0;
  }

  /* ---------- phase 2: 3D hunt ---------- */

  beginPhase2() {
    this.grid = this.grid2;
    this.state = 'phase2';
    this.t = 0;
    this.endTimer = -1;
    this.skillCD = CFG.HUNTER_FREEZE + HUNTER_SKILL_FIRST;
    this.placeObjects();
    this.ping();
    for (const b of this.players) Bots.initBotPhase2(b);
    Bots.analyze(this);
    this.analyzeT = 0.25;
    this.emit('hunt', {});
  }

  /** Walk in 3D: f = forward/back, s = right/left, each -1..1, relative to p.theta. */
  walk2(p, f, s, dt) {
    if (p.rushT > 0) { this.rush(p, dt); return; }
    if (!f && !s) return;
    if (p.role === 'hunter' && this.t < CFG.HUNTER_FREEZE) return;
    const c = Math.cos(p.theta), sn = Math.sin(p.theta);
    const vx = c * f - sn * s, vy = sn * f + c * s, l = Math.hypot(vx, vy);
    const sp = p.role === 'hunter' ? this.hunterSpeed() : this.runnerSpeed(p);
    moveFree(p, (vx / l) * sp, (vy / l) * sp, dt, this.grid, CFG.PLAYER_R);
  }

  /** A click: the hunter attacks, a survivor uses the held skill. False if a hunter cannot attack now. */
  act(p) {
    if (p.role !== 'hunter') { this.useSkill(p); return true; }
    const ok = this.attack(p, p.pitch);
    if (ok) p.stats.shots++;
    return ok;
  }

  /** The second button: the hunter's skill (survivors only have one skill, so both buttons use it). */
  actSkill(p) {
    if (p.role === 'hunter') return this.useHunterSkill(p);
    this.useSkill(p);
    return true;
  }

  updatePhase2(dt) {
    this.analyzeT -= dt;
    if (this.analyzeT <= 0) {
      this.analyzeT = 0.25;
      Bots.analyze(this);
    }
    this.pingT -= dt;
    if (this.pingT <= 0 && this.endTimer < 0) this.ping();
    for (const p of this.players) { p.px = p.x; p.py = p.y; }
    this.drivePeople(dt);
    for (const b of this.bots) {
      if (!b.alive) continue;
      if (b.role === 'hunter') Bots.botHunter(b, this, dt);
      else Bots.botRunner(b, this, dt);
    }
    if (dt > 0) for (const p of this.players) { p.vx = (p.x - p.px) / dt; p.vy = (p.y - p.py) / dt; }
    if (this.axe) this.updateAxe(dt);
    this.updateObjects(dt);

    if (this.endTimer < 0) {
      const alive = this.runnersAlive().length;
      if (alive === 0) { this.endTimer = 1.2; this.endReason = 'ace'; }
      else if (this.ammo <= 0) { this.endTimer = 1.0; this.endReason = 'ammo'; }
      else if (this.t >= CFG.P2_TIME) { this.endTimer = 0; this.endReason = 'time'; }
    } else {
      this.endTimer -= dt;
      if (this.endTimer <= 0) this.endRound();
    }
  }

  runnersAlive() { return this.players.filter((p) => p.role === 'runner' && p.alive); }

  /* ---------- what the hunter gets to know ---------- */

  mark(p) { return { id: p.id, x: p.x, y: p.y, css: p.css, t: this.t }; }

  /** Marks every survivor's current position on the hunter's map. */
  ping() {
    this.pings = this.runnersAlive().map((p) => this.mark(p));
    this.pingN++;
    this.pingT = CFG.PING_EVERY;
    if (this.t > 0) this.emit('ping', {}); // the start of the hunt needs no extra signal
  }

  /* ---------- runner skills and objects ---------- */

  runnerSpeed(p) { return CFG.P2_SPEED * (p.dashT > 0 ? SKILLS.dash.mult : 1) * (p.dazeT > 0 ? OBJ.PORTAL_SLOW : 1); }

  clearObjects() { this.objects = { orbs: [], portals: [], smokes: [], traps: [], portalCD: 0 }; }

  /** Line of sight that smoke clouds block (people standing right next to each other still see each other). */
  sees(ax, ay, bx, by) {
    if (!hasLOS(this.grid, ax, ay, bx, by)) return false;
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    if (l2 < 0.64) return true;
    return !this.objects.smokes.some((s) => {
      const u = Math.max(0, Math.min(1, ((s.x - ax) * dx + (s.y - ay) * dy) / l2));
      return Math.hypot(ax + dx * u - s.x, ay + dy * u - s.y) < s.r * 0.85;
    });
  }

  /** Random reachable floor tile, at least `gap` tiles from the hunter, orbs and portals if possible. */
  freeSpot(gap) {
    const g = this.grid, h = this.hunter, near = [h, ...this.objects.orbs, ...this.objects.portals];
    let best = null, bd = -1;
    for (let i = 0; i < 60 && bd < gap; i++) {
      const x = 1 + Math.floor(Math.random() * (g.w - 2)), y = 1 + Math.floor(Math.random() * (g.h - 2));
      if (this.reach[y * g.w + x] === Infinity || g.isWall(x, y)) continue;
      const d = Math.min(...near.map((o) => Math.hypot(o.x - x - 0.5, o.y - y - 0.5)));
      if (d > bd) { bd = d; best = { x: x + 0.5, y: y + 0.5 }; }
    }
    return best || { x: h.x, y: h.y };
  }

  placeObjects() {
    this.clearObjects();
    const h = this.hunter, o = this.objects;
    this.reach = distFrom8(this.grid, Math.floor(h.x), Math.floor(h.y));
    const a = this.freeSpot(6);
    let b = null;
    const off = (p) => Math.abs(Math.hypot(p.x - a.x, p.y - a.y) - OBJ.PORTAL_GAP); // a short hop, not a trip across the map
    for (let i = 0; i < 24; i++) {
      const c = this.freeSpot(6);
      if (!b || off(c) < off(b)) b = c;
    }
    o.portals.push(a, b);
    // Every runner gets one orb a short run away, on the side away from the hunter.
    const kinds = makeRng(this.seed).shuffle([...SKILL_IDS]);
    this.runnersAlive().forEach((p, i) => {
      const s = this.spotNear(p);
      if (s) o.orbs.push({ ...s, kind: kinds[i % kinds.length], n: ++this.objN });
    });
    while (o.orbs.length < OBJ.ORBS) this.spawnOrb();
    this.orbT = OBJ.ORB_RESPAWN;
  }

  spotNear(p) {
    const g = this.grid, d = distFrom8(g, Math.floor(p.x), Math.floor(p.y)), { orbs, portals } = this.objects;
    let best = null, bv = -Infinity;
    for (let y = 1; y < g.h - 1; y++) {
      for (let x = 1; x < g.w - 1; x++) {
        const i = y * g.w + x;
        if (g.isWall(x, y) || d[i] < 2 || d[i] > 4) continue;
        if ([...orbs, ...portals].some((o) => Math.hypot(o.x - x - 0.5, o.y - y - 0.5) < 1)) continue;
        const v = this.reach[i] + Math.random();
        if (v > bv) { bv = v; best = { x: x + 0.5, y: y + 0.5 }; }
      }
    }
    return best;
  }

  spawnOrb() {
    // Prefer kinds that are not on the map yet.
    const o = this.objects.orbs, missing = SKILL_IDS.filter((id) => !o.some((q) => q.kind === id));
    const pool = missing.length ? missing : SKILL_IDS;
    o.push({ ...this.freeSpot(4), kind: pool[Math.floor(Math.random() * pool.length)], n: ++this.objN });
  }

  updateObjects(dt) {
    const o = this.objects, h = this.hunter;
    for (const s of o.smokes) s.t -= dt;
    o.smokes = o.smokes.filter((s) => s.t > 0);
    if (o.orbs.length < OBJ.ORBS) {
      this.orbT -= dt;
      if (this.orbT <= 0) { this.orbT = OBJ.ORB_RESPAWN; this.spawnOrb(); }
    } else this.orbT = OBJ.ORB_RESPAWN;

    o.portalCD = Math.max(0, o.portalCD - dt);
    for (const p of this.runnersAlive()) {
      p.dashT = Math.max(0, p.dashT - dt);
      p.shieldT = Math.max(0, p.shieldT - dt);
      p.dazeT = Math.max(0, p.dazeT - dt);
      if (!p.skill) {
        const i = o.orbs.findIndex((q) => Math.hypot(q.x - p.x, q.y - p.y) < OBJ.PICK_R);
        if (i >= 0) {
          p.skill = o.orbs[i].kind;
          o.orbs.splice(i, 1);
          this.emit('orb', { id: p.id });
        }
      }
      if (o.portalCD <= 0) {
        const i = o.portals.findIndex((q) => Math.hypot(q.x - p.x, q.y - p.y) < OBJ.PORTAL_R);
        if (i >= 0) this.teleport(p, o.portals[1 - i]);
      }
    }
    for (const t of o.traps) t.arm -= dt;
    const hit = o.traps.findIndex((t) => t.arm <= 0 && Math.hypot(t.x - h.x, t.y - h.y) < SKILLS.trap.r);
    if (hit >= 0) {
      o.traps.splice(hit, 1);
      this.slowT = SKILLS.trap.slowT;
      this.slowK = SKILLS.trap.slow;
      this.trapped = true;
      this.emit('trap', { id: h.id, x: h.x, y: h.y });
    }
  }

  teleport(p, to) {
    p.x = p.px = to.x;
    p.y = p.py = to.y;
    this.objects.portalCD = OBJ.PORTAL_CD;
    p.dazeT = OBJ.PORTAL_SLOW_T;
    this.pings = [...this.pings.filter((m) => m.id !== p.id), this.mark(p)]; // the hunter sees where they came out
    if (p.human) p.theta = DIR_ANGLE[openDir(this.grid, Math.floor(to.x), Math.floor(to.y))]; // do not come out facing a wall
    else p.ai2.wp = null;
    this.emit('portal', { id: p.id, x: p.x, y: p.y, th: p.theta });
  }

  useSkill(p) {
    const s = SKILLS[p.skill];
    if (!s || !p.alive || this.endTimer >= 0) return;
    p.skill = null;
    p.stats.skills++;
    if (s.id === 'dash') p.dashT = s.time;
    else if (s.id === 'shield') p.shieldT = s.time;
    else if (s.id === 'smoke') this.objects.smokes.push({ x: p.x, y: p.y, r: s.r, t: s.time, n: ++this.objN });
    else this.objects.traps.push({ x: p.x, y: p.y, r: 0.9, arm: s.arm, n: ++this.objN });
    this.emit('skill', { id: p.id, kind: s.id, x: p.x, y: p.y });
  }

  /* ---------- the hunter's skill ---------- */

  get hunterSkill() { return HUNTER_SKILLS[this.weapon.id]; }

  skillReady() {
    return this.state === 'phase2' && this.skillCD <= 0 && this.t >= CFG.HUNTER_FREEZE && this.endTimer < 0 && !this.trapped
      && (this.hunterSkill.id !== 'smash' || this.canAttack());
  }

  /** Uses the skill along h.theta. False if it is not ready or there is no wall to blow up. */
  useHunterSkill(h) {
    const s = this.hunterSkill;
    if (!this.skillReady()) return false;
    const wall = s.id === 'breach' ? this.wallAhead(h, s.reach) : null;
    if (s.id === 'breach' && !wall) return false;
    this.skillCD = s.cd;
    h.stats.skills++;
    this.emit('hskill', { id: h.id, kind: s.id, x: h.x, y: h.y });
    if (s.id === 'rush') this.startRush(h);
    else if (s.id === 'xray') this.xrayT = s.time;
    else if (s.id === 'smash') {
      this.fireCD = this.weapon.cd;
      this.throwAxe(h, 0.02);
      this.axe.smash = s.walls;
    } else {
      const c = Math.cos(h.theta), n = Math.sin(h.theta), [dx, dy] = Math.abs(c) > Math.abs(n) ? [Math.sign(c), 0] : [0, Math.sign(n)];
      for (let i = 0; i < s.walls; i++) if (!this.breakWall(wall[0] + dx * i, wall[1] + dy * i, c, n)) break;
    }
    return true;
  }

  isInner(x, y) { const g = this.grid; return x > 0 && y > 0 && x < g.w - 1 && y < g.h - 1 && g.inner[y * g.w + x] === 1; }
  breakable(x, y) { return this.grid.isWall(x, y) && this.isInner(x, y); }

  /** The inner wall h is looking at, up to `reach` tiles away: [x, y] or null. */
  wallAhead(h, reach) {
    const c = Math.cos(h.theta), n = Math.sin(h.theta), d = castRay(this.grid, h.x, h.y, c, n, reach) + 0.01;
    const x = Math.floor(h.x + c * d), y = Math.floor(h.y + n * d);
    return this.breakable(x, y) ? [x, y] : null;
  }

  /** Inner walls on the straight line from h to (x, y), or Infinity if something unbreakable is in between. */
  wallsBetween(h, x, y) {
    const d = Math.hypot(x - h.x, y - h.y), seen = new Set();
    for (let s = 0; s < d; s += 0.08) {
      const u = Math.floor(h.x + ((x - h.x) * s) / d), v = Math.floor(h.y + ((y - h.y) * s) / d);
      if (!this.grid.isWall(u, v)) continue;
      if (!this.isInner(u, v)) return Infinity;
      seen.add(v * this.grid.w + u);
    }
    return seen.size;
  }

  /** (dx, dy) = where the blow came from, for the rubble. */
  breakWall(x, y, dx, dy) {
    if (!this.breakable(x, y)) return false;
    this.grid.set(x, y, 0);
    this.broken.push([x, y]);
    this.analyzeT = 0;
    this.emit('break', { x, y, dx, dy });
    return true;
  }

  startRush(p) {
    const s = HUNTER_SKILLS.knife;
    Object.assign(p, { rushT: s.time, rushA: p.theta, rushN: s.walls, rushAt: -1 });
  }

  /** Has the charge to pay for this tile? Online play overrides it: a wall may be gone already on this side. */
  inTheWay(x, y) { return this.breakable(x, y); }

  /** One step of the charge: straight on, through up to rushN walls. */
  rush(p, dt) {
    const t = Math.min(dt, p.rushT), v = HUNTER_SKILLS.knife.speed, c = Math.cos(p.rushA), n = Math.sin(p.rushA);
    const steps = Math.max(1, Math.ceil((v * t) / 0.1)), len = (v * t) / steps;
    p.rushT = p.rushT - t < 1e-4 ? 0 : p.rushT - t;
    for (let i = 0; i < steps; i++) {
      const a = CFG.PLAYER_R + len + 0.05, x = Math.floor(p.x + c * a), y = Math.floor(p.y + n * a), key = y * this.grid.w + x;
      if (p.rushN > 0 && key !== p.rushAt && this.inTheWay(x, y)) {
        p.rushAt = key;
        p.rushN--;
        this.breakWall(x, y, c, n);
      }
      moveFree(p, c * v, n * v, t / steps, this.grid, CFG.PLAYER_R);
    }
  }

  /** How far a pistol bullet flies. */
  shotDist(h, dx, dy) {
    if (this.xrayT > 0) return pierceRay(this.grid, h.x, h.y, dx, dy, CFG.SHOT_RANGE, HUNTER_SKILLS.gun.pierce);
    return castRay(this.grid, h.x, h.y, dx, dy, CFG.SHOT_RANGE);
  }

  /** Can h hit r through a wall right now? */
  pierces(h, r) {
    if (this.xrayT <= 0) return false;
    const dx = r.x - h.x, dy = r.y - h.y, d = Math.hypot(dx, dy) || 1e-6;
    return this.shotDist(h, dx / d, dy / d) >= Math.min(d, CFG.SHOT_RANGE);
  }

  /* ---------- attacks ---------- */

  canAttack() {
    return this.ammo > 0 && this.fireCD <= 0 && this.t >= CFG.HUNTER_FREEZE && this.endTimer < 0 && !(this.axe && this.axe.state !== 'hand');
  }

  /** One use of the current weapon along h.theta. Bots pass their target (only the pistol needs it). */
  attack(h, pitch, target = null) {
    if (!this.canAttack()) return false;
    const w = this.weapon;
    this.fireCD = h.human ? w.cd : w.botCd ?? w.cd;
    if (w.ammo) this.ammo--;
    if (w.kind === 'melee') this.swing(h);
    else if (w.kind === 'blast') this.blast(h, pitch);
    else if (w.kind === 'throw') this.throwAxe(h, pitch);
    else if (h.human) this.aimedShot(h, pitch);
    else this.botShot(h, target);
    return true;
  }

  /** Pistol shot of a person: what it hits and where it ends. */
  aimShot(me, pitch) {
    const dx = Math.cos(me.theta), dy = Math.sin(me.theta), tanP = Math.tan(pitch);
    let hit = null, hs = this.shotDist(me, dx, dy);
    for (const r of this.runnersAlive()) {
      if (r.hidden) continue;
      const rx = r.x - me.x, ry = r.y - me.y, along = rx * dx + ry * dy;
      if (along <= 0 || along >= hs) continue;
      if (Math.abs(rx * dy - ry * dx) > CFG.HIT_R) continue;
      const h = CFG.EYE_H + tanP * along * CFG.TILE; // bullet height (m) when it passes the target
      if (h < 0 || h > CFG.BODY_H + 0.15) continue;
      hit = r;
      hs = along;
    }
    return { hit, end: this.rayEnd(me, me.theta, tanP, hs, !!hit) };
  }

  aimedShot(me, pitch) {
    const { hit, end } = this.aimShot(me, pitch);
    this.emit('shot', { id: me.id, ends: [end] });
    if (hit) this.kill(me, hit);
  }

  /** Where a ray from eye height stops: at distance s (tiles), or earlier on the floor. */
  rayEnd(p, theta, tanP, s, hit = false) {
    let h = CFG.EYE_H + tanP * s * CFG.TILE;
    if (!hit && h < 0) { s = CFG.EYE_H / (-tanP * CFG.TILE); h = 0; }
    else if (!hit && h > CFG.WALL_H) { s = CFG.SHOT_RANGE; h = CFG.EYE_H + tanP * s * CFG.TILE; }
    return { x: p.x + Math.cos(theta) * s, y: p.y + Math.sin(theta) * s, h };
  }

  botShot(b, target) {
    const d = Math.hypot(target.x - b.x, target.y - b.y);
    const chance = Math.max(0.3, Math.min(0.9, 0.95 - 0.045 * d)) * (target.human ? 0.85 : 1) * (this.sees(b.x, b.y, target.x, target.y) ? 1 : 0.7);
    const hit = Math.random() < 1 - (1 - chance) * DIFFS[this.diff].err;
    let to;
    if (hit) to = { x: target.x, y: target.y, h: 1.1 };
    else {
      const side = (Math.random() < 0.5 ? -1 : 1) * (0.5 + Math.random() * 0.6);
      const ang = Math.atan2(target.y - b.y, target.x - b.x) + Math.atan2(side, Math.max(d, 1));
      const dist = castRay(this.grid, b.x, b.y, Math.cos(ang), Math.sin(ang), CFG.SHOT_RANGE + 6);
      to = { x: b.x + Math.cos(ang) * dist, y: b.y + Math.sin(ang) * dist, h: 0.6 + Math.random() * 1.2 };
    }
    this.emit('shot', { id: b.id, ends: [to] });
    if (hit) this.kill(b, target);
  }

  /** Knife: the nearest runner in front, within arm's reach. */
  meleeTarget(h) {
    const w = this.weapon;
    let best = null, bd = w.reach;
    for (const r of this.runnersAlive()) {
      const d = Math.hypot(r.x - h.x, r.y - h.y);
      if (d > bd || r.hidden) continue;
      if (d > 0.15 && Math.abs(angleDiff(h.theta, Math.atan2(r.y - h.y, r.x - h.x))) > w.arcR) continue;
      if (!hasLOS(this.grid, h.x, h.y, r.x, r.y)) continue;
      best = r;
      bd = d;
    }
    return best;
  }

  swing(h) {
    const w = this.weapon, hit = this.meleeTarget(h);
    this.slowT = hit ? w.hitT : w.missT;
    this.slowK = hit ? w.hitSlow : w.missSlow;
    this.emit('swing', { id: h.id, hit: !!hit });
    if (hit) this.kill(h, hit);
  }

  /** Shotgun: everyone inside the cone, within range and not behind a wall. */
  blastTargets(h, pitch) {
    const w = this.weapon, tanP = Math.tan(pitch), dx = Math.cos(h.theta), dy = Math.sin(h.theta);
    return this.runnersAlive().filter((r) => {
      const rx = r.x - h.x, ry = r.y - h.y, along = rx * dx + ry * dy;
      if (r.hidden || along <= 0 || Math.hypot(rx, ry) > w.reach) return false;
      const spread = along * w.tanSpread;
      if (Math.abs(rx * dy - ry * dx) > CFG.HIT_R + spread) return false;
      const y = CFG.EYE_H + tanP * along * CFG.TILE, sm = spread * CFG.TILE;
      return y + sm >= 0 && y - sm <= CFG.BODY_H && hasLOS(this.grid, h.x, h.y, r.x, r.y);
    });
  }

  /** Where the pellets land (looks only). */
  blastEnds(h, pitch) {
    const w = this.weapon, ends = [];
    for (let i = 0; i < 9; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * Math.atan(w.tanSpread);
      const th = h.theta + Math.cos(a) * r;
      const s = castRay(this.grid, h.x, h.y, Math.cos(th), Math.sin(th), w.reach);
      ends.push(this.rayEnd(h, th, Math.tan(pitch + Math.sin(a) * r), s, true));
    }
    return ends;
  }

  blast(h, pitch) {
    const hits = this.blastTargets(h, pitch);
    this.emit('blast', { id: h.id, ends: this.blastEnds(h, pitch) });
    for (const r of hits) this.kill(h, r);
  }

  throwAxe(h, pitch) {
    const w = this.weapon;
    this.axe = {
      state: 'fly', x: h.x, y: h.y, h: 1.5, theta: h.theta,
      vx: (Math.cos(h.theta) * w.flySpeed) / CFG.TILE, vy: (Math.sin(h.theta) * w.flySpeed) / CFG.TILE,
      vh: Math.max(-2, Math.min(1, Math.tan(pitch))) * w.flySpeed,
    };
    this.emit('throw', { id: h.id });
  }

  updateAxe(dt) {
    const a = this.axe, w = this.weapon, h = this.hunter;
    if (a.state === 'ground') {
      if (Math.hypot(a.x - h.x, a.y - h.y) <= w.pickR) {
        a.state = 'hand';
        this.fireCD = w.cd;
        this.emit('grab', { id: h.id });
      }
    } else if (a.state === 'fly') {
      const n = Math.max(1, Math.ceil((w.flySpeed * dt) / 0.3)), s = dt / n;
      for (let i = 0; i < n && a.state === 'fly'; i++) {
        const ox = a.x, oy = a.y;
        a.x += a.vx * s;
        a.y += a.vy * s;
        a.h += a.vh * s;
        a.vh -= w.gravity * s;
        const tx = Math.floor(a.x), ty = Math.floor(a.y);
        if (a.smash > 0 && this.breakable(tx, ty)) {
          a.smash--;
          this.breakWall(tx, ty, Math.cos(a.theta), Math.sin(a.theta));
        }
        if (this.grid.isWall(tx, ty)) { a.x = ox; a.y = oy; this.landAxe(); break; }
        if (this.endTimer < 0 && a.h < CFG.BODY_H + 0.3) {
          const hit = this.runnersAlive().find((r) => Math.hypot(r.x - a.x, r.y - a.y) <= w.hitR);
          if (hit) { this.kill(h, hit); this.landAxe(); break; }
        }
        if (a.h <= 0) this.landAxe();
      }
    }
  }

  landAxe() {
    const a = this.axe;
    a.state = 'ground';
    a.h = 0;
    resolveCircle(a, this.grid, 0.12);
    this.emit('land', { x: a.x, y: a.y });
  }

  kill(killer, victim) {
    if (!victim.alive) return;
    if (victim.shieldT > 0) { // the shield takes the hit and breaks
      victim.shieldT = 0;
      this.emit('block', { id: victim.id, x: victim.x, y: victim.y });
      return;
    }
    victim.alive = false;
    victim.deathT = this.t;
    killer.kills++;
    killer.stats.kills++;
    killer.stats.hits++;
    this.emit('kill', { k: killer.id, v: victim.id, n: killer.kills, x: victim.x, y: victim.y });
  }

  /* ---------- results ---------- */

  endRound() {
    const h = this.hunter, runners = this.players.filter((p) => p.role === 'runner');
    const dead = runners.filter((r) => !r.alive).length;
    h.roundPts = h.kills * CFG.SCORE_KILL + (dead === runners.length ? CFG.SCORE_ACE : 0);
    for (const r of runners) r.roundPts = r.alive ? CFG.SCORE_SURVIVE : Math.floor(r.deathT);
    for (const p of this.players) {
      p.score += p.roundPts;
      if (p === h) p.stats.hunts++;
      else { p.stats.runs++; if (p.alive) p.stats.survived++; }
    }
    this.done++;
    this.state = 'results';
    this.t = 0;
    this.emit('end', { reason: this.endReason });
  }
}
