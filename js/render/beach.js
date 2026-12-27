// Spikeline Volleyball renderer: the beach venue for the 2v2 mode, "Sunset Arcade" style
// (STYLE.md): flat warm sand with cream tape lines on an ink edge, a sunset sky dome (sun yellow at
// the horizon, coral, night indigo overhead), a flat teal sea with cartoon wave crests and a
// scalloped foam line, chunky toon palms and posts with ink outlines.
// arena.js shows it with setVenue('beach') and hides the indoor court, lines, free zone, posts
// and benches. Everything drawn on <canvas>.

import * as THREE from '../../lib/three.module.min.js';
import { mat, mergeParts, floorRects, inkMaterial, addOutline } from './geo.js';
import { makeCanvas, toTexture, rng, toonRamp, PAL, endDecalTexture, bannerTexture } from './textures.js'; // [sand] bannerTexture for the Tour Finals

export const BEACH_COURT = { halfW: 4, halfL: 8, netW: 8.5, postX: 4.75 };

const toon = (o = {}) => new THREE.MeshToonMaterial({ gradientMap: toonRamp(), ...o });

/** Flat sand with sparse cartoon ripple ticks (one tile = 4 m x 4 m, seamless). */
function sandTexture() {
  const S = 256;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  g.fillStyle = PAL.sand;
  g.fillRect(0, 0, S, S);
  const r = rng(21);
  const wrap = (fn) => { for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) fn(ox, oy); };
  // little curved ripple strokes, lighter and darker sand
  for (let i = 0; i < 22; i++) {
    const x = r() * S, y = r() * S, rad = 9 + r() * 12;
    const dark = r() < 0.55;
    wrap((ox, oy) => {
      g.beginPath();
      g.arc(x + ox, y + oy, rad, Math.PI * 1.15, Math.PI * 1.85);
      g.lineWidth = 3;
      g.strokeStyle = dark ? 'rgba(214,160,92,0.45)' : 'rgba(255,244,224,0.6)';
      g.stroke();
    });
  }
  return toTexture(c, { repeat: [1, 1] });
}

/** The playing area: a slightly deeper, raked patch of sand with a soft scalloped edge (alpha). */
function rakedTexture() {
  const W = 256, H = 384; // 16 m x 24 m
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  g.clearRect(0, 0, W, H);
  const ppm = W / 16;
  g.fillStyle = 'rgba(232,184,118,0.42)';
  const x0 = 1.6 * ppm, x1 = W - 1.6 * ppm, y0 = 1.6 * ppm, y1 = H - 1.6 * ppm;
  g.fillRect(x0, y0, x1 - x0, y1 - y0);
  // scalloped edge: half discs along the outside of the body
  const rad = 0.8 * ppm;
  const bumps = (ax, ay, bx, by, a0) => {
    const n = Math.round(Math.hypot(bx - ax, by - ay) / (rad * 1.6));
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      g.beginPath();
      g.arc(ax + (bx - ax) * t, ay + (by - ay) * t, rad, a0, a0 + Math.PI);
      g.fill();
    }
  };
  bumps(x0, y0, x1, y0, Math.PI);
  bumps(x1, y0, x1, y1, -Math.PI / 2);
  bumps(x0, y1, x1, y1, 0);
  bumps(x0, y0, x0, y1, Math.PI / 2);
  return toTexture(c);
}

/** Flat sea in bands (shore teal, deep teal, sunset violet towards the horizon); canvas top = shore. */
function seaTexture() {
  const W = 16, H = 256;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  g.fillStyle = PAL.teal; g.fillRect(0, 0, W, H * 0.06);
  g.fillStyle = '#12A59E'; g.fillRect(0, H * 0.06, W, H * 0.16);
  g.fillStyle = '#16807F'; g.fillRect(0, H * 0.22, W, H * 0.3);
  g.fillStyle = PAL.indigoHi; g.fillRect(0, H * 0.52, W, H * 0.48);
  return toTexture(c, { mipmaps: false });
}

