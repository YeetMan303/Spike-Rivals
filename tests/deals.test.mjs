// Brand deals (js/career/deals.js) for all career modes: node --test tests/deals.test.mjs  (or node tests/deals.test.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';

const ls = new Map();
globalThis.localStorage = { getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) };

const C = await import('../js/career/index.js');
const B = await import('../js/career/beach/index.js');
const D = await import('../js/career/deals.js');
const DATA = await import('../js/career/data.js');
const { contrastRatio } = await import('../js/data/teams.js');
const { createMatch, stepMatch, makeRng } = await import('../js/sim/match.js');
const { PRESET_TEAMS } = await import('../js/data/teams.js');
const { staffMult } = await import('../js/career/progress.js');

const player = (seed, pos = 'OH') => {
  const c = C.newCareer({ role: 'player', division: seed % 2 ? 'girls' : 'boys', seed, player: { name: 'Rae Collins', pos } });
  C.acceptOffer(c, C.getOffers(c)[0].id);
  return c;
};
const toWeek = (c, w) => { let g = 0; while ((c.phase === 'preseason' || c.week < w) && c.phase !== 'playoffs' && g++ < 60) C.advanceWeek(c); };
/** A deal straight onto the books (offer + sign) for focused tests. */
function give(c, opts = {}) {
  const o = D.makeOffer(c, opts);
  assert.ok(o, 'offer made');
  const r = D.signDeal(c, o.id);
  assert.ok(r.ok, r.reason);
  return c.user.sponsors.find((s) => s.id === o.id);
}
const freeBrand = (c, cats = []) => DATA.BRANDS.find((b) => !b.roles && !c.user.sponsors.some((s) => s.category === b.category) && !c.user.sponsorOffers.some((s) => s.brand === b.brand) && !['shoes', 'apparel', ...cats].includes(b.category));

test('brand data: invented names, one list, readable colours, every mark known', () => {
  const names = new Set();
  for (const b of DATA.BRANDS) {
    assert.ok(!names.has(b.brand), 'unique ' + b.brand); names.add(b.brand);
    assert.ok(b.word && b.colors && b.colors.main && b.colors.text && b.colors.accent, b.brand);
    assert.ok(contrastRatio(b.colors.main, b.colors.text) >= 2.2, `${b.brand} word readable (${contrastRatio(b.colors.main, b.colors.text).toFixed(2)})`);
    assert.ok(['bolt', 'star', 'ring', 'wave', 'chevron', 'drop', 'leaf', 'spark'].includes(b.mark), b.brand + ' mark');
  }
  assert.equal(DATA.BRAND_ALIAS['Orbitel Phones'], 'Halopip Phones');
  assert.ok(DATA.BRANDS.filter((b) => b.category === 'shoes').length >= 3, 'enough shoe brands for a clash');
});

test('a new player gets a first deal to consider by week 3 (both the screen path and the auto-sign path)', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const c = player(seed);
    const v = C.getDealsView(c);
    assert.ok(v.offers.length >= 1 && v.offers[0].kind === 'first', `seed ${seed}: first offer right after signing`);
    assert.ok(v.next && v.next.goals.length >= 2, 'the screen shows what opens the next tier');
    // auto path: never touch the offers screen, the season starts by itself
    const c2 = C.newCareer({ role: 'player', division: 'boys', seed: 100 + seed, player: { name: 'Auto Pro', pos: 'S' } });
    let first = null;
    for (let i = 0; i < 4 && first === null; i++) { C.advanceWeek(c2); if (C.getSponsorOffers(c2).length) first = c2.week; }
    assert.ok(first !== null && first <= 3, `seed ${100 + seed}: first offer by week 3 (got ${first})`);
  }
  const c = player(5);
  assert.equal(C.haggleSponsor(c, C.getSponsorOffers(c)[0].id, 'money').ok, false, 'a first deal is take it or leave it');
});

