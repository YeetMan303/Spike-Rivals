// Spikeline Volleyball renderer: small geometry helpers.
// mergeParts() bakes several primitives (each with its own transform and colour)
// into ONE BufferGeometry with a vertex colour attribute, so an athlete body
// segment or a whole bleacher block costs a single draw call.

import * as THREE from '../../lib/three.module.min.js';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _n = new THREE.Matrix3();
const _v = new THREE.Vector3();
const _c = new THREE.Color();

/**
 * Build a transform matrix from simple numbers.
 * @param {number[]} pos   [x,y,z]
 * @param {number[]} rot   [rx,ry,rz] Euler XYZ radians (optional)
 * @param {number[]} scale [sx,sy,sz] (optional)
 */
export function mat(pos = [0, 0, 0], rot = [0, 0, 0], scale = [1, 1, 1]) {
  _p.set(pos[0], pos[1], pos[2]);
  _q.setFromEuler(_e.set(rot[0], rot[1], rot[2]));
  _s.set(scale[0], scale[1], scale[2]);
  return new THREE.Matrix4().compose(_p, _q, _s);
}

/**
 * Merge parts into one geometry.
 * @param {{geo: THREE.BufferGeometry, matrix?: THREE.Matrix4, color?: string|number|THREE.Color}[]} parts
 * @param {{uv?: boolean, color?: boolean, skin?: boolean}} opts  keep uvs / write a colour attribute /
 *        write skinIndex+skinWeight (part.skin = bone index)
 */
export function mergeParts(parts, opts = {}) {
  const keepUv = !!opts.uv;
  const withColor = opts.color !== false;
  const withSkin = !!opts.skin; // rigid skinning: part.skin = bone index (weight 1)
  let vCount = 0;
  let iCount = 0;
  for (const part of parts) {
    const g = part.geo;
    const n = g.attributes.position.count;
    vCount += n;
    iCount += g.index ? g.index.count : n;
  }
  const pos = new Float32Array(vCount * 3);
  const nor = new Float32Array(vCount * 3);
  const col = withColor ? new Float32Array(vCount * 3) : null;
  const uv = keepUv ? new Float32Array(vCount * 2) : null;
  const skinIndex = withSkin ? new Uint16Array(vCount * 4) : null;
  const skinWeight = withSkin ? new Float32Array(vCount * 4) : null;
  const IndexArray = vCount > 65535 ? Uint32Array : Uint16Array;
  const idx = new IndexArray(iCount);

  let vo = 0;
  let io = 0;
  for (const part of parts) {
    const g = part.geo;
    const m = part.matrix || _m.identity();
    _n.getNormalMatrix(m);
    const pa = g.attributes.position;
    const na = g.attributes.normal;
    const ua = g.attributes.uv;
    if (withColor) _c.set(part.color !== undefined ? part.color : 0xffffff);
    for (let i = 0; i < pa.count; i++) {
      _v.fromBufferAttribute(pa, i).applyMatrix4(m);
      pos[(vo + i) * 3] = _v.x;
      pos[(vo + i) * 3 + 1] = _v.y;
      pos[(vo + i) * 3 + 2] = _v.z;
      if (na) {
        _v.fromBufferAttribute(na, i).applyMatrix3(_n).normalize();
        nor[(vo + i) * 3] = _v.x;
        nor[(vo + i) * 3 + 1] = _v.y;
        nor[(vo + i) * 3 + 2] = _v.z;
      }
      if (withColor) {
        col[(vo + i) * 3] = _c.r;
        col[(vo + i) * 3 + 1] = _c.g;
        col[(vo + i) * 3 + 2] = _c.b;
      }
      if (withSkin) {
        skinIndex[(vo + i) * 4] = part.skin || 0;
        skinWeight[(vo + i) * 4] = 1;
      }
      if (keepUv && ua) {
        uv[(vo + i) * 2] = ua.getX(i);
        uv[(vo + i) * 2 + 1] = ua.getY(i);
      }
    }
    if (g.index) {
      const ia = g.index.array;
      for (let i = 0; i < ia.length; i++) idx[io + i] = ia[i] + vo;
      io += ia.length;
    } else {
      for (let i = 0; i < pa.count; i++) idx[io + i] = vo + i;
      io += pa.count;
    }
    vo += pa.count;
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  if (withColor) out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (keepUv) out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (withSkin) {
    out.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4));
    out.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
  }
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  out.computeBoundingBox();
  return out;
}

