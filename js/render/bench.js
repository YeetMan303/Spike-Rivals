// Spikeline Volleyball renderer: the team benches' people ("Sunset Arcade", STYLE.md).
//
// 1. Off-court sim players (the middle the libero replaces, or the libero) are drawn by this module
//    while they are off: they jog out to the bench-side sideline, along it to a free seat, and sit.
//    Coming back on, they get up and jog from their seat to wherever the sim has them, then the sim
//    position takes over. The sim and its snapshots are untouched (display only).
// 2. Renderer-only seated reserves make each bench look like a real squad: 5-7 per team, in the
//    team's kit, generated deterministically from the team (host and guest see the same people), or
//    team.bench [{ look, num, name, pos }] when the team has one (career mode). They sit, lean in
//    during rallies, clap now and then, jump up after their team's points and slump after the other
//    team's. Low-detail models (Low tier: no outlines), posed at half rate, hidden when the camera
//    can't see their bench. Nothing here is drawn on the beach.
//
//   const bench = createBench();  scene.add(bench.group);
//   bench.setTeams(teams, quality);                       // with the renderer's setTeams
//   bench.drive(p, athlete, dt, ball, court) -> true      // instead of athlete.update for sim players
//   bench.update(dt, time, state, camera)                 // reserves, after the camera has moved
//   bench.onPoint(team) / bench.setVenue(v) / bench.setQuality(q) / bench.dispose()

import * as THREE from '../../lib/three.module.min.js';
import { Athlete } from './athlete.js';
import { BENCH } from './arena.js';
import { randomPlayer, makeRng } from '../data/teams.js';

const SUB_SEATS = 2;               // seats 0-1 (nearest the net) for off-court sim players
const MAX_RES = BENCH.seats - SUB_SEATS;
const SEAT_X = BENCH.x + 0.03;     // pelvis over the middle of the seat
const FACE = -Math.PI / 2;          // facing +x, toward the court
const STAND_OUT = 0.5;              // step forward off the seat to stand and cheer
const JOG = 3.8, STEP = 1.1;        // m/s on the way to the seat / backing into it
const RES_POS = ['OH', 'MB', 'S', 'OPP', 'L', 'OH', 'MB'];

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const side = (t) => (t === 1 ? -1 : 1);
export const seatPos = (team, k) => ({ x: SEAT_X, z: side(team) * (BENCH.z0 + k * BENCH.pitch) });

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** Deterministic reserves for a team without a bench list: 5-7 players in its kit. */
export function benchFor(team) {
  if (team && Array.isArray(team.bench)) {
    return team.bench.filter((b) => b && typeof b === 'object').slice(0, MAX_RES)
      .map((b) => ({ name: String(b.name || ''), num: b.num, pos: b.pos || 'OH', look: b.look || {} }));
  }
  const key = String((team && (team.id || team.name)) || 'team');
  const rng = makeRng(hashStr(key) || 1);
  const n = 5 + Math.floor(rng() * 3);
  const used = new Set(((team && team.roster) || []).map((p) => p && p.num));
  const out = [];
  for (let i = 0; i < n; i++) {
    const p = randomPlayer(RES_POS[i], rng, team && team.division);
    let num = p.num;
    while (used.has(num)) num = (num % 99) + 1;
    used.add(num);
    out.push({ name: p.name, num, pos: p.pos, look: p.look });
  }
  return out;
}

