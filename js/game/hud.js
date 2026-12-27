// Spikeline Volleyball: in-game HUD (scoreboard, banners, timing ring, name tag, hints).
import { kitColors } from '../ui/teambuilder.js';

const CSS = `
.sl-hud{position:absolute;inset:0;pointer-events:none;z-index:15;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#FFF4E0;
  --ink:var(--sl-ink,#1B1033);--night:var(--sl-night,#2A1B5C);--night2:var(--sl-night2,#3B2A7A);--coral:var(--sl-coral,#FF5A4E);--sun:var(--sl-sun,#FFD23F);
  --teal:var(--sl-teal,#19C3B1);--cream:var(--sl-cream,#FFF4E0);--disp:var(--sl-disp,'Baloo 2',ui-rounded,system-ui,sans-serif);
  user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
/* score bug: ink panel, team colour chips, big rounded numbers, the spike-line stripe in the middle */
.sl-score{position:absolute;top:max(6px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);display:flex;align-items:stretch;
  background:var(--ink);border:3px solid var(--ink);border-radius:14px;overflow:hidden;box-shadow:0 0 0 2px rgba(255,244,224,.22),0 5px 0 rgba(27,16,51,.55)}
.sl-tm{display:flex;align-items:center;gap:6px;padding:3px 9px 0;font:800 17px/1 var(--disp);letter-spacing:.5px;color:var(--cream)}
.sl-chip{width:12px;height:24px;border-radius:3px;border:2px solid var(--cream);transform:skewX(-20deg);margin-top:-3px;box-sizing:border-box}
.sl-pts{font:800 27px/1 var(--disp);min-width:34px;padding:5px 5px 0;margin:3px 0;text-align:center;font-variant-numeric:tabular-nums;
  color:var(--ink);background:var(--cream);border-radius:9px;display:flex;align-items:center;justify-content:center;box-sizing:border-box}
.sl-mid{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:3px 16px 1px;margin:0 3px;min-width:44px;
  background:linear-gradient(180deg,var(--sun) 0 52%,var(--coral) 52%);clip-path:polygon(18% 0,100% 0,82% 100%,0 100%);
  font:800 10px/1 var(--disp);letter-spacing:.6px;color:var(--ink)}
.sl-sets{font:800 15px/1 var(--disp);color:var(--ink);padding-top:2px}
.sl-mid .setno{padding-top:2px}
.sl-srv{width:13px;height:13px;border-radius:50%;box-sizing:border-box;border:2px solid var(--cream);margin-top:-3px;
  background:conic-gradient(from 30deg,var(--cream) 0 33.3%,var(--coral) 0 66.6%,var(--sun) 0);visibility:hidden}
.sl-srv.on{visibility:visible}
.sl-call{position:absolute;top:calc(max(6px,env(safe-area-inset-top)) + 52px);left:max(8px,env(safe-area-inset-left));padding:6px 9px 3px;border-radius:10px;
  background:var(--cream);color:var(--ink);border:3px solid var(--ink);box-shadow:0 3px 0 var(--ink);transform:rotate(-3deg);
  font:800 13px/15px var(--disp);letter-spacing:.3px;max-width:min(24vw,160px);opacity:0;transition:opacity .12s}
.sl-call.on{opacity:1}
.sl-call.hot{background:var(--teal);color:var(--ink)}.sl-call.bad{background:var(--coral);color:var(--cream)}
/* big moment banner: rounded type with an ink outline over an ink band with coral and yellow edges */
.sl-banner{position:absolute;left:50%;top:34%;transform:translate(-50%,-50%) rotate(-4deg) scale(.7);font:800 46px/1 var(--disp);letter-spacing:.5px;opacity:0;
  isolation:isolate;padding:.12em .5em 0;white-space:nowrap;text-align:center;transition:opacity .15s,transform .18s cubic-bezier(.2,1.6,.4,1);
  text-shadow:.05em 0 0 var(--ink),-.05em 0 0 var(--ink),0 .05em 0 var(--ink),0 -.05em 0 var(--ink),.036em .036em 0 var(--ink),-.036em .036em 0 var(--ink),
    .036em -.036em 0 var(--ink),-.036em -.036em 0 var(--ink),.02em .1em 0 var(--ink)}
.sl-banner::before{content:'';position:absolute;z-index:-1;left:0;right:0;top:.22em;height:.66em;background:var(--ink);transform:skewX(-20deg);border-radius:.08em;
  box-shadow:0 -.1em 0 var(--coral),0 .1em 0 var(--sun)}
.sl-banner.on{opacity:1;transform:translate(-50%,-50%) rotate(-4deg) scale(1)}
.sl-banner.good{color:var(--sun)}.sl-banner.bad{color:var(--coral)}.sl-banner.gold{color:var(--cream)}
.sl-banner small{display:block;width:max-content;max-width:80vw;margin:.5em auto 0;padding:5px 10px 4px;border-radius:9px;background:rgba(27,16,51,.86);
  font:700 14px/1.2 system-ui,sans-serif;letter-spacing:0;color:var(--cream);text-shadow:none;white-space:normal}
.sl-ring{position:absolute;border-radius:50%;border:4px solid var(--cream);transform:translate(-50%,-50%);display:none;box-shadow:0 0 0 2px var(--ink),inset 0 0 0 2px var(--ink)}
.sl-ring.in{border-color:var(--sun);box-shadow:0 0 0 2px var(--ink),inset 0 0 0 2px var(--ink),0 0 18px var(--sun)}
.sl-core{position:absolute;width:26px;height:26px;border-radius:50%;border:3px dashed var(--cream);transform:translate(-50%,-50%);display:none;opacity:.85}
.sl-tag{position:absolute;transform:translate(-50%,calc(-100% - 7px));padding:2px 6px 0;border-radius:7px;background:var(--ink);opacity:.8;border:1.5px solid rgba(255,244,224,.8);
  font:800 9.5px/1.15 var(--disp);letter-spacing:.2px;color:var(--cream);white-space:nowrap;display:none} /* [nametag] smaller */
.sl-tag.mini{padding:1px 5px 0;font-size:9px;opacity:.72} /* [nametag] number only during play */
.sl-tag::after{content:'';position:absolute;left:50%;bottom:-5px;margin-left:-4px;border:4px solid transparent;border-top-color:rgba(255,244,224,.8);border-bottom:0} /* [nametag] */
.sl-tag b{color:var(--sun)}
.sl-hint{position:absolute;left:50%;bottom:max(10px,env(safe-area-inset-bottom));transform:translateX(-50%);max-width:44%;text-align:center;
  font-size:12.5px;line-height:1.3;font-weight:700;color:var(--cream);background:rgba(27,16,51,.72);padding:4px 10px;border-radius:10px;box-sizing:border-box}
.sl-hint:empty{display:none}
.sl-top{position:absolute;top:max(6px,env(safe-area-inset-top));display:flex;gap:6px;pointer-events:auto}
.sl-top.l{left:max(8px,env(safe-area-inset-left))}.sl-top.r{right:max(8px,env(safe-area-inset-right))}
.sl-ib{width:42px;height:42px;border-radius:12px;border:3px solid var(--ink);background:var(--night2);color:var(--cream);font:800 19px/1 var(--disp);
  display:flex;align-items:center;justify-content:center;touch-action:manipulation;cursor:pointer;box-sizing:border-box;padding-top:3px;
  box-shadow:inset 0 3px 0 rgba(255,244,224,.22),0 4px 0 var(--ink);text-shadow:0 2px 0 rgba(27,16,51,.6);transition:transform .06s,box-shadow .06s}
.sl-ib:active{transform:translateY(4px);box-shadow:inset 0 3px 0 rgba(255,244,224,.22),0 0 0 var(--ink)}
/* phones held upright: scoreboard on its own row under the pause and Play buttons, hint above the buttons */
@media (orientation:portrait) and (max-width:520px){
  .sl-score{top:calc(max(6px,env(safe-area-inset-top)) + 52px);white-space:nowrap}
  .sl-tm{font-size:14px;padding:3px 7px 0}.sl-pts{font-size:22px;min-width:28px}.sl-mid{white-space:nowrap;padding:3px 13px 1px}
  .sl-call{top:calc(max(6px,env(safe-area-inset-top)) + 100px);max-width:32vw}
  .sl-hint{bottom:calc(max(10px,env(safe-area-inset-bottom)) + 196px);max-width:86%}
}
.sl-net{position:absolute;top:calc(max(6px,env(safe-area-inset-top)) + 13px);left:calc(max(8px,env(safe-area-inset-left)) + 52px);
  font:700 11px/1.2 system-ui,sans-serif;color:var(--teal);background:rgba(27,16,51,.78);padding:3px 7px;border-radius:7px}
.sl-net:empty{display:none}
@media (orientation:landscape) and (max-width:700px){
  .sl-score{left:46%}.sl-tm{gap:4px;padding:3px 6px 0;font-size:14px}.sl-mid{padding:2px 12px 0;white-space:nowrap;min-width:38px}
  .sl-pts{font-size:22px;min-width:28px}.sl-chip{width:9px}
  .sl-net{top:calc(max(6px,env(safe-area-inset-top)) + 92px);left:max(8px,env(safe-area-inset-left))}
}
@media (orientation:portrait) and (max-width:520px){.sl-net{top:calc(max(6px,env(safe-area-inset-top)) + 100px);left:auto;right:8px}}
`;

