// Spikeline career: the PLAYER role (your athlete, fresh out of college).
import { RATING_KEYS, randomPlayer, normalizeHex, HAIR_STYLES, SLEEVES } from '../data/teams.js';
import { rnd, rint, pick, chance, clamp, r2, roundTo, nextId, P, T, teamList, rosterOf, ovr, ovrAt, userPlayer, userTeam, rngFn } from './state.js';
import { BRANDS, SPONSOR_TIERS, SHOP_ITEMS, AGENT_FEE, AGENT_BOOST, REGULAR_WEEKS, TRADE_DEADLINE_WEEK, MIN_SALARY, MAX_SALARY, COLLEGES, STAT_LABEL } from './data.js';
import { makePlayer, salaryFor, playerValue, shortName } from './players.js';
import { addToTeam, removeFromTeam, autoLineup, isStarter, lineupOvr, SLOTS, SLOT_POS } from './league.js';
import { addNews } from './inbox.js';
import { formatMoney } from './format.js';
import { fixRoster, tradePlayerAway, capRoom, needOf } from './market.js';
import { maybeEvent, expireEvents } from './events.js';
import { hofBreakdown, hofLabel } from './hof.js';
import { retirePlayer } from './progress.js';
import * as cc from './coachcareer.js';
import * as deals from './deals.js'; // [deals] brand deals live in deals.js (shared with the sand tour and the coach role)

export { getEvents, chooseEvent } from './events.js';

const POS_OK = ['S', 'OH', 'MB', 'OPP', 'L'];
const MATCH_RATE = { kills: { OH: 12, OPP: 13, MB: 6.5, S: 1.5, L: 0 }, aces: { OH: 1.1, OPP: 1.3, MB: 0.8, S: 1.0, L: 0.2 }, blocks: { OH: 1.0, OPP: 1.6, MB: 2.6, S: 0.6, L: 0 }, digs: { OH: 6, OPP: 3.5, MB: 1.5, S: 5, L: 9.5 }, assists: { S: 34, OH: 0.5, OPP: 0.3, MB: 0.3, L: 2 } };

// ------------------------------------------------------------------ setup
export function setupPlayer(c, opts) {
  const pos = POS_OK.includes(opts.pos) ? opts.pos : 'OH';
  const college = pick(c, COLLEGES);
  const p = makePlayer(c, { pos, age: 22, ovr: rint(c, 56, 59), potBoost: 0.7, rookie: true, college, name: cleanName(opts.name) || 'Rookie Player', years: 3 });
  p.user = true;
  p.devCurve = 'normal';
  if (Number.isFinite(Number(opts.num)) && opts.num >= 1 && opts.num <= 99) p.num = Math.round(opts.num);
  if (opts.look && typeof opts.look === 'object') {
    const l = opts.look;
    if (Number.isFinite(Number(l.skin))) p.look.skin = clamp(Math.round(l.skin), 0, 5);
    if (HAIR_STYLES.includes(l.hair)) p.look.hair = l.hair;
    if (normalizeHex(l.hairColor)) p.look.hairColor = normalizeHex(l.hairColor);
    if (Number.isFinite(Number(l.height))) p.look.height = r2(clamp(Number(l.height), c.division === 'girls' ? 1.55 : 1.7, c.division === 'girls' ? 1.97 : 2.1));
    if (l.headband === null || normalizeHex(l.headband)) p.look.headband = l.headband === null ? null : normalizeHex(l.headband);
    if (SLEEVES.includes(l.sleeves)) p.look.sleeves = l.sleeves;
    if (normalizeHex(l.kneepads)) p.look.kneepads = normalizeHex(l.kneepads);
  }
  if (!p.traits.length) p.traits.push(pick(c, ['gymrat', 'showtime', 'clutch', 'leader']));
  p.rookieSeason = 1;
  c.userPlayerId = p.id;
  const stat = pos === 'S' ? `${rint(c, 3900, 4600)} assists` : pos === 'L' ? `${rint(c, 1500, 1900)} digs` : pos === 'MB' ? `${rint(c, 520, 700)} blocks, ${rint(c, 700, 900)} kills` : `${rint(c, 1500, 1900)} kills, ${rint(c, 120, 190)} aces`;
  c.user = {
    name: p.name, trust: 50, reputation: 15, cash: 25000, focus: 'balanced', workload: 'normal',
    items: { trainer: 0, recovery: 0, agent: 1, nutrition: 0 },
    sponsors: [], sponsorOffers: [], offers: [], tradeRequest: null, recentEvents: [],
    college, collegeSummary: `Four seasons at ${college}: ${stat}, two-time all-conference, conference player of the year as a senior. Scouts call you a first-round talent with a high ceiling.`,
    seasonIncome: 0, seasonExpenses: 0, careerEarnings: 0, retiredFromPlay: false, jobOffers: [],
  };
  makeEntryOffers(c);
  addNews(c, 'story', `Welcome to the pros, ${p.name}. Three teams want you. Pick your first contract.`, 'good', [], { user: true });
}

