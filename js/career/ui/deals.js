// Spikeline Volleyball: the BRAND DEALS screen, shared by the indoor player (Deals tab), the coach (Office tab: club
// partners + training centre) and the sand tour (Deals tab). Data: getDealsView() from js/career/deals.js (through the
// career or sand API). DOM only; styles in deals.css (loaded on first use). Brand marks are drawn with the same glyph
// function the 3D boards and kit patches use (js/render/textures.js brandMark), so a brand looks the same everywhere.
import { el, card, tag, bar } from './widgets.js';
import { brandMark } from '../../render/textures.js';

let cssDone = false;
function loadCss() {
  if (cssDone || typeof document === 'undefined') return;
  cssDone = true;
  try { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = new URL('./deals.css?v=sand-1', import.meta.url).href; document.head.appendChild(l); } catch { /* styling only */ }
}

/** Brand badge: the brand's colour with its mark (canvas, crisp at 2x). */
export function badge(d, px = 42) {
  const cv = document.createElement('canvas');
  const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
  cv.width = Math.round(px * dpr); cv.height = Math.round(px * dpr);
  cv.style.width = px + 'px'; cv.style.height = px + 'px';
  cv.className = 'dl-badge';
  try {
    const g = cv.getContext('2d'); g.scale(dpr, dpr);
    g.fillStyle = d.colors?.main || '#3B2A7A';
    g.beginPath(); (g.roundRect ? g.roundRect(0, 0, px, px, px * 0.24) : g.rect(0, 0, px, px)); g.fill();
    brandMark(g, d.mark, px / 2, px / 2, px * 0.3, d.colors?.text || '#FFF4E0', d.colors?.main);
  } catch { /* decoration only */ }
  return cv;
}

const KIND_TAG = { first: ['First deal', 'sun'], renewal: ['Renewal', 'teal'], signature: ['Signature line', 'sun'], callup: ['Call-up buzz', 'coral'], tier: ['New tier', 'teal'] };
const HOW = { cut: ['✂️', 'Cut'], walked: ['🚪', 'Walked'], ended: ['🏁', 'Ended'], dropped: ['👋', 'Dropped'] };
const moodFace = (m) => (m >= 75 ? '😀' : m >= 55 ? '🙂' : m >= 35 ? '😐' : '😠');

function termRow(t, active) {
  const r = el('div', `dl-term ${t.kind}${t.paid ? ' paid' : ''}${t.missed ? ' missed' : ''}`);
  r.appendChild(el('span', 'tx', t.text));
  if (active) {
    if (t.paid) r.appendChild(tag('Paid ✓', 'teal'));
    else if (t.missed) r.appendChild(tag('Missed', 'coral'));
    else if (t.kind !== 'event') { const b = bar(t.frac, t.kind === 'key' ? (t.done ? '' : 'coral') : 'hot'); b.classList.add('dl-pbar'); r.append(b, el('span', 'pg', t.progress || '')); }
    else r.appendChild(el('span', 'pg', t.done ? 'Done ✓' : 'Not yet'));
  }
  return r;
}

function dealHead(d, extraTags) {
  return el('div', 'dl-head', [badge(d), el('div', 'dl-name', [el('b', '', d.signature ? `${d.brand} · the ${d.signature.line}` : d.brand),
    el('div', 'cr-tags', [tag(`${d.tierIcon} ${d.tierLabel}`, d.tier === 'signature' ? 'sun' : d.tier === 'global' ? 'coral' : d.tier === 'national' ? 'teal' : 'cream'),
      d.kit ? tag('Club kit', 'sun') : null, tag(d.category, ''), ...(extraTags || [])])])]);
}

/**
 * Render the brand-deal cards into `grid`.
 * dx = { view, mode:'player'|'coach'|'sand', B, modal, toast, act(fn, okText), after() (persist + redraw), fmt,
 *        api: { sign(id), haggle(id, ask), decline(id), drop(id), duty(id, skip), facility() } }
 */
