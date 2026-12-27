// Spikeline Volleyball: CAREER MODE public API. The career UI imports ONLY this file.
// Pure logic, DOM-free, Node-importable. All randomness comes from a seeded rng whose state lives in
// the career object (career.rng), so save -> load -> continue reproduces exactly.
//
// ============================================================================================
// CHANGELOG for the UI agent (newest first)
// - [deals] v1.4: BRAND DEALS for both roles (and the sand tour, js/career/beach): getDealsView (everything the Deals screen
//         shows), haggleSponsor, declineSponsor, setDealDuty, buyFacility (coach); getSponsorOffers/getSponsors/acceptSponsor/
//         dropSponsor now work for coaches too (club partners). matchConfig() carries cfg.brands for the renderer (shoes,
//         kit patch, headband, courtside boards); the sim ignores it. Old sponsor records migrate on load.
// - [intl] v1.3: international play: getRanking, getIntlHub (also getHub().intl), getIntlEvent, intlNextMatch and the
//         intl* match calls, setCountry/getCountries, respondCoachInvite, getHistory().international; newCareer({country});
//         new phase 'offseason-intl' (see the [intl] section at the bottom).
// - v1.2: getHub().actions is ordered with the primary action first (exactly one action is primary).
//         Note: in 'offseason-draft' a coach is on the clock up to twice (round 1 and round 2 pick); while on the
//         clock the primary action is 'draft' (draftPick), and 'advance' ("Auto-draft & continue") auto-picks.
// - v1.1: simulateUserMatch(career, id, { from }) finishes a half-played match; recordUserMatch accepts
//         result.forfeit; nextFixture().opponent has style + liberoColor; getHub().player.num (was already there).
// - v1 (first version): API below. Stable. Any later change is listed here.
// ============================================================================================
//
// QUICK START (the minimal loop)
//   import * as C from './career/index.js';
//   const career = C.newCareer({ role: 'coach', division: 'boys', seed: 7, coachName: 'Sam Rowe' });
//   // coach without teamId: pick one first
//   C.getTeamChoices(career)            -> [{ teamId, name, ovr, expectation, ... }]
//   C.chooseTeam(career, teamId)
//   // player role: C.getOffers(career) -> 3 entry offers; C.acceptOffer(career, offerId)
//   loop:
//     const hub = C.getHub(career);     // everything the hub screen shows, incl. hub.actions
//     const fx = C.nextFixture(career); // the user's match this week, or null (bye / eliminated / offseason)
//     if (fx) {
//       // EITHER play it in 3D:
//       const teams = C.matchTeams(career, fx);      // [userTeam, opponent]  (user team is ALWAYS index 0)
//       const cfg = C.matchConfig(career, fx);       // { points, lastPoints, bestOf, difficulty, division, venue }
//       const humans = C.matchHumans(career, fx);    // createSession humans array (lock on your athlete, or full team)
//       ... createSession({ teams, cfg, humans }) ... at the end:
//       C.recordUserMatch(career, fx.id, { winner: state.winner, sets: state.sets, setScores: state.setScores,
//                                          stats: state.stats, pstats: state.pstats });
//       // OR quick-sim it:
//       const result = C.simulateUserMatch(career, fx.id);   // same shape, plus .summary text
//     }
//     const { events } = C.advanceWeek(career);   // ALWAYS valid; moves the career forward one step
//     C.save(career, 1);                         // autosave (cheap)
//
// PHASES (career.phase)
//   'preseason'          before week 1. Player role: accept an entry/contract offer. Coach: pick a team (season 1).
//   'regular'            weeks 1..22 (career.week). One match per team per week (double round robin).
//   'playoffs'           top 8: QF and SF best-of-3 series, one game per week.
//   'final'              the championship final: one match, venue 'coliseum'.
//   'offseason-review'   season awards, champion, board review / contract news are ready to show.
//   'offseason-draft'    the 2-round draft (coach: draftPick when on the clock; advanceWeek auto-picks).
//   'offseason-freeagency' expiring contracts, free agents, offers. advanceWeek -> next 'preseason'.
//   'retired'            player role only, after the athlete retires and declines a coaching job. Only action: new career.
//
// RETURN CONVENTIONS
//   Actions return { ok: true, ... } or { ok: false, reason: 'short readable reason' }. They never throw on bad
//   input (ids that don't exist etc.). Money is in whole dollars (numbers); use formatMoney() for display.
//   Ratings are floats 1..10 (show with ratingText / Math.round). OVR is 1..99 (js/data/teams.js playerOverall).

