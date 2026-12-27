// Spikeline Volleyball: the national-team BEACH event screens for the sand tour career ([intl]). Called from
// js/career/ui/sand.js through a few small hooks: the world-ranking strip in the "Your pair" card, the event card that
// replaces the next-match card (from the cut until the event is over), a card in the season review, and the moments
// after an advance (call-up / so close, the medal ceremony). Logic: js/career/intlsand.js. Styles: intl.css (ix-*).
// ctx = { career, host, B, S, toast, persist, rerender, advance, show, review, go }
import * as SI from '../intlsand.js';
import { el, jersey, card, confetti } from './widgets.js';
import { flag, emblem } from './intl.js';
import { nationView } from '../intl.js';

const MEDAL_ICON = { gold: '🥇', silver: '🥈', bronze: '🥉' };
const MEDAL_LABEL = { gold: 'Gold', silver: 'Silver', bronze: 'Bronze' };
const LENGTH_OPTS = [['bquick', 'Quick · 1 set to 15'], ['b21', '1 set to 21'], ['bbo3', 'Best of 3 (21, 21, 15)']];
const WIND_IC = ['🍃', '🍃', '💨', '🌪️'];
const GOING = ['picked', 'replacement', 'standin'];
export const PHASE = SI.SAND_INTL_PHASE;

const kitTeam = (side) => ({ colors: side?.colors || side?.country?.kit || {}, style: side?.style || side?.country?.style || 'solid', abbr: side?.abbr || side?.country?.code || '' });
const roleOf = (career) => career.league.players[career.userPlayerId]?.role === 'blocker' ? 'Blocker (Player 2, at the net)' : 'Defender (Player 1, in defence)';
const safe = (fn, d = null) => { try { return fn(); } catch (e) { console.error(e); return d; } };

/** Does the national event replace the hub's next-match card now? */
export const owns = (career) => safe(() => SI.sandIntlOwns(career), false);

// ------------------------------------------------------------------ hub strip (inside the "Your pair" card)
export function rankStrip(ctx, hub, cardEl) {
  const s = hub?.summit;
  if (!s || !cardEl) return;
  const inCut = !!s.inCut;
  const label = s.live ? (s.live.userIn ? `${s.short}: you're in` : s.short)
    : s.cut?.current ? (s.cut.going ? 'Qualified!' : `Cut: #${s.cut.userRank ?? '–'}`)
      : `${inCut ? 'In the top' : 'Top'} ${s.cutSize} → ${s.short}${s.inSeasons === 0 ? ' this season' : ` S${s.season}`}`;
  const b = el('button', `ix-strip si-strip${inCut ? ' in' : ''}`, [flag(s.country, 'sm'), el('b', '', s.rank ? `#${s.rank}` : '–'), el('span', '', 'World'), el('em', '', label), el('i', '', '›')]);
  b.type = 'button';
  b.title = s.text || '';
  b.addEventListener('click', () => { ctx.host.sfx?.click?.(); summitSheet(ctx); });
  cardEl.appendChild(b);
}

