// Spikeline Volleyball: three.js renderer.
//
//   import { createRenderer } from './render/renderer.js';
//   const r = createRenderer(canvas, { quality: 'high' });
//   r.setTeams(state.teams);
//   r.render(state, view, dt);   // every animation frame
//
// See INTERFACE.md for the coordinate system, state and view objects.
// Nothing here touches the DOM until createRenderer() is called.
//
// Notes for the game / sim code:
// - Animations handled (player.anim): idle, ready, walk, run, pass, set, approach, jump, spike,
//   block, toss, serve, dive, celebrate, sad, bench. Unknown names fall back to idle (or bench
//   when onCourt === false). Restarting the same anim with a smaller animT replays it.
// - Timing inside the anims (animT seconds): pass platform rises 0.06-0.2; set hands extend
//   0.06-0.2; approach arms swing back, plant at ~0.45; jump arm swing up by 0.22; spike swing
//   0.05-0.25 with contact high above the head at ~0.16; serve swing 0.02-0.22 (contact ~0.13);
//   toss arm up by 0.3; block hands fully up by 0.16; dive lunge by 0.25, flat by 0.6.
// - Everyone is right-handed (the right arm hits and serves).
// - Grounded anims keep the feet on the floor automatically (feet are pinned while y <= 0.03);
//   when y > 0.03 the model hangs from its pelvis height and tucks its legs.
// - Head turns toward state.ball automatically.
// - state.events are processed once per distinct content (rendering the same step twice does
//   not double the effects). If the sim runs several steps per frame, pass the merged events.
// - The camera pulls back a little when the ball or a controlled player is near/behind the
//   camera-side end line (serves), and follows ball.x by up to 2 m.

import * as THREE from '../../lib/three.module.min.js';
import { buildArena, REF_STAND } from './arena.js';
import { Athlete, ANIMS, SKIN_TONES } from './athlete.js';
import { createBall, createHelpers, createFx, createPlayerBlobs } from './effects.js';
import { createMarkers } from './markers.js'; // [chars]
import { buildColiseum, COLISEUM_FOG } from './coliseum.js'; // [coliseum]
import { createBench } from './bench.js'; // [bench] fixed benches: off-court players walk to a seat, seated reserves
import { netHeight } from '../sim/core.js';

export { ANIMS };

function makeCam(o = {}) {
  o = o || {};
  const num = (v, d) => (Number.isFinite(v) ? v : d);
  return {
    pos: { y: num(o.height, 10.2), z: num(o.distance, 14.6) }, // side 0; side 1 mirrors z
    target: { y: num(o.targetY, 0.4), z: num(o.targetZ, -1.2) },
    baseFov: num(o.fov, 43),                 // vertical fov at 16:9 and wider
    followX: num(o.followX, 0.6),           // camera target x = ball.x * followX (clamped)
    maxFollow: num(o.maxFollow, 2.6),
  };
}

const REF_TEAM = {
  name: 'Referee', abbr: '',
  colors: { primary: '#1a1d24', secondary: '#ffffff', accent: '#ffffff', number: '#ffffff', shorts: '#1a1d24' },
  style: 'solid', liberoColor: '#1a1d24',
};
const REF_PLAYER = {
  name: '', num: null, pos: 'S',
  look: { skin: 3, hair: 'buzz', hairColor: '#2a2a2a', height: 1.8, headband: null, sleeves: 'short', kneepads: SKIN_TONES[3] },
};

const REG_COURT = { halfW: 4.5, halfL: 9 }, BIG_COURT = { halfW: 5.4, halfL: 10.8 }; // [bench] for the walk off court
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const sstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

// Quality tiers. 'auto' starts at high (medium when opts.lowEnd) and steps down if frames run slow.
// [env] Toon look: no reflections or environment maps on any tier. Shadow maps only on high (crisp
// PCF, they read as cel shadows); medium and low rely on the contact blobs. Low also drops the
// props' ink outlines (arena.setQuality).
const TIERS = {
  low: { pixelCap: 1.5, shadows: false, shadowSize: 1024, soft: false },
  medium: { pixelCap: 1.75, shadows: false, shadowSize: 1024, soft: false }, // [env]
  high: { pixelCap: 2, shadows: true, shadowSize: 2048, soft: false }, // [env]
};
const TIER_ORDER = ['high', 'medium', 'low'];
const tierOf = (q) => (q === 'low' || q === 'medium' ? q : 'high');

