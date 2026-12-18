// Spikeline Volleyball: music. Four original tracks synthesized live with WebAudio (no audio files),
// plus "My songs": audio files the player picks on their own device, kept in IndexedDB on that device.
// Notes are scheduled ahead on the AudioContext clock (lookahead), so frame hitches don't stutter the beat.
import { onAudioReady, audioCore, noiseFor, setAudioScene, setSfxVolume } from './audio.js';

export const AUDIO_DEFAULTS = { music: true, musicVol: 0.6, sfxVol: 0.9, musicSrc: 'builtin', track: 'auto' };

// ---------------------------------------------------------------- instruments
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
const stats = { notes: 0, nodes: 0, steps: 0, players: 0 };

function makeKit(ctx, out, { delaySteps = 3, stepDur = 0.125, wet = 0.22 } = {}) {
  const nb = noiseFor(ctx);
  const G = (v, to) => { const g = ctx.createGain(); g.gain.value = v; if (to) g.connect(to); return g; };
  const F = (type, f, q, to) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; if (q !== undefined) b.Q.value = q; if (to) b.connect(to); return b; };
  const drums = G(1, out);
  const hatHP = F('highpass', 7200, 0.7, drums);
  const snHP = F('highpass', 900, 0.7, drums);
  const clapBP = F('bandpass', 1500, 1.1, drums);
  const shakBP = F('bandpass', 6500, 1.4, drums);
  const crashHP = F('highpass', 4500, 0.5, drums);
  const delay = ctx.createDelay(1.5); delay.delayTime.value = Math.min(1.4, delaySteps * stepDur);
  const fb = G(0.3); const wetG = G(wet, out); const dLP = F('lowpass', 3200, 0.5);
  delay.connect(dLP); dLP.connect(fb); fb.connect(delay); dLP.connect(wetG);
  const send = G(1, delay);
  const leadBus = G(1, out); leadBus.connect(send);
  const padBus = G(1, out); const padSend = G(0.35, send); padBus.connect(padSend);
  const count = (n) => { stats.notes++; stats.nodes += n; };
  const nsrc = (t, dur) => { const s = ctx.createBufferSource(); s.buffer = nb; s.start(t, Math.random() * 2.5); s.stop(t + dur + 0.02); return s; };
  const envG = (t, peak, a, d, to) => { const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0005, t + d); g.connect(to); return g; };
  const osc = (type, f, t, end) => { const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t); o.start(t); o.stop(end + 0.03); return o; };
  return {
    kick(t, v = 1) {
      const o = osc('sine', 150, t, t + 0.36); o.frequency.exponentialRampToValueAtTime(44, t + 0.11);
      o.connect(envG(t, 0.95 * v, 0.002, 0.34, drums)); count(2);
    },
    snare(t, v = 1) {
      nsrc(t, 0.2).connect(envG(t, 0.42 * v, 0.001, 0.18, snHP));
      const o = osc('triangle', 200, t, t + 0.1); o.frequency.exponentialRampToValueAtTime(150, t + 0.08); o.connect(envG(t, 0.3 * v, 0.001, 0.09, drums)); count(4);
    },
    rim(t, v = 1) { const o = osc('square', 820, t, t + 0.04); o.connect(envG(t, 0.09 * v, 0.0005, 0.035, snHP)); count(2); },
    clap(t, v = 1) {
      const g = ctx.createGain(); g.connect(clapBP);
      g.gain.setValueAtTime(0.0001, t);
      for (const d of [0, 0.011, 0.022]) { g.gain.setValueAtTime(0.5 * v, t + d); g.gain.exponentialRampToValueAtTime(0.05 * v, t + d + 0.009); }
      g.gain.setValueAtTime(0.4 * v, t + 0.033); g.gain.exponentialRampToValueAtTime(0.0005, t + 0.2);
      nsrc(t, 0.22).connect(g); count(2);
    },
    hat(t, v = 0.3, open = false) { nsrc(t, open ? 0.22 : 0.05).connect(envG(t, v, 0.001, open ? 0.2 : 0.045, hatHP)); count(2); },
    shaker(t, v = 0.2) { nsrc(t, 0.08).connect(envG(t, v, 0.012, 0.07, shakBP)); count(2); },
    crash(t, v = 0.25) { nsrc(t, 1.6).connect(envG(t, v, 0.002, 1.5, crashHP)); count(2); },
    tom(t, f = 220, v = 0.4) { const o = osc('sine', f * 1.5, t, t + 0.25); o.frequency.exponentialRampToValueAtTime(f, t + 0.05); o.connect(envG(t, v, 0.002, 0.22, drums)); count(2); },
    bass(t, m, dur, { type = 'sawtooth', v = 0.32, cut = 520, res = 4, env = 1.6 } = {}) {
      const f = mtof(m), lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = res;
      lp.frequency.setValueAtTime(cut * env, t); lp.frequency.exponentialRampToValueAtTime(cut, t + Math.min(dur, 0.2));
      const o = osc(type, f, t, t + dur + 0.05); o.connect(lp);
      const sub = osc('sine', f / 2 < 30 ? f : f / 2, t, t + dur + 0.05);
      const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + 0.006); g.gain.setValueAtTime(v, t + dur * 0.7); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
      lp.connect(g); sub.connect(g); g.connect(out); count(4);
    },
    pad(t, ms, dur, { type = 'sawtooth', v = 0.06, cut = 1400, a = 0.25 } = {}) {
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = cut; lp.Q.value = 0.6;
      const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + a); g.gain.setValueAtTime(v, t + Math.max(a, dur - 0.25)); g.gain.linearRampToValueAtTime(0, t + dur + 0.05);
      for (const m of ms) { const o = osc(type, mtof(m), t, t + dur + 0.1); o.detune.value = (Math.random() - 0.5) * 14; o.connect(lp); }
      lp.connect(g); g.connect(padBus); count(ms.length + 2);
    },
    stab(t, ms, dur, { type = 'sawtooth', v = 0.07, cut = 2400 } = {}) {
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 2;
      lp.frequency.setValueAtTime(cut, t); lp.frequency.exponentialRampToValueAtTime(cut * 0.3, t + dur);
      const g = envG(t, v, 0.004, dur, padBus);
      for (const m of ms) { const o = osc(type, mtof(m), t, t + dur); o.detune.value = (Math.random() - 0.5) * 12; o.connect(lp); }
      lp.connect(g); count(ms.length + 2);
    },
    keys(t, ms, dur, { v = 0.07 } = {}) { // soft electric piano: sine + bell partial
      const g = envG(t, v, 0.006, dur + 0.6, padBus);
      const bell = envG(t, v * 0.35, 0.002, 0.35, padBus);
      for (const m of ms) { osc('sine', mtof(m), t, t + dur + 0.6).connect(g); osc('sine', mtof(m) * 4, t, t + 0.4).connect(bell); }
      count(ms.length * 2 + 2);
    },
    lead(t, m, dur, { type = 'square', v = 0.075, glide = 0 } = {}) {
      const f = mtof(m);
      const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + 0.01); g.gain.setValueAtTime(v * 0.8, t + dur * 0.6); g.gain.exponentialRampToValueAtTime(0.0005, t + dur + 0.08);
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3400; lp.connect(g); g.connect(leadBus);
      for (const [ty, det] of [[type, -6], ['sawtooth', 7]]) { const o = osc(ty, glide ? f * glide : f, t, t + dur + 0.1); if (glide) o.frequency.exponentialRampToValueAtTime(f, t + 0.05); o.detune.value = det; o.connect(lp); }
      count(4);
    },
    steel(t, m, dur, { v = 0.11 } = {}) { // steel-drum style: fundamental + bright, quickly fading partials
      const f = mtof(m), g = envG(t, v, 0.003, Math.max(0.35, dur * 1.2), leadBus), g2 = envG(t, v * 0.45, 0.002, 0.18, leadBus);
      osc('sine', f, t, t + Math.max(0.4, dur * 1.2)).connect(g); osc('sine', f * 2.01, t, t + 0.2).connect(g2); osc('triangle', f * 3, t, t + 0.12).connect(g2);
      count(5);
    },
    pluck(t, m, dur = 0.25, { v = 0.07 } = {}) { // marimba-ish
      const f = mtof(m), g = envG(t, v, 0.002, 0.3 + dur * 0.4, padBus), g2 = envG(t, v * 0.5, 0.001, 0.06, padBus);
      osc('sine', f, t, t + 0.45 + dur * 0.4).connect(g); osc('sine', f * 4, t, t + 0.08).connect(g2); count(4);
    },
    nodes: [drums, hatHP, snHP, clapBP, shakBP, crashHP, delay, fb, wetG, dLP, send, leadBus, padBus, padSend],
  };
}

