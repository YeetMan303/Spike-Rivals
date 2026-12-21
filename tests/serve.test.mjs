import test from 'node:test';
import assert from 'node:assert/strict';
import { PRESET_TEAMS, GIRLS_TEAMS } from '../js/data/teams.js';
import { createSession, stepSession } from '../js/game/session.js';
import { timingFor } from '../js/sim/match.js';
import { COURT, sideSign, predictLanding } from '../js/sim/core.js';

for (const beach of [false, true]) for (const team of [0, 1]) {
  test(`${beach ? 'Beach' : 'Indoor'} side ${team} serves behind the end line, including after a missed toss`, () => {
    const teams = (team ? GIRLS_TEAMS : PRESET_TEAMS).slice(0, 2);
    const s = createSession({ teams, cfg: { beach, firstServe: team }, seed: 8,
      humans: [{ hid: 'me', team, mode: 'team', remote: team === 1 }] });
    const st = s.state, p = st.players[st.serverId], sign = sideSign(team);
    const step = (input) => {
      stepSession(s, { me: input });
      assert.ok(p.z * sign > COURT.halfL, 'server stayed behind end line');
      assert.ok(Math.abs(p.x) < COURT.halfW, 'server stayed between sidelines');
    };
    for (let i = 0; i < 190; i++) step({ sx: -1, sy: 1 });
    assert.ok(p.x * sign < -3);
    for (let i = 0; i < 150; i++) step({ sx: 1, sy: 1 });
    assert.ok(p.x * sign > 3);
    step({ action: true });
    const x = p.x;
    for (let i = 0; i < 100 && st.phase === 'toss'; i++) {
      step({ sx: -1, sy: 1 });
      if (st.phase === 'toss') assert.equal(p.x, x);
    }
    assert.equal(st.phase, 'serve');
    step({ action: true });
    for (let i = 0; i < 90 && st.phase === 'toss'; i++) {
      const t = timingFor(st, p.id).t;
      step({ sx: -1, sy: 0, action: Math.abs(t) < 0.012 });
    }
    assert.equal(st.phase, 'rally');
    assert.ok(st.events.some(e => e.kind === 'serve' && e.z * sign > COURT.halfL));
    assert.ok(predictLanding(st.ball).x * sign < -2.8);
  });
}
