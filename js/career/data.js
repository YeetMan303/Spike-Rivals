// Spikeline career mode: static data. Every team, city, college, brand and person here is invented.

export const LEAGUE_NAME = 'Spikeline Pro League';
export const LEAGUE_ABBR = 'SPL';
export const COLISEUM_NAME = 'Sunset Coliseum';
export const REGULAR_WEEKS = 22;
export const TRADE_DEADLINE_WEEK = 15;
export const ROSTER_MIN = 12;
export const ROSTER_MAX = 16;
export const ROSTER_TARGET = 14;
export const SALARY_CAP = 3200000;
export const MIN_SALARY = 50000;
export const MAX_SALARY = 750000;

// 12 league teams. personality drives the AI GM: win-now (spends, trades youth for vets), youth (drafts and
// develops), balanced, thrifty (keeps payroll low, loves value), flashy (chases star hitters, big crowds).
// strength: rough quality tier the generator aims for (0 weak .. 4 strong) so season 1 has contenders and rebuilds.
export const TEAM_TEMPLATES = [
  { key: 'pef', city: 'Port Ember', mascot: 'Flares', abbr: 'PEF', primary: '#d00000', secondary: '#ffd60a', accent: '#111111', number: '#ffffff', shorts: '#111111', style: 'chevron', libero: '#ffd60a', arena: 'The Kiln', personality: 'win-now', tagline: 'Turn up the heat', fanbase: 72, strength: 4 },
  { key: 'scm', city: 'Saltcrest', mascot: 'Mantas', abbr: 'SCM', primary: '#00b4d8', secondary: '#0d1b2a', accent: '#ffffff', number: '#0d1b2a', shorts: '#0d1b2a', style: 'hoops', libero: '#ffb703', arena: 'Saltcrest Pavilion', personality: 'balanced', tagline: 'Glide, then strike', fanbase: 60, strength: 3 },
  { key: 'irv', city: 'Ironvale', mascot: 'Anvils', abbr: 'IRV', primary: '#6c757d', secondary: '#ffb703', accent: '#0d1b2a', number: '#ffffff', shorts: '#0d1b2a', style: 'solid', libero: '#ffb703', arena: 'The Forge House', personality: 'thrifty', tagline: 'Hammer every ball', fanbase: 48, strength: 1 },
  { key: 'bwl', city: 'Brightwater', mascot: 'Lanterns', abbr: 'BWL', primary: '#ffd60a', secondary: '#1d3557', accent: '#f77f00', number: '#1d3557', shorts: '#1d3557', style: 'split', libero: '#1d3557', arena: 'Lantern Hall', personality: 'youth', tagline: 'Light the way', fanbase: 55, strength: 1 },
  { key: 'kpt', city: 'Kestrel Point', mascot: 'Stormjays', abbr: 'KPT', primary: '#4361ee', secondary: '#ffffff', accent: '#ffd60a', number: '#ffffff', shorts: '#0d1b2a', style: 'sash', libero: '#ffd60a', arena: 'Skyline Dome', personality: 'flashy', tagline: 'Loud from the first serve', fanbase: 78, strength: 3 },
  { key: 'dun', city: 'Duneholm', mascot: 'Sandcats', abbr: 'DUN', primary: '#e9c46a', secondary: '#9d0208', accent: '#111111', number: '#9d0208', shorts: '#9d0208', style: 'side', libero: '#9d0208', arena: 'Sandstone Arena', personality: 'balanced', tagline: 'Patient, then pounce', fanbase: 50, strength: 2 },
  { key: 'cht', city: 'Cobalt Bay', mascot: 'Tidecallers', abbr: 'CHT', primary: '#1d3557', secondary: '#2a9d8f', accent: '#ffffff', number: '#ffffff', shorts: '#0d1b2a', style: 'stripes', libero: '#ffffff', arena: 'Harborlight Center', personality: 'win-now', tagline: 'The tide always comes in', fanbase: 70, strength: 4 },
  { key: 'rdf', city: 'Redfern', mascot: 'Howlers', abbr: 'RDF', primary: '#9d0208', secondary: '#adb5bd', accent: '#111111', number: '#ffffff', shorts: '#111111', style: 'stripes', libero: '#adb5bd', arena: 'The Den', personality: 'balanced', tagline: 'Hunt as a pack', fanbase: 58, strength: 2 },
  { key: 'sun', city: 'Sunmesa', mascot: 'Stingtails', abbr: 'SUN', primary: '#f77f00', secondary: '#111111', accent: '#ffd60a', number: '#111111', shorts: '#111111', style: 'chevron', libero: '#ffffff', arena: 'Mesa Bowl', personality: 'flashy', tagline: 'Every swing stings', fanbase: 66, strength: 3 },
  { key: 'glh', city: 'Glasslake', mascot: 'Herons', abbr: 'GLH', primary: '#2b9348', secondary: '#ffffff', accent: '#264653', number: '#ffffff', shorts: '#264653', style: 'side', libero: '#ffd60a', arena: 'Glasslake Gardens', personality: 'youth', tagline: 'Long legs, longer rallies', fanbase: 46, strength: 0 },
  { key: 'ngf', city: 'Northgate', mascot: 'Frostbites', abbr: 'NGF', primary: '#264653', secondary: '#e9c46a', accent: '#ffffff', number: '#e9c46a', shorts: '#264653', style: 'hoops', libero: '#e9c46a', arena: 'The Ice Box', personality: 'thrifty', tagline: 'Cold hands, colder blocks', fanbase: 44, strength: 0 },
  { key: 'hmn', city: 'Hollowmere', mascot: 'Nightjars', abbr: 'HMN', primary: '#7209b7', secondary: '#80b918', accent: '#ffffff', number: '#ffffff', shorts: '#7209b7', style: 'split', libero: '#80b918', arena: 'Nightjar Arena', personality: 'youth', tagline: 'We play after dark', fanbase: 52, strength: 2 },
];
// Rival pairs (by key): rivalry matches get extra crowd and news.
export const RIVALS = [['pef', 'cht'], ['scm', 'kpt'], ['irv', 'ngf'], ['bwl', 'glh'], ['dun', 'sun'], ['rdf', 'hmn']];