import * as core from './state.js';
import * as season from './season.js';
import * as quick from './quicksim.js';
import * as market from './market.js';
import * as progress from './progress.js';
import * as pc from './playercareer.js';
import * as cc from './coachcareer.js';
import * as views from './views.js';
import * as saves from './save.js';
import * as inbox from './inbox.js';
import * as league from './league.js';
import * as events from './events.js';
import { formatMoney as fmtMoney } from './format.js';
import { DRILLS, SHOP_ITEMS, STAFF_ROLES } from './data.js';
import * as intl from './intl.js'; // [intl] World Ranking, national teams, international events
import * as deals from './deals.js'; // [deals] brand deals (all roles)

core.bindModules({ league, player: pc, coach: cc, market, season });

/** Current save schema version. */
export const SCHEMA_VERSION = core.SCHEMA_VERSION;
/** Drill catalogue: [{ id, name, desc, targets: {rating: weight}, fatigue, injury, group }] */
export { DRILLS, SHOP_ITEMS, STAFF_ROLES };

// ------------------------------------------------------------------ creation

/**
 * Start a new career.
 * @param {object} opts
 * @param {'player'|'coach'} opts.role
 * @param {'boys'|'girls'} opts.division  men's or women's league (net height, player heights)
 * @param {number} [opts.seed]            any integer; same seed + same choices = same career
 * @param {{name:string,pos:'S'|'OH'|'MB'|'OPP'|'L',look?:object,num?:number}} [opts.player] player role: your athlete
 *        (look uses the js/data/teams.js look shape; missing fields get defaults)
 * @param {string} [opts.coachName]       coach role: your name
 * @param {string} [opts.teamId]          coach role: pick the team now (ids from previewTeams()); else choose later
 * @param {'quick'|'set25'|'bo3'} [opts.matchLength='set25'] length of the matches YOU play in 3D
 * @param {'easy'|'normal'|'pro'} [opts.difficulty='normal']
 * @returns {object} career  (plain JSON; keep it and pass it to every other call)
 * @example newCareer({ role: 'player', division: 'girls', seed: 42, player: { name: 'Rae Collins', pos: 'OH' } })
 */
export function newCareer(opts = {}) { const c = core.newCareer(opts); intl.ensureIntl(c, opts.country || opts.player?.country); return c; } // [intl] opts.country: NATIONS code

/**
 * The 12 league teams that a coach career with this seed/division would start with (for a "pick your team"
 * screen BEFORE newCareer). Same data as getTeamChoices on the created career.
 * @param {{division?:'boys'|'girls', seed?:number}} opts
 * @returns {Array<{teamId:string,name:string,abbr:string,city:string,colors:object,style:string,ovr:number,
 *   rank:number,expectation:{id:'contender'|'playoffs'|'rebuild',label:string,goal:string},
 *   personality:string,budgetLabel:string,stars:string[]}>}
 */
export function previewTeams(opts = {}) { return cc.previewTeams(opts); }

// ------------------------------------------------------------------ hub & display data

/**
 * Everything the career hub shows.
 * @returns {{ role:string, season:number, week:number, phase:string, phaseLabel:string,
 *   headline:string, subline:string,
 *   team: null|{ id, name, abbr, colors, style, record:'10-4', wins, losses, rank, ovr, chemistry },
 *   nextFixture: null|FixtureView, standingsTop: StandingRow[], news: NewsItem[], alerts: Alert[],
 *   money: { cash:number, label:'$1.2M' },
 *   actions: Array<{ id:'play'|'sim'|'advance'|'choose-team'|'offers'|'event'|'draft'|'free-agents'|'new-career',
 *                    label:string, primary?:boolean }>,
 *   player?: PlayerHub, coach?: CoachHub }}
 *   PlayerHub = { id, name, pos, ovr, age, morale, energy, form, reputation, coachTrust, role:'Starter'|'Rotation'|'Bench',
 *                 starting:boolean, injury:null|string, contract:{salary,years,label}, sponsorsCount, hofScore, hofLabel,
 *                 trainingFocus, workload }
 *   CoachHub  = { name, boardConfidence:0..100, boardLabel, expectation:{label,goal}, payroll, cap, capRoom, cash,
 *                 jobSecurity:'Safe'|'Stable'|'Warm seat'|'Hot seat', drillsLeft, scoutPoints, fired:boolean }
 * Alerts: [{ kind:'injury'|'event'|'offer'|'contract'|'draft'|'lineup'|'sponsor'|'board'|'roster', text, action? }]
 */
