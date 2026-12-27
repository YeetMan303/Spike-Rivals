// Spikeline Volleyball: CAREER MODE screens (entry point). main.js imports this on first use and calls
// createCareerUi(host).open(). All career logic lives in js/career/index.js; this file only shows it.
//
// Flow: start screen (Continue / 3 save slots) -> new career (role, league, athlete or coach + team) ->
// player: draft day offers -> the career shell (top bar, tab rail, one screen per tab) -> match day
// (preview, Play in 3D or Simulate) -> result -> next week recap -> ... playoffs -> the championship final
// (hype screen, coliseum venue, celebration) -> season end (awards) -> offseason (draft, free agency) -> next season.
//
// Autosave: every action that changes the career is followed by C.save(career, slot) (see persist()).
// Leaving a 3D match from the pause menu offers: back to the match, simulate the rest (the quick sim finishes the
// match from the current score under the career's match length), or forfeit (recorded as a loss).
import * as C from '../index.js';
import {
  SKIN_TONES, HAIR_STYLES, HAIR_STYLE_NAMES, HAIR_COLORS, heightBounds, randomPlayer, makeRng, RATING_KEYS, RATING_LABELS,
} from '../../data/teams.js';
import { drawPlayerFigure } from '../../ui/teambuilder.js';
import { el, button, segs, chip, jersey, ovr, bar, stat, card, tag, pos, li, modal, confetti, pct, POS_LONG } from './widgets.js';
import { playerTabs } from './player.js';
import { coachTabs } from './coach.js';
import { leagueTab, seasonEndScreen } from './league.js';
import * as IU from './intl.js'; // [intl] World Ranking, national teams, international events
import { createSandUi } from './sand.js'; // [sand] the sand tour career screens

const LAST_KEY = 'spikeline.career.last';
// New careers get a random seed; tests can pin it with globalThis.__slCareerSeed.
const newSeed = () => (Number.isInteger(globalThis.__slCareerSeed) ? globalThis.__slCareerSeed : (Date.now() ^ (Math.random() * 1e9)) >>> 0);
const LENGTH_OPTS = [['quick', 'Quick · 1 set to 15'], ['set25', '1 set to 25'], ['bo3', 'Best of 3']];
const DIFF_OPTS = [['easy', 'Easy'], ['normal', 'Normal'], ['pro', 'Pro']];
const POS_OPTS = [['S', 'Setter'], ['OH', 'Outside'], ['MB', 'Middle'], ['OPP', 'Opposite'], ['L', 'Libero']];

