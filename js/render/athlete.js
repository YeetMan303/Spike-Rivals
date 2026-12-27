// Spikeline Volleyball renderer: one animated athlete built from primitives.
//
// Skeleton (model faces -z at rotation.y = 0; character's right hand is +x):
//   root (x, y, z, rotation.y = face)
//    body (scale = height / BASE_H)
//     skinned mesh
//      pelvis ............ shorts
//       hipL / hipR ....... thigh (shorts leg + skin)
//        kneeL / kneeR .... shin (knee pad, sock, shoe) + foot marker
//       spine ............. torso mesh (jersey canvas texture, a child of the bone)
//        neck ............. head (neck, head, ears, hair, headband)
//        shL / shR ........ upper arm (deltoid, sleeve, arm)
//         elL / elR ....... forearm + hand marker
//
// All segments except the torso are merged into ONE rigidly skinned mesh
// (each vertex follows exactly one bone) with vertex colours and a cel-shaded
// material shared by every athlete, so an athlete costs two draw calls (+2 for
// shadows, +2 for the ink outline hull on Medium/High; see toon.js).
//
// Rotation conventions used by the poses (radians):
//   hipX / shX  > 0 swings the limb forward (-z); shX = PI is straight up.
//   knee  > 0   bends the shin backward.   elbow > 0 bends the forearm forward.
//   shRZ  > 0 / shLZ < 0 raise the arm out to the side (abduction).
//   hipRZ > 0 / hipLZ < 0 spread the legs.
//   spineRX < 0 leans forward; spineRY > 0 turns the right shoulder forward.
//   neckRX > 0 looks up; neckRY > 0 looks to the player's left.

import * as THREE from '../../lib/three.module.min.js';
import { mat, mergeParts } from './geo.js';
import { makeCanvas, toTexture, readable, brandMark } from './textures.js'; // [deals] brandMark
import { toonMaterial, outlineMaterial, watchOutline, PALETTE } from './toon.js';

/** Skin tones 0..5, light to deep (same values as the team builder). */
export const SKIN_TONES = ['#f6d7c3', '#e8b896', '#d29a6e', '#a86e45', '#7a4b2c', '#4f2f1c'];

export const BASE_H = 1.945; // model height at scale 1 (top of the head)
const HIP_Y = 0.97;          // pelvis centre above the soles
const THIGH = 0.46;
const SHIN = 0.48;           // knee to sole
const UPPER = 0.33;
const FORE = 0.43;           // elbow to fingertips (hand marker)

/** Animation names this module understands (anything else falls back to idle). */
export const ANIMS = ['idle', 'ready', 'walk', 'run', 'pass', 'set', 'approach', 'jump', 'spike',
  'block', 'toss', 'serve', 'dive', 'celebrate', 'sad', 'bench', 'dump', 'sit']; // [dump] [bench] 'sit': renderer-only seated pose

const KEYS = ['pelvisY', 'pelvisRX', 'lift', 'spineRX', 'spineRY', 'spineRZ', 'neckRX', 'neckRY',
  'hipLX', 'hipLZ', 'hipRX', 'hipRZ', 'kneeL', 'kneeR', 'shLX', 'shLZ', 'shRX', 'shRZ', 'elL', 'elR'];

// ---------------------------------------------------------------------------
// Math helpers
// ---------------------------------------------------------------------------
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const easeOut = (t) => 1 - (1 - t) * (1 - t);
const TAU = Math.PI * 2;
const wrapAngle = (a) => {
  while (a > Math.PI) a -= TAU;
  while (a < -Math.PI) a += TAU;
  return a;
};

// ---------------------------------------------------------------------------
// Poses
// ---------------------------------------------------------------------------
function neutral(o) {
  for (const k of KEYS) o[k] = 0;
  o.hipLX = o.hipRX = 0.04;
  o.kneeL = o.kneeR = 0.08;
  o.hipLZ = -0.05;
  o.hipRZ = 0.05;
  o.shLX = o.shRX = 0.08;
  o.shLZ = -0.12;
  o.shRZ = 0.12;
  o.elL = o.elR = 0.2;
  return o;
}

/** Bend both legs with the feet staying under the hips (q = hip flexion). */
function crouch(o, q) {
  o.hipLX = o.hipRX = q;
  o.kneeL = o.kneeR = 1.9 * q;
  o.spineRX = -0.5 * q;
  o.neckRX = 0.35 * q;
}

/**
 * Leg / arm cycle for walking, running, shuffling and backpedalling.
 * a.phase drives it; a.wf (-1..1) is the forward share of the movement,
 * a.wl (-1..1) the sideways share (positive = to the player's right).
 */
function locomotion(o, a, amp, arms) {
  const s = Math.sin(a.phase);
  const c = Math.cos(a.phase);
  const fw = a.wf;
  const sg = fw >= 0 ? 1 : -1;
  const af = Math.abs(fw);
  const al = Math.abs(a.wl);
  o.hipLX += amp * 0.85 * s * fw;
  o.hipRX -= amp * 0.85 * s * fw;
  o.kneeL += af * amp * (0.25 + 1.05 * Math.max(0, sg * c));
  o.kneeR += af * amp * (0.25 + 1.05 * Math.max(0, -sg * c));
  // side shuffle: legs open and close
  o.hipRZ += a.wl * amp * (0.05 + 0.3 * (0.5 + 0.5 * s));
  o.hipLZ += a.wl * amp * (-0.05 + 0.3 * (0.5 - 0.5 * s));
  o.kneeL += al * amp * 0.35;
  o.kneeR += al * amp * 0.35;
  if (arms) {
    o.shLX += -amp * 0.9 * s * fw;
    o.shRX += amp * 0.9 * s * fw;
    o.elL += amp * 1.0 * af;
    o.elR += amp * 1.0 * af;
    o.spineRY += 0.14 * amp * s * fw;
  }
  o.spineRX -= 0.22 * amp * Math.max(0, fw);
  o.lift += 0.025 * amp * af * Math.abs(c);
}

/** Overhead arm swing shared by spike and serve. k = 0 cocked .. 1 follow-through. */
function swingArms(o, k) {
  const hit = clamp(k / 0.55, 0, 1);          // 0..0.55: whip up to contact
  const fol = clamp((k - 0.55) / 0.45, 0, 1); // 0.55..1: follow through
  // hitting (right) arm
  o.shRX = k < 0.55 ? lerp(3.3, 2.85, easeOut(hit)) : lerp(2.85, 0.8, fol);
  o.shRZ = lerp(0.5, 0.15, sstep(0, 1, k));
  o.elR = k < 0.55 ? lerp(1.9, 0.05, hit * hit) : 0.05 + 0.25 * fol;
  // leading (left) arm points at the ball, then pulls down
  o.shLX = lerp(2.6, 0.55, sstep(0.1, 0.8, k));
  o.shLZ = lerp(-0.15, -0.3, k);
  o.elL = lerp(0.25, 1.2, sstep(0.3, 1, k));
  // trunk: arched and turned, then crunch and turn through
  o.spineRY = lerp(-0.45, 0.35, sstep(0.1, 0.9, k));
  o.spineRX = lerp(0.22, -0.45, sstep(0.15, 0.95, k));
  o.neckRX = 0.45 - 0.35 * k;
}

