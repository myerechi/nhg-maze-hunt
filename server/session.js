// What every connection goes through before and while it is in a room, whatever host it arrives at.
import { MSG_RATE } from './room.js';

export const MSG_MAX = 16 * 1024;  // characters per message
export const EMPTY_MS = 60_000;    // an empty room is kept this long, so everyone can reconnect
const SILENT_MS = 150_000;         // browsers report in every 15 s (every minute from a background tab)

export const NO_ROOM = '방을 찾을 수 없음. 링크가 오래됐거나 방이 닫힘.';

export class Session {
  /** conn: { send(text), close() }, find(): the room to join, or a text saying why there is none. */
  constructor(conn, find, now) {
    Object.assign(this, { conn, find, now, room: null, seat: null, sec: 0, count: 0, heard: now(), over: false });
  }

  /** A message arrived. */
  text(text) {
    if (this.over) return;
    this.heard = this.now();
    const s = Math.floor(this.heard / 1000);
    if (s !== this.sec) { this.sec = s; this.count = 0; }
    let msg = null;
    if (++this.count <= MSG_RATE && typeof text === 'string' && text.length <= MSG_MAX) try { msg = JSON.parse(text); } catch { /* not ours */ }
    if (!msg || typeof msg !== 'object') { this.drop(); return; }
    if (this.seat) { this.room.message(this.seat, msg); return; }
    if (msg.m !== 'hi') { this.drop(); return; }
    const room = this.find();
    if (typeof room === 'string') { this.conn.send(JSON.stringify({ m: 'err', text: room })); this.drop(); return; }
    this.room = room;
    this.seat = room.join(this.conn, msg);
    if (!this.seat) this.over = true; // the room said why and hung up
  }

  /** Hang up. */
  drop() { this.conn.close(); this.gone(); }

  /** The connection is closed. */
  gone() {
    if (this.over) return;
    this.over = true;
    if (this.seat) this.room.leave(this.seat, this.conn);
  }

  silent() { return this.now() - this.heard > SILENT_MS; }
}
