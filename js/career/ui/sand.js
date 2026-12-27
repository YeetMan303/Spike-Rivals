// Spikeline Volleyball: SAND TOUR career screens. screens.js hands over here when the player picks "Sand tour" for a
// new career, or loads a slot that holds one (career.mode === 'sand'). All logic lives in js/career/beach/index.js.
//
// Flow: create your beach athlete (role, country, look) -> turning pro: pick one of three partners -> the shell (top bar,
// tab rail: Home, Tour, Partner, Train, Deals, Rank) -> each stop: travel or rest, then round by round (qualifier,
// pools, quarters, semis, medal matches) with a match preview (weather + notes) -> Play in 3D (real beach engine) or
// Simulate -> result -> ... -> the Tour Finals at Sunset Sands Stadium -> season review -> offseason -> next season.
// Autosave after every action (shared slots via js/career/index.js save()).
import * as SB from '../beach/index.js';
import { SKIN_TONES, HAIR_STYLES, HAIR_STYLE_NAMES, HAIR_COLORS, heightBounds, randomPlayer, makeRng, RATING_KEYS, RATING_LABELS } from '../../data/teams.js';
import { drawPlayerFigure } from '../../ui/teambuilder.js';
import { el, button, segs, chip, jersey, ovr, bar, stat, card, tag, li, modal, confetti, pct, moneyLines } from './widgets.js';
import { renderDeals } from './deals.js'; // [deals]
import * as SIU from './intlsand.js'; // [intl] the national-team beach event (Global Summit Games Beach)

const LENGTH_OPTS = Object.entries(SB.SAND_LENGTHS).map(([k, v]) => [k, v.label]);
const DIFF_OPTS = [['easy', 'Easy'], ['normal', 'Normal'], ['pro', 'Pro']];
const ROLE_OPTS = [['defender', 'Defender'], ['blocker', 'Blocker']];
const STARS = (n) => '★'.repeat(n) + '☆'.repeat(Math.max(0, 3 - n));
const WIND_IC = ['🍃', '🍃', '💨', '🌪️'];
const HEAT_IC = ['⛅', '🌤️', '☀️', '🔥'];
const SAND_WORD = { soft: 'Soft sand', firm: 'Firm sand', deep: 'Deep sand' };
const add = (node, ...kids) => { for (const k of kids) if (k !== null && k !== undefined && k !== false) node.append(k); return node; }; // append, skipping empty slots
let cssDone = false;
function loadCss() {
  if (cssDone || typeof document === 'undefined') return;
  cssDone = true;
  try { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = new URL('./sand.css?v=sand-1', import.meta.url).href; document.head.appendChild(l); } catch { /* styling only */ }
}

/**
 * @param host  the career host from main.js (panel, show, toast, playMatch, ...)
 * @param opts  { back: () => void (career start screen), save: (career, slot) => {ok}, lastKey: string }
 */
