// Beach 2v2 rules and bot rallies. Run: node --test tests/beach.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatch, stepMatch, makeRng, timingFor, lineup } from '../js/sim/match.js';
import { createSession, advance, controlledPid } from '../js/game/session.js';
import { COURT, toLocal, sideSign } from '../js/sim/core.js';
import { PRESET_TEAMS } from '../js/data/teams.js';

function runBots(seed, cfg) {
  const rng = makeRng(seed);
  const s = createMatch([PRESET_TEAMS[seed % 8], PRESET_TEAMS[(seed + 3) % 8]], { beach: true, ...cfg }, seed);
  const out = { s, points: 0, maxRally: 0, doubles: 0, altOk: 0, altBad: 0, reasons: {}, offCourtSeen: 0 };
  let steps = 0, t0 = 0, prevServing = s.serving;
  const lastServer = [-1, -1];
  while (s.phase !== 'over' && steps < 60 * 60 * 60) {
    const ph0 = s.phase;
    stepMatch(s, {}, rng); steps++;
    assert.ok(Number.isFinite(s.ball.x + s.ball.y + s.ball.z), 'ball position is a number');
    if (ph0 !== 'rally' && s.phase === 'rally') {
      t0 = s.t;
      const tm = s.serving;
      if (tm !== prevServing && lastServer[tm] >= 0) { if (s.serverId === lastServer[tm]) out.altBad++; else out.altOk++; }
      lastServer[tm] = s.serverId; prevServing = tm;
      for (const p of s.players) if (p.onCourt !== (p.ri <= 1)) out.offCourtSeen++;
    }
    for (const e of s.events) {
      if (e.type !== 'point') continue;
      out.points++; out.reasons[e.reason] = (out.reasons[e.reason] || 0) + 1;
      if (/Double|Four/.test(e.reason)) out.doubles++;
      out.maxRally = Math.max(out.maxRally, s.t - t0);
    }
  }
  return out;
}

test('beach court dimensions switch with the match', () => {
  createMatch([PRESET_TEAMS[0], PRESET_TEAMS[1]], { beach: true }, 1);
  assert.equal(COURT.halfW, 4); assert.equal(COURT.halfL, 8); assert.equal(COURT.netH, 2.43);
  createMatch([PRESET_TEAMS[0], PRESET_TEAMS[1]], {}, 1);
  assert.equal(COURT.halfW, 4.5); assert.equal(COURT.halfL, 9); assert.equal(COURT.attack, 3);
});

test('two players a side, partners alternate serving', () => {
  const s = createMatch([PRESET_TEAMS[0], PRESET_TEAMS[1]], { beach: true }, 1);
  assert.deepEqual(s.players.filter((p) => p.onCourt).map((p) => p.id), [0, 1, 7, 8]);
  assert.deepEqual(lineup(s, 0), [0, 1]);
  s.rot[0] = 1; assert.deepEqual(lineup(s, 0), [1, 0]);
  // serve spot behind the 8 m end line
  const srv = s.players[s.serverId];
  const r = makeRng(2);
  for (let i = 0; i < 400 && s.phase !== 'serve'; i++) stepMatch(s, {}, r);
  assert.ok(Math.abs(srv.z) > 8, 'server stands behind the end line');
});

test('bot matches to 21 finish cleanly', () => {
  let pts = 0, kills = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const r = runBots(seed, { bestOf: 1, points: 21 });
    const [a, b] = r.s.setScores[0];
    assert.equal(r.s.phase, 'over');
    assert.ok(Math.max(a, b) >= 21 && Math.abs(a - b) >= 2, `set score ${a}-${b}`);
    assert.ok(Math.max(a, b) === 21 || Math.abs(a - b) === 2, `set score ${a}-${b}`);
    assert.equal(r.doubles, 0, 'no double contacts / four hits from bots');
    assert.equal(r.altBad, 0, 'partners take turns serving');
    assert.ok(r.altOk > 5);
    assert.equal(r.offCourtSeen, 0);
    assert.ok(r.maxRally < 60, `longest rally ${r.maxRally.toFixed(1)} s`);
    pts += r.points; kills += r.reasons.Kill || 0;
  }
  const kr = kills / pts;
  assert.ok(kr > 0.35 && kr < 0.85, `kills are ${(kr * 100).toFixed(0)}% of points`);
});

