// Spikeline career: schedule, results, standings, playoffs, awards and the week-by-week flow.
import { POSITION_SLOTS } from '../data/teams.js';
import { rnd, rint, chance, clamp, r2, nextId, P, T, teamList, rosterOf, ovr, ovrAt, shuffle, userTeam, userPlayer } from './state.js';
import { REGULAR_WEEKS, COLISEUM_NAME } from './data.js';
import { SLOTS, SLOT_POS, autoLineup, repairLineup, isStarter, lineupOvr } from './league.js';
import { simMatch } from './quicksim.js';
import { shortName, emptyStats, addLine, closeSeasonLine } from './players.js';
import { addNews } from './inbox.js';
import * as progress from './progress.js';
import * as market from './market.js';
import * as pc from './playercareer.js';
import * as cc from './coachcareer.js';
import * as intl from './intl.js'; // [intl]
import * as deals from './deals.js'; // [deals]

const LOCK_RI = { S: 0, OH: 1, MB: 2, OPP: 3, L: 6 };
const STAGE_LABEL = { regular: 'Regular season', qf: 'Quarter-final', sf: 'Semi-final', final: 'Championship Final' };

// ------------------------------------------------------------------ schedule
export function makeSchedule(c) {
  const ids = shuffle(c, [...c.league.order]);
  const n = ids.length;
  const rounds = [];
  const arr = [...ids];
  for (let r = 0; r < n - 1; r++) {
    const games = [];
    for (let i = 0; i < n / 2; i++) {
      const a = arr[i], b = arr[n - 1 - i];
      games.push((r + i) % 2 === 0 ? [a, b] : [b, a]);
    }
    rounds.push(games);
    arr.splice(1, 0, arr.pop());   // circle method: rotate all but the first
  }
  const second = rounds.map((g) => g.map(([h, a]) => [a, h]));
  const all = [...shuffle(c, rounds), ...shuffle(c, second)];
  c.fixtures = [];
  all.forEach((games, w) => {
    for (const [home, away] of games) {
      c.fixtures.push({ id: nextId(c, 'f'), week: w + 1, stage: 'regular', home, away, venue: 'indoor',
        rivalry: T(c, home).rival === away, played: false, result: null });
    }
  });
  // expected wins for coach of the year / board (from preseason strength rank)
  const ranked = teamList(c).map((t) => ({ id: t.id, o: lineupOvr(c, t) })).sort((a, b) => b.o - a.o || (a.id < b.id ? -1 : 1));
  c.seasonInfo = { expected: {}, preRank: {} };
  ranked.forEach((t, i) => { c.seasonInfo.preRank[t.id] = i + 1; c.seasonInfo.expected[t.id] = Math.round(18 - i * 1.25); });
}

export function fixtureById(c, id) { return c.fixtures.find((f) => f.id === id) || null; }

export function userFixtureThisWeek(c) {
  if (!c.userTeamId) return null;
  if (!['regular', 'playoffs', 'final'].includes(c.phase)) return null;
  return c.fixtures.find((f) => f.week === c.week && !f.played && (f.home === c.userTeamId || f.away === c.userTeamId)) || null;
}

// ------------------------------------------------------------------ standings
export function standings(c) {
  const rows = {};
  for (const t of teamList(c)) rows[t.id] = { teamId: t.id, played: 0, wins: 0, losses: 0, setsWon: 0, setsLost: 0, pointsFor: 0, pointsAgainst: 0, leaguePoints: 0, form: [] };
  for (const f of c.fixtures) {
    if (f.stage !== 'regular' || !f.played) continue;
    const r = f.result;
    const h = rows[f.home], a = rows[f.away];
    if (!h || !a) continue;
    h.played++; a.played++;
    h.setsWon += r.sets[0]; h.setsLost += r.sets[1]; a.setsWon += r.sets[1]; a.setsLost += r.sets[0];
    for (const s of r.setScores) { h.pointsFor += s[0]; h.pointsAgainst += s[1]; a.pointsFor += s[1]; a.pointsAgainst += s[0]; }
    const hw = r.winnerId === f.home;
    const W = hw ? h : a, L = hw ? a : h;
    W.wins++; L.losses++;
    const full = r.sets[0] + r.sets[1] >= 3;
    const close = full && Math.min(r.sets[0], r.sets[1]) === 2;
    W.leaguePoints += close ? 2 : 3; L.leaguePoints += close ? 1 : 0;
    W.form.push('W'); L.form.push('L');
  }
  const list = Object.values(rows);
  list.sort((x, y) => y.wins - x.wins || y.leaguePoints - x.leaguePoints
    || (y.setsWon / Math.max(1, y.setsLost)) - (x.setsWon / Math.max(1, x.setsLost))
    || (y.pointsFor / Math.max(1, y.pointsAgainst)) - (x.pointsFor / Math.max(1, x.pointsAgainst))
    || (x.teamId < y.teamId ? -1 : 1));
  list.forEach((r, i) => {
    r.rank = i + 1;
    let s = '', n = 0;
    for (let k = r.form.length - 1; k >= 0; k--) { if (!s) s = r.form[k]; if (r.form[k] === s) n++; else break; }
    r.streak = s ? s + n : '-';
    delete r.form;
  });
  return list;
}

