// Spikeline career: training, drills, fatigue, injuries, aging, progression, decline and retirement.
import { RATING_KEYS, RATING_LABELS } from '../data/teams.js';
import { rnd, rint, chance, noise, clamp, r2, rrange, P, T, teamList, rosterOf, ovr, pick } from './state.js';
import { DRILL_BY_ID, INTENSITY, STAFF_TIERS, DRILLS, REGULAR_WEEKS } from './data.js';
import { isStarter, removeFromTeam } from './league.js';
import { closeSeasonLine } from './players.js';
import { addNews } from './inbox.js';
import { hofScore } from './hof.js';
import { trainMult as dealsTrainMult } from './deals.js'; // [deals] shoots and campaign days eat practice time

const WEEK_BASE = 0.0078;
const DRILL_BASE = 0.015;
export const PEAK = { early: 25, normal: 27, late: 29 };

export function ageFactor(p) {
  const peak = PEAK[p.devCurve] || 27;
  const a = p.age;
  return a <= peak - 4 ? 1.3 : a <= peak - 1 ? 1.05 : a <= peak + 1 ? 0.55 : a <= peak + 3 ? 0.2 : 0.05;
}
const headroom = (p, k) => clamp((p.caps[k] - p.ratings[k]) / 1.2, 0, 1);

function userItems(c) { return (c.role === 'player' && c.user.items) || {}; }

export function staffMult(c, team) {
  const tier = c.role === 'coach' && team.id === c.userTeamId ? (c.user.staff?.assistant?.tier ?? 1) : team.staff.assistant;
  return 0.9 + tier * 0.1 + (team.facility || 0) * 0.05; // [deals] team.facility: training centre bought with deal money
}
function trainerTier(c, team) {
  return c.role === 'coach' && team && team.id === c.userTeamId ? (c.user.staff?.trainer?.tier ?? 1) : (team ? team.staff.trainer : 1);
}

export function fatigueMult(c, p) {
  let m = p.traits.includes('iron') ? 0.85 : 1;
  if (p.user) m *= 1 - 0.12 * (userItems(c).recovery || 0);
  return m;
}

export function maybeInjure(c, p, team, mult = 1) {
  if (p.injury) return false;
  let pr = 0.0055 * mult;
  if (p.energy < 60) pr *= 1 + (60 - p.energy) / 30;
  if (p.traits.includes('iron')) pr *= 0.4;
  pr *= 1 - 0.15 * (trainerTier(c, team) - 1);
  if (p.user) pr *= 1 - 0.15 * (userItems(c).recovery || 0);
  if (p.age >= 32) pr *= 1.3;
  if (!chance(c, pr)) return false;
  const weeks = 1 + Math.floor(rnd(c) * rnd(c) * 7);
  injure(c, p, weeks);
  return true;
}

const INJURIES = ['sprained ankle', 'tight hamstring', 'jammed finger', 'sore shoulder', 'back spasms', 'knee tendinitis', 'calf strain', 'twisted wrist'];
export function injure(c, p, weeks) {
  p.injury = { weeks, what: pick(c, INJURIES) };
  const team = T(c, p.teamId);
  const notable = p.user || (team && team.id === c.userTeamId) || ovr(p) >= 74;
  if (notable) addNews(c, 'injury', `${p.user ? 'You are' : p.name + (team ? ` (${team.abbr}) is` : ' is')} out ${weeks} week${weeks > 1 ? 's' : ''} with a ${p.injury.what}.`, p.user || (team && team.id === c.userTeamId) ? 'bad' : 'info', team ? [team.id] : [], p.user ? { user: true } : undefined);
}

function focusWeights(plan) {
  const f = plan && plan.focus ? plan.focus : {};
  const vals = RATING_KEYS.map((k) => clamp(Number(f[k]) || 0, 0, 3));
  const mean = vals.reduce((a, b) => a + b, 0) / 7;
  const w = {};
  RATING_KEYS.forEach((k, i) => { w[k] = mean > 0 ? 0.5 + 0.5 * vals[i] / mean : 1; });
  return w;
}

