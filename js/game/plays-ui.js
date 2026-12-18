// Spikeline Volleyball: play calling and set calling on the HUD.
// - a compact "Play: Base ▾" button between points that opens a chooser of plays,
// - the set picker shown while time slows down for a human setter (one big button per hitter),
// - the route cue for a human hitter ("Your route: Back 1 ...") and the JUMP! cue for quicks.
// Reads the game state only; what the player picks goes back through the callbacks.
import { PLAYS, currentPlay, setCallOptions, setCallDirs, routeFor, setContactIn, isPlayId } from '../sim/match.js';

const CSS = `
.sl-plays{position:absolute;inset:0;pointer-events:none;z-index:25;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#fff;user-select:none;-webkit-user-select:none}
.sl-playbtn{position:absolute;top:max(6px,env(safe-area-inset-top));right:calc(max(8px,env(safe-area-inset-right)) + 48px);height:40px;padding:0 12px;border-radius:10px;
  border:1px solid rgba(255,224,138,.6);background:rgba(8,16,28,.78);color:#ffe08a;font:900 13px system-ui,sans-serif;display:none;align-items:center;gap:4px;
  pointer-events:auto;touch-action:manipulation;cursor:pointer;white-space:nowrap;max-width:44vw;overflow:hidden;text-overflow:ellipsis}
.sl-playbtn.on{display:flex}
.sl-playbtn span{color:#fff}
.sl-chooser{position:absolute;inset:0;display:none;align-items:center;justify-content:center;pointer-events:auto;background:rgba(4,10,18,.55);touch-action:pan-y}
.sl-chooser.on{display:flex}
.sl-chbox{width:min(720px,94vw);max-height:92%;display:flex;flex-direction:column;background:rgba(13,27,42,.96);border:1px solid rgba(255,255,255,.16);border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.5)}
.sl-chhead{display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid rgba(255,255,255,.1);font-weight:900;font-size:15px}
.sl-chhead small{flex:1;font-weight:700;font-size:11px;color:#9fc3e8}
.sl-chx{border:1px solid rgba(255,255,255,.25);background:#24405f;color:#fff;border-radius:9px;padding:6px 12px;font:800 13px system-ui,sans-serif;cursor:pointer}
.sl-chlist{overflow:auto;padding:8px;display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:6px;-webkit-overflow-scrolling:touch}
.sl-chi{text-align:left;border:1px solid rgba(255,255,255,.14);background:#18304a;color:#dbe8f7;border-radius:10px;padding:7px 9px;cursor:pointer;font:600 11px system-ui,sans-serif;touch-action:manipulation}
.sl-chi b{display:block;font-size:14px;font-weight:900;color:#fff;margin-bottom:2px}
.sl-chi.on{background:#ffb703;color:#1a1200;border-color:#ffe08a}.sl-chi.on b{color:#1a1200}
.sl-setpick{position:absolute;top:calc(max(6px,env(safe-area-inset-top)) + 46px);left:50%;transform:translateX(-50%);display:none;flex-direction:column;align-items:center;gap:5px;pointer-events:none;width:min(640px,64vw);padding:5px 8px 7px;border-radius:14px;background:rgba(8,16,28,.6);z-index:2}
.sl-setpick.on{display:flex}
.sl-sptitle{font:900 12px system-ui,sans-serif;letter-spacing:1.5px;color:#9fe0ff;text-shadow:0 1px 3px #000}
.sl-sprow{display:flex;flex-wrap:wrap;justify-content:center;gap:6px;pointer-events:auto}
.sl-spb{min-width:96px;padding:9px 12px;border-radius:12px;border:2px solid rgba(255,255,255,.55);background:rgba(20,70,140,.88);color:#fff;font:900 15px system-ui,sans-serif;
  cursor:pointer;touch-action:manipulation;box-shadow:0 3px 10px rgba(0,0,0,.45);white-space:nowrap}
.sl-spb small{display:block;font-weight:700;font-size:10px;color:#cfe8ff}
.sl-spb.back{background:rgba(60,60,120,.88)}
.sl-spb.on{background:#ffb703;color:#1a1200;border-color:#fff}.sl-spb.on small{color:#3a2a00}
.sl-route{position:absolute;left:50%;bottom:calc(max(10px,env(safe-area-inset-bottom)) + 44px);transform:translateX(-50%);max-width:50%;text-align:center;
  font:800 12px system-ui,sans-serif;color:#ffe08a;text-shadow:0 1px 3px #000;display:none}
.sl-route.on{display:block}
.sl-jumpcue{position:absolute;right:calc(max(14px,env(safe-area-inset-right)) + 120px);bottom:calc(max(14px,env(safe-area-inset-bottom)) + 104px);font:900 30px system-ui,sans-serif;
  color:#7dd3ff;text-shadow:0 2px 0 rgba(0,0,0,.6),0 0 14px rgba(60,160,255,.8);display:none;animation:sljc .25s ease-in-out infinite alternate}
.sl-jumpcue.on{display:block}
@keyframes sljc{from{transform:scale(1)}to{transform:scale(1.12)}}
`;

