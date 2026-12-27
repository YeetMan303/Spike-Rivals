// Spikeline career, SAND TOUR: your athlete. Creation ("fresh out of college" with three partner offers),
// training between stops, sponsors and gear, story events, reputation, retirement and the Hall of Fame.
import { RATING_KEYS, RATING_LABELS } from '../../data/teams.js';
import { rnd, rint, pick, chance, clamp, r2, nextId, rrange, noise } from '../state.js';
import { addNews } from '../inbox.js';
import { formatMoney } from '../format.js';
import { BRANDS, SPONSOR_TIERS } from '../data.js';
import { SAND_SHOP, SAND_SHOP_BY_ID, AGENT_FEE, WORKLOADS, SAND_BONUS, SAND_EVENTS, ROLES, COUNTRY, COUNTRY_REGION, STOPS } from './data.js';
import { SP, PR, userP, userPair, partnerOf, makeSandPlayer, formPair, sandOvr, rankedPairs, rankPoints, surname, addChem, pairName } from './model.js';
import { ensureFreePool } from './partner.js';
import * as deals from '../deals.js'; // [deals]
import { MEDAL_AWARD_PTS } from '../intldata.js'; // [intl]

// ------------------------------------------------------------------ creation
export function setupAthlete(c, opts = {}) {
  const role = opts.role === 'blocker' ? 'blocker' : 'defender';
  const country = COUNTRY[opts.country] ? opts.country : 'USA';
  const me = makeSandPlayer(c, { role, country, age: 22, ovr: 59, potBoost: 0.8, name: (opts.name || 'Rookie').slice(0, 22), look: opts.look || null, num: opts.num || 7, rookie: true });
  me.user = true;
  me.traits = [];
  me.devCurve = 'normal';
  me.morale = 72;
  for (const k of RATING_KEYS) me.caps[k] = r2(Math.max(me.caps[k], me.ratings[k] + 2.2));
  c.userPlayerId = me.id;
  c.user = {
    playerId: me.id, name: me.name, country, home: COUNTRY_REGION[country] || 'NAm', location: COUNTRY_REGION[country] || 'NAm',
    cash: 18000, reputation: 12, items: { coach: 0, physio: 0, travel: 0, shades: 0, agent: 0 },
    training: { focus: 'balanced', workload: 'normal' }, sponsors: [], sponsorOffers: [], exPartners: [], pairHistory: [],
    college: { name: me.college, line: collegeLine(c, me) }, startOffers: [], lastTrain: [], seasonLog: [], asked: {}, recentEvents: [],
    expenses: { season: 0, career: 0 }, income: { season: 0, career: 0 },
  };
  makeStartOffers(c);
}

function collegeLine(c, me) {
  const w = rint(c, 24, 38), l = rint(c, 3, 10);
  return me.role === 'blocker' ? `${w}-${l} senior year, conference blocks leader. Scouts love your reach.` : `${w}-${l} senior year, conference digs leader. Scouts love your reads.`;
}

/** Three partners want you as you turn pro: a fading star, your college partner, a steady pro. */
function makeStartOffers(c) {
  const me = userP(c);
  const want = me.role === 'blocker' ? 'defender' : 'blocker';
  const star = makeSandPlayer(c, { role: want, country: me.country, age: rint(c, 32, 34), ovr: rint(c, 70, 73) });
  star.caps = { ...star.ratings };
  const mate = makeSandPlayer(c, { role: want, country: me.country, age: 22, ovr: rint(c, 57, 59), potBoost: 0.6, rookie: true, college: me.college });
  const pro = makeSandPlayer(c, { role: want, country: me.country, age: rint(c, 26, 28), ovr: rint(c, 63, 65) });
  c.user.startOffers = [
    { id: 'o1', playerId: star.id, kind: 'star', chem: 34, pitch: `A ${star.age}-year-old former tour winner who needs a young partner for one last run. Big results now, a short window.` },
    { id: 'o2', playerId: mate.id, kind: 'college', chem: 62, pitch: `Your college partner. You already read each other: chemistry starts high and you grow together.` },
    { id: 'o3', playerId: pro.id, kind: 'pro', chem: 44, pitch: `A steady tour pro in their prime. Solid, reliable, and hungry for a breakthrough.` },
  ];
}

