// Spikeline Volleyball: synthesized sound (no audio files). unlockAudio() runs on the first tap.
// Routing: sfx bus (ball, whistle, crowd) + music bus (music.js) -> duck -> master -> soft limiter -> speakers.
let ctx = null, chain = null, enabled = true, sfxVol = 0.9, unlocked = false;
const MASTER_LEVEL = 0.9;
const readyCbs = [];
let venue = 'indoor';            // 'indoor' | 'beach': floor sound and crowd bed
let rallyHits = 0, oohAt = 0;    // touches since the serve, for crowd swell and the long-rally "ooh"

// ---------------------------------------------------------------- core
export function buildChain(c) {
  const limiter = c.createDynamicsCompressor();
  limiter.threshold.value = -9; limiter.knee.value = 6; limiter.ratio.value = 12; limiter.attack.value = 0.003; limiter.release.value = 0.18;
  const master = c.createGain(); master.gain.value = enabled ? MASTER_LEVEL : 0;
  master.connect(limiter); limiter.connect(c.destination);
  const sfx = c.createGain(); sfx.gain.value = sfxVol; sfx.connect(master);
  const duck = c.createGain(); duck.connect(master);
  const music = c.createGain(); music.gain.value = 0; music.connect(duck);
  const crowd = c.createGain(); crowd.connect(sfx);
  return { master, limiter, sfx, duck, music, crowd };
}
const noiseCache = new WeakMap();
export function noiseFor(c) {
  let b = noiseCache.get(c);
  if (!b) {
    b = c.createBuffer(1, Math.floor(c.sampleRate * 3), c.sampleRate);
    const d = b.getChannelData(0);
    let p = 0;
    for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; p = 0.97 * p + 0.03 * w; d[i] = w * 0.8 + p * 2.2; }
    let mx = 0; for (let i = 0; i < d.length; i++) mx = Math.max(mx, Math.abs(d[i]));
    for (let i = 0; i < d.length; i++) d[i] /= mx;
    noiseCache.set(c, b);
  }
  return b;
}
/** The live context and buses, or null before the first tap. */
export function audioCore() { return ctx && chain ? { ctx, chain } : null; }
export function onAudioReady(cb) { if (ctx && chain) cb(ctx, chain); else readyCbs.push(cb); }

export function unlockAudio() {
  try {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try { ctx = new AC({ latencyHint: 'playback' }); } catch { ctx = new AC(); }
      chain = buildChain(ctx);
      noiseFor(ctx);
      while (readyCbs.length) { try { readyCbs.shift()(ctx, chain); } catch (e) { console.warn(e); } }
    }
    if (!unlocked) { // iOS: play one silent buffer inside the tap
      const s = ctx.createBufferSource(); s.buffer = ctx.createBuffer(1, 1, 22050); s.connect(ctx.destination); s.start(0);
      unlocked = true;
    }
    if (ctx.state !== 'running' && !document.hidden) ctx.resume().catch(() => {});
  } catch { ctx = null; chain = null; }
}
if (typeof document !== 'undefined') {
  for (const ev of ['touchend', 'pointerup', 'click', 'keydown']) document.addEventListener(ev, () => unlockAudio(), { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    if (document.hidden) ctx.suspend().catch(() => {});
    else ctx.resume().catch(() => {});
  });
}

export function setSound(on) {
  enabled = !!on;
  if (chain) chain.master.gain.setValueAtTime(enabled ? MASTER_LEVEL : 0, ctx.currentTime);
  if (!enabled) setCrowdBed(false);
}
export function soundOn() { return enabled; }
export function setSfxVolume(v) {
  sfxVol = Math.max(0, Math.min(1, +v || 0));
  if (chain) chain.sfx.gain.setTargetAtTime(sfxVol, ctx.currentTime, 0.03);
}
/** Dip the music for a big moment: level (0..1) for hold seconds, then back. */
export function duckMusic(level = 0.6, hold = 0.6) {
  if (!chain) return;
  const g = chain.duck.gain, t = ctx.currentTime;
  g.cancelScheduledValues(t); g.setValueAtTime(g.value, t);
  g.setTargetAtTime(level, t, 0.03); g.setTargetAtTime(1, t + hold, 0.45);
}

