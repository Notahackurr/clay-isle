// Inventory, weapons, crystal-gem currency, treasure chests, the summit Exchange Post (trade + craft) and cosmetics.
// Inventory, gems and opened chests persist in localStorage between runs.
import * as THREE from 'three';
import { C, height, rand, clamp, pathDist } from './core.js';
import { node, colorScale } from './assets.js';
import { RECIPES, nameOf } from './survival.js';
const keys = (list) => list.map(([k, t]) => `<span class="keys">${k.split(' ').map((x) => `<kbd>${x}</kbd>`).join('')} ${t}</span>`).join('');

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const KEY = 'clayIsle.save.v2';

export const ITEMS = {
  sword:     { slot: 'melee', name: 'Clay Sword', model: 'sword', dmg: 1, reach: 0, trail: [1, 0.95, 0.8] },
  csword:    { slot: 'melee', name: 'Crystal Sword', model: 'csword', dmg: 1.8, reach: 0.7, trail: [0.45, 1.1, 1.5] },
  crossbow:  { slot: 'ranged', name: 'Crossbow', model: 'crossbow', dmg: 2, cd: 0.42, speed: 62 },
  rcrossbow: { slot: 'ranged', name: 'Repeater Crossbow', model: 'rcrossbow', dmg: 3, cd: 0.2, speed: 80, multi: 3 },
  m4:        { slot: 'ranged', name: 'M4 Carbine', model: 'm4', dmg: 1.25, cd: 0.095, auto: true, hitscan: true },
  shovel:    { slot: 'tool', name: 'Shovel', model: 'shovel' },
  hat1:      { kind: 'hat', name: 'Diving Helmet', model: 'hat1' },
  hat2:      { kind: 'hat', name: 'Explorer Hat', model: 'hat2' },
  fur_frost: { kind: 'fur', name: 'Frost Fur', tint: [0.78, 0.92, 1.3] },
  fur_ember: { kind: 'fur', name: 'Ember Fur', tint: [1.3, 0.78, 0.62] },
  fur_moss:  { kind: 'fur', name: 'Moss Fur', tint: [0.8, 1.18, 0.74] },
  fur_night: { kind: 'fur', name: 'Midnight Fur', tint: [0.55, 0.55, 0.85] },
  fur_gold:  { kind: 'fur', name: 'Gilded Fur', tint: [1.4, 1.18, 0.6] },
  fur_dream: { kind: 'fur', name: 'Dreamfluff Fur', tint: [1.35, 0.86, 1.22] },
  fur_coral: { kind: 'fur', name: 'Coral Fur', tint: [1.3, 0.74, 0.7] },
  fur_abyss: { kind: 'fur', name: 'Abyssal Fur', tint: [0.5, 0.95, 0.92] },
  heart:     { kind: 'upgrade', name: 'Kiln Heart Shard (+1 heart)' },
};
export const SHOP = [
  ['rcrossbow', 18], ['csword', 24], ['m4', 36], ['heart', 15], ['hat1', 10], ['hat2', 8],
  ['fur_frost', 6], ['fur_ember', 6], ['fur_moss', 6], ['fur_night', 6], ['fur_gold', 12],
];
const MAZE_PRIZES = ['shovel', 'rcrossbow', 'csword', 'm4'];
const SLOTS = ['melee', 'ranged', 'tool'];

class GemPickup {
  constructor(items, pos, vel) {
    this.it = items; const g = items.g;
    this.root = node(g.W);
    g.assets.make('gem', this.root);
    this.root.position.copy(pos);
    this.vel = vel; this.t = 0; this.alive = true;
  }
  update(dt) {
    const g = this.it.g, p = g.player, c = p.pos.clone().add(V(0, 0, 1));
    this.t += dt;
    const d = c.clone().sub(this.root.position), L = d.length();
    if (this.t > 0.5 && L < 6) this.vel.lerp(d.normalize().multiplyScalar(14), 1 - Math.exp(-dt * 8));
    else { this.vel.z -= (p.state === 'swim' ? 2 : 14) * dt; this.vel.multiplyScalar(Math.exp(-dt * 1.5)); }
    this.root.position.addScaledVector(this.vel, dt);
    const gz = g.ground(this.root.position.x, this.root.position.y, this.root.position.z + 0.5);
    if (this.root.position.z < gz + 0.25) { this.root.position.z = gz + 0.25; this.vel.z = Math.abs(this.vel.z) * 0.3; this.vel.x *= 0.7; this.vel.y *= 0.7; }
    this.root.rotation.z = this.t * 4;
    if (this.t > 0.35 && L < 1.1) {
      this.alive = false; this.root.removeFromParent();
      this.it.addGems(1, true);
      g.fx.sparkle(this.root.position, [0.85, 0.4, 1.0], { n: 5, speed: 2 });
      return false;
    }
    if (this.t > 40) { this.alive = false; this.root.removeFromParent(); return false; }
    return true;
  }
}

