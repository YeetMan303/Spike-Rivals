// Spikeline career: BRAND DEALS, one system for every career mode (indoor player, sand tour player, coach).
// Pure logic, DOM-free, Node-importable, deterministic (all randomness from the career rng).
//
// Storage (kept in the fields every older save already has, so old saves keep loading):
//   c.user.sponsors      active deals          c.user.sponsorOffers   offers on the table
//   c.user.deals         { v, fans, history[], signals{}, blacklist{}, skip{}, earned{season,career}, firstOffer, ... }
//   team.facility        coach: training-centre level (0..3) on the club, bought with deal money
// A deal: { id, brand, category, tagline, tier, tierLabel, perSeason, seasons, seasonsLeft, since, duty:{kind,every,offset,
//   energy,train,drill}, terms:[{id, kind:'stat'|'event'|'key', stat, target, money, paid, missed}], mood 0..100, skips,
//   minReputation, exclusive, blocks:[categories], signature:null|{line}, kit (coach: club kit sponsor), teamId }
//
// The loop: offers arrive (a first local deal right after you sign your first contract; then every few weeks, more
// often as your fame grows; at once when a new tier opens, on a national-team call-up and at the top a signature line),
// you sign, haggle (money / shorter / lighter duties: the brand accepts, meets you halfway, holds firm or walks) or pass;
// signed deals pay every week (sand: every stop), ask for duties that cost energy and training (coach: a drill), pay
// bonuses the moment a term is hit, cut you at the season end when a KEY term is missed, react to press, slumps and
// call-ups (mood; under 20 they walk), and offer a renewal when they end happy. One brand per category; global and
// signature gear deals are head-to-toe (no other shoe/apparel brand).
import { rnd, rint, pick, chance, clamp, r2, roundTo, nextId, P, T, ovr, rosterOf } from './state.js';
import { BRANDS, BRAND_ALIAS, BRAND_BY_NAME, DEAL_TIERS, DEAL_DUTIES, DEAL_EVENTS, AGENT_BOOST, REGULAR_WEEKS, STAT_LABEL } from './data.js';
import { addNews } from './inbox.js';
import { formatMoney } from './format.js';
import { isStarter } from './league.js';
import { rankedPairs } from './beach/model.js';
import { STOPS } from './beach/data.js';
import { eventKindFor, INTL_EVENTS } from './intldata.js';

export { BRANDS, DEAL_TIERS, DEAL_DUTIES };

const TIER_IDX = Object.fromEntries(DEAL_TIERS.map((t, i) => [t.id, i]));
const OLD_TIER = { local: 'local', regional: 'national', national: 'global', icon: 'global' };
const GEAR = ['shoes', 'apparel'];
const HELD_CAP = { player: 5, sand: 4, coach: 3 };
const MATCH_RATE = { kills: { OH: 12, OPP: 13, MB: 6.5, S: 1.5, L: 0 }, aces: { OH: 1.1, OPP: 1.3, MB: 0.8, S: 1.0, L: 0.2 }, blocks: { OH: 1.0, OPP: 1.6, MB: 2.6, S: 0.6, L: 0 }, digs: { OH: 6, OPP: 3.5, MB: 1.5, S: 5, L: 9.5 }, assists: { S: 34, OH: 0.5, OPP: 0.3, MB: 0.3, L: 2 } };
// sand tour: season targets per tier (local, national, global, signature)
const SAND_STAT = { medals: { label: 'podium finishes', per: [2, 3, 5, 6] }, aces: { label: 'aces', per: [18, 28, 40, 50] }, blocks: { label: 'blocks', per: [22, 38, 55, 70] },
  digs: { label: 'digs', per: [55, 85, 120, 150] }, wins: { label: 'match wins', per: [14, 22, 30, 36] } };
// coach money per season [local, national, global, signature]: club kit sponsor, personal endorsement (into the club fund)
const COACH_PAY = { kit: [[110000, 190000], [240000, 420000], [480000, 720000], [480000, 720000]], personal: [[25000, 45000], [60000, 110000], [130000, 220000], [260000, 400000]] };
const SAND_SCALE = 0.27;
export const FACILITY = [
  { level: 0, label: 'Basic gym', boost: 0 },
  { level: 1, label: 'Modern training centre', price: 300000, boost: 0.05 },
  { level: 2, label: 'High-performance centre', price: 700000, boost: 0.1 },
  { level: 3, label: 'Elite performance campus', price: 1400000, boost: 0.15 },
];

const modeOf = (c) => (c.mode === 'sand' ? 'sand' : c.role === 'coach' ? 'coach' : 'player');
const me = (c) => (c.userPlayerId && c.league.players[c.userPlayerId]) || null;
const period = (c) => (modeOf(c) === 'sand' ? STOPS : REGULAR_WEEKS);
const now = (c) => c.season * 100 + (c.week || 0);
/** The week whose duties are on the table: indoor the current week; sand the stop being played, or the next one between stops. */
const dutyWeek = (c) => (c.mode === 'sand' ? (c.event ? c.week : (c.week || 0) + 1) : (c.week || 0));
const kfmt = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1000 ? `${(n / 1000).toFixed(n >= 1e5 ? 0 : 1)}K` : String(Math.round(n)));
const brandInfo = (name) => BRAND_BY_NAME[BRAND_ALIAS[name] || name] || null;
const fansTarget = (rep) => Math.round(1500 * Math.exp((rep || 0) / 13.5));

// ------------------------------------------------------------------ state, defaults, migration
/** Defaults + migration of older sponsor records. Safe to call any time (idempotent). */
export function ensureDeals(c) {
  if (!c || !c.user) return null;
  const u = c.user;
  if (c.role === 'coach' && c.mode !== 'sand') { u.sponsors = Array.isArray(u.sponsors) ? u.sponsors : []; u.sponsorOffers = Array.isArray(u.sponsorOffers) ? u.sponsorOffers : []; }
  if (!Array.isArray(u.sponsors) || !Array.isArray(u.sponsorOffers)) return null;
  let d = u.deals;
  if (!d || typeof d !== 'object') d = u.deals = {};
  if (!d.v) {
    d.v = 1;
    d.fans = Math.round(fansTarget(u.reputation || 10) * (u.sponsors.length ? 1 : 0.8));
    d.firstOffer = u.sponsors.length > 0 || u.sponsorOffers.length > 0 || c.season > 1 || (c.week || 0) > 3;
  }
  d.history = Array.isArray(d.history) ? d.history : [];
  d.signals = d.signals && typeof d.signals === 'object' ? d.signals : {};
  d.blacklist = d.blacklist && typeof d.blacklist === 'object' ? d.blacklist : {};
  d.skip = d.skip && typeof d.skip === 'object' ? d.skip : {};
  d.earned = { season: 0, career: 0, ...(d.earned || {}) };
  if (!Number.isFinite(d.fans)) d.fans = 2000;
  for (const s of u.sponsors) migrateDeal(c, s, true);
  for (const o of u.sponsorOffers) migrateDeal(c, o, false);
  return d;
}

/** Old record shape -> new (default fields). Old deals keep their money and bonus; they get no duties (grandfathered). */
function migrateDeal(c, s, active) {
  if (BRAND_ALIAS[s.brand]) s.brand = BRAND_ALIAS[s.brand];
  if (!TIER_IDX[s.tier] && TIER_IDX[s.tier] !== 0) s.tier = OLD_TIER[s.tier] || 'local';
  s.tierLabel = DEAL_TIERS[TIER_IDX[s.tier]].label;
  if (!Array.isArray(s.terms)) {
    s.terms = [];
    if (s.bonus && s.bonus.stat) s.terms.push({ id: 't1', kind: s.bonus.stat === 'top10' ? 'event' : 'stat', stat: s.bonus.stat, target: s.bonus.target, money: s.bonus.money || 0, paid: false, missed: false });
  }
  if (!s.duty || typeof s.duty !== 'object') s.duty = { kind: 'none', every: 0, offset: 0, energy: 0, train: 0, drill: 0 };
  if (!Number.isFinite(s.mood)) s.mood = 62;
  if (!Number.isFinite(s.skips)) s.skips = 0;
  if (!Array.isArray(s.blocks)) s.blocks = [];
  if (s.signature === undefined) s.signature = null;
  if (s.exclusive === undefined) s.exclusive = true;
  if (!Number.isFinite(s.minReputation)) s.minReputation = 0;
  if (!Number.isFinite(s.seasons)) s.seasons = 1;
  if (active) { if (!Number.isFinite(s.seasonsLeft)) s.seasonsLeft = s.seasons; if (!Number.isFinite(s.since)) s.since = c.season; delete s.expires; delete s.until; }
  else { if (!Number.isFinite(s.until)) s.until = Number.isFinite(s.expires) ? (s.season || c.season) * 100 + s.expires : now(c) + 3; s.haggle = s.haggle || { rounds: 0, patience: 0.5 }; s.kind = s.kind || 'new'; }
  syncBonus(s);
  return s;
}
/** Keep the old `bonus` field (first stat/event term) for older screens. */
function syncBonus(s) {
  const t = s.terms.find((x) => x.kind !== 'key');
  s.bonus = t ? { stat: t.stat, target: t.target, money: t.money } : { stat: 'wins', target: 0, money: 0 };
}

