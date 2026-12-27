// Spikeline career: the COACH role (team, lineup, training, staff, board, job security).
import { RATING_KEYS, validateTeam, JERSEY_STYLES } from '../data/teams.js';
import { rnd, rint, pick, chance, clamp, r2, roundTo, nextId, P, T, teamList, rosterOf, ovr, userTeam } from './state.js';
import { DRILL_BY_ID, DRILLS, INTENSITY, STAFF_TIERS, STAFF_ROLES, PERSONALITY_NAMES, SALARY_CAP } from './data.js';
import { SLOTS, SLOT_POS, autoLineup as autoLineupTeam, repairLineup, lineupOvr, payroll, staffName, coachName, teamShell } from './league.js';
import { addNews } from './inbox.js';
import { formatMoney } from './format.js';
import { applyDrill } from './progress.js';
import { maybeEvent, expireEvents } from './events.js';
import { standings, finishLabel } from './season.js';
import * as state from './state.js';
import { afterSign as afterSignDeals } from './deals.js'; // [deals]

const BOARD_START = 60;

export function expectationFor(rank) {
  if (rank <= 3) return { id: 'contender', label: 'Contender', goal: 'Reach the semi-finals', rank };
  if (rank <= 8) return { id: 'playoffs', label: 'Playoff team', goal: 'Make the playoffs', rank };
  return { id: 'rebuild', label: 'Rebuild', goal: 'Win 8+ matches and grow the young core', rank };
}
const budgetLabel = (t) => t.cash > 1500000 ? 'Deep pockets' : t.cash > 800000 ? 'Healthy' : t.cash > 200000 ? 'Tight' : 'In the red';

function staffFromTiers(c, team) {
  const s = {};
  for (const role of Object.keys(STAFF_ROLES)) { const tier = team.staff[role]; s[role] = { name: staffName(c), tier, salary: STAFF_TIERS[tier].salary }; }
  return s;
}
function makeCandidates(c) {
  const out = {};
  for (const role of Object.keys(STAFF_ROLES)) out[role] = [1, 2, 3].map((tier) => ({ id: nextId(c, 'st'), name: staffName(c), tier, salary: roundTo(STAFF_TIERS[tier].salary * (0.9 + rnd(c) * 0.2), 5000), fee: STAFF_TIERS[tier].fee }));
  return out;
}

export function setupCoach(c, opts) {
  c.user = {
    coachName: typeof opts.coachName === 'string' && opts.coachName.trim() ? opts.coachName.replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, 24) : 'Coach',
    board: BOARD_START, fired: false, contractYears: 3, expectation: null,
    plan: { focus: Object.fromEntries(RATING_KEYS.map((k) => [k, 1])), intensity: 'normal' },
    drillsUsed: 0, drillLog: [], scoutPoints: 3, staff: null, staffCandidates: null, jobOffers: [], recentEvents: [],
    record: { wins: 0, losses: 0 }, titles: 0, seasonsCoached: 0, teams: [],
  };
  c.user.staffCandidates = makeCandidates(c);
  if (opts.teamId && c.league.teams[opts.teamId]) chooseTeam(c, opts.teamId);
}

export function previewTeams(opts = {}) {
  const tmp = state.newCareer({ role: 'coach', division: opts.division, seed: opts.seed });
  return getTeamChoices(tmp);
}

function preRanks(c) {
  if (c.seasonInfo && c.seasonInfo.preRank) return c.seasonInfo.preRank;
  const r = {}; teamList(c).map((t) => ({ id: t.id, o: lineupOvr(c, t) })).sort((a, b) => b.o - a.o).forEach((t, i) => { r[t.id] = i + 1; });
  return r;
}

export function getTeamChoices(c) {
  const ranks = preRanks(c);
  return teamList(c).map((t) => ({
    teamId: t.id, name: t.name, abbr: t.abbr, city: t.city, colors: { ...t.colors }, style: t.style, liberoColor: t.liberoColor,
    ovr: lineupOvr(c, t), rank: ranks[t.id], expectation: expectationFor(ranks[t.id]), personality: PERSONALITY_NAMES[t.personality],
    budgetLabel: budgetLabel(t), arena: t.arena, tagline: t.tagline,
    stars: rosterOf(c, t.id).sort((a, b) => ovr(b) - ovr(a)).slice(0, 3).map((p) => `${p.name} (${p.pos}, ${ovr(p)})`),
  })).sort((a, b) => a.rank - b.rank);
}

