// Spikeline Volleyball: career INTERNATIONAL screens ([intl]). Called from js/career/ui/screens.js through a few
// small hooks: the hub card (World Ranking / national team), the event-phase card that replaces the next-match card,
// the moments after an advance (call-ups, the opening, the medal ceremony), and the country picker at career start.
// Logic lives in js/career/intl.js (through js/career/index.js). Styles: js/career/ui/intl.css (loaded here).
import { el, jersey, card, tag, bar, confetti, ovr as ovrBadge, pos as posBadge, POS_LONG } from './widgets.js';

// styles for these screens (own file, no edit to the shared career.css)
try {
  if (typeof document !== 'undefined' && !document.querySelector('link[data-intl-css]')) {
    const l = document.createElement('link');
    l.rel = 'stylesheet'; l.href = new URL('./intl.css?v=intl-2', import.meta.url).href; l.dataset.intlCss = '1';
    document.head.appendChild(l);
  }
} catch { /* decoration only */ }

const MEDAL_ICON = { gold: '🥇', silver: '🥈', bronze: '🥉' };
const MEDAL_LABEL = { gold: 'Gold', silver: 'Silver', bronze: 'Bronze' };
const LENGTH_OPTS = [['quick', 'Quick · 1 set to 15'], ['set25', '1 set to 25'], ['bo3', 'Best of 3']];
const POS_OPTS = [['S', 'Setter'], ['OH', 'Outside'], ['MB', 'Middle'], ['OPP', 'Opposite'], ['L', 'Libero']];

// ------------------------------------------------------------------ flags and emblems
/** Simplified CSS flag for a nation view { code, name, flagSpec:{type, colors} }. size: 'sm' | '' | 'lg' | 'xl' */
export function flag(n, size = '') {
  const f = el('span', `ix-flag ${size}`);
  const spec = n?.flagSpec || { type: 'h', colors: ['#FFF4E0', '#1B1033'] };
  const c = spec.colors;
  f.title = n?.name || '';
  f.setAttribute('aria-label', `Flag of ${n?.name || 'a nation'}`);
  f.setAttribute('role', 'img');
  const stops = (dir) => {
    const k = c.length;
    return `linear-gradient(${dir},${c.map((col, i) => `${col} ${(i * 100 / k).toFixed(2)}% ${((i + 1) * 100 / k).toFixed(2)}%`).join(',')})`;
  };
  if (spec.type === 'h') f.style.background = stops('180deg');
  else if (spec.type === 'v') f.style.background = stops('90deg');
  else if (spec.type === 'disc') f.style.background = `radial-gradient(circle at 50% 50%,${c[1]} 0 27%,transparent 28%),${c[0]}`;
  else if (spec.type === 'crescent') {
    f.style.background = `radial-gradient(circle at 44% 50%,${c[0]} 0 19%,transparent 20%),radial-gradient(circle at 38% 50%,${c[1]} 0 25%,transparent 26%),${c[0]}`;
    const s = el('span', 'star'); s.style.background = c[1]; s.style.left = '55%'; s.style.top = '36%'; s.style.width = '20%';
    f.appendChild(s);
  } else if (spec.type === 'canton') f.style.background = `linear-gradient(${c[2]},${c[2]}) 0 0/44% 54% no-repeat,repeating-linear-gradient(180deg,${c[0]} 0 14.28%,${c[1]} 14.28% 28.57%)`;
  else if (spec.type === 'diamond') {
    f.style.background = c[0];
    const d = el('span', 'dia'); d.style.background = c[1];
    const o = el('span', 'orb'); o.style.background = c[2];
    f.append(d, o);
  } else if (spec.type === 'star') {
    f.style.background = c[0];
    const s = el('span', 'star'); s.style.background = c[1];
    f.appendChild(s);
  } else f.style.background = stops('180deg');
  return f;
}

