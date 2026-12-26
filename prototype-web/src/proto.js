// What the browser and the room server agree on. All messages are JSON.
//
// Browser -> server
//   { m: 'hi', v, token, name }   first message; the token gets the same seat back after a lost connection
//   { m: 'opts', rounds, mode, shape, diff }  host only
//   { m: 'start' }                host only
//   { m: 'ping' }                 every 15 s, so the server knows the browser is still there
//   { m: 'c', a: [cmd, ...] }     movement, a cmd per STEP: [seq, phaseId, a, b, yaw, pitch, fire, seenAt]
//                                 phase 1: a = direction 0..3 or -1. Phase 2: a = forward, b = right.
//                                 fire = 1 attack / use skill, 2 the hunter's skill, 3 both
//                                 seenAt = server time (ms) of the picture the player was looking at
// Server -> browser
//   { m: 'room', ... } seats and settings, { m: 'round', ... } a round in full, { m: 's', ... } state 30 times
//   a second, { m: 'final', ... } the end of a match, { m: 'err', text } then the connection closes
export const PROTO = 2;
/** Room server on the internet for pages hosted without their own, '' = none. See server/worker.js. */
export const SERVER = 'https://nhg-rooms.mazehunt.workers.dev';
export const STEP = 1 / 60;      // s of movement per command
export const NAME_MAX = 10;
export const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // no I, L, O: easy to read out loud
export const CODE_LEN = 5;
export const isCode = (s) => typeof s === 'string' && s.length === CODE_LEN && [...s].every((c) => CODE_CHARS.includes(c));

const PHASES = ['ready', 'phase1', 'transition', 'phase2', 'results'];
/** Number of a phase of a round, so that commands meant for an earlier phase are ignored. */
export const phaseId = (round, state) => round * 8 + PHASES.indexOf(state);

/** Names end up in HTML, so they never contain markup, on either side. */
export const cleanName = (s) => [...String(s ?? '').normalize('NFC').replace(/[\p{C}<>&"'`]/gu, '').replace(/\s+/g, ' ').trim()].slice(0, NAME_MAX).join('').trim();
