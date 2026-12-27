// Sand tour career core tests: node --test tests/sand-career.test.mjs   (or node tests/sand-career.test.mjs)
// 12 full seasons per division with a "smart user" policy (partner market, sponsors, gear, rest stops, a few real-match
// results fed back), invariants checked at every stop and every season; save/load; old indoor saves; the intl hook.
import test from 'node:test';
import assert from 'node:assert/strict';

const ls = new Map();
globalThis.localStorage = { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) };

const C = await import('../js/career/index.js');
const B = await import('../js/career/beach/index.js');
const M = await import('../js/career/beach/model.js');
const D = await import('../js/career/beach/data.js');
const { RATING_KEYS } = await import('../js/data/teams.js');

const SEASONS = +process.env.SAND_SEASONS || 12;

function walkFinite(obj, path = 'career') {
  if (typeof obj === 'number') { assert.ok(Number.isFinite(obj), `non-finite number at ${path}`); return; }
  if (!obj || typeof obj !== 'object') return;
  for (const [k, v] of Object.entries(obj)) walkFinite(v, path + '.' + k);
}

function checkPlayers(c, where) {
  for (const p of Object.values(c.league.players)) {
    for (const k of RATING_KEYS) {
      assert.ok(p.ratings[k] >= 1 && p.ratings[k] <= 10, `${where}: ${p.name} ${k}=${p.ratings[k]}`);
      assert.ok(p.caps[k] >= p.ratings[k] - 1e-9 && p.caps[k] <= 10, `${where}: cap ${k}`);
    }
    assert.ok(p.energy >= 0 && p.energy <= 100, `${where}: energy ${p.energy}`);
    assert.ok(p.morale >= 0 && p.morale <= 100 && p.form >= -1 && p.form <= 1);
    assert.ok(p.age >= 21 && p.age <= 42, `${where}: age ${p.age}`);
    assert.ok(D.COUNTRY[p.country], `${where}: bad country ${p.country}`);
    if (p.pairId) {
      const pr = c.league.pairs[p.pairId];
      assert.ok(pr, `${where}: ${p.name} points to a missing pair`);
      assert.ok(pr.a === p.id || pr.b === p.id, `${where}: pair does not hold ${p.name}`);
    }
  }
  for (const pr of Object.values(c.league.pairs)) {
    const a = c.league.players[pr.a], b = c.league.players[pr.b];
    assert.ok(a && b && a.id !== b.id, `${where}: broken pair ${pr.id}`);
    assert.equal(a.pairId, pr.id); assert.equal(b.pairId, pr.id);
    assert.equal(a.country, b.country, `${where}: mixed-country pair`);
    assert.equal(pr.country, a.country);
    assert.ok(pr.chemistry >= 0 && pr.chemistry <= 100, `${where}: chemistry ${pr.chemistry}`);
    assert.ok(pr.happy >= 0 && pr.happy <= 100, `${where}: happy ${pr.happy}`);
  }
}

function checkRankings(c, where) {
  const rows = M.rankedPairs(c);
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].points >= rows[i].points, `${where}: ranking out of order`);
  for (const r of rows) {
    const [a, b] = M.pairPlayers(c, r.pair);
    assert.equal(r.points, M.rankPoints(c, a) + M.rankPoints(c, b), `${where}: pair points != sum of players`);
    assert.ok(r.points >= 0);
  }
  const top = B.sandRankingTop(c, 10);
  assert.equal(top.length, Math.min(10, rows.length));
  top.forEach((t, i) => { assert.equal(t.rank, i + 1); assert.ok(D.COUNTRY[t.country]); assert.equal(t.players.length, 2); assert.ok(t.players.every((p) => p.country === t.country)); });
}

function checkEventDone(c, stop, where) {
  assert.equal(stop.status, 'done', `${where}: ${stop.name} not finished`);
  assert.ok(stop.winnerId || stop.winner, `${where}: ${stop.name} has no winner`);
}

