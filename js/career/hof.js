// Spikeline career: hall of fame score (any player).
import { ovr } from './state.js';
import { MEDAL_AWARD_PTS } from './intldata.js'; // [intl]

const AWARD_PTS = { MVP: 12, 'Finals MVP': 6, Champion: 8, 'Best Setter': 6, 'Best Libero': 6, 'Rookie of the Year': 3, 'Top Scorer': 4, ...MEDAL_AWARD_PTS }; // [intl] medals

export function hofBreakdown(c, p) {
  const s = p.stats.career;
  const lines = [];
  const seasons = p.seasons.length + (p.stats.season.matches ? 1 : 0);
  const peak = Math.max(ovr(p), ...p.seasons.map((x) => x.ovr || 0));
  const add = (label, v) => { if (v) lines.push({ label, points: Math.round(v) }); return v; };
  let score = 0;
  score += add(`${seasons} pro season${seasons === 1 ? '' : 's'}`, seasons * 1.5);
  score += add(`${s.points} career points`, s.points / 140);
  score += add(`${s.digs} digs, ${s.assists} assists`, s.digs / 260 + s.assists / 1100);
  score += add(`Peak OVR ${peak}`, Math.max(0, peak - 68) * 0.9);
  const counts = {};
  for (const a of p.awards) counts[a.award] = (counts[a.award] || 0) + 1;
  for (const [k, n] of Object.entries(counts)) score += add(`${n}x ${k}`, (AWARD_PTS[k] || 2) * n);
  return { score: Math.round(score), lines };
}

export function hofScore(c, p) { return hofBreakdown(c, p).score; }
export function hofLabel(score) {
  return score >= 100 ? 'Hall of Famer' : score >= 75 ? 'Knocking on the door' : score >= 50 ? 'Borderline' : score >= 25 ? 'On track' : 'Just getting started';
}