/**
 * Flat rectangles lying on the floor (y = height), merged in one geometry.
 * rects: [[x0, z0, x1, z1], ...]
 */
export function floorRects(rects, height = 0) {
  const pos = new Float32Array(rects.length * 4 * 3);
  const nor = new Float32Array(rects.length * 4 * 3);
  const idx = new Uint16Array(rects.length * 6);
  rects.forEach((r, k) => {
    const x0 = Math.min(r[0], r[2]);
    const x1 = Math.max(r[0], r[2]);
    const z0 = Math.min(r[1], r[3]);
    const z1 = Math.max(r[1], r[3]);
    const v = [x0, z0, x1, z0, x1, z1, x0, z1];
    for (let i = 0; i < 4; i++) {
      pos[(k * 4 + i) * 3] = v[i * 2];
      pos[(k * 4 + i) * 3 + 1] = height;
      pos[(k * 4 + i) * 3 + 2] = v[i * 2 + 1];
      nor[(k * 4 + i) * 3 + 1] = 1;
    }
    const b = k * 4;
    // counter-clockwise seen from above (+y)
    idx.set([b, b + 2, b + 1, b, b + 3, b + 2], k * 6);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  return g;
}

// ---------------------------------------------------------------------------
// Ink outlines (inverted hull) for props. outlineGeometry() returns a copy whose normals are
// averaged over vertices that share a position, so boxes and capped cylinders get one closed
// hull instead of split faces. inkMaterial() draws it back-faces only, pushed out along those
// normals by a fixed world width (m). Cheap: one extra draw per prop, no post-processing.
// ---------------------------------------------------------------------------

/** @param {THREE.BufferGeometry} geo */
export function outlineGeometry(geo) {
  const pa = geo.attributes.position;
  const na = geo.attributes.normal;
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', pa.clone());
  if (geo.index) out.setIndex(geo.index.clone());
  const n = new Float32Array(pa.count * 3);
  const sum = new Map();
  const keyOf = (i) => `${Math.round(pa.getX(i) * 2000)},${Math.round(pa.getY(i) * 2000)},${Math.round(pa.getZ(i) * 2000)}`;
  for (let i = 0; i < pa.count; i++) {
    const k = keyOf(i);
    let s = sum.get(k);
    if (!s) { s = [0, 0, 0]; sum.set(k, s); }
    if (na) { s[0] += na.getX(i); s[1] += na.getY(i); s[2] += na.getZ(i); }
  }
  for (let i = 0; i < pa.count; i++) {
    const s = sum.get(keyOf(i));
    _v.set(s[0], s[1], s[2]);
    if (_v.lengthSq() < 1e-8) _v.set(0, 1, 0);
    _v.normalize();
    n[i * 3] = _v.x; n[i * 3 + 1] = _v.y; n[i * 3 + 2] = _v.z;
  }
  out.setAttribute('normal', new THREE.BufferAttribute(n, 3));
  out.computeBoundingSphere();
  return out;
}

/**
 * Ink hull material. width: how far the hull sticks out (m).
 * @param {number} width
 * @param {string|number} color
 */
export function inkMaterial(width = 0.03, color = '#1B1033') {
  const m = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide });
  const u = { uInkW: { value: width } };
  m.inkUniforms = u;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uInkW = u.uInkW;
    sh.vertexShader = sh.vertexShader
      .replace('void main() {', 'uniform float uInkW;\nvoid main() {')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  transformed += normalize(normal) * uInkW;');
  };
  m.customProgramCacheKey = () => 'sl-env-ink';
  return m;
}

/** A hull mesh for `mesh` (same transform, added as its child). */
export function addOutline(mesh, material, geo = null) {
  const o = new THREE.Mesh(geo || outlineGeometry(mesh.geometry), material);
  o.name = 'ink';
  o.castShadow = false;
  o.receiveShadow = false;
  o.raycast = () => {};
  mesh.add(o);
  return o;
}
