// Spikeline career, SAND TOUR: the season machine. preseason -> 12 tour stops (enter or skip each; qualifier,
// pools, quarters, semis, medal matches) -> the Tour Finals for the top 8 of the season race -> season review
// (awards) -> offseason (aging, retirements, rookies, partner moves, sponsors) -> next season. Unlimited seasons.
import { RATING_KEYS } from '../../data/teams.js';
import { rnd, rint, chance, clamp, r2, rrange, pick } from '../state.js';
import { addNews } from '../inbox.js';
import { formatMoney } from '../format.js';
import { STOPS, COUNTRIES, ROLES, TIERS, hops, VENUE, FINALS_VENUE, FINALS_NAME, WORKLOADS, placeLabel, TOUR_NAME } from './data.js';
import { SP, PR, userP, userPair, partnerOf, pairPlayers, pairName, sandOvr, sandOvrCaps, makeSandPlayer, rankedPairs, rankedPlayers, rankPoints,
  racePoints, pairRank, pairRace, trimPoints, pairTeamLook, pairOvr, surname, emptyStats, splitPair, addChem, kitClash } from './model.js';
import { makeCalendar, stopAt, startStop, startFinals, playRound, userMatch, userAlive, finishEvent, currentRound, applyMatch, matchCtx } from './tour.js';
import { simPairMatch, effRatings } from './sim.js';
import { aiPairMoves, repairFree, ensureFreePool, autoPartner, partnerReact, partnerLeaves } from './partner.js';
import * as ath from './athlete.js';
import * as deals from '../deals.js'; // [deals]
import { sandIntlStep, sandCut } from '../intlsand.js'; // [intl] national-team beach event
import { SAND_INTL_PHASE, INTL_EVENTS } from '../intldata.js'; // [intl]

export const SAND_LENGTHS = {
  bquick: { label: 'Quick · 1 set to 15', cfg: { bestOf: 1, points: 15, lastPoints: 15 } },
  b21: { label: '1 set to 21', cfg: { bestOf: 1, points: 21, lastPoints: 21 } },
  bbo3: { label: 'Best of 3 (21, 21, 15)', cfg: { bestOf: 3, points: 21, lastPoints: 15 } },
};
export const SAND_PHASE_LABEL = { preseason: 'Preseason', tour: 'On tour', finals: 'Tour Finals', offseason: 'Season review', retired: 'Retired' };
SAND_PHASE_LABEL[SAND_INTL_PHASE] = INTL_EVENTS.beach.short; // [intl]

// ------------------------------------------------------------------ creation
export function newSandCareer(opts = {}) {
  const division = opts.division === 'girls' ? 'girls' : 'boys';
  const seed = Number.isFinite(Number(opts.seed)) ? (Number(opts.seed) >>> 0) : 7654321;
  const c = {
    schemaVersion: 2, mode: 'sand', role: 'player', division, seed,
    rng: (seed ^ 0x2c1b3c6d) >>> 0 || 1,
    season: 1, week: 0, phase: 'preseason', ids: {},
    settings: { matchLength: SAND_LENGTHS[opts.matchLength] ? opts.matchLength : 'b21', difficulty: ['easy', 'normal', 'pro'].includes(opts.difficulty) ? opts.difficulty : 'normal' },
    league: { players: {}, pairs: {}, retired: [] },
    calendar: [], event: null, lastEvent: null,
    news: [], events: [], userTeamId: null, userPlayerId: null, user: {},
    history: { champions: [], seasons: [], awards: [], events: [], hallOfFame: [], records: {} },
    pendingMatch: null, lastResult: null, review: null,
  };
  buildPool(c, opts.player?.country || opts.country);
  ath.setupAthlete(c, { ...(opts.player || {}), country: opts.player?.country || opts.country || 'USA' });
  seedRankings(c);
  makeCalendar(c);
  ath.maybeSponsorOffers(c, 1); // a local brand from your college town
  addNews(c, 'league', `${TOUR_NAME} season 1: 12 stops around the world and the Tour Finals at ${FINALS_VENUE}.`, 'info');
  return c;
}

/** The tour pool: ~90 players in pairs by country, plus a few free agents. */
function buildPool(c, userCountry) {
  for (const co of COUNTRIES) {
    const n = co.w + (co.id === userCountry ? 6 : 0);
    for (let i = 0; i < n; i++) {
      const role = i % 2 === 0 ? 'blocker' : 'defender';
      const star = rnd(c) < 0.12;
      makeSandPlayer(c, { role, country: co.id, age: rint(c, 22, 35), ovr: star ? rint(c, 72, 80) : rint(c, 52, 72) });
    }
  }
  repairFree(c);
}