/** Original event emblem (SVG). kind 'games': three peaks + star on the spike stripe; 'crown': a three-point crown. */
export function emblem(kind, px = 92) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 120 100');
  svg.setAttribute('width', String(px)); svg.setAttribute('height', String(Math.round(px * 100 / 120)));
  svg.setAttribute('class', 'ix-emblem');
  svg.setAttribute('aria-hidden', 'true');
  const ink = '#1B1033';
  const P = (d, fill, sw = 5) => { const p = document.createElementNS(ns, 'path'); p.setAttribute('d', d); p.setAttribute('fill', fill); p.setAttribute('stroke', ink); p.setAttribute('stroke-width', String(sw)); p.setAttribute('stroke-linejoin', 'round'); svg.appendChild(p); return p; };
  // the spike stripe (20 degrees) as the base
  P('M2 86 L118 64 L118 80 L2 102 Z', '#FF5A4E', 4);
  P('M2 94 L118 72 L118 80 L2 102 Z', '#FFD23F', 0);
  if (kind === 'crown') {
    P('M16 78 L12 30 L38 52 L60 14 L82 52 L108 30 L104 72 Z', '#FFD23F');
    P('M20 66 L102 58', 'none', 4);
    P('M60 30 L66 42 L60 54 L54 42 Z', '#FF5A4E', 3);
    P('M33 56 L37 62 L33 68 L29 62 Z', '#19C3B1', 3);
    P('M87 52 L91 58 L87 64 L83 58 Z', '#19C3B1', 3);
    P('M60 2 L63 9 L70 12 L63 15 L60 22 L57 15 L50 12 L57 9 Z', '#FFF4E0', 2.5);
  } else {
    P('M4 82 L34 38 L62 80 Z', '#19C3B1');
    P('M56 78 L88 30 L118 70 Z', '#FF5A4E');
    P('M26 82 L60 16 L94 76 Z', '#FFD23F');
    P('M60 16 L70 36 L62 32 L54 38 L49 37 Z', '#FFF4E0', 3.5);
    P('M98 4 L101 12 L109 15 L101 18 L98 26 L95 18 L87 15 L95 12 Z', '#FFF4E0', 2.5);
  }
  return svg;
}

function eventBadge(kind, name, px = 64) {
  return el('div', `ix-badge ${kind || 'games'}`, [emblem(kind, px), el('b', '', name || '')]);
}

const nationKitTeam = (n) => ({ colors: n?.kit || {}, style: n?.style || 'solid', abbr: n?.code || '' });

// ------------------------------------------------------------------ hub card
/** The World Ranking / national-team card on the hub (null when there is nothing to show). */
export function hubCard(ctx, hub) {
  const ix = hub?.intl;
  if (!ix) return null;
  const { career, C, B } = ctx;
  const isPlayer = career.role === 'player';
  const ev = ix.event || {};
  const right = el('span', 'ix-cty', [flag(ix.country, 'sm'), ix.country?.code || '']);
  const cardEl = card(isPlayer ? 'World Ranking' : 'National team', [], 'ix-hub', right);
  if (isPlayer && ix.rank) {
    const mv = ix.move > 0 ? el('span', 'ix-mv up', `▲${ix.move}`) : ix.move < 0 ? el('span', 'ix-mv down', `▼${-ix.move}`) : el('span', 'ix-mv', '–');
    const big = el('div', `ix-rank${ix.rank <= ix.cutSize ? ' in' : ''}`, [el('small', '', '#'), String(ix.rank)]);
    const side = el('div', 'ix-rside', [
      el('b', '', ix.rank <= ix.cutSize ? `Inside the top ${ix.cutSize}` : `${ix.gapToCut} pts behind #${ix.cutSize}`),
      el('span', '', `${ix.pts} pts · `), mv,
    ]);
    cardEl.appendChild(el('div', 'ix-rrow', [big, side, emblem(ev.kind, 54)]));
    const frac = ix.tenthPts ? Math.min(1, ix.pts / ix.tenthPts) : 0;
    cardEl.appendChild(bar(frac, ix.rank <= ix.cutSize ? 'sun' : 'hot', 1, true));
  } else {
    cardEl.appendChild(el('div', 'ix-rrow', [eventBadge(ev.kind, ev.name, 58)]));
  }
  cardEl.appendChild(el('p', 'ix-text', ix.text || ''));
  if (!ix.live) cardEl.appendChild(el('p', 'cr-dim ix-when', `${ev.name}: season ${ev.season}${ev.inSeasons === 0 ? ' (this offseason)' : ev.inSeasons === 1 ? ' (next season)' : ''}. ${ev.cutText || ''}.`));
  if (ix.medals?.length) cardEl.appendChild(el('div', 'ix-medals', ix.medals.slice(-8).map((m) => el('span', `ix-medal ${m.medal}`, [MEDAL_ICON[m.medal], el('small', '', `S${m.season}`)]))));
  const acts = el('div', 'cr-acts');
  acts.appendChild(B('🌍 Ranking', 'small', () => rankingScreen(ctx)));
  let evData = null; try { evData = C.getIntlEvent(career); } catch { /* ignore */ }
  if (evData && !ix.live) acts.appendChild(B(`🏅 ${evData.short || 'Event'} S${evData.season}`, 'small ghost', () => eventScreen(ctx)));
  if (ix.status === 'coach-invited' && ix.cut?.current) {
    acts.appendChild(B(`✅ Coach ${ix.country?.name || ''}`, 'small primary', () => { ctx.act(() => C.respondCoachInvite(career, true), 'You will coach the national team.'); }));
    acts.appendChild(B('No thanks', 'small ghost', () => { ctx.act(() => C.respondCoachInvite(career, false)); }));
  }
  if (ix.countryChangesLeft > 0 && ix.status !== 'picked' && !ix.live && (ix.countryAssigned || !ix.cut)) acts.appendChild(B('Change country', 'small ghost', () => countrySheet(ctx)));
  cardEl.appendChild(acts);
  return cardEl;
}

