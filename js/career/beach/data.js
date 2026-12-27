// Spikeline career, SAND TOUR: static data (countries, venues, tour tiers, prize/points tables, gear, story events).
// Everything is invented except the country names (real countries are allowed for nationality and flags).

export const TOUR_NAME = 'Spikeline Sand Tour';
export const TOUR_ABBR = 'SST';
export const FINALS_NAME = 'Tour Finals';
export const FINALS_VENUE = 'Sunset Sands Stadium';
export const FINALS_CITY = 'Coral Bay';
export const STOPS = 12;               // tour stops per season (then the Tour Finals)
export const FINALS_PAIRS = 8;         // top of the season race
export const RANK_WINDOW = 13;         // ranking counts results from the last 13 tour slots (about one season)
export const RANK_BEST = 8;            // best N results count
export const MAIN_DRAW = 16;
export const DIRECT = 12;              // direct entries; 4 more come through the qualifier
export const QUAL_SLOTS = 4;

// Countries (real names, emoji flags). w = share of the tour pool. The codes are the same as the national-team
// feature's NATIONS (js/career/intldata.js), so a sand pair's country works there unchanged.
export const COUNTRIES = [
  { id: 'USA', name: 'United States', flag: '🇺🇸', w: 12 },
  { id: 'BRA', name: 'Brazil', flag: '🇧🇷', w: 12 },
  { id: 'NED', name: 'Netherlands', flag: '🇳🇱', w: 8 },
  { id: 'ITA', name: 'Italy', flag: '🇮🇹', w: 8 },
  { id: 'GER', name: 'Germany', flag: '🇩🇪', w: 8 },
  { id: 'POL', name: 'Poland', flag: '🇵🇱', w: 6 },
  { id: 'CAN', name: 'Canada', flag: '🇨🇦', w: 6 },
  { id: 'JPN', name: 'Japan', flag: '🇯🇵', w: 6 },
  { id: 'FRA', name: 'France', flag: '🇫🇷', w: 6 },
  { id: 'ARG', name: 'Argentina', flag: '🇦🇷', w: 6 },
  { id: 'CHN', name: 'China', flag: '🇨🇳', w: 6 },
  { id: 'CUB', name: 'Cuba', flag: '🇨🇺', w: 4 },
];
export const COUNTRY = Object.fromEntries(COUNTRIES.map((c) => [c.id, c]));
// Kit colours per country (pairs wear their country's beach kit).
export const COUNTRY_KIT = {
  USA: ['#2A5BD7', '#FFF4E0', '#FF5A4E'], BRA: ['#FFD23F', '#1E8C4E', '#1B1033'], NED: ['#FF8A1F', '#1B1033', '#FFF4E0'],
  ITA: ['#19C3B1', '#FFF4E0', '#1B1033'], GER: ['#1B1033', '#FFD23F', '#FF5A4E'], POL: ['#FFF4E0', '#D7263D', '#1B1033'],
  CAN: ['#FF5A4E', '#FFF4E0', '#1B1033'], JPN: ['#FFF4E0', '#FF5A4E', '#1B1033'], FRA: ['#2A3FA8', '#FFF4E0', '#FF5A4E'],
  ARG: ['#7CC4F0', '#FFF4E0', '#1B1033'], CHN: ['#D7263D', '#FFD23F', '#1B1033'], CUB: ['#2A5BD7', '#D7263D', '#FFF4E0'],
};

// Regions for travel: hops between regions cost energy and money.
export const REGIONS = ['NAm', 'SAm', 'EUR', 'MED', 'MEA', 'ASI', 'OCE'];
const HOPS = {
  NAm: { NAm: 0, SAm: 1, EUR: 2, MED: 2, MEA: 3, ASI: 3, OCE: 3 },
  SAm: { NAm: 1, SAm: 0, EUR: 2, MED: 2, MEA: 3, ASI: 3, OCE: 3 },
  EUR: { NAm: 2, SAm: 2, EUR: 0, MED: 1, MEA: 1, ASI: 2, OCE: 3 },
  MED: { NAm: 2, SAm: 2, EUR: 1, MED: 0, MEA: 1, ASI: 2, OCE: 3 },
  MEA: { NAm: 3, SAm: 3, EUR: 1, MED: 1, MEA: 0, ASI: 1, OCE: 2 },
  ASI: { NAm: 3, SAm: 3, EUR: 2, MED: 2, MEA: 1, ASI: 0, OCE: 1 },
  OCE: { NAm: 3, SAm: 3, EUR: 3, MED: 3, MEA: 2, ASI: 1, OCE: 0 },
};
export const hops = (a, b) => (HOPS[a] && HOPS[a][b] !== undefined ? HOPS[a][b] : 2);
export const COUNTRY_REGION = { USA: 'NAm', CAN: 'NAm', CUB: 'NAm', BRA: 'SAm', ARG: 'SAm', NED: 'EUR', GER: 'EUR', POL: 'EUR', FRA: 'EUR', ITA: 'MED', JPN: 'ASI', CHN: 'ASI' };