// ------------------------------------------------------------------ fame: tiers and what opens them
function worldRank(c) {
  const m = modeOf(c);
  if (m === 'sand') { const p = me(c); if (!p || !p.pairId) return null; const r = rankedPairs(c).find((x) => x.pair.id === p.pairId); return r ? r.rank : null; }
  if (m === 'player') { const r = c.intl?.rank?.prev?.[c.userPlayerId]; return Number.isFinite(r) ? r : null; }
  return null;
}
function fameFacts(c) {
  const m = modeOf(c), u = c.user, d = u.deals || {};
  if (m === 'coach') {
    const t = T(c, c.userTeamId);
    return { m, fanbase: t ? Math.round(t.fanbase) : 0, board: Math.round(u.board || 0), titles: u.titles || 0, coy: d.signals?.coy || 0 };
  }
  const p = me(c);
  return { m, rep: Math.round(u.reputation || 0), fans: Math.round(d.fans || 0), ovr: p ? (m === 'sand' ? (p.ovr || ovr(p)) : ovr(p)) : 0, rank: worldRank(c),
    callups: d.signals?.callups || 0, awards: p ? p.awards.filter((a) => a.award !== 'Champion').length : 0, titles: p && m === 'sand' ? (p.stats.career.titles || 0) + (p.stats.season.titles || 0) : 0 };
}
/** Each tier with its open state and the goals that open it (shown on the Deals screen). */
export function tierLadder(c) {
  const f = fameFacts(c);
  const g = (text, done) => ({ text, done: !!done });
  let rows;
  if (f.m === 'coach') {
    rows = [
      { any: [g('Any club', true)] },
      { any: [g('Fanbase 60', f.fanbase >= 60), g('Board confidence 65', f.board >= 65), g('Win a title', f.titles >= 1)] },
      { any: [g('Fanbase 72', f.fanbase >= 72), g('Win a title', f.titles >= 1)] },
      { all: [g('Win 2 titles', f.titles >= 2), g('Coach of the Year or fanbase 85', f.coy >= 1 || f.fanbase >= 85)] },
    ];
  } else if (f.m === 'sand') {
    rows = [
      { any: [g('Any athlete', true)] },
      { any: [g('Reputation 35', f.rep >= 35), g('20K followers', f.fans >= 20000), g('World top 30', f.rank && f.rank <= 30)] },
      { any: [g('Reputation 60', f.rep >= 60), g('100K followers', f.fans >= 100000), g('World top 10', f.rank && f.rank <= 10)] },
      { all: [g('Reputation 80 or 350K followers', f.rep >= 80 || f.fans >= 350000), g('A tour title, medal or award', f.titles >= 1 || f.awards >= 1)] },
    ];
  } else {
    rows = [
      { any: [g('Any pro', true)] },
      { any: [g('Reputation 38', f.rep >= 38), g('25K followers', f.fans >= 25000), g('OVR 68', f.ovr >= 68)] },
      { any: [g('Reputation 62', f.rep >= 62), g('120K followers', f.fans >= 120000), g('World top 10 or a national-team call-up', (f.rank && f.rank <= 10) || f.callups >= 1)] },
      { all: [g('Reputation 80 or 400K followers', f.rep >= 80 || f.fans >= 400000), g('An award or a national-team call-up', f.awards >= 1 || f.callups >= 1)] },
    ];
  }
  return rows.map((r, i) => {
    const goals = r.any || r.all;
    const open = r.any ? goals.some((x) => x.done) : goals.every((x) => x.done);
    return { id: DEAL_TIERS[i].id, label: DEAL_TIERS[i].label, icon: DEAL_TIERS[i].icon, open, need: r.any ? 'any' : 'all', goals };
  });
}
export function openTier(c) { const l = tierLadder(c); let i = 0; for (let k = 0; k < l.length; k++) if (l[k].open) i = k; return i; }
function slotsMax(c) {
  const m = modeOf(c);
  if (m === 'coach') return 3;
  const t = openTier(c);
  return m === 'sand' ? (t >= 2 ? 4 : 3) : DEAL_TIERS[t].slots;
}

// ------------------------------------------------------------------ term helpers
function seasonWins(c, teamId) { return c.fixtures.filter((f) => f.stage === 'regular' && f.played && f.result.winnerId === teamId).length; }
function seasonGames(c) { return c.fixtures.filter((f) => f.stage === 'regular' && (f.home === c.userTeamId || f.away === c.userTeamId)).length || REGULAR_WEEKS; }
function playoffRound(c, teamId) {
  const po = c.playoffs;
  if (!po || !teamId) return 0;
  if (po.championId === teamId) return 4;
  if (po.runnerUpId === teamId || (po.round === 'final' && po.series?.some((s) => s.round === 'sf' && s.winnerId === teamId))) return 3;
  if (po.series?.some((s) => s.round === 'sf' && (s.high === teamId || s.low === teamId))) return 2;
  if (po.series?.some((s) => s.round === 'qf' && (s.high === teamId || s.low === teamId))) return 1;
  return 0;
}
const termLabel = (c, t) => {
  const m = modeOf(c);
  if (t.kind === 'key') {
    if (t.stat === 'starts') return `Start ${t.target} matches`;
    if (t.stat === 'rep') return `Keep your reputation at ${t.target}+`;
    if (t.stat === 'events') return `Play ${t.target} tour stops`;
    if (t.stat === 'wins') return `Win ${t.target} regular-season matches`;
    if (t.stat === 'board') return `Keep board confidence at ${t.target}+`;
  }
  if (t.kind === 'event') return ({ national: 'Make the national team', final: 'Reach the Championship Final', title: m === 'sand' ? 'Win a tour stop' : 'Win the title', award: 'Win a season award',
    top10: 'Finish the season in the world top 10', finals: 'Qualify for the Tour Finals', playoffs: 'Make the playoffs', coy: 'Coach of the Year', medal: 'Win a national-team medal' }[t.stat] || t.stat);
  if (m === 'sand') return `${t.target} ${SAND_STAT[t.stat]?.label || t.stat}`;
  if (m === 'coach' || t.stat === 'wins') return `${t.target} team wins`;
  return `${t.target} ${({ matches: 'matches played', starts: 'starts' })[t.stat] || STAT_LABEL[t.stat] || t.stat}`;
};
/** Where a term stands now: { have, target, done, text }. */
function termNow(c, t) {
  const m = modeOf(c), p = me(c), u = c.user;
  let have = 0;
  if (t.kind === 'event') {
    const sig = u.deals?.signals || {};
    if (t.stat === 'national') have = sig.callupSeason === c.season ? 1 : 0;
    else if (t.stat === 'medal') have = sig.medalSeason === c.season ? 1 : 0;
    else if (t.stat === 'final') have = playoffRound(c, c.userTeamId) >= 3 ? 1 : 0;
    else if (t.stat === 'title') have = m === 'sand' ? ((p?.stats.season.titles || 0) > 0 ? 1 : 0) : playoffRound(c, c.userTeamId) >= 4 ? 1 : 0;
    else if (t.stat === 'playoffs') have = playoffRound(c, c.userTeamId) >= 1 ? 1 : 0;
    else if (t.stat === 'award') have = p && p.awards.some((a) => a.season === c.season && a.award !== 'Champion' && !a.intl) ? 1 : 0;
    else if (t.stat === 'coy') have = sig.coySeason === c.season ? 1 : 0;
    else if (t.stat === 'top10') { const r = worldRank(c); have = r && r <= 10 ? 1 : 0; }
    else if (t.stat === 'finals') { const r = p && p.pairId ? rankedPairs(c, 'race').find((x) => x.pair.id === p.pairId) : null; have = r && r.rank <= 8 ? 1 : 0; }
    return { have, target: 1, done: have >= 1, text: have ? 'Done ✓' : 'Not yet' };
  }
  if (t.stat === 'rep') have = Math.round(u.reputation || 0);
  else if (t.stat === 'board') have = Math.round(u.board || 0);
  else if (t.stat === 'wins') have = m === 'sand' ? (p?.stats.season.wins || 0) : seasonWins(c, c.userTeamId);
  else if (t.stat === 'starts') have = p ? p.stats.season.starts || 0 : 0;
  else if (t.stat === 'events') have = p ? p.stats.season.events || 0 : 0;
  else have = p ? p.stats.season[t.stat] || 0 : 0;
  return { have, target: t.target, done: have >= t.target, text: `${have}/${t.target}` };
}