/** Grow one rating (float) with clamping; returns the gain. */
export function grow(p, k, amount) {
  if (!(amount > 0)) return 0;
  const before = p.ratings[k];
  p.ratings[k] = r2(clamp(before + amount * headroom(p, k), 1, Math.min(10, p.caps[k])));
  if (p.ratings[k] < before) p.ratings[k] = before;
  return p.ratings[k] - before;
}

/** Weekly in-season training for every team. */
export function weeklyTraining(c) {
  for (const team of teamList(c)) {
    const isUserCoachTeam = c.role === 'coach' && team.id === c.userTeamId;
    const plan = isUserCoachTeam ? c.user.plan : team.plan;
    const inten = INTENSITY[plan.intensity] || INTENSITY.normal;
    const w = focusWeights(plan);
    const sm = staffMult(c, team);
    for (const p of rosterOf(c, team.id)) {
      if (p.injury) {
        p.injury.weeks--;
        if (p.injury.weeks <= 0) p.injury = null;
        p.energy = r2(clamp(p.energy + 20, 0, 100));
        continue;
      }
      let g = WEEK_BASE * ageFactor(p) * sm * (0.8 + p.morale / 250) * (p.traits.includes('gymrat') ? 1.25 : 1);
      if (isStarter(c, team, p.id)) g *= 1.15;
      let ww = w, gi = inten.growth, fat = inten.fatigue, injM = inten.injury;
      if (p.user && c.role === 'player') {
        const u = c.user;
        const wl = u.workload === 'rest' ? { growth: 0.4, fatigue: -12, injury: 0.4 } : u.workload === 'extra' ? { growth: 1.55, fatigue: 9, injury: 1.8 } : { growth: 1, fatigue: 0, injury: 1 };
        gi = wl.growth; fat = wl.fatigue; injM = wl.injury;
        g *= 1 + 0.15 * (u.items?.trainer || 0);
        g *= dealsTrainMult(c); // [deals]
        ww = u.focus && u.focus !== 'balanced' ? Object.fromEntries(RATING_KEYS.map((k) => [k, k === u.focus ? 3.4 : 0.6])) : Object.fromEntries(RATING_KEYS.map((k) => [k, 1]));
      }
      for (const k of RATING_KEYS) grow(p, k, g * gi * ww[k] * (0.7 + rnd(c) * 0.6));
      // recovery
      let rec = 16 - fat;
      if (p.user) rec *= 1 + 0.2 * (userItems(c).recovery || 0) + (userItems(c).nutrition ? 0.15 : 0);
      if (p.traits.includes('iron')) rec += 2;
      p.energy = r2(clamp(p.energy + rec, 0, 100));
      p.form = r2(clamp(p.form * (p.user && userItems(c).nutrition ? 0.9 : 0.85), -1, 1));
      if (injM > 1 && chance(c, 0.004 * injM * (p.energy < 50 ? 1.6 : 1))) injure(c, p, rint(c, 1, 3));
    }
    // AI coaches run a drill of their own each week (keeps the league in step with a user who drills)
    if (!isUserCoachTeam) {
      const d = DRILLS[(c.week + team.key.charCodeAt(0)) % DRILLS.length];
      applyDrill(c, team, d, d.group, true, 0.55);
    }
  }
}

function drillTargets(c, team, drill, group) {
  const roster = rosterOf(c, team.id).filter((p) => !p.injury);
  if (Array.isArray(group)) return roster.filter((p) => group.includes(p.id));
  if (['S', 'OH', 'MB', 'OPP', 'L'].includes(group)) {
    const g = roster.filter((p) => p.pos === group || (group === 'S' && p.pos === 'MB' && drill.id === 'setter-tempo'));
    return g.length ? g : roster;
  }
  return roster;
}