function cleanName(v) { return typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24) : ''; }

function bestAtPos(c, team, pos, excludeId) {
  return rosterOf(c, team.id).filter((x) => x.id !== excludeId && x.pos === pos).reduce((b, x) => Math.max(b, ovr(x)), 0);
}
function roleFor(c, team, p) {
  const top = bestAtPos(c, team, p.pos, p.id);
  const second = rosterOf(c, team.id).filter((x) => x.id !== p.id && x.pos === p.pos).map((x) => ovr(x)).sort((a, b) => b - a)[1] || 0;
  const slots = p.pos === 'OH' || p.pos === 'MB' ? 2 : 1;
  const bar = slots === 2 ? second : top;
  const me = ovr(p) + ((c.user.trust ?? 50) - 50) / 7;
  return me >= bar ? 'Starter' : me >= bar - 4 ? 'Rotation' : 'Bench';
}
const ROLE_TEXT = { Starter: 'Starts from day one', Rotation: 'Fights for minutes, starts some', Bench: 'Learns behind veterans' };

function makeEntryOffers(c) {
  const me = userPlayer(c);
  const ranked = teamList(c).map((t) => ({ t, o: lineupOvr(c, t) })).sort((a, b) => b.o - a.o);
  // the "build around you" offer comes from the weak team whose starters at your position are weakest
  const slotBar = (t) => rosterOf(c, t.id).filter((x) => x.id !== me.id && x.pos === me.pos).map(ovr).sort((a, b) => b - a)[me.pos === 'OH' || me.pos === 'MB' ? 1 : 0] || 0;
  const weak = ranked.slice(7).sort((a, b) => slotBar(a.t) - slotBar(b.t))[0].t;
  const picks = [ranked[rint(c, 0, 2)].t, ranked[rint(c, 3, 6)].t, weak];
  const kinds = [
    { role: 'Bench', pay: 0.85, pitch: 'A contender. You would learn from the best and chase a ring right away.' },
    { role: 'Rotation', pay: 1, pitch: 'A playoff hopeful. Earn your spot in camp and you play.' },
    { role: 'Starter', pay: 1.25, pitch: 'A rebuilding team that will build around you. Big minutes, big pressure.' },
  ];
  c.user.offers = picks.map((t, i) => {
    const k = kinds[i];
    const salary = roundTo(120000 * k.pay * (1 + AGENT_BOOST[c.user.items.agent]), 5000);
    return { id: nextId(c, 'o'), kind: 'entry', teamId: t.id, role: k.role, salary, years: 3, pitch: k.pitch };
  });
}

function offerView(c, o) {
  const t = T(c, o.teamId);
  return { id: o.id, teamId: o.teamId, teamName: t.name, abbr: t.abbr, colors: { ...t.colors }, teamOvr: lineupOvr(c, t), role: o.role,
    salary: o.salary, salaryLabel: formatMoney(o.salary), years: o.years, pitch: o.pitch, expectedStarts: ROLE_TEXT[o.role], kind: o.kind };
}

