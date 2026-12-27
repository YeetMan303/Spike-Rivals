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
// Arena textures: "Sunset Arcade" (STYLE.md). Flat palette paint, the slanted
// coral / yellow "spike line" band with ink edges, rounded heavy lettering.
// No wood grain, no gloss: the 3D world is cel shaded.
// ---------------------------------------------------------------------------

export const PAL = {
  ink: '#1B1033', indigo: '#2A1B5C', indigoHi: '#3B2A7A', coral: '#FF5A4E', sun: '#FFD23F',
  teal: '#19C3B1', cream: '#FFF4E0', court: '#F2A65A', courtOut: '#E07B39', sand: '#F6D49A',
};
/** The motif angle: 20 degrees (bands rise at 20 deg, their ends are cut at 20 deg). */
export const SPIKE_ANGLE = (20 * Math.PI) / 180;
const SLANT = Math.tan(SPIKE_ANGLE);

/** Rounded heavy display font (the UI's bundled Baloo 2 once it is loaded), with fallbacks. */
export const DISPLAY_FONT = "'Baloo 2', 'Arial Rounded MT Bold', 'Arial Black', 'Trebuchet MS', sans-serif";
const font = (px) => `800 ${px}px ${DISPLAY_FONT}`;

/** The game's own word for wordmarks: the boot screen's GAME_NAME without "Volleyball". */
export function brandWord() {
  const n = String((globalThis.__slBoot && globalThis.__slBoot.name) || 'Spikeline Volleyball').trim();
  const w = n.toUpperCase().split(/\s+/).filter(Boolean);
  if (w.length > 1 && w[w.length - 1] === 'VOLLEYBALL') w.pop();
  return w.join(' ') || 'SPIKELINE';
}

let rampTex = null;
/** Shared 3-step toon ramp (shadow / half / lit) for MeshToonMaterial.gradientMap. */
export function toonRamp() {
  if (rampTex) return rampTex;
  const d = new Uint8Array([0, 0, 0, 255, 118, 118, 118, 255, 255, 255, 255, 255]);
  rampTex = new THREE.DataTexture(d, 3, 1, THREE.RGBAFormat);
  rampTex.minFilter = THREE.NearestFilter;
  rampTex.magFilter = THREE.NearestFilter;
  rampTex.generateMipmaps = false;
  rampTex.needsUpdate = true;
  rampTex.dispose = () => {}; // shared by every venue material: never freed by one of them
  return rampTex;
}

// Redraw canvas textures once the display font has loaded (textures are usually built first).
function liveTexture(canvas, draw, opts) {
  draw();
  const tex = toTexture(canvas, opts);
  try {
    const fonts = typeof document !== 'undefined' && document.fonts;
    if (fonts && fonts.load) {
      fonts.load(font(40)).then((list) => {
        if (list && list.length) { draw(); tex.needsUpdate = true; }
      }).catch(() => {});
    }
  } catch (e) { /* no font loading API */ }
  return tex;
}

/**
 * The spike line: a band (coral over sun yellow, ink edges) of length len and thickness th, centred
 * at (cx, cy), rotated by rot (canvas radians; -SPIKE_ANGLE rises to the right), ends cut at 20 deg.
 */
export function spikeBand(g, cx, cy, len, th, rot = -SPIKE_ANGLE, o = {}) {
  const edge = o.edge ?? Math.max(1.5, th * 0.12);
  const sk = th * SLANT;
  g.save();
  g.translate(cx, cy);
  g.rotate(rot);
  const poly = (y0, y1, col) => {
    // parallelogram between y0 and y1 (y grows down), ends leaning like skewX(-20deg)
    const x0 = -len / 2, x1 = len / 2;
    const s0 = (y0 - th / 2) * SLANT, s1 = (y1 - th / 2) * SLANT;
    g.beginPath();
    g.moveTo(x0 - s0, y0); g.lineTo(x1 - s0, y0); g.lineTo(x1 - s1, y1); g.lineTo(x0 - s1, y1);
    g.closePath();
    g.fillStyle = col;
    g.fill();
  };
  if (o.shadow) { // solid offset ink shadow (sticker look)
    g.save(); g.translate(o.shadow, o.shadow); poly(-th / 2, th / 2, PAL.ink); g.restore();
  }
  poly(-th / 2, th / 2, PAL.ink);
  poly(-th / 2 + edge, 0, o.top || PAL.coral);
  poly(0, th / 2 - edge, o.bottom || PAL.sun);
  g.restore();
  return sk;
}

