// Spikeline Volleyball: the app. Menus, the game loop, play vs bots and online play.
import { createRenderer } from './render/renderer.js';
import { allTeams, getTeam, teamOverall, PRESET_TEAMS, validateTeam, teamDivision } from './data/teams.js';
import { openTeamBuilder, drawJersey } from './ui/teambuilder.js';
import { createSession, advance, POSITIONS, setLag, removeHuman } from './game/session.js';
import { timingFor, landingSpot, aimPoint, middleAttack, canDive } from './sim/match.js';
import { secondBallInfo } from './sim/match.js'; // [dump]
import { toLocal, netHeight } from './sim/core.js';
import { createControls } from './game/controls.js';
import { createHud, canFullscreen } from './game/hud.js'; // [mobile] canFullscreen
import { createPlaysUi } from './game/plays-ui.js';
import { PLAYS, isPlayId, setPlay } from './sim/match.js';
import { unlockAudio, playEvents, sfx } from './game/audio.js';
// [audio] music engine + Music & sound settings (js/game/music.js, js/game/audio-settings.js)
import { AUDIO_DEFAULTS, applyAudioSettings, audioFrame } from './game/music.js';
import { audioSettings } from './game/audio-settings.js';
import { wordmark } from './ui/brand.js'; // [ui] title wordmark; the game's name lives in index.html (GAME_NAME)
import {
  getRoom, makeCode, cleanCode, roomName, cleanName, encodeSnap, createMirror, applySnap, extrapolate,
  makeInputSender, makeInputReader, packTeam, unpackTeam, SNAP_EVENTS,
} from './net/net.js';

// ---------------------------------------------------------------- settings
const LS = 'spikeline.settings.v1';
const DEF = { sound: true, quality: 'auto', assist: false, guide: false, name: '', myTeam: PRESET_TEAMS[0].id, oppTeam: PRESET_TEAMS[1].id, mode: 'team', pos: 'OH', length: 'quick', diff: 'easy' };
Object.assign(DEF, AUDIO_DEFAULTS); // [audio] music on/off, volumes, Built-in vs My songs
DEF.serveType = 'float'; // [jumpserve] remembered Float / Jump serve choice
let S = { ...DEF };
try { S = { ...DEF, ...(JSON.parse(localStorage.getItem(LS) || '{}') || {}) }; } catch { /* storage blocked */ }
delete S.autoMove; // v1 setting replaced by assist (off by default)
S.division = teamDivision(S.division);
const DIVISIONS = ['boys', 'girls'].map((key) => [key, (key === 'boys' ? 'Boys' : 'Girls') + ' · ' + netHeight(key) + ' m net']);
function teamFor(id, division, side) {
  const team = getTeam(id);
  return team?.division === division ? team : allTeams(division)[side];
}
function syncTeams() {
  S.myTeam = teamFor(S.myTeam, S.division, 0).id;
  S.oppTeam = teamFor(S.oppTeam, S.division, 1).id;
}
const save = () => { try { localStorage.setItem(LS, JSON.stringify(S)); } catch { /* ignore */ } };
applyAudioSettings(S); // [audio]

const LENGTHS = {
  quick: { label: 'Quick (1 set to 15)', cfg: { bestOf: 1, points: 15, lastPoints: 15 } },
  set25: { label: '1 set to 25', cfg: { bestOf: 1, points: 25, lastPoints: 25 } },
  bo3: { label: 'Best of 3', cfg: { bestOf: 3, points: 25, lastPoints: 15 } },
};
const DIFFS = { easy: 'Easy', normal: 'Normal', pro: 'Pro' };
const POSNAME = { S: 'Setter', OH: 'Outside hitter', MB: 'Middle blocker', OPP: 'Opposite', L: 'Libero (passer)' };
const PRESETS = {
  setters: { name: 'Setter vs Setter', pos: ['S', 'S'] },
  hitters: { name: 'Hitter vs Hitter', pos: ['OH', 'OH'] },
  passers: { name: 'Passer vs Passer', pos: ['L', 'L'] },
  mixed: { name: 'Mixed positions', pos: ['OH', 'S', 'L', 'OPP', 'MB', 'OH'] },
  teams: { name: 'Full team vs Full team', pos: null },
};

// ---------- beach 2v2 (cfg.beach): lengths, presets and the pair's names
// Lengths and presets carry beach: true and live in the same tables, so lobby presence keys stay short.
Object.assign(LENGTHS, {
  bquick: { label: 'Quick (1 set to 15)', cfg: { bestOf: 1, points: 15, lastPoints: 15 }, beach: true },
  b21: { label: '1 set to 21', cfg: { bestOf: 1, points: 21, lastPoints: 21 }, beach: true },
  bbo3: { label: 'Best of 3 (21, 21, 15)', cfg: { bestOf: 3, points: 21, lastPoints: 15 }, beach: true },
});
Object.assign(PRESETS, {
  beach1: { name: 'Beach 1v1 (you and a bot each)', pos: ['OH', 'OH'], beach: true },
  beach2: { name: 'Beach 2v2 (two humans a side)', pos: ['S', 'S', 'OH', 'OH'], beach: true },
  beachteam: { name: 'Beach: full pair vs full pair', pos: null, beach: true },
});
for (const k of ['setters', 'hitters', 'passers', 'mixed']) if (PRESETS[k]) PRESETS[k].beach = false;
const MODES = [['indoor', 'Indoor 6v6'], ['beach', 'Beach 2v2']];
const COURTS = [['reg', 'Regulation (9 x 18 m)'], ['big', 'Big (10.8 x 21.6 m)']];
const courtHint = 'Big court: 20% more floor to cover, net play stays the same.';
const BEACH_POS = [['S', 'Player 1'], ['OH', 'Player 2']];
const beachPos = (k) => (k === 'S' ? 'S' : 'OH');          // any other position plays as player 2
const posLabel = (k, beach) => (beach ? (beachPos(k) === 'S' ? 'Player 1' : 'Player 2') : (POSNAME[k] || 'Player'));
const lengthsFor = (beach) => Object.entries(LENGTHS).filter(([, v]) => !!v.beach === !!beach);
const lengthKey = (key, beach) => (LENGTHS[key] && !!LENGTHS[key].beach === !!beach ? key : (beach ? 'bquick' : 'quick'));

// ---------------------------------------------------------------- DOM
const app = document.getElementById('app');
const canvas = document.getElementById('view');
const ui = document.createElement('div'); ui.className = 'ui'; app.appendChild(ui);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const btn = (text, cls, fn) => { const b = el('button', `btn ${cls || ''}`, text); b.type = 'button'; b.addEventListener('click', (e) => { unlockAudio(); sfx.click(); fn?.(e); }); return b; };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let renderer = null, renderFail = '';
try {
  const lowEnd = autoQuality() === 'low'; // [mobile] weak phones start on Low; others use the renderer's auto (high, steps down if slow)
  renderer = createRenderer(canvas, { quality: S.quality === 'auto' && lowEnd ? 'low' : S.quality, lowEnd });
  renderer.resize();
} catch (e) { renderFail = String(e && e.message || e); window.__slBoot?.fail?.('webgl', renderFail); } // [mobile] boot error screen

