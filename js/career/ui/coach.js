// Spikeline Volleyball: career screens for the COACH role: Team (lineup, roster, club look), Train (plan,
// drills, staff), Market (trades, free agents, scouting + draft) and Office (board, finances, jobs).
import { RATING_KEYS, RATING_LABELS, PALETTE, JERSEY_STYLES, JERSEY_STYLE_NAMES } from '../../data/teams.js';
import { el, card, stat, tag, li, bar, ovr, chip, jersey, pct, moneyLines, RATING_ICON, POS_LONG } from './widgets.js';
import { renderDeals } from './deals.js'; // [deals]
import { subBar } from './league.js';

const SLOT_POS = { S: 'S', OH1: 'OH', MB1: 'MB', OPP: 'OPP', OH2: 'OH', MB2: 'MB', L: 'L' };
const SLOT_NAME = { S: 'Setter', OH1: 'Outside 1', MB1: 'Middle 1', OPP: 'Opposite', OH2: 'Outside 2', MB2: 'Middle 2', L: 'Libero' };
// court picture: front row (at the net) then back row, as seen from behind your end line
const COURT = [['OH1', 'MB1', 'OPP'], ['OH2', 'MB2', 'S']];

const playerRow = (ctx, p, opts = {}) => li({
  left: [el('span', 'cr-pos', p.pos)],
  title: `#${p.num ?? ''} ${p.name}`,
  sub: [`Age ${p.age}`, p.potential ? 'Pot ' + p.potential : '', p.contract?.label || '', p.injury ? '🩹 ' + p.injury : '', p.morale != null && p.morale < 35 ? '😠 Unhappy' : ''].filter(Boolean).join(' · '),
  right: [opts.right || null, ovr(p.ovr)],
  cls: opts.cls || (p.injury ? 'out' : ''),
  onClick: opts.onClick || (() => ctx.playerSheet(p.id, opts.extra)),
});

// ------------------------------------------------------------------ Team
function teamTab(ctx, main, hub) {
  const cur = ctx.sub('team') || 'lineup';
  main.appendChild(el('div', 'cr-h', [el('h2', '', hub.team?.name || 'Team')]));
  main.appendChild(subBar(ctx, 'team', [['lineup', 'Lineup'], ['roster', 'Roster'], ['look', 'Club look']], cur));
  ({ lineup, roster, look }[cur] || lineup)(ctx, main, hub);
}

function lineup(ctx, main) {
  const { C, career, act, B } = ctx;
  let lu = {}, ros = [];
  try { lu = C.getLineup(career) || {}; ros = C.getRoster(career) || []; } catch (e) { console.error(e); }
  const byId = Object.fromEntries(ros.map((p) => [p.id, p]));
  const head = el('div', 'cr-row2', [el('span', 'cr-dim', lu.auto ? '🤖 Auto lineup is on: the best healthy 7 start each week.' : '✋ Your lineup. Injured starters are swapped out automatically.'), el('span', 'cr-sp'),
    B('🤖 Auto pick', 'small blue', () => act(() => C.autoLineup(career), 'Best 7 picked'))]);
  main.appendChild(head);
  const court = el('div', 'cr-court'); court.style.marginTop = '8px';
  const slotBtn = (slot) => {
    const p = byId[lu[slot]];
    const last = p ? String(p.name).split(' ').slice(-1)[0] : 'Empty';
    return li({ left: [el('span', 'cr-pos', SLOT_POS[slot])], title: p ? (slot === 'L' ? p.name : last) : 'Empty', sub: p ? `${SLOT_NAME[slot]} · OVR ${p.ovr}` : SLOT_NAME[slot],
      cls: p?.injury ? 'out' : '', onClick: () => pickFor(ctx, slot, ros, lu) });
  };
  for (const r of COURT) for (const s of r) court.appendChild(slotBtn(s));
  main.appendChild(court);
  const lib = el('div', 'cr-list'); lib.style.marginTop = '10px';
  lib.appendChild(slotBtn('L'));
  main.appendChild(lib);
  main.appendChild(el('p', 'cr-dim', 'Top row is the front row at the net. The libero comes in for the back-row middle. Tap a spot to change who starts there.'));
}

