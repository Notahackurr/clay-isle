// Antler-1 (player), mudlings, Grumbleback the Kiln Golem, boulders, crossbow bolts and heart pickups.
import * as THREE from 'three';
import { C, clamp, damp, approachAngle, headingOf, dirOf, wrapDeg, ss, lerp, rand, height, CLOCK, groundAt, waveZ } from './core.js';
import { AnimController, node, lookBasis, colorScale, ownMaterials } from './assets.js';
import { lumpySphere, clayMaterial, fxMesh } from './fx.js';
import { toonify } from './look.js';
import { ITEMS } from './items.js';

const P = C.PLAYER, M = C.MUDLING, G = C.GOLEM, RAD = Math.PI / 180;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const flat = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

const ANIMS = { idle: 'deer_idle', walk: 'deer_walk', run: 'deer_run', slash: 'deer_slash', roll: 'deer_roll', jump: 'deer_jump', shoot: 'deer_shoot', hit: 'deer_hit',
  swim: 'deer_swim', swim_idle: 'deer_swim_idle', climb: 'deer_climb', jumpatk: 'deer_jumpatk' };
const SLASH = { start: 8, end: 60, speed: 1.8, hit: [17, 33], combo: [26, 46] };
const SPIN = { start: 12, end: 56, speed: 1.7, hit: [18, 38] };
const ROLL = { start: 8, end: 50 };
const JUMP_UP = { start: 46, end: 60, speed: 1.6 };
const JUMP_LAND = { start: 68, end: 86, speed: 2.2 };
const SHOOT_IN = { start: 16, end: 40, speed: 2.6 };
const SHOOT_OUT = { start: 84, end: 108, speed: 2.4 };
const HIT = { start: 0, end: 30, speed: 1.7 };
const SLAM_AIR = { start: 40, end: 70, speed: 1.6 };
const SLAM_HIT = { start: 92, end: 130, speed: 2.0 };
const SHOOT_YAW = -90;
const FALL_SAFE = 7;
// melee models: axis from grip end to tip in the normalised model, and where along it the hand closes
const MELEE_MOUNT = { sword: [V(1, 0, 0), 0.11], csword: [V(0, 0, -1), 0.1], shovel: [V(-1, 0, -1).normalize(), 0.12] };
const SWIM = { speed: 4.6, sprint: 15.2, surf: 0.75 };

// the crystal sword model stands in a little display base at its tip: fold those vertices into the point
function trimBase(root, zCut) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4(), T = V();
  root.traverse((m) => {
    if (!m.isMesh) return;
    const rel = new THREE.Matrix4().copy(root.matrixWorld).invert().multiply(m.matrixWorld);
    inv.copy(rel).invert();
    const geo = m.geometry.clone(), pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      T.fromBufferAttribute(pos, i).applyMatrix4(rel);
      if (T.z < zCut) { T.set(T.x * 0.15, T.y * 0.15, zCut); T.applyMatrix4(inv); pos.setXYZ(i, T.x, T.y, T.z); }
    }
    geo.computeVertexNormals(); m.geometry = geo;
  });
}

export class Player {
  constructor(game) {
    this.g = game;
    const rig = game.assets.actor('deer', ANIMS, P.height);
    this.rig = rig; this.holder = rig.holder; this.squash = rig.squash;
    game.W.add(this.holder);
    this.anim = new AnimController(rig, { walkSpeed: P.walk, runSpeed: P.run, walkRate: 1.55, runRate: 1.18 });
    const s = C.SITES.spawn;
    this.spawn = V(s.x, s.y - 2, height(s.x, s.y - 2));
    this.pos = this.spawn.clone(); this.vel = V(); this.vz = 0;
    this.h = 180; this.visH = 180;
    this.onGround = true; this.coyote = 0; this.jbuf = 0; this.jumpCut = false;
    this.stamina = P.stamina; this.staminaLock = 0; this.hp = P.max_hp; this.inv = 0;
    this.state = 'move'; this.stT = 0; this.comboQueued = false; this.comboIdx = 0; this.swingHit = new Set();
    this.lockTarget = null; this.aiming = false; this.aimReady = 0; this.shootCd = 0; this.sprintK = 0;
    this.airT = 0; this.knock = V(); this.checkpoint = this.spawn.clone(); this.lastSafe = this.spawn.clone(); this.safeT = 0;
    this.deaths = 0; this.god = false; this.deadT = 0; this.stepPhase = 0; this.landSquash = 0; this.spinVis = 0;
    this.shootTarget = null; this.pendingShot = false; this.fallTop = this.pos.z; this.swimPitch = 0;
    this.mounts = {};
    this._attachWeapons();
    this.holder.position.copy(this.pos);
  }
  get maxHp() { return this.g.items ? this.g.items.maxHp() : P.max_hp; }

