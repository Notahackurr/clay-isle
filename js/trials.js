// The three trials, the Mudling Pit, relic pedestals, the summit seal and the sky-vortex extraction.
import * as THREE from 'three';
import { C, CLOCK, clamp, ss, lerp, headingOf, height, rand } from './core.js';
import { node, colorScale, ownMaterials, AnimController } from './assets.js';
import { ringGeo, tubeGeo, discGeo, fxMesh, setFxScale, clayMaterial } from './fx.js';
import { toonify, FX_VERT, VORTEX_FS } from './look.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const RAD = Math.PI / 180, TAU = Math.PI * 2;
const site = (k) => { const s = C.SITES[k]; return [s.x, s.y, height(s.x, s.y)]; };

function glowRing(parent, pos, r, color, width = 0.12, z = 0.06) {
  const m = fxMesh(ringGeo(r - width, r, 64), [color[0] * 2.5, color[1] * 2.5, color[2] * 2.5, 1], 0.4, parent);
  m.position.set(pos[0], pos[1], pos[2] + z);
  return m;
}
function emissiveSphere(r, color, k) {
  const m = toonify(new THREE.MeshStandardMaterial({ color: new THREE.Color(...color), emissive: new THREE.Color(color[0] * k, color[1] * k, color[2] * k), roughness: 0.4 }), { weave: 0 });
  return new THREE.Mesh(new THREE.SphereGeometry(r, 18, 12), m);
}

// ======================================================================
export class Relic {
  constructor(game, key, x, y) {
    this.g = game; this.key = key;
    const rec = C.RELICS.find((r) => r[0] === key);
    this.name = rec[2];
    const col = C.RELIC_COLORS[key], z = height(x, y);
    this.root = node(game.W); this.root.position.set(x, y, z);
    game.assets.make('pedestal', this.root);
    this.item = game.assets.make(rec[1], this.root, [0, 0, 1.55]);
    this.beam = fxMesh(tubeGeo(0.55, 0.15, 14, 24), [col[0] * 1.6, col[1] * 1.6, col[2] * 1.6, 0.55], 0.6, this.root);
    this.beam.position.z = 1;
    this.ring = glowRing(this.root, [0, 0, 0], 1.6, col);
    this.t = 0; this.alive = true; this.pos = V(x, y, z);
    this.root.scale.setScalar(0.01);
    game.fx.sparkle(this.pos.clone().add(V(0, 0, 1.6)), col, { n: 24, speed: 5 });
    this.col = game.world.col.add(x, y, 0.55, 'pedestal');
  }
  update(dt) {
    if (!this.alive) return false;
    this.t += dt;
    this.root.scale.setScalar(Math.min(1, ss(0, 0.8, this.t) + 0.01));
    this.item.rotation.z = this.t * 70 * RAD;
    this.item.position.z = 1.55 + Math.sin(this.t * 2.2) * 0.14;
    setFxScale(this.beam, 1, 1, 1, 0.6 + 0.3 * Math.sin(this.t * 3));
    const p = this.g.player;
    if (p.alive && this.t > 0.8 && Math.hypot(p.pos.x - this.pos.x, p.pos.y - this.pos.y) < 1.7 && Math.abs(p.pos.z - this.pos.z) < 2.5) {
      this.alive = false;
      this.g.fx.sparkle(this.pos.clone().add(V(0, 0, 1.6)), C.RELIC_COLORS[this.key], { n: 40, speed: 7 });
      this.root.removeFromParent();
      this.g.collectRelic(this.key, this.pos);
      return false;
    }
    return true;
  }
}

// ======================================================================
class Trial {
  constructor(game, key, title, hint) {
    this.g = game; this.key = key; this.title = title; this.hint = hint;
    this.state = 'idle';
    [this.x, this.y, this.z] = site(key);
    this.root = node(game.W);
    this.padPos = V(this.x, this.y, this.z);
    this.pad = glowRing(this.root, [this.x, this.y, this.z], 1.5, C.RELIC_COLORS[key] || [1, 1, 1], 0.22);
    this.t = 0; this.timeLeft = 0;
  }
  nearPad() { const p = this.g.player; return Math.hypot(p.pos.x - this.padPos.x, p.pos.y - this.padPos.y) < 2.2; }
  prompt() { return this.state === 'idle' && this.nearPad() ? `Begin the ${this.title}` : null; }
  interact() { if (this.state === 'idle' && this.nearPad()) { this.start(); return true; } return false; }
  start() { this.state = 'active'; this.t = 0; this.g.banner(this.title, this.hint, 2.2); this.g.audio.play('ok', 0.8); }
  fail(why = 'Out of time!') { this.state = 'idle'; this.g.banner('Trial failed', why + '  Step on the pad to retry.', 2.2); this.g.audio.play('bad', 0.9); this.reset(); }
  complete() {
    this.state = 'done'; this.pad.visible = false;
    this.g.audio.play('chime', 1); this.g.banner(`${this.title} complete!`, 'A relic rises.', 2.4);
    this.g.spawnRelic(this.key, this.x, this.y); this.reset();
  }
  reset() {}
  onPlayerDown() { if (this.state === 'active') { this.state = 'idle'; this.reset(); } }
  timer() { return this.state === 'active' ? this.timeLeft : null; }
  update(dt) {
    this.t += dt;
    if (this.state === 'idle') { const k = 0.55 + 0.45 * Math.sin(this.t * 3); setFxScale(this.pad, k, k, k, 1); }
  }
}