function statRate(c, p, stat) {
  const s = p.stats.season;
  if ((s.starts || 0) >= 5) return s[stat] / Math.max(1, s.matches);
  return (MATCH_RATE[stat]?.[p.pos] || 0) * (0.75 + (ovr(p) - 55) / 60);
}
function makeTerms(c, tierIdx, kind, fresh = false) {
  const m = modeOf(c), p = me(c), terms = [];
  const base = (v) => (fresh ? 0 : v || 0); // fresh: terms for a whole new season (this season's numbers do not count)
  const pay = (share) => share;
  const left = c.phase === 'regular' || c.phase === 'tour' ? Math.max(0.3, 1 - (c.week || 0) / period(c)) : 1;
  if (m === 'coach') {
    const t = T(c, c.userTeamId);
    const exp = c.seasonInfo?.expected?.[c.userTeamId] ?? 11;
    const done = base(seasonWins(c, c.userTeamId));
    terms.push({ kind: 'stat', stat: 'wins', target: Math.max(done + 2, Math.round(done + (exp + 1) * left)), share: pay(0.3) });
    if (tierIdx >= 1) terms.push({ kind: 'event', stat: pick(c, tierIdx >= 2 ? ['final', 'title', 'coy'] : ['playoffs', 'final']), share: 0.35 });
    if (kind === 'kit') terms.push({ kind: 'key', stat: 'wins', target: Math.max(done + 1, Math.round(done + Math.max(5, exp - 3) * left)) });
    else if (tierIdx >= 1) terms.push({ kind: 'key', stat: 'board', target: 35 });
    void t;
    return terms;
  }
  if (m === 'sand') {
    const st = pick(c, Object.keys(SAND_STAT));
    terms.push({ kind: 'stat', stat: st, target: Math.max(1, Math.round(SAND_STAT[st].per[tierIdx] * left)), share: 0.4 });
    if (tierIdx >= 1) terms.push({ kind: 'event', stat: pick(c, tierIdx >= 2 ? ['top10', 'finals', 'title'] : ['finals', 'title']), share: 0.35 });
    if (tierIdx >= 1) terms.push({ kind: 'key', stat: pick(c, ['events', 'rep']), target: 0 });
    const key = terms.find((x) => x.kind === 'key');
    if (key) key.target = key.stat === 'events' ? Math.max(2, Math.round(8 * left)) : Math.max(5, DEAL_TIERS[tierIdx].id === 'national' ? 30 : 52);
    return terms;
  }
  // indoor player
  const opts = Object.keys(MATCH_RATE).filter((k) => (MATCH_RATE[k][p.pos] || 0) >= 0.8);
  const stat = chance(c, 0.15) ? 'wins' : pick(c, opts);
  const games = seasonGames(c);
  const weeksLeft = Math.max(6, REGULAR_WEEKS - Math.max(0, c.phase === 'regular' ? c.week : 0));
  const target = stat === 'wins' ? Math.max(base(seasonWins(c, c.userTeamId)) + 3, Math.round((11 + rint(c, 0, 4)) * left))
    : Math.max(3, Math.round(statRate(c, p, stat) * weeksLeft * (0.92 + rnd(c) * 0.25) + base(p.stats.season[stat])));
  terms.push({ kind: 'stat', stat, target, share: 0.25 });
  if (tierIdx >= 1) {
    const evs = ['final', 'award'];
    if (eventKindFor(c.season)) evs.push('national', 'national');
    if (tierIdx >= 2) evs.push('title');
    terms.push({ kind: 'event', stat: pick(c, evs), share: 0.25 });
    const starts = Math.max(3, Math.round(games * left * (tierIdx >= 2 ? 0.6 : 0.45)) + base(p.stats.season.starts));
    terms.push(tierIdx < 3 && chance(c, 0.6) ? { kind: 'key', stat: 'starts', target: starts } : { kind: 'key', stat: 'rep', target: tierIdx >= 3 ? 65 : tierIdx >= 2 ? 52 : 30 }); // a signature line only asks you to stay a big name
  }
  return terms;
}
function finishTerms(c, terms, perSeason) {
  return terms.map((t, i) => {
    const out = { id: 't' + (i + 1), kind: t.kind, stat: t.stat, target: t.target ?? 1, money: t.kind === 'key' ? 0 : roundTo(perSeason * (t.share || 0.3) * (0.85 + rnd(c) * 0.3), 500), paid: false, missed: false };
    return out;
  });
}

// ------------------------------------------------------------------ offers
function brandPool(c, opts = {}) {
  const u = c.user, m = modeOf(c), d = u.deals;
  const held = new Set(u.sponsors.map((s) => s.brand).concat(u.sponsorOffers.map((s) => s.brand)));
  return BRANDS.filter((b) => {
    if (held.has(b.brand)) return false;
    if ((d.blacklist[b.brand] || 0) > c.season) return false;
    const coachOnly = (b.roles || []).includes('coach');
    if (m === 'coach') { if (opts.kit) return !coachOnly && !GEAR.includes(b.category); return coachOnly; }
    if (coachOnly) return false;
    if (m === 'sand' && b.category === 'shoes') return false; // barefoot on the sand
    if (opts.category && b.category !== opts.category) return false;
    if (opts.noGear && GEAR.includes(b.category)) return false;
    return true;
  });
}
function payFor(c, tierIdx, kit) {
  const m = modeOf(c), u = c.user;
  if (m === 'coach') { const r = COACH_PAY[kit ? 'kit' : 'personal'][tierIdx]; return roundTo(r[0] + rnd(c) * (r[1] - r[0]), 5000); }
  const t = DEAL_TIERS[tierIdx];
  const agent = m === 'sand' ? 1 + (u.items?.agent || 0) * 0.08 : 1 + (AGENT_BOOST[u.items?.agent || 0] || 0);
  const scale = m === 'sand' ? SAND_SCALE : 1;
  return roundTo((t.pay[0] + rnd(c) * (t.pay[1] - t.pay[0])) * agent * scale, 500);
}
function dutyFor(c, tierIdx, b, kit) {
  const m = modeOf(c);
  let kind;
  if (m === 'coach') kind = kit ? 'media' : b.category === 'clinic' ? 'clinic' : 'none';
  else kind = tierIdx >= 3 ? 'campaign' : tierIdx === 2 ? pick(c, ['shoot', 'campaign']) : tierIdx === 1 ? pick(c, ['appearance', 'shoot']) : pick(c, ['post', 'appearance']);
  const D = DEAL_DUTIES[kind];
  return { kind, every: D.every, offset: D.every > 1 ? rint(c, 0, D.every - 1) : 0, energy: D.energy || 0, train: D.train || 0, drill: D.drill || 0 };
}

/**
 * Make one offer and put it on the table. opts: { tier (index), kind:'first'|'new'|'callup'|'signature'|'tier'|'renewal',
 * brand (name), kit (coach: club kit sponsor), note }. Returns the offer or null.
 */
