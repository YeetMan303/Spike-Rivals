// Spikeline Volleyball: the game's name and the title wordmark.
// THE NAME LIVES IN ONE PLACE: `var GAME_NAME = ...` on the first line of the boot script in index.html.
// The boot screen, the browser tab title, the title screen and the team builder all read it from there
// (index.html puts it on window.__slBoot.name before any module runs). The fallback below is only used
// when this module runs without index.html (Node tests, tools); keep it equal to the boot constant.
const FALLBACK = 'Spikeline Volleyball';
export const GAME_NAME = String((globalThis.__slBoot && globalThis.__slBoot.name) || FALLBACK);

// Split a name into the wordmark's two coloured halves and its small tag line.
// "Spikeline Volleyball" -> SPIKE | LINE + VOLLEYBALL;  "Spike Rivals" -> SPIKE | RIVALS + VOLLEYBALL.
// (Same rules as nameParts() in index.html's boot script.)
export function nameParts(name = GAME_NAME) {
  const w = String(name).trim().toUpperCase().split(/\s+/).filter(Boolean);
  let tag = 'VOLLEYBALL';
  if (w.length > 1 && w[w.length - 1] === 'VOLLEYBALL') tag = w.pop();
  const main = w.join(' ');
  let a, b, gap = false;
  if (w.length > 1) { a = w[0]; b = w.slice(1).join(' '); gap = true; }
  else if (/^SPIKE./.test(main)) { a = 'SPIKE'; b = main.slice(5); }
  else { const k = Math.ceil(main.length / 2); a = main.slice(0, k); b = main.slice(k); }
  return { a, b, tag, gap };
}

// The title wordmark: two-tone rounded word with an ink outline, the slanted coral/yellow
// "spike line" stripe behind it, the three-panel ball at the stripe's tip and the tag ribbon.
// Styles: .wm in index.html (shared with the boot screen).
export function wordmark(cls = '', name = GAME_NAME) {
  const { a, b, tag, gap } = nameParts(name);
  const root = document.createElement('div');
  root.className = `wm${cls ? ' ' + cls : ''}`;
  root.setAttribute('role', 'img');
  root.setAttribute('aria-label', name);
  root.style.setProperty('--wmk', String(Math.min(1, 9.5 / (a.length + b.length + (gap ? 0.6 : 0))))); // longer names get smaller
  const mk = (c, t) => { const s = document.createElement('span'); s.className = c; if (t !== undefined) s.textContent = t; return s; };
  const word = mk('wm-word');
  word.append(mk('wm-a', a), mk(gap ? 'wm-b gap' : 'wm-b', b));
  root.append(mk('wm-stripe'), mk('wm-ball'), word, mk('wm-tag', tag));
  return root;
}
