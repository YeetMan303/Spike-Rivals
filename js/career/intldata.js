// Spikeline career: international play data (nations, flags, kits, event names). Pure data, DOM-free.
//
// EVENT NAMES live in ONE place: INTL_EVENTS below. Change `name` / `short` there and every screen, news line,
// award and Hall of Fame entry follows. (Never use a protected games name or mark here: this game is public.)
//   games: the big multi-nation games, every 4 seasons (seasons 4, 8, 12, ...): 16 nations, 4 pools of 4,
//          quarter-finals, semi-finals, bronze match and gold-medal match.
//   crown: the smaller world championship in the other even seasons (2, 6, 10, ...): 8 nations, 2 pools of 4,
//          semi-finals, bronze and final.
export const INTL_EVENTS = {
  games: { kind: 'games', name: 'Global Summit Games', short: 'Summit Games', every: 4, nations: 16, venueName: 'Summit Arena',
    medalVenueName: 'Sunset Coliseum', blurb: 'Sixteen nations, one podium. The biggest stage in the sport.' },
  beach: { kind: 'beach', name: 'Global Summit Games Beach', short: 'Summit Beach', every: 4, nations: 0, venueName: 'Summit Sands',
    medalVenueName: 'Summit Sands', blurb: 'The beach tournament of the big games: the top 10 pairs of the world ranking qualify their countries.' },
  crown: { kind: 'crown', name: 'World Crown', short: 'World Crown', every: 2, nations: 8, venueName: 'Crown Hall',
    medalVenueName: 'Crown Hall', blurb: 'The eight best national teams play for the world title.' },
};
/** The sand career's phase while its beach event runs (js/career/intlsand.js). */
export const SAND_INTL_PHASE = 'summit-beach';
/** Top N of the World Ranking at the cut earn a national-team call-up. */
export const CUT_SIZE = 10;
export const SQUAD_SIZE = 12;
export const SQUAD_SHAPE = { S: 2, OH: 4, MB: 3, OPP: 2, L: 1 };

/** Which event (if any) is played in the offseason of this season. */
export function eventKindFor(season) {
  if (!Number.isFinite(season) || season < 1) return null;
  if (season % INTL_EVENTS.games.every === 0) return 'games';
  if (season % INTL_EVENTS.crown.every === 0) return 'crown';
  return null;
}

export const MEDALS = ['gold', 'silver', 'bronze'];
export const MEDAL_LABEL = { gold: 'Gold', silver: 'Silver', bronze: 'Bronze' };
export const MEDAL_ICON = { gold: '🥇', silver: '🥈', bronze: '🥉' };
/** Award name stored on a player for a medal (also the Hall of Fame key). */
export const medalAward = (kind, medal) => `${INTL_EVENTS[kind]?.short || 'International'} ${MEDAL_LABEL[medal] || medal}`;
export const mvpAward = (kind) => `${INTL_EVENTS[kind]?.short || 'International'} MVP`;
/** Hall of Fame points per international award (merged into hof.js AWARD_PTS). */
export const MEDAL_AWARD_PTS = {
  [medalAward('games', 'gold')]: 14, [medalAward('games', 'silver')]: 9, [medalAward('games', 'bronze')]: 6, [mvpAward('games')]: 6,
  [medalAward('beach', 'gold')]: 14, [medalAward('beach', 'silver')]: 9, [medalAward('beach', 'bronze')]: 6,
  [medalAward('crown', 'gold')]: 8, [medalAward('crown', 'silver')]: 5, [medalAward('crown', 'bronze')]: 3, [mvpAward('crown')]: 4,
};