// ------------------------------------------------------------------ user match plumbing
export function nextFixture(c) {
  const f = userFixtureThisWeek(c);
  if (!f) return null;
  const userHome = f.home === c.userTeamId;
  const oppId = userHome ? f.away : f.home;
  const opp = T(c, oppId);
  const st = standings(c).find((r) => r.teamId === oppId);
  let seriesText = null;
  if (f.seriesId && c.playoffs) {
    const s = c.playoffs.series.find((x) => x.id === f.seriesId);
    if (s) {
      const ui = s.high === c.userTeamId ? 0 : 1;
      const my = s.wins[ui], their = s.wins[1 - ui];
      const g = s.games.length;
      seriesText = `${STAGE_LABEL[s.round]}, game ${g} (${my === their ? `series tied ${my}-${their}` : my > their ? `you lead ${my}-${their}` : `you trail ${my}-${their}`})`;
    }
  }
  const team = userTeam(c);
  let userStarting = true, note = '';
  if (c.role === 'player') {
    const me = userPlayer(c);
    userStarting = !!(me && !me.injury && isStarter(c, team, me.id));
    note = !me ? '' : me.injury ? `You are injured (${me.injury.weeks} wk). Simulate this one.` : userStarting ? 'You are in the starting lineup.' : 'Coach has you on the bench. Play to come in as a starter, or simulate.';
  }
  return {
    id: f.id, week: f.week, stage: f.stage, stageLabel: STAGE_LABEL[f.stage], venue: f.venue,
    venueName: f.venue === 'coliseum' ? COLISEUM_NAME : T(c, f.home).arena,
    home: f.home, away: f.away, userHome, opponentId: oppId,
    opponent: { name: opp.name, abbr: opp.abbr, colors: { ...opp.colors }, style: opp.style, liberoColor: opp.liberoColor, ovr: lineupOvr(c, opp), record: st && f.stage === 'regular' ? `${st.wins}-${st.losses}` : (st ? `${st.wins}-${st.losses}` : '0-0') },
    rivalry: !!f.rivalry, seriesText, userStarting, note,
  };
}

function matchRoster(c, team, forceUser) {
  const ids = SLOTS.map((s) => team.lineup[s]);
  if (forceUser) {
    const me = userPlayer(c);
    if (me && me.teamId === team.id) {
      const ri = LOCK_RI[me.pos] ?? 1;
      const cur = ids.indexOf(me.id);
      if (cur !== ri) { if (cur >= 0) ids[cur] = ids[ri]; ids[ri] = me.id; }
    }
  }
  // fill holes (never empty)
  const used = new Set(ids.filter(Boolean));
  for (let i = 0; i < 7; i++) {
    if (P(c, ids[i])) continue;
    const pos = SLOT_POS[SLOTS[i]];
    const cand = rosterOf(c, team.id).filter((p) => !used.has(p.id)).sort((a, b) => ovrAt(b, pos) - ovrAt(a, pos))[0];
    if (cand) { ids[i] = cand.id; used.add(cand.id); }
  }
  return ids;
}

function teamForMatch(c, team, ids) {
  const nums = new Set();
  const roster = ids.map((id, i) => {
    const p = P(c, id);
    let mod = 1 + p.form * 0.03;
    if (p.energy < 70) mod -= (70 - p.energy) * 0.001;
    const ratings = {};
    for (const k in p.ratings) ratings[k] = r2(clamp(p.ratings[k] * mod, 1, 10));
    let num = p.num;
    while (nums.has(num)) num = (num % 99) + 1;
    nums.add(num);
    return { name: shortName(p.name), num, pos: POSITION_SLOTS[i], look: { ...p.look }, ratings };
  });
  return {
    id: team.id, name: team.name, abbr: team.abbr, division: c.division, tagline: team.tagline || '',
    colors: { ...team.colors }, style: team.style, liberoColor: team.liberoColor, roster,
    careerIds: [...ids], careerTeamId: team.id,
    // [bench] the rest of the squad, seated on the bench in the 3D match (renderer only, not in the sim)
    bench: rosterOf(c, team.id).filter((p) => !ids.includes(p.id)).sort((a, b) => ovr(b) - ovr(a)).slice(0, 7).map((p) => { // [bench]
      let num = p.num; while (nums.has(num)) num = (num % 99) + 1; nums.add(num); // [bench]
      return { name: shortName(p.name), num, pos: p.pos, look: { ...p.look } }; // [bench]
    }), // [bench]
  };
}

export function matchTeams(c, fixture) {
  const f = typeof fixture === 'string' ? fixtureById(c, fixture) : fixtureById(c, fixture && fixture.id);
  if (!f) return null;
  const uid = c.userTeamId;
  const oppId = f.home === uid ? f.away : f.home;
  const ut = T(c, f.home === uid || f.away === uid ? uid : f.home), ot = T(c, f.home === uid || f.away === uid ? oppId : f.away);
  repairLineup(c, ut); repairLineup(c, ot);
  const a = matchRoster(c, ut, c.role === 'player'), b = matchRoster(c, ot, false);
  c.pendingMatch = { fixtureId: f.id, ids: [a, b], teams: [ut.id, ot.id] };
  return [teamForMatch(c, ut, a), teamForMatch(c, ot, b)];
}

