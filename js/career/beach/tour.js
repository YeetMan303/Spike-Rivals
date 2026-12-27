// Spikeline career, SAND TOUR: the season calendar, tournament entries, draws (qualifier, pools of four,
// quarter-finals, semis, bronze and gold medal matches), the Tour Finals, ranking points and prize money.
import { rnd, rint, chance, clamp, r2, shuffle, pick } from '../state.js';
import { addNews } from '../inbox.js';
import { formatMoney } from '../format.js';
import {
  STOPS, VENUES, VENUE, TIERS, CAL_TIERS, PTS_SHARE, PRIZE_SHARE, FINALS_PTS_SHARE, FINALS_PRIZE_SHARE, MAIN_DRAW, DIRECT, QUAL_SLOTS,
  FINALS_PAIRS, FINALS_NAME, FINALS_VENUE, FINALS_VENUE_ID, placeLabel, TOUR_ABBR,
} from './data.js';
import { SP, PR, pairPlayers, pairName, pairRank, pairRace, rankedPairs, userPair, sandOvr, addChem, pairOvr } from './model.js';
import { simPairMatch } from './sim.js';

// ------------------------------------------------------------------ calendar
const WIND_KMH = [6, 14, 24, 34];
/** Weather for one stop: venue climate plus a roll. */
export function rollConditions(c, venue) {
  const heat = clamp(venue.heat + (rnd(c) < 0.25 ? 1 : 0) - (rnd(c) < 0.25 ? 1 : 0), 0, 3);
  const wind = clamp(venue.wind + (rnd(c) < 0.3 ? 1 : 0) - (rnd(c) < 0.3 ? 1 : 0), 0, 3);
  const dir = wind === 0 ? 0 : (rnd(c) < 0.5 ? -1 : 1);
  return { heat, wind, dir, kmh: WIND_KMH[wind] + rint(c, -3, 3), sand: venue.sand, tempC: 22 + heat * 4 + rint(c, -2, 2) };
}

/** Build the season calendar: 12 stops on 12 different venues (no back-to-back repeats of a region where possible). */
export function makeCalendar(c) {
  const pool = shuffle(c, VENUES.filter((v) => v.id !== FINALS_VENUE_ID).slice());
  // order the stops so the tour loops around the world (fewer long hops), starting in a random region
  const order = [];
  let cur = pick(c, pool);
  order.push(cur); pool.splice(pool.indexOf(cur), 1);
  while (order.length < STOPS && pool.length) {
    pool.sort((x, y) => regionStep(cur.region, x.region) - regionStep(cur.region, y.region) || (rnd(c) - 0.5));
    cur = pool.shift(); order.push(cur);
  }
  c.calendar = order.map((v, i) => {
    const tier = TIERS[CAL_TIERS[i]];
    return { idx: i + 1, venueId: v.id, tier: tier.id, name: `${v.city} ${tier.suffix}`, city: v.city, venue: v.venue, region: v.region,
      cond: rollConditions(c, v), status: 'upcoming', skip: false, userPlace: null, winner: null };
  });
  c.calendar.push({ idx: STOPS + 1, venueId: FINALS_VENUE_ID, tier: 'finals', name: `${FINALS_NAME}`, city: VENUE[FINALS_VENUE_ID].city, venue: FINALS_VENUE,
    region: VENUE[FINALS_VENUE_ID].region, cond: { heat: 1, wind: 1, dir: 1, kmh: 12, sand: 'firm', tempC: 26 }, status: 'upcoming', skip: false, userPlace: null, winner: null, finals: true });
}
const RING = ['NAm', 'SAm', 'MED', 'EUR', 'MEA', 'ASI', 'OCE'];
function regionStep(a, b) { const i = RING.indexOf(a), j = RING.indexOf(b); const d = (j - i + RING.length) % RING.length; return d === 0 ? 0.5 : d; }

export const stopAt = (c, idx) => c.calendar.find((s) => s.idx === idx) || null;

// ------------------------------------------------------------------ entries
/** AI pairs decide to enter a stop (top pairs always play the majors, tired pairs rest). */
function aiWants(c, pr, stop, rank) {
  const [a, b] = pairPlayers(c, pr);
  if (!a || !b) return false;
  if (a.injury && a.injury.weeks > 0 || b.injury && b.injury.weeks > 0) return false;
  const energy = (a.energy + b.energy) / 2;
  let p = stop.tier === 'gold' ? 0.97 : stop.tier === 'silver' ? 0.86 : rank <= 10 ? 0.45 : 0.88;
  if (energy < 50) p *= 0.45;
  else if (energy < 65) p *= 0.8;
  return rnd(c) < p;
}