export function getStartOffers(c) {
  return (c.user.startOffers || []).map((o) => {
    const p = SP(c, o.playerId);
    if (!p) return null;
    return { id: o.id, kind: o.kind, playerId: p.id, name: p.name, role: p.role, roleLabel: ROLES[p.role].label, age: p.age, ovr: sandOvr(p), chemistry: o.chem,
      points: rankPoints(c, p), traits: p.traits.slice(), pitch: o.pitch, look: { ...p.look }, num: p.num, country: p.country };
  }).filter(Boolean);
}

export function acceptStartOffer(c, offerId) {
  const o = (c.user.startOffers || []).find((x) => x.id === offerId);
  const me = userP(c);
  if (!o || !me) return { ok: false, reason: 'That offer is gone.' };
  const p = SP(c, o.playerId);
  if (!p) return { ok: false, reason: 'That player is gone.' };
  if (me.pairId) return { ok: false, reason: 'You already have a partner.' };
  if (p.pairId) return { ok: false, reason: `${p.name} found someone else.` };
  const pr = formPair(c, me, p, o.chem);
  pr.happy = 75;
  c.user.startOffers = [];
  addNews(c, 'signing', `You turn pro with ${p.name}. The ${c.season === 1 ? 'first' : 'new'} tour season is days away.`, 'good', [], { user: true });
  ensureFreePool(c);
  return { ok: true, partnerName: p.name, pairId: pr.id };
}

// ------------------------------------------------------------------ training
export function setTraining(c, focus, workload) {
  const t = c.user.training;
  if (focus !== undefined) { if (focus !== 'balanced' && !RATING_KEYS.includes(focus)) return { ok: false, reason: 'Unknown focus' }; t.focus = focus; }
  if (workload !== undefined) { if (!WORKLOADS[workload]) return { ok: false, reason: 'Unknown workload' }; t.workload = workload; }
  return { ok: true, training: { ...t } };
}

const PEAK = { early: 27, normal: 29, late: 31 };
export const peakOf = (p) => PEAK[p.devCurve] || 29;
function ageFactor(p) { const pk = peakOf(p), a = p.age; return a <= pk - 5 ? 1.3 : a <= pk - 2 ? 1.05 : a <= pk ? 0.6 : a <= pk + 2 ? 0.22 : 0.05; }
function grow(p, k, amount) {
  if (!(amount > 0)) return 0;
  const before = p.ratings[k];
  const head = clamp((p.caps[k] - before) / 1.2, 0, 1);
  p.ratings[k] = r2(clamp(before + amount * head, 1, Math.min(10, p.caps[k])));
  if (p.ratings[k] < before) p.ratings[k] = before;
  return p.ratings[k] - before;
}

/**
 * Between stops: everyone trains a little; the user follows their plan. energyGain is the recovery before travel.
 * Returns the user's training report lines.
 */