export function matchConfig(c, fixture) {
  const f = typeof fixture === 'string' ? fixtureById(c, fixture) : fixtureById(c, fixture && fixture.id);
  const len = c.settings.matchLength;
  const base = len === 'quick' ? { points: 15, lastPoints: 15, bestOf: 1 } : len === 'bo3' ? { points: 25, lastPoints: 15, bestOf: 3 } : { points: 25, lastPoints: 15, bestOf: 1 };
  return { ...base, difficulty: c.settings.difficulty, division: c.division, venue: f && f.venue === 'coliseum' ? 'coliseum' : 'indoor', firstServe: f && f.home === c.userTeamId ? 0 : 1 };
}

export function matchHumans(c) {
  if (c.role === 'player') {
    const me = userPlayer(c);
    return [{ hid: 'me', name: me ? shortName(me.name) : 'You', team: 0, mode: 'lock', pos: me ? me.pos : 'OH' }];
  }
  const lock = c.settings.coachLock;
  return [lock ? { hid: 'me', name: 'Coach', team: 0, mode: 'lock', pos: lock } : { hid: 'me', name: 'Coach', team: 0, mode: 'team' }];
}

const STAT_FIELDS = ['kills', 'aces', 'blocks', 'digs', 'assists', 'errors'];
function cleanLine(x) {
  const l = { kills: 0, aces: 0, blocks: 0, digs: 0, assists: 0, errors: 0, points: 0 };
  if (x && typeof x === 'object') for (const k of STAT_FIELDS) { const v = Math.round(Number(x[k])); l[k] = Number.isFinite(v) ? clamp(v, 0, 200) : 0; }
  l.points = l.kills + l.aces + l.blocks;
  return l;
}

/** Spread team totals over starters when the real match gives no per-player stats. */
function estimateLines(ids, ts) {
  const w = { kills: [0, 0.27, 0.13, 0.28, 0.25, 0.07, 0], aces: [0.17, 0.17, 0.16, 0.17, 0.17, 0.16, 0], blocks: [0.08, 0.1, 0.3, 0.2, 0.1, 0.22, 0],
    digs: [0.12, 0.17, 0.05, 0.08, 0.17, 0.03, 0.38], errors: [0.14, 0.2, 0.14, 0.2, 0.18, 0.14, 0] };
  const lines = {};
  ids.forEach((id, i) => {
    const l = { kills: 0, aces: 0, blocks: 0, digs: 0, assists: 0, errors: 0, points: 0 };
    for (const k of Object.keys(w)) l[k] = Math.round((Number(ts && ts[k]) || 0) * w[k][i]);
    if (i === 0) l.assists = Math.round((Number(ts && ts.kills) || 0) * 0.85);
    l.points = l.kills + l.aces + l.blocks;
    lines[id] = l;
  });
  return lines;
}

export function recordUserMatch(c, fixtureId, result) {
  const f = fixtureById(c, fixtureId);
  if (!f) return { ok: false, reason: 'No such match' };
  if (f.played) return { ok: false, reason: 'That match is already in the books' };
  if (!result || (result.winner !== 0 && result.winner !== 1)) return { ok: false, reason: 'Result needs winner 0 or 1' };
  const uid = c.userTeamId;
  if (result.forfeit) {
    result = { ...result, winner: 1, pstats: null, stats: null };
    for (const p of rosterOf(c, uid)) p.morale = r2(clamp(p.morale - 3, 0, 100));
    addNews(c, 'result', `${T(c, uid).name} forfeit the match. The fans are not happy.`, 'bad', [uid]);
  }
  const oppId = f.home === uid ? f.away : f.home;
  let ids = c.pendingMatch && c.pendingMatch.fixtureId === f.id ? c.pendingMatch.ids : null;
  if (!ids) { const ut = T(c, uid), ot = T(c, oppId); ids = [matchRoster(c, ut, c.role === 'player'), matchRoster(c, ot, false)]; }
  const setsIn = Array.isArray(result.sets) ? result.sets.map((x) => clamp(Math.round(Number(x)) || 0, 0, 5)) : [result.winner === 0 ? 1 : 0, result.winner === 1 ? 1 : 0];
  if (setsIn[result.winner] <= setsIn[1 - result.winner]) { setsIn[result.winner] = setsIn[1 - result.winner] + 1; }
  let ss = Array.isArray(result.setScores) ? result.setScores.filter((s) => Array.isArray(s)).map((s) => [clamp(Math.round(Number(s[0])) || 0, 0, 99), clamp(Math.round(Number(s[1])) || 0, 0, 99)]) : [];
  if (!ss.length) ss = [result.winner === 0 ? [25, 20] : [20, 25]];
  // per-player lines
  const lines = {};
  const ps = result.pstats;
  const fromIndex = (team, ri) => {
    if (!ps) return null;
    if (Array.isArray(ps) && ps.length === 2 && Array.isArray(ps[0])) return ps[team] && ps[team][ri];
    if (Array.isArray(ps)) return ps[team * 7 + ri];
    if (typeof ps === 'object') return ps[team * 7 + ri] ?? ps[String(team * 7 + ri)];
    return null;
  };
  for (let team = 0; team < 2; team++) {
    const has = ps && ids[team].some((_, ri) => fromIndex(team, ri));
    if (has) ids[team].forEach((id, ri) => { lines[id] = cleanLine(fromIndex(team, ri)); });
    else Object.assign(lines, estimateLines(ids[team], result.stats && result.stats[team]));
  }
  // map user-relative (0 = user) to home/away
  const userHome = f.home === uid;
  const res = {
    homeId: f.home, awayId: f.away,
    sets: userHome ? setsIn : [setsIn[1], setsIn[0]],
    setScores: ss.map((s) => (userHome ? s : [s[1], s[0]])),
    winnerId: result.winner === 0 ? uid : oppId,
    lines, starters: userHome ? ids : [ids[1], ids[0]], real: true,
  };
  applyResult(c, f, res);
  c.pendingMatch = null;
  return { ok: true, summary: c.lastResult.summary, result: c.lastResult };
}

