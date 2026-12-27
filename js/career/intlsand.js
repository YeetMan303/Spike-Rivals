// Spikeline career: the national-team feature for the SAND TOUR career ([intl]). Pure, DOM-free, deterministic.
// The beach event of the big games (INTL_EVENTS.beach in intldata.js, the ONE name constant) for the sand career.
//
// HOW IT WORKS
// - SCHEDULE: the event is played in the offseason of every big-games season (seasons 4, 8, 12, ...), after the Tour
//   Finals and the season review, before the offseason's aging / rookies / partner moves.
// - THE CUT (sandCut, called at the season review of an event season): the top CUT_SIZE (10) pairs of the sand World
//   Ranking at the end of the Tour Finals qualify their country (a country may have more than one pair). Only the
//   ranking at the cut counts: a pair that drops out of the top 10 before then misses out. Pairs go as ranked at
//   the cut (the two players of that pair), even if the pair splits afterwards.
// - INJURIES (the partner rule): if ONE player of a qualified pair is injured at the cut, the country's best healthy
//   player of the same role who is not already going steps in (the spot belongs to the country; that can be you!).
//   If BOTH are injured, or nobody healthy is free, the pair withdraws and the next-ranked healthy pair (#11, #12,
//   ...) takes the spot. If YOU are the injured one, a stand-in plays next to your partner and you watch.
// - THE FIELD: 16 pairs = the 10 qualifiers + 6 home-federation pairs from countries without a qualified pair
//   (generated players that never play the tour; they live only inside the event). Four pools of four (snake
//   seeding by world rank), the top two go through: quarter-finals, semi-finals, bronze and gold-medal matches.
//   Each advance plays one round. The user's matches: the real 3D beach game (national kits from the flag, position
//   lock on your athlete) or Simulate. The medal matches use the Tour Finals stadium dressing with the event's name.
// - MEDALS: awards on the medal pairs' tour players (names from INTL_EVENTS.beach, Hall of Fame points in
//   MEDAL_AWARD_PTS, merged into the sand Hall of Fame table), the user's record (c.sandIntl.medals; the season line
//   in c.history.seasons gets `summit`), the event history, reputation. No tour points or prize money.
// State: c.sandIntl = { cut, event, last, medals[], history[] } (defaults on first use: old sand saves just work).
// Indoor careers use js/career/intl.js (c.intl); nothing here touches them.
import { INTL_EVENTS, CUT_SIZE, eventKindFor, medalAward, MEDAL_AWARD_PTS, NATION_BY_CODE, NATIONS, MEDAL_LABEL, MEDAL_ICON, SAND_INTL_PHASE } from './intldata.js';
import { RATING_KEYS, readableOn, contrastRatio, FIRST_NAMES, LAST_NAMES } from '../data/teams.js';
import { rnd, rint, clamp, r2, pick } from './state.js';
import { addNews } from './inbox.js';
import { sandRankingTop, rankedPairs, pairPlayers, sandOvr, surname, makeSandPlayer } from './beach/model.js';
import { simPairMatch, effRatings } from './beach/sim.js';
import { SAND_LENGTHS, windCfg } from './beach/season.js';
import { nationView } from './intl.js';

export { MEDAL_AWARD_PTS, SAND_INTL_PHASE };
export const SAND_FIELD = 16;
const info = () => INTL_EVENTS.beach;
const ROUNDS = ['P1', 'P2', 'P3', 'QF', 'SF', 'F'];
const ROUND_LABEL = { P1: 'Pool play, match 1', P2: 'Pool play, match 2', P3: 'Pool play, match 3', QF: 'Quarter-final', SF: 'Semi-final', F: 'Medal matches' };
const COND = { heat: 2, wind: 1, sand: 'firm', tempC: 29 };

/** Is there a beach national event in this season's offseason? (same years as the big games) */
export const sandEventSeason = (season) => eventKindFor(season) === 'games';
const nation = (code) => NATION_BY_CODE[code] || NATIONS[0];

/** Default the state (idempotent). null for anything that is not a sand career. */
export function ensureSandIntl(c) {
  if (!c || c.mode !== 'sand' || !c.league) return null;
  let S = c.sandIntl;
  if (!S || typeof S !== 'object') S = c.sandIntl = {};
  if (S.cut === undefined) S.cut = null;
  if (S.event === undefined) S.event = null;
  if (S.last === undefined) S.last = null;
  if (!Array.isArray(S.medals)) S.medals = [];
  if (!Array.isArray(S.history)) S.history = [];
  return S;
}
const heldThisSeason = (c, S) => S.history.some((h) => h.season === c.season) || !!(S.last && S.last.season === c.season);

function nextEventSeason(c) {
  const S = c.sandIntl;
  let s = c.season;
  if (S && heldThisSeason(c, S) && !(S.event && S.event.season === c.season)) s++;
  for (let k = 0; k < 8 && !sandEventSeason(s); k++) s++;
  return s;
}

// ------------------------------------------------------------------ qualification
const playerName = (c, id, ev) => (c.league.players[id] || ev?.fed?.[id])?.name || '?';

/** Best healthy stand-in of `out`'s country (same role first) who is not already going. */
function standInFor(c, out, used, isOut) {
  const cands = Object.values(c.league.players).filter((p) => p && !p.retired && !p.fed && p.country === out.country && !used.has(p.id) && !isOut(p.id));
  const same = cands.filter((p) => p.role === out.role);
  const pool = same.length ? same : cands;
  pool.sort((a, b) => sandOvr(b) - sandOvr(a) || (a.id < b.id ? -1 : 1));
  return pool[0] || null;
}

/**
 * Qualification view for a sand career (at any time: who would go if the cut were now).
 * opts.injured(playerId) -> boolean marks the injured (default: p.injury).
 * @returns {{ name, short, season, isEventSeason, nextSeason, cutSize, qualified:[{rank, pairId, name, country, countryName, isUser,
 *   withdrawn, replacement, standIn:null|{out, outName, id, name, isUser}, roster:[id,id]}], pairIds:string[], countries:string[],
 *   userQualified:boolean, userRank:number|null, userStatus:'picked'|'standin'|'replacement'|'injured'|'withdrawn'|'missed'|'no-pair', text:string }}
 */