class Target {
  constructor(tr, x, y, h, sway = 0) {
    this.tr = tr;
    const g = tr.g;
    this.base = V(x, y, height(x, y));
    this.node = g.assets.make('target', tr.root, [x, y, this.base.z], h);
    this.node.rotation.order = 'ZXY';
    this.h = h; this.sway = sway; this.ph = rand(0, 6.28);
    this.alive = false; this.hitRadius = 0.75; this.meleeOk = false; this.downT = 0;
    this.pos = this.base.clone();
    g.hold(this.node);
  }
  hitCenter() { return V(this.pos.x, this.pos.y, this.pos.z + 1.55); }
  lockPoint() { return this.hitCenter(); }
  takeHit(dmg, d, src) {
    if (!this.alive) return;
    const g = this.tr.g;
    if (src !== 'bolt') { g.banner('', g.touch ? 'Bolts only! Hold AIM, then tap FIRE.' : 'Bolts only! Hold right mouse to aim.', 1.2, true); return; }
    this.alive = false; this.downT = 0;
    g.fx.sparkle(this.hitCenter(), C.RELIC_COLORS.bolt, { n: 16, speed: 5 });
    this.tr.hits++;
    g.audio.play('note' + Math.min(8, this.tr.hits), 0.9); g.audio.play('thunk', 0.8);
  }
  update(dt, t) {
    if (this.sway) {
      const r = (this.h + 90) * RAD, k = Math.sin(t * 1.3 + this.ph) * this.sway;
      const x = this.base.x + Math.cos(r) * k, y = this.base.y + Math.sin(r) * k;
      this.pos.set(x, y, height(x, y));
    }
    if (!this.alive && this.tr.state === 'active') { this.downT += dt; this.node.rotation.x = -Math.min(90, this.downT * 400) * RAD; }
    else this.node.rotation.x = 0;
    this.node.position.copy(this.pos);
  }
}

export class BoltTrial extends Trial {
  constructor(game) {
    super(game, 'bolt', 'Trial of Bolts', 'Shoot all six targets with your crossbow in 30 seconds.');
    this.targets = [];
    for (let i = 0; i < 6; i++) {
      const a = (-60 + i * 24 + 90 + headingOf(-this.x, -this.y)) * RAD, r = 7.5 + (i % 3) * 1.6;
      const x = this.x + Math.cos(a) * r, y = this.y + Math.sin(a) * r;
      this.targets.push(new Target(this, x, y, headingOf(this.x - x, this.y - y), i === 1 || i === 4 ? 2.2 : 0));
    }
    this.hits = 0;
  }
  start() { super.start(); this.timeLeft = 30; this.hits = 0; for (const t of this.targets) t.alive = true; }
  reset() { for (const t of this.targets) { t.alive = false; t.node.rotation.x = 0; } }
  update(dt) {
    super.update(dt);
    for (const t of this.targets) t.update(dt, this.t);
    if (this.state === 'active') {
      this.timeLeft -= dt;
      if (this.hits >= this.targets.length) this.complete();
      else if (this.timeLeft <= 0) this.fail('The targets outlasted you.');
    }
  }
  hittables() { return this.targets.filter((t) => t.alive); }
}

