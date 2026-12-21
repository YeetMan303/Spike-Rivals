// Run: cd game && node --test tests/teams.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PRESET_TEAMS, GIRLS_TEAMS, POSITION_SLOTS, RATING_KEYS, JERSEY_STYLES, HAIR_STYLES, MAX_PLAYER_POINTS, STORAGE_KEY,
  validateTeam, randomTeam, randomPlayer, makeRng, teamOverall, playerOverall,
  loadCustomTeams, saveCustomTeam, deleteCustomTeam, allTeams, getTeam,
} from '../js/data/teams.js';

const HEX = /^#[0-9a-f]{6}$/;
const total = (p) => RATING_KEYS.reduce((s, k) => s + p.ratings[k], 0);

function checkTeamShape(t) {
  assert.equal(typeof t.id, 'string');
  assert.ok(t.name.length > 0 && t.name.length <= 24);
  assert.match(t.abbr, /^[A-Z]{2,4}$/);
  for (const k of ['primary', 'secondary', 'accent', 'number', 'shorts']) assert.match(t.colors[k], HEX, k);
  assert.match(t.liberoColor, HEX);
  assert.ok(JERSEY_STYLES.includes(t.style));
  assert.equal(t.roster.length, 7);
  const nums = new Set();
  t.roster.forEach((p, i) => {
    assert.equal(p.pos, POSITION_SLOTS[i], `slot ${i} position`);
    assert.ok(Number.isInteger(p.num) && p.num >= 1 && p.num <= 99);
    nums.add(p.num);
    assert.ok(p.look.skin >= 0 && p.look.skin <= 5);
    assert.ok(HAIR_STYLES.includes(p.look.hair));
    assert.match(p.look.hairColor, HEX);
    assert.ok(p.look.height >= 1.7 && p.look.height <= 2.1);
    assert.ok(p.look.headband === null || HEX.test(p.look.headband));
    assert.ok(['tank', 'short', 'long'].includes(p.look.sleeves));
    assert.match(p.look.kneepads, HEX);
    for (const k of RATING_KEYS) assert.ok(Number.isInteger(p.ratings[k]) && p.ratings[k] >= 1 && p.ratings[k] <= 10);
    assert.ok(total(p) <= MAX_PLAYER_POINTS);
  });
  assert.equal(nums.size, 7, 'unique numbers');
}

test('8 presets, each unchanged by validateTeam', () => {
  assert.equal(PRESET_TEAMS.length, 8);
  const ids = new Set(PRESET_TEAMS.map((t) => t.id));
  assert.equal(ids.size, 8);
  for (const t of PRESET_TEAMS) {
    checkTeamShape(t);
    assert.deepEqual(validateTeam(t), t, t.name);
  }
});

test('preset ratings make sense for positions', () => {
  for (const t of PRESET_TEAMS) {
    for (const p of t.roster) {
      const s = total(p);
      assert.ok(s >= 36 && s <= 52, `${t.name} ${p.name} total ${s}`);
    }
    const [S, , MB1, OPP, , MB2, Lib] = t.roster;
    assert.ok(S.ratings.set >= 9, `${t.name} setter sets`);
    assert.ok(Lib.ratings.pass >= 8 && Lib.ratings.attack <= 3 && Lib.ratings.block <= 2, `${t.name} libero`);
    assert.ok(MB1.ratings.block >= 7 && MB2.ratings.block >= 7, `${t.name} middles block`);
    assert.ok(OPP.ratings.attack >= 8, `${t.name} opposite attacks`);
    const ovr = teamOverall(t);
    assert.ok(ovr >= 1 && ovr <= 99);
  }
});

test('random teams and players validate', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const t = randomTeam(makeRng(seed));
    checkTeamShape(t);
    assert.deepEqual(validateTeam(t), t);
    for (const p of t.roster) assert.ok(total(p) >= 36 && total(p) <= MAX_PLAYER_POINTS);
  }
  for (const pos of ['S', 'OH', 'MB', 'OPP', 'L']) {
    const p = randomPlayer(pos, makeRng(7));
    assert.equal(p.pos, pos);
    assert.match(p.name, /^[A-Z]\. [A-Za-z]+$/);
    const o = playerOverall(p);
    assert.ok(o >= 1 && o <= 99);
  }
  // Same seed, same team.
  const a = randomTeam(makeRng(42)), b = randomTeam(makeRng(42));
  assert.equal(a.name, b.name);
  assert.deepEqual(a.roster, b.roster);
});