// ---------------------------------------------------------------- [mobile] phone support (branches/mobile)
// Auto graphics tier: weak phones start on Low (GPU name from the boot check in index.html, memory, cores, small screens).
function autoQuality() {
  try {
    const gpu = String(window.__slBoot?.gpu?.renderer || '');
    const maxTex = window.__slBoot?.gpu?.maxTex || 0;
    const mem = navigator.deviceMemory || 8, cores = navigator.hardwareConcurrency || 4;
    const weakGpu = /Mali-(T|G[1-6]\d\b|G7[0-6]\b)|Adreno \(TM\) ([1-5]\d\d|6[01]\d)\b|PowerVR|SwiftShader|llvmpipe|softpipe|Software/i.test(gpu);
    if (weakGpu || mem <= 4 || cores <= 4 || (maxTex && maxTex < 8192)) return 'low';
    if (Math.min(screen.width, screen.height) < 400) return 'low';
  } catch { /* fall through */ }
  return 'high';
}
// Auto graphics, after start: if the frame rate stays under ~40 fps for two 3-second windows, drop to Low (once).
const perf = { t: 0, n: 0, bad: 0, warm: 2, done: false };
function perfWatch(dt) {
  if (perf.done || S.quality !== 'auto' || !renderer || document.hidden || renderer.getQuality?.() !== 'high') return;
  if (perf.warm > 0) { perf.warm -= dt; return; }        // skip shader compiles at start
  perf.t += dt; perf.n++;
  if (perf.t < 3) return;
  const fps = perf.n / perf.t; perf.t = 0; perf.n = 0;
  perf.bad = fps < 40 ? perf.bad + 1 : 0;
  if (perf.bad >= 2) {
    perf.done = true;
    try { renderer.setQuality('low'); toast('Graphics set to Low for smoother play (change it in Settings).'); } catch { /* ignore */ }
  }
}
// Leaving the app or tab pauses a local match (online matches keep going: the host runs them).
document.addEventListener('visibilitychange', () => {
  perf.warm = 2; perf.t = 0; perf.n = 0;
  if (document.hidden && game?.kind === 'local' && !game.overShown && !screenEl) openPause();
});
// Android back button / back swipe during a match opens the pause menu instead of leaving the page.
// One history entry is added per match; the next back after that leaves as normal.
let backGuard = false;
function guardBack() {
  if (backGuard || !matchMedia?.('(pointer: coarse)').matches) return;
  try { history.pushState({ spikeline: 1 }, ''); backGuard = true; } catch { /* sandboxed frame: no history */ }
}
window.addEventListener('popstate', () => {
  if (!backGuard) return;
  backGuard = false;
  if (game && !game.overShown) { if (!screenEl) openPause(); guardBack(); }
});
// ---------------------------------------------------------------- [/mobile]
const onResize = () => { try { renderer?.resize(); } catch { /* ignore */ } checkPortrait(); };
window.addEventListener('resize', onResize);
window.addEventListener('orientationchange', () => setTimeout(onResize, 250));

const hud = createHud(app, { onPause: () => openPause(), onFullscreen: () => toggleFullscreen() });
const controls = createControls(app, { onPause: () => openPause() });
hud.show(false); controls.show(false);
const playsUi = createPlaysUi(app, { onOpen: () => playsPause(true), onClose: () => playsPause(false), onPlay: (id) => pickPlay(id) });
playsUi.show(false);

// portrait hint
const rot = el('div', 'rotate'); rot.innerHTML = '<div class="rot-ph"></div><div>Turn your phone sideways to play</div><small>If it will not turn, switch off rotation lock.<br>Tap to play upright anyway.</small>'; // [mobile] wording
rot.addEventListener('click', () => { rot.dataset.dismiss = '1'; rot.style.display = 'none'; });
app.appendChild(rot);
function checkPortrait() {
  let careerMenus = false; // [career] career menus have a portrait layout: no turn hint there
  try { careerMenus = !game && screenEl?.dataset?.career === '1'; } catch { /* first call runs before the screen state exists */ }
  rot.style.display = (innerHeight > innerWidth * 1.1 && !rot.dataset.dismiss && !careerMenus) ? 'flex' : 'none';
}
checkPortrait();

function toggleFullscreen() {
  unlockAudio();
  const d = document, r = d.documentElement;
  try {
    if (d.fullscreenElement || d.webkitFullscreenElement) { (d.exitFullscreen || d.webkitExitFullscreen)?.call(d); return; }
    const p = (r.requestFullscreen || r.webkitRequestFullscreen)?.call(r, { navigationUI: 'hide' });
    Promise.resolve(p).then(() => { try { screen.orientation?.lock?.('landscape').catch(() => {}); } catch { /* ignore */ } })
      .catch(() => toast('Full screen is blocked here. On iPhone, use Share > Add to Home Screen.'));
    if (!p && !r.requestFullscreen && !r.webkitRequestFullscreen) toast('Full screen is not available in this browser.');
  } catch { toast('Full screen is blocked here.'); }
}

let toastT = 0;
const toastEl = el('div', 'toast'); app.appendChild(toastEl);
function toast(t, sec = 3) { toastEl.textContent = t; toastEl.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove('on'), sec * 1000); }

// ---------------------------------------------------------------- screens
let screenEl = null;
function show(node) { screenEl?.remove(); screenEl = node; if (node) ui.appendChild(node); }
function panel(title, back) {
  const p = el('div', 'screen');
  const card = el('div', 'card'); p.appendChild(card);
  const head = el('div', 'head');
  if (back) head.appendChild(btn('‹ Back', 'ghost small', back));
  head.appendChild(el('h2', '', title));
  card.appendChild(head);
  const body = el('div', 'body'); card.appendChild(body);
  return { p, card, body };
}
function row(label, ...kids) { const r = el('div', 'row'); r.appendChild(el('div', 'lbl', label)); const c = el('div', 'ctl'); kids.forEach((k) => c.appendChild(k)); r.appendChild(c); return r; }
function seg(options, value, onPick) {
  const w = el('div', 'seg');
  for (const [k, label] of options) {
    const b = el('button', `sg${k === value ? ' on' : ''}`, label); b.type = 'button';
    b.addEventListener('click', () => { sfx.click(); w.querySelectorAll('.sg').forEach((x) => x.classList.remove('on')); b.classList.add('on'); onPick(k); });
    w.appendChild(b);
  }
  return w;
}
function teamPicker(getId, setId, division, label = '') {
  const list = allTeams(division);
  const w = el('div', 'tpick');
  const cv = document.createElement('canvas'); cv.width = 120; cv.height = 120;
  const info = el('div', 'tinfo');
  const prev = btn('◀', 'arrow'), next = btn('▶', 'arrow');
  function draw() {
    let i = list.findIndex((t) => t.id === getId()); if (i < 0) i = 0;
    const t = list[i];
    const ctx = cv.getContext('2d'); ctx.clearRect(0, 0, 120, 120);
    try { drawJersey(ctx, t, { x: 6, y: 4, w: 108, h: 112, number: t.roster[1]?.num ?? 7 }); } catch { /* ignore */ }
    info.replaceChildren(el('b', '', t.name), el('span', '', `${label}${t.abbr} · Overall ${teamOverall(t)}`));
  }
  const step = (d) => { let i = list.findIndex((t) => t.id === getId()); i = (Math.max(0, i) + d + list.length) % list.length; setId(list[i].id); draw(); };
  prev.addEventListener('click', () => step(-1)); next.addEventListener('click', () => step(1));
  w.append(prev, cv, info, next); draw();
  w.redraw = draw;
  return w;
}

// ---------- home
function home() {
  leaveOnline();
  endGame();
  const p = el('div', 'screen home');
  const box = el('div', 'homebox');
  box.appendChild(wordmark('wm-title')); // [ui]
  const b = el('div', 'homebtns pair'); // [career] 'pair': Play vs Bots and Career share the top row
  b.append(
    btn('Play vs Bots', 'big primary', () => quickSetup()),
    btn('Career', 'big career', () => careerMenu()), // [career]
    btn('Online Multiplayer', 'big blue', () => onlineMenu()),
    btn('Team Builder', 'big green', () => teamBuilder(home)),
    btn('How to Play', 'big', () => howTo(home)),
    btn('Settings', 'big', () => settings(home)),
  );
  box.appendChild(b);
  if (canFullscreen()) box.appendChild(btn('⛶ Full screen', 'ghost small', toggleFullscreen)); // [mobile] hidden where unavailable
  if (renderFail) box.appendChild(el('p', 'warn', '3D graphics could not start on this device: ' + renderFail));
  p.appendChild(box);
  show(p);
}

// ---------- play vs bots
function quickSetup() {
  const { p, body } = panel('Play vs Bots', home);
  syncTeams();
  body.appendChild(row('Division', seg(DIVISIONS, S.division, (k) => {
    S.division = k; syncTeams(); save(); quickSetup();
  })));
  body.appendChild(row('Your team', teamPicker(() => S.myTeam, (id) => { S.myTeam = id; save(); }, S.division)));
  body.appendChild(row('Opponent', teamPicker(() => S.oppTeam, (id) => { S.oppTeam = id; save(); }, S.division)));
  body.appendChild(row('Mode', seg(MODES, S.beach ? 'beach' : 'indoor', (k) => { S.beach = k === 'beach'; S.length = lengthKey(S.length, S.beach); save(); quickSetup(); })));
  const posRow = S.beach ? row('Player', seg(BEACH_POS, beachPos(S.bpos), (k) => { S.bpos = k; save(); }))
    : row('Position', seg(POSITIONS.map((x) => [x.key, x.name]), S.pos, (k) => { S.pos = k; save(); }));
  body.appendChild(row('You control', seg([['team', 'Full team (switch players)'], ['lock', 'One player (position lock)']], S.mode, (k) => { S.mode = k; save(); posRow.style.display = k === 'lock' ? '' : 'none'; })));
  body.appendChild(posRow); posRow.style.display = S.mode === 'lock' ? '' : 'none';
  S.length = lengthKey(S.length, S.beach);
  body.appendChild(row('Match', seg(lengthsFor(S.beach).map(([k, v]) => [k, v.label]), S.length, (k) => { S.length = k; save(); })));
  body.appendChild(row('Bots', seg(Object.entries(DIFFS), S.diff, (k) => { S.diff = k; save(); })));
  if (!S.beach) body.appendChild(playRow()); // beach has no set plays: the stick picks left, middle or right
  const go = btn('Start match', 'big primary', () => startLocal());
  body.appendChild(el('div', 'actions')).appendChild(go);
  show(p);
}

