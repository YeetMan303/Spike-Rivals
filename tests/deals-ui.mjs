// Brand-deal UI test (playwright, headless Chromium), through the REAL career screens. Not a node:test file (needs a browser).
//   node tests/deals-ui.mjs [--shots <dir>] [--port N] [--part player|coach|sand|all]
// Player: new career through the screens -> the first brand offer is on the Deals screen in preseason / week 1 ->
// sign it -> a bigger brand offers (test injects one, as the weekly roll would) -> haggle it on screen -> sign ->
// this week's brand work (skip / do) -> a REAL 3D match where your shoes, kit patch and the courtside boards carry the
// brands (cfg.brands checked in the running match; close-up frames from the real match renderer) -> a bonus term hit
// in that match pays on screen -> the season simulated through the hub -> a missed key term cuts a deal at the season
// end (on screen) -> reload + Continue keeps it all. Coach: Office > Partners (kit sponsor, media day, training centre).
// Sand: the sand Deals tab with its first local deal. Screenshots in landscape (844x390) and portrait (390x844).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const SHOTS = arg('shots', '');
const PART = arg('part', 'all');
const PORT = +arg('port', 0) || await new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const PW = process.env.PLAYWRIGHT || '/opt/node-tools/node_modules/playwright/index.mjs';
const BIN = process.env.CHROMIUM || '/tmp/chromium';
const ARGS = ['--ignore-gpu-blocklist', '--in-process-gpu', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--no-zygote',
  '--disable-features=AudioServiceOutOfProcess', '--font-render-hinting=none'];
const { chromium } = await import(PW);
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 800));
const URL = `http://127.0.0.1:${PORT}/index.html`;
const browser = await chromium.launch({ executablePath: BIN, args: ARGS, headless: true });
const errors = [];
let fails = 0;
const ok = (cond, msg) => { if (cond) console.log('  ✓ ' + msg); else { fails++; console.log('  ✗ ' + msg); } };

