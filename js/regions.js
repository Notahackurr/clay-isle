// Pocket regions far from the island: dark, terrain-carved sea caves behind the glowing sea-floor mouths,
// and the dig chasms under the island: layer after layer of giant glowing fungi, crystals and vines,
// each one deeper and darker. Every region keeps a way back up.
import * as THREE from 'three';
import { clamp, lerp, ss, rng, vnoise, fbm, hash2, rand } from './core.js';
import { clayMaterial, fxMesh, ringGeo, tubeGeo } from './fx.js';
import { ownMaterials } from './assets.js';
import { spriteGeometry, glowMaterial, toonify } from './look.js';
import { Foe } from './foes.js';
import { bakedParts } from './rig.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const RAD = Math.PI / 180, TAU = Math.PI * 2;
const HUES = [[0.25, 0.95, 1.0], [0.75, 0.4, 1.0], [0.3, 0.55, 1.0], [0.4, 1.0, 0.6], [1.0, 0.45, 0.85]];

function glowify(obj, col, k) {
  ownMaterials(obj);
  obj.traverse((m) => { if (m.isMesh) { m.material.emissive = new THREE.Color(col[0] * k, col[1] * k, col[2] * k); m.castShadow = false; } });
  return obj;
}
function own(mesh) { mesh.userData.own = true; return mesh; }

class Region {
  constructor(g, kind, ox, oy) {
    this.g = g; this.kind = kind; this.O = V(ox, oy, 0);
    this.root = new THREE.Group(); g.W.add(this.root);
    this.lights = []; this.foes = []; this.chests = []; this.vines = [];
    this.water = false; this.lampPower = 70; this.t = 0;
  }
  ambient() { return [0.05, 0.05, 0.07]; }
  fogColor() { return [0.01, 0.01, 0.015]; }
  fogDensity() { return 0.03; }
  waterZ() { return -1e9; }
  hittables() { return this.foes.filter((f) => f.alive); }
  _chest(x, y, z, kind, id, scale = 1) {
    const A = this.g.assets, opened = this.g.items.isOpened(id);
    const node = A.make('chest', this.root, [x, y, z], rand(0, 360), 0.95 * scale);
    const c = { pos: V(x, y, z), kind, id, opened, node, scale, t: 0 };
    if (opened) node.visible = false;
    else {
      const glow = fxMesh(ringGeo(0.9 * scale, 1.25 * scale, 40), kind === 'weapon' ? [2.6, 1.8, 0.5, 1] : [0.6, 2.0, 2.4, 1], 0.5, this.root);
      glow.position.set(x, y, z + 0.06); c.glow = glow;
      this.lights.push({ pos: V(x, y, z + 1.6), col: kind === 'weapon' ? [1, 0.75, 0.35] : [0.4, 0.9, 1], k: 26, dist: 10 });
    }
    this.chests.push(c);
    return c;
  }
  _nearChest() {
    const p = this.g.player.pos;
    for (const c of this.chests) if (!c.opened && Math.hypot(p.x - c.pos.x, p.y - c.pos.y) < 2.3 * c.scale && Math.abs(p.z - c.pos.z) < 2.6) return c;
    return null;
  }
  prompt() { return this._nearChest() ? 'Open the chest' : null; }
  interact() {
    const c = this._nearChest();
    if (!c) return false;
    c.opened = true; c.openT = 0;
    this.g.items.openChest(c);
    return true;
  }
  _updateChests(dt) {
    for (const c of this.chests) {
      c.t += dt;
      if (c.glow) { const k = 0.6 + 0.4 * Math.sin(c.t * 3); c.glow.material.uniforms.cs.value.set(k, k, k, c.opened ? 0 : 1); }
      if (c.opened && c.node.visible) {
        c.openT += dt;
        const k = c.openT / 0.7;
        c.node.rotation.z += dt * 9; c.node.scale.setScalar(0.95 * c.scale * Math.max(0.01, 1 + 0.4 * Math.sin(k * Math.PI) - k));
        if (k >= 1) { c.node.visible = false; if (c.glow) c.glow.visible = false; }
      }
    }
  }
  _updateFoes(dt) { this.foes = this.foes.filter((f) => f.update(dt)); }
  // camera: true where the camera must not go
  solid() { return false; }
  dispose() {
    for (const f of this.foes) f.remove();
    this.root.traverse((m) => { if (m.userData.own) { m.geometry?.dispose(); } });
    this.root.removeFromParent();
  }
}

// ---------------------------------------------------------------- shared helpers
// a coloured terrain grid: positions from a height array, triangles kept where keep(i) for any corner
function gridMesh(nx, ny, x0, y0, G, H, col, keep, flip, mat) {
  const pos = new Float32Array(nx * ny * 3), cc = new Float32Array(nx * ny * 3), uv = new Float32Array(nx * ny * 2), idx = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i; pos[k * 3] = x0 + i * G; pos[k * 3 + 1] = y0 + j * G; pos[k * 3 + 2] = H[k];
    cc[k * 3] = col[k * 3]; cc[k * 3 + 1] = col[k * 3 + 1]; cc[k * 3 + 2] = col[k * 3 + 2];
    uv[k * 2] = (x0 + i * G) / 5; uv[k * 2 + 1] = (y0 + j * G) / 5 + H[k] * 0.12;
  }
  for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
    if (keep && !(keep(a) || keep(b) || keep(c) || keep(d))) continue;
    if (flip) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(cc, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  const m = own(new THREE.Mesh(g, mat)); m.receiveShadow = true; m.castShadow = false; m.frustumCulled = false;
  return m;
}
// terrain: vertex colours over the island's clay albedo and thumbprint normal map, no cloth weave
function vcMat(g, ns = 0.9) {
  const t = g.world.terrainMat;
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, map: t.map, normalMap: t.normalMap, roughness: 0.92, metalness: 0 });
  m.normalScale.set(ns, ns);
  return toonify(m, { weave: 0 });
}
// soft additive glow sprites, one mesh per hue
function glowCloud(root, pts, sizes, tint, wander = 0) {
  if (!pts.length) return null;
  const m = own(new THREE.Mesh(spriteGeometry(pts, sizes.map((s, i) => [hash2(i, 7, 3), s])), glowMaterial(wander)));
  m.frustumCulled = false; m.renderOrder = 20; m.material.uniforms.tint.value.set(...tint); root.add(m);
  return m;
}
// a flat-topped shelf: lumpy cone under a flat top (z = 0 is the walking surface)
function shelfGeo(r, thick, lump, seed, dome = 0) {
  const g = new THREE.CylinderGeometry(r, r * 0.28, thick, 40, 5, false).rotateX(Math.PI / 2).translate(0, 0, -thick / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(y, x), rr = Math.hypot(x, y) / r;
    const top = z > -0.02;
    const n = 1 + lump * (vnoise(Math.cos(a) * 2.2 + seed, Math.sin(a) * 2.2, 5) - 0.5) * 2 * (top ? 0.5 : 1);
    p.setXYZ(i, x * n, y * n, top ? dome * (1 - rr * rr) + 0.05 * Math.sin(rr * 18) * rr : z * (1 + 0.25 * (vnoise(x * 0.6, y * 0.6, seed) - 0.5)));
  }
  g.computeVertexNormals();
  return g;
}

