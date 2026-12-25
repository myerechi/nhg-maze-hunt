// Round flow: phase 1 (2D search) -> transition -> phase 2 (3D hunt) -> results, for CFG.ROUNDS rounds.
import { CFG } from './config.js';
import { makeRng } from './rng.js';
import { DIRS, generateMaze, bfs4, distFrom8, pickLayout, pickCollapse } from './maze.js';
import { SHAPES, RANDOM_SHAPES } from './shapes.js';
import { THEMES, nextTheme } from './themes.js';
import { castRay, canSee, conePoints, hasLOS } from './vision.js';
import { moveOnRails, moveFree, turnToward, resolveCircle, angleDiff } from './movement.js';
import { WEAPONS, makeDeck } from './weapons.js';
import { SKILLS, SKILL_IDS, OBJ } from './skills.js';
import { CONE_RAYS, yawFromTheta, thetaFromYaw } from './world.js';
import { settings, saveSettings, DIFFS } from './settings.js';
import { icon } from './icons.js';
import * as Bots from './bots.js';

const HALF = (CFG.VIEW_ANGLE * Math.PI) / 360;
const DIR_ANGLE = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
const PICKUP_R = 0.55;

const PLAYERS = [
  { name: '나', color: 0xff7a00, css: '#ff7a00', human: true },
  { name: '초록', color: 0x1f9d55, css: '#1f9d55', human: false },
  { name: '파랑', color: 0x1f6feb, css: '#1f6feb', human: false },
  { name: '보라', color: 0x8e44ad, css: '#8e44ad', human: false },
];

const openDir = (g, x, y) => {
  for (let d = 0; d < 4; d++) if (g.isOpen(x + DIRS[d][0], y + DIRS[d][1])) return d;
  return 0;
};
const newStats = () => ({ kills: 0, shots: 0, hits: 0, hunts: 0, runs: 0, survived: 0, skills: 0 });
const tagName = (p) => `<b style="color:${p.css}">${p.name}</b>`;

export class Game {
  constructor(world, hud, input, sfx, saved) {
    Object.assign(this, { world, hud, input, sfx });
    this.players = PLAYERS.map((d, id) => ({
      ...d, id, x: 1.5, y: 1.5, dir: -1, theta: 0, yaw: 0, pitch: 0,
      alive: true, role: null, score: 0, kills: 0, roundPts: 0, deathT: 0,
    }));
    this.human = this.players[0];
    this.bots = this.players.filter((p) => !p.human);
    this.cone = new Float32Array(CONE_RAYS * 2);
    this.state = 'menu';
    this.round = 0;
    this.done = 0;
    this.t = 0;
    this.fireCD = 0;
    this.slowT = 0;          // hunter is slowed after a knife swing
    this.slowK = 1;
    this.trapped = false;    // ... or by a trap
    this.clearObjects();
    this.axe = null;         // throwing axe: { state: 'hand' | 'fly' | 'ground', x, y, h, ... }
    this.mode = settings.mode === 'mix' || WEAPONS[settings.mode] ? settings.mode : 'mix'; // 'mix' or a weapon id
    this.paused = false;
    this.stats = newStats();
    CFG.ROUNDS = settings.rounds;
    this.deck = makeDeck(this.mode, CFG.ROUNDS);
    world.createPlayers(this.players);
    this.setupRound();
    input.onLost = () => this.pause();  // Esc, or another window took over
    input.onKey = (code) => {
      if (code === 'KeyP') {
        if (this.paused) this.unpause();
        else this.pause();
        return;
      }
      if (this.spec && !this.paused && (code === 'KeyD' || code === 'ArrowRight')) this.specStep(1);
      if (this.spec && !this.paused && (code === 'KeyA' || code === 'ArrowLeft')) this.specStep(-1);
      if (code !== 'KeyM') return;
      const muted = sfx.toggle();
      hud.banner(muted ? '소리 끔' : '소리 켬', '', 800);
    };
    this.showMenu(saved && saved.match);
  }

  /** Tiles within which runners are in danger right now (0 while the axe is out of the hunter's hand). */
  threatRange() { return this.axe && this.axe.state !== 'hand' ? 0 : this.weapon.threat; }

  hunterSpeed() { return CFG.P2_SPEED * this.weapon.speed * (this.slowT > 0 ? this.slowK : 1); }

  /** Match progress kept across page reloads by the artifact viewer. */
  snapshot() {
    if (this.state === 'menu') return { match: this.resume || null };
    if (this.state === 'final' || this.done === 0) return { match: null };
    return { match: { done: this.done, scores: this.players.map((p) => p.score), mode: this.mode, deck: this.deck, stats: this.stats } };
  }

  showMenu(saved) {
    const ok = saved && saved.done > 0 && Array.isArray(saved.deck) && saved.done < saved.deck.length && Array.isArray(saved.scores) && saved.scores.length === this.players.length;
    this.resume = ok ? saved : null;
    this.state = 'menu';
    this.paused = false;
    this.world.camMode = 'menu';
    this.input.setLook(false);
    this.input.setPlay(false);
    this.hud.show(false);
    this.hud.menu({
      resume: this.resume,
      noLock: this.input.refused,
      mode: this.mode,
      onMode: (m) => { this.mode = settings.mode = m; saveSettings(); this.sfx.click(); },
      onChange: () => this.sfx.volumes(),
      onPick: () => this.sfx.click(),
      shape: settings.shape,
      onShape: (id) => { settings.shape = id; saveSettings(); this.sfx.click(); this.setupRound(); this.world.camMode = 'menu'; },
      onNew: () => this.startMatch(null),
      onResume: () => this.startMatch(this.resume),
    });
  }