export function makeOffer(c, opts = {}) {
  const u = c.user, m = modeOf(c);
  const d = ensureDeals(c);
  if (!d) return null;
  if (u.sponsorOffers.length >= 4 && opts.kind !== 'renewal') return null;
  let tierIdx = Number.isFinite(opts.tier) ? opts.tier : openTier(c);
  if (!Number.isFinite(opts.tier) && tierIdx > 0 && chance(c, 0.35)) tierIdx--;
  tierIdx = clamp(tierIdx, 0, 3);
  if (tierIdx === 3 && opts.kind !== 'signature' && opts.kind !== 'renewal') tierIdx = 2;
  let b = opts.brand ? brandInfo(opts.brand) : null;
  const kit = m === 'coach' && (opts.kit ?? (!u.sponsors.some((s) => s.kit) && !u.sponsorOffers.some((s) => s.kit) && chance(c, 0.6)));
  if (!b) {
    let pool = brandPool(c, { kit, noGear: opts.kind === 'first' });
    if (!pool.length) return null;
    // prefer brands in a category you do not hold yet (a clash is still possible: it is a choice)
    const free = pool.filter((x) => !u.sponsors.some((s) => s.category === x.category));
    if (free.length && chance(c, 0.75)) pool = free;
    b = pick(c, pool);
  }
  const perSeason = opts.perSeason || payFor(c, tierIdx, kit);
  const seasons = opts.seasons || (tierIdx === 0 ? 1 : tierIdx === 1 ? rint(c, 1, 2) : tierIdx === 2 ? rint(c, 2, 3) : rint(c, 3, 4));
  const offSeason = !(['regular', 'playoffs', 'final', 'tour', 'finals'].includes(c.phase)) || opts.kind === 'renewal';
  const terms = finishTerms(c, offSeason ? makeTermsFull(c, { tier: DEAL_TIERS[tierIdx].id, kit }) : makeTerms(c, tierIdx, kit ? 'kit' : 'personal'), perSeason);
  const gearDeal = GEAR.includes(b.category);
  const sig = opts.kind === 'signature';
  const surname = (me(c)?.name || u.name || 'Pro').split(' ').slice(-1)[0].toUpperCase();
  const offer = {
    id: nextId(c, 's'), brand: b.brand, category: b.category, tagline: b.tagline, tier: DEAL_TIERS[tierIdx].id, tierLabel: DEAL_TIERS[tierIdx].label,
    perSeason, seasons, minReputation: 0, exclusive: true, // fame gates the offers (tierLadder), not the signature
    blocks: gearDeal && tierIdx >= 2 ? GEAR.filter((x) => x !== b.category) : [],
    duty: dutyFor(c, tierIdx, b, kit), terms, mood: 62, skips: 0,
    signature: sig ? { line: `${surname} ${1 + (d.signatureLines || 0)}`, royalty: m === 'sand' ? 1.2 : 4 } : null,
    kit: !!kit, teamId: kit ? c.userTeamId : null,
    kind: opts.kind || 'new', note: opts.note || '', season: c.season, until: opts.until || now(c) + (opts.kind === 'first' ? 6 : 3),
    haggle: { rounds: 0, patience: 0.35 + rnd(c) * 0.4 },
  };
  syncBonus(offer);
  u.sponsorOffers.push(offer);
  d.offersMade = (d.offersMade || 0) + 1;
  d.lastOfferAt = now(c);
  const what = sig ? `a SIGNATURE LINE: the ${offer.signature.line}` : `a ${offer.tierLabel.toLowerCase()} deal`;
  const lead = opts.kind === 'first' ? 'Your first brand deal! ' : opts.kind === 'callup' ? 'Call-up effect: ' : opts.kind === 'renewal' ? '' : '';
  addNews(c, 'sponsor', opts.kind === 'renewal' ? `${b.brand} want to renew: ${formatMoney(perSeason)} a season for ${seasons} more.`
    : `${lead}${b.brand} offer you ${m === 'coach' ? (kit ? 'a club kit deal' : 'an endorsement') : what}: ${formatMoney(perSeason)} a season.`, 'good', [], { user: true });
  return offer;
}

/** The guaranteed first offer: right after a new player signs a first team (season 1), or a coach takes a club. */
export function afterSign(c) {
  const d = ensureDeals(c);
  if (!d || d.firstOffer) return null;
  if (modeOf(c) !== 'sand' && !c.userTeamId) return null;
  d.firstOffer = true;
  const o = makeOffer(c, { tier: 0, kind: 'first', kit: modeOf(c) === 'coach' ? true : undefined, seasons: 1 });
  return o;
}

function expireOffers(c) {
  const u = c.user, t = now(c);
  const gone = u.sponsorOffers.filter((o) => o.until < t);
  u.sponsorOffers = u.sponsorOffers.filter((o) => o.until >= t);
  for (const o of gone) if (o.kind === 'renewal') addNews(c, 'sponsor', `The ${o.brand} renewal offer has lapsed.`, 'info', [], { user: true });
}

/** Weekly chance of a new offer (higher with fame and a better agent). */
function offerChance(c) {
  const m = modeOf(c), u = c.user, d = u.deals;
  const t = openTier(c);
  const agent = u.items?.agent || 0;
  const gap = now(c) - (d.lastOfferAt || 0);
  let p = m === 'sand' ? 0.32 + t * 0.08 + agent * 0.08 : m === 'coach' ? 0.12 + t * 0.05 : 0.17 + t * 0.06 + agent * 0.04;
  if (gap >= 5 && gap < 100) p += 0.15;           // never a long dry spell in-season
  return clamp(p, 0, 0.7);
}

// ------------------------------------------------------------------ the views
function dutyText(s) {
  const D = DEAL_DUTIES[s.duty.kind] || DEAL_DUTIES.none;
  if (!s.duty.every) return 'No duties';
  const often = s.duty.every === 1 ? 'every week' : `every ${s.duty.every} ${s.mode === 'sand' ? 'stops' : 'weeks'}`;
  const cost = [s.duty.energy ? `-${s.duty.energy} energy` : '', s.duty.train ? `-${Math.round(s.duty.train * 100)}% training that week` : '', s.duty.drill ? `-${s.duty.drill} drill that week` : ''].filter(Boolean).join(', ');
  return `${D.icon} ${D.label} ${often}${cost ? ` (${cost})` : ''}`;
}
const moodLabel = (v) => (v >= 75 ? 'Thrilled' : v >= 55 ? 'Happy' : v >= 35 ? 'Uneasy' : 'Fed up');
function termView(c, s, t, active) {
  const st = active ? termNow(c, t) : null;
  const money = t.money ? ` +${formatMoney(t.money)}` : '';
  const icon = t.kind === 'key' ? '🔑' : t.kind === 'event' ? '⭐' : '🎯';
  const tail = t.kind === 'key' ? ' or the deal is cut' : '';
  return { id: t.id, kind: t.kind, icon, stat: t.stat, target: t.target, money: t.money, paid: !!t.paid, missed: !!t.missed,
    text: `${icon} ${termLabel(c, t)}${t.kind === 'key' ? '' : ':'}${money}${tail}`, label: termLabel(c, t),
    have: st ? st.have : null, progress: st ? st.text : null, frac: st ? clamp(st.have / Math.max(1, st.target), 0, 1) : 0, done: st ? st.done : false };
}
function clashOf(c, o) {
  const u = c.user;
  const same = u.sponsors.find((x) => x.category === o.category && x.id !== o.id);
  if (same) return `You already rep ${same.brand} (${o.category}). One ${o.category} brand at a time: drop it to sign.`;
  const blockMe = u.sponsors.find((x) => (x.blocks || []).includes(o.category));
  if (blockMe) return `${blockMe.brand}'s ${blockMe.tierLabel.toLowerCase()} deal is head-to-toe: no other ${o.category} brand.`;
  const iBlock = (o.blocks || []).map((cat) => u.sponsors.find((x) => x.category === cat)).find(Boolean);
  if (iBlock) return `This deal is head-to-toe: you would have to drop ${iBlock.brand} (${iBlock.category}).`;
  if (o.kit && u.sponsors.some((x) => x.kit)) return 'The club already has a kit sponsor.';
  return null;
}
function dealView(c, s, active) {
  const b = brandInfo(s.brand) || { colors: { main: '#3B2A7A', text: '#FFF4E0', accent: '#FFD23F' }, mark: 'star', word: s.brand.toUpperCase() };
  const m = modeOf(c);
  const terms = (s.terms || []).map((t) => termView(c, s, t, active));
  const v = {
    id: s.id, brand: s.brand, word: b.word, colors: { ...b.colors }, mark: b.mark, category: s.category, tagline: s.tagline, tier: s.tier, tierLabel: s.tierLabel,
    tierIcon: DEAL_TIERS[TIER_IDX[s.tier]]?.icon || '', perSeason: s.perSeason, perSeasonLabel: formatMoney(s.perSeason),
    perStopLabel: m === 'sand' ? formatMoney(s.perSeason / STOPS) : null, perWeekLabel: m !== 'sand' ? formatMoney(s.perSeason / REGULAR_WEEKS) : null,
    seasons: active ? s.seasonsLeft : s.seasons, seasonsLeft: active ? s.seasonsLeft : undefined, terms,
    duty: { ...s.duty, text: dutyText({ ...s, mode: m }) }, dutyText: dutyText({ ...s, mode: m }),
    mood: Math.round(s.mood ?? 60), moodLabel: moodLabel(s.mood ?? 60), signature: s.signature ? { ...s.signature } : null, kit: !!s.kit,
    exclusive: !!s.exclusive, minReputation: s.minReputation, blocks: [...(s.blocks || [])],
    bonus: (() => { const t = terms.find((x) => x.kind !== 'key'); return t ? { stat: t.stat, target: t.target, money: t.money, text: t.text.replace(/^\S+\s/, '') } : { text: '' }; })(),
  };
  if (active) {
    const t0 = terms.find((x) => x.kind === 'stat');
    v.progress = t0 ? `${t0.progress} ${m === 'sand' ? SAND_STAT[t0.stat]?.label || t0.stat : STAT_LABEL[t0.stat] || t0.stat}` : null;
    v.royaltyLabel = s.signature ? formatMoney(s.royaltySeason || 0) : null;
    v.earnedLabel = formatMoney(s.earned || 0);
  } else {
    v.conflict = clashOf(c, s);
    v.kind = s.kind; v.note = s.note || '';
    v.canHaggle = (s.haggle?.rounds || 0) < 2 && s.kind !== 'first';
    v.final = (s.haggle?.rounds || 0) >= 2;
    v.expiresIn = Math.max(0, s.until - now(c));
  }
  return v;
}
export function getOffers(c) { if (!ensureDeals(c)) return []; return c.user.sponsorOffers.map((o) => dealView(c, o, false)); }
export function getActive(c) { if (!ensureDeals(c)) return []; return c.user.sponsors.map((s) => dealView(c, s, true)); }

