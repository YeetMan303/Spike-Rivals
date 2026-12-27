// Spikeline career: fast rating-driven match simulation (point by point) with per-player stat lines.
// Used for every match the user does not play in 3D and for "Simulate". Full length: best of 5 to 25, fifth to 15.
import { rnd, noise, clamp, P, T } from './state.js';
import { SLOTS } from './league.js';

// K scales how much rating gaps matter per contact (calibrated: ~70% wins for a 5 OVR gap over best of 5).
const K = 0.45;
const SERVE_ORDER = ['S', 'OH1', 'MB1', 'OPP', 'OH2', 'MB2'];

function effRatings(c, p, team, ctx) {
  const r = p.ratings;
  let mod = 1 + p.form * 0.035;
  if (p.energy < 70) mod -= (70 - p.energy) * 0.0012;
  if (ctx.big && p.traits.includes('clutch')) mod += 0.035;
  if (ctx.big && p.traits.includes('hothead')) mod += (rnd(c) - 0.5) * 0.06;
  if (p.injury) mod -= 0.12;
  const out = {};
  for (const k in r) out[k] = clamp(r[k] * mod, 1, 10.5);
  if (team.jumpBoost) out.jump = clamp(out.jump + team.jumpBoost, 1, 10.5);
  return out;
}

function teamCtx(c, team, ctx, home) {
  const s = {};
  const ids = {};
  for (const slot of SLOTS) {
    let p = P(c, team.lineup[slot]);
    if (!p) p = null;
    ids[slot] = p ? p.id : null;
    s[slot] = p ? effRatings(c, p, team, ctx) : { serve: 3, pass: 3, set: 3, attack: 3, block: 3, jump: 3, speed: 3 };
    s[slot].trait = p ? p.traits : [];
  }
  const chem = ((team.chemistry ?? 55) - 55) / 45;
  const edge = (home ? 0.25 : 0) + chem * 0.3 + (ctx.underdogBoost || 0);
  const recv = s.L.pass * 0.44 + s.OH1.pass * 0.28 + s.OH2.pass * 0.28;
  const front = (x) => x.block * 0.72 + x.jump * 0.28;
  const block = front(s.MB1) * 0.32 + front(s.MB2) * 0.32 + front(s.OPP) * 0.36;
  const dig = s.L.pass * 0.4 + s.L.speed * 0.15 + (s.OH1.pass + s.OH2.pass) * 0.15 + (s.OH1.speed + s.OH2.speed) * 0.075;
  return { team, ids, s, recv: recv + edge, block: block + edge * 0.5, dig: dig + edge * 0.5, set: s.S.set + edge, edge, rot: 0,
    general: s.S.trait.includes('general') ? 0.04 : 0, ice: ctx.big };
}

const ATTACKERS = ['OH1', 'OH2', 'OPP', 'MB1', 'MB2'];
function pickAttacker(c, A, sq) {
  const w = {
    OH1: 0.27 * (A.s.OH1.attack / 7), OH2: 0.25 * (A.s.OH2.attack / 7), OPP: 0.27 * (A.s.OPP.attack / 7),
    MB1: 0.11 * (sq > 0.58 ? 1.45 : 0.55), MB2: 0.1 * (sq > 0.58 ? 1.45 : 0.55),
  };
  let tot = 0; for (const k of ATTACKERS) tot += w[k];
  let x = rnd(c) * tot;
  for (const k of ATTACKERS) { x -= w[k]; if (x <= 0) return k; }
  return 'OH1';
}

function pickDigger(c) {
  const x = rnd(c);
  return x < 0.42 ? 'L' : x < 0.6 ? 'OH1' : x < 0.77 ? 'OH2' : x < 0.87 ? 'S' : x < 0.95 ? 'OPP' : 'MB1';
}
function pickBlocker(c) { const x = rnd(c); return x < 0.38 ? 'MB1' : x < 0.72 ? 'MB2' : x < 0.9 ? 'OPP' : 'OH1'; }

function credit(lines, id, k, n = 1) {
  if (!id) return;
  const l = lines[id] || (lines[id] = { kills: 0, aces: 0, blocks: 0, digs: 0, assists: 0, errors: 0, points: 0 });
  l[k] += n;
  if (k === 'kills' || k === 'aces' || k === 'blocks') l.points += n;
}