function takeTeam(c, team, years = 3) {
  const old = userTeam(c);
  if (old && old.id !== team.id) { old.coach = { name: coachName(c), rating: rint(c, 2, 4) }; old.lineupAuto = true; }
  c.userTeamId = team.id;
  const ranks = preRanks(c);
  c.user.expectation = expectationFor(ranks[team.id]);
  c.user.board = BOARD_START;
  c.user.fired = false;
  c.user.contractYears = years;
  c.user.staff = staffFromTiers(c, team);
  c.user.jobOffers = [];
  c.user.teams.push({ season: c.season, teamId: team.id, teamName: team.name });
  team.coach = { name: c.user.coachName, rating: 3, user: true };
  team.lineupAuto = true;
  autoLineupTeam(c, team);
}

export function chooseTeam(c, teamId) {
  if (c.role !== 'coach') return { ok: false, reason: 'Coach role only' };
  const team = T(c, teamId);
  if (!team) return { ok: false, reason: 'No such team' };
  if (c.userTeamId && !c.user.fired) return { ok: false, reason: 'You already have a team (use job offers to move)' };
  takeTeam(c, team);
  addNews(c, 'board', `${c.user.coachName} is the new head coach of the ${team.name}. Board goal: ${c.user.expectation.goal.toLowerCase()}.`, 'good', [team.id], { user: true });
  afterSignDeals(c); // [deals] a first club partner offer (kit sponsor) waits when you take a job
  return { ok: true };
}

export function ensureTeam(c) {
  if (c.role !== 'coach') return;
  if (!c.userTeamId) {
    const choices = getTeamChoices(c);
    chooseTeam(c, choices[Math.min(5, choices.length - 1)].teamId);
  }
}

// ------------------------------------------------------------------ lineup
export function getLineup(c, teamId) {
  const team = T(c, teamId || c.userTeamId);
  if (!team) return null;
  return { ...team.lineup, auto: !!team.lineupAuto };
}
export function setLineup(c, slots = {}) {
  const team = userTeam(c);
  if (c.role !== 'coach' || !team) return { ok: false, reason: 'Coach role only' };
  const next = { ...team.lineup };
  for (const [s, id] of Object.entries(slots || {})) {
    if (!SLOTS.includes(s)) return { ok: false, reason: `Unknown slot ${s}` };
    const p = P(c, id);
    if (!p || p.teamId !== team.id) return { ok: false, reason: 'That player is not on your roster' };
    if (p.injury) return { ok: false, reason: `${p.name} is injured (${p.injury.weeks} wk)` };
    // a player moved into a new slot leaves his old one
    for (const s2 of SLOTS) if (s2 !== s && next[s2] === id) next[s2] = team.lineup[s] && !Object.values(slots).includes(team.lineup[s]) ? team.lineup[s] : null;
    next[s] = id;
  }
  const ids = SLOTS.map((s) => next[s]).filter(Boolean);
  if (new Set(ids).size !== ids.length) return { ok: false, reason: 'A player can only fill one slot' };
  team.lineup = next;
  team.lineupAuto = false;
  repairLineup(c, team);
  return { ok: true, lineup: getLineup(c) };
}
export function autoLineup(c) {
  const team = userTeam(c);
  if (!team) return { ok: false, reason: 'No team' };
  team.lineupAuto = true;
  autoLineupTeam(c, team);
  return { ok: true, lineup: getLineup(c) };
}

