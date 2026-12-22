// Spikeline Volleyball: touch and keyboard controls.
// Left side of the screen: a floating joystick (move, and aim sets, spikes and serves).
// Right side: ACTION (serve / pass / set / spike), JUMP (jump / block), and in full-team mode SWITCH and LOCK.
// poll() returns { sx, sy, action, jump, dive, switch, lock, pause } where sy > 0 means "toward the net";
// the button fields are edges (true once per press).

const CSS = `
.sl-ctl{position:absolute;inset:0;pointer-events:none;z-index:20;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
.sl-ctl *{box-sizing:border-box}
.sl-stickzone{position:absolute;left:0;top:18%;bottom:0;width:46%;pointer-events:auto;touch-action:none}
.sl-stick{position:absolute;width:132px;height:132px;margin:-66px 0 0 -66px;border-radius:50%;
  background:radial-gradient(circle,rgba(255,255,255,.10),rgba(255,255,255,.04));border:2px solid rgba(255,255,255,.28);opacity:.55;transition:opacity .15s}
.sl-stick.on{opacity:1}
.sl-knob{position:absolute;left:50%;top:50%;width:58px;height:58px;margin:-29px 0 0 -29px;border-radius:50%;
  background:rgba(255,255,255,.85);box-shadow:0 2px 10px rgba(0,0,0,.4)}
.sl-dirs{position:absolute;inset:-26px;pointer-events:none;font:800 11px system-ui,sans-serif;color:#ffe08a;text-shadow:0 1px 3px #000;display:none}
.sl-dirs.show{display:block}
.sl-dirs span{position:absolute;white-space:nowrap}
.sl-dirs .u{left:50%;top:0;transform:translate(-50%,-60%)}.sl-dirs .d{left:50%;bottom:0;transform:translate(-50%,60%)}
.sl-dirs .l{left:0;top:50%;transform:translate(-75%,-50%)}.sl-dirs .r{right:0;top:50%;transform:translate(75%,-50%)}
.sl-btns{position:absolute;right:max(14px,env(safe-area-inset-right));bottom:max(14px,env(safe-area-inset-bottom));width:230px;height:220px;pointer-events:none}
.sl-btn{position:absolute;border-radius:50%;pointer-events:auto;touch-action:none;display:flex;align-items:center;justify-content:center;
  font:900 15px system-ui,sans-serif;letter-spacing:.5px;color:#fff;text-shadow:0 1px 2px rgba(0,0,0,.6);border:3px solid rgba(255,255,255,.55);
  box-shadow:0 4px 14px rgba(0,0,0,.45);transition:transform .06s}
.sl-btn.down{transform:scale(.9);filter:brightness(1.3)}
.sl-btn.hot{animation:slhot .5s ease-in-out infinite alternate}
@keyframes slhot{from{box-shadow:0 0 0 0 rgba(255,220,80,.9)}to{box-shadow:0 0 0 12px rgba(255,220,80,0)}}
.sl-act{right:0;bottom:0;width:112px;height:112px;background:radial-gradient(circle at 35% 30%,#ffcf4d,#e08a00)}
.sl-jump{right:122px;bottom:6px;width:86px;height:86px;background:radial-gradient(circle at 35% 30%,#58b6ff,#1c5fd1)}
.sl-dive{right:146px;bottom:103px;width:68px;height:68px;background:radial-gradient(circle at 35% 30%,#27c7cc,#006675);font-size:14px}
.sl-sw{right:4px;bottom:126px;width:62px;height:62px;font-size:11px;background:radial-gradient(circle at 35% 30%,#6ee3a5,#13855a)}
.sl-lock{right:76px;bottom:112px;width:58px;height:58px;font-size:11px;background:radial-gradient(circle at 35% 30%,#b9a7ff,#5b3fd1)}
.sl-lock.on{border-color:#ffe08a;box-shadow:0 0 0 3px rgba(255,224,138,.7)}
.sl-hidden{display:none!important}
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
    </div>`;
  root.appendChild(el);
  const zone = el.querySelector('.sl-stickzone'), stick = el.querySelector('.sl-stick'), knob = el.querySelector('.sl-knob');
  const dirs = el.querySelector('.sl-dirs');
  const btn = {}; el.querySelectorAll('.sl-btn').forEach((b) => (btn[b.dataset.b] = b));
  const edges = { action: false, jump: false, dive: false, switch: false, lock: false, pause: false };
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
    edges.action = edges.jump = edges.dive = edges.switch = edges.lock = edges.pause = false;
    return out;
  }

  return {
    el, poll,
    setTeamMode(on) { btn.switch.classList.toggle('sl-hidden', !on); btn.lock.classList.toggle('sl-hidden', !on); },
    setLocked(on) { btn.lock.classList.toggle('on', !!on); btn.lock.textContent = on ? 'LOCKED' : 'LOCK'; },
    setLabels({ action, jump, actionHot, setDirs, autoJump, aimDirs, canDive }) {
      btn.dive.classList.toggle('sl-hidden', !canDive);
      if (action && btn.action.textContent !== action) btn.action.textContent = action;
      if (jump && btn.jump.textContent !== jump) btn.jump.textContent = jump;
      btn.action.classList.toggle('hot', !!actionHot);
      btn.jump.classList.toggle('sl-hidden', !!autoJump);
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
