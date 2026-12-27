// Spikeline career: display-ready views for the UI (plain objects, readable strings).
import { RATING_KEYS } from '../data/teams.js';
import { P, T, teamList, rosterOf, ovr, ovrAt, userTeam, userPlayer, PHASE_LABEL, r2 } from './state.js';
import { SALARY_CAP, TRAITS, PERSONALITY_NAMES, COLISEUM_NAME, REGULAR_WEEKS, STAFF_TIERS, AGENT_FEE, TRADE_DEADLINE_WEEK } from './data.js';
import { SLOTS, isStarter, lineupOvr, payroll } from './league.js';
import { standings, nextFixture, STAGE_LABEL, finishLabel } from './season.js';
import { potentialOvr, potentialGrade } from './players.js';
import { getNews } from './inbox.js';
import { formatMoney } from './format.js';
import { hofBreakdown, hofLabel } from './hof.js';
import { getEvents } from './events.js';
import { drillsPerWeek } from './coachcareer.js';
import { hubAlerts as dealsAlerts } from './deals.js'; // [deals]

export { formatMoney };

const injuryText = (p) => (p.injury ? `${p.injury.weeks} wk (${p.injury.what})` : null);
const contractView = (p) => ({ salary: p.contract.salary, years: p.contract.years, label: `${formatMoney(p.contract.salary)} x ${p.contract.years} yr${p.expiring ? ' (expiring)' : ''}` });
function seasonLine(p) {
  const s = p.stats.season;
  if (!s.matches) return 'No matches yet';
  if (p.pos === 'S') return `${s.assists} ast, ${s.aces} aces, ${s.digs} digs`;
  if (p.pos === 'L') return `${s.digs} digs, ${s.aces} aces`;
  return `${s.points} pts, ${s.kills} k, ${s.blocks} blk, ${s.aces} ace`;
}
function potentialFor(c, p) {
  const own = p.teamId === c.userTeamId || p.user;
  if (own || c.role !== 'coach') return potentialGrade(potentialOvr(p));
  const tier = c.user.staff?.scout?.tier ?? 1;
  return tier >= 3 ? potentialGrade(potentialOvr(p)) : '?';
}

export function getStandings(c) {
  return standings(c).map((r) => {
    const t = T(c, r.teamId);
    return { ...r, name: t.name, abbr: t.abbr, colors: { ...t.colors }, isUser: r.teamId === c.userTeamId,
      clinched: c.phase !== 'regular' && c.playoffs ? c.playoffs.seeds.includes(r.teamId) : false };
  });
}

function teamBadge(c, id) {
  const t = T(c, id);
  return t ? { teamId: id, name: t.name, abbr: t.abbr, colors: { ...t.colors } } : null;
}

