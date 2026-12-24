// Spikeline Volleyball renderer: ball (with its crisp ground shadow and speed-line trail),
// on-floor helpers (landing marker, aim reticle) and short-lived comic-pop hit / floor effects.
// The "your player" markers (ring, chevron, reach ring, drop line, edge arrow) live in markers.js.
// Look: "Sunset Arcade" (STYLE.md): cel-shaded, ink outlines, palette colours.

import * as THREE from '../../lib/three.module.min.js';
import { radialTexture, makeCanvas, toTexture } from './textures.js';
import { toonMaterial, outlineMaterial, watchOutline, PALETTE } from './toon.js';

const BALL_R = 0.105;          // physics radius (sim)
export const VIS_R = 0.14;     // drawn a third bigger so it reads on a phone
const TRAIL_N = 11;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const sstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

// ---------------------------------------------------------------------------
// Ball texture: chunky three-panel ball in cream, coral and yellow with thick ink seams
// ---------------------------------------------------------------------------
function hexRgb(h) {
  const s = new THREE.Color(h).getHex();
  return [(s >> 16) & 255, (s >> 8) & 255, s & 255];
}

export function toonBallTexture() {
  const W = 256;
  const H = 128;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  const img = g.createImageData(W, H);
  const d = img.data;
  const cream = hexRgb(PALETTE.cream);
  const coral = hexRgb(PALETTE.coral);
  const sun = hexRgb(PALETTE.sun);
  const ink = hexRgb(PALETTE.ink);
  // per cube face (dominant axis + sign): colours of its three strips
  const faces = [
    [coral, cream, sun], [sun, cream, coral],
    [cream, coral, cream], [cream, sun, cream],
    [sun, cream, coral], [coral, cream, sun],
  ];
  for (let py = 0; py < H; py++) {
    const phi = (py + 0.5) / H * Math.PI;
    for (let px = 0; px < W; px++) {
      const theta = (px + 0.5) / W * Math.PI * 2;
      // match SphereGeometry: x = -cos(theta) sin(phi), y = cos(phi), z = sin(theta) sin(phi)
      const p = [-Math.cos(theta) * Math.sin(phi), Math.cos(phi), Math.sin(theta) * Math.sin(phi)];
      const ax = [Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2])];
      let a = 0;
      if (ax[1] > ax[a]) a = 1;
      if (ax[2] > ax[a]) a = 2;
      const sign = p[a] >= 0 ? 0 : 1;
      const b = (a + 1 + sign) % 3;
      const cAx = 3 - a - b;
      const pa = ax[a];
      let t = p[b] / pa;
      const s = p[cAx] / pa;
      t += 0.2 * Math.sin(s * 2.2);
      const strip = t < -0.36 ? 0 : t < 0.36 ? 1 : 2;
      let col = faces[a * 2 + sign][strip];
      const edgeStrip = Math.min(Math.abs(t + 0.36), Math.abs(t - 0.36));
      const edgeFace = 1 - Math.max(Math.abs(p[b] / pa), Math.abs(s));
      if (edgeStrip < 0.05 || edgeFace < 0.04) col = ink;
      const o = (py * W + px) * 4;
      d[o] = col[0]; d[o + 1] = col[1]; d[o + 2] = col[2]; d[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return toTexture(c);
}

/** Crisp ink disc with a thin cream rim. */
function discTexture(rgb = '27,16,51') {
  const S = 128;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  g.clearRect(0, 0, S, S);
  // thin cream rim so the disc still reads over a dark floor (free zone, night sand)
  g.fillStyle = PALETTE.cream;
  g.beginPath(); g.arc(S / 2, S / 2, S * 0.48, 0, Math.PI * 2); g.fill();
  g.fillStyle = `rgb(${rgb})`;
  g.beginPath(); g.arc(S / 2, S / 2, S * 0.445, 0, Math.PI * 2); g.fill();
  return toTexture(c);
}

/** Speed lines along the trail: a thick yellow core and two thin cream streaks. */
function streakTexture() {
  const W = 8;
  const H = 64;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  g.clearRect(0, 0, W, H);
  g.fillStyle = PALETTE.cream;
  g.fillRect(0, 4, W, 6);
  g.fillRect(0, H - 10, W, 6);
  g.fillStyle = PALETTE.sun;
  g.fillRect(0, 22, W, 20);
  return toTexture(c, { mipmaps: false });
}

// ---------------------------------------------------------------------------
// Ball
// ---------------------------------------------------------------------------
export function createBall() {
  const group = new THREE.Group();
  const tex = toonBallTexture();
  tex.anisotropy = 4;
  const geo = new THREE.SphereGeometry(VIS_R, 24, 14);
  const material = toonMaterial({ map: tex, rimStrength: 0.3, shadow: [0.68, 0.62, 0.8] });
  const ball = new THREE.Mesh(geo, material);
  group.add(ball);
  // ink hull (Medium / High)
  const hullGeo = new THREE.SphereGeometry(VIS_R, 16, 10);
  const hullMat = outlineMaterial(PALETTE.ink, 2.2, 0.012, 0.05);
  const hull = watchOutline(new THREE.Mesh(hullGeo, hullMat));
  ball.add(hull);

  // ground shadow: a crisp ink disc straight under the ball, bigger and darker as the ball comes down
  const shTex = discTexture();
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: shTex, color: '#ffffff', transparent: true, depthWrite: false, toneMapped: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  );
  shadow.renderOrder = 2;
  group.add(shadow);

  // trail: a short camera-facing ribbon of speed lines through the last positions
  const tPos = new Float32Array(TRAIL_N * 2 * 3);
  const tCol = new Float32Array(TRAIL_N * 2 * 4);
  const tUv = new Float32Array(TRAIL_N * 2 * 2);
  const tIdx = [];
  for (let i = 0; i < TRAIL_N - 1; i++) {
    const a = i * 2;
    tIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  for (let i = 0; i < TRAIL_N; i++) {
    tUv[i * 4] = i / (TRAIL_N - 1); tUv[i * 4 + 1] = 0;
    tUv[i * 4 + 2] = i / (TRAIL_N - 1); tUv[i * 4 + 3] = 1;
  }
  const tGeo = new THREE.BufferGeometry();
  tGeo.setAttribute('position', new THREE.BufferAttribute(tPos, 3).setUsage(THREE.DynamicDrawUsage));
  tGeo.setAttribute('color', new THREE.BufferAttribute(tCol, 4).setUsage(THREE.DynamicDrawUsage));
  tGeo.setAttribute('uv', new THREE.BufferAttribute(tUv, 2));
  tGeo.setIndex(tIdx);
  const trailTex = streakTexture();
  const trail = new THREE.Mesh(tGeo, new THREE.MeshBasicMaterial({
    map: trailTex, vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
  }));
  trail.frustumCulled = false;
  trail.renderOrder = 4;
  group.add(trail);
  const trailTint = [new THREE.Color(PALETTE.coral), new THREE.Color('#ffffff')];

  const hist = [];
  for (let i = 0; i < TRAIL_N; i++) hist.push(new THREE.Vector3());
  let histFill = 0;
  let trailAlpha = 0;
  const last = new THREE.Vector3();
  let hasLast = false;
  const axis = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const toCam = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const side = new THREE.Vector3();
  const tc = new THREE.Color();

  function update(b, dt, camera) {
    const vis = !!b && b.visible !== false;
    group.visible = vis;
    if (!vis) {
      histFill = 0;
      hasLast = false;
      return;
    }
    const x = Number(b.x) || 0;
    const y = Number(b.y) || 0;
    const z = Number(b.z) || 0;
    // keep the bigger drawn ball from sinking into the floor
    ball.position.set(x, Math.max(y, VIS_R - 0.01), z);

    // spin: rotate about the horizontal axis perpendicular to travel (topspin when spin > 0)
    const vx = Number(b.vx) || 0;
    const vy = Number(b.vy) || 0;
    const vz = Number(b.vz) || 0;
    const speed = Math.hypot(vx, vy, vz);
    const hs = Math.hypot(vx, vz);
    let rate = Number(b.spin);
    if (!Number.isFinite(rate) || rate === 0) rate = speed * 1.6; // gentle default tumble
    if (hs > 0.05) axis.set(-vz / hs, 0, vx / hs);
    else axis.set(1, 0, 0);
    axis.negate();
    q.setFromAxisAngle(axis, rate * dt * (BALL_R / VIS_R));
    ball.quaternion.premultiply(q);

    // ground shadow: ~0.32 m when the ball is high, 0.48 m at the floor; 70% -> 92% ink
    const h = Math.max(0, y);
    const low = 1 - sstep(0.3, 7, h);
    const s = 0.32 + 0.16 * low;
    shadow.position.set(x, 0.012, z);
    shadow.scale.set(s, 1, s);
    shadow.material.opacity = 0.7 + 0.22 * low;

    // trail history (reset on teleports)
    const p = ball.position;
    if (hasLast && p.distanceTo(last) > 3) histFill = 0;
    last.copy(p);
    hasLast = true;
    const tail = hist.pop();
    tail.copy(p);
    hist.unshift(tail);
    histFill = Math.min(TRAIL_N, histFill + 1);

    const want = speed > 11 ? Math.min(1, (speed - 11) / 6 + 0.45) : 0;
    trailAlpha += (want - trailAlpha) * (1 - Math.exp(-dt * 12));
    trail.visible = trailAlpha > 0.02 && histFill > 2;
    if (trail.visible && camera) {
      for (let i = 0; i < TRAIL_N; i++) {
        const hi = Math.min(i, histFill - 1);
        const pt = hist[hi];
        const nx = hist[Math.min(hi + 1, histFill - 1)];
        const pv = hist[Math.max(hi - 1, 0)];
        dir.subVectors(pv, nx);
        if (dir.lengthSq() < 1e-8) dir.set(0, 1, 0);
        toCam.subVectors(camera.position, pt);
        side.crossVectors(dir, toCam).normalize();
        const k = 1 - i / (TRAIL_N - 1);
        const w = VIS_R * (0.55 + 0.45 * k);
        tPos[i * 6] = pt.x + side.x * w;
        tPos[i * 6 + 1] = pt.y + side.y * w;
        tPos[i * 6 + 2] = pt.z + side.z * w;
        tPos[i * 6 + 3] = pt.x - side.x * w;
        tPos[i * 6 + 4] = pt.y - side.y * w;
        tPos[i * 6 + 5] = pt.z - side.z * w;
        // white near the ball (the streak colours show), coral at the tail
        tc.copy(trailTint[0]).lerp(trailTint[1], k);
        const al = k * 0.95 * trailAlpha;
        for (let j = 0; j < 2; j++) {
          const o = i * 8 + j * 4;
          tCol[o] = tc.r; tCol[o + 1] = tc.g; tCol[o + 2] = tc.b; tCol[o + 3] = al;
        }
      }
      tGeo.attributes.position.needsUpdate = true;
      tGeo.attributes.color.needsUpdate = true;
    }
  }

  function setShadows() { /* the ball uses its ground shadow only */ }
  /** Ink hull off on Low. */
  function setQuality(qq) { hull.visible = qq !== 'low'; }

  function dispose() {
    geo.dispose(); material.dispose(); tex.dispose();
    hullGeo.dispose(); hullMat.dispose();
    shadow.geometry.dispose(); shadow.material.dispose(); shTex.dispose();
    tGeo.dispose(); trail.material.dispose(); trailTex.dispose();
  }

  return { group, mesh: ball, shadow, update, setShadows, setQuality, dispose };
}

// ---------------------------------------------------------------------------
// Floor helpers: the optional landing-spot ring (Off by default) and the aim reticle.
// The your-player rings moved to markers.js.
// ---------------------------------------------------------------------------
function reticleTexture() {
  const S = 256;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  g.clearRect(0, 0, S, S);
  g.lineCap = 'round';
  const draw = (col, extra) => {
    g.strokeStyle = col;
    g.lineWidth = 12 + extra;
    g.beginPath(); g.arc(S / 2, S / 2, S * 0.36, 0, Math.PI * 2); g.stroke();
    g.lineWidth = 10 + extra;
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2;
      g.beginPath();
      g.moveTo(S / 2 + Math.cos(a) * S * 0.22, S / 2 + Math.sin(a) * S * 0.22);
      g.lineTo(S / 2 + Math.cos(a) * S * 0.46, S / 2 + Math.sin(a) * S * 0.46);
      g.stroke();
    }
    g.fillStyle = col;
    g.beginPath(); g.arc(S / 2, S / 2, 9 + extra / 2, 0, Math.PI * 2); g.fill();
  };
  draw(PALETTE.ink, 8);
  draw(PALETTE.coral, 0);
  return toTexture(c);
}