  _bone(n) { return this.rig.scene.getObjectByName(n); }
  _attachWeapons() {
    const g = this.g, A = g.assets, W = g.W;
    const an = this.anim;
    const isl = (o) => W.worldToLocal(o.getWorldPosition(V()));
    this.holder.position.set(0, 0, 0); this.holder.rotation.set(0, 0, 0);
    an._pose({ idle: [1, 0] });
    this.holder.updateMatrixWorld(true);
    const hand = this._bone('mixamorigRightHand'), fing = this._bone('mixamorigRightHandMiddle4'), spine = this._bone('mixamorigSpine2');
    this.handR = hand; this.head = this._bone('mixamorigHead');
    const H = isl(hand), F = isl(fing).sub(H).normalize();
    const U = V(0, 0.65, 0.75).normalize();
    const B = U.clone().sub(F.clone().multiplyScalar(U.dot(F))).normalize();
    const place = (obj, pos, basis) => {   // build obj in island space, then hang it on a bone keeping its pose
      W.add(obj);
      const m = basis.clone().setPosition(pos);
      obj.matrix.copy(m); obj.matrix.decompose(obj.position, obj.quaternion, obj.scale);
      obj.updateMatrixWorld(true);
    };
    const Sp = isl(spine);
    // a melee model re-centred on its grip with its blade along +X
    const meleeGroup = (name) => {
      const [axis, f] = MELEE_MOUNT[name], b = A.box(name), c = b.getCenter(V());
      let lo = 1e9, hi = -1e9;
      for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) { const d = V(x, y, z).sub(c).dot(axis); lo = Math.min(lo, d); hi = Math.max(hi, d); }
      const grp = new THREE.Group(), inner = new THREE.Group(); grp.add(inner);
      const m = A.make(name, inner);
      if (name === 'csword') trimBase(m, b.min.z + (b.max.z - b.min.z) * 0.1);
      m.position.copy(c.clone().addScaledVector(axis, lo + f * (hi - lo))).negate();
      inner.quaternion.setFromUnitVectors(axis, V(1, 0, 0));
      return grp;
    };
    for (const name of Object.keys(MELEE_MOUNT)) {
      const hg = meleeGroup(name);
      place(hg, H.clone().addScaledVector(F, 0.05), new THREE.Matrix4().makeBasis(B, F, new THREE.Vector3().crossVectors(B, F)));
      hand.attach(hg); hg.visible = false;
      const bg = meleeGroup(name);
      place(bg, Sp.clone().add(V(0.12, -0.24, -0.05)), lookBasis(V(0.45, 0.15, -1), V(0, -1, 0)));
      spine.attach(bg); bg.visible = false;
      this.mounts[name] = { hand: hg, back: bg };
    }
    // ranged weapons on the back, and in hand in the aim pose of the side-shot clip
    const backRanged = (name) => {
      const xb = A.box(name), grp = new THREE.Group();
      const x1 = A.make(name, grp); x1.position.set(-(xb.min.x + xb.max.x) / 2, -(xb.min.y + xb.max.y) / 2, -(xb.min.z + xb.max.z) / 2);
      place(grp, Sp.clone().add(V(-0.05, -0.26, 0.08)), lookBasis(V(0, 0, 1), V(0, -1, 0)));
      grp.rotateY(90 * RAD); grp.rotateZ(35 * RAD); grp.updateMatrixWorld(true);
      spine.attach(grp); grp.visible = false;
      return grp;
    };
    const backs = {};
    for (const name of ['crossbow', 'rcrossbow', 'm4']) backs[name] = backRanged(name);
    an._pose({ shoot: [1, 40] });
    this.holder.updateMatrixWorld(true);
    const H2 = isl(hand);
    const D = dirOf(SHOOT_YAW), Dv = V(D[0], D[1], 0.05).normalize();
    for (const name of ['crossbow', 'rcrossbow', 'm4']) {
      const xb = A.box(name), Lx = xb.max.x - xb.min.x, grp = new THREE.Group();
      const x2 = A.make(name, grp, null, 90);
      x2.position.set(-(xb.min.y + xb.max.y) / 2, -(xb.min.x + (name === 'm4' ? 0.45 : 0.38) * Lx), -(xb.min.z + xb.max.z) / 2 + 0.02);
      const muzzle = new THREE.Object3D(); muzzle.position.set(0, Lx * 0.62, 0.05); grp.add(muzzle);
      place(grp, H2, lookBasis(Dv, V(0, 0, 1)));
      hand.attach(grp); grp.visible = false;
      this.mounts[name] = { hand: grp, back: backs[name], muzzle };
    }
    an._pose({ idle: [1, 0] });
    this.holder.updateMatrixWorld(true);
    this.headPos = isl(this.head);
    this.hats = {};
    this.bow = false;
    this.refreshWeapons();
  }
  applyCosmetics() {
    const it = this.g.items; if (!it) return;
    const W = this.g.W, A = this.g.assets;
    for (const h of Object.values(this.hats)) h.visible = false;
    const hid = it.s.equip.hat;
    if (hid) {
      if (!this.hats[hid]) {
        // build at the idle pose so the hat sits on the head bone
        const keep = [this.holder.position.clone(), this.holder.rotation.z, this.squash.rotation.clone()];
        this.holder.position.set(0, 0, 0); this.holder.rotation.set(0, 0, 0); this.squash.rotation.set(0, 0, 0);
        this.anim._pose({ idle: [1, 0] }); this.holder.updateMatrixWorld(true);
        const hp = W.worldToLocal(this.head.getWorldPosition(V()));
        const grp = new THREE.Group(); W.add(grp);
        const m = A.make(ITEMS[hid].model, grp);
        m.position.z = hid === 'hat1' ? -0.32 : -0.02;
        grp.position.copy(hp).add(V(0, 0.02, hid === 'hat1' ? 0.12 : 0.2)); grp.updateMatrixWorld(true);
        this.head.attach(grp); this.hats[hid] = grp;
        this.holder.position.copy(keep[0]); this.holder.rotation.z = keep[1]; this.squash.rotation.copy(keep[2]);
      }
      this.hats[hid].visible = true;
    }
    const fur = it.s.equip.fur, t = fur ? ITEMS[fur].tint : [1, 1, 1];
    this.rig.scene.traverse((m) => { if (m.isSkinnedMesh) { const T = colorScale; T(m, ...t); } });
  }
  refreshWeapons() {
    const it = this.g.items;
    const mel = it ? (it.tool() ? 'shovel' : it.s.equip.melee) : 'sword', rng = it ? it.s.equip.ranged : 'crossbow';
    this.meleeId = mel; this.rangedId = rng;
    for (const [name, m] of Object.entries(this.mounts)) {
      const isMel = name in MELEE_MOUNT;
      if (isMel) { m.hand.visible = !this.bow && name === mel; m.back.visible = this.bow && name === mel; }
      else { m.hand.visible = this.bow && name === rng; m.back.visible = !this.bow && name === rng && mel !== 'shovel' || (!this.bow && name === rng); }
    }
    this.muzzle = this.mounts[rng].muzzle;
  }
  weapons(bow) { if (bow !== this.bow) { this.bow = bow; this.refreshWeapons(); } }
  setState(s) { this.state = s; this.stT = 0; }
  forward() { const d = dirOf(this.h); return V(d[0], d[1], 0); }
  teleport(x, y, h = null, z = null) {
    this.pos.set(x, y, z ?? this.g.ground(x, y, 1e9)); this.vel.set(0, 0, 0); this.vz = 0; this.lastSafe.copy(this.pos); this.fallTop = this.pos.z;
    if (h != null) this.h = this.visH = h;
    this.holder.position.copy(this.pos);
  }
  get alive() { return this.state !== 'dead'; }
  muzzlePos() { return this.g.toIsland(this.muzzle.getWorldPosition(V())); }

  update(dt, inp) {
    const g = this.g;
    this.stT += dt; if (this.digShowT > 0) this.digShowT -= dt;
    this.inv = Math.max(0, this.inv - dt); this.shootCd = Math.max(0, this.shootCd - dt);
    this.jbuf = Math.max(0, this.jbuf - dt); this.coyote = Math.max(0, this.coyote - dt);
    this.staminaLock = Math.max(0, this.staminaLock - dt);
    // once emptied, sprinting waits until the bar has refilled a third: no more stutter at the bottom
    if (this.exhausted && this.stamina >= P.stamina * P.exhaust_k) this.exhausted = false;
    if (['climb', 'mantle', 'cine', 'dead'].includes(this.state)) this.stamina = Math.min(P.stamina, this.stamina + P.stamina_regen * 0.6 * dt);
    if (this.state === 'cine') { if (!this.puppet) this._integrate(dt, V(), 0, true); this._visual(dt); return; }
    if (this.state === 'dead') { this._dead(dt); this._visual(dt); return; }
    const cam = g.camrig, f = cam.forward(), r = cam.right();
    const wish = r.clone().multiplyScalar(inp.mx).addScaledVector(f, inp.my);
    let wl = wish.length();
    if (wl > 1) { wish.multiplyScalar(1 / wl); wl = 1; }
    if (inp.pressed.has('lock')) {
      if (this.lockTarget) this.lockTarget = null;
      else { this.lockTarget = g.bestLockTarget(this.pos, cam.forward()); if (!this.lockTarget) cam.yaw = this.h; }
      g.audio.play('click', 0.5);
    }
    if (this.lockTarget) {
      const lp = this.lockTarget.lockPoint();
      if (!this.lockTarget.alive || lp.distanceTo(this.pos) > 26) this.lockTarget = null;
    }
    if (inp.pressed.has('jump')) this.jbuf = ['slash', 'spin', 'roll', 'hurt', 'slam'].includes(this.state) ? 0.4 : P.buffer;
    // buffer roll / slash / shot pressed during an action so it fires the moment that action can be cancelled
    if (['slash', 'spin', 'roll', 'hurt', 'aim_out', 'slam'].includes(this.state)) for (const a of ['roll', 'attack', 'shoot']) if (inp.pressed.has(a)) this.abuf = { a, t: 0.45 };
    if (this.abuf && (this.abuf.t -= dt) <= 0) this.abuf = null;
    const want = (a) => inp.pressed.has(a) || (this.abuf && this.abuf.a === a);
    if (inp.released.has('jump') && this.vz > 0 && !this.jumpCut && this.state === 'move' && !this.onGround) { this.vz *= 0.55; this.jumpCut = true; }
    const sprinting = inp.held.has('sprint') && wl > 0.3 && (this.onGround || this.state === 'swim') && this.stamina > 1 && this.staminaLock <= 0 && !this.exhausted && (this.state === 'move' || this.state === 'swim');
    this.sprintK = damp(this.sprintK, sprinting ? 1 : 0, 5, dt);
    const slot = g.items ? g.items.slot : 'melee', rdef = ITEMS[this.rangedId] || ITEMS.crossbow;
    const st = this.state;
    let wantV = V(), cap = 0;
    if (st === 'move') {
      this.vineCool = Math.max(0, (this.vineCool || 0) - dt);
      const vine = this.vineCool > 0 ? null : g.region?.vineNear?.(this.pos);
      if (vine && (this.jbuf > 0 || (!this.onGround && this.vz < 0))) { this._startClimb(vine); }
      else if (want('roll') && this.onGround && this._spend(P.roll_cost)) { this.abuf = null; this._startRoll(wl > 0.2 ? wish : this.forward()); }
      else if (inp.held.has('aim') && this.onGround) { this.abuf = null; this._startAim(); }
      else if (want('shoot') && this.onGround && this.shootCd <= 0) { this.abuf = null; this._startQuickshot(); }
      else if (want('attack') && !this.onGround && this.airT > 0.12 && slot !== 'ranged') { this.abuf = null; this._startSlam(); }
      else if ((want('attack') || (rdef.auto && inp.held.has('attack'))) && slot === 'ranged' && this.onGround && this.shootCd <= 0) { this.abuf = null; this._startQuickshot(); }
      else if (want('attack') && slot === 'tool' && this.onGround) { this.abuf = null; this._startDig(); }
      else if (want('attack') && slot === 'melee') { this.abuf = null; this._startSlash(wish, wl, false); }
      else if (this.jbuf > 0 && (this.onGround || this.coyote > 0)) this._jump();
      if (this.state === 'move') {
        const spd = (sprinting ? P.sprint : P.walk) * wl;
        if (wl > 0.05) wantV = wish.clone().multiplyScalar(spd / Math.max(wl, 1e-3));
        if (wl > 0.05) {
          if (this.lockTarget) { const d = this.lockTarget.lockPoint().sub(this.pos); this.h = approachAngle(this.h, headingOf(d.x, d.y), P.turn, dt); }
          else this.h = approachAngle(this.h, headingOf(wish.x, wish.y), P.turn * (this.onGround ? 1 : 0.5), dt);
        }
        cap = P.run;
      }
    } else if (st === 'slash' || st === 'spin') {
      const spec = st === 'slash' ? SLASH : SPIN, fr = this.anim.frame();
      if (spec.hit[0] - 3 <= fr && fr <= spec.hit[0] + 4) wantV = this.forward().multiplyScalar(st === 'slash' ? 4.5 : 2.5);
      if (st === 'slash' && inp.pressed.has('attack') && fr >= 12) this.comboQueued = true;
      if (st === 'slash' && this.comboQueued && fr >= SLASH.combo[0]) this._startSlash(wish, wl, this.comboIdx >= 1);
      else if (fr >= spec.hit[1] - 2 && want('roll') && this._spend(P.roll_cost)) { this.abuf = null; this._startRoll(wl > 0.2 ? wish : this.forward()); }
      else if (fr >= spec.hit[1] + 2 && this.jbuf > 0 && this.onGround) { this._toMove(); this._jump(); }
      else if (fr >= spec.hit[1] + 4 && wl > 0.4) this._toMove();
      else if (!this.anim.busy('melee')) this._toMove();
      if (this.state === 'slash' || this.state === 'spin') {
        this._meleeHits(this.state === 'slash' ? SLASH : SPIN, this.state);
        if (this.state === 'spin') this.spinVis = 360 * ss(SPIN.hit[0] - 4, SPIN.hit[1], this.anim.frame());
      }
    } else if (st === 'slam') {
      if (!this.slamLanded) { wantV = this.vel.clone().multiplyScalar(0.3); this.vz = Math.min(this.vz, this.stT < 0.12 ? 4 : -26); }
      else if (this.stT > 0.42 || (this.stT > 0.25 && (wl > 0.4 || want('roll') || this.jbuf > 0))) this._toMove();
    } else if (st === 'dig') {
      // one shovel strike per swing; hold attack to keep digging
      const k = this.stT;
      if (!this.digStruck && k >= 0.3) {
        this.digStruck = true;
        const fp = this.pos.clone().addScaledVector(this.forward(), 0.75);
        const r = g.digStrike(fp);
        if (r === false) { this._toMove(); }
        else {
          fp.z = g.ground(fp.x, fp.y, this.pos.z + 1);
          g.fx.burst(fp, [0.42, 0.28, 0.16], { n: 14, speed: 4.5, size: 0.16, up: 6 }); g.audio.play('crumble', 0.55, 1.3 + Math.random() * 0.3); g.camrig.shake(r === 'broke' ? 0.5 : 0.07);
          if (r === 'broke') { this.setState('cine'); return; }
        }
      }
      if (this.state === 'dig' && k > 0.56) {
        if (inp.held.has('attack') || want('attack')) { this.abuf = null; this._startDig(true); }
        else this._toMove();
      } else if (want('roll') && this._spend(P.roll_cost)) this._startRoll(wl > 0.2 ? wish : this.forward());
      else if (wl > 0.3 && k > 0.4) this._toMove();
    } else if (st === 'roll') {
      const k = this.stT / P.roll_time, sp = P.roll_speed * (1 - 0.55 * k * k);
      if (wl > 0.2) this.h = approachAngle(this.h, headingOf(wish.x, wish.y), 3, dt);   // slight steering mid-roll
      wantV = this.forward().multiplyScalar(sp);
      if (k >= 0.72 && (want('attack') || (this.jbuf > 0 && this.onGround))) this._toMove();
      else if (k >= 0.85 && wl > 0.3) this._toMove();
      else if (k >= 1) this._toMove();
    } else if (st === 'aim') {
      this.weapons(true); this.aiming = true;
      const ad = cam.aimDir();
      this.h = approachAngle(this.h, headingOf(ad.x, ad.y) - SHOOT_YAW, 25, dt);
      this.aimReady = Math.min(1, this.aimReady + dt * 4);
      // strafe while aiming
      if (wl > 0.05) wantV = wish.clone().multiplyScalar(P.walk * 0.6);
      const trig = rdef.auto ? (inp.held.has('attack') || inp.held.has('shoot')) : (inp.pressed.has('attack') || inp.pressed.has('shoot'));
      if (trig && this.shootCd <= 0 && this.aimReady >= 1) this._fire(ad, true);
      if (!inp.held.has('aim')) {
        this.aiming = false;
        this.anim.play('shoot', { ...SHOOT_OUT, fade_in: 0.05, fade_out: 0.2, tag: 'bow' });
        this.setState('aim_out');
      } else if (inp.pressed.has('roll') && this._spend(P.roll_cost)) {
        this.aiming = false; this.weapons(false); this._startRoll(wl > 0.2 ? wish : this.forward());
      } else if (inp.pressed.has('jump') && this.onGround) { this.aiming = false; this.weapons(false); this._toMove(); this._jump(); }
    } else if (st === 'aim_out') {
      if (wl > 0.05) wantV = wish.clone().multiplyScalar(P.walk * 0.6);
      if (!this.anim.busy('bow') || wl > 0.5) { this.weapons(false); this._toMove(); }
    } else if (st === 'quickshot') {
      const tgt = this.shootTarget;
      if (tgt && tgt.alive) { const d = tgt.hitCenter().sub(this.pos); this.h = approachAngle(this.h, headingOf(d.x, d.y) - SHOOT_YAW, 30, dt); }
      else this.h = approachAngle(this.h, headingOf(f.x, f.y) - SHOOT_YAW, 14, dt);
      if (wl > 0.05) wantV = wish.clone().multiplyScalar(P.walk * 0.45);
      const fr = this.anim.frame();
      const ready = rdef.auto ? this.stT > 0.08 : fr >= 36;
      const aimAt = () => {
        if (tgt && tgt.alive) return tgt.hitCenter().sub(this.muzzlePos());
        const d = dirOf(this.h + SHOOT_YAW); return V(d[0], d[1], 0.02);
      };
      if (this.pendingShot && ready) {
        this.pendingShot = false;
        this._fire(aimAt(), false);
        if (!rdef.auto) this.anim.play('shoot', { ...SHOOT_OUT, fade_in: 0.04, fade_out: 0.18, tag: 'bow' });
      } else if (rdef.auto && !this.pendingShot) {
        if ((inp.held.has('attack') || inp.held.has('shoot')) && this.shootCd <= 0) { if (!(tgt && tgt.alive)) this.shootTarget = this.lockTarget || g.bestShotTarget(this.pos, cam.forward()); this._fire(aimAt(), false); }
        else if (!inp.held.has('attack') && !inp.held.has('shoot') && this.shootCd <= 0) { this.weapons(false); this._toMove(); }
      } else if (!this.pendingShot && (!this.anim.busy('bow') || (wl > 0.5 && this.stT > 0.35))) { this.weapons(false); this._toMove(); }
      if (this.state === 'quickshot' && inp.pressed.has('roll') && this._spend(P.roll_cost)) { this.weapons(false); this._startRoll(wl > 0.2 ? wish : this.forward()); }
    } else if (st === 'hurt') {
      if (this.stT > 0.18 && want('roll') && this._spend(P.roll_cost)) { this.abuf = null; this._startRoll(wl > 0.2 ? wish : this.forward()); }
      else if (this.stT > 0.3) this._toMove();
    } else if (st === 'swim') { this._swim(dt, inp, wish, wl, sprinting, want); this._visual(dt); return; }
    else if (st === 'climb') { this._climb(dt, inp, wish); this._visual(dt); return; }
    else if (st === 'mantle') {
      const k = clamp(this.stT / 0.35, 0, 1);
      this.pos.lerpVectors(this.mFrom, this.mTo, k); this.pos.z += Math.sin(k * Math.PI) * 0.5;
      if (k >= 1) { this.pos.copy(this.mTo); this.onGround = true; this.vz = 0; this.fallTop = this.pos.z; this._toMove(); }
      this._visual(dt); return;
    }
    if (this.state !== 'spin') { this.spinVis = damp(this.spinVis, this.spinVis < 180 ? 0 : 360, 12, dt); if (this.spinVis > 359) this.spinVis = 0; }
    if (this.state !== 'aim') { this.aiming = false; this.aimReady = 0; }
    if (sprinting) { this.stamina = Math.max(0, this.stamina - P.sprint_cost * dt); if (this.stamina <= 1.5) { this.staminaLock = 0.6; this.exhausted = true; if (this.g.controls?.sprintToggle) this.g.controls.setSprint(false); } }
    else if (this.state !== 'roll') this.stamina = Math.min(P.stamina, this.stamina + P.stamina_regen * dt * (this.state !== 'move' ? 0.6 : 1));
    this._integrate(dt, wantV, cap);
    this._visual(dt);
  }

  // swimming: stick steers in 3D, jump rises, roll dives
  _startSwim() {
    this.setState('swim'); this.onGround = false; this.lockTarget = null; this.weapons(false);
    this.vz *= 0.3; this.fallTop = this.pos.z;
    this.anim.play('swim_idle', { loop: true, fade_in: 0.2, fade_out: 0.25, tag: 'swim' }); this.swimAnim = 'swim_idle';
    this.g.fx.burst(V(this.pos.x, this.pos.y, this.g.waterZ(this.pos.x, this.pos.y)), [0.6, 0.85, 0.9], { n: 12, speed: 3.5, size: 0.14 });
    this.g.audio.play('squish', 0.6, 0.8);
  }
  _swim(dt, inp, wish, wl, sprinting, want) {
    const g = this.g, cam = g.camrig, pr = cam.pitch * RAD;
    const sea = (x, y) => { const w = g.waterZ(x, y); return !g.region && Math.abs(w - C.WATER_Z) < 0.01 ? w + waveZ(x, y) : w; };   // ride the swell
    const wz = sea(this.pos.x, this.pos.y), gz = g.ground(this.pos.x, this.pos.y, this.pos.z + 0.6);
    const ceil = Math.min(wz - SWIM.surf, g.ceil(this.pos.x, this.pos.y, this.pos.z) - 1.7);
    // camera pitch past a small dead zone tilts forward strokes up or down
    const tilt = Math.sign(pr) * ss(14 * RAD, 50 * RAD, Math.abs(pr));
    const f = cam.forward(), r = cam.right();
    const w3 = r.clone().multiplyScalar(inp.mx).addScaledVector(f, inp.my * Math.cos(tilt * 1.2));
    w3.z = inp.my * Math.sin(tilt * 1.2);
    const up = (inp.held.has('jump') ? 1 : 0) - (inp.held.has('roll') || inp.held.has('down') ? 1 : 0);
    w3.z += up;
    if (w3.length() > 1) w3.normalize();
    const spd = sprinting ? SWIM.sprint : SWIM.speed;
    const k = 1 - Math.exp(-dt * 3.2);
    this.vel.x += (w3.x * spd - this.vel.x) * k; this.vel.y += (w3.y * spd - this.vel.y) * k;
    this.vz += (w3.z * spd * 0.85 - this.vz) * k;
    const lift = g.region ? 0 : (g.ocean?.liftAt?.(this.pos) || 0);   // vent bubble columns carry you up
    if (lift > 0) this.vz = Math.max(this.vz, lift);
    const nearSurf = this.pos.z > ceil - 0.9 && wz < 1e3;
    if (up === 0 && nearSurf && Math.abs(w3.z) < 0.2) this.vz += (ceil - this.pos.z) * 14 * dt;   // bob at the surface
    if (sprinting) { this.stamina = Math.max(0, this.stamina - P.sprint_cost * 0.8 * dt); if (this.stamina <= 1.5) { this.staminaLock = 0.6; this.exhausted = true; if (this.g.controls?.sprintToggle) this.g.controls.setSprint(false); } }
    else this.stamina = Math.min(P.stamina, this.stamina + P.stamina_regen * 0.7 * dt);
    // underwater blade: a quick slash still works
    if (want('attack') && !this.anim.busy('melee')) {
      this.abuf = null; this.swingHit = new Set(); this._trailDone = false; this.swimSlash = true;
      this.anim.play('slash', { start: SLASH.start, end: SLASH.end, speed: SLASH.speed * 1.1, fade_in: 0.05, fade_out: 0.2, tag: 'melee' });
      this.g.audio.play('swing', 0.6, 0.8);
    }
    if (this.swimSlash) { if (this.anim.busy('melee')) this._meleeHits(SLASH, 'slash', true); else { this.swimSlash = false; this.anim.play(this.swimAnim, { loop: true, fade_in: 0.2, fade_out: 0.25, tag: 'swim' }); } }
    if (this.inv <= 0 && this.knock.lengthSq() < 0.01) this.knock.set(0, 0, 0);
    const mv = this.vel.clone().add(this.knock).multiplyScalar(dt);
    this.knock.multiplyScalar(Math.exp(-dt * 6));
    let nx = this.pos.x, ny = this.pos.y;
    const nSub = Math.max(1, Math.ceil(Math.hypot(mv.x, mv.y) / 0.3));
    for (let i = 0; i < nSub; i++) [nx, ny] = g.pushXY(nx + mv.x / nSub, ny + mv.y / nSub, this.pos.z, P.radius);
    this.pos.x = nx; this.pos.y = ny;
    this.pos.z += this.vz * dt;
    const g2 = g.ground(nx, ny, this.pos.z + 0.6), c2 = Math.min(sea(nx, ny) - SWIM.surf, g.ceil(nx, ny, this.pos.z) - 1.7);
    if (this.pos.z > c2) { this.pos.z = c2; this.vz = Math.min(this.vz, 0); }
    if (this.pos.z < g2 + 0.15) { this.pos.z = g2 + 0.15; this.vz = Math.max(this.vz, 0); }
    const hs = Math.hypot(this.vel.x, this.vel.y);
    if (hs > 0.4) this.h = approachAngle(this.h, headingOf(this.vel.x, this.vel.y), 6, dt);
    // pitch the body along the stroke
    const sp3 = Math.hypot(hs, this.vz);
    this.swimPitch = damp(this.swimPitch, sp3 > 0.8 ? clamp(Math.atan2(this.vz, hs) / RAD, -70, 70) : 0, 5, dt);
    const wantAnim = sp3 > 1.2 ? 'swim' : 'swim_idle';
    if (wantAnim !== this.swimAnim && !this.swimSlash) { this.swimAnim = wantAnim; this.anim.play(wantAnim, { loop: true, fade_in: 0.3, fade_out: 0.3, tag: 'swim' }); }
    if (this.anim.action && this.anim.action.name === 'swim') this.anim.action.speed = clamp(sp3 / SWIM.speed, 0.5, 1.6);
    // bubbles, and climbing out where it is shallow
    if (Math.random() < dt * (wz - this.pos.z > 2 ? 4 : 0)) g.fx.sparkle(this.pos.clone().add(V(0, 0, 1.6)), [0.8, 0.95, 1], { n: 1, speed: 0.4, size: 0.07, grav: -3, life: [1.2, 2] });
    if (wz - g2 < 1.25 && wz < 1e3) { this.pos.z = g2; this.onGround = true; this.vz = 0; this.fallTop = this.pos.z; this.anim.stop(0.2); this._toMove(); }
    else if (inp.pressed.has('jump') && nearSurf && wz - g2 < 2.2) { this._toMove(); this.anim.stop(0.1); this.vz = 7; this.onGround = false; }
    this.fallTop = this.pos.z;
    if (!g.region) g.ocean?.nearCave?.(this.pos) && g.enterMaze(g.ocean.nearCave(this.pos));
  }

  // vines in the chasms
  _startClimb(v) {
    this.vine = v; this.setState('climb'); this.vel.set(0, 0, 0); this.vz = 0; this.jbuf = 0; this.lungeT = 0;
    const hx = v.hx ?? v.x, hy = v.hy ?? v.y;
    this.pos.x = hx + Math.cos(v.away) * 0.42; this.pos.y = hy + Math.sin(v.away) * 0.42;
    this.pos.z = clamp(this.pos.z, v.z0, v.z1 - 0.3);
    this.h = headingOf(-Math.cos(v.away), -Math.sin(v.away));
    this.anim.play('climb', { loop: true, fade_in: 0.12, fade_out: 0.2, tag: 'climb' });
    this.g.audio.play('step', 0.5);
  }
  _climb(dt, inp, want) {
    const v = this.vine, g = this.g;
    let up = clamp(inp.my + (inp.held.has('roll') ? -1 : 0), -1, 1);
    // jump: a quick lunge up the vine, or a leap off it when the stick points away
    this.lungeT = Math.max(0, (this.lungeT || 0) - dt);
    if (inp.pressed.has('jump') && this.stT > 0.15) {
      const side = Math.hypot(want.x, want.y);
      const ax = Math.cos(v.away), ay = Math.sin(v.away), outward = want.x * ax + want.y * ay;
      if (side > 0.3 && (outward > 0.2 || inp.my < -0.3)) {
        const dx = side > 0.3 ? want.x / side : ax, dy = side > 0.3 ? want.y / side : ay;
        this.anim.stop(0.12); this._toMove(); this.vel.set(dx * 5.5, dy * 5.5, 0); this.vz = 6.5; this.knock.set(0, 0, 0);
        this.h = headingOf(dx, dy); this.vineCool = 0.4; return;
      }
      if (this._spend(12)) { this.lungeT = 0.32; g.audio.play('step', 0.6); }
    }
    if (this.lungeT > 0) up = 1;
    const speed = this.lungeT > 0 ? 5.2 : up < 0 ? 5 : 3.4;
    this.pos.z += up * speed * dt;
    if (this.anim.action) this.anim.action.speed = up === 0 ? 0 : Math.sign(up) * (this.lungeT > 0 ? 1.8 : 1.1);
    this.fallTop = this.pos.z; this.onGround = false;
    if (this.pos.z >= v.z1 - 0.2) {
      // pull up over the rim of the step above
      const t = v.top, a = Math.atan2(t.y - v.y, t.x - v.x), into = Math.min(1.2, t.r * 0.6);
      this.mFrom = this.pos.clone(); this.mTo = g.region?.mantleTo?.(v) ?? V(v.x + Math.cos(a) * into, v.y + Math.sin(a) * into, t.z);
      this.anim.stop(0.15); this.setState('mantle'); return;
    }
    if (this.pos.z <= v.z0 + 0.02 && up < 0) { this.pos.z = v.z0; this.anim.stop(0.15); this._toMove(); this.onGround = true; return; }
    if (inp.pressed.has('roll') && inp.my >= -0.3) {
      // let go
      this.anim.stop(0.15); this._toMove(); this.vel.set(Math.cos(v.away) * 2.5, Math.sin(v.away) * 2.5, 0); this.vz = 0; this.knock.set(0, 0, 0); this.vineCool = 0.5;
    }
  }

  _spend(cost) {
    if (this.stamina >= cost * 0.5 && this.staminaLock <= 0) { this.stamina = Math.max(0, this.stamina - cost); if (this.stamina <= 0) { this.staminaLock = 0.8; this.exhausted = true; } return true; }
    return false;
  }
  _toMove() { this.setState('move'); this.comboQueued = false; }
  _jump() {
    this.vz = P.jump_v; this.onGround = false; this.coyote = 0; this.jbuf = 0; this.jumpCut = false; this.airT = 0; this.landSquash = -0.12;
    this.anim.play('jump', { ...JUMP_UP, fade_in: 0.06, fade_out: 0.15, hold: true, lift_cancel: true, tag: 'air' });
    this.g.audio.play('jump', 0.6); this.g.fx.dust(this.pos, 5);
  }
  _startRoll(d) {
    if (d.length() < 1e-3) d = this.forward();
    this.h = headingOf(d.x, d.y); this.setState('roll');
    this.anim.play('roll', { start: ROLL.start, end: ROLL.end, speed: (ROLL.end - ROLL.start) / (30 * P.roll_time), fade_in: 0.05, fade_out: 0.12, tag: 'roll' });
    this.g.audio.play('roll', 0.7); this.g.fx.dust(this.pos, 6);
  }
  _startSlash(wish, wl, spin) {
    const tgt = this.lockTarget || this.g.bestMeleeTarget(this.pos, wl < 0.2 ? this.forward() : wish);
    if (tgt) { const d = tgt.hitCenter().sub(this.pos); if (d.length() < 5) this.h = headingOf(d.x, d.y); }
    else if (wl > 0.2) this.h = headingOf(wish.x, wish.y);
    const chain = this.state === 'slash';
    this.comboIdx = spin ? 2 : chain ? 1 : 0;
    this.swingHit = new Set(); this.comboQueued = false; this.weapons(false); this.abuf = null;
    if (spin) {
      this.setState('spin');
      this.anim.play('slash', { start: SPIN.start, end: SPIN.end, speed: SPIN.speed, fade_in: 0.05, fade_out: 0.2, tag: 'melee' });
      this.g.audio.play('spin', 0.8); this.spinVis = 0;
    } else {
      this.setState('slash');
      // the second swing comes back the other way, a touch quicker
      this.anim.play('slash', { start: SLASH.start + (this.comboIdx ? 4 : 0), end: SLASH.end, speed: SLASH.speed * (this.comboIdx ? 1.15 : 1), fade_in: 0.05, fade_out: 0.2, tag: 'melee' });
      this.g.audio.play('swing', 0.7, rand(0.95, 1.08) * (this.comboIdx ? 1.12 : 1));
    }
    this._trailDone = false;
  }
  _meleeHits(spec, kind, swim = false) {
    const fr = this.anim.frame();
    if (fr < spec.hit[0] || fr > spec.hit[1]) return;
    const def = ITEMS[this.meleeId] || ITEMS.sword, col = def.trail || [1, 0.95, 0.8];
    if (!this._trailDone) {
      this._trailDone = true;
      if (kind === 'slash') this.g.fx.slash(this.pos, this.visH, { radius: 2.1 + (def.reach || 0), a0: this.comboIdx === 1 ? 120 : -60, a1: this.comboIdx === 1 ? -60 : 120, dur: 0.22, z: 1.1, tilt: this.comboIdx === 1 ? 12 : -12, color: col });
      else this.g.fx.slash(this.pos, this.visH, { radius: 2.6 + (def.reach || 0), a0: 0, a1: 340, dur: 0.32, z: 0.9, width: 0.7, color: col });
    }
    const reach = (kind === 'slash' ? 2.55 : 2.9) + (def.reach || 0);
    const dmg = (kind === 'slash' ? P.slash_dmg * (this.comboIdx === 1 ? 1.25 : 1) : P.spin_dmg) * (def.dmg || 1), fwd = this.forward();
    for (const t of this.g.hittables()) {
      if (this.swingHit.has(t) || !t.alive || t.meleeOk === false) continue;
      const c = t.hitCenter(), d = V(c.x - this.pos.x, c.y - this.pos.y, 0);
      if (d.length() - t.hitRadius > reach || Math.abs(c.z - (this.pos.z + 1)) > (swim ? 2.6 : 2.2) + t.hitRadius) continue;
      if (kind === 'slash' && d.length() > 0.3 && d.clone().normalize().dot(fwd) < -0.15) continue;
      this.swingHit.add(t);
      const dd = d.length() > 1e-3 ? d.clone().normalize() : d.clone();
      t.takeHit(dmg, dd, 'sword');
      this.g.onMeleeConnect(c, t);
    }
    // rocks crumble under the blade
    if (!this.g.region && !swim && this.g.world.rocksNear) {
      for (const rk of this.g.world.rocksNear(this.pos.x + fwd.x * 1.2, this.pos.y + fwd.y * 1.2, reach * 0.7)) {
        const d = V(rk.x - this.pos.x, rk.y - this.pos.y, 0);
        if (kind === 'slash' && d.length() > 0.5 && d.normalize().dot(fwd) < 0) continue;
        if (Math.abs(rk.z - this.pos.z) > 2.5) continue;
        this.g.world.crumble(rk); this.g.hitstop(0.05);
      }
    }
  }
  _startSlam() {
    this.setState('slam'); this.slamLanded = false; this.weapons(false); this.lockTarget = this.lockTarget;
    this.anim.play('jumpatk', { ...SLAM_AIR, fade_in: 0.05, fade_out: 0.2, hold: true, tag: 'slam' });
    this.vz = 4; this.g.audio.play('spin', 0.7, 0.8);
  }
  _slamImpact() {
    const g = this.g, c = this.pos.clone();
    this.slamLanded = true; this.stT = 0; this.vel.multiplyScalar(0.1);
    this.anim.play('jumpatk', { ...SLAM_HIT, fade_in: 0.03, fade_out: 0.2, tag: 'slam' });
    const fall = Math.max(0, this.fallTop - c.z), R = 4.2 + Math.min(1.5, fall * 0.15), def = ITEMS[this.meleeId] || ITEMS.sword;
    const dmg = (4 + Math.min(3, fall * 0.3)) * (def.dmg || 1);
    g.fx.shockwave(V(c.x, c.y, c.z + 0.12), { r_max: R, dur: 0.45, color: [1, 0.75, 0.4] });
    g.fx.burst(c, [0.62, 0.48, 0.34], { n: 26, speed: 8, size: 0.22, up: 7 });
    g.fx.dust(c, 14);
    g.audio.play('boom', 0.9, 1.25); g.audio.play('crumble', 0.7); g.camrig.shake(0.55); g.hitstop(0.08);
    for (const t of g.hittables()) {
      if (!t.alive) continue;
      const tc = t.hitCenter(), d = V(tc.x - c.x, tc.y - c.y, 0), L = d.length();
      if (L - (t.hitRadius || 0.5) > R || Math.abs(tc.z - c.z) > 3) continue;
      t.takeHit(dmg * (1 - 0.4 * clamp(L / R, 0, 1)), L > 1e-3 ? d.normalize() : d, 'sword');
    }
    if (!g.region && g.world.rocksNear) for (const rk of g.world.rocksNear(c.x, c.y, R)) if (Math.abs(rk.z - c.z) < 3) g.world.crumble(rk);
  }
  _startDig(again = false) {
    const g = this.g, fp = this.pos.clone().addScaledVector(this.forward(), 0.75), why = g.canDig(fp);
    if (why !== true) { g.banner('', why, 1.4, true); g.audio.play('bad', 0.5); return; }
    this.setState('dig'); this.digStruck = false; this.weapons(false); this.vel.multiplyScalar(0.2);
    this.anim.play('slash', { start: 14, end: 40, speed: 1.9, fade_in: again ? 0.03 : 0.05, fade_out: 0.12, tag: 'dig' });
  }
  _startAim() {
    this.setState('aim'); this.aiming = true; this.aimReady = 0; this.weapons(true);
    this.anim.play('shoot', { ...SHOOT_IN, fade_in: 0.08, fade_out: 0.2, hold: true, tag: 'bow' });
  }
  _startQuickshot() {
    this.shootTarget = this.lockTarget || this.g.bestShotTarget(this.pos, this.g.camrig.forward());
    this.setState('quickshot'); this.pendingShot = true; this.weapons(true);
    this.anim.play('shoot', { ...SHOOT_IN, fade_in: 0.06, fade_out: 0.2, hold: true, tag: 'bow' });
  }
  _fire(direction, aimed) {
    const g = this.g, def = ITEMS[this.rangedId] || ITEMS.crossbow;
    let d = direction.clone().normalize();
    const start = this.muzzlePos();
    // aimed: go exactly where the crosshair points (camera ray), bolts fly flat
    if (aimed) { const hit = g.raycastAim(g.camrig.camPos(), g.camrig.aimDir(), def.hitscan ? 90 : 70); d = hit.sub(start).normalize(); }
    if (def.hitscan) {
      const spread = aimed ? 0.012 : 0.035;
      d.x += rand(-spread, spread); d.y += rand(-spread, spread); d.z += rand(-spread, spread) * 0.6; d.normalize();
      g.combat.hitscan(start, d, def.dmg);
      g.audio.play('shoot', 0.45, rand(1.7, 1.9)); g.audio.play('thunk', 0.25, 2.2);
      g.camrig.shake(0.035);
    } else {
      const n = def.multi || 1;
      for (let i = 0; i < n; i++) {
        const a = (i - (n - 1) / 2) * 5 * RAD, c = Math.cos(a), s = Math.sin(a);
        const di = V(d.x * c - d.y * s, d.x * s + d.y * c, d.z);
        g.combat.fireBolt(start, di, { speed: def.speed || 62, grav: aimed ? 0 : 2.5, dmg: def.dmg });
      }
      g.audio.play('shoot', 0.8, rand(0.95, 1.05) * (n > 1 ? 0.85 : 1));
      g.camrig.shake(0.08);
    }
    this.shootCd = def.cd || P.shoot_cd;
  }
  takeDamage(n, src = null, knock = 7, raw = false) {
    if (this.state === 'dead' || this.state === 'cine' || this.inv > 0 || this.god) return false;
    if (this.state === 'roll' && P.roll_iframes[0] <= this.stT && this.stT <= P.roll_iframes[1]) return false;
    if (!raw) n *= C.ENEMY_DMG;
    this.hp -= n; this.inv = P.inv_time;
    let d = V();
    if (src) { d = V(this.pos.x - src.x, this.pos.y - src.y, 0); if (d.length() > 1e-3) d.normalize(); }
    this.knock = d.multiplyScalar(knock);
    const g = this.g;
    g.audio.play('hurt', 0.9); g.camrig.shake(0.45); g.hitstop(0.07);
    g.fx.burst(this.pos.clone().add(V(0, 0, 1.1)), [0.95, 0.55, 0.35], { n: 8, speed: 4, size: 0.12 });
    g.onPlayerHurt(n);
    this.aiming = false;
    if (this.state === 'swim' || this.state === 'climb') { if (this.hp <= 0) { this.hp = 0; this._die(); } return true; }
    this.vz = Math.max(this.vz, 3.5); this.onGround = false;
    this.weapons(false);
    if (this.hp <= 0) { this.hp = 0; this._die(); }
    else { this.setState('hurt'); this.anim.play('hit', { ...HIT, fade_in: 0.04, fade_out: 0.2, tag: 'hurt' }); }
    return true;
  }
  heal(n) { this.hp = Math.min(this.maxHp, this.hp + n); }
  _die() {
    this.setState('dead'); this.deaths++; this.deadT = 0; this.lockTarget = null;
    this.anim.play('hit', { start: 0, end: 46, speed: 1.2, fade_in: 0.05, hold: true, tag: 'dead' });
    this.g.onPlayerDown();
  }
  _dead(dt) {
    this.deadT += dt;
    const k = ss(0.2, 0.9, this.deadT);
    this.squash.rotation.x = -80 * k * RAD; this.squash.position.z = 0.3 * k;
    if (this.g.waterZ(this.pos.x, this.pos.y) - this.pos.z < 1) this._integrate(dt, V(), 0);
    if (this.deadT > 2.6) this.respawn();
  }
  respawn() {
    this.squash.rotation.x = 0; this.squash.position.z = 0;
    this.hp = this.maxHp; this.stamina = P.stamina; this.exhausted = false; this.inv = 1.5;
    this.anim.stop(0.1);
    const R = this.g.region;
    if (R) { const s = R.spawn(); this.teleport(s.x, s.y, s.h, s.z); }
    else this.teleport(this.checkpoint.x, this.checkpoint.y);
    this._toMove();
    this.g.onPlayerRespawn();
  }

  _integrate(dt, wantV, cap, cine = false) {
    const g = this.g;
    const acc = this.onGround ? P.accel : P.air_accel;
    if (this.state === 'roll') this.vel.copy(wantV);
    else if (['slash', 'spin', 'aim', 'aim_out', 'quickshot', 'hurt', 'dead', 'cine', 'slam', 'dig'].includes(this.state)) {
      const k = 1 - Math.exp(-dt * (this.onGround ? 14 : 2));
      this.vel.add(wantV.clone().sub(this.vel).multiplyScalar(k));
    } else {
      // brake harder than we accelerate, and harder still when reversing, so stops and turnarounds feel crisp
      const stopping = wantV.lengthSq() < 0.01, reversing = this.vel.x * wantV.x + this.vel.y * wantV.y < 0;
      const a = this.onGround ? acc * (stopping ? 1.6 : reversing ? 2.0 : 1) : acc;
      const dv = wantV.clone().sub(this.vel), m = dv.length(), step = a * dt;
      if (m > step) dv.multiplyScalar(step / m);
      this.vel.add(dv);
    }
    let gh = g.ground(this.pos.x, this.pos.y, this.pos.z + 0.6), wz = g.waterZ(this.pos.x, this.pos.y), depth = wz - gh;
    const slow = depth > 0.15 && this.onGround ? 0.55 : 1;
    const move = this.vel.clone().multiplyScalar(slow).add(this.knock).multiplyScalar(dt);
    this.knock.multiplyScalar(Math.exp(-dt * 6));
    let nx = this.pos.x, ny = this.pos.y;
    // substep fast moves so a full sprint can never skip through a thin trunk or spire
    const nSub = Math.max(1, Math.ceil(Math.hypot(move.x, move.y) / 0.3));
    for (let i = 0; i < nSub; i++) [nx, ny] = g.pushXY(nx + move.x / nSub, ny + move.y / nSub, this.pos.z, P.radius);
    if (!cine) [nx, ny] = this._ledgeBlock(nx, ny);
    this.pos.x = nx; this.pos.y = ny;
    this.vz -= P.gravity * (g.region?.gravityK ?? 1) * dt;
    this.pos.z += this.vz * dt;
    const cz = g.ceil(this.pos.x, this.pos.y, this.pos.z);
    if (this.pos.z + 1.85 > cz && cz < 1e8) { this.pos.z = Math.max(cz - 1.85, this.pos.z - 0.5); this.vz = Math.min(this.vz, 0); }
    gh = g.ground(this.pos.x, this.pos.y, this.pos.z + 0.6 + Math.max(0, -this.vz * dt));   // never fall through a thin cap in one frame
    const was = this.onGround;
    if (!this.onGround) this.fallTop = Math.max(this.fallTop, this.pos.z);
    if (this.pos.z <= gh) {
      const k = !was && this.airT > 0.12 && this.vz < -2 ? g.region?.bounce?.({ x: this.pos.x, y: this.pos.y, z: gh }) : 0;
      if (k) {
        // a bounce cap: thrown back up, no fall damage
        this.pos.z = gh; this.vz = k; this.onGround = false; this.airT = 0; this.fallTop = gh; this.jumpCut = true; this.landSquash = -0.2;
        this.g.audio.play('land', 0.4); this.g.fx.sparkle(V(this.pos.x, this.pos.y, gh + 0.2), [1, 0.5, 0.85], { n: 14, speed: 3, size: 0.12, life: [0.4, 0.8] });
        this.anim.play('jump', { ...JUMP_UP, fade_in: 0.06, fade_out: 0.15, hold: true, lift_cancel: true, tag: 'air' });
      } else {
        if (!was && this.airT > 0.12) this._land(this.vz);
        this.pos.z = gh; this.vz = 0; this.onGround = true; this.airT = 0;
        this.fallTop = gh;
      }
    } else if (this.pos.z - gh < 0.25 && this.vz <= 0 && was) {
      this.pos.z = gh; this.vz = 0; this.fallTop = gh;
    } else {
      if (was) this.coyote = P.coyote;
      this.onGround = false; this.airT += dt;
      if (this.airT > 0.25 && this.state === 'move' && !this.anim.busy('air'))
        this.anim.play('jump', { start: 56, end: 60, speed: 1, fade_in: 0.2, fade_out: 0.15, hold: true, lift_cancel: true, tag: 'air' });
    }
    wz = g.waterZ(this.pos.x, this.pos.y); depth = wz - gh;
    if (!cine && this.state !== 'dead' && depth > 1.45 && this.pos.z < wz - 1.05) { this._startSwim(); return; }
    if (this.onGround && depth < 0.05) {
      this.safeT += dt;
      if (this.safeT > 0.5) { this.safeT = 0; this.lastSafe.copy(this.pos); }
    }
    if (this.onGround && depth > 0.1 && this.vel.length() > 2 && Math.random() < dt * 12)
      g.fx.burst(V(this.pos.x, this.pos.y, wz + 0.05), [0.7, 0.9, 0.95], { n: 2, speed: 2, size: 0.08, up: 2.5 });
  }
  _ledgeBlock(nx, ny) {
    const dx = nx - this.pos.x, dy = ny - this.pos.y, dist = Math.hypot(dx, dy);
    if (dist < 1e-5) return [nx, ny];
    const ux = dx / dist, uy = dy / dist, feet = this.pos.z, gr = (x, y) => this.g.ground(x, y, feet + 0.6);
    const ok = (x, y, vx, vy) => {
      const hn = gr(x, y);
      if (hn > feet + (this.onGround ? 0.45 : 0.06)) return false;
      return gr(x + vx * 0.35, y + vy * 0.35) - Math.max(feet, hn) < 0.6;
    };
    if (ok(nx, ny, ux, uy)) return [nx, ny];
    if (Math.abs(dx) > 1e-5 && ok(nx, this.pos.y, dx > 0 ? 1 : -1, 0)) return [nx, this.pos.y];
    if (Math.abs(dy) > 1e-5 && ok(this.pos.x, ny, 0, dy > 0 ? 1 : -1)) return [this.pos.x, ny];
    return [this.pos.x, this.pos.y];
  }
  _land(vz) {
    const fall = this.fallTop - this.pos.z;
    if (this.state === 'slam') { this._slamImpact(); }
    else if (this.anim.busy('air') || (this.anim.action && this.anim.action.tag === 'air'))
      this.anim.play('jump', { ...JUMP_LAND, fade_in: 0.04, fade_out: 0.16, lift_cancel: true, tag: 'land' });
    this.landSquash = clamp(-vz / 40, 0.04, 0.22);
    this.g.audio.play('land', 0.5 + Math.min(0.5, -vz / 30));
    this.g.fx.dust(this.pos, 7);
    // long drops hurt (a ground slam lands safely from a little higher)
    const safe = FALL_SAFE + (this.state === 'slam' ? 2.5 : 0);
    if (fall > safe && !this.god) {
      const n = 1 + (fall - safe) * 0.6;
      this.inv = 0;
      this.takeDamage(n, null, 0, true);
      this.g.banner('', 'Fall damage', 1, true);
    }
    this.fallTop = this.pos.z;
  }
  _visual(dt) {
    const hs = Math.hypot(this.vel.x, this.vel.y);
    this.anim.update(dt, this.state === 'move' ? hs : 0);
    this.holder.position.copy(this.pos);
    this.visH = approachAngle(this.visH, this.h, 30, dt);
    this.holder.rotation.z = (this.visH + this.spinVis) * RAD;
    const lean = this.state === 'move' ? clamp(wrapDeg(this.h - this.visH) * 0.15, -8, 8) : 0;
    if (this.state !== 'dead') {
      this.squash.rotation.y = damp(this.squash.rotation.y, -lean * RAD, 8, dt);
      const sw = this.state === 'swim' ? (this.swimAnim === 'swim' ? this.swimPitch : this.swimPitch * 0.3) : 0;
      this.squash.rotation.x = damp(this.squash.rotation.x, sw * RAD, 6, dt);
      this.squash.position.z = this.state === 'swim' && this.swimAnim === 'swim' ? 0.9 : damp(this.squash.position.z, 0, 8, dt);
    }
    this.landSquash = damp(this.landSquash, 0, 9, dt);
    let sq = this.landSquash;
    if (!this.onGround && this.state !== 'roll' && this.state !== 'swim' && this.state !== 'climb') sq = -0.06 * clamp(this.vz / 8, -1, 1);
    this.squash.scale.set(1 + sq * 0.5, 1 + sq * 0.5, 1 - sq);
    this.holder.visible = !(this.inv > 0 && this.state !== 'dead' && Math.floor(this.inv * 16) % 2 === 1) && !this.hidden;
    if (this.onGround && this.state === 'move' && hs > 1) {
      const ph = this.anim.phase;
      if ((this.stepPhase < 0.5 && 0.5 <= ph) || ph < this.stepPhase) {
        this.g.audio.play('step', 0.25 + 0.2 * this.sprintK, rand(0.9, 1.15));
        if (this.sprintK > 0.5) this.g.fx.dust(this.pos, 2);
      }
      this.stepPhase = ph;
    }
  }
}

