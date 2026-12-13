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
  Tab: 'lock', KeyQ: 'lock', KeyX: 'down', KeyZ: 'down', KeyE: 'interact', KeyF: 'interact', KeyR: 'shoot', Escape: 'pause', KeyP: 'pause', KeyT: 'tpout', KeyV: 'pip',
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

  // touch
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
        const ddx = s.clientX - this.stick.x0, ddy = s.clientY - this.stick.y0, dd = Math.hypot(ddx, ddy), MAXD = 70 * 1.3;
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
        if (act === 'sprint') { this.setSprint(!this.sprintToggle); return; }
        this.inp.press(act);
      }, { passive: false });
      const up = (e) => { e.preventDefault(); b.classList.remove('on'); if (act !== 'aim' && act !== 'pause' && act !== 'sprint') this.inp.release(act); };
      b.addEventListener('touchend', up); b.addEventListener('touchcancel', up);
    }
  }
  // SPRINT is a toggle on touch: tap once, it stays on until you stop moving, run dry, or tap again
  setSprint(on) { this.sprintToggle = on; this.sprintIdle = 0; document.querySelector('[data-btn=sprint]')?.classList.toggle('lit', on); }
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
      touchSprint = sd > R * 1.12;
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
      const map = { 0: 'jump', 1: 'roll', 2: 'attack', 3: 'shoot', 4: 'lock', 5: 'interact', 6: 'aim', 7: 'attack', 8: 'tpout', 9: 'pause', 10: 'sprint', 11: 'lock', 12: 'up', 13: 'down', 14: 'prev', 15: 'next' };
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
    if (this.sprintToggle) {
      this.sprintIdle = Math.hypot(mx, my) < 0.2 ? (this.sprintIdle || 0) + dt : 0;
      if (this.sprintIdle > 0.6) this.setSprint(false);
    }
    if (touchSprint || padSprint || this.sprintToggle) I.held.add('sprint');
    else if (!K.has('ShiftLeft') && !K.has('ShiftRight') && !this.padPrev.b10) I.held.delete('sprint');
    return I;
  }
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
      this.loops[n] = { g, v: 0, src };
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
  // the deep: a steady sub rumble (filtered noise + a slow low tone), 0..1
  setRumble(k) {
    if (!this.ready) return;
    if (!this.rum) {
      const c = this.ctx, n = c.sampleRate * 2, b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0);
      let last = 0; for (let i = 0; i < n; i++) { last = last * 0.97 + (Math.random() * 2 - 1) * 0.03; d[i] = last * 6; }
      const src = c.createBufferSource(); src.buffer = b; src.loop = true;
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 70;
      const o = c.createOscillator(); o.frequency.value = 38; const og = c.createGain(); og.gain.value = 0.35;
      const lfo = c.createOscillator(); lfo.frequency.value = 0.13; const lg = c.createGain(); lg.gain.value = 4; lfo.connect(lg); lg.connect(o.frequency);
      const g = c.createGain(); g.gain.value = 0;
      src.connect(lp); lp.connect(g); o.connect(og); og.connect(g); g.connect(this.master);
      src.start(); o.start(); lfo.start();
      this.rum = { g, v: 0 };
    }
    this.rum.v += (k - this.rum.v) * 0.05;
    this.rum.g.gain.value = this.rum.v * 0.9 * this.vol.sfx;
  }
  // dreamy: music slows and drops a little while the pink mist lasts
  setDream(k) { if (!this.ready) return; for (const L of Object.values(this.loops)) L.src.playbackRate.value = 1 - 0.14 * k; }
  // a maniacal laugh from the dark: formant-filtered saw bursts that speed up and climb, then one long falling howl
  laugh(pitch = 1) {
    if (!this.ready || this.muted) return;
    const c = this.ctx, t0 = c.currentTime + 0.05, out = c.createGain(); out.gain.value = 0.55 * this.vol.sfx;
    const sh = c.createWaveShaper(), curve = new Float32Array(256); for (let i = 0; i < 256; i++) { const x = i / 128 - 1; curve[i] = Math.tanh(x * 3.5); } sh.curve = curve;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 820 * pitch; bp.Q.value = 2.5;
    const bp2 = c.createBiquadFilter(); bp2.type = 'bandpass'; bp2.frequency.value = 1700 * pitch; bp2.Q.value = 4;
    const mix = c.createGain(); bp.connect(mix); bp2.connect(mix); mix.connect(sh); sh.connect(out); out.connect(this.master);
    let t = t0;
    for (let i = 0; i < 13; i++) {
      const d = 0.17 * Math.pow(0.95, i), o = c.createOscillator(), o2 = c.createOscillator(), g = c.createGain();
      o.type = 'sawtooth'; o2.type = 'square';
      const f = (150 + i * 9 + (i % 2) * 40) * pitch;
      o.frequency.setValueAtTime(f * 1.25, t); o.frequency.exponentialRampToValueAtTime(f, t + d * 0.8);
      o2.frequency.setValueAtTime(f * 0.5, t);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.7, t + 0.02); g.gain.exponentialRampToValueAtTime(0.01, t + d * 0.85);
      o.connect(g); o2.connect(g); g.connect(bp); g.connect(bp2); o.start(t); o2.start(t); o.stop(t + d); o2.stop(t + d);
      t += d;
    }
    const o = c.createOscillator(), g = c.createGain(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(330 * pitch, t); o.frequency.exponentialRampToValueAtTime(70 * pitch, t + 1.6);
    g.gain.setValueAtTime(0.7, t); g.gain.exponentialRampToValueAtTime(0.01, t + 1.7);
    o.connect(g); g.connect(bp); g.connect(bp2); o.start(t); o.stop(t + 1.8);
  }
  // Pip's voice: a sing-song syllable synth. Each syllable is a short pitched blip (triangle + soft octave sine) through
  // a vowel formant, gliding between notes of a bright pentatonic scale; ? and ! lift the tune at the end of a phrase.
  pipVoice(text, vol = 1) {
    const n = Math.max(1, Math.round(text.length / 3.1));
    const est = n * 0.085 + (text.match(/[.,!?;:]/g) || []).length * 0.16;
    if (!this.ready || this.muted) return est;
    this.pipStop();
    const c = this.ctx, out = c.createGain(); out.gain.value = 0.22 * vol * this.vol.sfx; out.connect(this.master);
    const f1 = c.createBiquadFilter(); f1.type = 'peaking'; f1.Q.value = 3; f1.gain.value = 9; f1.connect(out);
    this._pip = out;
    const SC = [0, 2, 4, 7, 9, 12, 14, 16], base = 660;
    const words = text.split(/(\s+)/); let t = c.currentTime + 0.04, step = 3, h = 0;
    for (let w = 0; w < words.length; w++) {
      const word = words[w]; if (!word.trim()) { t += 0.035; continue; }
      for (let i = 0; i < word.length; i++) h = (h * 31 + word.charCodeAt(i)) >>> 0;
      const syl = Math.max(1, Math.round(word.replace(/[^a-z0-9]/gi, '').length / 3));
      const last = /[!?]$/.test(word), end = /[.,;:!?]$/.test(word);
      for (let k = 0; k < syl; k++) {
        step = Math.max(0, Math.min(SC.length - 1, step + ((h >>> (k * 3)) % 3) - 1));
        if (last && k === syl - 1) step = Math.min(SC.length - 1, step + 2);
        const f = base * Math.pow(2, SC[step] / 12), d = 0.07 + ((h >>> (k + 5)) & 3) * 0.012;
        const o = c.createOscillator(), o2 = c.createOscillator(), g = c.createGain();
        o.type = 'triangle'; o2.type = 'sine';
        o.frequency.setValueAtTime(f * 0.94, t); o.frequency.exponentialRampToValueAtTime(f * (last && k === syl - 1 ? 1.25 : 1), t + d * 0.6);
        o2.frequency.setValueAtTime(f * 2, t);
        const og = c.createGain(); og.gain.value = 0.25; o2.connect(og); og.connect(g);
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + 0.012); g.gain.exponentialRampToValueAtTime(0.02, t + d);
        f1.frequency.setValueAtTime([900, 1300, 1900, 2500, 1100][(h >>> k) % 5], t);
        o.connect(g); g.connect(f1); o.start(t); o2.start(t); o.stop(t + d + 0.02); o2.stop(t + d + 0.02);
        t += d + 0.012;
      }
      if (end) t += /[.!?]$/.test(word) ? 0.2 : 0.11;
    }
    return t - c.currentTime;
  }
  pipStop() { if (this._pip) { try { this._pip.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02); setTimeout(((o) => () => o.disconnect())(this._pip), 120); } catch (e) { /* */ } this._pip = null; } }
  // Pip's "hey, listen to this" chirp: a quick rising three-note sparkle, then a little reply
  pipChirp() {
    if (!this.ready || this.muted) return;
    const c = this.ctx, out = c.createGain(); out.gain.value = 0.2 * this.vol.sfx; out.connect(this.master);
    [[880, 0], [1175, 0.07], [1568, 0.14], [1318, 0.32], [1760, 0.4]].forEach(([f, dt]) => {
      const t = c.currentTime + 0.03 + dt, o = c.createOscillator(), g = c.createGain(); o.type = 'triangle';
      o.frequency.setValueAtTime(f * 0.9, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.03);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + 0.01); g.gain.exponentialRampToValueAtTime(0.01, t + 0.11);
      o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.13);
    });
  }
  // menu blips: short soft tones, like keys on a toy xylophone
  ui(kind) {
    if (!this.ready || this.muted) return;
    const c = this.ctx, notes = { move: [[1320, 0, 0.05]], tick: [[1760, 0, 0.03]], ok: [[988, 0, 0.06], [1480, 0.06, 0.09]], back: [[1175, 0, 0.05], [784, 0.05, 0.08]],
      open: [[784, 0, 0.06], [1175, 0.05, 0.06], [1568, 0.1, 0.1]], start: [[659, 0, 0.08], [988, 0.08, 0.08], [1319, 0.16, 0.08], [1976, 0.24, 0.22]] }[kind];
    if (!notes) return;
    const out = c.createGain(); out.gain.value = 0.16 * this.vol.sfx; out.connect(this.master);
    for (const [f, dt, d] of notes) {
      const t = c.currentTime + 0.01 + dt, o = c.createOscillator(), o2 = c.createOscillator(), g = c.createGain();
      o.type = 'sine'; o2.type = 'triangle'; o.frequency.value = f; o2.frequency.value = f * 2;
      const g2 = c.createGain(); g2.gain.value = 0.18; o2.connect(g2); g2.connect(g);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + 0.006); g.gain.exponentialRampToValueAtTime(0.008, t + d + 0.12);
      o.connect(g); g.connect(out); o.start(t); o2.start(t); o.stop(t + d + 0.14); o2.stop(t + d + 0.14);
    }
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
    this.stam = $('stam'); this.stamFill = $('stam-fill'); this.stamK = 1; this.stamVis = 0;
    // stamina: a little wheel that floats beside the deer while it drains, then tucks itself away
    this.wheel = document.createElement('div'); this.wheel.id = 'stamwheel';
    this.wheel.innerHTML = '<svg viewBox="0 0 48 48"><circle class="bg" cx="24" cy="24" r="18"/><circle class="fg" cx="24" cy="24" r="18" pathLength="100"/><path class="tk" d="M24 3v6" transform="rotate(126 24 24)"/></svg>';
    $('hud').appendChild(this.wheel); this.wheelFg = this.wheel.querySelector('.fg');
    this.hotbar = null; this.hbIdle = 0; this._hbKey = '';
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
    this.mkRoot = $('markers'); this.mkPool = []; this._mv = null;
    this.digbar = $('digbar'); this.digFill = this.digbar.firstElementChild;
    const tp = $('tpout'); tp.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); game.teleportOut(); });
    tp.addEventListener('touchstart', (e) => { e.preventDefault(); e.stopPropagation(); game.teleportOut(); }, { passive: false });
  }
  // chest markers: a glowing diamond over each unopened chest, clamped to the screen edge when off view
  _markers(list) {
    const g = this.g, cam = g.camera, W = window.innerWidth, H = window.innerHeight, cp = g.camPanda();
    if (!this._mv) this._mv = new cam.position.constructor();
    while (this.mkPool.length < list.length) { const el = document.createElement('div'); el.className = 'mk'; el.innerHTML = '<i></i><span></span>'; this.mkRoot.appendChild(el); this.mkPool.push(el); }
    this.mkPool.forEach((el, i) => {
      const m = list[i];
      if (!m) { el.style.display = 'none'; return; }
      const v = this._mv.set(m.pos.x, m.pos.y, m.pos.z + 1.4);
      g.W.localToWorld(v); v.project(cam);
      let x = v.x, y = v.y, edge = false;
      if (v.z > 1) { x = -x; y = -y; edge = true; }
      const lim = 0.92;
      if (edge || Math.abs(x) > lim || Math.abs(y) > lim) { const k = lim / Math.max(Math.abs(x), Math.abs(y), 1e-3); if (edge || k < 1) { x *= Math.min(1, k); y *= Math.min(1, k); } edge = true; }
      el.style.display = 'flex';
      el.className = 'mk ' + (m.kind || '') + (edge ? ' edge' : '');
      el.style.transform = `translate(${((x * 0.5 + 0.5) * W).toFixed(1)}px, ${((-y * 0.5 + 0.5) * H).toFixed(1)}px) translate(-50%, -100%)`;
      const d = Math.round(Math.hypot(m.pos.x - cp.x, m.pos.y - cp.y, m.pos.z - cp.z));
      const sp = el.lastChild; if (sp._d !== d) { sp._d = d; sp.textContent = d + ' m'; }
    });
  }
  banner(title, sub = '', dur = 2.5, small = false) {
    if (title && title !== this.bTitle.textContent || this.bannerT > this.bannerDur) { this.banners.classList.remove('reveal'); void this.banners.offsetWidth; this.banners.classList.add('reveal'); }
    this.bTitle.textContent = title; this.bSub.textContent = sub;
    this.banners.classList.toggle('small', small || !title);
    this.bannerT = 0; this.bannerDur = dur;
  }
  relicGet(key) { const el = this.relicEls[key]; el.classList.add('got', 'pop'); setTimeout(() => el.classList.remove('pop'), 900); }
  hurt(k = 1) { this.hurtK = Math.max(this.hurtK, k); }
  update(dt) {
    const g = this.g, p = g.player;
    this.t += dt;
    const playing = g.mode === 'play';
    document.body.classList.toggle('playing', playing);
    document.body.classList.toggle('cine', g.mode === 'cine');
    // hearts
    const hp = Math.ceil(Math.max(0, p.hp) - 1e-6);
    if (hp !== this.hpShown || p.maxHp !== this.maxShown) {
      this.maxShown = p.maxHp;
      if (this.hpShown != null && hp < this.hpShown && p.inv > 0) this.pulse = 1;
      this.hpShown = hp;
      const prev = this._hv || [], now = [];
      let h = '';
      for (let i = 0; i < p.maxHp / 2; i++) {
        const v = Math.ceil(clamp(hp - i * 2, 0, 2)); now.push(v);
        const fx = prev[i] == null ? '' : v > prev[i] ? ' pop' : v < prev[i] ? ' hit' : '';
        h += `<i class="heart h${v}${fx}"></i>`;
      }
      this._hv = now; this.hearts.innerHTML = h;
    }
    this.pulse = Math.max(0, this.pulse - dt * 3);
    this.hearts.style.transform = `scale(${1 + 0.12 * this.pulse})`;
    this.hearts.classList.toggle('low', hp <= 3);
    // stamina
    const k = p.stamina / C.PLAYER.stamina;
    document.body.classList.toggle('shop', g.mode === 'shop');
    this.stamK += (k - this.stamK) * Math.min(1, dt * 12);
    const tired = p.staminaLock > 0 || !!p.exhausted;
    this.stamVis = k < 0.995 || tired ? 1 : Math.max(0, this.stamVis - dt * 1.6);
    const sp = playing && this.stamVis > 0.01 ? g.project({ x: p.pos.x, y: p.pos.y, z: p.pos.z + 1.2 }) : null;
    if (sp) {
      this.wheel.style.display = 'block';
      this.wheel.style.transform = `translate(${(sp[0] + Math.min(120, 0.1 * innerHeight)).toFixed(0)}px, ${sp[1].toFixed(0)}px) translate(-50%, -50%) scale(${(0.7 + 0.3 * Math.min(1, this.stamVis * 3)).toFixed(3)})`;
      this.wheel.style.opacity = Math.min(1, this.stamVis * 2).toFixed(2);
      this.wheelFg.style.strokeDashoffset = (100 - this.stamK * 100).toFixed(1);
      this.wheel.classList.toggle('tired', tired); this.wheel.classList.toggle('low', !tired && k < 0.25);
    } else this.wheel.style.display = 'none';
    // weapon bar: steps back once you've stopped fiddling with it
    if (!this.hotbar) this.hotbar = $('hotbar');
    if (this.hotbar && !g.touch) {
      const key = JSON.stringify(g.items?.s?.equip) + (g.items?.slot ?? '') + (p.aiming ? 'a' : '');
      if (key !== this._hbKey) { this._hbKey = key; this.hbIdle = 0; }
      this.hbIdle += dt;
      this.hotbar.classList.toggle('idle', this.hbIdle > 4 && playing);
    }
    g.survival?.hud(dt);
    // objective / timer / clock
    // no objective line: Pip explains things when called
    const tl = g.activeTimer();
    this.timer.style.display = tl != null ? 'block' : 'none';
    if (tl != null) { this.timer.textContent = Math.max(0, tl).toFixed(1); this.timer.classList.toggle('hurry', tl < 5); }
    this.clock.textContent = g.atmo.clockStr();
    // banner
    this.bannerT += dt;
    const bk = this.bannerT < this.bannerDur ? ss(0, 0.25, this.bannerT) * (1 - ss(this.bannerDur - 0.4, this.bannerDur, this.bannerT)) : 0;
    this.banners.style.opacity = bk;
    this.banners.style.transform = `translate(-50%, ${(1 - bk) * -8}px)`;
    // boss bar
    const b = g.boss;
    const showBoss = b && b.active && g.bossState === 'fight';
    this.bossBar.style.display = showBoss ? 'block' : 'none';
    if (showBoss) { this.bossFill.style.width = (b.hp / b.maxHp * 100).toFixed(1) + '%'; this.bossBar.classList.toggle('core', b.coreT > 0); }
    // markers, teleport-out, dig progress
    document.body.classList.toggle('inregion', !!g.region);
    this._markers(playing ? g.markerList() : []);
    const dk = playing ? g.digProgress() : null;
    this.digbar.style.display = dk != null ? 'block' : 'none';
    if (dk != null) this.digFill.style.width = (clamp(dk, 0, 1) * 100).toFixed(0) + '%';
    // prompt / interact button
    const pr = playing ? g.currentPrompt() : null;
    this.prompt.style.display = pr && !g.touch ? 'block' : 'none';
    if (pr && pr !== this._pr) { this._pr = pr; this.prompt.innerHTML = `<kbd>E</kbd><span>${pr}</span>`; }
    if (this.interactBtn) { this.interactBtn.classList.toggle('show', !!pr); if (pr) this.interactBtn.dataset.label = pr.split(' ')[0].toUpperCase(); }
    if (g.touch) {
      const sw = p.state === 'swim' || p.state === 'climb';
      if (sw !== this._swimBtns) { this._swimBtns = sw; const rb = document.querySelector('[data-btn=roll]'), jb = document.querySelector('[data-btn=jump]'); if (rb) rb.textContent = sw ? 'DOWN' : 'ROLL'; if (jb) jb.textContent = sw ? 'UP' : 'JUMP'; }
    }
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
    const g = this.g, c = this.mctx, S = this.map.width;
    const p0 = g.player.pos, far = !g.region && Math.hypot(p0.x, p0.y) > 80;
    if (g.region || far) { this._radar(); return; }
    const R = 92;
    const xy = (x, y) => [(x / R * 0.5 + 0.5) * S, (0.5 - y / R * 0.5) * S];
    c.clearRect(0, 0, S, S);
    c.save(); c.beginPath(); c.arc(S / 2, S / 2, S / 2 - 2, 0, Math.PI * 2); c.clip();
    c.drawImage(this.mapImg, 0, 0, S, S);
    for (const cv of g.ocean ? g.ocean.cavesNear(V0, 140) : []) { const [x, y] = xy(cv.x, cv.y); if (x > 0 && x < S && y > 0 && y < S) { c.fillStyle = '#5ff2ff'; c.beginPath(); c.arc(x, y, 3, 0, Math.PI * 2); c.fill(); } }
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
    const sp = g.items.shrinePos;
    if (sp) { const [x, y] = xy(sp.x, sp.y); c.save(); c.translate(x, y); c.rotate(Math.PI / 4); c.fillStyle = '#ffcc5a'; c.strokeStyle = '#1a0f1e'; c.lineWidth = 2.5; c.fillRect(-5.5, -5.5, 11, 11); c.strokeRect(-5.5, -5.5, 11, 11); c.restore(); c.fillStyle = '#1a0f1e'; c.font = '700 9px sans-serif'; c.textAlign = 'center'; c.fillText('$', x, y + 3); }
    for (const e of g.enemies) if (e.alive && e.pos.distanceTo(g.player.pos) < 30) { const [x, y] = xy(e.pos.x, e.pos.y); c.fillStyle = '#c0703a'; c.fillRect(x - 2, y - 2, 4, 4); }
    const p = g.player, [px, py] = xy(p.pos.x, p.pos.y);
    c.translate(px, py); c.rotate(-p.visH * Math.PI / 180);
    c.fillStyle = '#fff4dc'; c.strokeStyle = '#1a0f1e'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(0, -9); c.lineTo(6, 6); c.lineTo(0, 3); c.lineTo(-6, 6); c.closePath(); c.fill(); c.stroke();
    c.restore();
  }
  // sea / underworld radar centred on the player: island direction, caves, chests, foes, depth
  _radar() {
    const g = this.g, c = this.mctx, S = this.map.width, p = g.player.pos, R = g.region ? 40 : 160;
    const xy = (x, y) => [S / 2 + (x - p.x) / R * S / 2, S / 2 - (y - p.y) / R * S / 2];
    c.clearRect(0, 0, S, S);
    c.save(); c.beginPath(); c.arc(S / 2, S / 2, S / 2 - 2, 0, Math.PI * 2); c.clip();
    const D = g.ocean ? g.ocean.dark : 0;
    c.fillStyle = g.region ? 'rgba(14,10,24,0.85)' : `rgba(${(20 * (1 - D)) | 0},${(60 * (1 - D)) | 0},${(80 * (1 - D)) | 0},0.85)`; c.fillRect(0, 0, S, S);
    c.strokeStyle = 'rgba(255,255,255,0.12)'; c.lineWidth = 1;
    for (const k of [0.33, 0.66]) { c.beginPath(); c.arc(S / 2, S / 2, S / 2 * k, 0, Math.PI * 2); c.stroke(); }
    const dot = (x, y, col, r = 3) => { const [u, v] = xy(x, y); c.fillStyle = col; c.beginPath(); c.arc(u, v, r, 0, Math.PI * 2); c.fill(); };
    if (g.region) {
      for (const ch of g.region.chests) if (!ch.opened) dot(ch.pos.x, ch.pos.y, ch.kind === 'weapon' ? '#ffd35a' : '#8ff', ch.kind === 'weapon' ? 4.5 : 3);
      if (g.region.exit) dot(g.region.exit.x, g.region.exit.y, '#7cff8a', 4.5);
      if (g.region.ledge) dot(g.region.ledge.x, g.region.ledge.y, '#7cff8a', 4.5);
      for (const f of g.region.foes) if (f.alive) dot(f.pos.x, f.pos.y, '#ff5a4a', 2.5);
    } else {
      for (const cv of g.ocean.cavesNear(p, R * 1.1)) dot(cv.x, cv.y, '#5ff2ff', 4);
      for (const f of g.wild || []) if (f.alive) dot(f.pos.x, f.pos.y, '#ff5a4a', 2.5);
      // arrow back toward the island
      const a = Math.atan2(-p.y, -p.x), r = S / 2 - 12;
      const sp = g.items.shrinePos; if (sp) { const b = Math.atan2(sp.y - p.y, sp.x - p.x), r2 = S / 2 - 22; c.fillStyle = '#ffcc5a'; c.save(); c.translate(S / 2 + Math.cos(b) * r2, S / 2 - Math.sin(b) * r2); c.rotate(Math.PI / 4); c.fillRect(-4, -4, 8, 8); c.restore(); }
      c.fillStyle = '#ffe4a8'; c.beginPath(); c.arc(S / 2 + Math.cos(a) * r, S / 2 - Math.sin(a) * r, 5, 0, Math.PI * 2); c.fill();
    }
    c.translate(S / 2, S / 2); c.rotate(-g.player.visH * Math.PI / 180);
    c.fillStyle = '#fff4dc'; c.strokeStyle = '#1a0f1e'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(0, -9); c.lineTo(6, 6); c.lineTo(0, 3); c.lineTo(-6, 6); c.closePath(); c.fill(); c.stroke();
    c.restore();
    c.fillStyle = '#fff4dc'; c.font = '600 12px "Alegreya Sans", sans-serif'; c.textAlign = 'center';
    c.fillText(g.depthLabel(), S / 2, S - 8);
  }
}
const V0 = { x: 0, y: 0, z: 0 };