function startLocal() {
  const t0 = teamFor(S.myTeam, S.division, 0);
  let t1 = teamFor(S.oppTeam, S.division, 1);
  if (t1.id === t0.id) t1 = allTeams(S.division).find((t) => t.id !== t0.id);
  const cfg = { ...LENGTHS[lengthKey(S.length, S.beach)].cfg, difficulty: S.diff, autoMove: S.assist, beach: !!S.beach, bigCourt: false }; // regulation court only (Corbin's pick); the big-court code stays for later
  if (!S.beach) cfg.play0 = isPlayId(S.play) ? S.play : 'base';
  const s = createSession({ teams: [t0, t1], cfg, humans: [{ hid: 'me', name: 'You', team: 0, mode: S.mode, pos: S.beach ? beachPos(S.bpos) : S.pos }] });
  beginGame({ kind: 'local', s, myHid: 'me', myTeam: 0, mode: S.mode });
}

// ---------- team builder
function teamBuilder(back) {
  const holder = el('div', 'tbholder'); show(holder);
  openTeamBuilder(holder, { onClose: () => back() });
}

// ---------- how to play
function howTo(back) {
  const { p, body } = panel('How to Play', back);
  const t = el('div', 'howto');
  t.innerHTML = `
  <p><b>Move</b> with the stick on the left side of the screen (or WASD / arrows). With auto-move on, your player runs to the right spot when you let go.</p>
  <p><b>Serve</b> · Move left or right behind the end line. Tap <b>SERVE</b> to toss, aim with the stick, then tap <b>HIT</b> when the ring closes.</p>
  <p><b>Jump serve</b> · Before the toss, tap the <b>FLOAT | JUMP</b> chip (or V) to pick your serve; it stays picked. A jump serve starts deeper: tap <b>SERVE</b> to toss high, your server runs in and jumps, and you tap <b>HIT</b> as the ring closes at the top of the jump. The window is tighter than a float: perfect is a fast, dipping topspin ball that is hard to pass, late goes into the net, early goes long, and a sloppy swing just floats. Take off behind the line; landing inside is fine.</p>
  <p><b>Pass / dig:</b> a ring closes around the ball as it drops toward you. Tap <b>PASS</b> when it closes (it lights up). Perfect timing gives your setter a perfect ball.</p>
  <p><b>Dive</b> · For a ball out of reach, tap <b>DIVE</b> just before it drops. Push the stick toward the ball or leave it centered to dive toward its path. Your player digs on contact and takes a moment to get up.</p>
  <p><b>Set:</b> push the stick to call the set, then tap <b>SET</b> when the ring closes. Left = outside, Up = quick to the middle, Right = right side, Down = back-row pipe. No direction lets the setter pick.</p>
  <p><b>Spike</b> · Aim the red target with the left stick. Push up for depth or pull down for a tip. Tap <b>SPIKE</b> to lock in your aim. On the wings and in beach mode, tap <b>JUMP</b> as the set rises.</p>
  <p><b>Plays:</b> pick your team's play before the match, and between points with the <b>Play ▾</b> button at the top. Each play gives your hitters a route: 4, Hut and Go on the left; 1, Back 1, 3 (Shoot), Slide and 2 in the middle; 5 and Red on the right; Pipe and D from the back row. The route shows at the bottom of the screen.</p>
  <p><b>Indoor setting</b> · Time slows as the pass comes down. Tap a hitter or use the stick, then tap <b>SET</b> when the ring closes. Beach runs at full speed.</p>
  <p><b>Middle attacks</b> · On a 1, Back 1, Shoot, Slide or 2, your hitter jumps automatically. Aim and tap <b>SPIKE</b> as the ring closes for the hardest, most accurate swing.</p>
  <!-- [dump] --><p><b>Setter dump and setter attack</b> · When you set from the front row, the jump button reads <b>DUMP</b> as the pass comes down. Tap it to go up as if to set, then, as the ring closes, tap <b>TIP</b> to dump it over (stick centered finds the open spot; down = just over the net, up = pushed deep) or <b>SPIKE</b> to swing at it (aim like a spike). A back-row setter can't (it would be a back-row attack): the button shows <b>BACK ROW</b>. Use it as a surprise: blockers read a setter who does it every time. On the beach it's a knuckle <b>POKE</b> on two.</p>
  <p><b>Block:</b> when the other team attacks, tap <b>BLOCK</b> as their hitter jumps. Move first so you are in front of them.</p>
  <p><b>Full team:</b> you jump to whoever should play the ball next. <b>SWITCH</b> moves you to another player, <b>LOCK</b> keeps you on the player you are on.</p>
  <p><b>Beach 2v2:</b> two players a side on a smaller sand court. Whoever doesn't pass sets, and the passer attacks. Setting: stick left or right picks the side, up for the middle; no direction sets the side your partner passed from. The block counts as a touch, and partners take turns serving.</p>
  <p><b>Online:</b> one person hosts and shares the 4-letter code. Each player picks a side and either full team or one position. Bots fill every other spot.</p>
  <p class="dim">Keyboard · Space = action, K = jump (dump, tip), F = dive, Q = switch, L = lock, V = float / jump serve, P = pause.<!-- [dump] --></p>`;
  body.appendChild(t);
  show(p);
}

// ---------- settings
function settings(back) {
  const { p, body } = panel('Settings', back);
  body.appendChild(row('Sound', seg([['on', 'On'], ['off', 'Off']], S.sound ? 'on' : 'off', (k) => {
    S.sound = k === 'on';
    applyAudioSettings(S);
    save();
  })));
  body.appendChild(row('Graphics', seg([['auto', 'Auto'], ['high', 'High'], ['medium', 'Medium'], ['low', 'Low (faster)']], S.quality, (k) => { S.quality = k; save(); try { renderer?.setQuality(k === 'auto' && autoQuality() === 'low' ? 'low' : k); } catch { /* ignore */ } })));
  body.appendChild(row('Landing spot ring', seg([['off', 'Off (read the ball)'], ['on', 'Show']], S.guide ? 'on' : 'off', (k) => { S.guide = k === 'on'; save(); })));
  body.appendChild(row('Move assist', seg([['off', 'Off'], ['on', 'On (easier)']], S.assist ? 'on' : 'off', (k) => { S.assist = k === 'on'; save(); if (game?.kind === 'local') game.s.state.cfg.autoMove = S.assist; })));
  if (canFullscreen()) body.appendChild(row('Full screen', btn('Toggle full screen', '', toggleFullscreen))); // [mobile]
  body.appendChild(audioSettings(S, save, { row, seg, el, btn })); // [audio] Music & sound section
  show(p);
}

// ---------------------------------------------------------------- the game
let game = null;   // { kind: 'local'|'host'|'guest', s?, mirror?, myHid, myTeam, mode, paused, overT, ... }
let demo = null;
let camShake = 0;

function beginGame(g) {
  game = { paused: false, overShown: false, ...g };
  const st = stateOf();
  try { renderer?.setVenue?.(st.cfg?.beach ? 'beach' : st.cfg?.venue === 'coliseum' ? 'coliseum' : 'indoor'); renderer?.setTeams(st.teams); } catch { /* ignore */ } // [career] coliseum venue for the final (indoor if the renderer has none)
  controls.setDirLabels?.(st.cfg?.beach ? { u: 'MIDDLE', d: '', l: 'LEFT', r: 'RIGHT' } : null);
  hud.setTeams(st.teams);
  hud.show(true); controls.show(true);
  controls.setTeamMode(g.mode === 'team');
  controls.setLocked(false);
  playsUi.reset(); playsUi.show(!st.cfg?.beach);
  show(null);
  hud.flash(`${st.teams[0].abbr} vs ${st.teams[1].abbr}`, 'gold', g.career?.banner || (g.kind !== 'local' ? 'Online match' : canFullscreen() ? 'Tap the ⛶ button for full screen' : ''), 2); // [mobile] [career] banner
  guardBack(); // [mobile]
  demo = null;
}
function endGame() {
  game = null;
  hud.show(false); controls.show(false);
  playsUi.show(false);
}
const stateOf = () => (game ? (game.kind === 'guest' ? game.mirror.st : game.s.state) : demo?.state);
const myPidOf = () => {
  if (!game) return -1;
  const st = stateOf();
  for (const [pid, h] of Object.entries(st.humans)) if (h.hid === game.myHid) return +pid;
  return -1;
};

