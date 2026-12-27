// Career mode core tests: node --test tests/career.test.mjs   (or node tests/career.test.mjs)
// Both roles x both divisions, 10+ full seasons each (all user matches simulated), with invariants checked every season.
import test from 'node:test';
import assert from 'node:assert/strict';

// a tiny localStorage so the save module exercises its storage path (it also works without one)
const ls = new Map();
globalThis.localStorage = { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) };

const C = await import('../js/career/index.js');
const { SALARY_CAP } = await import('../js/career/data.js');
const { SLOTS } = await import('../js/career/league.js');
const pcInternal = await import('../js/career/playercareer.js');
const { RATING_KEYS } = await import('../js/data/teams.js');

const SEASONS = +process.env.CAREER_SEASONS || 10;
const SEED_OFFSET = +process.env.CAREER_SEED_OFFSET || 0;   // stress: run with other seeds

function walkFinite(obj, path = 'career') {
  if (typeof obj === 'number') { assert.ok(Number.isFinite(obj), `non-finite number at ${path}`); return; }
  if (!obj || typeof obj !== 'object') return;
  for (const [k, v] of Object.entries(obj)) walkFinite(v, path + '.' + k);
}

function checkRostersAndLineups(c, where) {
  for (const id of c.league.order) {
    const t = c.league.teams[id];
    assert.ok(t.roster.length >= 12 && t.roster.length <= 16, `${where}: ${t.name} roster ${t.roster.length}`);
    assert.equal(new Set(t.roster).size, t.roster.length, `${where}: duplicate roster ids`);
    for (const pid of t.roster) { const p = c.league.players[pid]; assert.ok(p, `${where}: missing player ${pid}`); assert.equal(p.teamId, t.id, `${where}: teamId mismatch`); }
    const nums = t.roster.map((pid) => c.league.players[pid].num);
    assert.equal(new Set(nums).size, nums.length, `${where}: ${t.name} duplicate jersey numbers`);
    // the starting 7 can always be filled for a real match
    const teams = C.matchTeams(c, { id: c.fixtures.find((f) => f.home === t.id || f.away === t.id)?.id });
    if (teams) for (const mt of teams) {
      assert.equal(mt.roster.length, 7);
      assert.equal(new Set(mt.careerIds).size, 7, `${where}: lineup has repeats`);
      for (const r of mt.roster) for (const k of RATING_KEYS) assert.ok(r.ratings[k] >= 1 && r.ratings[k] <= 10);
    }
    c.pendingMatch = null;
  }
}

function checkPlayers(c, where) {
  for (const p of Object.values(c.league.players)) {
    for (const k of RATING_KEYS) {
      assert.ok(p.ratings[k] >= 1 && p.ratings[k] <= 10, `${where}: ${p.name} ${k}=${p.ratings[k]}`);
      assert.ok(p.caps[k] >= p.ratings[k] - 1e-9 && p.caps[k] <= 10, `${where}: cap ${k}`);
    }
    assert.ok(p.morale >= 0 && p.morale <= 100 && p.energy >= 0 && p.energy <= 100 && p.form >= -1 && p.form <= 1);
    assert.ok(p.age >= 18 && p.age <= 42, `${where}: age ${p.age}`);
    assert.ok(p.contract.salary >= 50000 && p.contract.salary <= 750000);
  }
}

function checkMoney(c, where) {
  for (const id of c.league.order) {
    const t = c.league.teams[id];
    const pay = t.roster.reduce((s, pid) => s + c.league.players[pid].contract.salary, 0);
    assert.ok(pay <= SALARY_CAP * 1.15, `${where}: ${t.name} payroll ${pay}`);
    assert.ok(t.cash > -3e6 && t.cash < 2.5e7, `${where}: ${t.name} cash ${t.cash}`);
  }
  if (c.role === 'player') assert.ok(c.user.cash > -3e5 && c.user.cash < 3e7, `${where}: player cash ${c.user.cash}`);
}

