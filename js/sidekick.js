// Pip: a little winged clay frog who flies at your shoulder. Call him (V) and he explains whatever you're in the
// middle of, in a sing-song synthetic voice; he also chirps the small asides the game used to print across the screen.
import * as THREE from 'three';
import { C, clamp, ss, rand, lerp, TAU } from './core.js';
import { lumpySphere } from './fx.js';
import { toonify } from './look.js';

const clayMaterial = (c, rough = 0.85) => toonify(new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(...c), roughness: rough, metalness: 0 }), { weave: 0.1, scale: 1 / 0.12, fade: false });

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const RAD = Math.PI / 180;

function buildFrog(parent) {
  const root = new THREE.Group(); parent.add(root);
  const body = new THREE.Group(); root.add(body);
  const green = clayMaterial([0.13, 0.5, 0.1], 0.7), belly = clayMaterial([0.72, 0.85, 0.32], 0.8);
  const white = clayMaterial([1, 0.99, 0.95], 0.6), black = clayMaterial([0.04, 0.03, 0.05], 0.4), pink = clayMaterial([1.0, 0.5, 0.6], 0.8);
  const mouthM = clayMaterial([0.3, 0.04, 0.08], 0.9), leafM = clayMaterial([0.9, 0.4, 0.08], 0.85);
  const add = (geo, m, x, y, z, sx = 1, sy = 1, sz = 1, par = body) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.scale.set(sx, sy, sz); par.add(o); return o; };
  add(lumpySphere(0.16, 0.06, 4, 16, 12), green, 0, 0, 0, 1.05, 1, 0.82);
  add(new THREE.SphereGeometry(0.12, 14, 10), belly, 0.075, 0, -0.035, 0.75, 0.95, 0.72);
  const eyes = [];
  for (const s of [-1, 1]) {
    add(new THREE.SphereGeometry(0.062, 12, 9), green, 0.05, s * 0.078, 0.105);
    const lid = new THREE.Group(); lid.position.set(0.085, s * 0.078, 0.125); body.add(lid);
    add(new THREE.SphereGeometry(0.046, 12, 9), white, 0, 0, 0, 1, 1, 1, lid);
    const pup = add(new THREE.SphereGeometry(0.024, 10, 8), black, 0.036, 0, 0.004, 1, 1, 1, lid);
    add(new THREE.SphereGeometry(0.009, 6, 5), white, 0.054, -0.008, 0.02, 1, 1, 1, lid);
    eyes.push({ lid, pup });
    add(new THREE.SphereGeometry(0.03, 10, 8), pink, 0.12, s * 0.105, 0.0, 0.4, 1, 0.75);
  }
  const mouth = add(new THREE.SphereGeometry(0.05, 12, 8), mouthM, 0.148, 0, 0.012, 0.35, 1.5, 0.2);
  // a little autumn leaf for a cap
  const leaf = add(new THREE.SphereGeometry(0.07, 10, 6), leafM, -0.01, 0.02, 0.15, 1, 0.55, 0.12); leaf.rotation.set(0.3, -0.4, 0.6);
  const legs = [];
  const lg = new THREE.CapsuleGeometry(0.022, 0.07, 4, 8);
  for (const [x, y] of [[0.06, 0.08], [0.06, -0.08], [-0.07, 0.09], [-0.07, -0.09]]) { const l = add(lg, green, x, y, -0.11); l.rotation.x = Math.sign(y) * 0.4; legs.push(l); }
  // two pairs of glassy wings
  const wingM = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.75, 1.0, 1.15), transparent: true, opacity: 0.42, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
  const wg = new THREE.CircleGeometry(0.16, 18).scale(1, 0.36, 1).translate(0, 0.16, 0);
  const wings = [];
  for (const s of [-1, 1]) for (const k of [0, 1]) {
    const piv = new THREE.Group(); piv.position.set(-0.03 - k * 0.04, s * 0.05, 0.11); body.add(piv);
    const w = new THREE.Mesh(wg, wingM); w.rotation.z = s > 0 ? 0.35 + k * 0.5 : Math.PI - 0.35 - k * 0.5; piv.add(w); wings.push({ piv, s, k });
  }
  // a soft glow so he can be found in the dark
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const cx = cv.getContext('2d'), gr = cx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  cx.fillStyle = gr; cx.fillRect(0, 0, 64, 64);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), color: new THREE.Color(0.5, 1.0, 0.55), transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
  halo.scale.setScalar(0.6); halo.renderOrder = -1;
  root.add(halo);
  root.traverse((o) => { if (o.isMesh) o.castShadow = false; });
  return { root, body, eyes, mouth, wings, legs, halo };
}