export function getOffers(c) {
  if (c.role !== 'player') return [];
  return (c.user.offers || []).map((o) => offerView(c, o));
}

export function acceptOffer(c, offerId) {
  if (c.role !== 'player') return { ok: false, reason: 'Coaches take job offers (acceptJobOffer)' };
  const o = (c.user.offers || []).find((x) => x.id === offerId);
  if (!o) return { ok: false, reason: 'That offer is gone' };
  const me = userPlayer(c);
  const team = T(c, o.teamId);
  const moving = me.teamId !== team.id;
  if (moving) { addToTeam(c, team, me); c.user.trust = o.role === 'Starter' ? 62 : o.role === 'Rotation' ? 52 : 44; }
  me.contract = { salary: o.salary, years: o.years };
  c.userTeamId = team.id;
  c.user.promise = { teamId: team.id, role: o.role };
  c.user.offers = [];
  c.user.tradeRequest = null;
  fixRoster(c, team);
  autoLineup(c, team);
  addNews(c, 'signing', o.kind === 'entry' ? `You sign your rookie deal with the ${team.name}: ${formatMoney(o.salary)} a year for ${o.years} years.`
    : o.kind === 'resign' ? `You re-sign with the ${team.name}: ${formatMoney(o.salary)} x ${o.years}.` : `You sign with the ${team.name} in free agency: ${formatMoney(o.salary)} x ${o.years}.`, 'good', [team.id], { user: true });
  return { ok: true, teamName: team.name };
}

export function negotiateOffer(c, offerId, ask) {
  const o = (c.user.offers || []).find((x) => x.id === offerId);
  if (!o) return { ok: false, reason: 'That offer is gone' };
  if (o.pushed) return { ok: true, success: false, withdrawn: false, text: 'They already gave their final answer.', offer: offerView(c, o) };
  o.pushed = true;
  const me = userPlayer(c);
  const lev = (ovr(me) - 60) / 60 + (c.user.reputation || 0) / 250;
  const p = clamp(0.35 + c.user.items.agent * 0.12 + lev, 0.1, 0.9);
  if (chance(c, p)) {
    if (ask === 'years') o.years = clamp(o.years + 1, 1, 5);
    else if (ask === 'role' && o.role !== 'Starter') o.role = o.role === 'Bench' ? 'Rotation' : 'Starter';
    else o.salary = clamp(roundTo(o.salary * 1.12, 5000), MIN_SALARY, MAX_SALARY);
    return { ok: true, success: true, withdrawn: false, text: 'Your agent got it done.', offer: offerView(c, o) };
  }
  if (o.kind !== 'entry' && chance(c, 0.25)) {
    c.user.offers = c.user.offers.filter((x) => x !== o);
    return { ok: true, success: false, withdrawn: true, text: `${T(c, o.teamId).name} pulled the offer.` };
  }
  return { ok: true, success: false, withdrawn: false, text: 'They will not budge.', offer: offerView(c, o) };
}

export function ensureTeam(c) {
  if (c.role !== 'player' || c.userTeamId) return;
  if (c.user.retiredFromPlay) { if (c.user.jobOffers?.length) cc.acceptJobOffer(c, c.user.jobOffers[0].id); return; }
  const offers = c.user.offers || [];
  if (!offers.length) makeEntryOffers(c);
  const best = c.user.offers.reduce((b, o) => (!b || o.salary > b.salary ? o : b), null);
  acceptOffer(c, best.id);
}

export function setTrainingFocus(c, focus, workload) {
  if (c.role !== 'player') return { ok: false, reason: 'Player role only (coaches use setTrainingPlan)' };
  if (focus !== undefined && focus !== null) {
    if (focus !== 'balanced' && !RATING_KEYS.includes(focus)) return { ok: false, reason: 'Unknown focus' };
    c.user.focus = focus;
  }
  if (workload !== undefined && workload !== null) {
    if (!['rest', 'normal', 'extra'].includes(workload)) return { ok: false, reason: 'Workload: rest, normal or extra' };
    c.user.workload = workload;
  }
  return { ok: true, focus: c.user.focus, workload: c.user.workload };
}