// True when this page can go full screen. iPhone Safari and the in-app viewers have no element
// Fullscreen API (or block it in their frame), so the full screen buttons are hidden there.
export function canFullscreen() {
  try {
    const d = document, r = d.documentElement;
    if (d.fullscreenElement || d.webkitFullscreenElement) return true;
    if (matchMedia?.('(display-mode: fullscreen), (display-mode: standalone)').matches) return false; // already an installed app
    if (!(r.requestFullscreen || r.webkitRequestFullscreen)) return false;
    const en = d.fullscreenEnabled ?? d.webkitFullscreenEnabled;
    return en !== false;
  } catch { return false; }
}

export function createHud(root, { onPause, onFullscreen } = {}) {
  if (!document.getElementById('sl-hud-css')) { const st = document.createElement('style'); st.id = 'sl-hud-css'; st.textContent = CSS; document.head.appendChild(st); }
  const el = document.createElement('div'); el.className = 'sl-hud';
  el.innerHTML = `
    <div class="sl-score">
      <div class="sl-tm"><span class="sl-chip a"></span><span class="na"></span><span class="sl-srv sa"></span></div>
      <div class="sl-pts pa">0</div>
      <div class="sl-mid"><span class="sl-sets">0 - 0</span><span class="setno">SET 1</span></div>
      <div class="sl-pts pb">0</div>
      <div class="sl-tm"><span class="sl-srv sb"></span><span class="nb"></span><span class="sl-chip b"></span></div>
    </div>
    <div class="sl-call"></div>
    <div class="sl-banner"></div>
    <div class="sl-ring"></div><div class="sl-core"></div>
    <div class="sl-tag"></div>
    <div class="sl-hint"></div>
    <div class="sl-net"></div>
    <div class="sl-top l"><div class="sl-ib pause" title="Pause">II</div></div>
    <div class="sl-top r"><div class="sl-ib fs" title="Full screen">⛶</div></div>`;
  root.appendChild(el);
  const $ = (s) => el.querySelector(s);
  const call = $('.sl-call'), banner = $('.sl-banner'), ring = $('.sl-ring'), core = $('.sl-core'), tag = $('.sl-tag'), hint = $('.sl-hint'), net = $('.sl-net');
  $('.pause').addEventListener('click', () => onPause?.());
  $('.fs').addEventListener('click', () => onFullscreen?.());
  if (!canFullscreen()) $('.sl-top.r').style.display = 'none';
  let bannerT = 0, callT = 0, lastScore = '';

  function setTeams(teams) {
    const ka = kitColors(teams[0]), kb = kitColors(teams[1]);
    $('.sl-chip.a').style.background = ka.primary || teams[0].colors.primary;
    $('.sl-chip.b').style.background = kb.primary || teams[1].colors.primary;
    $('.na').textContent = teams[0].abbr; $('.nb').textContent = teams[1].abbr;
  }
  function flash(text, tone = 'gold', sub = '', dur = 1.1) {
    banner.className = `sl-banner on ${tone}`;
    banner.innerHTML = '';
    banner.append(text);
    if (sub) { const s = document.createElement('small'); s.textContent = sub; banner.append(s); }
    bannerT = dur;
  }
  function callout(text, tone = 'info', dur = 1) {
    call.textContent = text;
    call.className = 'sl-call on ' + (tone === 'good' ? 'hot' : tone === 'bad' ? 'bad' : '');
    callT = dur;
  }

  function update(dt, st, info) {
    const key = `${st.score}|${st.sets}|${st.setNo}|${st.serving}`;
    if (key !== lastScore) {
      lastScore = key;
      $('.pa').textContent = st.score[0]; $('.pb').textContent = st.score[1];
      $('.sl-sets').textContent = `${st.sets[0]} - ${st.sets[1]}`;
      $('.setno').textContent = st.phase === 'over' ? 'FINAL' : `SET ${st.setNo}`;
      $('.sa').classList.toggle('on', st.serving === 0); $('.sb').classList.toggle('on', st.serving === 1);
    }
    if (bannerT > 0) { bannerT -= dt; if (bannerT <= 0) banner.className = 'sl-banner'; }
    if (callT > 0) { callT -= dt; if (callT <= 0) call.className = 'sl-call'; }
    // timing ring around the ball
    const r = info.ring;
    if (r) {
      ring.style.display = core.style.display = 'block';
      const size = 26 + Math.max(0, r.t) * 110;
      ring.style.width = ring.style.height = `${size}px`;
      ring.style.left = core.style.left = `${r.x}px`; ring.style.top = core.style.top = `${r.y}px`;
      ring.classList.toggle('in', Math.abs(r.t) <= 0.06);
    } else { ring.style.display = core.style.display = 'none'; }
    const t = info.tag;
    if (t) { tag.classList.toggle('mini', !!t.mini); tag.style.display = 'block'; // [nametag]
      tag.style.left = `${t.x}px`; tag.style.top = `${t.y - 20}px`; if (tag.dataset.k !== t.html) { tag.innerHTML = t.html; tag.dataset.k = t.html; } } // [chars] lifted 20px so the 3D "you" chevron above the head stays visible
    else tag.style.display = 'none';
    if (hint.textContent !== (info.hint || '')) hint.textContent = info.hint || '';
    if (net.textContent !== (info.net || '')) net.textContent = info.net || '';
  }

  return { el, setTeams, flash, callout, update, show(on) { el.style.display = on ? '' : 'none'; }, destroy() { el.remove(); } };
}
