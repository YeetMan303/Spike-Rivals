// Spikeline Volleyball: a match session. Owns the sim state, decides which player each human
// controls (player lock or full team with auto-switch, manual switch and lock) and turns stick and
// button input into sim inputs. DOM-free so it runs on the multiplayer host and in Node tests.
import { createMatch, stepMatch, makeRng, lineup, slowMoTarget } from '../sim/match.js';
import { DT, toLocal, sideSign, hyp } from '../sim/core.js';

export const POSITIONS = [
  { key: 'S', ri: 0, name: 'Setter', short: 'SET' },
  { key: 'OH', ri: 1, name: 'Outside hitter', short: 'OH' },
  { key: 'MB', ri: 2, name: 'Middle blocker', short: 'MB' },
  { key: 'OPP', ri: 3, name: 'Opposite hitter', short: 'OPP' },
  { key: 'L', ri: 6, name: 'Libero (passer)', short: 'LIB' },
];
export const positionRi = (key) => (POSITIONS.find((p) => p.key === key) || POSITIONS[0]).ri;

// humans: [{ hid, name, team: 0|1, mode: 'team'|'lock', pos: 'S'|'OH'|'MB'|'OPP'|'L' }]
export function createSession({ teams, cfg = {}, seed = (Date.now() & 0xffffff), humans = [] }) {
  const state = createMatch(teams, cfg, seed);
  const rng = makeRng(seed ^ 0x9e3779b9);
  const ctl = {};
  for (const h of humans) {
    ctl[h.hid] = {
      hid: h.hid, name: h.name || 'Player', team: h.team, mode: h.mode, pos: h.pos || 'OH',
      pid: h.mode === 'lock' ? h.team * 7 + positionRi(h.pos) : h.team * 7 + 6,
      locked: false, manual: false, manualKey: '', lastNextKey: '', remote: !!h.remote, lag: h.lag ?? 0.15,
    };
  }
  // beach 2v2: only the pair plays (roster 0 = player 1, roster 1 = player 2); other locks map to player 2
  if (state.cfg.beach) for (const c of Object.values(ctl)) if (c.mode === 'lock' && c.pid % 7 > 1) c.pid = c.team * 7 + 1;
  const s = { state, rng, ctl, humans, acc: 0, frameEvents: [] };
  assignControl(s);
  return s;
}

const nextKey = (state) => {
  const n = state.rally.next;
  return n ? `${n.pid}:${n.touchNo}:${n.kind}:${state.rally.n}:${state.ball.touches}:${state.ball.touchTeam}` : '';
};

// Pick the player a full-team human should be on right now.
function autoPick(state, c, claimed) {
  const team = c.team;
  const ok = (pid) => pid >= 0 && state.players[pid]?.onCourt && state.players[pid].team === team && !claimed.has(pid);
  const ph = state.phase;
  if ((ph === 'pre' || ph === 'serve' || ph === 'toss') && state.serving === team && ok(state.serverId)) return state.serverId;
  const n = state.rally.next;
  if (ph === 'rally' && n && n.team === team && n.pid >= 0 && ok(n.pid)) return n.pid;
  const set = state.rally.set;
  if (ph === 'rally' && set && set.team === team && ok(set.hitter)) return set.hitter;
  // defending an attack: take the front-row blocker nearest the hitter
  if (ph === 'rally' && set && set.team !== team) {
    let best = -1, bd = 1e9;
    for (const p of state.players) {
      if (!ok(p.id)) continue;
      if (toLocal(team, p.x, p.z).lz > 2.2) continue;
      const d = Math.abs(p.x - set.hx);
      if (d < bd) { bd = d; best = p.id; }
    }
    if (best >= 0) return best;
  }
  // receiving serve: the libero, else whoever is in back right
  if ((ph === 'pre' || ph === 'serve' || ph === 'toss') && state.serving !== team) {
    if (ok(team * 7 + 6)) return team * 7 + 6;
  }
  return ok(c.pid) ? c.pid : firstOnCourt(state, team, claimed);
}

