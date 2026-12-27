# Sand tour career (js/career/beach/)

The beach (2v2) career mode. Public API: `js/career/beach/index.js` (documented at its top). UI: `js/career/ui/sand.js`
(+ `sand.css`). Saves share the indoor career's three slots; a sand career has `mode: 'sand'` (indoor saves have no
`mode` field and load unchanged). `js/career/save.js` routes sand saves to `migrateSand()` in `beach/save.js`.

| file | what |
|---|---|
| data.js | countries (codes = `js/career/intldata.js` NATIONS codes), venues, tiers, points/prize tables, gear, story events |
| model.js | players, pairs, beach OVR, chemistry, world ranking, **sandRankingTop()** |
| sim.js | 2v2 quick sim (rally by rally; wind, heat, sand, chemistry) |
| tour.js | calendar, entries, qualifier, pools, quarters, semis, medal matches, Tour Finals, payouts |
| partner.js | partner market, propose/split, partner mood, AI splits and re-pairing, never-a-dead-end guarantees |
| athlete.js | your athlete: creation + 3 partner offers, training, gear, sponsors, story events, HoF |
| season.js | the season machine (advance), match integration (matchTeams/matchConfig/recordUserMatch), offseason |
| views.js | display data for the screens |
| save.js | load-time defaults + slot summary |

## Hook for the national-team / international feature

```js
import { sandRankingTop } from './js/career/beach/index.js';   // or './beach/model.js'
sandRankingTop(career, 10)
// -> [{ rank, pairId, name: 'Costa / Ikeda', country: 'BRA', countryName: 'Brazil', flag: '🇧🇷',
//       points, ovr, isUser,
//       players: [{ id, name, country, role: 'defender'|'blocker', ovr }, { ... }] }, ...]
```

- Returns `[]` for anything that is not a sand career (`career.mode !== 'sand'`), so it is safe to call on any career.
- Sorted by the rolling world ranking (best 8 results of the last year; a pair's points = both players' own points).
  Both players of a pair always share one country (`pair.country === players[i].country`).
- Country codes are the same 3-letter codes as `NATIONS` in `js/career/intldata.js` (USA, BRA, NED, ITA, GER, POL,
  CAN, JPN, FRA, ARG, CHN, CUB), so `ensureIntl()` keeps them as they are.
- A pair-suited national team: "the top 10 ranked pairs qualify their country" = `sandRankingTop(c, 10)`; a country
  can appear more than once (take the best pair per country if the event allows one pair per nation).
- The user's pair: `isUser: true`. The user's player id is `career.userPlayerId`; their pair `career.league.players[id].pairId`.
- The sand season calendar is `career.calendar` (12 stops + the Tour Finals, `week` 1..13); the offseason phase is
  `'offseason'` (season review), then `'preseason'`. A sand career's `user.country` is the athlete's country.

### Wired in ([intl], `js/career/intlsand.js`, screens `js/career/ui/intlsand.js`)
- `seasonReview()` calls `sandCut(c)` in big-games seasons (4, 8, 12, ...): the top 10 pairs after the Tour Finals qualify.
- `advance()` first asks `sandIntlStep(c, say)`: the first offseason advance opens the Global Summit Games Beach
  (phase `'summit-beach'`, state in `c.sandIntl`), each advance plays a round, and the advance after the medals closes it
  and runs the normal offseason. `getHub()` adds `hub.summit` (the pair-ranking line for the national event).
- Medal awards (`Summit Beach Gold/Silver/Bronze`) are in the Hall of Fame table (`MEDAL_AWARD_PTS` merged in athlete.js).