// ---------------------------------------------------------------- building blocks
const live = () => ctx && chain && enabled && ctx.state === 'running';
function env(g, t, peak, attack, dur, curve = 'exp') {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(peak, t + attack);
  if (curve === 'exp') g.gain.exponentialRampToValueAtTime(0.0008, t + dur); else g.gain.linearRampToValueAtTime(0, t + dur);
}
function noise(dur, { freq = 1000, q = 1, type = 'bandpass', gain = 0.5, attack = 0.002, delay = 0, to = chain?.sfx, curve, sweep } = {}) {
  if (!live()) return null;
  const t = ctx.currentTime + delay;
  const src = ctx.createBufferSource(); src.buffer = noiseFor(ctx);
  const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
  if (sweep) { f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(sweep, t + dur); }
  const g = ctx.createGain(); env(g, t, gain, attack, dur, curve);
  src.connect(f); f.connect(g); g.connect(to);
  src.start(t, Math.random() * 2); src.stop(t + dur + 0.05);
  return { f, g, t };
}
function tone(freq, dur, { type = 'sine', gain = 0.3, slide = 0, delay = 0, attack = 0.004, to = chain?.sfx } = {}) {
  if (!live()) return;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t + dur);
  const g = ctx.createGain(); env(g, t, gain, attack, dur);
  o.connect(g); g.connect(to); o.start(t); o.stop(t + dur + 0.05);
}
// A crowd of voices: detuned saws through two vowel formants (an "ooh", a "yeah", an "aww").
function voices(dur, { n = 6, lo = 150, hi = 260, glide = 1, f1 = 600, f2 = 1100, gain = 0.2, attack = 0.15, delay = 0 } = {}) {
  if (!live()) return;
  const t = ctx.currentTime + delay;
  const b1 = ctx.createBiquadFilter(); b1.type = 'bandpass'; b1.frequency.value = f1; b1.Q.value = 3;
  const b2 = ctx.createBiquadFilter(); b2.type = 'bandpass'; b2.frequency.value = f2; b2.Q.value = 4;
  const g = ctx.createGain(); env(g, t, gain, attack, dur, 'lin');
  b1.connect(g); b2.connect(g); g.connect(chain.crowd);
  for (let i = 0; i < n; i++) {
    const o = ctx.createOscillator(); o.type = 'sawtooth';
    const f0 = lo + Math.random() * (hi - lo), st = t + Math.random() * 0.12;
    o.frequency.setValueAtTime(f0, t);
    if (glide !== 1) { o.frequency.linearRampToValueAtTime(f0 * glide, t + dur * 0.45); o.frequency.linearRampToValueAtTime(f0 * (glide > 1 ? 1.02 : glide * 0.95), t + dur); }
    o.connect(b1); o.connect(b2); o.start(st); o.stop(t + dur + 0.05);
  }
}
function claps(dur, count, gain = 0.12, delay = 0) {
  for (let i = 0; i < count; i++) noise(0.03, { freq: 1500 + Math.random() * 900, q: 1.4, gain: gain * (0.5 + Math.random() * 0.5), delay: delay + Math.random() * dur, to: chain?.crowd });
}