/**
 * Start a stop: entries, seeding, qualifier. Returns the event object (also stored in c.event).
 * userIn: whether the user's pair enters (false when they skip the stop).
 */
export function startStop(c, stop, userIn) {
  const ranked = rankedPairs(c);
  const up = userPair(c);
  const entries = [];
  for (const row of ranked) {
    if (up && row.pair.id === up.id) { if (userIn) entries.push(row); continue; }
    if (aiWants(c, row.pair, stop, row.rank)) entries.push(row);
  }
  // make sure the draw fills (20 = 12 direct + 8 in the qualifier)
  const need = DIRECT + QUAL_SLOTS * 2;
  if (entries.length < need) {
    for (const row of ranked) {
      if (entries.length >= need) break;
      if (entries.includes(row) || (up && row.pair.id === up.id)) continue;
      const [a, b] = pairPlayers(c, row.pair);
      if (a?.injury || b?.injury) continue;
      entries.push(row);
    }
  }
  entries.sort((x, y) => x.rank - y.rank);
  let list = entries.map((r) => r.pair.id);
  // the user's pair always gets at least a qualifier spot (wildcard)
  if (userIn && up && list.indexOf(up.id) >= need) { list.splice(list.indexOf(up.id), 1); list.splice(need - 1, 0, up.id); }
  const notIn = list.slice(need);
  list = list.slice(0, need);
  const direct = list.slice(0, Math.min(DIRECT, list.length));
  const qual = list.slice(direct.length);
  const ev = {
    stop: stop.idx, kind: 'stop', tier: stop.tier, name: stop.name, venueId: stop.venueId, cond: { ...stop.cond },
    rounds: qual.length >= 2 ? ['Q', 'P1', 'P2', 'P3', 'QF', 'SF', 'F'] : ['P1', 'P2', 'P3', 'QF', 'SF', 'F'],
    ri: 0, direct, qual, main: null, pools: null, matches: [], places: {}, userPairId: userIn && up ? up.id : null,
    seeds: Object.fromEntries(list.map((id, i) => [id, i + 1])), notIn: notIn.length, mid: 0,
  };
  c.event = ev;
  stop.status = 'live';
  if (qual.length >= 2) {
    for (let i = 0; i < Math.floor(qual.length / 2); i++) addMatch(c, ev, 'Q', 'qual', qual[i], qual[qual.length - 1 - i], 'Qualifier');
  } else {
    seedMain(c, ev, direct.concat(qual));
  }
  return ev;
}

/** Start the Tour Finals: the top 8 of the season race, two pools of four, semis, bronze and final. */
export function startFinals(c) {
  const stop = stopAt(c, STOPS + 1);
  const race = rankedPairs(c, 'race').filter((r) => { const [a, b] = pairPlayers(c, r.pair); return a && b; });
  const field = race.slice(0, FINALS_PAIRS).map((r) => r.pair.id);
  const ev = {
    stop: stop.idx, kind: 'finals', tier: 'finals', name: FINALS_NAME, venueId: FINALS_VENUE_ID, cond: { ...stop.cond },
    rounds: ['P1', 'P2', 'P3', 'SF', 'F'], ri: 0, direct: field, qual: [], main: field, matches: [], places: {},
    userPairId: field.includes(userPair(c)?.id) ? userPair(c).id : null, seeds: Object.fromEntries(field.map((id, i) => [id, i + 1])), notIn: 0, mid: 0,
  };
  const pools = [{ id: 'A', pairs: [] }, { id: 'B', pairs: [] }];
  field.forEach((id, i) => { const k = i % 4; pools[k === 0 || k === 3 ? 0 : 1].pairs.push(id); });
  ev.pools = pools;
  c.event = ev;
  stop.status = 'live';
  poolMatches(c, ev);
  return ev;
}

function seedMain(c, ev, main) {
  ev.main = main.slice(0, MAIN_DRAW);
  // snake seeding into 4 pools: A 1,8,9,16 · B 2,7,10,15 · C 3,6,11,14 · D 4,5,12,13
  const pools = ['A', 'B', 'C', 'D'].map((id) => ({ id, pairs: [] }));
  ev.main.forEach((id, i) => { const row = Math.floor(i / 4), k = i % 4; pools[row % 2 === 0 ? k : 3 - k].pairs.push(id); });
  ev.pools = pools.filter((p) => p.pairs.length);
  poolMatches(c, ev);
}