const POSES = {
  idle(o, t, a) {
    const sw = Math.sin(t * 1.6 + a.seed);
    o.spineRZ = 0.025 * sw;
    o.spineRX = -0.02;
    o.neckRX = 0.03;
    o.shLX = o.shRX = 0.08 + 0.02 * Math.sin(t * 2.1 + a.seed);
    o.hipLZ = -0.07;
    o.hipRZ = 0.07;
    o.kneeL = 0.08 + 0.04 * Math.max(0, sw);
    o.kneeR = 0.08 + 0.04 * Math.max(0, -sw);
  },
  ready(o, t, a) {
    crouch(o, 0.62 + 0.05 * Math.sin(t * 7 + a.seed));
    o.hipLZ = -0.13;
    o.hipRZ = 0.13;
    o.spineRX = -0.42;
    o.neckRX = 0.38;
    o.shLX = o.shRX = 0.78;
    o.shLZ = -0.18;
    o.shRZ = 0.18;
    o.elL = o.elR = 0.75;
    if (a.spd > 0.4) locomotion(o, a, clamp(a.spd / 5, 0.25, 0.7), false);
  },
  walk(o, t, a) {
    o.spineRX = -0.03;
    locomotion(o, a, clamp(0.3 + a.spd * 0.12, 0.3, 0.6), true);
  },
  run(o, t, a) {
    const amp = clamp(0.45 + a.spd * 0.08, 0.5, 1.05);
    o.spineRX = -0.08;
    o.elL = o.elR = 0.6;
    o.neckRX = 0.15;
    locomotion(o, a, amp, true);
  },
  pass(o, t) {
    crouch(o, 0.85 - 0.3 * sstep(0.15, 0.45, t));
    o.hipLZ = -0.16;
    o.hipRZ = 0.16;
    o.spineRX = -0.55 + 0.15 * sstep(0.15, 0.45, t);
    o.neckRX = 0.55;
    const up = 0.18 * sstep(0.06, 0.2, t) - 0.12 * sstep(0.35, 0.7, t);
    o.shLX = o.shRX = 1.42 + up;
    o.shLZ = 0.3;   // arms together in front: a platform
    o.shRZ = -0.3;
    o.elL = o.elR = 0.03;
  },
  set(o, t, a) {
    const ext = sstep(0.06, 0.2, t);
    if (a.air) {
      o.hipLX = o.hipRX = 0.15;
      o.kneeL = o.kneeR = 0.3;
    } else {
      crouch(o, 0.4 * (1 - ext) + 0.05);
    }
    o.spineRX = 0.08;
    o.neckRX = 0.5 - 0.15 * ext;
    o.shLX = o.shRX = lerp(2.3, 2.78, ext);
    o.shLZ = lerp(0.1, 0.06, ext);   // slightly inward: hands about a head-width apart
    o.shRZ = lerp(-0.1, -0.06, ext);
    o.elL = o.elR = lerp(1.25, 0.1, ext);
  },
  approach(o, t, a) {
    const plant = sstep(0.28, 0.48, t);
    const saveWf = a.wf;
    const saveWl = a.wl;
    a.wf = 1;
    a.wl = 0;
    locomotion(o, a, 0.95 * (1 - plant), false);
    a.wf = saveWf;
    a.wl = saveWl;
    const q = 1.0 * plant;
    o.hipLX = lerp(o.hipLX, q, plant);
    o.hipRX = lerp(o.hipRX, q * 0.9, plant);
    o.kneeL = lerp(o.kneeL, 1.9 * q, plant);
    o.kneeR = lerp(o.kneeR, 1.75 * q, plant);
    const back = sstep(0.08, 0.45, t);
    o.shLX = o.shRX = lerp(0.6 + 0.3 * Math.sin(a.phase), -1.25, back);
    o.shLZ = -0.12;
    o.shRZ = 0.12;
    o.elL = o.elR = 0.3 - 0.15 * back;
    o.spineRX = -0.3 - 0.3 * plant;
    o.neckRX = 0.45;
  },
  jump(o, t) {
    const up = easeOut(clamp(t / 0.22, 0, 1));
    o.shLX = o.shRX = lerp(-1.25, 2.85, up);
    o.shLZ = -0.15;
    o.shRZ = 0.15;
    o.elL = o.elR = 0.2;
    const ext = sstep(0, 0.12, t);
    const tuck = sstep(0.25, 0.45, t);
    crouch(o, 1.0 * (1 - ext));
    o.hipLX += 0.1 + 0.3 * tuck;
    o.hipRX += 0.1 + 0.25 * tuck;
    o.kneeL += 0.1 + 0.6 * tuck;
    o.kneeR += 0.1 + 0.5 * tuck;
    o.spineRX = lerp(o.spineRX, 0.1, ext);
    o.neckRX = 0.5;
  },
  spike(o, t) {
    swingArms(o, clamp((t - 0.05) / 0.2, 0, 1));
    const land = sstep(0.45, 0.7, t);
    o.hipLX = lerp(0.45, 0.15, land);
    o.kneeL = lerp(0.85, 0.25, land);
    o.hipRX = lerp(0.12, 0.15, land);
    o.kneeR = lerp(0.6, 0.25, land);
  },
  serve(o, t, a) {
    swingArms(o, clamp((t - 0.02) / 0.2, 0, 1));
    if (a.air) {
      o.hipLX = 0.4; o.kneeL = 0.8; o.hipRX = 0.1; o.kneeR = 0.5;
    } else {
      o.hipLX = 0.3; o.kneeL = 0.25; o.hipRX = -0.2; o.kneeR = 0.25;
    }
  },
  toss(o, t, a) {
    const up = sstep(0, 0.3, t);
    const cock = sstep(0.1, 0.5, t);
    o.shLX = lerp(0.7, 2.8, up);
    o.elL = lerp(0.6, 0.1, up);
    o.shLZ = -0.1;
    o.shRX = lerp(0.3, 3.3, cock);
    o.shRZ = lerp(0.12, 0.5, cock);
    o.elR = lerp(0.3, 1.9, cock);
    o.spineRY = -0.4 * cock;
    o.spineRX = 0.12 * cock;
    o.neckRX = 0.15 + 0.5 * up;
    if (a.air) {
      o.hipLX = 0.3; o.kneeL = 0.6; o.hipRX = 0.1; o.kneeR = 0.4;
    } else {
      o.hipLX = 0.25; o.kneeL = 0.3; o.hipRX = -0.15; o.kneeR = 0.15;
    }
  },
  block(o, t) {
    const up = sstep(0, 0.16, t);
    o.shLX = o.shRX = lerp(1.3, 2.95, up);
    o.shLZ = -lerp(0.1, 0.25, up);
    o.shRZ = lerp(0.1, 0.25, up);
    o.elL = o.elR = lerp(0.9, 0.05, up);
    const ext = sstep(0.02, 0.12, t);
    crouch(o, 0.7 * (1 - ext));
    o.kneeL += 0.12;
    o.kneeR += 0.12;
    o.spineRX = -0.08;
    o.neckRX = 0.25;
  },
  dive(o, t) {
    const launch = sstep(0, 0.2, t);
    const reach = sstep(0, 0.16, t) * (1 - sstep(0.4, 0.66, t));
    const slide = launch * (1 - sstep(0.47, 0.83, t));
    const push = sstep(0.41, 0.63, t) * (1 - sstep(0.65, 0.9, t));
    const kick = Math.sin(Math.PI * sstep(0.1, 0.46, t));
    // Extend both forearms, trail the legs, plant the palms and tuck one knee.
    o.pelvisY = -0.72 * slide - 0.19 * push;
    o.pelvisRX = -1.39 * slide;
    o.spineRX = -0.14 * slide + 0.34 * push;
    o.spineRZ = 0.08 * kick - 0.12 * push;
    o.neckRX = 0.67 * slide + 0.16 * push;
    o.hipLX = 0.54 * (1 - slide) + 0.87 * push;
    o.hipRX = 0.54 * (1 - slide) + 0.15 * push;
    o.kneeL = 1.03 * (1 - slide) + 0.54 * kick + 1.25 * push;
    o.kneeR = 1.03 * (1 - slide) + 0.24 * kick + 0.6 * push;
    o.hipLZ -= 0.14 * slide; o.hipRZ += 0.14 * slide;
    o.shLX = o.shRX = 0.57 + 2.24 * reach + 0.29 * push;
    o.shLZ = 0.19 * reach - 0.28 * push;
    o.shRZ = -o.shLZ;
    o.elL = o.elR = 0.05 + 0.45 * (1 - reach) + 0.8 * push;
  },
  celebrate(o, t, a) {
    if (a.variant % 2 === 0) {
      const hop = Math.abs(Math.sin(t * 5.5));
      o.lift = 0.2 * hop;
      o.shLX = o.shRX = 2.9 + 0.15 * Math.sin(t * 11);
      o.shLZ = -0.45;
      o.shRZ = 0.45;
      o.elL = o.elR = 0.25;
      o.kneeL = o.kneeR = 0.15 + 0.5 * (1 - hop);
      o.hipLX = o.hipRX = 0.1 + 0.25 * (1 - hop);
      o.neckRX = 0.3;
    } else {
      const pump = Math.max(0, Math.sin(t * 8));
      crouch(o, 0.35);
      o.shRX = 2.2 + 0.7 * pump;
      o.elR = 1.9 - 0.9 * pump;
      o.shRZ = 0.25;
      o.shLX = 0.7;
      o.elL = 1.6;
      o.shLZ = -0.2;
      o.spineRX = -0.15;
      o.neckRX = 0.3;
    }
  },
  sad(o, t) {
    o.hipLX = o.hipRX = 0.95;
    o.kneeL = o.kneeR = 0.55;
    o.hipLZ = -0.1;
    o.hipRZ = 0.1;
    o.spineRX = -0.75 + 0.03 * Math.sin(t * 2);
    o.neckRX = -0.35;
    o.shLX = o.shRX = 0.85;
    o.shLZ = -0.08;
    o.shRZ = 0.08;
    o.elL = o.elR = 0.15;
  },
  // [dump] setter dump: up from a jump-set look, the left hand flicks the ball over the net while the
  // right hand stays up (the fake); legs tucked as in a jump.
  dump(o, t, a) {
    const k = sstep(0, 0.12, t);               // the flick
    const rel = sstep(0.22, 0.45, t);          // arms come down for the landing
    o.shLX = lerp(lerp(3.15, 2.55, k), 1.2, rel);
    o.shLZ = lerp(-0.05, -0.2, k);
    o.elL = lerp(lerp(1.05, 0.05, k), 0.5, rel);
    o.shRX = lerp(lerp(2.75, 0.95, k), 0.8, rel);   // the right hand drops away: one hand only
    o.shRZ = lerp(0.12, 0.3, k);
    o.elR = lerp(lerp(1.1, 0.9, k), 0.7, rel);
    o.spineRY = -0.3 * k * (1 - rel);          // left shoulder leads
    o.spineRZ = 0.12 * k * (1 - rel);
    o.spineRX = lerp(0.1, -0.12, k);
    o.neckRX = lerp(0.55, 0.25, k);
    o.neckRY = 0.2 * k;
    if (a.air) {
      o.hipLX = 0.35; o.kneeL = 0.75; o.hipRX = 0.15; o.kneeR = 0.45;
    } else {
      crouch(o, 0.3);
    }
  },
  bench(o, t, a) {
    POSES.idle(o, t, a);
    const v = a.variant % 3;
    if (v === 0) { // hands behind the back
      o.shLX = o.shRX = -0.3;
      o.shLZ = -0.06;
      o.shRZ = 0.06;
      o.elL = o.elR = 0.45;
    } else if (v === 1) { // arms crossed
      o.shLX = o.shRX = 0.75;
      o.shLZ = 0.35;
      o.shRZ = -0.35;
      o.elL = o.elR = 1.9;
    } else { // claps now and then
      const on = Math.sin(t * 0.7 + a.seed) > 0.2;
      if (on) {
        o.shLX = o.shRX = 0.85;
        o.shLZ = 0.42;
        o.shRZ = -0.42;
        o.elL = o.elR = 1.3 + 0.25 * Math.sin(t * 14);
      } else {
        o.shLX = o.shRX = -0.3;
        o.elL = o.elR = 0.45;
      }
    }
  },
  // [bench] seated on the team bench (renderer only, bench.js). The pinned feet lift the pelvis to
  // seat height. a.sitVar picks the posture; a.benchMood 'clap' | 'down' | 'lean' overrides the arms.
  sit(o, t, a) { // [bench]
    const v = (a.sitVar ?? a.variant) % 4, sw = Math.sin(t * 1.3 + a.seed); // [bench]
    o.hipLX = o.hipRX = 1.52; o.kneeL = o.kneeR = 1.42; o.hipLZ = -0.13; o.hipRZ = 0.13; // [bench]
    o.spineRX = -0.1 + 0.02 * sw; o.neckRX = 0.06; o.shLZ = -0.1; o.shRZ = 0.1; // [bench]
    if (v === 0) { o.shLX = o.shRX = 0.72; o.elL = o.elR = 0.6; o.shLZ = 0.02; o.shRZ = -0.02; } // [bench] hands on the knees
    else if (v === 1) { o.shLX = o.shRX = 0.75; o.shLZ = 0.35; o.shRZ = -0.35; o.elL = o.elR = 1.9; } // [bench] arms crossed
    else if (v === 2) { o.spineRX = -0.45; o.neckRX = 0.42; o.shLX = o.shRX = 0.95; o.shLZ = 0.12; o.shRZ = -0.12; o.elL = o.elR = 1.75; } // [bench] elbows on the knees
    else { o.spineRX = 0.1; o.shLX = o.shRX = -0.42; o.shLZ = -0.28; o.shRZ = 0.28; o.elL = o.elR = 0.08; } // [bench] leaning back on the hands
    const m = a.benchMood; // [bench]
    if (m === 'clap') { o.spineRX = -0.2; o.shLX = o.shRX = 1.05; o.shLZ = 0.4; o.shRZ = -0.4; o.elL = o.elR = 1.25 + 0.28 * Math.sin(t * 15 + a.seed); } // [bench]
    else if (m === 'down') { o.spineRX = -0.62; o.neckRX = -0.3; o.shLX = o.shRX = 0.9; o.shLZ = 0.05; o.shRZ = -0.05; o.elL = o.elR = 1.2; } // [bench]
    else if (m === 'lean') { o.spineRX = -0.4; o.neckRX = 0.4; o.shLX = o.shRX = 0.8; o.elL = o.elR = 0.7; } // [bench] watching the rally
  }, // [bench]
};

