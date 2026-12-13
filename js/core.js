// Shared tuning, math helpers, the stop-motion clock, terrain height lookups and colliders.
// Gameplay runs in the native build's coordinates: x, y on the ground, z up.

export const C = {
  TITLE: 'Clay Isle',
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
    stamina: 200, stamina_regen: 60, sprint_cost: 16, sprint: 15.6, exhaust_k: 0.35, max_hp: 12, inv_time: 1.0,
    slash_dmg: 2, spin_dmg: 3, bolt_dmg: 2, shoot_cd: 0.42,
  },
  MUDLING: { hp: 2.25, big_hp: 6, speed: 2.5, lunge: 9, sight: 16, dmg: 1, big_dmg: 2, height: 1.0 },
  GOLEM: { hp: 82.5, height: 7.2, core_time: 2.8, core_mult: 3 },
  DAY_LENGTH: 420, START_TIME: 0.37,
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
// height of the sea's swell above WATER_Z at (x, y): the same sum the water shader draws
export function waveZ(x, y, t = CLOCK.envTime) {
  const r = Math.hypot(x, y), calm = 1 - 0.85 * (1 - ssm(70, 76, r)), open = ssm(84, 190, r);
  const p1 = (x * 0.94 + y * 0.34) * 0.16 + t * 1.05, p2 = (-x * 0.42 + y * 0.91) * 0.23 - t * 1.25, p3 = (x * 0.6 - y * 0.8) * 0.41 + t * 1.9;
  return (Math.sin(p1) * (0.12 + 0.30 * open) + Math.sin(p2) * (0.08 + 0.16 * open) + Math.sin(p3) * (0.035 + 0.05 * open)) * calm;
}
function ssm(a, b, x) { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }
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

