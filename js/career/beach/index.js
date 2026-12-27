// Spikeline Volleyball: SAND TOUR career, public API. The sand career UI (js/career/ui/sand.js) imports only this file
// (plus the shared save slots through js/career/index.js save/load, which route sand saves here).
// Pure logic, DOM-free, Node-importable, deterministic (seeded rng in career.rng).
//
// What makes it different from the indoor league (js/career/index.js):
//   - You are one half of a PAIR. Pick a partner, build chemistry, keep them happy, split, or poach someone else's.
//     Pairs represent one country (real country names; everything else is invented).
//   - A TOUR, not a league: 12 stops a season (Open / Silver Slam / Gold Crown), each a 16-pair tournament
//     (qualifier for low-ranked pairs, pools of four, quarter-finals, semis, bronze and gold medal matches).
//     You choose which stops to enter; skipping one is a rest week.
//   - A rolling WORLD RANKING from tournament points (each player earns their own; a pair's rank is the sum),
//     a season RACE for the 8-pair Tour Finals at Sunset Sands Stadium (the season championship).
//   - PRIZE MONEY instead of a salary, minus travel, entry fees and your travelling team (coach, physio, travel, shades,
//     agent); sponsors pay per stop.
//   - CONDITIONS per stop: wind (pushes the ball sideways in the real 3D beach match via cfg.wind), heat (drains energy),
//     sand (deep sand slows everyone, firm sand helps jumpers). Travel between regions costs energy and money.
//
// QUICK START
//   import * as B from './career/beach/index.js';
//   const c = B.newSandCareer({ division: 'girls', seed: 5, player: { name: 'Rae Collins', role: 'defender', country: 'USA' } });
//   B.getStartOffers(c) -> 3 partners; B.acceptStartOffer(c, id)
//   loop:
//     const hub = B.getHub(c);            // hub.actions[0] is the primary action
//     const fx = B.nextFixture(c);         // your match in the current round, or null
//     if (fx) { teams = B.matchTeams(c, fx); cfg = B.matchConfig(c, fx); humans = B.matchHumans(c, fx);
//               ...createSession({ teams, cfg, humans })... B.recordUserMatch(c, fx.id, { winner, sets, setScores, pstats })
//               // or B.simulateUserMatch(c, fx.id) }
//     B.advance(c);                        // next round / next stop / the Finals / offseason; always valid
//     save via js/career/index.js save(c, slot) (shared slots)
//
// PHASES: 'preseason' (week 0) -> 'tour' (week = stop 1..12; c.event is the live tournament or null between stops)
//   -> 'finals' (week 13) -> 'offseason' (season review) -> next 'preseason'. 'retired' ends the career.
//
// ROLE DECISION: the sand career is PLAYER only. On the beach the pair *is* the team: there is no roster, no lineup,
// no draft and no bench, so a coach would have almost nothing to decide that the player does not already decide
// (partner, schedule, training, travel team). All the depth lives in the pair.
//
// HOOK FOR THE NATIONAL-TEAM FEATURE: sandRankingTop(career, n) (see js/career/beach/README.md).

import * as model from './model.js';
import * as season from './season.js';
import * as views from './views.js';
import * as partner from './partner.js';
import * as ath from './athlete.js';
import * as tour from './tour.js';
import * as deals from '../deals.js'; // [deals] brand deals (shared with the indoor career)
import { COUNTRIES, ROLES, SAND_SHOP, WORKLOADS, TOUR_NAME, FINALS_NAME, FINALS_VENUE, TIERS, STOPS } from './data.js';
import { decorateSandHub } from '../intlsand.js'; // [intl] national-team beach event (API: js/career/intlsand.js)

export { COUNTRIES, ROLES, SAND_SHOP, WORKLOADS, TOUR_NAME, FINALS_NAME, FINALS_VENUE, TIERS, STOPS };
export const SAND_LENGTHS = season.SAND_LENGTHS;

/** Start a sand career. opts: { division:'boys'|'girls', seed, matchLength:'bquick'|'b21'|'bbo3', difficulty,
 *  player: { name, role:'defender'|'blocker', country: 'USA'|..., look, num } } */
export function newSandCareer(opts) { return season.newSandCareer(opts); }
export const isSand = (c) => !!c && c.mode === 'sand';