test('tiers rise with fame: reputation, followers, OVR, world rank / call-up, signature needs a big moment', () => {
  const c = player(3);
  assert.equal(D.openTier(c), 0);
  c.user.reputation = 40; assert.equal(D.openTier(c), 1, 'reputation 38+ opens national');
  c.user.reputation = 20; c.user.deals.fans = 30000; assert.equal(D.openTier(c), 1, '25K followers open national');
  c.user.deals.fans = 130000; assert.equal(D.openTier(c), 2, '120K followers open global');
  c.user.reputation = 85; assert.equal(D.openTier(c), 2, 'signature also needs an award or call-up');
  c.user.deals.signals.callups = 1; assert.equal(D.openTier(c), 3, 'call-up + fame opens the signature line');
  // offers follow the tier; pay grows with it
  c.phase = 'regular'; c.week = 4;
  const pays = [0, 1, 2].map((t) => { const o = D.makeOffer(c, { tier: t }); c.user.sponsorOffers = []; return o.perSeason; });
  assert.ok(pays[0] < pays[1] && pays[1] < pays[2], 'local < national < global pay: ' + pays.join(', '));
  assert.ok(D.getDealsView(c).slots.max >= 4, 'more deal slots once famous');
  // a real career: followers and tiers grow over seasons for a good player
  const g = player(4);
  let best = 0;
  for (let i = 0; i < 160 && g.season <= 6; i++) { for (const o of C.getSponsorOffers(g)) C.acceptSponsor(g, o.id); C.advanceWeek(g); best = Math.max(best, D.openTier(g)); }
  assert.ok(best >= 1 && g.user.deals.fans > 10000, `fame grows over a career (tier ${best}, ${g.user.deals.fans} followers)`);
});

test('haggling: accepted, halfway, firm and walked all happen; asks change the offer; two rounds max', () => {
  const seen = new Set();
  for (let seed = 1; seed <= 120 && seen.size < 4; seed++) {
    const c = player(seed);
    c.phase = 'regular'; c.week = 3;
    const o = D.makeOffer(c, { tier: 1 });
    const before = o.perSeason;
    const r = C.haggleSponsor(c, o.id, 'money');
    assert.ok(r.ok);
    seen.add(r.outcome);
    if (r.outcome === 'accepted') assert.equal(r.offer.perSeason, Math.round(before * 1.2 / 500) * 500);
    if (r.outcome === 'middle') assert.equal(r.offer.perSeason, Math.round(before * 1.1 / 500) * 500);
    if (r.outcome === 'walked') assert.ok(!c.user.sponsorOffers.some((x) => x.id === o.id), 'a brand that walks takes its offer away');
    if (r.outcome !== 'walked') {
      const r2 = C.haggleSponsor(c, o.id, 'money'); seen.add(r2.outcome);
      const left = c.user.sponsorOffers.find((x) => x.id === o.id);
      if (left) { const r3 = C.haggleSponsor(c, o.id, 'money'); assert.equal(r3.outcome, 'firm', 'third ask: final offer'); }
    }
  }
  assert.deepEqual([...seen].sort(), ['accepted', 'firm', 'middle', 'walked']);
  // shorter and lighter
  const c = player(9); c.phase = 'regular'; c.week = 2;
  let o = D.makeOffer(c, { tier: 2, seasons: 3 });
  o.haggle.patience = 0.95; c.user.reputation = 90;
  let r = C.haggleSponsor(c, o.id, 'shorter');
  assert.ok(['accepted', 'middle'].includes(r.outcome) ? r.offer.seasons === 2 : true);
  o = D.makeOffer(c, { tier: 2 }); o.haggle.patience = 0.95;
  const ev = o.duty.every;
  r = C.haggleSponsor(c, o.id, 'lighter');
  if (['accepted', 'middle'].includes(r.outcome)) assert.ok(r.offer.duty.every > ev, 'lighter duties come less often');
  assert.equal(C.haggleSponsor(c, 'nope', 'money').ok, false);
});