// ------------------------------------------------------------------ training
export function setTrainingPlan(c, plan = {}) {
  if (c.role !== 'coach') return { ok: false, reason: 'Coach role only' };
  const cur = c.user.plan;
  if (plan.focus && typeof plan.focus === 'object') {
    const f = {};
    for (const k of RATING_KEYS) f[k] = clamp(Math.round(Number(plan.focus[k] ?? cur.focus[k]) || 0), 0, 3);
    if (Object.values(f).every((v) => v === 0)) return { ok: false, reason: 'Focus at least one area' };
    cur.focus = f;
  }
  if (plan.intensity !== undefined) {
    if (!INTENSITY[plan.intensity]) return { ok: false, reason: 'Intensity: rest, light, normal or hard' };
    cur.intensity = plan.intensity;
  }
  return { ok: true, plan: { focus: { ...cur.focus }, intensity: cur.intensity } };
}
export function drillsPerWeek(c) { return 1 + (c.user.staff?.assistant?.tier ?? 1); }
export function getTrainingPlan(c) {
  if (c.role !== 'coach') return null;
  return { focus: { ...c.user.plan.focus }, intensity: c.user.plan.intensity, intensityLabel: INTENSITY[c.user.plan.intensity].label,
    drillsLeft: Math.max(0, drillsPerWeek(c) - c.user.drillsUsed), drillsPerWeek: drillsPerWeek(c), lastReport: c.user.drillLog.slice(-6),
    drills: DRILLS.map((d) => ({ id: d.id, name: d.name, desc: d.desc, targets: Object.keys(d.targets), group: d.group, fatigue: d.fatigue, risk: d.injury >= 0.8 ? 'High' : d.injury >= 0.4 ? 'Medium' : d.injury > 0 ? 'Low' : 'None' })) };
}
export function runDrill(c, drillId, group) {
  if (c.role !== 'coach' || !c.userTeamId) return { ok: false, reason: 'Coach role only' };
  const d = DRILL_BY_ID[drillId];
  if (!d) return { ok: false, reason: 'Unknown drill' };
  if (!['preseason', 'regular', 'playoffs', 'final'].includes(c.phase)) return { ok: false, reason: 'No practice in the offseason' };
  if (c.user.drillsUsed >= drillsPerWeek(c)) return { ok: false, reason: 'No drill slots left this week (hire a better assistant for more)' };
  c.user.drillsUsed++;
  const { gains, injuries } = applyDrill(c, userTeam(c), d, group || d.group, true);
  const text = `${d.name}: ${gains.length} players improved` + (injuries.length ? `, ${injuries.join(', ')} got hurt` : '') + '.';
  c.user.drillLog.push({ season: c.season, week: c.week, drill: d.name, text });
  if (c.user.drillLog.length > 12) c.user.drillLog.splice(0, c.user.drillLog.length - 12);
  return { ok: true, gains, injuries, text };
}

// ------------------------------------------------------------------ staff
export function getStaff(c) {
  if (c.role !== 'coach') return null;
  const st = c.user.staff || {};
  const cur = {}; for (const r of Object.keys(STAFF_ROLES)) cur[r] = st[r] ? { ...st[r], tierLabel: STAFF_TIERS[st[r].tier].label, role: STAFF_ROLES[r].label } : null;
  const cand = {}; for (const r of Object.keys(STAFF_ROLES)) cand[r] = (c.user.staffCandidates?.[r] || []).map((x) => ({ ...x, tierLabel: STAFF_TIERS[x.tier].label, desc: STAFF_ROLES[r].desc, salaryLabel: formatMoney(x.salary), feeLabel: formatMoney(x.fee) }));
  return { current: cur, candidates: cand, effects: { drillsPerWeek: drillsPerWeek(c), trainingBoost: `+${((st.assistant?.tier ?? 1) - 1) * 10}%`, injuryCut: `-${((st.trainer?.tier ?? 1) - 1) * 15}%`, scoutPoints: 1 + (st.scout?.tier ?? 1) } };
}
export function hireStaff(c, role, candidateId) {
  if (c.role !== 'coach' || !c.userTeamId) return { ok: false, reason: 'Coach role only' };
  const list = c.user.staffCandidates?.[role];
  if (!list) return { ok: false, reason: 'Unknown staff role' };
  const cand = list.find((x) => x.id === candidateId);
  if (!cand) return { ok: false, reason: 'That candidate is gone' };
  const team = userTeam(c);
  if (team.cash < cand.fee) return { ok: false, reason: `Signing fee ${formatMoney(cand.fee)} is more than the team has` };
  team.cash -= cand.fee; team.expensesSeason += cand.fee;
  c.user.staff[role] = { name: cand.name, tier: cand.tier, salary: cand.salary };
  team.staff[role] = cand.tier;
  c.user.staffCandidates[role] = list.filter((x) => x !== cand);
  addNews(c, 'board', `New ${STAFF_ROLES[role].label.toLowerCase()}: ${cand.name} (${STAFF_TIERS[cand.tier].label}).`, 'good', [team.id], { user: true });
  return { ok: true };
}

