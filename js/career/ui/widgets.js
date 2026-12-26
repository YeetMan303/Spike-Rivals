// Spikeline Volleyball: career UI building blocks (sticker cards, chips, bars, lists, modals).
// DOM only; styles in js/career/ui/career.css (classes start with cr-) plus the shared .btn/.sg/.inp from index.html.
import { drawJersey } from '../../ui/teambuilder.js';

export const POS_SHORT = { S: 'S', OH: 'OH', MB: 'MB', OPP: 'OPP', L: 'L' };
export const POS_LONG = { S: 'Setter', OH: 'Outside Hitter', MB: 'Middle Blocker', OPP: 'Opposite', L: 'Libero' };
export const RATING_ICON = { serve: '🎯', pass: '🤲', set: '🙌', attack: '💥', block: '🧱', jump: '🦘', speed: '⚡' };

/** el('div', 'cls', 'text') or el('div', 'cls', [children]) */
export function el(tag, cls, kids) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (kids === undefined || kids === null) return e;
  if (Array.isArray(kids)) { for (const k of kids) if (k !== null && k !== undefined && k !== false) e.append(k instanceof Node ? k : String(k)); }
  else if (kids instanceof Node) e.append(kids);
  else e.textContent = String(kids);
  return e;
}

/** Sticker button. cls: 'primary' | 'blue' | 'green' | 'red' | 'ghost' plus 'big' / 'small'. */
export function button(host, text, cls, fn) {
  const b = el('button', `btn ${cls || ''}`, text);
  b.type = 'button';
  b.addEventListener('click', (e) => { try { host.unlockAudio?.(); host.sfx?.click?.(); } catch { /* ignore */ } fn?.(e); });
  return b;
}

/** Segmented control: options [[key, label]]. */
export function segs(host, options, value, onPick) {
  const w = el('div', 'seg cr-seg');
  for (const [k, label] of options) {
    const b = el('button', `sg${k === value ? ' on' : ''}`, label); b.type = 'button';
    b.dataset.k = String(k);
    b.addEventListener('click', () => {
      try { host.sfx?.click?.(); } catch { /* ignore */ }
      w.querySelectorAll('.sg').forEach((x) => x.classList.remove('on')); b.classList.add('on'); onPick(k);
    });
    w.appendChild(b);
  }
  return w;
}

const safeColors = (c = {}) => ({
  primary: c.primary || '#FF5A4E', secondary: c.secondary || '#1B1033', accent: c.accent || '#FFD23F',
  number: c.number || '#FFF4E0', shorts: c.shorts || c.secondary || '#1B1033',
});

/** Team colour chip: two slanted bars. size: '' | 'sm' | 'lg' */
export function chip(colors, size = '') {
  const c = safeColors(colors);
  const w = el('span', `cr-chip ${size}`);
  const a = el('i'); a.style.background = c.primary;
  const b = el('i'); b.style.background = c.secondary;
  w.append(a, b);
  return w;
}

/** A jersey canvas for a team-like object { colors, style, abbr, liberoColor }. */
export function jersey(team, px = 74, number) {
  const cv = document.createElement('canvas');
  const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
  cv.width = Math.round(px * dpr); cv.height = Math.round(px * dpr);
  cv.style.width = px + 'px'; cv.style.height = px + 'px';
  const t = { abbr: team?.abbr || '', style: team?.style || 'solid', colors: safeColors(team?.colors), liberoColor: team?.liberoColor || '#FFD23F' };
  try {
    const ctx = cv.getContext('2d'); ctx.scale(dpr, dpr);
    drawJersey(ctx, t, { x: px * 0.05, y: px * 0.03, w: px * 0.9, h: px * 0.94, number: number ?? 1 });
  } catch { /* drawing is decoration only */ }
  return cv;
}

/** OVR sticker; tier colour by value. */
export function ovr(v, big = false) {
  const n = Math.round(Number(v) || 0);
  const t = n >= 80 ? 't4' : n >= 70 ? 't3' : n >= 55 ? 't2' : 't1';
  return el('span', `cr-ovr ${t}${big ? ' big' : ''}`, String(n || '–'));
}

