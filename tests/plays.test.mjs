// Play calls, set calls in slow motion, and hitters jumping before the set.
// Run: node --test tests/plays.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMatch, stepMatch, makeRng, LANES, PLAYS, attackOptions, setPlay, currentPlay, setCallOptions,
  setCallDirs, slowMoTarget, timingFor, routeFor, setContactIn,
} from '../js/sim/match.js';
import { createSession, advance, slowMoScale } from '../js/game/session.js';
import { PRESET_TEAMS, validateTeam } from '../js/data/teams.js';
import { DT } from '../js/sim/core.js';

const T0 = validateTeam(PRESET_TEAMS[0]), T1 = validateTeam(PRESET_TEAMS[1]);

test('every play names real lanes', () => {
  assert.ok(PLAYS.length >= 12);
  const ids = new Set();
  for (const pl of PLAYS) {
    assert.ok(pl.id && pl.name && pl.desc, pl.id);
    assert.ok(!ids.has(pl.id)); ids.add(pl.id);
    if (pl.mix) continue;
    for (const k of ['OH', 'MB', 'OPP']) assert.ok(LANES[pl[k]], `${pl.id} ${k} ${pl[k]}`);
    if (pl.fav) assert.ok(LANES[pl.fav]);
  }
  for (const k of ['4', 'H', 'G', '32', '1', 'B1', '3', 'SL', '2', '5', 'RD', 'P', 'D', 'Q', 'R']) assert.ok(LANES[k], k);
});

test('attack options follow the team play; setter\'s choice resolves to a real play', () => {
  const s = createMatch([T0, T1], { play0: 'back1' }, 3);
  assert.deepEqual(s.play, ['back1', 'base']);
  const lanes = attackOptions(s, 0).map((o) => o.lane);
  assert.ok(lanes.includes('B1') || !lanes.includes('1'), lanes.join());
  assert.ok(setPlay(s, 1, 'slide')); assert.equal(s.play[1], 'slide');
  assert.ok(!setPlay(s, 1, 'nope')); assert.equal(s.play[1], 'slide');
  setPlay(s, 0, 'mix');
  assert.ok(!currentPlay(s, 0).mix);
  const fav = createMatch([T0, T1], { play0: 'pipe' }, 3);
  const pipe = attackOptions(fav, 0).find((o) => o.lane === 'P');
  if (pipe) assert.ok(pipe.w > 2.5);
});

test('out of system: no quicks offered', () => {
  const s = createMatch([T0, T1], { play0: 'one' }, 5);
  s.phase = 'rally';
  const setter = 0;
  Object.assign(s.ball, { x: 4.0, y: 5, z: 8, vx: 0, vy: 0, vz: 0, heldBy: null });
  s.rally.next = { pid: setter, kind: 'set', team: 0, touchNo: 2, h: 2.35 };
  const opts = setCallOptions(s, setter);
  assert.ok(opts.length > 0);
  assert.ok(opts.every((o) => !LANES[o.lane].quick), opts.map((o) => o.lane).join());
  Object.assign(s.ball, { x: 0.9, z: 1.3 });
  const inSys = setCallOptions(s, setter).map((o) => o.lane);
  assert.ok(inSys.some((l) => LANES[l].quick) || inSys.length <= 2, inSys.join());
  const d = setCallDirs(s, setter);
  assert.ok(d.l && d.r);
});

test('bot teams call different plays during a match', () => {
  const rng = makeRng(9);
  const s = createMatch([T0, T1], { bestOf: 1, points: 15 }, 9);
  const seen = new Set();
  for (let i = 0; i < 60 * 60 * 10 && s.phase !== 'over'; i++) { stepMatch(s, {}, rng); seen.add(s.play[0]); }
  assert.ok(seen.size >= 4, [...seen].join());
});