  /** Called from the start / play-again buttons, so the click can lock the mouse to the game. */
  startMatch(resume) {
    this.sfx.init();
    this.sfx.click();
    this.players.forEach((p, i) => { p.score = resume ? Number(resume.scores[i]) || 0 : 0; });
    this.done = resume ? resume.done : 0;
    if (resume) this.mode = WEAPONS[resume.mode] ? resume.mode : 'mix';
    this.stats = newStats();
    if (resume?.stats) for (const k of Object.keys(this.stats)) this.stats[k] = Number(resume.stats[k]) || 0;
    const saved = resume && Array.isArray(resume.deck) && resume.deck.every((id) => WEAPONS[id]);
    CFG.ROUNDS = saved ? resume.deck.length : settings.rounds;
    this.deck = saved ? resume.deck : makeDeck(this.mode, CFG.ROUNDS);
    const fromMenu = this.state === 'menu';
    this.resume = null;
    this.hud.hideOverlay();
    this.nextRound();
    if (fromMenu) this.world.tweenTo(this.world.overheadState(), 1.5, 0, 0, 'overhead');
  }

  /** The chosen shape, or a random one that differs from the last. */
  pickShape() {
    const pool = RANDOM_SHAPES.filter((id) => id !== this.shape);
    this.shape = SHAPES[settings.shape] ? settings.shape : pool[Math.floor(Math.random() * pool.length)];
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
    this.players.forEach((p, i) => {
      const s = spawns[i];
      Object.assign(p, { x: s.x + 0.5, y: s.y + 0.5, dir: -1, alive: true, role: null, kills: 0, roundPts: 0, deathT: 0, pitch: 0, skill: null, dashT: 0, shieldT: 0, dazeT: 0, walked: 0, lx: null, wk: -1, wd: -1 });
      p.theta = DIR_ANGLE[openDir(g, s.x, s.y)];
      if (!p.human) Bots.initBotPhase1(p, g);
    });
    Object.assign(this, { hunter: null, grid2: null, ai2: null, hint: null, hintOn: false, revealed: false, tickAt: -1, heartT: 0, ammo: 0, axe: null, slowT: 0, trapped: false, endTimer: -1, endReason: '', pings: [], pingN: 0, pingT: 0, spec: null });
    this.clearObjects();
    this.world.buildMaze(g);
    this.world.resetRound();
    this.world.placeItem(this.item.x, this.item.y, this.weapon.id);
  }

  nextRound() {
    this.round = this.done + 1;
    this.setupRound();
    this.state = 'ready';
    this.t = 0;
    this.input.setLook(false);
    this.input.setPlay(true); // the mouse stays locked until the final screen or a pause
    this.hud.show(true);
    this.hud.minimap(false);
    this.hud.crosshair(false);
    this.hud.clearFeed();
    this.hud.banner(`라운드 ${this.round} · ${this.weapon.name}`, `${this.weapon.obj} 찾아라 · 내 앞 부채꼴 안에서만 보임`, CFG.READY * 1000 + 400);
  }

  frame(dt) {
    if (this.paused) {
      this.world.render(0, this);
      return;
    }
    if (this.input.waiting()) { // never play with a loose cursor
      this.input.tryLock();
      if (this.input.refused) this.lockRefused();
      this.hud.lockHint(this.input.needsClick() ? '화면을 클릭하면 계속' : null);
      this.world.render(0, this);
      return;
    }
    if (this.fireCD > 0) this.fireCD -= dt;
    if (this.slowT > 0) this.slowT -= dt;
    else this.trapped = false;
    if (this.state === 'menu') this.updateMenu(dt);
    else if (this.state === 'ready') this.updateReady(dt);
    else if (this.state === 'phase1') this.updatePhase1(dt);
    else if (this.state === 'transition') this.updateTransition(dt);
    else if (this.state === 'phase2') this.updatePhase2(dt);
    else if (this.state === 'results') this.updateResults(dt);
    this.updateSound(dt);
    this.world.render(dt, this);
    this.updateHud();
  }

  /** This window forbids locking the mouse: back to the menu, which says what to do. */
  lockRefused() {
    const m = this.snapshot().match;
    this.setupRound();
    this.showMenu(m);
  }

  /* ---------- pause ---------- */

  pause() {
    if (this.paused || !['ready', 'phase1', 'transition', 'phase2', 'results'].includes(this.state)) return;
    this.paused = true;
    this.input.setPlay(false);
    this.sfx.pause(true);
    this.hud.pause({
      round: `라운드 ${this.round}/${CFG.ROUNDS} · ${this.weapon.name}`,
      onResume: () => this.unpause(),
      onQuit: () => {
        this.sfx.pause(false);
        const m = this.snapshot().match; // finished rounds are kept, the current one starts over
        this.setupRound();
        this.showMenu(m);
      },
      onChange: () => this.sfx.volumes(),
    });
  }

  unpause() {
    if (!this.paused) return;
    this.paused = false;
    this.sfx.pause(false);
    this.hud.hideOverlay();
    this.input.consumeFire();
    this.input.setPlay(true);
    if (this.state === 'results') this.advance();
  }

  /** Behind the menu the players stroll around the maze. */
  updateMenu(dt) {
    const g = this.grid;
    for (const p of this.players) {
      moveOnRails(p, CFG.P1_SPEED * 0.55 * dt, g, (x, y) => {
        const key = y * g.w + x;
        if (p.wk !== key) {
          p.wk = key;
          const open = [0, 1, 2, 3].filter((d) => g.isOpen(x + DIRS[d][0], y + DIRS[d][1]));
          const on = open.filter((d) => p.wd < 0 || d !== (p.wd + 2) % 4);
          p.wd = (on.length ? on : open)[Math.floor(Math.random() * (on.length || open.length))];
        }
        return p.wd;
      });
      if (p.dir >= 0) turnToward(p, DIR_ANGLE[p.dir], 10 * dt);
    }
  }

