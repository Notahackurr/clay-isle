// Input (touch + keyboard/mouse + gamepad), WebAudio and the DOM HUD.
import { C, clamp, ss } from './core.js';

// ================================================================ input
export class Input {
  constructor() { this.mx = 0; this.my = 0; this.look_dx = 0; this.look_dy = 0; this.held = new Set(); this.pressed = new Set(); this.released = new Set(); }
  clearEdges() { this.pressed.clear(); this.released.clear(); this.look_dx = this.look_dy = 0; }
  press(b) { if (!this.held.has(b)) this.pressed.add(b); this.held.add(b); }
  release(b) { if (this.held.has(b)) this.released.add(b); this.held.delete(b); }
  tap(b) { this.pressed.add(b); }
}

const KEYMAP = {
  Space: 'jump', ShiftLeft: 'sprint', ShiftRight: 'sprint', ControlLeft: 'roll', ControlRight: 'roll', KeyC: 'roll',
  Tab: 'lock', KeyQ: 'lock', KeyE: 'interact', KeyF: 'interact', KeyR: 'shoot', Escape: 'pause', KeyP: 'pause',
};

export class Controls {
  constructor(game, el) {
    this.g = game; this.el = el; this.inp = new Input();
    this.keys = new Set(); this.locked = false; this.mouseSens = 0.16; this.touchSens = 0.32;
    this.stick = { id: null, x0: 0, y0: 0, x: 0, y: 0 };
    this.look = { id: null, x: 0, y: 0 };
    this.lookAcc = { x: 0, y: 0 }; this.lookIdle = 9;
    this.padPrev = {};
    this.aimToggle = false;
    this._keyboard(); this._mouse(); this._touch();
  }
  _keyboard() {
    addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      const a = KEYMAP[e.code];
      if (a) { this.inp.press(a); e.preventDefault(); }
      if (e.code === 'Enter') this.inp.tap('start');
      if (e.code === 'F1') { this.g.hud.dbgOn = !this.g.hud.dbgOn; e.preventDefault(); }
      if (this.g.hud.dbgOn) this.g.debugKey(e.key.toLowerCase());
    });
    addEventListener('keyup', (e) => { this.keys.delete(e.code); const a = KEYMAP[e.code]; if (a) this.inp.release(a); });
    addEventListener('blur', () => { this.keys.clear(); for (const b of [...this.inp.held]) this.inp.release(b); });
  }
  _mouse() {
    const el = this.el;
    el.addEventListener('mousedown', (e) => {
      if (this.g.touch) return;
      this.g.userGesture();
      if (!this.locked && this.g.mode === 'play') { el.requestPointerLock?.(); }
      if (e.button === 0) this.inp.press('attack');
      if (e.button === 2) this.inp.press('aim');
      if (e.button === 1) this.inp.tap('lock');
    });
    addEventListener('mouseup', (e) => { if (e.button === 0) this.inp.release('attack'); if (e.button === 2) this.inp.release('aim'); });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === el;
      if (!this.locked && this.g.mode === 'play' && !this.g.touch) this.g.pause(true);
    });
    addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.inp.look_dx += e.movementX * this.mouseSens; this.inp.look_dy += e.movementY * this.mouseSens;
    });
  }
  capture(on) { if (!on && document.pointerLockElement) document.exitPointerLock(); }

  // ---------------------------------------------------------------- touch
  _touch() {
    const ui = document.getElementById('touch');
    this.ui = ui;
    const zoneL = document.getElementById('zone-left'), zoneR = document.getElementById('zone-right');
    this.knob = document.getElementById('stick-knob'); this.base = document.getElementById('stick-base');
    const pt = (e, id) => { for (const t of e.changedTouches) if (t.identifier === id) return t; return null; };
    zoneL.addEventListener('touchstart', (e) => {
      e.preventDefault(); this.g.userGesture();
      const t = e.changedTouches[0];
      if (this.stick.id !== null) return;
      Object.assign(this.stick, { id: t.identifier, x0: t.clientX, y0: t.clientY, x: t.clientX, y: t.clientY });
      this.base.style.display = 'block';
      this.base.style.left = t.clientX + 'px'; this.base.style.top = t.clientY + 'px';
      this.knob.style.transform = 'translate(-50%,-50%)';
    }, { passive: false });
    zoneR.addEventListener('touchstart', (e) => {
      e.preventDefault(); this.g.userGesture();
      const t = e.changedTouches[0];
      if (this.look.id !== null) return;
      Object.assign(this.look, { id: t.identifier, x: t.clientX, y: t.clientY, t0: performance.now(), moved: 0 });
    }, { passive: false });
    const move = (e) => {
      const s = pt(e, this.stick.id);
      if (s) {
        this.stick.x = s.clientX; this.stick.y = s.clientY;
        // drag the base along once the thumb runs past the sprint ring, so easing back off is quick
        const ddx = s.clientX - this.stick.x0, ddy = s.clientY - this.stick.y0, dd = Math.hypot(ddx, ddy), MAXD = 70 * 1.45;
        if (dd > MAXD) {
          this.stick.x0 += ddx * (1 - MAXD / dd); this.stick.y0 += ddy * (1 - MAXD / dd);
          this.base.style.left = this.stick.x0 + 'px'; this.base.style.top = this.stick.y0 + 'px';
        }
      }
      const l = pt(e, this.look.id);
      if (l) {
        const dx = l.clientX - this.look.x, dy = l.clientY - this.look.y;
        // gentle acceleration: fine aim on small drags, quick turns on big swipes
        const acc = 1 + Math.min(1.2, Math.hypot(dx, dy) / 40);
        this.lookAcc.x += dx * this.touchSens * acc; this.lookAcc.y += dy * this.touchSens * acc * 0.75;
        this.look.moved += Math.abs(dx) + Math.abs(dy);
        this.look.x = l.clientX; this.look.y = l.clientY;
      }
      if (s || l) e.preventDefault();
    };
    const end = (e) => {
      if (pt(e, this.stick.id)) { this.stick.id = null; this.base.style.display = 'none'; }
      if (pt(e, this.look.id)) {
        // a quick tap on the right half is a slash
        if (this.look.moved < 12 && performance.now() - this.look.t0 < 220 && this.g.mode === 'play') this.inp.tap('attack');
        this.look.id = null;
      }
    };
    addEventListener('touchmove', move, { passive: false });
    addEventListener('touchend', end); addEventListener('touchcancel', end);
    // buttons
    for (const b of ui.querySelectorAll('[data-btn]')) {
      const act = b.dataset.btn;
      b.addEventListener('touchstart', (e) => {
        e.preventDefault(); e.stopPropagation(); this.g.userGesture();
        b.classList.add('on');
        if (act === 'aim') { this.aimToggle = !this.aimToggle; if (this.aimToggle) this.inp.press('aim'); else this.inp.release('aim'); b.classList.toggle('lit', this.aimToggle); return; }
        if (act === 'attack' && this.aimToggle) { this.inp.tap('shoot'); return; }
        if (act === 'pause') { this.inp.tap('pause'); return; }
        this.inp.press(act);
      }, { passive: false });
      const up = (e) => { e.preventDefault(); b.classList.remove('on'); if (act !== 'aim' && act !== 'pause') this.inp.release(act); };
      b.addEventListener('touchend', up); b.addEventListener('touchcancel', up);
    }
  }
  resetAim() { if (this.aimToggle) { this.aimToggle = false; this.inp.release('aim'); document.querySelector('[data-btn=aim]')?.classList.remove('lit'); } }

  poll(dt) {
    const I = this.inp, K = this.keys;
    let mx = (K.has('KeyD') || K.has('ArrowRight') ? 1 : 0) - (K.has('KeyA') || K.has('ArrowLeft') ? 1 : 0);
    let my = (K.has('KeyW') || K.has('ArrowUp') ? 1 : 0) - (K.has('KeyS') || K.has('ArrowDown') ? 1 : 0);
    let touchSprint = false;
    if (this.stick.id !== null) {
      const R = 70;
      let dx = this.stick.x - this.stick.x0, dy = this.stick.y - this.stick.y0;
      const d = Math.hypot(dx, dy);
      if (d > R) { dx *= R / d; dy *= R / d; }
      this.knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
      const k = Math.min(1, d / R);
      const dead = 0.08, kk = k < dead ? 0 : Math.pow((k - dead) / (1 - dead), 0.8);
      const sd = Math.hypot(this.stick.x - this.stick.x0, this.stick.y - this.stick.y0);
      if (d > 1) { mx = dx / d * kk; my = -dy / d * kk; }
      touchSprint = sd > R * 1.3;
    }
    // touch look: ease the accumulated drag in over a couple of frames (no stutter on 120 Hz screens)
    const lk = 1 - Math.exp(-dt * 30);
    const lx = this.lookAcc.x * lk, ly = this.lookAcc.y * lk;
    this.lookAcc.x -= lx; this.lookAcc.y -= ly;
    I.look_dx += lx; I.look_dy += ly;
    this.lookIdle = (this.look.id !== null || Math.abs(lx) + Math.abs(ly) > 0.01) ? 0 : this.lookIdle + dt;
    // gamepad
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = [...pads].find((p) => p && p.connected);
    let padSprint = false;
    if (gp) {
      const ax = (i) => (Math.abs(gp.axes[i] || 0) > 0.15 ? gp.axes[i] : 0);
      if (Math.abs(ax(0)) + Math.abs(ax(1)) > 0) { mx = ax(0); my = -ax(1); }
      I.look_dx += ax(2) * 220 * dt; I.look_dy += ax(3) * 160 * dt;
      if (Math.abs(ax(2)) + Math.abs(ax(3)) > 0) this.lookIdle = 0;
      const map = { 0: 'jump', 1: 'roll', 2: 'attack', 3: 'shoot', 4: 'lock', 5: 'interact', 6: 'aim', 7: 'attack', 9: 'pause', 10: 'sprint', 11: 'lock' };
      for (const [i, a] of Object.entries(map)) {
        const v = gp.buttons[i] && (gp.buttons[i].pressed || gp.buttons[i].value > 0.4);
        const key = 'b' + i;
        if (v && !this.padPrev[key]) I.press(a);
        if (!v && this.padPrev[key]) I.release(a);
        this.padPrev[key] = v;
      }
      padSprint = Math.hypot(ax(0), ax(1)) > 0.95 && !!(gp.buttons[10]?.pressed);
    }
    I.mx = clamp(mx, -1, 1); I.my = clamp(my, -1, 1);
    if (touchSprint || padSprint) I.held.add('sprint');
    else if (!K.has('ShiftLeft') && !K.has('ShiftRight') && !this.padPrev.b10 && !this._sprintBtn()) I.held.delete('sprint');
    return I;
  }
  _sprintBtn() { return document.querySelector('[data-btn=sprint].on') != null; }
}