/** Sticker lettering: cream (or fill) text, thick ink outline and a solid offset ink shadow. */
function stickerText(g, text, x, y, px, o = {}) {
  g.save();
  g.font = font(px);
  g.textAlign = o.align || 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  if (o.rot) { g.translate(x, y); g.rotate(o.rot); x = 0; y = 0; }
  const sh = o.shadow ?? px * 0.07;
  g.lineWidth = o.line ?? px * 0.16;
  g.strokeStyle = PAL.ink;
  g.fillStyle = PAL.ink;
  if (sh) { g.strokeText(text, x + sh, y + sh); g.fillText(text, x + sh, y + sh); }
  g.strokeText(text, x, y);
  g.fillStyle = o.fill || PAL.cream;
  g.fillText(text, x, y);
  g.restore();
}

/** Three-panel ball emblem (cream / coral / yellow) with an ink ring. */
function ballEmblem(g, x, y, r) {
  g.save();
  g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fillStyle = PAL.cream; g.fill();
  g.save();
  g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.clip();
  g.fillStyle = PAL.coral;
  g.beginPath(); g.ellipse(x - r * 0.45, y - r * 0.55, r * 1.1, r * 0.5, -0.6, 0, Math.PI * 2); g.fill();
  g.fillStyle = PAL.sun;
  g.beginPath(); g.ellipse(x + r * 0.5, y + r * 0.5, r * 1.1, r * 0.48, -0.6, 0, Math.PI * 2); g.fill();
  g.restore();
  g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2);
  g.lineWidth = Math.max(2, r * 0.14); g.strokeStyle = PAL.ink; g.stroke();
  g.restore();
}

/**
 * Court paint (9 m x 18 m, canvas top = far end z = -9): flat sand-orange, the front zones a
 * shade deeper (zone shading for depth, done by the court's second material) and faint
 * lighter bands every 1.5 m in the back zones (depth cue without extra lines).
 * (Kept under the old name: the court used to be maple.)
 */
export function woodTexture(size = 1024) {
  const H = Math.max(256, Math.min(2048, size));
  const W = H / 2;
  const ppm = H / 18;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  const draw = () => {
    g.fillStyle = PAL.court;
    g.fillRect(0, 0, W, H);
    // back-zone depth bands: a faint lighter stripe every 1.5 m (reads distance without lines)
    g.fillStyle = 'rgba(255,244,224,0.13)';
    for (let m = 0; m < 6; m += 1.5) {
      for (const s of [-1, 1]) {
        const z = 3 + m + 0.75; // band centre (m from the net)
        const y = H / 2 + s * z * ppm;
        g.fillRect(0, y - 0.375 * ppm, W, 0.75 * ppm);
      }
    }
  };
  return liveTexture(c, draw);
}

/**
 * Free zone (18 m x 28 m, canvas top = far end): deeper orange, a big spike band slashing across
 * each end zone (it passes "under" the court) and the wordmark on it, readable from each camera.
 */