export function sandQualification(c, opts = {}) {
  const inf = info();
  if (!c || c.mode !== 'sand') return null;
  let next = c.season;
  for (let k = 0; k < 8 && !sandEventSeason(next); k++) next++;
  const pool = sandRankingTop(c, CUT_SIZE + 14) || [];
  const isOut = opts.injured || ((pid) => { const p = c.league.players[pid]; return !!(p && p.injury); });
  const used = new Set();
  for (const r of pool.slice(0, CUT_SIZE)) for (const p of r.players) used.add(p.id);
  const qualified = [];
  const queue = pool.slice(CUT_SIZE);
  const me = c.userPlayerId;
  const takeReplacement = () => {
    while (queue.length) {
      const q = queue.shift();
      if (q.players.length < 2 || q.players.some((p) => isOut(p.id) || used.has(p.id))) continue;
      for (const p of q.players) used.add(p.id);
      return { ...q, withdrawn: false, replacement: true, standIn: null, roster: q.players.map((p) => p.id) };
    }
    return null;
  };
  for (const r of pool.slice(0, CUT_SIZE)) {
    const outs = r.players.filter((p) => isOut(p.id));
    if (!outs.length && r.players.length === 2) { qualified.push({ ...r, withdrawn: false, replacement: false, standIn: null, roster: r.players.map((p) => p.id) }); continue; }
    if (outs.length === 1 && r.players.length === 2) {
      const sub = standInFor(c, outs[0], used, isOut);
      if (sub) {
        used.add(sub.id);
        qualified.push({ ...r, withdrawn: false, replacement: false, standIn: { out: outs[0].id, outName: outs[0].name, id: sub.id, name: sub.name, isUser: sub.id === me },
          roster: r.players.map((p) => (p.id === outs[0].id ? sub.id : p.id)) });
        continue;
      }
    }
    qualified.push({ ...r, withdrawn: true, replacement: false, standIn: null, roster: [] });
    const rep = takeReplacement();
    if (rep) qualified.push(rep);
  }
  const active = qualified.filter((x) => !x.withdrawn);
  const mineRow = rankedPairs(c).find((x) => pairPlayers(c, x.pair).some((p) => p && p.id === me)) || null;
  const userRank = mineRow ? mineRow.rank : null;
  const going = active.find((x) => x.roster.includes(me));
  let userStatus = 'missed';
  if (going) userStatus = going.standIn?.isUser ? 'standin' : going.replacement ? 'replacement' : 'picked';
  else if (!mineRow) userStatus = 'no-pair';
  else if (userRank <= CUT_SIZE) {
    const row = qualified.find((x) => x.isUser);
    userStatus = row && !row.withdrawn ? 'injured' : 'withdrawn';
  }
  const countries = [...new Set(active.map((r) => r.country))];
  const where = nation(c.league.players[me]?.country).name;
  const text = going ? `Your pair is in: you play for ${where} at the ${inf.name}.`
    : userStatus === 'injured' || userStatus === 'withdrawn' ? `You are injured: your ${inf.short} spot is lost.`
      : userRank ? `Your pair is #${userRank} in the world. The top ${CUT_SIZE} pairs qualify their country for the ${inf.name} (season ${next}).`
        : `The top ${CUT_SIZE} pairs of the world ranking qualify their country for the ${inf.name} (season ${next}). Find a partner to get ranked.`;
  return { name: inf.name, short: inf.short, season: c.season, isEventSeason: sandEventSeason(c.season), nextSeason: next, cutSize: CUT_SIZE,
    qualified, pairIds: active.map((r) => r.pairId), countries, userQualified: !!going, userRank, userStatus, text };
}

const GOING = ['picked', 'replacement', 'standin'];

/** Hook for the sand season review: make the cut in an event season (once). Returns the cut or null. */
export function sandCut(c, say) {
  const S = ensureSandIntl(c);
  if (!S || !sandEventSeason(c.season)) return null;
  if (S.cut && S.cut.season === c.season) return S.cut;
  const inf = info();
  const q = sandQualification(c);
  const pr = (pid) => c.league.pairs[pid];
  const entries = q.qualified.filter((x) => !x.withdrawn).map((x) => ({ key: x.pairId, rank: x.rank, roster: x.roster.slice(), country: x.country, name: x.name,
    chemistry: r2(clamp((pr(x.pairId)?.chemistry ?? 55) - (x.standIn ? 12 : 0), 0, 100)), replacement: !!x.replacement, standIn: x.standIn ? { ...x.standIn } : null, points: x.points }));
  S.cut = { season: c.season, entries, withdrawn: q.qualified.filter((x) => x.withdrawn).map((x) => ({ key: x.pairId, rank: x.rank, name: x.name, country: x.country, isUser: x.isUser })),
    userRank: q.userRank, userStatus: q.userStatus, cutSize: CUT_SIZE,
    near: sandRankingTop(c, CUT_SIZE + 3).slice(CUT_SIZE).map((r) => ({ rank: r.rank, name: r.name, country: r.country, isUser: r.isUser })) };
  const N = nation(c.league.players[c.userPlayerId]?.country).name;
  addNews(c, 'league', `${inf.name}: the world ranking top ${CUT_SIZE} pairs qualify. #1 ${entries[0]?.name || '?'} (${nation(entries[0]?.country).name}).`, 'info');
  const st = q.userStatus;
  const line = st === 'picked' ? `You're in! Your pair is #${q.userRank} in the world: you play for ${N} at the ${inf.name}.`
    : st === 'replacement' ? `Late call-up! A pair ahead of you withdraws injured and your pair (#${q.userRank}) takes the spot at the ${inf.name}.`
      : st === 'standin' ? `${N} call you up as a stand-in at the ${inf.name}: an injured player's pair keeps its spot with you in it.`
        : st === 'injured' ? `You are injured: a stand-in takes your place next to your partner at the ${inf.name}.`
          : st === 'withdrawn' ? `Your pair withdraws injured from the ${inf.name}.`
            : st === 'no-pair' ? `No partner, no world ranking: no ${inf.short} this time.`
              : q.userRank && q.userRank <= CUT_SIZE + 2 ? `So close: your pair finishes #${q.userRank} in the world, just outside the top ${CUT_SIZE}. No ${inf.short} this time.`
                : `Your pair finishes #${q.userRank} in the world: no ${inf.short} this time.`;
  const tone = GOING.includes(st) ? 'good' : 'bad';
  addNews(c, 'award', line, tone, [], { user: true });
  if (say) say(line, tone, 'award');
  for (const e of entries) if (e.standIn && !e.standIn.isUser) addNews(c, 'injury', `${e.standIn.outName} is injured: ${e.standIn.name} steps in for ${nation(e.country).name} at the ${inf.short}.`, 'info');
  if (GOING.includes(st)) c.user.reputation = r2(clamp((c.user.reputation || 0) + 3, 0, 100));
  if (c.review && c.review.season === c.season) c.review.summit = cutView(c);
  return S.cut;
}

