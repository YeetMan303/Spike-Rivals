// Spikeline Volleyball: career League tab (standings, schedule, playoff bracket, news, awards, history)
// and the season-end screen (champion, awards, then into the offseason). Shared by both roles.
import { el, chip, card, tag, li, confetti } from './widgets.js';

const SUBS = [['standings', 'Standings'], ['schedule', 'Schedule'], ['playoffs', 'Playoffs'], ['news', 'News'], ['awards', 'Awards'], ['history', 'History']];

export function leagueTab(ctx, main) {
  const { C, career } = ctx;
  const cur = ctx.sub('league') || (career.phase === 'playoffs' || career.phase === 'final' ? 'playoffs' : 'standings');
  main.appendChild(el('div', 'cr-h', [el('h2', '', 'League')]));
  main.appendChild(subBar(ctx, 'league', SUBS, cur));
  const v = { standings, schedule, playoffs, news, awards, history }[cur] || standings;
  v(ctx, main, C, career);
}

export function subBar(ctx, tabKey, subs, cur) {
  return el('div', 'cr-sub', subs.map(([k, label]) => {
    const b = el('button', `sg${k === cur ? ' on' : ''}`, label); b.type = 'button'; b.dataset.sub = k;
    b.addEventListener('click', () => { ctx.host.sfx?.click?.(); ctx.setSub(tabKey, k); });
    return b;
  }));
}

function standings(ctx, main, C, career) {
  let rows = []; try { rows = C.getStandings(career) || []; } catch (e) { console.error(e); }
  const tbl = el('table', 'cr-table');
  tbl.appendChild(el('tr', '', ['#', 'Team', 'W', 'L', 'Sets', 'Pts', 'Form'].map((h) => el('th', '', h))));
  rows.forEach((r, i) => {
    const tr = el('tr', [r.isUser ? 'me' : '', i === 8 ? 'cut' : ''].join(' '));
    const t = el('td', 't'); t.append(chip(r.colors, 'sm'), r.name || r.abbr || '');
    tr.append(el('td', 'n', String(r.rank ?? i + 1)), t, el('td', '', String(r.wins ?? 0)), el('td', '', String(r.losses ?? 0)),
      el('td', '', `${r.setsWon ?? 0}-${r.setsLost ?? 0}`), el('td', '', String(r.leaguePoints ?? '')), el('td', '', r.streak || ''));
    tr.style.cursor = 'pointer';
    tr.addEventListener('click', () => teamSheet(ctx, r.teamId));
    tbl.appendChild(tr);
  });
  main.appendChild(tbl);
  main.appendChild(el('p', 'cr-dim', 'Top 8 make the playoffs (dashed line). Quarter-finals and semi-finals are best of 3; the final is one match in the Coliseum. Tap a team to scout it.'));
}

function teamSheet(ctx, teamId) {
  const { C, career } = ctx;
  let t = null, roster = [];
  try { t = C.getTeam(career, teamId); roster = C.getRoster(career, teamId) || []; } catch (e) { console.error(e); }
  if (!t) return;
  ctx.modal(t.name || 'Team', (body) => {
    body.appendChild(el('div', 'cr-tags', [tag(`OVR ${t.ovr ?? '–'}`, 'sun'), t.record ? tag(t.record, 'cream') : null, t.arena ? tag('📍 ' + (t.arena.name || t.arena)) : null, t.coach ? tag('📋 ' + (t.coach.name || t.coach)) : null]));
    if (t.personality) body.appendChild(el('p', 'cr-dim', (t.personality.label || t.personality) + (t.rival ? ` · Rival: ${t.rival.name || t.rival}` : '')));
    const list = el('div', 'cr-list');
    for (const p of roster.slice(0, 16)) {
      list.appendChild(li({ left: [el('span', 'cr-pos', p.pos)], title: `#${p.num ?? ''} ${p.name}`, sub: `Age ${p.age}${p.starter ? ' · Starter' : ''}${p.injury ? ' · 🩹 ' + p.injury : ''}`,
        right: [el('span', 'num', String(p.ovr ?? '')), ], onClick: () => ctx.playerSheet(p.id) }));
    }
    body.appendChild(list);
  });
}