export function weeklyTraining(c, rested) {
  const me = userP(c);
  const report = [];
  for (const p of Object.values(c.league.players)) {
    if (p.retired) continue;
    const injured = !!p.injury;
    if (p.user) continue;
    const g = 0.012 * ageFactor(p) * (p.traits.includes('gymrat') ? 1.25 : 1) * (injured ? 0.3 : 1);
    for (const k of RATING_KEYS) grow(p, k, g * rrange(c, 0.5, 1.5));
    p.energy = r2(clamp(p.energy + 20 + (p.traits.includes('iron') ? 5 : 0), 0, 100));
    if (p.injury) { p.injury.weeks--; if (p.injury.weeks <= 0) p.injury = null; }
    else if (chance(c, 0.006 * (p.energy < 50 ? 2 : 1) * (p.age >= 33 ? 1.3 : 1) * (p.traits.includes('iron') ? 0.4 : 1))) p.injury = { weeks: 1 + rint(c, 0, 3), what: 'knock' };
  }
  if (me) {
    const t = c.user.training;
    const wl = WORKLOADS[t.workload] || WORKLOADS.normal;
    const coach = c.user.items?.coach || 0;
    const base = 0.03 * ageFactor(me) * wl.grow * (1 + coach * 0.15) * (me.injury ? 0.25 : 1) * (0.85 + (me.morale / 100) * 0.3) * deals.trainMult(c, c.week); // [deals] shoots eat practice
    const gains = {};
    for (const k of RATING_KEYS) {
      const w = t.focus === 'balanced' ? 1 : (k === t.focus ? 3.2 : 0.35);
      const gv = grow(me, k, base * w * rrange(c, 0.7, 1.3));
      if (gv > 0.004) gains[k] = gv;
    }
    for (const [k, v] of Object.entries(gains).sort((a, b) => b[1] - a[1]).slice(0, 3)) report.push(`+${v.toFixed(2)} ${RATING_LABELS[k].toLowerCase()}`);
    const physio = c.user.items?.physio || 0;
    const rec = (wl.energy + (rested ? 18 : 0)) * (1 + physio * 0.25) + (me.traits.includes('iron') ? 4 : 0);
    me.energy = r2(clamp(me.energy + rec, 0, 100));
    const pr = userPair(c);
    if (pr && wl.chem) { addChem(c, pr, wl.chem); if (wl.chem >= 3) report.push(`+${wl.chem} chemistry`); }
    if (me.injury) { me.injury.weeks--; if (me.injury.weeks <= 0) { me.injury = null; report.push('Back from injury'); } }
    else {
      const risk = 0.008 * (wl.injury || 1) * (me.energy < 50 ? 2 : 1) * (1 - physio * 0.2) * (me.age >= 33 ? 1.3 : 1);
      if (chance(c, risk)) { me.injury = { weeks: 1 + rint(c, 0, 2), what: pick(c, ['sore shoulder', 'rolled ankle', 'tight back', 'jammed finger']) }; addNews(c, 'injury', `You picked up a ${me.injury.what} (${me.injury.weeks} wk).`, 'bad', [], { user: true }); report.push('Injured!'); }
    }
    // the partner trains too (AI rates)
    const mate = partnerOf(c, me);
    if (mate && pr && t.workload === 'partner') for (const k of RATING_KEYS) grow(mate, k, 0.006);
    c.user.lastTrain = report;
  }
  return report;
}

// ------------------------------------------------------------------ preseason training camp (once a season)
export function campInfo(c) {
  const used = c.user.campSeason === c.season;
  const price = Math.min(45000, 12000 + (c.season - 1) * 4000);
  return { available: c.phase === 'preseason' && !used, used, price, priceLabel: formatMoney(price),
    text: 'A week away with a sand coach: a big jump in your training focus, +6 chemistry if your partner comes, -10 energy.' };
}
export function trainingCamp(c) {
  const info = campInfo(c);
  const me = userP(c);
  if (!me) return { ok: false, reason: 'No athlete.' };
  if (info.used) return { ok: false, reason: 'You already went to camp this season.' };
  if (c.phase !== 'preseason') return { ok: false, reason: 'Camps run in the preseason.' };
  if (c.user.cash < info.price) return { ok: false, reason: `Camp costs ${info.priceLabel}.` };
  spend(c, info.price, 'Training camp');
  c.user.campSeason = c.season;
  const t = c.user.training;
  const gains = [];
  for (const k of RATING_KEYS) {
    const w = t.focus === 'balanced' ? 1 : (k === t.focus ? 3 : 0.4);
    const g = grow(me, k, 0.03 * 6 * w * ageFactor(me) * (1 + (c.user.items?.coach || 0) * 0.15));
    if (g > 0.01) gains.push(`+${g.toFixed(2)} ${RATING_LABELS[k].toLowerCase()}`);
  }
  me.energy = r2(clamp(me.energy - 10, 0, 100));
  const pr = userPair(c);
  if (pr) addChem(c, pr, 6);
  return { ok: true, text: `Camp done: ${gains.slice(0, 3).join(', ') || 'small gains'}${pr ? ', +6 chemistry' : ''}.` };
}

