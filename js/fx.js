// Effects: clay-blob bursts, glow sparks, slash ribbons, shockwave rings, ground decals,
// plus small procedural geometry helpers shared by gameplay (rings, tubes, discs, lumpy spheres).
import * as THREE from 'three';
import { CLOCK, groundAt as height, clamp, rand } from './core.js';
import { fxMaterial, toonify } from './look.js';

const TAU = Math.PI * 2;

// ---------------------------------------------------------------- geometry helpers (z up)
export function ringGeo(r0, r1, seg = 64, a0 = 0, a1 = TAU) {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= seg; i++) {
    const a = a0 + (a1 - a0) * i / seg, c = Math.cos(a), s = Math.sin(a);
    pos.push(c * r0, s * r0, 0, c * r1, s * r1, 0); uv.push(i / seg, 0, i / seg, 1);
    if (i < seg) { const k = i * 2; idx.push(k, k + 1, k + 3, k, k + 3, k + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}
export function tubeGeo(rb, rt, h, seg = 24) {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= seg; i++) {
    const a = TAU * i / seg, c = Math.cos(a), s = Math.sin(a);
    pos.push(c * rb, s * rb, 0, c * rt, s * rt, h); uv.push(i / seg, 0, i / seg, 1);
    if (i < seg) { const k = i * 2; idx.push(k, k + 1, k + 3, k, k + 3, k + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
export function discGeo(r = 1, seg = 64) { return new THREE.CircleGeometry(r, seg); }
export function lumpySphere(r, lumpy = 0.2, seed = 1, wseg = 14, hseg = 10) {
  const g = new THREE.SphereGeometry(r, wseg, hseg);
  const p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = Math.sin(v.x * 5.1 + seed) * Math.sin(v.y * 4.3 + seed * 2.1) * Math.sin(v.z * 3.7 + seed * 0.7);
    v.multiplyScalar(1 + lumpy * n);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}
export function fxMesh(geo, color, soft = 0, parent) {
  const m = new THREE.Mesh(geo, fxMaterial(color, soft));
  m.renderOrder = 30; m.frustumCulled = false;
  if (parent) parent.add(m);
  return m;
}
export function setFxScale(mesh, r, g, b, a) { mesh.material.uniforms.cs.value.set(r, g, b, a); }

export function clayMaterial(color, rough = 0.85) {
  const m = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(...color), roughness: rough, metalness: 0 });
  return toonify(m, { weave: 0.18, scale: 1 / (0.035 * 16) });
}

// ---------------------------------------------------------------- sparks shader
const SPARK_VS = `attribute vec2 corner; attribute float size; attribute vec4 tint; varying vec4 v_tint; varying vec2 v_c;
void main() { vec4 vp = modelViewMatrix * vec4(position, 1.0); vp.xy += corner * size; gl_Position = projectionMatrix * vp; v_tint = tint; v_c = corner; }`;
const SPARK_FS = `varying vec4 v_tint; varying vec2 v_c;
void main() { float r = dot(v_c, v_c); float a = (exp(-r * 4.0) * 0.6 + exp(-r * 28.0)) * v_tint.a; gl_FragColor = vec4(v_tint.rgb * a, a); }`;

export class FX {
  constructor(game) {
    this.g = game;
    this.root = new THREE.Group(); game.W.add(this.root);
    // clay blobs
    const NB = 180;
    this.blobGeo = lumpySphere(1, 0.18, 3, 10, 7);
    this.blobs = new THREE.InstancedMesh(this.blobGeo, clayMaterial([1, 1, 1]), NB);
    this.blobs.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(NB * 3).fill(1), 3);
    this.blobs.frustumCulled = false; this.blobs.castShadow = false;
    this.root.add(this.blobs);
    this.bl = [];
    for (let i = 0; i < NB; i++) this.bl.push({ life: 0, max: 1, p: new THREE.Vector3(), v: new THREE.Vector3(), size: 0, grav: 0, rot: new THREE.Euler(), spin: [0, 0] });
    this._bi = 0;
    this._hideAll();
    // sparks
    const NS = 160;
    const g = new THREE.BufferGeometry();
    this.sp = { pos: new Float32Array(NS * 12), size: new Float32Array(NS * 4), tint: new Float32Array(NS * 16) };
    const cor = new Float32Array(NS * 8), idx = [];
    const cs = [-1, -1, 1, -1, 1, 1, -1, 1];
    for (let i = 0; i < NS; i++) { cor.set(cs, i * 8); idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3); }
    g.setAttribute('position', new THREE.BufferAttribute(this.sp.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('corner', new THREE.BufferAttribute(cor, 2));
    g.setAttribute('size', new THREE.BufferAttribute(this.sp.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('tint', new THREE.BufferAttribute(this.sp.tint, 4).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(idx);
    this.sparkMesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: SPARK_VS, fragmentShader: SPARK_FS, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor }));
    this.sparkMesh.frustumCulled = false; this.sparkMesh.renderOrder = 40;
    this.root.add(this.sparkMesh);
    this.sk = [];
    for (let i = 0; i < NS; i++) this.sk.push({ life: 0, max: 1, p: new THREE.Vector3(), v: new THREE.Vector3(), size: 0, grav: 0, col: [1, 1, 1] });
    this._si = 0;
    this.timed = [];
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._s = new THREE.Vector3();
  }
  _hideAll() { const z = new THREE.Matrix4().makeScale(0, 0, 0); for (let i = 0; i < this.bl.length; i++) this.blobs.setMatrixAt(i, z); this.blobs.instanceMatrix.needsUpdate = true; }

  burst(pos, color, { n = 12, speed = 5, size = 0.18, up = 4, life = [0.6, 1.1], grav = 18 } = {}) {
    const c = color.map((v) => Math.pow(v, 2.2));
    for (let k = 0; k < n; k++) {
      const i = this._bi; this._bi = (this._bi + 1) % this.bl.length;
      const p = this.bl[i], a = rand(0, TAU), sp = speed * rand(0.35, 1);
      p.v.set(Math.cos(a) * sp, Math.sin(a) * sp, up * rand(0.5, 1.3));
      p.max = p.life = rand(life[0], life[1]); p.size = size * rand(0.6, 1.4); p.grav = grav;
      p.spin = [rand(-7, 7), rand(-7, 7)]; p.rot.set(0, 0, 0);
      p.p.set(pos.x, pos.y, pos.z);
      this.blobs.instanceColor.setXYZ(i, c[0], c[1], c[2]);
    }
    this.blobs.instanceColor.needsUpdate = true;
  }
  sparkle(pos, color = [1, 0.85, 0.4], { n = 10, speed = 3, size = 0.18, life = [0.4, 0.9], up = 2, grav = -1 } = {}) {
    for (let k = 0; k < n; k++) {
      const p = this.sk[this._si]; this._si = (this._si + 1) % this.sk.length;
      const a = rand(0, TAU), sp = speed * rand(0.3, 1);
      p.v.set(Math.cos(a) * sp, Math.sin(a) * sp, up * rand(0.3, 1.3));
      p.max = p.life = rand(life[0], life[1]); p.size = size * rand(0.6, 1.3); p.grav = grav;
      p.p.set(pos.x, pos.y, pos.z); p.col = [color[0] * 2.5, color[1] * 2.5, color[2] * 2.5];
    }
  }
  dust(pos, n = 6, color = [0.86, 0.74, 0.58]) { this.burst(pos, color, { n, speed: 2.2, size: 0.12, up: 1.4, life: [0.3, 0.55], grav: 6 }); }

  // arc ribbon around a node (pos, heading)
  slash(pos, h, { radius = 1.9, a0 = -70, a1 = 110, color = [1, 0.95, 0.8], dur = 0.22, z = 1.05, width = 0.55, tilt = 0, intensity = 2.2 } = {}) {
    const R = Math.PI / 180;
    const m = fxMesh(ringGeo(radius - width, radius, 28, a0 * R, a1 * R), [color[0] * intensity, color[1] * intensity, color[2] * intensity, 1], 0.35, this.root);
    m.rotation.order = 'ZXY';
    m.position.set(pos.x, pos.y, pos.z + z);
    m.rotation.set(0, tilt * R, (h + 90) * R);
    this.timed.push({ m, t: 0, dur, kind: 'fade' });
    return m;
  }
  shockwave(pos, { r_max = 16, dur = 1.2, color = [1, 0.6, 0.25] } = {}) {
    const m = fxMesh(ringGeo(0.86, 1, 96), [color[0] * 3, color[1] * 3, color[2] * 3, 1], 0.4, this.root);
    m.position.set(pos.x, pos.y, pos.z);
    this.timed.push({ m, t: 0, dur, kind: 'grow', data: r_max });
  }
  // a hot streak for hitscan shots
  tracer(a, b, color = [3, 2.2, 1.1]) {
    const d = b.clone().sub(a), L = d.length();
    if (L < 0.2) return;
    const m = fxMesh(new THREE.CylinderGeometry(0.03, 0.03, 1, 4, 1, true).translate(0, 0.5, 0), [...color, 1], 0, this.root);
    m.position.copy(a); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); m.scale.set(1, L, 1);
    this.timed.push({ m, t: 0, dur: 0.08, kind: 'fade' });
  }
  decal(pos, radius, { color = [1, 0.2, 0.15], dur = 1 } = {}) {
    const m = fxMesh(ringGeo(0.75, 1, 48), [color[0] * 2.5, color[1] * 2.5, color[2] * 2.5, 1], 0.3, this.root);
    m.position.set(pos.x, pos.y, height(pos.x, pos.y, pos.z + 1) + 0.08); m.scale.setScalar(radius);
    this.timed.push({ m, t: 0, dur, kind: 'warn', data: radius });
    return m;
  }

  update() {
    if (!CLOCK.envTick) return;
    const dt = CLOCK.envDt;
    let any = false;
    for (let i = 0; i < this.bl.length; i++) {
      const p = this.bl[i];
      if (p.life <= 0) continue;
      any = true;
      p.life -= dt;
      if (p.life <= 0) { this.blobs.setMatrixAt(i, this._m.makeScale(0, 0, 0)); continue; }
      p.v.z -= p.grav * dt;
      p.p.addScaledVector(p.v, dt);
      const gh = height(p.p.x, p.p.y, p.p.z + 0.3);
      if (p.p.z < gh + p.size * 0.5) { p.p.z = gh + p.size * 0.5; p.v.z = Math.abs(p.v.z) * 0.35; p.v.x *= 0.6; p.v.y *= 0.6; }
      const k = clamp(p.life / (p.max * 0.35), 0, 1);
      p.rot.x += p.spin[0] * dt; p.rot.y += p.spin[1] * dt;
      this._q.setFromEuler(p.rot); this._s.setScalar(p.size * k);
      this.blobs.setMatrixAt(i, this._m.compose(p.p, this._q, this._s));
    }
    if (any) this.blobs.instanceMatrix.needsUpdate = true;
    const S = this.sp;
    for (let i = 0; i < this.sk.length; i++) {
      const p = this.sk[i];
      if (p.life > 0) {
        p.life -= dt;
        p.v.z -= p.grav * dt; p.v.multiplyScalar(Math.max(0, 1 - dt * 1.5)); p.p.addScaledVector(p.v, dt);
      }
      const sz = p.life > 0 ? p.size * clamp(p.life / p.max * 1.5, 0, 1) : 0;
      for (let k = 0; k < 4; k++) {
        const j = i * 4 + k;
        S.pos[j * 3] = p.p.x; S.pos[j * 3 + 1] = p.p.y; S.pos[j * 3 + 2] = p.p.z; S.size[j] = sz;
        S.tint[j * 4] = p.col[0]; S.tint[j * 4 + 1] = p.col[1]; S.tint[j * 4 + 2] = p.col[2]; S.tint[j * 4 + 3] = 1;
      }
    }
    const ga = this.sparkMesh.geometry.attributes;
    ga.position.needsUpdate = ga.size.needsUpdate = ga.tint.needsUpdate = true;
    this.timed = this.timed.filter((e) => {
      e.t += dt;
      const k = e.t / e.dur;
      if (k >= 1) { e.m.removeFromParent(); e.m.geometry.dispose(); e.m.material.dispose(); return false; }
      if (e.kind === 'fade') setFxScale(e.m, 1, 1, 1, Math.pow(1 - k, 1.5));
      else if (e.kind === 'grow') { const r = 1 + (e.data - 1) * (1 - (1 - k) ** 2); e.m.scale.set(r, r, 1); setFxScale(e.m, 1, 1, 1, 1 - k); }
      else if (e.kind === 'warn') { e.m.scale.setScalar(e.data * (1.6 - 0.6 * k)); setFxScale(e.m, 1, 1, 1, 0.3 + 0.7 * k); }
      return true;
    });
  }
}
