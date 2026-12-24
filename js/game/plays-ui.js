// Spikeline Volleyball: play calling and set calling on the HUD.
// - a compact "Play: Base ▾" button between points that opens a chooser of plays,
// - compact set calls beside the court, with the jersey number below each route,
// - the route cue for a human hitter, including automatic middle jumps.
// Reads the game state only; what the player picks goes back through the callbacks.
import { PLAYS, currentPlay, setCallOptions, setCallDirs, routeFor, isPlayId } from '../sim/match.js';

const CSS = `
.sl-plays{position:absolute;inset:0;pointer-events:none;z-index:25;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#FFF4E0;user-select:none;-webkit-user-select:none;
  --ink:var(--sl-ink,#1B1033);--night:var(--sl-night,#2A1B5C);--night2:var(--sl-night2,#3B2A7A);--coral:var(--sl-coral,#FF5A4E);--sun:var(--sl-sun,#FFD23F);
  --teal:var(--sl-teal,#19C3B1);--cream:var(--sl-cream,#FFF4E0);--disp:var(--sl-disp,'Baloo 2',ui-rounded,system-ui,sans-serif)}
.sl-playbtn{position:absolute;top:max(6px,env(safe-area-inset-top));right:calc(max(8px,env(safe-area-inset-right)) + 50px);height:42px;padding:3px 12px 0;border-radius:12px;box-sizing:border-box;
  border:3px solid var(--ink);background:var(--sun);color:var(--ink);font:800 15px/1 var(--disp);letter-spacing:.2px;display:none;align-items:center;gap:5px;
  box-shadow:inset 0 3px 0 rgba(255,244,224,.5),0 4px 0 var(--ink);transition:transform .06s,box-shadow .06s;
  pointer-events:auto;touch-action:manipulation;cursor:pointer;white-space:nowrap;max-width:44vw;overflow:hidden;text-overflow:ellipsis}
.sl-playbtn:active{transform:translateY(4px);box-shadow:inset 0 3px 0 rgba(255,244,224,.5),0 0 0 var(--ink)}
.sl-playbtn.on{display:flex}
.sl-playbtn span{color:var(--ink);background:var(--cream);border-radius:7px;padding:3px 6px 1px;margin-top:-3px}
.sl-chooser{position:absolute;inset:0;display:none;align-items:center;justify-content:center;pointer-events:auto;background:rgba(27,16,51,.6);touch-action:pan-y}
.sl-chooser.on{display:flex}
.sl-chbox{width:min(720px,94vw);max-height:90%;display:flex;flex-direction:column;background:var(--night);border:4px solid var(--ink);border-radius:20px;
  box-shadow:6px 8px 0 var(--ink);overflow:hidden;box-sizing:border-box}
.sl-chhead{display:flex;align-items:center;gap:10px;padding:7px 10px 7px 14px;background:var(--night2);border-bottom:4px solid var(--ink);font:800 20px/1.1 var(--disp);color:var(--cream)}
.sl-chhead small{flex:1;font:700 11px/1.3 system-ui,sans-serif;color:rgba(255,244,224,.75)}
.sl-chx{border:3px solid var(--ink);background:var(--coral);color:var(--cream);border-radius:12px;padding:8px 14px 5px;font:800 15px/1 var(--disp);cursor:pointer;margin-bottom:4px;
  box-shadow:inset 0 3px 0 rgba(255,244,224,.25),0 4px 0 var(--ink);text-shadow:0 2px 0 rgba(27,16,51,.6)}
.sl-chx:active{transform:translateY(4px);box-shadow:0 0 0 var(--ink)}
.sl-chlist{overflow:auto;padding:10px;display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:8px;-webkit-overflow-scrolling:touch}
.sl-chi{text-align:left;border:3px solid var(--ink);background:var(--night2);color:rgba(255,244,224,.85);border-radius:12px;padding:7px 10px 6px;cursor:pointer;
  font:600 11px/1.3 system-ui,sans-serif;touch-action:manipulation;margin-bottom:3px;box-shadow:0 4px 0 var(--ink);transition:transform .06s,box-shadow .06s}
.sl-chi:active{transform:translateY(4px);box-shadow:0 0 0 var(--ink)}
.sl-chi b{display:block;font:800 17px/1.1 var(--disp);color:var(--cream);margin-bottom:1px}
.sl-chi.on{background:var(--sun);color:var(--ink);transform:translateY(3px);box-shadow:0 1px 0 var(--ink)}.sl-chi.on b{color:var(--ink)}
.sl-setpick{position:absolute;top:max(8px,env(safe-area-inset-top));right:calc(max(8px,env(safe-area-inset-right)) + 50px);
  display:none;grid-template-columns:repeat(2,56px);gap:6px;pointer-events:none}
.sl-setpick.on{display:grid}
.sl-spb{height:46px;padding:3px 0 0;border-radius:12px;border:3px solid var(--ink);background:var(--teal);color:var(--ink);box-sizing:border-box;
  font:800 15px/15px var(--disp);cursor:pointer;pointer-events:auto;touch-action:manipulation;white-space:nowrap;box-shadow:inset 0 3px 0 rgba(255,244,224,.35),0 4px 0 var(--ink)}
.sl-spb small{display:block;font:800 10px/12px system-ui,sans-serif;color:rgba(27,16,51,.8)}
.sl-spb.back{background:var(--night2);color:var(--cream)}.sl-spb.back small{color:rgba(255,244,224,.8)}
.sl-spb.on{background:var(--sun);color:var(--ink);transform:translateY(3px);box-shadow:0 1px 0 var(--ink),0 0 0 3px var(--cream)}.sl-spb.on small{color:var(--ink)}
@media (max-height:310px){.sl-setpick{grid-template-columns:repeat(2,48px)}.sl-spb{height:38px}}
@media (orientation:portrait) and (max-width:520px){
  .sl-setpick{right:50%;transform:translateX(50%);grid-template-columns:none;grid-auto-flow:column;grid-auto-columns:clamp(44px,13vw,54px)}
  .sl-spb{height:42px;font-size:13px}
}
.sl-route{position:absolute;left:50%;bottom:calc(max(10px,env(safe-area-inset-bottom)) + 46px);transform:translateX(-50%);max-width:50%;text-align:center;
  font:700 12px/1.3 system-ui,sans-serif;color:var(--sun);background:rgba(27,16,51,.78);padding:4px 10px;border-radius:10px;box-sizing:border-box;display:none}
.sl-route.on{display:block}
`;

