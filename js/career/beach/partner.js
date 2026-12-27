// Spikeline career, SAND TOUR: the partner market. You live or die with one partner: pick them, keep them happy,
// or split and find someone new. AI pairs split and re-form too. The user can never be left without a way to play:
// the user's country always has free players, and an event entry without a partner signs the best willing one.
import { rnd, rint, chance, clamp, r2, noise } from '../state.js';
import { addNews } from '../inbox.js';
import { SP, PR, userP, userPair, partnerOf, pairPlayers, formPair, splitPair, freePlayers, sandOvr, rankPoints, pairOvr, pairName,
  makeSandPlayer, surname, sandOvrCaps } from './model.js';
import { COUNTRIES } from './data.js';

export const MIN_FREE_USER_COUNTRY = 3;

/** How keen a player is to team up with the user (0..100). */
export function interestIn(c, cand) {
  const me = userP(c);
  if (!me || !cand || cand.id === me.id || cand.retired) return 0;
  const mine = sandOvr(me), theirs = sandOvr(cand);
  const rep = c.user.reputation || 0;
  const agent = (c.user.items?.agent || 0) * 5;
  const comp = cand.role !== me.role ? 0 : -18;   // a blocker wants a defender and the other way round
  const injured = me.injury ? -10 : 0;
  const pastBonus = (c.user.exPartners || []).includes(cand.id) ? -8 : 0;
  let v;
  if (!cand.pairId) {
    v = 58 + (mine - theirs) * 3.2 + rep * 0.14 + agent + comp + injured + pastBonus + (rankPoints(c, me) - rankPoints(c, cand)) / 120;
  } else {
    const pr = PR(c, cand.pairId);
    const mate = partnerOf(c, cand);
    if (mate && mate.id === me.id) return 100;
    const mateOvr = sandOvr(mate);
    v = 34 + (mine - mateOvr) * 3.6 + (rankPoints(c, me) - rankPoints(c, mate)) / 60 + rep * 0.1 + agent + comp + injured + pastBonus
      - ((pr?.chemistry ?? 50) - 50) * 0.35 - ((pr?.happy ?? 70) - 60) * 0.3;
  }
  // older stars want someone who can win now; youngsters like a steady partner
  if (cand.age >= 31 && mine < theirs - 4) v -= 8;
  return Math.round(clamp(v, 0, 99));
}
export const interestLabel = (v) => (v >= 72 ? 'Keen' : v >= 52 ? 'Open' : v >= 35 ? 'Unsure' : 'Not interested');

/** Partner market for the user: players of their country (pairs must share a country), best fits first. */
export function partnerMarket(c, filter = 'all') {
  const me = userP(c);
  if (!me) return [];
  ensureFreePool(c);
  const mine = PR(c, me.pairId);
  const rows = Object.values(c.league.players).filter((p) => !p.retired && p.id !== me.id && p.country === me.country);
  const out = rows.map((p) => {
    const pr = PR(c, p.pairId);
    const mate = partnerOf(c, p);
    const interest = interestIn(c, p);
    return { id: p.id, name: p.name, role: p.role, age: p.age, ovr: sandOvr(p), pot: potLabel(p), country: p.country, points: rankPoints(c, p),
      free: !p.pairId, partnerName: mate ? mate.name : null, isMine: !!(mine && pr && pr.id === mine.id),
      chemistry: pr ? Math.round(pr.chemistry) : null, interest, verdict: p.pairId && mine && pr && pr.id === mine.id ? 'Your partner' : interestLabel(interest),
      traits: p.traits.slice(), injury: p.injury ? `${p.injury.weeks} wk` : null,
      note: fitNote(me, p) };
  });
  const f = filter === 'free' ? out.filter((x) => x.free) : filter === 'paired' ? out.filter((x) => !x.free && !x.isMine) : out;
  f.sort((x, y) => (y.isMine - x.isMine) || (y.interest >= 52) - (x.interest >= 52) || y.ovr - x.ovr);
  return f;
}
function potLabel(p) { const g = sandOvrCaps(p) - sandOvr(p); return p.age >= 30 ? '–' : g >= 12 ? 'A' : g >= 8 ? 'B' : g >= 4 ? 'C' : 'D'; }
function fitNote(me, p) {
  if (p.role === me.role) return me.role === 'blocker' ? 'Two blockers: big net, thin defence' : 'Two defenders: great digs, no big block';
  return p.role === 'blocker' ? 'A blocker to pair with your defence' : 'A defender to cover behind your block';
}

/**
 * Ask a player to be your partner. Free players decide on interest; paired players also weigh leaving their partner.
 * @returns {{ok, accepted?:boolean, text, reason?}}
 */