export function getHub(career) { return intl.decorateHub(career, views.getHub(career)); } // [intl] hub.intl + event-phase labels

/**
 * The user's next match, or null when there is none to play right now (offseason, eliminated, or already played).
 * @returns {null|{ id:string, week:number, stage:'regular'|'qf'|'sf'|'final', stageLabel:string,
 *   venue:'indoor'|'coliseum', venueName:string, home:string, away:string, userHome:boolean,
 *   opponentId:string, opponent:{name,abbr,colors,ovr,record}, rivalry:boolean, seriesText:string|null,
 *   userStarting:boolean, note:string }}
 *   (home/away are team ids). seriesText like 'Quarter-final, game 2 (you lead 1-0)'.
 */
export function nextFixture(career) { return season.nextFixture(career); }

/**
 * Teams for createSession in the js/data/teams.js team shape: 7-player roster in POSITION_SLOTS order
 * (S, OH, MB, OPP, OH, MB, L), float ratings (with small form/energy effects), look, colours.
 * The user's team is ALWAYS index 0. Player role: your athlete is in the slot the lock uses
 * (S:0, OH:1, MB:2, OPP:3, L:6) and plays even if the AI coach would bench them.
 * Each team carries an extra `careerIds` array (career player id per roster index) and `careerTeamId`.
 * @returns {[object, object]}
 */
export function matchTeams(career, fixture) { return season.matchTeams(career, fixture); }

/**
 * Match cfg for createMatch/createSession from the career's match-length and difficulty settings.
 * @returns {{ points:number, lastPoints:number, bestOf:1|3, difficulty:string, division:'boys'|'girls',
 *   venue:'indoor'|'coliseum', firstServe:0|1 }}
 */
export function matchConfig(career, fixture) { return withBrands(career, season.matchConfig(career, fixture)); } // [deals] cfg.brands

/**
 * createSession `humans` for a career match. Player role: [{hid:'me', team:0, mode:'lock', pos}].
 * Coach role: [{hid:'me', team:0, mode:'team'}] or lock mode when settings.coachLock is a position.
 */
export function matchHumans(career, fixture) { return season.matchHumans(career, fixture); }

/**
 * Feed back the result of a real 3D match. Index 0 = user team (as matchTeams returned).
 * @param {string} fixtureId
 * @param {{ winner:0|1, sets:[number,number], setScores:Array<[number,number]>,
 *   stats?:[{kills,aces,blocks,errors,digs},{...}], pstats?:object }} result
 *   pstats (optional): per sim pid 0..13 (team*7 + rosterIndex) or per team array of 7: {kills,aces,blocks,digs,assists,errors}.
 *   Missing per-player stats are estimated from the team stats.
 *   result.forfeit === true: recorded as a loss for the user (news line + small morale hit).
 * @returns {{ ok:boolean, reason?:string, summary?:string, result?:object }}
 */
export function recordUserMatch(career, fixtureId, result) { return season.recordUserMatch(career, fixtureId, result); }

/**
 * Quick-sim the user's match (full length: best of 5 to 25, fifth set to 15) and record it.
 * opts.from (optional) = { sets:[a,b], score:[a,b], setScores:[[a,b],...] } user-relative (0 = user): finish a 3D match
 * the user left half-way, from that score, under the career's match-length rules (matchConfig).
 * @returns {{ ok:boolean, winner:0|1, sets:[n,n], setScores:[[25,21],...], stats:[..,..], summary:string,
 *   topPerformers:Array<{name, team, line:'14 kills, 2 aces'}> } }
 */
export function simulateUserMatch(career, fixtureId, opts) { return season.simulateUserMatch(career, fixtureId, opts); }