// ======================================================================
export class Mudling {
  constructor(game, x, y, big = false, home = null, leash = 14) {
    this.g = game; this.big = big; this.home = home;
    this.origin = V(x, y, height(x, y)); this.leash = leash;
    this.root = node(game.W);
    this.body = ownMaterials(game.assets.make('mudling', this.root));
    this.scale = big ? 1.75 : 1;
    this.root.scale.setScalar(this.scale);
    this.pos = this.origin.clone(); this.h = rand(0, 360);
    this.hp = this.maxHp = big ? M.big_hp : M.hp;
    this.state = 'idle'; this.t = rand(0, 2); this.stT = 0; this.hop = Math.random();
    this.vel = V(); this.zOff = 0; this.flash = 0; this.knock = V();
    this.lungeFrom = null; this.lungeTo = null; this.hitDone = false;
    this.alive = true; this.dying = 0; this.hitRadius = 0.55 * this.scale; this.meleeOk = true; this.spawnT = 0.5;
    this.root.position.copy(this.pos); this.root.rotation.z = this.h * RAD;
    this._cs = '';

  }
  hitCenter() { return V(this.pos.x, this.pos.y, this.pos.z + this.zOff + 0.5 * this.scale); }
  lockPoint() { return this.hitCenter(); }
  takeHit(dmg, d, src) {
    if (!this.alive) return;
    const g = this.g;
    this.hp -= dmg; this.flash = 0.14;
    const kb = (src === 'sword' ? 7 : 4) / (this.big ? 1.6 : 1);
    if (d) this.knock = V(d.x, d.y, 0).multiplyScalar(kb);
    g.audio.play('hit', 0.7, rand(0.9, 1.15) / (this.big ? 1.2 : 1));
    g.fx.burst(this.hitCenter(), [0.55, 0.36, 0.24], { n: 6, speed: 4, size: 0.1 * this.scale });
    if (this.hp <= 0) this.die();
    else if (this.state === 'windup' && !this.big) this.set('recover');
    else if (this.state !== 'lunge') this.set('hurt');
  }
  die() {
    const g = this.g;
    this.alive = false; this.dying = 0;
    g.audio.play('squish', 0.9, this.big ? 0.8 : 1);
    const c = this.hitCenter();
    g.fx.burst(c, [0.55, 0.36, 0.24], { n: this.big ? 18 : 12, speed: 6, size: 0.16 * this.scale, up: 6 });
    g.fx.burst(c, [0.9, 0.85, 0.8], { n: 4, speed: 4, size: 0.1 * this.scale });
    if (Math.random() < (this.big ? 0.55 : 0.22)) g.combat.dropHeart(this.pos);
    g.onEnemyKilled(this);
  }
  set(s) { this.state = s; this.stT = 0; }
  remove() { this.root.removeFromParent(); this.g.unhold(this.root); }
  update(dt) {
    const g = this.g;
    if (!this.alive) {
      this.dying += dt;
      const k = this.dying / 0.35;
      this.root.scale.set(this.scale * (1 + 0.6 * k), this.scale * (1 + 0.6 * k), this.scale * Math.max(0.02, 1 - k));
      if (k >= 1) { this.remove(); return false; }
      return true;
    }
    this.t += dt; this.stT += dt; this.flash = Math.max(0, this.flash - dt);
    const p = g.player, to = V(p.pos.x - this.pos.x, p.pos.y - this.pos.y, 0), dist = to.length();
    if (this.spawnT > 0) { this.spawnT -= dt; this.root.scale.setScalar(this.scale * (1 - this.spawnT / 0.5)); }
    const speed = M.speed * (this.big ? 0.7 : 1);
    let want = V();
    let aggro = p.alive && dist < M.sight * (this.home ? 1.4 : 1) && p.state !== 'cine';
    if (this.home === 'world' && this.pos.distanceTo(this.origin) > this.leash + 6) aggro = false;
    // roaming mudlings leave the player alone inside the puzzle trials and keep out of them
    const calm = this.home === 'world' ? g.calmZone(this.pos.x, this.pos.y, 3) : null;
    if (this.home === 'world' && g.calmZone(p.pos.x, p.pos.y, 1.5)) aggro = false;
    const s = this.state;
    if (s === 'idle') {
      if (aggro) this.set('chase');
      else {
        const o = this.origin.clone().sub(this.pos);
        if (o.length() > 4) { o.normalize(); want = o.clone().multiplyScalar(speed * 0.4); this.h = approachAngle(this.h, headingOf(o.x, o.y), 4, dt); }
      }
    } else if (s === 'chase') {
      if (!aggro) this.set('idle');
      else {
        const d = to.clone().normalize();
        want = d.clone().multiplyScalar(speed);
        this.h = approachAngle(this.h, headingOf(d.x, d.y), 6, dt);
        if (dist < (this.big ? 4 : 3.2) && this.stT > 0.6 && Math.abs(p.pos.z - this.pos.z) < 2) { this.set('windup'); g.audio.play('mud', 0.5, this.big ? 0.8 : 1.2); }
      }
    } else if (s === 'windup') {
      this.h = approachAngle(this.h, headingOf(to.x, to.y), 8, dt);
      if (this.stT > (this.big ? 0.75 : 0.55)) {
        this.set('lunge');
        const tgt = V(p.pos.x + p.vel.x * 0.25, p.pos.y + p.vel.y * 0.25, 0);
        const d = tgt.sub(this.pos); d.z = 0;
        const L = Math.min(d.length(), this.big ? 5 : 4.2);
        if (d.length() > 1e-3) d.normalize();
        this.lungeFrom = this.pos.clone(); this.lungeTo = this.pos.clone().addScaledVector(d, L); this.hitDone = false;
      }
    } else if (s === 'lunge') {
      const T = this.big ? 0.5 : 0.42, k = clamp(this.stT / T, 0, 1);
      this.pos.x = lerp(this.lungeFrom.x, this.lungeTo.x, k); this.pos.y = lerp(this.lungeFrom.y, this.lungeTo.y, k);
      this.zOff = Math.sin(k * Math.PI) * (this.big ? 1.5 : 1.1);
      if (!this.hitDone && p.pos.distanceTo(this.hitCenter()) < 1.25 * this.scale)
        if (p.takeDamage(this.big ? M.big_dmg : M.dmg, this.pos, this.big ? 8 : 6)) this.hitDone = true;
      if (k >= 1) {
        this.zOff = 0; this.set('recover');
        g.fx.dust(this.pos, this.big ? 6 : 3); g.audio.play('land', 0.4);
        if (this.big) {
          g.fx.shockwave(V(this.pos.x, this.pos.y, height(this.pos.x, this.pos.y) + 0.1), { r_max: 3.2, dur: 0.5, color: [0.8, 0.55, 0.35] });
          if (p.onGround && p.pos.distanceTo(this.pos) < 3 && !this.hitDone) p.takeDamage(1, this.pos, 5);
        }
      }
    } else if (s === 'recover') {
      if (this.stT > (this.big ? 0.9 : 0.65)) this.set(aggro ? 'chase' : 'idle');
    } else if (s === 'hurt') {
      if (this.stT > 0.3) this.set(aggro ? 'chase' : 'idle');
    }
    for (const o of g.enemies) {
      if (o === this || !o.alive) continue;
      const dx = this.pos.x - o.pos.x, dy = this.pos.y - o.pos.y, d = Math.hypot(dx, dy), m = this.hitRadius + o.hitRadius + 0.2;
      if (d > 1e-4 && d < m) { this.pos.x += dx / d * (m - d) * 0.5; this.pos.y += dy / d * (m - d) * 0.5; }
    }
    if (s !== 'lunge') {
      this.vel.add(want.clone().sub(this.vel).multiplyScalar(Math.min(1, dt * 6)));
      const mv = this.vel.clone().add(this.knock).multiplyScalar(dt);
      let [nx, ny] = g.world.col.push(this.pos.x + mv.x, this.pos.y + mv.y, this.hitRadius * 0.8);
      [nx, ny] = g.applyEnemyBarriers(this, nx, ny);
      if (calm) {   // keep out of the puzzle area
        const dx = nx - calm.x, dy = ny - calm.y, d = Math.hypot(dx, dy) || 1e-3, R = calm.r + 3;
        if (d < R) { nx = calm.x + dx / d * R; ny = calm.y + dy / d * R; }
      }
      this.pos.x = nx; this.pos.y = ny;
    }
    this.knock.multiplyScalar(Math.exp(-dt * 7));
    this.pos.z = height(this.pos.x, this.pos.y);
    if (C.WATER_Z - this.pos.z > 0.8) { this.pos.x = this.origin.x; this.pos.y = this.origin.y; }
    const moving = this.vel.length() > 0.5 && (s === 'chase' || s === 'idle');
    let hz = 0;
    if (moving) { this.hop = (this.hop + dt * (this.big ? 1.9 : 2.6)) % 1; hz = Math.abs(Math.sin(this.hop * Math.PI)) * 0.45; }
    let sq;
    if (s === 'windup') sq = 0.3 * ss(0, 0.4, this.stT) + 0.05 * Math.sin(this.stT * 50);
    else if (s === 'lunge') sq = -0.25;
    else if (moving) sq = -0.12 * Math.cos(this.hop * Math.PI * 2);
    else if (s === 'recover') sq = 0.15 * Math.max(0, 1 - this.stT * 3);
    else sq = 0.04 * Math.sin(this.t * 3);
    if (this.spawnT <= 0) this.root.scale.set(this.scale * (1 + sq * 0.5), this.scale * (1 + sq * 0.5), this.scale * (1 - sq));
    this.root.position.set(this.pos.x, this.pos.y, this.pos.z + this.zOff + hz * this.scale);
    this.root.rotation.z = this.h * RAD;
    let cs;
    if (this.flash > 0) cs = [2.2, 1.6, 1.4];
    else if (s === 'windup') { const k = 0.5 + 0.5 * Math.sin(this.stT * 30); cs = [1 + 0.8 * k, 1 - 0.2 * k, 1 - 0.3 * k]; }
    else cs = [1, 1, 1];
    const key = cs.join();
    if (key !== this._cs) { this._cs = key; colorScale(this.body, ...cs); }
    return true;
  }
}

