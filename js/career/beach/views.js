// Spikeline career, SAND TOUR: display data for the screens (hub, calendar, rankings, draws, partner, profile).
import { RATING_KEYS } from '../../data/teams.js';
import { formatMoney } from '../format.js';
import { getNews as newsFeed } from '../inbox.js';
import { STOPS, TIERS, VENUE, ROLES, FINALS_VENUE, FINALS_NAME, COUNTRY, placeLabel, placeShort, hops, TOUR_NAME } from './data.js';
import { SP, PR, userP, userPair, partnerOf, pairPlayers, pairName, pairAbbr, sandOvr, sandOvrCaps, rankedPairs, rankedPlayers, rankPoints, racePoints,
  pairRank, pairRace, pairOvr, pairTeamLook, flag, countryName, surname } from './model.js';
import { currentRound, userMatch, userAlive, poolTable, payout } from './tour.js';
import { nextFixture, SAND_PHASE_LABEL, windWord, heatWord } from './season.js';
import * as ath from './athlete.js';
import { hubAlerts as dealsAlerts } from '../deals.js'; // [deals]

const pairCard = (c, pr) => (pr ? { pairId: pr.id, ...pairTeamLook(c, pr), country: pr.country, flag: flag(pr.country), ovr: pairOvr(c, pr), chemistry: Math.round(pr.chemistry), happy: Math.round(pr.happy),
  record: `${pr.wins}-${pr.losses}`, players: pairPlayers(c, pr).map((p) => p && ({ id: p.id, name: p.name, role: p.role, ovr: sandOvr(p), num: p.num, look: { ...p.look }, energy: Math.round(p.energy), user: !!p.user })) } : null);

export function stopView(c, s) {
  if (!s) return null;
  const t = TIERS[s.tier];
  const me = userP(c);
  const h = hops(c.user.location, s.region);
  const pay1 = payout(s.tier, 1);
  return { idx: s.idx, name: s.name, city: s.city, venue: s.venue, tier: s.tier, tierLabel: t.label, stars: t.stars, status: s.status, skip: !!s.skip, finals: !!s.finals,
    cond: { ...s.cond, windWord: windWord(s.cond.wind), heatWord: heatWord(s.cond.heat) }, purseLabel: formatMoney(t.purse), winnerPts: pay1.pts,
    userPlace: s.userPlace, userPlaceLabel: s.userPlace ? placeLabel(s.userPlace) : null, userPlaceShort: s.userPlace ? placeShort(s.userPlace) : null, winner: s.winner || null,
    travel: s.finals ? null : { hops: h, energy: Math.round((3 + h * 5) * [1, 0.7, 0.4][c.user.items?.travel || 0]), cost: ath.travelCost(h) + ath.upkeepPerStop(c) + t.fee, costLabel: formatMoney(ath.travelCost(h) + ath.upkeepPerStop(c) + t.fee) },
    isNext: s.status === 'upcoming' && s.idx === c.week + 1 };
}

export function getCalendar(c) { return (c.calendar || []).map((s) => stopView(c, s)); }

/** World ranking (or season race) table. */
export function getRankings(c, by = 'rank', limit = 40) {
  const me = userP(c);
  return rankedPairs(c, by).slice(0, limit).map((r) => ({ rank: r.rank, pairId: r.pair.id, name: pairName(c, r.pair), abbr: pairAbbr(c, r.pair), country: r.pair.country, flag: flag(r.pair.country),
    points: r.points, ovr: r.ovr, colors: { ...r.pair.kit.colors }, isUser: !!(me && r.pair.id === me.pairId), qualifies: by === 'race' && r.rank <= 8 }));
}
export function getPlayerRankings(c, limit = 40) {
  const me = userP(c);
  return rankedPlayers(c).slice(0, limit).map((r) => ({ rank: r.rank, id: r.p.id, name: r.p.name, country: r.p.country, flag: flag(r.p.country), role: r.p.role, points: r.points, ovr: r.ovr, isUser: r.p.id === me?.id,
    partner: partnerOf(c, r.p)?.name || null }));
}
export function userRank(c, by = 'rank') { const me = userP(c); const r = rankedPairs(c, by).find((x) => x.pair.id === me?.pairId); return r ? r.rank : null; }