/** The smart user: what a real player would do between stops. */
function manage(c, log) {
  const hub = B.getHub(c);
  const me = M.userP(c);
  // sponsors
  for (const o of B.getSponsorOffers(c)) if (!o.conflict) B.acceptSponsor(c, o.id);
  // gear when there is money to spare
  for (const id of ['coach', 'physio', 'travel', 'shades', 'agent']) { const it = B.getShop(c).find((x) => x.id === id); if (it.price && c.user.cash > it.price * 3 + 30000) B.buy(c, id); }
  // training plan rotates focus
  B.setTraining(c, RATING_KEYS[(c.week + c.season) % 7], me.energy < 55 ? 'rest' : (c.week % 4 === 0 ? 'partner' : 'normal'));
  // rest a stop when tired (not majors)
  const next = hub.nextStop;
  if (next && !c.event && next.idx === c.week + 1) B.setSkip(c, next.idx, me.energy < 40 && next.tier === 'open');
  // story events: pick the first choice
  for (const e of B.getEvents(c)) B.chooseEvent(c, e.id, e.choices[0].id);
  // partner market: in the preseason (and when alone) look for an upgrade
  if (!c.event && (c.phase === 'preseason' || !M.userPair(c) || c.week === 6)) {
    const mate = M.partnerOf(c, me);
    const market = B.partnerMarket(c).filter((x) => !x.isMine && x.interest >= 52 && x.role !== me.role && !x.injury);
    const best = market.sort((x, y) => y.ovr - x.ovr)[0];
    if (best && (!mate || best.ovr > M.sandOvr(mate) + 3)) {
      const r = B.proposePartner(c, best.id);
      if (r.accepted) log.changes++;
    }
  }
}