// ------------------------------------------------------------------ in-season
export function afterUserMatch(c, f, res) {
  const me = userPlayer(c);
  if (!me) return;
  const l = res.lines[me.id];
  const started = (res.starters?.[0] || []).includes(me.id) || (res.starters?.[1] || []).includes(me.id);
  const won = res.winnerId === me.teamId;
  if (started && l) {
    const sets = res.sets[0] + res.sets[1];
    const perf = (l.points + l.digs * 0.35 + l.assists * 0.09 - l.errors * 0.5) / Math.max(1, sets);
    const exp = me.pos === 'L' ? 1.9 : me.pos === 'S' ? 1.6 : me.pos === 'MB' ? 2.1 : 3.0;
    const d = clamp(perf - exp, -2, 3);
    c.user.reputation = r2(clamp(c.user.reputation + (d * 0.25 + (won ? 0.15 : 0) + (f.stage !== 'regular' ? 0.5 : 0)) * (me.traits.includes('showtime') ? 1.35 : 1), 0, 100));
    c.user.trust = r2(clamp(c.user.trust + d * 1.1 + (won ? 0.4 : -0.2), 0, 100));
    if (f.stage === 'final' && won) c.user.reputation = r2(clamp(c.user.reputation + 8, 0, 100));
  }
}

function sponsorWeekly(c) { return deals.collectWeekly(c); } // [deals] weekly deal money + signature royalties (terms and cuts: deals.js)

function statRate(c, me, stat) {
  const s = me.stats.season;
  if (s.starts >= 5) return s[stat] / Math.max(1, s.matches);
  return MATCH_RATE[stat][me.pos] * (0.75 + (ovr(me) - 55) / 60);
}

// [deals] makeSponsorOffer moved to deals.makeOffer (tiers, duties, terms, haggling).

function maybeTradeUser(c) {
  const u = c.user;
  const me = userPlayer(c);
  const team = userTeam(c);
  if (!me || !team || c.phase !== 'regular' || c.week < 5 || c.week > TRADE_DEADLINE_WEEK) return;
  let reason = null;
  if (u.tradeRequest && c.week >= u.tradeRequest.week) reason = 'The front office granted your trade request.';
  else if (u.trust < 25 && chance(c, 0.08)) reason = 'Word is the coach had lost faith in you.';
  else if (!isStarter(c, team, me.id) && me.contract.salary > salaryFor(ovr(me), me.age) * 1.3 && chance(c, 0.03)) reason = `${team.name} needed to move salary.`;
  else if (chance(c, 0.006)) reason = `${team.name} wanted depth at another position and you were the price.`;
  if (!reason) return;
  const to = tradePlayerAway(c, me, reason);
  if (to) {
    c.userTeamId = to.id;
    u.trust = 50; u.tradeRequest = null; u.promise = null;
    me.morale = clamp(me.morale + (reason.startsWith('The front office granted') ? 8 : -6), 0, 100);
    autoLineup(c, to);
  }
}

export function weekly(c) {
  const u = c.user;
  const me = userPlayer(c);
  if (!me || !c.userTeamId) return;
  const team = userTeam(c);
  // money
  if (c.phase === 'regular') {
    const pay = Math.round(me.contract.salary / REGULAR_WEEKS);
    const spons = sponsorWeekly(c);
    const fee = Math.round((pay + spons) * AGENT_FEE[u.items.agent]);
    const living = Math.round((me.contract.salary * 0.12 + 20000) / REGULAR_WEEKS);
    u.cash += pay + spons - fee - living;
    u.seasonIncome += pay + spons; u.seasonExpenses += fee + living; u.careerEarnings += pay + spons;
  }
  // playing time and morale
  const starting = isStarter(c, team, me.id);
  me.morale = r2(clamp(me.morale + (starting ? 0.6 : -1.1) + (u.workload === 'extra' ? -0.3 : u.workload === 'rest' ? 0.4 : 0), 0, 100));
  if (u.workload === 'extra' && !starting) u.trust = r2(clamp(u.trust + 0.6, 0, 100));
  u.trust = r2(u.trust + (50 - u.trust) * 0.02);
  // reputation drifts toward what your level and titles earn you
  const repTarget = clamp((ovr(me) - 50) * 2.3 + me.awards.length * 2 + (starting ? 4 : -6), 5, 95);
  u.reputation = r2(clamp(u.reputation + (repTarget - u.reputation) * 0.03, 0, 100));
  // [deals] sponsor offers, duties and terms: deals.weekly (called from season.js after this)
  // story events
  expireEvents(c);
  maybeEvent(c, 0.4);
  maybeTradeUser(c);
}

