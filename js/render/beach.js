// Spikeline Volleyball renderer: the beach venue for the 2v2 mode (sand floor, 8 m x 16 m tape
// lines with corner anchors, beach net posts). arena.js shows it with setVenue('beach') and hides
// the indoor court, lines, free zone, posts and benches. Everything drawn on <canvas>.

import * as THREE from '../../lib/three.module.min.js';
import { mat, mergeParts, floorRects } from './geo.js';
import { makeCanvas, toTexture, rng } from './textures.js';

export const BEACH_COURT = { halfW: 4, halfL: 8, netW: 8.5, postX: 4.75 };

/** Warm sand grain, one tile = 2 m x 2 m (seamless: every mark wraps around the edges). */
function sandTexture() {
  const S = 512;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  g.fillStyle = '#d4a873';
  g.fillRect(0, 0, S, S);
  const r = rng(21);
  const wrap = (fn) => { for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) fn(ox, oy); };
  // soft ripples and footprints
  for (let i = 0; i < 70; i++) {
    const x = r() * S, y = r() * S, rad = 14 + r() * 46;
    const dark = r() < 0.6;
    const a = 0.05 + r() * 0.06;
    wrap((ox, oy) => {
      const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rad);
      gr.addColorStop(0, dark ? `rgba(150,112,70,${a})` : `rgba(255,240,210,${a})`);
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr;
      g.fillRect(x + ox - rad, y + oy - rad, rad * 2, rad * 2);
    });
  }
  // grains
  for (let i = 0; i < 26000; i++) {
    const v = r();
    g.fillStyle = v < 0.45 ? `rgba(120,88,52,${0.12 + r() * 0.2})` : v < 0.9 ? `rgba(255,244,222,${0.12 + r() * 0.25})` : `rgba(90,70,55,${0.2 + r() * 0.2})`;
    const s = r() < 0.85 ? 1.5 : 2.5;
    g.fillRect(r() * S, r() * S, s, s);
  }
  return toTexture(c, { repeat: [1, 1] });
}

/** Large-scale variation over the playing area: churned, darker sand where the players run.
 * Soft patches are drawn as solid low-alpha discs on a small canvas and scaled up (no gradients:
 * many stacked dithered gradients show a pixel grid). */
function churnTexture() {
  const W = 384, H = 576; // 24 m x 36 m
  const sw = 96, sh = 144;
  const small = makeCanvas(sw, sh);
  const q = small.getContext('2d');
  q.clearRect(0, 0, sw, sh);
  const r = rng(77);
  const disc = (g, x, y, rad, col) => { g.fillStyle = col; g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill(); };
  const spx = (x) => (x / 24 + 0.5) * sw, spz = (z) => (z / 36 + 0.5) * sh;
  // the court itself is dug up more than the run-off
  for (let i = 0; i < 520; i++) {
    const x = (r() - 0.5) * 10, z = (r() - 0.5) * 18;
    disc(q, spx(x), spz(z), 1.5 + r() * 5, `rgba(130,94,56,${0.025 + r() * 0.035})`);
  }
  // big light and dark patches across the whole area (break up the tiling)
  for (let i = 0; i < 70; i++) {
    disc(q, r() * sw, r() * sh, 6 + r() * 16, r() < 0.5 ? 'rgba(255,236,200,0.05)' : 'rgba(140,100,60,0.045)');
  }
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  g.clearRect(0, 0, W, H);
  g.imageSmoothingEnabled = true;
  if ('imageSmoothingQuality' in g) g.imageSmoothingQuality = 'high';
  if (g.drawImage) g.drawImage(small, 0, 0, W, H);
  // footprints: little dark dents
  const px = (x) => (x / 24 + 0.5) * W, pz = (z) => (z / 36 + 0.5) * H;
  for (let i = 0; i < 700; i++) {
    const x = (r() - 0.5) * 11, z = (r() - 0.5) * 19;
    g.fillStyle = `rgba(110,78,45,${0.06 + r() * 0.08})`;
    g.beginPath(); g.ellipse(px(x), pz(z), 1.6, 2.6, r() * Math.PI, 0, Math.PI * 2); g.fill();
  }
  return toTexture(c);
}

/** Shallow water: turquoise at the shore to deep blue, with soft wave bands (v = 0 at the shore). */
function seaTexture() {
  const W = 64, H = 512;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 0, H);
  gr.addColorStop(0, '#5fc9c4');
  gr.addColorStop(0.08, '#2fa6b4');
  gr.addColorStop(0.3, '#1677a0');
  gr.addColorStop(1, '#0b3f73');
  g.fillStyle = gr;
  g.fillRect(0, 0, W, H);
  const r = rng(31);
  for (let i = 0; i < 60; i++) {
    const y = Math.pow(r(), 1.6) * H;
    g.fillStyle = `rgba(255,255,255,${0.03 + r() * 0.05 * (1 - y / H)})`;
    g.fillRect(0, y, W, 1 + r() * 3);
  }
  return toTexture(c);
}