export function simulateUserMatch(c, fixtureId, opts = {}) {
  const f = fixtureById(c, fixtureId);
  if (!f) return { ok: false, reason: 'No such match' };
  if (f.played) return { ok: false, reason: 'That match is already in the books' };
  const uid = c.userTeamId;
  const userHome = f.home === uid;
  let res;
  const from = opts && opts.from;
  if (from && Array.isArray(from.sets) && (f.home === uid || f.away === uid)) {
    // finish a match the user left half-way, under the rules it was being played with
    const cfg = matchConfig(c, f);
    const flip = (a) => (userHome ? [a[0], a[1]] : [a[1], a[0]]);
    const num = (v) => clamp(Math.round(Number(v)) || 0, 0, 60);
    const start = { sets: flip(from.sets.map(num)), score: flip((from.score || [0, 0]).map(num)),
      setScores: (Array.isArray(from.setScores) ? from.setScores : []).filter(Array.isArray).map((x) => flip(x.map(num))) };
    repairLineup(c, T(c, f.home)); repairLineup(c, T(c, f.away));
    res = simMatch(c, f.home, f.away, { stage: f.stage, big: f.stage !== 'regular', bestOf: cfg.bestOf, points: cfg.points, last: cfg.lastPoints, start });
    res.real = true;
    applyResult(c, f, res);
  } else res = playFixture(c, f);
  const lr = c.lastResult;
  return { ok: true, winner: res.winnerId === uid ? 0 : 1, sets: userHome ? res.sets : [res.sets[1], res.sets[0]],
    setScores: res.setScores.map((s) => (userHome ? s : [s[1], s[0]])),
    stats: userHome ? res.teamStats : [res.teamStats[1], res.teamStats[0]], summary: lr ? lr.summary : '', topPerformers: lr ? lr.topPerformers : [] };
}

function playFixture(c, f) {
  repairLineup(c, T(c, f.home)); repairLineup(c, T(c, f.away));
  const big = f.stage !== 'regular';
  const res = simMatch(c, f.home, f.away, { stage: f.stage, big });
  applyResult(c, f, res);
  return res;
}

function lineText(l) {
  const parts = [];
  const n = (v, w) => `${v} ${w}${v === 1 ? '' : 's'}`;
  if (l.kills) parts.push(n(l.kills, 'kill'));
  if (l.aces) parts.push(n(l.aces, 'ace'));
  if (l.blocks) parts.push(n(l.blocks, 'block'));
  if (l.assists >= 10) parts.push(n(l.assists, 'assist'));
  if (l.digs >= 5) parts.push(n(l.digs, 'dig'));
  return parts.slice(0, 3).join(', ') || 'steady game';
}
export { lineText };