test('best of 3 plays a deciding set to 15', () => {
  for (let seed = 1; seed <= 8; seed++) {
    const r = runBots(seed, { bestOf: 3, points: 21, lastPoints: 15 });
    const ss = r.s.setScores;
    assert.ok(ss.length >= 2 && ss.length <= 3);
    if (ss.length === 3) { assert.ok(Math.max(...ss[2]) >= 15 && Math.max(...ss[2]) < 21 + 6); return; }
  }
});

// A scripted human in full-team mode: runs to the ball, presses on time, jumps for sets.
test('full-team human in beach gets switched to the ball and plays it', () => {
  const s = createSession({ teams: [PRESET_TEAMS[0], PRESET_TEAMS[1]], cfg: { beach: true, bestOf: 1, points: 15, difficulty: 'normal' }, seed: 9, humans: [{ hid: 'me', team: 0, mode: 'team' }] });
  const st = s.state; const labels = {}; const kinds = {}; const ctrl = new Set();
  let pressedKey = '';
  for (let f = 0; f < 60 * 60 * 20 && st.phase !== 'over'; f++) {
    const pid = controlledPid(s, 'me'); ctrl.add(pid);
    const p = st.players[pid];
    const raw = { sx: 0, sy: 0 };
    const n = st.rally.next, set = st.rally.set;
    let tx = null, tz = null;
    if (st.phase === 'rally' && n && n.pid === pid && n.cx !== undefined) { tx = n.cx; tz = n.cz + 0.25; }
    if (st.phase === 'rally' && set && set.team === 0 && set.hitter === pid && !p.air) { tx = set.hx; tz = set.hz + 0.55; }
    if (tx !== null) {
      const dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz);
      if (d > 0.15) { const l = toLocal(0, dx, dz); raw.sx = Math.max(-1, Math.min(1, l.lx / d)); raw.sy = Math.max(-1, Math.min(1, -l.lz / d)); }
    }
    const key = `${st.score}|${st.ball.touches}|${st.ball.touchTeam}|${st.phase}|${n?.touchNo}`;
    if (st.phase === 'serve' && st.serverId === pid && st.phaseT > 0.5 && pressedKey !== key + 'S') { raw.action = true; pressedKey = key + 'S'; }
    const tm = timingFor(st, pid);
    if (tm && tm.t !== null && tm.t !== undefined && Math.abs(tm.t) < 0.02 && pressedKey !== key && (tm.kind === 'serve' || (n && n.pid === pid))) { raw.action = true; pressedKey = key; }
    if (set && set.team === 0 && set.hitter === pid && !p.air && set.hitAt - st.t < 0.45 && set.hitAt - st.t > 0.3) raw.jump = true;
    if (p.air && set && set.hitter === pid && Math.abs(set.hitAt - st.t) < 0.03) raw.action = true;
    const evs = advance(s, 1 / 60, () => ({ me: raw }));
    for (const e of evs) {
      if (e.type === 'timing') labels[e.label] = (labels[e.label] || 0) + 1;
      if (e.type === 'hit' && st.ball.lastId === pid) kinds[e.kind] = (kinds[e.kind] || 0) + 1;
    }
  }
  assert.equal(st.phase, 'over');
  assert.ok([...ctrl].every((pid) => pid === 0 || pid === 1), 'only the pair is controlled');
  assert.ok(ctrl.size === 2, 'auto-switch uses both partners');
  assert.ok((labels.PERFECT || 0) > 5, JSON.stringify(labels));
  assert.ok((kinds.set || 0) > 0 && ((kinds.pass || 0) + (kinds.dig || 0)) > 0, JSON.stringify(kinds));
  console.log('human labels', labels, 'human contacts', kinds, 'score', st.score);
});