// [env] The realistic environment maps (bakeEnv / buildEnvironment / buildBeachEnvironment) and the
// mirrored floor reflections (createReflections) are gone: the "Sunset Arcade" world is cel shaded
// (STYLE.md: no PBR gloss, no reflections). Lighting is a fixed toon rig, see LIGHT below.

// [env] Toon light rig. The key comes from the same direction as the characters' fixed cel key
// (toon.js KEY), so prop shadows and character shading agree. MeshToonMaterial lit floor colour =
// albedo * (key + ambient) / PI with the shared 3-step ramp (textures.js toonRamp), so:
//   ambient = PI * SHADE  -> a surface in shadow shows albedo * SHADE (cool indigo shade)
//   key     = PI * (LIT - SHADE) -> a lit surface shows albedo * LIT (the exact palette colour)
const KEY_DIR = new THREE.Vector3(-0.62, 0.74, 0.26).normalize(); // [env]
const TOON_SHADE = [0.56, 0.52, 0.76]; // [env] same shade tone as the characters
const TOON_LIT = [1.0, 0.98, 0.95];    // [env]

/**
 * @param {HTMLCanvasElement} canvas
 * @param {{quality?: 'high'|'low', antialias?: boolean, getSize?: () => {width:number,height:number},
 *          camera?: {height?:number, distance?:number, targetY?:number, targetZ?:number, fov?:number, followX?:number, maxFollow?:number}}} opts
 */
