// One online room: four seats, a lobby and the match. The server decides everything; browsers only send
// what their player wants to do and get back what that player is allowed to know.
// No sockets or timers in here, so any host can run it: call join / message / leave for connections
// ({ send(text), close() }) and tick(ms) about 30 times a second while `playing` is true.
import { CFG } from '../prototype-web/src/config.js';
import { Rules, SEATS, newStats } from '../prototype-web/src/rules.js';
import { gridText } from '../prototype-web/src/maze.js';
import { canSee, hasLOS } from '../prototype-web/src/vision.js';
import { thetaFromYaw } from '../prototype-web/src/movement.js';
import { WEAPONS, makeDeck } from '../prototype-web/src/weapons.js';
import { SKILL_IDS } from '../prototype-web/src/skills.js';
import { SHAPES } from '../prototype-web/src/shapes.js';
import { DIFFS, ROUND_CHOICES } from '../prototype-web/src/settings.js';
import { PROTO, STEP, phaseId, cleanName } from '../prototype-web/src/proto.js';

const HALF = (CFG.VIEW_ANGLE * Math.PI) / 360;
const REWIND_MAX = 350;   // ms: how far back a shot may be judged for a player with a slow connection
const BURST = 0.35;       // s of movement a player may catch up on after a gap in the connection
const QUEUE_MAX = 45;     // commands kept per player
const AWAY = 8000;        // ms without commands during a round until a bot steps in
export const MSG_RATE = 80;      // messages per second a connection may send
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const r3 = (v) => Math.round(v * 1e3) / 1e3;
const r5 = (v) => Math.round(v * 1e5) / 1e5;

class Match extends Rules {
  constructor(room) {
    super();
    this.room = room;
    this.now = 0;
    this.events = [];
    this.history = []; // [{ now, pos: [x, y] per player }], for judging shots at what the shooter saw
    const o = room.opts;
    this.rounds = o.rounds;
    this.mode = o.mode;
    this.shapeMode = o.shape;
    this.diff = o.diff;
    this.deck = makeDeck(o.mode, o.rounds);
  }

  emit(type, d) { this.events.push([type, d]); }

  drivePeople(dt) {
    const id = phaseId(this.round, this.state);
    for (const seat of this.room.seats) {
      if (!seat) continue;
      const p = this.players[seat.i];
      seat.budget = Math.min(BURST, seat.budget + dt);
      while (seat.queue.length && seat.budget > STEP * 0.99) {
        const c = seat.queue.shift();
        seat.ack = c[0];
        seat.budget -= STEP;
        if (c[1] !== id || !p.human) continue;
        if (this.state === 'phase1') this.walk1(p, c[2], STEP);
        else if (p.alive) {
          p.yaw = c[4];
          p.pitch = c[5];
          p.theta = thetaFromYaw(p.yaw);
          this.walk2(p, c[2], c[3], STEP);
          if (c[6] & 2) this.actSkill(p);
          if (c[6] & 1) this.asSeen(p, c[7], () => this.act(p));
        }
      }
    }
  }

  /** Runs fn with everyone else where they were on p's screen at server time `at`. */
  asSeen(p, at, fn) {
    const h = this.history, t = clamp(at, this.now - REWIND_MAX, this.now);
    let i = h.length - 1;
    while (i > 0 && h[i].now > t) i--;
    const a = h[i], b = h[i + 1];
    if (!a || p.role !== 'hunter') { fn(); return; }
    const k = b ? clamp((t - a.now) / (b.now - a.now), 0, 1) : 0;
    const real = this.players.map((q) => [q.x, q.y]);
    this.players.forEach((q, j) => {
      if (q === p) return;
      const [ax, ay] = a.pos[j], [bx, by] = b ? b.pos[j] : a.pos[j];
      const jump = Math.hypot(bx - ax, by - ay) > 1.2; // a portal trip is not a slide across the map
      q.x = jump ? bx : ax + (bx - ax) * k;
      q.y = jump ? by : ay + (by - ay) * k;
    });
    fn();
    this.players.forEach((q, j) => { if (q !== p) [q.x, q.y] = real[j]; });
  }

  remember() {
    this.history.push({ now: this.now, pos: this.players.map((p) => [p.x, p.y]) });
    if (this.history.length > 20) this.history.shift();
  }