/** A one-line World Ranking strip inside the player's "You" card (seen without scrolling). Tap: the ranking page. */
export function rankStrip(ctx, hub, cardEl) {
  const ix = hub?.intl;
  if (!ix || !ix.rank || !cardEl) return;
  const inCut = ix.rank <= ix.cutSize;
  const b = el('button', `ix-strip${inCut ? ' in' : ''}`, [flag(ix.country, 'sm'), el('b', '', `#${ix.rank}`), el('span', '', 'World Ranking'),
    el('em', '', ix.live ? (ix.live.userRole ? `${ix.event.short}: you're in` : ix.event.short) : ix.cut?.current ? (ix.cut.userStatus === 'picked' || ix.cut.userStatus === 'replacement' ? 'Called up!' : `Cut: #${ix.cut.userRank}`) : inCut ? 'In the national-team top 10' : `Top ${ix.cutSize} → national team`), el('i', '', '›')]);
  b.type = 'button';
  b.addEventListener('click', () => { ctx.host.sfx?.click?.(); rankingScreen(ctx); });
  cardEl.appendChild(b);
}

function countrySheet(ctx) {
  const { C, career } = ctx;
  ctx.modal('Your country', (body, close) => {
    body.appendChild(el('p', 'cr-dim', 'You can change your country once. National-team call-ups go by the World Ranking: the top 10 play for their countries.'));
    const grid = el('div', 'ix-cgrid');
    for (const n of C.getCountries()) {
      const b = el('button', `ix-cbtn${n.code === career.user.country ? ' on' : ''}`, [flag(n), el('span', '', n.name)]);
      b.type = 'button';
      b.addEventListener('click', () => { const r = ctx.act(() => C.setCountry(career, n.code), `You now represent ${n.name}.`); if (r?.ok !== false) close(); });
      grid.appendChild(b);
    }
    body.appendChild(grid);
  });
}

/** Country picker for career creation. draft.country is set on pick. */
export function countryPicker(ctx, draft) {
  const C = ctx.C;
  const sel = el('select', 'inp ix-select');
  sel.setAttribute('aria-label', 'Country');
  for (const n of C.getCountries()) { const o = el('option', '', `${n.flag} ${n.name}`); o.value = n.code; sel.appendChild(o); }
  if (!draft.country) draft.country = 'USA';
  sel.value = draft.country;
  const preview = el('span', 'ix-cty');
  const paint = () => { preview.replaceChildren(flag(C.getCountries().find((n) => n.code === sel.value))); };
  sel.addEventListener('change', () => { draft.country = sel.value; paint(); });
  paint();
  return el('span', 'ix-pick', [preview, sel]);
}

// ------------------------------------------------------------------ full pages
function page(ctx, title, onBack) {
  const pg = el('div', 'ix-page');
  const back = ctx.B('‹ Back', 'small ghost', onBack || (() => ctx.rerender()));
  const top = el('div', 'ix-top', [back, el('h2', '', title)]);
  const main = el('div', 'ix-main');
  pg.append(top, main);
  return { pg, main, top };
}