function openPause() {
  if (!game || game.overShown) return;
  playsUi.close();
  if (game.kind === 'local') game.paused = true;
  const { p, body } = panel(game.kind === 'local' ? 'Paused' : 'Menu (the match keeps going)');
  const a = el('div', 'stack');
  a.append(
    btn('Resume', 'big primary', () => { if (game) game.paused = false; show(null); }),
    btn('How to play', 'big', () => howTo(() => openPause())),
    btn('Settings', 'big', () => settings(() => openPause())),
    game.career ? btn('Leave match', 'big red', () => careerQuit()) // [career] simulate the rest or forfeit
      : btn(game.kind === 'local' ? 'Quit to menu' : 'Leave match', 'big red', () => home()),
  );
  if (game.kind === 'local' && !game.career) a.insertBefore(btn('Restart', 'big', () => startLocal()), a.children[1]); // [career] no restarts in career
  body.appendChild(a);
  show(p);
}

function showOver() {
  if (!game) return;
  game.overShown = true;
  const st = stateOf();
  if (game.career) { careerOver(st); return; } // [career] the career screens show the result
  const w = st.winner;
  const mine = w === game.myTeam;
  const { p, body } = panel(mine ? 'You win!' : `${st.teams[w]?.name || 'They'} win`);
  const sets = (st.setScores || []).map((s) => `${s[0]}-${s[1]}`).join(', ');
  body.appendChild(el('p', 'big-score', `${st.teams[0].abbr} ${st.sets[0]} - ${st.sets[1]} ${st.teams[1].abbr}`));
  if (sets) body.appendChild(el('p', 'dim center', `Sets: ${sets}`));
  const tbl = el('table', 'stats');
  const hr = el('tr'); ['', st.teams[0].abbr, st.teams[1].abbr].forEach((x) => hr.appendChild(el('th', '', x))); tbl.appendChild(hr);
  for (const [k, n] of [['kills', 'Kills'], ['aces', 'Aces'], ['blocks', 'Blocks'], ['digs', 'Digs'], ['errors', 'Errors']]) {
    const r = el('tr'); r.appendChild(el('td', '', n));
    for (let t = 0; t < 2; t++) r.appendChild(el('td', '', String(st.stats?.[t]?.[k] ?? 0)));
    tbl.appendChild(r);
  }
  body.appendChild(tbl);
  const a = el('div', 'actions');
  if (game.kind === 'local') a.appendChild(btn('Play again', 'big primary', () => startLocal()));
  if (game.kind === 'host') a.appendChild(btn('Back to lobby', 'big primary', () => hostBackToLobby()));
  if (game.kind === 'guest') a.appendChild(el('p', 'dim', 'Waiting for the host to start the next game…'));
  a.appendChild(btn('Main menu', 'big', () => home()));
  body.appendChild(a);
  show(p);
}

function onEvents(evs, st, myPid) {
  if (!evs.length) return;
  playEvents(evs, game ? game.myTeam : 0, [myPid]);
  if (!game) return;
  for (const e of evs) {
    if (e.type === 'timing' && e.pid === myPid) hud.callout(e.label, e.q > 0.85 ? 'good' : e.q > 0.5 ? 'info' : 'bad', 0.8);
    else if (e.type === 'point') {
      const mine = e.team === game.myTeam;
      hud.flash(mine ? 'POINT' : 'THEIR POINT', mine ? 'good' : 'bad', e.reason || '', 1.6);
      if (/Kill|Stuff|Ace/.test(e.reason || '')) camShake = Math.max(camShake, 0.5);
    } else if (e.type === 'set') hud.flash(`${st.teams[e.team]?.abbr} take the set`, 'gold', `${e.score?.[0]}-${e.score?.[1]}`, 3);
    else if (e.type === 'match') hud.flash(e.team === game.myTeam ? 'YOU WIN!' : 'MATCH OVER', e.team === game.myTeam ? 'good' : 'bad', '', 3);
    else if (e.type === 'msg') hud.callout(String(e.text || ''), e.tone);
    else if (e.type === 'callout' && e.pid === myPid) hud.callout(String(e.text || ''), 'good');
    else if (e.type === 'hit' && (e.kind === 'spike' || e.kind === 'block') && (e.power ?? 0) > 0.7) camShake = Math.max(camShake, 0.35);
    else if (e.type === 'hit' && e.kind === 'serve' && e.jump && (e.power ?? 0) > 0.85) camShake = Math.max(camShake, 0.2); // [jumpserve]
  }
}

// What the HUD shows for my player this frame.
// [nametag] the name tag: last name only, cut short, so it stays small
let tagPid = -1, tagSince = 0;
function shortName(n) { const t = String(n ?? '').trim().split(/\s+/); const last = t.length > 1 ? t[t.length - 1] : (t[0] || ''); return last.length > 11 ? `${last.slice(0, 10)}…` : last; }
function hudInfo(st, pid) {
  const info = { ring: null, tag: null, hint: '', net: game?.netLine || '' };
  if (pid < 0 || !renderer) return { info, labels: { action: 'ACTION', jump: 'JUMP' } };
  const p = st.players[pid];
  const b = st.ball;
  const tm = timingFor(st, pid);
  const n = st.rally.next;
  const mineNext = n && n.pid === pid;
  const set = st.rally.set;
  const myAttack = set && set.team === p.team && set.hitter === pid;
  const autoJump = !!middleAttack(st, pid);
  const oppAttack = st.phase === 'rally' && set && set.team !== p.team;
  const ballMySide = toLocal(p.team, b.x, b.z).lz > 0;
  let action = 'PASS', jump = 'JUMP', hot = false, setDirs = false;
  let serveChip = null; // [jumpserve]
  if (st.serverId === pid && (st.phase === 'serve' || st.phase === 'pre')) {
    action = 'SERVE'; serveChip = S.serveType === 'jump' ? 'jump' : 'float'; // [jumpserve] serve type in the hint
    info.hint = serveChip === 'jump' ? 'Jump serve · Move along the end line. Tap SERVE to toss.' : 'Float serve · Move along the end line. Tap SERVE to toss.';
  }
  else if (st.serverId === pid && st.phase === 'toss') { action = 'HIT'; hot = true; info.hint = st.rally.svJump ? 'Jump serve · Aim, then tap HIT at the top of the jump.' : 'Float serve · Aim with the stick. Tap HIT when the ring closes.'; } // [jumpserve]
  else if (autoJump) { action = 'SPIKE'; hot = Math.abs(tm.t) < 0.14; info.hint = 'Aim the red target. Tap SPIKE when the ring closes.'; }
  else if (p.air && !(b.lastKind === 'serve' && b.lastId === pid)) { action = 'SPIKE'; hot = true; info.hint = 'Tap SPIKE now. Stick aims, pull down to tip.'; } // [jumpserve] not while landing from your own jump serve
  else if (tm && tm.kind === 'set') {
    action = 'SET';
    setDirs = true;
    info.hint = st.cfg?.beach ? 'Aim left, right or up for middle. Center sets your partner’s side.'
      : (st.ts ?? 1) < 0.9 ? 'Pick a hitter. Tap SET when the ring closes.' : 'Aim with the stick. Tap SET when the ring closes.';
  }
  else if (tm && tm.kind === 'free') { action = 'BUMP'; info.hint = 'Third touch: tap to send it over.'; }
  else if (mineNext && n.kind === 'dig') action = 'DIG';
  if (myAttack && !p.air && !autoJump) { jump = 'JUMP'; info.hint = 'Set to you: tap JUMP as the set rises, then SPIKE at the top.'; }
  else if (oppAttack || (!ballMySide && st.phase === 'rally')) { jump = 'BLOCK'; if (!info.hint && (st.cfg?.beach ? toLocal(p.team, p.x, p.z).lz < 2 : p.slot >= 1 && p.slot <= 3)) info.hint = 'Tap BLOCK as their hitter jumps.'; }
  if (!info.hint && mineNext && (n.kind === 'pass' || n.kind === 'dig')) info.hint = 'The ball is yours: tap when the ring closes.';
  // timing ring
  if (tm && tm.t !== null && tm.t !== undefined && tm.t > -0.25 && tm.t < 1.3 && (mineNext || tm.kind === 'serve')) {
    const pr = renderer.project(b.x, b.y, b.z);
    if (pr.visible) info.ring = { x: pr.x, y: pr.y, t: tm.t };
    if (!autoJump && Math.abs(tm.t) < 0.4) hot = true;
  }
  // [dump] second ball: JUMP reads DUMP (POKE on beach) in the set window, greyed with the reason when
  // it isn't allowed; once committed, tap TIP/POKE (JUMP) or SPIKE (ACTION) as the ring closes
  const sb = secondBallInfo(st, pid);
  let jumpHot = false, jumpDim = false, jumpSb = false;
  if (sb?.mode === 'offer') { jump = sb.label; jumpSb = true; info.hint = `${info.hint} Or tap ${sb.label} to attack it on two.`.trim(); }
  else if (sb?.mode === 'blocked') { jump = sb.why.replace(' ', '\n'); jumpDim = true; }
  else if (sb?.mode === 'committed') {
    action = 'SPIKE'; jump = sb.label; jumpSb = true;
    hot = jumpHot = Math.abs(sb.t) < 0.4;
    info.hint = `Tap ${sb.label} to tip it over, or SPIKE to swing, as the ring closes. Stick aims.`;
  }
  // name tag over my player
  const tp = renderer.project(p.x, p.y + 2.35, p.z);
  const r = st.teams[p.team].roster[p.ri];
  const jumpServing = st.serverId === pid && st.rally?.svJump && (st.phase === 'toss' || p.air); // [jumpserve] keep the tag off the ball at contact
  // [nametag] the yellow ring and arrow already mark you. The small name tag shows only between points;
  // during play just the shirt number, and only for a moment after control moves to a new player.
  const nowT = performance.now();
  if (pid !== tagPid) { tagPid = pid; tagSince = nowT; }
  const live = st.phase === 'serve' || st.phase === 'toss' || st.phase === 'rally';
  const lockI = st.humans[pid]?.lock ? ' 🔒' : '';
  let tagHtml = null;
  if (!live) tagHtml = `<b>#${esc(r?.num ?? '')}</b> ${esc(shortName(r?.name))} · ${esc(st.cfg?.beach ? `P${p.ri + 1}` : POSNAME[r?.pos] ? r.pos : '')}${lockI}`;
  else if (nowT - tagSince < 1300) tagHtml = `<b>#${esc(r?.num ?? '')}</b>`;
  if (tp.visible && !jumpServing && tagHtml) info.tag = { x: tp.x, y: tp.y, html: tagHtml, mini: live };
  return { info, labels: { action, jump, actionHot: hot, setDirs, autoJump, canDive: canDive(st, p), aimDirs: myAttack && (p.air || autoJump), jumpHot, jumpDim, jumpSb, serveChip, serving: st.serverId === pid && st.phase === 'toss' } }; // [dump] jumpHot/jumpDim/jumpSb [jumpserve] serveChip, serving
}

