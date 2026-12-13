// The open sea: terrain chunks streamed around the camera beyond the authored island (land lobes and
// a seabed that keeps falling away), seabed kelp and stones, fish schools, glowing cave mouths that lead
// into underwater mazes, and in the far dark only red eyes and a low rumble.
import * as THREE from 'three';
import { C, SEA, TER, height, seabed, darkness, hash2, vnoise, ss, clamp, lerp, rand, CLOCK } from './core.js';
import { fxMesh, ringGeo, tubeGeo } from './fx.js';
import { ownMaterials } from './assets.js';
import { CreatureRig } from './rig.js';

const CH = 32;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const CAVE_CELL = 150;

// terrain colour by height and slope (linear rgb), shared with the merged island grid
export function colorAt(P, x, y, h, nz, out) {
  let r, g, b;
  if (h < -0.4) {
    const k = ss(-0.4, -30, h), w = ss(0.55, 0.8, vnoise(x * 0.05, y * 0.05, 9)) * ss(-1, -4, h);
    r = lerp(P.sand[0] * 0.8, P.mud[0], k); g = lerp(P.sand[1] * 0.8, P.mud[1], k); b = lerp(P.sand[2] * 0.8, P.mud[2], k);
    r = lerp(r, P.weed[0], w * 0.6); g = lerp(g, P.weed[1], w * 0.6); b = lerp(b, P.weed[2], w * 0.6);
  } else if (h < 1.0 + vnoise(x * 0.3, y * 0.3, 4) * 0.45) [r, g, b] = P.sand;
  else {
    const n = vnoise(x * 0.07, y * 0.07, 3);
    r = lerp(P.grass[0], P.grass2[0], n); g = lerp(P.grass[1], P.grass2[1], n); b = lerp(P.grass[2], P.grass2[2], n);
  }
  if (h > -2) { const k = ss(0.82, 0.62, nz); r = lerp(r, P.rock[0], k); g = lerp(g, P.rock[1], k); b = lerp(b, P.rock[2], k); }
  out[0] = r; out[1] = g; out[2] = b;
  return out;
}

export function caveAt(i, j) {
  const h = hash2(i, j, 71);
  if (h > 0.72) return null;
  const x = (i + 0.2 + 0.6 * hash2(i, j, 72)) * CAVE_CELL, y = (j + 0.2 + 0.6 * hash2(i, j, 73)) * CAVE_CELL;
  const r = Math.hypot(x, y);
  if (r < 125 || r > SEA.BOTTOMLESS_R - 80) return null;
  const z = seabed(x, y);
  if (z > -7) return null;
  return { i, j, x, y, z, seed: (Math.imul(i, 73856093) ^ Math.imul(j, 19349663)) >>> 0 };
}

// sunken places worth swimming to: each has a pearl chest under a shaft of light; three pearls grow a heart
export const SITE_CELL = 95;
const SITE_KINDS = ['wreck', 'reef', 'stacks', 'shrine', 'grove', 'vents', 'ribs'];
export function siteAt(i, j) {
  if (hash2(i, j, 91) > 0.8) return null;
  const x = (i + 0.2 + 0.6 * hash2(i, j, 92)) * SITE_CELL, y = (j + 0.2 + 0.6 * hash2(i, j, 93)) * SITE_CELL, r = Math.hypot(x, y);
  if (r < 112 || r > SEA.BOTTOMLESS_R - 70) return null;
  const z = height(x, y);
  if (z > -5) return null;
  const c = caveAt(Math.floor(x / CAVE_CELL), Math.floor(y / CAVE_CELL));
  if (c && Math.hypot(c.x - x, c.y - y) < 24) return null;
  return { i, j, x, y, z, kind: SITE_KINDS[Math.floor(hash2(i, j, 94) * SITE_KINDS.length)], id: `sea:${i}:${j}` };
}
const CORAL = [[1.0, 0.42, 0.38], [1.0, 0.62, 0.25], [0.35, 0.95, 0.85], [0.85, 0.4, 1.0], [1.0, 0.85, 0.4]];
function tint(obj, col, k) {
  ownMaterials(obj);
  obj.traverse((m) => { if (m.isMesh) { m.material.emissive = new THREE.Color(col[0] * k, col[1] * k, col[2] * k); m.material.color.multiply(new THREE.Color(0.6 + col[0] * 0.4, 0.6 + col[1] * 0.4, 0.6 + col[2] * 0.4)); m.castShadow = false; } });
  return obj;
}

export class Ocean {
  constructor(game, mat, pal) {
    this.g = game; this.mat = mat; this.pal = pal;
    this.chunks = new Map(); this.root = new THREE.Group(); game.W.add(this.root);
    this.D = 0; this.dark = 0;
    const A = game.assets;
    // seabed decor: one instanced set for all live chunks, rebuilt when the chunk set changes
    this.decor = {};
    for (const [name, cap] of [['kelp', 260], ['rocks', 200], ['crystal', 60]]) {
      const parts = A.parts(name);
      const ims = parts.map((p) => {
        const im = new THREE.InstancedMesh(p.geo, p.mat, cap); im.count = 0; im.castShadow = false; im.receiveShadow = true;
        im.frustumCulled = false; this.root.add(im); return im;
      });
      this.decor[name] = { parts, ims, cap };
    }
    this.decorDirty = false;
    this._fish(); this._eyes();
    this.caves = new Map(); this.sites = new Map();
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._s = V(); this._p = V(); this._e = new THREE.Euler();
  }