/** Apply any match result (sim or real) to stats, standings data, morale, energy, injuries, money and news. */
export function applyResult(c, f, res) {
  f.played = true;
  f.result = { sets: res.sets, setScores: res.setScores, winnerId: res.winnerId };
  if (f.stage === 'final') f.lastLines = res.lines;
  const home = T(c, f.home), away = T(c, f.away);
  const starters = new Set([...(res.starters?.[0] || []), ...(res.starters?.[1] || [])]);
  const nSets = res.sets[0] + res.sets[1];
  for (const team of [home, away]) {
    const won = res.winnerId === team.id;
    for (const p of rosterOf(c, team.id)) {
      let l = res.lines[p.id];
      const st = starters.has(p.id);
      // the user's athlete off the bench: sometimes subs in for a few rotations
      if (!st && !l && p.user && !p.injury && chance(c, 0.4)) {
        const k = p.pos === 'L' || p.pos === 'S' ? 0 : rint(c, 0, 4);
        l = { kills: k, aces: rint(c, 0, 1), blocks: p.pos === 'MB' ? rint(c, 0, 2) : 0, digs: rint(c, 0, p.pos === 'L' ? 5 : 2), assists: p.pos === 'S' ? rint(c, 2, 9) : 0, errors: rint(c, 0, 1), points: 0 };
        l.points = l.kills + l.aces + l.blocks;
        res.lines[p.id] = l;
      }
      if (st || l) {
        const line = { matches: 1, starts: st ? 1 : 0, ...(l || {}) };
        addLine(p.stats.season, line); addLine(p.stats.career, line);
        if (f.stage !== 'regular') { p.stats.playoffs = p.stats.playoffs || emptyStats(); addLine(p.stats.playoffs, line); }
        const drain = (res.real ? 8 : 6) + nSets * 2.5;
        p.energy = r2(clamp(p.energy - drain * progress.fatigueMult(c, p), 0, 100));
        const perf = l ? (l.points + l.digs * 0.3 + l.assists * 0.08 - l.errors * 0.6) / Math.max(1, nSets) : 0;
        const exp = p.pos === 'L' ? 1.6 : p.pos === 'S' ? 1.4 : p.pos === 'MB' ? 2.2 : 3.0;
        const swing = p.traits.includes('hothead') ? 0.5 : 0.3;
        p.form = r2(clamp(p.form * 0.7 + clamp((perf - exp) / 3, -1, 1) * swing + (won ? 0.05 : -0.05), -1, 1));
        progress.maybeInjure(c, p, team, f.stage !== 'regular' ? 1.1 : 1);
      }
      p.morale = r2(clamp(p.morale + (won ? 1.5 : -1.5) + (st ? 0.3 : -0.4), 0, 100));
    }
    team.fanbase = r2(clamp(team.fanbase + (won ? 0.35 : -0.25) + (f.rivalry && won ? 0.4 : 0), 20, 100));
  }
  // gate money
  const gate = f.venue === 'coliseum' ? 400000 : Math.round(45000 + home.fanbase * 500) * (f.stage === 'regular' ? 1 : 2);
  home.cash += gate; home.revenueSeason += gate;
  if (f.venue === 'coliseum') { away.cash += gate; away.revenueSeason += gate; }
  const winner = T(c, res.winnerId), loser = res.winnerId === home.id ? away : home;
  const score = `${Math.max(...res.sets)}-${Math.min(...res.sets)}`;
  const involvesUser = home.id === c.userTeamId || away.id === c.userTeamId;
  // top performers
  const perfs = Object.entries(res.lines).map(([id, l]) => ({ id, l, p: P(c, id) })).filter((x) => x.p)
    .sort((a, b) => (b.l.points + b.l.digs * 0.3) - (a.l.points + a.l.digs * 0.3));
  const top = perfs.slice(0, 3).map((x) => ({ playerId: x.id, name: x.p.name, team: T(c, x.p.teamId)?.abbr || '', line: lineText(x.l) }));
  const hw = res.winnerId === home.id;
  const setTxt = res.setScores.map((s) => (hw ? s : [s[1], s[0]]).join('-')).join(', ');
  const summary = `${winner.name} beat ${loser.name} ${score} (${setTxt}).` + (top[0] ? ` ${top[0].name}: ${top[0].line}.` : '');
  if (involvesUser) {
    const uWon = res.winnerId === c.userTeamId;
    c.lastResult = { fixtureId: f.id, week: f.week, stage: f.stage, won: uWon, score, setScores: res.setScores, summary, topPerformers: top,
      opponent: (home.id === c.userTeamId ? away : home).name };
    addNews(c, 'result', summary, uWon ? 'good' : 'bad', [home.id, away.id]);
    if (c.role === 'player') pc.afterUserMatch(c, f, res);
    else cc.afterUserMatch(c, f, res);
  } else if (f.rivalry && chance(c, 0.5)) {
    addNews(c, 'result', `Rivalry night: ${summary}`, 'info', [home.id, away.id]);
  } else if (f.stage !== 'regular') {
    addNews(c, 'playoffs', summary, 'info', [home.id, away.id]);
  }
}

// ------------------------------------------------------------------ playoffs
function startPlayoffs(c) {
  const table = standings(c);
  const seeds = table.slice(0, 8).map((r) => r.teamId);
  c.playoffs = { round: 'qf', seeds, series: [], championId: null, runnerUpId: null, finalId: null };
  const pairs = [[0, 7], [3, 4], [1, 6], [2, 5]];
  pairs.forEach(([a, b], i) => c.playoffs.series.push({ id: 'qf' + (i + 1), round: 'qf', high: seeds[a], low: seeds[b], seedHigh: a + 1, seedLow: b + 1, wins: [0, 0], games: [], winnerId: null }));
  c.phase = 'playoffs';
  const uSeed = seeds.indexOf(c.userTeamId);
  addNews(c, 'playoffs', `Playoffs set: ${T(c, seeds[0]).name} take the top seed.` + (c.userTeamId ? (uSeed >= 0 ? ` You are seed ${uSeed + 1}.` : ' Your team missed the cut.') : ''), uSeed >= 0 ? 'good' : 'info', seeds);
  scheduleSeriesGames(c);
}