/** Foam line + wet sand band at the water's edge (alpha). Rows: top = sea side. */
function shoreTexture() {
  const W = 256, H = 64;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  g.clearRect(0, 0, W, H);
  const r = rng(41);
  // wet sand: darker, fading towards the dry beach (bottom)
  const wet = g.createLinearGradient(0, 0, 0, H);
  wet.addColorStop(0, 'rgba(120,92,60,0.75)');
  wet.addColorStop(0.45, 'rgba(140,108,72,0.45)');
  wet.addColorStop(1, 'rgba(160,125,85,0)');
  g.fillStyle = wet;
  g.fillRect(0, 0, W, H);
  // foam: broken bright streaks along the top
  for (let i = 0; i < 260; i++) {
    const x = r() * W, y = Math.pow(r(), 2) * H * 0.35;
    g.fillStyle = `rgba(255,255,255,${0.25 + r() * 0.5})`;
    g.fillRect(x, y, 4 + r() * 22, 1 + r() * 2.5);
  }
  return toTexture(c, { repeat: [12, 1] });
}

/** Simple original palm: curved trunk of rings and a crown of drooping fronds (vertex colours). */
function palmParts(x, z, lean, yaw, h, r) {
  const parts = [];
  const segs = 9;
  let px = x, py = 0, pz = z;
  const dx = Math.sin(yaw), dz = Math.cos(yaw);
  for (let i = 0; i < segs; i++) {
    const t = i / segs;
    const len = h / segs;
    const tilt = lean * (0.4 + t * 0.9);
    const rad = 0.2 - 0.07 * t;
    parts.push({
      geo: new THREE.CylinderGeometry(rad * 0.9, rad, len * 1.05, 7),
      matrix: mat([px + dx * Math.sin(tilt) * len * 0.5, py + Math.cos(tilt) * len * 0.5, pz + dz * Math.sin(tilt) * len * 0.5],
        [dz * tilt, 0, -dx * tilt]),
      color: i % 2 ? '#8a6a48' : '#7a5c3d',
    });
    px += dx * Math.sin(tilt) * len;
    py += Math.cos(tilt) * len;
    pz += dz * Math.sin(tilt) * len;
  }
  const n = 8;
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2 + r() * 0.4;
    const droop = 0.5 + r() * 0.5;
    const L = 2.2 + r() * 0.8;
    // frond: a long flattened leaf hanging out from the crown
    const geo = new THREE.SphereGeometry(1, 8, 3);
    geo.scale(0.32, 0.04, L / 2);
    geo.translate(0, 0, L / 2);
    const m = mat([px, py, pz], [0, a, 0]).multiply(mat([0, 0, 0], [droop, 0, 0]));
    parts.push({ geo, matrix: m, color: k % 2 ? '#3f7d34' : '#4f9440' });
  }
  parts.push({ geo: new THREE.SphereGeometry(0.28, 8, 6), matrix: mat([px, py - 0.05, pz]), color: '#6b4f2e' });
  return parts;
}