/** One rally. Returns 0 if X (serving) wins it, 1 if Y wins. */
function rally(c, X, Y, lines, ts) {
  const sk = SERVE_ORDER[X.rot % 6];
  const sv = X.s[sk].serve + X.edge + (X.ice && X.s[sk].trait.includes('icevein') ? 0.4 : 0);
  let pErr = clamp(0.115 - (sv - 5) * 0.012 * K, 0.035, 0.17);
  let pAce = clamp(0.055 + (sv - Y.recv) * 0.018 * K, 0.01, 0.16);
  // [jumpserve] good servers and jumpers often go for a jump topspin serve: more aces, more errors, a worse pass
  const srv = X.s[sk];
  const jump = rnd(c) < clamp(0.3 + (srv.serve - 6) * 0.12 + (srv.jump - 6) * 0.04, 0.02, 0.8);
  if (jump) { pErr = clamp(pErr * 1.6 + 0.015, 0.05, 0.3); pAce = clamp(pAce * 1.8 + 0.012 + Math.max(0, sv - 6) * 0.006, 0.02, 0.26); }
  let x = rnd(c);
  if (x < pErr) { credit(lines, X.ids[sk], 'errors'); ts[X.side].errors++; return 1; }
  if (x < pErr + pAce) { credit(lines, X.ids[sk], 'aces'); ts[X.side].aces++; return 0; }
  let q = clamp(0.55 + (Y.recv - sv) * 0.07 * K + noise(c, 0.12) - (jump ? 0.05 : 0), 0.1, 0.95); // [jumpserve] jump: -0.05
  let att = Y, def = X;
  for (let i = 0; i < 14; i++) {
    const sq = clamp(0.55 * q + 0.45 * (0.6 + (att.set / 10 - 0.6) * K) + att.general, 0.05, 1);
    // [dump] a front-row setter (rotations 4-6) with a good attack sometimes dumps or swings on two: a surprise, credited as their kill
    const sb = att.rot % 6 >= 3 && sq > 0.55 && att.s.S.attack >= 4.5 && rnd(c) < clamp(0.05 + (att.s.S.attack - 5) * 0.02, 0.02, 0.12);
    const ak = sb ? 'S' : pickAttacker(c, att, sq);
    const ar = att.s[ak];
    const a = 0.65 * ar.attack + 0.35 * ar.jump + (sq - 0.6) * 4 * K + att.edge + (sb ? 1.2 : 0);
    const b = def.block;
    let pKill = clamp(0.37 + 0.045 * K * (a - b) + 0.15 * (sq - 0.6), 0.12, 0.74) * (1 - (def.dig - 6) * 0.03 * K);
    const pStuff = clamp(0.075 + 0.022 * K * (b - a), 0.02, 0.2);
    const pE = clamp(0.085 - 0.009 * K * (ar.attack - 6), 0.035, 0.15);
    x = rnd(c);
    if (x < pKill) {
      credit(lines, att.ids[ak], 'kills'); ts[att.side].kills++;
      if (ak !== 'S') credit(lines, att.ids.S, 'assists');
      return att === X ? 0 : 1;
    }
    if (x < pKill + pStuff) {
      credit(lines, def.ids[pickBlocker(c)], 'blocks'); ts[def.side].blocks++;
      return def === X ? 0 : 1;
    }
    if (x < pKill + pStuff + pE) { credit(lines, att.ids[ak], 'errors'); ts[att.side].errors++; return def === X ? 0 : 1; }
    const dk = pickDigger(c);
    credit(lines, def.ids[dk], 'digs'); ts[def.side].digs++;
    q = clamp(0.3 + (def.dig - 5) * 0.05 * K + noise(c, 0.1), 0.08, 0.8);
    const t = att; att = def; def = t;
  }
  return rnd(c) < 0.5 ? 0 : 1;
}

/**
 * Simulate a match between two league teams. ctx: { stage, big (playoffs/final), bestOf (5), points (25), last (15) }.
 * Returns { homeId, awayId, sets:[h,a], setScores:[[h,a]...], winnerId, lines:{pid:line}, teamStats:[h,a] }.
 */
export function simMatch(c, homeId, awayId, ctx = {}) {
  const home = T(c, homeId), away = T(c, awayId);
  const H = teamCtx(c, home, ctx, true), A = teamCtx(c, away, ctx, false);
  H.side = 0; A.side = 1;
  const bestOf = ctx.bestOf || 5, need = Math.ceil(bestOf / 2);
  const lines = {};
  const ts = [{ kills: 0, aces: 0, blocks: 0, errors: 0, digs: 0 }, { kills: 0, aces: 0, blocks: 0, errors: 0, digs: 0 }];
  const st = ctx.start || null;   // continue a match: { sets:[h,a], score:[h,a], setScores:[[h,a],...] }
  const sets = st ? [st.sets[0] | 0, st.sets[1] | 0] : [0, 0], setScores = st ? st.setScores.map((x) => [x[0] | 0, x[1] | 0]) : [];
  let serving = rnd(c) < 0.5 ? 0 : 1;
  const T2 = [H, A];
  let first = st ? [st.score[0] | 0, st.score[1] | 0] : null;
  while (sets[0] < need && sets[1] < need) {
    const target = sets[0] + sets[1] === bestOf - 1 && bestOf > 1 ? (ctx.last || 15) : (ctx.points || 25);
    const sc = first || [0, 0];
    first = null;
    let guard = 0;
    while (guard++ < 200) {
      const X = T2[serving], Y = T2[1 - serving];
      const w = rally(c, X, Y, lines, ts);
      const winner = w === 0 ? serving : 1 - serving;
      sc[winner]++;
      if (winner !== serving) { T2[winner].rot++; serving = winner; }
      if ((sc[0] >= target || sc[1] >= target) && Math.abs(sc[0] - sc[1]) >= 2) break;
    }
    const sw = sc[0] > sc[1] ? 0 : 1;
    sets[sw]++;
    setScores.push(sc);
    serving = 1 - serving;
  }
  return { homeId, awayId, sets, setScores, winnerId: sets[0] > sets[1] ? homeId : awayId, lines, teamStats: ts,
    starters: [Object.values(H.ids).filter(Boolean), Object.values(A.ids).filter(Boolean)] };
}

/** Preview: who would win (does not record anything; uses a throwaway copy of the rng). */
export function previewMatch(c, homeId, awayId) {
  const saved = c.rng;
  const r = simMatch(c, homeId, awayId, {});
  c.rng = saved;
  return { winnerId: r.winnerId, sets: r.sets, setScores: r.setScores };
}
