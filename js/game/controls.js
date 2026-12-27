// Spikeline Volleyball: touch and keyboard controls.
// Left side of the screen: a floating joystick (move, and aim sets, spikes and serves).
// Right side: ACTION (serve / pass / set / spike), JUMP (jump / block), and in full-team mode SWITCH and LOCK.
// poll() returns { sx, sy, action, jump, dive, switch, lock, pause } where sy > 0 means "toward the net";
// the button fields are edges (true once per press).

const CSS = `
.sl-ctl{position:absolute;inset:0;pointer-events:none;z-index:20;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;
  --ink:var(--sl-ink,#1B1033);--night2:var(--sl-night2,#3B2A7A);--coral:var(--sl-coral,#FF5A4E);--sun:var(--sl-sun,#FFD23F);
  --teal:var(--sl-teal,#19C3B1);--cream:var(--sl-cream,#FFF4E0);--disp:var(--sl-disp,'Baloo 2',ui-rounded,system-ui,sans-serif)}
.sl-ctl *{box-sizing:border-box}
.sl-stickzone{position:absolute;left:0;top:18%;bottom:0;width:46%;pointer-events:auto;touch-action:none}
.sl-stick{position:absolute;width:132px;height:132px;margin:-66px 0 0 -66px;border-radius:50%;
  background:radial-gradient(circle,rgba(27,16,51,.30) 0 55%,rgba(27,16,51,.45) 56%);border:4px solid rgba(255,244,224,.7);
  box-shadow:0 0 0 3px rgba(27,16,51,.55),inset 0 0 0 3px rgba(27,16,51,.4);opacity:.6;transition:opacity .15s}
.sl-stick.on{opacity:1}
.sl-knob{position:absolute;left:50%;top:50%;width:60px;height:60px;margin:-30px 0 0 -30px;border-radius:50%;
  background:radial-gradient(circle at 50% 50%,var(--cream) 0 38%,var(--sun) 39% 58%,var(--cream) 59%);border:4px solid var(--ink);box-shadow:0 5px 0 var(--ink)}
.sl-dirs{position:absolute;inset:-28px;pointer-events:none;font:800 12px/1 var(--disp);letter-spacing:.3px;color:var(--sun);display:none}
.sl-dirs.show{display:block}
.sl-dirs span{position:absolute;white-space:nowrap;background:var(--ink);padding:4px 6px 2px;border-radius:7px}
.sl-dirs span:empty{display:none}
.sl-dirs .u{left:50%;top:0;transform:translate(-50%,-60%)}.sl-dirs .d{left:50%;bottom:0;transform:translate(-50%,60%)}
.sl-dirs .l{left:0;top:50%;transform:translate(-75%,-50%)}.sl-dirs .r{right:0;top:50%;transform:translate(75%,-50%)}
.sl-btns{position:absolute;right:max(14px,env(safe-area-inset-right));bottom:max(18px,env(safe-area-inset-bottom));width:230px;height:220px;pointer-events:none}
/* sticker buttons: ink rim, solid ink drop below, the press sinks onto it */
.sl-btn{position:absolute;border-radius:50%;pointer-events:auto;touch-action:none;display:flex;align-items:center;justify-content:center;
  font:800 16px/1 var(--disp);letter-spacing:.4px;color:var(--cream);padding-top:3px;
  text-shadow:2px 0 0 var(--ink),-2px 0 0 var(--ink),0 2px 0 var(--ink),0 -2px 0 var(--ink),1.5px 1.5px 0 var(--ink),-1.5px 1.5px 0 var(--ink),1.5px -1.5px 0 var(--ink),-1.5px -1.5px 0 var(--ink),0 3px 0 var(--ink);
  border:4px solid var(--ink);box-shadow:inset 0 5px 0 rgba(255,244,224,.3),inset 0 -5px 0 rgba(27,16,51,.22),0 6px 0 var(--ink);transition:transform .05s,box-shadow .05s}
.sl-btn.down{transform:translateY(6px);box-shadow:inset 0 5px 0 rgba(255,244,224,.3),inset 0 -3px 0 rgba(27,16,51,.22),0 0 0 var(--ink);filter:brightness(1.12)}
.sl-btn.hot{animation:slhot .5s ease-in-out infinite alternate}
@keyframes slhot{from{box-shadow:inset 0 5px 0 rgba(255,244,224,.3),inset 0 -5px 0 rgba(27,16,51,.22),0 6px 0 var(--ink),0 0 0 0 rgba(255,210,63,.95)}
  to{box-shadow:inset 0 5px 0 rgba(255,244,224,.3),inset 0 -5px 0 rgba(27,16,51,.22),0 6px 0 var(--ink),0 0 0 11px rgba(255,210,63,0)}}
.sl-btn.hot.down{animation:none}
.sl-act{right:0;bottom:0;width:112px;height:112px;background:var(--coral);font-size:19px}
.sl-jump{right:122px;bottom:6px;width:86px;height:86px;background:var(--teal)}
.sl-dive{right:146px;bottom:103px;width:68px;height:68px;background:var(--sun);font-size:14px}
.sl-sw{right:4px;bottom:126px;width:62px;height:62px;font-size:12px;background:var(--cream);color:var(--ink);text-shadow:none}
.sl-lock{right:76px;bottom:112px;width:58px;height:58px;font-size:12px;background:var(--night2)}
.sl-lock.on{background:var(--sun);box-shadow:inset 0 5px 0 rgba(255,244,224,.4),0 6px 0 var(--ink),0 0 0 3px var(--cream)}
.sl-hidden{display:none!important}
/* [dump] JUMP doubles as DUMP / TIP for the setter; greyed with the reason when a dump isn't allowed */
.sl-btn.dim{filter:grayscale(.85) brightness(.75);font-size:12px;line-height:1.05;text-align:center;white-space:pre-line}
.sl-jump.sb{background:var(--sun);color:var(--ink);text-shadow:none}
/* [jumpserve] serve type chip: two halves, the picked one in sun yellow; tap anywhere on it to switch */
.sl-svt{position:absolute;right:120px;bottom:22px;width:112px;height:52px;pointer-events:auto;touch-action:none;display:flex;
  border:4px solid var(--ink);border-radius:16px;overflow:hidden;background:var(--night2);box-shadow:0 5px 0 var(--ink);
  font:800 14px/1 var(--disp);letter-spacing:.3px;transition:transform .05s,box-shadow .05s}
.sl-svt.down{transform:translateY(5px);box-shadow:0 0 0 var(--ink)}
.sl-svt span{flex:1;display:flex;align-items:center;justify-content:center;padding-top:3px;color:rgba(255,244,224,.72)}
.sl-svt span+span{border-left:3px solid var(--ink)}
.sl-svt span.on{background:var(--sun);color:var(--ink)}
@media (orientation:landscape) and (max-width:700px), (max-height:330px){
  .sl-btns{transform:scale(.82);transform-origin:right bottom}
}
/* phones held upright: smaller buttons so they do not crowd the stick */
@media (orientation:portrait) and (max-width:520px){
  .sl-btns{transform:scale(.82);transform-origin:right bottom}
  .sl-stickzone{width:52%;top:30%}
  .sl-stick{width:116px;height:116px;margin:-58px 0 0 -58px}
}
`;
// resting spot of the stick: clear of a notch or rounded corner on the left
const STICK_LEFT = 'calc(100px + env(safe-area-inset-left, 0px))';

