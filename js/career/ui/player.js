// Spikeline Volleyball: career screens for the PLAYER role: Train (focus, workload, ratings, gear shop),
// Deals (contract, offers, sponsors, trade request, money) and Me (profile, stats, history, Hall of Fame, retire).
import { RATING_KEYS, RATING_LABELS } from '../../data/teams.js';
import { drawPlayerFigure } from '../../ui/teambuilder.js';
import { el, card, stat, tag, li, bar, ovr, pct, moneyLines, RATING_ICON, POS_LONG } from './widgets.js';

const me = (ctx) => { try { return ctx.C.getPlayer(ctx.career, ctx.career.userPlayerId); } catch { return null; } };

function trainTab(ctx, main, hub) {
  const { C, career, S, act } = ctx;
  const pl = hub.player || {};
  const p = me(ctx) || {};
  main.appendChild(el('div', 'cr-h', [el('h2', '', 'Training')]));
  const grid = el('div', 'cr-grid two');
  main.appendChild(grid);

  const focus = pl.trainingFocus || 'balanced';
  const work = pl.workload || 'normal';
  const plan = card('This week', [], 'sun', pl.energy != null ? `Energy ${Math.round(pl.energy)}` : '');
  plan.appendChild(el('p', 'cr-dim', 'Pick what you work on. Extra practice grows ratings faster but drains energy (tired players play worse and get hurt more). Rest refills energy.'));
  plan.appendChild(S([['balanced', '⚖ Balanced'], ...RATING_KEYS.map((k) => [k, `${RATING_ICON[k]} ${RATING_LABELS[k]}`])], focus, (k) => act(() => C.setTrainingFocus(career, k, work), 'Training focus set')));
  plan.appendChild(el('div', 'cr-sub', []));
  plan.appendChild(S([['rest', '😴 Rest'], ['normal', '🏐 Normal'], ['extra', '🔥 Extra practice']], work, (k) => act(() => C.setTrainingFocus(career, focus, k), k === 'rest' ? 'Resting this week' : k === 'extra' ? 'Extra practice this week' : 'Normal week')));
  if (pl.energy != null) { plan.appendChild(el('div', 'cr-sub')); plan.appendChild(bar(pct(pl.energy), pl.energy < 35 ? 'coral' : '', null, true)); }
  grid.appendChild(plan);

  const rc = card('Your ratings', [], '', p.potential ? tag('Potential ' + p.potential, 'sun') : '');
  rc.appendChild(el('div', 'cr-row2', [ovr(p.ovr ?? pl.ovr, true), el('div', '', [el('b', '', `${POS_LONG[p.pos] || ''} · Age ${p.age ?? ''}`), el('div', 'cr-dim', 'Ratings move in small steps every week. Your peak years are about 26 to 30.')])]));
  const bars = el('div', 'cr-bars'); bars.style.marginTop = '10px';
  for (const k of RATING_KEYS) {
    const v = Number(p.ratings?.[k]) || 0;
    bars.append(el('span', 'k', `${RATING_ICON[k]} ${RATING_LABELS[k]}`), bar(v / 10, k === focus ? 'hot' : ''), el('span', 'v', v.toFixed(1)));
  }
  rc.appendChild(bars);
  grid.appendChild(rc);

  let shop = []; try { shop = C.getShop(career) || []; } catch (e) { console.error(e); }
  if (shop.length) {
    const sc = card('Gear & team around you', [], '', hub.money?.label || '');
    const list = el('div', 'cr-list');
    for (const it of shop) {
      const maxed = it.maxed ?? (it.maxTier != null && it.tier >= it.maxTier);
      list.appendChild(li({ title: `${it.name}${it.maxTier > 1 ? ` · ${'★'.repeat(it.tier || 0)}${'☆'.repeat(Math.max(0, it.maxTier - (it.tier || 0)))}` : ''}`,
        sub: [it.desc, it.effect && it.effect !== 'None yet' ? 'Now: ' + it.effect : '', !maxed && it.nextEffect ? 'Next: ' + it.nextEffect : '', it.upkeepLabel || ''].filter(Boolean).join(' · '),
        right: maxed ? tag('Maxed', 'teal') : ctx.B(`${it.owned ? 'Upgrade' : 'Buy'} ${it.priceLabel || ''}`, 'small green', () => act(() => C.buy(career, it.id), (r) => r?.text || 'Bought')) }));
    }
    sc.appendChild(list);
    grid.appendChild(sc);
  }
}

