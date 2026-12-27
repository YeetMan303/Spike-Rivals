// Spikeline career: save slots (localStorage, in-memory fallback), schema migration, fail-soft loading.
import { SCHEMA_VERSION, PHASE_LABEL, T, P } from './state.js';
import { emptyStats } from './players.js';
import { ensureIntl } from './intl.js'; // [intl]
import { migrateSand, sandSummary } from './beach/save.js'; // [sand] sand-tour careers share the slots
import { ensureDeals } from './deals.js'; // [deals]

export const KEY = (slot) => `spikeline.career.v1.slot${slot}`;
export const SLOTS_N = 3;
const memory = new Map();
let broken = false;

function store() {
  if (broken) return null;
  try { const s = globalThis.localStorage; return s && typeof s.getItem === 'function' ? s : null; } catch { return null; }
}
function read(key) {
  const s = store();
  if (s) { try { const v = s.getItem(key); if (v !== null) return v; } catch { /* memory */ } }
  return memory.has(key) ? memory.get(key) : null;
}
function write(key, text) {
  memory.set(key, text);
  const s = store();
  if (!s) return true;
  try { s.setItem(key, text); return true; } catch { broken = true; return true; }
}
function remove(key) { memory.delete(key); const s = store(); if (s) { try { s.removeItem(key); } catch { /* ignore */ } } }

const validSlot = (n) => Number.isInteger(Number(n)) && n >= 1 && n <= SLOTS_N;

export function serialize(career) { try { ensureIntl(career); } catch { /* [intl] never block a save */ } return JSON.stringify({ schemaVersion: SCHEMA_VERSION, savedAt: Date.now(), career }); }
export function deserialize(text) {
  try { const obj = JSON.parse(text); return migrate(obj); } catch { return null; }
}

export function save(career, slot = 1) {
  if (!validSlot(slot)) return { ok: false, reason: 'Slot must be 1 to 3' };
  if (!career || typeof career !== 'object' || !career.league) return { ok: false, reason: 'Nothing to save' };
  try {
    const text = serialize(career);
    write(KEY(slot), text);
    return { ok: true, bytes: text.length };
  } catch (e) { return { ok: false, reason: 'Could not save: ' + (e && e.message || 'error') }; }
}

export function load(slot = 1) {
  if (!validSlot(slot)) return null;
  const text = read(KEY(slot));
  if (!text) return null;
  return deserialize(text);
}

export function deleteSlot(slot) { if (validSlot(slot)) remove(KEY(slot)); return { ok: true }; }

export function listSlots() {
  const out = [];
  for (let n = 1; n <= SLOTS_N; n++) {
    const text = read(KEY(n));
    if (!text) { out.push({ slot: n, empty: true, corrupt: false, summary: null }); continue; }
    let obj = null;
    try { obj = JSON.parse(text); } catch { obj = null; }
    const c = obj ? migrate(obj) : null;
    if (!c) { out.push({ slot: n, empty: false, corrupt: true, summary: null }); continue; }
    if (c.mode === 'sand') { out.push({ slot: n, empty: false, corrupt: false, summary: { ...sandSummary(c), savedAt: obj.savedAt || null } }); continue; } // [sand]
    const team = T(c, c.userTeamId);
    const me = P(c, c.userPlayerId);
    out.push({ slot: n, empty: false, corrupt: false, summary: {
      role: c.role, name: c.role === 'player' ? (me ? me.name : c.user.name) : c.user.coachName, teamName: team ? team.name : null,
      season: c.season, week: c.week, phaseLabel: PHASE_LABEL[c.phase] || c.phase, savedAt: obj.savedAt || null, division: c.division, mode: 'indoor', modeLabel: 'Indoor league', icon: '🏟️' } }); // [sand] mode, modeLabel, icon
  }
  return out;
}

// ------------------------------------------------------------------ migration
// v1 (early dev format): news lived in career.inbox, no settings, no history.records, players had no stats.playoffs
// and seasons[] lines had no 'starts'. Unknown fields are always kept.
function defaults(c) {
  c.settings = { matchLength: 'set25', difficulty: 'normal', coachLock: null, ...(c.settings || {}) };
  c.history = { champions: [], seasons: [], awards: [], records: {}, hallOfFame: [], ...(c.history || {}) };
  if (!c.history.records || typeof c.history.records !== 'object') c.history.records = {};
  c.news = Array.isArray(c.news) ? c.news : [];
  c.events = Array.isArray(c.events) ? c.events : [];
  c.fixtures = Array.isArray(c.fixtures) ? c.fixtures : [];
  c.ids = c.ids || {};
  c.user = c.user || {};
  if (c.pendingMatch === undefined) c.pendingMatch = null;
  if (c.lastResult === undefined) c.lastResult = null;
  for (const p of Object.values(c.league.players || {})) {
    p.stats = p.stats || {};
    p.stats.season = { ...emptyStats(), ...(p.stats.season || {}) };
    p.stats.career = { ...emptyStats(), ...(p.stats.career || {}) };
    p.seasons = Array.isArray(p.seasons) ? p.seasons : [];
    p.awards = Array.isArray(p.awards) ? p.awards : [];
    p.history = Array.isArray(p.history) ? p.history : [];
    p.traits = Array.isArray(p.traits) ? p.traits : [];
  }
  return c;
}

export function migrate(saveObj) {
  try {
    if (!saveObj || typeof saveObj !== 'object') return null;
    let c = saveObj.career && typeof saveObj.career === 'object' ? saveObj.career : saveObj;
    const v = Number(saveObj.schemaVersion ?? c.schemaVersion ?? 1);
    if (c && c.mode === 'sand') return migrateSand(c, v, SCHEMA_VERSION); // [sand] sand-tour career (no mode field = indoor league)
    if (!c.league || typeof c.league !== 'object' || !c.league.teams || !c.league.players || !Array.isArray(c.league.order)) return null;
    if (!['player', 'coach'].includes(c.role)) return null;
    if (!Number.isFinite(c.rng) || !Number.isFinite(c.season)) return null;
    if (v > SCHEMA_VERSION) return null;   // from a newer game version
    if (v < 2) {
      if (Array.isArray(c.inbox) && !Array.isArray(c.news)) { c.news = c.inbox; }
      delete c.inbox;
      for (const p of Object.values(c.league.players)) for (const s of (p.seasons || [])) if (s.starts === undefined) s.starts = s.matches || 0;
    }
    defaults(c);
    ensureIntl(c); // [intl] countries + international state for saves made before international play
    try { ensureDeals(c); } catch { /* [deals] old sponsor records -> brand deals (defaults); never block a load */ }
    // sanity: every team id in order exists, every roster id exists
    for (const id of c.league.order) { const t = c.league.teams[id]; if (!t || !Array.isArray(t.roster)) return null; t.roster = t.roster.filter((pid) => c.league.players[pid]); }
    c.schemaVersion = SCHEMA_VERSION;
    return c;
  } catch { return null; }
}