function pickFor(ctx, slot, ros, lu) {
  const { C, career, act } = ctx;
  const want = SLOT_POS[slot];
  const used = new Set(Object.entries(lu).filter(([k]) => k !== slot && k !== 'auto').map(([, v]) => v));
  const fit = (p) => (p.pos === want ? 0 : 1);
  const list = ros.filter((p) => !p.injury).sort((a, b) => fit(a) - fit(b) || (b.ovr || 0) - (a.ovr || 0));
  ctx.modal(`Who starts at ${SLOT_NAME[slot]}?`, (body, close) => {
    const l = el('div', 'cr-list');
    for (const p of list) l.appendChild(playerRow(ctx, p, {
      cls: p.id === lu[slot] ? 'sel' : used.has(p.id) ? 'me' : '',
      right: p.pos !== want ? el('span', 'cr-tag coral', 'off-position') : used.has(p.id) ? el('span', 'cr-tag', 'starting') : null,
      onClick: () => { close(); act(() => C.setLineup(career, { [slot]: p.id }), `${p.name} starts at ${SLOT_NAME[slot]}`); },
    }));
    body.appendChild(l);
    body.appendChild(el('p', 'cr-dim', 'Picking a player who already starts elsewhere swaps them.'));
  });
}

function roster(ctx, main) {
  const { C, career } = ctx;
  let ros = []; try { ros = C.getRoster(career) || []; } catch (e) { console.error(e); }
  main.appendChild(el('p', 'cr-dim', `${ros.length} players (12 to 16 allowed). Potential grades get clearer the longer a player is with you. Tap a player for contract options.`));
  const list = el('div', 'cr-list');
  for (const p of ros) list.appendChild(playerRow(ctx, p, { right: p.starter ? el('span', 'cr-tag sun', p.slot || 'Start') : null, extra: (body, close) => contractActions(ctx, p, body, close) }));
  main.appendChild(list);
}

function contractActions(ctx, p, body, close) {
  const { C, career, act, B } = ctx;
  const a = el('div', 'cr-acts');
  if ((p.contract?.years ?? 9) <= 1) {
    let ask = null; try { ask = C.getContractAsk(career, p.id); } catch { /* ignore */ }
    if (ask) {
      body.appendChild(el('p', '', `Wants ${ask.salaryLabel || C.formatMoney(ask.salary)} for ${ask.years} yr · ${ask.mood || ''}`));
      a.appendChild(B('✍ Extend', 'primary', () => { close(); const r = act(() => C.extendContract(career, p.id, { salary: ask.salary, years: ask.years })); if (r && r.ok !== false) ctx.toast(r.reason || (r.accepted ? 'Extended!' : 'Said no')); }));
    }
  }
  a.appendChild(B('Release', 'red', () => {
    close();
    ctx.modal(`Release ${p.name}?`, (b2, c2) => {
      b2.appendChild(el('p', '', 'They become a free agent. You still pay the rest of this season\'s salary.'));
      b2.appendChild(el('div', 'cr-acts', [B('Release', 'red', () => { c2(); act(() => C.releasePlayer(career, p.id), `${p.name} released`); }), B('Keep', 'ghost', () => c2())]));
    });
  }));
  body.appendChild(a);
}