/** Duties due this week (sand: before the next stop): [{ dealId, brand, kind, label, icon, energy, train, drill, skip }]. */
export function dutiesDue(c, week) {
  if (!ensureDeals(c)) return [];
  const wk = Number.isFinite(week) ? week : dutyWeek(c), d = c.user.deals;
  return c.user.sponsors.filter((s) => s.duty && s.duty.every > 0 && (wk + s.duty.offset) % s.duty.every === 0).map((s) => {
    const D = DEAL_DUTIES[s.duty.kind] || DEAL_DUTIES.none;
    return { dealId: s.id, brand: s.brand, kind: s.duty.kind, label: D.label, icon: D.icon, energy: s.duty.energy, train: s.duty.train, drill: s.duty.drill, skip: !!d.skip[s.id] };
  });
}
/** Training multiplier for this week (photo shoots and campaign days eat practice time). */
export function trainMult(c, week) {
  if (!c.user?.deals || !Array.isArray(c.user.sponsors)) return 1;
  let m = 1;
  for (const x of dutiesDue(c, week)) if (!x.skip && x.train) m *= 1 - x.train;
  return Math.max(0.4, m);
}

/** Everything the Deals screen shows. */
export function getDealsView(c) {
  const d = ensureDeals(c);
  if (!d) return null;
  const m = modeOf(c);
  const ladder = tierLadder(c);
  const cur = openTier(c);
  const next = ladder.find((x, i) => i > cur && !x.open) || null;
  const offers = getOffers(c), deals = getActive(c), duties = dutiesDue(c);
  const t = m === 'coach' ? T(c, c.userTeamId) : null;
  const facts = fameFacts(c);
  const energyCost = duties.filter((x) => !x.skip).reduce((s, x) => s + x.energy, 0);
  const inSeason = m === 'sand' ? ['tour', 'preseason'].includes(c.phase) : ['regular', 'playoffs', 'final', 'preseason'].includes(c.phase);
  const hint = !inSeason ? 'Brands make their moves when the season starts. Renewals wait for you here.'
    : m === 'coach' ? 'Win and grow the fanbase: bigger partners call. Every coach deal pays into the club budget.'
      : offers.length ? 'Sign, haggle or pass. Offers expire in a few weeks.' : 'Brands check in every few weeks; a better agent and a bigger name bring more.';
  return {
    mode: m, fans: m === 'coach' ? (t ? Math.round(t.fanbase) : 0) : Math.round(d.fans), fansLabel: m === 'coach' ? `Fanbase ${t ? Math.round(t.fanbase) : 0}/100` : `${kfmt(d.fans)} followers`,
    tier: DEAL_TIERS[cur].id, tierLabel: DEAL_TIERS[cur].label, tierIcon: DEAL_TIERS[cur].icon, ladder, next: next ? { ...next } : null,
    slots: { used: slotsUsed(c), max: slotsMax(c) }, offers, deals, duties, energyCost,
    trainCut: Math.round((1 - trainMult(c)) * 100), hint, facts,
    history: d.history.slice(-8).reverse().map((h) => ({ ...h })),
    earnedSeason: d.earned.season, earnedSeasonLabel: formatMoney(d.earned.season), earnedCareer: d.earned.career, earnedCareerLabel: formatMoney(d.earned.career),
    facility: m === 'coach' && t ? facilityView(t) : null,
  };
}
function facilityView(t) {
  const lv = t.facility || 0, nx = FACILITY[lv + 1];
  return { level: lv, label: FACILITY[lv].label, boost: FACILITY[lv].boost, next: nx ? { level: nx.level, label: nx.label, price: nx.price, priceLabel: formatMoney(nx.price), boost: nx.boost } : null, cash: t.cash, cashLabel: formatMoney(t.cash) };
}

// ------------------------------------------------------------------ actions
const slotsUsed = (c) => c.user.sponsors.filter((s) => !s.signature).length; // your own signature line takes no slot
function capHeld(c, o) { return !(o && o.signature) && slotsUsed(c) >= slotsMax(c); }
export function signDeal(c, offerId) {
  if (!ensureDeals(c)) return { ok: false, reason: 'No deals in this career' };
  const u = c.user;
  const o = u.sponsorOffers.find((x) => x.id === offerId);
  if (!o) return { ok: false, reason: 'That offer expired' };
  const clash = clashOf(c, o);
  if (clash) return { ok: false, reason: clash };
  if (capHeld(c, o)) return { ok: false, reason: `${slotsMax(c)} deals is your limit right now. Drop one first${modeOf(c) === 'player' ? ' (bigger names get more slots)' : ''}.` };
  u.sponsorOffers = u.sponsorOffers.filter((x) => x !== o);
  const s = { ...o, seasonsLeft: o.seasons, since: c.season, earned: 0, royaltySeason: 0 };
  delete s.until; delete s.haggle; delete s.expires; delete s.note;
  if (s.signature) u.deals.signatureLines = (u.deals.signatureLines || 0) + 1;
  u.sponsors.push(s);
  const msg = s.signature ? `You launch the ${s.signature.line} with ${o.brand}! ${formatMoney(o.perSeason)} a season plus royalties.` : `You signed with ${o.brand}: ${formatMoney(o.perSeason)} a season.`;
  addNews(c, 'sponsor', msg, 'good', [], { user: true });
  return { ok: true, text: msg };
}
export function declineDeal(c, offerId) {
  if (!ensureDeals(c)) return { ok: false, reason: 'No deals in this career' };
  const o = c.user.sponsorOffers.find((x) => x.id === offerId);
  if (!o) return { ok: false, reason: 'That offer is gone' };
  c.user.sponsorOffers = c.user.sponsorOffers.filter((x) => x !== o);
  return { ok: true, text: `You pass on ${o.brand}.` };
}
function endDeal(c, s, how, why, tone = 'info') {
  const d = c.user.deals;
  c.user.sponsors = c.user.sponsors.filter((x) => x !== s);
  delete d.skip[s.id];
  d.history.push({ season: c.season, week: c.week || 0, brand: s.brand, tier: s.tierLabel, how, why, earned: Math.round(s.earned || 0) });
  if (d.history.length > 24) d.history.splice(0, d.history.length - 24);
  if (how === 'cut' || how === 'walked') d.blacklist[s.brand] = c.season + 2;
  const text = how === 'cut' ? `${s.brand} cut your deal: ${why}.` : how === 'walked' ? `${s.brand} walk away: ${why}.` : how === 'dropped' ? `You ended your deal with ${s.brand}.` : `Your ${s.brand} deal has ended${why ? ': ' + why : ''}.`;
  addNews(c, 'sponsor', text, tone, [], { user: true });
  return text;
}
export function dropDeal(c, dealId) {
  if (!ensureDeals(c)) return { ok: false, reason: 'No deals in this career' };
  const s = c.user.sponsors.find((x) => x.id === dealId);
  if (!s) return { ok: false, reason: 'No such deal' };
  endDeal(c, s, 'dropped', '');
  if (modeOf(c) !== 'coach') c.user.reputation = r2(clamp((c.user.reputation || 0) - 2, 0, 100));
  return { ok: true, text: `You ended your deal with ${s.brand}.` };
}
/** Skip (true) or do (false) a duty that is due this week. Skipping upsets the brand when the week is played. */
export function setDuty(c, dealId, skip) {
  if (!ensureDeals(c)) return { ok: false, reason: 'No deals in this career' };
  const due = dutiesDue(c).find((x) => x.dealId === dealId);
  if (!due) return { ok: false, reason: 'Nothing due for that brand this week' };
  const d = c.user.deals;
  const was = !!d.skip[dealId];
  if (skip) d.skip[dealId] = true; else delete d.skip[dealId];
  if (modeOf(c) === 'coach' && due.drill && was !== !!skip) c.user.drillsUsed = Math.max(0, (c.user.drillsUsed || 0) + (skip ? -due.drill : due.drill));
  return { ok: true, skip: !!skip, text: skip ? `You will skip the ${due.brand} ${due.label.toLowerCase()} (they will not like it).` : `${due.brand} ${due.label.toLowerCase()} is on.` };
}

