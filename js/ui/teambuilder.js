// Spikeline Volleyball: team builder overlay.
//
//   import { openTeamBuilder } from './ui/teambuilder.js';
//   const tb = openTeamBuilder(overlayDiv, { onClose: () => { ... } });
//   tb.close();   // remove it yourself if needed
//
// Screens: team list -> team editor -> player editor. All user text goes in via
// textContent / input.value, never as HTML. No DOM access at import time.
// Also exports drawJersey() and drawPlayerFigure() for menus elsewhere.

import {
  POSITION_NAMES, JERSEY_STYLES, JERSEY_STYLE_NAMES, HAIR_STYLES, HAIR_STYLE_NAMES,
  SLEEVES, SKIN_TONES, HAIR_COLORS, PALETTE, RATING_KEYS, RATING_LABELS, RATING_MIN, RATING_MAX,
  MAX_PLAYER_POINTS, HEIGHT_MAX, heightBounds, changeTeamDivision,
  PRESET_TEAMS, GIRLS_TEAMS, randomPlayer, randomTeam, validateTeam, loadCustomTeams, saveCustomTeam, deleteCustomTeam,
  teamOverall, playerOverall, newTeamId, cloneTeam, contrastRatio, readableOn, normalizeHex, luminance,
} from '../data/teams.js';
import { GAME_NAME } from './brand.js'; // [ui] the game's name (set in index.html)

// ---------------------------------------------------------------------------
// Drawing (canvas 2D). Coordinates are in CSS pixels of the box you pass.
// ---------------------------------------------------------------------------

/** Colours a kit actually uses, with libero swap and readable numbers. */
export function kitColors(team, libero = false) {
  const c = team.colors;
  const primary = libero ? team.liberoColor : c.primary;
  let secondary = c.secondary;
  if (libero && contrastRatio(primary, secondary) < 1.5) secondary = c.primary;
  const number = readableOn(primary, c.number, [c.secondary, c.primary, c.accent], 2);
  // Numbers always get an outline so they survive stripes and panels of their own colour.
  const outline = contrastRatio(number, c.accent) >= 1.8 ? c.accent : (luminance(number) > 0.35 ? '#111111' : '#ffffff');
  return { primary, secondary, accent: c.accent, number, outline, shorts: c.shorts };
}

// Jersey outline in a 0..1 box (front view; back is the same shape, higher collar).
function jerseyPath(ctx, x, y, w, h, back) {
  const X = (u) => x + u * w, Y = (v) => y + v * h;
  ctx.beginPath();
  ctx.moveTo(X(0.34), Y(0));
  ctx.quadraticCurveTo(X(0.5), Y(back ? 0.06 : 0.16), X(0.66), Y(0));
  ctx.lineTo(X(0.88), Y(0.06));
  ctx.lineTo(X(1.0), Y(0.30));
  ctx.lineTo(X(0.84), Y(0.37));
  ctx.lineTo(X(0.80), Y(0.31));
  ctx.lineTo(X(0.81), Y(1.0));
  ctx.lineTo(X(0.19), Y(1.0));
  ctx.lineTo(X(0.20), Y(0.31));
  ctx.lineTo(X(0.16), Y(0.37));
  ctx.lineTo(X(0.0), Y(0.30));
  ctx.lineTo(X(0.12), Y(0.06));
  ctx.closePath();
}

/**
 * Fill a box with a jersey pattern (call inside a clip).
 * mirror: flip left/right (used for back views so sashes line up).
 */
function fillPattern(ctx, style, x, y, w, h, k, mirror = false) {
  ctx.save();
  if (mirror) { ctx.translate(x * 2 + w, 0); ctx.scale(-1, 1); }
  const X = (u) => x + u * w, Y = (v) => y + v * h;
  ctx.fillStyle = k.primary;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = k.secondary;
  switch (style) {
    case 'stripes':
      for (let u = 0.1; u < 1; u += 0.2) ctx.fillRect(X(u), y, w * 0.07, h);
      break;
    case 'sash':
      ctx.beginPath();
      ctx.moveTo(X(0.05), Y(0.02)); ctx.lineTo(X(0.32), Y(0.02));
      ctx.lineTo(X(0.98), Y(0.86)); ctx.lineTo(X(0.98), Y(1.02)); ctx.lineTo(X(0.82), Y(1.02));
      ctx.closePath(); ctx.fill();
      break;
    case 'split':
      ctx.fillRect(X(0.5), y, w * 0.5, h);
      break;
    case 'chevron':
      ctx.beginPath();
      ctx.moveTo(X(0), Y(0.22)); ctx.lineTo(X(0.5), Y(0.50)); ctx.lineTo(X(1), Y(0.22));
      ctx.lineTo(X(1), Y(0.36)); ctx.lineTo(X(0.5), Y(0.64)); ctx.lineTo(X(0), Y(0.36));
      ctx.closePath(); ctx.fill();
      break;
    case 'hoops':
      for (let v = 0.28; v < 1; v += 0.24) ctx.fillRect(x, Y(v), w, h * 0.11);
      break;
    case 'side':
      ctx.fillRect(X(0.19), y, w * 0.11, h);
      ctx.fillRect(X(0.70), y, w * 0.11, h);
      ctx.fillRect(x, y, w * 0.2, h * 0.4);       // sleeves
      ctx.fillRect(X(0.8), y, w * 0.2, h * 0.4);
      break;
    case 'solid':
    default:
      ctx.fillRect(x, y, w, h * 0.07); // shoulder yoke
      break;
  }
  ctx.restore();
}

