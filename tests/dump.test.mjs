// Setter dumps and setter attacks (second-ball attacks): legality, controls, bots, stats, online.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PRESET_TEAMS, validateTeam } from '../js/data/teams.js';
import { createSession, stepSession, advance, setLag } from '../js/game/session.js';
import { createMatch, stepMatch, makeRng, secondBallInfo, syncSlots, timingFor } from '../js/sim/match.js';
import { COURT, DT, FRONT_SLOTS, timeToHeightDown, ballAt, sideSign, hyp } from '../js/sim/core.js';
import { encodeSnap, createMirror, applySnap, extrapolate, makeInputSender, makeInputReader, packTeam, unpackTeam, SNAP_EVENTS } from '../js/net/net.js';

const TEAMS = PRESET_TEAMS.slice(0, 2);

// A pass dropping onto my setter at the net. rot 4 puts the setter in slot 3 (front row), rot 0 in slot 1 (back row).
function secondBall({ rot = 4, team = 0, seed = 5, beach = false } = {}) {
  const s = createSession({ teams: TEAMS, cfg: { beach }, seed, humans: [{ hid: 'me', team, mode: 'lock', pos: 'S' }] });
  const st = s.state, sg = sideSign(team), setter = team * 7;
  st.rot[team] = rot; syncSlots(st);
  st.phase = 'rally';
  const z = (beach ? 2.0 : 1.1) * sg;
  Object.assign(st.players[setter], { x: sg * 0.9, z, vx: 0, vz: 0 });
  Object.assign(st.ball, { x: sg * 0.9 + 0.18 * sg, z: z - sg * 0.28, y: 4.9, vx: 0, vy: 0, vz: 0, heldBy: null, touchTeam: team,
    lastId: setter + 1, lastKind: 'pass', lastTeam: team, touches: 1 });
  st.rally.next = { pid: setter, kind: 'set', team, touchNo: 2, h: 2.35 };
  return { s, st, setter };
}
const hits = (st, kind) => st.events.filter((e) => e.type === 'hit' && e.kind === kind);

test('a front-row setter is offered the dump, commits, and tips it over on the ring', () => {
  const { s, st, setter } = secondBall({ rot: 4 });
  assert.ok(FRONT_SLOTS.includes(st.players[setter].slot));
  assert.equal(secondBallInfo(st, setter)?.mode, 'offer');
  stepSession(s, { me: { jump: true } });
  assert.equal(st.rally.dump?.pid, setter, 'committed');
  assert.equal(timingFor(st, setter).kind, 'dump');
  assert.equal(secondBallInfo(st, setter).mode, 'committed');
  let dumped = null;
  for (let i = 0; i < 120 && !dumped; i++) {
    const t = timingFor(st, setter)?.t;
    const press = t !== undefined && t !== null && t <= DT / 2;
    stepSession(s, { me: { jump: press, sx: 0, sy: 0 } });
    dumped = hits(st, 'dump')[0] || null;
    if (press && !dumped) assert.ok(st.rally.dump?.press, 'press held for the contact');
  }
  assert.ok(dumped, 'dump played');
  assert.equal(dumped.pid, setter);
  assert.ok(st.players[setter].air, 'from a jump');
  assert.equal(st.players[setter].anim, 'dump');
  assert.equal(st.ball.lastKind, 'dump');
  assert.equal(st.pstats[setter].dumps, 1);
  assert.ok(st.events.some((e) => e.type === 'timing' && e.pid === setter && e.label === 'PERFECT'));
  // it goes over the net
  for (let i = 0; i < 90 && st.ball.z * sideSign(0) > 0 && st.phase === 'rally'; i++) stepSession(s, {});
  assert.ok(st.ball.z < 0 || st.phase !== 'rally');
});

test('the swing on two (setter attack) is a real attack, credited to the setter', () => {
  const { s, st, setter } = secondBall({ rot: 3, seed: 9 });
  stepSession(s, { me: { jump: true } });
  let sp = null;
  for (let i = 0; i < 120 && !sp; i++) {
    const t = timingFor(st, setter)?.t;
    stepSession(s, { me: { action: t !== undefined && t !== null && t <= DT / 2, sx: 0.6, sy: 0.6 } });
    sp = st.events.find((e) => e.type === 'hit' && e.kind === 'spike' && e.sb);
  }
  assert.ok(sp, 'setter attack');
  assert.equal(sp.pid, setter);
  assert.equal(st.ball.lastId, setter);
  assert.ok(st.ball.vy < 0, 'hit down');
});