function cutView(c) {
  const S = c.sandIntl;
  const cut = S && S.cut;
  if (!cut) return null;
  const me = c.userPlayerId;
  return { season: cut.season, name: info().name, short: info().short, cutSize: cut.cutSize, userRank: cut.userRank, userStatus: cut.userStatus, going: GOING.includes(cut.userStatus), current: cut.season === c.season,
    entries: cut.entries.map((e) => ({ rank: e.rank, points: e.points, name: e.roster.map((id) => surname(playerName(c, id))).join(' / '), country: nationView(e.country), isUser: e.roster.includes(me), replacement: e.replacement, standIn: e.standIn ? { ...e.standIn } : null })),
    withdrawn: cut.withdrawn.map((w) => ({ ...w, country: nationView(w.country) })), near: (cut.near || []).map((n) => ({ ...n, country: nationView(n.country) })) };
}

// ------------------------------------------------------------------ the event
function makeFedPair(c, ev, n, taken) {
  const code = n.code;
  const mk = (role) => {
    const p = makeSandPlayer(c, { role, country: code, age: rint(c, 23, 31), ovr: clamp(Math.round(60 + (n.tier ?? 0.6) * 12 + (rnd(c) - 0.5) * 6), 55, 76) });
    delete c.league.players[p.id];
    for (let i = 0; i < 20 && taken.has(surname(p.name)); i++) p.name = `${pick(c, FIRST_NAMES)} ${pick(c, LAST_NAMES)}`;   // no look-alike pair names in one draw
    taken.add(surname(p.name));
    p.fed = true;
    ev.fed[p.id] = p;
    return p.id;
  };
  const roster = [mk('defender'), mk('blocker')];
  const key = `fed-${code}`;
  ev.teams[key] = { key, roster, country: code, rank: null, fed: true, chemistry: r2(55 + rnd(c) * 15), name: roster.map((id) => surname(ev.fed[id].name)).join(' / ') };
  return key;
}

/** Start the event (phase -> SAND_INTL_PHASE): field of 16, pools, first round. */
export function startSandEvent(c) {
  const S = ensureSandIntl(c);
  if (!S || !sandEventSeason(c.season)) return null;
  if (!S.cut || S.cut.season !== c.season) sandCut(c);
  const inf = info();
  const cut = S.cut;
  const me = c.userPlayerId;
  const ev = { season: c.season, name: inf.name, short: inf.short, teams: {}, fed: {}, pools: [], matches: [], ri: 0, rounds: ROUNDS.slice(), places: {}, stats: {}, mid: 0,
    cond: { ...COND, dir: rnd(c) < 0.5 ? -1 : 1, kmh: rint(c, 9, 15) }, userKey: null, done: false, medals: null, lastResult: null, userFinish: null };
  for (const e of cut.entries) {
    const roster = e.roster.filter((id) => c.league.players[id]);
    if (roster.length < 2) continue;   // retired since the cut (cannot happen in the normal flow)
    ev.teams[e.key] = { key: e.key, roster, country: e.country, rank: e.rank, fed: false, chemistry: e.chemistry, name: roster.map((id) => surname(playerName(c, id))).join(' / '),
      standIn: e.standIn ? { ...e.standIn } : null, replacement: e.replacement };
    if (roster.includes(me)) ev.userKey = e.key;
  }
  const inCountries = new Set(Object.values(ev.teams).map((t) => t.country));
  const fedNations = NATIONS.filter((n) => !inCountries.has(n.code)).sort((a, b) => b.tier - a.tier || (a.code < b.code ? -1 : 1));
  const taken = new Set(Object.values(ev.teams).flatMap((t) => t.roster.map((id) => surname(playerName(c, id)))));
  for (let fi = 0; Object.keys(ev.teams).length < SAND_FIELD && fi < fedNations.length; fi++) makeFedPair(c, ev, fedNations[fi], taken);
  // seeding: ranked pairs by world rank, then the federation pairs by strength
  const ovrOf = (t) => Math.round(t.roster.reduce((s, id) => s + sandOvr(c.league.players[id] || ev.fed[id]), 0) / 2);
  for (const t of Object.values(ev.teams)) t.ovr = ovrOf(t);
  const order = Object.values(ev.teams).sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99) || b.ovr - a.ovr || (a.key < b.key ? -1 : 1)).map((t) => t.key);
  order.forEach((k, i) => { ev.teams[k].seed = i + 1; });
  const pools = ['A', 'B', 'C', 'D'].map((id) => ({ id, keys: [] }));
  order.forEach((k, i) => { const row = Math.floor(i / 4), j = i % 4; pools[row % 2 === 0 ? j : 3 - j].keys.push(k); });
  ev.pools = pools;
  const RR = { P1: [[0, 3], [1, 2]], P2: [[0, 2], [1, 3]], P3: [[0, 1], [2, 3]] };
  for (const r of ['P1', 'P2', 'P3']) for (const p of pools) for (const [i, j] of RR[r]) if (p.keys[i] && p.keys[j]) addMatch(ev, r, 'pool', p.keys[i], p.keys[j], p.id);
  S.event = ev;
  c.phase = SAND_INTL_PHASE;
  c.pendingMatch = null;
  const un = nation(c.league.players[me]?.country);
  addNews(c, 'league', `The ${inf.name} open at ${inf.venueName}: ${order.length} pairs, four pools. Top seeds: ${order.slice(0, 2).map((k) => `${ev.teams[k].name} (${nation(ev.teams[k].country).name})`).join(' and ')}.`, 'info');
  if (ev.userKey) addNews(c, 'league', `You play for ${un.name} with ${partnerNameAt(c, ev)}. Pool ${poolOf(ev, ev.userKey)}.`, 'good', [], { user: true });
  return ev;
}

