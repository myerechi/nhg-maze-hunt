// The game in an online room. The server (server/room.js) runs the round; this side sends what the player
// does, shows their own movement at once by running the same movement code, and shows everyone else a
// tenth of a second late, blending between the positions the server sent.
import { CFG } from './config.js';
import { Game } from './game.js';
import { gridFromText } from './maze.js';
import { SHAPES } from './shapes.js';
import { WEAPONS } from './weapons.js';
import { SKILLS, SKILL_IDS } from './skills.js';
import { SEATS } from './rules.js';
import { angleDiff, thetaFromYaw } from './movement.js';
import { yawFromTheta } from './world.js';
import { PROTO, SERVER, STEP, phaseId, cleanName } from './proto.js';

const LAG = 100;          // ms everyone else is shown in the past
const SEND = 50;          // ms between messages to the server
const RETRY = [0, 1000, 2000, 4000, 4000, 8000]; // ms before each attempt to reconnect
const AXE = ['hand', 'fly', 'ground'];
const r4 = (v) => Math.round(v * 1e4) / 1e4;

/** Where the room server is, or null when this page is hosted without one. */
export async function findServer() {
  if (window.claude) return null; // artifact pages cannot open connections
  const own = /^(localhost$|127\.|192\.168\.|10\.|172\.)/.test(location.hostname); // served by tools/serve.mjs, rooms included
  for (const base of [own && location.origin, SERVER]) {
    if (!base) continue;
    try {
      const r = await fetch(`${base}/online`, { cache: 'no-store' });
      if (r.ok && (await r.json()).rooms) return `${base.replace(/^http/, 'ws')}/ws`;
    } catch { /* no server there */ }
  }
  return null;
}

/** Identifies this tab to the server, so that a reload or a dropped connection gets its seat back. */
function token() {
  let t = null;
  try { t = sessionStorage.getItem('nhg-seat'); } catch { /* storage blocked */ }
  t ||= Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  try { sessionStorage.setItem('nhg-seat', t); } catch { /* gone after a reload then */ }
  return t;
}

/** Connection that comes back by itself. on = { message(msg), down(), gone(text) }. */
export class Link {
  constructor(url, room, name, on) {
    Object.assign(this, { url, room, name, on, tries: 0, done: false, token: token() });
    this.beat = setInterval(() => this.send({ m: 'ping' }), 15000);
    this.open();
  }

  open() {
    const ws = (this.ws = new WebSocket(`${this.url}?room=${this.room}`));
    ws.onopen = () => ws.send(JSON.stringify({ m: 'hi', v: PROTO, token: this.token, name: this.name }));
    ws.onmessage = (e) => {
      if (ws !== this.ws || this.done) return;
      const msg = JSON.parse(e.data);
      if (msg.m === 'err') { this.close(); this.on.gone(msg.text); return; }
      if (msg.m === 'room') { this.tries = 0; this.room = msg.code; }
      this.on.message(msg);
    };
    ws.onclose = () => {
      if (ws !== this.ws || this.done) return;
      if (this.room === 'new' || this.tries >= RETRY.length) { this.close(); this.on.gone('서버에 연결할 수 없음'); return; }
      this.on.down();
      this.timer = setTimeout(() => this.open(), RETRY[this.tries++]);
    };
  }

  send(msg) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(msg)); }

  close() {
    this.done = true;
    clearInterval(this.beat);
    clearTimeout(this.timer);
    this.ws.close();
  }
}

export class OnlineGame extends Game {
  /** onLeave(text): the player is out of the room again; text says why, if it was not their wish. */
  constructor(world, hud, input, sfx, { url, room, name, onLeave }) {
    super(world, hud, input, sfx, null);
    this.onLeave = onLeave;
    this.refusals = 0;
    this.link = new Link(url, room, name, {
      message: (m) => this[`got_${m.m}`]?.(m),
      down: () => { this.offline = true; this.hud.lockHint('연결 끊김, 다시 연결 중…'); if (this.state === 'menu') this.hud.lobbyNote('연결 끊김, 다시 연결 중…'); },
      gone: (text) => this.leave(text),
    });
  }

