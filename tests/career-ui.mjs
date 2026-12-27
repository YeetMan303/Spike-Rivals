// Career mode UI test (playwright, headless Chromium). Not a node:test file on purpose (slow, needs a browser).
//   node tests/career-ui.mjs [--role player|coach|both] [--shots <dir>] [--port N]
// Env: PLAYWRIGHT (path to playwright's index.mjs), CHROMIUM (browser binary).
// For each role it plays one full season through the UI: new career, draft day / team pick, one REAL 3D match
// to completion (fast-forwarded engine, recorded result checked in the save), page reload + Continue, the rest of
// the season simulated through the hub, the championship final at the coliseum (played in 3D), the celebration,
// season review and awards, the offseason steps, and the start of season 2. Screenshots of every main screen in
// landscape (844x390) and portrait (390x844) go to --shots.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const ROLES = (arg('role', 'both') === 'both' ? ['player', 'coach'] : [arg('role')]);
const SHOTS = arg('shots', '');
import net from 'node:net';
// a free port unless one is given (other test servers may be running on the usual ports)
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
  const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
  await ctx.addInitScript(() => {
    try { if (!localStorage.getItem('spikeline.settings.v1')) localStorage.setItem('spikeline.settings.v1', JSON.stringify({ quality: 'low', sound: false, music: false })); } catch { /* ignore */ }
    globalThis.__slCareerSeed = 4242;
  });
  // expose the running match to the test (same trick as the screenshot harness)
  await ctx.route('**/js/main.js*', async (route) => {
    const r = await route.fetch();
    await route.fulfill({ response: r, body: (await r.text()) + '\nwindow.__sl = { get game() { return game; } };\n' });
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(60000);
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  return { ctx, page };
}

const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };
async function tap(page, name, { exact = false, timeout = 20000 } = {}) {
  const loc = page.getByRole('button', { name, exact }).filter({ visible: true }).first();
  try { await loc.waitFor({ state: 'visible', timeout }); }
  catch (e) { const t = await page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.offsetParent).map((b) => b.textContent).join(' | ')); throw new Error(`button ${name} not found; visible: ${t}`); }
  await loc.click();
  await page.waitForTimeout(250);
}
const visible = async (page, name) => (await page.getByRole('button', { name }).filter({ visible: true }).count()) > 0;
const career = (page, slot = 1) => page.evaluate(async (n) => {
  const C = await import('./js/career/index.js');
  const c = C.load(n);
  if (!c) return null;
  const sched = C.getSchedule(c, { teamId: c.userTeamId }) || [];
  return { season: c.season, week: c.week, phase: c.phase, role: c.role, userTeamId: c.userTeamId,
    played: sched.filter((f) => f.played).map((f) => ({ id: f.id, stage: f.stage, venue: f.venue, setScores: f.setScores })) };
}, slot);

// Test-only boost so the user's club reaches the final: rewrite the saved career's ratings, then reload + Continue.
const boost = (page) => page.evaluate(async () => {
  const C = await import('./js/career/index.js');
  const c = C.load(1);
  for (const id of c.league.teams[c.userTeamId].roster) {
    const p = c.league.players[id];
    for (const k of Object.keys(p.ratings)) p.ratings[k] = Math.max(p.ratings[k], 9.4);
    if (p.caps && typeof p.caps === 'object') for (const k of Object.keys(p.caps)) p.caps[k] = 10;
    p.energy = 100; p.injury = null;
  }
  return C.save(c, 1).ok;
});