/** Bottom sheet: where you stand for the national event (the cut line), and the past events. */
function summitSheet(ctx) {
  const { career } = ctx;
  const s = safe(() => SI.sandIntlHub(career));
  if (!s) return;
  const { pg, main } = page(ctx, s.name);
  main.appendChild(el('div', 'ix-rhead', [emblem('games', 70), el('div', '', [el('b', '', s.name), el('span', '', `The beach event of the big games, every 4 seasons. The top ${s.cutSize} pairs of the world ranking after the Tour Finals qualify their country.`),
    el('span', 'cr-dim', s.text || '')])]));
  const q = safe(() => SI.sandQualification(career));
  if (q) {
    main.appendChild(el('h3', 'ix-h3', s.cut?.current ? `The cut (season ${s.cut.season})` : `If the cut were today (season ${s.season} counts)`));
    const rows = el('div', 'ix-rtable');
    rows.appendChild(el('div', 'ix-tr th', [el('span', 'n', '#'), el('span', 'mv', ''), el('span', 'nm', 'Pair'), el('span', 'tm', ''), el('span', 'ov', 'OVR'), el('span', 'pt', 'Pts')]));
    const list = s.cut?.current ? s.cut.entries : q.qualified.filter((x) => !x.withdrawn).map((x) => ({ rank: x.rank, name: x.name, points: x.points, ovr: x.ovr, country: nationView(x.country), isUser: x.roster.includes(career.userPlayerId), standIn: x.standIn, replacement: x.replacement }));
    const row = (r, label) => el('div', `ix-tr cut${r.isUser ? ' me' : ''}`, [el('span', 'n', String(r.rank ?? '–')), el('span', 'mv', ''),
      el('span', 'nm', [flag(r.country, 'sm'), el('b', '', label || r.name), r.standIn ? el('em', '', 'stand-in') : r.replacement ? el('em', '', 'late') : null]),
      el('span', 'tm', r.country?.code || ''), el('span', 'ov', r.ovr ? String(r.ovr) : ''), el('span', 'pt', r.points ? String(r.points) : '')]);
    list.forEach((r) => rows.appendChild(row(r)));
    rows.appendChild(el('div', 'ix-cutline', [el('span', '', `Top ${s.cutSize}: ${s.short}`)]));
    if (s.rank && s.rank > s.cutSize) rows.appendChild(row({ rank: s.rank, country: s.country, isUser: true, points: s.points }, `Your pair · ${s.gapToCut} pts to go`));
    main.appendChild(rows);
  }
  const hist = safe(() => SI.sandIntlHistory(career), { events: [], medals: [] });
  if (hist.events.length) {
    main.appendChild(el('h3', 'ix-h3', 'Past events'));
    for (const h of hist.events) main.appendChild(el('div', 'ix-note', [el('b', '', `Season ${h.season}: `), `${MEDAL_ICON.gold} ${h.gold.name} (${h.gold.country.name}) · ${MEDAL_ICON.silver} ${h.silver.name} · ${MEDAL_ICON.bronze} ${h.bronze.name}`, h.userIn ? el('em', '', ` · you: ${h.userFinish}`) : null]));
  }
  ctx.show(pg);
}

function page(ctx, title, onBack) {
  const pg = el('div', 'ix-page');
  const back = ctx.B('‹ Back', 'small ghost', onBack || (() => ctx.rerender()));
  const main = el('div', 'ix-main');
  pg.append(el('div', 'ix-top', [back, el('h2', '', title)]), main);
  return { pg, main };
}

