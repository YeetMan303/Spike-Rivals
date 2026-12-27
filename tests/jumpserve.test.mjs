// Jump topspin serve: foot fault at take-off, the dip, predictLanding, bot choice, determinism, online mirror.
// Run: node tests/jumpserve.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatch, stepMatch, makeRng, timingFor, serveTypeOf, jumpServeChance } from '../js/sim/match.js';
import { createSession, stepSession, advance, setLag } from '../js/game/session.js';
import { G, DT, BALL_R, COURT, toLocal, sideSign, predictLanding, gOf } from '../js/sim/core.js';
import { PRESET_TEAMS, validateTeam } from '../js/data/teams.js';
import { encodeSnap, createMirror, applySnap, extrapolate, makeInputSender, makeInputReader, packTeam, unpackTeam, SNAP_EVENTS } from '../js/net/net.js';

const teams = [PRESET_TEAMS[1], PRESET_TEAMS[0]];
const endLine = () => (COURT.beach ? COURT.halfL : 9);

// A human jump-server session on side 0; returns the session and helpers.
function humanJumpServer(beach = false, seed = 5) {
  const s = createSession({ teams, cfg: { beach, firstServe: 0 }, seed, humans: [{ hid: 'me', team: 0, mode: 'team' }] });
  const st = s.state;
  const step = (inp = {}) => stepSession(s, { me: { sx: 0, sy: 0, svt: 'jump', ...inp } });
  let guard = 0;
  while (st.phase !== 'serve' && guard++ < 400) step();
  return { s, st, step };
}

// Toss, then press on time (err) on the way down; returns the serve 'hit' event and the events seen.
function jumpServe(h, err = 0, beforeContact) {
  const { st, step } = h;
  step({ action: true });
  assert.equal(st.phase, 'toss');
  assert.equal(st.rally.svJump, true, 'a jump toss');
  const p = st.players[st.serverId];
  beforeContact?.(p, st);
  let pressed = false, hit = null; const evs = [];
  for (let i = 0; i < 240 && !hit; i++) {
    const tm = timingFor(st, p.id);
    const press = !pressed && tm && tm.t !== null && -tm.t >= err - DT / 2;
    if (press) pressed = true;
    step(press ? { action: true, err: -tm.t } : {});
    evs.push(...st.events);
    hit = st.events.find((e) => e.type === 'hit' && e.kind === 'serve') || null;
  }
  return { hit, evs, p };
}

test('jump serve: deeper setup, approach, take-off behind the line, landing inside is legal', () => {
  for (const beach of [false, true]) {
    const h = humanJumpServer(beach);
    const { st, step } = h;
    const p = st.players[st.serverId];
    for (let i = 0; i < 40; i++) step();
    const deep = toLocal(p.team, p.x, p.z).lz;
    assert.ok(deep > endLine() + 2.4, `jump server sets up deeper (${deep.toFixed(2)})`);
    const { hit, evs } = jumpServe(h, 0);
    assert.ok(hit && hit.jump === 1, 'the serve is a jump serve');
    assert.ok(p.takeoffLz >= endLine(), `took off behind the end line (${p.takeoffLz.toFixed(2)})`);
    assert.ok(evs.some((e) => e.type === 'timing' && e.label === 'PERFECT'));
    // follow the server to the landing
    let landed = null, reason = null;
    for (let i = 0; i < 400 && st.phase === 'rally'; i++) {
      const wasAir = p.air;
      step();
      if (wasAir && !p.air && !landed) landed = toLocal(p.team, p.x, p.z).lz;
      for (const e of st.events) if (e.type === 'point') reason = e.reason;
    }
    assert.ok(landed !== null && landed < endLine(), `landed inside the court (${landed?.toFixed(2)})`);
    assert.notEqual(reason, 'Foot fault');
  }
});

