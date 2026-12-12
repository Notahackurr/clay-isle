// Skeletal rigs for the creature models (Meshy's auto-rigger only fits bipeds and quadrupeds).
// Each model is rebuilt as a SkinnedMesh with a kind-specific skeleton and smooth skin weights computed
// from its geometry, plus keyframed clips (move, idle, tele, atk, hurt) played through an AnimationMixer.
import * as THREE from 'three';
import { clone as skClone } from './SkeletonUtils.js';
import { CLOCK, ss, clamp } from './core.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const RAD = Math.PI / 180;
const TEMPLATES = new Map();

// copy a (possibly quantized / interleaved) attribute into plain floats
function floatAttr(a, n) {
  const out = new Float32Array(a.count * n);
  for (let i = 0; i < a.count; i++) for (let k = 0; k < n; k++) out[i * n + k] = a.getComponent(i, k);
  return new THREE.BufferAttribute(out, n);
}
// every mesh of a normalised prop baked into the prop's own (z-up, island) space
export function bakedParts(root) {
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert(), out = [];
  root.traverse((m) => {
    if (!m.isMesh) return;
    const src = m.geometry, geo = new THREE.BufferGeometry();
    geo.setAttribute('position', floatAttr(src.attributes.position, 3));
    if (src.attributes.normal) geo.setAttribute('normal', floatAttr(src.attributes.normal, 3));
    if (src.attributes.uv) geo.setAttribute('uv', floatAttr(src.attributes.uv, 2));
    if (src.attributes.color) geo.setAttribute('color', floatAttr(src.attributes.color, src.attributes.color.itemSize));
    if (src.index) geo.setIndex(Array.from(src.index.array));
    geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
    if (!src.attributes.normal) geo.computeVertexNormals();
    out.push({ geo, mat: m.material });
  });
  return out;
}

// ---------------------------------------------------------------- skeleton layouts
// returns { bones: [{name, parent, pos}], weigh(p) -> [[boneIndex, w], ...] } in model space
function layout(kind, box) {
  const c = box.getCenter(V()), s = box.getSize(V());
  const W = s.x / 2, L = s.y / 2, H = s.z;
  if (kind === 'eel' || kind === 'fish') {
    // spine along +X (head) to -X (tail)
    const N = kind === 'eel' ? 7 : 4, x0 = box.max.x - s.x * 0.12, x1 = box.min.x + s.x * 0.02;
    const bones = [], xs = [];
    for (let i = 0; i < N; i++) {
      const x = x0 + (x1 - x0) * i / (N - 1); xs.push(x);
      bones.push({ name: 'spine' + i, parent: i ? i - 1 : -1, pos: V(x, c.y, c.z) });
    }
    return {
      bones,
      weigh(p) {
        if (p.x >= xs[0]) return [[0, 1]];
        for (let i = 0; i < N - 1; i++) if (p.x >= xs[i + 1]) { const t = (xs[i] - p.x) / (xs[i] - xs[i + 1]); return [[i, 1 - t], [i + 1, t]]; }
        return [[N - 1, 1]];
      },
    };
  }
  if (kind === 'bat') {
    // wings along X: shoulder and wrist on each side
    const z = c.z + s.z * 0.05;
    const bones = [
      { name: 'body', parent: -1, pos: V(c.x, c.y, z) },
      { name: 'wingL1', parent: 0, pos: V(c.x - W * 0.14, c.y, z) }, { name: 'wingL2', parent: 1, pos: V(c.x - W * 0.55, c.y, z) },
      { name: 'wingR1', parent: 0, pos: V(c.x + W * 0.14, c.y, z) }, { name: 'wingR2', parent: 3, pos: V(c.x + W * 0.55, c.y, z) },
    ];
    return {
      bones,
      weigh(p) {
        const u = (p.x - c.x) / W, a = Math.abs(u), side = u < 0 ? 1 : 3;
        const w1 = ss(0.08, 0.22, a), w2 = ss(0.45, 0.65, a);
        return [[0, 1 - w1], [side, w1 * (1 - w2)], [side + 1, w1 * w2]];
      },
    };
  }
  if (kind === 'crab' || kind === 'beetle') {
    // body; legs in four groups (left/right x front/back) that swing in alternating pairs; crab claws, beetle head
    const zl = box.min.z + H * 0.35;
    const bones = [{ name: 'body', parent: -1, pos: V(c.x, c.y, box.min.z + H * 0.45) }];
    const legs = [];
    for (const [sx, nm] of [[-1, 'L'], [1, 'R']]) for (const [sy, fb] of [[1, 'F'], [-1, 'B']]) {
      legs.push(bones.length); bones.push({ name: 'leg' + nm + fb, parent: 0, pos: V(c.x + sx * W * 0.38, c.y + sy * L * 0.2, zl) });
    }
    const extra = [];
    if (kind === 'crab') {
      for (const [sx, nm] of [[-1, 'L'], [1, 'R']]) { extra.push(bones.length); bones.push({ name: 'claw' + nm, parent: 0, pos: V(c.x + sx * W * 0.3, c.y + L * 0.3, box.min.z + H * 0.45) }); }
    } else { extra.push(bones.length); bones.push({ name: 'head', parent: 0, pos: V(c.x, c.y + L * 0.5, box.min.z + H * 0.45) }); }
    return {
      bones,
      weigh(p) {
        const u = (p.x - c.x) / W, a = Math.abs(u), v = (p.y - c.y) / L, lowk = 1 - ss(0.55, 0.85, (p.z - box.min.z) / H);
        if (kind === 'crab') {
          const wc = ss(0.25, 0.5, v) * ss(0.12, 0.3, a);
          if (wc > 0.02) return [[0, 1 - wc], [extra[u < 0 ? 0 : 1], wc]];
          const wl = ss(0.42, 0.62, a) * lowk;
          return [[0, 1 - wl], [legs[(u < 0 ? 0 : 2) + (v > -0.1 ? 0 : 1)], wl]];
        }
        const wh = ss(0.45, 0.65, v) * (1 - ss(0.3, 0.5, a));
        if (wh > 0.02) return [[0, 1 - wh], [extra[0], wh]];
        const wl = ss(0.36, 0.56, a) * lowk;
        return [[0, 1 - wl], [legs[(u < 0 ? 0 : 2) + (v > 0 ? 0 : 1)], wl]];
      },
    };
  }
  return null;
}

