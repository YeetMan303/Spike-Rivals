// International play tests ([intl]): node --test tests/intl.test.mjs   (or node tests/intl.test.mjs)
// World Ranking, the national-team cut (qualify / just miss / drop out before the cut / injured pick), the events on
// their schedule with a full bracket and one medal set, medals in the career record and Hall of Fame, full valid
// national rosters, coach invitation, old saves without countries.
import test from 'node:test';
import assert from 'node:assert/strict';

const ls = new Map();
globalThis.localStorage = { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) };

const C = await import('../js/career/index.js');
const I = await import('../js/career/intl.js');
const { NATION_CODES, eventKindFor, medalAward, INTL_EVENTS } = await import('../js/career/intldata.js');
const { validateTeam, RATING_KEYS, POSITION_SLOTS } = await import('../js/data/teams.js');

const SEASONS = +process.env.INTL_SEASONS || 9;

function walkFinite(obj, path = 'intl') {
  if (typeof obj === 'number') { assert.ok(Number.isFinite(obj), `non-finite number at ${path}`); return; }
  if (!obj || typeof obj !== 'object') return;
  for (const [k, v] of Object.entries(obj)) walkFinite(v, path + '.' + k);
}
const me = (c) => c.league.players[c.userPlayerId];

function step(c) {
  const r = C.advanceWeek(c);
  if (c.role === 'player' && !c.userTeamId) { const o = C.getOffers(c); if (o.length) C.acceptOffer(c, o[0].id); }
  return r;
}
function runUntil(c, pred, guard = 400) {
  while (guard-- > 0 && !pred(c)) step(c);
  assert.ok(pred(c), 'runUntil: condition never met');
}
const atWeek22 = (season) => (c) => c.season === season && c.phase === 'regular' && c.week === 22;

/**
 * Put the user's athlete at exactly this World Ranking spot, deterministically (no hunting by match outcomes):
 * 1. open a clear points gap (>= 6) between the players who must end up just ahead of and just behind the user
 *    (only the one behind is touched: their form goes down, then their ratings, until the gap is there);
 * 2. place the user's points inside that gap (the user's points are monotone in a uniform rating shift; form fine-tunes).
 * The other players' points do not depend on the user's ratings or form, so the gap stays put while the user moves.
 */
function setUserRank(c, target, maxRank = target) {
  const p = me(c);
  p.injury = null;
  const others = () => I.computeRanking(c).filter((r) => r.id !== p.id);
  const userPts = () => I.computeRanking(c).find((r) => r.id === p.id).pts;
  for (let guard = 0; guard < 400; guard++) {
    const o = others();
    const ahead = target > 1 ? o[target - 2] : null, behind = o[target - 1];
    if (!behind || !ahead || ahead.pts - behind.pts >= 6) break;
    const q = c.league.players[behind.id];
    if (q.form > -1) q.form = Math.max(-1, Math.round((q.form - 0.1) * 100) / 100);
    else for (const k of RATING_KEYS) q.ratings[k] = Math.max(1, q.ratings[k] - 0.05);
  }
  const o = others();
  const hiPts = target > 1 ? o[target - 2].pts : Infinity, loPts = o[target - 1] ? o[target - 1].pts : -Infinity;
  assert.ok(hiPts - loPts >= 2, `could not open a gap at rank ${target}`);
  const want = Number.isFinite(hiPts) ? (Number.isFinite(loPts) ? (hiPts + loPts) / 2 : hiPts - 5) : loPts + 5;
  const base = { ...p.ratings };
  const apply = (s, f) => { for (const k of RATING_KEYS) p.ratings[k] = Math.min(10, Math.max(1, base[k] + s)); p.form = f; };
  let lo = -9, hi = 9;
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; apply(mid, 0); if (userPts() < want) lo = mid; else hi = mid; }
  apply(hi, 0);
  for (let f = 0; Math.abs(f) <= 1.0001; f = f > 0 ? -f : -f + 0.02) {
    apply(hi, Math.round(f * 100) / 100);
    const u = userPts();
    if (u < hiPts && u > loPts) break;
  }
  const r = C.getRanking(c, { limit: 1 }).user.row.rank;
  assert.ok(r >= target && r <= maxRank, `could not set rank ${target} (got #${r})`);
}
function healTop(c, n = 14) { for (const r of C.getRanking(c, { limit: n }).list) if (!r.isUser) c.league.players[r.id].injury = null; }
function healPicks(c) { for (const pk of c.intl.cut.picks) { const p = c.league.players[pk.id]; if (p && !p.user) p.injury = null; } }

function checkEvent(c, ev) {
  const kind = eventKindFor(ev.season);
  assert.equal(ev.kind, kind);
  const n = INTL_EVENTS[kind].nations;
  assert.equal(ev.nations.length, n, 'field size');
  assert.equal(new Set(ev.nations).size, n);
  const pools = Object.values(ev.pools);
  assert.equal(pools.length, n / 4);
  for (const p of pools) assert.equal(p.length, 4);
  const byRound = (r) => ev.matches.filter((m) => m.round === r);
  assert.equal(byRound('p1').length + byRound('p2').length + byRound('p3').length, (n / 4) * 6, 'round robin in every pool');
  if (kind === 'games') assert.equal(byRound('qf').length, 4); else assert.equal(byRound('qf').length, 0);
  assert.equal(byRound('sf').length, 2);
  assert.equal(byRound('medal').length, 2);
  assert.ok(ev.matches.every((m) => m.played && m.sets && Math.max(...m.sets) === 3 && m.winner === (m.sets[0] > m.sets[1] ? m.home : m.away)), 'all matches complete');
  // one medal set, distinct nations, from the medal matches
  const gold = byRound('medal').find((m) => m.slot === 'gold'), bronze = byRound('medal').find((m) => m.slot === 'bronze');
  assert.equal(ev.medals.gold, gold.winner);
  assert.equal(ev.medals.silver, gold.winner === gold.home ? gold.away : gold.home);
  assert.equal(ev.medals.bronze, bronze.winner);
  assert.equal(new Set([ev.medals.gold, ev.medals.silver, ev.medals.bronze]).size, 3);
  // semi winners play for gold, semi losers for bronze
  const sfs = byRound('sf');
  assert.deepEqual(new Set([gold.home, gold.away]), new Set(sfs.map((m) => m.winner)));
  assert.deepEqual(new Set([bronze.home, bronze.away]), new Set(sfs.map((m) => (m.winner === m.home ? m.away : m.home))));
  // medals on league players
  for (const md of ['gold', 'silver', 'bronze']) {
    for (const id of ev.squads[ev.medals[md]]) {
      const p = c.league.players[id];
      if (p) assert.ok(p.awards.some((a) => a.season === ev.season && a.award === medalAward(kind, md)), `${p.name} has the ${md} medal`);
    }
  }
}