function scheduleSeriesGames(c) {
  const po = c.playoffs;
  for (const s of po.series) {
    if (s.round !== po.round || s.winnerId) continue;
    const g = s.games.length + 1;
    const isFinal = s.round === 'final';
    const home = g === 2 ? s.low : s.high, away = g === 2 ? s.high : s.low;
    const f = { id: nextId(c, 'f'), week: c.week, stage: s.round, home, away, venue: isFinal ? 'coliseum' : 'indoor',
      rivalry: T(c, home).rival === away, played: false, result: null, seriesId: s.id, game: g };
    c.fixtures.push(f);
    s.games.push(f.id);
  }
}

function afterPlayoffWeek(c) {
  const po = c.playoffs;
  for (const s of po.series) {
    if (s.round !== po.round || s.winnerId) continue;
    const f = fixtureById(c, s.games[s.games.length - 1]);
    if (!f || !f.played) continue;
    if (f.result.winnerId === s.high) s.wins[0]++; else s.wins[1]++;
    const need = s.round === 'final' ? 1 : 2;
    if (s.wins[0] >= need) s.winnerId = s.high; else if (s.wins[1] >= need) s.winnerId = s.low;
    if (s.winnerId) {
      const loser = s.winnerId === s.high ? s.low : s.high;
      if (s.round !== 'final') addNews(c, 'playoffs', `${T(c, s.winnerId).name} win the ${STAGE_LABEL[s.round].toLowerCase()} series ${Math.max(...s.wins)}-${Math.min(...s.wins)} over ${T(c, loser).name}.`, s.winnerId === c.userTeamId ? 'good' : loser === c.userTeamId ? 'bad' : 'info', [s.high, s.low]);
    }
  }
  const open = po.series.filter((s) => s.round === po.round && !s.winnerId);
  if (open.length) { c.week++; scheduleSeriesGames(c); return; }
  const done = po.series.filter((s) => s.round === po.round);
  if (po.round === 'qf') {
    const w = done.map((s) => s.winnerId);
    const seedOf = (id) => po.seeds.indexOf(id) + 1;
    const mk = (a, b, i) => { const [hi, lo] = seedOf(a) < seedOf(b) ? [a, b] : [b, a]; po.series.push({ id: 'sf' + i, round: 'sf', high: hi, low: lo, seedHigh: seedOf(hi), seedLow: seedOf(lo), wins: [0, 0], games: [], winnerId: null }); };
    mk(w[0], w[1], 1); mk(w[2], w[3], 2);
    po.round = 'sf'; c.week++; scheduleSeriesGames(c);
  } else if (po.round === 'sf') {
    const [a, b] = done.map((s) => s.winnerId);
    const seedOf = (id) => po.seeds.indexOf(id) + 1;
    const [hi, lo] = seedOf(a) < seedOf(b) ? [a, b] : [b, a];
    po.series.push({ id: 'final', round: 'final', high: hi, low: lo, seedHigh: seedOf(hi), seedLow: seedOf(lo), wins: [0, 0], games: [], winnerId: null });
    po.round = 'final'; c.phase = 'final'; c.week++;
    scheduleSeriesGames(c);
    po.finalId = po.series[po.series.length - 1].games[0];
    addNews(c, 'playoffs', `The Championship Final is set: ${T(c, hi).name} vs ${T(c, lo).name} at the ${COLISEUM_NAME}. Sold out.`, [hi, lo].includes(c.userTeamId) ? 'good' : 'info', [hi, lo]);
  } else {
    const fin = done[0];
    po.championId = fin.winnerId; po.runnerUpId = fin.winnerId === fin.high ? fin.low : fin.high;
    endSeason(c);
  }
}

// ------------------------------------------------------------------ season end
function awardScore(c, p, wins) {
  const s = p.stats.season;
  return s.points + s.digs * 0.35 + s.assists * 0.12 + wins * 2.2 + ovr(p) * 0.6 - s.errors * 0.2;
}