export function seasonEnd(c, aw) {
  const u = c.user;
  const me = userPlayer(c);
  if (!me) return;
  const team = userTeam(c);
  // [deals] sponsor bonuses, key terms and renewals: deals.seasonEnd (called from season.js)
  // awards bump reputation
  const mine = me.awards.filter((a) => a.season === c.season).map((a) => a.award);
  if (mine.length) {
    u.reputation = r2(clamp(u.reputation + mine.length * 6 + (mine.includes('MVP') ? 10 : 0), 0, 100));
    addNews(c, 'award', `Your season ${c.season} honours: ${mine.join(', ')}.`, 'good', [team.id], { user: true });
  }
  const s = me.stats.season;
  addNews(c, 'story', `Season ${c.season} in the books: ${s.matches} matches, ${s.points} points, ${s.digs} digs, ${s.assists} assists. OVR ${ovr(me)}.`, 'info', [team.id], { user: true });
  u.seasonIncomeLast = u.seasonIncome; u.seasonExpensesLast = u.seasonExpenses;
}

function teamWins(c, teamId) {
  return c.fixtures.filter((f) => f.stage === 'regular' && f.played && f.result.winnerId === teamId).length;
}

export function seasonStart(c) {
  const u = c.user;
  u.seasonIncome = 0; u.seasonExpenses = 0;
  // upkeep items
  let cost = 0;
  for (const it of SHOP_ITEMS) if (it.upkeep && u.items[it.id]) cost += it.price[u.items[it.id]];
  if (cost) {
    if (u.cash >= cost) { u.cash -= cost; u.seasonExpenses += cost; addNews(c, 'story', `Season upkeep paid: ${formatMoney(cost)} (trainer, nutrition).`, 'info', [], { user: true }); }
    else { for (const it of SHOP_ITEMS) if (it.upkeep) u.items[it.id] = 0; addNews(c, 'story', 'You could not cover your trainer and chef this season. They are gone.', 'bad', [], { user: true }); }
  }
  deals.seasonStart(c); // [deals] (was: u.sponsorOffers = []) renewal offers wait into the new season
  c.events = [];
  if (u.tradeRequest) u.tradeRequest.week = 5;
}

