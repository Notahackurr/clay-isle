// The island: terrain rebuilt from the height grid, baked foliage & lanterns, instanced Meshy props
// with wind sway, colliders and lantern lights.
import * as THREE from 'three';
import { C, CLOCK, TER, GROUND, Colliders, height, pathDist, hash2, vnoise, rng, ss, clamp, lerp } from './core.js';
import { toonify, TILE_FREQ } from './look.js';
import { colorAt } from './ocean.js';

const srgb2lin = (v) => Math.pow(v / 255, 2.2);

export class World {
  constructor(game, data, bins, images, changed) {
    this.g = game;
    this.col = new Colliders(); GROUND.col = this.col;
    this.changed = changed;
    this._tagColliders(data);
    this._terrain(images);
    this._geo(data, bins.geo, images);
    this._scatter(data);
    this._props(data);
    this._rockIndex(data);
    this._newGrass();
    for (const p of data.lanterns) game.atmo.addLantern(p);
  }

  // colliders from the authored data, tagged by the prop they stand on; props that had none get footprints
  _tagColliders(data) {
    const props = data.props;
    // each prop's collider is sized from its own instance (the authored circles were far too small):
    // rocks are domes you can climb onto, cliffs are tall domes, trees are trunks
    const SIZE = { rock: [1.2, 1.55, 2], cliff: [2.35, 9.4, 2], tree: [0.62, 8, 0] };
    const inst = (name, tag) => (props[name] || []).map((m) => ({ x: m[12], y: m[13], z: m[14], s: Math.hypot(m[0], m[1], m[2]), tag, name }));
    const all = [...inst('tree_round', 'tree'), ...inst('tree_autumn', 'tree'), ...inst('rocks', 'rock'), ...inst('cliff', 'cliff')];
    const used = new Set();
    this.rockCols = [];
    this._addProp = (p) => {
      const [kr, kt, sh] = SIZE[p.tag], s = p.name === 'tree_autumn' ? p.s * 0.95 : p.s;
      const c = this.col.add(p.x, p.y, kr * s, p.tag, kt * s, sh, p.z);
      if (p.tag === 'rock') this.rockCols.push(c);
      return c;
    };
    for (const p of all) { this._addProp(p); used.add(p); }
    // authored circles that belong to no prop (fences, walls of the old build): keep as they were
    for (const [x, y, r] of data.colliders) {
      if (all.some((p) => Math.hypot(p.x - x, p.y - y) < 0.9)) continue;
      if (props.bush?.some((m) => Math.hypot(m[12] - x, m[13] - y) < 0.6)) continue;   // bushes are soft: walk through
      this.col.add(x, y, r, null, 3, 0);
    }
    // the wreck: a row of circles along its keel
    for (const m of props.shipwreck || []) {
      const ax = m[0], ay = m[1], L = 9.0, cx = m[12], cy = m[13], n = 7;
      for (let k = 0; k < n; k++) { const t = (k / (n - 1) - 0.5) * L * 0.9; this.col.add(cx + ax * t, cy + ay * t, 1.7, 'ship', 2.6, 1); }
    }
  }