// ------------------------------------------------------------------ team identity
export function customizeTeam(c, fields = {}) {
  if (c.role !== 'coach' || !c.userTeamId) return { ok: false, reason: 'Coach role only' };
  const team = userTeam(c);
  const shell = teamShell({
    id: team.id, name: fields.name ?? team.name, abbr: fields.abbr ?? team.abbr, tagline: fields.tagline ?? team.tagline,
    colors: { ...team.colors, ...(fields.colors || {}) }, style: JERSEY_STYLES.includes(fields.style) ? fields.style : team.style,
    liberoColor: fields.liberoColor ?? team.liberoColor,
  }, c.division);
  const changedName = shell.name !== team.name;
  Object.assign(team, { name: shell.name, abbr: shell.abbr, tagline: shell.tagline || '', colors: shell.colors, style: shell.style, liberoColor: shell.liberoColor });
  if (typeof fields.arena === 'string' && fields.arena.trim()) team.arena = fields.arena.replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, 28);
  if (changedName) addNews(c, 'board', `The club rebrands as the ${team.name}.`, 'info', [team.id], { user: true });
  return { ok: true, team: { name: team.name, abbr: team.abbr, tagline: team.tagline, colors: { ...team.colors }, style: team.style, liberoColor: team.liberoColor, arena: team.arena } };
}

// ------------------------------------------------------------------ weekly / results / board
export function weekly(c) {
  if (!c.userTeamId) return;
  const team = userTeam(c);
  c.user.drillsUsed = 0;
  c.user.scoutPoints = Math.min(8, (c.user.scoutPoints || 0) + 1 + (c.user.staff?.scout?.tier ?? 1) - 1);
  if (team.cash < -400000) c.user.board = r2(clamp(c.user.board - 0.6, 0, 100));
  // unhappy benched good players
  for (const p of rosterOf(c, team.id)) {
    const starter = SLOTS.some((s) => team.lineup[s] === p.id);
    if (!starter && ovr(p) >= lineupOvr(c, team) + 2 && p.morale > 20) p.morale = r2(clamp(p.morale - 1.5, 0, 100));
  }
  const avgMorale = rosterOf(c, team.id).reduce((s, p) => s + p.morale, 0) / Math.max(1, team.roster.length);
  team.chemistry = r2(clamp(team.chemistry + (avgMorale - 60) * 0.02 + rosterOf(c, team.id).filter((p) => p.traits.includes('leader')).length * 0.15, 0, 100));
  expireEvents(c);
  if (c.phase === 'regular') maybeEvent(c, 0.32);
}

export function afterUserMatch(c, f, res) {
  const won = res.winnerId === c.userTeamId;
  const e = c.user.expectation?.id || 'playoffs';
  const d = won ? (e === 'rebuild' ? 1.5 : e === 'contender' ? 0.7 : 1.0) : (e === 'rebuild' ? -0.6 : e === 'contender' ? -1.6 : -1.1);
  c.user.board = r2(clamp(c.user.board + d * (f.stage === 'regular' ? 1 : 2), 0, 100));
  if (f.stage === 'regular') { if (won) c.user.record.wins++; else c.user.record.losses++; }
}

export function seasonEnd(c, aw) {
  const u = c.user;
  const team = userTeam(c);
  if (!team) return;
  u.seasonsCoached++;
  const fin = finishLabel(c, team.id);
  const rank = standings(c).find((r) => r.teamId === team.id);
  const wins = rank ? rank.wins : 0;
  const e = u.expectation?.id || 'playoffs';
  const levels = { 'Champions': 5, 'Runner-up': 4, 'Semi-finals': 3, 'Quarter-finals': 2 };
  const lvl = levels[fin] || (wins >= 8 ? 1 : 0);
  const need = e === 'contender' ? 3 : e === 'playoffs' ? 2 : 1;
  const delta = (lvl - need) * 10 + (lvl >= need ? 6 : -4);
  u.board = r2(clamp(u.board + delta, 0, 100));
  if (fin === 'Champions') { u.titles++; u.board = r2(clamp(u.board + 15, 0, 100)); }
  if (aw.coachOfYear?.isUser) u.board = r2(clamp(u.board + 5, 0, 100));
  u.contractYears--;
  let msg;
  if (u.board < 22 || (u.contractYears <= 0 && u.board < 38)) {
    u.fired = true;
    u.jobOffers = makeJobOffers(c, 'fired', team.id);
    msg = `The board has let you go after a ${fin.toLowerCase()} season. ${u.jobOffers.length} clubs want to talk.`;
    addNews(c, 'board', msg, 'bad', [team.id], { user: true });
  } else {
    if (u.board >= 75 && u.contractYears <= 1) { u.contractYears += 3; msg = 'The board rewards you with a 3-year extension.'; }
    else if (u.contractYears <= 0) { u.contractYears = 2; msg = 'The board renews your contract for 2 years.'; }
    else msg = u.board >= 60 ? 'The board is happy with the direction.' : u.board >= 40 ? 'The board expects more next season.' : 'The board is losing patience. Next season is huge.';
    addNews(c, 'board', `Season review: ${fin}. ${msg}`, u.board >= 50 ? 'good' : 'bad', [team.id], { user: true });
    if (lvl >= 4 || (lvl >= 3 && e !== 'contender')) {
      u.jobOffers = makeJobOffers(c, 'success', team.id);
      if (u.jobOffers.length) addNews(c, 'offer', `Your success turns heads: ${u.jobOffers.map((o) => T(c, o.teamId).name).join(' and ')} want to interview you.`, 'good', [], { user: true });
    }
  }
}

