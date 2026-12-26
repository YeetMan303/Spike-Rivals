// Spikeline career: contracts, salary cap, player value, trades, free agency, the draft, AI roster management.
import { rnd, rint, pick, chance, noise, clamp, r2, roundTo, P, T, teamList, rosterOf, ovr, userTeam } from './state.js';
import { SALARY_CAP, MIN_SALARY, MAX_SALARY, ROSTER_MIN, ROSTER_MAX, ROSTER_TARGET, TRADE_DEADLINE_WEEK, COLLEGES } from './data.js';
import { makePlayer, playerValue, salaryFor, potentialOvr, potentialGrade, shortName } from './players.js';
import { addToTeam, removeFromTeam, toFreeAgency, autoLineup, repairLineup, posCounts, payroll, lineupOvr, POS_MIN, isStarter } from './league.js';
import { addNews } from './inbox.js';
import { standings } from './season.js';
import { formatMoney } from './format.js';

const POSITIONS = ['S', 'OH', 'MB', 'OPP', 'L'];
const DRAFT_ROUNDS = 2;
const FA_POOL_MAX = 34;

// ------------------------------------------------------------------ helpers
export function capRoom(c, team) { return SALARY_CAP - payroll(c, team); }
/** AI GMs spend within a budget that follows their cash (rich clubs up to the cap, broke clubs tighten up). */
export function aiBudget(c, team) { return clamp(2300000 + team.cash * 0.3, 1700000, SALARY_CAP); }
export function budgetRoom(c, team) { return (team && c.role === 'coach' && team.id === c.userTeamId ? SALARY_CAP : aiBudget(c, team)) - payroll(c, team); }
const isUserCoachTeam = (c, team) => c.role === 'coach' && team && team.id === c.userTeamId;
const needOf = (c, team) => { const n = posCounts(c, team); const need = {}; for (const k of POSITIONS) need[k] = Math.max(0, POS_MIN[k] - n[k]); return need; };

function contractYearsFor(c, age) { return age <= 25 ? rint(c, 2, 4) : age <= 29 ? rint(c, 2, 3) : age <= 32 ? rint(c, 1, 2) : 1; }
function askFor(c, p) {
  const base = salaryFor(ovr(p), p.age);
  const mood = p.morale >= 75 ? 0.95 : p.morale <= 35 ? 1.12 : 1;
  return { salary: clamp(roundTo(base * mood, 5000), MIN_SALARY, MAX_SALARY), years: contractYearsFor(c, p.age) };
}

// ------------------------------------------------------------------ draft
export function makeDraftClass(c) {
  const ids = [];
  const n = 30;
  for (let i = 0; i < n; i++) {
    const pos = POSITIONS[i % 5 === 0 ? 0 : i % 5 === 4 ? 4 : rint(c, 1, 3)];
    const age = rint(c, 21, 23);
    const top = i < 4;
    const p = makePlayer(c, { pos, age, ovr: top ? rint(c, 58, 65) : rint(c, 44, 60), potBoost: top ? rrand(c, 0.3, 1.2) : rrand(c, -0.4, 0.9), rookie: true, years: 3 });
    p.prospect = true;
    p.rookieSeason = c.season + 1;
    p.contract = { salary: MIN_SALARY, years: 0 };
    p.collegeLine = collegeLine(c, p);
    ids.push(p.id);
  }
  const noiseMap = {};
  for (const id of ids) noiseMap[id] = r2(rnd(c) * 2 - 1);
  // previous draft class leftovers (if any) are already free agents
  c.draft = { season: c.season, prospects: ids, order: [], pickIndex: 0, picks: [], scouted: {}, noise: noiseMap, done: false, onClock: false };
}
function rrand(c, lo, hi) { return lo + rnd(c) * (hi - lo); }

function collegeLine(c, p) {
  const seasons = rint(c, 3, 4);
  const stat = p.pos === 'S' ? `${rint(c, 900, 1500)} assists` : p.pos === 'L' ? `${rint(c, 380, 620)} digs` : p.pos === 'MB' ? `${rint(c, 120, 260)} blocks` : `${rint(c, 900, 1500)} kills`;
  return `${seasons} seasons at ${p.college}: ${stat}.`;
}

function draftOrder(c) {
  const table = standings(c);
  const po = c.playoffs;
  const playoffIds = po ? po.seeds : [];
  const nonPlayoff = table.filter((r) => !playoffIds.includes(r.teamId)).map((r) => r.teamId).reverse();
  const elim = (round) => po ? po.series.filter((s) => s.round === round).map((s) => (s.winnerId === s.high ? s.low : s.high)) : [];
  const byRankDesc = (ids) => ids.sort((a, b) => table.findIndex((r) => r.teamId === b) - table.findIndex((r) => r.teamId === a));
  const order = [...nonPlayoff, ...byRankDesc(elim('qf')), ...byRankDesc(elim('sf'))];
  if (po && po.runnerUpId) order.push(po.runnerUpId);
  if (po && po.championId) order.push(po.championId);
  for (const t of c.league.order) if (!order.includes(t)) order.push(t);
  return order;
}