// ---------------------------------------------------------------- play calls
// Quick-setup row: which play my team runs (can be changed between points in the game).
function playRow() {
  const desc = el('div', 'dim', '');
  const sync = () => { desc.textContent = PLAYS.find((p) => p.id === (isPlayId(S.play) ? S.play : 'base'))?.desc || ''; };
  const r = row('Play', seg(PLAYS.map((p) => [p.id, p.name]), isPlayId(S.play) ? S.play : 'base', (k) => { S.play = k; save(); sync(); }), desc);
  desc.style.width = '100%'; desc.style.fontSize = '12px'; sync();
  return r;
}
// The in-game chooser pauses a local game (online keeps going).
function playsPause(on) {
  if (!game || game.kind !== 'local') return;
  if (on) { game.playsPaused = true; game.paused = true; }
  else if (game.playsPaused) { game.playsPaused = false; if (!screenEl) game.paused = false; }
}
// A play picked in the game: the host and a local game apply it at once; a guest sends it.
function pickPlay(id) {
  if (!game || !isPlayId(id)) return;
  S.play = id; save();
  if (game.kind !== 'guest') setPlay(game.s.state, game.myTeam, id);
}
function playsHud(st, myPid, labels) {
  if (!game) return;
  if (st.cfg?.beach) {
    if (labels.setDirs) controls.setDirNames({ u: 'MIDDLE', d: '', l: 'LEFT', r: 'RIGHT' });
    return;
  }
  playsUi.update(st, myPid, game.myTeam, { online: game.kind !== 'local', slow: (st.ts ?? 1) < 0.9 });
  if (labels.setDirs && myPid >= 0) controls.setDirNames(playsUi.dirNames(st, myPid));
}

// ---------------------------------------------------------------- loop
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, Math.max(0, (now - last) / 1000)); last = now;
  try { tick(dt, now / 1000); } catch (e) { console.error(e); }
  // [audio] menu track vs match/beach track; music and crowd stop while the pause menu is open
  try { const ast = game ? stateOf() : null; audioFrame({ scene: game ? 'match' : 'menu', beach: !!ast?.cfg?.beach, paused: !!(game?.paused && !game.playsPaused), phase: ast?.phase || '' }); } catch (e) { console.error(e); }
}
requestAnimationFrame(frame);

function tick(dt, nowS) {
  let st, evs = [], myPid = -1;
  if (!game) {
    if (!demo && renderer) {
      const list = allTeams();
      demo = createSession({ teams: [list[0], list[1 % list.length]], cfg: { bestOf: 1, points: 25, difficulty: 'pro' }, humans: [] });
      try { renderer.setTeams(demo.state.teams); } catch { /* ignore */ }
    }
    if (!demo) return;
    advance(demo, dt * 0.85, () => ({}));
    if (demo.state.phase === 'over' && demo.state.phaseT > 4) demo = null;
    st = demo?.state; if (!st) return;
    st.events = demo.frameEvents;
    renderer?.render(st, { side: 0, controlled: [], marker: null, aim: null, camShake: 0 }, dt);
    return;
  }
  const input = controls.poll();
  if (input.svt) { S.serveType = S.serveType === 'jump' ? 'float' : 'jump'; save(); } // [jumpserve] the chip (or V) flips it
  input.svt = S.serveType === 'jump' ? 'jump' : 'float'; // [jumpserve] sent every frame, applied before the toss
  if (game.kind === 'guest') {
    guestTick(input, nowS);
    st = game.mirror.st; evs = game.pendingEvents; game.pendingEvents = [];
    myPid = myPidOf();
  } else {
    const raw = {};
    if (!game.paused) Object.assign(input, playsUi.takeInput());
    if (!game.paused) {
      raw[game.myHid] = input;
      if (game.kind === 'host') hostReadInputs(raw);
      evs = advance(game.s, dt, (i) => (i === 0 ? raw : stripEdges(raw)));
    } else {
      game.s.heldEdges = null;
    }
    st = game.s.state;
    st.events = evs;
    myPid = myPidOf();
    if (game.kind === 'host') hostSend(nowS, evs);
  }
  st.events = evs;
  onEvents(evs, st, myPid);
  camShake = Math.max(0, camShake - dt * 1.5);
  const me = myPid >= 0 ? st.players[myPid] : null;
  const ls = landingSpot(st);
  const marker = S.guide && ls && me && (st.phase === 'rally') && toLocal(me.team, ls.x, ls.z).lz > -0.2 ? { x: ls.x, z: ls.z } : null;
  renderer?.render(st, { side: game.myTeam, controlled: myPid >= 0 ? [myPid] : [], marker, aim: myPid >= 0 ? aimPoint(st, myPid, input) : null, camShake }, dt);
  const { info, labels } = hudInfo(st, myPid);
  hud.update(dt, st, info);
  playsHud(st, myPid, labels);
  controls.setLabels(labels);
  controls.setLocked(!!(myPid >= 0 && st.humans[myPid]?.lock && game.mode === 'team'));
  if (st.phase === 'over' && st.phaseT > (game.career && (st.cfg?.venue === 'coliseum' || st.cfg?.venue === 'finals') ? 6 : 2.5) && !game.overShown) showOver(); // [career] the final lingers for the coliseum celebration [sand] and the Tour Finals
}
const stripEdges = (raw) => { const o = {}; for (const [k, r] of Object.entries(raw)) o[k] = r ? { sx: r.sx, sy: r.sy } : r; return o; };

// ---------------------------------------------------------------- online
// One person hosts: their page runs the match. Everyone's choices and inputs travel in presence.
let net = null; // { room, nr, code, host, myPeer, offs[], lobbyEl, ... }

