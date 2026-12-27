// Spikeline career: INTERNATIONAL PLAY. World Ranking, national-team call-ups, the international events
// (INTL_EVENTS in intldata.js: the big games every 4 seasons, the smaller world championship in the other even
// seasons), national-team matches (quick sim or the real 3D game), medals.
// Pure logic, DOM-free, deterministic (career rng; country assignment is a hash, it uses no rng).
//
// HOW IT WORKS
// - Every league player has a country (p.country, a NATIONS code). The user's country is c.user.country (the user's
//   athlete carries the same code). Old saves get countries on load (hash of seed + player id); the user can change
//   theirs once (setCountry), except between the cut and the end of that event.
// - WORLD RANKING (computeRanking): every rostered league player gets points =
//     OVR x 7  +  season form (stats per match vs the position average, blended with last season early on) x 26
//     +  current form x 18  +  recent awards (MVP, Best Setter/Libero, Top Scorer, Finals MVP, Champion, Rookie,
//     recent medals; last season full, the one before half). A snapshot is kept every week for the up/down arrows.
// - THE CUT: in an event season, when the regular season ends (the playoffs start) the top CUT_SIZE (10) of the
//   ranking are called up to their national teams. A pick who drops out of the top 10 before the cut misses out:
//   only the ranking AT the cut counts. Every other squad spot is filled by the nation's home-based federation pool
//   (generated players, strength by nation tier). League players outside the top 10 are not called up.
// - WITHDRAWALS: when the event opens (after the playoffs and the season review), a pick who is still injured
//   withdraws and the next-ranked player (#11, #12, ...) who is healthy and not already called up takes the spot.
// - COACH: a coach with a strong record (a title or a final in the last two seasons, Coach of the Year in the last
//   two seasons, or 15+ regular-season wins this season) is invited at the cut to coach their country. Accept or
//   decline (respondCoachInvite); an invitation still open when the event starts counts as accepted. The national
//   coach controls the whole team in the 3D matches (or the career's position-lock setting).
// - THE EVENT (phase 'offseason-intl', between 'offseason-review' and the offseason's aging/draft): pools of 4
//   (round robin), then the knockout bracket, then the medal round (gold-medal match + bronze match). Each
//   advanceWeek plays one round. The user's nation's match can be played in 3D or simulated (the intl* API).
// - MEDALS go to every league player in a medal squad (p.awards: 'Summit Games Gold' etc., Hall of Fame points via
//   MEDAL_AWARD_PTS), to the user's career record (c.intl.medals) and to the event history (c.intl.history).
import { POSITION_SLOTS, readableOn, contrastRatio, randomPlayer } from '../data/teams.js';
import { rnd, rint, clamp, r2, r3, noise, rngFn, P, T, ovr, ovrAt, userPlayer, PHASE_LABEL } from './state.js';
import { SLOTS, SLOT_POS } from './league.js';
import { simMatch } from './quicksim.js';
import { shortName, shapeToOvr } from './players.js';
import { addNews } from './inbox.js';
import { INTL_EVENTS, CUT_SIZE, SQUAD_SIZE, SQUAD_SHAPE, eventKindFor, MEDALS, MEDAL_LABEL, MEDAL_ICON, medalAward, mvpAward,
  NATIONS, NATION_BY_CODE, NATION_CODES } from './intldata.js';

export { INTL_EVENTS, CUT_SIZE, eventKindFor, NATIONS, MEDAL_LABEL, MEDAL_ICON };
export const INTL_PHASE = 'offseason-intl';
PHASE_LABEL[INTL_PHASE] = 'International event';

const LOCK_RI = { S: 0, OH: 1, MB: 2, OPP: 3, L: 6 };
const ROUND_LABEL = { p1: 'Pool play, round 1', p2: 'Pool play, round 2', p3: 'Pool play, round 3', qf: 'Quarter-final', sf: 'Semi-final', medal: 'Medal matches' };
const AWARD_RANK_PTS = { MVP: 70, 'Best Setter': 45, 'Best Libero': 45, 'Top Scorer': 35, 'Finals MVP': 35, 'Rookie of the Year': 20, Champion: 15 };
const MEDAL_RANK_PTS = { gold: 30, silver: 20, bronze: 12 };

// ------------------------------------------------------------------ helpers
function hash32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d) >>> 0; h ^= h >>> 12;
  return h >>> 0;
}
const TOTAL_W = NATIONS.reduce((s, n) => s + n.weight, 0);
function hashNation(c, key) {
  let x = (hash32(`${c.seed}:${key}`) / 4294967296) * TOTAL_W;
  for (const n of NATIONS) { x -= n.weight; if (x < 0) return n.code; }
  return NATIONS[0].code;
}
const nation = (code) => NATION_BY_CODE[code] || NATIONS[0];
const validCode = (code) => typeof code === 'string' && !!NATION_BY_CODE[code.toUpperCase()];
export const evInfo = (kind) => INTL_EVENTS[kind] || INTL_EVENTS.games;

/** Make sure the career has international state and every player a country (idempotent, safe to call often). */
export function ensureIntl(c, countryOpt) {
  if (!c || !c.league || !c.league.players || c.mode === 'sand') return null;   // sand-tour careers: see intlsand.js
  let I = c.intl;
  if (!I || typeof I !== 'object') I = c.intl = {};
  if (!I.rank || typeof I.rank !== 'object') I.rank = { season: 0, week: -1, prev: {} };
  if (!I.rank.prev || typeof I.rank.prev !== 'object') I.rank.prev = {};
  if (!Array.isArray(I.medals)) I.medals = [];
  if (!Array.isArray(I.history)) I.history = [];
  if (I.cut === undefined) I.cut = null;
  if (I.event === undefined) I.event = null;
  if (I.last === undefined) I.last = null;
  if (!Number.isFinite(I.countryChanges)) I.countryChanges = 1;
  if (!c.user || typeof c.user !== 'object') c.user = {};
  const me = P(c, c.userPlayerId);
  if (countryOpt && validCode(countryOpt)) { c.user.country = countryOpt.toUpperCase(); I.countryAssigned = false; }
  if (!validCode(c.user.country)) {
    c.user.country = me && validCode(me.country) ? me.country : hashNation(c, 'user');
    I.countryAssigned = true;   // picked for an old save: tell the user, they can change it once
  }
  for (const p of Object.values(c.league.players)) if (!validCode(p.country)) p.country = hashNation(c, p.id);
  if (me) me.country = c.user.country;
  return I;
}

export function getCountries() {
  return NATIONS.map((n) => ({ code: n.code, name: n.name, flag: n.flag, flagSpec: { type: n.f.type, colors: [...n.f.colors] }, kit: kitColors(n) }));
}
export function nationView(code) {
  const n = nation(code);
  return { code: n.code, name: n.name, flag: n.flag, flagSpec: { type: n.f.type, colors: [...n.f.colors] }, kit: kitColors(n), style: n.style };
}

/** Change the user's country (once). */
export function setCountry(c, code) {
  const I = ensureIntl(c);
  if (!validCode(code)) return { ok: false, reason: 'Pick a country from the list' };
  code = code.toUpperCase();
  if (code === c.user.country) return { ok: true, country: code };
  if (I.countryChanges <= 0) return { ok: false, reason: 'You already changed your country once' };
  if ((I.cut && I.cut.season === c.season && !(I.last && I.last.season === c.season)) || I.event) return { ok: false, reason: 'Not while a national-team selection is on' };
  I.countryChanges--;
  I.countryAssigned = false;
  c.user.country = code;
  const me = P(c, c.userPlayerId);
  if (me) me.country = code;
  return { ok: true, country: code };
}

