// Host session <-> guest mirror over a fake presence channel with latency.
// The guest is a scripted "perfect" player who presses on time on THEIR screen.
import { createSession, advance, setLag } from '../js/game/session.js';
import { timingFor, setCallOptions } from '../js/sim/match.js';
import { timeToHeightDown, ballAt, sideSign, hyp } from '../js/sim/core.js';
import { PRESET_TEAMS, validateTeam } from '../js/data/teams.js';
import { encodeSnap, createMirror, applySnap, extrapolate, makeInputSender, makeInputReader, packTeam, unpackTeam, SNAP_EVENTS } from '../js/net/net.js';

const oneWay = +(process.argv[2] ?? 0.08);
const pos = process.argv[3] ?? 'L';
const move = (process.argv[4] ?? 'move') !== 'still';   // the guest runs to its ball (needed now that auto-move is off)
const t0 = validateTeam(PRESET_TEAMS[0]), t1 = validateTeam(PRESET_TEAMS[1]);
// team packing round trip
const rt = unpackTeam(JSON.parse(JSON.stringify(packTeam(t0))));
if (JSON.stringify(rt.roster) !== JSON.stringify(t0.roster)) throw new Error('team pack mismatch');
console.log('packed team bytes', JSON.stringify(packTeam(t0)).length);

const beach = process.argv.includes('beach'); // node tests/netsync.test.mjs 0.08 OH beach
const cfg = { bestOf: 1, points: 15, lastPoints: 15, difficulty: 'normal', beach, bigCourt: process.argv.includes('big') };
const s = createSession({ teams: [t0, t1], cfg, seed: 77, humans: [{ hid: 'g', name: 'G', team: 1, mode: 'lock', pos, remote: true, lag: oneWay + 0.04 }] });
const mirror = createMirror([unpackTeam(packTeam(t0)), unpackTeam(packTeam(t1))], cfg);
const sender = makeInputSender(), reader = makeInputReader();
let now = 0; const DTF = 1 / 60;
const toGuest = [], toHost = [];
let evBuf = [], evSeq = -1, sentAt = -1, acks = {}, maxSnap = 0, snaps = 0;
const labels = {}; let guestEvents = 0;
let pressedFor = '';
// set calls and slow motion
let callFor = '', callsSent = 0, lastCall = null, setsByGuest = 0, setsAsCalled = 0, minTsGuest = 1, minTsHost = 1, slowFrames = 0, callIdx = 0;
for (let f = 0; f < 60 * 60 * 12 && s.state.phase !== 'over'; f++) {
  now += DTF;
  // deliver
  while (toHost.length && toHost[0].at <= now) { reader.take(toHost.shift().pk); }
  while (toGuest.length && toGuest[0].at <= now) {
    const m = toGuest.shift();
    const evs = applySnap(mirror, m.snap, now); guestEvents += evs.length;
    const a = m.snap.ack?.g; if (Number.isFinite(a)) mirror.rtt = mirror.rtt * 0.8 + (now - a) * 0.2;
  }
  // guest: extrapolate, decide, send
  extrapolate(mirror, now);
  const st = mirror.st;
  const pid = Object.entries(st.humans).find(([, h]) => h.hid === 'g')?.[0];
  if (pid !== undefined) {
    const tm = timingFor(st, +pid);
    const n = st.rally.next;
    const key = `${st.score}|${st.rally?.next?.touchNo}|${st.ball.touches}|${st.ball.touchTeam}|${st.phase}`;
    minTsGuest = Math.min(minTsGuest, st.ts ?? 1);
    // a setter in slow motion taps a call (cycling through what the picker offers)
    if (n && n.pid === +pid && n.kind === 'set' && (st.ts ?? 1) < 0.6) {
      const ck = `${st.score}|${st.ball.touches}|${st.ball.touchTeam}|${st.rally.crossed}`;
      const opts = setCallOptions(st, +pid);
      if (callFor !== ck && opts.length) { callFor = ck; lastCall = opts[callIdx++ % opts.length].lane; sender.call(lastCall); callsSent++; }
    }
    if (st.phase === 'serve' && st.serverId === +pid && pressedFor !== key + 'S' && st.phaseT > 0.5) { sender.press('action'); pressedFor = key + 'S'; }
    else if (tm && tm.t !== null && tm.t !== undefined && Math.abs(tm.t) < 0.02 && pressedFor !== key && ((n && n.pid === +pid) || tm.kind === 'serve')) { sender.press('action', -tm.t); pressedFor = key; }
  }
  let sx = 0, sy = 0;
  if (move && pid !== undefined && st.phase === 'rally' && st.rally.next?.pid === +pid && st.rally.next.kind !== 'attack') {
    const me = st.players[+pid], n = st.rally.next, tc = timeToHeightDown(st.ball, n.h);
    const cp = ballAt(st.ball, tc === null ? 0 : Math.max(0, tc));
    const sg = sideSign(me.team), dx = cp.x - me.x, dz = cp.z + sg * 0.25 - me.z, d = hyp(dx, dz);
    if (d > 0.12) { const k = Math.min(1, d * 2) / d; sx = (dx * k) / sg; sy = -(dz * k) / sg; }
  }
  const pk = sender.packet(sx, sy, now); pk.rt = mirror.rtt;
  toHost.push({ at: now + oneWay, pk: JSON.parse(JSON.stringify(pk)) });
  // host
  const r = reader.raw(); const raw = r ? { g: r } : {};
  setLag(s, 'g', mirror.rtt / 2 + 0.04);
  const c = reader.cs(); if (c !== null) acks.g = c;
  const evs = advance(s, DTF, (i) => (i === 0 ? raw : { g: { sx: 0, sy: 0 } }));
  for (const e of evs) {
    if (SNAP_EVENTS.includes(e.type)) { evBuf.push(e); evSeq++; }
    if (e.type === 'timing' && e.pid === +pid) labels[e.label] = (labels[e.label] || 0) + 1;
    if (e.type === 'hit' && e.kind === 'set' && s.state.ball.lastId === +pid) { setsByGuest++; if (lastCall && e.lane === lastCall) setsAsCalled++; lastCall = null; }
  }
  minTsHost = Math.min(minTsHost, s.state.ts ?? 1); if ((s.state.ts ?? 1) < 0.5) slowFrames++;
  if (evBuf.length > 10) evBuf.splice(0, evBuf.length - 10);
  if (now - sentAt >= 1 / 15) {
    sentAt = now;
    const snap = encodeSnap(s.state, acks, evBuf, evSeq);
    const js = JSON.stringify(snap); maxSnap = Math.max(maxSnap, js.length); snaps++;
    toGuest.push({ at: now + oneWay, snap: JSON.parse(js) });
  }
}
console.log('one-way', oneWay, 'pos', pos, 'score', s.state.score, 'sets', s.state.sets, 'phase', s.state.phase);
console.log('timing labels', labels, 'guest events', guestEvents, 'snaps', snaps, 'max snap bytes', maxSnap, 'rtt est', mirror.rtt.toFixed(3));
console.log('guest mirror score', mirror.st.score, 'stats', JSON.stringify(s.state.stats));
console.log('set calls: sent', callsSent, 'guest sets', setsByGuest, 'set as called', setsAsCalled, '| slow motion: min ts host', minTsHost.toFixed(2), 'guest', minTsGuest.toFixed(2), 'slow frames', slowFrames);
if (callsSent && setsAsCalled === 0) { console.error('set calls never honoured'); process.exit(1); }
if (maxSnap > 3800) { console.error('snapshot too big'); process.exit(1); }