// Original beach venues. heat 0..3 (sun), wind 0..3 (base breeze), sand 'soft'|'firm'|'deep'.
export const VENUES = [
  { id: 'coral', city: 'Coral Bay', region: 'NAm', venue: 'Coral Bay Pier', heat: 2, wind: 1, sand: 'firm' },
  { id: 'sable', city: 'Port Sable', region: 'NAm', venue: 'Sable Boardwalk', heat: 1, wind: 2, sand: 'soft' },
  { id: 'palmira', city: 'Palmira Key', region: 'NAm', venue: 'Key Lime Courts', heat: 3, wind: 1, sand: 'soft' },
  { id: 'marigold', city: 'Cape Marigold', region: 'SAm', venue: 'Marigold Dunes', heat: 3, wind: 2, sand: 'deep' },
  { id: 'sundara', city: 'Sundara Beach', region: 'SAm', venue: 'Sundara Arena Sands', heat: 3, wind: 0, sand: 'firm' },
  { id: 'saltmere', city: 'Saltmere', region: 'EUR', venue: 'Saltmere Strand', heat: 0, wind: 3, sand: 'firm' },
  { id: 'duneholm', city: 'Duneholm', region: 'EUR', venue: 'Duneholm Harbour', heat: 1, wind: 2, sand: 'deep' },
  { id: 'tidecrest', city: 'Tidecrest', region: 'EUR', venue: 'Tidecrest Lido', heat: 1, wind: 1, sand: 'soft' },
  { id: 'seaglass', city: 'Seaglass Cove', region: 'MED', venue: 'Seaglass Rotunda', heat: 2, wind: 1, sand: 'firm' },
  { id: 'mistral', city: 'Mistral Point', region: 'MED', venue: 'Mistral Point Sands', heat: 2, wind: 3, sand: 'soft' },
  { id: 'ember', city: 'Ember Sands', region: 'MEA', venue: 'Ember Oasis Courts', heat: 3, wind: 1, sand: 'deep' },
  { id: 'lagoon', city: 'Lagoon City', region: 'ASI', venue: 'Lagoon Lantern Beach', heat: 2, wind: 1, sand: 'soft' },
  { id: 'pelican', city: 'Pelican Reach', region: 'ASI', venue: 'Pelican Reach Pavilion', heat: 2, wind: 2, sand: 'firm' },
  { id: 'driftwood', city: 'Driftwood Isle', region: 'OCE', venue: 'Driftwood Bay Courts', heat: 2, wind: 2, sand: 'soft' },
  { id: 'shellhaven', city: 'Shellhaven', region: 'OCE', venue: 'Shellhaven Point', heat: 1, wind: 3, sand: 'firm' },
  { id: 'brightwater', city: 'Brightwater', region: 'MED', venue: 'Brightwater Marina', heat: 2, wind: 0, sand: 'firm' },
];
export const VENUE = Object.fromEntries(VENUES.map((v) => [v.id, v]));
export const FINALS_VENUE_ID = 'coral';

// Tour tiers. pts = ranking points for the winners; purse = total prize money (shared by finish, half to each player).
export const TIERS = {
  open: { id: 'open', label: 'Open', stars: 1, suffix: 'Open', pts: 200, purse: 100000, fee: 200 },
  silver: { id: 'silver', label: 'Silver Slam', stars: 2, suffix: 'Silver Slam', pts: 400, purse: 250000, fee: 300 },
  gold: { id: 'gold', label: 'Gold Crown', stars: 3, suffix: 'Gold Crown', pts: 800, purse: 600000, fee: 500 },
  finals: { id: 'finals', label: 'Tour Finals', stars: 4, suffix: 'Tour Finals', pts: 1200, purse: 1200000, fee: 0 },
};
// season calendar: tier per stop (12 stops), majors spread out
export const CAL_TIERS = ['open', 'silver', 'open', 'gold', 'silver', 'open', 'gold', 'silver', 'open', 'silver', 'gold', 'open'];