export class Items {
  constructor(game) {
    this.g = game;
    this.s = { gems: 0, own: ['sword', 'crossbow'], equip: { melee: 'sword', ranged: 'crossbow', tool: null, hat: null, fur: null }, opened: [], hearts: 0, prizes: 0 };
    try { const d = JSON.parse(localStorage.getItem(KEY) || 'null'); if (d) Object.assign(this.s, d, { equip: Object.assign(this.s.equip, d.equip || {}) }); } catch (e) { /* fresh save */ }
    this.slot = 'melee'; this.pickups = [];
    this._dom();
    this.shopOpen = false; this.sel = 0;
  }
  save() { try { localStorage.setItem(KEY, JSON.stringify(this.s)); } catch (e) { /* private mode */ } }
  has(id) { return this.s.own.includes(id); }
  melee() { return ITEMS[this.s.equip.melee] || ITEMS.sword; }
  ranged() { return ITEMS[this.s.equip.ranged] || ITEMS.crossbow; }
  tool() { return this.slot === 'tool' && this.has('shovel') ? ITEMS.shovel : null; }
  isOpened(id) { return this.s.opened.includes(id); }
  maxHp() { return C.PLAYER.max_hp + 2 * this.s.hearts; }

  grant(id, announce = true) {
    if (!this.has(id)) this.s.own.push(id);
    const it = ITEMS[id];
    if (it.slot) { this.s.equip[it.slot] = id; if (it.slot === 'tool') this.s.equip.tool = id; this.select(it.slot); }
    else if (it.kind === 'hat' || it.kind === 'fur') { this.s.equip[it.kind] = id; this.g.player.applyCosmetics(); }
    this.save(); this.g.player.refreshWeapons(); this._hud();
    if (announce) {
      const tips = {
        shovel: this.g.touch ? 'Shovel slot, then DIG on dry land.' : 'Slot 3, then click on dry land to dig.',
        rcrossbow: 'Three bolts per shot. Ranged slot (2).',
        csword: 'More damage, longer reach. Blade slot (1).',
        m4: 'Automatic. Ranged slot (2).',
      };
      this.g.banner(it.name, tips[id] || 'Equipped', 3);
    }
  }
  addGems(n, quiet = false) {
    this.s.gems += n; this.save(); this._hud();
    if (!quiet) this.g.survival?.toast(`+${n} crystal gem${n > 1 ? 's' : ''}`, [0.75, 0.95, 1]);
    this.g.audio.play('heart', 0.35, 1.6 + Math.random() * 0.3);
    this.gemPop = 1;
  }
  dropGem(pos, n = 1) {
    for (let i = 0; i < n; i++) this.pickups.push(new GemPickup(this, V(pos.x, pos.y, pos.z + 0.3), V(rand(-2.5, 2.5), rand(-2.5, 2.5), rand(4, 7))));
  }
  openChest(c) {
    const g = this.g;
    this.s.opened.push(c.id); this.save();
    g.audio.play('chime', 0.9); g.fx.sparkle(c.pos.clone().add(V(0, 0, 1)), [1, 0.85, 0.4], { n: 30, speed: 6 });
    g.camrig.shake(0.15);
    if (c.kind === 'weapon') {
      const next = MAZE_PRIZES.find((id) => !this.has(id));
      if (next) { this.grant(next); this.s.prizes++; this.save(); }
      else { this.dropGem(c.pos, 14); g.banner('Crystal', 'Spend it at the Exchange Post on the summit.', 3); }
      this.dropGem(c.pos, 4);
      g.survival?.chestLoot(c.kind);
    } else if (c.kind === 'pearl') {
      this.s.pearls = (this.s.pearls || 0) + 1;
      const n = this.s.pearls % 3;
      if (n === 0) { this.s.hearts++; g.player.heal(99); g.banner('A heart grows', 'Three sunken pearls. Your health rises.', 3); }
      else g.banner('Sunken pearl', `${n} of 3 toward a new heart`, 2.4);
      this.save(); this._hud?.();
      this.dropGem(c.pos, 6 + Math.floor(Math.random() * 5));
      g.survival?.chestLoot(c.kind);
    } else {
      const layer = g.region?.layer || 0;
      this.dropGem(c.pos, 4 + Math.floor(Math.random() * 5) + layer * 2);
      g.survival?.chestLoot(c.kind);
    }
  }