function look(ctx, main) {
  const { C, career, act, B, S } = ctx;
  let t = {}; try { t = C.getTeam(career, career.userTeamId) || {}; } catch { /* ignore */ }
  const f = { name: t.name || '', abbr: t.abbr || '', colors: { ...(t.colors || {}) }, style: t.style || 'solid' };
  const prev = el('div', 'cr-row2');
  const draw = () => prev.replaceChildren(jersey(f, 90, 7), el('div', '', [el('b', '', f.name), el('div', 'cr-dim', f.abbr)]));
  const c = card('Make the club yours', [prev]);
  const name = el('input', 'inp'); name.value = f.name; name.maxLength = 24; name.style.width = '220px'; name.addEventListener('input', () => { f.name = name.value; draw(); });
  const abbr = el('input', 'inp'); abbr.value = f.abbr; abbr.maxLength = 4; abbr.style.width = '90px'; abbr.style.textTransform = 'uppercase';
  abbr.addEventListener('input', () => { f.abbr = abbr.value.toUpperCase().replace(/[^A-Z]/g, ''); draw(); });
  c.append(ctx.host.row('Name', name), ctx.host.row('Short', abbr));
  for (const [key, label] of [['primary', 'Main colour'], ['secondary', 'Second colour']]) {
    const sw = el('div', 'cr-swatches');
    for (const col of PALETTE) {
      const s = el('button', `cr-sw${f.colors[key] === col ? ' on' : ''}`); s.type = 'button'; s.style.background = col; s.setAttribute('aria-label', label + ' ' + col);
      s.addEventListener('click', () => { f.colors[key] = col; sw.querySelectorAll('.cr-sw').forEach((x) => x.classList.remove('on')); s.classList.add('on'); draw(); });
      sw.appendChild(s);
    }
    c.appendChild(ctx.host.row(label, sw));
  }
  c.appendChild(ctx.host.row('Kit style', S(JERSEY_STYLES.map((s) => [s, JERSEY_STYLE_NAMES[s]]), f.style, (k) => { f.style = k; draw(); })));
  c.appendChild(el('div', 'cr-acts', [B('Save club look', 'primary', () => act(() => C.customizeTeam(career, { name: f.name.trim(), abbr: f.abbr, colors: f.colors, style: f.style }), 'Club updated'))]));
  draw();
  main.appendChild(c);
}

// ------------------------------------------------------------------ Train
function trainTab(ctx, main, hub) {
  const { C, career, act, B, S } = ctx;
  let tp = {}; try { tp = C.getTrainingPlan(career) || {}; } catch (e) { console.error(e); }
  main.appendChild(el('div', 'cr-h', [el('h2', '', 'Training')]));
  const grid = el('div', 'cr-grid two');
  main.appendChild(grid);
  const focus = { serve: 1, pass: 1, set: 1, attack: 1, block: 1, jump: 1, speed: 1, ...(tp.focus || {}) };
  const pc = card('Weekly plan', [], 'sun', tp.intensity ? `Intensity: ${tp.intensity}` : '');
  pc.appendChild(el('p', 'cr-dim', 'Weights set what the whole squad works on every week. Hard weeks grow ratings faster but tire players and risk injuries.'));
  pc.appendChild(S([['rest', '😴 Rest'], ['light', 'Light'], ['normal', 'Normal'], ['hard', '🔥 Hard']], tp.intensity || 'normal', (k) => act(() => C.setTrainingPlan(career, { focus, intensity: k }), 'Plan saved')));
  const fb = el('div', 'cr-bars'); fb.style.marginTop = '10px';
  for (const k of RATING_KEYS) {
    const s = S([[0, '0'], [1, '1'], [2, '2'], [3, '3']], focus[k] ?? 1, (v) => { focus[k] = v; act(() => C.setTrainingPlan(career, { focus: { ...focus }, intensity: tp.intensity || 'normal' })); });
    s.style.flexWrap = 'nowrap';
    s.querySelectorAll('.sg').forEach((b) => { b.style.padding = '7px 10px 4px'; b.style.fontSize = '13px'; });
    fb.append(el('span', 'k', `${RATING_ICON[k]} ${RATING_LABELS[k]}`), s, el('span', 'v', ''));
  }
  pc.appendChild(fb);
  grid.appendChild(pc);

  // drills
  const group = ctx._drillGroup || 'all';
  const dc = card('Drills', [], '', tag(`${tp.drillsLeft ?? 0} of ${tp.drillsPerWeek ?? '?'} left this week`, (tp.drillsLeft ?? 0) > 0 ? 'sun' : 'coral'));
  dc.appendChild(el('p', 'cr-dim', 'Each drill gives an instant boost to its skills for the group you pick, plus a little fatigue.'));
  dc.appendChild(S([['all', 'Whole squad'], ['S', 'Setters'], ['OH', 'Outsides'], ['MB', 'Middles'], ['OPP', 'Opposites'], ['L', 'Liberos']], group, (k) => { ctx._drillGroup = k; }));
  const dl = el('div', 'cr-list'); dl.style.marginTop = '8px';
  for (const d of C.DRILLS || []) {
    const tg = Object.keys(d.targets || {}).map((k) => `${RATING_ICON[k] || ''}${RATING_LABELS[k] || k}`).join(' ');
    dl.appendChild(li({ title: d.name, sub: `${tg} · ${d.desc || ''}`, right: B('Run', 'small green', () => {
      const r = act(() => C.runDrill(career, d.id, ctx._drillGroup || 'all'));
      if (r && r.ok !== false) drillReport(ctx, d, r);
    }) }));
  }
  dc.appendChild(dl);
  grid.appendChild(dc);

  if (tp.lastReport?.length) {
    const rc = card('Last week in the gym', []);
    const l = el('div', 'cr-news');
    for (const x of tp.lastReport.slice(0, 8)) l.appendChild(el('div', 'cr-dim', typeof x === 'string' ? x : x.text || `${x.name}: ${x.changes || ''}`));
    rc.appendChild(l);
    grid.appendChild(rc);
  }
  grid.appendChild(staffCard(ctx));
}