function addMatch(ev, round, stage, a, b, pool) {
  const m = { id: `si${ev.season}m${++ev.mid}`, round, stage, pool: pool || null, a, b, played: false, winner: null, sets: null, setScores: null, real: false };
  ev.matches.push(m);
  return m;
}
const poolOf = (ev, key) => ev.pools.find((p) => p.keys.includes(key))?.id || null;
const roundMatches = (ev, r) => ev.matches.filter((m) => m.round === r);
const loserOf = (m) => (m.winner === m.a ? m.b : m.a);
function partnerNameAt(c, ev) {
  const t = ev.teams[ev.userKey];
  const id = t && t.roster.find((x) => x !== c.userPlayerId);
  return id ? playerName(c, id, ev) : 'your partner';
}

export function sandPoolTable(ev, pool) {
  const rows = pool.keys.map((key) => ({ key, w: 0, l: 0, sw: 0, sl: 0, pf: 0, pa: 0 }));
  const by = Object.fromEntries(rows.map((r) => [r.key, r]));
  for (const m of ev.matches) {
    if (m.stage !== 'pool' || m.pool !== pool.id || !m.played) continue;
    const A = by[m.a], B = by[m.b];
    if (m.winner === m.a) { A.w++; B.l++; } else { B.w++; A.l++; }
    A.sw += m.sets[0]; A.sl += m.sets[1]; B.sw += m.sets[1]; B.sl += m.sets[0];
    for (const s of m.setScores) { A.pf += s[0]; A.pa += s[1]; B.pf += s[1]; B.pa += s[0]; }
  }
  rows.sort((x, y) => y.w - x.w || (y.sw - y.sl) - (x.sw - x.sl) || (y.pf / Math.max(1, y.pa)) - (x.pf / Math.max(1, x.pa)) || (ev.teams[x.key].seed - ev.teams[y.key].seed));
  rows.forEach((r, i) => { r.rank = i + 1; });
  return rows;
}

const ctxOf = (ev, m) => ({ wind: ev.cond.wind, heat: ev.cond.heat, sand: ev.cond.sand, big: m.round === 'SF' || m.round === 'F', bestOf: 3, points: 21, last: 15 });

/** Quick-sim through the tour's pair sim (temporary pairs/players in the league, removed afterwards). */
function simTeams(c, ev, m, ctx) {
  const L = c.league;
  const tmpP = [], tmpR = [];
  let res;
  try {
    const mk = (key) => {
      const t = ev.teams[key];
      const ids = t.roster.map((id) => {
        const p = L.players[id] || ev.fed[id];
        const k = 'x:' + id;
        L.players[k] = { ...p, id: k, energy: Math.max(85, Number(p.energy) || 100), injury: null, traits: [...(p.traits || [])] };
        tmpP.push(k);
        return k;
      });
      const pid = 'x:' + key;
      L.pairs[pid] = { id: pid, a: ids[0], b: ids[1], country: t.country, chemistry: t.chemistry, kit: null };
      tmpR.push(pid);
      return pid;
    };
    const A = mk(m.a), B = mk(m.b);
    res = simPairMatch(c, A, B, ctx);
    res.winner = res.winnerId === A ? m.a : m.b;
  } finally {
    for (const k of tmpP) delete L.players[k];
    for (const k of tmpR) delete L.pairs[k];
  }
  const lines = {};
  for (const [k, l] of Object.entries(res.lines || {})) lines[k.slice(2)] = l;
  return { sets: res.sets, setScores: res.setScores, winner: res.winner, lines };
}

function applyResult(c, ev, m, r, real) {
  m.played = true; m.real = !!real;
  m.sets = [r.sets[0] | 0, r.sets[1] | 0];
  m.setScores = r.setScores.map((s) => [s[0] | 0, s[1] | 0]);
  m.winner = r.winner;
  for (const [id, l] of Object.entries(r.lines || {})) {
    const s = ev.stats[id] || (ev.stats[id] = { matches: 0, wins: 0, kills: 0, aces: 0, blocks: 0, digs: 0, assists: 0, errors: 0, points: 0 });
    s.matches++;
    if (ev.teams[m.winner].roster.includes(id)) s.wins++;
    for (const k of ['kills', 'aces', 'blocks', 'digs', 'assists', 'errors']) s[k] += Math.max(0, Math.round(Number(l[k]) || 0));
    s.points = s.kills + s.aces + s.blocks;
  }
  if (ev.userKey && (m.a === ev.userKey || m.b === ev.userKey)) {
    const won = m.winner === ev.userKey;
    const opp = m.a === ev.userKey ? m.b : m.a;
    const us = m.a === ev.userKey ? m.sets : [m.sets[1], m.sets[0]];
    ev.lastResult = { matchId: m.id, won, score: `${us[0]}-${us[1]}`, opponent: opp, round: m.round, stage: m.stage };
    addNews(c, 'result', `${ev.short}: ${won ? 'W' : 'L'} vs ${ev.teams[opp].name} (${nation(ev.teams[opp].country).name}) ${us[0]}-${us[1]}, ${stageLabelOf(m)}.`, won ? 'good' : 'bad', [], { user: true });
  }
}
function stageLabelOf(m) { return m.stage === 'gold' ? 'Gold-medal match' : m.stage === 'bronze' ? 'Bronze-medal match' : m.pool ? `${ROUND_LABEL[m.round]} · Pool ${m.pool}` : ROUND_LABEL[m.round]; }

function afterRound(c, ev) {
  const r = ev.rounds[ev.ri];
  const ms = roundMatches(ev, r);
  if (r === 'P3') {
    const tables = ev.pools.map((p) => sandPoolTable(ev, p));
    tables.forEach((t) => { if (t[2]) ev.places[t[2].key] = 9; if (t[3]) ev.places[t[3].key] = 13; });
    const T = (i, k) => tables[i][k].key;
    for (const [a, b] of [[T(0, 0), T(1, 1)], [T(2, 0), T(3, 1)], [T(1, 0), T(0, 1)], [T(3, 0), T(2, 1)]]) addMatch(ev, 'QF', 'qf', a, b);
    if (ev.userKey) {
      const through = tables.some((t) => t.slice(0, 2).some((x) => x.key === ev.userKey));
      addNews(c, 'league', through ? `Through to the ${ev.short} quarter-finals!` : `Out in the ${ev.short} pool stage.`, through ? 'good' : 'bad', [], { user: true });
    }
  } else if (r === 'QF') {
    for (const m of ms) ev.places[loserOf(m)] = 5;
    addMatch(ev, 'SF', 'sf', ms[0].winner, ms[1].winner); addMatch(ev, 'SF', 'sf', ms[2].winner, ms[3].winner);
  } else if (r === 'SF') {
    addMatch(ev, 'F', 'bronze', loserOf(ms[0]), loserOf(ms[1]));
    addMatch(ev, 'F', 'gold', ms[0].winner, ms[1].winner);
  } else if (r === 'F') {
    const g = ms.find((m) => m.stage === 'gold'), b = ms.find((m) => m.stage === 'bronze');
    ev.places[g.winner] = 1; ev.places[loserOf(g)] = 2; ev.places[b.winner] = 3; ev.places[loserOf(b)] = 4;
  }
  ev.ri++;
  if (ev.ri >= ev.rounds.length) finishSandEvent(c, ev);
}

