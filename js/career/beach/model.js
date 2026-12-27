// Spikeline career, SAND TOUR: players, pairs, OVR, chemistry and the world ranking.
// Pure logic, DOM-free. Randomness only through the career's seeded rng (js/career/state.js).
import { randomPlayer, FIRST_NAMES, LAST_NAMES, RATING_KEYS, heightBounds } from '../../data/teams.js';
import { rnd, rint, pick, noise, rngFn, clamp, r2, nextId, weighted } from '../state.js';
import { COUNTRIES, COUNTRY, COUNTRY_KIT, ROLE_WEIGHTS, ROLE_BASE, TRAIT_IDS, STAT_KEYS, SAND_COLLEGES, RANK_BEST } from './data.js';

export const emptyStats = () => Object.fromEntries(STAT_KEYS.map((k) => [k, 0]));
export const SP = (c, id) => (id && c.league.players[id]) || null;
export const PR = (c, id) => (id && c.league.pairs[id]) || null;
export const userP = (c) => SP(c, c.userPlayerId);
export const userPair = (c) => { const p = userP(c); return p ? PR(c, p.pairId) : null; };
export const partnerOf = (c, p) => { const pr = p && PR(c, p.pairId); if (!pr) return null; return SP(c, pr.a === p.id ? pr.b : pr.a); };
export const pairPlayers = (c, pr) => (pr ? [SP(c, pr.a), SP(c, pr.b)] : [null, null]);
export const flag = (cid) => COUNTRY[cid]?.flag || '🏳';
export const countryName = (cid) => COUNTRY[cid]?.name || cid || '';
export const surname = (name) => { const parts = String(name || '').trim().split(/\s+/); return parts[parts.length - 1] || name || '?'; };

/** Beach OVR 1..99: role-weighted average of the 7 ratings. */
export function sandOvr(p) {
  if (!p) return 0;
  const w = ROLE_WEIGHTS[p.role] || ROLE_WEIGHTS.defender;
  let s = 0, ws = 0;
  for (const k of RATING_KEYS) { s += w[k] * clamp(Number(p.ratings[k]) || 0, 0, 10); ws += w[k]; }
  return clamp(Math.round((s / ws) * 10), 1, 99);
}
export const sandOvrCaps = (p) => sandOvr({ role: p.role, ratings: p.caps });
export function pairOvr(c, pr) {
  const [a, b] = pairPlayers(c, pr);
  if (!a || !b) return 0;
  return Math.round((sandOvr(a) + sandOvr(b)) / 2);
}

/** Pick a country by weight (or the given one). */
export function pickCountry(c) { return weighted(c, COUNTRIES, (x) => x.w).id; }

/** Shift ratings uniformly until the OVR hits target. */
function shapeTo(p, target) {
  for (let i = 0; i < 10; i++) {
    const d = (target - sandOvr(p)) / 10;
    if (Math.abs(d) < 0.04) break;
    for (const k of RATING_KEYS) p.ratings[k] = clamp(p.ratings[k] + d, 1, 9.7);
  }
  for (const k of RATING_KEYS) p.ratings[k] = r2(p.ratings[k]);
}

function makeCaps(c, p, potBoost = 0) {
  const a = p.age;
  const base = a <= 22 ? [1.2, 3.0] : a <= 24 ? [0.9, 2.5] : a <= 27 ? [0.5, 1.7] : a <= 30 ? [0.2, 0.9] : [0, 0.35];
  const gap = clamp(base[0] + rnd(c) * (base[1] - base[0]) + potBoost, 0, 4.5);
  const keys = p.role === 'blocker' ? ['block', 'jump', 'attack'] : ['pass', 'speed', 'set'];
  const caps = {};
  for (const k of RATING_KEYS) caps[k] = r2(clamp(p.ratings[k] + Math.max(0, gap * (keys.includes(k) ? 1.1 : 0.6) + noise(c, 0.25)), p.ratings[k], 10));
  return caps;
}

/**
 * Create a tour player. opts: { role, country, age, ovr, potBoost, name, rookie, look, num }
 */
