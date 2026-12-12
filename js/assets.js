// Model loading (meshopt glTF), size/pivot normalisation in island space (z up, +Y forward),
// rigged actors and the blended animation controller with root-motion cancel.
import * as THREE from 'three';
import { GLTFLoader } from './GLTFLoader.js';
import { MeshoptDecoder } from './meshopt_decoder.module.js';
import { toonify, TILE_FREQ, TOON } from './look.js';
import { clamp, ss, CLOCK } from './core.js';
import { clone as skClone } from './SkeletonUtils.js';

export const SIZES = {
  tree_round: ['z', 6.0], tree_autumn: ['z', 7.0], bush: ['z', 1.3], rocks: ['z', 1.7],
  cliff: ['z', 10.0], shipwreck: ['xy', 9.0], target: ['z', 2.3], gust_ring: ['z', 3.4],
  totem: ['z', 4.6], plate: ['xy', 2.6], pedestal: ['z', 1.15], palisade: ['z', 2.3],
  seal: ['z', 5.2], mudling: ['z', 1.05], reindeer: ['z', 2.6], pod: ['z', 3.0],
  sword: ['xy', 1.15], crossbow: ['xy', 0.95],
  crab: ['xy', 1.6], beetle: ['xy', 1.5], bat: ['xy', 1.6], eel: ['xy', 1.8], fish: ['xy', 1.0],
  chest: ['xy', 1.1], shovel: ['xy', 0.95], m4: ['xy', 0.95], csword: ['z', 1.25], rcrossbow: ['xy', 1.0],
  fungus: ['z', 1], crystal: ['z', 1.2], kelp: ['z', 1.6], shrine: ['z', 4.2], gem: ['z', 0.4], stalag: ['z', 1.6], vine: ['z', 2.4],
  hat1: ['xy', 0.5], hat2: ['xy', 0.55],
  relic_gear: ['z', 1.1], relic_feather: ['z', 1.2], relic_bell: ['z', 1.1], relic_crown: ['xy', 1.1], relic_heart: ['z', 1.15],
};
const LAY_FLAT = { plate: -90 };
const RAD = Math.PI / 180;

// Z-up transform helpers (Panda style: H about z, P about x, R about y; order R, then P, then H)
export function node(parent) { const o = new THREE.Group(); o.rotation.order = 'ZXY'; if (parent) parent.add(o); return o; }
export function setPos(o, x, y, z) { if (typeof x === 'object') o.position.set(x.x, x.y, x.z); else o.position.set(x, y, z); }
export function setHpr(o, h = 0, p = 0, r = 0) { o.rotation.order = 'ZXY'; o.rotation.set(p * RAD, r * RAD, h * RAD); }
export function setH(o, h) { o.rotation.order = 'ZXY'; o.rotation.z = h * RAD; }

// a matrix with +Y along fwd and +Z near up (Panda lookAt)
export function lookBasis(fwd, up) {
  const Y = fwd.clone().normalize();
  const Z = up.clone().sub(Y.clone().multiplyScalar(up.dot(Y))).normalize();
  const X = new THREE.Vector3().crossVectors(Y, Z);
  return new THREE.Matrix4().makeBasis(X, Y, Z);
}

// per-instance colour scale: every model material gets a cloneable `csc` uniform
export function prepMaterial(mat, scale) {
  mat = mat.clone();
  toonify(mat, { scale: TILE_FREQ * scale, fade: 2.0 });
  return mat;
}
export function colorScale(obj, r, g, b, a = 1) {
  obj.traverse((m) => {
    if (!m.isMesh) return;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (const mt of mats) { const t = TOON.get(mt); if (t) t.csc.value.set(r, g, b, a); }
  });
}
// give an object its own copies of its materials (so colour scale is per object)
export function ownMaterials(obj) {
  obj.traverse((m) => {
    if (!m.isMesh) return;
    m.material = Array.isArray(m.material) ? m.material.map(cloneToon) : cloneToon(m.material);
  });
  return obj;
}
function cloneToon(mt) {
  const n = mt.clone();
  const t = TOON.get(mt);
  toonify(n, { weave: t ? t.u.weaveK.value : 0.2, scale: t ? t.u.weaveScale.value : TILE_FREQ, fade: t ? t.u.nearFade.value || false : true });
  return n;
}

