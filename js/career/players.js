// Spikeline career: the career player model (creation, stats, contracts, value).
import { randomPlayer, FIRST_NAMES, LAST_NAMES, RATING_KEYS, playerOverall, heightBounds } from '../data/teams.js';
import { rnd, rint, pick, chance, noise, rngFn, clamp, r2, roundTo, nextId, ovr, P } from './state.js';
import { TRAIT_IDS, STAT_KEYS, MIN_SALARY, MAX_SALARY, COLLEGES } from './data.js';

export const KEY_RATINGS = {
  S: ['set', 'pass'], OH: ['attack', 'pass'], MB: ['block', 'attack', 'jump'], OPP: ['attack', 'serve', 'block'], L: ['pass', 'speed'],
};

export function emptyStats() { const s = {}; for (const k of STAT_KEYS) s[k] = 0; return s; }

/** Shift ratings uniformly (clamped) until the OVR hits target. */
export function shapeToOvr(ratings, pos, target) {
  for (let i = 0; i < 8; i++) {
    const cur = playerOverall({ pos, ratings });
    const d = (target - cur) / 10;
    if (Math.abs(d) < 0.04) break;
    for (const k of RATING_KEYS) {
      if (pos === 'L' && (k === 'attack' || k === 'block')) continue;
      ratings[k] = clamp(ratings[k] + d, 1, 9.6);
    }
  }
  for (const k of RATING_KEYS) ratings[k] = r2(ratings[k]);
  return ratings;
}

export function fullName(c) { return pick(c, FIRST_NAMES) + ' ' + pick(c, LAST_NAMES); }
export function shortName(name) {
  const parts = String(name || '').trim().split(/\s+/);
  if (parts.length < 2) return String(name || 'Player').slice(0, 18);
  return (parts[0][0] + '. ' + parts.slice(1).join(' ')).slice(0, 18);
}

/** Room above current ratings for a player of this age (hidden potential). */
function makeCaps(c, ratings, pos, age, potBoost = 0) {
  const gapBase = age <= 21 ? [1.1, 2.9] : age <= 23 ? [0.8, 2.4] : age <= 25 ? [0.5, 1.7] : age <= 28 ? [0.2, 1.0] : [0, 0.35];
  const gap = clamp(gapBase[0] + rnd(c) * (gapBase[1] - gapBase[0]) + potBoost, 0, 4.5);
  const caps = {};
  for (const k of RATING_KEYS) {
    const key = KEY_RATINGS[pos].includes(k);
    let room = gap * (key ? 1.1 : 0.55) + noise(c, 0.25);
    if (pos === 'L' && (k === 'attack' || k === 'block')) room = 0.2;
    caps[k] = r2(clamp(ratings[k] + Math.max(0, room), ratings[k], 10));
  }
  return caps;
}

export function salaryFor(o, age = 26) {
  let s = 60000 + Math.pow(Math.max(0, o - 48), 2) * 420;
  if (age <= 23) s *= 0.9;
  if (age >= 32) s *= 0.8;
  return clamp(roundTo(s, 5000), MIN_SALARY, MAX_SALARY);
}

/**
 * Create a career player and add it to the league.
 * opts: { pos, age, ovr (target), potBoost, teamId, rookie, college, years, salary }
 */
export function makePlayer(c, opts = {}) {
  const pos = opts.pos || 'OH';
  const base = randomPlayer(pos, rngFn(c), c.division);
  const age = opts.age ?? rint(c, 22, 33);
  const ratings = {};
  for (const k of RATING_KEYS) ratings[k] = clamp(base.ratings[k] + noise(c, 0.3), 1, 9.6);
  shapeToOvr(ratings, pos, opts.ovr ?? rint(c, 52, 70));
  const id = nextId(c, 'p');
  const traits = [];
  const nT = rnd(c) < 0.45 ? 1 : rnd(c) < 0.12 ? 2 : 0;
  for (let i = 0; i < nT; i++) {
    const t = pick(c, TRAIT_IDS);
    if (t === 'general' && pos !== 'S') continue;
    if (!traits.includes(t)) traits.push(t);
  }
  const devCurve = traits.includes('bloomer') ? 'late' : rnd(c) < 0.25 ? 'early' : rnd(c) < 0.33 ? 'late' : 'normal';
  const [hMin, hMax] = heightBounds(c.division);
  const look = { ...base.look, height: r2(clamp(base.look.height, hMin, hMax)) };
  const p = {
    id, name: opts.name || fullName(c), num: base.num, pos, look,
    ratings, caps: makeCaps(c, ratings, pos, age, opts.potBoost || 0), devCurve,
    age, teamId: opts.teamId || null,
    contract: { salary: opts.salary ?? salaryFor(ovr({ pos, ratings }), age), years: opts.years ?? rint(c, 1, 4) },
    morale: rint(c, 55, 80), energy: 100, form: 0, injury: null,
    traits,
    college: opts.college || pick(c, COLLEGES),
    stats: { season: emptyStats(), career: emptyStats() },
    seasons: [], awards: [], history: [],
    draft: null, rookieSeason: opts.rookie ? c.season : (c.season - Math.max(0, age - 22)),
  };
  c.league.players[id] = p;
  return p;
}

export function potentialOvr(p) { return playerOverall({ pos: p.pos, ratings: p.caps }); }
export function potentialGrade(v) {
  return v >= 84 ? 'A+' : v >= 79 ? 'A' : v >= 75 ? 'B+' : v >= 71 ? 'B' : v >= 67 ? 'C+' : v >= 63 ? 'C' : 'D';
}

/** Trade / market value (unitless, ~0..100). Stars are worth far more than the sum of role players. */
export function playerValue(c, p, personality = 'balanced') {
  const o = ovr(p);
  let v = Math.pow(Math.max(0, o - 40) / 10, 2.4) * 4;
  const age = p.age;
  const ageMult = age <= 23 ? 1.15 : age <= 27 ? 1.05 : age <= 30 ? 0.9 : age <= 32 ? 0.7 : 0.45;
  v *= ageMult;
  if (age <= 26) v += Math.max(0, potentialOvr(p) - o) * (personality === 'youth' ? 0.9 : 0.55);
  if (personality === 'win-now') v *= age >= 27 ? 1.1 : 0.95;
  if (personality === 'thrifty') v -= (p.contract.salary - salaryFor(o, age)) / 20000;
  if (personality === 'flashy' && (p.pos === 'OH' || p.pos === 'OPP')) v *= 1.08;
  if (p.injury) v *= p.injury.weeks > 4 ? 0.7 : 0.9;
  return Math.max(0.5, r2(v));
}

export function addLine(dst, line) { for (const k of STAT_KEYS) dst[k] = (dst[k] || 0) + (line[k] || 0); }

/** Close a player's season: push a line into seasons[], fold into career totals happen live. */
export function closeSeasonLine(c, p) {
  const s = p.stats.season;
  p.seasons.push({ season: c.season, teamId: p.teamId, age: p.age, ovr: ovr(p), ...s });
  const keep = p.user ? 60 : 6;
  if (p.seasons.length > keep) p.seasons.splice(0, p.seasons.length - keep);
  p.stats.season = emptyStats();
}

export function ratingSum(p) { return RATING_KEYS.reduce((s, k) => s + p.ratings[k], 0); }
export function isHealthy(p) { return !p.injury; }
export { P };