// ------------------------------------------------------------------ the event card (replaces the next-match card)
export function phaseCard(ctx, hub) {
  const { career, B } = ctx;
  const s = hub?.summit || safe(() => SI.sandIntlHub(career));
  const ev = safe(() => SI.getSandIntlEvent(career));
  if (career.phase !== PHASE) {
    // the cut is made, the event opens with the next advance
    const cut = s?.cut;
    const c = card(s?.name || 'National event', [], `ix-phase ${cut?.going ? 'sun' : 'teal'}`, `Season ${career.season}`);
    c.appendChild(el('div', 'ix-rrow', [emblem('games', 60), el('p', 'ix-small', [el('b', '', statusTitle(cut).join('')), el('br'), cut ? statusText(cut, s) : ''])]));
    c.appendChild(el('div', 'cr-acts', [B('🏅 Season review', 'big', () => ctx.review?.()), B(`To the ${s?.short || 'event'} ▶`, 'big primary', () => ctx.advance())]));
    return c;
  }
  if (!ev) return card('National event', ['Loading…']);
  const nx = safe(() => SI.sandIntlNext(career));
  const c = card(ev.name, [], 'ix-phase sun', ev.done ? 'Final' : `Round ${ev.roundNo} of ${ev.rounds}`);
  if (nx) {
    c.appendChild(vsRow(nx, false));
    c.appendChild(el('p', 'center ix-small', `You play for ${nx.me.country.name} with ${nx.me.players.find((p) => !p.user)?.name || 'your partner'} · ${nx.venueName}`));
    c.appendChild(el('div', 'cr-acts', [B(nx.stage === 'gold' ? '🥇 Play for gold' : nx.stage === 'bronze' ? '🥉 Play for bronze' : '▶ Play match', 'big primary', () => matchPreview(ctx, nx)), B('⏩ Simulate', 'big', () => simulate(ctx, nx))]));
  } else if (ev.done) {
    c.appendChild(podium(ev, 'sm'));
    c.appendChild(el('p', 'center ix-small', ev.userIn ? `${ev.userCountry.name}: ${ev.userFinish}.` : `${ev.medals.gold.name} (${ev.medals.gold.country.name}) take gold.`));
    c.appendChild(el('div', 'cr-acts', [B('🏅 Medal ceremony', 'big', () => medalCeremony(ctx)), B('Begin the offseason ▶', 'big primary', () => ctx.advance())]));
  } else {
    const line = ev.userIn ? (ev.userOut ? `Your pair is out (${ev.userFinish}). Follow the rest of the ${ev.short}.` : 'Waiting for the next round.') : `${ev.userCountry.name} play without you. Follow the ${ev.short}.`;
    c.appendChild(el('div', 'ix-rrow', [emblem('games', 60), el('p', 'ix-small', [ev.roundLabel, el('br'), line])]));
    c.appendChild(el('div', 'cr-acts', [B('⏩ Sim the round', 'big primary', () => ctx.advance())]));
  }
  c.appendChild(el('div', 'cr-acts', [B('Pools & bracket ›', 'small ghost', () => eventScreen(ctx))]));
  return c;
}

function sideBox(side, big) {
  return el('div', `ix-side${big ? ' big' : ''}`, [jersey(kitTeam(side), big ? 82 : 70, side.players?.[0]?.num ?? 1),
    el('div', 'nm', [flag(side.country, big ? 'lg' : ''), el('b', '', big ? side.country.name : side.country.code)]),
    el('span', '', side.name), el('span', 'cr-dim', `${side.rank ? '#' + side.rank : 'Fed.'} · OVR ${side.ovr ?? '–'}`)]);
}
function vsRow(nx, big) {
  if (big) return el('div', 'vsrow', [sideBox(nx.me, true), el('div', 'cr-vs', 'VS'), sideBox(nx.opponent, true)]);
  return el('div', 'ix-vs', [sideBox(nx.me), el('div', 'ix-mid', [emblem('games', 56), el('b', '', nx.stageLabel.replace(/ · Pool [A-D]$/, '')), el('span', '', nx.pool ? `Pool ${nx.pool}` : nx.venueName)]), sideBox(nx.opponent)]);
}

function podium(ev, size = '') {
  const col = (medal, cls) => {
    const t = ev.medals[medal];
    return el('div', `ix-pod ${cls}${t.isUser ? ' me' : ''}`, [el('span', 'md', MEDAL_ICON[medal]), flag(t.country, size === 'sm' ? '' : 'lg'), el('b', '', t.name), el('small', 'si-cty', t.country.name), el('div', 'step', MEDAL_LABEL[medal])]);
  };
  return el('div', `ix-podium ${size}`, [col('silver', 's2'), col('gold', 's1'), col('bronze', 's3')]);
}

