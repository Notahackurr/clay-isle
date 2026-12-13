// Survival: hunger, breath, the chasm lamp's battery, food and crafting materials, the pink shroom dream,
// recipes for the Exchange Post and the bag (inventory) menu.
import * as THREE from 'three';
import { C, CLOCK, clamp, ss, rand, lerp, waveZ, TAU } from './core.js';
import { clayMaterial, lumpySphere } from './fx.js';
import { ownMaterials } from './assets.js';
import { ITEMS } from './items.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

export const FOOD = {
  fruit:  { name: 'Sunfruit', heal: 2, col: [1.0, 0.45, 0.18], desc: 'Grows by the trees' },
  fish:   { name: 'Silverfin', heal: 3, col: [0.62, 0.8, 0.95], desc: 'Catch them in the open sea' },
  meat:   { name: 'Critter Meat', heal: 3, col: [0.72, 0.34, 0.26], desc: 'From crabs, beetles, bats and eels' },
  shroom: { name: 'Pink Shroom', heal: 2, col: [1.0, 0.42, 0.8], desc: 'Grows in caves. Its mist does strange things', trip: true },
  tart:   { name: 'Fruit Tart', heal: 6, col: [1.0, 0.7, 0.4], desc: 'Crafted' },
  stew:   { name: 'Hearty Stew', heal: 12, col: [0.8, 0.5, 0.3], desc: 'Crafted. Fills every heart' },
};
export const MATS = {
  shell:    { name: 'Shell', col: [1.0, 0.86, 0.74], from: 'Crabs' },
  scale:    { name: 'Fish Scale', col: [0.55, 0.85, 1.0], from: 'Fish and eels' },
  chitin:   { name: 'Beetle Chitin', col: [0.35, 0.8, 0.45], from: 'Beetles' },
  fluff:    { name: 'Dream Fluff', col: [1.0, 0.72, 0.92], from: 'Bats and the pink dream' },
  stardust: { name: 'Stardust', col: [1.0, 0.95, 0.6], from: 'The pink dream' },
  spore:    { name: 'Pink Spore', col: [1.0, 0.4, 0.76], from: 'Shrooms and the pink dream' },
  coral:    { name: 'Coral', col: [1.0, 0.45, 0.4], from: 'Sea chests' },
  ore:      { name: 'Glow Ore', col: [0.6, 0.9, 1.0], from: 'Chasm chests' },
  glowcap:  { name: 'Glowcap', col: [0.45, 1.0, 0.78], from: 'Chasm chests' },
};
export const SUPPLY = {
  cell:  { name: 'Battery Cell', desc: 'Used by itself when your lamp runs dry' },
  flask: { name: 'Air Flask', desc: 'Used by itself when your breath runs out' },
};
export const RECIPES = [
  { out: 'cell', need: { ore: 2, stardust: 1 } },
  { out: 'flask', need: { shell: 2, fluff: 1 } },
  { out: 'tart', need: { fruit: 2, stardust: 1 } },
  { out: 'stew', need: { meat: 1, fruit: 1, spore: 1 } },
  { out: 'fur_dream', need: { fluff: 3, stardust: 2 } },
  { out: 'fur_coral', need: { coral: 3, scale: 2 } },
  { out: 'fur_abyss', need: { glowcap: 2, ore: 2, chitin: 2 } },
];
const EDIBLE = { crab: 'shell', beetle: 'chitin', bat: 'fluff', eel: 'scale' };
const TRIP = 45, TRIP_FADE = 10;
const O2_SEA = 50, O2_CAVE = 42;
export const nameOf = (id) => (FOOD[id] || MATS[id] || SUPPLY[id] || ITEMS[id] || { name: id }).name;

// ---------------------------------------------------------------- pickup meshes
const MAT = new Map();
const mat = (col, key = col.join()) => { if (!MAT.has(key)) MAT.set(key, clayMaterial(col, 0.8)); return MAT.get(key); };
const glowMat = (col, k) => { const key = 'g' + col.join() + k; if (!MAT.has(key)) MAT.set(key, new THREE.MeshStandardMaterial({ color: new THREE.Color(...col), emissive: new THREE.Color(col[0] * k, col[1] * k, col[2] * k), roughness: 0.4 })); return MAT.get(key); };
let GEO = null;
function geos() {
  if (GEO) return GEO;
  GEO = {
    fruit: lumpySphere(0.2, 0.08, 2, 12, 9), leaf: new THREE.SphereGeometry(0.1, 8, 5).scale(1.4, 0.5, 0.25),
    meat: lumpySphere(0.18, 0.15, 5, 10, 8).scale(1.3, 1, 0.85), bone: new THREE.CylinderGeometry(0.035, 0.035, 0.42, 6).rotateZ(Math.PI / 2),
    gem: new THREE.OctahedronGeometry(0.15, 0), bubble: new THREE.SphereGeometry(0.3, 16, 12), hi: new THREE.SphereGeometry(0.07, 8, 6),
    cell: new THREE.CylinderGeometry(0.11, 0.11, 0.3, 12).rotateX(Math.PI / 2), cap: new THREE.CylinderGeometry(0.115, 0.115, 0.06, 12).rotateX(Math.PI / 2),
    puff: new THREE.SphereGeometry(1, 12, 9),
  };
  return GEO;
}
const BUBBLE_MAT = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.75, 0.97, 1.15), transparent: true, opacity: 0.42, depthWrite: false });
const HI_MAT = new THREE.MeshBasicMaterial({ color: new THREE.Color(2, 2, 2), toneMapped: false });
const MIST_MAT = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.6, 1.3), transparent: true, opacity: 0.16, depthWrite: false, toneMapped: false });