function prospectEstimate(c, p, scoutTier, level) {
  const fog = [6, 4, 2.2, 1][clamp(level, 0, 3)] + (3 - scoutTier) * 0.6;
  const n = c.draft.noise[p.id] || 0;
  const center = ovr(p) + n * fog * 0.6;
  const pc = potentialOvr(p) + n * fog * 0.6;
  return { lo: Math.round(center - fog), hi: Math.round(center + fog), center, potLo: Math.round(pc - fog), potHi: Math.round(pc + fog), pot: pc };
}

function aiDraftScore(c, team, p) {
  const youth = team.personality === 'youth';
  const tier = team.staff.scout;
  const sd = 4.5 - tier;
  const n = (c.draft.noise[p.id] || 0) * sd + ((team.key.charCodeAt(1) * 7 + p.id.length * 13 + parseInt(p.id.slice(1), 10)) % 7 - 3) * 0.4;
  const need = needOf(c, team)[p.pos] > 0 ? 6 : 0;
  return ovr(p) * (youth ? 0.35 : 0.6) + potentialOvr(p) * (youth ? 0.65 : 0.4) + n + need;
}

export function startDraft(c) {
  const d = c.draft;
  const order = draftOrder(c);
  d.order = [];
  for (let r = 1; r <= DRAFT_ROUNDS; r++) order.forEach((teamId, i) => d.order.push({ pick: d.order.length + 1, round: r, teamId, playerId: null }));
  d.pickIndex = 0; d.done = false;
  c.phase = 'offseason-draft';
  addNews(c, 'draft', `Draft night! ${T(c, order[0]).name} pick first.`, 'info', [order[0]]);
  runAIPicks(c);
}

function available(c) { return c.draft.prospects.filter((id) => { const p = P(c, id); return p && p.prospect; }); }

function runAIPicks(c) {
  const d = c.draft;
  d.onClock = false;
  while (d.pickIndex < d.order.length) {
    const slot = d.order[d.pickIndex];
    const team = T(c, slot.teamId);
    if (isUserCoachTeam(c, team)) { d.onClock = true; return; }
    const avail = available(c).map((id) => P(c, id));
    if (!avail.length) break;
    let best = avail[0], bs = -1e9;
    for (const p of avail) { const s = aiDraftScore(c, team, p); if (s > bs) { bs = s; best = p; } }
    signDraftee(c, team, best, slot);
  }
  finalizeDraftIfDone(c);
}

function signDraftee(c, team, p, slot) {
  p.prospect = false;
  const r1 = slot.round === 1;
  p.contract = { salary: r1 ? Math.max(MIN_SALARY, 130000 - slot.pick * 5000) : MIN_SALARY + 10000, years: r1 ? 3 : 2 };
  p.draft = { season: c.season, round: slot.round, pick: slot.pick, teamId: team.id };
  addToTeam(c, team, p);
  slot.playerId = p.id;
  c.draft.pickIndex++;
  const userish = team.id === c.userTeamId;
  if (slot.pick <= 3 || userish) addNews(c, 'draft', `Pick ${slot.pick}: ${team.name} select ${p.pos} ${p.name} from ${p.college}.`, userish ? 'good' : 'info', [team.id]);
}

function finalizeDraftIfDone(c) {
  const d = c.draft;
  if (d.pickIndex < d.order.length && available(c).length) return;
  d.done = true; d.onClock = false;
  for (const id of available(c)) {
    const p = P(c, id);
    p.prospect = false;
    p.contract = { salary: MIN_SALARY, years: 1 };
    p.ask = { salary: MIN_SALARY, years: 1 };
    if (!c.league.freeAgents.includes(id)) c.league.freeAgents.push(id);
  }
}

export function draftPick(c, prospectId) {
  const d = c.draft;
  if (c.phase !== 'offseason-draft' || !d || !d.onClock) return { ok: false, reason: 'You are not on the clock' };
  const p = P(c, prospectId);
  if (!p || !p.prospect || !d.prospects.includes(prospectId)) return { ok: false, reason: 'That prospect is not available' };
  const slot = d.order[d.pickIndex];
  signDraftee(c, T(c, c.userTeamId), p, slot);
  runAIPicks(c);
  return { ok: true, text: `You drafted ${p.name} (${p.pos}) with pick ${slot.pick}.` };
}