// ---------------------------------------------------------------- the tracks (original compositions)
// A pattern string has one char per 16th step: x = hit, o = medium, - = soft, . = rest.
const P = (s) => [...s].map((c) => (c === 'x' ? 1 : c === 'o' ? 0.6 : c === '-' ? 0.35 : 0));
// A melody bar: [step, lengthInSteps, midi]
const C = { // chord voicings (midi)
  Am: [57, 60, 64], F: [57, 60, 65], Cmaj: [55, 60, 64], G: [55, 59, 62], Dm: [57, 62, 65], E: [56, 59, 64],
  Em: [55, 59, 64], Cadd: [55, 60, 62, 64], D: [54, 57, 62], Bm: [54, 59, 62], B7: [54, 57, 59, 63], Am7: [55, 60, 64],
  Fmaj7: [57, 60, 64, 65], Am7b: [55, 57, 60, 64], Dm7: [57, 60, 62, 65], Bbmaj7: [57, 58, 62, 65], Gm7: [58, 62, 65, 67], C7sus: [58, 60, 65, 67],
  Gmaj: [59, 62, 67], Em7: [59, 62, 64, 67], Cmaj9: [59, 60, 64, 67], Dsus: [57, 62, 64, 66], Bm7: [57, 59, 62, 66],
};

