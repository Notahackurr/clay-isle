// New island and underworld creatures: beach crabs, forest/cave beetles, cave bats and deep-water anglers.
// Each one reads clearly: it notices you, telegraphs (flash + wind-up), commits to an attack, then recovers
// (open to a punish). Meshy models rebuilt as skinned meshes with their own skeletons and clips (rig.js).
import * as THREE from 'three';
import { C, clamp, damp, approachAngle, headingOf, ss, lerp, rand } from './core.js';
import { node, colorScale, ownMaterials } from './assets.js';
import { CreatureRig } from './rig.js';

const RAD = Math.PI / 180;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const FOES = {
  crab:   { model: 'crab', hp: 3, speed: 2.4, sight: 9, tele: 0.6, atk: 0.35, rec: 0.8, dmg: 1, reach: 3.2, lunge: 3.2, r: 0.7, yaw: 0, medium: 'land', hz: 0.45, gem: 0.35 },
  beetle: { model: 'beetle', hp: 5, speed: 3.0, sight: 14, tele: 0.75, atk: 0.75, rec: 1.1, dmg: 1.5, reach: 7, lunge: 8, r: 0.75, yaw: 0, medium: 'land', hz: 0.5, gem: 0.5 },
  bat:    { model: 'bat', hp: 2, speed: 4.2, sight: 16, tele: 0.45, atk: 0.6, rec: 1.0, dmg: 1, reach: 9, lunge: 0, r: 0.6, yaw: 0, medium: 'air', hz: 0.3, gem: 0.3 },
  eel:    { model: 'eel', hp: 4, speed: 3.6, sight: 13, tele: 0.5, atk: 0.42, rec: 0.9, dmg: 1.5, reach: 4.2, lunge: 4.5, r: 0.75, yaw: 90, medium: 'water', hz: 0.45, gem: 0.5 },
};