  begin() {
    this.useSettings();
    this.setupRound(); // something to look at behind the lobby
    this.clearNet();
    this.item = null;
    this.state = 'menu';
    this.world.camMode = 'menu';
    this.input.setLook(false);
    this.input.setPlay(false);
    this.hud.show(false);
    this.hud.connecting(() => this.leave());
  }

  clearNet() {
    this.snaps = [];
    this.pending = [];     // commands the server has not confirmed yet
    this.outbox = [];
    this.seq = this.seq || 0;
    this.acc = 0;
    this.sentAt = 0;
    this.off = null;       // this clock minus the server's, at the quickest delivery seen
    this.sim = { x: 0, y: 0, dir: -1, theta: 0 }; // own position as far as commands go
    this.was = { x: 0, y: 0 };                    // ... one command earlier
    this.err = { x: 0, y: 0 };                    // correction still being smoothed out
    this.near = 99;
    this.fireSeq = 0;      // own attack shown already, server not heard from yet
    this.shown = 0;
    this.skillSeq = 0;     // ... and the same for the hunter's skill
    this.shownSkill = 0;
    this.guess = new Map(); // walls broken on this side already: tile -> when
  }

  snapshot() { return { match: null }; }
  cornerText() { return `방 ${this.room?.code ?? ''}`; }
  nearest() { return this.near; }
  seesItem() { return !!this.item; }

  leave(text) {
    if (this.left) return;
    this.left = true;
    this.link?.close();
    this.input.setLook(false);
    this.input.setPlay(false);
    this.sfx.pause(false);
    this.hud.lockHint(null);
    this.hud.clearFeed();
    this.onLeave(text);
  }

  lockRefused() { this.leave('이 창은 마우스 고정을 막아서 온라인 대전을 할 수 없음. 크롬이나 엣지에서 열기.'); }

  /* ---------- lobby ---------- */

  got_room(m) {
    m.names = m.names.map((n, i) => cleanName(n) || SEATS[i].name);
    const before = this.room;
    this.room = m;
    this.offline = false;
    this.takeSeat(m.you);
    if (before?.playing && m.playing) { // someone came or went during the match
      m.seats.forEach((s, i) => {
        const o = before.seats[i];
        if (i === m.you || !!s?.on === !!o?.on) return;
        this.hud.feed(`<b style="color:${SEATS[i].css}">${m.names[i]}</b> ${s?.on ? '들어옴' : '나감, 봇이 대신함'}`);
      });
    }
    if (!m.playing && this.state !== 'final') this.showLobby();
  }

  takeSeat(i) {
    this.players.forEach((p, j) => { p.human = j === i; p.name = j === i ? '나' : this.room.names[j]; });
    if (this.human.id === i && this.seated) return;
    this.seated = true;
    this.human = this.players[i];
    this.world.createPlayers(this.players);
  }

  showLobby() {
    if (this.state !== 'menu') {
      this.state = 'menu';
      this.spec = null;
      this.world.camMode = 'menu';
      this.input.setLook(false);
      this.input.setPlay(false);
      this.hud.show(false);
    }
    this.paused = false;
    const m = this.room;
    this.hud.lobby({
      ...m,
      link: `${location.origin}${location.pathname}#${m.code}`,
      onOpts: (o) => { this.sfx.click(); this.link.send({ m: 'opts', ...m.opts, ...o }); },
      onStart: () => { this.sfx.init(); this.sfx.click(); this.link.send({ m: 'start' }); },
      onLeave: () => this.leave(),
      onTouch: () => this.sfx.init(),
    });
  }

  got_final(m) {
    this.state = 'final';
    this.input.setPlay(false);
    this.players.forEach((p, i) => { p.score = m.scores[i]; });
    this.stats = m.stats;
    const rank = [...this.players].sort((a, b) => b.score - a.score);
    this.hud.final(rank, this.stats, m.rounds, () => { this.state = ''; this.showLobby(); }, () => this.leave(), ['대기실로', '나가기']);
    if (rank[0].human) this.sfx.win();
    else this.sfx.lose();
  }

  /* ---------- rounds ---------- */