test('duties cost energy and training; skipping upsets the brand', () => {
  const c = player(11);
  toWeek(c, 2);
  const s = give(c, { tier: 2, brand: freeBrand(c).brand });
  s.duty = { kind: 'shoot', every: 1, offset: 0, energy: 5, train: 0.3, drill: 0 };
  const me = c.league.players[c.userPlayerId];
  assert.equal(C.getDealsView(c).duties.length, 1);
  assert.ok(Math.abs(D.trainMult(c) - 0.7) < 1e-9, 'a shoot week trains 30% less');
  // compare energy after one week with the duty done vs skipped (same rng state)
  const snap = JSON.stringify(c);
  me.energy = 80; C.advanceWeek(c); const done = c.league.players[c.userPlayerId].energy; const moodDone = c.user.sponsors.find((x) => x.id === s.id).mood;
  const c2 = JSON.parse(snap); c2.league.players[c2.userPlayerId].energy = 80;
  assert.ok(C.setDealDuty(c2, s.id, true).ok);
  assert.equal(D.trainMult(c2), 1, 'skipped: full training');
  C.advanceWeek(c2);
  const skipped = c2.league.players[c2.userPlayerId].energy; const moodSkip = c2.user.sponsors.find((x) => x.id === s.id).mood;
  assert.ok(done <= skipped - 4.9, `doing the shoot cost energy (${done} vs ${skipped})`);
  assert.ok(moodSkip < moodDone - 10, `skipping hurt the brand mood (${moodSkip} vs ${moodDone})`);
  assert.ok(C.getNews(c2, 10).some((n) => /skipped/.test(n.text)));
  // training really is lower on a shoot week (same rng, ratings growth compared)
  const c3 = JSON.parse(snap), c4 = JSON.parse(snap);
  c4.user.sponsors.find((x) => x.id === s.id).duty = { kind: 'none', every: 0, offset: 0, energy: 0, train: 0, drill: 0 };
  const sum = (cc) => Object.values(cc.league.players[cc.userPlayerId].ratings).reduce((a, b) => a + b, 0);
  const r0 = sum(c3); C.advanceWeek(c3); C.advanceWeek(c4);
  assert.ok(sum(c3) - r0 < sum(c4) - r0, 'less growth on a shoot week');
});

test('terms: a bonus pays the moment it is hit; a missed key term cuts the deal; an unhappy brand does not renew', () => {
  const c = player(12);
  toWeek(c, 2);
  const s = give(c, { tier: 1, brand: freeBrand(c).brand });
  const me = c.league.players[c.userPlayerId];
  s.terms = [{ id: 'b', kind: 'stat', stat: 'matches', target: me.stats.season.matches + 1, money: 7000, paid: false, missed: false },
    { id: 'k', kind: 'key', stat: 'starts', target: 99, money: 0, paid: false, missed: false }];
  s.seasonsLeft = 3;
  const cash0 = c.user.cash;
  C.advanceWeek(c);
  assert.ok(s.terms[0].paid, 'bonus paid after the match that hit it');
  assert.ok(c.user.cash - cash0 >= 7000 - 1, 'bonus money in the bank');
  assert.ok(C.getNews(c, 15).some((n) => /bonus!/.test(n.text)));
  // a second deal that will end unhappy
  const s2 = give(c, { tier: 0, brand: freeBrand(c).brand, seasons: 1 });
  s2.terms = s2.terms.filter((t) => t.kind !== 'key');
  let g = 0; while (!c.phase.startsWith('offseason') && g++ < 80) { s2.mood = 30; C.advanceWeek(c); }
  const h = c.user.deals.history;
  assert.ok(h.some((x) => x.brand === s.brand && x.how === 'cut'), 'key term missed: cut with seasons left');
  assert.ok(!c.user.sponsors.some((x) => x.id === s.id));
  assert.ok(h.some((x) => x.brand === s2.brand && x.how === 'ended' && /not renew/.test(x.why)), 'unhappy brand: no renewal');
  assert.ok(!c.user.sponsorOffers.some((o) => o.brand === s2.brand));
  // a happy one does renew (offer dated into next season)
  const c2 = player(13); toWeek(c2, 2);
  const s3 = give(c2, { tier: 0, brand: freeBrand(c2).brand, seasons: 1 });
  s3.terms = s3.terms.filter((t) => t.kind !== 'key');
  g = 0; while (!c2.phase.startsWith('offseason') && g++ < 80) { s3.mood = 80; C.advanceWeek(c2); }
  const ren = c2.user.sponsorOffers.find((o) => o.brand === s3.brand && o.kind === 'renewal');
  assert.ok(ren, 'happy brand offers a renewal');
  g = 0; while (c2.season === 1 && g++ < 10) C.advanceWeek(c2);
  assert.ok(c2.user.sponsorOffers.some((o) => o.id === ren.id), 'the renewal waits into the next season');
  assert.ok(C.acceptSponsor(c2, ren.id).ok);
});

