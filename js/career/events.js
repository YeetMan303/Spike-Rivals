// Spikeline career: short story events with 2-3 choices (both roles).
import { rnd, pick, chance, clamp, r2, rint, nextId, P, T, rosterOf, ovr, userPlayer, userTeam } from './state.js';
import { PLAYER_EVENTS, COACH_EVENTS } from './data.js';
import { injure } from './progress.js';
import { addNews } from './inbox.js';
import { formatMoney } from './format.js';
import { pressFx, buzzFx } from './deals.js'; // [deals] brand-image story events

const MAX_PENDING = 2;

function fill(text, vars) { return text.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? ''); }

/** Maybe create one event this week. */
export function maybeEvent(c, p = 0.38) {
  if (!c.userTeamId || c.events.length >= MAX_PENDING || !chance(c, p)) return null;
  const pool = c.role === 'player' ? PLAYER_EVENTS : COACH_EVENTS;
  const recent = c.user.recentEvents || (c.user.recentEvents = []);
  const options = pool.filter((e) => !recent.includes(e.id));
  const tpl = pick(c, options.length ? options : pool);
  const team = userTeam(c);
  const mates = rosterOf(c, team.id).filter((x) => !x.user);
  const mate = mates.length ? pick(c, mates) : null;
  const star = mates.reduce((b, x) => (!b || ovr(x) > ovr(b) ? x : b), null);
  const rival = T(c, team.rival) || T(c, pick(c, c.league.order.filter((id) => id !== team.id)));
  const me = userPlayer(c);
  const vars = { team: team.name, rival: rival.name, mate: mate ? mate.name : 'A teammate', star: star ? star.name : 'Your star',
    coach: team.coach.name, city: team.city, college: me ? me.college : 'your old school' };
  const ev = {
    id: nextId(c, 'e'), tpl: tpl.id, title: fill(tpl.title, vars), text: fill(tpl.text, vars), week: c.week, season: c.season,
    targets: { mate: mate ? mate.id : null, star: star ? star.id : null },
    choices: tpl.choices.map((ch) => ({ id: ch.id, label: fill(ch.label, vars), hint: ch.risk || hintFor(c, ch.fx), fx: { ...ch.fx } })),
  };
  c.events.push(ev);
  recent.push(tpl.id);
  if (recent.length > 5) recent.shift();
  return ev;
}

const FX_LABEL = { morale: 'morale', rep: 'reputation', trust: 'coach trust', energy: 'energy', form: 'form', chem: 'chemistry',
  board: 'board confidence', fans: 'fans', teamMorale: 'team morale', starMorale: 'star morale', mateMorale: 'their morale', fatigue: 'team fatigue', jumpBoost: 'team jump', press: 'brand mood', buzz: 'followers' }; // [deals] press, buzz
function hintFor(c, fx) {
  const parts = [];
  for (const [k, v] of Object.entries(fx || {})) {
    if (k === 'injuryRisk') continue;
    if (k === 'cash') { parts.push(`${v > 0 ? '+' : '-'}${formatMoney(Math.abs(v))}`); continue; }
    if (!FX_LABEL[k]) continue;
    const up = k === 'fatigue' ? v < 0 : v > 0;
    parts.push(`${up ? '+' : '-'} ${FX_LABEL[k]}`);
  }
  return parts.join(', ');
}

export function getEvents(c) {
  return c.events.map((e) => ({ id: e.id, title: e.title, text: e.text, choices: e.choices.map((ch) => ({ id: ch.id, label: ch.label, hint: ch.hint })) }));
}