test('a back-row setter is not offered it, and the press does nothing', () => {
  const { s, st, setter } = secondBall({ rot: 0 });
  assert.ok(!FRONT_SLOTS.includes(st.players[setter].slot));
  const info = secondBallInfo(st, setter);
  assert.equal(info.mode, 'blocked');
  assert.equal(info.why, 'BACK ROW');
  stepSession(s, { me: { jump: true } });
  assert.ok(!st.rally.dump);
  assert.equal(st.players[setter].air, false, 'no jump');
  assert.ok(st.events.some((e) => e.type === 'msg' && /Back-row/.test(e.text)));
});

test('a back-row setter who attacks above the net anyway is called for a back-row attack', () => {
  const { s, st, setter } = secondBall({ rot: 0 });
  const p = st.players[setter], sg = sideSign(0);
  Object.assign(p, { air: true, y: 0.7, vy: 0, takeoffLz: 1.1, anim: 'jump' });
  const hand = { x: p.x + 0.18 * sg, y: p.reach + p.y + 0.12, z: p.z - sg * 0.28 };
  Object.assign(st.ball, { x: hand.x, y: hand.y + 0.2, z: hand.z, vx: 0, vy: -0.5, vz: 0 });
  st.rally.next = { pid: setter + 1, kind: 'free', team: 0, touchNo: 3, h: 0.9 };
  let pt = null;
  for (let i = 0; i < 20 && !pt; i++) { stepSession(s, { me: { action: i === 0 } }); pt = st.events.find((e) => e.type === 'point'); }
  assert.ok(pt, 'point');
  assert.equal(pt.reason, 'Back-row attack');
  assert.equal(pt.team, 1);
  assert.ok(st.ball.y > COURT.netH);
});

test('a mistimed dump is a whiff, not a free point', () => {
  const { s, st, setter } = secondBall({ rot: 4 });
  stepSession(s, { me: { jump: true } });
  const hitAt = st.rally.dump.hitAt;
  while (st.t < hitAt - 0.45) stepSession(s, {});
  stepSession(s, { me: { jump: true } });
  assert.ok(st.events.some((e) => e.type === 'timing' && e.pid === setter && e.label === 'EARLY'));
  for (let i = 0; i < 60; i++) { stepSession(s, {}); assert.equal(hits(st, 'dump').length, 0); }
  // no press at all: late
  const b = secondBall({ rot: 4, seed: 6 });
  stepSession(b.s, { me: { jump: true } });
  let late = false;
  for (let i = 0; i < 90 && !late; i++) { stepSession(b.s, {}); late = b.st.events.some((e) => e.type === 'timing' && e.label === 'LATE'); }
  assert.ok(late, 'no press = too late');
});

test('beach: whoever takes the second touch may poke it on two (no back-row rule)', () => {
  for (const rot of [0, 1]) {
    const { s, st, setter } = secondBall({ rot, beach: true });
    const info = secondBallInfo(st, setter);
    assert.equal(info?.mode, 'offer', `rot ${rot}`);
    assert.equal(info.label, 'POKE');
    stepSession(s, { me: { jump: true } });
    assert.equal(st.rally.dump?.pid, setter);
  }
});

// Bot matches: rates, front row only, kill credit to the setter, same seed = same match.
function botMatch(seed, beach = false) {
  const rng = makeRng(seed);
  const s = createMatch([PRESET_TEAMS[seed % 8], PRESET_TEAMS[(seed + 3) % 8]], beach ? { beach: true, bestOf: 1, points: 21 } : { bestOf: 1, points: 25 }, seed);
  const out = { second: 0, dumps: 0, sattacks: 0, dumpKills: 0, illegal: 0, log: [] };
  for (let i = 0; i < 60 * 60 * 40 && s.phase !== 'over'; i++) {
    const touches = s.ball.touches, kills = s.pstats.map((x) => x.kills);
    stepMatch(s, {}, rng);
    for (const e of s.events) {
      if (e.type === 'hit') out.log.push(`${e.kind}${e.pid ?? ''}@${Math.round(s.t * 60)}`);
      if (e.type === 'hit' && touches === 1 && (e.kind === 'set' || e.kind === 'dump' || e.sb)) {
        out.second++;
        if (e.kind === 'dump') out.dumps++;
        if (e.sb) out.sattacks++;
        if ((e.kind === 'dump' || e.sb) && !beach && !FRONT_SLOTS.includes(s.players[e.pid].slot)) out.illegal++;
      }
      if (e.type === 'point' && e.reason === 'Kill' && s.ball.lastKind === 'dump') {
        out.dumpKills++;
        assert.equal(s.pstats[s.ball.lastId].kills, kills[s.ball.lastId] + 1, 'dump kill credited to the setter');
        if (!beach) assert.equal(s.players[s.ball.lastId].role, 'S');
      }
    }
  }
  out.score = s.setScores.map((x) => x.join('-')).join(' ');
  return out;
}