class Pickup {
  constructor(S, kind, id, pos, { vel = null, home = 'island', spot = null, dream = false } = {}) {
    this.S = S; this.kind = kind; this.id = id; this.home = home; this.spot = spot; this.dream = dream;
    this.pos = pos.clone(); this.vel = vel; this.t = rand(0, 9); this.alive = true; this.age = 0;
    const G = geos(), g = S.g, o = this.obj = new THREE.Group(); g.W.add(o);
    if (kind === 'bubble') { o.add(new THREE.Mesh(G.bubble, BUBBLE_MAT)); const h = new THREE.Mesh(G.hi, HI_MAT); h.position.set(-0.1, 0.12, 0.14); o.add(h); }
    else if (kind === 'cell') {
      o.add(new THREE.Mesh(G.cell, glowMat([1.0, 0.85, 0.25], 2.2)));
      for (const z of [-0.17, 0.17]) { const c = new THREE.Mesh(G.cap, mat([0.15, 0.12, 0.14])); c.position.z = z; o.add(c); }
      o.scale.setScalar(1.3);
    } else if (id === 'fruit') {
      o.add(new THREE.Mesh(G.fruit, mat(FOOD.fruit.col))); const l = new THREE.Mesh(G.leaf, mat([0.3, 0.7, 0.2])); l.position.set(0.06, 0, 0.2); l.rotation.y = 0.5; o.add(l);
    } else if (id === 'meat') {
      o.add(new THREE.Mesh(G.meat, mat(FOOD.meat.col))); const b = new THREE.Mesh(G.bone, mat([0.95, 0.9, 0.8])); o.add(b);
    } else if (id === 'shroom') {
      const f = g.assets.make('fungus', o, [0, 0, 0], rand(0, 360), 0.38); ownMaterials(f);
      f.traverse((m) => { if (m.isMesh) { m.material.color?.setRGB(1, 0.55, 0.85); m.material.emissive = new THREE.Color(0.9, 0.25, 0.65); } });
      this.mist = [];
      for (let k = 0; k < 3; k++) { const m = new THREE.Mesh(G.puff, MIST_MAT); m.scale.setScalar(0.5 + k * 0.25); m.position.set(rand(-0.4, 0.4), rand(-0.4, 0.4), 0.5 + k * 0.25); o.add(m); this.mist.push(m); }
    } else {
      const col = (MATS[id] || FOOD[id] || { col: [1, 1, 1] }).col;
      o.add(new THREE.Mesh(G.gem, glowMat(col, dream ? 1.4 : 0.7)));
      if (dream) { const m = new THREE.Mesh(G.puff, MIST_MAT); m.scale.setScalar(0.55); o.add(m); }
    }
    this.base = this.pos.z; o.position.copy(this.pos);
  }
  update(dt) {
    const S = this.S, g = S.g, p = g.player; this.t += dt; this.age += dt;
    const c = V(p.pos.x, p.pos.y, p.pos.z + 0.9), d = c.clone().sub(this.pos), L = d.length();
    if (this.kind === 'bubble') {
      if (this.hideT > 0) { if ((this.hideT -= dt) <= 0) this.obj.visible = true; return true; }
      this.pos.z += (this.rise || 0) * dt; this.pos.x += Math.sin(this.t * 1.7) * 0.15 * dt;
      if (this.rise && (this.pos.z > g.waterZ(this.pos.x, this.pos.y) - 0.4 || this.age > 30)) { this.remove(); return false; }
      this.obj.position.copy(this.pos); this.obj.scale.setScalar(1 + 0.08 * Math.sin(this.t * 5));
      if (L < 1.55) { S.gotBubble(this); if (this.rise) { this.remove(); return false; } this.hideT = 20; this.obj.visible = false; }   // cave bubbles well up again
      return true;
    }
    if (this.vel) {
      if (this.age > 0.45 && L < 2.6) this.vel.lerp(d.normalize().multiplyScalar(12), 1 - Math.exp(-dt * 8));
      else { const wet = this.pos.z < g.waterZ(this.pos.x, this.pos.y); this.vel.z -= (wet ? 2 : 14) * dt; this.vel.multiplyScalar(Math.exp(-dt * (wet ? 3 : 1.5))); }
      this.pos.addScaledVector(this.vel, dt);
      const gz = g.ground(this.pos.x, this.pos.y, this.pos.z + 0.5);
      if (this.pos.z < gz + 0.25) { this.pos.z = gz + 0.25; this.vel.z = Math.abs(this.vel.z) * 0.3; this.vel.x *= 0.7; this.vel.y *= 0.7; }
      this.obj.position.copy(this.pos);
    } else {
      if (L < 2.4 && (this.kind !== 'food' || this.id !== 'shroom')) { this.pos.lerp(c, 1 - Math.exp(-dt * 6)); }
      this.obj.position.set(this.pos.x, this.pos.y, this.pos.z + 0.12 * Math.sin(this.t * 2.2));
    }
    this.obj.rotation.z += dt * (this.kind === 'mat' || this.kind === 'cell' ? 2 : 0.6);
    if (this.mist) this.mist.forEach((m, k) => { const s = 0.55 + k * 0.25 + 0.12 * Math.sin(this.t * 1.3 + k * 2); m.scale.setScalar(s); m.position.z = 0.5 + k * 0.3 + 0.2 * Math.sin(this.t * 0.8 + k); });
    if (this.dream && S.tripT <= 0) { this.remove(); return false; }
    if (L < (this.id === 'shroom' ? 1.6 : 1.15) && this.age > 0.3) { S.collect(this); this.remove(); return false; }
    if (this.vel && this.age > 90) { this.remove(); return false; }
    return true;
  }
  remove() { this.alive = false; this.obj.removeFromParent(); if (this.spot) this.spot.pk = null; }
}