test('foot fault is judged at take-off', () => {
  const h = humanJumpServer(false, 9);
  const { st, step } = h;
  // force a take-off 0.3 m inside the line
  const { hit } = jumpServe(h, 0, (p) => {
    const L = toLocal(p.team, p.jsv.take.x, p.jsv.take.z);
    p.jsv.take = { x: p.jsv.take.x, z: sideSign(p.team) * (endLine() - 0.3) };
    assert.ok(L.lz > endLine());
  });
  assert.ok(hit);
  let reason = null;
  for (let i = 0; i < 30 && !reason; i++) { step(); for (const e of st.events) if (e.type === 'point') reason = e.reason; }
  assert.equal(reason, 'Foot fault');
  assert.equal(st.score[1], 1);
});

test('topspin dips: shorter and sooner than the same launch without spin; predictLanding knows', () => {
  const h = humanJumpServer(false, 11);
  const { st } = h;
  const { hit } = jumpServe(h, 0);
  assert.ok(hit);
  const b = st.ball;
  assert.ok(b.ts > 3, `topspin set (${b.ts})`);
  assert.ok(gOf(b) > G);
  const fly = (ball) => { // the sim's own integration
    const o = { ...ball }; let t = 0;
    while (o.y > BALL_R && t < 5) { o.vy -= gOf(o) * DT; o.x += o.vx * DT; o.y += o.vy * DT; o.z += o.vz * DT; t += DT; }
    return { x: o.x, z: o.z, t };
  };
  const spin = fly(b), flat = fly({ ...b, ts: 0 });
  const dSpin = Math.hypot(spin.x - b.x, spin.z - b.z), dFlat = Math.hypot(flat.x - b.x, flat.z - b.z);
  assert.ok(dSpin < dFlat - 1, `dips: ${dSpin.toFixed(2)} m vs ${dFlat.toFixed(2)} m flat`);
  assert.ok(spin.t < flat.t, 'lands sooner');
  const L = predictLanding(b), L0 = predictLanding({ ...b, ts: 0 });
  assert.ok(Math.hypot(L.x - spin.x, L.z - spin.z) < 0.3, 'predictLanding matches the spinning flight');
  assert.ok(Math.hypot(L0.x - spin.x, L0.z - spin.z) > 1, 'and differs from the no-spin prediction');
  // the spin ends at the first touch
  for (let i = 0; i < 300 && st.ball.touches === 0 && st.phase === 'rally'; i++) h.step();
  if (st.phase === 'rally') assert.equal(st.ball.ts, 0);
});

test('mistimed jump serves: late goes into the net or floats, a perfect one is hot', () => {
  let net = 0, floats = 0, hot = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const h = humanJumpServer(false, seed);
    const { hit, evs } = jumpServe(h, 0.2);
    assert.ok(hit);
    if (h.st.ball.ts < 1) floats++;
    for (let i = 0; i < 120 && h.st.phase === 'rally'; i++) { h.step(); evs.push(...h.st.events); }
    if (evs.some((e) => e.type === 'point' && e.reason === 'Serve into the net')) net++;
    const h2 = humanJumpServer(false, seed);
    const good = jumpServe(h2, 0);
    if (h2.st.rally.serveHeat > 0.5 && good.hit.power > 0.85) hot++;
  }
  assert.equal(net + floats, 12, `late: ${net} into the net, ${floats} floaters`);
  assert.ok(net >= 4 && floats >= 1);
  assert.equal(hot, 12, 'perfect timing is a hot serve');
  // and the window is tighter than a float's: 0.1 s late is still a decent float, a mistimed jump serve
  const f = createSession({ teams, cfg: { firstServe: 0 }, seed: 3, humans: [{ hid: 'me', team: 0, mode: 'team' }] });
  while (f.state.phase !== 'serve') stepSession(f, {});
  const jq = (() => { const h = humanJumpServer(false, 3); return jumpServe(h, 0.1).evs.find((e) => e.type === 'timing').q; })();
  stepSession(f, { me: { action: true } });
  let fq = null;
  for (let i = 0; i < 200 && fq === null; i++) {
    const tm = timingFor(f.state, f.state.serverId);
    const press = tm && tm.t !== null && -tm.t >= 0.1 - DT / 2;
    stepSession(f, { me: press ? { action: true, err: -tm.t } : {} });
    const e = f.state.events.find((x) => x.type === 'timing'); if (e) fq = e.q;
  }
  assert.ok(fq > 0.6 && jq < fq - 0.12, `0.1 s late: float q ${fq?.toFixed(2)}, jump q ${jq.toFixed(2)}`);
});