// how quickly a new animation takes over (seconds)
const BLEND = { dump: 0.05, spike: 0.06, serve: 0.06, block: 0.08, jump: 0.08, set: 0.1, pass: 0.1, dive: 0.1,
  run: 0.18, walk: 0.2, idle: 0.25, bench: 0.3, ready: 0.15, sit: 0.45 }; // [bench] sit
// how much the head turns to follow the ball
const LOOK = { idle: 1, ready: 1, walk: 0.8, run: 0.6, pass: 1, set: 1, approach: 0.8, jump: 0.9,
  spike: 0.5, block: 0.8, toss: 0.7, serve: 0.4, dive: 0.3, celebrate: 0, sad: 0, bench: 0.8, dump: 0.6, sit: 0.75 }; // [bench] sit
// ---------------------------------------------------------------------------
// Look: "Sunset Arcade" toy athletes (STYLE.md). Chunky, about 5.5 heads tall: a big round head with
// two dot eyes, mitten hands, big shoes, thick limbs; cel-shaded flat colours with an ink hull.
// The skeleton (bone lengths, joint positions) is unchanged, so every pose still lines up with the sim.
// ---------------------------------------------------------------------------
const HR = 0.205;                 // head radius
const HC = [0, 0.18, -0.01];      // head centre in the neck frame
const HS = [0.97, 1.0, 0.95];     // head ellipsoid scale
const INK = PALETTE.ink;

