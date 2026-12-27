// Spikeline Volleyball: the match simulation (rules, rotations, ball, players, bots).
// Host-authoritative and DOM-free, so it runs in the browser, on the multiplayer host and in Node tests.
import {
  G, DT, BALL_R, COURT, ROLES, BACK_SLOTS, FRONT_SLOTS, clamp, lerp, sideSign, hyp, toWorld, toLocal,
  makeRng, solveLaunch, ballAt, timeToHeightDown, netCrossing, apexHeight, predictLanding, inCourt,
  skill, standReach, jumpHeight, runSpeed, setCourt,
  gOf, // [jumpserve]
} from './core.js';

// ---------------------------------------------------------------- config
export const DEFAULT_CFG = {
  points: 25,        // points to win a set
  lastPoints: 15,    // points in the deciding set
  bestOf: 3,         // 1, 3 or 5 sets
  difficulty: 'normal', // bots: easy | normal | pro
  autoMove: false,   // true: humans' players run to the right spot when the stick is idle (assist)
  firstServe: 0,
};
const DIFF = { easy: 0.74, normal: 0.88, pro: 1.0 };

// Lanes: where each attack is hit (local coords: lx right of a player facing the net, lz from the net).
export const LANES = {
  '4': { name: 'Outside', hit: [-3.5, 0.75], start: [-4.4, 4.2], tempo: 1.12 },
  'Q': { name: 'Quick', hit: [-0.4, 0.6], start: [-0.9, 3.0], tempo: 0.46 },
  'R': { name: 'Right side', hit: [3.5, 0.75], start: [4.3, 4.0], tempo: 0.98 },
  'P': { name: 'Pipe', hit: [0.2, 3.55], start: [0.2, 7.3], tempo: 0.98 },
  'D': { name: 'Back right', hit: [2.9, 3.55], start: [3.4, 7.3], tempo: 0.98 },
};
// ---------------------------------------------------------------- play calls (US club set calls)
// The setter faces the left antenna: "in front of the setter" is toward -lx, "behind" toward +lx.
// call = short label on buttons, tip = what the hitter does on that route.
Object.assign(LANES, {
  'Q': { ...LANES.Q, quick: true, call: 'Quick' },   // legacy keys, still valid
  'R': { ...LANES.R, call: 'Right' },
  '4': { name: 'Outside high', call: '4', hit: [-3.6, 0.8], start: [-4.6, 4.3], tempo: 1.2, tip: 'high ball to the left antenna: start your approach as the set peaks' },
  'H': { name: 'Hut', call: 'Hut', hit: [-3.7, 0.7], start: [-4.6, 4.0], tempo: 0.95, tip: 'lower, faster outside: go as the setter releases' },
  'G': { name: 'Go', call: 'Go', hit: [-4.0, 0.7], start: [-4.4, 3.4], tempo: 0.72, tip: 'fastest outside: be on your second step as the setter touches it' },
  '32': { name: '32', call: '32', hit: [-2.1, 0.7], start: [-3.2, 3.6], tempo: 0.8, tip: 'shorter outside set inside the antenna: go as the setter touches it' },
  '1': { name: '1 (quick)', call: '1', hit: [0.25, 0.55], start: [0.0, 2.8], tempo: 0.42, quick: true },
  'B1': { name: 'Back 1', call: 'Back 1', hit: [1.75, 0.55], start: [1.2, 2.8], tempo: 0.45, quick: true, tip: 'quick just behind the setter: stay close, jump as the pass reaches them' },
  '3': { name: 'Shoot (3)', call: '3', hit: [-1.4, 0.6], start: [-0.7, 2.9], tempo: 0.55, quick: true, tip: 'quick pushed left: jump just after the setter touches it' },
  'SL': { name: 'Slide', call: 'Slide', hit: [3.3, 0.6], start: [0.0, 2.2], tempo: 0.62, quick: true, tip: 'run behind the setter along the net, jump off one foot as the setter touches it' },
  '2': { name: '2 (high middle)', call: '2', hit: [-0.1, 0.7], start: [-0.3, 3.2], tempo: 0.95, tip: 'high ball in the middle: go as the setter releases' },
  '5': { name: '5 (high right)', call: '5', hit: [3.6, 0.8], start: [4.4, 4.2], tempo: 1.15, tip: 'high ball to the right antenna: go as the set peaks' },
  'RD': { name: 'Red', call: 'Red', hit: [3.7, 0.7], start: [4.4, 3.8], tempo: 0.85, tip: 'lower, faster right side: go as the setter releases' },
  'P': { name: 'Pipe', call: 'Pipe', hit: [0.2, 3.55], start: [0.2, 7.3], tempo: 0.95, tip: 'back-row middle: take off behind the 3 m line as the setter touches it' },
  'D': { name: 'D (back right)', call: 'D', hit: [2.9, 3.55], start: [3.4, 7.3], tempo: 0.95, tip: 'back-row right: take off behind the 3 m line' },
});
// A play gives each front-row attacker a lane; the back-row outside always runs a pipe, the back-row
// opposite a D. fav = the lane the setter leans on (about 2.5x as often). mix = setter's choice.
export const PLAYS = [
  { id: 'base', name: 'Base', desc: 'Outside 4, middle 1, opposite 5. The standard offense.', OH: '4', MB: '1', OPP: '5' },
  { id: 'one', name: '1 ball', desc: 'Middle in the air on a 1 as the setter touches it. Outside on a Hut.', OH: 'H', MB: '1', OPP: '5', fav: '1' },
  { id: 'back1', name: 'Back 1', desc: 'Middle runs the quick behind the setter. Outside 4, opposite 5.', OH: '4', MB: 'B1', OPP: '5' },
  { id: 'slide', name: 'Slide', desc: 'Middle runs behind the setter to the right antenna. Outside Go, opposite 2.', OH: 'G', MB: 'SL', OPP: '2' },
  { id: 'go', name: 'Go (tempo)', desc: 'Fast tempo everywhere: outside Go, middle 1, opposite Red.', OH: 'G', MB: '1', OPP: 'RD' },
  { id: 'red', name: 'Red', desc: 'Fast set to the opposite on the right side. Outside Hut, middle 1.', OH: 'H', MB: '1', OPP: 'RD', fav: 'RD' },
  { id: 'dq', name: 'Double quick', desc: 'Middle runs a 1 in front, opposite a Back 1 behind. Outside 4.', OH: '4', MB: '1', OPP: 'B1' },
  { id: 'x', name: 'X play', desc: 'Middle runs a 1, outside cuts inside on a 32. Opposite 5.', OH: '32', MB: '1', OPP: '5' },
  { id: 'shoot', name: 'Shoot', desc: 'Middle runs a 3 to the left of the setter. Outside Go, opposite 5.', OH: 'G', MB: '3', OPP: '5' },
  { id: 'pipe', name: 'Pipe', desc: 'Set the back-row middle. Front row runs 4, 1, 5 to hold the block.', OH: '4', MB: '1', OPP: '5', fav: 'P' },
  { id: 'high', name: 'High balls', desc: 'Safe, high sets: outside 4, middle 2, opposite 5.', OH: '4', MB: '2', OPP: '5' },
  { id: 'mix', name: "Setter's choice", desc: 'The setter calls a different play every time you get the ball.', mix: true },
];
const PLAY_BY_ID = Object.fromEntries(PLAYS.map((p) => [p.id, p]));
export const isPlayId = (id) => typeof id === 'string' && !!PLAY_BY_ID[id];
const BOT_PLAY_W = { base: 3, one: 2, back1: 1.4, slide: 1.4, go: 1.4, red: 1.2, dq: 1, x: 1, shoot: 1, pipe: 1, high: 0.6, mix: 1.5 };
const OOS_LANE = { 'H': '4', 'G': '4', '32': '4', 'RD': '5', 'R': '5' };  // out of system: fast pins become high balls
const SLOW_MO = 0.25;     // time scale while a human setter picks a set (cfg.slowMo: false turns it off; default on)
const SETTER_SPOT = [0.9, 0.85];
const PASS_H = 0.85, SET_H = 2.35, FREE_H = 0.9;
const TIMING_W = 0.2;     // seconds either side of perfect for a timed press
const isMiddleLane = (lane) => LANES[lane]?.quick || lane === '2';

// ---------------------------------------------------------------- creation
export function createMatch(teams, cfg = {}, seed = Date.now() & 0xffff) {
  const c = { ...DEFAULT_CFG, ...cfg };
  c.division ??= teams[0]?.division === 'girls' && teams[1]?.division === 'girls' ? 'girls' : 'boys';
  setCourt(!!c.beach, !!c.bigCourt, c.division);
  const state = {
    v: 1, t: 0, phase: 'pre', phaseT: 0,
    teams: [teams[0], teams[1]],
    cfg: c,
    score: [0, 0], sets: [0, 0], setNo: 1, setScores: [],
    serving: c.firstServe ?? 0, rot: [0, 0], serverId: null,
    ball: { x: 0, y: 1, z: 6, vx: 0, vy: 0, vz: 0, visible: true, spin: 0, heldBy: null,
            touchTeam: -1, touches: 0, lastId: -1, lastKind: '', lastTeam: -1, served: false, bounces: 0 },
    rally: { next: null, set: null, n: 0, lastPointReason: '' },
    players: [],
    humans: {},     // pid -> { hid, lock: bool } set by the game layer
    events: [],
    winner: -1,
    stats: [newStats(), newStats()],
    // [career] per-player stat lines by pid (team*7 + roster index); bookkeeping only, the sim never reads them
    pstats: newPStats(), pmeta: { set: [-1, -1], atk: -1 },
    seed,
  };
  for (let team = 0; team < 2; team++) {
    for (let ri = 0; ri < 7; ri++) {
      const r = teams[team].roster[ri];
      const h = r?.look?.height ?? 1.9;
      const rt = r?.ratings ?? {};
      state.players.push({
        id: team * 7 + ri, team, ri, role: ROLES[ri],
        x: 0, z: sideSign(team) * 5, y: 0, vy: 0, vx: 0, vz: 0, face: team === 0 ? 0 : Math.PI,
        anim: 'idle', animT: 0, speed: 0, onCourt: true, slot: -1,
        tx: 0, tz: 0, air: false, jumpT: 0, takeoffLz: 9, jumpMax: jumpHeight(rt.jump ?? 6),
        reach: standReach(h), top: runSpeed(rt.speed ?? 6), r: { serve: 6, pass: 6, set: 6, attack: 6, block: 6, jump: 6, speed: 6, ...rt },
        plan: null, pend: null, dive: null, cool: 0, hitArmed: 0, aimLx: 0, aimLz: 0,
      });
    }
  }
  state.play = [isPlayId(c.play0) ? c.play0 : 'base', isPlayId(c.play1) ? c.play1 : 'base'];
  placeLineups(state);
  enterPre(state, true);
  return state;
}

function newStats() { return { kills: 0, aces: 0, blocks: 0, errors: 0, digs: 0 }; }
// [career] per-player stats: kills, aces, blocks, digs, assists, errors for each of the 14 pids
function newPStats() { return Array.from({ length: 14 }, () => ({ kills: 0, aces: 0, blocks: 0, digs: 0, assists: 0, errors: 0, dumps: 0 })); } // [dump] dumps = setter tips
function pstat(state, pid, key) { const s = pid >= 0 && state.pstats?.[pid]; if (s) s[key]++; }

// Which roster index stands in each rotation slot (index 0..5 = slots 1..6). The libero takes the
// back-row middle's place unless a human has locked onto that middle.
export function lineup(state, team) {
  if (state.cfg.beach) return beachLineup(state, team);
  const out = [];
  for (let p = 0; p < 6; p++) {
    let ri = (p + state.rot[team]) % 6;
    const isBack = BACK_SLOTS.includes(p);
    if (isBack && (ri === 2 || ri === 5) && !state.humans[team * 7 + ri]) ri = 6;
    out.push(ri);
  }
  return out;
}

function placeLineups(state) {
  if (state.cfg.beach) return placeBeach(state);
  for (let team = 0; team < 2; team++) {
    const lu = lineup(state, team);
    for (const p of teamPlayers(state, team)) { p.onCourt = false; p.slot = -1; }
    lu.forEach((ri, slot) => { const p = state.players[team * 7 + ri]; p.onCourt = true; p.slot = slot; });
    for (const p of teamPlayers(state, team)) {
      if (!p.onCourt) { p.tx = -7.2; p.tz = sideSign(team) * 4.5; }
    }
  }
}

const teamPlayers = (state, team) => state.players.slice(team * 7, team * 7 + 7);
const onCourt = (state, team) => teamPlayers(state, team).filter((p) => p.onCourt);
const isFront = (p) => FRONT_SLOTS.includes(p.slot);
const isHuman = (state, p) => !!state.humans[p.id];
const kindOfRole = (p) => p.role.replace(/[12]/, '');

function emit(state, ev) { state.events.push(ev); }
function msg(state, text, tone = 'info') { emit(state, { type: 'msg', text, tone }); }

function setAnim(p, a) { if (p.anim !== a) { p.anim = a; p.animT = 0; } }

// ---------------------------------------------------------------- phases
function enterPre(state, first = false) {
  state.phase = 'pre'; state.phaseT = 0;
  placeLineups(state);
  const st = state.serving;
  const server = state.players[st * 7 + lineup(state, st)[0]];
  state.serverId = server.id;
  state.rally.svBot = botServeType(state, server); // [jumpserve] a bot server decides now, so a jump server sets up deeper
  state.rally.ffAt = 0; // [jumpserve]
  for (const q of state.players) { q.jsv = null; q.svZ = null; } // [jumpserve]
  // A side-out can promote someone who finished the rally at the net.
  Object.assign(server, serveSpot(state, st), { vx: 0, vz: 0, speed: 0, cool: 0 });
  const b = state.ball;
  Object.assign(b, { vx: 0, vy: 0, vz: 0, heldBy: server.id, touchTeam: -1, touches: 0, lastId: -1, lastTeam: -1, lastKind: '', served: false, bounces: 0, visible: true, spin: 0, ts: 0 }); // [jumpserve] ts
  state.rally.next = null; state.rally.set = null;
  for (const p of state.players) { p.plan = null; p.pend = null; p.dive = null; p.hitArmed = 0; p.air = false; p.y = 0; p.vy = 0; }
  if (first) {
    for (const p of state.players) { const f = formationSpot(state, p); p.x = f.x; p.z = f.z; }
  }
}

function serveSpot(state, team) {
  const deep = state.players[state.serverId]?.team === team && serveTypeOf(state) === 'jump' ? JS.deep : 0; // [jumpserve]
  if (state.cfg.beach) return toWorld(team, 1.4, COURT.halfL + 0.9 + deep);
  const w = toWorld(team, 2.2, 10.2 + deep);
  return w;
}

function positionServer(state, p) {
  // The stick moves the server along the baseline until the toss. After
  // release it only aims the ball, including during a missed toss and retry.
  const spot = serveSpot(state, p.team);
  const limit = COURT.halfW - 0.35;
  p.x = clamp(p.x, -limit, limit);
  if (Math.abs(p.x) >= limit && p.vx * p.x > 0) p.vx = 0;
  // [jumpserve] switching Float/Jump walks the server between the two depths instead of jumping there
  p.svZ = p.svZ == null || Math.abs(spot.z - p.svZ) > 2.6 ? spot.z : p.svZ + clamp(spot.z - p.svZ, -0.07, 0.07);
  p.z = p.svZ;
  p.vz = 0;
}

// Target spot for a player before the serve and in base defence.
function formationSpot(state, p) {
  if (!p.onCourt) return { x: -7.2, z: sideSign(p.team) * 4.5 };
  if (state.cfg.beach) return beachFormation(state, p);
  const team = p.team;
  const k = kindOfRole(p);
  const front = isFront(p);
  if ((state.phase === 'pre' || state.phase === 'serve' || state.phase === 'toss') && p.id === state.serverId) {
    return serveSpot(state, team);
  }
  const receiving = (state.phase === 'pre' || state.phase === 'serve' || state.phase === 'toss') && state.serving !== team;
  let l;
  if (receiving) {
    if (k === 'L') l = [0, 6.3];
    else if (k === 'OH') l = front ? [-2.8, 5.7] : [2.8, 6.0];
    else if (k === 'S') l = front ? [1.6, 0.9] : [2.4, 3.2];
    else if (k === 'MB') l = front ? [0.3, 1.4] : [0, 6.3];
    else l = front ? [3.7, 1.8] : [3.9, 8.0];
  } else {
    l = baseDefense(p);
  }
  return toWorld(team, l[0], l[1]);
}

function baseDefense(p) {
  const k = kindOfRole(p);
  if (isFront(p)) {
    if (k === 'OH') return [-3.0, 1.0];
    if (k === 'MB') return [0, 1.0];
    return [3.0, 1.0];
  }
  if (k === 'OH') return [0, 7.6];
  if (k === 'L' || k === 'MB') return [-3.1, 6.6];
  return [3.1, 6.6];
}

function serveToss(state, p, rng = Math.random, type) {
  state.rally.svJump = false; state.rally.svH = FLOAT_H; state.rally.serveHeat = 0; // [jumpserve]
  if ((type || serveTypeOf(state, p.id)) === 'jump') return jumpToss(state, p, rng); // [jumpserve]
  positionServer(state, p);
  p.vx = 0;
  const b = state.ball;
  b.heldBy = null;
  const f = handPoint(p, 0);
  b.x = f.x; b.z = f.z; b.y = 1.7;
  b.vx = 0; b.vz = -sideSign(p.team) * 0.55; b.vy = 6.0; // apex about 3.5 m
  state.phase = 'toss'; state.phaseT = 0;
  setAnim(p, 'toss');
  p.plan = { type: 'serveJump', jumpAt: state.t + 0.42 };
}