/** Fake a previous season of results so season 1 starts with a ranking. */
function seedRankings(c) {
  const rows = Object.values(c.league.pairs).map((pr) => ({ pr, o: pairOvr(c, pr) + rrange(c, -4, 4) })).sort((a, b) => b.o - a.o);
  rows.forEach((r, i) => {
    const pts = Math.max(30, Math.round(2600 * Math.pow(0.9, i) + rrange(c, -60, 60)));
    for (const p of pairPlayers(c, r.pr)) if (p && !p.user) {
      for (let k = 0; k < 6; k++) p.points.push({ s: 0, w: 1 + k * 2, pts: Math.round(pts / 12) });
    }
  });
}

// ------------------------------------------------------------------ fixtures
export function nextFixture(c) {
  const m = userMatch(c);
  if (!m) return null;
  return fixtureView(c, m);
}

const ROUND_LABEL = { Q: 'Qualifier', P1: 'Pool play · match 1', P2: 'Pool play · match 2', P3: 'Pool play · match 3', QF: 'Quarter-final', SF: 'Semi-final', F: 'Medal match' };
export function fixtureView(c, m) {
  const ev = c.event;
  const up = userPair(c);
  const oppId = m.a === up.id ? m.b : m.a;
  const opp = PR(c, oppId);
  const v = VENUE[ev.venueId];
  const rankOf = Object.fromEntries(rankedPairs(c).map((r) => [r.pair.id, r.rank]));
  const side = (pr) => ({ pairId: pr.id, ...pairTeamLook(c, pr, pr.id !== up.id && kitClash(up, pr)), ovr: pairOvr(c, pr), seed: ev.seeds[pr.id] || null, rank: rankOf[pr.id] || null, chemistry: Math.round(pr.chemistry),
    players: pairPlayers(c, pr).map((p) => ({ id: p.id, name: p.name, role: p.role, ovr: sandOvr(p), energy: Math.round(p.energy), country: p.country, num: p.num })) });
  const stageLabel = m.stage === 'final' ? (ev.kind === 'finals' ? 'Tour Finals · Gold medal match' : 'Gold medal match') : m.stage === 'bronze' ? 'Bronze medal match' : `${ROUND_LABEL[m.round] || m.label}${m.pool ? ' · Pool ' + m.pool : ''}`;
  return { id: m.id, eventName: ev.name, tier: ev.tier, kind: ev.kind, round: m.round, stage: m.stage, stageLabel, label: m.label,
    venue: ev.kind === 'finals' ? 'finals' : 'beach', venueName: ev.kind === 'finals' ? FINALS_VENUE : (v?.venue || ev.name), city: v?.city || '',
    cond: { ...ev.cond }, me: side(up), opponent: side(opp), opponentId: oppId, notes: conditionNotes(c, ev.cond, up, opp), big: m.stage === 'sf' || m.stage === 'final' || m.stage === 'bronze' || ev.kind === 'finals' };
}

export function windWord(w) { return ['Calm', 'Breezy', 'Windy', 'Gusty'][w] || 'Calm'; }
export function heatWord(h) { return ['Mild', 'Warm', 'Hot', 'Scorching'][h] || 'Warm'; }
/** Pre-match notes: what the weather and sand mean for this match. */
export function conditionNotes(c, cond, up, opp) {
  const out = [];
  const me = userP(c);
  if (cond.wind >= 2) out.push(`💨 ${windWord(cond.wind)}, ${cond.kmh} km/h crosswind: the ball drifts ${cond.dir > 0 ? 'right' : 'left'} on every flight. Aim a little ${cond.dir > 0 ? 'left' : 'right'}; float serves dance.`);
  else if (cond.wind === 1) out.push(`🍃 Light breeze (${cond.kmh} km/h): a small ${cond.dir > 0 ? 'rightward' : 'leftward'} drift on long balls.`);
  else out.push('🍃 Calm air: clean conditions for big jump serves.');
  if (cond.heat >= 2) out.push(`☀️ ${heatWord(cond.heat)} (${cond.tempC}°C): every match drains more energy. ${c.user.items?.shades ? 'Your shades help.' : 'Pro shades would help.'}`);
  if (cond.sand === 'deep') out.push('🏝 Deep, soft sand: lower jumps and slower first steps. Defenders and short rallies win here.');
  else if (cond.sand === 'firm') out.push('🏝 Firm, packed sand: big jumps, fast courts. Blockers love it.');
  if (me && me.traits.includes('windreader') && cond.wind >= 2) out.push('🧭 Wind Reader: you barely notice it.');
  const oppP = pairPlayers(c, opp);
  const bigBlock = oppP.find((p) => p && p.role === 'blocker' && p.ratings.block >= 7.8);
  if (bigBlock) out.push(`🧱 ${surname(bigBlock.name)} blocks big (${bigBlock.ratings.block.toFixed(1)}): shoot around the hands or tip.`);
  const tired = oppP.find((p) => p && p.energy < 55);
  if (tired) out.push(`🥵 ${surname(tired.name)} looks tired (energy ${Math.round(tired.energy)}).`);
  if (up && up.chemistry < 42) out.push(`🤝 Your pair is new (chemistry ${Math.round(up.chemistry)}): expect a few mix-ups.`);
  return out;
}