// Nations. flag: simplified flag for CSS/SVG drawing { type, colors } (type: 'h' horizontal bands, 'v' vertical bands,
// 'disc' field + centre disc, 'crescent' field + crescent and star, 'canton' stripes + corner block, 'diamond', 'star' field + corner star).
// kit: indices into flag.colors for [primary, secondary, accent]; style: a js/data/teams.js JERSEY_STYLES value.
// tier 0..1 = strength of the home-based federation pool that fills squads; weight = share of league players.
export const NATIONS = [
  { code: 'BRA', name: 'Brazil', flag: '🇧🇷', f: { type: 'diamond', colors: ['#009C3B', '#FFDF00', '#002776'] }, kit: [1, 0, 2], style: 'side', tier: 0.95, weight: 10 },
  { code: 'USA', name: 'United States', flag: '🇺🇸', f: { type: 'canton', colors: ['#B22234', '#FFFFFF', '#3C3B6E'] }, kit: [2, 1, 0], style: 'stripes', tier: 0.9, weight: 10 },
  { code: 'ITA', name: 'Italy', flag: '🇮🇹', f: { type: 'v', colors: ['#009246', '#FFFFFF', '#CE2B37'] }, kit: [0, 1, 2], style: 'split', tier: 0.9, weight: 9 },
  { code: 'POL', name: 'Poland', flag: '🇵🇱', f: { type: 'h', colors: ['#FFFFFF', '#DC143C'] }, kit: [0, 1, 1], style: 'sash', tier: 0.92, weight: 9 },
  { code: 'JPN', name: 'Japan', flag: '🇯🇵', f: { type: 'disc', colors: ['#FFFFFF', '#BC002D'] }, kit: [1, 0, 0], style: 'chevron', tier: 0.78, weight: 7 },
  { code: 'FRA', name: 'France', flag: '🇫🇷', f: { type: 'v', colors: ['#0055A4', '#FFFFFF', '#EF4135'] }, kit: [0, 1, 2], style: 'stripes', tier: 0.86, weight: 7 },
  { code: 'SRB', name: 'Serbia', flag: '🇷🇸', f: { type: 'h', colors: ['#C6363C', '#0C4076', '#FFFFFF'] }, kit: [0, 2, 1], style: 'hoops', tier: 0.72, weight: 6 },
  { code: 'TUR', name: 'Türkiye', flag: '🇹🇷', f: { type: 'crescent', colors: ['#E30A17', '#FFFFFF'] }, kit: [0, 1, 1], style: 'sash', tier: 0.74, weight: 6 },
  { code: 'CHN', name: 'China', flag: '🇨🇳', f: { type: 'star', colors: ['#DE2910', '#FFDE00'] }, kit: [0, 1, 1], style: 'side', tier: 0.78, weight: 6 },
  { code: 'ARG', name: 'Argentina', flag: '🇦🇷', f: { type: 'h', colors: ['#74ACDF', '#FFFFFF', '#74ACDF'] }, kit: [0, 1, 1], style: 'stripes', tier: 0.66, weight: 5 },
  { code: 'CAN', name: 'Canada', flag: '🇨🇦', f: { type: 'v', colors: ['#FF0000', '#FFFFFF', '#FF0000'] }, kit: [0, 1, 1], style: 'split', tier: 0.64, weight: 5 },
  { code: 'NED', name: 'Netherlands', flag: '🇳🇱', f: { type: 'h', colors: ['#AE1C28', '#FFFFFF', '#21468B'] }, kit: [2, 1, 0], style: 'chevron', tier: 0.64, weight: 5 },
  { code: 'GER', name: 'Germany', flag: '🇩🇪', f: { type: 'h', colors: ['#000000', '#DD0000', '#FFCE00'] }, kit: [0, 2, 1], style: 'hoops', tier: 0.62, weight: 5 },
  { code: 'SLO', name: 'Slovenia', flag: '🇸🇮', f: { type: 'h', colors: ['#FFFFFF', '#0000FF', '#FF0000'] }, kit: [1, 0, 2], style: 'sash', tier: 0.6, weight: 4 },
  { code: 'CUB', name: 'Cuba', flag: '🇨🇺', f: { type: 'h', colors: ['#002A8F', '#FFFFFF', '#CF142B'] }, kit: [2, 1, 0], style: 'stripes', tier: 0.57, weight: 4 },
  { code: 'IRN', name: 'Iran', flag: '🇮🇷', f: { type: 'h', colors: ['#239F40', '#FFFFFF', '#DA0000'] }, kit: [0, 1, 2], style: 'side', tier: 0.62, weight: 4 },
];
export const NATION_BY_CODE = Object.fromEntries(NATIONS.map((n) => [n.code, n]));
export const NATION_CODES = NATIONS.map((n) => n.code);