// ---------------------------------------------------------------- main step
export function stepMatch(state, inputs = {}, rng = Math.random, dt = DT) {
  if (COURT.division !== state.cfg.division || COURT.beach !== !!state.cfg.beach || COURT.big !== !!state.cfg.bigCourt) {
    setCourt(!!state.cfg.beach, !!state.cfg.bigCourt, state.cfg.division);
  }
  state.events = [];
  state.t += dt; state.phaseT += dt;
  const b = state.ball;

  // human input first (sets pending actions, jumps)
  for (const pidStr of Object.keys(state.humans)) {
    const p = state.players[+pidStr];
    const inp = inputs[pidStr] || inputs[p.id];
    if (p && inp) handleHumanInput(state, p, inp, rng);
  }

  switch (state.phase) {
    case 'pre':
      if (state.phaseT > 2.6) { state.phase = 'serve'; state.phaseT = 0; emit(state, { type: 'whistle' }); }
      break;
    case 'serve': {
      const p = state.players[state.serverId];
      if (!isHuman(state, p) && state.phaseT > 0.9 + rng() * 0.8) serveToss(state, p, rng); // [jumpserve] rng
      else if (isHuman(state, p) && state.phaseT > 12) { serveToss(state, p, rng, 'float'); p.pend = { kind: 'serve', q: 0.45, auto: true }; } // [jumpserve] the auto serve is a float
      break;
    }
    case 'toss': stepToss(state, rng, dt); break;
    case 'rally':
      if (state.rally.ffAt && state.t >= state.rally.ffAt) { state.rally.ffAt = 0; msg(state, 'Foot fault!', 'bad'); fault(state, state.players[state.serverId].team, 'Foot fault', rng); } // [jumpserve]
      break;
    case 'dead':
      if (state.phaseT > 2.2) afterPoint(state);
      break;
    case 'setbreak':
      if (state.phaseT > 4) { state.score = [0, 0]; state.setNo++; state.serving = (state.cfg.firstServe + state.setNo - 1) % 2; state.rot = [0, 0]; enterPre(state, true); }
      break;
    default: break;
  }
  if (state.phase === 'pre' && state.phaseT === 0) newPointPlays(state, rng);

  // ball held by the server follows their hand
  if (b.heldBy !== null) {
    const p = state.players[b.heldBy];
    const h = handPoint(p, 0);
    b.x = h.x; b.y = 1.15; b.z = h.z;
  }

  stepSecondBall(state, rng); // [dump]
  aiThink(state, rng);
  movePlayers(state, inputs, dt);

  if (state.phase === 'rally' || state.phase === 'toss' || state.phase === 'dead') stepBall(state, rng, dt);
  for (const p of state.players) { p.animT += dt; if (p.cool > 0) p.cool -= dt; if (p.hitArmed > 0) p.hitArmed -= dt; }
  return state;
}

// ---------------------------------------------------------------- input from humans
// inp: { mx, mz (world move vector, -1..1), sx, sy (raw stick, sy>0 = toward the net), action, jump, err? }
function handleHumanInput(state, p, inp, rng) {
  p.stick = { mx: inp.mx || 0, mz: inp.mz || 0 };
  p.aimLx = clamp(inp.sx || 0, -1, 1); p.aimLz = clamp(inp.sy || 0, -1, 1);
  if (inp.play || inp.call) humanCalls(state, p, inp);
  // [jumpserve] the Float / Jump choice (absolute, sent every frame); it can't change once the ball is tossed
  if ((inp.svt === 'jump' || inp.svt === 'float') && !(state.phase === 'toss' && p.id === state.serverId)) (state.svPick ??= {})[p.id] = inp.svt;
  const b = state.ball;
  if (p.dive) return;
  if (sbInput(state, p, inp, rng)) return; // [dump]
  if (inp.dive && canDive(state, p)) {
    startDive(state, p, inp);
    return;
  }
  const middle = middleAttack(state, p.id);
  if (inp.jump && !middle && !p.air && p.onCourt && p.cool <= 0) {
    if (state.phase === 'rally' || (state.phase === 'toss' && p.id !== state.serverId)) {
      startJump(state, p, 1);
      // approach assist: a hitter jumping for their set drifts into it, like a real approach
      const st = state.rally.set;
      if (st && st.team === p.team && st.hitter === p.id) {
        const tPeak = Math.sqrt(2 * p.jumpMax / G);
        const hp = handPoint(p, 0.28);
        const A = state.cfg.autoMove ? 2.6 : 0.8;
        p.vx = clamp((st.hx - hp.x) / tPeak, -A, A); p.vz = clamp((st.hz - hp.z) / tPeak, -A, A);
      }
    }
  }
  if (!inp.action) return;
  if (middle) {
    const err = inp.err ?? state.t - DT - middle.hitAt;
    if (Math.abs(err) <= TIMING_W) {
      p.hitArmed = 0.27;
      p.hitErr = err;
      p.hitAim = { sx: inp.actionSx ?? p.aimLx, sy: inp.actionSy ?? p.aimLz };
      // A guest can see perfect contact before their press reaches the host.
      // Only replay a contact the host actually observed within reach.
      if (state.humans[p.id]?.remote && middle.contact && state.t - middle.hitAt <= 0.35) {
        Object.assign(b, middle.contact);
        attack(state, p, rng, swingQuality(err));
      }
    } else msg(state, err < 0 ? 'Too early' : 'Too late', 'bad');
    return;
  }
  if (p.cool > 0) return;
  // Serve
  if (p.id === state.serverId) {
    if (state.phase === 'serve') { serveToss(state, p, rng); return; } // [jumpserve] rng
    if (state.phase === 'toss') {
      const tc = timeToHeightDown(b, serveContactH(state)); // [jumpserve] contact height of this serve
      const err = inp.err ?? (tc === null ? 1 : -tc);
      if (p.jsv) { // [jumpserve] the first press counts; a mistimed swing still swings
        if (p.pend) return;
        if (err < -JS.reject) { p.cool = 0.25; msg(state, 'Too early', 'bad'); return; }
        p.pend = { kind: 'serve', q: jsTimingQ(err), err, sx: inp.actionSx ?? p.aimLx, sy: inp.actionSy ?? p.aimLz };
        return;
      }
      p.pend = { kind: 'serve', q: timingQ(err), err, sx: inp.actionSx ?? p.aimLx, sy: inp.actionSy ?? p.aimLz };
      if (Math.abs(err) > TIMING_W * 1.6) { p.pend = null; p.cool = 0.25; msg(state, err < 0 ? 'Too early' : 'Too late', 'bad'); }
      return;
    }
  }
  if (state.phase !== 'rally') return;
  // a player who just touched it can't play it again: ignore the press rather than call a double contact
  if (!p.air && b.touchTeam === p.team && b.lastId === p.id && b.lastKind !== 'block' && b.touches > 0) return;
  if (p.air) {
    p.hitArmed = 0.26; p.hitErr = inp.err ?? null;
    p.hitAim = { sx: inp.actionSx ?? p.aimLx, sy: inp.actionSy ?? p.aimLz };
    return;
  }
  const kind = humanKind(state, p);
  const h = contactHeight(state, kind);
  const tc = timeToHeightDown(b, h);
  const err = inp.err ?? (tc === null ? 9 : -tc);
  if (err < -TIMING_W * 1.4) { p.cool = 0.8; msg(state, 'Too early!', 'bad'); emit(state, { type: 'timing', pid: p.id, q: 0, label: 'EARLY' }); return; }
  p.pend = { kind, q: timingQ(err), err, at: state.t, lane: laneFromStick(state, p) };
  p.cool = 0.3;
  // An online player pressed on time on their screen, but the ball passed the contact height here
  // while the press travelled: play it from where the ball was at contact height.
  const remote = state.humans[p.id]?.remote && inp.err !== undefined;
  if (remote && (tc === null || tc < 0) && b.launch && rewindTouch(state, p, rng, h)) return;
  // Late press: the ball already passed the contact height. Play it now if it is still reachable.
  if (err > 0) tryHumanContact(state, p, rng, true);
}

function rewindTouch(state, p, rng, h) {
  const b = state.ball, L = b.launch;
  const lb = { x: L.x, y: L.y, z: L.z, vx: L.vx, vy: L.vy, vz: L.vz, ts: L.ts || 0 }; // [jumpserve] ts
  const tl = timeToHeightDown(lb, h);
  if (tl === null || tl < 0) return false;
  const ago = state.t - (L.t + tl);
  if (ago < 0 || ago > 0.45) return false;
  const cp = ballAt(lb, tl);
  if (toLocal(p.team, cp.x, cp.z).lz < -0.1) return false;
  if (hyp(cp.x - p.x, cp.z - p.z) > reachRadius(p, p.pend.kind) + 1.35) return false;
  b.x = cp.x; b.y = h; b.z = cp.z; b.vx = L.vx; b.vz = L.vz; b.vy = L.vy - gOf(lb) * tl; // [jumpserve] gOf
  state.rally.holdUntil = 0;
  return tryHumanContact(state, p, rng, true, null);
}

function timingQ(err) {
  const e = Math.abs(err);
  if (e <= 0.04) return 1;
  return clamp(1 - (e - 0.04) / TIMING_W, 0.05, 1);
}

function humanKind(state, p) {
  const b = state.ball;
  const sameSide = toLocal(p.team, b.x, b.z).lz > -0.3;
  const touchNo = b.touchTeam === p.team ? b.touches + 1 : 1;
  if (!sameSide && b.touchTeam === p.team) return 'pass';
  if (touchNo === 2 && (state.cfg.beach || kindOfRole(p) === 'S' || apexHeight(b) > 2.6)) return 'set';
  if (touchNo === 3) return 'free';
  return 'pass';
}

function contactHeight(state, kind) {
  const b = state.ball;
  // Keep the contact plane chosen at launch as the pass descends.
  if (kind === 'set' && state.rally.next?.kind === 'set') return state.rally.next.h;
  if (kind === 'set') return Math.min(SET_H, Math.max(1.1, apexHeight(b) - 0.1));
  if (kind === 'free') return FREE_H;
  return PASS_H;
}

// Which set a human setter asked for: left = outside, up = quick, right = right side, down = pipe.
function laneFromStick(state, p) {
  const sx = p.aimLx, sy = p.aimLz;
  if (Math.abs(sx) < 0.35 && Math.abs(sy) < 0.35) return null;
  if (state.cfg.beach) return beachLane(sx, sy);
  const d = setCallDirs(state, p.id);
  if (Math.abs(sx) >= Math.abs(sy)) return sx < 0 ? d.l : d.r;
  return sy > 0 ? d.u : d.d;
}

// ---------------------------------------------------------------- toss and serve
function stepToss(state, rng, dt) {
  const b = state.ball, p = state.players[state.serverId];
  if (p.jsv) return stepJumpToss(state, p, rng); // [jumpserve]
  // server jumps into the toss
  if (p.plan?.type === 'serveJump' && state.t >= p.plan.jumpAt && !p.air) {
    startJump(state, p, 0.75); setAnim(p, 'jump'); p.plan = null; p.cool = 0;
    const dir = -sideSign(p.team);
    p.vz = dir * 0.95;
  }
  const prevY = b.y - (b.vy * dt - 0.5 * G * dt * dt);
  const contactH = 3.0;
  const desc = b.vy < 0;
  if (isHuman(state, p)) {
    if (p.pend?.kind === 'serve' && desc && b.y <= contactH + 0.05) { doServe(state, p, rng, p.pend.q, true); return; }
    if (desc && b.y < (state.humans[p.id]?.remote ? 0.5 : 1.2)) { retoss(state, p); return; }
  } else if (desc && b.y <= contactH && prevY > contactH - 0.6) {
    const q = clamp(skill(p.r.serve) * DIFF[state.cfg.difficulty] * (0.78 + rng() * 0.32), 0.05, 1);
    doServe(state, p, rng, q, false);
  }
}

function retoss(state, p) {
  msg(state, 'Missed the toss, serve again', 'info');
  Object.assign(p, { air: false, vy: 0, y: 0, vx: 0 });
  if (p.jsv) { p.jsv = null; p.svZ = null; p.z = serveSpot(state, p.team).z; } // [jumpserve] back behind the line after a jump toss
  positionServer(state, p);
  setAnim(p, 'ready');
  state.phase = 'serve'; state.phaseT = 0; state.ball.heldBy = p.id; p.pend = null; p.plan = null;
}

function doServe(state, p, rng, q, human, jerr) {
  if (p.jsv) return doJumpServe(state, p, rng, q, human, jerr ?? p.pend?.err ?? 0); // [jumpserve]
  const b = state.ball, opp = 1 - p.team;
  let lx, lz;
  if (human) {
    const sx = p.pend?.sx ?? p.aimLx, sy = p.pend?.sy ?? p.aimLz;
    [lx, lz] = serveAim(state.cfg.beach, sx, sy);
  }
  else {
    const zones = [[-3, 7.5], [0, 8], [3, 7.5], [-3, 4.5], [3, 4.5], [0, 6], [-2, 8.3], [2.5, 2.5]];
    const z = zones[Math.floor(rng() * zones.length)]; lx = z[0]; lz = z[1];
  }
  if (state.cfg.beach && !human) { lx *= 0.86; lz *= 0.86; }
  const err = (1 - q) * 3.2;
  const a = rng() * Math.PI * 2;
  lx += Math.cos(a) * err * rng(); lz += Math.sin(a) * err * rng() * 1.3;
  const tgt = toWorld(opp, -lx, lz); // aim lx is from the server's view; the receiver's right is mirrored
  const from = { x: b.x, y: b.y, z: b.z };
  const power = (p.r.serve >= 7 || human) ? 0.55 + 0.45 * q : 0.35 + 0.3 * q;
  const dist = hyp(tgt.x - from.x, tgt.z - from.z);
  let T = clamp(dist / (13 + power * 12), 0.75, 1.6);
  let v = solveLaunch(from, { x: tgt.x, y: BALL_R, z: tgt.z }, T);
  // keep it over the net unless the serve was poor
  const needClear = q > 0.12 || rng() > 0.55;
  for (let i = 0; i < 12 && needClear; i++) {
    const nc = netCrossing(from, v);
    if (!nc || nc.y > COURT.netH + 0.25) break;
    T += 0.06; v = solveLaunch(from, { x: tgt.x, y: BALL_R, z: tgt.z }, T);
  }
  Object.assign(b, v);
  b.ts = 0; state.rally.serveHeat = 0; // [jumpserve] a float has no topspin
  b.spin = power > 0.6 ? 25 : 2;
  setAnim(p, 'serve');
  p.pend = null; p.plan = null;
  state.phase = 'rally'; state.phaseT = 0; state.rally.n = 0;
  b.served = true; b.touchTeam = p.team; b.touches = 0; b.lastId = p.id; b.lastTeam = p.team; b.lastKind = 'serve';
  state.rally.serveQ = q;
  state.rally.holdUntil = 0;
  emit(state, { type: 'hit', kind: 'serve', x: b.x, y: b.y, z: b.z, power });
  if (human) emit(state, { type: 'timing', pid: p.id, q, label: q > 0.92 ? 'PERFECT' : q > 0.6 ? 'GOOD' : 'OK' });
  assignNext(state, rng);
  footFault(state, p, rng); // [jumpserve]
}

// ---------------------------------------------------------------- [jumpserve] jump topspin serve
// The server sets up deeper, tosses high in front, takes 2-3 approach steps, takes off from behind the
// end line (the foot fault is judged at take-off, so landing inside the court is legal) and hits the
// ball at the top of the jump with topspin: faster, it dips (ball.ts, see core.js) and is harder to pass.
// The contact window is tighter than a float's; a mistimed swing goes into the net, long, or floats.
const JS = {
  scale: 0.95,      // share of the full jump
  deep: 1.8,        // metres further back than the float serve spot
  tossVy: 8.0,      // toss speed up (apex about 4.9 m)
  broad: 3.0,       // forward speed of the broad jump at take-off (m/s; air drag slows it)
  hand: 0.25,       // contact point in front of the body
  perfect: 0.03,    // |timing error| (s) for a perfect hit (float: 0.04)
  window: 0.13,     // quality falls to nothing this far past perfect (float: 0.2)
  reject: 0.3,      // a press this early is ignored (press again)
  bad: 0.5,         // below this quality the swing is mistimed
  pass: 0.22,       // how much a hot serve costs a bot passer (scaled by their pass rating)
  passHuman: 0.34,  // and a human passer (who also has to time the faster ball)
  ace: 0.24,        // chance scale that a hot serve fools a bot passer outright
};
const FLOAT_H = 3.0;  // contact height of the float serve
const endLineLz = () => (COURT.beach ? COURT.halfL : 9); // team-local (logical) end line

// 'jump' or 'float' for the server (or pid): a human's pick, else the bot's choice for this point.
export function serveTypeOf(state, pid = state.serverId) {
  const p = state.players[pid];
  if (!p) return 'float';
  if (isHuman(state, p)) return state.svPick?.[pid] === 'jump' ? 'jump' : 'float';
  return pid === state.serverId && state.rally.svBot === 'jump' ? 'jump' : 'float';
}
export const serveContactH = (state) => (state.rally.svJump ? state.rally.svH || FLOAT_H : FLOAT_H);

// Bots: strong servers and jumpers go up more often; fewer when an error would cost the set.
export function jumpServeChance(state, p) {
  const r = p.r;
  let c = 0.3 + (r.serve - 6) * 0.12 + (r.jump - 6) * 0.04;
  const me = p.team, them = 1 - me, sc = state.score;
  const target = isDecider(state) ? state.cfg.lastPoints : state.cfg.points;
  const lead = sc[me] - sc[them];
  if (sc[them] >= target - 1 && lead <= 0) c *= 0.35;                          // set point against them
  else if (Math.min(sc[0], sc[1]) >= target - 4 && Math.abs(lead) <= 1) c *= 0.75; // tight finish
  else if (lead >= 4) c *= 1.2;                                                // comfortable lead
  if (state.rally.svErrTeam === me) c *= 0.6;                                  // the last serve was missed
  c *= { easy: 0.6, normal: 1, pro: 1.1 }[state.cfg.difficulty] ?? 1;
  return clamp(c, 0.02, 0.85);
}
function botServeType(state, p) {
  // deterministic per point (seeded), so seeded matches replay exactly
  const k = (state.seed | 0) * 31 + state.setNo * 977 + state.score[0] * 61 + state.score[1] * 7919 + p.id * 13;
  return makeRng(k >>> 0)() < jumpServeChance(state, p) ? 'jump' : 'float';
}
function jsTimingQ(err) {
  const e = Math.abs(err);
  if (e <= JS.perfect) return 1;
  return clamp(1 - (e - JS.perfect) / JS.window, 0.02, 1);
}
function gauss(rng) { return Math.sqrt(-2 * Math.log(Math.max(1e-9, rng()))) * Math.cos(2 * Math.PI * rng()); }