/** Wind for the 3D engine: a small sideways push in world x (team 0 sees +x as screen right). */
export function windCfg(cond) {
  const mag = [0, 0.16, 0.3, 0.42][cond.wind || 0];
  if (!mag) return null;
  return { x: r2((cond.dir || 1) * mag), z: r2(((cond.kmh || 0) % 2 ? 1 : -1) * mag * 0.15) };
}

/** Teams for createSession: user pair first. Roster 0 = defender (beach Player 1), 1 = blocker (Player 2), the rest sit out. */
export function matchTeams(c, fx) {
  const ev = c.event;
  const m = ev && ev.matches.find((x) => x.id === (fx?.id || fx));
  if (!m) return null;
  const up = userPair(c);
  const opp = PR(c, m.a === up.id ? m.b : m.a);
  const ctx = matchCtx(c, ev, m);
  return [teamShape(c, up, ctx), teamShape(c, opp, ctx, kitClash(up, opp))];
}
function teamShape(c, pr, ctx, alt = false) {
  const look = pairTeamLook(c, pr, alt);
  const chem = ((pr.chemistry ?? 50) - 50) / 50 * 0.35;
  const ps = pairPlayers(c, pr);
  const mk = (p, pos) => {
    const r = effRatings(c, p, ctx);
    const ratings = {};
    for (const k of RATING_KEYS) ratings[k] = r2(clamp(r[k] + chem, 1, 10));
    return { name: p.name, num: p.num, pos, look: { ...p.look }, ratings };
  };
  const roster = [mk(ps[0], 'S'), mk(ps[1], 'OH')];
  const fillPos = ['MB', 'OPP', 'OH', 'MB', 'L'];
  for (const pos of fillPos) roster.push({ ...mk(ps[roster.length % 2], pos), name: roster[roster.length % 2].name });
  return { id: pr.id, name: look.name, abbr: look.abbr, colors: look.colors, style: look.style, liberoColor: look.liberoColor, division: c.division,
    roster, careerIds: [ps[0].id, ps[1].id], careerPairId: pr.id };
}

export function matchConfig(c, fx) {
  const ev = c.event;
  const L = SAND_LENGTHS[c.settings.matchLength] || SAND_LENGTHS.b21;
  const cfg = { ...L.cfg, beach: true, difficulty: c.settings.difficulty, division: c.division, venue: ev && ev.kind === 'finals' ? 'finals' : 'beach', firstServe: 0, bigCourt: false };
  const w = ev ? windCfg(ev.cond) : null;
  if (w) cfg.wind = w;
  return cfg;
}
export function matchHumans(c) {
  const me = userP(c);
  return [{ hid: 'me', name: me ? me.name : 'You', team: 0, mode: 'lock', pos: ROLES[me?.role || 'defender'].lockPos }];
}

/** Record a real 3D match. result user-relative: winner 0 = user. pstats per sim pid (team*7 + ri). */
export function recordUserMatch(c, fixtureId, result) {
  const ev = c.event;
  const m = ev && ev.matches.find((x) => x.id === fixtureId);
  if (!m) return { ok: false, reason: 'No such match right now.' };
  if (m.played) return { ok: false, reason: 'That match is already recorded.' };
  const up = userPair(c);
  if (!up || (m.a !== up.id && m.b !== up.id)) return { ok: false, reason: 'Not your match.' };
  const userIsA = m.a === up.id;
  const oppId = userIsA ? m.b : m.a;
  let sets = Array.isArray(result?.sets) ? [result.sets[0] | 0, result.sets[1] | 0] : [0, 0];
  let setScores = Array.isArray(result?.setScores) ? result.setScores.map((s) => [s[0] | 0, s[1] | 0]) : [];
  let winner = result?.winner === 1 ? 1 : 0;
  if (result?.forfeit) { winner = 1; if (sets[1] <= sets[0]) sets = [0, 1]; }
  if (sets[0] === sets[1]) sets[winner] += 1;
  if (!setScores.length) setScores = [winner === 0 ? [21, 17] : [17, 21]];
  const lines = {};
  const ps = [pairPlayers(c, up), pairPlayers(c, PR(c, oppId))];
  const pst = result?.pstats;
  for (let t = 0; t < 2; t++) for (let ri = 0; ri < 2; ri++) {
    const p = ps[t][ri];
    if (!p) continue;
    const src = Array.isArray(pst) ? (Array.isArray(pst[0]) ? pst[t]?.[ri] : pst[t * 7 + ri]) : null;
    const l = { kills: 0, aces: 0, blocks: 0, digs: 0, assists: 0, errors: 0 };
    if (src) for (const k of Object.keys(l)) l[k] = Math.max(0, src[k] | 0);
    l.points = l.kills + l.aces + l.blocks;
    lines[p.id] = l;
  }
  const res = { winnerId: winner === 0 ? up.id : oppId, sets: userIsA ? sets : [sets[1], sets[0]], setScores: userIsA ? setScores : setScores.map((s) => [s[1], s[0]]), lines };
  applyMatch(c, ev, m, res, true);
  if (result?.forfeit) { const me = userP(c); if (me) me.morale = clamp(me.morale - 4, 0, 100); addChem(c, up, -2); }
  const summary = summaryText(c, m, up.id);
  c.lastResult = { matchId: m.id, summary, real: true };
  return { ok: true, summary, result: { winner, sets, setScores } };
}