  /** 3-2-1 before the search: time to find yourself on the map. */
  updateReady(dt) {
    this.t += dt;
    const me = this.human, n = Math.ceil(((CFG.READY - this.t) / CFG.READY) * 3);
    conePoints(this.grid, me.x, me.y, me.theta, HALF, CFG.VIEW_RANGE, CONE_RAYS, this.cone);
    this.world.updateCone(me.x, me.y, this.cone, CFG.VIEW_RANGE);
    if (n !== this.tickAt) {
      this.tickAt = n;
      this.hud.big(n > 0 ? String(n) : '출발!');
      this.sfx.count(n <= 0);
    }
    if (this.t >= CFG.READY) {
      this.state = 'phase1';
      this.t = 0;
      this.tickAt = -1;
    }
  }

  /** Score, footsteps, heartbeat and the last-seconds ticking. */
  updateSound(dt) {
    const s = this.sfx, st = this.state, me = this.human, h = this.hunter;
    if (st === 'menu') return s.music('menu');
    if (st === 'results' || st === 'final') return s.music('rest');
    if (st !== 'phase2') s.music('search', st === 'phase1' ? Math.min(1, this.t / CFG.P1_REVEAL) : st === 'transition' ? 1 : 0);
    if (st === 'phase1' || st === 'phase2') {
      for (const p of this.players) {
        const d = p.lx === null || !p.alive ? 0 : Math.hypot(p.x - p.lx, p.y - p.ly) * CFG.TILE;
        p.lx = p.x;
        p.ly = p.y;
        if (d > CFG.TILE) continue; // came out of a portal
        p.walked += d;
        if (p.walked < (st === 'phase1' ? 6.4 : 2.09)) continue;
        p.walked = 0;
        if (st === 'phase1') { if (p === me) s.step({ v: 0.3, pan: 0, muffle: false }); continue; }
        const heavy = p === h && p !== me, at = this.loud(p.x, p.y);
        at.v *= p === me ? 0.7 : heavy ? 1 : 0.6;
        if (at.v > 0.13) s.step(at, heavy);
      }
    }
    if (st !== 'phase2') return undefined;
    const left = CFG.P2_TIME - this.t, others = me.role === 'hunter' ? this.runnersAlive() : [h];
    const near = Math.min(99, ...others.map((p) => Math.hypot(p.x - me.x, p.y - me.y)));
    const close = me.alive ? Math.max(0, 1 - near / 9) : 0.3;
    s.music('hunt', Math.min(1, close + (left < 10 ? 0.4 : 0)));
    if (this.endTimer < 0 && left <= 5 && left > 0 && Math.ceil(left) !== this.tickAt) {
      this.tickAt = Math.ceil(left);
      s.tick();
    }
    this.heartT -= dt;
    if (me.role === 'runner' && me.alive && near < 6 && this.heartT <= 0) {
      this.heartT = 0.42 + near * 0.11;
      s.heart(1 - near / 8);
    }
    return undefined;
  }

  /* ---------- phase 1: 2D search ---------- */

  updatePhase1(dt) {
    this.t += dt;
    const g = this.grid, me = this.human, step = CFG.P1_SPEED * dt;
    moveOnRails(me, step, g, () => this.input.p1Dir());
    for (const b of this.bots) {
      Bots.botPhase1(b, this, dt);
      moveOnRails(b, step, g, (x, y) => Bots.botChooseDir(b, g, x, y));
    }
    for (const p of this.players) if (p.dir >= 0) turnToward(p, DIR_ANGLE[p.dir], 14 * dt);

    if (!this.hintOn && this.t >= CFG.P1_HINT) {
      const a = Math.random() * Math.PI * 2, r = Math.random() * 2;
      this.hint = { x: this.item.x + 0.5 + Math.cos(a) * r, y: this.item.y + 0.5 + Math.sin(a) * r, r: CFG.HINT_RADIUS };
      this.hintOn = true;
      this.world.showHint(this.hint.x, this.hint.y, this.hint.r);
      this.hud.banner('힌트', `${this.weapon.name} 위치는 파란 원 안`, 1600);
      this.sfx.ping();
    }
    if (!this.revealed && this.t >= CFG.P1_REVEAL) {
      this.revealed = true;
      this.hud.banner('위치 공개', `이제 모두가 ${this.weapon.name} 위치를 봄`, 1600);
      this.sfx.ping();
    }

    conePoints(g, me.x, me.y, me.theta, HALF, CFG.VIEW_RANGE, CONE_RAYS, this.cone);
    this.world.updateCone(me.x, me.y, this.cone, CFG.VIEW_RANGE);
    const ix = this.item.x + 0.5, iy = this.item.y + 0.5;
    this.world.setItemVisible(this.revealed || canSee(g, me.x, me.y, me.theta, ix, iy, HALF, CFG.VIEW_RANGE));

    for (const p of this.players) {
      if (Math.hypot(p.x - ix, p.y - iy) < PICKUP_R) {
        this.pickup(p);
        return;
      }
    }
    if (this.t >= CFG.P1_MAX) {
      let best = this.players[0], bd = Infinity;
      for (const p of this.players) {
        const v = this.itemField[Math.floor(p.y) * g.w + Math.floor(p.x)];
        if (v >= 0 && v < bd) { bd = v; best = p; }
      }
      this.pickup(best);
    }
  }

