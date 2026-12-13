// Title, pause and results screens: a proper menu with focusable buttons, Controls and Settings panes, and
// keyboard / mouse / gamepad navigation with soft UI blips. Settings persist between visits.
import { C } from './core.js';

const KEY = 'clayisle.settings.v2';   // v2: drops any resolution saved by the first build of that option
export const SETTINGS = { music: 0.45, sfx: 0.8, look: 1, invert: false, res: 'auto' };
const RES = [['auto', 'Auto'], [540, '540p'], [720, '720p'], [1080, '1080p'], [1440, '1440p'], ['native', 'Native']];
try { Object.assign(SETTINGS, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { /* defaults */ }
const saveSettings = () => { try { localStorage.setItem(KEY, JSON.stringify(SETTINGS)); } catch (e) { /* private mode */ } };

const CONTROLS_PC = [
  ['WASD', 'Move'], ['Mouse', 'Look'], ['Space', 'Jump'], ['Shift', 'Sprint'], ['Ctrl', 'Roll'],
  ['Click', 'Slash (x3 combo)'], ['Jump + Click', 'Ground slam'], ['Right click', 'Aim crossbow'], ['R', 'Quick shot'],
  ['Q', 'Lock on'], ['E', 'Interact / dig'], ['1 2 3', 'Blade / ranged / tool'], ['V', 'Ask Pip'], ['I', 'Bag'], ['H', 'Eat'],
  ['T', 'Teleport out'], ['Space / Ctrl', 'Swim up / dive'], ['Esc', 'Pause'],
];
const CONTROLS_TOUCH = [
  ['Left thumb', 'Move (edge to sprint)'], ['Right thumb', 'Drag to look, tap to slash'], ['SLASH x3', 'Combo'], ['JUMP, SLASH', 'Ground slam'],
  ['AIM, SLASH', 'Fire crossbow'], ['Pip chip', 'Ask Pip'], ['BAG / EAT', 'Bag and quick-eat'], ['UP / DOWN', 'Swim rise / dive'],
];
const CONTROLS_PAD = [['A', 'Jump'], ['B', 'Roll'], ['X', 'Slash'], ['Y', 'Shoot'], ['LB / RB', 'Lock on'], ['RT', 'Slash'], ['LT', 'Aim'], ['D-pad up', 'Ask Pip'], ['D-pad ◀ ▶', 'Switch item'], ['Start', 'Pause']];

export class Menu {
  constructor(game) {
    this.g = game; this.el = document.getElementById('screen'); this.kind = null; this.items = []; this.sel = 0; this.pane = null; this.confirm = null;
    this.apply();
    addEventListener('keydown', (e) => this._key(e));
  }
  apply() {
    const g = this.g;
    if (g.audio) { g.audio.vol.music = SETTINGS.music; g.audio.vol.sfx = SETTINGS.sfx; }
    if (g.controls) { g.controls.mouseSens = 0.16 * SETTINGS.look; g.controls.touchSens = 0.32 * SETTINGS.look; }
    g.invertY = SETTINGS.invert;
    g.setRes?.(SETTINGS.res);
  }
  get open() { return this.el.style.display === 'flex'; }

  // screens
  title() {
    this.kind = 'title'; this.pane = null;
    const word = (w, d0) => [...w].map((ch, i) => `<i style="animation-delay:${(d0 + i * 0.07).toFixed(2)}s">${ch}</i>`).join('');
    this._show('title', `
      <div class="logo"><div class="l1">${word('Clay', 0.2)}</div><div class="l2">${word('Isle', 0.55)}</div></div>
      <div class="press">${this.g.touch ? 'Tap to begin' : 'Press Enter'}</div>`);
    this.items = [];
  }
  pause() {
    this.kind = 'pause'; this.pane = null; this.confirm = null;
    const g = this.g, relics = C.RELICS.map(([k, icon]) => `<img class="${g.relics.includes(k) ? 'got' : ''}" src="data/${icon}.png">`).join('');
    this._show('pause', `
      <div class="panel">
        <div class="ph"><h1>Paused</h1><div class="stats"><span class="rel">${relics}</span><span>${g.relics.length} / 5</span><span>Time ${g._fmt(g.playTime)}</span><span><i class="gem"></i> ${g.items.s.gems}</span></div></div>
        <div class="cols"><nav></nav><section class="pane"></section></div>
      </div>`);
    this._nav([['Resume', () => g.pause(false)], ['Controls', () => this._pane('controls')], ['Settings', () => this._pane('settings')], ['Restart', () => this._restart()]]);
    this._pane(null);
  }
  win(stats) {
    this.kind = 'win'; this.pane = null;
    this._show('win', `
      <div class="panel">
        <div class="ph"><h1>Extracted</h1><div class="stats"><span>Five of five relics</span></div></div>
        <div class="tally">${stats.map(([k, v], i) => `<div style="animation-delay:${0.3 + i * 0.25}s"><span>${k}</span><b>${v}</b></div>`).join('')}</div>
        <nav class="row"></nav>
      </div>`);
    this._nav([['Play again', () => location.reload()]]);
  }
  hide() { this.el.style.display = 'none'; this.kind = null; document.body.classList.remove('menu'); }
  _show(kind, html) {
    this.el.className = 'screen ' + kind; this.el.innerHTML = html; this.el.style.display = 'flex';
    document.body.classList.add('menu');
  }
  _nav(list) {
    const nav = this.el.querySelector('nav'); nav.innerHTML = '';
    this.navItems = list.map(([label, act], i) => {
      const b = document.createElement('button'); b.className = 'mbtn'; b.textContent = label; nav.appendChild(b);
      b.addEventListener('mouseenter', () => { if (!this.pane) this._focus(i); });
      b.addEventListener('click', (e) => { e.stopPropagation(); this.g.audio.ui?.('ok'); act(); });
      return { el: b, act };
    });
    this.items = this.navItems; this.sel = 0; this._focus(0, true);
  }
  _focus(i, quiet) {
    if (!this.items.length) return;
    i = (i + this.items.length) % this.items.length;
    if (i !== this.sel && !quiet) this.g.audio.ui?.('move');
    this.sel = i; this.items.forEach((it, k) => it.el.classList.toggle('sel', k === i));
  }

  // pause panes
  _pane(which) {
    const P = this.el.querySelector('.pane'); if (!P) return;
    this.pane = which; this.confirm = null;
    this.navItems.forEach((it, k) => it.el.classList.toggle('open', (which === 'controls' && k === 1) || (which === 'settings' && k === 2)));
    if (!which) {
      const tip = this.g.pip ? this.g.pip.explain()[0] : '';
      P.innerHTML = `<div class="tip"><div class="frogface"></div><div><b>Pip says</b><p>${tip}</p></div></div>`;
      this.items = this.navItems; this._focus(this.sel, true); return;
    }
    if (which === 'controls') {
      const list = this.g.touch ? CONTROLS_TOUCH : CONTROLS_PC;
      P.innerHTML = `<div class="ctl">${list.map(([k, v]) => `<div><kbd>${k}</kbd><span>${v}</span></div>`).join('')}</div>` +
        (this.g.touch ? '' : `<h3>Gamepad</h3><div class="ctl pad">${CONTROLS_PAD.map(([k, v]) => `<div><kbd>${k}</kbd><span>${v}</span></div>`).join('')}</div>`);
      this.items = this.navItems; this._focus(1, true); return;
    }
    // settings: sliders and a toggle, focusable in place of the nav
    const rows = [
      ['music', 'Music', 0, 1, 0.05], ['sfx', 'Sound effects', 0, 1, 0.05], ['look', 'Camera speed', 0.4, 2, 0.1], ['invert', 'Invert camera Y'], ['res', 'Resolution', 'choice'],
    ];
    P.innerHTML = '<div class="set"></div><div class="hintline"><span class="keys"><kbd>‹</kbd><kbd>›</kbd> Adjust</span><span class="keys"><kbd>Esc</kbd> Back</span></div>';
    const S = P.querySelector('.set');
    this.items = rows.map(([key, label, lo, hi, st], i) => {
      const r = document.createElement('div'); r.className = 'srow'; S.appendChild(r);
      if (lo === 'choice') {
        r.innerHTML = `<span>${label}</span><div class="opt"><button>◀</button><b></b><button>▶</button></div>`;
        const [l, out, rr] = r.querySelectorAll('.opt > *');
        const sync = () => { const e = RES.find(([v]) => v === SETTINGS.res) || RES[0]; out.textContent = e[1]; };
        const step = (d) => { const k = Math.max(0, RES.findIndex(([v]) => v === SETTINGS.res)); SETTINGS.res = RES[(k + d + RES.length) % RES.length][0]; sync(); this._commit(); };
        l.addEventListener('click', (e) => { e.stopPropagation(); step(-1); }); rr.addEventListener('click', (e) => { e.stopPropagation(); step(1); });
        r.addEventListener('mouseenter', () => this._focus(i));
        sync();
        return { el: r, act: () => step(1), adj: (d) => step(d) };
      }
      if (lo == null) {
        r.innerHTML = `<span>${label}</span><button class="tog"></button>`;
        const b = r.querySelector('.tog'), sync = () => { b.textContent = SETTINGS[key] ? 'On' : 'Off'; b.classList.toggle('on', !!SETTINGS[key]); };
        const flip = () => { SETTINGS[key] = !SETTINGS[key]; sync(); this._commit(); };
        sync(); b.addEventListener('click', (e) => { e.stopPropagation(); flip(); });
        r.addEventListener('mouseenter', () => this._focus(i));
        return { el: r, act: flip, adj: flip };
      }
      r.innerHTML = `<span>${label}</span><input type="range" min="${lo}" max="${hi}" step="${st}"><b></b>`;
      const inp = r.querySelector('input'), out = r.querySelector('b'), sync = () => { inp.value = SETTINGS[key]; out.textContent = key === 'look' ? SETTINGS[key].toFixed(1) + '×' : Math.round(SETTINGS[key] * 100) + '%'; inp.style.setProperty('--k', ((SETTINGS[key] - lo) / (hi - lo) * 100) + '%'); };
      inp.addEventListener('input', () => { SETTINGS[key] = +inp.value; sync(); this._commit(); });
      inp.addEventListener('click', (e) => e.stopPropagation());
      r.addEventListener('mouseenter', () => this._focus(i));
      sync();
      return { el: r, act: () => {}, adj: (d) => { SETTINGS[key] = Math.min(hi, Math.max(lo, +(SETTINGS[key] + d * st).toFixed(2))); sync(); this._commit(); } };
    });
    this.navItems.forEach((it) => it.el.classList.remove('sel'));
    this.sel = -1; this._focus(0, true);
  }
  _commit() { this.apply(); saveSettings(); this.g.audio.ui?.('tick'); }
  _restart() {
    const b = this.navItems[3].el;
    if (this.confirm === 'restart') { location.reload(); return; }
    this.confirm = 'restart'; b.textContent = 'Sure? Press again'; b.classList.add('warn');
    setTimeout(() => { if (this.confirm === 'restart') { this.confirm = null; b.textContent = 'Restart'; b.classList.remove('warn'); } }, 3000);
  }
  // Esc / B: leave a pane first; returns true if it did
  back() {
    if (this.kind === 'pause' && this.pane) { this.g.audio.ui?.('back'); const k = this.pane === 'settings' ? 2 : 1; this._pane(null); this._focus(k, true); return true; }
    return false;
  }

  // input
  _key(e) {
    if (!this.open || !this.items.length) return;
    const c = e.code;
    if (c === 'ArrowUp' || c === 'KeyW') { this._focus(this.sel - 1); e.preventDefault(); }
    else if (c === 'ArrowDown' || c === 'KeyS') { this._focus(this.sel + 1); e.preventDefault(); }
    else if (c === 'ArrowLeft' || c === 'KeyA') this.items[this.sel]?.adj?.(-1);
    else if (c === 'ArrowRight' || c === 'KeyD') this.items[this.sel]?.adj?.(1);
    else if (c === 'Enter') { e.preventDefault(); this._activate(); }   // Space arrives as 'jump' through pad()
    else if (c === 'Backspace') this.back();
  }
  _activate() { const it = this.items[this.sel]; if (!it) return; this.g.audio.ui?.('ok'); it.act(); }
  // gamepad, polled from the game loop while a menu is up
  pad(inp) {
    if (!this.open || !this.items.length) return;
    if (inp.pressed.has('up')) this._focus(this.sel - 1);
    if (inp.pressed.has('down')) this._focus(this.sel + 1);
    if (inp.pressed.has('prev')) this.items[this.sel]?.adj?.(-1);
    if (inp.pressed.has('next')) this.items[this.sel]?.adj?.(1);
    if (inp.pressed.has('jump')) this._activate();
    if (inp.pressed.has('roll') && !this.back() && this.kind === 'pause') this.g.pause(false);
  }
}