export class Foe {
  constructor(game, kind, x, y, z, home = 'world') {
    const S = this.S = FOES[kind];
    this.g = game; this.kind = kind; this.home = home; this.big = false;
    this.root = node(game.W);
    this.rig = new CreatureRig(game.assets, kind, S.model);
    this.body = ownMaterials(this.rig.root); this.root.add(this.body);
    this.body.rotation.z = S.yaw * RAD;
    this.pos = V(x, y, z); this.origin = this.pos.clone(); this.vel = V(); this.knock = V();
    this.h = rand(0, 360); this.hp = this.maxHp = S.hp;
    this.state = 'idle'; this.stT = rand(0, 2); this.t = rand(0, 10); this.flash = 0;
    this.alive = true; this.dying = 0; this.hitRadius = S.r; this.meleeOk = true; this.spawnT = 0.4;
    this.hover = z; this.dir = V(); this._cs = ''; this.hitDone = false;
    this.root.position.copy(this.pos);
  }
  hitCenter() { return V(this.pos.x, this.pos.y, this.pos.z + this.S.hz); }
  lockPoint() { return this.hitCenter(); }
  set(s) { this.state = s; this.stT = 0; }
  takeHit(dmg, d, src) {
    if (!this.alive) return;
    const g = this.g;
    const punish = this.state === 'recover' ? 1.5 : 1;
    this.hp -= dmg * punish; this.flash = 0.14;
    if (d) this.knock = V(d.x, d.y, this.S.medium === 'land' ? 0 : d.z || 0).multiplyScalar(src === 'sword' ? 6 : 3.5);
    g.audio.play('hit', 0.7, rand(1.0, 1.25));
    g.fx.burst(this.hitCenter(), this.kind === 'crab' ? [0.85, 0.2, 0.2] : this.kind === 'eel' ? [0.2, 0.25, 0.5] : [0.4, 0.25, 0.6], { n: 6, speed: 4, size: 0.1 });
    if (this.hp <= 0) this.die();
    else if (this.state === 'tele') { this.set('recover'); g.banner('', 'Interrupted!', 0.6, true); }
    else if (this.state !== 'atk') this.set('hurt');
  }
  die() {
    const g = this.g;
    this.alive = false; this.dying = 0;
    g.audio.play('squish', 0.9, 1.2);
    g.fx.burst(this.hitCenter(), [0.55, 0.36, 0.5], { n: 14, speed: 6, size: 0.14, up: 5 });
    if (Math.random() < this.S.gem) g.items?.dropGem(this.hitCenter(), 1 + (Math.random() < 0.3 ? 1 : 0));
    if (Math.random() < 0.18) g.combat.dropHeart(this.pos);
    g.onEnemyKilled(this);
  }
  remove() { this.root.removeFromParent(); }
  _medium() {
    const g = this.g, gz = g.ground(this.pos.x, this.pos.y, this.pos.z + 1), wz = g.waterZ(this.pos.x, this.pos.y);
    return { gz, wz };
  }
  update(dt) {
    const g = this.g, S = this.S, p = g.player;
    if (!this.alive) {
      this.dying += dt;
      const k = this.dying / 0.35;
      this.root.scale.set(1 + 0.5 * k, 1 + 0.5 * k, Math.max(0.02, 1 - k));
      if (k >= 1) { this.remove(); return false; }
      return true;
    }
    this.t += dt; this.stT += dt; this.flash = Math.max(0, this.flash - dt);
    if (this.spawnT > 0) this.spawnT -= dt;
    const to = p.pos.clone().sub(this.pos), dist = to.length(), flatD = Math.hypot(to.x, to.y);
    let aggro = p.alive && dist < S.sight && p.state !== 'cine';
    if (this.home === 'world' && this.pos.distanceTo(this.origin) > 26) aggro = false;
    if (this.home === 'world' && g.calmZone(p.pos.x, p.pos.y, 1.5)) aggro = false;
    if (S.medium === 'water' && p.state !== 'swim') aggro = false;
    let want = V();
    const s = this.state;
    if (s === 'idle') {
      // wander about home
      if (aggro) this.set('chase');
      else {
        if (!this.wander || this.stT > 3) { this.stT = 0; this.wander = this.origin.clone().add(V(rand(-5, 5), rand(-5, 5), S.medium === 'land' ? 0 : rand(-2, 2))); }
        const d = this.wander.clone().sub(this.pos); if (S.medium === 'land') d.z = 0;
        if (d.length() > 0.8) want = d.normalize().multiplyScalar(S.speed * 0.35);
      }
    } else if (s === 'chase') {
      if (!aggro) this.set('idle');
      else {
        const d = to.clone(); if (S.medium === 'land') d.z = 0;
        if (S.medium === 'air') { d.z = 0; const side = V(-to.y, to.x, 0).normalize(); d.normalize().multiplyScalar(flatD > 5 ? 1 : -0.3).addScaledVector(side, 0.8); }
        want = d.normalize().multiplyScalar(S.speed);
        if (dist < S.reach && this.stT > 0.5 && (S.medium !== 'land' || Math.abs(to.z) < 1.8)) {
          this.set('tele'); g.audio.play(this.kind === 'bat' ? 'click' : 'mud', 0.6, this.kind === 'bat' ? 2.2 : 1.5);
        }
      }
    } else if (s === 'tele') {
      want = V();
      if (this.stT >= S.tele) {
        this.set('atk'); this.hitDone = false;
        const aim = p.pos.clone().add(V(0, 0, S.medium === 'land' ? 0 : 0.9)).addScaledVector(p.vel, 0.2);
        this.dir = aim.sub(this.pos); if (S.medium === 'land') this.dir.z = 0;
        this.atkFrom = this.pos.clone();
        this.atkLen = S.medium === 'air' ? this.dir.length() * 1.15 : Math.min(this.dir.length() + 0.5, S.lunge);
        this.dir.normalize();
      }
    } else if (s === 'atk') {
      const k = clamp(this.stT / S.atk, 0, 1);
      const e = this.kind === 'bat' ? k : 1 - (1 - k) * (1 - k);
      const np = this.atkFrom.clone().addScaledVector(this.dir, this.atkLen * e);
      if (this.kind === 'bat') np.z += -Math.sin(k * Math.PI) * 0.5;
      this.pos.copy(np);
      if (!this.hitDone && p.pos.clone().add(V(0, 0, 0.9)).distanceTo(this.hitCenter()) < 1.25 + S.r * 0.6)
        if (p.takeDamage(S.dmg, this.pos, 6)) this.hitDone = true;
      if (k >= 1) { this.set('recover'); if (this.kind === 'beetle') { g.fx.dust(this.pos, 6); g.audio.play('land', 0.4); } }
    } else if (s === 'recover') {
      if (this.stT > S.rec) this.set(aggro ? 'chase' : 'idle');
    } else if (s === 'hurt') {
      if (this.stT > 0.3) this.set(aggro ? 'chase' : 'idle');
    }
    if (s !== 'atk') {
      this.vel.lerp(want, 1 - Math.exp(-dt * 5));
      const mv = this.vel.clone().add(this.knock).multiplyScalar(dt);
      let nx = this.pos.x + mv.x, ny = this.pos.y + mv.y, nz = this.pos.z + mv.z;
      [nx, ny] = g.pushXY(nx, ny, nz, S.r * 0.8);
      // land critters keep out of deep water; swimmers keep in it
      const gz = g.ground(nx, ny, nz + 1), wz = g.waterZ(nx, ny);
      if (S.medium === 'land' && wz - gz > 0.35 && !g.region) { nx = this.pos.x; ny = this.pos.y; this.wander = null; }
      if (S.medium === 'water' && wz - gz < 1.2) { nx = this.pos.x; ny = this.pos.y; this.wander = null; }
      this.pos.x = nx; this.pos.y = ny; this.pos.z = nz;
      if (this.vel.lengthSq() > 0.05 && s !== 'tele') this.h = approachAngle(this.h, headingOf(this.vel.x, this.vel.y), 6, dt);
    }
    if (s === 'tele' || s === 'atk') this.h = approachAngle(this.h, headingOf(this.dir.x || to.x, this.dir.y || to.y), 10, dt);
    this.knock.multiplyScalar(Math.exp(-dt * 6));
    // height by medium
    const { gz, wz } = this._medium();
    if (S.medium === 'land') this.pos.z = g.ground(this.pos.x, this.pos.y, this.pos.z + 1);
    else if (S.medium === 'air') {
      const tz = s === 'atk' ? this.pos.z : Math.max(gz + 2.2, Math.min((aggro ? p.pos.z + 2.6 : this.hover), g.ceil(this.pos.x, this.pos.y, this.pos.z) - 1));
      if (s !== 'atk') this.pos.z = damp(this.pos.z, tz, 2.5, dt);
      this.pos.z = Math.max(this.pos.z, gz + 0.6);
    } else {
      if (s !== 'atk') { const tz = aggro ? p.pos.z + 0.6 : this.hover; this.pos.z = damp(this.pos.z, tz, 1.5, dt); }
      this.pos.z = clamp(this.pos.z, gz + 0.5, Math.min(wz - 0.6, g.ceil(this.pos.x, this.pos.y, this.pos.z) - 0.6));
    }
    this._visual(dt);
    return true;
  }
  _visual(dt) {
    const s = this.state, t = this.t, k = this.kind;
    let sx = 1, sy = 1, sz = 1, bob = 0, roll = 0, pitch = 0;
    const spd = this.vel.length(), moving = spd > 0.4;
    // skeletal clips by state; locomotion speed follows ground speed
    const R = this.rig;
    if (s === 'tele') R.play('tele', 0.08, 0.6 / this.S.tele);
    else if (s === 'atk') R.play('atk', 0.05, 1);
    else if (s === 'hurt') R.play('hurt', 0.05);
    else if (moving || k === 'bat') { R.play('move', 0.2); R.speed(k === 'bat' ? 1 : clamp(spd / this.S.speed, 0.6, 1.6)); }
    else R.play('idle', 0.3);
    R.update(dt);
    if (k === 'bat') bob = Math.sin(t * 5) * 0.15;
    else if (k === 'eel') pitch = clamp(this.vel.z * 6, -30, 30);
    if (s === 'recover') sz *= 0.94 + 0.03 * Math.sin(t * 6);
    const sp = this.spawnT > 0 ? 1 - this.spawnT / 0.4 : 1;
    this.root.scale.set(sx * sp, sy * sp, sz * sp);
    this.root.position.set(this.pos.x, this.pos.y, this.pos.z + bob);
    this.root.rotation.order = 'ZXY';
    this.root.rotation.set(pitch * RAD, roll * RAD, this.h * RAD);
    let cs;
    if (this.flash > 0) cs = [2.2, 1.7, 1.5];
    else if (s === 'tele') { const w = 0.5 + 0.5 * Math.sin(this.stT * 30); cs = [1 + 0.9 * w, 1 - 0.2 * w, 1 - 0.3 * w]; }
    else if (s === 'recover') cs = [0.8, 0.8, 0.95];
    else cs = [1, 1, 1];
    const key = cs.map((v) => v.toFixed(2)).join();
    if (key !== this._cs) { this._cs = key; colorScale(this.body, ...cs); }
  }
}