// binary files ship as base64 text (the host serves text, not .glb/.bin)
export async function fetchB64(url) {
  const txt = (await (await fetch(url)).text()).trim();
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(txt).buffer;
  const bin = atob(txt), n = bin.length, out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

export class Assets {
  constructor(renderer, onProgress) {
    this.loader = new GLTFLoader();
    this.loader.setMeshoptDecoder(MeshoptDecoder);
    this.gltf = {};
    this.cache = {};
    this.bounds = {};
    this.maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    this.onProgress = onProgress || (() => {});
  }

  async loadAll(names) {
    let done = 0;
    await Promise.all(names.map(async (n) => {
      this.gltf[n] = await this.loader.parseAsync(await fetchB64(`models/${n}.b64.txt`), '');
      done++; this.onProgress(done / names.length, n);
    }));
  }

  // normalised prop: root (z up, pivot bottom-centre, front +Y)
  raw(name) {
    if (this.cache[name]) return this.cache[name];
    const g = this.gltf[name];
    const [axis, size] = SIZES[name] || ['z', 1];
    const root = node(); const mid = node(root); const gl = new THREE.Group(); mid.add(gl);
    gl.rotation.x = Math.PI / 2;
    gl.add(g.scene);
    mid.rotation.z = Math.PI;
    if (LAY_FLAT[name]) mid.rotation.x = LAY_FLAT[name] * RAD;
    const box = new THREE.Box3();
    const measure = () => { root.updateMatrixWorld(true); box.setFromObject(root, true); };
    measure();
    let ext = box.getSize(new THREE.Vector3());
    const s = size / Math.max(axis === 'z' ? ext.z : Math.max(ext.x, ext.y), 1e-4);
    mid.scale.setScalar(s);
    measure();
    const c = box.getCenter(new THREE.Vector3());
    mid.position.set(-c.x, -c.y, -box.min.z);
    measure();
    this.bounds[name] = box.clone();
    root.traverse((m) => {
      if (!m.isMesh) return;
      m.castShadow = true; m.receiveShadow = true;
      m.material = prepMaterial(m.material, s);
      if (m.material.map) m.material.map.anisotropy = this.maxAniso;
    });
    root.userData.scale = s;
    this.cache[name] = root;
    return root;
  }

  box(name) { this.raw(name); return this.bounds[name]; }

  make(name, parent, pos, h = 0, scale = 1) {
    const n = this.raw(name).clone();
    if (parent) parent.add(n);
    if (pos) n.position.set(pos[0], pos[1], pos[2]);
    n.rotation.z = h * RAD;
    if (scale !== 1) n.scale.setScalar(scale);
    return n;
  }

  // sub-meshes of a normalised prop with their matrices relative to the prop root (for instancing)
  parts(name) {
    const root = this.raw(name);
    root.updateMatrixWorld(true);
    const out = [];
    root.traverse((m) => { if (m.isMesh) out.push({ geo: m.geometry, mat: m.material, local: m.matrixWorld.clone() }); });
    return out;
  }

  // rigged character: holder (z up, +Y forward, feet at 0) -> pivot (scale) -> act (root-motion offset)
  actor(model, anims, height, scaleOverride) {
    const g = this.gltf[model];
    const holder = node(), squash = node(holder), pivot = node(squash), act = node(pivot);
    act.rotation.z = Math.PI;
    const gl = new THREE.Group(); gl.rotation.x = Math.PI / 2; act.add(gl);
    gl.add(g.scene);
    holder.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(holder, true);
    const s = scaleOverride ? scaleOverride(box) : height / Math.max(box.max.z - box.min.z, 1e-4);
    pivot.scale.setScalar(s);
    g.scene.traverse((m) => {
      if (!m.isMesh) return;
      m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false;
      m.material = prepMaterial(m.material, s);
      if (m.material.map) m.material.map.anisotropy = this.maxAniso;
    });
    const clips = {};
    for (const [k, file] of Object.entries(anims)) {
      const a = this.gltf[file].animations[0];
      if (a) clips[k] = a;
    }
    (this.actorScale ||= {})[model] = s;
    return { holder, squash, pivot, act, scene: g.scene, clips, scale: s };
  }
  // an independent copy of a rigged character (own skeleton and materials), same scale as actor()
  actorClone(model, anims) {
    const g = this.gltf[model], s = this.actorScale[model];
    const holder = node(), squash = node(holder), pivot = node(squash), act = node(pivot);
    act.rotation.z = Math.PI;
    const gl = new THREE.Group(); gl.rotation.x = Math.PI / 2; act.add(gl);
    const sc = skClone(g.scene); gl.add(sc);
    pivot.scale.setScalar(s);
    ownMaterials(sc);
    sc.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.frustumCulled = false; } });
    const clips = {};
    for (const [k, file] of Object.entries(anims)) { const a = this.gltf[file].animations[0]; if (a) clips[k] = a; }
    return { holder, squash, pivot, act, scene: sc, clips, scale: s };
  }
}