// ------------------------------------------------------------------ offseason contracts
function makeFAOffers(c) {
  const me = userPlayer(c);
  const u = c.user;
  const cur = userTeam(c);
  const o = ovr(me);
  const boost = 1 + AGENT_BOOST[u.items.agent] + u.reputation / 600;
  const base = salaryFor(o, me.age);
  const offers = [];
  const years = me.age <= 26 ? rint(c, 3, 4) : me.age <= 30 ? rint(c, 2, 3) : rint(c, 1, 2);
  if (cur && !u.tradeRequest && u.trust >= 30) offers.push({ id: nextId(c, 'o'), kind: 'resign', teamId: cur.id, role: roleFor(c, cur, me), salary: clamp(roundTo(base * (0.95 + rnd(c) * 0.15) * boost, 5000), MIN_SALARY, MAX_SALARY), years, pitch: `${cur.name} want you back.` });
  const n = clamp(1 + Math.floor(o / 22) + u.items.agent - 1 + (u.reputation > 60 ? 1 : 0), 2, 5);
  const others = teamList(c).filter((t) => t.id !== me.teamId).map((t) => ({ t, s: (needOf(c, t)[me.pos] ? 6 : 0) + capRoom(c, t) / 150000 + rnd(c) * 5 })).sort((a, b) => b.s - a.s).slice(0, n);
  for (const { t } of others) {
    const role = roleFor(c, t, me);
    const mult = role === 'Starter' ? 1.05 : role === 'Rotation' ? 0.97 : 0.88;
    offers.push({ id: nextId(c, 'o'), kind: 'free-agent', teamId: t.id, role, salary: clamp(roundTo(base * mult * (0.9 + rnd(c) * 0.2) * boost, 5000), MIN_SALARY, MAX_SALARY), years: clamp(years + rint(c, -1, 1), 1, 5),
      pitch: t.personality === 'win-now' ? 'They are going all-in for a title.' : t.personality === 'youth' ? 'A young core on the rise.' : t.personality === 'flashy' ? 'Big market, bright lights.' : t.personality === 'thrifty' ? 'Smart, steady organisation.' : 'A solid, well-run club.' });
  }
  u.offers = offers;
}

export function freeAgencyStart(c) {
  const me = userPlayer(c);
  const u = c.user;
  if (!me || u.retiredFromPlay) return;
  if (me.age >= 40) { retire(c, true); return; }
  if (me.contract.years <= 0) {
    makeFAOffers(c);
    addNews(c, 'offer', `Your contract is up. ${u.offers.length} offers on the table.`, 'good', [], { user: true });
  } else if (u.tradeRequest) {
    const to = tradePlayerAway(c, me, 'Your offseason trade request was granted.');
    if (to) { c.userTeamId = to.id; u.trust = 50; u.tradeRequest = null; u.promise = null; }
  }
}

export function freeAgencyEnd(c) {
  const me = userPlayer(c);
  const u = c.user;
  if (!me || u.retiredFromPlay) { if (u.retiredFromPlay && u.jobOffers?.length) cc.acceptJobOffer(c, u.jobOffers[0].id); return; }
  if (me.contract.years <= 0) {
    if (!u.offers.length) makeFAOffers(c);
    const best = u.offers.reduce((b, o) => (!b || o.salary * (o.role === 'Starter' ? 1.1 : 1) > b.salary * (b.role === 'Starter' ? 1.1 : 1) ? o : b), null);
    if (best) { addNews(c, 'offer', 'Your agent picked the best offer for you.', 'info', [], { user: true }); acceptOffer(c, best.id); }
  }
  u.offers = [];
}

export function requestTrade(c) {
  if (c.role !== 'player' || !c.userTeamId) return { ok: false, reason: 'Player role only' };
  if (c.user.tradeRequest) return { ok: false, reason: 'You already asked out' };
  const deadlinePassed = c.phase === 'regular' && c.week > TRADE_DEADLINE_WEEK || c.phase === 'playoffs' || c.phase === 'final';
  c.user.tradeRequest = { season: c.season, week: c.phase === 'regular' ? c.week + rint(c, 1, 3) : 5 };
  c.user.trust = r2(clamp(c.user.trust - 10, 0, 100));
  const me = userPlayer(c);
  me.morale = r2(clamp(me.morale + 3, 0, 100));
  addNews(c, 'trade', 'You asked the front office for a trade.', 'info', [c.userTeamId], { user: true });
  return { ok: true, text: deadlinePassed ? 'The deadline has passed: they will move you in the offseason.' : 'They will look for a deal in the next few weeks.' };
}

// ------------------------------------------------------------------ sponsors [deals] (all in deals.js now)
export function getSponsorOffers(c) { return c.role === 'player' ? deals.getOffers(c) : []; }
export function getSponsors(c) { return c.role === 'player' ? deals.getActive(c) : []; }
export function acceptSponsor(c, offerId) { return c.role === 'player' ? deals.signDeal(c, offerId) : { ok: false, reason: 'Player role only' }; }
export function dropSponsor(c, sponsorId) { return c.role === 'player' ? deals.dropDeal(c, sponsorId) : { ok: false, reason: 'Player role only' }; }

