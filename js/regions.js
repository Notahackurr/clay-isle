// Pocket regions far from the island, every one generated from its seed:
//  - sea caves behind the glowing sea-floor mouths: twisting warrens, flooded grottos with an air pocket and
//    a hidden beach, tall narrow rifts, and ring-shaped lava tubes, each carved as terrain, never boxes;
//  - the dig chasms under the island: bell shafts, long rifts, twin halls and terraced craters, descended by
//    spiralling glowing caps, branching fungus groves, pillar-and-bridge routes or a trail cut into the wall,
//    over scree, a glowing lake, a crystal field or a floor forest. Every region keeps a way back up.
import * as THREE from 'three';
import { clamp, lerp, ss, rng, vnoise, fbm, hash2, rand, Colliders } from './core.js';
import { clayMaterial, fxMesh, ringGeo, tubeGeo } from './fx.js';
import { ownMaterials } from './assets.js';
import { spriteGeometry, glowMaterial, toonify } from './look.js';
import { Foe } from './foes.js';
import { bakedParts } from './rig.js';
import { mergeGeometries } from './BufferGeometryUtils.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const RAD = Math.PI / 180, TAU = Math.PI * 2;
const HUES = [[0.25, 0.95, 1.0], [0.75, 0.4, 1.0], [0.3, 0.55, 1.0], [0.4, 1.0, 0.6], [1.0, 0.45, 0.85], [1.0, 0.7, 0.3]];
const pick = (R, a) => a[Math.floor(R() * a.length)];

function glowify(obj, col, k) {
  ownMaterials(obj);
  obj.traverse((m) => { if (m.isMesh) { m.material.emissive = new THREE.Color(col[0] * k, col[1] * k, col[2] * k); m.castShadow = false; } });
  return obj;
}
function own(mesh) { mesh.userData.own = true; return mesh; }

// solid prop sizes, from each Meshy model's measured footprint: [radius, top, shape] per unit scale
const SOLID = { rocks: [1.2, 1.55, 2], crystal: [0.55, 1.15, 2], stalag: [0.48, 1.5, 0], chest: [0.62, 0.9, 1] };

class Region {
  constructor(g, kind, ox, oy) {
    this.g = g; this.kind = kind; this.O = V(ox, oy, 0);
    this.root = new THREE.Group(); g.W.add(this.root);
    this.lights = []; this.foes = []; this.chests = []; this.vines = []; this.vineObjs = [];
    this.col = new Colliders();   // rocks, crystals and spires: things you bump into and climb onto
    this.water = false; this.lampPower = 70; this.t = 0;
  }
  ambient() { return [0.05, 0.05, 0.07]; }
  fogColor() { return [0.01, 0.01, 0.015]; }
  fogDensity() { return 0.03; }
  waterZ() { return -1e9; }
  hittables() { return this.foes.filter((f) => f.alive); }
  // place a Meshy prop and, if it is solid, its collider
  prop(name, x, y, z, s, h = rand(0, 360)) {
    const o = this.g.assets.make(name, this.root, [x, y, z], h, s);
    const k = SOLID[name];
    if (k) this.col.add(x, y, k[0] * s, name, k[1] * s, k[2], z);
    return o;
  }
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
  _updateVines() { const t = this.t; for (const o of this.vineObjs) { o.rotation.x = Math.sin(t * 0.9 + o.userData.ph) * o.userData.amp; o.rotation.y = Math.cos(t * 0.7 + o.userData.ph * 1.3) * o.userData.amp; } }
  vineNear(p, rad = 0.9) {
    for (const v of this.vines) if (Math.hypot(p.x - v.hx, p.y - v.hy) < rad && p.z > v.z0 - 0.6 && p.z < v.z1 - 0.2) return v;
    return null;
  }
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
  return toonify(m, { weave: 0, fade: false });
}
// soft additive glow sprites, one mesh per hue
function glowCloud(root, pts, sizes, tint, wander = 0) {
  if (!pts.length) return null;
  const m = own(new THREE.Mesh(spriteGeometry(pts, sizes.map((s, i) => [hash2(i, 7, 3), s])), glowMaterial(wander)));
  m.frustumCulled = false; m.renderOrder = 20; m.material.uniforms.tint.value.set(...tint); root.add(m);
  return m;
}
// a flat-topped shelf: lumpy cone under a flat top (z = 0 is the walking surface)
function shelfGeo(r, thick, lump, seed, dome = 0, seg = 40) {
  const g = new THREE.CylinderGeometry(r, r * 0.28, thick, seg, 5, false).rotateX(Math.PI / 2).translate(0, 0, -thick / 2);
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

// rock palettes: each chasm layer and sea cave draws one, so no two look alike
const STYLES = [
  { rock: [0.19, 0.16, 0.24], alt: [0.36, 0.31, 0.43], moss: [0.1, 0.36, 0.32], columns: 1, strata: 0.6, terrace: 0.8 },   // violet basalt, columnar
  { rock: [0.34, 0.22, 0.15], alt: [0.56, 0.4, 0.25], moss: [0.32, 0.34, 0.12], columns: 0, strata: 1.7, terrace: 0.45 },  // ochre sandstone, layered
  { rock: [0.15, 0.19, 0.26], alt: [0.3, 0.38, 0.47], moss: [0.12, 0.32, 0.42], columns: 0.3, strata: 1, terrace: 0.2 },   // blue slate
  { rock: [0.13, 0.21, 0.17], alt: [0.28, 0.41, 0.31], moss: [0.36, 0.18, 0.46], columns: 0.5, strata: 0.8, terrace: 0 },  // serpentine
  { rock: [0.29, 0.13, 0.12], alt: [0.5, 0.27, 0.2], moss: [0.18, 0.36, 0.36], columns: 0, strata: 1.2, terrace: 0.65 },   // rust iron
  { rock: [0.3, 0.29, 0.27], alt: [0.55, 0.52, 0.47], moss: [0.2, 0.4, 0.2], columns: 0.2, strata: 1.4, terrace: 0.9 },    // pale limestone
];
const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// ---------------------------------------------------------------- the giant fungus
// the Meshy fungus with its own stem stretched down to the ground, however high the cap stands:
// the base flare is kept, the shaft is drawn out, thickened toward the root and given a slight lean.
// Its cap's real profile is measured once, so you stand on the cap itself, not on an invisible disc.
let FUNGUS = null;
const STEM_TOP = 0.46, STEM_BASE = 0.1;   // the model's stem spans z 0..0.46 of its unit height
function fungusModel(A) {
  if (FUNGUS && FUNGUS.A === A) return FUNGUS;
  const parts = bakedParts(A.raw('fungus')), NB = 24, prof = new Float32Array(NB + 1).fill(-1);
  let RC = 0, stemR = 0, under = 1;
  for (const p of parts) { const a = p.geo.attributes.position; for (let i = 0; i < a.count; i++) { const z = a.getZ(i), r = Math.hypot(a.getX(i), a.getY(i)); if (z > 0.5) RC = Math.max(RC, r); if (z > 0.18 && z < 0.4) stemR = Math.max(stemR, r); } }
  for (const p of parts) { const a = p.geo.attributes.position; for (let i = 0; i < a.count; i++) {
    const z = a.getZ(i), r = Math.hypot(a.getX(i), a.getY(i)); if (z < 0.45) continue;
    const b = Math.min(NB, Math.round(r / RC * NB)); prof[b] = Math.max(prof[b], z);
    if (r > RC * 0.55) under = Math.min(under, z);
  } }
  for (let b = NB; b >= 0; b--) if (prof[b] < 0) prof[b] = b < NB ? prof[b + 1] : under;   // empty bins take the next one out
  for (let b = NB - 1; b >= 0; b--) prof[b] = Math.max(prof[b], prof[b + 1]);              // the cap only falls toward its rim
  FUNGUS = { A, parts, prof, RC, stemR, under, NB };
  return FUNGUS;
}
// height of a fungus cap's surface (model units) at radius r (model units)
function capZ(F, r) { const u = clamp(r / F.RC, 0, 1) * F.NB, i = Math.min(F.NB - 1, Math.floor(u)), f = u - i; return F.prof[i] + (F.prof[i + 1] - F.prof[i]) * f; }
function tallFungus(A, parent, x, y, zTop, s, zFloor, rot, lean, leanDir) {
  const F = fungusModel(A);
  const g = new THREE.Group(); g.position.set(x, y, zTop - s); g.rotation.z = rot; g.scale.setScalar(s); parent.add(g);
  const zb = Math.min(0, (zFloor - (zTop - s)) / s), len = STEM_TOP - zb, fl = 0.75 * ss(0.6, 4, len);
  const lx = Math.cos(leanDir - rot) * lean * len, ly = Math.sin(leanDir - rot) * lean * len;
  for (const p of F.parts) {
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
  return { g, fl };
}

// ---------------------------------------------------------------- vines
// one continuous plant from the rim of the step above to the step below: two twisting strands that curl
// over the edge, leaves all the way down and glowing buds so you can find them in the dark.
let VINE_MATS = null;
function vineMats() {
  if (VINE_MATS) return VINE_MATS;
  VINE_MATS = {
    stem: clayMaterial([0.2, 0.3, 0.11], 0.9),
    leaf: toonify(new THREE.MeshStandardMaterial({ color: new THREE.Color(0.2, 0.52, 0.16), roughness: 0.8, side: THREE.DoubleSide }), { weave: 0.25 }),
    bud: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 2.4, 1.2), toneMapped: false }),
  };
  return VINE_MATS;
}
const LEAF = (() => { const g = new THREE.SphereGeometry(0.2, 7, 4); g.scale(1, 0.42, 0.1); g.translate(0.17, 0, 0); g.deleteAttribute('uv'); return g; })();
const BUD = (() => { const g = new THREE.SphereGeometry(0.075, 6, 4); g.deleteAttribute('uv'); return g; })();
function buildVine(region, v, R, budCol = null) {
  const M = vineMats(), top = V(v.x, v.y, v.z1 + 0.04);
  const ax = Math.cos(v.away), ay = Math.sin(v.away), len = v.z1 - v.z0;
  // the path: over the lip, then down with a gentle wander
  const pts = [V(v.x - ax * 0.35, v.y - ay * 0.35, v.z1 + 0.06), V(v.x + ax * 0.15, v.y + ay * 0.15, v.z1 + 0.02), V(v.hx, v.hy, v.z1 - 0.35)];
  const n = Math.max(2, Math.ceil(len / 1.4)), ph = R() * 9;
  for (let k = 1; k <= n; k++) {
    const t = k / n, z = v.z1 - 0.35 - (len - 0.35 + 0.1) * t, w = Math.sin(t * Math.PI) * 0.22;
    pts.push(V(v.hx + Math.sin(t * 5 + ph) * w * -ay, v.hy + Math.sin(t * 5 + ph) * w * ax, z));
  }
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  const L = curve.getLength(), segs = Math.max(8, Math.ceil(L * 5)), geos = [], buds = [];
  const frames = curve.computeFrenetFrames(segs, false);
  for (let s = 0; s < 2; s++) {
    const off = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs, p = curve.getPointAt(t), a = t * L * 3.2 + s * Math.PI, r = 0.06;
      off.push(p.clone().addScaledVector(frames.normals[i], Math.cos(a) * r).addScaledVector(frames.binormals[i], Math.sin(a) * r));
    }
    const tg = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(off), segs, 0.045 - s * 0.008, 5, false);
    tg.deleteAttribute('uv'); geos.push(tg);
  }
  const leaves = [], m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = V();
  for (let d = 0.3; d < L - 0.1; d += 0.28 + R() * 0.12) {
    const t = d / L, p = curve.getPointAt(t), a = R() * TAU;
    e.set((R() - 0.5) * 0.9, -0.5 - R() * 0.5, a); q.setFromEuler(e);
    const s = 0.75 + R() * 0.6; m4.compose(p, q, sc.set(s, s, s));
    leaves.push(LEAF.clone().applyMatrix4(m4));
    if (R() < 0.12) buds.push(BUD.clone().translate(p.x + Math.cos(a) * 0.1, p.y + Math.sin(a) * 0.1, p.z));
  }
  const grp = new THREE.Group(); grp.position.copy(top); region.root.add(grp);
  const add = (list, mat) => { if (!list.length) return; const g = mergeGeometries(list); g.translate(-top.x, -top.y, -top.z); const m = own(new THREE.Mesh(g, mat)); m.castShadow = false; m.receiveShadow = true; m.frustumCulled = false; grp.add(m); };
  add(geos, M.stem);
  add(leaves, M.leaf);
  if (buds.length) add(buds, budCol ? new THREE.MeshBasicMaterial({ color: new THREE.Color(budCol[0] * 2, budCol[1] * 2, budCol[2] * 2), toneMapped: false }) : M.bud);
  grp.userData.ph = R() * 9; grp.userData.amp = 0.012 / Math.max(1, len / 6);
  region.vineObjs.push(grp);
  return grp;
}

