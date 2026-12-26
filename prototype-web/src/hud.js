// DOM overlay: top bar, scores, banners, minimap and the menu / results screens.
import { CFG } from './config.js';
import { WEAPONS } from './weapons.js';
import { HUNTER_SKILLS, SKILLS, OBJ } from './skills.js';
import { settings, saveSettings, DIFFS, ROUND_CHOICES } from './settings.js';
import { SHAPES, shapeIcon } from './shapes.js';
import { icon } from './icons.js';
import { NAME_MAX, CODE_LEN, isCode } from './proto.js';
import { SEATS } from './rules.js';

const $ = (id) => document.getElementById(id);

const seg = (name, label, list, value) => `<fieldset class="seg"><legend>${label}</legend>${list.map(([v, t]) =>
  `<label><input type="radio" name="${name}" value="${v}"${v === value ? ' checked' : ''}><span>${t}</span></label>`).join('')}</fieldset>`;
const slider = (id, label, min, max, value) =>
  `<label class="slide" for="${id}"><span>${label}</span><input type="range" id="${id}" min="${min}" max="${max}" step="5" value="${Math.round(value * 100)}"><output id="${id}Out">${Math.round(value * 100)}</output></label>`;
const SLIDERS = () => slider('sfx', '효과음', 0, 100, settings.sfx) + slider('music', '음악', 0, 100, settings.music) + slider('sens', '마우스 감도', 10, 300, settings.sens);

/** Weapon and maze shape choices, shared by the menu and the lobby. */
const PICKS = [['mix', '무작위', '라운드마다 다른 무기', ''], ...Object.values(WEAPONS).map((w) => [w.id, w.name, w.pro, w.con])];
const weaponPicks = (mode) => `<div class="picks" role="radiogroup" aria-label="무기">${PICKS.map(([id, name]) =>
  `<label class="pick"><input type="radio" name="mode" value="${id}"${id === mode ? ' checked' : ''}><span>${icon(id)}<b>${name}</b></span></label>`).join('')}</div>`;
const shapePicks = (shape) => `<p class="label" id="shapeLabel">미로 모양</p>
      <div class="picks shapes" role="radiogroup" aria-labelledby="shapeLabel">${[['mix', '무작위'], ...Object.entries(SHAPES).map(([id, k]) => [id, k.name])].map(([id, name]) =>
  `<label class="pick"><input type="radio" name="shape" value="${id}"${id === shape ? ' checked' : ''}><span>${id === 'mix' ? icon('mix') : shapeIcon(id)}<b>${name}</b></span></label>`).join('')}</div>`;
const segs = (diff, rounds) => `<div class="opts">${seg('diff', '봇 난이도', Object.entries(DIFFS).map(([k, d]) => [k, d.name]), diff)}${seg('rounds', '라운드', ROUND_CHOICES.map((n) => [n, n]), rounds)}</div>`;

export class Hud {
  constructor() {
    this.root = $('hud');
    this.el = {};
    for (const id of ['round', 'seed', 'phase', 'timer', 'scores', 'banner', 'bannerMain', 'bannerSub', 'status', 'cross', 'lockHint', 'vignette', 'minimap', 'feed', 'overlay', 'big', 'danger', 'hurt', 'timebar']) {
      this.el[id] = $(id);
    }
    this.mini = this.el.minimap.getContext('2d');
    this.cache = {};
  }

  set(key, html) {
    if (this.cache[key] === html) return;
    this.cache[key] = html;
    this.el[key].innerHTML = html;
  }

  show(on) { this.root.hidden = !on; }

  top(round, phase, timer, seed) {
    this.set('round', round);
    this.set('phase', phase);
    this.set('timer', timer);
    this.set('seed', seed);
  }

  /** Shrinking bar under the timer; urgent = last seconds of the hunt. */
  time(frac, urgent) {
    this.el.timebar.style.transform = `scaleX(${frac.toFixed(3)})`;
    if (this.cache.urgent === urgent) return;
    this.cache.urgent = urgent;
    this.root.classList.toggle('urgent', urgent);
  }

  /** Restart a CSS animation on an element. */
  play(el, cls) {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }

  /** Short word in the middle of the screen: 3-2-1, kills. */
  big(text, cls = '') {
    this.el.big.textContent = text;
    this.el.big.className = cls;
    this.play(this.el.big, 'go');
  }