function applyFx(c, ev, fx) {
  const out = [];
  const me = userPlayer(c), team = userTeam(c);
  const say = (v, label, scale = 1) => { const n = Math.round(v * scale); if (n) out.push(`${n > 0 ? '+' : ''}${n} ${label}`); };
  for (const [k, v] of Object.entries(fx)) {
    if (k === 'morale' && me) { me.morale = r2(clamp(me.morale + v, 0, 100)); say(v, 'morale'); }
    else if (k === 'rep') { c.user.reputation = r2(clamp((c.user.reputation || 0) + v * (me && me.traits.includes('showtime') ? 1.3 : 1), 0, 100)); say(v, 'reputation'); }
    else if (k === 'trust') { c.user.trust = r2(clamp((c.user.trust ?? 50) + v, 0, 100)); say(v, 'coach trust'); }
    else if (k === 'energy' && me) { me.energy = r2(clamp(me.energy + v, 0, 100)); say(v, 'energy'); }
    else if (k === 'form') {
      if (me) me.form = r2(clamp(me.form + v, -1, 1));
      else for (const p of rosterOf(c, team.id)) p.form = r2(clamp(p.form + v, -1, 1));
      out.push(`${v > 0 ? '+' : '-'} form`);
    } else if (k === 'chem') { team.chemistry = r2(clamp(team.chemistry + v, 0, 100)); say(v, 'chemistry'); }
    else if (k === 'board') { c.user.board = r2(clamp((c.user.board ?? 60) + v, 0, 100)); say(v, 'board confidence'); }
    else if (k === 'fans') { team.fanbase = r2(clamp(team.fanbase + v, 20, 100)); say(v, 'fans'); }
    else if (k === 'cash') {
      if (c.role === 'player') c.user.cash += v; else { team.cash += v; if (v > 0) team.revenueSeason += v; else team.expensesSeason -= v; }
      out.push(`${v > 0 ? '+' : '-'}${formatMoney(Math.abs(v))}`);
    } else if (k === 'teamMorale') { for (const p of rosterOf(c, team.id)) p.morale = r2(clamp(p.morale + v, 0, 100)); say(v, 'team morale'); }
    else if (k === 'starMorale') { const p = P(c, ev.targets.star); if (p) { p.morale = r2(clamp(p.morale + v, 0, 100)); say(v, `${p.name} morale`); } }
    else if (k === 'mateMorale') { const p = P(c, ev.targets.mate); if (p) { p.morale = r2(clamp(p.morale + v, 0, 100)); say(v, `${p.name} morale`); } }
    else if (k === 'fatigue') { for (const p of rosterOf(c, team.id)) p.energy = r2(clamp(p.energy - v, 0, 100)); say(-v, 'team energy'); }
    else if (k === 'jumpBoost') { team.jumpBoost = r2(clamp((team.jumpBoost || 0) + v, 0, 0.3)); out.push('+ team jump this season'); }
    else if (k === 'injuryRisk' && me && !me.injury && chance(c, v)) { injure(c, me, rint(c, 1, 2)); out.push('You tweaked something: injured'); }
    else if (k === 'press') out.push(...pressFx(c, v)); // [deals]
    else if (k === 'buzz') out.push(...buzzFx(c, v)); // [deals]
  }
  return out;
}

export function chooseEvent(c, eventId, choiceId) {
  const i = c.events.findIndex((e) => e.id === eventId);
  if (i < 0) return { ok: false, reason: 'That story has moved on' };
  const ev = c.events[i];
  const ch = ev.choices.find((x) => x.id === choiceId);
  if (!ch) return { ok: false, reason: 'Pick one of the choices' };
  c.events.splice(i, 1);
  const effects = applyFx(c, ev, ch.fx);
  const text = `${ev.title}: ${ch.label}.`;
  addNews(c, 'story', text + (effects.length ? ` (${effects.join(', ')})` : ''), 'info', [c.userTeamId], { user: true });
  return { ok: true, text, effects };
}

/** Events left unanswered for more than a week resolve with the last (quiet) choice. */
export function expireEvents(c) {
  for (const ev of [...c.events]) {
    if (ev.season !== c.season || c.week - ev.week >= 2) chooseEvent(c, ev.id, ev.choices[ev.choices.length - 1].id);
  }
}
export { rnd };