  // terrain chunks
  _key(kx, ky) { return kx * 65536 + ky; }
  _inGrid(kx, ky) { return kx >= 0 && kx <= 6 && ky >= 0 && ky <= 6; }
  _build(kx, ky) {
    const x0 = TER.x0 + kx * CH, y0 = TER.x0 + ky * CH;
    const rc = Math.hypot(x0 + CH / 2, y0 + CH / 2);
    const st = rc < 420 ? 1 : 2, n = CH / st + 1;
    const nv = n * n + 4 * n;
    const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), col = new Float32Array(nv * 3), uv = new Float32Array(nv * 2);
    const c3 = [0, 0, 0];
    let zmin = 1e9, zmax = -1e9;
    const H = (x, y) => Math.max(-900, height(x, y));
    const put = (k, x, y, z, nx, ny, nz, c) => {
      pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z;
      nrm[k * 3] = nx; nrm[k * 3 + 1] = ny; nrm[k * 3 + 2] = nz;
      col[k * 3] = c[0]; col[k * 3 + 1] = c[1]; col[k * 3 + 2] = c[2];
      uv[k * 2] = x / 6; uv[k * 2 + 1] = y / 6;
    };
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const x = x0 + j * st, y = y0 + i * st, z = H(x, y);
      const gx = H(x + 0.6, y) - H(x - 0.6, y), gy = H(x, y + 0.6) - H(x, y - 0.6);
      const L = Math.hypot(gx, gy, 1.2), nx = -gx / L, ny = -gy / L, nz = 1.2 / L;
      put(i * n + j, x, y, z, nx, ny, nz, colorAt(this.pal, x, y, z, nz, c3));
      zmin = Math.min(zmin, z); zmax = Math.max(zmax, z);
    }
    const idx = [];
    for (let i = 0; i < n - 1; i++) for (let j = 0; j < n - 1; j++) {
      const a = i * n + j, b = a + 1, c = a + n, d = c + 1;
      idx.push(a, b, d, a, d, c);
    }
    // skirts hide cracks where neighbouring chunks differ in resolution
    const edges = [[0, 1, 0], [n * (n - 1), 1, 1], [0, n, 2], [n - 1, n, 3]];
    let k = n * n;
    for (const [s0, step, side] of edges) {
      const base = k;
      for (let t = 0; t < n; t++, k++) {
        const v = s0 + t * step;
        put(k, pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2] - 2.5, nrm[v * 3], nrm[v * 3 + 1], nrm[v * 3 + 2], [col[v * 3], col[v * 3 + 1], col[v * 3 + 2]]);
      }
      for (let t = 0; t < n - 1; t++) {
        const a = s0 + t * step, b = s0 + (t + 1) * step, c = base + t, d = base + t + 1;
        if (side === 0 || side === 3) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c);
      }
    }
    zmin -= 2.5;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    const box = new THREE.Box3(V(x0, y0, zmin), V(x0 + CH, y0 + CH, zmax));
    g.boundingBox = box; g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    const m = new THREE.Mesh(g, this.mat);
    m.receiveShadow = true; m.castShadow = false;
    this.root.add(m);
    // decor placements (deterministic per chunk)
    const items = [];
    const nk = Math.floor(hash2(kx, ky, 31) * 14);
    for (let t = 0; t < nk + 10; t++) {
      const x = x0 + hash2(kx * 97 + t, ky, 32) * CH, y = y0 + hash2(kx, ky * 97 + t, 33) * CH, z = height(x, y);
      if (z > -1.8 || z < -300) continue;
      const kind = t < nk ? 'kelp' : hash2(t, kx + ky, 34) < 0.75 ? 'rocks' : (z < -14 ? 'crystal' : 'rocks');
      if (t >= nk && hash2(t, kx * 3 + ky, 35) < 0.45) continue;
      const s = kind === 'kelp' ? 1.4 + hash2(t, kx, 36) * 2.2 : kind === 'rocks' ? 1.2 + hash2(t, ky, 37) * 2.6 : 1.0 + hash2(t, ky, 38) * 1.6;
      items.push([kind, x, y, z - 0.15, hash2(t, kx * ky, 39) * 360, s]);
    }
    // rocks and crystals are solid: domes you can bump into, swim over and stand on
    const wc = this.g.world.col, cols = [];
    for (const [kind, x, y, z, , s] of items) {
      if (kind === 'rocks') cols.push(wc.add(x, y, 1.2 * s, 'searock', 1.55 * s, 2, z));
      else if (kind === 'crystal') cols.push(wc.add(x, y, 0.55 * s, 'searock', 1.15 * s, 2, z));
    }
    return { kx, ky, mesh: m, items, d: rc, cols };
  }
  _dispose(ch) { ch.mesh.removeFromParent(); ch.mesh.geometry.dispose(); for (const c of ch.cols || []) this.g.world.col.remove(c); }
  // only what is near the camera: the water fog hides the rest (and from above the surface, more so)
  _rebuildDecor(cam) {
    this.decorDirty = false;
    const c = cam || this._decorAt || V();
    this._decorAt = c.clone();
    const cnt = {}, RAD = Math.PI / 180, under = this.g.camUnder;
    const lim = { kelp: under ? 52 : 34, rocks: under ? 62 : 42, crystal: 80 };
    for (const k in this.decor) cnt[k] = 0;
    const list = [];
    for (const ch of this.chunks.values()) for (const it of ch.items) {
      const d = Math.hypot(it[1] - c.x, it[2] - c.y);
      if (d < lim[it[0]]) list.push([d, it]);
    }
    list.sort((a, b) => a[0] - b[0]);
    for (const [, [kind, x, y, z, h, s]] of list) {
      const D = this.decor[kind];
      if (cnt[kind] >= D.cap) continue;
      this._e.set(0, 0, h * RAD); this._q.setFromEuler(this._e);
      this._m.compose(this._p.set(x, y, z), this._q, this._s.set(s, s, s * (kind === 'kelp' ? 1.3 : 1)));
      const t = new THREE.Matrix4();
      D.parts.forEach((p, j) => D.ims[j].setMatrixAt(cnt[kind], t.multiplyMatrices(this._m, p.local)));
      cnt[kind]++;
    }
    for (const k in this.decor) for (const im of this.decor[k].ims) { im.count = cnt[k]; im.instanceMatrix.needsUpdate = true; }
  }
  stream(cam, budget = 2, R = 170) {
    if (this.g.region) return;
    const ck = Math.floor((cam.x - TER.x0) / CH), cj = Math.floor((cam.y - TER.x0) / CH), rr = Math.ceil(R / CH);
    const want = [];
    for (let a = -rr; a <= rr; a++) for (let b = -rr; b <= rr; b++) {
      const kx = ck + a, ky = cj + b;
      if (this._inGrid(kx, ky)) continue;
      const cx = TER.x0 + (kx + 0.5) * CH, cy = TER.x0 + (ky + 0.5) * CH;
      const d = Math.hypot(cx - cam.x, cy - cam.y);
      if (d > R + 23) continue;
      if (Math.hypot(cx, cy) - 23 > SEA.BOTTOMLESS_R + 40) continue;
      const key = this._key(kx, ky);
      if (!this.chunks.has(key)) want.push([d, kx, ky, key]);
    }
    want.sort((a, b) => a[0] - b[0]);
    for (let i = 0; i < Math.min(budget, want.length); i++) { const [, kx, ky, key] = want[i]; this.chunks.set(key, this._build(kx, ky)); this.decorDirty = true; }
    for (const [key, ch] of this.chunks) {
      const cx = TER.x0 + (ch.kx + 0.5) * CH, cy = TER.x0 + (ch.ky + 0.5) * CH;
      if (Math.hypot(cx - cam.x, cy - cam.y) > R + 70) { this._dispose(ch); this.chunks.delete(key); this.decorDirty = true; }
    }
    const moved = !this._decorAt || Math.hypot(cam.x - this._decorAt.x, cam.y - this._decorAt.y) > 6 || this._decorUnder !== this.g.camUnder;
    if (this.decorDirty || moved) { this._decorUnder = this.g.camUnder; this._rebuildDecor(cam); }
  }
  clearAll() { for (const ch of this.chunks.values()) this._dispose(ch); this.chunks.clear(); this.decorDirty = true; }

  // fish schools
  _fish() {
    // skinned fish (spine rig + swim cycle), each with its own mixer so the tails beat out of phase
    this.schools = [];
    for (let s = 0; s < 5; s++) {
      const fish = Array.from({ length: 9 }, () => {
        const rig = new CreatureRig(this.g.assets, 'fish');
        rig.root.visible = false; this.root.add(rig.root);
        rig.play('move', 0); rig.mixer.setTime(rand(0, 2));
        return { rig, ox: rand(-2.5, 2.5), oy: rand(-2.5, 2.5), oz: rand(-1.2, 1.2), ph: rand(0, 6.28), s: rand(0.32, 0.5), yaw: 0 };
      });
      this.schools.push({ fish, c: V(1e5, 0, -5), v: V(), t: rand(0, 10), on: false });
    }
  }
  _updateFish(dt, p, underwater) {
    const g = this.g, deep = this.D;
    for (const [si, sc] of this.schools.entries()) {
      const wantOn = underwater && deep < 0.75 && !g.region;
      if (!wantOn) { if (sc.on) { sc.on = false; for (const f of sc.fish) f.rig.root.visible = false; } continue; }
      if (!sc.on || sc.c.distanceTo(p) > 55) {
        // respawn ahead of the player somewhere in open water
        const a = rand(0, Math.PI * 2), d = rand(12, 30);
        const x = p.x + Math.cos(a) * d, y = p.y + Math.sin(a) * d, gz = g.ground(x, y, 0), wz = g.waterZ(x, y);
        if (wz - gz < 3) continue;
        sc.c.set(x, y, clamp(p.z + rand(-3, 3), gz + 1.5, wz - 1.2)); sc.on = true;
        for (const f of sc.fish) f.rig.root.visible = !(f.goneT > 0);
      }
      sc.t += dt;
      const ang = sc.t * 0.35 + si * 1.3;
      const tgt = V(Math.cos(ang), Math.sin(ang * 0.8), 0).multiplyScalar(2.4);
      const away = sc.c.clone().sub(p); const dd = away.length();
      const flee = dd < 5;
      if (flee) tgt.add(away.normalize().multiplyScalar(4));
      sc.v.lerp(tgt, 1 - Math.exp(-dt * 1.5));
      sc.c.addScaledVector(sc.v, dt);
      const gz = g.ground(sc.c.x, sc.c.y, sc.c.z), wz = g.waterZ(sc.c.x, sc.c.y);
      sc.c.z = clamp(sc.c.z, gz + 1.2, wz - 0.8);
      const yaw = Math.atan2(sc.v.y, sc.v.x), spd = sc.v.length();
      for (const f of sc.fish) {
        const w = sc.t * 3 + f.ph, o = f.rig.root;
        o.position.set(sc.c.x + f.ox + Math.sin(w * 0.4) * 0.6, sc.c.y + f.oy + Math.cos(w * 0.33) * 0.6, sc.c.z + f.oz + Math.sin(w * 0.5) * 0.3);
        f.yaw += Math.atan2(Math.sin(yaw - f.yaw), Math.cos(yaw - f.yaw)) * Math.min(1, dt * 3);
        o.rotation.set(0, 0, f.yaw); o.scale.setScalar(f.s);
        f.rig.speed(clamp(spd / 2.4, 0.6, 1.8) * (flee ? 1.8 : 1));
        f.rig.update(dt);
        // swim into a fish to catch it; it comes back to the school a little later
        if (f.goneT > 0) { f.goneT -= dt; o.visible = false; if (f.goneT <= 0) o.visible = true; continue; }
        if (g.player.state === 'swim' && Math.hypot(o.position.x - p.x, o.position.y - p.y, o.position.z - p.z - 0.9) < 1.35) { f.goneT = 40; o.visible = false; g.survival?.catchFish(o.position.clone()); }
      }
    }
  }

  // red eyes in the deep dark
  _eyes() {
    const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 0.25, 0.12), fog: false, toneMapped: false });
    const geo = new THREE.SphereGeometry(0.16, 8, 6);
    this.eyes = [];
    for (let i = 0; i < 18; i++) {
      const grp = new THREE.Group();
      const a = new THREE.Mesh(geo, m), b = new THREE.Mesh(geo, m);
      a.position.x = -0.32; b.position.x = 0.32; grp.add(a, b);
      grp.visible = false; this.root.add(grp);
      this.eyes.push({ grp, t: rand(0, 8), life: 0, blink: rand(2, 5) });
    }
  }
  _updateEyes(dt, p, cam) {
    const D = this.dark, want = D < 0.62 ? 0 : Math.round(ss(0.62, 1, D) * this.eyes.length);
    this.eyes.forEach((e, i) => {
      if (i >= want) { e.grp.visible = false; e.life = 0; return; }
      e.t += dt; e.life -= dt;
      if (e.life <= 0) {
        const a = rand(0, Math.PI * 2), d = rand(14, 42) * (1.15 - 0.4 * D);
        e.grp.position.set(p.x + Math.cos(a) * d, p.y + Math.sin(a) * d, p.z + rand(-8, 6));
        e.life = rand(4, 11); e.vel = V(rand(-0.4, 0.4), rand(-0.4, 0.4), rand(-0.15, 0.15));
        e.grp.scale.setScalar(rand(0.8, 1.6));
      }
      e.grp.position.addScaledVector(e.vel, dt);
      e.grp.lookAt(cam);   // facing the viewer (island space group; lookAt aligns +Z)
      const bl = (e.t % e.blink) < 0.14 ? 0.08 : 1, fade = ss(0, 1, e.life) * ss(0, 1.2, 11 - e.life);
      e.grp.scale.y = e.grp.scale.x * bl * Math.max(0.05, fade);
      e.grp.visible = true;
    });
  }

  // cave mouths
  _caveMesh(c) {
    const g = this.g, root = new THREE.Group();
    root.position.set(c.x, c.y, c.z);
    const A = g.assets;
    c.cols = [];
    for (let k = 0; k < 7; k++) {
      const a = k / 7 * Math.PI * 2 + 0.3, s = 1.6 + hash2(c.i + k, c.j, 81) * 1.4;
      const n = A.make(k % 2 ? 'stalag' : 'rocks', root, [Math.cos(a) * 3.6, Math.sin(a) * 3.6, -0.3], a * 57.3, s);
      if (k % 2) n.scale.z *= 1.6;
      const x = c.x + Math.cos(a) * 3.6, y = c.y + Math.sin(a) * 3.6;
      c.cols.push(k % 2 ? g.world.col.add(x, y, 0.42 * s, 'searock', 2.5 * s, 0, c.z - 0.3) : g.world.col.add(x, y, Math.min(0.8 * s, 2.3), 'searock', 1.4 * s, 2, c.z - 0.3));
    }
    // sit the glow on top of the bumpy sea floor (the centre sample alone left it buried)
    let top = g.ground(c.x, c.y, c.z + 6);
    for (let k = 0; k < 12; k++) { const a = k / 12 * Math.PI * 2; top = Math.max(top, g.ground(c.x + Math.cos(a) * 2.6, c.y + Math.sin(a) * 2.6, c.z + 6)); }
    const lift = Math.max(0, Math.min(3, top - c.z)) + 0.12;
    const portal = fxMesh(ringGeo(0, 2.3, 40), [0.2, 1.2, 1.6, 0.85], 0.8, root);
    portal.position.z = lift;
    const ring = fxMesh(ringGeo(2.0, 2.6, 48), [0.5, 2.6, 2.8, 1], 0.5, root);
    ring.position.z = lift + 0.05;
    const beam = fxMesh(tubeGeo(1.0, 1.6, Math.max(4, C.WATER_Z - c.z - lift), 24), [0.3, 1.0, 1.2, 0.12], 0.9, root);
    beam.position.z = lift;
    const cr = A.make('crystal', root, [0, 3.9, 0], 0, 1.3);
    root.userData = { portal, ring, beam };
    this.root.add(root);
    return root;
  }
  _updateCaves(p) {
    const g = this.g;
    const ci = Math.floor(p.x / CAVE_CELL), cj = Math.floor(p.y / CAVE_CELL), live = new Set();
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) {
      const c = caveAt(ci + a, cj + b); if (!c) continue;
      const key = c.i + ',' + c.j; live.add(key);
      if (!this.caves.has(key)) { c.mesh = this._caveMesh(c); this.caves.set(key, c); }
    }
    for (const [key, c] of this.caves) if (!live.has(key)) { c.mesh.removeFromParent(); for (const q of c.cols || []) g.world.col.remove(q); this.caves.delete(key); }
    const t = CLOCK.envTime;
    for (const c of this.caves.values()) {
      const u = c.mesh.userData, k = 0.75 + 0.25 * Math.sin(t * 2 + c.i);
      u.portal.material.uniforms.cs.value.set(k, k, k, 1); u.ring.rotation.z = t * 0.6;
      // the light column fades away as you swim into it, so it never slabs across the screen
      const bd = Math.hypot(p.x - c.x, p.y - c.y), bk = Math.min(1, Math.max(0, (bd - 3) / 12));
      u.beam.visible = !this.g.region && bk > 0.01; u.beam.material.uniforms.cs.value.set(bk, bk, bk, bk);
    }
  }
  // sunken sites
  _siteMesh(s) {
    const g = this.g, A = g.assets, root = new THREE.Group(), wc = g.world.col, cols = [];
    root.position.set(s.x, s.y, s.z); this.root.add(root);
    const H = (k) => hash2(s.i * 31 + k, s.j * 17 - k, 97);
    const at = (dx, dy) => height(s.x + dx, s.y + dy) - s.z;
    const solid = (dx, dy, r, top, shape, dz = 0) => cols.push(wc.add(s.x + dx, s.y + dy, r, 'searock', top, shape, s.z + dz));
    const rock = (dx, dy, sc) => { A.make('rocks', root, [dx, dy, at(dx, dy) - 0.3], H(dx * 7 + dy) * 360, sc); solid(dx, dy, 1.2 * sc, 1.55 * sc, 2, at(dx, dy) - 0.3); };
    let cx = 0, cy = 0;
    if (s.kind === 'wreck') {
      const h = H(1) * 360, sc = 1.15 + H(2) * 0.5, ax = Math.cos(h * Math.PI / 180), ay = Math.sin(h * Math.PI / 180);
      const w = A.make('shipwreck', root, [0, 0, at(0, 0) - 0.7 * sc], h, sc); w.rotation.x = (H(3) - 0.5) * 0.3; w.rotation.y = (H(4) - 0.5) * 0.25;
      for (let k = 0; k < 6; k++) { const t = (k / 5 - 0.5) * 8 * sc; solid(ax * t, ay * t, 1.75 * sc, 2.3 * sc, 1, at(ax * t, ay * t) - 0.7 * sc); }
      cx = -ay * 4.6 * sc + ax * 2.5; cy = ax * 4.6 * sc + ay * 2.5;
      for (let k = 0; k < 4; k++) { const a = H(10 + k) * 6.28, d = 7 + H(20 + k) * 5; rock(Math.cos(a) * d, Math.sin(a) * d, 0.6 + H(30 + k) * 0.8); }
    } else if (s.kind === 'reef') {
      const n = 12 + Math.floor(H(1) * 8);
      for (let k = 0; k < n; k++) {
        const a = H(40 + k) * 6.28, d = 2.5 + Math.sqrt(H(60 + k)) * 9, dx = Math.cos(a) * d, dy = Math.sin(a) * d, col = CORAL[Math.floor(H(80 + k) * CORAL.length)];
        if (k % 3) { const sc = 1 + H(100 + k) * 1.8; tint(A.make('crystal', root, [dx, dy, at(dx, dy) - 0.2], H(120 + k) * 360, sc), col, 0.9); solid(dx, dy, 0.55 * sc, 1.15 * sc, 2, at(dx, dy) - 0.2); }
        else { const sc = 0.7 + H(100 + k) * 1.2; tint(A.make('rocks', root, [dx, dy, at(dx, dy) - 0.3], H(120 + k) * 360, sc), col, 0.25); solid(dx, dy, 1.2 * sc, 1.55 * sc, 2, at(dx, dy) - 0.3); }
      }
      for (let k = 0; k < 10; k++) { const a = H(140 + k) * 6.28, d = 6 + H(160 + k) * 8; A.make('kelp', root, [Math.cos(a) * d, Math.sin(a) * d, at(Math.cos(a) * d, Math.sin(a) * d) - 0.1], H(170 + k) * 360, 1.2 + H(180 + k) * 1.5); }
    } else if (s.kind === 'stacks') {
      // a ring of sea stacks rising out of the water: you can see them from the surface
      const n = 5 + Math.floor(H(1) * 3), R = 8 + H(2) * 4;
      for (let k = 0; k < n; k++) {
        const a = k / n * 6.28 + H(10 + k) * 0.5, d = R * (0.85 + H(20 + k) * 0.3), dx = Math.cos(a) * d, dy = Math.sin(a) * d;
        const sc = 4.2 + H(30 + k) * 2.4, base = at(dx, dy) - 0.5, tall = Math.max(6, -s.z - base + 1.5 + H(40 + k) * 7);
        const st = tint(A.make('stalag', root, [dx, dy, base], H(50 + k) * 360, sc), [0.62, 0.5, 0.38], 0); st.scale.z = tall / 1.6;
        solid(dx, dy, 0.5 * sc, tall, 0, base);
        if (k % 2 === 0) rock(dx + Math.cos(a + 1) * 2.4, dy + Math.sin(a + 1) * 2.4, 0.6 + H(60 + k) * 0.5);
      }
    } else if (s.kind === 'shrine') {
      // a drowned shrine: a totem among toppled pedestals
      const h = H(1) * 360;
      A.make('totem', root, [0, 0, at(0, 0) - 0.3], h, 1.3); solid(0, 0, 1.25, 6, 0, at(0, 0) - 0.3);
      const n = 6;
      for (let k = 0; k < n; k++) {
        const a = k / n * 6.28 + h / 57.3, dx = Math.cos(a) * 6.5, dy = Math.sin(a) * 6.5, fallen = H(10 + k) < 0.35;
        const pd = A.make('pedestal', root, [dx, dy, at(dx, dy) - (fallen ? 0.45 : 0.15)], H(20 + k) * 360, 1.25);
        if (fallen) { pd.rotation.x = 1.3; } else solid(dx, dy, 0.8, 1.44, 1, at(dx, dy) - 0.15);
      }
      cx = Math.cos(h / 57.3 + 3.14) * 2.6; cy = Math.sin(h / 57.3 + 3.14) * 2.6;
      for (let k = 0; k < 4; k++) { const a = H(40 + k) * 6.28, d = 10 + H(50 + k) * 4; rock(Math.cos(a) * d, Math.sin(a) * d, 0.7 + H(60 + k) * 0.6); }
    } else if (s.kind === 'vents') {
      // a field of warm chimneys breathing columns of bubbles: swim into one and it carries you up
      s.vents = []; const n = 3 + Math.floor(H(1) * 3);
      for (let k = 0; k < n; k++) {
        const a = k / n * 6.28 + H(10 + k), d = 4 + H(20 + k) * 7, dx = Math.cos(a) * d, dy = Math.sin(a) * d, base = at(dx, dy) - 0.4, sc = 1.6 + H(30 + k) * 1.4, tall = 2.5 + H(40 + k) * 4;
        const st = tint(A.make('stalag', root, [dx, dy, base], H(50 + k) * 360, sc), [0.32, 0.22, 0.2], 0.1); st.scale.z = tall / 1.6;
        solid(dx, dy, 0.48 * sc, tall, 0, base);
        const ring = fxMesh(ringGeo(0.2, 0.75 * sc * 0.5 + 0.3, 24), [2.4, 1.1, 0.4, 0.9], 0.6, root); ring.position.set(dx, dy, base + tall + 0.05);
        s.vents.push({ x: s.x + dx, y: s.y + dy, z0: s.z + base + tall, ring });
      }
      // the rising bubbles: one instanced cloud for the whole field
      const NB = 26 * n, geo = new THREE.SphereGeometry(0.16, 8, 6), mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.75, 0.95, 1.1), transparent: true, opacity: 0.55, depthWrite: false });
      s.bub = new THREE.InstancedMesh(geo, mat, NB); s.bub.frustumCulled = false; root.add(s.bub);
      s.bubD = Array.from({ length: NB }, (_, k) => ({ v: k % n, ph: H(300 + k), ox: (H(400 + k) - 0.5) * 1.2, oy: (H(500 + k) - 0.5) * 1.2, sp: 2.5 + H(600 + k) * 2, s: 0.6 + H(700 + k) }));
      cx = Math.cos(H(5) * 6.28) * 1.8; cy = Math.sin(H(5) * 6.28) * 1.8;
      for (let k = 0; k < 5; k++) { const a = H(80 + k) * 6.28, d = 9 + H(90 + k) * 5; rock(Math.cos(a) * d, Math.sin(a) * d, 0.6 + H(95 + k) * 0.7); }
    } else if (s.kind === 'ribs') {
      // the bones of something enormous: an avenue of arching ribs with the pearl in its belly
      const h = H(1) * 6.28, ax = Math.cos(h), ay = Math.sin(h), n = 6 + Math.floor(H(2) * 3), span = 4.5 + H(3) * 1.5;
      const bone = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.86, 0.8, 0.68), roughness: 0.9 });
      for (let k = 0; k < n; k++) {
        const t = (k - (n - 1) / 2) * 3.1, sz = span * (1 - 0.5 * Math.abs(k - (n - 1) / 2) / n);
        for (const side of [-1, 1]) {
          const bx = ax * t - ay * side * sz, by = ay * t + ax * side * sz, bz = at(bx, by) - 0.4;
          const curve = new THREE.CatmullRomCurve3([V(bx, by, bz), V(bx - ay * side * 0.8, by + ax * side * 0.8, bz + sz * 0.9), V(ax * t - ay * side * sz * 0.35, ay * t + ax * side * sz * 0.35, bz + sz * 1.7)]);
          const m = new THREE.Mesh(new THREE.TubeGeometry(curve, 12, 0.42 - k * 0.01, 7), bone); root.add(m);
          solid(bx, by, 0.5, sz * 1.2, 0, bz);
        }
      }
      // the skull at the head of the avenue
      const sk = A.make('rocks', root, [ax * (n * 1.6 + 2), ay * (n * 1.6 + 2), at(ax * (n * 1.6 + 2), ay * (n * 1.6 + 2)) - 0.5], h * 57.3, 2.4);
      tint(sk, [0.86, 0.8, 0.68], 0.05); solid(ax * (n * 1.6 + 2), ay * (n * 1.6 + 2), 2.8, 3.6, 2, at(ax * (n * 1.6 + 2), ay * (n * 1.6 + 2)) - 0.5);
      for (let k = 0; k < 8; k++) { const a = H(140 + k) * 6.28, d = 7 + H(160 + k) * 6; A.make('kelp', root, [Math.cos(a) * d, Math.sin(a) * d, at(Math.cos(a) * d, Math.sin(a) * d) - 0.1], H(170 + k) * 360, 1.2 + H(180 + k) * 1.4); }
    } else {
      // a towering kelp forest with the pearl hidden in its heart
      for (let k = 0; k < 42; k++) {
        const a = H(10 + k) * 6.28, d = 2.5 + Math.sqrt(H(30 + k)) * 13, dx = Math.cos(a) * d, dy = Math.sin(a) * d;
        const kp = A.make('kelp', root, [dx, dy, at(dx, dy) - 0.1], H(50 + k) * 360, 1.8 + H(70 + k) * 2.4);
        kp.scale.z *= Math.min(3, Math.max(1.2, (-s.z - 1) / (1.6 * kp.scale.x)));
      }
      for (let k = 0; k < 3; k++) { const a = H(90 + k) * 6.28; rock(Math.cos(a) * 3.5, Math.sin(a) * 3.5, 0.5 + H(95 + k) * 0.4); }
    }
    // the pearl chest, its glow and the shaft of light that marks the place from afar
    const cz = at(cx, cy), opened = g.items.isOpened(s.id);
    const node = A.make('chest', root, [cx, cy, cz], H(200) * 360, 1.1);
    const glow = fxMesh(ringGeo(1.0, 1.4, 40), [2.4, 2.0, 2.6, 1], 0.5, root); glow.position.set(cx, cy, cz + 0.06);
    const beam = fxMesh(tubeGeo(1.4, 3.4, Math.max(4, C.WATER_Z - s.z), 24), [1.0, 0.88, 0.6, 0.16], 0.7, root); beam.position.set(cx, cy, 0);
    s.chest = { pos: V(s.x + cx, s.y + cy, s.z + cz), kind: 'pearl', id: s.id, opened, node, glow, beam, scale: 1.1, t: 0 };
    if (opened) { node.visible = false; glow.visible = false; beam.visible = false; }
    if (!opened) cols.push(wc.add(s.x + cx, s.y + cy, 0.68, 'chest', 1.0, 1, s.z + cz));
    s.mesh = root; s.cols = cols;
  }
  _updateSites(p, dt) {
    const g = this.g, ci = Math.floor(p.x / SITE_CELL), cj = Math.floor(p.y / SITE_CELL), live = new Set();
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) {
      const s = siteAt(ci + a, cj + b); if (!s) continue;
      const key = s.i + ',' + s.j; live.add(key);
      if (!this.sites.has(key)) { this._siteMesh(s); this.sites.set(key, s); }
    }
    for (const [key, s] of this.sites) if (!live.has(key)) { s.mesh.removeFromParent(); for (const q of s.cols) g.world.col.remove(q); this.sites.delete(key); }
    const tt = CLOCK.envTime;
    for (const s of this.sites.values()) {
      if (s.bub) {
        const n = s.vents.length;
        s.bubD.forEach((b, k) => {
          const v = s.vents[b.v], top = C.WATER_Z - 0.2 - v.z0, f = ((tt * b.sp / top + b.ph) % 1), z = v.z0 + f * top;
          this._m.compose(this._p.set(v.x - s.x + b.ox * (0.4 + f) + Math.sin(tt * 3 + k) * 0.15, v.y - s.y + b.oy * (0.4 + f), z - s.z), this._q.identity(), this._s.setScalar(b.s * (0.6 + f)));
          s.bub.setMatrixAt(k, this._m);
        });
        s.bub.instanceMatrix.needsUpdate = true;
        for (const v of s.vents) { const k = 0.7 + 0.3 * Math.sin(tt * 4 + v.x); v.ring.material.uniforms.cs.value.set(k, k, k, 1); }
      }
      const c = s.chest; c.t += dt;
      if (!c.opened) { const k = 0.6 + 0.4 * Math.sin(c.t * 3); c.glow.material.uniforms.cs.value.set(k, k, k, 1); c.beam.material.uniforms.cs.value.set(1, 1, 1, 0.6 + 0.4 * Math.sin(c.t * 0.9)); }
      else if (c.node.visible) {
        c.openT += dt; const k = c.openT / 0.7;
        c.node.rotation.z += dt * 9; c.node.scale.setScalar(1.1 * Math.max(0.01, 1 + 0.4 * Math.sin(k * Math.PI) - k));
        c.beam.material.uniforms.cs.value.set(1, 1, 1, Math.max(0, 1 - k));
        if (k >= 1) { c.node.visible = false; c.glow.visible = false; c.beam.visible = false; }
      }
    }
  }
  _nearChest() {
    const p = this.g.player.pos;
    for (const s of this.sites.values()) { const c = s.chest; if (!c.opened && Math.hypot(p.x - c.pos.x, p.y - c.pos.y) < 2.6 && Math.abs(p.z - c.pos.z) < 3) return c; }
    return null;
  }
  prompt() { return !this.g.region && this._nearChest() ? 'Open the sunken chest' : null; }
  interact() {
    const c = !this.g.region && this._nearChest(); if (!c) return false;
    c.opened = true; c.openT = 0; this.g.items.openChest(c);
    for (const s of this.sites.values()) if (s.chest === c) { const q = s.cols.pop(); if (q && q[3] === 'chest') this.g.world.col.remove(q); }
    return true;
  }
  // upward speed of the bubble column at p, if any
  liftAt(p) {
    for (const s of this.sites.values()) if (s.vents && Math.hypot(p.x - s.x, p.y - s.y) < 30)
      for (const v of s.vents) { const d = Math.hypot(p.x - v.x, p.y - v.y); if (d < 1.9 && p.z > v.z0 - 1.5) return 7.5 * (1 - d / 2.4); }
    return 0;
  }
  sitesNear(p, R) { const out = []; for (const s of this.sites.values()) if (Math.hypot(p.x - s.x, p.y - s.y) < R) out.push(s); return out; }

  nearCave(p, rad = 3.2) {
    for (const c of this.caves.values()) if (Math.hypot(p.x - c.x, p.y - c.y) < rad && Math.abs(p.z - c.z) < 3.5) return c;
    return null;
  }
  cavesNear(p, R) { const out = []; for (const c of this.caves.values()) if (Math.hypot(p.x - c.x, p.y - c.y) < R) out.push(c); return out; }

  update(dt) {
    const g = this.g, p = g.player ? g.player.pos : V(0, 70, 2), cam = g.camPanda();
    this.root.visible = !g.region;
    if (g.region) return;
    this.stream(cam, g.frames < 5 ? 200 : 2);
    this.D = darkness(p.x, p.y);
    this.dark = damp1(this.dark, this.D, 0.6, dt);
    this._updateFish(dt, p, g.camUnder);
    this._updateEyes(dt, p, g.camera.position);
    this._updateCaves(p);
    this._updateSites(p, dt);
    g.audio.setRumble?.(ss(0.45, 1, this.dark));
  }
}
const damp1 = (cur, tgt, rate, dt) => tgt + (cur - tgt) * Math.exp(-rate * dt);