  hitMark() { this.play(this.el.cross, 'hit'); }
  hurt() { this.play(this.el.hurt, 'go'); }

  /** Arrow around the centre pointing at the hunter (angle: 0 = ahead, clockwise), or null. */
  danger(angle, metres) {
    const el = this.el.danger;
    el.hidden = angle === null;
    if (angle === null) return;
    el.style.transform = `rotate(${angle.toFixed(3)}rad)`;
    el.style.setProperty('--k', Math.max(0.45, Math.min(1, 1.25 - metres / 40)).toFixed(2));
  }

  scores(players, hunterId) {
    this.set('scores', players.map((p) =>
      `<div class="row${p.alive ? '' : ' dead'}"><span class="dot" style="background:${p.css}"></span><span>${p.name}</span>` +
      `${p.id === hunterId ? '<span class="tag">술래</span>' : ''}<span class="pts">${p.score}</span></div>`).join(''));
  }

  status(html) {
    this.set('status', html);
    this.el.status.hidden = !html;
  }

  banner(main, sub = '', ms = 1800) {
    this.el.bannerMain.textContent = main;
    this.el.bannerSub.textContent = sub;
    this.el.banner.classList.add('show');
    clearTimeout(this.bannerT);
    this.bannerT = setTimeout(() => this.el.banner.classList.remove('show'), ms);
  }

  feed(html) {
    const d = document.createElement('div');
    d.className = 'feedItem';
    d.innerHTML = html;
    this.el.feed.prepend(d);
    setTimeout(() => d.remove(), 4000);
  }

  clearFeed() { this.el.feed.innerHTML = ''; }
  crosshair(on) { this.el.cross.hidden = !on; }
  crossHot(on) {
    if (this.cache.hot === on) return;
    this.cache.hot = on;
    this.el.cross.classList.toggle('hot', on);
  }
  lockHint(text) { this.set('lockHint', text || ''); this.el.lockHint.hidden = !text; }
  minimap(on) { this.el.minimap.hidden = !on; }

  vignette(v) {
    if (this.cache.vig === v) return;
    this.cache.vig = v;
    this.el.vignette.style.opacity = v;
  }

  /** The hunter sees through walls. */
  xray(on) { if (on !== this.xrayOn) { this.xrayOn = on; document.body.classList.toggle('xray', on); } }

  shield(on) {
    if (this.cache.shield === on) return;
    this.cache.shield = on;
    this.root.classList.toggle('shielded', on);
  }

  buildMinimap(g) {
    const S = 400, c = document.createElement('canvas');
    c.width = c.height = S;
    const x = c.getContext('2d'), k = S / g.w;
    x.fillStyle = '#fff';
    x.fillRect(0, 0, S, S);
    for (let ty = 0; ty < g.h; ty++) {
      for (let tx = 0; tx < g.w; tx++) {
        if (g.void[ty * g.w + tx]) continue; // outside the maze's shape
        x.fillStyle = g.isWall(tx, ty) ? '#1b1d22' : '#f6f4ee';
        x.fillRect(Math.floor(tx * k), Math.floor(ty * k), Math.ceil(k) + 1, Math.ceil(k) + 1);
      }
    }
    this.miniBg = c;
    this.miniK = k / 2;
  }