function schedule(ctx, main, C, career) {
  const mode = ctx._schedAll ? 'all' : 'mine';
  const toggle = el('div', 'cr-sub', [['mine', 'My games'], ['all', 'This week']].map(([k, l]) => {
    const b = el('button', `sg${k === mode ? ' on' : ''}`, l); b.type = 'button';
    b.addEventListener('click', () => { ctx._schedAll = k === 'all'; ctx.rerender(); });
    return b;
  }));
  main.appendChild(toggle);
  let list = [];
  try { list = (mode === 'mine' ? C.getSchedule(career, { teamId: career.userTeamId }) : C.getSchedule(career, { week: career.week })) || []; } catch (e) { console.error(e); }
  const wrap = el('div', 'cr-list');
  for (const f of list) {
    const userHome = f.home === career.userTeamId;
    const won = f.played && f.winnerId === career.userTeamId;
    const title = mode === 'mine' ? `${userHome ? 'vs' : '@'} ${userHome ? f.awayName : f.homeName}` : `${f.homeName} vs ${f.awayName}`;
    const stage = f.stage && f.stage !== 'regular' ? f.stage.toUpperCase() + ' · ' : '';
    // my games read from my side (score and sets flipped when we were away)
    const flip = mode === 'mine' && !userHome;
    const sets = (f.setScores || []).map((x) => (flip ? [x[1], x[0]] : x).join('-'));
    const score = flip && f.score ? f.score.split('-').reverse().join('-') : (f.score || '');
    const sub = `${stage}Week ${f.week}${f.venue === 'coliseum' ? ' · 🏟 Coliseum' : ''}${sets.length ? ' · ' + sets.join(', ') : ''}`;
    const right = f.played ? (mode === 'mine' ? tag(`${won ? 'W' : 'L'} ${score}`, won ? 'teal' : 'coral') : tag(score, 'cream')) : tag(f.week === career.week ? 'Next' : 'Upcoming');
    wrap.appendChild(li({ title, sub, right, cls: f.isUser && mode === 'all' ? 'me' : '' }));
  }
  if (!list.length) wrap.appendChild(el('p', 'cr-empty', 'No games to show.'));
  main.appendChild(wrap);
}

function playoffs(ctx, main, C, career) {
  let b = null; try { b = C.getPlayoffs(career); } catch (e) { console.error(e); }
  if (!b || !b.rounds?.length) {
    main.appendChild(card('Road to the Coliseum', [el('p', '', 'The top 8 after 22 weeks make the playoffs. Quarter-finals and semi-finals are best of 3, then one final in the Coliseum in front of a packed house.')], 'teal'));
    return;
  }
  const g = el('div', 'cr-bracket');
  const rounds = [...b.rounds];
  for (const [id, label, n] of [['qf', 'Quarter-final', 4], ['sf', 'Semi-final', 2], ['final', 'Final · Coliseum', 1]]) {
    if (!rounds.some((r) => r.id === id)) rounds.push({ id, label, series: Array.from({ length: n }, () => ({ high: null, low: null, wins: [0, 0] })) });
  }
  for (const r of rounds) {
    const col = el('div', 'cr-bcol', [el('h5', '', r.label || r.id)]);
    for (const s of r.series || []) {
      const me = s.high?.teamId === career.userTeamId || s.low?.teamId === career.userTeamId;
      const box = el('div', `cr-series${me ? ' me' : ''}${r.id === 'final' ? ' final' : ''}`);
      for (const [side, w] of [[s.high, s.wins?.[0]], [s.low, s.wins?.[1]]]) {
        const cls = s.winnerId ? (s.winnerId === side?.teamId ? 'w' : 'l') : '';
        box.appendChild(el('div', cls, [el('span', 'cr-dim', side?.seed ? String(side.seed) : ''), side?.abbr || side?.name || 'TBD', el('b', '', String(w ?? 0))]));
      }
      col.appendChild(box);
    }
    if (!r.series?.length) col.appendChild(el('div', 'cr-series', [el('div', '', 'TBD')]));
    g.appendChild(col);
  }
  main.appendChild(g);
  if (b.championId) {
    let t = null; try { t = C.getTeam(career, b.championId); } catch { /* ignore */ }
    main.appendChild(card('Champion', [el('p', '', `🏆 ${t?.name || ''}`)], 'sun'));
  }
}

function news(ctx, main, C, career) {
  let items = []; try { items = C.getNews(career, 40) || []; } catch (e) { console.error(e); }
  const c = card('Latest', []);
  const list = el('div', 'cr-news');
  for (const n of items) list.appendChild(el('div', 'cr-new', [el('span', 'ic', { good: '✅', bad: '⚠️' }[n.tone] || '📣'), el('div', '', [el('b', '', `S${n.season} · W${n.week}`), el('span', '', n.text || '')])]));
  if (!items.length) list.appendChild(el('p', 'cr-dim', 'No news yet.'));
  c.appendChild(list);
  main.appendChild(c);
}

const AWARD_NAMES = [['mvp', 'MVP', '👑'], ['finalsMvp', 'Finals MVP', '🏆'], ['bestSetter', 'Best Setter', '🙌'], ['bestLibero', 'Best Libero', '🤲'], ['rookie', 'Rookie of the Year', '🌱'], ['topScorer', 'Top Scorer', '💥'], ['coachOfYear', 'Coach of the Year', '📋']];
export function awardCards(a) {
  const g = el('div', 'cr-grid');
  for (const [k, n, ic] of AWARD_NAMES) {
    const w = a?.[k];
    if (!w) continue;
    const row = el('div', 'cr-row2', [el('span', 'cr-trophy', ic), el('div', 'cr-grow', [el('b', '', w.name || ''), el('div', 'cr-dim', [w.teamName, w.line].filter(Boolean).join(' · '))])]);
    row.style.flexWrap = 'nowrap';
    g.appendChild(card(n, [row]));
  }
  for (const c of g.querySelectorAll('.cr-trophy')) { c.style.fontSize = '30px'; c.style.animation = 'none'; }
  return g;
}