// rock palettes: each chasm layer and sea cave draws one, so no two descents look alike
const STYLES = [
  { rock: [0.19, 0.16, 0.24], alt: [0.36, 0.31, 0.43], moss: [0.1, 0.36, 0.32], columns: 1, strata: 0.6, terrace: 0.8 },   // violet basalt, columnar
  { rock: [0.34, 0.22, 0.15], alt: [0.56, 0.4, 0.25], moss: [0.32, 0.34, 0.12], columns: 0, strata: 1.7, terrace: 0.45 },  // ochre sandstone, layered
  { rock: [0.15, 0.19, 0.26], alt: [0.3, 0.38, 0.47], moss: [0.12, 0.32, 0.42], columns: 0.3, strata: 1, terrace: 0.2 },   // blue slate
  { rock: [0.13, 0.21, 0.17], alt: [0.28, 0.41, 0.31], moss: [0.36, 0.18, 0.46], columns: 0.5, strata: 0.8, terrace: 0 },  // serpentine
  { rock: [0.29, 0.13, 0.12], alt: [0.5, 0.27, 0.2], moss: [0.18, 0.36, 0.36], columns: 0, strata: 1.2, terrace: 0.65 },   // rust iron
];
const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// the Meshy fungus with its own stem stretched down to the ground, however high the cap stands:
// the base flare is kept, the shaft is drawn out, thickened toward the root and given a slight lean
let FUNGUS = null;
const STEM_TOP = 0.46, STEM_BASE = 0.1;   // the model's stem spans z 0..0.46 of its unit height
function tallFungus(A, parent, x, y, zTop, s, zFloor, rot, lean, leanDir) {
  if (!FUNGUS || FUNGUS.A !== A) FUNGUS = { A, parts: bakedParts(A.raw('fungus')) };
  const g = new THREE.Group(); g.position.set(x, y, zTop - s); g.rotation.z = rot; g.scale.setScalar(s); parent.add(g);
  const zb = Math.min(0, (zFloor - (zTop - s)) / s), len = STEM_TOP - zb, fl = 0.75 * ss(0.6, 4, len);
  const lx = Math.cos(leanDir - rot) * lean * len, ly = Math.sin(leanDir - rot) * lean * len;
  for (const p of FUNGUS.parts) {
    const geo = p.geo.clone(), pos = geo.attributes.position;
    if (zb < -0.01) for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i); if (z >= STEM_TOP) continue;
      const t = z < STEM_BASE ? 0 : (z - STEM_BASE) / (STEM_TOP - STEM_BASE);
      const nz = z < STEM_BASE ? zb + z : lerp(zb + STEM_BASE, STEM_TOP, t), u = (nz - zb) / len;
      const f = 1 + fl * (1 - t) * (1 - t), sw = Math.sin(u * Math.PI) * (1 - u * 0.3);
      pos.setXYZ(i, pos.getX(i) * f + lx * sw, pos.getY(i) * f + ly * sw, nz);
    }
    geo.computeBoundingSphere();
    const m = own(new THREE.Mesh(geo, p.mat)); m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; g.add(m);
  }
  return g;
}