  // more trees, bushes and rocks: a light fill on the old island, full forests on the new land
  _scatter(data) {
    const R = rng(4242), P = data.props, S = C.SITES;
    const grid = new Map(), gk = (i, j) => i * 4099 + j;
    const placed = { push([x, y]) { const k = gk(Math.floor(x / 4), Math.floor(y / 4)); (grid.get(k) || grid.set(k, []).get(k)).push([x, y]); } };
    const near = (x, y, _l, d) => {
      const i0 = Math.floor(x / 4), j0 = Math.floor(y / 4);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const [px, py] of grid.get(gk(i0 + a, j0 + b)) || []) if (Math.hypot(px - x, py - y) < d) return true;
      return false;
    };
    for (const k in P) if (k !== 'shipwreck') for (const m of P[k]) placed.push([m[12], m[13]]);
    const ok = (x, y, minD) => {
      const h = height(x, y);
      if (h < 1.15 || h > 10.5) return null;
      const sl = Math.hypot(height(x + 1, y) - height(x - 1, y), height(x, y + 1) - height(x, y - 1)) / 2;
      if (sl > 0.45) return null;
      if (Math.hypot(x, y) < 26 || pathDist(x, y) < 3.2) return null;
      for (const k in S) if (Math.hypot(S[k].x - x, S[k].y - y) < S[k].r + 7) return null;
      for (const [px, py] of [[-24, 50], [-60, -12], [20, -32], [55, 40]]) if (Math.hypot(px - x, py - y) < 7) return null;
      if (near(x, y, placed, minD)) return null;
      return h;
    };
    const mat = (x, y, z, s, h) => {
      const c = Math.cos(h), sn = Math.sin(h);
      return [c * s, sn * s, 0, 0, -sn * s, c * s, 0, 0, 0, 0, s, 0, x, y, z, 1];
    };
    const add = (name, x, y, h, s, colR, tag) => {
      (P[name] ||= []).push(mat(x, y, h - 0.12, s, R() * Math.PI * 2));
      placed.push([x, y]);
      if (colR) this._addProp({ x, y, z: h - 0.12, s, tag, name });
    };
    let n = 0;
    for (let t = 0; t < 26000 && n < 2600; t++) {
      const a = R() * Math.PI * 2, r = 20 + Math.sqrt(R()) * 160, x = Math.cos(a) * r, y = Math.sin(a) * r;
      const outer = Math.hypot(x, y) > 84 || this._isNewLand(x, y);
      const dens = outer ? 1 : 0.22;
      if (R() > dens) continue;
      const forest = vnoise(x * 0.035, y * 0.035, 61);
      const pick = R();
      if (forest > 0.5 && pick < 0.42) { const h = ok(x, y, 3.4); if (h == null) continue; const s = 0.8 + R() * 0.55; add(forest > 0.66 ? 'tree_autumn' : 'tree_round', x, y, h, s, 0.55 * s, 'tree'); n++; }
      else if (pick < 0.8) { const h = ok(x, y, 1.6); if (h == null) continue; add('bush', x, y, h, 1.1 + R() * 0.8, 0, null); n++; }
      else { const h = ok(x, y, 2.2); if (h == null) continue; const s = 0.8 + R() * 0.9; add('rocks', x, y, h, s, 0.8 * s, 'rock'); n++; }
    }
  }
  _isNewLand(x, y) {
    const n = TER.n, j = Math.round((x - TER.x0) / TER.dx), i = Math.round((y - TER.x0) / TER.dx);
    if (i < 0 || j < 0 || i >= n || j >= n) return true;
    return !!this.changed[i * n + j];
  }

  // rock instances <-> their colliders, so a slash can crumble them
  _rockIndex(data) {
    const inst = this.inst.rocks; this.rocks = [];
    if (!inst) return;
    inst.base.forEach((m, i) => {
      const x = m.elements[12], y = m.elements[13], s = Math.hypot(m.elements[0], m.elements[1], m.elements[2]);
      let col = null, bd = 0.8;
      for (const c of this.rockCols) { const d = Math.hypot(c[0] - x, c[1] - y); if (d < bd) { bd = d; col = c; } }
      this.rocks.push({ i, x, y, z: m.elements[14], s, col, alive: true });
    });
    this._rockGrid = new Map();
    for (const r of this.rocks) { const k = Math.floor(r.x / 8) + ',' + Math.floor(r.y / 8); (this._rockGrid.get(k) || this._rockGrid.set(k, []).get(k)).push(r); }
  }
  rocksNear(x, y, rad) {
    const out = [];
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const r of this._rockGrid?.get((Math.floor(x / 8) + a) + ',' + (Math.floor(y / 8) + b)) || [])
      if (r.alive && Math.hypot(r.x - x, r.y - y) < rad + 0.8 * r.s) out.push(r);
    return out;
  }
  crumble(r) {
    if (!r.alive) return;
    r.alive = false;
    if (r.col) r.col[4] = false;
    const inst = this.inst.rocks, [key, n] = inst.where[r.i], ch = inst.chunkOf[key], zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (const ims of ch.levels) for (const im of ims) { im.setMatrixAt(n, zero); im.instanceMatrix.needsUpdate = true; }
    const g = this.g, p = new THREE.Vector3(r.x, r.y, r.z + 0.6 * r.s);
    g.fx.burst(p, [0.5, 0.48, 0.55], { n: 18, speed: 6, size: 0.24 * r.s, up: 6 });
    g.fx.burst(p, [0.35, 0.32, 0.4], { n: 10, speed: 3.5, size: 0.4 * r.s, up: 3 });
    g.fx.dust(p, 8);
    g.audio.play('crumble', 0.9, 0.9 + Math.random() * 0.3); g.camrig.shake(0.15);
    if (Math.random() < 0.18) g.items?.dropGem(p, 1);
  }

  // short grass tufts for the new land (the old island has its baked meadow)
  _newGrass() {
    const R = rng(99), blades = [], col = [];
    const g0 = new THREE.BufferGeometry();
    for (let b = 0; b < 7; b++) {
      const a = R() * Math.PI * 2, r = R() * 0.25, x = Math.cos(a) * r, y = Math.sin(a) * r, h = 0.35 + R() * 0.35, w = 0.06, lean = (R() - 0.5) * 0.3, o = R() * Math.PI;
      const dx = Math.cos(o) * w, dy = Math.sin(o) * w;
      blades.push(x - dx, y - dy, 0, x + dx, y + dy, 0, x + lean, y + lean * 0.5, h);
      const k = 0.75 + R() * 0.3;
      col.push(0.08 * k, 0.16 * k, 0.03 * k, 0.08 * k, 0.16 * k, 0.03 * k, 0.32 * k, 0.45 * k, 0.1 * k);
    }
    g0.setAttribute('position', new THREE.Float32BufferAttribute(blades, 3));
    g0.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g0.computeVertexNormals();
    const nrm = g0.attributes.normal; for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, 0, 0, 1);
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide });
    toonify(mat, { weave: 0 });
    const tiles = new Map(), T = 24, R2 = rng(7);
    for (let t = 0; t < 60000; t++) {
      const x = (R2() * 2 - 1) * 185, y = (R2() * 2 - 1) * 185;
      if (!this._isNewLand(x, y)) continue;
      const h = height(x, y);
      if (h < 1.05 || h > 11) continue;
      if (Math.hypot(height(x + 0.7, y) - height(x - 0.7, y), height(x, y + 0.7) - height(x, y - 0.7)) > 0.9) continue;
      const k = Math.floor(x / T) + ',' + Math.floor(y / T);
      (tiles.get(k) || tiles.set(k, []).get(k)).push([x, y, h, R2() * 6.28, 0.7 + R2() * 0.7]);
    }
    this.newGrass = [];
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
    for (const list of tiles.values()) {
      const im = new THREE.InstancedMesh(g0, mat, list.length);
      list.forEach(([x, y, h, a, s], i) => { e.set(0, 0, a); q.setFromEuler(e); im.setMatrixAt(i, m4.compose(v.set(x, y, h - 0.03), q, sc.set(s, s, s))); });
      im.computeBoundingSphere(); im.receiveShadow = true; im.castShadow = false;
      this.g.W.add(im);
      const c = im.boundingSphere.center.clone();
      this.newGrass.push({ im, n: list.length, c, r: im.boundingSphere.radius });
    }
  }

  _terrain(images) {
    const n = TER.n, x0 = TER.x0, dx = TER.dx, H = TER.H;
    const pos = new Float32Array(n * n * 3), col = new Float32Array(n * n * 3), uv = new Float32Array(n * n * 2);
    const img = images.terrainCol, ch = this.changed;
    // palette sampled from the painted island, so the new land matches it
    const acc = { sand: [0, 0, 0, 0], grass: [0, 0, 0, 0], rock: [0, 0, 0, 0] };
    for (let k = 0; k < n * n; k += 7) {
      if (ch[k]) continue;
      const h = H[k], kind = h > 0.4 && h < 0.85 ? 'sand' : h > 2 && h < 6 ? 'grass' : h > 8 ? 'rock' : null;
      if (!kind) continue;
      const a = acc[kind]; a[0] += srgb2lin(img[k * 4]); a[1] += srgb2lin(img[k * 4 + 1]); a[2] += srgb2lin(img[k * 4 + 2]); a[3]++;
    }
    const avg = (a) => [a[0] / a[3], a[1] / a[3], a[2] / a[3]];
    const sand = avg(acc.sand), grass = avg(acc.grass), rock = avg(acc.rock);
    this.pal = { sand, grass, grass2: [grass[0] * 1.25, grass[1] * 1.08, grass[2] * 0.7], rock, mud: [0.035, 0.05, 0.06], weed: [0.05, 0.12, 0.05] };
    const c3 = [0, 0, 0];
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const k = i * n + j, x = x0 + j * dx, y = x0 + i * dx;
      pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = H[k];
      if (ch[k] || H[k] < -1.5) {
        const gx = height(x + 0.5, y) - height(x - 0.5, y), gy = height(x, y + 0.5) - height(x, y - 0.5), nz = 1 / Math.hypot(gx, gy, 1);
        colorAt(this.pal, x, y, H[k], nz, c3);
        col[k * 3] = c3[0]; col[k * 3 + 1] = c3[1]; col[k * 3 + 2] = c3[2];
      } else { col[k * 3] = srgb2lin(img[k * 4]); col[k * 3 + 1] = srgb2lin(img[k * 4 + 1]); col[k * 3 + 2] = srgb2lin(img[k * 4 + 2]); }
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
    toonify(m, { weave: 0, fade: false, caustic: 0.9 });
    this.terrainMat = m;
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

  // ---------------------------------------------------------------- digging: the ground really goes down
  digBase(x, y) {
    if (!this.H0) return height(x, y);
    const n = TER.n, fx = (x - TER.x0) / TER.dx, fy = (y - TER.x0) / TER.dx;
    if (fx < 0 || fy < 0 || fx >= n - 1 || fy >= n - 1) return height(x, y);
    const i = fy | 0, j = fx | 0, tx = fx - j, ty = fy - i, H = this.H0, r0 = i * n, r1 = r0 + n;
    const a = H[r0 + j] + (H[r0 + j + 1] - H[r0 + j]) * tx, b = H[r1 + j] + (H[r1 + j + 1] - H[r1 + j]) * tx;
    return a + (b - a) * ty;
  }
  digAt(x, y, R, dz) {
    const n = TER.n, dx = TER.dx, x0 = TER.x0, H = TER.H;
    if (!this.H0) this.H0 = H.slice();
    const tg = this.terrain.children[0].geometry, pos = tg.attributes.position, nrm = tg.attributes.normal, col = tg.attributes.color;
    const jr = Math.ceil(R / dx) + 1, jc = Math.round((x - x0) / dx), ic = Math.round((y - x0) / dx);
    const i0 = Math.max(1, ic - jr), i1 = Math.min(n - 2, ic + jr), j0 = Math.max(1, jc - jr), j1 = Math.min(n - 2, jc + jr);
    const DIRT = [0.16, 0.09, 0.045], RIM = R * 1.45;
    for (let i = i0 - 1; i <= i1 + 1; i++) for (let j = j0 - 1; j <= j1 + 1; j++) {
      const k = i * n + j, d = Math.hypot(x0 + j * dx - x, x0 + i * dx - y);
      if (d < R) { const w = 0.5 + 0.5 * Math.cos(Math.PI * d / R); H[k] -= dz * w; }
      else if (d < RIM && H[k] >= this.H0[k] - 0.01) H[k] += 0.05 * Math.sin(Math.PI * (d - R) / (RIM - R));   // the spoil heap around the lip
      if (d < RIM) {
        pos.setZ(k, H[k]);
        const dug = clamp((this.H0[k] - H[k]) / 0.6, 0, 1) * (d < R ? 1 : 0.5);
        if (dug > 0) col.setXYZ(k, lerp(col.getX(k), DIRT[0], dug * 0.5), lerp(col.getY(k), DIRT[1], dug * 0.5), lerp(col.getZ(k), DIRT[2], dug * 0.5));
      }
    }
    for (let i = i0 - 1; i <= i1 + 1; i++) for (let j = j0 - 1; j <= j1 + 1; j++) {
      const k = i * n + j, gx = (H[k + 1] - H[k - 1]) / (2 * dx), gy = (H[k + n] - H[k - n]) / (2 * dx), L = Math.hypot(gx, gy, 1);
      nrm.setXYZ(k, -gx / L, -gy / L, 1 / L);
    }
    pos.needsUpdate = nrm.needsUpdate = col.needsUpdate = true;
    for (const m of this.terrain.children) { const b = m.geometry.boundingBox; if (b.min.x - 3 < x && b.max.x + 3 > x && b.min.y - 3 < y && b.max.y + 3 > y) { b.min.z = Math.min(b.min.z, height(x, y) - 1); m.geometry.boundingSphere = b.getBoundingSphere(new THREE.Sphere()); } }
    // grass blades in the hole are gone
    const G = this.grassDig;
    if (G) {
      const P = G.P, sc = G.sc, gone = new Set(), lx = x / sc, ly = y / sc, lr = (R * 0.95) / sc;
      for (let v = 0; v < G.nv; v++) { const ax = P[v * 3] - lx, ay = P[v * 3 + 1] - ly; if (ax * ax + ay * ay < lr * lr) gone.add(G.root[v]); }
      if (gone.size) { for (let v = 0; v < G.nv; v++) if (gone.has(G.root[v])) P[v * 3 + 2] = -32000; G.pa.needsUpdate = true; }
    }
    const m4 = new THREE.Matrix4(), z0 = new THREE.Matrix4().makeScale(0, 0, 0), pv = new THREE.Vector3();
    for (const gc of this.newGrass || []) {
      if (gc.c.distanceTo(pv.set(x, y, gc.c.z)) > gc.r + R) continue;
      let ch = false;
      for (let i = 0; i < gc.n; i++) { gc.im.getMatrixAt(i, m4); pv.setFromMatrixPosition(m4); if (Math.hypot(pv.x - x, pv.y - y) < R * 1.05) { gc.im.setMatrixAt(i, z0); ch = true; } }
      if (ch) gc.im.instanceMatrix.needsUpdate = true;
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
        toonify(m, { weave: e.name === 'foliage' ? 0.14 : 0.2, scale: TILE_FREQ * e.pos_scale });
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
    const root = new Int32Array(nv); for (let v = 0; v < nv; v++) root[v] = find(v);
    this.grassDig = { P, sc, nv, root };
    const tiles = new Map();
    for (let t = 0; t < nt; t++) {
      const v = I[t * 3], key = Math.floor(P[v * 3] / CELL) + ',' + Math.floor(P[v * 3 + 1] / CELL);
      let a = tiles.get(key); if (!a) tiles.set(key, a = []);
      a.push(t);
    }
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
    toonify(mat, { weave: 0.14, scale: TILE_FREQ * sc, fade: 2.6, sway: 0.16 });
    const pa = new THREE.BufferAttribute(P, 3), na = new THREE.BufferAttribute(N, 3, true), ca = new THREE.BufferAttribute(col, 3);
    this.grassDig.pa = pa;
    const bend = new Float32Array(nv);
    for (let v = 0; v < nv; v++) { const h = (P[v * 3 + 2] * sc - height(P[v * 3] * sc, P[v * 3 + 1] * sc)) / sc; bend[v] = Math.min(2, Math.max(0, h)) ** 1.5; }
    const ba = new THREE.BufferAttribute(bend, 1);
    this.grass = [];
    for (const tris of tiles.values()) {
      tris.sort((x, y) => tkey[x] - tkey[y] || x - y);
      const idx = new Uint32Array(tris.length * 3);
      const box = new THREE.Box3();
      const v3 = new THREE.Vector3();
      tris.forEach((t, k) => { for (let c = 0; c < 3; c++) { const v = I[t * 3 + c]; idx[k * 3 + c] = v; box.expandByPoint(v3.set(P[v * 3], P[v * 3 + 1], P[v * 3 + 2])); } });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', pa); g.setAttribute('normal', na); g.setAttribute('color', ca); g.setAttribute('bend', ba);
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
    for (const gc of this.newGrass || []) {
      const d = Math.max(0, pos.distanceTo(gc.c) - gc.r);
      const f = d < 25 ? 1 : d < 50 ? 0.4 : d < 80 ? 0.12 : 0;
      gc.im.visible = f > 0 && !this.g.region; gc.im.count = Math.floor(gc.n * f);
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