  /** May v's screen show where o is? Generous around corners, so nobody pops into view late. */
  shows(v, o) {
    if (v === o || this.state !== 'phase2' || !v.alive || !o.alive) return true;
    if (v.role === 'hunter' && this.xrayT > 0) return true;
    const d = Math.hypot(v.x - o.x, v.y - o.y);
    if (d < 1.5 || (o.role === 'hunter' && d < 4.2)) return true; // survivors get an arrow to a hunter this close
    const g = this.grid, ahead = 0.25, R = 0.3;
    const from = [[v.x, v.y], [v.x + (v.vx || 0) * ahead, v.y + (v.vy || 0) * ahead]];
    const to = [[o.x, o.y], [o.x + (o.vx || 0) * ahead, o.y + (o.vy || 0) * ahead], [o.x + R, o.y], [o.x - R, o.y], [o.x, o.y + R], [o.x, o.y - R]];
    return from.some(([ax, ay]) => !g.isWall(Math.floor(ax), Math.floor(ay)) && to.some(([bx, by]) => !g.isWall(Math.floor(bx), Math.floor(by)) && hasLOS(g, ax, ay, bx, by)));
  }

  /** A sound from someone out of sight: how loud and roughly from where, but no position. */
  ear(v, x, y) {
    const dx = x - v.x, dy = y - v.y, m = !hasLOS(this.grid, v.x, v.y, x, y);
    return { v: r3(Math.max(0.05, 1 - Math.hypot(dx, dy) / 18) ** 1.4 * (m ? 0.75 : 1)), a: r3((Math.round((Math.atan2(dy, dx) / Math.PI) * 6) * Math.PI) / 6), m: m ? 1 : 0 };
  }

  /** Footsteps of players someone cannot see. Everyone in sight is heard by the browser itself. */
  steps(v) {
    const out = [];
    for (const p of this.players) if (p.stepped && p !== v && !this.shows(v, p)) {
      const e = this.ear(v, p.x, p.y);
      e.v = r3(e.v * (p.role === 'hunter' ? 1 : 0.6));
      if (e.v > 0.13) out.push(['step', { ear: e, heavy: p.role === 'hunter' }]);
    }
    return out;
  }

  countSteps() {
    for (const p of this.players) {
      p.stepped = false;
      if (this.state !== 'phase2' || !p.alive) continue;
      const d = Math.hypot((p.vx || 0), (p.vy || 0)) * this.lastDt * CFG.TILE;
      if (d > CFG.TILE) continue;
      p.walked += d;
      if (p.walked >= 2.09) { p.walked = 0; p.stepped = true; }
    }
  }

  /** One event as player v may learn it, or null. */
  eventFor(v, [type, d]) {
    if ((type === 'orb' || type === 'grab') && d.id !== v.id) return null;
    if ((type === 'skill' || type === 'hskill') && !this.shows(v, this.players[d.id])) return [type, { id: d.id, kind: d.kind, ear: this.ear(v, d.x, d.y) }];
    return [type, d];
  }

  seesItem(p) {
    return this.state === 'phase1' && (this.revealed || canSee(this.grid, p.x, p.y, p.theta, this.item.x + 0.5, this.item.y + 0.5, HALF, CFG.VIEW_RANGE));
  }

  /** The state of the round for one player. */
  view(v, seat) {
    const hunt = this.state === 'phase2', runners = this.runnersAlive();
    const s = {
      m: 's', T: Math.round(this.now), st: this.state, r: this.round, t: r3(this.t), ack: seat.ack,
      p: this.players.map((p) => (this.shows(v, p) ? [r3(p.x), r3(p.y), r3(p.theta), (p.alive ? 1 : 0) + (p.shieldT > 0 ? 2 : 0)] : 0)),
      me: [r5(v.x), r5(v.y), v.dir, r5(v.theta), SKILL_IDS.indexOf(v.skill), r3(v.dashT), r3(v.shieldT), r3(v.dazeT), r5(v.rushT), r5(v.rushA), v.rushN, v.rushAt],
    };
    if (this.seesItem(v)) s.i = [this.item.x, this.item.y];
    if (this.hunter) {
      s.h = [Number.isFinite(this.ammo) ? this.ammo : -1, r3(this.fireCD), r3(this.slowT), r3(this.slowK), this.trapped ? 1 : 0, r3(this.endTimer), r3(this.skillCD), r3(this.xrayT)];
      if (this.axe) s.x = [{ hand: 0, fly: 1, ground: 2 }[this.axe.state], r3(this.axe.x), r3(this.axe.y), r3(this.axe.h), r3(this.axe.theta || 0)];
    }
    if (hunt) {
      const others = v.role === 'hunter' ? runners : [this.hunter];
      s.pt = r3(this.pingT);
      s.nd = r3(Math.min(9, ...others.map((p) => Math.hypot(p.x - v.x, p.y - v.y))));
      if (v.role === 'hunter') s.g = this.pings.map((m) => [m.id, r3(m.x), r3(m.y), r3(m.t)]);
      const o = this.objects;
      s.pc = r3(o.portalCD);
      const things = {
        orbs: o.orbs.map((q) => [q.n, q.x, q.y, SKILL_IDS.indexOf(q.kind)]), portals: o.portals.map((q) => [q.x, q.y]),
        smokes: o.smokes.map((q) => [q.n, r3(q.x), r3(q.y), r3(q.t + this.t)]), // time it ends, so this does not change every tick
        traps: o.traps.map((q) => [q.n, r3(q.x), r3(q.y)]),
      };
      const text = JSON.stringify([things.orbs, things.portals, things.smokes.map((q) => q[0]), things.traps]);
      if (text !== seat.things) { seat.things = text; s.o = things; }
    }
    const e = [...this.events.map((x) => this.eventFor(v, x)).filter(Boolean), ...this.steps(v)];
    if (e.length) s.e = e;
    return s;
  }