// ---------------------------------------------------------------- clips
const q = new THREE.Quaternion(), e = new THREE.Euler();
function clip(name, dur, bones, fn, fps = 24) {
  const n = Math.max(2, Math.round(dur * fps) + 1), times = [], tracks = [];
  for (let i = 0; i < n; i++) times.push(dur * i / (n - 1));
  const rot = bones.map(() => []), pos = bones.map(() => []);
  let anyPos = bones.map(() => false);
  for (const t of times) {
    const ph = t / dur * Math.PI * 2;
    bones.forEach((b, j) => {
      const r = fn(b.name, ph, t) || {};
      e.set((r.x || 0) * RAD, (r.y || 0) * RAD, (r.z || 0) * RAD, 'ZXY'); q.setFromEuler(e);
      rot[j].push(q.x, q.y, q.z, q.w);
      const pz = r.pz || 0, py = r.py || 0; if (pz || py) anyPos[j] = true;
      pos[j].push(b.pos.x, b.pos.y + py, b.pos.z + pz);
    });
  }
  bones.forEach((b, j) => {
    tracks.push(new THREE.QuaternionKeyframeTrack(b.name + '.quaternion', times, rot[j]));
    if (anyPos[j]) tracks.push(new THREE.VectorKeyframeTrack(b.name + '.position', times, pos[j]));
  });
  return new THREE.AnimationClip(name, dur, tracks);
}
const sin = Math.sin, cos = Math.cos;
function clipsFor(kind, bones) {
  const C = {};
  if (kind === 'eel' || kind === 'fish') {
    const N = bones.length, amp = kind === 'eel' ? 16 : 22;
    const wave = (A, k, lag) => (nm, ph) => { const i = +nm.slice(5); return { z: A * (0.25 + i / (N - 1)) * sin(ph - i * lag) * (i ? 1 : 0.4) }; };
    C.move = clip('move', kind === 'eel' ? 1.0 : 0.5, bones, wave(amp, 1, 0.9));
    C.idle = clip('idle', 2.2, bones, wave(amp * 0.45, 1, 0.7));
    // coil back into an S, head raised
    C.tele = clip('tele', 0.5, bones, (nm, ph, t) => { const i = +nm.slice(5), k = Math.min(1, t / 0.35); return { z: k * (i % 2 ? -18 : 14) * (i ? 1 : 0.5), y: i === 0 ? -k * 18 : 0 }; });
    C.atk = clip('atk', 0.45, bones, (nm, ph) => { const i = +nm.slice(5); return { z: 6 * sin(ph * 2 - i), y: i === 0 ? 14 * sin(ph * 0.5) : 0 }; });
    C.hurt = clip('hurt', 0.35, bones, (nm, ph) => { const i = +nm.slice(5); return { z: 24 * sin(ph * 0.5) * (i % 2 ? 1 : -1) }; });
  } else if (kind === 'bat') {
    const flap = (A, base, spd = 1) => (nm, ph) => {
      if (nm === 'body') return { x: 6 * sin(ph * spd + 1), pz: 0.04 * sin(ph * spd) };
      const L = nm[4] === 'L', s = L ? 1 : -1, tip = nm[5] === '2';
      return { y: s * (tip ? A * 0.6 * sin(ph * spd - 0.8) + base * 0.5 : A * sin(ph * spd) + base) };
    };
    C.move = clip('move', 0.32, bones, flap(48, 6));
    C.idle = clip('idle', 0.42, bones, flap(36, 4));
    C.tele = clip('tele', 0.45, bones, (nm, ph, t) => { const k = Math.min(1, t / 0.3); if (nm === 'body') return { x: -20 * k }; const s = nm[4] === 'L' ? 1 : -1; return { y: s * (nm[5] === '2' ? 30 : 40) * k, z: s * 10 * k }; });
    C.atk = clip('atk', 0.6, bones, (nm, ph) => { if (nm === 'body') return { x: 18 }; const s = nm[4] === 'L' ? 1 : -1; return { y: s * (nm[5] === '2' ? -40 : -25), z: -s * 20 }; });
    C.hurt = clip('hurt', 0.3, bones, (nm, ph) => { if (nm === 'body') return { y: 25 * sin(ph * 0.5) }; const s = nm[4] === 'L' ? 1 : -1; return { y: s * 10 * sin(ph * 2) }; });
  } else {
    const crab = kind === 'crab';
    // alternating pairs: LF+RB, then RF+LB (lift = rotation about the forward axis, sweep about up)
    const legs = (spd, lift, sweep) => (nm, ph) => {
      if (!nm.startsWith('leg')) return null;
      const L = nm[3] === 'L', s = L ? 1 : -1, grp = (nm[3] === 'L') === (nm[4] === 'F') ? 0 : Math.PI, p = ph * spd + grp;
      return crab ? { y: s * lift * Math.max(0, sin(p)), x: sweep * cos(p) } : { y: s * lift * Math.max(0, sin(p)), z: sweep * cos(p) };
    };
    const mv = legs(1, 28, 22), id = legs(1, 8, 6);
    C.move = clip('move', crab ? 0.42 : 0.5, bones, (nm, ph) => {
      if (nm === 'body') return { pz: 0.04 * Math.abs(sin(ph * 2)), y: crab ? 4 * sin(ph) : 2 * sin(ph) };
      if (nm.startsWith('claw')) { const s = nm[4] === 'L' ? 1 : -1; return { x: 10 + 6 * sin(ph * 2), z: s * 6 * sin(ph) }; }
      if (nm === 'head') return { z: 6 * sin(ph) };
      return mv(nm, ph);
    });
    C.idle = clip('idle', 2.4, bones, (nm, ph) => {
      if (nm === 'body') return { pz: 0.02 * sin(ph) };
      if (nm.startsWith('claw')) { const s = nm[4] === 'L' ? 1 : -1; return { x: 8 + 6 * sin(ph * 2), z: s * (8 + 10 * Math.max(0, sin(ph * 3))) }; }
      if (nm === 'head') return { x: 4 * sin(ph), z: 10 * sin(ph * 0.5) };
      return id(nm, ph);
    });
    C.tele = clip('tele', 0.6, bones, (nm, ph, t) => {
      const k = Math.min(1, t / 0.4), shake = sin(t * 60) * 3 * k;
      if (nm === 'body') return { x: (crab ? 10 : 22) * k, pz: 0.06 * k };
      if (nm.startsWith('claw')) { const s = nm[4] === 'L' ? 1 : -1; return { x: 24 * k + shake, y: s * 18 * k, z: s * 22 * k }; }
      if (nm === 'head') return { x: 25 * k + shake };
      return { y: (nm[3] === 'L' ? 1 : -1) * -10 * k, x: (nm[4] === 'F' ? -12 : 12) * k };
    });
    C.atk = clip('atk', crab ? 0.35 : 0.75, bones, (nm, ph, t) => {
      const k = Math.min(1, t / 0.12);
      if (nm === 'body') return { x: crab ? -8 * k : -10 };
      if (nm.startsWith('claw')) { const s = nm[4] === 'L' ? 1 : -1; return { x: 24 - 60 * k, z: s * (22 - 30 * k) }; }
      if (nm === 'head') return { x: -20 };
      return mv(nm, ph * 2);
    });
    C.hurt = clip('hurt', 0.35, bones, (nm, ph) => {
      if (nm === 'body') return { x: -12 * sin(ph * 0.5), y: 8 * sin(ph) };
      if (nm.startsWith('claw')) return { x: -20 * sin(ph * 0.5) };
      return null;
    });
  }
  return C;
}

