// Spikeline Volleyball renderer: every texture is drawn on a <canvas> here.
// Nothing in this module touches the DOM at import time: canvases are only
// created when a function is called (from inside createRenderer).

import * as THREE from '../../lib/three.module.min.js';

// ---------------------------------------------------------------------------
// Basics
// ---------------------------------------------------------------------------

export function makeCanvas(w, h) {
  if (typeof document !== 'undefined' && document.createElement) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  throw new Error('Spikeline renderer: no canvas available');
}

/** Small deterministic random generator so textures look the same every run. */
export function rng(seed = 7) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function toTexture(canvas, { srgb = true, repeat = null, mipmaps = true, nearest = false } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  if (repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat[0], repeat[1]);
  }
  if (nearest) {
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
  } else if (!mipmaps) {
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
  }
  tex.needsUpdate = true;
  return tex;
}

function hexToRgb(hex) {
  // getHex() returns the colour in sRGB, which is what a canvas wants
  let h = 0x808080;
  try { h = new THREE.Color(hex).getHex(); } catch (e) { /* keep grey */ }
  return [(h >> 16) & 255, (h >> 8) & 255, h & 255];
}

export function luminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Pick `preferred` if it reads on `bg`, else white or near-black. */
export function readable(bg, preferred) {
  if (preferred && contrast(bg, preferred) >= 2.2) return preferred;
  return contrast(bg, '#ffffff') >= contrast(bg, '#141414') ? '#ffffff' : '#141414';
}

function shade(hex, amt) {
  // amt -1..1 : darken / lighten in sRGB space
  const [r, g, b] = hexToRgb(hex);
  const f = (v) => Math.max(0, Math.min(255, Math.round(amt < 0 ? v * (1 + amt) : v + (255 - v) * amt)));
  return `rgb(${f(r)},${f(g)},${f(b)})`;
}

// ---------------------------------------------------------------------------
// Arena textures
// ---------------------------------------------------------------------------

/**
 * Lay out maple strips: narrow 7.5 cm boards running along the court with staggered butt joints.
 * Calls fill(x, y, w, h, plank) for each board and seam(x, y, w, h) for each joint.
 * Deterministic, so the colour and the roughness maps line up exactly.
 */
function woodLayout(S, fill, seam) {
  const r = rng(11);
  const planks = 40; // 7.5 cm boards across a 3 m tile
  const pw = S / planks;
  for (let i = 0; i < planks; i++) {
    let y = -r() * S;
    while (y < S) {
      const len = S * (0.28 + r() * 0.55);
      fill(i * pw, y, pw, len, { tone: r(), warm: r(), grain: r(), knot: r() });
      seam(i * pw, y + len - 1, pw, 1.4);
      y += len;
    }
    seam(i * pw, 0, 1, S);
  }
  return { pw };
}