test('exclusivity: one brand per category; global gear deals are head-to-toe', () => {
  const c = player(14); toWeek(c, 2);
  const shoes = DATA.BRANDS.filter((b) => b.category === 'shoes');
  give(c, { tier: 0, brand: shoes[0].brand });
  const o = D.makeOffer(c, { tier: 0, brand: shoes[1].brand });
  const r = C.acceptSponsor(c, o.id);
  assert.equal(r.ok, false); assert.match(r.reason, /one shoes brand|already rep/i);
  assert.match(C.getSponsorOffers(c).find((x) => x.id === o.id).conflict, /already rep/);
  // drop the first: now it signs
  C.dropSponsor(c, c.user.sponsors[0].id);
  assert.ok(C.acceptSponsor(c, o.id).ok);
  // a global shoe deal blocks any apparel brand
  const c2 = player(15); toWeek(c2, 2); c2.user.reputation = 70;
  const g = give(c2, { tier: 2, brand: shoes[2].brand });
  assert.deepEqual(g.blocks, ['apparel']);
  const ap = D.makeOffer(c2, { tier: 1, brand: 'Gritwear' });
  const r2 = C.acceptSponsor(c2, ap.id);
  assert.equal(r2.ok, false); assert.match(r2.reason, /head-to-toe/);
  // slots
  const c3 = player(16); toWeek(c3, 2);
  for (let i = 0; i < 3; i++) give(c3, { tier: 0, brand: freeBrand(c3).brand });
  const extra = D.makeOffer(c3, { tier: 0, brand: freeBrand(c3).brand });
  assert.match(C.acceptSponsor(c3, extra.id).reason, /limit/);
  const sig = D.makeOffer(c3, { tier: 3, kind: 'signature', brand: shoes[0].brand });
  assert.ok(C.acceptSponsor(c3, sig.id).ok, 'your own signature line takes no slot');
});

test('bad press: brands walk away (story events with a press effect), and a slump wears them down', () => {
  const c = player(17); toWeek(c, 2);
  const a = give(c, { tier: 2, brand: freeBrand(c).brand });
  const b = give(c, { tier: 0, brand: freeBrand(c).brand });
  a.mood = 40; b.mood = 70;
  const out = D.pressFx(c, -24);
  assert.ok(!c.user.sponsors.includes(a), 'global brand (sensitive) walked');
  assert.ok(c.user.sponsors.includes(b), 'local brand stays');
  assert.ok(out.some((x) => /walked away/.test(x)));
  assert.ok(c.user.deals.history.some((h) => h.how === 'walked' && h.brand === a.brand));
  // walked brands do not come back for a while
  for (let i = 0; i < 30; i++) { const o = D.makeOffer(c); if (o) assert.notEqual(o.brand, a.brand); c.user.sponsorOffers = []; }
  // through a real story event choice
  const ev = DATA.DEAL_EVENTS.find((e) => e.id === 'deal-scuffle');
  c.events.push({ id: 'e999', tpl: ev.id, title: ev.title, text: ev.text, week: c.week, season: c.season, targets: {}, choices: ev.choices.map((ch) => ({ id: ch.id, label: ch.label, hint: '', fx: { ...ch.fx } })) });
  b.mood = 35; // local brands are the least sensitive (x0.6)
  const r = C.chooseEvent(c, 'e999', 'fight');
  assert.ok(r.ok && r.effects.some((x) => /brand mood/.test(x)));
  assert.ok(!c.user.sponsors.includes(b), 'calling the suspension a joke: the brand walks');
  // deal events show up in a career with deals
  const g = player(18); let seen = 0;
  for (let i = 0; i < 200 && g.season <= 3; i++) { for (const o of C.getSponsorOffers(g)) C.acceptSponsor(g, o.id); C.advanceWeek(g); for (const e of g.events) if (/^deal-/.test(e.tpl)) seen++; for (const e of [...g.events]) C.chooseEvent(g, e.id, e.choices[e.choices.length - 1].id); }
  assert.ok(seen >= 1, `brand-image story events happen (${seen})`);
});

test('national-team call-up: brands buzz (mood, followers), call-up terms pay, a bigger brand calls', () => {
  const c = player(19); toWeek(c, 3);
  const s = give(c, { tier: 1, brand: freeBrand(c).brand });
  s.terms = [{ id: 'n', kind: 'event', stat: 'national', target: 1, money: 9000, paid: false, missed: false }];
  const mood0 = s.mood, fans0 = c.user.deals.fans, offers0 = c.user.sponsorOffers.length, cash0 = c.user.cash;
  c.intl = c.intl || {};
  c.intl.cut = { season: c.season, userStatus: 'picked', picks: [], reserves: [] };
  D.afterAdvance(c);
  assert.ok(s.mood > mood0 && c.user.deals.fans > fans0, 'mood and followers up');
  assert.ok(s.terms[0].paid && c.user.cash >= cash0 + 9000, 'call-up bonus paid');
  assert.ok(c.user.sponsorOffers.length > offers0 && c.user.sponsorOffers.some((o) => o.kind === 'callup'), 'a call-up offer');
  const n = c.user.sponsorOffers.length;
  D.afterAdvance(c);
  assert.equal(c.user.sponsorOffers.length, n, 'once per call-up');
  assert.ok(D.tierLadder(c)[2].goals.some((g) => /call-up/.test(g.text) && g.done), 'the call-up counts toward global brands');
});

