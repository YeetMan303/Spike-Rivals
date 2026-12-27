// Sand tour career UI test (playwright, headless Chromium). Not a node:test file on purpose (slow, needs a browser).
//   node tests/sand-career-ui.mjs [--shots <dir>] [--dsf 1|2] [--port N]
// Plays one full sand season through the real screens: new career (Sand tour), athlete, partner pick, hub, a REAL 3D
// beach match (with wind) recorded in the save, reload + Continue, the rest of the tour simulated through the hub,
// the Tour Finals at Sunset Sands Stadium (gold medal match played in 3D), the season review, the offseason and the
// start of season 2, then reload + Continue again. Screenshots in landscape (844x390) and portrait (390x844).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const SHOTS = arg('shots', '');
const DSF = +arg('dsf', 1);   // 2 = phone-sharp screenshots (much slower with software GL)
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

const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: DSF, hasTouch: true, isMobile: true });
await ctx.addInitScript(() => {
  try { if (!localStorage.getItem('spikeline.settings.v1')) localStorage.setItem('spikeline.settings.v1', JSON.stringify({ quality: 'low', sound: false, music: false })); } catch { /* ignore */ }
  globalThis.__slCareerSeed = 5151;
});
await ctx.route('**/js/main.js*', async (route) => {
  const r = await route.fetch();
  // test-only: expose the running match, and skip drawing the demo match behind opaque career screens (software GL is slow)
  const extra = '\nwindow.__sl = { get game() { return game; } };\n' +
    'const __slWrap = setInterval(() => { if (!renderer || renderer.__slw) return; const r0 = renderer.render.bind(renderer); renderer.render = (st, v, dt) => { if (!game && document.querySelector(".cr-shell, .cr-moment")) return; return r0(st, v, dt); }; renderer.__slw = 1; clearInterval(__slWrap); }, 200);\n';
  await route.fulfill({ response: r, body: (await r.text()) + extra });
});
const page = await ctx.newPage();
page.setDefaultTimeout(60000);
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));

const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };
const portrait = async (name) => { await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(400); await shot(name + '_port'); await page.setViewportSize({ width: 844, height: 390 }); await page.waitForTimeout(300); };
async function tap(name, { exact = false, timeout = 20000 } = {}) {
  const loc = page.getByRole('button', { name, exact }).filter({ visible: true }).first();
  try { await loc.waitFor({ state: 'visible', timeout }); }
  catch { const t = await page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.offsetParent).map((b) => b.textContent).join(' | ')); throw new Error(`button ${name} not found; visible: ${t}`); }
  await loc.click();
  await page.waitForTimeout(250);
}
const visible = async (name) => (await page.getByRole('button', { name }).filter({ visible: true }).count()) > 0;
const state = () => page.evaluate(async () => {
  const C = await import('./js/career/index.js');
  const c = C.load(1);
  if (!c) return null;
  const ev = c.event;
  const real = [];
  for (const s of [ev].filter(Boolean)) for (const m of s.matches) if (m.real) real.push({ id: m.id, stage: m.stage, setScores: m.setScores });
  return { mode: c.mode, season: c.season, week: c.week, phase: c.phase, event: ev ? { kind: ev.kind, ri: ev.ri, name: ev.name } : null, realLog: c.__realLog || [],
    realNow: real, champions: c.history.champions.length, user: c.userPlayerId, pair: c.league.players[c.userPlayerId]?.pairId || null,
    finals: c.calendar.find((s) => s.finals)?.status, matchesPlayed: c.league.players[c.userPlayerId]?.stats.season.matches };
});

async function clearModals() {
  for (let i = 0; i < 8; i++) {
    const m = page.locator('.cr-modal').last();
    if (!(await m.count())) return;
    if (!shots.event) { shots.event = true; await shot('sand_event_land'); }
    const okB = m.getByRole('button', { name: /^OK$/ });
    if (await okB.count()) { await okB.first().click(); await page.waitForTimeout(200); continue; }
    const choice = m.locator('button.cr-li');
    if (await choice.count()) { await choice.first().click(); await page.waitForTimeout(200); continue; }
    await m.click({ position: { x: 3, y: 3 } }); await page.waitForTimeout(200);
  }
}
const shots = { event: false };