function checkSquads(c) {
  const ev = c.intl.event;
  for (const code of ev.nations) {
    const sq = ev.squads[code];
    assert.equal(sq.length, 12, `${code} squad of 12`);
    assert.equal(new Set(sq).size, 12);
    const posN = {};
    for (const id of sq) { const p = ev.fill[id] || c.league.players[id]; assert.ok(p, 'member exists'); posN[p.pos] = (posN[p.pos] || 0) + 1; }
    for (const pos of ['S', 'OH', 'MB', 'OPP', 'L']) assert.ok(posN[pos] >= 1, `${code} has a ${pos}`);
    const t = I.nationalTeamShape(c, code);
    assert.equal(t.roster.length, 7);
    assert.equal(new Set(t.careerIds).size, 7, `${code} lineup has no repeats`);
    assert.deepEqual(t.roster.map((r) => r.pos), POSITION_SLOTS);
    for (const r of t.roster) for (const k of RATING_KEYS) assert.ok(r.ratings[k] >= 1 && r.ratings[k] <= 10);
    const v = validateTeam(t);
    assert.equal(v.roster.length, 7);
    assert.equal(v.colors.primary.toLowerCase(), t.colors.primary.toLowerCase(), 'kit colours survive validation');
    assert.equal(new Set(t.roster.map((r) => r.num)).size, 7, 'unique numbers');
  }
}

/** Play one event to the end. onMatch(nx) returns a result for the user's match or null to let it sim. */
function playEvent(c, onMatch) {
  assert.equal(c.phase, 'offseason-intl');
  let rounds = 0, userMatches = 0;
  while (c.intl.event && !c.intl.event.done && rounds < 10) {
    const nx = C.intlNextMatch(c);
    if (nx && onMatch) {
      const res = onMatch(nx);
      if (res) { const teams = C.intlMatchTeams(c, nx.id); assert.ok(teams); const r = C.intlRecordMatch(c, nx.id, res); assert.equal(r.ok, true); userMatches++; }
    }
    step(c); rounds++;
  }
  assert.ok(c.intl.event.done, 'event finished');
  return { rounds, userMatches };
}

const win = { winner: 0, sets: [1, 0], setScores: [[25, 21]], stats: [{ kills: 14, aces: 2, blocks: 3, errors: 4, digs: 9 }, { kills: 9, aces: 1, blocks: 2, errors: 6, digs: 7 }],
  pstats: Array.from({ length: 14 }, (_, i) => ({ kills: i % 7 === 1 ? 6 : 1, aces: i === 1 ? 2 : 0, blocks: 1, digs: 2, assists: i === 0 ? 11 : 0, errors: 1 })) };

