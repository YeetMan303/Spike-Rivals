// Smoke test for the renderer modules (Node, no browser).
//   cd game && node tests/render.smoke.mjs
// 1. Every render module imports without syntax errors and exports the API.
// 2. With a stub 2D canvas, the arena, athletes (all anims, all hair styles),
//    ball, helpers and effects build and update without throwing or producing NaN.
// 3. createRenderer() runs frames against a no-op WebGL2 stub (JS errors only, no pixels).

import assert from 'node:assert/strict';

let failures = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log('ok   ', name);
  } catch (e) {
    failures++;
    console.log('FAIL ', name, '\n     ', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n      ') : e);
  }
}

const mods = {};
for (const f of ['geo', 'textures', 'athlete', 'arena', 'effects', 'renderer']) {
  await check(`import js/render/${f}.js`, async () => {
    mods[f] = await import(`../js/render/${f}.js`);
  });
}

await check('renderer exports createRenderer', () => {
  assert.equal(typeof mods.renderer.createRenderer, 'function');
});

// ---------------------------------------------------------------- stub canvas
class Ctx2D {
  constructor(c) { this.canvas = c; }
  createLinearGradient() { return { addColorStop() {} }; }
  createRadialGradient() { return { addColorStop() {} }; }
  createImageData(w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; }
  putImageData() {}
  measureText(t) { return { width: String(t).length * 10 }; }
}
for (const m of ['fillRect', 'clearRect', 'strokeRect', 'beginPath', 'closePath', 'moveTo', 'lineTo', 'arc', 'ellipse',
  'fill', 'stroke', 'save', 'restore', 'translate', 'rotate', 'scale', 'clip', 'fillText', 'strokeText', 'rect',
  'bezierCurveTo', 'quadraticCurveTo']) { // [coliseum] the cup emblem uses curves
  Ctx2D.prototype[m] = function () {};
}
class StubCanvas {
  constructor(w = 300, h = 150) { this.width = w; this.height = h; }
  getContext() { return new Ctx2D(this); }
}
globalThis.OffscreenCanvas = StubCanvas;

const THREE = await import('../lib/three.module.min.js');

let teams = null;
await check('load preset teams (js/data/teams.js)', async () => {
  const data = await import('../js/data/teams.js');
  teams = [data.PRESET_TEAMS[0], data.PRESET_TEAMS[1]];
  assert.ok(teams[0] && teams[1]);
});

function noNaN(obj, label) {
  obj.traverse((o) => {
    for (const v of [o.position.x, o.position.y, o.position.z, o.rotation.x, o.rotation.y, o.rotation.z]) {
      assert.ok(Number.isFinite(v), `${label}: non-finite transform on ${o.type}`);
    }
  });
}

await check('textures build (stub canvas)', () => {
  const T = mods.textures;
  for (const fn of ['woodTexture', 'freeZoneTexture', 'outerFloorTexture', 'netTexture', 'stripeTexture',
    'bannerTexture', 'adBoardTexture', 'wallTexture', 'radialTexture', 'ballTexture']) {
    const t = T[fn]();
    assert.ok(t && t.isTexture, fn);
  }
  for (const style of ['solid', 'stripes', 'sash', 'split', 'chevron', 'hoops', 'side']) {
    const team = { ...(teams ? teams[0] : {}), style };
    assert.ok(T.jerseyTexture(team, { name: 'J. Rivera', num: 12 }, false).isTexture);
    assert.ok(T.jerseyTexture(team, { name: 'J. Rivera', num: 7 }, true).isTexture);
  }
});

await check('arena builds and updates', () => {
  const arena = mods.arena.buildArena({ quality: 'high' });
  assert.ok(arena.group.children.length > 10);
  arena.setTeams(teams);
  arena.update(1.0, { excite: 0.5, camZ: 17.5, benchSpots: [{ x: 7.9, z: 4 }, null] });
  arena.setQuality('low');
  arena.update(1.1, { excite: 0, camZ: -17.5, benchSpots: [null, null] });
  noNaN(arena.group, 'arena');
  let meshes = 0;
  arena.group.traverse((o) => { if (o.isMesh) meshes++; });
  console.log('      arena meshes:', meshes);
});