// Play the current 3D match to the end: watch it live for a moment, then let bots play both sides fast.
async function finishMatch(label) {
  await page.waitForFunction(() => window.__sl?.game?.s?.state, null, { timeout: 30000 });
  await page.waitForTimeout(2500);
  // a few seconds of live play so the rally screenshot shows the ball in the air
  await page.waitForFunction(() => { const st = window.__sl.game?.s?.state; return st && st.phase === 'rally'; }, null, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(900);
  const info = await page.evaluate(() => { const st = window.__sl.game.s.state; return { beach: st.cfg.beach, venue: st.cfg.venue, wind: st.cfg.wind || null, points: st.cfg.points, bestOf: st.cfg.bestOf, humans: Object.keys(st.humans).length, lockPid: Object.keys(st.humans)[0], team0: st.teams[0].abbr }; });
  await shot(label + '_land');
  await page.evaluate(async () => {
    const { advance } = await import('./js/game/session.js');
    const g = window.__sl.game; g.s.ctl = {};
    g.paused = true;
    for (let i = 0; i < 40000 && g.s.state.phase !== 'over'; i++) advance(g.s, 0.25, () => ({}));
    g.paused = false;
  });
  if (info.venue === 'finals') { await page.waitForTimeout(1600); await shot(label + '_celebrate_land'); }
  await page.waitForFunction(() => !window.__sl.game, null, { timeout: 30000 });
  await page.waitForTimeout(400);
  return info;
}

// One press of the hub's main button; handles the moment screens. Returns a label of what happened.
async function hubStep() {
  if (await visible('⏩ Simulate')) { await tap('⏩ Simulate'); await tap('Continue ▶'); await clearModals(); return 'sim'; }
  for (const b of ['To the hub ▶', 'Walk out ▶', 'Season review ▶']) if (await visible(b)) { await tap(b); await clearModals(); return b; }
  let btn = page.locator('.cr-card .cr-acts .btn.big.primary').filter({ visible: true }).first();
  if (!(await btn.count())) return false;
  await btn.click(); await page.waitForTimeout(300);
  await clearModals();
  return 'primary';
}

console.log('\n=== SAND TOUR career ===');
await page.goto(URL);
await page.waitForFunction(() => window.__slBoot?.done, null, { timeout: 60000 });
// an old indoor save sits in slot 2: it must keep loading and show as an indoor career
await page.evaluate(async () => {
  const C = await import('./js/career/index.js');
  const c = C.newCareer({ role: 'coach', division: 'boys', seed: 9, coachName: 'Old Coach', teamId: C.previewTeams({ division: 'boys', seed: 9 })[0].teamId });
  C.save(c, 2);
});
await tap('Career', { exact: true });
await page.locator('.cr-slot').first().waitFor();
await page.locator('.cr-slot.empty').first().click();
await page.waitForTimeout(300);
await shot('sand_career_choice_land'); await portrait('sand_career_choice');
await page.locator('.cr-choice[data-mode="Sand tour"]').click();
await page.waitForTimeout(300);
await tap("Women's tour");
await tap('Quick · 1 set to 15');
await shot('sand_new_land');
await tap('Create your athlete ▶');
await page.locator('input.inp').first().fill('Rae Collins');
await tap('Blocker');
await page.locator('select.sb-select').selectOption('BRA');
await shot('sand_create_land'); await portrait('sand_create');
await tap('Turn pro ▶');
await page.getByRole('button', { name: 'Team up 🤝' }).first().waitFor();
await shot('sand_partner_pick_land'); await portrait('sand_partner_pick');
await page.getByRole('button', { name: 'Team up 🤝' }).first().click();
await page.waitForTimeout(300);
await shot('sand_welcome_land');
await tap('To the hub ▶');
let s = await state();
ok(s && s.mode === 'sand' && s.pair && s.phase === 'preseason', `sand career created and saved (${s?.phase}, pair ${s?.pair})`);
await shot('sand_hub_preseason_land'); await portrait('sand_hub_preseason');

// test-only boost so the pair reaches the Tour Finals: rewrite the saved ratings, then reload + Continue
ok(await page.evaluate(async () => {
  const C = await import('./js/career/index.js');
  const c = C.load(1);
  const me = c.league.players[c.userPlayerId];
  const pr = c.league.pairs[me.pairId];
  for (const id of [pr.a, pr.b]) { const p = c.league.players[id]; for (const k of Object.keys(p.ratings)) { p.ratings[k] = Math.max(p.ratings[k], 9.6); p.caps[k] = 10; } p.energy = 100; p.injury = null; }
  pr.chemistry = 90; pr.happy = 95;
  for (const st of c.calendar) if (!st.finals) { st.cond.wind = st.idx === 1 ? 2 : st.cond.wind; st.cond.dir = 1; }
  return C.save(c, 1).ok;
}), 'test boost applied to the saved pair');
await page.reload(); await page.waitForFunction(() => window.__slBoot?.done, null, { timeout: 60000 });
await tap('Career', { exact: true });
await page.locator('.cr-slot').first().waitFor();
const slotText = await page.locator('.cr-slots').textContent();
ok(/Sand tour/.test(slotText) && /Indoor · Coach/.test(slotText), 'slots show which career they hold (Sand tour / Indoor)');
await shot('sand_slots_land');
await tap(/^▶ Continue/);
ok(await page.locator('.cr-shell.sand').count() === 1, 'Continue opens the sand hub');

// first stop: travel, then a REAL 3D beach match
await tap(/^✈ Travel to/);
await clearModals();
s = await state();
ok(s.event && s.event.kind === 'stop', `entered stop 1 (${s.event?.name})`);
await shot('sand_hub_event_land');
await tap('▶ Play match');
await shot('sand_preview_land'); await portrait('sand_preview');
ok((await page.locator('.sb-notes div').count()) >= 1 && /drifts right/.test(await page.locator('.sb-notes').textContent()), 'match preview shows conditions and wind notes');
await tap('▶ Play');
const info = await finishMatch('sand_match');
ok(info.beach === true && info.venue === 'beach', `real match ran in the beach engine (venue ${info.venue})`);
ok(info.wind && info.wind.x > 0, `the stop's wind went into the 3D match (wind x ${info.wind?.x})`);
ok(info.points === 15 && info.bestOf === 1 && info.humans === 1, `career match length + position lock (${info.points} pts, bo${info.bestOf}, pid ${info.lockPid})`);
await shot('sand_result_land');
s = await state();
{ const sc = s.realNow[0]?.setScores?.[0] || [0, 0]; const hi = Math.max(...sc), lo = Math.min(...sc); ok(s.realNow.length === 1 && s.realNow[0].setScores.length === 1 && (hi === 15 ? lo <= 13 : hi > 15 && hi - lo === 2), 'real result recorded in the save, one set to 15 (' + JSON.stringify(s.realNow[0]?.setScores) + ')'); }
await tap('Continue ▶');
await clearModals();
await shot('sand_hub_round2_land');

// tabs, landscape + portrait
for (const [t, sub] of [['tour', 'draw'], ['tour', 'calendar'], ['partner', null], ['train', null], ['deals', null], ['rank', 'world'], ['rank', 'race']]) {
  await page.locator(`.cr-tab[data-tab="${t}"]`).click(); await page.waitForTimeout(250);
  if (sub) { await page.locator(`.cr-sub .sg[data-sub="${sub}"]`).click(); await page.waitForTimeout(250); }
  await shot(`sand_${t}${sub ? '_' + sub : ''}_land`);
  if (['draw', 'calendar', 'partner', 'world'].includes(sub || t)) await portrait(`sand_${t}${sub ? '_' + sub : ''}`);
}
// training + gear through the UI
await page.locator('.cr-tab[data-tab="train"]').click(); await page.waitForTimeout(200);
await page.locator('.cr-seg .sg[data-k="block"]').first().click(); await page.waitForTimeout(250);
await page.locator('.cr-seg .sg[data-k="partner"]').first().click(); await page.waitForTimeout(250);
const tr = await page.evaluate(async () => { const C = await import('./js/career/index.js'); return C.load(1).user.training; });
ok(tr.focus === 'block' && tr.workload === 'partner', `training plan saved (${tr.focus}, ${tr.workload})`);
await page.locator('.cr-tab[data-tab="home"]').click(); await page.waitForTimeout(200);

// reload mid-event and Continue
const before = await state();
await page.reload(); await page.waitForFunction(() => window.__slBoot?.done, null, { timeout: 60000 });
await tap('Career', { exact: true });
await tap(/^▶ Continue/);
const after = await state();
ok(after.week === before.week && after.event?.ri === before.event?.ri, `reload + Continue resumes mid-event (stop ${after.week}, round ${after.event?.ri})`);

// the rest of the tour through the hub (all simulated), up to the Tour Finals
let guard = 0, sawDraw = false, sawMedal = false;
while (guard++ < 260) {
  s = await state();
  if (s.phase === 'finals' || (s.event && s.event.kind === 'finals')) { await clearModals(); if (await visible('To the hub ▶')) { await tap('To the hub ▶'); await clearModals(); } break; }
  if (!sawMedal && await page.locator('.cr-trophy').count()) { sawMedal = true; await shot('sand_medal_land'); await portrait('sand_medal'); }
  if (!sawDraw && s.event && s.event.ri >= 4) { sawDraw = true; await page.locator('.cr-tab[data-tab="tour"]').click(); await page.locator('.cr-sub .sg[data-sub="draw"]').click(); await page.waitForTimeout(250); await page.evaluate(() => { const b = document.querySelector('.sb-bracket'); const m = document.querySelector('.cr-main'); if (b && m) m.scrollTop = Math.max(0, b.offsetTop - 40); }); await page.waitForTimeout(200); await shot('sand_bracket_land'); await portrait('sand_bracket'); await page.locator('.cr-tab[data-tab="home"]').click(); await page.waitForTimeout(200); }
  const r = await hubStep();
  if (!r) { console.log('  ! hub idle at', JSON.stringify(s)); break; }
}
s = await state();
ok(s.phase === 'finals', `the tour reached the Tour Finals (phase ${s.phase}, ${guard} hub steps)`);
await shot('sand_hub_finals_land');
await page.locator('.cr-tab[data-tab="rank"]').click(); await page.locator('.cr-sub .sg[data-sub="race"]').click(); await page.waitForTimeout(250);
await shot('sand_rank_race_end_land');
await page.locator('.cr-tab[data-tab="home"]').click(); await page.waitForTimeout(200);
// Finals: hype, pools simulated, the gold medal match in 3D
await hubStep();
if (await visible('Walk out ▶')) { await shot('sand_finals_hype_land'); await portrait('sand_finals_hype'); await tap('Walk out ▶'); }
s = await state();
ok(s.event && s.event.kind === 'finals', 'the pair qualified and the Tour Finals started');
let finalsReal = false;
guard = 0;
while (guard++ < 30) {
  s = await state();
  if (s.phase === 'offseason') break;
  if (await visible('🥇 Play for gold')) {
    await tap('🥇 Play for gold');
    await shot('sand_finals_preview_land');
    await tap('▶ Play');
    const fi = await finishMatch('sand_finals_match');
    ok(fi.venue === 'finals' && fi.beach, `gold medal match played in the Tour Finals stadium (venue ${fi.venue})`);
    finalsReal = true;
    await shot('sand_finals_result_land');
    await tap('Continue ▶');
    continue;
  }
  const r = await hubStep();
  if (!r) break;
}
s = await state();
ok(s.phase === 'offseason' && s.champions === 1, `the season championship happened (phase ${s.phase}, champions ${s.champions})`);
ok(finalsReal, 'the Finals gold medal match was played in 3D');
if (await visible('Season review ▶')) { await shot('sand_finals_over_land'); await portrait('sand_finals_over'); await tap('Season review ▶'); }
await page.waitForTimeout(300);
await shot('sand_season_review_land'); await portrait('sand_season_review');
await tap('Into the offseason ▶');
await page.waitForTimeout(300);
s = await state();
ok(s.season === 2 && s.phase === 'preseason', `season 2 started (season ${s.season}, ${s.phase})`);
await shot('sand_season2_land');
if (await visible('To the hub ▶')) await tap('To the hub ▶');
await clearModals();
await shot('sand_hub_season2_land');
// reload + Continue in season 2
await page.reload(); await page.waitForFunction(() => window.__slBoot?.done, null, { timeout: 60000 });
await tap('Career', { exact: true });
await tap(/^▶ Continue/);
const top = await page.locator('.cr-top .cr-tname span').textContent();
ok(/Season 2/.test(top), `reload + Continue resumes in season 2 (${top})`);
// the old indoor save still loads in slot 2
await page.locator('.cr-menu').click(); await tap('Career menu (slots)');
await page.locator('.cr-slot').nth(1).getByRole('button', { name: 'Load' }).click();
await page.waitForTimeout(500);
ok(await page.locator('.cr-shell:not(.sand)').count() === 1, 'the old indoor save in slot 2 still loads into the indoor hub');

const bad = errors.filter((e) => !/favicon|ERR_|net::/.test(e));
ok(bad.length === 0, `no console errors${bad.length ? ': ' + bad.slice(0, 3).join(' | ') : ''}`);
await browser.close();
srv.kill();
console.log(fails ? `\n${fails} check(s) failed` : '\nall checks passed');
process.exit(fails ? 1 : 0);
