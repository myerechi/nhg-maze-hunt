// Weapon definitions. One weapon spawns per round; whoever picks it up hunts with it.
// Balance is checked with `node tools/balance.mjs` (thousands of simulated hunts): keep the average
// kills per hunt close to each other when changing a number here.
// Units: metres, seconds, degrees. Tile values are derived at the bottom.
import { CFG } from './config.js';

export const WEAPONS = {
  gun: {
    id: 'gun', kind: 'gun', name: '권총', obj: '권총을',
    ammo: 4,
    speed: 1.03,             // hunter speed relative to runners: the longer the reach, the slower
    cd: 0.35, botCd: 0.9,    // s between attacks
    reachM: CFG.SHOT_RANGE * CFG.TILE,
    threatCost: 7,           // how strongly runner bots avoid tiles this weapon can reach
    aimSlow: 0.8,            // bot hunters slow down while aiming
    pro: '사거리 제한 없음', con: '가장 느림 · 4발 다 쓰면 라운드 끝',
    runnerTip: '시야에서 벗어나기',
  },
  knife: {
    id: 'knife', kind: 'melee', name: '칼', obj: '칼을',
    ammo: 0,                 // 0 = unlimited
    speed: 1.28,
    cd: 0.6,
    reachM: 2.2, arc: 40,    // half angle of the swing
    missSlow: 0.5, missT: 0.9, // after a miss: speed factor and duration
    hitSlow: 0.3, hitT: 1.5,  // after a kill: long recovery so groups are not wiped at once
    threatM: 10, threatCost: 0,
    aimSlow: 1,
    pro: '가장 빠름 · 무제한', con: '코앞까지 붙어야 함 · 휘두르면 느려짐',
    runnerTip: '거리 벌리기, 휘두른 직후가 기회',
  },
  shotgun: {
    id: 'shotgun', kind: 'blast', name: '산탄총', obj: '산탄총을',
    ammo: 3,
    speed: 1.17,
    cd: 1.6,
    reachM: 12, spread: 7,   // half angle; everyone inside the cone is hit
    threatCost: 7,
    aimSlow: 1,
    pro: '넓게 퍼짐 · 한 발에 여러 명', con: '12m까지만 닿음 · 3발',
    runnerTip: '12m 밖이면 안전',
  },
  axe: {
    id: 'axe', kind: 'throw', name: '투척 도끼', obj: '투척 도끼를',
    ammo: 0,
    speed: 1.22,
    cd: 0.9,                 // also the wait after picking it up again
    reachM: 18,              // useful range (the axe drops with gravity)
    flySpeed: 24, gravity: 6, hitRM: 0.8, pickRM: 1.4,
    threatCost: 7,
    aimSlow: 1,
    pro: '멀리 던짐 · 무제한', con: '하나뿐, 던지면 주우러 가야 함',
    runnerTip: '직선 통로 피하기, 던진 직후가 기회',
  },
};

export const WEAPON_IDS = Object.keys(WEAPONS);

const D2R = Math.PI / 180;
export function derive(w) {
  w.reach = w.reachM / CFG.TILE;                                  // tiles
  w.threat = (w.threatM ?? w.reachM) / CFG.TILE;                  // tiles: runner warning range
  if (w.arc) w.arcR = w.arc * D2R;
  if (w.spread) w.tanSpread = Math.tan(w.spread * D2R);
  if (w.hitRM) w.hitR = w.hitRM / CFG.TILE;
  if (w.pickRM) w.pickR = w.pickRM / CFG.TILE;
}
Object.values(WEAPONS).forEach(derive);

/** Weapon for every round of a match: each weapon once in random order before any repeats. */
export function makeDeck(mode, rounds, rand = Math.random) {
  if (WEAPONS[mode]) return Array(rounds).fill(mode);
  const deck = [];
  while (deck.length < rounds) {
    const bag = [...WEAPON_IDS];
    for (let i = bag.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [bag[i], bag[j]] = [bag[j], bag[i]];
    }
    if (deck.length && bag[0] === deck[deck.length - 1]) bag.push(bag.shift());
    deck.push(...bag);
  }
  return deck.slice(0, rounds);
}