export function freeZoneTexture() {
  const W = 648; // 36 px per metre
  const H = 1008;
  const ppm = W / 18;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  const draw = () => {
    g.fillStyle = PAL.courtOut;
    g.fillRect(0, 0, W, H);
    // outer frame: an ink line with a cream pinstripe, 0.5 m inside the edge
    g.strokeStyle = PAL.ink; g.lineWidth = 0.14 * ppm;
    g.strokeRect(0.5 * ppm, 0.5 * ppm, W - ppm, H - ppm);
    g.strokeStyle = 'rgba(255,244,224,0.55)'; g.lineWidth = 0.05 * ppm;
    g.strokeRect(0.72 * ppm, 0.72 * ppm, W - 1.44 * ppm, H - 1.44 * ppm);
    // end zones span 9..14 m from the centre: canvas y 0..5 m (far) and 23..28 m (near)
    endMark(g, W / 2, 2.6 * ppm, ppm, false, 22);
    endMark(g, W / 2, H - 2.6 * ppm, ppm, true, 22);
  };
  return liveTexture(c, draw);
}

/** The end-zone mark: a long spike band with the wordmark sticker on it (flip: readable from the far end). */
export function endMark(g, cx, cy, ppm, flip, bandLen = 22) {
  const word = brandWord();
  g.save();
  g.translate(cx, cy);
  if (flip) g.rotate(Math.PI);
  spikeBand(g, 0, 0.35 * ppm, bandLen * ppm, 1.25 * ppm, -SPIKE_ANGLE, { shadow: 0.18 * ppm });
  const px = Math.min(1.9 * ppm, (11 * ppm) / Math.max(5, word.length * 0.62));
  stickerText(g, word, 0, -0.2 * ppm, px, { rot: -0.1 });
  g.restore();
}

/** Beach decal (18 m x 7 m, transparent): the end-zone mark painted on the sand. */
export function endDecalTexture() {
  const W = 1024, H = 400;
  const ppm = W / 18;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  const draw = () => {
    g.clearRect(0, 0, W, H);
    endMark(g, W / 2, H / 2, ppm, false, 14);
  };
  return liveTexture(c, draw);
}
/** Arena floor outside the free zone: night indigo with faint slanted hatching. */
export function outerFloorTexture() {
  const S = 128;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  g.fillStyle = PAL.indigo;
  g.fillRect(0, 0, S, S);
  g.fillStyle = 'rgba(27,16,51,0.55)';
  for (let i = -1; i < 3; i++) {
    g.beginPath();
    g.moveTo(i * 64, S); g.lineTo(i * 64 + 22, S); g.lineTo(i * 64 + 22 + S * SLANT, 0); g.lineTo(i * 64 + S * SLANT, 0);
    g.closePath(); g.fill();
  }
  return toTexture(c, { repeat: [12, 16] });
}

/** Net mesh: 10 cm ink squares with a cream highlight (reads on orange and on indigo). One tile = 1 m. */
export function netTexture() {
  const S = 128;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d');
  g.clearRect(0, 0, S, S);
  const n = 10;
  const grid = (col, w, off) => {
    g.strokeStyle = col; g.lineWidth = w;
    for (let i = 0; i <= n; i++) {
      const p = (i * S) / n + off;
      g.beginPath(); g.moveTo(p, 0); g.lineTo(p, S); g.stroke();
      g.beginPath(); g.moveTo(0, p); g.lineTo(S, p); g.stroke();
    }
  };
  grid('rgba(27,16,51,0.92)', 3.2, 0);
  grid('rgba(255,244,224,0.35)', 1, -1);
  return toTexture(c, { repeat: [9.5, 0.94] });
}

/** Antenna stripes (tile = 2 stripes): coral / cream by default. */
export function stripeTexture(a = PAL.coral, b = PAL.cream) {
  const c = makeCanvas(4, 16);
  const g = c.getContext('2d');
  g.fillStyle = a; g.fillRect(0, 0, 4, 8);
  g.fillStyle = b; g.fillRect(0, 8, 4, 8);
  return toTexture(c, { repeat: [1, 9], nearest: true });
}