export function createBench() {
  const group = new THREE.Group();
  group.name = 'bench-people';
  let quality = 'high', venue = 'indoor';
  let res = [[], []];               // reserves per team: { a, seat, sx, mood... }
  const walk = [];                  // per sim player id: display walker
  const moodT = [0, 0];             // seconds of cheer (> 0) / slump (< 0) left per team
  const tmp = {};                   // scratch proxy player
  const frustum = new THREE.Frustum(), projM = new THREE.Matrix4();
  const boxes = [0, 1].map((t) => {
    const z0 = side(t) * BENCH.z0, z1 = side(t) * (BENCH.z0 + (BENCH.seats - 1) * BENCH.pitch);
    return new THREE.Box3(new THREE.Vector3(BENCH.x - 0.5, 0, Math.min(z0, z1) - 0.5), new THREE.Vector3(BENCH.x + 1.2, 2.3, Math.max(z0, z1) + 0.5));
  });
  let halfTick = 0, accDt = 0, lastPhase = null;

  function disposeRes() {
    for (const list of res) for (const r of list) r.a.dispose();
    res = [[], []];
  }

  function setTeams(teams, q) {
    quality = q || quality;
    disposeRes();
    walk.length = 0;
    if (!Array.isArray(teams)) return;
    for (let t = 0; t < 2; t++) {
      const team = teams[t] || {};
      benchFor(team).forEach((player, i) => {
        const a = new Athlete({ team, player, libero: player.pos === 'L', seed: 40 + t * 9 + i * 1.71, detail: 'low', lod: 0.45 });
        a.setOutlines(quality !== 'low');
        a.setShadows(false);
        a.sitVar = (i * 3 + t) % 4;
        a.variant = i % 2; // celebrate: hop with arms up / fist pump
        a.root.userData.benchSeat = SUB_SEATS + i;
        // posed every other frame: skip the scene's matrix pass and the bone upload in between
        const root = a.root, own = root.updateMatrixWorld;
        root.updateMatrixWorld = function (force) { if (!this.frozen) own.call(this, force); };
        const sk = a.skeleton, upd = sk.update.bind(sk);
        sk.update = () => { if (sk.dirty !== false) { upd(); sk.dirty = false; } };
        group.add(a.root);
        const r = { a, seat: SUB_SEATS + i, sx: 0, phase: (i * 0.37 + t * 0.21) % 1, delay: ((i * 7 + t * 3) % 5) * 0.06 };
        res[t].push(r);
        pose(r, t, 0, 1 / 60, null, null); // seated from the first frame (never drawn at the origin)
      });
    }
  }

  function setQuality(q) {
    quality = q;
    for (const list of res) for (const r of list) { r.a.setOutlines(q !== 'low'); r.a.root.frozen = false; r.a.root.updateMatrixWorld(true); r.a.root.frozen = true; } // new hulls get their matrices now
  }

  function setVenue(v) { venue = v; group.visible = v !== 'beach'; }

  function onPoint(team) {
    if (team !== 0 && team !== 1) return;
    moodT[team] = 2.2;
    moodT[1 - team] = -2.4;
  }

  // ---------------------------------------------------------------- mood -> pose for anyone seated
  // Returns the anim and sets athlete.benchMood; standing = wants to stand (cheer).
  function seatedPose(a, team, t, phase, k, delay) {
    const m = moodT[team];
    if (m > 0 && 2.2 - m > delay) { a.benchMood = null; return 'celebrate'; }
    if (m < 0) { a.benchMood = 'down'; return 'sit'; }
    if (phase === 'rally' || phase === 'toss') a.benchMood = (k % 3 === 0) ? 'lean' : null;
    else a.benchMood = Math.sin(t * 0.45 + k * 2.1) > 0.55 ? 'clap' : null;
    return 'sit';
  }

  function proxy(x, z, face, anim, animT, speed) {
    tmp.x = x; tmp.z = z; tmp.y = 0; tmp.face = face; tmp.anim = anim; tmp.animT = animT;
    tmp.speed = speed; tmp.onCourt = false; tmp.grounded = true;
    return tmp;
  }

  // ---------------------------------------------------------------- off-court sim players
  function freeSubSeat(team, id) {
    const taken = new Set();
    for (const w of walk) if (w && w.id !== id && w.team === team && w.st === 'off') taken.add(w.seat);
    for (let k = 0; k < SUB_SEATS; k++) if (!taken.has(k)) return k;
    return 0;
  }

  // jog out to the bench-side sideline (outside the lines), along it to the seat front, back into the seat
  function route(w, court) {
    const s = seatPos(w.team, w.seat), sg = side(w.team);
    const exitX = -(court.halfW + 0.9);
    const pts = [];
    if (w.x > exitX) {
      let z = w.z;
      if (z * sg < 1.3) z = sg * 1.3;                    // stay on our own half, clear of the post
      z = sg * clamp(Math.abs(z), 1.3, court.halfL + 1);
      pts.push({ x: exitX, z, v: JOG });
    }
    pts.push({ x: s.x + 0.6, z: s.z, v: JOG }, { x: s.x, z: s.z, v: STEP, back: true });
    return pts;
  }

  /** Draws sim player p with athlete a. Off court: walk to / sit on the bench; just back on: walk from it. */
  function drive(p, a, dt, ball, court) {
    let w = walk[p.id];
    if (!w) w = walk[p.id] = { id: p.id, team: p.team, st: null, x: 0, z: 0, face: FACE, path: null, seat: 0, t: 0, seen: false };
    w.team = p.team;
    w.t += dt;
    if (p.onCourt === false) {
      if (w.st !== 'off') {
        w.seat = freeSubSeat(p.team, p.id);
        const s = seatPos(p.team, w.seat);
        if (w.st === 'on' && w.seen) w.path = route(w, court);
        else { w.x = s.x; w.z = s.z; w.path = []; w.face = FACE; }
        w.st = 'off'; w.t = 0;
      }
      let anim = 'sit', speed = 0;
      if (w.path.length) {
        const g = w.path[0];
        const dx = g.x - w.x, dz = g.z - w.z, d = Math.hypot(dx, dz), step = g.v * dt;
        if (d <= step) { w.x = g.x; w.z = g.z; w.path.shift(); }
        else { w.x += dx / d * step; w.z += dz / d * step; }
        if (g.back) { w.face = FACE; anim = 'walk'; speed = g.v; }
        else { if (d > 1e-3) w.face = Math.atan2(-dx, -dz); anim = 'run'; speed = g.v; }
        a.benchMood = null;
      } else {
        anim = seatedPose(a, p.team, w.t + p.id, lastPhase, p.id, 0);
      }
      const sx = anim === 'celebrate' ? STAND_OUT : 0;
      w.sx = (w.sx || 0) + (sx - (w.sx || 0)) * (1 - Math.exp(-dt * 6));
      a.update(proxy(w.x + w.sx, w.z, w.face, anim, w.t, speed), dt, ball);
      w.seen = true;
      return true;
    }
    // on court
    if (w.st === 'off') { w.st = 'chase'; w.x += w.sx || 0; w.sx = 0; }
    else if (w.st !== 'chase') w.st = 'on';
    if (w.st === 'chase') {
      // get up and jog from the seat to the sim position (faster than the sim player), then hand over
      const dx = p.x - w.x, dz = p.z - w.z, d = Math.hypot(dx, dz);
      const v = Math.max(4.6, (Number(p.speed) || 0) * 1.3 + 1.2), step = v * dt;
      if (d <= Math.max(step, 0.05)) { w.st = 'on'; }
      else {
        w.x += dx / d * step; w.z += dz / d * step;
        const run = p.anim === 'idle' || p.anim === 'ready' || p.anim === 'walk' || p.anim === 'run' || p.anim === 'bench';
        a.update({ ...p, x: w.x, z: w.z, y: 0, face: run ? Math.atan2(-dx, -dz) : p.face, anim: run ? 'run' : p.anim, speed: v }, dt, ball);
        return true;
      }
    }
    a.update(p, dt, ball);
    w.x = Number(p.x) || 0; w.z = Number(p.z) || 0; w.sx = 0;
    w.seen = true;
    return true;
  }

  /** Sim players that are not drawn (beach) forget their walker. */
  function skip(p) { walk[p.id] = null; }

  // ---------------------------------------------------------------- reserves
  function update(dt, time, state, camera) {
    for (let t = 0; t < 2; t++) {
      if (moodT[t] > 0) moodT[t] = Math.max(0, moodT[t] - dt);
      else if (moodT[t] < 0) moodT[t] = Math.min(0, moodT[t] + dt);
    }
    const phase = state && state.phase;
    lastPhase = phase;
    if (phase === 'over' && state && (state.winner === 0 || state.winner === 1)) { moodT[state.winner] = 1.5; moodT[1 - state.winner] = -1.5; } // the winners keep celebrating
    if (venue === 'beach' || !group.visible) return;
    // pose at half rate (every other frame with the summed dt): they barely move
    accDt += dt;
    if ((halfTick++ & 1) === 1) return;
    const step = accDt; accDt = 0;
    let vis = [true, true];
    if (camera) {
      projM.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(projM);
      vis = boxes.map((b) => frustum.intersectsBox(b));
    }
    const ball = state && state.ball;
    for (let t = 0; t < 2; t++) {
      for (const r of res[t]) {
        r.a.root.visible = vis[t];
        if (!vis[t]) continue;
        pose(r, t, time, step, phase, ball);
      }
    }
  }

  function pose(r, t, time, step, phase, ball) {
    const anim = seatedPose(r.a, t, time + r.phase * 10, phase, r.seat, r.delay);
    const sx = anim === 'celebrate' ? STAND_OUT : 0;
    r.sx += (sx - r.sx) * (1 - Math.exp(-step * 6));
    const s = seatPos(t, r.seat);
    r.a.root.frozen = false;
    r.a.update(proxy(s.x + r.sx, s.z, FACE, anim, time + r.phase * 3, 0), step, ball);
    r.a.root.updateMatrixWorld(true);
    r.a.root.frozen = true; // the scene's matrix pass skips it until the next pose
    r.a.skeleton.dirty = true;
  }

  function dispose() { disposeRes(); if (group.parent) group.parent.remove(group); }

  return {
    group, setTeams, setQuality, setVenue, drive, skip, update, onPoint, dispose,
    reserves: () => res.map((l) => l.length),
    seatsInUse: (team) => res[team].map((r) => r.seat),
    walker: (id) => walk[id],
  };
}