export const PERSONALITY_NAMES = {
  'win-now': 'Win now', youth: 'Youth movement', balanced: 'Balanced', thrifty: 'Thrifty', flashy: 'Star power',
};

export const COLLEGES = [
  'Bramblewood State', 'Coastal Ridge University', 'Marlow Tech', 'St. Aldric College', 'Pinehaven University',
  'Westmere A&M', 'Lake Corvin College', 'Halden State', 'Rosemont Polytechnic', 'Thistle Valley University',
  'Gray Harbor College', 'Oakhollow University', 'Cinder Falls State', 'Larkspur Institute',
];

export const COACH_FIRST = ['Dana', 'Rory', 'Jules', 'Morgan', 'Avery', 'Casey', 'Emerson', 'Harper', 'Kendall', 'Logan',
  'Marlowe', 'Parker', 'Quinn', 'Reese', 'Sasha', 'Taylor', 'Wren', 'Blair', 'Devon', 'Finley'];
export const COACH_LAST = ['Ashcombe', 'Brightman', 'Calloway', 'Dunmore', 'Everhart', 'Fairweather', 'Galloway', 'Hollins',
  'Ingram', 'Jessup', 'Kingsley', 'Lockwood', 'Merriweather', 'Northcott', 'Oakes', 'Pennington', 'Radcliffe', 'Sterling',
  'Thackeray', 'Underhill', 'Vance', 'Whitcombe'];