/** A card for the season review panel in an event season (or null). */
export function reviewCard(ctx) {
  const s = safe(() => SI.sandIntlHub(ctx.career));
  const cut = s?.cut;
  if (!cut || !cut.current) return null;
  const c = el('div', `cr-card ${cut.going ? 'sun' : 'teal'} si-review`);
  c.append(el('h4', '', cut.name), el('div', 'cr-row2', [emblem('games', 54), el('div', '', [el('b', '', statusTitle(cut).join('')), el('div', 'cr-dim', statusText(cut, s))])]));
  c.style.margin = '0 0 12px';
  return c;
}
function statusTitle(cut) {
  const st = cut.userStatus;
  return st === 'picked' ? ["You're ", 'in!'] : st === 'replacement' ? ['Late ', 'call-up!'] : st === 'standin' ? ['Called up as a ', 'stand-in!'] : st === 'injured' || st === 'withdrawn' ? ['Injured: ', 'no Summit'] : cut.userRank && cut.userRank <= cut.cutSize + 2 ? ['So ', 'close'] : ['Not ', 'this time'];
}
function statusText(cut, s) {
  const N = s.country.name;
  const st = cut.userStatus;
  if (st === 'picked') return `World #${cut.userRank} after the Tour Finals: you play for ${N} at the ${cut.name}. It opens next, before the offseason.`;
  if (st === 'replacement') return `A pair ahead of you withdrew injured: your pair (#${cut.userRank}) takes the spot for ${N}.`;
  if (st === 'standin') return `An injured player's pair keeps ${N}'s spot, and you step in next to the healthy partner.`;
  if (st === 'injured') return `You are injured: a stand-in plays next to your partner for ${N}.`;
  if (st === 'withdrawn') return `Your pair withdraws injured. The next-ranked pair takes the spot.`;
  if (st === 'no-pair') return 'No partner at the cut: no world ranking, no call-up.';
  return `Your pair finished #${cut.userRank} in the world. The top ${cut.cutSize} made it. Climb the ranking for the next one (season ${(cut.season || 0) + 4}).`;
}

// ------------------------------------------------------------------ moments after an advance
/** Called by sand.js advanceRecap right after advance. Returns true when it showed a screen. */
export function afterAdvance(ctx, before, after) {
  if (before === 'offseason' && after === PHASE) { callUpMoment(ctx); return true; }
  if (before === PHASE && after === PHASE) {
    const ev = safe(() => SI.getSandIntlEvent(ctx.career));
    if (ev?.done) { medalCeremony(ctx); return true; }
  }
  return false;
}

export function callUpMoment(ctx) {
  const { career, B } = ctx;
  const s = safe(() => SI.sandIntlHub(career));
  const ev = safe(() => SI.getSandIntlEvent(career));
  const cut = s?.cut;
  if (!s || !cut || !ev) { ctx.rerender(); return; }
  const going = GOING.includes(cut.userStatus);
  const m = el('div', `cr-moment ix-moment si-callup${going ? ' win' : ''}`);
  if (going) m.appendChild(confetti(34));
  const [a, b] = statusTitle(cut);
  m.append(el('div', 'kick', `Season ${cut.season} · ${cut.name}`), emblem('games', 84), el('h1', '', [a, el('em', '', b)]),
    el('div', 'ix-cty big', [flag(s.country, 'xl'), el('b', '', going ? `${ev.userTeam?.name || ''} · ${s.country.name}` : s.country.name)]),
    el('div', 'sub', statusText(cut, s).replace(' It opens next, before the offseason.', ' Four pools of four, then the quarter-finals, semis and the medal matches.')));
  const chips = el('div', 'ix-chips center');
  for (const e of cut.entries) chips.appendChild(el('span', `ix-pchip${e.isUser ? ' me' : ''}`, [flag(e.country, 'sm'), `#${e.rank} ${e.name}`, e.standIn ? el('em', '', ' stand-in') : e.replacement ? el('em', '', ' late') : null]));
  for (const n of cut.near || []) if (!cut.entries.some((e) => e.rank === n.rank)) chips.appendChild(el('span', `ix-pchip out${n.isUser ? ' me' : ''}`, [flag(n.country, 'sm'), `#${n.rank} ${n.name}`]));
  m.appendChild(chips);
  m.appendChild(el('div', 'btns', [B(going ? 'To the Summit Beach ▶' : 'Follow the event ▶', 'big primary', () => ctx.rerender()), B('Pools & bracket', 'big ghost', () => eventScreen(ctx))]));
  ctx.show(m);
}

