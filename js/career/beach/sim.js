// Spikeline career, SAND TOUR: fast 2v2 match simulation (rally by rally) with per-player stat lines.
// Same rating model as the indoor quick sim (js/career/quicksim.js), shaped for the pair game: the passer attacks,
// the partner sets, one blocker at the net and one defender behind. Conditions (wind, heat, sand) and pair
// chemistry change the odds. Full length: best of 3 to 21, third set to 15, win by 2.
import { rnd, noise, clamp } from '../state.js';
import { SP, PR } from './model.js';

const K = 0.66;               // how much rating gaps matter per contact (calibrated in tests: ~70% for a 5 OVR gap)

/** Effective ratings for a match: form, energy, injury, conditions, clutch. */
export function effRatings(c, p, ctx = {}) {
  const r = p.ratings;
  let mod = 1 + (p.form || 0) * 0.035;
  if (p.energy < 70) mod -= (70 - p.energy) * 0.0016;
  if (ctx.big && p.traits.includes('clutch')) mod += 0.035;
  if (ctx.big && p.traits.includes('hothead')) mod += (rnd(c) - 0.5) * 0.06;
  if (p.injury) mod -= 0.12;
  const out = {};
  for (const k in r) out[k] = clamp(r[k] * mod, 1, 10.5);
  if (ctx.sand === 'deep') { out.jump = clamp(out.jump - 0.35, 1, 10.5); out.speed = clamp(out.speed - 0.25, 1, 10.5); }
  if (ctx.sand === 'firm') { out.jump = clamp(out.jump + 0.15, 1, 10.5); }
  return out;
}

/** Wind trouble for one player 0..~1.2 (wind level 0..3, Wind Reader trait, the user's coach). */
export function windTrouble(c, p, wind) {
  let w = (wind || 0) / 3;
  if (p.traits.includes('windreader')) w *= 0.4;
  if (p.user) { const t = c.user.items?.coach || 0; w *= t >= 3 ? 0.65 : t >= 2 ? 0.8 : 1; }
  return w;
}

function side(c, pr, ctx) {
  const A = SP(c, pr.a), B = SP(c, pr.b);
  const chem = ((pr.chemistry ?? 50) - 50) / 50;
  const edge = chem * 0.35 + (ctx.edge?.[pr.id] || 0);
  const mk = (p) => ({ id: p.id, r: effRatings(c, p, ctx), wt: windTrouble(c, p, ctx.wind), traits: p.traits });
  return { pr, d: mk(A), b: mk(B), edge, srv: 0 };
}

function credit(lines, id, k, n = 1) {
  if (!id) return;
  const l = lines[id] || (lines[id] = { kills: 0, aces: 0, blocks: 0, digs: 0, assists: 0, errors: 0, points: 0 });
  l[k] += n;
  if (k === 'kills' || k === 'aces' || k === 'blocks') l.points += n;
}