function jumpToss(state, p, rng) {
  const b = state.ball, s = sideSign(p.team);
  positionServer(state, p);
  p.vx = 0;
  const ss = skill(p.r.serve);
  const H = p.reach + p.jumpMax * JS.scale + 0.12;            // hand height at the top of the jump
  const tPeak = Math.sqrt(2 * p.jumpMax * JS.scale / G);
  b.heldBy = null; b.ts = 0;
  const rel = { x: p.x + 0.15 * s, z: p.z - s * 0.35 };        // released in front of the body
  b.x = rel.x; b.y = 1.6; b.z = rel.z;
  const vy = JS.tossVy;
  const tc = (vy + Math.sqrt(vy * vy - 2 * G * (H - 1.6))) / G; // toss reaches the hand on the way down
  // the toss lands its contact point about over the end line, give or take the server's toss error
  const spread = 0.5 * (1.1 - ss);
  const loc = toLocal(p.team, p.x, p.z);
  const C = toWorld(p.team, clamp(loc.lx + (rng() - 0.5) * spread, -COURT.halfW + 0.3, COURT.halfW - 0.3),
    endLineLz() + 0.15 + (rng() - 0.5) * 2 * spread);
  b.vx = (C.x - b.x) / tc; b.vz = (C.z - b.z) / tc; b.vy = vy;
  // take-off spot: behind the contact point by the broad jump's drift up to the peak (with the air drag in movePlayers)
  const drift = JS.broad * DT * (1 - 0.985 ** (tPeak / DT)) / (1 - 0.985);
  let take = { x: C.x - 0.18 * s, z: C.z + s * (drift + JS.hand) };
  const minLz = endLineLz() + 0.06;
  const human = isHuman(state, p);
  if (!human && rng() < 0.015 * (1.15 - ss) / (DIFF[state.cfg.difficulty] || 1)) {
    take = toWorld(p.team, toLocal(p.team, take.x, take.z).lx, endLineLz() - 0.2); // a sloppy approach: over the line
  } else if (toLocal(p.team, take.x, take.z).lz < minLz) {
    take = toWorld(p.team, toLocal(p.team, take.x, take.z).lx, minLz);            // stop at the line and reach for it
  }
  p.jsv = { t0: state.t + 0.32, takeAt: state.t + tc - tPeak, sx: p.x, sz: p.z, take, H, jumped: false };
  state.rally.svJump = true; state.rally.svH = H;
  state.phase = 'toss'; state.phaseT = 0;
  setAnim(p, 'toss');
  p.plan = null; p.pend = null;
}

// Approach steps toward the take-off spot (accelerating), then the broad jump. Runs during 'toss'.
function jsApproach(state, p, dt) {
  const j = p.jsv, s = sideSign(p.team);
  p.face = Math.atan2(0, s);
  if (j.jumped || state.t < j.t0) { p.vx = 0; p.vz = 0; p.speed = 0; if (j.jumped && p.anim !== 'ready') setAnim(p, 'ready'); return; }
  const dur = Math.max(0.15, j.takeAt - j.t0);
  const u = clamp((state.t - j.t0) / dur, 0, 1);
  const e = 0.5 * u + 0.5 * u * u;
  p.vx = (j.take.x - j.sx) * (0.5 + u) / dur; p.vz = (j.take.z - j.sz) * (0.5 + u) / dur;
  p.x = lerp(j.sx, j.take.x, e); p.z = lerp(j.sz, j.take.z, e);
  p.speed = hyp(p.vx, p.vz);
  if (state.t >= j.takeAt - 0.46 && p.anim !== 'approach') setAnim(p, 'approach');
  else if (p.anim === 'toss' && p.animT > 0.45 && state.t < j.takeAt - 0.46) setAnim(p, 'run');
  if (state.t >= j.takeAt - DT / 2) {
    p.x = j.take.x; p.z = j.take.z;
    startJump(state, p, JS.scale);
    setAnim(p, 'jump');
    p.vx = 0; p.vz = -s * JS.broad;
    p.cool = 0;
    j.jumped = true;
  }
}
function stepJumpToss(state, p, rng) {
  const b = state.ball, j = p.jsv;
  const desc = b.vy < 0;
  // start the arm swing so the hand meets the ball (the swing's contact is ~0.13 s into the pose)
  const tH = timeToHeightDown(b, j.H);
  if (p.air && desc && tH !== null && tH < 0.13 && p.anim !== 'serve') setAnim(p, 'serve');
  if (isHuman(state, p)) {
    if (p.pend?.kind === 'serve' && desc && b.y <= j.H + 0.05) { doServe(state, p, rng, p.pend.q, true, p.pend.err); return; }
    if (desc && b.y < (state.humans[p.id]?.remote ? 0.5 : j.H - 1.1)) { retoss(state, p); return; }
  } else if (desc && b.y <= j.H) {
    // a bot's swing: a timing error like a human's press, tighter for good servers
    const sd = (0.045 + 0.13 * (1 - skill(p.r.serve))) / (DIFF[state.cfg.difficulty] || 1) * (state.cfg.beach ? 1.15 : 1); // sand: a less sure take-off
    const err = gauss(rng) * sd;
    doServe(state, p, rng, jsTimingQ(err), false, err);
  }
}

function doJumpServe(state, p, rng, q, human, err) {
  const b = state.ball, opp = 1 - p.team, s = sideSign(p.team);
  const ss = skill(p.r.serve), sj = skill(p.r.jump);
  let lx, lz;
  if (human) [lx, lz] = serveAim(state.cfg.beach, p.pend?.sx ?? p.aimLx, p.pend?.sy ?? p.aimLz);
  else {
    const zones = [[-3, 7.5], [0, 8], [3, 7.5], [-3, 5], [3, 5], [0, 6], [-2, 8.3], [2, 8.3]];
    const z = zones[Math.floor(rng() * zones.length)]; lx = z[0]; lz = z[1];
    if (state.cfg.beach) { lx *= 0.86; lz *= 0.86; }
  }
  // a mistimed swing: late = hit down into the net, early = under the ball and long; or it just floats
  let mode = 'hit';
  if (q < JS.bad) mode = err > 0 ? (rng() < 0.7 ? 'net' : 'float') : (rng() < 0.65 ? 'long' : 'float');
  // sand: a softer take-off and two passers who see it coming, so the jump serve bites a little less
  const heat = mode === 'hit' ? clamp(q, 0, 1) * (0.35 + 0.65 * ss) * (0.8 + 0.2 * sj) * (state.cfg.beach ? 0.6 : 1) : 0;
  const spread = mode === 'float' ? 1.6 : (1 - q) * 2.2 + (1 - ss) * 1.6;
  const a = rng() * Math.PI * 2;
  lx += Math.cos(a) * spread * rng(); lz += Math.sin(a) * spread * rng() * 1.2;
  if (mode === 'long') lz = endLineLz() + 0.6 + rng() * 2.4;
  const tgt = toWorld(opp, -lx, lz);
  const from = { x: b.x, y: b.y, z: b.z };
  const ts = mode === 'float' ? 0.5 : mode === 'hit' ? 3 + 7 * heat : 4;
  const g = G + ts;
  const dist = hyp(tgt.x - from.x, tgt.z - from.z);
  let T = clamp(dist / ((mode === 'float' ? 11 + 3 * q : 15.5 + 8 * heat) * (state.cfg.beach ? 0.82 : 1)), 0.6, 1.7);
  let v;
  if (mode === 'net') {
    const f = Math.abs(from.z) / (Math.abs(from.z) + Math.abs(tgt.z));
    const np = { x: from.x + (tgt.x - from.x) * f, y: COURT.netH - 0.15 - rng() * 0.7, z: -s * 0.05 };
    v = solveLaunch(from, np, T * f, g);
  } else {
    v = solveLaunch(from, { x: tgt.x, y: BALL_R, z: tgt.z }, T, g);
    for (let i = 0; i < 14; i++) {
      const nc = netCrossing(from, { ...v, ts });
      if (!nc || nc.y > COURT.netH + 0.22) break; // skims the tape (the step integration sits a few cm lower)
      T += 0.05; v = solveLaunch(from, { x: tgt.x, y: BALL_R, z: tgt.z }, T, g);
    }
  }
  Object.assign(b, v);
  b.ts = ts;
  b.spin = mode === 'float' ? 2 : 30 + 20 * heat;
  setAnim(p, 'serve');
  p.pend = null; p.plan = null; p.jsv = null;
  state.phase = 'rally'; state.phaseT = 0; state.rally.n = 0;
  b.served = true; b.touchTeam = p.team; b.touches = 0; b.lastId = p.id; b.lastTeam = p.team; b.lastKind = 'serve';
  state.rally.serveQ = mode === 'hit' ? q : 0.25;
  state.rally.serveHeat = heat;
  state.rally.holdUntil = 0;
  const power = mode === 'hit' ? 0.7 + 0.3 * heat : 0.45;
  emit(state, { type: 'hit', kind: 'serve', jump: 1, x: b.x, y: b.y, z: b.z, power });
  if (human) emit(state, { type: 'timing', pid: p.id, q, label: mode !== 'hit' ? (err < 0 ? 'EARLY' : 'LATE') : q > 0.92 ? 'PERFECT' : q > 0.6 ? 'GOOD' : 'OK' });
  if (human && mode === 'float') msg(state, 'Mistimed: it floats', 'bad');
  assignNext(state, rng);
  footFault(state, p, rng);
}

// Foot fault: the server's feet must be behind the end line when they take off (or stand, for a
// standing serve). Landing inside the court after the hit is legal.
function footFault(state, p, rng) {
  if (state.phase !== 'rally') return;
  const lz = p.air ? p.takeoffLz : toLocal(p.team, p.x, p.z).lz;
  if (lz < endLineLz()) state.rally.ffAt = state.t + 0.12; // the whistle goes a beat after the hit (stepMatch)
}

// ---------------------------------------------------------------- jumping
function startJump(state, p, scale = 1) {
  const h = p.jumpMax * scale;
  p.vy = Math.sqrt(2 * G * h); p.air = true; p.jumpT = 0; p.y = 0.001;
  p.takeoffLz = toLocal(p.team, p.x, p.z).lz;
  const b = state.ball;
  if (b.touchTeam === p.team && toLocal(p.team, b.x, b.z).lz > 0) p.blocking = false;   // our ball: an attack jump, not a block
  const opp = b.touchTeam !== p.team && state.phase === 'rally' && toLocal(p.team, b.x, b.z).lz < 0;
  const nearNet = p.takeoffLz < 1.6;
  if (p.blocking || (nearNet && opp)) setAnim(p, 'block');
  else setAnim(p, 'jump');
  p.cool = 0.08;
}

function handPoint(p, extra = 0.3) {
  // the hitting hand sits a little in front of the body, toward the net
  const s = sideSign(p.team);
  return { x: p.x + 0.18 * s, y: p.reach + p.y + 0.12, z: p.z - s * extra };
}

// A dive commits to one direction. The platform reaches ahead of the
// player's hips during the slide, then pulls back for the recovery.
const DIVE_DURATION = 0.9;
export function canDive(state, p) {
  const n = state.rally.next;
  return state.phase === 'rally' && p.onCourt && !p.air && !p.dive && p.anim !== 'dive'
    && n?.team === p.team && (n.kind === 'pass' || n.kind === 'dig' || n.kind === 'leave');
}

function startDive(state, p, inp) {
  const b = state.ball;
  const t = Math.max(0, timeToHeightDown(b, 0.42) ?? 0);
  const target = ballAt(b, t);
  let dx = inp.diveX ?? inp.mx ?? 0, dz = inp.diveZ ?? inp.mz ?? 0;
  if (hyp(dx, dz) < 0.2) { dx = target.x - p.x; dz = target.z - p.z; }
  const length = hyp(dx, dz);
  if (length < 0.01) { dx = 0; dz = -sideSign(p.team); }
  else { dx /= length; dz /= length; }
  const reach = (target.x - p.x) * dx + (target.z - p.z) * dz;
  const lag = state.humans[p.id]?.remote ? clamp(state.humans[p.id].lag ?? 0, 0, 0.18) : 0;
  p.dive = { dx, dz, x: p.x, z: p.z, slide: clamp(reach - 0.85, 0.4, 2.35),
    lastId: b.lastId, lastKind: b.lastKind, played: false };
  p.plan = p.pend = null;
  p.hitArmed = 0;
  p.blocking = false;
  p.face = Math.atan2(-dx, -dz);
  setAnim(p, 'dive');
  p.animT = lag;
  p.cool = DIVE_DURATION - lag;
}

function slidePlayer(p, dt) {
  const d = p.dive;
  const t = clamp((p.animT + dt) / 0.48, 0, 1);
  const distance = d.slide * (1 - (1 - t) ** 2);
  const sign = sideSign(p.team);
  const x = clamp(d.x + d.dx * distance, -8.5, 8.5);
  const z = sign * clamp(sign * (d.z + d.dz * distance), 0.3, 13);
  p.vx = (x - p.x) / dt;
  p.vz = (z - p.z) / dt;
  p.x = x; p.z = z;
  p.speed = hyp(p.vx, p.vz);
  if (p.animT >= DIVE_DURATION) {
    p.dive = null;
    setAnim(p, 'ready');
  }
}

function tryDive(state, p, prev, rng) {
  const d = p.dive, b = state.ball;
  if (d.played || d.lastId !== b.lastId || d.lastKind !== b.lastKind || b.vy >= 0) return false;
  if (p.animT < 0.05 || p.animT > 0.5 || b.y > 0.65 || prev.y < BALL_R) return false;
  const platform = clamp(p.animT / 0.18, 0, 1) * 1.05;
  const gap = hyp(b.x - p.x - d.dx * platform, b.z - p.z - d.dz * platform);
  if (gap > 0.78 || b.z * sideSign(p.team) < 0) return false;
  d.played = true;
  const quality = clamp(0.68 + 0.2 * skill(p.r.pass) - gap * 0.34 - Math.abs(p.animT - 0.26) * 0.8, 0.34, 0.9);
  b.y = Math.max(b.y, BALL_R);
  playTouch(state, p, 'dig', quality, rng);
  emit(state, { type: 'timing', pid: p.id, q: quality, label: 'DIVE SAVE' });
  return true;
}

// ---------------------------------------------------------------- movement
function movePlayers(state, inputs, dt) {
  const b = state.ball;
  for (const p of state.players) {
    if (p.dive) { slidePlayer(p, dt); continue; }
    if (p.jsv && !p.air && state.phase === 'toss' && p.id === state.serverId) { jsApproach(state, p, dt); continue; } // [jumpserve]
    if (p.air) {
      p.vy -= G * dt; p.y += p.vy * dt; p.jumpT += dt;
      p.x += p.vx * dt; p.z += p.vz * dt;
      p.vx *= 0.985; p.vz *= 0.985;
      if (p.y <= 0) { p.y = 0; p.vy = 0; p.air = false; p.vx *= 0.3; p.vz *= 0.3; p.blocking = false; p.plan = p.plan?.type === 'hit' ? null : p.plan; if (['jump', 'spike', 'block', 'serve'].includes(p.anim)) setAnim(p, 'ready'); }
      // net: players may not cross the centre line much
      const lz = toLocal(p.team, p.x, p.z).lz;
      if (lz < 0.25) { const w = toWorld(p.team, toLocal(p.team, p.x, p.z).lx, 0.25); p.z = w.z; }
      continue;
    }
    let tx = p.tx, tz = p.tz, manual = false;
    const st = p.stick;
    const serving = p.id === state.serverId && ['pre', 'serve', 'toss'].includes(state.phase);
    const middle = middleAttack(state, p.id);
    const approaching = !state.cfg.beach && isFront(p) && kindOfRole(p) === 'MB'
      && state.phase === 'rally' && state.rally.next?.kind === 'set'
      && state.rally.next.team === p.team && state.rally.next.pid !== p.id;
    if (serving) {
      tx = p.x;
      tz = p.z;
      manual = state.phase !== 'toss' && isHuman(state, p) && !!st;
    } else if (middle) {
      tx = middle.hx - sideSign(p.team) * 0.18;
      tz = middle.hz + sideSign(p.team) * 0.28;
    } else if (!approaching && isHuman(state, p) && st && (Math.abs(st.mx) > 0.15 || Math.abs(st.mz) > 0.15)) {
      manual = true;
    } else if (!approaching && isHuman(state, p) && !state.cfg.autoMove && state.phase === 'rally') {
      tx = p.x; tz = p.z;
    }
    let vx, vz;
    if (manual) {
      const m = Math.min(1, hyp(st.mx, st.mz));
      const n = hyp(st.mx, st.mz) || 1;
      vx = (st.mx / n) * p.top * m; vz = (st.mz / n) * p.top * m;
    } else {
      const dx = tx - p.x, dz = tz - p.z, d = hyp(dx, dz);
      const sp = Math.min(p.top * (p.slow ? 0.45 : 1), d * 6);
      vx = d > 0.02 ? (dx / d) * sp : 0; vz = d > 0.02 ? (dz / d) * sp : 0;
    }
    // acceleration smoothing
    const k = 1 - Math.exp(-dt * 12);
    p.vx = lerp(p.vx, vx, k); p.vz = lerp(p.vz, vz, k);
    p.x += p.vx * dt; p.z += p.vz * dt;
    p.speed = hyp(p.vx, p.vz);
    // stay on own side, inside the playing area
    const loc = toLocal(p.team, p.x, p.z);
    const lz = clamp(loc.lz, 0.3, 13), lx = clamp(loc.lx, -8.5, 8.5);
    const w = toWorld(p.team, lx, lz); p.x = w.x; p.z = w.z;
    if (serving) positionServer(state, p);
    // facing: toward the ball in a rally, else toward movement or the net
    let fx, fz;
    if (state.phase === 'rally' || state.phase === 'toss') { fx = b.x - p.x; fz = b.z - p.z; }
    else if (p.speed > 0.6) { fx = p.vx; fz = p.vz; }
    else { fx = 0; fz = -sideSign(p.team); }
    if (p.speed > 3.5 && state.phase !== 'rally') { fx = p.vx; fz = p.vz; }
    const want = Math.atan2(-fx, -fz);
    let d = want - p.face; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2;
    p.face += d * Math.min(1, dt * 10);
    // locomotion animation (don't interrupt short action anims)
    const busy = ['pass', 'set', 'dive', 'serve', 'toss', 'spike', 'block', 'jump'].includes(p.anim) && p.animT < 0.55;
    const cele = (p.anim === 'celebrate' || p.anim === 'sad') && state.phase === 'dead';
    if (!busy && !cele) {
      if (!p.onCourt) setAnim(p, 'bench');
      else if (p.plan?.type === 'approach' && p.speed > 1) setAnim(p, 'approach');
      else if (p.speed > 2.2) setAnim(p, 'run');
      else if (p.speed > 0.5) setAnim(p, 'walk');
      else setAnim(p, state.phase === 'rally' || state.phase === 'toss' ? 'ready' : 'idle');
    }
  }
}

