// One match on this computer's screen: menu, input, camera, sound and HUD around the rules in rules.js.
// Solo play against bots runs the rules right here; online.js reuses the screen half for online rooms.
import { CFG } from './config.js';
import { DIRS } from './maze.js';
import { SHAPES } from './shapes.js';
import { THEMES } from './themes.js';
import { castRay, canSee, conePoints, hasLOS } from './vision.js';
import { moveOnRails, turnToward, resolveCircle, angleDiff } from './movement.js';
import { WEAPONS, makeDeck } from './weapons.js';
import { SKILLS, OBJ, HUNTER_SKILLS } from './skills.js';
import { CONE_RAYS, yawFromTheta, thetaFromYaw } from './world.js';
import { settings, saveSettings } from './settings.js';
import { icon } from './icons.js';
import { makeRng } from './rng.js';
import { Rules, DIR_ANGLE, newStats } from './rules.js';

const HALF = (CFG.VIEW_ANGLE * Math.PI) / 360;
const tagName = (p) => `<b style="color:${p.css}">${p.name}</b>`;

export class Game extends Rules {
  /** onOnline: opens the screen for online rooms, if this page has a server for them. */
  constructor(world, hud, input, sfx, saved, onOnline = null) {
    super();
    Object.assign(this, { world, hud, input, sfx, onOnline });
    this.human = this.players[0]; // whoever sits at this screen
    this.human.human = true;
    this.human.name = '나';
    this.cone = new Float32Array(CONE_RAYS * 2);
    this.mouse = [0, 0, false, false]; // movement, first button, second button
    this.spec = null;
    this.paused = false;
    this.mode = settings.mode === 'mix' || WEAPONS[settings.mode] ? settings.mode : 'mix';
    world.createPlayers(this.players);
    input.onLost = () => this.pause();  // Esc, or another window took over
    input.onKey = (code) => this.onKey(code);
    this.begin(saved);
  }

  /** First screen: the menu. Online rooms start with the lobby instead. */
  begin(saved) {
    this.useSettings();
    this.setupRound();
    this.showMenu(saved && saved.match);
  }

  get stats() { return this.human.stats; }
  set stats(s) { this.human.stats = s; }

  useSettings() {
    this.rounds = settings.rounds;
    this.diff = settings.diff;
    this.shapeMode = settings.shape;
    this.deck = makeDeck(this.mode, this.rounds);
  }

  onKey(code) {
    if (code === 'KeyP') {
      if (this.paused) this.unpause();
      else this.pause();
      return;
    }
    if (this.spec && !this.paused && (code === 'KeyD' || code === 'ArrowRight')) this.specStep(1);
    if (this.spec && !this.paused && (code === 'KeyA' || code === 'ArrowLeft')) this.specStep(-1);
    if (code !== 'KeyM') return;
    const muted = this.sfx.toggle();
    this.hud.banner(muted ? '소리 끔' : '소리 켬', '', 800);
  }

  /** Moving a volume slider also ends a mute: whoever does that wants to hear something. */
  volumeChanged(id) {
    if (id !== 'sens') this.sfx.toggle(false);
  }