// shared materials (one program each, reused by every athlete)
let MATS = null;
function mats() {
  if (MATS) return MATS;
  MATS = {
    body: toonMaterial({ vertexColors: true }),
    bodyYou: toonMaterial({ vertexColors: true, rim: PALETTE.sun, rimStrength: 0.3 }),
    ink: outlineMaterial(INK, 2.1, 0.009, 0.045),
    sun: outlineMaterial(PALETTE.sun, 1.9, 0.012, 0.032),
    sunInk: outlineMaterial(INK, 3.5, 0.022, 0.06),
  };
  return MATS;
}

/** Point on the head sphere: az = 0 back (+z), PI front (-z); el = 0 equator, PI/2 top. */
function onHead(az, el, r = HR) {
  return [HC[0] + r * HS[0] * Math.sin(az) * Math.cos(el), HC[1] + r * HS[1] * Math.sin(el),
    HC[2] + r * HS[2] * Math.cos(az) * Math.cos(el)];
}

function hairParts(style, color) {
  const parts = [];
  const cap = (rs, theta, tilt, ys = 1.06) => parts.push({
    geo: new THREE.SphereGeometry(HR * rs, segs(16), segs(9, 5), 0, TAU, 0, theta),
    matrix: mat(HC, [tilt, 0, 0], [HS[0], ys, HS[2]]),
    color,
  });
  const blob = (p, r, sc = [1, 1, 1], rot = [0, 0, 0]) => parts.push({
    geo: ellipsoid(r * sc[0], r * sc[1], r * sc[2], 9, 6), matrix: mat(p, rot), color,
  });
  switch (style) {
    case 'bald':
      break;
    case 'buzz':
      cap(1.035, 1.32, 0.42);
      break;
    case 'pony':
      cap(1.07, 1.48, 0.5);
      blob(onHead(0, 0.35, HR * 1.05), 0.045);
      parts.push({ geo: new THREE.CapsuleGeometry(0.05, 0.16, 3, segs(8)), matrix: mat([0, HC[1] - 0.06, HC[2] + HR * 1.12], [-0.45, 0, 0]), color });
      break;
    case 'bun':
      cap(1.07, 1.48, 0.5);
      blob(onHead(0, 0.95, HR * 1.12), 0.078);
      break;
    case 'curly': {
      cap(1.1, 1.58, 0.4);
      for (const el of [0.25, 0.8, 1.3]) {
        const n = el > 1.2 ? 4 : 8;
        for (let i = 0; i < n; i++) {
          const az = (i / n) * TAU + el;
          if (Math.abs(wrapAngle(az - Math.PI)) < 1.05 && el < 1.0) continue; // keep the face clear
          blob(onHead(az, el, HR * 1.1), 0.058);
        }
      }
      break;
    }
    case 'long':
      cap(1.08, 1.62, 0.5);
      parts.push({
        geo: new THREE.CylinderGeometry(HR * 1.04, HR * 1.2, 0.3, segs(14), 1, true, -1.75, 3.5),
        matrix: mat([0, HC[1] - 0.12, HC[2] + 0.012]),
        color,
      });
      break;
    case 'mohawk':
      cap(1.02, 1.3, 0.42);
      for (const e of [-0.5, -0.05, 0.4, 0.85, 1.3]) {
        const m = mat(HC, [e, 0, 0]).multiply(mat([0, HR * 1.1, 0], [0, 0, 0], [1, 1, 1]));
        parts.push({ geo: new THREE.ConeGeometry(0.04, 0.12, 5), matrix: m, color });
      }
      break;
    case 'braids':
      cap(1.06, 1.5, 0.5);
      for (let i = -1.5; i <= 1.5; i++) {
        parts.push({
          geo: new THREE.CapsuleGeometry(0.026, 0.22, 2, segs(6)),
          matrix: mat([i * 0.05, HC[1] - 0.13, HC[2] + HR * 0.92 - Math.abs(i) * 0.012], [-0.18, 0, 0]),
          color,
        });
      }
      break;
    default: // short: a cap with a chunky front swoop
      cap(1.07, 1.42, 0.52);
      blob(onHead(Math.PI + 0.42, 0.78, HR * 1.0), 0.06, [1.1, 0.75, 1]);
      blob(onHead(Math.PI - 0.05, 0.82, HR * 1.02), 0.066, [1.15, 0.8, 1]);
      blob(onHead(Math.PI - 0.5, 0.72, HR * 1.0), 0.056, [1.05, 0.72, 1]);
      break;
  }
  return parts;
}

// level of detail while a body is being built: 1 = full, ~0.62 = 'low' quality (fewer segments)
let LOD = 1;
const segs = (n, min = 5) => Math.max(min, Math.round(n * LOD));

/**
 * Smooth limb by revolving a profile around the bone axis (y). prof: [[radius, y], ...] listed from
 * the top of the limb (y = 0 at the joint) down; ends with radius 0 so the limb is closed.
 */
function lathe(prof, seg = 10) {
  seg = segs(seg, 6);
  const pts = [];
  for (let i = prof.length - 1; i >= 0; i--) pts.push(new THREE.Vector2(prof[i][0], prof[i][1]));
  return new THREE.LatheGeometry(pts, seg);
}

/** Widen a limb part around its bone axis (y) for the chunky toy look. */
const fat = (g, k) => g.scale(k, 1, k);

function ellipsoid(rx, ry, rz, w = 12, h = 8) {
  const g = new THREE.SphereGeometry(1, segs(w), segs(h, 4));
  g.scale(rx, ry, rz);
  return g;
}