async function newPage() {
  const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  await ctx.addInitScript(() => {
    try { if (!localStorage.getItem('spikeline.settings.v1')) localStorage.setItem('spikeline.settings.v1', JSON.stringify({ quality: 'high', sound: false, music: false })); } catch { /* ignore */ }
    globalThis.__slCareerSeed = 777;
  });
  await ctx.route('**/js/main.js*', async (route) => {
    const r = await route.fetch();
    await route.fulfill({ response: r, body: (await r.text()) + '\nwindow.__sl = { get game() { return game; }, get renderer() { return renderer; } };\n' });
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(60000);
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  return { ctx, page };
}
// screenshots wait for a toast to fade (so it does not cover the card being shown)
const shot = async (page, name) => { if (!SHOTS) return; await page.waitForFunction(() => !document.querySelector('.toast.on'), null, { timeout: 5000 }).catch(() => {}); await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };
const portrait = async (page, name) => { await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(400); await shot(page, name + '_port'); await page.setViewportSize({ width: 844, height: 390 }); await page.waitForTimeout(300); };
async function tap(page, name, { exact = false, timeout = 20000, within = null } = {}) {
  const loc = (within || page).getByRole('button', { name, exact }).filter({ visible: true }).first();
  try { await loc.waitFor({ state: 'visible', timeout }); }
  catch (e) { const t = await page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.offsetParent).map((b) => b.textContent).join(' | ')); throw new Error(`button ${name} not found; visible: ${t}`); }
  await loc.click();
  await page.waitForTimeout(250);
}
const visible = async (page, name) => (await page.getByRole('button', { name }).filter({ visible: true }).count()) > 0;
const tab = async (page, t) => { await page.locator(`.cr-tab[data-tab="${t}"]`).click(); await page.waitForTimeout(300); };
/** Run a function on the saved career in the page (load slot, fn, save) — test setup only. */
const onSave = (page, slot, body, args = {}) => page.evaluate(async ([slot, body, args]) => {
  const C = await import('./js/career/index.js');
  const D = await import('./js/career/deals.js');
  const c = C.load(slot);
  // eslint-disable-next-line no-new-func
  const out = await (new Function('C', 'D', 'c', 'args', body))(C, D, c, args);
  C.save(c, slot);
  return out;
}, [slot, body, args]);
const deals = (page, slot = 1) => page.evaluate(async (n) => { const C = await import('./js/career/index.js'); const c = C.load(n); return c ? { ...C.getDealsView(c), phase: c.phase, week: c.week, season: c.season } : null; }, slot);
async function reopen(page, slot) {
  await page.reload(); await page.waitForFunction(() => window.__slBoot?.done, null, { timeout: 60000 });
  await tap(page, 'Career', { exact: true });
  await page.locator('.cr-slot').first().waitFor();
  if (slot) await page.locator('.cr-slot').nth(slot - 1).getByRole('button', { name: 'Load' }).click();
  else await tap(page, /^▶ Continue/);
  await page.waitForTimeout(400);
}
async function clearModals(page) {
  for (let i = 0; i < 8; i++) {
    const m = page.locator('.cr-modal').last();
    if (!(await m.count())) return;
    const okB = m.getByRole('button', { name: /^OK$/ });
    if (await okB.count()) { await okB.first().click(); await page.waitForTimeout(200); continue; }
    const choice = m.locator('button.cr-li');
    if (await choice.count()) { await choice.last().click(); await page.waitForTimeout(200); continue; }
    await m.click({ position: { x: 3, y: 3 } }); await page.waitForTimeout(200);
  }
}
async function hubStep(page) {
  if (await visible(page, '⏩ Simulate')) { await tap(page, '⏩ Simulate'); await tap(page, 'Continue ▶'); }
  else if (await visible(page, 'Season review')) return 'review';
  else {
    let b = page.locator('.cr-card .cr-acts .btn.big.primary').filter({ visible: true }).first();
    if (!(await b.count())) b = page.locator('.cr-card .cr-acts .btn.big').filter({ visible: true }).first();
    if (!(await b.count())) return false;
    await b.click(); await page.waitForTimeout(250);
  }
  await clearModals(page);
  if (await visible(page, 'To the hub ▶')) await tap(page, 'To the hub ▶');
  return true;
}
/** A close-up frame from the running match's own renderer (the main loop's draw is held for the shot). p = your athlete. */
async function closeUp(page, name, setCam) {
  await page.evaluate((src) => {
    const r = window.__sl.renderer, g = window.__sl.game, st = g.s.state;
    let pid = 0; for (const [id, h] of Object.entries(st.humans)) if (h.hid === g.myHid) pid = +id;
    const p = st.players[pid];
    if (!window.__heldRender) { window.__heldRender = r.render; r.render = () => {}; }
    for (const e of document.querySelectorAll('#app > *:not(canvas), body > .ov, #ui')) { e.dataset.vis = e.style.visibility; e.style.visibility = 'hidden'; }
    const { renderer, scene, camera } = r.three;
    (new Function('p', 'camera', src))(p, camera);
    renderer.render(scene, camera);
  }, setCam);
  await page.waitForTimeout(300);
  await shot(page, name);
  await page.evaluate(() => { const r = window.__sl.renderer; if (window.__heldRender) { r.render = window.__heldRender; window.__heldRender = null; } for (const e of document.querySelectorAll('[data-vis]')) { e.style.visibility = e.dataset.vis || ''; delete e.dataset.vis; } });
}
/** Scroll the main panel so `sel` is at the top (for screenshots of a given card). */
const scrollTo = (page, sel, i = 0) => page.evaluate(([s, i]) => { const e = document.querySelectorAll(s)[i]; const m = document.querySelector('.cr-main'); if (e && m) m.scrollTop = Math.max(0, e.getBoundingClientRect().top - m.getBoundingClientRect().top + m.scrollTop - 8); }, [sel, i]);