export function renderDeals(dx, grid) {
  loadCss();
  const v = dx.view;
  if (!v) { grid.appendChild(card('Brand deals', [el('p', 'cr-dim', 'Brand deals are not available in this career.')])); return; }
  const { B, act, api } = dx;
  const coach = v.mode === 'coach', sand = v.mode === 'sand';
  const per = sand ? 'stop' : 'week';

  // ---------------------------------------------------------------- your brand: fame, tier ladder, slots
  const pc = card(coach ? 'Club brand' : 'Your brand', [], 'sun dl-brandcard', tag(`${v.tierIcon} ${v.tierLabel}`, 'cream'));
  pc.appendChild(el('div', 'cr-stats', [el('div', 'cr-stat', [el('b', '', coach ? String(v.fans) : v.fansLabel.replace(' followers', '')), el('span', '', coach ? 'fanbase' : 'followers')]),
    el('div', 'cr-stat', [el('b', '', `${v.slots.used}/${v.slots.max}`), el('span', '', 'deal slots')]),
    el('div', 'cr-stat', [el('b', '', v.earnedSeasonLabel), el('span', '', coach ? 'into the club this season' : 'from deals this season')])]));
  const lad = el('div', 'dl-ladder');
  v.ladder.forEach((t, i) => { lad.appendChild(el('span', `dl-rung${t.open ? ' open' : ''}${t.id === v.tier ? ' cur' : ''}`, `${t.icon} ${t.label}`)); if (i < v.ladder.length - 1) lad.appendChild(el('i', 'dl-arrow', '›')); });
  pc.appendChild(lad);
  if (v.next) {
    pc.appendChild(el('div', 'dl-goalhead', `${v.next.icon} ${v.next.label} brands: ${v.next.need === 'all' ? 'you need all of these' : 'any one of these opens them'}`));
    pc.appendChild(el('div', 'dl-goals', v.next.goals.map((g) => el('span', `dl-goal${g.done ? ' done' : ''}`, `${g.done ? '✓' : '○'} ${g.text}`))));
  } else pc.appendChild(el('div', 'dl-goalhead', '✨ The top of the ladder: the biggest brands want you.'));
  grid.appendChild(pc);

  // ---------------------------------------------------------------- offers
  const oc = card(coach ? 'Partner offers' : 'Brand offers', [], v.offers.length ? 'teal' : 'dl-quiet', v.offers.length ? tag(`${v.offers.length} new`, 'sun') : '');
  for (const o of v.offers) {
    const k = o.signature ? null : KIND_TAG[o.kind]; // the tier tag already says Signature line
    const box = el('div', `dl-deal offer${o.signature ? ' sig' : ''}`, [dealHead(o, k ? [tag(k[0], k[1])] : [])]);
    box.appendChild(el('div', 'dl-money', [el('b', '', `${o.perSeasonLabel}`), el('span', '', ` a season · ${o.seasons} season${o.seasons > 1 ? 's' : ''}${o.signature ? ' · + royalties' : ''}`)]));
    if (o.note) box.appendChild(el('div', 'dl-note', `“${o.note}”`));
    box.appendChild(el('div', 'dl-duty', o.dutyText));
    for (const t of o.terms) box.appendChild(termRow(t, false));
    if (o.conflict) box.appendChild(el('div', 'dl-warn', '⚠ ' + o.conflict));
    box.appendChild(el('div', 'dl-exp', o.expiresIn <= 1 ? 'Expires soon' : `Expires in ${o.expiresIn} ${per}s`));
    const hag = B(o.final ? 'Final offer' : 'Haggle 💬', 'small blue', () => haggleSheet(dx, o));
    if (!o.canHaggle) { hag.disabled = true; hag.title = o.kind === 'first' ? 'A first deal is take it or leave it' : 'Final offer'; }
    box.appendChild(el('div', 'cr-acts', [B('Sign ✍️', 'small primary', () => act(() => api.sign(o.id), (r) => r?.text || `Signed with ${o.brand}`)), hag,
      B('No thanks', 'small ghost', () => act(() => api.decline(o.id)))]));
    if (o.kind === 'first') box.appendChild(el('div', 'dl-note', 'First deals are take it or leave it. Do the work and the next brand will talk terms.'));
    oc.appendChild(box);
  }
  if (!v.offers.length) {
    oc.appendChild(el('div', 'dl-radar', [el('b', '', '📡 Brand radar'), el('p', 'cr-dim', v.hint)]));
    if (v.next) oc.appendChild(el('p', 'cr-dim', `Bigger names (${v.next.label.toLowerCase()}) call when you reach: ${v.next.goals.filter((g) => !g.done).map((g) => g.text).join(v.next.need === 'all' ? ' and ' : ' or ')}.`));
  }
  grid.appendChild(oc);

  // ---------------------------------------------------------------- this week's brand work
  if (!coach || v.duties.length) {
    const wc = card(sand ? 'Brand work before the next stop' : 'This week\u2019s brand work', [], '', v.duties.length ? tag(coach ? `${v.duties.filter((x) => !x.skip).length} drill${v.duties.length > 1 ? 's' : ''}` : `-${v.energyCost} energy`, v.energyCost >= 6 ? 'coral' : 'cream') : '');
    for (const x of v.duties) {
      const cost = [x.energy ? `-${x.energy} energy` : '', x.train ? `-${Math.round(x.train * 100)}% training` : '', x.drill ? `-${x.drill} drill` : ''].filter(Boolean).join(', ');
      const r = el('div', `dl-dutyrow${x.skip ? ' skip' : ''}`, [el('span', 'ic', x.icon), el('div', 'grow', [el('b', '', `${x.brand}: ${x.label}`), el('span', '', x.skip ? 'Skipping: the brand will be upset' : cost || 'Quick and easy')])]);
      r.appendChild(dx.S([['do', 'Do it'], ['skip', 'Skip']], x.skip ? 'skip' : 'do', (k) => act(() => api.duty(x.dealId, k === 'skip'), (res) => res?.text)));
      wc.appendChild(r);
    }
    if (!v.duties.length) wc.appendChild(el('p', 'cr-dim', v.deals.length ? `Nothing due this ${per}. Rest up.` : 'Sign a deal and the brand will book you for posts, appearances and shoots. They cost energy and some practice time.'));
    else if (v.trainCut) wc.appendChild(el('p', 'cr-dim', `Shoots eat practice: ${v.trainCut}% less training this ${per}.`));
    grid.appendChild(wc);
  }

  // ---------------------------------------------------------------- your deals
  const ac = card(coach ? 'Club partners' : 'Your deals', [], '', tag(`${v.deals.length} active`, 'cream'));
  for (const d of v.deals) {
    const box = el('div', `dl-deal${d.signature ? ' sig' : ''}`, [dealHead(d)]);
    box.appendChild(el('div', 'dl-money', [el('b', '', d.perSeasonLabel), el('span', '', ` a season · ${d.seasonsLeft} season${d.seasonsLeft === 1 ? '' : 's'} left · earned ${d.earnedLabel}${d.signature ? ` (royalties ${d.royaltyLabel})` : ''}`)]));
    const mood = el('div', 'dl-mood', [el('span', '', `${moodFace(d.mood)} ${d.moodLabel}`), bar(d.mood / 100, d.mood < 35 ? 'coral' : d.mood < 55 ? 'sun' : '')]);
    box.appendChild(mood);
    box.appendChild(el('div', 'dl-duty', d.dutyText));
    for (const t of d.terms) box.appendChild(termRow(t, true));
    box.appendChild(el('div', 'cr-acts', [B('Drop', 'small ghost', () => dx.modal(`Drop ${d.brand}?`, (body, close) => {
      body.appendChild(el('p', '', `The money stops now${coach ? '' : ' and it costs a little reputation'}. ${d.brand} will not come back for a while.`));
      body.appendChild(el('div', 'cr-acts', [B('Drop the deal', 'red', () => { close(); act(() => api.drop(d.id), 'Deal ended'); }), B('Keep it', 'ghost', () => close())]));
    }))]));
    ac.appendChild(box);
  }
  if (!v.deals.length) ac.appendChild(el('p', 'cr-dim', coach ? 'No partners yet. A kit sponsor puts its name on your shirts and money in the budget.' : 'No deals yet. Sign one and its colours show up on you in the match.'));
  grid.appendChild(ac);

  // ---------------------------------------------------------------- coach: the training centre
  if (coach && v.facility) {
    const f = v.facility;
    const fc = card('Training centre', [], '', tag(`Level ${f.level}/3`, 'cream'));
    fc.appendChild(el('p', '', `${f.label}${f.boost ? `: +${Math.round(f.boost * 100)}% training gains for the whole roster.` : '. Deal money pays for better facilities.'}`));
    fc.appendChild(bar(f.level / 3, 'hot', null, true));
    if (f.next) fc.appendChild(el('div', 'cr-acts', [B(`Build: ${f.next.label} · ${f.next.priceLabel}`, 'small green', () => act(() => api.facility(), (r) => r?.text))]));
    fc.appendChild(el('p', 'cr-dim', `Club cash ${f.cashLabel}.`));
    grid.appendChild(fc);
  }

  // ---------------------------------------------------------------- history
  if (v.history.length) {
    const hc = card('Deal history', [], 'dl-quiet');
    for (const h of v.history) {
      const k = HOW[h.how] || ['•', h.how];
      hc.appendChild(el('div', `dl-hist ${h.how}`, [el('span', 'ic', k[0]), el('div', 'grow', [el('b', '', `${h.brand} · ${k[1]}`), el('span', '', `Season ${h.season}${h.why ? ': ' + h.why : ''} · earned ${dx.fmt(h.earned || 0)}`)])]));
    }
    grid.appendChild(hc);
  }
}