// ------------------------------------------------------------------ money: upkeep, travel, sponsors
export function upkeepPerStop(c) { let s = 0; for (const it of SAND_SHOP) s += it.upkeep[c.user.items?.[it.id] || 0] || 0; return s; }
export function travelCost(hopsN) { return 500 + hopsN * 900; }
export function spend(c, amount, label) {
  c.user.cash -= amount;
  c.user.expenses.season += amount; c.user.expenses.career += amount;
  c.user.ledger = c.user.ledger || [];
  c.user.ledger.push({ season: c.season, week: c.week, label, amount: -amount });
  if (c.user.ledger.length > 40) c.user.ledger.shift();
}
export function earn(c, amount, label) {
  c.user.cash += amount;
  c.user.income.season += amount; c.user.income.career += amount;
  c.user.ledger = c.user.ledger || [];
  c.user.ledger.push({ season: c.season, week: c.week, label, amount });
  if (c.user.ledger.length > 40) c.user.ledger.shift();
}

export function getShop(c) {
  return SAND_SHOP.map((it) => {
    const tier = c.user.items?.[it.id] || 0;
    const next = tier < it.maxTier ? tier + 1 : null;
    return { id: it.id, name: it.name, desc: it.desc, tier, maxTier: it.maxTier, owned: tier > 0, price: next ? it.price[next] : 0, priceLabel: next ? formatMoney(it.price[next]) : 'Maxed',
      upkeep: it.upkeep[tier] || 0, upkeepLabel: it.upkeep[next ?? tier] ? `${formatMoney(it.upkeep[next ?? tier])} per stop` : 'No upkeep', effect: it.effect[tier] || 'Not owned', nextEffect: next ? it.effect[next] : null };
  });
}
export function buy(c, itemId) {
  const it = SAND_SHOP_BY_ID[itemId];
  if (!it) return { ok: false, reason: 'Unknown item' };
  const tier = c.user.items[itemId] || 0;
  if (tier >= it.maxTier) return { ok: false, reason: 'Already maxed out' };
  const price = it.price[tier + 1];
  if (c.user.cash < price) return { ok: false, reason: `You need ${formatMoney(price)} (you have ${formatMoney(c.user.cash)}).` };
  spend(c, price, it.name);
  c.user.items[itemId] = tier + 1;
  return { ok: true, text: `${it.name}: ${it.effect[tier + 1]}` };
}
export function sellItem(c, itemId) {
  const it = SAND_SHOP_BY_ID[itemId];
  if (!it || !(c.user.items[itemId] > 0)) return { ok: false, reason: 'You do not have that.' };
  c.user.items[itemId]--;
  return { ok: true, text: `${it.name} downgraded. Less upkeep per stop.` };
}

// [deals] sponsors are brand deals now (js/career/deals.js, shared with the indoor career): tiers, duties, terms, haggling.
export function maybeSponsorOffers(c, n = 1) {
  deals.ensureDeals(c);
  if (!c.user.deals.firstOffer) { deals.afterSign(c); n--; }
  for (let i = 0; i < n; i++) if (c.user.sponsorOffers.length < 3) deals.makeOffer(c);
}
export function getSponsorOffers(c) { return deals.getOffers(c); }
export function getSponsors(c) { return deals.getActive(c); }
export function acceptSponsor(c, offerId) { return deals.signDeal(c, offerId); }
export function declineSponsor(c, offerId) { return deals.declineDeal(c, offerId); }
export function dropSponsor(c, sponsorId) { return deals.dropDeal(c, sponsorId); }
/** Sponsor money per stop (a twelfth of the season deal, minus the agent's cut). */
export function paySponsors(c) {
  const fee = AGENT_FEE[c.user.items?.agent || 0] || 0;
  let tot = deals.collectStop(c); // [deals] per-stop deal money + signature royalties
  tot = Math.round(tot * (1 - fee));
  if (tot > 0) { earn(c, tot, 'Sponsors'); deals.noteEarned(c, tot); } // [deals]
  return tot;
}
/** Season end: bonuses, key terms, contracts tick down, renewals. [deals] */
export function sponsorSeasonEnd(c) { return deals.seasonEnd(c); }

