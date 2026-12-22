// Spikeline Volleyball: in-game HUD (scoreboard, banners, timing ring, name tag, hints).
import { kitColors } from '../ui/teambuilder.js';

const CSS = `
.sl-hud{position:absolute;inset:0;pointer-events:none;z-index:15;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#fff;
  user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
.sl-score{position:absolute;top:max(6px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);display:flex;align-items:stretch;
  background:rgba(8,16,28,.82);border:1px solid rgba(255,255,255,.18);border-radius:12px;overflow:hidden;box-shadow:0 3px 12px rgba(0,0,0,.4)}
.sl-tm{display:flex;align-items:center;gap:6px;padding:4px 9px;font-weight:900;font-size:15px;letter-spacing:.5px}
.sl-chip{width:10px;height:22px;border-radius:3px}
.sl-pts{font-size:22px;font-weight:900;min-width:28px;text-align:center;font-variant-numeric:tabular-nums}
.sl-mid{display:flex;flex-direction:column;align-items:center;justify-content:center;padding:2px 8px;background:rgba(255,255,255,.07);font-size:10px;font-weight:800;color:#cfe0f5}
.sl-sets{font-size:13px;font-weight:900;color:#ffe08a}
.sl-srv{width:8px;height:8px;border-radius:50%;background:#ffe08a;box-shadow:0 0 6px #ffe08a;visibility:hidden}
.sl-srv.on{visibility:visible}
.sl-call{position:absolute;top:calc(max(6px,env(safe-area-inset-top)) + 46px);left:max(8px,env(safe-area-inset-left));padding:4px 7px;border-radius:7px;
  background:rgba(8,16,28,.86);font:800 11px/14px system-ui,sans-serif;max-width:min(22vw,150px);opacity:0;transition:opacity .12s}
.sl-call.on{opacity:1}
.sl-call.hot{color:#88f6b6}.sl-call.bad{color:#ff998d}
.sl-banner{position:absolute;left:50%;top:34%;transform:translate(-50%,-50%) scale(.8);font-weight:900;font-size:40px;letter-spacing:1px;opacity:0;
  text-shadow:0 3px 0 rgba(0,0,0,.5),0 0 18px rgba(0,0,0,.5);white-space:nowrap;transition:opacity .15s,transform .15s}
.sl-banner.on{opacity:1;transform:translate(-50%,-50%) scale(1)}
.sl-banner.good{color:#7dff9b}.sl-banner.bad{color:#ff8080}.sl-banner.gold{color:#ffe08a}
.sl-banner small{display:block;font-size:16px;text-align:center;color:#fff;letter-spacing:0;margin-top:2px}
.sl-ring{position:absolute;border-radius:50%;border:4px solid #fff;transform:translate(-50%,-50%);display:none;box-shadow:0 0 8px rgba(0,0,0,.5)}
.sl-ring.in{border-color:#5dff86;box-shadow:0 0 16px #5dff86}
.sl-core{position:absolute;width:26px;height:26px;border-radius:50%;border:3px solid rgba(255,255,255,.75);transform:translate(-50%,-50%);display:none}
.sl-tag{position:absolute;transform:translate(-50%,-100%);padding:2px 7px;border-radius:8px;background:rgba(8,16,28,.8);font-size:11px;font-weight:800;white-space:nowrap;display:none}
.sl-tag b{color:#ffe08a}
.sl-hint{position:absolute;left:50%;bottom:max(10px,env(safe-area-inset-bottom));transform:translateX(-50%);max-width:44%;text-align:center;
  font-size:12px;font-weight:700;color:#dbe8f7;text-shadow:0 1px 3px #000;opacity:.9}
.sl-top{position:absolute;top:max(6px,env(safe-area-inset-top));display:flex;gap:6px;pointer-events:auto}
.sl-top.l{left:max(8px,env(safe-area-inset-left))}.sl-top.r{right:max(8px,env(safe-area-inset-right))}
.sl-ib{width:40px;height:40px;border-radius:10px;border:1px solid rgba(255,255,255,.25);background:rgba(8,16,28,.7);color:#fff;font-size:18px;font-weight:900;
  display:flex;align-items:center;justify-content:center;touch-action:manipulation;cursor:pointer}
/* phones held upright: scoreboard on its own row under the pause and Play buttons, hint above the buttons */
@media (orientation:portrait) and (max-width:520px){
  .sl-score{top:calc(max(6px,env(safe-area-inset-top)) + 48px);white-space:nowrap}
  .sl-tm{font-size:13px;padding:3px 7px}.sl-pts{font-size:19px;min-width:24px}.sl-mid{white-space:nowrap}
  .sl-call{top:calc(max(6px,env(safe-area-inset-top)) + 92px);max-width:32vw}
  .sl-hint{bottom:calc(max(10px,env(safe-area-inset-bottom)) + 196px);max-width:86%}
}
.sl-net{position:absolute;top:calc(max(6px,env(safe-area-inset-top)) + 12px);left:calc(max(8px,env(safe-area-inset-left)) + 50px);font-size:11px;font-weight:700;color:#9fc3e8}
@media (orientation:landscape) and (max-width:700px){
  .sl-score{left:46%}.sl-tm{gap:3px;padding:3px 5px;font-size:12px}.sl-mid{padding:2px 5px;white-space:nowrap}
  .sl-pts{font-size:18px;min-width:22px}.sl-chip{width:6px}
  .sl-net{top:calc(max(6px,env(safe-area-inset-top)) + 86px);left:max(8px,env(safe-area-inset-left))}
}
@media (orientation:portrait) and (max-width:520px){.sl-net{top:calc(max(6px,env(safe-area-inset-top)) + 92px);left:auto;right:8px}}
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
    if (t) { tag.style.display = 'block'; tag.style.left = `${t.x}px`; tag.style.top = `${t.y}px`; if (tag.dataset.k !== t.html) { tag.innerHTML = t.html; tag.dataset.k = t.html; } }
    else tag.style.display = 'none';
    if (hint.textContent !== (info.hint || '')) hint.textContent = info.hint || '';
    if (net.textContent !== (info.net || '')) net.textContent = info.net || '';
  }

  return { el, setTeams, flash, callout, update, show(on) { el.style.display = on ? '' : 'none'; }, destroy() { el.remove(); } };
}