function checkSeasonComplete(c) {
  const reg = c.fixtures.filter((f) => f.stage === 'regular');
  assert.equal(reg.length, 132, 'double round robin = 132 matches');
  for (const id of c.league.order) {
    const mine = reg.filter((f) => f.home === id || f.away === id);
    assert.equal(mine.length, 22, '22 regular matches per team');
    assert.equal(mine.filter((f) => f.home === id).length, 11, '11 home games');
    for (let w = 1; w <= 22; w++) assert.equal(mine.filter((f) => f.week === w).length, 1, 'one match per team per week');
  }
  assert.ok(reg.every((f) => f.played && f.result), 'all regular matches played');
  const st = C.getStandings(c);
  assert.equal(st.reduce((s, r) => s + r.wins, 0), 132);
  assert.equal(st.reduce((s, r) => s + r.losses, 0), 132);
  for (const r of st) { assert.equal(r.played, 22); assert.equal(r.wins + r.losses, 22); }
  for (let i = 1; i < st.length; i++) assert.ok(st[i - 1].wins >= st[i].wins, 'standings sorted by wins');
  const po = c.playoffs;
  assert.ok(po && po.championId, 'a champion');
  assert.equal(po.seeds.length, 8);
  assert.deepEqual(po.seeds, st.slice(0, 8).map((r) => r.teamId), 'top 8 qualify');
  const qf = po.series.filter((s) => s.round === 'qf'), sf = po.series.filter((s) => s.round === 'sf'), fin = po.series.filter((s) => s.round === 'final');
  assert.equal(qf.length, 4); assert.equal(sf.length, 2); assert.equal(fin.length, 1);
  for (const s of [...qf, ...sf]) { assert.equal(Math.max(...s.wins), 2, 'best of 3'); assert.ok(s.games.length >= 2 && s.games.length <= 3); }
  const final = c.fixtures.find((f) => f.id === po.finalId);
  assert.equal(final.venue, 'coliseum', 'final at the coliseum');
  assert.equal(final.stage, 'final');
  assert.ok(final.played);
  assert.equal(c.fixtures.filter((f) => f.stage === 'final').length, 1, 'single-match final');
  assert.equal(fin[0].winnerId, po.championId);
  const last = c.history.champions[c.history.champions.length - 1];
  assert.equal(last.season, c.season); assert.equal(last.teamId, po.championId);
}

/** Simple "user" behaviour so the role systems get exercised. */
function userActions(c, log) {
  C.getHub(c); C.getRoster(c); C.getStandings(c); C.getPlayoffs(c); C.getFinances(c); C.getNews(c, 10);
  for (const e of C.getEvents(c)) { const r = C.chooseEvent(c, e.id, e.choices[0].id); assert.ok(r.ok); log.events++; }
  if (c.role === 'coach' && c.userTeamId) {
    if (['preseason', 'regular', 'playoffs', 'final'].includes(c.phase)) {
      let guard = 6;
      while (guard-- > 0 && C.runDrill(c, C.DRILLS[(c.week + guard) % C.DRILLS.length].id, 'all').ok) log.drills++;
      const board = C.getDraftBoard(c);
      if (board.prospects.length && c.user.scoutPoints > 0) { if (C.scout(c, board.prospects[c.week % board.prospects.length].id).ok) log.scouted++; }
    }
    if (c.phase === 'offseason-draft' && c.draft.onClock) {
      const best = C.getDraftBoard(c).prospects.find((p) => !p.drafted);
      if (best) { assert.ok(C.draftPick(c, best.id).ok); log.drafted++; }
    }
    if (c.phase === 'offseason-freeagency') {
      for (const r of C.getRoster(c).filter((x) => x.expiring && x.ovr >= 60)) {
        const ask = C.getContractAsk(c, r.id);
        const res = C.extendContract(c, r.id, { salary: ask.salary, years: ask.years });
        if (res.accepted) log.resigned++;
      }
      const team = c.league.teams[c.userTeamId];
      if (team.roster.length < 14) {
        const fa = C.getFreeAgents(c).find((x) => x.ask.salary <= C.getFinances(c).capRoom);
        if (fa) { const r = C.signFreeAgent(c, fa.id, { salary: Math.round(fa.ask.salary * 1.15), years: fa.ask.years }); if (r.accepted) log.signed++; }
      }
    }
  }
  if (c.role === 'player' && c.userPlayerId) {
    for (const o of C.getSponsorOffers(c)) if (C.acceptSponsor(c, o.id).ok) log.sponsors++;
    const shop = C.getShop(c).find((x) => !x.maxed && x.price && x.price < c.user.cash * 0.3);
    if (shop && C.buy(c, shop.id).ok) log.bought++;
    if (c.week === 3) C.setTrainingFocus(c, ['attack', 'pass', 'serve', 'balanced'][c.season % 4], c.season % 3 === 0 ? 'extra' : 'normal');
    const offers = C.getOffers(c);
    if (offers.length) { const best = offers.reduce((a, b) => (b.salary > a.salary ? b : a)); assert.ok(C.acceptOffer(c, best.id).ok); log.offersTaken++; }
  }
}