async function onlineMenu() {
  const { p, body } = panel('Online Multiplayer', home);
  const nameIn = el('input', 'inp'); nameIn.maxLength = 16; nameIn.placeholder = 'Your name'; nameIn.value = S.name || '';
  nameIn.addEventListener('change', () => { S.name = cleanName(nameIn.value); save(); });
  body.appendChild(row('Your name', nameIn));
  const status = el('p', 'dim', 'Connecting…');
  const hostB = btn('Host a game', 'big primary', () => { S.name = cleanName(nameIn.value); save(); goOnline(makeCode(), true); });
  const codeIn = el('input', 'inp code'); codeIn.maxLength = 4; codeIn.placeholder = 'CODE'; codeIn.autocapitalize = 'characters';
  codeIn.addEventListener('input', () => { codeIn.value = cleanCode(codeIn.value); });
  const joinB = btn('Join', 'big blue', () => { const c = cleanCode(codeIn.value); if (c.length !== 4) { toast('Enter the 4-letter code from the host.'); return; } S.name = cleanName(nameIn.value); save(); goOnline(c, false); });
  hostB.disabled = joinB.disabled = true;
  body.appendChild(row('Start', hostB));
  body.appendChild(row('Or join', codeIn, joinB));
  body.appendChild(status);
  body.appendChild(el('p', 'dim', 'Everyone opens this same game page. The host shares the code, the others type it in. Bots fill every empty spot.'));
  show(p);
  const room = await getRoom();
  if (!p.isConnected) return;
  if (!room) { status.textContent = 'Online play is not available in this browser.'; return; }
  status.textContent = 'Ready.';
  hostB.disabled = joinB.disabled = false;
}

async function goOnline(code, asHost) {
  leaveOnline();
  syncTeams();
  const room = await getRoom();
  if (!room) { toast('Online play is not available here.'); return; }
  const { p, body } = panel(asHost ? 'Hosting' : 'Joining', () => { leaveOnline(); onlineMenu(); });
  body.appendChild(el('p', 'dim', 'Connecting to the room…'));
  show(p);
  let nr;
  try { nr = room.kind === 'relay' ? await room.join(roomName(code), { hub: asHost }) : await room.join(roomName(code)); } catch (e) { if (!p.isConnected) return; toast(room.kind === 'relay' && e?.message ? e.message : 'Could not join the room: ' + (e?.code || 'error')); onlineMenu(); return; }
  net = {
    room, nr, code, host: asHost, myPeer: null, offs: [], hostPeer: null,
    me: { v: 1, nm: S.name || 'Player', sd: asHost ? 0 : 1, md: 'lock', ps: 'OH', tm: S.myTeam, host: asHost ? 1 : 0, jt: Date.now() },
    lb: asHost ? { st: 'lobby', division: S.division, len: lengthKey(S.length, S.beach), diff: S.diff, bot: S.oppTeam, pv: 0, preset: '', bch: S.beach ? 1 : 0 } : null,
    seenPv: -1, gid: '', joinedAt: Date.now(), connected: true,
  };
  if (asHost) net.me.sd = 0;
  pushLobbyPresence();
  net.offs.push(nr.onPeers(() => onPeersChange(), (e) => netLost(e)));
  net.offs.push(nr.onConnection((c) => { if (net) net.connected = c; }));
  renderLobby();
}

function pushLobbyPresence() {
  if (!net) return;
  if (net.host) { hostPresence(); return; }
  const team = getTeam(net.me.tm) || allTeams()[0];
  const pres = { ...net.me, tk: packTeam(team) };
  if (net.host) pres.lb = { ...net.lb };
  pres.in = null; pres.sn = null;
  net.nr.presence(pres).catch((e) => { if (e?.code === 'invalid_argument') toast('Your team is too big to send. Try a preset team.'); });
}

function lobbyPeers() {
  if (!net) return [];
  return net.nr.peers().filter((p) => p.kind === 'viewer' && p.presence && p.presence.v === 1)
    .map((p) => ({ peer: p.peer, me: p.sameTab, pres: p.presence, at: p.updatedAt }));
}

function onPeersChange() {
  if (!net) return;
  const all = net.nr.peers();
  const mine = all.find((p) => p.sameTab);
  if (mine) net.myPeer = mine.peer;
  if (!net.host) {
    const hosts = all.filter((p) => !p.sameTab && p.presence && p.presence.host === 1 && p.presence.lb);
    const h = hosts.find((x) => x.peer === net.hostPeer) || hosts[0];
    if (!h) {
      if (net.hostPeer) { const wasGame = game?.kind === 'guest'; toast('The host left.'); leaveOnline(); if (wasGame) endGame(); onlineMenu(); }
      else renderLobby();
      return;
    }
    net.hostPeer = h.peer;
    guestFromHost(h.presence);
  } else if (game?.kind === 'host') {
    // a guest who left hands their player back to the bots
    const here = new Set(all.map((p) => p.peer));
    for (const hid of Object.keys(game.s.ctl)) if (hid !== game.myHid && !here.has(hid)) { removeHuman(game.s, hid); delete net.readers[hid]; toast('A player left. A bot took over.'); }
  }
  if (!game) renderLobby();
}

function netLost(e) {
  toast('Lost the connection to the room' + (e?.code ? ` (${e.code})` : '') + '.');
  if (game && game.kind !== 'local') endGame();
  leaveOnline(); onlineMenu();
}

function leaveOnline() {
  if (!net) return;
  for (const off of net.offs) { try { off(); } catch { /* ignore */ } }
  try { net.nr.leave(); } catch { /* ignore */ }
  net = null;
}

// lobby screen (host and guests). Built once; the player list and status update in place.
function renderLobby() {
  if (!net || game) return;
  if (net.lobbyEl && net.lobbyEl.isConnected) { updateLobby(); return; }
  const { p, body } = panel(`Room code: ${net.code}`, () => { leaveOnline(); onlineMenu(); });
  net.lobbyEl = p;
  net.lobbyStatus = el('p', 'warn', '');
  net.lobbyList = el('div', 'plist');
  body.append(net.lobbyStatus, net.lobbyList);
  // my choices
  net.mySide = seg([['0', 'Side A'], ['1', 'Side B']], String(net.me.sd), (k) => { net.me.sd = +k; pushLobbyPresence(); });
  body.appendChild(row('My side', net.mySide));
  const lbNow = net.host ? net.lb : lobbyPeers().find((x) => x.peer === net.hostPeer)?.pres.lb;
  const beachLobby = lbNow?.bch === 1;
  net.lobbyBeach = beachLobby;
  const division = teamDivision(lbNow?.division ?? S.division);
  net.lobbyDivision = division;
  if (net.host) {
    body.appendChild(row('Division', seg(DIVISIONS, division, (key) => {
      net.lb.division = key;
      net.me.tm = teamFor(net.me.tm, key, net.me.sd).id;
      net.lb.bot = teamFor(net.lb.bot, key, 1).id;
      pushLobbyPresence();
      rebuildLobby();
    })));
  } else {
    body.appendChild(row('Division', el('span', '', DIVISIONS.find(([key]) => key === division)[1])));
  }
  const posRow = beachLobby ? row('Player', seg(BEACH_POS, beachPos(net.me.ps), (k) => { net.me.ps = k; pushLobbyPresence(); }))
    : row('Position', seg(POSITIONS.map((x) => [x.key, x.name]), net.me.ps, (k) => { net.me.ps = k; pushLobbyPresence(); }));
  body.appendChild(row('I control', seg(beachLobby ? [['team', 'Full pair'], ['lock', 'One player']] : [['team', 'Full team'], ['lock', 'One position']], net.me.md, (k) => { net.me.md = k; posRow.style.display = k === 'lock' ? '' : 'none'; pushLobbyPresence(); })));
  body.appendChild(posRow); posRow.style.display = net.me.md === 'lock' ? '' : 'none';
  body.appendChild(row('My team', teamPicker(() => net.me.tm, (id) => { net.me.tm = id; pushLobbyPresence(); }, division)));
  if (net.host) {
    const err = el('p', 'warn', '');
    const go = btn('Start match', 'big primary', () => { const m = hostStart(); err.textContent = m || ''; });
    const top = el('div', 'actions'); top.append(go);
    body.insertBefore(top, net.lobbyList.nextSibling);
    body.insertBefore(err, top.nextSibling);
    body.appendChild(el('h3', '', 'Game setup'));
    body.appendChild(row('Quick setup', seg(Object.entries(PRESETS).map(([k, v]) => [k, v.name]), net.lb.preset, (k) => { net.lb.preset = k; net.lb.pv++; if (PRESETS[k].beach !== undefined) setLobbyBeach(PRESETS[k].beach); applyPreset(k, 0); pushLobbyPresence(); rebuildLobby(); })));
    body.appendChild(row('Mode', seg(MODES, beachLobby ? 'beach' : 'indoor', (k) => { setLobbyBeach(k === 'beach'); pushLobbyPresence(); rebuildLobby(); })));
    body.appendChild(row('Match', seg(lengthsFor(beachLobby).map(([k, v]) => [k, v.label]), net.lb.len, (k) => { net.lb.len = k; pushLobbyPresence(); })));
    body.appendChild(row('Bots', seg(Object.entries(DIFFS), net.lb.diff, (k) => { net.lb.diff = k; pushLobbyPresence(); })));
    body.appendChild(row('Bot team', teamPicker(() => net.lb.bot, (id) => { net.lb.bot = id; pushLobbyPresence(); }, division, 'For a side with no players. ')));
    body.appendChild(el('p', 'dim', 'Each side plays as the team its first player picked. Friends open this same game link, tap Online Multiplayer and type the code.'));
  }
  show(p);
  updateLobby();
}
// Rebuild the whole lobby (after a preset changed my own choices).
function rebuildLobby() { if (net) { net.lobbyEl = null; net.lobbyKey = ''; renderLobby(); } }
// Host: switch the lobby between indoor 6v6 and beach 2v2 (the match length follows).
function setLobbyBeach(on) {
  if (!net?.lb) return;
  net.lb.bch = on ? 1 : 0; net.lb.len = lengthKey(net.lb.len, on);
  const pr = PRESETS[net.lb.preset]; if (pr && pr.beach !== undefined && pr.beach !== !!on) net.lb.preset = '';
}

