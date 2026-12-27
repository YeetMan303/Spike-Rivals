// Spikeline Volleyball renderer: the indoor arena in the "Sunset Arcade" style (STYLE.md):
// flat two-tone court with cream lines, the slanted coral / yellow spike band in the free zone,
// a night-indigo bowl with a cheap bobbing crowd of rounded shapes, sticker banner boards,
// toon-shaded props (net, posts, referee stand, table, benches) with ink outlines.
//
// Everything is cel shaded with MeshToonMaterial and one shared 3-step ramp (textures.js
// toonRamp()); the renderer's lights are tuned so a lit floor shows the exact palette colour.

import * as THREE from '../../lib/three.module.min.js';
import { mat, mergeParts, floorRects, outlineGeometry, inkMaterial, addOutline } from './geo.js';
import {
  woodTexture, freeZoneTexture, outerFloorTexture, netTexture, stripeTexture,
  bannerTexture, adBoardTexture, wallTexture, rng, makeCanvas, toTexture, toonRamp, PAL,
} from './textures.js';
import { SKIN_TONES } from './athlete.js';
import { buildBeachVenue, BEACH_COURT } from './beach.js';

export const REF_STAND = { x: 5.85, y: 1.22, z: 0 }; // where the referee stands (feet)
const DEFAULT_BENCH = [
  { x: -8.3, z: 4.82 },  // team 0 (plays on z > 0) [bench] fixed furniture, long enough for a squad
  { x: -8.3, z: -4.82 }, // team 1
];
// [bench] team bench layout (bench.js seats the players): seat k of a team is at z = side * (Z0 + k * PITCH)
export const BENCH = { x: -8.3, len: 6.2, seatY: 0.485, z0: 2.1, pitch: 0.68, seats: 9, at: DEFAULT_BENCH }; // [bench]

const ROOM_X = 18;
const ROOM_Z = 25;
const ROOM_H = 16;

function flat(geo, y) {
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, y, 0);
  return geo;
}

/** Cel-shaded material on the shared ramp. */
export function toon(o = {}) {
  return new THREE.MeshToonMaterial({ gradientMap: toonRamp(), ...o });
}

/** Linear-space ratio b / a as a colour (tints a map painted in colour a to read as colour b). */
function tint(a, b) {
  const ca = new THREE.Color(a), cb = new THREE.Color(b);
  return new THREE.Color().setRGB(cb.r / ca.r, cb.g / ca.g, cb.b / ca.b, THREE.LinearSRGBColorSpace);
}

/**
 * Court: back zones + front zone (material group 1) as one geometry. UVs follow the regulation
 * 9 x 18 m layout (a bigger court runs past the paint's edges, which are plain court colour).
 */
function courtGeometry(W, H, A) {
  const rects = [[-W, -H, W, -A, 0], [-W, A, W, H, 0], [-W, -A, W, A, 1]];
  const pos = [], uv = [], nor = [], idx = [];
  const g = new THREE.BufferGeometry();
  rects.forEach((r, k) => {
    const [x0, z0, x1, z1] = r;
    const v = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
    for (const [x, z] of v) {
      pos.push(x, 0, z);
      nor.push(0, 1, 0);
      uv.push((x + 4.5) / 9, 1 - (z + 9) / 18);
    }
    const b = k * 4;
    idx.push(b, b + 2, b + 1, b, b + 3, b + 2);
  });
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.addGroup(0, 12, 0);
  g.addGroup(12, 6, 1);
  g.computeBoundingSphere();
  return g;
}

/** Cartoon stadium lamp: sun-yellow disc, cream core, ink ring (alpha-tested, no glow pass). */
function lampTexture() {
  const S = 64;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  g.clearRect(0, 0, S, S);
  const ring = (r, col) => { g.beginPath(); g.arc(S / 2, S / 2, r, 0, Math.PI * 2); g.fillStyle = col; g.fill(); };
  ring(31, PAL.ink);
  ring(25, PAL.sun);
  ring(15, PAL.cream);
  return toTexture(c, { mipmaps: false });
}

