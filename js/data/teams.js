// Spikeline Volleyball: team data, generators, validation and storage.
// Plain ES module, no DOM use at import time (safe to import in Node).
//
// Team definition shape: see INTERFACE.md. Every team and player here is invented.
// Optional extra team field: `tagline` (short string shown in menus).

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Fixed roster order: index -> position code. */
export const POSITION_SLOTS = ['S', 'OH', 'MB', 'OPP', 'OH', 'MB', 'L'];
/** Roster index -> sim role (matches state.players[].role). */
export const ROLE_SLOTS = ['S', 'OH1', 'MB1', 'OPP', 'OH2', 'MB2', 'L'];
export const POSITION_NAMES = {
  S: 'Setter', OH: 'Outside Hitter', MB: 'Middle Blocker', OPP: 'Opposite', L: 'Libero',
};

export const JERSEY_STYLES = ['solid', 'stripes', 'sash', 'split', 'chevron', 'hoops', 'side'];
export const JERSEY_STYLE_NAMES = {
  solid: 'Solid', stripes: 'Stripes', sash: 'Sash', split: 'Split',
  chevron: 'Chevron', hoops: 'Hoops', side: 'Side panels',
};

export const HAIR_STYLES = ['short', 'buzz', 'pony', 'bun', 'curly', 'long', 'bald', 'mohawk', 'braids'];
export const HAIR_STYLE_NAMES = {
  short: 'Short', buzz: 'Buzz', pony: 'Ponytail', bun: 'Bun', curly: 'Curly',
  long: 'Long', bald: 'Bald', mohawk: 'Mohawk', braids: 'Braids',
};
export const SLEEVES = ['tank', 'short', 'long'];

/** Skin tone index 0..5 (light to deep) -> drawing colour. */
export const SKIN_TONES = ['#f6d7c3', '#e8b896', '#d29a6e', '#a86e45', '#7a4b2c', '#4f2f1c'];

export const HAIR_COLORS = [
  '#1b1b1b', '#3b2418', '#6b4226', '#a0662b', '#d9b26f',
  '#b5492b', '#9a9a9a', '#f2f2f2', '#2e86de', '#d63384',
];

/** Kit colour palette offered in the team builder (~20 strong sporty colours). */
export const PALETTE = [
  '#0d1b2a', '#1d3557', '#4361ee', '#00b4d8', '#264653', '#2a9d8f',
  '#2b9348', '#80b918', '#ffd60a', '#ffb703', '#e9c46a', '#f77f00',
  '#d00000', '#9d0208', '#ef476f', '#b5179e', '#7209b7', '#8d5524',
  '#6c757d', '#adb5bd', '#ffffff', '#111111',
];

export const RATING_KEYS = ['serve', 'pass', 'set', 'attack', 'block', 'jump', 'speed'];
export const RATING_LABELS = {
  serve: 'Serve', pass: 'Pass', set: 'Set', attack: 'Attack', block: 'Block', jump: 'Jump', speed: 'Speed',
};
export const RATING_MIN = 1;
export const RATING_MAX = 10;
/** Points budget: a player's seven ratings may add up to at most this. */
export const MAX_PLAYER_POINTS = 52;
export const HEIGHT_MIN = 1.70;
export const HEIGHT_MAX = 2.10;
export const teamDivision = (value) => value === 'girls' ? 'girls' : 'boys';
export const heightBounds = (division) => division === 'girls' ? [1.55, 1.97] : [HEIGHT_MIN, HEIGHT_MAX];
const GIRLS_HEIGHT_OFFSET = 0.14;

