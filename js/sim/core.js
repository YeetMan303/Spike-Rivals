// Spikeline Volleyball: shared constants, geometry and ball physics helpers.
// Pure JS, no DOM. World: x across (-4.5..4.5), y up, z along (team 0 on z>0, team 1 on z<0), net at z=0.

export const G = 9.81;
export const DT = 1 / 60;
export const BALL_R = 0.105;
export const netHeight = (division) => division === 'girls' ? 2.24 : 2.43;
export const COURT = { halfW: 4.5, halfL: 9, netH: netHeight('boys'), netBottom: 1.43, attack: 3, antennaH: 0.8 };
// Beach 2v2 plays on a smaller court (8 m x 16 m, no attack line). createMatch calls this for every
// match, so COURT always matches the match being played (one match runs at a time per page).
// cfg.bigCourt (indoor only): a bigger court, 10.8 m x 21.6 m. The sim keeps its team-local numbers
// in regulation metres ("logical" units) and toWorld/toLocal stretch them: x by BIG_KX, and z past the
// first metre from the net by BIG_KZ, so net play (blocks, quick sets, take-offs) stays as it was.
export const BIG = { kx: 1.2, kz: (10.8 - 1) / 8, near: 1 };
export function setCourt(beach, big = false, division) {
  const b = !beach && !!big;
  COURT.division = division;
  COURT.netH = netHeight(division);
  COURT.netBottom = COURT.netH - 1;
  Object.assign(COURT, beach ? { halfW: 4, halfL: 8, attack: 0, beach: true, big: false }
    : { halfW: b ? 4.5 * BIG.kx : 4.5, halfL: b ? 10.8 : 9, attack: b ? stretchZ(3, true) : 3, beach: false, big: b });
  return COURT;
}
function stretchZ(lz, big) {
  if (!big) return lz;
  const a = Math.abs(lz);
  return a <= BIG.near ? lz : Math.sign(lz) * (BIG.near + (a - BIG.near) * BIG.kz);
}
function squeezeZ(z, big) {
  if (!big) return z;
  const a = Math.abs(z);
  return a <= BIG.near ? z : Math.sign(z) * (BIG.near + (a - BIG.near) / BIG.kz);
}
export const ROLES = ['S', 'OH1', 'MB1', 'OPP', 'OH2', 'MB2', 'L'];
export const BACK_SLOTS = [0, 4, 5];   // rotation slots 1, 5, 6 (index 0..5 = slots 1..6)
export const FRONT_SLOTS = [1, 2, 3];  // slots 2 (right front), 3 (middle front), 4 (left front)

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const sideSign = (team) => (team === 0 ? 1 : -1);
export const hyp = (x, z) => Math.sqrt(x * x + z * z);

// Team-local coordinates: lx = right of a player facing the net, lz = distance from the net into own court.
// On the big court these map logical (regulation) metres to world metres and back.
export function toWorld(team, lx, lz) {
  const s = sideSign(team);
  if (COURT.big) return { x: s * lx * BIG.kx, z: s * stretchZ(lz, true) };
  return { x: s * lx, z: s * lz };
}
export function toLocal(team, x, z) {
  const s = sideSign(team);
  if (COURT.big) return { lx: s * x / BIG.kx, lz: s * squeezeZ(z, true) };
  return { lx: s * x, lz: s * z };
}
// Which half a world z lies on (team index), net counts as team 0.
export const sideOfZ = (z) => (z >= 0 ? 0 : 1);

// Small deterministic RNG (mulberry32) so tests can be seeded.
export function makeRng(seed = 12345) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// [jumpserve] Topspin: ball.ts (m/s^2, >= 0) is an extra downward pull (Magnus-like dip) on a jump
// topspin serve, cleared on the first touch. Every ballistic helper below uses gOf(ball).
export const gOf = (b) => G + (b && b.ts > 0 ? b.ts : 0);

// Velocity that carries a ballistic point from `from` to `to` in time T (g: total downward accel).
export function solveLaunch(from, to, T, g = G) { // [jumpserve] g
  return {
    vx: (to.x - from.x) / T,
    vy: (to.y - from.y + 0.5 * g * T * T) / T,
    vz: (to.z - from.z) / T,
  };
}

// Ball position after t seconds of free flight.
export function ballAt(b, t) {
  return { x: b.x + b.vx * t, y: b.y + b.vy * t - 0.5 * gOf(b) * t * t, z: b.z + b.vz * t }; // [jumpserve] gOf
}

// Time until the ball, falling, passes height h. Negative = it already passed (seconds ago).
// Returns null if the ball never reaches that height.
export function timeToHeightDown(b, h) {
  const g = gOf(b); // [jumpserve]
  const disc = b.vy * b.vy + 2 * g * (b.y - h);
  if (disc < 0) return null;
  return (b.vy + Math.sqrt(disc)) / g;
}

// Height at which a ballistic path crosses the net plane (z = 0); null if it never does going forward.
export function netCrossing(from, v) {
  if (Math.abs(v.vz) < 1e-6) return null;
  const t = -from.z / v.vz;
  if (t <= 0) return null;
  const g = gOf(v.ts !== undefined ? v : from); // [jumpserve] topspin from the velocity, else the ball
  return { t, x: from.x + v.vx * t, y: from.y + v.vy * t - 0.5 * g * t * t };
}

export function apexHeight(b) {
  if (b.vy <= 0) return b.y;
  return b.y + (b.vy * b.vy) / (2 * gOf(b)); // [jumpserve] gOf
}

// Where the ball would hit the floor if nothing touches it (ignores the net).
export function predictLanding(b) {
  const t = timeToHeightDown(b, BALL_R);
  if (t === null) return { x: b.x, z: b.z, t: 0 };
  return { x: b.x + b.vx * Math.max(0, t), z: b.z + b.vz * Math.max(0, t), t };
}

export const inCourt = (x, z) => Math.abs(x) <= COURT.halfW + BALL_R && Math.abs(z) <= COURT.halfL + BALL_R;

// Skill from a 1..10 rating, 0.42..1.0
export const skill = (r) => 0.355 + clamp(r, 1, 10) * 0.0645;

export function playerHeight(team, ri) {
  return team?.roster?.[ri]?.look?.height ?? 1.9;
}
// Standing reach with one arm up (approx 1.33 x height).
export const standReach = (h) => h * 1.33;
// Jump height in metres from a jump rating.
export const jumpHeight = (r) => 0.55 + clamp(r, 1, 10) * 0.05;
// Top running speed from speed rating.
export const runSpeed = (r) => 4.2 + clamp(r, 1, 10) * 0.32;