/** The haggling sheet: three asks, the brand's answer, sign from here. */
function haggleSheet(dx, offer) {
  const { B, api } = dx;
  dx.modal(`Talk terms with ${offer.brand}`, (body, close) => {
    let cur = offer;
    let changed = false;
    const draw = (msg, outcome) => {
      body.innerHTML = '';
      body.appendChild(el('div', 'dl-deal offer', [dealHead(cur), el('div', 'dl-money', [el('b', '', cur.perSeasonLabel), el('span', '', ` a season · ${cur.seasons} season${cur.seasons > 1 ? 's' : ''}`)]), el('div', 'dl-duty', cur.dutyText)]));
      if (msg) body.appendChild(el('div', `dl-answer ${outcome}`, [el('b', '', { accepted: '🤝 Deal!', middle: '↔️ Halfway', firm: '🧱 No move', walked: '🚪 They walked' }[outcome] || ''), el('span', '', msg)]));
      if (outcome === 'walked') { body.appendChild(el('div', 'cr-acts', [B('Oh well', 'ghost', () => { close(); dx.after(); })])); return; }
      body.appendChild(el('p', 'cr-dim dl-askhint', cur.final ? 'That is their final offer.' : 'Push for one thing: they may agree, meet you halfway, hold firm or walk away. Two asks at most.'));
      body.appendChild(el('div', 'cr-acts dl-asks', [
        !cur.final ? B('💰 More money', 'small blue', () => ask('money')) : null,
        !cur.final && cur.seasons > 1 ? B('⏳ Shorter deal', 'small blue', () => ask('shorter')) : null,
        !cur.final && cur.duty && cur.duty.every ? B('🪶 Lighter duties', 'small blue', () => ask('lighter')) : null,
        B('Sign ✍️', 'small primary', () => { close(); dx.act(() => api.sign(cur.id), (r) => r?.text || `Signed with ${cur.brand}`); }),
        B('Think it over', 'small ghost', () => { close(); if (changed) dx.after(); }),
      ].filter(Boolean)));
    };
    const ask = (what) => {
      let r;
      try { r = api.haggle(cur.id, what); } catch (e) { console.error(e); return; }
      if (!r || r.ok === false) { dx.toast(r?.reason || 'Not possible'); return; }
      changed = true;
      dx.persist();
      if (r.offer) cur = r.offer;
      draw(r.text, r.outcome);
    };
    draw();
  }, { onClose: () => { /* redraw happens on the buttons */ } });
}
