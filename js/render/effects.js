// Spikeline Volleyball renderer: ball (with blob shadow and motion trail),
// on-floor helpers (controlled-player rings, landing marker, aim reticle) and
// short-lived hit / floor effects.

import * as THREE from '../../lib/three.module.min.js';
import { ballTexture, radialTexture, makeCanvas, toTexture } from './textures.js';

const BALL_R = 0.105;
const TRAIL_N = 14;

// ---------------------------------------------------------------------------
// Ball
// ---------------------------------------------------------------------------
export function createBall() {
  const group = new THREE.Group();
  const tex = ballTexture();
  tex.anisotropy = 4;
  const geo = new THREE.SphereGeometry(BALL_R, 28, 18);
  const material = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.42, metalness: 0, envMapIntensity: 1.1 });
  const ball = new THREE.Mesh(geo, material);
  group.add(ball);

  // blob shadow
  const shTex = radialTexture('0,0,0', 0.75, 0.4);
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: shTex, transparent: true, depthWrite: false, toneMapped: false }),
  );
  shadow.renderOrder = 1;
  group.add(shadow);

  // motion trail: a camera-facing ribbon through the last positions
  const tPos = new Float32Array(TRAIL_N * 2 * 3);
  const tCol = new Float32Array(TRAIL_N * 2 * 3);
  const tIdx = [];
  for (let i = 0; i < TRAIL_N - 1; i++) {
    const a = i * 2;
    tIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const tGeo = new THREE.BufferGeometry();
  tGeo.setAttribute('position', new THREE.BufferAttribute(tPos, 3).setUsage(THREE.DynamicDrawUsage));
  tGeo.setAttribute('color', new THREE.BufferAttribute(tCol, 3).setUsage(THREE.DynamicDrawUsage));
  tGeo.setIndex(tIdx);
  const trail = new THREE.Mesh(tGeo, new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    side: THREE.DoubleSide, toneMapped: false,
  }));
  trail.frustumCulled = false;
  trail.renderOrder = 4;
  group.add(trail);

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
    ball.position.set(x, y, z);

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
    // rolling direction: forward-over-the-top for positive spin
    axis.negate();
    q.setFromAxisAngle(axis, rate * dt);
    ball.quaternion.premultiply(q);

    // blob shadow: bigger and fainter when high
    const h = Math.max(0, y);
    const s = 0.34 + h * 0.06;
    shadow.position.set(x, 0.006, z);
    shadow.scale.set(s, 1, s);
    shadow.material.opacity = Math.max(0.15, 0.7 / (1 + h * 0.3));

    // trail history (reset on teleports)
    const p = ball.position;
    if (hasLast && p.distanceTo(last) > 3) histFill = 0;
    last.copy(p);
    hasLast = true;
    const tail = hist.pop();
    tail.copy(p);
    hist.unshift(tail);
    histFill = Math.min(TRAIL_N, histFill + 1);

    const want = speed > 12 ? Math.min(1, (speed - 12) / 6 + 0.4) : 0;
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
        const w = BALL_R * 0.95 * k;
        tPos[i * 6] = pt.x + side.x * w;
        tPos[i * 6 + 1] = pt.y + side.y * w;
        tPos[i * 6 + 2] = pt.z + side.z * w;
        tPos[i * 6 + 3] = pt.x - side.x * w;
        tPos[i * 6 + 4] = pt.y - side.y * w;
        tPos[i * 6 + 5] = pt.z - side.z * w;
        const c = k * k * 0.85 * trailAlpha;
        for (let j = 0; j < 2; j++) {
          tCol[i * 6 + j * 3] = c;
          tCol[i * 6 + j * 3 + 1] = c * 0.95;
          tCol[i * 6 + j * 3 + 2] = c * 0.8;
        }
      }
      tGeo.attributes.position.needsUpdate = true;
      tGeo.attributes.color.needsUpdate = true;
    }
  }

  function setShadows() { /* the ball uses its blob shadow only */ }

  function dispose() {
    geo.dispose(); material.dispose(); tex.dispose();
    shadow.geometry.dispose(); shadow.material.dispose(); shTex.dispose();
    tGeo.dispose(); trail.material.dispose();
  }

  return { group, mesh: ball, update, setShadows, dispose };
}

// ---------------------------------------------------------------------------
// Floor helpers
// ---------------------------------------------------------------------------
const TEAM_RING = ['#ffd23f', '#3fe0ff'];

