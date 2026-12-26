// Tuning values for the prototype.
// Units: "tiles" = maze grid tiles, seconds, metres (3D only).
export const CFG = {
  // Maze (outer shapes and sizes live in shapes.js)
  BRAID: 0.45,             // share of dead ends opened into loops
  // 3D scale
  TILE: 4.0,               // metres per tile = corridor width in 3D
  WALL_H: 3.6,
  EYE_H: 1.6,
  BODY_H: 1.75,
  // Phase 1: 2D search
  READY: 2.1,              // s: 3-2-1 before everyone may move
  P1_SPEED: 5.0,           // tiles/s
  VIEW_ANGLE: 90,          // vision cone, degrees
  VIEW_RANGE: 7,           // tiles
  P1_HINT: 15,             // s until the hint zone shows
  P1_REVEAL: 25,           // s until everyone sees the item
  P1_MAX: 40,              // s until the nearest player gets the item anyway
  HINT_RADIUS: 3.5,        // tiles
  // Transition
  TRANSITION: 2.8,         // s: camera swoop + wall collapse
  COLLAPSE_RATIO: 0.3,     // share of inner wall tiles that fall
  COLLAPSE_FALLOFF: 6,     // tiles: collapse is densest around the pickup point
  DETOUR_MAX: 12,          // steps: a wall that takes longer than this to walk around falls too
  // Phase 2: 3D hunt
  P2_TIME: 55,
  P2_SPEED_M: 6.5,         // m/s
  HUNTER_FREEZE: 2,        // s the hunter waits once phase 2 starts (runners grab a skill)
  PING_EVERY: 5,           // s between the moments the hunter's map shows where the survivors are
  PING_SHOW: 2.5,          // s those marks stay (they do not move)
  PLAYER_R_M: 0.4,         // collision radius vs walls, metres (players never block each other)
  HIT_R_M: 0.5,            // hitbox radius, metres
  SHOT_RANGE: 18,          // tiles (weapon values live in weapons.js)
  MOUSE_SENS: 0.002,       // rad per mouse count at sensitivity 100 (constant, no acceleration or smoothing)
  // Bots
  BOT_REACT: [0.45, 0.8],  // s before a bot hunter fires at a newly seen target
  BOT_AIM_ERR: 0.05,       // rad, spread of a bot hunter's aim (shotgun, axe)
  BOT_TURN: 7,             // rad/s
  // Match
  RESULTS_TIME: 6,
  SCORE_KILL: 100,
  SCORE_ACE: 100,
  SCORE_SURVIVE: 60,
};

// Derived values in tile units, used by the game logic.
CFG.P2_SPEED = CFG.P2_SPEED_M / CFG.TILE;   // tiles/s
CFG.PLAYER_R = CFG.PLAYER_R_M / CFG.TILE;   // tiles
CFG.HIT_R = CFG.HIT_R_M / CFG.TILE;         // tiles