const TRACKS = [
  { // calm menu track: lo-fi electric piano, soft swung beat
    id: 'lounge', name: 'Locker Room Lo-Fi', feel: 'calm lo-fi, menus', bpm: 88, swing: 0.16, bars: 16,
    chords: ['Fmaj7', 'Am7b', 'Dm7', 'Bbmaj7', 'Gm7', 'Am7b', 'Bbmaj7', 'C7sus'],
    roots: [41, 45, 38, 46, 43, 45, 46, 48],
    lead: [
      [[0, 4, 69], [4, 2, 72], [6, 6, 76], [12, 4, 74]], [[0, 6, 72], [6, 2, 69], [8, 8, 64]],
      [[2, 2, 65], [4, 2, 69], [6, 4, 72], [10, 6, 74]], [[0, 8, 74], [8, 4, 72], [12, 4, 69]],
      [[0, 4, 70], [4, 4, 74], [8, 8, 77]], [[0, 4, 76], [4, 4, 72], [8, 4, 69], [12, 4, 67]],
      [[0, 6, 65], [6, 2, 69], [8, 8, 74]], [[0, 8, 72], [8, 8, 70]],
    ],
    kick: P('x......o..x.....'), snare: P('....x.......x...'), hat: P('o-o-o-o-o-o-o-o-'),
    play(k, bar, s, t, sd) {
      const i = bar % 8, ch = C[this.chords[i]], second = bar >= 8;
      if (this.kick[s]) k.kick(t, 0.55 * this.kick[s]);
      if (this.snare[s]) k.rim(t, 1.2); if (this.snare[s] && second) k.snare(t, 0.35);
      if (this.hat[s]) k.hat(t, 0.11 * this.hat[s]);
      if (s === 0) k.keys(t, ch, sd * 9); if (s === 10) k.keys(t, ch.slice(1), sd * 5, { v: 0.045 });
      if (s === 0 || s === 10) k.bass(t, this.roots[i], sd * (s ? 5 : 6), { type: 'triangle', v: 0.3, cut: 380, res: 1, env: 1.2 });
      if (s === 6) k.bass(t, this.roots[i] + 7, sd * 3, { type: 'triangle', v: 0.2, cut: 380, res: 1, env: 1.2 });
      if (second) for (const [st, len, m] of this.lead[i]) if (st === s) k.lead(t, m, len * sd, { type: 'sine', v: 0.07 });
    },
  },
  { // main match track: four-on-the-floor arena electro
    id: 'anthem', name: 'Spikeline Anthem', feel: 'upbeat arena electro, matches', bpm: 126, swing: 0, bars: 32,
    chords: ['Am', 'F', 'Cmaj', 'G', 'Dm', 'F', 'Am', 'E'], roots: [45, 41, 48, 43, 38, 41, 45, 40],
    lead: [
      [[0, 2, 76], [2, 2, 76], [4, 2, 79], [6, 2, 76], [8, 4, 74], [12, 4, 72]], [[0, 2, 72], [2, 2, 74], [4, 4, 76], [8, 2, 72], [10, 2, 69], [12, 4, 72]],
      [[0, 2, 79], [2, 2, 76], [4, 2, 79], [6, 2, 81], [8, 6, 79], [14, 2, 76]], [[0, 4, 74], [4, 2, 71], [6, 2, 74], [8, 8, 74]],
      [[0, 2, 77], [2, 2, 76], [4, 2, 74], [6, 2, 69], [8, 4, 74], [12, 4, 77]], [[0, 4, 76], [4, 4, 72], [8, 4, 69], [12, 4, 72]],
      [[0, 2, 76], [2, 2, 81], [4, 4, 79], [8, 4, 76], [12, 4, 72]], [[0, 6, 71], [6, 2, 68], [8, 8, 76]],
    ],
    clap: P('....x.......x...'), hatO: P('..x...x...x...x.'), hat: P('o-o-o-o-o-o-o-o-'), stabs: P('x..x..x...x..x..'),
    play(k, bar, s, t, sd) {
      const i = bar % 8, sec = Math.floor(bar / 8), ch = C[this.chords[i]], fill = i === 7 && s >= 12;
      const drums = sec !== 2, full = sec === 1 || sec === 3;
      if (drums && s % 4 === 0) k.kick(t, 1);
      if (sec === 2 && s === 0) k.kick(t, 0.7);
      if (drums && this.clap[s]) k.clap(t, 0.9);
      if (fill && drums) k.snare(t, 0.4 + (s - 12) * 0.15);
      if (this.hatO[s] && drums) k.hat(t, 0.17, true);
      if (full && this.hat[s]) k.hat(t, 0.1 * this.hat[s]);
      if (s === 0 && i === 0 && bar > 0) k.crash(t, 0.22);
      if (s % 4 === 2 || (sec === 2 && s === 0)) k.bass(t, this.roots[i] + (s === 14 && i % 2 ? 12 : 0), sd * 1.8, { v: 0.3, cut: sec === 0 ? 300 + bar * 40 : 620 });
      if (sec === 2 && s === 0) k.pad(t, ch, sd * 16, { v: 0.075, cut: 1100 });
      else if (s === 0) k.pad(t, ch, sd * 16, { v: 0.035, cut: 900 });
      if (sec === 3 && this.stabs[s]) k.stab(t, ch.map((m) => m + 12), sd * 1.5, { v: 0.05 });
      if (sec >= 1) for (const [st, len, m] of this.lead[i]) if (st === s) k.lead(t, m, len * sd, { v: sec === 2 ? 0.055 : 0.07 });
    },
  },
  { // second match track: syncopated, driving electro-rock
    id: 'sideout', name: 'Side Out', feel: 'driving electro-rock, matches', bpm: 136, swing: 0, bars: 32,
    chords: ['Em', 'Em', 'Cadd', 'D', 'Em', 'Em', 'Am', 'B7'], roots: [40, 40, 36, 38, 40, 40, 45, 47],
    lead: [
      [[0, 3, 76], [3, 3, 79], [6, 2, 83], [8, 2, 81], [10, 2, 79], [12, 4, 78]], [[0, 2, 76], [2, 2, 74], [4, 4, 76], [12, 2, 71], [14, 2, 74]],
      [[0, 3, 76], [3, 3, 79], [6, 2, 84], [8, 2, 83], [10, 2, 79], [12, 4, 76]], [[0, 4, 78], [4, 4, 81], [8, 8, 74]],
      [[0, 3, 76], [3, 3, 79], [6, 2, 83], [8, 2, 81], [10, 2, 79], [12, 4, 78]], [[0, 2, 79], [2, 2, 78], [4, 4, 76], [8, 4, 71], [12, 4, 76]],
      [[0, 3, 84], [3, 3, 83], [6, 2, 81], [8, 4, 76], [12, 4, 81]], [[0, 4, 78], [4, 4, 75], [8, 8, 71]],
    ],
    kick: P('x..x......x..o..'), snare: P('....x.......x..-'), hat: P('xoxoxoxoxoxoxoxo'), bassP: P('x.xox.xox.xox.xo'), toms: P('............x-x-'),
    play(k, bar, s, t, sd) {
      const i = bar % 8, sec = Math.floor(bar / 8), ch = C[this.chords[i]];
      const lift = sec === 2; // half-time lift
      if (!lift && this.kick[s]) k.kick(t, this.kick[s]);
      if (lift && (s === 0 || s === 10)) k.kick(t, 0.9);
      if (!lift && this.snare[s]) k.snare(t, this.snare[s]);
      if (lift && s === 8) k.snare(t, 0.9);
      if (this.hat[s] && (sec !== 0 || s % 2 === 0)) k.hat(t, 0.075 * this.hat[s]);
      if (i === 7 && this.toms[s]) k.tom(t, 180 - s * 4, 0.35);
      if (s === 0 && i === 0) k.crash(t, 0.2);
      if (this.bassP[s]) k.bass(t, this.roots[i] + (s === 6 || s === 14 ? 12 : 0), sd * 0.9, { type: 'square', v: 0.24, cut: 700, res: 3 });
      if (s === 0 || s === 6 || s === 12) k.stab(t, [this.roots[i] + 24, this.roots[i] + 31, this.roots[i] + 36], sd * (s === 12 ? 4 : 5), { v: lift ? 0.035 : 0.05, cut: 1800 });
      if (lift && s === 0) k.pad(t, ch.map((m) => m + 12), sd * 16, { v: 0.04, cut: 1600, type: 'triangle' });
      if (sec === 1 || sec === 3) for (const [st, len, m] of this.lead[i]) if (st === s) k.lead(t, m, len * sd, { type: 'sawtooth', v: 0.06 });
      if (lift) for (const [st, len, m] of this.lead[i]) if (st === s) k.steel(t, m - 12, len * sd, { v: 0.07 });
    },
  },
  { // beach track: tropical house, steel-drum lead, shaker and congas
    id: 'sandline', name: 'Sandline', feel: 'sunny tropical house, beach matches', bpm: 104, swing: 0.1, bars: 32,
    chords: ['Gmaj', 'Em7', 'Cmaj9', 'Dsus', 'Gmaj', 'Bm7', 'Cmaj9', 'Dsus'], roots: [43, 40, 36, 38, 43, 47, 36, 38],
    lead: [
      [[0, 2, 71], [2, 2, 74], [4, 4, 79], [8, 2, 78], [10, 2, 76], [12, 4, 74]], [[0, 4, 76], [4, 2, 79], [6, 2, 76], [8, 4, 71], [12, 4, 74]],
      [[0, 2, 76], [2, 2, 79], [4, 2, 84], [6, 2, 83], [8, 4, 79], [12, 4, 76]], [[0, 4, 78], [4, 4, 81], [8, 4, 78], [12, 4, 74]],
      [[0, 2, 74], [2, 2, 79], [4, 2, 83], [6, 2, 81], [8, 4, 79], [12, 2, 74], [14, 2, 76]], [[0, 4, 78], [4, 4, 74], [8, 4, 71], [12, 4, 74]],
      [[0, 2, 72], [2, 2, 76], [4, 4, 79], [8, 2, 81], [10, 2, 79], [12, 4, 76]], [[0, 6, 74], [6, 2, 76], [8, 8, 78]],
    ],
    rimP: P('...x..x....x..x.'), shak: P('-o-x-o-x-o-x-o-x'), conga: P('..x..x.....x.x..'), skank: P('..x...x...x...x.'),
    play(k, bar, s, t, sd) {
      const i = bar % 8, sec = Math.floor(bar / 8), ch = C[this.chords[i]];
      const groove = sec !== 2;
      if (groove && s % 4 === 0) k.kick(t, s === 0 ? 0.9 : 0.7);
      if (sec === 2 && s === 0) k.kick(t, 0.6);
      if (this.rimP[s]) k.rim(t, 1.3);
      if (groove && (s === 4 || s === 12)) k.clap(t, 0.55);
      if (this.shak[s]) k.shaker(t, 0.12 * this.shak[s]);
      if (this.conga[s]) k.tom(t, s > 8 ? 210 : 280, 0.22);
      if (s === 0 && i === 0 && bar > 0) k.crash(t, 0.15);
      if (s === 0 || s === 3 || s === 8 || s === 11) k.bass(t, this.roots[i] + (s === 11 ? 7 : 0), sd * (s === 0 || s === 8 ? 2.6 : 1.4), { type: 'triangle', v: 0.34, cut: 420, res: 1.5, env: 1.4 });
      if (this.skank[s]) k.pluck(t, ch[0] + 12, sd, { v: 0.045 }), k.pluck(t, ch[ch.length - 1] + 12, sd, { v: 0.04 });
      if (s === 0) k.pad(t, ch, sd * 16, { type: 'triangle', v: sec === 2 ? 0.07 : 0.04, cut: 1600 });
      if (sec >= 1) for (const [st, len, m] of this.lead[i]) if (st === s) k.steel(t, m, len * sd, { v: sec === 2 ? 0.08 : 0.1 });
    },
  },
];
export const MUSIC_TRACKS = TRACKS.map(({ id, name, bpm, feel }) => ({ id, name, bpm, feel }));
const trackById = (id) => TRACKS.find((t) => t.id === id) || TRACKS[0];