function drillReport(ctx, d, r) {
  ctx.modal(d.name, (body, close) => {
    if (r.text) body.appendChild(el('p', '', r.text));
    const l = el('div', 'cr-news');
    for (const g of (r.gains || []).slice(0, 10)) l.appendChild(el('div', 'cr-new', [el('span', 'ic', '📈'), el('div', '', [el('b', '', g.name), el('span', '', g.changes)])]));
    body.appendChild(l);
    if (r.injuries?.length) body.appendChild(el('p', 'cr-down', '🩹 Hurt in the drill: ' + r.injuries.join(', ')));
    body.appendChild(el('div', 'cr-acts', [ctx.B('OK', 'primary', () => close())]));
  });
}

function staffCard(ctx) {
  const { C, career, act, B } = ctx;
  let st = null; try { st = C.getStaff(career); } catch { /* ignore */ }
  const c = card('Staff', [], '', st?.effects ? `${st.effects.drillsPerWeek ?? '?'} drills/wk` : '');
  if (!st) return c;
  const l = el('div', 'cr-list');
  for (const role of Object.keys(st.current || {})) {
    const cur = st.current[role] || {};
    l.appendChild(li({ left: [el('span', 'cr-pos', role.slice(0, 3).toUpperCase())], title: `${cur.name || 'Vacant'} ${'★'.repeat(cur.tier || 0)}`, sub: `${role[0].toUpperCase() + role.slice(1)} · ${C.formatMoney(cur.salary || 0)}/season`,
      right: (st.candidates?.[role] || []).length ? B('Hire…', 'small ghost', () => ctx.modal(`Hire a ${role}`, (body, close) => {
        const cl = el('div', 'cr-list');
        for (const cand of st.candidates[role]) cl.appendChild(li({ title: `${cand.name} ${'★'.repeat(cand.tier || 0)}`, sub: `${C.formatMoney(cand.salary || 0)}/season${cand.desc ? ' · ' + cand.desc : ''}`,
          right: B('Hire', 'small primary', () => { close(); act(() => C.hireStaff(career, role, cand.id), `${cand.name} hired`); }) }));
        body.appendChild(cl);
      })) : null }));
  }
  c.appendChild(l);
  return c;
}

// ------------------------------------------------------------------ Market
function marketTab(ctx, main, hub) {
  const def = ctx.career.phase === 'offseason-draft' ? 'draft' : ctx.career.phase === 'offseason-freeagency' ? 'fa' : 'trade';
  const cur = ctx.sub('market') || def;
  main.appendChild(el('div', 'cr-h', [el('h2', '', 'Market')]));
  main.appendChild(subBar(ctx, 'market', [['trade', 'Trades'], ['fa', 'Free agents'], ['draft', 'Draft']], cur));
  ({ trade, fa, draft }[cur] || trade)(ctx, main, hub);
}