// Finish places and their share of points and prize money (per pair).
export const PLACES = [1, 2, 3, 4, 5, 9, 13, 17];
export const PTS_SHARE = { 1: 1, 2: 0.85, 3: 0.72, 4: 0.64, 5: 0.5, 9: 0.32, 13: 0.22, 17: 0.1 };
export const PRIZE_SHARE = { 1: 0.25, 2: 0.16, 3: 0.11, 4: 0.08, 5: 0.045, 9: 0.025, 13: 0.0175, 17: 0.006 };
// Tour Finals: 8 pairs (2 pools of 4, semis, bronze, final). 5 = pool 3rd, 7 = pool 4th.
export const FINALS_PTS_SHARE = { 1: 1, 2: 0.82, 3: 0.68, 4: 0.6, 5: 0.45, 7: 0.38 };
export const FINALS_PRIZE_SHARE = { 1: 0.3, 2: 0.19, 3: 0.13, 4: 0.1, 5: 0.07, 7: 0.07 };
export const placeLabel = (n) => (n === 1 ? 'Gold' : n === 2 ? 'Silver' : n === 3 ? 'Bronze' : n === 4 ? '4th' : n === 5 ? 'Quarter-final' : n === 7 ? '7th' : n === 9 ? 'Pool 3rd' : n === 13 ? 'Pool 4th' : n === 17 ? 'Qualifier' : `${n}th`);
export const placeShort = (n) => (n === 1 ? '🥇' : n === 2 ? '🥈' : n === 3 ? '🥉' : n === 4 ? '4th' : n === 5 ? 'QF' : n === 7 ? '7th' : n === 9 ? '9th' : n === 13 ? '13th' : n === 17 ? 'Q' : `${n}th`);

// Pair roles. Roster index 0 = defender ("Player 1" in the beach engine), 1 = blocker ("Player 2", the net player).
export const ROLES = {
  defender: { id: 'defender', label: 'Defender', short: 'DEF', lockPos: 'S', ri: 0, desc: 'Reads the shot from the back, digs and sets. Quick feet and soft hands.' },
  blocker: { id: 'blocker', label: 'Blocker', short: 'BLK', lockPos: 'OH', ri: 1, desc: 'Owns the net: blocks, sides out and hits. Big jump and a heavy arm.' },
};
// OVR weights per role (serve, pass, set, attack, block, jump, speed)
export const ROLE_WEIGHTS = {
  defender: { serve: 1.0, pass: 1.6, set: 1.0, attack: 1.2, block: 0.1, jump: 0.9, speed: 1.3 },
  blocker: { serve: 1.0, pass: 0.8, set: 1.0, attack: 1.3, block: 1.7, jump: 1.4, speed: 0.4 },
};
// Rating template per role
export const ROLE_BASE = {
  defender: { serve: 6, pass: 7, set: 6.5, attack: 5.5, block: 3.5, jump: 5.5, speed: 7 },
  blocker: { serve: 6, pass: 5, set: 4.5, attack: 6.5, block: 7, jump: 7, speed: 5 },
};

// Sand traits (ids reused from the indoor career where it fits).
export const TRAITS = {
  clutch: { name: 'Clutch', desc: 'Plays bigger in semis, finals and the Tour Finals.' },
  iron: { name: 'Iron Body', desc: 'Rarely injured, recovers fast between stops.' },
  windreader: { name: 'Wind Reader', desc: 'Barely bothered by wind; serves ride it.' },
  sunproof: { name: 'Sunproof', desc: 'Heat drains far less energy.' },
  hothead: { name: 'Hot Head', desc: 'Form swings wildly; partners find them hard work.' },
  gymrat: { name: 'Gym Rat', desc: 'Gets more out of every practice.' },
  showtime: { name: 'Showtime', desc: 'Crowd favourite: reputation grows faster.' },
  glue: { name: 'Glue Partner', desc: 'Chemistry grows faster with them.' },
  bloomer: { name: 'Late Bloomer', desc: 'Keeps improving later than most.' },
};
export const TRAIT_IDS = Object.keys(TRAITS);