// ------------------------------------------------------------------ kits
function kitColors(n) {
  const fc = n.f.colors;
  const primary = fc[n.kit[0]] || fc[0], secondary = fc[n.kit[1]] || fc[1] || '#FFF4E0', accent = fc[n.kit[2]] || secondary;
  const number = readableOn(primary, secondary === primary ? accent : secondary, [accent, '#FFF4E0', '#1B1033'], 2.4);
  const dark = [primary, secondary, accent].sort((a, b) => contrastRatio(b, '#ffffff') - contrastRatio(a, '#ffffff'))[0];
  const shorts = contrastRatio(dark, '#ffffff') > 3 ? dark : '#1B1033';
  return { primary, secondary, accent, number, shorts };
}
function awayKit(n) {
  const k = kitColors(n);
  const primary = k.secondary === k.primary ? '#FFF4E0' : k.secondary;
  const number = readableOn(primary, k.primary, [k.accent, '#1B1033', '#FFF4E0'], 2.4);
  return { primary, secondary: k.primary, accent: k.accent, number, shorts: k.shorts };
}
function liberoFor(kit) {
  for (const col of ['#FFD23F', '#19C3B1', '#FF5A4E', '#FFF4E0', '#1B1033']) if (contrastRatio(col, kit.primary) >= 2.6 && col !== kit.secondary) return col;
  return '#FFD23F';
}

// ------------------------------------------------------------------ the World Ranking
const perfOf = (l) => (l && l.matches ? ((l.points || 0) + (l.digs || 0) * 0.35 + (l.assists || 0) * 0.1 - (l.errors || 0) * 0.4) / l.matches : null);

/** The user's matches can be short 3D matches (1 set to 15 or 25): scale their match count by how much volleyball
 *  their team's matches actually had (set points / 25) compared with the rest of the league (full sims). */
function userMatchFactor(c) {
  if (!c.userTeamId) return 1;
  let u = 0, un = 0, o = 0, on = 0;
  for (const f of c.fixtures || []) {
    if (!f.played || !f.result || !Array.isArray(f.result.setScores)) continue;
    const units = f.result.setScores.reduce((s, x) => s + Math.max(x[0] | 0, x[1] | 0) / 25, 0);
    if (f.home === c.userTeamId || f.away === c.userTeamId) { u += units; un++; } else { o += units; on++; }
  }
  if (!un || !on || !o) return 1;
  return clamp((u / un) / (o / on), 0.15, 1.2);
}

function rankingPool(c) {
  return Object.values(c.league.players).filter((p) => p.teamId || p.user);
}

function posDist(values) {
  const out = {};
  for (const [pos, arr] of Object.entries(values)) {
    const n = arr.length;
    const mean = n ? arr.reduce((s, v) => s + v, 0) / n : 0;
    const sd = n > 1 ? Math.sqrt(arr.reduce((s, v) => s + (v - mean) * (v - mean), 0) / (n - 1)) : 1;
    out[pos] = { mean, sd: Math.max(0.35, sd || 1) };
  }
  return out;
}