function dealsTab(ctx, main, hub) {
  const { C, career, act, B } = ctx;
  const pl = hub.player || {};
  main.appendChild(el('div', 'cr-h', [el('h2', '', 'Deals')]));
  const grid = el('div', 'cr-grid two');
  main.appendChild(grid);

  // contract + offers + trade request
  let offers = []; try { offers = C.getOffers(career) || []; } catch { /* ignore */ }
  const cc = card('Contract', [], 'sun', pl.contract?.years != null ? `${pl.contract.years} yr left` : '');
  cc.appendChild(el('div', 'cr-stats', [stat(C.formatMoney(pl.contract?.salary || 0), 'per season'), stat(hub.team?.abbr || '–', 'team'), stat(pl.role || '–', 'role')]));
  if (offers.length) cc.appendChild(el('div', 'cr-acts', [B(`✉️ ${offers.length} offer${offers.length > 1 ? 's' : ''} waiting`, 'primary', () => ctx.offers())]));
  cc.appendChild(el('div', 'cr-acts', [B('Request a trade', 'small ghost', () => {
    ctx.modal('Ask for a trade?', (body, close) => {
      body.appendChild(el('p', '', 'Your agent tells the front office you want out. They try to move you before the trade deadline (week 15) or in the offseason. Your coach and teammates will hear about it.'));
      body.appendChild(el('div', 'cr-acts', [B('Ask out', 'primary', () => { close(); act(() => C.requestTrade(career), (r) => r?.text || 'Trade request sent'); }), B('Never mind', 'ghost', () => close())]));
    });
  })]));
  grid.appendChild(cc);

  // sponsor offers
  let so = []; try { so = C.getSponsorOffers(career) || []; } catch { /* ignore */ }
  const oc = card('Sponsor offers', [], so.length ? 'teal' : '', so.length ? `${so.length} new` : '');
  const ol = el('div', 'cr-list');
  for (const o of so) {
    const row = el('div', 'cr-li');
    const g = el('div', 'grow', [el('b', '', `${o.brand}`), el('span', '', `${o.category || ''}${o.tagline ? ' · “' + o.tagline + '”' : ''}`),
      el('span', '', `${o.perSeasonLabel || C.formatMoney(o.perSeason || 0)}/season · ${o.seasons} season${o.seasons > 1 ? 's' : ''}${o.exclusive ? ' · exclusive' : ''}`)]);
    if (o.bonus?.text) g.appendChild(el('span', '', '🎯 ' + o.bonus.text));
    if (o.conflict) g.appendChild(el('span', 'cr-down', '⚠ ' + o.conflict));
    row.append(g, B('Sign', 'small primary', () => act(() => C.acceptSponsor(career, o.id), `Signed with ${o.brand}`)));
    ol.appendChild(row);
  }
  if (!so.length) ol.appendChild(el('p', 'cr-dim', 'No offers this week.'));
  oc.appendChild(ol);
  grid.appendChild(oc);

  // active sponsors
  let active = []; try { active = C.getSponsors(career) || []; } catch { /* ignore */ }
  const ac = card('Your sponsors', [], '', `${active.length} active`);
  const al = el('div', 'cr-list');
  for (const s of active) {
    const m = /(\d+)\s*\/\s*(\d+)/.exec(s.progress || '');
    const row = el('div', 'cr-li');
    const g = el('div', 'grow', [el('b', '', `${s.brand}`), el('span', '', `${s.category || ''} · ${C.formatMoney(s.perSeason || 0)}/season · ${s.seasonsLeft ?? '?'} left`)]);
    if (s.bonus?.text) g.appendChild(el('span', '', '🎯 ' + s.bonus.text));
    if (m) { const b = bar(+m[1] / Math.max(1, +m[2]), 'hot'); b.style.marginTop = '4px'; g.appendChild(b); g.appendChild(el('span', '', s.progress)); }
    row.append(g, B('Drop', 'small ghost', () => ctx.modal(`Drop ${s.brand}?`, (body, close) => {
      body.appendChild(el('p', '', 'Ending a deal early costs a little reputation. The money stops now.'));
      body.appendChild(el('div', 'cr-acts', [B('Drop the deal', 'red', () => { close(); act(() => C.dropSponsor(career, s.id), 'Deal ended'); }), B('Keep it', 'ghost', () => close())]));
    })));
    al.appendChild(row);
  }
  if (!active.length) al.appendChild(el('p', 'cr-dim', 'No deals yet. Win, put up numbers and grow your reputation to get brands calling.'));
  ac.appendChild(al);
  grid.appendChild(ac);

  // money
  let fin = null; try { fin = C.getFinances(career); } catch { /* ignore */ }
  if (fin) {
    const fc = card('Money', [], '', fin.netWorthLabel || '');
    fc.appendChild(el('div', 'cr-stats', [stat(C.formatMoney(fin.cash || 0), 'cash'), stat(C.formatMoney(fin.salary || 0), 'salary'), stat(C.formatMoney(fin.sponsorIncome || 0), 'sponsors')]));
    if (fin.lines?.length) fc.appendChild(moneyLines(fin.lines.filter((x) => !/^(salary|sponsors)$/i.test(x.label || '')), C));
    grid.appendChild(fc);
  }

}