export function createCareerUi(host) {
  let career = null;
  let slot = 1;
  let tab = 'home';
  const sub = {};          // per-tab sub view: { league: 'standings', team: 'lineup', ... }
  let shellEl = null, mainEl = null;
  const scrollMem = {};

  const B = (text, cls, fn) => button(host, text, cls, fn);
  const S = (opts, v, fn) => segs(host, opts, v, fn);
  const toast = (t, s) => host.toast?.(t, s);

  // ------------------------------------------------------------------ persistence
  function persist() {
    if (!career) return;
    try {
      const r = C.save(career, slot);
      if (r && r.ok === false) toast('Could not save: ' + (r.reason || 'storage is full or blocked'));
      localStorage.setItem(LAST_KEY, String(slot));
    } catch { /* storage blocked: the career still runs this session */ }
  }
  const lastSlot = () => { try { const n = +localStorage.getItem(LAST_KEY); return n >= 1 && n <= 3 ? n : 0; } catch { return 0; } };

  /** Run a career action: show its reason when refused, else autosave and redraw. Returns the result. */
  function act(fn, okText) {
    let res;
    try { res = fn(); } catch (e) { console.error(e); toast('Something went wrong there.'); return { ok: false }; }
    if (res && res.ok === false) { toast(res.reason || 'Not possible right now.'); return res; }
    persist();
    if (okText) toast(typeof okText === 'function' ? okText(res) : okText);
    rerender();
    return res;
  }

  // ------------------------------------------------------------------ the shared context for tab modules
  const ctx = {
    C, host, B, S, toast, act, persist,
    get career() { return career; },
    rerender: () => rerender(),
    go: (t, s) => { tab = t; if (s) sub[t] = s; rerender(true); },
    sub: (t) => sub[t],
    setSub: (t, s) => { sub[t] = s; rerender(true); },
    modal: (title, build, opts) => modal(shellEl || document.body, title, build, opts),
    playerSheet: (id, extra) => playerSheet(id, extra),
    startMatchDay: () => startMatchDay(),
    advance: () => advanceAndRecap(),
    events: () => eventsFlow(),
    offers: () => offersScreen(),
    teamPick: (afterFire) => coachTeamPick(null, afterFire),
    quit: () => quitToTitle(),
    menu: () => menuSheet(),
  };

  // ------------------------------------------------------------------ open: the start screen
  function open() {
    career = null;
    startScreen();
  }

  function startScreen() {
    const { p, body } = host.panel('Career', () => host.home());
    p.classList.add('cr-start');
    let slots = [];
    try { slots = C.listSlots() || []; } catch (e) { console.error(e); }
    const last = lastSlot();
    const lastInfo = slots.find((s) => s.slot === last && !s.empty && !s.corrupt);
    const intro = el('p', 'dim', 'Go pro as a player fresh out of college, or take over a club as head coach. Win the league, survive the playoffs and lift the trophy in the Coliseum, season after season.');
    body.appendChild(intro);
    if (lastInfo) {
      const sm = lastInfo.summary || {};
      const cont = B(`▶ Continue · ${sm.name || 'Career'}`, 'big primary', () => loadSlot(last));
      const wrap = el('div', 'actions'); wrap.style.paddingTop = '4px'; wrap.appendChild(cont);
      body.appendChild(wrap);
    }
    body.appendChild(el('h3', '', 'Save slots'));
    const grid = el('div', 'cr-slots');
    for (let n = 1; n <= 3; n++) {
      const info = slots.find((s) => s.slot === n) || { slot: n, empty: true };
      grid.appendChild(slotCard(info));
    }
    body.appendChild(grid);
    host.show(p);
  }

  function slotCard(info) {
    const n = info.slot;
    if (info.empty) {
      const b = el('button', 'cr-slot empty', [el('span', 'plus', '+'), el('b', '', 'New career'), el('span', '', `Slot ${n}`)]);
      b.type = 'button'; b.addEventListener('click', () => { host.sfx?.click?.(); slot = n; newCareerType(); }); // [sand] indoor league or sand tour first
      return b;
    }
    if (info.corrupt) {
      const b = el('button', 'cr-slot', [el('span', 'n', `Slot ${n}`), el('b', '', 'Save damaged'), el('span', '', 'This save could not be read. Tap to start a new career here.')]);
      b.type = 'button'; b.addEventListener('click', () => { slot = n; newCareerType(); }); // [sand]
      return b;
    }
    const sm = info.summary || {};
    const role = sm.mode === 'sand' ? `${sm.icon || '🏖'} Sand tour` : `${sm.icon || '🏟'} Indoor · ${sm.role === 'coach' ? 'Coach' : 'Player'}`; // [sand] the slot shows which career it holds
    const when = sm.savedAt ? new Date(sm.savedAt).toLocaleDateString() : '';
    const b = el('div', 'cr-slot');
    b.setAttribute('role', 'button'); b.tabIndex = 0;
    b.addEventListener('click', (e) => { if (e.target.closest('.btn')) return; host.sfx?.click?.(); loadSlot(n); });
    b.append(el('span', 'n', `Slot ${n} · ${role}`), el('b', '', sm.name || 'Career'), el('span', '', [sm.teamName || '', sm.season ? ` · Season ${sm.season}` : ''].join('')),
      el('span', '', sm.phaseLabel || ''), when ? el('span', 'cr-dim', 'Saved ' + when) : null);
    const acts = el('div', 'cr-row2');
    acts.append(B('Load', 'small primary', () => loadSlot(n)), B('Delete', 'small ghost', () => confirmDelete(n, sm.name)));
    b.appendChild(acts);
    return b;
  }

  function confirmDelete(n, name) {
    const ov = el('div', 'screen');
    const { p, body } = host.panel('Delete this career?', () => startScreen());
    body.appendChild(el('p', '', `Slot ${n}: ${name || 'Career'}. This can't be undone.`));
    const a = el('div', 'actions');
    a.append(B('Delete it', 'big red', () => { try { C.deleteSlot(n); } catch { /* ignore */ } startScreen(); }), B('Keep it', 'big', () => startScreen()));
    body.appendChild(a);
    void ov;
    host.show(p);
  }

  function loadSlot(n) {
    let c = null;
    try { c = C.load(n); } catch (e) { console.error(e); }
    if (!c) { toast('That save could not be read. You can start a new career in its slot.', 4); startScreen(); return; }
    if (c.mode === 'sand') { career = null; slot = n; try { localStorage.setItem(LAST_KEY, String(n)); } catch { /* ignore */ } sandUi.resume(c, n); return; } // [sand]
    career = c; slot = n; tab = 'home';
    try { localStorage.setItem(LAST_KEY, String(n)); } catch { /* ignore */ }
    resume();
  }

  // Decide what to show for a loaded or new career (draft day, team pick, or the hub).
  function resume() {
    if (!career) { startScreen(); return; }
    if (career.role === 'player' && career.phase === 'preseason' && !hasTeam()) { offersScreen(true); return; }
    if (career.role === 'coach' && !hasTeam()) { coachTeamPick(null, false); return; }
    rerender(true);
  }
  const hasTeam = () => { try { return !!C.getHub(career)?.team; } catch { return !!career?.userTeamId; } };

  // ------------------------------------------------------------------ new career wizard
  const draft = { role: 'player', division: 'boys', matchLength: 'set25', difficulty: 'normal', name: '', pos: 'OH', num: 7, look: null, coachName: '' };

  // [sand] new career, step 1: which career (indoor league or sand tour)
  const sandUi = createSandUi(host, { back: () => startScreen(), save: (c, n) => C.save(c, n), lastKey: LAST_KEY }); // [sand]
  function newCareerType() { // [sand]
    const { p, body } = host.panel('New career', () => startScreen());
    const pick = el('div', 'cr-choices');
    const mk = (ic, title, text, fn) => { const b = el('button', 'cr-choice', [el('span', 'ic', ic), el('b', 't', title), el('span', 'cr-dim', text)]); b.type = 'button'; b.dataset.mode = title; b.addEventListener('click', () => { host.sfx?.click?.(); fn(); }); return b; };
    pick.append(mk('🏟️', 'Indoor league', 'Six a side in a 12-club pro league: player or coach, playoffs and the Championship Final in the Coliseum.', () => newCareerRole()),
      mk('🏖️', 'Sand tour', 'Two a side on the world beach tour: pick a partner, chase ranking points and prize money, play the Tour Finals.', () => sandUi.create(slot)));
    body.appendChild(pick);
    host.show(p);
  } // [sand]

  function newCareerRole() {
    const { p, body } = host.panel('New career', () => newCareerType()); // [sand] back to the career type
    const pick = el('div', 'cr-choices');
    const mk = (role, ic, title, text) => {
      const b = el('button', `cr-choice${draft.role === role ? ' sel' : ''}`, [el('span', 'ic', ic), el('b', 't', title), el('span', 'cr-dim', text)]);
      b.type = 'button';
      b.addEventListener('click', () => { host.sfx?.click?.(); draft.role = role; pick.querySelectorAll('.cr-choice').forEach((x) => x.classList.remove('sel')); b.classList.add('sel'); });
      return b;
    };
    pick.append(
      mk('player', '🏐', 'Player', 'Fresh out of college. Pick your first pro team, earn your minutes, land sponsors, ask for trades and chase the Hall of Fame.'),
      mk('coach', '📋', 'Coach', 'Run a club: set the lineup, train and drill, draft, trade, sign free agents, hire staff and keep the board happy.'),
    );
    body.appendChild(pick);
    body.appendChild(host.row('League', S([['boys', "Men's league"], ['girls', "Women's league"]], draft.division, (k) => { draft.division = k; draft.look = null; })));
    body.appendChild(host.row('Your matches', S(LENGTH_OPTS, draft.matchLength, (k) => { draft.matchLength = k; })));
    body.appendChild(host.row('Difficulty', S(DIFF_OPTS, draft.difficulty, (k) => { draft.difficulty = k; })));
    const a = el('div', 'actions');
    a.appendChild(B('Next ▶', 'big primary', () => (draft.role === 'player' ? playerCreate() : coachCreate())));
    body.appendChild(a);
    host.show(p);
  }

  function freshLook() {
    const seed = (Date.now() ^ (Math.random() * 1e9)) >>> 0;
    const rp = randomPlayer(draft.pos, makeRng(seed), draft.division);
    draft.look = { ...rp.look };
    if (!draft.name) draft.name = rp.name;
    if (!draft.num) draft.num = rp.num;
  }

  function playerCreate() {
    if (!draft.look) freshLook();
    const { p, body } = host.panel('Create your athlete', () => newCareerRole());
    const wrap = el('div', 'cr-make');
    const fig = el('div', 'fig');
    const cv = document.createElement('canvas'); cv.width = 240; cv.height = 380;
    const figName = el('b', '', '');
    fig.append(cv, figName);
    const form = el('div', 'cr-form');
    wrap.append(fig, form);
    body.appendChild(wrap);
    const kit = { colors: { primary: '#FF5A4E', secondary: '#1B1033', accent: '#FFD23F', number: '#FFF4E0', shorts: '#1B1033' }, liberoColor: '#19C3B1', style: 'chevron', abbr: 'YOU' };
    const redraw = () => {
      const g = cv.getContext('2d'); g.clearRect(0, 0, cv.width, cv.height);
      try { drawPlayerFigure(g, kit, { name: draft.name, num: draft.num, pos: draft.pos, look: draft.look }, { x: 30, y: 6, w: 180, h: 368 }); } catch (e) { console.error(e); }
      figName.textContent = `#${draft.num} ${draft.name || 'Your name'}`;
    };
    const name = el('input', 'inp'); name.maxLength = 22; name.placeholder = 'Your name'; name.value = draft.name; name.style.width = '210px';
    name.addEventListener('input', () => { draft.name = name.value; redraw(); });
    const num = el('input', 'inp'); num.type = 'number'; num.min = '1'; num.max = '99'; num.value = String(draft.num); num.style.width = '84px';
    num.addEventListener('input', () => { const v = Math.round(+num.value); if (v >= 1 && v <= 99) { draft.num = v; redraw(); } });
    form.appendChild(host.row('Name', name));
    form.appendChild(host.row('Position', S(POS_OPTS, draft.pos, (k) => { draft.pos = k; redraw(); })));
    form.appendChild(host.row('Number', num));
    form.appendChild(host.row('Country', IU.countryPicker(ctx, draft))); // [intl]
    const skins = el('div', 'cr-swatches');
    SKIN_TONES.forEach((col, i) => {
      const s = el('button', `cr-sw${draft.look.skin === i ? ' on' : ''}`); s.type = 'button'; s.style.background = col; s.setAttribute('aria-label', 'Skin tone ' + (i + 1));
      s.addEventListener('click', () => { draft.look.skin = i; skins.querySelectorAll('.cr-sw').forEach((x) => x.classList.remove('on')); s.classList.add('on'); redraw(); });
      skins.appendChild(s);
    });
    form.appendChild(host.row('Skin', skins));
    form.appendChild(host.row('Hair', S(HAIR_STYLES.map((h) => [h, HAIR_STYLE_NAMES[h]]), draft.look.hair, (k) => { draft.look.hair = k; redraw(); })));
    const hc = el('div', 'cr-swatches');
    HAIR_COLORS.forEach((col) => {
      const s = el('button', `cr-sw${draft.look.hairColor === col ? ' on' : ''}`); s.type = 'button'; s.style.background = col; s.setAttribute('aria-label', 'Hair colour ' + col);
      s.addEventListener('click', () => { draft.look.hairColor = col; hc.querySelectorAll('.cr-sw').forEach((x) => x.classList.remove('on')); s.classList.add('on'); redraw(); });
      hc.appendChild(s);
    });
    form.appendChild(host.row('Hair colour', hc));
    const [hLo, hHi] = heightBounds(draft.division);
    draft.look.height = Math.min(hHi, Math.max(hLo, draft.look.height || 1.9));
    const hr = el('input', 'cr-range'); hr.type = 'range'; hr.min = String(Math.round(hLo * 100)); hr.max = String(Math.round(hHi * 100)); hr.step = '1'; hr.value = String(Math.round(draft.look.height * 100));
    const hOut = el('b', 'cr-money', '');
    const hText = () => { const m = draft.look.height; const inch = Math.round(m / 0.0254); hOut.textContent = `${m.toFixed(2)} m · ${Math.floor(inch / 12)}'${inch % 12}"`; };
    hr.addEventListener('input', () => { draft.look.height = +hr.value / 100; hText(); redraw(); });
    hText();
    form.appendChild(host.row('Height', hr, hOut));
    form.appendChild(el('p', 'cr-dim', 'Taller players block and attack higher; shorter players move and dig faster. Your college ratings are set by your position.'));
    const a = el('div', 'actions');
    a.append(B('🎲 Random look', 'big', () => { draft.look = null; draft.name = ''; freshLook(); playerCreate(); }),
      B('Go to draft day ▶', 'big primary', () => {
        const nm = (draft.name || '').trim();
        if (nm.length < 2) { toast('Give your athlete a name first.'); return; }
        createCareer({ role: 'player', division: draft.division, matchLength: draft.matchLength, difficulty: draft.difficulty,
          player: { name: nm, pos: draft.pos, num: draft.num, look: { ...draft.look } } });
      }));
    body.appendChild(a);
    redraw();
    host.show(p);
  }

  function coachCreate() {
    const { p, body } = host.panel('Your coach', () => newCareerRole());
    const name = el('input', 'inp'); name.maxLength = 22; name.placeholder = 'Coach name'; name.value = draft.coachName; name.style.width = '220px';
    name.addEventListener('input', () => { draft.coachName = name.value; });
    body.appendChild(host.row('Name', name));
    body.appendChild(host.row('Country', IU.countryPicker(ctx, draft))); // [intl]
    body.appendChild(el('p', 'cr-dim', 'Next, pick the club you take over. Contenders expect a title now; rebuilding clubs give you time but fewer stars.'));
    const a = el('div', 'actions');
    a.appendChild(B('Pick your team ▶', 'big primary', () => {
      const nm = (draft.coachName || '').trim();
      if (nm.length < 2) { toast('Type your coach name first.'); return; }
      coachTeamPick({ division: draft.division, coachName: nm }, false);
    }));
    body.appendChild(a);
    host.show(p);
  }

  function createCareer(opts) {
    try {
      career = C.newCareer({ seed: newSeed(), country: draft.country, ...opts }); // [intl] country
    } catch (e) { console.error(e); toast('Could not start the career.'); return; }
    tab = 'home';
    persist();
    resume();
  }

  // Coach: pick a club. pre = { division, coachName } before the career exists, or null for an existing career.
  function coachTeamPick(pre, afterFire) {
    let list = [];
    const seed = pre ? (draft.seed ??= newSeed()) : 0;
    try { list = pre ? C.previewTeams({ division: pre.division, seed }) : C.getTeamChoices(career); } catch (e) { console.error(e); }
    const { p, body } = host.panel(afterFire ? 'New job: pick a club' : 'Pick your team', pre ? () => coachCreate() : null);
    body.appendChild(el('p', 'cr-dim', 'Every club has its own budget, stars and board. The badge shows what the board expects in season one.'));
    const grid = el('div', 'cr-choices');
    for (const t of list) {
      const exp = t.expectation || {};
      const b = el('button', 'cr-choice');
      b.type = 'button';
      const top = el('div', 'cr-row2', [jersey(t, 54, 1), el('div', '', [el('b', 't', t.name || ''), el('div', 'cr-dim', `${t.city || ''}${t.personality ? ' · ' + t.personality : ''}`)])]);
      const tags = el('div', 'cr-tags', [tag(exp.label || 'Club', exp.id === 'contender' ? 'coral' : exp.id === 'rebuild' ? 'teal' : 'sun'), tag(`OVR ${t.ovr ?? '–'}`, 'cream'), t.budgetLabel ? tag(t.budgetLabel) : null]);
      b.append(top, tags, el('span', 'cr-dim', exp.goal || ''), t.stars?.length ? el('span', 'cr-dim', '★ ' + t.stars.slice(0, 2).join(', ')) : null);
      b.addEventListener('click', () => {
        host.sfx?.click?.();
        if (pre) createCareer({ role: 'coach', division: pre.division, coachName: pre.coachName, teamId: t.teamId, seed, matchLength: draft.matchLength, difficulty: draft.difficulty });
        else { const r = act(() => C.chooseTeam(career, t.teamId)); if (r?.ok !== false) { tab = 'home'; rerender(true); } }
      });
      grid.appendChild(b);
    }
    if (!list.length) grid.appendChild(el('p', 'cr-empty', 'No clubs to pick right now.'));
    body.appendChild(grid);
    host.show(p);
  }

  // ------------------------------------------------------------------ player: draft day / contract offers
  function offersScreen(draftDay = false) {
    let offers = [];
    try { offers = C.getOffers(career) || []; } catch (e) { console.error(e); }
    if (draftDay || offers.some((o) => o.kind === 'entry')) {
      const m = el('div', 'cr-moment');
      m.append(el('div', 'kick', 'Draft day'), el('h1', '', [`${(C.getPlayer(career, career.userPlayerId)?.name) || 'You'}, `, el('em', '', 'pick your team')]),
        el('div', 'sub', 'Three pro clubs want you. Big clubs pay more but you may start on the bench; smaller clubs give you minutes. Ask your agent to push for more.'));
      const go = el('div', 'btns', [B('See the offers ▶', 'big primary', () => offersList(true))]);
      m.appendChild(go);
      host.show(m);
      return;
    }
    offersList(false);
  }

  function offersList(entry) {
    let offers = [];
    try { offers = C.getOffers(career) || []; } catch (e) { console.error(e); }
    const { p, body } = host.panel(entry ? 'Draft day: your offers' : 'Contract offers', entry ? null : () => rerender(true));
    if (!offers.length) { body.appendChild(el('p', 'cr-empty', 'No offers on the table right now.')); host.show(p); return; }
    const grid = el('div', 'cr-choices');
    for (const o of offers) {
      const c = el('div', 'cr-choice');
      c.append(el('div', 'cr-row2', [jersey({ colors: o.colors, abbr: o.abbr, style: o.style }, 54, C.getPlayer(career, career.userPlayerId)?.num ?? 1),
        el('div', '', [el('b', 't', o.teamName || ''), el('div', 'cr-tags', [tag(o.role || '', o.role === 'Starter' ? 'sun' : o.role === 'Bench' ? 'coral' : 'teal'), tag(`Team OVR ${o.teamOvr ?? '–'}`, 'cream')])])]),
      el('div', 'cr-stats', [stat(o.salaryLabel || C.formatMoney(o.salary || 0), 'per season'), stat(o.years ?? '–', o.years === 1 ? 'year' : 'years')]),
      el('span', 'cr-dim', o.pitch || ''), o.expectedStarts ? el('span', 'cr-dim', '⏱ ' + o.expectedStarts) : null);
      const acts = el('div', 'cr-acts');
      acts.append(B('Sign ✍', 'primary', () => {
        const r = act(() => C.acceptOffer(career, o.id));
        if (r?.ok !== false) { tab = 'home'; welcome(r?.teamName || o.teamName); }
      }));
      const neg = el('div', 'cr-row2');
      neg.append(el('span', 'cr-dim', 'Agent:'), ...[['money', '$ More money'], ['years', '+ Years'], ['role', '★ Bigger role']].map(([k, t]) => B(t, 'small ghost', () => {
        let r; try { r = C.negotiateOffer(career, o.id, k); } catch (e) { console.error(e); return; }
        persist();
        toast(r?.text || (r?.success ? 'They improved the offer.' : 'They held firm.'), 4);
        offersList(entry);
      })));
      c.append(acts, neg);
      grid.appendChild(c);
    }
    body.appendChild(grid);
    host.show(p);
  }

  function welcome(teamName) {
    const hub = safeHub();
    const m = el('div', 'cr-moment win');
    m.append(confetti(30), el('div', 'kick', 'Contract signed'), el('h1', '', ['Welcome to ', el('em', '', teamName || hub?.team?.name || 'the pros')]),
      el('div', 'sub', hub?.subline || 'Your pro career starts now. Train, earn your minutes and make the playoffs.'),
      el('div', 'btns', [B('To the hub ▶', 'big primary', () => rerender(true))]));
    host.show(m);
  }

  // ------------------------------------------------------------------ the shell
  const safeHub = () => { try { return C.getHub(career); } catch (e) { console.error(e); return null; } };

  function tabsFor(role) {
    return role === 'coach'
      ? [['home', '🏠', 'Home'], ['team', '👥', 'Team'], ['train', '🏋', 'Train'], ['market', '🔁', 'Market'], ['league', '🏆', 'League'], ['office', '💼', 'Office']]
      : [['home', '🏠', 'Home'], ['train', '🏋', 'Train'], ['deals', '🤝', 'Deals'], ['league', '🏆', 'League'], ['me', '⭐', 'Me']];
  }

  function rerender(resetScroll = false) {
    if (!career) return;
    if (career.phase === 'retired' && tab === 'home') { retiredScreen(); return; }
    const hub = safeHub();
    if (!hub) { toast('This career could not be shown.'); startScreen(); return; }
    if (mainEl && !resetScroll) scrollMem[tab] = mainEl.scrollTop;
    const shell = el('div', 'cr-shell');
    // top bar
    const top = el('div', 'cr-top');
    const t = hub.team;
    top.append(t ? chip(t.colors, 'lg') : el('span', 'cr-chip lg'),
      el('div', 'cr-tname', [el('b', '', t?.name || (career.role === 'coach' ? 'No club' : 'Free agent')), el('span', '', `Season ${hub.season} · ${hub.phaseLabel || ''}`)]),
      t?.record ? el('span', 'cr-pill rec', t.record) : null,
      el('span', 'cr-pill money', '💰 ' + (hub.money?.label || C.formatMoney(hub.money?.cash || 0))));
    const menuB = el('button', 'cr-menu', '☰'); menuB.type = 'button'; menuB.setAttribute('aria-label', 'Menu');
    menuB.addEventListener('click', () => { host.sfx?.click?.(); menuSheet(); });
    top.appendChild(menuB);
    // rail
    const rail = el('div', 'cr-rail');
    const tabs = tabsFor(career.role);
    if (!tabs.some(([k]) => k === tab)) tab = 'home';
    const badges = badgeCounts(hub);
    for (const [k, ic, label] of tabs) {
      const b = el('button', `cr-tab${k === tab ? ' on' : ''}`, [el('span', 'ic', ic), el('span', '', label)]);
      b.type = 'button'; b.dataset.tab = k;
      if (badges[k]) b.appendChild(el('span', 'dot', String(badges[k])));
      b.addEventListener('click', () => { host.sfx?.click?.(); if (tab !== k) { scrollMem[tab] = mainEl?.scrollTop || 0; tab = k; rerender(); } });
      rail.appendChild(b);
    }
    const main = el('div', 'cr-main');
    shell.append(top, rail, main);
    shellEl = shell; mainEl = main;
    try { renderTab(main, hub); } catch (e) { console.error(e); main.appendChild(el('p', 'cr-empty', 'This screen could not be drawn.')); }
    host.show(shell);
    main.scrollTop = resetScroll ? 0 : (scrollMem[tab] || 0);
  }

  function badgeCounts(hub) {
    const out = {};
    for (const a of hub.alerts || []) {
      if (/drill/i.test(a.text || '')) { out.train = (out.train || 0) + 1; continue; }
      const k = { offer: career.role === 'coach' ? 'office' : 'deals', sponsor: career.role === 'coach' ? 'office' : 'deals', contract: career.role === 'coach' ? 'team' : 'deals',
        lineup: 'team', roster: 'team', draft: 'market', board: 'office', injury: career.role === 'coach' ? 'team' : 'home', event: 'home' }[a.kind];
      if (k && k !== 'home') out[k] = (out[k] || 0) + 1;
    }
    return out;
  }

  function renderTab(main, hub) {
    if (tab === 'home') return homeTab(main, hub);
    if (tab === 'league') return leagueTab(ctx, main, hub);
    const mod = career.role === 'coach' ? coachTabs : playerTabs;
    if (mod[tab]) return mod[tab](ctx, main, hub);
    return homeTab(main, hub);
  }

  // ------------------------------------------------------------------ home (hub)
  // Hub. Landscape: next match + you/board first (no scrolling to Play), then recap and alerts, standings, news.
  // Portrait: recap and alerts move to the top (CSS order).
  function homeTab(main, hub) {
    const head = el('div', 'cr-h cr-hubhead', [el('h2', '', hub.headline || 'Career hub')]);
    main.appendChild(head);
    if (hub.subline) main.appendChild(el('p', 'cr-dim cr-hubhead', hub.subline));
    const grid = el('div', 'cr-grid two');
    main.appendChild(grid);
    grid.appendChild(nextMatchCard(hub));
    if (career.role === 'player' && hub.player) grid.appendChild(playerCard(hub.player));
    if (career.role === 'player' && hub.player) try { IU.rankStrip(ctx, hub, grid.lastChild); } catch (e) { console.error(e); } // [intl] World Ranking line in the You card
    if (career.role === 'coach' && hub.coach) grid.appendChild(coachCard(hub.coach, hub));
    try { const ic = IU.hubCard(ctx, hub); if (ic) grid.appendChild(ic); } catch (e) { console.error(e); } // [intl] World Ranking / national team
    // what just happened + things that need you
    const top = el('div', 'cr-hubtop');
    if (lastRecap && lastRecap.season === career.season && lastRecap.week === career.week && lastRecap.phase === career.phase) {
      const rc = card(lastRecap.title, [], 'cr-recap', el('button', 'cr-x', '✕'));
      rc.querySelector('.cr-x').addEventListener('click', () => { lastRecap = null; rerender(); });
      const list = el('div', 'cr-news');
      for (const e of lastRecap.events.slice(0, 4)) list.appendChild(newsItem(e));
      if (lastRecap.events.length > 4) list.appendChild(el('span', 'cr-dim', `+${lastRecap.events.length - 4} more in League › News`));
      rc.appendChild(list);
      top.appendChild(rc);
    }
    let events = [];
    try { events = C.getEvents(career) || []; } catch { /* ignore */ }
    if (events.length && !IU.owns(career)) top.appendChild(alertBtn('📰', events[0].title || 'Something happened', `${events.length > 1 ? events.length + ' stories need' : 'A story needs'} your call`, 'sun', () => eventsFlow())); // [intl] club stories wait until the international event is over
    for (const a of (hub.alerts || []).filter((x) => x.kind !== 'event').slice(0, 3)) {
      top.appendChild(alertBtn(alertIcon(a.kind), a.text, '', a.kind === 'injury' || a.kind === 'board' ? '' : 'teal', () => alertGo(a)));
    }
    if (top.childNodes.length) grid.appendChild(top);
    grid.appendChild(standingsCard(hub));
    grid.appendChild(newsCard(hub));
  }
  let lastRecap = null;

  const alertIcon = (k) => ({ injury: '🩹', offer: '✉️', contract: '✍', draft: '🎓', lineup: '📋', sponsor: '🤝', board: '🏛', roster: '👥' }[k] || '❗');
  function alertBtn(ic, title, text, cls, fn) {
    const b = el('button', `cr-alert ${cls}`, [el('span', '', ic), el('div', '', [el('b', '', title), text ? el('span', '', text) : null]), el('span', 'go', '›')]);
    b.type = 'button'; b.addEventListener('click', () => { host.sfx?.click?.(); fn(); });
    return b;
  }
  function alertGo(a) {
    const r = career.role;
    const map = { offer: r === 'coach' ? ['office'] : ['deals'], sponsor: r === 'coach' ? ['office'] : ['deals'], contract: r === 'coach' ? ['team', 'roster'] : ['deals'],
      lineup: ['team', 'lineup'], roster: ['team', 'roster'], draft: ['market', 'draft'], board: ['office'], injury: r === 'coach' ? ['team', 'roster'] : ['me'] };
    if (a.action === 'offers' || (a.kind === 'offer' && r === 'player' && (C.getOffers(career) || []).length && career.phase !== 'regular')) { offersList(false); return; }
    if (/drill/i.test(a.text || '')) { ctx.go('train'); return; }
    if (a.action === 'sponsors') { ctx.go(career.role === 'coach' ? 'office' : 'deals'); return; } // [deals] coach: Office > Partners
    if (a.action === 'jobs') { jobOffers(); return; }
    if (a.action === 'contracts') { ctx.go('team', 'roster'); return; }
    const m = map[a.kind];
    if (m) ctx.go(m[0], m[1]);
  }

  function nextMatchCard(hub) {
    if (IU.owns(career)) return IU.phaseCard(ctx, hub); // [intl] the international event replaces the club match card
    const fx = hub.nextFixture;
    if (fx) {
      const c = card(fx.stageLabel || 'Next match', [], fx.stage === 'final' ? 'sun' : '', fx.week ? `Week ${fx.week}` : '');
      const opp = fx.opponent || {};
      const me = hub.team || {};
      let oppTeam = null; try { oppTeam = C.getTeam(career, fx.opponentId); } catch { /* ignore */ }
      const hero = el('div', 'cr-hero', [
        el('div', 'cr-side', [jersey(me, 74, hub.player?.num ?? 1), el('b', '', me.abbr || me.name || 'You'), el('span', '', `OVR ${me.ovr ?? '–'} · ${me.record || ''}`)]),
        el('div', 'cr-vs', 'VS'),
        el('div', 'cr-side', [jersey({ ...opp, style: oppTeam?.style, liberoColor: oppTeam?.liberoColor }, 74, 1), el('b', '', opp.abbr || opp.name || ''), el('span', '', `OVR ${opp.ovr ?? '–'} · ${opp.record || ''}`)]),
      ]);
      c.appendChild(hero);
      const line = [fx.stage !== 'final' ? fx.seriesText : '', fx.rivalry ? '🔥 Rivalry' : '', fx.stage === 'final' ? '' : fx.userHome ? 'Home' : 'Away', fx.venueName].filter(Boolean).join(' · ');
      c.appendChild(el('p', 'cr-dim center', line));
      if (fx.note) c.appendChild(el('p', 'cr-dim center', fx.note));
      const acts = el('div', 'cr-acts');
      acts.append(B(fx.stage === 'final' ? '🏆 Play the final' : '▶ Play match', 'big primary', () => startMatchDay()),
        B('⏩ Simulate', 'big', () => simulateFixture(fx)));
      c.appendChild(acts);
      return c;
    }
    const c = card(phaseTitle(hub), [], 'teal');
    c.appendChild(el('p', '', phaseText(hub)));
    const acts = el('div', 'cr-acts');
    const actions = (hub.actions || []).filter((a) => a.id !== 'play' && a.id !== 'sim');
    if (career.phase === 'offseason-review') acts.appendChild(B('🏅 Season review', 'big primary', () => seasonEnd()));
    for (const a of actions.slice(0, 3)) acts.appendChild(B(a.label || a.id, a.primary && career.phase !== 'offseason-review' ? 'big primary' : 'big', () => runAction(a)));
    if (!actions.length && career.phase !== 'offseason-review') acts.appendChild(B('Next ▶', 'big primary', () => advanceAndRecap()));
    c.appendChild(acts);
    return c;
  }
  function phaseTitle(hub) {
    const ph = career.phase;
    if (ph === 'offseason-review') return 'Season over';
    if (ph === 'offseason-draft') return 'Draft week';
    if (ph === 'offseason-freeagency') return 'Free agency';
    if (ph === 'preseason') return `Season ${hub.season} is coming`;
    if (ph === 'playoffs' || ph === 'final') return 'Playoffs';
    return 'This week';
  }
  function phaseText(hub) {
    const ph = career.phase;
    if (ph === 'offseason-review') return 'The champion is crowned and the awards are in. See the season review, then head into the offseason.';
    if (ph === 'offseason-draft') return career.role === 'coach' ? 'The college class is on the board. Scout prospects and make your picks in Market › Draft.' : 'The league drafts its new class. Your next season is getting closer.';
    if (ph === 'offseason-freeagency') return career.role === 'coach' ? 'Contracts expired. Re-sign your key players and bid for free agents in Market.' : 'Contracts are up around the league. Check Deals for offers.';
    if (ph === 'preseason') return 'Train up, check your deals, then start the new season.';
    return 'No match for your team this week.';
  }
  function runAction(a) {
    switch (a.id) {
      case 'play': return startMatchDay();
      case 'sim': { const fx = C.nextFixture(career); return fx ? simulateFixture(fx) : advanceAndRecap(); }
      case 'advance': return advanceAndRecap();
      case 'choose-team': return coachTeamPick(null, true);
      case 'offers': return career.role === 'coach' ? jobOffers() : offersList(false);
      case 'event': return eventsFlow();
      case 'draft': return career.role === 'coach' ? ctx.go('market', 'draft') : draftResults();
      case 'jobs': return jobOffers();
      case 'end-career': return act(() => C.endCareer(career));
      case 'free-agents': return career.role === 'coach' ? ctx.go('market', 'fa') : ctx.go('deals');
      case 'new-career': return startScreen();
      default: return advanceAndRecap();
    }
  }

  function playerCard(pl) {
    const c = card('You', [], '', pl.role ? tag(pl.role, pl.starting ? 'sun' : 'coral') : '');
    const topRow = el('div', 'cr-row2', [ovr(pl.ovr, true), el('div', '', [el('b', '', pl.name || ''), el('div', 'cr-dim', `${POS_LONG[pl.pos] || pl.pos} · Age ${pl.age}`),
      pl.injury ? el('div', 'cr-down', '🩹 ' + pl.injury) : null])]);
    c.appendChild(topRow);
    const bars = el('div', 'cr-bars');
    const addBar = (k, v, style) => { bars.append(el('span', 'k', k), bar(pct(v), style), el('span', 'v', String(Math.round(v ?? 0)))); };
    addBar('Energy', pl.energy, pl.energy < 35 ? 'coral' : '');
    addBar('Morale', pl.morale, 'sun');
    addBar('Rep', pl.reputation, 'hot');
    addBar('Coach trust', pl.coachTrust, '');
    c.appendChild(bars);
    c.appendChild(el('div', 'cr-tags', [pl.contract?.label ? tag('✍ ' + pl.contract.label, 'cream') : null, pl.sponsorsCount ? tag(`🤝 ${pl.sponsorsCount} sponsor${pl.sponsorsCount > 1 ? 's' : ''}`, 'teal') : null,
      pl.hofLabel ? tag('🏛 ' + pl.hofLabel) : null]));
    c.lastChild.style.marginTop = '8px';
    return c;
  }

  function coachCard(co, hub) {
    const c = card('The board', [], '', co.jobSecurity ? tag(co.jobSecurity, /Hot/.test(co.jobSecurity) ? 'coral' : /Warm/.test(co.jobSecurity) ? 'sun' : 'teal') : '');
    c.appendChild(el('div', 'cr-stats', [stat(`${Math.round(co.boardConfidence ?? 0)}%`, 'Confidence'), stat(hub.team?.ovr ?? '–', 'Team OVR'), stat(C.formatMoney(co.capRoom ?? 0), 'Cap room')]));
    c.appendChild(bar(pct(co.boardConfidence), co.boardConfidence < 35 ? 'coral' : 'hot', null, true));
    c.lastChild.style.margin = '8px 0';
    if (co.expectation) c.appendChild(el('p', 'cr-dim', `🎯 ${co.expectation.label}: ${co.expectation.goal || ''}`));
    c.appendChild(el('div', 'cr-tags', [tag(`🏋 ${co.drillsLeft ?? 0} drills left`, 'sun'), co.scoutPoints != null ? tag(`🔭 ${co.scoutPoints} scout pts`, 'teal') : null, hub.team?.chemistry != null ? tag(`🤝 Chemistry ${Math.round(hub.team.chemistry)}`, 'cream') : null]));
    return c;
  }

  function standingsCard(hub) {
    const c = card('Standings', [], '', B('All ›', 'small ghost', () => ctx.go('league', 'standings')));
    const rows = hub.standingsTop || [];
    const tbl = el('table', 'cr-table');
    tbl.appendChild(el('tr', '', [el('th', '', '#'), el('th', '', 'Team'), el('th', '', 'W'), el('th', '', 'L'), el('th', '', 'Pts')]));
    for (const r of rows.slice(0, 6)) {
      const tr = el('tr', r.isUser ? 'me' : '');
      const nameTd = el('td', 't'); nameTd.append(chip(r.colors, 'sm'), r.abbr || r.name || '');
      tr.append(el('td', 'n', String(r.rank ?? '')), nameTd, el('td', '', String(r.wins ?? 0)), el('td', '', String(r.losses ?? 0)), el('td', '', String(r.leaguePoints ?? '')));
      tbl.appendChild(tr);
    }
    c.appendChild(tbl);
    return c;
  }

  function newsCard(hub) {
    const c = card('League news', [], '', B('More ›', 'small ghost', () => ctx.go('league', 'news')));
    const list = el('div', 'cr-news');
    const news = (hub.news || []).slice(0, 5);
    for (const n of news) list.appendChild(newsItem(n));
    if (!news.length) list.appendChild(el('p', 'cr-dim', 'Quiet week around the league.'));
    c.appendChild(list);
    return c;
  }

  // ------------------------------------------------------------------ story events
  function eventsFlow() {
    let evs = [];
    try { evs = C.getEvents(career) || []; } catch { /* ignore */ }
    const ev = evs[0];
    if (!ev) { rerender(); return; }
    ctx.modal(ev.title || 'Story', (body, close) => {
      body.appendChild(el('p', '', ev.text || ''));
      const list = el('div', 'cr-list');
      for (const ch of ev.choices || []) {
        list.appendChild(li({ title: ch.label, sub: ch.hint || '', right: el('span', 'num', '›'), onClick: () => {
          let r; try { r = C.chooseEvent(career, ev.id, ch.id); } catch (e) { console.error(e); }
          persist();
          body.replaceChildren(el('p', '', r?.text || 'Done.'), r?.effects?.length ? el('div', 'cr-tags', r.effects.map((x) => tag(x, /^-|−/.test(x) ? 'coral' : 'teal'))) : null,
            el('div', 'cr-acts', [B('OK', 'primary', () => { close(); rerender(); if ((C.getEvents(career) || []).length) eventsFlow(); })]));
        } }));
      }
      body.appendChild(list);
    }, { sticky: true });
  }

  // ------------------------------------------------------------------ player detail sheet
  function playerSheet(id, extra) {
    let p = null; try { p = C.getPlayer(career, id); } catch (e) { console.error(e); }
    if (!p) return;
    ctx.modal(`#${p.num ?? ''} ${p.name || ''}`, (body, close) => {
      body.appendChild(el('div', 'cr-row2', [ovr(p.ovr, true), el('div', '', [el('b', '', `${POS_LONG[p.pos] || p.pos} · Age ${p.age}`),
        el('div', 'cr-dim', [p.teamName, p.contract?.label].filter(Boolean).join(' · ')), p.potential ? el('div', 'cr-tags', [tag('Potential ' + p.potential, 'sun')]) : null])]));
      const bars = el('div', 'cr-bars'); bars.style.marginTop = '10px';
      for (const k of RATING_KEYS) {
        const v = p.ratings?.[k];
        if (v === undefined || v === null) continue;
        const shown = typeof v === 'number' ? Math.round(v * 10) / 10 : v;
        bars.append(el('span', 'k', RATING_LABELS[k]), bar((Number(v) || 0) / 10, Number(v) >= 8 ? 'sun' : ''), el('span', 'v', String(shown)));
      }
      body.appendChild(bars);
      if (p.traits?.length) body.appendChild(el('div', 'cr-tags', p.traits.map((t) => tag(t.name || t, 'teal'))));
      if (p.traits?.length) body.lastChild.style.marginTop = '8px';
      const st = p.stats?.season;
      if (st) body.appendChild(el('p', 'cr-dim', `This season: ${st.matches ?? 0} matches · ${st.kills ?? 0} kills · ${st.aces ?? 0} aces · ${st.blocks ?? 0} blocks · ${st.digs ?? 0} digs${st.assists ? ' · ' + st.assists + ' assists' : ''}`));
      if (p.morale != null) body.appendChild(el('p', 'cr-dim', `Morale ${Math.round(p.morale)} · Energy ${Math.round(p.energy ?? 0)}${p.injury ? ' · 🩹 ' + (p.injury.weeks ? p.injury.weeks + ' wk' : p.injury) : ''}`));
      if (extra) extra(body, close);
    });
  }

  // ------------------------------------------------------------------ match day
  function startMatchDay() {
    const fx = C.nextFixture(career);
    if (!fx) { advanceAndRecap(); return; }
    if (fx.stage === 'final') { finalHype(fx); return; }
    matchPreview(fx);
  }

  function finalHype(fx) {
    const hub = safeHub();
    let oppTeam = null; try { oppTeam = C.getTeam(career, fx.opponentId); } catch { /* ignore */ }
    const m = el('div', 'cr-moment win');
    m.append(confetti(18), el('div', 'kick', `Season ${career.season} · Championship Final`),
      el('h1', '', ['Championship Final', el('br'), 'at ', el('em', '', fx.venueName || 'the Coliseum')]),
      el('div', 'vsrow', [jersey(hub?.team || {}, 82, hub?.player?.num ?? 1), el('div', 'cr-vs', 'VS'), jersey({ ...(fx.opponent || {}), style: oppTeam?.style }, 82, 1)]),
      el('div', 'sub', `${hub?.team?.name || 'You'} vs ${fx.opponent?.name || ''}. One match. Tens of thousands of fans. The trophy goes home with the winner.`),
      el('div', 'btns', [B('Walk out ▶', 'big primary', () => matchPreview(fx)), B('Back', 'big ghost', () => rerender())]));
    host.show(m);
  }

  function matchPreview(fx) {
    const hub = safeHub();
    const opp = fx.opponent || {};
    let oppTeam = null; try { oppTeam = C.getTeam(career, fx.opponentId); } catch { /* ignore */ }
    const set = C.getSettings(career) || {};
    const m = el('div', 'cr-moment');
    m.append(el('div', 'kick', [fx.stageLabel || 'Match day', fx.seriesText && fx.stage !== 'final' ? ' · ' + fx.seriesText : ''].join('')),
      el('div', 'vsrow', [
        el('div', 'cr-hero', [el('div', 'cr-side', [jersey(hub?.team || {}, 82, hub?.player?.num ?? 1), el('b', '', hub?.team?.name || 'You'), el('span', '', `OVR ${hub?.team?.ovr ?? '–'} · ${hub?.team?.record || ''}`)])]),
        el('div', 'cr-vs', 'VS'),
        el('div', 'cr-hero', [el('div', 'cr-side', [jersey({ ...opp, style: oppTeam?.style }, 82, 1), el('b', '', opp.name || ''), el('span', '', `OVR ${opp.ovr ?? '–'} · ${opp.record || ''}`)])]),
      ]),
      el('div', 'sub', [fx.venue === 'coliseum' ? '🏟 ' : '📍 ', fx.venueName || (fx.userHome ? 'Home' : 'Away'), ' · ',
        career.role === 'player' ? `You play ${POS_LONG[hub?.player?.pos] || ''} (position lock)` : (set.coachLock ? `You play ${POS_LONG[set.coachLock]} (position lock)` : 'You control the whole team'),
        fx.userStarting === false && career.role === 'player' ? ' · Coach has you on the bench: you start this one if you play it.' : ''].join('')));
    const opts = el('div', 'btns');
    opts.appendChild(S(LENGTH_OPTS, set.matchLength || 'set25', (k) => { try { C.setSetting(career, 'matchLength', k); persist(); } catch { /* ignore */ } }));
    m.appendChild(opts);
    if (career.role === 'coach') {
      const lk = el('div', 'btns');
      lk.appendChild(S([['team', 'Full team'], ...POS_OPTS], set.coachLock || 'team', (k) => { try { C.setSetting(career, 'coachLock', k === 'team' ? null : k); persist(); } catch { /* ignore */ } }));
      m.appendChild(lk);
    }
    m.appendChild(el('div', 'btns', [B('▶ Play', 'big primary', () => playFixture(fx)), B('⏩ Simulate', 'big', () => simulateFixture(fx)), B('Back', 'big ghost', () => rerender())]));
    host.show(m);
  }

  function playFixture(fx) {
    let teams, cfg, humans;
    try { teams = C.matchTeams(career, fx); cfg = C.matchConfig(career, fx); humans = C.matchHumans(career, fx); }
    catch (e) { console.error(e); toast('This match could not start. Simulating it instead.'); simulateFixture(fx); return; }
    if (cfg.venue === 'coliseum' && host.hasVenue && !host.hasVenue('coliseum')) cfg = { ...cfg }; // renderer falls back to the indoor arena
    const h0 = humans?.[0] || { hid: 'me', team: 0, mode: 'team' };
    host.playMatch({
      teams, cfg, humans, myTeam: 0, mode: h0.mode,
      banner: fx.stage === 'final' ? `Championship Final · ${fx.venueName || 'the Coliseum'}` : (fx.stageLabel || ''),
      onEnd: (r) => afterReal(fx, teams, r),
      onQuit: (r) => quitMatch(fx, teams, r),
    });
  }

  function afterReal(fx, teams, r) {
    let res;
    try { res = C.recordUserMatch(career, fx.id, { winner: r.winner, sets: r.sets, setScores: r.setScores, stats: r.stats, pstats: r.pstats }); }
    catch (e) { console.error(e); res = { ok: false, reason: 'record failed' }; }
    if (res && res.ok === false) { toast('The result could not be recorded: ' + (res.reason || ''), 4); rerender(); return; }
    persist();
    resultScreen(fx, teams, { ...r, summary: res?.summary }, true);
  }

  function quitMatch(fx, teams, r) {
    const back = el('div', 'screen');
    const { p, body } = host.panel('Leave the match?');
    void back;
    body.appendChild(el('p', '', `Score so far: ${teams[0].abbr} ${r.sets[0]}-${r.sets[1]} sets, ${r.score[0]}-${r.score[1]} in this set.`));
    body.appendChild(el('p', 'cr-dim', 'Simulate finishes this match from the current score with the quick sim. Forfeit records a loss.'));
    const a = el('div', 'stack');
    a.append(B('Back to the match', 'big primary', () => host.resumeMatch?.()),
      B('⏩ Simulate the rest', 'big', () => { host.leaveMatch(); simulateFixture(fx, { from: { sets: r.sets, score: r.score, setScores: r.setScores } }); }),
      B('🏳 Forfeit (loss)', 'big red', () => { host.leaveMatch(); forfeit(fx, teams); }));
    body.appendChild(a);
    host.show(p);
  }

  function forfeit(fx, teams) {
    let cfg = {}; try { cfg = C.matchConfig(career, fx); } catch { /* ignore */ }
    const need = cfg.bestOf === 3 ? 2 : cfg.bestOf === 5 ? 3 : 1;
    const setScores = Array.from({ length: need }, (_, i) => [0, i === need - 1 && cfg.bestOf > 1 && i === 4 ? (cfg.lastPoints || 15) : (cfg.points || 25)]);
    const r = { winner: 1, sets: [0, need], score: [0, 0], setScores, stats: [{ kills: 0, aces: 0, blocks: 0, errors: 0, digs: 0 }, { kills: 0, aces: 0, blocks: 0, errors: 0, digs: 0 }], forfeit: true };
    let res; try { res = C.recordUserMatch(career, fx.id, r); } catch (e) { console.error(e); }
    persist();
    resultScreen(fx, teams, { ...r, summary: res?.summary || 'Forfeited.' }, false);
  }

  function simulateFixture(fx, opts) {
    let r;
    try { r = C.simulateUserMatch(career, fx.id, opts); } catch (e) { console.error(e); toast('The sim failed.'); return; }
    if (!r || r.ok === false) { toast(r?.reason || 'Could not simulate this match.'); rerender(); return; }
    persist();
    let teams = null; try { teams = [C.getTeam(career, career.userTeamId), C.getTeam(career, fx.opponentId)]; } catch { /* ignore */ }
    resultScreen(fx, teams, r, false);
  }

  function resultScreen(fx, teams, r, real) {
    const won = r.winner === 0;
    const hub = safeHub();
    const me = teams?.[0] || hub?.team || {}, opp = teams?.[1] || fx.opponent || {};
    const m = el('div', `cr-moment ${won ? 'win' : 'lose'}`);
    if (won) m.appendChild(confetti(fx.stage === 'final' ? 60 : 26));
    m.append(el('div', 'kick', [fx.stageLabel || 'Result', real ? ' · played' : ' · simulated'].join('')),
      el('h1', '', won ? (fx.stage === 'final' ? 'CHAMPIONS!' : 'WIN!') : (r.forfeit ? 'FORFEIT' : 'LOSS')),
      el('div', 'score', `${me.abbr || 'YOU'} ${r.sets?.[0] ?? 0}-${r.sets?.[1] ?? 0} ${opp.abbr || ''}`));
    if (r.setScores?.length) m.appendChild(el('div', 'sub', 'Sets: ' + r.setScores.map((s) => `${s[0]}-${s[1]}`).join(', ')));
    // key stats: your athlete (player role) or your team (coach role)
    const keys = el('div', 'cr-keys');
    const line = myLine(teams, r);
    const src = line || r.stats?.[0] || {};
    for (const [k, n] of [['kills', 'Kills'], ['aces', 'Aces'], ['blocks', 'Blocks'], ['digs', 'Digs'], ['assists', 'Assists'], ['errors', 'Errors']]) {
      if (src[k] === undefined || (k === 'assists' && !src[k])) continue;
      keys.appendChild(el('div', 'cr-key', [el('b', '', String(src[k])), el('span', '', n)]));
    }
    if (keys.childNodes.length) m.append(el('div', 'sub', line ? 'Your line' : `${me.abbr || 'Team'} stats`), keys);
    if (r.summary) m.appendChild(el('div', 'sub', r.summary));
    if (r.topPerformers?.length) m.appendChild(el('div', 'sub', '⭐ ' + r.topPerformers.slice(0, 2).map((t) => `${t.name}: ${t.line}`).join(' · ')));
    m.appendChild(el('div', 'btns', [B('Continue ▶', 'big primary', () => {
      if (fx.stage === 'final' && won) celebrate(fx); else advanceAndRecap();
    })]));
    host.show(m);
  }

  // The user's own pstats line in a real match (player role: your athlete; coach: none, team stats are shown).
  function myLine(teams, r) {
    if (career.role !== 'player' || !r.pstats?.length || !teams?.[0]?.careerIds) return null;
    const ri = teams[0].careerIds.indexOf(career.userPlayerId);
    if (ri < 0) return null;
    const ps = Array.isArray(r.pstats[0]) ? r.pstats[0][ri] : r.pstats[ri];
    return ps || null;
  }

  function celebrate(fx) {
    const hub = safeHub();
    const m = el('div', 'cr-moment win');
    m.append(confetti(80), el('div', 'cr-trophy', '🏆'), el('div', 'kick', `Season ${career.season} champions`),
      el('h1', '', [el('em', '', hub?.team?.name || 'You'), el('br'), 'win it all!']),
      el('div', 'sub', `The ${fx.venueName || 'Coliseum'} erupts. ${career.role === 'player' ? 'Your name is on the trophy.' : 'Your system, your players, your title.'}`),
      el('div', 'btns', [B('Season review ▶', 'big primary', () => advanceAndRecap())]));
    host.show(m);
  }

  // ------------------------------------------------------------------ advance a week + recap
  function advanceAndRecap() {
    const before = career.phase;
    let r;
    try { r = C.advanceWeek(career); } catch (e) { console.error(e); toast('Could not advance the career.'); rerender(); return; }
    persist();
    const after = career.phase;
    try { if (IU.afterAdvance(ctx, before, after)) { lastRecap = null; tab = 'home'; return; } } catch (e) { console.error(e); } // [intl] call-ups, opening, medal ceremony
    if (after === 'offseason-review' && before !== 'offseason-review') { seasonEnd(); return; }
    if (after === 'preseason' && before !== 'preseason') { newSeasonMoment(r); return; }
    const evs = (r?.events || []).filter((e) => e && e.text);
    const order = evs.filter((e) => e.tone !== 'info').concat(evs.filter((e) => e.tone === 'info'));
    lastRecap = evs.length ? { title: before === 'playoffs' ? 'Playoff round-up' : before === 'regular' ? 'Around the league' : 'Update', events: order, season: career.season, week: career.week, phase: career.phase } : null;
    tab = 'home';
    rerender(true);
    // a new story that needs a decision opens by itself (once per week)
    let pend = []; try { pend = C.getEvents(career) || []; } catch { /* ignore */ }
    if (pend.length && !IU.owns(career)) eventsFlow(); // [intl] not during the international event
  }

  function seasonEnd() { seasonEndScreen(ctx, () => { advanceAndRecap(); }); }

  function newSeasonMoment() {
    const hub = safeHub();
    const m = el('div', 'cr-moment');
    m.append(el('div', 'kick', 'A new season'), el('h1', '', ['Season ', el('em', '', String(career.season))]),
      el('div', 'sub', hub?.subline || 'New rosters, new rookies, same goal: the Coliseum.'),
      el('div', 'btns', [B('To the hub ▶', 'big primary', () => rerender(true))]));
    host.show(m);
  }

  function newsItem(n) {
    const ic = { good: '✅', bad: '⚠️', info: '📣' }[n.tone] || '📣';
    const kindIc = { result: '🏐', trade: '🔁', injury: '🩹', offer: '✉️', sponsor: '🤝', award: '🏅', board: '🏛', draft: '🎓', contract: '✍', retire: '👋', playoff: '🏆' }[n.kind];
    return el('div', 'cr-new', [el('span', 'ic', kindIc || ic), el('div', '', [el('span', '', n.text || '')])]);
  }

  function draftResults() {
    let b = null; try { b = C.getDraftBoard(career); } catch { /* ignore */ }
    ctx.modal(`Season ${b?.season ?? career.season} draft`, (body) => {
      const l = el('div', 'cr-list');
      for (const o of (b?.order || []).filter((x) => x.playerId).slice(0, 24)) {
        let p = null; try { p = C.getPlayer(career, o.playerId); } catch { /* ignore */ }
        l.appendChild(li({ left: [el('span', 'cr-pos', String(o.pick))], title: `${o.abbr}: ${p?.name || ''}`, sub: p ? `${POS_LONG[p.pos] || p.pos} · Age ${p.age} · ${p.college?.name || p.college || ''}` : `Round ${o.round}`,
          right: p ? ovr(p.ovr) : null, cls: o.teamId === career.userTeamId ? 'me' : '' }));
      }
      if (!l.childNodes.length) l.appendChild(el('p', 'cr-empty', 'The picks come in when the week is played. Tap continue on the hub to run the draft.'));
      body.appendChild(l);
    });
  }

  // ------------------------------------------------------------------ menu, coach job offers, retirement
  function menuSheet() {
    ctx.modal('Menu', (body, close) => {
      const set = C.getSettings(career) || {};
      body.appendChild(host.row('Your matches', S(LENGTH_OPTS, set.matchLength || 'set25', (k) => { C.setSetting(career, 'matchLength', k); persist(); })));
      body.appendChild(host.row('Difficulty', S(DIFF_OPTS, set.difficulty || 'normal', (k) => { C.setSetting(career, 'difficulty', k); persist(); })));
      if (career.role === 'coach') body.appendChild(host.row('In matches', S([['team', 'Full team'], ...POS_OPTS], set.coachLock || 'team', (k) => { C.setSetting(career, 'coachLock', k === 'team' ? null : k); persist(); })));
      body.appendChild(el('p', 'cr-dim', `Autosaves to slot ${slot} after every change.`));
      const a = el('div', 'stack');
      a.append(B('Game settings', 'big', () => { close(); host.settings(() => rerender()); }),
        B('How to play', 'big', () => { close(); host.howTo(() => rerender()); }),
        B('Career menu (slots)', 'big', () => { close(); persist(); startScreen(); }),
        B('Quit to title', 'big red', () => { close(); quitToTitle(); }));
      body.appendChild(a);
    });
  }
  function quitToTitle() { persist(); career = null; host.home(); }

  function jobOffers() {
    let offers = [];
    try { offers = C.getJobOffers(career) || []; } catch { /* ignore */ }
    const { p, body } = host.panel(career.role === 'player' ? 'Coaching offers' : 'Job offers', () => rerender());
    if (!offers.length) body.appendChild(el('p', 'cr-empty', 'No job offers right now.'));
    const list = el('div', 'cr-list');
    for (const o of offers) {
      list.appendChild(li({ left: [jersey(o, 44, 1)], title: o.teamName, sub: `${o.expectation?.label || o.expectation || ''} · ${o.years} yr · OVR ${o.ovr ?? '–'}${o.text ? ' · ' + o.text : ''}`,
        right: B('Take job', 'small primary', () => { const r = act(() => C.acceptJobOffer(career, o.id)); if (r?.ok !== false) { tab = 'home'; rerender(true); } }) }));
    }
    body.appendChild(list);
    if (career.role === 'player') body.appendChild(el('div', 'actions', [B('Hang it up for good', 'big red', () => { act(() => C.endCareer(career)); })]));
    host.show(p);
  }
  ctx.jobOffers = jobOffers;

  function retiredScreen() {
    let hof = null; try { hof = C.getHallOfFame(career, career.userPlayerId); } catch { /* ignore */ }
    const m = el('div', 'cr-moment');
    m.append(el('div', 'kick', 'Career over'), el('h1', '', ['Thanks for ', el('em', '', 'the memories')]),
      el('div', 'sub', hof ? `Hall of Fame score ${Math.round(hof.score || 0)} · ${hof.label || ''}` : 'Your playing days are done.'),
      el('div', 'btns', [B('Records & history', 'big', () => { tab = 'league'; sub.league = 'history'; rerender(true); }), B('Career menu', 'big primary', () => startScreen())]));
    host.show(m);
  }

  return { open, get career() { return career; } };
}
