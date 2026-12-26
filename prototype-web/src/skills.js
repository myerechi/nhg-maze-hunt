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

// The hunter's skill comes with the weapon and recharges. Every one of them deals with walls: a hunter
// can always get at someone who is right behind one. Only inner walls break, and they stay broken.
export const HUNTER_SKILLS = {
  knife: { id: 'rush', name: '벽 돌진', desc: '벽을 부수며 돌진', cd: 8, time: 0.45, speed: 26 / CFG.TILE, walls: 2, reach: 3.6, tip: '돌진 방향에서 옆으로 피하기' },
  gun: { id: 'xray', name: '투시', desc: '2.5초간 벽 너머 보기 · 총알이 벽 관통', cd: 22, time: 2.5, pierce: 1.7, tip: '잠깐 동안 벽 뒤도 위험' },
  shotgun: { id: 'breach', name: '벽 폭파', desc: '앞쪽 벽을 폭파', cd: 8, walls: 2, reach: 3.5, tip: '벽에서 떨어지기' },
  axe: { id: 'smash', name: '파쇄 투척', desc: '벽을 뚫고 날아가는 도끼', cd: 9, walls: 2, reach: 3.8, tip: '벽 뒤도 위험' },
};
export const HUNTER_SKILL_FIRST = 3; // s into the chase until the first use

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