// ---------------------------------------------------------------- build / clone
function template(assets, kind, model) {
  if (TEMPLATES.has(kind)) return TEMPLATES.get(kind);
  const src = assets.raw(model), box = assets.box(model);
  const lay = layout(kind, box);
  const group = new THREE.Group(); group.name = kind + '_rig';
  const bones = lay.bones.map((b) => { const o = new THREE.Bone(); o.name = b.name; return o; });
  lay.bones.forEach((b, i) => {
    const par = b.parent >= 0 ? lay.bones[b.parent].pos : V();
    bones[i].position.copy(b.pos).sub(par);
    if (b.parent >= 0) bones[b.parent].add(bones[i]); else group.add(bones[i]);
  });
  group.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  const p = V();
  for (const part of bakedParts(src)) {
    const pos = part.geo.attributes.position, n = pos.count;
    const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      p.fromBufferAttribute(pos, i);
      const ws = lay.weigh(p).filter((w) => w[1] > 1e-3).sort((a, b) => b[1] - a[1]).slice(0, 4);
      let tot = 0; for (const w of ws) tot += w[1];
      ws.forEach(([bi, w], k) => { si[i * 4 + k] = bi; sw[i * 4 + k] = w / (tot || 1); });
      if (!ws.length) sw[i * 4] = 1;
    }
    part.geo.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
    part.geo.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
    const sm = new THREE.SkinnedMesh(part.geo, part.mat);
    sm.castShadow = true; sm.receiveShadow = true; sm.frustumCulled = false;
    group.add(sm);
    sm.bind(skeleton, new THREE.Matrix4());
  }
  const T = { group, clips: clipsFor(kind, lay.bones) };
  TEMPLATES.set(kind, T);
  return T;
}