export function finishDraft(c) {
  const d = c.draft;
  if (!d || d.done) return;
  let guard = 200;
  while (!d.done && guard-- > 0) {
    if (d.onClock) {
      const team = T(c, c.userTeamId);
      const tier = c.user.staff?.scout?.tier ?? 1;
      const avail = available(c).map((id) => P(c, id));
      if (!avail.length) { d.pickIndex = d.order.length; finalizeDraftIfDone(c); break; }
      const need = needOf(c, team);
      const best = avail.reduce((b, p) => { const e = prospectEstimate(c, p, tier, d.scouted[p.id] || 0); const s = e.center * 0.55 + e.pot * 0.45 + (need[p.pos] ? 5 : 0); return !b || s > b.s ? { p, s } : b; }, null).p;
      signDraftee(c, team, best, d.order[d.pickIndex]);
      addNews(c, 'draft', `Auto-pick: your scouts took ${best.name}.`, 'info', [team.id]);
    }
    runAIPicks(c);
    if (!d.onClock) finalizeDraftIfDone(c);
  }
}

export function scout(c, prospectId) {
  if (c.role !== 'coach') return { ok: false, reason: 'Scouting is for coaches' };
  const d = c.draft;
  if (!d || !d.prospects.includes(prospectId) || !P(c, prospectId)?.prospect) return { ok: false, reason: 'Not a prospect in this class' };
  if ((c.user.scoutPoints || 0) < 1) return { ok: false, reason: 'No scouting points left this week' };
  const lvl = d.scouted[prospectId] || 0;
  if (lvl >= 3) return { ok: false, reason: 'Already fully scouted' };
  d.scouted[prospectId] = lvl + 1;
  c.user.scoutPoints--;
  return { ok: true, prospect: prospectView(c, P(c, prospectId)) };
}

function prospectView(c, p) {
  const d = c.draft;
  const tier = c.role === 'coach' ? (c.user.staff?.scout?.tier ?? 1) : 1;
  const lvl = c.role === 'coach' ? (d.scouted[p.id] || 0) : 1;
  const e = prospectEstimate(c, p, tier, lvl);
  const gLo = potentialGrade(e.potLo), gHi = potentialGrade(e.potHi);
  const pickedBy = d.order.find((o) => o.playerId === p.id);
  return {
    id: p.id, name: p.name, pos: p.pos, age: p.age, college: p.college, height: p.look.height,
    ovrRange: [clamp(e.lo, 1, 99), clamp(e.hi, 1, 99)], potential: gLo === gHi ? gHi : `${gLo} to ${gHi}`,
    scouted: lvl, note: p.collegeLine || '', traits: lvl >= 2 ? p.traits.slice() : [],
    drafted: pickedBy ? T(c, pickedBy.teamId).abbr : null,
  };
}

export function getDraftBoard(c) {
  const d = c.draft;
  if (!d) return { season: c.season, onTheClock: false, pickNo: 0, round: 0, order: [], prospects: [], scoutPoints: 0 };
  const ids = d.prospects.filter((id) => P(c, id));
  const prospects = ids.map((id) => prospectView(c, P(c, id))).sort((a, b) => (a.drafted ? 1 : 0) - (b.drafted ? 1 : 0) || (b.ovrRange[0] + b.ovrRange[1]) - (a.ovrRange[0] + a.ovrRange[1]));
  const cur = d.order[d.pickIndex];
  return {
    season: d.season, onTheClock: !!d.onClock, pickNo: cur ? cur.pick : null, round: cur ? cur.round : null, done: !!d.done,
    order: d.order.map((o) => ({ pick: o.pick, round: o.round, teamId: o.teamId, abbr: T(c, o.teamId).abbr, playerId: o.playerId, playerName: o.playerId ? P(c, o.playerId)?.name || '' : null, isUser: o.teamId === c.userTeamId })),
    userPicks: d.order.filter((o) => o.teamId === c.userTeamId).map((o) => o.pick),
    prospects, scoutPoints: c.role === 'coach' ? (c.user.scoutPoints || 0) : 0,
  };
}

// ------------------------------------------------------------------ free agency
export function startFreeAgency(c) {
  c.phase = 'offseason-freeagency';
  let toMarket = 0;
  for (const team of teamList(c)) {
    for (const p of rosterOf(c, team.id)) {
      if (p.contract.years > 0) continue;
      if (p.user) continue;                     // player role handles its own contract
      if (isUserCoachTeam(c, team)) { p.expiring = true; continue; }
      const v = playerValue(c, p, team.personality);
      const rank = rosterOf(c, team.id).filter((x) => playerValue(c, x, team.personality) > v).length;
      const keep = p.age < 34 && rank < 11 && (budgetRoom(c, team) > -50000 || rank < 5) && chance(c, rank < 6 ? 0.85 : 0.55);
      if (keep) { const a = askFor(c, p); p.contract = { salary: a.salary, years: a.years }; }
      else { toFreeAgency(c, p); p.ask = askFor(c, p); toMarket++; }
    }
  }
  for (const id of c.league.freeAgents) { const p = P(c, id); if (p && !p.ask) p.ask = askFor(c, p); }
  addNews(c, 'signing', `Free agency opens: ${toMarket} players hit the market.`, 'info', []);
}