export function medalCeremony(ctx) {
  const { career, B } = ctx;
  const ev = safe(() => SI.getSandIntlEvent(career));
  if (!ev || !ev.medals) { ctx.rerender(); return; }
  const md = ev.userMedal;
  const m = el('div', `cr-moment ix-moment ix-ceremony si-ceremony${md ? ' win ' + md : ''}`);
  m.append(confetti(md === 'gold' ? 80 : 40), el('div', 'kick', `${ev.name} · season ${ev.season}`));
  if (md) {
    m.appendChild(el('div', `ix-bigmedal ${md}`, [el('span', '', MEDAL_ICON[md])]));
    m.appendChild(el('h1', '', [el('em', '', MEDAL_LABEL[md].toUpperCase()), ' for ', ev.userCountry.name, '!']));
  } else m.appendChild(el('h1', '', ['The ', el('em', '', 'podium')]));
  m.appendChild(podium(ev));
  const sub = [];
  if (ev.userIn && ev.userLine) sub.push(`Your ${ev.short}: ${ev.userLine}.`);
  if (ev.userIn && !md) sub.push(`${ev.userTeam?.name} (${ev.userCountry.name}): ${ev.userFinish}.`);
  if (md) sub.push('The medal goes into your career record and your Hall of Fame score.');
  if (sub.length) m.appendChild(el('div', 'sub', sub.join(' ')));
  m.appendChild(el('div', 'btns', [B('Continue ▶', 'big primary', () => ctx.rerender()), B('Pools & bracket', 'big ghost', () => eventScreen(ctx))]));
  ctx.show(m);
}

// ------------------------------------------------------------------ pools & bracket
export function eventScreen(ctx) {
  const ev = safe(() => SI.getSandIntlEvent(ctx.career));
  if (!ev) { ctx.toast('No national event yet.'); return; }
  const { pg, main } = page(ctx, ev.name);
  main.appendChild(el('div', 'ix-rhead', [emblem('games', 70), el('div', '', [el('b', '', `${ev.name} · season ${ev.season}`), el('span', '', `${ev.venueName} · ${ev.field.length} pairs · ${ev.roundLabel}`),
    el('span', 'cr-dim', ev.userIn ? `${ev.userTeam.name} (${ev.userCountry.name})${ev.userFinish ? ' · ' + ev.userFinish : ''}` : `${ev.userCountry.name}: you are not playing this one.`)])]));
  if (ev.medals) main.appendChild(podium(ev, 'sm'));
  const pools = el('div', 'ix-pools');
  for (const p of ev.pools) {
    const c = el('div', 'ix-pool', [el('h4', '', `Pool ${p.id}`)]);
    for (const r of p.table) c.appendChild(el('div', `ix-prow${r.isUser ? ' me' : ''}${r.pos <= 2 ? ' adv' : ''}`, [el('span', 'n', String(r.pos)), flag(r.country, 'sm'), el('b', '', r.name), el('span', 'wl', `${r.w}-${r.l}`), el('span', 'st', r.sets)]));
    pools.appendChild(c);
  }
  main.append(el('h3', 'ix-h3', 'Pools (top 2 go through)'), pools, el('h3', 'ix-h3', 'Knockout'));
  const br = el('div', 'ix-bracket');
  for (const [k, label] of [['qf', 'Quarter-finals'], ['sf', 'Semi-finals'], ['medal', 'Medal matches']]) {
    const ms = k === 'medal' ? [...ev.ko.gold, ...ev.ko.bronze] : ev.ko[k];
    const col = el('div', 'ix-col', [el('h4', '', label)]);
    if (!ms.length) col.appendChild(el('div', 'ix-tbd', 'To be decided'));
    for (const m of ms) {
      const side = (t, i) => el('div', `ix-ms${m.winner === t.key ? ' w' : ''}${t.isUser ? ' me' : ''}`, [flag(t.country, 'sm'), el('b', '', t.name), el('span', '', m.played ? String(m.sets[i]) : '')]);
      col.appendChild(el('div', `ix-m${m.stage === 'gold' ? ' gold' : m.stage === 'bronze' ? ' bronze' : ''}`, [m.stage === 'gold' ? el('small', '', '🥇 Gold') : m.stage === 'bronze' ? el('small', '', '🥉 Bronze') : null, side(m.a, 0), side(m.b, 1)]));
    }
    br.appendChild(col);
  }
  main.appendChild(br);
  if (ev.standIns?.length) main.appendChild(el('p', 'cr-dim', 'Stand-ins: ' + ev.standIns.map((x) => `${x.name} for ${x.outName} (${x.country.name}, injured)`).join(' · ')));
  main.appendChild(el('p', 'cr-dim', 'Ten pairs qualified through the world ranking; the other six are home-federation pairs from countries without a qualified pair.'));
  ctx.show(pg);
}