/** One rally. X serves. Returns 0 if X wins it, 1 if Y wins. */
function rally(c, X, Y, lines, ts, ctx) {
  const server = X.srv % 2 === 0 ? X.d : X.b;
  const wind = (ctx.wind || 0) / 3;
  const sv = server.r.serve + X.edge + (ctx.big && server.traits.includes('clutch') ? 0.25 : 0);
  // servers pick on the weaker passer most of the time
  const weak = Y.d.r.pass + Y.d.r.speed * 0.2 <= Y.b.r.pass + Y.b.r.speed * 0.2 ? Y.d : Y.b;
  const recvP = rnd(c) < 0.62 ? weak : (weak === Y.d ? Y.b : Y.d);
  const recv = recvP.r.pass + Y.edge - recvP.wt * 0.8;
  const pErr = clamp(0.085 - (sv - 5) * 0.011 * K + server.wt * 0.035 * (server.traits.includes('windreader') ? 0.3 : 1), 0.03, 0.2);
  let x = rnd(c);
  if (x < pErr) { credit(lines, server.id, 'errors'); ts[X.side].errors++; return 1; }
  const pAce = clamp(0.05 + (sv - recv) * 0.016 * K + wind * 0.025, 0.01, 0.17);
  if (x < pErr + pAce) { credit(lines, server.id, 'aces'); ts[X.side].aces++; return 0; }
  let q = clamp(0.56 + (recv - sv) * 0.07 * K + noise(c, 0.12), 0.1, 0.95);
  let att = Y, def = X, hitter = recvP;
  for (let i = 0; i < 18; i++) {
    const setter = hitter === att.d ? att.b : att.d;
    const sq = clamp(0.55 * q + 0.45 * (0.6 + (setter.r.set / 10 - 0.6) * K) - setter.wt * 0.05, 0.05, 1);
    const a = 0.6 * hitter.r.attack + 0.4 * hitter.r.jump + (sq - 0.6) * 4 * K + att.edge;
    // the blocker is at the net unless they just served (then the defender blocks and the blocker digs)
    const netP = def.b, back = def.d;
    const blk = 0.7 * netP.r.block + 0.3 * netP.r.jump + def.edge * 0.5;
    const dig = 0.55 * back.r.pass + 0.45 * back.r.speed + def.edge * 0.5;
    let pKill = clamp(0.4 + 0.045 * K * (a - (0.55 * blk + 0.45 * dig)) + 0.14 * (sq - 0.6), 0.12, 0.72);
    const pStuff = clamp(0.06 + 0.022 * K * (blk - a), 0.015, 0.18);
    const pE = clamp(0.075 - 0.009 * K * (hitter.r.attack - 6) + hitter.wt * 0.035, 0.03, 0.17);
    x = rnd(c);
    if (x < pKill) {
      credit(lines, hitter.id, 'kills'); ts[att.side].kills++;
      credit(lines, setter.id, 'assists');
      return att === X ? 0 : 1;
    }
    if (x < pKill + pStuff) { credit(lines, netP.id, 'blocks'); ts[def.side].blocks++; return def === X ? 0 : 1; }
    if (x < pKill + pStuff + pE) { credit(lines, hitter.id, 'errors'); ts[att.side].errors++; return def === X ? 0 : 1; }
    // dug: mostly the defender, sometimes the blocker pulls off and digs
    const digger = rnd(c) < 0.8 ? back : netP;
    credit(lines, digger.id, 'digs'); ts[def.side].digs++;
    q = clamp(0.32 + ((0.6 * digger.r.pass + 0.4 * digger.r.speed) - 5) * 0.05 * K - wind * 0.05 + noise(c, 0.1), 0.08, 0.8);
    const t = att; att = def; def = t; hitter = digger;
  }
  return rnd(c) < 0.5 ? 0 : 1;
}

/**
 * Simulate a 2v2 match between pair ids a and b.
 * ctx: { wind 0..3, heat 0..3, sand, big (semis/finals), bestOf (3), points (21), last (15), start: {sets,score,setScores} }
 * Returns { a, b, sets:[a,b], setScores, winnerId, lines:{pid:line}, teamStats:[a,b] }.
 */
export function simPairMatch(c, aId, bId, ctx = {}) {
  const pa = PR(c, aId), pb = PR(c, bId);
  const A = side(c, pa, ctx), B = side(c, pb, ctx);
  A.side = 0; B.side = 1;
  const bestOf = ctx.bestOf || 3, need = Math.ceil(bestOf / 2);
  const lines = {};
  const ts = [{ kills: 0, aces: 0, blocks: 0, errors: 0, digs: 0 }, { kills: 0, aces: 0, blocks: 0, errors: 0, digs: 0 }];
  const st = ctx.start || null;
  const sets = st ? [st.sets[0] | 0, st.sets[1] | 0] : [0, 0];
  const setScores = st ? st.setScores.map((x) => [x[0] | 0, x[1] | 0]) : [];
  let serving = rnd(c) < 0.5 ? 0 : 1;
  const S2 = [A, B];
  let first = st ? [st.score[0] | 0, st.score[1] | 0] : null;
  while (sets[0] < need && sets[1] < need) {
    const target = sets[0] + sets[1] === bestOf - 1 && bestOf > 1 ? (ctx.last || 15) : (ctx.points || 21);
    const sc = first || [0, 0];
    first = null;
    let guard = 0;
    while (guard++ < 200) {
      const X = S2[serving], Y = S2[1 - serving];
      const w = rally(c, X, Y, lines, ts, ctx);
      const winner = w === 0 ? serving : 1 - serving;
      sc[winner]++;
      if (winner !== serving) { S2[winner].srv++; serving = winner; }
      if ((sc[0] >= target || sc[1] >= target) && Math.abs(sc[0] - sc[1]) >= 2) break;
    }
    sets[sc[0] > sc[1] ? 0 : 1]++;
    setScores.push(sc);
    serving = 1 - serving;
  }
  return { a: aId, b: bId, sets, setScores, winnerId: sets[0] > sets[1] ? aId : bId, lines, teamStats: ts };
}