function arrowGeometry() {
  // flat triangle pointing to -z, lying on the floor
  const g = new THREE.BufferGeometry();
  const v = new Float32Array([
    0, 0, -0.22,
    -0.13, 0, 0.0,
    0.13, 0, 0.0,
  ]);
  g.setAttribute('position', new THREE.BufferAttribute(v, 3));
  g.setIndex([0, 1, 2]);
  g.computeVertexNormals();
  return g;
}

function reticleTexture() {
  const S = 256;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  g.clearRect(0, 0, S, S);
  g.strokeStyle = '#ffffff';
  g.lineCap = 'round';
  g.lineWidth = 12;
  g.beginPath(); g.arc(S / 2, S / 2, S * 0.36, 0, Math.PI * 2); g.stroke();
  g.lineWidth = 10;
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2;
    g.beginPath();
    g.moveTo(S / 2 + Math.cos(a) * S * 0.22, S / 2 + Math.sin(a) * S * 0.22);
    g.lineTo(S / 2 + Math.cos(a) * S * 0.47, S / 2 + Math.sin(a) * S * 0.47);
    g.stroke();
  }
  g.fillStyle = '#ffffff';
  g.beginPath(); g.arc(S / 2, S / 2, 9, 0, Math.PI * 2); g.fill();
  return toTexture(c, { srgb: false });
}

export function createHelpers() {
  const group = new THREE.Group();
  const ringGeo = new THREE.RingGeometry(0.42, 0.52, 40).rotateX(-Math.PI / 2);
  const innerGeo = new THREE.RingGeometry(0.3, 0.33, 40).rotateX(-Math.PI / 2);
  const arrowGeo = arrowGeometry();
  const ringMats = TEAM_RING.map((c) => new THREE.MeshBasicMaterial({
    color: c, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
  }));
  const rings = [];

  function ring(i) {
    while (rings.length <= i) {
      const g = new THREE.Group();
      const outer = new THREE.Mesh(ringGeo, ringMats[0]);
      const inner = new THREE.Mesh(innerGeo, ringMats[0]);
      const arrow = new THREE.Mesh(arrowGeo, ringMats[0]);
      arrow.position.set(0, 0, -0.62);
      for (const m of [outer, inner, arrow]) m.renderOrder = 5;
      g.add(outer, inner, arrow);
      g.userData = { outer, inner, arrow };
      group.add(g);
      rings.push(g);
    }
    return rings[i];
  }

  // landing marker
  const markGeo = new THREE.RingGeometry(0.3, 0.4, 36).rotateX(-Math.PI / 2);
  const markMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, depthWrite: false, toneMapped: false });
  const marker = new THREE.Group();
  const markRing = new THREE.Mesh(markGeo, markMat);
  const dotTex = radialTexture('255,255,255', 0.9, 0.5);
  const markDot = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.4).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: dotTex, color: '#ff8c42', transparent: true, depthWrite: false, toneMapped: false }));
  markRing.renderOrder = 5;
  markDot.renderOrder = 5;
  marker.add(markRing, markDot);
  marker.position.y = 0.014;
  group.add(marker);

  // aim reticle
  const retTex = reticleTexture();
  const reticle = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.1).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: retTex, color: '#ff4d3d', transparent: true, depthWrite: false, toneMapped: false }));
  reticle.renderOrder = 6;
  reticle.position.y = 0.016;
  group.add(reticle);

  /**
   * @param {object} view    render view (controlled, marker, aim)
   * @param {Map<number,object>} playersById
   * @param {number} t       seconds
   */
  function update(view, playersById, t) {
    const ids = (view && view.controlled) || [];
    let n = 0;
    const pulse = 0.5 + 0.5 * Math.sin(t * 6);
    for (const id of ids) {
      const p = playersById.get(id);
      if (!p) continue;
      const g = ring(n++);
      g.visible = true;
      g.position.set(Number(p.x) || 0, 0.012, Number(p.z) || 0);
      g.rotation.y = Number(p.face) || 0;
      const s = 1 + 0.1 * pulse;
      g.userData.outer.scale.set(s, 1, s);
      const m = ringMats[p.team === 1 ? 1 : 0];
      g.userData.outer.material = m;
      g.userData.inner.material = m;
      g.userData.arrow.material = m;
    }
    for (const mm of ringMats) mm.opacity = 0.65 + 0.35 * pulse;
    for (let i = n; i < rings.length; i++) rings[i].visible = false;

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
    ringGeo.dispose(); innerGeo.dispose(); arrowGeo.dispose();
    ringMats.forEach((m) => m.dispose());
    markGeo.dispose(); markMat.dispose(); markDot.geometry.dispose(); markDot.material.dispose(); dotTex.dispose();
    reticle.geometry.dispose(); reticle.material.dispose(); retTex.dispose();
  }

  return { group, update, dispose };
}