// ------------------------------------------------------------------ the user's matches
function condLine(cond) {
  return `${WIND_IC[cond.wind] || '🍃'} ${['Calm', 'Breezy', 'Windy', 'Gusty'][cond.wind] || ''} ${cond.kmh || ''} km/h · ☀️ ${cond.tempC}°C · 🏝️ ${cond.sand === 'firm' ? 'Firm sand' : cond.sand === 'deep' ? 'Deep sand' : 'Soft sand'}`;
}
function matchPreview(ctx, nx) {
  const { career, B, S } = ctx;
  const set = career.settings || {};
  const m = el('div', `cr-moment ix-moment sb-preview${nx.round === 'F' ? ' finals' : ''}`);
  m.append(el('div', 'kick', `${nx.eventName} · ${nx.stageLabel}`), vsRow(nx, true),
    el('div', 'sub', `${nx.round === 'F' ? '🏟️' : '📍'} ${nx.venueName} · ${condLine(nx.cond)}`),
    el('div', 'sub', `You play ${roleOf(career)} · national kit · position lock`));
  m.appendChild(el('div', 'btns', [S(LENGTH_OPTS, set.matchLength || 'b21', (k) => { try { career.settings.matchLength = k; ctx.persist(); } catch { /* ignore */ } })]));
  m.appendChild(el('div', 'btns', [B('▶ Play', 'big primary', () => play(ctx, nx)), B('⏩ Simulate', 'big', () => simulate(ctx, nx)), B('Back', 'big ghost', () => ctx.rerender())]));
  ctx.show(m);
}

function play(ctx, nx) {
  const { career, host } = ctx;
  let teams = null, cfg, humans;
  try { teams = SI.sandIntlMatchTeams(career, nx.id); cfg = SI.sandIntlMatchConfig(career, nx.id); humans = SI.sandIntlMatchHumans(career); }
  catch (e) { console.error(e); teams = null; }
  if (!teams) { ctx.toast('This match could not start. Simulating it instead.'); simulate(ctx, nx); return; }
  host.playMatch({
    teams, cfg, humans, myTeam: 0, mode: 'lock',
    banner: `${nx.short} · ${nx.stageLabel}${cfg.wind ? ` · ${WIND_IC[nx.cond.wind]} wind ${cfg.wind.x > 0 ? '→' : '←'}` : ''}`,
    onEnd: (r) => {
      let res; try { res = SI.sandIntlRecord(career, nx.id, { winner: r.winner, sets: r.sets, setScores: r.setScores, pstats: r.pstats }); } catch (e) { console.error(e); }
      if (!res || res.ok === false) { ctx.toast('The result could not be recorded.'); ctx.rerender(); return; }
      ctx.persist();
      const ri = Math.max(0, teams[0].careerIds.indexOf(career.userPlayerId));
      result(ctx, nx, { ...r, summary: res.summary, myLine: (Array.isArray(r.pstats?.[0]) ? r.pstats[0][ri] : r.pstats?.[ri]) || null }, true);
    },
    onQuit: (r) => quit(ctx, nx, teams, r),
  });
}

