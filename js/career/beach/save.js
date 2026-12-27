// Spikeline career, SAND TOUR: load-time defaults for sand saves (called from js/career/save.js migrate()).
// Sand careers carry mode: 'sand' and share the save slots and schema version with the indoor career.
import { STAT_KEYS } from './data.js';
import { SAND_PHASE_LABEL } from './season.js';
import { sandOvr } from './model.js';
import { ensureDeals } from '../deals.js'; // [deals]

const emptyStats = () => Object.fromEntries(STAT_KEYS.map((k) => [k, 0]));

/** Validate + default a sand career. Returns the career or null (corrupt). Unknown fields are kept. */
export function migrateSand(c, version, current) {
  try {
    if (!c || c.mode !== 'sand') return null;
    if (!c.league || typeof c.league !== 'object' || !c.league.players || !c.league.pairs) return null;
    if (!Number.isFinite(c.rng) || !Number.isFinite(c.season)) return null;
    if (version > current) return null;
    c.role = 'player';
    c.settings = { matchLength: 'b21', difficulty: 'normal', ...(c.settings || {}) };
    c.history = { champions: [], seasons: [], awards: [], events: [], hallOfFame: [], records: {}, ...(c.history || {}) };
    c.news = Array.isArray(c.news) ? c.news : [];
    c.events = Array.isArray(c.events) ? c.events : [];
    c.calendar = Array.isArray(c.calendar) ? c.calendar : [];
    c.league.retired = Array.isArray(c.league.retired) ? c.league.retired : [];
    c.ids = c.ids || {};
    c.user = c.user || {};
    c.user.items = { coach: 0, physio: 0, travel: 0, shades: 0, agent: 0, ...(c.user.items || {}) };
    c.user.sponsors = Array.isArray(c.user.sponsors) ? c.user.sponsors : [];
    c.user.sponsorOffers = Array.isArray(c.user.sponsorOffers) ? c.user.sponsorOffers : [];
    c.user.training = { focus: 'balanced', workload: 'normal', ...(c.user.training || {}) };
    c.user.income = c.user.income || { season: 0, career: 0 };
    c.user.expenses = c.user.expenses || { season: 0, career: 0 };
    if (!Number.isFinite(c.user.cash)) c.user.cash = 0;
    if (c.event === undefined) c.event = null;
    if (c.pendingMatch === undefined) c.pendingMatch = null;
    if (c.lastResult === undefined) c.lastResult = null;
    for (const [id, p] of Object.entries(c.league.players)) {
      if (!p || typeof p !== 'object' || !p.ratings) { delete c.league.players[id]; continue; }
      p.stats = p.stats || {};
      p.stats.season = { ...emptyStats(), ...(p.stats.season || {}) };
      p.stats.career = { ...emptyStats(), ...(p.stats.career || {}) };
      p.points = Array.isArray(p.points) ? p.points : [];
      p.seasons = Array.isArray(p.seasons) ? p.seasons : [];
      p.awards = Array.isArray(p.awards) ? p.awards : [];
      p.traits = Array.isArray(p.traits) ? p.traits : [];
      if (p.pairId && !c.league.pairs[p.pairId]) p.pairId = null;
    }
    for (const [id, pr] of Object.entries(c.league.pairs)) {
      if (!pr || !c.league.players[pr.a] || !c.league.players[pr.b]) {
        if (pr) for (const pid of [pr.a, pr.b]) if (c.league.players[pid]) c.league.players[pid].pairId = null;
        delete c.league.pairs[id];
      }
    }
    if (!c.league.players[c.userPlayerId]) return null;
    try { ensureDeals(c); } catch { /* [deals] old sponsor records -> brand deals; never block a load */ }
    c.schemaVersion = current;
    return c;
  } catch { return null; }
}

/** Save-slot summary for a sand career. */
export function sandSummary(c) {
  const me = c.league.players[c.userPlayerId];
  const pr = me && c.league.pairs[me.pairId];
  const mate = pr ? c.league.players[pr.a === me.id ? pr.b : pr.a] : null;
  const surname = (n) => String(n || '').trim().split(/\s+/).pop();
  return { mode: 'sand', modeLabel: 'Sand tour', icon: '🏖️', role: 'player', name: me ? me.name : c.user?.name, teamName: mate ? `with ${surname(mate.name)}` : 'No partner',
    season: c.season, week: c.week, phaseLabel: SAND_PHASE_LABEL[c.phase] || c.phase, division: c.division, ovr: me ? sandOvr(me) : null };
}