// ------------------------------------------------------------------ shop
export function getShop(c) {
  if (c.role !== 'player') return [];
  const u = c.user;
  return SHOP_ITEMS.map((it) => {
    const tier = u.items[it.id] || 0;
    const next = tier + 1;
    const maxed = tier >= it.maxTier;
    return { id: it.id, name: it.name, desc: it.desc, tier, maxTier: it.maxTier, owned: tier > 0, maxed,
      price: maxed ? 0 : it.price[next], priceLabel: maxed ? 'Maxed' : formatMoney(it.price[next]) + (it.upkeep ? ' / season' : ''),
      upkeepLabel: it.upkeep ? 'Paid every season' : 'One-time', effect: it.effect[tier] || 'None yet', nextEffect: maxed ? null : it.effect[next] };
  });
}
export function buy(c, itemId) {
  if (c.role !== 'player') return { ok: false, reason: 'Player role only' };
  const it = SHOP_ITEMS.find((x) => x.id === itemId);
  if (!it) return { ok: false, reason: 'No such item' };
  const u = c.user;
  const tier = u.items[it.id] || 0;
  if (tier >= it.maxTier) return { ok: false, reason: 'Already maxed' };
  const price = it.price[tier + 1];
  if (u.cash < price) return { ok: false, reason: `You need ${formatMoney(price)} (you have ${formatMoney(u.cash)})` };
  u.cash -= price; u.seasonExpenses += price;
  u.items[it.id] = tier + 1;
  return { ok: true, text: `${it.name}: ${it.effect[tier + 1]}` };
}

// ------------------------------------------------------------------ hall of fame / retirement
export function getHallOfFame(c, playerId) {
  const p = P(c, playerId || c.userPlayerId);
  if (!p) {
    const snap = c.user && c.user.finalCareer;
    return snap ? { score: snap.hof, label: hofLabel(snap.hof), lines: snap.hofLines || [] } : { score: 0, label: hofLabel(0), lines: [] };
  }
  const b = hofBreakdown(c, p);
  return { score: b.score, label: hofLabel(b.score), lines: b.lines };
}

export function retire(c, forced = false) {
  if (c.role !== 'player' || c.user.retiredFromPlay) return { ok: false, reason: 'Nothing to retire from' };
  if (!forced && !(c.phase.startsWith('offseason') || c.phase === 'preseason')) return { ok: false, reason: 'Finish the season first (retire in the offseason).' };
  const me = userPlayer(c);
  const b = hofBreakdown(c, me);
  c.user.finalCareer = { name: me.name, pos: me.pos, age: me.age, seasons: me.seasons.length, career: { ...me.stats.career }, awards: me.awards.slice(), hof: b.score, hofLines: b.lines, lines: me.seasons.slice() };
  c.user.retiredFromPlay = true;
  const lastTeam = c.userTeamId;
  addNews(c, 'retire', `${forced ? 'Time catches everyone. ' : ''}You retire after ${me.seasons.length} pro seasons. Hall of fame score: ${b.score} (${hofLabel(b.score)}).`, 'info', lastTeam ? [lastTeam] : [], { user: true });
  retirePlayer(c, me);
  c.userPlayerId = null;
  c.userTeamId = null;
  c.user.offers = [];
  c.user.sponsors = [];
  c.user.sponsorOffers = [];
  c.events = [];
  c.user.jobOffers = cc.makeJobOffers(c, 'retired', lastTeam);
  return { ok: true, text: 'Coaching offers are waiting (getJobOffers), or end your career (endCareer).', jobOffers: cc.getJobOffers(c) };
}

export function endCareer(c) {
  if (c.role !== 'player' || !c.user.retiredFromPlay) return { ok: false, reason: 'Retire first' };
  c.phase = 'retired';
  c.user.jobOffers = [];
  return { ok: true };
}
