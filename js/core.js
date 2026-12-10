// Shared tuning, math helpers, the stop-motion clock, terrain height lookups and colliders.
// Gameplay runs in the native build's coordinates: x, y on the ground, z up.

export const C = {
  TITLE: 'Clay Isle: Relic Run',
  SITES: {
    spawn: { x: 0, y: 70, r: 6, name: 'Shipwreck Beach' },
    bolt: { x: -48, y: 14, r: 13, name: 'Trial of Bolts' },
    ring: { x: 46, y: 20, r: 15, name: 'Trial of Gusts' },
    echo: { x: -38, y: -42, r: 10, name: 'Trial of Echoes' },
    mob: { x: 44, y: -38, r: 12, name: 'Mudling Pit' },
  },
  ISLAND_R: 86, SEAL_R: 14, ARENA_R: 12, WATER_Z: 0.3, SUMMIT_H: 13.0,
  PATHS: [
    [[0, 70], [0, 52], [-6, 38], [-22, 26], [-40, 18]],
    [[-6, 38], [10, 34], [30, 26], [40, 22]],
    [[-22, 26], [-30, 6], [-34, -16], [-36, -34]],
    [[30, 26], [40, 6], [44, -12], [44, -28]],
    [[-6, 38], [-2, 26], [0, 14]],
  ],
  RELICS: [
    ['bolt', 'relic_gear', 'Sun Gear'], ['ring', 'relic_feather', 'Gust Feather'],
    ['echo', 'relic_bell', 'Echo Bell'], ['mob', 'relic_crown', 'Mud Crown'], ['boss', 'relic_heart', 'Kiln Heart'],
  ],
  RELIC_COLORS: {
    bolt: [1.0, 0.78, 0.25], ring: [0.35, 0.85, 0.85], echo: [0.62, 0.42, 0.95], mob: [0.95, 0.6, 0.2], boss: [1.0, 0.35, 0.25],
  },
  PLAYER: {
    height: 1.9, radius: 0.45, walk: 4.4, run: 7.8, accel: 44, air_accel: 16, turn: 17,
    gravity: 26, jump_v: 9.6, coyote: 0.12, buffer: 0.14,
    roll_speed: 11.5, roll_time: 0.62, roll_iframes: [0.05, 0.45], roll_cost: 24,
    stamina: 100, stamina_regen: 34, sprint_cost: 16, max_hp: 12, inv_time: 1.0,
    slash_dmg: 2, spin_dmg: 3, bolt_dmg: 2, shoot_cd: 0.42,
  },
  MUDLING: { hp: 2.25, big_hp: 6, speed: 2.5, lunge: 9, sight: 16, dmg: 1, big_dmg: 2, height: 1.0 },
  GOLEM: { hp: 82.5, height: 7.2, core_time: 2.8, core_mult: 3 },
  DAY_LENGTH: 420, START_TIME: 0.30,
  CHAR_FPS: 24, ENV_FPS: 18,
  ENEMY_DMG: 0.75,   // enemies hit 25% softer
};

export const TAU = Math.PI * 2;
export const RAD = Math.PI / 180;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export function ss(a, b, x) {
  if (a === b) return x < a ? 0 : 1;
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
export const damp = (cur, target, rate, dt) => target + (cur - target) * Math.exp(-rate * dt);
export const wrapDeg = (a) => ((((a + 180) % 360) + 360) % 360) - 180;
export const approachAngle = (cur, target, rate, dt) => cur + wrapDeg(target - cur) * (1 - Math.exp(-rate * dt));
// heading (deg) for a +Y-forward node to face (dx, dy); forward(h) = (-sin h, cos h)
export const headingOf = (dx, dy) => Math.atan2(-dx, dy) / RAD;
export const dirOf = (h) => [-Math.sin(h * RAD), Math.cos(h * RAD)];
export const rand = (a, b) => a + Math.random() * (b - a);
export const lerpCol = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

// small 3-vector used by gameplay (z up)
export class V3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
  clone() { return new V3(this.x, this.y, this.z); }
  add(v) { return new V3(this.x + v.x, this.y + v.y, this.z + v.z); }
  sub(v) { return new V3(this.x - v.x, this.y - v.y, this.z - v.z); }
  mul(k) { return new V3(this.x * k, this.y * k, this.z * k); }
  dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; }
  len() { return Math.hypot(this.x, this.y, this.z); }
  len2d() { return Math.hypot(this.x, this.y); }
  norm() { const l = this.len(); return l > 1e-9 ? this.mul(1 / l) : new V3(); }
  flat() { return new V3(this.x, this.y, 0); }
}