// [deals] Brand list (ALL invented: names, colours, marks and taglines). The one list every career mode uses (indoor player,
// sand tour, coach) and the 3D match reads (shoes, kit patch, headband, courtside boards). category = exclusivity group
// (one brand per category). colors: main = panel/shoe colour, text = readable word colour on main, accent = stripe/sole.
// mark = the little logo glyph drawn on boards and patches (bolt, star, ring, wave, chevron, drop, leaf, spark).
// word = the short name on boards and patches. roles: who the brand signs (default player: indoor + sand).
export const BRANDS = [
  { brand: 'Bounce Theory', word: 'BOUNCE', category: 'shoes', tagline: 'Land soft, jump loud', colors: { main: '#FF5A4E', text: '#FFF4E0', accent: '#1B1033' }, mark: 'chevron' },
  { brand: 'Leapline Kicks', word: 'LEAPLINE', category: 'shoes', tagline: 'Built for the approach', colors: { main: '#19C3B1', text: '#1B1033', accent: '#FFD23F' }, mark: 'wave' },
  { brand: 'Springtoe Athletic', word: 'SPRINGTOE', category: 'shoes', tagline: 'Every step a spring', colors: { main: '#FFD23F', text: '#1B1033', accent: '#E84D8A' }, mark: 'star' },
  { brand: 'Fizzbolt', word: 'FIZZBOLT', category: 'drink', tagline: 'Zap into the next set', colors: { main: '#FFD23F', text: '#2A1B5C', accent: '#2A1B5C' }, mark: 'bolt' },
  { brand: 'Voltberry', word: 'VOLTBERRY', category: 'drink', tagline: 'Berry fast energy', colors: { main: '#7B3FE4', text: '#FFF4E0', accent: '#FF5A4E' }, mark: 'drop' },
  { brand: 'Splashline Hydration', word: 'SPLASHLINE', category: 'drink', tagline: 'Sip. Serve. Repeat.', colors: { main: '#2E8BFF', text: '#FFF4E0', accent: '#FFF4E0' }, mark: 'wave' },
  { brand: 'CrunchCloud Chips', word: 'CRUNCHCLOUD', category: 'snack', tagline: 'Crunch like a kill shot', colors: { main: '#F28C28', text: '#1B1033', accent: '#FFF4E0' }, mark: 'ring' },
  { brand: 'Nimbus Nut Bars', word: 'NIMBUS', category: 'snack', tagline: 'Fuel above the net', colors: { main: '#8A5A3B', text: '#FFF4E0', accent: '#FFD23F' }, mark: 'leaf' },
  { brand: 'Halopip Phones', word: 'HALOPIP', category: 'phone', tagline: 'Always in range', colors: { main: '#1B1033', text: '#19C3B1', accent: '#19C3B1' }, mark: 'ring' },
  { brand: 'Pocketspark Mobile', word: 'POCKETSPARK', category: 'phone', tagline: 'Charge your game', colors: { main: '#FF7A3D', text: '#1B1033', accent: '#1B1033' }, mark: 'spark' },
  { brand: 'Rivetta Motors', word: 'RIVETTA', category: 'car', tagline: 'Drive like a quick set', colors: { main: '#C0262D', text: '#FFF4E0', accent: '#FFF4E0' }, mark: 'chevron' },
  { brand: 'Cobblestone Savings', word: 'COBBLESTONE', category: 'finance', tagline: 'Steady as a libero', colors: { main: '#2F6B4F', text: '#FFF4E0', accent: '#FFD23F' }, mark: 'leaf' },
  { brand: 'Brightvault Credit', word: 'BRIGHTVAULT', category: 'finance', tagline: 'Bank on the block', colors: { main: '#0F4C81', text: '#FFD23F', accent: '#FFD23F' }, mark: 'star' },
  { brand: 'Gritwear', word: 'GRITWEAR', category: 'apparel', tagline: 'Sweat-proof swagger', colors: { main: '#2A1B5C', text: '#FFD23F', accent: '#FFD23F' }, mark: 'bolt' },
  { brand: 'Netloom Apparel', word: 'NETLOOM', category: 'apparel', tagline: 'Woven for the rally', colors: { main: '#E84D8A', text: '#FFF4E0', accent: '#1B1033' }, mark: 'wave' },
  { brand: 'Hushbeat Audio', word: 'HUSHBEAT', category: 'audio', tagline: 'Hear the crowd, not the noise', colors: { main: '#111111', text: '#FF5A4E', accent: '#FF5A4E' }, mark: 'ring' },
  { brand: 'Taco Comet', word: 'TACO COMET', category: 'food', tagline: 'Out of this world tacos', colors: { main: '#FFB627', text: '#8C1C13', accent: '#C0262D' }, mark: 'star' },
  { brand: 'Joypulse Games', word: 'JOYPULSE', category: 'gaming', tagline: 'Press start on greatness', colors: { main: '#9B5DE5', text: '#FFF4E0', accent: '#19C3B1' }, mark: 'spark' },
  { brand: 'Tickwise Watches', word: 'TICKWISE', category: 'watch', tagline: 'Timing is everything', colors: { main: '#3B2A7A', text: '#FFF4E0', accent: '#FFD23F' }, mark: 'ring' },
  // coach role only (personal endorsements; the fee goes into the club's facility fund)
  { brand: 'Clipwise Tactics', word: 'CLIPWISE', category: 'coachapp', tagline: 'Draw it up. Win it.', colors: { main: '#19C3B1', text: '#1B1033', accent: '#1B1033' }, mark: 'chevron', roles: ['coach'] },
  { brand: 'Courtwise Camps', word: 'COURTWISE', category: 'clinic', tagline: 'Where the next stars learn', colors: { main: '#FF5A4E', text: '#FFF4E0', accent: '#FFD23F' }, mark: 'star', roles: ['coach'] },
  { brand: 'Sideline Supply Co.', word: 'SIDELINE', category: 'coachwear', tagline: 'Dressed for the timeout', colors: { main: '#2A1B5C', text: '#FFF4E0', accent: '#FF5A4E' }, mark: 'bolt', roles: ['coach'] },
];
/** [deals] Old brand names in saves made before a rename -> current name. */
export const BRAND_ALIAS = { 'Orbitel Phones': 'Halopip Phones' };
export const BRAND_BY_NAME = Object.fromEntries(BRANDS.map((b) => [b.brand, b]));