test('coach: club kit sponsor on taking the job, money into the club, media days cost a drill, the training centre', () => {
  const c = C.newCareer({ role: 'coach', division: 'boys', seed: 21, coachName: 'Sam Rowe' });
  const t = C.getTeamChoices(c)[6];
  assert.ok(C.chooseTeam(c, t.teamId).ok);
  let v = C.getDealsView(c);
  assert.equal(v.mode, 'coach');
  assert.ok(v.offers.length === 1 && v.offers[0].kit, 'a kit sponsor offer when you take a job');
  assert.ok(C.acceptSponsor(c, v.offers[0].id).ok);
  const team = c.league.teams[c.userTeamId];
  const kit = c.user.sponsors[0];
  kit.duty = { kind: 'media', every: 1, offset: 0, energy: 0, train: 0, drill: 1 };
  C.advanceWeek(c); // preseason -> week 1
  const cash0 = team.cash;
  C.advanceWeek(c);
  assert.ok(c.user.drillsUsed >= 1, 'next week\u2019s media day takes a drill slot');
  assert.ok(C.setDealDuty(c, kit.id, true).ok && c.user.drillsUsed === 0, 'skip it: the drill comes back');
  assert.ok(team.revenueSeason > 0 && kit.earned > 0, 'kit money paid into the club');
  void cash0;
  // a coach endorsement (personal brand) goes to the club fund too
  const o = D.makeOffer(c, { tier: 0, kit: false });
  assert.ok(o && (DATA.BRAND_BY_NAME[o.brand].roles || []).includes('coach'), 'coach endorsements come from coach brands');
  // facility
  team.cash = 2e6;
  const m0 = staffMult(c, team);
  assert.ok(C.buyFacility(c).ok);
  assert.ok(staffMult(c, team) > m0, 'the training centre boosts training');
  assert.equal(team.facility, 1);
  team.cash = 0;
  assert.equal(C.buyFacility(c).ok, false);
  // matchConfig: kit sponsor on the whole team + boards, no personal gear
  const fx = C.nextFixture(c); C.matchTeams(c, fx);
  const cfg = C.matchConfig(c, fx);
  assert.ok(cfg.brands && cfg.brands.team && cfg.brands.team.patch && !cfg.brands.player);
  // the kit deal stays with the club when the coach moves
  kit.teamId = 'elsewhere';
  C.advanceWeek(c);
  assert.ok(!c.user.sponsors.includes(kit));
});

test('sand tour: same deals, per-stop money, duties before the next stop, beach gear (no shoes)', () => {
  const c = B.newSandCareer({ division: 'girls', seed: 5, player: { name: 'Rae Collins', role: 'defender', country: 'USA' } });
  B.acceptStartOffer(c, B.getStartOffers(c)[1].id);
  let v = B.getDealsView(c);
  assert.equal(v.mode, 'sand');
  assert.ok(v.offers.length >= 1 && v.offers[0].kind === 'first' && v.offers[0].perStopLabel, 'first local deal at the start');
  assert.ok(B.acceptSponsor(c, v.offers[0].id).ok);
  c.phase = 'tour';
  const ap = D.makeOffer(c, { tier: 1, brand: 'Netloom Apparel' });
  assert.ok(B.acceptSponsor(c, ap.id).ok);
  for (const s of c.user.sponsors) s.duty = { kind: 'appearance', every: 1, offset: 0, energy: 4, train: 0, drill: 0 };
  assert.equal(B.getDealsView(c).duties.length, 2, 'brand work before the next stop');
  assert.ok(!DATA.BRANDS.filter((b) => b.category === 'shoes').some((b) => D.makeOffer(c, { brand: undefined })?.category === 'shoes'), 'no shoe deals on the sand');
  c.user.sponsorOffers = [];
  const earned0 = c.user.deals.earned.career;
  let guard = 0; while (c.week < 3 && guard++ < 60) B.advance(c);
  assert.ok(c.user.deals.earned.career > earned0, 'deal money paid per stop');
  assert.ok((c.user.ledger || []).some((e) => e.label === 'Sponsors'), 'booked in the sand ledger');
  const fx = B.nextFixture(c) || (() => { let g = 0; while (!B.nextFixture(c) && g++ < 20) B.advance(c); return B.nextFixture(c); })();
  if (fx) {
    B.matchTeams(c, fx);
    const cfg = B.matchConfig(c, fx);
    assert.ok(cfg.brands && cfg.brands.player && !cfg.brands.player.shoe && cfg.brands.player.patch && cfg.brands.player.headband, 'beach gear: patch + headband, barefoot');
    assert.ok(cfg.brands.boards.length >= 1);
  }
  // many sand seasons stay sane
  for (let i = 0; i < 400 && c.season <= 5; i++) { for (const o of B.getSponsorOffers(c)) B.acceptSponsor(c, o.id); B.advance(c); }
  assert.ok(Number.isFinite(c.user.cash) && c.user.deals.earned.career > 0);
});