// ======================================================================= sea cave (water filled)
// A cave graph carved as winding, rising and falling rock passages: a floor and a ceiling heightfield
// that pinch together into walls. Four kinds, each built its own way from the cave's seed.
const CAVE_KINDS = ['warren', 'grotto', 'rift', 'loop'];
const CAVE_THEMES = ['kelp', 'crystal', 'lichen', 'coral'];
export class Maze extends Region {
  constructor(g, cave, opts = {}) {
    super(g, 'maze', 30000, 0);
    const seed = cave.seed || 7, R = rng(seed);
    this.easy = !!opts.easy;
    this.cave = cave; this.water = true; this.lampPower = 95;
    const R0 = rng((Math.imul(seed, 0x9e3779b1) ^ 0x5bd1e995) >>> 0); R0(); R0();
    this.style = STYLES[Math.floor(R0() * STYLES.length)];
    this.shape = CAVE_KINDS[Math.floor(R0() * CAVE_KINDS.length)];
    this.theme = CAVE_THEMES[Math.floor(R0() * CAVE_THEMES.length)];
    if (this.easy) { this.shape = 'warren'; this.theme = 'crystal'; }
    this.hues = [pick(R, HUES), pick(R, HUES), pick(R, HUES)];
    this.ns = seed % 577;
    this.nodes = []; this.edges = []; this.pillars = []; this.air = null;
    this['_' + this.shape](R);
    this._graph();
    this._segments(R);
    this._field();
    this._build(R);
  }
  _node(x, y, z, r, vs = 1) { this.nodes.push({ x: this.O.x + x, y: this.O.y + y, z, r, vs }); return this.nodes.length - 1; }
  _edge(a, b, rm = 2.6, vs = 1) { this.edges.push([a, b, rm, vs]); }
  // a grid maze of twisting tunnels and small chambers
  _warren(R) {
    const N = this.easy ? 3 : 6 + Math.floor(R() * 3), CELL = this.easy ? 13 : 15, open = new Uint8Array(N * N), seen = new Uint8Array(N * N);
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
    for (let c = 0; c < N * N; c++) {
      const i = c % N, j = (c / N) | 0;
      this._node((i + 0.5) * CELL + (R() - 0.5) * CELL * 0.42, (j + 0.5) * CELL + (R() - 0.5) * CELL * 0.42,
        c === 0 ? 0 : ((vnoise(i * 0.55 + 3, j * 0.55, this.ns) - 0.5) * 22 + (R() - 0.5) * 4) * (this.easy ? 0.3 : 1), c === 0 ? 5.5 : 3.8 + R() * 2.8, 0.9 + R() * 0.35);
    }
    for (let c = 0; c < N * N; c++) { if (open[c] & 1) this._edge(c, c + 1, 2.5 + R() * 1.3); if (open[c] & 2) this._edge(c, c + N, 2.5 + R() * 1.3); }
  }
  // a flooded hall with rock columns and an air pocket under its dome; galleries radiate from it
  _grotto(R) {
    const hall = { x: 70, y: 70, r: 15 + R() * 4 };
    const a0 = R() * TAU;
    const e = this._node(hall.x + Math.cos(a0) * 46, hall.y + Math.sin(a0) * 46, 0, 5.5);
    const m = this._node(hall.x + Math.cos(a0) * 26, hall.y + Math.sin(a0) * 26, -4, 4.2);
    const H = this._node(hall.x, hall.y, -3, hall.r, 1.55);
    this._edge(e, m, 3.2); this._edge(m, H, 3.6);
    const ng = 4 + Math.floor(R() * 3), firsts = [];
    for (let k = 0; k < ng; k++) {
      let a = a0 + (k + 1) / (ng + 1) * TAU + (R() - 0.5) * 0.4, x = hall.x + Math.cos(a) * (hall.r + 9), y = hall.y + Math.sin(a) * (hall.r + 9), z = -8 - R() * 6;
      let prev = H; const len = 2 + Math.floor(R() * 2);
      for (let s = 0; s < len; s++) {
        const nd = this._node(x, y, z, s === len - 1 ? 4.5 + R() * 2 : 3.4 + R() * 1.5, 0.9 + R() * 0.4);
        this._edge(prev, nd, 2.4 + R() * 1.2); if (!s) firsts.push(nd); prev = nd;
        a += (R() - 0.5) * 1.3; x += Math.cos(a) * (12 + R() * 5); y += Math.sin(a) * (12 + R() * 5); z += (R() - 0.55) * 8;
      }
    }
    for (let k = 0; k < firsts.length - 1; k++) if (R() < 0.35) this._edge(firsts[k], firsts[k + 1], 2.4);
    const n = 3 + Math.floor(R() * 4);
    for (let k = 0; k < n; k++) { const a = R() * TAU, d = hall.r * (0.25 + R() * 0.45); this.pillars.push({ x: this.O.x + hall.x + Math.cos(a) * d, y: this.O.y + hall.y + Math.sin(a) * d, r: 1.4 + R() * 1.3 }); }
    const nd = this.nodes[H];
    this.air = { x: nd.x, y: nd.y, r: hall.r * 1.08, level: nd.z + 4.5, node: H, bx: nd.x + Math.cos(a0 + Math.PI) * hall.r * 0.5, by: nd.y + Math.sin(a0 + Math.PI) * hall.r * 0.5 };
  }
  // a long, tall, narrow fissure winding down, with side pockets
  _rift(R) {
    let x = 0, y = 0, z = 0, a = R() * TAU, prev = this._node(x, y, z, 5, 1.2);
    const n = 9 + Math.floor(R() * 4), spine = [prev];
    for (let k = 1; k < n; k++) {
      a += (R() - 0.5) * 1.1; x += Math.cos(a) * (13 + R() * 5); y += Math.sin(a) * (13 + R() * 5); z += (R() - 0.62) * 6;
      const nd = this._node(x, y, z, k === n - 1 ? 7.5 : 2.6 + R() * 1.0, k === n - 1 ? 1.4 : 2.0 + R() * 0.7);
      this._edge(prev, nd, 2.3 + R() * 0.8, 2.1 + R() * 0.6); spine.push(nd); prev = nd;
    }
    const np = 3 + Math.floor(R() * 3);
    for (let k = 0; k < np; k++) {
      const s = spine[1 + Math.floor(R() * (spine.length - 2))], sn = this.nodes[s], b = R() * TAU;
      const nd = this._node(sn.x - this.O.x + Math.cos(b) * 14, sn.y - this.O.y + Math.sin(b) * 14, sn.z + (R() - 0.5) * 6, 3.8 + R() * 1.6, 1);
      this._edge(s, nd, 2.4, 1.2);
    }
    this.forceEnd = spine[spine.length - 1];
  }
  // a ring of wide, smooth tubes around a sealed central chamber, reached by one or two passages
  _loop(R) {
    const n = 8 + Math.floor(R() * 3), RR = 30 + R() * 8, cx = 60, cy = 60, ring = [];
    const a0 = R() * TAU;
    const e = this._node(cx + Math.cos(a0) * (RR + 18), cy + Math.sin(a0) * (RR + 18), 0, 5.5);
    for (let k = 0; k < n; k++) {
      const a = a0 + k / n * TAU, rr = RR * (0.9 + R() * 0.2);
      ring.push(this._node(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, -3 + Math.sin(a * 2 + R()) * 5, 4.2 + R() * 1.2, 0.75));
    }
    for (let k = 0; k < n; k++) this._edge(ring[k], ring[(k + 1) % n], 3.9 + R() * 0.8, 0.72);
    this._edge(e, ring[0], 3.4);
    const C = this._node(cx, cy, -6, 9, 1.2);
    const ch = 1 + (R() < 0.5 ? 1 : 0);
    for (let k = 0; k < ch; k++) this._edge(ring[(Math.floor(n / 2) + k * 3) % n], C, 2.5, 1);
    for (let k = 0; k < 3; k++) { const r = ring[Math.floor(R() * n)], rn = this.nodes[r], a = Math.atan2(rn.y - this.O.y - cy, rn.x - this.O.x - cx);
      const nd = this._node(rn.x - this.O.x + Math.cos(a) * 16, rn.y - this.O.y + Math.sin(a) * 16, rn.z - 2 - R() * 4, 3.6 + R() * 1.4); this._edge(r, nd, 2.6); }
    this.forceEnd = C;
  }
  _graph() {
    const n = this.nodes.length, adj = Array.from({ length: n }, () => []);
    for (const [a, b] of this.edges) { adj[a].push(b); adj[b].push(a); }
    const dist = new Int32Array(n).fill(-1), q = [0]; dist[0] = 0;
    while (q.length) { const c = q.shift(); for (const m of adj[c]) if (dist[m] < 0) { dist[m] = dist[c] + 1; q.push(m); } }
    let end = 0; for (let c = 0; c < n; c++) if (dist[c] > dist[end]) end = c;
    if (this.forceEnd != null) end = this.forceEnd;
    this.end = end; this.dist = dist; this.adj = adj;
  }
  // passages: curved, pinching and bulging capsules between connected chambers
  _segments(R) {
    const segs = this.segs = [], P = (x, y, z, r, vs) => ({ x, y, z, r, vs });
    for (const [ia, ib, rm, vsm] of this.edges) {
      const A = this.nodes[ia], B = this.nodes[ib];
      const L = Math.hypot(B.x - A.x, B.y - A.y), px = -(B.y - A.y) / L, py = (B.x - A.x) / L, off = (R() - 0.5) * Math.min(9, L * 0.45);
      const cx = (A.x + B.x) / 2 + px * off, cy = (A.y + B.y) / 2 + py * off, cz = (A.z + B.z) / 2 + (R() - 0.5) * 5;
      const M = Math.max(4, Math.ceil(L / 1.6)), ph = R() * 9;
      let prev = null;
      for (let k = 0; k <= M; k++) {
        const t = k / M, u = 1 - t;
        const x = u * u * A.x + 2 * u * t * cx + t * t * B.x, y = u * u * A.y + 2 * u * t * cy + t * t * B.y, z = u * u * A.z + 2 * u * t * cz + t * t * B.z;
        let r = t < 0.5 ? lerp(Math.min(A.r * 0.8, rm * 1.6), rm, ss(0, 0.4, t)) : lerp(rm, Math.min(B.r * 0.8, rm * 1.6), ss(0.6, 1, t));
        r *= 1 + 0.22 * Math.sin(t * 7 + ph) * ss(0, 0.25, Math.min(t, 1 - t));
        const vs = t < 0.5 ? lerp(A.vs, vsm, ss(0, 0.4, t)) : lerp(vsm, B.vs, ss(0.6, 1, t));
        const pt = P(x, y, z, r, vs);
        if (prev) segs.push([prev, pt]);
        prev = pt;
      }
    }
    for (const n of this.nodes) segs.push([P(n.x - 0.8, n.y, n.z - 0.3, n.r, n.vs), P(n.x + 0.8, n.y + 0.4, n.z + 0.3, n.r * 0.95, n.vs)]);
  }
  // sample the passages into floor / ceiling / clearance grids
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
    const ns = this.ns, air = this.air;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const x = x0 + i * G, y = y0 + j * G, k = j * nx + i;
      const wob = 1 + 0.24 * (vnoise(x * 0.17, y * 0.17, ns) - 0.5) * 2 + 0.09 * (vnoise(x * 0.6, y * 0.6, ns + 1) - 0.5) * 2;
      let bs = -1e9, fl = 1e9, cl = -1e9;
      for (const si of hash.get(Math.floor(x / HB) * 100003 + Math.floor(y / HB)) || []) {
        const [a, b] = segs[si], dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy || 1e-6;
        const t = clamp(((x - a.x) * dx + (y - a.y) * dy) / L2, 0, 1);
        const d = Math.hypot(x - a.x - dx * t, y - a.y - dy * t), r = (a.r + (b.r - a.r) * t) * wob, zc = a.z + (b.z - a.z) * t, vs = a.vs + (b.vs - a.vs) * t;
        if (r - d > bs) bs = r - d;
        if (d < r) {
          const h = Math.sqrt(r * r - d * d), e = ss(0, 1.4, r - d);
          fl = Math.min(fl, zc - h * 0.68 * vs + (0.9 * (vnoise(x * 0.3, y * 0.3, ns + 2) - 0.5) + 0.7 * Math.pow(vnoise(x * 0.9, y * 0.9, ns + 6), 4)) * e + 0.2 * Math.sin(x * 0.85 + y * 0.4 + 4 * vnoise(x * 0.08, y * 0.08, ns + 8)) * ss(1.6, 3.2, r - d));
          cl = Math.max(cl, zc + h * 0.95 * vs + (0.8 * (vnoise(x * 0.4, y * 0.4, ns + 7) - 0.5) - 1.6 * Math.pow(vnoise(x * 0.85, y * 0.85, ns + 3), 3)) * e);
        }
      }
      // rock columns stand in the halls
      for (const p of this.pillars) {
        const pr = p.r * (1 + 0.2 * (vnoise(x * 0.5, y * 0.5, ns + 21) - 0.5)), d = Math.hypot(x - p.x, y - p.y) - pr;
        if (d < bs) bs = d;
      }
      // the hidden beach under the air pocket
      if (air) {
        const db = Math.hypot(x - air.bx, y - air.by);
        if (Math.hypot(x - air.x, y - air.y) < air.r && fl < cl) fl = Math.max(fl, Math.min(cl - 3, air.level + 0.9 - 0.03 * db * db + 0.3 * (vnoise(x * 0.4, y * 0.4, ns + 22) - 0.5)));
      }
      S[k] = bs;
      if (fl < cl && bs > 0) { F[k] = fl; Cc[k] = cl; } else { F[k] = Cc[k] = NaN; if (bs > 0) S[k] = -0.01; }
    }
    // solid rock takes the mid-height of the nearest open passage, so floor and ceiling seal into one wall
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
    const g = this.g, root = this.root, nx = this.nx, ny = this.ny, G = this.G, F = this.F, Cc = this.Cc, S = this.S;
    const n = nx * ny, cf = new Float32Array(n * 3), ccol = new Float32Array(n * 3), ns = this.ns, st = this.style, air = this.air;
    const crustC = this.theme === 'coral' ? [[0.7, 0.24, 0.14], [0.55, 0.18, 0.5], [0.75, 0.55, 0.16]] : [[0.5, 0.22, 0.14], [0.4, 0.16, 0.38], [0.55, 0.4, 0.14]];
    for (let k = 0; k < n; k++) {
      const x = this.x0 + (k % nx) * G, y = this.y0 + Math.floor(k / nx) * G, s = S[k];
      const v = vnoise(x * 0.25, y * 0.25, ns + 4), wall = 1 - ss(0.2, 2.2, s), strata = 0.5 + 0.5 * Math.sin(F[k] * 2.1 * st.strata + v * 3);
      const sand = ss(0.35, 0.6, vnoise(x * 0.07, y * 0.07, ns + 9)), grain = hash2(k, 5, ns) * 0.06;
      const rockC = mix3(st.rock, st.alt, strata * 0.6 + v * 0.4).map((c) => c * 0.55);
      const sandC = [0.27 + 0.06 * v + grain, 0.25 + 0.05 * v + grain, 0.21 + 0.04 * v + grain];
      let c = mix3(mix3(rockC, sandC, sand * (1 - wall)), rockC.map((q) => q * 0.7), wall);
      const crust = ss(this.theme === 'coral' ? 0.55 : 0.66, 0.74, vnoise(x * 0.21 + 3, y * 0.21, ns + 10)) * ss(0.1, 0.9, wall), hue = vnoise(x * 0.05, y * 0.05, ns + 11);
      c = mix3(c, crustC[hue < 0.4 ? 0 : hue < 0.7 ? 1 : 2], crust * 0.75);
      if (air && F[k] > air.level - 0.3 && Math.hypot(x - air.x, y - air.y) < air.r) c = mix3(c, [0.55 + grain, 0.5 + grain, 0.4 + grain], ss(air.level - 0.3, air.level + 0.2, F[k]) * 0.8);   // dry pale sand
      cf[k * 3] = c[0]; cf[k * 3 + 1] = c[1]; cf[k * 3 + 2] = c[2];
      const cv = vnoise(x * 0.4, y * 0.4, ns + 5), streak = ss(0.78, 0.84, vnoise(x * 0.6, y * 0.12, ns + 12));
      const cc = mix3(st.rock.map((q) => q * 0.42), [0.42, 0.44, 0.46], streak * 0.6);
      ccol[k * 3] = cc[0] + 0.03 * cv; ccol[k * 3 + 1] = cc[1] + 0.03 * cv; ccol[k * 3 + 2] = cc[2] + 0.04 * cv;
    }
    const keep = (k) => S[k] > -1.4;
    root.add(gridMesh(nx, ny, this.x0, this.y0, G, F, cf, keep, false, vcMat(g)));
    root.add(gridMesh(nx, ny, this.x0, this.y0, G, Cc, ccol, keep, true, vcMat(g, 0.45)));
    // rock columns
    for (const p of this.pillars) {
      const z0 = this._at(F, p.x + p.r + 1, p.y) - 2, z1 = this._at(Cc, p.x + p.r + 1, p.y) + 2;
      const geo = new THREE.CylinderGeometry(p.r * 0.85, p.r * 1.25, z1 - z0, 20, 10).rotateX(Math.PI / 2).translate(0, 0, (z1 - z0) / 2);
      const pa = geo.attributes.position, cols = [];
      for (let i = 0; i < pa.count; i++) { const x = pa.getX(i), y = pa.getY(i), z = pa.getZ(i), a = Math.atan2(y, x), w = 1 + 0.22 * (vnoise(Math.cos(a) * 2 + z * 0.15, Math.sin(a) * 2, ns + 30) - 0.5) - 0.18 * Math.sin(z / (z1 - z0) * Math.PI);
        pa.setXYZ(i, x * w, y * w, z); const c = mix3(st.rock, st.alt, 0.5 + 0.5 * Math.sin(z * 1.6)).map((q) => q * 0.5); cols.push(...c); }
      geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3)); geo.computeVertexNormals();
      const uv = geo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * p.r * 1.2, pa.getZ(i) / 5);
      const m = own(new THREE.Mesh(geo, vcMat(g, 1))); m.position.set(p.x, p.y, z0); root.add(m);
    }
    // the air pocket: a still surface and a beach
    if (air) {
      const wm = toonify(new THREE.MeshStandardMaterial({ color: new THREE.Color(0.02, 0.12, 0.14), emissive: new THREE.Color(0.02, 0.18, 0.2), roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.82, side: THREE.DoubleSide }), { weave: 0, fade: false });
      const wmesh = own(new THREE.Mesh(new THREE.CircleGeometry(air.r * 1.15, 48), wm)); wmesh.position.set(air.x, air.y, air.level); wmesh.renderOrder = 6; root.add(wmesh);
      this.surface = wmesh;
      this.lights.push({ pos: V(air.bx, air.by, air.level + 7), col: [0.45, 0.9, 0.85], k: 11, dist: 24 });
      const bz = this._at(F, air.bx, air.by);
      this._chest(air.bx, air.by, bz, 'gems', `maze:${this.cave.seed}:beach`, 1.2);
      for (let k = 0; k < 2; k++) { const a = R() * TAU; this.foes.push(new Foe(g, 'crab', air.bx + Math.cos(a) * 3, air.by + Math.sin(a) * 3, bz, 'region')); }
      // glow-worms on the dome
      const gw = [], gs = [];
      for (let t = 0; t < 500; t++) { const a = R() * TAU, d = Math.sqrt(R()) * air.r, x = air.x + Math.cos(a) * d, y = air.y + Math.sin(a) * d; gw.push([x, y, this._at(Cc, x, y) - 0.15]); gs.push(0.05 + R() * 0.08); }
      glowCloud(root, gw, gs, [0.4, 1.5, 1.2, 0.9]);
    }
    const dry = (x, y, k) => air && F[k] > air.level - 0.5 && Math.hypot(x - air.x, y - air.y) < air.r;
    const pickCell = (smin, smax, tries = 40) => { for (let t = 0; t < tries; t++) { const k = Math.floor(R() * n), x = this.x0 + (k % nx) * G, y = this.y0 + Math.floor(k / nx) * G; if (S[k] > smin && S[k] < smax && !dry(x, y, k)) return { x, y, k }; } return null; };
    // decor by theme
    const T = this.theme, area = this.nodes.length * 2.2;
    for (let t = 0; t < area; t++) {
      const p = pickCell(1.2, 99); if (!p) continue;
      const roll = R(), kelpK = T === 'kelp' ? 0.6 : T === 'coral' ? 0.5 : 0.3;
      if (roll < kelpK) { const k = this.g.assets.make('kelp', root, [p.x, p.y, F[p.k] - 0.1], rand(0, 360), 1.4 + R() * (T === 'kelp' ? 2.8 : 1.8)); if (T === 'kelp') k.scale.z *= 1.5; }
      else if (roll < kelpK + 0.2) { const s = this.g.assets.make('stalag', root, [p.x, p.y, Cc[p.k] + 0.3], rand(0, 360), 0.8 + R() * 1.6); s.rotation.x = Math.PI; }
      else if (roll < kelpK + 0.3) { const q = pickCell(0.3, 1.4); if (q) this.prop('stalag', q.x, q.y, F[q.k] - 0.3, 0.9 + R() * 1.8); }
      else { const q = pickCell(0.6, 2.2); if (q) this.prop('rocks', q.x, q.y, F[q.k] - 0.35, 0.5 + R() * 0.9); }
    }
    // bioluminescent lichen on the walls and ceiling: the only light besides the lamp and a few crystals
    const glow = [[], [], []], gs = [[], [], []], nl = T === 'lichen' ? 5200 : 2400;
    for (let t = 0; t < nl; t++) {
      const k = Math.floor(R() * n), s = S[k]; if (s < 0.05 || s > 1.6) continue;
      const x = this.x0 + (k % nx) * G + (R() - 0.5) * G, y = this.y0 + Math.floor(k / nx) * G + (R() - 0.5) * G;
      const z = lerp(F[k], Cc[k], 0.35 + R() * 0.65), h = R() < 0.62 ? 0 : R() < 0.75 ? 1 : 2;
      glow[h].push([x, y, z]); gs[h].push(0.05 + R() * (h === 2 ? 0.2 : 0.11));
    }
    this.hues.forEach((h, i) => glowCloud(root, glow[i], gs[i], [h[0] * 1.4, h[1] * 1.4, h[2] * 1.4, 0.85]));
    // crystal clusters
    this.nodes.forEach((nd, c) => {
      if (c === 0 || R() > (T === 'crystal' ? 0.85 : 0.3)) return;
      const col = pick(R, this.hues), m = T === 'crystal' ? 1 + Math.floor(R() * 3) : 1;
      for (let j = 0; j < m; j++) {
        const a = R() * TAU, d = nd.r * (0.35 + R() * 0.35), x = nd.x + Math.cos(a) * d, y = nd.y + Math.sin(a) * d, z = this._at(F, x, y);
        if (this._at(S, x, y) < 1) continue;
        glowify(this.prop('crystal', x, y, z - 0.1, (1 + R() * 0.8) * (T === 'crystal' ? 1.4 : 1)), col, 1.5);
        if (!j) this.lights.push({ pos: V(x, y, z + 1.4), col, k: 22, dist: 12 });
      }
    });
    // the way out, the prize, the dead-end caches
    const n0 = this.nodes[0], z0 = this._at(F, n0.x, n0.y);
    this.exit = V(n0.x, n0.y, z0);
    this.portal = fxMesh(ringGeo(0, 1.8, 40), [0.25, 1.4, 1.8, 0.8], 0.8, root); this.portal.position.set(n0.x, n0.y, z0 + 0.12);
    this.portalRing = fxMesh(ringGeo(1.6, 2.1, 48), [0.5, 2.6, 2.8, 1], 0.5, root); this.portalRing.position.set(n0.x, n0.y, z0 + 0.15);
    this.lights.push({ pos: V(n0.x, n0.y, z0 + 2.2), col: [0.3, 0.9, 1], k: 26, dist: 12 });
    const e = this.nodes[this.end];
    this._chest(e.x, e.y, this._at(F, e.x, e.y), 'weapon', `maze:${this.cave.seed}:end`, 1.5);
    for (let c = 1; c < this.nodes.length; c++) {
      if (c === this.end || (air && c === air.node)) continue;
      if (this.adj[c].length === 1 && R() < 0.5 && !this.easy) { const nd = this.nodes[c]; this._chest(nd.x, nd.y, this._at(F, nd.x, nd.y), 'gems', `maze:${this.cave.seed}:${c}`); }
    }
    const far = [];
    for (let c = 0; c < this.nodes.length; c++) if (this.dist[c] > 3 && !(air && c === air.node)) far.push(c);
    for (let k = 0; k < (this.easy ? 0 : Math.min(far.length, 2 + Math.floor(this.nodes.length / 12))); k++) {
      const nd = this.nodes[far[Math.floor(R() * far.length)]];
      this.foes.push(new Foe(g, 'eel', nd.x, nd.y, nd.z, 'region'));
    }
  }
  spawn() { const n = this.nodes[0]; return { x: n.x, y: n.y, z: this.exit.z + 1.2, h: 0 }; }
  ambient() { return this.air ? [0.025, 0.05, 0.06] : [0.018, 0.04, 0.05]; }
  fogColor(under = true) { return under ? [0.003, 0.016, 0.022] : [0.01, 0.03, 0.035]; }
  fogDensity(under = true) { return under ? 0.075 : 0.03; }
  waterZ(x, y) { const a = this.air; return a && Math.hypot(x - a.x, y - a.y) < a.r * 1.15 ? a.level : 1e4; }
  ground(x, y, z = 1e9) { const h = this._at(this.F, x, y), t = this.col.standTop(x, y, z); return t > h ? t : h; }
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
    [x, y] = this.col.push(x, y, rad, z);
    return [x, y];
  }
  solid(x, y, z) { return this.clear(x, y) < 0.1 || z < this.ground(x, y) + 0.1 || z > this.ceil(x, y) - 0.1 || this.col.inside(x, y, z); }
  nearExit() { const p = this.g.player.pos; return Math.hypot(p.x - this.exit.x, p.y - this.exit.y) < 2.8 && Math.abs(p.z - this.exit.z) < 3.5; }
  prompt() { return super.prompt() || (this.nearExit() ? 'Swim out of the cave' : null); }
  interact() { if (super.interact()) return true; if (this.nearExit()) { this.g.leaveRegion(); return true; } return false; }
  update(dt) {
    this.t += dt;
    this._updateChests(dt); this._updateFoes(dt);
    this.portalRing.rotation.z = this.t * 0.8;
    const k = 0.7 + 0.3 * Math.sin(this.t * 2.5); this.portal.material.uniforms.cs.value.set(k, k, k, 1);
    if (this.surface) this.surface.position.z = this.air.level + 0.03 * Math.sin(this.t * 1.3);
    const p = this.g.player.pos;
    if (p.z < this.waterZ(p.x, p.y) && Math.random() < dt * 5) this.g.fx.sparkle(V(p.x + rand(-5, 5), p.y + rand(-5, 5), p.z + rand(-1, 2)), [0.5, 0.85, 0.95], { n: 1, speed: 0.3, size: 0.06, grav: -1, life: [2, 3] });
  }
  objective() {
    const left = this.chests.filter((c) => !c.opened && c.kind === 'weapon').length;
    if (this.easy && left) return 'Sea cave: follow the glow to the chest at the end';
    const name = { warren: 'Sea cave', grotto: 'Flooded grotto', rift: 'Sea rift', loop: 'Ring cave' }[this.shape];
    const hint = { warren: 'find the treasure in the deepest chamber', grotto: 'there is air under the dome; the treasure lies at the end of a gallery', rift: 'follow the rift down to its end', loop: 'the ring hides a passage to its heart' }[this.shape];
    return left ? `${name}: ${hint}` : `${name}: the treasure is yours. Swim back to the portal`;
  }
}