function faInterest(c, p) {
  let n = 0;
  for (const team of teamList(c)) {
    if (isUserCoachTeam(c, team)) continue;
    if (team.roster.length >= ROSTER_MAX) continue;
    if (budgetRoom(c, team) < p.ask.salary) continue;
    if (needOf(c, team)[p.pos] > 0 || ovr(p) > lineupOvr(c, team)) n++;
  }
  return n;
}

export function getFreeAgents(c) {
  return c.league.freeAgents.map((id) => P(c, id)).filter(Boolean).map((p) => {
    if (!p.ask) p.ask = askFor(c, p);
    const interest = faInterest(c, p);
    return { id: p.id, name: p.name, pos: p.pos, age: p.age, ovr: ovr(p), potential: c.role === 'coach' ? potentialGrade(potentialOvr(p) + (c.user.staff?.scout?.tier ?? 1) - 2) : '?',
      ask: { ...p.ask }, askLabel: `${formatMoney(p.ask.salary)} x ${p.ask.years} yr`, interest,
      note: interest >= 3 ? 'Hot market' : interest ? `${interest} team${interest > 1 ? 's' : ''} interested` : 'Quiet market', injury: p.injury ? `${p.injury.weeks} wk` : null };
  }).sort((a, b) => b.ovr - a.ovr);
}

export function signFreeAgent(c, playerId, bid = {}) {
  if (c.role !== 'coach') return { ok: false, accepted: false, reason: 'Only coaches sign free agents' };
  if (c.phase === 'retired') return { ok: false, accepted: false, reason: 'Career is over' };
  const team = userTeam(c);
  const p = P(c, playerId);
  if (!team || !p || !c.league.freeAgents.includes(playerId)) return { ok: false, accepted: false, reason: 'Not a free agent' };
  if (team.roster.length >= ROSTER_MAX) return { ok: true, accepted: false, reason: `Roster is full (${ROSTER_MAX}). Release someone first.` };
  if (!p.ask) p.ask = askFor(c, p);
  const salary = clamp(roundTo(Number(bid.salary) || p.ask.salary, 1000), MIN_SALARY, MAX_SALARY);
  const years = clamp(Math.round(Number(bid.years) || p.ask.years), 1, 5);
  const room = capRoom(c, team);
  if (salary > room && !(team.roster.length < ROSTER_MIN && salary <= MIN_SALARY * 1.5)) return { ok: true, accepted: false, reason: `That would put you over the cap (room: ${formatMoney(room)})` };
  const tq = (lineupOvr(c, team) - 62) / 40;
  const wouldStart = ovr(p) >= Math.min(...rosterOf(c, team.id).filter((x) => x.pos === p.pos && isStarter(c, team, x.id)).map((x) => ovr(x)).concat([99]));
  const yearPref = p.age >= 30 ? (years - p.ask.years) * 0.04 : -Math.abs(years - p.ask.years) * 0.02;
  const score = salary / p.ask.salary + tq * 0.3 + (wouldStart ? 0.06 : -0.03) + yearPref + (p.morale - 60) / 400;
  const offseason = c.phase === 'offseason-freeagency' || c.phase === 'offseason-draft' || c.phase === 'offseason-review';
  const interest = faInterest(c, p);
  const rival = offseason ? 0.97 + interest * (ovr(p) >= 65 ? 0.04 : 0.015) : 0.93;
  if (score < rival) {
    const want = Math.ceil((rival - score) * p.ask.salary / 5000) * 5000 + salary;
    return { ok: true, accepted: false, reason: interest && offseason ? `${p.name} has better offers. It would take about ${formatMoney(Math.min(MAX_SALARY, want))} a year.` : `${p.name} wants closer to ${formatMoney(Math.min(MAX_SALARY, want))} a year.` };
  }
  p.contract = { salary, years };
  p.ask = null; p.expiring = false;
  addToTeam(c, team, p);
  p.morale = clamp(p.morale + 5, 0, 100);
  addNews(c, 'signing', `You signed ${p.pos} ${p.name} (${ovr(p)} OVR): ${formatMoney(salary)} x ${years} yr.`, 'good', [team.id]);
  repairLineup(c, team);
  return { ok: true, accepted: true, reason: `${p.name} signs!` };
}

