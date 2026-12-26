// Spikeline career: league creation, rosters and lineups.
import { validateTeam } from '../data/teams.js';
import { rnd, rint, pick, noise, clamp, r2, P, T, ovr, ovrAt, rosterOf } from './state.js';
import { TEAM_TEMPLATES, RIVALS, COACH_FIRST, COACH_LAST, LEAGUE_NAME, STAFF_FIRST } from './data.js';
import { makePlayer } from './players.js';

export const SLOTS = ['S', 'OH1', 'MB1', 'OPP', 'OH2', 'MB2', 'L'];
export const SLOT_POS = { S: 'S', OH1: 'OH', MB1: 'MB', OPP: 'OPP', OH2: 'OH', MB2: 'MB', L: 'L' };
// Composition of a fresh 14-man roster (+1 flex below).
const BUILD = ['S', 'OH', 'MB', 'OPP', 'OH', 'MB', 'L', 'S', 'OH', 'OH', 'MB', 'OPP', 'L'];
export const POS_MIN = { S: 2, OH: 3, MB: 3, OPP: 2, L: 2 };   // what an AI GM wants at least

export function coachName(c) { return pick(c, COACH_FIRST) + ' ' + pick(c, COACH_LAST); }
export function staffName(c) { return pick(c, STAFF_FIRST) + ' ' + pick(c, COACH_LAST); }

export function teamShell(tpl, division) {
  return validateTeam({
    id: tpl.id, name: tpl.name, abbr: tpl.abbr, tagline: tpl.tagline, division,
    colors: tpl.colors, style: tpl.style, liberoColor: tpl.liberoColor,
  });
}

export function newLeague(c) {
  c.league = { name: LEAGUE_NAME, teams: {}, order: [], players: {}, freeAgents: [], retired: [] };
  for (const tpl of TEAM_TEMPLATES) {
    const id = 't_' + tpl.key;
    const shell = teamShell({
      id, name: tpl.city + ' ' + tpl.mascot, abbr: tpl.abbr, tagline: tpl.tagline,
      colors: { primary: tpl.primary, secondary: tpl.secondary, accent: tpl.accent, number: tpl.number, shorts: tpl.shorts },
      style: tpl.style, liberoColor: tpl.libero,
    }, c.division);
    const team = {
      id, key: tpl.key, name: shell.name, abbr: shell.abbr, city: tpl.city, mascot: tpl.mascot, tagline: shell.tagline || '',
      colors: shell.colors, style: shell.style, liberoColor: shell.liberoColor,
      arena: tpl.arena, personality: tpl.personality, fanbase: tpl.fanbase,
      coach: { name: coachName(c), rating: rint(c, 2, 5) },
      staff: { assistant: rint(c, 1, 3), trainer: rint(c, 1, 3), scout: rint(c, 1, 3) },
      cash: 900000 + tpl.strength * 150000,
      revenueSeason: 0, expensesSeason: 0,
      roster: [], lineup: {}, lineupAuto: true,
      chemistry: 55 + rint(c, 0, 15),
      rival: null,
      plan: { focus: { serve: 1, pass: 1, set: 1, attack: 1, block: 1, jump: 1, speed: 1 }, intensity: 'normal' },
      prestige: 40 + tpl.strength * 10,
      jumpBoost: 0,
    };
    c.league.teams[id] = team;
    c.league.order.push(id);
    const s = tpl.strength;
    const flex = pick(c, ['OH', 'MB', 'OPP']);
    [...BUILD, flex].forEach((pos, i) => {
      const starter = i < 7;
      const target = starter ? 62 + s * 2.6 + noise(c, 3) : 55 + s * 1.6 + noise(c, 4);
      const age = starter ? rint(c, 23, 33) : rint(c, 21, 31);
      const p = makePlayer(c, { pos, age, ovr: Math.round(clamp(target, 44, 82)) });
      addToTeam(c, team, p, false);
    });
    autoLineup(c, team);
  }
  for (const [a, b] of RIVALS) { c.league.teams['t_' + a].rival = 't_' + b; c.league.teams['t_' + b].rival = 't_' + a; }
  // a small pool of free agents
  for (let i = 0; i < 14; i++) {
    const p = makePlayer(c, { pos: pick(c, ['S', 'OH', 'OH', 'MB', 'OPP', 'L']), age: rint(c, 22, 33), ovr: rint(c, 46, 60), years: 1 });
    c.league.freeAgents.push(p.id);
  }
}

