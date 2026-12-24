// Spikeline Volleyball renderer: "Sunset Arcade" cel shading and ink outlines (see STYLE.md).
//
// toonMaterial(): an unlit MeshBasicMaterial with a two-tone cel step (warm lit tone, cool indigo
//   shadow tone) from one fixed "sunset" key direction, plus a thin crisp rim. It does not depend
//   on the scene lights, so characters keep the palette colours on every venue and tier.
//   Works for skinned and plain meshes, vertex colours and/or a map.
// outlineMaterial(): inverted-hull outline. Draw the same geometry again with this material
//   (BackSide); each vertex is pushed out along its normal by a width given in CSS pixels, clamped
//   to a world-size range, so far players keep a readable line and near ones don't get blobby.
//   Call watchOutline(mesh) on every hull mesh so the material knows the canvas size.

import * as THREE from '../../lib/three.module.min.js';

export const PALETTE = {
  ink: '#1B1033', indigo: '#2A1B5C', indigoHi: '#3B2A7A', coral: '#FF5A4E', sun: '#FFD23F',
  teal: '#19C3B1', cream: '#FFF4E0', court: '#F2A65A', courtOut: '#E07B39', sand: '#F6D49A',
};

// key light: high, from the camera's left and a little behind it (sunset from one side)
const KEY = new THREE.Vector3(-0.62, 0.74, 0.26).normalize();

// one uniform object for the canvas height, shared by every outline material
const RES = { value: 390 };
const _v2 = new THREE.Vector2();
function trackRes(renderer) {
  renderer.getDrawingBufferSize(_v2);
  const pr = renderer.getPixelRatio() || 1;
  RES.value = Math.max(1, _v2.y / pr);
}

/**
 * @param {object} o
 * @param {THREE.Texture} [o.map]
 * @param {boolean} [o.vertexColors]
 * @param {string} [o.color]
 * @param {string} [o.rim]          rim colour
 * @param {number} [o.rimStrength]  0..1
 * @param {number[]} [o.shadow]     multiplier for the shadow side (linear rgb)
 * @param {number[]} [o.lit]        multiplier for the lit side
 */
export function toonMaterial(o = {}) {
  const m = new THREE.MeshBasicMaterial({
    map: o.map || null,
    vertexColors: !!o.vertexColors,
    color: o.color || '#ffffff',
    toneMapped: false,
  });
  const u = {
    uKey: { value: KEY },
    uShade: { value: new THREE.Vector3(...(o.shadow || [0.56, 0.52, 0.76])) },
    uLit: { value: new THREE.Vector3(...(o.lit || [1.0, 0.98, 0.95])) },
    uRimCol: { value: new THREE.Color(o.rim || PALETTE.cream) },
    uRim: { value: o.rimStrength ?? 0.22 },
  };
  m.toonUniforms = u; // not in userData: material.clone() would deep-copy it
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('void main() {', 'varying vec3 vTN;\nvarying vec3 vTV;\nvoid main() {')
      .replace('#include <project_vertex>', `#include <project_vertex>
  #ifdef USE_SKINNING
    vec3 tlN = objectNormal;
  #else
    vec3 tlN = normal;
  #endif
  vTN = normalize(mat3(modelMatrix) * tlN);
  vTV = cameraPosition - (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', `varying vec3 vTN;
varying vec3 vTV;
uniform vec3 uKey;
uniform vec3 uShade;
uniform vec3 uLit;
uniform vec3 uRimCol;
uniform float uRim;
void main() {`)
      .replace('#include <opaque_fragment>', `vec3 tN = normalize(vTN);
  float tD = dot(tN, uKey);
  float tW = fwidth(tD) * 1.2 + 0.01;
  float tLit = smoothstep(0.02 - tW, 0.02 + tW, tD);
  outgoingLight *= mix(uShade, uLit, tLit);
  float tR = 1.0 - max(dot(tN, normalize(vTV)), 0.0);
  float tRw = fwidth(tR) + 0.01;
  float tRim = smoothstep(0.62 - tRw, 0.62 + tRw, tR) * uRim * (0.35 + 0.65 * tLit);
  outgoingLight = mix(outgoingLight, uRimCol, tRim);
  #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'sl-toon';
  // The renderer's optional floor reflections draw a clone of this material additively. An unlit
  // full-strength clone glows on the floor, so clones come out dimmed (only reflections clone it).
  m.clone = function () {
    const c = THREE.MeshBasicMaterial.prototype.clone.call(this);
    c.color.multiplyScalar(0.3);
    return c;
  };
  return m;
}

/**
 * @param {string} color
 * @param {number} px      width in CSS pixels
 * @param {number} minW    world-size clamp (m)
 * @param {number} maxW
 */
export function outlineMaterial(color = PALETTE.ink, px = 2.2, minW = 0.008, maxW = 0.05) {
  const m = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide, toneMapped: false, fog: false });
  const u = { uPx: { value: px }, uMinW: { value: minW }, uMaxW: { value: maxW }, uResY: RES };
  m.outlineUniforms = u;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('void main() {', 'uniform float uPx;\nuniform float uMinW;\nuniform float uMaxW;\nuniform float uResY;\nvoid main() {')
      .replace('#include <project_vertex>', `#include <project_vertex>
  #ifdef USE_SKINNING
    vec3 olN = objectNormal;
  #else
    vec3 olN = normal;
  #endif
  vec3 olV = normalize(normalMatrix * olN);
  float olP = (-mvPosition.z) * 2.0 / (uResY * projectionMatrix[1][1]);
  mvPosition.xyz += olV * clamp(uPx * olP, uMinW, uMaxW);
  gl_Position = projectionMatrix * mvPosition;`);
  };
  m.customProgramCacheKey = () => 'sl-outline';
  return m;
}

/** Hook a hull mesh so the outline width follows the canvas size; also keeps it out of shadows. */
export function watchOutline(mesh) {
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.onBeforeRender = trackRes;
  return mesh;
}