  /** Everything needed to show the current round from scratch, at its start or after (re)joining. */
  fullRound(seat) {
    const late = this.state === 'phase2' || this.state === 'transition' || this.state === 'results';
    return {
      m: 'round', r: this.round, n: this.rounds, w: this.weapon.id, shape: this.shape, grid: this.roundGrid, st: this.state, t: r3(this.t), T: Math.round(this.now),
      seat: seat.i, pos: this.players.map((p) => [r3(p.x), r3(p.y), r3(p.theta), p.score, p.alive ? 1 : 0, p.kills]),
      hint: this.hint, revealed: this.revealed, pick: late ? this.pick : null, broken: this.broken,
      rows: this.state === 'results' ? this.rows() : null, reason: this.endReason,
    };
  }

  rows() { return this.players.map((p) => [p.alive ? 1 : 0, p.kills, r3(p.deathT), p.roundPts, p.score]); }

  nextRound() {
    super.nextRound();
    this.events = [];
    this.roundGrid = gridText(this.grid);
    this.history = [];
    for (const p of this.players) p.vx = p.vy = 0;
  }
}

export class Room {
  constructor(code) {
    this.code = code;
    this.seats = [null, null, null, null]; // { i, token, name, conn, queue, ack, budget, seen, things }
    this.host = -1;
    this.opts = { rounds: 5, mode: 'mix', shape: 'mix', diff: 'normal' };
    this.match = null;
    this.last = 0;        // ms of the previous tick
    this.emptyAt = 0;     // set by the host of the room to know when to throw it away
  }

  get playing() { return !!this.match; }
  get people() { return this.seats.filter((s) => s && s.conn).length; }

  send(seat, msg) { if (seat?.conn) seat.conn.send(JSON.stringify(msg)); }
  refuse(conn, text) { conn.send(JSON.stringify({ m: 'err', text })); conn.close(); }

  /** Names as everyone sees them; free seats are bots during a match. */
  names() { return this.seats.map((s, i) => (s && (s.conn || this.match) ? s.name : SEATS[i].name)); }

  tellRoom() {
    const seats = this.seats.map((s) => (s ? { name: s.name, on: !!s.conn && !s.away } : null));
    for (const s of this.seats) this.send(s, { m: 'room', code: this.code, you: s?.i, host: this.host, seats, names: this.names(), opts: this.opts, playing: this.playing });
  }

  pickHost() {
    if (!this.seats[this.host]?.conn) this.host = this.seats.findIndex((s) => s && s.conn);
  }

  /** First message of a connection. Returns the seat or null. */
  join(conn, msg) {
    if (msg.v !== PROTO) { this.refuse(conn, '게임 버전이 다름. 새로고침 후 다시 들어오기.'); return null; }
    const token = typeof msg.token === 'string' && /^[\w-]{16,64}$/.test(msg.token) ? msg.token : null;
    if (!token) { this.refuse(conn, '잘못된 요청'); return null; }
    let seat = this.seats.find((s) => s && s.token === token);
    if (seat) {
      const old = seat.conn;
      seat.conn = null;
      old?.close(); // the same player opened the room again
    } else {
      const i = this.seats.indexOf(null);
      if (i < 0) { this.refuse(conn, '방이 꽉 참 (4명)'); return null; }
      seat = this.seats[i] = { i, token };
    }
    let name = cleanName(msg.name) || seat.name || `손님${seat.i + 1}`;
    if (this.seats.some((s) => s && s !== seat && s.name === name)) name = `${[...name].slice(0, 8).join('')}${seat.i + 1}`;
    Object.assign(seat, { name, conn, queue: [], ack: 0, budget: 0, seen: this.now ?? 0, things: '', away: false, rate: 0 });
    this.pickHost();
    this.tellRoom();
    if (this.match) {
      this.match.setHuman(this.match.players[seat.i], true);
      this.send(seat, this.match.fullRound(seat));
    }
    return seat;
  }