test('the sim ignores cfg.brands (renderer only): identical rallies with and without it', () => {
  const brands = { player: { pid: 1, shoe: { upper: '#19C3B1', stripe: '#FFD23F', sole: '#1B1033' }, patch: { word: 'FIZZBOLT', main: '#FFD23F', text: '#2A1B5C', mark: 'bolt' }, headband: '#2A1B5C' }, boards: [{ word: 'X', main: '#000', text: '#fff', mark: 'star' }] };
  const run = (cfg) => { const s = createMatch([PRESET_TEAMS[0], PRESET_TEAMS[1]], cfg, 11); const rng = makeRng(11); for (let i = 0; i < 60 * 90; i++) stepMatch(s, {}, rng); return JSON.stringify({ score: s.score, sets: s.sets, stats: s.stats, ball: [s.ball.x, s.ball.z] }); };
  assert.equal(run({ bestOf: 1, points: 25 }), run({ bestOf: 1, points: 25, brands }));
  // a career player with deals gets cfg.brands; one without gets none
  const c = player(22); toWeek(c, 2);
  let fx = C.nextFixture(c); C.matchTeams(c, fx);
  assert.equal(C.matchConfig(c, fx).brands, undefined);
  give(c, { tier: 0, brand: 'Bounce Theory' });
  const cfg = C.matchConfig(c, fx);
  const me = c.league.players[c.userPlayerId];
  assert.ok(cfg.brands.player.shoe && cfg.brands.player.pid === c.pendingMatch.ids[0].indexOf(me.id), 'gear on the user\u2019s sim pid');
});

test('money balance over many seasons: deals are a real share of income but do not dwarf salary / prize money', () => {
  const shares = [];
  for (const seed of [1, 2, 3]) {
    const c = C.newCareer({ role: 'player', division: seed % 2 ? 'girls' : 'boys', seed, player: { name: 'Sim', pos: ['OH', 'S', 'MB'][seed % 3] } });
    let salary = 0, peakDeal = 0, peakSal = 0, lastS = 1, sd = 0, ss = 0;
    for (let i = 0; i < 400 && c.season <= 10 && !c.user.retiredFromPlay; i++) {
      for (const o of C.getSponsorOffers(c)) C.acceptSponsor(c, o.id);
      const me = c.league.players[c.userPlayerId];
      const pay = c.phase === 'regular' && me ? Math.round(me.contract.salary / 22) : 0;
      const e0 = c.user.careerEarnings;
      C.advanceWeek(c);
      salary += pay; ss += pay; sd += Math.max(0, c.user.careerEarnings - e0 - pay);
      if (c.season !== lastS) { peakDeal = Math.max(peakDeal, sd); peakSal = Math.max(peakSal, ss); sd = 0; ss = 0; lastS = c.season; }
    }
    const deals = c.user.careerEarnings - salary;
    const share = deals / c.user.careerEarnings;
    shares.push(share);
    assert.ok(share > 0.12 && share < 0.55, `seed ${seed}: deal share ${(share * 100).toFixed(0)}%`);
    assert.ok(peakDeal < peakSal * 1.25, `seed ${seed}: best deal season ${peakDeal} vs best salary season ${peakSal}`);
    assert.ok(c.user.cash > 0 && c.user.cash < 2e7);
  }
  // sand: deals vs prize money
  const c = B.newSandCareer({ division: 'boys', seed: 3, player: { name: 'Sim Sand', role: 'blocker', country: 'USA' } });
  B.acceptStartOffer(c, B.getStartOffers(c)[0].id);
  for (let i = 0; i < 1200 && c.season <= 10 && c.phase !== 'retired'; i++) { for (const o of B.getSponsorOffers(c)) B.acceptSponsor(c, o.id); B.advance(c); }
  const share = c.user.deals.earned.career / c.user.income.career;
  assert.ok(share > 0.12 && share < 0.6, `sand deal share ${(share * 100).toFixed(0)}%`);
});