// ---------------------------------------------------------------- the survival layer
export class Survival {
  constructor(game) {
    this.g = game;
    const s = game.items.s;
    s.food ||= {}; s.mats ||= {}; s.sup ||= {};
    this.o2 = 100; this.batt = 100; this.tripT = 0; this.tripK = 0; this.blackK = 0; this.dark = null;
    this.pickups = []; this.spots = null; this._seaT = 0; this._drownT = 0; this._hintT = 30; this._sparkT = 0;
    this.bagOpen = false; this.tab = 0; this.sel = 0;
    this._dom();
  }
  get s() { return this.g.items.s; }
  bucket(id) { return FOOD[id] ? 'food' : MATS[id] ? 'mats' : 'sup'; }
  count(id) { return this.s[this.bucket(id)][id] || 0; }
  add(id, n = 1, quiet = false) {
    const b = this.s[this.bucket(id)]; b[id] = (b[id] || 0) + n; this.g.items.save();
    if (!quiet) this.toast(`+${n} ${nameOf(id)}`, (FOOD[id] || MATS[id] || { col: [1, 0.85, 0.3] }).col);
  }
  take(id, n = 1) { const b = this.s[this.bucket(id)]; b[id] = Math.max(0, (b[id] || 0) - n); if (!b[id]) delete b[id]; this.g.items.save(); }
  foodCount() { let n = 0; for (const k in this.s.food) n += this.s.food[k]; return n; }

  // ---------------------------------------------------------------- food
  eat(id) {
    const g = this.g, p = g.player, f = FOOD[id];
    if (!f || !this.count(id)) return false;
    if (!f.trip && p.hp >= p.maxHp - 0.01) { this.toast('Already full', [1, 0.9, 0.8]); g.audio.play('bad', 0.4); return false; }
    this.take(id); p.heal(f.heal);
    g.audio.play('squish', 0.6, 1.4); g.audio.play('heart', 0.5, 1.1);
    g.fx.sparkle(p.pos.clone().add(V(0, 0, 1.6)), f.col, { n: 12, speed: 2.5 });
    this.toast(`Ate ${f.name}  +${f.heal / 2} heart${f.heal > 2 ? 's' : ''}`, [1, 0.5, 0.55]);
    if (f.trip) this.startTrip();
    this._bagRender();
    return true;
  }
  quickEat() {
    const p = this.g.player, miss = p.maxHp - p.hp;
    const have = Object.keys(this.s.food).filter((k) => this.s.food[k] > 0 && !FOOD[k].trip);
    if (!have.length) { this.toast(this.count('shroom') ? 'Only shrooms left. Eat one from the bag (I)' : 'No food. Fruit by the trees, fish in the sea, shrooms in the caves', [1, 0.8, 0.7]); return; }
    have.sort((a, b) => { const fa = FOOD[a].heal, fb = FOOD[b].heal; const wa = fa > miss ? fa - miss + 100 : miss - fa, wb = fb > miss ? fb - miss + 100 : miss - fb; return wa - wb; });
    this.eat(have[0]);
  }
  catchFish(pos) {
    this.add('fish'); if (Math.random() < 0.5) this.add('scale');
    this.g.fx.sparkle(pos, [0.7, 0.9, 1], { n: 10, speed: 3 }); this.g.audio.play('chime', 0.45, 1.6);
  }
  // wildlife is edible: a kill drops meat and a material
  onKill(foe) {
    const m = EDIBLE[foe.kind]; if (!m) return;
    const c = foe.hitCenter();
    this.drop('food', 'meat', c);
    if (Math.random() < 0.75) this.drop('mat', m, c);
  }
  drop(kind, id, pos) { this.pickups.push(new Pickup(this, kind, id, pos, { vel: V(rand(-2.5, 2.5), rand(-2.5, 2.5), rand(4, 6.5)), home: this.g.region ? 'region' : 'island' })); }
  chestLoot(kind) {
    const L = kind === 'pearl' ? { coral: 1, scale: 1 } : this.g.region?.kind === 'chasm' ? { ore: 2, glowcap: 1 } : kind === 'weapon' ? { coral: 2, shell: 1 } : { coral: 1, shell: 1 };
    for (const [id, n] of Object.entries(L)) this.add(id, n);
  }
  collect(pk) {
    const g = this.g;
    if (pk.kind === 'cell') { this.batt = 100; this.dark = null; this.toast('Battery cell: lamp recharged', [1, 0.9, 0.35]); g.audio.play('chime', 0.7, 1.3); return; }
    if (pk.id === 'shroom') { this.add('shroom'); this.add('spore', 1, true); g.fx.sparkle(pk.pos.clone().add(V(0, 0, 1)), [1, 0.45, 0.85], { n: 30, speed: 3, size: 0.3 }); this.toast('The shroom bursts in a pink cloud…', [1, 0.5, 0.85]); this.startTrip(); return; }
    this.add(pk.id); g.audio.play('heart', 0.35, 1.5 + Math.random() * 0.3);
    if (pk.spot) pk.spot.next = g.clock + 520 + rand(0, 160);
  }
  gotBubble() { this.o2 = Math.min(100, this.o2 + 32); this.g.audio.play('ring', 0.35, 1.9); this.g.fx.sparkle(this.g.player.pos.clone().add(V(0, 0, 1.4)), [0.8, 0.97, 1], { n: 8, speed: 2, grav: -3 }); }