/** Wall banner (4:1): indigo sticker panel, spike band, ball emblem and a word (default: the game's). */
export function bannerTexture(text) {
  const W = 1024;
  const H = 256;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  const word = text || brandWord();
  const draw = () => {
    g.fillStyle = PAL.ink;
    g.fillRect(0, 0, W, H);
    g.fillStyle = PAL.indigo;
    g.fillRect(14, 14, W - 28, H - 28);
    // band rising through the panel
    spikeBand(g, W * 0.52, H * 0.6, W * 1.25, 72, -SPIKE_ANGLE * 0.5, { shadow: 8 });
    ballEmblem(g, 132, H / 2, 74);
    const px = Math.min(150, (W - 330) / Math.max(4, word.length * 0.6));
    stickerText(g, word, 250 + (W - 290) / 2, H / 2 - 6, px, { rot: -0.035 });
    // corner chips
    g.fillStyle = PAL.teal;
    g.fillRect(W - 60, 24, 30, 10);
    g.fillRect(W - 60, H - 34, 30, 10);
  };
  return liveTexture(c, draw);
}

/** Courtside boards strip (scrolls): stickers with the game's words on palette colours.
 *  [deals] tex.userData.setBrands([{ word, main, text, mark }]) puts up to 3 brand panels in slots 1, 3, 5 (redraws this one
 *  canvas, no new texture); setBrands(null) restores the game's own words. */
export function adBoardTexture() {
  const W = 2048;
  const H = 128;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  const base = [
    { t: brandWord(), bg: PAL.indigo, fg: PAL.cream },
    { t: 'SIDE OUT', bg: PAL.sun, fg: PAL.ink },
    { t: 'DIG DEEP', bg: PAL.teal, fg: PAL.ink },
    { t: brandWord(), bg: PAL.coral, fg: PAL.cream },
    { t: 'BLOCK PARTY', bg: PAL.indigo, fg: PAL.sun },
    { t: 'SERVE · SET · SPIKE', bg: PAL.cream, fg: PAL.ink },
  ];
  let segs = base; // [deals]
  const sw = W / base.length;
  const draw = () => {
    g.fillStyle = PAL.ink;
    g.fillRect(0, 0, W, H);
    segs.forEach((s, i) => {
      const x0 = i * sw;
      // slanted panel (ends cut at 20 deg), separated by ink gaps
      g.beginPath();
      g.moveTo(x0 + 6 + H * SLANT, 10); g.lineTo(x0 + sw - 6 + H * SLANT, 10);
      g.lineTo(x0 + sw - 6, H - 10); g.lineTo(x0 + 6, H - 10);
      g.closePath();
      g.fillStyle = s.bg; g.fill();
      // little spike band chip (a brand panel shows its mark instead) [deals]
      if (s.mark) brandMark(g, s.mark, x0 + 58, H / 2, 30, s.fg, s.bg); else spikeBand(g, x0 + 58, H / 2, 46, 34, 0, { edge: 4 });
      g.save();
      g.font = font(Math.min(70, (sw - 140) / Math.max(5, s.t.length * 0.56)));
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillStyle = s.fg;
      g.fillText(s.t, x0 + sw / 2 + 34, H / 2 + 4);
      g.restore();
    });
  };
  const tex = liveTexture(c, draw);
  tex.wrapS = THREE.RepeatWrapping;
  tex.userData.setBrands = (list) => { segs = brandSegs(base, list); draw(); tex.needsUpdate = true; }; // [deals]
  return tex;
}

/** [deals] Board segments with brand panels in slots 1, 3, 5 (the game's own words stay in 0, 2, 4). */
export function brandSegs(base, list) {
  const out = base.slice();
  const L = Array.isArray(list) ? list.filter((b) => b && b.word).slice(0, 3) : [];
  L.forEach((b, i) => { out[1 + i * 2] = { t: String(b.word).toUpperCase().slice(0, 14), bg: b.main || PAL.indigo, fg: readable(b.main || PAL.indigo, b.text || PAL.cream), mark: b.mark || 'star' }; });
  return out;
}