// ---------------------------------------------------------------------------
// Hit puffs and floor dust
// ---------------------------------------------------------------------------
export function createFx() {
  const group = new THREE.Group();
  const flashTex = radialTexture('255,255,255', 1, 0.35);
  const dustTex = radialTexture('230,205,170', 0.7, 0.3);
  const ringGeo = new THREE.RingGeometry(0.8, 1.0, 36);
  const floorRingGeo = new THREE.RingGeometry(0.75, 1.0, 36).rotateX(-Math.PI / 2);
  const POOL = 14;
  const items = [];
  for (let i = 0; i < POOL; i++) {
    const flash = new THREE.Sprite(new THREE.SpriteMaterial({
      map: flashTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    }));
    const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
      color: '#ffffff', transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    }));
    const floorRing = new THREE.Mesh(floorRingGeo, new THREE.MeshBasicMaterial({
      color: '#f3dcc0', transparent: true, depthWrite: false, toneMapped: false,
    }));
    const dust = new THREE.Sprite(new THREE.SpriteMaterial({ map: dustTex, transparent: true, depthWrite: false }));
    for (const o of [flash, ring, floorRing, dust]) {
      o.visible = false;
      o.renderOrder = 7;
      group.add(o);
    }
    items.push({ flash, ring, floorRing, dust, life: 0, max: 1, kind: 'hit', size: 1, active: false });
  }
  let next = 0;

  function take() {
    const it = items[next];
    next = (next + 1) % POOL;
    return it;
  }

  function spawnHit(x, y, z, kind, power) {
    const it = take();
    const big = kind === 'spike' || kind === 'serve' || kind === 'block';
    it.kind = 'hit';
    it.size = (big ? 1.6 : 0.9) * (0.7 + 0.6 * (Number(power) || 0.5));
    it.max = big ? 0.42 : 0.3;
    it.life = 0;
    it.active = true;
    it.flash.position.set(x, y, z);
    it.ring.position.set(x, y, z);
    it.flash.visible = true;
    it.ring.visible = true;
    it.floorRing.visible = false;
    it.dust.visible = false;
  }

  function spawnFloor(x, z, inCourt) {
    const it = take();
    it.kind = 'floor';
    it.size = 1;
    it.max = 0.6;
    it.life = 0;
    it.active = true;
    it.floorRing.position.set(x, 0.01, z);
    it.floorRing.material.color.set(inCourt === false ? '#ff6b5b' : '#f3dcc0');
    it.dust.position.set(x, 0.18, z);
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
        const fs = it.size * (0.35 + 0.5 * e);
        it.flash.scale.set(fs, fs, 1);
        it.flash.material.opacity = (1 - k) * 0.95;
        const rs = it.size * (0.12 + 0.55 * e);
        it.ring.scale.set(rs, rs, rs);
        if (camera) it.ring.quaternion.copy(camera.quaternion);
        it.ring.material.opacity = (1 - k) * 0.9;
      } else {
        const rs = 0.2 + 0.9 * e;
        it.floorRing.scale.set(rs, 1, rs);
        it.floorRing.material.opacity = (1 - k) * 0.75;
        const ds = 0.4 + 0.9 * e;
        it.dust.scale.set(ds, ds * 0.6, 1);
        it.dust.material.opacity = (1 - k) * 0.5;
      }
    }
  }

  function dispose() {
    flashTex.dispose(); dustTex.dispose(); ringGeo.dispose(); floorRingGeo.dispose();
    for (const it of items) {
      it.flash.material.dispose(); it.ring.material.dispose(); it.floorRing.material.dispose(); it.dust.material.dispose();
    }
  }

  return { group, handle, update, dispose };
}

// ---------------------------------------------------------------------------
// Soft contact shadows under the athletes (one instanced draw call).
// On "high" the real shadow map does most of the work, so these stay faint.
// ---------------------------------------------------------------------------
export function createPlayerBlobs(max = 16) {
  const tex = radialTexture('0,0,0', 0.8, 0.4);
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
    setQuality(q) { mat.opacity = q === 'low' ? 0.55 : 0.3; },
    dispose() { tex.dispose(); mat.dispose(); geo.dispose(); mesh.dispose(); },
  };
}