// ------------------------------------------------------------------ reputation
export function repAfterEvent(c, place, tier) {
  const me = userP(c);
  if (!place) return 0;
  const mult = tier === 'finals' ? 2.2 : tier === 'gold' ? 1.6 : tier === 'silver' ? 1.2 : 0.9;
  let d = place === 1 ? 7 : place === 2 ? 5 : place === 3 ? 4 : place === 4 ? 2.5 : place === 5 ? 1.2 : place === 9 ? 0.3 : -0.6;
  d *= mult;
  if (me?.traits.includes('showtime')) d *= 1.3;
  c.user.reputation = r2(clamp((c.user.reputation || 0) + d, 0, 100));
  return d;
}

// ------------------------------------------------------------------ story events
function fill(t, v) { return t.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? ''); }
export function maybeEvent(c, p = 0.34) {
  const me = userP(c);
  if (!me || (c.events || []).length >= 2 || !chance(c, p)) return null;
  const recent = c.user.recentEvents || (c.user.recentEvents = []);
  const pr = userPair(c);
  const pool = SAND_EVENTS.filter((e) => !recent.includes(e.id) && (pr || !['roles', 'argument', 'windday', 'offer'].includes(e.id)));
  if (!pool.length) return null;
  const tpl = pick(c, pool);
  const mate = partnerOf(c, me);
  const rivals = rankedPairs(c).filter((r) => r.pair.id !== me.pairId).slice(0, 6);
  const rival = rivals.length ? pick(c, rivals).pair : null;
  const next = (c.calendar || []).find((s) => s.status === 'upcoming');
  const vars = { partner: mate ? mate.name : 'Your partner', rival: rival ? pairName(c, rival) : 'A rival pair', city: next ? next.city : 'the next stop',
    brand: (c.user.sponsors || [])[0]?.brand || 'A sponsor' };
  const ev = { id: nextId(c, 'e'), tpl: tpl.id, title: fill(tpl.title, vars), text: fill(tpl.text, vars), season: c.season, week: c.week,
    choices: tpl.choices.map((ch) => ({ id: ch.id, label: fill(ch.label, vars), hint: ch.risk || hintFor(ch.fx), fx: { ...ch.fx } })) };
  c.events.push(ev);
  recent.push(tpl.id); if (recent.length > 6) recent.shift();
  return ev;
}
const FXL = { morale: 'morale', rep: 'reputation', energy: 'energy', form: 'form', chem: 'chemistry', happy: 'partner mood', press: 'brand mood', buzz: 'followers' }; // [deals] press, buzz
function hintFor(fx) {
  const out = [];
  for (const [k, v] of Object.entries(fx || {})) {
    if (k === 'cash') out.push(`${v > 0 ? '+' : '-'}${formatMoney(Math.abs(v))}`);
    else if (FXL[k]) out.push(`${v > 0 ? '+' : '-'} ${FXL[k]}`);
  }
  return out.join(', ');
}
export function getEvents(c) { return (c.events || []).map((e) => ({ id: e.id, title: e.title, text: e.text, choices: e.choices.map((ch) => ({ id: ch.id, label: ch.label, hint: ch.hint })) })); }
export function chooseEvent(c, eventId, choiceId) {
  const ev = (c.events || []).find((e) => e.id === eventId);
  if (!ev) return { ok: false, reason: 'That story is over.' };
  const ch = ev.choices.find((x) => x.id === choiceId);
  if (!ch) return { ok: false, reason: 'Pick one of the choices.' };
  c.events = c.events.filter((e) => e.id !== eventId);
  const me = userP(c), pr = userPair(c);
  const fx = [];
  const say = (n, label) => { const v = Math.round(n); if (v) fx.push(`${v > 0 ? '+' : ''}${v} ${label}`); };
  for (const [k, v] of Object.entries(ch.fx)) {
    if (k === 'morale' && me) { me.morale = r2(clamp(me.morale + v, 0, 100)); say(v, 'morale'); }
    else if (k === 'rep') { c.user.reputation = r2(clamp(c.user.reputation + v, 0, 100)); say(v, 'reputation'); }
    else if (k === 'energy' && me) { me.energy = r2(clamp(me.energy + v, 0, 100)); say(v, 'energy'); }
    else if (k === 'form' && me) { me.form = r2(clamp(me.form + v, -1, 1)); say(v * 10, 'form'); }
    else if (k === 'chem' && pr) { addChem(c, pr, v); say(v, 'chemistry'); }
    else if (k === 'happy' && pr) { pr.happy = r2(clamp(pr.happy + v, 0, 100)); say(v, 'partner mood'); }
    else if (k === 'cash') { if (v > 0) earn(c, v, ev.title); else spend(c, -v, ev.title); fx.push(`${v > 0 ? '+' : '-'}${formatMoney(Math.abs(v))}`); }
    else if (k === 'injuryRisk' && me && !me.injury && chance(c, v)) { me.injury = { weeks: 2, what: 'sore shoulder' }; fx.push('Injured: 2 weeks'); }
    else if (k === 'press') fx.push(...deals.pressFx(c, v)); // [deals]
    else if (k === 'buzz') fx.push(...deals.buzzFx(c, v)); // [deals]
  }
  return { ok: true, text: `You chose: ${ch.label}.`, effects: fx };
}
export function expireEvents(c) { c.events = (c.events || []).filter((e) => e.season === c.season && c.week - e.week <= 2); }