/** Chunky torso (wide shoulders, short waist); same UVs as the jersey cylinder. */
function torsoGeometry() {
  const H = 0.52;
  const g = new THREE.CylinderGeometry(1, 1, H, segs(20, 12), segs(7, 5), false, Math.PI / 2, TAU);
  // radius and depth along the height (t = 0 hem .. 1 shoulders)
  const R = [[0, 0.2], [0.25, 0.194], [0.5, 0.208], [0.72, 0.232], [0.88, 0.24], [0.96, 0.226], [1, 0.18]];
  const D = [[0, 0.7], [0.4, 0.68], [0.75, 0.7], [1, 0.64]];
  const curve = (tab, t) => {
    for (let i = 1; i < tab.length; i++) {
      if (t <= tab[i][0]) {
        const k = (t - tab[i - 1][0]) / (tab[i][0] - tab[i - 1][0]);
        const e = k * k * (3 - 2 * k);
        return tab[i - 1][1] + (tab[i][1] - tab[i - 1][1]) * e;
      }
    }
    return tab[tab.length - 1][1];
  };
  const pa = g.attributes.position;
  for (let i = 0; i < pa.count; i++) {
    const y = pa.getY(i);
    const t = clamp((y + H / 2) / H, 0, 1);
    const r = curve(R, t);
    const wx = 1 + 0.1 * sstep(0.55, 1, t);
    pa.setXYZ(i, pa.getX(i) * r * wx, y + H / 2 - 0.02, pa.getZ(i) * r * curve(D, t));
  }
  g.computeVertexNormals();
  return g;
}

/** Part lists per body segment (each in its joint's frame) + the torso geometry. */
function buildParts(look, colors) {
  const skin = colors.skin;
  const jersey = colors.jersey;
  const sleeves = look.sleeves || 'short';
  const bare = !!look.barefoot;
  const hairCol = look.hairColor || '#2b1d14';
  const G = {};

  G.pelvis = ([
    { geo: new THREE.CylinderGeometry(0.2, 0.215, 0.24, segs(16)), matrix: mat([0, -0.03, 0], [0, 0, 0], [1, 1, 0.72]), color: colors.shorts },
    // waistband in the team accent
    { geo: new THREE.CylinderGeometry(0.203, 0.203, 0.035, segs(16), 1, true), matrix: mat([0, 0.075, 0], [0, 0, 0], [1, 1, 0.72]), color: colors.sole, noOutline: true },
  ]);
  G.thigh = ([
    // shorts leg, flared
    { geo: new THREE.CylinderGeometry(0.135, 0.145, 0.23, segs(12)), matrix: mat([0, -0.085, 0]), color: colors.shorts },
    { geo: fat(lathe([[0, 0.03], [0.1, 0.01], [0.122, -0.08], [0.122, -0.2], [0.112, -0.33], [0.098, -0.44], [0.06, -0.5], [0, -0.52]]), 1.1), color: skin },
  ]);
  G.shin = ([
    // knee pad (rounded, sits on the front of the knee)
    { geo: ellipsoid(0.128, 0.11, 0.124, 10, 7), matrix: mat([0, -0.025, -0.012]), color: colors.kneepads },
    // chunky calf, slim ankle
    { geo: fat(lathe([[0, 0.03], [0.088, 0.01], [0.098, -0.08], [0.094, -0.18], [0.082, -0.3], [0.068, -0.38], [0, -0.43]]), 1.15), color: skin },
  ]);
  if (bare) {
    G.shin.push(
      { geo: ellipsoid(0.07, 0.042, 0.14, 10, 6), matrix: mat([0, -0.44, -0.05]), color: skin },
    );
  } else {
    G.shin.push(
      // sock
      { geo: new THREE.CylinderGeometry(0.072, 0.068, 0.12, segs(10)), matrix: mat([0, -0.36, 0]), color: '#FFF4E0' },
      // big toy shoe: rounded upper, heel, thick sole in the team accent
      // [deals] look.shoe / look.shoeSole / look.shoeStripe: a sponsor's shoe (same merged mesh: no extra draw call)
      { geo: ellipsoid(0.084, 0.058, 0.16, 12, 7), matrix: mat([0, -0.425, -0.06]), color: look.shoe || '#FFF4E0' },
      { geo: ellipsoid(0.078, 0.064, 0.078, 9, 6), matrix: mat([0, -0.418, 0.03]), color: look.shoe || '#FFF4E0' },
      { geo: new THREE.CylinderGeometry(1, 1, 0.03, segs(14)), matrix: mat([0, -0.465, -0.05], [0, 0, 0], [0.09, 1, 0.17]), color: look.shoeSole || colors.sole },
    );
    if (look.shoeStripe) G.shin.push({ geo: ellipsoid(0.093, 0.026, 0.115, 10, 4), matrix: mat([0, -0.428, -0.055], [0.38, 0, 0]), color: look.shoeStripe, noOutline: true }); // [deals] the brand's swoosh-free stripe
  }
  G.torso = torsoGeometry();

  const head = [
    { geo: new THREE.CylinderGeometry(0.075, 0.085, 0.1, segs(10)), matrix: mat([0, 0.02, 0.005]), color: skin },
    { geo: new THREE.SphereGeometry(HR, segs(18), segs(12)), matrix: mat(HC, [0, 0, 0], HS), color: skin },
    // ears
    { geo: ellipsoid(0.02, 0.036, 0.03, 8, 5), matrix: mat([-HR * HS[0] - 0.004, HC[1] - 0.01, HC[2] + 0.01]), color: skin },
    { geo: ellipsoid(0.02, 0.036, 0.03, 8, 5), matrix: mat([HR * HS[0] + 0.004, HC[1] - 0.01, HC[2] + 0.01]), color: skin },
    // face: two tall dot eyes and chunky brows (no outline hull for these)
    { geo: ellipsoid(0.03, 0.047, 0.02, 8, 6), matrix: mat(onHead(Math.PI + 0.36, 0.03, HR * 0.97), [0, -0.36, 0]), color: INK, noOutline: true },
    { geo: ellipsoid(0.03, 0.047, 0.02, 8, 6), matrix: mat(onHead(Math.PI - 0.36, 0.03, HR * 0.97), [0, 0.36, 0]), color: INK, noOutline: true },
    { geo: ellipsoid(0.036, 0.011, 0.016, 6, 4), matrix: mat(onHead(Math.PI + 0.4, 0.38, HR * 0.97), [0.35, -0.4, -0.18]), color: hairCol, noOutline: true },
    { geo: ellipsoid(0.036, 0.011, 0.016, 6, 4), matrix: mat(onHead(Math.PI - 0.4, 0.38, HR * 0.97), [0.35, 0.4, 0.18]), color: hairCol, noOutline: true },
    ...hairParts(look.hair || 'short', hairCol),
  ];
  if (look.headband) {
    head.push({
      geo: new THREE.TorusGeometry(HR * 1.0, 0.022, 6, segs(20)),
      matrix: mat([0, HC[1] + 0.05, HC[2] + 0.005], [Math.PI / 2 + 0.28, 0, 0], [HS[0], HS[2], 1]),
      color: look.headband,
    });
  }
  G.head = head;

  const armTop = sleeves === 'tank' ? skin : jersey;
  const upper = [
    // deltoid: rounds the shoulder into the arm
    { geo: ellipsoid(0.11, 0.105, 0.106, 10, 7), matrix: mat([0, -0.03, 0]), color: armTop },
    { geo: fat(lathe([[0, 0.0], [0.082, -0.03], [0.086, -0.1], [0.082, -0.2], [0.078, -0.3], [0.05, -0.36], [0, -0.37]]), 1.22), color: sleeves === 'long' ? jersey : skin },
  ];
  if (sleeves !== 'tank') {
    upper.push({ geo: new THREE.CylinderGeometry(0.118, 0.11, 0.16, segs(12)), matrix: mat([0, -0.07, 0]), color: jersey });
  }
  G.upper = upper;
  G.fore = ([
    { geo: fat(lathe([[0, 0.04], [0.074, 0.02], [0.078, -0.06], [0.074, -0.16], [0.066, -0.27], [0.04, -0.31], [0, -0.32]]), 1.25), color: sleeves === 'long' ? jersey : skin },
    // big mitten hand and a thumb
    { geo: ellipsoid(0.09, 0.094, 0.062, 9, 6), matrix: mat([0, -0.36, -0.004]), color: skin },
    { geo: ellipsoid(0.036, 0.05, 0.036, 6, 5), matrix: mat([0, -0.33, -0.072], [-0.6, 0, 0]), color: skin },
  ]);
  if (look.wristband) G.fore.push({ geo: new THREE.CylinderGeometry(0.088, 0.088, 0.05, segs(10)), matrix: mat([0, -0.27, 0]), color: look.wristband });
  return G;
}