function updateLobby() {
  if (!net?.lobbyList) return;
  const peers = lobbyPeers();
  const lb = net.host ? net.lb : peers.find((x) => x.peer === net.hostPeer)?.pres.lb;
  const key = JSON.stringify(peers.map((x) => [x.peer, x.pres.nm, x.pres.sd, x.pres.md, x.pres.ps, x.pres.host])) + JSON.stringify(lb ? [lb.preset, lb.len, lb.diff, lb.bch, lb.big] : 0);
  if (!net.host && lb && ((lb.bch === 1) !== !!net.lobbyBeach || teamDivision(lb.division) !== net.lobbyDivision)) {
    rebuildLobby(); return;
  }
  if (key === net.lobbyKey) return;
  net.lobbyKey = key;
  const list = net.lobbyList; list.replaceChildren();
  for (const x of peers) {
    const pr = x.pres;
    const r = el('div', `pl${x.me ? ' me' : ''}`);
    r.appendChild(el('span', 'side s' + (pr.sd === 1 ? 1 : 0), pr.sd === 1 ? 'B' : 'A'));
    r.appendChild(el('b', '', cleanName(pr.nm) + (x.me ? ' (you)' : '') + (pr.host === 1 ? ' · host' : '')));
    r.appendChild(el('span', 'dim', pr.md === 'team' ? (lb?.bch === 1 ? 'Full pair' : 'Full team') : posLabel(pr.ps, lb?.bch === 1)));
    list.appendChild(r);
  }
  if (net.host) net.lobbyStatus.textContent = peers.length < 2 ? `Share the code ${net.code} with your friends. You can also start now and play the bots.` : '';
  else if (!lb) net.lobbyStatus.textContent = 'Waiting for the host… (check the code)';
  else { net.lobbyStatus.className = 'dim'; net.lobbyStatus.textContent = `Host's setup: ${lb.bch === 1 ? 'Beach 2v2 · ' : lb.big === 1 ? 'Big court · ' : ''}${PRESETS[lb.preset]?.name || 'custom'} · ${LENGTHS[lb.len]?.label || ''} · bots ${DIFFS[lb.diff] || ''}. Waiting for the host to start.`; }
}

// A preset gives each player (by join order) a side and a position; anyone can still change theirs.
function applyPreset(key, myIndex) {
  const pr = PRESETS[key]; if (!pr || !net) return;
  const i = Math.max(0, myIndex);
  net.me.sd = i % 2;
  if (!pr.pos) net.me.md = 'team';
  else { net.me.md = 'lock'; net.me.ps = pr.pos[i % pr.pos.length]; }
}

// Guest: follow the host's lobby and game.
function guestFromHost(hp) {
  const lb = hp.lb;
  if (!lb || typeof lb !== 'object') return;
  if (lb.st === 'lobby') {
    const team = teamFor(net.me.tm, teamDivision(lb.division), net.me.sd);
    if (team.id !== net.me.tm) { net.me.tm = team.id; pushLobbyPresence(); }
  }
  if (typeof lb.pv === 'number' && lb.pv !== net.seenPv) {
    if (net.seenPv !== -1 && PRESETS[lb.preset]) {
      const order = lobbyPeers().filter((x) => x.pres.host !== 1).sort((a, b) => (Number(a.pres.jt) || 0) - (Number(b.pres.jt) || 0));
      const idx = order.findIndex((x) => x.me);
      applyPreset(lb.preset, idx < 0 ? 1 : idx + 1);
      pushLobbyPresence();
      rebuildLobby();
    }
    net.seenPv = lb.pv;
  }
  if (lb.st === 'play' && typeof lb.gid === 'string') {
    if (!game || game.kind !== 'guest' || game.gid !== lb.gid) {
      const t0 = unpackTeam(lb.t0), t1 = unpackTeam(lb.t1);
      if (!t0 || !t1) return;
      const cfg = { ...(LENGTHS[lb.len]?.cfg || LENGTHS.quick.cfg), difficulty: DIFFS[lb.diff] ? lb.diff : 'easy', beach: lb.bch === 1, bigCourt: lb.bch !== 1 && lb.big === 1 };
      const mirror = createMirror([t0, t1], cfg);
      const myEntry = Array.isArray(lb.hu) ? lb.hu.find((h) => Array.isArray(h) && h[0] === net.myPeer) : null;
      if (!myEntry) { if (!game) { toast('A match started without you. Wait for the next one.'); } return; }
      net.sender = makeInputSender();
      beginGame({ kind: 'guest', mirror, myHid: net.myPeer, myTeam: myEntry[2] === 1 ? 1 : 0, mode: myEntry[3] === 'team' ? 'team' : 'lock', gid: lb.gid, pendingEvents: [], sentAt: 0 });
    }
    if (hp.sn && game?.kind === 'guest' && hp.sn !== game.lastSnap) {
      game.lastSnap = hp.sn;
      const evs = applySnap(game.mirror, hp.sn, performance.now() / 1000);
      // round trip: the host echoes back my last input stamp
      const ack = hp.sn.ack && hp.sn.ack[net.myPeer];
      if (Number.isFinite(ack)) { const rtt = performance.now() / 1000 - ack; if (rtt > 0 && rtt < 3) game.mirror.rtt = game.mirror.rtt * 0.8 + rtt * 0.2; }
      game.pendingEvents.push(...evs);
    }
  } else if (lb.st === 'lobby' && game?.kind === 'guest') {
    endGame(); rebuildLobby();
  }
}

function guestTick(input, nowS) {
  const m = game.mirror;
  extrapolate(m, nowS);
  const pid = myPidOf();
  if (input.action) {
    let err;
    if (pid >= 0) { const tm = timingFor(m.st, pid); if (tm && tm.t !== null && tm.t !== undefined) err = -tm.t; }
    net.sender.press('action', err, input.actionSx, input.actionSy);
  }
  if (input.jump) { let je; if (pid >= 0) { const tm = timingFor(m.st, pid); if (tm?.kind === 'dump') je = -tm.t; } net.sender.press('jump', je); } // [dump] a timed tip
  if (input.dive) net.sender.press('dive', undefined, input.diveSx, input.diveSy);
  if (input.switch) net.sender.press('switch');
  if (input.lock) net.sender.press('lock');
  net.sender.serveType(input.svt); // [jumpserve]
  const pk0 = playsUi.takeInput();
  if (pk0.call) net.sender.call(pk0.call);
  if (pk0.play) net.sender.play(pk0.play);
  const pk = net.sender.packet(input.sx, input.sy, nowS);
  pk.rt = Math.round(m.rtt * 1000) / 1000;
  net.nr.presence({ in: pk, gid: game.gid }).catch(() => {});
  const age = nowS - m.recvAt;
  game.netLine = !net.connected ? 'Reconnecting…' : age > 1.5 ? 'Waiting for host…' : `Ping ${Math.round(m.rtt * 1000)} ms`;
}