// [deals] Brand-deal tiers (indoor money; the sand tour and the coach role scale these in js/career/deals.js).
// slots = how many deals you can hold once this tier is open.
export const DEAL_TIERS = [
  { id: 'local', label: 'Local', icon: '🏘️', pay: [5000, 11000], slots: 3, sense: 0.6 },
  { id: 'national', label: 'National', icon: '🏙️', pay: [13000, 28000], slots: 4, sense: 1 },
  { id: 'global', label: 'Global', icon: '🌍', pay: [34000, 62000], slots: 4, sense: 1.3 },
  { id: 'signature', label: 'Signature line', icon: '✨', pay: [105000, 150000], slots: 5, sense: 1.5 },
];
// [deals] What a brand asks of you. every = weeks between (sand: stops), energy = energy it costs, train = share of that
// week's training lost, drill = drills it costs a coach that week, fans = follower bump when done.
export const DEAL_DUTIES = {
  post: { label: 'Social post', icon: '📱', every: 1, energy: 1, train: 0, fans: 0.004 },
  appearance: { label: 'Store appearance', icon: '🤝', every: 2, energy: 4, train: 0, fans: 0.008 },
  shoot: { label: 'Photo shoot', icon: '📸', every: 4, energy: 3, train: 0.3, fans: 0.015 },
  campaign: { label: 'Ad campaign day', icon: '🎬', every: 3, energy: 5, train: 0.4, fans: 0.025 },
  media: { label: 'Media day', icon: '🎙️', every: 3, energy: 0, train: 0, drill: 1, fans: 0 },
  clinic: { label: 'Youth clinic', icon: '🏫', every: 4, energy: 0, train: 0, drill: 1, fans: 0 },
  none: { label: 'No duties', icon: '✅', every: 0, energy: 0, train: 0, fans: 0 },
};
// [deals] Story events about your brand image. fx: press = brand mood (every deal; brands walk below 20),
// buzz = followers (share), plus the usual keys (rep, morale, energy, trust, form). The LAST choice is the quiet one.
// {brand} {mates} (teammates / partner) {org} (league / tour) placeholders.
export const DEAL_EVENTS = [
  { id: 'deal-interview', when: 'loss', title: 'Heated interview', text: 'A reporter asks about the loss and you feel your face go hot. {brand} are watching the clip.',
    choices: [
      { id: 'own', label: 'Own it, credit the other team', fx: { press: 3, rep: 1 } },
      { id: 'blast', label: 'Blast the referees on camera', fx: { press: -24, rep: 2, morale: 2 }, risk: 'Great clip, angry sponsors' },
      { id: 'walk', label: 'Walk out of the room', fx: { press: -8 } },
    ] },
  { id: 'deal-slump', when: 'slump', title: 'Slump talk', text: 'Your numbers have dipped and the talk shows smell blood. {brand} ask what is going on.',
    choices: [
      { id: 'film', label: 'Extra film sessions, no excuses', fx: { energy: -6, form: 0.2, press: 4 } },
      { id: 'blame', label: 'Blame your {mates}', fx: { press: -18, trust: -4 }, risk: 'Brands hate a blame game' },
      { id: 'quiet', label: 'Keep your head down', fx: { press: -4 } },
    ] },
  { id: 'deal-scuffle', when: 'any', title: 'Scuffle at the net', text: 'Words at the net turn into shoving. The {org} fines you, benches you from practice for a week, and the clip is everywhere.',
    choices: [
      { id: 'sorry', label: 'Apologise and do community service', fx: { press: -4, rep: -2, energy: -6 } },
      { id: 'fight', label: 'Call the suspension a joke', fx: { press: -30, rep: 1 }, risk: 'Sponsors may pull out' },
      { id: 'silent', label: 'Say nothing', fx: { press: -14 } },
    ] },
  { id: 'deal-viral', when: 'win', title: 'Viral highlight', text: 'Your big play from the last match is all over social media. {brand} want to ride the wave.',
    choices: [
      { id: 'post', label: 'Post it, tag your sponsors', fx: { press: 8, buzz: 0.06 } },
      { id: 'team', label: 'Share the credit with your {mates}', fx: { press: 3, trust: 3, buzz: 0.02 } },
      { id: 'skip', label: 'Leave it', fx: {} },
    ] },
];
// Sponsor tiers by reputation needed.
export const SPONSOR_TIERS = [
  { id: 'local', label: 'Local', minRep: 0, pay: [12000, 35000] },
  { id: 'regional', label: 'Regional', minRep: 35, pay: [40000, 110000] },
  { id: 'national', label: 'National', minRep: 60, pay: [120000, 260000] },
  { id: 'icon', label: 'Icon', minRep: 80, pay: [280000, 450000] },
];