// ---------------------------------------------------------------------------
// Jersey: flat kit colours, the team pattern, a big ink-edged number on the back.
// The torso cylinder starts at thetaStart = PI/2, so on this canvas:
//   x = 0 right side seam, 128 FRONT centre, 256 left side, 384 BACK centre. Top = shoulders.
// ---------------------------------------------------------------------------
const JW = 512;
const JH = 256;
const FRONT = 128;
const BACK = 384;
const NUM_FONT = '"Baloo 2", "Arial Black", "Helvetica Neue", Arial, sans-serif'; // Baloo 2 is bundled in /fonts (index.html)

function jerseyPattern(g, style, prim, sec, acc) {
  g.fillStyle = prim;
  g.fillRect(0, 0, JW, JH);
  g.fillStyle = sec;
  switch (style) {
    case 'stripes':
      for (let x = 8; x < JW; x += 64) g.fillRect(x, 0, 26, JH);
      break;
    case 'sash':
      for (const [cx, dir] of [[FRONT, -1], [BACK, 1]]) {
        g.save();
        g.translate(cx, JH / 2);
        g.rotate(dir * 0.62);
        g.fillRect(-280, -34, 560, 68);
        g.fillStyle = acc;
        g.fillRect(-280, -42, 560, 8);
        g.fillRect(-280, 34, 560, 8);
        g.restore();
        g.fillStyle = sec;
      }
      break;
    case 'split':
      g.fillRect(BACK, 0, JW - BACK, JH);
      g.fillRect(0, 0, FRONT, JH);
      g.fillStyle = acc;
      g.fillRect(FRONT - 4, 0, 8, JH);
      g.fillRect(BACK - 4, 0, 8, JH);
      break;
    case 'chevron':
      for (const cx of [FRONT, BACK]) {
        g.beginPath();
        g.moveTo(cx - 150, 24); g.lineTo(cx, 130); g.lineTo(cx + 150, 24);
        g.lineTo(cx + 150, 80); g.lineTo(cx, 186); g.lineTo(cx - 150, 80);
        g.closePath();
        g.fill();
      }
      break;
    case 'hoops':
      g.fillRect(0, 70, JW, 44);
      g.fillRect(0, 168, JW, 44);
      break;
    case 'side':
      g.fillRect(0, 0, 50, JH);
      g.fillRect(JW - 50, 0, 50, JH);
      g.fillRect(256 - 50, 0, 100, JH);
      break;
    default: // solid: chunky side panels
      g.fillRect(0, 0, 22, JH);
      g.fillRect(JW - 22, 0, 22, JH);
      g.fillRect(256 - 22, 0, 44, JH);
      break;
  }
}

function toonJersey(team, player, libero, small) {
  const c = makeCanvas(JW, JH);
  const g = c.getContext('2d');
  const col = (team && team.colors) || {};
  const prim = libero ? (team.liberoColor || '#ffd60a') : (col.primary || '#1d3557');
  const sec = libero ? (col.primary || '#1d3557') : (col.secondary || '#ffffff');
  const acc = col.accent || sec;
  jerseyPattern(g, libero ? 'solid' : (team && team.style) || 'solid', prim, sec, acc);
  // collar band + V-neck, ink hem
  g.fillStyle = libero ? sec : acc;
  g.fillRect(0, 0, JW, 14);
  g.beginPath();
  g.moveTo(FRONT - 38, 10); g.lineTo(FRONT, 48); g.lineTo(FRONT + 38, 10); g.closePath();
  g.fill();
  g.fillStyle = INK;
  g.fillRect(0, JH - 12, JW, 12);
  if (player && player.num !== undefined && player.num !== null) {
    const num = String(player.num);
    const numCol = readable(prim, libero ? sec : (col.number || '#ffffff'));
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.strokeStyle = INK;
    // back: one huge number (reads from the camera behind your own team)
    g.font = `800 ${num.length > 1 ? 150 : 168}px ${NUM_FONT}`;
    g.lineWidth = 22;
    g.strokeText(num, BACK, 136);
    g.fillStyle = numCol;
    g.fillText(num, BACK, 136);
    // front: smaller number
    g.font = `800 84px ${NUM_FONT}`;
    g.lineWidth = 14;
    g.strokeText(num, FRONT + 4, 128);
    g.fillText(num, FRONT + 4, 128);
  }
  if (player && player.patch && player.patch.word) drawPatch(g, player.patch); // [deals] sponsor on the back (under the number) and the chest
  const tex = toTexture(c, { mipmaps: !small });
  tex.anisotropy = 4;
  return tex;
}

/** [deals] Kit sponsor patch: an ink-edged sticker strip in the brand colours with its word and mark. */
function drawPatch(g, pt) {
  const word = String(pt.word).toUpperCase().slice(0, 12);
  const strip = (cx, cy, w, h, px) => {
    g.save();
    g.fillStyle = INK;
    g.beginPath(); g.roundRect ? g.roundRect(cx - w / 2 - 4, cy - h / 2 - 4, w + 8, h + 8, 10) : g.rect(cx - w / 2 - 4, cy - h / 2 - 4, w + 8, h + 8); g.fill();
    g.fillStyle = pt.main || '#3B2A7A';
    g.beginPath(); g.roundRect ? g.roundRect(cx - w / 2, cy - h / 2, w, h, 7) : g.rect(cx - w / 2, cy - h / 2, w, h); g.fill();
    brandMark(g, pt.mark, cx - w / 2 + h * 0.55, cy, h * 0.32, readable(pt.main || '#3B2A7A', pt.text || '#FFF4E0'), pt.main);
    g.fillStyle = readable(pt.main || '#3B2A7A', pt.text || '#FFF4E0');
    g.textAlign = 'center'; g.textBaseline = 'middle';
    let f = px; g.font = `800 ${f}px ${NUM_FONT}`;
    while (f > 10 && g.measureText(word).width > w - h * 1.2) { f -= 2; g.font = `800 ${f}px ${NUM_FONT}`; }
    g.fillText(word, cx + h * 0.28, cy + 1);
    g.restore();
  };
  strip(BACK, 222, 170, 34, 26);
  strip(FRONT + 4, 192, 120, 26, 18);
}