export function releasePlayer(c, playerId) {
  if (c.role !== 'coach') return { ok: false, reason: 'Only coaches release players' };
  const team = userTeam(c);
  const p = P(c, playerId);
  if (!team || !p || p.teamId !== team.id) return { ok: false, reason: 'Not on your roster' };
  if (team.roster.length <= ROSTER_MIN) return { ok: false, reason: `You need at least ${ROSTER_MIN} players` };
  const inSeason = c.phase === 'regular' || c.phase === 'playoffs' || c.phase === 'final';
  const dead = inSeason ? Math.round(p.contract.salary * 0.5) : Math.round(p.contract.salary * 0.25 * Math.min(1, p.contract.years));
  team.cash -= dead; team.expensesSeason += dead;
  toFreeAgency(c, p);
  p.ask = askFor(c, p);
  p.morale = clamp(p.morale - 15, 0, 100);
  p.expiring = false;
  repairLineup(c, team);
  addNews(c, 'signing', `You released ${p.name}.` + (dead ? ` Dead money: ${formatMoney(dead)}.` : ''), 'info', [team.id]);
  return { ok: true, deadMoney: dead };
}

export function getContractAsk(c, playerId) {
  const p = P(c, playerId);
  if (!p) return { ok: false, reason: 'No such player' };
  const a = askFor(c, p);
  const mood = p.morale >= 75 ? 'Eager' : p.morale >= 45 ? 'Open' : 'Testing the market';
  return { ok: true, salary: a.salary, years: a.years, salaryLabel: formatMoney(a.salary), mood };
}

export function extendContract(c, playerId, offer = {}) {
  if (c.role !== 'coach') return { ok: false, accepted: false, reason: 'Coach only' };
  const team = userTeam(c);
  const p = P(c, playerId);
  if (!team || !p || p.teamId !== team.id) return { ok: false, accepted: false, reason: 'Not on your roster' };
  if (p.contract.years > 1) return { ok: true, accepted: false, reason: `${p.name} still has ${p.contract.years} years left` };
  if (p.extendBlocked === c.season) return { ok: true, accepted: false, reason: `${p.name} is done talking until the offseason` };
  const a = askFor(c, p);
  const salary = clamp(roundTo(Number(offer.salary) || a.salary, 1000), MIN_SALARY, MAX_SALARY);
  const years = clamp(Math.round(Number(offer.years) || a.years), 1, 5);
  const newPayroll = payroll(c, team) - p.contract.salary + salary;
  if (newPayroll > SALARY_CAP && salary > p.contract.salary) return { ok: true, accepted: false, reason: 'That deal would put you over the salary cap' };
  const ratio = salary / a.salary - Math.abs(years - a.years) * 0.03;
  if (ratio < 0.97) {
    if (ratio < 0.8 && chance(c, 0.35)) p.extendBlocked = c.season;
    p.morale = clamp(p.morale - (ratio < 0.85 ? 4 : 1), 0, 100);
    return { ok: true, accepted: false, reason: `${p.name} wants about ${formatMoney(a.salary)} for ${a.years} year${a.years > 1 ? 's' : ''}.` };
  }
  p.contract = { salary, years: p.expiring ? years : p.contract.years + years };
  p.expiring = false;
  p.morale = clamp(p.morale + 6, 0, 100);
  addNews(c, 'signing', `${p.name} re-signs: ${formatMoney(salary)} a year.`, 'good', [team.id]);
  return { ok: true, accepted: true, reason: `${p.name} signs the extension.` };
}

function genReplacement(c, pos) {
  const p = makePlayer(c, { pos, age: rint(c, 23, 30), ovr: rint(c, 45, 53), years: 1, salary: MIN_SALARY });
  p.ask = { salary: MIN_SALARY, years: 1 };
  c.league.freeAgents.push(p.id);
  return p;
}

function aiSignBest(c, team, mustPos, minimumOnly) {
  const room = Math.min(capRoom(c, team), budgetRoom(c, team));
  let best = null, bs = -1e9;
  for (const id of c.league.freeAgents) {
    const p = P(c, id);
    if (!p || p.user) continue;
    if (!p.ask) p.ask = askFor(c, p);
    if (mustPos && p.pos !== mustPos) continue;
    const sal = minimumOnly ? MIN_SALARY : p.ask.salary;
    if (sal > room && !minimumOnly) continue;
    if (minimumOnly && p.ask.salary > MIN_SALARY * 1.6) continue;
    const s = playerValue(c, p, team.personality) - (team.personality === 'thrifty' ? p.ask.salary / 40000 : 0);
    if (s > bs) { bs = s; best = p; }
  }
  if (!best && mustPos) best = genReplacement(c, mustPos);
  if (!best) return null;
  best.contract = { salary: minimumOnly ? Math.max(MIN_SALARY, Math.min(best.ask.salary, MIN_SALARY * 1.6)) : best.ask.salary, years: best.ask.years };
  best.ask = null;
  addToTeam(c, team, best);
  return best;
}