// Drills (coach role). targets: rating -> weight. group: who it is meant for (default players drilled).
export const DRILLS = [
  { id: 'serve-ladder', name: 'Serve Ladder', desc: 'Zone serving under a ticking clock. Each make moves you up a rung.', targets: { serve: 1 }, fatigue: 4, injury: 0.2, group: 'all' },
  { id: 'pepper-pairs', name: 'Pepper Pairs', desc: 'Pass, set, hit in pairs until someone drops it.', targets: { pass: 0.7, set: 0.5 }, fatigue: 4, injury: 0.2, group: 'all' },
  { id: 'block-wall', name: 'Block Wall', desc: 'Front-row footwork and hands over the net against live hitters.', targets: { block: 1, jump: 0.3 }, fatigue: 7, injury: 0.6, group: 'MB' },
  { id: 'dig-gauntlet', name: 'Dig Gauntlet', desc: 'Coaches hammer balls from a box. Stay low, stay alive.', targets: { pass: 0.8, speed: 0.4 }, fatigue: 8, injury: 0.6, group: 'all' },
  { id: 'transition-rush', name: 'Transition Rush', desc: 'Dig, transition, swing. Again. Faster.', targets: { attack: 0.7, speed: 0.5 }, fatigue: 9, injury: 0.8, group: 'all' },
  { id: 'setter-tempo', name: 'Setter Tempo', desc: 'Setters and middles live in the quick lane.', targets: { set: 1, attack: 0.3 }, fatigue: 5, injury: 0.3, group: 'S' },
  { id: 'jump-circuit', name: 'Jump Circuit', desc: 'Plyo boxes, bands and approach jumps. Legs on fire.', targets: { jump: 1, speed: 0.3 }, fatigue: 12, injury: 1.1, group: 'all' },
  { id: 'hitting-lines', name: 'Hitting Lines', desc: 'Line and cross shots into targets off a high ball.', targets: { attack: 1 }, fatigue: 6, injury: 0.5, group: 'OH' },
  { id: 'receive-grid', name: 'Serve Receive Grid', desc: 'Platforms to the target against tough float serves.', targets: { pass: 1 }, fatigue: 4, injury: 0.2, group: 'L' },
  { id: 'film-session', name: 'Film Session', desc: 'No sweat: break down the next opponent. Small gains everywhere, team bonds.', targets: { serve: 0.15, pass: 0.15, set: 0.15, attack: 0.15, block: 0.15 }, fatigue: -4, injury: 0, group: 'all', chemistry: 2, form: 0.08 },
];
export const DRILL_BY_ID = Object.fromEntries(DRILLS.map((d) => [d.id, d]));