/** Cartoon wave crests: short cream double arcs scattered on a transparent tile (scrolls). */
function waveTexture() {
  const S = 256;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  g.clearRect(0, 0, S, S);
  const r = rng(31);
  for (let i = 0; i < 26; i++) {
    const x = r() * S, y = r() * S, w = 10 + r() * 16;
    for (const ox of [-S, 0, S]) {
      for (const k of [-0.5, 0.5]) {
        g.beginPath();
        g.arc(x + ox + w * k, y, w * 0.5, Math.PI * 1.05, Math.PI * 1.95);
        g.lineWidth = 3.5;
        g.strokeStyle = 'rgba(255,244,224,0.85)';
        g.stroke();
      }
    }
  }
  return toTexture(c, { repeat: [40, 6] });
}

/** Foam: a cream scalloped band at the water's edge over a wet-sand band (rows: top = sea side). */
function shoreTexture() {
  const W = 128, H = 64;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  g.clearRect(0, 0, W, H);
  g.fillStyle = '#E9BE7C'; // wet sand
  g.fillRect(0, 18, W, 26);
  g.fillStyle = PAL.cream;
  g.fillRect(0, 0, W, 14);
  for (let i = 0; i <= 4; i++) { g.beginPath(); g.arc(i * 32, 14, 16, 0, Math.PI); g.fill(); }
  return toTexture(c, { repeat: [24, 1] });
}

/** Chunky original palm: fat trunk of alternating rings, a crown of broad drooping leaves, coconuts. */
function palmParts(x, z, lean, yaw, h, r) {
  const parts = [];
  const segs = 6;
  let px = x, py = 0, pz = z;
  const dx = Math.sin(yaw), dz = Math.cos(yaw);
  for (let i = 0; i < segs; i++) {
    const t = i / segs;
    const len = h / segs;
    const tilt = lean * (0.4 + t * 0.9);
    const rad = 0.34 - 0.1 * t;
    parts.push({
      geo: new THREE.CylinderGeometry(rad * 0.82, rad, len * 1.02, 7),
      matrix: mat([px + dx * Math.sin(tilt) * len * 0.5, py + Math.cos(tilt) * len * 0.5, pz + dz * Math.sin(tilt) * len * 0.5],
        [dz * tilt, 0, -dx * tilt]),
      color: i % 2 ? '#B8693A' : '#8F4C2C',
    });
    px += dx * Math.sin(tilt) * len;
    py += Math.cos(tilt) * len;
    pz += dz * Math.sin(tilt) * len;
  }
  const n = 7;
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2 + r() * 0.4;
    const droop = 0.55 + r() * 0.45;
    const L = 2.6 + r() * 0.7;
    // leaf: a broad flattened blob hanging out from the crown
    const geo = new THREE.SphereGeometry(1, 7, 3);
    geo.scale(0.55, 0.09, L / 2);
    geo.translate(0, 0, L / 2);
    const m = mat([px, py, pz], [0, a, 0]).multiply(mat([0, 0, 0], [droop, 0, 0]));
    parts.push({ geo, matrix: m, color: k % 2 ? '#1FA37A' : '#2CC08A' });
  }
  for (let k = 0; k < 3; k++) {
    const a = k * 2.1;
    parts.push({ geo: new THREE.SphereGeometry(0.2, 7, 5), matrix: mat([px + Math.cos(a) * 0.22, py - 0.22, pz + Math.sin(a) * 0.22]), color: '#6B3A22' });
  }
  return parts;
}