/** Play one round (sims the user's match too if it is still open). */
export function playSandRound(c) {
  const ev = c.sandIntl && c.sandIntl.event;
  if (!ev || ev.done) return;
  for (const m of roundMatches(ev, ev.rounds[ev.ri])) if (!m.played) applyResult(c, ev, m, simTeams(c, ev, m, ctxOf(ev, m)), false);
  afterRound(c, ev);
}

const statLine = (s) => (s ? `${s.wins}-${s.matches - s.wins}, ${s.kills} kills, ${s.aces} aces, ${s.blocks} blocks, ${s.digs} digs` : '');
const finishLabel = (place) => (place === 1 ? 'Gold' : place === 2 ? 'Silver' : place === 3 ? 'Bronze' : place === 4 ? 'Fourth' : place === 5 ? 'Quarter-finals' : place === 9 ? 'Pool stage (3rd)' : place === 13 ? 'Pool stage (4th)' : '–');
const MEDAL_OF = { 1: 'gold', 2: 'silver', 3: 'bronze' };

function finishSandEvent(c, ev) {
  const S = c.sandIntl;
  const inf = info();
  const keyOf = (place) => Object.keys(ev.places).find((k) => ev.places[k] === place);
  ev.medals = { gold: keyOf(1), silver: keyOf(2), bronze: keyOf(3), fourth: keyOf(4) };
  const ids = (k) => (ev.teams[k] ? ev.teams[k].roster.filter((id) => c.league.players[id]) : []);
  awardSandMedals(c, { gold: ids(ev.medals.gold), silver: ids(ev.medals.silver), bronze: ids(ev.medals.bronze) });
  for (const md of ['gold', 'silver', 'bronze']) for (const id of ids(ev.medals[md])) {
    const p = c.league.players[id];
    if (p) p.morale = r2(clamp((Number(p.morale) || 60) + (md === 'gold' ? 10 : 6), 0, 100));
  }
  const place = ev.userKey ? ev.places[ev.userKey] : null;
  const medal = MEDAL_OF[place] || null;
  ev.userFinish = ev.userKey ? finishLabel(place) : null;
  if (medal) {
    S.medals.push({ season: ev.season, name: ev.name, medal, country: ev.teams[ev.userKey].country, partner: partnerNameAt(c, ev), line: statLine(ev.stats[c.userPlayerId]) });
    c.user.reputation = r2(clamp((c.user.reputation || 0) + (medal === 'gold' ? 10 : medal === 'silver' ? 6 : 4), 0, 100));
  }
  if (ev.userKey) {
    const ln = (c.history.seasons || []).find((x) => x.season === ev.season);
    if (ln) ln.summit = medal || ev.userFinish;
  }
  const T = (k) => ev.teams[k];
  const brief = (k) => ({ name: T(k).name, country: T(k).country });
  S.history.push({ season: ev.season, name: ev.name, gold: brief(ev.medals.gold), silver: brief(ev.medals.silver), bronze: brief(ev.medals.bronze), userIn: !!ev.userKey, userFinish: ev.userFinish, userMedal: medal });
  if (S.history.length > 30) S.history.splice(0, S.history.length - 30);
  const N = (k) => `${T(k).name} (${nation(T(k).country).name})`;
  addNews(c, 'award', `${ev.name}: ${MEDAL_ICON.gold} ${N(ev.medals.gold)}, ${MEDAL_ICON.silver} ${N(ev.medals.silver)}, ${MEDAL_ICON.bronze} ${N(ev.medals.bronze)}.`, medal ? 'good' : 'info');
  if (medal) addNews(c, 'award', `${MEDAL_ICON[medal]} ${MEDAL_LABEL[medal]} medal for ${nation(T(ev.userKey).country).name} at the ${inf.name}! You and ${partnerNameAt(c, ev)} on the podium.`, 'good', [], { user: true });
  ev.done = true;
}

/** Give the medal awards to sand players: medals = { gold:[playerIds], silver:[...], bronze:[...] }. Returns the award names. */
export function awardSandMedals(c, medals) {
  if (!c || c.mode !== 'sand' || !medals) return [];
  const out = [];
  for (const md of ['gold', 'silver', 'bronze']) {
    for (const id of medals[md] || []) {
      const p = c.league && c.league.players && c.league.players[id];
      if (!p) continue;
      p.awards = Array.isArray(p.awards) ? p.awards : [];
      const award = medalAward('beach', md);
      p.awards.push({ season: c.season, award, intl: md, kind: 'beach' });
      out.push({ playerId: id, award });
    }
  }
  return out;
}

/**
 * Hook for the sand season machine's advance(). Returns true when it handled the step: opening the event (the first
 * advance of the offseason in an event season) or playing a round. When the event is over it closes it and returns
 * false, so the normal offseason step (aging, rookies, ...) runs in the same advance.
 */
export function sandIntlStep(c, say) {
  const S = ensureSandIntl(c);
  if (!S) return false;
  if (c.phase === 'offseason') {
    if (!sandEventSeason(c.season) || (S.event && S.event.season === c.season) || heldThisSeason(c, S)) return false;
    const ev = startSandEvent(c);
    if (!ev) return false;
    if (say) say(`The ${ev.name} open: ${Object.keys(ev.teams).length} pairs.${ev.userKey ? ' You are in!' : ''}`, ev.userKey ? 'good' : 'info', 'league');
    return true;
  }
  if (c.phase === SAND_INTL_PHASE) {
    const ev = S.event;
    if (ev && !ev.done) {
      const r = ev.rounds[ev.ri];
      playSandRound(c);
      if (say && ev.userKey) {
        const m = ev.matches.find((x) => x.round === r && (x.a === ev.userKey || x.b === ev.userKey));
        if (m) say(`${stageLabelOf(m)}: ${m.winner === ev.userKey ? 'W' : 'L'} vs ${ev.teams[m.a === ev.userKey ? m.b : m.a].name}`, m.winner === ev.userKey ? 'good' : 'bad', 'result');
      }
      return true;
    }
    if (ev) S.last = eventView(c, ev);
    S.event = null;
    c.phase = 'offseason';
    return false;
  }
  return false;
}