/** Quick-sim the user's match (full length, or finish from a score under the career's match length). */
export function simulateUserMatch(c, fixtureId, opts = {}) {
  const ev = c.event;
  const m = ev && ev.matches.find((x) => x.id === fixtureId);
  if (!m || m.played) return { ok: false, reason: 'No match to simulate.' };
  const up = userPair(c);
  if (!up) return { ok: false, reason: 'You have no partner.' };
  const userIsA = m.a === up.id;
  const ctx = matchCtx(c, ev, m);
  if (opts.from) {
    const L = SAND_LENGTHS[c.settings.matchLength] || SAND_LENGTHS.b21;
    const f = opts.from;
    const flip = (x) => (userIsA ? [x[0], x[1]] : [x[1], x[0]]);
    ctx.bestOf = L.cfg.bestOf; ctx.points = L.cfg.points; ctx.last = L.cfg.lastPoints;
    ctx.start = { sets: flip(f.sets || [0, 0]), score: flip(f.score || [0, 0]), setScores: (f.setScores || []).map(flip) };
  }
  const res = simPairMatch(c, m.a, m.b, ctx);
  applyMatch(c, ev, m, res, false);
  const winner = res.winnerId === up.id ? 0 : 1;
  const sets = userIsA ? res.sets : [res.sets[1], res.sets[0]];
  const setScores = userIsA ? res.setScores : res.setScores.map((s) => [s[1], s[0]]);
  const summary = summaryText(c, m, up.id);
  const me = userP(c);
  const myLine = res.lines[me.id] || {};
  const top = Object.entries(res.lines).sort((a, b) => b[1].points - a[1].points).slice(0, 2).map(([id, l]) => ({ name: SP(c, id)?.name, line: `${l.kills} kills, ${l.aces} aces, ${l.blocks} blocks, ${l.digs} digs` }));
  c.lastResult = { matchId: m.id, summary, real: false };
  return { ok: true, winner, sets, setScores, stats: [], myLine, summary, topPerformers: top };
}

function summaryText(c, m, upId) {
  const won = m.winnerId === upId;
  const opp = PR(c, m.a === upId ? m.b : m.a);
  const sc = m.setScores.map((s) => (m.a === upId ? `${s[0]}-${s[1]}` : `${s[1]}-${s[0]}`)).join(', ');
  const what = m.stage === 'final' ? (won ? 'win GOLD' : 'take silver') : m.stage === 'bronze' ? (won ? 'win BRONZE' : 'finish fourth') : won ? 'beat' : 'lose to';
  return m.stage === 'final' || m.stage === 'bronze' ? `You ${what} vs ${pairName(c, opp)} (${sc}).` : `You ${what} ${pairName(c, opp)} (${sc}).`;
}

// ------------------------------------------------------------------ advance
/**
 * Move the career forward one step. Between stops: travel and enter (or skip) the next stop. During a stop:
 * play the next round (your match is simulated if you did not play it); once you are out, the rest of the stop
 * is simulated. After stop 12: the Tour Finals. After the Finals: the season review, then the offseason.
 */