export const STAT_KEYS = ['matches', 'wins', 'kills', 'aces', 'blocks', 'digs', 'assists', 'errors', 'points', 'events', 'medals', 'titles'];

// Sand tour colleges ("fresh out of college")
export const SAND_COLLEGES = ['Bayshore State', 'Northcoast University', 'Pacific Ridge College', 'Lakeview Tech', 'Sunset Valley University',
  'Harbor Point College', 'Riverside A&M', 'Crescent Dunes University'];

// Gear & team (bought with your own prize money; per-stop upkeep while you travel).
export const SAND_SHOP = [
  { id: 'coach', name: 'Travelling sand coach', maxTier: 3, price: [0, 15000, 40000, 85000], upkeep: [0, 1500, 3000, 5000],
    desc: 'A coach on the road: bigger training gains, better scouting notes and less wind trouble.', effect: ['', '+15% training', '+30% training, wind -20%', '+45% training, wind -35%'] },
  { id: 'physio', name: 'Physio & recovery', maxTier: 2, price: [0, 12000, 35000], upkeep: [0, 1000, 2200],
    desc: 'Massage, ice baths and taping between matches: more energy back, fewer knocks.', effect: ['', '+25% recovery, -20% injury', '+50% recovery, -40% injury'] },
  { id: 'travel', name: 'Travel upgrade', maxTier: 2, price: [0, 8000, 25000], upkeep: [0, 600, 1500],
    desc: 'Better flights and beachfront hotels: long trips cost less energy.', effect: ['', '-30% travel fatigue', '-60% travel fatigue'] },
  { id: 'shades', name: 'Pro shades & visor kit', maxTier: 1, price: [0, 4000], upkeep: [0, 0],
    desc: 'Polarised glasses, visor, sand socks. The sun and heat bother you less.', effect: ['', 'Heat -35%'] },
  { id: 'agent', name: 'Agent', maxTier: 2, price: [0, 10000, 40000], upkeep: [0, 0, 0],
    desc: 'Finds richer sponsors and better partners (takes a cut of sponsor money).', effect: ['', 'Better sponsors, 5% fee', 'Best sponsors and partner pitches, 9% fee'] },
];
export const SAND_SHOP_BY_ID = Object.fromEntries(SAND_SHOP.map((s) => [s.id, s]));
export const AGENT_FEE = [0, 0.05, 0.09];

// Training workloads between stops.
export const WORKLOADS = {
  rest: { label: 'Rest', energy: 22, grow: 0.2, chem: 0 },
  normal: { label: 'Normal', energy: 12, grow: 1, chem: 0.5 },
  extra: { label: 'Extra', energy: 3, grow: 1.6, chem: 0.5, injury: 1.6 },
  partner: { label: 'Partner practice', energy: 10, grow: 0.45, chem: 5 },
};

// Sponsor bonus goals on the sand.
export const SAND_BONUS = [
  { stat: 'medals', label: 'podium finishes', per: [2, 4, 6] },
  { stat: 'aces', label: 'aces', per: [20, 35, 50] },
  { stat: 'blocks', label: 'blocks', per: [25, 45, 70] },
  { stat: 'digs', label: 'digs', per: [60, 100, 150] },
  { stat: 'wins', label: 'match wins', per: [15, 25, 35] },
  { stat: 'top10', label: 'finish the season in the top 10', per: [1, 1, 1] },
];