/**
 * Haggle an offer. ask: 'money' (+20%), 'shorter' (one season less), 'lighter' (duties half as often / lighter).
 * @returns {{ ok, outcome:'accepted'|'middle'|'firm'|'walked', text, offer? }}
 */
export function haggleDeal(c, offerId, ask) {
  if (!ensureDeals(c)) return { ok: false, reason: 'No deals in this career' };
  const u = c.user, m = modeOf(c);
  const o = u.sponsorOffers.find((x) => x.id === offerId);
  if (!o) return { ok: false, reason: 'That offer is gone' };
  if (!['money', 'shorter', 'lighter'].includes(ask)) return { ok: false, reason: 'Ask for money, a shorter deal or lighter duties' };
  if (o.kind === 'first') return { ok: false, reason: 'A first deal is take it or leave it. Prove yourself and the next one is open to talks.' };
  if (ask === 'shorter' && o.seasons <= 1) return { ok: false, reason: 'It is already a one-season deal' };
  if (ask === 'lighter' && (!o.duty.every || o.duty.kind === 'none')) return { ok: false, reason: 'This deal has no duties to lighten' };
  o.haggle = o.haggle || { rounds: 0, patience: 0.5 };
  if (o.haggle.rounds >= 2) return { ok: true, outcome: 'firm', text: `${o.brand}: "That is our final offer."`, offer: dealView(c, o, false) };
  o.haggle.rounds++;
  // leverage: how far above the tier's bar you are, your agent, the brand's patience; each round costs patience
  const ti = TIER_IDX[o.tier];
  const bar = (m === 'sand' ? [0, 35, 60, 80] : [0, 38, 62, 80])[ti];
  const above = m === 'coach' ? (openTier(c) - ti) * 0.25 : clamp(((u.reputation || 0) - bar) / 40, -0.3, 0.4) + (openTier(c) > ti ? 0.15 : 0);
  const agent = m === 'coach' ? 0 : (u.items?.agent || 0) * (m === 'sand' ? 0.1 : 0.07);
  const greed = ask === 'money' ? 0.12 : ask === 'shorter' ? 0 : 0.05;
  const lev = clamp(o.haggle.patience + above + agent - greed - (o.haggle.rounds - 1) * 0.2, 0.05, 0.9);
  // accepted ~ leverage; halfway 30%; walked 8% (first ask) / 16% (second); else they hold firm
  const pA = lev * 0.55, pM = 0.3, pW = o.haggle.rounds === 1 ? 0.08 : 0.16;
  const r = rnd(c);
  let outcome;
  if (r < pA) outcome = 'accepted';
  else if (r < pA + pM) outcome = 'middle';
  else if (r < 1 - pW) outcome = 'firm';
  else outcome = 'walked';
  if (o.kind === 'renewal' && outcome === 'walked') outcome = 'firm';
  const full = outcome === 'accepted', half = outcome === 'middle';
  let text;
  if (full || half) {
    if (ask === 'money') {
      const k = full ? 1.2 : 1.1;
      o.perSeason = roundTo(o.perSeason * k, 500);
      for (const t of o.terms) if (t.money) t.money = roundTo(t.money * k, 500);
      text = full ? `${o.brand} agree: ${formatMoney(o.perSeason)} a season.` : `${o.brand} meet you halfway: ${formatMoney(o.perSeason)} a season.`;
    } else if (ask === 'shorter') {
      o.seasons = Math.max(1, o.seasons - 1);
      if (half) o.perSeason = roundTo(o.perSeason * 0.95, 500);
      text = full ? `${o.brand} agree to ${o.seasons} season${o.seasons > 1 ? 's' : ''}.` : `${o.brand} agree to ${o.seasons} season${o.seasons > 1 ? 's' : ''}, for a little less money.`;
    } else {
      o.duty.every = o.duty.every + (full ? o.duty.every : Math.max(1, Math.round(o.duty.every / 2)));
      if (full) { o.duty.energy = Math.max(0, o.duty.energy - 1); o.duty.train = r2(o.duty.train * 0.7); }
      text = full ? `${o.brand} cut your duties: ${dutyText({ ...o, mode: m })}.` : `${o.brand} meet you halfway on duties: ${dutyText({ ...o, mode: m })}.`;
    }
    syncBonus(o);
    o.haggle.patience = r2(o.haggle.patience - 0.12);
  } else if (outcome === 'firm') {
    text = `${o.brand} will not move. The offer stands as it is.`;
    o.haggle.patience = r2(o.haggle.patience - 0.05);
  } else {
    u.sponsorOffers = u.sponsorOffers.filter((x) => x !== o);
    text = `${o.brand} walk away from the table.`;
    addNews(c, 'sponsor', `You pushed too hard: ${o.brand} pull their offer.`, 'bad', [], { user: true });
    return { ok: true, outcome, text };
  }
  return { ok: true, outcome, text, offer: dealView(c, o, false) };
}

/** Coach: upgrade the club's training centre with club cash (deal money goes into the budget). */
export function buyFacility(c) {
  if (modeOf(c) !== 'coach') return { ok: false, reason: 'Coaches build facilities' };
  const t = T(c, c.userTeamId);
  if (!t) return { ok: false, reason: 'No club' };
  const lv = t.facility || 0, nx = FACILITY[lv + 1];
  if (!nx) return { ok: false, reason: 'Already the best campus in the league' };
  if (t.cash < nx.price) return { ok: false, reason: `It costs ${formatMoney(nx.price)} (club cash ${formatMoney(t.cash)})` };
  t.cash -= nx.price; t.expensesSeason += nx.price;
  t.facility = nx.level;
  addNews(c, 'board', `The club opens its ${nx.label}: +${Math.round(nx.boost * 100)}% training gains.`, 'good', [t.id], { user: true });
  return { ok: true, text: `${nx.label} built: +${Math.round(nx.boost * 100)}% training.` };
}

// ------------------------------------------------------------------ money
function pay(c, amount, label) {
  const m = modeOf(c), u = c.user, d = u.deals;
  amount = Math.round(amount);
  if (!amount) return 0;
  if (m === 'coach') { const t = T(c, c.userTeamId); if (!t) return 0; t.cash += amount; t.revenueSeason += amount; }
  else if (m === 'sand') {
    u.cash += amount; u.income.season += amount; u.income.career += amount;
    u.ledger = u.ledger || []; u.ledger.push({ season: c.season, week: c.week, label, amount }); if (u.ledger.length > 40) u.ledger.shift();
  } else { u.cash += amount; u.seasonIncome += amount; u.careerEarnings += amount; }
  d.earned.season += amount; d.earned.career += amount;
  return amount;
}
function royalty(c, s) { return s.signature ? Math.round((c.user.deals.fans / 1000) * (s.signature.royalty || 4)) : 0; }
/** Indoor player: this week's deal money (salary-style weekly instalments + signature royalties). Records it. */
export function collectWeekly(c) {
  if (!ensureDeals(c)) return 0;
  let tot = 0;
  for (const s of c.user.sponsors) { const r = royalty(c, s); const v = Math.round(s.perSeason / REGULAR_WEEKS) + r; s.earned = (s.earned || 0) + v; s.royaltySeason = (s.royaltySeason || 0) + r; tot += v; }
  c.user.deals.earned.season += tot; c.user.deals.earned.career += tot;
  return tot;
}
/** Sand tour: deal money for one stop (gross; the caller takes the agent's cut and books it). */
export function collectStop(c) {
  if (!ensureDeals(c)) return 0;
  let tot = 0;
  for (const s of c.user.sponsors) { const r = royalty(c, s); const v = s.perSeason / STOPS + r; s.earned = (s.earned || 0) + v; s.royaltySeason = (s.royaltySeason || 0) + r; tot += v; }
  return tot;
}
/** Sand: record what collectStop paid after the agent's cut. */
export function noteEarned(c, amount) { const d = c.user.deals; if (d && amount > 0) { d.earned.season += amount; d.earned.career += amount; } }