/** [deals] A brand's little logo glyph (all invented): bolt, star, ring, wave, chevron, drop, leaf, spark. Ink-edged. */
export function brandMark(g, mark, x, y, r, col, bg) {
  g.save();
  g.translate(x, y);
  g.lineJoin = 'round'; g.lineCap = 'round';
  g.fillStyle = col; g.strokeStyle = PAL.ink; g.lineWidth = Math.max(2, r * 0.16);
  const P = (pts) => { g.beginPath(); pts.forEach(([a, b], i) => (i ? g.lineTo(a * r, b * r) : g.moveTo(a * r, b * r))); g.closePath(); g.stroke(); g.fill(); };
  if (mark === 'bolt') P([[0.25, -1], [-0.45, 0.12], [-0.02, 0.12], [-0.25, 1], [0.5, -0.18], [0.06, -0.18]]);
  else if (mark === 'star') { const pts = []; for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + k * Math.PI / 5, q = k % 2 ? 0.45 : 1; pts.push([Math.cos(a) * q, Math.sin(a) * q]); } P(pts); }
  else if (mark === 'ring') { g.beginPath(); g.arc(0, 0, r * 0.9, 0, Math.PI * 2); g.stroke(); g.fill(); g.beginPath(); g.fillStyle = bg || PAL.ink; g.arc(0, 0, r * 0.42, 0, Math.PI * 2); g.fill(); g.stroke(); }
  else if (mark === 'wave') { g.beginPath(); g.moveTo(-r, r * 0.2); g.quadraticCurveTo(-r * 0.5, -r * 0.9, 0, r * 0.05); g.quadraticCurveTo(r * 0.5, r * 0.9, r, -r * 0.3); g.lineTo(r, r * 0.55); g.quadraticCurveTo(r * 0.5, r * 1.2, 0, r * 0.55); g.quadraticCurveTo(-r * 0.5, -r * 0.2, -r, r * 0.75); g.closePath(); g.stroke(); g.fill(); }
  else if (mark === 'chevron') P([[-0.95, -0.55], [0.05, 0.05], [-0.95, 0.65], [-0.45, 0.95], [0.95, 0.05], [-0.45, -0.85]]);
  else if (mark === 'drop') { g.beginPath(); g.moveTo(0, -r); g.bezierCurveTo(r * 0.9, -0.1 * r, r * 0.8, r, 0, r); g.bezierCurveTo(-r * 0.8, r, -r * 0.9, -0.1 * r, 0, -r); g.closePath(); g.stroke(); g.fill(); }
  else if (mark === 'leaf') { g.beginPath(); g.moveTo(-r * 0.9, r * 0.8); g.bezierCurveTo(-r, -r * 0.6, r * 0.2, -r, r * 0.95, -r * 0.9); g.bezierCurveTo(r, r * 0.1, r * 0.1, r * 0.95, -r * 0.9, r * 0.8); g.closePath(); g.stroke(); g.fill(); }
  else { P([[0, -1], [0.22, -0.22], [1, 0], [0.22, 0.22], [0, 1], [-0.22, 0.22], [-1, 0], [-0.22, -0.22]]); }
  g.restore();
}

/** Arena wall: night indigo, darker towards the roof, with slanted panel seams (one tile = 8 m x 16 m). */
export function wallTexture() {
  const W = 128;
  const H = 256;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, PAL.ink);
  grad.addColorStop(0.55, '#231650');
  grad.addColorStop(1, PAL.indigo);
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);
  // slanted seams
  g.fillStyle = 'rgba(59,42,122,0.55)';
  for (const x of [20, 84]) {
    g.beginPath();
    g.moveTo(x, H); g.lineTo(x + 6, H); g.lineTo(x + 6 + H * 0.15, 0); g.lineTo(x + H * 0.15, 0);
    g.closePath(); g.fill();
  }
  // a low coral / yellow trim line (stands' top edge height)
  g.fillStyle = PAL.coral; g.fillRect(0, H * 0.86, W, 3);
  g.fillStyle = PAL.sun; g.fillRect(0, H * 0.86 + 3, W, 3);
  return toTexture(c, { repeat: [5, 1] });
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