/** The World Ranking page. */
export function rankingScreen(ctx, mode = 'world') {
  const { C, career, B, S } = ctx;
  let rk = null;
  try { rk = C.getRanking(career, { limit: 30, country: mode === 'country' ? career.user.country : null }); } catch (e) { console.error(e); }
  if (!rk) { ctx.toast('The ranking could not be shown.'); return; }
  const { pg, main, top } = page(ctx, 'World Ranking');
  top.appendChild(el('span', 'ix-upd', rk.updated));
  const head = el('div', 'ix-rhead', [emblem(rk.event.kind, 70), el('div', '', [
    el('b', '', `Top ${rk.cutSize} make the national team`),
    el('span', '', `${rk.event.name} · season ${rk.event.season}. ${rk.event.cutText}.`),
    el('span', 'cr-dim', 'Points: OVR ×7, season stats vs your position, form, and recent awards and medals.'),
  ])]);
  main.appendChild(head);
  main.appendChild(el('div', 'ix-tabs', [S([['world', '🌍 World'], ['country', `${rk.country?.flag || ''} ${rk.country?.name || 'My country'}`]], mode, (k) => rankingScreen(ctx, k))]));
  const tbl = el('div', 'ix-rtable');
  tbl.appendChild(el('div', 'ix-tr th', [el('span', 'n', '#'), el('span', 'mv', ''), el('span', 'nm', 'Player'), el('span', 'tm', 'Team'), el('span', 'ov', 'OVR'), el('span', 'pt', 'Pts')]));
  const rowEl = (r) => {
    const mv = r.isNew ? el('span', 'mv new', 'new') : r.move > 0 ? el('span', 'mv up', `▲${r.move}`) : r.move < 0 ? el('span', 'mv down', `▼${-r.move}`) : el('span', 'mv', '–');
    const nm = el('span', 'nm', [flag(r.country, 'sm'), el('b', '', r.name), el('i', '', r.pos), r.injured ? el('em', '', `🩹${r.injured}`) : null]);
    const tr = el('div', `ix-tr${r.isUser ? ' me' : ''}${r.rank <= rk.cutSize ? ' cut' : ''}`, [el('span', 'n', String(r.rank)), mv, nm, el('span', 'tm', r.teamAbbr), el('span', 'ov', String(r.ovr)), el('span', 'pt', String(r.pts))]);
    tr.title = `OVR ${r.parts.ovr} · stats ${r.parts.stats} · form ${r.parts.form} · awards ${r.parts.awards}`;
    return tr;
  };
  let lineDone = false;
  for (const r of rk.list) {
    if (!lineDone && r.rank > rk.cutSize) { tbl.appendChild(el('div', 'ix-cutline', [el('span', '', `▲ National-team cut: top ${rk.cutSize}`)])); lineDone = true; }
    tbl.appendChild(rowEl(r));
  }
  if (!lineDone && mode === 'world') tbl.appendChild(el('div', 'ix-cutline', [el('span', '', `▲ National-team cut: top ${rk.cutSize}`)]));
  if (rk.user && !rk.list.some((r) => r.isUser)) { tbl.appendChild(el('div', 'ix-gap', '⋯')); tbl.appendChild(rowEl(rk.user.row)); }
  main.appendChild(tbl);
  if (rk.user) main.appendChild(el('p', 'ix-note', rk.user.inCut ? `You're #${rk.user.row.rank}. Stay in the top ${rk.cutSize} until the cut.` : `You're #${rk.user.row.rank}: ${rk.user.gapToCut} points to the top ${rk.cutSize}. Win, put up numbers, train up your OVR and collect awards.`));
  if (rk.cut) {
    const cc = el('div', 'ix-callups');
    cc.appendChild(el('h3', '', `${rk.cut.name} call-ups (season ${rk.cut.season})`));
    const g = el('div', 'ix-chips');
    for (const pk of rk.cut.picks) g.appendChild(el('span', `ix-pchip${pk.isUser ? ' me' : ''}${pk.withdrawn ? ' out' : ''}`, [flag(pk.country, 'sm'), `#${pk.rank} ${pk.name}`, pk.withdrawn ? el('em', '', 'withdrew') : pk.replacement ? el('em', '', 'late call-up') : null]));
    cc.appendChild(g);
    main.appendChild(cc);
  }
  if (rk.countryChangesLeft > 0 && career.role === 'player' && !(rk.cut && rk.cut.current)) main.appendChild(el('div', 'cr-acts', [B('Change country (once)', 'small ghost', () => countrySheet(ctx))]));
  ctx.host.show(pg);
}