export function getHub(c) {
  const team = userTeam(c);
  const table = standings(c);
  const row = team ? table.find((r) => r.teamId === team.id) : null;
  const fx = nextFixture(c);
  const alerts = [];
  const actions = [];
  let headline = '', subline = '';
  const phaseLabel = PHASE_LABEL[c.phase] + (c.phase === 'regular' ? ` - week ${c.week} of ${REGULAR_WEEKS}` : '');
  const events = getEvents(c);
  for (const e of events) alerts.push({ kind: 'event', text: e.title, action: 'event', eventId: e.id });
  const hub = {
    role: c.role, season: c.season, week: c.week, phase: c.phase, phaseLabel,
    leagueName: c.league.name, division: c.division,
    team: team ? { id: team.id, name: team.name, abbr: team.abbr, colors: { ...team.colors }, style: team.style, liberoColor: team.liberoColor,
      record: row ? `${row.wins}-${row.losses}` : '0-0', wins: row ? row.wins : 0, losses: row ? row.losses : 0, rank: row ? row.rank : null,
      ovr: lineupOvr(c, team), chemistry: Math.round(team.chemistry), arena: team.arena } : null,
    nextFixture: fx,
    standingsTop: getStandings(c).slice(0, 4),
    news: getNews(c, 6),
    alerts, actions,
    money: { cash: 0, label: '$0' },
    lastResult: c.lastResult ? { ...c.lastResult } : null,
    eventsCount: events.length,
  };
  if (c.phase === 'retired') {
    headline = 'Your playing career is over';
    subline = c.user.finalCareer ? `Hall of fame score ${c.user.finalCareer.hof} (${hofLabel(c.user.finalCareer.hof)})` : '';
    actions.push({ id: 'new-career', label: 'Start a new career', primary: true });
    return { ...hub, headline, subline };
  }
  if (c.role === 'player') {
    const me = userPlayer(c);
    const u = c.user;
    hub.money = { cash: u.cash, label: formatMoney(u.cash) };
    if (me) {
      const starting = team ? isStarter(c, team, me.id) : false;
      const hof = hofBreakdown(c, me);
      const topPos = team ? rosterOf(c, team.id).filter((x) => x.pos === me.pos && x.id !== me.id).map(ovr).sort((a, b) => b - a)[0] || 0 : 0;
      hub.player = {
        id: me.id, name: me.name, pos: me.pos, num: me.num, ovr: ovr(me), age: me.age, morale: Math.round(me.morale), energy: Math.round(me.energy),
        form: me.form, formLabel: me.form > 0.35 ? 'Hot' : me.form < -0.35 ? 'Cold' : 'Steady', reputation: Math.round(u.reputation), coachTrust: Math.round(u.trust),
        role: starting ? 'Starter' : ovr(me) >= topPos - 3 ? 'Rotation' : 'Bench', starting, injury: injuryText(me), contract: contractView(me),
        sponsorsCount: u.sponsors.length, hofScore: hof.score, hofLabel: hofLabel(hof.score), trainingFocus: u.focus, workload: u.workload,
        seasonLine: seasonLine(me), potential: potentialGrade(potentialOvr(me)), collegeSummary: u.collegeSummary,
      };
      if (me.injury) alerts.push({ kind: 'injury', text: `You are injured: ${injuryText(me)}` });
      if (team && !starting && c.phase === 'regular') alerts.push({ kind: 'lineup', text: 'You are not in the starting lineup. Train hard and earn coach trust.' });
      alerts.push(...dealsAlerts(c)); // [deals] offers waiting + this week's brand work
      if (me.contract.years <= 1 && c.phase === 'regular') alerts.push({ kind: 'contract', text: 'Contract year: play well, your next deal depends on it.' });
    }
    if (u.offers.length) { alerts.unshift({ kind: 'offer', text: `${u.offers.length} contract offer${u.offers.length > 1 ? 's' : ''} to decide`, action: 'offers' }); actions.push({ id: 'offers', label: 'Review offers', primary: !team }); }
    if (u.retiredFromPlay) { alerts.unshift({ kind: 'offer', text: 'Coaching jobs are on the table', action: 'jobs' }); actions.push({ id: 'jobs', label: 'Coaching offers', primary: true }); actions.push({ id: 'end-career', label: 'Hang it up for good' }); }
    headline = !team ? (u.retiredFromPlay ? 'Retired: what next?' : 'Pick your first pro team') : me ? `${me.name} - ${team.name}` : team.name;
    subline = me ? `${me.pos}, OVR ${ovr(me)}, age ${me.age}. Reputation ${Math.round(u.reputation)}.` : '';
  } else {
    const u = c.user;
    hub.money = { cash: team ? team.cash : 0, label: formatMoney(team ? team.cash : 0) };
    if (team) {
      const pay = payroll(c, team);
      const b = u.board;
      hub.coach = {
        name: u.coachName, boardConfidence: Math.round(b), boardLabel: b >= 70 ? 'Board is thrilled' : b >= 50 ? 'Board is comfortable' : b >= 30 ? 'Board is uneasy' : 'Board is furious',
        expectation: u.expectation ? { ...u.expectation } : null, payroll: pay, cap: SALARY_CAP, capRoom: SALARY_CAP - pay, cash: team.cash,
        payrollLabel: formatMoney(pay), capLabel: formatMoney(SALARY_CAP), capRoomLabel: formatMoney(SALARY_CAP - pay),
        jobSecurity: b >= 70 ? 'Safe' : b >= 50 ? 'Stable' : b >= 30 ? 'Warm seat' : 'Hot seat', drillsLeft: Math.max(0, drillsPerWeek(c) - u.drillsUsed),
        scoutPoints: u.scoutPoints || 0, fired: !!u.fired, contractYears: u.contractYears, titles: u.titles,
        record: `${u.record.wins}-${u.record.losses}`, intensity: u.plan.intensity,
      };
      const injured = rosterOf(c, team.id).filter((p) => p.injury);
      if (injured.length) alerts.push({ kind: 'injury', text: `Injured: ${injured.map((p) => `${p.name} (${p.injury.weeks} wk)`).join(', ')}` });
      const lowE = rosterOf(c, team.id).filter((p) => !p.injury && p.energy < 45 && isStarter(c, team, p.id));
      if (lowE.length) alerts.push({ kind: 'lineup', text: `Tired starters: ${lowE.map((p) => p.name).join(', ')}. Ease the training or rest them.` });
      const exp = rosterOf(c, team.id).filter((p) => p.expiring);
      if (exp.length) alerts.push({ kind: 'contract', text: `${exp.length} expiring contract${exp.length > 1 ? 's' : ''}: re-sign or lose them`, action: 'contracts' });
      alerts.push(...dealsAlerts(c)); // [deals] club partner offers + media days
      if (team.roster.length < 12 || team.roster.length > 16) alerts.push({ kind: 'roster', text: `Roster has ${team.roster.length} players (12 to 16 allowed). It will be fixed for you before the season.` });
      if (b < 30) alerts.push({ kind: 'board', text: 'The board is close to making a change. Win now.' });
      if (c.phase === 'regular' && c.week === TRADE_DEADLINE_WEEK) alerts.push({ kind: 'roster', text: 'Trade deadline is this week.' });
      if (u.drillsUsed < drillsPerWeek(c) && ['preseason', 'regular', 'playoffs', 'final'].includes(c.phase)) alerts.push({ kind: 'lineup', text: `${drillsPerWeek(c) - u.drillsUsed} drill slot${drillsPerWeek(c) - u.drillsUsed > 1 ? 's' : ''} unused this week`, action: 'training' });
    }
    if (u.jobOffers.length) { alerts.unshift({ kind: 'offer', text: u.fired ? 'You were fired. Pick your next job.' : `${u.jobOffers.length} job offer${u.jobOffers.length > 1 ? 's' : ''}`, action: 'jobs' }); actions.push({ id: 'jobs', label: 'Job offers', primary: u.fired }); }
    if (!team) actions.push({ id: 'choose-team', label: 'Choose your team', primary: true });
    headline = team ? `${team.name}` : 'Pick a team to coach';
    subline = team && u.expectation ? `${u.expectation.label}: ${u.expectation.goal}. Board confidence ${Math.round(u.board)}.` : '';
  }
  if (c.draft && c.phase === 'offseason-draft') {
    if (c.draft.onClock) { alerts.unshift({ kind: 'draft', text: 'You are on the clock!', action: 'draft' }); actions.push({ id: 'draft', label: 'Make your pick', primary: true }); }
    else actions.push({ id: 'draft', label: 'Draft results' });
  }
  if (c.phase === 'offseason-freeagency' && c.role === 'coach') actions.push({ id: 'free-agents', label: 'Free agents' });
  if (fx) {
    actions.unshift({ id: 'sim', label: 'Simulate match' });
    actions.unshift({ id: 'play', label: fx.stage === 'final' ? `Play the Final at the ${COLISEUM_NAME}` : `Play vs ${fx.opponent.abbr}`, primary: true });
  }
  if (events.length) actions.push({ id: 'event', label: `${events.length} story event${events.length > 1 ? 's' : ''}` });
  const advLabel = {
    preseason: 'Start the season', regular: fx ? 'Sim match & advance' : 'Advance week', playoffs: fx ? 'Sim match & advance' : 'Advance playoffs',
    final: fx ? 'Sim the Final' : 'Watch the Final', 'offseason-review': 'Begin the offseason', 'offseason-draft': c.draft?.onClock ? 'Auto-draft & continue' : 'Continue to free agency', 'offseason-freeagency': 'Start next season',
  }[c.phase] || 'Continue';
  actions.push({ id: 'advance', label: advLabel, primary: !actions.some((a) => a.primary) });
  // the main (primary) action always comes first
  actions.sort((a, b) => (b.primary ? 1 : 0) - (a.primary ? 1 : 0));
  if (c.phase === 'final' && fx) headline = `The Championship Final at the ${COLISEUM_NAME}`;
  if (c.phase === 'offseason-review' && c.playoffs?.championId) subline = `${T(c, c.playoffs.championId).name} are champions. ` + (team ? `Your finish: ${finishLabel(c, team.id)}.` : '');
  return { ...hub, headline, subline };
}

