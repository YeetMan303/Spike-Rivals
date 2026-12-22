import test from 'node:test';
import assert from 'node:assert/strict';
import { PRESET_TEAMS } from '../js/data/teams.js';
import { createSession, advance, stepSession } from '../js/game/session.js';
import { makeInputReader, makeInputSender, createMirror, applySnap, encodeSnap } from '../js/net/net.js';
import { DT, sideSign } from '../js/sim/core.js';
import { canDive } from '../js/sim/match.js';

function receive(team, beach, remote = false) {
  const s = createSession({ teams: PRESET_TEAMS.slice(0, 2), cfg: { beach }, seed: 19,
    humans: [{ hid: 'me', team, mode: 'team', remote, lag: 0.1 }] });
  const st = s.state;
  const p = st.players[team * 7 + 1], sign = sideSign(team);
  assert.equal(canDive(st, p), false);
  st.phase = 'rally';
  Object.assign(p, { x: 0, z: sign * 4 });
  Object.assign(st.ball, { x: 2.9 * sign, y: 1.83, z: 3 * sign, vx: 0, vy: -4, vz: 4 * sign,
    lastId: (1 - team) * 7, lastKind: 'spike', lastTeam: 1 - team, heldBy: null, touchTeam: team, touches: 0 });
  st.rally.next = { team, pid: p.id, kind: 'dig', touchNo: 1, h: 0.75 };
  assert.ok(canDive(st, p));
  return { s, st, p };
}

for (const beach of [false, true]) for (const team of [0, 1]) {
  test(`DIVE reaches a wide dig and recovers on side ${team}, beach=${beach}`, () => {
    const { s, st, p } = receive(team, beach);
    stepSession(s, { me: { dive: true, sx: team ? 1 : 0 } });
    assert.equal(p.anim, 'dive');
    assert.equal(canDive(st, p), false);
    for (let i = 0; i < 23; i++) stepSession(s);
    assert.equal(st.stats[team].digs, 1);
    assert.equal(st.ball.lastId, p.id);
    assert.equal(st.ball.touches, 1);
    assert.equal(st.rally.next.kind, 'set');
    assert.equal(p.anim, 'dive');
    assert.ok(p.x * sideSign(team) > 1.7);
    for (let i = 0; i < 36; i++) stepSession(s);
    assert.equal(p.dive, null);
    assert.notEqual(p.anim, 'dive');
  });
}

test('wrong direction misses, repeated dive and jump inputs cannot cancel recovery', () => {
  const { s, st, p } = receive(0, false);
  advance(s, DT / 2, () => ({ me: { dive: true, sx: -1 } }));
  advance(s, DT / 2, () => ({ me: { sx: 1 } }));
  for (let i = 0; i < 25; i++) stepSession(s, { me: { dive: true, sx: 1, jump: true } });
  assert.ok(p.x < 0 && !p.air);
  assert.equal(st.stats[0].digs, 0);
  assert.equal(st.phase, 'dead');
  assert.equal(st.score[1], 1);
});

test('guest dive direction survives a skipped packet and animates on the mirror', () => {
  const { s, st, p } = receive(1, true, true);
  const sender = makeInputSender(), reader = makeInputReader();
  sender.press('dive', undefined, 1, 0);
  sender.packet(1, 0, 0);
  for (let i = 0; i < 6; i++) stepSession(s);
  reader.take(sender.packet(-1, 0, 0.1));
  stepSession(s, { me: reader.raw() });
  assert.ok(!reader.raw().dive);
  const mirror = createMirror(st.teams, st.cfg);
  applySnap(mirror, encodeSnap(st), 0.2);
  assert.equal(mirror.st.players[p.id].anim, 'dive');
  for (let i = 0; i < 16; i++) stepSession(s);
  assert.equal(st.stats[1].digs, 1);
});