// round robin inside each pool: P1 (1v4, 2v3), P2 (1v3, 2v4), P3 (1v2, 3v4)
const RR = { P1: [[0, 3], [1, 2]], P2: [[0, 2], [1, 3]], P3: [[0, 1], [2, 3]] };
function poolMatches(c, ev) {
  for (const r of ['P1', 'P2', 'P3']) for (const pool of ev.pools) for (const [i, j] of RR[r]) {
    if (pool.pairs[i] && pool.pairs[j]) addMatch(c, ev, r, 'pool', pool.pairs[i], pool.pairs[j], `Pool ${pool.id}`, pool.id);
  }
}

function addMatch(c, ev, round, stage, a, b, label, pool) {
  ev.mid++;
  const m = { id: `s${c.season}e${ev.stop}m${ev.mid}`, round, stage, pool: pool || null, a, b, label, played: false, winnerId: null, sets: null, setScores: null, real: false };
  ev.matches.push(m);
  return m;
}

// ------------------------------------------------------------------ playing rounds
export const currentRound = (ev) => (ev ? ev.rounds[ev.ri] || null : null);
export const roundMatches = (ev, r) => ev.matches.filter((m) => m.round === r);
export function userMatch(c) {
  const ev = c.event;
  if (!ev || !ev.userPairId) return null;
  const r = currentRound(ev);
  return ev.matches.find((m) => m.round === r && !m.played && (m.a === ev.userPairId || m.b === ev.userPairId)) || null;
}
/** Is the user's pair still alive in this event (has a match now or later)? */
export function userAlive(c) {
  const ev = c.event;
  if (!ev || !ev.userPairId) return false;
  return ev.places[ev.userPairId] === undefined;
}

export function matchCtx(c, ev, m) {
  const big = m.stage === 'sf' || m.stage === 'final' || m.stage === 'bronze' || ev.kind === 'finals';
  return { wind: ev.cond.wind, heat: ev.cond.heat, sand: ev.cond.sand, big, bestOf: 3, points: 21, last: 15 };
}

/** Record one finished match (from the quick sim or the 3D engine). res: { winnerId, sets:[a,b], setScores, lines } */
export function applyMatch(c, ev, m, res, real = false) {
  m.played = true; m.real = !!real;
  m.winnerId = res.winnerId;
  m.sets = [res.sets[0], res.sets[1]];
  m.setScores = res.setScores.map((s) => [s[0], s[1]]);
  const heat = ev.cond.heat;
  for (const pid of [m.a, m.b]) {
    const pr = PR(c, pid);
    if (!pr) continue;
    const won = pid === m.winnerId;
    pr.matches++; if (won) pr.wins++; else pr.losses++;
    addChem(c, pr, won ? 1.6 : 0.7);
    for (const p of pairPlayers(c, pr)) {
      if (!p) continue;
      const drain = (5 + heat * 2.2 + (m.setScores.length > 2 ? 3 : 0)) * (p.traits.includes('sunproof') ? 0.65 : 1) * (p.user && c.user.items?.shades ? 0.7 : 1) * (p.traits.includes('iron') ? 0.85 : 1);
      p.energy = r2(clamp(p.energy - drain, 5, 100));
      const l = res.lines?.[p.id] || {};
      for (const k of ['kills', 'aces', 'blocks', 'digs', 'assists', 'errors', 'points']) {
        p.stats.season[k] += l[k] || 0; p.stats.career[k] += l[k] || 0;
      }
      p.stats.season.matches++; p.stats.career.matches++;
      if (won) { p.stats.season.wins++; p.stats.career.wins++; }
      p.form = r2(clamp(p.form * 0.7 + (won ? 0.18 : -0.15), -1, 1));
    }
  }
}

/** Play every unplayed match of the current round (the user's too), then build the next round. */
export function playRound(c) {
  const ev = c.event;
  if (!ev) return { done: true };
  const r = currentRound(ev);
  for (const m of roundMatches(ev, r)) {
    if (m.played) continue;
    const res = simPairMatch(c, m.a, m.b, matchCtx(c, ev, m));
    applyMatch(c, ev, m, res, false);
  }
  return afterRound(c);
}