/**
 * Move the career forward one step. Always valid. In-season: sims the user's match if unplayed, sims all other
 * matches of the week, applies training/fatigue/injuries/progression, sponsors, events, AI moves, then week+1.
 * In playoffs it plays one game of each series; after the final it runs awards; in the offseason it steps
 * review -> draft -> free agency -> next season's preseason.
 * @returns {{ ok:true, events: Array<{ kind:string, text:string, tone:'good'|'bad'|'info' }>, phase:string }}
 */
export function advanceWeek(career) { // [deals] afterAdvance: brand reactions to call-ups made at the season's turn
  const n0 = career.news.length, last = n0 ? career.news[n0 - 1].id : null;
  const r = season.advanceWeek(career);
  try {
    deals.afterAdvance(career);
    const i = last ? career.news.findIndex((x) => x.id === last) + 1 : 0;
    const seen = new Set(r.events.map((e) => e.text));
    for (const n of career.news.slice(i)) if (!seen.has(n.text)) r.events.push({ kind: n.kind, text: n.text, tone: n.tone });
  } catch (e) { /* deals never block a week */ }
  return r;
}

/** Standings table: [{ rank, teamId, name, abbr, colors, played, wins, losses, setsWon, setsLost, pointsFor,
 *  pointsAgainst, leaguePoints, streak:'W3', isUser, clinched:boolean }] */
export function getStandings(career) { return views.getStandings(career); }

/** This season's fixtures: [{ id, week, stage, home, away, homeName, awayName, played, score:'3-1'|null,
 *  setScores, winnerId, venue, isUser }]. Optional filter {teamId, week}. */
export function getSchedule(career, filter) { return views.getSchedule(career, filter); }

/** Playoff bracket: { rounds: [{ id:'qf'|'sf'|'final', label, series:[{ id, high:{teamId,name,abbr,seed},
 *  low:{...}, wins:[h,l], winnerId, games:[{fixtureId, played, score}] }] }], championId } | null before playoffs */
export function getPlayoffs(career) { return views.getPlayoffs(career); }

/** Team roster view: [{ id, name, num, pos, age, ovr, ratings, potential:'B+'|'?', morale, energy, form,
 *  injury:null|'3 wk', contract:{salary,years,label}, starter:boolean, slot:null|'OH1', traits:[..], seasonLine }]
 *  sorted starters first. teamId defaults to the user's team. */
export function getRoster(career, teamId) { return views.getRoster(career, teamId); }

/** One player in full: identity, ratings (floats), ovr, age, contract, stats {season, career}, seasons[] lines,
 *  awards[], history[], traits[{id,name,desc}], potential grade (fogged for other teams' players / prospects). */
export function getPlayer(career, playerId) { return views.getPlayer(career, playerId); }

/** One team in full: identity, colours, arena, personality, coach, record, ovr, payroll, cap, rival, lineup. */
export function getTeam(career, teamId) { return views.getTeam(career, teamId); }

/** All teams summary: [{ teamId, name, abbr, colors, ovr, record, rank, isUser }] */
export function getTeams(career) { return views.getTeams(career); }

/** News feed newest first: [{ id, season, week, kind, text, tone:'good'|'bad'|'info', teamIds }]. limit default 30. */
export function getNews(career, limit) { return inbox.getNews(career, limit); }

/** Pending story events (both roles): [{ id, title, text, choices:[{ id, label, hint }] }]. */
export function getEvents(career) { return events.getEvents(career); }

/** Answer a story event. @returns {{ ok, text:'what happened', effects:['+3 reputation', ...] }} */
export function chooseEvent(career, eventId, choiceId) { return events.chooseEvent(career, eventId, choiceId); }

/** League awards for a season (default: latest finished): { season, mvp, bestSetter, bestLibero, rookie,
 *  coachOfYear, finalsMvp, topScorer } each {playerId?, name, teamName, line} */
export function getAwards(career, seasonNo) { return views.getAwards(career, seasonNo); }

/** History: { champions:[{season, teamName, runnerUp, score, finalsMvp}], seasons:[{season, champion, mvp,
 *  userTeam, userRecord, userFinish}], records:[{label, value, holder, season}], hallOfFame:[{name, pos, score}] } */