// ---------------------------------------------------------------- crowd ambience bed
let bed = null, bedVenue = '', bedLevel = 0, bedT = 0;
function setCrowdBed(on) {
  if (!ctx || !chain) return;
  if (on && bed && bedVenue === venue) return;
  if (bed) {
    const old = bed; bed = null;
    old.out.gain.cancelScheduledValues(ctx.currentTime); old.out.gain.setTargetAtTime(0, ctx.currentTime, 0.25);
    setTimeout(() => { try { old.stop(); } catch { /* gone */ } }, 1500);
  }
  if (!on) return;
  bedVenue = venue;
  const out = ctx.createGain(); out.gain.value = 0; out.connect(chain.crowd);
  const nodes = [];
  const src = (off) => { const s = ctx.createBufferSource(); s.buffer = noiseFor(ctx); s.loop = true; s.start(ctx.currentTime, off); nodes.push(s); return s; };
  const lfo = (hz, depth, param) => { const o = ctx.createOscillator(); o.frequency.value = hz; const g = ctx.createGain(); g.gain.value = depth; o.connect(g); g.connect(param); o.start(); nodes.push(o); };
  if (venue === 'beach') { // sea wash + a thinner crowd
    const a = src(0.3), f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 520; const g = ctx.createGain(); g.gain.value = 0.55;
    a.connect(f); f.connect(g); g.connect(out); lfo(0.085, 0.4, g.gain); lfo(0.05, 180, f.frequency);
    const b = src(1.7), f2 = ctx.createBiquadFilter(); f2.type = 'bandpass'; f2.frequency.value = 900; f2.Q.value = 0.8; const g2 = ctx.createGain(); g2.gain.value = 0.35;
    b.connect(f2); f2.connect(g2); g2.connect(out); lfo(0.21, 0.12, g2.gain);
  } else { // arena murmur: two bands with slow, uneven movement
    const a = src(0.1), f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 480; f.Q.value = 0.7; const g = ctx.createGain(); g.gain.value = 0.7;
    a.connect(f); f.connect(g); g.connect(out); lfo(0.13, 0.18, g.gain); lfo(0.31, 0.1, g.gain);
    const b = src(1.4), f2 = ctx.createBiquadFilter(); f2.type = 'bandpass'; f2.frequency.value = 1350; f2.Q.value = 0.9; const g2 = ctx.createGain(); g2.gain.value = 0.32;
    b.connect(f2); f2.connect(g2); g2.connect(out); lfo(0.19, 0.1, g2.gain);
  }
  bed = { out, stop: () => { for (const n of nodes) { try { n.stop(); } catch { /* ok */ } } out.disconnect(); } };
  bedLevel = -1;
}
/** Called every frame by music.js: keeps the crowd bed in step with the match. */
export function setAudioScene({ match = false, beach = false, paused = false, phase = '' } = {}) {
  venue = beach ? 'beach' : 'indoor';
  if (!ctx || !chain) return;
  const want = match && enabled && !paused;
  if (!want) { if (bed) setCrowdBed(false); return; }
  setCrowdBed(true);
  const now = ctx.currentTime;
  if (now - bedT < 0.1 && bedLevel >= 0) return;
  bedT = now;
  let lvl = (beach ? 0.07 : 0.085) + Math.min(rallyHits, 12) * (beach ? 0.006 : 0.012);
  if (phase === 'serve' || phase === 'toss' || phase === 'pre') lvl *= 0.6; // the hush before a serve
  if (Math.abs(lvl - bedLevel) > 0.002) { bed.out.gain.setTargetAtTime(lvl, now, 0.5); bedLevel = lvl; }
}