export function getSchedule(c, filter = {}) {
  return c.fixtures.filter((f) => (!filter.teamId || f.home === filter.teamId || f.away === filter.teamId) && (!filter.week || f.week === filter.week))
    .map((f) => ({ id: f.id, week: f.week, stage: f.stage, stageLabel: STAGE_LABEL[f.stage], home: f.home, away: f.away, homeName: T(c, f.home).name, awayName: T(c, f.away).name,
      homeAbbr: T(c, f.home).abbr, awayAbbr: T(c, f.away).abbr, played: f.played, score: f.played ? `${f.result.sets[0]}-${f.result.sets[1]}` : null,
      setScores: f.played ? f.result.setScores.map((s) => [...s]) : null, winnerId: f.played ? f.result.winnerId : null, venue: f.venue, rivalry: !!f.rivalry,
      isUser: f.home === c.userTeamId || f.away === c.userTeamId }));
}

export function getPlayoffs(c) {
  const po = c.playoffs;
  if (!po) return null;
  const rounds = ['qf', 'sf', 'final'].map((r) => ({ id: r, label: STAGE_LABEL[r], series: po.series.filter((s) => s.round === r).map((s) => ({
    id: s.id, high: { ...teamBadge(c, s.high), seed: s.seedHigh }, low: { ...teamBadge(c, s.low), seed: s.seedLow }, wins: [...s.wins], winnerId: s.winnerId,
    games: s.games.map((id) => { const f = c.fixtures.find((x) => x.id === id); return { fixtureId: id, played: !!f?.played, score: f?.played ? `${f.result.sets[0]}-${f.result.sets[1]}` : null, homeId: f?.home }; }),
    isUser: s.high === c.userTeamId || s.low === c.userTeamId,
  })) })).filter((r) => r.series.length);
  return { rounds, championId: po.championId, round: po.round, venueFinal: COLISEUM_NAME };
}