// ====================================================================== PLAYER
async function playerPart() {
  console.log('\n=== PLAYER brand deals ===');
  const { ctx, page } = await newPage();
  await page.goto(URL);
  await page.waitForFunction(() => window.__slBoot?.done, null, { timeout: 60000 });
  await tap(page, 'Career', { exact: true });
  await page.locator('.cr-slot.empty').first().click(); await page.waitForTimeout(300);
  await page.locator('.cr-choice[data-mode="Indoor league"]').click(); await page.waitForTimeout(300);
  await tap(page, 'Quick · 1 set to 15');
  await tap(page, 'Next ▶');
  await page.locator('input.inp').first().fill('Rae Collins');
  await tap(page, 'Go to draft day ▶');
  await tap(page, 'See the offers ▶');
  await page.locator('.cr-choice').first().getByRole('button', { name: 'Sign ✍' }).click();
  await page.waitForTimeout(300);
  await tap(page, 'To the hub ▶');
  let v = await deals(page);
  ok(v.offers.length >= 1 && v.offers[0].kind === 'first', `first brand offer waits right after signing (${v.phase}, week ${v.week}): ${v.offers[0]?.brand}`);
  ok(await page.getByText(/brand offer/).count() >= 1, 'hub alert tells you a brand offer is waiting');
  await shot(page, 'player_hub_alert_land');
  await tab(page, 'deals');
  await scrollTo(page, '.dl-brandcard');
  ok(await page.locator('.dl-deal.offer').count() >= 1, 'the Deals screen shows the offer card');
  ok(await page.locator('.dl-goal').count() >= 2, 'the Deals screen shows what opens bigger brands (tier goals)');
  await shot(page, 'player_deals_first_offer_land'); await portrait(page, 'player_deals_first_offer');
  await tap(page, 'Sign ✍️', { within: page.locator('.dl-deal.offer').first() });
  v = await deals(page);
  ok(v.deals.length === 1, `signed the first deal (${v.deals[0]?.brand})`);
  await scrollTo(page, '.dl-deal:not(.offer)');
  await shot(page, 'player_deals_signed_land');

  // a bigger brand calls (as the weekly roll would) -> haggle on screen
  await onSave(page, 1, "c.phase = 'regular'; c.week = Math.max(1, c.week); const held = c.user.sponsors.map((x) => x.category); const b = D.BRANDS.find((x) => !x.roles && !held.includes(x.category) && !['shoes', 'apparel'].includes(x.category) && !c.user.sponsorOffers.some((y) => y.brand === x.brand)); const o = D.makeOffer(c, { tier: 1, kind: 'tier', brand: b.brand, note: 'National brands have noticed you.' }); o.haggle.patience = 0.9; o.duty.offset = (c.week) % o.duty.every; return o.id;");
  await reopen(page);
  await tab(page, 'deals');
  await scrollTo(page, '.dl-deal.offer');
  await shot(page, 'player_deals_national_offer_land');
  await tap(page, 'Haggle 💬', { within: page.locator('.dl-deal.offer').first() });
  await page.locator('.cr-modal .dl-asks').waitFor();
  await shot(page, 'player_haggle_open_land');
  await tap(page, '💰 More money', { within: page.locator('.cr-modal') });
  const answer = await page.locator('.cr-modal .dl-answer').textContent();
  ok(/Deal!|Halfway|No move|walked/.test(answer), `the brand answers the haggle on screen (${answer.replace(/\s+/g, ' ').slice(0, 70)})`);
  await shot(page, 'player_haggle_answer_land'); await portrait(page, 'player_haggle_answer');
  if (/walked/.test(answer)) { await tap(page, 'Oh well'); await onSave(page, 1, "const held = c.user.sponsors.map((x) => x.category); const b = D.BRANDS.find((x) => !x.roles && !held.includes(x.category) && !['shoes', 'apparel'].includes(x.category) && !c.user.sponsorOffers.some((y) => y.brand === x.brand)); D.makeOffer(c, { tier: 1, brand: b.brand });"); await reopen(page); await tab(page, 'deals'); await tap(page, 'Sign ✍️', { within: page.locator('.dl-deal.offer').first() }); }
  else await tap(page, 'Sign ✍️', { within: page.locator('.cr-modal') });
  v = await deals(page);
  ok(v.deals.length === 2, `signed the haggled deal (${v.deals.map((d) => d.brand + ' ' + d.perSeasonLabel).join(', ')})`);

  // this week's brand work: skip it, then do it
  v = await deals(page);
  if (!v.duties.length) { await onSave(page, 1, "for (const s of c.user.sponsors) if (s.duty.every) s.duty.offset = (s.duty.every - (c.week % s.duty.every)) % s.duty.every;"); await reopen(page); await tab(page, 'deals'); v = await deals(page); }
  ok(v.duties.length >= 1, `brand work due this week (${v.duties.map((x) => x.brand + ' ' + x.label).join(', ')})`);
  await scrollTo(page, '.dl-dutyrow');
  await page.locator('.dl-dutyrow .sg[data-k="skip"]').first().click(); await page.waitForTimeout(300);
  v = await deals(page);
  ok(v.duties[0].skip === true, 'skip a duty on screen (saved)');
  await scrollTo(page, '.dl-dutyrow');
  await shot(page, 'player_duties_skip_land');
  await page.locator('.dl-dutyrow .sg[data-k="do"]').first().click(); await page.waitForTimeout(300);
  v = await deals(page);
  ok(v.duties[0].skip === false, 'and back to doing it');
  await scrollTo(page, '.dl-dutyrow');
  await shot(page, 'player_duties_land'); await portrait(page, 'player_duties');

  // a signature line offer (top of the ladder) on screen
  await onSave(page, 1, "D.makeOffer(c, { tier: 3, kind: 'signature', brand: 'Leapline Kicks', note: 'Your own line, your name on it.' });");
  await reopen(page);
  await tab(page, 'deals');
  await scrollTo(page, '.dl-deal.sig');
  ok(await page.locator('.dl-deal.offer.sig').count() === 1, 'a signature-line offer shows as its own card');
  await shot(page, 'player_deals_signature_land'); await portrait(page, 'player_deals_signature');
  await tap(page, 'Sign ✍️', { within: page.locator('.dl-deal.offer.sig') });
  v = await deals(page);
  ok(v.deals.some((d) => d.signature), `signature line signed (${v.deals.find((d) => d.signature)?.signature?.line}), takes no slot (${v.slots.used}/${v.slots.max})`);

  // a term we will hit in the next real match, plus a key term the season cannot meet
  await onSave(page, 1, "const me = c.league.players[c.userPlayerId]; const s = c.user.sponsors[0]; s.terms.push({ id: 'tx', kind: 'stat', stat: 'matches', target: (me.stats.season.matches || 0) + 1, money: 4000, paid: false, missed: false }); const s2 = c.user.sponsors[1]; s2.terms.push({ id: 'tk', kind: 'key', stat: 'starts', target: 99, money: 0, paid: false, missed: false }); s2.seasonsLeft = 2; return true;");
  // the 3D match
  await reopen(page);
  if (await visible(page, '⏩ Simulate') === false && await visible(page, '▶ Play match') === false) await hubStep(page);
  await tap(page, '▶ Play match');
  await tap(page, '▶ Play');
  await page.waitForFunction(() => window.__sl?.game?.s?.state, null, { timeout: 30000 });
  await page.waitForTimeout(3500);
  const cfgB = await page.evaluate(() => window.__sl.game.s.state.cfg.brands || null);
  ok(cfgB && cfgB.player && cfgB.boards && cfgB.boards.length >= 2, `the real match carries the brands (boards: ${cfgB?.boards?.map((b) => b.word).join(', ')})`);
  ok(cfgB && cfgB.player && cfgB.player.patch && cfgB.player.shoe && cfgB.player.shoe.signature, `your athlete wears them (signature shoes) (patch ${cfgB?.player?.patch?.word || '-'}, shoe ${cfgB?.player?.shoe ? 'yes' : 'no'}, headband ${cfgB?.player?.headband || '-'})`);
  await shot(page, 'player_match_brands_land');
  // close-ups from the match renderer itself (the same frame, another camera)
  const close = (name, setCam) => closeUp(page, name, setCam);
  await close('player_match_gear_back_land', "camera.position.set(p.x + 0.5, 1.55, p.z + (p.z > 0 ? 2.4 : -2.4)); camera.lookAt(p.x, 0.95, p.z);");
  await close('player_match_gear_shoes_land', "camera.position.set(p.x + 0.9, 0.55, p.z + (p.z > 0 ? 1.2 : -1.2)); camera.lookAt(p.x, 0.3, p.z);");
  await close('player_match_board_land', "camera.position.set(4.5, 1.3, 9.5); camera.lookAt(9.7, 0.55, 3);");
  await page.evaluate(async () => {
    const { advance } = await import('./js/game/session.js');
    const g = window.__sl.game; g.s.ctl = {}; g.paused = true;
    for (let i = 0; i < 40000 && g.s.state.phase !== 'over'; i++) advance(g.s, 0.25, () => ({}));
    g.paused = false;
  });
  await page.waitForFunction(() => !window.__sl.game, null, { timeout: 30000 });
  await tap(page, 'Continue ▶');
  await clearModals(page);
  // the week is played on the hub: bonus check
  if (await visible(page, '⏩ Simulate') === false) await hubStep(page);
  v = await deals(page);
  const hit = v.deals.flatMap((d) => d.terms).find((t) => t.id === 'tx');
  ok(hit && hit.paid, `bonus term hit after the match is paid (${hit?.text}, have ${hit?.have})`);
  await tab(page, 'deals');
  await scrollTo(page, '.dl-term.paid');
  ok(await page.locator('.dl-term.paid').count() >= 1, 'the paid bonus shows on the Deals screen (Paid ✓)');
  await shot(page, 'player_deals_bonus_paid_land'); await portrait(page, 'player_deals_bonus_paid');
  const news = await page.evaluate(async () => { const C = await import('./js/career/index.js'); return C.getNews(C.load(1), 40).map((n) => n.text).filter((t) => /bonus!/.test(t)); });
  ok(news.length >= 1, `bonus in the news feed (${news[0]})`);

  // the rest of the season through the hub -> the key term is missed -> that deal is cut at the season end
  await tab(page, 'home');
  let guard = 0;
  while (guard++ < 90) {
    v = await deals(page);
    if (v.phase.startsWith('offseason')) break;
    if (await visible(page, '🏆 Play the final')) { await tap(page, '🏆 Play the final'); if (await visible(page, 'Walk out ▶')) await tap(page, 'Walk out ▶'); await tap(page, '⏩ Simulate'); await tap(page, 'Continue ▶'); await clearModals(page); continue; }
    const r = await hubStep(page);
    if (!r || r === 'review') { if (await visible(page, '🏅 Season review')) await tap(page, '🏅 Season review'); break; }
  }
  if (await visible(page, 'Into the offseason ▶')) await tap(page, 'Into the offseason ▶');
  await clearModals(page);
  v = await deals(page);
  const cut = v.history.find((h) => h.how === 'cut');
  ok(v.phase.startsWith('offseason') && !!cut, `season over (${v.phase}): a missed key term cut a deal (${cut ? cut.brand + ': ' + cut.why : 'none'})`);
  await tab(page, 'deals');
  await scrollTo(page, '.dl-hist.cut');
  ok(await page.locator('.dl-hist.cut').count() >= 1, 'the cut shows in Deal history on screen');
  await shot(page, 'player_deals_cut_land'); await portrait(page, 'player_deals_cut');

  // reload + Continue keeps the deals
  const before = await deals(page);
  await reopen(page);
  await tab(page, 'deals');
  const after = await deals(page);
  ok(after.deals.length === before.deals.length && after.history.length === before.history.length && (await page.locator('.dl-hist.cut').count()) >= 1, `reload + Continue keeps deals and history (${after.deals.length} active, ${after.history.length} in history)`);
  await ctx.close();
}

