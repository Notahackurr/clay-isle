// Pocket regions far from the island: water-filled cave mazes behind the glowing sea-floor mouths,
// and the dig chasms under the island: layer after layer of giant glowing fungi, crystals and vines,
// each one deeper and darker. Every region keeps a way back up.
import * as THREE from 'three';
import { clamp, lerp, ss, rng, vnoise, hash2, rand } from './core.js';
import { clayMaterial, fxMesh, ringGeo, tubeGeo } from './fx.js';
import { ownMaterials } from './assets.js';
import { spriteGeometry, glowMaterial } from './look.js';
import { Foe } from './foes.js';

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

// ======================================================================= cave maze (water filled)
export class Maze extends Region {
  constructor(g, cave) {
    super(g, 'maze', 30000, 0);
    const R = rng(cave.seed || 7);
    this.cave = cave; this.water = true; this.lampPower = 80;
    const N = this.N = 7 + Math.floor(R() * 4), CELL = this.CELL = 7, W = this.WALL = 1.3, HZ = this.HZ = 6.2;
    // recursive backtracker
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
    // a few loops so it is a maze, not a corridor
    for (let k = 0; k < N; k++) {
      const i = Math.floor(R() * (N - 1)), j = Math.floor(R() * N), c = j * N + i;
      open[c] |= 1; open[c + 1] |= 4;
    }
    this.open = open;
    const dist = new Int32Array(N * N).fill(-1), q = [0]; dist[0] = 0;
    while (q.length) {
      const c = q.shift(), ci = c % N, cj = (c / N) | 0;
      for (const [dx, dy, a] of DIRS) if (open[c] & a) { const n = (cj + dy) * N + ci + dx; if (dist[n] < 0) { dist[n] = dist[c] + 1; q.push(n); } }
    }
    let end = 0; for (let c = 0; c < N * N; c++) if (dist[c] > dist[end]) end = c;
    this.end = end;
    const O = this.O, cc = (c) => V(O.x + ((c % N) + 0.5) * CELL, O.y + (((c / N) | 0) + 0.5) * CELL, 0);
    this.cellCenter = cc;
    // walls as boxes
    const boxes = this.boxes = [];
    for (let j = 0; j < N; j++) for (let i = 0; i <= N; i++) {
      const left = i > 0 ? j * N + i - 1 : -1;
      if (i === 0 || i === N || !(open[left] & 1)) { const X = O.x + i * CELL, Y = O.y + j * CELL; boxes.push([X - W / 2, Y - W / 2, X + W / 2, Y + CELL + W / 2]); }
    }
    for (let i = 0; i < N; i++) for (let j = 0; j <= N; j++) {
      const below = j > 0 ? (j - 1) * N + i : -1;
      if (j === 0 || j === N || !(open[below] & 2)) { const X = O.x + i * CELL, Y = O.y + j * CELL; boxes.push([X - W / 2, Y - W / 2, X + CELL + W / 2, Y + W / 2]); }
    }
    this.bgrid = new Map();
    for (const b of boxes) for (let i = Math.floor((b[0] - O.x) / CELL); i <= Math.floor((b[2] - O.x) / CELL); i++) for (let j = Math.floor((b[1] - O.y) / CELL); j <= Math.floor((b[3] - O.y) / CELL); j++) {
      const k = i * 1000 + j; (this.bgrid.get(k) || this.bgrid.set(k, []).get(k)).push(b);
    }
    this._build(R, dist);
  }
  _build(R, dist) {
    const g = this.g, A = g.assets, N = this.N, CELL = this.CELL, HZ = this.HZ, O = this.O, root = this.root;
    // walls: lumpy rock slabs
    const bg = new THREE.BoxGeometry(1, 1, 1, 3, 6, 4).translate(0, 0, 0.5);
    const p = bg.attributes.position;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i); p.setXYZ(i, x * (1 + 0.22 * Math.sin(y * 13 + z * 7)), y, z); }
    bg.computeVertexNormals();
    const wm = clayMaterial([0.2, 0.24, 0.3], 0.95);
    const walls = own(new THREE.InstancedMesh(bg, wm, this.boxes.length));
    const m4 = new THREE.Matrix4();
    this.boxes.forEach((b, i) => walls.setMatrixAt(i, m4.makeScale(b[2] - b[0], b[3] - b[1], HZ).setPosition((b[0] + b[2]) / 2, (b[1] + b[3]) / 2, -0.2)));
    walls.receiveShadow = true; walls.castShadow = false; root.add(walls);
    const S = N * CELL + 4;
    const floor = own(new THREE.Mesh(new THREE.PlaneGeometry(S, S, 24, 24), clayMaterial([0.42, 0.36, 0.28], 0.95)));
    const fp = floor.geometry.attributes.position;
    for (let i = 0; i < fp.count; i++) fp.setZ(i, (vnoise(fp.getX(i) * 0.4, fp.getY(i) * 0.4, 3) - 0.5) * 0.3);
    floor.geometry.computeVertexNormals();
    floor.position.set(O.x + S / 2 - 2, O.y + S / 2 - 2, 0); floor.receiveShadow = true; root.add(floor);
    const ceil = own(new THREE.Mesh(new THREE.PlaneGeometry(S, S, 8, 8), clayMaterial([0.16, 0.18, 0.24], 0.95)));
    ceil.rotation.x = Math.PI; ceil.position.set(O.x + S / 2 - 2, O.y + S / 2 - 2, HZ); root.add(ceil);
    // decor and glow
    for (let c = 0; c < N * N; c++) {
      const cen = this.cellCenter(c);
      if (R() < 0.55) A.make('kelp', root, [cen.x + rand(-2, 2), cen.y + rand(-2, 2), 0], rand(0, 360), 1.6 + R() * 1.6);
      if (R() < 0.45) A.make('stalag', root, [cen.x + rand(-2.4, 2.4), cen.y + rand(-2.4, 2.4), -0.1], rand(0, 360), 0.9 + R() * 1.2);
      if (R() < 0.35) { const s = A.make('stalag', root, [cen.x + rand(-2.4, 2.4), cen.y + rand(-2.4, 2.4), HZ + 0.1], rand(0, 360), 0.9 + R()); s.rotation.x = Math.PI; }
      if (c !== 0 && R() < 0.3) {
        const col = HUES[Math.floor(R() * HUES.length)], x = cen.x + rand(-2.2, 2.2), y = cen.y + rand(-2.2, 2.2);
        glowify(A.make('crystal', root, [x, y, -0.05], rand(0, 360), 0.9 + R() * 0.7), col, 1.4);
        this.lights.push({ pos: V(x, y, 1.6), col, k: 30, dist: 11 });
      }
    }
    // exit portal in the first cell, the prize at the far end, gems in dead ends
    const s0 = this.cellCenter(0);
    this.exit = V(s0.x, s0.y, 0);
    this.portal = fxMesh(ringGeo(0, 1.8, 40), [0.25, 1.4, 1.8, 0.8], 0.8, root); this.portal.position.set(s0.x, s0.y, 0.12);
    this.portalRing = fxMesh(ringGeo(1.6, 2.1, 48), [0.5, 2.6, 2.8, 1], 0.5, root); this.portalRing.position.set(s0.x, s0.y, 0.15);
    this.lights.push({ pos: V(s0.x, s0.y, 2), col: [0.3, 0.9, 1], k: 34, dist: 12 });
    const e = this.cellCenter(this.end);
    this._chest(e.x, e.y, 0, 'weapon', `maze:${this.cave.seed}:end`, 1.5);
    for (let c = 1; c < N * N; c++) {
      if (c === this.end) continue;
      const bits = this.open[c]; let n = 0; for (let b = 1; b < 16; b <<= 1) if (bits & b) n++;
      if (n === 1 && R() < 0.5) { const cen = this.cellCenter(c); this._chest(cen.x, cen.y, 0, 'gems', `maze:${this.cave.seed}:${c}`); }
    }
    // anglers in the far cells
    const far = [];
    for (let c = 0; c < N * N; c++) if (dist[c] > 4) far.push(c);
    for (let k = 0; k < Math.min(far.length, 2 + Math.floor(N / 3)); k++) {
      const c = far[Math.floor(R() * far.length)], cen = this.cellCenter(c);
      this.foes.push(new Foe(g, 'eel', cen.x, cen.y, 2.5, 'region'));
    }
  }
  spawn() { return { x: this.exit.x, y: this.exit.y, z: 2.4, h: 0 }; }
  ambient() { return [0.05, 0.11, 0.13]; }
  fogColor() { return [0.008, 0.045, 0.06]; }
  fogDensity() { return 0.07; }
  waterZ() { return 1e4; }
  ground() { return 0; }
  ceil() { return this.HZ; }
  _boxesNear(x, y) {
    const i = Math.floor((x - this.O.x) / this.CELL), j = Math.floor((y - this.O.y) / this.CELL), out = [];
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const bx of this.bgrid.get((i + a) * 1000 + j + b) || []) if (!out.includes(bx)) out.push(bx);
    return out;
  }
  push(x, y, z, rad) {
    for (let it = 0; it < 2; it++) for (const b of this._boxesNear(x, y)) {
      const cx = clamp(x, b[0], b[2]), cy = clamp(y, b[1], b[3]);
      let dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy);
      if (d >= rad) continue;
      if (d < 1e-5) {   // centre inside the box: leave by the shortest side
        const opts = [[b[0] - rad - x, 0], [b[2] + rad - x, 0], [0, b[1] - rad - y], [0, b[3] + rad - y]];
        opts.sort((p, q) => Math.abs(p[0] + p[1]) - Math.abs(q[0] + q[1]));
        x += opts[0][0]; y += opts[0][1];
      } else { x = cx + dx / d * rad; y = cy + dy / d * rad; }
    }
    return [x, y];
  }
  solid(x, y, z) {
    if (z < 0.15 || z > this.HZ - 0.15) return true;
    for (const b of this._boxesNear(x, y)) if (x > b[0] - 0.15 && x < b[2] + 0.15 && y > b[1] - 0.15 && y < b[3] + 0.15) return true;
    return false;
  }
  nearExit() { const p = this.g.player.pos; return Math.hypot(p.x - this.exit.x, p.y - this.exit.y) < 2.6; }
  prompt() { return super.prompt() || (this.nearExit() ? 'Swim out of the cave' : null); }
  interact() { if (super.interact()) return true; if (this.nearExit()) { this.g.leaveRegion(); return true; } return false; }
  update(dt) {
    this.t += dt;
    this._updateChests(dt); this._updateFoes(dt);
    this.portalRing.rotation.z = this.t * 0.8;
    const k = 0.7 + 0.3 * Math.sin(this.t * 2.5); this.portal.material.uniforms.cs.value.set(k, k, k, 1);
    if (Math.random() < dt * 6) { const p = this.g.player.pos; this.g.fx.sparkle(V(p.x + rand(-6, 6), p.y + rand(-6, 6), rand(0.3, 1)), [0.7, 0.95, 1], { n: 1, speed: 0.4, size: 0.08, grav: -1.2, life: [2, 3] }); }
  }
  objective() {
    const left = this.chests.filter((c) => !c.opened && c.kind === 'weapon').length;
    return left ? 'Cave maze: find the treasure at the far end' : 'Cave maze: the treasure is yours. Swim back to the portal';
  }
}