function trade(ctx, main) {
  const { C, career, B } = ctx;
  let teams = []; try { teams = (C.getTeams(career) || []).filter((t) => !t.isUser); } catch { /* ignore */ }
  const st = (ctx._trade ||= { teamId: teams[0]?.teamId, give: [], get: [] });
  if (!teams.some((t) => t.teamId === st.teamId)) { st.teamId = teams[0]?.teamId; st.get = []; }
  const pick = el('div', 'cr-sub');
  for (const t of teams) {
    const b = el('button', `sg${t.teamId === st.teamId ? ' on' : ''}`, [chip(t.colors, 'sm'), ' ' + (t.abbr || t.name)]); b.type = 'button';
    b.addEventListener('click', () => { st.teamId = t.teamId; st.get = []; ctx.rerender(); });
    pick.appendChild(b);
  }
  main.appendChild(pick);
  let mine = [], theirs = [];
  try { mine = C.getRoster(career) || []; theirs = C.getRoster(career, st.teamId) || []; } catch { /* ignore */ }
  st.give = st.give.filter((id) => mine.some((p) => p.id === id));
  const verdict = el('div', 'cr-alert sun cr-sticky');
  const upd = () => {
    if (!st.give.length && !st.get.length) { verdict.replaceChildren(el('div', '', [el('b', '', 'Build a trade'), el('span', '', 'Tap players on both sides.')])); return; }
    let ev = null; try { ev = C.evaluateTrade(career, { teamId: st.teamId, give: st.give, get: st.get }); } catch { /* ignore */ }
    verdict.replaceChildren(el('div', '', [el('b', '', ev?.verdict || 'Trade'), el('span', '', ev?.reason || '')]), el('span', 'cr-sp'),
      B('Propose ▶', 'small primary', () => {
        let r; try { r = C.proposeTrade(career, { teamId: st.teamId, give: st.give, get: st.get }); } catch (e) { console.error(e); }
        ctx.persist();
        const tm = teams.find((t) => t.teamId === st.teamId);
        ctx.modal(r?.accepted ? 'Deal done!' : 'They pass', (body, close) => {
          body.appendChild(el('div', 'cr-row2', [chip(tm?.colors, 'lg'), el('p', '', r?.reason || (r?.accepted ? `${tm?.name || 'They'} accept.` : `${tm?.name || 'They'} pass.`))]));
          body.appendChild(el('div', 'cr-acts', [B('OK', 'primary', () => { close(); if (r?.accepted) { st.give = []; st.get = []; } ctx.rerender(); })]));
        });
      }));
  };
  const cols = el('div', 'cr-grid two');
  const side = (title, list, arr) => {
    const c = card(title, []);
    const l = el('div', 'cr-list');
    for (const p of list) {
      const row = playerRow(ctx, p, { cls: arr.includes(p.id) ? 'sel' : '', onClick: () => {
        const i = arr.indexOf(p.id); if (i >= 0) arr.splice(i, 1); else arr.push(p.id);
        row.classList.toggle('sel', arr.includes(p.id)); upd();
      } });
      l.appendChild(row);
    }
    c.appendChild(l);
    return c;
  };
  cols.append(side('You give', mine, st.give), side('You get', theirs, st.get));
  main.appendChild(verdict);
  main.appendChild(cols);
  upd();
}