function poolTable(c, ev, pool) {
  const rows = pool.pairs.map((id) => ({ id, w: 0, l: 0, sw: 0, sl: 0, pf: 0, pa: 0 }));
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  for (const m of ev.matches) {
    if (m.stage !== 'pool' || m.pool !== pool.id || !m.played) continue;
    const A = by[m.a], B = by[m.b];
    if (!A || !B) continue;
    if (m.winnerId === m.a) { A.w++; B.l++; } else { B.w++; A.l++; }
    A.sw += m.sets[0]; A.sl += m.sets[1]; B.sw += m.sets[1]; B.sl += m.sets[0];
    for (const s of m.setScores) { A.pf += s[0]; A.pa += s[1]; B.pf += s[1]; B.pa += s[0]; }
  }
  rows.sort((x, y) => y.w - x.w || (y.sw - y.sl) - (x.sw - x.sl) || (y.pf / Math.max(1, y.pa)) - (x.pf / Math.max(1, x.pa)) || (ev.seeds[x.id] || 99) - (ev.seeds[y.id] || 99));
  return rows;
}
export { poolTable };

const winnerOf = (m) => m.winnerId;
const loserOf = (m) => (m.winnerId === m.a ? m.b : m.a);

function afterRound(c) {
  const ev = c.event;
  const r = currentRound(ev);
  const ms = roundMatches(ev, r);
  if (r === 'Q') {
    for (const m of ms) ev.places[loserOf(m)] = 17;
    const winners = ms.map(winnerOf);
    const odd = ev.qual.length % 2 ? [ev.qual[Math.floor(ev.qual.length / 2)]] : [];
    seedMain(c, ev, ev.direct.concat(winners, odd));
  } else if (r === 'P3') {
    const tables = ev.pools.map((p) => poolTable(c, ev, p));
    if (ev.kind === 'finals') {
      tables.forEach((t) => { if (t[2]) ev.places[t[2].id] = 5; if (t[3]) ev.places[t[3].id] = 7; });
      addMatch(c, ev, 'SF', 'sf', tables[0][0].id, tables[1][1].id, 'Semi-final');
      addMatch(c, ev, 'SF', 'sf', tables[1][0].id, tables[0][1].id, 'Semi-final');
    } else {
      tables.forEach((t) => { if (t[2]) ev.places[t[2].id] = 9; if (t[3]) ev.places[t[3].id] = 13; });
      const T = (i, k) => tables[i] && tables[i][k] ? tables[i][k].id : null;
      // QF1 A1-B2, QF2 C1-D2 -> SF1 ; QF3 B1-A2, QF4 D1-C2 -> SF2
      const qf = [[T(0, 0), T(1, 1)], [T(2, 0), T(3, 1)], [T(1, 0), T(0, 1)], [T(3, 0), T(2, 1)]];
      for (const [a, b] of qf) if (a && b) addMatch(c, ev, 'QF', 'qf', a, b, 'Quarter-final');
    }
  } else if (r === 'QF') {
    for (const m of ms) ev.places[loserOf(m)] = 5;
    const w = ms.map(winnerOf);
    if (w.length >= 4) { addMatch(c, ev, 'SF', 'sf', w[0], w[1], 'Semi-final'); addMatch(c, ev, 'SF', 'sf', w[2], w[3], 'Semi-final'); }
  } else if (r === 'SF') {
    const w = ms.map(winnerOf), l = ms.map(loserOf);
    addMatch(c, ev, 'F', 'final', w[0], w[1], 'Gold medal match');
    addMatch(c, ev, 'F', 'bronze', l[0], l[1], 'Bronze medal match');
  } else if (r === 'F') {
    const fin = ms.find((m) => m.stage === 'final'), br = ms.find((m) => m.stage === 'bronze');
    if (fin) { ev.places[winnerOf(fin)] = 1; ev.places[loserOf(fin)] = 2; }
    if (br) { ev.places[winnerOf(br)] = 3; ev.places[loserOf(br)] = 4; }
  }
  ev.ri++;
  if (ev.ri >= ev.rounds.length) return { done: true };
  return { done: false };
}

/** Points and prize money for a finish. */
export function payout(tier, place) {
  const t = TIERS[tier];
  const ps = tier === 'finals' ? FINALS_PTS_SHARE : PTS_SHARE;
  const ms = tier === 'finals' ? FINALS_PRIZE_SHARE : PRIZE_SHARE;
  return { pts: Math.round(t.pts * (ps[place] ?? 0)), prize: Math.round(t.purse * (ms[place] ?? 0) / 100) * 100 };
}