function meTab(ctx, main, hub) {
  const { C, career, B } = ctx;
  const p = me(ctx) || {};
  main.appendChild(el('div', 'cr-h', [el('h2', '', p.name || 'Me')]));
  const grid = el('div', 'cr-grid two');
  main.appendChild(grid);

  const prof = card('Profile', [], '', p.contract?.label || '');
  const fig = document.createElement('canvas'); fig.width = 160; fig.height = 250; fig.style.width = '80px'; fig.style.height = '125px';
  try {
    const t = C.getTeam(career, career.userTeamId) || {};
    drawPlayerFigure(fig.getContext('2d'), { colors: t.colors || { primary: '#FF5A4E', secondary: '#1B1033', accent: '#FFD23F', number: '#FFF4E0', shorts: '#1B1033' }, liberoColor: t.liberoColor || '#19C3B1', style: t.style || 'solid' },
      { ...p, look: p.look || {} }, { x: 10, y: 4, w: 140, h: 242 });
  } catch { /* decoration */ }
  prof.appendChild(el('div', 'cr-row2', [fig, el('div', '', [ovr(p.ovr, true), el('div', '', [el('b', '', `#${p.num ?? ''} · ${POS_LONG[p.pos] || ''}`)]),
    el('div', 'cr-dim', `Age ${p.age ?? ''} · ${p.look?.height ? p.look.height.toFixed(2) + ' m' : ''}`), el('div', 'cr-dim', hub.team?.name || '')])]));
  if (p.traits?.length) { const tg = el('div', 'cr-tags', p.traits.map((t) => tag(t.name || t, 'teal'))); tg.style.marginTop = '8px'; prof.appendChild(tg); for (const t of p.traits) if (t.desc) prof.appendChild(el('div', 'cr-dim', `${t.name}: ${t.desc}`)); }
  grid.appendChild(prof);

  const s = p.stats?.season || {};
  const sc = card('This season', [], 'sun');
  sc.appendChild(el('div', 'cr-stats', [stat(s.matches ?? 0, 'matches'), stat(s.kills ?? 0, 'kills'), stat(s.aces ?? 0, 'aces'), stat(s.blocks ?? 0, 'blocks'), stat(s.digs ?? 0, 'digs'), stat(s.assists ?? 0, 'assists')]));
  grid.appendChild(sc);

  const cs = p.stats?.career || {};
  const hc = card('Career', []);
  hc.appendChild(el('div', 'cr-stats', [stat(cs.matches ?? 0, 'matches'), stat(cs.kills ?? 0, 'kills'), stat(cs.aces ?? 0, 'aces'), stat(cs.blocks ?? 0, 'blocks'), stat(cs.digs ?? 0, 'digs')]));
  const seasons = p.seasons || [];
  if (seasons.length) {
    const tbl = el('table', 'cr-table'); tbl.style.marginTop = '10px';
    tbl.appendChild(el('tr', '', ['Season', 'Team', 'OVR', 'K', 'A', 'B', 'D'].map((x) => el('th', '', x))));
    for (const r of seasons.slice(-8).reverse()) tbl.appendChild(el('tr', '', [String(r.season ?? ''), r.teamName || r.team || r.teamAbbr || '', String(r.ovr ?? ''), String(r.kills ?? 0), String(r.aces ?? 0), String(r.blocks ?? 0), String(r.digs ?? 0)].map((x, i) => el('td', i === 1 ? 't' : '', x))));
    hc.appendChild(tbl);
  }
  if (p.awards?.length) { const tg = el('div', 'cr-tags', p.awards.map((a) => tag(`🏅 ${a.name || a.label || a} ${a.season ? 'S' + a.season : ''}`, 'sun'))); tg.style.marginTop = '8px'; hc.appendChild(tg); }
  grid.appendChild(hc);

  let hof = null; try { hof = C.getHallOfFame(career, career.userPlayerId); } catch { /* ignore */ }
  if (hof) {
    const fc = card('Hall of Fame', [], '', tag(hof.label || '', /Famer/.test(hof.label || '') ? 'sun' : 'cream'));
    fc.appendChild(el('div', 'cr-stats', [stat(Math.round(hof.score || 0), 'score')]));
    fc.appendChild(bar(Math.min(1, (hof.score || 0) / 100), 'hot', null, true));
    const hl = (hof.lines || []).slice(0, 6).map((l) => (typeof l === 'string' ? l : { label: l.label, value: `+${l.points ?? l.value ?? 0}` }));
    if (hl.length) fc.appendChild(moneyLines(hl, C));
    grid.appendChild(fc);
  }

  const rt = card('Retire', [el('p', 'cr-dim', 'Hang up the shoes. Clubs may offer you a coaching job, which turns this save into a coach career.')]);
  rt.appendChild(el('div', 'cr-acts', [B('Retire…', 'small red', () => ctx.modal('Retire now?', (body, close) => {
    body.appendChild(el('p', '', 'This ends your playing career for good.'));
    body.appendChild(el('div', 'cr-acts', [B('Retire', 'red', () => { close(); const r = ctx.act(() => C.retire(career)); if (r?.ok !== false) ctx.jobOffers(); }), B('Keep playing', 'ghost', () => close())]));
  }))]));
  grid.appendChild(rt);
}

export const playerTabs = { train: trainTab, deals: dealsTab, me: meTab };