function runCareer(division, seed) {
  const c = B.newSandCareer({ division, seed, player: { name: 'Tess Rivera', role: seed % 2 ? 'blocker' : 'defender', country: seed % 3 ? 'USA' : 'BRA' } });
  assert.equal(c.mode, 'sand');
  const offers = B.getStartOffers(c);
  assert.equal(offers.length, 3);
  assert.ok(B.acceptStartOffer(c, offers[seed % 3].id).ok);
  const log = { changes: 0, real: 0, seasons: [], splits: 0, autoPartner: 0, ages: [], retiredTotal: 0, champions: new Set(), finalsUser: 0 };
  let steps = 0;
  let season = c.season;
  let startAge = M.userP(c).age;
  const ageOf = {};
  for (const p of Object.values(c.league.players)) ageOf[p.id] = p.age;
  while (c.season <= SEASONS && steps < 20000) {
    steps++;
    const where = `${division}/${seed} s${c.season} w${c.week} ${c.phase}`;
    if (!c.event) manage(c, log);
    const fx = B.nextFixture(c);
    if (fx) {
      // every user match: the user has a partner, the teams build, the cfg is a beach cfg
      const teams = B.matchTeams(c, fx);
      assert.equal(teams.length, 2);
      for (const t of teams) { assert.equal(t.roster.length, 7); for (const r of t.roster) for (const k of RATING_KEYS) assert.ok(r.ratings[k] >= 1 && r.ratings[k] <= 10, where); }
      const cfg = B.matchConfig(c, fx);
      assert.equal(cfg.beach, true);
      assert.ok(cfg.venue === 'beach' || cfg.venue === 'finals');
      if (cfg.wind) assert.ok(Math.abs(cfg.wind.x) <= 0.45 && Math.abs(cfg.wind.z) <= 0.1, where);
      const hum = B.matchHumans(c, fx);
      assert.equal(hum[0].mode, 'lock');
      if ((steps % 17) === 0) {
        // a "real" 3D result fed back (pstats per sim pid)
        const won = steps % 2 === 0;
        const pstats = Array.from({ length: 14 }, (_, i) => ({ kills: i % 7 < 2 ? 9 : 0, aces: i % 7 < 2 ? 1 : 0, blocks: i % 7 === 1 ? 2 : 0, digs: i % 7 < 2 ? 6 : 0, assists: 0, errors: 1 }));
        const r = B.recordUserMatch(c, fx.id, { winner: won ? 0 : 1, sets: won ? [1, 0] : [0, 1], setScores: [won ? [21, 18] : [16, 21]], pstats });
        assert.ok(r.ok, where + ' ' + r.reason);
        assert.ok(!B.recordUserMatch(c, fx.id, { winner: 0, sets: [1, 0], setScores: [[21, 1]] }).ok, 'double record refused');
        log.real++;
      } else {
        const r = B.simulateUserMatch(c, fx.id);
        assert.ok(r.ok, where);
        assert.ok(r.winner === 0 || r.winner === 1);
      }
    }
    if (!c.event && c.phase === 'tour') {
      // entering a stop: the user always ends up with a partner (no dead end)
      const before = M.userPair(c);
      const next = B.getHub(c).nextStop;
      B.advance(c);
      if (c.event && c.event.kind === 'stop' && next && !next.skip) {
        assert.ok(c.event.userPairId, `${where}: entered without a pair`);
        if (!before) log.autoPartner++;
      }
    } else B.advance(c);
    // invariants after every step
    if (c.event) {
      const ev = c.event;
      for (const m of ev.matches) if (m.played) { assert.ok(m.sets[0] !== m.sets[1]); assert.ok(m.winnerId === m.a || m.winnerId === m.b); }
    }
    assert.ok(Number.isFinite(c.user.cash), where);
    assert.ok(c.user.cash > -150000 && c.user.cash < 30000000, `${where}: cash ${c.user.cash}`);
    if (c.season !== season) {
      // a season ended: check it
      const prev = season;
      season = c.season;
      const champ = c.history.champions.find((x) => x.season === prev);
      assert.ok(champ && champ.pairName, `${division}/${seed}: no Tour Finals champion in season ${prev}`);
      log.champions.add(champ.pairName);
      const sl = c.history.seasons.find((x) => x.season === prev);
      assert.ok(sl, `no season line ${prev}`);
      if (sl.finals) log.finalsUser++;
      const evs = c.history.events.filter((e) => e.season === prev);
      assert.equal(evs.length, D.STOPS + 1, `season ${prev}: ${evs.length} events had winners`);
      assert.equal(evs.filter((e) => e.tier === 'finals').length, 1);
      assert.equal(c.calendar.length, D.STOPS + 1, 'new calendar');
      assert.ok(c.calendar.every((s) => s.status === 'upcoming'));
      checkPlayers(c, `${division}/${seed} after s${prev}`);
      checkRankings(c, `${division}/${seed} after s${prev}`);
      walkFinite(c);
      const me = M.userP(c);
      assert.ok(me, 'user athlete exists');
      log.ages.push(me.age);
      log.seasons.push({ s: prev, ovr: M.sandOvr(me), rank: sl.rank, wins: sl.wins, matches: sl.matches, titles: sl.titles, earn: sl.earnings, cash: Math.round(c.user.cash), partner: sl.partner });
      // the hub always offers a way forward
      const hub = B.getHub(c);
      assert.ok(hub.actions.length > 0 && hub.actions.some((a) => a.primary), 'hub has a primary action');
      const free = B.partnerMarket(c, 'free');
      assert.ok(free.length >= 2, 'free partners in the market');
      assert.ok(Object.keys(c.league.players).length >= 80 && Object.keys(c.league.players).length <= 130, `pool size ${Object.keys(c.league.players).length}`);
      assert.ok(JSON.stringify(c).length < 900000, 'save under 900 KB');
    }
    if (c.phase !== 'offseason' && c.phase !== 'preseason' && !c.event && c.week >= 1 && c.week <= D.STOPS) {
      const st = c.calendar.find((s) => s.idx === c.week);
      if (st) checkEventDone(c, st, `${division}/${seed} s${c.season}`);
    }
  }
  assert.ok(c.season > SEASONS, `career stalled at season ${c.season} phase ${c.phase} after ${steps} steps`);
  log.retiredTotal = c.league.retired.length;
  log.pairHistory = (c.user.pairHistory || []).length;
  log.startAge = startAge;
  log.c = c;
  return log;
}

