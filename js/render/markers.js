// Spikeline Volleyball renderer: "where am I, where is the ball" markers (STYLE.md, readability).
//
//   your player: a big sun-yellow sticker ring under the feet (with a facing notch), a chunky
//                yellow chevron above the head, a yellow hull on that athlete (Athlete.setHighlight)
//                and an arrow at the screen edge when the player is off screen
//   reach ring:  a faint fixed-radius yellow ring around your player (your reach on the floor)
//   drop line:   a dashed cream line from the ball straight down to its ground shadow, while the
//                ball is above head height on your side (not on Low)
// None of these predict where the ball lands or when to press: movement and timing stay yours.
// Teammates get nothing.
//
// Everything is read from what the renderer already receives (state.ball, state.phase, players,
// view.controlled, view.side), so it works the same for local play, host and an online guest.

import * as THREE from '../../lib/three.module.min.js';
import { makeCanvas, toTexture } from './textures.js';
import { PALETTE } from './toon.js';

const REACH = 0.85;   // m, the sim's reach radius for a pass / dig (sim/match.js reachRadius)
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function ringTexture() {
  // sticker ring: ink edge, yellow band, ink inner line, a facing notch at the front (top of canvas = -z)
  const S = 256;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  g.clearRect(0, 0, S, S);
  const m = S / 2;
  const notch = (r0, r1, w, col) => {
    g.beginPath();
    g.moveTo(m, m - r1);
    g.lineTo(m - w, m - r0);
    g.lineTo(m + w, m - r0);
    g.closePath();
    g.fillStyle = col;
    g.fill();
  };
  g.fillStyle = PALETTE.ink;
  g.beginPath(); g.arc(m, m, 104, 0, Math.PI * 2); g.arc(m, m, 66, 0, Math.PI * 2, true); g.fill('evenodd');
  notch(90, 127, 30, PALETTE.ink);
  g.fillStyle = PALETTE.sun;
  g.beginPath(); g.arc(m, m, 97, 0, Math.PI * 2); g.arc(m, m, 73, 0, Math.PI * 2, true); g.fill('evenodd');
  notch(92, 118, 21, PALETTE.sun);
  return toTexture(c);
}

function chevronTexture() {
  // chunky down-pointing chevron, yellow with a thick ink edge and a solid offset ink drop shadow
  const W = 128;
  const H = 104;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  g.clearRect(0, 0, W, H);
  const path = (dx, dy) => {
    g.beginPath();
    g.moveTo(14 + dx, 14 + dy);
    g.lineTo(42 + dx, 14 + dy);
    g.lineTo(64 + dx, 44 + dy);
    g.lineTo(86 + dx, 14 + dy);
    g.lineTo(114 + dx, 14 + dy);
    g.lineTo(64 + dx, 84 + dy);
    g.closePath();
  };
  g.lineJoin = 'round';
  path(0, 7);
  g.fillStyle = PALETTE.ink; g.fill();
  g.lineWidth = 12; g.strokeStyle = PALETTE.ink; g.stroke();
  path(0, 0);
  g.lineWidth = 12; g.strokeStyle = PALETTE.ink; g.stroke();
  g.fillStyle = PALETTE.sun; g.fill();
  return toTexture(c);
}

function arrowTexture() {
  // edge-of-screen arrow pointing up (+y of the sprite), yellow with an ink edge
  const S = 128;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  g.clearRect(0, 0, S, S);
  g.beginPath();
  g.moveTo(64, 12); g.lineTo(112, 70); g.lineTo(82, 70); g.lineTo(82, 114);
  g.lineTo(46, 114); g.lineTo(46, 70); g.lineTo(16, 70); g.closePath();
  g.lineJoin = 'round';
  g.lineWidth = 14; g.strokeStyle = PALETTE.ink; g.stroke();
  g.fillStyle = PALETTE.sun; g.fill();
  return toTexture(c);
}

function dashTexture() {
  // one dash per repeat: cream with ink sides, then a gap
  const W = 16;
  const H = 64;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  g.clearRect(0, 0, W, H);
  g.fillStyle = PALETTE.ink;
  g.fillRect(0, 0, W, 40);
  g.fillStyle = PALETTE.cream;
  g.fillRect(4, 3, W - 8, 34);
  const t = toTexture(c, { repeat: [1, 1], mipmaps: false });
  t.wrapS = THREE.ClampToEdgeWrapping;
  return t;
}

