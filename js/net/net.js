// Spikeline Volleyball: online play over the page's room (host-authoritative).
// Everything travels in presence (so any viewer of the page can play, no send rights needed):
// each player's lobby choices and, in a match, their stick and button counters; the host's lobby
// settings and, in a match, snapshots of the game. Everything heard here is untrusted input.
import { createMatch, isPlayId, syncSlots } from '../sim/match.js';
import { G, BALL_R, COURT, clamp } from '../sim/core.js';
import { serveContactH } from '../sim/match.js'; // [jumpserve]
import { validateTeam } from '../data/teams.js';
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ';
export const makeCode = (rng = Math.random) => Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(rng() * CODE_CHARS.length)]).join('');
export const cleanCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
export const roomName = (code) => `vb-${cleanCode(code).toLowerCase()}`;
export const cleanName = (s) => String(s || '').replace(/[^\p{L}\p{N} ._'-]/gu, '').trim().slice(0, 16) || 'Player';

export const SNAP_EVENTS = ['hit', 'floor', 'net', 'whistle', 'point', 'msg', 'timing', 'callout', 'set', 'match'];

let roomPromise = null;
// Resolves the room namespace, or null when online play can't run in this view.
export function getRoom(timeoutMs = 20000) {
  if (roomPromise) return roomPromise;
  roomPromise = new Promise((resolve) => {
    const c = typeof window !== 'undefined' ? window.claude : null;
    // On a normal website (not inside claude.ai) phones connect through a public relay instead: see relayroom.js.
    if (!c || typeof c.use !== 'function') {
      if (typeof window === 'undefined' || typeof WebSocket === 'undefined') { resolve(null); return; }
      import('./relayroom.js').then((m) => resolve(m.createRelayRoomNamespace())).catch(() => resolve(null));
      return;
    }
    let done = false;
    const t = setTimeout(() => { if (!done) { done = true; resolve(null); } }, timeoutMs);
    Promise.resolve(c.use('room')).then((r) => { if (!done) { done = true; clearTimeout(t); resolve(r || null); } })
      .catch(() => { if (!done) { done = true; clearTimeout(t); resolve(null); } });
  });
  return roomPromise;
}

const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;
const KINDS = ['pass', 'dig', 'set', 'free', 'attack', 'leave'];
const ANIM = ['idle', 'ready', 'walk', 'run', 'pass', 'set', 'approach', 'jump', 'spike', 'block', 'toss', 'serve', 'dive', 'celebrate', 'sad', 'bench', 'dump']; // [dump] appended: indices stay stable
const LASTK = ['', 'serve', 'pass', 'dig', 'set', 'free', 'spike', 'tip', 'block', 'dump']; // [dump]

// ---------------------------------------------------------------- snapshots
export function encodeSnap(st, acks = {}, events = [], evSeq = 0) {
  const b = st.ball;
  const rs = st.rally.set, rn = st.rally.next;
  const ev = [];
  for (const e of events.slice(-10)) {
    const o = { ...e };
    for (const k of ['x', 'y', 'z', 'power', 'q']) if (typeof o[k] === 'number') o[k] = r2(o[k]);
    ev.push(o);
  }
  const snap = {
    v: 1, t: r3(st.t), ph: st.phase, pt: r2(st.phaseT), sc: st.score, se: st.sets, sn: st.setNo, sv: st.serving, sid: st.serverId,
    w: st.winner, ss: st.setScores, rot: st.rot,
    b: [r3(b.x), r3(b.y), r3(b.z), r3(b.vx), r3(b.vy), r3(b.vz), b.visible === false ? 0 : 1, b.touchTeam, b.touches, b.lastId, LASTK.indexOf(b.lastKind), b.heldBy ?? -1],
    rs: rs ? [rs.team, rs.hitter, r3(rs.hitAt), r2(rs.hx), r2(rs.hy), r2(rs.hz), rs.jumpAt == null ? null : r3(rs.jumpAt)] : 0,
    rn: rn ? [rn.pid, KINDS.indexOf(rn.kind), rn.team, rn.touchNo, r2(rn.h ?? 0)] : 0,
    p: st.players.map((p) => [r2(p.x), r2(p.z), r2(p.y), r2(p.face), ANIM.indexOf(p.anim), r2(p.animT), r2(p.speed), p.onCourt ? 1 : 0, p.air ? 1 : 0, r2(p.vx), r2(p.vz), r2(p.vy)]),
    hu: Object.entries(st.humans).map(([pid, h]) => [+pid, h.hid, h.lock ? 1 : 0]),
    ack: acks,
    stt: st.stats,
    ev, es: evSeq - ev.length + 1,
    ts: r2(st.ts ?? 1), pl: st.play, rc: st.rally.crossed || 0,   // set slow motion, play calls
    rd: st.rally.dump ? [st.rally.dump.pid, r3(st.rally.dump.hitAt), r2(st.rally.dump.hy)] : 0, // [dump] a setter committed to a second-ball attack
    sv: [st.rally.svJump ? 1 : 0, r2(serveContactH(st)), r2(b.ts || 0)], // [jumpserve] serve type, contact height, ball topspin
  };
  // stay well inside the 4 KiB message limit
  while (JSON.stringify(snap).length > 3500 && snap.ev.length) { snap.ev.shift(); snap.es++; }
  return snap;
}

// A guest's copy of the match, rebuilt from snapshots (same shape the renderer and HUD read).
export function createMirror(teams, cfg) {
  const st = createMatch(teams, cfg, 1);
  st.events = [];
  return { st, last: null, recvAt: 0, rtt: 0.15, hostT: 0, evSeen: -1 };
}

const num = (v, d = 0) => (Number.isFinite(v) ? v : d);
export function applySnap(m, snap, now) {
  if (!snap || snap.v !== 1 || !Array.isArray(snap.p) || !Array.isArray(snap.b)) return [];
  if (m.last && num(snap.t) < m.last.t) return []; // out of order
  const st = m.st;
  st.t = num(snap.t); st.phase = String(snap.ph); st.phaseT = num(snap.pt);
  if (Array.isArray(snap.sc)) st.score = [num(snap.sc[0]), num(snap.sc[1])];
  if (Array.isArray(snap.se)) st.sets = [num(snap.se[0]), num(snap.se[1])];
  st.setNo = num(snap.sn, 1); st.serving = num(snap.sv); st.serverId = num(snap.sid, null); st.winner = num(snap.w, -1);
  if (Array.isArray(snap.ss)) st.setScores = snap.ss.filter(Array.isArray).map((a) => [num(a[0]), num(a[1])]);
  if (Array.isArray(snap.rot)) st.rot = [num(snap.rot[0]), num(snap.rot[1])];
  const b = st.ball, sb = snap.b;
  b.x = num(sb[0]); b.y = num(sb[1]); b.z = num(sb[2]); b.vx = num(sb[3]); b.vy = num(sb[4]); b.vz = num(sb[5]);
  b.visible = sb[6] !== 0; b.touchTeam = num(sb[7], -1); b.touches = num(sb[8]); b.lastId = num(sb[9], -1);
  b.lastKind = LASTK[num(sb[10])] || ''; b.heldBy = num(sb[11], -1) >= 0 ? num(sb[11]) : null;
  st.rally.set = Array.isArray(snap.rs) ? { team: num(snap.rs[0]), hitter: num(snap.rs[1]), hitAt: num(snap.rs[2]), hx: num(snap.rs[3]), hy: num(snap.rs[4]), hz: num(snap.rs[5]), jumpAt: num(snap.rs[6], null) } : null;
  st.rally.dump = Array.isArray(snap.rd) && st.players[num(snap.rd[0], -1)] ? { pid: num(snap.rd[0]), hitAt: num(snap.rd[1]), hy: num(snap.rd[2]) } : null; // [dump]
  if (Array.isArray(snap.sv)) { st.rally.svJump = snap.sv[0] === 1; st.rally.svH = clamp(num(snap.sv[1], 3), 1, 5); b.ts = clamp(num(snap.sv[2]), 0, 20); } else b.ts = 0; // [jumpserve]
  st.rally.next = Array.isArray(snap.rn) ? { pid: num(snap.rn[0], -1), kind: KINDS[num(snap.rn[1])] || 'pass', team: num(snap.rn[2]), touchNo: num(snap.rn[3], 1), h: num(snap.rn[4]) } : null;
  snap.p.slice(0, st.players.length).forEach((a, i) => {
    if (!Array.isArray(a)) return;
    const p = st.players[i];
    p.x = num(a[0]); p.z = num(a[1]); p.y = num(a[2]); p.face = num(a[3]);
    const an = ANIM[num(a[4])] || 'idle';
    if (an !== p.anim || num(a[5]) < p.animT - 0.05) { p.anim = an; }
    p.animT = num(a[5]); p.speed = num(a[6]); p.onCourt = a[7] === 1; p.air = a[8] === 1;
    p.vx = num(a[9]); p.vz = num(a[10]); p.vy = num(a[11]);
  });
  st.humans = {};
  if (Array.isArray(snap.hu)) for (const h of snap.hu) if (Array.isArray(h) && st.players[num(h[0], -1)]) st.humans[num(h[0])] = { hid: String(h[1]), lock: h[2] === 1 };
  if (Array.isArray(snap.stt) && snap.stt.length === 2) st.stats = snap.stt;
  applyPlaySnap(st, snap);
  m.last = { t: st.t, b: { ...b }, p: st.players.map((p) => ({ x: p.x, z: p.z, y: p.y, vx: p.vx, vz: p.vz, vy: p.vy, air: p.air, animT: p.animT })) };
  m.recvAt = now; m.hostT = st.t;
  // events carry sequence numbers so a repeated or skipped snapshot neither replays nor loses them
  const out = [];
  if (Array.isArray(snap.ev)) {
    const es = num(snap.es, 0);
    snap.ev.forEach((e, i) => {
      const seq = es + i;
      if (seq <= m.evSeen) return;
      m.evSeen = seq;
      if (e && typeof e === 'object' && typeof e.type === 'string') out.push(e);
    });
  }
  return out;
}

// Move the mirror forward from the last snapshot: players by their velocity, the ball along its arc
// and a little ahead (half the round trip), so a guest's presses line up with the host's ball.
export function extrapolate(m, now) {
  if (!m.last) return;
  const st = m.st;
  const ts = tsOf(m);   // host's slow-motion scale: sim seconds per real second
  const dt = Math.min(0.2, Math.max(0, now - m.recvAt)) * ts;
  st.players.forEach((p, i) => {
    const L = m.last.p[i];
    p.x = L.x + L.vx * dt; p.z = L.z + L.vz * dt;
    if (i === st.serverId && ['pre', 'serve', 'toss'].includes(st.phase)) {
      const limit = COURT.halfW - 0.35;
      p.x = clamp(p.x, -limit, limit);
    }
    if (L.air) { p.y = Math.max(0, L.y + L.vy * dt - 0.5 * G * dt * dt); }
    p.animT = L.animT + dt;
  });
  const b = st.ball, L = m.last.b;
  if (b.heldBy !== null && b.heldBy !== undefined) return;
  const live = st.phase === 'rally' || st.phase === 'toss' || st.phase === 'dead';
  const tb = live ? Math.min(0.32, dt + (m.rtt / 2) * ts) : 0;
  st.t = m.last.t + tb;
  b.x = L.x + L.vx * tb; b.z = L.z + L.vz * tb;
  const g = G + (L.ts || 0); // [jumpserve] topspin
  b.y = L.y + L.vy * tb - 0.5 * g * tb * tb;
  b.vy = L.vy - g * tb;
  if (b.y < BALL_R) { b.y = BALL_R; }
}

// Play calls and set slow motion from a snapshot.
function applyPlaySnap(st, snap) {
  st.ts = Math.max(0.05, Math.min(1, num(snap.ts, 1)));
  if (Array.isArray(snap.pl)) st.play = [0, 1].map((i) => (isPlayId(snap.pl[i]) ? snap.pl[i] : 'base'));
  st.rally.crossed = num(snap.rc, 0);
  try { syncSlots(st); } catch { /* ignore */ }
}
const tsOf = (m) => Math.max(0.05, Math.min(1, num(m.st.ts, 1)));

// ---------------------------------------------------------------- guest input
// Guests send absolute state with running counters for presses, so a dropped message loses nothing.
export function makeInputSender() {
  const c = { a: 0, j: 0, s: 0, l: 0, err: undefined, seq: 0 };
  const calls = { pl: null, c: null, dive: null };
  let svt = null; // [jumpserve] absolute Float / Jump choice
  return {
    serveType(t) { svt = t === 'jump' ? 1 : t === 'float' ? 0 : null; }, // [jumpserve]
    press(kind, err, sx, sy) {
      if (kind === 'action') { c.a++; c.err = err; c.aim = Number.isFinite(sx) && Number.isFinite(sy) ? [r2(sx), r2(sy)] : null; }
      else if (kind === 'jump') { c.j++; c.je = err; } // [dump] a jump press can be a timed dump tip
      else if (kind === 'dive') calls.dive = [(calls.dive?.[0] || 0) + 1, r2(sx ?? 0), r2(sy ?? 0)];
      else if (kind === 'switch') c.s++;
      else if (kind === 'lock') c.l++;
    },
    play(id) { calls.pl = [(calls.pl?.[0] || 0) + 1, String(id).slice(0, 8)]; },
    call(lane) { calls.c = [(calls.c?.[0] || 0) + 1, String(lane).slice(0, 4)]; },
    packet(sx, sy, cs) {
      c.seq++;
      const pk = { k: c.seq, sx: r2(sx), sy: r2(sy), a: c.a, j: c.j, s: c.s, l: c.l, e: c.err === undefined ? null : r3(c.err), cs: r3(cs) };
      if (c.aim) pk.aim = c.aim;
      if (Number.isFinite(c.je)) pk.je = r3(c.je); // [dump]
      if (calls.pl) pk.pl = calls.pl;
      if (calls.c) pk.c = calls.c;
      if (calls.dive) pk.dive = calls.dive;
      if (svt !== null) pk.sv = svt; // [jumpserve]
      return pk;
    },
  };
}
// Host side: turn a guest's latest packet into one step's raw input (edges fire once).
export function makeInputReader() {
  let seen = null, latest = null;
  const callSeen = { pl: 0, c: 0, dive: 0 };
  return {
    take(pk) { if (pk && typeof pk === 'object' && (!latest || num(pk.k) > num(latest.k))) latest = pk; },
    raw() {
      if (!latest) return null;
      const L = latest;
      const sx = Math.max(-1, Math.min(1, num(L.sx))), sy = Math.max(-1, Math.min(1, num(L.sy)));
      const out = { sx, sy };
      if (!seen) seen = { a: num(L.a), j: num(L.j), s: num(L.s), l: num(L.l) };
      if (num(L.a) > seen.a) {
        out.action = true;
        if (Number.isFinite(L.e)) out.err = Math.max(-1, Math.min(1, L.e));
        if (Array.isArray(L.aim)) {
          out.actionSx = Math.max(-1, Math.min(1, num(L.aim[0])));
          out.actionSy = Math.max(-1, Math.min(1, num(L.aim[1])));
        }
      }
      if (num(L.j) > seen.j) { out.jump = true; if (Number.isFinite(L.je)) out.jumpErr = Math.max(-1, Math.min(1, L.je)); } // [dump]
      if (num(L.s) > seen.s) out.switch = true;
      if (num(L.l) > seen.l) out.lock = true;
      seen = { a: num(L.a), j: num(L.j), s: num(L.s), l: num(L.l) };
      readCalls(L, out, callSeen);
      if (L.sv === 1 || L.sv === 0) out.svt = L.sv === 1 ? 'jump' : 'float'; // [jumpserve]
      if (Array.isArray(L.dive) && num(L.dive[0]) > callSeen.dive) {
        callSeen.dive = L.dive[0];
        out.dive = true;
        out.diveSx = clamp(num(L.dive[1]), -1, 1);
        out.diveSy = clamp(num(L.dive[2]), -1, 1);
      }
      return out;
    },
    cs() { return latest ? num(latest.cs) : null; },
  };
}

// A guest's play call (pl) and set call (c) fire once each time their counter goes up.
function readCalls(L, out, seen) {
  for (const [k, f] of [['pl', 'play'], ['c', 'call']]) {
    const v = L[k];
    if (!Array.isArray(v) || num(v[0]) <= seen[k]) continue;
    seen[k] = num(v[0]);
    if (typeof v[1] === 'string' && v[1].length <= 8) out[f] = v[1];
  }
}

// ---------------------------------------------------------------- team payload
// Compact team (about 900 bytes) so two fit in the host's lobby presence.
export function packTeam(t) {
  return [t.id, t.name, t.abbr, t.colors.primary, t.colors.secondary, t.colors.accent, t.colors.number, t.colors.shorts, t.style, t.liberoColor,
    t.roster.map((p) => [p.name, p.num, p.look.skin, p.look.hair, p.look.hairColor, p.look.height, p.look.headband, p.look.sleeves, p.look.kneepads,
      ...['serve', 'pass', 'set', 'attack', 'block', 'jump', 'speed'].map((k) => p.ratings[k])]), t.division === 'girls' ? 1 : 0];
}
export function unpackTeam(a) {
  if (!Array.isArray(a) || !Array.isArray(a[10])) return null;
  const pos = ['S', 'OH', 'MB', 'OPP', 'OH', 'MB', 'L'];
  return validateTeam({
    id: String(a[0] || 'net'), name: a[1], abbr: a[2], division: a[11] === 1 ? 'girls' : 'boys',
    colors: { primary: a[3], secondary: a[4], accent: a[5], number: a[6], shorts: a[7] }, style: a[8], liberoColor: a[9],
    roster: pos.map((ps, i) => {
      const r = Array.isArray(a[10][i]) ? a[10][i] : [];
      const ratings = {};
      ['serve', 'pass', 'set', 'attack', 'block', 'jump', 'speed'].forEach((k, j) => { ratings[k] = r[9 + j]; });
      return { name: r[0], num: r[1], pos: ps, look: { skin: r[2], hair: r[3], hairColor: r[4], height: r[5], headband: r[6], sleeves: r[7], kneepads: r[8] }, ratings };
    }),
  });
}