/** Apply (or preview) a drill. Returns { gains:[{playerId,name,changes}], injuries:[names] }. */
export function applyDrill(c, team, drill, group, apply = true, mult = 1) {
  const list = drillTargets(c, team, drill, group || drill.group);
  const sm = staffMult(c, team);
  const gains = [], injuries = [];
  const savedRng = c.rng;
  for (const p of list) {
    const ch = [];
    const base = DRILL_BASE * ageFactor(p) * sm * mult * (p.traits.includes('gymrat') ? 1.25 : 1) * (0.8 + p.morale / 250) * (p.energy < 35 ? 0.6 : 1);
    for (const [k, wt] of Object.entries(drill.targets)) {
      const amt = base * wt * (0.75 + rnd(c) * 0.5);
      if (apply) { const d = grow(p, k, amt); if (d > 0.004) ch.push(`+${d.toFixed(2)} ${RATING_LABELS[k].toLowerCase()}`); }
      else { const d = amt * headroom(p, k); if (d > 0.004) ch.push(`+${d.toFixed(2)} ${RATING_LABELS[k].toLowerCase()}`); }
    }
    if (apply) {
      p.energy = r2(clamp(p.energy - drill.fatigue * fatigueMult(c, p), 0, 100));
      if (drill.form) p.form = r2(clamp(p.form + drill.form, -1, 1));
      if (drill.injury > 0 && chance(c, 0.0035 * drill.injury * (p.energy < 45 ? 2 : 1) * (1 - 0.15 * (trainerTier(c, team) - 1)) * (p.traits.includes('iron') ? 0.4 : 1))) {
        injure(c, p, rint(c, 1, 2)); injuries.push(p.name);
      }
    }
    if (ch.length) gains.push({ playerId: p.id, name: p.name, changes: ch.join(', ') });
  }
  if (apply && drill.chemistry) team.chemistry = r2(clamp(team.chemistry + drill.chemistry, 0, 100));
  if (!apply) c.rng = savedRng;
  return { gains, injuries };
}

export function previewDrill(c, drillId, group) {
  const d = DRILL_BY_ID[drillId];
  const team = T(c, c.userTeamId);
  if (!d || !team) return { ok: false, reason: 'Unknown drill or no team', gains: [] };
  const { gains } = applyDrill(c, team, d, group, false);
  return { ok: true, gains };
}

/** Weekly money for every team (TV share in, payroll and staff out). */
export function weeklyFinances(c) {
  if (c.phase !== 'regular') return;
  for (const team of teamList(c)) {
    const payroll = rosterOf(c, team.id).reduce((s, p) => s + p.contract.salary, 0);
    const staff = c.role === 'coach' && team.id === c.userTeamId
      ? ['assistant', 'trainer', 'scout'].reduce((s, r) => s + (STAFF_TIERS[c.user.staff?.[r]?.tier || 1].salary), 0)
      : ['assistant', 'trainer', 'scout'].reduce((s, r) => s + STAFF_TIERS[team.staff[r]].salary, 0);
    const out = Math.round((payroll + staff) / REGULAR_WEEKS);
    const tv = 78000;
    team.cash += tv - out;
    team.revenueSeason += tv;
    team.expensesSeason += out;
    if (c.week === REGULAR_WEEKS) {
      const merch = Math.round(150000 + team.fanbase * 2000);
      team.cash += merch; team.revenueSeason += merch;
      const userClub = c.role === 'coach' && team.id === c.userTeamId;
      if (team.cash > 4000000) { const take = Math.round((team.cash - 4000000) * 0.5); team.cash -= take; team.expensesSeason += take; if (userClub) addNews(c, 'board', `The owners take a ${(take / 1e6).toFixed(1)}M dividend from the club's profits.`, 'info', [team.id], { user: true }); }
      if (team.cash < -800000) {
        team.cash += 600000; team.revenueSeason += 600000;
        if (userClub) { c.user.board = r2(clamp(c.user.board - 10, 0, 100)); addNews(c, 'board', 'The owners had to inject $600K to cover losses. The board is not amused.', 'bad', [team.id], { user: true }); }
      }
    }
  }
}