  // ---------------------------------------------------------------- the pink dream
  startTrip() {
    const fresh = this.tripT <= 0; this.tripT = TRIP;
    if (!fresh) return;
    this.g.banner('Pink dream', 'Everything softens. Gather what glitters before it fades.', 3);
    this.g.audio.play('portal', 0.5, 0.6);
    const g = this.g, p = g.player.pos, R = g.region, wet = g.player.state === 'swim';
    const ids = ['fluff', 'fluff', 'fluff', 'stardust', 'stardust', 'stardust', 'spore', 'spore', 'coral', 'scale', 'ore', 'glowcap', 'shell', 'chitin'];
    let n = 0;
    for (let k = 0; k < 60 && n < 12; k++) {
      const a = rand(0, TAU), d = rand(4, 20), x = p.x + Math.cos(a) * d, y = p.y + Math.sin(a) * d;
      let z;
      if (wet) z = p.z + rand(-2, 2);
      else { z = g.ground(x, y, p.z + 3) + 0.7; if (Math.abs(z - p.z) > 5) continue; if (!R && z < C.WATER_Z + 0.4) continue; }
      if (R?.solid?.(x, y, z)) continue;
      if (R && R.clear && R.clear(x, y) < 0.6) continue;
      this.pickups.push(new Pickup(this, 'mat', ids[Math.floor(Math.random() * ids.length)], V(x, y, z), { home: R ? 'region' : 'island', dream: true })); n++;
    }
  }
  _trip(dt) {
    if (this.tripT > 0) { this.tripT = Math.max(0, this.tripT - dt); if (this.tripT === 0) this.toast('The pink dream fades', [1, 0.7, 0.9]); }
    const inK = ss(0, 1.5, TRIP - this.tripT), outK = this.tripT < TRIP_FADE ? ss(0, TRIP_FADE, this.tripT) : 1;
    this.tripK = this.tripT > 0 ? inK * outK : 0;
    if (this.tripK > 0.05 && (this._sparkT -= dt) <= 0) {
      this._sparkT = 0.08;
      const p = this.g.player.pos, a = rand(0, TAU), d = rand(1.5, 9);
      this.g.fx.sparkle(V(p.x + Math.cos(a) * d, p.y + Math.sin(a) * d, p.z + rand(0.2, 4)), Math.random() < 0.5 ? [1, 0.6, 0.85] : [1, 0.9, 0.97], { n: 2, speed: 0.5, size: 0.42 * this.tripK, grav: -0.4, life: [1.2, 2.2] });
    }
  }

  // ---------------------------------------------------------------- breath
  underwater() {
    const g = this.g, p = g.player; if (!p) return false;
    const x = p.pos.x, y = p.pos.y; let w = g.waterZ(x, y);
    if (w < -1e8 || w > 1e8) return false;
    if (!g.region && Math.abs(w - C.WATER_Z) < 0.01) w += waveZ(x, y);
    return p.pos.z + 1.45 < w - 0.05;
  }
  _breath(dt) {
    const g = this.g, p = g.player, under = this.underwater();
    this.under = under;
    const lift = !g.region && under ? (g.ocean?.liftAt?.(p.pos) || 0) : 0;
    if (under && lift <= 0) this.o2 = Math.max(0, this.o2 - dt * 100 / (g.region ? O2_CAVE : O2_SEA));
    else this.o2 = Math.min(100, this.o2 + dt * (under ? 30 : 45));
    if (this.o2 <= 0) {
      if (this.count('flask')) { this.take('flask'); this.o2 = 100; this.toast('Air flask: a deep breath', [0.7, 0.95, 1]); g.audio.play('ring', 0.6, 1.4); return; }
      if ((this._drownT -= dt) <= 0) { this._drownT = 1.8; if (p.alive && !p.god) { p.takeDamage(1, null, 0, true); g.banner('', 'Out of air! Grab bubbles or swim up', 1.2, true); } }
    } else this._drownT = 0.6;
    // bubbles drift up from the sea floor while you're under
    if (!g.region && under && (this._seaT -= dt) <= 0) {
      this._seaT = 1.4;
      const sea = this.pickups.filter((q) => q.home === 'sea');
      for (const q of sea) if (q.pos.distanceTo(p.pos) > 40) q.remove();
      if (sea.length < 6) {
        const a = rand(0, TAU), d = rand(5, 15), x = p.pos.x + Math.cos(a) * d, y = p.pos.y + Math.sin(a) * d, gz = g.ground(x, y, p.pos.z);
        if (C.WATER_Z - gz > 2.5) { const b = new Pickup(this, 'bubble', 'air', V(x, y, Math.max(gz + 0.6, p.pos.z - 6)), { home: 'sea' }); b.rise = rand(0.5, 0.9); this.pickups.push(b); }
      }
    }
  }