function botRun(seed, beach) {
  const rng = makeRng(seed);
  const s = createMatch([PRESET_TEAMS[seed % 8], PRESET_TEAMS[(seed + 3) % 8]], beach ? { beach: true, bestOf: 1, points: 21 } : { bestOf: 1, points: 25 }, seed);
  const log = []; let cur = null, steps = 0;
  while (s.phase !== 'over' && steps++ < 60 * 60 * 40) {
    stepMatch(s, {}, rng);
    for (const e of s.events) {
      if (e.type === 'hit' && e.kind === 'serve') cur = { jump: !!e.jump, team: s.players[s.serverId].team };
      if (e.type === 'point' && cur) {
        const b = s.ball;
        log.push({ jump: cur.jump, ace: e.team === cur.team && b.lastKind === 'serve', err: e.team !== cur.team && (b.lastKind === 'serve' || e.reason === 'Foot fault'), reason: e.reason });
        cur = null;
      }
    }
    assert.ok(Number.isFinite(s.ball.x + s.ball.y + s.ball.z));
  }
  assert.equal(s.phase, 'over');
  return log;
}

test('bots: jump serve share in a sane range, more aces and more errors than floats', () => {
  const log = [];
  for (let seed = 1; seed <= 10; seed++) log.push(...botRun(seed, false));
  const j = log.filter((x) => x.jump), f = log.filter((x) => !x.jump);
  const share = j.length / log.length;
  assert.ok(share > 0.15 && share < 0.55, `jump share ${(share * 100).toFixed(0)}%`);
  const rate = (a, k) => a.filter((x) => x[k]).length / a.length;
  assert.ok(rate(j, 'ace') > rate(f, 'ace') + 0.02, `aces jump ${rate(j, 'ace').toFixed(3)} float ${rate(f, 'ace').toFixed(3)}`);
  assert.ok(rate(j, 'err') > rate(f, 'err') + 0.02, `errors jump ${rate(j, 'err').toFixed(3)} float ${rate(f, 'err').toFixed(3)}`);
  const beachLog = [];
  for (let seed = 1; seed <= 4; seed++) beachLog.push(...botRun(seed, true));
  assert.ok(beachLog.some((x) => x.jump), 'jump serves on the sand too');
});

test('bots serve fewer jump serves at set point against them', () => {
  const s = createMatch(teams, {}, 1);
  const p = s.players[s.serverId];
  const base = jumpServeChance(s, p);
  s.score = [s.serving === 0 ? 20 : 24, s.serving === 0 ? 24 : 20];
  assert.ok(jumpServeChance(s, p) < base * 0.5);
  const strong = { ...p, r: { ...p.r, serve: 10, jump: 10 } }, weak = { ...p, r: { ...p.r, serve: 3, jump: 3 } };
  s.score = [0, 0];
  assert.ok(jumpServeChance(s, strong) > jumpServeChance(s, weak) + 0.4);
});

test('deterministic with a seed', () => {
  const a = botRun(4, false), b = botRun(4, false);
  assert.deepEqual(a, b);
  assert.ok(a.some((x) => x.jump));
});