export function getHistory(career) { const h = views.getHistory(career); try { h.international = intl.intlHistory(career); } catch { h.international = null; } return h; } // [intl] h.international

/** Finances. Coach: { cash, payroll, cap, capRoom, revenueSeason, expensesSeason, staffCost, budgetLabel, lines[] }.
 *  Player: { cash, salary, sponsorIncome, expenses, netWorthLabel, lines[] }. */
export function getFinances(career) { return views.getFinances(career); }

/** Career settings: { matchLength:'quick'|'set25'|'bo3', difficulty:'easy'|'normal'|'pro', coachLock:null|'S'|'OH'|'MB'|'OPP'|'L' } */
export function getSettings(career) { return { ...career.settings }; }
/** Change one setting. @returns {{ok, reason?}} */
export function setSetting(career, key, value) { return core.setSetting(career, key, value); }

// ------------------------------------------------------------------ player role

/** Contract offers on the table (entry offers at career start, free agency offers, re-sign offer):
 *  [{ id, teamId, teamName, abbr, colors, teamOvr, role:'Starter'|'Rotation'|'Bench', salary, salaryLabel, years,
 *     pitch:string, expectedStarts:string, kind:'entry'|'resign'|'free-agent' }]. Coach role: [] (see getJobOffers). */
export function getOffers(career) { return pc.getOffers(career); }
/** Sign the offer. @returns {{ ok, reason?, teamName? }} */
export function acceptOffer(career, offerId) { const r = pc.acceptOffer(career, offerId); if (r.ok) deals.afterSign(career); return r; } // [deals] first brand deal
/** Ask your agent to push an offer: ask 'money'|'years'|'role'. Can improve it or (rarely) the team walks.
 *  @returns {{ ok, success:boolean, withdrawn:boolean, text, offer? }} */
export function negotiateOffer(career, offerId, ask) { return pc.negotiateOffer(career, offerId, ask); }

/** Training focus for your athlete: focus = rating key ('serve'|'pass'|'set'|'attack'|'block'|'jump'|'speed') or
 *  'balanced'; workload 'rest'|'normal'|'extra'. @returns {{ok, reason?}} */
export function setTrainingFocus(career, focus, workload) { return pc.setTrainingFocus(career, focus, workload); }

/** Sponsor offers waiting: [{ id, brand, category, tagline, perSeason, perSeasonLabel, seasons, bonus:{stat,target,money,
 *  text:'25 aces this season: +$40K'}, minReputation, exclusive:boolean, conflict:null|string }] */
export function getSponsorOffers(career) { return deals.getOffers(career); } // [deals] all roles
/** Your active sponsors: [{ id, brand, category, perSeason, seasonsLeft, bonus, progress:'12/25 aces' }] */
export function getSponsors(career) { return deals.getActive(career); } // [deals]
/** @returns {{ok, reason?}} reason e.g. 'You already rep a shoe brand (exclusive)' */
export function acceptSponsor(career, offerId) { return deals.signDeal(career, offerId); } // [deals]
/** End a deal early (small reputation hit). @returns {{ok, reason?}} */
export function dropSponsor(career, sponsorId) { return deals.dropDeal(career, sponsorId); } // [deals]

// ------------------------------------------------------------------ [deals] brand deals (js/career/deals.js)
/** Everything the Deals screen shows: { mode:'player'|'coach'|'sand', fans, fansLabel, tier, tierLabel, ladder:[{id,label,icon,open,
 *  need:'any'|'all', goals:[{text,done}]}], next, slots:{used,max}, offers:[Offer], deals:[Deal], duties:[{dealId,brand,label,icon,
 *  energy,train,drill,skip}], energyCost, trainCut, hint, history:[{season,brand,tier,how:'ended'|'cut'|'walked'|'dropped',why}],
 *  earnedSeasonLabel, earnedCareerLabel, facility (coach) }. Offer/Deal: { id, brand, word, colors:{main,text,accent}, mark, category,
 *  tier, tierLabel, perSeasonLabel, seasons, terms:[{kind:'stat'|'event'|'key', text, progress, frac, paid, missed}], dutyText, mood,
 *  moodLabel, signature, conflict?, canHaggle?, final? } */