export function advance(c) {
  const events = [];
  const say = (text, tone = 'info', kind = 'info') => events.push({ kind, text, tone });
  if (c.phase === 'retired') return { ok: true, events, phase: c.phase };
  if (sandIntlStep(c, say)) return { ok: true, events, phase: c.phase }; // [intl] the national beach event (opens / plays a round); when over, the offseason runs
  if (c.phase === 'offseason') { offseason(c, say); return { ok: true, events, phase: c.phase }; }
  if (c.event) {
    const ev = c.event;
    if (userAlive(c)) {
      const r = currentRound(ev);
      const um = userMatch(c);
      if (um && !um.played) { const res = simPairMatch(c, um.a, um.b, matchCtx(c, ev, um)); applyMatch(c, ev, um, res, false); }
      const out = playRound(c);
      roundNews(c, ev, r, say);
      if (out.done) closeEvent(c, say);
    } else {
      let guard = 0;
      while (c.event && guard++ < 10) { const out = playRound(c); if (out.done) closeEvent(c, say); }
    }
    return { ok: true, events, phase: c.phase };
  }
  // between stops
  if (c.phase === 'preseason') { c.phase = 'tour'; }
  if (c.phase === 'finals' || c.week >= STOPS) {
    c.phase = 'finals'; c.week = STOPS + 1;
    const ev = startFinals(c);
    if (ev.userPairId) say(`You qualified for the ${FINALS_NAME}! ${FINALS_VENUE} is sold out.`, 'good', 'playoff');
    else {
      say(`You missed the ${FINALS_NAME} (top 8 of the season race only). The best pairs battle it out.`, 'bad', 'playoff');
      let guard = 0;
      while (c.event && guard++ < 10) { const out = playRound(c); if (out.done) closeEvent(c, say); }
    }
    return { ok: true, events, phase: c.phase };
  }
  const stop = stopAt(c, c.week + 1);
  if (!stop) { c.phase = 'finals'; return { ok: true, events, phase: c.phase }; }
  c.week = stop.idx;
  const me = userP(c);
  if (stop.skip || me?.injury && me.injury.weeks > 1) {
    // rest week: go home, recover, the stop runs without you
    const why = stop.skip ? 'You skip' : 'Injured: you miss';
    c.user.location = c.user.home;
    say(`${why} the ${stop.name} and rest at home.`, 'info', 'result');
    startStop(c, stop, false);
    let guard = 0;
    while (c.event && guard++ < 10) { const out = playRound(c); if (out.done) closeEvent(c, say, true); }
    return { ok: true, events, phase: c.phase };
  }
  if (!userPair(c)) { const pr = autoPartner(c); if (pr) say(`You sign up with ${partnerOf(c, userP(c))?.name} for the ${stop.name}.`, 'info', 'signing'); }
  // travel
  const h = hops(c.user.location, stop.region);
  const travelMult = [1, 0.7, 0.4][c.user.items?.travel || 0];
  const tired = Math.round((3 + h * 5) * travelMult);
  me.energy = r2(clamp(me.energy - tired, 5, 100));
  const cost = ath.travelCost(h) + ath.upkeepPerStop(c) + TIERS[stop.tier].fee;
  ath.spend(c, cost, `${stop.city} trip`);
  c.user.location = stop.region;
  const mate = partnerOf(c, me);
  if (mate) mate.energy = r2(clamp(mate.energy - Math.round((3 + h * 5) * 0.8), 5, 100));
  const ev = startStop(c, stop, true);
  const seed = ev.seeds[ev.userPairId];
  say(`${stop.name}: ${seed <= 12 ? `you are seeded #${seed}` : 'you play the qualifier'}. Travel: -${tired} energy, ${formatMoney(cost)} costs.`, 'info', 'result');
  return { ok: true, events, phase: c.phase };
}

function roundNews(c, ev, r, say) {
  const up = ev.userPairId;
  const m = ev.matches.find((x) => x.round === r && (x.a === up || x.b === up));
  if (!m) return;
  const won = m.winnerId === up;
  const opp = PR(c, m.a === up ? m.b : m.a);
  const sc = m.setScores.map((s) => (m.a === up ? `${s[0]}-${s[1]}` : `${s[1]}-${s[0]}`)).join(', ');
  say(`${m.label}: ${won ? 'W' : 'L'} vs ${pairName(c, opp)} (${sc})`, won ? 'good' : 'bad', 'result');
  if (ev.places[up]) say(`You finish ${placeLabel(ev.places[up]).toLowerCase()} at the ${ev.name}.`, ev.places[up] <= 3 ? 'good' : 'info', 'result');
}

/** End of a stop or the Finals: payouts, reputation, partner mood, training week, sponsors, AI moves. */
function closeEvent(c, say, skipped = false) {
  const ev = c.event;
  const seed = ev.seeds[ev.userPairId] || 20;
  const kind = ev.kind;
  const out = finishEvent(c);
  if (out.userPlace) {
    const d = ath.repAfterEvent(c, out.userPlace, out.tier);
    if (out.userPlace <= 3) say(`${out.userPlace === 1 ? '🥇 Gold' : out.userPlace === 2 ? '🥈 Silver' : '🥉 Bronze'} at the ${out.name}! +${out.userPts} pts, ${formatMoney(out.userPrize)}.`, 'good', 'award');
    else say(`${out.name}: ${placeLabel(out.userPlace)} (+${out.userPts} pts${out.userPrize ? ', ' + formatMoney(out.userPrize) : ''}).`, out.userPlace >= 13 ? 'bad' : 'info', 'result');
    void d;
    const react = partnerReact(c, out.userPlace, seed);
    if (react === 'left') say('Your partner has had enough and leaves the pair. Find a new partner before the next stop.', 'bad', 'signing');
    else if (react === 'unhappy') say(`${partnerOf(c, userP(c))?.name || 'Your partner'} is frustrated with the results.`, 'bad', 'signing');
  }
  if (kind === 'finals') { seasonReview(c, say); return; }
  ath.weeklyTraining(c, skipped);
  const sp = ath.paySponsors(c);
  if (sp > 0 && !skipped) void sp;
  deals.weekly(c, { week: c.week }); // [deals] duties of this stop, followers, bonuses, new offers, press (was: a random offer)
  for (const n of aiPairMoves(c, 'mid')) addNews(c, 'signing', n, 'info');
  ensureFreePool(c);
  ath.expireEvents(c);
  ath.maybeEvent(c);
  if (c.week >= STOPS) { c.phase = 'finals'; say(`The regular tour is over. The top ${8} of the season race go to the ${FINALS_NAME}.`, 'info', 'playoff'); }
  if (c.user.cash < -15000) {
    for (const id of ['coach', 'physio', 'travel']) if (c.user.items[id] > 0) { c.user.items[id]--; say('Money is tight: you cut back your travelling team.', 'bad', 'info'); break; }
  }
}

// ------------------------------------------------------------------ season review & offseason
function seasonReview(c, say) {
  const s = c.season;
  const race = rankedPairs(c, 'race');
  const players = Object.values(c.league.players).filter((p) => !p.retired && p.stats.season.matches > 0);
  const best = (arr, f) => arr.reduce((b, x) => (!b || f(x) > f(b) ? x : b), null);
  const champ = c.history.events.filter((e) => e.season === s && e.tier === 'finals').slice(-1)[0];
  const champPair = (() => { const st = stopAt(c, STOPS + 1); return st && st.winnerId ? PR(c, st.winnerId) : null; })();
  const aw = [];
  const give = (award, p, line) => { if (!p) return; p.awards.push({ season: s, award }); aw.push({ award, playerId: p.id, name: p.name, country: p.country, line, user: !!p.user }); };
  const poy = best(players, (p) => racePoints(c, p) + p.stats.season.points * 0.5 + p.stats.season.titles * 80);
  give('Player of the Year', poy, poy ? `${racePoints(c, poy)} race pts, ${poy.stats.season.titles} titles` : '');
  give('Best Blocker', best(players.filter((p) => p.role === 'blocker'), (p) => p.stats.season.blocks / Math.max(6, p.stats.season.matches) * 10 + p.stats.season.blocks * 0.05), '');
  give('Best Defender', best(players.filter((p) => p.role === 'defender'), (p) => p.stats.season.digs / Math.max(6, p.stats.season.matches) * 10 + p.stats.season.digs * 0.02), '');
  give('Best Server', best(players, (p) => p.stats.season.aces), '');
  const rook = best(players.filter((p) => p.rookieSeason === s || (p.user && s === 1)), (p) => racePoints(c, p) + sandOvr(p));
  give('Rookie of the Year', rook, rook ? `${racePoints(c, rook)} race pts` : '');
  for (const a of aw) {
    const p = SP(c, a.playerId);
    if (a.award === 'Best Blocker') a.line = `${p.stats.season.blocks} blocks`;
    if (a.award === 'Best Defender') a.line = `${p.stats.season.digs} digs`;
    if (a.award === 'Best Server') a.line = `${p.stats.season.aces} aces`;
  }
  const toy = race[0]?.pair;
  if (toy) for (const p of pairPlayers(c, toy)) if (p) p.awards.push({ season: s, award: 'Team of the Year' });
  if (champPair) for (const p of pairPlayers(c, champPair)) if (p) p.awards.push({ season: s, award: 'Tour Finals champion' });
  c.history.awards.push({ season: s, list: aw, teamOfYear: toy ? pairName(c, toy) : null });
  if (c.history.awards.length > 30) c.history.awards.shift();
  const fin = stopAt(c, STOPS + 1)?.final;
  c.history.champions.push({ season: s, pairName: champPair ? pairName(c, champPair) : (champ?.winner || '?'), country: champPair?.country || champ?.winnerCountry || '',
    runnerUp: fin ? (fin.a === (champPair && pairName(c, champPair)) ? fin.b : fin.a) : '', user: !!(champPair && pairPlayers(c, champPair).some((p) => p?.user)) });
  // the user's season line
  const me = userP(c);
  const wr = rankedPairs(c);
  const myRow = wr.find((r) => r.pair.id === me?.pairId);
  const myRace = race.find((r) => r.pair.id === me?.pairId);
  const line = me ? { season: s, rank: myRow ? myRow.rank : null, race: myRace ? myRace.rank : null, partner: partnerOf(c, me)?.name || '–', titles: me.stats.season.titles, medals: me.stats.season.medals,
    wins: me.stats.season.wins, matches: me.stats.season.matches, earnings: Math.round(me.earn?.season || 0), finals: stopAt(c, STOPS + 1)?.userPlace || null, ovr: sandOvr(me) } : null;
  if (line) c.history.seasons.push(line);
  c.review = { season: s, awards: aw, champion: champPair ? pairName(c, champPair) : null, championCountry: champPair?.country || '', teamOfYear: toy ? pairName(c, toy) : null,
    me: line, sponsorLines: [], top: race.slice(0, 10).map((r) => ({ rank: r.rank, name: pairName(c, r.pair), country: r.pair.country, points: r.points, isUser: r.pair.id === me?.pairId })) };
  if (me) for (const a of aw.filter((x) => x.user)) say(`🏅 You win ${a.award}!`, 'good', 'award');
  if (champPair) say(`🏆 ${pairName(c, champPair)} are the season ${s} Tour Finals champions.`, champPair && pairPlayers(c, champPair).some((p) => p?.user) ? 'good' : 'info', 'playoff');
  c.review.sponsorLines = ath.sponsorSeasonEnd(c);
  sandCut(c, say); // [intl] event seasons: the top-10 pairs qualify for the national beach event
  c.phase = 'offseason';
}

const PEAK = { early: 27, normal: 29, late: 31 };
function retireChance(p) {
  const o = sandOvr(p);
  if (p.age >= 41) return 1;
  if (p.age < 32) return !p.pairId && p.age >= 30 && o < 52 ? 0.25 : 0;
  let pr = 0.05 + (p.age - 32) * 0.11 + (o < 56 ? 0.15 : 0) - (o > 76 ? 0.07 : 0);
  if (!p.pairId) pr += 0.2;
  return clamp(pr, 0, 1);
}

/** Offseason: season lines, aging, retirements, rookies, partner moves, sponsors, then the next season's preseason. */
function offseason(c, say) {
  const me = userP(c);
  const ranks = Object.fromEntries(rankedPairs(c).map((r) => [r.pair.id, r.rank]));
  const retiring = [];
  for (const p of Object.values(c.league.players)) {
    const pr = PR(c, p.pairId);
    const st = p.stats.season;
    const line = { season: c.season, age: p.age, ovr: sandOvr(p), rank: pr ? ranks[pr.id] || null : null, points: racePoints(c, p), matches: st.matches, wins: st.wins, titles: st.titles, medals: st.medals };
    if (p.user) Object.assign(line, st, { partner: partnerOf(c, p)?.name || null, earn: Math.round(p.earn?.season || 0) });
    p.seasons.push(line);
    if (p.seasons.length > (p.user ? 40 : 4)) p.seasons.splice(0, p.seasons.length - (p.user ? 40 : 4));
    p.stats.season = emptyStats();
    if (p.earn) p.earn.season = 0;
    p.age++;
    const peak = PEAK[p.devCurve] || 29;
    if (p.age <= peak) {
      for (const k of RATING_KEYS) p.ratings[k] = r2(clamp(p.ratings[k] + (p.caps[k] - p.ratings[k]) * rrange(c, 0.06, 0.2), 1, p.caps[k]));
    } else if (p.age > peak + 2) {
      const yrs = p.age - peak - 2;
      for (const k of RATING_KEYS) {
        const phys = k === 'jump' || k === 'speed';
        const d = (0.05 + yrs * 0.055) * (phys ? 1.6 : 0.65) * rrange(c, 0.5, 1.4);
        p.ratings[k] = r2(clamp(p.ratings[k] - d, 1, 10));
        p.caps[k] = r2(Math.max(p.ratings[k], p.caps[k] - d));
      }
    } else for (const k of RATING_KEYS) p.caps[k] = r2(Math.max(p.ratings[k], p.caps[k] - 0.08));
    p.energy = 100; p.form = 0;
    p.morale = r2(clamp(p.morale * 0.6 + 26, 0, 100));
    if (p.injury) { p.injury.weeks -= 6; if (p.injury.weeks <= 0) p.injury = null; }
    if (!p.user && retireChance(p) > rnd(c)) retiring.push(p);
  }
  for (const p of retiring) retire(c, p, say);
  // rookies fresh out of college keep every country's pool full
  for (const co of COUNTRIES) {
    const have = Object.values(c.league.players).filter((p) => p.country === co.id).length;
    const target = co.w + (me && co.id === me.country ? 6 : 0);
    for (let i = have; i < target; i++) makeSandPlayer(c, { country: co.id, age: rint(c, 22, 23), ovr: rint(c, 48, 62), potBoost: rnd(c) < 0.15 ? 1 : 0, rookie: true, role: i % 2 ? 'defender' : 'blocker' });
  }
  // the user's partner may move on (retired above, or unhappy with a better offer)
  const up = userPair(c);
  if (up) {
    const mate = partnerOf(c, me);
    const ahead = mate && sandOvr(mate) > sandOvr(me) + 4;
    if (mate && (up.happy < 40 || (ahead && up.happy < 55 && chance(c, 0.35)))) {
      partnerLeaves(c, ahead ? 'they want a partner closer to their level' : 'they want a fresh start');
      say(`${mate.name} leaves the pair over the offseason. Pick a new partner in the Partner tab.`, 'bad', 'signing');
    } else if (mate) { up.happy = r2(clamp(up.happy * 0.7 + 65 * 0.3, 0, 100)); }
  }
  for (const n of aiPairMoves(c, 'off')) addNews(c, 'signing', n, 'info');
  ensureFreePool(c);
  trimPoints(c);
  // retire the user at 41, or keep going
  c.season++;
  c.week = 0;
  c.phase = 'preseason';
  c.event = null;
  c.user.income.season = 0; c.user.expenses.season = 0;
  deals.seasonStart(c); // [deals]
  c.user.location = c.user.home;
  c.user.asked = {};
  makeCalendar(c);
  ath.maybeSponsorOffers(c, 2);
  if (me && me.age >= 41) { retireUser(c); say('At 41 your body says it is time. Your playing career is over.', 'info', 'retire'); return; }
  addNews(c, 'league', `Season ${c.season} of the ${TOUR_NAME} is about to start.`, 'info');
  say(`Season ${c.season}: a new calendar of 12 stops is out.`, 'info', 'league');
}

function retire(c, p, say) {
  const score = ath.hofBreakdown(c, p).score;
  const pr = PR(c, p.pairId);
  const mate = pr ? partnerOf(c, p) : null;
  c.league.retired.push({ id: p.id, name: p.name, country: p.country, role: p.role, age: p.age, season: c.season, titles: p.stats.career.titles, medals: p.stats.career.medals, hof: score });
  if (c.league.retired.length > 40) c.league.retired.splice(0, c.league.retired.length - 40);
  if (score >= 55) { c.history.hallOfFame.push({ name: p.name, country: p.country, role: p.role, score, season: c.season, titles: p.stats.career.titles }); addNews(c, 'retire', `${p.name} retires at ${p.age}: ${p.stats.career.titles} tour titles. A Hall of Fame career.`, 'info'); }
  if (pr) {
    if (mate && mate.user) { addNews(c, 'retire', `${p.name}, your partner, retires at ${p.age}. You need a new partner.`, 'bad', [], { user: true }); say(`Your partner ${p.name} retires. Find a new partner.`, 'bad', 'retire'); }
    splitPair(c, pr);
  }
  delete c.league.players[p.id];
}

export function retireUser(c) {
  const me = userP(c);
  if (!me) return { ok: false, reason: 'No athlete.' };
  if (c.event && userAlive(c)) return { ok: false, reason: 'Finish this tournament first.' };
  const hof = ath.hofBreakdown(c, me);
  const pr = userPair(c);
  if (pr) splitPair(c, pr);
  if (hof.score >= 55) c.history.hallOfFame.push({ name: me.name, country: me.country, role: me.role, score: hof.score, season: c.season, titles: me.stats.career.titles, user: true });
  c.user.retired = { season: c.season, age: me.age, hof: hof.score, label: ath.hofLabel(hof.score) };
  c.phase = 'retired';
  addNews(c, 'retire', `You retire from the tour at ${me.age}. Hall of Fame score ${hof.score} (${ath.hofLabel(hof.score)}).`, 'info', [], { user: true });
  return { ok: true, hof };
}

export { rankedPairs, rankedPlayers, pairRank, pairRace, rankPoints, racePoints };