// ======================================================================= sea cave (water filled)
// A maze graph carved as winding, rising and falling rock tunnels: a floor and a ceiling heightfield
// that pinch together into walls, so every passage is shaped by the terrain, not by boxes.
export class Maze extends Region {
  constructor(g, cave) {
    super(g, 'maze', 30000, 0);
    const R = rng(cave.seed || 7);
    this.cave = cave; this.water = true; this.lampPower = 95;
    this.style = STYLES[Math.floor(hash2(cave.seed || 7, 3, 77) * STYLES.length)];
    const N = this.N = 6 + Math.floor(R() * 3), CELL = this.CELL = 15;
    const open = new Uint8Array(N * N), seen = new Uint8Array(N * N);
    const DIRS = [[1, 0, 1, 4], [0, 1, 2, 8], [-1, 0, 4, 1], [0, -1, 8, 2]];
    const stack = [0]; seen[0] = 1;
    while (stack.length) {
      const c = stack[stack.length - 1], ci = c % N, cj = (c / N) | 0;
      const opts = DIRS.filter(([dx, dy]) => { const i = ci + dx, j = cj + dy; return i >= 0 && j >= 0 && i < N && j < N && !seen[j * N + i]; });
      if (!opts.length) { stack.pop(); continue; }
      const [dx, dy, a, b] = opts[Math.floor(R() * opts.length)], n = (cj + dy) * N + ci + dx;
      open[c] |= a; open[n] |= b; seen[n] = 1; stack.push(n);
    }
    for (let k = 0; k < Math.floor(N * 0.7); k++) { const i = Math.floor(R() * (N - 1)), j = Math.floor(R() * N), c = j * N + i; open[c] |= 1; open[c + 1] |= 4; }
    this.open = open;
    const dist = new Int32Array(N * N).fill(-1), q = [0]; dist[0] = 0;
    while (q.length) {
      const c = q.shift(), ci = c % N, cj = (c / N) | 0;
      for (const [dx, dy, a] of DIRS) if (open[c] & a) { const n = (cj + dy) * N + ci + dx; if (dist[n] < 0) { dist[n] = dist[c] + 1; q.push(n); } }
    }
    let end = 0; for (let c = 0; c < N * N; c++) if (dist[c] > dist[end]) end = c;
    this.end = end; this.dist = dist;
    // chambers: jittered, at different depths
    const O = this.O, ns = (cave.seed || 7) % 911;
    this.nodes = [];
    for (let c = 0; c < N * N; c++) {
      const i = c % N, j = (c / N) | 0;
      const x = O.x + (i + 0.5) * CELL + (R() - 0.5) * CELL * 0.42, y = O.y + (j + 0.5) * CELL + (R() - 0.5) * CELL * 0.42;
      const z = c === 0 ? 0 : (vnoise(i * 0.55 + 3, j * 0.55, ns) - 0.5) * 22 + (R() - 0.5) * 4;
      const r = c === end ? 8 : c === 0 ? 5.5 : 3.8 + R() * 2.8;
      this.nodes.push({ x, y, z, r });
    }
    this.cellCenter = (c) => { const n = this.nodes[c]; return V(n.x, n.y, n.z); };
    // tunnels: curved, pinching and bulging capsules between connected chambers
    const segs = this.segs = [];
    const P = (x, y, z, r) => ({ x, y, z, r });
    for (let c = 0; c < N * N; c++) for (const [dx, dy, a] of DIRS.slice(0, 2)) {
      if (!(open[c] & a)) continue;
      const n = c + dx + dy * N, A = this.nodes[c], B = this.nodes[n];
      const L = Math.hypot(B.x - A.x, B.y - A.y), px = -(B.y - A.y) / L, py = (B.x - A.x) / L, off = (R() - 0.5) * CELL * 0.6;
      const cx = (A.x + B.x) / 2 + px * off, cy = (A.y + B.y) / 2 + py * off, cz = (A.z + B.z) / 2 + (R() - 0.5) * 5;
      const rm = 2.5 + R() * 1.3, M = Math.max(4, Math.ceil(L / 1.6)), ph = R() * 9;
      let prev = null;
      for (let k = 0; k <= M; k++) {
        const t = k / M, u = 1 - t;
        const x = u * u * A.x + 2 * u * t * cx + t * t * B.x, y = u * u * A.y + 2 * u * t * cy + t * t * B.y, z = u * u * A.z + 2 * u * t * cz + t * t * B.z;
        let r = t < 0.5 ? lerp(A.r * 0.8, rm, ss(0, 0.4, t)) : lerp(rm, B.r * 0.8, ss(0.6, 1, t));
        r *= 1 + 0.22 * Math.sin(t * 7 + ph) * ss(0, 0.25, Math.min(t, 1 - t));
        const pt = P(x, y, z, r);
        if (prev) segs.push([prev, pt]);
        prev = pt;
      }
    }
    for (const n of this.nodes) segs.push([P(n.x - 0.8, n.y, n.z - 0.3, n.r), P(n.x + 0.8, n.y + 0.4, n.z + 0.3, n.r * 0.95)]);
    this._field();
    this._build(R);
  }
  // sample the tunnels into floor / ceiling / clearance grids
  _field() {
    const segs = this.segs, G = this.G = 0.75;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const [a] of segs) { x0 = Math.min(x0, a.x - a.r - 4); y0 = Math.min(y0, a.y - a.r - 4); x1 = Math.max(x1, a.x + a.r + 4); y1 = Math.max(y1, a.y + a.r + 4); }
    const nx = this.nx = Math.ceil((x1 - x0) / G) + 1, ny = this.ny = Math.ceil((y1 - y0) / G) + 1;
    this.x0 = x0; this.y0 = y0;
    const HB = 8, hash = new Map();
    segs.forEach((s, si) => {
      const [a, b] = s, rr = Math.max(a.r, b.r) * 1.3 + 1;
      for (let i = Math.floor((Math.min(a.x, b.x) - rr) / HB); i <= Math.floor((Math.max(a.x, b.x) + rr) / HB); i++)
        for (let j = Math.floor((Math.min(a.y, b.y) - rr) / HB); j <= Math.floor((Math.max(a.y, b.y) + rr) / HB); j++) {
          const k = i * 100003 + j; (hash.get(k) || hash.set(k, []).get(k)).push(si);
        }
    });
    const F = this.F = new Float32Array(nx * ny), Cc = this.Cc = new Float32Array(nx * ny), S = this.S = new Float32Array(nx * ny);
    const ns = this.cave.seed % 577;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const x = x0 + i * G, y = y0 + j * G, k = j * nx + i;
      const wob = 1 + 0.24 * (vnoise(x * 0.17, y * 0.17, ns) - 0.5) * 2 + 0.09 * (vnoise(x * 0.6, y * 0.6, ns + 1) - 0.5) * 2;
      let bestQ = 1e9, bz = 0, bs = -1e9, fl = 1e9, cl = -1e9;
      for (const si of hash.get(Math.floor(x / HB) * 100003 + Math.floor(y / HB)) || []) {
        const [a, b] = segs[si], dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy || 1e-6;
        const t = clamp(((x - a.x) * dx + (y - a.y) * dy) / L2, 0, 1);
        const d = Math.hypot(x - a.x - dx * t, y - a.y - dy * t), r = (a.r + (b.r - a.r) * t) * wob, zc = a.z + (b.z - a.z) * t;
        const qq = d / r;
        if (qq < bestQ) { bestQ = qq; bz = zc; bs = r - d; }
        if (d < r) { const h = Math.sqrt(r * r - d * d), e = ss(0, 1.4, r - d); fl = Math.min(fl, zc - h * 0.68 + (0.9 * (vnoise(x * 0.3, y * 0.3, ns + 2) - 0.5) + 0.7 * Math.pow(vnoise(x * 0.9, y * 0.9, ns + 6), 4)) * e + 0.2 * Math.sin(x * 0.85 + y * 0.4 + 4 * vnoise(x * 0.08, y * 0.08, ns + 8)) * ss(1.6, 3.2, r - d)); cl = Math.max(cl, zc + h * 0.95 + (0.8 * (vnoise(x * 0.4, y * 0.4, ns + 7) - 0.5) - 1.6 * Math.pow(vnoise(x * 0.85, y * 0.85, ns + 3), 3)) * e); }
      }
      S[k] = bs;
      if (fl < cl) { F[k] = fl; Cc[k] = cl; } else { F[k] = Cc[k] = NaN; if (bs > 0) S[k] = -0.01; }
    }
    // solid rock takes the mid-height of the nearest open tunnel, so floor and ceiling seal into one wall
    const q = [];
    for (let k = 0; k < nx * ny; k++) if (!Number.isNaN(F[k])) q.push(k);
    for (let h = 0; h < q.length; h++) {
      const k = q[h], i = k % nx, mid = (F[k] + Cc[k]) / 2;
      for (const n of [i > 0 ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, k - nx, k + nx]) {
        if (n < 0 || n >= nx * ny || !Number.isNaN(F[n])) continue;
        F[n] = Cc[n] = mid; q.push(n);
      }
    }
  }
  _at(A, x, y) {
    const fx = (x - this.x0) / this.G, fy = (y - this.y0) / this.G;
    const i = clamp(Math.floor(fx), 0, this.nx - 2), j = clamp(Math.floor(fy), 0, this.ny - 2), u = clamp(fx - i, 0, 1), v = clamp(fy - j, 0, 1), k = j * this.nx + i;
    return (A[k] * (1 - u) + A[k + 1] * u) * (1 - v) + (A[k + this.nx] * (1 - u) + A[k + this.nx + 1] * u) * v;
  }
  _build(R) {
    const g = this.g, A = g.assets, root = this.root, nx = this.nx, ny = this.ny, G = this.G, F = this.F, Cc = this.Cc, S = this.S;
    const n = nx * ny, cf = new Float32Array(n * 3), ccol = new Float32Array(n * 3), ns = this.cave.seed % 577;
    for (let k = 0; k < n; k++) {
      const x = this.x0 + (k % nx) * G, y = this.y0 + Math.floor(k / nx) * G, s = S[k];
      const v = vnoise(x * 0.25, y * 0.25, ns + 4), wall = 1 - ss(0.2, 2.2, s), strata = 0.5 + 0.5 * Math.sin(F[k] * 2.1 + v * 3);
      const st = this.style, sand = ss(0.35, 0.6, vnoise(x * 0.07, y * 0.07, ns + 9)), grain = hash2(k, 5, ns) * 0.06;
      const rockC = mix3(st.rock, st.alt, strata * 0.6 + v * 0.4).map((c) => c * 0.55);
      const sandC = [0.27 + 0.06 * v + grain, 0.25 + 0.05 * v + grain, 0.21 + 0.04 * v + grain];
      let c = mix3(mix3(rockC, sandC, sand * (1 - wall)), rockC.map((q) => q * 0.7), wall);
      // encrusting sponge and coral in patches on the walls
      const crust = ss(0.66, 0.74, vnoise(x * 0.21 + 3, y * 0.21, ns + 10)) * ss(0.1, 0.9, wall), hue = vnoise(x * 0.05, y * 0.05, ns + 11);
      c = mix3(c, hue < 0.4 ? [0.55, 0.2, 0.12] : hue < 0.7 ? [0.42, 0.16, 0.4] : [0.6, 0.42, 0.14], crust * 0.75);
      cf[k * 3] = c[0]; cf[k * 3 + 1] = c[1]; cf[k * 3 + 2] = c[2];
      const cv = vnoise(x * 0.4, y * 0.4, ns + 5), streak = ss(0.78, 0.84, vnoise(x * 0.6, y * 0.12, ns + 12));
      const cc = mix3(st.rock.map((q) => q * 0.42), [0.42, 0.44, 0.46], streak * 0.6);
      ccol[k * 3] = cc[0] + 0.03 * cv; ccol[k * 3 + 1] = cc[1] + 0.03 * cv; ccol[k * 3 + 2] = cc[2] + 0.04 * cv;
    }
    const keep = (k) => S[k] > -1.4;
    root.add(gridMesh(nx, ny, this.x0, this.y0, G, F, cf, keep, false, vcMat(g)));
    root.add(gridMesh(nx, ny, this.x0, this.y0, G, Cc, ccol, keep, true, vcMat(g, 0.45)));
    // pick random open points of a given clearance band
    const pick = (smin, smax, tries = 40) => { for (let t = 0; t < tries; t++) { const k = Math.floor(R() * n); if (S[k] > smin && S[k] < smax) return { x: this.x0 + (k % nx) * G, y: this.y0 + Math.floor(k / nx) * G, k }; } return null; };
    // kelp, rock teeth and hanging spires
    for (let t = 0; t < this.N * this.N * 2.2; t++) {
      const p = pick(1.2, 99); if (!p) continue;
      const roll = R();
      if (roll < 0.4) A.make('kelp', root, [p.x, p.y, F[p.k] - 0.1], rand(0, 360), 1.4 + R() * 1.8);
      else if (roll < 0.7) { const s = A.make('stalag', root, [p.x, p.y, Cc[p.k] + 0.3], rand(0, 360), 0.8 + R() * 1.6); s.rotation.x = Math.PI; }
      else if (roll < 0.85) { const q = pick(0.3, 1.4); if (q) A.make('stalag', root, [q.x, q.y, F[q.k] - 0.3], rand(0, 360), 0.9 + R() * 1.8); }
      else { const q = pick(0.6, 2.2); if (q) A.make('rocks', root, [q.x, q.y, F[q.k] - 0.35], rand(0, 360), 0.5 + R() * 0.9); }
    }
    // bioluminescent lichen on the walls and ceiling: the only light besides the lamp and a few crystals
    const glow = [[], [], []], gs = [[], [], []];
    for (let t = 0; t < 2600; t++) {
      const k = Math.floor(R() * n), s = S[k]; if (s < 0.05 || s > 1.6) continue;
      const x = this.x0 + (k % nx) * G + (R() - 0.5) * G, y = this.y0 + Math.floor(k / nx) * G + (R() - 0.5) * G;
      const z = lerp(F[k], Cc[k], 0.35 + R() * 0.65) , h = R() < 0.62 ? 0 : R() < 0.75 ? 1 : 2;
      glow[h].push([x, y, z]); gs[h].push(0.05 + R() * (h === 2 ? 0.2 : 0.11));
    }
    glowCloud(root, glow[0], gs[0], [0.25, 1.4, 1.5, 0.9]);
    glowCloud(root, glow[1], gs[1], [0.6, 0.35, 1.6, 0.9]);
    glowCloud(root, glow[2], gs[2], [1.2, 0.35, 0.8, 0.8]);
    // crystal clusters in some chambers
    this.nodes.forEach((nd, c) => {
      if (c === 0 || R() > 0.32) return;
      const col = HUES[Math.floor(R() * HUES.length)], a = R() * TAU, d = nd.r * 0.5;
      const x = nd.x + Math.cos(a) * d, y = nd.y + Math.sin(a) * d, z = this._at(F, x, y);
      glowify(A.make('crystal', root, [x, y, z - 0.1], rand(0, 360), 1 + R() * 0.8), col, 1.5);
      this.lights.push({ pos: V(x, y, z + 1.4), col, k: 22, dist: 12 });
    });
    // the way out, the prize, the dead-end caches
    const n0 = this.nodes[0], z0 = this._at(F, n0.x, n0.y);
    this.exit = V(n0.x, n0.y, z0);
    this.portal = fxMesh(ringGeo(0, 1.8, 40), [0.25, 1.4, 1.8, 0.8], 0.8, root); this.portal.position.set(n0.x, n0.y, z0 + 0.12);
    this.portalRing = fxMesh(ringGeo(1.6, 2.1, 48), [0.5, 2.6, 2.8, 1], 0.5, root); this.portalRing.position.set(n0.x, n0.y, z0 + 0.15);
    this.lights.push({ pos: V(n0.x, n0.y, z0 + 2.2), col: [0.3, 0.9, 1], k: 26, dist: 12 });
    const e = this.nodes[this.end];
    this._chest(e.x, e.y, this._at(F, e.x, e.y), 'weapon', `maze:${this.cave.seed}:end`, 1.5);
    for (let c = 1; c < this.N * this.N; c++) {
      if (c === this.end) continue;
      const bits = this.open[c]; let k = 0; for (let b = 1; b < 16; b <<= 1) if (bits & b) k++;
      if (k === 1 && R() < 0.5) { const nd = this.nodes[c]; this._chest(nd.x, nd.y, this._at(F, nd.x, nd.y), 'gems', `maze:${this.cave.seed}:${c}`); }
    }
    const far = [];
    for (let c = 0; c < this.N * this.N; c++) if (this.dist[c] > 4) far.push(c);
    for (let k = 0; k < Math.min(far.length, 2 + Math.floor(this.N / 3)); k++) {
      const nd = this.nodes[far[Math.floor(R() * far.length)]];
      this.foes.push(new Foe(g, 'eel', nd.x, nd.y, nd.z, 'region'));
    }
  }
  spawn() { const n = this.nodes[0]; return { x: n.x, y: n.y, z: this.exit.z + 1.2, h: 0 }; }
  ambient() { return [0.018, 0.04, 0.05]; }
  fogColor() { return [0.003, 0.016, 0.022]; }
  fogDensity() { return 0.075; }
  waterZ() { return 1e4; }
  ground(x, y) { return this._at(this.F, x, y); }
  ceil(x, y) { return this._at(this.Cc, x, y); }
  clear(x, y) { return this._at(this.S, x, y); }
  push(x, y, z, rad) {
    const G = this.G, want = rad + 0.15;
    for (let it = 0; it < 3; it++) {
      const s = this.clear(x, y);
      if (s >= want) break;
      let gx = this.clear(x + G, y) - this.clear(x - G, y), gy = this.clear(x, y + G) - this.clear(x, y - G);
      const L = Math.hypot(gx, gy); if (L < 1e-5) break;
      gx /= L; gy /= L; x += gx * (want - s); y += gy * (want - s);
    }
    return [x, y];
  }
  solid(x, y, z) { return this.clear(x, y) < 0.1 || z < this.ground(x, y) + 0.1 || z > this.ceil(x, y) - 0.1; }
  nearExit() { const p = this.g.player.pos; return Math.hypot(p.x - this.exit.x, p.y - this.exit.y) < 2.8 && Math.abs(p.z - this.exit.z) < 3.5; }
  prompt() { return super.prompt() || (this.nearExit() ? 'Swim out of the cave' : null); }
  interact() { if (super.interact()) return true; if (this.nearExit()) { this.g.leaveRegion(); return true; } return false; }
  update(dt) {
    this.t += dt;
    this._updateChests(dt); this._updateFoes(dt);
    this.portalRing.rotation.z = this.t * 0.8;
    const k = 0.7 + 0.3 * Math.sin(this.t * 2.5); this.portal.material.uniforms.cs.value.set(k, k, k, 1);
    if (Math.random() < dt * 5) { const p = this.g.player.pos; this.g.fx.sparkle(V(p.x + rand(-5, 5), p.y + rand(-5, 5), p.z + rand(-1, 2)), [0.5, 0.85, 0.95], { n: 1, speed: 0.3, size: 0.06, grav: -1, life: [2, 3] }); }
  }
  objective() {
    const left = this.chests.filter((c) => !c.opened && c.kind === 'weapon').length;
    return left ? 'Sea cave: find the treasure in the deepest chamber' : 'Sea cave: the treasure is yours. Swim back to the portal';
  }
}