function awards(ctx, main, C, career) {
  let a = null; try { a = C.getAwards(career); } catch (e) { console.error(e); }
  if (!a) { main.appendChild(el('p', 'cr-empty', 'Awards are handed out after the championship final.')); return; }
  main.appendChild(el('p', 'cr-dim', `Season ${a.season} awards`));
  main.appendChild(awardCards(a));
}

function history(ctx, main, C, career) {
  let h = null; try { h = C.getHistory(career); } catch (e) { console.error(e); }
  if (!h) { main.appendChild(el('p', 'cr-empty', 'History starts after your first season.')); return; }
  const grid = el('div', 'cr-grid two');
  const champs = el('div', 'cr-list');
  for (const c of (h.champions || []).slice().reverse()) champs.appendChild(li({ left: [el('span', 'cr-pos', 'S' + c.season)], title: `🏆 ${c.teamName}`, sub: [c.runnerUp ? 'beat ' + c.runnerUp : '', c.score, c.finalsMvp ? 'MVP ' + (c.finalsMvp.name || c.finalsMvp) : ''].filter(Boolean).join(' · ') }));
  if (!h.champions?.length) champs.appendChild(el('p', 'cr-dim', 'No champions crowned yet.'));
  grid.appendChild(card('Champions', [champs]));
  const mine = el('div', 'cr-list');
  for (const s of (h.seasons || []).slice().reverse()) mine.appendChild(li({ left: [el('span', 'cr-pos', 'S' + s.season)], title: s.userTeam || '', sub: [s.userRecord, s.userFinish].filter(Boolean).join(' · ') }));
  if (!h.seasons?.length) mine.appendChild(el('p', 'cr-dim', 'Your seasons show here.'));
  grid.appendChild(card('Your seasons', [mine]));
  const rec = el('div', 'cr-list');
  for (const r of h.records || []) rec.appendChild(li({ title: r.label, sub: [r.holder, r.season ? 'Season ' + r.season : ''].filter(Boolean).join(' · '), right: el('span', 'num', String(r.value ?? '')) }));
  if (!h.records?.length) rec.appendChild(el('p', 'cr-dim', 'Records are set as seasons finish.'));
  grid.appendChild(card('League records', [rec]));
  if (h.hallOfFame?.length) {
    const hof = el('div', 'cr-list');
    for (const p of h.hallOfFame) hof.appendChild(li({ left: [el('span', 'cr-pos', p.pos)], title: p.name, right: el('span', 'num', String(Math.round(p.score || 0))) }));
    grid.appendChild(card('Hall of Fame', [hof], 'sun'));
  }
  main.appendChild(grid);
}

/** Season end: champion banner, your finish, the awards, then continue into the offseason. */
export function seasonEndScreen(ctx, onContinue) {
  const { C, career, host, B } = ctx;
  let a = null, b = null, h = null;
  try { a = C.getAwards(career); b = C.getPlayoffs(career); h = C.getHistory(career); } catch (e) { console.error(e); }
  let champ = null; try { champ = b?.championId ? C.getTeam(career, b.championId) : null; } catch { /* ignore */ }
  const mine = champ && b.championId === career.userTeamId;
  const last = (h?.seasons || []).slice(-1)[0];
  const shell = el('div', 'screen');
  const cardEl = el('div', 'card');
  const head = el('div', 'head', [el('h2', '', `Season ${a?.season ?? career.season} review`)]);
  const body = el('div', 'body');
  cardEl.append(head, body); shell.appendChild(cardEl);
  const banner = el('div', `cr-card ${mine ? 'sun' : 'coral'}`);
  banner.style.margin = '6px 0 12px';
  banner.append(el('h4', '', mine ? 'You are the champions!' : 'Champion'), el('div', 'cr-row2', [el('span', 'cr-trophy', '🏆'), el('div', '', [el('b', '', champ?.name || 'Champion'),
    last ? el('div', 'cr-dim', `Your season: ${[last.userRecord, last.userFinish].filter(Boolean).join(' · ')}`) : null])]));
  banner.querySelector('.cr-trophy').style.fontSize = '44px';
  if (mine) shell.prepend(confetti(40)); // behind the card
  body.appendChild(banner);
  body.appendChild(el('h3', '', 'Awards'));
  body.appendChild(awardCards(a));
  body.appendChild(el('p', 'cr-dim', 'Next: the offseason. Players age and develop, veterans retire, a new college class is drafted and free agency opens.'));
  body.appendChild(el('div', 'actions', [B('Into the offseason ▶', 'big primary', () => onContinue())]));
  host.show(shell);
}