export function getDealsView(career) { return deals.getDealsView(career); }
/** Haggle: ask 'money'|'shorter'|'lighter'. @returns {{ ok, outcome:'accepted'|'middle'|'firm'|'walked', text, offer? }} */
export function haggleSponsor(career, offerId, ask) { return deals.haggleDeal(career, offerId, ask); }
/** Pass on an offer. */
export function declineSponsor(career, offerId) { return deals.declineDeal(career, offerId); }
/** This week's brand work: skip (true) or do (false) a duty. Skipping upsets the brand. */
export function setDealDuty(career, dealId, skip) { return deals.setDuty(career, dealId, skip); }
/** Coach: upgrade the club's training centre with club cash. */
export function buyFacility(career) { return deals.buyFacility(career); }
/** Brand gear and boards for a career match (also inside matchConfig().brands). */
export function matchBrands(career) { return deals.matchBrands(career, userPid(career)); }
function userPid(career) {
  if (career.role !== 'player') return null;
  const ids = career.pendingMatch?.ids?.[0];
  const i = Array.isArray(ids) ? ids.indexOf(career.userPlayerId) : -1;
  if (i >= 0) return i;
  const me = core.userPlayer(career);
  return me ? ({ S: 0, OH: 1, MB: 2, OPP: 3, L: 6 }[me.pos] ?? 1) : 1;
}
function withBrands(career, cfg) { try { const b = deals.matchBrands(career, userPid(career)); if (b) cfg.brands = b; } catch { /* decoration only */ } return cfg; }
/** Ask out. The front office moves you within a few weeks (before the deadline, week 15) or in the offseason.
 *  @returns {{ok, reason?, text}} */
export function requestTrade(career) { return pc.requestTrade(career); }
/** Shop: [{ id, name, desc, tier, maxTier, owned:boolean, price, priceLabel, upkeepLabel, effect }] */
export function getShop(career) { return pc.getShop(career); }
/** Buy / upgrade a shop item. @returns {{ok, reason?, text?}} */
export function buy(career, itemId) { return pc.buy(career, itemId); }
/** Hall of fame score and breakdown: { score, label:'On track'|'Borderline'|'Hall of Famer', lines[] } */
export function getHallOfFame(career, playerId) { return pc.getHallOfFame(career, playerId); }
/** Player role: retire now. You get coaching job offers (getJobOffers); acceptJobOffer turns the career into a
 *  coach career at that team; declining all with endCareer() ends it (phase 'retired'). */
export function retire(career) { return pc.retire(career); }

// ------------------------------------------------------------------ coach role

/** Team choices (coach, before a team is picked, or after being fired: see getJobOffers). Same shape as previewTeams. */
export function getTeamChoices(career) { return cc.getTeamChoices(career); }
/** Take over a team (start of a coach career). @returns {{ok, reason?}} */
export function chooseTeam(career, teamId) { const r = cc.chooseTeam(career, teamId); if (r && r.ok) deals.afterSign(career); return r; } // [deals] first club partner
/** Job offers (coach: after a strong season or after being fired; player: after retiring):
 *  [{ id, teamId, teamName, abbr, colors, ovr, expectation, years, text }] */
export function getJobOffers(career) { return cc.getJobOffers(career); }
/** @returns {{ok, reason?}} */
export function acceptJobOffer(career, offerId) { return cc.acceptJobOffer(career, offerId); }
/** Player role after retire(): decline coaching and end the career (phase 'retired'). */
export function endCareer(career) { return pc.endCareer(career); }

/** Current lineup by slot: { S:id, OH1:id, MB1:id, OPP:id, OH2:id, MB2:id, L:id, auto:boolean } */
export function getLineup(career, teamId) { return cc.getLineup(career, teamId); }
/** Set the starting 7 (any subset of slots; ids must be healthy players on your team, no repeats).
 *  Sets lineup.auto=false (injured starters are still swapped out automatically, with an alert).
 *  @returns {{ok, reason?, lineup}} */
export function setLineup(career, slots) { return cc.setLineup(career, slots); }
/** Best healthy 7 by position fit; sets lineup.auto=true. @returns {{ok, lineup}} */
export function autoLineup(career) { return cc.autoLineup(career); }

