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

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const sstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

// Quality tiers. 'auto' starts at high (medium when opts.lowEnd) and steps down if frames run slow.
const TIERS = {
  low: { pixelCap: 1.5, shadows: false, shadowSize: 1024, soft: false },
  medium: { pixelCap: 1.75, shadows: true, shadowSize: 1024, soft: false },
  high: { pixelCap: 2, shadows: true, shadowSize: 2048, soft: true },
};
const TIER_ORDER = ['high', 'medium', 'low'];
const tierOf = (q) => (q === 'low' || q === 'medium' ? q : 'high');

function bakeEnv(renderer, env, disposables, blur) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(env, blur);
  pmrem.dispose();
  for (const d of disposables) d.dispose();
  return rt;
}

function buildEnvironment(renderer) {
  // A tiny "arena" for reflections: dark bowl, a ring of bright light banks above the court,
  // dim stands and a few coloured boards. The glossy court picks the light banks up as soft streaks.
  const env = new THREE.Scene();
  const disposables = [];
  const keep = (x) => { disposables.push(x); return x; };
  const room = new THREE.Mesh(keep(new THREE.BoxGeometry(44, 18, 54)),
    keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(0.035, 0.05, 0.08), side: THREE.BackSide })));
  room.position.y = 8;
  env.add(room);
  // stands: a warm-grey band all around at crowd height
  const standMat = keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(0.16, 0.15, 0.16), side: THREE.DoubleSide }));
  for (const [w, x, z, ry] of [[40, 0, -24, 0], [40, 0, 24, Math.PI], [50, -20, 0, Math.PI / 2], [50, 20, 0, -Math.PI / 2]]) {
    const m = new THREE.Mesh(keep(new THREE.PlaneGeometry(w, 5)), standMat);
    m.position.set(x, 2.5, z);
    m.rotation.y = ry;
    env.add(m);
  }
  // LED board strip
  const boardMat = keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 0.35, 0.15) }));
  for (const [w, x, z, ry] of [[19, 0, -14.6, 0], [19, 0, 14.6, Math.PI], [26, -9.6, 0, Math.PI / 2], [26, 9.6, 0, -Math.PI / 2]]) {
    const m = new THREE.Mesh(keep(new THREE.PlaneGeometry(w, 0.9)), boardMat);
    m.position.set(x, 0.5, z);
    m.rotation.y = ry;
    env.add(m);
  }
  // light banks: rows of bright panels on two trusses along the court and over both ends
  const panelGeo = keep(new THREE.PlaneGeometry(3.2, 1.4));
  const panelMat = keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(16, 15, 13.5), side: THREE.DoubleSide }));
  const addPanel = (x, y, z, rx, ry) => {
    const p = new THREE.Mesh(panelGeo, panelMat);
    p.position.set(x, y, z);
    p.rotation.set(rx, ry, 0, 'YXZ');
    env.add(p);
  };
  for (const sx of [-1, 1]) for (let j = -2; j <= 2; j++) addPanel(sx * 11, 13, j * 5.5, Math.PI / 2 - 0.5, 0);
  for (const sz of [-1, 1]) for (let i = -2; i <= 2; i++) addPanel(i * 4.5, 12.5, sz * 17, Math.PI / 2 - 0.6, sz > 0 ? 0 : Math.PI);
  // soft overhead glow
  const glow = new THREE.Mesh(keep(new THREE.PlaneGeometry(30, 34)),
    keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 0.48, 0.45), side: THREE.DoubleSide })));
  glow.rotation.x = Math.PI / 2;
  glow.position.y = 16.8;
  env.add(glow);
  return bakeEnv(renderer, env, disposables, 0.035);
}

function buildBeachEnvironment(renderer) {
  // open sky: bright blue dome, hazy horizon, sea below, a hot sun
  const env = new THREE.Scene();
  const disposables = [];
  const keep = (x) => { disposables.push(x); return x; };
  const sky = new THREE.SphereGeometry(60, 24, 12);
  const pa = sky.attributes.position;
  const col = new Float32Array(pa.count * 3);
  const top = new THREE.Color(0.18, 0.42, 0.95), hor = new THREE.Color(0.85, 0.92, 1.0), sea = new THREE.Color(0.05, 0.22, 0.3);
  const c = new THREE.Color();
  for (let i = 0; i < pa.count; i++) {
    const y = pa.getY(i) / 60;
    if (y >= 0) c.copy(hor).lerp(top, Math.pow(y, 0.6));
    else c.copy(hor).lerp(sea, Math.min(1, -y * 6));
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  sky.setAttribute('color', new THREE.BufferAttribute(col, 3));
  env.add(new THREE.Mesh(keep(sky), keep(new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide }))));
  const sun = new THREE.Mesh(keep(new THREE.SphereGeometry(3, 12, 8)), keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(60, 55, 45) })));
  sun.position.set(14, 48, 26);
  env.add(sun);
  const sand = new THREE.Mesh(keep(new THREE.CircleGeometry(30, 24)), keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(0.55, 0.42, 0.28) })));
  sand.rotation.x = -Math.PI / 2;
  sand.position.y = -0.5;
  env.add(sand);
  return bakeEnv(renderer, env, disposables, 0.04);
}

