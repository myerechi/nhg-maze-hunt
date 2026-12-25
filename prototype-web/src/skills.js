// Runner-only objects of the 3D hunt: skill orbs (pick one up, use it with a click) and a portal pair.
// Units: metres and seconds. Balance is checked with `node tools/balance.mjs`.
import { CFG } from './config.js';

export const SKILLS = {
  dash: { id: 'dash', name: '질주', desc: '2.5초간 1.5배 속도', color: 0xffb000, css: '#ffb000', time: 2.5, mult: 1.5 },
  smoke: { id: 'smoke', name: '연막', desc: '6초간 시야 차단', color: 0x6b7280, css: '#6b7280', time: 6, r: 5.5 / CFG.TILE },
  trap: { id: 'trap', name: '덫', desc: '밟은 술래 2.5초 느려짐', color: 0x9b4dff, css: '#9b4dff', r: 1.7 / CFG.TILE, slow: 0.2, slowT: 2.5, arm: 0.4 },
  shield: { id: 'shield', name: '보호막', desc: '5초간 공격 한 번 막음', color: 0x12b5e5, css: '#12b5e5', time: 5 },
};
export const SKILL_IDS = Object.keys(SKILLS);

export const OBJ = {
  ORBS: 12,                 // orbs on the map at once
  ORB_RESPAWN: 2,           // s until a taken orb is replaced somewhere else
  PICK_R: 1.5 / CFG.TILE,
  PORTAL_R: 1.3 / CFG.TILE,
  // Price of a portal trip: the exit shows on the hunter's map at once, the runner stumbles out slowly,
  // and the pair stays shut for everybody for a while.
  PORTAL_CD: 14,            // s both portals stay closed after a trip
  PORTAL_SLOW: 0.5, PORTAL_SLOW_T: 2.5, // speed factor and duration after coming out
  PORTAL_GAP: 9,            // tiles between the two portals
  PORTAL_COST: 6,           // how much bots dislike that price (tiles)
  PORTAL_COLOR: 0x00a884,
  PORTAL_CSS: '#00a884',
};