export function proposePartner(c, playerId) {
  const me = userP(c);
  const cand = SP(c, playerId);
  if (!me || !cand || cand.retired) return { ok: false, reason: 'That player is not on tour.' };
  if (cand.id === me.id) return { ok: false, reason: 'You cannot partner yourself.' };
  if (cand.country !== me.country) return { ok: false, reason: 'Pairs represent one country: pick a player from your country.' };
  if (c.event && c.event.userPairId && c.event.places[c.event.userPairId] === undefined) return { ok: false, reason: 'Finish this tournament first.' };
  const mine = userPair(c);
  if (mine && (mine.a === cand.id || mine.b === cand.id)) return { ok: false, reason: 'You already play with them.' };
  c.user.asked = c.user.asked || {};
  const key = `${c.season}:${c.week}`;
  if (c.user.asked[cand.id] === key) return { ok: false, reason: `${surname(cand.name)} already answered this week.` };
  const v = interestIn(c, cand) + noise(c, 6);
  c.user.asked[cand.id] = key;
  if (v < 50) {
    return { ok: true, accepted: false, text: cand.pairId ? `${cand.name} is staying with ${partnerOf(c, cand)?.name || 'their partner'} for now.` : `${cand.name} wants a different fit right now.` };
  }
  const old = mine ? partnerOf(c, me) : null;
  const theirOld = cand.pairId ? partnerOf(c, cand) : null;
  if (mine) leaveUserPair(c, 'you');
  if (cand.pairId) splitPair(c, PR(c, cand.pairId));
  const known = (c.user.exPartners || []).includes(cand.id);
  const pr = formPair(c, me, cand, known ? 52 : 38 + rnd(c) * 6);
  pr.happy = 72;
  addNews(c, 'signing', `New pair: you team up with ${cand.name}${theirOld ? ` (who leaves ${theirOld.name})` : ''}.`, 'good', [], { user: true });
  if (old) addNews(c, 'signing', `${old.name} is looking for a new partner after your split.`, 'info');
  return { ok: true, accepted: true, text: `${cand.name} says yes! Chemistry starts low: play events and practise together to build it.`, pairId: pr.id };
}

function leaveUserPair(c, who) {
  const me = userP(c);
  const pr = userPair(c);
  if (!pr) return null;
  const mate = partnerOf(c, me);
  c.user.exPartners = c.user.exPartners || [];
  if (mate && !c.user.exPartners.includes(mate.id)) c.user.exPartners.push(mate.id);
  if (c.user.exPartners.length > 8) c.user.exPartners.shift();
  c.user.pairHistory = c.user.pairHistory || [];
  c.user.pairHistory.push({ partner: mate ? mate.name : '?', from: pr.formed, to: { season: c.season, week: c.week }, matches: pr.matches, wins: pr.wins, by: who });
  if (c.user.pairHistory.length > 20) c.user.pairHistory.shift();
  splitPair(c, pr);
  return mate;
}

/** Split from your partner (between tournaments). Small reputation hit; you then pick someone from the market. */
export function splitWithPartner(c) {
  const pr = userPair(c);
  if (!pr) return { ok: false, reason: 'You have no partner right now.' };
  if (c.event && c.event.userPairId === pr.id && c.event.places[pr.id] === undefined) return { ok: false, reason: 'Finish this tournament first.' };
  const mate = leaveUserPair(c, 'you');
  c.user.reputation = clamp((c.user.reputation || 0) - 2, 0, 100);
  addNews(c, 'signing', `You and ${mate ? mate.name : 'your partner'} split up.`, 'bad', [], { user: true });
  return { ok: true, text: `You split with ${mate ? mate.name : 'your partner'}. Find a new partner before the next stop.` };
}

/** Partner announces they are leaving (unhappy). */
export function partnerLeaves(c, why) {
  const pr = userPair(c);
  if (!pr) return null;
  const mate = leaveUserPair(c, 'partner');
  addNews(c, 'signing', `${mate ? mate.name : 'Your partner'} ends the partnership${why ? ': ' + why : ''}. Time to find a new partner.`, 'bad', [], { user: true });
  c.user.alerts = c.user.alerts || [];
  return mate;
}

/** Guarantee choices: the user's country always has enough free players (fresh rookies or a returning veteran). */
export function ensureFreePool(c) {
  const me = userP(c);
  if (!me) return;
  let free = freePlayers(c, me.country).filter((p) => p.id !== me.id);
  let guard = 0;
  while (free.length < MIN_FREE_USER_COUNTRY && guard++ < 8) {
    const role = me.role === 'blocker' ? (free.filter((p) => p.role === 'defender').length < 2 ? 'defender' : 'blocker') : (free.filter((p) => p.role === 'blocker').length < 2 ? 'blocker' : 'defender');
    const vet = rnd(c) < 0.3;
    makeSandPlayer(c, { role, country: me.country, age: vet ? rint(c, 28, 32) : rint(c, 22, 24), ovr: clamp(sandOvr(me) + rint(c, -8, 2), 46, 72), rookie: !vet });
    free = freePlayers(c, me.country).filter((p) => p.id !== me.id);
  }
}