// ------------------------------------------------------------------ display
export const getHub = (c) => decorateSandHub(c, views.getHub(c)); // [intl] hub.summit + the national event's hub state
export const getCalendar = (c) => views.getCalendar(c);
/** by: 'rank' (rolling world ranking) | 'race' (this season, Tour Finals race) */
export const getRankings = (c, by, limit) => views.getRankings(c, by, limit);
export const getPlayerRankings = (c, limit) => views.getPlayerRankings(c, limit);
export const getEventView = (c) => views.getEventView(c);
export const getMe = (c) => views.getMe(c);
export const getSandPlayer = (c, id) => views.getSandPlayer(c, id);
export const getHistory = (c) => views.getHistory(c);
export const getNews = (c, n) => views.getNews(c, n);
export const getReview = (c) => (c.review ? JSON.parse(JSON.stringify(c.review)) : null);
export const roundName = (r) => views.roundName(r);

// ------------------------------------------------------------------ matches
export const nextFixture = (c) => season.nextFixture(c);
export const matchTeams = (c, fx) => season.matchTeams(c, fx);
export const matchConfig = (c, fx) => { const cfg = season.matchConfig(c, fx); try { const me = c.league.players[c.userPlayerId]; const b = deals.matchBrands(c, me && me.role === 'blocker' ? 1 : 0); if (b) cfg.brands = b; } catch { /* [deals] decoration only */ } return cfg; }; // [deals] cfg.brands
export const matchHumans = (c, fx) => season.matchHumans(c, fx);
export const recordUserMatch = (c, id, result) => season.recordUserMatch(c, id, result);
export const simulateUserMatch = (c, id, opts) => season.simulateUserMatch(c, id, opts);
export const advance = (c) => { const r = season.advance(c); try { deals.afterAdvance(c); } catch { /* [deals] */ } return r; }; // [deals] call-up / medal buzz

/** Skip (rest) or enter the next stop. @returns {{ok}} */
export function setSkip(c, stopIdx, skip) {
  const s = tour.stopAt(c, stopIdx);
  if (!s || s.finals || s.status !== 'upcoming') return { ok: false, reason: 'You can only plan stops that have not started.' };
  s.skip = !!skip;
  return { ok: true };
}

// ------------------------------------------------------------------ partner
export const getStartOffers = (c) => ath.getStartOffers(c);
export const acceptStartOffer = (c, id) => ath.acceptStartOffer(c, id);
/** filter 'all'|'free'|'paired' */
export const partnerMarket = (c, filter) => partner.partnerMarket(c, filter);
export const proposePartner = (c, playerId) => partner.proposePartner(c, playerId);
export const splitWithPartner = (c) => partner.splitWithPartner(c);

// ------------------------------------------------------------------ athlete
/** focus: rating key or 'balanced'; workload: 'rest'|'normal'|'extra'|'partner' */
export const setTraining = (c, focus, workload) => ath.setTraining(c, focus, workload);
export const getShop = (c) => ath.getShop(c);
/** Preseason training camp (once a season): { available, used, price, priceLabel, text } / run it. */
export const campInfo = (c) => ath.campInfo(c);
export const trainingCamp = (c) => ath.trainingCamp(c);
export const buy = (c, id) => ath.buy(c, id);
export const sellItem = (c, id) => ath.sellItem(c, id);
export const getSponsorOffers = (c) => ath.getSponsorOffers(c);
export const getSponsors = (c) => ath.getSponsors(c);
export const acceptSponsor = (c, id) => ath.acceptSponsor(c, id);
export const declineSponsor = (c, id) => ath.declineSponsor(c, id);
export const dropSponsor = (c, id) => ath.dropSponsor(c, id);
// [deals] brand deals: the same Deals screen as the indoor career (js/career/deals.js)
export const getDealsView = (c) => deals.getDealsView(c);
export const haggleSponsor = (c, id, ask) => deals.haggleDeal(c, id, ask);
export const setDealDuty = (c, id, skip) => deals.setDuty(c, id, skip);
export const getEvents = (c) => ath.getEvents(c);
export const chooseEvent = (c, e, ch) => ath.chooseEvent(c, e, ch);
export const retire = (c) => season.retireUser(c);
export const getHallOfFame = (c) => { const me = model.userP(c); if (!me) return null; const h = ath.hofBreakdown(c, me); return { ...h, label: ath.hofLabel(h.score) }; };

export function getSettings(c) { return { ...c.settings }; }
export function setSetting(c, key, value) {
  if (key === 'matchLength' && season.SAND_LENGTHS[value]) c.settings.matchLength = value;
  else if (key === 'difficulty' && ['easy', 'normal', 'pro'].includes(value)) c.settings.difficulty = value;
  else return { ok: false, reason: 'Unknown setting or value' };
  return { ok: true };
}

// ------------------------------------------------------------------ hook for the national-team feature
/** Top n pairs of the world ranking with country: see README.md. */
export const sandRankingTop = (c, n) => model.sandRankingTop(c, n);

export const sandOvr = (p) => model.sandOvr(p);
export { formatMoney } from '../format.js';