function firstOnCourt(state, team, claimed) {
  for (const ri of lineup(state, team)) { const pid = team * 7 + ri; if (!claimed.has(pid)) return pid; }
  return team * 7;
}

// Decide which pid each human controls and publish it to the sim (state.humans).
export function assignControl(s) {
  const { state, ctl } = s;
  const claimed = new Set();
  // locked-position humans first: they own their player
  for (const c of Object.values(ctl)) if (c.mode === 'lock') claimed.add(c.pid);
  for (const c of Object.values(ctl)) {
    if (c.mode !== 'team') continue;
    const others = new Set([...claimed]);
    const nk = nextKey(state);
    if (c.manual && nk !== c.manualKey) c.manual = false; // a manual switch lasts until the ball moves on
    let pid = c.pid;
    const cur = state.players[pid];
    const curOk = cur && cur.onCourt && cur.team === c.team && !others.has(pid);
    if (c.locked && curOk) { /* stay */ }
    else if (c.manual && curOk) { /* stay */ }
    else pid = autoPick(state, c, others);
    if (pid !== c.pid) { const old = state.players[c.pid]; if (old) old.stick = { mx: 0, mz: 0 }; c.pid = pid; }
    claimed.add(pid);
  }
  const humans = {};
  for (const c of Object.values(ctl)) {
    const h = { hid: c.hid, lock: c.mode === 'lock' || c.locked };
    if (c.remote) { h.remote = true; h.lag = c.lag; }
    humans[c.pid] = h;
  }
  state.humans = humans;
}

// Manual switch: next teammate on court, nearest the ball first.
export function switchPlayer(s, hid) {
  const c = s.ctl[hid]; if (!c || c.mode !== 'team') return;
  const { state } = s;
  const taken = new Set(Object.values(s.ctl).filter((o) => o.hid !== hid).map((o) => o.pid));
  const b = state.ball;
  const list = state.players.filter((p) => p.team === c.team && p.onCourt && !taken.has(p.id))
    .sort((a, b2) => hyp(a.x - b.x, a.z - b.z) - hyp(b2.x - b.x, b2.z - b.z));
  if (!list.length) return;
  const i = list.findIndex((p) => p.id === c.pid);
  const next = list[(i + 1) % list.length];
  const old = state.players[c.pid]; if (old) old.stick = { mx: 0, mz: 0 };
  c.pid = next.id; c.manual = true; c.manualKey = nextKey(state);
  assignControl(s);
}

export function toggleLock(s, hid) {
  const c = s.ctl[hid]; if (!c || c.mode !== 'team') return false;
  c.locked = !c.locked; if (!c.locked) c.manual = false;
  assignControl(s);
  return c.locked;
}

// raw: { sx, sy (stick, sy>0 = toward the net), action, jump, err? } per hid.
export function toSimInputs(s, raw) {
  const out = {};
  for (const [hid, r] of Object.entries(raw)) {
    const c = s.ctl[hid]; if (!c || !r) continue;
    const sg = sideSign(c.team);
    out[c.pid] = { mx: sg * (r.sx || 0), mz: -sg * (r.sy || 0), sx: r.sx || 0, sy: r.sy || 0, action: !!r.action, jump: !!r.jump, err: r.err };
    if (r.play) out[c.pid].play = r.play;
    if (r.dive) {
      out[c.pid].dive = true;
      out[c.pid].diveX = sg * (r.diveSx ?? r.sx ?? 0);
      out[c.pid].diveZ = -sg * (r.diveSy ?? r.sy ?? 0);
    }
    if (r.action) {
      out[c.pid].actionSx = r.actionSx ?? r.sx;
      out[c.pid].actionSy = r.actionSy ?? r.sy;
    }
    if (r.call) out[c.pid].call = r.call;
    if (r.jump && Number.isFinite(r.jumpErr)) out[c.pid].jumpErr = r.jumpErr; // [dump] a guest's timed dump tip
    if (r.svt === 'jump' || r.svt === 'float') out[c.pid].svt = r.svt; // [jumpserve] Float / Jump serve choice
  }
  return out;
}

