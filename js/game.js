// Clay Isle (web) - boot, main loop, modes, relic flow, camera rig and shared queries.
import * as THREE from 'three';
import { C, CLOCK, clamp, damp, lerp, wrapDeg, height, setGrid, rand, mergeGrid, GROUND, groundAt, waterAt, ceilAt, darkness, SEA, hash2, TAU, TER } from './core.js';
import { Ocean } from './ocean.js';
import { Items } from './items.js';
import { Survival } from './survival.js';
import { Sidekick } from './sidekick.js';
import { Menu } from './menu.js';
import { Maze, Chasm } from './regions.js';
import { Foe } from './foes.js';
import { patchChunks, setWeaveTexture, Post, Atmosphere } from './look.js';
import { Assets, fetchB64 } from './assets.js';
import { World } from './world.js';
import { FX, clayMaterial } from './fx.js';
import { Player, Mudling, Golem, Combat } from './entities.js';
import { Relic, BoltTrial, GustTrial, EchoTrial, MobPit, Summit, Extraction } from './trials.js';
import { Controls, Audio, HUD, Input } from './ui.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const RAD = Math.PI / 180;

// ================================================================ camera
class CameraRig {
  constructor(game) {
    this.g = game; this.cam = game.camera;
    this.yaw = 180; this.pitch = -10; this.dist = 3.9;
    this.pos = V(0, 0, 20); this.look = V(); this.fov = 56;
    this.trauma = 0; this.cine = null; this.aimK = 0; this.lockK = 0; this.t = 0;
  }
  shake(a) { this.trauma = Math.min(1, this.trauma + a); }
  forward() { const r = this.yaw * RAD; return V(-Math.sin(r), Math.cos(r), 0); }
  right() { const r = this.yaw * RAD; return V(Math.cos(r), Math.sin(r), 0); }
  aimDir() { const d = this.cam.getWorldDirection(V()); return V(d.x, -d.z, d.y); }
  camPos() { return V(this.cam.position.x, -this.cam.position.z, this.cam.position.y); }
  _lerp(a, b, rate, dt) { return a.clone().lerp(b, 1 - Math.exp(-rate * dt)); }
  update(dt, inp) {
    this.t += dt;
    const g = this.g, p = g.player;
    if (this.cine) {
      const c = this.cine, rate = c.rate ?? 3;
      this.pos = this._lerp(this.pos, c.pos, rate, dt);
      this.look = this._lerp(this.look, c.look, rate * 1.4, dt);
      this.fov = damp(this.fov, c.fov ?? 55, 3, dt);
      this._apply(dt); return;
    }
    const aiming = p.aiming, sens = aiming ? 0.55 : 1, swim = p.state === 'swim' || p.state === 'climb';
    this.yaw -= inp.look_dx * sens;
    this.pitch = clamp(this.pitch - inp.look_dy * sens * (this.g.invertY ? -1 : 1), swim ? -75 : -62, swim ? 70 : 38);
    this.aimK = damp(this.aimK, aiming ? 1 : 0, 10, dt);
    const tgt = p.lockTarget;
    this.lockK = damp(this.lockK, tgt ? 1 : 0, 6, dt);
    if (tgt && !aiming) {
      const d = tgt.lockPoint().sub(p.pos), want = Math.atan2(-d.x, d.y) / RAD;
      this.yaw += wrapDeg(want - this.yaw) * (1 - Math.exp(-dt * 5));
      this.pitch = damp(this.pitch, d.length() > 6 ? -12 : -18, 3, dt);
    }
    // touch/gamepad: when the camera isn't being steered, swing it slowly behind the direction of travel
    const ctl = g.controls;
    if (!tgt && !aiming && ctl && (g.touch || ctl.padPrev && Object.keys(ctl.padPrev).length) && ctl.lookIdle > 0.8 && p.state === 'move') {
      const sp = Math.hypot(p.vel.x, p.vel.y);
      if (sp > 1.5) {
        const want = Math.atan2(-p.vel.x, p.vel.y) / RAD, diff = wrapDeg(want - this.yaw);
        if (Math.abs(diff) < 135) this.yaw += diff * (1 - Math.exp(-dt * 0.9 * Math.min(1, sp / 6)));
      }
    }
    const boss = g.boss && g.boss.active;
    let dist = lerp(3.9, 2.2, this.aimK);
    if (boss) dist = lerp(dist, 6.8, 1 - this.aimK);
    else if (tgt) dist += 0.9 * this.lockK;
    dist += p.sprintK * 0.5;
    this.dist = damp(this.dist, dist, 4, dt);
    const pivot = V(p.pos.x, p.pos.y, p.pos.z + lerp(1.62, 1.68, this.aimK)).addScaledVector(this.right(), lerp(0.42, 0.62, this.aimK));
    const pr = this.pitch * RAD, yr = this.yaw * RAD;
    const back = V(Math.sin(yr) * Math.cos(pr), -Math.cos(yr) * Math.cos(pr), -Math.sin(pr));
    let want = pivot.clone().addScaledVector(back, this.dist);
    // keep the camera out of the ground, cliffs, trees, rock and cave walls: pull it in along the boom
    const R = g.region;
    for (const k of [1, 0.75, 0.5]) {
      const q = pivot.clone().addScaledVector(back, this.dist * k), gh = g.ground(q.x, q.y, pivot.z);
      if (q.z < gh + 0.45) want.z += (gh + 0.45 - q.z) * k;
    }
    let f = 1;
    if (R) {
      for (let s = 0.3; s <= this.dist; s += 0.3) { const q = pivot.clone().addScaledVector(back, s); if (R.solid(q.x, q.y, q.z)) { f = Math.max(0, (s - 0.35) / this.dist); break; } }
    } else f = g.world.col.segment(pivot.x, pivot.y, pivot.z, want.x, want.y, want.z, 0.3, height);
    if (f < 1) { const ff = Math.max(0.12, f - 0.04); want = pivot.clone().lerp(want, ff); this.pos.lerp(want, 0.5); }
    if (R) { const cz = R.ceil(want.x, want.y, pivot.z) - 0.35; if (want.z > cz) want.z = cz; }
    let look = pivot.clone();
    if (tgt && !(this.aimK > 0.5)) look = pivot.clone().add(tgt.lockPoint().sub(pivot).multiplyScalar(0.35 * this.lockK));
    if (aiming) look = pivot.clone().add(V(-Math.sin(yr) * Math.cos(pr), Math.cos(yr) * Math.cos(pr), Math.sin(pr)).multiplyScalar(30));
    this.pos = this._lerp(this.pos, want, aiming ? 14 : 9, dt);
    this.look = this._lerp(this.look, look, 16, dt);
    this.fov = damp(this.fov, lerp(56, 42, this.aimK) + p.sprintK * 5, 6, dt);
    this._apply(dt);
  }
  _apply(dt) {
    const c = this.cam;
    c.position.set(this.pos.x, this.pos.z, -this.pos.y);
    c.lookAt(this.look.x, this.look.z, -this.look.y);
    if (this.trauma > 0) {
      const s = this.trauma ** 2, t = this.t * 37;
      c.rotateY(s * 2.4 * Math.sin(t * 1.3) * RAD); c.rotateX(s * 2.0 * Math.sin(t * 1.7 + 1) * RAD); c.rotateZ(s * 2.5 * Math.sin(t * 2.1 + 2) * RAD);
      c.translateX(Math.sin(t * 2.3) * s * 0.12); c.translateY(Math.sin(t * 1.9) * s * 0.1);
      this.trauma = Math.max(0, this.trauma - dt * 1.4);
    }
    // keep the shot's framing inside a letterboxed (16:9) window on tall screens
    const lb = this.g.post?.u.letterbox.value || 0;
    const f = lb > 0 ? 2 * Math.atan(Math.tan(this.fov * RAD / 2) / Math.max(0.2, 1 - 2 * lb)) / RAD : this.fov;
    if (Math.abs(c.fov - f) > 0.01) { c.fov = f; c.updateProjectionMatrix(); }
  }
}