// ====================================================================== COACH
async function coachPart() {
  console.log('\n=== COACH club partners ===');
  const { ctx, page } = await newPage();
  await page.goto(URL);
  await page.waitForFunction(() => window.__slBoot?.done, null, { timeout: 60000 });
  await tap(page, 'Career', { exact: true });
  await page.locator('.cr-slot.empty').first().click(); await page.waitForTimeout(300);
  await page.locator('.cr-choice[data-mode="Indoor league"]').click(); await page.waitForTimeout(300);
  await page.locator('.cr-choice').nth(1).click();
  await tap(page, 'Quick · 1 set to 15');
  await tap(page, 'Next ▶');
  await page.locator('input.inp').first().fill('Sam Rowe');
  await tap(page, 'Pick your team ▶');
  await page.locator('.cr-choice').nth(4).click();
  await page.waitForTimeout(400);
  let v = await deals(page);
  ok(v.mode === 'coach' && v.offers.length >= 1 && v.offers[0].kit, `a club kit sponsor offer waits when you take the job (${v.offers[0]?.brand} ${v.offers[0]?.perSeasonLabel})`);
  await tab(page, 'office');
  await scrollTo(page, '.dl-brandcard');
  await shot(page, 'coach_partners_offer_land'); await portrait(page, 'coach_partners_offer');
  await tap(page, 'Sign ✍️', { within: page.locator('.dl-deal.offer').first() });
  await onSave(page, 1, "c.phase = 'regular'; c.week = Math.max(1, c.week); D.makeOffer(c, { tier: 1, kit: false }); c.league.teams[c.userTeamId].cash += 400000; for (const s of c.user.sponsors) s.duty.offset = (s.duty.every - (c.week % s.duty.every)) % s.duty.every;");
  await reopen(page);
  await tab(page, 'office');
  v = await deals(page);
  ok(v.deals.length === 1 && v.deals[0].kit && v.duties.length === 1 && v.duties[0].drill === 1, `kit sponsor signed; its media day costs a drill this week (${v.duties[0]?.label})`);
  await scrollTo(page, '.dl-brandcard');
  await shot(page, 'coach_partners_land');
  await tap(page, /^Build: /);
  v = await deals(page);
  ok(v.facility && v.facility.level === 1, `deal money builds the training centre (level ${v.facility?.level}: ${v.facility?.label})`);
  await scrollTo(page, '.dl-deal:not(.offer)');
  await shot(page, 'coach_partners_facility_land'); await portrait(page, 'coach_partners_facility');
  // the kit sponsor on the whole team in a real 3D match
  await tab(page, 'home');
  if (await visible(page, '▶ Play match') === false) await hubStep(page);
  await tap(page, '▶ Play match');
  await tap(page, '▶ Play');
  await page.waitForFunction(() => window.__sl?.game?.s?.state, null, { timeout: 30000 });
  await page.waitForTimeout(3500);
  const cfgB = await page.evaluate(() => window.__sl.game.s.state.cfg.brands || null);
  ok(cfgB && cfgB.team && cfgB.team.patch && cfgB.boards.length >= 1, `coach match: the kit sponsor is on the team kit and the boards (${cfgB?.team?.patch?.word})`);
  await shot(page, 'coach_match_kit_land');
  await closeUp(page, 'coach_match_kit_back_land', "const q = window.__sl.game.s.state.players[3]; camera.position.set(q.x + 0.4, 1.6, q.z + (q.z > 0 ? 2.6 : -2.6)); camera.lookAt(q.x, 0.95, q.z);");
  await ctx.close();
}

