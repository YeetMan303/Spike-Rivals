// Spikeline Volleyball renderer: the CHAMPIONSHIP COLISEUM (career final venue), "Sunset Arcade"
// style (STYLE.md). The indoor court, lines, net, posts, referee stand, scorer's table and benches
// are the arena's own (same regulation geometry, same camera), so gameplay is identical; this
// module adds everything around them:
//   - a huge open-air stadium bowl (superellipse plan, two tiers, ~10k fans) under a night sky
//   - the crowd: ONE instanced draw of procedural sticker fans (rounded bean + head + ink outline,
//     drawn in the fragment shader, cylindrical billboards), animated entirely on the GPU:
//     bobbing, big jumps after points, a stadium wave, phone flashes, and card stunts that paint
//     the slanted coral / yellow spike line across the stands in the two teams' colours
//   - gold ribbon boards, championship banners, rim flags, light towers, a hanging jumbotron cube
//     with the live score, an original cup on the scorer's table, a championship free zone
//   - celebrate(): confetti cannons + confetti / streamers from the sky that settle on the floor,
//     cartoon star fireworks over the rim and a slow crane shot (renderer camera override)
//
// API (used by renderer.js):
//   const c = buildColiseum({ quality, anisotropy, parts })   // parts = arena.parts
//   scene.add(c.group, c.fxGroup);  c.setActive(true|false)    // venue on / off
//   c.update(time, dt, { excite, phase, state, camera })        // every frame
//   c.celebrate({ team, crane })   c.cameraOverride(out)  c.setTeams(teams)  c.setQuality(q)  c.dispose()
// Everything is drawn on <canvas> or in shaders; nothing touches the DOM at import time.

import * as THREE from '../../lib/three.module.min.js';
import { mat, mergeParts, floorRects, inkMaterial, addOutline } from './geo.js';
import {
  makeCanvas, toTexture, rng, toonRamp, PAL, SPIKE_ANGLE, DISPLAY_FONT, brandWord, spikeBand, outerFloorTexture,
} from './textures.js';
import { SKIN_TONES } from './athlete.js';

/** Championship gold (coliseum trim only): main, highlight, shade. */
export const GOLD = { gold: '#F7B32B', hi: '#FFE69A', lo: '#B8700F' };
/** Night-bowl fog (the renderer's LIGHT.coliseum uses the same values as the crowd shader). */
export const COLISEUM_FOG = { color: '#22174A', near: 40, far: 125 };

const SLANT = Math.tan(SPIKE_ANGLE);
const TAU = Math.PI * 2;
const font = (px) => `800 ${px}px ${DISPLAY_FONT}`;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const toon = (o = {}) => new THREE.MeshToonMaterial({ gradientMap: toonRamp(), ...o });
/** sRGB components 0..1 of a CSS colour (the custom shaders write sRGB straight to the canvas). */
function srgb(hex, out = [0, 0, 0]) {
  let h = 0x808080;
  try { h = new THREE.Color(hex).getHex(); } catch (e) { /* grey */ }
  out[0] = ((h >> 16) & 255) / 255; out[1] = ((h >> 8) & 255) / 255; out[2] = (h & 255) / 255;
  return out;
}

// ---------------------------------------------------------------------------------- canvas helpers
function liveTexture(canvas, draw, opts) {
  draw();
  const tex = toTexture(canvas, opts);
  try {
    const fonts = typeof document !== 'undefined' && document.fonts;
    if (fonts && fonts.load) fonts.load(font(40)).then((l) => { if (l && l.length) { draw(); tex.needsUpdate = true; } }).catch(() => {});
  } catch (e) { /* no font API */ }
  return tex;
}
function sticker(g, text, x, y, px, o = {}) {
  g.save();
  g.font = font(px);
  g.textAlign = o.align || 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  if (o.rot) { g.translate(x, y); g.rotate(o.rot); x = 0; y = 0; }
  const sh = o.shadow ?? px * 0.07;
  g.lineWidth = o.line ?? px * 0.16;
  g.strokeStyle = PAL.ink; g.fillStyle = PAL.ink;
  if (sh) { g.strokeText(text, x + sh, y + sh); g.fillText(text, x + sh, y + sh); }
  g.strokeText(text, x, y);
  g.fillStyle = o.fill || PAL.cream;
  g.fillText(text, x, y);
  g.restore();
}
const cupWord = () => `${brandWord()} CUP`;
// [intl] configurable titles (cfg.eventTitle / cfg.eventSub via renderer -> setTitles). Defaults: the club final.
const TITLE = { title: 'CHAMPIONSHIP FINAL', sub: null };
const RETITLE = []; // { draw, tex } of every texture that shows a title (redrawn by setTitles)
const titleT = () => TITLE.title;
const cupT = () => TITLE.sub || cupWord();
const txt = (x) => (typeof x === 'function' ? x() : x);
const retitled = (tex, draw) => { RETITLE.push({ tex, draw }); return tex; };

/** The championship cup emblem: indigo medallion, gold ring, spike band, original two-handled cup, star. */
function cupEmblem(g, x, y, r) {
  g.save();
  g.translate(x, y);
  const disc = (rad, col) => { g.beginPath(); g.arc(0, 0, rad, 0, TAU); g.fillStyle = col; g.fill(); };
  disc(r, PAL.ink); disc(r * 0.92, GOLD.gold); disc(r * 0.84, PAL.ink); disc(r * 0.8, PAL.indigo);
  g.save(); g.beginPath(); g.arc(0, 0, r * 0.8, 0, TAU); g.clip();
  spikeBand(g, 0, r * 0.38, r * 2.4, r * 0.34, -SPIKE_ANGLE, { edge: r * 0.035 });
  g.restore();
  // the cup (drawn twice: fat ink pass, then gold)
  const s = r / 100;
  const cup = (grow) => {
    g.beginPath(); // bowl
    g.moveTo(-46 * s - grow, -40 * s - grow); g.lineTo(46 * s + grow, -40 * s - grow);
    g.bezierCurveTo(46 * s + grow, 4 * s, 26 * s + grow, 22 * s + grow, 0, 24 * s + grow);
    g.bezierCurveTo(-26 * s - grow, 22 * s + grow, -46 * s - grow, 4 * s, -46 * s - grow, -40 * s - grow);
    g.closePath(); g.fill();
    g.fillRect(-9 * s - grow, 20 * s, 18 * s + 2 * grow, 22 * s); // stem
    g.beginPath(); g.ellipse(0, 36 * s, 15 * s + grow, 7 * s + grow, 0, 0, TAU); g.fill(); // knot
    g.fillRect(-32 * s - grow, 44 * s - grow, 64 * s + 2 * grow, 14 * s + 2 * grow); // base
    g.fillRect(-24 * s - grow, 56 * s, 48 * s + 2 * grow, 8 * s + grow);
  };
  const handles = (w, col) => {
    g.lineWidth = w; g.strokeStyle = col;
    for (const sx of [-1, 1]) {
      g.beginPath(); g.ellipse(sx * 50 * s, -16 * s, 18 * s, 20 * s, 0, sx < 0 ? Math.PI * 0.5 : -Math.PI * 0.5, sx < 0 ? Math.PI * 1.5 : Math.PI * 0.5); g.stroke();
    }
  };
  handles(20 * s, PAL.ink);
  g.fillStyle = PAL.ink; cup(7 * s);
  handles(9 * s, GOLD.gold);
  g.fillStyle = GOLD.gold; cup(0);
  g.fillStyle = GOLD.hi; g.fillRect(-34 * s, -34 * s, 12 * s, 34 * s); // shine
  g.fillStyle = GOLD.lo; g.beginPath(); g.ellipse(0, -40 * s, 46 * s, 7 * s, 0, 0, TAU); g.fill();
  // star above
  starPath(g, 0, -66 * s, 22 * s, 9 * s);
  g.lineWidth = 6 * s; g.strokeStyle = PAL.ink; g.stroke(); g.fillStyle = PAL.cream; g.fill();
  g.restore();
}
function starPath(g, x, y, ro, ri) {
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? ri : ro;
    if (i) g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); else g.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  g.closePath();
}

/** Championship free zone (18 m x 28 m, canvas top = far end): gold frame, cup medallion and words in each end zone. */
function cupFreeZoneTexture() {
  const W = 1008, H = 1568; // 56 px per metre
  const ppm = W / 18;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  const end = (cy, flip) => {
    g.save();
    g.translate(W / 2, cy);
    if (flip) g.rotate(Math.PI);
    spikeBand(g, 0, 0.45 * ppm, 19 * ppm, 1.15 * ppm, -SPIKE_ANGLE * 0.55, { shadow: 0.16 * ppm });
    const words = titleT().split(' '), zb = words.length > 1 ? words.pop() : '', za = words.join(' '); // [intl] 'CHAMPIONSHIP' / 'FINAL' by default
    sticker(g, za, -5.75 * ppm, 0.15 * ppm, 0.74 * ppm * Math.min(1, 12 / Math.max(1, za.length)), { rot: -0.09, fill: GOLD.gold });
    sticker(g, zb, 5.6 * ppm, -0.55 * ppm, 1.15 * ppm * Math.min(1, 5 / Math.max(1, zb.length)), { rot: -0.09, fill: GOLD.gold });
    cupEmblem(g, 0, 0.05 * ppm, 2.05 * ppm);
    g.restore();
  };
  const draw = () => {
    g.fillStyle = PAL.courtOut;
    g.fillRect(0, 0, W, H);
    // faint slanted gold pinstripes in the side zones (championship trim, low contrast)
    g.save();
    g.beginPath(); g.rect(0, 5 * ppm, 4.5 * ppm, 18 * ppm); g.rect(13.5 * ppm, 5 * ppm, 4.5 * ppm, 18 * ppm); g.clip();
    g.fillStyle = 'rgba(247,179,43,0.16)';
    for (let k = -30; k < 40; k++) {
      const y0 = k * 1.4 * ppm;
      g.beginPath(); g.moveTo(0, y0); g.lineTo(W, y0 - W * SLANT); g.lineTo(W, y0 - W * SLANT + 0.35 * ppm); g.lineTo(0, y0 + 0.35 * ppm); g.closePath(); g.fill();
    }
    g.restore();
    // frame: ink, gold, cream pinstripe
    g.strokeStyle = PAL.ink; g.lineWidth = 0.3 * ppm; g.strokeRect(0.45 * ppm, 0.45 * ppm, W - 0.9 * ppm, H - 0.9 * ppm);
    g.strokeStyle = GOLD.gold; g.lineWidth = 0.16 * ppm; g.strokeRect(0.45 * ppm, 0.45 * ppm, W - 0.9 * ppm, H - 0.9 * ppm);
    g.strokeStyle = 'rgba(255,244,224,0.6)'; g.lineWidth = 0.05 * ppm; g.strokeRect(0.8 * ppm, 0.8 * ppm, W - 1.6 * ppm, H - 1.6 * ppm);
    end(2.55 * ppm, false);
    end(H - 2.55 * ppm, true);
  };
  return retitled(liveTexture(c, draw), draw); // [intl]
}