  // equipment
  select(slot) {
    if (slot === 'tool' && !this.has('shovel')) { this.g.banner('', 'No tool. Search the sea caves.', 1.4, true); return; }
    if (this.slot === slot) this.cycle(slot);
    this.slot = slot; this.g.player.refreshWeapons(); this._hud(); this.g.audio.play('click', 0.5);
  }
  cycle(slot) {
    const own = this.s.own.filter((id) => ITEMS[id].slot === slot);
    if (own.length < 2) return;
    const i = own.indexOf(this.s.equip[slot]);
    this.s.equip[slot] = own[(i + 1) % own.length]; this.save();
    this.g.survival?.toast(ITEMS[this.s.equip[slot]].name, [1, 0.9, 0.6]);
  }
  step(dir) { const i = SLOTS.indexOf(this.slot); let j = (i + dir + 3) % 3; if (SLOTS[j] === 'tool' && !this.has('shovel')) j = (j + dir + 3) % 3; this.slot = SLOTS[j]; this.g.player.refreshWeapons(); this._hud(); }

  // shrine shop
  placeShrine() {
    const g = this.g;
    let best = null;
    for (let a = 0; a < 360; a += 15) {
      if (Math.abs(((a - 45) % 90 + 90) % 90 - 45) < 20) continue;   // between the seal monoliths
      const r = C.SEAL_R + 4.5, x = Math.cos(a * Math.PI / 180) * r, y = Math.sin(a * Math.PI / 180) * r, h = height(x, y);
      if (pathDist(x, y) < 2.5) continue;
      if (!best || h > best[2]) best = [x, y, h];
    }
    const [x, y, z] = best;
    this.shrinePos = V(x, y, z);
    this.shrine = g.assets.make('shrine', g.W, [x, y, z - 0.1], Math.atan2(-x, y) * 180 / Math.PI + 180);
    g.world.col.add(x, y, 1.3, 'shrine');
    g.atmo.addLantern([x, y, z + 3.2]);
  }
  nearShrine() { const p = this.g.player.pos, s = this.shrinePos; return s && Math.hypot(p.x - s.x, p.y - s.y) < 3.4 && Math.abs(p.z - s.z) < 3; }
  prompt() { return this.nearShrine() ? 'Exchange Post: trade and craft' : null; }
  interact() { if (!this.nearShrine()) return false; this.openShop(); return true; }
  openShop() {
    this.shopOpen = true; this.g.mode = 'shop'; this.g.controls.capture(false); this.sel = 0; this.tab = this.tab || 0; this._shop(); this.shopEl.style.display = 'flex'; document.body.classList.add('bagopen'); this.g.pip?.hush?.();
    this.g.audio.play('ok', 0.6);
  }
  closeShop() { this.shopOpen = false; this.shopEl.style.display = 'none'; document.body.classList.remove('bagopen'); this.g.mode = 'play'; if (!this.g.touch) this.g.renderer.domElement.requestPointerLock?.(); }
  _list() { return this.tab === 1 ? RECIPES : SHOP; }
  act(i) {
    if (this.tab !== 1) return this.buy(i);
    this.shopMsg = this.g.survival.craft(RECIPES[i]); this._hud(); this._shop();
  }
  buy(i) {
    const [id, cost] = SHOP[i], it = ITEMS[id];
    const owned = it.kind === 'upgrade' ? this.s.hearts >= 3 : this.has(id);
    if (owned && it.kind !== 'upgrade') {           // owned cosmetics toggle, owned weapons equip
      if (it.kind === 'hat' || it.kind === 'fur') { this.s.equip[it.kind] = this.s.equip[it.kind] === id ? null : id; this.g.player.applyCosmetics(); }
      else { this.s.equip[it.slot] = id; this.g.player.refreshWeapons(); }
      this.save(); this._shop(); this.g.audio.play('click', 0.6); return;
    }
    if (owned) { this.g.audio.play('bad', 0.6); return; }
    if (this.s.gems < cost) { this.g.audio.play('bad', 0.7); this.shopMsg = 'Not enough gems. Chests hide in the sea caves and the chasms.'; this._shop(); return; }
    this.s.gems -= cost;
    if (it.kind === 'upgrade') { this.s.hearts++; this.g.player.heal(99); this.save(); this.shopMsg = 'Your clay heart grows stronger.'; }
    else { this.grant(id, false); this.shopMsg = `${it.name} is yours.`; }
    this.save(); this._hud(); this._shop();
    this.g.audio.play('chime', 0.8); this.g.atmo.flash(0.2);
  }
  shopInput(inp) {
    const n = this._list().length;
    if (inp.pressed.has('up')) { this.sel = (this.sel + n - 1) % n; this._shop(); }
    if (inp.pressed.has('down')) { this.sel = (this.sel + 1) % n; this._shop(); }
    if (inp.pressed.has('prev') || inp.pressed.has('next')) { this.tab = 1 - this.tab; this.sel = 0; this._shop(); }
    if (inp.pressed.has('jump') || inp.pressed.has('interact') || inp.pressed.has('start')) this.act(this.sel);
    if (inp.pressed.has('roll') || inp.pressed.has('pause')) this.closeShop();
  }