export function createControls(root, { onPause } = {}) {
  if (!document.getElementById('sl-ctl-css')) {
    const st = document.createElement('style'); st.id = 'sl-ctl-css'; st.textContent = CSS; document.head.appendChild(st);
  }
  const el = document.createElement('div'); el.className = 'sl-ctl';
  el.innerHTML = `
    <div class="sl-stickzone"><div class="sl-stick" style="left:${STICK_LEFT};top:70%"><div class="sl-knob"></div>
      <div class="sl-dirs"><span class="u">QUICK</span><span class="d">PIPE</span><span class="l">OUTSIDE</span><span class="r">RIGHT</span></div></div></div>
    <div class="sl-btns">
      <div class="sl-btn sl-act" data-b="action">PASS</div>
      <div class="sl-btn sl-jump" data-b="jump">JUMP</div>
      <div class="sl-btn sl-dive sl-hidden" data-b="dive">DIVE</div>
      <div class="sl-btn sl-sw" data-b="switch">SWITCH</div>
      <div class="sl-btn sl-lock" data-b="lock">LOCK</div>
      <div class="sl-svt sl-hidden" data-b="svt"><span data-t="float">FLOAT</span><span data-t="jump">JUMP</span></div>
    </div>`;
  root.appendChild(el);
  const zone = el.querySelector('.sl-stickzone'), stick = el.querySelector('.sl-stick'), knob = el.querySelector('.sl-knob');
  const dirs = el.querySelector('.sl-dirs');
  const btn = {}; el.querySelectorAll('.sl-btn, .sl-svt').forEach((b) => (btn[b.dataset.b] = b)); // [jumpserve] .sl-svt
  const edges = { action: false, jump: false, dive: false, switch: false, lock: false, pause: false, svt: false }; // [jumpserve] svt
  let diveStick = null;
  const held = { action: false, jump: false };
  let actionStick = null;
  let sx = 0, sy = 0, stickId = null, ox = 0, oy = 0;
  const R = 52;
  const homeStick = () => { stick.style.left = STICK_LEFT; stick.style.top = '70%'; };

  function setKnob(dx, dy) {
    const d = Math.hypot(dx, dy), k = d > R ? R / d : 1;
    dx *= k; dy *= k;
    knob.style.transform = `translate(${dx}px,${dy}px)`;
    sx = dx / R; sy = -dy / R;
    const m = Math.hypot(sx, sy); if (m < 0.12) { sx = 0; sy = 0; }
  }
  zone.addEventListener('pointerdown', (e) => {
    if (stickId !== null) return;
    stickId = e.pointerId; try { zone.setPointerCapture?.(e.pointerId); } catch { /* not a real pointer */ }
    const r = zone.getBoundingClientRect();
    ox = e.clientX; oy = e.clientY;
    stick.style.left = `${e.clientX - r.left}px`; stick.style.top = `${e.clientY - r.top}px`;
    stick.classList.add('on'); setKnob(0, 0); e.preventDefault();
  });
  zone.addEventListener('pointermove', (e) => { if (e.pointerId === stickId) { setKnob(e.clientX - ox, e.clientY - oy); e.preventDefault(); } });
  const end = (e) => { if (e.pointerId !== stickId) return; stickId = null; setKnob(0, 0); stick.classList.remove('on'); homeStick(); };
  zone.addEventListener('pointerup', end); zone.addEventListener('pointercancel', end); zone.addEventListener('lostpointercapture', end);
  zone.addEventListener('contextmenu', (e) => e.preventDefault()); // Android long-press menu
  // app sent to the background mid-press: drop held inputs so nothing sticks on return
  const release = () => { if (stickId !== null) { stickId = null; setKnob(0, 0); stick.classList.remove('on'); homeStick(); }
    for (const k of Object.keys(held)) held[k] = false; Object.values(btn).forEach((b) => b.classList.remove('down')); };
  document.addEventListener('visibilitychange', release);

  for (const [name, b] of Object.entries(btn)) {
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      edges[name] = true; if (name in held) held[name] = true; b.classList.add('down');
      if (name === 'action') actionStick = readStick();
      if (name === 'dive') diveStick = readStick();
      try { b.setPointerCapture?.(e.pointerId); } catch { /* not a real pointer */ }
    });
    const up = () => { if (name in held) held[name] = false; b.classList.remove('down'); };
    b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('lostpointercapture', up);
    b.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // keyboard (for testing on a computer)
  const keys = new Set();
  const kd = (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    const k = e.key.toLowerCase();
    if (keys.has(k)) return; keys.add(k);
    if (k === ' ' || k === 'j' || k === 'enter') { edges.action = true; actionStick = readStick(); e.preventDefault(); }
    else if (k === 'k' || k === 'shift') edges.jump = true;
    else if (k === 'f') { edges.dive = true; diveStick = readStick(); }
    else if (k === 'q' || k === 'tab') { edges.switch = true; e.preventDefault(); }
    else if (k === 'l') edges.lock = true;
    else if (k === 'v') edges.svt = true; // [jumpserve] switch Float / Jump serve
    else if (k === 'escape' || k === 'p') { edges.pause = true; onPause?.(); }
  };
  const ku = (e) => keys.delete(e.key.toLowerCase());
  window.addEventListener('keydown', kd); window.addEventListener('keyup', ku);
  const blur = () => keys.clear(); window.addEventListener('blur', blur);

  function readStick() {
    let kx = 0, ky = 0;
    if (keys.has('a') || keys.has('arrowleft')) kx -= 1;
    if (keys.has('d') || keys.has('arrowright')) kx += 1;
    if (keys.has('w') || keys.has('arrowup')) ky += 1;
    if (keys.has('s') || keys.has('arrowdown')) ky -= 1;
    let ox2 = sx, oy2 = sy;
    if (kx || ky) { const m = Math.hypot(kx, ky); ox2 = kx / m; oy2 = ky / m; }
    return { sx: ox2, sy: oy2 };
  }

  function poll() {
    const out = { ...readStick(), ...edges };
    if (actionStick) {
      out.actionSx = actionStick.sx;
      out.actionSy = actionStick.sy;
      actionStick = null;
    }
    if (diveStick) {
      out.diveSx = diveStick.sx;
      out.diveSy = diveStick.sy;
      diveStick = null;
    }
    edges.action = edges.jump = edges.dive = edges.switch = edges.lock = edges.pause = edges.svt = false; // [jumpserve] svt
    return out;
  }

  return {
    el, poll,
    setTeamMode(on) { btn.switch.classList.toggle('sl-hidden', !on); btn.lock.classList.toggle('sl-hidden', !on); },
    setLocked(on) { btn.lock.classList.toggle('on', !!on); btn.lock.textContent = on ? 'LOCKED' : 'LOCK'; },
    setLabels({ action, jump, actionHot, setDirs, autoJump, aimDirs, canDive, jumpHot, jumpDim, jumpSb, serveChip, serving }) {
      btn.dive.classList.toggle('sl-hidden', !canDive);
      // [jumpserve] serving before the toss: the Float / Jump chip takes the JUMP button's place
      btn.svt.classList.toggle('sl-hidden', !serveChip);
      if (serveChip) for (const sp of btn.svt.children) sp.classList.toggle('on', sp.dataset.t === serveChip);
      if (action && btn.action.textContent !== action) btn.action.textContent = action;
      if (jump && btn.jump.textContent !== jump) btn.jump.textContent = jump;
      btn.action.classList.toggle('hot', !!actionHot);
      btn.jump.classList.toggle('hot', !!jumpHot); btn.jump.classList.toggle('dim', !!jumpDim); btn.jump.classList.toggle('sb', !!jumpSb && !jumpDim); // [dump]
      btn.jump.classList.toggle('sl-hidden', !!autoJump || !!serveChip || !!serving); // [jumpserve] serveChip, serving
      dirs.classList.toggle('show', !!setDirs || !!aimDirs);
      if (aimDirs) this.setDirNames({ u: 'DEEP', d: 'TIP', l: 'LEFT', r: 'RIGHT' });
    },
    // set-call names around the stick (the current play's hitters)
    setDirNames(n) { for (const k of ['u', 'd', 'l', 'r']) { const sp = dirs.querySelector('.' + k); const t = n?.[k] ?? ''; if (sp && sp.textContent !== t) sp.textContent = t; } },
    show(on) { el.style.display = on ? '' : 'none'; },
    // set-direction hints around the stick: { u, d, l, r } texts (beach 2v2), or null for the indoor ones
    setDirLabels(map) {
      const def = { u: 'QUICK', d: 'PIPE', l: 'OUTSIDE', r: 'RIGHT' };
      for (const k of ['u', 'd', 'l', 'r']) { const sp = dirs.querySelector('.' + k); if (sp) sp.textContent = map ? (map[k] ?? '') : def[k]; }
    },
    destroy() { window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku); window.removeEventListener('blur', blur); document.removeEventListener('visibilitychange', release); el.remove(); },
  };
}