// ---------------------------------------------------------------- ball
function stepBall(state, rng, dt) {
  const b = state.ball;
  if (b.heldBy !== null) return;
  // remember where the current flight started (any change of velocity other than gravity is a new launch)
  const pv = b._pv;
  if (!pv || Math.abs(b.vx - pv.vx) > 1e-6 || Math.abs(b.vz - pv.vz) > 1e-6 || Math.abs(b.vy - pv.vy) > 1e-6) {
    const w = state.cfg.wind; // [sand] sand-tour wind: a small push on every new flight (stays ballistic, so predictions hold)
    if (w && state.phase === 'rally' && b.y > 0.4) { b.vx += +w.x || 0; b.vz += +w.z || 0; } // [sand]
    b.launch = { x: b.x, y: b.y, z: b.z, vx: b.vx, vy: b.vy, vz: b.vz, t: state.t, ts: b.ts || 0 }; // [jumpserve] ts
  }
  // an online player's ball: hold the floor call briefly so their press can still arrive
  if (state.phase === 'rally' && state.rally.holdUntil && state.t < state.rally.holdUntil) {
    b.vx = 0; b.vy = 0; b.vz = 0; b.y = BALL_R; b._pv = { vx: 0, vy: 0, vz: 0 };
    return;
  }
  const prev = { x: b.x, y: b.y, z: b.z };
  b.vy -= gOf(b) * dt; // [jumpserve] topspin pulls a jump serve down harder
  b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
  b._pv = { vx: b.vx, vy: b.vy, vz: b.vz };
  if (b.spin) b.spin *= 0.995;

  if (state.phase === 'dead') {
    if (b.y < BALL_R) { b.y = BALL_R; if (b.vy < 0) b.vy = -b.vy * 0.45; b.vx *= 0.7; b.vz *= 0.7; }
    return;
  }
  if (state.phase === 'toss') { return; }

  // net plane
  if ((prev.z > 0) !== (b.z > 0) || (prev.z === 0)) {
    const f = Math.abs(prev.z) / (Math.abs(prev.z) + Math.abs(b.z) || 1);
    const cx = prev.x + (b.x - prev.x) * f, cy = prev.y + (b.y - prev.y) * f;
    const fromTeam = prev.z >= 0 ? 0 : 1;
    if (Math.abs(cx) > COURT.halfW - 0.02 && cy > COURT.netBottom - 0.2) {
      return fault(state, fromTeam, Math.abs(cx) < COURT.halfW + 0.35 && cy < COURT.netH + COURT.antennaH ? 'Antenna' : 'Outside the antenna', rng);
    }
    if (cy < COURT.netBottom - BALL_R) {
      // under the net: out of play, the team that touched it last loses the rally
      return fault(state, b.lastTeam >= 0 ? b.lastTeam : fromTeam, 'Under the net', rng);
    }
    // block check before the ball goes through
    if (cy >= COURT.netH - 0.05 && checkBlock(state, fromTeam, cx, cy, rng)) return;
    if (cy < COURT.netH + BALL_R) {
      // into the net: drop back on the same side
      b.z = (fromTeam === 0 ? 1 : -1) * (BALL_R + 0.02);
      b.vz = -b.vz * 0.18; b.vx *= 0.4; b.vy = Math.min(b.vy, 0) * 0.3;
      b.ts = 0; // [jumpserve] the net kills the spin
      emit(state, { type: 'net' });
      if (b.lastKind === 'serve' && b.touches === 0) return fault(state, fromTeam, 'Serve into the net', rng);
      assignNext(state, rng);
      return;
    }
    // ball crossed to the other side
    state.rally.set = null;
    if (b.touchTeam === fromTeam || b.lastTeam === fromTeam) { b.touchTeam = 1 - fromTeam; b.touches = 0; }
    state.rally.crossed = (state.rally.crossed || 0) + 1;
    assignNext(state, rng);
  }

  // contacts for the player whose touch it is
  checkContacts(state, rng, prev);

  if (state.phase !== 'rally') return;
  if (b.y <= BALL_R) {
    b.y = BALL_R;
    const inside = inCourt(b.x, b.z);
    const n = state.rally.next, hu = n && state.humans[n.pid];
    if (inside && hu?.remote && n.team === (b.z >= 0 ? 0 : 1) && !state.rally.holdUntil && n.kind !== 'attack') {
      state.rally.holdUntil = state.t + clamp(hu.lag ?? 0.2, 0.08, 0.35);
      b.vx = 0; b.vy = 0; b.vz = 0; b._pv = { vx: 0, vy: 0, vz: 0 };
      return;
    }
    emit(state, { type: 'floor', x: b.x, z: b.z, inCourt: inside });
    const landSide = b.z >= 0 ? 0 : 1;
    if (inside) {
      const winner = 1 - landSide;
      let reason;
      if (b.lastKind === 'serve' && b.lastTeam === winner) reason = 'Ace';
      else if (b.lastKind === 'block' && b.lastTeam === winner) reason = 'Stuff block';
      else if (state.cfg.beach && b.lastKind === 'block' && b.lastTeam === landSide && state.rally.lastAttack?.team === winner) reason = 'Kill';
      else if (b.lastTeam === winner && (b.lastKind === 'spike' || b.lastKind === 'tip' || b.lastKind === 'dump')) reason = 'Kill'; // [dump]
      else if (b.lastTeam === landSide) reason = 'Ball down';
      else reason = 'Ball down';
      point(state, winner, reason);
    } else {
      const lt = b.lastTeam >= 0 ? b.lastTeam : landSide;
      const winner = 1 - lt;
      point(state, winner, b.lastKind === 'block' ? 'Off the block, out' : 'Out', true);
    }
    b.vy = Math.abs(b.vy) * 0.45; b.vx *= 0.6; b.vz *= 0.6;
  }
}

function fault(state, team, reason, rng) {
  point(state, 1 - team, reason, true);
}

function point(state, winner, reason, isError = false) {
  if (state.phase !== 'rally' && state.phase !== 'toss') return;
  state.score[winner]++;
  const loser = 1 - winner;
  if (reason === 'Ace') state.stats[winner].aces++;
  else if (reason === 'Kill') state.stats[winner].kills++;
  else if (reason === 'Stuff block') state.stats[winner].blocks++;
  if (isError) state.stats[loser].errors++;
  // [career] the same events, credited to the player who made them
  if (state.pstats) {
    const b = state.ball, pm = state.pmeta || { set: [-1, -1], atk: -1 };
    if (reason === 'Ace') pstat(state, b.lastId, 'aces');
    else if (reason === 'Kill') {
      const k = b.lastKind === 'block' ? pm.atk : b.lastId;
      pstat(state, k, 'kills');
      if (pm.set[winner] >= 0 && pm.set[winner] !== k) pstat(state, pm.set[winner], 'assists');
    } else if (reason === 'Stuff block') pstat(state, b.lastId, 'blocks');
    if (isError && b.lastTeam === loser) pstat(state, b.lastId, 'errors');
    pm.set = [-1, -1]; pm.atk = -1;
  }
  state.rally.lastPointReason = reason;
  state.rally.lastWinner = winner;
  state.rally.svErrTeam = isError && (state.ball.lastKind === 'serve' || reason === 'Foot fault') && state.ball.lastTeam === loser ? loser : -1; // [jumpserve]
  emit(state, { type: 'whistle' });
  emit(state, { type: 'point', team: winner, reason });
  state.phase = 'dead'; state.phaseT = 0;
  for (const p of state.players) {
    if (!p.onCourt) continue;
    p.plan = null; p.pend = null;
    if (!p.air && !p.dive) setAnim(p, p.team === winner ? 'celebrate' : 'sad');
  }
  // set / match end check happens in afterPoint so the point can be shown first
}

function afterPoint(state) {
  const w = state.rally.lastWinner;
  const target = isDecider(state) ? state.cfg.lastPoints : state.cfg.points;
  const [a, c] = state.score;
  const setWon = (a >= target || c >= target) && Math.abs(a - c) >= 2;
  if (w !== state.serving) { state.rot[w] = (state.rot[w] + 1) % 6; state.serving = w; }
  if (setWon) {
    const sw = a > c ? 0 : 1;
    state.sets[sw]++;
    state.setScores.push([a, c]);
    const need = Math.ceil(state.cfg.bestOf / 2);
    emit(state, { type: 'set', team: sw, score: [a, c] });
    if (state.sets[sw] >= need) { state.phase = 'over'; state.phaseT = 0; state.winner = sw; emit(state, { type: 'match', team: sw }); return; }
    state.phase = 'setbreak'; state.phaseT = 0;
    return;
  }
  enterPre(state);
}

function isDecider(state) {
  const need = Math.ceil(state.cfg.bestOf / 2);
  return state.cfg.bestOf > 1 && state.sets[0] === need - 1 && state.sets[1] === need - 1;
}

// ---------------------------------------------------------------- touches
// Decide who plays the ball next, based on where it is heading.
function assignNext(state, rng) {
  const b = state.ball;
  const set = state.rally.set;
  if (set && b.lastKind === 'set' && b.touches === 2 && b.touchTeam === set.team) {
    // An untouched quick can carry across the net after the intended contact.
    // Give the called hitter control before considering the eventual landing.
    state.rally.next = { pid: set.hitter, kind: 'attack', team: set.team, touchNo: 3 };
    return;
  }
  const L = predictLanding(b);
  let landTeam = L.z >= 0 ? 0 : 1;
  // a ball that will not clear the net stays with the side it is on
  const sideNow = b.z >= 0 ? 0 : 1;
  if (landTeam !== sideNow) {
    const nc = netCrossing(b, { vx: b.vx, vy: b.vy, vz: b.vz });
    if (nc && nc.y < COURT.netH + BALL_R) landTeam = sideNow;
  }
  // a ball that will clearly fly out may still be played if it is on our side and catchable
  let team = landTeam, touchNo;
  if (b.touchTeam === team) touchNo = b.touches + 1; else touchNo = 1;
  // ball going out deep with no touch yet: players let it go (realistic "leave it" call)
  const outDeep = !inCourt(L.x, L.z) && touchNo === 1 && b.lastTeam !== team;
  state.rally.next = null;
  if (touchNo > 3) return;
  if (outDeep && rng() < 0.82) { state.rally.next = { pid: -1, kind: 'leave', team, touchNo }; return; }
  let kind, h;
  if (touchNo === 1) { kind = b.lastKind === 'spike' || b.lastKind === 'dump' ? 'dig' : 'pass'; h = kind === 'dig' ? 0.75 : PASS_H; } // [dump]
  else if (touchNo === 2) { kind = 'set'; h = Math.min(SET_H, Math.max(1.1, apexHeight(b) - 0.1)); }
  else {
    kind = 'free'; h = FREE_H;
  }
  const tc = timeToHeightDown(b, h);
  const tt = tc === null ? L.t : Math.max(0, tc);
  const cp = ballAt(b, tt);
  const cands = onCourt(state, team).filter((p) => p.id !== b.lastId || b.lastKind === 'block');
  let best = null, bestScore = 1e9;
  for (const p of cands) {
    const d = hyp(cp.x - p.x, cp.z - p.z);
    const time = d / p.top;
    let sc = time - tt;
    const k = kindOfRole(p);
    if (state.cfg.beach) sc += beachPickBias(state, p, touchNo);
    else if (touchNo === 1) {
      if (k === 'S') sc += 0.55;
      if (k === 'L') sc -= 0.25;
      if (isFront(p) && k !== 'OH') sc += 0.35;
    } else if (touchNo === 2) {
      if (k === 'S') sc -= 2.2; else if (k === 'L' || k === 'OPP') sc -= 0.2;
    }
    if (isHuman(state, p)) sc -= state.humans[p.id].lock ? 0.6 : 0.25;
    if (p.sbLate > state.t) sc += p.sbLate - state.t; // [dump] caught out by a second-ball attack
    if (sc < bestScore) { bestScore = sc; best = p; }
  }
  if (!best) return;
  state.rally.next = { pid: best.id, kind, team, touchNo, h, at: state.t + tt, cx: cp.x, cz: cp.z };
}

function reachRadius(p, kind) {
  if (kind === 'set') return 0.75;
  return 0.85;
}

function checkContacts(state, rng, prev) {
  const b = state.ball;
  if (state.phase !== 'rally') return;
  for (const p of state.players) {
    if (p.dive && tryDive(state, p, prev, rng)) return;
  }
  if (sbCheck(state, rng)) return; // [dump]
  // spikes: any airborne player with a planned or armed hit, on the team that may touch
  for (const p of state.players) {
    if (!p.air || !p.onCourt) continue;
    if (p.blocking) continue;
    const teamMay = b.touchTeam !== p.team || b.touches < 3;
    if (!teamMay) continue;
    if (b.lastId === p.id && b.lastKind !== 'block') continue; // can't hit your own touch again
    const wantsHit = isHuman(state, p) ? p.hitArmed > 0 : (p.plan?.type === 'hit' && !(p.plan.hitAt > state.t + 0.12));  // bots swing at the planned time, not off the setter's hands
    const middle = middleAttack(state, p.id);
    const recordContact = middle && state.humans[p.id]?.remote && !middle.contact && Math.abs(state.t - middle.hitAt) <= DT;
    if (!wantsHit && !recordContact) continue;
    const hp = handPoint(p, 0.28);
    const dx = b.x - hp.x, dz = b.z - hp.z, dy = b.y - hp.y;
    const hd = hyp(dx, dz);
    const lzBall = toLocal(p.team, b.x, b.z).lz;
    if (lzBall < -0.4) continue;
    const tol = isHuman(state, p) ? 0.85 : 0.8;
    if (middle && state.t < middle.hitAt - DT / 2) continue;
    if (hd < tol && dy < 0.45 && dy > -0.9) {
      if (recordContact) middle.contact = { x: b.x, y: b.y, z: b.z };
      if (!wantsHit) continue;
      const q = isHuman(state, p) ? clamp(1 - Math.max(0, -dy - 0.1) / 0.6 - Math.max(0, hd - 0.3) / 0.8, 0.05, 1)
        : clamp(1 - Math.max(0, -dy - 0.1) / 0.8 - Math.max(0, hd - 0.35) / 1.2, 0.05, 1);
      const timed = middle && isHuman(state, p) ? swingQuality(p.hitErr) : 1;
      attack(state, p, rng, q * timed);
      return;
    }
  }
  const n = state.rally.next;
  // humans pressing early or late may take any reachable ball on their side
  for (const pidStr of Object.keys(state.humans)) {
    const p = state.players[+pidStr];
    if (!p.pend || p.air || !p.onCourt) continue;
    if (tryHumanContact(state, p, rng, false, prev)) return;
  }
  if (!n || n.pid < 0) return;
  const p = state.players[n.pid];
  if (!p || p.air || p.dive) return;
  if (isHuman(state, p) && n.kind !== 'attack') {
    // remember when the human's ball passed their contact height, for late presses
    if (prev.y > n.h && b.y <= n.h && b.vy < 0) p.lateFrom = state.t;
    return;
  }
  if (n.kind === 'attack') return;
  // bot contact when the ball descends through contact height
  const h = n.h;
  if (prev.y > h && b.y <= h && b.vy < 0) {
    const d = hyp(b.x - p.x, b.z - p.z);
    const R = reachRadius(p, n.kind);
    // [jumpserve] a hot jump serve's dip can fool the passer completely: an ace
    const fooled = b.lastKind === 'serve' && state.rally.serveHeat > 0 && rng() < state.rally.serveHeat * JS.ace * (1.3 - skill(p.r.pass));
    if (!fooled && d <= R + sbAllow(state, p, state.cfg.beach && (n.kind === 'dig' || b.lastKind === 'block') ? 0.55 : 1.0)) { // [dump]
      const dive = d > R;
      const q0 = botQuality(state, p, n.kind, rng) - (dive ? 0.25 + (d - R) * 0.25 : 0);
      if (dive) setAnim(p, 'dive');
      playTouch(state, p, n.kind, clamp(q0, 0.05, 1), rng, null);
    }
  }
}

function tryHumanContact(state, p, rng, latePress, prev) {
  const b = state.ball;
  const pend = p.pend;
  if (!pend) return false;
  if (state.t - (pend.at ?? state.t) > 1.6) { p.pend = null; return false; }
  const kind = pend.kind;
  const h = contactHeight(state, kind);
  const crossing = prev ? (prev.y > h && b.y <= h && b.vy < 0) : false;
  const alreadyBelow = b.y <= h && b.vy < 0;
  if (!(crossing || (latePress && alreadyBelow) || (pend.err > 0 && alreadyBelow))) return false;
  if (b.y < 0.18) { p.pend = null; return false; }
  // pressed far too late: the ball is already past you
  if (pend.err > TIMING_W * 1.3 && !state.humans[p.id]?.remote) { p.pend = null; p.cool = 0.6; msg(state, 'Too late!', 'bad'); emit(state, { type: 'timing', pid: p.id, q: 0, label: 'LATE' }); return false; }
  const d = hyp(b.x - p.x, b.z - p.z);
  const R = reachRadius(p, kind) + 0.05;
  const lz = toLocal(p.team, b.x, b.z).lz;
  if (lz < -0.1) { p.pend = null; return false; }
  if (d > R + 0.7) { p.pend = null; msg(state, 'Out of reach: get to the ball', 'bad'); emit(state, { type: 'timing', pid: p.id, q: 0, label: 'MISSED' }); return false; }
  const dive = d > R;
  // not squared up under the ball costs control; a dive costs a lot
  let q = pend.q - (dive ? 0.3 + (d - R) * 0.5 : Math.max(0, d - 0.4) * 0.45);
  if (dive) setAnim(p, 'dive');
  q *= 0.7 + 0.3 * skill(p.r[kind === 'set' ? 'set' : 'pass']);
  if (b.lastKind === 'serve' && state.rally.serveHeat) q -= state.rally.serveHeat * JS.passHuman * (1.35 - skill(p.r.pass)); // [jumpserve]
  // team touch rules for a human taking a ball that wasn't theirs
  playTouch(state, p, kind === 'pass' && b.lastKind === 'spike' && b.touchTeam !== p.team ? 'dig' : kind, clamp(q, 0.05, 1), rng, pend.lane);
  emit(state, { type: 'timing', pid: p.id, q: pend.q, label: pend.q > 0.93 ? 'PERFECT' : pend.q > 0.65 ? 'GOOD' : pend.err < 0 ? 'EARLY' : 'LATE' });
  p.pend = null;
  return true;
}