// A scripted full-team human: runs with move assist, presses on time, calls a set in slow motion.
function playFullTeam(seed, cfg = {}) {
  const s = createSession({ teams: [T0, T1], cfg: { bestOf: 1, points: 15, autoMove: true, difficulty: 'normal', ...cfg }, seed, humans: [{ hid: 'me', team: 0, mode: 'team' }] });
  const r = { calls: 0, setsAsCalled: 0, humanSets: 0, minTs: 1, slowReal: 0, maxSlowReal: 0 };
  let lastCall = null, pressed = '', called = '';
  for (let f = 0; f < 60 * 60 * 15 && s.state.phase !== 'over'; f++) {
    const st = s.state;
    const pid = +Object.keys(st.humans)[0];
    const raw = { sx: 0, sy: 0 };
    const n = st.rally.next, tm = timingFor(st, pid);
    const key = `${st.score}|${st.ball.touches}|${st.ball.touchTeam}|${st.rally.crossed}|${st.phase}`;
    if (st.phase === 'serve' && st.serverId === pid && st.phaseT > 0.4 && pressed !== key + 's') { raw.action = true; pressed = key + 's'; }
    else if (st.phase === 'toss' && tm && tm.t !== null && Math.abs(tm.t) < 0.02 && pressed !== key + 't') { raw.action = true; pressed = key + 't'; }
    if (n && n.pid === pid && n.kind === 'set' && (st.ts ?? 1) < 0.5 && called !== key) {
      const opts = setCallOptions(st, pid);
      if (opts.length) { lastCall = opts[r.calls % opts.length].lane; raw.call = lastCall; r.calls++; called = key; }
    }
    if (n && n.pid === pid && n.kind !== 'attack' && tm && tm.t !== null && Math.abs(tm.t) < 0.012 && pressed !== key) { raw.action = true; pressed = key; }
    r.minTs = Math.min(r.minTs, st.ts ?? 1);
    const evs = advance(s, 1 / 60, (i) => ({ me: i === 0 ? raw : { sx: 0, sy: 0 } }));
    if ((s.ts ?? 1) < 0.99) { r.slowReal += 1 / 60; r.maxSlowReal = Math.max(r.maxSlowReal, r.slowReal); } else r.slowReal = 0;
    for (const e of evs) if (e.type === 'hit' && e.kind === 'set' && s.state.ball.lastId === pid) {
      r.humanSets++; if (lastCall && e.lane === lastCall) r.setsAsCalled++; lastCall = null;
    }
  }
  return r;
}

test('slow motion while a human setter picks, and the call is honoured', (t) => {
  const r = playFullTeam(21);
  t.diagnostic(JSON.stringify(r));
  assert.ok(r.minTs <= 0.26, `min ts ${r.minTs}`);
  assert.ok(r.calls >= 3, `calls ${r.calls}`);
  assert.ok(r.humanSets >= 3, `human sets ${r.humanSets}`);
  assert.ok(r.setsAsCalled >= r.humanSets * 0.6, JSON.stringify(r));
  assert.ok(r.maxSlowReal < 2.2, `slow motion lasted ${r.maxSlowReal}s`);
  const off = playFullTeam(21, { slowMo: false });
  assert.equal(off.minTs, 1);
});

test('set slowdown begins in the final half-second and expires after two real seconds', () => {
  const state = createMatch([T0, T1]);
  const s = { state };
  state.phase = 'rally';
  state.humans[0] = { hid: 'me' };
  state.rally.next = { team: 0, kind: 'set', pid: 0, h: 2.35 };
  state.ball.y = 2.35 + 4.905 * 0.51 ** 2;
  assert.equal(slowMoTarget(state), 1);
  state.ball.y = 2.35 + 4.905 * 0.49 ** 2;
  assert.equal(slowMoTarget(state), 0.25);
  for (let i = 0; i < 119; i++) slowMoScale(s, DT);
  assert.equal(s.ts, 0.25);
  for (let i = 0; i < 12; i++) slowMoScale(s, DT);
  assert.equal(s.ts, 1);
});

test('a human middle who jumps before the set gets the quick', (t) => {
  const s = createSession({ teams: [T0, T1], cfg: { bestOf: 1, points: 15, autoMove: true, play0: 'one', difficulty: 'normal' }, seed: 33, humans: [{ hid: 'me', team: 0, mode: 'lock', pos: 'MB' }] });
  const pid = 2;
  let jumpedFor = '', airSets = 0, quickRoutes = 0, swings = 0, labels = {};
  for (let f = 0; f < 60 * 60 * 15 && s.state.phase !== 'over'; f++) {
    const st = s.state, p = st.players[pid];
    const raw = { sx: 0, sy: 0 };
    const rt = routeFor(st, pid);
    const tc = setContactIn(st, 0);
    const key = `${st.score}|${st.rally.crossed}`;
    if (rt && rt.quick && tc !== null && tc < 0.17 && tc > 0 && !p.air && jumpedFor !== key && st.rally.next.pid !== pid) { raw.jump = true; jumpedFor = key; quickRoutes++; }
    if (p.air && st.rally.set && st.rally.set.hitter === pid && Math.hypot(st.ball.x - p.x, st.ball.z - p.z) < 1.3) raw.action = true;
    const evs = advance(s, 1 / 60, (i) => ({ me: i === 0 ? raw : { sx: 0, sy: 0 } }));
    for (const e of evs) {
      if (e.type === 'timing' && e.pid === pid) labels[e.label] = (labels[e.label] || 0) + 1;
      if (e.type === 'hit' && e.kind === 'set' && s.state.rally.set?.hitter === pid && s.state.players[pid].air) airSets++;
      if (e.type === 'hit' && (e.kind === 'spike' || e.kind === 'tip') && s.state.ball.lastId === pid) swings++;
    }
  }
  t.diagnostic(JSON.stringify({ quickRoutes, airSets, swings, labels }));
  assert.ok(quickRoutes >= 3, `jumps ${quickRoutes}`);
  assert.ok(airSets >= 2, `air sets ${airSets} labels ${JSON.stringify(labels)}`);
  assert.ok(swings >= 1, `swings ${swings}`);
});