function fa(ctx, main) {
  const { C, career, B, S } = ctx;
  let list = []; try { list = C.getFreeAgents(career) || []; } catch { /* ignore */ }
  let co = null; try { co = C.getHub(career)?.coach; } catch { /* ignore */ }
  main.appendChild(el('p', 'cr-dim', `Cap room ${C.formatMoney(co?.capRoom || 0)}. Free agents choose by money, role and how good your team is.`));
  const l = el('div', 'cr-list');
  for (const p of list) l.appendChild(li({ left: [el('span', 'cr-pos', p.pos)], title: p.name, sub: [`Age ${p.age}`, p.potential ? 'Pot ' + p.potential : '', 'Asks ' + (p.askLabel || C.formatMoney(p.ask?.salary || 0)), p.note || ''].filter(Boolean).join(' · '),
    right: [ovr(p.ovr)], onClick: () => ctx.modal(`Sign ${p.name}?`, (body, close) => {
      const bid = { salary: p.ask?.salary || 0, years: p.ask?.years || 1 };
      const show = el('div', 'cr-stats');
      const upd = () => show.replaceChildren(stat(C.formatMoney(bid.salary), 'per season'), stat(bid.years, bid.years === 1 ? 'year' : 'years'));
      body.appendChild(show);
      body.appendChild(S([[0.9, '-10%'], [1, 'Their ask'], [1.1, '+10%'], [1.25, '+25%']], 1, (k) => { bid.salary = Math.round((p.ask?.salary || 0) * k / 1000) * 1000; upd(); }));
      body.appendChild(S([[1, '1 yr'], [2, '2 yr'], [3, '3 yr'], [4, '4 yr']], bid.years, (k) => { bid.years = k; upd(); }));
      body.appendChild(el('div', 'cr-acts', [B('Make the offer', 'primary', () => {
        let r; try { r = C.signFreeAgent(career, p.id, bid); } catch (e) { console.error(e); }
        ctx.persist(); close();
        ctx.toast(r?.reason || (r?.accepted ? `${p.name} signs!` : 'Not this time.'), 4);
        ctx.rerender();
      })]));
      upd();
    }) }));
  if (!list.length) l.appendChild(el('p', 'cr-empty', 'No free agents right now. The pool fills up in the offseason.'));
  main.appendChild(l);
}

function draft(ctx, main) {
  const { C, career, act, B } = ctx;
  let b = null; try { b = C.getDraftBoard(career); } catch (e) { console.error(e); }
  if (!b) { main.appendChild(el('p', 'cr-empty', 'The draft board opens after the season.')); return; }
  const on = !!b.onTheClock && career.phase === 'offseason-draft';
  main.appendChild(el('div', `cr-alert ${on ? '' : 'teal'}`, [el('span', '', on ? '⏰' : '🎓'), el('div', '', [el('b', '', on ? `You're on the clock: pick ${b.pickNo} (round ${b.round})` : `Season ${b.season} college class`),
    el('span', '', `${b.scoutPoints ?? 0} scouting points. Scouting narrows a prospect's range.${career.phase !== 'offseason-draft' ? ' Picks are made in draft week after the season.' : ''}`)])]));
  const grid = el('div', 'cr-grid two');
  const pc = card('Prospects', []);
  const l = el('div', 'cr-list');
  for (const p of b.prospects || []) {
    const dots = '●'.repeat(p.scouted || 0) + '○'.repeat(Math.max(0, 3 - (p.scouted || 0)));
    const right = p.drafted ? tag(p.drafted, 'cream') : el('div', 'cr-row2', [
      (b.scoutPoints ?? 0) > 0 && (p.scouted || 0) < 3 ? B('🔭', 'small ghost', () => act(() => C.scout(career, p.id), 'Scouted')) : null,
      on ? B('Draft', 'small primary', () => { const r = act(() => C.draftPick(career, p.id), (x) => x?.text || `${p.name} drafted`); void r; }) : null].filter(Boolean));
    l.appendChild(li({ left: [el('span', 'cr-pos', p.pos)], title: p.name, sub: `OVR ${p.ovrRange?.[0]}–${p.ovrRange?.[1]} · Pot ${p.potential || '?'} · ${dots} · ${p.college || ''}${p.note ? ' · ' + p.note : ''}`,
      right, cls: p.drafted ? 'out' : '' }));
  }
  pc.appendChild(l);
  grid.appendChild(pc);
  const oc = card('Draft order', []);
  const ol = el('div', 'cr-list');
  for (const o of (b.order || []).slice(0, 24)) {
    let pn = ''; if (o.playerId) { try { pn = C.getPlayer(career, o.playerId)?.name || ''; } catch { /* ignore */ } }
    ol.appendChild(li({ left: [el('span', 'cr-pos', String(o.pick))], title: o.abbr || '', sub: `Round ${o.round}${pn ? ' · ' + pn : ''}`, cls: o.teamId === career.userTeamId ? 'me' : '' }));
  }
  oc.appendChild(ol);
  grid.appendChild(oc);
  main.appendChild(grid);
}