// ---------------------------------------------------------------- sound effects
export const sfx = {
  hit(kind = 'pass', power = 0.5) {
    if (kind === 'set') return sfx.set();
    if (kind === 'block') return sfx.block(power);
    if (kind === 'tip' || kind === 'dump') return sfx.tip(); // [dump]
    if (kind === 'spike') return sfx.spike(power);
    if (kind === 'serve') return sfx.serve(power);
    return sfx.pass(kind === 'dig');
  },
  serve(power = 0.6) { // hand slap on the ball
    noise(0.004, { type: 'highpass', freq: 3000, gain: 0.5, attack: 0.0005 });
    noise(0.07, { freq: 2200, q: 0.9, gain: 0.35 + power * 0.35 });
    tone(250, 0.12, { gain: 0.25 + power * 0.15, slide: 0.45 });
  },
  pass(dig = false) { // forearm bump: dull and round
    noise(dig ? 0.08 : 0.1, { type: 'lowpass', freq: dig ? 1300 : 900, gain: dig ? 0.55 : 0.42 });
    tone(dig ? 200 : 175, 0.09, { gain: dig ? 0.3 : 0.24, slide: 0.6 });
    if (dig && venue === 'indoor' && Math.random() < 0.6) tone(1700, 0.07, { type: 'triangle', gain: 0.035, slide: 1.4, delay: 0.03 }); // shoe squeak
    if (venue === 'beach' && dig) noise(0.25, { type: 'highpass', freq: 2500, gain: 0.08, attack: 0.01, delay: 0.02 });   // sand spray
  },
  set() { // two fingertip pats
    noise(0.035, { freq: 2400, q: 2, gain: 0.2 });
    noise(0.03, { freq: 2000, q: 2, gain: 0.12, delay: 0.012 });
    tone(420, 0.05, { gain: 0.07, slide: 0.8 });
  },
  spike(power = 0.8) { // the smack: crack + slap + low body
    const p = Math.max(0.3, Math.min(1, power));
    noise(0.005, { type: 'highpass', freq: 2500, gain: 0.7, attack: 0.0005 });
    noise(0.14, { type: 'highpass', freq: 900, gain: 0.35 + p * 0.45 });
    tone(165, 0.17, { gain: 0.3 + p * 0.25, slide: 0.35 });
    if (p > 0.75) tone(60, 0.2, { gain: 0.3, slide: 0.7 });
  },
  tip() { noise(0.04, { freq: 2800, q: 1.8, gain: 0.16 }); tone(520, 0.04, { gain: 0.05 }); },
  block(power = 0.7) { // hands + net rattle
    noise(0.006, { type: 'highpass', freq: 2000, gain: 0.6, attack: 0.0005 });
    noise(0.12, { freq: 750, q: 0.7, gain: 0.55 + power * 0.2 });
    tone(115, 0.16, { gain: 0.38, slide: 0.6 });
    sfx.net(0.5);
  },
  floor() {
    if (venue === 'beach') { // sand: soft thud and a spray of grains
      noise(0.22, { type: 'lowpass', freq: 260, gain: 0.6, attack: 0.008 });
      noise(0.3, { type: 'highpass', freq: 2200, gain: 0.12, attack: 0.015, delay: 0.01 });
      tone(70, 0.12, { gain: 0.18, slide: 0.7 });
    } else { // hardwood: knock with a short boom
      noise(0.006, { type: 'highpass', freq: 1800, gain: 0.55, attack: 0.0005 });
      noise(0.16, { type: 'lowpass', freq: 500, gain: 0.55 });
      tone(118, 0.22, { gain: 0.42, slide: 0.65 });
      noise(0.45, { freq: 240, q: 9, gain: 0.18, attack: 0.003 }); // floor ring
    }
  },
  net(amt = 1) { // cable thump + mesh rattle
    tone(80, 0.25, { gain: 0.2 * amt, slide: 0.8 });
    if (!live()) return;
    const n = noise(0.4, { freq: 1300, q: 1, gain: 0.25 * amt, curve: 'exp' });
    if (n) { const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = 28; const d = ctx.createGain(); d.gain.value = 0.12 * amt; o.connect(d); d.connect(n.g.gain); o.start(n.t); o.stop(n.t + 0.45); }
  },
  whistle(long = false) {
    if (!live()) return;
    for (const [d, len] of long ? [[0, 0.7]] : [[0, 0.22], [0.27, 0.13]]) {
      const t = ctx.currentTime + d;
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 3100; f.Q.value = 3.5;
      const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.11, t + 0.012); g.gain.setValueAtTime(0.11, t + len); g.gain.linearRampToValueAtTime(0, t + len + 0.03);
      const lfo = ctx.createOscillator(); lfo.frequency.value = 33 + Math.random() * 8; const lg = ctx.createGain(); lg.gain.value = 160;
      lfo.connect(lg);
      for (const fr of [2950, 3020]) { const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = fr; lg.connect(o.frequency); o.connect(f); o.start(t); o.stop(t + len + 0.05); }
      const am = ctx.createGain(); am.gain.value = 0.035; lfo.connect(am); am.connect(g.gain); // pea trill
      f.connect(g); g.connect(chain.sfx); lfo.start(t); lfo.stop(t + len + 0.05);
    }
  },
  horn() { // set or match over
    if (!live()) return;
    const t = ctx.currentTime;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1400;
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.13, t + 0.03); g.gain.setValueAtTime(0.13, t + 0.9); g.gain.linearRampToValueAtTime(0, t + 1.05);
    for (const fr of [220, 277.2, 329.6, 110]) { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = fr * (1 + (Math.random() - 0.5) * 0.004); o.connect(f); o.start(t); o.stop(t + 1.1); }
    f.connect(g); g.connect(chain.sfx);
  },
  cheer(big = false) {
    const beach = venue === 'beach', k = beach ? 0.65 : 1;
    const n = noise(big ? 2.6 : 1.5, { freq: 1100, q: 0.45, gain: (big ? 0.38 : 0.22) * k, attack: 0.2, to: chain?.crowd, sweep: 1500, curve: 'lin' });
    if (!n) return;
    voices(big ? 2.2 : 1.3, { n: big ? 8 : 5, lo: 180, hi: 330, glide: 1.12, f1: 750, f2: 1250, gain: (big ? 0.2 : 0.11) * k, attack: 0.12 });
    claps(big ? 2.2 : 1.2, big ? 28 : 12, (big ? 0.14 : 0.1) * k, 0.15);
  },
  groan() {
    voices(1.1, { n: 5, lo: 170, hi: 260, glide: 0.75, f1: 620, f2: 950, gain: 0.1 * (venue === 'beach' ? 0.65 : 1), attack: 0.1 });
    noise(1.0, { freq: 500, q: 0.6, gain: 0.08, attack: 0.15, to: chain?.crowd, sweep: 300, curve: 'lin' });
  },
  ooh() { // long-rally "ooooh"
    voices(1.5, { n: 7, lo: 150, hi: 240, glide: 1.3, f1: 340, f2: 820, gain: venue === 'beach' ? 0.09 : 0.15, attack: 0.3 });
  },
  perfect() { tone(880, 0.09, { gain: 0.1 }); tone(1320, 0.14, { gain: 0.09, delay: 0.07 }); },
  bad() { tone(200, 0.15, { type: 'triangle', gain: 0.11, slide: 0.7 }); },
  click() { tone(1250, 0.035, { type: 'triangle', gain: 0.07, slide: 0.7 }); noise(0.012, { type: 'highpass', freq: 4000, gain: 0.05 }); },
};