// ------------------------------------------------------------------ the user's matches
function teamSide(c, ev, key) {
  const t = ev.teams[key];
  const nv = nationView(t.country);
  return { key, name: t.name, abbr: t.country, country: nv, flag: nv.flag, colors: { ...nv.kit }, style: nv.style, ovr: t.ovr, rank: t.rank, seed: t.seed, fed: !!t.fed, isUser: key === ev.userKey,
    players: t.roster.map((id) => { const p = c.league.players[id] || ev.fed[id]; return { id, name: p ? p.name : '?', role: p ? p.role : 'defender', ovr: p ? sandOvr(p) : 0, num: p ? p.num : 1, user: id === c.userPlayerId }; }) };
}

/** The user's match in the current round, or null. */
export function sandIntlNext(c) {
  const S = ensureSandIntl(c);
  const ev = S && S.event;
  if (!ev || ev.done || c.phase !== SAND_INTL_PHASE || !ev.userKey) return null;
  const m = roundMatches(ev, ev.rounds[ev.ri]).find((x) => !x.played && (x.a === ev.userKey || x.b === ev.userKey));
  if (!m) return null;
  const opp = m.a === ev.userKey ? m.b : m.a;
  const inf = info();
  return { id: m.id, round: m.round, stage: m.stage, stageLabel: stageLabelOf(m), pool: m.pool, eventName: ev.name, short: ev.short,
    venue: m.round === 'F' ? 'finals' : 'beach', venueName: m.round === 'F' ? `${inf.medalVenueName} Stadium` : inf.venueName, cond: { ...ev.cond },
    me: teamSide(c, ev, ev.userKey), opponent: teamSide(c, ev, opp), big: m.round === 'SF' || m.round === 'F' };
}

const matchById = (c, id) => { const ev = c.sandIntl && c.sandIntl.event; return ev ? ev.matches.find((m) => m.id === id) || null : null; };

function altKit(k) {
  const primary = k.secondary && k.secondary !== k.primary ? k.secondary : '#FFF4E0';
  return { primary, secondary: k.primary, accent: k.accent, number: readableOn(primary, k.primary, [k.accent, '#1B1033', '#FFF4E0'], 2.4), shorts: k.shorts };
}
function teamShape(c, ev, key, ctx, alt) {
  const t = ev.teams[key];
  const n = nation(t.country);
  const nv = nationView(t.country);
  const colors = alt ? altKit(nv.kit) : { ...nv.kit };
  const ps = t.roster.map((id) => c.league.players[id] || ev.fed[id]);
  const chem = ((t.chemistry ?? 50) - 50) / 50 * 0.35;
  const mk = (p, pos) => {
    const r = effRatings(c, { ...p, energy: Math.max(85, Number(p.energy) || 100), injury: null, traits: p.traits || [] }, ctx);
    const ratings = {};
    for (const k of RATING_KEYS) ratings[k] = r2(clamp(r[k] + chem, 1, 10));
    return { name: p.name, num: p.num, pos, look: { ...p.look }, ratings };
  };
  const roster = [mk(ps[0], 'S'), mk(ps[1], 'OH')];
  for (const pos of ['MB', 'OPP', 'OH', 'MB', 'L']) roster.push({ ...mk(ps[roster.length % 2], pos), name: roster[roster.length % 2].name });
  const abbr = alt && ev.teams[ev.userKey]?.country === t.country ? (ps.map((p) => surname(p.name)[0] || 'X').join('') + t.country[0]).toUpperCase() : t.country;
  return { id: 'si-' + key, name: n.name, abbr, colors, style: n.style, liberoColor: colors.accent, division: c.division, roster, careerIds: t.roster.slice(), careerPairId: null, nation: t.country, tagline: ev.name };
}

/** [user pair, opponent] in the js/data/teams.js shape (national kits; the opponent in its away kit on a clash). */
export function sandIntlMatchTeams(c, matchId) {
  const ev = c.sandIntl && c.sandIntl.event;
  const m = matchById(c, matchId);
  if (!ev || !m || m.played || !ev.userKey) return null;
  const opp = m.a === ev.userKey ? m.b : m.a;
  const ctx = ctxOf(ev, m);
  const ka = nationView(ev.teams[ev.userKey].country).kit, kb = nationView(ev.teams[opp].country).kit;
  const clash = ev.teams[opp].country === ev.teams[ev.userKey].country || contrastRatio(ka.primary, kb.primary) < 1.6;
  return [teamShape(c, ev, ev.userKey, ctx, false), teamShape(c, ev, opp, ctx, clash)];
}

export function sandIntlMatchConfig(c, matchId) {
  const ev = c.sandIntl && c.sandIntl.event;
  const m = matchById(c, matchId);
  const L = SAND_LENGTHS[c.settings.matchLength] || SAND_LENGTHS.b21;
  const medal = !!(m && m.round === 'F');
  const cfg = { ...L.cfg, beach: true, difficulty: c.settings.difficulty, division: c.division, venue: medal ? 'finals' : 'beach', firstServe: 0, bigCourt: false };
  if (medal) { cfg.eventTitle = info().name.toUpperCase(); cfg.eventSub = m.stage === 'gold' ? 'GOLD MEDAL MATCH' : 'BRONZE MEDAL MATCH'; }
  const w = ev ? windCfg(ev.cond) : null;
  if (w) cfg.wind = w;
  return cfg;
}

export function sandIntlMatchHumans(c) {
  const ev = c.sandIntl && c.sandIntl.event;
  const me = c.league.players[c.userPlayerId];
  const ri = ev && ev.userKey ? Math.max(0, ev.teams[ev.userKey].roster.indexOf(c.userPlayerId)) : 0;
  return [{ hid: 'me', name: me ? me.name : 'You', team: 0, mode: 'lock', pos: ri === 0 ? 'S' : 'OH' }];
}