/** Full ranking, best first: [{ id, rank, pts, parts:{ovr, form, stats, awards} }]. */
export function computeRanking(c) {
  ensureIntl(c);
  const pool = rankingPool(c);
  const cur = new Map(), last = new Map();
  const vc = {}, vl = {};
  const I = c.intl;
  if (!I.uf || typeof I.uf !== 'object') I.uf = {};
  const uf = userMatchFactor(c);
  if (['regular', 'playoffs', 'final', 'offseason-review', INTL_PHASE].includes(c.phase)) {
    I.uf[c.season] = r3(uf);
    for (const k of Object.keys(I.uf)) if (+k < c.season - 1) delete I.uf[k];
  }
  const ufNow = ['regular', 'playoffs', 'final', 'offseason-review', INTL_PHASE].includes(c.phase) ? uf : 1;
  const ufPrev = Number(I.uf[c.season - 1]) || 1;
  const scaled = (l, f) => (l && f !== 1 ? { ...l, matches: Math.max(0.5, l.matches * f) } : l);
  for (const p of pool) {
    const s = p.user ? scaled(p.stats && p.stats.season, ufNow) : p.stats && p.stats.season;
    const a = s && s.matches >= 0.5 ? perfOf(s) : null;
    let prevLine = Array.isArray(p.seasons) && p.seasons.length ? p.seasons[p.seasons.length - 1] : null;
    if (p.user && prevLine) prevLine = scaled(prevLine, Number(I.uf[prevLine.season]) || ufPrev);
    const b = prevLine && prevLine.season >= c.season - 1 && prevLine.matches >= 0.5 ? perfOf(prevLine) : null;
    if (a !== null && Number.isFinite(a)) { cur.set(p.id, a); if (s.matches >= 4) (vc[p.pos] = vc[p.pos] || []).push(a); }
    if (b !== null && Number.isFinite(b)) { last.set(p.id, b); if (prevLine.matches >= 4) (vl[p.pos] = vl[p.pos] || []).push(b); }
  }
  const dc = posDist(vc), dl = posDist(vl);
  const rows = pool.map((p) => {
    const m = (p.stats && p.stats.season && p.stats.season.matches) || 0;
    const zc = cur.has(p.id) && dc[p.pos] ? (cur.get(p.id) - dc[p.pos].mean) / dc[p.pos].sd : null;
    const zl = last.has(p.id) && dl[p.pos] ? (last.get(p.id) - dl[p.pos].mean) / dl[p.pos].sd : null;
    const w = clamp(m / 10, 0, 1);
    let z;
    if (zc !== null && zl !== null) z = w * zc + (1 - w) * zl;
    else if (zc !== null) z = w * zc + (1 - w) * -0.4;
    else if (zl !== null) z = zl;
    else z = -0.8;   // unproven
    let aw = 0;
    for (const a of p.awards || []) {
      const age = c.season - a.season;
      const wt = age <= 1 ? 1 : age === 2 ? 0.5 : 0;
      if (!wt) continue;
      let v = AWARD_RANK_PTS[a.award] || 0;
      if (!v && a.intl && MEDAL_RANK_PTS[a.intl]) v = MEDAL_RANK_PTS[a.intl] * (a.kind === 'crown' ? 0.7 : 1);
      aw += v * wt;
    }
    const parts = { ovr: ovr(p) * 7, stats: clamp(z, -2.5, 3) * 26, form: clamp(Number(p.form) || 0, -1, 1) * 18, awards: aw };
    const pts = Math.round(parts.ovr + parts.stats + parts.form + parts.awards) || 0;
    return { id: p.id, pts, parts, o: ovr(p) };
  });
  rows.sort((a, b) => b.pts - a.pts || b.o - a.o || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  rows.forEach((r, i) => { r.rank = i + 1; delete r.o; for (const k in r.parts) r.parts[k] = Math.round(r.parts[k]); });
  return rows;
}

function snapshotRanking(c, list) {
  const I = c.intl;
  const prev = {};
  for (const r of list) if (r.rank <= 60 || P(c, r.id)?.user) prev[r.id] = r.rank;
  I.rank = { season: c.season, week: c.week, phase: c.phase, prev };
}

/** Next event: { kind, name, short, season, inSeasons, cutDone, cutText } (the one coming or running now). */
export function nextEvent(c) {
  const I = ensureIntl(c);
  let s = c.season;
  const thisSeasonDone = (I.last && I.last.season === c.season) || ['offseason-draft', 'offseason-freeagency'].includes(c.phase);
  if (thisSeasonDone && !I.event) s++;
  for (let k = 0; k < 8 && !eventKindFor(s); k++) s++;
  const kind = eventKindFor(s);
  const info = evInfo(kind);
  const cutDone = !!(I.cut && I.cut.season === s);
  return { kind, name: info.name, short: info.short, season: s, inSeasons: s - c.season, cutDone,
    cutText: s === c.season ? (cutDone ? 'Squads are picked' : 'The cut comes when this regular season ends') : `The cut comes at the end of season ${s}'s regular season` };
}

function playerRow(c, r, prevMap) {
  const p = P(c, r.id);
  const t = T(c, p.teamId);
  const prev = prevMap ? prevMap[r.id] : undefined;
  return { rank: r.rank, prev: prev ?? null, move: prev ? prev - r.rank : 0, isNew: !prev, id: p.id, name: p.name, pos: p.pos, ovr: ovr(p), age: p.age,
    teamName: t ? t.name : 'Free agent', teamAbbr: t ? t.abbr : 'FA', teamColors: t ? { ...t.colors } : null,
    country: nationView(p.country), pts: r.pts, parts: { ...r.parts }, isUser: !!p.user, injured: p.injury ? `${p.injury.weeks} wk` : null };
}

/**
 * The World Ranking for display. opts: { limit=30, country: code|null }.
 * @returns {{ updated, cutSize, list:[row], user:null|{row, gapToCut, inCut}, event, cut:null|{season, picks:[...]}, countryOptions }}
 */
export function getRanking(c, opts = {}) {
  const I = ensureIntl(c);
  const list = computeRanking(c);
  const prevMap = I.rank && I.rank.season === c.season ? I.rank.prev : null;
  const limit = clamp(Math.round(Number(opts.limit) || 30), 1, 400);
  const filtered = opts.country ? list.filter((r) => P(c, r.id)?.country === opts.country) : list;
  const rows = filtered.slice(0, limit).map((r) => playerRow(c, r, prevMap));
  const meRow = list.find((r) => P(c, r.id)?.user);
  let user = null;
  if (meRow) {
    const tenth = list[CUT_SIZE - 1];
    user = { row: playerRow(c, meRow, prevMap), inCut: meRow.rank <= CUT_SIZE, gapToCut: meRow.rank <= CUT_SIZE ? 0 : Math.max(1, (tenth ? tenth.pts : 0) - meRow.pts + 1) };
  }
  return {
    updated: `Season ${c.season}${c.phase === 'regular' ? `, week ${c.week}` : ''}`, cutSize: CUT_SIZE, list: rows, user,
    event: nextEvent(c), cut: cutView(c), country: c.role === 'player' || c.user.country ? nationView(c.user.country) : null,
    countryChangesLeft: I.countryChanges, countryAssigned: !!I.countryAssigned,
  };
}

/** Top n ids (helper, also for tests). */
export function rankingTop(c, n = CUT_SIZE) { return computeRanking(c).slice(0, n).map((r) => r.id); }

// ------------------------------------------------------------------ the cut
function coachInviteReason(c) {
  if (c.role !== 'coach' || !c.userTeamId || c.user.fired) return null;
  const hs = c.history.seasons || [];
  const recent = hs.filter((s) => s.season >= c.season - 2 && s.season < c.season);
  if (recent.some((s) => s.userFinish === 'Champions')) return 'You won a title in the last two seasons.';
  if (recent.some((s) => s.userFinish === 'Runner-up')) return 'You reached a final in the last two seasons.';
  const aw = (c.history.awards || []).filter((a) => a.season >= c.season - 2 && a.season < c.season && a.coachOfYear && a.coachOfYear.isUser);
  if (aw.length) return 'You were Coach of the Year.';
  const st = (c.fixtures || []).filter((f) => f.stage === 'regular' && f.played && (f.home === c.userTeamId || f.away === c.userTeamId));
  const wins = st.filter((f) => f.result.winnerId === c.userTeamId).length;
  if (wins >= 15) return `You won ${wins} regular-season matches this season.`;
  return null;
}

/** Make the call-ups for this season's event (normally when the regular season ends). */
export function makeCut(c) {
  const I = ensureIntl(c);
  const kind = eventKindFor(c.season);
  if (!kind) return null;
  if (I.cut && I.cut.season === c.season) return I.cut;
  const info = evInfo(kind);
  const list = computeRanking(c);
  snapshotRanking(c, list);
  const row = (r) => ({ id: r.id, rank: r.rank, pts: r.pts, country: P(c, r.id).country, name: P(c, r.id).name });
  const picks = list.slice(0, CUT_SIZE).map(row);
  const reserves = list.slice(CUT_SIZE, CUT_SIZE + 30).map(row);
  const meIdx = list.findIndex((r) => P(c, r.id)?.user);
  const me = userPlayer(c);
  const userRank = meIdx >= 0 ? meIdx + 1 : null;
  let userStatus = null;
  if (c.role === 'player' && me) userStatus = userRank && userRank <= CUT_SIZE ? 'picked' : 'missed';
  const why = coachInviteReason(c);
  I.cut = { season: c.season, kind, week: c.week, picks, reserves, userRank, userPts: meIdx >= 0 ? list[meIdx].pts : null, userStatus,
    coach: why ? { country: c.user.country, status: 'invited', reason: why } : null, shown: false };
  addNews(c, 'league', `${info.name} call-ups: the World Ranking top ${CUT_SIZE} make their national teams. #1 ${picks[0].name} (${nation(picks[0].country).name}).`, 'info', []);
  if (userStatus === 'picked') {
    addNews(c, 'award', `You're in! Ranked #${userRank} in the world, you are called up to ${nation(c.user.country).name} for the ${info.name}.`, 'good', [], { user: true });
    c.user.reputation = r2(clamp((c.user.reputation || 0) + 4, 0, 100));
    if (me) me.morale = r2(clamp(me.morale + 6, 0, 100));
  } else if (userStatus === 'missed') {
    addNews(c, 'league', userRank <= CUT_SIZE + 2 ? `So close: you finish #${userRank} in the World Ranking, just outside the top ${CUT_SIZE}. You are first in line if a pick withdraws.` : `You finish #${userRank} in the World Ranking: no call-up for the ${info.name} this time.`, 'bad', [], { user: true });
  }
  if (why) addNews(c, 'board', `${nation(c.user.country).name} want you as head coach for the ${info.name}. ${why}`, 'good', [], { user: true });
  return I.cut;
}

/** Coach: answer the national-team invitation. */
export function respondCoachInvite(c, accept) {
  const I = ensureIntl(c);
  const inv = I.cut && I.cut.season === c.season ? I.cut.coach : null;
  if (!inv) return { ok: false, reason: 'No invitation to answer' };
  if (I.event) return { ok: false, reason: 'The event has already started' };
  inv.status = accept ? 'accepted' : 'declined';
  addNews(c, 'board', accept ? `You accept: you will coach ${nation(inv.country).name} at the ${evInfo(I.cut.kind).name}.` : `You turn down the ${nation(inv.country).name} job to focus on your club.`, 'info', [], { user: true });
  return { ok: true, status: inv.status };
}

function cutView(c) {
  const I = c.intl;
  const cut = I.cut;
  if (!cut) return null;
  const info = evInfo(cut.kind);
  return { season: cut.season, kind: cut.kind, name: info.name, short: info.short, userRank: cut.userRank, userStatus: cut.userStatus,
    current: cut.season === c.season,
    picks: cut.picks.map((x) => ({ ...x, country: nationView(x.country), isUser: !!P(c, x.id)?.user, withdrawn: !!x.withdrawn, replacement: !!x.replacement })),
    coach: cut.coach ? { ...cut.coach, country: nationView(cut.coach.country) } : null };
}

/** Hook: end of every advanceWeek (any phase). Weekly ranking snapshot, the cut, and countries for new players. */
export function afterAdvance(c, phaseBefore) {
  const I = ensureIntl(c);
  if (!I) return;
  if (['regular', 'playoffs', 'final'].includes(phaseBefore) || c.phase === 'preseason') {
    if (I.rank.season !== c.season || I.rank.week !== c.week) snapshotRanking(c, computeRanking(c));
  }
  if (eventKindFor(c.season) && ['playoffs', 'final', 'offseason-review'].includes(c.phase) && !(I.cut && I.cut.season === c.season)) makeCut(c);
}

// ------------------------------------------------------------------ the event
function memberObj(c, ev, id) { return ev.fill[id] || P(c, id); }
function memberName(c, ev, id) { const p = memberObj(c, ev, id); return p ? p.name : '?'; }

function makeFill(c, ev, code, pos) {
  const n = nation(code);
  const base = randomPlayer(pos, rngFn(c), c.division);
  const ratings = { ...base.ratings };
  shapeToOvr(ratings, pos, clamp(Math.round(58 + n.tier * 13 + noise(c, 2.2)), 50, 78));
  const id = `f${++ev.fillN}`;
  ev.fill[id] = { id, name: base.name, pos, num: base.num, look: { ...base.look }, ratings, age: rint(c, 21, 32), form: 0, energy: 95, traits: [], injury: null,
    country: code, fed: true };
  return id;
}

function buildSquad(c, ev, code, pickIds) {
  const ids = [...pickIds];
  const have = { S: 0, OH: 0, MB: 0, OPP: 0, L: 0 };
  for (const id of ids) have[memberObj(c, ev, id).pos]++;
  for (const pos of Object.keys(SQUAD_SHAPE)) while (have[pos] < SQUAD_SHAPE[pos] && ids.length < SQUAD_SIZE) { ids.push(makeFill(c, ev, code, pos)); have[pos]++; }
  // never short of a starting seven (if picks crowded one position)
  for (const pos of ['S', 'L', 'MB', 'OH', 'OPP']) {
    const need = pos === 'OH' || pos === 'MB' ? 2 : 1;
    while (have[pos] < need) { ids.push(makeFill(c, ev, code, pos)); have[pos]++; }
  }
  while (ids.length < SQUAD_SIZE) { const pos = ids.length % 2 ? 'OH' : 'MB'; ids.push(makeFill(c, ev, code, pos)); have[pos]++; }
  return ids;
}

/** Starting 7 in SLOTS order. The user's athlete is put in their lock slot when they are in the squad. */
function squadLineup(c, ev, code) {
  const ids = ev.squads[code] || [];
  const used = new Set();
  const out = {};
  for (const slot of ['S', 'L', 'MB1', 'MB2', 'OPP', 'OH1', 'OH2']) {
    const pos = SLOT_POS[slot];
    let best = null, bs = -1e9;
    for (const id of ids) {
      if (used.has(id)) continue;
      const p = memberObj(c, ev, id);
      if (!p) continue;
      const s = ovrAt(p, pos) + (p.pos === pos ? 6 : -4) + (p.user ? 50 : 0) - (p.injury ? 100 : 0);
      if (s > bs) { bs = s; best = id; }
    }
    if (best) { out[slot] = best; used.add(best); }
  }
  const arr = SLOTS.map((s) => out[s] || null);
  const me = userPlayer(c);
  if (me && ids.includes(me.id)) {
    const ri = LOCK_RI[me.pos] ?? 1;
    const cur = arr.indexOf(me.id);
    if (cur !== ri) { if (cur >= 0) arr[cur] = arr[ri]; arr[ri] = me.id; }
  }
  return arr;
}

function squadStrength(c, ev, code) {
  const ids = squadLineup(c, ev, code);
  let s = 0, w = 0;
  ids.forEach((id, i) => { const p = memberObj(c, ev, id); const wt = i === 6 ? 0.7 : 1; s += (p ? ovrAt(p, SLOT_POS[SLOTS[i]]) : 30) * wt; w += wt; });
  return Math.round(s / w);
}

function userInSquad(c, ev) {
  const me = userPlayer(c);
  return !!(me && c.role === 'player' && (ev.squads[ev.userNation] || []).includes(me.id));
}

/** Start the event (phase -> 'offseason-intl'). Withdrawals, squads, pools, first round. */
export function startEvent(c) {
  const I = ensureIntl(c);
  const kind = eventKindFor(c.season);
  if (!kind) return null;
  if (!I.cut || I.cut.season !== c.season) makeCut(c);
  const cut = I.cut;
  const info = evInfo(kind);
  const ev = { season: c.season, kind, name: info.name, short: info.short, fill: {}, fillN: 0, squads: {}, withdrawn: [], matches: [], ri: 0,
    rounds: kind === 'games' ? ['p1', 'p2', 'p3', 'qf', 'sf', 'medal'] : ['p1', 'p2', 'p3', 'sf', 'medal'], pools: {}, nations: [], userNation: c.user.country,
    userRole: null, coachNation: null, stats: {}, medals: null, done: false, pending: null, mid: 0, opened: false };
  // withdrawals: injured picks out, next-ranked healthy players in
  const picked = new Set(cut.picks.map((x) => x.id));
  const queue = cut.reserves.slice();
  for (const pk of cut.picks) {
    const p = P(c, pk.id);
    if (p && !p.injury) continue;
    pk.withdrawn = true;
    let rep = null;
    while (queue.length && !rep) { const r = queue.shift(); const q = P(c, r.id); if (q && !q.injury && !picked.has(r.id)) rep = r; }
    const who = p ? p.name : pk.name;
    ev.withdrawn.push({ id: pk.id, name: who, rank: pk.rank, reason: p ? `injured (${p.injury.what})` : 'retired', replacedBy: rep ? rep.id : null, replacedByName: rep ? rep.name : null, replacedRank: rep ? rep.rank : null });
    if (p && p.user) { cut.userStatus = 'withdrawn'; addNews(c, 'injury', `You withdraw from the ${info.name}: still injured. ${rep ? `#${rep.rank} ${rep.name} takes your spot.` : ''}`, 'bad', [], { user: true }); }
    else addNews(c, 'injury', `${who} (#${pk.rank}) withdraws injured from the ${info.name}.${rep ? ` #${rep.rank} ${rep.name} is called up.` : ''}`, 'info', []);
    if (rep) {
      picked.add(rep.id);
      cut.picks.push({ ...rep, replacement: true });
      const rp = P(c, rep.id);
      if (rp && rp.user) { cut.userStatus = 'replacement'; addNews(c, 'award', `Late call-up! ${who} withdraws and you (#${rep.rank}) take the spot on ${nation(c.user.country).name}.`, 'good', [], { user: true }); c.user.reputation = r2(clamp((c.user.reputation || 0) + 3, 0, 100)); }
    }
  }
  const active = cut.picks.filter((x) => !x.withdrawn);
  const byNation = {};
  for (const pk of active) (byNation[P(c, pk.id).country] = byNation[P(c, pk.id).country] || []).push(pk.id);
  for (const code of NATION_CODES) ev.squads[code] = buildSquad(c, ev, code, byNation[code] || []);
  // user role in the event
  if (c.role === 'coach' && cut.coach && cut.coach.status !== 'declined') { cut.coach.status = 'accepted'; ev.userRole = 'coach'; ev.coachNation = cut.coach.country; ev.userNation = cut.coach.country; }
  else if (userInSquad(c, ev)) ev.userRole = 'player';
  // which nations play: all 16 (games) or the 8 strongest (crown; the user's nation gets the wild card if needed)
  const strength = Object.fromEntries(NATION_CODES.map((code) => [code, squadStrength(c, ev, code) + nation(code).tier * 2]));
  let nations = [...NATION_CODES].sort((a, b) => strength[b] - strength[a] || (a < b ? -1 : 1));
  nations = nations.slice(0, info.nations);
  if (ev.userRole && !nations.includes(ev.userNation)) { nations[nations.length - 1] = ev.userNation; ev.wildCard = ev.userNation; }
  nations.sort((a, b) => strength[b] - strength[a] || (a < b ? -1 : 1));
  ev.nations = nations;
  for (const code of Object.keys(ev.squads)) if (!nations.includes(code)) { for (const id of ev.squads[code]) delete ev.fill[id]; delete ev.squads[code]; }
  ev.strength = Object.fromEntries(nations.map((code) => [code, strength[code]]));
  ev.ovr = Object.fromEntries(nations.map((code) => [code, squadStrength(c, ev, code)]));
  // pools: serpentine seeding
  const poolNames = info.nations === 16 ? ['A', 'B', 'C', 'D'] : ['A', 'B'];
  for (const pn of poolNames) ev.pools[pn] = [];
  nations.forEach((code, i) => { const row = Math.floor(i / poolNames.length); const k = i % poolNames.length; ev.pools[poolNames[row % 2 ? poolNames.length - 1 - k : k]].push(code); });
  const RR = [[[0, 1], [2, 3]], [[0, 2], [1, 3]], [[0, 3], [1, 2]]];
  RR.forEach((pairs, r) => { for (const pn of poolNames) for (const [a, b] of pairs) addMatch(ev, 'p' + (r + 1), ev.pools[pn][a], ev.pools[pn][b], pn); });
  I.event = ev;
  I.cut.shown = I.cut.shown || false;
  c.phase = INTL_PHASE;
  c.pendingMatch = null;
  const un = nation(ev.userNation);
  addNews(c, 'league', `The ${info.name} open! ${nations.length} nations, pools ${poolNames.join(', ')}. Top seeds: ${nations.slice(0, 2).map((x) => nation(x).name).join(' and ')}.`, 'info', []);
  if (ev.userRole === 'player') addNews(c, 'league', `You are in the ${un.name} squad. Pool ${poolOf(ev, ev.userNation)}.`, 'good', [], { user: true });
  else if (ev.userRole === 'coach') addNews(c, 'league', `You lead ${un.name} into the ${info.name}. Pool ${poolOf(ev, ev.userNation)}.`, 'good', [], { user: true });
  else if (!nations.includes(ev.userNation)) addNews(c, 'league', `${un.name} did not make the field of ${nations.length}.`, 'info', [], { user: true });
  return ev;
}

function addMatch(ev, round, home, away, pool = null, slot = null) {
  const m = { id: `${ev.kind[0]}${ev.season}m${++ev.mid}`, round, pool, slot, home, away, played: false, sets: null, setScores: null, winner: null };
  ev.matches.push(m);
  return m;
}
const poolOf = (ev, code) => Object.keys(ev.pools).find((k) => ev.pools[k].includes(code)) || null;
const roundMatches = (ev, round) => ev.matches.filter((m) => m.round === round);

export function poolTable(ev, pn) {
  const rows = ev.pools[pn].map((code) => ({ code, played: 0, wins: 0, losses: 0, setsWon: 0, setsLost: 0, ptsFor: 0, ptsAgainst: 0 }));
  const by = Object.fromEntries(rows.map((r) => [r.code, r]));
  for (const m of ev.matches) {
    if (m.pool !== pn || !m.played) continue;
    const h = by[m.home], a = by[m.away];
    h.played++; a.played++;
    if (m.winner === m.home) { h.wins++; a.losses++; } else { a.wins++; h.losses++; }
    h.setsWon += m.sets[0]; h.setsLost += m.sets[1]; a.setsWon += m.sets[1]; a.setsLost += m.sets[0];
    for (const s of m.setScores) { h.ptsFor += s[0]; h.ptsAgainst += s[1]; a.ptsFor += s[1]; a.ptsAgainst += s[0]; }
  }
  const ratio = (x, y) => (y ? x / y : x ? 99 : 0);
  rows.sort((a, b) => b.wins - a.wins || ratio(b.setsWon, b.setsLost) - ratio(a.setsWon, a.setsLost) || ratio(b.ptsFor, b.ptsAgainst) - ratio(a.ptsFor, a.ptsAgainst)
    || (ev.strength[b.code] || 0) - (ev.strength[a.code] || 0) || (a.code < b.code ? -1 : 1));
  rows.forEach((r, i) => { r.rank = i + 1; });
  return rows;
}

const loserOf = (m) => (m.winner === m.home ? m.away : m.home);

function makeNextRound(c, ev) {
  const next = ev.rounds[ev.ri];
  const pools = Object.keys(ev.pools);
  if (next === 'qf') {
    const t = Object.fromEntries(pools.map((pn) => [pn, poolTable(ev, pn)]));
    // halves: QF1+QF2 -> SF1, QF3+QF4 -> SF2 (A1 and B1 on opposite halves)
    addMatch(ev, 'qf', t.A[0].code, t.B[1].code, null, 1); addMatch(ev, 'qf', t.C[0].code, t.D[1].code, null, 2);
    addMatch(ev, 'qf', t.B[0].code, t.A[1].code, null, 3); addMatch(ev, 'qf', t.D[0].code, t.C[1].code, null, 4);
  } else if (next === 'sf') {
    if (ev.kind === 'games') {
      const q = roundMatches(ev, 'qf').sort((a, b) => a.slot - b.slot);
      addMatch(ev, 'sf', q[0].winner, q[1].winner, null, 1); addMatch(ev, 'sf', q[2].winner, q[3].winner, null, 2);
    } else {
      const t = Object.fromEntries(pools.map((pn) => [pn, poolTable(ev, pn)]));
      addMatch(ev, 'sf', t.A[0].code, t.B[1].code, null, 1); addMatch(ev, 'sf', t.B[0].code, t.A[1].code, null, 2);
    }
  } else if (next === 'medal') {
    const s = roundMatches(ev, 'sf').sort((a, b) => a.slot - b.slot);
    addMatch(ev, 'medal', loserOf(s[0]), loserOf(s[1]), null, 'bronze');
    addMatch(ev, 'medal', s[0].winner, s[1].winner, null, 'gold');
  }
}

const isUserMatch = (ev, m) => !!ev.userRole && (m.home === ev.userNation || m.away === ev.userNation);

function nationalTeam(c, ev, code, ids, alt) {
  const n = nation(code);
  const kit = alt ? awayKit(n) : kitColors(n);
  const nums = new Set();
  const roster = ids.map((id, i) => {
    const p = memberObj(c, ev, id);
    let mod = 1 + (Number(p.form) || 0) * 0.03;
    const e = Math.max(80, Number(p.energy) || 100);
    if (e < 70) mod -= (70 - e) * 0.001;
    const ratings = {};
    for (const k in p.ratings) ratings[k] = r2(clamp(p.ratings[k] * mod, 1, 10));
    let num = p.num || (i + 1);
    while (nums.has(num)) num = (num % 99) + 1;
    nums.add(num);
    return { name: shortName(p.name), num, pos: POSITION_SLOTS[i], look: { ...p.look }, ratings };
  });
  return { id: 'nt-' + code, name: n.name, abbr: code, division: c.division, tagline: ev.name, colors: kit, style: n.style, liberoColor: liberoFor(kit),
    roster, careerIds: [...ids], careerTeamId: null, nation: code };
}

/** A nation's match team (teams.js shape) in the running event, for previews and tests. null if not in the event. */
export function nationalTeamShape(c, code) {
  const ev = c.intl && c.intl.event;
  if (!ev || !ev.squads[code]) return null;
  return nationalTeam(c, ev, code, squadLineup(c, ev, code), false);
}

/** Quick-sim a national match through the league quick sim (temporary teams/players, removed afterwards). */
function simNational(c, ev, m, ctx = {}) {
  const tmpP = [], tmpT = [];
  const L = c.league;
  const mk = (code) => {
    const ids = squadLineup(c, ev, code);
    const tid = 'x:' + code;
    const lineup = {};
    SLOTS.forEach((s, i) => {
      const id = ids[i];
      if (!id) { lineup[s] = null; return; }
      const p = memberObj(c, ev, id);
      const key = 'x:' + id;
      L.players[key] = { id: key, pos: p.pos, ratings: { ...p.ratings }, form: Number(p.form) || 0, energy: Math.max(80, Number(p.energy) || 100), traits: [...(p.traits || [])], injury: null };
      tmpP.push(key);
      lineup[s] = key;
    });
    L.teams[tid] = { id: tid, lineup, chemistry: 62, jumpBoost: 0 };
    tmpT.push(tid);
    return tid;
  };
  let res;
  try {
    const h = mk(m.home), a = mk(m.away);
    const big = m.round === 'medal' || m.round === 'sf' || m.round === 'qf';
    res = simMatch(c, h, a, { stage: big ? 'final' : 'regular', big, bestOf: ctx.bestOf || 5, points: ctx.points || 25, last: ctx.last || 15, start: ctx.start || null });
  } finally {
    for (const k of tmpP) delete L.players[k];
    for (const k of tmpT) delete L.teams[k];
  }
  const lines = {};
  for (const [k, l] of Object.entries(res.lines)) lines[k.slice(2)] = l;
  return { sets: res.sets, setScores: res.setScores, winner: res.sets[0] > res.sets[1] ? m.home : m.away, lines };
}

function applyNational(c, ev, m, r) {
  m.played = true;
  m.sets = [r.sets[0] | 0, r.sets[1] | 0];
  m.setScores = r.setScores.map((s) => [s[0] | 0, s[1] | 0]);
  m.winner = r.winner;
  if (r.real) m.real = true;
  for (const [id, l] of Object.entries(r.lines || {})) {
    if (!memberObj(c, ev, id)) continue;
    const s = ev.stats[id] || (ev.stats[id] = { matches: 0, kills: 0, aces: 0, blocks: 0, digs: 0, assists: 0, errors: 0, points: 0, nation: null });
    s.matches++;
    for (const k of ['kills', 'aces', 'blocks', 'digs', 'assists', 'errors']) s[k] += Math.max(0, Math.round(Number(l[k]) || 0));
    s.points = s.kills + s.aces + s.blocks;
    s.nation = memberObj(c, ev, id).country;
  }
  if (isUserMatch(ev, m)) {
    const won = m.winner === ev.userNation;
    const opp = m.home === ev.userNation ? m.away : m.home;
    const us = m.home === ev.userNation ? m.sets : [m.sets[1], m.sets[0]];
    ev.lastResult = { matchId: m.id, won, score: `${us[0]}-${us[1]}`, opponent: opp, round: m.round };
    addNews(c, 'result', `${ev.short}: ${nation(ev.userNation).name} ${won ? 'beat' : 'lose to'} ${nation(opp).name} ${Math.max(...m.sets)}-${Math.min(...m.sets)} (${ROUND_LABEL[m.round] || m.round}${m.slot === 'gold' ? ', gold-medal match' : m.slot === 'bronze' ? ', bronze match' : ''}).`, won ? 'good' : 'bad', [], { user: true });
  }
}

function finishEvent(c, ev) {
  const I = c.intl;
  const gold = roundMatches(ev, 'medal').find((m) => m.slot === 'gold');
  const bronze = roundMatches(ev, 'medal').find((m) => m.slot === 'bronze');
  ev.medals = { gold: gold.winner, silver: loserOf(gold), bronze: bronze.winner, fourth: loserOf(bronze) };
  // tournament MVP: best line from the champion
  let mvp = null, best = -1;
  for (const [id, s] of Object.entries(ev.stats)) {
    if (s.nation !== ev.medals.gold) continue;
    const sc = s.points + s.digs * 0.3 + s.assists * 0.1 - s.errors * 0.3;
    if (sc > best) { best = sc; mvp = id; }
  }
  ev.mvp = mvp ? { id: mvp, name: memberName(c, ev, mvp), nation: ev.medals.gold, line: statLine(ev.stats[mvp]) } : null;
  for (const medal of MEDALS) {
    const code = ev.medals[medal];
    for (const id of ev.squads[code] || []) {
      const p = P(c, id);
      if (!p) continue;
      p.awards.push({ season: c.season, award: medalAward(ev.kind, medal), intl: medal, kind: ev.kind, nation: code });
      if (p.user) c.user.reputation = r2(clamp((c.user.reputation || 0) + (medal === 'gold' ? 10 : medal === 'silver' ? 6 : 4) * (ev.kind === 'games' ? 1 : 0.6), 0, 100));
    }
  }
  if (mvp && P(c, mvp)) P(c, mvp).awards.push({ season: c.season, award: mvpAward(ev.kind), kind: ev.kind, nation: ev.medals.gold });
  const userMedal = MEDALS.find((md) => ev.medals[md] === ev.userNation) || null;
  ev.userFinish = finishOf(ev, ev.userNation);
  if (ev.userRole && userMedal) {
    const me = userPlayer(c);
    I.medals.push({ season: c.season, kind: ev.kind, name: ev.name, medal: userMedal, nation: ev.userNation, role: ev.userRole,
      line: ev.userRole === 'player' && me && ev.stats[me.id] ? statLine(ev.stats[me.id]) : null });
  }
  I.history.push({ season: c.season, kind: ev.kind, name: ev.name, gold: ev.medals.gold, silver: ev.medals.silver, bronze: ev.medals.bronze,
    mvp: ev.mvp ? ev.mvp.name : null, userNation: ev.userNation, userRole: ev.userRole, userFinish: ev.userFinish });
  if (I.history.length > 40) I.history.splice(0, I.history.length - 40);
  const N = (x) => nation(x).name;
  addNews(c, 'award', `${ev.name}: ${MEDAL_ICON.gold} ${N(ev.medals.gold)}, ${MEDAL_ICON.silver} ${N(ev.medals.silver)}, ${MEDAL_ICON.bronze} ${N(ev.medals.bronze)}.${ev.mvp ? ` MVP: ${ev.mvp.name}.` : ''}`, userMedal && ev.userRole ? 'good' : 'info', []);
  if (ev.userRole && userMedal) addNews(c, 'award', `${MEDAL_ICON[userMedal]} ${MEDAL_LABEL[userMedal]} medal! ${ev.userRole === 'coach' ? `You coached ${N(ev.userNation)}` : `You and ${N(ev.userNation)}`} on the podium at the ${ev.name}.`, 'good', [], { user: true });
  ev.done = true;
}

function finishOf(ev, code) {
  if (!ev.nations.includes(code)) return 'Did not qualify';
  if (ev.medals) {
    if (ev.medals.gold === code) return 'Gold';
    if (ev.medals.silver === code) return 'Silver';
    if (ev.medals.bronze === code) return 'Bronze';
    if (ev.medals.fourth === code) return '4th place';
  }
  if (roundMatches(ev, 'qf').some((m) => m.home === code || m.away === code)) return 'Quarter-finals';
  if (ev.done || ev.ri >= 3) return 'Pool stage';
  return 'Playing';
}
const pl = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const statLine = (s) => (s ? [s.kills ? pl(s.kills, 'kill') : '', s.aces ? pl(s.aces, 'ace') : '', s.blocks ? pl(s.blocks, 'block') : '', s.digs >= 4 ? pl(s.digs, 'dig') : '', s.assists >= 10 ? pl(s.assists, 'assist') : ''].filter(Boolean).slice(0, 3).join(', ') || pl(s.matches, 'match').replace('matchs', 'matches') : '');

/** Play one round (sims the user's match too if it is still open). */
export function playRound(c) {
  const ev = c.intl.event;
  if (!ev || ev.done) return;
  const round = ev.rounds[ev.ri];
  for (const m of roundMatches(ev, round)) if (!m.played) applyNational(c, ev, m, simNational(c, ev, m));
  ev.pending = null;
  ev.ri++;
  if (ev.ri >= ev.rounds.length) { finishEvent(c, ev); return; }
  if (ev.rounds[ev.ri] !== 'p2' && ev.rounds[ev.ri] !== 'p3') makeNextRound(c, ev);
  if (round === 'p3') {
    const adv = Object.keys(ev.pools).flatMap((pn) => poolTable(ev, pn).slice(0, 2).map((r) => r.code));
    if (ev.userRole) addNews(c, 'league', adv.includes(ev.userNation) ? `${nation(ev.userNation).name} are through to the knockout rounds!` : `${nation(ev.userNation).name} are out in the pool stage.`, adv.includes(ev.userNation) ? 'good' : 'bad', [], { user: true });
  }
}

/**
 * Hook for season.advanceWeek in 'offseason-review' and 'offseason-intl'. Returns true when it handled the step:
 * opening the event, or playing a round. Returns false when there is no event this offseason or it is over: the
 * normal offseason step (aging, draft) runs then.
 */
export function intlStep(c) {
  const I = ensureIntl(c);
  if (!I) return false;
  if (c.phase === 'offseason-review') {
    if (!eventKindFor(c.season) || (I.last && I.last.season === c.season) || (I.event && I.event.season === c.season)) return false;
    startEvent(c);
    return true;
  }
  if (c.phase === INTL_PHASE) {
    const ev = I.event;
    if (ev && !ev.done) { playRound(c); return true; }
    closeEvent(c);
    return false;
  }
  return false;
}

/** Keep a compact copy of the finished event and drop the working data. */
function closeEvent(c) {
  const I = c.intl;
  const ev = I.event;
  if (!ev) return;
  if (ev.done) I.last = eventView(c, ev);
  I.event = null;
}

// ------------------------------------------------------------------ user's national match (3D or sim)
/** The user's national-team match in the current round, or null. */
export function intlNextMatch(c) {
  const I = ensureIntl(c);
  const ev = I && I.event;
  if (!ev || ev.done || c.phase !== INTL_PHASE || !ev.userRole) return null;
  const round = ev.rounds[ev.ri];
  const m = roundMatches(ev, round).find((x) => !x.played && (x.home === ev.userNation || x.away === ev.userNation));
  if (!m) return null;
  const opp = m.home === ev.userNation ? m.away : m.home;
  const big = m.slot === 'gold';
  const info = evInfo(ev.kind);
  const me = userPlayer(c);
  return { id: m.id, round, stage: m.round === 'medal' ? (m.slot === 'gold' ? 'gold' : 'bronze') : m.round,
    stageLabel: m.round === 'medal' ? (m.slot === 'gold' ? 'Gold-medal match' : 'Bronze-medal match') : ROUND_LABEL[m.round], pool: m.pool,
    eventName: ev.name, eventKind: ev.kind, venue: big && ev.kind === 'games' ? 'coliseum' : 'indoor', venueName: big ? info.medalVenueName : info.venueName,
    us: { ...nationView(ev.userNation), ovr: (ev.ovr || ev.strength)[ev.userNation] }, opponent: { ...nationView(opp), ovr: (ev.ovr || ev.strength)[opp], name: nation(opp).name, abbr: opp },
    opponentCode: opp, userRole: ev.userRole, userStarting: ev.userRole !== 'player' || !!(me && squadLineup(c, ev, ev.userNation).includes(me.id)) };
}

function matchById(c, id) { const ev = c.intl && c.intl.event; return ev ? ev.matches.find((m) => m.id === id) || null : null; }

/** [userNation, opponent] in the js/data/teams.js team shape (national kits; opponent in the away kit on a clash). */
export function intlMatchTeams(c, matchId) {
  const ev = c.intl && c.intl.event;
  const m = matchById(c, matchId);
  if (!ev || !m || m.played) return null;
  const opp = m.home === ev.userNation ? m.away : m.home;
  const a = squadLineup(c, ev, ev.userNation), b = squadLineup(c, ev, opp);
  ev.pending = { matchId: m.id, ids: [a, b] };
  const ka = kitColors(nation(ev.userNation)), kb = kitColors(nation(opp));
  const clash = contrastRatio(ka.primary, kb.primary) < 1.6;
  return [nationalTeam(c, ev, ev.userNation, a, false), nationalTeam(c, ev, opp, b, clash)];
}

export function intlMatchConfig(c, matchId) {
  const ev = c.intl && c.intl.event;
  const m = matchById(c, matchId);
  const len = c.settings.matchLength;
  const base = len === 'quick' ? { points: 15, lastPoints: 15, bestOf: 1 } : len === 'bo3' ? { points: 25, lastPoints: 15, bestOf: 3 } : { points: 25, lastPoints: 15, bestOf: 1 };
  const big = m && m.slot === 'gold' && ev && ev.kind === 'games';
  const out = { ...base, difficulty: c.settings.difficulty, division: c.division, venue: big ? 'coliseum' : 'indoor', firstServe: m && m.home === (ev && ev.userNation) ? 0 : 1 };
  if (big) { out.eventTitle = evInfo(ev.kind).name.toUpperCase(); out.eventSub = 'GOLD MEDAL MATCH'; }   // the coliseum's banners carry the event name
  return out;
}

export function intlMatchHumans(c) {
  const ev = c.intl && c.intl.event;
  if (ev && ev.userRole === 'player') {
    const me = userPlayer(c);
    return [{ hid: 'me', name: me ? shortName(me.name) : 'You', team: 0, mode: 'lock', pos: me ? me.pos : 'OH' }];
  }
  const lock = c.settings.coachLock;
  return [lock ? { hid: 'me', name: 'Coach', team: 0, mode: 'lock', pos: lock } : { hid: 'me', name: 'Coach', team: 0, mode: 'team' }];
}

const STAT_FIELDS = ['kills', 'aces', 'blocks', 'digs', 'assists', 'errors'];
function cleanLine(x) {
  const l = { kills: 0, aces: 0, blocks: 0, digs: 0, assists: 0, errors: 0 };
  if (x && typeof x === 'object') for (const k of STAT_FIELDS) { const v = Math.round(Number(x[k])); l[k] = Number.isFinite(v) ? clamp(v, 0, 200) : 0; }
  return l;
}

function userResult(ev, m) {
  const userHome = m.home === ev.userNation;
  const us = userHome ? m.sets : [m.sets[1], m.sets[0]];
  return { ok: true, winner: m.winner === ev.userNation ? 0 : 1, sets: us, setScores: m.setScores.map((s) => (userHome ? [...s] : [s[1], s[0]])),
    summary: `${nation(m.winner).name} beat ${nation(loserOf(m)).name} ${Math.max(...m.sets)}-${Math.min(...m.sets)}.`, matchId: m.id };
}

/** Record a real 3D national match. result like recordUserMatch: { winner, sets, setScores, stats?, pstats?, forfeit? } (0 = user nation). */
export function intlRecordMatch(c, matchId, result) {
  const ev = c.intl && c.intl.event;
  const m = matchById(c, matchId);
  if (!ev || !m) return { ok: false, reason: 'No such match' };
  if (m.played) return { ok: false, reason: 'That match is already in the books' };
  if (!result || (result.winner !== 0 && result.winner !== 1)) return { ok: false, reason: 'Result needs winner 0 or 1' };
  const opp = m.home === ev.userNation ? m.away : m.home;
  const ids = ev.pending && ev.pending.matchId === m.id ? ev.pending.ids : [squadLineup(c, ev, ev.userNation), squadLineup(c, ev, opp)];
  const setsIn = Array.isArray(result.sets) ? result.sets.map((x) => clamp(Math.round(Number(x)) || 0, 0, 5)) : [result.winner === 0 ? 1 : 0, result.winner === 1 ? 1 : 0];
  if (setsIn[result.winner] <= setsIn[1 - result.winner]) setsIn[result.winner] = setsIn[1 - result.winner] + 1;
  let ss = Array.isArray(result.setScores) ? result.setScores.filter(Array.isArray).map((s) => [clamp(Math.round(Number(s[0])) || 0, 0, 99), clamp(Math.round(Number(s[1])) || 0, 0, 99)]) : [];
  if (!ss.length) ss = [result.winner === 0 ? [25, 20] : [20, 25]];
  const ps = result.forfeit ? null : result.pstats;
  const fromIndex = (team, ri) => {
    if (!ps) return null;
    if (Array.isArray(ps) && ps.length === 2 && Array.isArray(ps[0])) return ps[team] && ps[team][ri];
    if (Array.isArray(ps)) return ps[team * 7 + ri];
    if (typeof ps === 'object') return ps[team * 7 + ri] ?? ps[String(team * 7 + ri)];
    return null;
  };
  const lines = {};
  for (let team = 0; team < 2; team++) ids[team].forEach((id, ri) => { if (id) lines[id] = cleanLine(fromIndex(team, ri)); });
  const userHome = m.home === ev.userNation;
  applyNational(c, ev, m, { sets: userHome ? setsIn : [setsIn[1], setsIn[0]], setScores: ss.map((s) => (userHome ? s : [s[1], s[0]])),
    winner: result.winner === 0 ? ev.userNation : opp, lines, real: true });
  if (result.forfeit) addNews(c, 'result', `${nation(ev.userNation).name} forfeit the match.`, 'bad', [], { user: true });
  ev.pending = null;
  return { ...userResult(ev, m) };
}

/** Quick-sim the user's national match (opts.from = { sets, score, setScores } user-relative: finish a half-played match). */
export function intlSimulateMatch(c, matchId, opts = {}) {
  const ev = c.intl && c.intl.event;
  const m = matchById(c, matchId);
  if (!ev || !m) return { ok: false, reason: 'No such match' };
  if (m.played) return { ok: false, reason: 'That match is already in the books' };
  const from = opts && opts.from;
  let ctx = {};
  if (from && Array.isArray(from.sets)) {
    const cfg = intlMatchConfig(c, matchId);
    const userHome = m.home === ev.userNation;
    const flip = (a) => (userHome ? [a[0], a[1]] : [a[1], a[0]]);
    const num = (v) => clamp(Math.round(Number(v)) || 0, 0, 60);
    ctx = { bestOf: cfg.bestOf, points: cfg.points, last: cfg.lastPoints, start: { sets: flip(from.sets.map(num)), score: flip((from.score || [0, 0]).map(num)),
      setScores: (Array.isArray(from.setScores) ? from.setScores : []).filter(Array.isArray).map((x) => flip(x.map(num))) } };
  }
  const r = simNational(c, ev, m, ctx);
  if (from) r.real = true;
  applyNational(c, ev, m, r);
  ev.pending = null;
  const out = userResult(ev, m);
  const me = userPlayer(c);
  if (me && r.lines[me.id]) out.myLine = { ...r.lines[me.id] };
  return out;
}

// ------------------------------------------------------------------ views
function matchView(c, m) {
  return { id: m.id, round: m.round, slot: m.slot, pool: m.pool, home: nationView(m.home), away: nationView(m.away), played: m.played,
    sets: m.sets ? [...m.sets] : null, setScores: m.setScores ? m.setScores.map((s) => [...s]) : null, winner: m.winner, label: m.round === 'medal' ? (m.slot === 'gold' ? 'Gold-medal match' : 'Bronze-medal match') : ROUND_LABEL[m.round] };
}

function eventView(c, ev) {
  const me = userPlayer(c);
  const tables = Object.fromEntries(Object.keys(ev.pools).map((pn) => [pn, poolTable(ev, pn).map((r) => ({ ...r, nation: nationView(r.code), isUser: r.code === ev.userNation, strength: (ev.ovr || ev.strength)[r.code] }))]));
  const ko = ev.rounds.filter((r) => !r.startsWith('p')).map((r) => ({ id: r, label: r === 'medal' ? 'Medal matches' : ROUND_LABEL[r], matches: roundMatches(ev, r).map((m) => matchView(c, m)) }));
  const squad = (ev.squads[ev.userNation] || []).map((id) => { const p = memberObj(c, ev, id); return { id, name: p.name, pos: p.pos, ovr: ovr(p), league: !p.fed, isUser: !!p.user, teamAbbr: p.fed ? 'Home pool' : (T(c, p.teamId)?.abbr || 'FA'), line: ev.stats[id] ? statLine(ev.stats[id]) : '' }; });
  return { season: ev.season, kind: ev.kind, name: ev.name, short: ev.short, round: ev.rounds[ev.ri] || 'done', roundLabel: ev.done ? 'Final standings' : ROUND_LABEL[ev.rounds[ev.ri]] || '',
    roundNo: Math.min(ev.ri + 1, ev.rounds.length), rounds: ev.rounds.length, done: !!ev.done, nations: ev.nations.map(nationView), pools: tables, knockout: ko,
    userNation: nationView(ev.userNation), userRole: ev.userRole, userIn: ev.nations.includes(ev.userNation), wildCard: ev.wildCard || null, squad,
    withdrawn: ev.withdrawn.map((w) => ({ ...w })), medals: ev.medals ? Object.fromEntries(Object.entries(ev.medals).map(([k, v]) => [k, nationView(v)])) : null,
    mvp: ev.mvp ? { ...ev.mvp, nation: nationView(ev.mvp.nation) } : null, userFinish: ev.done ? finishOf(ev, ev.userNation) : null,
    userMedal: ev.medals ? (MEDALS.find((md) => ev.medals[md] === ev.userNation) || null) : null,
    userLine: me && ev.stats[me.id] ? statLine(ev.stats[me.id]) : null, lastResult: ev.lastResult ? { ...ev.lastResult, opponent: nationView(ev.lastResult.opponent) } : null,
    blurb: evInfo(ev.kind).blurb };
}

/** The running event (or the last finished one when none runs): pools, bracket, squads, medals. null if none yet. */
export function getIntlEvent(c) {
  const I = ensureIntl(c);
  if (I.event) return eventView(c, I.event);
  return I.last ? JSON.parse(JSON.stringify(I.last)) : null;
}

/** Compact summary for the hub. */
export function hubIntl(c) {
  const I = ensureIntl(c);
  if (c.phase === 'retired') return null;
  const ne = nextEvent(c);
  const out = { event: ne, country: nationView(c.user.country), medals: I.medals.map((x) => ({ ...x, nation: nationView(x.nation) })), phase: c.phase === INTL_PHASE ? 'event' : 'season',
    countryChangesLeft: I.countryChanges, countryAssigned: !!I.countryAssigned, cutSize: CUT_SIZE };
  if (c.role === 'player' && c.userPlayerId) {
    const list = computeRanking(c);
    const r = list.find((x) => P(c, x.id)?.user);
    const prevMap = I.rank && I.rank.season === c.season ? I.rank.prev : null;
    if (r) {
      const tenth = list[CUT_SIZE - 1];
      out.rank = r.rank; out.pts = r.pts; out.move = prevMap && prevMap[r.id] ? prevMap[r.id] - r.rank : 0;
      out.gapToCut = r.rank <= CUT_SIZE ? 0 : Math.max(1, tenth.pts - r.pts + 1);
      out.tenthPts = tenth ? tenth.pts : 0;
    }
  }
  const cut = I.cut && I.cut.season === c.season ? I.cut : null;
  if (cut) out.cut = cutView(c);
  out.status = !cut ? 'chasing' : c.role === 'coach' ? (cut.coach ? `coach-${cut.coach.status}` : 'no-invite') : cut.userStatus || 'chasing';
  if (I.event) out.live = { round: I.event.rounds[I.event.ri] || 'done', roundLabel: I.event.done ? 'Medals decided' : ROUND_LABEL[I.event.rounds[I.event.ri]], done: !!I.event.done,
    userRole: I.event.userRole, userFinish: finishOf(I.event, I.event.userNation), next: intlNextMatch(c) };
  // text for the hub card
  const N = nation(c.user.country).name;
  const evName = ne.name;
  if (I.event) out.text = I.event.done ? `The ${I.event.name} are over.` : I.event.userRole === 'player' ? `You are playing for ${N} at the ${I.event.name}.` : I.event.userRole === 'coach' ? `You coach ${N} at the ${I.event.name}.` : `${N} ${I.event.nations.includes(I.event.userNation) ? 'play' : 'did not qualify'} without you. Follow the ${I.event.name}.`;
  else if (cut && c.role === 'player') out.text = cut.userStatus === 'picked' ? `Called up! You make ${N} for the ${evName}.` : `You finished #${cut.userRank} at the cut. Top ${CUT_SIZE} made it.`;
  else if (cut && c.role === 'coach') out.text = cut.coach ? (cut.coach.status === 'declined' ? 'You turned down the national-team job.' : `${N} want you as head coach for the ${evName}.`) : `No national-team call for you this time. Strong seasons earn an invitation.`;
  else if (c.role === 'player' && out.rank) out.text = out.rank <= CUT_SIZE ? `You're #${out.rank} in the World Ranking. Hold the top ${CUT_SIZE} to make ${N} for the ${evName} (season ${ne.season}).` : `You're #${out.rank} in the World Ranking. Top ${CUT_SIZE} make the national team for the ${evName} (season ${ne.season}).`;
  else if (c.role === 'coach') out.text = `${N} pick their coach for the ${evName} (season ${ne.season}). A title, a final or a 15-win season earns the call.`;
  return out;
}

/** History of the international events: [{ season, name, gold, silver, bronze, mvp, userFinish }] newest first + the user's medals. */
export function intlHistory(c) {
  const I = ensureIntl(c);
  return { events: I.history.map((h) => ({ ...h, gold: nationView(h.gold), silver: nationView(h.silver), bronze: nationView(h.bronze), userNation: nationView(h.userNation) })).reverse(),
    medals: I.medals.map((m) => ({ ...m, nation: nationView(m.nation) })).reverse() };
}

/** Hook for getHub: adds hub.intl and, during the event, the phase label / headline / actions. */
export function decorateHub(c, hub) {
  if (!hub || !c || !c.league) return hub;
  try { hub.intl = hubIntl(c); } catch { hub.intl = null; }
  const ev = c.intl && c.intl.event;
  if (c.phase === INTL_PHASE && ev) {
    hub.phaseLabel = ev.name;
    const nx = intlNextMatch(c);
    hub.headline = ev.done ? `${ev.name}: the medals are decided` : `${ev.name}: ${ROUND_LABEL[ev.rounds[ev.ri]]}`;
    hub.subline = ev.done ? `${nation(ev.medals.gold).name} win gold. ${ev.userRole ? `${nation(ev.userNation).name}: ${finishOf(ev, ev.userNation)}.` : ''}` : (hub.intl && hub.intl.text) || '';
    hub.actions = [{ id: 'advance', label: ev.done ? 'Begin the offseason' : nx ? 'Sim match & next round' : 'Sim the round', primary: true }];
  }
  return hub;
}
