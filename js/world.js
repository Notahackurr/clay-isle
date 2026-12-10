// The island: terrain rebuilt from the height grid, baked foliage & lanterns, instanced Meshy props
// with wind sway, colliders and lantern lights.
import * as THREE from 'three';
import { C, CLOCK, TER, Colliders } from './core.js';
import { toonify, TILE_FREQ } from './look.js';

const srgb2lin = (v) => Math.pow(v / 255, 2.2);

export class World {
  constructor(game, data, bins, images) {
    this.g = game;
    this.col = new Colliders();
    for (const [x, y, r] of data.colliders) this.col.add(x, y, r);
    this._terrain(images);
    this._geo(data, bins.geo, images);
    this._props(data);
    for (const p of data.lanterns) game.atmo.addLantern(p);
  }

  _terrain(images) {
    const n = TER.n, x0 = TER.x0, dx = TER.dx, H = TER.H;
    const pos = new Float32Array(n * n * 3), col = new Float32Array(n * n * 3), uv = new Float32Array(n * n * 2);
    const img = images.terrainCol;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const k = i * n + j, x = x0 + j * dx, y = x0 + i * dx;
      pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = H[k];
      col[k * 3] = srgb2lin(img[k * 4]); col[k * 3 + 1] = srgb2lin(img[k * 4 + 1]); col[k * 3 + 2] = srgb2lin(img[k * 4 + 2]);
      uv[k * 2] = x / 6; uv[k * 2 + 1] = y / 6;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    const all = new Uint32Array((n - 1) * (n - 1) * 6);
    let q = 0;
    for (let i = 0; i < n - 1; i++) for (let j = 0; j < n - 1; j++) {
      const a = i * n + j, b = a + 1, c = a + n, d = c + 1;
      all[q++] = a; all[q++] = b; all[q++] = d; all[q++] = a; all[q++] = d; all[q++] = c;
    }
    g.setIndex(new THREE.BufferAttribute(all, 1));
    g.computeVertexNormals();
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, map: images.clayAlb, normalMap: images.clayNrm, roughness: 0.92, metalness: 0 });
    m.normalScale.set(0.7, 0.7);
    toonify(m, { weave: 0 });
    // split into tiles that share vertex data so the camera skips tiles out of view
    const T = 8, step = Math.ceil((n - 1) / T);
    this.terrain = new THREE.Group(); this.g.W.add(this.terrain);
    for (let ti = 0; ti < T; ti++) for (let tj = 0; tj < T; tj++) {
      const i0 = ti * step, i1 = Math.min(n - 1, i0 + step), j0 = tj * step, j1 = Math.min(n - 1, j0 + step);
      if (i1 <= i0 || j1 <= j0) continue;
      const idx = new Uint32Array((i1 - i0) * (j1 - j0) * 6); let k = 0, zmin = 1e9, zmax = -1e9;
      for (let i = i0; i < i1; i++) for (let j = j0; j < j1; j++) {
        const a = i * n + j, b = a + 1, c = a + n, d = c + 1;
        idx[k++] = a; idx[k++] = b; idx[k++] = d; idx[k++] = a; idx[k++] = d; idx[k++] = c;
        zmin = Math.min(zmin, H[a], H[d]); zmax = Math.max(zmax, H[a], H[d]);
      }
      // coarse version (every 2nd vertex) for distant tiles
      const cidx = []; 
      for (let i = i0; i < i1; i += 2) for (let j = j0; j < j1; j += 2) {
        const i2 = Math.min(i + 2, i1), j2 = Math.min(j + 2, j1);
        const a = i * n + j, b = i * n + j2, c = i2 * n + j, d = i2 * n + j2;
        cidx.push(a, b, d, a, d, c);
      }
      const tg = new THREE.BufferGeometry();
      for (const nm of ['position', 'normal', 'color', 'uv']) tg.setAttribute(nm, g.attributes[nm]);
      tg.setIndex(new THREE.BufferAttribute(idx, 1));
      tg.userData.full = tg.index; tg.userData.coarse = new THREE.BufferAttribute(new Uint32Array(cidx), 1);
      const box = new THREE.Box3(new THREE.Vector3(x0 + j0 * dx, x0 + i0 * dx, zmin), new THREE.Vector3(x0 + j1 * dx, x0 + i1 * dx, zmax));
      tg.boundingBox = box; tg.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
      const mesh = new THREE.Mesh(tg, m);
      mesh.receiveShadow = true; mesh.castShadow = false;
      this.terrain.add(mesh);
      mesh.userData.c = box.getCenter(new THREE.Vector3()); mesh.userData.r = box.getSize(new THREE.Vector3()).length() / 2;
    }
  }

  _geo(data, buf, images) {
    for (const e of data.geo) {
      const n = e.count;
      const P = new Int16Array(buf, e.pos, n * 3), N = new Int8Array(buf, e.nrm, n * 3), Cb = new Uint8Array(buf, e.col, n * 3);
      const I = new Uint32Array(buf, e.idx, e.icount);
      const col = new Float32Array(n * 3);
      for (let i = 0; i < n * 3; i++) col[i] = srgb2lin(Cb[i]);
      if (e.name === 'foliage') { this._grass(e, P, N, col, I, images); continue; }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(P, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(N, 3, true));
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.setIndex(new THREE.BufferAttribute(I, 1));
      let m;
      if (e.name === 'glow') {
        m = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: false, toneMapped: false });
        this.g.atmo.glowMat = m;
      } else {
        m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, side: e.name === 'foliage' ? THREE.DoubleSide : THREE.FrontSide });
        if (e.name === 'lantern') { m.map = images.clayAlb; }
        toonify(m, { weave: e.name === 'foliage' ? 0.35 : 0.5, scale: TILE_FREQ * e.pos_scale });
      }
      const mesh = new THREE.Mesh(g, m);
      mesh.scale.setScalar(e.pos_scale);
      mesh.receiveShadow = true;
      mesh.castShadow = e.name === 'lantern';
      this.g.W.add(mesh);
    }
  }

  // grass & flowers: tiles by position, each tile's tufts shuffled so a shorter draw range thins it evenly
  _grass(e, P, N, col, I, images) {
    const sc = e.pos_scale, CELL = 20 / sc, nv = e.count, nt = e.icount / 3;
    const par = new Int32Array(nv); for (let i = 0; i < nv; i++) par[i] = i;
    const find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
    for (let t = 0; t < nt; t++) { const a = find(I[t * 3]); par[find(I[t * 3 + 1])] = a; par[find(I[t * 3 + 2])] = a; }
    const hash = (x) => { x = Math.imul(x ^ (x >>> 16), 0x45d9f3b); x = Math.imul(x ^ (x >>> 16), 0x45d9f3b); return (x ^ (x >>> 16)) >>> 0; };
    const tkey = new Uint32Array(nt); for (let t = 0; t < nt; t++) tkey[t] = hash(find(I[t * 3]));
    const tiles = new Map();
    for (let t = 0; t < nt; t++) {
      const v = I[t * 3], key = Math.floor(P[v * 3] / CELL) + ',' + Math.floor(P[v * 3 + 1] / CELL);
      let a = tiles.get(key); if (!a) tiles.set(key, a = []);
      a.push(t);
    }
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
    toonify(mat, { weave: 0.35, scale: TILE_FREQ * sc });
    const pa = new THREE.BufferAttribute(P, 3), na = new THREE.BufferAttribute(N, 3, true), ca = new THREE.BufferAttribute(col, 3);
    this.grass = [];
    for (const tris of tiles.values()) {
      tris.sort((x, y) => tkey[x] - tkey[y] || x - y);
      const idx = new Uint32Array(tris.length * 3);
      const box = new THREE.Box3();
      const v3 = new THREE.Vector3();
      tris.forEach((t, k) => { for (let c = 0; c < 3; c++) { const v = I[t * 3 + c]; idx[k * 3 + c] = v; box.expandByPoint(v3.set(P[v * 3], P[v * 3 + 1], P[v * 3 + 2])); } });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', pa); g.setAttribute('normal', na); g.setAttribute('color', ca);
      g.setIndex(new THREE.BufferAttribute(idx, 1));
      g.boundingBox = box; g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
      const mesh = new THREE.Mesh(g, mat);
      mesh.scale.setScalar(sc); mesh.receiveShadow = true; mesh.castShadow = false;
      this.g.W.add(mesh);
      const c = box.getCenter(new THREE.Vector3()).multiplyScalar(sc);
      this.grass.push({ mesh, count: idx.length, c, r: box.getSize(new THREE.Vector3()).length() * sc / 2 });
    }
  }

  // instanced props split into spatial chunks, each with 3 detail levels picked by camera distance
  _props(data) {
    const A = this.g.assets, low = this.g.lowGfx, CELL = 16;
    this.inst = {}; this.chunks = [];
    const sway = {};
    for (const [name, idx, ph, amt] of data.sway) (sway[name] ||= []).push([idx, ph, amt]);
    this.sway = [];
    const lodGeos = (n) => { const out = []; A.gltf[n]?.scene.traverse((m) => { if (m.isMesh) out.push(m.geometry); }); return out; };
    for (const [name, mats] of Object.entries(data.props)) {
      const base = mats.map((a) => new THREE.Matrix4().fromArray(a));
      const parts = A.parts(name);
      const levels = [parts.map((p) => p.geo), lodGeos(name + '_mid'), lodGeos(name + '_lo')]
        .map((gs, k) => (gs.length === parts.length ? gs : k ? null : gs)).filter(Boolean);
      const cells = new Map(), where = [];
      base.forEach((m, i) => {
        const key = Math.floor(m.elements[12] / CELL) + ',' + Math.floor(m.elements[13] / CELL);
        if (!cells.has(key)) cells.set(key, []);
        const list = cells.get(key); where[i] = [key, list.length]; list.push(i);
      });
      const chunkOf = {};
      for (const [key, ids] of cells) {
        const ch = { name, ids, lv: -1, levels: [], c: new THREE.Vector3(), r: 0 };
        for (const i of ids) ch.c.add(new THREE.Vector3().setFromMatrixPosition(base[i]));
        ch.c.multiplyScalar(1 / ids.length);
        for (const i of ids) ch.r = Math.max(ch.r, ch.c.distanceTo(new THREE.Vector3().setFromMatrixPosition(base[i])));
        levels.forEach((geos, k) => {
          const ims = parts.map((p, j) => {
            const im = new THREE.InstancedMesh(geos[j], p.mat, ids.length);
            im.castShadow = k < 2 && !(low && (name === 'bush' || name === 'rocks')) && !(k === 1 && (name === 'bush' || name === 'rocks'));
            im.receiveShadow = true;
            ids.forEach((i, n) => im.setMatrixAt(n, new THREE.Matrix4().multiplyMatrices(base[i], p.local)));
            im.instanceMatrix.needsUpdate = true;
            im.computeBoundingSphere();
            im.visible = false;
            if (sway[name] && k < 2) im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
            this.g.W.add(im);
            return im;
          });
          ch.levels.push(ims);
        });
        chunkOf[key] = ch; this.chunks.push(ch);
      }
      this.inst[name] = { base, parts, where, chunkOf };
      if (sway[name]) for (const [i, ph, amt] of sway[name]) this.sway.push({ name, i, ph, amt });
    }
    this._m = new THREE.Matrix4(); this._r = new THREE.Matrix4(); this._e = new THREE.Euler(0, 0, 0, 'XYZ'); this._t = new THREE.Matrix4();
    this._cam = new THREE.Vector3();
  }

  // distance-based detail: chunks (props, grass, terrain) swap level or hide
  _lod() {
    const cam = this.g.camPanda(), pos = this._cam.copy(cam);
    const near = this.g.touch ? 18 : 24, mid = this.g.touch ? 55 : 75;
    for (const ch of this.chunks) {
      const d = Math.max(0, pos.distanceTo(ch.c) - ch.r);
      const lv = Math.min(ch.levels.length - 1, d < near ? 0 : d < mid ? 1 : 2);
      if (lv === ch.lv) continue;
      ch.levels.forEach((ims, k) => { for (const im of ims) im.visible = k === lv; });
      ch.lv = lv;
    }
    for (const t of this.terrain.children) {
      const g = t.geometry, want = pos.distanceTo(t.userData.c) - t.userData.r < 30 ? g.userData.full : g.userData.coarse;
      if (g.index !== want) g.setIndex(want);
    }
    for (const gc of this.grass || []) {
      const d = Math.max(0, pos.distanceTo(gc.c) - gc.r);
      const f = d < 30 ? 1 : d < 60 ? 0.45 : d < 110 ? 0.18 : 0;
      gc.mesh.visible = f > 0;
      gc.mesh.geometry.setDrawRange(0, Math.floor(gc.count * f / 3) * 3);
    }
  }

  update() {
    this._lod();
    if (!CLOCK.envTick) return;
    const t = CLOCK.envTime, wind = 0.8 + 0.4 * Math.sin(t * 0.13), RAD = Math.PI / 180;
    const dirty = new Set();
    for (const s of this.sway) {
      const inst = this.inst[s.name], [key, n] = inst.where[s.i], ch = inst.chunkOf[key];
      if (ch.lv > 1 || ch.lv < 0) continue;
      const P = Math.sin(t * 0.83 + s.ph * 1.7) * 0.8 * s.amt * wind, R = Math.sin(t * 1.1 + s.ph) * 1.2 * s.amt * wind;
      this._e.set(P * RAD, R * RAD, 0, 'XYZ');
      this._r.makeRotationFromEuler(this._e);
      this._m.multiplyMatrices(inst.base[s.i], this._r);
      const ims = ch.levels[ch.lv];
      inst.parts.forEach((p, j) => { ims[j].setMatrixAt(n, this._t.multiplyMatrices(this._m, p.local)); dirty.add(ims[j]); });
    }
    for (const im of dirty) im.instanceMatrix.needsUpdate = true;
  }
}