function runCareer(role, division, seed, seasons = SEASONS) {
  const c = C.newCareer({ role, division, seed, coachName: 'Test Coach', player: { name: 'Test Athlete', pos: ['OH', 'S', 'MB', 'L', 'OPP'][seed % 5] } });
  if (role === 'coach') assert.ok(C.chooseTeam(c, C.getTeamChoices(c)[seed % 12].teamId).ok);
  const log = { events: 0, drills: 0, scouted: 0, drafted: 0, resigned: 0, signed: 0, sponsors: 0, bought: 0, offersTaken: 0, retirements: 0, draftees: 0, userOvr: [] };
  const firstSeasonIds = new Map();
  let prevAges = null;
  while (c.season <= seasons) {
    const s = c.season;
    assert.equal(c.phase, 'preseason');
    checkRostersAndLineups(c, `s${s} preseason`);
    if (prevAges) { let n = 0; for (const [id, age] of prevAges) { const p = c.league.players[id]; if (p) { assert.equal(p.age, age + 1, 'ages advance'); n++; } } assert.ok(n > 100); }
    let guard = 0;
    let sawReview = false, sawDraft = false, sawFA = false;
    while (c.season === s) {
      assert.ok(guard++ < 60, 'season ends in bounded steps');
      userActions(c, log);
      const fx = C.nextFixture(c);
      if (fx && guard % 3 === 0) {
        // feed a fake "real match" result through the 3D path sometimes
        const teams = C.matchTeams(c, fx);
        assert.equal(teams[0].careerTeamId, c.userTeamId);
        const cfg = C.matchConfig(c, fx);
        if (fx.stage === 'final') assert.equal(cfg.venue, 'coliseum');
        const r = C.recordUserMatch(c, fx.id, { winner: guard % 2, sets: guard % 2 ? [0, 1] : [1, 0], setScores: [guard % 2 ? [21, 25] : [25, 22]], stats: [{ kills: 14, aces: 2, blocks: 3, errors: 5, digs: 9 }, { kills: 12, aces: 1, blocks: 2, errors: 6, digs: 8 }] });
        assert.ok(r.ok, r.reason);
        assert.equal(C.nextFixture(c), null);
      } else if (fx && guard % 3 === 1) {
        const r = C.simulateUserMatch(c, fx.id); assert.ok(r.ok);
      }
      const phaseBefore = c.phase;
      const res = C.advanceWeek(c);
      assert.ok(res.ok && Array.isArray(res.events));
      if (c.phase === 'offseason-review' && !sawReview) {
        sawReview = true;
        checkSeasonComplete(c);
        assert.ok(C.getAwards(c).mvp, 'MVP awarded');
        prevAges = new Map(Object.values(c.league.players).filter((p) => !p.prospect).map((p) => [p.id, p.age]));
      }
      if (phaseBefore === 'offseason-review') { const before = c.league.retired.length; log.retirements += before >= 40 ? 1 : 0; }
      if (c.phase === 'offseason-draft') sawDraft = true;
      if (c.phase === 'offseason-freeagency' && !sawFA) {
        sawFA = true;
        assert.ok(c.draft.done, 'draft complete');
        assert.equal(c.draft.order.length, 24, 'two rounds');
        assert.ok(c.draft.order.every((o) => o.playerId), 'every pick made');
        log.draftees += 24;
      }
      if (['regular', 'playoffs'].includes(c.phase) && guard % 7 === 0) checkPlayers(c, `s${s} w${c.week}`);
    }
    assert.ok(sawReview && sawDraft && sawFA, 'offseason steps ran');
    // ages advanced exactly once: prevAges holds pre-offseason ages, offseason added 1 (checked at next preseason)
    checkPlayers(c, `s${s} end`);
    checkMoney(c, `s${s} end`);
    walkFinite(c);
    if (c.role === 'player' && c.userPlayerId) log.userOvr.push({ age: c.league.players[c.userPlayerId].age - 1, ovr: c.league.players[c.userPlayerId].seasons.slice(-1)[0].ovr });
    firstSeasonIds.set(s, c.league.retired.length);
  }
  return { c, log };
}