export class GustTrial extends Trial {
  constructor(game) {
    super(game, 'ring', 'Trial of Gusts', 'Dash through the eight gust rings in order. Jump for the high ones!');
    this.rings = [];
    for (let i = 0; i < 8; i++) {
      const a = i / 8 * TAU + 0.4, r = 10 + (i % 2 ? 2 : -1.5);
      const x = this.x + Math.cos(a) * r, y = this.y + Math.sin(a) * r, high = [2, 5, 7].includes(i), gz = height(x, y);
      const n = ownMaterials(game.assets.make('gust_ring', this.root, [x, y, gz + (high ? 1.05 : 0)], headingOf(-Math.sin(a), Math.cos(a))));
      n.rotation.order = 'ZXY';
      this.rings.push({ node: n, c: V(x, y, gz + (high ? 1.05 : 0) + 1.7), high, cs: '' });
    }
    this.idx = 0;
  }
  start() { super.start(); this.idx = 0; this.timeLeft = 12; }
  reset() { this.idx = 0; for (const r of this.rings) r.node.visible = true; }
  _cs(r, a, b, c) { const k = `${a.toFixed(2)},${b.toFixed(2)},${c.toFixed(2)}`; if (k !== r.cs) { r.cs = k; colorScale(r.node, a, b, c); } }
  update(dt) {
    super.update(dt);
    const g = this.g;
    this.rings.forEach((r, i) => {
      if (this.state !== 'active') { r.node.visible = true; this._cs(r, 0.75, 0.75, 0.8); r.node.rotation.y = 0; }
      else if (i < this.idx) r.node.visible = false;
      else if (i === this.idx) { const k = 1.6 + 0.6 * Math.sin(this.t * 8); this._cs(r, k, k * 1.1, k * 1.2); r.node.rotation.y = Math.sin(this.t * 4) * 6 * RAD; }
      else this._cs(r, 0.6, 0.6, 0.7);
    });
    if (this.state === 'active') {
      this.timeLeft -= dt;
      const r = this.rings[this.idx], p = g.player;
      const chest = V(p.pos.x, p.pos.y, p.pos.z + 1);
      if (Math.hypot(chest.x - r.c.x, chest.y - r.c.y) < 1.5 && Math.abs(chest.z - r.c.z) < 1.35) {
        this.idx++; this.timeLeft += 3.6;
        g.audio.play('ring', 0.9, 1 + this.idx * 0.06);
        g.fx.sparkle(r.c, C.RELIC_COLORS.ring, { n: 18, speed: 6 });
        p.stamina = C.PLAYER.stamina;
        if (this.idx >= this.rings.length) { this.complete(); return; }
      }
      if (this.timeLeft <= 0) this.fail('The wind died down.');
    }
  }
  nextRing() { return this.state === 'active' && this.idx < this.rings.length ? this.rings[this.idx].c : null; }
}

const ECHO_COLS = [[0.95, 0.15, 0.25], [0.15, 0.85, 0.45], [0.2, 0.45, 1.0], [1.0, 0.78, 0.15]];
export class EchoTrial extends Trial {
  constructor(game) {
    super(game, 'echo', 'Trial of Echoes', 'Watch the totem, then step on the plates in the same order.');
    this.padPos = V(this.x, this.y - 3, height(this.x, this.y - 3));
    this.pad.position.set(this.padPos.x, this.padPos.y, this.padPos.z + 0.06);
    game.assets.make('totem', this.root, [this.x, this.y + 1.5, this.z - 0.05], 180);
    game.world.col.add(this.x, this.y + 1.5, 0.9, 'totem');
    this.orb = emissiveSphere(0.42, [1, 1, 1], 0.6);
    this.root.add(this.orb); this.orb.position.set(this.x, this.y + 1.5, this.z + 5.1);
    this.plates = ECHO_COLS.map((col, i) => {
      const a = (i * 90 + 45) * RAD, x = this.x + Math.cos(a) * 5.2, y = this.y + 1.5 + Math.sin(a) * 5.2, h = height(x, y);
      const n = ownMaterials(game.assets.make('plate', this.root, [x, y, h - 0.02]));
      const ring = glowRing(this.root, [x, y, h], 1.35, col, 0.16, 0.12);
      return { node: n, ring, pos: V(x, y, h), col, lit: 0, cs: -1 };
    });
    this.seq = []; this.round = 0; this.phase = 'show'; this.phT = 0; this.inputI = 0; this.onPlate = -1;
  }
  nearPad() { const p = this.g.player; return Math.hypot(p.pos.x - this.padPos.x, p.pos.y - this.padPos.y) < 2.2; }
  start() { super.start(); this.round = 0; this._newRound(); }
  _newRound() {
    const n = [4, 6][this.round];
    this.seq = Array.from({ length: n }, () => (Math.random() * 4) | 0);
    for (let i = 1; i < n; i++) if (this.seq[i] === this.seq[i - 1]) this.seq[i] = (this.seq[i] + 1 + ((Math.random() * 3) | 0)) % 4;
    this.phase = 'show'; this.phT = -0.8; this.inputI = 0;
  }
  reset() { this.phase = 'show'; this._orb(1, 1, 1); }
  _orb(r, g, b) { this.orb.material.emissive.setRGB(r * 0.6, g * 0.6, b * 0.6); }
  update(dt) {
    super.update(dt);
    const g = this.g, p = g.player;
    let cur = -1;
    this.plates.forEach((pl, i) => { if (p.onGround && Math.hypot(p.pos.x - pl.pos.x, p.pos.y - pl.pos.y) < 1.3) cur = i; });
    const stepped = cur !== this.onPlate && cur >= 0 ? cur : -1;
    this.onPlate = cur;
    if (this.state === 'active') {
      this.phT += dt;
      if (this.phase === 'show') {
        const step = 0.85 - 0.15 * this.round, k = this.phT >= 0 ? Math.floor(this.phT / step) : -1;
        if (k >= 0 && k < this.seq.length) {
          const i = this.seq[k], on = this.phT - k * step < step * 0.7, col = ECHO_COLS[i];
          if (on) this._orb(col[0] * 3, col[1] * 3, col[2] * 3); else this._orb(0.4, 0.4, 0.4);
          if (on && this.plates[i].lit < 0.5) g.audio.play('plate' + i, 0.9);
          if (on) this.plates[i].lit = 1;
        } else if (k >= this.seq.length) {
          this.phase = 'input'; this._orb(1.2, 1.2, 1.2);
          g.banner('', `Your turn: ${this.seq.length} notes`, 1.2, true);
        }
      } else if (this.phase === 'input' && stepped >= 0) {
        this.plates[stepped].lit = 1;
        if (stepped === this.seq[this.inputI]) {
          g.audio.play('plate' + stepped, 1);
          this.inputI++;
          if (this.inputI >= this.seq.length) {
            this.round++;
            if (this.round >= 2) this.complete();
            else { g.audio.play('ok', 0.9); g.banner('', 'Again, longer...', 1.2, true); this._newRound(); this.phT = -1.4; }
          }
        } else {
          g.audio.play('bad', 0.9); g.camrig.shake(0.2); g.banner('', 'Wrong note! Watch again.', 1.2, true);
          this.phase = 'show'; this.phT = -1.2; this.inputI = 0;
        }
      }
    } else if (this.state === 'idle' && stepped >= 0) { g.audio.play('plate' + stepped, 0.6); this.plates[stepped].lit = 0.7; }
    for (const pl of this.plates) {
      pl.lit = Math.max(0, pl.lit - dt * 2.2);
      const k = 0.5 + 2.5 * pl.lit;
      setFxScale(pl.ring, k, k, k, 1);
      const q = Math.round(pl.lit * 20);
      if (q !== pl.cs) { pl.cs = q; colorScale(pl.node, 1 + pl.lit * pl.col[0], 1 + pl.lit * pl.col[1], 1 + pl.lit * pl.col[2]); }
    }
  }
  timer() { return null; }
}