function computeAwards(c) {
  const table = standings(c);
  const winsOf = {}; table.forEach((r) => { winsOf[r.teamId] = r.wins; });
  const pool = Object.values(c.league.players).filter((p) => p.teamId && p.stats.season.matches >= 8);
  const best = (list, f) => list.reduce((b, p) => (!b || f(p) > f(b) ? p : b), null);
  const view = (p, line) => p ? { playerId: p.id, name: p.name, teamName: T(c, p.teamId)?.name || '', line } : null;
  const ln = (p) => { const s = p.stats.season; return `${s.points} pts, ${s.kills} kills, ${s.aces} aces, ${s.blocks} blocks, ${s.digs} digs`; };
  const mvp = best(pool, (p) => awardScore(c, p, winsOf[p.teamId] || 0));
  const setter = best(pool.filter((p) => p.pos === 'S'), (p) => p.stats.season.assists * 0.1 + (winsOf[p.teamId] || 0) + ovr(p) * 0.5);
  const libero = best(pool.filter((p) => p.pos === 'L'), (p) => p.stats.season.digs * 0.4 + ovr(p) * 0.6 + (winsOf[p.teamId] || 0));
  const rookie = best(pool.filter((p) => p.rookieSeason === c.season), (p) => awardScore(c, p, winsOf[p.teamId] || 0));
  const scorer = best(pool, (p) => p.stats.season.points);
  let coy = null, coyD = -1e9;
  for (const r of table) { const d = r.wins - (c.seasonInfo?.expected?.[r.teamId] ?? 11); if (d > coyD) { coyD = d; coy = r.teamId; } }
  // finals MVP: best line in the final from the champion
  let fmvp = null;
  const fin = c.playoffs?.finalId ? fixtureById(c, c.playoffs.finalId) : null;
  if (fin && fin.lastLines) {
    let bs = -1;
    for (const [id, l] of Object.entries(fin.lastLines)) { const p = P(c, id); if (p && p.teamId === c.playoffs.championId) { const s = l.points + l.digs * 0.3 + l.assists * 0.1; if (s > bs) { bs = s; fmvp = { p, l }; } } }
  }
  const coyTeam = T(c, coy);
  const aw = {
    season: c.season,
    mvp: mvp && view(mvp, ln(mvp)),
    bestSetter: setter && view(setter, `${setter.stats.season.assists} assists`),
    bestLibero: libero && view(libero, `${libero.stats.season.digs} digs`),
    rookie: rookie && view(rookie, ln(rookie)),
    topScorer: scorer && view(scorer, `${scorer.stats.season.points} points`),
    coachOfYear: coyTeam ? { name: c.role === 'coach' && coy === c.userTeamId ? (c.user.coachName || 'You') : coyTeam.coach.name, teamName: coyTeam.name, teamId: coy, line: `${winsOf[coy]} wins`, isUser: c.role === 'coach' && coy === c.userTeamId } : null,
    finalsMvp: fmvp ? view(fmvp.p, lineText(fmvp.l)) : null,
  };
  const give = (p, label) => { if (p) { p.awards.push({ season: c.season, award: label }); } };
  give(mvp, 'MVP'); give(setter, 'Best Setter'); give(libero, 'Best Libero'); give(rookie, 'Rookie of the Year'); give(scorer, 'Top Scorer');
  if (fmvp) give(fmvp.p, 'Finals MVP');
  c.history.awards.push(aw);
  if (c.history.awards.length > 40) c.history.awards.splice(0, c.history.awards.length - 40);
  // records
  const rec = c.history.records;
  for (const k of ['kills', 'aces', 'blocks', 'digs', 'assists', 'points']) {
    const top = best(pool, (p) => p.stats.season[k]);
    if (top && (!rec[k] || top.stats.season[k] > rec[k].value)) {
      rec[k] = { label: `Most ${k} in a season`, value: top.stats.season[k], holder: top.name, season: c.season, playerId: top.id };
      if (c.season > 1) addNews(c, 'league', `League record! ${top.name} sets a new single-season mark with ${top.stats.season[k]} ${k}.`, top.user ? 'good' : 'info', [top.teamId]);
    }
  }
  const bestRec = table[0];
  if (!rec.wins || bestRec.wins > rec.wins.value) rec.wins = { label: 'Most wins in a season', value: bestRec.wins, holder: T(c, bestRec.teamId).name, season: c.season };
  return aw;
}

function endSeason(c) {
  const po = c.playoffs;
  const champ = T(c, po.championId), runner = T(c, po.runnerUpId);
  const fin = fixtureById(c, po.finalId);
  const score = fin ? `${Math.max(...fin.result.sets)}-${Math.min(...fin.result.sets)}` : '';
  const aw = computeAwards(c);
  champ.prestige = clamp(champ.prestige + 8, 0, 100); champ.fanbase = clamp(champ.fanbase + 5, 20, 100);
  for (const p of rosterOf(c, champ.id)) { p.awards.push({ season: c.season, award: 'Champion' }); p.morale = clamp(p.morale + 10, 0, 100); }
  c.history.champions.push({ season: c.season, teamId: champ.id, teamName: champ.name, runnerUpId: runner.id, runnerUp: runner.name, score, finalsMvp: aw.finalsMvp ? aw.finalsMvp.name : null });
  addNews(c, 'playoffs', `${champ.name} are the ${c.league.name} champions! They beat ${runner.name} ${score} in the ${COLISEUM_NAME}.` + (aw.finalsMvp ? ` Finals MVP: ${aw.finalsMvp.name}.` : ''), champ.id === c.userTeamId ? 'good' : runner.id === c.userTeamId ? 'bad' : 'info', [champ.id, runner.id]);
  if (aw.mvp) addNews(c, 'award', `Season ${c.season} MVP: ${aw.mvp.name} (${aw.mvp.teamName}), ${aw.mvp.line}.`, P(c, aw.mvp.playerId)?.user ? 'good' : 'info', [P(c, aw.mvp.playerId)?.teamId].filter(Boolean));
  const table = standings(c);
  const ur = table.find((r) => r.teamId === c.userTeamId);
  c.history.seasons.push({ season: c.season, champion: champ.name, championId: champ.id, mvp: aw.mvp ? aw.mvp.name : null,
    userTeam: T(c, c.userTeamId)?.name || null, userRecord: ur ? `${ur.wins}-${ur.losses}` : null, userFinish: finishLabel(c, c.userTeamId), userRank: ur ? ur.rank : null });
  if (c.history.seasons.length > 60) c.history.seasons.splice(0, c.history.seasons.length - 60);
  c.phase = 'offseason-review';
  if (c.role === 'player') pc.seasonEnd(c, aw); else cc.seasonEnd(c, aw);
  deals.seasonEnd(c, aw); // [deals] last bonuses, key terms (missed = cut), renewals
}