export function getRoster(c, teamId) {
  const team = T(c, teamId || c.userTeamId);
  if (!team) return [];
  const slotOf = {}; for (const s of SLOTS) if (team.lineup[s]) slotOf[team.lineup[s]] = s;
  return rosterOf(c, team.id).map((p) => ({
    id: p.id, name: p.name, num: p.num, pos: p.pos, age: p.age, ovr: ovr(p), ratings: { ...p.ratings }, potential: potentialFor(c, p),
    morale: Math.round(p.morale), energy: Math.round(p.energy), form: p.form, injury: p.injury ? `${p.injury.weeks} wk` : null,
    contract: contractView(p), expiring: !!p.expiring, starter: !!slotOf[p.id], slot: slotOf[p.id] || null,
    traits: p.traits.map((t) => TRAITS[t]?.name || t), seasonLine: seasonLine(p), isUser: !!p.user, look: { ...p.look },
  })).sort((a, b) => (b.starter - a.starter) || (a.starter ? SLOTS.indexOf(a.slot) - SLOTS.indexOf(b.slot) : b.ovr - a.ovr));
}

export function getPlayer(c, id) {
  const p = P(c, id);
  if (!p) return null;
  const t = T(c, p.teamId);
  return {
    id: p.id, name: p.name, num: p.num, pos: p.pos, age: p.age, ovr: ovr(p), ratings: { ...p.ratings },
    ovrByPos: Object.fromEntries(['S', 'OH', 'MB', 'OPP', 'L'].map((x) => [x, ovrAt(p, x)])),
    potential: potentialFor(c, p), look: { ...p.look }, teamId: p.teamId, teamName: t ? t.name : 'Free agent', teamAbbr: t ? t.abbr : 'FA',
    contract: contractView(p), morale: Math.round(p.morale), energy: Math.round(p.energy), form: p.form, injury: injuryText(p),
    traits: p.traits.map((x) => ({ id: x, name: TRAITS[x]?.name || x, desc: TRAITS[x]?.desc || '' })), college: p.college,
    stats: { season: { ...p.stats.season }, career: { ...p.stats.career }, playoffs: p.stats.playoffs ? { ...p.stats.playoffs } : null },
    seasons: p.seasons.map((s) => ({ ...s, teamName: T(c, s.teamId)?.name || 'Free agent' })), awards: p.awards.map((a) => ({ ...a })),
    history: p.history.map((h) => ({ ...h, teamName: T(c, h.teamId)?.name || '' })), draft: p.draft ? { ...p.draft, teamName: T(c, p.draft.teamId)?.name || '' } : null,
    isUser: !!p.user, hof: hofBreakdown(c, p).score,
  };
}

export function getTeam(c, id) {
  const t = T(c, id || c.userTeamId);
  if (!t) return null;
  const row = standings(c).find((r) => r.teamId === t.id);
  const pay = payroll(c, t);
  return {
    id: t.id, name: t.name, abbr: t.abbr, city: t.city, mascot: t.mascot, tagline: t.tagline, colors: { ...t.colors }, style: t.style, liberoColor: t.liberoColor,
    arena: t.arena, personality: PERSONALITY_NAMES[t.personality], coach: t.coach.name, fanbase: Math.round(t.fanbase), chemistry: Math.round(t.chemistry),
    record: row ? `${row.wins}-${row.losses}` : '0-0', rank: row ? row.rank : null, ovr: lineupOvr(c, t), payroll: pay, cap: SALARY_CAP, capRoom: SALARY_CAP - pay,
    payrollLabel: formatMoney(pay), rival: t.rival ? { teamId: t.rival, name: T(c, t.rival).name } : null, lineup: { ...t.lineup }, lineupAuto: !!t.lineupAuto,
    rosterSize: t.roster.length, isUser: t.id === c.userTeamId, titles: c.history.champions.filter((x) => x.teamId === t.id).length,
  };
}