  // ---------------------------------------------------------------- the lamp and the dark
  lampK() {
    if (this.dark) return 0;
    if (this.batt < 15 && this.g.region?.kind === 'chasm') { const t = CLOCK.envTime; return Math.sin(t * 23) + Math.sin(t * 7.1) > (this.batt / 15) * 2 - 1.2 ? 0.85 : 0.15; }
    return 1;
  }
  _battery(dt) {
    const g = this.g, R = g.region, chasm = R?.kind === 'chasm';
    if (!chasm) { this.batt = Math.min(100, this.batt + dt * (R ? 0 : 2)); if (this.dark?.phase === 'grace') this.dark = null; }
    else if (!this.dark) {
      this.batt = Math.max(0, this.batt - dt * 100 / Math.max(95, 175 - 12 * R.layer));
      if (this.batt < 25 && !this._warned) { this._warned = true; g.banner('', 'Your lamp is dimming. Battery cells glow on the ledges', 2.4, true); }
      if (this.batt > 30) this._warned = false;
      if (this.batt <= 0) {
        if (this.count('cell')) { this.take('cell'); this.batt = 100; this.toast('Spare battery cell clicked in', [1, 0.9, 0.35]); g.audio.play('click', 0.8); }
        else { this.dark = { phase: 'grace', t: 0 }; g.banner('The lamp dies', 'Find a battery cell or teleport out (T). The dark is hungry.', 4); g.audio.play('roar', 0.5, 0.45); }
      }
    }
    const want = this.dark ? 1 : 0;
    this.blackK += (want - this.blackK) * Math.min(1, dt * (want ? 1.2 : 3));
    if (this.dark?.phase === 'grace') {
      this.dark.t += dt;
      if (this.dark.t > 3 && this.dark.t - dt <= 3) g.audio.play('roar', 0.35, 0.35);
      if (this.dark.t > 10 && g.mode === 'play' && g.player.alive) this._swallowStart();
    }
  }
  // the dark closes in: eyes open all around, it laughs, black hands rise and take you
  _swallowStart() {
    const g = this.g, p = g.player, A = g.assets;
    g.mode = 'cine'; p.setState('cine'); p.vel.set(0, 0, 0); p.lockTarget = null;
    const grp = new THREE.Group(); g.W.add(grp);
    const eyeG = new THREE.SphereGeometry(0.16, 10, 8), pupG = new THREE.BoxGeometry(0.05, 0.03, 0.22);
    const red = new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 0.12, 0.08), toneMapped: false }), dark = new THREE.MeshBasicMaterial({ color: 0x000000 });
    const grin = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 3.4, 3), toneMapped: false });
    const grinG = new THREE.TorusGeometry(0.34, 0.045, 5, 16, Math.PI).rotateX(-Math.PI / 2).rotateZ(Math.PI / 2);   // a wide smile facing the player
    const eyes = [];
    for (let i = 0; i < 64; i++) {
      const a = rand(0, TAU), r = rand(3.5, 12), e = new THREE.Group();
      e.position.set(p.pos.x + Math.cos(a) * r, p.pos.y + Math.sin(a) * r, p.pos.z + rand(-0.5, 6)); e.rotation.z = a + Math.PI; grp.add(e);
      for (const s of [-1, 1]) { const m = new THREE.Mesh(eyeG, red); m.position.y = s * 0.2; m.scale.set(0.6, 1, 1); e.add(m); const q = new THREE.Mesh(pupG, dark); q.position.set(0.1, s * 0.2, 0); e.add(q); }
      if (Math.random() < 0.45) { const t = new THREE.Mesh(grinG, grin); t.position.set(0.02, 0, -0.18); e.add(t); }
      e.scale.set(1, 1, 0.001); eyes.push({ e, at: rand(0.3, 3.4), r, a, z: e.position.z, s: rand(0.8, 1.6) });
    }
    const tend = [], black = new THREE.MeshBasicMaterial({ color: 0x020103 });
    for (let i = 0; i < 16; i++) {
      const a = i / 16 * TAU + rand(-0.15, 0.15), r = rand(1.6, 3.2), b = V(p.pos.x + Math.cos(a) * r, p.pos.y + Math.sin(a) * r, p.pos.z - 0.5), h = rand(2.4, 4.2);
      const curve = new THREE.CatmullRomCurve3([b, V(b.x, b.y, b.z + h * 0.5), V(lerp(b.x, p.pos.x, 0.5), lerp(b.y, p.pos.y, 0.5), b.z + h), V(lerp(b.x, p.pos.x, 0.95), lerp(b.y, p.pos.y, 0.95), p.pos.z + rand(0.6, 2.2))]);
      const geo = new THREE.TubeGeometry(curve, 40, rand(0.12, 0.22), 7); geo.setDrawRange(0, 0);
      const m = new THREE.Mesh(geo, black); m.frustumCulled = false; grp.add(m); tend.push({ m, at: rand(3.2, 4.4), n: geo.index.count });
    }
    this.sw = { t: 0, grp, eyes, tend, yaw: g.camrig.yaw * Math.PI / 180, p0: p.pos.clone() };
    this.dark = { phase: 'swallow', t: 0 };
    g.audio.play('roar', 0.7, 0.3); g.audio.laugh?.();
    g.banner('', '', 0.1, true);
  }
  _swallow(dt) {
    const g = this.g, S = this.sw, p = g.player, t = (S.t += dt);
    const c = S.p0, a = S.yaw + t * 0.45, rr = lerp(8, 3.2, ss(0, 6, t)), hz = lerp(4, 1.8, ss(0, 6, t));
    g.camrig.cine = { pos: V(c.x - Math.cos(a) * rr, c.y - Math.sin(a) * rr, c.z + hz), look: V(c.x, c.y, c.z + 1.3), fov: lerp(60, 78, ss(3, 7, t)), rate: 6 };
    g.camrig.shake?.(0.05 + 0.25 * ss(3, 6.5, t));
    for (const E of S.eyes) {
      const k = ss(E.at, E.at + 0.35, t), blink = ((t * 1.7 + E.at * 3) % 4) < 0.12 ? 0.05 : 1;
      const pull = ss(4, 6.8, t) * 0.75, r = E.r * (1 - pull);
      E.e.position.set(c.x + Math.cos(E.a + Math.sin(t + E.at) * 0.05) * r, c.y + Math.sin(E.a) * r, lerp(E.z, c.z + 1.4, pull * 0.6));
      E.e.scale.set(E.s, E.s * (1 + 0.15 * Math.sin(t * 9 + E.at * 5)), Math.max(0.001, E.s * k * blink));
    }
    for (const T of S.tend) { const k = ss(T.at, T.at + 1.6, t); T.m.geometry.setDrawRange(0, Math.floor(k * T.n / 42) * 42); }
    if (t > 2.2 && t - dt <= 2.2) g.audio.laugh?.(1.25);
    if (t > 4.6 && t - dt <= 4.6) { g.audio.laugh?.(1.6); g.audio.play('roar', 0.9, 0.25); }
    g.post.u.fade.value = ss(5.6, 6.9, t);
    if (t > 7.3) this._swallowEnd();
  }
  _swallowEnd() {
    const g = this.g, p = g.player, S = this.sw;
    S.grp.traverse((m) => { if (m.geometry) m.geometry.dispose(); }); S.grp.removeFromParent(); this.sw = null;
    const lost = Math.floor(g.items.s.gems * 0.25); g.items.s.gems -= lost; g.items.save(); g.items._hud();
    const top = g.digStack[0] || { kind: 'island', x: C.SITES.spawn.x, y: C.SITES.spawn.y };
    g.digStack = [];
    g._setRegion(null); g._besideHole(top);
    this.dark = null; this.blackK = 0; this.batt = 60;
    p._toMove(); g.mode = 'play'; g.camrig.cine = null; g._snapCam();
    this._fadeIn = 1.4;
    g.banner('Swallowed by the dark', lost ? `It kept ${lost} of your gems. Craft battery cells at the Exchange Post.` : 'Craft battery cells at the Exchange Post.', 4);
  }

  // ---------------------------------------------------------------- spawning
  _fruitSpots() {
    const g = this.g, out = [], trees = g.world.col.near(0, 0, 400).filter((c) => c[3] === 'tree');
    let k = 0;
    for (const c of trees) {
      if (k++ % 3) continue;
      const a = (c[0] * 12.9898 + c[1] * 78.233) % TAU, x = c[0] + Math.cos(a) * (c[2] + 0.9), y = c[1] + Math.sin(a) * (c[2] + 0.9), z = g.ground(x, y, 50);
      if (z < C.WATER_Z + 0.8 || Math.hypot(x, y) < C.SEAL_R + 2) continue;
      out.push({ x, y, z: z + 0.45, next: 0, pk: null });
      if (out.length >= 22) break;
    }
    return out;
  }
  _spots() {
    const g = this.g;
    if (!this.spots) this.spots = this._fruitSpots();
    if (g.region) return;
    for (const s of this.spots) if (!s.pk && g.clock >= s.next && Math.hypot(s.x - g.player.pos.x, s.y - g.player.pos.y) < 70) { s.pk = new Pickup(this, 'food', 'fruit', V(s.x, s.y, s.z), { spot: s }); this.pickups.push(s.pk); }
  }
  onRegion(R) {
    for (const q of this.pickups) if (q.home !== 'island' || q.spot) q.remove();
    this.pickups = this.pickups.filter((q) => q.alive);
    this.dark = null; this._warned = false;
    if (!R) return;
    const g = this.g, put = (kind, id, x, y, z, extra) => { const q = new Pickup(this, kind, id, V(x, y, z), { home: 'region' }); Object.assign(q, extra || {}); this.pickups.push(q); return q; };
    let seed = (R.seed || 7) >>> 0; const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    if (R.kind === 'maze') {
      R.nodes.forEach((n, i) => {
        if (i === 0) return;
        const gz = R.ground(n.x, n.y), cz = R.ceil ? R.ceil(n.x, n.y) : gz + 6;
        put('bubble', 'air', n.x + (rnd() - 0.5) * 2, n.y + (rnd() - 0.5) * 2, Math.min(cz - 1, gz + 1.2 + rnd() * 2));
        if (i % 3 === 1) { const a = rnd() * TAU, x = n.x + Math.cos(a) * Math.min(2.5, n.r * 0.5), y = n.y + Math.sin(a) * Math.min(2.5, n.r * 0.5); put('food', 'shroom', x, y, R.ground(x, y) + 0.05); }
      });
      // bubbles strung along the tunnels too
      for (const [a, b] of R.edges || []) {
        const A = R.nodes[a], B = R.nodes[b]; if (!A || !B) continue;
        const L = Math.hypot(B.x - A.x, B.y - A.y), n = Math.floor(L / 14);
        for (let k = 1; k <= n; k++) { const f = k / (n + 1), x = lerp(A.x, B.x, f), y = lerp(A.y, B.y, f); if (R.clear && R.clear(x, y) < 1) continue; put('bubble', 'air', x, y, R.ground(x, y) + 1.5 + rnd()); }
      }
    } else if (R.kind === 'chasm') {
      const ch = R.chain || [], nC = 2 + Math.floor(R.layer / 2);
      for (let k = 0; k < nC && ch.length > 4; k++) { const p = ch[Math.floor((k + 0.6) / nC * (ch.length - 1))]; put('cell', 'cell', p.x + (rnd() - 0.5) * p.r * 0.6, p.y + (rnd() - 0.5) * p.r * 0.6, R._surf(p, 0) + 0.6); }
      for (let k = 0; k < 5; k++) {
        const a = rnd() * TAU, r = Math.sqrt(rnd()) * R.rBot * 0.6, x = R.O.x + Math.cos(a) * r, y = R.O.y + Math.sin(a) * r;
        if (R.wet?.(x, y)) continue;
        put('food', 'shroom', x, y, R.floorZ(x, y) + 0.05);
      }
      for (let k = 0; k < 3 && ch.length > 6; k++) { const p = ch[2 + Math.floor(rnd() * (ch.length - 4))]; put('food', 'shroom', p.x, p.y, R._surf(p, 0) + 0.02); }
    }
  }

  // ---------------------------------------------------------------- markers for the HUD
  markers() {
    const out = [];
    for (const q of this.pickups) {
      if (q.kind === 'cell' && this.batt < 40) out.push({ pos: q.pos, kind: 'cell' });
      else if (q.dream) out.push({ pos: q.pos, kind: 'dream' });
    }
    return out;
  }

  // ---------------------------------------------------------------- per frame
  update(dt) {
    const g = this.g, p = g.player;
    if (this._fadeIn > 0) { this._fadeIn -= dt; g.post.u.fade.value = Math.max(0, this._fadeIn / 1.4); }
    if (this.dark?.phase === 'swallow') { this._swallow(dt); this.pickups = this.pickups.filter((q) => q.update(dt)); return; }
    if (g.mode !== 'play') return;
    // hunger: one full bar of hearts empties over two days and nights; it never takes the last half heart
    if (p.alive && !p.god && p.hp > 1) p.hp = Math.max(1, p.hp - dt * p.maxHp / (2 * C.DAY_LENGTH));
    if (p.alive && p.hp <= 4 && (this._hintT -= dt) <= 0) {
      this._hintT = 75;
      g.banner('Hungry', this.foodCount() ? `Press ${g.touch ? 'EAT' : 'H'} to eat` : 'Fruit by the trees, fish in the sea, shrooms in the caves', 3);
    }
    this._breath(dt);
    this._battery(dt);
    this._trip(dt);
    this._spots();
    this.pickups = this.pickups.filter((q) => q.update(dt));
  }

  // ---------------------------------------------------------------- toasts
  toast(text, col = [1, 1, 1]) {
    const el = document.createElement('div'); el.className = 'toast';
    el.style.setProperty('--c', `rgb(${col.map((v) => Math.round(Math.min(1, v) * 255)).join(',')})`);
    el.textContent = text; this.toastEl.prepend(el);
    while (this.toastEl.children.length > 5) this.toastEl.lastChild.remove();
    setTimeout(() => el.classList.add('out'), 2200); setTimeout(() => el.remove(), 2900);
  }

  // ---------------------------------------------------------------- bag (inventory)
  _dom() {
    const tl = document.getElementById('tl');
    const bar = (id, cls) => { const d = document.createElement('div'); d.id = id; d.className = 'sbar ' + cls; d.innerHTML = '<i></i><b></b>'; tl.insertBefore(d, document.getElementById('relics')); return d; };
    this.o2El = bar('o2', 'o2'); this.battEl = bar('batt', 'batt');
    this.tripEl = document.createElement('div'); this.tripEl.id = 'tripbadge'; this.tripEl.className = 'txt'; tl.appendChild(this.tripEl);
    this.foodEl = document.createElement('div'); this.foodEl.id = 'foodhint'; this.foodEl.className = 'txt'; tl.appendChild(this.foodEl);
    this.toastEl = document.createElement('div'); this.toastEl.id = 'toasts'; document.getElementById('hud').appendChild(this.toastEl);
    this.bagEl = document.createElement('div'); this.bagEl.id = 'bag'; document.body.appendChild(this.bagEl);
    this.bagEl.addEventListener('click', (e) => {
      const tb = e.target.closest('[data-tab]'); if (tb) { this.tab = +tb.dataset.tab; this.sel = 0; this._bagRender(); return; }
      const row = e.target.closest('[data-i]'); if (row) { this.sel = +row.dataset.i; this._use(); return; }
      if (e.target.closest('.close')) this.closeBag();
    });
    addEventListener('keydown', (e) => {
      const g = this.g;
      if (!this.bagOpen) {
        if (g.mode === 'play' && (e.code === 'KeyI' || e.code === 'KeyB')) { this.openBag(); e.preventDefault(); }
        else if (g.mode === 'play' && (e.code === 'KeyH' || e.code === 'KeyG')) { this.quickEat(); e.preventDefault(); }
        return;
      }
      const n = this._rows().length;
      if (e.code === 'ArrowUp' || e.code === 'KeyW') this.sel = (this.sel + n - 1) % Math.max(1, n);
      else if (e.code === 'ArrowDown' || e.code === 'KeyS') this.sel = (this.sel + 1) % Math.max(1, n);
      else if (e.code === 'ArrowLeft' || e.code === 'KeyA') { this.tab = (this.tab + 3) % 4; this.sel = 0; }
      else if (e.code === 'ArrowRight' || e.code === 'KeyD') { this.tab = (this.tab + 1) % 4; this.sel = 0; }
      else if (e.code === 'Enter' || e.code === 'Space') { this._use(); }
      else if (e.code === 'Escape' || e.code === 'KeyI' || e.code === 'KeyB' || e.code === 'KeyE') { this.closeBag(); }
      e.preventDefault(); e.stopImmediatePropagation(); this._bagRender();
    }, true);
  }
  openBag() {
    const g = this.g; if (g.mode !== 'play') return;
    this.bagOpen = true; g.mode = 'bag'; this._openF = g.frames; g.controls.capture(false); this.sel = 0; this._bagRender(); this.bagEl.style.display = 'flex'; document.body.classList.add('bagopen'); this.g.pip?.hush?.();
    g.audio.play('ok', 0.5);
  }
  closeBag() { const g = this.g; this.bagOpen = false; this.bagEl.style.display = 'none'; document.body.classList.remove('bagopen'); g.mode = 'play'; if (!g.touch) g.renderer.domElement.requestPointerLock?.(); }
  bagInput(inp) {
    const n = this._rows().length;
    if (inp.pressed.has('up')) { this.sel = (this.sel + n - 1) % Math.max(1, n); this._bagRender(); }
    if (inp.pressed.has('down')) { this.sel = (this.sel + 1) % Math.max(1, n); this._bagRender(); }
    if (inp.pressed.has('prev')) { this.tab = (this.tab + 3) % 4; this.sel = 0; this._bagRender(); }
    if (inp.pressed.has('next')) { this.tab = (this.tab + 1) % 4; this.sel = 0; this._bagRender(); }
    if (inp.pressed.has('jump') || inp.pressed.has('interact')) this._use();
    if (inp.pressed.has('roll') || inp.pressed.has('pause') || inp.pressed.has('tpout') || inp.pressed.has('bag')) this.closeBag();
  }
  _rows() {
    const it = this.g.items, s = this.s;
    if (this.tab === 0) return Object.keys(FOOD).filter((k) => s.food[k] > 0).map((k) => ({ id: k, name: FOOD[k].name, tag: `×${s.food[k]}`, note: `+${FOOD[k].heal / 2} ♥  ·  ${FOOD[k].desc}`, act: 'eat' }));
    if (this.tab === 1) return Object.keys(MATS).filter((k) => s.mats[k] > 0).map((k) => ({ id: k, name: MATS[k].name, tag: `×${s.mats[k]}`, note: MATS[k].from }));
    if (this.tab === 2) {
      const rows = Object.keys(SUPPLY).map((k) => ({ id: k, name: SUPPLY[k].name, tag: `×${s.sup[k] || 0}`, note: SUPPLY[k].desc }));
      for (const id of s.own) { const d = ITEMS[id]; if (!d.slot) continue; const on = id === 'shovel' ? true : s.equip[d.slot] === id; rows.push({ id, name: d.name, tag: on ? 'EQUIPPED' : 'EQUIP', act: 'equip', note: d.slot === 'melee' ? 'Blade' : d.slot === 'ranged' ? 'Ranged' : 'Tool' }); }
      return rows;
    }
    return s.own.filter((id) => ITEMS[id].kind === 'hat' || ITEMS[id].kind === 'fur').map((id) => ({ id, name: ITEMS[id].name, tag: s.equip[ITEMS[id].kind] === id ? 'WEARING' : 'WEAR', act: 'wear', note: ITEMS[id].kind === 'hat' ? 'Hat' : 'Fur' }));
  }
  _use() {
    const rows = this._rows(), r = rows[this.sel], g = this.g, it = g.items; if (!r) return;
    if (r.act === 'eat') this.eat(r.id);
    else if (r.act === 'equip') { const d = ITEMS[r.id]; if (d.slot !== 'tool') { it.s.equip[d.slot] = r.id; it.select(d.slot); } else it.select('tool'); it.save(); g.player.refreshWeapons(); g.audio.play('click', 0.6); }
    else if (r.act === 'wear') { const k = ITEMS[r.id].kind; it.s.equip[k] = it.s.equip[k] === r.id ? null : r.id; it.save(); g.player.applyCosmetics(); g.audio.play('click', 0.6); }
    this._bagRender();
  }
  _bagRender() {
    if (!this.bagOpen) return;
    const p = this.g.player, rows = this._rows(); this.sel = Math.min(this.sel, Math.max(0, rows.length - 1));
    const tabs = ['Food', 'Materials', 'Gear', 'Cosmetics'].map((t, i) => `<div class="tab${i === this.tab ? ' on' : ''}" data-tab="${i}">${t}</div>`).join('');
    const empty = ['No food. Fruit grows by the trees, fish swim in the sea, shrooms hide in the caves.', 'No materials yet. Critters, chests and the pink dream drop them.', '', 'No cosmetics yet. Trade or craft them at the Exchange Post.'][this.tab];
    const list = rows.length ? rows.map((r, i) => `<div class="row${i === this.sel ? ' sel' : ''}" data-i="${i}"><span>${r.name}<small>${r.note || ''}</small></span><em>${r.tag}</em></div>`).join('') : `<div class="none">${empty}</div>`;
    const hp = `${(p.hp / 2).toFixed(1)} / ${p.maxHp / 2} hearts`;
    this.bagEl.innerHTML = `<div class="panel"><div class="ttl txt">Bag</div><div class="sub">${hp}  ·  air ${Math.round(this.o2)}%  ·  lamp ${Math.round(this.batt)}%  ·  ${this.g.items.s.gems} ◆</div>
      <div class="tabs">${tabs}</div><div class="rows">${list}</div>
      <div class="msg">${this.g.touch ? 'Tap to eat, equip or wear' : 'A/D tabs  ·  W/S choose  ·  Enter use  ·  H quick-eat  ·  Esc close'}</div><div class="close btnx">CLOSE</div></div>`;
  }
  // ---------------------------------------------------------------- crafting (the Exchange Post's second page)
  canCraft(r) { return Object.entries(r.need).every(([id, n]) => this.count(id) >= n); }
  craft(r) {
    const g = this.g;
    if (!this.canCraft(r)) { g.audio.play('bad', 0.6); return 'Missing ingredients.'; }
    const d = ITEMS[r.out];
    if (d && g.items.has(r.out)) { g.audio.play('bad', 0.6); return 'You already have that.'; }
    for (const [id, n] of Object.entries(r.need)) this.take(id, n);
    if (d) g.items.grant(r.out, false); else this.add(r.out, 1, true);
    g.audio.play('chime', 0.8); g.atmo.flash(0.15);
    return `Crafted ${nameOf(r.out)}.`;
  }

  // ---------------------------------------------------------------- HUD
  hud(dt) {
    const g = this.g, p = g.player, R = g.region;
    const showO2 = this.under || this.o2 < 99.5;
    this.o2El.style.display = showO2 ? 'flex' : 'none';
    if (showO2) { this.o2El.firstChild.style.width = this.o2.toFixed(1) + '%'; this.o2El.lastChild.textContent = 'AIR'; this.o2El.classList.toggle('low', this.o2 < 25); }
    const showB = R?.kind === 'chasm' || this.batt < 99.5;
    this.battEl.style.display = showB ? 'flex' : 'none';
    if (showB) { this.battEl.firstChild.style.width = this.batt.toFixed(1) + '%'; this.battEl.lastChild.textContent = 'LAMP'; this.battEl.classList.toggle('low', this.batt < 20); }
    this.tripEl.style.display = this.tripT > 0 ? 'block' : 'none';
    if (this.tripT > 0) this.tripEl.textContent = `Pink dream  ${Math.ceil(this.tripT)}s`;
    const fc = this.foodCount(), want = p && p.hp < p.maxHp - 0.5 && fc > 0;
    this.foodEl.style.display = want ? 'block' : 'none';
    if (want) this.foodEl.textContent = `${g.touch ? 'EAT' : 'H'}  eat  ·  ${fc} food`;
    document.body.classList.toggle('dreaming', this.tripK > 0.02);
  }
}