// Host: start a match from the lobby.
function hostStart() {
  if (!net?.host) return '';
  const peers = lobbyPeers().sort((a, b) => (a.me ? -1 : b.me ? 1 : a.at - b.at));
  if (peers.length > 12) return 'Up to 12 players.';
  const humans = [];
  const taken = new Set();
  for (const x of peers) {
    const pr = x.pres;
    const team = pr.sd === 1 ? 1 : 0;
    const mode = pr.md === 'team' ? 'team' : 'lock';
    let pos = POSITIONS.some((q) => q.key === pr.ps) ? pr.ps : 'OH';
    if (net.lb.bch === 1) pos = beachPos(pos);
    if (mode === 'lock') {
      const k = `${team}:${pos}`;
      if (taken.has(k)) return `Two players on side ${team ? 'B' : 'A'} picked ${posLabel(pos, net.lb.bch === 1)}. One of you pick another ${net.lb.bch === 1 ? 'player' : 'position'}.`;
      taken.add(k);
    }
    humans.push({ hid: x.me ? 'host' : x.peer, peer: x.peer, name: cleanName(pr.nm), team, mode, pos, remote: !x.me, tk: pr.tk });
  }
  // a side's team = the first player's team on that side, else the host's bot team
  const teams = [0, 1].map((side) => {
    const h = humans.find((u) => u.team === side);
    let t = h ? (h.remote ? unpackTeam(h.tk) : getTeam(net.me.tm)) : getTeam(net.lb.bot);
    return t?.division === net.lb.division ? t : allTeams(net.lb.division)[side];
  });
  if (teams[0].id === teams[1].id) {
    // both sides picked the same team: side B gets another one so the jerseys differ
    teams[1] = allTeams(net.lb.division).find((t) => t.id !== teams[0].id);
    toast(`Both sides picked ${teams[0].name}, so side B plays as ${teams[1].name}.`, 4);
  }
  const beach = net.lb.bch === 1;
  net.lb.len = lengthKey(net.lb.len, beach);
  if (beach && humans.filter((u) => u.team === 0).length > 2 || beach && humans.filter((u) => u.team === 1).length > 2) return 'Beach is 2v2: at most two players a side.';
  const cfg = { ...LENGTHS[net.lb.len].cfg, difficulty: net.lb.diff, autoMove: false, beach, bigCourt: false };
  if (!beach && isPlayId(S.play) && humans.some((u) => !u.remote)) cfg[`play${humans.find((u) => !u.remote).team}`] = S.play;
  const seed = (Math.random() * 0xffffff) | 0;
  const s = createSession({ teams, cfg, seed, humans: humans.map((u) => ({ hid: u.remote ? u.peer : 'host', name: u.name, team: u.team, mode: u.mode, pos: u.pos, remote: u.remote, lag: 0.12 })) });
  const gid = Math.random().toString(36).slice(2, 8);
  net.lb.st = 'play'; net.lb.gid = gid;
  net.lb.t0 = packTeam(validateTeam(teams[0])); net.lb.t1 = packTeam(validateTeam(teams[1]));
  net.lb.hu = humans.map((u) => [u.remote ? u.peer : net.myPeer, u.name, u.team, u.mode, u.pos]);
  net.readers = {};
  for (const u of humans) if (u.remote) net.readers[u.peer] = makeInputReader();
  net.evBuf = []; net.evSeq = -1; net.sentAt = 0; net.acks = {};
  const me = humans.find((u) => !u.remote);
  beginGame({ kind: 'host', s, myHid: 'host', myTeam: me.team, mode: me.mode, gid });
  // the guests know the host as their peer label; map it
  hostPresence();
  return '';
}

function hostPresence(snap) {
  if (!net) return;
  const lb = { ...net.lb };
  if (lb.st !== 'play') { delete lb.t0; delete lb.t1; delete lb.hu; }
  const pres = { v: 1, host: 1, nm: net.me.nm, sd: net.me.sd, md: net.me.md, ps: net.me.ps, jt: net.me.jt, lb, sn: snap || null, tk: lb.st === 'play' ? null : packTeam(getTeam(net.me.tm) || allTeams()[0]) };
  net.nr.presence(pres).catch((e) => { if (e?.code === 'invalid_argument') console.warn('presence too big', e.message); });
}

function hostReadInputs(raw) {
  if (!net || !game) return;
  for (const p of net.nr.peers()) {
    const rd = net.readers[p.peer];
    if (!rd || !p.presence || p.presence.gid !== game.gid) continue;
    rd.take(p.presence.in);
    const r = rd.raw();
    if (r) {
      raw[p.peer] = r;
      const rt = Number(p.presence.in?.rt);
      if (Number.isFinite(rt)) setLag(game.s, p.peer, rt / 2 + 0.04);
      const cs = rd.cs(); if (cs !== null) net.acks[p.peer] = cs;
    }
  }
}

function hostSend(nowS, evs) {
  if (!net || !game) return;
  for (const e of evs) if (SNAP_EVENTS.includes(e.type)) { net.evBuf.push(e); net.evSeq++; }
  if (net.evBuf.length > 10) net.evBuf.splice(0, net.evBuf.length - 10);
  if (nowS - net.sentAt < 1 / 15) return;
  net.sentAt = nowS;
  const snap = encodeSnap(game.s.state, net.acks, net.evBuf, net.evSeq);
  // the host is 'host' in its own session; guests see the host's peer label
  snap.hu = snap.hu.map(([pid, hid, lk]) => [pid, hid === 'host' ? net.myPeer : hid, lk]);
  hostPresence(snap);
  game.netLine = `Hosting ${net.code} · ${Object.keys(net.readers).length} online`;
}

function hostBackToLobby() {
  if (!net?.host) { home(); return; }
  net.lb.st = 'lobby'; delete net.lb.gid;
  endGame();
  pushLobbyPresence();
  rebuildLobby();
}

// guests map their hid to their peer label; the host's own hid is 'host'
// (myPidOf compares state.humans[pid].hid with game.myHid)

// ---------------------------------------------------------------- [career] career mode
// The career screens live in js/career/ui/screens.js (loaded on first use). This bridge gives them the
// shared screen helpers and starts real 3D matches for career fixtures.
let careerUi = null;
async function careerMenu() {
  try {
    if (!careerUi) {
      const slow = setTimeout(() => toast('Loading career…', 2), 250);
      const m = await import('./career/ui/screens.js');
      clearTimeout(slow);
      careerUi = m.createCareerUi({
        ui, show: (n) => { if (n) n.dataset.career = '1'; show(n); checkPortrait(); }, el, btn, seg, row, panel, toast, esc, sfx, unlockAudio, drawJersey, teamOverall,
        home: () => home(), settings: (back) => settings(back), howTo: (back) => howTo(back),
        lengths: LENGTHS, diffs: DIFFS, prefs: S, savePrefs: save,
        playMatch: (opts) => careerPlay(opts), leaveMatch: () => endGame(), resumeMatch: () => careerResume(),
        hasVenue: (v) => !!renderer?.hasVenue?.(v),
      });
    }
    careerUi.open();
  } catch (e) {
    console.error(e);
    toast('Career mode could not load. Check your connection and try again.', 4);
  }
}
// opts: { teams, cfg, humans, myTeam, mode, banner, onEnd(result), onQuit(partial) }
function careerPlay({ teams, cfg, humans, myTeam = 0, mode = 'team', banner = '', onEnd, onQuit }) {
  const s = createSession({ teams, cfg: { autoMove: S.assist, ...cfg }, humans });
  beginGame({ kind: 'local', s, myHid: humans?.[0]?.hid || 'me', myTeam, mode, career: { onEnd, onQuit, banner } });
  checkPortrait();
}
const careerSnap = (st) => ({
  winner: st.winner, sets: [...st.sets], score: [...st.score], setScores: (st.setScores || []).map((x) => [...x]),
  stats: (st.stats || []).map((x) => ({ ...x })), pstats: (st.pstats || []).map((x) => ({ ...x })), setNo: st.setNo, over: st.phase === 'over',
});
function careerOver(st) {
  const c = game.career, r = careerSnap(st);
  endGame();
  try { c.onEnd?.(r); } catch (e) { console.error(e); careerMenu(); }
}
// Leave from the pause menu: the match stays paused behind the career's choice screen
// (back to the match = resumeMatch, simulate or forfeit = leaveMatch first).
function careerQuit() {
  if (!game?.career) { home(); return; }
  const c = game.career, r = careerSnap(game.s.state);
  try { c.onQuit?.(r); } catch (e) { console.error(e); endGame(); careerMenu(); }
}
function careerResume() { if (game) { game.paused = false; show(null); } }

// ---------------------------------------------------------------- go
home();
setTimeout(() => { import('./career/ui/screens.js').catch(() => { /* loaded again on tap */ }); }, 5000); // [career] warm the career screens in the background