export const STORAGE_KEY = 'spikeline.teams.v1';

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Seeded random generator (mulberry32). Returns a function like Math.random. */
export function makeRng(seed = 1) {
  let a = (seed >>> 0) || 1;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = (arr, rng) => arr[Math.floor(rng() * arr.length) % arr.length];
const randInt = (lo, hi, rng) => lo + Math.floor(rng() * (hi - lo + 1));

/** Normalise "#abc" / "#AABBCC" to "#aabbcc"; returns null when not a hex colour. */
export function normalizeHex(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  if (/^#[0-9a-f]{3}$/.test(s)) return '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
  return null;
}

/** Relative luminance (WCAG) of a hex colour. */
export function luminance(hex) {
  const h = normalizeHex(hex) || '#000000';
  const ch = [1, 3, 5].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

/** WCAG contrast ratio 1..21 between two hex colours. */
export function contrastRatio(a, b) {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/**
 * Pick a colour that reads on `bg`: `preferred` if its contrast is at least
 * `min`, else the best of `fallbacks`, else black or white.
 */
export function readableOn(bg, preferred, fallbacks = [], min = 2.2) {
  if (preferred && contrastRatio(bg, preferred) >= min) return preferred;
  let best = null, bestC = 0;
  for (const f of [...fallbacks, '#ffffff', '#111111']) {
    const c = contrastRatio(bg, f);
    if (c > bestC) { best = f; bestC = c; }
    if (c >= min && fallbacks.includes(f)) return f;
  }
  return best;
}

/** Deep copy of plain JSON data. */
export function cloneTeam(team) {
  return JSON.parse(JSON.stringify(team));
}

/** New unique-ish team id like "t_lq3k9f_x82a". */
export function newTeamId(rng = Math.random) {
  const r = Math.floor(rng() * 36 ** 4).toString(36).padStart(4, '0');
  return 't_' + Date.now().toString(36) + '_' + r;
}

export function isPresetId(id) {
  return PRESET_TEAMS.some((t) => t.id === id) || GIRLS_TEAMS.some((t) => t.id === id);
}

function ratingTotal(r) {
  return RATING_KEYS.reduce((s, k) => s + (r[k] || 0), 0);
}

// ---------------------------------------------------------------------------
// Preset teams (all invented)
// ---------------------------------------------------------------------------

// Compact builders so the data below stays readable.
// R = [serve, pass, set, attack, block, jump, speed]
function L(skin, hair, hairColor, height, headband, sleeves, kneepads) {
  return { skin, hair, hairColor, height, headband, sleeves, kneepads };
}
function P(name, num, pos, R, look) {
  const ratings = {};
  RATING_KEYS.forEach((k, i) => { ratings[k] = R[i]; });
  return { name, num, pos, look, ratings };
}

export const PRESET_TEAMS = [
  {
    id: 'p_harbor_hawks', name: 'Harbor Hawks', abbr: 'HAW', tagline: 'Balanced and steady',
    colors: { primary: '#1d3557', secondary: '#ffb703', accent: '#ffffff', number: '#ffffff', shorts: '#0d1b2a' },
    style: 'sash', liberoColor: '#ffffff',
    roster: [
      P('T. Lindqvist', 3, 'S', [6, 6, 9, 4, 5, 6, 7], L(0, 'short', '#d9b26f', 1.88, null, 'short', '#111111')),
      P('D. Rivera', 8, 'OH', [6, 7, 3, 8, 5, 7, 7], L(2, 'pony', '#3b2418', 1.91, '#ffb703', 'tank', '#ffffff')),
      P('K. Mensah', 12, 'MB', [5, 3, 3, 7, 9, 8, 6], L(5, 'buzz', '#1b1b1b', 2.04, null, 'short', '#111111')),
      P('A. Haddad', 10, 'OPP', [8, 4, 3, 9, 6, 8, 6], L(2, 'curly', '#1b1b1b', 1.98, null, 'short', '#1d3557')),
      P('J. Park', 5, 'OH', [6, 8, 3, 7, 5, 6, 8], L(1, 'bun', '#1b1b1b', 1.86, '#ffffff', 'tank', '#111111')),
      P('R. Kowalski', 14, 'MB', [5, 3, 2, 7, 8, 8, 5], L(0, 'short', '#6b4226', 2.02, null, 'long', '#111111')),
      P('S. Duarte', 1, 'L', [5, 9, 6, 2, 2, 4, 9], L(3, 'long', '#3b2418', 1.74, '#ffb703', 'short', '#ffb703')),
    ],
  },
  {
    id: 'p_ridge_rockets', name: 'Ridge Rockets', abbr: 'RDG', tagline: 'Big jump serves',
    colors: { primary: '#d00000', secondary: '#ffffff', accent: '#111111', number: '#ffffff', shorts: '#111111' },
    style: 'chevron', liberoColor: '#111111',
    roster: [
      P('E. Varga', 4, 'S', [8, 5, 9, 4, 4, 6, 6], L(1, 'bun', '#a0662b', 1.85, '#111111', 'short', '#111111')),
      P('L. Moreau', 9, 'OH', [9, 6, 3, 8, 4, 7, 6], L(0, 'long', '#d9b26f', 1.90, null, 'tank', '#d00000')),
      P('C. Adeyemi', 11, 'MB', [8, 3, 2, 7, 8, 8, 5], L(5, 'mohawk', '#1b1b1b', 2.05, null, 'short', '#111111')),
      P('N. Sorensen', 17, 'OPP', [10, 3, 2, 9, 6, 9, 5], L(0, 'buzz', '#f2f2f2', 2.00, null, 'short', '#111111')),
      P('P. Quintero', 6, 'OH', [9, 6, 3, 7, 4, 7, 7], L(2, 'pony', '#1b1b1b', 1.88, '#ffffff', 'tank', '#ffffff')),
      P('H. Ito', 15, 'MB', [8, 3, 2, 6, 8, 7, 6], L(1, 'short', '#1b1b1b', 2.01, null, 'short', '#111111')),
      P('B. Walsh', 2, 'L', [7, 9, 6, 2, 2, 4, 8], L(0, 'curly', '#b5492b', 1.76, '#d00000', 'long', '#d00000')),
    ],
  },
  {
    id: 'p_ember_falcons', name: 'Ember Falcons', abbr: 'EMB', tagline: 'Heavy hitters',
    colors: { primary: '#f77f00', secondary: '#111111', accent: '#ffd60a', number: '#111111', shorts: '#111111' },
    style: 'stripes', liberoColor: '#ffffff',
    roster: [
      P('R. Castellano', 7, 'S', [5, 5, 9, 5, 5, 7, 6], L(2, 'short', '#1b1b1b', 1.89, null, 'short', '#111111')),
      P('T. Osei', 13, 'OH', [6, 5, 3, 10, 5, 9, 6], L(5, 'braids', '#1b1b1b', 1.95, '#ffd60a', 'tank', '#111111')),
      P('G. Lund', 20, 'MB', [5, 2, 2, 9, 8, 9, 5], L(0, 'bald', '#1b1b1b', 2.07, null, 'short', '#f77f00')),
      P('V. Petrov', 18, 'OPP', [7, 3, 2, 10, 7, 10, 5], L(0, 'mohawk', '#3b2418', 2.01, null, 'tank', '#111111')),
      P('A. Ibarra', 4, 'OH', [6, 6, 3, 9, 5, 8, 6], L(2, 'pony', '#6b4226', 1.90, '#111111', 'short', '#f77f00')),
      P('F. Nwosu', 22, 'MB', [5, 2, 2, 8, 8, 9, 5], L(4, 'buzz', '#1b1b1b', 2.06, null, 'short', '#111111')),
      P('M. Tran', 3, 'L', [5, 8, 6, 2, 2, 4, 9], L(1, 'bun', '#1b1b1b', 1.72, '#f77f00', 'short', '#ffffff')),
    ],
  },
  {
    id: 'p_tidal_owls', name: 'Tidal Owls', abbr: 'TID', tagline: 'Nothing hits the floor',
    colors: { primary: '#2a9d8f', secondary: '#ffffff', accent: '#264653', number: '#ffffff', shorts: '#264653' },
    style: 'hoops', liberoColor: '#ffd60a',
    roster: [
      P('Y. Nakashima', 2, 'S', [5, 8, 9, 3, 4, 5, 9], L(1, 'short', '#1b1b1b', 1.83, null, 'short', '#264653')),
      P('I. Fontaine', 10, 'OH', [5, 9, 3, 7, 4, 6, 9], L(0, 'long', '#b5492b', 1.87, '#264653', 'long', '#ffffff')),
      P('D. Okoro', 16, 'MB', [4, 5, 3, 6, 7, 7, 8], L(4, 'curly', '#1b1b1b', 1.98, null, 'short', '#264653')),
      P('S. Bakker', 9, 'OPP', [6, 6, 3, 8, 5, 7, 8], L(0, 'short', '#d9b26f', 1.94, null, 'tank', '#264653')),
      P('W. Jaramillo', 11, 'OH', [5, 9, 3, 6, 4, 6, 9], L(3, 'pony', '#3b2418', 1.85, '#ffffff', 'short', '#ffffff')),
      P('O. Rahman', 19, 'MB', [4, 5, 3, 6, 7, 7, 7], L(3, 'buzz', '#1b1b1b', 1.99, null, 'short', '#264653')),
      P('C. Pham', 5, 'L', [5, 10, 7, 3, 2, 5, 10], L(1, 'bun', '#2e86de', 1.71, '#2a9d8f', 'long', '#2a9d8f')),
    ],
  },
  {
    id: 'p_granite_bears', name: 'Granite Bears', abbr: 'GRN', tagline: 'The wall at the net',
    colors: { primary: '#6c757d', secondary: '#2b9348', accent: '#0d1b2a', number: '#ffffff', shorts: '#0d1b2a' },
    style: 'solid', liberoColor: '#ffb703',
    roster: [
      P('L. Halvorsen', 6, 'S', [5, 5, 9, 4, 7, 6, 5], L(0, 'bun', '#d9b26f', 1.92, null, 'short', '#0d1b2a')),
      P('K. Dlamini', 4, 'OH', [5, 6, 3, 7, 8, 8, 5], L(5, 'short', '#1b1b1b', 1.97, '#2b9348', 'short', '#0d1b2a')),
      P('B. Whitlock', 1, 'MB', [5, 2, 2, 7, 10, 8, 4], L(0, 'short', '#b5492b', 2.09, null, 'long', '#0d1b2a')),
      P('E. Zielinski', 15, 'OPP', [7, 3, 2, 8, 9, 8, 4], L(0, 'buzz', '#6b4226', 2.03, null, 'short', '#2b9348')),
      P('H. Moretti', 8, 'OH', [5, 7, 3, 7, 7, 7, 5], L(1, 'long', '#3b2418', 1.94, null, 'tank', '#0d1b2a')),
      P('T. Eze', 21, 'MB', [4, 2, 2, 7, 10, 9, 4], L(4, 'bald', '#1b1b1b', 2.08, '#2b9348', 'short', '#0d1b2a')),
      P('R. Valdez', 12, 'L', [4, 9, 6, 2, 2, 4, 9], L(2, 'curly', '#3b2418', 1.78, null, 'short', '#ffb703')),
    ],
  },
  {
    id: 'p_solstice_foxes', name: 'Solstice Foxes', abbr: 'SOL', tagline: 'Fast tempo, fast feet',
    colors: { primary: '#7209b7', secondary: '#ffd60a', accent: '#0d1b2a', number: '#ffffff', shorts: '#7209b7' },
    style: 'split', liberoColor: '#00b4d8',
    roster: [
      P('N. Esposito', 11, 'S', [5, 6, 10, 4, 4, 6, 9], L(1, 'pony', '#1b1b1b', 1.82, '#ffd60a', 'tank', '#7209b7')),
      P('J. Kahale', 7, 'OH', [6, 6, 3, 8, 4, 8, 9], L(3, 'curly', '#1b1b1b', 1.90, null, 'short', '#ffffff')),
      P('M. Iwata', 3, 'MB', [5, 3, 3, 8, 7, 8, 8], L(1, 'mohawk', '#d63384', 1.97, null, 'tank', '#7209b7')),
      P('Z. Farouk', 14, 'OPP', [7, 4, 3, 8, 6, 8, 8], L(3, 'short', '#1b1b1b', 1.95, '#ffffff', 'short', '#7209b7')),
      P('C. Larkin', 9, 'OH', [6, 7, 3, 7, 4, 7, 9], L(0, 'braids', '#d9b26f', 1.86, null, 'tank', '#ffd60a')),
      P('D. Ueda', 13, 'MB', [5, 3, 3, 7, 7, 8, 8], L(1, 'buzz', '#1b1b1b', 1.99, null, 'short', '#7209b7')),
      P('F. Gallo', 6, 'L', [5, 9, 7, 2, 2, 5, 10], L(2, 'short', '#6b4226', 1.73, '#7209b7', 'short', '#00b4d8')),
    ],
  },
  {
    id: 'p_prairie_comets', name: 'Prairie Comets', abbr: 'PRC', tagline: 'Sky-high jumpers',
    colors: { primary: '#00b4d8', secondary: '#ffffff', accent: '#1d3557', number: '#1d3557', shorts: '#ffffff' },
    style: 'side', liberoColor: '#1d3557',
    roster: [
      P('O. Lindgren', 10, 'S', [5, 5, 9, 5, 5, 8, 6], L(0, 'long', '#f2f2f2', 1.87, '#1d3557', 'short', '#1d3557')),
      P('Q. Mendes', 2, 'OH', [6, 6, 3, 8, 5, 10, 6], L(2, 'curly', '#3b2418', 1.92, null, 'tank', '#ffffff')),
      P('U. Abara', 18, 'MB', [5, 2, 2, 8, 8, 10, 5], L(5, 'braids', '#1b1b1b', 2.02, '#00b4d8', 'short', '#1d3557')),
      P('G. Takahashi', 1, 'OPP', [7, 3, 2, 9, 6, 10, 5], L(1, 'short', '#2e86de', 1.96, null, 'tank', '#1d3557')),
      P('E. Brandt', 12, 'OH', [6, 7, 3, 7, 5, 9, 6], L(0, 'pony', '#a0662b', 1.89, '#ffffff', 'short', '#ffffff')),
      P('V. Kaur', 20, 'MB', [5, 2, 2, 7, 8, 10, 5], L(3, 'bun', '#1b1b1b', 2.00, '#1d3557', 'long', '#1d3557')),
      P('P. Yoon', 8, 'L', [5, 9, 6, 2, 2, 5, 9], L(1, 'buzz', '#1b1b1b', 1.75, null, 'short', '#00b4d8')),
    ],
  },
  {
    id: 'p_canyon_coyotes', name: 'Canyon Coyotes', abbr: 'CAN', tagline: 'Smart shots, tricky tips',
    colors: { primary: '#9d0208', secondary: '#e9c46a', accent: '#111111', number: '#e9c46a', shorts: '#111111' },
    style: 'stripes', liberoColor: '#ffffff',
    roster: [
      P('I. Juarez', 9, 'S', [6, 6, 10, 5, 4, 6, 7], L(2, 'short', '#1b1b1b', 1.86, null, 'long', '#111111')),
      P('S. Banerjee', 3, 'OH', [6, 7, 4, 8, 5, 7, 6], L(3, 'long', '#1b1b1b', 1.89, '#e9c46a', 'short', '#9d0208')),
      P('L. Diallo', 16, 'MB', [6, 3, 3, 8, 8, 7, 6], L(5, 'short', '#1b1b1b', 2.01, null, 'short', '#111111')),
      P('W. Greco', 11, 'OPP', [8, 4, 4, 9, 6, 7, 6], L(1, 'curly', '#6b4226', 1.97, null, 'tank', '#111111')),
      P('Y. Arslan', 7, 'OH', [6, 8, 4, 7, 5, 6, 7], L(2, 'bun', '#3b2418', 1.88, '#111111', 'short', '#e9c46a')),
      P('K. Obi', 10, 'MB', [5, 3, 3, 7, 8, 7, 6], L(4, 'mohawk', '#1b1b1b', 2.03, null, 'short', '#111111')),
      P('N. Ortega', 1, 'L', [6, 9, 7, 3, 2, 4, 9], L(2, 'pony', '#1b1b1b', 1.77, '#9d0208', 'long', '#9d0208')),
    ],
  },
].map((t) => ({ ...t, division: 'boys' }));

export const GIRLS_TEAMS = [
  ['raptors', 'Summit Raptors', 'RAP', ['Maya Chen', 'Ada Okafor', 'Lena Morales', 'Jade Brooks', 'Aiko Tanaka', 'Farah Malik', 'Bea Santos']],
  ['comets', 'Metro Comets', 'COM', ['Camila Reyes', 'Sofia Park', 'Tess Morgan', 'Amara Bello', 'Priya Shah', 'Hana Kim', 'Rhea Patel']],
  ['sting', 'Desert Sting', 'STG', ['Nadia Ali', 'Greta Bauer', 'Elena Silva', 'Zuri Cole', 'Vera Novak', 'Noor Haddad', 'Ines Costa']],
  ['breakers', 'Pacific Breakers', 'BRK', ['Leila Hassan', 'Yara Cruz', 'Uma Rao', 'Mika Ito', 'Sami Nguyen', 'Quinn Hill', 'Nia Davis']],
].map(([id, name, abbr, names], i) => ({
  ...cloneTeam(PRESET_TEAMS[i + 4]),
  id: 'p_g_' + id, name, abbr, division: 'girls',
  roster: PRESET_TEAMS[i + 4].roster.map((p, j) => ({
    ...cloneTeam(p), name: names[j], look: { ...p.look, height: Math.round((p.look.height - GIRLS_HEIGHT_OFFSET) * 100) / 100 },
  })),
}));

export function changeTeamDivision(team, division) {
  const next = teamDivision(division);
  if (next === teamDivision(team.division)) return team;
  const offset = next === 'girls' ? -GIRLS_HEIGHT_OFFSET : GIRLS_HEIGHT_OFFSET;
  const roster = team.roster.map((p) => ({ ...p, look: { ...p.look, height: p.look.height + offset } }));
  return validateTeam({ ...team, division: next, roster });
}

// ---------------------------------------------------------------------------
// Name pools and random generators
// ---------------------------------------------------------------------------

export const FIRST_NAMES = [
  'Ada', 'Amara', 'Andre', 'Aiko', 'Bea', 'Bruno', 'Camila', 'Chidi', 'Dara', 'Dmitri',
  'Elena', 'Emeka', 'Farah', 'Felix', 'Greta', 'Hana', 'Hugo', 'Ines', 'Ivan', 'Jade',
  'Jonas', 'Kai', 'Kofi', 'Lena', 'Luca', 'Maya', 'Mateo', 'Nadia', 'Nico', 'Noor',
  'Omar', 'Olu', 'Paz', 'Priya', 'Quinn', 'Rafa', 'Rhea', 'Sami', 'Sofia', 'Tariq',
  'Tess', 'Uma', 'Vera', 'Wes', 'Xena', 'Yara', 'Yusuf', 'Zane', 'Zuri', 'Leila',
];

export const LAST_NAMES = [
  'Abara', 'Acosta', 'Arslan', 'Bakker', 'Banerjee', 'Bergstrom', 'Brandt', 'Castellano', 'Costa', 'Cruz',
  'Demir', 'Diallo', 'Duarte', 'Ellison', 'Esposito', 'Eze', 'Falk', 'Farouk', 'Fontaine', 'Gallo',
  'Greco', 'Gutierrez', 'Haddad', 'Halvorsen', 'Huang', 'Ibarra', 'Ikeda', 'Iwata', 'Jaramillo', 'Jensen',
  'Kahale', 'Kaur', 'Kovac', 'Kowalski', 'Larkin', 'Lindgren', 'Lund', 'Mendes', 'Mensah', 'Moreau',
  'Moretti', 'Mwangi', 'Nakashima', 'Nguyen', 'Novak', 'Nwosu', 'Obi', 'Okoro', 'Ortega', 'Osei',
  'Patel', 'Pereira', 'Petrov', 'Pham', 'Quintero', 'Rahman', 'Ramos', 'Reyes', 'Rivera', 'Santos',
  'Sato', 'Sorensen', 'Takahashi', 'Torres', 'Tran', 'Ueda', 'Ulloa', 'Valdez', 'Varga', 'Vogel',
  'Walsh', 'Webb', 'Whitlock', 'Yamada', 'Yilmaz', 'Yoon', 'Zamora', 'Zhou', 'Zielinski', 'Okafor',
];

const TEAM_PLACES = [
  'Bayside', 'Cedar', 'Copper', 'Driftwood', 'Frost', 'Highland', 'Iron', 'Juniper', 'Lakeshore', 'Maple',
  'Meadow', 'Orchard', 'Pinecrest', 'Quarry', 'Redwood', 'Sandbar', 'Summit', 'Thunder', 'Valley', 'Willow',
  'Lantern', 'Coral', 'Mesa', 'Aurora', 'Saltmarsh', 'Stormy', 'Bluff', 'Glacier', 'Harvest', 'Riverbend',
];
const TEAM_MASCOTS = [
  'Herons', 'Hornets', 'Stingrays', 'Mustangs', 'Lynx', 'Ravens', 'Cyclones', 'Otters', 'Badgers', 'Kestrels',
  'Pumas', 'Gulls', 'Bison', 'Vipers', 'Marlins', 'Jackrabbits', 'Breakers', 'Sparks', 'Wildcats', 'Moose',
];
const TAGLINES = [
  'Never quit on a ball', 'Serve tough, play loud', 'All gas, no brakes', 'Block party every night',
  'Dig deep', 'Quick sets, quick hands', 'Built from the back row', 'Hit it where they are not',
];

// Position templates: [serve, pass, set, attack, block, jump, speed]
const POS_BASE = {
  S: [6, 6, 9, 4, 5, 6, 7],
  OH: [6, 7, 3, 8, 5, 7, 7],
  MB: [5, 3, 3, 7, 9, 8, 6],
  OPP: [8, 4, 3, 9, 6, 8, 6],
  L: [5, 9, 6, 2, 2, 4, 9],
};
// Ratings that define a position: random tweaks never lower these much.
const POS_KEY = {
  S: ['set'], OH: ['attack', 'pass'], MB: ['block', 'attack'], OPP: ['attack', 'serve'], L: ['pass', 'speed'],
};
const POS_HEIGHT = { S: [1.80, 1.94], OH: [1.84, 1.98], MB: [1.96, 2.09], OPP: [1.92, 2.04], L: [1.70, 1.82] };
const KNEEPAD_COLORS = ['#111111', '#ffffff', '#1d3557', '#6c757d', '#d00000', '#00b4d8'];

/** Display name like "J. Rivera". */
export function randomName(rng = Math.random) {
  return pick(FIRST_NAMES, rng)[0] + '. ' + pick(LAST_NAMES, rng);
}

/**
 * Random player for a position code ("S"|"OH"|"MB"|"OPP"|"L").
 * Ratings follow the position template with random tweaks; total 38..50.
 */
export function randomPlayer(pos = 'OH', rng = Math.random, division) {
  if (!POS_BASE[pos]) pos = 'OH';
  const ratings = {};
  RATING_KEYS.forEach((k, i) => {
    const key = POS_KEY[pos].includes(k);
    const delta = key ? randInt(-1, 1, rng) : randInt(-2, 2, rng);
    ratings[k] = clamp(POS_BASE[pos][i] + delta, RATING_MIN, RATING_MAX);
  });
  if (pos === 'L') { ratings.attack = Math.min(ratings.attack, 3); ratings.block = 2; }
  // Nudge the total into 38..50 by changing non-key ratings.
  const target = randInt(38, 50, rng);
  const flexible = RATING_KEYS.filter((k) => !POS_KEY[pos].includes(k) && !(pos === 'L' && (k === 'attack' || k === 'block')));
  let guard = 200;
  while (ratingTotal(ratings) > target && guard-- > 0) {
    const k = pick(flexible, rng);
    if (ratings[k] > RATING_MIN) ratings[k]--;
  }
  while (ratingTotal(ratings) < target && guard-- > 0) {
    const k = pick(flexible, rng);
    if (ratings[k] < 8) ratings[k]++;
  }
  const [hLo, hHi] = POS_HEIGHT[pos];
  const height = Math.round((hLo + rng() * (hHi - hLo) - (division === 'girls' ? GIRLS_HEIGHT_OFFSET : 0)) * 100) / 100;
  const hairColor = rng() < 0.08 ? pick(HAIR_COLORS.slice(8), rng) : pick(HAIR_COLORS.slice(0, 8), rng);
  const look = {
    skin: randInt(0, 5, rng),
    hair: pick(HAIR_STYLES, rng),
    hairColor,
    height,
    headband: rng() < 0.3 ? pick(PALETTE, rng) : null,
    sleeves: rng() < 0.45 ? 'short' : (rng() < 0.6 ? 'tank' : 'long'),
    kneepads: pick(KNEEPAD_COLORS, rng),
  };
  return { name: randomName(rng), num: randInt(1, 99, rng), pos, look, ratings };
}

/** Random full team (colours, style, 7-player roster with unique numbers). */
export function randomTeam(rng = Math.random) {
  const place = pick(TEAM_PLACES, rng);
  const name = place + ' ' + pick(TEAM_MASCOTS, rng);
  const primary = pick(PALETTE, rng);
  const contrasting = PALETTE.filter((c) => contrastRatio(c, primary) >= 2.5);
  const secondary = pick(contrasting, rng);
  const accent = pick(PALETTE.filter((c) => c !== primary), rng);
  const number = readableOn(primary, secondary, [accent]);
  const shorts = pick([primary, secondary, '#111111', '#0d1b2a'], rng);
  const liberoColor = pick(PALETTE.filter((c) => contrastRatio(c, primary) >= 3 && c !== secondary), rng) || secondary;
  const used = new Set();
  const roster = POSITION_SLOTS.map((pos) => {
    const p = randomPlayer(pos, rng);
    while (used.has(p.num)) p.num = randInt(1, 99, rng);
    used.add(p.num);
    return p;
  });
  return validateTeam({
    id: newTeamId(rng),
    name,
    abbr: place.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase(),
    tagline: pick(TAGLINES, rng),
    colors: { primary, secondary, accent, number, shorts },
    style: pick(JERSEY_STYLES, rng),
    liberoColor,
    roster,
  });
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

const DEFAULT_COLORS = { primary: '#1d3557', secondary: '#ffb703', accent: '#ffffff', number: '#ffffff', shorts: '#0d1b2a' };

function cleanText(v, max, fallback) {
  if (typeof v !== 'string') return fallback;
  // Drop control characters and angle brackets, collapse whitespace.
  const s = v.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max).trim();
  return s || fallback;
}

/** Clamp ratings to 1..10 integers and enforce the points budget. Returns a new object. */
export function fixRatings(r) {
  const out = {};
  for (const k of RATING_KEYS) {
    const n = Math.round(Number(r && r[k]));
    out[k] = Number.isFinite(n) ? clamp(n, RATING_MIN, RATING_MAX) : 5;
  }
  // Over budget: take points off the highest rating first (deterministic).
  let guard = 100;
  while (ratingTotal(out) > MAX_PLAYER_POINTS && guard-- > 0) {
    let top = RATING_KEYS[0];
    for (const k of RATING_KEYS) if (out[k] > out[top]) top = k;
    out[top]--;
  }
  return out;
}

function fixLook(l, pos, division) {
  l = l && typeof l === 'object' ? l : {};
  const skin = Math.round(Number(l.skin));
  const h = Number(l.height);
  const [hLo, hHi] = POS_HEIGHT[pos] || [1.85, 1.95];
  const [min, max] = heightBounds(division);
  const fallback = (hLo + hHi) / 2 - (division === 'girls' ? GIRLS_HEIGHT_OFFSET : 0);
  return {
    skin: Number.isFinite(skin) ? clamp(skin, 0, 5) : 2,
    hair: HAIR_STYLES.includes(l.hair) ? l.hair : 'short',
    hairColor: normalizeHex(l.hairColor) || '#1b1b1b',
    height: Math.round(clamp(Number.isFinite(h) ? h : fallback, min, max) * 100) / 100,
    headband: normalizeHex(l.headband),
    sleeves: SLEEVES.includes(l.sleeves) ? l.sleeves : 'short',
    kneepads: normalizeHex(l.kneepads) || '#111111',
  };
}

/**
 * Return a fixed deep copy of a team definition: fills missing fields with
 * defaults, clamps ratings and look values, forces 7 players in slot order,
 * makes numbers unique 1..99 and the abbreviation 2-4 capitals.
 * Never throws; any input gives a usable team.
 */
export function validateTeam(t) {
  t = t && typeof t === 'object' ? t : {};
  const division = teamDivision(t.division);
  const name = cleanText(t.name, 24, 'My Team');
  let abbr = typeof t.abbr === 'string' ? t.abbr.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4) : '';
  if (abbr.length < 2) abbr = name.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
  if (abbr.length < 2) abbr = 'TM';

  const c = t.colors && typeof t.colors === 'object' ? t.colors : {};
  const colors = {};
  for (const k of Object.keys(DEFAULT_COLORS)) colors[k] = normalizeHex(c[k]) || DEFAULT_COLORS[k];

  const srcRoster = Array.isArray(t.roster) ? t.roster : [];
  const roster = POSITION_SLOTS.map((pos, i) => {
    let p = srcRoster[i];
    if (!p || typeof p !== 'object') p = randomPlayer(pos, makeRng(1000 + i * 17), division);
    const n = Math.round(Number(p.num));
    return {
      name: cleanText(p.name, 18, 'Player ' + (i + 1)),
      num: Number.isFinite(n) && n >= 1 && n <= 99 ? n : 0,
      pos,
      look: fixLook(p.look, pos, division),
      ratings: fixRatings(p.ratings),
    };
  });
  // Unique numbers: keep the first holder, give the rest the lowest free number.
  const used = new Set();
  const needs = [];
  for (const p of roster) {
    if (p.num && !used.has(p.num)) used.add(p.num);
    else needs.push(p);
  }
  let next = 1;
  for (const p of needs) {
    while (used.has(next)) next++;
    p.num = next;
    used.add(next);
  }

  const out = {
    id: typeof t.id === 'string' && /^[A-Za-z0-9_-]{1,48}$/.test(t.id) ? t.id : newTeamId(),
    name,
    abbr,
    division,
  };
  const tagline = cleanText(t.tagline, 40, '');
  if (tagline) out.tagline = tagline;
  out.colors = colors;
  out.style = JERSEY_STYLES.includes(t.style) ? t.style : 'solid';
  out.liberoColor = normalizeHex(t.liberoColor) || readableOn(colors.primary, '#ffffff', [colors.secondary], 3);
  out.roster = roster;
  return out;
}

// ---------------------------------------------------------------------------
// Overall ratings
// ---------------------------------------------------------------------------

// How much each rating matters for a position's overall.
const OVR_WEIGHTS = {
  S: { serve: 1, pass: 1.5, set: 4, attack: 0.5, block: 1, jump: 1, speed: 1.5 },
  OH: { serve: 1.5, pass: 2.5, set: 0.5, attack: 3, block: 1, jump: 1.5, speed: 1 },
  MB: { serve: 0.8, pass: 0.3, set: 0.3, attack: 2.5, block: 3.5, jump: 2, speed: 1 },
  OPP: { serve: 2, pass: 0.5, set: 0.3, attack: 3.5, block: 2, jump: 1.5, speed: 0.8 },
  L: { serve: 0.5, pass: 4.5, set: 1.5, attack: 0, block: 0, jump: 0.3, speed: 2.5 },
};

/** Player overall 1..99, weighted by what matters for the player's position. */
export function playerOverall(p) {
  const w = OVR_WEIGHTS[p && p.pos] || OVR_WEIGHTS.OH;
  const r = (p && p.ratings) || {};
  let sum = 0, wsum = 0;
  for (const k of RATING_KEYS) {
    sum += w[k] * clamp(Number(r[k]) || 0, 0, RATING_MAX);
    wsum += w[k];
  }
  return clamp(Math.round((sum / wsum) * 10), 1, 99);
}

/** Team overall 1..99: the six starters count fully, the libero a bit less. */
export function teamOverall(team) {
  const roster = (team && team.roster) || [];
  if (!roster.length) return 1;
  let sum = 0, wsum = 0;
  roster.forEach((p) => {
    const w = p.pos === 'L' ? 0.7 : 1;
    sum += playerOverall(p) * w;
    wsum += w;
  });
  return clamp(Math.round(sum / wsum), 1, 99);
}

// ---------------------------------------------------------------------------
// Storage (localStorage with in-memory fallback)
// ---------------------------------------------------------------------------

let memoryTeams = null;     // always the latest known list of custom teams
let storageBroken = false;  // set when a write fails, after which memory wins

function getStorage() {
  if (storageBroken) return null;
  try {
    const s = globalThis.localStorage;
    if (!s || typeof s.getItem !== 'function') return null;
    return s;
  } catch {
    return null; // sandboxed iframes can throw on access
  }
}

function readStored() {
  const s = getStorage();
  if (s) {
    try {
      const raw = s.getItem(STORAGE_KEY);
      if (raw) {
        const data = JSON.parse(raw);
        const list = Array.isArray(data) ? data : (data && Array.isArray(data.teams) ? data.teams : []);
        memoryTeams = list.map(validateTeam);
        return memoryTeams;
      }
    } catch { /* fall through to memory */ }
  }
  if (!memoryTeams) memoryTeams = [];
  return memoryTeams;
}

function writeStored(list) {
  memoryTeams = list;
  const s = getStorage();
  if (!s) return false;
  try {
    s.setItem(STORAGE_KEY, JSON.stringify({ version: 1, teams: list }));
    return true;
  } catch {
    storageBroken = true;
    return false;
  }
}

/** The user's own teams (validated copies). */
export function loadCustomTeams() {
  return readStored().map(cloneTeam);
}

/**
 * Save (insert or replace by id) a custom team. A preset id or missing id gets
 * a fresh id. Returns the saved, validated copy.
 */
export function saveCustomTeam(team) {
  const t = validateTeam(team);
  if (isPresetId(t.id)) t.id = newTeamId();
  const list = readStored().slice();
  const i = list.findIndex((x) => x.id === t.id);
  if (i >= 0) list[i] = t; else list.push(t);
  writeStored(list);
  return cloneTeam(t);
}

/** Delete a custom team by id. Returns true if something was removed. Presets can't be deleted. */
export function deleteCustomTeam(id) {
  const list = readStored();
  const next = list.filter((x) => x.id !== id);
  if (next.length === list.length) return false;
  writeStored(next);
  return true;
}

/** Presets first, then the user's own teams (all copies, safe to modify). */
export function allTeams(division) {
  const list = [...PRESET_TEAMS, ...GIRLS_TEAMS].map(cloneTeam).concat(loadCustomTeams());
  return division ? list.filter((t) => t.division === division) : list;
}

/** Find any team (preset or custom) by id; returns a copy or null. */
export function getTeam(id) {
  return allTeams().find((t) => t.id === id) || null;
}

/** True when team data is kept only in memory (no working localStorage). */
export function storageIsMemoryOnly() {
  return !getStorage();
}