// ------------------------------------------------------------------ weekly
function bump(s, v) { s.mood = r2(clamp((s.mood ?? 60) + v, 0, 100)); }
function checkWalk(c, why) {
  for (const s of [...c.user.sponsors]) if (s.mood < 20) endDeal(c, s, 'walked', why, 'bad');
}
/** Brand mood from press (story events). Returns the effect lines. */
export function pressFx(c, v) {
  if (!ensureDeals(c) || !c.user.sponsors.length) return [];
  const out = [];
  for (const s of c.user.sponsors) bump(s, v * (DEAL_TIERS[TIER_IDX[s.tier]]?.sense || 1));
  out.push(`${v > 0 ? '+' : '-'} brand mood`);
  const before = c.user.sponsors.map((s) => s.brand);
  checkWalk(c, 'they will not be tied to that headline');
  const gone = before.filter((b) => !c.user.sponsors.some((s) => s.brand === b));
  for (const b of gone) out.push(`${b} walked away`);
  return out;
}
export function buzzFx(c, v) { const d = ensureDeals(c); if (!d) return []; d.fans = Math.round(d.fans * (1 + v)); return [`+${Math.round(v * 100)}% followers`]; }

function payTerm(c, s, t, why) {
  t.paid = true;
  const got = pay(c, t.money, `${s.brand} bonus`);
  s.earned = (s.earned || 0) + got;
  bump(s, 8);
  addNews(c, 'sponsor', `🎯 ${s.brand} bonus! ${why}: +${formatMoney(t.money)}.`, 'good', [], { user: true });
}
function checkTerms(c, final = false) {
  for (const s of c.user.sponsors) for (const t of s.terms || []) {
    if (t.kind === 'key' || t.paid || t.missed) continue;
    const st = termNow(c, t);
    if (st.done) payTerm(c, s, t, termLabel(c, t));
    else if (final) t.missed = true;
  }
}

/** National-team signals: call-ups and medals (indoor via c.intl, sand via national awards). */
function intlSignals(c) {
  const d = c.user.deals, m = modeOf(c);
  if (m === 'coach') return;
  let called = false, medal = null;
  if (m === 'player') {
    const cut = c.intl?.cut;
    called = !!(cut && cut.season === c.season && ['picked', 'replacement'].includes(cut.userStatus));
    const md = (c.intl?.medals || []).find((x) => x.season === c.season && x.role === 'player');
    medal = md ? md.medal : null;
  } else {
    const S = c.sandIntl, p = me(c);
    called = !!(S && S.cut && S.cut.season === c.season && ['picked', 'standin', 'replacement'].includes(S.cut.userStatus));
    const md = (S?.medals || []).find((x) => x.season === c.season);
    const a = p ? p.awards.find((x) => x.season === c.season && x.intl) : null;
    medal = md ? (md.medal || md.intl || 'bronze') : a ? a.intl : null;
    if (medal) called = true;
  }
  if (called && d.signals.callupSeason !== c.season) {
    d.signals.callupSeason = c.season; d.signals.callups = (d.signals.callups || 0) + 1;
    d.fans = Math.round(d.fans * 1.1);
    for (const s of c.user.sponsors) bump(s, 10);
    addNews(c, 'sponsor', 'Your national-team call-up has the brands buzzing: +10% followers, every sponsor is thrilled.', 'good', [], { user: true });
    checkTerms(c);
    const free = slotsUsed(c) < slotsMax(c);
    if (free || c.user.sponsorOffers.length < 3) makeOffer(c, { tier: Math.max(1, Math.min(2, openTier(c))), kind: 'callup', note: 'They want a national-team face.' });
  }
  if (medal && d.signals.medalSeason !== c.season) {
    d.signals.medalSeason = c.season; d.signals.medals = (d.signals.medals || 0) + 1;
    d.fans = Math.round(d.fans * (medal === 'gold' ? 1.25 : 1.12));
    for (const s of c.user.sponsors) bump(s, medal === 'gold' ? 15 : 8);
    checkTerms(c);
  }
}

function maybeDealEvent(c, lastWon) {
  if (!c.user.sponsors.length || (c.events || []).length >= 2) return;
  const p = me(c);
  const recent = c.user.deals.recentEvents || (c.user.deals.recentEvents = []);
  const slump = p && (p.form < -0.4 || (modeOf(c) === 'player' && c.userTeamId && !isStarter(c, T(c, c.userTeamId), p.id)));
  const pool = DEAL_EVENTS.filter((e) => !recent.includes(e.id) && (e.when === 'any' ? true : e.when === 'loss' ? lastWon === false : e.when === 'win' ? lastWon === true : e.when === 'slump' ? slump : false));
  const pr = 0.07 + (slump ? 0.05 : 0);
  if (!pool.length || !chance(c, pr)) return;
  const tpl = pick(c, pool);
  if (tpl.id === 'deal-scuffle' && !chance(c, 0.35)) return;
  const brand = pick(c, c.user.sponsors).brand;
  const sand = modeOf(c) === 'sand';
  const fill = (t) => t.replace(/\{brand\}/g, brand).replace(/\{mates\}/g, sand ? 'partner' : 'teammates').replace(/\{org\}/g, sand ? 'tour' : 'league');
  c.events = c.events || [];
  c.events.push({ id: nextId(c, 'e'), tpl: tpl.id, title: tpl.title, text: fill(tpl.text), week: c.week || 0, season: c.season, targets: {},
    choices: tpl.choices.map((ch) => ({ id: ch.id, label: fill(ch.label), hint: ch.risk || fxHint(ch.fx), fx: { ...ch.fx } })) });
  recent.push(tpl.id); if (recent.length > 2) recent.shift();
}
function fxHint(fx) {
  const L = { press: 'brand mood', buzz: 'followers', rep: 'reputation', morale: 'morale', energy: 'energy', trust: 'coach trust', form: 'form' };
  return Object.entries(fx || {}).filter(([k]) => L[k]).map(([k, v]) => `${v > 0 ? '+' : '-'} ${L[k]}`).join(', ');
}

function lastResultWon(c) {
  const m = modeOf(c);
  if (m === 'sand') { const pl = c.lastEvent?.userPlace; return pl ? (pl <= 3 ? true : pl >= 9 ? false : null) : null; }
  const fs = c.fixtures.filter((f) => f.played && (f.home === c.userTeamId || f.away === c.userTeamId) && f.week === c.week);
  const f = fs[fs.length - 1];
  return f ? f.result.winnerId === c.userTeamId : null;
}

/**
 * The weekly step (indoor: every regular / playoff week; sand: after every stop). Duties, followers, brand mood,
 * bonuses, national-team buzz, new offers, press events. Coach: weekly kit/endorsement money into the club.
 */
export function weekly(c, opts = {}) {
  const d = ensureDeals(c);
  if (!d) return;
  const m = modeOf(c), u = c.user, p = me(c);
  if (m !== 'sand' && !c.userTeamId) return;
  if (m === 'player' && (u.retiredFromPlay || !p)) return;
  // club deals stay with the club when a coach moves on
  if (m === 'coach') for (const s of [...u.sponsors]) if (s.kit && s.teamId && s.teamId !== c.userTeamId) endDeal(c, s, 'ended', 'the kit deal stays with your old club');
  // duties
  for (const x of dutiesDue(c, opts.week)) {
    const s = u.sponsors.find((y) => y.id === x.dealId);
    if (!s) continue;
    if (x.skip) {
      s.skips = (s.skips || 0) + 1; bump(s, -15);
      addNews(c, 'sponsor', `You skipped the ${s.brand} ${x.label.toLowerCase()}. They are not happy (${moodLabel(s.mood).toLowerCase()}).`, 'bad', [], { user: true });
    } else {
      bump(s, 3);
      if (p && x.energy) p.energy = r2(clamp(p.energy - x.energy, 0, 100));
      d.fans = Math.round(d.fans * (1 + (DEAL_DUTIES[x.kind]?.fans || 0)));
    }
  }
  d.skip = {};
  checkWalk(c, 'you kept skipping what the deal asks');
  // followers drift toward what your reputation earns
  if (m !== 'coach') d.fans = Math.max(300, Math.round(d.fans + (fansTarget(u.reputation) - d.fans) * (m === 'sand' ? 0.08 : 0.06)));
  // brand mood: slumps and the bench hurt; winning helps
  const won = lastResultWon(c);
  const benched = m === 'player' && p && !isStarter(c, T(c, c.userTeamId), p.id);
  for (const s of u.sponsors) bump(s, (won === true ? 0.8 : won === false ? -0.6 : 0) + (benched ? -2 : 0) + (p && p.form < -0.4 ? -1.5 : 0) + ((s.mood ?? 60) < 55 ? 0.5 : 0));
  checkWalk(c, benched ? 'they want a starter, not a bench face' : 'the slump has gone on too long');
  // coach: the money comes weekly into the club during the regular season
  if (m === 'coach' && c.phase === 'regular') for (const s of u.sponsors) { const v = Math.round(s.perSeason / REGULAR_WEEKS); s.earned = (s.earned || 0) + v; pay(c, v, s.brand); }
  checkTerms(c);
  intlSignals(c);
  // offers
  expireOffers(c);
  if (!d.firstOffer && c.season === 1) afterSign(c);
  const inSeason = m === 'sand' ? c.phase === 'tour' || c.phase === 'finals' : ['regular', 'playoffs'].includes(c.phase);
  if (inSeason) {
    const t = openTier(c);
    if ((d.tierSeen ?? 0) < t) { d.tierSeen = t; if (t < 3) makeOffer(c, { tier: t, kind: 'tier', note: `${DEAL_TIERS[t].label} brands have noticed you.` }); }
    const hasSig = u.sponsors.some((s) => s.signature) || u.sponsorOffers.some((s) => s.signature);
    if (t >= 3 && !hasSig && m !== 'coach' && chance(c, 0.4)) {
      const cat = m === 'sand' ? 'apparel' : 'shoes';
      const mine = u.sponsors.find((s) => s.category === cat);
      const b = mine ? brandInfo(mine.brand) : pick(c, BRANDS.filter((x) => x.category === cat && !(d.blacklist[x.brand] > c.season)));
      if (b) makeOffer(c, { tier: 3, kind: 'signature', brand: b.brand, note: mine ? `Your ${b.brand} deal becomes your own line.` : 'Your own line, your name on it.' });
    } else if (u.sponsorOffers.length < 3 && chance(c, offerChance(c))) makeOffer(c);
    if (m !== 'coach') maybeDealEvent(c, won);
  }
  // coach: next week's media days / clinics take a drill slot up front (skipping gives it back)
  if (m === 'coach') u.drillsUsed = (u.drillsUsed || 0) + dutiesDue(c, (c.week || 0) + 1).reduce((t, x) => t + (x.drill || 0), 0);
}