/** Sunset sky dome: sun yellow at the horizon, coral, then night indigo overhead (banded vertex colours). */
function skyDome(radius) {
  const g = new THREE.SphereGeometry(radius, 32, 20);
  const pa = g.attributes.position;
  const col = new Float32Array(pa.count * 3);
  const stops = [
    [-1, new THREE.Color(PAL.indigo)], [-0.02, new THREE.Color('#FF8A5C')], [0.03, new THREE.Color(PAL.sun)],
    [0.1, new THREE.Color('#FF8A5C')], [0.25, new THREE.Color(PAL.coral)], [0.5, new THREE.Color('#7A2F6B')],
    [0.78, new THREE.Color(PAL.indigo)], [1, new THREE.Color(PAL.ink)],
  ];
  const c = new THREE.Color();
  for (let i = 0; i < pa.count; i++) {
    const y = pa.getY(i) / radius;
    let k = 0;
    while (k < stops.length - 2 && y > stops[k + 1][0]) k++;
    const [y0, c0] = stops[k], [y1, c1] = stops[k + 1];
    const t = Math.min(1, Math.max(0, (y - y0) / (y1 - y0)));
    c.copy(c0).lerp(c1, t);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

export function buildBeachVenue({ anisotropy = 4, roomZ = 25 } = {}) {
  const group = new THREE.Group();
  group.name = 'beach';
  const disposables = [];
  const keep = (x) => { disposables.push(x); return x; };
  const shadowCasters = [];
  const inks = [];
  const ink = keep(inkMaterial(0.03));
  const inkPalm = keep(inkMaterial(0.05));
  const outline = (mesh, m = ink) => { const o = addOutline(mesh, m); keep(o.geometry); inks.push(o); return o; };

  // ---------------------------------------------------------------- sky
  const sky = new THREE.Mesh(keep(skyDome(110)), keep(new THREE.MeshBasicMaterial({
    vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false, toneMapped: false,
  })));
  sky.renderOrder = 10; // drawn after the opaque world, so it only fills the pixels nothing else covers
  sky.frustumCulled = false;
  group.add(sky);
  // a fat low sun over the sea: coral halo, sun-yellow disc, cream core
  const sunGrp = new THREE.Group();
  const sunMat = (col) => keep(new THREE.MeshBasicMaterial({ color: col, fog: false, depthWrite: false, toneMapped: false }));
  const halo = new THREE.Mesh(keep(new THREE.CircleGeometry(13, 32)), sunMat('#FF8A5C'));
  const disc = new THREE.Mesh(keep(new THREE.CircleGeometry(9, 32)), sunMat(PAL.sun));
  const core = new THREE.Mesh(keep(new THREE.CircleGeometry(5.5, 24)), sunMat(PAL.cream));
  halo.renderOrder = 11; disc.renderOrder = 12; core.renderOrder = 13;
  sunGrp.add(halo, disc, core);
  sunGrp.position.set(-30, 8, -100);
  sunGrp.lookAt(0, 4, 0);
  group.add(sunGrp);

  // ---------------------------------------------------------------- sand
  const sandTex = keep(sandTexture());
  sandTex.anisotropy = anisotropy;
  // the beach runs out to the water's edge behind the far stand (SHORE_Z) and well past the camera
  const SHORE_Z = -(roomZ + 2);
  const sandW = 140, sandL = 60 - SHORE_Z;
  sandTex.repeat.set(sandW / 4, sandL / 4); // 4 m tiles
  const sandGeo = keep(new THREE.PlaneGeometry(sandW, sandL));
  sandGeo.rotateX(-Math.PI / 2);
  const sand = new THREE.Mesh(sandGeo, keep(toon({ map: sandTex })));
  sand.position.set(0, -0.004, SHORE_Z + sandL / 2);
  sand.receiveShadow = true;
  group.add(sand);

  const rakedGeo = keep(new THREE.PlaneGeometry(16, 24));
  rakedGeo.rotateX(-Math.PI / 2);
  const raked = new THREE.Mesh(rakedGeo, keep(toon({ map: keep(rakedTexture()), transparent: true, depthWrite: false })));
  raked.position.y = 0.001;
  raked.receiveShadow = true;
  raked.renderOrder = 1;
  group.add(raked);

  // the end-zone mark painted on the sand behind each end line (same as the indoor free zone)
  const decalTex = keep(endDecalTexture());
  decalTex.anisotropy = anisotropy;
  const decalMat = keep(toon({ map: decalTex, transparent: true, depthWrite: false }));
  const decalGeo = keep(new THREE.PlaneGeometry(18, 7).rotateX(-Math.PI / 2));
  for (const ez of [-1, 1]) {
    const d = new THREE.Mesh(decalGeo, decalMat);
    d.position.set(0, 0.002, ez * (BEACH_COURT.halfL + 3.4));
    if (ez > 0) d.rotation.y = Math.PI; // readable from the far end
    d.receiveShadow = true;
    d.renderOrder = 1;
    group.add(d);
  }

  // ---------------------------------------------------------------- sea, shoreline, palms
  const SEA_L = 300;
  const seaGeo = keep(new THREE.PlaneGeometry(sandW * 3, SEA_L).rotateX(-Math.PI / 2));
  // after the rotation v = 0 is the near (shore) edge; flip it so the canvas top (shore teal) lands there
  { const uv = seaGeo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i)); }
  const sea = new THREE.Mesh(seaGeo, keep(new THREE.MeshBasicMaterial({ map: keep(seaTexture()) })));
  sea.position.set(0, -0.08, SHORE_Z - SEA_L / 2 + 0.5);
  group.add(sea);
  const waveTex = keep(waveTexture());
  const waves = new THREE.Mesh(keep(new THREE.PlaneGeometry(sandW * 3, 40).rotateX(-Math.PI / 2)),
    keep(new THREE.MeshBasicMaterial({ map: waveTex, transparent: true, depthWrite: false })));
  waves.position.set(0, -0.06, SHORE_Z - 20 + 0.5);
  waves.renderOrder = 1;
  group.add(waves);
  const shoreTex = keep(shoreTexture());
  const shore = new THREE.Mesh(keep(new THREE.PlaneGeometry(sandW, 3).rotateX(-Math.PI / 2)),
    keep(new THREE.MeshBasicMaterial({ map: shoreTex, transparent: true, depthWrite: false })));
  shore.position.set(0, 0.002, SHORE_Z + 1.2);
  shore.renderOrder = 1;
  group.add(shore);
  const pr = rng(53);
  const palmList = [];
  for (const [x, z, lean, yaw, h] of [[-15, SHORE_Z + 6, 0.35, -0.6, 7.5], [-9.5, SHORE_Z + 4, 0.25, 0.4, 6.4],
    [11, SHORE_Z + 5, 0.32, 0.7, 7.2], [17, SHORE_Z + 8, 0.2, -0.3, 6.2], [-23, SHORE_Z + 10, 0.3, 0.2, 7], [24, SHORE_Z + 12, 0.28, 0.9, 6.8],
    [-27, 0, 0.25, 1.4, 7], [27, -4, 0.3, -1.3, 7.4], [-26, 12, 0.2, 1.7, 6.5], [26, 10, 0.25, -1.6, 6.9]]) {
    palmList.push(...palmParts(x, z, lean, yaw, h, pr));
  }
  const palms = new THREE.Mesh(keep(mergeParts(palmList)), keep(toon({ vertexColors: true })));
  for (const pp of palmList) pp.geo.dispose();
  shadowCasters.push(palms);
  group.add(palms);
  outline(palms, inkPalm);

  // ---------------------------------------------------------------- tape lines (8 cm cream on a thin ink edge)
  const C = BEACH_COURT;
  const L = 0.08;
  const E = 0.025;
  const tape = [
    [-C.halfW, -C.halfL, -C.halfW + L, C.halfL], [C.halfW - L, -C.halfL, C.halfW, C.halfL],
    [-C.halfW, -C.halfL, C.halfW, -C.halfL + L], [-C.halfW, C.halfL - L, C.halfW, C.halfL],
  ];
  const grow = (rc) => [rc[0] - E, rc[1] - E, rc[2] + E, rc[3] + E];
  const tapeInk = new THREE.Mesh(keep(floorRects(tape.map(grow), 0.005)), keep(toon({ color: PAL.ink })));
  tapeInk.receiveShadow = true;
  tapeInk.renderOrder = 2;
  group.add(tapeInk);
  const lines = new THREE.Mesh(keep(floorRects(tape, 0.007)), keep(toon({ color: PAL.cream })));
  lines.receiveShadow = true;
  lines.renderOrder = 2;
  group.add(lines);

  // ---------------------------------------------------------------- corner anchors, posts
  const vcMat = keep(toon({ vertexColors: true }));
  const anchors = [];
  const parts = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      anchors.push({ geo: new THREE.CylinderGeometry(0.07, 0.08, 0.04, 10), matrix: mat([sx * (C.halfW - L / 2), 0.015, sz * (C.halfL - L / 2)]), color: PAL.ink });
    }
    // centre anchors under the net
    anchors.push({ geo: new THREE.CylinderGeometry(0.06, 0.07, 0.03, 10), matrix: mat([sx * (C.halfW - L / 2), 0.012, 0]), color: PAL.ink });
    const x = sx * C.postX;
    parts.push(
      { geo: new THREE.CylinderGeometry(0.055, 0.055, 2.62, 8), matrix: mat([x, 1.31, 0]), color: PAL.cream },
      { geo: new THREE.CylinderGeometry(0.16, 0.16, 1.9, 12), matrix: mat([x, 0.95, 0]), color: PAL.teal },
      { geo: new THREE.CylinderGeometry(0.165, 0.165, 0.12, 12), matrix: mat([x, 1.72, 0]), color: PAL.coral },
      { geo: new THREE.CylinderGeometry(0.165, 0.165, 0.12, 12), matrix: mat([x, 0.26, 0]), color: PAL.coral },
    );
    anchors.push({ geo: new THREE.SphereGeometry(0.36, 12, 5, 0, Math.PI * 2, 0, Math.PI / 2), matrix: mat([x, -0.02, 0], [0, 0, 0], [1, 0.22, 1]), color: '#E9BE7C' });
  }
  const posts = new THREE.Mesh(keep(mergeParts(parts)), vcMat);
  shadowCasters.push(posts);
  group.add(posts);
  outline(posts);
  const anchorMesh = new THREE.Mesh(keep(mergeParts(anchors)), vcMat);
  group.add(anchorMesh);

  // [sand] the Tour Finals dressing (sand career's season championship): upper decks full of fans, light towers,
  // pennants and giant TOUR FINALS boards. Hidden unless setFinals(true).
  const finals = finalsDressing(keep, outline, shadowCasters); // [sand]
  group.add(finals.group); // [sand]

  function setShadows(on) { for (const m of shadowCasters) m.castShadow = on; }
  function setInks(on) { for (const o of inks) o.visible = on; }

  function dispose() { for (const d of disposables) if (d && d.dispose) d.dispose(); finals.dispose(); } // [sand] finals crowd

  // waves roll along and the foam washes up and back a little
  function update(t) {
    if (finals.group.visible) finals.update(t); // [sand]
    shore.position.z = SHORE_Z + 1.2 + 0.3 * Math.sin(t * 0.55);
    waveTex.offset.x = (t * 0.003) % 1;
    waveTex.offset.y = (t * 0.01) % 1;
  }

  return { group, setShadows, setInks, update, dispose, setFinals: (on) => { finals.group.visible = !!on; }, celebrate: () => finals.celebrate(), setFinalsTitle: (t) => finals.setTitle(t) }; // [sand] setFinals, celebrate [intl] setFinalsTitle
}