export function buildArena({ quality = 'high', anisotropy = 4 } = {}) {
  const group = new THREE.Group();
  group.name = 'arena';
  const disposables = [];
  const keep = (x) => { disposables.push(x); return x; };
  const shadowCasters = [];
  const inks = []; // outline hulls: hidden on the low tier
  const ink = keep(inkMaterial(0.028));
  const inkThin = keep(inkMaterial(0.016));
  const outline = (mesh, m = ink) => { const o = addOutline(mesh, m); keep(o.geometry); inks.push(o); return o; };

  // ---------------------------------------------------------------- floors (flat paint)
  const outerTex = keep(outerFloorTexture());
  const outer = new THREE.Mesh(
    keep(flat(new THREE.PlaneGeometry(ROOM_X * 2, ROOM_Z * 2), -0.02)),
    keep(toon({ map: outerTex })),
  );
  outer.receiveShadow = true;
  group.add(outer);

  const fzTex = keep(freeZoneTexture());
  fzTex.anisotropy = anisotropy;
  const freeZone = new THREE.Mesh(
    keep(flat(new THREE.PlaneGeometry(18, 28), -0.004)),
    keep(toon({ map: fzTex })),
  );
  freeZone.receiveShadow = true;
  group.add(freeZone);

  // court: flat sand-orange paint, the front zones a shade deeper (material group 1)
  const paint = keep(woodTexture(512));
  paint.anisotropy = anisotropy;
  const courtMats = [
    keep(toon({ map: paint })),
    keep(toon({ map: paint, color: tint(PAL.court, '#EC9A4F') })),
  ];
  const court = new THREE.Mesh(keep(courtGeometry(4.5, 9, 3)), courtMats);
  court.receiveShadow = true;
  group.add(court);

  // ---------------------------------------------------------------- lines (5 cm, inside the court)
  const L = 0.05;
  // W, H: half width and half length; A: attack line distance from the net (setCourtSize redraws them)
  function lineRects(W, H, A) {
    const rects = [
      [-W, -H, -W + L, H], [W - L, -H, W, H],   // sidelines
      [-W, -H, W, -H + L], [-W, H - L, W, H],   // end lines
      [-W, -L / 2, W, L / 2],                   // centre line
      [-W, A - L, W, A], [-W, -A, W, -A + L],   // attack lines
    ];
    // dashed attack-line extensions: five 15 cm dashes, 20 cm apart, outside each sideline
    for (const sx of [-1, 1]) {
      for (const az of [A - L, -A]) {
        for (let i = 0; i < 5; i++) {
          const a = W + 0.2 + i * 0.35;
          rects.push([sx * a, az, sx * (a + 0.15), az + L]);
        }
      }
    }
    // service-zone ticks behind the end lines (15 cm marks at the sideline extensions)
    for (const sx of [-1, 1]) {
      for (const ez of [-1, 1]) {
        const z0 = ez * (H + 0.2);
        rects.push([sx * W, z0, sx * (W - L), z0 + ez * 0.15]);
      }
    }
    return rects;
  }
  // a thin ink edge just outside the playing area keeps the boundary crisp on both oranges
  const E = 0.03;
  const edgeRects = (W, H) => [[-W - E, -H - E, -W, H + E], [W, -H - E, W + E, H + E], [-W, -H - E, W, -H], [-W, H, W, H + E]];
  const lineMat = keep(toon({ color: PAL.cream }));
  const lines = new THREE.Mesh(keep(floorRects(lineRects(4.5, 9, 3), 0.003)), lineMat);
  lines.receiveShadow = true;
  group.add(lines);
  const edgeMat = keep(toon({ color: PAL.ink }));
  const edge = new THREE.Mesh(keep(floorRects(edgeRects(4.5, 9), 0.002)), edgeMat);
  edge.receiveShadow = true;
  group.add(edge);

  // ---------------------------------------------------------------- net
  const net = new THREE.Group();
  const netTex = keep(netTexture());
  const netMesh = new THREE.Mesh(
    keep(new THREE.PlaneGeometry(9.5, 0.94)),
    keep(new THREE.MeshBasicMaterial({ map: netTex, transparent: true, side: THREE.DoubleSide, depthWrite: false })),
  );
  netMesh.position.set(0, 1.93, 0);
  netMesh.renderOrder = 2;
  net.add(netMesh);
  const cream = PAL.cream;
  const netFrame = keep(mergeParts([
    { geo: new THREE.BoxGeometry(9.5, 0.07, 0.02), matrix: mat([0, 2.395, 0]), color: cream },
    { geo: new THREE.BoxGeometry(9.5, 0.05, 0.016), matrix: mat([0, 1.455, 0]), color: cream },
    { geo: new THREE.BoxGeometry(0.05, 0.98, 0.016), matrix: mat([-4.475, 1.93, 0]), color: cream },
    { geo: new THREE.BoxGeometry(0.05, 0.98, 0.016), matrix: mat([4.475, 1.93, 0]), color: cream },
  ]));
  const vcMat = keep(toon({ vertexColors: true }));
  const netFrameMesh = new THREE.Mesh(netFrame, vcMat);
  net.add(netFrameMesh);
  outline(netFrameMesh, inkThin);
  // cables to the posts: plain ink lines
  const cables = new THREE.Mesh(keep(mergeParts([
    { geo: new THREE.CylinderGeometry(0.008, 0.008, 10.4, 4), matrix: mat([0, 2.42, 0], [0, 0, Math.PI / 2]) },
    { geo: new THREE.CylinderGeometry(0.006, 0.006, 10.4, 4), matrix: mat([0, 1.44, 0], [0, 0, Math.PI / 2]) },
  ], { color: false })), keep(new THREE.MeshBasicMaterial({ color: PAL.ink })));
  net.add(cables);

  // antennas: 1.8 m, coral / cream 10 cm stripes, 0.8 m above the net
  const antTex = keep(stripeTexture());
  const antGeo = keep(new THREE.CylinderGeometry(0.014, 0.014, 1.8, 6));
  const antMat = keep(toon({ map: antTex }));
  for (const sx of [-1, 1]) {
    const a = new THREE.Mesh(antGeo, antMat);
    a.position.set(sx * 4.51, 1.43 + 0.9, 0);
    net.add(a);
    outline(a, inkThin);
  }
  group.add(net);

  // posts: cream pole, chunky coral pad with sun-yellow bands, indigo foot
  const posts = keep(mergeParts([-1, 1].flatMap((sx) => [
    { geo: new THREE.CylinderGeometry(0.055, 0.055, 2.56, 8), matrix: mat([sx * 5.2, 1.28, 0]), color: cream },
    { geo: new THREE.CylinderGeometry(0.17, 0.17, 1.95, 12), matrix: mat([sx * 5.2, 1.0, 0]), color: PAL.coral },
    { geo: new THREE.CylinderGeometry(0.175, 0.175, 0.12, 12), matrix: mat([sx * 5.2, 1.72, 0]), color: PAL.sun },
    { geo: new THREE.CylinderGeometry(0.175, 0.175, 0.12, 12), matrix: mat([sx * 5.2, 0.32, 0]), color: PAL.sun },
    { geo: new THREE.BoxGeometry(0.5, 0.05, 0.5), matrix: mat([sx * 5.2, 0.025, 0]), color: PAL.indigo },
  ])));
  const postMesh = new THREE.Mesh(posts, vcMat);
  shadowCasters.push(postMesh);
  group.add(postMesh);
  outline(postMesh);

  // referee stand outside the +x post: teal frame, indigo deck
  const R = REF_STAND;
  const frame = PAL.teal;
  const standParts = [
    { geo: new THREE.BoxGeometry(0.75, 0.08, 0.75), matrix: mat([R.x, R.y - 0.04, R.z]), color: PAL.indigoHi },
  ];
  for (const dx of [-0.32, 0.32]) {
    for (const dz of [-0.32, 0.32]) {
      standParts.push({ geo: new THREE.BoxGeometry(0.06, R.y, 0.06), matrix: mat([R.x + dx, R.y / 2, R.z + dz]), color: frame });
    }
    // railing posts
    standParts.push({ geo: new THREE.BoxGeometry(0.045, 0.9, 0.045), matrix: mat([R.x + dx, R.y + 0.45, R.z - 0.34]), color: frame });
    standParts.push({ geo: new THREE.BoxGeometry(0.045, 0.9, 0.045), matrix: mat([R.x + dx, R.y + 0.45, R.z + 0.34]), color: frame });
  }
  standParts.push({ geo: new THREE.BoxGeometry(0.7, 0.05, 0.05), matrix: mat([R.x, R.y + 0.9, R.z - 0.34]), color: PAL.sun });
  standParts.push({ geo: new THREE.BoxGeometry(0.7, 0.05, 0.05), matrix: mat([R.x, R.y + 0.9, R.z + 0.34]), color: PAL.sun });
  // ladder on the outside
  for (let i = 0; i < 4; i++) {
    standParts.push({ geo: new THREE.BoxGeometry(0.22, 0.04, 0.5), matrix: mat([R.x + 0.5, 0.3 * (i + 1) - 0.05, R.z]), color: cream });
  }
  standParts.push({ geo: new THREE.BoxGeometry(0.05, R.y, 0.05), matrix: mat([R.x + 0.6, R.y / 2, R.z - 0.25]), color: frame });
  standParts.push({ geo: new THREE.BoxGeometry(0.05, R.y, 0.05), matrix: mat([R.x + 0.6, R.y / 2, R.z + 0.25]), color: frame });
  const stand = new THREE.Mesh(keep(mergeParts(standParts)), vcMat);
  shadowCasters.push(stand);
  group.add(stand);
  outline(stand, inkThin);

  // scorer's table opposite the referee: indigo with a spike-band top edge
  const table = new THREE.Mesh(keep(mergeParts([
    { geo: new THREE.BoxGeometry(0.7, 0.66, 2.2), matrix: mat([-8.4, 0.33, 0]), color: PAL.indigoHi },
    { geo: new THREE.BoxGeometry(0.72, 0.07, 2.25), matrix: mat([-8.4, 0.695, 0]), color: PAL.coral },
    { geo: new THREE.BoxGeometry(0.72, 0.06, 2.25), matrix: mat([-8.4, 0.76, 0]), color: PAL.sun },
  ])), vcMat);
  shadowCasters.push(table);
  group.add(table);
  outline(table);

  // ---------------------------------------------------------------- team benches
  const benchFrame = keep(mergeParts([
    { geo: new THREE.BoxGeometry(0.44, 0.07, BENCH.len), matrix: mat([0, 0.45, 0]), color: cream }, // [bench] 6.2 m
    ...[-2.9, -0.97, 0.97, 2.9].map((z) => ({ geo: new THREE.BoxGeometry(0.36, 0.42, 0.07), matrix: mat([0, 0.21, z]), color: PAL.indigoHi })), // [bench]
  ]));
  const benchInk = keep(outlineGeometry(benchFrame));
  const benchBackGeo = keep(new THREE.BoxGeometry(0.08, 0.45, BENCH.len)); // [bench]
  const benchBackInk = keep(outlineGeometry(benchBackGeo));
  const benches = [0, 1].map((i) => {
    const g = new THREE.Group();
    const seat = new THREE.Mesh(benchFrame, vcMat);
    g.add(seat);
    inks.push(addOutline(seat, ink, benchInk));
    const backMat = keep(toon({ color: i === 0 ? PAL.coral : PAL.teal }));
    const back = new THREE.Mesh(benchBackGeo, backMat);
    back.position.set(-0.2, 0.72, 0);
    g.add(back);
    inks.push(addOutline(back, ink, benchBackInk));
    g.userData.backMat = backMat;
    g.userData.back = back;
    g.position.set(DEFAULT_BENCH[i].x, 0, DEFAULT_BENCH[i].z);
    group.add(g);
    shadowCasters.push(seat, back);
    return g;
  });

  // ---------------------------------------------------------------- sticker boards around the free zone
  // One scrolling texture; each board's UVs repeat it once per 14 m.
  const adTex = keep(adBoardTexture());
  adTex.anisotropy = anisotropy;
  const boardBody = keep(toon({ color: PAL.ink }));
  const boardFace = keep(new THREE.MeshBasicMaterial({ map: adTex, toneMapped: false }));
  const boards = [];
  const addBoard = (len, x, z, rotY) => {
    const fg = keep(new THREE.PlaneGeometry(len, 0.8));
    const uv = fg.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * (len / 14));
    const face = new THREE.Mesh(fg, boardFace);
    const body = new THREE.Mesh(keep(new THREE.BoxGeometry(len, 0.95, 0.2)), boardBody);
    const g = new THREE.Group();
    face.position.set(0, 0.5, -0.101);
    face.rotation.y = Math.PI; // face the court
    body.position.set(0, 0.475, 0);
    g.add(body, face);
    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    group.add(g);
    boards.push({ g, len });
  };
  // the group's local -z points at the court
  addBoard(26, -9.7, 0, -Math.PI / 2);
  addBoard(26, 9.7, 0, Math.PI / 2);
  addBoard(19.2, 0, -14.7, Math.PI);
  addBoard(19.2, 0, 14.7, 0);

  // ---------------------------------------------------------------- walls, banners, lamps (the indigo bowl)
  const wallTex = keep(wallTexture());
  const wallMat = keep(new THREE.MeshBasicMaterial({ map: wallTex }));
  const indoorDecor = []; // walls, banners, lamps: hidden at the beach
  const addWall = (w, x, z, rotY) => {
    const m = new THREE.Mesh(keep(new THREE.PlaneGeometry(w, ROOM_H)), wallMat);
    m.position.set(x, ROOM_H / 2 - 0.02, z);
    m.rotation.y = rotY;
    group.add(m);
    indoorDecor.push(m);
  };
  addWall(ROOM_X * 2, 0, -ROOM_Z, 0);
  addWall(ROOM_X * 2, 0, ROOM_Z, Math.PI);
  addWall(ROOM_Z * 2, -ROOM_X, 0, Math.PI / 2);
  addWall(ROOM_Z * 2, ROOM_X, 0, -Math.PI / 2);

  const addBanner = (word, w, h, x, y, z, rotY) => {
    const tex = keep(bannerTexture(word));
    tex.anisotropy = anisotropy;
    const m = new THREE.Mesh(keep(new THREE.PlaneGeometry(w, h)), keep(new THREE.MeshBasicMaterial({ map: tex, toneMapped: false })));
    m.position.set(x, y, z);
    m.rotation.y = rotY;
    group.add(m);
    indoorDecor.push(m);
  };
  addBanner(null, 16, 4, 0, 6.8, -ROOM_Z + 0.05, 0);
  addBanner('SIDE OUT', 16, 4, 0, 6.8, ROOM_Z - 0.05, Math.PI);
  addBanner('DIG DEEP', 12, 3, -ROOM_X + 0.05, 7.4, 0, Math.PI / 2);
  addBanner('BLOCK PARTY', 12, 3, ROOM_X - 0.05, 7.4, 0, -Math.PI / 2);

  // lamps: a row of flat cartoon spotlights high on each end wall, on an ink truss
  const lampMat = keep(new THREE.MeshBasicMaterial({ map: keep(lampTexture()), alphaTest: 0.5, toneMapped: false, fog: false }));
  const lampN = 9;
  const lamps = new THREE.InstancedMesh(keep(new THREE.PlaneGeometry(1.3, 1.3)), lampMat, lampN * 2);
  const m4 = new THREE.Matrix4();
  let li = 0;
  for (const ez of [-1, 1]) {
    for (let i = 0; i < lampN; i++) {
      const x = -12 + (24 * i) / (lampN - 1);
      m4.copy(mat([x, 10.8, ez * (ROOM_Z - 0.12)], [0, ez < 0 ? 0 : Math.PI, 0]));
      lamps.setMatrixAt(li++, m4);
    }
  }
  group.add(lamps);
  indoorDecor.push(lamps);
  for (const ez of [-1, 1]) {
    const tr = new THREE.Mesh(keep(new THREE.BoxGeometry(27, 0.3, 0.3)), boardBody);
    tr.position.set(0, 11.6, ez * (ROOM_Z - 0.2));
    group.add(tr);
    indoorDecor.push(tr);
  }

  // ---------------------------------------------------------------- bleachers + crowd
  // Risers in two indigo shades with a coral nosing on every step (beach: teal and cream);
  // the crowd is rounded beans with round heads, bobbing, in palette colours.
  const r = rng(1234);
  const fanPalette = [PAL.coral, PAL.sun, PAL.teal, PAL.cream, PAL.coral, PAL.sun, PAL.teal, '#FF8A5C', '#8FE3D6', '#FFE58A'];
  const headTones = SKIN_TONES && SKIN_TONES.length ? SKIN_TONES : ['#f1c9a5', '#d9a679', '#a8754f', '#6e4a32'];
  const bodyGeo = keep(new THREE.CapsuleGeometry(0.19, 0.26, 2, 7).translate(0, 0.36, 0));
  const bodyGeoLow = keep(new THREE.CapsuleGeometry(0.19, 0.26, 1, 5).translate(0, 0.36, 0));
  const headGeo = keep(new THREE.SphereGeometry(0.14, 8, 6).translate(0, 0.8, 0));
  const headGeoLow = keep(new THREE.SphereGeometry(0.14, 5, 4).translate(0, 0.8, 0));
  const standMat = keep(toon({ vertexColors: true }));
  // indoor: the crowd sits in the dim bowl (cool tint) so the lit court stays the stage
  const CROWD_TINT = { indoor: tint('#FFFFFF', '#B9B0D9'), beach: tint('#FFFFFF', '#E9DFEE') };
  const crowdMat = keep(toon({ color: CROWD_TINT.indoor }));
  const stands = [];
  const STAND_COLS = {
    indoor: { riser: [PAL.indigoHi, '#33236C'], nose: PAL.coral },
    beach: { riser: [PAL.teal, '#14A898'], nose: PAL.cream },
  };

  // rowPos(i) -> { x, z, w, d, top, out, rot, along(a, j) } ; rot: yaw that turns +z to face the court
  const makeStand = (key, rows, spots, rowPos) => {
    const seats = [];
    const build = (cols) => {
      const parts = [];
      for (let rI = 0; rI < rows; rI++) {
        const P = rowPos(rI);
        const lit = 1 - 0.06 * rI;
        parts.push({ geo: new THREE.BoxGeometry(P.w, P.top, P.d), matrix: mat([P.x, P.top / 2, P.z]), color: new THREE.Color(cols.riser[rI % 2]).multiplyScalar(lit) });
        const [ox, oz] = P.out;
        const half = ox ? P.w / 2 : P.d / 2;
        parts.push({
          geo: new THREE.BoxGeometry(ox ? 0.09 : P.w, 0.05, ox ? P.d : 0.09),
          matrix: mat([P.x - ox * (half - 0.045), P.top + 0.02, P.z - oz * (half - 0.045)]), color: cols.nose,
        });
      }
      const geo = keep(mergeParts(parts));
      for (const p of parts) p.geo.dispose();
      return geo;
    };
    const geos = { indoor: build(STAND_COLS.indoor), beach: build(STAND_COLS.beach) };
    for (let rI = 0; rI < rows; rI++) {
      const P = rowPos(rI);
      const lit = 1 - 0.07 * rI;
      for (let s = 0; s < spots; s++) {
        if (r() > 0.82) continue;
        const along = (s + 0.5) / spots - 0.5;
        const jitter = (r() - 0.5) * 0.08;
        const sp = P.along(along, jitter);
        seats.push({ x: sp.x + P.out[0] * 0.1, y: P.top + 0.02, z: sp.z + P.out[1] * 0.1, s: 0.9 + r() * 0.22, rot: P.rot + (r() - 0.5) * 0.35, lit });
      }
    }
    const standMesh = new THREE.Mesh(geos.indoor, standMat);
    group.add(standMesh);
    // shuffle so that a reduced count still covers the whole stand
    for (let i = seats.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [seats[i], seats[j]] = [seats[j], seats[i]];
    }
    const n = seats.length;
    const bodies = new THREE.InstancedMesh(bodyGeo, crowdMat, n);
    const heads = new THREE.InstancedMesh(headGeo, crowdMat, n);
    bodies.frustumCulled = false;
    heads.frustumCulled = false;
    const baseY = new Float32Array(n);
    const phase = new Float32Array(n);
    const freq = new Float32Array(n);
    const col = new THREE.Color();
    const qRot = new THREE.Quaternion();
    const vS = new THREE.Vector3();
    const vP = new THREE.Vector3();
    const yAxis = new THREE.Vector3(0, 1, 0);
    seats.forEach((st, i) => {
      qRot.setFromAxisAngle(yAxis, st.rot);
      m4.compose(vP.set(st.x, st.y, st.z), qRot, vS.set(st.s, st.s, st.s));
      bodies.setMatrixAt(i, m4);
      heads.setMatrixAt(i, m4);
      baseY[i] = st.y;
      phase[i] = r() * Math.PI * 2;
      freq[i] = 1.5 + r() * 2.5;
      bodies.setColorAt(i, col.set(fanPalette[Math.floor(r() * fanPalette.length)]).multiplyScalar(st.lit));
      heads.setColorAt(i, col.set(headTones[Math.floor(r() * headTones.length)]).multiplyScalar(st.lit));
    });
    bodies.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    heads.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    group.add(bodies, heads);
    const st = { key, mesh: standMesh, geos, bodies, heads, seats, baseY, phase, freq, n };
    stands.push(st);
    return st;
  };

  const ROWS = 6;
  const step = 0.85;
  const rise = 0.42;
  for (const sx of [-1, 1]) {
    makeStand(sx < 0 ? 'sideL' : 'sideR', ROWS, 40, (i) => ({
      x: sx * (10.4 + i * step), z: 0, w: step, d: 26, top: 0.45 + i * rise,
      out: [sx, 0], rot: sx < 0 ? Math.PI / 2 : -Math.PI / 2,
      along: (a, j) => ({ x: sx * (10.4 + i * step) + j, z: a * 25 }),
    }));
  }
  for (const ez of [-1, 1]) {
    makeStand(ez < 0 ? 'endFar' : 'endNear', ROWS, 29, (i) => ({
      x: 0, z: ez * (15.7 + i * step), w: 19, d: step, top: 0.45 + i * rise,
      out: [0, ez], rot: ez < 0 ? 0 : Math.PI,
      along: (a, j) => ({ x: a * 18.5, z: ez * (15.7 + i * step) + j }),
    }));
  }

  const CROWD = { low: 0.45, medium: 0.8, high: 1 };
  let crowdFraction = CROWD[quality] || 1;
  const applyCrowdCount = () => {
    const lo = crowdFraction < 0.5;
    for (const st of stands) {
      st.bodies.geometry = lo ? bodyGeoLow : bodyGeo;
      st.heads.geometry = lo ? headGeoLow : headGeo;
      const c = Math.max(1, Math.floor(st.n * crowdFraction));
      st.bodies.count = c;
      st.heads.count = c;
    }
  };
  applyCrowdCount();

  // ---------------------------------------------------------------- beach venue (2v2 mode)
  const beach = buildBeachVenue({ anisotropy, roomX: ROOM_X, roomZ: ROOM_Z, quality });
  beach.group.visible = false;
  group.add(beach.group);
  const indoorOnly = [outer, freeZone, court, lines, edge, postMesh, ...benches];
  let venue = 'indoor';
  // 'beach': sand, tape lines, narrower net and beach posts; 'indoor': the painted court
  function setVenue(v) {
    v = v === 'beach' ? 'beach' : v === 'coliseum' ? 'coliseum' : 'indoor'; // [coliseum] third venue: indoor court, coliseum.js does the rest
    if (venue === v) return; // [coliseum]
    venue = v; // [coliseum]
    const b = v === 'beach', col = v === 'coliseum'; // [coliseum]
    const kit = b ? 'beach' : 'indoor'; // [coliseum]
    for (const m of indoorOnly) m.visible = !b;
    for (const m of indoorDecor) m.visible = !b && !col; // [coliseum] walls, banners, lamps: not in the coliseum
    outer.visible = !b && !col; // [coliseum] the coliseum lays its own floor
    for (const st of stands) st.mesh.geometry = st.geos[kit]; // [coliseum]
    crowdMat.color.copy(CROWD_TINT[kit]); // [coliseum]
    beach.group.visible = b;
    net.scale.x = b ? BEACH_COURT.netW / 9.5 : courtSize.netScale;
  }
  // 'big' (cfg.bigCourt): a 10.8 m x 21.6 m indoor court; the sim's COURT says where the lines are
  const courtSize = { big: false, netScale: 1, standDx: 0 };
  function setCourtSize(big, W = 4.5, H = 9, A = 3) {
    big = !!big;
    if (courtSize.big === big) return courtSize;
    courtSize.big = big;
    const g = floorRects(lineRects(W, H, A), 0.003);
    lines.geometry.dispose(); lines.geometry = g; keep(g);
    const eg = floorRects(edgeRects(W, H), 0.002);
    edge.geometry.dispose(); edge.geometry = eg; keep(eg);
    const cg = courtGeometry(W, H, A);
    court.geometry.dispose(); court.geometry = cg; keep(cg);
    // the free zone grows with the court so the end marks stay behind the end lines
    const fz = big ? Math.max(1, H / 9) : 1;
    freeZone.scale.set(fz, 1, fz);
    courtSize.netScale = (2 * W + 0.5) / 9.5;
    if (venue !== 'beach') net.scale.x = courtSize.netScale;
    postMesh.scale.x = (W + 0.7) / 5.2;
    courtSize.standDx = W + 1.35 - REF_STAND.x;
    stand.position.x = courtSize.standDx;
    return courtSize;
  }

  // ---------------------------------------------------------------- API
  function setShadows(on) {
    for (const m of shadowCasters) m.castShadow = !!on;
    beach.setShadows(!!on);
  }
  // shadow maps only on the high tier (medium / low use the renderer's contact blobs)
  setShadows(quality === 'high');
  const setInks = (on) => { for (const o of inks) o.visible = on; beach.setInks(on); };
  setInks(quality !== 'low');

  function setQuality(q) {
    crowdFraction = CROWD[q] || 1;
    applyCrowdCount();
    setShadows(q === 'high');
    setInks(q !== 'low');
  }

  function setTeams(teams) {
    const col = new THREE.Color();
    for (let i = 0; i < 2; i++) {
      const t = teams && teams[i];
      const c = (t && t.colors && t.colors.primary) || (i === 0 ? PAL.coral : PAL.teal);
      benches[i].userData.backMat.color.set(c);
    }
    // fan sections: about 40% of the fans on each half wear their team's colours
    const fr = rng(99);
    for (const st of stands) {
      for (let i = 0; i < st.n; i++) {
        const z = st.seats[i].z;
        const ti = z >= 0 ? 0 : 1;
        const t = teams && teams[ti];
        let c;
        if (t && t.colors && fr() < 0.4) c = fr() < 0.7 ? t.colors.primary : t.colors.secondary;
        else c = fanPalette[Math.floor(fr() * fanPalette.length)];
        st.bodies.setColorAt(i, col.set(c || PAL.cream).multiplyScalar(st.seats[i].lit));
      }
      if (st.bodies.instanceColor) st.bodies.instanceColor.needsUpdate = true;
    }
  }

  /**
   * @param {number} t       seconds
   * @param {object} o       { excite 0..1, camZ, benchSpots: [{x,z}|null, {x,z}|null] }
   */
  function update(t, o = {}) {
    const excite = o.excite || 0;
    // hide the end stand the camera sits in
    for (const st of stands) {
      let vis = true;
      if (st.key === 'endNear') vis = !(o.camZ > 10);
      if (st.key === 'endFar') vis = !(o.camZ < -10);
      if (venue === 'coliseum') vis = false; // [coliseum] the coliseum has its own bowl and crowd
      st.mesh.visible = vis;
      st.bodies.visible = vis;
      st.heads.visible = vis;
      if (!vis) continue;
      // bob: a little hop all the time, big jumps after a point
      const amp = 0.03 + 0.24 * excite;
      const ba = st.bodies.instanceMatrix.array;
      const ha = st.heads.instanceMatrix.array;
      const count = st.bodies.count;
      const sp = 1 + excite * 1.5;
      for (let i = 0; i < count; i++) {
        const y = st.baseY[i] + amp * Math.max(0, Math.sin(t * st.freq[i] * sp + st.phase[i]));
        ba[i * 16 + 13] = y;
        ha[i * 16 + 13] = y;
      }
      st.bodies.instanceMatrix.needsUpdate = true;
      st.heads.instanceMatrix.needsUpdate = true;
    }
    if (venue === 'beach') beach.update(t);
    // boards scroll slowly
    adTex.offset.x = (t * 0.02) % 1;
    // [bench] benches are fixed furniture beside the court (they used to follow the off-court players
    // onto the floor); o.benchSpots is ignored. bench.js walks the players to their seats.
  }

  function dispose() {
    for (const d of disposables) if (d && d.dispose) d.dispose();
    beach.dispose();
    for (const st of stands) { st.bodies.dispose(); st.heads.dispose(); }
    lamps.dispose();
  }

  function setNetHeight(height) { net.position.y = height - 2.43; }

  const parts = { freeZone, boardFace }; // [coliseum] the coliseum dresses these in championship trim
  parts.setBrandBoards = (list) => adTex.userData.setBrands?.(list); // [deals] career brand panels on the courtside boards (redraws the one board texture)
  return { group, setQuality, setTeams, update, dispose, benches, setVenue, setCourtSize, setNetHeight, courtSize, parts, setBeachFinals: (on) => beach.setFinals(on), beachCelebrate: () => beach.celebrate(), setBeachTitle: (t) => beach.setFinalsTitle?.(t) }; // [coliseum] [sand] setBeachFinals, beachCelebrate [intl] setBeachTitle
}