export function createSandUi(host, opts = {}) {
  loadCss();
  let career = null, slot = 1, tab = 'home';
  const sub = {};
  let mainEl = null, shellEl = null;
  const scrollMem = {};
  let lastRecap = null;
  const B = (text, cls, fn) => button(host, text, cls, fn);
  const S = (o, v, fn) => segs(host, o, v, fn);
  const toast = (t, s) => host.toast?.(t, s);
  const flagOf = (cid) => SB.COUNTRIES.find((x) => x.id === cid)?.flag || '🏳️';
  const countryOf = (cid) => SB.COUNTRIES.find((x) => x.id === cid)?.name || cid;
  const roleLabel = (r) => SB.ROLES[r]?.label || r;
  const showN = (n) => { if (n) n.classList.add('sand'); host.show(n); };

  function persist() {
    if (!career) return;
    try {
      const r = opts.save ? opts.save(career, slot) : null;
      if (r && r.ok === false) toast('Could not save: ' + (r.reason || 'storage is full or blocked'));
      localStorage.setItem(opts.lastKey || 'spikeline.career.last', String(slot));
    } catch { /* storage blocked: the career still runs this session */ }
  }
  function act(fn, okText) {
    let res;
    try { res = fn(); } catch (e) { console.error(e); toast('Something went wrong there.'); return { ok: false }; }
    if (res && res.ok === false) { toast(res.reason || 'Not possible right now.'); return res; }
    persist();
    if (okText) toast(typeof okText === 'function' ? okText(res) : okText, 3);
    rerender();
    return res;
  }
  const hubOf = () => { try { return SB.getHub(career); } catch (e) { console.error(e); return null; } };
  const mdl = (title, build, o) => modal(shellEl || document.querySelector('#ui') || document.body, title, build, o);
  const sictx = () => ({ career, host, B, S, toast, persist, rerender: () => { tab = 'home'; rerender(true); }, advance: () => advanceRecap(), show: showN, review: () => seasonReview(), go }); // [intl]

  // ------------------------------------------------------------------ create
  const draft = { division: 'girls', matchLength: 'b21', difficulty: 'normal', name: '', role: 'defender', country: 'USA', num: 7, look: null };
  function create(n) {
    slot = n; career = null;
    const { p, body } = host.panel('New sand career', () => opts.back?.());
    p.classList.add('sand');
    body.appendChild(el('p', 'cr-dim', `The ${SB.TOUR_NAME}: 12 stops around the world, a world ranking, prize money and one partner to live or die with. The top 8 pairs of the season race play the ${SB.FINALS_NAME} at ${SB.FINALS_VENUE}.`));
    body.appendChild(host.row('Tour', S([['boys', "Men's tour"], ['girls', "Women's tour"]], draft.division, (k) => { draft.division = k; draft.look = null; })));
    body.appendChild(host.row('Your matches', S(LENGTH_OPTS, draft.matchLength, (k) => { draft.matchLength = k; })));
    body.appendChild(host.row('Difficulty', S(DIFF_OPTS, draft.difficulty, (k) => { draft.difficulty = k; })));
    body.appendChild(el('div', 'actions', [B('Create your athlete ▶', 'big primary', () => athlete())]));
    showN(p);
  }

  function freshLook() {
    const rp = randomPlayer(draft.role === 'blocker' ? 'MB' : 'L', makeRng((Date.now() ^ (Math.random() * 1e9)) >>> 0), draft.division);
    draft.look = { ...rp.look };
    const [lo, hi] = heightBounds(draft.division);
    draft.look.height = Math.round((draft.role === 'blocker' ? lo + (hi - lo) * 0.75 : lo + (hi - lo) * 0.4) * 100) / 100;
    if (!draft.name) draft.name = rp.name.replace(/^(\w)\. /, (m, a) => a + 'ay ');
  }
  const kitOf = (cid) => { const k = { USA: ['#2A5BD7', '#FFF4E0', '#FF5A4E'], BRA: ['#FFD23F', '#1E8C4E', '#1B1033'] }[cid] || ['#FF5A4E', '#FFF4E0', '#1B1033']; return { colors: { primary: k[0], secondary: k[1], accent: '#FFD23F', number: k[0] === '#FFD23F' ? '#1B1033' : '#FFF4E0', shorts: k[2] }, liberoColor: '#19C3B1', style: 'side', abbr: cid }; };

  function athlete() {
    if (!draft.look) freshLook();
    const { p, body } = host.panel('Your beach athlete', () => create(slot));
    p.classList.add('sand');
    const wrap = el('div', 'cr-make');
    const fig = el('div', 'fig');
    const cv = document.createElement('canvas'); cv.width = 240; cv.height = 380;
    const figName = el('b', '', '');
    fig.append(cv, figName);
    const form = el('div', 'cr-form');
    wrap.append(fig, form);
    body.appendChild(wrap);
    const redraw = () => {
      const g = cv.getContext('2d'); g.clearRect(0, 0, cv.width, cv.height);
      try { drawPlayerFigure(g, kitOf(draft.country), { name: draft.name, num: draft.num, pos: draft.role === 'blocker' ? 'OH' : 'S', look: draft.look }, { x: 30, y: 6, w: 180, h: 368 }); } catch (e) { console.error(e); }
      figName.textContent = `${flagOf(draft.country)} #${draft.num} ${draft.name || 'Your name'}`;
    };
    const name = el('input', 'inp'); name.maxLength = 22; name.placeholder = 'Your name'; name.value = draft.name; name.style.width = '210px';
    name.addEventListener('input', () => { draft.name = name.value; redraw(); });
    form.appendChild(host.row('Name', name));
    const roleNote = el('p', 'cr-dim', SB.ROLES[draft.role].desc);
    form.appendChild(host.row('Role', S(ROLE_OPTS, draft.role, (k) => { draft.role = k; roleNote.textContent = SB.ROLES[k].desc; redraw(); })));
    form.appendChild(roleNote);
    const sel = el('select', 'inp sb-select');
    for (const co of SB.COUNTRIES) { const o = el('option', '', `${co.flag} ${co.name}`); o.value = co.id; if (co.id === draft.country) o.selected = true; sel.appendChild(o); }
    sel.addEventListener('change', () => { draft.country = sel.value; redraw(); });
    form.appendChild(host.row('Country', sel));
    form.appendChild(el('p', 'cr-dim', 'Pairs represent one country: your partners come from your country.'));
    const num = el('input', 'inp'); num.type = 'number'; num.min = '1'; num.max = '99'; num.value = String(draft.num); num.style.width = '84px';
    num.addEventListener('input', () => { const v = Math.round(+num.value); if (v >= 1 && v <= 99) { draft.num = v; redraw(); } });
    form.appendChild(host.row('Number', num));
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
    draft.look.height = Math.min(hHi, Math.max(hLo, draft.look.height || 1.85));
    const hr = el('input', 'cr-range'); hr.type = 'range'; hr.min = String(Math.round(hLo * 100)); hr.max = String(Math.round(hHi * 100)); hr.step = '1'; hr.value = String(Math.round(draft.look.height * 100));
    const hOut = el('b', 'cr-money', '');
    const hText = () => { const m = draft.look.height; const inch = Math.round(m / 0.0254); hOut.textContent = `${m.toFixed(2)} m · ${Math.floor(inch / 12)}'${inch % 12}"`; };
    hr.addEventListener('input', () => { draft.look.height = +hr.value / 100; hText(); redraw(); });
    hText();
    form.appendChild(host.row('Height', hr, hOut));
    const a = el('div', 'actions');
    a.append(B('🎲 Random look', 'big', () => { draft.look = null; draft.name = ''; freshLook(); athlete(); }),
      B('Turn pro ▶', 'big primary', () => {
        const nm = (draft.name || '').trim();
        if (nm.length < 2) { toast('Give your athlete a name first.'); return; }
        const seed = Number.isInteger(globalThis.__slCareerSeed) ? globalThis.__slCareerSeed : (Date.now() ^ (Math.random() * 1e9)) >>> 0;
        try { career = SB.newSandCareer({ seed, division: draft.division, matchLength: draft.matchLength, difficulty: draft.difficulty, player: { name: nm, role: draft.role, country: draft.country, num: draft.num, look: { ...draft.look } } }); }
        catch (e) { console.error(e); toast('Could not start the career.'); return; }
        tab = 'home'; persist(); startOffers();
      }));
    body.appendChild(a);
    redraw();
    showN(p);
  }

  // ------------------------------------------------------------------ turning pro: pick a partner
  function startOffers() {
    let offers = [];
    try { offers = SB.getStartOffers(career) || []; } catch (e) { console.error(e); }
    if (!offers.length) { rerender(true); return; }
    const me = SB.getMe(career);
    const { p, body } = host.panel('Turning pro: pick your partner');
    p.classList.add('sand');
    body.appendChild(el('p', 'cr-dim', `${me?.college?.name || 'College'}: ${me?.college?.line || ''} Three ${countryOf(me?.country)} players want to team up with you.`));
    const grid = el('div', 'cr-choices sb-offers');
    const kind = { star: ['🌟', 'The veteran star', 'coral'], college: ['🎓', 'Your college partner', 'teal'], pro: ['💪', 'The steady pro', 'sun'] };
    for (const o of offers) {
      const k = kind[o.kind] || ['🤝', 'Partner', 'teal'];
      const c = el('div', 'cr-choice sb-offer');
      const cv = document.createElement('canvas'); cv.width = 104; cv.height = 168; cv.className = 'sb-fig';
      try { drawPlayerFigure(cv.getContext('2d'), kitOf(o.country), { name: o.name, num: o.num, pos: o.role === 'blocker' ? 'OH' : 'S', look: o.look }, { x: 10, y: 2, w: 84, h: 164 }); } catch { /* decoration */ }
      c.append(el('div', 'cr-tags', [tag(`${k[0]} ${k[1]}`, k[2])]), el('div', 'cr-row2', [cv, el('div', 'sb-oinfo', [el('b', 't', o.name), el('div', 'cr-dim', `${roleLabel(o.role)} · Age ${o.age}`),
        el('div', 'cr-tags', [tag(`OVR ${o.ovr}`, 'cream'), tag(`🤝 ${o.chemistry} chemistry`, 'teal'), ...o.traits.map((t) => tag(t))])])]),
      el('span', 'cr-dim', o.pitch));
      c.appendChild(el('div', 'cr-acts', [B('Team up 🤝', 'primary', () => {
        const r = act(() => SB.acceptStartOffer(career, o.id));
        if (r?.ok !== false) welcome(o.name);
      })]));
      grid.appendChild(c);
    }
    body.appendChild(grid);
    showN(p);
  }

  function welcome(name) {
    const hub = hubOf();
    const m = el('div', 'cr-moment win sb-moment');
    add(m, confetti(30), el('div', 'kick', 'New pair'), el('h1', '', [`${hub?.me?.name?.split(' ').pop() || 'You'} & `, el('em', '', name.split(' ').pop())]),
      el('div', 'sub', `${hub?.nextStop ? `First stop: ${hub.nextStop.name} in ${hub.nextStop.city}.` : ''} Rookies start unranked: expect qualifiers, sunburn and long flights.`),
      el('div', 'btns', [B('To the hub ▶', 'big primary', () => rerender(true))]));
    showN(m);
  }

  // ------------------------------------------------------------------ load / resume
  function resume(c, n) {
    career = c; slot = n; tab = 'home';
    if (career.user?.startOffers?.length && !hubOf()?.pair) { startOffers(); return; }
    rerender(true);
  }

  // ------------------------------------------------------------------ shell
  const TABS = [['home', '🏠', 'Home'], ['tour', '🗺️', 'Tour'], ['partner', '🤝', 'Partner'], ['train', '🏋', 'Train'], ['deals', '💼', 'Deals'], ['rank', '🏆', 'Rank']];
  function rerender(resetScroll = false) {
    if (!career) return;
    if (career.phase === 'retired' && tab === 'home') { retiredScreen(); return; }
    const hub = hubOf();
    if (!hub) { toast('This career could not be shown.'); opts.back?.(); return; }
    if (mainEl && !resetScroll) scrollMem[tab] = mainEl.scrollTop;
    const shell = el('div', 'cr-shell sand');
    const top = el('div', 'cr-top');
    top.append(hub.pair ? chip(hub.pair.colors, 'lg') : el('span', 'cr-chip lg'),
      el('div', 'cr-tname', [el('b', '', hub.pair ? `${hub.me?.flag || ''} ${hub.pair.name}` : `${hub.me?.flag || ''} ${hub.me?.name || ''}`), el('span', '', `Season ${hub.season} · ${hub.phaseLabel}${hub.event ? ' · ' + hub.event.name : ''}`)]),
      el('span', 'cr-pill rec', hub.rank ? `#${hub.rank}` : 'Unranked'),
      el('span', 'cr-pill money', '💰 ' + hub.money.label));
    const menuB = el('button', 'cr-menu', '☰'); menuB.type = 'button'; menuB.setAttribute('aria-label', 'Menu');
    menuB.addEventListener('click', () => { host.sfx?.click?.(); menuSheet(); });
    top.appendChild(menuB);
    const rail = el('div', 'cr-rail');
    const badges = { partner: hub.alerts.filter((a) => a.kind === 'partner').length, deals: hub.alerts.filter((a) => a.kind === 'sponsor').length };
    for (const [k, ic, label] of TABS) {
      const b = el('button', `cr-tab${k === tab ? ' on' : ''}`, [el('span', 'ic', ic), el('span', '', label)]);
      b.type = 'button'; b.dataset.tab = k;
      if (badges[k]) b.appendChild(el('span', 'dot', String(badges[k])));
      b.addEventListener('click', () => { host.sfx?.click?.(); if (tab !== k) { scrollMem[tab] = mainEl?.scrollTop || 0; tab = k; rerender(); } });
      rail.appendChild(b);
    }
    const main = el('div', 'cr-main');
    shell.append(top, rail, main);
    shellEl = shell; mainEl = main;
    try { ({ home: homeTab, tour: tourTab, partner: partnerTab, train: trainTab, deals: dealsTab, rank: rankTab }[tab] || homeTab)(main, hub); }
    catch (e) { console.error(e); main.appendChild(el('p', 'cr-empty', 'This screen could not be drawn.')); }
    showN(shell);
    main.scrollTop = resetScroll ? 0 : (scrollMem[tab] || 0);
  }
  const go = (t, s) => { tab = t; if (s) sub[t] = s; rerender(true); };
  function subBar(key, list, cur) {
    return el('div', 'cr-sub', list.map(([k, label]) => {
      const b = el('button', `sg${k === cur ? ' on' : ''}`, label); b.type = 'button'; b.dataset.sub = k;
      b.addEventListener('click', () => { host.sfx?.click?.(); sub[key] = k; rerender(true); });
      return b;
    }));
  }

  // ------------------------------------------------------------------ widgets
  function condChips(cond) {
    if (!cond) return null;
    const arrow = cond.wind ? (cond.dir > 0 ? '→' : '←') : '';
    return el('div', 'sb-cond', [
      el('span', `sb-c w${cond.wind}`, [el('i', '', WIND_IC[cond.wind] || '🍃'), `${cond.windWord || ['Calm', 'Breezy', 'Windy', 'Gusty'][cond.wind]} ${cond.kmh ? cond.kmh + ' km/h' : ''} ${arrow}`]),
      el('span', `sb-c h${cond.heat}`, [el('i', '', HEAT_IC[cond.heat] || '☀️'), `${cond.heatWord || ''} ${cond.tempC ? cond.tempC + '°C' : ''}`]),
      el('span', 'sb-c sand', [el('i', '', '🏝️'), SAND_WORD[cond.sand] || 'Sand']),
    ]);
  }
  const pairJersey = (pair, px = 74, num = 1) => jersey({ colors: pair?.colors, style: pair?.style, abbr: pair?.abbr }, px, num);
  function pairSide(side) {
    return el('div', 'cr-side', [pairJersey(side, 74, side.players?.[0]?.num ?? 1), el('b', '', side.name || ''),
      el('span', '', `${side.rank ? 'World #' + side.rank : 'Unranked'} · OVR ${side.ovr}`), side.seed ? el('span', 'sb-seed', `Seed ${side.seed}`) : null]);
  }
  function newsItem(n) {
    const kindIc = { result: '🏐', injury: '🩹', sponsor: '🤝', award: '🏅', signing: '👫', retire: '👋', playoff: '🏆', league: '📣' }[n.kind];
    return el('div', 'cr-new', [el('span', 'ic', kindIc || { good: '✅', bad: '⚠️' }[n.tone] || '📣'), el('div', '', [el('span', '', n.text || '')])]);
  }
  function alertBtn(ic, title, text, cls, fn) {
    const b = el('button', `cr-alert ${cls}`, [el('span', '', ic), el('div', '', [el('b', '', title), text ? el('span', '', text) : null]), el('span', 'go', '›')]);
    b.type = 'button'; b.addEventListener('click', () => { host.sfx?.click?.(); fn(); });
    return b;
  }

  // ------------------------------------------------------------------ home
  function homeTab(main, hub) {
    main.appendChild(el('div', 'cr-h cr-hubhead', [el('h2', '', hub.headline || 'Sand tour')]));
    if (hub.subline) main.appendChild(el('p', 'cr-dim cr-hubhead', hub.subline));
    const grid = el('div', 'cr-grid two');
    main.appendChild(grid);
    grid.appendChild(nextCard(hub));
    grid.appendChild(pairCard(hub));
    const top = el('div', 'cr-hubtop');
    if (lastRecap && lastRecap.key === `${career.season}:${career.week}:${career.phase}:${career.event?.ri ?? -1}`) {
      const rc = card(lastRecap.title, [], 'cr-recap', el('button', 'cr-x', '✕'));
      rc.querySelector('.cr-x').addEventListener('click', () => { lastRecap = null; rerender(); });
      const list = el('div', 'cr-news');
      for (const e of lastRecap.events.slice(0, 4)) list.appendChild(newsItem(e));
      rc.appendChild(list);
      top.appendChild(rc);
    }
    let evs = []; try { evs = SB.getEvents(career) || []; } catch { /* ignore */ }
    if (evs.length && !SIU.owns(career)) top.appendChild(alertBtn('📰', evs[0].title, `${evs.length > 1 ? evs.length + ' stories need' : 'A story needs'} your call`, 'sun', () => eventsFlow())); // [intl] stories wait until the national event is over
    for (const a of hub.alerts.slice(0, 3)) {
      top.appendChild(alertBtn({ partner: '🤝', sponsor: '💼', injury: '🩹', energy: '🔋', money: '💸' }[a.kind] || '❗', a.text, '', a.kind === 'injury' || a.kind === 'money' ? '' : 'teal', () => {
        if (a.action === 'start-offers') startOffers(); else if (a.action === 'partner') go('partner'); else if (a.action === 'sponsors') go('deals'); else if (a.action === 'tour') go('tour'); else meSheet();
      }));
    }
    if (top.childNodes.length) grid.appendChild(top);
    grid.appendChild(rankCard(hub));
    const nc = card('Tour news', [], '', B('More ›', 'small ghost', () => go('rank', 'news')));
    const nl = el('div', 'cr-news');
    for (const n of hub.news.slice(0, 5)) nl.appendChild(newsItem(n));
    nc.appendChild(nl);
    grid.appendChild(nc);
  }

  function nextCard(hub) {
    if (SIU.owns(career)) return SIU.phaseCard(sictx(), hub); // [intl] the national event replaces the next-match card
    const fx = hub.nextFixture;
    if (fx) {
      const c = card(fx.stageLabel, [], fx.stage === 'final' ? 'sun' : fx.stage === 'bronze' ? 'coral' : '', fx.eventName);
      c.appendChild(el('div', 'cr-hero', [pairSide(fx.me), el('div', 'cr-vs', 'VS'), pairSide(fx.opponent)]));
      c.appendChild(condChips(fx.cond));
      c.appendChild(el('div', 'cr-acts', [B(fx.stage === 'final' ? '🥇 Play for gold' : '▶ Play match', 'big primary', () => preview(fx)), B('⏩ Simulate', 'big', () => simulate(fx))]));
      return c;
    }
    if (career.phase === 'offseason') {
      const c = card('Season over', [], 'teal');
      c.appendChild(el('p', '', hub.subline || 'The season is done.'));
      c.appendChild(el('div', 'cr-acts', [B('🏅 Season review', 'big primary', () => seasonReview()), B('Start the offseason ▶', 'big', () => advanceRecap())]));
      return c;
    }
    if (hub.event) {
      const c = card(hub.event.name, [], 'teal', hub.event.roundName);
      c.appendChild(el('p', '', hub.subline));
      c.appendChild(el('div', 'cr-acts', [B(hub.actions[0]?.label || 'Next ▶', 'big primary', () => advanceRecap()), B('🗺️ Draw', 'big', () => go('tour', 'draw'))]));
      return c;
    }
    if (career.phase === 'finals') {
      const c = card(SB.FINALS_NAME, [], 'sun', SB.FINALS_VENUE);
      c.appendChild(el('p', '', hub.subline));
      c.appendChild(el('div', 'cr-acts', [B(hub.actions[0]?.label || 'Go ▶', 'big primary', () => finalsHype(hub))]));
      return c;
    }
    const s = hub.nextStop;
    const c = card(s ? `Stop ${s.idx} of ${SB.STOPS}` : 'Tour', [], s?.tier === 'gold' ? 'sun' : '', s ? `${STARS(s.stars)} ${s.tierLabel}` : '');
    if (s) {
      c.appendChild(el('div', 'sb-stop', [el('b', '', s.name), el('span', 'cr-dim', `${s.venue} · winners: ${s.winnerPts} pts · purse ${s.purseLabel}`)]));
      c.appendChild(condChips(s.cond));
      if (s.travel) c.appendChild(el('p', 'cr-dim', `✈️ Travel: ${s.travel.hops ? s.travel.hops + ' time zone' + (s.travel.hops > 1 ? 's' : '') + ' away' : 'same region'} · -${s.travel.energy} energy · ${s.travel.costLabel} (flights, hotel, entry, your team)`));
    }
    const acts = el('div', 'cr-acts');
    for (const a of hub.actions.slice(0, 2)) acts.appendChild(B(a.label, a.primary ? 'big primary' : 'big', () => runAction(a)));
    c.appendChild(acts);
    return c;
  }
  function runAction(a) {
    const s = hubOf()?.nextStop;
    if (a.id === 'start-offers') return startOffers();
    if (a.id === 'skip' && s) { act(() => SB.setSkip(career, s.idx, true), `You will rest instead of playing ${s.city}.`); return; }
    if (a.id === 'enter' && s) { act(() => SB.setSkip(career, s.idx, false), `Back in for ${s.city}.`); return; }
    if (a.id === 'review') return seasonReview();
    if (a.id === 'new-career') return opts.back?.();
    return advanceRecap();
  }

  function pairCard(hub) {
    const pr = hub.pair;
    const c = card('Your pair', [], '', pr ? tag(`${pr.record} together`, 'cream') : tag('No partner', 'coral'));
    const me = hub.me;
    if (!pr) {
      c.appendChild(el('p', '', 'You need a partner from your country. Pick one in the Partner tab, or the tour will pair you with the best free player at the next stop.'));
      c.appendChild(el('div', 'cr-acts', [B('🤝 Find a partner', 'big primary', () => (career.user.startOffers?.length ? startOffers() : go('partner')))]));
      return c;
    }
    const pp = el('div', 'sb-pair');
    for (const p of pr.players) {
      if (!p) continue;
      pp.appendChild(el('div', `sb-pp${p.user ? ' me' : ''}`, [ovr(p.ovr), el('div', '', [el('b', '', p.user ? `${p.name} (you)` : p.name), el('span', 'cr-dim', `${roleLabel(p.role)} · energy ${p.energy}`)])]));
    }
    c.appendChild(pp);
    const bars = el('div', 'cr-bars');
    const add = (k, v, style) => bars.append(el('span', 'k', k), bar(pct(v), style), el('span', 'v', String(Math.round(v ?? 0))));
    add('Chemistry', pr.chemistry, 'hot');
    add('Partner mood', pr.happy, pr.happy < 35 ? 'coral' : 'sun');
    add('Your energy', me?.energy, me?.energy < 45 ? 'coral' : '');
    add('Reputation', me?.reputation, '');
    c.appendChild(bars);
    c.appendChild(el('div', 'cr-tags', [tag(`🌍 World #${hub.rank ?? '–'} · ${hub.points} pts`, 'sun'), tag(`🏁 Race #${hub.race ?? '–'} · ${hub.racePoints} pts`, 'teal'), me?.injury ? tag('🩹 ' + me.injury, 'coral') : null]));
    c.lastChild.style.marginTop = '8px';
    try { SIU.rankStrip(sictx(), hub, c); } catch (e) { console.error(e); } // [intl] pair ranking -> national event line
    return c;
  }

  function rankCard(hub) {
    const c = card('World ranking', [], '', B('All ›', 'small ghost', () => go('rank', 'world')));
    c.appendChild(rankTable(hub.top, false));
    return c;
  }
  function rankTable(rows, race) {
    const tbl = el('table', 'cr-table sb-rank');
    tbl.appendChild(el('tr', '', [el('th', '', '#'), el('th', '', 'Pair'), el('th', '', 'OVR'), el('th', '', race ? 'Race' : 'Pts')]));
    rows.forEach((r) => {
      const tr = el('tr', [r.isUser ? 'me' : '', race && r.rank === 9 ? 'cut' : ''].join(' '));
      const t = el('td', 't'); t.append(chip(r.colors, 'sm'), `${r.flag} ${r.name}`);
      tr.append(el('td', 'n', String(r.rank)), t, el('td', '', String(r.ovr)), el('td', '', String(r.points)));
      tbl.appendChild(tr);
    });
    return tbl;
  }

  // ------------------------------------------------------------------ tour tab: calendar + draw
  function tourTab(main) {
    const ev = SB.getEventView(career);
    const cur = sub.tour || (ev ? 'draw' : 'calendar');
    main.appendChild(el('div', 'cr-h', [el('h2', '', 'Tour')]));
    main.appendChild(subBar('tour', [['calendar', 'Calendar'], ['draw', 'Draw']], cur));
    if (cur === 'draw') return drawView(main, ev);
    const list = el('div', 'cr-list sb-cal');
    for (const s of SB.getCalendar(career)) {
      const right = [];
      if (s.status === 'done') right.push(el('span', `sb-res${s.userPlace && s.userPlace <= 3 ? ' medal' : ''}`, s.userPlaceShort || (s.skip ? 'Rest' : '–')));
      else if (s.status === 'live') right.push(tag('LIVE', 'coral'));
      else if (!s.finals) {
        const tog = B(s.skip ? '😴 Rest' : '✅ Enter', `small ${s.skip ? 'ghost' : 'blue'}`, () => act(() => SB.setSkip(career, s.idx, !s.skip)));
        tog.classList.add('sb-tog');
        right.push(tog);
      } else right.push(tag('Top 8', 'sun'));
      list.appendChild(li({ left: [el('span', `sb-tier ${s.tier}`, s.finals ? '🏆' : STARS(s.stars))],
        title: `${s.idx <= SB.STOPS ? s.idx + '. ' : ''}${s.name}`,
        sub: `${WIND_IC[s.cond.wind]} ${s.cond.windWord} · ${HEAT_IC[s.cond.heat]} ${s.cond.heatWord} · ${SAND_WORD[s.cond.sand]}${s.winner ? ' · 🥇 ' + s.winner : ''}${s.isNext && s.travel ? ` · ✈️ ${s.travel.costLabel}` : ''}`,
        right, cls: [s.isNext ? 'me' : '', s.status === 'done' ? 'out' : ''].join(' ') }));
    }
    main.appendChild(list);
    main.appendChild(el('p', 'cr-dim', 'Open ★ · Silver Slam ★★ · Gold Crown ★★★ (double the points of a Silver Slam). Your best 8 results count for the world ranking. Skip a stop to rest: you recover energy and save travel money, but earn nothing.'));
  }

  function drawView(main, ev) {
    if (!ev) {
      const le = hubOf()?.lastEvent;
      main.appendChild(el('p', 'cr-empty', le ? `No tournament running. Last: ${le.name}${le.userPlace ? ` (you: ${le.userPlace <= 3 ? ['', '🥇', '🥈', '🥉'][le.userPlace] : le.userPlace + 'th'})` : ''}, won by ${le.winner}.` : 'No tournament running. The draw appears when the next stop starts.'));
      return;
    }
    main.appendChild(el('div', 'sb-evhead', [el('b', '', `${ev.name}`), el('span', 'cr-dim', `${ev.venue} · ${ev.tierLabel} · now: ${SB.roundName(ev.round) || 'finished'}`), condChips(ev.cond)]));
    let q = null;
    if (ev.qual.length) {
      q = card('Qualifier', [], '', `${ev.qual.length} matches · winners join the main draw`);
      const l = el('div', 'sb-mlist');
      for (const m of ev.qual) l.appendChild(matchRow(m));
      q.appendChild(l);
    }
    // what matters now goes first: the qualifier while it runs, then the pools, then the knockout tree
    const ko = ['QF', 'SF', 'F'].includes(ev.round) || !ev.round;
    if (q && ev.round === 'Q') main.appendChild(q);
    const koHolder = el('div');
    if (ko) main.appendChild(koHolder);
    const grid = el('div', 'cr-grid sb-pools');
    for (const p of ev.pools) {
      const pc = card(`Pool ${p.id}`, [], p.table.some((r) => r.isUser) ? 'sb-mine' : '');
      const tbl = el('table', 'cr-table');
      tbl.appendChild(el('tr', '', ['#', 'Pair', 'W', 'L', 'Sets'].map((h) => el('th', '', h))));
      p.table.forEach((r, i) => {
        const tr = el('tr', [r.isUser ? 'me' : '', i === 2 ? 'cut' : ''].join(' '));
        const t = el('td', 't'); t.append(chip(r.colors, 'sm'), `${r.flag} ${r.name}`);
        tr.append(el('td', 'n', String(i + 1)), t, el('td', '', String(r.w)), el('td', '', String(r.l)), el('td', '', r.sets));
        tbl.appendChild(tr);
      });
      pc.appendChild(tbl);
      grid.appendChild(pc);
    }
    main.appendChild(grid);
    // knockout tree
    const cols = ev.kind === 'finals' ? [['sf', 'Semi-finals'], ['final', 'Gold'], ['bronze', 'Bronze']] : [['qf', 'Quarter-finals'], ['sf', 'Semi-finals'], ['final', 'Gold'], ['bronze', 'Bronze']];
    const br = el('div', 'cr-bracket sb-bracket');
    br.style.gridTemplateColumns = `repeat(${cols.length},minmax(150px,1fr))`;
    for (const [k, label] of cols) {
      const col = el('div', 'cr-bcol', [el('h5', '', label)]);
      const ms = ev.ko[k] || [];
      if (!ms.length) col.appendChild(el('div', 'cr-series sb-tbd', [el('div', '', 'To be decided'), el('div', '', '·')]));
      for (const m of ms) col.appendChild(seriesBox(m, k));
      br.appendChild(col);
    }
    (ko ? koHolder : main).appendChild(br);
    if (q && ev.round !== 'Q') main.appendChild(q);
    main.appendChild(el('p', 'cr-dim', ev.kind === 'finals' ? 'Two pools of four; the top two of each pool play the semi-finals.' : 'Pools of four (seeded by world ranking). The top two of each pool reach the quarter-finals; third place finishes 9th, fourth 13th.'));
  }
  function matchRow(m) {
    const w = m.played ? m.winnerId : null;
    const sc = m.played ? m.setScores.map((s) => `${s[0]}-${s[1]}`).join(' ') : 'vs';
    return el('div', `sb-m${m.isUser ? ' me' : ''}`, [el('span', w === m.a.pairId ? 'w' : '', `${m.a.flag || ''} ${m.a.name}`), el('b', '', sc), el('span', w === m.b.pairId ? 'w' : '', `${m.b.flag || ''} ${m.b.name}`)]);
  }
  function seriesBox(m, k) {
    const row = (s) => el('div', m.played ? (m.winnerId === s.pairId ? 'w' : 'l') : '', [chip(s.colors, 'sm'), `${s.flag || ''} ${s.name}`, el('b', '', m.played ? String(m.winnerId === m.a.pairId ? (s === m.a ? m.sets[0] : m.sets[1]) : (s === m.a ? m.sets[0] : m.sets[1])) : '')]);
    return el('div', `cr-series${m.isUser ? ' me' : ''}${k === 'final' ? ' final' : ''}`, [row(m.a), row(m.b)]);
  }

  // ------------------------------------------------------------------ partner tab
  function partnerTab(main, hub) {
    main.appendChild(el('div', 'cr-h', [el('h2', '', 'Partner')]));
    const cur = sub.partner || 'all';
    if (hub.pair) {
      const c = card('Your partner', [], 'sb-cur');
      const mate = hub.pair.players.find((p) => p && !p.user);
      c.appendChild(el('div', 'cr-row2', [ovr(mate?.ovr ?? 0, true), el('div', '', [el('b', '', mate?.name || ''), el('div', 'cr-dim', `${roleLabel(mate?.role)} · together ${hub.pair.record}`),
        el('div', 'cr-tags', [tag(`🤝 Chemistry ${hub.pair.chemistry}`, 'teal'), tag(`🙂 Mood ${hub.pair.happy}`, hub.pair.happy < 35 ? 'coral' : 'sun')])])]));
      c.appendChild(el('p', 'cr-dim', 'Chemistry grows with every match and with partner practice, and drops after early exits. Mood follows results against your seeding: if it bottoms out, your partner walks.'));
      c.appendChild(el('div', 'cr-acts', [B('💔 Split up', 'red', () => confirmSplit(mate?.name))]));
      main.appendChild(c);
    } else {
      main.appendChild(el('div', 'cr-card coral', [el('h4', '', 'No partner'), el('p', '', 'Ask a player below. If you have nobody when the next stop starts, the tour pairs you with the best free player from your country.')]));
    }
    main.appendChild(subBar('partner', [['all', 'Everyone'], ['free', 'Free'], ['paired', 'In a pair']], cur));
    let rows = []; try { rows = SB.partnerMarket(career, cur) || []; } catch (e) { console.error(e); }
    const list = el('div', 'cr-list');
    for (const r of rows.filter((x) => !x.isMine).slice(0, 24)) {
      const verdictCls = r.verdict === 'Keen' ? 'teal' : r.verdict === 'Open' ? 'sun' : r.verdict === 'Unsure' ? 'cream' : 'coral';
      list.appendChild(li({ left: [ovr(r.ovr)], title: `${flagOf(r.country)} ${r.name}${r.injury ? ' 🩹' : ''}`,
        sub: `${roleLabel(r.role)} · ${r.age} · ${r.points} pts · ${r.free ? 'free' : 'with ' + r.partnerName}${r.pot !== '–' ? ' · potential ' + r.pot : ''} · ${r.note}`,
        right: [tag(r.verdict, verdictCls), B('Ask', 'small primary', () => propose(r))] }));
    }
    if (!list.childNodes.length) list.appendChild(el('p', 'cr-empty', 'Nobody here right now.'));
    main.appendChild(list);
    main.appendChild(el('p', 'cr-dim', 'Free players decide on your level, ranking and reputation. Players in a pair also weigh their current partner and chemistry. A blocker wants a defender and the other way round. Each player answers once per week.'));
  }
  function propose(r) {
    let res; try { res = SB.proposePartner(career, r.id); } catch (e) { console.error(e); return; }
    if (res?.ok === false) { toast(res.reason || 'Not now.'); return; }
    persist();
    toast(res?.text || '', 4);
    rerender();
  }
  function confirmSplit(name) {
    mdl('Split up?', (body, close) => {
      body.appendChild(el('p', '', `End the partnership with ${name || 'your partner'}? Chemistry is lost and your reputation dips a little. You then pick someone new from the market.`));
      body.appendChild(el('div', 'cr-acts', [B('Split', 'red', () => { close(); act(() => SB.splitWithPartner(career), (r) => r?.text); }), B('Keep playing together', 'primary', () => close())]));
    });
  }

  // ------------------------------------------------------------------ train tab: training plan + gear
  function trainTab(main, hub) {
    main.appendChild(el('div', 'cr-h', [el('h2', '', 'Train')]));
    const me = SB.getMe(career);
    const t = me.training;
    const c = card('Between stops', [], '', tag(`Energy ${me.energy}`, me.energy < 45 ? 'coral' : 'teal'));
    c.appendChild(host.row('Focus', S([['balanced', 'Balanced'], ...RATING_KEYS.map((k) => [k, RATING_LABELS[k]])], t.focus, (k) => { act(() => SB.setTraining(career, k)); })));
    c.appendChild(host.row('Workload', S(Object.entries(SB.WORKLOADS).map(([k, v]) => [k, v.label]), t.workload, (k) => { act(() => SB.setTraining(career, undefined, k)); })));
    c.appendChild(el('p', 'cr-dim', 'Rest recovers the most energy. Extra grows ratings faster but risks injury. Partner practice trades rating growth for chemistry.'));
    if (me.lastTrain?.length) c.appendChild(el('div', 'cr-tags', me.lastTrain.map((x) => tag(x, /Injured/.test(x) ? 'coral' : 'teal'))));
    main.appendChild(c);
    const camp = SB.campInfo(career);
    if (camp.available) {
      const cc = card('🏕️ Preseason training camp', [], 'teal', tag(camp.priceLabel, 'cream'));
      cc.appendChild(el('p', '', camp.text));
      cc.appendChild(el('div', 'cr-acts', [B(`Book camp · ${camp.priceLabel}`, 'primary', () => act(() => SB.trainingCamp(career), (r) => r?.text))]));
      main.appendChild(cc);
    }
    const grid = el('div', 'cr-grid');
    const rc = card('Ratings', [], '', ovr(me.ovr));
    const bars = el('div', 'cr-bars');
    for (const k of RATING_KEYS) { const v = me.ratings[k]; bars.append(el('span', 'k', RATING_LABELS[k]), bar(v / 10, v >= 8 ? 'sun' : ''), el('span', 'v', (Math.round(v * 10) / 10).toFixed(1))); }
    rc.appendChild(bars);
    rc.appendChild(el('p', 'cr-dim', `${me.roleLabel}: ${me.roleDesc}`));
    grid.appendChild(rc);
    const gc = card('Your travelling team & gear', [], '', tag(`${me.upkeepLabel} per stop`, 'cream'));
    const gl = el('div', 'cr-list');
    for (const it of SB.getShop(career)) {
      gl.appendChild(li({ title: `${it.name}${it.tier ? ' · tier ' + it.tier : ''}`, sub: `${it.owned ? it.effect : it.desc}${it.nextEffect ? ' → ' + it.nextEffect : ''} · ${it.upkeepLabel}`,
        right: it.price ? B(`${it.owned ? 'Upgrade' : 'Buy'} ${it.priceLabel}`, 'small primary', () => act(() => SB.buy(career, it.id), (r) => r?.text)) : tag('Maxed', 'sun') }));
    }
    gc.appendChild(gl);
    grid.appendChild(gc);
    main.appendChild(grid);
  }

  // ------------------------------------------------------------------ deals tab: sponsors + money
  function dealsTab(main, hub) {
    main.appendChild(el('div', 'cr-h', [el('h2', '', 'Deals & money')]));
    const grid = el('div', 'cr-grid two');
    // [deals] brand deals: the same screen as the indoor career (fame ladder, offers + haggling, brand work, your deals)
    try {
      renderDeals({ view: SB.getDealsView(career), mode: 'sand', B, S, act, toast, modal: (t, b, o) => modal(shellEl || document.body, t, b, o), persist, after: () => rerender(), fmt: SB.formatMoney,
        api: { sign: (id) => SB.acceptSponsor(career, id), haggle: (id, a) => SB.haggleSponsor(career, id, a), decline: (id) => SB.declineSponsor(career, id), drop: (id) => SB.dropSponsor(career, id), duty: (id, k) => SB.setDealDuty(career, id, k) } }, grid);
    } catch (e) { console.error(e); }
    const me = SB.getMe(career);
    const mc = card('Money', [], '', tag(hub.money.label, me.cash < 0 ? 'coral' : 'sun'));
    mc.appendChild(el('div', 'cr-stats', [stat(SB.formatMoney(me.seasonEarnings), 'prize money this season'), stat(SB.formatMoney(me.earnings), 'career prize money')]));
    mc.appendChild(moneyLines([{ label: 'Income this season', value: me.income.season }, { label: 'Costs this season', value: -me.expenses.season }, { label: 'Your team per stop', value: -me.upkeep }], SB));
    mc.appendChild(el('p', 'cr-dim', 'No salary on the sand: you live on prize money and sponsors. Every stop costs flights, a hotel, the entry fee and your travelling team.'));
    grid.appendChild(mc);
    main.appendChild(grid);
  }

  // ------------------------------------------------------------------ rank tab: world, race, players, news, history
  function rankTab(main, hub) {
    const cur = sub.rank || 'world';
    main.appendChild(el('div', 'cr-h', [el('h2', '', 'Rankings')]));
    main.appendChild(subBar('rank', [['world', 'World'], ['race', 'Finals race'], ['players', 'Players'], ['news', 'News'], ['history', 'History']], cur));
    if (cur === 'world' || cur === 'race') {
      main.appendChild(rankTable(SB.getRankings(career, cur === 'race' ? 'race' : 'rank', 40), cur === 'race'));
      main.appendChild(el('p', 'cr-dim', cur === 'race' ? `This season's points only. The top 8 (above the dashed line) play the ${SB.FINALS_NAME}.` : 'Rolling year: your best 8 results. A pair\'s points are both players\' own points added up, so a new partner brings their points along.'));
    } else if (cur === 'players') {
      const list = el('div', 'cr-list');
      for (const r of SB.getPlayerRankings(career, 40)) list.appendChild(li({ left: [el('span', 'cr-pos', String(r.rank))], title: `${r.flag} ${r.name}`, sub: `${roleLabel(r.role)} · OVR ${r.ovr}${r.partner ? ' · with ' + r.partner : ' · free'}`, right: String(r.points), cls: r.isUser ? 'me' : '' }));
      main.appendChild(list);
    } else if (cur === 'news') {
      const nl = el('div', 'cr-news');
      for (const n of SB.getNews(career, 40)) nl.appendChild(newsItem(n));
      main.appendChild(nl);
    } else {
      const h = SB.getHistory(career);
      const grid = el('div', 'cr-grid two');
      const ch = card(`${SB.FINALS_NAME} champions`);
      const cl = el('div', 'cr-list');
      for (const x of h.champions) cl.appendChild(li({ left: [el('span', 'cr-pos', 'S' + x.season)], title: `${flagOf(x.country)} ${x.pairName}`, sub: x.runnerUp ? `beat ${x.runnerUp}` : '', cls: x.user ? 'me' : '' }));
      if (!h.champions.length) cl.appendChild(el('p', 'cr-dim', 'No champions yet.'));
      ch.appendChild(cl); grid.appendChild(ch);
      const ys = card('Your seasons');
      const yl = el('div', 'cr-list');
      for (const x of h.seasons) yl.appendChild(li({ left: [el('span', 'cr-pos', 'S' + x.season)], title: `World #${x.rank ?? '–'} · with ${x.partner}`, sub: `${x.wins}-${x.matches - x.wins} · ${x.titles} titles · ${x.medals} medals · ${SB.formatMoney(x.earnings)}${x.finals ? ' · Finals: ' + (x.finals <= 3 ? ['', '🥇', '🥈', '🥉'][x.finals] : x.finals + 'th') : ''}` }));
      if (!h.seasons.length) yl.appendChild(el('p', 'cr-dim', 'Your first season is under way.'));
      ys.appendChild(yl); grid.appendChild(ys);
      const hf = card('Hall of Fame');
      const hl = el('div', 'cr-list');
      for (const x of h.hallOfFame.slice(0, 12)) hl.appendChild(li({ title: `${flagOf(x.country)} ${x.name}`, sub: `${roleLabel(x.role)} · ${x.titles} titles · retired S${x.season}`, right: String(x.score), cls: x.user ? 'me' : '' }));
      if (!h.hallOfFame.length) hl.appendChild(el('p', 'cr-dim', 'Legends retire with a score of 55 or more.'));
      hf.appendChild(hl); grid.appendChild(hf);
      main.appendChild(grid);
    }
  }

  // ------------------------------------------------------------------ me sheet
  function meSheet() {
    const me = SB.getMe(career);
    if (!me) return;
    mdl(`${me.flag} #${me.num} ${me.name}`, (body) => {
      body.appendChild(el('div', 'cr-row2', [ovr(me.ovr, true), el('div', '', [el('b', '', `${me.roleLabel} · Age ${me.age}`), el('div', 'cr-dim', `${me.countryName} · potential ${me.potential}`),
        el('div', 'cr-tags', [tag(`🏛️ HoF ${me.hof.score} · ${me.hof.label}`, 'sun'), ...me.traits.map((t) => tag(t, 'teal'))])])]));
      const s = me.stats.career;
      body.appendChild(el('p', 'cr-dim', `Career: ${s.matches} matches, ${s.wins} wins · ${s.titles} titles · ${s.medals} medals · ${s.kills} kills · ${s.aces} aces · ${s.blocks} blocks · ${s.digs} digs`));
      if (me.injury) body.appendChild(el('p', 'cr-down', `🩹 ${me.injury.what}, ${me.injury.weeks} wk`));
      for (const l of me.hof.lines.slice(0, 6)) body.appendChild(el('div', 'cr-dim', `+${l.points} · ${l.label}`));
      if (career.phase === 'preseason' || career.phase === 'offseason' || (!career.event && me.age >= 30)) body.appendChild(el('div', 'cr-acts', [B('Retire from the tour', 'small red', () => confirmRetire())]));
    });
  }
  function confirmRetire() {
    mdl('Retire?', (body, close) => {
      body.appendChild(el('p', '', 'Hang up the sunglasses for good? Your career ends here and goes into the history books.'));
      body.appendChild(el('div', 'cr-acts', [B('Retire', 'red', () => { close(); document.querySelectorAll('.cr-modal').forEach((m) => m.remove()); const r = act(() => SB.retire(career)); if (r?.ok !== false) { tab = 'home'; rerender(true); } }), B('Keep playing', 'primary', () => close())]));
    });
  }

  // ------------------------------------------------------------------ story events
  function eventsFlow() {
    let evs = []; try { evs = SB.getEvents(career) || []; } catch { /* ignore */ }
    const ev = evs[0];
    if (!ev) { rerender(); return; }
    mdl(ev.title, (body, close) => {
      body.appendChild(el('p', '', ev.text));
      const list = el('div', 'cr-list');
      for (const ch of ev.choices) list.appendChild(li({ title: ch.label, sub: ch.hint || '', right: el('span', 'num', '›'), onClick: () => {
        let r; try { r = SB.chooseEvent(career, ev.id, ch.id); } catch (e) { console.error(e); }
        persist();
        body.replaceChildren(el('p', '', r?.text || 'Done.'), r?.effects?.length ? el('div', 'cr-tags', r.effects.map((x) => tag(x, /^-/.test(x) ? 'coral' : 'teal'))) : null,
          el('div', 'cr-acts', [B('OK', 'primary', () => { close(); rerender(); if ((SB.getEvents(career) || []).length) eventsFlow(); })]));
      } }));
      body.appendChild(list);
    }, { sticky: true });
  }

  // ------------------------------------------------------------------ match day
  function preview(fx) {
    const set = SB.getSettings(career);
    const fin = fx.kind === 'finals';
    const m = el('div', `cr-moment sb-preview${fin ? ' finals' : ''}`);
    add(m, el('div', 'kick', `${fx.eventName} · ${fx.stageLabel}`),
      el('div', 'vsrow', [el('div', 'cr-hero', [pairSide(fx.me)]), el('div', 'cr-vs', 'VS'), el('div', 'cr-hero', [pairSide(fx.opponent)])]),
      condChips(fx.cond));
    const notes = el('div', 'sb-notes');
    for (const n of fx.notes.slice(0, 4)) notes.appendChild(el('div', '', n));
    m.appendChild(notes);
    m.appendChild(el('div', 'sub', `${fin ? '🏟️ ' : '📍 '}${fx.venueName}${fx.city ? ', ' + fx.city : ''} · You play ${roleLabel(hubOf()?.me?.role)} (${hubOf()?.me?.role === 'blocker' ? 'Player 2, at the net' : 'Player 1, in defence'})`));
    m.appendChild(el('div', 'btns', [S(LENGTH_OPTS, set.matchLength, (k) => { try { SB.setSetting(career, 'matchLength', k); persist(); } catch { /* ignore */ } })]));
    m.appendChild(el('div', 'btns', [B('▶ Play', 'big primary', () => play(fx)), B('⏩ Simulate', 'big', () => simulate(fx)), B('Back', 'big ghost', () => rerender())]));
    showN(m);
  }

  function play(fx) {
    let teams, cfg, humans;
    try { teams = SB.matchTeams(career, fx); cfg = SB.matchConfig(career, fx); humans = SB.matchHumans(career, fx); }
    catch (e) { console.error(e); toast('This match could not start. Simulating it instead.'); simulate(fx); return; }
    host.playMatch({
      teams, cfg, humans, myTeam: 0, mode: 'lock',
      banner: `${fx.eventName} · ${fx.stageLabel}${cfg.wind ? ` · ${WIND_IC[fx.cond.wind]} wind ${cfg.wind.x > 0 ? '→' : '←'}` : ''}`,
      onEnd: (r) => afterReal(fx, teams, r),
      onQuit: (r) => quitMatch(fx, teams, r),
    });
  }
  function afterReal(fx, teams, r) {
    let res;
    try { res = SB.recordUserMatch(career, fx.id, { winner: r.winner, sets: r.sets, setScores: r.setScores, pstats: r.pstats }); }
    catch (e) { console.error(e); res = { ok: false, reason: 'record failed' }; }
    if (res && res.ok === false) { toast('The result could not be recorded: ' + (res.reason || ''), 4); rerender(); return; }
    persist();
    const ri = SB.ROLES[hubOf()?.me?.role || 'defender'].ri;
    resultScreen(fx, { ...r, summary: res?.summary, myLine: r.pstats?.[ri] || null }, true);
  }
  function quitMatch(fx, teams, r) {
    const { p, body } = host.panel('Leave the match?');
    p.classList.add('sand');
    body.appendChild(el('p', '', `Score so far: ${teams[0].abbr} ${r.sets[0]}-${r.sets[1]} sets, ${r.score[0]}-${r.score[1]} in this set.`));
    body.appendChild(el('p', 'cr-dim', 'Simulate finishes this match from the current score. Forfeit records a loss.'));
    body.appendChild(el('div', 'stack', [B('Back to the match', 'big primary', () => host.resumeMatch?.()),
      B('⏩ Simulate the rest', 'big', () => { host.leaveMatch(); simulate(fx, { from: { sets: r.sets, score: r.score, setScores: r.setScores } }); }),
      B('🏳️ Forfeit (loss)', 'big red', () => { host.leaveMatch(); let res; try { res = SB.recordUserMatch(career, fx.id, { winner: 1, sets: [0, 1], setScores: [[0, 21]], forfeit: true }); } catch (e) { console.error(e); } persist(); resultScreen(fx, { winner: 1, sets: [0, 1], setScores: [[0, 21]], forfeit: true, summary: res?.summary }, false); })]));
    showN(p);
  }
  function simulate(fx, o) {
    let r;
    try { r = SB.simulateUserMatch(career, fx.id, o); } catch (e) { console.error(e); toast('The sim failed.'); return; }
    if (!r || r.ok === false) { toast(r?.reason || 'Could not simulate this match.'); rerender(); return; }
    persist();
    resultScreen(fx, r, false);
  }

  function resultScreen(fx, r, real) {
    const won = r.winner === 0;
    const medal = fx.stage === 'final' ? (won ? 'gold' : 'silver') : fx.stage === 'bronze' ? (won ? 'bronze' : null) : null;
    const m = el('div', `cr-moment ${won ? 'win' : 'lose'} sb-moment`);
    if (won) m.appendChild(confetti(medal ? 60 : 26));
    add(m, el('div', 'kick', `${fx.stageLabel} · ${real ? 'played' : 'simulated'}`),
      medal ? el('div', 'cr-trophy', medal === 'gold' ? '🥇' : medal === 'silver' ? '🥈' : '🥉') : null,
      el('h1', '', medal === 'gold' ? 'GOLD!' : medal === 'silver' ? 'SILVER' : medal === 'bronze' ? 'BRONZE!' : won ? 'WIN!' : (r.forfeit ? 'FORFEIT' : 'LOSS')),
      el('div', 'score', `${fx.me.abbr} ${r.sets?.[0] ?? 0}-${r.sets?.[1] ?? 0} ${fx.opponent.abbr}`));
    if (r.setScores?.length) m.appendChild(el('div', 'sub', 'Sets: ' + r.setScores.map((s) => `${s[0]}-${s[1]}`).join(', ')));
    const line = r.myLine;
    if (line) {
      const keys = el('div', 'cr-keys');
      for (const [k, n] of [['kills', 'Kills'], ['aces', 'Aces'], ['blocks', 'Blocks'], ['digs', 'Digs'], ['errors', 'Errors']]) keys.appendChild(el('div', 'cr-key', [el('b', '', String(line[k] ?? 0)), el('span', '', n)]));
      add(m, el('div', 'sub', 'Your line'), keys);
    }
    if (r.summary) m.appendChild(el('div', 'sub', r.summary));
    m.appendChild(el('div', 'btns', [B('Continue ▶', 'big primary', () => advanceRecap())]));
    showN(m);
  }

  // ------------------------------------------------------------------ advance + recap + big moments
  function advanceRecap() {
    const before = { phase: career.phase, event: !!career.event, kind: career.event?.kind, season: career.season, stop: career.event?.stop };
    let r;
    try { r = SB.advance(career); } catch (e) { console.error(e); toast('Could not advance the career.'); rerender(); return; }
    persist();
    const evs = (r?.events || []).filter((e) => e && e.text);
    if (career.phase === 'retired') { tab = 'home'; retiredScreen(); return; }
    try { if (SIU.afterAdvance(sictx(), before.phase, career.phase)) { lastRecap = null; tab = 'home'; return; } } catch (e) { console.error(e); } // [intl] call-up, medal ceremony
    if ((before.phase === 'offseason' || before.phase === SIU.PHASE) && career.phase === 'preseason') { newSeason(evs); return; } // [intl] SIU.PHASE
    if (before.event && !career.event) {
      // the tournament just ended
      if (before.kind === 'finals') { finalsOver(evs); return; }
      const le = hubOf()?.lastEvent;
      if (le && le.userPlace) { eventOver(le, evs); return; }
    }
    if (!before.event && career.event && career.event.kind === 'finals' && career.event.userPairId) { finalsHype(hubOf(), true); return; }
    lastRecap = evs.length ? { title: career.event ? career.event.name : 'Tour update', events: evs.filter((e) => e.tone !== 'info').concat(evs.filter((e) => e.tone === 'info')), key: `${career.season}:${career.week}:${career.phase}:${career.event?.ri ?? -1}` } : null;
    tab = 'home';
    rerender(true);
    let pend = []; try { pend = SB.getEvents(career) || []; } catch { /* ignore */ }
    if (pend.length && !career.event && !SIU.owns(career)) eventsFlow(); // [intl] not during the national event
  }

  function eventOver(le, evs) {
    const p = le.userPlace;
    const medal = p <= 3;
    const m = el('div', `cr-moment ${medal ? 'win' : 'lose'} sb-moment`);
    if (medal) m.appendChild(confetti(p === 1 ? 70 : 34));
    add(m, el('div', 'kick', le.name),
      medal ? el('div', 'cr-trophy', ['', '🥇', '🥈', '🥉'][p]) : null,
      el('h1', '', p === 1 ? ['Tour title', el('br'), el('em', '', 'champions!')] : p <= 3 ? [el('em', '', ['', 'Gold', 'Silver', 'Bronze'][p]), ' medal'] : p === 4 ? 'Fourth place' : p === 5 ? 'Quarter-finals' : p === 9 ? 'Out in the pool' : p === 13 ? 'Bottom of the pool' : 'Out in qualifying'),
      el('div', 'cr-keys', [el('div', 'cr-key', [el('b', '', `+${le.userPts}`), el('span', '', 'ranking pts')]), el('div', 'cr-key', [el('b', '', SB.formatMoney(le.userPrize)), el('span', '', 'your prize')]),
        el('div', 'cr-key', [el('b', '', `#${hubOf()?.rank ?? '–'}`), el('span', '', 'world rank')])]),
      el('div', 'sub', `${p === 1 ? `You won the ${le.name}!` : `Winners: ${le.winner || '?'}.`}${evs.some((e) => /leaves|frustrated/.test(e.text)) ? ' ' + evs.find((e) => /leaves|frustrated/.test(e.text)).text : ''}`),
      el('div', 'btns', [B('To the hub ▶', 'big primary', () => { lastRecap = { title: 'Between stops', events: evs, key: `${career.season}:${career.week}:${career.phase}:-1` }; tab = 'home'; rerender(true); if ((SB.getEvents(career) || []).length) eventsFlow(); })]));
    showN(m);
  }

  function finalsHype(hub, started = false) {
    if (!started) {
      // start the Finals now (qualified: hype; not qualified: the Finals are simulated and the review follows)
      const before = !!career.event;
      if (!before) {
        let r; try { r = SB.advance(career); } catch (e) { console.error(e); rerender(); return; }
        persist();
        if (!career.event) { finalsOver(r?.events || []); return; }
      }
    }
    const ev = SB.getEventView(career);
    const field = ev ? ev.pools.flatMap((p) => p.table) : [];
    const m = el('div', 'cr-moment win sb-moment sb-finals');
    add(m, confetti(20), el('div', 'kick', `Season ${career.season} · ${SB.FINALS_NAME}`),
      el('h1', '', [SB.FINALS_NAME, el('br'), 'at ', el('em', '', SB.FINALS_VENUE)]),
      el('div', 'sb-field', field.map((r) => el('span', `sb-fp${r.isUser ? ' me' : ''}`, [chip(r.colors, 'sm'), `${r.flag} ${r.name}`]))),
      el('div', 'sub', 'The top 8 pairs of the season race. Two pools of four, semi-finals, then gold and bronze under the stadium lights.'),
      el('div', 'btns', [B('Walk out ▶', 'big primary', () => { tab = 'home'; rerender(true); })]));
    showN(m);
  }

  function finalsOver(evs) {
    const rv = SB.getReview(career);
    const mine = rv?.me?.finals === 1;
    const m = el('div', `cr-moment ${mine ? 'win' : ''} sb-moment sb-finals`);
    add(m, confetti(mine ? 90 : 30), el('div', 'cr-trophy', '🏆'), el('div', 'kick', `Season ${rv?.season ?? career.season} ${SB.FINALS_NAME}`),
      el('h1', '', mine ? [el('em', '', 'Tour Finals'), el('br'), 'champions!'] : [el('em', '', rv?.champion || 'Champions'), el('br'), 'win the Finals']),
      el('div', 'sub', mine ? `${SB.FINALS_VENUE} erupts. Your names go on the trophy.` : rv?.me?.finals ? `You finished ${rv.me.finals === 2 ? 'second' : rv.me.finals === 3 ? 'third' : rv.me.finals + 'th'} in the Finals.` : 'You watched this one from the stands. Next year.'),
      el('div', 'btns', [B('Season review ▶', 'big primary', () => seasonReview())]));
    void evs;
    showN(m);
  }

  function seasonReview() {
    const rv = SB.getReview(career);
    const { p, body } = host.panel(`Season ${rv?.season ?? career.season} review`);
    p.classList.add('sand');
    if (!rv) { body.appendChild(el('p', 'cr-empty', 'No review yet.')); showN(p); return; }
    const mine = rv.me?.finals === 1;
    const banner = el('div', `cr-card ${mine ? 'sun' : 'coral'}`);
    banner.style.margin = '6px 0 12px';
    banner.append(el('h4', '', mine ? 'Tour Finals champions: you!' : `${SB.FINALS_NAME} champions`), el('div', 'cr-row2', [el('span', 'cr-trophy', '🏆'), el('div', '', [el('b', '', `${flagOf(rv.championCountry)} ${rv.champion || '?'}`),
      rv.me ? el('div', 'cr-dim', `Your season: world #${rv.me.rank ?? '–'} · ${rv.me.wins}-${rv.me.matches - rv.me.wins} · ${rv.me.titles} titles · ${rv.me.medals} medals · ${SB.formatMoney(rv.me.earnings)} prize money`) : null])]));
    banner.querySelector('.cr-trophy').style.fontSize = '44px';
    body.appendChild(banner);
    try { const si = SIU.reviewCard(sictx()); if (si) body.appendChild(si); } catch (e) { console.error(e); } // [intl] the national-event cut
    body.appendChild(el('h3', '', 'Awards'));
    const aw = el('div', 'cr-grid');
    for (const a of rv.awards) aw.appendChild(el('div', `cr-card ${a.user ? 'sun' : ''}`, [el('h4', '', a.award), el('b', '', `${flagOf(a.country)} ${a.name}`), el('div', 'cr-dim', a.line || '')]));
    if (rv.teamOfYear) aw.appendChild(el('div', 'cr-card', [el('h4', '', 'Team of the Year'), el('b', '', rv.teamOfYear)]));
    body.appendChild(aw);
    body.appendChild(el('h3', '', 'Final top 10 (race)'));
    body.appendChild(rankTable(rv.top.map((x) => ({ ...x, flag: flagOf(x.country), ovr: '', colors: undefined })), false));
    if (rv.sponsorLines?.length) body.appendChild(el('div', 'cr-tags', rv.sponsorLines.map((x) => tag(x, /bonus/.test(x) ? 'teal' : 'cream'))));
    body.appendChild(el('p', 'cr-dim', 'Next: the offseason. Everyone ages a year, veterans retire, rookies arrive, pairs split and re-form and a new calendar comes out.'));
    body.appendChild(el('div', 'actions', [B('Into the offseason ▶', 'big primary', () => advanceRecap()), B('Hub', 'big', () => rerender(true))]));
    if (mine) p.prepend(confetti(40));
    showN(p);
  }

  function newSeason(evs) {
    const hub = hubOf();
    const m = el('div', 'cr-moment sb-moment');
    add(m, el('div', 'kick', 'A new season'), el('h1', '', ['Season ', el('em', '', String(career.season))]),
      el('div', 'sub', `${hub?.pair ? `You and ${hub.partner?.name}` : 'You (looking for a partner)'} · world #${hub?.rank ?? '–'} · first stop ${hub?.nextStop?.name || ''}.`),
      evs.length ? el('div', 'sb-notes', evs.slice(0, 3).map((e) => el('div', '', e.text))) : null,
      el('div', 'btns', [B('To the hub ▶', 'big primary', () => { tab = 'home'; rerender(true); })]));
    showN(m);
  }

  function retiredScreen() {
    let hof = null; try { hof = SB.getHallOfFame(career); } catch { /* ignore */ }
    const m = el('div', 'cr-moment sb-moment');
    add(m, el('div', 'kick', 'Career over'), el('h1', '', ['Thanks for ', el('em', '', 'the memories')]),
      el('div', 'sub', hof ? `Hall of Fame score ${hof.score} · ${hof.label}` : 'Your playing days are done.'),
      el('div', 'btns', [B('Records & history', 'big', () => { tab = 'rank'; sub.rank = 'history'; rerender(true); }), B('Career menu', 'big primary', () => opts.back?.())]));
    showN(m);
  }

  function menuSheet() {
    mdl('Menu', (body, close) => {
      const set = SB.getSettings(career);
      body.appendChild(host.row('Your matches', S(LENGTH_OPTS, set.matchLength, (k) => { SB.setSetting(career, 'matchLength', k); persist(); })));
      body.appendChild(host.row('Difficulty', S(DIFF_OPTS, set.difficulty, (k) => { SB.setSetting(career, 'difficulty', k); persist(); })));
      body.appendChild(el('p', 'cr-dim', `Sand tour · autosaves to slot ${slot} after every change.`));
      body.appendChild(el('div', 'stack', [B('👤 My athlete', 'big', () => { close(); meSheet(); }), B('Game settings', 'big', () => { close(); host.settings(() => rerender()); }),
        B('How to play', 'big', () => { close(); host.howTo(() => rerender()); }), B('Career menu (slots)', 'big', () => { close(); persist(); career = null; opts.back?.(); }),
        B('Quit to title', 'big red', () => { close(); persist(); career = null; host.home(); })]));
    });
  }

  return { create, resume, get career() { return career; } };
}