  pickup(p) {
    this.hunter = p;
    for (const q of this.players) {
      q.role = q === p ? 'hunter' : 'runner';
      q.dir = -1;
    }
    this.ammo = this.weapon.ammo || Infinity;
    this.fireCD = 0;
    this.axe = this.weapon.kind === 'throw' ? { state: 'hand', x: p.x, y: p.y, h: 0 } : null;
    const ix = this.item.x + 0.5, iy = this.item.y + 0.5;
    const list = pickCollapse(this.grid, ix, iy, CFG.COLLAPSE_RATIO, CFG.COLLAPSE_FALLOFF, makeRng(this.seed ^ 0x9e3779b9));
    this.grid2 = this.grid.clone();
    for (const w of list) this.grid2.set(w.x, w.y, 0);
    const w = this.world;
    w.setItemVisible(false);
    w.hideCone();
    w.hideHint();
    w.setHunter(p.id, this.weapon.id);
    this.theme = nextTheme(this.theme);
    w.startCollapse(list, ix, iy, this.grid2, this.theme, makeRng(this.seed ^ 0x51ed27));
    w.startSwoop(this.human.x, this.human.y, this.human.theta);
    this.state = 'transition';
    this.t = 0;
    this.sfx.pickup();
    this.sfx.boom();
    const me = p === this.human;
    this.hud.banner(me ? '당신이 술래!' : `${p.name} 술래!`, me ? `${this.weapon.name} · ${this.weapon.pro}` : `${this.weapon.name} · ${this.weapon.runnerTip}`, 3000);
  }

  updateTransition(dt) {
    this.t += dt;
    this.world.updateSwoop(Math.min(1, this.t / CFG.TRANSITION));
    if (this.t >= CFG.TRANSITION) this.beginPhase2();
  }

  /* ---------- phase 2: 3D hunt ---------- */

  beginPhase2() {
    this.grid = this.grid2;
    this.state = 'phase2';
    this.t = 0;
    this.endTimer = -1;
    const me = this.human;
    me.yaw = yawFromTheta(me.theta);
    me.pitch = 0;
    this.placeObjects();
    this.ping();
    for (const b of this.bots) Bots.initBotPhase2(b);
    Bots.analyze(this);
    this.analyzeT = 0.25;
    this.world.camMode = 'fps';
    this.hud.buildMinimap(this.grid);
    this.hud.minimap(me.role === 'hunter'); // survivors have no map
    this.hud.crosshair(me.role === 'hunter');
    this.input.setLook(true); // the view follows the mouse right away, no click needed
  }

  updatePhase2(dt) {
    this.t += dt;
    const g = this.grid, me = this.human, inp = this.input;
    this.analyzeT -= dt;
    if (this.analyzeT <= 0) {
      this.analyzeT = 0.25;
      Bots.analyze(this);
    }

    this.pingT -= dt;
    if (this.pingT <= 0 && this.endTimer < 0) this.ping();
    for (const p of this.players) { p.px = p.x; p.py = p.y; }
    const [mx, my] = inp.consumeMouse();
    const fire = inp.consumeFire();
    if (me.alive) {
      const sens = CFG.MOUSE_SENS * settings.sens;
      me.yaw -= mx * sens;
      me.pitch = Math.max(-1.35, Math.min(1.35, me.pitch - my * sens));
      const turn = (inp.key('ArrowLeft') || inp.key('KeyQ') ? 1 : 0) - (inp.key('ArrowRight') || inp.key('KeyE') ? 1 : 0);
      me.yaw += turn * 2.6 * dt;
      me.theta = thetaFromYaw(me.yaw);
      const frozen = me.role === 'hunter' && this.t < CFG.HUNTER_FREEZE;
      const f = (inp.key('KeyW') || inp.key('ArrowUp') ? 1 : 0) - (inp.key('KeyS') || inp.key('ArrowDown') ? 1 : 0);
      const s = (inp.key('KeyD') ? 1 : 0) - (inp.key('KeyA') ? 1 : 0);
      if (!frozen && (f || s)) {
        const c = Math.cos(me.theta), sn = Math.sin(me.theta);
        const vx = c * f - sn * s, vy = sn * f + c * s, l = Math.hypot(vx, vy);
        const sp = me.role === 'hunter' ? this.hunterSpeed() : this.runnerSpeed(me);
        moveFree(me, (vx / l) * sp, (vy / l) * sp, dt, g, CFG.PLAYER_R);
      }
      if (fire && me.role === 'hunter') {
        if (this.attack(me, me.pitch)) this.stats.shots++;
        else if (this.axe && this.axe.state !== 'hand') this.sfx.empty();
      }
      else if (fire) this.useSkill(me);
    }
    for (const b of this.bots) {
      if (!b.alive) continue;
      if (b.role === 'hunter') Bots.botHunter(b, this, dt);
      else Bots.botRunner(b, this, dt);
    }
    if (dt > 0) for (const p of this.players) { p.vx = (p.x - p.px) / dt; p.vy = (p.y - p.py) / dt; }
    if (this.axe) this.updateAxe(dt);
    this.updateObjects(dt);
    if (this.spec) this.updateSpec(dt, mx, my, fire);

    if (this.endTimer < 0) {
      const alive = this.players.filter((p) => p.role === 'runner' && p.alive).length;
      if (alive === 0) { this.endTimer = 1.2; this.endReason = 'ace'; }
      else if (this.ammo <= 0) { this.endTimer = 1.0; this.endReason = 'ammo'; }
      else if (this.t >= CFG.P2_TIME) { this.endTimer = 0; this.endReason = 'time'; }
    } else {
      this.endTimer -= dt;
      if (this.endTimer <= 0) this.endRound();
    }
  }

  /* ---------- what the hunter gets to know ---------- */

  mark(p) { return { id: p.id, x: p.x, y: p.y, css: p.css, t: this.t }; }

  /** Marks every survivor's current position on the hunter's map. */
  ping() {
    this.pings = this.runnersAlive().map((p) => this.mark(p));
    this.pingN++;
    this.pingT = CFG.PING_EVERY;
    if (this.t === 0) return; // the start of the hunt needs no extra signal
    const me = this.human;
    if (me.role === 'hunter' || me.alive) this.sfx.ping();
    if (me.role === 'runner' && me.alive) this.hud.feed('내 위치가 술래 지도에 보임');
  }

  /* ---------- watching a survivor after being caught ---------- */