/** The user needs a partner for an event: sign the best willing free player (never a dead end). */
export function autoPartner(c) {
  const me = userP(c);
  if (!me || me.pairId) return null;
  ensureFreePool(c);
  const free = freePlayers(c, me.country).filter((p) => p.id !== me.id && !p.injury);
  free.sort((x, y) => (interestIn(c, y) >= 50) - (interestIn(c, x) >= 50) || (x.role !== me.role ? -1 : 0) - (y.role !== me.role ? -1 : 0) || sandOvr(y) - sandOvr(x));
  const cand = free[0] || makeSandPlayer(c, { role: me.role === 'blocker' ? 'defender' : 'blocker', country: me.country, age: 23, ovr: 52, rookie: true });
  const pr = formPair(c, me, cand, 36);
  pr.happy = 65;
  addNews(c, 'signing', `No partner for the next stop, so you team up with ${cand.name}.`, 'info', [], { user: true });
  return pr;
}

// ------------------------------------------------------------------ partner happiness (the user's partner)
/** After each event: did the pair do what the partner hoped? */
export function partnerReact(c, place, seed, entrants) {
  const pr = userPair(c);
  if (!pr) return null;
  const me = userP(c), mate = partnerOf(c, me);
  if (!mate) return null;
  const expected = seed <= 2 ? 2 : seed <= 4 ? 3 : seed <= 8 ? 5 : seed <= 12 ? 9 : 13;
  const diff = place ? (expected - place) : -2;
  let d = clamp(diff, -8, 8) * 1.5;
  if (place && place <= 3) d += 4;
  if (place === 1) d += 5;
  d += (pr.chemistry - 50) * 0.04;
  const gap = sandOvr(mate) - sandOvr(me);
  if (gap > 5) d -= (gap - 5) * 0.6;
  if (mate.traits.includes('hothead')) d *= 1.4;
  pr.happy = r2(clamp(pr.happy + d, 0, 100));
  if (pr.happy < 18 && chance(c, 0.7)) { partnerLeaves(c, 'the results are not there'); return 'left'; }
  if (pr.happy < 35) return 'unhappy';
  return null;
}

// ------------------------------------------------------------------ AI pairs
/** AI splits and new pairs. stage 'mid' (after a stop: rare) or 'off' (offseason: common). Never touches the user's pair. */
export function aiPairMoves(c, stage = 'mid') {
  const me = userP(c);
  const notes = [];
  for (const pr of Object.values(c.league.pairs)) {
    if (me && (pr.a === me.id || pr.b === me.id)) continue;
    const [a, b] = pairPlayers(c, pr);
    if (!a || !b) { splitPair(c, pr); continue; }
    const gap = Math.abs(sandOvr(a) - sandOvr(b));
    const poor = pr.matches >= 8 && pr.wins / Math.max(1, pr.matches) < 0.4;
    let p = stage === 'off' ? 0.1 + (gap > 8 ? 0.18 : 0) + (poor ? 0.12 : 0) + (pr.chemistry < 35 ? 0.1 : 0) : (poor && pr.chemistry < 40 ? 0.03 : 0.004);
    if (a.age >= 35 || b.age >= 35) p += stage === 'off' ? 0.05 : 0;
    if (chance(c, p)) {
      if (stage === 'off' || sandOvr(a) >= 70 || sandOvr(b) >= 70) notes.push(`${pairName(c, pr)} split up.`);
      splitPair(c, pr);
    }
  }
  repairFree(c);
  return notes;
}

/** Pair free AI players within each country (best defender with best blocker, then the rest). */
export function repairFree(c) {
  const me = userP(c);
  for (const co of COUNTRIES) {
    const free = freePlayers(c, co.id).filter((p) => !me || p.id !== me.id).sort((x, y) => sandOvr(y) - sandOvr(x));
    // keep a few free players in the user's country so the market has choices
    const keep = me && co.id === me.country ? MIN_FREE_USER_COUNTRY : 0;
    const pool = free.slice();
    while (pool.length >= 2 + keep) {
      const p1 = pool.shift();
      const wantRole = p1.role === 'blocker' ? 'defender' : 'blocker';
      let j = pool.findIndex((x) => x.role === wantRole && Math.abs(sandOvr(x) - sandOvr(p1)) <= 9);
      if (j < 0) j = 0;
      const p2 = pool.splice(j, 1)[0];
      formPair(c, p1, p2, 40 + rnd(c) * 15);
    }
  }
}