  drawMinimap(game) {
    if (!this.miniBg) return;
    const x = this.mini, k = this.miniK;
    x.setTransform(2, 0, 0, 2, 0, 0); // the canvas has twice the pixels of its 200 x 200 layout
    x.drawImage(this.miniBg, 0, 0, 200, 200);
    const { portals, smokes } = game.objects; // the hunter's map: no skills, no traps
    const dot = (o, r, color) => { x.fillStyle = color; x.beginPath(); x.arc(o.x * k, o.y * k, r, 0, Math.PI * 2); x.fill(); };
    for (const s of smokes) dot(s, s.r * k, 'rgba(120,125,132,0.55)');
    for (const p of portals) {
      x.strokeStyle = game.objects.portalCD > 0 ? '#a7aaae' : OBJ.PORTAL_CSS;
      x.lineWidth = 2.5;
      x.beginPath();
      x.arc(p.x * k, p.y * k, 4.5, 0, Math.PI * 2);
      x.stroke();
    }
    const axe = game.axe;
    if (axe && axe.state !== 'hand') {
      const ax = axe.x * k, ay = axe.y * k;
      x.strokeStyle = '#e4002b';
      x.lineWidth = 3;
      x.beginPath();
      x.moveTo(ax - 5, ay - 5); x.lineTo(ax + 5, ay + 5);
      x.moveTo(ax + 5, ay - 5); x.lineTo(ax - 5, ay + 5);
      x.stroke();
    }
    // Survivors: only where the last ping caught them, fading out.
    if (game.state === 'phase2') {
      for (const p of game.pings) {
        const secs = Math.max(0, game.t - p.t), age = secs / CFG.PING_SHOW;
        if (age >= 1) continue;
        x.globalAlpha = Math.min(1, (1 - age) * 2);
        dot(p, 5, p.css);
        x.strokeStyle = p.css;
        x.lineWidth = 2;
        x.beginPath();
        x.arc(p.x * k, p.y * k, 5 + 11 * ((secs * 1.4) % 1), 0, Math.PI * 2);
        x.stroke();
      }
      x.globalAlpha = 1;
    }
    for (const p of game.players) {
      if (p.alive && p.role !== 'hunter') continue;
      const px = p.x * k, py = p.y * k;
      if (!p.alive) {
        x.strokeStyle = '#8a8d93';
        x.lineWidth = 2;
        x.beginPath();
        x.moveTo(px - 4, py - 4); x.lineTo(px + 4, py + 4);
        x.moveTo(px + 4, py - 4); x.lineTo(px - 4, py + 4);
        x.stroke();
        continue;
      }
      if (p.role === 'hunter') {
        x.strokeStyle = '#e4002b';
        x.lineWidth = 3;
        x.beginPath();
        x.arc(px, py, 8, 0, Math.PI * 2);
        x.stroke();
      }
      x.fillStyle = p.css;
      x.beginPath();
      x.arc(px, py, 4.5, 0, Math.PI * 2);
      x.fill();
      if (p.human) {
        x.strokeStyle = '#15171b';
        x.lineWidth = 2;
        x.beginPath();
        x.moveTo(px, py);
        x.lineTo(px + Math.cos(p.theta) * 11, py + Math.sin(p.theta) * 11);
        x.stroke();
      }
    }
  }

  overlay(html, cls = '') {
    this.el.overlay.innerHTML = html;
    this.el.overlay.className = `show ${cls}`;
  }

  hideOverlay() {
    this.el.overlay.className = '';
    this.el.overlay.innerHTML = '';
  }

  /** Sliders for sound and mouse, used by the menu and the pause screen. */
  bindSliders(onChange) {
    for (const k of ['sfx', 'music', 'sens']) {
      const el = $(k);
      el.oninput = () => {
        settings[k] = el.value / 100;
        $(`${k}Out`).textContent = el.value;
        saveSettings();
        onChange(k);
      };
    }
  }