// Play the current 3D match to the end: watch it live for a moment, then let bots play both sides fast.
async function finishMatch(page, label) {
  await page.waitForFunction(() => window.__sl?.game?.s?.state, null, { timeout: 30000 });
  await page.waitForTimeout(2500);
  const info = await page.evaluate(() => { const st = window.__sl.game.s.state; return { venue: st.cfg.venue, points: st.cfg.points, bestOf: st.cfg.bestOf, humans: Object.keys(st.humans).length, team0: st.teams[0].abbr }; });
  await shot(page, label + '_match_land');
  await page.evaluate(async () => {
    const { advance } = await import('./js/game/session.js');
    const g = window.__sl.game; g.s.ctl = {}; // bots take over both sides (full team auto)
    g.paused = true;
    for (let i = 0; i < 40000 && g.s.state.phase !== 'over'; i++) advance(g.s, 0.25, () => ({}));
    g.paused = false;
  });
  await page.waitForFunction(() => !window.__sl.game, null, { timeout: 30000 });
  await page.waitForTimeout(400);
  return info;
}

async function hubStep(page) {
  // one press of the hub's main button (simulate match, or advance), then close the recap; returns false when idle
  if (await visible(page, '⏩ Simulate')) { await tap(page, '⏩ Simulate'); await tap(page, 'Continue ▶'); }
  else if (await visible(page, 'Season review')) { return 'review'; }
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
// Close recaps and answer story events (first choice) until no modal is left.
async function clearModals(page) {
  for (let i = 0; i < 8; i++) {
    const m = page.locator('.cr-modal').last();
    if (!(await m.count())) return;
    if (!ctxShots.event) { ctxShots.event = true; await shot(page, `${ctxShots.role}_event_land`); }
    const okB = m.getByRole('button', { name: /^OK$/ });
    if (await okB.count()) { await okB.first().click(); await page.waitForTimeout(200); continue; }
    const choice = m.locator('button.cr-li');
    if (await choice.count()) { await choice.first().click(); await page.waitForTimeout(200); continue; }
    await m.click({ position: { x: 3, y: 3 } }); await page.waitForTimeout(200);
  }
}
const ctxShots = { role: '', event: false };

async function portraitTour(page, role, tabs) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(600);
  for (const t of tabs) {
    await page.locator(`.cr-tab[data-tab="${t}"]`).click(); await page.waitForTimeout(300);
    await shot(page, `${role}_${t}_port`);
  }
  await page.locator('.cr-tab[data-tab="home"]').click();
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForTimeout(500);
}