  startSpec() {
    const me = this.human, near = this.runnersAlive().sort((a, b) => Math.hypot(a.x - me.x, a.y - me.y) - Math.hypot(b.x - me.x, b.y - me.y))[0];
    if (!near) return false;
    this.spec = { p: near, t: 0, idle: 9, yaw: 0, pitch: -0.2, d: 0, gone: 0, cam: null };
    this.specLook(near);
    this.world.camMode = 'spec';
    return true;
  }

  specLook(p) {
    Object.assign(this.spec, { p, idle: 9, yaw: yawFromTheta(p.theta), pitch: -0.2, d: 0.6, gone: 0 });
  }

  specStep(dir) {
    const list = this.players.filter((p) => p.role === 'runner' && (p.alive || p === this.spec.p));
    const next = list[(list.indexOf(this.spec.p) + dir + list.length) % list.length];
    if (next === this.spec.p || !next.alive) return;
    this.specLook(next);
    this.sfx.click();
  }

  /** Third-person camera behind the watched survivor. The mouse turns it; left alone it swings back behind. */
  updateSpec(dt, mx, my, fire) {
    const s = this.spec, sens = CFG.MOUSE_SENS * settings.sens, T = CFG.TILE;
    s.t += dt;
    if (fire && s.t > 0.8) this.specStep(1);
    if (!s.p.alive) { // caught: stay a moment, then go to the next survivor
      s.gone += dt;
      if (s.gone > 1.2 && this.runnersAlive().length) this.specStep(1);
    }
    const p = s.p;
    s.idle = mx || my ? 0 : s.idle + dt;
    s.yaw -= mx * sens;
    s.pitch = Math.max(-1, Math.min(0.25, s.pitch - my * sens));
    if (s.idle > 1.5 && p.alive) {
      const k = Math.min(1, dt * 3);
      s.yaw += angleDiff(s.yaw, yawFromTheta(p.theta)) * k;
      s.pitch += (-0.2 - s.pitch) * k;
    }
    // Pull in when a wall is behind, and rise a little so the player stays in view.
    const th = thetaFromYaw(s.yaw), far = 4.4 * Math.cos(s.pitch), bx = -Math.cos(th), by = -Math.sin(th);
    const room = Math.max(0.35, castRay(this.grid, p.x, p.y, bx, by, far / T + 0.1) * T - 0.4), want = Math.min(far, room);
    s.d = want < s.d ? want : s.d + (want - s.d) * Math.min(1, dt * 5);
    const at = { x: p.x + (bx * s.d) / T, y: p.y + (by * s.d) / T };
    resolveCircle(at, this.grid, 0.25 / T);
    const h = Math.max(0.4, 1.5 - Math.sin(s.pitch) * 4.4 + (far - s.d) * 0.3);
    s.cam = { x: at.x * T, y: h, z: at.y * T, pitch: -Math.atan2(h - 1.5, Math.max(0.3, s.d)), yaw: s.yaw };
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
      if (s) o.orbs.push({ ...s, kind: kinds[i % kinds.length] });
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
    o.push({ ...this.freeSpot(4), kind: pool[Math.floor(Math.random() * pool.length)] });
  }