  menu({ resume, noLock, mode, shape, onMode, onShape, onChange, onPick, onNew, onResume, onOnline }) {
    const total = resume ? resume.deck.length : 0;
    const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
    const blocked = `<p class="blocked" role="alert"><b>이 창에서는 시작할 수 없음</b>마우스를 게임에 고정하지 못하게 막는 창임. 크롬이나 엣지에서 ${local ? `<code>${location.origin}</code> 주소로 ` : '이 페이지를 '}열면 됨.</p>`;
    this.overlay(`<div class="sheet">
      <h1>NHG</h1>
      <p class="lead">미로에서 무기를 먼저 찾으면 술래. 줍는 순간 벽이 무너지고 사냥이 시작됨.</p>
      <div class="btns">
        ${resume ? `<button id="resumeBtn" class="go">이어하기 · 라운드 ${resume.done + 1}/${total}</button>` : ''}
        <button id="newBtn" class="${resume ? 'ghost' : 'go'}">${resume ? '새 게임' : '게임 시작'}</button>
        ${onOnline ? '<button id="onlineBtn" class="ghost">친구와 온라인</button>' : ''}
      </div>
      ${noLock ? blocked : ''}
      ${weaponPicks(mode)}
      <p class="pickNote" id="pickNote"></p>
      ${shapePicks(shape)}
      ${segs(settings.diff, settings.rounds)}
      <details><summary>게임 방법</summary>
        <ol class="how">
          <li><b>탐색</b> 내 앞 부채꼴 안에서만 무기가 보임. ${CFG.P1_HINT}초에 구역 힌트, ${CFG.P1_REVEAL}초에 위치 공개.</li>
          <li><b>사냥</b> 술래는 ${CFG.P2_TIME}초 안에 최대한 처치. 벽을 넘는 스킬도 있음. 나머지는 스킬을 주워 쓰며 버티기.</li>
          <li><b>지도</b> 술래만 봄. 생존자 위치는 ${CFG.PING_EVERY}초마다 잠깐만 표시됨. 잡히면 다른 생존자를 관전.</li>
          <li><b>점수</b> 처치 ${CFG.SCORE_KILL}, 전멸 보너스 ${CFG.SCORE_ACE}, 생존 ${CFG.SCORE_SURVIVE}.</li>
        </ol>
        <div class="skills">${Object.values(SKILLS).map((k) => `<div><i class="slot" style="--c:${k.css}">${icon(k.id)}</i><span><b>${k.name}</b>${k.desc}</span></div>`).join('')}
          <div><i class="slot" style="--c:${OBJ.PORTAL_CSS}">${icon('portal')}</i><span><b>포털</b>반대편으로 이동. 대신 위치 노출, ${OBJ.PORTAL_SLOW_T}초 느려짐, ${OBJ.PORTAL_CD}초 닫힘</span></div></div>
        <p><b>술래 스킬</b> 무기마다 하나, 쓰고 나면 다시 참. 부순 벽은 라운드 끝까지 뚫려 있음.</p>
        <div class="skills">${Object.entries(HUNTER_SKILLS).map(([w, k]) => `<div><i class="slot" style="--c:#e4002b">${icon(k.id)}</i><span><b>${WEAPONS[w].name} · ${k.name}</b>${k.desc}. ${k.cd}초마다</span></div>`).join('')}</div>
        <p class="keys"><kbd>WASD</kbd> 이동 <kbd>마우스</kbd> 시점 <kbd>클릭</kbd> <kbd>Space</kbd> 공격·스킬 <kbd>우클릭</kbd> <kbd>F</kbd> 술래 스킬 <kbd>Q</kbd> <kbd>E</kbd> 회전 <kbd>P</kbd> 일시정지 <kbd>M</kbd> 소리</p>
      </details>
      <details><summary>소리와 마우스</summary><div class="sliders">${SLIDERS()}</div></details>
      <p class="muted">봇 3명과 겨룸. 키보드와 마우스 필요. 시작하면 커서가 사라지고 게임에 고정됨. <kbd>Esc</kbd>로 풀고 일시정지.</p>
    </div>`, 'menu');
    const note = (id) => { const p = PICKS.find((q) => q[0] === id); $('pickNote').innerHTML = p[3] ? `${p[2]}<br><span>${p[3]}</span>` : `${p[2]}<br><span>한 매치에 골고루 등장</span>`; };
    note(mode);
    const all = (name, fn) => { for (const r of this.el.overlay.querySelectorAll(`input[name=${name}]`)) r.onchange = () => fn(r.value); };
    all('mode', (v) => { onMode(v); note(v); });
    all('shape', onShape);
    all('diff', (v) => { settings.diff = v; saveSettings(); onPick(); });
    all('rounds', (v) => { settings.rounds = Number(v); saveSettings(); onPick(); });
    this.bindSliders(onChange);
    $('newBtn').onclick = onNew;
    if (onOnline) $('onlineBtn').onclick = () => onOnline();
    if (resume) $('resumeBtn').onclick = onResume;
    ($('resumeBtn') || $('newBtn')).focus({ preventScroll: true });
  }