/** Lacquered maple court boards, colour map. One tile = 3 m x 3 m (repeat 3 x 6 over the court). */
export function woodTexture(size = 1024) {
  const S = size;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  const k = S / 512;
  const r = rng(12);
  g.fillStyle = '#d9a873';
  g.fillRect(0, 0, S, S);
  woodLayout(S, (x, y, w, h, p) => {
    // pale honey maple; boards differ a little in tone, a few run warmer
    const hue = 30 + p.warm * 6;
    const sat = 46 + p.warm * 16;
    const lig = 60 + p.tone * 11;
    g.fillStyle = `hsl(${hue},${sat}%,${lig}%)`;
    g.fillRect(x, y, w, h);
    // soft lengthwise colour drift along the board
    const gr = g.createLinearGradient(0, y, 0, y + h);
    gr.addColorStop(0, `hsla(${hue - 3},${sat}%,${lig - 6}%,${0.12 + p.grain * 0.12})`);
    gr.addColorStop(0.5, 'rgba(0,0,0,0)');
    gr.addColorStop(1, `hsla(${hue + 2},${sat}%,${lig + 5}%,${0.1 + p.tone * 0.1})`);
    g.fillStyle = gr;
    g.fillRect(x, y, w, h);
    // fine straight grain
    const lines = 5 + Math.floor(p.grain * 5);
    for (let j = 0; j < lines; j++) {
      g.strokeStyle = `hsla(${hue - 6},${sat + 6}%,${lig - 14 - r() * 10}%,${0.08 + r() * 0.14})`;
      g.lineWidth = (0.5 + r() * 0.9) * k;
      const gx = x + 1.5 * k + r() * (w - 3 * k);
      const amp = (0.3 + r() * 1.1) * k;
      g.beginPath();
      g.moveTo(gx, y);
      for (let s = 1; s <= 10; s++) g.lineTo(gx + Math.sin(s * 0.7 + j * 1.9) * amp, y + (h * s) / 10);
      g.stroke();
    }
    // the odd small mineral streak / pin knot
    if (p.knot > 0.86) {
      const ky = y + h * (0.2 + r() * 0.6);
      g.fillStyle = `hsla(${hue - 8},${sat}%,${lig - 22}%,0.35)`;
      g.beginPath();
      g.ellipse(x + w / 2, ky, w * 0.18, 3.5 * k, 0, 0, Math.PI * 2);
      g.fill();
    }
  }, (x, y, w, h) => {
    g.fillStyle = 'rgba(95,55,22,0.42)';
    g.fillRect(x, y, w, h);
  });
  // very faint large-scale blotching so the 3 m repeat does not show
  for (let i = 0; i < 26; i++) {
    const x = r() * S, y = r() * S, rad = (60 + r() * 120) * k;
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, r() < 0.5 ? 'rgba(120,70,30,0.05)' : 'rgba(255,235,205,0.05)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  return toTexture(c, { repeat: [3, 6] });
}

/**
 * Roughness for the lacquered boards (green channel, as three.js reads it):
 * glossy boards with slightly different sheen, duller seams and faint scuffs.
 */
export function woodRoughnessTexture(size = 512) {
  const S = size;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  const r = rng(13);
  const k = S / 512;
  woodLayout(S, (x, y, w, h, p) => {
    const v = Math.round(255 * (0.62 + p.tone * 0.16));
    g.fillStyle = `rgb(${v},${v},${v})`;
    g.fillRect(x, y, w, h);
  }, (x, y, w, h) => {
    g.fillStyle = 'rgb(255,255,255)';
    g.fillRect(x, y, w, h);
  });
  // scuffs: short pale arcs where shoes slide
  g.lineCap = 'round';
  for (let i = 0; i < 90; i++) {
    const x = r() * S, y = r() * S, rad = (6 + r() * 26) * k;
    g.strokeStyle = `rgba(255,255,255,${0.12 + r() * 0.18})`;
    g.lineWidth = (1 + r() * 2.5) * k;
    g.beginPath();
    const a = r() * Math.PI * 2;
    g.arc(x, y, rad, a, a + 0.5 + r() * 1.2);
    g.stroke();
  }
  return toTexture(c, { srgb: false, repeat: [3, 6] });
}

/** Deep teal free zone (18 m x 28 m) with SPIKELINE painted behind both end lines. */
export function freeZoneTexture() {
  const W = 576; // 32 px per metre
  const H = 896;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, W, 0);
  grad.addColorStop(0, '#0b3f57');
  grad.addColorStop(0.5, '#0f5672');
  grad.addColorStop(1, '#0b3f57');
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);
  // fine sports-vinyl grain
  const r = rng(5);
  for (let i = 0; i < 9000; i++) {
    g.fillStyle = r() < 0.5 ? `rgba(255,255,255,${0.015 + r() * 0.025})` : `rgba(0,0,0,${0.03 + r() * 0.04})`;
    g.fillRect(r() * W, r() * H, 1 + r() * 1.5, 1 + r() * 1.5);
  }
  // the light banks are aimed at the court: the floor falls off towards the boards
  const fall = g.createRadialGradient(W / 2, H / 2, H * 0.22, W / 2, H / 2, H * 0.62);
  fall.addColorStop(0, 'rgba(0,0,0,0)');
  fall.addColorStop(1, 'rgba(0,8,16,0.42)');
  g.fillStyle = fall;
  g.fillRect(0, 0, W, H);
  const paint = (y, flip) => {
    g.save();
    g.translate(W / 2, y);
    if (flip) g.rotate(Math.PI);
    g.font = 'italic 900 58px "Arial Black", Impact, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = 'rgba(120,220,235,0.22)';
    g.fillText('SPIKELINE', 0, 0);
    g.restore();
  };
  // canvas top = far end (z = -14), readable from the team-0 camera
  paint(H * 0.075, false);
  paint(H * 0.925, true);
  return toTexture(c);
}