/** Weekly plan: { focus: { serve:0..3, pass, set, attack, block, jump, speed }, intensity:'rest'|'light'|'normal'|'hard' }
 *  Focus weights are relative. @returns {{ok, reason?, plan}} */
export function setTrainingPlan(career, plan) { return cc.setTrainingPlan(career, plan); }
/** { focus, intensity, drillsLeft, drillsPerWeek, lastReport:[...] } */
export function getTrainingPlan(career) { return cc.getTrainingPlan(career); }
/** Run a drill this week (limited per week by staff). group: 'all' | position code 'S'|'OH'|'MB'|'OPP'|'L' | [playerIds].
 *  Raises the drill's target ratings now (small float gains), adds fatigue, small injury risk.
 *  @returns {{ok, reason?, gains:[{playerId,name,changes:'+0.06 serve'}], injuries:[names], text}} */
export function runDrill(career, drillId, group) { return cc.runDrill(career, drillId, group); }

/** Staff: { current:{assistant:{name,tier,salary}, trainer:{...}, scout:{...}}, candidates:{assistant:[{id,name,tier,salary,
 *  desc}], ...}, effects:{drillsPerWeek, trainingBoost, injuryCut, scoutPoints} } */
export function getStaff(career) { return cc.getStaff(career); }
/** Hire a staff candidate (pays a signing fee from team cash; salary counts against the budget, not the cap).
 *  @returns {{ok, reason?}} */
export function hireStaff(career, role, candidateId) { return cc.hireStaff(career, role, candidateId); }

/** Draft board (this season's college class): { season, onTheClock:boolean, pickNo, round, order:[{pick, round, teamId,
 *  abbr, playerId|null}], prospects:[{ id, name, pos, age, college, ovrRange:[lo,hi], potential:'B to A', scouted:0..3,
 *  height, note, drafted:null|teamAbbr }], scoutPoints } */
export function getDraftBoard(career) { return market.getDraftBoard(career); }
/** Spend a scouting point on a prospect (narrows ovr/potential fog). @returns {{ok, reason?, prospect}} */
export function scout(career, prospectId) { return market.scout(career, prospectId); }
/** Make your pick while on the clock (phase 'offseason-draft'). AI picks before and after run automatically.
 *  @returns {{ok, reason?, text}} */
export function draftPick(career, prospectId) { return market.draftPick(career, prospectId); }

/** Trade value preview without committing: { ok, accepted, reason, giveValue, getValue, verdict:'Fair'|'They win'|... } */
export function evaluateTrade(career, offer) { return market.evaluateTrade(career, offer); }
/** Propose a trade. offer = { teamId, give:[your playerIds], get:[their playerIds] }.
 *  @returns {{ accepted:boolean, reason:string, ok:boolean }} reason is a short sentence from the other GM. */
export function proposeTrade(career, offer) { return market.proposeTrade(career, offer); }
/** Free agents: [{ id, name, pos, age, ovr, potential, ask:{salary,years}, askLabel, interest:number, note }] */
export function getFreeAgents(career) { return market.getFreeAgents(career); }
/** Bid for a free agent. bid = { salary, years } (defaults to their ask). Player picks by money, role, team quality,
 *  and rival bids. @returns {{ ok, accepted:boolean, reason:string }} */
export function signFreeAgent(career, playerId, bid) { return market.signFreeAgent(career, playerId, bid); }
/** Release a player to free agency (remaining salary this season is paid). @returns {{ok, reason?}} */
export function releasePlayer(career, playerId) { return market.releasePlayer(career, playerId); }
/** What a player wants to extend: { salary, years, salaryLabel, mood:'Eager'|'Open'|'Testing the market' } */
export function getContractAsk(career, playerId) { return market.getContractAsk(career, playerId); }
/** Offer an extension (players with 1 or 0 years left). @returns {{ ok, accepted:boolean, reason }} */
export function extendContract(career, playerId, offer) { return market.extendContract(career, playerId, offer); }
/** Rename / recolour your team. fields: { name, abbr, tagline, colors:{primary,secondary,accent,number,shorts}, style,
 *  liberoColor } validated with js/data/teams.js validateTeam. @returns {{ok, reason?, team}} */
export function customizeTeam(career, fields) { return cc.customizeTeam(career, fields); }