  /** Make a room or join one. room = code from an invite link, text = why the last attempt ended. */
  online({ room, name, text, onCreate, onJoin, onBack }) {
    const field = (id, label, value, max, extra) => `<label class="field" for="${id}"><span>${label}</span><input id="${id}" type="text" maxlength="${max}" autocomplete="off" spellcheck="false" ${extra}></label>`;
    this.overlay(`<form class="card small" id="onForm">
      <h2>${room ? '초대받은 방' : '친구와 온라인'}</h2>
      ${text ? '<p class="blocked" role="alert" id="onText"></p>' : ''}
      ${field('nick', '닉네임', '', NAME_MAX, 'placeholder="친구에게 보일 이름"')}
      ${room ? `<p class="lead roomCode">${room}</p>
      <div class="btns"><button class="go" type="submit">들어가기</button><button id="backBtn" type="button" class="ghost">메뉴로</button></div>` : `
      <div class="btns"><button class="go" type="submit" id="makeBtn">방 만들기</button><button id="backBtn" type="button" class="ghost">메뉴로</button></div>
      <div class="joinRow">${field('code', '또는 방 코드로 들어가기', '', CODE_LEN, 'class="code" placeholder="ABCDE"')}<button id="joinBtn" type="button" class="ghost" disabled>들어가기</button></div>`}
      <p class="muted">4명까지. 빈자리는 봇이 채움. PC 크롬이나 엣지에서만 됨.</p>
    </form>`);
    if (text) $('onText').textContent = text;
    const nick = $('nick'), code = $('code');
    nick.value = name;
    $('onForm').onsubmit = (e) => {
      e.preventDefault();
      if (room) onJoin(room, nick.value);
      else if (code && document.activeElement === code) { if (isCode(code.value)) onJoin(code.value, nick.value); }
      else onCreate(nick.value);
    };
    $('backBtn').onclick = onBack;
    if (code) {
      code.oninput = () => { code.value = code.value.toUpperCase().replace(/[^A-Z]/g, ''); $('joinBtn').disabled = !isCode(code.value); };
      $('joinBtn').onclick = () => onJoin(code.value, nick.value);
    }
    nick.focus();
    nick.select();
  }

  connecting(onBack) {
    this.overlay(`<div class="card small"><h2>연결 중</h2><p class="lead">게임 서버에 들어가는 중…</p><div class="btns"><button id="backBtn" class="ghost">취소</button></div></div>`);
    $('backBtn').onclick = onBack;
  }

  /** Room before a match: who is here, the invite link, and the settings (only the host changes them). */
  lobby({ code, you, host, seats, names, opts, link, onOpts, onStart, onLeave, onTouch }) {
    const mine = you === host, here = seats.filter((q) => q?.on).length, bots = 4 - here;
    const focus = document.activeElement?.name || document.activeElement?.id, scroll = this.el.overlay.firstElementChild?.scrollTop || 0;
    const weapon = PICKS.find((p) => p[0] === opts.mode)[1], shape = SHAPES[opts.shape]?.name || '무작위';
    this.overlay(`<div class="sheet">
      <p class="label">방 코드</p>
      <h1 class="bigCode">${code}</h1>
      <div class="invite"><input id="link" type="text" readonly aria-label="초대 링크"><button id="copyBtn">링크 복사</button></div>
      <ul class="seats">${seats.map((q, i) => `<li class="${q?.on ? '' : 'bot'}"><span class="dot" style="background:${SEATS[i].css}"></span><b>${q?.on ? names[i] : '빈자리'}</b>
        <span>${[i === host && q?.on ? '방장' : '', i === you ? '나' : '', q?.on ? '' : '봇이 대신함'].filter(Boolean).join(' · ')}</span></li>`).join('')}</ul>
      <div class="btns">${mine ? `<button id="startBtn" class="go">시작${bots ? ` · 봇 ${bots}명 포함` : ''}</button>` : `<p class="wait"><b>${names[host] ?? ''}</b> 시작을 기다리는 중</p>`}<button id="leaveBtn" class="ghost">나가기</button></div>
      <p class="muted" id="lobbyNote" role="status"></p>
      ${mine ? `<div class="lobbyOpts">${weaponPicks(opts.mode)}${shapePicks(opts.shape)}${segs(opts.diff, opts.rounds)}</div>` : `<p class="lead">${opts.rounds}라운드 · 무기 ${weapon} · 미로 ${shape} · 봇 ${DIFFS[opts.diff].name}</p>`}
    </div>`, 'menu');
    this.el.overlay.firstElementChild.scrollTop = scroll;
    $('link').value = link;
    $('link').onclick = (e) => e.target.select();
    $('copyBtn').onclick = async () => {
      onTouch();
      try { await navigator.clipboard.writeText(link); } catch { $('link').select(); document.execCommand('copy'); } // plain http addresses have no clipboard API
      $('copyBtn').textContent = '복사됨';
    };
    $('leaveBtn').onclick = onLeave;
    if (!mine) return;
    $('startBtn').onclick = onStart;
    const all = (key, fn) => { for (const r of this.el.overlay.querySelectorAll(`input[name=${key}]`)) r.onchange = () => fn(r.value); };
    all('mode', (mode) => onOpts({ mode }));
    all('shape', (v) => onOpts({ shape: v }));
    all('diff', (diff) => onOpts({ diff }));
    all('rounds', (v) => onOpts({ rounds: Number(v) }));
    const back = focus && (this.el.overlay.querySelector(`input[name="${focus}"]:checked`) || $(focus));
    (back || $('startBtn')).focus({ preventScroll: true });
  }