export class Sidekick {
  constructor(game) {
    this.g = game;
    this.F = buildFrog(game.W);
    this.F.root.scale.setScalar(1.12);
    this.pos = V(0, 70, 4); this.vel = V(); this.t = 0; this.yaw = 0; this.blinkT = 2;
    this.talk = null; this.queue = []; this.fresh = false; this.key = ''; this.chirpCd = 8; this.loopT = 0; this.tipI = 0;
    this._dom();
  }
  _dom() {
    const hud = document.getElementById('hud');
    this.box = document.createElement('div'); this.box.id = 'pip-box';
    this.box.innerHTML = '<div class="face frogface"></div><div class="who txt">Pip</div><div class="say"></div><div class="more"></div>';
    hud.appendChild(this.box);
    this.sayEl = this.box.querySelector('.say'); this.moreEl = this.box.querySelector('.more');
    this.btn = document.createElement('button'); this.btn.id = 'pipbtn'; this.btn.className = 'play-only';
    this.btn.innerHTML = '<i class="frogface"></i><span>Pip</span><kbd>V</kbd>';
    const go = (e) => { e.preventDefault(); e.stopPropagation(); this.call(); };
    this.btn.addEventListener('click', go); this.btn.addEventListener('touchstart', go, { passive: false });
    hud.appendChild(this.btn);
    this.box.addEventListener('click', (e) => { e.stopPropagation(); this.call(); });
  }

  // ---------------------------------------------------------------- what's going on, in Pip's words
  _scenario() {
    const g = this.g, S = g.survival, R = g.region, p = g.player;
    if (S?.dark) return 'dark';
    if (S?.under && S.o2 < 30) return 'air';
    if (R?.kind === 'chasm' && S && S.batt < 25) return 'batt';
    if (S?.tripT > 0) return 'trip';
    if (p && p.hp <= 3) return 'hungry';
    if (R) return R.kind + (R.layer || '') + (R.easy ? 'e' : '');
    const act = g.trials.find((t) => t.state === 'active'); if (act) return 'trial' + act.key;
    if (g.bossState === 'fight') return 'boss';
    return 'island' + g.relics.length + g.extraction.state + (g.summit.open ? 'o' : '');
  }
  explain() {
    const g = this.g, S = g.survival, R = g.region, p = g.player, it = g.items;
    const sc = this._scenario(), L = [];
    const food = S ? S.foodCount() : 0, key = (k, t) => (g.touch ? t : k);
    if (sc === 'dark') return ['Eek, it\'s pitch black! The dark eats frogs AND deer!', `Grab a glowing battery cell, or ${key('press T', 'tap Teleport out')} to get us out, quick!`];
    if (sc === 'air') return ['You\'re running out of air!', 'Swim through the shiny bubbles, or kick up to the surface. Vent bubbles work too!'];
    if (sc === 'batt') return [`Your lamp is at ${Math.round(S.batt)} percent and fading.`, 'Battery cells glow yellow on the ledges. I put markers on them! You can also craft spares at the Exchange Post.'];
    if (sc === 'trip') return ['Whoaaa, everything\'s pink and fluffy!', `That's the shroom mist. It lasts about ${Math.ceil(S.tripT)} more seconds.`, 'All the glittery bits are real ingredients. Grab them before they fade!'];
    if (sc === 'hungry') return food ? ['Your hearts are running low.', `You've got ${food} food in the bag. ${key('Press H', 'Tap EAT')} to munch something!`] : ['Your hearts are running low and the bag is empty.', 'Sunfruit grows by the trees, fish swim in the sea, shrooms hide in caves. Crabs and beetles are edible too!'];
    if (R?.kind === 'maze') {
      if (R.easy && R.chests.some((c) => !c.opened)) return ['A nice gentle cave, this one.', 'Follow the glow to the chest at the end. I just know there\'s a shovel in it!', `Mind your air bar, and ${key('press T', 'tap Teleport out')} whenever you want out.`];
      L.push(R.objective().replace(/^[^:]*: ?/, (m) => m) + '.');
      L.push('Grab bubbles to keep breathing. The diamond markers show every chest in here.');
      L.push(`Pink shrooms grow on the cave floor. And ${key('T', 'Teleport out')} takes us home anytime.`);
      return L;
    }
    if (R?.kind === 'chasm') {
      const how = { spiral: 'Hop down the glowing mushroom caps', grove: 'Pick a way down through the fungus grove', pillars: 'Cross the stone arches and spiral down the pillars', trail: 'Follow the trail cut into the wall' }[R.route];
      L.push(`Chasm layer ${R.layer}! ${R.flavor()}`);
      L.push(it.has('shovel') ? `${how}, then dig into the floor to go even deeper.` : `${how}.`);
      L.push(`Your lamp drinks battery down here: ${Math.round(S.batt)} percent left. Vines climb back up, and ${key('T', 'Teleport out')} takes us to the surface.`);
      return L;
    }
    const act = g.trials.find((t) => t.state === 'active');
    if (act) {
      const extra = { bolt: 'Aim with the crossbow and hit every target before time runs out!', ring: 'Glide through the rings in order. Speed matters!', echo: 'Listen to the notes, then step on the plates in the same order.', mob: 'Mudlings are coming in waves. Roll out of the way, then strike!' }[act.key] || '';
      return [`${act.title}!`, act.hint, extra].filter(Boolean);
    }
    if (g.bossState === 'fight') return ['That\'s Grumbleback, the Kiln Golem!', 'When its core glows, hit it hard. Roll away from the slams!'];
    const ex = g.extraction.state;
    if (ex === 'landed') return ['The pod is here!', `Step up to it and ${key('press E', 'tap SIGNAL')}. Bring me too!`];
    if (ex === 'opening' || ex === 'descending') return ['Extraction is on the way!', 'Hold the summit until the pod lands.'];
    if (g.summit.open && !g.relics.includes('boss')) return [`You've got ${g.relics.length} relics. The summit is open!`, 'Climb to the top. Something big lives up there.'];
    if (p && Math.hypot(p.pos.x, p.pos.y) > 150) return ['The open sea! Rings on the sea floor lead into caves.', 'Sunken sites hide pearl chests: three pearls make a new heart. Bubble vents give you air and a lift!'];
    const left = ['bolt', 'ring', 'echo', 'mob'].filter((k) => !g.relics.includes(k));
    L.push(`We have ${g.relics.length} of 5 relics. ${g._hintNext()}`);
    const tips = [
      'Gems buy gear at the Exchange Post on the summit. It\'s the gold diamond on the map, and it crafts things too!',
      it.has('shovel') ? `With the shovel, dig ${key('(click)', '(DIG)')} on dry land again and again until the ground gives way into a chasm.` : 'Sea caves hide treasure. The first one you find has a shovel in it!',
      'Hunger slowly eats your hearts. Eat fruit, fish, shrooms or critters to stay full.',
      'Pink shrooms make everything pink and fluffy for a while. Pretty, and full of ingredients!',
      `Sprint with ${key('Shift', 'the outer stick ring')}. It works when swimming too, great for catching fish!`,
    ];
    if (left.length) L.push(tips[this.tipI++ % tips.length]);
    return L;
  }