function quit(ctx, nx, teams, r) {
  const { career, host, B } = ctx;
  const { p, body } = host.panel('Leave the match?');
  p.classList.add('sand');
  body.appendChild(el('p', '', `Score so far: ${teams[0].abbr} ${r.sets[0]}-${r.sets[1]} sets, ${r.score[0]}-${r.score[1]} in this set.`));
  body.appendChild(el('p', 'cr-dim', 'Simulate finishes this match from the current score. Forfeit records a loss.'));
  body.appendChild(el('div', 'stack', [
    B('Back to the match', 'big primary', () => host.resumeMatch?.()),
    B('⏩ Simulate the rest', 'big', () => { host.leaveMatch(); simulate(ctx, nx, { from: { sets: r.sets, score: r.score, setScores: r.setScores } }); }),
    B('🏳️ Forfeit (loss)', 'big red', () => {
      host.leaveMatch();
      const rr = { winner: 1, sets: [0, 1], setScores: [[0, 21]], forfeit: true };
      let res; try { res = SI.sandIntlRecord(career, nx.id, rr); } catch (e) { console.error(e); }
      ctx.persist();
      result(ctx, nx, { ...rr, summary: res?.summary || 'Forfeited.' }, false);
    }),
  ]));
  ctx.show(p);
}

function simulate(ctx, nx, opts) {
  let r; try { r = SI.sandIntlSimulate(ctx.career, nx.id, opts); } catch (e) { console.error(e); }
  if (!r || r.ok === false) { ctx.toast(r?.reason || 'Could not simulate this match.'); ctx.rerender(); return; }
  ctx.persist();
  result(ctx, nx, r, false);
}

function result(ctx, nx, r, real) {
  const won = r.winner === 0;
  const medal = nx.stage === 'gold' ? (won ? 'gold' : 'silver') : nx.stage === 'bronze' ? (won ? 'bronze' : null) : null;
  const m = el('div', `cr-moment ${won ? 'win' : 'lose'} ix-moment sb-moment`);
  if (won) m.appendChild(confetti(medal ? 60 : 24));
  m.append(el('div', 'kick', `${nx.eventName} · ${nx.stageLabel}${real ? ' · played' : ' · simulated'}`),
    medal ? el('div', 'cr-trophy', MEDAL_ICON[medal]) : null,
    el('h1', '', medal ? MEDAL_LABEL[medal].toUpperCase() + (medal === 'silver' ? '' : '!') : won ? 'WIN!' : (r.forfeit ? 'FORFEIT' : 'LOSS')),
    el('div', 'ix-score', [flag(nx.me.country, 'lg'), el('span', '', `${nx.me.abbr} ${r.sets?.[0] ?? 0}-${r.sets?.[1] ?? 0} ${nx.opponent.abbr}`), flag(nx.opponent.country, 'lg')]));
  if (r.setScores?.length) m.appendChild(el('div', 'sub', 'Sets: ' + r.setScores.map((s) => `${s[0]}-${s[1]}`).join(', ')));
  const line = r.myLine;
  if (line) {
    const keys = el('div', 'cr-keys');
    for (const [k, n] of [['kills', 'Kills'], ['aces', 'Aces'], ['blocks', 'Blocks'], ['digs', 'Digs'], ['errors', 'Errors']]) keys.appendChild(el('div', 'cr-key', [el('b', '', String(line[k] ?? 0)), el('span', '', n)]));
    m.append(el('div', 'sub', 'Your line'), keys);
  }
  if (r.summary) m.appendChild(el('div', 'sub', r.summary));
  m.appendChild(el('div', 'btns', [ctx.B('Continue ▶', 'big primary', () => ctx.advance())]));
  ctx.show(m);
}