const PICK_PHASES = ['pre', 'serve', 'toss', 'dead', 'setbreak'];
const playName = (id) => PLAYS.find((p) => p.id === id)?.name || 'Base';

export function createPlaysUi(root, { onOpen, onClose, onPlay, onCall } = {}) {
  if (!document.getElementById('sl-plays-css')) { const st = document.createElement('style'); st.id = 'sl-plays-css'; st.textContent = CSS; document.head.appendChild(st); }
  const el = document.createElement('div'); el.className = 'sl-plays';
  el.innerHTML = `
    <div class="sl-playbtn" title="Choose your play"></div>
    <div class="sl-setpick"><div class="sl-sptitle">SLOW MOTION · PICK THE SET, THEN TAP SET ON THE RING</div><div class="sl-sprow"></div></div>
    <div class="sl-route"></div>
    <div class="sl-jumpcue">JUMP!</div>
    <div class="sl-chooser"><div class="sl-chbox">
      <div class="sl-chhead">Choose your play <small></small><button type="button" class="sl-chx">Done</button></div>
      <div class="sl-chlist"></div></div></div>`;
  root.appendChild(el);
  const $ = (s) => el.querySelector(s);
  const pbtn = $('.sl-playbtn'), chooser = $('.sl-chooser'), list = $('.sl-chlist'), note = $('.sl-chhead small');
  const pick = $('.sl-setpick'), ptitle = $('.sl-sptitle'), row = $('.sl-sprow'), route = $('.sl-route'), jcue = $('.sl-jumpcue');
  let open = false, cur = 'base', pendingPlay = null, picked = null, pickKey = '', rowKey = '', chooserNote = '';
  const out = { play: null, call: null };   // picks waiting to go into the next input

  function stop(e) { e.stopPropagation(); }
  for (const n of [pbtn, chooser, row]) { n.addEventListener('pointerdown', stop); n.addEventListener('touchstart', stop, { passive: true }); }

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
    if (k !== pickKey) { pickKey = k; picked = null; }
    const showPick = mySet && (opts.slow || picked) && !p.air;
    if (showPick) {
      const callOpts = setCallOptions(st, pid);
      const rk = callOpts.map((o) => `${o.lane}:${o.hitter}`).join(',') + '|' + picked;
      if (rk !== rowKey) {
        rowKey = rk; row.replaceChildren();
        for (const o of callOpts) {
          const b = document.createElement('button'); b.type = 'button';
          b.className = `sl-spb${o.back ? ' back' : ''}${picked === o.lane ? ' on' : ''}`;
          b.append(o.call);
          const sm = document.createElement('small'); sm.textContent = `#${o.num} ${o.name}`; b.appendChild(sm);
          b.addEventListener('click', () => { picked = o.lane; out.call = o.lane; onCall?.(o.lane); rowKey = ''; });
          row.appendChild(b);
        }
      }
    }
    if (showPick) { const t = picked ? 'CALLED · NOW TAP SET WHEN THE RING CLOSES' : 'SLOW MOTION · PICK THE SET, THEN TAP SET ON THE RING'; if (ptitle.textContent !== t) ptitle.textContent = t; }
    pick.classList.toggle('on', !!showPick);

    // my route as a hitter, and the JUMP! cue for quicks
    let rt = null, jump = false;
    if (p && p.onCourt && (st.phase === 'rally' || PICK_PHASES.includes(st.phase))) rt = routeFor(st, pid);
    if (rt) {
      const pl = currentPlay(st, p.team);
      const via = st.play?.[p.team] === 'mix' ? ` (setter's choice: ${pl.name})` : '';
      const txt = `Your route: ${rt.name}${via}. ${rt.tip ? rt.tip.charAt(0).toUpperCase() + rt.tip.slice(1) : ''}`;
      if (route.textContent !== txt) route.textContent = txt;
      if (rt.quick && st.phase === 'rally' && !p.air && !(st.rally.set && st.rally.set.team === p.team)) {
        const tc = setContactIn(st, p.team);
        if (tc !== null && tc <= 0.38 && tc > -0.12 && n.pid !== pid) jump = true;
      }
    }
    route.classList.toggle('on', !!rt && !showPick);
    jcue.classList.toggle('on', jump);
    return { jump };
  }
  function hideAll() { pbtn.classList.remove('on'); pick.classList.remove('on'); route.classList.remove('on'); jcue.classList.remove('on'); }

  return {
    el, update, close, isOpen: () => open,
    // picks to put into this frame's input (each goes once)
    takeInput() { const r = {}; if (out.play) r.play = out.play; if (out.call) r.call = out.call; out.play = out.call = null; return r; },
    dirNames(st, pid) { const d = setCallDirs(st, pid); const nm = (l) => (l ? (d.opts.find((o) => o.lane === l)?.call || l) : '—'); return { l: nm(d.l), u: nm(d.u), r: nm(d.r), d: nm(d.d) }; },
    reset() { close(); pendingPlay = null; picked = null; pickKey = ''; rowKey = ''; hideAll(); },
    show(on) { el.style.display = on ? '' : 'none'; if (!on) close(); },
  };
}