  // ---------------------------------------------------------------- talking
  call() {
    const g = this.g; if (g.mode !== 'play' && g.mode !== 'cine') return;
    if (this.talk && !this.talk.quip) { this._next(); return; }
    this.fresh = false; this.key = this._scenario();
    this._say(this.explain(), false);
    this.loopT = 1;
  }
  hush() { this.talk = null; this.queue = []; this.g.audio.pipStop?.(); this.box.classList.remove('on'); }
  quip(text) {
    if (!text) return;
    if (this.talk && !this.talk.quip) { this.queue = [text]; return; }
    this._say([text], true);
  }
  _say(lines, quip) {
    this.g.audio.pipStop?.();
    this.talk = { lines, i: -1, quip }; this._next();
  }
  _next() {
    const T = this.talk; if (!T) return;
    if (T.i >= 0 && T.shown < T.text.length) { T.shown = T.text.length; this.g.audio.pipStop?.(); this._render(); return; }   // skip the typing
    T.i++;
    if (T.i >= T.lines.length) { this.talk = null; this.g.audio.pipStop?.(); this.box.classList.remove('on'); if (this.queue.length) this.quip(this.queue.shift()); return; }
    T.text = T.lines[T.i]; T.shown = 0; T.hold = 0;
    const dur = this.g.audio.pipVoice?.(T.text, T.quip ? 0.55 : 1) || T.text.length / 34;
    T.rate = T.text.length / Math.max(0.3, dur);
    this.box.classList.add('on'); this.box.classList.toggle('quip', T.quip);
    this._render();
  }
  _render() {
    const T = this.talk; if (!T) return;
    this.sayEl.textContent = T.text.slice(0, Math.floor(T.shown));
    const last = T.i >= T.lines.length - 1;
    this.moreEl.textContent = T.quip ? '' : T.shown >= T.text.length ? (last ? (this.g.touch ? 'tap' : 'V') : (this.g.touch ? 'tap ▸' : 'V ▸')) : '';
  }