  got_round(m) {
    this.clearNet();
    this.off = performance.now() - m.T;
    this.paused = false;
    this.sfx.pause(false);
    this.hud.hideOverlay();
    const fromMenu = this.state === 'menu';
    Object.assign(this, { round: m.r, rounds: m.n, weapon: WEAPONS[m.w], shape: m.shape, seed: 0, item: null, theme: undefined });
    this.grid = gridFromText(SHAPES[m.shape], m.grid);
    this.clearRound();
    this.spec = null;
    this.players.forEach((p, i) => {
      const [x, y, theta, score, alive, kills] = m.pos[i];
      Object.assign(p, { x, y, theta, score, kills, alive: !!alive, hidden: false });
    });
    Object.assign(this.sim, this.human);
    Object.assign(this.was, { x: this.human.x, y: this.human.y });
    this.showMaze();
    this.state = m.st;
    this.t = m.t;
    this.showRound();
    if (fromMenu && m.st === 'ready') this.world.tweenTo(this.world.overheadState(), 1.2, 0, 0, 'overhead');
    // Joined in the middle: catch up without the fanfare.
    this.revealed = m.revealed;
    if (m.pick) {
      this.applyPickup(m.pick);
      this.state = m.st;
      this.t = m.t;
      this.showCollapse(m.pick);
      this.world.startSwoop(this.human.x, this.human.y, this.human.theta);
      this.broken = m.broken;
      for (const [x, y] of m.broken) { this.grid2.set(x, y, 0); this.world.breakWall(x, y); }
      if (m.st === 'phase2') {
        this.grid = this.grid2;
        this.on_hunt();
        for (const p of this.players) if (!p.alive) this.world.killPlayer(p.id);
        if (!this.human.alive && !this.startSpec()) this.world.camMode = 'overhead';
      } else if (m.st === 'results') {
        this.world.camMode = 'overhead';
        this.on_end({ reason: m.reason, rows: m.rows });
      }
    } else if (m.hint) this.world.showHint(m.hint.x, m.hint.y, m.hint.r);
  }

  /** The state of the round, 30 times a second. */
  got_s(s) {
    const now = performance.now(), off = now - s.T;
    if (s.r !== this.round) return;
    this.off = this.off === null || off < this.off ? off : this.off + (off - this.off) * 0.01;
    this.snaps.push(s);
    if (this.snaps.length > 40) this.snaps.shift();
    const me = this.human;

    for (const [type, d] of s.e || []) { // changes of phase come first, the state below belongs to the new one
      if (type === 'break') { // may be on screen already
        const key = d.y * this.grid.w + d.x;
        d.known = this.guess.delete(key);
        this.grid.set(d.x, d.y, 0);
        continue;
      }
      if (type === 'pickup') this.applyPickup(d);
      else if (type === 'hunt') this.grid = this.grid2;
      else continue;
      this.pending = [];
    }
    if (this.state !== s.st) { this.state = s.st; this.t = s.t; }
    else if (Math.abs(this.t - s.t) > 0.12) this.t = s.t;

    if (s.i && !this.item) {
      this.item = { x: s.i[0], y: s.i[1] };
      this.world.placeItem(this.item.x, this.item.y, this.weapon.id);
    } else if (!s.i) this.item = null;
    s.p.forEach((q, i) => {
      const p = this.players[i];
      if (!q) return; // out of sight, so alive
      p.alive = !!(q[3] & 1);
      if (p !== me) p.shieldT = q[3] & 2 ? 1 : 0;
    });
    const [x, y, dir, theta, skill, dashT, shieldT, dazeT, rushT, rushA, rushN, rushAt] = s.me;
    Object.assign(me, { skill: SKILL_IDS[skill] ?? null, dashT, shieldT, dazeT });
    Object.assign(this.sim, { rushT, rushA, rushN, rushAt });
    for (const [key, at] of this.guess) if (now - at > 1500) { // the server never broke this one
      this.guess.delete(key);
      const wx = key % this.grid.w, wy = Math.floor(key / this.grid.w);
      this.grid.set(wx, wy, 1);
      this.world.restoreWall(wx, wy);
    }
    if (s.h && this.hunter) {
      const [ammo, fireCD, slowT, slowK, trapped, endTimer, skillCD, xrayT] = s.h;
      if (s.ack >= this.skillSeq) Object.assign(this, { skillCD, xrayT });
      Object.assign(this, { slowT, slowK, trapped: !!trapped, endTimer });
      if (s.ack >= this.fireSeq) Object.assign(this, { ammo: ammo < 0 ? Infinity : ammo, fireCD }); // else: own shot still on its way
      if (s.x) {
        this.axe ??= {};
        this.axe.state = AXE[s.x[0]];
        [this.axe.x, this.axe.y, this.axe.h, this.axe.theta] = s.x.slice(1);
      }
    }
    if (s.st === 'phase2') {
      this.pingT = s.pt;
      this.near = s.nd < 9 ? s.nd : 99;
      if (s.g) this.pings = s.g.map(([id, px, py, t]) => ({ id, x: px, y: py, t, css: this.players[id].css }));
      this.objects.portalCD = s.pc;
      if (s.o) this.gotThings(s.o);
    }
    this.reconcile(x, y, dir, theta, s.ack);
    for (const [type, d] of s.e || []) this.happened(type, d);
  }