// ---------------------------------------------------------------- the step player
function makePlayer(ctx, dest, track, { fadeIn = 0.8, bar = 0, step = 0 } = {}) {
  const sd = 60 / track.bpm / 4;
  const out = ctx.createGain(); out.connect(dest);
  out.gain.setValueAtTime(0.0001, ctx.currentTime); out.gain.linearRampToValueAtTime(0.62, ctx.currentTime + Math.max(0.02, fadeIn));
  const kit = makeKit(ctx, out, { stepDur: sd, delaySteps: 3 });
  stats.players++;
  const p = {
    track, out, bar, step, next: ctx.currentTime + 0.06, stopped: false,
    scheduleUntil(tEnd) {
      if (p.stopped) return;
      if (p.next < ctx.currentTime - 0.2) p.next = ctx.currentTime + 0.05; // after a stall, don't burst-play missed steps
      while (p.next < tEnd) {
        const swing = p.step % 2 ? track.swing * sd : 0;
        try { track.play(kit, p.bar, p.step, p.next + swing, sd); } catch (e) { console.warn(e); }
        stats.steps++;
        p.next += sd;
        if (++p.step >= 16) { p.step = 0; p.bar = (p.bar + 1) % track.bars; }
      }
    },
    stop(fade = 0.6) {
      if (p.stopped) return; p.stopped = true;
      const t = ctx.currentTime; out.gain.cancelScheduledValues(t); out.gain.setValueAtTime(out.gain.value, t); out.gain.linearRampToValueAtTime(0.0001, t + fade);
      setTimeout(() => { try { out.disconnect(); for (const n of kit.nodes) n.disconnect(); } catch { /* gone */ } }, (fade + 0.6) * 1000);
    },
  };
  return p;
}