/** Roster trims and fills for AI teams (and safety fixes for the user's team). */
export function fixRoster(c, team, target = ROSTER_TARGET) {
  const userCoach = isUserCoachTeam(c, team);
  // must-have positions
  const need = needOf(c, team);
  for (const pos of POSITIONS) {
    let n = userCoach ? (pos === 'S' || pos === 'L' ? Math.max(0, 1 - posCounts(c, team)[pos]) : 0) : need[pos];
    while (n-- > 0 && team.roster.length < ROSTER_MAX) {
      const p = aiSignBest(c, team, pos, capRoom(c, team) < 150000);
      if (p && userCoach) addNews(c, 'signing', `League office: your roster had no ${pos}. Signed ${p.name} on a minimum deal.`, 'info', [team.id]);
    }
  }
  const goal = userCoach ? ROSTER_MIN : target;
  let guard = 20;
  while (team.roster.length < goal && guard-- > 0) {
    const n = posCounts(c, team);
    const pos = POSITIONS.reduce((a, b) => (n[b] - POS_MIN[b] < n[a] - POS_MIN[a] ? b : a));
    const p = aiSignBest(c, team, capRoom(c, team) > 200000 ? null : pos, capRoom(c, team) < 150000) || aiSignBest(c, team, pos, true);
    if (!p) break;
    if (userCoach) addNews(c, 'signing', `League office: you were below ${ROSTER_MIN} players, so ${p.name} was signed on a minimum deal.`, 'info', [team.id]);
  }
  guard = 20;
  while (team.roster.length > ROSTER_MAX && guard-- > 0) {
    const n = posCounts(c, team);
    const list = rosterOf(c, team.id).filter((p) => !p.user && n[p.pos] > (POS_MIN[p.pos] || 1)).sort((a, b) => playerValue(c, a, team.personality) - playerValue(c, b, team.personality));
    const cut = list[0];
    if (!cut) break;
    toFreeAgency(c, cut); cut.ask = askFor(c, cut);
    if (userCoach) addNews(c, 'signing', `Roster over ${ROSTER_MAX}: ${cut.name} was released to make room.`, 'bad', [team.id]);
  }
  // AI over the cap: shed the worst value contract
  guard = 4;
  while (!userCoach && (budgetRoom(c, team) < -150000 || capRoom(c, team) < 0) && team.roster.length > ROSTER_MIN && guard-- > 0) {
    const n = posCounts(c, team);
    const list = rosterOf(c, team.id).filter((p) => !p.user && n[p.pos] > POS_MIN[p.pos]).sort((a, b) => (playerValue(c, a) / a.contract.salary) - (playerValue(c, b) / b.contract.salary));
    if (!list[0]) break;
    toFreeAgency(c, list[0]); list[0].ask = askFor(c, list[0]);
  }
  if (userCoach) repairLineup(c, team); else autoLineup(c, team);
}

export function finishFreeAgency(c) {
  for (const team of teamList(c)) {
    for (const p of rosterOf(c, team.id)) {
      if (p.expiring && isUserCoachTeam(c, team)) {
        p.expiring = false; toFreeAgency(c, p); p.ask = askFor(c, p);
        addNews(c, 'signing', `${p.name} leaves in free agency.`, 'bad', [team.id]);
      } else if (p.contract.years <= 0 && !p.user) { p.contract.years = 1; }
    }
  }
  const table = standings(c);
  const order = table.map((r) => T(c, r.teamId)).reverse();
  for (let round = 0; round < 3; round++) for (const team of order) if (!isUserCoachTeam(c, team) && team.roster.length < ROSTER_TARGET) aiSignBest(c, team, null, budgetRoom(c, team) < 120000);
  for (const team of order) fixRoster(c, team);
  const nTrades = rint(c, 1, 3);
  for (let i = 0; i < nTrades; i++) aiTrade(c);
  trimFreeAgents(c);
}

function trimFreeAgents(c) {
  const fa = c.league.freeAgents.map((id) => P(c, id)).filter(Boolean);
  if (fa.length <= FA_POOL_MAX) return;
  fa.sort((a, b) => (a.user ? -1 : 0) - (b.user ? -1 : 0) || playerValue(c, b) - playerValue(c, a));
  for (const p of fa.slice(FA_POOL_MAX)) {
    if (p.user) continue;
    c.league.freeAgents = c.league.freeAgents.filter((id) => id !== p.id);
    delete c.league.players[p.id];
  }
}