// ---------------------------------------------------------------- blended animation controller
const FPS = 30;
export class AnimController {
  constructor(rig, { locomotion = ['idle', 'walk', 'run'], walkSpeed = 4.4, runSpeed = 7.8, walkRate = 1.45, runRate = 1.2 } = {}) {
    this.rig = rig;
    this.mixer = new THREE.AnimationMixer(rig.scene);
    this.act = {}; this.nframes = {};
    for (const [k, clip] of Object.entries(rig.clips)) {
      const a = this.mixer.clipAction(clip);
      a.setLoop(THREE.LoopRepeat, Infinity); a.timeScale = 0; a.enabled = true; a.setEffectiveWeight(0); a.play();
      this.act[k] = a; this.nframes[k] = Math.max(2, Math.round(clip.duration * FPS) + 1);
    }
    this.loco = locomotion.filter((n) => this.act[n]);
    this.walkSpeed = walkSpeed; this.runSpeed = runSpeed; this.walkRate = walkRate; this.runRate = runRate;
    this.w = {}; for (const n in this.act) this.w[n] = 0;
    this.phase = 0; this.idleT = 0; this.speed = 0; this.action = null;
    this.hips = rig.scene.getObjectByName('mixamorigHips');
    this.restZ = null;
    if (this.loco.length) {
      this._pose({ [this.loco[0]]: [1, 0] });
      this.restZ = this._hipsLocal().z;
    }
  }
  _pose(map) {
    for (const n in this.act) {
      const a = this.act[n], e = map[n];
      a.setEffectiveWeight(e ? e[0] : 0);
      if (e) a.time = Math.min(e[1], this.nframes[n] - 1) / FPS;
    }
    this.mixer.update(0);
    this.rig.scene.updateMatrixWorld(true);
  }
  play(name, { start = 0, end = null, speed = 1, fade_in = 0.08, fade_out = 0.15, hold = false, lift_cancel = false, tag = null, loop = false } = {}) {
    if (!this.act[name]) return null;
    if (end == null) end = this.nframes[name] - 1;
    this.action = { name, start, end, speed, fade_in, fade_out, hold, lift_cancel, tag, loop, frame: start, w: 0, done: false, ending: false };
    return this.action;
  }
  stop(fadeOut) { const a = this.action; if (a && !a.ending) { a.ending = true; if (fadeOut != null) a.fade_out = fadeOut; } }
  busy(tag = null) { const a = this.action; if (!a || a.ending) return false; return tag == null || a.tag === tag; }
  frame() { return this.action ? this.action.frame : -1; }
  update(dt, speed) {
    this.speed = speed;
    const stepped = CLOCK.enabled && !CLOCK.charTick;
    this._advance(dt, !stepped);
  }
  _advance(dt, apply) {
    let a = this.action;
    if (a) {
      if (!a.ending) {
        a.frame += dt * FPS * a.speed;
        if (a.loop && a.frame < a.start) a.frame = a.end - ((a.start - a.frame) % Math.max(1, a.end - a.start));
        if (a.frame >= a.end) {
          if (a.loop) a.frame = a.start + ((a.frame - a.end) % Math.max(1, a.end - a.start));
          else if (a.hold) { a.frame = a.end; a.done = true; }
          else { a.frame = a.end; a.done = true; a.ending = true; }
        }
      }
      const tgt = a.ending ? 0 : 1;
      const rate = 1 / Math.max(1e-3, tgt > a.w ? a.fade_in : a.fade_out);
      a.w += clamp(tgt - a.w, -rate * dt, rate * dt);
      if (a.ending && a.w <= 0) { this.action = null; a = null; }
    }
    const aw = a ? a.w : 0;
    const s = this.speed, L = this.loco;
    const kMove = ss(0.15, Math.min(1.6, this.walkSpeed * 0.4), s);
    const kRun = ss(this.walkSpeed * 0.95, this.runSpeed * 0.95, s);
    const target = {};
    if (L.length === 3) { target[L[0]] = 1 - kMove; target[L[1]] = kMove * (1 - kRun); target[L[2]] = kMove * kRun; }
    else if (L.length === 2) { target[L[0]] = 1 - kMove; target[L[1]] = kMove; }
    else if (L.length) target[L[0]] = 1;
    const k = 1 - Math.exp(-dt * 12);
    for (const n of L) this.w[n] += ((target[n] || 0) - this.w[n]) * k;
    if (L.length >= 2) {
      const wf = FPS / this.nframes[L[1]] * this.walkRate * clamp(s / Math.max(0.1, this.walkSpeed), 0.55, 1.25);
      let rf = wf;
      if (L.length === 3) rf = FPS / this.nframes[L[2]] * this.runRate * clamp(s / Math.max(0.1, this.runSpeed), 0.7, 1.2);
      this.phase = (this.phase + dt * (wf + (rf - wf) * kRun)) % 1;
    }
    if (L.length === 1) this.idleT += dt * this.walkRate * clamp(s / Math.max(0.1, this.walkSpeed), 0.12, 1.4);
    else this.idleT += dt;
    if (!apply) return;
    let tot = 0; for (const n of L) tot += this.w[n]; tot = tot || 1;
    const map = {};
    if (L.length) {
      map[L[0]] = [this.w[L[0]] / tot * (1 - aw), (this.idleT * FPS) % (this.nframes[L[0]] - 1)];
      for (const n of L.slice(1)) map[n] = [this.w[n] / tot * (1 - aw), this.phase * (this.nframes[n] - 1)];
    }
    if (a) {
      if (map[a.name]) map[a.name][0] += aw, map[a.name][1] = a.frame;
      else map[a.name] = [aw, a.frame];
    }
    this.rig.act.position.set(0, 0, 0);
    this._pose(map);
    const hp = this._hipsLocal();
    let oz = 0;
    if (a && a.lift_cancel && this.restZ != null && hp.z > this.restZ) oz = -(hp.z - this.restZ) * aw;
    this.rig.act.position.set(-hp.x, -hp.y, oz);
  }
  // pelvis in the pivot frame as if the actor sat at the origin
  _hipsLocal() {
    if (!this.hips) return new THREE.Vector3();
    const piv = this.rig.pivot;
    piv.updateWorldMatrix(true, false);
    this.rig.act.updateMatrixWorld(true);
    const w = this.hips.getWorldPosition(new THREE.Vector3());
    const l = piv.worldToLocal(w);
    return l.sub(this.rig.act.position);
  }
}
