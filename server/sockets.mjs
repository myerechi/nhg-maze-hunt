// WebSocket side of the room server for plain Node.js, without dependencies: just the part of RFC 6455 the
// game needs (text messages, ping, close). Meant for playing from your own PC.
import { createHash, randomInt } from 'node:crypto';
import { Room } from './room.js';
import { Session, EMPTY_MS, NO_ROOM } from './session.js';
import { CODE_CHARS, CODE_LEN, isCode } from '../prototype-web/src/proto.js';

const MAX = 16 * 1024;           // bytes per message
const ROOMS_MAX = 50;
const now = () => performance.now();

function frame(op, data) {
  const n = data.length, head = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255]) : Buffer.alloc(10);
  if (n >= 65536) { head[0] = 0x80 | op; head[1] = 127; head.writeBigUInt64BE(BigInt(n), 2); }
  return Buffer.concat([head, data]);
}

/** Wraps an upgraded socket: calls onText(string) and onClose() once. */
function wrap(socket, head, onText, onClose) {
  let buf = head, parts = [], size = 0, open = true, alive = true;
  const end = () => { if (!open) return; open = false; clearInterval(beat); onClose(); setTimeout(() => socket.destroy(), 200); };
  const write = (op, data) => { if (open && !socket.destroyed) socket.write(frame(op, data)); };
  const close = () => { write(8, Buffer.from([3, 232])); setTimeout(end, 200); };
  const read = () => {
    while (open && buf.length >= 2) {
      const fin = buf[0] & 128, op = buf[0] & 15, masked = buf[1] & 128;
      let n = buf[1] & 127, at = 2;
      if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); at = 4; } else if (n === 127) return end(); // far too big
      if (!masked || (buf[0] & 0x70) || n + size > MAX) return end();
      if (buf.length < at + 4 + n) return;
      const mask = buf.subarray(at, at + 4), data = Buffer.from(buf.subarray(at + 4, at + 4 + n));
      for (let i = 0; i < n; i++) data[i] ^= mask[i & 3];
      buf = buf.subarray(at + 4 + n);
      if (op === 8) { write(8, data.subarray(0, 2)); socket.end(); return end(); }
      if (op === 9) write(10, data);
      else if (op === 10) alive = true;
      else if (op <= 2) {
        parts.push(data);
        size += n;
        if (fin) { const text = Buffer.concat(parts).toString('utf8'); parts = []; size = 0; onText(text); }
      } else return end();
    }
  };
  const beat = setInterval(() => { if (!alive) { end(); return; } alive = false; write(9, Buffer.alloc(0)); }, 15_000);
  socket.setNoDelay(true);
  socket.setTimeout(0);
  socket.on('data', (d) => { buf = buf.length ? Buffer.concat([buf, d]) : d; read(); });
  socket.on('error', end);
  socket.on('close', end);
  queueMicrotask(read);
  return {
    send: (text) => { if (socket.writableLength > 1 << 20) end(); else write(1, Buffer.from(text)); }, // hopelessly behind: drop it
    close,
  };
}

/** Adds online rooms to an http server at /ws?room=new or /ws?room=CODE. */
export function addRooms(server) {
  const rooms = new Map();
  let timer = null;
  const wake = () => {
    timer ??= setInterval(() => {
      const t = now();
      for (const [code, r] of rooms) {
        if (r.people) r.emptyAt = 0;
        else if (!r.emptyAt) r.emptyAt = t;
        else if (t - r.emptyAt > EMPTY_MS) { rooms.delete(code); continue; }
        try { r.tick(t); } catch (err) { console.error(`room ${code}:`, err); rooms.delete(code); for (const s of r.seats) s?.conn?.close(); }
      }
      if (!rooms.size) { clearInterval(timer); timer = null; }
    }, 1000 / 30);
  };
  const open = () => {
    let code;
    do code = Array.from({ length: CODE_LEN }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join(''); while (rooms.has(code));
    const r = new Room(code);
    rooms.set(code, r);
    wake();
    return r;
  };

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://x'), key = req.headers['sec-websocket-key'];
    let from = null;
    try { from = new URL(req.headers.origin).host; } catch { /* no origin */ }
    // Only pages served by this very server may connect, not any website the player happens to have open.
    if (url.pathname !== '/ws' || !key || from !== req.headers.host) { socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
    const accept = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const want = url.searchParams.get('room');
    const find = () => {
      if (want !== 'new') return (isCode(want) && rooms.get(want)) || NO_ROOM;
      return rooms.size < ROOMS_MAX ? open() : '지금은 방을 더 만들 수 없음';
    };
    const conn = wrap(socket, head, (text) => session.text(text), () => session.gone());
    const session = new Session(conn, find, now);
  });
  return rooms;
}