  // DOM
  _dom() {
    const hud = document.getElementById('hud');
    this.gemEl = document.createElement('div'); this.gemEl.id = 'gems'; this.gemEl.className = 'txt play-only';
    document.getElementById('tl').appendChild(this.gemEl);
    this.bar = document.createElement('div'); this.bar.id = 'hotbar'; this.bar.className = 'play-only';
    hud.appendChild(this.bar);
    this.slotEls = SLOTS.map((s, i) => {
      const d = document.createElement('div'); d.className = 'slot'; d.dataset.slot = s;
      d.innerHTML = `<b>${i + 1}</b><span></span>`;
      const tap = (e) => { e.preventDefault(); e.stopPropagation(); this.select(s); };
      d.addEventListener('touchstart', tap, { passive: false }); d.addEventListener('mousedown', tap);
      this.bar.appendChild(d); return d;
    });
    this.shopEl = document.createElement('div'); this.shopEl.id = 'shop';
    document.body.appendChild(this.shopEl);
    this.shopEl.addEventListener('click', (e) => {
      const tb = e.target.closest('[data-tab]'); if (tb) { this.tab = +tb.dataset.tab; this.sel = 0; this._shop(); return; }
      const row = e.target.closest('[data-i]'); if (row) { this.sel = +row.dataset.i; this.act(this.sel); }
      if (e.target.closest('.close')) this.closeShop();
    });
    addEventListener('keydown', (e) => {
      if (!this.shopOpen) {
        if (this.g.mode === 'play' && !this.g.hud?.dbgOn && ['Digit1', 'Digit2', 'Digit3'].includes(e.code)) this.select(SLOTS[+e.code.slice(5) - 1]);
        return;
      }
      const n = this._list().length;
      if (e.code === 'ArrowUp' || e.code === 'KeyW') { this.sel = (this.sel + n - 1) % n; this._shop(); }
      else if (e.code === 'ArrowDown' || e.code === 'KeyS') { this.sel = (this.sel + 1) % n; this._shop(); }
      else if (['ArrowLeft', 'ArrowRight', 'KeyA', 'KeyD', 'Tab'].includes(e.code)) { this.tab = 1 - this.tab; this.sel = 0; this._shop(); }
      else if (e.code === 'Enter' || e.code === 'Space') this.act(this.sel);
      else if (e.code === 'Escape' || e.code === 'KeyE') this.closeShop();
      e.preventDefault(); e.stopImmediatePropagation();
    }, true);
    addEventListener('wheel', (e) => { if (this.g.mode === 'play' && !this.g.touch) this.step(e.deltaY > 0 ? 1 : -1); });
    this._hud();
  }
  _hud() {
    this.gemEl.innerHTML = `<i class="gem"></i>${this.s.gems}`;
    SLOTS.forEach((s, i) => {
      const el = this.slotEls[i], id = s === 'tool' ? (this.has('shovel') ? 'shovel' : null) : this.s.equip[s];
      el.querySelector('span').textContent = id ? ITEMS[id].name.replace('Repeater ', 'Rep. ') : '';
      el.classList.toggle('on', this.slot === s); el.classList.toggle('empty', !id);
    });
    const ab = document.querySelector('[data-btn=attack]');
    if (ab) ab.textContent = this.slot === 'tool' ? 'DIG' : this.slot === 'ranged' ? 'FIRE' : 'SLASH';
  }
  _shop() {
    const tabs = `<div class="tabs"><div class="tab${this.tab !== 1 ? ' on' : ''}" data-tab="0">Trade</div><div class="tab${this.tab === 1 ? ' on' : ''}" data-tab="1">Craft</div></div>`;
    const S = this.g.survival;
    if (this.tab === 1 && S) {
      const rows = RECIPES.map((r, i) => {
        const ok = S.canCraft(r), owned = ITEMS[r.out] && this.has(r.out);
        const need = Object.entries(r.need).map(([id, n]) => `<b class="${S.count(id) >= n ? 'ok' : 'no'}">${nameOf(id)} ${S.count(id)}/${n}</b>`).join(' ');
        const have = !ITEMS[r.out] ? ` (have ${S.count(r.out)})` : '';
        return `<div class="row${i === this.sel ? ' sel' : ''}${owned ? ' own' : ''}${!ok && !owned ? ' poor' : ''}" data-i="${i}"><span>${nameOf(r.out)}${have}<small>${need}</small></span><em>${owned ? 'OWNED' : ok ? 'CRAFT' : 'NEED MORE'}</em></div>`;
      }).join('');
      this.shopEl.innerHTML = `<div class="panel"><div class="ttl txt">Exchange Post</div><div class="sub">Bring materials, leave with something useful</div>${tabs}
        <div class="rows">${rows}</div><div class="msg">${this.shopMsg || (this.g.touch ? 'Tap a recipe to craft it.' : keys([['A D', 'Tabs'], ['W S', 'Choose'], ['Enter', 'Craft'], ['Esc', 'Leave']]))}</div><div class="close btnx">LEAVE</div></div>`;
      this.shopMsg = '';
      return;
    }
    const rows = SHOP.map(([id, cost], i) => {
      const it = ITEMS[id], up = it.kind === 'upgrade';
      const owned = up ? this.s.hearts >= 3 : this.has(id);
      const on = (it.kind === 'hat' || it.kind === 'fur') ? this.s.equip[it.kind] === id : it.slot ? this.s.equip[it.slot] === id : false;
      const tag = up ? (owned ? 'MAX' : `${cost} <i class="gem"></i> ${this.s.hearts}/3`) : owned ? (on ? 'EQUIPPED' : (it.kind ? 'WEAR' : 'EQUIP')) : `${cost} <i class="gem"></i>`;
      return `<div class="row${i === this.sel ? ' sel' : ''}${owned ? ' own' : ''}${!owned && this.s.gems < cost ? ' poor' : ''}" data-i="${i}"><span>${it.name}</span><em>${tag}</em></div>`;
    }).join('');
    this.shopEl.innerHTML = `<div class="panel"><div class="ttl txt">Exchange Post</div><div class="sub">Gear and finery, paid in crystal gems. You have <b>${this.s.gems} <i class="gem"></i></b></div>${tabs}
      <div class="rows">${rows}</div><div class="msg">${this.shopMsg || (this.g.touch ? 'Tap an item to buy or equip it.' : keys([['A D', 'Tabs'], ['W S', 'Choose'], ['Enter', 'Buy or equip'], ['Esc', 'Leave']]))}</div><div class="close btnx">LEAVE</div></div>`;
    this.shopMsg = '';
  }
  update(dt) {
    this.pickups = this.pickups.filter((p) => p.update(dt));
    this.gemPop = Math.max(0, (this.gemPop || 0) - dt * 3);
    this.gemEl.style.transform = `scale(${1 + 0.25 * this.gemPop})`;
  }
  clearPickups() { for (const p of this.pickups) p.root.removeFromParent(); this.pickups = []; }
}