function userOut(c, ev, m) {
  const userA = m.a === ev.userKey;
  const winner = m.winner === ev.userKey ? 0 : 1;
  const opp = ev.teams[userA ? m.b : m.a];
  const sets = userA ? [...m.sets] : [m.sets[1], m.sets[0]];
  const setScores = m.setScores.map((s) => (userA ? [s[0], s[1]] : [s[1], s[0]]));
  const what = m.stage === 'gold' ? (winner === 0 ? 'win GOLD' : 'take silver') : m.stage === 'bronze' ? (winner === 0 ? 'win BRONZE' : 'finish fourth') : winner === 0 ? 'beat' : 'lose to';
  const vs = m.stage === 'gold' || m.stage === 'bronze' ? `vs ${opp.name} (${nation(opp.country).name})` : `${opp.name} (${nation(opp.country).name})`;
  return { ok: true, winner, sets, setScores, summary: `You ${what} ${vs}, ${setScores.map((s) => `${s[0]}-${s[1]}`).join(', ')}.`, matchId: m.id };
}

/** Record a real 3D match. result user-relative: { winner 0|1, sets, setScores, pstats (per sim pid team*7+ri), forfeit? } */
export function sandIntlRecord(c, matchId, result) {
  const ev = c.sandIntl && c.sandIntl.event;
  const m = matchById(c, matchId);
  if (!ev || !m) return { ok: false, reason: 'No such match right now.' };
  if (m.played) return { ok: false, reason: 'That match is already recorded.' };
  if (!ev.userKey || (m.a !== ev.userKey && m.b !== ev.userKey)) return { ok: false, reason: 'Not your match.' };
  const userA = m.a === ev.userKey;
  const opp = userA ? m.b : m.a;
  let winner = result?.winner === 1 ? 1 : 0;
  let sets = Array.isArray(result?.sets) ? [clamp(result.sets[0] | 0, 0, 3), clamp(result.sets[1] | 0, 0, 3)] : [0, 0];
  let setScores = Array.isArray(result?.setScores) ? result.setScores.filter(Array.isArray).map((s) => [clamp(s[0] | 0, 0, 99), clamp(s[1] | 0, 0, 99)]) : [];
  if (result?.forfeit) { winner = 1; if (sets[1] <= sets[0]) sets = [0, 1]; }
  if (sets[winner] <= sets[1 - winner]) sets[winner] = sets[1 - winner] + 1;
  if (!setScores.length) setScores = [winner === 0 ? [21, 17] : [17, 21]];
  const pst = result?.forfeit ? null : result?.pstats;
  const lines = {};
  const rosters = [ev.teams[ev.userKey].roster, ev.teams[opp].roster];
  for (let t = 0; t < 2; t++) for (let ri = 0; ri < 2; ri++) {
    const id = rosters[t][ri];
    const src = Array.isArray(pst) ? (Array.isArray(pst[0]) ? pst[t]?.[ri] : pst[t * 7 + ri]) : pst && typeof pst === 'object' ? pst[t * 7 + ri] : null;
    const l = { kills: 0, aces: 0, blocks: 0, digs: 0, assists: 0, errors: 0 };
    if (src) for (const k of Object.keys(l)) l[k] = clamp(Math.round(Number(src[k]) || 0), 0, 200);
    lines[id] = l;
  }
  applyResult(c, ev, m, { sets: userA ? sets : [sets[1], sets[0]], setScores: userA ? setScores : setScores.map((s) => [s[1], s[0]]), winner: winner === 0 ? ev.userKey : opp, lines }, true);
  if (result?.forfeit) addNews(c, 'result', 'You forfeit the match.', 'bad', [], { user: true });
  return userOut(c, ev, m);
}

/** Quick-sim the user's match (opts.from = { sets, score, setScores } user-relative: finish a half-played match). */
export function sandIntlSimulate(c, matchId, opts = {}) {
  const ev = c.sandIntl && c.sandIntl.event;
  const m = matchById(c, matchId);
  if (!ev || !m || m.played) return { ok: false, reason: 'No match to simulate.' };
  const ctx = ctxOf(ev, m);
  const userA = m.a === ev.userKey;
  if (opts && opts.from && Array.isArray(opts.from.sets)) {
    const L = SAND_LENGTHS[c.settings.matchLength] || SAND_LENGTHS.b21;
    const f = opts.from;
    const num = (v) => clamp(Math.round(Number(v)) || 0, 0, 60);
    const flip = (x) => (userA ? [num(x[0]), num(x[1])] : [num(x[1]), num(x[0])]);
    ctx.bestOf = L.cfg.bestOf; ctx.points = L.cfg.points; ctx.last = L.cfg.lastPoints;
    ctx.start = { sets: flip(f.sets), score: flip(f.score || [0, 0]), setScores: (f.setScores || []).filter(Array.isArray).map(flip) };
  }
  const r = simTeams(c, ev, m, ctx);
  applyResult(c, ev, m, r, !!(opts && opts.from));
  const out = userOut(c, ev, m);
  if (r.lines[c.userPlayerId]) out.myLine = { ...r.lines[c.userPlayerId] };
  return out;
}

// ------------------------------------------------------------------ views
function eventView(c, ev) {
  const side = (k) => (k && ev.teams[k] ? teamSide(c, ev, k) : null);
  const mv = (m) => ({ id: m.id, round: m.round, stage: m.stage, pool: m.pool, label: stageLabelOf(m), a: side(m.a), b: side(m.b), played: m.played, winner: m.winner, sets: m.sets ? [...m.sets] : null,
    setScores: m.setScores ? m.setScores.map((s) => [...s]) : null, isUser: !!ev.userKey && (m.a === ev.userKey || m.b === ev.userKey), real: m.real });
  const pools = ev.pools.map((p) => ({ id: p.id, table: sandPoolTable(ev, p).map((r) => ({ ...side(r.key), w: r.w, l: r.l, sets: `${r.sw}:${r.sl}`, pos: r.rank })), matches: ev.matches.filter((m) => m.pool === p.id).map(mv) }));
  const ko = { qf: [], sf: [], bronze: [], gold: [] };
  for (const m of ev.matches) if (ko[m.stage]) ko[m.stage].push(mv(m));
  const place = ev.userKey ? ev.places[ev.userKey] : null;
  return { season: ev.season, name: ev.name, short: ev.short, done: !!ev.done, round: ev.rounds[ev.ri] || 'done', roundLabel: ev.done ? 'Final standings' : ROUND_LABEL[ev.rounds[ev.ri]], roundNo: Math.min(ev.ri + 1, ev.rounds.length), rounds: ev.rounds.length,
    venueName: info().venueName, blurb: info().blurb, cond: { ...ev.cond }, pools, ko, field: Object.keys(ev.teams).sort((a, b) => ev.teams[a].seed - ev.teams[b].seed).map(side),
    userKey: ev.userKey, userIn: !!ev.userKey, userTeam: side(ev.userKey), userCountry: nationView(c.league.players[c.userPlayerId]?.country),
    userFinish: ev.userKey && place ? finishLabel(place) : null, userOut: !!(ev.userKey && place),
    userMedal: ev.done ? MEDAL_OF[place] || null : null, userLine: ev.stats[c.userPlayerId] ? statLine(ev.stats[c.userPlayerId]) : null,
    medals: ev.medals ? { gold: side(ev.medals.gold), silver: side(ev.medals.silver), bronze: side(ev.medals.bronze) } : null,
    standIns: Object.values(ev.teams).filter((t) => t.standIn).map((t) => ({ ...t.standIn, country: nationView(t.country) })),
    lastResult: ev.lastResult ? { ...ev.lastResult, opponent: side(ev.lastResult.opponent) } : null };
}