  /** Orbs, portals, smokes and traps keep their object while they exist: the 3D models hang on them. */
  gotThings(o) {
    const keep = (old, list, make) => list.map((q) => old.find((p) => p.n === q[0]) || { n: q[0], x: q[1], y: q[2], ...make(q) });
    const cur = this.objects;
    cur.orbs = keep(cur.orbs, o.orbs, (q) => ({ kind: SKILL_IDS[q[3]] }));
    if (!cur.portals.length) cur.portals = o.portals.map(([x, y]) => ({ x, y }));
    cur.smokes = keep(cur.smokes, o.smokes, (q) => ({ r: SKILLS.smoke.r, end: q[3], t: q[3] - this.t }));
    cur.traps = keep(cur.traps, o.traps, () => ({ r: 0.9, arm: 0 }));
  }

  happened(type, d) {
    const mine = d.id === this.human.id;
    if (type === 'step') { this.sfx.step(this.ear(d.ear), d.heavy); return; }
    if (mine && this.shown > 0 && (type === 'shot' || type === 'blast' || type === 'swing' || type === 'throw')) { this.shown--; return; } // shown when clicked
    if (type === 'break' && d.known) return;
    if (mine && type === 'hskill' && this.shownSkill > 0) { this.shownSkill--; return; }
    if (type === 'end') {
      this.players.forEach((p, i) => { [p.alive, p.kills, p.deathT, p.roundPts, p.score] = d.rows[i]; p.alive = !!p.alive; });
      this.done = this.round;
      if (this.paused) { this.paused = false; this.input.setPlay(true); }
    }
    if (type === 'kill') { this.players[d.v].alive = false; this.players[d.k].kills = d.n; }
    if (type === 'portal' && mine) { this.pending = []; this.err = { x: 0, y: 0 }; }
    if (type === 'hunt') this.syncOthers(true);
    this.emit(type, d);
    if (type === 'hunt') this.sim.theta = this.human.theta;
  }

  on_end(d) {
    if (d.rows) {
      this.players.forEach((p, i) => { [p.alive, p.kills, p.deathT, p.roundPts, p.score] = d.rows[i]; p.alive = !!p.alive; });
      this.done = this.round;
    }
    super.on_end(d);
    this.hud.autoNext(); // the server goes on for everyone at once
  }

  /* ---------- own movement ---------- */

  /** Take the server's word for where I am, then redo what it has not seen yet. */
  reconcile(x, y, dir, theta, ack) {
    const s = this.sim, id = phaseId(this.round, this.state);
    const bx = s.x, by = s.y;
    this.pending = this.pending.filter((c) => c[0] > ack);
    s.x = x;
    s.y = y;
    s.dir = dir;
    if (this.state !== 'phase2') s.theta = theta;
    if (this.human.alive) for (const c of this.pending) if (c[1] === id) this.applyCommand(c);
    const dx = bx - s.x, dy = by - s.y;
    this.was.x -= dx;
    this.was.y -= dy;
    if (Math.hypot(dx, dy) > 0.8) this.err = { x: 0, y: 0 }; // portal, or far off: no smoothing
    else { this.err.x += dx; this.err.y += dy; }
  }