export function outerFloorTexture() {
  const c = makeCanvas(256, 256);
  const g = c.getContext('2d');
  g.fillStyle = '#16202c';
  g.fillRect(0, 0, 256, 256);
  g.strokeStyle = 'rgba(255,255,255,0.035)';
  g.lineWidth = 2;
  for (let i = 0; i <= 256; i += 64) {
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.stroke();
    g.beginPath(); g.moveTo(0, i); g.lineTo(256, i); g.stroke();
  }
  return toTexture(c, { repeat: [16, 16] });
}

/** Net mesh: 10 cm squares. One tile = 1 m x 1 m. */
export function netTexture() {
  const S = 128;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  g.clearRect(0, 0, S, S);
  g.strokeStyle = 'rgba(20,20,24,0.95)';
  g.lineWidth = 2.2;
  const n = 10;
  for (let i = 0; i <= n; i++) {
    const p = (i * S) / n;
    g.beginPath(); g.moveTo(p, 0); g.lineTo(p, S); g.stroke();
    g.beginPath(); g.moveTo(0, p); g.lineTo(S, p); g.stroke();
  }
  return toTexture(c, { repeat: [9.5, 0.94] });
}

/** Red / white stripes for the antennas (tile = 2 stripes). */
export function stripeTexture(a = '#e01e2b', b = '#ffffff') {
  const c = makeCanvas(4, 16);
  const g = c.getContext('2d');
  g.fillStyle = a; g.fillRect(0, 0, 4, 8);
  g.fillStyle = b; g.fillRect(0, 8, 4, 8);
  return toTexture(c, { repeat: [1, 9], nearest: true });
}