// ======================================================================= dig chasm (one layer)
// A vast cavern under the island, its shape, route down and floor all drawn from its seed.
// Long drops hurt; vines hang between the steps of the route; some caps bounce you high.
const SHAPES = ['bell', 'rift', 'twin', 'crater'];
const ROUTES = ['spiral', 'grove', 'pillars', 'trail'];
const FLOORS = ['scree', 'lake', 'crystal', 'forest'];
export class Chasm extends Region {
  constructor(g, layer, seed) {
    super(g, 'chasm', 60000, 0);
    this.layer = layer; this.seed = seed;
    const R = this.R = rng(seed * 31 + layer * 977), hs = (k) => hash2(seed % 100003, layer, k);
    this.shape = SHAPES[Math.floor(hs(51) * SHAPES.length)];
    this.route = ROUTES[Math.floor(hs(52) * ROUTES.length)];
    this.floorKind = FLOORS[Math.floor(hs(53) * FLOORS.length)];
    this.style = STYLES[Math.floor(hs(41) * STYLES.length)];
    this.hues = [pick(R, HUES), pick(R, HUES), pick(R, HUES)];
    this.TOP = this.shape === 'crater' ? 92 : 108 + Math.floor(R() * 30); this.CEIL = this.TOP + 8; this.lampPower = 90;
    this.rTop = this.shape === 'crater' ? 60 + R() * 8 : 44 + R() * 10; this.rBot = this.rTop * (this.shape === 'crater' ? 1.15 + R() * 0.1 : 1.35 + R() * 0.2);
    this.a0 = R() * TAU;
    this.ns = (seed + layer * 13) % 997;
    this.plats = []; this.stems = []; this.chain = []; this.holes = []; this.floaters = []; this.eyes = [];
    this.weird = Math.min(6, layer - 1); this.gravityK = this.weird >= 4 ? 0.62 : 1;
    if (this.floorKind === 'lake') { const a = R() * TAU; this.lake = { x: this.O.x + Math.cos(a) * this.rBot * 0.22, y: this.O.y + Math.sin(a) * this.rBot * 0.22, r: this.rBot * (0.28 + R() * 0.1) }; this.lake.level = this._rawFloor(this.lake.x, this.lake.y) + 1.4; }
    this._layout(R); this._index(); this._build(R);
    const fk = Math.pow(0.85, layer - 1), fc = mix3([0.55, 0.42, 0.85], this.hues[0], 0.35);
    this.fill = { pos: V(this.O.x, this.O.y, this.TOP * 0.62), col: fc, k: 0.36 * fk + 0.06, flat: true };
  }
  // radial wall distance by angle and height
  shapeK(a) {
    const d = a - this.a0;
    if (this.shape === 'rift') return 1 / Math.sqrt((Math.cos(d) / 1.55) ** 2 + (Math.sin(d) / 0.64) ** 2);
    if (this.shape === 'twin') return 1 + 0.36 * Math.cos(2 * d);
    return 1;
  }
  RwA(a, z) {
    const k = ss(-10, this.TOP, z), base = lerp(this.rBot, this.rTop, Math.pow(k, this.shape === 'crater' ? 1.4 : 0.7));
    const c = Math.cos(a), s = Math.sin(a), n = this.ns, st = this.style;
    const terr = this.shape === 'crater' ? -3.2 * ss(0.35, 0.65, (z / 9) % 1) : 0;
    return base * this.shapeK(a + 0.12 * Math.sin(z * 0.03)) + 13 * (vnoise(c * 1.3 + 5, s * 1.3 + 5 + z * 0.012, n) - 0.5) + 7 * (vnoise(c * 4 + 9 + z * 0.018, s * 4 + 9, n + 1) - 0.5)
      + 2.4 * (vnoise(c * 13 + z * 0.07, s * 13, n + 2) - 0.5) + 1.3 * st.strata * Math.sin(z * 0.42 + 5 * vnoise(c * 2, s * 2, n + 3))
      + st.columns * 1.1 * Math.abs(Math.sin(a * 18 + 1.2 * vnoise(c * 3, s * 3 + z * 0.03, n + 7)))
      - 2.2 * st.strata * ss(0.55, 0.7, (z / 11 + vnoise(c * 1.7, s * 1.7, n + 8) * 2) % 1) + terr;
  }
  Rw(x, y, z = 60) { return this.RwA(Math.atan2(y - this.O.y, x - this.O.x), z); }
  _rawFloor(x, y) {
    const dx = x - this.O.x, dy = y - this.O.y, n = this.ns, t = Math.hypot(dx, dy) / this.RwA(Math.atan2(dy, dx), 0);
    const ridge = Math.pow(1 - Math.abs(2 * vnoise(dx * 0.035, dy * 0.035, n + 4) - 1), 3);
    const mounds = 14 * fbm(dx * 0.016, dy * 0.016, 4, n) - 7, bumps = 2.6 * Math.pow(vnoise(dx * 0.11, dy * 0.11, n + 5), 2) - 0.8;
    const zone = vnoise(dx * 0.011 + 7, dy * 0.011, n + 6);
    let h = mounds + 8 * ridge + bumps;
    const tw = this.style.terrace * ss(0.5, 0.66, zone);
    if (tw > 0) { const q = h / 2.6, f = q - Math.floor(q); h = lerp(h, (Math.floor(q) + ss(0.7, 0.95, f)) * 2.6, tw); }
    h -= 8 * Math.pow(ss(0.6, 0.82, vnoise(dx * 0.05, dy * 0.05, n + 9)), 1.5) * (1 - ss(0.32, 0.46, zone));
    h += 3 * Math.pow(ss(0.7, 0.95, vnoise(dx * 0.22, dy * 0.22, n + 10)), 2) * ss(0.38, 0.5, zone) * (1 - ss(0.55, 0.66, zone));
    return h + 22 * Math.pow(ss(0.6, 1.02, t), 1.7);
  }
  floorZ(x, y) {
    let h = this._baseFloor(x, y);
    for (const q of this.holes) { const d = Math.hypot(x - q.x, y - q.y); if (d < q.r) h -= q.d * (0.5 + 0.5 * Math.cos(Math.PI * d / q.r)); }
    return h;
  }
  _baseFloor(x, y) {
    let h = this._rawFloor(x, y);
    const L = this.lake;
    if (L) { const d = Math.hypot(x - L.x, y - L.y) / L.r, w = 1 + 0.25 * (vnoise(x * 0.06, y * 0.06, this.ns + 40) - 0.5); if (d < 1.3 * w) h = lerp(h, L.level - 4.5 + 3 * d * d, ss(1.3 * w, 0.85 * w, d)); }
    return h;
  }
  waterZ(x, y) { const L = this.lake; return L && Math.hypot(x - L.x, y - L.y) < L.r * 1.5 && this._baseFloor(x, y) < L.level ? L.level : -1e9; }
  // ---------------------------------------------------------------- digging down from the floor
  canDigAt(x, y) {
    if (this.wet(x, y)) return 'Too wet to dig.';
    if (this.stems.some((s) => Math.hypot(x - s.x, y - s.y) < s.r * (1 + s.fl) + 1.2)) return 'Too close to the stem.';
    if (this.col.near(x, y, 3).some((c) => Math.hypot(x - c[0], y - c[1]) < c[2] + 0.8)) return 'Too rocky. Try open ground.';
    return true;
  }
  digDepth(x, y) { return this._baseFloor(x, y) - this.floorZ(x, y); }
  digAt(x, y, r, dz) {
    this.holes.push({ x, y, r, d: dz });
    const F = this.floorG; if (!F) return;
    const pos = F.geo.attributes.position, col = F.geo.attributes.color, R2 = r * 1.1;
    const i0 = Math.max(0, Math.floor((x - R2 - F.x0) / F.G)), i1 = Math.min(F.n - 1, Math.ceil((x + R2 - F.x0) / F.G));
    const j0 = Math.max(0, Math.floor((y - R2 - F.y0) / F.G)), j1 = Math.min(F.n - 1, Math.ceil((y + R2 - F.y0) / F.G));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = j * F.n + i, vx = F.x0 + i * F.G, vy = F.y0 + j * F.G, d = Math.hypot(vx - x, vy - y);
      if (d > R2) continue;
      pos.setZ(k, this.floorZ(vx, vy));
      const w = 0.35 * (1 - d / R2); col.setXYZ(k, lerp(col.getX(k), 0.09, w), lerp(col.getY(k), 0.06, w), lerp(col.getZ(k), 0.05, w));
    }
    pos.needsUpdate = col.needsUpdate = true; F.geo.computeVertexNormals();
  }
  wet(x, y) { return this.waterZ(x, y) > this.floorZ(x, y) - 0.2; }
  // ---------------------------------------------------------------- the route down
  _clash(p, skip) {
    for (const q of this.plats) {
      if (q === skip) continue;
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d < q.r + p.r + 0.6 && Math.abs(q.z - p.z) < 4.2) return true;
      if (q.kind === 'fungus' && p.z < q.z - 2 && d < q.r * 0.35 + p.r + 0.5) return true;   // into its stem
      if (p.kind === 'fungus' && q.z < p.z - 2 && d < p.r * 0.35 + q.r + 0.5) return true;
    }
    for (const s of this.stems) if (s.pillar && Math.hypot(s.x - p.x, s.y - p.y) < s.r + p.r * 0.5) return true;
    return false;
  }
  _inside(p, pad = 2) { const a = Math.atan2(p.y - this.O.y, p.x - this.O.x), r = Math.hypot(p.x - this.O.x, p.y - this.O.y); return r < this.RwA(a, p.z) - p.r - pad && r < this.RwA(a, p.z - 10) - p.r - pad; }
  _link(up, low, main = true) { this.vines.push(this._vine(up, low)); if (main) this.chain.push(low); }
  _cap(x, y, z, r, extra = {}) { return { x, y, z, r, kind: 'fungus', hue: pick(this.R, this.hues), thick: 1.4, ...extra }; }
  _layout(R) {
    const O = this.O, TOP = this.TOP;
    const a0 = this.shape === 'rift' ? this.a0 + (R() < 0.5 ? 0 : Math.PI) + (R() - 0.5) * 0.5 : R() * TAU, zl = TOP - 5;
    const rl = this.RwA(a0, zl) - 4.5;
    const ledge = this.ledge = { x: O.x + Math.cos(a0) * rl, y: O.y + Math.sin(a0) * rl, z: zl, r: 6, kind: 'ledge', thick: 5 };
    this.plats.push(ledge); this.chain.push(ledge);
    this.dir = R() < 0.5 ? 1 : -1;
    let cur = ledge;
    if (this.route === 'spiral') { cur = this._wall(cur, TOP * 0.46, R); cur = this._spiral(cur, R); }
    else if (this.route === 'grove') { cur = this._wall(cur, TOP * 0.78, R); cur = this._grove(cur, R); }
    else if (this.route === 'pillars') { cur = this._wall(cur, TOP * 0.82, R); cur = this._pillars(cur, R); cur = this._spiral(cur, R); }
    else { cur = this._trail(cur, TOP * 0.38, R); cur = this._spiral(cur, R); }
    // the last step: a vine to the floor
    const a = Math.atan2(O.y - cur.y, O.x - cur.x);
    const fv = this._vine(cur, { x: cur.x + Math.cos(a) * (cur.r + 2), y: cur.y + Math.sin(a) * (cur.r + 2), z: 0, r: 1 });
    fv.z0 = this.floorZ(fv.hx, fv.hy); this.vines.push(fv);
    this.last = cur;
    this._extras(R);
  }
  // shelf fungi clinging to the wall, stepping down and around
  _wall(cur, zStop, R) {
    const O = this.O; let guard = 0;
    while (cur.z > zStop && guard++ < 60) {
      const r2 = 3.6 + R() * 2.6, z = cur.z - (3.2 + R() * 2.1), d = cur.r + r2 - (0.9 + R() * 1.1);
      let ca = Math.atan2(cur.y - O.y, cur.x - O.x), step = d / Math.max(12, Math.hypot(cur.x - O.x, cur.y - O.y)), p = null;
      for (let it = 0; it < 4; it++) {
        const na = ca + this.dir * step, rc = this.RwA(na, z) - r2 * 0.25;
        p = { x: O.x + Math.cos(na) * rc, y: O.y + Math.sin(na) * rc, z, r: r2, kind: 'bracket', hue: pick(R, this.hues), thick: r2 * 0.4 };
        const got = Math.hypot(p.x - cur.x, p.y - cur.y); step *= d / Math.max(0.5, got);
      }
      this.plats.push(p); this._link(cur, p); cur = p;
    }
    return cur;
  }
  _capOK(p, from) { return !this._clash(p, from) && this._inside(p, 2.5); }
  // towering caps spiralling in and down to the floor
  _spiral(cur, R) {
    const O = this.O; let guard = 0, n0 = this.chain.length;
    const fl = (x, y) => Math.max(this.floorZ(x, y), this.waterZ(x, y));
    while (guard++ < 90) {
      const r2 = 4.4 + R() * 3.8, ov = 0.9 + R() * 1.3, d = cur.r + r2 - ov;
      let p = null;
      for (let tries = 0; tries < 10; tries++) {
        const rx = cur.x - O.x, ry = cur.y - O.y, rr = Math.hypot(rx, ry) || 1;
        let tx = -ry / rr * this.dir, ty = rx / rr * this.dir;
        const want = this.RwA(Math.atan2(ry, rx), cur.z) * (0.42 + 0.14 * Math.sin(this.chain.length * 0.8)), pull = clamp((want - rr) / 12, -0.85, 0.85);
        tx += rx / rr * pull; ty += ry / rr * pull;
        if (this.lake) { const lx = cur.x - this.lake.x, ly = cur.y - this.lake.y, ld = Math.hypot(lx, ly) || 1; if (ld < this.lake.r * 1.8) { tx += lx / ld * 0.8; ty += ly / ld * 0.8; } }
        const jit = (R() - 0.5) * (0.7 + tries * 0.25), c = Math.cos(jit), s = Math.sin(jit), L = Math.hypot(tx, ty);
        const ux = (tx * c - ty * s) / L, uy = (tx * s + ty * c) / L, x = cur.x + ux * d, y = cur.y + uy * d;
        const z = Math.max(cur.z - (3 + R() * 2.5), Math.min(cur.z - 0.6, fl(x, y) + 3.4));
        p = this._cap(x, y, z, r2);
        if (this._capOK(p, cur)) break;
      }
      if (p.z - this.floorZ(p.x, p.y) < 4.6 && !this.wet(p.x, p.y)) break;   // close enough: the last vine reaches the floor
      this.plats.push(p); this._link(cur, p); cur = p;
    }
    return cur;
  }
  // a forest of towering caps: side branches split off and end in caches
  _grove(cur, R) {
    const O = this.O; let guard = 0;
    const branch = (from, depth, isMain) => {
      let c = from;
      for (let step = 0; step < 60 && guard++ < 260; step++) {
        const r2 = 3.8 + R() * 3.6, d = c.r + r2 - (0.8 + R() * 1.4);
        let p = null;
        for (let tries = 0; tries < 14; tries++) {
          const toC = Math.atan2(O.y - c.y, O.x - c.x), a = toC + (R() - 0.5) * (isMain ? 2.6 : 3.6);
          const x = c.x + Math.cos(a) * d, y = c.y + Math.sin(a) * d, z = c.z - (2.6 + R() * 2.8);
          const q = this._cap(x, y, Math.max(z, Math.max(this.floorZ(x, y), this.waterZ(x, y)) + 3.2), r2);
          if (this._capOK(q, c) && q.z < c.z - 0.8) { p = q; break; }
        }
        if (!p) return c;
        this.plats.push(p); this._link(c, p, isMain); c = p;
        if (isMain && R() < 0.3 && depth < 3) branch(c, depth + 1, false);
        if (!isMain && step > 2 + R() * 3) { if (R() < 0.5) p.chest = true; return c; }
        if (p.z - this.floorZ(p.x, p.y) < 4.8 && !this.wet(p.x, p.y)) return c;
      }
      return c;
    };
    const end = branch(cur, 0, true);
    // a grove that stalled high up hands over to the spiral
    return end.z - this.floorZ(end.x, end.y) > 6 ? this._spiral(end, R) : end;
  }
  // stone pillars rise floor to roof; brackets spiral down each, and stone arches bridge between them
  _pillars(cur, R) {
    const O = this.O, k = 3 + Math.floor(R() * 2), list = [];
    const ca = Math.atan2(cur.y - O.y, cur.x - O.x);
    for (let i = 0; i < k; i++) {
      const a = ca + this.dir * (0.55 + i * (TAU * 0.8 / k)), rr = this.rBot * (0.3 + R() * 0.1) * this.shapeK(a);
      const pl = { x: O.x + Math.cos(a) * rr, y: O.y + Math.sin(a) * rr, r: 5 + R() * 3 };
      if (list.some((q) => Math.hypot(q.x - pl.x, q.y - pl.y) < q.r + pl.r + 14)) continue;
      list.push(pl);
    }
    for (const pl of list) this.stems.push({ x: pl.x, y: pl.y, r: pl.r, top: this.CEIL + 10, bot: -40, lx: 0, ly: 0, fl: 0, pillar: true });
    const fl0 = Math.max(...list.map((q) => this.floorZ(q.x, q.y))) + 20, per = Math.max(4, (cur.z - fl0) / Math.max(1, list.length));
    for (let i = 0; i < list.length; i++) {
      const pl = list[i];
      // an arch from where we stand to the pillar
      const a = Math.atan2(cur.y - pl.y, cur.x - pl.x), ex = pl.x + Math.cos(a) * (pl.r + 2.4), ey = pl.y + Math.sin(a) * (pl.r + 2.4);
      cur = this._bridge(cur, ex, ey, Math.max(cur.z - 1.5 - R() * 2, this.floorZ(ex, ey) + 8), R);
      // brackets spiralling down the pillar
      const zStop = Math.max(this.floorZ(pl.x, pl.y) + 6, i === list.length - 1 ? this.floorZ(pl.x, pl.y) + 20 : cur.z - per);
      let ang = a, guard = 0;
      while (cur.z > zStop && guard++ < 40) {
        const r2 = 3.2 + R() * 1.6, rc = pl.r + r2 * 0.55, d = cur.r + r2 - (0.8 + R() * 0.9);
        ang += this.dir * 2 * Math.asin(clamp(d / (2 * rc), 0, 1));
        const p = { x: pl.x + Math.cos(ang) * rc, y: pl.y + Math.sin(ang) * rc, z: cur.z - (2.8 + R() * 2), r: r2, kind: 'bracket', hue: pick(R, this.hues), thick: r2 * 0.4 };
        this.plats.push(p); this._link(cur, p); cur = p;
      }
    }
    return cur;
  }
  _bridge(from, ex, ey, ez, R) {
    const a = Math.atan2(ey - from.y, ex - from.x), sx = from.x + Math.cos(a) * from.r * 0.6, sy = from.y + Math.sin(a) * from.r * 0.6, sz = from.z;
    const L = Math.hypot(ex - sx, ey - sy), n = Math.max(3, Math.ceil(L / 1.25)), decks = [];
    for (let k = 1; k < n; k++) {
      const t = k / n, z = lerp(sz, ez, t) + 1.2 * Math.sin(t * Math.PI) * ss(10, 20, L);
      const d = { x: lerp(sx, ex, t), y: lerp(sy, ey, t), z, r: 1.9, kind: 'deck', thick: 1.4 + 2.4 * (1 - Math.sin(t * Math.PI)) };
      this.plats.push(d); decks.push(d);
    }
    const end = { x: ex, y: ey, z: ez, r: 3.2, kind: 'bracket', hue: pick(R, this.hues), thick: 2.2 };
    this.plats.push(end); this.chain.push(end);
    (this.bridges ||= []).push(decks);
    return end;
  }
  // a path cut into the wall, stepping down; gaps between its runs are crossed by caps or short drops
  _trail(cur, zStop, R) {
    const O = this.O; let guard = 0, a = Math.atan2(cur.y - O.y, cur.x - O.x) + this.dir * 5 / this.RwA(0, cur.z), z = cur.z - 0.3;
    this.trailRuns = [];
    while (z > zStop && guard++ < 40) {
      const runL = 22 + R() * 18, slope = 0.12 + R() * 0.06, run = [];
      for (let s = 0; s < runL; s += 1.35) {
        const rc = this.RwA(a, z) - 1.9;
        a += this.dir * 1.35 / Math.max(10, rc); z -= 1.35 * slope;
        const d = { x: O.x + Math.cos(a) * rc, y: O.y + Math.sin(a) * rc, z, r: 2.0, kind: 'deck', thick: 1.8 };
        this.plats.push(d); run.push(d);
      }
      this.trailRuns.push(run);
      const end = run[run.length - 1];
      this.chain.push(run[0]);
      // the gap: a drop onto a shelf below the next run, or a cap to hop across
      if (R() < 0.5) {
        a += this.dir * 3.6 / Math.max(10, this.RwA(a, z)); z = end.z - (2.6 + R() * 1.6);
        const rc = this.RwA(a, z) - 2.6, p = { x: O.x + Math.cos(a) * rc, y: O.y + Math.sin(a) * rc, z, r: 2.8, kind: 'bracket', hue: pick(R, this.hues), thick: 1.4 };
        this.plats.push(p); this._link(end, p); cur = p; z -= 0.2;
      } else {
        const rc = this.RwA(a, end.z) - 6.5, aa = a + this.dir * 6.5 / Math.max(10, rc);
        const p = this._cap(O.x + Math.cos(aa) * rc, O.y + Math.sin(aa) * rc, end.z - 1.6, 3.3);
        this.plats.push(p); this._link(end, p); cur = p; z = p.z - (2.4 + R() * 1.4); a = aa + this.dir * 6.5 / Math.max(10, rc);
        const p2 = { x: O.x + Math.cos(a) * (this.RwA(a, z) - 2.6), y: O.y + Math.sin(a) * (this.RwA(a, z) - 2.6), z, r: 2.8, kind: 'bracket', hue: pick(R, this.hues), thick: 1.4 };
        this.plats.push(p2); this._link(p, p2); cur = p2; z -= 0.2;
      }
      if (R() < 0.35) this.dir *= -1;   // switchback
    }
    return cur;
  }
  // side caches, bounce caps and wild fungi off the route
  _extras(R) {
    const O = this.O, TOP = this.TOP, main = this.chain.filter((p) => p.kind === 'fungus' || p.kind === 'bracket');
    if (this.weird >= 2) this._skyPaths(R, main);
    for (let k = 0; k < 3 + Math.min(4, this.layer - 1); k++) {
      const base = main[2 + Math.floor(R() * Math.max(1, main.length - 3))];
      if (!base) break;
      for (let tries = 0; tries < 14; tries++) {
        const a = R() * TAU, r2 = 2.4 + R() * 1.2, dd = base.r + r2 + 1.2 + R() * 1.2;
        // every other cache sits above a bounce cap: you need the spring to reach it
        const high = k % 2 === 1, p = this._cap(base.x + Math.cos(a) * dd, base.y + Math.sin(a) * dd, base.z + (high ? 2.6 + R() * 1.0 : -0.4 - R() * 1.2), r2, { chest: true, thick: 1 });
        if (!this._inside(p, 1.5) || this._clash(p, base)) continue;
        if (high) {
          const bx = lerp(base.x, p.x, 0.5) + Math.cos(a + 1.57) * 4.2, by = lerp(base.y, p.y, 0.5) + Math.sin(a + 1.57) * 4.2;
          const b = this._cap(bx, by, base.z - 1.0, 2.2, { bounce: true, hue: [1.0, 0.35, 0.75] });
          if (this._clash(b, base) || !this._inside(b, 1.5) || Math.hypot(b.x - p.x, b.y - p.y) > p.r + b.r + 2.5) continue;
          this.plats.push(b);
        }
        this.plats.push(p); if (!high) this.vines.push(this._vine(base, p)); break;
      }
    }
    // lone bounce caps near the foot of the route: a quick way back up onto it
    for (let k = 0; k < 2; k++) {
      const s = main[Math.floor(main.length * (0.8 + 0.18 * R()))]; if (!s) continue;
      const a = R() * TAU, x = s.x + Math.cos(a) * (s.r + 4), y = s.y + Math.sin(a) * (s.r + 4), fz = this.floorZ(x, y);
      const b = this._cap(x, y, fz + 2.2, 2.4, { bounce: true, hue: [1.0, 0.35, 0.75] });
      if (!this.wet(x, y) && this._inside(b, 1) && !this._clash(b, null)) this.plats.push(b);
    }
    for (let k = 0; k < 16; k++) {
      const wall = k < 9, a = R() * TAU;
      let p;
      if (wall) { const r2 = 2.4 + R() * 3, z = 26 + R() * (TOP - 40), rc = this.RwA(a, z) - r2 * 0.25; p = { x: O.x + Math.cos(a) * rc, y: O.y + Math.sin(a) * rc, z, r: r2, kind: 'bracket', hue: pick(R, this.hues), thick: r2 * 0.4, wild: true }; if (z < this.floorZ(p.x, p.y) + 5) continue; }
      else { const rr = Math.sqrt(R()) * this.rBot * 0.7, x = O.x + Math.cos(a) * rr, y = O.y + Math.sin(a) * rr; p = this._cap(x, y, this.floorZ(x, y) + 9 + R() * 40, 3.5 + R() * 4.5, { wild: true }); if (!this._inside(p, 2) || this.wet(x, y)) continue; }
      if (this.plats.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < q.r + p.r + 2 && Math.abs(q.z - p.z) < 9) || this._clash(p, null)) continue;
      this.plats.push(p);
    }
  }
  // stepping stones of floating rock that climb away from the route to a cache in the air
  _skyPaths(R, main) {
    const n = 1 + Math.floor(this.weird / 2);
    for (let k = 0; k < n; k++) {
      let cur = main[1 + Math.floor(R() * Math.max(1, main.length - 2))]; if (!cur) return;
      const steps = 2 + Math.floor(R() * 3); let a = R() * TAU;
      for (let i = 0; i < steps; i++) {
        let p = null;
        for (let tries = 0; tries < 12 && !p; tries++) {
          const r2 = 2.2 + R() * 1.4, aa = a + (R() - 0.5) * 1.6, dd = cur.r + r2 + 1.0 + R() * 0.8;
          const q = { x: cur.x + Math.cos(aa) * dd, y: cur.y + Math.sin(aa) * dd, z: cur.z + 0.6 + R() * 0.7, r: r2, kind: 'float', thick: 1.6 + R() * 1.4, hue: pick(R, this.hues) };
          if (this._inside(q, 1.5) && !this._clash(q, cur) && q.z - q.thick > this.floorZ(q.x, q.y) + 1.5 && q.z < this.TOP - 6) { p = q; a = aa; }
        }
        if (!p) break;
        if (i === steps - 1) { p.chest = true; p.pearl = k === 0; }
        this.plats.push(p); cur = p;
      }
    }
  }
  _vine(up, low) {
    const a = Math.atan2(low.y - up.y, low.x - up.x), rr = up.r - 0.35, x = up.x + Math.cos(a) * rr, y = up.y + Math.sin(a) * rr;
    return { x, y, hx: x + Math.cos(a) * 0.55, hy: y + Math.sin(a) * 0.55, z0: low.z, z1: up.z, top: up, low, away: a };
  }
  // platforms into a coarse grid, so the ground and ceiling only look at what is near
  _index() {
    const C = 10, grid = this.pgrid = new Map(), F = fungusModel(this.g.assets);
    for (const p of this.plats) {
      if (p.kind === 'fungus') p.s = (p.r * 2) / (F.RC * 2) * 1.05;
      for (let i = Math.floor((p.x - p.r) / C); i <= Math.floor((p.x + p.r) / C); i++)
        for (let j = Math.floor((p.y - p.r) / C); j <= Math.floor((p.y + p.r) / C); j++) { const k = i * 100003 + j; (grid.get(k) || grid.set(k, []).get(k)).push(p); }
    }
    // vine ends: the real rim height of the cap or shelf above, and the surface below
    for (const v of this.vines) {
      v.z1 = this._surf(v.top, Math.hypot(v.x - v.top.x, v.y - v.top.y));
      if (v.low && v.low.kind) v.z0 = Math.max(this.floorZ(v.hx, v.hy), this.ground(v.hx, v.hy, v.low.z + 0.2));
    }
    // a step you can jump up needs no vine
    this.vines = this.vines.filter((v) => v.z1 - v.z0 > 1.3);
  }
  _near(x, y) { return this.pgrid.get(Math.floor(x / 10) * 100003 + Math.floor(y / 10)) || []; }
  // walking surface of a platform at distance d from its centre
  _surf(p, d) {
    if (d >= p.r) return -1e9;
    if (p.kind === 'fungus') { const F = fungusModel(this.g.assets); return p.z - p.s * (1 - capZ(F, d / p.s)); }
    if (p.kind === 'bracket') return p.z + 0.12 * (1 - (d / p.r) ** 2);
    return p.z;
  }
  _under(p, d) {
    if (d >= p.r * 0.95) return 1e9;
    if (p.kind === 'fungus') { const F = fungusModel(this.g.assets); return d < p.s * F.stemR * 1.3 ? 1e9 : p.z - p.s * (1 - F.under); }
    return p.z - p.thick;
  }
  // ---------------------------------------------------------------- build
  _build(R) {
    const g = this.g, A = g.assets, O = this.O, root = this.root, TOP = this.TOP, ns = this.ns, st = this.style;
    // walls
    const SEG = 176, ROWS = 84, z0 = -8, z1 = this.CEIL + 2, pos = [], col = [], idx = [], uvs = [];
    for (let r = 0; r <= ROWS; r++) for (let s = 0; s <= SEG; s++) {
      const a = s / SEG * TAU, z = z0 + (z1 - z0) * r / ROWS, rad = this.RwA(a, z) + 0.4;
      pos.push(O.x + Math.cos(a) * rad, O.y + Math.sin(a) * rad, z); uvs.push(s / SEG * TAU * 62 / 5, z / 5);
      const v = vnoise(Math.cos(a) * 6 + 3, Math.sin(a) * 6 + z * 0.05, ns + 5), band = 0.5 + 0.5 * Math.sin(z * 0.55 + v * 4);
      const vein = ss(0.8, 0.86, vnoise(Math.cos(a) * 20 + z * 0.1, Math.sin(a) * 20, ns + 6)), h = this.hues[(s * 7 + r * 3) % 3];
      const wet = ss(0.6, 0.8, vnoise(Math.cos(a) * 9, Math.sin(a) * 9 + z * 0.02, ns + 13)), moss = ss(0.7, 0.8, vnoise(Math.cos(a) * 4 + z * 0.04, Math.sin(a) * 4, ns + 14)) * (1 - ss(20, 60, z));
      let c = mix3(st.rock, st.alt, band * 0.7 + v * 0.3);
      c = mix3(c, c.map((q) => q * 0.55), wet * 0.7);
      c = mix3(c, st.moss, moss * 0.6);
      col.push(c[0] + vein * h[0] * 0.5, c[1] + vein * h[1] * 0.5, c[2] + vein * h[2] * 0.5);
      if (r < ROWS && s < SEG) { const k = r * (SEG + 1) + s; idx.push(k, k + SEG + 1, k + 1, k + 1, k + SEG + 1, k + SEG + 2); }
    }
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); wg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); wg.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    wg.setIndex(idx); wg.computeVertexNormals();
    const walls = own(new THREE.Mesh(wg, vcMat(g, 1.2))); walls.receiveShadow = true; walls.frustumCulled = false; root.add(walls);
    // floor
    const ext = this.rBot * 1.6 + 24, FG = 1.25, nf = Math.ceil(ext * 2 / FG) + 1, H = new Float32Array(nf * nf), fc = new Float32Array(nf * nf * 3);
    const lake = this.lake;
    for (let j = 0; j < nf; j++) for (let i = 0; i < nf; i++) {
      const x = O.x - ext + i * FG, y = O.y - ext + j * FG, k = j * nf + i, h = H[k] = this.floorZ(x, y);
      const v = vnoise(x * 0.12, y * 0.12, ns + 7) * 0.6 + vnoise(x * 0.5, y * 0.5, ns + 12) * 0.4;
      const moss = ss(0.6, 0.78, vnoise(x * 0.05, y * 0.05, ns + 8)) * (1 - ss(4, 16, h)) * (this.floorKind === 'forest' ? 1.6 : 1);
      const sl = ss(0.8, 5, Math.abs(h - this.floorZ(x + 1.5, y)) + Math.abs(h - this.floorZ(x, y + 1.5)));
      const crack = 1 - ss(0, 0.035, Math.abs(vnoise(x * 0.09, y * 0.09, ns + 15) - 0.5));
      const zone = vnoise((x - O.x) * 0.011 + 7, (y - O.y) * 0.011, ns + 6), spark = hash2(i, j, ns) > (this.floorKind === 'crystal' ? 0.97 : 0.985) ? 1 : 0;
      let c = mix3(st.rock, st.alt, v);
      c = mix3(c, [0.3, 0.28, 0.26], ss(0.38, 0.5, zone) * (1 - ss(0.55, 0.66, zone)) * 0.35);
      c = mix3(c, st.moss, clamp(moss * 0.8, 0, 1));
      if (lake) { const d = Math.hypot(x - lake.x, y - lake.y); c = mix3(c, [0.12, 0.3, 0.3], ss(lake.level + 0.6, lake.level - 0.4, h) * ss(lake.r * 1.6, lake.r * 0.9, d)); }
      c = c.map((q) => q * (1 - 0.35 * sl) * (1 - 0.55 * crack));
      const sh = this.hues[(i + j) % 3];
      fc[k * 3] = c[0] + spark * sh[0] * 0.5; fc[k * 3 + 1] = c[1] + spark * sh[1] * 0.5; fc[k * 3 + 2] = c[2] + spark * sh[2] * 0.5;
    }
    const fm = gridMesh(nf, nf, O.x - ext, O.y - ext, FG, H, fc, null, false, vcMat(g, 1.1)); root.add(fm);
    this.floorG = { geo: fm.geometry, n: nf, x0: O.x - ext, y0: O.y - ext, G: FG };
    // the glowing lake
    if (lake) {
      const lm = toonify(new THREE.MeshStandardMaterial({ color: new THREE.Color(0.02, 0.1, 0.12), emissive: new THREE.Color(this.hues[0][0] * 0.16, this.hues[0][1] * 0.16, this.hues[0][2] * 0.16), roughness: 0.1, metalness: 0.2, transparent: true, opacity: 0.86 }), { weave: 0, fade: false });
      const wm = own(new THREE.Mesh(new THREE.CircleGeometry(lake.r * 1.55, 64), lm)); wm.position.set(lake.x, lake.y, lake.level); wm.renderOrder = 6; root.add(wm); this.lakeMesh = wm;
      this.lights.push({ pos: V(lake.x, lake.y, lake.level + 4), col: this.hues[0], k: 60, dist: lake.r * 1.4 });
      const pts = [], sz = [];
      for (let k = 0; k < 400; k++) { const a = R() * TAU, d = Math.sqrt(R()) * lake.r * 1.3; pts.push([lake.x + Math.cos(a) * d, lake.y + Math.sin(a) * d, lake.level + 0.2 + R() * 2.5]); sz.push(0.05 + R() * 0.1); }
      glowCloud(root, pts, sz, [this.hues[0][0] * 1.4, this.hues[0][1] * 1.4, this.hues[0][2] * 1.4, 0.7], 0.6);
    }
    // ceiling, and the light from the hole you came through
    const cg = new THREE.CircleGeometry(this.rTop * 1.6 + 30, 64, 0, TAU), cp = cg.attributes.position;
    const cu = cg.attributes.uv, ccl = [];
    for (let i = 0; i < cp.count; i++) { cp.setZ(i, -4 * vnoise(cp.getX(i) * 0.08, cp.getY(i) * 0.08, ns + 9)); cu.setXY(i, cp.getX(i) / 5, cp.getY(i) / 5); ccl.push(...st.rock.map((q) => q * 0.4)); }
    cg.setAttribute('color', new THREE.Float32BufferAttribute(ccl, 3)); cg.rotateX(Math.PI); cg.computeVertexNormals();
    const ceil = own(new THREE.Mesh(cg, vcMat(g))); ceil.position.set(O.x, O.y, this.CEIL); root.add(ceil);
    const L = this.ledge;
    this.shaft = fxMesh(tubeGeo(1.6, 2.4, this.CEIL - L.z, 24), [1.0, 0.85, 0.6, 0.12], 0.7, root); this.shaft.position.set(L.x, L.y, L.z);
    this.lights.push({ pos: V(L.x, L.y, L.z + 5), col: [1, 0.85, 0.65], k: 22, dist: 18 });
    // stone pillars
    for (const s of this.stems) if (s.pillar) {
      const zb = this.floorZ(s.x, s.y) - 6, zt = this.CEIL + 4, Hh = zt - zb;
      const geo = new THREE.CylinderGeometry(s.r, s.r * 1.3, Hh, 28, 40).rotateX(Math.PI / 2).translate(0, 0, Hh / 2);
      const pa = geo.attributes.position, cols = [];
      for (let i = 0; i < pa.count; i++) {
        const x = pa.getX(i), y = pa.getY(i), z = pa.getZ(i), a = Math.atan2(y, x), wz = zb + z;
        const w = 1 + 0.16 * (vnoise(Math.cos(a) * 2 + wz * 0.04, Math.sin(a) * 2, ns + 30) - 0.5) + 0.05 * Math.sin(wz * 0.5) * st.strata - 0.12 * Math.sin(clamp(wz / TOP, 0, 1) * Math.PI);
        pa.setXYZ(i, x * w, y * w, z);
        const c = mix3(st.rock, st.alt, 0.5 + 0.5 * Math.sin(wz * 0.55 + 2 * vnoise(a, wz * 0.05, ns))); cols.push(...c);
      }
      geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3)); geo.computeVertexNormals();
      const uv = geo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * s.r * 1.25, pa.getZ(i) / 5);
      const m = own(new THREE.Mesh(geo, vcMat(g, 1.1))); m.position.set(s.x, s.y, zb); m.receiveShadow = true; root.add(m);
      s.r *= 0.9;
    }
    // platforms
    const rockMat = clayMaterial(mix3(st.rock, [0.2, 0.17, 0.2], 0.5), 0.95);
    const halo = this.hues.map(() => [[], []]), decks = [];
    for (const p of this.plats) {
      const hi = p.hue ? Math.max(0, this.hues.indexOf(p.hue)) : 0;
      if (p.kind === 'ledge') {
        const m = own(new THREE.Mesh(shelfGeo(p.r, p.thick, 0.22, 3), rockMat)); m.position.set(p.x, p.y, p.z); root.add(m);
        for (let k = 0; k < 7; k++) { const a = R() * TAU, d = p.r * (0.72 + R() * 0.2); A.make('rocks', root, [p.x + Math.cos(a) * d, p.y + Math.sin(a) * d, p.z - 0.25], rand(0, 360), 0.6 + R() * 0.8); }
        continue;
      }
      if (p.kind === 'float') {
        const m = own(new THREE.Mesh(shelfGeo(p.r, p.thick, 0.3, p.x * 0.3, 0.1), rockMat)); m.position.set(p.x, p.y, p.z); root.add(m);
        const moss = fxMesh(ringGeo(0, p.r * 0.9, 32), [p.hue[0] * 0.7, p.hue[1] * 0.7, p.hue[2] * 0.7, 0.5], 0.5, root); moss.position.set(p.x, p.y, p.z + 0.04);
        for (let k = 0; k < 3; k++) { const a = R() * TAU, d = R() * p.r * 0.4, st = A.make('stalag', root, [p.x + Math.cos(a) * d, p.y + Math.sin(a) * d, p.z - p.thick * 0.6], rand(0, 360), 0.8 + R() * 1.2); st.rotation.x = Math.PI; }
        this.floaters.push({ o: m, ph: R() * 9, z0: p.z, amp: 0, spin: 0 });
        halo[hi][0].push([p.x, p.y, p.z - p.thick]); halo[hi][1].push(p.r * 1.4);
        this.lights.push({ pos: V(p.x, p.y, p.z + 2), col: p.hue, k: 22, dist: 14 });
        if (p.chest) this._chest(p.x, p.y, p.z, p.pearl ? 'pearl' : 'gems', `chasm:${this.seed}:${this.layer}:${this.plats.indexOf(p)}`);
        continue;
      }
      if (p.kind === 'deck') { const dg = shelfGeo(p.r * 1.12, p.thick, 0.12, p.x * 0.1, 0, 14).translate(p.x, p.y, p.z); dg.deleteAttribute('uv'); decks.push(dg); continue; }
      if (p.kind === 'bracket') {
        const m = new THREE.Mesh(shelfGeo(p.r, p.thick, 0.16, hi + p.z, 0.12), clayMaterial([lerp(0.5, p.hue[0], 0.35), lerp(0.42, p.hue[1], 0.3), lerp(0.46, p.hue[2], 0.3)], 0.85));
        own(m); m.position.set(p.x, p.y, p.z); m.rotation.z = R() * TAU;
        m.material.emissive = new THREE.Color(p.hue[0] * 0.12, p.hue[1] * 0.12, p.hue[2] * 0.12); root.add(m);
        const gill = fxMesh(ringGeo(p.r * 0.3, p.r * 0.95, 40), [p.hue[0] * 1.6, p.hue[1] * 1.6, p.hue[2] * 1.6, 0.85], 0.6, root);
        gill.position.set(p.x, p.y, p.z - p.thick * 0.35);
        halo[hi][0].push([p.x, p.y, p.z - p.thick * 0.6]); halo[hi][1].push(p.r * 1.5);
      } else {
        const F = fungusModel(A), fz = this.floorZ(p.x, p.y) - 0.6;
        const lean = 0.03 + R() * 0.05, ld = R() * TAU;
        const { g: fg, fl } = tallFungus(A, root, p.x, p.y, p.z, p.s, fz, R() * TAU, lean, ld);
        glowify(fg, p.hue, p.bounce ? 0.75 : p.chest ? 0.55 : 0.34);
        if (p.bounce) p.node = fg;
        const Ls = lean * (p.z - p.s * (1 - STEM_TOP) - fz);
        this.stems.push({ x: p.x, y: p.y, r: p.s * F.stemR, fl, top: p.z - p.s * (1 - F.under), bot: fz, lx: Math.cos(ld) * Ls, ly: Math.sin(ld) * Ls });
        halo[hi][0].push([p.x, p.y, p.z - p.s * 0.45]); halo[hi][1].push(p.r * 1.7);
      }
      if (!p.wild) this.lights.push({ pos: V(p.x, p.y, p.z - 1.6), col: p.hue, k: p.bounce ? 40 : 34, dist: 26 });
      if (p.chest) this._chest(p.x, p.y, this._surf(p, 0), p.pearl ? 'pearl' : 'gems', `chasm:${this.seed}:${this.layer}:${this.plats.indexOf(p)}`);
    }
    if (decks.length) {
      const m = own(new THREE.Mesh(mergeGeometries(decks), rockMat)); m.receiveShadow = true; m.castShadow = true; root.add(m);
      // little glowing crystals along the trail and the arches
      const runs = [...(this.trailRuns || []), ...(this.bridges || [])];
      for (const run of runs) for (let k = 3; k < run.length; k += 9) { const d = run[k], c = this.hues[k % 3], a = R() * TAU; glowify(A.make('crystal', root, [d.x + Math.cos(a) * 1.3, d.y + Math.sin(a) * 1.3, d.z - 0.1], rand(0, 360), 0.5 + R() * 0.25), c, 1.6); this.lights.push({ pos: V(d.x, d.y, d.z + 1.2), col: c, k: 16, dist: 12 }); }
    }
    // vines
    for (const v of this.vines) buildVine(this, v, R, v.top.hue);
    // the floor: by kind
    const FK = this.floorKind, nDec = FK === 'crystal' ? 190 : FK === 'forest' ? 170 : 150;
    for (let k = 0; k < nDec; k++) {
      const a = R() * TAU, r = Math.sqrt(R()) * (this.rBot - 6), sk = this.shapeK(a), x = O.x + Math.cos(a) * r * sk, y = O.y + Math.sin(a) * r * sk, z = this.floorZ(x, y);
      if (this.wet(x, y) || this.stems.some((s) => Math.hypot(s.x - x, s.y - y) < s.r + 2)) continue;
      if (Math.hypot(x - O.x, y - O.y) > this.RwA(a, z) - 3) continue;
      if (this.vines.some((v) => Math.hypot(v.hx - x, v.hy - y) < 5)) continue;   // keep the vine feet clear
      const hue = this.hues[k % 3], hi = k % 3;
      const roll = FK === 'crystal' ? [0, 0, 0, 1, 2, 3][k % 6] : FK === 'forest' ? [3, 3, 3, 1, 2, 0][k % 6] : k % 5;
      if (roll === 0) { glowify(this.prop('crystal', x, y, z - 0.3, (2.4 + R() * 4) * (FK === 'crystal' ? 1.3 : 1)), hue, 1.3); halo[hi][0].push([x, y, z + 2]); halo[hi][1].push(4); if (FK === 'crystal' && k % 12 === 0) this.lights.push({ pos: V(x, y, z + 4), col: hue, k: 30, dist: 20 }); }
      else if (roll === 1) this.prop('stalag', x, y, z - 0.5, 2.5 + R() * 6);
      else if (roll === 2) this.prop('rocks', x, y, z - 0.6, 2 + R() * 3.5);
      else { const m = FK === 'forest' ? 6 : 4; for (let c = 0; c < m; c++) { const fx = x + (R() - 0.5) * 5, fy = y + (R() - 0.5) * 5; glowify(A.make('fungus', root, [fx, fy, this.floorZ(fx, fy) - 0.1], rand(0, 360), (0.8 + R() * 1.6) * (FK === 'forest' ? 1.6 : 1)), hue, 0.9); } halo[hi][0].push([x, y, z + 1]); halo[hi][1].push(3); }
    }
    for (let k = 0; k < 26; k++) { const a = R() * TAU, r = Math.sqrt(R()) * this.rTop * 0.9 * this.shapeK(a), s = A.make('stalag', root, [O.x + Math.cos(a) * r, O.y + Math.sin(a) * r, this.CEIL + 1], rand(0, 360), 4 + R() * 8); s.rotation.x = Math.PI; }
    // glowing lichen on the walls: traces the size of the place in the dark
    const lich = [[], [], []], ls = [[], [], []];
    for (let k = 0; k < 1700; k++) {
      const a = R() * TAU, z = R() * TOP, h = k % 3;
      if (vnoise(Math.cos(a) * 5 + 2, Math.sin(a) * 5 + z * 0.06, ns + 11) < 0.5) continue;
      const rr = this.RwA(a, z) - 0.2; lich[h].push([O.x + Math.cos(a) * rr, O.y + Math.sin(a) * rr, z]); ls[h].push(0.12 + R() * 0.35);
    }
    this.hues.forEach((h, i) => glowCloud(root, lich[i], ls[i], [h[0] * 1.2, h[1] * 1.2, h[2] * 1.2, 0.7]));
    this.hues.forEach((h, i) => glowCloud(root, halo[i][0], halo[i][1], [h[0] * 0.5, h[1] * 0.5, h[2] * 0.5, 0.45]));
    const pts = [], seeds = [];
    for (let k = 0; k < 1600; k++) { const a = R() * TAU, r = Math.sqrt(R()) * (this.rBot - 4) * this.shapeK(a), z = R() * TOP; pts.push([O.x + Math.cos(a) * r, O.y + Math.sin(a) * r, z]); seeds.push([R(), 0.06 + R() * 0.1]); }
    this.spores = own(new THREE.Mesh(spriteGeometry(pts, seeds), glowMaterial(1.8)));
    this.spores.frustumCulled = false; this.spores.renderOrder = 20;
    const sh = this.hues[1]; this.spores.material.uniforms.tint.value.set(sh[0] * 0.8, sh[1] * 0.8 + 0.3, sh[2] * 0.8 + 0.2, 0.55); root.add(this.spores);
    this._weirdBuild(R);
    // dwellers
    for (let k = 0; k < 3 + this.layer; k++) {
      const a = R() * TAU, r = 8 + R() * this.rTop * 0.6;
      this.foes.push(new Foe(g, 'bat', O.x + Math.cos(a) * r, O.y + Math.sin(a) * r, 14 + R() * (TOP - 30), 'region'));
    }
    for (let k = 0, tries = 0; k < 2 + Math.floor(this.layer / 2) && tries < 30; tries++) {
      const a = R() * TAU, r = 4 + R() * this.rBot * 0.5, x = O.x + Math.cos(a) * r, y = O.y + Math.sin(a) * r;
      if (this.wet(x, y)) continue;
      this.foes.push(new Foe(g, 'beetle', x, y, this.floorZ(x, y), 'region')); k++;
    }
  }
  // each layer down is stranger than the last
  _weirdBuild(R) {
    const g = this.g, A = g.assets, O = this.O, root = this.root, w = this.weird, TOP = this.TOP;
    const inner = (pad = 8) => { for (let t = 0; t < 30; t++) { const a = R() * TAU, r = Math.sqrt(R()) * (this.rBot - pad) * this.shapeK(a), x = O.x + Math.cos(a) * r, y = O.y + Math.sin(a) * r, z = this.floorZ(x, y) + 12 + R() * (TOP - 30); if (Math.hypot(x - O.x, y - O.y) < this.RwA(a, z) - pad) return [x, y, z]; } return null; };
    // layer 2+: crystals hang in the air, turning slowly
    if (w >= 1) for (let k = 0; k < 18 + 8 * w; k++) {
      const q = inner(); if (!q) continue; const col = this.hues[k % 3];
      const o = glowify(A.make('crystal', root, q, rand(0, 360), 1.2 + R() * 2.6), col, 0.45); o.rotation.x = R() * 3; o.rotation.y = R() * 3;
      this.floaters.push({ o, ph: R() * 9, z0: q[2], amp: 0.8 + R() * 1.4, spin: (R() - 0.5) * 0.6 });
    }
    // layer 4+: the walls watch you
    if (w >= 3) {
      const white = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.5, 1.2), toneMapped: false }), dark = new THREE.MeshBasicMaterial({ color: 0x050208 });
      const iris = new THREE.MeshBasicMaterial({ color: new THREE.Color(this.hues[1][0] * 1.8, this.hues[1][1] * 1.8, this.hues[1][2] * 1.8), toneMapped: false });
      const eg = new THREE.SphereGeometry(1, 20, 14), pg = new THREE.SphereGeometry(0.3, 14, 10), ig = new THREE.SphereGeometry(0.5, 14, 10);
      for (let k = 0; k < 6 + 3 * (w - 3); k++) {
        const a = R() * TAU, z = 14 + R() * (TOP - 24), rr = this.RwA(a, z) - 0.6, s = 0.9 + R() * 1.6;
        for (const side of [-1, 1]) {
          const aa = a + side * (s * 1.4) / rr, e = new THREE.Group(); e.position.set(O.x + Math.cos(aa) * rr, O.y + Math.sin(aa) * rr, z); e.scale.setScalar(s); root.add(e);
          e.add(own(new THREE.Mesh(eg, white)));
          const look = new THREE.Group(); look.rotation.order = 'ZYX'; e.add(look);
          const ir = own(new THREE.Mesh(ig, iris)); ir.position.x = 0.52; look.add(ir); const pu = own(new THREE.Mesh(pg, dark)); pu.position.x = 0.74; look.add(pu);
          this.eyes.push({ e, look, ph: R() * 20, s });
        }
        this.lights.push({ pos: V(O.x + Math.cos(a) * (rr - 3), O.y + Math.sin(a) * (rr - 3), z), col: [1, 0.85, 0.6], k: 14, dist: 10 });
      }
    }
    // layer 5+: lighter gravity; fungi hang from the roof and jellies drift through the dark
    if (w >= 4) {
      for (let k = 0; k < 14; k++) { const a = R() * TAU, r = Math.sqrt(R()) * this.rTop * 0.85 * this.shapeK(a), f = glowify(A.make('fungus', root, [O.x + Math.cos(a) * r, O.y + Math.sin(a) * r, this.CEIL + 0.5], rand(0, 360), 4 + R() * 7), this.hues[k % 3], 0.7); f.rotation.x = Math.PI; }
      for (let k = 0; k < 10 + 3 * (w - 4); k++) {
        const q = inner(10); if (!q) continue;
        const o = glowify(A.make('fungus', root, q, rand(0, 360), 2 + R() * 2.5), this.hues[(k + 1) % 3], 1.2);
        this.floaters.push({ o, ph: R() * 9, z0: q[2], amp: 2.5, spin: 0.15, drift: { cx: q[0], cy: q[1], r: 4 + R() * 8, w: (R() < 0.5 ? -1 : 1) * (0.05 + R() * 0.08) }, jelly: true });
      }
    }
    // layer 6+: colour comes loose, and a vast halo turns in the middle of the dark
    if (w >= 5) {
      this.halo = fxMesh(ringGeo(this.rBot * 0.42, this.rBot * 0.45, 96), [this.hues[0][0] * 2, this.hues[0][1] * 2, this.hues[0][2] * 2, 0.8], 0.6, root);
      this.halo.position.set(O.x, O.y, TOP * 0.55); this.halo.rotation.x = 0.4;
      this.halo2 = fxMesh(ringGeo(this.rBot * 0.3, this.rBot * 0.315, 96), [this.hues[2][0] * 2, this.hues[2][1] * 2, this.hues[2][2] * 2, 0.8], 0.6, root);
      this.halo2.position.set(O.x, O.y, TOP * 0.55); this.halo2.rotation.y = 0.5;
      for (const L of this.lights) L.base = L.col;
    }
  }
  flavor() {
    return ['Long drops hurt. Vines climb back up.', 'The air glitters here.', 'Stone floats at this depth.', 'Something in the walls is watching.', 'You feel lighter down here.', 'Colour forgets itself this deep.', 'Nothing down here should be possible.'][this.weird] || 'Deeper still.';
  }
  spawn() { const L = this.ledge, a = Math.atan2(this.O.y - L.y, this.O.x - L.x); return { x: L.x + Math.cos(a) * 1.0, y: L.y + Math.sin(a) * 1.0, z: L.z + 0.05, h: Math.atan2(-Math.cos(a), Math.sin(a)) / RAD }; }
  ambient() { const k = Math.pow(0.86, this.layer - 1); return [0.07 * k + 0.012, 0.058 * k + 0.01, 0.1 * k + 0.016]; }
  fogColor() { const k = Math.pow(0.82, this.layer - 1), h = this.halo ? (this.lights.find((L) => L.base)?.col || this.hues[0]) : this.hues[0]; return [(0.022 + 0.01 * h[0]) * k + 0.004, (0.014 + 0.01 * h[1]) * k + 0.003, (0.04 + 0.012 * h[2]) * k + 0.006]; }
  fogDensity() { return (this.shape === 'crater' ? 0.009 : 0.0105) + 0.0012 * Math.min(this.layer, 10); }
  ground(x, y, z = 1e9) {
    let best = this.floorZ(x, y);
    for (const p of this._near(x, y)) { const s = this._surf(p, Math.hypot(x - p.x, y - p.y)); if (s > best && s <= z + 0.65) best = s; }
    const t = this.col.standTop(x, y, z);
    return t > best ? t : best;
  }
  ceil(x, y, z) {
    let best = this.CEIL;
    for (const p of this._near(x, y)) { const b = this._under(p, Math.hypot(x - p.x, y - p.y)); if (b > z + 0.1 && b < best) best = b; }
    return best;
  }
  _stemAt(s, z) { const u = clamp((z - s.bot) / Math.max(1, s.top - s.bot), 0, 1), w = Math.sin(u * Math.PI) * (1 - u * 0.3); return [s.x + s.lx * w, s.y + s.ly * w, s.r * (1 + s.fl * (1 - u) * (1 - u))]; }
  push(x, y, z, rad) {
    for (const s of this.stems) {
      if (z > s.top || Math.abs(x - s.x) > s.r * 2 + 12 || Math.abs(y - s.y) > s.r * 2 + 12) continue;
      const [sx, sy, sr] = this._stemAt(s, z + 0.5), dx = x - sx, dy = y - sy, d = Math.hypot(dx, dy), lim = sr + rad;
      if (d < lim && d > 1e-4) { x = sx + dx / d * lim; y = sy + dy / d * lim; }
    }
    // shelves and caps from the side: you cannot walk into the body of a platform
    for (const p of this._near(x, y)) {
      const d = Math.hypot(x - p.x, y - p.y), lim = p.r + rad * 0.5;
      if (d >= lim || d < 1e-4) continue;
      const top = this._surf(p, Math.max(0, d - rad)), und = this._under(p, Math.min(d, p.r * 0.9));
      if (und < 1e8 && z + 1.6 > und && z < top - 0.45) { x = p.x + (x - p.x) / d * lim; y = p.y + (y - p.y) / d * lim; }
    }
    [x, y] = this.col.push(x, y, rad, z);
    const dx = x - this.O.x, dy = y - this.O.y, r = Math.hypot(dx, dy), lim = this.RwA(Math.atan2(dy, dx), z + 1) - rad - 0.3;
    if (r > lim) { x = this.O.x + dx / r * lim; y = this.O.y + dy / r * lim; }
    return [x, y];
  }
  solid(x, y, z) {
    if (z < this.floorZ(x, y) + 0.2 || z > this.CEIL) return true;
    const dx = x - this.O.x, dy = y - this.O.y;
    if (Math.hypot(dx, dy) > this.RwA(Math.atan2(dy, dx), z) + 0.3) return true;
    for (const p of this._near(x, y)) { const d = Math.hypot(x - p.x, y - p.y); if (z < this._surf(p, d) + 0.1 && z > this._under(p, d) - 0.05) return true; }
    for (const s of this.stems) { if (z >= s.top) continue; const [sx, sy, sr] = this._stemAt(s, z); if (Math.hypot(x - sx, y - sy) < sr) return true; }
    return this.col.inside(x, y, z);
  }
  // a bounce cap under the player's feet: how hard it throws you up
  bounce(p) {
    for (const q of this._near(p.x, p.y)) { const d = Math.hypot(p.x - q.x, p.y - q.y); if (q.bounce && d < q.r && Math.abs(p.z - this._surf(q, d)) < 0.4) { q.squash = 1; return 17; } }
    return 0;
  }
  // where the player ends up after pulling up over the rim at the top of a vine
  mantleTo(v) { const t = v.top, a = Math.atan2(t.y - v.y, t.x - v.x), into = Math.min(1.2, t.r * 0.6), x = v.x + Math.cos(a) * into, y = v.y + Math.sin(a) * into; return V(x, y, Math.max(this._surf(t, Math.hypot(x - t.x, y - t.y)), t.z - 3)); }
  onFloor() { const p = this.g.player.pos; return p.z < this.floorZ(p.x, p.y) + 0.4 && this.g.player.onGround && !this.wet(p.x, p.y); }
  nearExit() { const p = this.g.player.pos, L = this.ledge; return Math.hypot(p.x - L.x, p.y - L.y) < L.r + 0.5 && Math.abs(p.z - L.z) < 1.2; }
  prompt() { return super.prompt() || (this.nearExit() ? (this.layer === 1 ? 'Climb back up to the island' : `Climb up to layer ${this.layer - 1}`) : null); }
  interact() { if (super.interact()) return true; if (this.nearExit()) { this.g.leaveRegion(); return true; } return false; }
  update(dt) {
    this.t += dt;
    this._updateChests(dt); this._updateFoes(dt); this._updateVines();
    this.spores.material.uniforms.env_time.value = this.t;
    const k = 0.25 + 0.1 * Math.sin(this.t * 1.7); this.shaft.material.uniforms.cs.value.set(1, 1, 1, k * 1.2);
    for (const p of this.plats) if (p.node) {
      p.squash = Math.max(0, (p.squash || 0) - dt * 2.5);
      const s = p.s, q = p.squash, w = q * Math.cos((1 - q) * 14);
      p.node.scale.set(s * (1 + 0.16 * w), s * (1 + 0.16 * w), s * (1 - 0.22 * w)); p.node.position.z = p.z - s * (1 - 0.22 * w);
    }
    if (this.lakeMesh) this.lakeMesh.material.emissiveIntensity = 1 + 0.25 * Math.sin(this.t * 0.8);
    const t = this.t;
    for (const f of this.floaters) {
      if (!f.amp) continue;
      f.o.position.z = f.z0 + Math.sin(t * 0.5 + f.ph) * f.amp;
      f.o.rotation.z += f.spin * dt;
      if (f.drift) { const a = t * f.drift.w + f.ph; f.o.position.x = f.drift.cx + Math.cos(a) * f.drift.r; f.o.position.y = f.drift.cy + Math.sin(a) * f.drift.r; }
      if (f.jelly) { f.s0 ??= f.o.scale.x; const q = Math.sin(t * 2.2 + f.ph); f.o.scale.set(f.s0 * (1 - 0.08 * q), f.s0 * (1 - 0.08 * q), f.s0 * (1 + 0.14 * q)); }
    }
    if (this.eyes.length) {
      const pp = this.g.player.pos;
      for (const E of this.eyes) {
        const ep = E.e.position, dx = pp.x - ep.x, dy = pp.y - ep.y, dz = pp.z + 1.2 - ep.z;
        E.look.rotation.set(0, -Math.atan2(dz, Math.hypot(dx, dy)), Math.atan2(dy, dx));
        const bl = ((t + E.ph) % 7) < 0.16 ? 0.08 : 1; E.e.scale.set(E.s, E.s, E.s * bl);
      }
    }
    if (this.halo) {
      this.halo.rotation.z = t * 0.05; this.halo2.rotation.z = -t * 0.08; this.halo.rotation.x = 0.4 + 0.2 * Math.sin(t * 0.1);
      const sh = (t * 0.04) % 1;
      for (const L of this.lights) if (L.base) { const b = L.base, k = sh * 3, i = Math.floor(k), f = k - i; const c = [b[(i) % 3], b[(i + 1) % 3], b[(i + 2) % 3]], d = [b[(i + 1) % 3], b[(i + 2) % 3], b[(i + 3) % 3]]; L.col = [lerp(c[0], d[0], f), lerp(c[1], d[1], f), lerp(c[2], d[2], f)]; }
    }
  }
  objective() {
    const how = { spiral: 'descend the glowing caps', grove: 'pick a way down through the fungus grove', pillars: 'cross the stone arches and spiral down the pillars', trail: 'follow the trail cut into the wall' }[this.route];
    return `Chasm layer ${this.layer}  ·  ${this.g.items.has('shovel') ? `${how}, then dig deeper from the floor` : 'find a way down'}`;
  }
}