/** Render seconds of a built-in track offline through the same limiter chain (for tests). */
export async function renderTrackOffline(id, seconds = 6, { sampleRate = 44100, bar = 8, raw = false, vol = 1 } = {}) {
  const { buildChain } = await import('./audio.js');
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const oc = new OAC(2, Math.ceil(seconds * sampleRate), sampleRate);
  const ch = buildChain(oc); ch.music.gain.value = vol;
  if (raw) { ch.music.disconnect(); ch.music.connect(oc.destination); } // skip the limiter: see the mix's own peak
  const tr = trackById(id);
  const p = makePlayer(oc, ch.music, tr, { fadeIn: 0.02, bar }); // bar 8: a section with the full arrangement
  p.scheduleUntil(seconds);
  const buf = await oc.startRendering();
  let peak = 0, sum = 0, n = 0, clipped = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > peak) peak = a; if (a >= 0.999) clipped++; sum += d[i] * d[i]; n++; }
  }
  const rms = Math.sqrt(sum / n);
  return { id, seconds, peak: +peak.toFixed(3), rms: +rms.toFixed(4), rmsDb: +(20 * Math.log10(rms || 1e-9)).toFixed(1), peakDb: +(20 * Math.log10(peak || 1e-9)).toFixed(1), clipped };
}