export const INTENSITY = {
  rest: { label: 'Rest', growth: 0, fatigue: -14, injury: 0.3 },
  light: { label: 'Light', growth: 0.6, fatigue: -6, injury: 0.6 },
  normal: { label: 'Normal', growth: 1, fatigue: 0, injury: 1 },
  hard: { label: 'Hard', growth: 1.4, fatigue: 8, injury: 1.7 },
};

export const STAFF_ROLES = {
  assistant: { label: 'Assistant coach', desc: 'More drills per week and better training.' },
  trainer: { label: 'Athletic trainer', desc: 'Fewer injuries, faster recovery.' },
  scout: { label: 'Scout', desc: 'More scouting points, clearer reads on prospects.' },
};
export const STAFF_TIERS = [
  null,
  { label: 'Solid', salary: 60000, fee: 0 },
  { label: 'Sharp', salary: 140000, fee: 60000 },
  { label: 'Elite', salary: 260000, fee: 150000 },
];

// Player-role shop.
export const SHOP_ITEMS = [
  { id: 'trainer', name: 'Personal trainer', maxTier: 3, desc: 'One-on-one sessions: your weekly training gains go up.', price: [0, 40000, 90000, 160000], upkeep: true, effect: ['', '+15% training', '+30% training', '+45% training'] },
  { id: 'recovery', name: 'Recovery gear', maxTier: 2, desc: 'Cold tub, compression boots, sleep tracker. Faster energy recovery, fewer knocks.', price: [0, 25000, 70000], upkeep: false, effect: ['', '+20% recovery, -15% injury', '+40% recovery, -30% injury'] },
  { id: 'agent', name: 'Agent', maxTier: 3, desc: 'A better agent finds richer contracts and bigger sponsors (takes a % fee).', price: [0, 0, 60000, 150000], upkeep: false, effect: ['', 'Rookie agent, 3% fee', 'Pro agent: +10% offers, 6% fee', 'Super agent: +20% offers, more sponsors, 9% fee'] },
  { id: 'nutrition', name: 'Chef & nutrition plan', maxTier: 1, desc: 'Meals planned around your schedule: steadier form, more energy.', price: [0, 30000], upkeep: true, effect: ['', '+energy, steadier form'] },
];
export const AGENT_FEE = [0, 0.03, 0.06, 0.09];
export const AGENT_BOOST = [0, 0, 0.1, 0.2];

export const TRAITS = {
  clutch: { name: 'Clutch', desc: 'Plays bigger in playoffs and the final.' },
  iron: { name: 'Iron Body', desc: 'Rarely injured, recovers fast.' },
  general: { name: 'Floor General', desc: 'Setter who lifts the whole offense.' },
  hothead: { name: 'Hot Head', desc: 'Form swings wildly, good and bad.' },
  gymrat: { name: 'Gym Rat', desc: 'Gets more out of every practice.' },
  showtime: { name: 'Showtime', desc: 'Crowd favourite: reputation grows faster.' },
  leader: { name: 'Leader', desc: 'Team chemistry goes up with them around.' },
  icevein: { name: 'Ice Veins', desc: 'Serves land under pressure.' },
  bloomer: { name: 'Late Bloomer', desc: 'Keeps improving later than most.' },
};
export const TRAIT_IDS = Object.keys(TRAITS);

export const STAT_KEYS = ['matches', 'starts', 'kills', 'aces', 'blocks', 'digs', 'assists', 'errors', 'points'];
export const STAT_LABEL = { kills: 'kills', aces: 'aces', blocks: 'blocks', digs: 'digs', assists: 'assists', points: 'points', wins: 'team wins' };