// ------------------------------------------------------------------ save / load

/** Save to slot 1..3 (localStorage key spikeline.career.v1.slot{n}; in-memory fallback in Node). @returns {{ok, reason?, bytes}} */
export function save(career, slot = 1) { return saves.save(career, slot); }
/** Load a slot. Returns the career, or null when empty or corrupt (never throws). */
export function load(slot = 1) { return saves.load(slot); }
/** [{ slot, empty:boolean, corrupt:boolean, summary:{ role, name, teamName, season, week, phaseLabel, savedAt } }] */
export function listSlots() { return saves.listSlots(); }
/** @returns {{ok}} */
export function deleteSlot(slot) { return saves.deleteSlot(slot); }
/** Upgrade a raw save object {schemaVersion, career} or a bare career to the current schema. Returns career or null. */
export function migrate(saveObj) { return saves.migrate(saveObj); }
/** Serialize / parse without storage (for tests, export). */
export function serialize(career) { return saves.serialize(career); }
export function deserialize(text) { return saves.deserialize(text); }

// ------------------------------------------------------------------ helpers for display

/** '$180K', '$1.25M' */
export function formatMoney(n) { return fmtMoney(n); }
/** Player overall 1..99 for a career player object. */
export function ovrOf(player) { return core.ovr(player); }
/** Quick-sim any two teams of the career without recording (debug / previews). */
export function previewMatch(career, homeId, awayId) { return quick.previewMatch(career, homeId, awayId); }
/** Training preview for a drill (who gains what), no changes made. */
export function previewDrill(career, drillId, group) { return progress.previewDrill(career, drillId, group); }

// ------------------------------------------------------------------ [intl] international play (js/career/intl.js)
// World Ranking (top 10 at the cut = national-team call-up), the international events (INTL_EVENTS: the big games
// every 4 seasons, the smaller world championship in the other even seasons), national-team matches, medals.
// Phase 'offseason-intl' sits between 'offseason-review' and 'offseason-draft' in event seasons; advanceWeek plays
// one event round per call. nextFixture() is null in that phase: use intlNextMatch() and the intl* match calls.
/** Event names/constants (rename the events in js/career/intldata.js INTL_EVENTS only). */
export const INTL_EVENTS = intl.INTL_EVENTS; // [intl]
export const INTL_CUT = intl.CUT_SIZE; // [intl]
/** [{ code, name, flag (emoji), flagSpec:{type, colors[]}, kit }] */
export function getCountries() { return intl.getCountries(); } // [intl]
/** Change the user's country (allowed once; not while a selection is on). @returns {{ok, reason?}} */
export function setCountry(career, code) { return intl.setCountry(career, code); } // [intl]
/** World Ranking view: { list:[{rank, move, name, pos, ovr, teamAbbr, country, pts, parts, isUser, injured}], user, event, cut, ... } */
export function getRanking(career, opts) { return intl.getRanking(career, opts); } // [intl]
/** Hub summary (also in getHub().intl). */
export function getIntlHub(career) { return intl.hubIntl(career); } // [intl]
/** Running (or last finished) event: pools, knockout, squad, medals. */
export function getIntlEvent(career) { return intl.getIntlEvent(career); } // [intl]
/** Coach: accept/decline the national-team invitation. */
export function respondCoachInvite(career, accept) { return intl.respondCoachInvite(career, accept); } // [intl]
/** The user's national match this round (3D or sim), or null. */
export function intlNextMatch(career) { return intl.intlNextMatch(career); } // [intl]
export function intlMatchTeams(career, matchId) { return intl.intlMatchTeams(career, matchId); } // [intl]
export function intlMatchConfig(career, matchId) { return intl.intlMatchConfig(career, matchId); } // [intl]
export function intlMatchHumans(career, matchId) { return intl.intlMatchHumans(career, matchId); } // [intl]
export function intlRecordMatch(career, matchId, result) { return intl.intlRecordMatch(career, matchId, result); } // [intl]
export function intlSimulateMatch(career, matchId, opts) { return intl.intlSimulateMatch(career, matchId, opts); } // [intl]
/** { events:[...], medals:[...] } newest first. */
export function getIntlHistory(career) { return intl.intlHistory(career); } // [intl]