// ---------------------------------------------------------------- "My songs": the player's own files
const DB = 'spikeline-music', STORE = 'songs';
let songs = [];                     // { id, name, blob }
let storage = 'unknown';            // 'saved' | 'session'
let songsReady = null;
function idb() {
  return new Promise((res, rej) => {
    try {
      if (!window.indexedDB) return rej(new Error('no indexedDB'));
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error || new Error('idb'));
      r.onblocked = () => rej(new Error('blocked'));
    } catch (e) { rej(e); }
  });
}
function tx(db, mode, fn) {
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, mode); const st = t.objectStore(STORE); let out;
    try { out = fn(st); } catch (e) { rej(e); return; }
    t.oncomplete = () => res(out?.result ?? out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  });
}
function loadSongs() {
  if (songsReady) return songsReady;
  songsReady = (async () => {
    try {
      const db = await idb();
      const all = await tx(db, 'readonly', (st) => st.getAll());
      songs = (all || []).filter((x) => x && x.blob).map((x) => ({ id: x.id, name: x.name, blob: x.blob }));
      storage = 'saved'; db.close();
    } catch { storage = 'session'; }
    notify();
    return songs;
  })();
  return songsReady;
}
export async function addSongs(fileList) {
  await loadSongs();
  const files = [...(fileList || [])].filter((f) => f && (/^audio\//.test(f.type) || /\.(mp3|m4a|aac|wav|ogg|oga|opus|flac|webm)$/i.test(f.name)));
  const added = files.map((f, i) => ({ id: `${Date.now().toString(36)}_${i}_${Math.random().toString(36).slice(2, 7)}`, name: f.name.replace(/\.[^.]+$/, ''), blob: f }));
  if (!added.length) return { added: 0, storage };
  if (storage === 'saved') {
    try {
      const db = await idb();
      await tx(db, 'readwrite', (st) => { for (const s of added) st.put({ id: s.id, name: s.name, blob: s.blob, type: s.blob.type }); });
      db.close();
    } catch { storage = 'session'; }
  }
  songs.push(...added);
  order = []; notify();
  return { added: added.length, storage };
}
export async function clearSongs() {
  stopSong();
  songs = []; order = [];
  try { const db = await idb(); await tx(db, 'readwrite', (st) => st.clear()); db.close(); } catch { /* session only */ }
  notify();
}
export function songInfo() { return { count: songs.length, storage, playing: cur?.name || '', names: songs.map((s) => s.name) }; }

let audioEl = null, elSrc = null, cur = null, curUrl = '', order = [], wantSong = false, songErr = 0;
function ensureEl() {
  if (audioEl) return audioEl;
  audioEl = new Audio(); audioEl.preload = 'auto'; audioEl.setAttribute('playsinline', ''); audioEl.playsInline = true;
  audioEl.addEventListener('ended', () => nextSong());
  audioEl.addEventListener('error', () => { if (++songErr < songs.length) nextSong(); else { wantSong = false; notify(); } });
  audioEl.addEventListener('playing', () => { songErr = 0; notify(); });
  routeEl();
  return audioEl;
}
function routeEl() { // through the music bus so the volume slider, ducking and limiter apply
  const core = audioCore();
  if (!audioEl || elSrc || !core) return;
  try { elSrc = core.ctx.createMediaElementSource(audioEl); elSrc.connect(core.chain.music); audioEl.volume = 1; } catch { elSrc = null; }
}
function pickNext() {
  if (!order.length) { order = songs.map((_, i) => i); for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; } if (cur && order.length > 1 && songs[order[0]]?.id === cur.id) order.push(order.shift()); }
  return songs[order.shift()];
}
export function nextSong() {
  if (!songs.length) { stopSong(); return; }
  const s = pickNext(); if (!s) return;
  const el = ensureEl();
  if (curUrl) URL.revokeObjectURL(curUrl);
  cur = s; curUrl = URL.createObjectURL(s.blob);
  el.src = curUrl;
  wantSong = true;
  if (!paused) el.play().catch(() => { /* needs a tap first; the next tap retries */ });
  notify();
}
function stopSong() { wantSong = false; if (audioEl) { audioEl.pause(); } cur = null; if (curUrl) { URL.revokeObjectURL(curUrl); curUrl = ''; } if (audioEl) audioEl.removeAttribute('src'); }

// ---------------------------------------------------------------- the conductor
const A = { ...AUDIO_DEFAULTS };
let player = null, resume = null, scene = 'menu', beach = false, paused = false, matchFlip = 0, timer = 0, lastScene = '';
const listeners = new Set();
function notify() { for (const f of listeners) { try { f(); } catch { /* ignore */ } } }
export function onMusicChange(f) { listeners.add(f); return () => listeners.delete(f); }

const useMine = () => A.musicSrc === 'mine' && songs.length > 0;
function wantTrack() {
  if (A.track && A.track !== 'auto' && TRACKS.some((t) => t.id === A.track)) return A.track;
  if (scene === 'menu') return 'lounge';
  if (beach) return 'sandline';
  return matchFlip % 2 ? 'anthem' : 'sideout'; // matches alternate, starting with the Anthem
}
function musicLevel() { const core = audioCore(); if (!core) return; core.chain.music.gain.setTargetAtTime(A.music && !paused ? A.musicVol : 0, core.ctx.currentTime, 0.08); }
function pump() {
  const core = audioCore(); if (!core || !player) return;
  if (core.ctx.state === 'running') player.scheduleUntil(core.ctx.currentTime + 0.3);
}
function update() {
  const core = audioCore();
  if (!core) return;
  routeEl();
  musicLevel();
  const builtIn = A.music && !paused && !useMine();
  if (builtIn) {
    const id = wantTrack();
    if (!player || player.track.id !== id) {
      const at = resume && resume.id === id ? resume : null; resume = null; // back from pause: same track, same bar
      player?.stop(0.9); player = makePlayer(core.ctx, core.chain.music, trackById(id), { fadeIn: at ? 0.3 : 0.9, bar: at ? at.bar : 0 });
    }
    if (!timer) timer = setInterval(pump, 50);
    pump();
  } else {
    if (player) { if (paused) resume = { id: player.track.id, bar: player.bar }; player.stop(paused ? 0.15 : 0.6); player = null; }
    if (timer) { clearInterval(timer); timer = 0; }
  }
  // my songs
  if (A.music && useMine()) {
    if (!cur) nextSong();
    else if (audioEl) {
      if (paused || document.hidden) { if (!audioEl.paused) audioEl.pause(); }
      else if (audioEl.paused && wantSong) audioEl.play().catch(() => {});
    }
  } else if (audioEl && !audioEl.paused) audioEl.pause();
}

/** Apply the settings object (S in main.js). */
export function applyAudioSettings(S) {
  for (const k of Object.keys(AUDIO_DEFAULTS)) if (S[k] !== undefined) A[k] = S[k];
  setSfxVolume(A.sfxVol);
  loadSongs();
  update();
}
/** Every frame from main.js: which screen is showing, so the right music and crowd play. */
export function audioFrame({ scene: sc = 'menu', beach: b = false, paused: pz = false, phase = '' } = {}) {
  const key = `${sc}|${b}|${pz}`;
  if (sc === 'match' && lastScene && !lastScene.startsWith('match')) matchFlip++;
  beach = b; scene = sc;
  if (pz !== paused) paused = pz;
  setAudioScene({ match: sc === 'match', beach: b, paused: pz, phase });
  if (key !== lastScene) { lastScene = key; update(); return; }
  if (useMine() && audioEl && audioEl.paused && wantSong && !paused && A.music) update();
  pump();
}
onAudioReady(() => { routeEl(); update(); });
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (document.hidden && audioEl && !audioEl.paused) audioEl.pause(); else if (!document.hidden) update(); });
  // a tap is what lets a song start on phones: retry a waiting song on the next tap
  document.addEventListener('pointerup', () => { if (audioEl && audioEl.paused && wantSong && !paused && A.music && useMine()) audioEl.play().catch(() => {}); }, { passive: true });
}
/** Test hook. */
export function musicDebug() {
  const core = audioCore();
  return { ...stats, track: player?.track.id || '', bar: player?.bar ?? -1, ahead: player && core ? +(player.next - core.ctx.currentTime).toFixed(3) : null, ctxTime: core ? +core.ctx.currentTime.toFixed(2) : 0,
    state: core?.ctx.state || 'none', scene, beach, paused, mine: useMine(), song: cur?.name || '', songPlaying: !!(audioEl && !audioEl.paused), songTime: audioEl ? +audioEl.currentTime.toFixed(2) : 0, routed: !!elSrc, storage, songs: songs.length, settings: { ...A } };
}