export function createMarkers() {
  const group = new THREE.Group();
  group.name = 'you-markers';
  const disposables = [];
  const keep = (x) => { disposables.push(x); return x; };
  const flat = (o) => ({ transparent: true, depthWrite: false, toneMapped: false, fog: false, ...o });

  // --- your-player ring under the feet
  const ringTex = keep(ringTexture());
  const ringGeo = keep(new THREE.PlaneGeometry(1.15, 1.15).rotateX(-Math.PI / 2));
  const ringMat = keep(new THREE.MeshBasicMaterial(flat({ map: ringTex })));
  // --- faint reach ring
  const reachGeo = keep(new THREE.RingGeometry(REACH - 0.025, REACH + 0.025, 64).rotateX(-Math.PI / 2));
  const reachMat = keep(new THREE.MeshBasicMaterial(flat({ color: PALETTE.sun, opacity: 0.42 })));
  // --- chevron above the head (always on top, like a sticker)
  const chevTex = keep(chevronTexture());
  const chevMat = keep(new THREE.SpriteMaterial(flat({ map: chevTex, depthTest: false })));
  // --- off-screen arrow
  const arrowTex = keep(arrowTexture());
  const arrowMat = keep(new THREE.SpriteMaterial(flat({ map: arrowTex, depthTest: false })));

  const slots = [];
  function slot(i) {
    while (slots.length <= i) {
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.renderOrder = 5;
      const reach = new THREE.Mesh(reachGeo, reachMat);
      reach.renderOrder = 4;
      const chev = new THREE.Sprite(chevMat);
      chev.renderOrder = 40;
      chev.scale.set(0.62, 0.5, 1);
      chev.center.set(0.5, 0.1);
      const arrow = new THREE.Sprite(arrowMat);
      arrow.renderOrder = 41;
      group.add(ring, reach, chev, arrow);
      slots.push({ ring, reach, chev, arrow });
    }
    return slots[i];
  }

  // --- dashed drop line from the ball to the floor (one, for the ball)
  const dashTex = keep(dashTexture());
  const lineGeo = keep(new THREE.PlaneGeometry(0.075, 1).translate(0, 0.5, 0));
  const lineMat = keep(new THREE.MeshBasicMaterial(flat({ map: dashTex, side: THREE.DoubleSide, opacity: 0.95 })));
  const line = new THREE.Mesh(lineGeo, lineMat);
  line.renderOrder = 3;
  line.frustumCulled = false;
  group.add(line);

  let quality = 'high';
  const v = new THREE.Vector3();
  const head = new THREE.Vector3();
  const fwd = new THREE.Vector3();

  /**
   * @param {object} view        render view (side, controlled)
   * @param {Map<number,object>} playersById
   * @param {Array} athletes     index = player id (renderer's athlete list)
   * @param {object|null} state  sim state (or the guest mirror)
   * @param {THREE.PerspectiveCamera} camera
   * @param {number} t           seconds
   */
  function update(view, playersById, athletes, state, camera, t) {
    const ids = (view && view.controlled) || [];
    const side = view && view.side === 1 ? -1 : 1; // my half: z * side > 0
    // yellow hull only on the athletes you control
    for (let i = 0; i < athletes.length; i++) {
      const a = athletes[i];
      if (a && a.setHighlight) a.setHighlight(a.root.visible && ids.includes(i));
    }
    let n = 0;
    let headY = 2.0;
    for (const id of ids) {
      const p = playersById.get(id);
      const a = athletes[id];
      if (!p || !a || !a.root.visible) continue;
      const s = slot(n++);
      const x = a.root.position.x;
      const z = a.root.position.z;
      s.ring.visible = s.reach.visible = s.chev.visible = true;
      s.ring.position.set(x, 0.016, z);
      s.ring.rotation.y = a.root.rotation.y;
      const br = 1 + 0.03 * Math.sin(t * 3.2);
      s.ring.scale.set(br, 1, br);
      s.reach.position.set(x, 0.014, z);
      // chevron just above the hair (follows jumps and dives), bobbing a little
      a.root.updateMatrixWorld(true);
      a.headTop.getWorldPosition(head);
      headY = Math.max(headY, head.y);
      s.chev.position.set(head.x, head.y + 0.12 + 0.05 * Math.abs(Math.sin(t * 3.2)), head.z);
      // off screen? put an arrow at the screen edge pointing at them
      v.set(x, Math.max(0.9, head.y * 0.6), z).project(camera);
      const behind = v.z > 1;
      let nx = v.x;
      let ny = v.y;
      if (behind) { nx = -nx; ny = -ny; if (ny > -0.3) ny = -1; }
      const k = Math.max(Math.abs(nx) / 0.86, Math.abs(ny) / 0.8);
      const off = behind || Math.abs(v.x) > 0.97 || Math.abs(v.y) > 0.95;
      s.arrow.visible = off;
      if (off) {
        nx /= k; ny /= k;
        const D = 3;
        v.set(nx, ny, 0.5).unproject(camera).sub(camera.position).normalize();
        fwd.copy(camera.position).addScaledVector(v, D);
        s.arrow.position.copy(fwd);
        const size = 0.085 * 2 * D * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
        s.arrow.scale.set(size, size, 1);
        arrowMat.rotation = Math.atan2(ny, nx * camera.aspect) - Math.PI / 2;
      }
    }
    for (let i = n; i < slots.length; i++) {
      const s = slots[i];
      s.ring.visible = s.reach.visible = s.chev.visible = s.arrow.visible = false;
    }

    // drop line: ball above head height, on your side, in a live rally (never on Low)
    const b = state && state.ball;
    const live = !!b && b.visible !== false && state.phase === 'rally';
    const by = b ? Number(b.y) || 0 : 0;
    const mine = !!b && (Number(b.z) || 0) * side > 0;
    line.visible = quality !== 'low' && n > 0 && live && mine && by > headY + 0.1;
    if (line.visible) {
      const bx = Number(b.x) || 0;
      const bz = Number(b.z) || 0;
      const top = by - 0.16; // stop under the drawn ball
      line.position.set(bx, 0.014, bz);
      line.scale.set(1, top, 1);
      line.rotation.y = Math.atan2(camera.position.x - bx, camera.position.z - bz);
      dashTex.repeat.set(1, top / 0.32); // v = 0 at the floor, so the dashes stay anchored to it
    }
  }

  function setQuality(q) { quality = q === 'low' || q === 'medium' ? q : 'high'; }

  function dispose() {
    for (const d of disposables) d.dispose();
    if (group.parent) group.parent.remove(group);
  }

  return { group, update, setQuality, dispose };
}