/** Big SPIKELINE wall banner. */
export function bannerTexture() {
  const W = 1024;
  const H = 256;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  const bg = g.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#071a2e');
  bg.addColorStop(0.5, '#0d3b5e');
  bg.addColorStop(1, '#071a2e');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  // diagonal speed stripes
  g.save();
  g.globalAlpha = 0.18;
  g.fillStyle = '#ffb703';
  for (let i = -2; i < 14; i++) {
    g.beginPath();
    g.moveTo(i * 90, H);
    g.lineTo(i * 90 + 40, H);
    g.lineTo(i * 90 + 140, 0);
    g.lineTo(i * 90 + 100, 0);
    g.fill();
  }
  g.restore();
  // borders
  g.fillStyle = '#ffb703';
  g.fillRect(0, 0, W, 10);
  g.fillRect(0, H - 10, W, 10);
  // ball emblem
  const bx = 150;
  const by = H / 2;
  g.beginPath(); g.arc(bx, by, 78, 0, Math.PI * 2);
  g.fillStyle = '#f7f3e8'; g.fill();
  g.save();
  g.beginPath(); g.arc(bx, by, 78, 0, Math.PI * 2); g.clip();
  g.fillStyle = '#f4c430';
  g.beginPath(); g.ellipse(bx - 30, by - 40, 90, 40, -0.6, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#1d3f8f';
  g.beginPath(); g.ellipse(bx + 35, by + 40, 90, 38, -0.6, 0, Math.PI * 2); g.fill();
  g.restore();
  g.beginPath(); g.arc(bx, by, 78, 0, Math.PI * 2);
  g.lineWidth = 6; g.strokeStyle = '#0a0f1a'; g.stroke();
  // wordmark
  g.font = 'italic 900 132px "Arial Black", Impact, sans-serif';
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.lineJoin = 'round';
  g.lineWidth = 14;
  g.strokeStyle = '#0a0f1a';
  g.strokeText('SPIKELINE', 262, H / 2 - 6);
  const tg = g.createLinearGradient(0, 40, 0, 200);
  tg.addColorStop(0, '#ffffff');
  tg.addColorStop(1, '#bfe9ff');
  g.fillStyle = tg;
  g.fillText('SPIKELINE', 262, H / 2 - 6);
  g.font = 'bold 30px Arial, sans-serif';
  g.fillStyle = '#ffb703';
  g.fillText('V O L L E Y B A L L   A R E N A', 270, H - 34);
  return toTexture(c);
}

/** Scrolling-style LED advertising boards (all text original). */
export function adBoardTexture() {
  const W = 2048;
  const H = 64;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  const segs = [
    { t: 'SPIKELINE', bg: '#0a2540', fg: '#ffffff' },
    { t: 'SERVE  •  SET  •  SPIKE', bg: '#ffb703', fg: '#0a2540' },
    { t: 'DIG DEEP', bg: '#e63946', fg: '#ffffff' },
    { t: 'SPIKELINE', bg: '#06d6a0', fg: '#0a2540' },
    { t: 'BLOCK PARTY', bg: '#3a0ca3', fg: '#ffd60a' },
    { t: 'SIDE OUT', bg: '#0a2540', fg: '#4cc9f0' },
  ];
  const sw = W / segs.length;
  segs.forEach((s, i) => {
    g.fillStyle = s.bg;
    g.fillRect(i * sw, 0, sw, H);
    g.fillStyle = s.fg;
    g.font = 'italic 900 38px "Arial Black", Impact, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(s.t, i * sw + sw / 2, H / 2 + 2);
  });
  // LED dot screen
  g.fillStyle = 'rgba(0,0,0,0.18)';
  for (let y = 0; y < H; y += 4) g.fillRect(0, y, W, 1);
  return toTexture(c);
}

export function wallTexture() {
  const W = 256;
  const H = 256;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#0a1220');
  grad.addColorStop(1, '#14233a');
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);
  g.fillStyle = 'rgba(255,255,255,0.04)';
  for (let x = 0; x < W; x += 64) g.fillRect(x, 0, 3, H);
  g.fillStyle = 'rgba(76,201,240,0.10)';
  g.fillRect(0, H * 0.78, W, 6);
  return toTexture(c, { repeat: [12, 1] });
}