function drawNumber(ctx, text, cx, cy, size, k, maxW) {
  ctx.save();
  ctx.font = `italic 900 ${size}px system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (k.outline) {
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(1.5, size * 0.1);
    ctx.strokeStyle = k.outline;
    if (maxW) ctx.strokeText(text, cx, cy, maxW); else ctx.strokeText(text, cx, cy);
  }
  ctx.fillStyle = k.number;
  if (maxW) ctx.fillText(text, cx, cy, maxW); else ctx.fillText(text, cx, cy);
  ctx.restore();
}

/**
 * Draw a jersey (and optionally shorts) into the box x,y,w,h.
 * opts: { back, number, name, libero, shorts (default true), style (override), abbr (default team.abbr) }
 */
export function drawJersey(ctx, team, opts = {}) {
  const { x = 0, y = 0, w = 100, h = 100, back = false, libero = false } = opts;
  const showShorts = opts.shorts !== false;
  const style = opts.style || team.style;
  const k = kitColors(team, libero);
  // Keep a jersey-ish aspect inside the box.
  const shirtH = showShorts ? h * 0.74 : h;
  const jw = Math.min(w, shirtH * 1.05);
  const jx = x + (w - jw) / 2;

  if (showShorts) {
    const sy = y + shirtH - 2, sh = h - shirtH + 2;
    const sx = jx + jw * 0.2, sw = jw * 0.6;
    ctx.fillStyle = k.shorts;
    ctx.beginPath();
    ctx.moveTo(sx, sy); ctx.lineTo(sx + sw, sy); ctx.lineTo(sx + sw + jw * 0.02, sy + sh);
    ctx.lineTo(sx + sw * 0.54, sy + sh); ctx.lineTo(sx + sw * 0.5, sy + sh * 0.45);
    ctx.lineTo(sx + sw * 0.46, sy + sh); ctx.lineTo(sx - jw * 0.02, sy + sh); ctx.closePath();
    ctx.fill();
    const stripe = contrastRatio(k.shorts, k.secondary) > 1.4 ? k.secondary : k.accent;
    ctx.fillStyle = stripe;
    ctx.fillRect(sx, sy, sw * 0.07, sh * 0.95);
    ctx.fillRect(sx + sw * 0.93, sy, sw * 0.07, sh * 0.95);
  }

  ctx.save();
  jerseyPath(ctx, jx, y, jw, shirtH, back);
  ctx.clip();
  fillPattern(ctx, style, jx, y, jw, shirtH, k, back);
  // Trim: sleeve cuffs and hem in the accent colour.
  ctx.fillStyle = k.accent;
  ctx.fillRect(jx, y + shirtH * 0.97, jw, shirtH * 0.03);
  ctx.restore();

  // Collar and cuffs (accent), then a soft outline.
  ctx.save();
  const X = (u) => jx + u * jw, Y = (v) => y + v * shirtH;
  ctx.strokeStyle = k.accent;
  ctx.lineWidth = Math.max(1.5, jw * 0.035);
  ctx.beginPath();
  ctx.moveTo(X(0.34), Y(0.0)); ctx.quadraticCurveTo(X(0.5), Y(back ? 0.06 : 0.16), X(0.66), Y(0));
  ctx.moveTo(X(1.0), Y(0.30)); ctx.lineTo(X(0.84), Y(0.37));
  ctx.moveTo(X(0.0), Y(0.30)); ctx.lineTo(X(0.16), Y(0.37));
  ctx.stroke();
  jerseyPath(ctx, jx, y, jw, shirtH, back);
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();

  if (opts.number != null) {
    const num = String(opts.number);
    if (back) {
      if (opts.name) {
        const surname = String(opts.name).replace(/^.*\.\s*/, '').toUpperCase();
        drawNumber(ctx, surname, X(0.5), Y(0.2), Math.max(7, shirtH * 0.1), k, jw * 0.56);
      }
      drawNumber(ctx, num, X(0.5), Y(0.57), shirtH * 0.46, k);
    } else {
      const abbr = opts.abbr != null ? opts.abbr : team.abbr;
      if (abbr) {
        drawNumber(ctx, abbr, X(0.5), Y(0.3), Math.max(7, shirtH * 0.11), k, jw * 0.5);
      }
      drawNumber(ctx, num, X(0.5), Y(0.58), shirtH * 0.32, k);
    }
  }
}

/**
 * Front-view full-body figure of a player in team kit, scaled by height.
 * opts: { x, y, w, h, libero (default player.pos === 'L') }
 */
export function drawPlayerFigure(ctx, team, player, opts = {}) {
  const { x = 0, y = 0, w = 100, h = 160 } = opts;
  const libero = opts.libero != null ? opts.libero : player.pos === 'L';
  const k = kitColors(team, libero);
  const look = player.look;
  const skin = SKIN_TONES[look.skin] || SKIN_TONES[2];
  const H = Math.min(h * 0.96 * (look.height / HEIGHT_MAX), w * 2.6);
  const top = y + h - H - 1;
  const cx = x + w / 2;
  const Yh = (v) => top + v * H;
  const r = H * 0.065;            // head radius
  const hx = cx, hy = Yh(0.075);  // head centre
  const shoulderW = H * 0.27, waistW = H * 0.2, armW = H * 0.055;
  const dark = 'rgba(0,0,0,0.28)';

  // Hair that sits behind the body.
  ctx.fillStyle = look.hairColor;
  if (look.hair === 'long') {
    roundRect(ctx, hx - r * 1.12, hy - r * 0.4, r * 2.24, r * 2.7, r * 0.6); ctx.fill();
  } else if (look.hair === 'braids') {
    for (let i = -2; i <= 2; i++) {
      if (i === 0) continue;
      ctx.fillRect(hx + i * r * 0.48 - r * 0.12, hy - r * 0.2, r * 0.24, r * 2.4);
    }
  } else if (look.hair === 'pony') {
    ctx.beginPath(); ctx.ellipse(hx + r * 1.0, hy + r * 0.9, r * 0.32, r * 0.95, -0.3, 0, Math.PI * 2); ctx.fill();
  }

  // Legs, kneepads, shoes.
  const legTop = Yh(0.55), legW = H * 0.07;
  for (const s of [-1, 1]) {
    const lx = cx + s * H * 0.055 - legW / 2;
    ctx.fillStyle = skin;
    ctx.fillRect(lx, legTop, legW, Yh(0.965) - legTop);
    ctx.fillStyle = look.kneepads;
    roundRect(ctx, lx - 1, Yh(0.70), legW + 2, H * 0.07, 3); ctx.fill();
    ctx.fillStyle = '#f4f4f4';
    roundRect(ctx, lx - H * 0.012 + (s > 0 ? H * 0.01 : -H * 0.01), Yh(0.955), legW + H * 0.024, H * 0.045, 3); ctx.fill();
    ctx.fillStyle = k.secondary;
    ctx.fillRect(lx, Yh(0.975), legW, H * 0.01);
  }

  // Shorts.
  ctx.fillStyle = k.shorts;
  ctx.beginPath();
  ctx.moveTo(cx - waistW / 2, Yh(0.44)); ctx.lineTo(cx + waistW / 2, Yh(0.44));
  ctx.lineTo(cx + waistW / 2 + H * 0.012, Yh(0.585)); ctx.lineTo(cx + H * 0.008, Yh(0.585));
  ctx.lineTo(cx, Yh(0.53)); ctx.lineTo(cx - H * 0.008, Yh(0.585));
  ctx.lineTo(cx - waistW / 2 - H * 0.012, Yh(0.585)); ctx.closePath(); ctx.fill();

  // Arms (skin), sleeves over them.
  const shoulderY = Yh(0.16), handY = Yh(0.52);
  for (const s of [-1, 1]) {
    const ax = cx + s * (shoulderW / 2 + armW * 0.1) - armW / 2;
    ctx.fillStyle = skin;
    roundRect(ctx, ax, shoulderY, armW, handY - shoulderY, armW / 2); ctx.fill();
    if (look.sleeves !== 'tank') {
      const len = look.sleeves === 'long' ? (handY - shoulderY) * 0.88 : (handY - shoulderY) * 0.33;
      ctx.save();
      roundRect(ctx, ax - 1, shoulderY, armW + 2, len, armW / 2); ctx.clip();
      fillPattern(ctx, team.style, ax - 1, shoulderY, armW + 2, len, k);
      ctx.restore();
      ctx.fillStyle = k.accent;
      ctx.fillRect(ax - 1, shoulderY + len - H * 0.008, armW + 2, H * 0.008);
    }
  }

  // Torso in the jersey pattern.
  ctx.save();
  ctx.beginPath();
  const ty = Yh(0.14), by = Yh(0.46);
  const inset = look.sleeves === 'tank' ? H * 0.02 : 0;
  ctx.moveTo(cx - shoulderW / 2 + inset, ty + H * 0.02);
  ctx.quadraticCurveTo(cx - shoulderW / 2, ty, cx - H * 0.05, ty);
  ctx.quadraticCurveTo(cx, ty + H * 0.035, cx + H * 0.05, ty);
  ctx.quadraticCurveTo(cx + shoulderW / 2, ty, cx + shoulderW / 2 - inset, ty + H * 0.02);
  ctx.lineTo(cx + waistW / 2 + H * 0.005, by);
  ctx.lineTo(cx - waistW / 2 - H * 0.005, by);
  ctx.closePath();
  ctx.clip();
  fillPattern(ctx, team.style, cx - shoulderW / 2, ty, shoulderW, by - ty, k);
  ctx.fillStyle = k.accent;
  ctx.fillRect(cx - shoulderW / 2, by - H * 0.01, shoulderW, H * 0.01);
  ctx.restore();
  drawNumber(ctx, String(player.num), cx, Yh(0.29), H * 0.1, k);

  // Neck, head, face.
  ctx.fillStyle = skin;
  ctx.fillRect(hx - r * 0.38, hy + r * 0.6, r * 0.76, r * 0.75);
  ctx.beginPath(); ctx.arc(hx, hy, r, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#1b1b1b';
  ctx.beginPath(); ctx.arc(hx - r * 0.35, hy + r * 0.1, Math.max(1, r * 0.1), 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(hx + r * 0.35, hy + r * 0.1, Math.max(1, r * 0.1), 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = dark; ctx.lineWidth = Math.max(1, r * 0.08);
  ctx.beginPath(); ctx.arc(hx, hy + r * 0.35, r * 0.28, 0.2 * Math.PI, 0.8 * Math.PI); ctx.stroke();

  // Hair on top of the head.
  ctx.fillStyle = look.hairColor;
  // Cap of hair: fills the head circle (slightly enlarged) down to the hairline,
  // given as an offset from the head centre in head radii (negative = above).
  const cap = (scale, hairline) => {
    ctx.save();
    ctx.beginPath(); ctx.arc(hx, hy, r * scale, 0, Math.PI * 2); ctx.clip();
    ctx.fillRect(hx - r * 2, hy - r * 2, r * 4, r * (2 + hairline));
    ctx.restore();
  };
  switch (look.hair) {
    case 'short': cap(1.08, -0.38); break;
    case 'buzz': ctx.globalAlpha = 0.8; cap(1.03, -0.5); ctx.globalAlpha = 1; break;
    case 'long': case 'pony': case 'braids': cap(1.1, -0.3); break;
    case 'bun':
      cap(1.06, -0.35);
      ctx.beginPath(); ctx.arc(hx, hy - r * 1.15, r * 0.42, 0, Math.PI * 2); ctx.fill();
      break;
    case 'curly':
      for (let a = Math.PI * 0.95; a <= Math.PI * 2.05; a += Math.PI / 6) {
        ctx.beginPath(); ctx.arc(hx + Math.cos(a) * r * 0.92, hy + Math.sin(a) * r * 0.92, r * 0.36, 0, Math.PI * 2); ctx.fill();
      }
      break;
    case 'mohawk':
      roundRect(ctx, hx - r * 0.2, hy - r * 1.45, r * 0.4, r * 1.0, r * 0.18); ctx.fill();
      break;
    case 'bald': default: break;
  }
  if (look.headband) {
    ctx.save();
    ctx.beginPath(); ctx.arc(hx, hy, r * 1.1, 0, Math.PI * 2); ctx.clip();
    ctx.fillStyle = look.headband;
    ctx.fillRect(hx - r * 1.2, hy - r * 0.62, r * 2.4, r * 0.28);
    ctx.restore();
  }
}

function roundRect(ctx, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ---------------------------------------------------------------------------
// DOM helpers
// ---------------------------------------------------------------------------

/** Create an element. Strings in children become text nodes (never HTML). */
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props) {
    for (const [key, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (key === 'class') el.className = v;
      else if (key === 'text') el.textContent = v;
      else if (key === 'style') Object.assign(el.style, v);
      else if (key.startsWith('on') && typeof v === 'function') el.addEventListener(key.slice(2), v);
      else if (key === 'value' || key === 'checked' || key === 'disabled') el[key] = v;
      else el.setAttribute(key, v === true ? '' : String(v));
    }
  }
  for (const c of kids.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
  return el;
}

function btn(label, onclick, cls = '') {
  return h('button', { type: 'button', class: 'tb-btn ' + cls, onclick }, label);
}

/** Canvas with a fixed logical size, sharp on high-DPI screens. */
function makeCanvas(w, h2, cls) {
  const c = document.createElement('canvas');
  const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
  c.width = Math.round(w * dpr);
  c.height = Math.round(h2 * dpr);
  c.className = cls || '';
  c._logical = { w, h: h2, dpr };
  return c;
}
function ctxOf(c) {
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const { dpr } = c._logical;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, c._logical.w, c._logical.h);
  return ctx;
}

function ovrClass(n) {
  return n >= 80 ? 'tb-ovr gold' : n >= 70 ? 'tb-ovr silver' : 'tb-ovr bronze';
}

function heightText(m) {
  const totalIn = Math.round(m * 100 / 2.54);
  return `${Math.floor(totalIn / 12)}'${totalIn % 12}" · ${Math.round(m * 100)} cm`;
}