export function createHelpers() {
  const group = new THREE.Group();

  // landing marker (optional setting, Off by default)
  const markGeo = new THREE.RingGeometry(0.3, 0.4, 36).rotateX(-Math.PI / 2);
  const markMat = new THREE.MeshBasicMaterial({ color: PALETTE.cream, transparent: true, depthWrite: false, toneMapped: false });
  const marker = new THREE.Group();
  const markRing = new THREE.Mesh(markGeo, markMat);
  const dotTex = radialTexture('255,255,255', 0.9, 0.5);
  const markDot = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.4).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: dotTex, color: PALETTE.coral, transparent: true, depthWrite: false, toneMapped: false }));
  markRing.renderOrder = 5;
  markDot.renderOrder = 5;
  marker.add(markRing, markDot);
  marker.position.y = 0.014;
  group.add(marker);

  // aim reticle (coral with an ink edge)
  const retTex = reticleTexture();
  const reticle = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.1).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: retTex, transparent: true, depthWrite: false, toneMapped: false }));
  reticle.renderOrder = 6;
  reticle.position.y = 0.016;
  group.add(reticle);

  /**
   * @param {object} view    render view (controlled, marker, aim)
   * @param {Map<number,object>} playersById
   * @param {number} t       seconds
   */
  function update(view, playersById, t) {
    const mk = view && view.marker;
    marker.visible = !!mk;
    if (mk) {
      marker.position.x = Number(mk.x) || 0;
      marker.position.z = Number(mk.z) || 0;
      const s = 1 + 0.18 * Math.sin(t * 9);
      markRing.scale.set(s, 1, s);
      markMat.opacity = 0.7 + 0.3 * Math.sin(t * 9);
    }

    const aim = view && view.aim;
    reticle.visible = !!aim;
    if (aim) {
      reticle.position.x = Number(aim.x) || 0;
      reticle.position.z = Number(aim.z) || 0;
      reticle.rotation.y = t * 1.5;
      const s = 1 + 0.06 * Math.sin(t * 10);
      reticle.scale.set(s, 1, s);
    }
  }

  function dispose() {
    markGeo.dispose(); markMat.dispose(); markDot.geometry.dispose(); markDot.material.dispose(); dotTex.dispose();
    reticle.geometry.dispose(); reticle.material.dispose(); retTex.dispose();
  }

  return { group, update, dispose };
}