// Story events. text uses {team} {rival} {mate} {coach} {brand} {city} placeholders.
// effects keys: morale, rep (reputation), trust (coach trust), energy, form, chem (team chemistry), board (coach),
// fans (fanbase), cash (money), teamMorale (coach), injuryRisk (one-off chance of a 1-2 week knock).
export const PLAYER_EVENTS = [
  { id: 'podcast', title: 'Podcast invite', text: 'The "{city} Side Out" podcast wants you on after a strong week. They love a hot take.',
    choices: [
      { id: 'humble', label: 'Go on, stay humble', fx: { rep: 3, morale: 3 } },
      { id: 'spicy', label: 'Go on, call out {rival}', fx: { rep: 6, trust: -4, morale: 2 }, risk: 'The locker room might not love it' },
      { id: 'skip', label: 'Skip it and rest', fx: { energy: 10 } },
    ] },
  { id: 'mate-slump', title: 'Teammate in a slump', text: '{mate} has shanked passes all week and looks rattled.',
    choices: [
      { id: 'reps', label: 'Stay late for extra reps together', fx: { energy: -10, trust: 4, chem: 3 } },
      { id: 'talk', label: 'Grab food and talk it out', fx: { morale: 2, chem: 2 } },
      { id: 'space', label: 'Give them space', fx: {} },
    ] },
  { id: 'party', title: 'Late night invite', text: 'A teammate is throwing a party the night before the next match.',
    choices: [
      { id: 'go', label: 'Go all out', fx: { morale: 6, energy: -18, form: -0.25 } },
      { id: 'early', label: 'Show up, leave early', fx: { morale: 3, energy: -5, chem: 2 } },
      { id: 'pass', label: 'Stay in and sleep', fx: { energy: 8, chem: -1 } },
    ] },
  { id: 'camp', title: 'College camp', text: 'Your old college coach asks you to speak at a youth camp at {college}.',
    choices: [
      { id: 'yes', label: 'Do it, sign everything', fx: { rep: 4, morale: 3, energy: -6 } },
      { id: 'video', label: 'Send a video message', fx: { rep: 1 } },
    ] },
  { id: 'shoes', title: 'Prototype shoes', text: 'A startup sends you a pair of untested prototype shoes and asks you to wear them in a match.',
    choices: [
      { id: 'wear', label: 'Wear them', fx: { rep: 2, cash: 8000, injuryRisk: 0.12 }, risk: 'Untested shoes, small injury risk' },
      { id: 'return', label: 'Politely send them back', fx: {} },
    ] },
  { id: 'coach-talk', title: 'Coach wants a word', text: '{coach} pulls you aside: "I need you to be louder on the court."',
    choices: [
      { id: 'lead', label: '"I will lead by example."', fx: { trust: 5, energy: -4 } },
      { id: 'push', label: '"Then give me more sets."', fx: { trust: -3, morale: 2, rep: 1 } },
    ] },
  { id: 'charity', title: 'Charity clinic', text: 'A local food bank is running a volleyball clinic fundraiser in {city}.',
    choices: [
      { id: 'host', label: 'Host it and donate $5K', fx: { rep: 5, morale: 4, cash: -5000 } },
      { id: 'appear', label: 'Make a quick appearance', fx: { rep: 2 } },
      { id: 'no', label: 'Too busy this week', fx: { rep: -1 } },
    ] },
  { id: 'trash-talk', title: '{rival} talks trash', text: 'A {rival} star says you are "all hype, no hops" in a post-game interview.',
    choices: [
      { id: 'clap', label: 'Clap back online', fx: { rep: 4, form: 0.15, trust: -2 } },
      { id: 'court', label: '"See you on the court."', fx: { rep: 2, form: 0.1 } },
      { id: 'ignore', label: 'Ignore it', fx: { morale: -1 } },
    ] },
  { id: 'film', title: 'Veteran film session', text: '{mate}, a veteran, offers to break down your film after practice.',
    choices: [
      { id: 'yes', label: 'Absolutely', fx: { form: 0.2, energy: -5, chem: 2 } },
      { id: 'no', label: 'Maybe next week', fx: {} },
    ] },
  { id: 'fan-art', title: 'Viral fan art', text: 'A fan draws you as a superhero spiking a meteor. It is everywhere.',
    choices: [
      { id: 'share', label: 'Share it and shout them out', fx: { rep: 4, morale: 3 } },
      { id: 'merch', label: 'Turn it into a T-shirt', fx: { rep: 2, cash: 12000 } },
    ] },
  { id: 'sore', title: 'Sore shoulder', text: 'Your hitting shoulder is barking after a long week.',
    choices: [
      { id: 'rest', label: 'Tell the trainer and rest', fx: { energy: 15, trust: -1 } },
      { id: 'through', label: 'Play through it', fx: { trust: 2, injuryRisk: 0.18 }, risk: 'Could turn into an injury' },
    ] },
  { id: 'position', title: 'New role?', text: '{coach} wonders if you could play more of a serve-and-defend role this week.',
    choices: [
      { id: 'team', label: '"Whatever helps the team."', fx: { trust: 6, morale: -2 } },
      { id: 'mine', label: '"I am best where I am."', fx: { trust: -3, morale: 1 } },
    ] },
];