// ------------------------------------------------------------------ hall of fame
const AWARD_PTS = { 'Tour Finals champion': 10, 'Player of the Year': 12, 'Team of the Year': 6, 'Best Blocker': 5, 'Best Defender': 5, 'Best Server': 3, 'Rookie of the Year': 3 };
Object.assign(AWARD_PTS, MEDAL_AWARD_PTS); // [intl] national-event medals (Summit Beach Gold 14, Silver 9, Bronze 6)
export function hofBreakdown(c, p) {
  const s = p.stats.career;
  const lines = [];
  let score = 0;
  const add = (label, v) => { if (v > 0.4) lines.push({ label, points: Math.round(v) }); score += v; };
  const seasons = p.seasons.length + (p.stats.season.matches ? 1 : 0);
  add(`${seasons} tour season${seasons === 1 ? '' : 's'}`, seasons * 1.4);
  add(`${s.titles} tour title${s.titles === 1 ? '' : 's'}`, s.titles * 3.2);
  add(`${s.medals} podium finishes`, s.medals * 0.9);
  add(`${s.wins} match wins`, s.wins / 25);
  const peak = Math.max(sandOvr(p), ...p.seasons.map((x) => x.ovr || 0));
  add(`Peak OVR ${peak}`, Math.max(0, peak - 68) * 0.8);
  const best = Math.min(99, ...p.seasons.map((x) => x.rank || 99));
  if (best <= 10) add(`Best world ranking #${best}`, (11 - best) * 1.1);
  const counts = {};
  for (const a of p.awards) counts[a.award] = (counts[a.award] || 0) + 1;
  for (const [k, n] of Object.entries(counts)) add(`${n}x ${k}`, (AWARD_PTS[k] || 2) * n);
  return { score: Math.round(score), lines };
}
export function hofLabel(score) {
  return score >= 100 ? 'Hall of Famer' : score >= 75 ? 'Knocking on the door' : score >= 50 ? 'Borderline' : score >= 25 ? 'On track' : 'Just getting started';
}