// ======================================================================
const GANIMS = { walk: 'golem_walk', slam: 'golem_slam', swing: 'golem_swing' };
const GSLAM = { start: 0, end: 89, speed: 1.25, impact: 52 };
const GSWING = { start: 4, end: 54, speed: 1.1, strike: [37, 47] };
const GTHROW = { start: 4, end: 46, speed: 1.0, release: 40 };
const GSUMMON = { start: 0, end: 46, speed: 1.0, roar: 30 };

let BOULDER_GEO = null;
class Boulder {
  constructor(game, start, target, T = 1.25) {
    this.g = game;
    BOULDER_GEO ||= lumpySphere(0.8, 0.22, 7);
    this.mesh = new THREE.Mesh(BOULDER_GEO, game.boulderMat);
    this.mesh.castShadow = true;
    game.W.add(this.mesh);
    this.s = start.clone(); this.e = V(target.x, target.y, height(target.x, target.y) + 0.6);
    this.t = 0; this.T = T; this.done = false;
    game.fx.decal(this.e, 2.2, { dur: T });
  }
  update(dt) {
    this.t += dt;
    const k = Math.min(1, this.t / this.T);
    const p = this.s.clone().lerp(this.e, k); p.z += Math.sin(k * Math.PI) * 9;
    this.mesh.position.copy(p); this.mesh.rotation.set(this.t * 3.5, this.t * 5.2, 0);
    if (k >= 1 && !this.done) {
      this.done = true;
      const g = this.g;
      g.fx.burst(this.e, [0.55, 0.33, 0.2], { n: 16, speed: 7, size: 0.22, up: 7 });
      g.audio.play('crumble', 0.9); g.camrig.shake(0.25);
      const pl = g.player;
      if (flat(pl.pos, this.e) < 2.4 && pl.pos.z - this.e.z < 1.6) pl.takeDamage(2, this.e, 9);
      this.mesh.removeFromParent();
    }
    return !this.done;
  }
  remove() { this.mesh.removeFromParent(); }
}