/** Offseason: close season lines, age everyone, progress / decline, contracts tick, retirements. */
export function offseasonAging(c) {
  const retiring = [];
  for (const p of Object.values(c.league.players)) {
    if (p.prospect) continue;
    if (p.stats.season.matches || p.teamId) closeSeasonLine(c, p);
    p.age++;
    const peak = PEAK[p.devCurve] || 27;
    if (p.age <= peak) {
      for (const k of RATING_KEYS) {
        const jump = (p.caps[k] - p.ratings[k]) * rrange(c, 0.06, 0.2);
        p.ratings[k] = r2(clamp(p.ratings[k] + jump, 1, p.caps[k]));
      }
    } else if (p.age > peak + 2) {
      const yrs = p.age - peak - 2;
      for (const k of RATING_KEYS) {
        const phys = k === 'jump' || k === 'speed';
        const d = (0.06 + yrs * 0.06) * (phys ? 1.6 : 0.7) * rrange(c, 0.5, 1.4);
        p.ratings[k] = r2(clamp(p.ratings[k] - d, 1, 10));
        p.caps[k] = r2(Math.max(p.ratings[k], p.caps[k] - d));
      }
    } else {
      for (const k of RATING_KEYS) p.caps[k] = r2(Math.max(p.ratings[k], p.caps[k] - 0.1));
    }
    if (p.teamId && p.contract.years > 0) p.contract.years--;
    p.energy = 100; p.form = 0;
    p.morale = r2(clamp(p.morale * 0.6 + 65 * 0.4, 0, 100));
    if (p.injury) { p.injury.weeks -= 8; if (p.injury.weeks <= 0) p.injury = null; }
    if (!p.user && retireChance(c, p) > rnd(c)) retiring.push(p);
  }
  for (const p of retiring) retirePlayer(c, p);
}

export function retireChance(c, p) {
  const o = ovr(p);
  if (p.age >= 38) return 1;
  if (p.age < 31) return !p.teamId && p.age >= 29 && o < 52 ? 0.25 : 0;
  let pr = 0.06 + (p.age - 31) * 0.13 + (o < 56 ? 0.15 : 0) - (o > 76 ? 0.08 : 0);
  if (!p.teamId) pr += 0.25;
  return clamp(pr, 0, 1);
}

export function retirePlayer(c, p) {
  const team = T(c, p.teamId);
  const score = hofScore(c, p);
  const summary = { id: p.id, name: p.name, pos: p.pos, age: p.age, season: c.season, lastTeam: team ? team.name : null,
    career: { ...p.stats.career }, awards: p.awards.length, titles: p.awards.filter((a) => a.award === 'Champion').length, hof: score };
  c.league.retired.push(summary);
  if (c.league.retired.length > 40) c.league.retired.splice(0, c.league.retired.length - 40);
  if (score >= 60) {
    c.history.hallOfFame.push({ name: p.name, pos: p.pos, score, season: c.season, user: !!p.user });
    addNews(c, 'retire', `${p.name} retires at ${p.age}. A Hall of Fame career: ${p.stats.career.points} points, ${summary.titles} title${summary.titles === 1 ? '' : 's'}.`, 'info', team ? [team.id] : []);
  } else if (team && (team.id === c.userTeamId || ovr(p) >= 70)) {
    addNews(c, 'retire', `${p.name} (${team.abbr}) retires at ${p.age} after ${Math.max(p.seasons.length, p.age - 22)} pro seasons.`, 'info', [team.id]);
  }
  removeFromTeam(c, p);
  c.league.freeAgents = c.league.freeAgents.filter((id) => id !== p.id);
  delete c.league.players[p.id];
}