await check('athletes: every hair style, sleeve, anim; feet stay on the floor', () => {
  const { Athlete, ANIMS } = mods.athlete;
  const bodyMaterial = new THREE.MeshStandardMaterial({ vertexColors: true });
  const scene = new THREE.Scene();
  const hairs = ['short', 'buzz', 'pony', 'bun', 'curly', 'long', 'bald', 'mohawk', 'braids'];
  const sleeves = ['tank', 'short', 'long'];
  const ball = { x: 0, y: 3, z: -2, visible: true };
  hairs.forEach((hair, i) => {
    const player = {
      name: 'A. Test', num: 10 + i, pos: i === 6 ? 'L' : 'OH',
      look: { skin: i % 6, hair, hairColor: '#3b2418', height: 1.7 + i * 0.05, headband: i % 2 ? '#ff0000' : null,
        sleeves: sleeves[i % 3], kneepads: '#111111' },
    };
    const a = new Athlete({ team: teams[0], player, libero: i === 6, bodyMaterial, seed: i });
    scene.add(a.root);
    for (const anim of ANIMS) {
      let t = 0;
      for (let f = 0; f < 50; f++) {
        t += 1 / 60;
        a.update({ id: i, team: 0, x: 1, y: 0, z: 3 + f * 0.05, face: 0.3, anim, animT: t, speed: 4, onCourt: anim !== 'bench' }, 1 / 60, ball);
        noNaN(a.root, `${hair}/${anim}`);
        if (anim !== 'dive' && anim !== 'celebrate' && f > 20) {
          // lowest foot on the floor
          a.root.updateMatrixWorld(true);
          const fl = a.legL.foot.matrixWorld.elements[13];
          const fr = a.legR.foot.matrixWorld.elements[13];
          assert.ok(Math.abs(Math.min(fl, fr)) < 0.03, `${anim}: feet at ${fl.toFixed(3)}, ${fr.toFixed(3)}`);
        }
      }
      if (anim === 'dive') {
        a.root.updateMatrixWorld(true);
        for (const m of [a.legL.foot, a.legR.foot, a.armL.hand, a.armR.hand]) {
          assert.ok(m.matrixWorld.elements[13] > -0.01, 'dive: limb below the floor');
        }
      }
    }
    // airborne
    a.update({ id: i, team: 0, x: 1, y: 0.8, z: 3, face: 0, anim: 'spike', animT: 0.15, speed: 0 }, 1 / 60, ball);
    noNaN(a.root, 'airborne');
    // head height roughly matches look.height when standing
    for (let f = 0; f < 30; f++) a.update({ id: i, team: 0, x: 1, y: 0, z: 3, face: 0, anim: 'idle', animT: 1 + f / 60, speed: 0 }, 1 / 60, null);
    a.root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(a.root);
    const h = box.max.y - box.min.y;
    assert.ok(Math.abs(h - player.look.height) < 0.12, `height ${h.toFixed(2)} vs ${player.look.height}`);
    a.dispose();
  });
});

await check('ball, helpers and effects update', () => {
  const E = mods.effects;
  const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.5, 100);
  cam.position.set(0, 8.5, 17.5);
  cam.lookAt(0, 0.6, -2.5);
  cam.updateMatrixWorld();
  const ball = E.createBall();
  for (let i = 0; i < 30; i++) {
    ball.update({ x: i * 0.5, y: 3, z: -i, vx: 10, vy: -3, vz: -18, visible: true, spin: 20 }, 1 / 60, cam);
  }
  assert.ok(ball.group.visible);
  ball.update({ visible: false }, 1 / 60, cam);
  assert.ok(!ball.group.visible);
  const helpers = E.createHelpers();
  const map = new Map([[2, { id: 2, team: 0, x: 1, z: 4, face: 0 }], [9, { id: 9, team: 1, x: -1, z: -4, face: Math.PI }]]);
  helpers.update({ side: 0, controlled: [2, 9], marker: { x: 0, z: 2 }, aim: { x: 1, z: -6 }, camShake: 0 }, map, 1.0);
  helpers.update({ side: 0, controlled: [], marker: null, aim: null }, map, 1.1);
  const fx = E.createFx();
  fx.handle([{ type: 'hit', kind: 'spike', x: 0, y: 3, z: 1, power: 1 }, { type: 'floor', x: 1, z: -5, inCourt: true }, { type: 'whistle' }]);
  for (let i = 0; i < 40; i++) fx.update(1 / 60, cam);
  noNaN(ball.group, 'ball');
  noNaN(helpers.group, 'helpers');
  noNaN(fx.group, 'fx');
});