export class Golem {
  constructor(game) {
    this.g = game;
    const rig = game.assets.actor('golem_rig', GANIMS, G.height * 0.95);
    this.rig = rig; this.holder = rig.holder;
    game.W.add(this.holder);

    this.anim = new AnimController(rig, { locomotion: ['walk'], walkSpeed: 2.4, walkRate: 1.0 });
    this.chest = rig.scene.getObjectByName('mixamorigSpine1');
    this.handR = rig.scene.getObjectByName('mixamorigRightHand');
    this.handL = rig.scene.getObjectByName('mixamorigLeftHand');
    const cm = new THREE.MeshStandardMaterial({ color: 0xff8040, emissive: new THREE.Color(1, 0.45, 0.12), roughness: 0.4 });
    toonify(cm, { weave: 0 });
    this.coreMat = cm;
    this.core = new THREE.Mesh(new THREE.SphereGeometry(0.55, 16, 12), cm);
    game.W.add(this.core);
    this.light = game.coreLight;
    this.holder.visible = false; this.core.visible = false;
    this.active = false; this.defeated = false; this.boulders = [];
    this.reset();
  }
  reset() {
    this.hp = this.maxHp = G.hp; this.state = 'sleep'; this.stT = 0; this.t = 0;
    this.pos = V(0, -2, C.SUMMIT_H); this.h = 0; this.coreT = 0; this.flash = 0; this.waves = [];
    for (const b of this.boulders) b.remove();
    this.boulders = []; this.phase = 1; this.alive = true; this.meleeOk = true; this.hitRadius = 2.1;
    this.did = false; this.cool = 1; this._swung = false;
    this.active = false; this.light.intensity = 0;
    this.holder.visible = false; this.core.visible = false;
    this.anim.action = null;
  }
  hitCenter() { return this.g.toIsland(this.chest.getWorldPosition(V())); }
  lockPoint() { return this.hitCenter(); }
  wake() {
    this.active = true; this.state = 'rise'; this.stT = 0;
    this.holder.visible = true; this.core.visible = true;
    this.g.audio.play('roar', 1);
  }
  takeHit(dmg, d, src) {
    if (!this.alive || ['rise', 'sleep', 'die'].includes(this.state)) return;
    const g = this.g;
    const mult = this.coreT > 0 ? G.core_mult : 1;
    this.hp -= dmg * mult; this.flash = 0.12;
    const c = this.hitCenter();
    if (mult > 1) { g.fx.sparkle(c, [1, 0.55, 0.2], { n: 14, speed: 6 }); g.audio.play('boom', 0.5, 1.6); g.camrig.shake(0.18); g.hitstop(0.05); }
    else g.audio.play('hit', 0.8, 0.7);
    g.fx.burst(c, [0.75, 0.45, 0.28], { n: mult > 1 ? 8 : 4, speed: 5, size: 0.2 });
    const np = this.hp > this.maxHp * 0.66 ? 1 : this.hp > this.maxHp * 0.33 ? 2 : 3;
    if (np !== this.phase && this.hp > 0) { this.phase = np; g.banner('Grumbleback', `Phase ${np}`, 1.6); this._start('summon'); }
    if (this.hp <= 0) { this.hp = 0; this.alive = false; this._start('die'); g.banner('Grumbleback falls', '', 2.4); }
  }
  _start(s) {
    this.state = s; this.stT = 0; this.did = false;
    const ph = this.phase - 1;
    if (s === 'slam') this.anim.play('slam', { start: GSLAM.start, end: GSLAM.end, speed: GSLAM.speed + 0.12 * ph, fade_in: 0.2, fade_out: 0.3, tag: 'atk' });
    else if (s === 'swing') this.anim.play('swing', { start: GSWING.start, end: GSWING.end, speed: GSWING.speed + 0.1 * ph, fade_in: 0.15, fade_out: 0.3, tag: 'atk' });
    else if (s === 'throw') this.anim.play('swing', { start: GTHROW.start, end: GTHROW.end, speed: GTHROW.speed, fade_in: 0.15, fade_out: 0.3, tag: 'atk' });
    else if (s === 'summon') this.anim.play('slam', { start: GSUMMON.start, end: GSUMMON.end, speed: GSUMMON.speed, fade_in: 0.2, fade_out: 0.3, tag: 'atk' });
    else if (s === 'die') this.anim.play('slam', { start: 40, end: 56, speed: 0.6, fade_in: 0.2, hold: true, tag: 'die' });
  }
  update(dt) {
    if (!this.active) return;
    const g = this.g, p = g.player;
    this.t += dt; this.stT += dt;
    this.coreT = Math.max(0, this.coreT - dt); this.flash = Math.max(0, this.flash - dt);
    const to = V(p.pos.x - this.pos.x, p.pos.y - this.pos.y, 0), dist = to.length();
    let speed = 0;
    const s = this.state;
    const isl = (o) => g.toIsland(o.getWorldPosition(V()));
    if (s === 'rise') {
      const k = ss(0, 2.8, this.stT);
      this.pos.z = C.SUMMIT_H - 8 * (1 - k);
      if (Math.random() < 0.6) { const a = rand(0, Math.PI * 2); g.fx.burst(V(this.pos.x + Math.cos(a) * 3, this.pos.y + Math.sin(a) * 3, C.SUMMIT_H), [0.75, 0.55, 0.38], { n: 2, speed: 4, size: 0.2 }); }
      g.camrig.shake(0.05);
      this.h = approachAngle(this.h, headingOf(to.x, to.y), 2, dt);
      if (this.stT > 3) { this.pos.z = C.SUMMIT_H; this.state = 'walk'; this.stT = 0; this.cool = 1.2; }
    } else if (s === 'walk') {
      this.h = approachAngle(this.h, headingOf(to.x, to.y), 2.2 + 0.4 * this.phase, dt);
      const spd = 1.7 + 0.45 * this.phase;
      if (dist > 5.5) { this.pos.addScaledVector(to.clone().normalize(), spd * dt); speed = spd; }
      const r = Math.hypot(this.pos.x, this.pos.y);
      if (r > 8.5) { this.pos.x *= 8.5 / r; this.pos.y *= 8.5 / r; }
      this.cool -= dt;
      if (this.cool <= 0) {
        const roll = Math.random(), facing = Math.abs(wrapDeg(headingOf(to.x, to.y) - this.h)) < 50;
        if (dist < 6.5 && facing && roll < 0.55) this._start('swing');
        else if (dist < 11 && roll < 0.8) this._start('slam');
        else this._start('throw');
      }
    } else if (['slam', 'swing', 'throw', 'summon'].includes(s)) {
      const fr = this.anim.frame();
      if (s === 'slam') {
        if (fr < GSLAM.impact - 8) this.h = approachAngle(this.h, headingOf(to.x, to.y), 1.5, dt);
        if (!this.did && fr >= GSLAM.impact) {
          this.did = true;
          const c = isl(this.handR).add(isl(this.handL)).multiplyScalar(0.5); c.z = C.SUMMIT_H + 0.15;
          this.waves.push({ c, r: 1, hit: false, t: 0 });
          g.fx.shockwave(c, { r_max: 17, dur: 1.25 });
          g.fx.burst(c, [0.75, 0.55, 0.38], { n: 26, speed: 9, size: 0.25, up: 8 });
          g.audio.play('boom', 1); g.camrig.shake(0.7); g.hitstop(0.06);
          this.coreT = G.core_time;
          g.banner('', 'Core exposed', 1.2, true);
        }
      } else if (s === 'swing') {
        if (fr < GSWING.strike[0] - 6) this.h = approachAngle(this.h, headingOf(to.x, to.y), 2.5, dt);
        if (GSWING.strike[0] <= fr && fr <= GSWING.strike[1] && !this.did) {
          const d = dirOf(this.h), fwd = V(d[0], d[1], 0);
          if (dist < 6.2 && dist > 0.1 && to.clone().normalize().dot(fwd) > -0.2 && p.pos.z - this.pos.z < 3)
            if (p.takeDamage(2, this.pos, 12)) this.did = true;
          if (fr >= GSWING.strike[0] + 2 && !this._swung) {
            this._swung = true;
            g.audio.play('spin', 1, 0.6);
            g.fx.slash(this.pos, this.h, { radius: 5.2, a0: -20, a1: 200, dur: 0.3, z: 2.2, width: 1.4, color: [1, 0.7, 0.45] });
          }
        }
        if (fr > GSWING.strike[1]) this._swung = false;
      } else if (s === 'throw') {
        this.h = approachAngle(this.h, headingOf(to.x, to.y), 3, dt);
        if (!this.did && fr >= GTHROW.release) {
          this.did = true;
          const start = isl(this.handR);
          for (let i = 0; i < this.phase; i++) {
            const tgt = p.pos.clone().addScaledVector(p.vel, 0.6);
            if (i) tgt.add(V(rand(-3, 3), rand(-3, 3), 0));
            const r = Math.hypot(tgt.x, tgt.y);
            if (r > 12.5) { tgt.x *= 12.5 / r; tgt.y *= 12.5 / r; }
            this.boulders.push(new Boulder(g, start, tgt, 1.25 + 0.15 * i));
          }
          g.audio.play('swing', 1, 0.5);
        }
      } else if (s === 'summon') {
        if (!this.did && fr >= GSUMMON.roar) {
          this.did = true;
          g.audio.play('roar', 1, 1.1); g.camrig.shake(0.4);
          const alive = g.enemies.filter((e) => e.home === 'boss' && e.alive).length;
          for (let i = 0; i < Math.max(0, 4 - alive); i++) { const a = rand(0, Math.PI * 2); g.spawnMudling(Math.cos(a) * 7, Math.sin(a) * 7, this.phase === 3 && i === 0, 'boss'); }
        }
      }
      if (!this.anim.busy('atk')) { this.state = 'walk'; this.stT = 0; this.cool = Math.max(0.5, 2.4 - 0.5 * this.phase) + rand(0, 0.6); }
    } else if (s === 'die') {
      const k = this.stT / 3;
      this.holder.rotation.y = Math.sin(this.stT * 30) * 2 * (1 - k) * RAD;
      if (Math.random() < 0.7) g.fx.burst(this.hitCenter().add(V(rand(-2, 2), rand(-2, 2), rand(-3, 2))), [0.7, 0.42, 0.26], { n: 4, speed: 6, size: 0.3, up: 5 });
      if (Math.random() < 0.1) g.audio.play('crumble', 0.8, rand(0.7, 1));
      this.pos.z = C.SUMMIT_H - ss(1.2, 3, this.stT) * 9;
      if (this.stT > 3) {
        this.active = false; this.defeated = true;
        this.holder.visible = false; this.core.visible = false; this.light.intensity = 0;
        g.onBossDefeated();
        return;
      }
    }
    this.waves = this.waves.filter((w) => {
      w.t += dt;
      const k = Math.min(1, w.t / 1.25);
      w.r = 1 + 16 * (1 - (1 - k) ** 2);
      const pd = flat(p.pos, w.c);
      if (!w.hit && Math.abs(pd - w.r) < 0.9 && p.pos.z - height(p.pos.x, p.pos.y) < 0.55)
        if (p.takeDamage(2, w.c, 10)) w.hit = true;
      return k < 1;
    });
    this.boulders = this.boulders.filter((b) => b.update(dt));
    if (this.state !== 'die' && this.state !== 'rise' && dist < 2.6 && dist > 1e-3) {
      p.pos.x = this.pos.x + to.x / dist * 2.6; p.pos.y = this.pos.y + to.y / dist * 2.6;
    }
    this.anim.update(dt, speed);
    this.holder.position.copy(this.pos);
    this.holder.rotation.z = this.h * RAD;
    const fl = this.flash > 0;
    if (fl !== this._fl) { this._fl = fl; colorScale(this.holder, ...(fl ? [1.8, 1.3, 1.2] : [1, 1, 1])); }
    const c = this.hitCenter(), dd = dirOf(this.h), f = V(dd[0], dd[1], 0);
    const cpos = c.clone().addScaledVector(f, G.height * 0.12);
    this.core.position.copy(cpos);
    const pulse = 0.5 + 0.5 * Math.sin(this.t * (this.coreT > 0 ? 14 : 3));
    const cs = this.coreT > 0 ? 2.5 + 3.5 * pulse : 0.6 + 0.4 * pulse;
    this.core.scale.setScalar(1 + (this.coreT > 0 ? 0.25 * pulse : 0));
    this.coreMat.emissive.setRGB(cs, cs * 0.8 * 0.45, cs * 0.6 * 0.12);
    this.light.position.copy(cpos).addScaledVector(f, 0.8);
    const li = (this.coreT > 0 ? 14 : 4) * (0.7 + 0.3 * pulse);
    this.light.color.setRGB(1, 0.5, 0.18); this.light.intensity = li * 12;
  }
}