test('online: a guest jump-serves through the input channel and the mirror shows it', () => {
  const t0 = validateTeam(PRESET_TEAMS[0]), t1 = validateTeam(PRESET_TEAMS[1]);
  const cfg = { bestOf: 1, points: 7, difficulty: 'normal', firstServe: 1 };
  const s = createSession({ teams: [t0, t1], cfg, seed: 21, humans: [{ hid: 'g', name: 'G', team: 1, mode: 'team', remote: true, lag: 0.1 }] });
  const mirror = createMirror([unpackTeam(packTeam(t0)), unpackTeam(packTeam(t1))], cfg);
  const sender = makeInputSender(), reader = makeInputReader();
  const oneWay = 0.06, DTF = 1 / 60;
  let now = 0, sentAt = -1, evBuf = [], evSeq = -1, pressedFor = '';
  const toHost = [], toGuest = [];
  const seen = { approach: 0, jump: 0, ts: 0, svJump: 0 }, labels = {};
  let guestJumpServes = 0;
  for (let f = 0; f < 60 * 60 * 6 && s.state.phase !== 'over'; f++) {
    now += DTF;
    while (toHost.length && toHost[0].at <= now) reader.take(toHost.shift().pk);
    while (toGuest.length && toGuest[0].at <= now) applySnap(mirror, toGuest.shift().snap, now);
    extrapolate(mirror, now);
    const st = mirror.st;
    const pid = Object.entries(st.humans).find(([, h]) => h.hid === 'g')?.[0];
    sender.serveType('jump');
    if (pid !== undefined && st.serverId === +pid) {
      const me = st.players[+pid];
      if (st.phase === 'toss') {
        if (me.anim === 'approach') seen.approach++;
        if (me.anim === 'jump' && me.air) seen.jump++;
        if (st.rally.svJump) seen.svJump++;
        const tm = timingFor(st, +pid);
        const key = `${st.score}|${st.t > 0}`;
        if (tm && tm.t !== null && Math.abs(tm.t) < 0.02 && pressedFor !== key) { sender.press('action', -tm.t); pressedFor = key; }
      } else if (st.phase === 'serve' && st.phaseT > 0.6 && pressedFor !== `${st.score}S`) { sender.press('action'); pressedFor = `${st.score}S`; }
    }
    if (st.phase === 'rally' && st.ball.ts > 0) seen.ts++;
    const pk = sender.packet(0, 0, now);
    toHost.push({ at: now + oneWay, pk: JSON.parse(JSON.stringify(pk)) });
    const r = reader.raw();
    setLag(s, 'g', oneWay + 0.04);
    const evs = advance(s, DTF, (i) => (i === 0 ? (r ? { g: r } : {}) : { g: { sx: 0, sy: 0, svt: r?.svt } }));
    for (const e of evs) {
      if (SNAP_EVENTS.includes(e.type)) { evBuf.push(e); evSeq++; }
      if (e.type === 'hit' && e.kind === 'serve' && e.jump && s.state.humans[s.state.serverId]?.hid === 'g') guestJumpServes++;
      if (e.type === 'timing' && s.state.humans[e.pid]?.hid === 'g' && s.state.ball.lastKind === 'serve') labels[e.label] = (labels[e.label] || 0) + 1;
    }
    if (evBuf.length > 10) evBuf.splice(0, evBuf.length - 10);
    if (now - sentAt >= 1 / 15) {
      sentAt = now;
      const snap = JSON.parse(JSON.stringify(encodeSnap(s.state, {}, evBuf, evSeq)));
      toGuest.push({ at: now + oneWay, snap });
    }
  }
  assert.ok(guestJumpServes >= 2, `guest jump serves ${guestJumpServes}`);
  assert.ok(seen.svJump > 10 && seen.approach > 3 && seen.jump > 3, `mirror saw ${JSON.stringify(seen)}`);
  assert.ok(seen.ts > 5, 'mirror ball carries the topspin');
  const good = (labels.PERFECT || 0) + (labels.GOOD || 0);
  assert.ok(good >= guestJumpServes * 0.6, `guest timing over the network: ${JSON.stringify(labels)}`);
  assert.equal(serveTypeOf(s.state, -1), 'float');
});