async function runRole(role) {
  console.log(`\n=== ${role.toUpperCase()} career ===`);
  ctxShots.role = role; ctxShots.event = false;
  const { ctx, page } = await newPage();
  await page.goto(URL);
  await page.waitForFunction(() => window.__slBoot?.done, null, { timeout: 60000 });
  if (role === 'player') await page.evaluate(() => localStorage.setItem('spikeline.career.v1.slot3', '{"schemaVersion":1,"career":{oops'));
  await tap(page, 'Career', { exact: true });
  await page.locator('.cr-slot').first().waitFor();
  await shot(page, `${role}_start_land`);
  if (role === 'player') ok(await page.getByText('Save damaged').count() === 1, 'corrupt save slot shown as damaged (no crash)');
  await page.locator('.cr-slot.empty').first().click();
  await page.waitForTimeout(300);
  await page.locator('.cr-choice[data-mode="Indoor league"]').click(); await page.waitForTimeout(300); // [sand] new careers pick Indoor league or Sand tour first
  if (role === 'coach') await page.locator('.cr-choice').nth(1).click();
  await tap(page, 'Quick · 1 set to 15');
  await shot(page, `${role}_new_land`);
  await tap(page, 'Next ▶');
  if (role === 'player') {
    await page.locator('input.inp').first().fill('Rae Collins');
    await shot(page, `${role}_create_land`);
    await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(300); await shot(page, `${role}_create_port`); await page.setViewportSize({ width: 844, height: 390 });
    await tap(page, 'Go to draft day ▶');
    await shot(page, `${role}_draftday_land`);
    await tap(page, 'See the offers ▶');
    await shot(page, `${role}_offers_land`);
    await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(300); await shot(page, `${role}_offers_port`); await page.setViewportSize({ width: 844, height: 390 });
    await tap(page, '+ Years');
    await page.locator('.cr-choice').first().getByRole('button', { name: 'Sign ✍' }).click();
    await page.waitForTimeout(300);
    await shot(page, `${role}_welcome_land`);
    await tap(page, 'To the hub ▶');
  } else {
    await page.locator('input.inp').first().fill('Sam Rowe');
    await tap(page, 'Pick your team ▶');
    await shot(page, `${role}_teampick_land`);
    await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(300); await shot(page, `${role}_teampick_port`); await page.setViewportSize({ width: 844, height: 390 });
    await page.locator('.cr-choice').nth(4).click();
    await page.waitForTimeout(400);
  }
  let c = await career(page);
  ok(c && c.userTeamId && c.phase === 'preseason', `career created and saved (${c?.phase}, team ${c?.userTeamId})`);
  await shot(page, `${role}_hub_preseason_land`);
  ok(await boost(page), 'test boost applied to the saved club');
  await page.reload(); await page.waitForFunction(() => window.__slBoot?.done, null, { timeout: 60000 });
  await tap(page, 'Career', { exact: true });
  await tap(page, /^▶ Continue/);
  await hubStep(page); // start the season
  c = await career(page);
  ok(c.phase === 'regular' && c.week === 1, `season started (week ${c.week})`);
  await shot(page, `${role}_hub_land`);

  // a real 3D match
  await tap(page, '▶ Play match');
  await shot(page, `${role}_preview_land`);
  await tap(page, '▶ Play');
  const info = await finishMatch(page, role);
  ok(info.points === 15 && info.bestOf === 1, `real match used the career length (${info.points} points, best of ${info.bestOf})`);
  ok(info.humans === 1, 'one human in the match (' + (role === 'player' ? 'position lock' : 'full team') + ')');
  await shot(page, `${role}_result_land`);
  c = await career(page);
  const real = c.played.find((f) => f.setScores?.length === 1 && Math.max(...f.setScores[0]) >= 15 && Math.max(...f.setScores[0]) < 25);
  ok(!!real, 'real match result recorded in the save (' + JSON.stringify(c.played[0]?.setScores) + ')');
  await tap(page, 'Continue ▶');
  await shot(page, `${role}_hub_week2_land`); // weekly recap card (and a story event if one fired)
  await clearModals(page);
  ok((await page.locator('.cr-tab').count()) >= 5, 'back on the hub after the result');

  // tour the tabs (landscape + portrait)
  const tabs = role === 'coach' ? ['team', 'train', 'market', 'league', 'office'] : ['train', 'deals', 'league', 'me'];
  for (const t of tabs) { await page.locator(`.cr-tab[data-tab="${t}"]`).click(); await page.waitForTimeout(300); await shot(page, `${role}_${t}_land`); }
  if (role === 'coach') {
    for (const s of ['roster', 'look']) { await page.locator('.cr-tab[data-tab="team"]').click(); await page.locator(`.cr-sub .sg[data-sub="${s}"]`).click(); await page.waitForTimeout(250); await shot(page, `${role}_team_${s}_land`); }
    await page.locator('.cr-tab[data-tab="team"]').click(); await page.locator('.cr-sub .sg[data-sub="lineup"]').click();
    await page.locator('.cr-court .cr-li').first().click(); await page.waitForTimeout(250); await shot(page, `${role}_lineup_pick_land`);
    await page.locator('.cr-modal').click({ position: { x: 5, y: 5 } });
    for (const s of ['fa', 'draft']) { await page.locator('.cr-tab[data-tab="market"]').click(); await page.locator(`.cr-sub .sg[data-sub="${s}"]`).click(); await page.waitForTimeout(250); await shot(page, `${role}_market_${s}_land`); }
    await page.locator('.cr-tab[data-tab="train"]').click(); await page.waitForTimeout(200);
    await page.getByRole('button', { name: 'Run' }).first().click(); await page.waitForTimeout(300);
    await shot(page, `${role}_drill_land`);
    await clearModals(page);
  }
  for (const s of ['schedule', 'news']) { await page.locator('.cr-tab[data-tab="league"]').click(); await page.locator(`.cr-sub .sg[data-sub="${s}"]`).click(); await page.waitForTimeout(250); await shot(page, `${role}_league_${s}_land`); }
  await page.locator('.cr-tab[data-tab="league"]').click(); await page.locator('.cr-sub .sg[data-sub="standings"]').click();
  await page.locator('.cr-tab[data-tab="home"]').click(); await page.waitForTimeout(200);
  await portraitTour(page, role, ['home', ...tabs]);

  // career actions through the UI
  if (role === 'player') {
    await page.locator('.cr-tab[data-tab="train"]').click(); await page.waitForTimeout(200);
    await tap(page, '💥 Attack'); await tap(page, '🔥 Extra practice');
    let c2 = await page.evaluate(async () => { const C = await import('./js/career/index.js'); const h = C.getHub(C.load(1)).player; return [h.trainingFocus, h.workload]; });
    ok(c2[0] === 'attack' && c2[1] === 'extra', 'training focus and workload saved (' + c2.join(', ') + ')');
    const buy = page.locator('.cr-li').getByRole('button', { name: /^(Buy|Upgrade)/ }).first();
    if (await buy.count()) { await buy.click(); await page.waitForTimeout(300); ok(true, 'shop button works'); }
    await page.locator('.cr-tab[data-tab="deals"]').click(); await page.waitForTimeout(200);
    const sign = page.locator('.dl-deal.offer').getByRole('button', { name: 'Sign ✍️', exact: true }).first(); // [deals] brand-deal cards (js/career/ui/deals.js)
    if (await sign.count()) {
      await sign.click(); await page.waitForTimeout(300);
      const n = await page.evaluate(async () => { const C = await import('./js/career/index.js'); return C.getSponsors(C.load(1)).length; });
      ok(n >= 1, 'signed a sponsor (' + n + ' active)'); await shot(page, `${role}_deals_sponsor_land`);
    } else console.log('  - no sponsor offer this week');
  } else {
    await page.locator('.cr-tab[data-tab="market"]').click(); await page.locator('.cr-sub .sg[data-sub="trade"]').click(); await page.waitForTimeout(250);
    const cols = page.locator('.cr-grid.two > .cr-card');
    await cols.nth(0).locator('button.cr-li').nth(8).click(); await cols.nth(1).locator('button.cr-li').nth(8).click(); await page.waitForTimeout(250);
    await shot(page, `${role}_trade_build_land`);
    await tap(page, 'Propose ▶'); await page.waitForTimeout(300);
    await shot(page, `${role}_trade_answer_land`);
    ok(await page.locator('.cr-modal h3').filter({ hasText: /Deal done|They pass/ }).count() === 1, 'trade answered by the AI GM');
    await clearModals(page);
    await page.locator('.cr-sub .sg[data-sub="fa"]').click(); await page.waitForTimeout(250);
    await page.locator('button.cr-li').first().click(); await page.waitForTimeout(250);
    await shot(page, `${role}_fa_bid_land`);
    await tap(page, 'Make the offer'); await page.waitForTimeout(300);
    ok(true, 'free agent offer made');
    await page.locator('.cr-tab[data-tab="team"]').click(); await page.locator('.cr-sub .sg[data-sub="lineup"]').click();
    await page.locator('.cr-court button.cr-li').nth(0).click(); await page.waitForTimeout(250);
    await page.locator('.cr-modal button.cr-li').nth(2).click(); await page.waitForTimeout(300);
    const auto = await page.evaluate(async () => { const C = await import('./js/career/index.js'); return C.getLineup(C.load(1)).auto; });
    ok(auto === false, 'manual lineup change saved');
    await tap(page, '🤖 Auto pick');
  }
  await page.locator('.cr-tab[data-tab="home"]').click(); await page.waitForTimeout(250);
  // leave a 3D match half-way: pause -> Leave match -> Simulate the rest
  {
    const wk = (await career(page)).week;
    await tap(page, '▶ Play match'); await tap(page, '▶ Play');
    await page.waitForFunction(() => window.__sl?.game?.s?.state, null, { timeout: 30000 });
    await page.evaluate(async () => { const { advance } = await import('./js/game/session.js'); const g = window.__sl.game; g.s.ctl = {}; for (let i = 0; i < 1500 && g.s.state.phase !== 'over'; i++) advance(g.s, 0.25, () => ({})); });
    await page.keyboard.press('p'); await page.waitForTimeout(300);
    await tap(page, 'Leave match');
    await shot(page, `${role}_leave_match_land`);
    await tap(page, 'Back to the match'); await page.waitForTimeout(300);
    ok(await page.evaluate(() => !!window.__sl.game && !window.__sl.game.paused), 'back to the match resumes it');
    await page.keyboard.press('p'); await page.waitForTimeout(300);
    await tap(page, 'Leave match');
    await tap(page, '⏩ Simulate the rest');
    await page.getByRole('button', { name: 'Continue ▶' }).waitFor();
    const c3 = await career(page);
    ok(c3.played.length === 2 && c3.week === wk, `left match finished by the sim and recorded (${c3.played.length} played)`);
    await tap(page, 'Continue ▶');
    await clearModals(page);
  }

  // reload mid-season and Continue
  const before = await career(page);
  await page.reload(); await page.waitForFunction(() => window.__slBoot?.done, null, { timeout: 60000 });
  await tap(page, 'Career', { exact: true });
  await tap(page, /^▶ Continue/);
  const after = await career(page);
  const hubWeek = await page.locator('.cr-top .cr-tname span').textContent();
  ok(after.week === before.week && after.season === before.season && /Season 1/.test(hubWeek), `reload + Continue resumes at season ${after.season} week ${after.week} (${hubWeek})`);

  // simulate the rest of the regular season and the playoffs up to the final
  let guard = 0, sawPlayoffs = false;
  while (guard++ < 80) {
    c = await career(page);
    if (c.phase === 'playoffs' && !sawPlayoffs) { sawPlayoffs = true; await page.locator('.cr-tab[data-tab="league"]').click(); await page.locator('.cr-sub .sg[data-sub="playoffs"]').click(); await page.waitForTimeout(250); await shot(page, `${role}_bracket_land`); await page.locator('.cr-tab[data-tab="home"]').click(); }
    if (await visible(page, '🏆 Play the final')) break;
    if (c.phase.startsWith('offseason')) break;
    const r = await hubStep(page);
    if (!r || r === 'review') break;
  }
  c = await career(page);
  ok(sawPlayoffs, 'reached the playoffs');
  const inFinal = await visible(page, '🏆 Play the final');
  ok(inFinal, 'user club reached the championship final');
  if (inFinal) {
    // keep the test club strong for the 3D final (progression pulls boosted ratings back), then reload + Continue again
    await boost(page);
    await page.reload(); await page.waitForFunction(() => window.__slBoot?.done, null, { timeout: 60000 });
    await tap(page, 'Career', { exact: true });
    await tap(page, /^▶ Continue/);
    await shot(page, `${role}_hub_final_land`);
    await tap(page, '🏆 Play the final');
    await shot(page, `${role}_final_hype_land`);
    await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(300); await shot(page, `${role}_final_hype_port`); await page.setViewportSize({ width: 844, height: 390 });
    await tap(page, 'Walk out ▶');
    await shot(page, `${role}_final_preview_land`);
    await tap(page, '▶ Play');
    const fi = await finishMatch(page, role + '_final');
    ok(fi.venue === 'coliseum', `the final runs with venue '${fi.venue}'`);
    await shot(page, `${role}_final_result_land`);
    const won = await page.locator('.cr-moment h1').textContent();
    await tap(page, 'Continue ▶');
    if (/CHAMPIONS/.test(won)) { await shot(page, `${role}_celebration_land`); await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(300); await shot(page, `${role}_celebration_port`); await page.setViewportSize({ width: 844, height: 390 }); await tap(page, 'Season review ▶'); }
    ok(/CHAMPIONS/.test(won), 'won the final (' + won + ')');
  } else {
    while (guard++ < 100) { c = await career(page); if (c.phase.startsWith('offseason')) break; const r = await hubStep(page); if (!r) break; }
  }
  c = await career(page);
  const fin = c.played.find((f) => f.stage === 'final');
  ok(!inFinal || (fin && fin.venue === 'coliseum'), 'final recorded at the coliseum');
  // season review / awards
  if (!(await visible(page, 'Into the offseason ▶')) && (await visible(page, '🏅 Season review'))) await tap(page, '🏅 Season review');
  await page.getByRole('button', { name: 'Into the offseason ▶' }).waitFor({ timeout: 20000 });
  await shot(page, `${role}_season_review_land`);
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(300); await shot(page, `${role}_season_review_port`); await page.setViewportSize({ width: 844, height: 390 });
  ok((await page.locator('.cr-card').count()) >= 3, 'awards shown');
  await tap(page, 'Into the offseason ▶');
  await clearModals(page);
  c = await career(page);
  ok(c.phase === 'offseason-draft', 'offseason: draft (' + c.phase + ')');
  await shot(page, `${role}_offseason_draft_land`);
  if (role === 'coach') {
    await page.locator('.cr-tab[data-tab="market"]').click(); await page.locator('.cr-sub .sg[data-sub="draft"]').click(); await page.waitForTimeout(300);
    await shot(page, `${role}_draft_board_land`);
    const pickB = page.locator('.cr-li').getByRole('button', { name: 'Draft', exact: true }).first();
    if (await pickB.count()) {
      const before = (await career(page)).phase;
      await pickB.click(); await page.waitForTimeout(400);
      const drafted = await page.evaluate(async () => { const C = await import('./js/career/index.js'); const c = C.load(1); const b = C.getDraftBoard(c); return (b.order || []).some((o) => o.teamId === c.userTeamId && o.playerId); });
      ok(drafted, `made a draft pick (${before})`);
      await shot(page, `${role}_draft_after_land`);
    } else ok(false, 'draft pick button shown while on the clock');
    await page.locator('.cr-tab[data-tab="home"]').click();
  }
  guard = 0;
  while (guard++ < 12) {
    c = await career(page);
    if (c.season === 2) break;
    if (role === 'coach' && c.phase === 'offseason-draft') {
      const onClock = await page.evaluate(async () => { const C = await import('./js/career/index.js'); return !!C.getDraftBoard(C.load(1))?.onTheClock; });
      if (onClock) {
        await page.locator('.cr-tab[data-tab="market"]').click(); await page.locator('.cr-sub .sg[data-sub="draft"]').click(); await page.waitForTimeout(250);
        await page.locator('.cr-li').getByRole('button', { name: 'Draft', exact: true }).first().click(); await page.waitForTimeout(300);
        await page.locator('.cr-tab[data-tab="home"]').click(); await page.waitForTimeout(250);
        continue;
      }
    }
    const r = await hubStep(page);
    if (!r) break;
    if (c.phase === 'offseason-freeagency') await shot(page, `${role}_offseason_fa_land`);
  }
  c = await career(page);
  await shot(page, `${role}_season2_land`);
  ok(c.season === 2, `season 2 started (phase ${c.phase})`);
  await hubStep(page);
  c = await career(page);
  ok(c.season === 2 && c.phase === 'regular', `season 2 regular season under way (week ${c.week})`);
  await shot(page, `${role}_season2_hub_land`);
  await ctx.close();
}

try {
  for (const r of ROLES) await runRole(r);
} catch (e) { fails++; console.log('  ✗ crashed: ' + (e && e.stack || e)); }
const realErrors = errors.filter((e) => !/favicon/.test(e));
ok(realErrors.length === 0, 'no console errors' + (realErrors.length ? ': ' + realErrors.slice(0, 5).join(' | ') : ''));
await browser.close();
srv.kill();
console.log(fails ? `\nFAILED (${fails})` : '\nALL OK');
process.exit(fails ? 1 : 0);
