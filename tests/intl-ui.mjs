// International play UI test ([intl]; playwright, headless Chromium; not a node:test file on purpose).
//   node tests/intl-ui.mjs [--shots <dir>] [--port N]
// Prepares a player career in the page (season 4, last regular-season week, athlete ranked high), then through the UI:
// the World Ranking on the hub and the ranking page, the call-up moment, the playoffs and season review, the opening
// of the Global Summit Games, a REAL 3D national-team match in national kit (result recorded), the rest of the event
// (the gold-medal match in 3D at the coliseum if the user's nation gets there), the bracket and the medal ceremony.
// Screenshots (landscape 844x390 and portrait 390x844) go to --shots.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const SHOTS = arg('shots', '');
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

const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
await ctx.addInitScript(() => {
  try { if (!localStorage.getItem('spikeline.settings.v1')) localStorage.setItem('spikeline.settings.v1', JSON.stringify({ quality: 'low', sound: false, music: false })); } catch { /* ignore */ }
});
await ctx.route('**/js/main.js*', async (route) => {
  const r = await route.fetch();
  await route.fulfill({ response: r, body: (await r.text()) + '\nwindow.__sl = { get game() { return game; }, get careerUi() { return careerUi; } };\n' });
});
const page = await ctx.newPage();
page.setDefaultTimeout(60000);
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('response', (r) => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url()}`); });

const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };
const port = async (name) => { await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(450); await shot(name + '_port'); await page.setViewportSize({ width: 844, height: 390 }); await page.waitForTimeout(300); };
async function tap(name, { exact = false, timeout = 20000 } = {}) {
  const loc = page.getByRole('button', { name, exact }).filter({ visible: true }).first();
  try { await loc.waitFor({ state: 'visible', timeout }); }
  catch (e) { const t = await page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.offsetParent).map((b) => b.textContent).join(' | ')); throw new Error(`button ${name} not found; visible: ${t}`); }
  await loc.click();
  await page.waitForTimeout(300);
}
const visible = async (name) => (await page.getByRole('button', { name }).filter({ visible: true }).count()) > 0;
async function clearModals() {
  for (let i = 0; i < 8; i++) {
    const m = page.locator('.cr-modal').last();
    if (!(await m.count())) return;
    const okB = m.getByRole('button', { name: /^OK$/ });
    if (await okB.count()) { await okB.first().click(); await page.waitForTimeout(200); continue; }
    const choice = m.locator('button.cr-li');
    if (await choice.count()) { await choice.first().click(); await page.waitForTimeout(200); continue; }
    await m.click({ position: { x: 3, y: 3 } }); await page.waitForTimeout(200);
  }
}
const live = () => page.evaluate(() => { const c = window.__sl.careerUi?.career; return c ? { season: c.season, week: c.week, phase: c.phase, cut: c.intl?.cut ? { status: c.intl.cut.userStatus, rank: c.intl.cut.userRank } : null,
  ev: c.intl?.event ? { ri: c.intl.event.ri, done: c.intl.event.done, role: c.intl.event.userRole, played: c.intl.event.matches.filter((m) => m.real).length, medals: c.intl.event.medals } : null } : null; });
// test-only: make the user's national team strong so the run reaches the medal matches
const boostNation = () => page.evaluate(() => {
  const c = window.__sl.careerUi.career, ev = c.intl.event;
  for (const id of ev.squads[ev.userNation]) { const p = ev.fill[id] || c.league.players[id]; for (const k of Object.keys(p.ratings)) p.ratings[k] = Math.max(p.ratings[k], 9.3); p.injury = null; p.energy = 100; }
  return true;
});

async function finishMatch(label) {
  await page.waitForFunction(() => window.__sl?.game?.s?.state, null, { timeout: 30000 });
  await page.waitForTimeout(2600);
  const info = await page.evaluate(() => { const st = window.__sl.game.s.state; return { venue: st.cfg.venue, team0: st.teams[0].abbr, team1: st.teams[1].abbr, kit0: st.teams[0].colors.primary, kit1: st.teams[1].colors.primary, humans: (window.__sl.game.s.humans || []).map((h) => h.mode) }; });
  await shot(label + '_3d_land');
  await page.evaluate(async () => {
    const { advance } = await import('./js/game/session.js');
    const g = window.__sl.game; g.s.ctl = {};
    g.paused = true;
    for (let i = 0; i < 40000 && !(g.s.state.phase === 'over' && g.s.state.phaseT > 7); i++) advance(g.s, 0.25, () => ({}));
    g.paused = false;
  });
  await page.waitForFunction(() => !window.__sl.game, null, { timeout: 30000 });
  await page.waitForTimeout(400);
  return info;
}

try {
  await page.goto(URL);
  await page.waitForFunction(() => window.__slBoot?.done, null, { timeout: 60000 });
  // prepare the career in the page: season 4, week 22, athlete pushed up the World Ranking
  const prep = await page.evaluate(async () => {
    const C = await import('./js/career/index.js');
    const c = C.newCareer({ role: 'player', division: 'boys', seed: 4242, matchLength: 'quick', player: { name: 'Rae Collins', pos: 'OH', num: 9 }, country: 'BRA' });
    C.acceptOffer(c, C.getOffers(c)[0].id);
    for (let i = 0; i < 400 && !(c.season === 4 && c.phase === 'regular' && c.week === 22); i++) { C.advanceWeek(c); if (!c.userTeamId) { const o = C.getOffers(c); if (o.length) C.acceptOffer(c, o[0].id); } }
    const me = c.league.players[c.userPlayerId];
    for (const k of Object.keys(me.ratings)) me.ratings[k] = Math.min(10, me.ratings[k] + 3.2);
    me.injury = null; me.form = 0.9;
    C.getHub(c); // weekly snapshot for the arrows
    const r = C.save(c, 1);
    localStorage.setItem('spikeline.career.last', '1');
    return { ok: r.ok, rank: C.getRanking(c).user.row.rank, season: c.season, week: c.week };
  });
  ok(prep.ok && prep.season === 4 && prep.week === 22, `career prepared (season ${prep.season}, week ${prep.week}, rank #${prep.rank})`);
  await page.reload(); await page.waitForFunction(() => window.__slBoot?.done, null, { timeout: 60000 });
  await tap('Career', { exact: true });
  await tap(/^▶ Continue/);
  await page.locator('.ix-hub').waitFor();
  ok(await page.locator('.ix-hub .ix-rank').count() === 1, 'World Ranking card on the hub');
  await shot('hub_ranking_land'); await port('hub_ranking');
  await page.locator('.ix-hub').scrollIntoViewIfNeeded();
  await tap('🌍 Ranking');
  await page.locator('.ix-rtable').waitFor();
  ok(await page.locator('.ix-cutline').count() === 1, 'ranking page with the national-team cut line');
  ok(await page.locator('.ix-tr.me').count() === 1, 'your row highlighted');
  await shot('ranking_land'); await port('ranking');
  await tap('‹ Back');
  // last regular-season week -> the cut
  await tap('⏩ Simulate'); await tap('Continue ▶');
  await page.locator('.ix-moment').first().waitFor();
  let s = await live();
  ok(s.phase === 'playoffs' && s.cut, `the cut happened (${s.cut?.status} at #${s.cut?.rank})`);
  ok(s.cut?.status === 'picked', 'called up to the national team');
  await shot('callup_land'); await port('callup');
  await tap('Continue ▶');
  await clearModals();
  // playoffs and season review
  for (let g = 0; g < 40; g++) {
    s = await live();
    if (s.phase === 'offseason-review') break;
    if (await visible('🏆 Play the final')) { await page.getByRole('button', { name: '⏩ Simulate' }).filter({ visible: true }).first().click(); await page.waitForTimeout(300); await tap('Continue ▶'); }
    else if (await visible('⏩ Simulate')) { await tap('⏩ Simulate'); await tap('Continue ▶'); }
    else { const b = page.locator('.cr-card .cr-acts .btn.big.primary').filter({ visible: true }).first(); if (await b.count()) { await b.click(); await page.waitForTimeout(300); } }
    if (await visible('Season review ▶')) await tap('Season review ▶');
    await clearModals();
  }
  s = await live();
  ok(s.phase === 'offseason-review', 'season over');
  if (await visible('🏅 Season review')) await tap('🏅 Season review');
  await tap('Into the offseason ▶');
  await page.locator('.ix-open').waitFor();
  s = await live();
  ok(s.phase === 'offseason-intl' && s.ev?.role === 'player', 'the Global Summit Games open with you in the squad');
  await shot('opening_land'); await port('opening');
  await tap('To the Games ▶');
  await boostNation();
  await page.locator('.ix-phase').waitFor();
  await shot('hub_event_land'); await port('hub_event');
  // a real 3D national-team match
  await tap('▶ Play match');
  await shot('intl_preview_land');
  await tap('▶ Play');
  const info = await finishMatch('intl_match');
  ok(info.team0 === 'BRA' && /^#/.test(info.kit0) && info.kit0.toLowerCase() !== info.kit1.toLowerCase(), `3D match in national kits (${info.team0} ${info.kit0} vs ${info.team1} ${info.kit1})`);
  ok(info.humans.length === 1 && info.humans[0] === 'lock', 'position lock on your athlete');
  await shot('intl_result_land');
  s = await live();
  ok(s.ev.played === 1, 'real 3D result recorded in the event');
  await tap('Continue ▶');
  await clearModals();
  // the rest of the event: simulate, but play the gold-medal match in 3D
  let goldInfo = null;
  for (let g = 0; g < 12; g++) {
    s = await live();
    if (s.ev?.done) break;
    if (await visible('🥇 Play for gold')) {
      await boostNation();
      await tap('🥇 Play for gold'); await tap('▶ Play');
      goldInfo = await finishMatch('intl_gold');
      await shot('intl_gold_result_land');
      await tap('Continue ▶');
    } else if (await visible('⏩ Simulate')) { await page.locator('.ix-phase').getByRole('button', { name: '⏩ Simulate' }).click(); await page.waitForTimeout(300); await tap('Continue ▶'); }
    else if (await visible('⏩ Sim the round')) await tap('⏩ Sim the round');
    if (g === 1) { await tap('Pools & bracket ›'); await page.locator('.ix-bracket').waitFor(); await shot('bracket_mid_land'); await tap('‹ Back'); }
    await clearModals();
  }
  s = await live();
  ok(s.ev?.done, 'event finished');
  if (goldInfo) ok(goldInfo.venue === 'coliseum', `gold-medal match at the coliseum (${goldInfo.venue})`);
  else console.log('  - your nation did not reach the gold-medal match this run');
  await page.locator('.ix-ceremony').waitFor();
  await shot('ceremony_land'); await port('ceremony');
  await tap('Pools & bracket');
  await page.locator('.ix-bracket').waitFor();
  await shot('bracket_land');
  await page.locator('.ix-bracket').scrollIntoViewIfNeeded(); await page.waitForTimeout(200);
  await shot('bracket_knockout_land');
  await port('bracket');
  ok(await page.locator('.ix-m.gold').count() === 1 && await page.locator('.ix-m.bronze').count() === 1, 'bracket shows the gold and bronze matches');
  await tap('‹ Back');
  await page.locator('.ix-phase').waitFor();
  await shot('hub_event_done_land');
  await tap('Begin the offseason ▶');
  s = await live();
  ok(s.phase === 'offseason-draft', `offseason continues (${s.phase})`);
  const medals = await page.evaluate(() => window.__sl.careerUi.career.intl.medals);
  console.log('  medals in the career record:', JSON.stringify(medals));
  const saved = await page.evaluate(async () => { const C = await import('./js/career/index.js'); const c = C.load(1); return { phase: c.phase, hist: c.intl.history.length }; });
  ok(saved.phase === 'offseason-draft' && saved.hist >= 2, 'autosaved with the event in the history');
  // coach: the national-team invitation after a strong season
  const cp = await page.evaluate(async () => {
    const C = await import('./js/career/index.js');
    const c = C.newCareer({ role: 'coach', division: 'girls', seed: 777, matchLength: 'quick', coachName: 'Sam Rowe', country: 'ITA' });
    C.chooseTeam(c, C.getTeamChoices(c)[0].teamId);
    for (let i = 0; i < 200 && !(c.season === 2 && c.phase === 'regular' && c.week === 22); i++) C.advanceWeek(c);
    const s1 = c.history.seasons.find((x) => x.season === 1); if (s1) s1.userFinish = 'Champions';
    const r = C.save(c, 2);
    localStorage.setItem('spikeline.career.last', '2');
    return r.ok;
  });
  ok(cp, 'coach career prepared');
  await page.reload(); await page.waitForFunction(() => window.__slBoot?.done, null, { timeout: 60000 });
  await tap('Career', { exact: true });
  await tap(/^▶ Continue/);
  await page.locator('.ix-hub').waitFor();
  await page.locator('.ix-hub').scrollIntoViewIfNeeded();
  await shot('coach_hub_card_land');
  await page.locator('.cr-main').evaluate((m) => { m.scrollTop = 0; });
  await tap('⏩ Simulate'); await tap('Continue ▶');
  await page.locator('.ix-moment').first().waitFor();
  s = await live();
  ok(s.cut && (await visible('✅ Coach Italy')), 'coach invited to lead the national team');
  await shot('coach_invite_land'); await port('coach_invite');
  await tap('✅ Coach Italy');
  const inv = await page.evaluate(() => window.__sl.careerUi.career.intl.cut.coach.status);
  ok(inv === 'accepted', `invitation accepted (${inv})`);
} catch (e) {
  fails++;
  console.log('  ✗ ' + (e && e.stack || e));
  await shot('error_state');
}
const errs = errors.filter((e) => !/favicon|WebGL|GPU stall|swiftshader/i.test(e));
ok(errs.length === 0, 'no console errors' + (errs.length ? ': ' + errs.slice(0, 5).join(' | ') : ''));
await browser.close();
srv.kill();
console.log(fails ? `\n${fails} check(s) failed` : '\nall intl UI checks passed');
process.exit(fails ? 1 : 0);