// ====================================================================== SAND
async function sandPart() {
  console.log('\n=== SAND tour brand deals ===');
  const { ctx, page } = await newPage();
  await page.goto(URL);
  await page.waitForFunction(() => window.__slBoot?.done, null, { timeout: 60000 });
  await tap(page, 'Career', { exact: true });
  await page.locator('.cr-slot.empty').first().click(); await page.waitForTimeout(300);
  await page.locator('.cr-choice[data-mode="Sand tour"]').click(); await page.waitForTimeout(300);
  await tap(page, "Women's tour");
  await tap(page, 'Quick · 1 set to 15');
  await tap(page, 'Create your athlete ▶');
  await page.locator('input.inp').first().fill('Rae Collins');
  await page.locator('select.sb-select').selectOption('BRA');
  await tap(page, 'Turn pro ▶');
  await page.getByRole('button', { name: 'Team up 🤝' }).first().click();
  await page.waitForTimeout(300);
  await tap(page, 'To the hub ▶');
  const sv = () => page.evaluate(async () => { const C = await import('./js/career/index.js'); const B = await import('./js/career/beach/index.js'); const c = C.load(1); return c ? B.getDealsView(c) : null; });
  let v = await sv();
  ok(v && v.mode === 'sand' && v.offers.length >= 1 && v.offers[0].kind === 'first', `sand: a first local deal is waiting (${v?.offers[0]?.brand}, ${v?.offers[0]?.perStopLabel} a stop)`);
  await tab(page, 'deals');
  await shot(page, 'sand_deals_first_offer_land'); await portrait(page, 'sand_deals_first_offer');
  await tap(page, 'Sign ✍️', { within: page.locator('.dl-deal.offer').first() });
  await onSave(page, 1, "c.phase = 'tour'; const o = D.makeOffer(c, { tier: 1, brand: 'Netloom Apparel' }); return !!o;");
  await reopen(page);
  await tab(page, 'deals');
  v = await sv();
  ok(v.deals.length === 1 && v.offers.length >= 1, `sand: signed, and an apparel brand calls (${v.offers.map((o) => o.brand).join(', ')})`);
  await tap(page, 'Sign ✍️', { within: page.locator('.dl-deal.offer').first() });
  v = await sv();
  await shot(page, 'sand_deals_land'); await portrait(page, 'sand_deals');
  // gear on the beach athlete in a real 3D beach match
  await tab(page, 'home');
  await tap(page, /^✈ Travel to/);
  await clearModals(page);
  await tap(page, '▶ Play match');
  await tap(page, '▶ Play');
  await page.waitForFunction(() => window.__sl?.game?.s?.state, null, { timeout: 30000 });
  await page.waitForTimeout(3500);
  const cfgB = await page.evaluate(() => window.__sl.game.s.state.cfg.brands || null);
  ok(cfgB && cfgB.player && cfgB.player.patch && cfgB.player.headband && !cfgB.player.shoe, `sand match: patch + headband on the beach athlete, no shoes on the sand (${cfgB?.player?.patch?.word})`);
  await shot(page, 'sand_match_brands_land');
  await closeUp(page, 'sand_match_gear_back_land', "camera.position.set(p.x + 0.5, 1.6, p.z + (p.z > 0 ? 2.4 : -2.4)); camera.lookAt(p.x, 1.0, p.z);");
  await ctx.close();
}

try {
  if (PART === 'all' || PART === 'player') await playerPart();
  if (PART === 'all' || PART === 'coach') await coachPart();
  if (PART === 'all' || PART === 'sand') await sandPart();
} catch (e) { fails++; console.log('  ✗ crashed: ' + (e && e.stack || e)); }
const realErrors = errors.filter((e) => !/favicon/.test(e));
ok(realErrors.length === 0, 'no console errors' + (realErrors.length ? ': ' + realErrors.slice(0, 5).join(' | ') : ''));
await browser.close();
srv.kill();
console.log(fails ? `\nFAILED (${fails})` : '\nALL OK');
process.exit(fails ? 1 : 0);