/** Pools, bracket, squad. */
export function eventScreen(ctx) {
  const { C, career } = ctx;
  let ev = null; try { ev = C.getIntlEvent(career); } catch (e) { console.error(e); }
  if (!ev) { ctx.toast('No international event yet.'); return; }
  const { pg, main, top } = page(ctx, ev.name);
  top.appendChild(el('span', 'ix-upd', `Season ${ev.season} · ${ev.roundLabel}`));
  main.appendChild(el('div', 'ix-rhead', [emblem(ev.kind, 70), el('div', '', [el('b', '', ev.name), el('span', '', ev.blurb || ''),
    ev.userIn ? el('span', 'cr-dim', `${ev.userNation.name}${ev.userRole === 'player' ? ': you are in the squad' : ev.userRole === 'coach' ? ': you are the head coach' : ''}${ev.userFinish ? ` · ${ev.userFinish}` : ''}`) : el('span', 'cr-dim', `${ev.userNation.name} did not make the field.`)])]));
  if (ev.medals) main.appendChild(podium(ev, 'sm'));
  // pools
  const pools = el('div', 'ix-pools');
  for (const [pn, rows] of Object.entries(ev.pools)) {
    const c = el('div', 'ix-pool', [el('h4', '', `Pool ${pn}`)]);
    for (const r of rows) c.appendChild(el('div', `ix-prow${r.isUser ? ' me' : ''}${r.rank <= 2 ? ' adv' : ''}`, [el('span', 'n', String(r.rank)), flag(r.nation, 'sm'), el('b', '', r.nation.code), el('span', 'wl', `${r.wins}-${r.losses}`), el('span', 'st', `${r.setsWon}:${r.setsLost}`)]));
    pools.appendChild(c);
  }
  main.appendChild(el('h3', 'ix-h3', 'Pools (top 2 go through)'));
  main.appendChild(pools);
  // bracket
  main.appendChild(el('h3', 'ix-h3', 'Knockout'));
  const br = el('div', 'ix-bracket');
  for (const rd of ev.knockout) {
    const col = el('div', 'ix-col', [el('h4', '', rd.label)]);
    if (!rd.matches.length) col.appendChild(el('div', 'ix-tbd', 'To be decided'));
    for (const m of rd.matches) {
      const side = (n, i) => el('div', `ix-ms${m.winner === n.code ? ' w' : ''}${n.code === ev.userNation.code ? ' me' : ''}`, [flag(n, 'sm'), el('b', '', n.code), el('span', '', m.played ? String(m.sets[i]) : '')]);
      col.appendChild(el('div', `ix-m${m.slot === 'gold' ? ' gold' : m.slot === 'bronze' ? ' bronze' : ''}`, [m.slot === 'gold' ? el('small', '', '🥇 Gold') : m.slot === 'bronze' ? el('small', '', '🥉 Bronze') : null, side(m.home, 0), side(m.away, 1)]));
    }
    br.appendChild(col);
  }
  main.appendChild(br);
  if (ev.squad?.length && ev.userIn) {
    main.appendChild(el('h3', 'ix-h3', `${ev.userNation.name} squad`));
    const sq = el('div', 'ix-squad');
    for (const p of ev.squad) sq.appendChild(el('div', `ix-sp${p.isUser ? ' me' : ''}`, [posBadge(p.pos), el('b', '', p.name), el('span', '', p.league ? p.teamAbbr : 'home pool'), ovrBadge(p.ovr), p.line ? el('small', '', p.line) : null]));
    main.appendChild(sq);
  }
  if (ev.withdrawn?.length) main.appendChild(el('p', 'cr-dim', 'Withdrawn: ' + ev.withdrawn.map((w) => `${w.name} (#${w.rank}, ${w.reason})${w.replacedByName ? ` → #${w.replacedRank} ${w.replacedByName}` : ''}`).join(' · ')));
  ctx.host.show(pg);
}

function podium(ev, size = '') {
  const col = (medal, cls) => {
    const n = ev.medals[medal];
    return el('div', `ix-pod ${cls}${n.code === ev.userNation?.code ? ' me' : ''}`, [el('span', 'md', MEDAL_ICON[medal]), flag(n, size === 'sm' ? '' : 'lg'), el('b', '', n.name), el('div', 'step', MEDAL_LABEL[medal])]);
  };
  return el('div', `ix-podium ${size}`, [col('silver', 's2'), col('gold', 's1'), col('bronze', 's3')]);
}

// ------------------------------------------------------------------ the event-phase card (replaces next match)
export function owns(career) { return career?.phase === 'offseason-intl'; }

export function phaseCard(ctx, hub) {
  const { C, career, B } = ctx;
  let ev = null, nx = null;
  try { ev = C.getIntlEvent(career); nx = C.intlNextMatch(career); } catch (e) { console.error(e); }
  if (!ev) return card('International event', ['Loading…']);
  const c = card(ev.name, [], 'ix-phase sun', ev.done ? 'Final' : `Round ${ev.roundNo} of ${ev.rounds}`);
  if (nx) {
    c.appendChild(el('div', 'ix-vs', [
      el('div', 'ix-side', [jersey(nationKitTeam(nx.us), 70, hub?.player?.num ?? 1), el('div', 'nm', [flag(nx.us), el('b', '', nx.us.code)]), el('span', '', `OVR ${nx.us.ovr ?? '–'}`)]),
      el('div', 'ix-mid', [emblem(ev.kind, 60), el('b', '', nx.stageLabel), el('span', '', nx.pool ? `Pool ${nx.pool}` : nx.venueName)]),
      el('div', 'ix-side', [jersey(nationKitTeam(nx.opponent), 70, 1), el('div', 'nm', [flag(nx.opponent), el('b', '', nx.opponent.code)]), el('span', '', `OVR ${nx.opponent.ovr ?? '–'}`)]),
    ]));
    c.appendChild(el('p', 'center ix-small', nx.userRole === 'coach' ? `You coach ${nx.us.name}.` : `You play for ${nx.us.name} (${POS_LONG[hub?.player?.pos] || 'position lock'}).`));
    c.appendChild(el('div', 'cr-acts', [B(nx.stage === 'gold' ? '🥇 Play for gold' : '▶ Play match', 'big primary', () => matchPreview(ctx, nx)), B('⏩ Simulate', 'big', () => simulate(ctx, nx))]));
  } else if (ev.done) {
    c.appendChild(podium(ev, 'sm'));
    c.appendChild(el('p', 'center ix-small', ev.userIn ? `${ev.userNation.name}: ${ev.userFinish}.` : `${ev.medals.gold.name} take gold.`));
    c.appendChild(el('div', 'cr-acts', [B('🏅 Medal ceremony', 'big', () => medalCeremony(ctx)), B('Begin the offseason ▶', 'big primary', () => ctx.advance())]));
  } else {
    const line = ev.userRole ? (ev.userFinish || `${ev.userNation.name} are out. Follow the rest of the ${ev.short}.`) : ev.userIn ? `${ev.userNation.name} play without you. Follow the ${ev.short}.` : `${ev.userNation.name} did not make the field.`;
    c.appendChild(el('div', 'ix-rrow', [emblem(ev.kind, 60), el('p', 'ix-small', [ev.roundLabel, el('br'), line])]));
    c.appendChild(el('div', 'cr-acts', [B('⏩ Sim the round', 'big primary', () => ctx.advance())]));
  }
  c.appendChild(el('div', 'cr-acts', [B('Pools & bracket ›', 'small ghost', () => eventScreen(ctx))]));
  return c;
}

// ------------------------------------------------------------------ national matches
function matchPreview(ctx, nx) {
  const { C, career, B, S } = ctx;
  const set = C.getSettings(career) || {};
  const m = el('div', 'cr-moment ix-moment');
  m.append(el('div', 'kick', `${nx.eventName} · ${nx.stageLabel}`),
    el('div', 'vsrow', [
      el('div', 'ix-side big', [jersey(nationKitTeam(nx.us), 82, 1), el('div', 'nm', [flag(nx.us, 'lg'), el('b', '', nx.us.name)]), el('span', '', `OVR ${nx.us.ovr ?? '–'}`)]),
      el('div', 'cr-vs', 'VS'),
      el('div', 'ix-side big', [jersey(nationKitTeam(nx.opponent), 82, 1), el('div', 'nm', [flag(nx.opponent, 'lg'), el('b', '', nx.opponent.name)]), el('span', '', `OVR ${nx.opponent.ovr ?? '–'}`)]),
    ]),
    el('div', 'sub', `${nx.venue === 'coliseum' ? '🏟' : '📍'} ${nx.venueName} · ${nx.userRole === 'coach' ? (set.coachLock ? `You play ${POS_LONG[set.coachLock]} (position lock)` : 'You control the whole team') : `You play ${POS_LONG[career.league.players[career.userPlayerId]?.pos] || ''} (position lock)`} · national kit`));
  m.appendChild(el('div', 'btns', [S(LENGTH_OPTS, set.matchLength || 'set25', (k) => { try { C.setSetting(career, 'matchLength', k); ctx.persist(); } catch { /* ignore */ } })]));
  if (nx.userRole === 'coach') m.appendChild(el('div', 'btns', [S([['team', 'Full team'], ...POS_OPTS], set.coachLock || 'team', (k) => { try { C.setSetting(career, 'coachLock', k === 'team' ? null : k); ctx.persist(); } catch { /* ignore */ } })]));
  m.appendChild(el('div', 'btns', [B('▶ Play', 'big primary', () => play(ctx, nx)), B('⏩ Simulate', 'big', () => simulate(ctx, nx)), B('Back', 'big ghost', () => ctx.rerender())]));
  ctx.host.show(m);
}

function play(ctx, nx) {
  const { C, career, host } = ctx;
  let teams, cfg, humans;
  try { teams = C.intlMatchTeams(career, nx.id); cfg = C.intlMatchConfig(career, nx.id); humans = C.intlMatchHumans(career, nx.id); }
  catch (e) { console.error(e); teams = null; }
  if (!teams) { ctx.toast('This match could not start. Simulating it instead.'); simulate(ctx, nx); return; }
  const h0 = humans?.[0] || { hid: 'me', team: 0, mode: 'team' };
  host.playMatch({
    teams, cfg, humans, myTeam: 0, mode: h0.mode, banner: `${nx.eventName} · ${nx.stageLabel}`,
    onEnd: (r) => {
      let res; try { res = C.intlRecordMatch(career, nx.id, { winner: r.winner, sets: r.sets, setScores: r.setScores, stats: r.stats, pstats: r.pstats }); } catch (e) { console.error(e); }
      if (!res || res.ok === false) { ctx.toast('The result could not be recorded.'); ctx.rerender(); return; }
      ctx.persist();
      result(ctx, nx, teams, { ...r, summary: res.summary }, true);
    },
    onQuit: (r) => quit(ctx, nx, teams, r),
  });
}

function quit(ctx, nx, teams, r) {
  const { C, career, host, B } = ctx;
  const { p, body } = host.panel('Leave the match?');
  body.appendChild(el('p', '', `Score so far: ${teams[0].abbr} ${r.sets[0]}-${r.sets[1]} sets, ${r.score[0]}-${r.score[1]} in this set.`));
  body.appendChild(el('p', 'cr-dim', 'Simulate finishes this match from the current score. Forfeit records a loss.'));
  body.appendChild(el('div', 'stack', [
    B('Back to the match', 'big primary', () => host.resumeMatch?.()),
    B('⏩ Simulate the rest', 'big', () => { host.leaveMatch(); simulate(ctx, nx, { from: { sets: r.sets, score: r.score, setScores: r.setScores } }); }),
    B('🏳 Forfeit (loss)', 'big red', () => {
      host.leaveMatch();
      let cfg = {}; try { cfg = C.intlMatchConfig(career, nx.id); } catch { /* ignore */ }
      const need = cfg.bestOf === 3 ? 2 : 1;
      const rr = { winner: 1, sets: [0, need], setScores: Array.from({ length: need }, () => [0, cfg.points || 25]), forfeit: true };
      let res; try { res = C.intlRecordMatch(career, nx.id, rr); } catch (e) { console.error(e); }
      ctx.persist();
      result(ctx, nx, teams, { ...rr, summary: res?.summary || 'Forfeited.' }, false);
    }),
  ]));
  host.show(p);
}

function simulate(ctx, nx, opts) {
  const { C, career } = ctx;
  let r; try { r = C.intlSimulateMatch(career, nx.id, opts); } catch (e) { console.error(e); }
  if (!r || r.ok === false) { ctx.toast(r?.reason || 'Could not simulate this match.'); ctx.rerender(); return; }
  ctx.persist();
  result(ctx, nx, null, r, false);
}

function result(ctx, nx, teams, r, real) {
  const won = r.winner === 0;
  const m = el('div', `cr-moment ${won ? 'win' : 'lose'} ix-moment`);
  if (won) m.appendChild(confetti(nx.stage === 'gold' ? 60 : 24));
  m.append(el('div', 'kick', `${nx.eventName} · ${nx.stageLabel}${real ? ' · played' : ' · simulated'}`),
    el('h1', '', won ? (nx.stage === 'gold' ? 'GOLD!' : nx.stage === 'bronze' ? 'BRONZE!' : 'WIN!') : (r.forfeit ? 'FORFEIT' : 'LOSS')),
    el('div', 'ix-score', [flag(nx.us, 'lg'), el('span', '', `${nx.us.code} ${r.sets?.[0] ?? 0}-${r.sets?.[1] ?? 0} ${nx.opponent.code}`), flag(nx.opponent, 'lg')]));
  if (r.setScores?.length) m.appendChild(el('div', 'sub', 'Sets: ' + r.setScores.map((s) => `${s[0]}-${s[1]}`).join(', ')));
  let line = r.myLine || null;
  if (!line && teams && r.pstats && ctx.career.role === 'player') {
    const ri = teams[0].careerIds.indexOf(ctx.career.userPlayerId);
    if (ri >= 0) line = Array.isArray(r.pstats[0]) ? r.pstats[0][ri] : r.pstats[ri];
  }
  if (line) {
    const keys = el('div', 'cr-keys');
    for (const [k, n] of [['kills', 'Kills'], ['aces', 'Aces'], ['blocks', 'Blocks'], ['digs', 'Digs'], ['assists', 'Assists']]) if (line[k] !== undefined && (k !== 'assists' || line[k])) keys.appendChild(el('div', 'cr-key', [el('b', '', String(line[k])), el('span', '', n)]));
    m.append(el('div', 'sub', 'Your line'), keys);
  }
  if (r.summary) m.appendChild(el('div', 'sub', r.summary));
  m.appendChild(el('div', 'btns', [ctx.B('Continue ▶', 'big primary', () => ctx.advance())]));
  ctx.host.show(m);
}

// ------------------------------------------------------------------ moments after an advance
/** Called by screens.js advanceAndRecap right after advanceWeek. Returns true when it showed a screen. */
export function afterAdvance(ctx, before, after) {
  const { C, career } = ctx;
  let hubI = null; try { hubI = C.getIntlHub(career); } catch { return false; }
  if (!hubI) return false;
  if (before === 'regular' && after === 'playoffs' && hubI.cut?.current) { callUpMoment(ctx, hubI); return true; }
  if (before === 'offseason-review' && after === 'offseason-intl') { openingMoment(ctx); return true; }
  if (before === 'offseason-intl' && after === 'offseason-intl') {
    let ev = null; try { ev = C.getIntlEvent(career); } catch { /* ignore */ }
    if (ev?.done) { medalCeremony(ctx); return true; }
  }
  return false;
}

export function callUpMoment(ctx, hubI) {
  const { career, B, C } = ctx;
  const cut = hubI.cut;
  const n = hubI.country;
  const isPlayer = career.role === 'player';
  const picked = isPlayer && cut.userStatus === 'picked';
  const invited = !isPlayer && cut.coach && cut.coach.status === 'invited';
  const m = el('div', `cr-moment ix-moment${picked || invited ? ' win' : ''}`);
  if (picked || invited) m.appendChild(confetti(30));
  m.append(el('div', 'kick', `Season ${cut.season} · ${cut.name} call-ups`), eventBadge(cut.kind, cut.name, 84));
  if (isPlayer) {
    m.appendChild(el('h1', '', picked ? ["You're ", el('em', '', 'in!')] : cut.userRank <= 12 ? ['So ', el('em', '', 'close')] : ['Not ', el('em', '', 'this time')]));
    m.appendChild(el('div', 'ix-cty big', [flag(n, 'xl'), el('b', '', n.name)]));
    m.appendChild(el('div', 'sub', picked ? `World Ranking #${cut.userRank}: you play for ${n.name} at the ${cut.name} after the playoffs.` : `You finished #${cut.userRank} in the World Ranking. The top 10 made it. ${cut.userRank <= 12 ? 'If a pick is still injured when the event starts, the next-ranked player gets the call.' : 'Climb the ranking for the next event.'}`));
  } else {
    m.appendChild(el('h1', '', invited ? ['Coach ', el('em', '', n.name), '?'] : ['National ', el('em', '', 'call-ups')]));
    m.appendChild(el('div', 'sub', invited ? `${cut.coach.reason} ${n.name} want you as head coach for the ${cut.name}. You keep your club job.` : `The top 10 of the World Ranking are going to the ${cut.name}.`));
  }
  const chips = el('div', 'ix-chips center');
  for (const pk of cut.picks.slice(0, 10)) chips.appendChild(el('span', `ix-pchip${pk.isUser ? ' me' : ''}`, [flag(pk.country, 'sm'), `#${pk.rank} ${pk.name}`]));
  m.appendChild(chips);
  const btns = el('div', 'btns');
  if (invited) {
    btns.append(B(`✅ Coach ${n.name}`, 'big primary', () => { ctx.act(() => C.respondCoachInvite(career, true)); }), B('No thanks', 'big ghost', () => { ctx.act(() => C.respondCoachInvite(career, false)); }));
  } else btns.append(B('Continue ▶', 'big primary', () => ctx.rerender()), B('🌍 Ranking', 'big ghost', () => rankingScreen(ctx)));
  m.appendChild(btns);
  ctx.host.show(m);
}

export function openingMoment(ctx) {
  const { C, career, B } = ctx;
  let ev = null; try { ev = C.getIntlEvent(career); } catch { /* ignore */ }
  if (!ev) { ctx.rerender(); return; }
  const m = el('div', 'cr-moment ix-moment ix-open');
  m.append(confetti(26), el('div', 'kick', `Season ${ev.season} · ${ev.nations.length} nations`), emblem(ev.kind, 120),
    el('h1', '', ['The ', el('em', '', ev.name)]),
    el('div', 'ix-flagrow', ev.nations.map((n) => flag(n, n.code === ev.userNation.code ? 'lg' : ''))),
    el('div', 'sub', ev.userRole === 'player' ? `You are in the ${ev.userNation.name} squad. Pool play first, then the knockout rounds and the medal matches.` : ev.userRole === 'coach' ? `You lead ${ev.userNation.name}. Pool play first, then the knockout rounds and the medal matches.` : `${ev.userNation.name} ${ev.userIn ? 'play without you' : 'did not make the field'}. Follow the ${ev.short} round by round.`),
    el('div', 'btns', [B('To the Games ▶', 'big primary', () => ctx.rerender()), B('Pools & bracket', 'big ghost', () => eventScreen(ctx))]));
  ctx.host.show(m);
}

export function medalCeremony(ctx) {
  const { C, career, B } = ctx;
  let ev = null; try { ev = C.getIntlEvent(career); } catch { /* ignore */ }
  if (!ev || !ev.medals) { ctx.rerender(); return; }
  const md = ev.userRole ? ev.userMedal : null;
  const m = el('div', `cr-moment ix-moment ix-ceremony${md ? ' win ' + md : ''}`);
  m.append(confetti(md === 'gold' ? 80 : 40), el('div', 'kick', `${ev.name} · season ${ev.season}`));
  if (md) {
    m.appendChild(el('div', `ix-bigmedal ${md}`, [el('span', '', MEDAL_ICON[md])]));
    m.appendChild(el('h1', '', [el('em', '', MEDAL_LABEL[md].toUpperCase()), ' for ', ev.userNation.name, '!']));
  } else m.appendChild(el('h1', '', ['The ', el('em', '', 'podium')]));
  m.appendChild(podium(ev));
  const sub = [];
  if (ev.mvp) sub.push(`MVP: ${ev.mvp.name} (${ev.mvp.nation.name}), ${ev.mvp.line}.`);
  if (ev.userRole === 'player' && ev.userLine) sub.push(`Your Games: ${ev.userLine}.`);
  if (ev.userRole && !md) sub.push(`${ev.userNation.name}: ${ev.userFinish}.`);
  if (md) sub.push(career.role === 'player' ? 'The medal goes into your career record and your Hall of Fame score.' : 'The medal goes into your coaching record.');
  if (sub.length) m.appendChild(el('div', 'sub', sub.join(' ')));
  m.appendChild(el('div', 'btns', [B('Continue ▶', 'big primary', () => ctx.rerender()), B('Pools & bracket', 'big ghost', () => eventScreen(ctx))]));
  ctx.host.show(m);
}