// ================================================================ game
export class Game {
  constructor(opts = {}) {
    this.opts = opts;
    this.touch = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 1;
    this.lowGfx = !!opts.low;
    document.body.classList.toggle('touch', this.touch);
  }

  async boot(progress) {
    patchChunks();
    const canvas = document.getElementById('c');
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.NoToneMapping;
    this.maxPR = Math.min(window.devicePixelRatio || 1, this.touch ? 1.5 : 1.25);
    this.pr = Math.min(this.maxPR, this.touch ? 1.25 : 1.0);
    this.scene = new THREE.Scene();
    this.W = new THREE.Group(); this.W.rotation.x = -Math.PI / 2; this.scene.add(this.W); this.scene.updateMatrixWorld(true);
    this.camera = new THREE.PerspectiveCamera(56, innerWidth / innerHeight, 0.15, 1200);
    this.scene.add(this.camera);
    this.post = new Post(r);
    // data
    progress(0.02, 'island');
    const tl = new THREE.TextureLoader();
    const loadTex = (u, srgb) => tl.loadAsync(u).then((t) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; });
    const loadImg = (u) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = u; });
    const [data, geo, hbuf, tcol, weave, alb, nrm, mm] = await Promise.all([
      fetch('data/world.json').then((x) => x.json()), fetchB64('data/geo.b64.txt'), fetchB64('data/height.b64.txt'),
      loadImg('data/terrain_col.png'), Promise.resolve(null), loadTex('data/clay_alb.png', true), loadTex('data/clay_nrm.png', false), loadImg('data/minimap.png'),
    ]);
    setGrid(data.grid, new Float32Array(hbuf));
    const changed = mergeGrid();
    setWeaveTexture(weave);
    const cv = document.createElement('canvas'); cv.width = tcol.width; cv.height = tcol.height;
    const cx = cv.getContext('2d'); cx.drawImage(tcol, 0, 0);
    const tcolPx = cx.getImageData(0, 0, cv.width, cv.height).data;
    progress(0.12, 'models');
    this.assets = new Assets(r, (k) => progress(0.12 + 0.68 * k, 'models'));
    const models = ['bush', 'cliff', 'crossbow', 'deer', 'deer_hit', 'deer_idle', 'deer_jump', 'deer_roll', 'deer_run', 'deer_shoot', 'deer_slash', 'deer_walk',
      'golem_rig', 'golem_slam', 'golem_swing', 'golem_walk', 'gust_ring', 'mudling', 'palisade', 'pedestal', 'plate', 'pod',
      'relic_bell', 'relic_crown', 'relic_feather', 'relic_gear', 'relic_heart', 'rocks', 'seal', 'shipwreck', 'sword', 'target', 'totem', 'tree_autumn', 'tree_round',
      'fish', 'eel', 'crab', 'bat', 'beetle', 'chest', 'shovel', 'm4', 'csword', 'rcrossbow', 'fungus', 'crystal', 'kelp', 'shrine', 'gem', 'stalag', 'vine', 'hat1', 'hat2',
      'deer_swim', 'deer_swim_idle', 'deer_climb', 'deer_jumpatk',
      ...['bush', 'rocks', 'tree_round', 'tree_autumn', 'cliff'].flatMap((n) => [n + '_mid', n + '_lo'])];
    this.audio = new Audio();
    await Promise.all([this.assets.loadAll(models), this.audio.preload()]);
    progress(0.85, 'building');
    await new Promise((res) => setTimeout(res, 0));
    // build
    this.mode = 'boot'; this.clock = 0; this.enemies = []; this.relics = []; this.relicItems = []; this.hitstopT = 0; this.playTime = 0; this.kills = 0;
    this.bossState = 'sealed'; this._vortexT = null; this._bossFail = false; this.held = new Map();
    this._spawnFocus = V(C.SITES.spawn.x, C.SITES.spawn.y, 3);
    this.player = null;
    this.atmo = new Atmosphere(this);
    if (this.opts.time != null) this.atmo.time = this.opts.time;
    this.coreLight = new THREE.PointLight(0xff8040, 0, 0, 2); this.W.add(this.coreLight);
    this.vortexLight = new THREE.PointLight(0xb090ff, 0, 0, 2); this.W.add(this.vortexLight);
    this.lamp = new THREE.PointLight(0xffe2b8, 0, 22, 2); this.W.add(this.lamp);
    this.wild = []; this._wildT = 2; this.digStack = []; this._caveCd = 0; this._xfer = null; this.camUnder = false;
    this.boulderMat = clayMaterial([0.55, 0.32, 0.2], 0.95);
    this.world = new World(this, data, { geo }, { terrainCol: tcolPx, clayAlb: alb, clayNrm: nrm }, changed);
    this.ocean = new Ocean(this, this.world.terrainMat, this.world.pal);
    this.fx = new FX(this);
    this.combat = new Combat(this);
    this.items = new Items(this);
    this.items.placeShrine();
    this.survival = new Survival(this);
    this.player = new Player(this);
    this.player.applyCosmetics();
    this.pip = new Sidekick(this);
    this.camrig = new CameraRig(this);
    this.controls = new Controls(this, canvas);
    this.trials = [new BoltTrial(this), new GustTrial(this), new EchoTrial(this), new MobPit(this)];
    this.trialByKey = Object.fromEntries(this.trials.map((t) => [t.key, t]));
    this.summit = new Summit(this);
    this.boss = new Golem(this);
    this.extraction = new Extraction(this);
    this._roamers();
    this.hud = new HUD(this, mm);
    this.menu = new Menu(this);
    this.player.weapons(false);
    this._resize(); addEventListener('resize', () => this._resize());
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.mode === 'play') this.pause(true); });
    // a tap on the backdrop starts or resumes; taps on the menu panel belong to its buttons
    document.getElementById('screen').addEventListener('click', (e) => { if (!e.target.closest('.panel')) this._screenTap(); });
    document.getElementById('screen').addEventListener('touchend', (e) => { if (e.target.closest('.panel')) return; e.preventDefault(); this._screenTap(); });
    progress(0.95, 'warming up');
    // compile shaders up front so the first seconds don't hitch
    this.ocean.update(0);
    this.atmo.update(0); this.camrig.cine = { pos: V(0, 80, 25), look: V(0, 8, 6), fov: 55, rate: 50 }; this.camrig.update(0.016, new Input()); this.camrig.cine = null;
    r.compile(this.scene, this.camera);
    this.post.render(this.scene, this.camera);
    progress(1, 'ready');
    this.title();
    this._last = performance.now(); this._ft = []; this.frames = 0;
    // a thrown frame must never stop the loop: report it on screen once and keep running
    const seen = new Set();
    r.setAnimationLoop(() => {
      try { this._loop(); } catch (e) {
        console.error(e); this._last = performance.now();
        const m = (e && e.message) || String(e);
        if (!seen.has(m)) { seen.add(m); let el = document.getElementById('errbox'); if (!el) { el = document.createElement('div'); el.id = 'errbox'; document.body.appendChild(el); } el.textContent = 'Error: ' + m + ((e && e.stack) ? ' @ ' + e.stack.split('\n').slice(1, 3).join(' ').replace(/https?:\/\/[^ )]*\/js\//g, '').trim() : ''); }
      }
    });
  }

  // Settings > Resolution: 'auto' trades render scale for a steady frame rate; a fixed height or 'native' pins it
  setRes(mode) {
    this.resMode = mode;
    if (this.renderer && this.post) this._resize();
  }
  _fixedPR() {
    const dpr = window.devicePixelRatio || 1, m = this.resMode;
    if (m === 'native') return Math.min(dpr, 2);
    return clamp(m / innerHeight, 0.35, Math.min(dpr, 2));
  }
  _resize() {
    const w = innerWidth, h = innerHeight;
    if (this.resMode && this.resMode !== 'auto') this.pr = this._fixedPR();
    else if (this.pr > this.maxPR) this.pr = this.maxPR;
    this.renderer.setPixelRatio(this.pr);
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = w + 'px'; this.renderer.domElement.style.height = h + 'px';
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.post.resize(Math.round(w * this.pr), Math.round(h * this.pr));
  }

  userGesture() {
    this.audio.unlock();
    if (this.mode === 'title') this.start();
  }
  _screenTap() {
    this.audio.unlock();
    if (this.mode === 'title') this.start();
    else if (this.mode === 'pause') this.pause(false);
  }

  // ================================================================ modes
  title() { this.mode = 'title'; this.menu.title(); }
  start() {
    this.menu.hide(); this.audio.ui?.('start');
    this.mode = 'play';
    const p = this.player, s = C.SITES.spawn;
    p.teleport(s.x, s.y - 2, 180);
    this.camrig.yaw = 180; this.camrig.pos = V(p.pos.x, p.pos.y + 8, p.pos.z + 4);
    this.audio.play('ok', 0.7);
    this.banner('Shipwreck Beach', '', 3.5);
    this.pip._introT = 1.2;
    if (this.touch) { const el = document.documentElement; (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el)?.catch?.(() => {}); }
  }
  pause(on) {
    if (on && this.mode === 'play') {
      this.mode = 'pause'; this.controls.capture(false); this.audio.pipStop?.(); this.audio.ui?.('open');
      this.menu.pause();
    } else if (!on && this.mode === 'pause') {
      this.mode = 'play'; this.menu.hide(); this.audio.ui?.('back');
      if (!this.touch) this.renderer.domElement.requestPointerLock?.();
    }
  }
  win() {
    this.mode = 'win'; this.controls.capture(false); this.audio.play('chime', 1);
    this.menu.win([['Time', this._fmt(this.playTime)], ['Falls', this.player.deaths], ['Foes felled', this.kills], ['Gems', this.items.s.gems]]);
  }
  _fmt(t) { return `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`; }

  // ================================================================ loop
  _loop() {
    const now = performance.now();
    let dt = (now - this._last) / 1000; this._last = now;
    this._adapt(dt);
    dt = clamp(dt, 0, 1 / 20);
    this.frames++;
    CLOCK.begin(dt);
    const inp = this.controls.poll(dt);
    if (this.mode === 'title') { if (inp.pressed.has('start') || inp.pressed.has('jump') || inp.pressed.has('interact')) this.start(); }
    else if ((this.mode === 'play' || this.mode === 'pause') && inp.pressed.has('pause')) { if (!(this.mode === 'pause' && this.menu.back())) this.pause(this.mode === 'play'); }
    else if (this.mode === 'pause' || this.mode === 'win') this.menu.pad(inp);
    else if (this.mode === 'play' && inp.pressed.has('tpout')) { if (this.region) this.teleportOut(); else if (!this.controls.keys.has('KeyT')) this.survival.openBag(); }
    else if (this.mode === 'play' && inp.pressed.has('bag')) this.survival.openBag();
    else if (this.mode === 'play' && inp.pressed.has('eat')) this.survival.quickEat();
    else if ((this.mode === 'play' || this.mode === 'cine') && (inp.pressed.has('pip') || (this.mode === 'play' && inp.pressed.has('up')))) this.pip.call();
    let gdt = dt;
    if (this.hitstopT > 0) { this.hitstopT -= dt; gdt = dt * 0.08; }
    if (this.mode === 'shop') { this.items.shopInput(inp); this.camrig.update(dt, new Input()); }
    else if (this.mode === 'bag') { if (this.survival._openF !== this.frames) this.survival.bagInput(inp); this.camrig.update(dt, new Input()); }
    if (this.mode === 'play' || this.mode === 'cine') {
      this.clock += gdt; this.playTime += dt;
      this._caveCd = Math.max(0, this._caveCd - dt);
      if (this.mode === 'play' && inp.pressed.has('interact')) this._interact();
      if (this.mode === 'play') { if (inp.pressed.has('next')) this.items.step(1); if (inp.pressed.has('prev')) this.items.step(-1); }
      this.player.update(gdt, inp);
      if (this.player.state !== 'aim') this.controls.resetAimIfIdle?.();
      if (this.region) this.region.update(gdt);
      else {
        this.enemies = this.enemies.filter((e) => e.update(gdt));
        this.boss.update(gdt);
        for (const t of this.trials) t.update(gdt);
        this.summit.update(gdt);
        this.relicItems = this.relicItems.filter((r) => r.update(gdt));
        this.extraction.update(gdt);
        if (this._vortexT != null) { this._vortexT -= gdt; if (this._vortexT <= 0) { this._vortexT = null; this.extraction.open(); } }
        this._bossFlow();
        this._wildUpdate(gdt);
      }
      this.items.update(gdt);
      this.survival.update(gdt);
      this.combat.update(gdt);
      this.camrig.update(dt, inp);
    } else if (this.mode === 'title') {
      this._titleCam(dt); this.summit.update(dt);
    } else if (this.mode === 'win') {
      this.extraction.update(dt); this.camrig.update(dt, inp);
    }
    this.world.update(gdt);
    this.ocean.update(gdt);
    this.fx.update(gdt);
    this._xferUpdate(dt);
    if (this.pip && this.mode !== 'pause') this.pip.update(dt);
    this.atmo.update(this.mode !== 'pause' ? dt : 0);
    this.audio.update(dt, this._music(), this.atmo.nightK); this.audio.setDream?.(this.survival.tripK);
    this.hud.update(dt);
    inp.clearEdges();
    this._holdEnd();
    this.post.render(this.scene, this.camera);
  }
  _adapt(dt) {
    // keep ~60 fps: trade render resolution for frame time
    this._ft.push(dt);
    if (this._ft.length < 90) return;
    const avg = this._ft.reduce((a, b) => a + b, 0) / this._ft.length; this._ft = [];
    if (this.resMode && this.resMode !== 'auto') {
      this.fps = 1 / avg;
      if (avg > 1 / 20 && this.mode === 'play') {   // the chosen resolution is too heavy for this device: fall back to Auto
        import('./menu.js').then(({ SETTINGS }) => { SETTINGS.res = 'auto'; try { localStorage.setItem('clayisle.settings.v2', JSON.stringify(SETTINGS)); } catch (e) { /* private mode */ } });
        this.resMode = 'auto'; this.pr = Math.min(this.maxPR, 1); this._resize();
        this.survival?.toast?.('Resolution set to Auto to keep things smooth', [1, 0.85, 0.25]);
      }
      return;
    }
    let pr = this.pr;
    if (avg > 1 / 50 && pr > 0.7) pr = Math.max(0.7, pr - 0.1);
    else if (avg < 1 / 58 && pr < this.maxPR) pr = Math.min(this.maxPR, pr + 0.05);
    if (pr !== this.pr) { this.pr = pr; this._resize(); }
    this.fps = 1 / avg;
  }
  hold(o) { this.held.set(o, null); }
  unhold(o) { this.held.delete(o); }
  _holdEnd() {
    for (const [o, snap] of this.held) {
      if (CLOCK.charTick || !snap || !CLOCK.enabled) this.held.set(o, [o.position.clone(), o.quaternion.clone(), o.scale.clone()]);
      else { o.position.copy(snap[0]); o.quaternion.copy(snap[1]); o.scale.copy(snap[2]); }
    }
  }
  _titleCam(dt) {
    const t = (this.clock += dt), a = t * 0.05 + 1.2;
    this.camrig.cine = { pos: V(Math.cos(a) * 46, 34 + Math.sin(a) * 46, 22), look: V(0, 8, 6), fov: 55, rate: 50 };
    this.camrig.update(dt, new Input()); this.camrig.cine = null;
  }
  _music() {
    if (this.mode === 'win') return 'win';
    if (this.bossState === 'fight' && this.boss.active) return 'boss';
    return this.atmo.isNight ? 'night' : 'day';
  }
  focusPoint() { return this.player ? this.player.pos : this._spawnFocus; }
  camPanda() { const c = this.camera.position; return V(c.x, -c.z, c.y); }
  toIsland(w) { return this.W.worldToLocal(w); }
  project(p) {
    const v = V(p.x, p.z, -p.y).project(this.camera);
    if (v.z > 1) return null;
    return [(v.x * 0.5 + 0.5) * innerWidth, (0.5 - v.y * 0.5) * innerHeight];
  }

  // ================================================================ population
  _roamers() {
    let seed = 77;
    const rr = (a, b) => { seed = (seed * 16807) % 2147483647; return a + (b - a) * seed / 2147483647; };
    const spots = [[-14, 30], [18, 30], [-32, -4], [42, -2], [-6, 6], [-28, -24], [30, 12], [8, -22]];
    spots.forEach(([x, y], i) => {
      for (let k = 0; k < 2 + (i % 2); k++) {
        const ox = rr(-3, 3), oy = rr(-3, 3);
        if (height(x + ox, y + oy) < C.WATER_Z + 0.4) continue;
        this.spawnMudling(x + ox, y + oy, k === 0 && (i === 2 || i === 5), 'world');
      }
    });
  }
  spawnMudling(x, y, big = false, home = 'world') { const m = new Mudling(this, x, y, big, home, 14); this.enemies.push(m); return m; }

  // ================================================================ queries
  // puzzle trials where roaming mudlings neither chase nor wander: {x, y, r} or null
  calmZone(x, y, pad = 0) {
    const e = this.trialByKey.echo;
    const zones = [{ x: e.x, y: e.y + 1.5, r: 8.5 }];
    for (const k of ['bolt', 'ring']) { const t = this.trialByKey[k]; if (t.state === 'active') zones.push({ x: t.x, y: t.y, r: C.SITES[k].r }); }
    for (const z of zones) if (Math.hypot(x - z.x, y - z.y) < z.r + pad) return z;
    return null;
  }
  hittables() {
    if (this.region) return this.region.hittables();
    const out = this.enemies.filter((e) => e.alive);
    for (const f of this.wild) if (f.alive) out.push(f);
    const bt = this.trialByKey.bolt;
    if (bt.state === 'active') out.push(...bt.hittables());
    if (this.boss.active && this.boss.alive) out.push(this.boss);
    return out;
  }
  _pick(pos, fwd, maxd, maxAng, pref = 1) {
    const f = V(fwd.x, fwd.y, 0);
    if (f.length() < 1e-4) return null;
    f.normalize();
    let best = null, bs = 1e9;
    for (const t of this.hittables()) {
      const c = t.hitCenter(), d = V(c.x - pos.x, c.y - pos.y, 0), L = d.length();
      if (L > maxd + (t.hitRadius ?? 0.5) || Math.abs(c.z - pos.z) > 6 + t.hitRadius) continue;
      const ang = L < 1e-3 ? 0 : Math.acos(clamp(d.dot(f) / L, -1, 1)) / RAD;
      if (ang > maxAng) continue;
      const s = L + ang * 0.08 * pref;
      if (s < bs) { bs = s; best = t; }
    }
    return best;
  }
  bestLockTarget(pos, fwd) { return this._pick(pos, fwd, 20, 75, 1.5); }
  bestMeleeTarget(pos, d) { return this._pick(pos, d, 3.4, 80); }
  bestShotTarget(pos, fwd) { return this._pick(pos, fwd, 40, 28, 3); }
  raycastAim(cam, d, maxd = 60) {
    d = d.clone().normalize();
    let best = maxd;
    for (const t of this.hittables()) {
      const oc = t.hitCenter().sub(cam), u = oc.dot(d);
      if (u < 0 || u > best) continue;
      if (oc.clone().addScaledVector(d, -u).length() < t.hitRadius) best = u;
    }
    let s = 1;
    while (s < best) {
      const q = cam.clone().addScaledVector(d, s);
      if (q.z < groundAt(q.x, q.y, q.z + 0.3) || (this.region && this.region.solid(q.x, q.y, q.z))) { best = s; break; }
      if (!this.region && this.world.col.inside(q.x, q.y, q.z)) { best = s; break; }
      s += s < 20 ? 0.4 : 0.8;
    }
    return cam.clone().addScaledVector(d, best);
  }
  applyBarriers(x, y, rad) {
    const r = Math.hypot(x, y), lim = SEA.BOTTOMLESS_R + 1500;   // the sea has no wall; this only keeps floats sane
    if (r > lim) { x = x / r * lim; y = y / r * lim; }
    [x, y] = this.trialByKey.mob.barrier(x, y, rad);
    [x, y] = this.summit.barrier(x, y, rad);
    return [x, y];
  }
  applyEnemyBarriers(e, x, y) {
    const pit = this.trialByKey.mob;
    if (e.home === 'pit') {
      const dx = x - pit.x, dy = y - pit.y, d = Math.hypot(dx, dy), lim = pit.R - 0.8;
      if (d > lim) { x = pit.x + dx / d * lim; y = pit.y + dy / d * lim; }
    } else if (e.home === 'boss') {
      const r = Math.hypot(x, y), lim = C.SEAL_R - 1;
      if (r > lim) { x = x / r * lim; y = y / r * lim; }
    } else {
      const dx = x - pit.x, dy = y - pit.y, d = Math.hypot(dx, dy);
      if (d < pit.R + 1.2 && d > 1e-3) { x = pit.x + dx / d * (pit.R + 1.2); y = pit.y + dy / d * (pit.R + 1.2); }
      const r = Math.hypot(x, y);
      if (r < C.SEAL_R + 1.5 && r > 1e-3) { x = x / r * (C.SEAL_R + 1.5); y = y / r * (C.SEAL_R + 1.5); }
    }
    return [x, y];
  }


  // ================================================================ ground / water / regions
  get region() { return GROUND.region; }
  ground(x, y, z = 1e9) { return groundAt(x, y, z); }
  waterZ(x, y) { return waterAt(x, y); }
  ceil(x, y, z) { return ceilAt(x, y, z); }
  pushXY(x, y, z, rad) {
    if (this.region) return this.region.push(x, y, z, rad);
    [x, y] = this.world.col.push(x, y, rad, z);
    return this.applyBarriers(x, y, rad);
  }
  depthLabel() {
    const R = this.region, p = this.player.pos;
    if (R) return R.kind === 'maze' ? 'Sea cave' : `Chasm layer ${R.layer}, ${Math.round((R.TOP - p.z) + (R.layer - 1) * R.TOP)} m down`;
    const r = Math.hypot(p.x, p.y), yd = Math.max(0, (r - SEA.DARK_R0) / 0.9144), D = darkness(p.x, p.y);
    const dep = Math.max(0, this.waterZ(p.x, p.y) - p.z);
    return `${Math.round(r / 0.9144)} yd out${dep > 0.5 ? `, ${dep.toFixed(0)} m deep` : ''}${yd > 0 ? `, ${Math.round(D * 100)}% dark` : ''}`;
  }
  _transition(fn, dur = 0.35) { if (!this._xfer) this._xfer = { t: 0, fn, dur, done: false }; }
  _xferUpdate(dt) {
    const x = this._xfer; if (!x) return;
    x.t += dt;
    if (!x.done && x.t >= x.dur) { x.done = true; x.fn(); x.t0 = x.t; }
    const k = x.done ? 1 - clamp((x.t - x.t0) / 0.6, 0, 1) : clamp(x.t / x.dur, 0, 1);
    this.post.u.fade.value = k;
    if (x.done && k <= 0) { this._xfer = null; this.post.u.fade.value = 0; }
  }
  _setRegion(R) {
    const old = this.region;
    if (old) old.dispose();
    GROUND.region = R;
    this.items.clearPickups();
    for (const f of this.wild) f.remove();
    this.wild = [];
    for (const b of this.combat.bolts) b.m.removeFromParent();
    this.combat.bolts = [];
    this.survival?.onRegion(R);
    const p = this.player;
    p.lockTarget = null;
    if (R) { const s = R.spawn(); p.teleport(s.x, s.y, s.h, s.z); }
  }
  _snapCam() { const p = this.player; this.camrig.yaw = p.h; this.camrig.pos = p.pos.clone().add(V(0, 0, 2)).addScaledVector(p.forward(), -2); this.camrig.look = p.pos.clone(); }
  enterMaze(cave) {
    if (this._xfer || this._caveCd > 0 || this.region) return;
    this.audio.play('portal', 0.7, 1.4);
    this._transition(() => {
      this.caveFrom = cave;
      const easy = !this.items.has('shovel');   // the cave that gives you the shovel is always the gentlest one
      this.items.s.caves = (this.items.s.caves || 0) + 1; this.items.save();
      this._setRegion(new Maze(this, cave, { easy }));
      this.player._startSwim();
      this._snapCam();
      this.banner('Sea Cave', this.region?.easy ? 'Something glints at the end of the tunnel. Press T to teleport out.' : this.items.s.prizes < 4 ? 'Treasure in the deepest chamber. The ring leads out.' : 'Crystal in the dead ends. The ring leads out.', 3);
    });
  }
  leaveRegion() {
    const R = this.region;
    if (!R || this._xfer) return;
    this.audio.play('portal', 0.6, 1.1);
    this._transition(() => {
      const p = this.player;
      if (R.kind === 'maze') {
        const c = this.caveFrom || { x: 140, y: 140, z: -10 };
        this._setRegion(null);
        const a = Math.atan2(-c.y, -c.x);
        p.teleport(c.x + Math.cos(a) * 6, c.y + Math.sin(a) * 6, null, c.z + 3);
        if (p.state !== 'swim') p._startSwim();
        this._caveCd = 4;
        this.banner('', 'Open sea', 1.4, true);
        this._snapCam();
        return;
      } else {
        const top = this.digStack.pop() || { kind: 'island', x: C.SITES.spawn.x, y: C.SITES.spawn.y };
        if (top.kind === 'island') {
          this._setRegion(null);
          this._besideHole(top);
          this.banner('', 'Surface', 1.4, true);
        } else {
          const C2 = new Chasm(this, top.layer, top.seed);
          this._setRegion(C2);
          p.teleport(top.x, top.y, null, C2.ground(top.x, top.y, 1e9) + 0.05);
          this.banner(`Chasm layer ${top.layer}`, 'Vines lead up to the ledge.', 2.2, true);
        }
      }
      p._toMove?.();
      this._snapCam();
    });
  }
  // straight back to the surface from any cave or chasm layer
  teleportOut() {
    const R = this.region;
    if (!R || this._xfer || this.mode !== 'play') return;
    if (R.kind === 'maze') { this.leaveRegion(); return; }
    const top = this.digStack[0] || { kind: 'island', x: C.SITES.spawn.x, y: C.SITES.spawn.y };
    this.digStack = [];
    this.audio.play('portal', 0.7, 1.2);
    this._transition(() => {
      const p = this.player;
      this._setRegion(null);
      this._besideHole(top); p._toMove?.();
      this.banner('', 'Back on the surface', 1.6, true);
      this._snapCam();
    }, 0.4);
  }
  _besideHole(top) {
    let bx = top.x + 3.6, by = top.y;
    for (let a = 0; a < 16; a++) { const r = 3.4 + (a >> 3) * 1.6, x = top.x + Math.cos(a * 0.785) * r, y = top.y + Math.sin(a * 0.785) * r; if (height(x, y) > this.world.digBase(x, y) - 0.15 && height(x, y) > C.WATER_Z + 0.3) { bx = x; by = y; break; } }
    this.player.teleport(bx, by, null);
  }
  markerList() {
    const R = this.region, out = [];
    out.push(...this.survival.markers());
    if (R) { for (const c of R.chests) if (!c.opened) out.push({ pos: c.pos, kind: c.kind === 'weapon' ? '' : c.kind === 'pearl' ? 'pearl' : 'gem' }); return out; }
    const pp = this.player.pos;
    for (const s of this.ocean.sites.values()) { const c = s.chest; if (!c.opened && c.pos.distanceTo(pp) < 50) out.push({ pos: c.pos, kind: 'pearl' }); }
    return out;
  }
  digProgress() { const p = this.player; return p.digShowT > 0 ? p.digK : null; }
  // one shovel strike: the ground goes down where you dig; deep enough and it gives way
  digStrike(pt) {
    const why = this.canDig(pt);
    if (why !== true) { this.banner('', why, 1.4, true); this.audio.play('bad', 0.5); return false; }
    const R = this.region, p = this.player;
    let depth, need;
    if (R) { R.digAt(pt.x, pt.y, 1.8, 0.45); depth = R.digDepth(pt.x, pt.y); need = 3.0; }
    else { this.world.digAt(pt.x, pt.y, 1.9, 0.45); depth = this.world.digBase(pt.x, pt.y) - height(pt.x, pt.y); need = Math.min(3.4, this.world.digBase(pt.x, pt.y) - C.WATER_Z - 0.8); }
    p.digK = depth / need; p.digShowT = 2.5;
    if (depth >= need) { p.digShowT = 0; this.digDown(pt); return 'broke'; }
    return true;
  }
  canDig(pt) {
    const R = this.region;
    if (R) {
      if (R.kind !== 'chasm') return 'Nothing to dig here.';
      if (!R.onFloor()) return 'Dig from the chasm floor.';
      return R.canDigAt(pt.x, pt.y);
    }
    if (!['move', 'dig'].includes(this.player.state) || !this.player.onGround) return 'Stand on solid ground.';
    const ext = -TER.x0 - 4;
    if (Math.abs(pt.x) > ext || Math.abs(pt.y) > ext) return 'The ground is too hard out here.';
    if (this.world.digBase(pt.x, pt.y) - C.WATER_Z < 1.6) return 'Too close to the sea: the hole would flood.';
    if (this.world.col.near(pt.x, pt.y, 3).some((c) => Math.hypot(pt.x - c[0], pt.y - c[1]) < c[2] + 1.0)) return 'Too rocky. Try open ground.';
    if (Math.hypot(pt.x, pt.y) < C.SEAL_R + 3) return 'Too hard to dig.';
    const pit = this.trialByKey.mob;
    if (Math.hypot(pt.x - pit.x, pt.y - pit.y) < pit.R + 2) return 'Too hard to dig.';
    if (this.trials.some((t) => t.state === 'active') || this.bossState === 'fight') return 'Not now.';
    if (this.extraction.active()) return 'Extraction is inbound.';
    return true;
  }
  digDown(pt) {
    const R = this.region;
    this.audio.play('crumble', 1, 0.7); this.camrig.shake(0.4);
    this._transition(() => {
      let layer;
      if (!R) {
        this.digStack = [{ kind: 'island', x: pt.x, y: pt.y }];
        this.digSeed = (Math.floor(hash2(Math.round(pt.x), Math.round(pt.y), 5) * 1e6) + 1) >>> 0;
        layer = 1;
      } else {
        this.digStack.push({ kind: 'chasm', layer: R.layer, seed: R.seed, x: pt.x, y: pt.y });
        layer = R.layer + 1;
      }
      this._setRegion(new Chasm(this, layer, R ? R.seed : this.digSeed));
      this.player._toMove();
      this._snapCam();
      this.banner(`Chasm layer ${layer}`, `${this.region.flavor()} Press T to teleport out.`, 3.4);
    }, 0.45);
  }
  // wildlife: crabs on the beaches, beetles in the woods, bats by night, eels in the deep
  _wildUpdate(dt) {
    const p = this.player.pos;
    this.wild = this.wild.filter((f) => {
      if (f.alive && Math.hypot(f.pos.x - p.x, f.pos.y - p.y) > 120) { f.remove(); return false; }
      return f.update(dt);
    });
    if ((this._wildT -= dt) > 0) return;
    this._wildT = 1.2;
    const n = {}; for (const f of this.wild) if (f.alive) n[f.kind] = (n[f.kind] || 0) + 1;
    if (this.wild.length >= 10) return;
    const a = rand(0, TAU), d = rand(26, 48), x = p.x + Math.cos(a) * d, y = p.y + Math.sin(a) * d;
    if (Math.hypot(x, y) < C.SEAL_R + 8 || this.calmZone(x, y, 6)) return;
    const pit = this.trialByKey.mob;
    if (Math.hypot(x - pit.x, y - pit.y) < pit.R + 5) return;
    const gz = height(x, y), wz = C.WATER_Z, D = darkness(x, y), swim = this.player.state === 'swim';
    let kind = null, z = gz;
    if (wz - gz > 5 && swim && (n.eel || 0) < 2 + Math.round(4 * D)) { kind = 'eel'; z = gz + rand(1.2, Math.min(6, wz - gz - 1.5)); }
    else if (gz > wz + 0.1 && gz < wz + 1.8 && (n.crab || 0) < 4) kind = 'crab';
    else if (gz > wz + 2 && (this.world._isNewLand?.(x, y) || Math.random() < 0.3) && (n.beetle || 0) < 3) kind = 'beetle';
    else if (gz > wz + 0.5 && this.atmo.isNight && (n.bat || 0) < 3) { kind = 'bat'; z = gz + 3.2; }
    if (!kind) return;
    this.wild.push(new Foe(this, kind, x, y, z, 'world'));
  }

  // ================================================================ events
  // big title cards stay on screen; every line of explanation is spoken by Pip instead
  banner(t, s = '', dur = 2.5, small = false) {
    if (!this.pip || this.mode === 'title') { this.hud?.banner(t, s, dur, small); return; }
    if (s) this.pip.quip(s);
    if (t && !small) this.hud?.banner(t, '', dur, false);
    else if (!s) this.hud?.banner('', '', 0.1, true);
  }
  hitstop(t) { this.hitstopT = Math.max(this.hitstopT, t); }
  onMeleeConnect(pos, t) {
    const big = t.big || t === this.boss || this.player.state === 'spin';
    this.hitstop(big ? 0.09 : 0.06); this.camrig.shake(big ? 0.2 : 0.12);
  }
  onPlayerDown() {
    this.hud.hurt(1);
    this.banner('Down', 'Back to the last checkpoint', 2.2);
    for (const t of this.trials) t.onPlayerDown();
    if (this.bossState === 'fight' && this.boss.active) this._bossFail = true;
    this.controls.resetAim();
  }
  onPlayerRespawn() {
    if (this._bossFail) {
      this._bossFail = false;
      this.boss.reset();
      for (const e of this.enemies) if (e.home === 'boss' && e.alive) e.alive = false;
      this.summit.arena = false; this.bossState = 'open'; this.atmo.setMood('boss', 0);
      this.banner('Grumbleback rests', 'Return to the summit when ready.', 2.4);
    }
    const cp = this.player.checkpoint;
    for (const e of this.enemies) if (e.alive && e.home === 'world' && e.pos.distanceTo(cp) < 10) e.pos.copy(e.origin);
  }
  onEnemyKilled(e) { this.kills++; this.survival.onKill(e); if (this.player.lockTarget === e) this.player.lockTarget = null; }
  onPlayerHurt(n) { this.hud.hurt(0.6 + 0.2 * n); this.controls.resetAim(); }
  spawnRelic(key, x, y) { this.relicItems.push(new Relic(this, key, x, y)); }
  collectRelic(key, pos) {
    if (this.relics.includes(key)) return;
    this.relics.push(key);
    const name = C.RELICS.find((r) => r[0] === key)[2];
    this.hud.relicGet(key); this.audio.play('chime', 1); this.atmo.flash(0.35);
    const p = this.player;
    p.heal(C.PLAYER.max_hp);
    p.checkpoint = V(pos.x, pos.y + 2.5, height(pos.x, pos.y + 2.5));
    if (key !== 'boss') this.summit.light(key);
    const n = this.relics.length;
    if (key === 'boss') { this.banner(name, 'Five of five relics', 3); this.bossState = 'done'; this._vortexT = 2.5; }
    else if (n < 4) this.banner(name, `${n} of 5 relics. ${this._hintNext()}`, 3);
    else this.banner(name, '4 of 5 relics', 3);
    if (this.bossState === 'sealed' && this.summit.open) this.bossState = 'open';
  }
  onBossDefeated() {
    this.bossState = 'done'; this.atmo.setMood('boss', 0); this.summit.arena = false;
    for (const e of this.enemies) if (e.home === 'boss' && e.alive) e.die();
    this.spawnRelic('boss', 0, 0);
    this.banner('Grumbleback falls', 'Take the Kiln Heart', 3);
  }
  _bossFlow() {
    const p = this.player;
    if (this.bossState === 'open' && p.alive && this.summit.open && Math.hypot(p.pos.x, p.pos.y) < 11 && p.pos.z > C.SUMMIT_H - 2.5) {
      this.bossState = 'fight'; this.summit.arena = true;
      this.boss.reset(); this.boss.wake();
      this.atmo.setMood('boss', 1); this.camrig.shake(0.4);
      p.checkpoint = V(0, 22, height(0, 22));
      this.banner('Grumbleback', 'Strike the core when it glows', 3);
    }
  }
  _interact() {
    if (this.region) { this.region.interact(); return; }
    if (this.items.interact()) return;
    if (this.ocean?.interact()) return;
    for (const t of this.trials) if (t.interact()) return;
    this.extraction.interact();
  }
  currentPrompt() {
    if (this._xfer) return null;
    if (this.region) return this.region.prompt();
    const s0 = this.items.prompt() || this.ocean?.prompt(); if (s0) return s0;
    for (const t of this.trials) { const s = t.prompt(); if (s) return s; }
    return this.extraction.prompt();
  }
  activeTimer() { for (const t of this.trials) { const v = t.timer(); if (v != null) return v; } return null; }
  nextKey() {
    for (const k of ['bolt', 'ring', 'echo', 'mob']) if (!this.relics.includes(k)) return k;
    return this.relics.includes('boss') ? null : 'boss';
  }
  _hintNext() {
    const k = this.nextKey();
    if (!C.SITES[k]) return '';
    const s = C.SITES[k], p = this.player.pos;
    const a = ((Math.atan2(s.x - p.x, s.y - p.y) / RAD) % 360 + 360) % 360;
    const names = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
    return `Next: ${s.name}, to the ${names[Math.floor((a + 22.5) / 45) % 8]}.`;
  }
  objective() {
    if (this.region) return this.region.objective();
    const pp = this.player.pos, rr = Math.hypot(pp.x, pp.y);
    if (rr > 150) return `Open sea, ${this.depthLabel()}. Rings on the sea floor lead into caves`;
    const n = this.relics.length, ex = this.extraction.state;
    if (ex === 'opening' || ex === 'descending') return 'Hold the summit: extraction inbound';
    if (ex === 'landed') return 'Board the extraction pod';
    if (this.relics.includes('boss')) return 'Wait for extraction at the summit';
    if (this.bossState === 'fight') return 'Defeat Grumbleback';
    if (this.relicItems.some((r) => r.key === 'boss')) return 'Claim the Kiln Heart';
    if (this.summit.open) return `Climb to the summit (${n}/5 relics)`;
    const act = this.trials.find((t) => t.state === 'active');
    if (act) return act.title;
    if (this.relicItems.length) return 'Take the relic';
    return `Relics ${n}/5. Still out there: ${['bolt', 'ring', 'echo', 'mob'].filter((k) => !this.relics.includes(k)).map((k) => C.SITES[k].name).join(', ')}`;
  }

  // ================================================================ debug (F1)
  debugText() {
    const p = this.player;
    return `F1 DEBUG  fps ${Math.round(this.fps || 0)}  res ${this.pr.toFixed(2)}\n1-4 grant relic  5 all relics  6-9 warp trial\nG god ${p.god ? 'ON' : 'off'}  T time +2h (${this.atmo.clockStr()})  M stop-motion ${CLOCK.enabled ? 'ON' : 'off'}\nB boss to 5%  O open portal  K kill nearby  H heal\nU warp to sea cave  J shovel  L +50 gems  N dig/leave  Y warp far sea\npos ${p.pos.x.toFixed(1)} ${p.pos.y.toFixed(1)} ${p.pos.z.toFixed(1)}  mode ${this.mode}  boss ${this.bossState}`;
  }
  debugKey(k) {
    if (this.mode !== 'play') return;
    const p = this.player, keys = ['bolt', 'ring', 'echo', 'mob'];
    if ('1234'.includes(k) && k.length === 1) {
      const key = keys[+k - 1];
      if (!this.relics.includes(key)) { this.trialByKey[key].state = 'done'; this.trialByKey[key].pad.visible = false; this.collectRelic(key, p.pos); }
    } else if (k === '5') {
      for (const key of keys) if (!this.relics.includes(key)) { this.trialByKey[key].state = 'done'; this.collectRelic(key, p.pos); }
      if (!this.relics.includes('boss')) this.collectRelic('boss', p.pos);
    } else if ('6789'.includes(k) && k.length === 1) { const s = C.SITES[keys[+k - 6]]; p.teleport(s.x, s.y + 5, 180); }
    else if (k === 'g') p.god = !p.god;
    else if (k === 't') this.atmo.time = (this.atmo.time + 1 / 12) % 1;
    else if (k === 'm') CLOCK.enabled = !CLOCK.enabled;
    else if (k === 'b') { if (this.boss.active) this.boss.hp = Math.max(1, Math.floor(this.boss.maxHp * 0.05)); }
    else if (k === 'o') this.extraction.open();
    else if (k === 'k') { for (const e of this.enemies) if (e.alive && e.pos.distanceTo(p.pos) < 20) e.die(); }
    else if (k === 'h') p.heal(99);
    else if (k === 'u' && !this.region) { this.ocean.stream(this.camPanda(), 200, 260); let best = null; for (const c of this.ocean.cavesNear(p.pos, 900)) if (!best || Math.hypot(c.x - p.pos.x, c.y - p.pos.y) < Math.hypot(best.x - p.pos.x, best.y - p.pos.y)) best = c; if (best) { p.teleport(best.x + 5, best.y, 90, best.z + 2); this._caveCd = 1; } }
    else if (k === 'j') this.items.grant('shovel');
    else if (k === 'l') this.items.addGems(50);
    else if (k === 'n') { if (this.region) this.leaveRegion(); else this.digDown(p.pos.clone()); }
    else if (k === 'y' && !this.region) p.teleport(0, 520, 180, C.WATER_Z - 3);
  }
}