/** Soft round blob: shadows, glows, dust. */
export function radialTexture(color = '0,0,0', inner = 1, mid = 0.45) {
  const S = 128;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grad.addColorStop(0, `rgba(${color},${inner})`);
  grad.addColorStop(0.45, `rgba(${color},${mid})`);
  grad.addColorStop(1, `rgba(${color},0)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  return toTexture(c, { srgb: false });
}

// ---------------------------------------------------------------------------
// Ball: three-colour curved panels (yellow / deep blue / white), equirectangular
// ---------------------------------------------------------------------------

export function ballTexture() {
  const W = 512;
  const H = 256;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  const img = g.createImageData(W, H);
  const d = img.data;
  const yellow = [244, 196, 48];
  const blue = [29, 63, 143];
  const white = [246, 244, 236];
  const seam = [40, 40, 52];
  // per cube face (dominant axis + sign): colours of its three strips
  const faces = [
    [yellow, white, blue],
    [blue, white, yellow],
    [white, yellow, blue],
    [blue, yellow, white],
    [yellow, blue, white],
    [white, blue, yellow],
  ];
  for (let py = 0; py < H; py++) {
    // SphereGeometry: v = 1 at the top (+y); canvas row 0 is the top
    const phi = (py + 0.5) / H * Math.PI; // 0 at north pole
    for (let px = 0; px < W; px++) {
      const theta = (px + 0.5) / W * Math.PI * 2;
      // match SphereGeometry: x = -cos(theta) sin(phi), y = cos(phi), z = sin(theta) sin(phi)
      const p = [-Math.cos(theta) * Math.sin(phi), Math.cos(phi), Math.sin(theta) * Math.sin(phi)];
      const ax = [Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2])];
      let a = 0;
      if (ax[1] > ax[a]) a = 1;
      if (ax[2] > ax[a]) a = 2;
      const sign = p[a] >= 0 ? 0 : 1;
      // volleyball-like: strips alternate direction on neighbouring faces
      const b = (a + 1 + sign) % 3;
      const cAx = 3 - a - b;
      const pa = ax[a];
      let t = p[b] / pa; // -1..1 across the face
      const s = p[cAx] / pa;
      t += 0.22 * Math.sin(s * 2.2); // curve the panels
      const strip = t < -0.36 ? 0 : t < 0.36 ? 1 : 2;
      let col = faces[a * 2 + sign][strip];
      // seams: near strip borders or near face borders
      const edgeStrip = Math.min(Math.abs(t + 0.36), Math.abs(t - 0.36));
      const edgeFace = 1 - Math.max(Math.abs(p[b] / pa), Math.abs(s));
      if (edgeStrip < 0.025 || edgeFace < 0.018) col = seam;
      const shadeF = 0.93 + 0.07 * Math.cos(t * 3);
      const o = (py * W + px) * 4;
      d[o] = col[0] * shadeF;
      d[o + 1] = col[1] * shadeF;
      d[o + 2] = col[2] * shadeF;
      d[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return toTexture(c);
}

// ---------------------------------------------------------------------------
// Jerseys
// ---------------------------------------------------------------------------
// The torso is a cylinder built with thetaStart = PI/2, so on this canvas:
//   u = 0     right side seam          u = 0.25  FRONT centre (x = 128)
//   u = 0.5   left side (x = 256)      u = 0.75  BACK centre  (x = 384)
// Canvas top = shoulders, bottom = hem.

export const JW = 512;
export const JH = 256;
const FRONT = 128;
const BACK = 384;

function surname(name) {
  if (!name) return '';
  const parts = String(name).trim().split(/[\s.]+/).filter(Boolean);
  return (parts[parts.length - 1] || '').toUpperCase().slice(0, 12);
}

function drawStyle(g, style, prim, sec, acc) {
  g.fillStyle = prim;
  g.fillRect(0, 0, JW, JH);
  g.fillStyle = sec;
  switch (style) {
    case 'stripes': {
      for (let x = 12; x < JW; x += 56) g.fillRect(x, 0, 22, JH);
      break;
    }
    case 'sash': {
      for (const [cx, dir] of [[FRONT, -1], [BACK, 1]]) {
        g.save();
        g.translate(cx, JH / 2);
        g.rotate(dir * 0.7);
        g.fillRect(-260, -26, 520, 52);
        g.fillStyle = acc;
        g.fillRect(-260, -32, 520, 6);
        g.fillRect(-260, 26, 520, 6);
        g.restore();
        g.fillStyle = sec;
      }
      break;
    }
    case 'split': {
      // the player's right half of the body: back centre -> right side -> front centre
      g.fillRect(BACK, 0, JW - BACK, JH);
      g.fillRect(0, 0, FRONT, JH);
      g.fillStyle = acc;
      g.fillRect(FRONT - 3, 0, 6, JH);
      g.fillRect(BACK - 3, 0, 6, JH);
      break;
    }
    case 'chevron': {
      for (const cx of [FRONT, BACK]) {
        g.beginPath();
        g.moveTo(cx - 140, 30);
        g.lineTo(cx, 140);
        g.lineTo(cx + 140, 30);
        g.lineTo(cx + 140, 75);
        g.lineTo(cx, 185);
        g.lineTo(cx - 140, 75);
        g.closePath();
        g.fill();
      }
      g.strokeStyle = acc;
      g.lineWidth = 5;
      for (const cx of [FRONT, BACK]) {
        g.beginPath();
        g.moveTo(cx - 140, 82); g.lineTo(cx, 192); g.lineTo(cx + 140, 82);
        g.stroke();
      }
      break;
    }
    case 'hoops': {
      g.fillRect(0, 62, JW, 40);
      g.fillRect(0, 150, JW, 40);
      g.fillStyle = acc;
      g.fillRect(0, 104, JW, 6);
      g.fillRect(0, 192, JW, 6);
      break;
    }
    case 'side': {
      g.fillRect(0, 0, 46, JH);
      g.fillRect(JW - 46, 0, 46, JH);
      g.fillRect(256 - 46, 0, 92, JH);
      g.fillStyle = acc;
      g.fillRect(46, 0, 7, JH);
      g.fillRect(JW - 53, 0, 7, JH);
      g.fillRect(256 - 53, 0, 7, JH);
      g.fillRect(256 + 46, 0, 7, JH);
      break;
    }
    default: { // solid: thin piping on the sides
      g.fillRect(0, 0, 10, JH);
      g.fillRect(JW - 10, 0, 10, JH);
      g.fillRect(251, 0, 10, JH);
      break;
    }
  }
}

/**
 * Jersey texture for one player.
 * @param {object} team   team definition (INTERFACE.md)
 * @param {object|null} player  roster entry (num, name); null = no numbers (referee)
 * @param {boolean} libero
 */
export function jerseyTexture(team, player, libero) {
  const c = makeCanvas(JW, JH);
  const g = c.getContext('2d');
  const col = (team && team.colors) || {};
  const prim = libero ? (team.liberoColor || '#ffd60a') : (col.primary || '#1d3557');
  const sec = libero ? (col.primary || '#1d3557') : (col.secondary || '#ffffff');
  const acc = col.accent || sec;
  const style = libero ? 'solid' : (team && team.style) || 'solid';
  drawStyle(g, style, prim, sec, acc);

  // collar + hem
  g.fillStyle = libero ? sec : acc;
  g.fillRect(0, 0, JW, 12);
  g.beginPath();
  g.moveTo(FRONT - 34, 10); g.lineTo(FRONT, 44); g.lineTo(FRONT + 34, 10); g.closePath();
  g.fill();
  g.fillStyle = shade(prim, -0.35);
  g.fillRect(0, JH - 9, JW, 9);

  // soft shading so the cylinder reads as a body
  const sh = g.createLinearGradient(0, 0, JW, 0);
  const stops = [[0, 0.16], [0.25, 0], [0.5, 0.16], [0.75, 0], [1, 0.16]];
  for (const [p, a] of stops) sh.addColorStop(p, `rgba(0,0,0,${a})`);
  g.fillStyle = sh;
  g.fillRect(0, 0, JW, JH);

  if (player && player.num !== undefined && player.num !== null) {
    const num = String(player.num);
    let numCol = libero ? readable(prim, col.number) : (col.number || '#ffffff');
    // keep numbers legible on busy styles
    numCol = readable(prim, numCol);
    const outline = readable(numCol, libero ? sec : (col.secondary || '#000000'));
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    // back: surname + big number
    const sn = surname(player.name);
    if (sn) {
      g.font = 'bold 24px Arial, sans-serif';
      g.lineWidth = 5;
      g.strokeStyle = outline;
      g.strokeText(sn, BACK, 44);
      g.fillStyle = numCol;
      g.fillText(sn, BACK, 44);
    }
    g.font = '900 118px "Arial Black", Impact, Arial, sans-serif';
    g.lineWidth = 10;
    g.strokeStyle = outline;
    g.strokeText(num, BACK, 140);
    g.fillStyle = numCol;
    g.fillText(num, BACK, 140);
    // front: team abbreviation + smaller number
    const ab = (team && team.abbr) || '';
    if (ab) {
      g.font = 'italic 900 22px "Arial Black", Arial, sans-serif';
      g.lineWidth = 4;
      g.strokeText(ab, FRONT, 62);
      g.fillText(ab, FRONT, 62);
    }
    g.font = '900 72px "Arial Black", Impact, Arial, sans-serif';
    g.lineWidth = 8;
    g.strokeText(num, FRONT, 128);
    g.fillText(num, FRONT, 128);
  }
  const tex = toTexture(c);
  tex.anisotropy = 4;
  return tex;
}