const ratingSum = (r) => RATING_KEYS.reduce((s, k) => s + r[k], 0);

// ---------------------------------------------------------------------------
// Styles (injected once)
// ---------------------------------------------------------------------------

const CSS = `
.tb-root{position:absolute;inset:0;display:flex;flex-direction:column;overflow:hidden;
  --ink:var(--sl-ink,#1B1033);--night:var(--sl-night,#2A1B5C);--night2:var(--sl-night2,#3B2A7A);--coral:var(--sl-coral,#FF5A4E);--sun:var(--sl-sun,#FFD23F);
  --teal:var(--sl-teal,#19C3B1);--cream:var(--sl-cream,#FFF4E0);--disp:var(--sl-disp,'Baloo 2',ui-rounded,system-ui,sans-serif);
  background:radial-gradient(120% 90% at 0% 0%,var(--night2) 0%,var(--night) 55%,var(--ink) 100%);color:var(--cream);
  font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;font-size:15px;
  padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px);
  -webkit-tap-highlight-color:transparent;user-select:none;-webkit-user-select:none;box-sizing:border-box;z-index:50}
.tb-root *{box-sizing:border-box}
.tb-bar{position:relative;display:flex;align-items:center;gap:10px;padding:6px 12px 8px;min-height:60px;flex:0 0 auto;
  background:var(--ink);border-bottom:6px solid var(--sun);box-shadow:0 -3px 0 var(--coral) inset}
.tb-title{flex:1;min-width:0;font:800 22px/1.05 var(--disp);letter-spacing:.3px;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding-top:3px}
.tb-title small{display:block;font:800 11px/1.2 system-ui,sans-serif;color:var(--sun);letter-spacing:1.4px;text-transform:uppercase;overflow:hidden;text-overflow:ellipsis}
.tb-btn{position:relative;min-height:44px;min-width:44px;padding:4px 14px 0;border-radius:13px;border:3px solid var(--ink);
  background:var(--night2);color:var(--cream);font:800 16px/1 var(--disp);letter-spacing:.2px;cursor:pointer;touch-action:manipulation;
  display:inline-flex;align-items:center;justify-content:center;gap:6px;white-space:nowrap;margin-bottom:4px;
  box-shadow:inset 0 3px 0 rgba(255,244,224,.2),0 4px 0 var(--ink);text-shadow:0 2px 0 rgba(27,16,51,.55);transition:transform .06s,box-shadow .06s}
.tb-btn:active{transform:translateY(4px);box-shadow:inset 0 3px 0 rgba(255,244,224,.2),0 0 0 var(--ink)}
.tb-btn:disabled{opacity:.5;filter:saturate(.4)}
.tb-btn.primary{background:var(--coral)}
.tb-btn.danger{background:var(--cream);color:var(--ink);text-shadow:none}
.tb-btn.ghost{background:var(--night)}
.tb-bar .tb-btn.ghost{background:var(--night2)}
.tb-btn.small{font-size:15px;padding:4px 10px 0}
.tb-body{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:14px 14px 24px;-webkit-overflow-scrolling:touch}
.tb-split{flex:1;min-height:0;display:flex;gap:14px;padding:14px 14px 0}
.tb-side{flex:0 0 34%;max-width:300px;min-width:0;overflow-y:auto;padding:0 6px 16px 0}
.tb-main{flex:1;min-width:0;overflow-y:auto;overflow-x:hidden;padding:0 4px 24px 0;-webkit-overflow-scrolling:touch}
@media (max-width:560px){.tb-split{flex-direction:column;overflow-y:auto}.tb-side{flex:none;max-width:none;overflow:visible}
  .tb-main{overflow:visible}}
.tb-h2{display:flex;align-items:center;gap:8px;margin:16px 0 10px;font:800 18px/1.1 var(--disp);letter-spacing:.4px;color:var(--sun)}
.tb-h2::before{content:'';width:24px;height:12px;flex:none;transform:skewX(-20deg);border-radius:2px;
  background:linear-gradient(180deg,var(--ink) 0 2px,var(--coral) 2px 50%,var(--sun) 50% calc(100% - 2px),var(--ink) calc(100% - 2px))}
.tb-h2:first-child{margin-top:2px}
.tb-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(215px,1fr));gap:14px 12px}
.tb-card{background:var(--night2);border:3px solid var(--ink);border-radius:18px;padding:10px;
  display:flex;flex-direction:column;gap:8px;min-width:0;box-shadow:4px 5px 0 var(--ink)}
.tb-card canvas{filter:drop-shadow(2px 3px 0 var(--ink))}
.tb-card-top{display:flex;gap:10px;align-items:center;min-width:0}
.tb-card-info{flex:1;min-width:0}
.tb-card-name{font:800 18px/1.1 var(--disp);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding-top:2px}
.tb-card-sub{font-size:12px;color:rgba(255,244,224,.72);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tb-card-actions{display:flex;gap:6px;flex-wrap:wrap}
.tb-card-actions .tb-btn{flex:1}
.tb-ovr{flex:0 0 auto;min-width:48px;text-align:center;border-radius:10px;padding:5px 6px 3px;font:800 20px/1 var(--disp);color:var(--ink);
  border:3px solid var(--ink);transform:rotate(3deg);box-shadow:2px 3px 0 var(--ink)}
.tb-ovr small{display:block;font:800 9px/1 system-ui,sans-serif;letter-spacing:1px}
.tb-ovr.gold{background:var(--sun)}.tb-ovr.silver{background:var(--cream)}.tb-ovr.bronze{background:#F2A65A}
.tb-empty{padding:16px;border:3px dashed rgba(255,244,224,.3);border-radius:16px;color:rgba(255,244,224,.75);text-align:center}
.tb-panel{background:var(--night2);border:3px solid var(--ink);border-radius:18px;padding:10px;box-shadow:4px 5px 0 var(--ink)}
.tb-field{display:flex;flex-direction:column;gap:5px;margin-bottom:12px;min-width:0}
.tb-field label,.tb-lbl{font-size:12px;font-weight:800;color:rgba(255,244,224,.78);letter-spacing:.6px;text-transform:uppercase}
.tb-row{display:flex;gap:10px;flex-wrap:wrap}
.tb-row>.tb-field{flex:1;min-width:120px}
.tb-input{font:800 16px/1.2 var(--disp);min-height:46px;padding:9px 12px 5px;border-radius:12px;border:3px solid var(--ink);
  background:var(--cream);color:var(--ink);width:100%;user-select:text;-webkit-user-select:text;box-shadow:inset 0 3px 0 rgba(27,16,51,.14),0 4px 0 var(--ink)}
.tb-input::placeholder{color:rgba(27,16,51,.42)}
select.tb-input{padding-top:6px}
.tb-input:focus{outline:3px solid var(--sun);outline-offset:2px}
.tb-chips{display:flex;flex-wrap:wrap;gap:6px}
.tb-chip{min-height:44px;padding:4px 14px 0 10px;border-radius:22px;border:3px solid var(--ink);background:var(--night2);color:var(--cream);
  font:800 15px/1 var(--disp);display:inline-flex;align-items:center;gap:8px;cursor:pointer;touch-action:manipulation;margin-bottom:4px;
  box-shadow:inset 0 2px 0 rgba(255,244,224,.18),0 4px 0 var(--ink);transition:transform .06s,box-shadow .06s}
.tb-chip.on{background:var(--sun);color:var(--ink);transform:translateY(3px);box-shadow:inset 0 2px 0 rgba(255,244,224,.5),0 1px 0 var(--ink)}
.tb-dot{width:22px;height:22px;border-radius:50%;border:3px solid var(--ink);flex:0 0 auto;margin-top:-4px}
.tb-swatches{display:flex;flex-wrap:wrap;gap:7px}
.tb-sw{width:44px;height:44px;border-radius:12px;border:3px solid var(--ink);cursor:pointer;padding:0;touch-action:manipulation;margin-bottom:3px;
  display:inline-flex;align-items:center;justify-content:center;color:var(--cream);font:800 14px/1 var(--disp);box-shadow:0 3px 0 var(--ink)}
.tb-sw.on{box-shadow:0 0 0 3px var(--sun),0 3px 0 3px var(--ink);transform:translateY(-2px)}
.tb-color{width:44px;height:44px;border-radius:12px;border:3px dashed rgba(255,244,224,.6);padding:2px;background:transparent;cursor:pointer}
.tb-styles{display:flex;flex-wrap:wrap;gap:8px}
.tb-style{width:74px;min-height:82px;border-radius:14px;border:3px solid var(--ink);background:var(--night2);color:var(--cream);
  font:800 12px/1 var(--disp);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;margin-bottom:4px;
  cursor:pointer;padding:4px;touch-action:manipulation;box-shadow:0 4px 0 var(--ink);transition:transform .06s,box-shadow .06s}
.tb-style.on{background:var(--sun);color:var(--ink);transform:translateY(3px);box-shadow:0 1px 0 var(--ink)}
.tb-roster{display:flex;flex-direction:column;gap:7px}
.tb-prow{display:flex;align-items:center;gap:10px;min-height:56px;padding:4px 10px 4px 4px;border-radius:14px;margin-bottom:3px;
  background:var(--night2);border:3px solid var(--ink);color:var(--cream);font:inherit;text-align:left;cursor:pointer;touch-action:manipulation;width:100%;
  box-shadow:0 4px 0 var(--ink);transition:transform .06s,box-shadow .06s}
.tb-prow:active{transform:translateY(4px);box-shadow:0 0 0 var(--ink)}
.tb-prow .tb-pnum{font:800 22px/1 var(--disp);min-width:40px;text-align:center;color:var(--sun);padding-top:3px}
.tb-prow .tb-pname{flex:1;min-width:0;font:800 16px/1.1 var(--disp);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding-top:2px}
.tb-prow .tb-ppos{font-size:12px;color:rgba(255,244,224,.72);font-weight:700}
.tb-preview{width:100%;height:auto;display:block;border-radius:14px;background:var(--night);border:3px solid var(--ink)}
.tb-portrait{height:min(56vh,340px);width:auto;max-width:100%;display:block;margin:0 auto;border-radius:14px;background:var(--night);border:3px solid var(--ink)}
.tb-big{font:800 21px/1.1 var(--disp);text-align:center;margin-top:8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tb-sub{font-size:12px;color:rgba(255,244,224,.72);text-align:center}
.tb-ovrline{display:flex;justify-content:center;gap:10px;align-items:center;margin-top:8px}
.tb-note{font-size:12px;color:var(--sun);margin-top:4px;min-height:0}
.tb-error{font-size:13px;color:var(--coral);font-weight:800;margin-top:4px}
.tb-rate{display:grid;grid-template-columns:62px 1fr 30px;align-items:center;gap:8px;min-height:44px}
.tb-rate b{text-align:right;font:800 20px/1 var(--disp)}
.tb-budget{display:flex;justify-content:space-between;align-items:center;gap:8px;font-weight:800;margin-bottom:4px}
.tb-budget .left{color:var(--sun);font:800 18px/1 var(--disp)}
.tb-budget .left.zero{color:var(--coral)}
.tb-range{-webkit-appearance:none;appearance:none;width:100%;height:44px;background:transparent;margin:0;touch-action:pan-y}
.tb-range::-webkit-slider-runnable-track{height:12px;border-radius:6px;border:2px solid var(--ink);background:linear-gradient(90deg,var(--sun) var(--p,50%),var(--ink) var(--p,50%))}
.tb-range::-moz-range-track{height:10px;border-radius:6px;border:2px solid var(--ink);background:var(--ink)}
.tb-range::-moz-range-progress{height:10px;border-radius:6px;background:var(--sun)}
.tb-range::-webkit-slider-thumb{-webkit-appearance:none;width:28px;height:28px;border-radius:50%;background:var(--cream);border:4px solid var(--ink);margin-top:-10px;box-shadow:0 3px 0 var(--ink)}
.tb-range::-moz-range-thumb{width:22px;height:22px;border-radius:50%;background:var(--cream);border:4px solid var(--ink)}
.tb-modal{position:absolute;inset:0;background:rgba(27,16,51,.72);display:flex;align-items:center;justify-content:center;padding:16px;z-index:5}
.tb-dialog{background:var(--night);border:4px solid var(--ink);border-radius:20px;padding:16px;max-width:380px;width:100%;box-shadow:6px 8px 0 var(--ink)}
.tb-dialog p{margin:0 0 14px;font:800 18px/1.25 var(--disp)}
.tb-dialog .tb-row .tb-btn{flex:1}
.tb-toast{position:absolute;left:50%;bottom:calc(16px + env(safe-area-inset-bottom,0px));transform:translateX(-50%) rotate(-2deg);
  background:var(--sun);color:var(--ink);font:800 16px/1.2 var(--disp);padding:10px 16px 6px;border-radius:14px;border:3px solid var(--ink);box-shadow:0 5px 0 var(--ink);
  pointer-events:none;z-index:6;max-width:90%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:opacity .3s}
`;

