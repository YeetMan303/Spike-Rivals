// Headless bot-vs-bot match runner: node tools/botmatch.mjs [matches] [seed] [beach]
import { createMatch, stepMatch, makeRng } from '../js/sim/match.js';
import { PRESET_TEAMS } from '../js/data/teams.js';
const N = +process.argv[2] || 5, seed0 = +process.argv[3] || 1;
const beach = process.argv.includes('beach'), big = process.argv.includes('big');
const reasons = {}; let rallies = 0, touchesTot = 0, pts = 0, nan = 0, longest = 0;
const kinds = {};
for (let m = 0; m < N; m++) {
  const rng = makeRng(seed0 + m);
  const s = createMatch([PRESET_TEAMS[m % 8], PRESET_TEAMS[(m + 3) % 8]], beach ? { beach: true, bestOf: 1, points: 21 } : { bestOf: 1, points: 25, bigCourt: big }, seed0 + m);
  let steps = 0, rallyHits = 0;
  while (s.phase !== 'over' && steps < 60 * 60 * 40) {
    stepMatch(s, {}, rng); steps++;
    for (const e of s.events) {
      if (e.type === 'hit') { rallyHits++; kinds[e.kind] = (kinds[e.kind] || 0) + 1; }
      if (e.type === 'point') { reasons[e.reason] = (reasons[e.reason] || 0) + 1; pts++; longest = Math.max(longest, rallyHits); touchesTot += rallyHits; rallyHits = 0; }
    }
    if (!isFinite(s.ball.x + s.ball.y + s.ball.z)) { nan++; break; }
  }
  console.log(`match ${m}: ${s.teams[0].abbr} ${s.setScores.map(x=>x.join('-')).join(' ')} ${s.teams[1].abbr} phase=${s.phase} minutes=${(steps/3600).toFixed(1)}`);
}
console.log('points', pts, 'avg contacts per rally', (touchesTot / pts).toFixed(2), 'longest', longest, 'nan', nan);
console.log('reasons', reasons); console.log('contacts', kinds);