/** The live event's draw: qualifier, pools (with tables), knockout tree. */
export function getEventView(c) {
  const ev = c.event;
  const src = ev || null;
  if (!src) return null;
  const nm = (id) => { const pr = PR(c, id); return pr ? { pairId: id, name: pairName(c, pr), abbr: pairAbbr(c, pr), colors: { ...pr.kit.colors }, flag: flag(pr.country), seed: src.seeds[id] || null, isUser: id === src.userPairId } : { pairId: id, name: '?', abbr: '?' }; };
  const mv = (m) => ({ id: m.id, round: m.round, stage: m.stage, label: m.label, pool: m.pool, a: nm(m.a), b: nm(m.b), played: m.played, winnerId: m.winnerId, sets: m.sets, setScores: m.setScores, isUser: m.a === src.userPairId || m.b === src.userPairId, real: m.real });
  const pools = (src.pools || []).map((p) => ({ id: p.id, table: poolTable(c, src, p).map((r) => ({ ...nm(r.id), w: r.w, l: r.l, sets: `${r.sw}-${r.sl}` })), matches: src.matches.filter((m) => m.pool === p.id).map(mv) }));
  const ko = {};
  for (const st of ['qf', 'sf', 'bronze', 'final']) ko[st] = src.matches.filter((m) => m.stage === st).map(mv);
  return { name: src.name, kind: src.kind, tier: src.tier, tierLabel: TIERS[src.tier].label, round: currentRound(src), rounds: src.rounds.slice(), ri: src.ri, cond: { ...src.cond, windWord: windWord(src.cond.wind), heatWord: heatWord(src.cond.heat) },
    venue: src.kind === 'finals' ? FINALS_VENUE : VENUE[src.venueId]?.venue, city: VENUE[src.venueId]?.city, qual: src.matches.filter((m) => m.stage === 'qual').map(mv), pools, ko,
    userAlive: userAlive(c), userPlace: src.userPairId ? src.places[src.userPairId] ?? null : null, entered: !!src.userPairId, field: (src.main || src.direct).length };
}

const ROUND_NAMES = { Q: 'Qualifier', P1: 'Pool match 1', P2: 'Pool match 2', P3: 'Pool match 3', QF: 'Quarter-finals', SF: 'Semi-finals', F: 'Medal matches' };
export function roundName(r) { return ROUND_NAMES[r] || r || ''; }

