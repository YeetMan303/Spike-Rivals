// Spikeline Volleyball renderer: the indoor arena (floor, lines, net, posts,
// referee stand, benches, LED boards, bleachers with an instanced crowd, walls,
// banners and light rigs).

import * as THREE from '../../lib/three.module.min.js';
import { mat, mergeParts, floorRects } from './geo.js';
import {
  woodTexture, woodRoughnessTexture, freeZoneTexture, outerFloorTexture, netTexture, stripeTexture,
  bannerTexture, adBoardTexture, wallTexture, radialTexture, rng,
} from './textures.js';
import { SKIN_TONES } from './athlete.js';
import { buildBeachVenue, BEACH_COURT } from './beach.js';

export const REF_STAND = { x: 5.85, y: 1.22, z: 0 }; // where the referee stands (feet)
const DEFAULT_BENCH = [
  { x: -8.3, z: 4.5 },  // team 0 (plays on z > 0)
  { x: -8.3, z: -4.5 }, // team 1
];

const ROOM_X = 18;
const ROOM_Z = 25;
const ROOM_H = 16;

function flat(geo, y) {
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, y, 0);
  return geo;
}

/**
 * Court boards: back zones + front zone (material group 1) as one geometry. UVs follow the
 * regulation 9 x 18 m layout (a bigger court just repeats more boards instead of stretching).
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

export function buildArena({ quality = 'high', anisotropy = 4 } = {}) {
  const group = new THREE.Group();
  group.name = 'arena';
  const disposables = [];
  const keep = (x) => { disposables.push(x); return x; };
  const shadowCasters = [];

  // ---------------------------------------------------------------- floors
  const outerTex = keep(outerFloorTexture());
  const outer = new THREE.Mesh(
    keep(flat(new THREE.PlaneGeometry(ROOM_X * 2, ROOM_Z * 2), -0.02)),
    keep(new THREE.MeshStandardMaterial({ map: outerTex, roughness: 0.85 })),
  );
  outer.receiveShadow = true;
  outer.renderOrder = -2; // floors first: the high-quality floor reflections draw right after them
  group.add(outer);

  const fzTex = keep(freeZoneTexture());
  fzTex.anisotropy = anisotropy;
  const freeZone = new THREE.Mesh(
    keep(flat(new THREE.PlaneGeometry(18, 28), -0.004)),
    keep(new THREE.MeshStandardMaterial({ map: fzTex, roughness: 0.42, envMapIntensity: 0.7 })),
  );
  freeZone.receiveShadow = true;
  freeZone.renderOrder = -2;
  group.add(freeZone);

  // court: lacquered maple with a darker stained front zone (one mesh, two material groups)
  const wood = keep(woodTexture(1024));
  wood.anisotropy = anisotropy;
  const courtMats = [
    keep(new THREE.MeshStandardMaterial({ map: wood, roughness: 0.34, metalness: 0, envMapIntensity: 1.0 })),
    keep(new THREE.MeshStandardMaterial({ map: wood, color: new THREE.Color(0.8, 0.58, 0.42), roughness: 0.34, metalness: 0, envMapIntensity: 1.0 })),
  ];
  // medium / high: per-board sheen, duller seams and scuffs (made on first use)
  let woodRough = null;
  const setWoodGloss = (on) => {
    if (on && !woodRough) {
      woodRough = keep(woodRoughnessTexture(512));
      woodRough.anisotropy = anisotropy;
    }
    for (const m of courtMats) {
      m.roughnessMap = on ? woodRough : null;
      m.roughness = on ? 0.48 : 0.34;
      m.needsUpdate = true;
    }
  };
  setWoodGloss(quality !== 'low');
  const court = new THREE.Mesh(keep(courtGeometry(4.5, 9, 3)), courtMats);
  court.receiveShadow = true;
  court.renderOrder = -2;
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
  const rects = lineRects(4.5, 9, 3);
  const lines = new THREE.Mesh(
    keep(floorRects(rects, 0.003)),
    keep(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, envMapIntensity: 0.5 })),
  );
  lines.receiveShadow = true;
  group.add(lines);

  // ---------------------------------------------------------------- net
  const net = new THREE.Group();
  const netTex = keep(netTexture());
  const netMesh = new THREE.Mesh(
    keep(new THREE.PlaneGeometry(9.5, 0.94)),
    keep(new THREE.MeshStandardMaterial({
      map: netTex, transparent: true, side: THREE.DoubleSide, depthWrite: false, roughness: 0.9,
    })),
  );
  netMesh.position.set(0, 1.93, 0);
  netMesh.renderOrder = 2;
  net.add(netMesh);
  const white = '#f7f7f4';
  const cable = '#8b8f96';
  const netFrame = mergeParts([
    { geo: new THREE.BoxGeometry(9.5, 0.07, 0.014), matrix: mat([0, 2.395, 0]), color: white },
    { geo: new THREE.BoxGeometry(9.5, 0.05, 0.012), matrix: mat([0, 1.455, 0]), color: white },
    { geo: new THREE.BoxGeometry(0.05, 0.98, 0.012), matrix: mat([-4.475, 1.93, 0]), color: white },
    { geo: new THREE.BoxGeometry(0.05, 0.98, 0.012), matrix: mat([4.475, 1.93, 0]), color: white },
    { geo: new THREE.CylinderGeometry(0.005, 0.005, 10.4, 5), matrix: mat([0, 2.42, 0], [0, 0, Math.PI / 2]), color: cable },
    { geo: new THREE.CylinderGeometry(0.004, 0.004, 10.4, 5), matrix: mat([0, 1.44, 0], [0, 0, Math.PI / 2]), color: cable },
  ]);
  keep(netFrame);
  const vcMat = keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }));
  net.add(new THREE.Mesh(netFrame, vcMat));

  // antennas: 1.8 m, red/white 10 cm stripes, 0.8 m above the net
  const antTex = keep(stripeTexture());
  const antGeo = keep(new THREE.CylinderGeometry(0.01, 0.01, 1.8, 8));
  const antMat = keep(new THREE.MeshStandardMaterial({ map: antTex, roughness: 0.5 }));
  for (const sx of [-1, 1]) {
    const a = new THREE.Mesh(antGeo, antMat);
    a.position.set(sx * 4.51, 1.43 + 0.9, 0);
    net.add(a);
  }
  group.add(net);

  // posts with protective pads
  const posts = mergeParts([-1, 1].flatMap((sx) => [
    { geo: new THREE.CylinderGeometry(0.05, 0.05, 2.56, 10), matrix: mat([sx * 5.2, 1.28, 0]), color: '#b9c0c9' },
    { geo: new THREE.CylinderGeometry(0.15, 0.15, 1.95, 14), matrix: mat([sx * 5.2, 1.0, 0]), color: '#13315c' },
    { geo: new THREE.CylinderGeometry(0.152, 0.152, 0.08, 14), matrix: mat([sx * 5.2, 1.75, 0]), color: '#ffb703' },
    { geo: new THREE.CylinderGeometry(0.152, 0.152, 0.08, 14), matrix: mat([sx * 5.2, 0.3, 0]), color: '#ffb703' },
    { geo: new THREE.BoxGeometry(0.5, 0.03, 0.5), matrix: mat([sx * 5.2, 0.015, 0]), color: '#2a2f38' },
  ]));
  keep(posts);
  const postMesh = new THREE.Mesh(posts, vcMat);
  shadowCasters.push(postMesh);
  group.add(postMesh);

  // referee stand outside the +x post
  const R = REF_STAND;
  const steel = '#9aa4b2';
  const standParts = [
    { geo: new THREE.BoxGeometry(0.75, 0.06, 0.75), matrix: mat([R.x, R.y - 0.03, R.z]), color: '#13315c' },
  ];
  for (const dx of [-0.32, 0.32]) {
    for (const dz of [-0.32, 0.32]) {
      standParts.push({ geo: new THREE.BoxGeometry(0.04, R.y, 0.04), matrix: mat([R.x + dx, R.y / 2, R.z + dz]), color: steel });
    }
    // railing posts
    standParts.push({ geo: new THREE.BoxGeometry(0.03, 0.9, 0.03), matrix: mat([R.x + dx, R.y + 0.45, R.z - 0.34]), color: steel });
    standParts.push({ geo: new THREE.BoxGeometry(0.03, 0.9, 0.03), matrix: mat([R.x + dx, R.y + 0.45, R.z + 0.34]), color: steel });
  }
  standParts.push({ geo: new THREE.BoxGeometry(0.68, 0.03, 0.03), matrix: mat([R.x, R.y + 0.9, R.z - 0.34]), color: steel });
  standParts.push({ geo: new THREE.BoxGeometry(0.68, 0.03, 0.03), matrix: mat([R.x, R.y + 0.9, R.z + 0.34]), color: steel });
  // ladder on the outside
  for (let i = 0; i < 4; i++) {
    standParts.push({ geo: new THREE.BoxGeometry(0.22, 0.03, 0.5), matrix: mat([R.x + 0.5 + i * 0.0, 0.3 * (i + 1) - 0.05, R.z]), color: steel });
  }
  standParts.push({ geo: new THREE.BoxGeometry(0.04, R.y, 0.04), matrix: mat([R.x + 0.6, R.y / 2, R.z - 0.25]), color: steel });
  standParts.push({ geo: new THREE.BoxGeometry(0.04, R.y, 0.04), matrix: mat([R.x + 0.6, R.y / 2, R.z + 0.25]), color: steel });
  const stand = new THREE.Mesh(keep(mergeParts(standParts)), vcMat);
  shadowCasters.push(stand);
  group.add(stand);

  // scorer's table opposite the referee
  const table = new THREE.Mesh(keep(mergeParts([
    { geo: new THREE.BoxGeometry(0.7, 0.76, 2.2), matrix: mat([-8.4, 0.38, 0]), color: '#13315c' },
    { geo: new THREE.BoxGeometry(0.72, 0.05, 2.25), matrix: mat([-8.4, 0.78, 0]), color: '#ffb703' },
  ])), vcMat);
  shadowCasters.push(table);
  group.add(table);

  // ---------------------------------------------------------------- team benches
  const benchFrame = keep(mergeParts([
    { geo: new THREE.BoxGeometry(0.42, 0.05, 4.2), matrix: mat([0, 0.45, 0]), color: '#e9edf2' },
    ...[-1.9, 0, 1.9].flatMap((z) => [
      { geo: new THREE.BoxGeometry(0.36, 0.43, 0.05), matrix: mat([0, 0.215, z]), color: '#5b6573' },
    ]),
  ]));
  const benchBackGeo = keep(new THREE.BoxGeometry(0.06, 0.45, 4.2));
  const benches = [0, 1].map((i) => {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(benchFrame, vcMat));
    const backMat = keep(new THREE.MeshStandardMaterial({ color: i === 0 ? '#1d3557' : '#9d0208', roughness: 0.55 }));
    const back = new THREE.Mesh(benchBackGeo, backMat);
    back.position.set(-0.2, 0.72, 0);
    g.add(back);
    g.userData.backMat = backMat;
    g.userData.back = back;
    g.position.set(DEFAULT_BENCH[i].x, 0, DEFAULT_BENCH[i].z);
    group.add(g);
    shadowCasters.push(g.children[0], back);
    return g;
  });

  // ---------------------------------------------------------------- LED boards around the free zone
  const adTex = keep(adBoardTexture());
  adTex.wrapS = THREE.RepeatWrapping;
  const boardBody = keep(new THREE.MeshStandardMaterial({ color: '#0b1220', roughness: 0.7 }));
  const boards = [];
  const addBoard = (len, x, z, rotY) => {
    const t = adTex.clone();
    t.repeat.set(len / 14, 1);
    t.needsUpdate = true;
    keep(t);
    const face = new THREE.Mesh(keep(new THREE.PlaneGeometry(len, 0.85)),
      keep(new THREE.MeshBasicMaterial({ map: t, toneMapped: false })));
    const body = new THREE.Mesh(keep(new THREE.BoxGeometry(len, 0.95, 0.2)), boardBody);
    const g = new THREE.Group();
    face.position.set(0, 0.5, -0.101);
    body.position.set(0, 0.475, 0);
    g.add(body, face);
    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    group.add(g);
    boards.push({ g, tex: t, len });
  };
  // plane faces -z in the group's frame after rotation... PlaneGeometry faces +z; we put it at -0.101 and
  // rotate the group so that local -z points at the court.
  addBoard(26, -9.7, 0, -Math.PI / 2); // local -z -> +x (court)
  addBoard(26, 9.7, 0, Math.PI / 2);
  addBoard(19.2, 0, -14.7, Math.PI);   // local -z -> +z
  addBoard(19.2, 0, 14.7, 0);
  for (const b of boards) b.g.children[1].rotation.y = Math.PI; // face the court

  // ---------------------------------------------------------------- walls, banners, light rigs
  const wallTex = keep(wallTexture());
  const wallMat = keep(new THREE.MeshLambertMaterial({ map: wallTex }));
  const indoorDecor = []; // walls, banners, light rigs: hidden at the beach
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

  const banTex = keep(bannerTexture());
  banTex.anisotropy = anisotropy;
  const banMat = keep(new THREE.MeshBasicMaterial({ map: banTex, toneMapped: false }));
  const addBanner = (w, h, x, y, z, rotY) => {
    const m = new THREE.Mesh(keep(new THREE.PlaneGeometry(w, h)), banMat);
    m.position.set(x, y, z);
    m.rotation.y = rotY;
    group.add(m);
    indoorDecor.push(m);
  };
  addBanner(16, 4, 0, 6.6, -ROOM_Z + 0.05, 0);
  addBanner(16, 4, 0, 6.6, ROOM_Z - 0.05, Math.PI);
  addBanner(12, 3, -ROOM_X + 0.05, 7.4, 0, Math.PI / 2);
  addBanner(12, 3, ROOM_X - 0.05, 7.4, 0, -Math.PI / 2);

  // light rigs: bright lamp heads with soft glows high on the end walls
  const glowTex = keep(radialTexture('255,244,214', 1, 0.35));
  const glowMat = keep(new THREE.MeshBasicMaterial({
    map: glowTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  }));
  const lampMat = keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.5, 1.3), toneMapped: false }));
  const lampN = 9;
  const glows = new THREE.InstancedMesh(keep(new THREE.PlaneGeometry(2.6, 2.6)), glowMat, lampN * 2);
  const lamps = new THREE.InstancedMesh(keep(new THREE.CircleGeometry(0.28, 14)), lampMat, lampN * 2);
  const m4 = new THREE.Matrix4();
  let li = 0;
  for (const ez of [-1, 1]) {
    for (let i = 0; i < lampN; i++) {
      const x = -12 + (24 * i) / (lampN - 1);
      const rot = ez < 0 ? 0 : Math.PI;
      m4.copy(mat([x, 10.8, ez * (ROOM_Z - 0.15)], [0, rot, 0]));
      glows.setMatrixAt(li, m4);
      m4.copy(mat([x, 10.8, ez * (ROOM_Z - 0.1)], [0, rot, 0]));
      lamps.setMatrixAt(li, m4);
      li++;
    }
  }
  glows.renderOrder = 3;
  group.add(lamps, glows);
  indoorDecor.push(lamps, glows);
  // truss bar the lamps hang on
  for (const ez of [-1, 1]) {
    const tr = new THREE.Mesh(keep(new THREE.BoxGeometry(27, 0.25, 0.3)), boardBody);
    tr.position.set(0, 11.25, ez * (ROOM_Z - 0.2));
    group.add(tr);
    indoorDecor.push(tr);
  }

  // ---------------------------------------------------------------- bleachers + crowd
  // Stands: neutral grey risers and seats (vertex colours) tinted by the stand material, so the
  // beach venue can swap in sunlit aluminium. Rows further from the court get less light.
  const r = rng(1234);
  const shirtPalette = ['#b8323c', '#e8e6df', '#8fb3bd', '#3e6787', '#d9a23a', '#c8692a', '#2f7f74',
    '#cdb06a', '#5e3f9e', '#3d6fb8', '#b53a6a', '#3e9c80', '#c04a5e', '#d8b85a', '#2a6f8a', '#bdbdbd',
    '#2a2a2a', '#5f666e', '#1f2b44', '#efefef'];
  // seated fan, facing +z, seat at y = 0. Body = shirt (instance colour) + dark trousers.
  const shirt = '#ffffff';
  const pants = '#2b2c31';
  const bodyGeo = keep(mergeParts([
    { geo: new THREE.CylinderGeometry(0.165, 0.15, 0.44, 7, 1, false), matrix: mat([0, 0.33, -0.02], [-0.06, 0, 0], [1, 1, 0.68]), color: shirt },
    { geo: new THREE.BoxGeometry(0.075, 0.36, 0.09), matrix: mat([-0.19, 0.33, 0.03], [0.35, 0, 0.06]), color: shirt },
    { geo: new THREE.BoxGeometry(0.075, 0.36, 0.09), matrix: mat([0.19, 0.33, 0.03], [0.35, 0, -0.06]), color: shirt },
    { geo: new THREE.BoxGeometry(0.31, 0.13, 0.42), matrix: mat([0, 0.1, 0.15]), color: pants },
    { geo: new THREE.BoxGeometry(0.28, 0.4, 0.12), matrix: mat([0, -0.14, 0.34]), color: pants },
  ]));
  // low quality: same silhouette with far fewer triangles (no arms, coarser head)
  const bodyGeoLow = keep(mergeParts([
    { geo: new THREE.CylinderGeometry(0.2, 0.17, 0.44, 5, 1, false), matrix: mat([0, 0.33, -0.02], [-0.06, 0, 0], [1, 1, 0.62]), color: shirt },
    { geo: new THREE.BoxGeometry(0.31, 0.13, 0.42), matrix: mat([0, 0.1, 0.15]), color: pants },
    { geo: new THREE.BoxGeometry(0.28, 0.4, 0.12), matrix: mat([0, -0.14, 0.34]), color: pants },
  ]));
  // head = skin (instance colour); the crown and back of the skull are darker (hair)
  const makeHead = (w, h) => {
    const hg = new THREE.SphereGeometry(0.098, w, h);
    const pa = hg.attributes.position;
    const colA = new Float32Array(pa.count * 3);
    for (let i = 0; i < pa.count; i++) {
      const y = pa.getY(i) / 0.098;
      const z = pa.getZ(i) / 0.098;
      const hair = y > 0.35 || (y > -0.25 && z < -0.35);
      const v = hair ? 0.2 : 1;
      colA[i * 3] = v; colA[i * 3 + 1] = hair ? 0.17 : 1; colA[i * 3 + 2] = hair ? 0.15 : 1;
    }
    hg.setAttribute('color', new THREE.BufferAttribute(colA, 3));
    hg.scale(1.0, 1.18, 1.08);
    hg.translate(0, 0.66, -0.01);
    return keep(hg);
  };
  const headGeo = makeHead(7, 5);
  const headGeoLow = makeHead(5, 4);
  const standMat = keep(new THREE.MeshLambertMaterial({ vertexColors: true, color: new THREE.Color('#41506a') }));
  const standMatBeach = keep(new THREE.MeshLambertMaterial({ vertexColors: true, color: new THREE.Color(1.12, 1.14, 1.18) }));
  const crowdMat = keep(new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true }));
  const CROWD_INDOOR = new THREE.Color(0.78, 0.78, 0.8);
  const CROWD_BEACH = new THREE.Color(1.15, 1.12, 1.08);
  crowdMat.color.copy(CROWD_INDOOR);
  const stands = [];
  const SEAT_COLS = ['#7d2732', '#6c2029'];

  // rowPos(i) -> { x, z, w, d, top, rot, along(a, j) } ; rot: yaw that turns +z to face the court
  const makeStand = (key, rows, spots, rowPos) => {
    const parts = [];
    const seats = [];
    for (let rI = 0; rI < rows; rI++) {
      const P = rowPos(rI);
      const lit = 1 - 0.075 * rI;
      const riser = new THREE.Color(0.55 * lit, 0.55 * lit, 0.56 * lit);
      parts.push({ geo: new THREE.BoxGeometry(P.w, P.top, P.d), matrix: mat([P.x, P.top / 2, P.z]), color: riser });
      // out: unit vector pointing away from the court; the step runs across it
      const [ox, oz] = P.out;
      const half = ox ? P.w / 2 : P.d / 2;
      const strip = (offset, y, h, thick, color) => parts.push({
        geo: new THREE.BoxGeometry(ox ? thick : P.w, h, ox ? P.d : thick),
        matrix: mat([P.x + ox * offset, y, P.z + oz * offset]), color,
      });
      // pale nosing on each step edge, seat pans and seat backs at the back of the step
      strip(-(half - 0.02), P.top + 0.004, 0.012, 0.04, new THREE.Color(0.95 * lit, 0.9 * lit, 0.62 * lit));
      const seatC = new THREE.Color(SEAT_COLS[rI % 2]).multiplyScalar(lit * 2.4);
      strip(half - 0.3, P.top + 0.37, 0.05, 0.42, seatC);
      strip(half - 0.08, P.top + 0.6, 0.42, 0.05, seatC);
      for (let s = 0; s < spots; s++) {
        if (r() > 0.8) continue;
        const along = (s + 0.5) / spots - 0.5;
        const jitter = (r() - 0.5) * 0.08;
        const sp = P.along(along, jitter);
        seats.push({ x: sp.x + P.out[0] * 0.14, y: P.top + 0.4, z: sp.z + P.out[1] * 0.14, s: 0.92 + r() * 0.2, rot: P.rot + (r() - 0.5) * 0.35, lit });
      }
    }
    const geo = keep(mergeParts(parts));
    const standMesh = new THREE.Mesh(geo, standMat);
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
      bodies.setColorAt(i, col.set(shirtPalette[Math.floor(r() * shirtPalette.length)]).multiplyScalar(st.lit));
      heads.setColorAt(i, col.set(SKIN_TONES[Math.floor(r() * SKIN_TONES.length)]).multiplyScalar(st.lit));
    });
    bodies.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    heads.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    group.add(bodies, heads);
    const st = { key, mesh: standMesh, bodies, heads, seats, baseY, phase, freq, n };
    stands.push(st);
    return st;
  };

  const ROWS = 6;
  const step = 0.85;
  const rise = 0.42;
  for (const sx of [-1, 1]) {
    makeStand(sx < 0 ? 'sideL' : 'sideR', ROWS, 42, (i) => ({
      x: sx * (10.4 + i * step), z: 0, w: step, d: 26, top: 0.45 + i * rise,
      out: [sx, 0], rot: sx < 0 ? Math.PI / 2 : -Math.PI / 2,
      along: (a, j) => ({ x: sx * (10.4 + i * step) + j, z: a * 25 }),
    }));
  }
  for (const ez of [-1, 1]) {
    makeStand(ez < 0 ? 'endFar' : 'endNear', ROWS, 30, (i) => ({
      x: 0, z: ez * (15.7 + i * step), w: 19, d: step, top: 0.45 + i * rise,
      out: [0, ez], rot: ez < 0 ? 0 : Math.PI,
      along: (a, j) => ({ x: a * 18.5, z: ez * (15.7 + i * step) + j }),
    }));
  }

  const CROWD = { low: 0.4, medium: 0.75, high: 1 };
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
  const beach = buildBeachVenue({ anisotropy, roomX: ROOM_X, roomZ: ROOM_Z });
  beach.group.visible = false;
  group.add(beach.group);
  const indoorOnly = [outer, freeZone, court, lines, postMesh, ...benches];
  let venue = 'indoor';
  // 'beach': sand, tape lines, narrower net and beach posts; 'indoor': the wooden court
  function setVenue(v) {
    const b = v === 'beach';
    if ((venue === 'beach') === b) return;
    venue = b ? 'beach' : 'indoor';
    for (const m of indoorOnly) m.visible = !b;
    for (const m of indoorDecor) m.visible = !b;
    for (const st of stands) st.mesh.material = b ? standMatBeach : standMat;
    crowdMat.color.copy(b ? CROWD_BEACH : CROWD_INDOOR);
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
    const cg = courtGeometry(W, H, A);
    court.geometry.dispose(); court.geometry = cg; keep(cg);
    courtSize.netScale = (2 * W + 0.5) / 9.5;
    if (venue !== 'beach') net.scale.x = courtSize.netScale;
    postMesh.scale.x = (W + 0.7) / 5.2;
    courtSize.standDx = W + 1.35 - REF_STAND.x;
    stand.position.x = courtSize.standDx;
    return courtSize;
  }

  // ---------------------------------------------------------------- API
  function setShadows(on) {
    for (const m of shadowCasters) m.castShadow = on;
    beach.setShadows(on);
  }
  setShadows(quality !== 'low');

  function setQuality(q) {
    crowdFraction = CROWD[q] || 1;
    applyCrowdCount();
    setShadows(q !== 'low');
    setWoodGloss(q !== 'low');
  }

  function setTeams(teams) {
    const col = new THREE.Color();
    for (let i = 0; i < 2; i++) {
      const t = teams && teams[i];
      const c = (t && t.colors && t.colors.primary) || (i === 0 ? '#1d3557' : '#9d0208');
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
        else c = shirtPalette[Math.floor(fr() * shirtPalette.length)];
        st.bodies.setColorAt(i, col.set(c || '#888888').multiplyScalar(st.seats[i].lit));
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
      st.mesh.visible = vis;
      st.bodies.visible = vis;
      st.heads.visible = vis;
      if (!vis) continue;
      const amp = 0.02 + 0.2 * excite;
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
    // LED boards scroll slowly
    for (const b of boards) b.tex.offset.x = (t * 0.02) % 1;
    // benches follow wherever the sim puts the bench players
    if (o.benchSpots) {
      for (let i = 0; i < 2; i++) {
        const s = o.benchSpots[i];
        const target = s || DEFAULT_BENCH[i];
        const b = benches[i];
        b.position.x += (target.x - b.position.x) * 0.2;
        b.position.z += (target.z - b.position.z) * 0.2;
        // backrest on the side away from the court
        const outward = b.position.x >= 0 ? 1 : -1;
        b.userData.back.position.x = 0.2 * outward;
      }
    }
  }

  function dispose() {
    for (const d of disposables) if (d && d.dispose) d.dispose();
    beach.dispose();
    for (const st of stands) { st.bodies.dispose(); st.heads.dispose(); }
    glows.dispose();
    lamps.dispose();
  }

  function setNetHeight(height) { net.position.y = height - 2.43; }

  return { group, setQuality, setTeams, update, dispose, benches, setVenue, setCourtSize, setNetHeight, courtSize };
}