// Story events. {partner} {rival} {city} {brand} placeholders.
// fx: morale, rep, energy, form, chem (pair chemistry), happy (partner happiness), cash, injuryRisk
export const SAND_EVENTS = [
  { id: 'roles', title: 'Who blocks?', text: '{partner} thinks the pair would be better with the roles swapped for a few points a set.',
    choices: [
      { id: 'listen', label: 'Hear them out and try it in practice', fx: { chem: 4, happy: 6, energy: -6 } },
      { id: 'firm', label: 'Keep the roles. You know your game.', fx: { happy: -6, morale: 2 } },
    ] },
  { id: 'argument', title: 'Heated timeout', text: 'After a sloppy set, {partner} snapped at you on the sand. The cameras caught it.',
    choices: [
      { id: 'apologise', label: 'Clear the air over dinner', fx: { chem: 3, happy: 8, morale: 2 } },
      { id: 'fireback', label: 'Fire back in the interview', fx: { rep: 3, happy: -12, chem: -6 }, risk: 'The pair might not survive another one' },
      { id: 'ignore', label: 'Let it slide', fx: { happy: -3 } },
    ] },
  { id: 'heat', title: 'Heat warning', text: 'It will be brutal in {city}. The physios say hydrate and sleep.',
    choices: [
      { id: 'early', label: 'Early nights all week', fx: { energy: 12, morale: -2 } },
      { id: 'clinic', label: 'Run a kids clinic in the sun anyway', fx: { rep: 5, energy: -10 } },
    ] },
  { id: 'rivals', title: 'Trash talk', text: '{rival} told a reporter your pair "only wins in calm weather".',
    choices: [
      { id: 'quiet', label: 'Let the sand do the talking', fx: { form: 0.25, morale: 2 } },
      { id: 'clap', label: 'Clap back on social', fx: { rep: 5, form: -0.1 }, risk: 'More eyes on your next match' },
    ] },
  { id: 'festival', title: 'Beach festival', text: 'The {city} festival wants both of you for a night show match and a DJ set.',
    choices: [
      { id: 'go', label: 'Go and enjoy it', fx: { rep: 4, happy: 5, energy: -12, cash: 4000 } },
      { id: 'one', label: 'You go, {partner} rests', fx: { rep: 3, energy: -8, cash: 2500 } },
      { id: 'no', label: 'Politely pass', fx: { energy: 6 } },
    ] },
  { id: 'shoot', title: 'Sponsor shoot', text: '{brand} wants a sunrise photo shoot on the morning of training.',
    choices: [
      { id: 'yes', label: 'Do the shoot', fx: { rep: 4, cash: 3000, energy: -6 } },
      { id: 'later', label: 'Ask to move it', fx: { rep: -1 } },
    ] },
  { id: 'offer', title: 'A tempting text', text: 'A top player from another pair messaged: "If you ever split, call me."',
    choices: [
      { id: 'loyal', label: 'Show {partner} the message and laugh it off', fx: { happy: 8, chem: 3 } },
      { id: 'keep', label: 'Keep the number. Just in case.', fx: { morale: 2, happy: -2 } },
    ] },
  { id: 'tweak', title: 'Shoulder twinge', text: 'Your hitting shoulder is barking after a long week of jump serves.',
    choices: [
      { id: 'rest', label: 'Float serves only this week', fx: { energy: 6, form: -0.1 } },
      { id: 'push', label: 'Tape it and swing away', fx: { form: 0.15, injuryRisk: 0.3 }, risk: 'Could become an injury' },
    ] },
  { id: 'fans', title: 'Fan meet-up', text: 'Fans in {city} want autographs after your match. It runs late.',
    choices: [
      { id: 'stay', label: 'Sign every last ball', fx: { rep: 5, energy: -8 } },
      { id: 'short', label: 'Twenty minutes, then sleep', fx: { rep: 2 } },
    ] },
  { id: 'windday', title: 'Windy practice', text: 'The forecast says gusts all week. {partner} wants to practise in the worst of it.',
    choices: [
      { id: 'yes', label: 'Train in the wind together', fx: { chem: 4, energy: -8, form: 0.1 } },
      { id: 'gym', label: 'Gym session instead', fx: { energy: -4 } },
    ] },
  { id: 'family', title: 'Family visit', text: 'Your family flew in to watch. They want a day at the beach with you.',
    choices: [
      { id: 'day', label: 'Take the day off with them', fx: { morale: 8, energy: 6, chem: -1 } },
      { id: 'train', label: 'Train in the morning, see them after', fx: { morale: 3 } },
    ] },
  { id: 'money', title: 'Cash crunch', text: 'Flights and hotels add up. A local club offers a paid coaching weekend.',
    choices: [
      { id: 'take', label: 'Take the gig', fx: { cash: 5000, energy: -10 } },
      { id: 'no', label: 'Stay focused on the tour', fx: { morale: -1 } },
    ] },
];