test('bot setters dump or swing on a few percent of second balls, front row only, and get the kills', () => {
  let second = 0, sb = 0, kills = 0, illegal = 0, dumps = 0;
  for (let m = 1; m <= 8; m++) { const r = botMatch(m); second += r.second; sb += r.dumps + r.sattacks; dumps += r.dumps; kills += r.dumpKills; illegal += r.illegal; }
  const share = sb / second;
  console.log(`second balls ${second}, dumps ${dumps}, setter attacks ${sb - dumps}, share ${(share * 100).toFixed(1)}%, dump kills ${kills}`);
  assert.ok(share > 0.04 && share < 0.12, `share ${share}`);
  assert.ok(dumps > sb - dumps, 'dumps are the more common move');
  assert.ok(kills > 0);
  assert.equal(illegal, 0, 'no back-row dumps');
});

test('beach bots poke on two now and then', () => {
  let n = 0, second = 0;
  for (let m = 1; m <= 6; m++) { const r = botMatch(m, true); n += r.dumps + r.sattacks; second += r.second; }
  assert.ok(n > 0 && n / second < 0.08, `${n}/${second}`);
});

test('deterministic with a seed', () => {
  const a = botMatch(3), b = botMatch(3);
  assert.equal(a.score, b.score);
  assert.deepEqual(a.log, b.log);
  assert.ok(a.log.some((x) => x.startsWith('dump')), 'the match had a dump');
});

test('a setter who dumps every ball gets read', () => {
  // human setter (front row whenever possible) who always dumps on time: the defence reads it more and more
  const s = createSession({ teams: TEAMS, cfg: { bestOf: 3, points: 25 }, seed: 21, humans: [{ hid: 'me', team: 0, mode: 'lock', pos: 'S' }] });
  const st = s.state, pid = 0;
  const reads = [];
  for (let f = 0; f < 60 * 60 * 60 && st.phase !== 'over' && reads.length < 16; f++) {
    const inp = { sx: 0, sy: 0 };
    const info = secondBallInfo(st, pid);
    const n = st.rally.next, me = st.players[pid];
    if (st.phase === 'serve' && st.serverId === pid && st.phaseT > 0.5) inp.action = true;
    else if (info?.mode === 'offer') { if (timeToHeightDown(st.ball, n.h) < 0.45) inp.jump = true; }   // a late call: no tell
    else if (info?.mode === 'committed' && info.t <= DT / 2 && !st.rally.dump.press) inp.jump = true;
    else { const tm = timingFor(st, pid); if (tm && (n?.pid === pid || tm.kind === 'serve') && tm.t !== null && Math.abs(tm.t) < 0.012) inp.action = true; }
    if (st.phase === 'rally' && n?.pid === pid && n.kind !== 'attack' && !me.air) {
      const tc = timeToHeightDown(st.ball, n.h), cp = ballAt(st.ball, tc === null ? 0 : Math.max(0, tc));
      const dx = cp.x - me.x, dz = cp.z + 0.25 - me.z, d = hyp(dx, dz);
      if (d > 0.12) { const k = Math.min(1, d * 2) / d; inp.sx = dx * k; inp.sy = -dz * k; }
    }
    stepSession(s, { me: inp });
    if (st.events.some((e) => e.type === 'hit' && e.kind === 'dump' && e.pid === pid)) {
      reads.push(st.players.slice(7).filter((q) => q.onCourt && q.sbRead).length);
    }
  }
  assert.ok(reads.length >= 6, `dumps ${reads.length}`);
  const h = Math.floor(reads.length / 2);
  const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  console.log('readers per dump, first two', avg(reads.slice(0, 2)).toFixed(2), 'later', avg(reads.slice(h)).toFixed(2), reads.join(','));
  assert.ok(avg(reads.slice(h)) > avg(reads.slice(0, 2)) + 0.5, 'read more once it is predictable');
});