// ======================================================================
function boltModel() {
  const root = new THREE.Group();
  const lin = (h) => new THREE.Color(h);
  const mk = (geo, col) => { const m = new THREE.Mesh(geo, toonify(new THREE.MeshStandardMaterial({ color: lin(col), roughness: 0.6 }), { weave: 0 })); root.add(m); return m; };
  mk(new THREE.CylinderGeometry(0.022, 0.022, 0.75, 8).translate(0, -0.075, 0), '#8a5a3a');
  mk(new THREE.ConeGeometry(0.05, 0.14, 8).translate(0, 0.37, 0), '#d9b45a');
  const fg = new THREE.PlaneGeometry(0.12, 0.16);
  for (let k = 0; k < 3; k++) {
    const f = mk(fg, '#e0483b'); f.material.side = THREE.DoubleSide;
    f.position.set(0, -0.4, 0); f.rotation.set(0, k * 2.094, 0); f.translateX(0.06);
  }
  return root;
}

class Pickup {
  constructor(game, pos) {
    this.g = game;
    this.root = node(game.W);
    const m = toonify(new THREE.MeshStandardMaterial({ color: new THREE.Color('#e0483b'), emissive: new THREE.Color(0.6, 0.08, 0.05), roughness: 0.5 }), { weave: 0 });
    const s = new THREE.SphereGeometry(0.16, 12, 8);
    const a = new THREE.Mesh(s, m); a.position.set(-0.1, 0, 0.05);
    const b = new THREE.Mesh(s, m); b.position.set(0.1, 0, 0.05);
    const c = new THREE.Mesh(new THREE.ConeGeometry(0.23, 0.3, 12), m); c.rotation.x = Math.PI / 2; c.position.z = -0.09;
    c.rotation.x = -Math.PI / 2;
    this.root.add(a, b, c);
    this.root.position.copy(pos);
    this.baseZ = height(pos.x, pos.y) + 0.7;
    this.t = rand(0, 6); this.alive = true;
  }
  update(dt) {
    this.t += dt;
    const p = this.root.position;
    p.z += (this.baseZ + Math.sin(this.t * 3) * 0.12 - p.z) * Math.min(1, dt * 6);
    this.root.rotation.z = this.t * 2.1;
    const pl = this.g.player;
    if (pl.pos.distanceTo(p) < 1.4 && pl.alive) {
      pl.heal(2); this.g.audio.play('heart', 0.7); this.g.fx.sparkle(p, [1, 0.4, 0.35], { n: 10 });
      this.root.removeFromParent(); this.alive = false;
    }
    if (this.t > 30) { this.root.removeFromParent(); this.alive = false; }
  }
}