export function createRenderer(canvas, opts = {}) {
  // optional camera tuning: { height, distance, targetY, targetZ, fov, followX, maxFollow }
  const CAM = makeCam(opts.camera);
  let autoQ = opts.quality === 'auto';
  let quality = autoQ ? (opts.lowEnd ? 'medium' : 'high') : tierOf(opts.quality);

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: opts.antialias !== undefined ? !!opts.antialias : quality === 'high',
    powerPreference: 'high-performance',
    alpha: false,
    stencil: false,
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping; // [env] flat palette colours come out exactly (was ACES)
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = TIERS[quality].shadows;
  renderer.shadowMap.type = TIERS[quality].soft ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 4);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#1B1033'); // [env] ink night (indoor); the beach draws a sky dome
  scene.fog = new THREE.Fog('#1B1033', 34, 82);  // [env]

  const camera = new THREE.PerspectiveCamera(CAM.baseFov, 16 / 9, 0.5, 140);
  camera.position.set(0, CAM.pos.y, CAM.pos.z);
  camera.lookAt(0, CAM.target.y, CAM.target.z);
  camera.updateMatrixWorld();

  // ---------------------------------------------------------------- lights
  // [env] toon rig: warm "sunset" key (the only shadow caster) + cool ambient fill; see KEY_DIR.
  const keyCol = new THREE.Color().setRGB(TOON_LIT[0] - TOON_SHADE[0], TOON_LIT[1] - TOON_SHADE[1], TOON_LIT[2] - TOON_SHADE[2], THREE.LinearSRGBColorSpace); // [env]
  const fillCol = new THREE.Color().setRGB(TOON_SHADE[0], TOON_SHADE[1], TOON_SHADE[2], THREE.LinearSRGBColorSpace); // [env]
  const hemi = new THREE.AmbientLight(fillCol, Math.PI); // [env] cool fill (name kept from the old hemisphere light)
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(keyCol, Math.PI); // [env] warm key
  sun.position.copy(KEY_DIR).multiplyScalar(30); // [env]
  sun.target.position.set(0, 0, 0);
  sun.shadow.mapSize.set(TIERS[quality].shadowSize, TIERS[quality].shadowSize);
  const sc = sun.shadow.camera;
  sc.left = -14; sc.right = 14; sc.top = 15; sc.bottom = -15; sc.near = 5; sc.far = 60; // [env]
  sun.shadow.bias = -0.0005; // [env]
  sun.shadow.normalBias = 0.03;
  sun.shadow.radius = 1; // [env]
  sun.castShadow = TIERS[quality].shadows;
  scene.add(sun, sun.target);
  // [env] Both venues share the rig (characters use a fixed key too); only sky, fog and background differ.
  const LIGHT = {
    indoor() {
      scene.background.set('#1B1033'); // [env]
      scene.fog.color.set('#1B1033'); // [env]
      scene.fog.near = 34; scene.fog.far = 82; // [env]
    },
    beach() {
      scene.background.set('#FF8A5C'); // [env]
      scene.fog.color.set('#F59A78'); // [env] sunset haze over the far sand and sea
      scene.fog.near = 48; scene.fog.far = 150; // [env]
    },
    coliseum() { // [coliseum] night bowl: the far tiers fade into indigo
      scene.background.set('#1B1033'); // [coliseum]
      scene.fog.color.set(COLISEUM_FOG.color); // [coliseum]
      scene.fog.near = COLISEUM_FOG.near; scene.fog.far = COLISEUM_FOG.far; // [coliseum]
    },
  };
  LIGHT.indoor();

  // ---------------------------------------------------------------- world
  const arena = buildArena({ quality, anisotropy });
  scene.add(arena.group);
  const colis = buildColiseum({ quality, anisotropy, parts: arena.parts }); // [coliseum] championship venue
  scene.add(colis.group, colis.fxGroup); // [coliseum]

  const bodyMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0, envMapIntensity: 0.6 });
  const athleteGroup = new THREE.Group();
  scene.add(athleteGroup);
  let athletes = [];      // index = player id (team * 7 + roster index)
  let teamsKey = null;
  let venue = 'indoor';   // 'beach' for the 2v2 mode (state.cfg.beach); 'coliseum' for cfg.venue === 'coliseum' [coliseum]
  let finalsOn = false; // [sand] beach venue dressed as the Tour Finals stadium
  let brands = null, brandsKey = '', brandsRef; // [deals] career brand gear + boards from state.cfg.brands (renderer only)

  const referee = new Athlete({ team: REF_TEAM, player: REF_PLAYER, libero: false, bodyMaterial, seed: 3.3 });
  referee.setShadows(TIERS[quality].shadows);
  scene.add(referee.root);
  const refState = { x: REF_STAND.x, y: REF_STAND.y, z: REF_STAND.z, face: Math.PI / 2, anim: 'idle', animT: 0, speed: 0, grounded: true };

  const ball = createBall();
  scene.add(ball.group);
  // [env] floor reflections removed (toon look)
  const helpers = createHelpers();
  scene.add(helpers.group);
  const markers = createMarkers(); markers.setQuality(quality); ball.setQuality(quality); scene.add(markers.group); // [chars]
  referee.setOutlines(quality !== 'low'); // [chars]
  const fx = createFx();
  scene.add(fx.group);
  const blobs = createPlayerBlobs(16);
  blobs.setQuality(quality);
  scene.add(blobs.mesh);
  const bench = createBench(); // [bench]
  scene.add(bench.group); // [bench]

  // ---------------------------------------------------------------- state
  let time = 0;
  let frameNo = 0;
  let excite = 0;
  let eventSig = '';
  let cssW = 1;
  let cssH = 1;
  let camReady = false;
  const camPos = new THREE.Vector3();
  const camTgt = new THREE.Vector3();
  const wantPos = new THREE.Vector3();
  const wantTgt = new THREE.Vector3();
  const tmpV = new THREE.Vector3();
  const playersById = new Map();

  function pixelCap() {
    return TIERS[quality].pixelCap;
  }

  function fovFor(aspect) {
    const ref = 16 / 9;
    if (aspect >= ref) return CAM.baseFov;
    // keep the horizontal field of view of 16:9 on narrower screens
    const h = Math.tan(THREE.MathUtils.degToRad(CAM.baseFov / 2)) * ref;
    return clamp(THREE.MathUtils.radToDeg(2 * Math.atan(h / aspect)), CAM.baseFov, 88);
  }

  // Size source: opts.getSize() if given, else the canvas's parent element (when it has a size and
  // is not <body>), else the window. The canvas CSS size is then set to match, so a canvas that
  // has no CSS size of its own can never feed back into a growing loop.
  function measure() {
    if (typeof opts.getSize === 'function') {
      const s = opts.getSize() || {};
      return { w: s.width || s.w || 1, h: s.height || s.h || 1 };
    }
    const parent = canvas.parentElement;
    if (parent && (typeof document === 'undefined' || parent !== document.body)
        && parent.clientWidth > 0 && parent.clientHeight > 0) {
      return { w: parent.clientWidth, h: parent.clientHeight };
    }
    if (typeof window !== 'undefined') return { w: window.innerWidth, h: window.innerHeight };
    return { w: canvas.width || 1, h: canvas.height || 1 };
  }

  function resize() {
    const m = measure();
    const w = Math.max(1, Math.round(m.w));
    const h = Math.max(1, Math.round(m.h));
    cssW = w;
    cssH = h;
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    renderer.setPixelRatio(Math.min(dpr, pixelCap()));
    renderer.setSize(w, h, !!canvas.style); // also sets the canvas CSS size in a browser
    camera.aspect = w / h;
    camera.fov = fovFor(camera.aspect);
    camera.updateProjectionMatrix();
  }

  function disposeAthletes() {
    for (const a of athletes) if (a) a.dispose();
    athletes = [];
  }

  function setTeams(teams) {
    disposeAthletes();
    if (!Array.isArray(teams)) {
      teamsKey = null;
      bench.setTeams(null); // [bench]
      return;
    }
    for (let t = 0; t < 2; t++) {
      const team = teams[t] || {};
      const roster = Array.isArray(team.roster) ? team.roster : [];
      for (let i = 0; i < 7; i++) {
        let player = roster[i] || { num: i + 1, look: {} };
        if (venue === 'beach') player = beachLook(player);
        const id = t * 7 + i;
        if (brands && t === 0) player = withGear(player, id); // [deals]
        const a = new Athlete({
          team,
          player,
          libero: player.pos === 'L' || i === 6,
          bodyMaterial,
          seed: id * 1.37 + 0.5,
          detail: quality === 'low' ? 'low' : 'high',
        });
        a.setShadows(TIERS[quality].shadows);
        a.root.visible = false;
        athleteGroup.add(a.root);
        athletes[id] = a;
      }
    }
    arena.setTeams(teams);
    bench.setTeams(venue === 'beach' ? null : teams, quality); // [bench] seated reserves (none on the beach)
    colis.setTeams(teams); // [coliseum] fan colours, card stunts
    teamsKey = keyOf(teams);
  }

  // [deals] Sponsor gear: shoe colours, kit patch, headband, wristband on your athlete; a coach's kit sponsor on the whole team.
  function withGear(player, id) {
    let p = player;
    if (brands.team && brands.team.patch) p = { ...p, patch: brands.team.patch };
    const g = brands.player;
    if (g && id === g.pid) {
      const look = { ...(p.look || {}) };
      if (g.shoe) { look.shoe = g.shoe.upper; look.shoeStripe = g.shoe.stripe; look.shoeSole = g.shoe.sole; }
      if (g.headband) look.headband = g.headband;
      if (g.wristband) look.wristband = g.wristband;
      p = { ...p, look, patch: g.patch || p.patch };
    }
    return p;
  }
  function syncBrands(b) { // [deals] rebuild the kits and redraw the board strip only when the brands change
    if (b === brandsRef) return; // same cfg object as last frame: nothing to do (no per-frame cost)
    brandsRef = b;
    const k = b ? JSON.stringify(b) : '';
    if (k === brandsKey) return;
    brandsKey = k; brands = b || null;
    teamsKey = null;
    try { arena.parts.setBrandBoards?.(brands ? brands.boards : null); } catch { /* boards are decoration */ }
  }

  // Beach kit: tank tops, no kneepads, bare feet.
  function beachLook(player) {
    const look = player.look || {};
    const skin = SKIN_TONES[clamp(Math.round(look.skin ?? 2), 0, 5)];
    return { ...player, look: { ...look, sleeves: 'tank', kneepads: skin, barefoot: true } };
  }

  function setVenue(v) {
    v = v === 'beach' ? 'beach' : v === 'coliseum' ? 'coliseum' : 'indoor'; // [coliseum]
    if (venue === v) return; // [coliseum]
    const kitChange = (venue === 'beach') !== (v === 'beach'); // [coliseum] indoor <-> coliseum keeps the kit
    venue = v; // [coliseum]
    arena.setVenue(venue);
    bench.setVenue(venue); // [bench]
    colis.setActive(venue === 'coliseum'); // [coliseum]
    LIGHT[venue](); // [env] no environment maps to swap
    if (kitChange) teamsKey = null; // rebuild the athletes in the right kit [coliseum]
  }

  function keyOf(teams) {
    if (!Array.isArray(teams)) return null;
    return teams.map((t) => (t ? `${t.id}:${t.name}:${t.style}:${t.colors && t.colors.primary}` : '-')).join('|') + '|' + (venue === 'beach' ? 'beach' : 'indoor') + '|' + (quality === 'low' ? 'lo' : 'hi'); // [coliseum] kit key
  }

  function handleEvents(events) {
    if (!Array.isArray(events) || events.length === 0) {
      eventSig = '';
      return;
    }
    let sig = '';
    for (const e of events) sig += `${e && e.type}:${e && e.kind}:${e && e.x}:${e && e.z}:${e && e.team};`;
    if (sig === eventSig) return; // same step rendered twice
    eventSig = sig;
    fx.handle(events);
    for (const e of events) if (e && e.type === 'point') { excite = 1; bench.onPoint(e.team); } // [bench] the benches react
    for (const e of events) if (e && e.type === 'match' && venue === 'coliseum') colis.celebrate({ team: e.team }); // [coliseum] the final is won
    for (const e of events) if (e && e.type === 'match' && venue === 'beach' && finalsOn) arena.beachCelebrate?.(); // [sand] Tour Finals won: confetti over the court
  }

  function updateCamera(state, view, dt) {
    const side = view && view.side === 1 ? 1 : 0;
    const zs = side === 1 ? -1 : 1;
    const b = state && state.ball;
    const ballOn = b && b.visible !== false;
    let nearZ = -99, ballZ = 0, ctrlZ = null;
    if (ballOn) { nearZ = (Number(b.z) || 0) * zs; ballZ = nearZ; }
    const ctrl = (view && view.controlled) || [];
    for (const id of ctrl) {
      const p = playersById.get(id);
      if (p) { const pz = (Number(p.z) || 0) * zs; nearZ = Math.max(nearZ, pz); ctrlZ = ctrlZ === null ? pz : Math.max(ctrlZ, pz); }
    }
    // lean the view toward the action: between the ball and the player you control
    // big court (cfg.bigCourt): everything is 20% further, so the camera sits back and up by the same share
    const ck = arena.courtSize && arena.courtSize.big ? 1.2 : 1, halfL = 9 * ck;
    const focus = ctrlZ === null ? clamp(ballZ, -halfL, halfL) * 0.5 : (clamp(ballZ, -halfL, halfL) * 0.45 + ctrlZ * 0.55);
    const lean = clamp(focus * 0.42, -2.6, 2.6);
    // pull back a little when the action is at (or behind) our own end line, e.g. our serve
    const dolly = sstep(6 * ck, 12 * ck, nearZ);
    const follow = ballOn ? clamp((Number(b.x) || 0) * CAM.followX, -CAM.maxFollow, CAM.maxFollow) : 0;
    wantPos.set(follow * 0.6, CAM.pos.y * ck + 1.2 * dolly, zs * (CAM.pos.z * ck + lean * 0.35 + 3 * dolly));
    wantTgt.set(follow, CAM.target.y - 0.3 * dolly, zs * (CAM.target.z * ck + lean + 1.0 * dolly));
    const back = ctrlZ === null ? 0 : clamp(ctrlZ - 9.9 * ck, 0, 2.8); // [jumpserve] you are deep behind the end line (a jump-serve setup): slide the view back with you
    if (back > 0) { wantPos.z += zs * back; wantTgt.z += zs * back; }
    const crane = colis.cameraOverride(); // [coliseum] slow crane over the bowl while the champions celebrate
    if (crane) { wantPos.copy(crane.pos); wantTgt.copy(crane.tgt); } // [coliseum]
    if (!camReady) {
      camPos.copy(wantPos);
      camTgt.copy(wantTgt);
      camReady = true;
    } else {
      camPos.lerp(wantPos, 1 - Math.exp(-dt * 3));
      camTgt.lerp(wantTgt, 1 - Math.exp(-dt * 4));
    }
    camera.position.copy(camPos);
    const shake = clamp(Number(view && view.camShake) || 0, 0, 1);
    if (shake > 0) {
      const a = shake * 0.16;
      tmpV.set(
        Math.sin(time * 47.3) * a + Math.sin(time * 23.1) * a * 0.5,
        Math.sin(time * 53.7 + 1.3) * a,
        Math.sin(time * 39.9 + 2.1) * a * 0.5,
      );
      camera.position.add(tmpV);
      tmpV.multiplyScalar(0.5).add(camTgt);
      camera.lookAt(tmpV);
    } else {
      camera.lookAt(camTgt);
    }
    camera.updateMatrixWorld();
  }

  function render(state, view, dt) {
    autoTune(Number(dt));
    dt = clamp(Number(dt) || 1 / 60, 0, 0.1);
    time += dt;
    // cheap safety net in case resize() was not called after a layout change
    if (++frameNo % 30 === 0) {
      const m = measure();
      if (Math.round(m.w) !== cssW || Math.round(m.h) !== cssH) resize();
    }

    if (state) {
      setVenue(state.cfg?.beach ? 'beach' : (state.cfg?.venue === 'coliseum' ? 'coliseum' : 'indoor')); // [coliseum] cfg.venue
      finalsOn = !!(state.cfg?.beach && state.cfg?.venue === 'finals'); arena.setBeachFinals?.(finalsOn); // [sand] the sand tour's Tour Finals stadium
      colis.setTitles?.(state.cfg?.eventTitle, state.cfg?.eventSub); arena.setBeachTitle?.(finalsOn ? state.cfg?.eventTitle : null); // [intl] event name on the banners (default: unchanged)
      arena.setNetHeight(netHeight(state.cfg?.division));
    }
    if (state) { const big = !!(state.cfg && state.cfg.bigCourt && !state.cfg.beach); if (arena.courtSize && arena.courtSize.big !== big) { arena.setCourtSize(big, big ? 5.4 : 4.5, big ? 10.8 : 9, big ? 1 + 2 * (10.8 - 1) / 8 : 3); refState.x = REF_STAND.x + arena.courtSize.standDx; } }
    if (state) syncBrands(state.cfg && state.cfg.brands); // [deals]
    if (state && Array.isArray(state.teams)) {
      const k = keyOf(state.teams);
      if (k !== teamsKey) setTeams(state.teams);
    }

    // players
    playersById.clear();
    const court = arena.courtSize && arena.courtSize.big ? BIG_COURT : REG_COURT; // [bench]
    const players = (state && Array.isArray(state.players)) ? state.players : [];
    for (const a of athletes) if (a) a.root.visible = false;
    const b = state && state.ball;
    blobs.begin();
    for (const p of players) {
      if (!p) continue;
      playersById.set(p.id, p);
      const a = athletes[p.id];
      if (!a) continue;
      if (venue === 'beach' && p.onCourt === false) { bench.skip(p); continue; } // beach: only the pairs are drawn [bench]
      a.root.visible = true;
      if (venue === 'beach') a.update(p, dt, b); // [bench]
      else bench.drive(p, a, dt, b, court); // [bench] off court: walk to a seat on the fixed bench and sit
      blobs.add(a.root.position.x, a.root.position.z, Number(p.y) || 0, 0.85 * a.scale);
    }
    refState.animT = time;
    referee.update(refState, dt, b);
    blobs.end();

    handleEvents(state && state.events);
    excite = Math.max(0, excite - dt * 0.35);

    updateCamera(state, view, dt);
    ball.update(b, dt, camera);
    helpers.update(view, playersById, time);
    markers.update(view, playersById, athletes, state, camera, time); // [chars]
    fx.update(dt, camera);
    bench.update(dt, time, state, camera); // [bench] seated reserves (after the camera: bench culling)
    arena.update(time, { excite, camZ: camera.position.z }); // [bench] benches stay put
    colis.update(time, dt, { excite, phase: state && state.phase, state, camera }); // [coliseum]

    renderer.render(scene, camera);
  }

  const projV = new THREE.Vector3();
  function project(x, y, z) {
    projV.set(Number(x) || 0, Number(y) || 0, Number(z) || 0).project(camera);
    const visible = projV.z > -1 && projV.z < 1 && Math.abs(projV.x) <= 1 && Math.abs(projV.y) <= 1;
    return { x: (projV.x + 1) * 0.5 * cssW, y: (1 - projV.y) * 0.5 * cssH, visible };
  }

  function applyQuality(q) {
    if ((q === 'low') !== (quality === 'low')) teamsKey = null; // rebuild the athletes at the other detail level
    quality = q;
    const T = TIERS[quality];
    renderer.shadowMap.enabled = T.shadows;
    renderer.shadowMap.type = T.soft ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    sun.castShadow = T.shadows;
    if (sun.shadow.mapSize.x !== T.shadowSize) {
      sun.shadow.mapSize.set(T.shadowSize, T.shadowSize);
      if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
    }
    for (const a of athletes) if (a) a.setShadows(T.shadows);
    referee.setShadows(T.shadows);
    arena.setQuality(quality);
    colis.setQuality(quality); // [coliseum]
    bench.setQuality(quality); // [bench]
    blobs.setQuality(quality);
    markers.setQuality(quality); ball.setQuality(quality); referee.setOutlines(quality !== 'low'); // [chars]
    // materials must recompile when shadows are switched
    scene.traverse((o) => {
      const m = o.material;
      if (Array.isArray(m)) m.forEach((mm) => { mm.needsUpdate = true; });
      else if (m) m.needsUpdate = true;
    });
    perf.n = perf.slow = 0;
    resize();
  }

  /** 'low' | 'medium' | 'high' | 'auto' (auto: start high, step down while frames are slow) */
  function setQuality(q) {
    autoQ = q === 'auto';
    applyQuality(autoQ ? (opts.lowEnd ? 'medium' : 'high') : tierOf(q));
  }

  // auto quality: after 150 frames in a row (2.5 s at 60 Hz) where most took over 26 ms,
  // drop one tier. Never steps back up (no flicker between tiers).
  const perf = { n: 0, slow: 0, skip: 90 };
  function autoTune(rawDt) {
    if (!autoQ || quality === 'low') return;
    if (perf.skip > 0) { perf.skip--; return; } // shader compiles, first frames
    if (!(rawDt > 0) || rawDt > 0.25) return;  // tab switches, pauses
    perf.n++;
    if (rawDt > 0.026) perf.slow++;
    if (perf.n < 150) return;
    const drop = perf.slow > perf.n * 0.6;
    perf.n = perf.slow = 0;
    if (drop) {
      applyQuality(TIER_ORDER[Math.min(TIER_ORDER.length - 1, TIER_ORDER.indexOf(quality) + 1)]);
      perf.skip = 90;
    }
  }

  function dispose() {
    disposeAthletes();
    referee.dispose();
    arena.dispose();
    colis.dispose(); // [coliseum]
    bench.dispose(); // [bench]
    ball.dispose();
    helpers.dispose();
    markers.dispose(); // [chars]
    fx.dispose();
    blobs.dispose();
    bodyMaterial.dispose();
    renderer.dispose();
  }

  resize();

  return {
    setTeams,
    render,
    resize,
    project,
    setQuality,
    setVenue,
    // extras (not required by INTERFACE.md)
    celebrate: (o) => colis.celebrate(o || {}), // [coliseum] confetti + fireworks (+ crane in the coliseum); { team, crane }
    getVenue: () => venue, // [coliseum]
    bench, // [bench] reserves / walkers (tests)
    dispose,
    getQuality: () => quality,
    isAutoQuality: () => autoQ,
    three: { renderer, scene, camera },
  };
}