export function makeSandPlayer(c, opts = {}) {
  const role = opts.role === 'blocker' ? 'blocker' : opts.role === 'defender' ? 'defender' : (rnd(c) < 0.5 ? 'blocker' : 'defender');
  const base = randomPlayer(role === 'blocker' ? 'MB' : 'L', rngFn(c), c.division);
  const age = opts.age ?? rint(c, 22, 34);
  const ratings = {};
  for (const k of RATING_KEYS) ratings[k] = clamp(ROLE_BASE[role][k] + noise(c, 0.55), 1, 9.7);
  const country = opts.country || pickCountry(c);
  let name = opts.name;
  if (!name) {
    // no two players of one country share a surname (pair names stay readable)
    const taken = new Set(Object.values(c.league.players).filter((x) => x.country === country).map((x) => surname(x.name)));
    for (let i = 0; i < 12 && !name; i++) { const ln = pick(c, LAST_NAMES); if (!taken.has(ln) || i === 11) name = pick(c, FIRST_NAMES) + ' ' + ln; }
  }
  const p = {
    id: nextId(c, 'sp'), name, country,
    num: opts.num ?? rint(c, 1, 99), role, ratings, caps: null, devCurve: 'normal', age,
    look: null, traits: [], energy: 100, form: 0, morale: rint(c, 55, 80), injury: null, pairId: null,
    points: [], stats: { season: emptyStats(), career: emptyStats() }, seasons: [], awards: [], history: [],
    college: opts.college || pick(c, SAND_COLLEGES), rookieSeason: opts.rookie ? c.season : c.season - Math.max(0, age - 22),
  };
  shapeTo(p, opts.ovr ?? rint(c, 50, 70));
  p.caps = makeCaps(c, p, opts.potBoost || 0);
  const nT = rnd(c) < 0.45 ? 1 : rnd(c) < 0.12 ? 2 : 0;
  for (let i = 0; i < nT; i++) { const t = pick(c, TRAIT_IDS); if (!p.traits.includes(t)) p.traits.push(t); }
  p.devCurve = p.traits.includes('bloomer') ? 'late' : rnd(c) < 0.25 ? 'early' : rnd(c) < 0.33 ? 'late' : 'normal';
  const [hMin, hMax] = heightBounds(c.division);
  const look = { ...(opts.look || base.look) };
  if (!opts.look) {
    // blockers run tall, defenders shorter
    const h = role === 'blocker' ? hMin + (hMax - hMin) * (0.6 + rnd(c) * 0.4) : hMin + (hMax - hMin) * (0.15 + rnd(c) * 0.45);
    look.height = r2(h);
  }
  look.height = r2(clamp(Number(look.height) || 1.9, hMin, hMax));
  p.look = look;
  c.league.players[p.id] = p;
  return p;
}

// ------------------------------------------------------------------ pairs
function kitFor(c, country, seed) {
  const k = COUNTRY_KIT[country] || ['#FF5A4E', '#FFF4E0', '#1B1033'];
  const styles = ['solid', 'stripes', 'sash', 'split', 'chevron', 'hoops', 'side'];
  return { colors: { primary: k[0], secondary: k[1], accent: k[2] === '#1B1033' ? '#FFD23F' : k[2], number: k[0] === '#FFF4E0' || k[0] === '#FFD23F' ? '#1B1033' : '#FFF4E0', shorts: k[2] }, style: styles[seed % styles.length] };
}

/** Pair name like "Costa / Ikeda". */
export function pairName(c, pr) {
  const [a, b] = pairPlayers(c, pr);
  return `${surname(a?.name)} / ${surname(b?.name)}`;
}
export function pairAbbr(c, pr) {
  const [a, b] = pairPlayers(c, pr);
  const s = (surname(a?.name)[0] || 'X') + (surname(b?.name)[0] || 'X');
  return (s + (a?.country || 'XX').slice(0, 1)).toUpperCase();
}

/**
 * Form a pair from two players (any order: the defender goes to slot a, the blocker to b).
 * Both must be free (call splitPair first).
 */
export function formPair(c, p1, p2, chemistry) {
  let a = p1, b = p2;
  if (a.role === 'blocker' && b.role !== 'blocker') { a = p2; b = p1; }
  const id = nextId(c, 'pr');
  const n = Number(id.replace(/\D/g, '')) || 0;
  const pr = { id, a: a.id, b: b.id, country: a.country, chemistry: r2(chemistry ?? (36 + rnd(c) * 10)), happy: 70,
    formed: { season: c.season, week: c.week }, matches: 0, wins: 0, losses: 0, events: 0, kit: kitFor(c, a.country, n), lastMeds: 0 };
  c.league.pairs[id] = pr;
  a.pairId = id; b.pairId = id;
  return pr;
}

/** Break a pair. Both players become free. */
export function splitPair(c, pr) {
  if (!pr) return;
  for (const p of pairPlayers(c, pr)) if (p) p.pairId = null;
  delete c.league.pairs[pr.id];
}

export const freePlayers = (c, country) => Object.values(c.league.players).filter((p) => !p.pairId && !p.retired && (!country || p.country === country));

/** Chemistry change, clamped 0..100. Glue partners grow it faster. */
export function addChem(c, pr, d) {
  if (!pr) return;
  const [a, b] = pairPlayers(c, pr);
  let m = 1;
  if (d > 0 && (a?.traits.includes('glue') || b?.traits.includes('glue'))) m = 1.35;
  if (d < 0 && (a?.traits.includes('hothead') || b?.traits.includes('hothead'))) m = 1.3;
  pr.chemistry = r2(clamp(pr.chemistry + d * m, 0, 100));
}