/** In-season: injury cover for AI teams, FA pool top-up, deadline AI trades. */
export function weeklyMarket(c) {
  if (c.phase !== 'regular') return;
  for (const team of teamList(c)) {
    if (isUserCoachTeam(c, team)) continue;
    const healthy = rosterOf(c, team.id).filter((p) => !p.injury).length;
    if (healthy < 9 && team.roster.length < ROSTER_MAX) {
      const p = aiSignBest(c, team, null, true);
      if (p) addNews(c, 'signing', `${team.name}, hit by injuries, sign ${p.name}.`, 'info', [team.id]);
    }
  }
  if (c.league.freeAgents.length < 10) for (let i = 0; i < 3; i++) genReplacement(c, pick(c, POSITIONS));
  if (c.week >= 8 && c.week <= TRADE_DEADLINE_WEEK && chance(c, 0.22)) aiTrade(c);
}

// ------------------------------------------------------------------ trades
export function tradeWindowOpen(c) {
  return c.phase === 'preseason' || c.phase === 'offseason-review' || c.phase === 'offseason-freeagency' || (c.phase === 'regular' && c.week <= TRADE_DEADLINE_WEEK);
}

const discSum = (vals) => vals.sort((a, b) => b - a).reduce((s, v, i) => s + v * ([1, 0.55, 0.3, 0.2][i] ?? 0.15), 0);

export function evaluateTrade(c, offer = {}) {
  const res = (accepted, reason, extra = {}) => ({ ok: true, accepted, reason, ...extra });
  if (c.role !== 'coach' || !c.userTeamId) return { ok: false, accepted: false, reason: 'Only coaches make trades' };
  const me = userTeam(c), them = T(c, offer.teamId);
  if (!them || them.id === me.id) return { ok: false, accepted: false, reason: 'Pick another team' };
  if (!tradeWindowOpen(c)) return res(false, `The trade window is closed (deadline was week ${TRADE_DEADLINE_WEEK}).`);
  const give = [...new Set(Array.isArray(offer.give) ? offer.give : [])].map((id) => P(c, id));
  const get = [...new Set(Array.isArray(offer.get) ? offer.get : [])].map((id) => P(c, id));
  if (give.some((p) => !p || p.teamId !== me.id)) return { ok: false, accepted: false, reason: 'You can only trade your own players' };
  if (get.some((p) => !p || p.teamId !== them.id)) return { ok: false, accepted: false, reason: `Those players are not on ${them.name}` };
  if (!give.length) return res(false, 'You have to send something back.');
  if (give.length > 3 || get.length > 3) return res(false, 'Keep it to three players a side.');
  const off = c.phase.startsWith('offseason') || c.phase === 'preseason';
  const minR = off ? ROSTER_MIN - 2 : ROSTER_MIN, maxR = off ? ROSTER_MAX + 2 : ROSTER_MAX;
  const meAfter = me.roster.length - give.length + get.length, themAfter = them.roster.length - get.length + give.length;
  if (meAfter < minR || meAfter > maxR) return res(false, `Your roster would be ${meAfter} players (needs ${minR} to ${maxR}).`);
  if (themAfter < minR || themAfter > maxR) return res(false, `Their roster would be ${themAfter} players. They can't do that.`);
  const salIn = get.reduce((s, p) => s + p.contract.salary, 0), salOut = give.reduce((s, p) => s + p.contract.salary, 0);
  if (payroll(c, me) - salOut + salIn > SALARY_CAP && salIn > salOut) return res(false, 'You would be over the salary cap.');
  if (payroll(c, them) - salIn + salOut > SALARY_CAP && salOut > salIn) return res(false, `${them.name} would be over the salary cap.`);
  const nThem = posCounts(c, them);
  for (const pos of ['S', 'L', 'MB']) {
    const after = nThem[pos] - get.filter((p) => p.pos === pos).length + give.filter((p) => p.pos === pos).length;
    if (after < (pos === 'MB' ? 2 : 1)) return res(false, `That would leave ${them.name} without enough ${pos === 'S' ? 'setters' : pos === 'L' ? 'liberos' : 'middles'}.`);
  }
  const pers = them.personality;
  const recv = discSum(give.map((p) => playerValue(c, p, pers) * (needOf(c, them)[p.pos] ? 1.12 : 1)));
  const send = discSum(get.map((p) => playerValue(c, p, pers)));
  const margin = 1.1 + (pers === 'thrifty' ? 0.05 : 0);
  const verdict = recv >= send * 1.4 ? 'They win big' : recv >= send * margin ? 'Fair' : recv >= send ? 'Close' : 'You win';
  const extra = { giveValue: Math.round(recv * 10) / 10, getValue: Math.round(send * 10) / 10, verdict };
  const theirBest = rosterOf(c, them.id).reduce((b, p) => (!b || ovr(p) > ovr(b) ? p : b), null);
  if (theirBest && get.includes(theirBest) && (pers === 'win-now' || pers === 'flashy') && recv < send * 1.35)
    return res(false, `${theirBest.name} is the face of the franchise. Not for that.`, extra);
  if (recv < send * margin + 0.5) {
    const pct = Math.max(5, Math.round(((send * margin + 0.5) / Math.max(0.1, recv) - 1) * 100));
    return res(false, pct > 60 ? 'Not even close. We need real value back.' : `Close, but we would want about ${pct}% more value.`, extra);
  }
  return res(true, `${them.name} accept: "Pleasure doing business."`, extra);
}