const ROLES = [['coach', 'boys', 3], ['coach', 'girls', 8], ['player', 'boys', 5], ['player', 'girls', 12]].map(([r, d, s]) => [r, d, s + SEED_OFFSET * 13]);
const results = {};

for (const [role, division, seed] of ROLES) {
  test(`${role} career, ${division}, ${SEASONS} seasons`, () => {
    const { c, log } = runCareer(role, division, seed);
    results[role + division] = { c, log };
    assert.equal(c.season, SEASONS + 1);
    assert.equal(c.history.champions.length, SEASONS);
    assert.ok(c.league.retired.length > 10, 'players retire');
    assert.ok(Object.values(c.league.players).some((p) => p.draft && p.draft.season >= 2), 'draft classes join the league');
    assert.ok(log.events > 0, 'story events happened');
    if (role === 'coach') {
      assert.ok(log.drills > 50 && log.scouted > 5, 'coach systems used');
      assert.ok(c.history.awards.every((a) => a.coachOfYear));
    } else {
      assert.ok(log.offersTaken >= 2, 'offers taken (entry + free agency)');
      // athlete progression: grows early, declines late
      const at = (age) => log.userOvr.find((x) => x.age === age)?.ovr;
      assert.ok(at(26) > at(22) + 5, `athlete grows: ${JSON.stringify(log.userOvr)}`);
      assert.ok(at(31) <= Math.max(...log.userOvr.map((x) => x.ovr)), 'peak is not at 31+');
      assert.ok(Math.max(...log.userOvr.map((x) => x.ovr)) <= 92, 'no runaway OVR');
    }
    const size = JSON.stringify(c).length;
    assert.ok(size < 900 * 1024, `save small (${size} bytes)`);
    // league OVR spread stays sane
    const ovrs = Object.values(c.league.players).filter((p) => p.teamId).map((p) => C.ovrOf(p));
    const mean = ovrs.reduce((a, b) => a + b, 0) / ovrs.length;
    assert.ok(mean > 55 && mean < 74, `league mean OVR ${mean}`);
    assert.ok(Math.max(...ovrs) <= 95 && Math.min(...ovrs) >= 30);
  });
}

test('save -> load deep-equal, and the loaded career continues identically', () => {
  const { c } = runCareer('coach', 'boys', 21, 2);
  assert.ok(C.save(c, 1).ok);
  const loaded = C.load(1);
  assert.deepStrictEqual(loaded, c);
  const a = JSON.parse(JSON.stringify(c)), b = C.load(1);
  for (let i = 0; i < 35; i++) { C.advanceWeek(a); C.advanceWeek(b); }
  assert.equal(JSON.stringify(a), JSON.stringify(b), 'deterministic from a save');
  const slots = C.listSlots();
  assert.equal(slots[0].empty, false);
  assert.equal(slots[0].summary.role, 'coach');
  assert.ok(C.deleteSlot(1).ok);
  assert.equal(C.load(1), null);
  // player role too
  const p = runCareer('player', 'girls', 22, 1).c;
  C.save(p, 3);
  assert.deepStrictEqual(C.load(3), p);
});

test('migrate from schema v1 and fail soft on corrupt saves', () => {
  const c = C.newCareer({ role: 'player', division: 'boys', seed: 5, player: { name: 'Old Save', pos: 'S' } });
  for (let i = 0; i < 6; i++) C.advanceWeek(c);
  const v1 = JSON.parse(JSON.stringify(c));
  v1.schemaVersion = 1;
  v1.inbox = v1.news; delete v1.news;
  delete v1.settings; delete v1.history.records; delete v1.pendingMatch;
  for (const p of Object.values(v1.league.players)) for (const s of p.seasons) delete s.starts;
  const m = C.migrate({ schemaVersion: 1, savedAt: 1, career: v1 });
  assert.ok(m);
  assert.equal(m.schemaVersion, C.SCHEMA_VERSION);
  assert.deepEqual(m.news, c.news);
  assert.equal(m.inbox, undefined);
  assert.equal(m.settings.matchLength, 'set25');
  assert.deepEqual(m.history.records, {});
  for (let i = 0; i < 10; i++) assert.ok(C.advanceWeek(m).ok);
  // corrupt
  ls.set('spikeline.career.v1.slot2', '{not json');
  assert.equal(C.load(2), null);
  assert.equal(C.listSlots()[1].corrupt, true);
  ls.set('spikeline.career.v1.slot2', JSON.stringify({ schemaVersion: 2, career: { role: 'coach', league: { teams: 3 } } }));
  assert.equal(C.load(2), null);
  ls.set('spikeline.career.v1.slot2', JSON.stringify({ schemaVersion: 99, career: c }));
  assert.equal(C.load(2), null, 'newer schema refused, not crashed');
  assert.equal(C.migrate(null), null);
  assert.equal(C.deserialize('garbage'), null);
  C.deleteSlot(2);
});