// Play sounds for a batch of sim events. myTeam picks cheers vs groans.
export function playEvents(events, myTeam = 0, myPids = []) {
  if (!events?.length) return;
  for (const e of events) { // rally bookkeeping runs even when muted
    if (e.type === 'hit') { rallyHits = e.kind === 'serve' ? 1 : rallyHits + 1; }
    else if (e.type === 'point') rallyHits = 0;
  }
  if (!live()) return;
  let n = 0;
  for (const e of events) {
    if (e.type === 'hit') {
      sfx.hit(e.kind === 'serve' && e.jump && (e.power ?? 0) > 0.6 ? 'spike' : e.kind, e.power ?? 0.5); // [jumpserve] a jump serve smacks like a spike
      if (e.kind === 'serve') oohAt = 0;
      if (e.kind === 'spike' && (e.power ?? 0) > 0.75) duckMusic(0.75, 0.25);
      n++;
    } else if (e.type === 'floor') sfx.floor();
    else if (e.type === 'net') sfx.net();
    else if (e.type === 'whistle') sfx.whistle();
    else if (e.type === 'point') {
      const big = /Kill|Ace|Stuff/.test(e.reason || '');
      if (e.team === myTeam) sfx.cheer(big); else { sfx.groan(); if (big) sfx.cheer(false); }
      if (big) duckMusic(0.45, 1.2);
    } else if (e.type === 'set' || e.type === 'match') { sfx.horn(); sfx.cheer(true); duckMusic(0.4, 2); }
    else if (e.type === 'timing' && myPids.includes(e.pid)) { if (/PERFECT|CRUSHED|IN SYNC/.test(e.label)) sfx.perfect(); else if (/EARLY|LATE|WEAK|MISSED/.test(e.label)) sfx.bad(); }
  }
  if (n && rallyHits >= 9 && rallyHits - oohAt >= 6) { oohAt = rallyHits; sfx.ooh(); }
}
/** Test hook: counters for the headless checks. */
export function audioDebug() { return { state: ctx?.state || 'none', rallyHits, bed: !!bed, bedLevel, venue, sfxVol, enabled }; }