export class MobPit extends Trial {
  constructor(game) {
    super(game, 'mob', 'Mudling Pit', 'Survive two waves of mudlings!');
    this.R = 11.5;
    this.pad.visible = false;
    const ends = C.PATHS.filter((pl) => Math.hypot(pl[pl.length - 1][0] - this.x, pl[pl.length - 1][1] - this.y) < 16);
    let aGate;
    if (ends.length) { const [ax, ay] = ends[0][ends[0].length - 2]; aGate = Math.atan2(ay - this.y, ax - this.x); }
    else aGate = Math.atan2(-this.y, -this.x);
    const b = game.assets.box('palisade');
    const segW = Math.max(b.max.x - b.min.x, b.max.y - b.min.y) * 0.92;
    const n = Math.floor(TAU * this.R / segW);
    this.gate = [];
    for (let i = 0; i < n; i++) {
      const a = i / n * TAU, da = Math.atan2(Math.sin(a - aGate), Math.cos(a - aGate));
      const x = this.x + Math.cos(a) * this.R, y = this.y + Math.sin(a) * this.R;
      const nd = game.assets.make('palisade', this.root, [x, y, height(x, y) - 0.1], a / RAD);
      if (Math.abs(da) < segW * 1.05 / this.R) this.gate.push({ node: nd, z: height(x, y) - 0.1 });
      else for (const k of [-0.35, 0, 0.35]) game.world.col.add(x - Math.sin(a) * segW * k, y + Math.cos(a) * segW * k, 0.45, 'palisade');
    }
    this.gateK = 0; this.wave = 0; this.waveT = 0; this.mobs = [];
    this._setGate(0);
  }
  _setGate(k) { for (const gp of this.gate) gp.node.position.z = gp.z - 2.6 * (1 - k); }
  prompt() { return null; }
  update(dt) {
    this.t += dt;
    const g = this.g, p = g.player;
    const d = Math.hypot(p.pos.x - this.x, p.pos.y - this.y);
    if (this.state === 'idle' && d < 7.5 && p.alive) { this.start(); this.wave = 0; this.waveT = 1.2; g.audio.play('roar', 0.6, 1.6); }
    const target = this.state === 'active' ? 1 : 0;
    if (Math.abs(this.gateK - target) > 1e-3) {
      this.gateK += clamp(target - this.gateK, -dt * 1.6, dt * 1.6);
      this._setGate(this.gateK);
      if (Math.random() < 0.3 && this.gate.length) g.fx.dust(this.gate[this.gate.length >> 1].node.position, 2);
    }
    if (this.state !== 'active') return;
    this.mobs = this.mobs.filter((m) => m.alive);
    if (!this.mobs.length) {
      this.waveT -= dt;
      if (this.waveT <= 0) {
        if (this.wave >= 2) { this.complete(); return; }
        this._spawnWave(); this.wave++; this.waveT = 2;
      }
    }
  }
  _spawnWave() {
    const g = this.g, [ns, nb] = [[5, 0], [6, 2]][this.wave];
    g.banner('', `Wave ${this.wave + 1} of 2`, 1.3, true);
    for (let i = 0; i < ns + nb; i++) {
      const a = rand(0, TAU), r = rand(5, 9), x = this.x + Math.cos(a) * r, y = this.y + Math.sin(a) * r;
      const m = g.spawnMudling(x, y, i >= ns, 'pit'); m.leash = 30;
      this.mobs.push(m);
      g.fx.burst(V(x, y, height(x, y) + 0.3), [0.55, 0.36, 0.24], { n: 8, speed: 4, size: 0.15, up: 6 });
    }
    g.audio.play('mud', 0.9);
  }
  reset() { for (const m of this.mobs) if (m.alive) { m.alive = false; m.dying = 0; } this.mobs = []; this.wave = 0; }
  barrier(x, y, rad) {
    if (this.gateK < 0.5) return [x, y];
    const dx = x - this.x, dy = y - this.y, d = Math.hypot(dx, dy), lim = this.R - 0.6 - rad;
    if (d > lim && d < this.R + 3) return [this.x + dx / d * lim, this.y + dy / d * lim];
    return [x, y];
  }
  timer() { return null; }
}