export const COACH_EVENTS = [
  { id: 'star-touches', title: 'Star wants the ball', text: '{star} says they should get more sets in big moments.',
    choices: [
      { id: 'yes', label: 'Feed the star', fx: { teamMorale: -2, starMorale: 8 } },
      { id: 'system', label: 'Trust the system', fx: { teamMorale: 3, starMorale: -6 } },
    ] },
  { id: 'late', title: 'Late to practice', text: '{mate} showed up 40 minutes late to practice. Again.',
    choices: [
      { id: 'bench', label: 'Bench them for a set', fx: { chem: 3, mateMorale: -10 } },
      { id: 'fine', label: 'Quiet fine', fx: { chem: 1, mateMorale: -3 } },
      { id: 'let', label: 'Let it slide', fx: { chem: -3 } },
    ] },
  { id: 'budget-cut', title: 'Board wants savings', text: 'The board asks you to trim travel costs this month.',
    choices: [
      { id: 'bus', label: 'Bus trips instead of flights', fx: { cash: 60000, teamMorale: -3, board: 3 } },
      { id: 'refuse', label: 'Push back: players need rest', fx: { board: -4, teamMorale: 2 } },
    ] },
  { id: 'paper', title: 'Tough headline', text: 'The {city} Courier asks if your rotation is "stuck in the past".',
    choices: [
      { id: 'calm', label: 'Calm, measured answer', fx: { board: 1 } },
      { id: 'fire', label: 'Fire back at the press', fx: { teamMorale: 3, board: -2, fans: 2 } },
    ] },
  { id: 'fan-day', title: 'Fan day', text: 'Marketing wants an open practice for fans this weekend.',
    choices: [
      { id: 'yes', label: 'Open the doors', fx: { fans: 4, cash: 25000, fatigue: 4 } },
      { id: 'no', label: 'Closed practice, game prep', fx: { form: 0.1 } },
    ] },
  { id: 'captain', title: 'Captain asks for a light day', text: 'The captain says the legs are dead after a heavy week.',
    choices: [
      { id: 'yes', label: 'Light day', fx: { fatigue: -10, teamMorale: 3 } },
      { id: 'no', label: '"Champions train tired."', fx: { fatigue: 5, chem: -1, board: 1 } },
    ] },
  { id: 'rival-coach', title: '{rival} coach mouths off', text: 'The {rival} coach says your team "folds under pressure".',
    choices: [
      { id: 'pin', label: 'Pin the quote in the locker room', fx: { form: 0.15, teamMorale: 2 } },
      { id: 'shrug', label: 'Shrug it off publicly', fx: { board: 1 } },
    ] },
  { id: 'tech', title: 'New tech pitch', text: 'A tech company offers a jump-tracking system for $40K.',
    choices: [
      { id: 'buy', label: 'Buy it', fx: { cash: -40000, jumpBoost: 0.15 } },
      { id: 'no', label: 'Not in the budget', fx: {} },
    ] },
];

// Original first names for generated staff and extra flavour.
export const STAFF_FIRST = ['Ari', 'Bo', 'Cy', 'Dell', 'Eden', 'Fern', 'Gale', 'Hale', 'Indy', 'Jory', 'Kit', 'Lark', 'Mace', 'Nell', 'Oren', 'Pip', 'Remy', 'Sol', 'Tam', 'Vale'];
