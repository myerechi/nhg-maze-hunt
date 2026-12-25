// The room server on Cloudflare: every room is one Durable Object, which exists only while it is used.
// Settings are in wrangler.jsonc. Same rooms as server/sockets.mjs, which runs them on an ordinary PC.
import { Room } from './room.js';
import { Session, EMPTY_MS, NO_ROOM } from './session.js';
import { CODE_CHARS, CODE_LEN, isCode } from '../prototype-web/src/proto.js';

const TICK_MS = 1000 / 30;
const newCode = () => {
  let code = '';
  while (code.length < CODE_LEN) {
    const b = crypto.getRandomValues(new Uint8Array(1))[0];
    if (b < 256 - (256 % CODE_CHARS.length)) code += CODE_CHARS[b % CODE_CHARS.length]; // every letter equally likely
  }
  return code;
};

export default {
  async fetch(req, env) {
    const url = new URL(req.url), origin = req.headers.get('Origin');
    // Only the game's own pages may connect, not any website a player happens to have open.
    const allowed = env.ORIGINS.split(' ').includes(origin);
    if (url.pathname === '/online') {
      return Response.json({ rooms: true }, { headers: { 'Cache-Control': 'no-store', Vary: 'Origin', ...(allowed && { 'Access-Control-Allow-Origin': origin }) } });
    }
    if (url.pathname !== '/ws') return new Response('NHG room server', { status: 404 });
    if (!allowed) return new Response('Forbidden', { status: 403 });
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('WebSocket only', { status: 426 });
    const want = url.searchParams.get('room'), make = want === 'new';
    if (!make && !isCode(want)) return new Response('No such room', { status: 404 });
    for (let i = 0; i < 4; i++) {
      const code = make ? newCode() : want;
      // No location hint: the room then starts next to where its first player enters Cloudflare's network. From
      // Korea that is often the US west coast, and a room in Asia would mean crossing the Pacific twice.
      const room = env.ROOMS.get(env.ROOMS.idFromName(code));
      const res = await room.fetch(`https://room/${make ? 'new' : 'join'}/${code}`, { headers: { Upgrade: 'websocket' } });
      if (res.status !== 409) return res; // 409: this code is taken
    }
    return new Response('Busy', { status: 503 });
  },
};

export class GameRoom {
  constructor() {
    this.room = null;
    this.sessions = new Set();
    this.timer = null;
  }

  async fetch(req) {
    const [, how, code] = new URL(req.url).pathname.split('/');
    if (how === 'new') {
      if (this.room) return new Response(null, { status: 409 });
      this.room = new Room(code);
      this.run();
    }
    const { 0: client, 1: ws } = new WebSocketPair();
    ws.accept();
    const conn = {
      send: (text) => { try { ws.send(text); } catch { /* closing */ } },
      close: () => { try { ws.close(1000); } catch { /* closed already */ } },
    };
    const s = new Session(conn, () => this.room ?? NO_ROOM, Date.now);
    this.sessions.add(s);
    const end = () => { this.sessions.delete(s); s.gone(); conn.close(); };
    ws.addEventListener('message', (e) => this.guard(() => s.text(e.data)));
    ws.addEventListener('close', () => this.guard(end));
    ws.addEventListener('error', () => this.guard(end));
    return new Response(null, { status: 101, webSocket: client });
  }

  run() {
    let slow = 0;
    this.timer = setInterval(() => this.guard(() => {
      const r = this.room, t = Date.now();
      if (++slow % 300 === 0) for (const s of this.sessions) if (s.silent()) s.drop();
      if (r.people) r.emptyAt = 0;
      else if (!r.emptyAt) r.emptyAt = t;
      else if (t - r.emptyAt > EMPTY_MS) { this.stop(); return; }
      r.tick(t);
    }), TICK_MS);
  }

  /** A bug in one room must not leave it running half broken. */
  guard(fn) {
    try { fn(); } catch (err) {
      console.error(err);
      this.stop();
    }
  }

  stop() {
    clearInterval(this.timer);
    this.room = null;
    for (const s of this.sessions) s.conn.close();
    this.sessions.clear();
  }
}