function botQuality(state, p, kind, rng) {
  const rk = kind === 'set' ? 'set' : kind === 'attack' ? 'attack' : 'pass';
  const b = state.ball;
  const sp = hyp(hyp(b.vx, b.vz), b.vy);
  let q = skill(p.r[rk]) * DIFF[state.cfg.difficulty] * (0.8 + rng() * 0.3);
  if (kind === 'pass' || kind === 'dig') q -= clamp((sp - 13) / 26, 0, 0.45);
  if (kind === 'pass' && state.rally.serveQ !== undefined && b.lastKind === 'serve') q -= (state.rally.serveQ - 0.5) * 0.25;
  if ((kind === 'pass' || kind === 'dig') && b.lastKind === 'serve' && state.rally.serveHeat) q -= state.rally.serveHeat * JS.pass * (1.35 - skill(p.r.pass)); // [jumpserve]
  return clamp(q, 0.05, 1);
}

// Count the touch and apply the rules (four hits, double contact).
function registerTouch(state, p, kind, rng) {
  const b = state.ball;
  state.rally.holdUntil = 0;
  b.ts = 0; // [jumpserve] topspin ends at the first touch
  if (kind === 'block') {
    b.touchTeam = p.team; b.touches = 0; b.lastId = p.id; b.lastTeam = p.team; b.lastKind = 'block';
    if (state.cfg.beach) b.touches = 1; // beach: the block counts as one of the three touches
    return true;
  }
  if (b.touchTeam === p.team) {
    if (b.lastId === p.id && b.lastKind !== 'block' && b.touches > 0) { fault(state, p.team, 'Double contact', rng); return false; }
    b.touches++;
    if (b.touches > 3) { fault(state, p.team, 'Four hits', rng); return false; }
  } else { b.touchTeam = p.team; b.touches = 1; }
  b.lastId = p.id; b.lastTeam = p.team; b.lastKind = kind;
  return true;
}

// Pass, dig, set or free ball by player p with quality q.
function playTouch(state, p, kind, q, rng, laneWanted) {
  const b = state.ball;
  if (!registerTouch(state, p, kind, rng)) return;
  const team = p.team;
  const from = { x: b.x, y: b.y, z: b.z };
  let to, T;
  if (kind === 'pass' || kind === 'dig') {
    setAnim(p, p.anim === 'dive' ? 'dive' : 'pass');
    // to the setter's spot, with error growing as quality drops
    const hum = isHuman(state, p);
    const err = (1 - q) * (kind === 'dig' ? (hum ? 3.8 : 3.2) : (hum ? 3.3 : 2.6));
    const a = rng() * Math.PI * 2;
    const ss = state.cfg.beach ? toWorld(team, BEACH_PASS[0], BEACH_PASS[1]) : toWorld(team, SETTER_SPOT[0], SETTER_SPOT[1] + 0.5);
    to = { x: ss.x + Math.cos(a) * err, y: 2.4, z: ss.z + Math.sin(a) * err * 0.9 };
    if (q < (hum ? 0.3 : 0.22)) {
      // shank: wild ball, sometimes a high overpass, sometimes off the court
      const over = rng() < 0.25;
      const w = toWorld(team, (rng() - 0.5) * 12, over ? -2 - rng() * 4 : 1.5 + rng() * 8);
      to = { x: w.x, y: over ? 2.6 : 1.0, z: w.z };
    }
    T = kind === 'dig' ? 1.15 + rng() * 0.25 : 1.35 + rng() * 0.2;
    // never pass into the net from close range; lift it
    const lzTo = toLocal(team, to.x, to.z).lz;
    const minLz = kind === 'dig' ? 1.6 : 1.3;
    if (lzTo < minLz && q >= (hum ? 0.3 : 0.22)) { const w = toWorld(team, toLocal(team, to.x, to.z).lx, minLz); to.x = w.x; to.z = w.z; }
    emit(state, { type: 'hit', kind, x: b.x, y: b.y, z: b.z, power: 0.3 });
    if (kind === 'dig') state.stats[team].digs++;
    if (kind === 'dig') pstat(state, p.id, 'digs'); // [career]
    if (state.pmeta) state.pmeta.set[team] = -1;    // [career] a new possession: no setter yet
    if (isHuman(state, p) || q > 0.92) msg(state, q > 0.9 ? (kind === 'dig' ? 'Great dig!' : 'Perfect pass!') : q > 0.6 ? 'Good pass' : q > 0.3 ? 'Off the net' : 'Shanked', q > 0.6 ? 'good' : 'info');
  } else if (kind === 'set') {
    setAnim(p, 'set');
    if (b.touches === 2) sbRemember(state, p, false); // [dump]
    const choice = chooseSet(state, p, q, rng, laneWanted);
    if (choice) {
      to = choice.to; T = choice.T;
      state.rally.set = { team, hitter: choice.hitter, lane: choice.lane, hitAt: state.t + T, hx: to.x, hy: to.y, hz: to.z, q, jumpAt: choice.jumpAt };
      if (state.pmeta) state.pmeta.set[team] = p.id; // [career] assist credit if this set becomes a kill
      const h = state.players[choice.hitter];
      if (choice.jumpAt != null) {
        h.plan = { type: 'hit', at: to, hitAt: state.t + T };
        h.hitArmed = 0;
        autoMiddleJump(state, h, state.rally.set);
      } else if (!isHuman(state, h)) planHit(state, h, state.t + T, to, rng);
      else emit(state, { type: 'callout', pid: h.id, text: 'SET TO YOU! Jump!' });
      emit(state, { type: 'hit', kind: 'set', x: b.x, y: b.y, z: b.z, power: 0.2, lane: choice.lane });
    } else {
      const w = toWorld(team, -3.2, 1.2);
      to = { x: w.x, y: 3.0, z: w.z }; T = 1.3; state.rally.set = null;
    }
  } else {
    // free ball / bump over the net
    setAnim(p, 'pass');
    const w = toWorld(1 - team, (rng() - 0.5) * 5, 5 + rng() * 3);
    if (state.cfg.beach) w.z *= 0.8;
    to = { x: w.x, y: BALL_R, z: w.z }; T = 1.9;
    for (let i = 0; i < 16; i++) { const c = netCrossing(from, solveLaunch(from, to, T)); if (!c || c.y > COURT.netH + 0.35) break; T += 0.12; }
    emit(state, { type: 'hit', kind: 'free', x: b.x, y: b.y, z: b.z, power: 0.2 });
  }
  Object.assign(b, solveLaunch(from, to, T));
  b.spin = 1;
  // a pass or set should clear the net if it is meant to go over; otherwise it may hit the net (real)
  assignNext(state, rng);
}

// Pick an attacker and build the set trajectory.
function chooseSet(state, setter, q, rng, laneWanted) {
  if (state.cfg.beach) return beachChooseSet(state, setter, q, rng, laneWanted);
  const team = setter.team;
  const sl = toLocal(team, setter.x, setter.z);
  const offTarget = hyp(sl.lx - SETTER_SPOT[0], sl.lz - SETTER_SPOT[1]);
  const opts = attackOptions(state, team).filter((o) => o.hitter !== setter.id);
  if (!opts.length) return null;
  let pick = null;
  laneWanted = setterCall(state, setter, laneWanted);
  const oos = offTarget > 2.4 || q < 0.35;
  // A human hitter already in the air before the set gets a quick tempo set to their hand.
  const available = oos ? outOfSystem(state, opts) : opts;
  const pool = available.length ? available : opts;
  if (!laneWanted && currentPlay(state, team).id === 'one') {
    laneWanted = pool.find((o) => kindOfRole(state.players[o.hitter]) === 'MB')?.lane;
  }
  const airSet = airborneHitterSet(state, setter, opts, laneWanted, oos);
  if (airSet) return airSet;
  if (laneWanted) {
    pick = findCall(pool, laneWanted) || findCall(opts, laneWanted);
    if (!pick && laneWanted === '2') {
      const mid = opts.find((o) => kindOfRole(state.players[o.hitter]) === 'MB');
      if (mid) pick = { ...mid, lane: '2' };
    }
    if (oos && pick && kindOfRole(state.players[pick.hitter]) === 'MB') pick = { ...pick, lane: '2' };
  }
  if (!pick) {
    const humanOpt = pool.find((o) => isHuman(state, state.players[o.hitter]));
    if (humanOpt && !isHuman(state, setter) && rng() < (state.humans[humanOpt.hitter].lock ? 0.68 : 0.4)) pick = humanOpt;
    else {
      let tw = 0; for (const o of pool) tw += o.w;
      let r = rng() * tw; pick = pool[0];
      for (const o of pool) { r -= o.w; if (r <= 0) { pick = o; break; } }
    }
  }
  const lane = LANES[pick.lane];
  const hitter = state.players[pick.hitter];
  const hitY = hitter.reach + hitter.jumpMax * 0.95 + 0.1;
  const err = (1 - q) * (isHuman(state, setter) ? 2.2 : 1.3);
  const a = rng() * Math.PI * 2;
  const w = toWorld(team, lane.hit[0] + Math.cos(a) * err, lane.hit[1] + Math.abs(Math.sin(a)) * err * 0.7);
  let T = lane.tempo + (1 - q) * 0.15;
  if (lane.quick && offTarget > 1.3) T = 0.7;
  // Full-team control transfers from setter to hitter after this step.
  const takeover = Object.entries(state.humans).some(([id, human]) => !human.lock && state.players[id].team === team);
  if ((isHuman(state, hitter) || takeover) && isMiddleLane(pick.lane)) {
    const peak = Math.sqrt(2 * hitter.jumpMax / G);
    const land = hitter.air ? (hitter.vy + Math.sqrt(hitter.vy ** 2 + 2 * G * hitter.y)) / G + 2 * DT : 0;
    T = pick.lane === '1' || pick.lane === 'B1' ? land + peak : Math.max(T, land + peak);
    const hp = handPoint(hitter, 0.28);
    const approach = T - peak - land;
    const reach = 1.05 + approach * hitter.top * 0.7;
    const scale = Math.min(1, reach / Math.max(0.01, hyp(w.x - hp.x, w.z - hp.z)));
    const s = sideSign(team);
    const to = {
      x: clamp(lerp(hp.x, w.x, scale), -COURT.halfW + 0.25, COURT.halfW - 0.25),
      y: hitY,
      z: s * Math.max(0.4, s * lerp(hp.z, w.z, scale)),
    };
    return { hitter: hitter.id, lane: pick.lane, to, T, jumpAt: state.t + T - peak };
  }
  // a human hitter on the ground gets a touch more time to react (a quick becomes a high middle ball)
  if (isHuman(state, hitter) && !hitter.air) T = lane.quick ? Math.max(T, 0.95) : T + 0.08;
  return { hitter: pick.hitter, lane: pick.lane, to: { x: w.x, y: hitY, z: w.z }, T };
}

export function attackOptions(state, team) {
  if (state.cfg.beach) return onCourt(state, team).map((p) => ({ hitter: p.id, lane: 'BM', w: 1 }));
  const out = [];
  const pl = currentPlay(state, team);
  const add = (p, lane, w) => out.push({ hitter: p.id, lane, w: pl.fav === lane ? w * 2.5 : w });
  for (const p of onCourt(state, team)) {
    const k = kindOfRole(p);
    if (k === 'L') continue;
    if (isFront(p)) {
      if (k === 'OH') add(p, pl.OH, 4);
      else if (k === 'MB') add(p, pl.MB, 2);
      else if (k === 'OPP') add(p, pl.OPP, 3);
    } else {
      if (k === 'OH') add(p, 'P', 1.2);
      else if (k === 'OPP') add(p, 'D', 1.6);
    }
  }
  return out;
}

// ---------------------------------------------------------------- plays and set calls
const PLAYS_FIXED = PLAYS.filter((x) => !x.mix);
// The play a team runs on this possession (setter's choice resolves to a play per possession).
export function currentPlay(state, team) {
  const pl = PLAY_BY_ID[state.play?.[team]] || PLAY_BY_ID.base;
  if (!pl.mix) return pl;
  const k = (state.rally?.crossed || 0) * 7919 + (state.score?.[0] || 0) * 131 + (state.score?.[1] || 0) * 37 + team * 1009 + (state.setNo || 1) * 17;
  const h = Math.imul(k + 1, 2654435761) >>> 0;
  return PLAYS_FIXED[(h >>> 8) % PLAYS_FIXED.length];
}

export function setPlay(state, team, id) {
  if ((team !== 0 && team !== 1) || !isPlayId(id) || !state.play) return false;
  state.play[team] = id;
  return true;
}

// A new point: teams with no human on them call a play; set calls from the last rally are cleared.
function newPointPlays(state, rng) {
  for (const p of state.players) p.call = null;
  if (!state.play) state.play = ['base', 'base'];
  for (let team = 0; team < 2; team++) {
    if (Object.keys(state.humans).some((pid) => state.players[+pid]?.team === team)) continue;
    let tw = 0; for (const pl of PLAYS) tw += BOT_PLAY_W[pl.id] || 1;
    let r = rng() * tw;
    for (const pl of PLAYS) { r -= BOT_PLAY_W[pl.id] || 1; if (r <= 0) { state.play[team] = pl.id; break; } }
  }
}

// inp.play: the team's play call. inp.call: the set a human setter wants (held until the set).
function humanCalls(state, p, inp) {
  if (inp.play) setPlay(state, p.team, String(inp.play));
  if (inp.call && LANES[inp.call]) {
    const n = state.rally.next;
    if (state.phase === 'rally' && n && n.kind === 'set' && n.pid === p.id) p.call = String(inp.call);
  }
}

// A human setter's tapped call wins over the stick; bots ignore calls.
function setterCall(state, setter, laneWanted) {
  if (!isHuman(state, setter)) return laneWanted;
  const c = setter.call; setter.call = null;
  return c && LANES[c] ? c : laneWanted;
}

function findCall(opts, lane) {
  const o = opts.find((x) => x.lane === lane);
  if (o) return o;
  const c = opts.find((x) => OOS_LANE[x.lane] === lane);
  return c ? { ...c, lane } : null;
}

// Out of system: no quicks, fast pin sets become high balls.
function outOfSystem(state, opts) {
  return opts.map((o) => {
    if (kindOfRole(state.players[o.hitter]) === 'MB') return { ...o, lane: '2' };
    if (isMiddleLane(o.lane)) return { ...o, lane: '5' };
    return OOS_LANE[o.lane] ? { ...o, lane: OOS_LANE[o.lane] } : o;
  });
}

// A human hitter who jumped before the set: set to their hand if it can physically get there
// (time to their peak >= 0.18 s, set speed under 13 m/s), unless a human setter called someone else.
function airborneHitterSet(state, setter, opts, laneWanted, oos) {
  const b = state.ball;
  const called = laneWanted && isHuman(state, setter) ? findCall(opts, laneWanted) : null;
  for (const o of opts) {
    const h = state.players[o.hitter];
    if (!isHuman(state, h) || !h.air) continue;
    if (called && called.hitter !== h.id) { emit(state, { type: 'callout', pid: h.id, text: 'Decoy: the setter called another hitter' }); continue; }
    const tPeak = h.vy / G;
    if (tPeak < 0.18) { emit(state, { type: 'callout', pid: h.id, text: 'Jumped too early: you were the decoy' }); continue; }
    const hp = handPoint(h, 0.3);
    const at = { x: hp.x + h.vx * tPeak, y: hp.y + h.vy * tPeak - 0.5 * G * tPeak * tPeak - 0.05, z: hp.z + h.vz * tPeak };
    const v = solveLaunch({ x: b.x, y: b.y, z: b.z }, at, tPeak);
    if (hyp(hyp(v.vx, v.vz), v.vy) > 13) { emit(state, { type: 'callout', pid: h.id, text: 'Too far from the setter: decoy' }); continue; }
    const lane = oos && OOS_LANE[o.lane] ? OOS_LANE[o.lane] : o.lane;
    emit(state, { type: 'timing', pid: h.id, q: tPeak < 0.32 ? 1 : 0.7, label: tPeak < 0.32 ? 'IN SYNC' : 'EARLY TAKEOFF' });
    return { hitter: h.id, lane, to: at, T: tPeak, jumpAt: isMiddleLane(lane) ? state.t : undefined };
  }
  return null;
}

// Time (sim s) until the setter's touch on this team's possession, or null.
export function setContactIn(state, team) {
  const n = state.rally.next;
  if (state.phase !== 'rally' || !n || n.kind !== 'set' || n.team !== team) return null;
  return timeToHeightDown(state.ball, n.h);
}

// Bot hitters wait at their approach start, then run in so a set on their lane would meet them
// (quick hitters are at the take-off spot as the setter touches it).
function hitterRunTarget(state, team, p, opt, n) {
  const L = LANES[opt.lane];
  const start = toWorld(team, L.start[0], L.start[1]);
  if (n.kind !== 'set' || n.touchNo !== 2) return start;
  const tc = timeToHeightDown(state.ball, n.h);
  if (tc === null) return start;
  const tPeak = Math.sqrt(2 * p.jumpMax / G);
  const take = toWorld(team, L.hit[0] - 0.15, L.hit[1] + 0.55);
  const jumpIn = tc + L.tempo - tPeak * 0.92;
  const run = hyp(take.x - p.x, take.z - p.z) / (p.top * 0.85) + 0.1;
  return jumpIn <= run ? take : start;
}

