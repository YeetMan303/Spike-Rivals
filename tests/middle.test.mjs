import test from 'node:test';
import assert from 'node:assert/strict';
import { GIRLS_TEAMS, PRESET_TEAMS, changeTeamDivision, validateTeam } from '../js/data/teams.js';
import { createSession, stepSession, advance } from '../js/game/session.js';
import { aimPoint, createMatch, setCallDirs, slowMoTarget, timingFor } from '../js/sim/match.js';
import { COURT, DT, predictLanding } from '../js/sim/core.js';
import { applySnap, createMirror, encodeSnap, makeInputReader, makeInputSender, packTeam, unpackTeam } from '../js/net/net.js';

// Start with a pass arriving at the setter. Let the actual session transfer
// control and simulate the entire approach and swing with move assist off.
function setMiddle({ play = 'one', team = 0, locked = false, remote = false, offNet = false, girls = false } = {}) {
  const teams = (girls ? GIRLS_TEAMS : PRESET_TEAMS).slice(0, 2);
  const humans = [{ hid: 'me', team, mode: locked ? 'lock' : 'team', pos: 'MB', remote }];
  if (locked) humans.push({ hid: 'setter', team, mode: 'lock', pos: 'S' });
  const s = createSession({ teams, cfg: { play0: play, play1: play }, seed: 11, humans });
  const st = s.state;
  const sign = team ? -1 : 1;
  const setter = team * 7;
  const z = (offNet ? 4.5 : 1.2) * sign;
  st.phase = 'rally';
  st.rally.next = { pid: setter, kind: 'set', team, touchNo: 2, h: 2.35 };
  Object.assign(st.players[setter], { x: sign * 0.9, z });
  Object.assign(st.ball, { x: sign * 0.9, z, y: 2.38, vy: -3, heldBy: null, touchTeam: team,
    lastId: setter + 4, lastKind: 'pass', lastTeam: team, touches: 1 });
  const call = setCallDirs(st, setter).u;
  stepSession(s, { [locked ? 'setter' : 'me']: { call, action: true } });
  const set = st.rally.set;
  assert.equal(set?.hitter, setter + 2);
  assert.equal(st.rally.next.pid, set.hitter);
  assert.equal(s.ctl.me.pid, set.hitter);
  assert.ok(Number.isFinite(set.jumpAt));
  if (set.lane === '1' || set.lane === 'B1') assert.ok(st.players[set.hitter].air);
  return s;
}

function swing(s, offset, stick, delayed = false) {
  const st = s.state;
  const set = st.rally.set;
  const t = set.hitAt + offset;
  while (st.t + DT / 2 < t) stepSession(s);
  const pid = set.hitter;
  assert.ok(st.players[pid].air);
  assert.equal(timingFor(st, pid).kind, 'spike');
  const aim = aimPoint(st, pid, stick);
  if (delayed) {
    const reader = makeInputReader(), sender = makeInputSender();
    reader.take(sender.packet(0, 0, 0));
    reader.raw();
    sender.press('action', 0, stick.sx, stick.sy);
    sender.packet(stick.sx, stick.sy, 0.1); // dropped
    reader.take(sender.packet(0, 0, 0.2));
    stepSession(s, { me: reader.raw() });
  } else {
    advance(s, DT / 2, () => ({ me: { ...stick, action: true } }));
    advance(s, DT / 2, () => ({ me: { sx: 0, sy: 0 } }));
  }
  for (let i = 0; i < 20; i++) {
    const hit = st.events.find((e) => e.type === 'hit' && ['spike', 'tip'].includes(e.kind));
    if (hit) {
      assert.equal(st.ball.lastId, pid);
      const timing = st.events.find((e) => e.type === 'timing' && e.pid === pid);
      return { hit, aim, landing: predictLanding(st.ball), q: timing.q };
    }
    stepSession(s);
  }
  assert.fail('A timed swing did not contact the set');
}

test('one-tap middle attacks work on both sides, in full team and position lock', () => {
  for (const play of ['one', 'back1', 'shoot', 'slide', 'high']) {
    for (const team of [0, 1]) for (const locked of [false, true]) {
      const s = setMiddle({ play, team, locked, girls: team === 1 });
      const { q, aim, landing } = swing(s, 0, { sx: team ? -0.9 : 0.9, sy: 0.35 });
      assert.ok(q > 0.85, [play, team, locked, q].join(' '));
      assert.ok(Math.abs(landing.x - aim.x) < 0.5 && Math.abs(landing.z - aim.z) < 0.5);
    }
  }
});

test('high-middle fallback, timing penalties and no automatic human swing', () => {
  const s = setMiddle({ offNet: true });
  assert.equal(s.state.rally.set.lane, '2');
  assert.equal(swing(s, 0, { sx: 0, sy: -1 }).hit.kind, 'tip');
  const stick = { sx: -1, sy: 0 };
  const perfect = swing(setMiddle(), 0, stick);
  for (const offset of [-0.13, 0.13]) {
    const mistimed = swing(setMiddle(), offset, stick);
    assert.ok(mistimed.q < perfect.q && mistimed.hit.power < perfect.hit.power);
  }
  const idle = setMiddle();
  for (let i = 0; i < 80; i++) {
    stepSession(idle);
    assert.ok(!idle.state.events.some((e) => e.kind === 'spike' || e.kind === 'tip'));
  }
});

test('guest gets a spike ring and keeps tap-time aim after packet delay and release', () => {
  for (const delay of [0, 0.1, 0.15, 0.25]) {
    const s = setMiddle({ remote: true, team: 1, girls: true, play: 'slide' });
    const mirror = createMirror(s.state.teams, {});
    applySnap(mirror, encodeSnap(s.state), 0);
    assert.equal(timingFor(mirror.st, 9).kind, 'spike');
    const r = swing(s, delay, { sx: 1, sy: 0 }, true);
    assert.ok(r.q > 0.85 && r.landing.x < -3);
  }
});

test('division and height survive team transfer, beach setters stay at full speed', () => {
  const custom = changeTeamDivision(PRESET_TEAMS[0], 'girls');
  for (const t of [...GIRLS_TEAMS, custom]) {
    assert.equal(t.division, 'girls');
    assert.deepEqual(unpackTeam(packTeam(t)).roster, validateTeam(t).roster);
    assert.equal(unpackTeam(packTeam(t)).division, 'girls');
  }
  assert.equal(unpackTeam(packTeam(custom).slice(0, 11)).division, 'boys');
  for (const beach of [true, false]) {
    for (const teams of [GIRLS_TEAMS, PRESET_TEAMS]) {
      const st = createMatch(teams, { beach });
      assert.equal(COURT.netH, teams === GIRLS_TEAMS ? 2.24 : 2.43);
      st.phase = 'rally';
      st.humans[0] = { hid: 'me' };
      st.rally.next = { pid: 0, team: 0, kind: 'set', h: 2.35 };
      Object.assign(st.ball, { y: 3, vy: -1, heldBy: null });
      assert.equal(slowMoTarget(st), beach ? 1 : 0.25);
    }
  }
});