function coachAtPreseason(seed) {
  const c = C.newCareer({ role: 'coach', division: 'boys', seed, coachName: 'Drill Sergeant' });
  C.chooseTeam(c, C.getTeamChoices(c)[10].teamId);
  return c;
}
function avgRating(c, ids, k) { const ps = ids.map((id) => c.league.players[id]).filter((p) => p && p.teamId === c.userTeamId); return ps.reduce((s, p) => s + p.ratings[k], 0) / ps.length; }

test('drills and a focused training plan raise the targeted ratings vs no training', () => {
  const base = coachAtPreseason(31);
  const ids = [...base.league.teams[base.userTeamId].roster];
  const A = JSON.parse(JSON.stringify(base)), B = JSON.parse(JSON.stringify(base));
  const s0 = avgRating(base, ids, 'serve'), b0 = avgRating(base, ids, 'block');
  assert.ok(C.setTrainingPlan(A, { focus: { serve: 3, pass: 0, set: 0, attack: 0, block: 0, jump: 0, speed: 0 }, intensity: 'normal' }).ok);
  assert.ok(C.setTrainingPlan(B, { intensity: 'rest' }).ok);
  for (const c of [A, B]) {
    while (c.phase !== 'playoffs' && c.phase !== 'final' && c.phase !== 'offseason-review') {
      if (c === A) { let g = 5; while (g-- > 0 && C.runDrill(A, 'serve-ladder', 'all').ok); }
      C.advanceWeek(c);
    }
  }
  const dA = avgRating(A, ids, 'serve') - s0, dB = avgRating(B, ids, 'serve') - s0;
  const blA = avgRating(A, ids, 'block') - b0;
  assert.ok(dA > dB + 0.25, `serve gain trained ${dA.toFixed(3)} vs rest ${dB.toFixed(3)}`);
  assert.ok(dA > blA + 0.15, `targeted rating grows more than untargeted (serve ${dA.toFixed(3)} vs block ${blA.toFixed(3)})`);
  // preview makes no changes
  const snap = JSON.stringify(A);
  C.previewDrill(A, 'block-wall', 'MB');
  assert.equal(JSON.stringify(A), snap);
});

test('player role: playing time and offers respond to OVR', () => {
  const base = C.newCareer({ role: 'player', division: 'boys', seed: 41, player: { name: 'Swing Test', pos: 'OH' } });
  const rot = C.getOffers(base).find((o) => o.role === 'Rotation');
  assert.ok(C.acceptOffer(base, rot.id).ok);
  const mk = (delta) => {
    const c = JSON.parse(JSON.stringify(base));
    const me = c.league.players[c.userPlayerId];
    for (const k of RATING_KEYS) { me.ratings[k] = Math.min(10, Math.max(1, me.ratings[k] + delta)); me.caps[k] = Math.max(me.caps[k], me.ratings[k]); }
    return c;
  };
  const hi = mk(+2.5), lo = mk(-2);
  for (const c of [hi, lo]) for (let i = 0; i < 12; i++) C.advanceWeek(c);
  const starts = (c) => c.league.players[c.userPlayerId].stats.season.starts;
  assert.ok(starts(hi) >= 9, `star starts: ${starts(hi)}`);
  assert.ok(starts(lo) <= 3, `weak player mostly benched: ${starts(lo)}`);
  assert.ok(C.getHub(hi).player.starting && !C.getHub(lo).player.starting);
  // free agency offers
  for (const c of [hi, lo]) { c.league.players[c.userPlayerId].contract.years = 0; c.phase = 'offseason-freeagency'; pcInternal.freeAgencyStart(c); }
  const best = (c) => Math.max(...C.getOffers(c).map((o) => o.salary));
  assert.ok(C.getOffers(hi).length >= 2 && C.getOffers(lo).length >= 1);
  assert.ok(best(hi) > best(lo) * 1.5, `star offers ${best(hi)} vs ${best(lo)}`);
  assert.ok(C.getOffers(hi).filter((o) => o.role === 'Starter').length > C.getOffers(lo).filter((o) => o.role === 'Starter').length);
});