function executeTrade(c, a, b, fromA, fromB) {
  for (const p of fromA) { removeFromTeam(c, p); addToTeam(c, b, p); p.morale = clamp(p.morale - 4, 0, 100); p.expiring = false; }
  for (const p of fromB) { removeFromTeam(c, p); addToTeam(c, a, p); p.morale = clamp(p.morale - 4, 0, 100); p.expiring = false; }
  for (const t of [a, b]) { if (isUserCoachTeam(c, t)) repairLineup(c, t); else autoLineup(c, t); t.chemistry = clamp(t.chemistry - 2 * (fromA.length + fromB.length) / 2, 0, 100); }
}

export function proposeTrade(c, offer = {}) {
  const ev = evaluateTrade(c, offer);
  if (!ev.ok || !ev.accepted) return ev;
  const me = userTeam(c), them = T(c, offer.teamId);
  const give = offer.give.map((id) => P(c, id)), get = (offer.get || []).map((id) => P(c, id));
  executeTrade(c, me, them, give, get);
  addNews(c, 'trade', `Trade! You send ${give.map((p) => p.name).join(', ')} to ${them.name}` + (get.length ? ` for ${get.map((p) => p.name).join(', ')}.` : '.'), 'info', [me.id, them.id]);
  return { ...ev, ok: true, accepted: true };
}

/** AI to AI trade (value-balanced, by need). Never involves the user's athlete or the user coach's team. */
export function aiTrade(c) {
  const teams = teamList(c).filter((t) => !isUserCoachTeam(c, t));
  for (let attempt = 0; attempt < 6; attempt++) {
    const a = pick(c, teams), b = pick(c, teams);
    if (a === b) continue;
    const needA = needOf(c, a), needB = needOf(c, b);
    const posA = POSITIONS.find((p) => needA[p] > 0) || pick(c, ['OH', 'MB', 'OPP']);
    const posB = POSITIONS.find((p) => needB[p] > 0) || pick(c, ['OH', 'MB', 'OPP']);
    const fromB = rosterOf(c, b.id).filter((p) => p.pos === posA && !p.user && posCounts(c, b)[p.pos] > POS_MIN[p.pos] - (needB[p.pos] ? 0 : 1));
    const fromA = rosterOf(c, a.id).filter((p) => p.pos === posB && !p.user && posCounts(c, a)[p.pos] > POS_MIN[p.pos] - (needA[p.pos] ? 0 : 1));
    if (!fromA.length || !fromB.length) continue;
    const pa = pick(c, fromA), pb = pick(c, fromB);
    const va = playerValue(c, pa, b.personality), vb = playerValue(c, pb, a.personality);
    if (Math.abs(va - vb) / Math.max(va, vb) > 0.15) continue;
    if (payroll(c, a) - pa.contract.salary + pb.contract.salary > SALARY_CAP + 100000) continue;
    if (payroll(c, b) - pb.contract.salary + pa.contract.salary > SALARY_CAP + 100000) continue;
    executeTrade(c, a, b, [pa], [pb]);
    addNews(c, 'trade', `Trade: ${a.name} send ${pa.pos} ${pa.name} to ${b.name} for ${pb.pos} ${pb.name}.`, 'info', [a.id, b.id]);
    return true;
  }
  return false;
}

/** Move one player (used for the player role being traded by the AI). Returns the new team or null. */
export function tradePlayerAway(c, p, reasonText) {
  const from = T(c, p.teamId);
  const candidates = teamList(c).filter((t) => t.id !== from.id && t.roster.length < ROSTER_MAX + 1 && capRoom(c, t) + 150000 > p.contract.salary);
  if (!candidates.length) return null;
  const to = candidates.reduce((b, t) => { const s = (needOf(c, t)[p.pos] ? 10 : 0) + capRoom(c, t) / 100000 + rnd(c) * 6; return !b || s > b.s ? { t, s } : b; }, null).t;
  const back = rosterOf(c, to.id).filter((x) => x.pos === p.pos || x.pos !== 'S' && x.pos !== 'L').sort((x, y) => Math.abs(playerValue(c, x) - playerValue(c, p)) - Math.abs(playerValue(c, y) - playerValue(c, p)))[0];
  executeTrade(c, from, to, [p], back ? [back] : []);
  addNews(c, 'trade', `Traded! ${from.name} send ${p.name} to ${to.name}${back ? ` for ${back.name}` : ''}. ${reasonText}`, 'bad', [from.id, to.id], { user: true });
  fixRoster(c, from); fixRoster(c, to);
  return to;
}

export { askFor, needOf };