  leave(seat, conn) {
    if (!seat || seat.conn !== conn) return; // replaced by a newer connection
    seat.conn = null;
    if (this.match) this.match.setHuman(this.match.players[seat.i], false); // keeps the seat, a bot plays on
    else this.seats[seat.i] = null;
    this.pickHost();
    this.tellRoom();
  }

  message(seat, msg) {
    if (msg.m === 'c') this.commands(seat, msg.a);
    else if (msg.m === 'opts' && seat.i === this.host && !this.match) {
      const o = this.opts;
      if (ROUND_CHOICES.includes(msg.rounds)) o.rounds = msg.rounds;
      if (msg.mode === 'mix' || Object.hasOwn(WEAPONS, msg.mode)) o.mode = msg.mode;
      if (msg.shape === 'mix' || Object.hasOwn(SHAPES, msg.shape)) o.shape = msg.shape;
      if (Object.hasOwn(DIFFS, msg.diff)) o.diff = msg.diff;
      this.tellRoom();
    } else if (msg.m === 'start' && seat.i === this.host && !this.match) this.start();
  }

  commands(seat, list) {
    if (!this.match || !Array.isArray(list) || list.length > QUEUE_MAX) return;
    let last = seat.queue.length ? seat.queue[seat.queue.length - 1][0] : seat.ack;
    for (const c of list) {
      if (!Array.isArray(c) || c.length !== 8 || !c.every(Number.isFinite) || c[0] <= last) continue;
      last = c[0];
      const first = c[1] % 8 === 1; // phase 1: a direction, phase 2: two axes
      seat.queue.push([c[0], c[1], first ? clamp(Math.round(c[2]), -1, 3) : clamp(Math.round(c[2]), -1, 1), clamp(Math.round(c[3]), -1, 1), c[4] % (Math.PI * 200), clamp(c[5], -1.35, 1.35), c[6] & 3, c[7]]);
    }
    if (seat.queue.length > QUEUE_MAX) seat.queue.splice(0, seat.queue.length - QUEUE_MAX);
    seat.seen = this.now;
    if (seat.away) {
      seat.away = false;
      this.match.setHuman(this.match.players[seat.i], true);
      this.tellRoom();
    }
  }

  start() {
    const m = (this.match = new Match(this));
    for (const s of this.seats) if (s) { m.players[s.i].human = true; Object.assign(s, { ack: 0, queue: [], budget: 0, away: false }); }
    for (const p of m.players) p.stats = newStats();
    this.last = 0;
    this.tellRoom();
    this.nextRound();
  }

  nextRound() {
    this.match.nextRound();
    this.match.now = this.now ?? 0;
    this.match.remember();
    for (const s of this.seats) if (s) { s.things = ''; s.queue = []; s.seen = this.now ?? 0; this.send(s, this.match.fullRound(s)); }
  }

  /** Advances the match to `ms` (any steadily rising clock) and tells everyone. */
  tick(ms) {
    const m = this.match, dt = this.last ? Math.min(0.1, (ms - this.last) / 1000) : 0;
    this.last = this.now = ms;
    if (!m || !this.people || dt <= 0) return;
    m.now = ms;
    m.lastDt = dt;
    const active = m.state === 'phase1' || m.state === 'phase2';
    for (const s of this.seats) {
      if (!s) continue;
      if (!active) s.seen = ms;
      else if (s.conn && !s.away && ms - s.seen > AWAY) { // tab in the background: a bot plays on until they are back
        s.away = true;
        m.setHuman(m.players[s.i], false);
        this.tellRoom();
      }
    }
    m.update(dt);
    if (m.state !== 'phase1' && m.state !== 'phase2') for (const s of this.seats) if (s?.queue.length) { s.ack = s.queue[s.queue.length - 1][0]; s.queue = []; }
    m.remember();
    m.countSteps();
    for (const e of m.events) if (e[0] === 'end') e[1] = { ...e[1], rows: m.rows() };
    for (const s of this.seats) if (s?.conn) this.send(s, m.view(m.players[s.i], s));
    m.events = [];
    if (m.state === 'results' && m.t >= CFG.RESULTS_TIME) {
      if (m.done < m.rounds) this.nextRound();
      else this.finish();
    }
  }

  finish() {
    const m = this.match;
    for (const s of this.seats) this.send(s, { m: 'final', rounds: m.rounds, scores: m.players.map((p) => p.score), stats: s && m.players[s.i].stats });
    this.match = null;
    this.seats = this.seats.map((s) => (s?.conn ? s : null)); // seats of people who left are free again
    this.pickHost();
    this.tellRoom();
  }
}