await check('createRenderer: 150 frames against a stub WebGL2 context (catches JS runtime errors)', async () => {
  // Every GL call is a no-op; this exercises renderer setup, PMREM, shadows, skinning, quality
  // switches, side switch, events and project() on the CPU side. It cannot check pixels.
  globalThis.window = globalThis.window || {
    devicePixelRatio: 3, innerWidth: 844, innerHeight: 390,
    addEventListener() {}, removeEventListener() {},
    requestAnimationFrame() { return 0; }, cancelAnimationFrame() {},
  };
  globalThis.self = globalThis.self || globalThis.window; // three's animation loop looks for `self`
  const consts = new Map();
  const names = new Map();
  let nextConst = 0x8000;
  const constant = (k) => {
    if (!consts.has(k)) { consts.set(k, nextConst); names.set(nextConst, k); nextConst++; }
    return consts.get(k);
  };
  let draws = 0;
  const base = {
    getParameter(p) {
      const n = names.get(p);
      if (n === 'VERSION') return 'WebGL 2.0 (stub)';
      if (n === 'SHADING_LANGUAGE_VERSION') return 'WebGL GLSL ES 3.00 (stub)';
      if (n === 'VIEWPORT' || n === 'SCISSOR_BOX') return new Int32Array([0, 0, 844, 390]);
      if (n && n.startsWith('MAX_')) return 4096;
      return 0;
    },
    getExtension() { return {}; },
    getSupportedExtensions() { return []; },
    getShaderPrecisionFormat() { return { precision: 23, rangeMin: 127, rangeMax: 127 }; },
    getContextAttributes() { return { antialias: true, alpha: false }; },
    getShaderParameter() { return true; },
    getProgramParameter(prog, n) { return names.get(n) === 'LINK_STATUS'; },
    getShaderInfoLog() { return ''; },
    getProgramInfoLog() { return ''; },
    checkFramebufferStatus() { return constant('FRAMEBUFFER_COMPLETE'); },
    isContextLost() { return false; },
    getUniformLocation() { return {}; },
    getAttribLocation() { return -1; },
    getError() { return 0; },
    drawElements() { draws++; },
    drawArrays() { draws++; },
  };
  for (const k of ['createShader', 'createProgram', 'createBuffer', 'createTexture', 'createFramebuffer',
    'createRenderbuffer', 'createVertexArray']) base[k] = () => ({});
  const canvas = {
    width: 300, height: 150, style: {}, parentElement: null,
    addEventListener() {}, removeEventListener() {},
    getContext(type) { return type === 'webgl2' ? gl : null; },
  };
  const gl = new Proxy(base, {
    get(t, k) {
      if (k in t) return t[k];
      if (k === 'canvas') return canvas;
      if (k === 'drawingBufferWidth') return 844;
      if (k === 'drawingBufferHeight') return 390;
      if (typeof k === 'string' && /^[A-Z0-9_]+$/.test(k)) return constant(k);
      return () => undefined;
    },
  });
  const r = mods.renderer.createRenderer(canvas, { quality: 'high' });
  for (const k of ['setTeams', 'render', 'resize', 'project', 'setQuality']) assert.equal(typeof r[k], 'function', k);
  r.setTeams(teams);
  const players = [];
  for (let t = 0; t < 2; t++) {
    for (let i = 0; i < 7; i++) {
      players.push({ id: t * 7 + i, team: t, ri: i, role: 'OH1', x: (i - 3) * 1.2, z: (t ? -1 : 1) * (2 + (i % 3) * 2),
        y: 0, face: t ? Math.PI : 0, anim: i === 6 ? 'bench' : 'ready', animT: 0, speed: 0, onCourt: i !== 6 });
    }
  }
  const state = { teams, ball: { x: 0, y: 2, z: 5, vx: 0, vy: 15, vz: -20, visible: true, spin: 10 }, players, events: [] };
  for (let f = 0; f < 150; f++) {
    for (const p of players) {
      p.animT += 1 / 60;
      if (f === 60) { p.anim = 'spike'; p.animT = 0; p.y = 0.5; }
    }
    state.ball.x += 0.05;
    state.ball.z -= 0.3;
    state.events = f === 70 ? [{ type: 'hit', kind: 'spike', x: 0, y: 3, z: 1, power: 1 }, { type: 'point', team: 0 }]
      : f === 90 ? [{ type: 'floor', x: 1, z: -4, inCourt: true }] : [];
    const view = { side: f > 110 ? 1 : 0, controlled: [1, 8], marker: { x: 1, z: -3 }, aim: { x: 0, z: -6 }, camShake: f > 70 && f < 80 ? 0.6 : 0 };
    r.render(state, view, 1 / 60);
    if (f === 100) r.setQuality('low');
    if (f === 120) r.setQuality('high');
  }
  // [coliseum] the championship venue: cfg.venue switches it on, the 'match' event starts the celebration
  state.cfg = { venue: 'coliseum' };
  for (let f = 0; f < 90; f++) {
    state.phase = f < 30 ? 'rally' : f < 60 ? 'dead' : 'over';
    state.score = [f % 25, 3]; state.sets = [1, 1];
    state.events = f === 60 ? [{ type: 'point', team: 0 }, { type: 'match', team: 0 }] : [];
    r.render(state, { side: f > 75 ? 1 : 0, controlled: [1], marker: null, aim: null, camShake: 0 }, 1 / 60);
    if (f === 20) r.setQuality('low');
    if (f === 40) r.setQuality('medium');
  }
  assert.equal(r.getVenue(), 'coliseum', 'cfg.venue coliseum');
  r.celebrate({ team: 1, crane: false });
  for (let f = 0; f < 30; f++) r.render(state, { side: 0, controlled: [] }, 1 / 60);
  r.three.scene.traverse((o) => { for (const v of [o.position.x, o.position.y, o.position.z]) assert.ok(Number.isFinite(v), 'coliseum: non-finite ' + o.type); });
  state.cfg = { beach: true, venue: 'coliseum' };
  r.render(state, { side: 0, controlled: [] }, 1 / 60);
  assert.equal(r.getVenue(), 'beach', 'beach wins over cfg.venue');
  state.cfg = {};
  r.render(state, { side: 0, controlled: [] }, 1 / 60);
  assert.equal(r.getVenue(), 'indoor', 'back to indoor');
  r.setQuality('high');
  const pr = r.project(0, 0, 0);
  assert.ok(Number.isFinite(pr.x) && Number.isFinite(pr.y) && pr.visible, 'project court centre');
  r.render(undefined, undefined, 1 / 60);
  r.render({ players: [], ball: { visible: false } }, { side: 0, controlled: [] }, 1 / 60);
  console.log(`      ~${Math.round(draws / 152)} draw calls per frame (incl. shadow pass)`);
  r.dispose();

  // [bench] a real bot match over many rotations and libero swaps: the bench furniture never moves,
  // off-court players end up seated on their own bench, reserves are renderer-only and deterministic.
  const { createMatch, stepMatch, makeRng } = await import('../js/sim/match.js');
  const { BENCH } = mods.arena;
  for (const venue of ['indoor', 'coliseum']) {
    const rb = mods.renderer.createRenderer(canvas, { quality: 'medium' });
    const s = createMatch([teams[0], teams[1]], { bestOf: 3, points: 25, ...(venue === 'coliseum' ? { venue } : {}) }, 5);
    const rng = makeRng(5);
    const view = { side: 0, controlled: [1], marker: null, aim: null, camShake: 0 };
    rb.render(s, view, 1 / 60);
    const benchGroups = [];
    rb.three.scene.traverse((o) => { if (o.userData && o.userData.backMat) benchGroups.push(o); });
    assert.equal(benchGroups.length, 2, 'two bench groups');
    const home = benchGroups.map((g) => g.position.clone());
    const res = rb.bench.reserves();
    assert.ok(res.every((n) => n >= 5 && n <= 7), `reserves per team ${res}`);
    assert.equal(s.players.length, 14, 'sim keeps 7 a side');
    let swaps = 0, frames = 0, offAt = new Map();
    const prev = s.players.map((p) => p.onCourt);
    for (let i = 0; i < 60 * 60 * 9 && s.phase !== 'over'; i++) {
      stepMatch(s, {}, rng);
      s.players.forEach((p, k) => { if (p.onCourt !== prev[k]) { swaps++; prev[k] = p.onCourt; if (!p.onCourt) offAt.set(p.id, frames); } });
      if (i % 3 !== 0 && !s.events.length) continue;
      rb.render(s, { ...view, side: (i / 3000 | 0) % 2 }, 1 / 20);
      s.events = [];
      frames++;
      benchGroups.forEach((g, k) => assert.ok(g.position.distanceTo(home[k]) < 1e-6, `${venue}: bench ${k} moved to ${g.position.x.toFixed(2)},${g.position.z.toFixed(2)} at step ${i}`));
      for (const p of s.players) {
        if (p.onCourt) continue;
        const w = rb.bench.walker(p.id);
        assert.ok(w && Number.isFinite(w.x) && Number.isFinite(w.z), 'walker');
        assert.ok(w.z * (p.team ? -1 : 1) > 0, `${venue}: off-court player ${p.id} left their own half (z ${w.z.toFixed(2)})`);
        if (frames - offAt.get(p.id) > 120) { // 6 s after going off: seated on the bench
          assert.ok(Math.abs(w.x - BENCH.x) < 0.2 && !w.path.length, `${venue}: player ${p.id} not seated (${w.x.toFixed(2)}, ${w.z.toFixed(2)})`);
        }
      }
    }
    assert.ok(swaps >= 4, `${venue}: rotations swapped players on/off (${swaps})`);
    let seated = 0;
    rb.three.scene.traverse((o) => { if (o.userData && o.userData.benchSeat !== undefined) { seated++; const wx = o.matrixWorld.elements[12], wz = o.matrixWorld.elements[14]; assert.ok(Math.abs(wx - BENCH.x) < 0.7 && Math.abs(wz) > 1.5 && Math.abs(o.position.x - wx) < 0.05, `${venue}: reserve drawn off the bench at ${wx.toFixed(2)},${wz.toFixed(2)}`); } });
    assert.equal(seated, res[0] + res[1], 'every reserve is on a bench');
    rb.dispose();
  }
  const { benchFor } = await import('../js/render/bench.js');
  assert.deepEqual(benchFor(teams[0]).map((p) => p.num), benchFor(teams[0]).map((p) => p.num), 'reserves are deterministic');
  const nums = new Set(teams[0].roster.map((p) => p.num));
  assert.ok(benchFor(teams[0]).every((p) => !nums.has(p.num)), 'reserve numbers differ from the roster');
  const own = benchFor({ ...teams[0], bench: [{ name: 'A. Bench', num: 44, pos: 'S', look: { skin: 1 } }] });
  assert.equal(own.length, 1); assert.equal(own[0].num, 44, 'team.bench is used when present');
});

if (failures) {
  console.log(`\n${failures} check(s) failed`);
  process.exit(1);
} else {
  console.log('\nall render smoke checks passed');
}