// A bot quick hitter who was not set still goes up (a decoy), right as the set leaves.
function decoyJump(state, p, team) {
  const b = state.ball, st = state.rally.set;
  if (isHuman(state, p) || !isFront(p) || !st || st.team !== team || st.hitter === p.id) return false;
  if (b.lastKind !== 'set' || b.lastTeam !== team || !b.launch || state.t - b.launch.t > 0.12) return false;
  const opt = attackOptions(state, team).find((o) => o.hitter === p.id);
  if (!opt || !LANES[opt.lane]?.quick) return false;
  const L = LANES[opt.lane];
  const take = toWorld(team, L.hit[0] - 0.15, L.hit[1] + 0.55);
  if (hyp(take.x - p.x, take.z - p.z) > 1.0) return false;
  startJump(state, p, 0.85);
  return true;
}

// The calls a human setter can make right now: one per attacker in the play (out-of-system
// passes drop the quicks). Sorted left to right, back row last.
export function setCallOptions(state, pid) {
  const p = state.players[pid];
  if (!p || state.cfg.beach) return []; // beach: the stick picks left, middle or right (beachLane)
  const team = p.team, b = state.ball, n = state.rally.next;
  let opts = attackOptions(state, team).filter((o) => o.hitter !== pid);
  if (n && n.kind === 'set' && n.team === team) {
    const tc = timeToHeightDown(b, n.h);
    const cp = ballAt(b, tc === null ? 0 : Math.max(0, tc));
    const l = toLocal(team, cp.x, cp.z);
    if (hyp(l.lx - SETTER_SPOT[0], l.lz - SETTER_SPOT[1]) > 2.4) opts = outOfSystem(state, opts);
  }
  return opts.map((o) => {
    const L = LANES[o.lane], h = state.players[o.hitter], r = state.teams[team]?.roster?.[h.ri];
    return { lane: o.lane, call: L.call || o.lane, hitter: o.hitter, name: r?.name || '', num: r?.num ?? '', back: L.hit[1] > 2, lx: L.hit[0] };
  }).sort((a, c) => (a.back - c.back) || (a.lx - c.lx));
}

// Stick quick pick: left = leftmost front set, right = rightmost, up = the middle's set, down = pipe (else D).
export function setCallDirs(state, pid) {
  const opts = setCallOptions(state, pid);
  const front = opts.filter((o) => !o.back);
  const mid = front.find((o) => kindOfRole(state.players[o.hitter]) === 'MB') || front.find((o) => LANES[o.lane].quick) || null;
  const down = opts.find((o) => o.lane === 'P') || opts.find((o) => o.lane === 'D') || null;
  // left/right from the other front hitters, so every hitter gets a direction (a slide sits right of the opposite's 2)
  const side = front.length > 2 && mid ? front.filter((o) => o !== mid) : front;
  const l = side[0] || null, r = side.length > 1 ? side[side.length - 1] : null;
  return { l: l?.lane ?? null, r: r?.lane ?? null, u: mid?.lane ?? null, d: down?.lane ?? null, opts };
}

// Time scale the game layer should run at: slow while a human setter's ball comes down to them
// and they have not called a set yet. DOM-free; cfg.slowMo false turns it off.
export function slowMoTarget(state) {
  if (state.cfg?.beach || state.cfg?.slowMo === false || state.phase !== 'rally') return 1;
  const n = state.rally.next;
  if (!n || n.kind !== 'set' || n.pid < 0 || !state.humans[n.pid]) return 1;
  const p = state.players[n.pid];
  if (!p || ((p.call || p.air) && state.rally.dump?.pid !== p.id)) return 1; // [dump] stays slow through a committed dump
  const tc = timeToHeightDown(state.ball, n.h);
  if (tc === null || tc <= 0 || tc > 0.5) return 1;
  return SLOW_MO;
}

// The route this player runs in the team's play (null if they are not an attacker in it).
export function routeFor(state, pid) {
  const p = state.players[pid];
  if (!p || !p.onCourt || state.cfg.beach) return null;
  const opt = attackOptions(state, p.team).find((o) => o.hitter === pid);
  if (!opt) return null;
  const L = LANES[opt.lane];
  const auto = isMiddleLane(opt.lane);
  return { lane: opt.lane, call: L.call || opt.lane, name: L.name, tip: auto ? 'Automatic jump · Aim and tap SPIKE' : L.tip || '', quick: !!L.quick, auto, play: currentPlay(state, p.team) };
}

// Rotation slots from state.rot (for a guest's mirror, which only gets rot in snapshots).
export function syncSlots(state) {
  for (let team = 0; team < 2; team++) {
    for (const p of teamPlayers(state, team)) p.slot = -1;
    lineup(state, team).forEach((ri, slot) => { state.players[team * 7 + ri].slot = slot; });
  }
}

// Bot hitter: approach and jump so the hand meets the set.
function planHit(state, h, hitAt, at, rng) {
  const tPeak = Math.sqrt(2 * h.jumpMax / G);
  const errT = (rng() - 0.5) * 0.12 * (1.2 - skill(h.r.attack));
  const jumpAt = hitAt - tPeak * 0.92 + errT;
  const s = sideSign(h.team);
  const take = { x: at.x - 0.15 * s, z: at.z + s * 0.55 };
  h.plan = { type: 'approach', jumpAt, take, hitAt, at };
}

function swingQuality(error) {
  return clamp(1 - Math.abs(error) / TIMING_W, 0.12, 1);
}

export function middleAttack(state, pid) {
  const set = state.rally.set;
  return state.phase === 'rally' && set?.hitter === pid && Number.isFinite(set.jumpAt) ? set : null;
}

function autoMiddleJump(state, p, set) {
  if (!set || set.jumpAt == null || p.air || state.t + DT / 2 < set.jumpAt || state.t >= set.hitAt) return;
  startJump(state, p);
  const hand = handPoint(p, 0.28);
  const steps = Math.max(1, Math.round((set.hitAt - state.t) / DT));
  const travel = DT * (1 - 0.985 ** steps) / (1 - 0.985);
  p.vx = clamp((set.hx - hand.x) / travel, -6, 6);
  p.vz = clamp((set.hz - hand.z) / travel, -6, 6);
}

function attack(state, p, rng, qContact, sb = false) { // [dump] sb: a setter's second-ball swing
  const b = state.ball;
  const team = p.team, opp = 1 - team;
  const front = isFront(p);
  // back-row attack rule: a back-row player hitting above the net must take off behind the 3 m line
  if (!front && !state.cfg.beach && p.takeoffLz < 3 - 0.05 && b.y > COURT.netH) {
    if (!registerTouch(state, p, 'spike', rng)) return;
    setAnim(p, 'spike');
    return fault(state, team, 'Back-row attack', rng);
  }
  if (!registerTouch(state, p, 'spike', rng)) return;
  setAnim(p, 'spike');
  const human = isHuman(state, p);
  const sq = state.rally.set && state.rally.set.team === team ? state.rally.set.q : 0.6;
  let q = human ? qContact * (0.75 + 0.25 * skill(p.r.attack)) : clamp(skill(p.r.attack) * DIFF[state.cfg.difficulty] * (0.82 + rng() * 0.28) * (0.75 + 0.25 * sq) * (0.6 + 0.4 * qContact), 0.05, 1);
  const from = { x: b.x, y: b.y, z: b.z };
  const pl = toLocal(team, b.x, b.z);
  // aim (opponent court local coords: lx from the hitter's view, lz from the net on the far side)
  let lx, lz, tip = false;
  if (human) {
    const a0 = spikeAimLocal(p.hitAim?.sx ?? p.aimLx, p.hitAim?.sy ?? p.aimLz, pl.lx);
    lx = a0.lx; lz = a0.lz; tip = a0.tip;
  } else if (sb) { [lx, lz] = openSpot(state, p, SB_ATTACK_SPOTS, rng, 2.5); // [dump]
  } else {
    tip = rng() < 0.1;
    if (tip) { lx = (rng() - 0.5) * 5; lz = 1.3 + rng() * 1.2; }
    else {
      const cross = rng() < 0.55;
      lx = cross ? -pl.lx * (0.4 + rng() * 0.5) : pl.lx * 0.9 + (rng() - 0.5) * 1.2;
      lz = 4 + rng() * 4.6;
    }
  }
  if (state.cfg.beach) [lx, lz] = beachShotAim(lx, lz, tip, state, p, human, rng);
  const err = (1 - q) * (tip ? 1.4 : human ? 2.7 : 2.6);
  const a = rng() * Math.PI * 2;
  lx += Math.cos(a) * err * rng(); lz += Math.sin(a) * err * rng();
  // convert: hitter-view lx -> world on the opponent's side (right of the hitter = left of the receiver)
  const wx = sideSign(team) * lx;
  const wz = -sideSign(team) * lz;
  let T;
  if (tip) T = 0.8 + rng() * 0.2;
  else {
    const speed = (15 + p.r.attack * 1.05 * (0.55 + 0.45 * q) + (human ? 2 : 0)) * (sb ? 0.84 : 1); // [dump] no approach
    const dist = hyp(wx - from.x, wz - from.z);
    T = clamp(dist / speed, 0.3, 0.9);
  }
  let v = solveLaunch(from, { x: wx, y: BALL_R, z: wz }, T);
  // contact low on the ball: a poor swing may not clear the net
  const nc = netCrossing(from, v);
  if (nc && nc.y < COURT.netH + 0.15 && !tip) {
    if (q > 0.55 || !human) { // good hitters roll it over by hitting a touch higher / deeper
      for (let i = 0; i < 10; i++) { T += 0.05; v = solveLaunch(from, { x: wx, y: BALL_R, z: wz }, T); const c = netCrossing(from, v); if (!c || c.y > COURT.netH + 0.15) break; }
    }
  }
  Object.assign(b, v);
  b.spin = tip ? 0 : 30;
  b.lastKind = tip ? 'tip' : 'spike';
  emit(state, { type: 'hit', kind: tip ? 'tip' : 'spike', x: b.x, y: b.y, z: b.z, power: tip ? 0.2 : 0.5 + 0.5 * q, ...(sb ? { sb: 1, pid: p.id } : {}) }); // [dump]
  if (human) emit(state, { type: 'timing', pid: p.id, q: qContact, label: qContact > 0.85 ? 'CRUSHED' : qContact > 0.55 ? 'GOOD SWING' : 'WEAK' });
  p.plan = null; p.hitArmed = 0; p.cool = 0.5;
  state.rally.set = null;
  state.rally.lastAttack = { team, x: b.x, t: state.t };
  if (state.pmeta) state.pmeta.atk = p.id; // [career] kill credit when the ball goes down off our block (beach)
  assignNext(state, rng);
}

// Blocks: the attacked ball crossing the net near raised hands.
function checkBlock(state, fromTeam, cx, cy, rng) {
  const b = state.ball;
  if (b.lastKind !== 'spike' && b.lastKind !== 'tip' && b.lastKind !== 'dump') return false; // [dump]
  const defTeam = 1 - fromTeam;
  let best = null, bestTop = 0;
  for (const p of onCourt(state, defTeam)) {
    if (!p.air || !(isFront(p) || state.cfg.beach)) continue;
    const lz = toLocal(defTeam, p.x, p.z).lz;
    if (lz > 1.3) continue;
    const top = p.reach + p.y + 0.22;
    if (Math.abs(p.x - cx) <= (state.cfg.beach ? 0.5 : 0.62) && cy <= top && cy >= COURT.netH - 0.1) {
      if (top > bestTop) { bestTop = top; best = p; }
    }
  }
  if (!best) return false;
  const p = best;
  const human = isHuman(state, p);
  const timing = clamp(p.y / p.jumpMax, 0, 1);
  const sk = human ? 0.65 + 0.35 * skill(p.r.block) : skill(p.r.block) * DIFF[state.cfg.difficulty];
  const over = (bestTop - cy) / 0.6;
  const r = rng();
  const pStuff = clamp(0.07 + 0.24 * sk * timing + 0.06 * over, 0.04, 0.42);
  const pSoft = 0.32;
  const pTool = b.lastKind === 'dump' ? 0 : 0.12; // [dump] a soft dump is not tooled
  if (state.cfg.beach && r >= pStuff + pSoft + pTool) return false; // beach: a miss is no touch (it would count as one)
  registerTouch(state, p, 'block', rng);
  emit(state, { type: 'hit', kind: 'block', x: cx, y: cy, z: 0, power: 0.7 });
  const sAtt = sideSign(fromTeam);
  b.z = sAtt * 0.12; b.x = cx; b.y = cy;
  if (r < pStuff) {
    b.vz = sAtt * (2.5 + rng() * 3); b.vy = -2 - rng() * 3; b.vx = (rng() - 0.5) * 2;
    b.z = sAtt * 0.15;
    msg(state, 'BLOCKED!', 'good');
    if (state.cfg.beach) b.vy -= 2.5; // one big blocker at the net: a stuff drops straight down
    b.touchTeam = fromTeam; b.touches = 0; // the attackers get three fresh touches
    b.lastTeam = defTeam; b.lastId = p.id; b.lastKind = 'block';
  } else if (r < pStuff + pSoft) {
    b.z = -sAtt * 0.15; b.vz = -sAtt * (1 + rng() * 2); b.vy = 3 + rng() * 2.5; b.vx = (rng() - 0.5) * 1.5;
    msg(state, 'Touched!', 'info');
  } else if (r < pStuff + pSoft + pTool) {
    b.z = -sAtt * 0.15; b.vz = -sAtt * (5 + rng() * 4); b.vy = 2 + rng() * 2; b.vx = (cx >= 0 ? 1 : -1) * (5 + rng() * 4);
    msg(state, 'Off the block!', 'info');
  } else {
    return false;
  }
  state.rally.set = null;
  assignNext(state, rng);
  return true;
}

// ---------------------------------------------------------------- [dump] second-ball attacks
// On the team's second ball the setter (beach: whoever takes the second touch) can go up and, instead
// of setting, tip it over (a dump; on beach a knuckle "poke", since an open-hand tip is illegal there)
// or swing at it (a setter attack). Indoor, only a FRONT-ROW setter may: a back-row player can't attack
// a ball above the net from in front of the 3 m line, so the option is not offered (and attack() still
// calls "Back-row attack" if it happens anyway). Bots follow the same rule.
// state.rally.dump = { pid, team, hitAt, jumpAt, hy, commitT, choice, q, press, contact, dead, jumped }
// while a setter is committed. Defending bots may read it (block/pass rating + how predictable the
// setter has been); the ones who don't are a beat late.
const SB_REACH = 0.95;   // hand to ball (horizontal) at the planned contact
const sbKey = (state) => `${state.rally.crossed || 0}|${state.ball.touchTeam}|${state.ball.touches}|${state.ball.lastId}|${state.score}`;

// Contact height and timing for a jump second ball by p, from the ball's current flight (null: can't).
function planSecondBall(state, p) {
  const b = state.ball;
  if (b.vy > 0 && apexHeight(b) < COURT.netH + 0.3) return null;
  const tPeak = Math.sqrt(2 * p.jumpMax / G);
  let hy = Math.min(p.reach + 0.12 + p.jumpMax * 0.97, apexHeight(b) - 0.04);
  let tc = timeToHeightDown(b, hy);
  if (tc === null) return null;
  let jumpAt = state.t + tc - tPeak;
  if (jumpAt < state.t - DT) {
    // late call: jump now and meet it on the way up, lower
    const v0 = Math.sqrt(2 * G * p.jumpMax);
    tc = null;
    for (let u = DT; u < 1.2; u += DT) {
      const hand = p.reach + 0.12 + v0 * u - 0.5 * G * u * u;
      const by = b.y + b.vy * u - 0.5 * G * u * u;
      if (by <= hand && b.vy - G * u < 0) { tc = u; hy = by; break; }
    }
    if (tc === null) return null;
    jumpAt = state.t;
  }
  if (hy < COURT.netH + 0.12) return null;
  return { hitAt: state.t + tc, jumpAt, hy, tc };
}

// Why the second-ball option is not available to p right now (null = it is).
function sbBlocked(state, p) {
  if (!state.cfg.beach && !isFront(p)) return 'BACK ROW';
  const n = state.rally.next, b = state.ball;
  const tc = timeToHeightDown(b, n.h);
  const cp = ballAt(b, Math.max(0, tc ?? 0));
  const l = toLocal(p.team, cp.x, cp.z);
  if (l.lz > (state.cfg.beach ? 3.2 : 2.0) || l.lz < 0.1) return 'OFF NET';
  const plan = planSecondBall(state, p);
  if (!plan) return 'TOO LOW';
  const at = ballAt(b, plan.tc);
  if (hyp(at.x - p.x, at.z - p.z) > 2.2) return 'TOO FAR';
  return null;
}

// For the HUD (host, local game or a guest's mirror): null, or the state of my second-ball option.
export function secondBallInfo(state, pid) {
  if (state.phase !== 'rally') return null;
  const p = state.players[pid];
  if (!p || !p.onCourt) return null;
  const beach = !!state.cfg.beach, d = state.rally.dump;
  if (d && d.pid === pid) return { mode: 'committed', beach, label: beach ? 'POKE' : 'TIP', t: d.hitAt - state.t };
  const n = state.rally.next;
  if (!n || n.kind !== 'set' || n.pid !== pid || n.team !== p.team || n.touchNo !== 2 || p.air || p.dive) return null;
  const why = sbBlocked(state, p);
  return why ? { mode: 'blocked', beach, why } : { mode: 'offer', beach, label: beach ? 'POKE' : 'DUMP' };
}

