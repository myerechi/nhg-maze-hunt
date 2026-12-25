// Boot: build the world and run the frame loop.
import { World } from './world.js';
import { Hud } from './hud.js';
import { Input } from './input.js';
import { Sfx } from './audio.js';
import { Game } from './game.js';

function fail(err) {
  const o = document.getElementById('overlay');
  const msg = String((err && err.message) || err).replace(/[&<>"']/g, '');
  o.innerHTML = `<div class="card"><h2>실행할 수 없음</h2><p class="lead">이 브라우저에서 3D(WebGL)를 켤 수 없음.</p><p class="muted">${msg}</p></div>`;
  o.className = 'show';
}

function start(data) {
  const canvas = document.getElementById('game');
  let game;
  try {
    game = new Game(new World(canvas), new Hud(), new Input(canvas), new Sfx(), data || {});
  } catch (err) {
    fail(err);
    return;
  }
  window.__game = game; // handy for debugging from the console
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
