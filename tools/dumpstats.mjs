// Second-ball attack stats from bot-vs-bot matches: node tools/dumpstats.mjs [matches] [seed] [beach] [root=..]
// How often setters dump / swing on two, and how each kind of attack ends (kill, stuffed, error, kept in play).
// root=<path> runs another copy of the game (e.g. a baseline branch) with the same seeds.
const N = +process.argv[2] || 6, seed0 = +process.argv[3] || 1;
const beach = process.argv.includes('beach');
const rootArg = process.argv.find((a) => a.startsWith('root='));
const root = rootArg ? new URL(`file://${rootArg.slice(5).replace(/\/?$/, '/')}`) : new URL('../', import.meta.url);
const { createMatch, stepMatch, makeRng } = await import(new URL('js/sim/match.js', root));
const { PRESET_TEAMS } = await import(new URL('js/data/teams.js', root));
const out = { second: { set: 0, dump: 0, sattack: 0 }, setterSecond: 0, att: {}, reasons: {}, pts: 0 };
const bump = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };
for (let m = 0; m < N; m++) {
  const rng = makeRng(seed0 + m);
  const s = createMatch([PRESET_TEAMS[m % 8], PRESET_TEAMS[(m + 3) % 8]], beach ? { beach: true, bestOf: 1, points: 21 } : { bestOf: 1, points: 25 }, seed0 + m);
  let cur = null, steps = 0;
  const close = (res) => { if (cur) { const a = out.att[cur.type] ??= { n: 0, kill: 0, stuffed: 0, error: 0, kept: 0 }; a.n++; a[res]++; cur = null; } };
  while (s.phase !== 'over' && steps++ < 60 * 60 * 40) {
    const before = s.ball.touches, beforeTeam = s.ball.touchTeam;
    stepMatch(s, {}, rng);
    for (const e of s.events) {
      if (e.type === 'hit') {
        const pid = e.pid ?? s.ball.lastId, p = s.players[pid], team = p ? p.team : s.ball.lastTeam;
        const second = (e.kind === 'set' || e.kind === 'dump' || e.sb) && before === 1 && beforeTeam === team;
        if (second) { bump(out.second, e.kind === 'dump' ? 'dump' : e.sb ? 'sattack' : 'set'); if (p?.role === 'S' || beach) out.setterSecond++; }
        if (e.kind === 'spike' || e.kind === 'tip' || e.kind === 'dump') {
          close('kept');
          cur = { type: e.kind === 'dump' ? 'dump' : e.sb ? 'setter attack' : 'attack', team };
        } else if (cur && e.kind !== 'block' && team !== cur.team) close('kept');
        else if (cur && e.kind !== 'block' && team === cur.team && e.kind !== 'serve') close('kept');
      } else if (e.type === 'point') {
        bump(out.reasons, e.reason); out.pts++;
        if (cur) close(e.team === cur.team ? 'kill' : e.reason === 'Stuff block' ? 'stuffed' : 'error');
      }
    }
  }
}
const sec = out.second, tot = sec.set + sec.dump + sec.sattack;
console.log(`second balls ${tot}: sets ${sec.set}, dumps ${sec.dump} (${(100 * sec.dump / tot).toFixed(1)}%), setter attacks ${sec.sattack} (${(100 * sec.sattack / tot).toFixed(1)}%)`);
console.log("second balls by the setter (beach: anyone)", out.setterSecond, "share dumped/swung", (100 * (sec.dump + sec.sattack) / Math.max(1, out.setterSecond)).toFixed(1) + "%");
for (const [k, a] of Object.entries(out.att)) {
  console.log(`${k.padEnd(14)} n=${String(a.n).padStart(4)}  kill ${(100 * a.kill / a.n).toFixed(1)}%  stuffed ${(100 * a.stuffed / a.n).toFixed(1)}%  error ${(100 * a.error / a.n).toFixed(1)}%  kept in play ${(100 * a.kept / a.n).toFixed(1)}%`);
}
console.log('points', out.pts, 'reasons', JSON.stringify(out.reasons));