/** After every advance (indoor): catch national-team call-ups made at the season's turn. */
export function afterAdvance(c) {
  if (!c || !c.user || !c.user.deals || modeOf(c) === 'coach') return;
  intlSignals(c);
}

// ------------------------------------------------------------------ season end and start
/** Season end: last bonuses, key terms (missed = cut), contracts tick, renewals. Returns readable lines. */
export function seasonEnd(c, aw) {
  const d = ensureDeals(c);
  if (!d) return [];
  const u = c.user, m = modeOf(c), lines = [];
  if (aw && aw.coachOfYear && aw.coachOfYear.isUser) { d.signals.coySeason = c.season; d.signals.coy = (d.signals.coy || 0) + 1; }
  checkTerms(c, true);
  for (const s of [...u.sponsors]) {
    const keys = (s.terms || []).filter((t) => t.kind === 'key');
    const missed = keys.find((t) => !termNow(c, t).done);
    for (const t of (s.terms || []).filter((x) => x.kind !== 'key' && x.paid)) lines.push(`${s.brand}: ${termLabel(c, t)} +${formatMoney(t.money)}`);
    if (missed) { lines.push(endDeal(c, s, 'cut', `you missed "${termLabel(c, missed)}"`, 'bad')); continue; }
    s.seasonsLeft--;
    if (s.seasonsLeft <= 0) {
      const happy = (s.mood ?? 60) >= 45 && !(m === 'coach' && s.kit && s.teamId !== c.userTeamId);
      endDeal(c, s, 'ended', happy ? 'they want to renew' : 'they will not renew');
      lines.push(`${s.brand} deal ends${happy ? ': renewal offer waiting' : ': no renewal'}.`);
      if (happy) {
        // the renewal is priced at the tier your fame earns NOW (it can go up or down), with a small loyalty bump
        const ti = s.signature && openTier(c) >= 3 ? 3 : Math.min(2, openTier(c));
        const o = makeOffer(c, { tier: ti, kind: 'renewal', brand: s.brand, kit: s.kit, seasons: ti === 3 ? 3 : clamp(s.seasons, 1, 3), until: (c.season + 1) * 100 + 4 });
        if (o) {
          o.perSeason = roundTo((o.perSeason + (TIER_IDX[s.tier] === ti ? s.perSeason : o.perSeason)) / 2 * 1.04, 500);
          for (const t of o.terms) if (t.money) t.money = roundTo(o.perSeason * 0.3, 500);
          o.signature = ti === 3 && s.signature ? { ...s.signature } : null; o.mood = Math.min(80, s.mood + 5); syncBonus(o);
        }
      }
      continue;
    }
    // a new season of the same deal: fresh terms (same kinds), stat targets for a full season
    const fresh = finishTerms(c, makeTermsFull(c, s), s.perSeason);
    s.terms = fresh;
    s.royaltySeason = 0;
    syncBonus(s);
  }
  // un-signed offers do not survive the offseason (renewals do: they are dated for next season)
  u.sponsorOffers = u.sponsorOffers.filter((o) => o.kind === 'renewal');
  return lines;
}
function makeTermsFull(c, s) {
  const saveWeek = c.week, savePhase = c.phase;
  c.week = 0; c.phase = 'preseason';
  const out = makeTerms(c, TIER_IDX[s.tier] ?? 0, s.kit ? 'kit' : 'personal', true);
  c.week = saveWeek; c.phase = savePhase;
  // keep the stat kind the brand cares about when it still fits
  return out;
}
/** Season start: reset season money; a fresh full-season stat target for multi-season deals is set at season end. */
export function seasonStart(c) {
  const d = ensureDeals(c);
  if (!d) return;
  d.earned.season = 0;
  for (const s of c.user.sponsors) { s.royaltySeason = 0; for (const t of s.terms || []) { t.paid = false; t.missed = false; } }
}

// ------------------------------------------------------------------ hub alerts
export function hubAlerts(c) {
  if (!ensureDeals(c)) return [];
  const out = [];
  const n = c.user.sponsorOffers.length;
  if (n) out.push({ kind: 'sponsor', text: `${n} brand offer${n > 1 ? 's' : ''} waiting`, action: 'sponsors' });
  const due = dutiesDue(c).filter((x) => !x.skip);
  if (due.length) out.push({ kind: 'sponsor', text: `Brand work this week: ${due.map((x) => `${x.brand} ${x.label.toLowerCase()}`).join(', ')}`, action: 'sponsors' });
  return out;
}

// ------------------------------------------------------------------ the brands in the 3D match (renderer only)
/**
 * Gear and boards for the real 3D match. pid = the user's sim player id (team * 7 + roster index) or null (coach: the
 * whole team 0 wears the kit sponsor). Returns null when there is nothing to show.
 * { player: { pid, shoe:{upper, stripe, sole, signature}, patch:{word, main, text, mark}, headband, wristband } | null,
 *   team: { patch } | null, boards: [{ word, main, text, mark }] }
 */
export function matchBrands(c, pid) {
  if (!ensureDeals(c) || !c.user.sponsors.length) return null;
  const m = modeOf(c), list = c.user.sponsors;
  const info = (s) => { const b = brandInfo(s.brand); return b ? { s, b } : null; };
  const all = list.map(info).filter(Boolean).sort((x, y) => y.s.perSeason - x.s.perSeason);
  const boardOf = (x) => ({ word: x.b.word, main: x.b.colors.main, text: x.b.colors.text, mark: x.b.mark });
  const out = { player: null, team: null, boards: all.slice(0, 3).map(boardOf) };
  if (m === 'coach') {
    const kit = all.find((x) => x.s.kit);
    if (kit) out.team = { patch: boardOf(kit) };
    return out;
  }
  const shoe = all.find((x) => x.s.category === 'shoes');
  const wear = all.find((x) => x.s.category === 'apparel');
  const patchOf = all.find((x) => x.s.category !== 'shoes') || null;
  const watch = all.find((x) => x.s.category === 'watch');
  const head = wear || all.find((x) => x !== patchOf && x.s.category !== 'shoes') || (m === 'sand' ? patchOf : null);
  out.player = {
    pid: Number.isFinite(pid) ? pid : 0,
    shoe: shoe ? { upper: shoe.b.colors.main, stripe: shoe.b.colors.accent, sole: shoe.s.signature ? '#FFD23F' : shoe.b.colors.text, signature: !!shoe.s.signature } : null,
    patch: patchOf ? boardOf(patchOf) : null,
    headband: head ? head.b.colors.main : null,
    wristband: watch ? watch.b.colors.main : (all[1] && all[1] !== head ? all[1].b.colors.main : null),
  };
  return out;
}