// ------------------------------------------------------------------ Office
function officeTab(ctx, main, hub) {
  const { C, career, B } = ctx;
  const co = hub.coach || {};
  main.appendChild(el('div', 'cr-h', [el('h2', '', 'Office')]));
  const grid = el('div', 'cr-grid two');
  main.appendChild(grid);
  const bc = card('Board confidence', [], co.boardConfidence < 35 ? 'coral' : 'sun', co.jobSecurity || '');
  bc.appendChild(el('div', 'cr-stats', [stat(`${Math.round(co.boardConfidence ?? 0)}%`, co.boardLabel || 'confidence')]));
  bc.appendChild(bar(pct(co.boardConfidence), 'hot', null, true));
  if (co.expectation) bc.appendChild(el('p', '', `🎯 ${co.expectation.label}: ${co.expectation.goal || ''}`));
  if (co.fired) bc.appendChild(el('p', '', 'The board has let you go. Find a new club in Job offers.'));
  grid.appendChild(bc);

  let fin = null; try { fin = C.getFinances(career); } catch { /* ignore */ }
  if (fin) {
    const fc = card('Finances', [], '', fin.budgetLabel || '');
    fc.appendChild(el('div', 'cr-stats', [stat(C.formatMoney(fin.cash || 0), 'club cash'), stat(C.formatMoney(fin.payroll || 0), 'payroll'), stat(C.formatMoney(fin.capRoom || 0), 'cap room')]));
    if (fin.cap) { const b = bar((fin.payroll || 0) / fin.cap, (fin.payroll || 0) > fin.cap ? 'coral' : 'sun', null, true); b.style.margin = '8px 0'; fc.appendChild(b); fc.appendChild(el('div', 'cr-dim', `Salary cap ${C.formatMoney(fin.cap)}`)); }
    const skip = /^(team cash|payroll|salary cap|cap room)$/i;
    fc.appendChild(moneyLines((fin.lines || []).filter((x) => !skip.test(x.label || '')), C));
    grid.appendChild(fc);
  }
  let jobs = []; try { jobs = C.getJobOffers(career) || []; } catch { /* ignore */ }
  const jc = card('Job offers', [el('p', 'cr-dim', jobs.length ? `${jobs.length} club${jobs.length > 1 ? 's want' : ' wants'} to talk.` : 'Win big and other clubs will call.')]);
  if (jobs.length) jc.appendChild(el('div', 'cr-acts', [B('See offers', 'primary', () => ctx.jobOffers())]));
  grid.appendChild(jc);
  // [deals] club partners: kit sponsor, endorsements, media days, the training centre they pay for
  main.appendChild(el('div', 'cr-h', [el('h2', '', 'Partners')]));
  const dg = el('div', 'cr-grid two');
  main.appendChild(dg);
  try {
    renderDeals({ view: C.getDealsView(career), mode: 'coach', B, S: ctx.S, act: ctx.act, toast: ctx.toast, modal: ctx.modal, persist: ctx.persist, after: () => ctx.rerender(), fmt: C.formatMoney,
      api: { sign: (id) => C.acceptSponsor(career, id), haggle: (id, a) => C.haggleSponsor(career, id, a), decline: (id) => C.declineSponsor(career, id), drop: (id) => C.dropSponsor(career, id), duty: (id, k) => C.setDealDuty(career, id, k), facility: () => C.buyFacility(career) } }, dg);
  } catch (e) { console.error(e); }
}

export const coachTabs = { team: teamTab, train: trainTab, market: marketTab, office: officeTab };
export { POS_LONG };