// ---------------------------------------------------------------- [sand] Tour Finals stadium dressing
// A temporary beach stadium around the regular stands: two tall upper decks along the sides, a big far-end deck with the
// TOUR FINALS boards, four light towers with sun-yellow lamp heads, and strings of pennants. Fans are rounded beans in
// palette colours that bounce (cheap: one instanced mesh for bodies, one for heads).
function finalsDressing(keep, outline, shadowCasters) {
  const group = new THREE.Group();
  group.name = 'beach-finals';
  group.visible = false;
  const r = rng(808);
  const vc = keep(toon({ vertexColors: true }));
  const parts = [];
  const seats = [];
  const ROWS = 7, STEP = 0.9, RISE = 0.62, BASE = 3.0;
  const riserCols = [PAL.indigoHi, '#33236C'];
  // side upper decks (behind the teal stands) and the far-end deck
  for (const sx of [-1, 1]) {
    for (let i = 0; i < ROWS; i++) {
      const x = sx * (15.4 + i * STEP), top = BASE + i * RISE;
      parts.push({ geo: new THREE.BoxGeometry(STEP, top, 30), matrix: mat([x, top / 2, -1]), color: riserCols[i % 2] });
      parts.push({ geo: new THREE.BoxGeometry(0.1, 0.06, 30), matrix: mat([x - sx * (STEP / 2 - 0.05), top + 0.02, -1]), color: i % 2 ? PAL.sun : PAL.coral });
      for (let k = 0; k < 34; k++) if (r() < 0.9) seats.push({ x: x + (r() - 0.5) * 0.1, y: top, z: -15.5 + (k + 0.5) * (29 / 34), rot: sx < 0 ? Math.PI / 2 : -Math.PI / 2 });
    }
  }
  for (let i = 0; i < ROWS; i++) {
    const z = -(21.2 + i * STEP), top = BASE + i * RISE;
    parts.push({ geo: new THREE.BoxGeometry(30, top, STEP), matrix: mat([0, top / 2, z]), color: riserCols[i % 2] });
    parts.push({ geo: new THREE.BoxGeometry(30, 0.06, 0.1), matrix: mat([0, top + 0.02, z + STEP / 2 - 0.05]), color: i % 2 ? PAL.sun : PAL.coral });
    for (let k = 0; k < 34; k++) if (r() < 0.9) seats.push({ x: -14.5 + (k + 0.5) * (29 / 34), y: top, z: z + (r() - 0.5) * 0.1, rot: 0 });
  }
  // light towers: ink-outlined poles with a lamp frame
  const lamps = [];
  for (const [x, z] of [[-18.5, -19.5], [18.5, -19.5], [-18.5, 12], [18.5, 12]]) {
    parts.push({ geo: new THREE.CylinderGeometry(0.22, 0.32, 15, 8), matrix: mat([x, 7.5, z]), color: PAL.cream });
    parts.push({ geo: new THREE.BoxGeometry(3.4, 1.6, 0.5), matrix: mat([x, 15.4, z], [0, Math.atan2(-x, -z), 0]), color: PAL.ink });
    lamps.push([x, z]);
  }
  const decks = new THREE.Mesh(keep(mergeParts(parts)), vc);
  for (const pp of parts) pp.geo.dispose();
  shadowCasters.push(decks);
  group.add(decks);
  outline(decks);
  // lamp faces glow sun yellow (unlit)
  const lampMat = keep(new THREE.MeshBasicMaterial({ color: PAL.sun, toneMapped: false }));
  const lampGeo = keep(new THREE.PlaneGeometry(3.0, 1.25));
  for (const [x, z] of lamps) {
    const m = new THREE.Mesh(lampGeo, lampMat);
    m.position.set(x, 15.4, z);
    m.lookAt(0, 0, -3);
    m.translateZ(0.27);
    group.add(m);
  }
  // giant boards: above the far deck and atop both side decks
  const tex = keep(bannerTexture('TOUR FINALS'));
  const bMat = keep(new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
  const far = new THREE.Mesh(keep(new THREE.PlaneGeometry(20, 5)), bMat);
  far.position.set(0, BASE + ROWS * RISE + 3.2, -(21.2 + ROWS * STEP) + 0.2);
  group.add(far);
  const sideGeo = keep(new THREE.PlaneGeometry(14, 3.5));
  for (const sx of [-1, 1]) {
    const b = new THREE.Mesh(sideGeo, bMat);
    b.position.set(sx * (15.4 + ROWS * STEP), BASE + ROWS * RISE + 2.2, -1);
    b.rotation.y = sx < 0 ? Math.PI / 2 : -Math.PI / 2;
    group.add(b);
  }
  // the TOUR FINALS board over the far courtside boards, and a printed mat on the sand behind the far end line
  const farBoard = new THREE.Mesh(keep(new THREE.PlaneGeometry(12, 3)), bMat);
  farBoard.position.set(0, 2.45, -15.35);
  group.add(farBoard);
  const matMesh = new THREE.Mesh(keep(new THREE.PlaneGeometry(13, 3.25).rotateX(-Math.PI / 2)), keep(toon({ map: tex })));
  matMesh.position.set(0, 0.004, -(BEACH_COURT.halfL + 3.4));
  matMesh.receiveShadow = true;
  matMesh.renderOrder = 2;
  group.add(matMesh);
  // pennant strings over the side stands
  const flagParts = [];
  const flagCols = [PAL.coral, PAL.sun, PAL.teal, PAL.cream];
  for (const sx of [-1, 1]) {
    for (let k = 0; k < 26; k++) {
      const z = -14 + k * 1.1, sag = Math.sin((k / 25) * Math.PI) * 0.8;
      const tri = new THREE.ConeGeometry(0.28, 0.6, 3);
      flagParts.push({ geo: tri, matrix: mat([sx * 12.6, 6.4 - sag, z], [Math.PI, 0, 0]), color: flagCols[k % 4] });
    }
  }
  const flags = new THREE.Mesh(keep(mergeParts(flagParts)), vc);
  for (const pp of flagParts) pp.geo.dispose();
  group.add(flags);
  // the fans
  const fanCols = [PAL.coral, PAL.sun, PAL.teal, PAL.cream, '#FF8A5C', '#8FE3D6', '#FFE58A', PAL.coral];
  const skin = ['#f6d7c3', '#e8b896', '#d29a6e', '#a86e45', '#7a4b2c', '#4f2f1c'];
  const bodyGeo = keep(new THREE.CapsuleGeometry(0.2, 0.28, 1, 6).translate(0, 0.38, 0));
  const headGeo = keep(new THREE.SphereGeometry(0.15, 6, 5).translate(0, 0.84, 0));
  const fanMat = keep(toon({ color: '#FFFFFF' }));
  const n = seats.length;
  const bodies = new THREE.InstancedMesh(bodyGeo, fanMat, n), heads = new THREE.InstancedMesh(headGeo, fanMat, n);
  bodies.frustumCulled = false; heads.frustumCulled = false;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
  const col = new THREE.Color();
  const ph = new Float32Array(n);
  seats.forEach((s, i) => {
    q.setFromAxisAngle(up, s.rot);
    m4.compose(v.set(s.x, s.y, s.z), q, sc);
    bodies.setMatrixAt(i, m4); heads.setMatrixAt(i, m4);
    bodies.setColorAt(i, col.set(fanCols[Math.floor(r() * fanCols.length)]));
    heads.setColorAt(i, col.set(skin[Math.floor(r() * skin.length)]));
    ph[i] = r() * Math.PI * 2;
  });
  bodies.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  heads.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  group.add(bodies, heads);
  // celebration confetti over the court (celebrate(): about 7 s)
  const NC = 260;
  const confGeo = keep(new THREE.PlaneGeometry(0.16, 0.24));
  const confMat = keep(new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false }));
  const conf = new THREE.InstancedMesh(confGeo, confMat, NC);
  conf.frustumCulled = false; conf.visible = false;
  const cp = [];
  for (let i = 0; i < NC; i++) { cp.push({ x: (r() - 0.5) * 16, y: 6 + r() * 9, z: (r() - 0.5) * 22, sp: 1.2 + r() * 1.3, ph: r() * 6.28, w: 1 + r() * 3 }); conf.setColorAt(i, col.set([PAL.coral, PAL.sun, PAL.teal, PAL.cream][i % 4])); }
  group.add(conf);
  let celT = null, celPending = false;
  const e3 = new THREE.Euler();
  function updateConfetti(t) {
    if (celPending) { celT = t; celPending = false; conf.visible = true; }
    if (celT === null) return;
    const k = t - celT;
    if (k > 7.5) { conf.visible = false; celT = null; return; }
    for (let i = 0; i < NC; i++) {
      const c = cp[i];
      const y = c.y - k * c.sp;
      const yy = y > 0.05 ? y : 0.05;
      e3.set(t * c.w + c.ph, t * c.w * 0.7, 0);
      q.setFromEuler(e3);
      m4.compose(v.set(c.x + Math.sin(t * 1.7 + c.ph) * 0.4, yy, c.z), q, sc);
      conf.setMatrixAt(i, m4);
    }
    conf.instanceMatrix.needsUpdate = true;
  }
  let lastT = -1;
  function update(t) {
    updateConfetti(t);
    if (t - lastT < 1 / 30) return; // the bounce runs at 30 Hz
    lastT = t;
    const ba = bodies.instanceMatrix.array, ha = heads.instanceMatrix.array;
    for (let i = 0; i < n; i++) {
      const y = seats[i].y + Math.max(0, Math.sin(t * 3.2 + ph[i])) * 0.16;
      ba[i * 16 + 13] = y; ha[i * 16 + 13] = y;
    }
    bodies.instanceMatrix.needsUpdate = true; heads.instanceMatrix.needsUpdate = true;
  }
  // [intl] the boards can carry another event's name (cfg.eventTitle, e.g. the national beach event's medal matches)
  let titleNow = null, titleTex = null;
  const setTitle = (t) => {
    const want = t ? String(t).toUpperCase().slice(0, 32) : null;
    if (want === titleNow) return;
    titleNow = want;
    if (titleTex) { titleTex.dispose(); titleTex = null; }
    if (want) titleTex = bannerTexture(want);
    bMat.map = titleTex || tex; bMat.needsUpdate = true;
    matMesh.material.map = titleTex || tex; matMesh.material.needsUpdate = true;
  };
  return { group, update, celebrate: () => { celPending = true; }, setTitle, dispose: () => { bodies.dispose(); heads.dispose(); conf.dispose(); if (titleTex) titleTex.dispose(); } }; // [intl] setTitle
}