// ---------------------------------------------------------------------------
// Floor reflections (high quality, indoor only). Every athlete (and the ball) is drawn a second
// time mirrored under the lacquered floor, added on top of it with a low opacity that fades with
// depth. The copies share the athletes' geometry and skeletons, only test against the floor
// (depthFunc Greater, drawn right after the floors and before everything else) and cast no shadows.
// ---------------------------------------------------------------------------
const MIRROR = new THREE.Matrix4().makeScale(1, -1, 1);
const REFL_OPACITY = 0.16;

function reflectionMaterial(src) {
  const m = src.clone();
  m.blending = THREE.AdditiveBlending;
  m.transparent = false;     // stays in the opaque list, so renderOrder puts it right after the floors
  m.depthWrite = false;
  m.depthFunc = THREE.GreaterDepth;
  m.opacity = REFL_OPACITY;
  m.fog = false;
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('void main() {', 'varying float vReflY;\nvoid main() {')
      .replace('#include <project_vertex>', '#include <project_vertex>\n  vReflY = (modelMatrix * vec4(transformed, 1.0)).y;');
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', 'varying float vReflY;\nvoid main() {')
      .replace('#include <dithering_fragment>', '#include <dithering_fragment>\n  gl_FragColor.a *= clamp(1.0 + vReflY * 0.6, 0.0, 1.0);');
  };
  m.customProgramCacheKey = () => 'floor-reflection';
  return m;
}