/** The running event, or the last finished one. null if none yet. */
export function getSandIntlEvent(c) {
  const S = ensureSandIntl(c);
  if (!S) return null;
  if (S.event) return eventView(c, S.event);
  return S.last ? JSON.parse(JSON.stringify(S.last)) : null;
}

/** Does the national event own the hub right now (it runs, or the cut is made and it opens on the next advance)? */
export function sandIntlOwns(c) {
  const S = c && c.mode === 'sand' ? ensureSandIntl(c) : null;
  if (!S) return false;
  if (c.phase === SAND_INTL_PHASE) return true;
  return c.phase === 'offseason' && sandEventSeason(c.season) && !!(S.cut && S.cut.season === c.season) && !heldThisSeason(c, S);
}

/** Compact summary for the hub strip and cards. */
export function sandIntlHub(c) {
  const S = ensureSandIntl(c);
  if (!S || c.phase === 'retired') return null;
  const inf = info();
  const ns = nextEventSeason(c);
  const me = c.league.players[c.userPlayerId];
  const rows = rankedPairs(c);
  const mine = rows.find((r) => pairPlayers(c, r.pair).some((p) => p && p.id === c.userPlayerId));
  const tenth = rows[CUT_SIZE - 1];
  const out = { name: inf.name, short: inf.short, season: ns, inSeasons: ns - c.season, cutSize: CUT_SIZE, country: nationView(me?.country), medals: S.medals.map((m) => ({ ...m })),
    rank: mine ? mine.rank : null, points: mine ? mine.points : 0, tenthPts: tenth ? tenth.points : 0, gapToCut: mine ? (mine.rank <= CUT_SIZE ? 0 : Math.max(1, (tenth ? tenth.points : 0) - mine.points + 1)) : null };
  out.inCut = !!(mine && mine.rank <= CUT_SIZE);
  const cut = S.cut && S.cut.season === c.season ? cutView(c) : null;
  if (cut) out.cut = cut;
  const ev = S.event;
  if (ev) out.live = { done: ev.done, roundLabel: ev.done ? 'Medals decided' : ROUND_LABEL[ev.rounds[ev.ri]], userIn: !!ev.userKey, next: sandIntlNext(c) };
  const N = out.country.name;
  const when = out.inSeasons === 0 ? 'after this season\'s Tour Finals' : `after the season ${ns} Tour Finals`;
  if (ev) out.text = ev.done ? `The ${ev.name} are over.` : ev.userKey ? `You play for ${N} at the ${ev.name}.` : `Follow the ${ev.name}.`;
  else if (cut) out.text = cut.going ? `Qualified! You play for ${N} at the ${inf.name}.` : cut.userRank ? `Your pair finished #${cut.userRank}. The top ${CUT_SIZE} pairs made the ${inf.short}.` : `No ${inf.short} this time.`;
  else if (out.rank) out.text = out.inCut ? `Your pair is #${out.rank}: hold the top ${CUT_SIZE} to make the ${inf.name} (the cut comes ${when}).` : `Your pair is #${out.rank}. The top ${CUT_SIZE} pairs make the ${inf.name} (the cut comes ${when}).`;
  else out.text = `The top ${CUT_SIZE} pairs of the world ranking make the ${inf.name} (the cut comes ${when}). Find a partner to get ranked.`;
  return out;
}

/** History of the beach events + the user's medals (newest first). */
export function sandIntlHistory(c) {
  const S = ensureSandIntl(c);
  if (!S) return { events: [], medals: [] };
  const nv = (x) => ({ ...x, country: nationView(x.country) });
  return { events: S.history.map((h) => ({ ...h, gold: nv(h.gold), silver: nv(h.silver), bronze: nv(h.bronze) })).reverse(), medals: S.medals.map((m) => ({ ...m, country: nationView(m.country) })).reverse() };
}

/** Hook for the sand hub: hub.summit, and the phase label / headline / actions while the event owns the hub. */
export function decorateSandHub(c, hub) {
  if (!hub || !c || c.mode !== 'sand') return hub;
  try { hub.summit = sandIntlHub(c); } catch { hub.summit = null; }
  const S = c.sandIntl;
  const ev = S && S.event;
  if (c.phase === SAND_INTL_PHASE && ev) {
    const nx = sandIntlNext(c);
    hub.phaseLabel = ev.short;
    hub.headline = ev.done ? `${ev.name}: the medals are decided` : `${ev.name}: ${ROUND_LABEL[ev.rounds[ev.ri]]}`;
    hub.subline = ev.done ? `Gold: ${ev.teams[ev.medals.gold].name} (${nation(ev.teams[ev.medals.gold].country).name}).${ev.userKey ? ` You: ${ev.userFinish}.` : ''}` : (hub.summit && hub.summit.text) || '';
    hub.actions = [{ id: 'advance', label: ev.done ? 'Begin the offseason ▶' : nx ? 'Sim match & next round' : 'Sim the round ▶', primary: true }];
    if (Array.isArray(hub.alerts)) hub.alerts = hub.alerts.filter((a) => a.kind !== 'energy');   // event matches are played fresh
  } else if (sandIntlOwns(c)) {
    hub.actions = [{ id: 'review', label: '🏅 Season review' }, { id: 'advance', label: `To the ${info().short} ▶`, primary: true }];
  }
  return hub;
}