// ======================================================================= dig chasm (one layer)
export class Chasm extends Region {
  constructor(g, layer, seed) {
    super(g, 'chasm', 60000, 0);
    this.layer = layer; this.seed = seed;
    const R = this.R = rng(seed * 31 + layer * 977);
    this.TOP = 46; this.lampPower = 75 + layer * 6;
    this.rw0 = 29 + R() * 6;
    this.plats = []; this._layout(R); this._build(R);
  }
  Rw(x, y) {
    const a = Math.atan2(y - this.O.y, x - this.O.x);
    return this.rw0 + 6 * vnoise(Math.cos(a) * 1.6 + 5, Math.sin(a) * 1.6 + 5, this.seed + this.layer);
  }
  floorZ(x, y) { return 0.9 * vnoise((x - this.O.x) * 0.12, (y - this.O.y) * 0.12, this.layer) ; }
  _layout(R) {
    const O = this.O;
    const a0 = R() * TAU, rl = this.Rw(O.x + Math.cos(a0) * 30, O.y + Math.sin(a0) * 30) - 4.6;
    const ledge = { x: O.x + Math.cos(a0) * rl, y: O.y + Math.sin(a0) * rl, z: this.TOP - 4, r: 4.4, kind: 'ledge' };
    this.plats.push(ledge); this.ledge = ledge;
    let cur = ledge, dir = R() < 0.5 ? 1 : -1, guard = 0;
    const chain = [ledge];
    while (cur.z > 6.2 && guard++ < 40) {
      const r2 = 2.6 + R() * 1.6, drop = 3.0 + R() * 2.4, ov = 0.9 + R() * 0.6;
      const d = cur.r + r2 - ov;
      const rx = cur.x - O.x, ry = cur.y - O.y, rr = Math.hypot(rx, ry);
      let tx = -ry / rr * dir, ty = rx / rr * dir;              // around the cave
      const want = 16 + 6 * Math.sin(chain.length * 0.9), pull = clamp((want - rr) / 10, -0.7, 0.7);
      tx += rx / rr * pull; ty += ry / rr * pull;
      const jit = (R() - 0.5) * 0.6, c = Math.cos(jit), s = Math.sin(jit), L = Math.hypot(tx, ty);
      const ux = (tx * c - ty * s) / L, uy = (tx * s + ty * c) / L;
      const z = Math.max(cur.z - drop, 3.6);
      const nx = cur.x + ux * d, ny = cur.y + uy * d;
      const p = { x: nx, y: ny, z, r: r2, kind: 'fungus', hue: HUES[Math.floor(R() * HUES.length)] };
      this.plats.push(p); chain.push(p);
      this.vines.push(this._vine(cur, p));
      cur = p;
    }
    // last vine reaches the floor
    const fl = { x: cur.x + (cur.x - O.x) * 0.0, y: cur.y, z: this.floorZ(cur.x, cur.y), r: 0 };
    { const a = Math.atan2(O.y - cur.y, O.x - cur.x), vx = cur.x + Math.cos(a) * (cur.r + 0.15), vy = cur.y + Math.sin(a) * (cur.r + 0.15);
      this.vines.push({ x: vx, y: vy, z0: this.floorZ(vx, vy), z1: cur.z, top: cur, away: a }); }
    this.chain = chain;
    // side shelves with chests (a jump away from the main path)
    for (let k = 0; k < 2 + (this.layer > 2 ? 1 : 0); k++) {
      const base = chain[1 + Math.floor(R() * Math.max(1, chain.length - 2))];
      if (!base) break;
      for (let tries = 0; tries < 8; tries++) {
        const a = R() * TAU, r2 = 1.8 + R() * 0.8, d = base.r + r2 + 1.6 + R() * 1.2;
        const x = base.x + Math.cos(a) * d, y = base.y + Math.sin(a) * d, z = base.z - 0.5 - R() * 1.2;
        if (Math.hypot(x - O.x, y - O.y) > this.Rw(x, y) - r2 - 1) continue;
        if (this.plats.some((q) => q !== base && Math.hypot(q.x - x, q.y - y) < q.r + r2 + 1 && Math.abs(q.z - z) < 4)) continue;
        const p = { x, y, z, r: r2, kind: 'shelf', hue: HUES[Math.floor(R() * HUES.length)] };
        this.plats.push(p);
        // a vine back up for shelves below the path
        if (base.z - z > 1.2) this.vines.push(this._vine(base, p));
        p.chest = true; break;
      }
    }
  }
  _vine(up, low) {
    const a = Math.atan2(low.y - up.y, low.x - up.x), x = up.x + Math.cos(a) * (up.r + 0.15), y = up.y + Math.sin(a) * (up.r + 0.15);
    return { x, y, z0: low.z, z1: up.z, top: up, away: a };
  }
  _build(R) {
    const g = this.g, A = g.assets, O = this.O, root = this.root, TOP = this.TOP;
    const dk = Math.pow(0.86, this.layer - 1);
    // walls: an inward cylinder with lumps and glowing veins
    const SEG = 64, ROWS = 14, pos = [], col = [], idx = [];
    for (let r = 0; r <= ROWS; r++) for (let s = 0; s <= SEG; s++) {
      const a = s / SEG * TAU, z = -1 + r / ROWS * (TOP + 3), cx = O.x + Math.cos(a) * 30, cy = O.y + Math.sin(a) * 30;
      const rad = this.Rw(cx, cy) + 1.2 + 2.2 * vnoise(s * 0.6, r * 0.8, 7) + (r === 0 ? 2 : 0);
      pos.push(O.x + Math.cos(a) * rad, O.y + Math.sin(a) * rad, z);
      const v = vnoise(s * 0.35, r * 0.5, 9), vein = ss(0.78, 0.85, vnoise(s * 1.1, r * 1.3, 11));
      const hue = HUES[(s + r) % HUES.length];
      col.push(lerp(0.3, 0.46, v) + vein * hue[0] * 1.2, lerp(0.24, 0.36, v) + vein * hue[1] * 1.2, lerp(0.3, 0.44, v) + vein * hue[2] * 1.2);
      if (r < ROWS && s < SEG) { const k = r * (SEG + 1) + s; idx.push(k, k + SEG + 1, k + 1, k + 1, k + SEG + 1, k + SEG + 2); }
    }
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); wg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    wg.setIndex(idx); wg.computeVertexNormals();
    const wm = clayMaterial([1, 1, 1], 0.95); wm.vertexColors = true;
    const walls = own(new THREE.Mesh(wg, wm)); walls.receiveShadow = true; root.add(walls);
    // floor
    const fg = new THREE.CircleGeometry(this.rw0 + 10, 48, 0, TAU);
    const fp = fg.attributes.position, fc = [];
    for (let i = 0; i < fp.count; i++) {
      const x = fp.getX(i) + O.x, y = fp.getY(i) + O.y, h = this.floorZ(x, y);
      fp.setZ(i, h); const v = vnoise(x * 0.2, y * 0.2, 4); fc.push(0.2 + 0.08 * v, 0.17 + 0.06 * v, 0.2 + 0.1 * v);
    }
    fg.setAttribute('color', new THREE.Float32BufferAttribute(fc, 3)); fg.computeVertexNormals();
    const fm = clayMaterial([1, 1, 1], 0.95); fm.vertexColors = true;
    const floor = own(new THREE.Mesh(fg, fm)); floor.position.set(O.x, O.y, 0); floor.receiveShadow = true; root.add(floor);
    // ceiling with the hole you came through
    const L = this.ledge;
    const cg = new THREE.CircleGeometry(this.rw0 + 10, 48); cg.rotateX(Math.PI);
    const ceil = own(new THREE.Mesh(cg, clayMaterial([0.12, 0.1, 0.14], 0.95))); ceil.position.set(O.x, O.y, TOP + 0.5); root.add(ceil);
    this.shaft = fxMesh(tubeGeo(1.4, 1.9, TOP + 0.5 - L.z, 24), [1.0, 0.85, 0.6, 0.12], 0.7, root); this.shaft.position.set(L.x, L.y, L.z);
    this.lights.push({ pos: V(L.x, L.y, L.z + 6), col: [1, 0.85, 0.65], k: 14 * dk + 6, dist: 14 });
    // platforms
    const fb = A.box('fungus'), fw = Math.max(fb.max.x - fb.min.x, fb.max.y - fb.min.y), fh = fb.max.z - fb.min.z;
    const stemMat = clayMaterial([0.78, 0.72, 0.62], 0.9);
    for (const p of this.plats) {
      if (p.kind === 'ledge') {
        const rg = new THREE.CylinderGeometry(p.r, p.r * 0.6, 3, 18, 3).rotateX(Math.PI / 2).translate(0, 0, -1.5), rp = rg.attributes.position;
        for (let i = 0; i < rp.count; i++) { const x = rp.getX(i), y = rp.getY(i), z = rp.getZ(i), n = 1 + 0.12 * Math.sin(x * 3.1 + y * 2.3) * (z < -0.05 ? 1 : 0.3); rp.setXYZ(i, x * n, y * n, z + (z > -0.05 ? 0.12 * Math.sin(x * 2 + y * 3) : 0)); }
        rg.computeVertexNormals();
        const rock = own(new THREE.Mesh(rg, clayMaterial([0.2, 0.17, 0.2], 0.95)));
        rock.position.set(p.x, p.y, p.z); root.add(rock);
        continue;
      }
      const s = (p.r * 2) / fw * 1.05, top = fh * s;
      const cap = glowify(A.make('fungus', root, [p.x, p.y, p.z - top], rand(0, 360), s), p.hue, p.kind === 'shelf' ? 0.9 : 0.6);
      const stemTop = p.z - top + top * 0.45, sh = Math.max(0.5, stemTop - this.floorZ(p.x, p.y) + 0.3);
      const stem = own(new THREE.Mesh(new THREE.CylinderGeometry(p.r * 0.18, p.r * 0.3, sh, 10).rotateX(Math.PI / 2).translate(0, 0, sh / 2), stemMat));
      stem.position.set(p.x, p.y, stemTop - sh); root.add(stem);
      this.lights.push({ pos: V(p.x, p.y, p.z - 1.1), col: p.hue, k: 16 * dk + 6, dist: 12 });
      if (p.chest) this._chest(p.x, p.y, p.z, 'gems', `chasm:${this.seed}:${this.layer}:${this.plats.indexOf(p)}`);
    }
    // vines
    const vb = A.box('vine'), vh = vb.max.z - vb.min.z;
    for (const v of this.vines) {
      const n = Math.max(1, Math.ceil((v.z1 - v.z0) / 2.4)), seg = (v.z1 - v.z0 + 0.3) / n;
      for (let k = 0; k < n; k++) { const o = A.make('vine', root, [v.x, v.y, v.z0 + k * seg], rand(0, 360), 1); o.scale.set(1.1, 1.1, seg / vh * 1.05); }
    }
    // crystals and stalagmites on the floor, spores in the air
    for (let k = 0; k < 26; k++) {
      const a = R() * TAU, r = Math.sqrt(R()) * (this.rw0 - 3), x = O.x + Math.cos(a) * r, y = O.y + Math.sin(a) * r;
      if (this.plats.some((p) => Math.hypot(p.x - x, p.y - y) < p.r * 0.4 + 1.5)) continue;
      if (k % 3 === 0) { const hue = HUES[k % HUES.length]; glowify(A.make('crystal', root, [x, y, this.floorZ(x, y) - 0.1], rand(0, 360), 1.2 + R() * 2.2), hue, 1.2); this.lights.push({ pos: V(x, y, 2), col: hue, k: 18 * dk + 6, dist: 10 }); }
      else A.make('stalag', root, [x, y, this.floorZ(x, y) - 0.2], rand(0, 360), 1.2 + R() * 2.5);
    }
    const pts = [], seeds = [];
    for (let k = 0; k < 420; k++) { const a = R() * TAU, r = Math.sqrt(R()) * (this.rw0 - 2); pts.push([O.x + Math.cos(a) * r, O.y + Math.sin(a) * r, R() * TOP]); seeds.push([R(), 0.06 + R() * 0.08]); }
    this.spores = own(new THREE.Mesh(spriteGeometry(pts, seeds), glowMaterial(1.4)));
    this.spores.frustumCulled = false; this.spores.renderOrder = 20;
    this.spores.material.uniforms.tint.value.set(0.5, 1.2, 1.1, 0.55); root.add(this.spores);
    // dwellers
    for (let k = 0; k < 2 + this.layer; k++) {
      const a = R() * TAU, r = 6 + R() * 18;
      this.foes.push(new Foe(g, 'bat', O.x + Math.cos(a) * r, O.y + Math.sin(a) * r, 8 + R() * 25, 'region'));
    }
    for (let k = 0; k < 1 + Math.floor(this.layer / 2); k++) {
      const a = R() * TAU, r = 4 + R() * 16, x = O.x + Math.cos(a) * r, y = O.y + Math.sin(a) * r;
      this.foes.push(new Foe(g, 'beetle', x, y, this.floorZ(x, y), 'region'));
    }
  }
  spawn() { const L = this.ledge, a = Math.atan2(this.O.y - L.y, this.O.x - L.x); return { x: L.x + Math.cos(a) * 1.0, y: L.y + Math.sin(a) * 1.0, z: L.z + 0.05, h: Math.atan2(-Math.cos(a), Math.sin(a)) / RAD }; }
  ambient() { const k = Math.pow(0.85, this.layer - 1); return [0.17 * k + 0.02, 0.14 * k + 0.018, 0.22 * k + 0.03]; }
  fogColor() { const k = Math.pow(0.8, this.layer - 1); return [0.03 * k, 0.022 * k, 0.05 * k]; }
  fogDensity() { return 0.018 + 0.004 * Math.min(this.layer, 10); }
  ground(x, y, z) {
    let best = this.floorZ(x, y);
    for (const p of this.plats) if (p.z <= z + 0.65 && p.z > best && Math.hypot(x - p.x, y - p.y) < p.r) best = p.z;
    return best;
  }
  ceil(x, y, z) {
    let best = this.TOP;
    for (const p of this.plats) { const b = p.z - (p.kind === 'ledge' ? 3 : 0.9); if (b > z + 0.1 && b < best && Math.hypot(x - p.x, y - p.y) < p.r * 0.92) best = b; }
    return best;
  }
  push(x, y, z, rad) {
    const dx = x - this.O.x, dy = y - this.O.y, r = Math.hypot(dx, dy), lim = this.Rw(x, y) - rad - 0.4;
    if (r > lim) { x = this.O.x + dx / r * lim; y = this.O.y + dy / r * lim; }
    return [x, y];
  }
  solid(x, y, z) {
    if (z < this.floorZ(x, y) + 0.2 || z > this.TOP) return true;
    if (Math.hypot(x - this.O.x, y - this.O.y) > this.Rw(x, y) + 0.5) return true;
    for (const p of this.plats) if (z < p.z + 0.1 && z > p.z - 0.9 && Math.hypot(x - p.x, y - p.y) < p.r) return true;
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
  objective() { return this.onFloorHint ? '' : `Chasm layer ${this.layer}  ·  ${this.g.items.has('shovel') ? 'reach the bottom and dig deeper, or climb back up' : 'find a way down'}`; }
}