export function seasonStart(c) {
  const u = c.user;
  u.drillsUsed = 0;
  u.scoutPoints = 3;
  u.staffCandidates = makeCandidates(c);
  if (u.fired && u.jobOffers.length) acceptJobOffer(c, u.jobOffers[0].id);
  if (!u.fired) u.jobOffers = [];
  const ranks = preRanks(c);
  if (c.userTeamId) u.expectation = expectationFor(ranks[c.userTeamId]);
  c.events = [];
}

export function freeAgencyStart(c) {
  const team = userTeam(c);
  if (!team) return;
  const exp = rosterOf(c, team.id).filter((p) => p.expiring);
  if (exp.length) addNews(c, 'signing', `Expiring contracts: ${exp.map((p) => p.name).join(', ')}. Re-sign them now or they walk.`, 'info', [team.id], { user: true });
}
export function freeAgencyEnd(c) {
  if (c.user.fired && c.user.jobOffers.length) acceptJobOffer(c, c.user.jobOffers[0].id);
}

// ------------------------------------------------------------------ jobs
export function makeJobOffers(c, reason, excludeId) {
  const table = standings(c);
  const order = table.map((r) => r.teamId).filter((id) => id !== excludeId);
  let picks;
  if (reason === 'fired') picks = order.slice(-4).filter(() => true).slice(0, 3);
  else if (reason === 'retired') picks = [order[rint(c, 7, order.length - 1)], order[rint(c, 3, 7)], excludeId && T(c, excludeId) ? excludeId : order[rint(c, 0, 4)]].filter((v, i, a) => v && a.indexOf(v) === i);
  else picks = order.slice(0, 4).filter(() => chance(c, 0.45)).slice(0, 2);
  const ranks = preRanks(c);
  return picks.map((id) => ({ id: nextId(c, 'j'), teamId: id, years: reason === 'success' ? 4 : 3, reason,
    text: reason === 'fired' ? 'A fresh start with a club that needs a lift.' : reason === 'retired' ? 'They want a former pro on the bench.' : 'A bigger stage and a bigger budget.' }));
}

export function getJobOffers(c) {
  const list = c.user.jobOffers || [];
  const ranks = preRanks(c);
  return list.filter((o) => T(c, o.teamId)).map((o) => { const t = T(c, o.teamId); return { id: o.id, teamId: o.teamId, teamName: t.name, abbr: t.abbr, colors: { ...t.colors }, ovr: lineupOvr(c, t), expectation: expectationFor(ranks[t.id] || 6), years: o.years, text: o.text, reason: o.reason }; });
}

export function acceptJobOffer(c, offerId) {
  const o = (c.user.jobOffers || []).find((x) => x.id === offerId);
  if (!o) return { ok: false, reason: 'That offer is gone' };
  const team = T(c, o.teamId);
  if (!team) return { ok: false, reason: 'That club is gone' };
  if (c.role === 'player') {
    const old = c.user;
    c.role = 'coach';
    setupCoach(c, { coachName: old.name });
    c.user.playerCareer = old.finalCareer || null;
    c.user.cashFromPlaying = old.cash;
    c.userPlayerId = null;
    if (c.phase === 'retired') c.phase = 'preseason';
  }
  takeTeam(c, team, o.years);
  addNews(c, 'board', `${c.user.coachName} takes over as head coach of the ${team.name}.`, 'good', [team.id], { user: true });
  return { ok: true, teamName: team.name };
}
export { SALARY_CAP, payroll };