test('old saves with active sponsors (schema 2, old shape) load and migrate; old sand saves too', () => {
  const c = player(23); toWeek(c, 4);
  // build the OLD record shape by hand (as the live game wrote them before brand deals)
  c.user.sponsors = [{ id: 's90', brand: 'Orbitel Phones', category: 'phone', tagline: 'Always in range', tier: 'regional', tierLabel: 'Regional', perSeason: 60000, seasons: 2, minReputation: 35, exclusive: true, bonus: { stat: 'kills', target: 200, money: 24000 }, season: 1, seasonsLeft: 2 }];
  c.user.sponsorOffers = [{ id: 's91', brand: 'Fizzbolt', category: 'drink', tagline: 'Zap', tier: 'icon', tierLabel: 'Icon', perSeason: 300000, seasons: 1, minReputation: 80, exclusive: true, bonus: { stat: 'aces', target: 20, money: 120000 }, expires: c.week + 3, season: c.season }];
  delete c.user.deals;
  const text = JSON.stringify({ schemaVersion: 2, savedAt: 1, career: c });
  const m = C.deserialize(text);
  assert.ok(m, 'old save loads');
  const s = m.user.sponsors[0];
  assert.equal(s.brand, 'Halopip Phones', 'renamed brand migrated');
  assert.equal(s.tier, 'national'); assert.equal(s.perSeason, 60000); assert.equal(s.seasonsLeft, 2);
  assert.ok(Array.isArray(s.terms) && s.terms[0].stat === 'kills' && s.terms[0].money === 24000, 'old bonus became a term');
  assert.equal(s.duty.kind, 'none', 'old deals keep no duties');
  assert.ok(Number.isFinite(s.mood));
  const o = m.user.sponsorOffers[0];
  assert.equal(o.tier, 'global'); assert.ok(Number.isFinite(o.until));
  assert.ok(m.user.deals && m.user.deals.v === 1 && m.user.deals.fans > 0);
  const v = C.getDealsView(m);
  assert.equal(v.deals.length, 1); assert.equal(v.offers.length, 1);
  assert.ok(C.acceptSponsor(m, o.id).ok, 'the old offer can still be signed');
  for (let i = 0; i < 40; i++) C.advanceWeek(m);
  assert.ok(Number.isFinite(m.user.cash));
  // save -> load round trip is stable
  const t2 = C.serialize(m);
  assert.deepEqual(C.deserialize(t2), JSON.parse(t2).career);
  // an old sand save with an old-shape sponsor
  const sc = B.newSandCareer({ division: 'girls', seed: 8, player: { name: 'Old Sand', role: 'blocker', country: 'BRA' } });
  B.acceptStartOffer(sc, B.getStartOffers(sc)[0].id);
  sc.user.sponsors = [{ id: 'so5', brand: 'Voltberry', category: 'drink', tagline: 'Berry', tier: 'local', perSeason: 9000, seasonsLeft: 1, bonus: { stat: 'top10', target: 1, money: 3000, text: 'Finish the season in the world top 10: +$3K' }, exclusive: false, since: 1 }];
  sc.user.sponsorOffers = [];
  delete sc.user.deals;
  const sm = C.deserialize(JSON.stringify({ schemaVersion: 2, career: sc }));
  assert.ok(sm && sm.mode === 'sand');
  assert.equal(sm.user.sponsors[0].terms[0].kind, 'event');
  assert.ok(B.getDealsView(sm).deals[0].terms[0].text.includes('top 10'));
  for (let i = 0; i < 30; i++) B.advance(sm);
  assert.ok(Number.isFinite(sm.user.cash));
});