const PICK_PHASES = ['pre', 'serve', 'toss', 'dead', 'setbreak'];
const playName = (id) => PLAYS.find((p) => p.id === id)?.name || 'Base';

export function createPlaysUi(root, { onOpen, onClose, onPlay, onCall } = {}) {
  if (!document.getElementById('sl-plays-css')) { const st = document.createElement('style'); st.id = 'sl-plays-css'; st.textContent = CSS; document.head.appendChild(st); }
  const el = document.createElement('div'); el.className = 'sl-plays';
  el.innerHTML = `
    <div class="sl-playbtn" title="Choose your play"></div>
    <div class="sl-setpick" role="group" aria-label="Set to hitter"></div>
    <div class="sl-route"></div>
    <div class="sl-chooser"><div class="sl-chbox">
      <div class="sl-chhead">Choose your play <small></small><button type="button" class="sl-chx">Done</button></div>
      <div class="sl-chlist"></div></div></div>`;
  root.appendChild(el);
  const $ = (s) => el.querySelector(s);
  const pbtn = $('.sl-playbtn'), chooser = $('.sl-chooser'), list = $('.sl-chlist'), note = $('.sl-chhead small');
  const pick = $('.sl-setpick'), route = $('.sl-route');
  let open = false, cur = 'base', pendingPlay = null, picked = null, pickKey = '', rowKey = '', chooserNote = '';
  const out = { play: null, call: null };   // picks waiting to go into the next input

  function stop(e) { e.stopPropagation(); }
  for (const n of [pbtn, chooser, pick]) { n.addEventListener('pointerdown', stop); n.addEventListener('touchstart', stop, { passive: true }); }

  function buildList() {
    list.replaceChildren();
    for (const pl of PLAYS) {
      const b = document.createElement('button'); b.type = 'button'; b.className = `sl-chi${pl.id === (pendingPlay || cur) ? ' on' : ''}`; b.dataset.id = pl.id;
      const nm = document.createElement('b'); nm.textContent = pl.name;
      b.append(nm, pl.desc);
      b.addEventListener('click', () => { pendingPlay = pl.id; out.play = pl.id; onPlay?.(pl.id); buildList(); setTimeout(close, 120); });
      list.appendChild(b);
    }
    note.textContent = chooserNote;
  }
  function openChooser() { if (open) return; open = true; buildList(); chooser.classList.add('on'); onOpen?.(); }
  function close() { if (!open) return; open = false; chooser.classList.remove('on'); onClose?.(); }
  pbtn.addEventListener('click', () => openChooser());
  $('.sl-chx').addEventListener('click', () => close());
  chooser.addEventListener('click', (e) => { if (e.target === chooser) close(); });

  // st: game state, pid: my player (-1 none), myTeam, opts: { online, slow (time scale < 1) }
  function update(st, pid, myTeam, opts = {}) {
    if (!st || myTeam === undefined || myTeam < 0) { hideAll(); return; }
    const id = st.play?.[myTeam];
    if (isPlayId(id) && id !== cur) { cur = id; if (pendingPlay === id) pendingPlay = null; if (open) buildList(); }
    chooserNote = opts.online ? 'The match keeps going online. Your team runs it from the next ball.' : 'The game is paused while you choose.';
    // play button between points and while serving
    const showBtn = PICK_PHASES.includes(st.phase) && st.phase !== 'over';
    pbtn.classList.toggle('on', showBtn || open);
    const nm = playName(pendingPlay || cur);
    const label = `Play: <span></span> ▾`;
    if (pbtn.dataset.k !== nm) { pbtn.dataset.k = nm; pbtn.innerHTML = label; pbtn.querySelector('span').textContent = nm; }
    if (!showBtn && open && opts.online) close();

    const p = pid >= 0 ? st.players[pid] : null;
    // set picker: my set, time slowed down
    const n = st.rally?.next;
    const mySet = p && st.phase === 'rally' && n && n.kind === 'set' && n.pid === pid;
    const k = mySet ? `${st.score}|${st.rally.crossed || 0}|${st.ball.touchTeam}|${st.ball.touches}` : '';
    if (k !== pickKey) { pickKey = k; picked = null; rowKey = ''; }
    const showPick = mySet && (opts.slow || picked) && !p.air;
    if (showPick) {
      const callOpts = setCallOptions(st, pid);
      const rk = callOpts.map((o) => `${o.lane}:${o.hitter}`).join(',') + '|' + picked;
      if (rk !== rowKey) {
        rowKey = rk; pick.replaceChildren();
        for (const o of callOpts) {
          const b = document.createElement('button'); b.type = 'button';
          b.className = `sl-spb${o.back ? ' back' : ''}${picked === o.lane ? ' on' : ''}`;
          b.append(o.call);
          b.setAttribute('aria-label', `${o.call}, #${o.num} ${o.name}`);
          b.setAttribute('aria-pressed', String(picked === o.lane));
          const sm = document.createElement('small'); sm.textContent = `#${o.num}`; b.appendChild(sm);
          b.addEventListener('click', () => { picked = o.lane; out.call = o.lane; onCall?.(o.lane); rowKey = ''; });
          pick.appendChild(b);
        }
      }
    }
    pick.classList.toggle('on', !!showPick);

    let rt = null;
    if (p && p.onCourt && (st.phase === 'rally' || PICK_PHASES.includes(st.phase))) rt = routeFor(st, pid);
    if (rt) {
      const pl = currentPlay(st, p.team);
      const via = st.play?.[p.team] === 'mix' ? ` (setter's choice: ${pl.name})` : '';
      const txt = `Your route: ${rt.name}${via}. ${rt.tip ? rt.tip.charAt(0).toUpperCase() + rt.tip.slice(1) : ''}`;
      if (route.textContent !== txt) route.textContent = txt;
    }
    const receiving = n && ['pass', 'dig', 'leave'].includes(n.kind);
    route.classList.toggle('on', !!rt && !showPick && !receiving);
  }
  function hideAll() { pbtn.classList.remove('on'); pick.classList.remove('on'); route.classList.remove('on'); }

  return {
    el, update, close, isOpen: () => open,
    // picks to put into this frame's input (each goes once)
    takeInput() { const r = {}; if (out.play) r.play = out.play; if (out.call) r.call = out.call; out.play = out.call = null; return r; },
    dirNames(st, pid) { const d = setCallDirs(st, pid); const nm = (l) => (l ? (d.opts.find((o) => o.lane === l)?.call || l) : '—'); return { l: nm(d.l), u: nm(d.u), r: nm(d.r), d: nm(d.d) }; },
    reset() { close(); pendingPlay = null; picked = null; pickKey = ''; rowKey = ''; hideAll(); },
    show(on) { el.style.display = on ? '' : 'none'; if (!on) close(); },
  };
}