// ---------------------------------------------------------------------------
// Comic-pop hit bursts and floor puffs
// ---------------------------------------------------------------------------
function starTexture(fill, core, points = 10) {
  const S = 256;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  g.clearRect(0, 0, S, S);
  const star = (ro, ri) => {
    g.beginPath();
    for (let i = 0; i < points * 2; i++) {
      const r = i % 2 ? ri : ro;
      const a = (i / (points * 2)) * Math.PI * 2 - Math.PI / 2;
      const px = S / 2 + Math.cos(a) * r;
      const py = S / 2 + Math.sin(a) * r;
      if (i) g.lineTo(px, py); else g.moveTo(px, py);
    }
    g.closePath();
  };
  g.lineJoin = 'round';
  star(118, 68);
  g.fillStyle = fill; g.fill();
  g.lineWidth = 12; g.strokeStyle = PALETTE.ink; g.stroke();
  star(70, 42);
  g.fillStyle = core; g.fill();
  return toTexture(c);
}

function puffTexture() {
  const S = 128;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  g.clearRect(0, 0, S, S);
  // a ring of chunky cartoon dust balls with an ink edge
  for (const [col, r] of [[PALETTE.ink, 19], ['#ffffff', 14]]) {
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      g.beginPath(); g.arc(S / 2 + Math.cos(a) * 34, S / 2 + Math.sin(a) * 34, r, 0, Math.PI * 2);
      g.fillStyle = col; g.fill();
    }
  }
  return toTexture(c);
}