export function getTeams(c) {
  const table = standings(c);
  return teamList(c).map((t) => { const r = table.find((x) => x.teamId === t.id); return { teamId: t.id, name: t.name, abbr: t.abbr, colors: { ...t.colors }, ovr: lineupOvr(c, t), record: `${r.wins}-${r.losses}`, rank: r.rank, isUser: t.id === c.userTeamId }; });
}

export function getAwards(c, seasonNo) {
  const list = c.history.awards;
  if (!list.length) return null;
  const a = seasonNo ? list.find((x) => x.season === seasonNo) : list[list.length - 1];
  return a ? JSON.parse(JSON.stringify(a)) : null;
}

export function getHistory(c) {
  return {
    champions: c.history.champions.map((x) => ({ ...x })).reverse(),
    seasons: c.history.seasons.map((x) => ({ ...x })).reverse(),
    records: Object.values(c.history.records).map((x) => ({ ...x })),
    hallOfFame: c.history.hallOfFame.map((x) => ({ ...x })).sort((a, b) => b.score - a.score),
    retired: c.league.retired.slice(-12).reverse().map((x) => ({ name: x.name, pos: x.pos, age: x.age, season: x.season, lastTeam: x.lastTeam, hof: x.hof })),
    awards: c.history.awards.map((a) => JSON.parse(JSON.stringify(a))).reverse(),
    playerCareer: c.role === 'coach' && c.user.playerCareer ? JSON.parse(JSON.stringify(c.user.playerCareer)) : (c.user.finalCareer ? JSON.parse(JSON.stringify(c.user.finalCareer)) : null),
  };
}

export function getFinances(c) {
  if (c.role === 'player') {
    const u = c.user, me = userPlayer(c);
    const sp = u.sponsors.reduce((s, x) => s + x.perSeason, 0);
    const de = u.deals?.earned || { season: 0, career: 0 }; // [deals]
    return { cash: u.cash, cashLabel: formatMoney(u.cash), salary: me ? me.contract.salary : 0, sponsorIncome: sp, careerEarnings: u.careerEarnings, dealsSeason: de.season, dealsCareer: de.career, // [deals]
      seasonIncome: u.seasonIncome, seasonExpenses: u.seasonExpenses, netWorthLabel: formatMoney(u.cash),
      lines: [
        { label: 'Salary', value: me ? formatMoney(me.contract.salary) + ' / season' : '-' },
        { label: 'Sponsors', value: formatMoney(sp) + ' / season' },
        { label: 'Brand deals this season', value: formatMoney(de.season) }, // [deals] incl. bonuses and royalties
        { label: 'Agent fee', value: `${Math.round(AGENT_FEE[u.items.agent] * 100)}%` },
        { label: 'Earned this season', value: formatMoney(u.seasonIncome) },
        { label: 'Spent this season', value: formatMoney(u.seasonExpenses) },
        { label: 'Career earnings', value: formatMoney(u.careerEarnings) },
      ] };
  }
  const t = userTeam(c);
  if (!t) return { cash: 0, payroll: 0, cap: SALARY_CAP, capRoom: SALARY_CAP, lines: [] };
  const pay = payroll(c, t);
  const staff = ['assistant', 'trainer', 'scout'].reduce((s, r) => s + (c.user.staff?.[r]?.salary || STAFF_TIERS[1].salary), 0);
  return { cash: t.cash, payroll: pay, cap: SALARY_CAP, capRoom: SALARY_CAP - pay, revenueSeason: t.revenueSeason, expensesSeason: t.expensesSeason, staffCost: staff,
    budgetLabel: t.cash > 1500000 ? 'Deep pockets' : t.cash > 800000 ? 'Healthy' : t.cash > 200000 ? 'Tight' : 'In the red',
    lines: [
      { label: 'Team cash', value: formatMoney(t.cash) }, { label: 'Payroll', value: formatMoney(pay) }, { label: 'Salary cap', value: formatMoney(SALARY_CAP) },
      { label: 'Cap room', value: formatMoney(SALARY_CAP - pay) }, { label: 'Staff salaries', value: formatMoney(staff) },
      { label: 'Revenue this season', value: formatMoney(t.revenueSeason) }, { label: 'Expenses this season', value: formatMoney(t.expensesSeason) },
    ] };
}
export { r2, RATING_KEYS };
