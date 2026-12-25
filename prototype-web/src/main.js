// Boot: build the world and run the frame loop.
import { World } from './world.js';
import { Hud } from './hud.js';
import { Input } from './input.js';
import { Sfx } from './audio.js';
import { Game } from './game.js';
import { OnlineGame, findServer } from './online.js';
import { settings, saveSettings } from './settings.js';
import { isCode, cleanName } from './proto.js';

function fail(err) {
  const o = document.getElementById('overlay');
  const msg = String((err && err.message) || err).replace(/[&<>"']/g, '');
  o.innerHTML = `<div class="card"><h2>실행할 수 없음</h2><p class="lead">이 브라우저에서 3D(WebGL)를 켤 수 없음.</p><p class="muted">${msg}</p></div>`;
  o.className = 'show';
}

function start(data) {
  const canvas = document.getElementById('game');
  let game, parts;
  try {
    parts = [new World(canvas), new Hud(), new Input(canvas), new Sfx()];
    game = new Game(...parts, data || {});
  } catch (err) {
    fail(err);
    return;
  }
  window.__game = game; // handy for debugging from the console
  const use = (g) => { game = window.__game = g; };

  // Online rooms, on pages that are served together with a room server. An invite link ends in #CODE.
  const hud = parts[1];
  const invited = () => { const c = location.hash.slice(1).toUpperCase(); return isCode(c) ? c : null; };
  let server = null;
  const solo = () => {
    history.replaceState(null, '', location.pathname + location.search);
    use(new Game(...parts, {}, () => lobby()));
  };
  const enter = (room, name) => {
    settings.name = cleanName(name);
    saveSettings();
    parts[3].init();
    const g = new OnlineGame(...parts, { url: server, room, name: settings.name, onLeave: (text) => { solo(); if (text) lobby(null, text); } });
    const seen = g.got_room.bind(g);
    g.got_room = (m) => { if (invited() !== m.code) history.replaceState(null, '', `#${m.code}`); seen(m); };
    use(g);
  };
  const lobby = (room = null, text = '') => hud.online({
    room, text, name: settings.name, onCreate: (name) => enter('new', name), onJoin: enter, onBack: solo,
  });
  const visit = () => { if (server && invited() && !(game instanceof OnlineGame)) lobby(invited()); };
  findServer().then((url) => {
    server = url;
    if (!url || game.state !== 'menu') return;
    game.onOnline = () => lobby();
    game.showMenu(game.resume);
    visit();
  });
  addEventListener('hashchange', visit);

  window.claude?.hot?.snapshot?.(() => game.snapshot());
  let last = performance.now(), reported = false;
  const frame = (now) => {
    requestAnimationFrame(frame); // keep the loop alive even if one frame throws
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    try {
      game.frame(dt);
    } catch (err) {
      if (!reported) console.error(err);
      reported = true;
    }
  };
  requestAnimationFrame(frame);
}

const hot = window.claude?.hot;
if (hot?.ready) hot.ready(start);
else start(hot?.data ?? {});