// Human input while it's their second ball (returns true if it used the input).
function sbInput(state, p, inp, rng) {
  if (state.phase !== 'rally') return false;
  const d = state.rally.dump;
  if (d && d.pid === p.id) {
    const kind = inp.jump ? 'dump' : inp.action ? 'attack' : null;
    if (!kind || d.press || d.dead) return !!kind;
    const err = (kind === 'dump' ? inp.jumpErr : inp.err) ?? state.t - DT - d.hitAt;
    if (Math.abs(err) > TIMING_W * 1.35) { sbWhiff(state, p, err); return true; }
    d.press = { kind, err, sx: (kind === 'attack' ? inp.actionSx : undefined) ?? p.aimLx, sy: (kind === 'attack' ? inp.actionSy : undefined) ?? p.aimLz };
    if (d.contact) {
      // pressed late: the ball already reached the hand. Play it from there (an online press from the
      // spot the host saw at contact, a local one if the ball is still in reach).
      if (state.humans[p.id]?.remote) Object.assign(state.ball, d.contact);
      sbContact(state, p, rng);
    }
    return true;
  }
  if (!inp.jump) return false;
  const info = secondBallInfo(state, p.id);
  if (!info) return false;
  if (info.mode === 'blocked') {
    msg(state, info.why === 'BACK ROW' ? 'Back-row setter: no dump (a back-row attack is a fault)' : info.why === 'OFF NET' ? 'Too far off the net to dump' : 'Too low to dump', 'bad');
    return true;
  }
  if (p.pend) return true;
  const plan = planSecondBall(state, p);
  if (!plan) { msg(state, 'Too late to go up', 'bad'); return true; }
  state.rally.dump = { pid: p.id, team: p.team, ...plan, commitT: state.t, choice: null, q: 0, press: null, contact: null, dead: false, jumped: false };
  emit(state, { type: 'callout', pid: p.id, text: state.cfg.beach ? 'Up for a shot! POKE or SPIKE on the ring' : 'Up for a dump! TIP or SPIKE on the ring' });
  return true;
}

function sbWhiff(state, p, err) {
  const d = state.rally.dump;
  if (d) d.dead = true;
  msg(state, err < 0 ? 'Too early!' : 'Too late!', 'bad');
  emit(state, { type: 'timing', pid: p.id, q: 0, label: err < 0 ? 'EARLY' : 'LATE' });
}

// Called every step from stepMatch: bot setters decide, committed setters take off, stale plans expire.
function stepSecondBall(state, rng) {
  if (state.phase !== 'rally') { state.rally.dump = null; return; }
  const b = state.ball, n = state.rally.next;
  let d = state.rally.dump;
  if (!d && n && n.kind === 'set' && n.touchNo === 2 && n.pid >= 0) {
    const p = state.players[n.pid];
    const key = sbKey(state);
    if (p && !isHuman(state, p) && !p.air && !p.dive && p.sbKey !== key) {
      const tc = timeToHeightDown(b, n.h);
      if (tc !== null && tc < 0.78 && tc > 0.3) {
        p.sbKey = key;
        const pick = botSecondBall(state, p, rng);
        if (pick) d = state.rally.dump = { pid: p.id, team: p.team, ...pick.plan, commitT: state.t, choice: pick.kind, q: pick.q, press: null, contact: null, dead: false, jumped: false };
      }
    }
  }
  if (!d) return;
  const p = state.players[d.pid];
  if (!p || !p.onCourt || b.touchTeam !== p.team || b.lastId === p.id || (d.dead && state.t > d.hitAt + 0.5)) { state.rally.dump = null; return; }
  if (!d.jumped && !p.air && !p.dive && state.t + DT / 2 >= d.jumpAt) {
    d.jumped = true;
    startJump(state, p, 1);
    setAnim(p, 'set');   // looks like a jump set until the last moment
    const at = ballAt(b, Math.max(0, d.hitAt - state.t));
    const hand = handPoint(p, 0.28);
    const steps = Math.max(1, Math.round((d.hitAt - state.t) / DT));
    const travel = DT * (1 - 0.985 ** steps) / (1 - 0.985);
    const A = isHuman(state, p) ? 1.8 : 3;
    p.vx = clamp((at.x - hand.x) / travel, -A, A); p.vz = clamp((at.z - hand.z) / travel, -A, A);
    readSecondBall(state, p, d, at, rng);
  }
}

// checkContacts: the committed setter meets the ball at the planned time.
function sbCheck(state, rng) {
  const d = state.rally.dump;
  if (!d || d.dead) return false;
  const p = state.players[d.pid];
  if (!d.contact && state.t + DT / 2 >= d.hitAt) {
    const b = state.ball;
    d.contact = { x: b.x, y: b.y, z: b.z, vx: b.vx, vy: b.vy, vz: b.vz };
    d.contactT = state.t;
  }
  if (!d.contact) return false;
  if (!isHuman(state, p) || d.press) return sbContact(state, p, rng);
  const hu = state.humans[p.id];
  const grace = hu?.remote ? clamp((hu.lag ?? 0.15) + 0.1, 0.15, 0.4) : TIMING_W * 1.35;
  if (state.t - d.contactT > grace) sbWhiff(state, p, 1);
  return false;
}

function sbContact(state, p, rng) {
  const d = state.rally.dump, b = state.ball;
  if (!p.air) { sbWhiff(state, p, d.press ? d.press.err : 1); return false; }
  const hp = handPoint(p, 0.28);
  const hd = hyp(b.x - hp.x, b.z - hp.z), dy = b.y - hp.y;
  if (hd > SB_REACH || dy > 0.55 || dy < -0.9) {
    d.dead = true;
    msg(state, 'Out of reach: get under the ball', 'bad');
    if (isHuman(state, p)) emit(state, { type: 'timing', pid: p.id, q: 0, label: 'MISSED' });
    return false;
  }
  const human = isHuman(state, p);
  const kind = human ? d.press.kind : d.choice;
  const reachQ = clamp(1 - Math.max(0, hd - 0.35) / 1.0 - Math.max(0, -dy - 0.15) / 1.2, 0.3, 1);
  let q;
  if (human) {
    const tq = timingQ(d.press.err);
    q = clamp(tq * reachQ * (kind === 'dump' ? 0.7 + 0.3 * skill(p.r.set) : 1), 0.05, 1);
    emit(state, { type: 'timing', pid: p.id, q: tq, label: tq > 0.9 ? 'PERFECT' : tq > 0.6 ? 'GOOD' : d.press.err < 0 ? 'EARLY' : 'LATE' });
  } else q = clamp(d.q * reachQ, 0.05, 1);
  playSecondBall(state, p, kind, q, rng, human ? { sx: d.press.sx, sy: d.press.sy } : null);
  return true;
}

// Who has gone for second balls lately (predictability): true = dump or setter attack.
function sbRemember(state, p, went) {
  const h = (state.sbHist ??= {});
  const a = (h[p.id] ??= []);
  a.push(!!went); if (a.length > 10) a.shift();
}

function playSecondBall(state, p, kind, q, rng, aim) {
  const b = state.ball, team = p.team;
  state.rally.dump = null;
  sbRemember(state, p, true);
  if (kind === 'attack') {
    if (aim) p.hitAim = aim;
    attack(state, p, rng, q, true);
  } else {
    if (!registerTouch(state, p, 'dump', rng)) return;
    setAnim(p, 'dump');
    // back-row rule (the option is not offered, but never let it slip through)
    if (!state.cfg.beach && !isFront(p) && b.y > COURT.netH) return fault(state, team, 'Back-row attack', rng);
    let [lx, lz] = aim ? dumpAimLocal(state, p, aim.sx, aim.sy) : botDumpAim(state, p, rng);
    const err = (1 - q) * 1.9, a = rng() * Math.PI * 2;
    lx += Math.cos(a) * err * rng(); lz += Math.sin(a) * err * rng();
    const s = sideSign(team);
    const from = { x: b.x, y: b.y, z: b.z }, to = { x: s * lx, y: BALL_R, z: -s * Math.max(0.3, lz) };
    // just over the tape: a clean dump skims it, a loose one floats (easy to dig) or finds the net
    let over = BALL_R + 0.07 + rng() * 0.22;
    if (q < 0.5 && rng() < 0.45) over += (0.5 - q) * 1.6;
    if (q < 0.38 && rng() < 0.5) over = BALL_R - 0.05 - rng() * 0.25;
    const tz = Math.abs(from.z) + Math.abs(to.z), f = clamp(Math.abs(from.z) / tz, 0.05, 0.95);
    const yc = COURT.netH + over, lift = yc - from.y - f * (to.y - from.y);
    const dist = hyp(to.x - from.x, to.z - from.z);
    const T = Math.max(lift > 0 ? Math.sqrt(2 * lift / (G * f * (1 - f))) : 0, dist / 12, 0.38);
    const v = solveLaunch(from, to, T);
    Object.assign(b, v);
    b.spin = 0;
    emit(state, { type: 'hit', kind: 'dump', x: b.x, y: b.y, z: b.z, power: 0.25, pid: p.id });
    msg(state, state.cfg.beach ? 'Poke shot on two!' : 'Setter dump!', 'info');
    pstat(state, p.id, 'dumps');
    p.plan = null; p.hitArmed = 0; p.cool = 0.5;
    state.rally.set = null;
    state.rally.lastAttack = { team, x: b.x, t: state.t };
    if (state.pmeta) { state.pmeta.atk = p.id; state.pmeta.set[team] = -1; }
  }
  if (state.phase !== 'rally') return;
  state.rally.sbBall = { id: p.id, kind, t: state.t };
  sbCaught(state, p, kind, rng);
  assignNext(state, rng);
}

// 0..1: how often this setter has gone for it lately (before this one).
function sbPredict(state, p) {
  const a = state.sbHist?.[p.id] || [];
  const r = a.slice(-6);
  let k = r.filter(Boolean).length / 6;
  if (a.length && a[a.length - 1]) k += 0.25;       // the same move again
  return clamp(k, 0, 1);
}

// The defence reads the setter going up: readers (block or pass rating, how predictable the setter has
// been, a human's early, telegraphed call) react at once, and a front-row reader near the ball goes up
// with the setter. The rest are caught a beat late when the ball comes over (sbCaught).
function readSecondBall(state, setter, d, at, rng) {
  const opp = 1 - setter.team, pred = sbPredict(state, setter);
  const tele = isHuman(state, setter) ? clamp((d.hitAt - d.commitT - 0.5) * 0.45, 0, 0.25) : 0;
  const blocker = state.cfg.beach ? beachBlocker(state, opp) : -1;
  for (const q of onCourt(state, opp)) {
    q.sbRead = false; q.sbLate = 0; q.sbBlock = null;
    if (isHuman(state, q) || q.air || q.dive) continue;
    const net = state.cfg.beach ? q.id === blocker : isFront(q);
    const pr = clamp(0.16 + 0.3 * (skill(net ? q.r.block : q.r.pass) - 0.42) / 0.58 + 0.45 * pred + tele, 0.05, 0.85);
    if (rng() >= pr) continue;
    q.sbRead = true;
    const ql = toLocal(opp, q.x, q.z);
    if (net && ql.lz < 1.8 && Math.abs(q.x - at.x) < 1.7) q.sbBlock = { x: at.x, jumpAt: d.hitAt - 0.2 - rng() * 0.08, until: d.hitAt + 0.3 };
    else if (!net) q.sbBlock = { cover: toWorld(opp, clamp(ql.lx * 0.7, -3, 3), clamp(ql.lz - 2.6, 3.2, 5)), until: d.hitAt + 0.1 };   // creep in for the tip
  }
}
// Contact: the defenders who did not read it are a beat late.
function sbCaught(state, setter, kind, rng) {
  const opp = 1 - setter.team, blocker = state.cfg.beach ? beachBlocker(state, opp) : -1;
  for (const q of onCourt(state, opp)) {
    if (q.sbRead || isHuman(state, q) || q.dive) continue;
    const net = state.cfg.beach ? q.id === blocker : isFront(q);
    // beach: two defenders set up for the attack on three, so a shot on two catches them out for longer
    q.sbLate = state.t + (kind === 'attack' ? (net ? 0.14 : 0.04) + rng() * 0.1 : (net ? 0.2 : 0.12) + rng() * 0.16) * (state.cfg.beach ? 2.4 : 1);
  }
}
// aiThink: a late defender keeps going where they were going; a reading blocker steps in and goes up.
function sbDefend(state, p) {
  if (p.sbLate > state.t) return true;
  const k = p.sbBlock;
  if (!k) return false;
  if (state.t > k.until || state.phase !== 'rally') { p.sbBlock = null; return false; }
  if (k.cover) { p.tx = k.cover.x; p.tz = k.cover.z; return true; }
  const w = toWorld(p.team, toLocal(p.team, k.x, 0).lx, 0.45);
  p.tx = w.x; p.tz = w.z; p.blocking = true;
  if (state.t >= k.jumpAt && !p.air) { startJump(state, p, 0.9); setAnim(p, 'block'); p.vx = clamp((k.x - p.x) / 0.3, -2.5, 2.5); p.sbBlock = null; }
  return true;
}

// checkContacts: how far a bot can stretch (beyond its reach) for a second-ball attack it did not read.
function sbAllow(state, p, allow) {
  const sb = state.rally.sbBall, b = state.ball;
  if (!sb || b.lastId !== sb.id || (b.lastKind !== 'dump' && b.lastKind !== 'spike')) return allow;
  return p.sbRead ? allow : Math.min(allow, sb.kind === 'dump' ? (state.cfg.beach ? 0.35 : 0.5) : 1.0);
}

// Open spots for a dump, hitter-view local coords (lx from the setter's view, lz from the net, far side).
const DUMP_SPOTS = [[-3.3, 1.5], [-1.8, 2.3], [0, 1.9], [1.8, 2.3], [3.3, 1.5], [-3.7, 7.9], [3.7, 7.9], [0, 4.3], [-2.7, 4.0], [2.7, 4.0]];
// Score = distance to the nearest defender, less how far they can run while it flies (deep = slower ball).
function openSpot(state, p, spots, rng, noise = 0.6, run = 0) {
  const s = sideSign(p.team), k = state.cfg.beach ? 0.85 : 1;
  const opp = onCourt(state, 1 - p.team);
  const scored = spots.map((c) => {
    const wx = s * c[0] * k, wz = -s * c[1] * k;
    let dmin = 1e9;
    for (const o of opp) dmin = Math.min(dmin, hyp(o.x - wx, o.z - wz));
    return { c: [c[0] * k, c[1] * k], d: dmin - run * (0.35 + 0.06 * c[1]) + (rng ? rng() * noise : 0) };
  }).sort((a, c) => c.d - a.d);
  return scored[0].c;
}
function botDumpAim(state, p, rng) { return openSpot(state, p, DUMP_SPOTS, rng, 0.8, state.cfg.beach ? 1.2 : 3.5); }
// A human's dump: stick centred = the open spot; down = just over the net; up = pushed deep; else short to that side.
export function dumpAimLocal(state, p, sx, sy) {
  if (Math.abs(sx) < 0.3 && Math.abs(sy) < 0.3) return openSpot(state, p, DUMP_SPOTS, null, 0, state.cfg.beach ? 1.2 : 3.5);
  const k = state.cfg.beach ? 0.85 : 1;
  const lz = sy < -0.4 ? 1.3 : sy > 0.45 ? 7.6 : 2.3;
  return [clamp(sx, -1, 1) * 3.4 * k, lz * k];
}
// A bot setter swing goes to the open court (no full approach: a bit softer than a hitter's).
const SB_ATTACK_SPOTS = [[-3.4, 6.4], [3.4, 6.4], [0, 5.0], [-2.6, 3.4], [2.6, 3.4], [0, 7.8], [-3.5, 2.2], [3.5, 2.2]];

// A bot setter's choice on a second ball: null (set it), or { kind: 'dump'|'attack', q, plan }.
function botSecondBall(state, p, rng) {
  const n = state.rally.next;
  if (!n || sbBlocked(state, p)) return null;
  const plan = planSecondBall(state, p);
  if (!plan) return null;
  const b = state.ball, at = ballAt(b, plan.tc);
  if (hyp(at.x - p.x, at.z - p.z) > 1.3) return null;
  const lz = toLocal(p.team, at.x, at.z).lz;
  const nz = (r) => (skill(r) - 0.42) / 0.58;
  const atk = nz(p.r.attack), jmp = nz(p.r.jump), st = nz(p.r.set);
  let rate = state.cfg.beach ? 0.03 + 0.04 * atk : 0.22 + 0.24 * (0.5 * atk + 0.3 * jmp + 0.2 * st);
  if (!state.cfg.beach) { if (lz < 1.45) rate *= 1.35; else if (lz > 1.85) rate *= 0.6; }   // a tight pass invites it
  // the blocker in front of the setter is not there (late, or pulled away): go for it
  const opp = 1 - p.team, blocker = state.cfg.beach ? beachBlocker(state, opp) : -1;
  const front = onCourt(state, opp).filter((q) => (state.cfg.beach ? q.id === blocker : isFront(q)) && toLocal(opp, q.x, q.z).lz < 1.8);
  if (!front.some((q) => Math.abs(q.x - at.x) < 1.1)) rate *= 1.6;
  // surprise: rarely twice in a row; more likely after a long run of sets
  const h = state.sbHist?.[p.id] || [];
  if (h.slice(-2).some(Boolean)) rate *= 0.3; else if (h.length >= 6 && !h.slice(-8).some(Boolean)) rate *= 1.3;
  rate *= 0.85 + rng() * 0.3;
  if (rng() >= rate) return null;
  const high = plan.hy > COURT.netH + 0.45;
  const kind = rng() < (0.15 + 0.4 * atk) * (high ? 1 : 0.4) * (state.cfg.beach ? 0.45 : 1) ? 'attack' : 'dump';   // beach: mostly the poke
  const q = clamp(skill(kind === 'attack' ? p.r.attack : (p.r.set + p.r.attack) / 2) * DIFF[state.cfg.difficulty] * (0.38 + rng() * 0.72), 0.05, 1);
  return { kind, q, plan };
}