// ---------------------------------------------------------------- procedural noise (deterministic)
export function hash2(x, y, s = 0) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export function vnoise(x, y, s = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash2(xi, yi, s), b = hash2(xi + 1, yi, s), c = hash2(xi, yi + 1, s), d = hash2(xi + 1, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export function fbm(x, y, oct = 4, s = 0) {
  let a = 0.5, t = 0, f = 1, n = 0;
  for (let i = 0; i < oct; i++) { t += a * vnoise(x * f, y * f, s + i * 17); n += a; f *= 2.03; a *= 0.5; }
  return t / n;
}
// seeded generator for level builds
export function rng(seed) { let s = (seed >>> 0) || 1; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }

// ---------------------------------------------------------------- the open sea and the land beyond the old coast
// The island grew: land lobes reach out west, south and east (the northern wreck beach stays open sea),
// and past them the seabed falls away, 10% darker every hundred yards, until it has no bottom at all.
export const SEA = { YARD100: 91.44, DARK_R0: 165, LAND_MAX: 175 };
SEA.BOTTOMLESS_R = SEA.DARK_R0 + SEA.YARD100 * 10;
export function lobeR(x, y) {
  const r = Math.hypot(x, y) || 1, cx = x / r, cy = y / r;
  const open = ss(0.25, 0.65, 1 - cy);                    // 0 facing north (+y), 1 elsewhere
  const n = vnoise(cx * 2.1 + 7.3, cy * 2.1 + 3.1, 5);
  return 86 + open * (14 + 72 * ss(0.32, 0.78, n));
}
export function extLand(x, y) {
  const r = Math.hypot(x, y);
  if (r < 64) return -1e9;
  const R = lobeR(x, y);
  if (r > R + 14) return -1e9;
  const shore = ss(R + 12, R - 10, r) * ss(64, 90, r);
  const hills = ss(0.36, 0.72, fbm(x * 0.017, y * 0.017, 4, 11)) * ss(R - 6, R - 34, r);
  const knoll = ss(0.6, 0.9, vnoise(x * 0.06, y * 0.06, 13)) * ss(R - 4, R - 18, r);
  return -2.8 + shore * (4.1 + 8.0 * hills + 2.2 * knoll);
}
export function darkness(x, y) {
  const s = Math.hypot(x, y) - SEA.DARK_R0;
  if (s <= 0) return 0;
  return clamp(Math.floor(s / SEA.YARD100) / 10, 0, 1);
}
export function seabed(x, y) {
  const r = Math.hypot(x, y), s = Math.max(0, r - 92);
  const rb = SEA.BOTTOMLESS_R;
  if (r > rb + 40) return -1e6;
  let z = -3 - 9 * ss(0, 150, s) - s * 0.07 + (fbm(x * 0.03, y * 0.03, 3, 21) - 0.5) * 5 * ss(0, 40, s);
  z -= 0.6 * Math.max(0, fbm(x * 0.11, y * 0.11, 2, 29) - 0.55) * 20 * ss(10, 60, s);   // ridges and boulders
  const cv = 1 - Math.abs(2 * vnoise(x * 0.011, y * 0.011, 41) - 1);
  z -= 11 * ss(0.78, 0.97, cv) ** 2 * ss(30, 90, s);                                          // winding trenches
  z += 7 * ss(0.62, 0.9, vnoise(x * 0.02 + 3, y * 0.02, 43)) ** 3 * ss(20, 70, s);           // seamounts
  z += 0.22 * Math.sin(x * 0.42 + y * 0.18 + 3 * vnoise(x * 0.05, y * 0.05, 45)) * ss(5, 30, s) * (1 - ss(0.6, 0.8, cv));   // sand ripples
  if (r > rb - 60) z -= 500 * ss(rb - 60, rb + 40, r) ** 2;                               // the edge of the shelf
  return z;
}
export function procHeight(x, y) { const e = extLand(x, y), b = seabed(x, y); return e > b ? e : b; }

// ---------------------------------------------------------------- terrain grid
export const TER = { n: 0, x0: -112, dx: 0.5, H: null };
export function setGrid(grid, H) { TER.n = grid.n; TER.x0 = grid.x0; TER.dx = grid.dx; TER.H = H; }
// blend the authored island into the procedural land and sea (rows near the grid edge match the outside exactly)
export function mergeGrid() {
  const n = TER.n, H = TER.H, x0 = TER.x0, dx = TER.dx, ext = -x0, changed = new Uint8Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const k = i * n + j, x = x0 + j * dx, y = x0 + i * dx, r = Math.hypot(x, y);
    let h = H[k];
    if (r > 90) h = lerp(h, Math.min(h, seabed(x, y)), ss(90, 104, r));
    const e = extLand(x, y);
    if (e > h) h = e;
    const edge = Math.max(Math.abs(x), Math.abs(y));
    if (edge > ext - 8) h = lerp(h, procHeight(x, y), ss(ext - 8, ext - 0.5, edge));
    if (Math.abs(h - H[k]) > 0.04) changed[k] = 1;
    H[k] = h;
  }
  return changed;
}
export function height(x, y) {
  const n = TER.n, inv = 1 / TER.dx;
  const fx = (x - TER.x0) * inv, fy = (y - TER.x0) * inv;
  if (fx < 0 || fy < 0 || fx >= n - 1 || fy >= n - 1) return procHeight(x, y);
  const i = fy | 0, j = fx | 0, tx = fx - j, ty = fy - i, H = TER.H;
  const r0 = i * n, r1 = r0 + n;
  const a = H[r0 + j] + (H[r0 + j + 1] - H[r0 + j]) * tx;
  const b = H[r1 + j] + (H[r1 + j + 1] - H[r1 + j]) * tx;
  return a + (b - a) * ty;
}

// pocket regions (cave mazes, dig chasms) replace the island's ground while the player is inside one
export const GROUND = { region: null, col: null };
// the island's ground: terrain, or the top of a rock or boulder you stand on
export function groundAt(x, y, z = 1e9) {
  const R = GROUND.region; if (R) return R.ground(x, y, z);
  const h = height(x, y); if (!GROUND.col) return h;
  const t = GROUND.col.standTop(x, y, z); return t > h ? t : h;
}
export function waterAt(x, y) { const R = GROUND.region; return R ? R.waterZ(x, y) : C.WATER_Z; }
export function ceilAt(x, y, z) { const R = GROUND.region; return R ? R.ceil(x, y, z) : 1e9; }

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

// ---------------------------------------------------------------- colliders (circles with a height profile, spatial hash)
// entry: [x, y, r, tag, active, top, shape, base]
//   top: height of the collider above its base; base: the ground under its centre
//   shape 0: a wall you can only get past by being above its top; 1: flat-topped, you can stand on it;
//   2: a dome (rock piles, boulders): the surface falls off toward the rim, and you can stand on it
const TOPS = { tree: 8, rock: 2.0, cliff: 10, palisade: 2.4, seal: 5.4, ship: 4.5, totem: 4.6, pedestal: 1.2, bush: 1.3, shrine: 4.5, chest: 1.0 };
export class Colliders {
  constructor() { this.grid = new Map(); this.dynamic = []; this.CELL = 8; this._out = []; }
  key(i, j) { return i * 100003 + j; }
  add(x, y, r, tag = null, top = null, shape = 0, base = null) {
    const c = [x, y, r, tag, true, top ?? TOPS[tag] ?? 3, shape, base ?? height(x, y)], S = this.CELL;
    for (let i = Math.floor((x - r) / S); i <= Math.floor((x + r) / S); i++)
      for (let j = Math.floor((y - r) / S); j <= Math.floor((y + r) / S); j++) {
        const k = this.key(i, j);
        if (!this.grid.has(k)) this.grid.set(k, []);
        this.grid.get(k).push(c);
      }
    return c;
  }
  remove(c) {
    c[4] = false;
    const S = this.CELL;
    for (let i = Math.floor((c[0] - c[2]) / S); i <= Math.floor((c[0] + c[2]) / S); i++)
      for (let j = Math.floor((c[1] - c[2]) / S); j <= Math.floor((c[1] + c[2]) / S); j++) {
        const a = this.grid.get(this.key(i, j)); if (!a) continue;
        const n = a.indexOf(c); if (n >= 0) a.splice(n, 1);
        if (!a.length) this.grid.delete(this.key(i, j));
      }
  }
  // every active collider within `pad` of (x, y): the 3x3 neighbourhood, so edges of cells never miss
  near(x, y, pad = 1.5) {
    const out = this._out; out.length = 0;
    const S = this.CELL, i0 = Math.floor((x - pad) / S), i1 = Math.floor((x + pad) / S), j0 = Math.floor((y - pad) / S), j1 = Math.floor((y + pad) / S);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const a = this.grid.get(this.key(i, j));
      if (a) for (const c of a) if (c[4] && out.indexOf(c) < 0) out.push(c);
    }
    for (const c of this.dynamic) if (c[4]) out.push(c);
    return out.slice();
  }
  // the collider's top surface at distance d from its centre (-inf off its footprint)
  static surface(c, d) {
    if (d >= c[2]) return -1e9;
    if (c[6] === 2) { const u = d / c[2]; return c[7] + c[5] * Math.sqrt(1 - u * u); }
    return c[7] + c[5];
  }
  static topZ(c) { return c[7] + c[5]; }
  // the highest standable surface under (x, y) that a body with feet at z can step or land on
  standTop(x, y, z = 1e9, rad = 0) {
    let best = -1e9;
    for (const c of this.near(x, y, rad + 0.5)) {
      if (!c[6]) continue;
      const s = Colliders.surface(c, Math.max(0, Math.hypot(x - c[0], y - c[1]) - rad * 0.5));
      if (s > best && s <= z + 0.65) best = s;
    }
    return best;
  }
  // push a body of radius rad out of every collider it is inside; feet at z (null = always on the ground)
  push(x, y, rad, z = null) {
    let hit = false;
    for (let it = 0; it < 3; it++) {
      let moved = false;
      for (const c of this.near(x, y, rad + 0.5)) {
        let dx = x - c[0], dy = y - c[1], d = Math.hypot(dx, dy);
        const m = c[2] + rad;
        if (d >= m) continue;
        if (z != null) {
          if (z >= Colliders.topZ(c) - 0.05) continue;                                  // above it
          if (c[6]) {
            const dd = Math.max(0, d - rad * 0.6), sf = Colliders.surface(c, dd);
            if (z >= sf - 0.05) continue;                                                       // standing on it
            if (z >= sf - 0.3) {                                                                // a small step up: only where the dome is gentle
              if (c[6] !== 2) continue;
              const u = dd / c[2]; if (c[5] * u / (c[2] * Math.sqrt(Math.max(1e-4, 1 - u * u))) < 1.0) continue;
            }
          }
        }
        if (d < 1e-4) { dx = 1; dy = 0; d = 1; }
        x = c[0] + dx / d * m; y = c[1] + dy / d * m; hit = moved = true;
      }
      if (!moved) break;
    }
    return [x, y, hit];
  }
  // is the point inside a collider's volume
  inside(x, y, z, pad = 0) {
    for (const c of this.near(x, y, pad + 0.2)) {
      const d = Math.hypot(x - c[0], y - c[1]);
      if (d < c[2] + pad && z < (c[6] ? Colliders.surface(c, Math.max(0, d - pad)) : Colliders.topZ(c)) && z > c[7] - 2) return true;
    }
    return false;
  }
  // first collider a segment passes through (2D, below each collider's top); returns the fraction along it
  segment(ax, ay, az, bx, by, bz, rad) {
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
    if (L2 < 1e-6) return 1;
    let best = 1;
    const mx = (ax + bx) / 2, my = (ay + by) / 2;
    for (const c of this.near(mx, my, Math.sqrt(L2) / 2 + 2)) {
      const fx = ax - c[0], fy = ay - c[1], R = c[2] + rad;
      const b = fx * dx + fy * dy, cc = fx * fx + fy * fy - R * R;
      if (cc < 0) continue;                       // starting inside: ignore
      const disc = b * b - L2 * cc;
      if (disc < 0) continue;
      const t = (-b - Math.sqrt(disc)) / L2;
      if (t < 0 || t >= best) continue;
      const z = az + (bz - az) * t;
      if (z > Colliders.topZ(c) || z < c[7] - 3) continue;
      best = t;
    }
    return best;
  }
}