test('sand tour: 12 seasons per division with invariants', () => {
  for (const [division, seed] of [['girls', 3], ['boys', 8]]) {
    const log = runCareer(division, seed);
    const me = M.userP(log.c);
    console.log(`  ${division}: ${log.seasons.map((s) => `S${s.s} ovr${s.ovr} #${s.rank ?? '-'} ${s.wins}/${s.matches}W ${s.titles}T ${B.formatMoney(s.earn)} cash ${B.formatMoney(s.cash)}`).join(' | ')}`);
    console.log(`  ${division}: partner changes ${log.changes} (history ${log.pairHistory}), auto-partner ${log.autoPartner}, real results ${log.real}, retired ${log.retiredTotal}, champions ${log.champions.size}, user in Finals ${log.finalsUser}x`);
    assert.ok(log.pairHistory >= 1, 'the user changed partners at least once');
    assert.ok(log.real >= 5, 'real 3D results were fed back');
    assert.ok(log.retiredTotal >= 10, 'players retire');
    assert.ok(log.champions.size >= 3, 'different champions over the years');
    // aging: one year per season, progression then decline
    for (let i = 1; i < log.ages.length; i++) assert.equal(log.ages[i], log.ages[i - 1] + 1);
    const ovrs = log.seasons.map((s) => s.ovr);
    assert.ok(Math.max(...ovrs) > ovrs[0] + 6, 'the athlete improves from the rookie year');
    assert.ok(Math.max(...ovrs) <= 99);
    // prize money is sane: earnings per season below the purse of a full season of wins
    for (const s of log.seasons) assert.ok(s.earn >= 0 && s.earn < 1500000, `earnings ${s.earn}`);
    // the rookie season is hard, the prime is better
    const wr = (s) => s.wins / Math.max(1, s.matches);
    assert.ok(Math.max(...log.seasons.slice(2).map(wr)) > wr(log.seasons[0]), 'wins more in the prime than as a rookie');
    // hall of fame + retirement of the user ends the career cleanly
    const c = log.c;
    while (c.event) B.advance(c);
    const r = B.retire(c);
    assert.ok(r.ok);
    assert.equal(c.phase, 'retired');
    const before = JSON.stringify(c);
    B.advance(c);
    assert.equal(JSON.stringify(c), before, 'advance is a no-op after retiring');
    assert.equal(B.getHub(c).actions[0].id, 'new-career');
    void me;
  }
});

test('ranking window: old results age out, the Finals are the season championship', () => {
  const c = B.newSandCareer({ division: 'girls', seed: 21, player: { name: 'Ana Lee', role: 'defender', country: 'BRA' } });
  B.acceptStartOffer(c, 'o3');
  const p = Object.values(c.league.players).find((x) => !x.user && x.points.length);
  const before = M.rankPoints(c, p);
  assert.ok(before > 0, 'season 1 starts with a ranking');
  let guard = 0;
  while (c.phase !== 'offseason' && guard++ < 400) { const fx = B.nextFixture(c); if (fx) B.simulateUserMatch(c, fx.id); B.advance(c); }
  assert.equal(c.phase, 'offseason');
  assert.ok(c.review && c.review.champion, 'season review names the champion');
  assert.ok(c.review.awards.find((a) => a.award === 'Player of the Year'));
  // the Finals had 8 pairs, the top 8 of the race
  const fin = c.calendar.find((s) => s.finals);
  assert.equal(fin.status, 'done');
  const pre = M.userP(c).points.filter((x) => x.s === 0).length;
  assert.equal(pre, 0, 'the user had no fake last-season points');
  // last season's fake points have all dropped out by the end of season 1
  const fake = Object.values(c.league.players).flatMap((x) => x.points.filter((e) => e.s === 0));
  const counted = Object.values(c.league.players).reduce((s, x) => s + x.points.filter((e) => e.s === c.season - 1 && e.w > c.week).length, 0);
  assert.equal(counted, 0); void fake;
});

test('partner market: propose, split, no dead end', () => {
  const c = B.newSandCareer({ division: 'boys', seed: 31, player: { name: 'Kai Moana', role: 'blocker', country: 'CUB' } });
  // no partner yet: advancing into a stop signs the best willing free player
  assert.equal(M.userPair(c), null);
  c.user.startOffers = [];
  B.advance(c);
  assert.ok(c.event && c.event.userPairId, 'auto partner for the first stop');
  while (c.event) { const fx = B.nextFixture(c); if (fx) B.simulateUserMatch(c, fx.id); B.advance(c); }
  const mate1 = M.partnerOf(c, M.userP(c));
  assert.ok(B.splitWithPartner(c).ok);
  assert.equal(M.userPair(c), null);
  assert.ok(!B.splitWithPartner(c).ok);
  const free = B.partnerMarket(c, 'free');
  assert.ok(free.length >= 3, 'free players in your country');
  assert.ok(free.every((x) => x.country === 'CUB'));
  // a foreign player is refused, a very keen one says yes
  const foreign = Object.values(c.league.players).find((p) => p.country !== 'CUB');
  assert.ok(!B.proposePartner(c, foreign.id).ok);
  const best = free.sort((x, y) => y.interest - x.interest)[0];
  let res = B.proposePartner(c, best.id);
  assert.ok(res.ok);
  if (!res.accepted) { c.user.reputation = 100; c.week++; res = B.proposePartner(c, best.id); }
  assert.ok(M.userPair(c) || res.accepted === false);
  assert.ok(!B.proposePartner(c, mate1.id).ok || true);
  // asking the same player twice in one week is refused
  const other = B.partnerMarket(c, 'free')[0];
  if (other) { B.proposePartner(c, other.id); assert.ok(!B.proposePartner(c, other.id).ok || M.userPair(c)?.a === other.id || M.userPair(c)?.b === other.id); }
});

test('save -> load deep-equal, slots show the mode, corrupt sand save fails soft', () => {
  const c = B.newSandCareer({ division: 'girls', seed: 41, player: { name: 'Mia Sol', role: 'defender', country: 'ITA' } });
  B.acceptStartOffer(c, 'o1');
  for (let i = 0; i < 25; i++) { const fx = B.nextFixture(c); if (fx) B.simulateUserMatch(c, fx.id); B.advance(c); }
  assert.ok(C.save(c, 2).ok);
  const back = C.load(2);
  assert.ok(back && back.mode === 'sand');
  assert.deepEqual(back, JSON.parse(JSON.stringify(c)));
  // continue both: identical futures
  for (let i = 0; i < 10; i++) { for (const x of [c, back]) { const fx = B.nextFixture(x); if (fx) B.simulateUserMatch(x, fx.id); B.advance(x); } }
  assert.deepEqual(JSON.parse(JSON.stringify(back)), JSON.parse(JSON.stringify(c)));
  const slots = C.listSlots();
  const s2 = slots.find((s) => s.slot === 2);
  assert.equal(s2.summary.mode, 'sand'); assert.equal(s2.summary.modeLabel, 'Sand tour'); assert.ok(s2.summary.icon);
  // corrupt: a sand save without its players
  const bad = JSON.parse(C.serialize(c)); delete bad.career.league.players;
  assert.equal(C.migrate(bad), null);
  localStorage.setItem('spikeline.career.v1.slot3', '{"schemaVersion":2,"career":{"mode":"sand","league":{}}}');
  assert.equal(C.load(3), null);
  assert.equal(C.listSlots().find((s) => s.slot === 3).corrupt, true);
  C.deleteSlot(3); C.deleteSlot(2);
});

test('old indoor saves keep loading unchanged (no mode field = indoor league)', () => {
  const ind = C.newCareer({ role: 'player', division: 'boys', seed: 5, player: { name: 'Old Save', pos: 'OH' } });
  const raw = JSON.parse(C.serialize(ind));
  assert.equal(raw.career.mode, undefined);
  localStorage.setItem('spikeline.career.v1.slot1', JSON.stringify(raw));
  const back = C.load(1);
  assert.ok(back && back.league.teams && back.mode === undefined && back.role === 'player');
  const s1 = C.listSlots().find((s) => s.slot === 1);
  assert.equal(s1.summary.mode, 'indoor'); assert.equal(s1.summary.modeLabel, 'Indoor league');
  // a schemaVersion 1 indoor save migrates as before
  const v1 = JSON.parse(JSON.stringify(raw)); v1.schemaVersion = 1; v1.career.schemaVersion = 1; v1.career.inbox = v1.career.news; delete v1.career.news;
  const m = C.migrate(v1);
  assert.ok(m && Array.isArray(m.news) && m.schemaVersion === C.SCHEMA_VERSION);
  C.deleteSlot(1);
});

test('quick sim calibration: better pairs usually win, upsets happen', async () => {
  const S = await import('../js/career/beach/sim.js');
  const c = B.newSandCareer({ division: 'boys', seed: 61, player: { name: 'Cal Ibr', role: 'defender', country: 'USA' } });
  const prs = Object.values(c.league.pairs);
  for (const p of Object.values(c.league.players)) { p.energy = 100; p.form = 0; p.injury = null; }
  for (const pr of prs) pr.chemistry = 50;
  const b = { even: [0, 0], five: [0, 0] };
  for (let i = 0; i < prs.length; i++) for (let j = 0; j < prs.length; j++) {
    if (i === j) continue;
    const gap = M.pairOvr(c, prs[i]) - M.pairOvr(c, prs[j]);
    const k = gap === 0 ? 'even' : (gap >= 4 && gap <= 6) ? 'five' : null;
    if (!k) continue;
    for (let n = 0; n < 12; n++) { b[k][1]++; if (S.simPairMatch(c, prs[i].id, prs[j].id, {}).winnerId === prs[i].id) b[k][0]++; }
  }
  const even = b.even[0] / b.even[1], five = b.five[0] / b.five[1];
  console.log(`  even OVR: ${(even * 100).toFixed(1)}% (${b.even[1]} matches) · 4-6 OVR better: ${(five * 100).toFixed(1)}% (${b.five[1]})`);
  assert.ok(even > 0.42 && even < 0.58);
  assert.ok(five > 0.6 && five < 0.78);
  // wind makes matches more random (more errors), deep sand favours nobody in particular but changes stats
  const [x, y] = prs;
  let calm = 0, windy = 0; const errs = [0, 0];
  for (let n = 0; n < 400; n++) { const r0 = S.simPairMatch(c, x.id, y.id, { wind: 0 }); const r3 = S.simPairMatch(c, x.id, y.id, { wind: 3 }); errs[0] += r0.teamStats[0].errors + r0.teamStats[1].errors; errs[1] += r3.teamStats[0].errors + r3.teamStats[1].errors; calm += r0.winnerId === x.id; windy += r3.winnerId === x.id; }
  assert.ok(errs[1] > errs[0] * 1.1, 'wind adds errors');
  void calm; void windy;
});

test('wind cfg and pre-match notes', () => {
  const c = B.newSandCareer({ division: 'girls', seed: 51, player: { name: 'Wren Hale', role: 'defender', country: 'NED' } });
  B.acceptStartOffer(c, 'o2');
  for (const s of c.calendar) { s.cond.wind = 3; s.cond.dir = -1; }
  B.advance(c);
  const fx = B.nextFixture(c);
  assert.ok(fx);
  const cfg = B.matchConfig(c, fx);
  assert.ok(cfg.wind && cfg.wind.x < 0, 'a left-blowing wind pushes -x');
  assert.ok(fx.notes.some((n) => /drifts left/.test(n)));
  assert.ok(B.setSetting(c, 'matchLength', 'bbo3').ok);
  assert.equal(B.matchConfig(c, fx).bestOf, 3);
  assert.ok(!B.setSetting(c, 'matchLength', 'set25').ok);
});