// ---------------------------------------------------------------- bots
function aiThink(state, rng) {
  const ph = state.phase;
  const b = state.ball;
  for (const p of state.players) {
    if (!p.onCourt) { const f = formationSpot(state, p); p.tx = f.x; p.tz = f.z; continue; }
    const f = formationSpot(state, p);
    p.slow = false;
    if (ph === 'pre' || ph === 'serve' || ph === 'setbreak' || ph === 'over') { p.tx = f.x; p.tz = f.z; p.slow = ph !== 'pre'; continue; }
    if (ph === 'toss') {
      if (p.id === state.serverId) { p.tx = p.x; p.tz = p.z; continue; }
      p.tx = f.x; p.tz = f.z; continue;
    }
    if (ph === 'dead') { p.tx = p.x; p.tz = p.z; continue; }
  }
  if (ph !== 'rally') return;

  const n = state.rally.next;
  const setInfo = state.rally.set;
  for (let team = 0; team < 2; team++) {
    const players = onCourt(state, team);
    const ourBall = n && n.team === team;
    // what the other team is about to do
    const oppSet = setInfo && setInfo.team !== team ? setInfo : null;
    for (const p of players) {
      if (p.air || p.dive) continue;
      if (sbDefend(state, p)) continue; // [dump] caught out by a second-ball attack, or reading it
      let tgt = null;
      const k = kindOfRole(p);
      const loc = (lx, lz) => toWorld(team, lx, lz);
      if (ourBall && n.pid === p.id && n.kind !== 'attack' && n.kind !== 'leave') {
        // go to the contact point (recomputed every step)
        const tc = timeToHeightDown(b, n.h);
        const tt = tc === null ? 0 : Math.max(0, tc);
        const cp = ballAt(b, tt);
        const s = sideSign(team);
        tgt = { x: cp.x, z: cp.z + s * 0.25 };
        if (tt < 0.22 && hyp(cp.x - p.x, cp.z - p.z) < 0.9 && !isHuman(state, p)) setAnim(p, n.kind === 'set' ? 'set' : 'pass');
      } else if (setInfo && setInfo.team === team && setInfo.hitter === p.id && (isHuman(state, p) || setInfo.jumpAt != null)) {
        autoMiddleJump(state, p, setInfo);
        if (p.air) continue;
        // a human hitter's assist: run to the take-off spot under the set; the jump and swing are theirs
        const hl = toLocal(team, setInfo.hx, setInfo.hz);
        tgt = loc(hl.lx - 0.15, Math.max(0.45, hl.lz + 0.35));
      } else if (p.plan && (p.plan.type === 'approach')) {
        const pl = p.plan;
        if (state.t >= pl.jumpAt) {
          // take off and drift into the ball
          const tPeak = Math.sqrt(2 * p.jumpMax / G);
          startJump(state, p, 1);
          const hand = { x: p.x + 0.18 * sideSign(team), z: p.z - sideSign(team) * 0.28 };
          p.vx = clamp((pl.at.x - hand.x) / tPeak, -3, 3); p.vz = clamp((pl.at.z - hand.z) / tPeak, -3, 3);
          p.plan = { type: 'hit', at: pl.at, hitAt: pl.hitAt };
          continue;
        }
        // approach: be at the take-off spot right when it is time to jump
        const remain = pl.jumpAt - state.t;
        const d = hyp(pl.take.x - p.x, pl.take.z - p.z);
        if (remain < 0.85 || d > p.top * remain * 0.9) tgt = pl.take;
        else { const st = toLocal(team, pl.take.x, pl.take.z); tgt = loc(st.lx + Math.sign(st.lx || 1) * 0.3, st.lz + 2.2); }
      } else if (state.cfg.beach) {
        tgt = beachMove(state, p, team, n, setInfo, oppSet, rng);
        if (p.air) continue; // the blocker just took off
      } else if (ourBall) {
        // offence: setter heads to the setting spot, hitters to their approach starts, the rest cover
        if (k === 'S' && n.touchNo <= 2) { const w = loc(SETTER_SPOT[0], SETTER_SPOT[1] + 0.3); tgt = w; }
        else {
          const opt = attackOptions(state, team).find((o) => o.hitter === p.id);
          if (opt && n.touchNo <= 2 && !(n.pid === p.id)) { tgt = hitterRunTarget(state, team, p, opt, n); }
          else if (n.touchNo === 3 && n.pid !== p.id) {
            if (decoyJump(state, p, team)) continue;
            // cover the hitter
            const h = state.players[n.pid];
            const hl = toLocal(team, h.x, h.z);
            const cov = [[hl.lx - 1.4, 2.6], [hl.lx + 1.4, 2.8], [0, 6.2], [-2.6, 6.5], [2.6, 6.5]];
            const idx = players.filter((q) => q.id !== n.pid).indexOf(p);
            const c = cov[clamp(idx, 0, cov.length - 1)];
            tgt = loc(clamp(c[0], -4.2, 4.2), c[1]);
          } else { const bd = baseDefense(p); tgt = loc(bd[0], Math.max(bd[1], 1.5)); }
        }
      } else {
        // defence
        if (oppSet) {
          const hit = toLocal(team, oppSet.hx, oppSet.hz); // in our local frame
          if (isFront(p)) {
            const bd = baseDefense(p);
            const hx = clamp(hit.lx, -4, 4);
            // middle always goes, the pin blocker on the hitter's side joins
            const joins = k === 'MB' || Math.sign(bd[0]) === Math.sign(hx) && Math.abs(hx) > 1.2;
            if (joins && hit.lz > -1.8) {
              const off = k === 'MB' ? (hx > 0 ? -0.45 : 0.45) : (hx > 0 ? 0.45 : -0.45);
              tgt = loc(clamp(hx + off, -4.2, 4.2), 0.42);
              p.blocking = true;
              if (!isHuman(state, p)) {
                const tJump = oppSet.hitAt - 0.33 - (k === 'MB' ? 0 : 0.03) + (rng() - 0.5) * 0.12 * (1.2 - skill(p.r.block));
                if (state.t >= tJump && state.t < oppSet.hitAt + 0.1 && hyp(tgt.x - p.x, tgt.z - p.z) < 1.2) { startJump(state, p, 0.95); setAnim(p, 'block'); continue; }
              }
            } else { tgt = loc(bd[0] * 0.9, 2.6); p.blocking = false; }
          } else {
            // back row: read the hitter and dig angles
            const bd = baseDefense(p);
            tgt = loc(clamp(bd[0] + hit.lx * 0.25, -4, 4), bd[1] - 0.4);
          }
        } else {
          const bd = baseDefense(p);
          tgt = loc(bd[0], bd[1]);
        }
      }
      if (tgt) {
        // humans' players: the assist only moves them if auto-move is on
        p.tx = tgt.x; p.tz = tgt.z;
      }
    }
  }
}

// ---------------------------------------------------------------- helpers for the game layer
// Time (s) until the ball reaches this player's contact height: negative = it already passed.
export function timingFor(state, pid) {
  const p = state.players[pid];
  const b = state.ball;
  if (state.phase === 'toss' && pid === state.serverId) { const t = timeToHeightDown(b, serveContactH(state)); return { kind: 'serve', t, jump: !!state.rally.svJump }; } // [jumpserve]
  if (state.phase !== 'rally') return null;
  if (state.rally.dump?.pid === pid) return { kind: 'dump', t: state.rally.dump.hitAt - state.t }; // [dump]
  const middle = middleAttack(state, pid);
  if (middle) return { kind: 'spike', t: middle.hitAt - state.t };
  if (p.air) return { kind: 'spike', t: null };
  const kind = humanKind(state, p);
  return { kind, t: timeToHeightDown(b, contactHeight(state, kind)) };
}

export function landingSpot(state) {
  const b = state.ball;
  if (state.phase !== 'rally' && state.phase !== 'toss') return null;
  const L = predictLanding(b);
  return { x: L.x, z: L.z, t: L.t };
}

export function aimPoint(state, pid, stick) {
  const p = state.players[pid];
  if (!p) return null;
  const s = sideSign(p.team);
  const b = state.ball;
  const sx = stick?.sx ?? p.aimLx, sy = stick?.sy ?? p.aimLz;
  const set = state.rally.set;
  const mySet = set?.hitter === pid;
  let lx, lz;
  if (pid === state.serverId && (state.phase === 'serve' || state.phase === 'toss')) {
    [lx, lz] = serveAim(state.cfg.beach, sx, sy);
  } else if (state.phase === 'rally' && state.rally.dump?.pid === pid) { [lx, lz] = dumpAimLocal(state, p, sx, sy); // [dump]
  } else if (state.phase === 'rally' && (mySet || p.air && b.z * s > 0 && b.touchTeam === p.team)) {
    const a0 = spikeAimLocal(sx, sy, toLocal(p.team, mySet ? set.hx : b.x, b.z).lx);
    lx = a0.lx; lz = a0.lz;
    if (state.cfg.beach) [lx, lz] = beachShotAim(lx, lz, a0.tip);
  } else return null;
  return { x: s * lx, z: -s * lz };
}

// Where a human's spike is aimed (opponent court, hitter's view). Pull down = tip just over the block,
// neutral = deep cross court, otherwise the stick points at the spot.
export function spikeAimLocal(sx, sy, ballLx) {
  if (sy < -0.7 && Math.abs(sx) < 0.6) return { lx: sx * 3, lz: 1.6, tip: true };
  if (Math.abs(sx) < 0.2 && Math.abs(sy) < 0.2) return { lx: clamp(-ballLx * 0.6, -3.2, 3.2), lz: 6.6, tip: false };
  // Map the round stick to the rectangular court so diagonal input can reach the corners.
  const scale = Math.hypot(sx, sy) / Math.max(Math.abs(sx), Math.abs(sy));
  return { lx: clamp(sx * scale, -1, 1) * 3.95, lz: 5.4 + clamp(sy * scale, -1, 1) * 2.9, tip: false };
}

export const phaseLabel = (state) => ({ pre: 'Get set', serve: 'Serve', toss: 'Serve', rally: 'Rally', dead: 'Point', setbreak: 'Set break', over: 'Final' }[state.phase] || '');

export { makeRng };

// ---------------------------------------------------------------- beach 2v2 (cfg.beach)
// Two players a side (roster 0 and 1), 8 x 16 m court, no attack line, no libero, no fixed setter:
// whoever doesn't take the first touch sets and the passer attacks. The block counts as a touch.
// state.rot[team] % 2 says which partner serves; afterPoint moves it on each side-out, so the
// partners take turns serving. BEACH_PAIR is the pair each team plays with.
export const BEACH_PAIR = [0, 1];
export const BEACH_LANES = {
  BL: { name: 'Left', hit: [-2.6, 1.0], start: [-3.0, 4.2], tempo: 1.2 },
  BM: { name: 'Middle', hit: [0, 1.0], start: [0, 4.4], tempo: 1.2 },
  BR: { name: 'Right', hit: [2.6, 1.0], start: [3.0, 4.2], tempo: 1.2 },
};
const BEACH_PASS = [0.3, 2.4];

function beachLineup(state, team) {
  const k = state.rot[team] % 2;
  return [BEACH_PAIR[k], BEACH_PAIR[1 - k]]; // [server, partner]
}

function placeBeach(state) {
  for (let team = 0; team < 2; team++) {
    const lu = beachLineup(state, team);
    for (const p of teamPlayers(state, team)) {
      const slot = lu.indexOf(p.ri);
      p.onCourt = slot >= 0; p.slot = slot;
      if (!p.onCourt) { p.tx = -7.2; p.tz = sideSign(team) * 4.5; }
    }
  }
}

// The net player: roster 1, unless roster 1 served this rally (then the partner blocks).
function beachBlocker(state, team) {
  const r1 = team * 7 + BEACH_PAIR[1];
  if (state.serving === team && state.serverId === r1) return team * 7 + BEACH_PAIR[0];
  return r1;
}

function beachFormation(state, p) {
  const team = p.team;
  const pre = state.phase === 'pre' || state.phase === 'serve' || state.phase === 'toss';
  if (pre && p.id === state.serverId) return serveSpot(state, team);
  const left = p.ri === BEACH_PAIR[1];
  let l;
  if (pre && state.serving !== team) l = [left ? -1.9 : 1.9, 5.3];      // receive: split the court side by side
  else if (pre) l = [left ? -0.5 : 0.5, 1.5];                          // server's partner waits at the net
  else l = beachBlocker(state, team) === p.id ? [0, 1.2] : [0, 5.4];
  return toWorld(team, l[0], l[1]);
}

// assignNext: a player in the air can't take the ball, and the blocker leaves digs to the defender.
function beachPickBias(state, p, touchNo) {
  let sc = 0;
  if (p.air) sc += 0.6;
  if (touchNo === 1 && p.blocking) sc += 0.3;
  return sc;
}

// Setter's stick: left / right pick the side, up or down the middle; centred = set the hitter's side.
function beachLane(sx, sy) {
  if (Math.abs(sx) >= Math.abs(sy)) return sx < 0 ? 'BL' : 'BR';
  return 'BM';
}

function serveAim(beach, sx, sy) {
  return beach ? [sx * 3.2, 4.6 + sy * 2.8] : [sx * 3.6, 5.3 + sy * 3.2];
}

// Shots in hitter-view local coords (lx from the hitter's view, lz from the net on the far side).
// Bots often look at the defence and hit to the open spot (line, angle, cut shot or deep middle).
function beachShotAim(lx, lz, tip, state, p, human, rng) {
  if (tip) return [lx * 0.9, lz];
  if (human || !state || rng() > 0.45) return [lx * 0.9, lz * 0.9];
  const s = sideSign(p.team);
  const bl = toLocal(p.team, state.ball.x, state.ball.z).lx;
  const out = Math.sign(bl || 1);
  const cands = [[bl * 0.9, 6.4], [-bl * 0.8, 6.0], [-out * 3.0, 2.4], [0, 6.9], [bl * 0.4, 4.0]];
  const opp = onCourt(state, 1 - p.team);
  let best = cands[0], bd = -1;
  for (const c of cands) {
    const wx = s * c[0], wz = -s * c[1];
    let d = 1e9;
    for (const o of opp) d = Math.min(d, hyp(o.x - wx, o.z - wz));
    if (d > bd) { bd = d; best = c; }
  }
  return best;
}

// A high set to the partner, on the side they passed from (or where the human setter pushed the stick).
function beachChooseSet(state, setter, q, rng, laneWanted) {
  const team = setter.team;
  const hitter = onCourt(state, team).find((p) => p.id !== setter.id);
  if (!hitter) return null;
  if (isHuman(state, hitter) && hitter.air) {
    const tPeak = Math.max(0.2, hitter.vy / G);
    const hp = handPoint(hitter, 0.3);
    const at = { x: hp.x + hitter.vx * tPeak, y: hp.y + hitter.vy * tPeak - 0.5 * G * tPeak * tPeak - 0.05, z: hp.z + hitter.vz * tPeak };
    if (tPeak >= 0.2) return { hitter: hitter.id, lane: 'BM', to: at, T: tPeak };
  }
  let lane = laneWanted && BEACH_LANES[laneWanted] ? laneWanted : null;
  if (!lane) {
    const hl = toLocal(team, hitter.x, hitter.z).lx;
    lane = hl < -1.1 ? 'BL' : hl > 1.1 ? 'BR' : 'BM';
  }
  const L = BEACH_LANES[lane];
  const hitY = hitter.reach + hitter.jumpMax * 0.95 + 0.1;
  const err = (1 - q) * (isHuman(state, setter) ? 2.0 : 1.2);
  const a = rng() * Math.PI * 2;
  const w = toWorld(team, L.hit[0] + Math.cos(a) * err, L.hit[1] + Math.abs(Math.sin(a)) * err * 0.7);
  let T = L.tempo + (1 - q) * 0.15;
  if (isHuman(state, hitter) && !hitter.air) T += 0.08;
  return { hitter: hitter.id, lane, to: { x: w.x, y: hitY, z: w.z }, T };
}

// Bot movement in beach (aiThink): returns a world target, or null after starting a block jump.
function beachMove(state, p, team, n, setInfo, oppSet, rng) {
  const b = state.ball;
  const loc = (lx, lz) => toWorld(team, lx, lz);
  const me = toLocal(team, p.x, p.z);
  const blocker = beachBlocker(state, team) === p.id;
  const base = () => loc(0, blocker ? 1.2 : 5.4);
  p.blocking = false;
  if (n && n.team === team) {
    if (n.kind === 'leave' || n.pid < 0) return base();
    // first touch is the partner's: get under the pass to set it
    if (n.touchNo === 1) return loc(BEACH_PASS[0], BEACH_PASS[1] + 0.4);
    // partner sets: get back for an approach on the side you are on
    if (n.touchNo === 2) return loc(clamp(me.lx, -3, 3), clamp(me.lz, 3.4, 5.6));
    // partner attacks: cover them
    const h = state.players[n.pid];
    const hl = toLocal(team, h.x, h.z);
    return loc(clamp(hl.lx * 0.4, -2.5, 2.5), 3.8);
  }
  if (oppSet) {
    const hit = toLocal(team, oppSet.hx, oppSet.hz);
    // each attack the blocker takes away either the line or the angle; the defender covers the other
    const lineBlock = Math.floor(oppSet.hitAt * 7.3) % 2 === 0;
    const out = Math.sign(hit.lx || 1);
    if (blocker && hit.lz > -1.8) {
      const tgt = loc(clamp(hit.lx + out * (lineBlock ? 0.3 : -0.3), -3.6, 3.6), 0.42);
      p.blocking = true;
      if (!isHuman(state, p)) {
        const tJump = oppSet.hitAt - 0.33 + (rng() - 0.5) * 0.12 * (1.2 - skill(p.r.block));
        if (state.t >= tJump && state.t < oppSet.hitAt + 0.1 && hyp(tgt.x - p.x, tgt.z - p.z) < 1.2) { startJump(state, p, 0.95); setAnim(p, 'block'); return null; }
      }
      return tgt;
    }
    return lineBlock ? loc(clamp(-hit.lx * 0.5, -2.6, 2.6), 5.2) : loc(clamp(hit.lx * 0.85, -3.2, 3.2), 5.4);
  }
  const bl = toLocal(team, b.x, b.z);
  if (bl.lz < 0) {
    // ball on their side: the blocker waits at the net while they build an attack, drops off for a free ball
    if (blocker) return b.touchTeam === 1 - team && b.touches >= 2 ? loc(0, 3.0) : loc(clamp(bl.lx * 0.3, -1.5, 1.5), 1.0);
    return loc(clamp(bl.lx * 0.3, -1.5, 1.5), 5.4);
  }
  return base();
}