export class Combat {
  constructor(game) { this.g = game; this.proto = boltModel(); this.bolts = []; this.pickups = []; }
  _orient(b) { b.m.position.copy(b.pos); b.m.quaternion.setFromUnitVectors(V(0, 1, 0), b.vel.clone().normalize()); }
  fireBolt(start, d, { speed = 62, grav = 2.5, dmg = P.bolt_dmg } = {}) {
    const m = this.proto.clone(); this.g.W.add(m);
    const b = { m, pos: start.clone(), vel: d.clone().multiplyScalar(speed), life: 1.8, stuck: false, stickT: 0, grav, dmg };
    this._orient(b);
    this.bolts.push(b);
  }
  // instant shot with a tracer: first enemy, wall or ground along the ray
  hitscan(start, d, dmg) {
    const g = this.g, maxd = 90;
    let best = maxd, hit = null;
    for (const t of g.hittables()) {
      if (!t.alive) continue;
      const oc = t.hitCenter().sub(start), u = oc.dot(d);
      if (u < 0 || u > best) continue;
      if (oc.clone().addScaledVector(d, -u).length() < t.hitRadius + 0.1) { best = u; hit = t; }
    }
    let s = 0.5;
    while (s < best) {
      const q = start.clone().addScaledVector(d, s);
      if (q.z < groundAt(q.x, q.y, q.z + 0.3) || g.region?.solid(q.x, q.y, q.z)) { best = s; hit = null; break; }
      s += 0.5;
    }
    const end = start.clone().addScaledVector(d, best);
    if (hit) { hit.takeHit(dmg, d.clone(), 'bolt'); g.fx.sparkle(end, [1, 0.8, 0.4], { n: 5, speed: 3 }); }
    else if (best < maxd) g.fx.dust(end, 2);
    g.fx.tracer?.(start, end);
  }
  dropHeart(pos) { this.pickups.push(new Pickup(this.g, V(pos.x, pos.y, pos.z + 0.5))); }
  clear() { for (const b of this.bolts) b.m.removeFromParent(); this.bolts = []; for (const p of this.pickups) p.root.removeFromParent(); this.pickups = []; }
  update(dt) {
    const g = this.g;
    this.bolts = this.bolts.filter((b) => {
      if (b.stuck) {
        b.stickT += dt;
        if (b.stickT > 3) { b.m.removeFromParent(); return false; }
        return true;
      }
      b.life -= dt;
      if (b.life <= 0) { b.m.removeFromParent(); return false; }
      const p0 = b.pos.clone();
      b.vel.z -= b.grav * dt;
      const p1 = p0.clone().addScaledVector(b.vel, dt), seg = p1.clone().sub(p0), L2 = Math.max(seg.lengthSq(), 1e-9);
      let hit = null, best = 1e9;
      for (const t of g.hittables()) {
        if (!t.alive) continue;
        const c = t.hitCenter();
        const u = clamp(c.clone().sub(p0).dot(seg) / L2, 0, 1);
        const q = p0.clone().addScaledVector(seg, u);
        if (c.distanceTo(q) < t.hitRadius + 0.15 && u < best) { best = u; hit = t; }
      }
      if (hit) {
        const q = p0.clone().addScaledVector(seg, best);
        hit.takeHit(b.dmg, b.vel.clone().normalize(), 'bolt');
        g.fx.sparkle(q, [1, 0.85, 0.5], { n: 8, speed: 3 }); g.audio.play('thunk', 0.7);
        b.m.removeFromParent(); return false;
      }
      const gh = groundAt(p1.x, p1.y, p0.z + 0.5);
      if (p1.z < gh) {
        b.pos.set(p1.x, p1.y, gh + 0.05); b.m.position.copy(b.pos); b.stuck = true;
        g.fx.dust(b.pos, 3); g.audio.play('thunk', 0.35);
        return true;
      }
      // walls, rocks, trunks: the bolt sticks where it struck, not dropped to the floor
      const blocked = g.region ? g.region.solid(p1.x, p1.y, p1.z) : g.world.col.inside(p1.x, p1.y, p1.z) || g.ocean?.solid?.(p1.x, p1.y, p1.z);
      if (blocked) { b.pos.lerpVectors(p0, p1, 0.6); b.m.position.copy(b.pos); b.stuck = true; g.fx.dust(b.pos, 2); g.audio.play('thunk', 0.4); return true; }
      b.pos.copy(p1); this._orient(b);
      return true;
    });
    this.pickups = this.pickups.filter((p) => { if (p.alive) p.update(dt); return p.alive; });
  }
}