// ---------------------------------------------------------------- stop-motion clock
// characters step at 12 fps, environment at 18 fps (2:3); logic, camera and input run every frame
export const CLOCK = {
  enabled: true, t: 0, charTick: true, envTick: true, envTime: 0, envDt: 0, charDt: 0, _envAcc: 0, _charAcc: 0,
  begin(dt) {
    const prev = this.t;
    this.t += dt; this._envAcc += dt; this._charAcc += dt;
    if (!this.enabled) {
      this.charTick = this.envTick = true; this.envTime = this.t;
      this.envDt = this._envAcc; this.charDt = this._charAcc; this._envAcc = this._charAcc = 0;
      return;
    }
    this.charTick = Math.floor(this.t * C.CHAR_FPS) !== Math.floor(prev * C.CHAR_FPS);
    this.envTick = Math.floor(this.t * C.ENV_FPS) !== Math.floor(prev * C.ENV_FPS);
    this.envTime = Math.floor(this.t * C.ENV_FPS) / C.ENV_FPS;
    this.envDt = this.charDt = 0;
    if (this.envTick) { this.envDt = this._envAcc; this._envAcc = 0; }
    if (this.charTick) { this.charDt = this._charAcc; this._charAcc = 0; }
  },
};

// ---------------------------------------------------------------- terrain grid
export const TER = { n: 0, x0: -112, dx: 0.5, H: null };
export function setGrid(grid, H) { TER.n = grid.n; TER.x0 = grid.x0; TER.dx = grid.dx; TER.H = H; }
export function height(x, y) {
  const n = TER.n, inv = 1 / TER.dx;
  const fx = (x - TER.x0) * inv, fy = (y - TER.x0) * inv;
  if (fx < 0 || fy < 0 || fx >= n - 1 || fy >= n - 1) return -3.0;
  const i = fy | 0, j = fx | 0, tx = fx - j, ty = fy - i, H = TER.H;
  const r0 = i * n, r1 = r0 + n;
  const a = H[r0 + j] + (H[r0 + j + 1] - H[r0 + j]) * tx;
  const b = H[r1 + j] + (H[r1 + j + 1] - H[r1 + j]) * tx;
  return a + (b - a) * ty;
}

// distance to the nearest trail (for the bot / spawn checks)
export function pathDist(x, y) {
  let best = 1e9;
  for (const p of C.PATHS) for (let i = 0; i < p.length - 1; i++) {
    const [ax, ay] = p[i], [bx, by] = p[i + 1];
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
    const t = clamp(((x - ax) * dx + (y - ay) * dy) / L2, 0, 1);
    best = Math.min(best, Math.hypot(x - ax - dx * t, y - ay - dy * t));
  }
  return best;
}

// ---------------------------------------------------------------- colliders (static circles, spatial hash)
export class Colliders {
  constructor() { this.grid = new Map(); this.dynamic = []; this.CELL = 8; }
  key(i, j) { return i * 10007 + j; }
  add(x, y, r, tag = null) {
    const c = [x, y, r, tag, true], S = this.CELL;
    for (let i = Math.floor((x - r) / S); i <= Math.floor((x + r) / S); i++)
      for (let j = Math.floor((y - r) / S); j <= Math.floor((y + r) / S); j++) {
        const k = this.key(i, j);
        if (!this.grid.has(k)) this.grid.set(k, []);
        this.grid.get(k).push(c);
      }
    return c;
  }
  near(x, y) {
    const out = this.grid.get(this.key(Math.floor(x / this.CELL), Math.floor(y / this.CELL))) || [];
    return out.filter((c) => c[4]).concat(this.dynamic.filter((c) => c[4]));
  }
  push(x, y, rad) {
    let hit = false;
    for (let it = 0; it < 2; it++) for (const c of this.near(x, y)) {
      let dx = x - c[0], dy = y - c[1], d = Math.hypot(dx, dy);
      const m = c[2] + rad;
      if (d < m) {
        if (d < 1e-4) { dx = 1; dy = 0; d = 1; }
        x = c[0] + dx / d * m; y = c[1] + dy / d * m; hit = true;
      }
    }
    return [x, y, hit];
  }
}
