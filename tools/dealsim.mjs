// Brand-deal money balance: node tools/dealsim.mjs [seasons=12] [seeds=6] [mode=indoor|sand|both]
// A "takes every deal" user (signs every offer the API allows; no haggling) plays N seasons headlessly (all matches
// simulated). Prints per seed: final cash, career income and the share of income that came from brand deals
// (indoor: deals vs salary; sand: deals vs prize money), plus the best single season's deal money.
// Works on any version of the career code (before and after the brand-deal update) because it only uses the public
// API and the money fields every version has.
import * as C from '../js/career/index.js';
import * as B from '../js/career/beach/index.js';

const N = +process.argv[2] || 12;
const SEEDS = +process.argv[3] || 6;
const MODE = process.argv[4] || 'both';
const POS = ['OH', 'S', 'MB', 'OPP', 'L', 'OH'];

function indoor(seed) {
  const c = C.newCareer({ role: 'player', division: seed % 2 ? 'girls' : 'boys', seed, player: { name: 'Sim Athlete', pos: POS[seed % POS.length] } });
  let salary = 0, firstOfferWeek = null, guard = 0, peakDeals = 0, seasonDeals = 0, lastSeason = 1;
  const me = () => c.league.players[c.userPlayerId];
  while (c.season <= N && guard++ < N * 80) {
    if (c.phase === 'retired' || c.user.retiredFromPlay) break;
    for (const o of C.getSponsorOffers(c)) { if (firstOfferWeek === null && c.season === 1) firstOfferWeek = c.week; C.acceptSponsor(c, o.id); }
    const before = c.user.careerEarnings || 0;
    const wasRegular = c.phase === 'regular';
    const pay = wasRegular && me() ? Math.round(me().contract.salary / 22) : 0;
    C.advanceWeek(c);
    salary += pay;
    const gained = (c.user.careerEarnings || 0) - before - pay;
    seasonDeals += Math.max(0, gained);
    if (c.season !== lastSeason) { peakDeals = Math.max(peakDeals, seasonDeals); seasonDeals = 0; lastSeason = c.season; }
  }
  const total = c.user.careerEarnings || 0;
  return { seed, cash: c.user.cash, total, deals: total - salary, salary, share: (total - salary) / Math.max(1, total), peakDeals, firstOfferWeek, seasons: c.season - 1 };
}

function sand(seed) {
  const c = B.newSandCareer({ division: seed % 2 ? 'girls' : 'boys', seed, player: { name: 'Sim Sand', role: seed % 2 ? 'blocker' : 'defender', country: 'USA' } });
  const offers = B.getStartOffers(c);
  B.acceptStartOffer(c, offers[seed % offers.length].id);
  const seen = new WeakSet();
  let deals = 0, prize = 0, other = 0, guard = 0, firstOfferWeek = null, peakDeals = 0, seasonDeals = 0, lastSeason = 1;
  const scan = () => {
    for (const e of c.user.ledger || []) {
      if (seen.has(e)) continue; seen.add(e);
      if (e.amount <= 0) continue;
      if (/sponsor|bonus|deal|brand/i.test(e.label)) { deals += e.amount; seasonDeals += e.amount; } else if (/prize|place|gold|silver|bronze|finals|win/i.test(e.label)) prize += e.amount; else other += e.amount;
    }
  };
  scan();
  while (c.season <= N && guard++ < N * 120) {
    if (c.phase === 'retired') break;
    for (const o of B.getSponsorOffers(c)) { if (firstOfferWeek === null && c.season === 1) firstOfferWeek = c.week; B.acceptSponsor(c, o.id); }
    if (!B.getHub(c).me?.pairId && B.getPartnerMarket) { try { const m = B.getPartnerMarket(c); const f = (m.free || m.list || m || [])[0]; if (f) B.proposePartner?.(c, f.id); } catch { /* ignore */ } }
    B.advance(c);
    scan();
    if (c.season !== lastSeason) { peakDeals = Math.max(peakDeals, seasonDeals); seasonDeals = 0; lastSeason = c.season; }
  }
  const total = c.user.income?.career || 0;
  return { seed, cash: c.user.cash, total, deals, prize: total - deals, share: deals / Math.max(1, total), peakDeals, firstOfferWeek, seasons: c.season - 1 };
}

const fmt = (n) => C.formatMoney(Math.round(n));
const show = (name, rows) => {
  console.log(`\n${name}: ${N} seasons, ${rows.length} seeds (signs every allowed offer)`);
  for (const r of rows) console.log(`  seed ${String(r.seed).padStart(2)} | cash ${fmt(r.cash).padStart(7)} | income ${fmt(r.total).padStart(7)} | deals ${fmt(r.deals).padStart(7)} (${(r.share * 100).toFixed(0).padStart(2)}%) | best deal season ${fmt(r.peakDeals).padStart(6)} | 1st offer s1 week ${r.firstOfferWeek ?? '-'} | seasons ${r.seasons}`);
  const avg = (k) => rows.reduce((s, r) => s + r[k], 0) / rows.length;
  console.log(`  MEAN    | cash ${fmt(avg('cash')).padStart(7)} | income ${fmt(avg('total')).padStart(7)} | deals ${fmt(avg('deals')).padStart(7)} (${(avg('share') * 100).toFixed(0)}%) | best deal season ${fmt(avg('peakDeals'))}`);
  return { cash: avg('cash'), total: avg('total'), deals: avg('deals'), share: avg('share') };
};
const seeds = Array.from({ length: SEEDS }, (_, i) => i + 1);
if (MODE !== 'sand') show('INDOOR player', seeds.map(indoor));
if (MODE !== 'indoor') show('SAND tour', seeds.map(sand));