// ------------------------------------------------------------------ ranking
/** Individual ranking points: best RANK_BEST results of the rolling year (this season, plus last season's
 *  stops that this season has not reached yet). */
export function rankPoints(c, p) {
  if (!p) return 0;
  const recent = p.points.filter((x) => x.s === c.season || (x.s === c.season - 1 && x.w > c.week)).map((x) => x.pts).sort((a, b) => b - a);
  let s = 0; for (let i = 0; i < Math.min(RANK_BEST, recent.length); i++) s += recent[i];
  return Math.round(s);
}

/** Season race points (this season only, best RANK_BEST). */
export function racePoints(c, p) {
  if (!p) return 0;
  const recent = p.points.filter((x) => x.s === c.season).map((x) => x.pts).sort((a, b) => b - a);
  let s = 0; for (let i = 0; i < Math.min(RANK_BEST, recent.length); i++) s += recent[i];
  return Math.round(s);
}
export function pairRank(c, pr) { const [a, b] = pairPlayers(c, pr); return rankPoints(c, a) + rankPoints(c, b); }
export function pairRace(c, pr) { const [a, b] = pairPlayers(c, pr); return racePoints(c, a) + racePoints(c, b); }

/** Trim old point entries (keep two seasons). */
export function trimPoints(c) {
  for (const p of Object.values(c.league.players)) p.points = p.points.filter((x) => x.s >= c.season - 1);
}

/** Pairs sorted by world ranking (points, then OVR). Each: { rank, pair, points, ovr }. */
export function rankedPairs(c, by = 'rank') {
  const rows = Object.values(c.league.pairs).map((pr) => ({ pair: pr, points: by === 'race' ? pairRace(c, pr) : pairRank(c, pr), ovr: pairOvr(c, pr) }));
  rows.sort((x, y) => y.points - x.points || y.ovr - x.ovr || (x.pair.id < y.pair.id ? -1 : 1));
  rows.forEach((r, i) => { r.rank = i + 1; });
  return rows;
}

/** Individuals sorted by ranking points. */
export function rankedPlayers(c) {
  const rows = Object.values(c.league.players).filter((p) => !p.retired).map((p) => ({ p, points: rankPoints(c, p), ovr: sandOvr(p) }));
  rows.sort((x, y) => y.points - x.points || y.ovr - x.ovr || (x.p.id < y.p.id ? -1 : 1));
  rows.forEach((r, i) => { r.rank = i + 1; });
  return rows;
}

/**
 * HOOK for the national-team / international feature: the top n pairs of the world ranking with their country.
 * @returns {Array<{ rank:number, pairId:string, name:string, country:string, countryName:string, flag:string,
 *   points:number, ovr:number, isUser:boolean, players:Array<{id:string,name:string,country:string,role:string,ovr:number}> }>}
 */
export function sandRankingTop(c, n = 10) {
  if (!c || c.mode !== 'sand' || !c.league || !c.league.pairs) return [];
  const me = c.userPlayerId;
  return rankedPairs(c).slice(0, Math.max(0, n | 0)).map((r) => {
    const ps = pairPlayers(c, r.pair).filter(Boolean);
    return { rank: r.rank, pairId: r.pair.id, name: pairName(c, r.pair), country: r.pair.country, countryName: countryName(r.pair.country), flag: flag(r.pair.country),
      points: r.points, ovr: r.ovr, isUser: ps.some((p) => p.id === me),
      players: ps.map((p) => ({ id: p.id, name: p.name, country: p.country, role: p.role, ovr: sandOvr(p) })) };
  });
}

/** Team shape for the 3D engine / UI chips. */
export function pairTeamLook(c, pr, alt = false) {
  const k = pr.kit.colors;
  // the away kit swaps the main colours (two pairs of one country, or look-alike kits, never wear the same shirt)
  const colors = alt ? { primary: k.secondary, secondary: k.primary, accent: k.accent, number: readableNum(k.secondary), shorts: k.shorts === k.secondary ? k.primary : k.shorts } : { ...k };
  return { id: pr.id, name: pairName(c, pr), abbr: pairAbbr(c, pr), colors, style: pr.kit.style, liberoColor: colors.accent };
}
const lum = (hex) => { const h = String(hex || '#888888').replace('#', ''); const n = parseInt(h.length === 3 ? h.split('').map((x) => x + x).join('') : h, 16); return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114; };
const readableNum = (bg) => (lum(bg) > 150 ? '#1B1033' : '#FFF4E0');
function rgbDist(a, b) {
  const p = (hex) => { const n = parseInt(String(hex || '#000000').replace('#', ''), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const x = p(a), y = p(b);
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}
/** Does the opponent need its away kit against the user's pair? */
export function kitClash(home, away) {
  if (!home || !away) return false;
  return home.country === away.country || rgbDist(home.kit.colors.primary, away.kit.colors.primary) < 90;
}