// ================================================================ audio
const SFX = ['bad', 'boom', 'chime', 'click', 'crumble', 'heart', 'hit', 'hurt', 'jets', 'jump', 'land', 'mud', 'ok', 'portal', 'ring', 'roar', 'roll',
  'shoot', 'spin', 'squish', 'step', 'swing', 'thunk', 'note0', 'note1', 'note2', 'note3', 'note4', 'note5', 'note6', 'note7', 'note8', 'plate0', 'plate1', 'plate2', 'plate3'];
const LOOPS = ['music_day', 'music_night', 'music_boss', 'music_win', 'amb_day', 'amb_night'];
export class Audio {
  constructor() {
    this.ctx = null; this.buf = {}; this.loops = {}; this.vol = { sfx: 0.8, music: 0.45 }; this.ready = false; this.muted = false;
    this.raw = {};
  }
  async preload() {
    await Promise.all([...SFX, ...LOOPS].map(async (n) => {
      try { this.raw[n] = await (await fetch(`audio/${n}.mp3`)).arrayBuffer(); } catch (e) { /* missing sound is not fatal */ }
    }));
  }
  async unlock() {
    if (this.ctx) { if (this.ctx.state !== 'running') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC();
    this.master = this.ctx.createGain(); this.master.connect(this.ctx.destination);
    // silent tick so iOS opens the output on this gesture
    const b = this.ctx.createBuffer(1, 1, 22050), s = this.ctx.createBufferSource(); s.buffer = b; s.connect(this.master); s.start(0);
    await Promise.all(Object.entries(this.raw).map(async ([n, ab]) => {
      try { this.buf[n] = await this.ctx.decodeAudioData(ab.slice(0)); } catch (e) { /* skip */ }
    }));
    for (const n of LOOPS) {
      if (!this.buf[n]) continue;
      const src = this.ctx.createBufferSource(); src.buffer = this.buf[n]; src.loop = true;
      const g = this.ctx.createGain(); g.gain.value = 0; src.connect(g); g.connect(this.master); src.start();
      this.loops[n] = { g, v: 0 };
    }
    this.ready = true;
  }
  play(name, vol = 1, rate = 1) {
    if (!this.ready || this.muted) return;
    const b = this.buf[name]; if (!b) return;
    const s = this.ctx.createBufferSource(); s.buffer = b; s.playbackRate.value = rate;
    const g = this.ctx.createGain(); g.gain.value = vol * this.vol.sfx;
    s.connect(g); g.connect(this.master); s.start();
  }
  setMuted(m) { this.muted = m; if (this.master) this.master.gain.value = m ? 0 : 1; }
  update(dt, music, nightK) {
    if (!this.ready) return;
    for (const [n, L] of Object.entries(this.loops)) {
      let tgt;
      if (n.startsWith('music_')) { tgt = n === 'music_' + music ? this.vol.music : 0; L.v += (tgt - L.v) * Math.min(1, dt * 0.8); }
      else { tgt = (n === 'amb_night' ? nightK : 1 - nightK) * 0.5; L.v += (tgt - L.v) * Math.min(1, dt * 0.5); }
      L.g.gain.value = L.v;
    }
  }
}

// ================================================================ HUD
const $ = (id) => document.getElementById(id);
export class HUD {
  constructor(game, minimapImg) {
    this.g = game; this.t = 0; this.dbgOn = false;
    this.hearts = $('hearts'); this.hpShown = null; this.pulse = 0;
    this.stam = $('stam'); this.stamFill = $('stam-fill'); this.stamK = 1;
    this.relicEls = {};
    for (const [key, icon] of C.RELICS) {
      const im = document.createElement('img'); im.src = `data/${icon}.png`; im.className = 'relic';
      $('relics').appendChild(im); this.relicEls[key] = im;
    }
    this.obj = $('objective'); this.timer = $('timer'); this.banners = $('banner'); this.bTitle = $('b-title'); this.bSub = $('b-sub');
    this.bossBar = $('boss'); this.bossFill = $('boss-fill'); this.prompt = $('prompt'); this.interactBtn = document.querySelector('[data-btn=interact]');
    this.cross = $('cross'); this.reticle = $('reticle'); this.vig = $('hurtvig'); this.clock = $('clock'); this.dbg = $('debug');
    this.map = $('minimap'); this.mctx = this.map.getContext('2d'); this.mapImg = minimapImg;
    this.bannerT = 0; this.bannerDur = 0; this.hurtK = 0;
    this.screen = $('screen');
  }
  banner(title, sub = '', dur = 2.5, small = false) {
    this.bTitle.textContent = title; this.bSub.textContent = sub;
    this.banners.classList.toggle('small', small || !title);
    this.bannerT = 0; this.bannerDur = dur;
  }
  relicGet(key) { const el = this.relicEls[key]; el.classList.add('got', 'pop'); setTimeout(() => el.classList.remove('pop'), 900); }
  hurt(k = 1) { this.hurtK = Math.max(this.hurtK, k); }
  showScreen(kind, title, sub, body, hint) {
    const s = this.screen;
    s.className = 'screen ' + kind; s.style.display = 'flex';
    $('s-title').textContent = title; $('s-sub').textContent = sub; $('s-body').textContent = body; $('s-hint').textContent = hint;
  }
  hideScreen() { this.screen.style.display = 'none'; }
  update(dt) {
    const g = this.g, p = g.player;
    this.t += dt;
    const playing = g.mode === 'play';
    document.body.classList.toggle('playing', playing);
    document.body.classList.toggle('cine', g.mode === 'cine');
    // hearts
    const hp = Math.max(0, p.hp);
    if (hp !== this.hpShown) {
      if (this.hpShown != null && hp < this.hpShown) this.pulse = 1;
      this.hpShown = hp;
      let h = '';
      for (let i = 0; i < C.PLAYER.max_hp / 2; i++) { const v = Math.ceil(clamp(hp - i * 2, 0, 2)); h += `<i class="heart h${v}"></i>`; }
      this.hearts.innerHTML = h;
    }
    this.pulse = Math.max(0, this.pulse - dt * 3);
    this.hearts.style.transform = `scale(${1 + 0.12 * this.pulse})`;
    this.hearts.classList.toggle('low', hp <= 3);
    // stamina
    const k = p.stamina / C.PLAYER.stamina;
    this.stamK += (k - this.stamK) * Math.min(1, dt * 12);
    this.stamFill.style.width = (this.stamK * 100).toFixed(1) + '%';
    this.stam.classList.toggle('tired', p.staminaLock > 0);
    this.stam.style.opacity = k < 0.999 || p.staminaLock > 0 ? 1 : 0;
    // objective / timer / clock
    this.obj.textContent = g.objective();
    const tl = g.activeTimer();
    this.timer.style.display = tl != null ? 'block' : 'none';
    if (tl != null) { this.timer.textContent = Math.max(0, tl).toFixed(1); this.timer.classList.toggle('hurry', tl < 5); }
    this.clock.textContent = g.atmo.clockStr();
    // banner
    this.bannerT += dt;
    const bk = this.bannerT < this.bannerDur ? ss(0, 0.25, this.bannerT) * (1 - ss(this.bannerDur - 0.4, this.bannerDur, this.bannerT)) : 0;
    this.banners.style.opacity = bk;
    this.banners.style.transform = `translate(-50%, ${(1 - bk) * -12}px)`;
    // boss bar
    const b = g.boss;
    const showBoss = b && b.active && g.bossState === 'fight';
    this.bossBar.style.display = showBoss ? 'block' : 'none';
    if (showBoss) { this.bossFill.style.width = (b.hp / b.maxHp * 100).toFixed(1) + '%'; this.bossBar.classList.toggle('core', b.coreT > 0); }
    // prompt / interact button
    const pr = playing ? g.currentPrompt() : null;
    this.prompt.style.display = pr && !g.touch ? 'block' : 'none';
    if (pr) this.prompt.textContent = 'E  –  ' + pr;
    if (this.interactBtn) { this.interactBtn.classList.toggle('show', !!pr); if (pr) this.interactBtn.dataset.label = pr.split(' ')[0].toUpperCase(); }
    // crosshair & lock reticle
    this.cross.style.opacity = p.aiming ? 0.3 + 0.7 * p.aimReady : 0;
    const lt = p.lockTarget;
    if (lt && playing) {
      const s = g.project(lt.lockPoint());
      if (s) { this.reticle.style.display = 'block'; this.reticle.style.left = s[0] + 'px'; this.reticle.style.top = s[1] + 'px'; }
      else this.reticle.style.display = 'none';
    } else this.reticle.style.display = 'none';
    // hurt vignette
    this.hurtK = Math.max(0, this.hurtK - dt * 1.6);
    const low = hp <= 3 && p.alive ? 0.25 + 0.15 * Math.sin(this.t * 5) : 0;
    this.vig.style.opacity = Math.max(this.hurtK, low);
    // minimap
    if (playing && (this._mt = (this._mt || 0) + dt) > 0.1) { this._mt = 0; this._minimap(); }
    // relic pop
    for (const key in this.relicEls) this.relicEls[key].classList.toggle('got', g.relics.includes(key));
    this.dbg.style.display = this.dbgOn ? 'block' : 'none';
    if (this.dbgOn) this.dbg.textContent = g.debugText();
  }
  _minimap() {
    const g = this.g, c = this.mctx, S = this.map.width, R = 92;
    const xy = (x, y) => [(x / R * 0.5 + 0.5) * S, (0.5 - y / R * 0.5) * S];
    c.clearRect(0, 0, S, S);
    c.save(); c.beginPath(); c.arc(S / 2, S / 2, S / 2 - 2, 0, Math.PI * 2); c.clip();
    c.drawImage(this.mapImg, 0, 0, S, S);
    const nk = g.nextKey();
    for (const [k, s] of Object.entries(C.SITES)) {
      if (k === 'spawn') continue;
      const [x, y] = xy(s.x, s.y), done = g.relics.includes(k), col = C.RELIC_COLORS[k];
      c.fillStyle = done ? 'rgba(255,255,255,0.35)' : `rgb(${col.map((v) => (v * 255) | 0).join(',')})`;
      c.beginPath(); c.arc(x, y, k === nk ? 6 + 2 * Math.sin(this.t * 5) : 5, 0, Math.PI * 2); c.fill();
      c.strokeStyle = '#1a0f1e'; c.lineWidth = 2; c.stroke();
    }
    {
      const [x, y] = xy(0, 0);
      c.fillStyle = g.summit.open ? '#ff6a4a' : 'rgba(150,120,200,0.8)'; c.beginPath(); c.arc(x, y, 6, 0, Math.PI * 2); c.fill(); c.stroke();
    }
    for (const e of g.enemies) if (e.alive && e.pos.distanceTo(g.player.pos) < 30) { const [x, y] = xy(e.pos.x, e.pos.y); c.fillStyle = '#c0703a'; c.fillRect(x - 2, y - 2, 4, 4); }
    const p = g.player, [px, py] = xy(p.pos.x, p.pos.y);
    c.translate(px, py); c.rotate(-p.visH * Math.PI / 180);
    c.fillStyle = '#fff4dc'; c.strokeStyle = '#1a0f1e'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(0, -9); c.lineTo(6, 6); c.lineTo(0, 3); c.lineTo(-6, 6); c.closePath(); c.fill(); c.stroke();
    c.restore();
  }
}