// ------------------------------------------------------------------ tests
test('many seasons: events on schedule, the cut, full brackets, one medal set each, history and Hall of Fame', () => {
  const c = C.newCareer({ role: 'player', division: 'boys', seed: 11, player: { name: 'Test Spiker', pos: 'OH' }, country: 'BRA' });
  C.acceptOffer(c, C.getOffers(c)[0].id);
  assert.equal(me(c).country, 'BRA');
  for (const p of Object.values(c.league.players)) assert.ok(NATION_CODES.includes(p.country));
  let events = 0, lastHist = 0;
  while (c.season <= SEASONS) {
    const s = c.season;
    const kind = eventKindFor(s);
    let sawCut = false, sawIntl = false;
    while (c.season === s) {
      const before = c.phase;
      step(c);
      if (before === 'regular' && c.phase === 'playoffs') {
        if (kind) {
          const cut = c.intl.cut;
          assert.equal(cut.season, s); assert.equal(cut.kind, kind);
          assert.equal(cut.picks.length, 10); assert.deepEqual(cut.picks.map((x) => x.rank), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
          assert.equal(new Set(cut.picks.map((x) => x.id)).size, 10);
          assert.equal(cut.picks[0].id, C.getRanking(c, { limit: 1 }).list[0].id, 'cut follows the ranking');
          sawCut = true;
        } else assert.ok(!c.intl.cut || c.intl.cut.season !== s, 'no cut in a season without an event');
      }
      if (c.phase === 'offseason-intl') {
        assert.ok(kind, `no event in season ${s}`);
        if (!sawIntl) { checkSquads(c); sawIntl = true; }
        const ev = c.intl.event;
        if (ev.done) { checkEvent(c, ev); walkFinite(c.intl); events++; }
      }
    }
    assert.equal(sawCut, !!kind, `cut iff event (season ${s})`);
    assert.equal(sawIntl, !!kind, `event iff event season (season ${s})`);
    if (kind) { assert.equal(c.intl.history.length, lastHist + 1, 'one history entry per event'); lastHist = c.intl.history.length; assert.equal(c.intl.last.season, s); }
  }
  assert.equal(events, [...Array(SEASONS).keys()].filter((i) => eventKindFor(i + 1)).length);
  // Hall of Fame counts medals for anyone who won one
  const medalist = Object.values(c.league.players).find((p) => p.awards.some((a) => a.intl));
  assert.ok(medalist, 'someone in the league has a medal');
  const hof = C.getHallOfFame(c, medalist.id);
  assert.ok(hof.lines.some((l) => /Summit Games|World Crown/.test(l.label) && l.points > 0), 'medal in the Hall of Fame lines');
  const h = C.getHistory(c);
  assert.ok(h.international.events.length === lastHist && h.international.events[0].gold.code);
  walkFinite(c.intl);
  assert.ok(C.serialize(c).length < 1e6, 'save stays small');
});

test('qualifies: called up, plays every round (real results), gold to career record, awards and Hall of Fame; save/load mid-event', () => {
  const c = C.newCareer({ role: 'player', division: 'girls', seed: 21, player: { name: 'Ace Server', pos: 'OPP' }, country: 'JPN' });
  C.acceptOffer(c, C.getOffers(c)[0].id);
  runUntil(c, atWeek22(2));
  setUserRank(c, 3);
  step(c);
  assert.equal(c.phase, 'playoffs');
  const cut = c.intl.cut;
  assert.equal(cut.userStatus, 'picked', `picked at #${cut.userRank}`);
  assert.ok(cut.userRank <= 10);
  assert.ok(C.getIntlHub(c).text.includes('Called up'));
  runUntil(c, (x) => x.phase === 'offseason-review');
  me(c).injury = null;
  step(c);
  assert.equal(c.phase, 'offseason-intl');
  const ev = c.intl.event;
  assert.equal(ev.userRole, 'player');
  assert.ok(ev.squads.JPN.includes(c.userPlayerId));
  checkSquads(c);
  let n = 0, savedMid = false;
  while (!ev.done && n++ < 10) {
    const nx = C.intlNextMatch(c);
    assert.ok(nx, 'user nation plays every round when it keeps winning');
    const teams = C.intlMatchTeams(c, nx.id);
    assert.equal(teams[0].abbr, 'JPN');
    assert.equal(teams[0].careerIds[3], c.userPlayerId, 'your athlete in the OPP lock slot');
    assert.notEqual(teams[0].colors.primary, teams[1].colors.primary);
    const cfg = C.intlMatchConfig(c, nx.id);
    assert.equal(cfg.venue, 'indoor', 'crown is indoor');
    assert.equal(C.intlMatchHumans(c, nx.id)[0].mode, 'lock');
    assert.equal(C.intlMatchHumans(c, nx.id)[0].pos, 'OPP');
    const r = C.intlRecordMatch(c, nx.id, win);
    assert.equal(r.ok, true); assert.equal(r.winner, 0);
    assert.equal(C.intlRecordMatch(c, nx.id, win).ok, false, 'no double record');
    if (!savedMid && n === 2) {
      const copy = C.deserialize(C.serialize(c));
      assert.deepEqual(copy, JSON.parse(JSON.stringify(c)), 'save -> load mid-event deep-equal');
      savedMid = true;
    }
    step(c);
  }
  assert.ok(ev.done);
  assert.equal(ev.medals.gold, 'JPN');
  assert.equal(c.intl.medals.length, 1);
  assert.equal(c.intl.medals[0].medal, 'gold'); assert.equal(c.intl.medals[0].role, 'player');
  assert.ok(me(c).awards.some((a) => a.award === medalAward('crown', 'gold')));
  const hof = C.getHallOfFame(c, c.userPlayerId);
  assert.ok(hof.lines.some((l) => l.label.includes(medalAward('crown', 'gold'))));
  assert.equal(C.getIntlEvent(c).userMedal, 'gold');
  assert.ok(C.getIntlEvent(c).userLine, 'your tournament line');
  step(c);   // the offseason goes on
  assert.equal(c.phase, 'offseason-draft');
  assert.equal(c.intl.event, null);
  assert.equal(C.getIntlEvent(c).medals.gold.code, 'JPN', 'finished event kept for the history view');
  assert.equal(C.getHistory(c).international.medals[0].medal, 'gold');
});

test('just misses at #11 and #12 (no withdrawals): not called up, event runs without the user', () => {
  for (const [seed, target] of [[31, 11], [32, 12]]) {
    const c = C.newCareer({ role: 'player', division: 'boys', seed, player: { name: 'Near Miss', pos: 'MB' } });
    C.acceptOffer(c, C.getOffers(c)[0].id);
    runUntil(c, atWeek22(2));
    step(c);
    c.intl.cut = null;           // re-run the cut with the user placed exactly at the target spot
    healTop(c, 16);
    setUserRank(c, target);
    I.afterAdvance(c, 'regular');
    const cut = c.intl.cut;
    assert.equal(cut.userRank, target);
    assert.equal(cut.userStatus, 'missed');
    assert.ok(!cut.picks.some((x) => x.id === c.userPlayerId));
    assert.ok(c.news.some((x) => x.text.includes('just outside the top 10')), 'so-close news');
    runUntil(c, (x) => x.phase === 'offseason-review');
    healPicks(c);
    step(c);
    assert.equal(c.phase, 'offseason-intl');
    assert.equal(c.intl.event.withdrawn.length, 0);
    assert.equal(c.intl.event.userRole, null);
    assert.ok(!Object.values(c.intl.event.squads).some((sq) => sq.includes(c.userPlayerId)));
    const { userMatches } = playEvent(c, () => win);
    assert.equal(userMatches, 0, 'no national matches for a player who missed the cut');
    assert.equal(c.intl.medals.length, 0);
  }
});

test('#11 gets the late call-up when a pick is still injured at the start', () => {
  const c = C.newCareer({ role: 'player', division: 'boys', seed: 33, player: { name: 'Next In Line', pos: 'OH' } });
  C.acceptOffer(c, C.getOffers(c)[0].id);
  runUntil(c, atWeek22(2));
  step(c);
  c.intl.cut = null; healTop(c, 16); setUserRank(c, 11); I.afterAdvance(c, 'regular');
  assert.equal(c.intl.cut.userRank, 11);
  runUntil(c, (x) => x.phase === 'offseason-review');
  healPicks(c); me(c).injury = null;
  const hurt = c.league.players[c.intl.cut.picks[4].id];
  hurt.injury = { weeks: 6, what: 'test sprain' };
  step(c);
  const ev = c.intl.event;
  assert.equal(ev.withdrawn.length, 1);
  assert.equal(ev.withdrawn[0].id, hurt.id);
  assert.equal(ev.withdrawn[0].replacedBy, c.userPlayerId);
  assert.equal(c.intl.cut.userStatus, 'replacement');
  assert.equal(ev.userRole, 'player');
  assert.ok(!Object.values(ev.squads).some((sq) => sq.includes(hurt.id)), 'injured pick is out');
  assert.ok(ev.squads[c.user.country].includes(c.userPlayerId));
  playEvent(c, () => null);
});

test('drops out of the top 10 before the cut: misses out', () => {
  const c = C.newCareer({ role: 'player', division: 'girls', seed: 41, player: { name: 'Slump Ahead', pos: 'S' } });
  C.acceptOffer(c, C.getOffers(c)[0].id);
  runUntil(c, (x) => x.season === 2 && x.phase === 'regular' && x.week === 18);
  setUserRank(c, 5);
  const hub = C.getIntlHub(c);
  assert.equal(hub.rank, 5); assert.equal(hub.gapToCut, 0);
  assert.ok(hub.text.includes('Hold the top 10'));
  assert.equal(C.getRanking(c).user.inCut, true);
  runUntil(c, atWeek22(2));
  setUserRank(c, 18);            // the slump
  step(c);
  assert.equal(c.intl.cut.userStatus, 'missed');
  assert.ok(c.intl.cut.userRank > 10, `rank at the cut ${c.intl.cut.userRank}`);
  runUntil(c, (x) => x.phase === 'offseason-intl');
  assert.equal(c.intl.event.userRole, null);
});

test('injured pick withdraws: the next-ranked player replaces them', () => {
  const c = C.newCareer({ role: 'player', division: 'boys', seed: 51, player: { name: 'Hurt Pick', pos: 'L' } });
  C.acceptOffer(c, C.getOffers(c)[0].id);
  runUntil(c, atWeek22(4));
  setUserRank(c, 3, 7);
  step(c);
  assert.equal(c.intl.cut.kind, 'games');
  assert.equal(c.intl.cut.userStatus, 'picked');
  runUntil(c, (x) => x.phase === 'offseason-review');
  healPicks(c);
  me(c).injury = { weeks: 8, what: 'test knee' };
  step(c);
  const ev = c.intl.event;
  assert.equal(c.intl.cut.userStatus, 'withdrawn');
  assert.equal(ev.userRole, null);
  const w = ev.withdrawn.find((x) => x.id === c.userPlayerId);
  assert.ok(w && w.replacedBy, 'replacement called up');
  assert.ok(w.replacedRank >= 11);
  assert.ok(Object.values(ev.squads).some((sq) => sq.includes(w.replacedBy)));
  assert.ok(!Object.values(ev.squads).some((sq) => sq.includes(c.userPlayerId)));
  assert.ok(c.news.some((x) => x.text.startsWith('You withdraw')));
  checkSquads(c);
  playEvent(c, () => win);
  checkEvent(c, c.intl.event);
  assert.equal(c.intl.medals.length, 0);
  assert.equal(C.intlNextMatch(c), null);
});

test('coach: invitation after a strong season, accept, full-team control, medal in the coaching record; decline path', () => {
  for (const accept of [true, false]) {
    const c = C.newCareer({ role: 'coach', division: 'boys', seed: 61, coachName: 'Coach Test', country: 'ITA' });
    C.chooseTeam(c, C.getTeamChoices(c)[0].teamId);
    runUntil(c, atWeek22(2));
    if (!c.history.seasons.some((s) => s.season === 1 && s.userFinish === 'Champions')) c.history.seasons.find((s) => s.season === 1).userFinish = 'Champions';
    step(c);
    const inv = c.intl.cut.coach;
    assert.ok(inv && inv.status === 'invited', 'invited');
    assert.equal(inv.country, 'ITA');
    assert.ok(C.respondCoachInvite(c, accept).ok);
    runUntil(c, (x) => x.phase === 'offseason-intl');
    const ev = c.intl.event;
    if (!accept) { assert.equal(ev.userRole, null); playEvent(c, () => win); assert.equal(c.intl.medals.length, 0); continue; }
    assert.equal(ev.userRole, 'coach');
    assert.ok(ev.nations.includes('ITA'));
    const nx = C.intlNextMatch(c);
    assert.ok(nx);
    assert.equal(C.intlMatchHumans(c, nx.id)[0].mode, 'team');
    playEvent(c, () => win);
    assert.equal(ev.medals.gold, 'ITA');
    assert.equal(c.intl.medals[0].role, 'coach');
    assert.equal(c.intl.medals[0].medal, 'gold');
    assert.equal(C.getIntlHistory(c).medals[0].nation.code, 'ITA');
  }
});

test('old save (schemaVersion 2, no countries, no intl state) loads, gets countries, and picks the feature up mid-career', () => {
  const c = C.newCareer({ role: 'player', division: 'boys', seed: 71, player: { name: 'Old Save', pos: 'OH' } });
  C.acceptOffer(c, C.getOffers(c)[0].id);
  runUntil(c, (x) => x.season === 3 && x.phase === 'regular' && x.week === 10);
  const raw = JSON.parse(JSON.stringify(c));
  delete raw.intl; delete raw.user.country;
  for (const p of Object.values(raw.league.players)) delete p.country;
  const text = JSON.stringify({ schemaVersion: 2, savedAt: Date.now(), career: raw });
  const old = C.deserialize(text);
  assert.ok(old, 'loads');
  for (const p of Object.values(old.league.players)) assert.ok(NATION_CODES.includes(p.country), 'every player has a country');
  assert.ok(NATION_CODES.includes(old.user.country));
  assert.equal(me(old).country, old.user.country);
  assert.equal(C.getIntlHub(old).countryAssigned, true);
  const other = NATION_CODES.find((x) => x !== old.user.country);
  assert.equal(C.setCountry(old, other).ok, true, 'one change allowed');
  assert.equal(me(old).country, other);
  assert.equal(C.setCountry(old, NATION_CODES.find((x) => x !== other)).ok, false, 'only once');
  assert.ok(C.getRanking(old).user.row.rank >= 1);
  // the deterministic hash gives the same countries every load
  const again = C.deserialize(text);
  assert.deepEqual(Object.values(again.league.players).map((p) => p.country), Object.values(C.deserialize(text).league.players).map((p) => p.country));
  // carry on into season 4's event
  runUntil(old, (x) => x.season === 4 && x.phase === 'offseason-intl');
  playEvent(old, null);
  checkEvent(old, old.intl.event);
  walkFinite(old.intl);
  // an old save sitting in the season review of an event season (no cut yet): the cut and the event still happen
  const c2 = C.newCareer({ role: 'coach', division: 'girls', seed: 72, coachName: 'Old Coach' });
  C.chooseTeam(c2, C.getTeamChoices(c2)[3].teamId);
  runUntil(c2, (x) => x.season === 2 && x.phase === 'offseason-review');
  const raw2 = JSON.parse(JSON.stringify(c2));
  delete raw2.intl; delete raw2.user.country; for (const p of Object.values(raw2.league.players)) delete p.country;
  const o2 = C.deserialize(JSON.stringify({ schemaVersion: 2, career: raw2 }));
  step(o2);
  assert.equal(o2.phase, 'offseason-intl');
  assert.equal(o2.intl.cut.season, 2);
  playEvent(o2, null);
  step(o2);
  assert.equal(o2.phase, 'offseason-draft');
  // corrupt intl data fails soft
  const raw3 = JSON.parse(JSON.stringify(c2)); raw3.intl = 'garbage';
  const o3 = C.deserialize(JSON.stringify({ schemaVersion: 2, career: raw3 }));
  assert.ok(o3 && typeof o3.intl === 'object');
});

test('country is picked at creation and the ranking view is consistent', () => {
  const c = C.newCareer({ role: 'player', division: 'girls', seed: 81, player: { name: 'Flag Bearer', pos: 'S', country: 'POL' } });
  assert.equal(c.user.country, 'POL');
  assert.equal(C.getIntlHub(c).countryAssigned, false);
  assert.equal(C.setCountry(c, 'XXX').ok, false);
  C.acceptOffer(c, C.getOffers(c)[0].id);
  runUntil(c, (x) => x.phase === 'regular' && x.week === 6);
  const rk = C.getRanking(c, { limit: 400 });
  assert.equal(rk.list.length, Object.values(c.league.players).filter((p) => p.teamId || p.user).length);
  rk.list.forEach((r, i) => { assert.equal(r.rank, i + 1); if (i) assert.ok(rk.list[i - 1].pts >= r.pts); });
  assert.ok(rk.list.some((r) => r.prev), 'movement from the weekly snapshot');
  const pol = C.getRanking(c, { country: 'POL', limit: 50 }).list;
  assert.ok(pol.length && pol.every((r) => r.country.code === 'POL'));
  assert.ok(pol.some((r) => r.isUser));
  assert.equal(C.getHub(c).intl.rank, rk.user.row.rank);
});

test('sand tour: top 10 pairs qualify their country (pair-suited), injured pair replaced, medals awarded', async () => {
  let B, S;
  try { B = await import('../js/career/beach/index.js'); S = await import('../js/career/intlsand.js'); } catch { return; }   // sand career not merged
  const c = B.newSandCareer({ division: 'girls', seed: 5, player: { name: 'Sand Test', role: 'defender', country: 'USA' } });
  const offers = B.getStartOffers(c);
  if (offers && offers.length) B.acceptStartOffer(c, offers[0].id);
  for (let i = 0; i < 12; i++) B.advance(c);
  const q = S.sandQualification(c);
  assert.ok(q, 'qualification view');
  assert.equal(q.cutSize, 10);
  assert.equal(q.pairIds.length, 10, 'ten qualified pairs');
  assert.ok(q.countries.length >= 1 && q.countries.every((x) => NATION_CODES.includes(x)), 'sand countries are NATIONS codes');
  assert.equal(q.isEventSeason, eventKindFor(c.season) === 'games');
  assert.equal(eventKindFor(q.nextSeason), 'games');
  // a qualified pair with an injured player withdraws and #11 comes in
  const out = q.qualified[2];
  const q2 = S.sandQualification(c, { injured: (pid) => out.players.some((p) => p.id === pid) });
  assert.ok(q2.qualified.find((x) => x.pairId === out.pairId).withdrawn);
  assert.ok(!q2.pairIds.includes(out.pairId));
  assert.equal(q2.pairIds.length, 10);
  assert.ok(q2.qualified.some((x) => x.replacement && x.rank === 11));
  // medals
  const aw = S.awardSandMedals(c, { gold: out.players.map((p) => p.id) });
  assert.equal(aw.length, out.players.length);
  assert.ok(c.league.players[out.players[0].id].awards.some((a) => a.award === medalAward('beach', 'gold')));
  assert.ok(S.MEDAL_AWARD_PTS[medalAward('beach', 'gold')] > 0);
  C.serialize(c);
  assert.equal(c.intl, undefined, 'indoor intl state stays out of sand saves');
});

// ------------------------------------------------------------------ sand tour: the national beach event (wired into the sand season)
let SB = null, SI = null;
try { SB = await import('../js/career/beach/index.js'); SI = await import('../js/career/intlsand.js'); } catch { /* sand career not merged */ }
const sandTest = SB && SI ? test : test.skip;
const sme = (c) => c.league.players[c.userPlayerId];
function sandCareer(seed, role = 'defender', country = 'USA') {
  const c = SB.newSandCareer({ division: seed % 2 ? 'girls' : 'boys', seed, player: { name: 'Sand Star', role, country } });
  const o = SB.getStartOffers(c);
  if (o && o.length) SB.acceptStartOffer(c, o[0].id);
  return c;
}
function sandUntil(c, pred, guard = 4000) { while (guard-- > 0 && !pred(c)) SB.advance(c); assert.ok(pred(c), 'sandUntil: condition never met'); }
const sandReview = (season) => (c) => c.season === season && c.phase === 'offseason';
const userPairOf = (c) => c.league.pairs[sme(c)?.pairId] || null;
/** Re-run the cut with the user's pair at exactly this world-ranking spot (points set directly, deterministic). */
function sandPlaceUser(c, target) {
  const pr = userPairOf(c);
  assert.ok(pr, 'user has a pair');
  for (const id of [pr.a, pr.b]) { const p = c.league.players[id]; p.points = p.points.filter((x) => x.s !== c.season && !(x.s === c.season - 1 && x.w > c.week)); }
  const others = () => SB.getRankings(c, 'rank', 60).filter((r) => r.pairId !== pr.id);
  let o = others();
  if (target > 1 && o[target - 2].points - o[target - 1].points < 4) {   // open a gap: lift the pair that must stay ahead
    const ahead = c.league.pairs[o[target - 2].pairId];
    c.league.players[ahead.a].points.push({ s: c.season, w: 13, pts: 0 });
    const best = c.league.players[ahead.a].points.filter((x) => x.s === c.season).sort((a, b) => b.pts - a.pts)[0];
    best.pts += 6;
    o = others();
  }
  const hi = target > 1 ? o[target - 2].points : o[0].points + 400, lo = o[target - 1].points;
  sme(c).points.push({ s: c.season, w: 13, pts: Math.round((hi + lo) / 2) });
  const r = SB.getRankings(c, 'rank', 60).find((x) => x.isUser);
  assert.equal(r.rank, target, `user pair placed at #${target}`);
  c.sandIntl.cut = null;
}
function checkSandEvent(c, ev) {
  assert.equal(Object.keys(ev.teams).length, SI.SAND_FIELD, '16 pairs');
  assert.equal(ev.pools.length, 4);
  for (const p of ev.pools) assert.equal(p.keys.length, 4);
  const ranked = Object.values(ev.teams).filter((t) => !t.fed);
  assert.ok(ranked.length >= 9 && ranked.length <= 10, `ten world-ranking qualifiers (${ranked.length})`);
  for (const t of Object.values(ev.teams)) { assert.equal(t.roster.length, 2); for (const id of t.roster) assert.ok(c.league.players[id] || ev.fed[id], 'every event player exists'); }
  for (const t of Object.values(ev.teams).filter((x) => x.fed)) assert.ok(!ranked.some((r) => r.country === t.country), 'federation pairs only from countries without a qualifier');
}
function sandEventDone(c, season) {
  const h = c.sandIntl.history.find((x) => x.season === season);
  assert.ok(h, `event of season ${season} in the history`);
  assert.ok(h.gold.name && h.silver.name && h.bronze.name, 'one medal set');
  assert.equal(c.sandIntl.event, null);
  assert.ok(!Object.keys(c.league.players).some((k) => k.startsWith('x:')) && !Object.keys(c.league.pairs).some((k) => k.startsWith('x:')), 'no temporary sim entries left in the league');
  assert.ok(!Object.values(c.league.players).some((p) => p.fed), 'federation players never join the tour');
}
const fakeLine = () => ({ kills: 6, aces: 1, blocks: 1, digs: 4, assists: 3, errors: 1 });

sandTest('sand: pair qualifies at the cut, plays every round in 3D (real results), wins gold: career record, awards, Hall of Fame; save/load mid-event', () => {
  const c = sandCareer(401);
  sandUntil(c, sandReview(4));
  assert.ok(c.sandIntl && c.sandIntl.cut && c.sandIntl.cut.season === 4, 'the cut ran at the season-4 review');
  const hub0 = SB.getHub(c);
  assert.ok(hub0.summit && hub0.summit.cut, 'hub shows the cut');
  for (const p of Object.values(c.league.players)) p.injury = null;
  sandPlaceUser(c, 4);
  const cut = SI.sandCut(c);
  assert.equal(cut.userStatus, 'picked');
  assert.equal(cut.userRank, 4);
  assert.equal(cut.entries.length, 10);
  assert.ok(SI.sandIntlOwns(c), 'the event card owns the hub between the cut and the event');
  const res = SB.advance(c);
  assert.equal(c.phase, SI.SAND_INTL_PHASE, 'event opens with the first offseason advance');
  assert.ok(res.events.length, 'advance reports the opening');
  const ev = c.sandIntl.event;
  checkSandEvent(c, ev);
  assert.ok(ev.userKey, 'the user plays');
  const pr = userPairOf(c);
  assert.deepEqual(ev.teams[ev.userKey].roster.slice().sort(), [pr.a, pr.b].sort(), 'the pair as ranked at the cut');
  let real = 0, cur = c, saved = false;
  for (let g = 0; g < 20 && !cur.sandIntl.event?.done; g++) {
    const nx = SI.sandIntlNext(cur);
    if (nx) {
      const teams = SI.sandIntlMatchTeams(cur, nx.id), cfg = SI.sandIntlMatchConfig(cur, nx.id), humans = SI.sandIntlMatchHumans(cur);
      assert.equal(teams.length, 2);
      assert.equal(teams[0].roster.length, 7);
      assert.equal(teams[0].abbr, nx.me.country.code);
      assert.equal(teams[0].colors.primary, nx.me.country.kit.primary, 'national kit from the flag');
      assert.notEqual(teams[0].colors.primary.toLowerCase(), teams[1].colors.primary.toLowerCase(), 'kits do not clash');
      for (const t of teams) for (const p of t.roster) for (const k of RATING_KEYS) assert.ok(Number.isFinite(p.ratings[k]) && p.ratings[k] >= 1 && p.ratings[k] <= 10);
      assert.equal(cfg.beach, true);
      assert.equal(cfg.venue, nx.round === 'F' ? 'finals' : 'beach');
      if (nx.round === 'F') { assert.equal(cfg.eventTitle, INTL_EVENTS.beach.name.toUpperCase()); assert.ok(/MEDAL MATCH/.test(cfg.eventSub)); }
      else assert.equal(cfg.eventTitle, undefined);
      assert.equal(humans.length, 1); assert.equal(humans[0].mode, 'lock');
      assert.equal(humans[0].pos, sme(cur).role === 'blocker' ? 'OH' : 'S');
      const pst = []; pst[0] = fakeLine(); pst[1] = fakeLine(); pst[7] = fakeLine(); pst[8] = fakeLine();
      const out = SI.sandIntlRecord(cur, nx.id, { winner: 0, sets: [2, 0], setScores: [[21, 15], [21, 18]], pstats: pst });
      assert.ok(out.ok && out.winner === 0, out.reason);
      assert.ok(!SI.sandIntlRecord(cur, nx.id, { winner: 0 }).ok, 'no double record');
      real++;
    }
    if (!saved && cur.sandIntl.event.ri === 2) {   // save -> load mid-event
      assert.ok(C.save(cur, 3).ok);
      const back = C.load(3);
      assert.equal(back.phase, SI.SAND_INTL_PHASE);
      assert.equal(back.sandIntl.event.ri, cur.sandIntl.event.ri);
      assert.deepEqual(back.sandIntl.event.matches, cur.sandIntl.event.matches);
      cur = back; saved = true;
    }
    SB.advance(cur);
  }
  assert.ok(saved, 'saved and loaded mid-event');
  const done = cur.sandIntl.event;
  assert.ok(done && done.done, 'event finished');
  assert.equal(real, 6, 'pools (3) + QF + SF + gold: six real matches');
  assert.ok(done.matches.filter((m) => m.real).length === 6);
  assert.equal(done.matches.length, 24 + 4 + 2 + 2, 'full bracket');
  const view = SI.getSandIntlEvent(cur);
  assert.equal(view.userMedal, 'gold');
  assert.equal(SB.getHub(cur).phaseLabel, INTL_EVENTS.beach.short);
  assert.equal(cur.sandIntl.medals.length, 1);
  assert.equal(cur.sandIntl.medals[0].medal, 'gold');
  assert.ok(/kills/.test(cur.sandIntl.medals[0].line));
  const award = medalAward('beach', 'gold');
  for (const id of done.teams[done.userKey].roster) assert.ok(cur.league.players[id].awards.some((a) => a.award === award && a.season === 4), 'medal award on both players');
  assert.ok(SB.getHallOfFame(cur).lines.some((l) => l.label.includes(award) && l.points >= 14), 'Hall of Fame counts the medal');
  assert.equal(cur.history.seasons.find((x) => x.season === 4).summit, 'gold', 'season line in the career record');
  assert.ok(cur.news.some((n) => n.text.includes(`at the ${INTL_EVENTS.beach.name}`)));
  SB.advance(cur);
  assert.equal(cur.season, 5);
  assert.equal(cur.phase, 'preseason');
  sandEventDone(cur, 4);
  assert.equal(SI.getSandIntlEvent(cur).userMedal, 'gold', 'finished event kept for the history view');
  assert.equal(SB.getHub(cur).summit.season, 8, 'next event: season 8');
  walkFinite(cur.sandIntl, 'sandIntl');
});

sandTest('sand: just misses at #11 and #12 (so close), not at the event; the event runs without the user', () => {
  for (const [seed, target] of [[411, 11], [412, 12]]) {
    const c = sandCareer(seed, seed % 2 ? 'blocker' : 'defender', 'BRA');
    sandUntil(c, sandReview(4));
    for (const p of Object.values(c.league.players)) p.injury = null;
    sandPlaceUser(c, target);
    const cut = SI.sandCut(c);
    assert.equal(cut.userRank, target);
    assert.equal(cut.userStatus, 'missed');
    assert.ok(!cut.entries.some((e) => e.roster.includes(c.userPlayerId)));
    assert.ok(c.news.some((n) => n.text.includes('just outside the top 10')), 'so-close news');
    assert.ok(SB.getHub(c).summit.cut.near.some((n) => n.isUser), 'the call-up screen shows your spot under the cut');
    SB.advance(c);
    assert.equal(c.phase, SI.SAND_INTL_PHASE);
    assert.equal(c.sandIntl.event.userKey, null);
    assert.equal(SI.sandIntlNext(c), null);
    sandUntil(c, (x) => x.phase !== SI.SAND_INTL_PHASE, 20);
    assert.equal(c.sandIntl.medals.length, 0);
    sandEventDone(c, 4);
    assert.equal(c.sandIntl.history[0].userIn, false);
  }
});

sandTest('sand: injured partner -> a stand-in from your country steps in and you still play; you injured -> a stand-in plays for you', () => {
  const c = sandCareer(421);
  sandUntil(c, sandReview(4));
  for (const p of Object.values(c.league.players)) p.injury = null;
  sandPlaceUser(c, 3);
  const pr = userPairOf(c);
  const mateId = pr.a === c.userPlayerId ? pr.b : pr.a;
  const mate = c.league.players[mateId];
  mate.injury = { weeks: 4, what: 'sprained ankle' };
  let cut = SI.sandCut(c);
  assert.equal(cut.userStatus, 'picked', 'your pair keeps its spot');
  const mine = cut.entries.find((e) => e.roster.includes(c.userPlayerId));
  assert.ok(mine.standIn && mine.standIn.out === mateId, 'stand-in recorded');
  const sub = c.league.players[mine.standIn.id];
  assert.equal(sub.country, mate.country, 'stand-in from the same country');
  assert.equal(sub.role, mate.role, 'stand-in plays the same role');
  assert.ok(!sub.injury && !mine.roster.includes(mateId));
  assert.ok(!cut.entries.some((e) => e !== mine && e.roster.includes(sub.id)), 'the stand-in is not going twice');
  SB.advance(c);
  const ev = c.sandIntl.event;
  assert.deepEqual(ev.teams[ev.userKey].roster.slice().sort(), [c.userPlayerId, sub.id].sort());
  const nx = SI.sandIntlNext(c);
  assert.ok(nx.me.players.some((p) => p.id === sub.id));
  assert.ok(SI.sandIntlSimulate(c, nx.id).ok);
  // the user injured instead (same season, cut re-run)
  const d = sandCareer(422);
  sandUntil(d, sandReview(4));
  for (const p of Object.values(d.league.players)) p.injury = null;
  sandPlaceUser(d, 5);
  sme(d).injury = { weeks: 3, what: 'shoulder strain' };
  cut = SI.sandCut(d);
  assert.equal(cut.userStatus, 'injured');
  const row = cut.entries.find((e) => e.key === sme(d).pairId);
  assert.ok(row && row.standIn && row.standIn.out === d.userPlayerId && !row.roster.includes(d.userPlayerId), 'your pair keeps the spot with a stand-in');
  SB.advance(d);
  assert.equal(d.sandIntl.event.userKey, null, 'you watch this one');
  // both injured: the pair withdraws, the next-ranked healthy pair comes in
  const e = sandCareer(423);
  sandUntil(e, sandReview(4));
  for (const p of Object.values(e.league.players)) p.injury = null;
  sandPlaceUser(e, 6);
  const ep = userPairOf(e);
  for (const id of [ep.a, ep.b]) e.league.players[id].injury = { weeks: 2, what: 'cramp' };
  cut = SI.sandCut(e);
  assert.equal(cut.userStatus, 'withdrawn');
  assert.ok(cut.withdrawn.some((w) => w.isUser));
  assert.equal(cut.entries.length, 10);
  assert.ok(cut.entries.some((x) => x.replacement && x.rank === 11), '#11 takes the spot');
});

sandTest('sand: old save without the national-event state loads and picks the feature up; many seasons of events', () => {
  const c = sandCareer(431, 'blocker', 'GER');
  for (let i = 0; i < 5; i++) SB.advance(c);
  delete c.sandIntl;
  const text = C.serialize(c);
  const back = C.deserialize(text);
  assert.ok(back && back.mode === 'sand', 'old sand save loads');
  assert.equal(back.sandIntl, undefined);
  const hub = SB.getHub(back);
  assert.ok(hub.summit && hub.summit.season === 4 && /Global Summit Games Beach/.test(hub.summit.text), 'hub strip from early in the career');
  assert.ok(back.sandIntl, 'state defaulted on first use');
  // many seasons: events in seasons 4, 8 and 12 only
  const seen = [];
  for (let guard = 0; guard < 12000 && back.season <= 13 && back.phase !== 'retired'; guard++) {
    const before = back.phase;
    SB.advance(back);
    if (before === 'offseason' && back.phase === SI.SAND_INTL_PHASE) { checkSandEvent(back, back.sandIntl.event); seen.push(back.season); }
    if (back.phase === SI.SAND_INTL_PHASE) assert.ok(SI.sandIntlOwns(back));
  }
  assert.deepEqual(seen, [4, 8, 12], 'one event every 4 seasons');
  assert.deepEqual(back.sandIntl.history.map((h) => h.season), [4, 8, 12]);
  for (const s of [4, 8, 12]) assert.ok(back.history.seasons.find((x) => x.season === s), 'season lines');
  assert.ok(!Object.values(back.league.players).some((p) => p.fed));
  walkFinite(back.sandIntl, 'sandIntl');
  const size = C.serialize(back).length;
  assert.ok(size < 900000, `save stays small (${size} bytes)`);
  const rt = C.deserialize(C.serialize(back));
  assert.deepEqual(rt.sandIntl, back.sandIntl, 'save -> load keeps the national-event record');
});