export function finishLabel(c, teamId) {
  const po = c.playoffs;
  if (!po || !teamId) return '';
  if (po.championId === teamId) return 'Champions';
  if (po.runnerUpId === teamId) return 'Runner-up';
  if (po.series.some((s) => s.round === 'sf' && (s.high === teamId || s.low === teamId))) return 'Semi-finals';
  if (po.series.some((s) => s.round === 'qf' && (s.high === teamId || s.low === teamId))) return 'Quarter-finals';
  const r = standings(c).find((x) => x.teamId === teamId);
  return r ? `Missed playoffs (${r.rank}th)` : '';
}

// ------------------------------------------------------------------ new season
export function startNextSeason(c) {
  c.season++;
  c.week = 0;
  c.phase = 'preseason';
  c.playoffs = null;
  c.lastResult = null;
  c.pendingMatch = null;
  for (const t of teamList(c)) {
    t.revenueSeason = 0; t.expensesSeason = 0;
    t.jumpBoost = 0;
    for (const p of rosterOf(c, t.id)) { p.history.push({ season: c.season, teamId: t.id }); if (p.history.length > 8 && !p.user) p.history.splice(0, p.history.length - 8); }
    repairLineup(c, t);
    if (t.id !== c.userTeamId || c.role === 'player') autoLineup(c, t);
  }
  makeSchedule(c);
  market.makeDraftClass(c);
  if (c.role === 'player') pc.seasonStart(c); else cc.seasonStart(c);
  if (c.role === 'coach') deals.seasonStart(c); // [deals] (player: pc.seasonStart calls it)
  addNews(c, 'league', `Season ${c.season} of the ${c.league.name} is about to start.`, 'info', []);
}

// ------------------------------------------------------------------ the weekly step
export function advanceWeek(c) {
  const before = c.news.length ? c.news[c.news.length - 1].id : null;
  const phase = c.phase;
  if (phase === 'retired') return { ok: true, events: [], phase };
  if (phase === 'preseason') {
    if (c.role === 'player') pc.ensureTeam(c); else cc.ensureTeam(c);
    c.phase = 'regular'; c.week = 1;
    for (const t of teamList(c)) repairLineup(c, t);
  } else if (phase === 'regular' || phase === 'playoffs' || phase === 'final') {
    const uf = userFixtureThisWeek(c);
    if (uf) simulateUserMatch(c, uf.id);
    for (const f of c.fixtures) if (f.week === c.week && !f.played) playFixture(c, f);
    weekly(c);
    if (phase === 'regular') {
      if (c.week >= REGULAR_WEEKS) { c.week++; startPlayoffs(c); } else c.week++;
    } else afterPlayoffWeek(c);
  } else if ((phase === 'offseason-review' || phase === intl.INTL_PHASE) && intl.intlStep(c)) { // [intl] the international event opens / plays a round
  } else if (phase === 'offseason-review' || phase === intl.INTL_PHASE) { // [intl] (was: phase === 'offseason-review')
    progress.offseasonAging(c);
    market.startDraft(c);
  } else if (phase === 'offseason-draft') {
    market.finishDraft(c);
    market.startFreeAgency(c);
    if (c.role === 'player') pc.freeAgencyStart(c); else cc.freeAgencyStart(c);
  } else if (phase === 'offseason-freeagency') {
    if (c.role === 'player') pc.freeAgencyEnd(c); else cc.freeAgencyEnd(c);
    market.finishFreeAgency(c);
    startNextSeason(c);
  }
  intl.afterAdvance(c, phase); // [intl] weekly World Ranking snapshot, the national-team cut, countries for new players
  const idx = before ? c.news.findIndex((n) => n.id === before) + 1 : 0;
  const events = c.news.slice(idx).map((n) => ({ kind: n.kind, text: n.text, tone: n.tone }));
  return { ok: true, events, phase: c.phase };
}

function weekly(c) {
  progress.weeklyTraining(c);
  progress.weeklyFinances(c);
  market.weeklyMarket(c);
  if (c.role === 'player') pc.weekly(c); else cc.weekly(c);
  deals.weekly(c); // [deals] duties, followers, bonuses, offers, press
  for (const t of teamList(c)) {
    if (t.id === c.userTeamId && c.role === 'coach') {
      const ch = repairLineup(c, t);
      if (ch && ch.length && !t.lineupAuto) addNews(c, 'roster', `Lineup change forced by injury: ${ch.map((x) => `${x.name} in at ${x.slot}`).join(', ')}.`, 'info', [t.id]);
    } else autoLineup(c, t);
  }
}

export { STAGE_LABEL };