function injectStyles() {
  if (document.getElementById('spikeline-teambuilder-css')) return;
  const s = document.createElement('style');
  s.id = 'spikeline-teambuilder-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

// ---------------------------------------------------------------------------
// The builder
// ---------------------------------------------------------------------------

const COLOR_SLOTS = [
  ['primary', 'Main'], ['secondary', 'Second'], ['accent', 'Trim'],
  ['number', 'Numbers'], ['shorts', 'Shorts'], ['libero', 'Libero'],
];

/**
 * Open the team builder inside `container` (an overlay element, 100% size).
 * Returns { close() }. onClose() is called when the user taps Close.
 */
export function openTeamBuilder(container, { onClose } = {}) {
  if (typeof document === 'undefined' || !container) throw new Error('openTeamBuilder needs a DOM container');
  injectStyles();

  const root = h('div', { class: 'tb-root', role: 'dialog', 'aria-label': 'Team builder' });
  container.appendChild(root);

  let team = null;          // working copy in the team editor
  let teamBaseline = '';    // JSON at open time, for "discard changes?"
  let toastTimer = 0;
  let closed = false;

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(toastTimer);
    root.remove();
  }

  function setScreen(...nodes) {
    root.replaceChildren(...nodes);
  }

  function toast(text) {
    const old = root.querySelector('.tb-toast');
    if (old) old.remove();
    const t = h('div', { class: 'tb-toast' }, text);
    root.appendChild(t);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.style.opacity = '0'; setTimeout(() => t.remove(), 350); }, 1800);
  }

  /** In-page confirm dialog (no window.confirm). */
  function confirmBox(message, yesLabel, onYes, danger = true) {
    const modal = h('div', { class: 'tb-modal' });
    const done = () => modal.remove();
    modal.appendChild(h('div', { class: 'tb-dialog', role: 'alertdialog' },
      h('p', null, message),
      h('div', { class: 'tb-row' },
        btn('Cancel', done, 'ghost'),
        btn(yesLabel, () => { done(); onYes(); }, danger ? 'danger' : 'primary'))));
    modal.addEventListener('click', (e) => { if (e.target === modal) done(); });
    root.appendChild(modal);
  }

  function bar(left, title, sub, right) {
    return h('div', { class: 'tb-bar' },
      left,
      h('div', { class: 'tb-title' }, sub ? h('small', null, sub) : null, title),
      right);
  }

  // ---------------------------------------------------------------- list
  function showList() {
    team = null;
    const custom = loadCustomTeams();

    const card = (t, isPreset) => {
      const c = makeCanvas(64, 64, '');
      c.style.width = '64px'; c.style.height = '64px'; c.style.flex = '0 0 auto';
      const ctx = ctxOf(c);
      if (ctx) drawJersey(ctx, t, { x: 2, y: 2, w: 60, h: 60, number: t.roster[0] && t.roster[0].num, abbr: '' });
      const ovr = teamOverall(t);
      const actions = isPreset
        ? [btn('Copy & edit', () => openEditor(copyOf(t, false), true), 'small primary')]
        : [
          btn('Edit', () => openEditor(cloneTeam(t), false), 'small primary'),
          btn('Duplicate', () => {
            const saved = saveCustomTeam(copyOf(t, true));
            showList();
            toast('Made ' + saved.name);
          }, 'small'),
          btn('Delete', () => confirmBox(`Delete ${t.name}? This can't be undone.`, 'Delete', () => {
            deleteCustomTeam(t.id);
            showList();
            toast('Deleted ' + t.name);
          }), 'small danger'),
        ];
      return h('div', { class: 'tb-card' },
        h('div', { class: 'tb-card-top' },
          c,
          h('div', { class: 'tb-card-info' },
            h('div', { class: 'tb-card-name' }, t.name),
            h('div', { class: 'tb-card-sub' }, t.abbr + (t.tagline ? ' · ' + t.tagline : ''))),
          h('div', { class: ovrClass(ovr) }, h('small', null, 'OVR'), String(ovr))),
        h('div', { class: 'tb-card-actions' }, actions));
    };

    const body = h('div', { class: 'tb-body' },
      h('div', { class: 'tb-h2' }, 'Your teams'),
      custom.length
        ? h('div', { class: 'tb-grid' }, custom.map((t) => card(t, false)))
        : h('div', { class: 'tb-empty' }, 'No teams yet. Tap New team, or copy a premade team below and make it yours.'),
      h('div', { class: 'tb-h2' }, 'Premade boys’ teams'),
      h('div', { class: 'tb-grid' }, PRESET_TEAMS.map((t) => card(t, true))),
      h('div', { class: 'tb-h2' }, 'Premade girls’ teams'),
      h('div', { class: 'tb-grid' }, GIRLS_TEAMS.map((t) => card(t, true))));

    setScreen(
      bar(btn('Close', () => { close(); if (onClose) onClose(); }, 'ghost'),
        'Team Builder', GAME_NAME,
        btn('+ New team', () => {
          const t = randomTeam();
          t.name = 'My Team';
          t.abbr = 'MYT';
          delete t.tagline;
          openEditor(t, true);
        }, 'primary')),
      body);
  }

  function copyOf(t, renamed) {
    const c = cloneTeam(t);
    c.id = newTeamId();
    if (renamed) c.name = (t.name.length > 21 ? t.name.slice(0, 21) : t.name) + ' 2';
    return c;
  }

  // ---------------------------------------------------------------- team editor
  let colorSlot = 'primary';

  function openEditor(t, isNew) {
    team = validateTeam(t);
    teamBaseline = isNew ? '' : JSON.stringify(team);
    colorSlot = 'primary';
    showEditor();
  }

  function showEditor() {
    const preview = makeCanvas(300, 190, 'tb-preview');
    const nameLine = h('div', { class: 'tb-big' });
    const ovrBox = h('div');
    const contrastNote = h('div', { class: 'tb-note' });
    const slotChips = {};
    const swatchEls = [];
    const styleCanvases = [];
    const rosterBox = h('div', { class: 'tb-roster' });

    function slotColor(slot) {
      return slot === 'libero' ? team.liberoColor : team.colors[slot];
    }
    function setSlotColor(slot, hex) {
      hex = normalizeHex(hex);
      if (!hex) return;
      if (slot === 'libero') team.liberoColor = hex; else team.colors[slot] = hex;
      refresh();
    }

    function drawPreview() {
      const ctx = ctxOf(preview);
      if (!ctx) return;
      // Show the libero kit while its colour is being picked.
      const libero = colorSlot === 'libero';
      const s = team.roster[libero ? 6 : 0];
      drawJersey(ctx, team, { x: 8, y: 10, w: 136, h: 150, number: s.num, libero });
      drawJersey(ctx, team, { x: 156, y: 10, w: 136, h: 150, number: s.num, name: s.name, back: true, libero });
      ctx.fillStyle = 'rgba(255,255,255,.6)';
      ctx.font = '700 11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(libero ? 'LIBERO FRONT' : 'FRONT', 76, 180);
      ctx.fillText(libero ? 'LIBERO BACK' : 'BACK', 224, 180);
    }

    function refresh() {
      drawPreview();
      nameLine.textContent = team.name || 'My Team';
      const ovr = teamOverall(team);
      ovrBox.replaceChildren(h('div', { class: 'tb-ovrline' },
        h('div', { class: ovrClass(ovr) }, h('small', null, 'OVR'), String(ovr)),
        h('div', { class: 'tb-sub' }, team.abbr + ' · ' + JERSEY_STYLE_NAMES[team.style])));
      for (const [slot] of COLOR_SLOTS) {
        slotChips[slot].classList.toggle('on', slot === colorSlot);
        slotChips[slot].querySelector('.tb-dot').style.background = slotColor(slot);
      }
      const cur = slotColor(colorSlot);
      for (const s of swatchEls) s.classList.toggle('on', s.dataset.c === cur);
      customColor.value = cur;
      const c = team.colors;
      const notes = [];
      if (contrastRatio(c.primary, c.number) < 2) notes.push('Numbers are hard to read on the main colour, so the game will swap in a clearer colour.');
      if (contrastRatio(c.primary, team.liberoColor) < 1.6) notes.push('The libero jersey should stand out from the team colour.');
      contrastNote.textContent = notes.join(' ');
      styleCanvases.forEach(([style, cv, el]) => {
        const ctx = ctxOf(cv);
        if (ctx) drawJersey(ctx, team, { x: 4, y: 3, w: 52, h: 46, style, shorts: false });
        el.classList.toggle('on', style === team.style);
      });
      drawRoster();
    }

    function drawRoster() {
      rosterBox.replaceChildren(...team.roster.map((p, i) => {
        const c = makeCanvas(36, 48, '');
        c.style.width = '36px'; c.style.height = '48px'; c.style.flex = '0 0 auto';
        const ctx = ctxOf(c);
        if (ctx) drawPlayerFigure(ctx, team, p, { x: 0, y: 0, w: 36, h: 48 });
        const ovr = playerOverall(p);
        return h('button', { type: 'button', class: 'tb-prow', onclick: () => openPlayer(i) },
          c,
          h('div', { class: 'tb-pnum' }, '#' + p.num),
          h('div', { style: { flex: '1', minWidth: '0' } },
            h('div', { class: 'tb-pname' }, p.name),
            h('div', { class: 'tb-ppos' }, POSITION_NAMES[p.pos] + (p.pos === 'L' ? ' · libero kit' : ''))),
          h('div', { class: ovrClass(ovr) }, h('small', null, 'OVR'), String(ovr)));
      }));
    }

    // Inputs
    const nameIn = h('input', {
      class: 'tb-input', type: 'text', maxlength: '24', value: team.name, autocomplete: 'off', enterkeyhint: 'done',
      oninput: (e) => { team.name = e.target.value; refresh(); },
    });
    const abbrIn = h('input', {
      class: 'tb-input', type: 'text', maxlength: '4', value: team.abbr, autocomplete: 'off', autocapitalize: 'characters',
      oninput: (e) => {
        const v = e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
        if (e.target.value !== v) e.target.value = v;
        team.abbr = v;
        refresh();
      },
    });
    const tagIn = h('input', {
      class: 'tb-input', type: 'text', maxlength: '40', value: team.tagline || '', autocomplete: 'off', placeholder: 'e.g. Serve tough, play loud',
      oninput: (e) => { team.tagline = e.target.value; },
    });
    const divisionIn = h('select', {
      class: 'tb-input', 'aria-label': 'Division',
      onchange: (e) => { team = changeTeamDivision(team, e.target.value); refresh(); },
    }, h('option', { value: 'boys' }, 'Boys'), h('option', { value: 'girls' }, 'Girls'));
    divisionIn.value = team.division;

    for (const [slot, label] of COLOR_SLOTS) {
      slotChips[slot] = h('button', { type: 'button', class: 'tb-chip', onclick: () => { colorSlot = slot; refresh(); } },
        h('span', { class: 'tb-dot' }), label);
    }
    for (const col of PALETTE) {
      const s = h('button', { type: 'button', class: 'tb-sw', 'aria-label': 'Colour ' + col, style: { background: col },
        onclick: () => setSlotColor(colorSlot, col) });
      s.dataset.c = col;
      swatchEls.push(s);
    }
    const customColor = h('input', { type: 'color', class: 'tb-color', 'aria-label': 'Custom colour',
      oninput: (e) => setSlotColor(colorSlot, e.target.value) });

    const styleButtons = JERSEY_STYLES.map((style) => {
      const cv = makeCanvas(60, 52, '');
      cv.style.width = '60px'; cv.style.height = '52px';
      const el = h('button', { type: 'button', class: 'tb-style', onclick: () => { team.style = style; refresh(); } },
        cv, JERSEY_STYLE_NAMES[style]);
      styleCanvases.push([style, cv, el]);
      return el;
    });

    const side = h('div', { class: 'tb-side' },
      h('div', { class: 'tb-panel' }, preview, nameLine, ovrBox));

    const main = h('div', { class: 'tb-main' },
      h('div', { class: 'tb-h2' }, 'Team'),
      h('div', { class: 'tb-row' },
        h('div', { class: 'tb-field', style: { flex: '2' } }, h('label', null, 'Team name'), nameIn),
        h('div', { class: 'tb-field', style: { flex: '1', minWidth: '96px' } }, h('label', null, 'Short name'), abbrIn)),
      h('div', { class: 'tb-field' }, h('label', null, 'Motto (optional)'), tagIn),
      h('div', { class: 'tb-field' }, h('label', null, 'Division'), divisionIn),

      h('div', { class: 'tb-h2' }, 'Colours'),
      h('div', { class: 'tb-lbl', style: { marginBottom: '6px' } }, 'Pick a part, then a colour'),
      h('div', { class: 'tb-chips', style: { marginBottom: '8px' } }, COLOR_SLOTS.map(([s]) => slotChips[s])),
      h('div', { class: 'tb-swatches' }, swatchEls, customColor),
      contrastNote,
      h('div', { style: { marginTop: '8px' } }, btn('Shuffle colours', () => {
        const r = randomTeam();
        team.colors = r.colors;
        team.liberoColor = r.liberoColor;
        refresh();
      }, 'small')),

      h('div', { class: 'tb-h2' }, 'Jersey style'),
      h('div', { class: 'tb-styles' }, styleButtons),

      h('div', { class: 'tb-h2' }, 'Roster'),
      h('div', { class: 'tb-lbl', style: { marginBottom: '6px' } }, 'Tap a player to change their look and ratings'),
      rosterBox);

    const dirty = () => JSON.stringify(team) !== teamBaseline;
    setScreen(
      bar(btn('Cancel', () => {
        if (dirty()) confirmBox('Discard the changes to this team?', 'Discard', showList);
        else showList();
      }, 'ghost'),
      team.name || 'My Team', teamBaseline ? 'Edit team' : 'New team',
      btn('Save', () => {
        const saved = saveCustomTeam(validateTeam(team));
        showList();
        toast('Saved ' + saved.name);
      }, 'primary')),
      h('div', { class: 'tb-split' }, side, main));
    refresh();
  }

  // ---------------------------------------------------------------- player editor
  function openPlayer(index) {
    const p = cloneTeam(team.roster[index]);
    const [heightMin, heightMax] = heightBounds(team.division);
    const portrait = makeCanvas(180, 260, 'tb-portrait');
    const nameLine = h('div', { class: 'tb-big' });
    const subLine = h('div', { class: 'tb-sub' });
    const ovrBox = h('div', { class: 'tb-ovrline' });
    const numError = h('div', { class: 'tb-error' });
    const heightOut = h('span');
    const budgetLeft = h('span', { class: 'left' });
    const groups = {};       // name -> [el, value] for selected-state toggling
    const rateEls = {};

    function group(name, items) {
      groups[name] = items;
      return items.map(([el]) => el);
    }
    function markGroups() {
      const cur = {
        skin: p.look.skin, hair: p.look.hair, hairColor: p.look.hairColor,
        headband: p.look.headband, sleeves: p.look.sleeves, kneepads: p.look.kneepads,
      };
      for (const [name, items] of Object.entries(groups)) {
        for (const [el, v] of items) el.classList.toggle('on', v === cur[name]);
      }
    }

    function refresh() {
      const ctx = ctxOf(portrait);
      if (ctx) {
        // floor shadow + height marks
        ctx.fillStyle = 'rgba(0,0,0,.3)';
        ctx.beginPath(); ctx.ellipse(90, 252, 40, 6, 0, 0, Math.PI * 2); ctx.fill();
        drawPlayerFigure(ctx, team, p, { x: 20, y: 6, w: 140, h: 248 });
      }
      nameLine.textContent = p.name || 'Player';
      subLine.textContent = '#' + p.num + ' · ' + POSITION_NAMES[p.pos];
      const ovr = playerOverall(p);
      ovrBox.replaceChildren(h('div', { class: ovrClass(ovr) }, h('small', null, 'OVR'), String(ovr)));
      heightOut.textContent = heightText(p.look.height);
      heightIn.style.setProperty('--p', ((p.look.height - heightMin) / (heightMax - heightMin)) * 100 + '%');
      const left = MAX_PLAYER_POINTS - ratingSum(p.ratings);
      budgetLeft.textContent = `Points left: ${left} of ${MAX_PLAYER_POINTS}`;
      budgetLeft.classList.toggle('zero', left <= 0);
      for (const k of RATING_KEYS) {
        const { input, out } = rateEls[k];
        input.value = String(p.ratings[k]);
        input.style.setProperty('--p', ((p.ratings[k] - RATING_MIN) / (RATING_MAX - RATING_MIN)) * 100 + '%');
        out.textContent = String(p.ratings[k]);
      }
      markGroups();
      checkNumber();
    }

    function checkNumber() {
      const other = team.roster.find((q, i) => i !== index && q.num === p.num);
      if (!(p.num >= 1 && p.num <= 99)) numError.textContent = 'Pick a number from 1 to 99.';
      else if (other) numError.textContent = `#${p.num} is already worn by ${other.name}.`;
      else numError.textContent = '';
      return !numError.textContent;
    }

    const swatchRow = (name, colors, setter, extra) => {
      const items = colors.map((col) => {
        const el = h('button', { type: 'button', class: 'tb-sw', 'aria-label': 'Colour ' + col, style: { background: col },
          onclick: () => { setter(col); refresh(); } });
        return [el, col];
      });
      const custom = h('input', { type: 'color', class: 'tb-color', 'aria-label': 'Custom colour',
        value: normalizeHex(p.look[name]) || '#ffffff',
        oninput: (e) => { setter(normalizeHex(e.target.value)); refresh(); } });
      return h('div', { class: 'tb-swatches' }, extra || null, group(name, items), custom);
    };

    const nameIn = h('input', { class: 'tb-input', type: 'text', maxlength: '18', value: p.name, autocomplete: 'off',
      oninput: (e) => { p.name = e.target.value; refresh(); } });
    const numIn = h('input', { class: 'tb-input', type: 'number', inputmode: 'numeric', min: '1', max: '99', value: String(p.num),
      oninput: (e) => { p.num = Math.round(Number(e.target.value)) || 0; refresh(); } });

    const skinRow = h('div', { class: 'tb-swatches' }, group('skin', SKIN_TONES.map((col, i) => [
      h('button', { type: 'button', class: 'tb-sw', 'aria-label': 'Skin tone ' + (i + 1), style: { background: col },
        onclick: () => { p.look.skin = i; refresh(); } }), i])));

    const hairRow = h('div', { class: 'tb-chips' }, group('hair', HAIR_STYLES.map((s) => [
      h('button', { type: 'button', class: 'tb-chip', onclick: () => { p.look.hair = s; refresh(); } }, HAIR_STYLE_NAMES[s]), s])));

    const heightIn = h('input', { class: 'tb-range', type: 'range', min: String(Math.round(heightMin * 100)),
      max: String(Math.round(heightMax * 100)), step: '1', value: String(Math.round(p.look.height * 100)),
      oninput: (e) => { p.look.height = Number(e.target.value) / 100; refresh(); } });

    const teamCols = [...new Set([team.colors.primary, team.colors.secondary, team.colors.accent, '#ffffff', '#111111', '#ef476f', '#00b4d8', '#80b918'])];
    const noneBand = h('button', { type: 'button', class: 'tb-sw', 'aria-label': 'No headband', style: { background: '#0a1624' },
      onclick: () => { p.look.headband = null; refresh(); } }, 'None');
    const headbandRow = swatchRow('headband', teamCols, (c) => { p.look.headband = c; }, null);
    groups.headband.unshift([noneBand, null]);
    headbandRow.prepend(noneBand);

    const sleevesRow = h('div', { class: 'tb-chips' }, group('sleeves', SLEEVES.map((s) => [
      h('button', { type: 'button', class: 'tb-chip', onclick: () => { p.look.sleeves = s; refresh(); } },
        s === 'tank' ? 'Sleeveless' : s === 'short' ? 'Short sleeves' : 'Long sleeves'), s])));

    const rateRows = RATING_KEYS.map((k) => {
      const input = h('input', { class: 'tb-range', type: 'range', min: String(RATING_MIN), max: String(RATING_MAX), step: '1',
        value: String(p.ratings[k]), 'aria-label': RATING_LABELS[k],
        oninput: (e) => {
          let v = Number(e.target.value);
          const others = ratingSum(p.ratings) - p.ratings[k];
          v = Math.max(RATING_MIN, Math.min(v, MAX_PLAYER_POINTS - others));
          p.ratings[k] = v;
          refresh();
        } });
      const out = h('b');
      rateEls[k] = { input, out };
      return h('div', { class: 'tb-rate' }, h('span', { class: 'tb-lbl' }, RATING_LABELS[k]), input, out);
    });

    const side = h('div', { class: 'tb-side' },
      h('div', { class: 'tb-panel' }, portrait, nameLine, subLine, ovrBox));

    const main = h('div', { class: 'tb-main' },
      h('div', { class: 'tb-h2' }, 'Player'),
      h('div', { class: 'tb-row' },
        h('div', { class: 'tb-field', style: { flex: '2' } }, h('label', null, 'Name'), nameIn),
        h('div', { class: 'tb-field', style: { flex: '1', minWidth: '90px' } }, h('label', null, 'Number'), numIn)),
      numError,
      h('div', { class: 'tb-field' }, h('label', null, 'Position'),
        h('div', { class: 'tb-sub', style: { textAlign: 'left', fontSize: '15px', color: '#fff', fontWeight: '800' } },
          `${POSITION_NAMES[p.pos]} (${p.pos}) · set by roster spot`)),
      btn('🎲 Randomize player', () => {
        const r = randomPlayer(p.pos, Math.random, team.division);
        r.num = p.num;
        Object.assign(p, r);
        nameIn.value = p.name;
        refresh();
      }, 'small'),

      h('div', { class: 'tb-h2' }, 'Look'),
      h('div', { class: 'tb-field' }, h('label', null, 'Skin tone'), skinRow),
      h('div', { class: 'tb-field' }, h('label', null, 'Hair style'), hairRow),
      h('div', { class: 'tb-field' }, h('label', null, 'Hair colour'),
        swatchRow('hairColor', HAIR_COLORS, (c) => { p.look.hairColor = c; })),
      h('div', { class: 'tb-field' }, h('label', null, 'Height: ', heightOut), heightIn),
      h('div', { class: 'tb-field' }, h('label', null, 'Headband'), headbandRow),
      h('div', { class: 'tb-field' }, h('label', null, 'Sleeves'), sleevesRow),
      h('div', { class: 'tb-field' }, h('label', null, 'Knee pads'),
        swatchRow('kneepads', ['#111111', '#ffffff', '#6c757d', ...teamCols.slice(0, 3)].filter((c, i, a) => a.indexOf(c) === i),
          (c) => { p.look.kneepads = c; })),

      h('div', { class: 'tb-h2' }, 'Ratings'),
      h('div', { class: 'tb-budget' }, budgetLeft, h('span', { class: 'tb-sub' }, '1 to 10 each')),
      rateRows);

    setScreen(
      bar(btn('Back', showEditor, 'ghost'),
        (p.name || 'Player'), 'Player · ' + POSITION_NAMES[p.pos],
        btn('Done', () => {
          if (!checkNumber()) { numIn.focus(); return; }
          team.roster[index] = p;
          team = validateTeam(team);
          showEditor();
        }, 'primary')),
      h('div', { class: 'tb-split' }, side, main));
    refresh();
  }

  showList();
  return { close, root };
}