// Advance by one fixed step. Edge inputs (action/jump/switch/lock) are applied once.
export function stepSession(s, raw = {}) {
  for (const [hid, r] of Object.entries(raw)) {
    if (r?.switch) switchPlayer(s, hid);
    if (r?.lock) toggleLock(s, hid);
  }
  assignControl(s);
  stepMatch(s.state, toSimInputs(s, raw), s.rng, DT);
  if (s.state.events.length) s.frameEvents.push(...s.state.events);
  assignControl(s);
  return s.state;
}

// Run as many fixed steps as real time allows. getRaw(stepIndex) returns that step's raw input;
// button presses (edges) go to the first step, and are kept for the next call if no step ran this time.
export function advance(s, dt, getRaw) {
  dt *= slowMoScale(s, dt);
  s.acc = Math.min(s.acc + dt, 0.25);
  s.frameEvents = [];
  const first = mergeEdges(s.heldEdges, getRaw(0));
  s.heldEdges = null;
  if (s.acc < DT) { s.heldEdges = first; return s.frameEvents; }
  let i = 0;
  while (s.acc >= DT) { stepSession(s, i === 0 ? first : getRaw(i)); i++; s.acc -= DT; }
  return s.frameEvents;
}
const EDGES = ['action', 'jump', 'dive', 'switch', 'lock'];
const CALLS = ['play', 'call'];   // play call and set call: values sent once, like edges

// Ease into the last half-second of the pass and recover in 0.15 s.
// Cap the choice at two real seconds. Guests receive the host's scale.
export function slowMoScale(s, realDt) {
  const st = s.state;
  let tgt = slowMoTarget(st);
  if (tgt < 1) {
    s.slowReal = (s.slowReal || 0) + realDt;
    if (s.slowReal > 2) tgt = 1;
  } else s.slowReal = 0;
  const cur = s.ts ?? 1;
  const ts = tgt < cur ? Math.max(tgt, cur - realDt * 12) : Math.min(tgt, cur + realDt * 5);
  s.ts = ts; st.ts = ts;
  return ts;
}
function mergeEdges(held, raw) {
  if (!held) return raw || {};
  const out = { ...(raw || {}) };
  for (const [hid, h] of Object.entries(held)) {
    const r = { ...(out[hid] || { sx: h.sx, sy: h.sy }) };
    if (h.dive && !r.dive) {
      r.diveSx = h.diveSx ?? h.sx;
      r.diveSy = h.diveSy ?? h.sy;
    }
    if (h.action && !r.action) {
      r.actionSx = h.actionSx ?? h.sx;
      r.actionSy = h.actionSy ?? h.sy;
    }
    for (const k of EDGES) if (h[k]) { r[k] = true; if (k === 'action' && h.err !== undefined && r.err === undefined) r.err = h.err; }
    if (h.jump && h.jumpErr !== undefined && r.jumpErr === undefined) r.jumpErr = h.jumpErr; // [dump]
    for (const k of CALLS) if (h[k] && !r[k]) r[k] = h[k];
    out[hid] = r;
  }
  return out;
}

// A player left: their player goes back to the bots.
export function removeHuman(s, hid) { delete s.ctl[hid]; assignControl(s); }

// Multiplayer host: how far behind a guest sees the ball (half their round trip), in seconds.
export function setLag(s, hid, lag) { const c = s.ctl[hid]; if (c) c.lag = Math.max(0.03, Math.min(0.4, lag)); }

export function controlledPid(s, hid) { return s.ctl[hid]?.pid ?? -1; }
export { DT };