  // ---------------------------------------------------------------- per frame
  update(dt) {
    const g = this.g, p = g.player, F = this.F; if (!p) return;
    this.t += dt;
    const hidden = g.survival?.dark?.phase === 'swallow' || g.mode === 'title' || p.hidden;
    F.root.visible = !hidden;
    if (this._introT != null && (this._introT -= dt) <= 0) {
      this._introT = null;
      this._say(['Ribbit! Hi, I\'m Pip!', 'Five relics are hidden on this island. Follow the glowing trails.', g.touch ? 'Left thumb moves, right thumb looks. Tap to slash!' : 'WASD to move, Space to jump, click to slash. Esc shows every control.', `Lost? ${g.touch ? 'Tap my face up top' : 'Press V'} and I'll tell you what to do.`], false);
    }
    // typing and auto-advance
    const T = this.talk;
    if (T) {
      if (T.shown < T.text.length) { T.shown = Math.min(T.text.length, T.shown + T.rate * dt); this._render(); }
      else if ((T.hold += dt) > (T.quip ? 1.4 + T.text.length / 30 : 3.5 + T.text.length / 22)) this._next();
    }
    // something new to tell you: glow gold and chirp, now and then
    const sc = this._scenario();
    if (sc !== this.key && !this.talk) { this.key = sc; this.fresh = true; if (this.chirpCd <= 0 && g.mode === 'play') { g.audio.pipChirp?.(); this.chirpCd = 25; this.loopT = 1; } }
    this.chirpCd -= dt;
    this.btn.classList.toggle('fresh', this.fresh);
    // flight: over your shoulder, or up by the camera while talking
    const cam = g.camPanda(), d = new THREE.Vector3(); g.camera.getWorldDirection(d);
    const fwd = V(d.x, -d.z, d.y), right = V(fwd.y, -fwd.x, 0).normalize();
    let tgt;
    if (this.talk && !this.talk.quip) tgt = cam.clone().addScaledVector(fwd, 3.6).addScaledVector(right, -1.45).add(V(0, 0, -0.2));
    else tgt = p.pos.clone().addScaledVector(right, 1.3).add(V(0, 0, 1.8 + 0.15 * Math.sin(this.t * 2.1))).addScaledVector(fwd, -0.3);
    tgt.x += Math.sin(this.t * 0.9) * 0.25; tgt.y += Math.cos(this.t * 0.7) * 0.25;
    if (!this.talk || this.talk.quip) { const toC = tgt.clone().sub(cam), dc = toC.length(); if (dc < 2.8) tgt.addScaledVector(toC.normalize(), 2.8 - dc); }   // never hog the lens
    if (this.pos.distanceTo(p.pos) > 30) this.pos.copy(tgt);
    const k = this.talk && !this.talk.quip ? 30 : 16;
    this.vel.addScaledVector(tgt.clone().sub(this.pos), k * dt).multiplyScalar(Math.exp(-dt * 7));
    this.pos.addScaledVector(this.vel, dt);
    const gz = g.ground(this.pos.x, this.pos.y, this.pos.z + 1);
    if (this.pos.z < gz + 0.45) this.pos.z = gz + 0.45;
    // a happy loop-the-loop when he has news
    this.loopT = Math.max(0, this.loopT - dt * 1.3);
    F.root.position.copy(this.pos);
    const face = Math.atan2(cam.y - this.pos.y, cam.x - this.pos.x), mv = Math.hypot(this.vel.x, this.vel.y);
    const want = this.talk || mv < 4 ? face : Math.atan2(this.vel.y, this.vel.x);
    this.yaw += Math.atan2(Math.sin(want - this.yaw), Math.cos(want - this.yaw)) * Math.min(1, dt * 6);
    F.root.rotation.set(0, 0, this.yaw); F.root.rotation.order = 'ZYX';
    F.body.rotation.set(Math.sin(this.t * 1.7) * 0.12, this.loopT > 0 ? -ss(0, 1, 1 - this.loopT) * TAU : -clamp(mv * 0.05, 0, 0.35), 0);
    F.body.position.z = 0.04 * Math.sin(this.t * 5.3);
    // wings, legs, blinking and the talking mouth
    const fl = Math.sin(this.t * 52);
    for (const w of F.wings) w.piv.rotation.x = w.s * (0.25 + 0.55 * fl * (w.k ? -1 : 1));
    F.legs.forEach((l, i) => { l.rotation.y = 0.3 * Math.sin(this.t * 3 + i); });
    if ((this.blinkT -= dt) < 0) { this.blinkT = rand(2, 5); }
    const bl = this.blinkT < 0.12 ? 0.12 : 1;
    for (const e of F.eyes) { e.lid.scale.z = bl; e.pup.position.y = 0.006 * Math.sin(this.t * 0.6); }
    const talking = T && T.shown < T.text.length;
    F.mouth.scale.z = talking ? 0.2 + 0.9 * Math.abs(Math.sin(this.t * 17)) : 0.2;
    const hk = this.fresh ? 0.4 + 0.2 * Math.sin(this.t * 6) : 0.14 + 0.04 * Math.sin(this.t * 2);
    F.halo.material.opacity = hk; F.halo.material.color.setRGB(this.fresh ? 1.0 : 0.5, this.fresh ? 0.85 : 1.0, this.fresh ? 0.3 : 0.55);
  }
}