// ---------------------------------------------------------------------------
// Athlete
// ---------------------------------------------------------------------------
export class Athlete {
  /**
   * @param {object} o
   * @param {object} o.team      team definition
   * @param {object|null} o.player  roster entry (null for the referee)
   * @param {boolean} o.libero
   * @param {THREE.Material} [o.bodyMaterial]  ignored since the cel-shaded restyle: every athlete
   *        shares this module's toon material (kept in the signature for compatibility)
   * @param {number} o.seed       any number, varies idle motion / celebration style
   * @param {'low'|'high'} [o.detail]  'low': fewer segments and no ink outline (low quality setting)
   */
  constructor(o) {
    const team = o.team || {};
    const player = o.player || {};
    const look = player.look || {};
    const tc = team.colors || {};
    const libero = !!o.libero;
    const jerseyCol = libero ? (team.liberoColor || '#ffd60a') : (tc.primary || '#1d3557');
    const skinIdx = clamp(Math.round(look.skin ?? 2), 0, 5);
    const colors = {
      skin: SKIN_TONES[skinIdx],
      jersey: jerseyCol,
      shorts: tc.shorts || '#1b1b1b',
      kneepads: look.kneepads || '#1b1b1b',
      sole: tc.accent || '#333333',
    };
    const height = clamp(Number(look.height) || 1.85, 1.55, 2.2);
    this.scale = height / BASE_H;
    this.seed = Number(o.seed) || 0;
    this.variant = Math.abs(Math.floor(this.seed * 7.31)) % 6;
    const low = o.detail === 'low';

    LOD = low ? (Number(o.lod) > 0 ? clamp(Number(o.lod), 0.3, 1) : 0.62) : 1; // [bench] o.lod: coarser models for the seated reserves
    const G = buildParts(look, colors);
    LOD = 1;
    const M = mats();
    this.jerseyTex = toonJersey(team, o.player || null, libero, low);
    this.jerseyMat = toonMaterial({ map: this.jerseyTex });

    // --- skeleton (bones are plain Object3Ds, so the poses rotate them directly)
    const bones = [];
    const bone = (parent, x, y, z) => {
      const b = new THREE.Bone();
      b.position.set(x, y, z);
      if (parent) parent.add(b);
      bones.push(b);
      return b;
    };
    const marker = (parent, x, y, z) => {
      const m = new THREE.Object3D();
      m.position.set(x, y, z);
      parent.add(m);
      return m;
    };
    const pelvis = (this.pelvis = bone(null, 0, HIP_Y, 0));
    const leg = (side) => {
      const hip = bone(pelvis, side * 0.1, -0.03, 0);
      const knee = bone(hip, 0, -THIGH, 0);
      return { hip, knee, foot: marker(knee, 0, -SHIN, -0.03) };
    };
    this.legL = leg(-1);
    this.legR = leg(1);
    const spine = (this.spine = bone(pelvis, 0, 0.06, 0));
    const neck = (this.neck = bone(spine, 0, 0.53, 0));
    neck.rotation.order = 'YXZ';
    this.headMark = marker(neck, 0, 0.05, 0);
    this.headTop = marker(neck, 0, HC[1] + HR * 1.1, 0); // top of the hair, for markers above the head
    const arm = (side) => {
      const sh = bone(spine, side * 0.235, 0.465, 0);
      const el = bone(sh, 0, -UPPER, 0);
      return { sh, el, hand: marker(el, 0, -FORE, 0) };
    };
    this.armL = arm(-1);
    this.armR = arm(1);

    // --- one rigidly skinned mesh for everything but the jersey torso (1 draw call),
    //     plus a slightly simpler copy without the face details for the ink hull
    pelvis.updateMatrixWorld(true); // bind pose, relative to the skinned mesh
    const parts = [];
    const addSeg = (list, b) => {
      const bi = bones.indexOf(b);
      const bm4 = b.matrixWorld.clone();
      for (const part of list) {
        parts.push({ geo: part.geo, color: part.color, skin: bi, noOutline: !!part.noOutline,
          matrix: bm4.clone().multiply(part.matrix || new THREE.Matrix4()) });
      }
    };
    addSeg(G.pelvis, pelvis);
    for (const lg of [this.legL, this.legR]) {
      addSeg(G.thigh, lg.hip);
      addSeg(G.shin, lg.knee);
    }
    addSeg(G.head, neck);
    for (const am of [this.armL, this.armR]) {
      addSeg(G.upper, am.sh);
      addSeg(G.fore, am.el);
    }
    const bodyGeo = mergeParts(parts, { skin: true });
    const hullGeo = mergeParts(parts.filter((p) => !p.noOutline), { skin: true, color: false });
    for (const part of parts) part.geo.dispose();
    this.geos = [bodyGeo, hullGeo, G.torso];

    const root = (this.root = new THREE.Group());
    const body = (this.body = new THREE.Group());
    body.scale.setScalar(this.scale);
    root.add(body);
    const skinned = new THREE.SkinnedMesh(bodyGeo, M.body);
    skinned.frustumCulled = false; // bones move far from the bind pose (dives, jumps)
    skinned.add(pelvis);
    body.add(skinned);
    root.updateMatrixWorld(true);
    this.skeleton = new THREE.Skeleton(bones);
    skinned.bind(this.skeleton);
    this.skinned = skinned;

    const torso = new THREE.Mesh(G.torso, this.jerseyMat);
    spine.add(torso);
    this.meshes = [skinned, torso];

    // ink hull (created on demand): hull = [body, torso]; outer = wider ink ring around the yellow
    // "you" hull, so the highlighted athlete reads as a sticker on any floor
    this.hull = null;
    this.outer = null;
    this.outlinesOn = !low;
    this.highlight = false;
    this.refreshHulls();

    // animation state
    this.cur = neutral({});
    this.from = neutral({});
    this.tgt = neutral({});
    this.anim = null;
    this.animT = 0;
    this.blendT = 1;
    this.blendDur = 0.15;
    this.phase = this.seed;
    this.vx = 0;
    this.vz = 0;
    this.wf = 1;
    this.wl = 0;
    this.spd = 0;
    this.air = false;
    this.lastX = null;
    this.lastZ = null;
    this.faceCur = null;
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.pinOffset = 0;
    this.time = 0;
  }

  makeHull(material) {
    const sk = new THREE.SkinnedMesh(this.geos[1], material);
    sk.frustumCulled = false;
    this.body.add(sk);
    sk.bind(this.skeleton, this.skinned.bindMatrix);
    const to = new THREE.Mesh(this.geos[2], material);
    this.spine.add(to);
    watchOutline(sk);
    watchOutline(to);
    return [sk, to];
  }