  applyCommand(c) {
    const s = this.sim, me = this.human;
    if (this.state === 'phase1') this.walk1(s, c[2], STEP);
    else if (this.state === 'phase2') {
      Object.assign(s, { role: me.role, dashT: me.dashT, dazeT: me.dazeT, theta: thetaFromYaw(c[4]) });
      if (c[6] & 2 && me.role === 'hunter' && this.hunterSkill.id === 'rush') this.startRush(s);
      this.walk2(s, c[2], c[3], STEP);
    }
  }

  /** A wall this side has broken already still counts, or a replayed charge would get through more walls. */
  inTheWay(x, y) { return this.breakable(x, y) || this.guess.has(y * this.grid.w + x); }

  breakWall(x, y, dx, dy) {
    if (!super.breakWall(x, y, dx, dy)) return false;
    this.guess.set(y * this.grid.w + x, performance.now());
    return true;
  }

  /** Shows the own skill at once. */
  skillNow() {
    const me = this.human, s = this.hunterSkill;
    if (!this.skillReady() || (s.id === 'breach' && !this.wallAhead(me, s.reach))) { this.sfx.empty(); return false; }
    this.skillCD = s.cd;
    this.skillSeq = Infinity; // until its command has a number
    if (s.id === 'xray') this.xrayT = s.time;
    this.on_hskill({ id: me.id, kind: s.id, x: me.x, y: me.y });
    this.shownSkill++;
    return true;
  }

  /** Turns keys into commands of a fixed length, so that the server can redo them exactly. */
  drive(dt) {
    const me = this.human, hunt = this.state === 'phase2';
    if ((this.state !== 'phase1' && !hunt) || !me.alive) { this.flush(); return; }
    const still = this.paused || this.input.waiting();
    let fire = hunt && !still && this.mouse[2] ? 1 : 0;
    if (fire && me.role === 'hunter') fire = this.fireNow() ? 1 : 0;
    if (hunt && !still && this.mouse[3]) fire |= me.role !== 'hunter' ? 1 : this.skillNow() ? 2 : 0;
    this.fireNext |= fire;
    this.acc = Math.min(0.25, this.acc + dt);
    while (this.acc >= STEP) {
      this.acc -= STEP;
      const [a, b] = still ? [hunt ? 0 : -1, 0] : hunt ? this.walkKeys() : [this.input.p1Dir(), 0];
      const c = [++this.seq, phaseId(this.round, this.state), a, b, r4(me.yaw), r4(me.pitch), this.fireNext || 0, Math.round(this.seenAt())];
      if (this.fireNext & 1 && me.role === 'hunter') this.fireSeq = this.seq;
      if (this.fireNext & 2) this.skillSeq = this.seq;
      this.fireNext = 0;
      Object.assign(this.was, { x: this.sim.x, y: this.sim.y });
      this.applyCommand(c);
      this.pending.push(c);
      this.outbox.push(c);
    }
    if (this.pending.length > 120) this.pending.splice(0, this.pending.length - 120); // no answer for 2 s
    this.flush();
    const k = this.acc / STEP, fade = Math.exp(-dt * 14), s = this.sim;
    this.err.x *= fade;
    this.err.y *= fade;
    me.x = this.was.x + (s.x - this.was.x) * k + this.err.x;
    me.y = this.was.y + (s.y - this.was.y) * k + this.err.y;
    if (!hunt) { me.theta = s.theta; me.dir = s.dir; }
  }

  flush() {
    const now = performance.now(), urgent = this.outbox.some((c) => c[6]);
    if (!this.outbox.length || (now - this.sentAt < SEND && !urgent)) return;
    this.sentAt = now;
    if (!this.offline) this.link.send({ m: 'c', a: this.outbox.slice(-45) });
    this.outbox = [];
  }

  /** Shows the own attack at once; whether it hits is for the server to say. */
  fireNow() {
    if (!this.canAttack()) {
      if (this.axe && this.axe.state !== 'hand') this.sfx.empty();
      return false;
    }
    const me = this.human, w = this.weapon, id = me.id;
    this.fireCD = w.cd;
    this.fireSeq = Infinity; // until its command has a number
    if (w.ammo) this.ammo--;
    if (w.kind === 'melee') this.on_swing({ id, hit: !!this.meleeTarget(me) });
    else if (w.kind === 'blast') this.on_blast({ id, ends: this.blastEnds(me, me.pitch) });
    else if (w.kind === 'throw') this.on_throw({ id });
    else this.on_shot({ id, ends: [this.aimShot(me, me.pitch).end] });
    this.shown++;
    return true;
  }