  emit(type, d) { this[`on_${type}`]?.(d); }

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
      onChange: (id) => this.volumeChanged(id),
      onPick: () => this.sfx.click(),
      shape: settings.shape,
      onShape: (id) => { settings.shape = this.shapeMode = id; saveSettings(); this.sfx.click(); this.setupRound(); this.world.camMode = 'menu'; },
      onOnline: this.onOnline,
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
    this.useSettings();
    if (saved) {
      this.deck = resume.deck;
      this.rounds = this.deck.length;
    }
    const fromMenu = this.state === 'menu';
    this.resume = null;
    this.hud.hideOverlay();
    this.nextRound();
    if (fromMenu) this.world.tweenTo(this.world.overheadState(), 1.5, 0, 0, 'overhead');
  }

  setupRound() {
    super.setupRound();
    this.spec = null;
    this.showMaze();
  }

  showMaze() {
    this.world.buildMaze(this.grid);
    this.world.resetRound();
    if (this.item) this.world.placeItem(this.item.x, this.item.y, this.weapon.id);
  }

  nextRound() {
    super.nextRound();
    this.showRound();
  }

  showRound() {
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
    if (this.state === 'menu') this.updateMenu(dt);
    else if (this.state !== 'final') {
      this.readMouse(dt);
      this.update(dt);
      this.updateView(dt);
    }
    this.updateSound(dt);
    this.world.render(dt, this);
    this.updateHud();
  }

  /** Mouse and turn keys. While watching someone else they steer the camera instead (see updateSpec). */
  readMouse(dt) {
    this.mouse = [0, 0, false, false];
    if (this.state !== 'phase2') return;
    const me = this.human, inp = this.input, [mx, my] = inp.consumeMouse();
    const second = inp.fire2;
    this.mouse = [mx, my, inp.consumeFire(), second];
    if (!me.alive) return;
    const sens = CFG.MOUSE_SENS * settings.sens;
    me.yaw -= mx * sens;
    me.pitch = Math.max(-1.35, Math.min(1.35, me.pitch - my * sens));
    const turn = (inp.key('ArrowLeft') || inp.key('KeyQ') ? 1 : 0) - (inp.key('ArrowRight') || inp.key('KeyE') ? 1 : 0);
    me.yaw += turn * 2.6 * dt;
    me.theta = thetaFromYaw(me.yaw);
  }

  /** Wanted steps [forward, right] in 3D. */
  walkKeys() {
    const k = (...c) => (c.some((x) => this.input.key(x)) ? 1 : 0);
    return [k('KeyW', 'ArrowUp') - k('KeyS', 'ArrowDown'), k('KeyD') - k('KeyA')];
  }

  /** The person at this screen moves and clicks. */
  drivePeople(dt) {
    const me = this.human;
    if (this.state === 'phase1') return this.walk1(me, this.input.p1Dir(), dt);
    if (!me.alive) return undefined;
    this.walk2(me, ...this.walkKeys(), dt);
    if (this.mouse[3] && !this.actSkill(me)) this.sfx.empty();
    if (this.mouse[2] && !this.act(me) && this.axe && this.axe.state !== 'hand') this.sfx.empty();
    return undefined;
  }

  /** Everything on screen that follows the state of the round. */
  updateView(dt) {
    const st = this.state;
    if (st === 'ready') this.viewReady();
    else if (st === 'phase1') this.viewSearch();
    else if (st === 'transition') this.world.updateSwoop(Math.min(1, this.t / CFG.TRANSITION));
    else if (st === 'phase2') { if (this.spec) this.updateSpec(dt, ...this.mouse); }
    else if (st === 'results') this.viewResults();
  }

  drawCone() {
    const me = this.human;
    conePoints(this.grid, me.x, me.y, me.theta, HALF, CFG.VIEW_RANGE, CONE_RAYS, this.cone);
    this.world.updateCone(me.x, me.y, this.cone, CFG.VIEW_RANGE);
  }

  /** 3-2-1 before the search: time to find yourself on the map. */
  viewReady() {
    this.drawCone();
    this.countTo(Math.ceil(((CFG.READY - this.t) / CFG.READY) * 3));
  }

  countTo(n) {
    if (n === this.tickAt) return;
    this.tickAt = n;
    this.hud.big(n > 0 ? String(n) : '출발!');
    this.sfx.count(n <= 0);
  }

  viewSearch() {
    if (this.tickAt !== 0 && this.t < 1) this.countTo(0);
    this.drawCone();
    this.world.setItemVisible(this.seesItem());
  }

  seesItem() {
    const me = this.human;
    return this.revealed || canSee(this.grid, me.x, me.y, me.theta, this.item.x + 0.5, this.item.y + 0.5, HALF, CFG.VIEW_RANGE);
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
      round: `라운드 ${this.round}/${this.rounds} · ${this.weapon.name}`,
      onResume: () => this.unpause(),
      onQuit: () => {
        this.sfx.pause(false);
        const m = this.snapshot().match; // finished rounds are kept, the current one starts over
        this.setupRound();
        this.showMenu(m);
      },
      onChange: (id) => this.volumeChanged(id),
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

  /** Score, footsteps, heartbeat and the last-seconds ticking. */
  updateSound(dt) {
    const s = this.sfx, st = this.state, me = this.human, h = this.hunter;
    if (st === 'menu') return s.music('menu');
    if (st === 'results' || st === 'final') return s.music('rest');
    if (st !== 'phase2') s.music('search', st === 'phase1' ? Math.min(1, this.t / CFG.P1_REVEAL) : st === 'transition' ? 1 : 0);
    if (st === 'phase1' || st === 'phase2') {
      for (const p of this.players) {
        if (p.hidden) { p.lx = null; continue; }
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
    const left = CFG.P2_TIME - this.t, near = this.nearest();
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

  /** Distance to the closest opponent, for the music and the heartbeat. */
  nearest() {
    const me = this.human, others = me.role === 'hunter' ? this.runnersAlive() : [this.hunter];
    return Math.min(99, ...others.map((p) => Math.hypot(p.x - me.x, p.y - me.y)));
  }

  /* ---------- what happened: called by the rules through emit() ---------- */

  on_hint(h) {
    this.world.showHint(h.x, h.y, h.r);
    this.hud.banner('힌트', `${this.weapon.name} 위치는 파란 원 안`, 1600);
    this.sfx.ping();
  }

  on_reveal() {
    this.hud.banner('위치 공개', `이제 모두가 ${this.weapon.name} 위치를 봄`, 1600);
    this.sfx.ping();
  }

  on_pickup(d) {
    const w = this.world, p = this.hunter;
    this.showCollapse(d);
    w.startSwoop(this.human.x, this.human.y, this.human.theta);
    this.sfx.pickup();
    this.sfx.boom();
    const me = p === this.human;
    this.hud.banner(me ? '당신이 술래!' : `${p.name} 술래!`, me ? `${this.weapon.name} · ${this.weapon.pro}` : `${this.weapon.name} · ${this.weapon.runnerTip}`, 3000);
  }

  showCollapse(d) {
    const w = this.world;
    w.setItemVisible(false);
    w.hideCone();
    w.hideHint();
    w.setHunter(d.id, this.weapon.id);
    const list = d.list.map(([x, y]) => ({ x, y, d: Math.hypot(x + 0.5 - d.ix, y + 0.5 - d.iy) }));
    w.startCollapse(list, d.ix, d.iy, this.grid2, d.theme, makeRng(d.ps ^ 0x51ed27), this.plan);
  }

  on_hunt() {
    const me = this.human;
    this.world.updateSwoop(1);
    me.yaw = yawFromTheta(me.theta);
    me.pitch = 0;
    this.input.consumeFire();
    this.world.camMode = 'fps';
    this.hud.buildMinimap(this.grid);
    this.hud.minimap(me.role === 'hunter'); // survivors have no map
    this.hud.crosshair(me.role === 'hunter');
    this.input.setLook(true); // the view follows the mouse right away, no click needed
  }

  on_ping() {
    const me = this.human;
    if (me.role === 'hunter' || me.alive) this.sfx.ping();
    if (me.role === 'runner' && me.alive) this.hud.feed('내 위치가 술래 지도에 보임');
  }

  on_orb(d) { if (d.id === this.human.id) this.sfx.orb(); }
  on_grab(d) { if (d.id === this.human.id) this.sfx.grab(); }

  on_trap(d) {
    this.hud.feed(`${tagName(this.players[d.id])} 덫에 걸림`);
    this.sfx.snap(this.loud(d.x, d.y));
  }

  on_portal(d) {
    const p = this.players[d.id], me = this.human;
    if (me.role === 'hunter') this.sfx.ping();
    this.hud.feed(p === me ? '포털 사용 · 위치 노출, 잠시 느려짐' : `${tagName(p)} 포털 사용${me.role === 'hunter' ? ' · 지도에 표시' : ''}`);
    if (p === me) {
      me.theta = d.th;
      me.yaw = yawFromTheta(d.th);
    }
    this.sfx.portal(this.loud(d.x, d.y));
    this.world.burst(d.x * CFG.TILE, 1.2, d.y * CFG.TILE, 24, OBJ.PORTAL_COLOR, 5);
  }

  on_skill(d) { this.sfx.skill(d.ear ? this.ear(d.ear) : this.loud(d.x, d.y), d.kind); }

  on_hskill(d) {
    const s = Object.values(HUNTER_SKILLS).find((q) => q.id === d.kind), mine = d.id === this.human.id;
    this.sfx.hunterSkill(d.ear ? this.ear(d.ear) : mine ? undefined : this.loud(d.x, d.y), d.kind);
    this.hud.feed(`${tagName(this.players[d.id])} ${icon(d.kind)} ${s.name}`);
    if (mine && d.kind === 'rush') this.world.rushStart();
    if (!mine && this.human.alive) this.hud.banner(`술래 ${s.name}`, s.tip, 1300);
  }

  /** A wall fell during the hunt. */
  on_break(d) {
    this.world.breakWall(d.x, d.y, d.dx, d.dy);
    this.sfx.crumble(this.loud(d.x + 0.5, d.y + 0.5));
    this.hud.buildMinimap(this.grid);
    const me = this.spec ? this.spec.p : this.human;
    this.world.shake(Math.max(0, 0.8 - Math.hypot(d.x + 0.5 - me.x, d.y + 0.5 - me.y) / 9));
  }

  on_shot(d) {
    this.showShot(d);
    this.sfx.shot(d.id === this.human.id ? undefined : this.loudOf(d.id));
  }

  on_blast(d) {
    this.showShot(d);
    this.sfx.blast(this.loudOf(d.id));
  }

  showShot(d) {
    if (d.id === this.human.id) return this.world.humanShot(d.ends);
    const p = this.players[d.id], m = 0.5 / CFG.TILE;
    return this.world.shotLogic({ x: p.x + Math.cos(p.theta) * m, y: p.y + Math.sin(p.theta) * m, h: 1.1 }, d.ends, 0xe4002b);
  }

  on_swing(d) {
    this.world.swing(d.id);
    this.sfx.swing(this.loudOf(d.id), d.hit);
  }

  on_throw(d) { this.sfx.swing(this.loudOf(d.id)); }
  on_land(d) { this.sfx.thunk(this.loud(d.x, d.y)); }

  on_block(d) {
    this.hud.feed(`${tagName(this.players[d.id])} ${icon('shield')} 막음`);
    this.world.burst(d.x * CFG.TILE, 1.2, d.y * CFG.TILE, 30, SKILLS.shield.color, 6);
    this.sfx.block(this.loud(d.x, d.y));
  }

  on_kill(d) {
    const killer = this.players[d.k], victim = this.players[d.v], me = this.human;
    this.world.killPlayer(victim.id);
    this.hud.feed(`${tagName(killer)} ${icon(this.weapon.id)} ${tagName(victim)}`);
    this.sfx.death(this.loud(d.x, d.y));
    if (killer === me) {
      this.sfx.hit();
      this.hud.hitMark();
      this.hud.big(['처치!', '더블 킬!', '전멸!'][d.n - 1] || '처치!', 'kill');
    }
    if (victim === me) {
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

  on_end(d) {
    const h = this.hunter, me = this.human;
    const dead = this.players.filter((r) => r.role === 'runner' && !r.alive).length;
    this.spec = null;
    this.input.setLook(false);
    this.hud.crosshair(false);
    if (this.world.camMode === 'fps' || this.world.camMode === 'spec') this.world.tweenTo(this.world.overheadState(), 1.2, 1, 0, 'overhead');
    const reason = { ace: '전멸', ammo: '탄약 소진', time: '시간 종료' }[d.reason] || '';
    const good = h === me ? me.kills > 0 : me.alive;
    this.hud.results({
      good,
      title: h === me ? (dead === 3 ? '전멸시킴!' : me.kills ? `${me.kills}명 잡음` : '아무도 못 잡음') : me.alive ? '살아남음!' : `${Math.floor(me.deathT)}초 버팀`,
      rounds: this.rounds,
      round: this.round,
      weapon: this.weapon.name,
      reason,
      last: this.done >= this.rounds,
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

  /* ---------- sound positions ---------- */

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

  loudOf(id) { const p = this.players[id]; return this.loud(p.x, p.y); }

  /** A sound whose source is out of sight: only a volume and a rough direction are known. */
  ear({ v, a, m }) {
    const th = this.spec ? thetaFromYaw(this.spec.yaw) : this.human.theta;
    return { v, pan: Math.sin(a - th) * 0.85, muffle: !!m };
  }

  /* ---------- results ---------- */

  viewResults() {
    this.hud.countdown(Math.max(0, Math.ceil(CFG.RESULTS_TIME - this.t)));
    const go = this.input.consumeFire(); // the mouse stays locked, so any click (or Space) goes on
    if (this.t >= CFG.RESULTS_TIME || (go && this.t > 0.8)) this.advance();
  }

  advance() {
    if (this.state !== 'results') return;
    if (this.done >= this.rounds) this.finish();
    else {
      this.hud.hideOverlay();
      this.nextRound();
    }
  }

  finish() {
    this.state = 'final';
    this.input.setPlay(false); // buttons again: give the cursor back
    const rank = [...this.players].sort((a, b) => b.score - a.score);
    this.hud.final(rank, this.stats, this.rounds, () => this.startMatch(null), () => {
      this.done = 0;
      this.useSettings();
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
    h.top(`라운드 ${this.round}/${this.rounds}`, phase, timer, this.theme && st !== 'ready' && st !== 'phase1' ? THEMES[this.theme].name : this.cornerText());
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
        const s = this.hunterSkill, ready = this.skillCD <= 0;
        const how = this.xrayT > 0 && s.id === 'xray' ? `<em>${this.xrayT.toFixed(1)}초 남음</em>` : ready ? `<em>우클릭</em> · ${s.desc}` : `${Math.ceil(this.skillCD)}초 뒤 사용 가능`;
        status = `${this.slot(wp.id, '#e4002b', wp.name, text, ammo)}<div class="vs hs${ready ? ' on' : ''}">${this.slot(s.id, '#16181c', s.name, how)}</div>`;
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
      hint = me.role === 'hunter' ? wp.kind === 'melee' ? '붙어서 클릭 · 우클릭으로 벽 돌진' : wp.kind === 'throw' ? '클릭으로 던지기 · 우클릭은 벽을 뚫는 도끼' : wp.kind === 'blast' ? '클릭 사격 · 우클릭으로 앞쪽 벽 폭파' : '클릭 사격 · 우클릭으로 벽 너머 보기' : '마우스로 시점 이동 · 구슬을 먹고 클릭하면 스킬 사용';
    }
    h.lockHint(hint);

    // Range is hard to judge in first person: the crosshair turns red when this weapon would hit now.
    let hot = false;
    h.xray(st === 'phase2' && me.role === 'hunter' && this.xrayT > 0);
    if (st === 'phase2' && me.role === 'hunter' && me.alive && this.canAttack()) {
      if (wp.kind === 'melee') hot = !!this.meleeTarget(me);
      else if (wp.kind === 'blast') hot = this.blastTargets(me, me.pitch).length > 0;
    }
    h.crossHot(hot);

    let exposed = 0;
    if (st === 'phase2' && me.alive && me.role === 'runner' && !this.hunter.hidden) {
      const k = this.hunter;
      exposed = Math.hypot(k.x - me.x, k.y - me.y) <= this.threatRange() && this.sees(k.x, k.y, me.x, me.y) ? 1 : 0;
    }
    h.vignette(exposed);
    // Where the danger is, once the hunter is close or has a clear line to you.
    const hu = this.hunter, dh = hu && !hu.hidden ? Math.hypot(hu.x - me.x, hu.y - me.y) : 99;
    const warn = st === 'phase2' && me.alive && me.role === 'runner' && (exposed || dh < 4);
    h.danger(warn ? angleDiff(me.theta, Math.atan2(hu.y - me.y, hu.x - me.x)) : null, dh * CFG.TILE);
    h.shield(st === 'phase2' && me.alive && me.shieldT > 0);
    if (this.grid2 && me.role === 'hunter' && (st === 'phase2' || st === 'results')) h.drawMinimap(this);
  }

  cornerText() { return `시드 ${this.seed}`; }
}