/** Put a player on a team (unique jersey number). */
export function addToTeam(c, team, p, newsy = false) {
  if (p.teamId && p.teamId !== team.id) removeFromTeam(c, p);
  c.league.freeAgents = c.league.freeAgents.filter((id) => id !== p.id);
  if (!team.roster.includes(p.id)) team.roster.push(p.id);
  p.teamId = team.id;
  const used = new Set(rosterOf(c, team.id).filter((x) => x.id !== p.id).map((x) => x.num));
  if (used.has(p.num) || !(p.num >= 1 && p.num <= 99)) { let n = 1; while (used.has(n)) n++; p.num = n; }
  p.history.push({ season: c.season, teamId: team.id });
  if (p.history.length > 8 && !p.user) p.history.splice(0, p.history.length - 8);
  return newsy;
}

export function removeFromTeam(c, p) {
  const team = T(c, p.teamId);
  if (team) {
    team.roster = team.roster.filter((id) => id !== p.id);
    for (const s of SLOTS) if (team.lineup[s] === p.id) team.lineup[s] = null;
  }
  p.teamId = null;
}

export function toFreeAgency(c, p) {
  removeFromTeam(c, p);
  if (!c.league.freeAgents.includes(p.id)) c.league.freeAgents.push(p.id);
}

/** Lineup score of a player for a slot. */
function slotScore(c, team, p, slot) {
  const pos = SLOT_POS[slot];
  let s = ovrAt(p, pos) + (p.pos === pos ? 4 : -5) + p.form * 2;
  if (p.energy < 40) s -= (40 - p.energy) / 8;
  if (p.user && c.role === 'player') {
    s += ((c.user.trust ?? 50) - 50) / 7;
    const pr = c.user.promise;
    if (pr && pr.teamId === team.id) s += pr.role === 'Starter' ? 9 : pr.role === 'Rotation' ? 3.5 : 0;
  }
  if (p.injury) s -= 100;
  return s;
}

/** Best 7 by position fit (healthy first). Writes team.lineup. */
export function autoLineup(c, team) {
  const roster = rosterOf(c, team.id);
  const used = new Set();
  const lineup = {};
  for (const slot of ['S', 'L', 'MB1', 'MB2', 'OPP', 'OH1', 'OH2']) {
    let best = null, bs = -1e9;
    for (const p of roster) {
      if (used.has(p.id)) continue;
      const s = slotScore(c, team, p, slot);
      if (s > bs) { bs = s; best = p; }
    }
    if (best) { lineup[slot] = best.id; used.add(best.id); } else lineup[slot] = null;
  }
  team.lineup = lineup;
  return lineup;
}

/** Keep a manual lineup valid: replace injured / missing starters with the best bench option. */
export function repairLineup(c, team) {
  if (team.lineupAuto) return autoLineup(c, team);
  const roster = rosterOf(c, team.id);
  const used = new Set();
  let changed = [];
  for (const s of SLOTS) { const p = P(c, team.lineup[s]); if (p && p.teamId === team.id && !p.injury && !used.has(p.id)) used.add(p.id); else team.lineup[s] = null; }
  for (const s of SLOTS) {
    if (team.lineup[s]) continue;
    let best = null, bs = -1e9;
    for (const p of roster) { if (used.has(p.id)) continue; const sc = slotScore(c, team, p, s); if (sc > bs) { bs = sc; best = p; } }
    if (best) { team.lineup[s] = best.id; used.add(best.id); changed.push({ slot: s, name: best.name }); }
  }
  return changed;
}

export function lineupPlayers(c, team) { return SLOTS.map((s) => P(c, team.lineup[s])); }
export function isStarter(c, team, pid) { return SLOTS.some((s) => team.lineup[s] === pid); }

/** Team strength 1..99 from the current lineup (ovr at slot). */
export function lineupOvr(c, team) {
  let sum = 0, w = 0;
  SLOTS.forEach((s) => { const p = P(c, team.lineup[s]); const wt = s === 'L' ? 0.7 : 1; sum += (p ? ovrAt(p, SLOT_POS[s]) : 30) * wt; w += wt; });
  return Math.round(sum / w);
}

export function posCounts(c, team) {
  const n = { S: 0, OH: 0, MB: 0, OPP: 0, L: 0 };
  for (const p of rosterOf(c, team.id)) n[p.pos]++;
  return n;
}

export function payroll(c, team) { return rosterOf(c, team.id).reduce((s, p) => s + p.contract.salary, 0); }
export { ovr, rnd };