  lobbyNote(text) { const el = $('lobbyNote'); if (el) el.textContent = text; }

  pause({ round, online, onResume, onQuit, onChange }) {
    this.overlay(`<div class="card small">
      <h2>${online ? '메뉴' : '일시정지'}</h2>
      <p class="lead">${round}</p>
      <div class="sliders">${SLIDERS()}</div>
      <div class="btns"><button id="goBtn" class="go">계속하기</button><button id="quitBtn" class="ghost">${online ? '방 나가기' : '메뉴로'}</button></div>
      <p class="muted">${online ? '온라인에서는 멈추지 않음. 나가면 봇이 대신하고, 같은 링크로 다시 들어올 수 있음.' : '메뉴로 나가면 끝난 라운드 점수는 남고, 이번 라운드는 처음부터.'}</p>
    </div>`);
    this.bindSliders(onChange);
    $('goBtn').onclick = onResume;
    $('quitBtn').onclick = onQuit;
    $('goBtn').focus();
  }

  results(info) {
    const rows = [...info.rows].sort((a, b) => b.score - a.score), top = Math.max(1, rows[0].score);
    this.overlay(`<div class="card">
      <p class="sub">라운드 ${info.round}/${info.rounds} · ${info.weapon} · ${info.reason}</p>
      <h2 class="${info.good ? 'good' : ''}">${info.title}</h2>
      <div class="board">${rows.map((r) => `<div class="${r.human ? 'me' : ''}">
        <span class="who"><span class="dot" style="background:${r.css}"></span><b>${r.name}</b>${r.role === '술래' ? '<span class="tag">술래</span>' : ''}</span>
        <span class="did">${r.outcome}</span><span class="plus">+${r.pts}</span><b class="sum">${r.score}</b>
        <span class="bar"><i style="background:${r.css};--from:${((r.score - r.pts) / top).toFixed(3)};--to:${(r.score / top).toFixed(3)}"></i></span></div>`).join('')}</div>
      <p class="next"><b>클릭하면 ${info.last ? '최종 결과' : '다음 라운드'}</b> <span class="muted" id="countdown"></span></p>
    </div>`, 'soft');
  }

  countdown(n) {
    const el = $('countdown');
    if (el) el.textContent = `${n}초 후 자동 진행`;
  }

  /** Online the next round comes by itself, for everyone together. */
  autoNext() { const el = this.el.overlay.querySelector('.next b'); if (el) el.textContent = '모두 함께 넘어감'; }

  final(rank, st, rounds, onAgain, onMenu, [again, menu] = ['다시 하기', '메뉴로']) {
    const top = Math.max(1, rank[0].score), win = rank[0];
    const stat = (v, t) => `<div><b>${v}</b><span>${t}</span></div>`;
    this.overlay(`<div class="card">
      <p class="sub">${rounds}라운드 끝</p>
      <h2 class="${win.human ? 'good' : ''}">${win.human ? '우승!' : `${win.name} 우승`}</h2>
      <div class="podium">${rank.map((p, i) => `<div class="${p.human ? 'me' : ''}" style="--h:${(p.score / top).toFixed(3)};--c:${p.css}"><b>${p.score}</b><i>${i + 1}</i><span>${p.name}</span></div>`).join('')}</div>
      <div class="stats">${stat(st.kills, '처치')}${stat(`${st.hunts}번`, '술래')}${stat(st.runs ? `${st.survived}/${st.runs}` : '—', '생존')}${stat(st.skills, '스킬 사용')}</div>
      <div class="btns"><button id="againBtn" class="go">${again}</button><button id="menuBtn" class="ghost">${menu}</button></div>
    </div>`);
    $('againBtn').onclick = onAgain;
    $('menuBtn').onclick = onMenu;
    $('againBtn').focus();
  }
}