// a rigged creature instance: { root (Object3D), play(name, opts), update(dt) }
export class CreatureRig {
  constructor(assets, kind, model = kind) {
    const T = template(assets, kind, model);
    this.root = skClone(T.group);
    this.clips = T.clips;
    this.mixer = new THREE.AnimationMixer(this.root);
    this.actions = {};
    for (const [k, c] of Object.entries(this.clips)) {
      const a = this.mixer.clipAction(c);
      if (k === 'tele' || k === 'atk' || k === 'hurt') { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
      this.actions[k] = a;
    }
    this.cur = null; this.acc = 0;
    this.play('idle', 0);
  }
  play(name, fade = 0.15, speed = 1) {
    const a = this.actions[name];
    if (!a) return;
    a.timeScale = speed;
    if (this.cur === name) return;
    const prev = this.cur && this.actions[this.cur];
    a.reset().setEffectiveWeight(1).play();
    if (prev) a.crossFadeFrom(prev, fade, false);
    this.cur = name;
  }
  speed(s) { if (this.cur) this.actions[this.cur].timeScale = s; }
  // characters move on the stop-motion beat
  update(dt) {
    this.acc += dt;
    if (CLOCK.enabled && !CLOCK.charTick) return;
    this.mixer.update(this.acc); this.acc = 0;
  }
}