  refreshHulls() {
    const M = mats();
    const needHull = this.outlinesOn || this.highlight;
    if (needHull && !this.hull) this.hull = this.makeHull(M.ink);
    if (this.hull) {
      const m = this.highlight ? M.sun : M.ink;
      for (const h of this.hull) { h.visible = needHull; h.material = m; }
    }
    const needOuter = this.highlight && this.outlinesOn;
    if (needOuter && !this.outer) this.outer = this.makeHull(M.sunInk);
    if (this.outer) for (const h of this.outer) h.visible = needOuter;
    // warm yellow rim on the highlighted athlete
    this.skinned.material = this.highlight ? M.bodyYou : M.body;
    const u = this.jerseyMat.toonUniforms;
    u.uRimCol.value.set(this.highlight ? PALETTE.sun : PALETTE.cream);
    u.uRim.value = this.highlight ? 0.3 : 0.22;
  }

  /** Ink outlines on / off (off on the Low tier; the highlighted athlete keeps its yellow hull). */
  setOutlines(on) {
    on = !!on;
    if (on === this.outlinesOn) return;
    this.outlinesOn = on;
    this.refreshHulls();
  }

  /** "Your player": yellow hull + outer ink hull + yellow rim. */
  setHighlight(on) {
    on = !!on;
    if (on === this.highlight) return;
    this.highlight = on;
    this.refreshHulls();
  }

  setShadows(on) {
    for (const m of this.meshes) m.castShadow = on;
  }

  /**
   * @param {object} p   state.players[i] (or a fake player for the referee)
   * @param {number} dt  seconds
   * @param {object|null} ball state.ball
   */
  update(p, dt, ball) {
    this.time += dt;
    const x = Number(p.x) || 0;
    const z = Number(p.z) || 0;
    const y = Math.max(0, Number(p.y) || 0);
    const face = Number(p.face) || 0;
    const root = this.root;

    // facing, smoothed along the short way round
    if (this.faceCur === null) this.faceCur = face;
    else this.faceCur = wrapAngle(this.faceCur + wrapAngle(face - this.faceCur) * (1 - Math.exp(-dt * 16)));
    root.rotation.y = this.faceCur;

    // velocity estimate -> direction of travel relative to facing
    if (this.lastX !== null && dt > 0) {
      let vx = (x - this.lastX) / dt;
      let vz = (z - this.lastZ) / dt;
      if (Math.hypot(x - this.lastX, z - this.lastZ) > 2.5) { vx = 0; vz = 0; } // teleport
      const k = 1 - Math.exp(-dt * 10);
      this.vx += (vx - this.vx) * k;
      this.vz += (vz - this.vz) * k;
    }
    this.lastX = x;
    this.lastZ = z;
    const measured = Math.hypot(this.vx, this.vz);
    this.spd = Number.isFinite(p.speed) ? p.speed : measured;
    if (measured > 0.3) {
      const f = this.faceCur;
      const fx = -Math.sin(f);
      const fz = -Math.cos(f);
      const rx = Math.cos(f);
      const rz = -Math.sin(f);
      this.wf = (this.vx * fx + this.vz * fz) / measured;
      this.wl = (this.vx * rx + this.vz * rz) / measured;
    } else {
      this.wf = 1;
      this.wl = 0;
    }
    this.air = p.grounded ? false : y > 0.03;

    // animation selection and blending
    let anim = 'idle';
    if (POSES[p.anim]) anim = p.anim;
    else if (p.onCourt === false) anim = 'bench';
    const t = Number.isFinite(p.animT) ? p.animT : this.animT + dt;
    if (anim !== this.anim || t < this.animT - 0.05) {
      for (const k of KEYS) this.from[k] = this.cur[k];
      this.blendT = 0;
      this.blendDur = BLEND[anim] ?? 0.12;
      this.anim = anim;
    }
    this.animT = t;
    this.blendT += dt;

    let freq = 0;
    if (anim === 'walk') freq = 0.7 + 0.35 * this.spd;
    else if (anim === 'run') freq = 0.9 + 0.17 * this.spd;
    else if (anim === 'approach') freq = 2.3;
    else if (anim === 'ready') freq = 1.4 + 0.2 * this.spd;
    this.phase = (this.phase + dt * TAU * freq) % (TAU * 1000);

    const o = neutral(this.tgt);
    POSES[anim](o, t, this);
    const w = sstep(0, 1, clamp(this.blendT / this.blendDur, 0, 1));
    const cur = this.cur;
    for (const k of KEYS) cur[k] = this.from[k] + (o[k] - this.from[k]) * w;

    // head follows the ball
    let yaw = 0;
    let pitch = 0;
    const lw = LOOK[anim] ?? 0.8;
    if (ball && ball.visible !== false && lw > 0) {
      const dx = (Number(ball.x) || 0) - x;
      const dz = (Number(ball.z) || 0) - z;
      const c = Math.cos(this.faceCur);
      const s = Math.sin(this.faceCur);
      const lx = dx * c - dz * s;
      const lz = dx * s + dz * c;
      yaw = clamp(Math.atan2(-lx, -lz), -1.1, 1.1) * lw;
      const dh = Math.hypot(dx, dz);
      pitch = clamp(Math.atan2((Number(ball.y) || 0) - (y + 1.7 * this.scale), Math.max(0.3, dh)), -0.6, 0.9) * lw;
      if (Math.abs(Math.atan2(-lx, -lz)) > 2.2) { yaw *= 0.3; pitch *= 0.3; } // ball behind: don't twist
    }
    const kl = 1 - Math.exp(-dt * 8);
    this.lookYaw += (yaw - this.lookYaw) * kl;
    this.lookPitch += (pitch - this.lookPitch) * kl;

    // apply joints
    this.pelvis.position.y = HIP_Y + cur.pelvisY;
    this.pelvis.rotation.x = cur.pelvisRX;
    this.spine.rotation.set(cur.spineRX, cur.spineRY, cur.spineRZ);
    this.neck.rotation.set(cur.neckRX + this.lookPitch * 0.7, cur.neckRY + this.lookYaw * 0.8, 0);
    this.legL.hip.rotation.set(cur.hipLX, 0, cur.hipLZ);
    this.legR.hip.rotation.set(cur.hipRX, 0, cur.hipRZ);
    this.legL.knee.rotation.x = -cur.kneeL;
    this.legR.knee.rotation.x = -cur.kneeR;
    this.armL.sh.rotation.set(cur.shLX, 0, cur.shLZ);
    this.armR.sh.rotation.set(cur.shRX, 0, cur.shRZ);
    this.armL.el.rotation.x = cur.elL;
    this.armR.el.rotation.x = cur.elR;

    // keep the feet on the floor (or at least nothing below it)
    root.position.set(x, y, z);
    root.updateMatrixWorld(true);
    const fy = (o3) => o3.matrixWorld.elements[13] - y;
    if (anim === 'dive') {
      const low = Math.min(fy(this.legL.foot), fy(this.legR.foot), fy(this.legL.knee), fy(this.legR.knee),
        fy(this.armL.hand), fy(this.armR.hand), fy(this.headMark) - 0.12 * this.scale);
      this.pinOffset = Math.max(0, 0.02 - low);
    } else if (!this.air) {
      this.pinOffset = -Math.min(fy(this.legL.foot), fy(this.legR.foot));
    } else {
      this.pinOffset *= Math.exp(-dt * 12);
    }
    root.position.y = y + this.pinOffset + cur.lift * this.scale;
  }

  dispose() {
    for (const g of this.geos) g.dispose();
    this.skeleton.dispose();
    this.jerseyTex.dispose();
    this.jerseyMat.dispose();
    if (this.root.parent) this.root.parent.remove(this.root);
  }
}