  updateObjects(dt) {
    const o = this.objects, h = this.hunter, me = this.human;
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
          if (p === me) this.sfx.orb();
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
      this.hud.feed(`${tagName(h)} 덫에 걸림`);
      this.sfx.snap(this.loud(h.x, h.y));
    }
  }

  teleport(p, to) {
    p.x = p.px = to.x;
    p.y = p.py = to.y;
    this.objects.portalCD = OBJ.PORTAL_CD;
    p.dazeT = OBJ.PORTAL_SLOW_T;
    this.pings = [...this.pings.filter((m) => m.id !== p.id), this.mark(p)]; // the hunter sees where they came out
    if (this.human.role === 'hunter') this.sfx.ping();
    this.hud.feed(p.human ? '포털 사용 · 위치 노출, 잠시 느려짐' : `${tagName(p)} 포털 사용${this.human.role === 'hunter' ? ' · 지도에 표시' : ''}`);
    if (p.human) {
      p.theta = DIR_ANGLE[openDir(this.grid, Math.floor(to.x), Math.floor(to.y))]; // do not come out facing a wall
      p.yaw = yawFromTheta(p.theta);
    } else p.ai2.wp = null;
    this.sfx.portal(this.loud(p.x, p.y));
    this.world.burst(p.x * CFG.TILE, 1.2, p.y * CFG.TILE, 24, OBJ.PORTAL_COLOR, 5);
  }

  useSkill(p) {
    const s = SKILLS[p.skill];
    if (!s || !p.alive || this.endTimer >= 0) return;
    p.skill = null;
    if (p === this.human) this.stats.skills++;
    if (s.id === 'dash') p.dashT = s.time;
    else if (s.id === 'shield') p.shieldT = s.time;
    else if (s.id === 'smoke') this.objects.smokes.push({ x: p.x, y: p.y, r: s.r, t: s.time });
    else this.objects.traps.push({ x: p.x, y: p.y, r: 0.9, arm: s.arm });
    this.sfx.skill(this.loud(p.x, p.y), s.id);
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
    else if (h.human) this.humanShot(h, pitch);
    else this.botShot(h, target);
    return true;
  }

  /** How the player hears a sound made at (x, y): volume, left/right, and whether a wall dulls it. */
  loud(x, y) {
    const s = this.spec; // while watching someone, hear what they hear
    const me = s ? { x: s.p.x, y: s.p.y, theta: thetaFromYaw(s.yaw) } : this.human;
    const dx = x - me.x, dy = y - me.y, d = Math.hypot(dx, dy);
    const fps = this.state === 'phase2' && (s || this.human.alive);
    if (d < 0.05) return { v: 1, pan: 0, muffle: false };
    const muffle = fps && !hasLOS(this.grid, me.x, me.y, x, y);
    return {
      v: Math.max(0.05, 1 - d / 18) ** 1.4 * (muffle ? 0.75 : 1),
      pan: fps ? Math.sin(Math.atan2(dy, dx) - me.theta) * Math.min(1, d) * 0.85 : Math.max(-0.8, Math.min(0.8, dx / 15)),
      muffle,
    };
  }

  runnersAlive() { return this.players.filter((p) => p.role === 'runner' && p.alive); }

  humanShot(me, pitch) {
    const g = this.grid;
    const dx = Math.cos(me.theta), dy = Math.sin(me.theta), tanP = Math.tan(pitch);
    const wall = castRay(g, me.x, me.y, dx, dy, CFG.SHOT_RANGE);
    let hit = null, hs = wall;
    for (const r of this.runnersAlive()) {
      const rx = r.x - me.x, ry = r.y - me.y, along = rx * dx + ry * dy;
      if (along <= 0 || along >= hs) continue;
      if (Math.abs(rx * dy - ry * dx) > CFG.HIT_R) continue;
      const h = CFG.EYE_H + tanP * along * CFG.TILE; // bullet height (m) when it passes the target
      if (h < 0 || h > CFG.BODY_H + 0.15) continue;
      hit = r;
      hs = along;
    }
    this.world.humanShot([this.rayEnd(me, me.theta, tanP, hs, !!hit)]);
    this.sfx.shot();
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
    const chance = Math.max(0.3, Math.min(0.9, 0.95 - 0.045 * d)) * (target.human ? 0.85 : 1);
    const hit = Math.random() < 1 - (1 - chance) * DIFFS[settings.diff].err;
    let to;
    if (hit) to = { x: target.x, y: target.y, h: 1.1 };
    else {
      const side = (Math.random() < 0.5 ? -1 : 1) * (0.5 + Math.random() * 0.6);
      const ang = Math.atan2(target.y - b.y, target.x - b.x) + Math.atan2(side, Math.max(d, 1));
      const dist = castRay(this.grid, b.x, b.y, Math.cos(ang), Math.sin(ang), CFG.SHOT_RANGE + 6);
      to = { x: b.x + Math.cos(ang) * dist, y: b.y + Math.sin(ang) * dist, h: 0.6 + Math.random() * 1.2 };
    }
    this.world.shotLogic(this.muzzle(b), [to], 0xe4002b);
    this.sfx.shot(this.loud(b.x, b.y));
    if (hit) this.kill(b, target);
  }

  muzzle(b) {
    const m = 0.5 / CFG.TILE;
    return { x: b.x + Math.cos(b.theta) * m, y: b.y + Math.sin(b.theta) * m, h: 1.1 };
  }

  /** Knife: the nearest runner in front, within arm's reach. */
  meleeTarget(h) {
    const w = this.weapon;
    let best = null, bd = w.reach;
    for (const r of this.runnersAlive()) {
      const d = Math.hypot(r.x - h.x, r.y - h.y);
      if (d > bd) continue;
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
    this.world.swing(h.id);
    this.sfx.swing(this.loud(h.x, h.y), !!hit);
    if (hit) this.kill(h, hit);
  }

  /** Shotgun: everyone inside the cone, within range and not behind a wall. */
  blastTargets(h, pitch) {
    const w = this.weapon, tanP = Math.tan(pitch), dx = Math.cos(h.theta), dy = Math.sin(h.theta);
    return this.runnersAlive().filter((r) => {
      const rx = r.x - h.x, ry = r.y - h.y, along = rx * dx + ry * dy;
      if (along <= 0 || Math.hypot(rx, ry) > w.reach) return false;
      const spread = along * w.tanSpread;
      if (Math.abs(rx * dy - ry * dx) > CFG.HIT_R + spread) return false;
      const y = CFG.EYE_H + tanP * along * CFG.TILE, sm = spread * CFG.TILE;
      return y + sm >= 0 && y - sm <= CFG.BODY_H && hasLOS(this.grid, h.x, h.y, r.x, r.y);
    });
  }

  blast(h, pitch) {
    const w = this.weapon, hits = this.blastTargets(h, pitch), ends = [];
    for (let i = 0; i < 9; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * Math.atan(w.tanSpread);
      const th = h.theta + Math.cos(a) * r;
      const s = castRay(this.grid, h.x, h.y, Math.cos(th), Math.sin(th), w.reach);
      ends.push(this.rayEnd(h, th, Math.tan(pitch + Math.sin(a) * r), s, true));
    }
    if (h.human) this.world.humanShot(ends);
    else this.world.shotLogic(this.muzzle(h), ends, 0xe4002b);
    this.sfx.blast(this.loud(h.x, h.y));
    for (const r of hits) this.kill(h, r);
  }

  throwAxe(h, pitch) {
    const w = this.weapon;
    this.axe = {
      state: 'fly', x: h.x, y: h.y, h: 1.5, theta: h.theta,
      vx: (Math.cos(h.theta) * w.flySpeed) / CFG.TILE, vy: (Math.sin(h.theta) * w.flySpeed) / CFG.TILE,
      vh: Math.max(-2, Math.min(1, Math.tan(pitch))) * w.flySpeed,
    };
    this.sfx.swing(this.loud(h.x, h.y));
  }

  updateAxe(dt) {
    const a = this.axe, w = this.weapon, h = this.hunter;
    if (a.state === 'ground') {
      if (Math.hypot(a.x - h.x, a.y - h.y) <= w.pickR) {
        a.state = 'hand';
        this.fireCD = w.cd;
        if (h.human) this.sfx.grab();
      }
    } else if (a.state === 'fly') {
      const n = Math.max(1, Math.ceil((w.flySpeed * dt) / 0.3)), s = dt / n;
      for (let i = 0; i < n && a.state === 'fly'; i++) {
        const ox = a.x, oy = a.y;
        a.x += a.vx * s;
        a.y += a.vy * s;
        a.h += a.vh * s;
        a.vh -= w.gravity * s;
        if (this.grid.isWall(Math.floor(a.x), Math.floor(a.y))) { a.x = ox; a.y = oy; this.landAxe(); break; }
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
    this.sfx.thunk(this.loud(a.x, a.y));
  }

  kill(killer, victim) {
    if (!victim.alive) return;
    if (victim.shieldT > 0) { // the shield takes the hit and breaks
      victim.shieldT = 0;
      this.hud.feed(`${tagName(victim)} ${icon('shield')} 막음`);
      this.world.burst(victim.x * CFG.TILE, 1.2, victim.y * CFG.TILE, 30, SKILLS.shield.color, 6);
      this.sfx.block(this.loud(victim.x, victim.y));
      return;
    }
    victim.alive = false;
    victim.deathT = this.t;
    killer.kills++;
    this.world.killPlayer(victim.id);
    this.hud.feed(`${tagName(killer)} ${icon(this.weapon.id)} ${tagName(victim)}`);
    this.sfx.death(this.loud(victim.x, victim.y));
    if (killer.human) {
      this.stats.kills++;
      this.stats.hits++;
      this.sfx.hit();
      this.hud.hitMark();
      this.hud.big(['처치!', '더블 킬!', '전멸!'][killer.kills - 1] || '처치!', 'kill');
    }
    if (victim.human) {
      this.world.shake(1);
      this.hud.hurt();
      this.hud.banner('잡혔다!', `${killer.name}에게 당함`, 1600);
      this.hud.crosshair(false);
      if (!this.startSpec()) {
        this.input.setLook(false);
        this.world.tweenTo(this.world.overheadState(), 1.4, 1, 0, 'overhead');
      }
    }
  }

  /* ---------- results ---------- */

  endRound() {
    const h = this.hunter, runners = this.players.filter((p) => p.role === 'runner');
    const dead = runners.filter((r) => !r.alive).length;
    h.roundPts = h.kills * CFG.SCORE_KILL + (dead === runners.length ? CFG.SCORE_ACE : 0);
    for (const r of runners) r.roundPts = r.alive ? CFG.SCORE_SURVIVE : Math.floor(r.deathT);
    for (const p of this.players) p.score += p.roundPts;
    const me = this.human, st = this.stats;
    if (h === me) st.hunts++;
    else { st.runs++; if (me.alive) st.survived++; }
    this.done++;
    this.state = 'results';
    this.spec = null;
    this.t = 0;
    this.input.setLook(false);
    this.hud.crosshair(false);
    if (this.world.camMode === 'fps' || this.world.camMode === 'spec') this.world.tweenTo(this.world.overheadState(), 1.2, 1, 0, 'overhead');
    const reason = { ace: '전멸', ammo: '탄약 소진', time: '시간 종료' }[this.endReason] || '';
    const good = h === me ? me.kills > 0 : me.alive;
    this.hud.results({
      good,
      title: h === me ? (dead === 3 ? '전멸시킴!' : me.kills ? `${me.kills}명 잡음` : '아무도 못 잡음') : me.alive ? '살아남음!' : `${Math.floor(me.deathT)}초 버팀`,
      rounds: CFG.ROUNDS,
      round: this.round,
      weapon: this.weapon.name,
      reason,
      last: this.done >= CFG.ROUNDS,
      rows: this.players.map((p) => ({
        name: p.name,
        css: p.css,
        role: p.role === 'hunter' ? '술래' : '도망',
        outcome: p.role === 'hunter' ? `${p.kills}명 처치` : p.alive ? '생존' : `${Math.floor(p.deathT)}초 버팀`,
        pts: p.roundPts,
        human: p.human,
        score: p.score,
      })),
    });
    if (good) this.sfx.win();
    else this.sfx.lose();
  }

  updateResults(dt) {
    this.t += dt;
    this.hud.countdown(Math.max(0, Math.ceil(CFG.RESULTS_TIME - this.t)));
    const go = this.input.consumeFire(); // the mouse stays locked, so any click (or Space) goes on
    if (this.t >= CFG.RESULTS_TIME || (go && this.t > 0.8)) this.advance();
  }

  advance() {
    if (this.state !== 'results') return;
    if (this.done >= CFG.ROUNDS) this.finish();
    else {
      this.hud.hideOverlay();
      this.nextRound();
    }
  }

  finish() {
    this.state = 'final';
    this.input.setPlay(false); // buttons again: give the cursor back
    const rank = [...this.players].sort((a, b) => b.score - a.score);
    this.hud.final(rank, this.stats, () => this.startMatch(null), () => {
      this.done = 0;
      this.deck = makeDeck(this.mode, CFG.ROUNDS);
      this.setupRound();
      this.showMenu(null);
    });
    if (rank[0].human) this.sfx.win();
    else this.sfx.lose();
  }

  /* ---------- HUD ---------- */

  /** Bottom panel: icon, name, one line of help. */
  slot(id, color, name, text, extra = '') {
    return `<div class="slot" style="--c:${color}">${icon(id)}</div><div class="what"><b>${name}</b>${extra}<span>${text}</span></div>`;
  }

  skillSlot(p) {
    const s = p.shieldT > 0 ? SKILLS.shield : p.dashT > 0 ? SKILLS.dash : null;
    if (s) return this.slot(s.id, s.css, s.name, `${(p.shieldT || p.dashT).toFixed(1)}초 남음`);
    if (p.dazeT > 0) return this.slot('portal', OBJ.PORTAL_CSS, '포털 후유증', `<em>${p.dazeT.toFixed(1)}초 동안 느려짐</em>`);
    if (p.skill) return this.slot(p.skill, SKILLS[p.skill].css, SKILLS[p.skill].name, `클릭 · ${SKILLS[p.skill].desc}`);
    return '<div class="slot none"></div><div class="what"><b>스킬 없음</b><span>빛나는 구슬을 먹기</span></div>';
  }

  updateHud() {
    if (this.state === 'menu') return;
    const h = this.hud, me = this.human, st = this.state;
    let phase, timer;
    let frac = 0;
    if (st === 'ready') {
      phase = '준비';
      timer = String(Math.max(1, Math.ceil(((CFG.READY - this.t) / CFG.READY) * 3)));
      frac = 1;
    } else if (st === 'phase1') {
      frac = Math.max(0, 1 - this.t / CFG.P1_REVEAL);
      phase = '1페이즈 · 탐색';
      timer = this.t < CFG.P1_HINT ? `힌트 ${Math.ceil(CFG.P1_HINT - this.t)}`
        : this.t < CFG.P1_REVEAL ? `공개 ${Math.ceil(CFG.P1_REVEAL - this.t)}` : '공개됨';
    } else if (st === 'transition') {
      phase = '전환';
      timer = '3D';
    } else if (st === 'phase2') {
      frac = Math.max(0, 1 - this.t / CFG.P2_TIME);
      phase = `사냥 · 위치 공개 ${Math.max(1, Math.ceil(this.pingT))}초 전`;
      timer = String(Math.max(0, Math.ceil(CFG.P2_TIME - this.t)));
    } else {
      phase = '라운드 종료';
      timer = '—';
    }
    h.top(`라운드 ${this.round}/${CFG.ROUNDS}`, phase, timer, this.theme && st !== 'ready' && st !== 'phase1' ? THEMES[this.theme].name : `시드 ${this.seed}`);
    h.time(frac, st === 'phase2' && CFG.P2_TIME - this.t < 10);
    h.scores(this.players, this.hunter ? this.hunter.id : -1);

    const wp = this.weapon, axeOut = !!this.axe && this.axe.state !== 'hand';
    let status = '';
    if (st === 'ready' || st === 'phase1') status = this.slot(wp.id, '#16181c', wp.name, '부채꼴 안에서만 보임 · WASD 이동');
    else if (st === 'transition' || st === 'phase2') {
      if (me.role === 'hunter') {
        const ammo = wp.ammo ? `<i class="ammo">${'<u></u>'.repeat(this.ammo)}${'<u class="x"></u>'.repeat(Math.max(0, wp.ammo - this.ammo))}</i>` : '';
        let text = wp.pro;
        if (this.trapped) text = '<em>덫에 걸림!</em>';
        else if (axeOut) text = '<em>도끼를 주워라!</em> 빨간 빛기둥';
        else if (st === 'phase2' && this.t < CFG.HUNTER_FREEZE) text = `<em>출발 ${(CFG.HUNTER_FREEZE - this.t).toFixed(1)}</em>`;
        else if (wp.kind === 'melee' && this.slowT > 0) text = '자세 회복 중';
        else if (wp.ammo) text = `${this.ammo}발 남음`;
        status = this.slot(wp.id, '#e4002b', wp.name, text, ammo);
      } else if (me.alive) {
        const tip = axeOut ? '<em>도끼 던짐, 지금 도망!</em>' : wp.ammo ? `${this.ammo}발 · ${wp.runnerTip}` : wp.runnerTip;
        status = `${this.skillSlot(me)}<div class="vs">${this.slot(wp.id, '#e4002b', `술래 ${this.hunter.name}`, tip)}</div>`;
      } else if (this.spec) {
        const p = this.spec.p, n = this.runnersAlive().length;
        const text = !p.alive ? '잡힘' : n > 1 ? `클릭 또는 A·D로 다른 생존자 · ${n}명 생존` : '마지막 생존자';
        status = `<div class="slot" style="--c:${p.css}"></div><div class="what"><b>${p.name} 관전 중</b><span>${text}</span></div>`;
      } else status = '<div class="what"><b>전멸</b><span>곧 라운드 결과</span></div>';
    }
    h.status(status);

    let hint = null;
    if (st === 'phase2' && me.alive && this.t < 3) {
      hint = me.role === 'hunter' ? wp.kind === 'melee' ? '마우스로 조준 · 붙어서 클릭' : wp.kind === 'throw' ? '클릭으로 던지기 · 도망 방향 앞을 겨냥' : '마우스로 조준 · 클릭 사격' : '마우스로 시점 이동 · 구슬을 먹고 클릭하면 스킬 사용';
    }
    h.lockHint(hint);

    // Range is hard to judge in first person: the crosshair turns red when this weapon would hit now.
    let hot = false;
    if (st === 'phase2' && me.role === 'hunter' && me.alive && this.canAttack()) {
      if (wp.kind === 'melee') hot = !!this.meleeTarget(me);
      else if (wp.kind === 'blast') hot = this.blastTargets(me, me.pitch).length > 0;
    }
    h.crossHot(hot);

    let exposed = 0;
    if (st === 'phase2' && me.alive && me.role === 'runner' && this.ai2) {
      exposed = this.ai2.los[Math.floor(me.y) * this.grid.w + Math.floor(me.x)] ? 1 : 0;
    }
    h.vignette(exposed);
    // Where the danger is, once the hunter is close or has a clear line to you.
    const hu = this.hunter, dh = hu ? Math.hypot(hu.x - me.x, hu.y - me.y) : 99;
    const warn = st === 'phase2' && me.alive && me.role === 'runner' && (exposed || dh < 4);
    h.danger(warn ? angleDiff(me.theta, Math.atan2(hu.y - me.y, hu.x - me.x)) : null, dh * CFG.TILE);
    h.shield(st === 'phase2' && me.alive && me.shieldT > 0);
    if (this.grid2 && me.role === 'hunter' && (st === 'phase2' || st === 'results')) h.drawMinimap(this);
  }
}