test('validateTeam repairs broken input', () => {
  const fixed = validateTeam({
    name: '  <b>Night</b>   Owls  ', abbr: 'n1', colors: { primary: '#ABC', number: 'red' }, style: 'polka',
    roster: [
      { name: 'A', num: 5, ratings: { serve: 99, pass: -3, set: 10, attack: 10, block: 10, jump: 10, speed: 10 } },
      { name: 'B', num: 5 },
      null,
    ],
  });
  checkTeamShape(fixed);
  assert.equal(fixed.name, 'bNight/b Owls');
  assert.equal(fixed.colors.primary, '#aabbcc');
  assert.equal(fixed.style, 'solid');
  assert.match(fixed.abbr, /^[A-Z]{2,4}$/);
  assert.equal(fixed.roster[0].ratings.pass, 1);
  assert.ok(total(fixed.roster[0]) <= MAX_PLAYER_POINTS);
  assert.notEqual(fixed.roster[1].num, 5);
  checkTeamShape(validateTeam(null));
  checkTeamShape(validateTeam('nonsense'));
});

test('storage works without localStorage (memory fallback)', () => {
  assert.equal(typeof globalThis.localStorage === 'object' && globalThis.localStorage !== null
    && typeof globalThis.localStorage.getItem === 'function' ? 'has' : 'none', 'none');
  assert.deepEqual(loadCustomTeams(), []);
  const saved = saveCustomTeam(randomTeam(makeRng(3)));
  assert.equal(loadCustomTeams().length, 1);
  assert.equal(allTeams().length, PRESET_TEAMS.length + GIRLS_TEAMS.length + 1);
  assert.equal(getTeam(saved.id).name, saved.name);
  // Saving with a preset id gets a fresh id, presets stay untouched.
  const copy = saveCustomTeam({ ...PRESET_TEAMS[0], name: 'Copy' });
  assert.notEqual(copy.id, PRESET_TEAMS[0].id);
  assert.equal(PRESET_TEAMS[0].name, 'Harbor Hawks');
  // Update in place.
  saveCustomTeam({ ...saved, name: 'Renamed' });
  assert.equal(getTeam(saved.id).name, 'Renamed');
  assert.equal(loadCustomTeams().length, 2);
  assert.equal(deleteCustomTeam(saved.id), true);
  assert.equal(deleteCustomTeam(saved.id), false);
  assert.equal(deleteCustomTeam(PRESET_TEAMS[0].id), false);
  assert.equal(loadCustomTeams().length, 1);
  deleteCustomTeam(copy.id);
});

test('storage uses localStorage when present, and survives a throwing one', () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  try {
    const t = saveCustomTeam(randomTeam(makeRng(9)));
    const raw = JSON.parse(store.get(STORAGE_KEY));
    assert.equal(raw.teams[0].id, t.id);
    assert.equal(loadCustomTeams()[0].name, t.name);
    // Corrupt data falls back gracefully.
    store.set(STORAGE_KEY, '{not json');
    assert.ok(Array.isArray(loadCustomTeams()));
    // A storage that throws on write: keep working in memory.
    globalThis.localStorage = {
      getItem: () => null,
      setItem: () => { throw new Error('QuotaExceeded'); },
    };
    const t2 = saveCustomTeam(randomTeam(makeRng(10)));
    assert.ok(loadCustomTeams().some((x) => x.id === t2.id));
  } finally {
    delete globalThis.localStorage;
  }
});

test('teambuilder.js imports in Node without a DOM', async () => {
  const m = await import('../js/ui/teambuilder.js');
  assert.equal(typeof m.openTeamBuilder, 'function');
  assert.equal(typeof m.drawJersey, 'function');
  assert.equal(typeof m.drawPlayerFigure, 'function');
  assert.throws(() => m.openTeamBuilder(null, {}));
});