test('online: a guest setter dumps through the input packets and the mirror shows it', () => {
  const oneWay = 0.08;
  const t0 = validateTeam(PRESET_TEAMS[0]), t1 = validateTeam(PRESET_TEAMS[1]);
  const cfg = { bestOf: 1, points: 15, lastPoints: 15, difficulty: 'normal' };
  const s = createSession({ teams: [t0, t1], cfg, seed: 77, humans: [{ hid: 'g', name: 'G', team: 1, mode: 'lock', pos: 'S', remote: true, lag: oneWay + 0.04 }] });
  const mirror = createMirror([unpackTeam(packTeam(t0)), unpackTeam(packTeam(t1))], cfg);
  const sender = makeInputSender(), reader = makeInputReader();
  const toGuest = [], toHost = [];
  let now = 0, evBuf = [], evSeq = -1, sentAt = -1, acks = {};
  const DTF = 1 / 60, pid = 7;
  let guestCommitted = 0, mirrorDump = 0, mirrorAnim = 0, hostDumps = 0, offered = 0, pressedFor = '', key = '';
  for (let f = 0; f < 60 * 60 * 8 && s.state.phase !== 'over' && hostDumps < 3; f++) {
    now += DTF;
    while (toHost.length && toHost[0].at <= now) reader.take(toHost.shift().pk);
    while (toGuest.length && toGuest[0].at <= now) { const m = toGuest.shift(); applySnap(mirror, m.snap, now); const a = m.snap.ack?.g; if (Number.isFinite(a)) mirror.rtt = mirror.rtt * 0.8 + (now - a) * 0.2; }
    extrapolate(mirror, now);
    const st = mirror.st, n = st.rally.next, me = st.players[pid];
    if (st.rally.dump?.pid === pid) mirrorDump++;
    if (me.anim === 'dump') mirrorAnim++;
    const info = secondBallInfo(st, pid), tm = timingFor(st, pid);
    key = `${st.score}|${st.ball.touches}|${st.ball.touchTeam}|${st.rally.crossed}|${st.phase}`;
    if (info?.mode === 'offer' && pressedFor !== key + 'D') { offered++; sender.press('jump'); pressedFor = key + 'D'; guestCommitted++; }
    else if (info?.mode === 'committed' && Math.abs(info.t) < 0.02 && pressedFor !== key + 'T') { sender.press('jump', -info.t); pressedFor = key + 'T'; }
    else if (st.phase === 'serve' && st.serverId === pid && st.phaseT > 0.5 && pressedFor !== key + 'S') { sender.press('action'); pressedFor = key + 'S'; }
    else if (tm && tm.kind !== 'dump' && tm.t !== null && Math.abs(tm.t) < 0.02 && n?.pid === pid && pressedFor !== key) { sender.press('action', -tm.t); pressedFor = key; }
    let sx = 0, sy = 0;
    if (st.phase === 'rally' && n?.pid === pid && n.kind !== 'attack' && !me.air) {
      const tc = timeToHeightDown(st.ball, n.h), cp = ballAt(st.ball, tc === null ? 0 : Math.max(0, tc));
      const sg = sideSign(me.team), dx = cp.x - me.x, dz = cp.z + sg * 0.25 - me.z, d = hyp(dx, dz);
      if (d > 0.12) { const k = Math.min(1, d * 2) / d; sx = (dx * k) / sg; sy = -(dz * k) / sg; }
    }
    const pk = sender.packet(sx, sy, now); pk.rt = mirror.rtt;
    toHost.push({ at: now + oneWay, pk: JSON.parse(JSON.stringify(pk)) });
    const r = reader.raw();
    setLag(s, 'g', mirror.rtt / 2 + 0.04);
    const c = reader.cs(); if (c !== null) acks.g = c;
    const evs = advance(s, DTF, (i) => (i === 0 ? (r ? { g: r } : {}) : { g: { sx: 0, sy: 0 } }));
    for (const e of evs) {
      if (SNAP_EVENTS.includes(e.type)) { evBuf.push(e); evSeq++; }
      if (e.type === 'hit' && e.kind === 'dump' && e.pid === pid) hostDumps++;
    }
    if (evBuf.length > 10) evBuf.splice(0, evBuf.length - 10);
    if (now - sentAt >= 1 / 15) { sentAt = now; toGuest.push({ at: now + oneWay, snap: JSON.parse(JSON.stringify(encodeSnap(s.state, acks, evBuf, evSeq))) }); }
  }
  console.log(`online: offered ${offered}, host dumps by guest ${hostDumps}, mirror frames committed ${mirrorDump}, mirror frames in dump pose ${mirrorAnim}`);
  assert.ok(offered > 0);
  assert.ok(hostDumps >= 1, 'host played the guest\'s dump');
  assert.ok(mirrorDump > 0, 'mirror knew the setter was going up');
  assert.ok(mirrorAnim > 0, 'mirror showed the dump pose');
});