function createReflections(scene) {
  const group = new THREE.Group();
  group.name = 'floor-reflections';
  scene.add(group);
  let items = [];
  const mats = new Map(); // source material -> reflection material
  const matFor = (src) => {
    let m = mats.get(src);
    if (!m) { m = reflectionMaterial(src); mats.set(src, m); }
    return m;
  };
  let ballItem = null;

  function clear() {
    for (const it of items) { group.remove(it.m1, it.m2); }
    items = [];
    for (const [src, m] of mats) if (!ballItem || src !== ballItem.src) { m.dispose(); mats.delete(src); }
  }
  function setAthletes(list) {
    clear();
    for (const a of list) {
      if (!a) continue;
      const [sk, torso] = a.meshes;
      const m1 = new THREE.SkinnedMesh(sk.geometry, matFor(sk.material));
      // Detached bind with the original bind matrix B: world = matrixWorld * B^-1 * bones * B * v, so a
      // fixed matrix of MIRROR * B gives exactly the mirrored pose, whatever the bones do. (Passing B
      // explicitly also keeps bind() from recomputing the shared skeleton's bone inverses.)
      m1.bindMode = 'detached';
      m1.bind(sk.skeleton, sk.bindMatrix);
      const m2 = new THREE.Mesh(torso.geometry, matFor(torso.material));
      for (const m of [m1, m2]) {
        m.matrixAutoUpdate = false;
        m.frustumCulled = false;
        m.renderOrder = -1;
        m.visible = false;
        group.add(m);
      }
      m1.matrix.multiplyMatrices(MIRROR, sk.bindMatrix);
      m1.matrixWorldNeedsUpdate = true;
      items.push({ a, sk, torso, m1, m2 });
    }
  }
  function setBall(mesh) {
    const m = new THREE.Mesh(mesh.geometry, matFor(mesh.material));
    m.matrixAutoUpdate = false;
    m.frustumCulled = false;
    m.renderOrder = -1;
    group.add(m);
    ballItem = { src: mesh.material, mesh, m };
  }
  function sync(ballVisible) {
    for (const it of items) {
      const vis = it.a.root.visible && it.a.anim !== 'bench'; // bench players stand off the court
      it.m1.visible = it.m2.visible = vis;
      if (!vis) continue;
      it.a.root.updateMatrixWorld(true); // the athlete sets its final height after its own update
      it.m2.matrix.multiplyMatrices(MIRROR, it.torso.matrixWorld);
      it.m2.matrixWorldNeedsUpdate = true;
    }
    if (ballItem) {
      ballItem.m.visible = !!ballVisible;
      if (ballVisible) {
        ballItem.mesh.updateWorldMatrix(true, false);
        ballItem.m.matrix.multiplyMatrices(MIRROR, ballItem.mesh.matrixWorld);
        ballItem.m.matrixWorldNeedsUpdate = true;
      }
    }
  }
  function dispose() {
    clear();
    for (const m of mats.values()) m.dispose();
    mats.clear();
    scene.remove(group);
  }
  return { group, setAthletes, setBall, sync, dispose };
}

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
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = TIERS[quality].shadows;
  renderer.shadowMap.type = TIERS[quality].soft ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 4);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0b1626');
  scene.fog = new THREE.Fog('#0b1626', 40, 80);

  let envRT = null;
  let beachEnvRT = null;
  try {
    envRT = buildEnvironment(renderer);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.6;
  } catch (e) {
    envRT = null; // reflections are optional
  }

  const camera = new THREE.PerspectiveCamera(CAM.baseFov, 16 / 9, 0.5, 140);
  camera.position.set(0, CAM.pos.y, CAM.pos.z);
  camera.lookAt(0, CAM.target.y, CAM.target.z);
  camera.updateMatrixWorld();

  // ---------------------------------------------------------------- lights
  const hemi = new THREE.HemisphereLight('#e4ecff', '#3a2a1e', 1.3);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#fff3df', 2.7);
  sun.position.set(4, 22, 7);
  sun.target.position.set(0, 0, 0);
  sun.shadow.mapSize.set(TIERS[quality].shadowSize, TIERS[quality].shadowSize);
  const sc = sun.shadow.camera;
  sc.left = -12; sc.right = 12; sc.top = 14; sc.bottom = -14; sc.near = 2; sc.far = 50;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  sun.shadow.radius = 2.5;
  sun.castShadow = TIERS[quality].shadows;
  scene.add(sun, sun.target);
  const fill = new THREE.DirectionalLight('#bcd4ff', 0.8);
  fill.position.set(-6, 12, -10);
  scene.add(fill);
  // Indoor: bright, slightly cool overhead banks, short soft shadows. Beach: hot low-ish sun from one
  // side, blue sky fill, warm bounce from the sand, longer crisper shadows.
  const LIGHT = {
    indoor() {
      scene.background.set('#0a121e');
      scene.fog.color.set('#0a121e');
      scene.fog.near = 40; scene.fog.far = 80;
      hemi.color.set('#e6edff'); hemi.groundColor.set('#4a3524'); hemi.intensity = 1.15;
      sun.color.set('#fff4e2'); sun.intensity = 2.9; sun.position.set(4, 22, 7);
      fill.color.set('#c4d6ff'); fill.intensity = 0.75; fill.position.set(-6, 12, -10);
      sun.shadow.radius = 2.5;
    },
    beach() {
      scene.background.set('#9cc6e8');
      scene.fog.color.set('#bcd8ec');
      scene.fog.near = 45; scene.fog.far = 120;
      hemi.color.set('#9cc8ff'); hemi.groundColor.set('#b88f5c'); hemi.intensity = 1.05;
      sun.color.set('#ffecd0'); sun.intensity = 2.75; sun.position.set(9, 20, 9);
      fill.color.set('#ffe2b8'); fill.intensity = 0.45; fill.position.set(-5, 6, -8);
      sun.shadow.radius = 1.5;
    },
  };
  LIGHT.indoor();

  // ---------------------------------------------------------------- world
  const arena = buildArena({ quality, anisotropy });
  scene.add(arena.group);

  const bodyMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0, envMapIntensity: 0.6 });
  const athleteGroup = new THREE.Group();
  scene.add(athleteGroup);
  let athletes = [];      // index = player id (team * 7 + roster index)
  let teamsKey = null;
  let venue = 'indoor';   // 'beach' for the 2v2 mode (state.cfg.beach)

  const referee = new Athlete({ team: REF_TEAM, player: REF_PLAYER, libero: false, bodyMaterial, seed: 3.3 });
  referee.setShadows(TIERS[quality].shadows);
  scene.add(referee.root);
  const refState = { x: REF_STAND.x, y: REF_STAND.y, z: REF_STAND.z, face: Math.PI / 2, anim: 'idle', animT: 0, speed: 0, grounded: true };

  const ball = createBall();
  scene.add(ball.group);
  const refl = createReflections(scene);
  refl.setBall(ball.mesh);
  const reflOn = () => quality === 'high' && venue !== 'beach';
  refl.group.visible = reflOn();
  const helpers = createHelpers();
  scene.add(helpers.group);
  const fx = createFx();
  scene.add(fx.group);
  const blobs = createPlayerBlobs(16);
  blobs.setQuality(quality);
  scene.add(blobs.mesh);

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
  const benchSpots = [null, null];
  const benchAcc = [{ x: 0, z: 0, n: 0 }, { x: 0, z: 0, n: 0 }];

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
      return;
    }
    for (let t = 0; t < 2; t++) {
      const team = teams[t] || {};
      const roster = Array.isArray(team.roster) ? team.roster : [];
      for (let i = 0; i < 7; i++) {
        let player = roster[i] || { num: i + 1, look: {} };
        if (venue === 'beach') player = beachLook(player);
        const id = t * 7 + i;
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
    refl.setAthletes(athletes);
    teamsKey = keyOf(teams);
  }

  // Beach kit: tank tops, no kneepads, bare feet.
  function beachLook(player) {
    const look = player.look || {};
    const skin = SKIN_TONES[clamp(Math.round(look.skin ?? 2), 0, 5)];
    return { ...player, look: { ...look, sleeves: 'tank', kneepads: skin, barefoot: true } };
  }

  function setVenue(v) {
    const b = v === 'beach';
    if ((venue === 'beach') === b) return;
    venue = b ? 'beach' : 'indoor';
    arena.setVenue(venue);
    if (b && !beachEnvRT) { try { beachEnvRT = buildBeachEnvironment(renderer); } catch (e) { beachEnvRT = null; } }
    const env = b ? beachEnvRT : envRT;
    if (env) scene.environment = env.texture;
    scene.environmentIntensity = b ? 0.75 : 0.6;
    LIGHT[venue]();
    teamsKey = null; // rebuild the athletes in the right kit
  }

  function keyOf(teams) {
    if (!Array.isArray(teams)) return null;
    return teams.map((t) => (t ? `${t.id}:${t.name}:${t.style}:${t.colors && t.colors.primary}` : '-')).join('|') + '|' + venue + '|' + (quality === 'low' ? 'lo' : 'hi');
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
    for (const e of events) if (e && e.type === 'point') excite = 1;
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
      setVenue(state.cfg?.beach ? 'beach' : 'indoor');
      arena.setNetHeight(netHeight(state.cfg?.division));
    }
    if (state) { const big = !!(state.cfg && state.cfg.bigCourt && !state.cfg.beach); if (arena.courtSize && arena.courtSize.big !== big) { arena.setCourtSize(big, big ? 5.4 : 4.5, big ? 10.8 : 9, big ? 1 + 2 * (10.8 - 1) / 8 : 3); refState.x = REF_STAND.x + arena.courtSize.standDx; } }
    if (state && Array.isArray(state.teams)) {
      const k = keyOf(state.teams);
      if (k !== teamsKey) setTeams(state.teams);
    }

    // players
    playersById.clear();
    benchAcc[0].n = benchAcc[1].n = 0;
    benchAcc[0].x = benchAcc[1].x = benchAcc[0].z = benchAcc[1].z = 0;
    const players = (state && Array.isArray(state.players)) ? state.players : [];
    for (const a of athletes) if (a) a.root.visible = false;
    const b = state && state.ball;
    blobs.begin();
    for (const p of players) {
      if (!p) continue;
      playersById.set(p.id, p);
      const a = athletes[p.id];
      if (!a) continue;
      if (venue === 'beach' && p.onCourt === false) continue; // beach: only the pairs are drawn
      a.root.visible = true;
      a.update(p, dt, b);
      blobs.add(a.root.position.x, a.root.position.z, Number(p.y) || 0, 0.85 * a.scale);
      if (p.onCourt === false && (p.team === 0 || p.team === 1)) {
        const acc = benchAcc[p.team];
        acc.x += Number(p.x) || 0;
        acc.z += Number(p.z) || 0;
        acc.n++;
      }
    }
    for (let t = 0; t < 2; t++) {
      const acc = benchAcc[t];
      if (acc.n > 0) {
        const mx = acc.x / acc.n;
        const mz = acc.z / acc.n;
        const out = Math.abs(mx) > 0.5 ? Math.sign(mx) : 1;
        benchSpots[t] = { x: mx + out * 0.9, z: mz };
      } else {
        benchSpots[t] = null;
      }
    }
    refState.animT = time;
    referee.update(refState, dt, b);
    blobs.end();

    handleEvents(state && state.events);
    excite = Math.max(0, excite - dt * 0.35);

    updateCamera(state, view, dt);
    ball.update(b, dt, camera);
    refl.group.visible = reflOn();
    if (refl.group.visible) refl.sync(b && b.visible !== false);
    helpers.update(view, playersById, time);
    fx.update(dt, camera);
    arena.update(time, { excite, camZ: camera.position.z, benchSpots });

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
    blobs.setQuality(quality);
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
    refl.dispose();
    arena.dispose();
    ball.dispose();
    helpers.dispose();
    fx.dispose();
    blobs.dispose();
    bodyMaterial.dispose();
    if (envRT) envRT.dispose();
    if (beachEnvRT) beachEnvRT.dispose();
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
    dispose,
    getQuality: () => quality,
    isAutoQuality: () => autoQ,
    three: { renderer, scene, camera },
  };
}
