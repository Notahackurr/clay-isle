// Antler-1 (player), mudlings, Grumbleback the Kiln Golem, boulders, crossbow bolts and heart pickups.
import * as THREE from 'three';
import { C, clamp, damp, approachAngle, headingOf, dirOf, wrapDeg, ss, lerp, rand, height, CLOCK } from './core.js';
import { AnimController, node, lookBasis, colorScale, ownMaterials } from './assets.js';
import { lumpySphere, clayMaterial, fxMesh } from './fx.js';
import { toonify } from './look.js';

const P = C.PLAYER, M = C.MUDLING, G = C.GOLEM, RAD = Math.PI / 180;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const flat = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

const ANIMS = { idle: 'deer_idle', walk: 'deer_walk', run: 'deer_run', slash: 'deer_slash', roll: 'deer_roll', jump: 'deer_jump', shoot: 'deer_shoot', hit: 'deer_hit' };
const SLASH = { start: 8, end: 60, speed: 1.8, hit: [17, 33], combo: [26, 46] };
const SPIN = { start: 12, end: 56, speed: 1.7, hit: [18, 38] };
const ROLL = { start: 8, end: 50 };
const JUMP_UP = { start: 46, end: 60, speed: 1.6 };
const JUMP_LAND = { start: 68, end: 86, speed: 2.2 };
const SHOOT_IN = { start: 16, end: 40, speed: 2.6 };
const SHOOT_OUT = { start: 84, end: 108, speed: 2.4 };
const HIT = { start: 0, end: 30, speed: 1.7 };
const SHOOT_YAW = -90;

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
    this.state = 'move'; this.stT = 0; this.comboQueued = false; this.swingHit = new Set();
    this.lockTarget = null; this.aiming = false; this.aimReady = 0; this.shootCd = 0; this.sprintK = 0;
    this.airT = 0; this.knock = V(); this.checkpoint = this.spawn.clone(); this.lastSafe = this.spawn.clone(); this.safeT = 0;
    this.deaths = 0; this.god = false; this.deadT = 0; this.stepPhase = 0; this.landSquash = 0; this.spinVis = 0;
    this.shootTarget = null; this.pendingShot = false;
    this._attachWeapons();
    this.holder.position.copy(this.pos);
  }

  _bone(n) { return this.rig.scene.getObjectByName(n); }
  _attachWeapons() {
    const g = this.g, A = g.assets, W = g.W;
    const an = this.anim;
    const isl = (o) => W.worldToLocal(o.getWorldPosition(V()));
    this.holder.position.set(0, 0, 0); this.holder.rotation.set(0, 0, 0);
    an._pose({ idle: [1, 0] });
    this.holder.updateMatrixWorld(true);
    const hand = this._bone('mixamorigRightHand'), fing = this._bone('mixamorigRightHandMiddle4'), spine = this._bone('mixamorigSpine2');
    this.handR = hand;
    const H = isl(hand), F = isl(fing).sub(H).normalize();
    const U = V(0, 0.65, 0.75).normalize();
    const B = U.clone().sub(F.clone().multiplyScalar(U.dot(F))).normalize();
    const place = (obj, pos, basis) => {   // build obj in island space, then hang it on a bone keeping its pose
      W.add(obj);
      const m = basis.clone().setPosition(pos);
      obj.matrix.copy(m); obj.matrix.decompose(obj.position, obj.quaternion, obj.scale);
      obj.updateMatrixWorld(true);
    };
    // sword: blade along the model's +X, grip ~11% from the pommel
    const sb = A.box('sword'), L = sb.max.x - sb.min.x;
    const swOff = V(-(sb.min.x + 0.11 * L), -(sb.min.y + sb.max.y) / 2, -(sb.min.z + sb.max.z) / 2);
    this.sword = new THREE.Group();
    const sw = A.make('sword', this.sword); sw.position.copy(swOff);
    place(this.sword, H.clone().addScaledVector(F, 0.05), new THREE.Matrix4().makeBasis(B, F, new THREE.Vector3().crossVectors(B, F)));
    hand.attach(this.sword);
    // sword on the back while the crossbow is out
    const Sp = isl(spine);
    this.swordBack = new THREE.Group();
    const sw2 = A.make('sword', this.swordBack); sw2.position.copy(swOff);
    place(this.swordBack, Sp.clone().add(V(0.12, -0.24, -0.05)), lookBasis(V(0.45, 0.15, -1), V(0, -1, 0)));
    spine.attach(this.swordBack); this.swordBack.visible = false;
    // crossbow on the back
    const xb = A.box('crossbow');
    const xc = V(-(xb.min.x + xb.max.x) / 2, -(xb.min.y + xb.max.y) / 2, -(xb.min.z + xb.max.z) / 2);
    this.xbowBack = new THREE.Group();
    const x1 = A.make('crossbow', this.xbowBack); x1.position.copy(xc);
    place(this.xbowBack, Sp.clone().add(V(-0.05, -0.26, 0.08)), lookBasis(V(0, 0, 1), V(0, -1, 0)));
    this.xbowBack.rotateY(90 * RAD); this.xbowBack.rotateZ(35 * RAD); this.xbowBack.updateMatrixWorld(true);
    spine.attach(this.xbowBack);
    // crossbow in hand, in the aim pose of the side-shot clip
    an._pose({ shoot: [1, 40] });
    this.holder.updateMatrixWorld(true);
    const H2 = isl(hand);
    const D = dirOf(SHOOT_YAW), Dv = V(D[0], D[1], 0.05).normalize();
    const Lx = xb.max.x - xb.min.x;
    this.xbowHand = new THREE.Group();
    const x2 = A.make('crossbow', this.xbowHand, null, 90);
    x2.position.set(-(xb.min.y + xb.max.y) / 2, -(xb.min.x + 0.38 * Lx), -(xb.min.z + xb.max.z) / 2 + 0.02);
    this.muzzle = new THREE.Object3D(); this.muzzle.position.set(0, Lx * 0.62, 0.05); this.xbowHand.add(this.muzzle);
    place(this.xbowHand, H2, lookBasis(Dv, V(0, 0, 1)));
    hand.attach(this.xbowHand); this.xbowHand.visible = false;
    an._pose({ idle: [1, 0] });
  }
  weapons(bow) {
    this.xbowHand.visible = bow; this.xbowBack.visible = !bow; this.sword.visible = !bow; this.swordBack.visible = bow;
  }
  setState(s) { this.state = s; this.stT = 0; }
  forward() { const d = dirOf(this.h); return V(d[0], d[1], 0); }
  teleport(x, y, h = null) {
    this.pos.set(x, y, height(x, y)); this.vel.set(0, 0, 0); this.vz = 0; this.lastSafe.copy(this.pos);
    if (h != null) this.h = this.visH = h;
    this.holder.position.copy(this.pos);
  }
  get alive() { return this.state !== 'dead'; }
  muzzlePos() { return this.g.toIsland(this.muzzle.getWorldPosition(V())); }

  update(dt, inp) {
    const g = this.g;
    this.stT += dt;
    this.inv = Math.max(0, this.inv - dt); this.shootCd = Math.max(0, this.shootCd - dt);
    this.jbuf = Math.max(0, this.jbuf - dt); this.coyote = Math.max(0, this.coyote - dt);
    this.staminaLock = Math.max(0, this.staminaLock - dt);
    if (this.state === 'cine') { this._integrate(dt, V(), 0, true); this._visual(dt); return; }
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
    if (inp.pressed.has('jump')) this.jbuf = ['slash', 'spin', 'roll', 'hurt'].includes(this.state) ? 0.4 : P.buffer;
    // buffer roll / slash / shot pressed during an action so it fires the moment that action can be cancelled
    if (['slash', 'spin', 'roll', 'hurt', 'aim_out'].includes(this.state)) for (const a of ['roll', 'attack', 'shoot']) if (inp.pressed.has(a)) this.abuf = { a, t: 0.45 };
    if (this.abuf && (this.abuf.t -= dt) <= 0) this.abuf = null;
    const want = (a) => inp.pressed.has(a) || (this.abuf && this.abuf.a === a);
    if (inp.released.has('jump') && this.vz > 0 && !this.jumpCut && this.state === 'move' && !this.onGround) { this.vz *= 0.55; this.jumpCut = true; }
    const sprinting = inp.held.has('sprint') && wl > 0.3 && this.onGround && this.stamina > 1 && this.staminaLock <= 0 && this.state === 'move';
    this.sprintK = damp(this.sprintK, sprinting ? 1 : 0, 5, dt);
    const st = this.state;
    let wantV = V(), cap = 0;
    if (st === 'move') {
      if (want('roll') && this.onGround && this._spend(P.roll_cost)) { this.abuf = null; this._startRoll(wl > 0.2 ? wish : this.forward()); }
      else if (inp.held.has('aim') && this.onGround) { this.abuf = null; this._startAim(); }
      else if (want('shoot') && this.onGround && this.shootCd <= 0) { this.abuf = null; this._startQuickshot(); }
      else if (want('attack')) { this.abuf = null; this._startSlash(wish, wl, false); }
      else if (this.jbuf > 0 && (this.onGround || this.coyote > 0)) this._jump();
      if (this.state === 'move') {
        const spd = (sprinting ? P.run : P.walk) * wl;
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
      if (st === 'slash' && this.comboQueued && fr >= SLASH.combo[0]) this._startSlash(wish, wl, true);
      else if (fr >= spec.hit[1] - 2 && want('roll') && this._spend(P.roll_cost)) { this.abuf = null; this._startRoll(wl > 0.2 ? wish : this.forward()); }
      else if (fr >= spec.hit[1] + 2 && this.jbuf > 0 && this.onGround) { this._toMove(); this._jump(); }
      else if (fr >= spec.hit[1] + 4 && wl > 0.4) this._toMove();
      else if (!this.anim.busy('melee')) this._toMove();
      if (this.state === 'slash' || this.state === 'spin') {
        this._meleeHits(this.state === 'slash' ? SLASH : SPIN, this.state);
        if (this.state === 'spin') this.spinVis = 360 * ss(SPIN.hit[0] - 4, SPIN.hit[1], this.anim.frame());
      }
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
      if ((inp.pressed.has('attack') || inp.pressed.has('shoot')) && this.shootCd <= 0 && this.aimReady >= 1) this._fire(ad);
      if (!inp.held.has('aim')) {
        this.aiming = false;
        this.anim.play('shoot', { ...SHOOT_OUT, fade_in: 0.05, fade_out: 0.2, tag: 'bow' });
        this.setState('aim_out');
      } else if (inp.pressed.has('roll') && this._spend(P.roll_cost)) {
        this.aiming = false; this.weapons(false); this._startRoll(wl > 0.2 ? wish : this.forward());
      }
    } else if (st === 'aim_out') {
      if (!this.anim.busy('bow') || wl > 0.5) { this.weapons(false); this._toMove(); }
    } else if (st === 'quickshot') {
      const tgt = this.shootTarget;
      if (tgt && tgt.alive) { const d = tgt.hitCenter().sub(this.pos); this.h = approachAngle(this.h, headingOf(d.x, d.y) - SHOOT_YAW, 30, dt); }
      const fr = this.anim.frame();
      if (this.pendingShot && fr >= 36) {
        this.pendingShot = false;
        let aim;
        if (tgt && tgt.alive) aim = tgt.hitCenter().sub(this.muzzlePos());
        else { const d = dirOf(this.h + SHOOT_YAW); aim = V(d[0], d[1], 0.02); }
        this._fire(aim);
        this.anim.play('shoot', { ...SHOOT_OUT, fade_in: 0.04, fade_out: 0.18, tag: 'bow' });
      } else if (!this.pendingShot && (!this.anim.busy('bow') || (wl > 0.5 && this.stT > 0.35))) { this.weapons(false); this._toMove(); }
      else if (inp.pressed.has('roll') && this._spend(P.roll_cost)) { this.weapons(false); this._startRoll(wl > 0.2 ? wish : this.forward()); }
    } else if (st === 'hurt') {
      if (this.stT > 0.18 && want('roll') && this._spend(P.roll_cost)) { this.abuf = null; this._startRoll(wl > 0.2 ? wish : this.forward()); }
      else if (this.stT > 0.3) this._toMove();
    }
    if (this.state !== 'spin') { this.spinVis = damp(this.spinVis, this.spinVis < 180 ? 0 : 360, 12, dt); if (this.spinVis > 359) this.spinVis = 0; }
    if (this.state !== 'aim') { this.aiming = false; this.aimReady = 0; }
    if (sprinting) { this.stamina = Math.max(0, this.stamina - P.sprint_cost * dt); if (this.stamina <= 0) this.staminaLock = 1.2; }
    else if (this.state !== 'roll') this.stamina = Math.min(P.stamina, this.stamina + P.stamina_regen * dt * (this.state !== 'move' ? 0.6 : 1));
    this._integrate(dt, wantV, cap);
    this._visual(dt);
  }

  _spend(cost) {
    if (this.stamina >= cost * 0.5 && this.staminaLock <= 0) { this.stamina = Math.max(0, this.stamina - cost); if (this.stamina <= 0) this.staminaLock = 0.8; return true; }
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
    this.swingHit = new Set(); this.comboQueued = false; this.weapons(false); this.abuf = null;
    if (spin) {
      this.setState('spin');
      this.anim.play('slash', { start: SPIN.start, end: SPIN.end, speed: SPIN.speed, fade_in: 0.05, fade_out: 0.2, tag: 'melee' });
      this.g.audio.play('spin', 0.8); this.spinVis = 0;
    } else {
      this.setState('slash');
      this.anim.play('slash', { start: SLASH.start, end: SLASH.end, speed: SLASH.speed, fade_in: 0.05, fade_out: 0.2, tag: 'melee' });
      this.g.audio.play('swing', 0.7, rand(0.95, 1.08));
    }
    this._trailDone = false;
  }
  _meleeHits(spec, kind) {
    const fr = this.anim.frame();
    if (fr < spec.hit[0] || fr > spec.hit[1]) return;
    if (!this._trailDone) {
      this._trailDone = true;
      if (kind === 'slash') this.g.fx.slash(this.pos, this.visH, { radius: 2.1, a0: -60, a1: 120, dur: 0.22, z: 1.1, tilt: -12 });
      else this.g.fx.slash(this.pos, this.visH, { radius: 2.6, a0: 0, a1: 340, dur: 0.32, z: 0.9, width: 0.7 });
    }
    const reach = kind === 'slash' ? 2.55 : 2.9, dmg = kind === 'slash' ? P.slash_dmg : P.spin_dmg, fwd = this.forward();
    for (const t of this.g.hittables()) {
      if (this.swingHit.has(t) || !t.alive || t.meleeOk === false) continue;
      const c = t.hitCenter(), d = V(c.x - this.pos.x, c.y - this.pos.y, 0);
      if (d.length() - t.hitRadius > reach || Math.abs(c.z - (this.pos.z + 1)) > 2.2 + t.hitRadius) continue;
      if (kind === 'slash' && d.length() > 0.3 && d.clone().normalize().dot(fwd) < -0.15) continue;
      this.swingHit.add(t);
      const dd = d.length() > 1e-3 ? d.clone().normalize() : d.clone();
      t.takeHit(dmg, dd, 'sword');
      this.g.onMeleeConnect(c, t);
    }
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
  _fire(direction) {
    let d = direction.clone().normalize();
    const start = this.muzzlePos();
    if (this.aiming) { const hit = this.g.raycastAim(this.g.camrig.camPos(), d, 60); d = hit.sub(start).normalize(); }
    this.g.combat.fireBolt(start, d);
    this.shootCd = P.shoot_cd;
    this.g.audio.play('shoot', 0.8, rand(0.95, 1.05));
    this.g.camrig.shake(0.08);
  }
  takeDamage(n, src = null, knock = 7) {
    if (this.state === 'dead' || this.state === 'cine' || this.inv > 0 || this.god) return false;
    if (this.state === 'roll' && P.roll_iframes[0] <= this.stT && this.stT <= P.roll_iframes[1]) return false;
    n *= C.ENEMY_DMG;
    this.hp -= n; this.inv = P.inv_time;
    let d = V();
    if (src) { d = V(this.pos.x - src.x, this.pos.y - src.y, 0); if (d.length() > 1e-3) d.normalize(); }
    this.knock = d.multiplyScalar(knock); this.vz = Math.max(this.vz, 3.5); this.onGround = false;
    const g = this.g;
    g.audio.play('hurt', 0.9); g.camrig.shake(0.45); g.hitstop(0.07);
    g.fx.burst(this.pos.clone().add(V(0, 0, 1.1)), [0.95, 0.55, 0.35], { n: 8, speed: 4, size: 0.12 });
    g.onPlayerHurt(n);
    this.aiming = false; this.weapons(false);
    if (this.hp <= 0) { this.hp = 0; this._die(); }
    else { this.setState('hurt'); this.anim.play('hit', { ...HIT, fade_in: 0.04, fade_out: 0.2, tag: 'hurt' }); }
    return true;
  }
  heal(n) { this.hp = Math.min(P.max_hp, this.hp + n); }
  _die() {
    this.setState('dead'); this.deaths++; this.deadT = 0; this.lockTarget = null;
    this.anim.play('hit', { start: 0, end: 46, speed: 1.2, fade_in: 0.05, hold: true, tag: 'dead' });
    this.g.onPlayerDown();
  }
  _dead(dt) {
    this.deadT += dt;
    const k = ss(0.2, 0.9, this.deadT);
    this.squash.rotation.x = -80 * k * RAD; this.squash.position.z = 0.3 * k;
    this._integrate(dt, V(), 0);
    if (this.deadT > 2.6) this.respawn();
  }
  respawn() {
    this.squash.rotation.x = 0; this.squash.position.z = 0;
    this.hp = P.max_hp; this.stamina = P.stamina; this.inv = 1.5;
    this.anim.stop(0.1);
    this.teleport(this.checkpoint.x, this.checkpoint.y);
    this._toMove();
    this.g.onPlayerRespawn();
  }

  _integrate(dt, wantV, cap, cine = false) {
    const g = this.g;
    const acc = this.onGround ? P.accel : P.air_accel;
    if (this.state === 'roll') this.vel.copy(wantV);
    else if (['slash', 'spin', 'aim', 'aim_out', 'quickshot', 'hurt', 'dead', 'cine'].includes(this.state)) {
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
    let gh = height(this.pos.x, this.pos.y), depth = C.WATER_Z - gh;
    const slow = depth > 0.15 ? 0.55 : 1;
    const move = this.vel.clone().multiplyScalar(slow).add(this.knock).multiplyScalar(dt);
    this.knock.multiplyScalar(Math.exp(-dt * 6));
    let nx = this.pos.x + move.x, ny = this.pos.y + move.y;
    [nx, ny] = g.world.col.push(nx, ny, P.radius);
    [nx, ny] = g.applyBarriers(nx, ny, P.radius);
    if (!cine) [nx, ny] = this._ledgeBlock(nx, ny);
    this.pos.x = nx; this.pos.y = ny;
    this.vz -= P.gravity * dt;
    this.pos.z += this.vz * dt;
    gh = height(this.pos.x, this.pos.y);
    const was = this.onGround;
    if (this.pos.z <= gh) {
      if (!was && this.airT > 0.12) this._land(this.vz);
      this.pos.z = gh; this.vz = 0; this.onGround = true; this.airT = 0;
    } else if (this.pos.z - gh < 0.25 && this.vz <= 0 && was) {
      this.pos.z = gh; this.vz = 0;
    } else {
      if (was) this.coyote = P.coyote;
      this.onGround = false; this.airT += dt;
      if (this.airT > 0.25 && this.state === 'move' && !this.anim.busy('air'))
        this.anim.play('jump', { start: 56, end: 60, speed: 1, fade_in: 0.2, fade_out: 0.15, hold: true, lift_cancel: true, tag: 'air' });
    }
    depth = C.WATER_Z - gh;
    if (depth > 1.25 && !cine && this.state !== 'dead') {
      g.fx.burst(V(this.pos.x, this.pos.y, C.WATER_Z), [0.6, 0.85, 0.9], { n: 14, speed: 4, size: 0.14 });
      g.audio.play('squish', 0.8);
      this.teleport(this.lastSafe.x, this.lastSafe.y);
      if (!this.god) { this.hp -= 1; this.inv = 1; if (this.hp <= 0) { this.hp = 0; this._die(); } }
      g.banner('Splash!', 'Antler-1 does not swim. Back to dry clay.', 1.6);
    } else if (this.onGround && depth < 0.05) {
      this.safeT += dt;
      if (this.safeT > 0.5) { this.safeT = 0; this.lastSafe.copy(this.pos); }
    }
    if (this.onGround && depth > 0.1 && this.vel.length() > 2 && Math.random() < dt * 12)
      g.fx.burst(V(this.pos.x, this.pos.y, C.WATER_Z + 0.05), [0.7, 0.9, 0.95], { n: 2, speed: 2, size: 0.08, up: 2.5 });
  }
  _ledgeBlock(nx, ny) {
    const dx = nx - this.pos.x, dy = ny - this.pos.y, dist = Math.hypot(dx, dy);
    if (dist < 1e-5) return [nx, ny];
    const ux = dx / dist, uy = dy / dist, feet = this.pos.z;
    const ok = (x, y, vx, vy) => {
      const hn = height(x, y);
      if (hn > feet + (this.onGround ? 0.45 : 0.06)) return false;
      return height(x + vx * 0.35, y + vy * 0.35) - Math.max(feet, hn) < 0.6;
    };
    if (ok(nx, ny, ux, uy)) return [nx, ny];
    if (Math.abs(dx) > 1e-5 && ok(nx, this.pos.y, dx > 0 ? 1 : -1, 0)) return [nx, this.pos.y];
    if (Math.abs(dy) > 1e-5 && ok(this.pos.x, ny, 0, dy > 0 ? 1 : -1)) return [this.pos.x, ny];
    return [this.pos.x, this.pos.y];
  }
  _land(vz) {
    if (this.anim.busy('air') || (this.anim.action && this.anim.action.tag === 'air'))
      this.anim.play('jump', { ...JUMP_LAND, fade_in: 0.04, fade_out: 0.16, lift_cancel: true, tag: 'land' });
    this.landSquash = clamp(-vz / 40, 0.04, 0.22);
    this.g.audio.play('land', 0.5 + Math.min(0.5, -vz / 30));
    this.g.fx.dust(this.pos, 7);
  }
  _visual(dt) {
    const hs = Math.hypot(this.vel.x, this.vel.y);
    this.anim.update(dt, this.state === 'move' ? hs : 0);
    this.holder.position.copy(this.pos);
    this.visH = approachAngle(this.visH, this.h, 30, dt);
    this.holder.rotation.z = (this.visH + this.spinVis) * RAD;
    const lean = this.state === 'move' ? clamp(wrapDeg(this.h - this.visH) * 0.15, -8, 8) : 0;
    if (this.state !== 'dead') this.squash.rotation.y = damp(this.squash.rotation.y, -lean * RAD, 8, dt);
    this.landSquash = damp(this.landSquash, 0, 9, dt);
    let sq = this.landSquash;
    if (!this.onGround && this.state !== 'roll') sq = -0.06 * clamp(this.vz / 8, -1, 1);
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
    if (np !== this.phase && this.hp > 0) { this.phase = np; g.banner('Grumbleback is enraged!', `Phase ${np}`, 1.6); this._start('summon'); }
    if (this.hp <= 0) { this.hp = 0; this.alive = false; this._start('die'); g.banner('Grumbleback crumbles!', '', 2.4); }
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
          g.banner('', 'The core is exposed — strike now!', 1.4, true);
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
  fireBolt(start, d) {
    const m = this.proto.clone(); this.g.W.add(m);
    const b = { m, pos: start.clone(), vel: d.clone().multiplyScalar(48), life: 1.8, stuck: false, stickT: 0 };
    this._orient(b);
    this.bolts.push(b);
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
      b.vel.z -= 5 * dt;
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
        hit.takeHit(P.bolt_dmg, b.vel.clone().normalize(), 'bolt');
        g.fx.sparkle(q, [1, 0.85, 0.5], { n: 8, speed: 3 }); g.audio.play('thunk', 0.7);
        b.m.removeFromParent(); return false;
      }
      const gh = height(p1.x, p1.y);
      if (p1.z < gh) {
        b.pos.set(p1.x, p1.y, gh + 0.05); b.m.position.copy(b.pos); b.stuck = true;
        g.fx.dust(b.pos, 3); g.audio.play('thunk', 0.35);
        return true;
      }
      let blocked = false;
      for (const c of g.world.col.near(p1.x, p1.y)) if (Math.hypot(p1.x - c[0], p1.y - c[1]) < c[2] && p1.z < gh + 5.5) { blocked = true; break; }
      b.pos.copy(p1); this._orient(b);
      if (blocked) { b.stuck = true; g.audio.play('thunk', 0.4); }
      return true;
    });
    this.pickups = this.pickups.filter((p) => { if (p.alive) p.update(dt); return p.alive; });
  }
}
