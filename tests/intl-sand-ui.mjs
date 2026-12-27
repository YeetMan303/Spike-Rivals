// National-team BEACH event UI test ([intl]; playwright, headless Chromium; not a node:test file on purpose).
//   node tests/intl-sand-ui.mjs [--shots <dir>] [--port N] [--dsf 1|2]
// 1. a sand career early in season 2: the pair-ranking strip on the sand hub ("top 10 -> Summit Beach S4") and its page;
// 2. a sand career at the season-4 review with the user's pair placed #3 at the cut: the event card on the hub, the cut
//    card in the season review, the call-up moment, a REAL 3D national beach match (national kits, position lock, result
//    recorded), the rest of the event (medal matches played in 3D in the stadium dressing with the event's name on the
//    boards), the bracket, the medal ceremony, the medal in the career record, the offseason and season 5;
// 3. an indoor career at the Global Summit Games gold-medal match: the coliseum banners carry the event name.
// Screenshots (landscape 844x390 and portrait 390x844) go to --shots.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const SHOTS = arg('shots', '');
const DSF = +arg('dsf', 2);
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
});
await ctx.route('**/js/main.js*', async (route) => {
  const r = await route.fetch();
  const extra = '\nwindow.__sl = { get game() { return game; }, get careerUi() { return careerUi; } };\n' +
    'const __slWrap = setInterval(() => { if (!renderer || renderer.__slw) return; const r0 = renderer.render.bind(renderer); renderer.render = (st, v, dt) => { if (!game && document.querySelector(".cr-shell, .cr-moment, .ix-page")) return; return r0(st, v, dt); }; renderer.__slw = 1; clearInterval(__slWrap); }, 200);\n';
  await route.fulfill({ response: r, body: (await r.text()) + extra });
});
const page = await ctx.newPage();
page.setDefaultTimeout(60000);
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('response', (r) => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url()}`); });

const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };
const port = async (name) => { await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(450); await shot(name + '_port'); await page.setViewportSize({ width: 844, height: 390 }); await page.waitForTimeout(300); };
async function tap(name, { exact = false, timeout = 20000, within = null } = {}) {
  const loc = (within ? page.locator(within) : page).getByRole('button', { name, exact }).filter({ visible: true }).first();
  try { await loc.waitFor({ state: 'visible', timeout }); }
  catch { const t = await page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.offsetParent).map((b) => b.textContent).join(' | ')); throw new Error(`button ${name} not found; visible: ${t}`); }
  await loc.click();
  await page.waitForTimeout(300);
}
const visible = async (name, within = null) => (await (within ? page.locator(within) : page).getByRole('button', { name }).filter({ visible: true }).count()) > 0;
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
const saved = (slot = 1) => page.evaluate(async (n) => {
  const C = await import('./js/career/index.js');
  const c = C.load(n);
  const ev = c?.sandIntl?.event;
  return c ? { season: c.season, phase: c.phase, cut: c.sandIntl?.cut ? { status: c.sandIntl.cut.userStatus, rank: c.sandIntl.cut.userRank } : null,
    ev: ev ? { ri: ev.ri, done: ev.done, userKey: ev.userKey, real: ev.matches.filter((m) => m.real).length, teams: Object.keys(ev.teams).length } : null,
    medals: c.sandIntl?.medals || [], hist: c.sandIntl?.history?.length || 0, line: (c.history?.seasons || []).find((x) => x.season === 4) || null } : null;
}, slot);

/** Play the running 3D match: watch it live a moment (screenshot), then bots play both sides to the end. */
async function finishMatch(label, { celebrate = false } = {}) {
  await page.waitForFunction(() => window.__sl?.game?.s?.state, null, { timeout: 30000 });
  await page.waitForTimeout(2200);
  await page.waitForFunction(() => window.__sl.game?.s?.state?.phase === 'rally', null, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(900);
  const info = await page.evaluate(() => {
    const g = window.__sl.game, st = g.s.state;
    return { beach: !!st.cfg.beach, venue: st.cfg.venue, title: st.cfg.eventTitle || null, sub: st.cfg.eventSub || null, team0: st.teams[0].abbr, team1: st.teams[1].abbr,
      kit0: st.teams[0].colors.primary, kit1: st.teams[1].colors.primary, humans: (g.s.humans || []).map((h) => `${h.mode}:${h.pos || ''}`) };
  });
  await shot(label + '_land');
  await page.evaluate(async (cel) => {
    const { advance } = await import('./js/game/session.js');
    const g = window.__sl.game; g.s.ctl = {};
    g.paused = true;
    for (let i = 0; i < 40000 && g.s.state.phase !== 'over'; i++) advance(g.s, 0.25, () => ({}));
    if (!cel) for (let i = 0; i < 40 && g.s.state.phaseT <= 7; i++) advance(g.s, 0.25, () => ({}));
    g.paused = false;
  }, celebrate);
  if (celebrate) { await page.waitForTimeout(2600); await shot(label + '_celebrate_land'); await page.waitForTimeout(2200); await shot(label + '_celebrate2_land'); }
  await page.waitForFunction(() => !window.__sl.game, null, { timeout: 40000 });
  await page.waitForTimeout(400);
  return info;
}
const boot = async () => { await page.waitForFunction(() => window.__slBoot?.done, null, { timeout: 60000 }); };
async function continueCareer() {
  await page.reload(); await boot();
  await tap('Career', { exact: true });
  await tap(/^▶ Continue/);
}

try {
  await page.goto(URL);
  await boot();
  // ---------------------------------------------------------------- 1. the ranking strip early in the career
  const p1 = await page.evaluate(async () => {
    const C = await import('./js/career/index.js');
    const B = await import('./js/career/beach/index.js');
    const c = B.newSandCareer({ division: 'girls', seed: 6060, matchLength: 'bquick', player: { name: 'Rae Collins', role: 'defender', country: 'BRA' } });
    B.acceptStartOffer(c, B.getStartOffers(c)[0].id);
    for (let i = 0; i < 400 && !(c.season === 2 && c.week === 3 && !c.event); i++) B.advance(c);
    const r = C.save(c, 2);
    localStorage.setItem('spikeline.career.last', '2');
    return { ok: r.ok, season: c.season, week: c.week, strip: B.getHub(c).summit };
  });
  ok(p1.ok && p1.season === 2, `sand career prepared (season ${p1.season}, stop ${p1.week}, pair #${p1.strip?.rank})`);
  await continueCareer();
  await page.locator('.si-strip').waitFor();
  const stripText = await page.locator('.si-strip').innerText();
  ok(/Summit Beach/.test(stripText) && /S4/.test(stripText), `pair-ranking strip on the sand hub: "${stripText.replace(/\s+/g, ' ')}"`);
  await shot('sand_hub_strip_land'); await port('sand_hub_strip');
  await page.locator('.si-strip').click(); await page.waitForTimeout(300);
  await page.locator('.ix-page .ix-cutline').waitFor();
  ok(true, 'national-event page with the cut line');
  await shot('sand_summit_page_land'); await port('sand_summit_page');
  await tap('‹ Back');

  // ---------------------------------------------------------------- 2. the event, through the UI
  const p2 = await page.evaluate(async () => {
    const C = await import('./js/career/index.js');
    const B = await import('./js/career/beach/index.js');
    const SI = await import('./js/career/intlsand.js');
    const c = B.newSandCareer({ division: 'boys', seed: 7070, matchLength: 'bquick', player: { name: 'Kai Mendes', role: 'blocker', country: 'BRA' } });
    B.acceptStartOffer(c, B.getStartOffers(c)[0].id);
    for (let i = 0; i < 4000 && !(c.season === 4 && c.phase === 'offseason'); i++) B.advance(c);
    const me = c.league.players[c.userPlayerId];
    if (!me.pairId) return { ok: false, why: 'no pair' };
    const pr = c.league.pairs[me.pairId];
    for (const id of [pr.a, pr.b]) { const p = c.league.players[id]; p.injury = null; for (const k of Object.keys(p.ratings)) p.ratings[k] = Math.max(p.ratings[k], 9.7); }
    // place the pair at #3 of the world ranking (points set directly) and re-run the cut
    for (const id of [pr.a, pr.b]) { const p = c.league.players[id]; p.points = p.points.filter((x) => x.s !== c.season); }
    const others = B.getRankings(c, 'rank', 30).filter((r) => r.pairId !== pr.id);
    me.points.push({ s: c.season, w: 13, pts: Math.round((others[1].points + others[2].points) / 2) });
    c.sandIntl.cut = null;
    const cut = SI.sandCut(c);
    if (c.review) c.review.summit = B.getHub(c).summit.cut;
    const r = C.save(c, 1);
    localStorage.setItem('spikeline.career.last', '1');
    return { ok: r.ok, status: cut.userStatus, rank: cut.userRank, season: c.season, phase: c.phase };
  });
  ok(p2.ok && p2.status === 'picked', `season-4 review prepared, pair #${p2.rank} at the cut (${p2.status || p2.why})`);
  await continueCareer();
  await page.locator('.ix-phase').waitFor();
  ok(await visible(/To the Summit Beach/, '.ix-phase'), 'event card on the hub between the cut and the event');
  await shot('sand_cut_hub_land'); await port('sand_cut_hub');
  await tap('🏅 Season review', { within: '.ix-phase' });
  await page.locator('.si-review').waitFor();
  ok(/You're in/.test(await page.locator('.si-review').innerText()), 'cut card in the season review');
  await shot('sand_review_cut_land');
  await tap('Into the offseason ▶');
  await page.locator('.si-callup').waitFor();
  let s = await saved();
  ok(s.phase === 'summit-beach' && s.ev?.teams === 16 && s.ev.userKey, `call-up moment; the event opens with 16 pairs (${s.phase})`);
  await shot('sand_callup_land'); await port('sand_callup');
  await tap('To the Summit Beach ▶');
  await clearModals();
  await page.locator('.ix-phase').waitFor();
  await shot('sand_event_hub_land'); await port('sand_event_hub');
  await tap('▶ Play match', { within: '.ix-phase' });
  await shot('sand_intl_preview_land');
  await tap('▶ Play');
  const info = await finishMatch('sand_intl_match');
  ok(info.beach && info.venue === 'beach' && info.team0 === 'BRA' && info.kit0.toLowerCase() !== info.kit1.toLowerCase(), `3D beach match in national kits (${info.team0} ${info.kit0} vs ${info.team1} ${info.kit1})`);
  ok(info.humans.length === 1 && info.humans[0] === 'lock:OH', `position lock on your athlete (${info.humans})`);
  await shot('sand_intl_result_land');
  s = await saved();
  ok(s.ev.real === 1, 'real 3D result recorded in the event');
  await tap('Continue ▶');
  await clearModals();
  let medalInfo = null;
  for (let g = 0; g < 14; g++) {
    s = await saved();
    if (s.ev?.done || s.phase !== 'summit-beach') break;
    if (await visible(/Play for (gold|bronze)/, '.ix-phase')) {
      const gold = await visible(/Play for gold/, '.ix-phase');
      await tap(/Play for (gold|bronze)/, { within: '.ix-phase' }); await tap('▶ Play');
      medalInfo = await finishMatch(gold ? 'sand_intl_gold' : 'sand_intl_bronze', { celebrate: true });
      medalInfo.gold = gold;
      await shot('sand_intl_medal_result_land');
      await tap('Continue ▶');
    } else if (await visible('⏩ Simulate', '.ix-phase')) { await tap('⏩ Simulate', { within: '.ix-phase' }); await tap('Continue ▶'); }
    else if (await visible('⏩ Sim the round', '.ix-phase')) await tap('⏩ Sim the round');
    if (g === 2) { await tap('Pools & bracket ›'); await page.locator('.ix-bracket').waitFor(); await shot('sand_bracket_mid_land'); await tap('‹ Back'); }
    await clearModals();
  }
  s = await saved();
  ok(s.ev?.done, 'event finished');
  if (medalInfo) ok(medalInfo.venue === 'finals' && medalInfo.title === 'GLOBAL SUMMIT GAMES BEACH' && /MEDAL MATCH/.test(medalInfo.sub), `medal match in the stadium dressing with the event name (${medalInfo.title} / ${medalInfo.sub})`);
  else console.log('  - the pair did not reach a medal match this run');
  await page.locator('.si-ceremony').waitFor();
  ok(true, 'medal ceremony');
  await shot('sand_ceremony_land'); await port('sand_ceremony');
  await tap('Pools & bracket');
  await page.locator('.ix-bracket').waitFor();
  ok(await page.locator('.ix-m.gold').count() === 1 && await page.locator('.ix-m.bronze').count() === 1, 'bracket shows the gold and bronze matches');
  await shot('sand_bracket_land'); await port('sand_bracket');
  await tap('‹ Back');
  await page.locator('.ix-phase').waitFor();
  await shot('sand_event_done_land');
  await tap('Begin the offseason ▶');
  await tap('To the hub ▶');
  s = await saved();
  ok(s.season === 5 && s.phase === 'preseason' && s.hist === 1, `offseason ran, season 5 (${s.season} ${s.phase})`);
  console.log('  medals in the career record:', JSON.stringify(s.medals), 'season line:', s.line?.summit);
  ok(s.line?.summit, `season-4 line carries the event finish (${s.line?.summit})`);
  if (s.medals.length) ok(['gold', 'silver', 'bronze'].includes(s.medals[0].medal), `medal recorded (${s.medals[0].medal})`);
  await shot('sand_season5_hub_land');

  // ---------------------------------------------------------------- 3. the coliseum banners at the Global Summit Games gold-medal match
  const p3 = await page.evaluate(async () => {
    const C = await import('./js/career/index.js');
    const I = await import('./js/career/intl.js');
    const c = C.newCareer({ role: 'player', division: 'boys', seed: 4243, matchLength: 'quick', player: { name: 'Rae Collins', pos: 'OH', num: 9 }, country: 'BRA' });
    C.acceptOffer(c, C.getOffers(c)[0].id);
    for (let i = 0; i < 400 && !(c.season === 4 && c.phase === 'regular' && c.week === 22); i++) { C.advanceWeek(c); if (!c.userTeamId) { const o = C.getOffers(c); if (o.length) C.acceptOffer(c, o[0].id); } }
    const me = c.league.players[c.userPlayerId];
    for (const k of Object.keys(me.ratings)) me.ratings[k] = Math.min(10, me.ratings[k] + 3.4);
    me.injury = null; me.form = 0.9;
    for (let i = 0; i < 80 && c.phase !== 'offseason-intl'; i++) { C.advanceWeek(c); if (!c.userTeamId) { const o = C.getOffers(c); if (o.length) C.acceptOffer(c, o[0].id); } }
    const ev = c.intl.event;
    if (!ev || ev.userRole !== 'player') return { ok: false, why: 'not in the squad' };
    for (const id of ev.squads[ev.userNation]) { const p = ev.fill[id] || c.league.players[id]; for (const k of Object.keys(p.ratings)) p.ratings[k] = Math.max(p.ratings[k], 9.6); p.injury = null; }
    for (let i = 0; i < 10; i++) { const nx = C.intlNextMatch(c); if (nx && nx.stage === 'gold') break; if (nx) C.intlSimulateMatch(c, nx.id); C.advanceWeek(c); }
    const nx = C.intlNextMatch(c);
    const r = C.save(c, 3);
    localStorage.setItem('spikeline.career.last', '3');
    return { ok: r.ok && !!nx && nx.stage === 'gold', stage: nx?.stage, venue: nx?.venue };
  });
  ok(p3.ok, `indoor career at the Summit Games gold-medal match (${p3.stage || p3.why}, ${p3.venue})`);
  if (p3.ok) {
    await continueCareer();
    await tap('🥇 Play for gold');
    await tap('▶ Play');
    const ci = await finishMatch('coliseum_summit_gold', { celebrate: true });
    ok(ci.venue === 'coliseum' && ci.title === 'GLOBAL SUMMIT GAMES' && ci.sub === 'GOLD MEDAL MATCH', `coliseum banners carry the event name (${ci.title} / ${ci.sub})`);
    await tap('Continue ▶');
  }
} catch (e) {
  fails++;
  console.log('  ✗ ' + (e && e.stack || e));
  await shot('error_state');
}
const errs = errors.filter((e) => !/favicon|WebGL|GPU stall|swiftshader/i.test(e));
ok(errs.length === 0, 'no console errors' + (errs.length ? ': ' + errs.slice(0, 5).join(' | ') : ''));
await browser.close();
srv.kill();
console.log(fails ? `\n${fails} check(s) failed` : '\nall sand national-event UI checks passed');
process.exit(fails ? 1 : 0);