/**
 * Close the event: points, prize money, medals, news, partner reactions are handled by the caller.
 * Returns { userPlace, userPts, userPrize, winnerId }.
 */
export function finishEvent(c) {
  const ev = c.event;
  const stop = stopAt(c, ev.stop);
  const out = { userPlace: null, userPts: 0, userPrize: 0, winnerId: null, name: ev.name, tier: ev.tier };
  for (const [pid, place] of Object.entries(ev.places)) {
    const pr = PR(c, pid);
    if (!pr) continue;
    const { pts, prize } = payout(ev.tier, place);
    pr.events++;
    for (const p of pairPlayers(c, pr)) {
      if (!p) continue;
      p.points.push({ s: c.season, w: ev.stop, pts, pl: place });
      p.stats.season.events++; p.stats.career.events++;
      if (place <= 3) { p.stats.season.medals++; p.stats.career.medals++; }
      if (place === 1) { p.stats.season.titles++; p.stats.career.titles++; }
      p.earn = p.earn || { season: 0, career: 0 };
      p.earn.season += prize / 2; p.earn.career += prize / 2;
      if (p.user && prize > 0) { c.user.cash += prize / 2; if (c.user.income) { c.user.income.season += prize / 2; c.user.income.career += prize / 2; } }
    }
    if (place === 1) out.winnerId = pid;
    if (pid === ev.userPairId) { out.userPlace = place; out.userPts = pts; out.userPrize = prize / 2; }
    // chemistry: deep runs bond, early exits sting
    addChem(c, pr, place <= 3 ? 3 : place <= 5 ? 1.5 : place >= 13 ? -2 : 0);
  }
  stop.status = 'done';
  stop.userPlace = out.userPlace;
  stop.winner = out.winnerId ? pairName(c, PR(c, out.winnerId)) : null;
  stop.winnerId = out.winnerId;
  stop.final = (() => { const f = ev.matches.find((m) => m.stage === 'final'); return f ? { a: pairName(c, PR(c, f.a)), b: pairName(c, PR(c, f.b)), sets: f.sets } : null; })();
  if (out.winnerId) {
    const wp = PR(c, out.winnerId);
    const f = ev.matches.find((m) => m.stage === 'final');
    const score = f ? f.setScores.map((s) => (f.winnerId === f.a ? `${s[0]}-${s[1]}` : `${s[1]}-${s[0]}`)).join(', ') : '';
    const mine = out.winnerId === ev.userPairId;
    addNews(c, 'playoff', `${ev.kind === 'finals' ? '🏆 ' : ''}${pairName(c, wp)} ${mine ? '(you!) ' : ''}win the ${ev.name}${score ? ' (' + score + ')' : ''}.`, mine ? 'good' : 'info', [], mine ? { user: true } : undefined);
    c.history.events = c.history.events || [];
    c.history.events.push({ season: c.season, stop: ev.stop, name: ev.name, tier: ev.tier, winner: pairName(c, wp), winnerCountry: wp.country, user: mine });
    if (c.history.events.length > 40) c.history.events.splice(0, c.history.events.length - 40);
  }
  if (out.userPlace) {
    addNews(c, 'result', `${ev.name}: you finish ${placeLabel(out.userPlace).toLowerCase()}${out.userPts ? ` (+${out.userPts} pts${out.userPrize ? ', ' + formatMoney(out.userPrize) : ''})` : ''}.`, out.userPlace <= 3 ? 'good' : out.userPlace >= 13 ? 'bad' : 'info', [], { user: true });
  }
  c.lastEvent = { stop: ev.stop, name: ev.name, tier: ev.tier, userPlace: out.userPlace, userPts: out.userPts, userPrize: out.userPrize, winner: stop.winner,
    medals: ev.matches.filter((m) => m.stage === 'final' || m.stage === 'bronze').map((m) => ({ stage: m.stage, w: pairName(c, PR(c, m.winnerId)), l: pairName(c, PR(c, loserOf(m))) })) };
  c.event = null;
  return out;
}

/** Event label for the ranking ticker. */
export const tourLabel = (c) => `${TOUR_ABBR} Season ${c.season}`;
export { pairRank, pairRace, sandOvr, pairOvr };