export function buildBeachVenue({ anisotropy = 4, roomX = 18, roomZ = 25 } = {}) {
  const group = new THREE.Group();
  group.name = 'beach';
  const disposables = [];
  const keep = (x) => { disposables.push(x); return x; };
  const shadowCasters = [];

  // ---------------------------------------------------------------- sand
  const sandTex = keep(sandTexture());
  sandTex.anisotropy = anisotropy;
  // the beach runs out to the water's edge behind the far stand (SHORE_Z) and well past the camera
  const SHORE_Z = -(roomZ + 2);
  const sandW = 140, sandL = 60 - SHORE_Z;
  sandTex.repeat.set(sandW / 2, sandL / 2); // 2 m tiles
  const sandGeo = keep(new THREE.PlaneGeometry(sandW, sandL));
  sandGeo.rotateX(-Math.PI / 2);
  const sand = new THREE.Mesh(sandGeo, keep(new THREE.MeshStandardMaterial({
    map: sandTex, bumpMap: sandTex, bumpScale: 1.2, roughness: 1, metalness: 0, envMapIntensity: 0.2,
  })));
  sand.position.set(0, -0.004, SHORE_Z + sandL / 2);
  sand.receiveShadow = true;
  group.add(sand);

  const churnGeo = keep(new THREE.PlaneGeometry(24, 36));
  churnGeo.rotateX(-Math.PI / 2);
  const churn = new THREE.Mesh(churnGeo, keep(new THREE.MeshStandardMaterial({
    map: keep(churnTexture()), transparent: true, depthWrite: false, roughness: 1, envMapIntensity: 0.1,
  })));
  churn.position.y = 0.001;
  churn.receiveShadow = true;
  churn.renderOrder = 1;
  group.add(churn);

  // ---------------------------------------------------------------- sea, shoreline, palms
  const sea = new THREE.Mesh(keep(new THREE.PlaneGeometry(sandW * 3, 300).rotateX(-Math.PI / 2)),
    keep(new THREE.MeshStandardMaterial({ map: keep(seaTexture()), roughness: 0.12, metalness: 0, envMapIntensity: 1.0 })));
  sea.position.set(0, -0.08, SHORE_Z - 150 + 0.5);
  group.add(sea);
  const shoreTex = keep(shoreTexture());
  const shore = new THREE.Mesh(keep(new THREE.PlaneGeometry(sandW, 5).rotateX(-Math.PI / 2)),
    keep(new THREE.MeshBasicMaterial({ map: shoreTex, transparent: true, depthWrite: false, fog: true })));
  shore.position.set(0, 0.002, SHORE_Z + 2.0);
  shore.renderOrder = 1;
  group.add(shore);
  const pr = rng(53);
  const palmList = [];
  for (const [x, z, lean, yaw, h] of [[-15, SHORE_Z + 6, 0.35, -0.6, 7.5], [-9.5, SHORE_Z + 4, 0.25, 0.4, 6.4],
    [11, SHORE_Z + 5, 0.32, 0.7, 7.2], [17, SHORE_Z + 8, 0.2, -0.3, 6.2], [-23, SHORE_Z + 10, 0.3, 0.2, 7], [24, SHORE_Z + 12, 0.28, 0.9, 6.8],
    [-27, 0, 0.25, 1.4, 7], [27, -4, 0.3, -1.3, 7.4], [-26, 12, 0.2, 1.7, 6.5], [26, 10, 0.25, -1.6, 6.9]]) {
    palmList.push(...palmParts(x, z, lean, yaw, h, pr));
  }
  const palms = new THREE.Mesh(keep(mergeParts(palmList)), keep(new THREE.MeshLambertMaterial({ vertexColors: true })));
  for (const pp of palmList) pp.geo.dispose();
  shadowCasters.push(palms);
  group.add(palms);

  // ---------------------------------------------------------------- tape lines (6 cm, inside the 8 x 16 m court)
  const C = BEACH_COURT;
  const L = 0.08;
  const lines = new THREE.Mesh(
    keep(floorRects([
      [-C.halfW, -C.halfL, -C.halfW + L, C.halfL], [C.halfW - L, -C.halfL, C.halfW, C.halfL],
      [-C.halfW, -C.halfL, C.halfW, -C.halfL + L], [-C.halfW, C.halfL - L, C.halfW, C.halfL],
    ], 0.006)),
    keep(new THREE.MeshStandardMaterial({ color: '#2459d6', roughness: 0.55, envMapIntensity: 0.4 })),
  );
  lines.receiveShadow = true;
  lines.renderOrder = 2;
  group.add(lines);

  // ---------------------------------------------------------------- corner anchors, posts
  const vcMat = keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }));
  const parts = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      parts.push({ geo: new THREE.CylinderGeometry(0.06, 0.07, 0.04, 10), matrix: mat([sx * (C.halfW - L / 2), 0.015, sz * (C.halfL - L / 2)]), color: '#2a2f38' });
    }
    // centre anchors under the net
    parts.push({ geo: new THREE.CylinderGeometry(0.05, 0.06, 0.03, 10), matrix: mat([sx * (C.halfW - L / 2), 0.012, 0]), color: '#2a2f38' });
    const x = sx * C.postX;
    parts.push(
      { geo: new THREE.CylinderGeometry(0.05, 0.05, 2.62, 10), matrix: mat([x, 1.31, 0]), color: '#c3c9d1' },
      { geo: new THREE.CylinderGeometry(0.14, 0.14, 1.9, 14), matrix: mat([x, 0.95, 0]), color: '#0f9fb0' },
      { geo: new THREE.CylinderGeometry(0.142, 0.142, 0.1, 14), matrix: mat([x, 1.75, 0]), color: '#fff6e8' },
      { geo: new THREE.CylinderGeometry(0.142, 0.142, 0.1, 14), matrix: mat([x, 0.25, 0]), color: '#fff6e8' },
      { geo: new THREE.SphereGeometry(0.34, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2), matrix: mat([x, -0.02, 0], [0, 0, 0], [1, 0.22, 1]), color: '#cfa978' },
    );
  }
  const geo = keep(mergeParts(parts));
  const posts = new THREE.Mesh(geo, vcMat);
  shadowCasters.push(posts);
  group.add(posts);

  function setShadows(on) { for (const m of shadowCasters) m.castShadow = on; }

  function dispose() { for (const d of disposables) if (d && d.dispose) d.dispose(); }

  // waves wash up and back a little
  function update(t) {
    shore.position.z = SHORE_Z + 2.0 + 0.35 * Math.sin(t * 0.55);
    shoreTex.offset.x = (t * 0.004) % 1;
  }

  return { group, setShadows, update, dispose };
}