  /* ---------- everyone else ---------- */

  /** Server time of the picture on screen. */
  seenAt() { return performance.now() - (this.off ?? 0) - LAG; }

  syncOthers(snap = false) {
    const list = this.snaps, at = this.seenAt();
    if (!list.length) return;
    let i = list.length - 1;
    while (i > 0 && list[i].T > at) i--;
    const a = list[snap ? list.length - 1 : i], b = snap ? undefined : list[i + 1], k = b ? Math.max(0, Math.min(1, (at - a.T) / (b.T - a.T))) : 0;
    this.players.forEach((p, j) => {
      if (p === this.human) { p.hidden = false; return; }
      const u = a.p[j], v = b ? b.p[j] : u;
      p.hidden = !u && !v;
      if (p.hidden) return;
      const from = u || v, to = v || u, jump = Math.hypot(to[0] - from[0], to[1] - from[1]) > 1.2;
      p.x = jump ? to[0] : from[0] + (to[0] - from[0]) * k;
      p.y = jump ? to[1] : from[1] + (to[1] - from[1]) * k;
      p.theta = from[2] + angleDiff(from[2], to[2]) * k;
    });
    const x = a.x, y = b?.x;
    if (this.axe && x && y && x[0] === 1 && y[0] === 1) {
      Object.assign(this.axe, { state: 'fly', x: x[1] + (y[1] - x[1]) * k, y: x[2] + (y[2] - x[2]) * k, h: x[3] + (y[3] - x[3]) * k });
    }
  }

  /* ---------- frame ---------- */

  frame(dt) {
    if (this.left) return;
    if (this.state === 'menu') this.updateMenu(dt);
    else if (this.state !== 'final') {
      if (this.input.waiting()) {
        if (!this.refusals) this.input.tryLock(); // after a refusal only a click tries again (see Input)
        if (this.input.refused) { // e.g. the window was not in front yet
          if (++this.refusals > 3) { this.lockRefused(); return; }
          this.input.refused = false;
        }
      } else this.refusals = 0;
      this.t += dt;
      for (const key of ['fireCD', 'slowT', 'pingT', 'skillCD', 'xrayT']) if (this[key] > 0) this[key] -= dt;
      const me = this.human;
      for (const key of ['dashT', 'shieldT', 'dazeT']) if (me[key] > 0) me[key] = Math.max(0, me[key] - dt);
      for (const s of this.objects.smokes) s.t = Math.max(0.01, s.end - this.t);
      this.readMouse(dt);
      if (this.paused) this.mouse = [0, 0, false, false];
      this.syncOthers();
      this.drive(dt);
      this.updateView(dt);
    }
    this.updateSound(dt);
    this.world.render(dt, this);
    this.updateHud();
    if (this.state === 'menu' || this.state === 'final') return;
    if (this.offline) this.hud.lockHint('연결 끊김, 다시 연결 중…');
    else if (!this.paused && this.input.waiting()) this.hud.lockHint('화면을 클릭하거나 이동 키를 누르면 마우스가 고정됨');
  }

  viewResults() {
    this.hud.countdown(Math.max(0, Math.ceil(CFG.RESULTS_TIME - this.t)));
    this.input.consumeFire();
  }

  /** Others keep playing, so this only frees the mouse. */
  pause() {
    if (this.paused || !['ready', 'phase1', 'transition', 'phase2'].includes(this.state)) return;
    this.paused = true;
    this.input.setPlay(false);
    this.hud.pause({
      online: true,
      round: `라운드 ${this.round}/${this.rounds} · 게임은 계속 진행 중`,
      onResume: () => this.unpause(),
      onQuit: () => this.leave(),
      onChange: (id) => this.volumeChanged(id),
    });
  }

  unpause() {
    if (!this.paused) return;
    this.paused = false;
    this.hud.hideOverlay();
    this.input.consumeFire();
    this.input.setPlay(true);
  }
}