/** Progress bar 0..1 with optional marker (0..1) and style ('', 'hot', 'sun', 'coral'). */
export function bar(frac, style = '', marker = null, tall = false) {
  const b = el('div', `cr-bar${tall ? ' tall' : ''}`);
  const i = el('i', style); i.style.width = Math.max(0, Math.min(100, (Number(frac) || 0) * 100)) + '%';
  b.appendChild(i);
  if (marker !== null && marker !== undefined && isFinite(marker)) { const m = el('em'); m.style.left = Math.max(0, Math.min(100, marker * 100)) + '%'; b.appendChild(m); }
  return b;
}

/** Big number stat. */
export function stat(value, label) { return el('div', 'cr-stat', [el('b', '', String(value)), el('span', '', label)]); }

export function card(title, kids, cls = '', extra) {
  const c = el('div', `cr-card ${cls}`);
  if (title) {
    const h = el('h4', '', [el('span', '', title)]);
    if (extra) { h.appendChild(el('span', 'sp')); h.appendChild(extra instanceof Node ? extra : el('small', '', extra)); }
    c.appendChild(h);
  }
  for (const k of [].concat(kids || [])) if (k) c.append(k instanceof Node ? k : el('p', '', k));
  return c;
}

export function tag(text, cls = '') { return el('span', `cr-tag ${cls}`, text); }
export function pos(p) { return el('span', 'cr-pos', POS_SHORT[p] || p || '?'); }

/** A list row; onClick makes it a button. */
export function li({ left, title, sub, right, cls = '', onClick }) {
  const r = el(onClick ? 'button' : 'div', `cr-li ${cls}`);
  if (onClick) { r.type = 'button'; r.addEventListener('click', onClick); }
  for (const x of [].concat(left || [])) if (x) r.appendChild(x);
  const g = el('div', 'grow', [el('b', '', title ?? ''), sub ? el('span', '', sub) : null]);
  r.appendChild(g);
  for (const x of [].concat(right || [])) if (x) r.appendChild(x instanceof Node ? x : el('span', 'num', String(x)));
  return r;
}

/** Modal sheet. Returns { close, body }. Tapping the dim area closes it unless sticky. */
export function modal(root, title, build, { sticky = false, onClose } = {}) {
  const m = el('div', 'cr-modal');
  const sh = el('div', 'cr-sheet');
  const head = el('div', 'sh', [el('h3', '', title)]);
  const body = el('div', 'sb');
  sh.append(head, body);
  m.appendChild(sh);
  let closed = false;
  const close = () => { if (closed) return; closed = true; m.remove(); onClose?.(); };
  if (!sticky) m.addEventListener('click', (e) => { if (e.target === m) close(); });
  root.appendChild(m);
  build(body, close);
  return { close, body, el: m };
}

/** Confetti pieces in palette colours (CSS animation). */
export function confetti(n = 46) {
  const w = el('div', 'cr-confetti');
  const cols = ['#FF5A4E', '#FFD23F', '#19C3B1', '#FFF4E0', '#3B2A7A'];
  for (let i = 0; i < n; i++) {
    const p = el('i');
    p.style.left = (Math.random() * 100).toFixed(1) + '%';
    p.style.background = cols[i % cols.length];
    p.style.animationDuration = (2.6 + Math.random() * 2.8).toFixed(2) + 's';
    p.style.animationDelay = (-Math.random() * 5).toFixed(2) + 's';
    p.style.width = (7 + Math.random() * 7).toFixed(0) + 'px';
    w.appendChild(p);
  }
  return w;
}

/** label / value rows (values come formatted from the core; numbers get formatMoney). */
export function moneyLines(lines, C) {
  const g = el('div', 'cr-bars'); g.style.marginTop = '8px'; g.style.gridTemplateColumns = '1fr auto';
  for (const x of lines) {
    if (typeof x === 'string') { g.append(el('span', 'cr-dim', x), el('span', '')); continue; }
    const v = typeof x.value === 'number' ? C.formatMoney(x.value) : String(x.valueLabel ?? x.value ?? '');
    g.append(el('span', 'k', x.label || ''), el('span', 'v', v));
  }
  return g;
}

export const pct = (v) => Math.max(0, Math.min(1, (Number(v) || 0) / 100));
export const r1 = (v) => (Math.round((Number(v) || 0) * 10) / 10).toFixed(1);
export const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
