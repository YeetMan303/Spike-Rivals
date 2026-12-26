// Headless career simulator: node tools/careersim.mjs [seasons=10] [role=coach|player] [division=boys|girls] [seed=1] [calib]
// Sims every week (user matches simulated) and prints a per-season summary. "calib" also prints quick-sim win rates by OVR gap.
import * as C from '../js/career/index.js';
import { simMatch } from '../js/career/quicksim.js';
import { lineupOvr } from '../js/career/league.js';

const N = +process.argv[2] || 10;
const role = process.argv[3] === 'player' ? 'player' : 'coach';
const division = process.argv[4] === 'girls' ? 'girls' : 'boys';
const seed = +process.argv[5] || 1;
const calib = process.argv.includes('calib');

const t0 = Date.now();
const c = C.newCareer({ role, division, seed, coachName: 'Sim Coach', player: { name: 'Sim Athlete', pos: ['S', 'OH', 'MB', 'OPP', 'L'][seed % 5] } });
if (role === 'coach') C.chooseTeam(c, C.getTeamChoices(c)[8].teamId);
const ovrs = (cc) => Object.values(cc.league.players).filter((p) => p.teamId).map((p) => C.ovrOf(p));
const stat = (a) => { const m = a.reduce((s, x) => s + x, 0) / a.length; const sd = Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / a.length); return { m: m.toFixed(1), sd: sd.toFixed(1), min: Math.min(...a), max: Math.max(...a) }; };
console.log(`career: role=${role} division=${division} seed=${seed}`);
console.log('season | champion              | user team (rec, finish)                 | user OVR/age | money      | rosters | league OVR m/sd/min/max | retired | save KB');
let lastRetired = 0;
while (c.season <= N) {
  const s = c.season;
  let guard = 0;
  while (c.season === s && guard++ < 60) C.advanceWeek(c);
  const h = c.history.seasons[c.history.seasons.length - 1];
  const champ = c.history.champions[c.history.champions.length - 1];
  const me = c.userPlayerId ? c.league.players[c.userPlayerId] : null;
  const sizes = c.league.order.map((id) => c.league.teams[id].roster.length);
  const o = stat(ovrs(c));
  const money = role === 'player' ? c.user.cash : (c.userTeamId ? c.league.teams[c.userTeamId].cash : 0);
  const ret = c.league.retired.length;
  console.log(`${String(s).padStart(6)} | ${(champ?.teamName || '').padEnd(21)} | ${((h?.userTeam || '-') + ' ' + (h?.userRecord || '') + ', ' + (h?.userFinish || '')).padEnd(39)} | ${me ? `${C.ovrOf(me)}/${me.age}`.padEnd(12) : (c.role).padEnd(12)} | ${C.formatMoney(money).padEnd(10)} | ${Math.min(...sizes)}-${Math.max(...sizes)}   | ${o.m}/${o.sd}/${o.min}/${o.max}`.padEnd(150).slice(0, 150) + ` | ${ret - lastRetired >= 0 ? ret : ret} | ${(JSON.stringify(c).length / 1024).toFixed(0)}`);
  lastRetired = ret;
}
const hub = C.getHub(c);
console.log('final hub:', hub.headline, '|', hub.subline);
if (role === 'player') {
  const me = c.league.players[c.userPlayerId];
  if (me) console.log('athlete seasons:', me.seasons.map((x) => `s${x.season} age ${x.age} ovr ${x.ovr} pts ${x.points}`).join('; '));
  console.log('sponsors:', c.user.sponsors.map((s) => s.brand).join(', ') || 'none', '| HOF:', C.getHallOfFame(c).score, C.getHallOfFame(c).label, '| awards:', me ? me.awards.map((a) => `${a.award} s${a.season}`).join(', ') : '');
} else {
  console.log('coach:', c.user.coachName, 'board', c.user.board, 'titles', c.user.titles, 'record', c.user.record, 'teams', c.user.teams.map((t) => t.teamName).join(' -> '));
}
console.log('champions:', c.history.champions.map((x) => x.teamName.split(' ').pop()).join(', '));
console.log('hall of fame:', c.history.hallOfFame.length, '| records:', Object.values(c.history.records).map((r) => `${r.label} ${r.value}`).join('; '));
console.log(`time ${Date.now() - t0} ms`);

if (calib) {
  // win rate of the stronger team by lineup OVR gap (neutral: alternate home/away)
  const buckets = {};
  const ids = c.league.order;
  for (let k = 0; k < 4000; k++) {
    const a = ids[k % 12], b = ids[Math.floor(k / 12) % 12];
    if (a === b) continue;
    const [h, w] = k % 2 ? [a, b] : [b, a];
    const r = simMatch(c, h, w, {});
    const oa = lineupOvr(c, c.league.teams[a]), ob = lineupOvr(c, c.league.teams[b]);
    const gap = Math.abs(oa - ob);
    if (gap === 0) continue;
    const strong = oa > ob ? a : b;
    const g = Math.min(8, gap);
    buckets[g] = buckets[g] || { n: 0, w: 0 };
    buckets[g].n++; if (r.winnerId === strong) buckets[g].w++;
  }
  console.log('stronger-team win rate by OVR gap:', Object.entries(buckets).map(([g, x]) => `${g}: ${(100 * x.w / x.n).toFixed(0)}% (${x.n})`).join(', '));
}