test('trades: fair deals pass, lopsided and roster-breaking ones fail with a reason', () => {
  const c = coachAtPreseason(51);
  const me = c.league.teams[c.userTeamId];
  const other = c.league.teams[c.league.order.find((id) => id !== me.id)];
  const mine = me.roster.map((id) => c.league.players[id]).sort((a, b) => C.ovrOf(a) - C.ovrOf(b));
  const theirs = other.roster.map((id) => c.league.players[id]).sort((a, b) => C.ovrOf(b) - C.ovrOf(a));
  const r1 = C.proposeTrade(c, { teamId: other.id, give: mine.slice(0, 3).map((p) => p.id), get: [theirs[0].id] });
  assert.equal(r1.accepted, false); assert.ok(r1.reason.length > 5);
  const r2 = C.proposeTrade(c, { teamId: other.id, give: [], get: [theirs[5].id] });
  assert.equal(r2.accepted, false);
  // our best for their weakest same-position player: they accept
  const star = mine[mine.length - 1];
  const weak = other.roster.map((id) => c.league.players[id]).filter((p) => p.pos === star.pos).sort((a, b) => C.ovrOf(a) - C.ovrOf(b))[0];
  const r3 = C.proposeTrade(c, { teamId: other.id, give: [star.id], get: [weak.id] });
  assert.equal(r3.accepted, true, r3.reason);
  assert.equal(c.league.players[star.id].teamId, other.id);
  assert.equal(c.league.players[weak.id].teamId, me.id);
  // after the deadline: closed
  c.phase = 'regular'; c.week = 18;
  const r4 = C.evaluateTrade(c, { teamId: other.id, give: [weak.id], get: [] });
  assert.equal(r4.accepted, false); assert.match(r4.reason, /window/);
});

test('quick-sim: better teams usually win, upsets happen', async () => {
  const { simMatch } = await import('../js/career/quicksim.js');
  const { lineupOvr } = await import('../js/career/league.js');
  const c = coachAtPreseason(61);
  let n = 0, w = 0, big = 0, bigW = 0;
  for (let k = 0; k < 1200; k++) {
    const a = c.league.order[k % 12], b = c.league.order[Math.floor(k / 12) % 12];
    if (a === b) continue;
    const oa = lineupOvr(c, c.league.teams[a]), ob = lineupOvr(c, c.league.teams[b]);
    if (Math.abs(oa - ob) < 4) continue;
    const r = simMatch(c, a, b, {});
    const strong = oa > ob ? a : b;
    n++; if (r.winnerId === strong) w++;
    if (Math.abs(oa - ob) >= 8) { big++; if (r.winnerId === strong) bigW++; }
    for (const s of r.setScores) assert.ok(Math.max(...s) >= 15 && Math.abs(s[0] - s[1]) >= 2);
  }
  const rate = w / n;
  assert.ok(rate > 0.6 && rate < 0.9, `stronger team win rate ${rate}`);
  if (big > 20) assert.ok(bigW / big < 0.97, 'even big favourites lose sometimes');
});

test('no dead ends: advancing from any phase without user input always progresses', () => {
  for (const role of ['player', 'coach']) {
    const c = C.newCareer({ role, division: 'girls', seed: 77 });   // no team picked, no offer accepted
    for (let i = 0; i < 80 && c.season < 3; i++) {
      const h = C.getHub(c);
      assert.ok(h.actions.some((a) => a.id === 'advance'));
      C.advanceWeek(c);
    }
    assert.equal(c.season, 3);
    assert.ok(c.userTeamId);
  }
  // player retires into coaching
  const p = C.newCareer({ role: 'player', division: 'boys', seed: 78 });
  for (let i = 0; i < 80 && c2phase(p) !== 'offseason-review'; i++) C.advanceWeek(p);
  assert.equal(C.retire(p).ok, true);
  assert.ok(C.getJobOffers(p).length >= 1);
  const j = C.getJobOffers(p)[0];
  assert.ok(C.acceptJobOffer(p, j.id).ok);
  assert.equal(p.role, 'coach');
  for (let i = 0; i < 50 && p.season < 3; i++) C.advanceWeek(p); // [intl] season 2 has an international event (+6 steps)
  assert.equal(p.season, 3);
  assert.ok(C.getHistory(p).playerCareer);
});
function c2phase(c) { return c.phase; }