// ======================================================================= dig chasm (one layer)
// A vast bell-shaped cavern: buttressed, banded rock walls flaring out to a broken scree floor 120 m down.
// The way down is a chain of giant glowing fungi: shelf brackets clinging to the wall, then towering caps
// spiralling in toward the floor. Long drops hurt; vines hang between every step of the chain.
export class Chasm extends Region {
  constructor(g, layer, seed) {
    super(g, 'chasm', 60000, 0);
    this.layer = layer; this.seed = seed;
    const R = this.R = rng(seed * 31 + layer * 977);
    this.TOP = 120; this.CEIL = 128; this.lampPower = 90;
    this.rTop = 44 + R() * 10; this.rBot = this.rTop * (1.35 + R() * 0.2);
    this.ns = (seed + layer * 13) % 997;
    this.style = STYLES[Math.floor(hash2(seed % 100003, layer, 41) * STYLES.length)];
    this.plats = []; this.stems = [];
    this._layout(R); this._build(R);
    // a soft violet glow from the chasm's heart, so the walls' buttresses and banding read in the dark
    const fk = Math.pow(0.85, layer - 1);
    this.fill = { pos: V(this.O.x, this.O.y, this.TOP * 0.62), col: [0.55, 0.42, 0.85], k: 0.36 * fk + 0.06, flat: true };
  }
  RwA(a, z) {
    const k = ss(-10, this.TOP, z), base = lerp(this.rBot, this.rTop, Math.pow(k, 0.7));
    const c = Math.cos(a), s = Math.sin(a), n = this.ns;
    return base + 13 * (vnoise(c * 1.3 + 5, s * 1.3 + 5 + z * 0.012, n) - 0.5) + 7 * (vnoise(c * 4 + 9 + z * 0.018, s * 4 + 9, n + 1) - 0.5)
      + 2.4 * (vnoise(c * 13 + z * 0.07, s * 13, n + 2) - 0.5) + 1.3 * this.style.strata * Math.sin(z * 0.42 + 5 * vnoise(c * 2, s * 2, n + 3))
      + this.style.columns * 1.1 * Math.abs(Math.sin(a * 18 + 1.2 * vnoise(c * 3, s * 3 + z * 0.03, n + 7)))
      - 2.2 * this.style.strata * ss(0.55, 0.7, (z / 11 + vnoise(c * 1.7, s * 1.7, n + 8) * 2) % 1);
  }
  Rw(x, y, z = 60) { return this.RwA(Math.atan2(y - this.O.y, x - this.O.x), z); }
  floorZ(x, y) {
    const dx = x - this.O.x, dy = y - this.O.y, n = this.ns, t = Math.hypot(dx, dy) / this.RwA(Math.atan2(dy, dx), 0);
    const ridge = Math.pow(1 - Math.abs(2 * vnoise(dx * 0.035, dy * 0.035, n + 4) - 1), 3);
    const mounds = 14 * fbm(dx * 0.016, dy * 0.016, 4, n) - 7, bumps = 2.6 * Math.pow(vnoise(dx * 0.11, dy * 0.11, n + 5), 2) - 0.8;
    const zone = vnoise(dx * 0.011 + 7, dy * 0.011, n + 6);
    let h = mounds + 8 * ridge + bumps;
    // stepped terraces in one zone, sinkholes in another, spiky boulder ground in between
    const tw = this.style.terrace * ss(0.5, 0.66, zone);
    if (tw > 0) { const q = h / 2.6, f = q - Math.floor(q); h = lerp(h, (Math.floor(q) + ss(0.7, 0.95, f)) * 2.6, tw); }
    h -= 8 * Math.pow(ss(0.6, 0.82, vnoise(dx * 0.05, dy * 0.05, n + 9)), 1.5) * (1 - ss(0.32, 0.46, zone));
    h += 3 * Math.pow(ss(0.7, 0.95, vnoise(dx * 0.22, dy * 0.22, n + 10)), 2) * ss(0.38, 0.5, zone) * (1 - ss(0.55, 0.66, zone));
    return h + 22 * Math.pow(ss(0.6, 1.02, t), 1.7);
  }
  _clash(p, skip) {
    for (const q of this.plats) {
      if (q === skip) continue;
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d < q.r + p.r + 0.6 && Math.abs(q.z - p.z) < 4.2) return true;
    }
    return false;
  }
  _layout(R) {
    const O = this.O, TOP = this.TOP, hue = () => HUES[Math.floor(R() * HUES.length)];
    const a0 = R() * TAU, zl = TOP - 5;
    const rl = this.RwA(a0, zl) - 4.5;
    const ledge = this.ledge = { x: O.x + Math.cos(a0) * rl, y: O.y + Math.sin(a0) * rl, z: zl, r: 6, kind: 'ledge', thick: 5 };
    this.plats.push(ledge);
    const chain = [ledge], dir = R() < 0.5 ? 1 : -1;
    let cur = ledge, guard = 0;
    // shelf fungi down the wall
    while (cur.z > TOP * 0.46 && guard++ < 60) {
      const r2 = 3.6 + R() * 2.6, z = cur.z - (3.2 + R() * 2.3), d = cur.r + r2 - (0.9 + R() * 1.1);
      let ca = Math.atan2(cur.y - O.y, cur.x - O.x), step = d / Math.max(12, Math.hypot(cur.x - O.x, cur.y - O.y)), p = null;
      for (let it = 0; it < 4; it++) {
        const na = ca + dir * step, rc = this.RwA(na, z) - r2 * 0.25;
        p = { x: O.x + Math.cos(na) * rc, y: O.y + Math.sin(na) * rc, z, r: r2, kind: 'bracket', hue: hue(), thick: r2 * 0.4 };
        const got = Math.hypot(p.x - cur.x, p.y - cur.y); step *= d / Math.max(0.5, got);
      }
      this.plats.push(p); chain.push(p); this.vines.push(this._vine(cur, p)); cur = p;
    }
    // towering caps spiralling in and down to the floor
    guard = 0;
    while (guard++ < 80) {
      const r2 = 4.4 + R() * 3.8, ov = 0.9 + R() * 1.3, d = cur.r + r2 - ov;
      let p = null;
      for (let tries = 0; tries < 8; tries++) {
        const rx = cur.x - O.x, ry = cur.y - O.y, rr = Math.hypot(rx, ry) || 1;
        let tx = -ry / rr * dir, ty = rx / rr * dir;
        const want = this.RwA(Math.atan2(ry, rx), cur.z) * (0.42 + 0.14 * Math.sin(chain.length * 0.8)), pull = clamp((want - rr) / 12, -0.85, 0.85);
        tx += rx / rr * pull; ty += ry / rr * pull;
        const jit = (R() - 0.5) * (0.7 + tries * 0.25), c = Math.cos(jit), s = Math.sin(jit), L = Math.hypot(tx, ty);
        const ux = (tx * c - ty * s) / L, uy = (tx * s + ty * c) / L;
        p = { x: cur.x + ux * d, y: cur.y + uy * d, z: cur.z - (3 + R() * 2.5), r: r2, kind: 'fungus', hue: hue(), thick: 1.4 };
        if (!this._clash(p, cur)) break;
      }
      if (p.z - this.floorZ(p.x, p.y) < 4.5) break;
      this.plats.push(p); chain.push(p); this.vines.push(this._vine(cur, p)); cur = p;
    }
    // the last cap: a vine reaches the floor
    { const a = Math.atan2(O.y - cur.y, O.x - cur.x), vx = cur.x + Math.cos(a) * (cur.r + 0.15), vy = cur.y + Math.sin(a) * (cur.r + 0.15);
      this.vines.push({ x: vx, y: vy, z0: this.floorZ(vx, vy), z1: cur.z, top: cur, away: a }); }
    this.chain = chain;
    // side caps with crystal caches, a jump off the path
    for (let k = 0; k < 3 + (this.layer > 2 ? 1 : 0); k++) {
      const base = chain[2 + Math.floor(R() * Math.max(1, chain.length - 3))];
      if (!base) break;
      for (let tries = 0; tries < 10; tries++) {
        const a = R() * TAU, r2 = 2.4 + R() * 1.2, dd = base.r + r2 + 1.2 + R() * 1.2;
        const p = { x: base.x + Math.cos(a) * dd, y: base.y + Math.sin(a) * dd, z: base.z - 0.4 - R() * 1.2, r: r2, kind: 'fungus', hue: hue(), thick: 1, chest: true };
        if (Math.hypot(p.x - O.x, p.y - O.y) > this.RwA(a, p.z) - r2 - 1.5 || this._clash(p, base)) continue;
        this.plats.push(p); this.vines.push(this._vine(base, p)); break;
      }
    }
    // wild fungi off the path: more glow in the dark, and risky shortcuts for the brave
    for (let k = 0; k < 16; k++) {
      const wall = k < 9, a = R() * TAU;
      let p;
      if (wall) { const r2 = 2.4 + R() * 3, z = 12 + R() * (TOP - 30), rc = this.RwA(a, z) - r2 * 0.25; p = { x: O.x + Math.cos(a) * rc, y: O.y + Math.sin(a) * rc, z, r: r2, kind: 'bracket', hue: hue(), thick: r2 * 0.4, wild: true }; }
      else { const rr = Math.sqrt(R()) * this.rBot * 0.7, x = O.x + Math.cos(a) * rr, y = O.y + Math.sin(a) * rr; p = { x, y, z: this.floorZ(x, y) + 9 + R() * 40, r: 3.5 + R() * 4.5, kind: 'fungus', hue: hue(), thick: 1.4, wild: true }; }
      if (this.plats.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < q.r + p.r + 2 && Math.abs(q.z - p.z) < 9)) continue;
      this.plats.push(p);
    }
  }
  _vine(up, low) {
    const a = Math.atan2(low.y - up.y, low.x - up.x), x = up.x + Math.cos(a) * (up.r - 0.3), y = up.y + Math.sin(a) * (up.r - 0.3);
    return { x, y, z0: low.z, z1: up.z, top: up, away: a };
  }
  _build(R) {
    const g = this.g, A = g.assets, O = this.O, root = this.root, TOP = this.TOP, ns = this.ns;
    // walls: banded basalt with buttresses
    const SEG = 168, ROWS = 80, z0 = -8, z1 = this.CEIL + 2, pos = [], col = [], idx = [], uvs = [];
    for (let r = 0; r <= ROWS; r++) for (let s = 0; s <= SEG; s++) {
      const a = s / SEG * TAU, z = z0 + (z1 - z0) * r / ROWS, rad = this.RwA(a, z) + 0.4;
      pos.push(O.x + Math.cos(a) * rad, O.y + Math.sin(a) * rad, z); uvs.push(s / SEG * TAU * 62 / 5, z / 5);
      const v = vnoise(Math.cos(a) * 6 + 3, Math.sin(a) * 6 + z * 0.05, ns + 5), band = 0.5 + 0.5 * Math.sin(z * 0.55 + v * 4);
      const vein = ss(0.8, 0.86, vnoise(Math.cos(a) * 20 + z * 0.1, Math.sin(a) * 20, ns + 6)), h = HUES[(s * 7 + r * 3) % HUES.length];
      const st = this.style, wet = ss(0.6, 0.8, vnoise(Math.cos(a) * 9, Math.sin(a) * 9 + z * 0.02, ns + 13)), moss = ss(0.7, 0.8, vnoise(Math.cos(a) * 4 + z * 0.04, Math.sin(a) * 4, ns + 14)) * (1 - ss(20, 60, z));
      let c = mix3(st.rock, st.alt, band * 0.7 + v * 0.3);
      c = mix3(c, c.map((q) => q * 0.55), wet * 0.7);                         // dark seeps running down
      c = mix3(c, st.moss, moss * 0.6);                                       // lichen near the floor
      col.push(c[0] + vein * h[0] * 0.5, c[1] + vein * h[1] * 0.5, c[2] + vein * h[2] * 0.5);
      if (r < ROWS && s < SEG) { const k = r * (SEG + 1) + s; idx.push(k, k + SEG + 1, k + 1, k + 1, k + SEG + 1, k + SEG + 2); }
    }
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); wg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); wg.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    wg.setIndex(idx); wg.computeVertexNormals();
    const walls = own(new THREE.Mesh(wg, vcMat(g, 1.2))); walls.receiveShadow = true; walls.frustumCulled = false; root.add(walls);
    // floor: broken ground, scree banks rising into the walls
    const ext = this.rBot + 24, FG = 1.2, nf = Math.ceil(ext * 2 / FG) + 1, H = new Float32Array(nf * nf), fc = new Float32Array(nf * nf * 3);
    for (let j = 0; j < nf; j++) for (let i = 0; i < nf; i++) {
      const x = O.x - ext + i * FG, y = O.y - ext + j * FG, k = j * nf + i, h = H[k] = this.floorZ(x, y);
      const st = this.style, v = vnoise(x * 0.12, y * 0.12, ns + 7) * 0.6 + vnoise(x * 0.5, y * 0.5, ns + 12) * 0.4;
      const moss = ss(0.6, 0.78, vnoise(x * 0.05, y * 0.05, ns + 8)) * (1 - ss(4, 16, h));
      const sl = ss(0.8, 5, Math.abs(h - this.floorZ(x + 1.5, y)) + Math.abs(h - this.floorZ(x, y + 1.5)));
      const crack = 1 - ss(0, 0.035, Math.abs(vnoise(x * 0.09, y * 0.09, ns + 15) - 0.5));
      const zone = vnoise((x - O.x) * 0.011 + 7, (y - O.y) * 0.011, ns + 6), spark = hash2(i, j, ns) > 0.985 ? 1 : 0;
      let c = mix3(st.rock, st.alt, v);
      c = mix3(c, [0.3, 0.28, 0.26], ss(0.38, 0.5, zone) * (1 - ss(0.55, 0.66, zone)) * 0.35);   // pale scree between zones
      c = mix3(c, st.moss, moss * 0.8);
      c = c.map((q) => q * (1 - 0.35 * sl) * (1 - 0.55 * crack));
      const sh = HUES[(i + j) % HUES.length];
      fc[k * 3] = c[0] + spark * sh[0] * 0.5; fc[k * 3 + 1] = c[1] + spark * sh[1] * 0.5; fc[k * 3 + 2] = c[2] + spark * sh[2] * 0.5;
    }
    root.add(gridMesh(nf, nf, O.x - ext, O.y - ext, FG, H, fc, null, false, vcMat(g, 1.1)));
    // ceiling, and the light from the hole you came through
    const cg = new THREE.CircleGeometry(this.rTop + 30, 64, 0, TAU), cp = cg.attributes.position;
    const cu = cg.attributes.uv, ccl = [];
    for (let i = 0; i < cp.count; i++) { cp.setZ(i, -4 * vnoise(cp.getX(i) * 0.08, cp.getY(i) * 0.08, ns + 9)); cu.setXY(i, cp.getX(i) / 5, cp.getY(i) / 5); ccl.push(...this.style.rock.map((q) => q * 0.4)); }
    cg.setAttribute('color', new THREE.Float32BufferAttribute(ccl, 3)); cg.rotateX(Math.PI); cg.computeVertexNormals();
    const ceil = own(new THREE.Mesh(cg, vcMat(g))); ceil.position.set(O.x, O.y, this.CEIL); root.add(ceil);
    const L = this.ledge;
    this.shaft = fxMesh(tubeGeo(1.6, 2.4, this.CEIL - L.z, 24), [1.0, 0.85, 0.6, 0.12], 0.7, root); this.shaft.position.set(L.x, L.y, L.z);
    this.lights.push({ pos: V(L.x, L.y, L.z + 5), col: [1, 0.85, 0.65], k: 22, dist: 18 });
    // platforms
    const fb = A.box('fungus'), fw = Math.max(fb.max.x - fb.min.x, fb.max.y - fb.min.y), fh = fb.max.z - fb.min.z;
    const rockMat = clayMaterial([0.2, 0.17, 0.2], 0.95);
    const halo = HUES.map(() => [[], []]);
    for (const p of this.plats) {
      const hi = p.hue ? HUES.indexOf(p.hue) : 0;
      if (p.kind === 'ledge') {
        const m = own(new THREE.Mesh(shelfGeo(p.r, p.thick, 0.22, 3), rockMat)); m.position.set(p.x, p.y, p.z); root.add(m);
        for (let k = 0; k < 7; k++) { const a = R() * TAU, d = p.r * (0.72 + R() * 0.2); A.make('rocks', root, [p.x + Math.cos(a) * d, p.y + Math.sin(a) * d, p.z - 0.25], rand(0, 360), 0.6 + R() * 0.8); }
        continue;
      }
      if (p.kind === 'bracket') {
        const m = new THREE.Mesh(shelfGeo(p.r, p.thick, 0.16, hi + p.z, 0.12), clayMaterial([lerp(0.5, p.hue[0], 0.35), lerp(0.42, p.hue[1], 0.3), lerp(0.46, p.hue[2], 0.3)], 0.85));
        own(m); m.position.set(p.x, p.y, p.z); m.rotation.z = R() * TAU;
        m.material.emissive = new THREE.Color(p.hue[0] * 0.12, p.hue[1] * 0.12, p.hue[2] * 0.12); root.add(m);
        const gill = fxMesh(ringGeo(p.r * 0.3, p.r * 0.95, 40), [p.hue[0] * 1.6, p.hue[1] * 1.6, p.hue[2] * 1.6, 0.85], 0.6, root);
        gill.position.set(p.x, p.y, p.z - p.thick * 0.35);
        halo[hi][0].push([p.x, p.y, p.z - p.thick * 0.6]); halo[hi][1].push(p.r * 1.5);
      } else {
        const s = (p.r * 2) / fw * 1.05, top = fh * s, fz = this.floorZ(p.x, p.y) - 0.6;
        const lean = 0.03 + R() * 0.05, ld = R() * TAU;
        glowify(tallFungus(A, root, p.x, p.y, p.z, s, fz, R() * TAU, lean, ld), p.hue, p.chest ? 0.55 : 0.34);
        const L = lean * (p.z - s * (1 - STEM_TOP) - fz);
        this.stems.push({ x: p.x, y: p.y, r: p.r * 0.3, top: p.z - s * 0.5, bot: fz, lx: Math.cos(ld) * L, ly: Math.sin(ld) * L });
        halo[hi][0].push([p.x, p.y, p.z - top * 0.55]); halo[hi][1].push(p.r * 1.7);
      }
      if (!p.wild) this.lights.push({ pos: V(p.x, p.y, p.z - 1.6), col: p.hue, k: 34, dist: 26 });
      if (p.chest) this._chest(p.x, p.y, p.z, 'gems', `chasm:${this.seed}:${this.layer}:${this.plats.indexOf(p)}`);
    }
    // vines
    const vb = A.box('vine'), vh = vb.max.z - vb.min.z;
    for (const v of this.vines) {
      const n = Math.max(1, Math.ceil((v.z1 - v.z0) / 2.4)), seg = (v.z1 - v.z0 + 0.3) / n;
      for (let k = 0; k < n; k++) { const o = A.make('vine', root, [v.x, v.y, v.z0 + k * seg], rand(0, 360), 1); o.scale.set(1.1, 1.1, seg / vh * 1.05); }
    }
    // the floor: crystal outcrops, rock spires, carpets of small glowing caps
    for (let k = 0; k < 150; k++) {
      const a = R() * TAU, r = Math.sqrt(R()) * (this.rBot - 6), x = O.x + Math.cos(a) * r, y = O.y + Math.sin(a) * r, z = this.floorZ(x, y);
      if (this.stems.some((s) => Math.hypot(s.x - x, s.y - y) < s.r + 2)) continue;
      const roll = k % 5, hue = HUES[k % HUES.length], hi = k % HUES.length;
      if (roll === 0) { glowify(A.make('crystal', root, [x, y, z - 0.3], rand(0, 360), 2.4 + R() * 4), hue, 1.3); halo[hi][0].push([x, y, z + 2]); halo[hi][1].push(4); }
      else if (roll === 1) A.make('stalag', root, [x, y, z - 0.5], rand(0, 360), 2.5 + R() * 6);
      else if (roll === 2) A.make('rocks', root, [x, y, z - 0.6], rand(0, 360), 2 + R() * 3.5);
      else { for (let c = 0; c < 4; c++) { const fx = x + (R() - 0.5) * 4, fy = y + (R() - 0.5) * 4; glowify(A.make('fungus', root, [fx, fy, this.floorZ(fx, fy) - 0.1], rand(0, 360), 0.8 + R() * 1.6), hue, 0.9); } halo[hi][0].push([x, y, z + 1]); halo[hi][1].push(3); }
    }
    // stalactites hang from the roof
    for (let k = 0; k < 26; k++) { const a = R() * TAU, r = Math.sqrt(R()) * this.rTop * 0.9, s = A.make('stalag', root, [O.x + Math.cos(a) * r, O.y + Math.sin(a) * r, this.CEIL + 1], rand(0, 360), 4 + R() * 8); s.rotation.x = Math.PI; }
    // glowing lichen on the walls: traces the size of the place in the dark
    const lich = [[], [], []], ls = [[], [], []];
    for (let k = 0; k < 1500; k++) {
      const a = R() * TAU, z = R() * TOP, h = k % 3;
      if (vnoise(Math.cos(a) * 5 + 2, Math.sin(a) * 5 + z * 0.06, ns + 11) < 0.5) continue;
      const rr = this.RwA(a, z) - 0.2; lich[h].push([O.x + Math.cos(a) * rr, O.y + Math.sin(a) * rr, z]); ls[h].push(0.12 + R() * 0.35);
    }
    glowCloud(root, lich[0], ls[0], [0.3, 1.2, 1.3, 0.75]); glowCloud(root, lich[1], ls[1], [0.8, 0.4, 1.5, 0.75]); glowCloud(root, lich[2], ls[2], [0.4, 1.2, 0.55, 0.6]);
    HUES.forEach((h, i) => glowCloud(root, halo[i][0], halo[i][1], [h[0] * 0.5, h[1] * 0.5, h[2] * 0.5, 0.45]));
    const pts = [], seeds = [];
    for (let k = 0; k < 1600; k++) { const a = R() * TAU, r = Math.sqrt(R()) * (this.rBot - 4), z = R() * TOP; pts.push([O.x + Math.cos(a) * r, O.y + Math.sin(a) * r, z]); seeds.push([R(), 0.06 + R() * 0.1]); }
    this.spores = own(new THREE.Mesh(spriteGeometry(pts, seeds), glowMaterial(1.8)));
    this.spores.frustumCulled = false; this.spores.renderOrder = 20;
    this.spores.material.uniforms.tint.value.set(0.5, 1.2, 1.1, 0.55); root.add(this.spores);
    // dwellers
    for (let k = 0; k < 3 + this.layer; k++) {
      const a = R() * TAU, r = 8 + R() * this.rTop * 0.6;
      this.foes.push(new Foe(g, 'bat', O.x + Math.cos(a) * r, O.y + Math.sin(a) * r, 14 + R() * (TOP - 30), 'region'));
    }
    for (let k = 0; k < 2 + Math.floor(this.layer / 2); k++) {
      const a = R() * TAU, r = 4 + R() * this.rBot * 0.5, x = O.x + Math.cos(a) * r, y = O.y + Math.sin(a) * r;
      this.foes.push(new Foe(g, 'beetle', x, y, this.floorZ(x, y), 'region'));
    }
  }
  spawn() { const L = this.ledge, a = Math.atan2(this.O.y - L.y, this.O.x - L.x); return { x: L.x + Math.cos(a) * 1.0, y: L.y + Math.sin(a) * 1.0, z: L.z + 0.05, h: Math.atan2(-Math.cos(a), Math.sin(a)) / RAD }; }
  ambient() { const k = Math.pow(0.86, this.layer - 1); return [0.07 * k + 0.012, 0.058 * k + 0.01, 0.1 * k + 0.016]; }
  fogColor() { const k = Math.pow(0.82, this.layer - 1); return [0.028 * k + 0.004, 0.02 * k + 0.003, 0.05 * k + 0.006]; }
  fogDensity() { return 0.0105 + 0.0012 * Math.min(this.layer, 10); }
  ground(x, y, z) {
    let best = this.floorZ(x, y);
    for (const p of this.plats) if (p.z <= z + 0.65 && p.z > best && Math.hypot(x - p.x, y - p.y) < p.r) best = p.z;
    return best;
  }
  ceil(x, y, z) {
    let best = this.CEIL;
    for (const p of this.plats) { const b = p.z - p.thick; if (b > z + 0.1 && b < best && Math.hypot(x - p.x, y - p.y) < p.r * 0.92) best = b; }
    return best;
  }
  _stemAt(s, z) { const u = clamp((z - s.bot) / Math.max(1, s.top - s.bot), 0, 1), w = Math.sin(u * Math.PI) * (1 - u * 0.3); return [s.x + s.lx * w, s.y + s.ly * w]; }
  push(x, y, z, rad) {
    for (const s of this.stems) {
      if (z > s.top) continue;
      const [sx, sy] = this._stemAt(s, z), dx = x - sx, dy = y - sy, d = Math.hypot(dx, dy), lim = s.r + rad;
      if (d < lim && d > 1e-4) { x = sx + dx / d * lim; y = sy + dy / d * lim; }
    }
    const dx = x - this.O.x, dy = y - this.O.y, r = Math.hypot(dx, dy), lim = this.RwA(Math.atan2(dy, dx), z + 1) - rad - 0.3;
    if (r > lim) { x = this.O.x + dx / r * lim; y = this.O.y + dy / r * lim; }
    return [x, y];
  }
  solid(x, y, z) {
    if (z < this.floorZ(x, y) + 0.2 || z > this.CEIL) return true;
    const dx = x - this.O.x, dy = y - this.O.y;
    if (Math.hypot(dx, dy) > this.RwA(Math.atan2(dy, dx), z) + 0.3) return true;
    for (const p of this.plats) if (z < p.z + 0.1 && z > p.z - p.thick && Math.hypot(x - p.x, y - p.y) < p.r * 0.9) return true;
    for (const s of this.stems) { if (z >= s.top) continue; const [sx, sy] = this._stemAt(s, z); if (Math.hypot(x - sx, y - sy) < s.r) return true; }
    return false;
  }
  vineNear(p, rad = 0.85) {
    for (const v of this.vines) if (Math.hypot(p.x - v.x, p.y - v.y) < rad && p.z > v.z0 - 0.6 && p.z < v.z1 - 0.2) return v;
    return null;
  }
  onFloor() { const p = this.g.player.pos; return p.z < this.floorZ(p.x, p.y) + 0.4 && this.g.player.onGround; }
  nearExit() { const p = this.g.player.pos, L = this.ledge; return Math.hypot(p.x - L.x, p.y - L.y) < L.r + 0.5 && Math.abs(p.z - L.z) < 1.2; }
  prompt() { return super.prompt() || (this.nearExit() ? (this.layer === 1 ? 'Climb back up to the island' : `Climb up to layer ${this.layer - 1}`) : null); }
  interact() { if (super.interact()) return true; if (this.nearExit()) { this.g.leaveRegion(); return true; } return false; }
  update(dt) {
    this.t += dt;
    this._updateChests(dt); this._updateFoes(dt);
    this.spores.material.uniforms.env_time.value = this.t;
    const k = 0.25 + 0.1 * Math.sin(this.t * 1.7); this.shaft.material.uniforms.cs.value.set(1, 1, 1, k * 1.2);
  }
  objective() { return `Chasm layer ${this.layer}  ·  ${this.g.items.has('shovel') ? 'descend the glowing caps to the floor and dig deeper, or climb back up' : 'find a way down'}`; }
}