export class Summit {
  constructor(game) {
    this.g = game;
    this.root = node(game.W);
    this.ORDER = ['bolt', 'ring', 'echo', 'mob'];
    this.mono = {};
    this.ORDER.forEach((key, i) => {
      const a = (45 + i * 90) * RAD, x = Math.cos(a) * (C.SEAL_R + 1.8), y = Math.sin(a) * (C.SEAL_R + 1.8);
      game.assets.make('seal', this.root, [x, y, height(x, y) - 0.2], headingOf(-x, -y));
      game.world.col.add(x, y, 1.1, 'seal');
      const gem = emissiveSphere(0.45, C.RELIC_COLORS[key], 0.05);
      this.root.add(gem); gem.position.set(x, y, height(x, y) + 5.6);
      this.mono[key] = { gem, lit: false, k: 0 };
    });
    this.wall = fxMesh(tubeGeo(C.SEAL_R, C.SEAL_R, 9, 96), [0.55, 0.35, 1.6, 0.5], 0.7, this.root);
    this.wallZ = C.SUMMIT_H - 4; this.wallK = 1; this.open = false; this.arena = false; this.t = 0;
  }
  light(key) {
    const m = this.mono[key];
    if (!m || m.lit) return;
    m.lit = true;
    const g = this.g;
    g.fx.sparkle(m.gem.position, C.RELIC_COLORS[key], { n: 24, speed: 5 });
    if (Object.values(this.mono).every((q) => q.lit)) {
      this.open = true;
      g.banner('The summit seal breaks!', 'Climb to the summit. Something stirs in the kiln...', 3);
      g.audio.play('boom', 0.8, 0.7); g.camrig.shake(0.3);
    }
  }
  barrier(x, y, rad) {
    const r = Math.hypot(x, y);
    if (this.arena && this.wallK > 0.4) {
      const lim = C.SEAL_R - 0.7 - rad;
      if (r > lim && r < C.SEAL_R + 4) return [x / r * lim, y / r * lim];
    } else if (!this.open && this.wallK > 0.4) {
      const lim = C.SEAL_R + 0.6 + rad;
      if (r < lim && r > 1e-3) return [x / r * lim, y / r * lim];
    }
    return [x, y];
  }
  update(dt) {
    this.t += dt;
    const target = !this.open || this.arena ? 1 : 0;
    this.wallK += clamp(target - this.wallK, -dt * 0.45, dt * 0.8);
    this.wall.position.set(0, 0, this.wallZ - 9.5 * (1 - this.wallK));
    this.wall.visible = this.wallK >= 0.02;
    const pulse = 0.55 + 0.25 * Math.sin(CLOCK.envTime * 2);
    if (this.arena) setFxScale(this.wall, 2.2 * pulse, 0.7 * pulse, 0.35 * pulse, 1);
    else setFxScale(this.wall, pulse, pulse, pulse, 1);
    let i = 0;
    for (const [key, m] of Object.entries(this.mono)) {
      m.k += ((m.lit ? 1 : 0) - m.k) * Math.min(1, dt * 2);
      const k = 0.25 + 4 * m.k * (0.85 + 0.15 * Math.sin(this.t * 3 + i++));
      const c = C.RELIC_COLORS[key];
      m.gem.material.emissive.setRGB(c[0] * 0.05 * k * 4, c[1] * 0.05 * k * 4, c[2] * 0.05 * k * 4);
      m.gem.material.color.setRGB(c[0] * Math.min(k, 1.5), c[1] * Math.min(k, 1.5), c[2] * Math.min(k, 1.5));
    }
  }
}