export function getHub(c) {
  const me = userP(c);
  const pr = userPair(c);
  const mate = partnerOf(c, me);
  const fx = c.event ? nextFixture(c) : null;
  const nextStop = (c.calendar || []).find((s) => s.status === 'upcoming' && !s.finals) || null;
  const finals = (c.calendar || []).find((s) => s.finals);
  const rank = userRank(c), race = userRank(c, 'race');
  const alerts = [];
  if (!pr && c.phase !== 'retired') alerts.push({ kind: 'partner', text: c.user.startOffers?.length ? 'Pick your first partner' : 'You have no partner', action: c.user.startOffers?.length ? 'start-offers' : 'partner' });
  if (pr && pr.happy < 35) alerts.push({ kind: 'partner', text: `${surname(mate?.name)} is unhappy (mood ${Math.round(pr.happy)})`, action: 'partner' });
  alerts.push(...dealsAlerts(c)); // [deals] offers waiting + brand work before the next stop
  if (me?.injury) alerts.push({ kind: 'injury', text: `Injured: ${me.injury.what} (${me.injury.weeks} wk)`, action: 'me' });
  if (me && me.energy < 45 && !c.event) alerts.push({ kind: 'energy', text: `Low energy (${Math.round(me.energy)}): think about resting a stop`, action: 'tour' });
  if (c.user.cash < 0) alerts.push({ kind: 'money', text: `You are ${formatMoney(-c.user.cash)} in the red`, action: 'me' });
  const actions = [];
  let headline = '', subline = '';
  const evName = c.event?.name;
  if (c.phase === 'retired') { headline = 'Your playing days are over'; subline = 'See your Hall of Fame score and the records.'; actions.push({ id: 'new-career', label: 'New career', primary: true }); }
  else if (c.phase === 'offseason') { headline = `Season ${c.season} is over`; subline = c.review?.champion ? `${c.review.champion} won the ${FINALS_NAME}.` : ''; actions.push({ id: 'review', label: '🏅 Season review', primary: true }, { id: 'advance', label: 'Start the offseason ▶' }); }
  else if (c.event) {
    if (fx) { headline = evName; subline = fx.stageLabel; actions.push({ id: 'play', label: fx.stage === 'final' ? '🥇 Play for gold' : '▶ Play match', primary: true }, { id: 'sim', label: '⏩ Simulate' }); }
    else if (userAlive(c)) { headline = evName; subline = 'Waiting for the next round.'; actions.push({ id: 'advance', label: 'Next round ▶', primary: true }); }
    else { headline = evName; subline = c.event.userPairId ? `You finished ${placeLabel(c.event.places[c.event.userPairId]).toLowerCase()}. The tournament goes on.` : 'You are not playing this one.'; actions.push({ id: 'advance', label: '⏭ Sim to the end of the event', primary: true }); }
  } else if (c.phase === 'finals') {
    headline = `${FINALS_NAME} at ${FINALS_VENUE}`; subline = race && race <= 8 ? `You are #${race} in the race: you are in!` : `Only the top 8 of the race qualify${race ? ` (you are #${race})` : ''}.`;
    actions.push({ id: 'advance', label: race && race <= 8 ? '🏟 Go to the Tour Finals' : 'Watch the Tour Finals ▶', primary: true });
  } else {
    const nv = nextStop ? stopView(c, nextStop) : null;
    headline = nextStop ? `Next: ${nextStop.name}` : 'Tour';
    subline = nextStop ? `${TIERS[nextStop.tier].label} · ${nextStop.city} · ${windWord(nextStop.cond.wind)}, ${heatWord(nextStop.cond.heat).toLowerCase()}` : '';
    if (c.user.startOffers?.length && !pr) actions.push({ id: 'start-offers', label: 'Pick your partner', primary: true });
    else if (nextStop) {
      if (nextStop.skip) actions.push({ id: 'advance', label: `😴 Rest (skip ${nextStop.city})`, primary: true }, { id: 'enter', label: 'Enter instead' });
      else actions.push({ id: 'advance', label: `✈ Travel to ${nextStop.city}`, primary: true }, { id: 'skip', label: '😴 Skip & rest' });
    }
    if (nv) void nv;
  }
  return {
    mode: 'sand', role: 'player', season: c.season, week: c.week, phase: c.phase, phaseLabel: SAND_PHASE_LABEL[c.phase] || c.phase, headline, subline,
    me: me ? { id: me.id, name: me.name, role: me.role, roleLabel: ROLES[me.role].label, country: me.country, flag: flag(me.country), countryName: countryName(me.country), age: me.age, ovr: sandOvr(me),
      energy: Math.round(me.energy), morale: Math.round(me.morale), form: me.form, reputation: Math.round(c.user.reputation), injury: me.injury ? `${me.injury.what} (${me.injury.weeks} wk)` : null,
      num: me.num, look: { ...me.look }, training: { ...c.user.training }, hof: ath.hofBreakdown(c, me).score, hofLabel: ath.hofLabel(ath.hofBreakdown(c, me).score), sponsors: (c.user.sponsors || []).length } : null,
    pair: pairCard(c, pr), partner: mate ? { id: mate.id, name: mate.name, role: mate.role, ovr: sandOvr(mate), age: mate.age, happy: pr ? Math.round(pr.happy) : null } : null,
    rank, race: (pr ? pairRace(c, pr) : 0) > 0 ? race : null, points: pr ? pairRank(c, pr) : rankPoints(c, me), racePoints: pr ? pairRace(c, pr) : racePoints(c, me),
    money: { cash: Math.round(c.user.cash), label: formatMoney(c.user.cash) },
    nextFixture: fx, nextStop: nextStop ? stopView(c, nextStop) : null, finals: stopView(c, finals), event: c.event ? { name: c.event.name, round: currentRound(c.event), roundName: roundName(currentRound(c.event)), kind: c.event.kind } : null,
    lastEvent: c.lastEvent ? { ...c.lastEvent } : null,
    top: getRankings(c, 'rank', 6), news: newsFeed(c, 8), alerts, actions,
  };
}

/** Your athlete in full (Me tab). */
export function getMe(c) {
  const me = userP(c);
  if (!me) return null;
  const hof = ath.hofBreakdown(c, me);
  return { id: me.id, name: me.name, role: me.role, roleLabel: ROLES[me.role].label, roleDesc: ROLES[me.role].desc, age: me.age, ovr: sandOvr(me), potential: potentialGrade(me), country: me.country, flag: flag(me.country), countryName: countryName(me.country),
    ratings: { ...me.ratings }, look: { ...me.look }, num: me.num, energy: Math.round(me.energy), morale: Math.round(me.morale), form: me.form, injury: me.injury ? { ...me.injury } : null,
    traits: me.traits.slice(), stats: { season: { ...me.stats.season }, career: { ...me.stats.career } }, seasons: me.seasons.map((s) => ({ ...s })), awards: me.awards.map((a) => ({ ...a })),
    college: c.user.college, reputation: Math.round(c.user.reputation), cash: Math.round(c.user.cash), earnings: Math.round(me.earn?.career || 0), seasonEarnings: Math.round(me.earn?.season || 0),
    hof: { score: hof.score, label: ath.hofLabel(hof.score), lines: hof.lines }, training: { ...c.user.training }, lastTrain: (c.user.lastTrain || []).slice(),
    income: { ...c.user.income }, expenses: { ...c.user.expenses }, upkeep: ath.upkeepPerStop(c), upkeepLabel: formatMoney(ath.upkeepPerStop(c)), pairHistory: (c.user.pairHistory || []).slice(-8) };
}
function potentialGrade(p) { const g = sandOvrCaps(p); return g >= 84 ? 'A+' : g >= 79 ? 'A' : g >= 75 ? 'B+' : g >= 71 ? 'B' : g >= 67 ? 'C+' : 'C'; }

/** A tour player (any). */
export function getSandPlayer(c, id) {
  const p = SP(c, id);
  if (!p) return null;
  const pr = PR(c, p.pairId);
  return { id: p.id, name: p.name, role: p.role, roleLabel: ROLES[p.role].label, age: p.age, ovr: sandOvr(p), country: p.country, flag: flag(p.country), ratings: { ...p.ratings }, traits: p.traits.slice(),
    num: p.num, look: { ...p.look }, energy: Math.round(p.energy), injury: p.injury ? `${p.injury.weeks} wk` : null, points: rankPoints(c, p), partner: partnerOf(c, p)?.name || null, pairName: pr ? pairName(c, pr) : null,
    stats: { season: { ...p.stats.season }, career: { ...p.stats.career } }, awards: p.awards.slice(-6) };
}

export function getHistory(c) {
  return { champions: c.history.champions.slice().reverse(), seasons: c.history.seasons.slice().reverse(), awards: c.history.awards.slice().reverse(), events: (c.history.events || []).slice().reverse(),
    hallOfFame: c.history.hallOfFame.slice().sort((a, b) => b.score - a.score), retired: (c.league.retired || []).slice().reverse().slice(0, 12) };
}

export const getNews = (c, n) => newsFeed(c, n);