/** Courtside boards in championship dress (scrolls, same UV layout as the arena's adBoardTexture). */
function cupBoardTexture() {
  const W = 2048, H = 128;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  const segs = [
    { t: titleT, bg: PAL.ink, fg: GOLD.gold }, // [intl] titleT / cupT: configurable
    { t: cupT, bg: GOLD.gold, fg: PAL.ink },
    { t: 'SIDE OUT', bg: PAL.indigo, fg: PAL.cream },
    { t: brandWord(), bg: PAL.coral, fg: PAL.cream },
    { t: titleT, bg: PAL.ink, fg: GOLD.gold },
    { t: 'DIG DEEP', bg: PAL.teal, fg: PAL.ink },
  ];
  const sw = W / segs.length;
  const draw = () => {
    g.fillStyle = PAL.ink; g.fillRect(0, 0, W, H);
    segs.forEach((s, i) => {
      const x0 = i * sw;
      g.beginPath();
      g.moveTo(x0 + 6 + H * SLANT, 10); g.lineTo(x0 + sw - 6 + H * SLANT, 10);
      g.lineTo(x0 + sw - 6, H - 10); g.lineTo(x0 + 6, H - 10);
      g.closePath(); g.fillStyle = s.bg; g.fill();
      g.strokeStyle = GOLD.gold; g.lineWidth = 3; g.stroke();
      spikeBand(g, x0 + 58, H / 2, 46, 34, 0, { edge: 4 });
      g.save();
      const t = txt(s.t); // [intl]
      g.font = font(Math.min(66, (sw - 140) / Math.max(5, t.length * 0.56)));
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = s.fg;
      g.fillText(t, x0 + sw / 2 + 34, H / 2 + 4);
      g.restore();
    });
  };
  const tex = retitled(liveTexture(c, draw), draw); // [intl]
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

/** LED ribbon board (tile 2048 x 96 = 32:1.5): gold words, stars and spike chips on ink. */
function ribbonTexture() {
  const W = 2048, H = 96;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  const draw = () => {
    const words = [titleT(), '★', cupT(), '★', 'SERVE · SET · SPIKE', '★']; // [intl] configurable titles
    g.fillStyle = PAL.ink; g.fillRect(0, 0, W, H);
    g.fillStyle = '#140B28'; g.fillRect(0, 8, W, H - 16);
    g.fillStyle = GOLD.gold; g.fillRect(0, 4, W, 4); g.fillRect(0, H - 8, W, 4);
    let x = 30;
    const widths = words.map((w) => (w === '★' ? 90 : w.length * 34 + 60));
    const total = widths.reduce((a, b) => a + b, 0);
    const k = (W - 60) / total;
    words.forEach((w, i) => {
      const ww = widths[i] * k;
      if (w === '★') {
        spikeBand(g, x + ww / 2, H / 2, ww * 0.7, 36, -SPIKE_ANGLE, { edge: 4 });
      } else {
        g.save(); g.font = font(58); g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillStyle = i % 4 === 0 ? GOLD.gold : PAL.cream; g.fillText(w, x + ww / 2, H / 2 + 4); g.restore();
      }
      x += ww;
    });
  };
  const tex = retitled(liveTexture(c, draw), draw); // [intl]
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

/** Big championship banner (4:1): ink panel, gold frame, spike band, cup medallion, a word. */
function cupBannerTexture(word, sub) {
  const W = 1024, H = 256;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  const draw = () => {
    g.fillStyle = PAL.ink; g.fillRect(0, 0, W, H);
    g.fillStyle = GOLD.gold; g.fillRect(10, 10, W - 20, H - 20);
    g.fillStyle = PAL.indigo; g.fillRect(22, 22, W - 44, H - 44);
    spikeBand(g, W * 0.55, H * 0.66, W * 1.3, 64, -SPIKE_ANGLE * 0.45, { shadow: 8 });
    cupEmblem(g, 130, H / 2, 100);
    const wd = txt(word), sb = txt(sub); // [intl] word / sub may be functions (configurable titles)
    const px = Math.min(128, (W - 330) / Math.max(4, wd.length * 0.6));
    sticker(g, wd, 250 + (W - 290) / 2, H / 2 - (sb ? 22 : 4), px, { rot: -0.035, fill: GOLD.gold });
    if (sb) sticker(g, sb, 250 + (W - 290) / 2, H / 2 + 62, Math.min(46, (W - 330) / Math.max(4, sb.length * 0.6)), { rot: -0.035 });
  };
  return retitled(liveTexture(c, draw), draw); // [intl]
}

/** Night sky dome: ink overhead, indigo, a low coral / magenta afterglow at the horizon. */
function nightDome(radius) {
  const g = new THREE.SphereGeometry(radius, 32, 16);
  const pa = g.attributes.position;
  const col = new Float32Array(pa.count * 3);
  const stops = [
    [-1, new THREE.Color(PAL.ink)], [-0.05, new THREE.Color('#2A1B5C')], [0.02, new THREE.Color('#FF8A5C')],
    [0.08, new THREE.Color('#C4406A')], [0.2, new THREE.Color('#5A2A78')], [0.42, new THREE.Color(PAL.indigo)],
    [1, new THREE.Color(PAL.ink)],
  ];
  const c = new THREE.Color();
  for (let i = 0; i < pa.count; i++) {
    const y = pa.getY(i) / radius;
    let k = 0;
    while (k < stops.length - 2 && y > stops[k + 1][0]) k++;
    const [y0, c0] = stops[k], [y1, c1] = stops[k + 1];
    c.copy(c0).lerp(c1, clamp((y - y0) / (y1 - y0), 0, 1));
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/** Cartoon flood lamp: sun disc, cream core, ink ring (alpha tested). */
function lampTexture() {
  const S = 64;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  g.clearRect(0, 0, S, S);
  const ring = (r, col) => { g.beginPath(); g.arc(S / 2, S / 2, r, 0, TAU); g.fillStyle = col; g.fill(); };
  ring(31, PAL.ink); ring(25, PAL.sun); ring(15, PAL.cream);
  return toTexture(c, { mipmaps: false });
}
/** Soft additive glow. */
function glowTexture() {
  const S = 64;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  gr.addColorStop(0, 'rgba(255,232,160,0.9)'); gr.addColorStop(0.35, 'rgba(255,190,90,0.35)'); gr.addColorStop(1, 'rgba(255,140,80,0)');
  g.fillStyle = gr; g.fillRect(0, 0, S, S);
  return toTexture(c, { mipmaps: false });
}

// ---------------------------------------------------------------------------------- bowl plan
// Superellipse |x/A|^4 + |z/B|^4 = 1 (a rounded-rectangle stadium), grown outward along its normal.
const SE_A = 12.6, SE_B = 20.2, SE_N = 4;
function sePoint(th, off) {
  const c = Math.cos(th), s = Math.sin(th);
  const x = SE_A * Math.sign(c) * Math.pow(Math.abs(c), 2 / SE_N);
  const z = SE_B * Math.sign(s) * Math.pow(Math.abs(s), 2 / SE_N);
  let nx = Math.sign(x) * Math.pow(Math.abs(x) / SE_A, SE_N - 1) / SE_A;
  let nz = Math.sign(z) * Math.pow(Math.abs(z) / SE_B, SE_N - 1) / SE_B;
  const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l;
  return [x + nx * off, z + nz * off, nx, nz];
}
// tiers: lower bowl (16 rows), a walkway, the upper ribbon fascia, upper bowl (18 rows), back wall
const LOWER = { rows: 16, step: 0.74, rise: 0.42, y0: 1.15 };
const WALK = 1.0, FASCIA_H = 2.5;
const UPPER = { rows: 18, step: 0.78, rise: 0.56 };
const lowerY = (r) => LOWER.y0 + r * LOWER.rise;
const WALK_OFF = LOWER.rows * LOWER.step, WALK_Y = lowerY(LOWER.rows - 1);
const UP_OFF = WALK_OFF + WALK, UP_Y0 = WALK_Y + FASCIA_H;
const upperY = (u) => UP_Y0 + u * UPPER.rise;
const BACK_OFF = UP_OFF + UPPER.rows * UPPER.step, BACK_Y = upperY(UPPER.rows - 1), RIM_Y = BACK_Y + 2.8;
const M = 128; // samples around the bowl (dense at the corners, where the plan curves)

export function buildColiseum({ quality = 'high', anisotropy = 4, parts = {} } = {}) {
  RETITLE.length = 0; TITLE.title = 'CHAMPIONSHIP FINAL'; TITLE.sub = null; // [intl] titles of this build
  const group = new THREE.Group();
  group.name = 'coliseum';
  group.visible = false;
  const fxGroup = new THREE.Group(); // confetti + fireworks: also usable in the other venues
  fxGroup.name = 'coliseum-fx';
  const disposables = [];
  const keep = (x) => { disposables.push(x); return x; };
  const inks = [];
  const shadowCasters = [];
  const ink = keep(inkMaterial(0.03));
  const inkFat = keep(inkMaterial(0.09));
  const outline = (mesh, m = ink) => { const o = addOutline(mesh, m); keep(o.geometry); inks.push(o); return o; };

  const TH = []; const BASE = [];
  for (let i = 0; i <= M; i++) { const th = (i / M) * TAU; TH.push(th); BASE.push(sePoint(th, 0)); }
  const at = (i, off) => { const b = BASE[i % M]; return [b[0] + b[2] * off, b[1] + b[3] * off]; };
  // row-0 arc-length fraction per sample: radial aisles line up through every row
  const F0 = new Float32Array(M + 1);
  { let L = 0; for (let i = 1; i <= M; i++) { const a = at(i - 1, 0), b = at(i, 0); L += Math.hypot(b[0] - a[0], b[1] - a[1]); F0[i] = L; } for (let i = 0; i <= M; i++) F0[i] /= L; }

  // ------------------------------------------------------------------ floor
  const floorTex = keep(outerFloorTexture());
  floorTex.repeat.set(1, 1); // uv already in 3 m tiles
  // floor: the bowl's own plan (stops at its front wall, so nothing is drawn under the stands)
  const floorGeo = keep(new THREE.BufferGeometry());
  {
    const pos = [0, 0, 0], uv = [0, 0], idx = [];
    for (let i = 0; i <= M; i++) { const p = at(i, 0.4); pos.push(p[0], 0, p[1]); uv.push(p[0] / 3, -p[1] / 3); }
    for (let i = 1; i <= M; i++) idx.push(0, i + 1 > M ? 1 : i + 1, i);
    floorGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    floorGeo.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((v, k) => (k % 3 === 1 ? 1 : 0)), 3));
    floorGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    floorGeo.setIndex(idx);
    floorGeo.computeBoundingSphere();
  }
  const floor = new THREE.Mesh(floorGeo, keep(toon({ map: floorTex })));
  floor.position.y = -0.02;
  floor.receiveShadow = true;
  group.add(floor);
  // gold kerb just outside the free zone (18 x 28)
  const kerb = new THREE.Mesh(keep(floorRects([
    [-9.35, -14.35, -9, 14.35], [9, -14.35, 9.35, 14.35], [-9, -14.35, 9, -14], [-9, 14, 9, 14.35],
  ], -0.008)), keep(toon({ color: GOLD.gold })));
  kerb.receiveShadow = true;
  group.add(kerb);

  // ------------------------------------------------------------------ bowl (one merged mesh, pre-shaded)
  const keyH = new THREE.Vector2(-0.62, 0.26).normalize();
  const bowlPos = [], bowlCol = [], bowlIdx = [];
  const cTmp = new THREE.Color();
  const strip = (off0, y0, off1, y1, hex) => {
    const base = bowlPos.length / 3;
    const vertical = Math.abs(off1 - off0) < 1e-4;
    for (let i = 0; i <= M; i++) {
      const p0 = at(i, off0), p1 = at(i, off1);
      const b = BASE[i % M];
      // fake key light on the faces that look at it, a little darker higher up (night falls off)
      let k = 1;
      if (vertical) k *= 0.86 + 0.14 * (-(b[2] * keyH.x + b[3] * keyH.y));
      k *= 1 - 0.3 * clamp(((y0 + y1) / 2) / RIM_Y, 0, 1);
      cTmp.set(hex).multiplyScalar(k);
      bowlPos.push(p0[0], y0, p0[1], p1[0], y1, p1[1]);
      bowlCol.push(cTmp.r, cTmp.g, cTmp.b, cTmp.r, cTmp.g, cTmp.b);
    }
    for (let i = 0; i < M; i++) {
      const a = base + i * 2;
      bowlIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  };
  const RISER = '#20154A', TREAD = [PAL.indigo, '#33236C'];
  // lower bowl: front wall (carries the lower ribbon), rows
  strip(-0.02, 0, -0.02, LOWER.y0, PAL.ink);
  for (let r = 0; r < LOWER.rows; r++) {
    const o0 = r * LOWER.step, o1 = (r + 1) * LOWER.step, y = lowerY(r);
    if (r > 0) strip(o0, lowerY(r - 1), o0, y, RISER);
    strip(o0, y, o1, y, TREAD[r % 2]);
  }
  strip(WALK_OFF, WALK_Y, UP_OFF, WALK_Y, '#3B2A7A'); // walkway
  strip(UP_OFF - 0.02, WALK_Y, UP_OFF - 0.02, UP_Y0, PAL.ink); // upper fascia (ribbon in front)
  for (let u = 0; u < UPPER.rows; u++) {
    const o0 = UP_OFF + u * UPPER.step, o1 = UP_OFF + (u + 1) * UPPER.step, y = upperY(u);
    if (u > 0) strip(o0, upperY(u - 1), o0, y, RISER);
    strip(o0, y, o1, y, TREAD[u % 2]);
  }
  strip(BACK_OFF, BACK_Y, BACK_OFF, RIM_Y - 0.5, '#2A1B5C'); // back wall
  strip(BACK_OFF, RIM_Y - 0.5, BACK_OFF, RIM_Y, GOLD.gold); // gold rim band
  strip(BACK_OFF, RIM_Y, BACK_OFF + 1.4, RIM_Y, PAL.ink); // rim cap
  // gold edge on the front of the upper deck and of the walkway
  strip(UP_OFF - 0.04, UP_Y0 - 0.16, UP_OFF - 0.04, UP_Y0 + 0.02, GOLD.gold);
  strip(WALK_OFF - 0.01, WALK_Y - 0.12, WALK_OFF - 0.01, WALK_Y + 0.01, GOLD.lo);
  const bowlGeo = keep(new THREE.BufferGeometry());
  bowlGeo.setAttribute('position', new THREE.Float32BufferAttribute(bowlPos, 3));
  bowlGeo.setAttribute('color', new THREE.Float32BufferAttribute(bowlCol, 3));
  bowlGeo.setIndex(bowlIdx);
  bowlGeo.computeBoundingSphere();
  const bowl = new THREE.Mesh(bowlGeo, keep(new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })));
  bowl.renderOrder = 1; // after the crowd: the fans' depth hides most of it
  group.add(bowl);

  // ------------------------------------------------------------------ ribbon boards (lower front wall, upper fascia)
  const ribTex = keep(ribbonTexture());
  ribTex.anisotropy = anisotropy;
  const ribMat = keep(new THREE.MeshBasicMaterial({ map: ribTex, color: new THREE.Color(0.8, 0.78, 0.82) })); // LED, but dimmer than the court
  const ribbon = (off, y0, y1) => {
    const pos = [], uv = [], idx = [];
    const cum = [0];
    for (let i = 1; i <= M; i++) { const p = at(i, off), q = at(i - 1, off); cum.push(cum[i - 1] + Math.hypot(p[0] - q[0], p[1] - q[1])); }
    // a whole number of tiles round the loop, so no word is cut where it closes
    const tiles = Math.max(1, Math.round(cum[M] / ((y1 - y0) * (2048 / 96))));
    for (let i = 0; i <= M; i++) {
      const p = at(i, off);
      const u = (cum[i] / cum[M]) * tiles;
      pos.push(p[0], y0, p[1], p[0], y1, p[1]);
      uv.push(u, 0, u, 1);
    }
    for (let i = 0; i < M; i++) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    const g = keep(new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, ribMat);
    group.add(m);
    return m;
  };
  ribbon(-0.06, 0.12, LOWER.y0 - 0.06);
  ribbon(UP_OFF - 0.06, WALK_Y + 0.25, UP_Y0 - 0.22);

  // ------------------------------------------------------------------ crowd (one instanced draw, GPU animated)
  const R = rng(4242);
  const seats = [];
  const placeRow = (off, y, spacing, rowNo) => {
    // walk the row's polyline, a seat every `spacing` metres, gaps at the radial aisles
    let carry = R() * spacing;
    for (let i = 0; i < M; i++) {
      const a = at(i, off), b = at(i + 1, off);
      const segL = Math.hypot(b[0] - a[0], b[1] - a[1]);
      let t = carry;
      while (t < segL) {
        const f = t / segL;
        const frac = F0[i] + (F0[i + 1] - F0[i]) * f;
        const aisleD = (0.5 - Math.abs(((frac * 28) % 1) - 0.5)) / 28; // distance to the nearest aisle (fraction)
        const rowL = 115.8 + off * 6.2; // ~ row length (m)
        if (aisleD * rowL > 0.62 && R() > 0.06) {
          seats.push({
            x: a[0] + (b[0] - a[0]) * f, z: a[1] + (b[1] - a[1]) * f, y, frac, row: rowNo,
            s: 0.86 + R() * 0.2,
          });
        }
        t += spacing * (0.94 + R() * 0.12);
      }
      carry = t - segL;
    }
  };
  for (let r = 0; r < LOWER.rows; r++) placeRow(r * LOWER.step + 0.34, lowerY(r), 0.6, r);
  for (let u = 0; u < UPPER.rows; u++) placeRow(UP_OFF + u * UPPER.step + 0.36, upperY(u), 0.62, LOWER.rows + u);
  // tier buckets: bucket 0 is drawn on every tier, 1 from medium up, 2 on high only, so a lower tier
  // draws a prefix of the instances (no vertex work for fans it leaves out). Inside a bucket the
  // seats stay in row order, lowest row first: from anywhere in the bowl that is front to back.
  // the game camera mostly sees the lower bowl, so the lower tiers keep more of it
  const CROWD = { lower: { low: 0.52, medium: 0.85 }, upper: { low: 0.2, medium: 0.52 } };
  for (const st of seats) {
    const k = R(), c = st.row < LOWER.rows ? CROWD.lower : CROWD.upper;
    st.bucket = k < c.low ? 0 : k < c.medium ? 1 : 2;
  }
  seats.sort((p, q) => p.bucket - q.bucket || p.row - q.row);
  const bucketEnd = [0, 1, 2].map((b) => seats.filter((st) => st.bucket <= b).length);
  const NF = seats.length;

  const quad = new THREE.InstancedBufferGeometry();
  quad.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
  quad.setIndex([0, 1, 2, 0, 2, 3]);
  const aPos = new Float32Array(NF * 4), aShirt = new Float32Array(NF * 4), aSkin = new Float32Array(NF * 4);
  const aAcc = new Float32Array(NF * 4), aCard = new Float32Array(NF * 4);
  const fanPalette = [PAL.coral, PAL.sun, PAL.teal, PAL.cream, '#FF8A5C', '#8FE3D6', '#FFE58A', GOLD.gold, '#B9A6FF', PAL.coral];
  const skins = SKIN_TONES && SKIN_TONES.length ? SKIN_TONES : ['#f1c9a5', '#d9a679', '#a8754f', '#6e4a32'];
  const hairs = ['#2A1A12', '#5A3A1E', '#1B1033', '#B5651D', '#E8C07A', '#3B2A7A'];
  const tmp3 = [0, 0, 0];
  seats.forEach((st, i) => {
    aPos[i * 4] = st.x; aPos[i * 4 + 1] = st.y; aPos[i * 4 + 2] = st.z; aPos[i * 4 + 3] = st.s;
    srgb(fanPalette[Math.floor(R() * fanPalette.length)], tmp3);
    aShirt.set(tmp3, i * 4); aShirt[i * 4 + 3] = R();
    srgb(skins[Math.floor(R() * skins.length)], tmp3);
    aSkin.set(tmp3, i * 4); aSkin[i * 4 + 3] = Math.floor(R() * 4) + 0.1; // kind 0..3
    srgb(hairs[Math.floor(R() * hairs.length)], tmp3);
    aAcc.set(tmp3, i * 4); aAcc[i * 4 + 3] = st.frac;
  });
  const attr = (name, arr) => { const a = new THREE.InstancedBufferAttribute(arr, 4); quad.setAttribute(name, a); return a; };
  const shirtAttr = attr('aShirt', aShirt), accAttr = attr('aAcc', aAcc), cardAttr = attr('aCard', aCard);
  attr('aPos', aPos); attr('aSkin', aSkin);
  quad.instanceCount = NF;
  keep(quad);
  const fogU = { color: new THREE.Vector3(...srgb(COLISEUM_FOG.color)), near: COLISEUM_FOG.near, far: COLISEUM_FOG.far };
  const crowdU = {
    uTime: { value: 0 }, uExcite: { value: 0 }, uCheer: { value: 0 }, uStunt: { value: 0 }, uWave: { value: 0 }, uWaveAmp: { value: 0 },
    uTint: { value: new THREE.Vector3(0.72, 0.68, 0.88) }, uInk: { value: new THREE.Vector3(...srgb(PAL.ink)) },
    uFlash: { value: new THREE.Vector3(...srgb('#FFFBEF')) },
    uFogColor: { value: fogU.color }, uFogNear: { value: fogU.near }, uFogFar: { value: fogU.far },
  };
  const crowdMat = keep(new THREE.ShaderMaterial({
    uniforms: crowdU,
    defines: {},
    vertexShader: /* glsl */`
      attribute vec4 aPos; attribute vec4 aShirt; attribute vec4 aSkin; attribute vec4 aAcc; attribute vec4 aCard;
      uniform float uTime, uExcite, uCheer, uStunt, uWave, uWaveAmp, uFogNear, uFogFar;
      varying vec2 vP; varying vec3 vShirt; varying vec3 vSkin; varying vec3 vAcc; varying vec3 vCard;
      varying float vKind; varying float vArms; varying float vCardOn; varying float vFog; varying float vFlash; varying float vShade;
      void main() {
        float ph = aShirt.a;
      #ifdef CROWD_LOW
        // low tier: bob + cards only, cylindrical billboard, fixed quad
        float cardL = aCard.a * uStunt;
        vec3 ft = aPos.xyz;
        ft.y += (0.02 + 0.22 * uExcite + 0.3 * uCheer) * max(0.0, sin(uTime * (2.2 + ph * 2.0) + ph * 6.2832)) - 0.12 * cardL;
        vec3 tc = cameraPosition - ft;
        vec3 rt = normalize(vec3(tc.z, 0.0, -tc.x) + vec3(1e-5, 0.0, 0.0));
        vec2 qsL = vec2(0.66, 1.14) * aPos.w;
        vec4 mvL = viewMatrix * vec4(ft + rt * (position.x * qsL.x) + vec3(0.0, position.y * qsL.y, 0.0), 1.0);
        gl_Position = projectionMatrix * mvL;
        vP = position.xy * vec2(0.66, 1.14);
        vShirt = aShirt.rgb; vSkin = aSkin.rgb; vCard = aCard.rgb; vCardOn = step(0.5, cardL);
        vShade = 1.0 - 0.32 * clamp(aPos.y / 21.0, 0.0, 1.0);
        vFog = smoothstep(uFogNear, uFogFar, -mvL.z);
        return;
      #endif
        float r1 = fract(ph * 13.17), r2 = fract(ph * 7.31), r3 = fract(ph * 3.77);
        float sp = 1.0 + uExcite * 1.4 + uCheer * 1.3;
        float hop = max(0.0, sin(uTime * (1.6 + r1 * 2.4) * sp + ph * 6.2832));
        float amp = 0.02 + 0.22 * uExcite * step(0.3, r2) + 0.3 * uCheer;
        float d = fract(aAcc.a - uWave + 0.5) - 0.5;
        float wv = uWaveAmp * exp(-d * d * 2600.0);
        float card = aCard.a * uStunt;
        vec3 feet = aPos.xyz;
        feet.y += amp * hop + 0.34 * wv - 0.12 * card;
        vec3 toCam = cameraPosition - feet;
        vec3 right = normalize(vec3(toCam.z, 0.0, -toCam.x) + vec3(1e-5, 0.0, 0.0));
        // half-way between a cylindrical and a spherical billboard: fans (and cards) lean back toward
        // a high camera so they read full size, without reaching the riser behind them
        vec3 up = normalize(mix(vec3(0.0, 1.0, 0.0), cross(normalize(toCam), right), 0.55));
        vShirt = aShirt.rgb; vSkin = aSkin.rgb; vAcc = aAcc.rgb; vCard = aCard.rgb; vKind = aSkin.a;
        vCardOn = step(0.5, card);
        vArms = clamp(wv * 1.7 + uCheer * (0.55 + 0.45 * sin(uTime * 7.0 + ph * 40.0)) + uExcite * step(0.55, r3), 0.0, 1.0) * (1.0 - vCardOn);
        float slot = floor(uTime * 2.3 + ph * 50.0);
        float rnd = fract(sin(slot * 12.9898 + ph * 78.233) * 43758.5453);
        vFlash = step(1.0 - (0.003 + 0.02 * uExcite + 0.06 * uCheer), rnd) * (1.0 - vCardOn);
        // the quad only grows for raised arms, cards and flashes (fill rate is the crowd's whole cost)
        float big = max(max(step(0.02, vArms), vCardOn), vFlash);
        vec2 qs = mix(vec2(0.5, 0.97), vec2(0.66, 1.14), big);
        float s = aPos.w;
        vec3 wp = feet + right * (position.x * qs.x * s) + up * (position.y * qs.y * s);
        vec4 mv = viewMatrix * vec4(wp, 1.0);
        gl_Position = projectionMatrix * mv;
        vP = position.xy * qs;
        vShade = 1.0 - 0.32 * clamp(aPos.y / 21.0, 0.0, 1.0);
        vFog = smoothstep(uFogNear, uFogFar, -mv.z);
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uTint; uniform vec3 uInk; uniform vec3 uFlash; uniform vec3 uFogColor;
      varying vec2 vP; varying vec3 vShirt; varying vec3 vSkin; varying vec3 vAcc; varying vec3 vCard;
      varying float vKind; varying float vArms; varying float vCardOn; varying float vFog; varying float vFlash; varying float vShade;
      float sdBox(vec2 p, vec2 b) { vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
      float sdSeg(vec2 p, vec2 a, vec2 b, float r) { vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h) - r; }
      void main() {
        vec2 p = vP;
      #ifdef CROWD_LOW
        // low tier: body + head (+ card), fixed ink width, no cel split, arms or extras
        float dB = sdBox(p - vec2(0.0, 0.33), vec2(0.08, 0.17)) - 0.12;
        float dH = length(p - vec2(0.0, 0.775)) - 0.14;
        float dC = vCardOn > 0.5 ? sdBox(p - vec2(0.0, 0.84), vec2(0.29, 0.27)) - 0.02 : 1e3;
        float dd = min(min(dB, dH), dC);
        if (dd > 0.04) discard;
        vec3 c = dd > 0.0 ? uInk : (dC < 0.0 ? vCard : (dH < 0.0 ? vSkin : vShirt));
        gl_FragColor = vec4(mix(c * uTint * vShade, uFogColor, vFog), 1.0);
        return;
      #endif
        float a = vArms;
        float dBody = sdBox(p - vec2(0.0, 0.33), vec2(0.08, 0.17)) - 0.12;
        float dHead = length(p - vec2(0.0, 0.775)) - 0.14;
        float dArm = 1e3;
        if (a > 0.01) dArm = min(sdSeg(p, vec2(-0.15, 0.5), vec2(-0.2 - 0.05 * a, 0.36 + 0.56 * a), 0.06),
                                 sdSeg(p, vec2(0.15, 0.5), vec2(0.2 + 0.05 * a, 0.36 + 0.56 * a), 0.06));
        float k = vKind;
        float dAcc = 1e3;
        if (k > 0.5 && k < 1.5) dAcc = min(max(dHead, 0.80 - p.y), sdBox(p - vec2(0.08, 0.80), vec2(0.13, 0.022)));   // cap
        else if (k > 1.5 && k < 2.5) dAcc = length(p - vec2(0.0, 0.82)) - 0.17;                                        // hair puff
        else if (k > 2.5) dAcc = max(dBody, abs(p.y - 0.5) - 0.05);                                                     // scarf
        float dCard = 1e3, dFlash = 1e3;
        if (vCardOn > 0.5) dCard = sdBox(p - vec2(0.0, 0.84), vec2(0.29, 0.27)) - 0.02; // big enough to tile with the neighbours
        if (vFlash > 0.5) dFlash = length(p - vec2(0.25, 1.0)) - 0.075;
        float d = min(min(dBody, dHead), dArm);
        if (k < 2.5) d = min(d, dAcc);
        d = min(d, min(dCard, dFlash));
        float inkW = max(0.03, fwidth(p.y) * 1.3);
        if (d > inkW) discard;
        vec3 col = uInk;
        if (d < 0.0) {
          if (dFlash < 0.0) col = uFlash;
          else if (dCard < 0.0) col = dCard > -inkW * 0.8 ? uInk : vCard;
          else if (dHead < 0.0) col = (k > 0.5 && k < 1.5 && dAcc < 0.0) ? vAcc : vSkin;
          else if (k > 1.5 && k < 2.5 && dAcc < 0.0) col = vAcc;
          else if (dBody < 0.0) col = (k > 2.5 && dAcc < 0.0) ? vAcc : vShirt;
          else if (k > 0.5 && k < 1.5 && dAcc < 0.0) col = vAcc;
          else col = vShirt * 0.86;
          // cel shade: the half away from the warm key (screen-ish right) drops to the shade tone
          float sh = dHead < 0.0 ? step(0.035, p.x + (p.y - 0.775) * 0.35) : step(0.05, p.x - (p.y - 0.33) * 0.25);
          if (dCard >= 0.0 && dFlash >= 0.0) col *= mix(1.0, 0.7, sh);
        }
        if (dFlash >= 0.0) col *= (dCard < 0.0 ? mix(uTint, vec3(1.0), 0.45) : uTint) * vShade;
        gl_FragColor = vec4(mix(col, uFogColor, vFog), 1.0);
      }`,
  }));
  const crowd = new THREE.Mesh(quad, crowdMat);
  crowd.frustumCulled = false;
  crowd.renderOrder = 0;
  group.add(crowd);

  // ------------------------------------------------------------------ banners, flags, light towers, sky
  const banner = (tex, w, h, x, y, z) => {
    tex.anisotropy = anisotropy;
    const m = new THREE.Mesh(keep(new THREE.PlaneGeometry(w, h)), keep(new THREE.MeshBasicMaterial({ map: tex })));
    m.position.set(x, y, z);
    m.lookAt(0, y - 2, 0);
    group.add(m);
    return m;
  };
  const backZ = SE_B + BACK_OFF, backX = SE_A + BACK_OFF;
  const bannerFrame = [];
  const addBigBanner = (tex, w, h, x, y, z) => {
    const m = banner(keep(tex), w, h, x, y, z);
    // ink posts holding it on the rim
    for (const s of [-0.42, 0.42]) {
      const v = new THREE.Vector3(s * w, 0, 0).applyQuaternion(m.quaternion);
      bannerFrame.push({ geo: new THREE.BoxGeometry(0.5, h + 3.2, 0.5), matrix: mat([x + v.x, y - 1.2, z + v.z]), color: PAL.ink });
    }
    return m;
  };
  addBigBanner(cupBannerTexture(titleT), 30, 7.5, 0, RIM_Y + 4.6, -backZ - 0.6); // [intl] titleT / cupT: configurable (setTitles)
  addBigBanner(cupBannerTexture(cupT, titleT), 30, 7.5, 0, RIM_Y + 4.6, backZ + 0.6);
  addBigBanner(cupBannerTexture(brandWord(), () => TITLE.sub || 'THE FINAL'), 22, 5.5, -backX - 0.6, RIM_Y + 3.6, 0);
  addBigBanner(cupBannerTexture(() => (TITLE.sub ? TITLE.title : cupWord())), 22, 5.5, backX + 0.6, RIM_Y + 3.6, 0);
  // rim flags (pennants) in palette colours
  const flagParts = [];
  const flagCols = [PAL.coral, PAL.sun, PAL.teal, GOLD.gold, PAL.cream];
  for (let k = 0; k < 44; k++) {
    const i = Math.round((k / 44) * M) % M;
    const p = at(i, BACK_OFF + 0.7), b = BASE[i];
    const yaw = Math.atan2(b[2], b[3]);
    flagParts.push({ geo: new THREE.CylinderGeometry(0.06, 0.06, 4.2, 4), matrix: mat([p[0], RIM_Y + 2.1, p[1]]), color: PAL.ink });
    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, -1.2, 0, 2.2, -0.6, 0], 3));
    tri.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
    flagParts.push({ geo: tri, matrix: mat([p[0], RIM_Y + 4.1, p[1]], [0, yaw + Math.PI / 2 + 0.6, 0]), color: flagCols[k % flagCols.length] });
  }
  // light towers on the four corners of the rim: ink mast, gold bands, lamp bank facing the court
  const towers = [];
  const lampSpots = [];
  for (const th of [Math.PI / 4, (3 * Math.PI) / 4, (5 * Math.PI) / 4, (7 * Math.PI) / 4]) {
    const p = sePoint(th, BACK_OFF + 0.5);
    const top = RIM_Y + 15;
    towers.push({ geo: new THREE.BoxGeometry(1.1, top - RIM_Y + 4, 1.1), matrix: mat([p[0], (RIM_Y - 4 + top) / 2, p[1]]), color: PAL.ink });
    for (const yy of [RIM_Y + 3, RIM_Y + 8]) towers.push({ geo: new THREE.BoxGeometry(1.3, 0.4, 1.3), matrix: mat([p[0], yy, p[1]]), color: GOLD.gold });
    const yaw = Math.atan2(-p[0], -p[1]);
    const head = new THREE.Object3D();
    head.position.set(p[0], top + 1.6, p[1]);
    head.rotation.set(0, yaw, 0, 'YXZ');
    head.rotateX(0.42); // tilt the lamp bank down at the court
    head.updateMatrix();
    towers.push({ geo: new THREE.BoxGeometry(7.2, 4.6, 0.6), matrix: head.matrix.clone(), color: PAL.ink });
    towers.push({ geo: new THREE.BoxGeometry(7.6, 0.35, 0.8), matrix: head.matrix.clone().multiply(mat([0, 2.45, 0])), color: GOLD.gold });
    for (let r = 0; r < 3; r++) for (let c = 0; c < 5; c++) {
      lampSpots.push(head.matrix.clone().multiply(mat([-2.8 + c * 1.4, -1.4 + r * 1.4, 0.33])));
    }
  }
  const propMesh = new THREE.Mesh(keep(mergeParts([...flagParts, ...towers, ...bannerFrame])), keep(toon({ vertexColors: true, side: THREE.DoubleSide })));
  for (const p of [...flagParts, ...towers, ...bannerFrame]) p.geo.dispose();
  group.add(propMesh);
  const lampMat = keep(new THREE.MeshBasicMaterial({ map: keep(lampTexture()), alphaTest: 0.5, fog: false, side: THREE.DoubleSide }));
  const lamps = new THREE.InstancedMesh(keep(new THREE.PlaneGeometry(1.25, 1.25)), lampMat, lampSpots.length);
  lampSpots.forEach((m, i) => lamps.setMatrixAt(i, m));
  group.add(lamps);
  const glowMat = keep(new THREE.MeshBasicMaterial({ map: keep(glowTexture()), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  const glows = new THREE.InstancedMesh(keep(new THREE.PlaneGeometry(16, 16)), glowMat, 4);
  for (let i = 0; i < 4; i++) {
    const m = lampSpots[i * 15 + 7].clone().multiply(mat([0, 0, 0.4]));
    glows.setMatrixAt(i, m);
  }
  glows.renderOrder = 12;
  group.add(glows);

  const sky = new THREE.Mesh(keep(nightDome(130)), keep(new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false })));
  sky.renderOrder = 10;
  sky.frustumCulled = false;
  group.add(sky);
  // stars: tiny cream points high in the dome
  {
    const sp = [];
    const r2 = rng(77);
    for (let i = 0; i < 260; i++) {
      const th = r2() * TAU, el = 0.22 + r2() * 1.2;
      sp.push(Math.cos(th) * Math.cos(el) * 120, Math.sin(el) * 120, Math.sin(th) * Math.cos(el) * 120);
    }
    const g = keep(new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
    const stars = new THREE.Points(g, keep(new THREE.PointsMaterial({ color: PAL.cream, size: 2, sizeAttenuation: false, fog: false, depthWrite: false })));
    stars.renderOrder = 11;
    stars.frustumCulled = false;
    group.add(stars);
  }

  // ------------------------------------------------------------------ jumbotron (hanging cube over the court)
  const JY = 18.6, JW = 10.4, JH = 6, JD = 10.4;
  const jumbo = new THREE.Group();
  jumbo.position.set(0, JY, 0);
  const screenCanvas = makeCanvas(512, 288);
  const screenTex = keep(toTexture(screenCanvas));
  screenTex.anisotropy = anisotropy;
  const jFrame = new THREE.Mesh(keep(mergeParts([
    { geo: new THREE.BoxGeometry(JW, JH, JD), matrix: mat([0, 0, 0]), color: PAL.ink },
    { geo: new THREE.BoxGeometry(JW + 0.5, 0.5, JD + 0.5), matrix: mat([0, JH / 2 + 0.2, 0]), color: GOLD.gold },
    { geo: new THREE.BoxGeometry(JW + 0.5, 0.5, JD + 0.5), matrix: mat([0, -JH / 2 - 0.2, 0]), color: GOLD.gold },
    { geo: new THREE.CylinderGeometry(JW * 0.36, JW * 0.3, 1.3, 20), matrix: mat([0, -JH / 2 - 1.05, 0]), color: PAL.ink },
    { geo: new THREE.BoxGeometry(JW * 0.5, 0.6, JD * 0.5), matrix: mat([0, JH / 2 + 0.75, 0]), color: PAL.indigoHi },
  ])), keep(toon({ vertexColors: true })));
  jumbo.add(jFrame);
  outline(jFrame, inkFat);
  const screenMat = keep(new THREE.MeshBasicMaterial({ map: screenTex }));
  for (let k = 0; k < 4; k++) {
    const w = k % 2 ? JD : JW;
    const s = new THREE.Mesh(keep(new THREE.PlaneGeometry(w - 0.5, JH - 0.5)), screenMat);
    const yaw = (k * Math.PI) / 2;
    const d = (k % 2 ? JW : JD) / 2 + 0.02;
    s.position.set(Math.sin(yaw) * d, 0, Math.cos(yaw) * d);
    s.rotation.y = yaw;
    jumbo.add(s);
  }
  // little ribbon round the lower box
  {
    const rg = keep(new THREE.CylinderGeometry(JW * 0.37, JW * 0.37, 0.8, 32, 1, true));
    const uv = rg.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * 2); // whole tiles: no seam
    const rm = new THREE.Mesh(rg, ribMat);
    rm.position.y = -JH / 2 - 1.05;
    jumbo.add(rm);
  }
  group.add(jumbo);
  // cables from the cube's top to the four light towers
  {
    const parts = [];
    const top = new THREE.Vector3(0, JY + JH / 2 + 1, 0);
    for (const th of [Math.PI / 4, (3 * Math.PI) / 4, (5 * Math.PI) / 4, (7 * Math.PI) / 4]) {
      const p = sePoint(th, BACK_OFF + 0.5);
      const end = new THREE.Vector3(p[0], RIM_Y + 12, p[1]);
      const dir = end.clone().sub(top);
      const len = dir.length();
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
      const m4 = new THREE.Matrix4().compose(top.clone().add(end).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1));
      parts.push({ geo: new THREE.CylinderGeometry(0.07, 0.07, len, 4), matrix: m4 });
    }
    const cables = new THREE.Mesh(keep(mergeParts(parts, { color: false })), keep(new THREE.MeshBasicMaterial({ color: PAL.ink })));
    for (const p of parts) p.geo.dispose();
    group.add(cables);
  }
  let screenKey = '';
  function drawScreen(info) {
    const g = screenCanvas.getContext('2d');
    const W = 512, H = 288;
    g.fillStyle = PAL.ink; g.fillRect(0, 0, W, H);
    g.fillStyle = PAL.indigo; g.fillRect(10, 10, W - 20, H - 20);
    spikeBand(g, W * 0.5, H * 0.86, W * 1.3, 40, -SPIKE_ANGLE * 0.4, { edge: 4 });
    if (info.champ) {
      sticker(g, 'CHAMPIONS!', W / 2, 70, 74, { fill: GOLD.gold, rot: -0.05 });
      sticker(g, info.champ, W / 2, 158, Math.min(64, 760 / Math.max(6, info.champ.length)), { rot: -0.05 });
      cupEmblem(g, 60, 220, 40); cupEmblem(g, W - 60, 220, 40);
    } else {
      sticker(g, titleT(), W / 2, 38, Math.min(34, 640 / Math.max(1, titleT().length)), { fill: GOLD.gold }); // [intl]
      const chip = (x, col) => { g.fillStyle = PAL.ink; g.fillRect(x - 4, 72, 98, 40); g.fillStyle = col; g.fillRect(x, 76, 90, 32); };
      chip(84, info.colA); chip(W - 178, info.colB);
      sticker(g, info.abA, 129, 92, 38); sticker(g, info.abB, W - 133, 92, 38);
      sticker(g, `${info.sA}`, 129, 172, 100, { fill: PAL.sun });
      sticker(g, `${info.sB}`, W - 133, 172, 100, { fill: PAL.sun });
      sticker(g, info.sets, W / 2, 150, 30);
    }
    screenTex.needsUpdate = true;
  }
  drawScreen({ abA: 'HOME', abB: 'AWAY', sA: 0, sB: 0, sets: 'SET 1', colA: PAL.coral, colB: PAL.teal });

  // ------------------------------------------------------------------ the cup (on the scorer's table)
  const trophy = new THREE.Group();
  {
    const prof = [[0.0, 0], [0.17, 0], [0.17, 0.07], [0.12, 0.09], [0.05, 0.15], [0.04, 0.27], [0.075, 0.31], [0.045, 0.35],
      [0.07, 0.39], [0.17, 0.46], [0.215, 0.56], [0.225, 0.66], [0.2, 0.67], [0.0, 0.64]].map(([r, y]) => new THREE.Vector2(r, y));
    const parts = [
      { geo: new THREE.LatheGeometry(prof, 14), matrix: mat([0, 0, 0]), color: GOLD.gold },
      { geo: new THREE.TorusGeometry(0.09, 0.022, 5, 10, Math.PI * 1.2), matrix: mat([0.22, 0.55, 0], [0, 0, -Math.PI * 0.6]), color: GOLD.gold },
      { geo: new THREE.TorusGeometry(0.09, 0.022, 5, 10, Math.PI * 1.2), matrix: mat([-0.22, 0.55, 0], [0, 0, Math.PI * 0.4]), color: GOLD.gold },
      { geo: new THREE.BoxGeometry(0.42, 0.05, 0.42), matrix: mat([0, -0.025, 0]), color: PAL.ink },
      { geo: new THREE.CylinderGeometry(0.1, 0.1, 0.03, 10), matrix: mat([0, 0.59, 0]), color: GOLD.lo },
    ];
    const tm = new THREE.Mesh(keep(mergeParts(parts)), keep(toon({ vertexColors: true })));
    for (const p of parts) p.geo.dispose();
    tm.castShadow = true;
    shadowCasters.push(tm);
    trophy.add(tm);
    outline(tm);
    trophy.position.set(-8.4, 0.82, 0);
    trophy.scale.setScalar(1.15);
  }
  group.add(trophy);

  // ------------------------------------------------------------------ confetti + streamers (GPU)
  const CONF = { low: 420, medium: 800, high: 1300 };
  const NC = CONF.high;
  const cq = new THREE.InstancedBufferGeometry();
  cq.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  cq.setIndex([0, 1, 2, 0, 2, 3]);
  const cP0 = new Float32Array(NC * 4), cV0 = new Float32Array(NC * 4), cCol = new Float32Array(NC * 4), cShape = new Float32Array(NC * 4);
  const cR = rng(909);
  for (let i = 0; i < NC; i++) {
    const cannon = i % 3 === 0;
    const streamer = cR() < 0.14;
    if (cannon) {
      // four cannons at the corners of the free zone, shooting up and in
      const cx = (i & 4 ? 1 : -1) * 8.6, cz = (i & 8 ? 1 : -1) * 13.6;
      cP0.set([cx, 0.6, cz, cR() * 0.6 + (i % 2) * 2.2], i * 4); // delay: two volleys
      const sp = 13 + cR() * 9;
      const ang = Math.atan2(-cz, -cx) + (cR() - 0.5) * 0.9;
      const el = 1.05 + cR() * 0.35;
      cV0.set([Math.cos(ang) * Math.cos(el) * sp, Math.sin(el) * sp, Math.sin(ang) * Math.cos(el) * sp, 1.6 + cR() * 0.8], i * 4);
    } else {
      const r = Math.sqrt(cR()) * 17, a = cR() * TAU;
      cP0.set([Math.cos(a) * r * 0.75, 19 + cR() * 7, Math.sin(a) * r, 0.4 + cR() * 9], i * 4);
      cV0.set([(cR() - 0.5) * 2, 0, (cR() - 0.5) * 2, 2.2 + cR()], i * 4);
    }
    cCol.set([0, 0, 0, (cR() - 0.5) * 16], i * 4);
    cShape.set(streamer ? [0.075, 0.95, cR(), 1] : [0.22, 0.14, cR(), 0], i * 4);
  }
  const cColAttr = new THREE.InstancedBufferAttribute(cCol, 4);
  cq.setAttribute('aP0', new THREE.InstancedBufferAttribute(cP0, 4));
  cq.setAttribute('aV0', new THREE.InstancedBufferAttribute(cV0, 4));
  cq.setAttribute('aCol', cColAttr);
  cq.setAttribute('aShape', new THREE.InstancedBufferAttribute(cShape, 4));
  cq.instanceCount = CONF[quality] || NC;
  keep(cq);
  const confU = { uT: { value: -100 }, uFade: { value: 1 } };
  const confMat = keep(new THREE.ShaderMaterial({
    uniforms: confU,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */`
      attribute vec4 aP0; attribute vec4 aV0; attribute vec4 aCol; attribute vec4 aShape;
      uniform float uT;
      varying vec3 vCol; varying float vFlat;
      vec3 rotY(vec3 v, float a) { float c = cos(a), s = sin(a); return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z); }
      vec3 rotX(vec3 v, float a) { float c = cos(a), s = sin(a); return vec3(v.x, c * v.y - s * v.z, s * v.y + c * v.z); }
      void main() {
        float tau = uT - aP0.w;
        vCol = aCol.rgb; vFlat = 0.0;
        if (tau < 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        float k = aV0.w;
        float vt = aShape.w > 0.5 ? 1.7 : 1.15;             // terminal fall speed
        float e = (1.0 - exp(-k * tau)) / k;
        vec3 p = aP0.xyz + vec3(aV0.x, aV0.y + vt, aV0.z) * e - vec3(0.0, vt * tau, 0.0);
        float ph = aShape.z * 6.2832;
        p.x += sin(tau * 2.1 + ph) * 0.35; p.z += cos(tau * 1.7 + ph) * 0.35;
        vec3 q = vec3(position.x * aShape.x, position.y * aShape.y, 0.0);
        if (aShape.w > 0.5) q.x += sin(position.y * 3.0 + tau * 6.0 + ph) * 0.06;   // streamer ripple
        float spin = aCol.a;
        if (p.y <= 0.012 + aShape.z * 0.004) {                // landed: lie flat on the floor
          p.y = 0.012 + aShape.z * 0.004;
          q = rotY(vec3(q.x, 0.0, q.y), ph);
          vFlat = 1.0;
        } else {
          q = rotY(rotX(q, spin * tau + ph), spin * 0.6 * tau);
        }
        gl_Position = projectionMatrix * viewMatrix * vec4(p + q, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform float uFade;
      varying vec3 vCol; varying float vFlat;
      void main() {
        float lit = vFlat > 0.5 ? 0.82 : (gl_FrontFacing ? 1.0 : 0.66);
        gl_FragColor = vec4(vCol * lit, 1.0);
        if (uFade < 0.999) { float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453); if (n > uFade) discard; }
      }`,
  }));
  const confetti = new THREE.Mesh(cq, confMat);
  confetti.frustumCulled = false;
  confetti.visible = false;
  confetti.renderOrder = 3;
  fxGroup.add(confetti);
  function paintConfetti(teamCols) {
    const cols = [GOLD.gold, GOLD.hi, PAL.cream, PAL.coral, PAL.sun, PAL.teal, ...teamCols, ...teamCols, GOLD.gold];
    const pr = rng(31);
    for (let i = 0; i < NC; i++) { srgb(cols[Math.floor(pr() * cols.length)], tmp3); cCol.set(tmp3, i * 4); }
    cColAttr.needsUpdate = true;
  }
  paintConfetti([]);

  // ------------------------------------------------------------------ fireworks: star sparks (GPU)
  const NB = 16, SPARKS = 34;
  const fq = new THREE.InstancedBufferGeometry();
  fq.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  fq.setIndex([0, 1, 2, 0, 2, 3]);
  const fDir = new Float32Array(NB * SPARKS * 4);
  const fr = rng(5);
  for (let b = 0; b < NB; b++) for (let s = 0; s < SPARKS; s++) {
    const u = fr() * 2 - 1, a = fr() * TAU, rr = Math.sqrt(1 - u * u);
    fDir.set([Math.cos(a) * rr, u, Math.sin(a) * rr, b + (s % 3) * 0.25], (b * SPARKS + s) * 4);
  }
  fq.setAttribute('aDir', new THREE.InstancedBufferAttribute(fDir, 4));
  fq.instanceCount = NB * SPARKS;
  keep(fq);
  const fwU = {
    uTime: { value: 0 },
    uBurst: { value: Array.from({ length: NB }, () => new THREE.Vector4(0, -100, 0, -100)) },
    uBurstCol: { value: Array.from({ length: NB }, () => new THREE.Vector3(1, 0.8, 0.2)) },
    uInk: { value: new THREE.Vector3(...srgb(PAL.ink)) }, uCream: { value: new THREE.Vector3(...srgb(PAL.cream)) },
  };
  const fwMat = keep(new THREE.ShaderMaterial({
    uniforms: fwU,
    vertexShader: /* glsl */`
      attribute vec4 aDir;
      uniform float uTime; uniform vec4 uBurst[${NB}]; uniform vec3 uBurstCol[${NB}];
      varying vec2 vUv; varying vec3 vCol; varying float vLife;
      void main() {
        int bi = int(aDir.w);
        vec4 B = uBurst[bi];
        float tau = uTime - B.w;
        vUv = position.xy;
        vCol = uBurstCol[bi];
        if (tau < 0.0 || tau > 1.8) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vLife = 0.0; return; }
        float ring = fract(aDir.w);
        float sp = 15.0 * (1.0 - ring * 0.85);
        vec3 c = B.xyz + aDir.xyz * sp * (1.0 - exp(-2.6 * tau)) / 2.6 - vec3(0.0, 1.6 * tau * tau, 0.0);
        vLife = 1.0 - tau / 1.8;
        float size = (2.0 - ring * 0.9) * (0.35 + 0.65 * vLife);
        vec4 mv = viewMatrix * vec4(c, 1.0);
        mv.xy += position.xy * size;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uInk; uniform vec3 uCream;
      varying vec2 vUv; varying vec3 vCol; varying float vLife;
      void main() {
        vec2 p = vUv * 2.0;
        float a = atan(p.y, p.x), r = length(p);
        float star = 0.55 + 0.38 * cos(a * 5.0);   // 5-point star radius
        float d = r - star * 0.9;
        if (d > 0.12 || vLife <= 0.0) discard;
        vec3 col = d > 0.0 ? uInk : (r < 0.28 ? uCream : vCol);
        gl_FragColor = vec4(col, 1.0);
      }`,
  }));
  const fireworks = new THREE.Mesh(fq, fwMat);
  fireworks.frustumCulled = false;
  fireworks.visible = false;
  fireworks.renderOrder = 13;
  fxGroup.add(fireworks);
  const fwQueue = []; // { at, x, y, z, col }
  let fwNext = 0;

  // ------------------------------------------------------------------ state + API
  let active = false;
  let teamCols = [PAL.coral, PAL.teal];
  let teams_ = null;
  const cel = { on: false, t0: 0, crane: false, team: -1, zs: 1 };
  let clockT = 0, lastCamZ = 1;
  let stuntT = 0, stuntWant = 0, breakNo = 0, lastPhase = '', waveAmp = 0;
  const rnd = rng(17);

  const savedMats = { free: null, board: null };
  const cupFree = keep(toon({ map: keep(cupFreeZoneTexture()) }));
  cupFree.map.anisotropy = anisotropy;
  const cupBoardTex = keep(cupBoardTexture());
  cupBoardTex.anisotropy = anisotropy;

  function setActive(on) {
    on = !!on;
    if (on === active) return;
    active = on;
    group.visible = on;
    const fz = parts.freeZone, bf = parts.boardFace;
    if (fz) {
      if (on) { savedMats.free = fz.material; fz.material = cupFree; } else if (savedMats.free) fz.material = savedMats.free;
    }
    if (bf) {
      if (on) { savedMats.board = bf.map; bf.map = cupBoardTex; } else if (savedMats.board) bf.map = savedMats.board;
      bf.needsUpdate = true;
    }
    if (!on) { cel.on = false; confetti.visible = false; fireworks.visible = false; }
  }

  function setQuality(q) {
    quad.instanceCount = Math.max(1, bucketEnd[q === 'low' ? 0 : q === 'medium' ? 1 : 2]);
    const lowDef = q === 'low';
    if (!!crowdMat.defines.CROWD_LOW !== lowDef) {
      if (lowDef) crowdMat.defines.CROWD_LOW = 1; else delete crowdMat.defines.CROWD_LOW;
      crowdMat.needsUpdate = true;
    }
    cq.instanceCount = CONF[q] || NC;
    for (const o of inks) o.visible = q !== 'low';
    for (const m of shadowCasters) m.castShadow = q === 'high';
    glows.visible = q !== 'low';
  }
  setQuality(quality);

  /** Fan colours and card-stunt mosaic from the two teams (team 0 owns the z > 0 half). */
  function setTeams(teams) {
    teams_ = Array.isArray(teams) ? teams : null;
    const col = (i, k, d) => (teams_ && teams_[i] && teams_[i].colors && teams_[i].colors[k]) || d;
    teamCols = [col(0, 'primary', PAL.coral), col(1, 'primary', PAL.teal)];
    const sec = [col(0, 'secondary', PAL.cream), col(1, 'secondary', PAL.cream)];
    const pr = rng(99);
    const band = [srgb(PAL.coral), srgb(PAL.sun), srgb(PAL.ink)];
    const near = (c, h) => { const d = srgb(h); return Math.hypot(c[0] - d[0], c[1] - d[1], c[2] - d[2]) < 0.32; };
    const wall = [0, 1].map((i) => {
      let c = srgb(teamCols[i]);
      if (Math.max(c[0], c[1], c[2]) < 0.45) c = c.map((v, k) => v * 0.62 + srgb(PAL.cream)[k] * 0.38); // dark kits: lifted, still theirs
      if (near(c, PAL.sun) || near(c, PAL.coral) || near(c, GOLD.gold)) c = srgb(PAL.cream); // keep the band readable
      return c;
    });
    const gold = srgb(GOLD.gold);
    for (let i = 0; i < NF; i++) {
      const st = seats[i];
      const ti = st.z >= 0 ? 0 : 1;
      // shirts: ~45% of each half in their team's colours
      if (pr() < 0.45) srgb(pr() < 0.7 ? teamCols[ti] : sec[ti], tmp3);
      else srgb(fanPalette[Math.floor(pr() * fanPalette.length)], tmp3);
      aShirt[i * 4] = tmp3[0]; aShirt[i * 4 + 1] = tmp3[1]; aShirt[i * 4 + 2] = tmp3[2];
      if (pr() < 0.35) { srgb(pr() < 0.5 ? teamCols[ti] : sec[ti], tmp3); aAcc[i * 4] = tmp3[0]; aAcc[i * 4 + 1] = tmp3[1]; aAcc[i * 4 + 2] = tmp3[2]; }
      // card stunt: the lower bowl shows each half's team colour (a dark kit lifted, one near the
      // band colours swapped for cream) under a coral / yellow "spike ring" round its top rows; the
      // upper bowl is a gold wall slashed by the slanted spike line (20 deg, ink edges)
      let c;
      if (st.row < LOWER.rows) {
        c = st.row >= LOWER.rows - 2 ? band[1] : st.row >= LOWER.rows - 4 ? band[0] : wall[ti];
      } else {
        const sAlong = st.frac * 220; // ~metres along the upper bowl
        const ph = (((st.y - sAlong * SLANT) % 9) + 9) % 9;
        c = ph < 0.55 || (ph > 3.25 && ph < 3.8) ? band[2] : ph < 1.9 ? band[0] : ph < 3.25 ? band[1] : gold;
      }
      aCard[i * 4] = c[0]; aCard[i * 4 + 1] = c[1]; aCard[i * 4 + 2] = c[2];
      aCard[i * 4 + 3] = pr() < 0.95 ? 1 : 0;
    }
    shirtAttr.needsUpdate = true; accAttr.needsUpdate = true; cardAttr.needsUpdate = true;
    screenKey = '';
  }
  setTeams(null);

  /** Start the championship celebration. o: { team: winner index (colours), crane: slow camera crane (default true) }. */
  function celebrate(o = {}) {
    const team = Number.isInteger(o.team) ? o.team : -1;
    cel.on = true; cel.t0 = clockT; cel.team = team; cel.crane = o.crane !== false && active; cel.zs = lastCamZ >= 0 ? 1 : -1;
    const tc = team >= 0 ? [teamCols[team]] : teamCols;
    paintConfetti(tc);
    confetti.visible = true; confU.uFade.value = 1;
    fireworks.visible = true;
    fwQueue.length = 0;
    const fwCols = [GOLD.gold, PAL.coral, PAL.sun, PAL.teal, PAL.cream, ...tc, ...tc];
    for (let k = 0; k < 26; k++) {
      const th = rnd() * TAU, p = sePoint(th, BACK_OFF * (0.3 + rnd() * 0.7));
      const low = k % 4 === 0;
      fwQueue.push({ at: clockT + 0.3 + k * 0.42 + rnd() * 0.3, x: low ? p[0] * 0.5 : p[0], y: low ? 13 + rnd() * 4 : RIM_Y + 8 + rnd() * 14, z: low ? p[1] * 0.5 : p[1], col: fwCols[Math.floor(rnd() * fwCols.length)] });
    }
    if (team >= 0 && teams_ && teams_[team]) screenKey = '';
  }

  const camOut = { pos: new THREE.Vector3(), tgt: new THREE.Vector3() };
  /** Crane shot while a coliseum celebration runs: fills out.pos / out.tgt and returns true. */
  function cameraOverride(out = camOut) {
    if (!cel.on || !cel.crane || !active) return null;
    const t = clockT - cel.t0;
    const k = clamp(t / 9, 0, 1), e = k * k * (3 - 2 * k);
    const phi = 0.05 * t;
    const R0 = 16 + 20 * e;
    out.pos.set(Math.sin(phi) * R0, 10.5 + 9 * e, cel.zs * Math.cos(phi) * R0);
    out.tgt.set(0, 0.5 + 6.5 * e, -cel.zs * 2 * (1 - e));
    return out;
  }

  /**
   * @param {number} t seconds; dt frame seconds
   * @param {{excite?:number, phase?:string, state?:object, camera?:THREE.Camera}} o
   */
  function update(t, dt, o = {}) {
    clockT = t;
    const ph = o.phase || '';
    if (active) {
      crowdU.uTime.value = t;
      crowdU.uExcite.value = o.excite || 0;
      // between points: alternate a card stunt and the stadium wave; cards drop when play starts
      const live = ph === 'serve' || ph === 'toss' || ph === 'rally';
      if (ph !== lastPhase) {
        if ((ph === 'dead' || ph === 'setbreak') && !(lastPhase === 'dead' || lastPhase === 'setbreak')) breakNo++;
        lastPhase = ph;
      }
      stuntWant = !live && !cel.on && breakNo % 2 === 1 ? 1 : 0;
      stuntT += (stuntWant - stuntT) * (1 - Math.exp(-dt * 6));
      crowdU.uStunt.value = stuntT > 0.5 ? 1 : 0;
      const waveWant = cel.on ? 0 : (live ? 0.7 : (stuntWant ? 0 : 1));
      waveAmp += (waveWant - waveAmp) * (1 - Math.exp(-dt * 1.5));
      crowdU.uWaveAmp.value = waveAmp;
      crowdU.uWave.value = (t * 0.052) % 1;
      if (o.camera) lastCamZ = o.camera.position.z;
      ribTex.offset.x = (t * 0.035) % 1;
      cupBoardTex.offset.x = (t * 0.02) % 1;
      // jumbotron
      const s = o.state;
      if (s && Array.isArray(s.teams)) {
        const T = s.teams;
        const champ = cel.on && cel.team >= 0 && T[cel.team] ? String(T[cel.team].name || T[cel.team].abbr || '').toUpperCase().slice(0, 18) : '';
        const sc = s.score || [0, 0], se = s.sets || [0, 0];
        const info = {
          abA: String(T[0]?.abbr || 'HOME').slice(0, 4), abB: String(T[1]?.abbr || 'AWAY').slice(0, 4),
          colA: T[0]?.colors?.primary || PAL.coral, colB: T[1]?.colors?.primary || PAL.teal,
          sA: sc[0] | 0, sB: sc[1] | 0, sets: `SETS ${se[0] | 0} - ${se[1] | 0}`, champ,
        };
        const key = JSON.stringify(info);
        if (key !== screenKey) { screenKey = key; drawScreen(info); }
      }
    }
    // celebration (live play, e.g. a new match, ends it at once so the game camera is never held)
    if (cel.on && (ph === 'serve' || ph === 'toss' || ph === 'rally') && t - cel.t0 > 0.5) {
      cel.on = false; confetti.visible = false; fireworks.visible = false; crowdU.uCheer.value = 0;
    }
    if (cel.on) {
      const ct = t - cel.t0;
      crowdU.uCheer.value = clamp(ct * 2, 0, 1) * (ct > 40 ? clamp(1 - (ct - 40) / 4, 0, 1) : 1);
      confU.uT.value = ct;
      confU.uFade.value = ct > 50 ? clamp(1 - (ct - 50) / 6, 0, 1) : 1;
      fwU.uTime.value = t;
      while (fwQueue.length && fwQueue[0].at <= t) {
        const f = fwQueue.shift();
        const b = fwNext++ % NB;
        fwU.uBurst.value[b].set(f.x, f.y, f.z, t);
        fwU.uBurstCol.value[b].set(...srgb(f.col));
      }
      if (ct > 56) { cel.on = false; confetti.visible = false; fireworks.visible = false; crowdU.uCheer.value = 0; }
    }
  }

  /** [intl] Banner / board / jumbotron titles: (title, sub) for another event, () for the club final (default). */
  function setTitles(title, sub) {
    const t = title ? String(title).toUpperCase().slice(0, 32) : 'CHAMPIONSHIP FINAL';
    const s = title && sub ? String(sub).toUpperCase().slice(0, 32) : null;
    if (t === TITLE.title && s === TITLE.sub) return false;
    TITLE.title = t; TITLE.sub = s;
    for (const r of RETITLE) { r.draw(); r.tex.needsUpdate = true; }
    screenKey = '';
    return true;
  }

  function dispose() {
    setActive(false);
    for (const d of disposables) if (d && d.dispose) d.dispose();
    lamps.dispose(); glows.dispose();
  }

  return {
    group, fxGroup, setActive, setQuality, setTeams, update, celebrate, cameraOverride, dispose, setTitles, // [intl] setTitles(title, sub)
    isActive: () => active, isCelebrating: () => cel.on, fanCount: NF, fanCounts: { low: bucketEnd[0], medium: bucketEnd[1], high: bucketEnd[2] },
  };
}