export function createFx() {
  const group = new THREE.Group();
  const bigTex = starTexture(PALETTE.sun, PALETTE.coral, 10);
  const smallTex = starTexture(PALETTE.cream, PALETTE.sun, 8);
  const puffTex = puffTexture();
  const ringGeo = new THREE.RingGeometry(0.86, 1.0, 32);
  const floorRingGeo = new THREE.RingGeometry(0.8, 1.0, 32).rotateX(-Math.PI / 2);
  const POOL = 14;
  const items = [];
  for (let i = 0; i < POOL; i++) {
    const flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: bigTex, transparent: true, depthWrite: false, toneMapped: false }));
    const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
      color: PALETTE.cream, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    }));
    const floorRing = new THREE.Mesh(floorRingGeo, new THREE.MeshBasicMaterial({
      color: PALETTE.cream, transparent: true, depthWrite: false, toneMapped: false,
    }));
    const dust = new THREE.Sprite(new THREE.SpriteMaterial({ map: puffTex, color: PALETTE.cream, transparent: true, depthWrite: false, toneMapped: false }));
    for (const o of [flash, ring, floorRing, dust]) {
      o.visible = false;
      o.renderOrder = 7;
      group.add(o);
    }
    items.push({ flash, ring, floorRing, dust, life: 0, max: 1, kind: 'hit', size: 1, spin: 0, active: false });
  }
  let next = 0;
  let seed = 1;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

  function take() {
    const it = items[next];
    next = (next + 1) % POOL;
    return it;
  }

  function spawnHit(x, y, z, kind, power) {
    const it = take();
    const big = kind === 'spike' || kind === 'serve' || kind === 'block';
    it.kind = 'hit';
    it.size = (big ? 1.5 : 0.75) * (0.75 + 0.5 * (Number(power) || 0.5));
    it.max = big ? 0.38 : 0.26;
    it.life = 0;
    it.active = true;
    it.spin = (rnd() - 0.5) * 2;
    it.flash.material.map = big ? bigTex : smallTex;
    it.flash.material.rotation = rnd() * Math.PI;
    it.flash.position.set(x, y, z);
    it.ring.position.set(x, y, z);
    it.ring.material.color.set(kind === 'block' ? PALETTE.teal : PALETTE.cream);
    it.flash.visible = true;
    it.ring.visible = big;
    it.floorRing.visible = false;
    it.dust.visible = false;
  }

  function spawnFloor(x, z, inCourt) {
    const it = take();
    it.kind = 'floor';
    it.size = 1;
    it.max = 0.55;
    it.life = 0;
    it.active = true;
    const col = inCourt === false ? PALETTE.coral : PALETTE.cream;
    it.floorRing.position.set(x, 0.015, z);
    it.floorRing.material.color.set(col);
    it.dust.position.set(x, 0.2, z);
    it.dust.material.color.set(col);
    it.flash.visible = false;
    it.ring.visible = false;
    it.floorRing.visible = true;
    it.dust.visible = true;
  }

  function handle(events) {
    if (!Array.isArray(events)) return;
    for (const e of events) {
      if (!e) continue;
      if (e.type === 'hit' && Number.isFinite(e.x)) spawnHit(e.x, Number(e.y) || 0, Number(e.z) || 0, e.kind, e.power);
      else if (e.type === 'floor' && Number.isFinite(e.x)) spawnFloor(e.x, Number(e.z) || 0, e.inCourt);
    }
  }

  function update(dt, camera) {
    for (const it of items) {
      if (!it.active) continue;
      it.life += dt;
      const k = it.life / it.max;
      if (k >= 1) {
        it.active = false;
        it.flash.visible = it.ring.visible = it.floorRing.visible = it.dust.visible = false;
        continue;
      }
      const e = 1 - (1 - k) * (1 - k);
      if (it.kind === 'hit') {
        // pop: overshoot fast, hold, then shrink away (comic timing, no soft glow)
        const pop = k < 0.25 ? 1.15 * sstep(0, 0.25, k) : 1.15 - 0.15 * sstep(0.25, 0.5, k);
        const fs = it.size * pop * (1 - 0.6 * sstep(0.7, 1, k));
        it.flash.scale.set(fs, fs, 1);
        it.flash.material.rotation += it.spin * dt;
        it.flash.material.opacity = 1 - sstep(0.8, 1, k);
        const rs = it.size * (0.25 + 0.75 * e);
        it.ring.scale.set(rs, rs, rs);
        if (camera) it.ring.quaternion.copy(camera.quaternion);
        it.ring.material.opacity = (1 - k) * 0.9;
      } else {
        const rs = 0.25 + 0.85 * e;
        it.floorRing.scale.set(rs, 1, rs);
        it.floorRing.material.opacity = (1 - k) * 0.85;
        const ds = 0.45 + 0.75 * e;
        it.dust.scale.set(ds, ds * 0.7, 1);
        it.dust.material.opacity = 1 - sstep(0.5, 1, k);
      }
    }
  }

  function dispose() {
    bigTex.dispose(); smallTex.dispose(); puffTex.dispose(); ringGeo.dispose(); floorRingGeo.dispose();
    for (const it of items) {
      it.flash.material.dispose(); it.ring.material.dispose(); it.floorRing.material.dispose(); it.dust.material.dispose();
    }
  }

  return { group, handle, update, dispose };
}

// ---------------------------------------------------------------------------
// Soft contact shadows under the athletes (one instanced draw call), tinted ink so they sit in
// the palette and stay clearly softer than the ball's crisp shadow.
// ---------------------------------------------------------------------------
export function createPlayerBlobs(max = 16) {
  const tex = radialTexture('27,16,51', 0.85, 0.5);
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false, opacity: 0.5 });
  const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const mesh = new THREE.InstancedMesh(geo, mat, max);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  mesh.count = 0;
  const m4 = new THREE.Matrix4();
  let n = 0;

  return {
    mesh,
    begin() { n = 0; },
    /** x, z of the player, h = feet height above the floor, size ~ body width */
    add(x, z, h, size = 0.9) {
      if (n >= max) return;
      const s = size * (1 + Math.max(0, h) * 0.25);
      m4.makeScale(s, 1, s);
      m4.setPosition(x, 0.005, z);
      mesh.setMatrixAt(n++, m4);
    },
    end() {
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
    },
    setQuality(q) { mat.opacity = q === 'high' ? 0.35 : 0.55; }, // only High has shadow maps now
    dispose() { tex.dispose(); mat.dispose(); geo.dispose(); mesh.dispose(); },
  };
}
