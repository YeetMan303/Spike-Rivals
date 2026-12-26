// Spikeline career: core state helpers (seeded rng in the career, ids, numbers) and career creation.
import { playerOverall, teamDivision } from '../data/teams.js';

export const SCHEMA_VERSION = 2;

// ------------------------------------------------------------------ rng (mulberry32, state in career.rng)
export function rnd(c) {
  let a = (c.rng + 0x6d2b79f5) >>> 0;
  c.rng = a;
  let t = a;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export const rint = (c, lo, hi) => lo + Math.floor(rnd(c) * (hi - lo + 1));
export const rrange = (c, lo, hi) => lo + rnd(c) * (hi - lo);
export const pick = (c, arr) => arr[Math.floor(rnd(c) * arr.length) % arr.length];
export const chance = (c, p) => rnd(c) < p;
/** Gaussian-ish noise (sum of 3 uniforms), mean 0, sd ~ s. */
export const noise = (c, s = 1) => ((rnd(c) + rnd(c) + rnd(c)) - 1.5) * 2 * s;
export const rngFn = (c) => () => rnd(c);
export function shuffle(c, arr) {
  for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(rnd(c) * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
  return arr;
}
export function weighted(c, items, wfn) {
  let tot = 0; for (const it of items) tot += Math.max(0, wfn(it));
  if (tot <= 0) return items[0];
  let x = rnd(c) * tot;
  for (const it of items) { x -= Math.max(0, wfn(it)); if (x <= 0) return it; }
  return items[items.length - 1];
}

// ------------------------------------------------------------------ numbers
export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
/** Round to 2 decimals; never -0, never NaN (NaN -> 0). */
export const r2 = (x) => (Math.round(x * 100) / 100) || 0;
export const r3 = (x) => (Math.round(x * 1000) / 1000) || 0;
export const roundTo = (x, step) => (Math.round(x / step) * step) || 0;

// ------------------------------------------------------------------ ids & lookups
export function nextId(c, prefix) {
  c.ids[prefix] = (c.ids[prefix] || 0) + 1;
  return prefix + c.ids[prefix];
}
export const P = (c, id) => (id && c.league.players[id]) || null;
export const T = (c, id) => (id && c.league.teams[id]) || null;
export const teamList = (c) => c.league.order.map((id) => c.league.teams[id]);
export const rosterOf = (c, teamId) => { const t = T(c, teamId); return t ? t.roster.map((id) => c.league.players[id]).filter(Boolean) : []; };
export const ovr = (p) => (p ? playerOverall(p) : 0);
/** OVR if this player played position pos. */
export const ovrAt = (p, pos) => (p ? playerOverall({ pos, ratings: p.ratings }) : 0);
export const userTeam = (c) => T(c, c.userTeamId);
export const userPlayer = (c) => P(c, c.userPlayerId);
export const teamName = (c, id) => { const t = T(c, id); return t ? t.name : 'Free agent'; };

export const PHASE_LABEL = {
  preseason: 'Preseason', regular: 'Regular season', playoffs: 'Playoffs', final: 'Championship Final',
  'offseason-review': 'Season review', 'offseason-draft': 'Draft', 'offseason-freeagency': 'Free agency', retired: 'Retired',
};

// ------------------------------------------------------------------ creation
let modules = null;
/** Late-bound modules (avoids import cycles at load time). Set by index-level imports. */
export function bindModules(m) { modules = m; }

export function newCareer(opts = {}) {
  const role = opts.role === 'coach' ? 'coach' : 'player';
  const division = teamDivision(opts.division);
  const seed = Number.isFinite(Number(opts.seed)) ? (Number(opts.seed) >>> 0) : 1234567;
  const c = {
    schemaVersion: SCHEMA_VERSION,
    role, division, seed,
    rng: (seed ^ 0x5bd1e995) >>> 0 || 1,
    season: 1, week: 0, phase: 'preseason',
    ids: {},
    settings: {
      matchLength: ['quick', 'set25', 'bo3'].includes(opts.matchLength) ? opts.matchLength : 'set25',
      difficulty: ['easy', 'normal', 'pro'].includes(opts.difficulty) ? opts.difficulty : 'normal',
      coachLock: null,
    },
    league: null,
    fixtures: [],
    playoffs: null,
    draft: null,
    news: [],
    events: [],
    userTeamId: null,
    userPlayerId: null,
    user: {},
    history: { champions: [], seasons: [], awards: [], records: {}, hallOfFame: [] },
    pendingMatch: null,
    lastResult: null,
  };
  modules.league.newLeague(c);
  if (role === 'player') modules.player.setupPlayer(c, opts.player || {});
  else modules.coach.setupCoach(c, opts);
  modules.market.makeDraftClass(c);
  modules.season.makeSchedule(c);
  return c;
}

export function setSetting(c, key, value) {
  if (key === 'matchLength' && ['quick', 'set25', 'bo3'].includes(value)) c.settings.matchLength = value;
  else if (key === 'difficulty' && ['easy', 'normal', 'pro'].includes(value)) c.settings.difficulty = value;
  else if (key === 'coachLock' && (value === null || ['S', 'OH', 'MB', 'OPP', 'L'].includes(value))) c.settings.coachLock = value;
  else return { ok: false, reason: 'Unknown setting or value' };
  return { ok: true };
}