// ======================================================================
const SKY_Z = C.SUMMIT_H + 38;
export class Extraction {
  constructor(game) {
    this.g = game;
    this.root = node(game.W);
    this.vortexMat = new THREE.ShaderMaterial({
      vertexShader: FX_VERT, fragmentShader: VORTEX_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      uniforms: { env_time: { value: 0 }, open_k: { value: 0 } },
    });
    this.vortex = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.vortexMat);
    this.vortex.renderOrder = 5; this.vortex.frustumCulled = false;
    this.root.add(this.vortex); this.vortex.position.set(0, 0, SKY_Z); this.vortex.scale.setScalar(0.01);
    this.vortex.visible = false;
    this.beam = fxMesh(tubeGeo(3.2, 7.5, SKY_Z - C.SUMMIT_H, 48), [0.9, 0.75, 1.4, 0.35], 0.5, this.root);
    this.beam.position.z = C.SUMMIT_H; this.beam.visible = false;
    this.light = game.vortexLight; this.light.position.set(0, 0, C.SUMMIT_H + 14);
    this.team = node(this.root);
    this.pod = game.assets.make('pod', this.team);
    // the hatch: a clay door on the pod's front face, hinged on its left edge
    const pb = game.assets.box('pod'), pw = pb.max.x - pb.min.x, ph = pb.max.z - pb.min.z;
    const dw = pw * 0.46, dh = ph * 0.52;
    this.hinge = node(this.team); this.hinge.position.set(-dw / 2, pb.max.y * 0.86 + 0.04, ph * 0.12);
    const dm = clayMaterial([0.42, 0.25, 0.14], 0.9);
    const door = new THREE.Mesh(new THREE.BoxGeometry(dw, 0.1, dh).translate(dw / 2, 0.05, dh / 2), dm);
    door.castShadow = true; this.hinge.add(door);
    const rim = new THREE.Mesh(new THREE.BoxGeometry(dw * 0.75, 0.06, 0.12).translate(dw / 2, 0.12, dh * 0.8), toonify(new THREE.MeshStandardMaterial({ color: new THREE.Color(1, 0.75, 0.3), emissive: new THREE.Color(0.9, 0.55, 0.15), roughness: 0.5 }), { weave: 0 }));
    this.hinge.add(rim);
    this.hatchFront = pb.max.y * 0.86;
    // the extraction team: three restyled Antler-1 units (frost, ember, moss)
    const AN = { idle: 'deer_idle', walk: 'deer_walk', run: 'deer_run', jump: 'deer_jump', slash: 'deer_slash', hit: 'deer_hit' };
    const pals = [[0.55, 0.8, 1.65], [1.6, 0.72, 0.45], [0.62, 1.4, 0.6]];
    this.crew = pals.map((pal, i) => {
      const rig = game.assets.actorClone('deer', AN);
      this.root.add(rig.holder);
      colorScale(rig.scene, ...pal);
      const anim = new AnimController(rig, { walkSpeed: C.PLAYER.walk, runSpeed: C.PLAYER.run, walkRate: 1.55, runRate: 1.18 });
      rig.holder.visible = false;
      return { rig, anim, pal, i, pos: V(), h: 0, spd: 0 };
    });
    this.team.visible = false;
    game.hold(this.team);
    this.state = 'closed'; this.t = 0; this.openK = 0; this.pillar = 0;
    this.land = V(0, 6, height(0, 6));
  }
  open() {
    if (this.state !== 'closed') return;
    const g = this.g;
    this.state = 'opening'; this.t = 0;
    this.vortex.visible = true; this.beam.visible = true;
    g.atmo.setMood('portal', 1); g.atmo.setMood('boss', 0);
    g.audio.play('portal', 1); g.camrig.shake(0.25);
    g.banner('A vortex tears open!', 'Your extraction team is inbound. Hold the summit.', 3);
  }
  canBoard() {
    const p = this.g.player;
    return this.state === 'landed' && p.alive && Math.hypot(p.pos.x - this.land.x, p.pos.y - this.land.y) < 4.6;
  }
  prompt() { return this.canBoard() ? 'Signal the pod' : null; }
  interact() { if (this.canBoard()) { this.board(); return true; } return false; }
  board() {
    const g = this.g, p = g.player;
    this.state = 'cutscene'; this.t = 0;
    p.setState('cine'); p.lockTarget = null; p.weapons(false); g.mode = 'cine';
    // stand Antler-1 a few steps in front of the hatch, facing it
    this.door = this._local(0, this.hatchFront, 0);
    this.stand = this._local(0, this.hatchFront + 3.6, 0);
    p.teleport(this.stand.x, this.stand.y, headingOf(this.door.x - this.stand.x, this.door.y - this.stand.y));
    p.anim.stop(0.1);
    g.audio.play('ok', 0.8);
  }
  _local(x, y, z) { const v = V(x, y, z); v.applyAxisAngle(V(0, 0, 1), this.team.rotation.z); return v.add(this.team.position); }
  _place(pos, bank = 0) {
    this.team.position.copy(pos); this.team.rotation.order = 'ZXY'; this.team.rotation.y = bank * RAD;
  }
  // --- the 16:9 boarding cutscene: the hatch swings open, the crew bursts out, grabs Antler-1 and hauls them in
  _cutscene(dt) {
    const g = this.g, p = g.player, t = this.t, prev = t - dt;
    const at = (x) => prev < x && t >= x;
    const D = this.door, S = this.stand, fwd = S.clone().sub(D).setZ(0).normalize(), side = V(-fwd.y, fwd.x, 0);
    const look = (pos, tgt, fov, rate = 40) => { g.camrig.cine = { pos, look: tgt, fov, rate }; };
    // hatch
    const open = ss(0.45, 1.0, t) * (1 - ss(5.0, 5.6, t));
    this.hinge.rotation.z = -112 * RAD * (open + Math.sin(ss(0.45, 1.0, t) * Math.PI) * 0.06);
    if (at(0.5)) { g.audio.play('thunk', 0.9, 0.7); g.fx.dust(D, 10); g.camrig.shake(0.15); }
    if (at(0.95)) { g.fx.burst(D.clone().add(V(0, 0, 1.3)), [1, 0.8, 0.5], { n: 16, speed: 5, size: 0.14, up: 3 }); g.audio.play('jets', 0.6, 1.4); }
    // crew: burst out (hop), land around Antler-1, grab, haul back in
    const slots = [side.clone().multiplyScalar(-1.25).addScaledVector(fwd, -0.4), side.clone().multiplyScalar(1.25).addScaledVector(fwd, -0.4), fwd.clone().multiplyScalar(1.3)];
    this.crew.forEach((c, i) => {
      const t0 = 1.0 + i * 0.16, k = ss(t0, t0 + 0.75, t);
      const from = D.clone().addScaledVector(side, (i - 1) * 0.35).add(V(0, 0, 0.4));
      const to = S.clone().add(slots[i]);
      if (at(t0)) { c.rig.holder.visible = true; c.anim.play('jump', { start: 46, end: 86, speed: 1.5, fade_in: 0.02, fade_out: 0.15, tag: 'air' }); g.audio.play('jump', 0.6, 1.1 + 0.1 * i); }
      if (at(t0 + 0.75)) { g.fx.dust(to, 6); g.audio.play('land', 0.5); }
      if (at(2.55 + i * 0.08)) c.anim.play('slash', { start: 8, end: 34, speed: 1.6, fade_in: 0.05, fade_out: 0.2, hold: true, tag: 'grab' });
      let pos;
      if (t < 3.5) {
        pos = from.clone().lerp(to, k); pos.z = lerp(from.z, height(to.x, to.y), k) + Math.sin(k * Math.PI) * 1.4;
        c.h = headingOf(S.x - pos.x, S.y - pos.y);
        if (t < t0) pos = from.clone();
      } else {
        // haul: everyone backs into the hatch, Antler-1 in tow
        const kk = ss(3.5, 4.9, t);
        const inside = D.clone().addScaledVector(fwd, -1.2).addScaledVector(side, (i - 1) * 0.3);
        pos = to.clone().lerp(inside, kk); pos.z = height(pos.x, pos.y);
        c.h = headingOf(S.x - D.x, S.y - D.y);
        if (at(3.5)) c.anim.play('walk', { loop: true, speed: -1, fade_in: 0.1, fade_out: 0.2, tag: 'haul' });
        if (kk >= 0.98) c.rig.holder.visible = false;
      }
      c.pos.copy(pos);
      c.rig.holder.position.copy(pos); c.rig.holder.rotation.z = c.h * RAD;
      c.anim.update(dt, 0);
    });
    // Antler-1: startled, then dragged in
    if (at(1.15)) p.anim.play('hit', { start: 0, end: 22, speed: 1.4, fade_in: 0.05, fade_out: 0.2, tag: 'cine' });
    if (at(2.6)) { g.audio.play('squish', 0.7, 1.3); g.camrig.shake(0.12); }
    if (t >= 3.5) {
      const kk = ss(3.5, 4.9, t), inside = D.clone().addScaledVector(fwd, -1.2);
      const pp = S.clone().lerp(inside, kk);
      p.pos.x = pp.x; p.pos.y = pp.y;
      if (at(3.5)) p.anim.play('jump', { start: 52, end: 60, speed: 1, fade_in: 0.1, hold: true, tag: 'cine' });
      if (kk >= 0.95) p.hidden = true;
    }
    if (at(5.55)) { g.audio.play('thunk', 1, 0.6); g.camrig.shake(0.2); }
    // camera: a vertical frame, cut between four shots
    const up = (z) => V(0, 0, z);
    if (t < 1.05) look(D.clone().addScaledVector(fwd, 2.2).addScaledVector(side, 2.8).add(up(1.0)), D.clone().add(up(1.1)), 50);
    else if (t < 2.4) look(S.clone().addScaledVector(fwd, 4.6).addScaledVector(side, -2.6).add(up(1.6)), lerpV(D, S, 0.55).add(up(1.2)), 54, 6);
    else if (t < 3.5) look(S.clone().addScaledVector(fwd, -2.1).addScaledVector(side, 1.0).add(up(1.7)), S.clone().add(up(1.5)), 42, 40);
    else if (t < 5.8) look(S.clone().addScaledVector(fwd, 5).addScaledVector(side, 3.4).add(up(2.6)), lerpV(D, S, 0.4).add(up(1.2)), 50, 5);
    else look(D.clone().addScaledVector(fwd, 12).addScaledVector(side, 6).add(up(4)), this.team.position.clone().add(up(2)), 55, 2.5);
    if (t > 5.9) { this.state = 'lift'; this.t = 0; g.audio.play('jets', 1); }
  }
  update(dt) {
    const g = this.g;
    // 16:9 frame while the crew does its thing: letterbox on tall screens, pillarbox on ultra-wide ones
    const cine = this.state === 'cutscene' || this.state === 'lift', ar = innerWidth / innerHeight;
    const wantL = cine ? Math.max(0, 0.5 - ar * 9 / 16 / 2) : 0, wantP = cine ? Math.max(0, 0.5 - 16 / 9 / ar / 2) : 0;
    const kk = Math.min(1, dt * 4);
    this.pillar += (wantP - this.pillar) * kk; this.lbox = (this.lbox || 0) + (wantL - (this.lbox || 0)) * kk;
    g.post.u.pillar.value = this.pillar < 0.002 ? 0 : this.pillar;
    g.post.u.letterbox.value = this.lbox < 0.002 ? 0 : this.lbox;
    if (this.state === 'closed') return;
    this.t += dt;
    const s = this.state;
    if (s === 'opening') {
      this.openK = ss(0, 3, this.t);
      if (this.t > 4) { this.state = 'descending'; this.t = 0; this.team.visible = true; g.audio.play('jets', 0.9); }
    } else if (s === 'descending') {
      const k = ss(0, 7, this.t), a = (1 - k) * 4, r = 18 * (1 - k);
      const p = V(this.land.x + Math.cos(a) * r, this.land.y + Math.sin(a) * r, lerp(SKY_Z - 2, this.land.z, k));
      const ahead = V(this.land.x + Math.cos(a - 0.2) * r * 0.97, this.land.y + Math.sin(a - 0.2) * r * 0.97, p.z);
      const d = ahead.sub(p);
      const hd = d.length() > 0.05 ? headingOf(d.x, d.y) : 180;
      this.team.rotation.z = lerp(hd, 180, ss(0.75, 1, k)) * RAD;
      this._place(p, -14 * (1 - k));
      if (this.t > 7) {
        this.state = 'landed'; this.t = 0; this.team.rotation.z = Math.PI; this._place(this.land, 0);
        g.fx.dust(this.land, 14); g.camrig.shake(0.2); g.audio.play('land', 1, 0.6);
        g.banner('Extraction has landed', g.touch ? 'Step up to the pod and tap SIGNAL.' : 'Step up to the pod and press E.', 3);
      }
    } else if (s === 'landed') this._place(this.land, 0);
    else if (s === 'cutscene') this._cutscene(dt);
    else if (s === 'lift') {
      const k = ss(0, 5, this.t), z = lerp(this.land.z, SKY_Z + 6, k * k);
      const pos = V(this.land.x * (1 - k), this.land.y * (1 - k), z);
      this.team.rotation.z += dt * 40 * k * RAD;
      this._place(pos, Math.sin(this.t * 9) * 3 * (1 - k));
      g.player.pos.set(pos.x, pos.y, pos.z + 1);
      g.camrig.cine = { pos: V(10, -16, C.SUMMIT_H + 4 + 24 * k), look: V(pos.x, pos.y, pos.z + 2), fov: lerp(55, 64, k), rate: 2 };
      if (this.t > 4.2 && this.t - dt <= 4.2) { g.atmo.flash(1); g.audio.play('portal', 1, 1.2); }
      if (this.t > 5) { this.team.visible = false; this.state = 'gone'; this.t = 0; g.atmo.flash(1.2); g.win(); }
    } else if (s === 'gone') this.openK = Math.max(0, 1 - this.t / 4);
    this.vortexMat.uniforms.open_k.value = this.openK;
    this.vortexMat.uniforms.env_time.value = CLOCK.envTime;
    this.vortex.scale.setScalar(lerp(1, 30, this.openK));
    this.vortex.rotation.z = CLOCK.envTime * 6 * RAD;
    setFxScale(this.beam, 1, 1, 1, this.openK * (0.7 + 0.3 * Math.sin(CLOCK.envTime * 3)));
    const li = 9 * this.openK;
    this.light.color.setRGB(0.7, 0.55, 1); this.light.intensity = li * 140;
    if (s === 'gone' && this.openK <= 0) { this.vortex.visible = false; this.beam.visible = false; }
  }
  active() { return this.state !== 'closed'; }
}
const lerpV = (a, b, k) => a.clone().lerp(b, k);
