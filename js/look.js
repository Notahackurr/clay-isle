// The claymation look: toon light bands, exponential fog, painted storm sky,
// toy sea, glow particles, the post chain (ink outlines, bloom, filmic grade, vignette, grain) and
// the day cycle with its moods.
import * as THREE from 'three';
import { C, CLOCK, clamp, lerp, lerpCol, ss, height, TER, waveZ } from './core.js';

export const WEAVE_K = 0.2;
export const TILE_FREQ = 1 / (0.035 * 16);   // one thread ~3.5 cm, 16 threads per tile
export const SHADOW_FLOOR = 0.30;

// global shader patches
export function patchChunks() {
  const SC = THREE.ShaderChunk;
  // simplepbr-style fog: exp(-density * distance)
  SC.fog_fragment = SC.fog_fragment.replace(
    'float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );',
    'float fogFactor = 1.0 - exp( - fogDensity * vFogDepth );');
  // two hard toon bands with a soft edge, plus a rim on the lit side
  SC.lights_physical_pars_fragment = SC.lights_physical_pars_fragment.replace(
    /float dotNL = saturate\( dot\( geometryNormal, directLight\.direction \) \);\s*vec3 irradiance = dotNL \* directLight\.color;/,
    `float ndlRaw = dot( geometryNormal, directLight.direction );
	float dotNL = saturate( ndlRaw );
	float band = smoothstep( -0.05, 0.14, ndlRaw ) * 0.64 + smoothstep( 0.34, 0.52, ndlRaw ) * 0.36;
	float rim = smoothstep( 0.62, 0.74, 1.0 - saturate( dot( geometryNormal, geometryViewDir ) ) ) * smoothstep( -0.1, 0.25, ndlRaw ) * 0.36;
	vec3 irradiance = ( band + rim ) * directLight.color;`).replace(
    'reflectedLight.directSpecular += irradiance * BRDF_GGX(', 'reflectedLight.directSpecular += dotNL * directLight.color * BRDF_GGX(');
}

let weaveTex = null;
export function setWeaveTexture(t) { if (t) weaveTex = t; }

// Craft-cloth surface: coarse burlap, a printed halftone and a hand-sewn running stitch, mixed 10 : 10 : 5
// into one tileable greyscale (0.5 = no change). toonify lays it over every asset at CLOTH_K.
export const CLOTH_K = 0.2;
const CLOTH_SCALE = 0.36;   // the cloth is toy-sized: about 10 cm yarns, readable from the play camera
const LAYER = { burlap: 0.10, halftone: 0.10, stitch: 0.05 };
const CLOTH_N = 512;
let clothPx = null;
function hash2(x, y, s) { let h = (x * 374761393 + y * 668265263 + s * 2246822519) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
function pnoise(x, y, cells, seed) {   // value noise that wraps every `cells`
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), w = (a) => ((a % cells) + cells) % cells;
  const a = hash2(w(xi), w(yi), seed), b = hash2(w(xi + 1), w(yi), seed), c = hash2(w(xi), w(yi + 1), seed), d = hash2(w(xi + 1), w(yi + 1), seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
export function clothPixels() {
  if (clothPx) return clothPx;
  const N = CLOTH_N, YARN = 16, HT = 40;
  const burlap = new Float32Array(N * N), halftone = new Float32Array(N * N), stitch = new Float32Array(N * N), hgt = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x;
    // burlap: plain weave of uneven, hairy jute yarns with open gaps between them
    const wob = (pnoise(x / 32, y / 32, N / 32, 7) - 0.5) * 0.1;
    const u = x / N * YARN + wob, v = y / N * YARN + (pnoise(x / 32, y / 32, N / 32, 9) - 0.5) * 0.1;
    const ci = Math.floor(u), cj = Math.floor(v), fu = u - ci, fv = v - cj;
    const ti = 0.3 + 0.05 * hash2(((ci % YARN) + YARN) % YARN, 0, 3), tj = 0.3 + 0.05 * hash2(((cj % YARN) + YARN) % YARN, 0, 5);
    const inWarp = Math.abs(fu - 0.5) < ti, inWeft = Math.abs(fv - 0.5) < tj;
    const warpTop = ((ci + cj) & 1) === 0;
    let h = 0, val = 0.12;   // the dark gap between yarns
    const prof = (d, t) => Math.sqrt(Math.max(0, 1 - (d / t) * (d / t)));
    if (inWarp && (warpTop || !inWeft)) { const p = prof(fu - 0.5, ti), arch = Math.sin(Math.PI * fv); h = p * (0.55 + 0.45 * arch); val = 0.35 + 0.6 * h; }
    else if (inWeft) { const p = prof(fv - 0.5, tj), arch = Math.sin(Math.PI * fu); h = p * (0.55 + 0.45 * arch); val = 0.35 + 0.6 * h; }
    const fibre = pnoise(inWarp && warpTop ? x / 2 : x / 22, inWarp && warpTop ? y / 22 : y / 2, inWarp && warpTop ? N / 2 : N / 22, 11);
    burlap[i] = Math.min(1, Math.max(0, val * (0.75 + 0.5 * fibre))); hgt[i] = h;
    // halftone: a 45-degree dot screen whose dots swell and shrink in soft patches
    const a = (x + y) / N * HT, b = (x - y) / N * HT, da = a - Math.round(a), db = b - Math.round(b);
    const r = 0.2 + 0.03 * hash2(((Math.round(a) % HT) + HT) % HT, ((Math.round(b) % HT) + HT) % HT, 13), dd = Math.hypot(da, db);
    halftone[i] = Math.min(1, Math.max(0, (dd - r) / 0.12 + 0.5));
  }
  // hand-sewn running stitches: a few wandering seams, raised thread with a cast shadow and needle holes
  for (let k = 0; k < N * N; k++) stitch[k] = 0.5;
  const seams = [[0.18, 0, 1.0], [0.63, 0, -1.0], [0.41, 1, 2.0]];
  const plot = (px, py, val, rad) => {
    for (let oy = -rad; oy <= rad; oy++) for (let ox = -rad; ox <= rad; ox++) {
      if (ox * ox + oy * oy > rad * rad + 0.5) continue;
      const qx = ((Math.round(px) + ox) % N + N) % N, qy = ((Math.round(py) + oy) % N + N) % N, q = qy * N + qx;
      stitch[q] = val; if (val > 0.6) hgt[q] = Math.max(hgt[q], 0.9);
    }
  };
  for (const pass of [0, 1]) for (const [off, dir, wav] of seams) {   // shadows first, thread on top
    const dash = 16, gap = 9;
    for (let t = 0; t < N; t++) {
      const across = off * N + Math.sin(t / N * Math.PI * 2 * wav) * 10 + (pnoise(t / 40, off * 9, N / 40, 17) - 0.5) * 6;
      const along = t % (dash + gap);
      const [px, py] = dir ? [across, t] : [t, across];
      if (pass === 0) { if (along < dash) plot(px + 2, py + 2, 0.18, 2.4); else if (along === dash + 2 || along === dash + gap - 2) plot(px, py, 0.04, 1.4); }
      else if (along < dash) plot(px, py, along < 2 || along > dash - 3 ? 0.78 : 0.97, 2.0);
    }
  }
  // merge the three layers by their opacities, then emboss with the yarn/thread height so it reads as relief
  const tot = LAYER.burlap + LAYER.halftone + LAYER.stitch, wB = LAYER.burlap / tot, wH = LAYER.halftone / tot, wS = LAYER.stitch / tot;
  let mean = 0;
  for (let k = 0; k < N * N; k++) mean += burlap[k] * wB * 1.5 + halftone[k] * wH * 0.55;
  mean /= N * N;
  const raw = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x, j = ((y + 1) % N) * N + (x + 1) % N, l = ((y + N - 1) % N) * N + (x + N - 1) % N;
    const emb = (hgt[l] - hgt[j]) * 0.22;
    raw[i] = (burlap[i] * wB * 1.5 + halftone[i] * wH * 0.55 - mean) * 1.25 + (stitch[i] - 0.5) * wS * 5.0 + emb;
  }
  // stretch to the full 0..1 range around a neutral 0.5, so the 20% overlay is 20% of a full-contrast cloth
  const sorted = Float32Array.from(raw).sort(), lo = sorted[Math.floor(N * N * 0.01)], hi = sorted[Math.floor(N * N * 0.99)];
  const span = Math.max(Math.abs(lo), Math.abs(hi)) || 1;
  const out = new Uint8Array(N * N);
  for (let k = 0; k < N * N; k++) out[k] = Math.round(Math.min(1, Math.max(0, 0.5 + 0.5 * raw[k] / span)) * 255);
  const relief = new Uint8Array(N * N);   // soft yarn + thread height for the light-catching bump
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let a = 0; for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) a += hgt[((y + oy + N) % N) * N + (x + ox + N) % N];
    relief[y * N + x] = Math.round(Math.min(1, a / 9) * 255);
  }
  return (clothPx = { N, px: out, relief, layers: { burlap, halftone, stitch } });
}
function clothTexture() {
  const { N, px, relief } = clothPixels(), rgba = new Uint8Array(N * N * 4);
  for (let k = 0; k < N * N; k++) { rgba[k * 4] = px[k]; rgba[k * 4 + 1] = relief[k]; rgba[k * 4 + 2] = px[k]; rgba[k * 4 + 3] = 255; }
  const t = new THREE.DataTexture(rgba, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true;
  return t;
}
// the same cloth as a CSS image, so the menus are made of the same stuff as the world
export function clothCSS(k = CLOTH_K) {   // k: the overlay strength baked into the image (CSS layers have no opacity)
  const { N, px } = clothPixels(), cv = document.createElement('canvas'); cv.width = cv.height = N;
  const cx = cv.getContext('2d'), im = cx.createImageData(N, N);
  for (let i = 0; i < N * N; i++) { const v = Math.round(128 + (px[i] - 128) * k); im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = v; im.data[i * 4 + 3] = 255; }
  cx.putImageData(im, 0, 0);
  return cv.toDataURL('image/png');
}

// toon bands, cloth surface, near-camera fade and optional grass sway / caustics for a standard material
export const TOON = new WeakMap();   // material -> { weave uniforms, csc }
export const WIND_T = { value: 0 };   // shared clock for grass sway
export function toonify(mat, { weave = WEAVE_K, scale = TILE_FREQ, fade = true, sway = 0, caustic = 0 } = {}) {
  if (!mat || TOON.has(mat)) return mat;
  if (weave > 0 && !weaveTex) weaveTex = clothTexture();
  weave = weave > 0 ? CLOTH_K : 0;   // one strength everywhere it is used
  const u = { weaveTex: { value: weaveTex }, weaveK: { value: weave }, weaveScale: { value: scale * CLOTH_SCALE }, nearFade: { value: fade === true ? 1.5 : +fade || 0 } };
  const csc = { value: new THREE.Vector4(1, 1, 1, 1) };
  TOON.set(mat, { u, csc, scale });
  const useWeave = weave > 0;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u); sh.uniforms.csc = csc;
    if (sway || caustic) sh.uniforms.windT = WIND_T;
    sh.vertexShader = 'varying vec3 vWeavePos;\nvarying vec3 vWeaveNrm;\n' + (sway ? 'attribute float bend;\nuniform float windT;\n' : '') + sh.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\n\tvWeavePos = position;\n\tvWeaveNrm = normal;' + (sway ? `
	{ float gust = 0.6 + 0.4 * sin( windT * 0.35 + position.x * 0.02 );
	  transformed.xy += vec2( sin( windT * 1.7 + position.x * 0.45 + position.y * 0.21 ), cos( windT * 1.3 + position.y * 0.38 ) * 0.6 ) * bend * ${sway.toFixed(3)} * gust; }` : ''));
    sh.fragmentShader = 'varying vec3 vWeavePos;\nvarying vec3 vWeaveNrm;\nuniform sampler2D weaveTex;\nuniform float weaveK;\nuniform float weaveScale;\nuniform vec4 csc;\nuniform float nearFade;\n' + (caustic ? 'uniform float windT;\n' : '') +
      sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
	float clothH = 0.0;
	if ( nearFade > 0.0 ) {   // screen-door fade for anything right in front of the lens (foliage, trunks, rocks)
		float th = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
		if ( smoothstep( nearFade * 0.35, nearFade, length( vViewPosition ) ) < th ) discard;
	}
	${useWeave ? `{
		vec3 wp = vWeavePos * weaveScale;
		vec3 ww = pow( abs( vWeaveNrm ) / max( length( vWeaveNrm ), 1e-4 ), vec3( 4.0 ) );
		ww /= max( ww.x + ww.y + ww.z, 1e-4 );
		vec2 cx = texture2D( weaveTex, wp.yz ).rg, cy = texture2D( weaveTex, wp.xz ).rg, cz = texture2D( weaveTex, wp.xy ).rg;
		vec2 wv = cx * ww.x + cy * ww.y + cz * ww.z;
		clothH = wv.y;
		diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * ( 2.0 * wv.x ), weaveK );
	}` : ''}
	diffuseColor *= csc;${caustic ? `
	{ float dz = ${C.WATER_Z.toFixed(2)} - vWeavePos.z;
	  if (dz > 0.05) {
	    vec2 p = vWeavePos.xy * 0.42, w = p + vec2(sin(p.y * 1.3 + windT * 0.8), cos(p.x * 1.1 - windT * 0.7)) * 0.7;
	    float c = pow(1.0 - abs(sin(w.x * 1.9 + windT * 0.9) * sin(w.y * 2.2 - windT * 0.8)), 7.0)
	            + 0.6 * pow(1.0 - abs(sin(w.x * 3.1 - windT * 1.3 + 1.7) * sin(w.y * 2.7 + windT)), 9.0);
	    diffuseColor.rgb *= 1.0 + ${caustic.toFixed(2)} * c * exp(-dz / 16.0) * smoothstep(0.05, 0.8, dz);
	  } }` : ''}`).replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance *= csc.rgb;')
      .replace('#include <normal_fragment_maps>', useWeave ? `#include <normal_fragment_maps>
	{   // yarn and thread relief: raised fibres catch the light, so the cloth reads as stuff, not a print
		vec3 sp = -vViewPosition, sx = dFdx( sp ), sy = dFdy( sp );
		float hh = clothH * 0.012;
		vec3 r1 = cross( sy, normal ), r2 = cross( normal, sx );
		float det = dot( sx, r1 );
		vec3 grad = sign( det ) * ( dFdx( hh ) * r1 + dFdy( hh ) * r2 );
		normal = normalize( abs( det ) * normal - grad );
	}` : '#include <normal_fragment_maps>');
  };
  mat.customProgramCacheKey = () => (useWeave ? 'weave' : 'plain') + (fade ? 'f' : '') + (sway ? 's' + sway : '') + (caustic ? 'c' : '');
  if (mat.opacity < 1 || mat.transparent) mat.transparent = true;
  return mat;
}

// sky
const SKY_VS = `varying vec3 v_dir;
void main() { v_dir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position.z = gl_Position.w * 0.99999; }`;
const SKY_FS = `uniform vec3 zenith; uniform vec3 horizon; uniform vec3 ground; uniform vec3 sun_dir; uniform vec3 sun_col;
uniform vec3 under_col; uniform float under_k;
uniform vec3 moon_dir; uniform float star_k; uniform float aurora_k; uniform float storm_k; uniform float sky_time; uniform float env_time;
varying vec3 v_dir;
float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), f.x), f.y); }
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * n2(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; } return s; }
void main() {
  vec3 d = normalize(v_dir); float t = d.z; vec3 col;
  if (t > 0.0) { float k = pow(t, 0.55); col = mix(horizon, zenith, k); col *= 1.0 + 0.025 * sin(t * 40.0 + d.x * 3.0); }
  else col = mix(horizon, ground, clamp(-t * 4.0, 0.0, 1.0));
  float sd = max(dot(d, normalize(sun_dir)), 0.0);
  col += sun_col * (pow(sd, 900.0) * 30.0 + pow(sd, 60.0) * 0.55 + pow(sd, 6.0) * 0.18);
  if (storm_k > 0.001 && t > -0.03) {
    vec2 q = d.xy / (max(t, 0.0) + 0.18) * 0.9 + vec2(sky_time * 0.012, sky_time * 0.005);
    float c = fbm(q) + 0.18 * fbm(q * 2.7 + 3.1);
    float mass = smoothstep(0.52, 0.72, c) * smoothstep(-0.02, 0.14, t) * (1.0 - smoothstep(0.55, 0.95, t));
    float lit = smoothstep(0.55, 0.95, fbm(q + normalize(sun_dir.xy + 1e-4) * 0.12) - c + 0.75);
    lit = floor(lit * 3.0 + 0.5) / 3.0;
    float day = clamp(dot(horizon, vec3(0.33)) * 1.5, 0.0, 1.0);
    vec3 shade = mix(zenith * 1.1, horizon, 0.55) * mix(0.35, 0.95, day);
    vec3 top = mix(horizon * 0.9, vec3(1.05, 1.03, 1.0), 0.75 * day) + sun_col * 0.08;
    vec3 rim = sun_col * 0.35 * pow(sd, 3.0) * (1.0 - smoothstep(0.6, 0.75, c));
    col = mix(col, mix(shade, top, lit) + rim, mass * storm_k);
  }
  float md = dot(d, normalize(moon_dir));
  float moon = smoothstep(0.9988, 0.9992, md);
  vec3 mcol = vec3(1.4, 1.35, 1.2) * (0.85 + 0.15 * hash(floor(d * 900.0)));
  col = mix(col, mcol, moon * star_k);
  col += vec3(0.25, 0.3, 0.45) * pow(max(md, 0.0), 80.0) * star_k;
  if (star_k > 0.01 && t > 0.0) {
    vec3 cell = floor(d * 260.0); float h = hash(cell);
    if (h > 0.9965) { vec3 c = (cell + 0.5) / 260.0; float tw = 0.6 + 0.4 * sin(env_time * (2.0 + h * 6.0) + h * 40.0);
      float s = smoothstep(0.0025, 0.0, length(d - normalize(c))); col += vec3(1.2, 1.15, 1.0) * s * tw * star_k * 3.0; }
  }
  if (aurora_k > 0.0 && t > 0.0) {
    float w = sin(d.x * 6.0 + env_time * 0.4) * 0.08 + sin(d.y * 9.0 - env_time * 0.3) * 0.05;
    float band = exp(-pow((t - 0.45 - w) * 9.0, 2.0));
    vec3 ac = mix(vec3(0.3, 1.0, 0.7), vec3(0.8, 0.4, 1.0), 0.5 + 0.5 * sin(d.x * 4.0 + env_time));
    col += ac * band * aurora_k * 1.4;
  }
  if (under_k > 0.0) col = mix(col, under_col * (0.6 + 1.1 * smoothstep(-0.4, 0.9, t)), under_k);
  gl_FragColor = vec4(col, 1.0);
}`;

// water
const WATER_VS = `uniform float env_time; uniform vec2 offset; varying vec3 v_world; varying vec3 v_normal;
// a sum of travelling swells: calm in the lagoon, rolling out at sea
void main() {
  vec3 w = position; w.xy += offset; float t = env_time;
  float r = length(w.xy), calm = 1.0 - 0.85 * (1.0 - smoothstep(70.0, 76.0, r)), open = smoothstep(84.0, 190.0, r);
  vec2 d1 = vec2(0.94, 0.34), d2 = vec2(-0.42, 0.91), d3 = vec2(0.6, -0.8);
  float k1 = 0.16, k2 = 0.23, k3 = 0.41;
  float p1 = dot(w.xy, d1) * k1 + t * 1.05, p2 = dot(w.xy, d2) * k2 - t * 1.25, p3 = dot(w.xy, d3) * k3 + t * 1.9;
  float A1 = 0.12 + 0.30 * open, A2 = 0.08 + 0.16 * open, A3 = 0.035 + 0.05 * open;
  float a = (sin(p1) * A1 + sin(p2) * A2 + sin(p3) * A3) * calm;
  w.z += a;
  vec2 g = (d1 * k1 * cos(p1) * A1 + d2 * k2 * cos(p2) * A2 + d3 * k3 * cos(p3) * A3) * calm;
  v_normal = normalize(vec3(-g.x, -g.y, 1.0));
  v_world = w;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(w, 1.0);
}`;
const WATER_FS = `uniform sampler2D heightmap; uniform float extent; uniform float water_z; uniform vec3 sun_dir; uniform vec3 sun_col;
uniform vec3 ambient; uniform vec3 sky_col; uniform vec3 fog_col; uniform float fog_density; uniform vec3 cam_pos; uniform float env_time;
uniform vec3 under_col;
varying vec3 v_world; varying vec3 v_normal;
void main() {
  vec2 uv = v_world.xy / (2.0 * extent) + 0.5;
  float h = -40.0;
  if (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) h = texture2D(heightmap, uv).r;
  vec2 q = v_world.xy; float tt = env_time;
  vec3 dn = vec3(sin(q.x * 0.9 + q.y * 0.4 + tt * 1.9) + 0.6 * sin(q.x * 2.3 - q.y * 1.7 - tt * 2.7) + 0.35 * sin(q.y * 4.1 + tt * 3.4),
                 cos(q.y * 1.1 - q.x * 0.3 - tt * 1.6) + 0.6 * cos(q.y * 2.6 + q.x * 1.4 + tt * 2.3) + 0.35 * cos(q.x * 3.7 - tt * 3.1), 0.0);
  if (!gl_FrontFacing) {
    // seen from below: Snell's window, a bright rippling circle of sky overhead; outside it the surface mirrors the deep
    vec3 v = normalize(cam_pos - v_world);
    vec3 n = normalize(v_normal + dn * 0.07);
    float up = clamp(-v.z, 0.0, 1.0) + dot(dn.xy, v.xy) * 0.04;
    float win = smoothstep(0.6, 0.72, up);
    vec3 deep = under_col * (1.1 + 0.5 * (dn.x * 0.25 + 0.5));
    vec3 sky = sky_col * 1.1 + sun_col * 0.15 + ambient * 0.4;
    vec3 col = mix(deep, sky, win);
    col += sun_col * pow(max(dot(-n, normalize(sun_dir)), 0.0), 30.0) * 0.8 * win;
    col += under_col * 2.5 * pow(max(0.0, dn.x * 0.33 + dn.y * 0.33), 3.0) * (1.0 - win) * 0.5;   // glinting ripples
    float dist = length(cam_pos - v_world);
    col = mix(fog_col, col, clamp(exp(-dist * fog_density * 0.85), 0.0, 1.0));
    gl_FragColor = vec4(col, 0.94);
    return;
  }
  float depth = water_z - h; float t = env_time;
  vec3 col = mix(vec3(0.02, 0.62, 0.62), vec3(0.01, 0.26, 0.55), smoothstep(0.2, 2.2, depth));
  float inl = 1.0 - smoothstep(70.0, 76.0, length(v_world.xy));
  col = mix(col, mix(vec3(0.03, 0.42, 0.30), vec3(0.01, 0.14, 0.16), smoothstep(0.05, 0.7, depth)), inl);
  col = mix(col, vec3(0.02, 0.05, 0.30), smoothstep(2.2, 9.0, depth));
  vec3 n = normalize(v_normal + dn * 0.035);
  vec3 v = normalize(cam_pos - v_world);
  float ndl = max(dot(n, normalize(sun_dir)), 0.0);
  col *= (ambient * 1.4 + sun_col * ndl * 0.55) * mix(1.0, 0.8, inl);
  float fr = pow(1.0 - max(dot(n, v), 0.0), 4.0);
  col = mix(col, sky_col, fr * mix(0.45, 0.25, inl));
  vec3 hv = normalize(normalize(sun_dir) + v);
  col += sun_col * pow(max(dot(n, hv), 0.0), 260.0) * 2.5;
  float ring = sin(depth * 9.0 - t * 2.2) * 0.5 + 0.5;
  float foam = mix(smoothstep(0.42, 0.0, depth) + step(0.82, ring) * smoothstep(1.3, 0.25, depth) * 0.9, smoothstep(0.1, 0.0, depth) * 0.3, inl);
  float fl = sin(v_world.x * 0.9 + t * 0.7) * sin(v_world.y * 0.8 - t * 0.5);
  foam += smoothstep(0.985, 1.0, fl) * 0.5 * (1.0 - inl);
  col = mix(col, mix(vec3(0.86, 0.86, 0.82), vec3(0.42, 0.48, 0.40), inl) * (ambient * 1.5 + sun_col * 0.5), clamp(foam, 0.0, 1.0));
  float alpha = mix(mix(0.55, 0.94, smoothstep(0.0, 1.6, depth)), 0.9, inl);
  float dist = length(cam_pos - v_world);
  col = mix(fog_col, col, clamp(exp(-dist * fog_density), 0.0, 1.0));
  gl_FragColor = vec4(col, alpha);
}`;

// glow sprites (fireflies, pollen, sparks)
export const GLOW_VS = `attribute vec2 corner; attribute vec2 seedsize; uniform float env_time; uniform float wander; uniform float size_mul;
varying float v_alpha; varying vec2 v_corner;
void main() {
  float s = seedsize.x * 100.0; float t = env_time; vec3 p = position;
  p.x += sin(t * 0.37 + s) * wander + sin(t * 1.3 + s * 2.1) * wander * 0.3;
  p.y += cos(t * 0.31 + s * 1.7) * wander + cos(t * 1.1 + s) * wander * 0.3;
  p.z += sin(t * 0.53 + s * 3.1) * wander * 0.4;
  vec4 vp = modelViewMatrix * vec4(p, 1.0);
  vp.xy += corner * seedsize.y * size_mul;
  gl_Position = projectionMatrix * vp;
  v_alpha = 0.5 + 0.5 * sin(t * (1.5 + seedsize.x * 3.0) + s);
  v_corner = corner;
}`;
export const GLOW_FS = `uniform vec4 tint; varying float v_alpha; varying vec2 v_corner;
void main() { float r = dot(v_corner, v_corner); float a = exp(-r * 4.0) * 0.6 + exp(-r * 28.0); a *= v_alpha * tint.a; gl_FragColor = vec4(tint.rgb * a, a); }`;

export function spriteGeometry(pts, seeds) {
  const n = pts.length, pos = new Float32Array(n * 12), cor = new Float32Array(n * 8), ss_ = new Float32Array(n * 8), idx = new Uint32Array(n * 6);
  const cs = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 4; k++) {
      pos.set(pts[i], (i * 4 + k) * 3); cor.set(cs[k], (i * 4 + k) * 2); ss_.set(seeds[i], (i * 4 + k) * 2);
    }
    idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('corner', new THREE.BufferAttribute(cor, 2));
  g.setAttribute('seedsize', new THREE.BufferAttribute(ss_, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

export function glowMaterial(wander) {
  return new THREE.ShaderMaterial({
    vertexShader: GLOW_VS, fragmentShader: GLOW_FS, transparent: true, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    uniforms: { env_time: { value: 0 }, wander: { value: wander }, size_mul: { value: 1 }, tint: { value: new THREE.Vector4(1, 1, 1, 1) } },
  });
}

// unlit additive effect surface (rings, beams, trails): colour * colour scale with a soft edge along v
const FX_VS = `varying vec2 v_uv; void main() { v_uv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const FX_FS = `uniform vec4 fx_color; uniform vec4 cs; uniform float fx_soft; varying vec2 v_uv;
void main() { float e = fx_soft > 0.0 ? smoothstep(0.0, fx_soft, v_uv.y) * smoothstep(1.0, 1.0 - fx_soft, v_uv.y) : 1.0;
  vec4 c = fx_color * cs; gl_FragColor = vec4(c.rgb, c.a * e); }`;
export function fxMaterial(color, soft = 0) {
  return new THREE.ShaderMaterial({
    vertexShader: FX_VS, fragmentShader: FX_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: { fx_color: { value: new THREE.Vector4(...color) }, cs: { value: new THREE.Vector4(1, 1, 1, 1) }, fx_soft: { value: soft } },
  });
}
export const VORTEX_FS = `uniform float env_time; uniform float open_k; varying vec2 v_uv;
void main() { vec2 p = v_uv * 2.0 - 1.0; float r = length(p); if (r > 1.0) discard; float a = atan(p.y, p.x); float t = env_time;
  float sw = sin(a * 5.0 + log(r + 0.02) * 9.0 - t * 2.6); float sw2 = sin(a * 3.0 - log(r + 0.02) * 6.0 + t * 1.7);
  vec3 col = mix(vec3(1.0, 0.75, 0.55), vec3(0.72, 0.55, 1.0), 0.5 + 0.5 * sw); col = mix(col, vec3(0.45, 0.95, 0.95), 0.25 + 0.25 * sw2);
  float eye = exp(-r * r * 30.0); col = col * (0.75 + 0.6 * smoothstep(0.6, 1.0, sw)) + vec3(1.6) * eye;
  float alpha = smoothstep(1.0, 0.7, r) * open_k * (0.75 + 0.25 * sw); gl_FragColor = vec4(col * alpha * 0.9, alpha); }`;
export const FX_VERT = FX_VS;

// post chain
const QUAD_VS = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const BRIGHT_FS = `uniform sampler2D src; uniform vec2 texel; uniform float threshold; varying vec2 vUv;
void main() { vec3 c = texture2D(src, vUv + texel * vec2(-1.0, -1.0)).rgb + texture2D(src, vUv + texel * vec2(1.0, -1.0)).rgb
  + texture2D(src, vUv + texel * vec2(-1.0, 1.0)).rgb + texture2D(src, vUv + texel * vec2(1.0, 1.0)).rgb; c *= 0.25;
  float l = max(c.r, max(c.g, c.b));
  if (!(l < 6.0e4)) { c = vec3(0.0); l = 0.0; }
  c = min(c, vec3(64.0)); l = min(l, 64.0); float k = clamp((l - threshold) / max(l, 1e-4), 0.0, 1.0); gl_FragColor = vec4(c * k, 1.0); }`;
const BLUR_FS = `uniform sampler2D src; uniform vec2 dir; varying vec2 vUv;
void main() { vec3 c = texture2D(src, vUv).rgb * 0.2270270270;
  c += texture2D(src, vUv + dir * 1.3846153846).rgb * 0.3162162162; c += texture2D(src, vUv - dir * 1.3846153846).rgb * 0.3162162162;
  c += texture2D(src, vUv + dir * 3.2307692308).rgb * 0.0702702703; c += texture2D(src, vUv - dir * 3.2307692308).rgb * 0.0702702703;
  gl_FragColor = vec4(c, 1.0); }`;
const FINAL_FS = `uniform sampler2D tex; uniform sampler2D bloom1; uniform sampler2D bloom2; uniform sampler2D depth_tex;
uniform float bloom_k; uniform float grain_k; uniform float vignette_k; uniform float letterbox; uniform float pillar; uniform float fade; uniform float flash; uniform vec3 grade;
uniform float sat_k; uniform float split_k; uniform float contrast_k; uniform float env_time; uniform vec2 texel; uniform float ink_k;
uniform float cam_near; uniform float cam_far; uniform float trip; varying vec2 vUv;
vec3 filmic(vec3 c) { c = max(vec3(0.0), c - vec3(0.004)); return (c * (6.2 * c + 0.5)) / (c * (6.2 * c + 1.7) + 0.06); }
float lin_depth(vec2 uv) { float z = texture2D(depth_tex, uv).r * 2.0 - 1.0; return 2.0 * cam_near * cam_far / (cam_far + cam_near - z * (cam_far - cam_near)); }
float ink(vec2 uv) { float dc = lin_depth(uv);
  float dl = lin_depth(uv - vec2(texel.x, 0.0)), dr = lin_depth(uv + vec2(texel.x, 0.0));
  float dd = lin_depth(uv - vec2(0.0, texel.y)), du = lin_depth(uv + vec2(0.0, texel.y));
  float lap = abs(dl + dr - 2.0 * dc) + abs(du + dd - 2.0 * dc);
  return smoothstep(0.035, 0.09, lap / dc) * (1.0 - smoothstep(45.0, 120.0, dc)); }
float rnd(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + env_time * 7.13) * 43758.5453); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  float a = fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5), b = fract(sin(dot(i + vec2(1.0, 0.0), vec2(127.1, 311.7))) * 43758.5);
  float c2 = fract(sin(dot(i + vec2(0.0, 1.0), vec2(127.1, 311.7))) * 43758.5), d = fract(sin(dot(i + vec2(1.0, 1.0), vec2(127.1, 311.7))) * 43758.5);
  return mix(mix(a, b, f.x), mix(c2, d, f.x), f.y); }
void main() {
  // the pink dream: the world wobbles like jelly
  vec2 uv = vUv;
  if (trip > 0.001) uv += trip * 0.007 * vec2(sin(vUv.y * 17.0 + env_time * 1.3) + 0.5 * sin(vUv.x * 9.0 - env_time * 0.7), cos(vUv.x * 13.0 + env_time * 1.1));
  vec3 c = texture2D(tex, uv).rgb;
  if (!(dot(c, vec3(1.0)) < 6.0e4)) c = vec3(0.0);
  float ik = ink_k * (1.0 - 0.75 * trip);
  if (ik > 0.001) { float e = ink(uv) * ik; c = mix(c, c * 0.16 + vec3(0.012, 0.007, 0.004), e); }
  c += (texture2D(bloom1, uv).rgb * 0.55 + texture2D(bloom2, uv).rgb * 0.75) * bloom_k * (1.0 + 1.6 * trip);
  c *= grade;
  vec3 o = filmic(c);
  float l = dot(o, vec3(0.299, 0.587, 0.114));
  o = mix(vec3(l), o, sat_k);
  vec3 tone = mix(vec3(0.90, 0.97, 1.10), vec3(1.05, 1.01, 0.94), smoothstep(0.08, 0.7, l));
  o *= mix(vec3(1.0), tone, split_k);
  o = clamp(o, 0.0, 1.0);
  o = mix(o, o * o * (3.0 - 2.0 * o), contrast_k);
  o = o * 0.98 + vec3(0.010, 0.004, 0.022);
  if (trip > 0.001) {
    // pinkscale, soft and fluffy: pastel ramp, lifted blacks, a cotton-candy blotch texture and a glowing haze
    float L = dot(o, vec3(0.299, 0.587, 0.114));
    vec3 pink = mix(vec3(0.42, 0.16, 0.38), vec3(1.0, 0.66, 0.88), smoothstep(0.0, 0.8, L)) + vec3(0.25, 0.22, 0.24) * smoothstep(0.7, 1.0, L);
    float fl = vn(uv * vec2(42.0, 26.0) + env_time * 0.05) * 0.6 + vn(uv * vec2(9.0, 6.0) - env_time * 0.03) * 0.4;
    pink *= 0.93 + 0.14 * fl;
    pink += (texture2D(bloom2, uv).rgb + texture2D(bloom1, uv).rgb) * vec3(0.5, 0.25, 0.42) * 0.6;
    pink = mix(pink, vec3(1.0, 0.8, 0.93), 0.18);
    o = mix(o, clamp(pink, 0.0, 1.0), trip * 0.9);
  }
  vec2 q = vUv - 0.5;
  o *= 1.0 - vignette_k * dot(q, q) * 1.6;
  o += (rnd(vUv * 731.0) - 0.5) * grain_k;
  o = mix(o, vec3(1.0), flash);
  o = mix(o, vec3(0.0), fade);
  if (abs(q.y) > 0.5 - letterbox || abs(q.x) > 0.5 - pillar) o = vec3(0.0);
  gl_FragColor = vec4(o, 1.0);
}`;

export class Post {
  constructor(renderer) {
    this.r = renderer;
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.qscene = new THREE.Scene(); this.qscene.add(this.quad);
    this.qcam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const mk = (fs, u) => new THREE.ShaderMaterial({ vertexShader: QUAD_VS, fragmentShader: fs, uniforms: u, depthTest: false, depthWrite: false });
    this.mBright = mk(BRIGHT_FS, { src: { value: null }, texel: { value: new THREE.Vector2() }, threshold: { value: 1.0 } });
    this.mBlur = mk(BLUR_FS, { src: { value: null }, dir: { value: new THREE.Vector2() } });
    this.u = {
      tex: { value: null }, bloom1: { value: null }, bloom2: { value: null }, depth_tex: { value: null },
      bloom_k: { value: 0.8 }, grain_k: { value: 0.012 }, vignette_k: { value: 0.6 }, letterbox: { value: 0 }, pillar: { value: 0 }, fade: { value: 0 }, flash: { value: 0 },
      grade: { value: new THREE.Vector3(1, 1, 1) }, sat_k: { value: 1.08 }, split_k: { value: 0.45 }, contrast_k: { value: 0.32 },
      env_time: { value: 0 }, texel: { value: new THREE.Vector2() }, ink_k: { value: 0.55 }, cam_near: { value: 0.15 }, cam_far: { value: 1200 }, trip: { value: 0 },
    };
    this.mFinal = mk(FINAL_FS, this.u);
    this.w = this.h = 0;
  }
  resize(w, h) {
    if (w === this.w && h === this.h) return;
    this.w = w; this.h = h;
    for (const k of ['scene', 'b4', 'h4', 'v4', 'h8', 'v8']) this[k]?.dispose();
    const opt = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false };
    this.scene = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.scene.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    const q = (d) => new THREE.WebGLRenderTarget(Math.max(1, (w / d) | 0), Math.max(1, (h / d) | 0), opt);
    this.b4 = q(4); this.h4 = q(4); this.v4 = q(4); this.h8 = q(8); this.v8 = q(8);
    this.u.texel.value.set(1 / w, 1 / h);
  }
  pass(mat, target) { this.quad.material = mat; this.r.setRenderTarget(target); this.r.render(this.qscene, this.qcam); }
  render(scene, camera) {
    const r = this.r, w = this.w, h = this.h;
    r.setRenderTarget(this.scene); r.render(scene, camera);
    this.mBright.uniforms.src.value = this.scene.texture; this.mBright.uniforms.texel.value.set(1 / w, 1 / h);
    this.pass(this.mBright, this.b4);
    const blur = (src, dst, dx, dy) => { this.mBlur.uniforms.src.value = src.texture; this.mBlur.uniforms.dir.value.set(dx, dy); this.pass(this.mBlur, dst); };
    blur(this.b4, this.h4, 4 / w, 0); blur(this.h4, this.v4, 0, 4 / h);
    blur(this.v4, this.h8, 9 / w, 0); blur(this.h8, this.v8, 0, 9 / h);
    Object.assign(this.u, {});
    this.u.tex.value = this.scene.texture; this.u.depth_tex.value = this.scene.depthTexture;
    this.u.bloom1.value = this.v4.texture; this.u.bloom2.value = this.v8.texture;
    this.u.cam_near.value = camera.near; this.u.cam_far.value = camera.far;
    this.pass(this.mFinal, null);
  }
}

// day cycle
// t, zenith, horizon, sun colour, ambient(sky), fog density
const KEYS = [
  [0.00, [0.012, 0.010, 0.060], [0.050, 0.045, 0.140], [0.30, 0.42, 0.95], [0.085, 0.080, 0.220], 0.0040],
  [0.18, [0.020, 0.016, 0.090], [0.120, 0.070, 0.200], [0.32, 0.40, 0.90], [0.105, 0.090, 0.240], 0.0046],
  [0.235, [0.14, 0.16, 0.42], [1.25, 0.62, 0.48], [2.40, 1.35, 0.80], [0.34, 0.27, 0.42], 0.0060],
  [0.30, [0.10, 0.28, 0.68], [0.68, 0.80, 0.94], [3.50, 2.95, 2.10], [0.33, 0.39, 0.52], 0.0021],
  [0.50, [0.08, 0.27, 0.74], [0.60, 0.78, 0.95], [3.60, 3.25, 2.70], [0.34, 0.42, 0.56], 0.0014],
  [0.64, [0.11, 0.28, 0.68], [0.80, 0.80, 0.78], [3.70, 2.90, 1.80], [0.35, 0.38, 0.48], 0.0020],
  [0.72, [0.17, 0.22, 0.50], [1.30, 0.74, 0.38], [3.90, 2.20, 0.85], [0.34, 0.28, 0.32], 0.0032],
  [0.77, [0.10, 0.07, 0.28], [1.05, 0.40, 0.30], [2.60, 1.10, 0.55], [0.20, 0.15, 0.28], 0.0040],
  [0.83, [0.030, 0.020, 0.120], [0.22, 0.09, 0.24], [0.34, 0.40, 0.95], [0.12, 0.09, 0.27], 0.0046],
  [0.90, [0.015, 0.012, 0.070], [0.070, 0.050, 0.160], [0.30, 0.42, 0.95], [0.090, 0.082, 0.225], 0.0040],
  [1.00, [0.012, 0.010, 0.060], [0.050, 0.045, 0.140], [0.30, 0.42, 0.95], [0.085, 0.080, 0.220], 0.0040],
];
function palette(t) {
  t = ((t % 1) + 1) % 1;
  for (let i = 0; i < KEYS.length - 1; i++) {
    const a = KEYS[i], b = KEYS[i + 1];
    if (a[0] <= t && t <= b[0]) {
      let k = (t - a[0]) / (b[0] - a[0]); k = k * k * (3 - 2 * k);
      return [lerpCol(a[1], b[1], k), lerpCol(a[2], b[2], k), lerpCol(a[3], b[3], k), lerpCol(a[4], b[4], k), lerp(a[5], b[5], k)];
    }
  }
  return KEYS[0].slice(1);
}

const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);

export class Atmosphere {
  constructor(game) {
    this.g = game;
    const W = game.W;
    this.time = C.START_TIME; this.speed = 1 / C.DAY_LENGTH; this.frozen = false;
    this.mood = { boss: 0, portal: 0, flash: 0 }; this.moodTarget = { boss: 0, portal: 0 };
    // sun with soft shadows that keep 30% of the light
    const sun = new THREE.DirectionalLight(0xffffff, 1);
    sun.castShadow = true;
    sun.shadow.mapSize.set(game.lowGfx ? 1024 : 2048, game.lowGfx ? 1024 : 2048);
    const sc = sun.shadow.camera; sc.left = -39; sc.right = 39; sc.top = 39; sc.bottom = -39; sc.near = 1; sc.far = 260;
    sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.04; sun.shadow.radius = 3;
    sun.shadow.intensity = 1 - SHADOW_FLOOR;
    W.add(sun); W.add(sun.target);
    this.sun = sun;
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x000000, 1);
    game.scene.add(this.hemi);    // hemisphere "up" is the scene's +Y = island +Z
    game.scene.fog = new THREE.FogExp2(0x000000, 0.004);
    // sky
    this.skyU = {
      zenith: { value: new THREE.Vector3() }, horizon: { value: new THREE.Vector3() }, ground: { value: new THREE.Vector3() },
      sun_dir: { value: new THREE.Vector3(0, 0, 1) }, sun_col: { value: new THREE.Vector3() }, moon_dir: { value: new THREE.Vector3() },
      under_col: { value: new THREE.Vector3() }, under_k: { value: 0 },
      star_k: { value: 0 }, aurora_k: { value: 0 }, storm_k: { value: 1 }, sky_time: { value: 0 }, env_time: { value: 0 },
    };
    const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 48, 24),
      new THREE.ShaderMaterial({ vertexShader: SKY_VS, fragmentShader: SKY_FS, uniforms: this.skyU, side: THREE.BackSide, depthWrite: false, fog: false }));
    sky.renderOrder = -10; sky.frustumCulled = false;
    W.add(sky); this.sky = sky;
    this._buildWater();
    this._buildGlows();
    // point light pool: a fixed count so shaders never recompile when lanterns switch
    this.lanterns = [];
    this.pool = [];
    for (let i = 0; i < 4; i++) {
      const pl = new THREE.PointLight(0xffb070, 0, 16, 2);
      W.add(pl); this.pool.push(pl);
    }
    this.sunDir = new THREE.Vector3(0, 0, 1);
    this.update(0);
  }

  _buildWater() {
    const n = 161, size = 560;
    const g = new THREE.PlaneGeometry(size, size, n - 1, n - 1);   // XY plane, z up in island space
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) pos.setZ(i, C.WATER_Z);
    // depth map over the island and its new shores: R = (h + 40) / 44 over [-extent, extent]
    const N = 513, E = 256, img = new Uint16Array(N * N);
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const h = height(-E + j * (2 * E / (N - 1)), -E + i * (2 * E / (N - 1)));
      img[i * N + j] = THREE.DataUtils.toHalfFloat(clamp(h, -60, 20));
    }
    const hm = new THREE.DataTexture(img, N, N, THREE.RedFormat, THREE.HalfFloatType);
    hm.magFilter = hm.minFilter = THREE.LinearFilter; hm.needsUpdate = true;
    this.waterU = {
      heightmap: { value: hm }, extent: { value: E }, water_z: { value: C.WATER_Z }, sun_dir: { value: new THREE.Vector3() },
      sun_col: { value: new THREE.Vector3() }, ambient: { value: new THREE.Vector3() }, sky_col: { value: new THREE.Vector3() },
      fog_col: { value: new THREE.Vector3() }, fog_density: { value: 0.004 }, cam_pos: { value: new THREE.Vector3() }, env_time: { value: 0 },
      offset: { value: new THREE.Vector2() }, under_col: { value: new THREE.Vector3(0.02, 0.2, 0.24) },
    };
    const w = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: WATER_VS, fragmentShader: WATER_FS, uniforms: this.waterU, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    w.frustumCulled = false; w.renderOrder = 5;
    this.g.W.add(w); this.water = w;
  }

  _buildGlows() {
    let seed = 5;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const cloud = (n, zlo, zhi, size, rmax, wander) => {
      const pts = [], seeds = [];
      for (let guard = 0; pts.length < n && guard < n * 50; guard++) {
        const x = (rnd() * 2 - 1) * rmax, y = (rnd() * 2 - 1) * rmax, h = height(x, y);
        if (h < 1.2 || Math.hypot(x, y) > rmax) continue;
        pts.push([x, y, h + zlo + rnd() * (zhi - zlo)]); seeds.push([rnd(), size * (0.6 + rnd() * 0.8)]);
      }
      const m = new THREE.Mesh(spriteGeometry(pts, seeds), glowMaterial(wander));
      m.frustumCulled = false; m.renderOrder = 20;
      this.g.W.add(m);
      return m;
    };
    this.fireflies = cloud(1000, 0.3, 2.4, 0.09, 150, 1.6);
    this.pollen = cloud(1300, 0.6, 7.0, 0.035, 150, 2.4);
  }

  addLantern(pos) { this.lanterns.push({ pos: new THREE.Vector3(...pos) }); }
  setMood(name, k) { this.moodTarget[name] = k; }
  flash(k = 1) { this.mood.flash = Math.max(this.mood.flash, k); }
  get nightK() { const t = this.time % 1; return 1 - ss(0.21, 0.27, t) + ss(0.77, 0.84, t); }
  get isNight() { return this.nightK > 0.5; }
  clockStr() { const h = (this.time % 1) * 24; return `${String(h | 0).padStart(2, '0')}:${String(((h % 1) * 60) | 0).padStart(2, '0')}`; }

  update(dt) {
    const g = this.g;
    if (!this.frozen) this.time = (this.time + dt * this.speed) % 1;
    for (const k in this.moodTarget) this.mood[k] += (this.moodTarget[k] - this.mood[k]) * Math.min(1, dt * 1.2);
    this.mood.flash = Math.max(0, this.mood.flash - dt * 2.5);
    const t = this.time;
    let [zen, hor, sunc, amb, fogd] = palette(t), fcol;
    const nk = this.nightK, mb = this.mood.boss, mp = this.mood.portal;
    if (mb > 0.001) {
      zen = lerpCol(zen, [0.10, 0.05, 0.10], mb * 0.6); hor = lerpCol(hor, [0.70, 0.28, 0.16], mb * 0.5);
      amb = lerpCol(amb, [0.26, 0.16, 0.18], mb * 0.4); fogd = lerp(fogd, 0.005, mb);
    }
    if (mp > 0.001) {
      zen = lerpCol(zen, [0.10, 0.08, 0.34], mp * 0.55); hor = lerpCol(hor, [0.62, 0.52, 0.92], mp * 0.35);
      amb = lerpCol(amb, [0.24, 0.22, 0.40], mp * 0.5);
    }
    // the far sea darkens 10% per hundred yards; caves and chasms have no sky at all
    const D = g.ocean ? g.ocean.dark : 0, lit = 1 - D, R = g.region;
    if (D > 0.001) { const f = (c) => c.map((v) => v * lit); zen = f(zen); hor = f(hor); sunc = f(sunc); amb = f(amb); }
    if (R) { sunc = [0, 0, 0]; amb = R.ambient(); zen = hor = [0, 0, 0]; }
    const a = (t - 0.25) * Math.PI * 2, sz = Math.sin(a);
    const sunDir = new THREE.Vector3(Math.cos(a), 0.42, sz > 0 ? sz * 0.62 : sz).normalize();
    const moonDir = new THREE.Vector3(-sunDir.x, 0.25, -sunDir.z).normalize();
    const lightDir = sunDir.z > -0.02 ? sunDir : moonDir;
    const fade = ss(-0.02, 0.12, lightDir.z);
    this.sun.color.setRGB(sunc[0] * fade, sunc[1] * fade, sunc[2] * fade);
    this.sunDir.copy(lightDir);
    // shadow camera follows the player, snapped to texels
    const f = g.focusPoint(), snap = 78 / this.sun.shadow.mapSize.x;
    const fx = Math.round(f.x / snap) * snap, fy = Math.round(f.y / snap) * snap;
    this.sun.target.position.set(fx, fy, f.z);
    this.sun.position.set(fx + lightDir.x * 120, fy + lightDir.y * 120, f.z + lightDir.z * 120);
    // ambient: sky above, warm ground bounce below (matches the native build's SH fill)
    const ground = [amb[0] * 0.55 + 0.03, amb[1] * 0.42 + 0.02, amb[2] * 0.28 + 0.01];
    const P = Math.PI;
    this.hemi.color.setRGB(amb[0] * 1.25 * P / P, amb[1] * 1.25, amb[2] * 1.25);
    this.hemi.groundColor.setRGB(ground[0] * 0.9 + amb[0] * 0.35, ground[1] * 0.9 + amb[1] * 0.35, ground[2] * 0.9 + amb[2] * 0.35);
    this.hemi.intensity = P;
    // fog
    const mist = ss(0.20, 0.24, t) * (1 - ss(0.27, 0.34, t));
    const murk = [hor[0] * 0.72 + zen[0] * 0.3, hor[1] * 0.72 + zen[1] * 0.3, hor[2] * 0.7 + zen[2] * 0.32];
    fcol = lerpCol(murk, [murk[0] * 0.8 + 0.08, murk[1] * 0.8 + 0.09, murk[2] * 0.8 + 0.11], mist);
    let dens = fogd + mist * 0.006;
    let fc = fcol;
    const cam0 = g.camPanda(), wz0 = g.waterZ ? g.waterZ(cam0.x, cam0.y) : C.WATER_Z, wz = Math.abs(wz0 - C.WATER_Z) < 0.01 ? wz0 + waveZ(cam0.x, cam0.y) : wz0, under = !R && cam0.z < wz - 0.08;
    const rUnder = !!R && cam0.z < R.waterZ(cam0.x, cam0.y) - 0.05;
    g.camUnder = under || rUnder;
    if (R) { fc = R.fogColor(rUnder); dens = R.fogDensity(rUnder); }
    else if (under) {
      const dep = wz - cam0.z, k = Math.exp(-dep / 45) * lit * (0.35 + 0.65 * (1 - nk));
      fc = [0.012 * k + 0.003 * lit, 0.115 * k + 0.004 * lit, 0.165 * k + 0.008 * lit]; dens = 0.028 + 0.0005 * dep + 0.05 * D;
    } else if (D > 0) { fc = fc.map((v) => v * lit); dens += 0.012 * D; }
    g.scene.fog.color.setRGB(fc[0], fc[1], fc[2]); g.scene.fog.density = dens;
    fcol = fc;
    this.fogCol = fcol; this.fogDensity = dens;
    // sky + water
    const cam = g.camPanda();
    this.sky.position.copy(cam); this.sky.visible = !R;
    this.water.visible = !R;
    { const st = 3.5; this.waterU.offset.value.set(Math.round(cam.x / st) * st, Math.round(cam.y / st) * st); }
    this.waterU.under_col.value.set(0.012 * lit, 0.115 * lit, 0.165 * lit);
    const U = this.skyU;
    U.under_k.value = under ? 1 : 0; U.under_col.value.set(...fcol);
    U.zenith.value.set(...zen); U.horizon.value.set(...hor); U.ground.value.set(hor[0] * 0.55, hor[1] * 0.5, hor[2] * 0.45);
    U.sun_dir.value.copy(sunDir); U.sun_col.value.set(sunc[0] * (1 - nk) * 0.6 + 0.02, sunc[1] * (1 - nk) * 0.6 + 0.02, sunc[2] * (1 - nk) * 0.6 + 0.03);
    U.moon_dir.value.copy(moonDir); U.star_k.value = nk * (1 - mb * 0.6) * lit; U.aurora_k.value = mp;
    const fair = ss(0.27, 0.34, t) * (1 - ss(0.66, 0.74, t));
    U.storm_k.value = (1 - nk * 0.6) * (1 - mp * 0.8) * 0.85 * (1 - 0.7 * fair); U.sky_time.value = CLOCK.t; U.env_time.value = CLOCK.envTime; WIND_T.value = CLOCK.envTime;
    const wu = this.waterU;
    wu.sun_dir.value.copy(lightDir); wu.sun_col.value.set(sunc[0] * fade, sunc[1] * fade, sunc[2] * fade);
    wu.ambient.value.set(...amb); wu.sky_col.value.set(...lerpCol(hor, zen, 0.35)); wu.fog_col.value.set(...fcol);
    wu.fog_density.value = dens; wu.cam_pos.value.copy(cam); wu.env_time.value = CLOCK.envTime;
    // glows
    const day = (1 - nk) * (1 - mb);
    this.fireflies.material.uniforms.tint.value.set(1.6, 1.25, 0.45, nk * (1 - mp * 0.5));
    this.pollen.material.uniforms.tint.value.set(1.2, 1.1, 0.85, 0.55 * day);
    this.fireflies.visible = nk > 0.02 && !R; this.pollen.visible = day > 0.02 && !R;
    this.fireflies.material.uniforms.env_time.value = this.pollen.material.uniforms.env_time.value = CLOCK.envTime;
    // lanterns: light at dusk; the nearest few drive the real light pool
    const lk = R ? 1 : ss(0.25, 0.65, nk) + mb * 0.3;
    const order = (R ? R.lights : this.lanterns).slice().sort((A, B) => A.pos.distanceToSquared(f) - B.pos.distanceToSquared(f));
    if (R && R.fill) order.unshift(R.fill);   // a region's wide, soft fill light takes the first slot
    this.pool.forEach((pl, i) => {
      const L = order[i];
      pl.decay = L && L.flat ? 0 : 2;
      if (!L || lk < 0.02) { pl.intensity = 0; return; }
      const flick = 0.9 + 0.1 * Math.sin(CLOCK.envTime * 9 + L.pos.x);
      pl.position.copy(L.pos);
      if (L.flat) { pl.color.setRGB(...L.col); pl.intensity = L.k; pl.distance = 0; }
      else if (L.col) { pl.color.setRGB(...L.col); pl.intensity = (L.k ?? 40) * flick; pl.distance = L.dist ?? 16; }
      else { pl.color.setRGB(1.0, 0.72, 0.38); pl.intensity = 6 * lk * flick * 9; pl.distance = 16; }
    });
    if (this.glowMat) {
      const k = 0.25 + 3.2 * lk * (0.9 + 0.1 * Math.sin(CLOCK.envTime * 9));
      this.glowMat.color.setRGB(k, k * 0.62, k * 0.3);
    }
    // the player's lamp: on in caves, underwater and the far dark; at the very bottom of the dark even it gives out
    if (g.lamp && g.player) {
      const pp = g.player.pos, deepK = g.player.state === 'swim' ? ss(2, 10, wz - pp.z) : 0;
      const want = Math.max(R ? 1 : 0, deepK, ss(0.25, 0.5, D), nk * 0.35) * (1 - ss(0.88, 1, D));
      this.lampK = (this.lampK || 0) + (want - (this.lampK || 0)) * Math.min(1, dt * 3);
      const fw = g.player.forward();
      // hung ahead and above, so it lights the way rather than blowing out Antler-1
      g.lamp.position.set(pp.x + fw.x * 2.6, pp.y + fw.y * 2.6, pp.z + 2.4);
      g.lamp.intensity = this.lampK * (R ? R.lampPower : 60) * 0.24 * (g.survival ? g.survival.lampK() : 1);
      g.lamp.distance = R ? 26 : 22;
    }
    // post
    const pu = g.post.u;
    if (g.camUnder) pu.grade.value.set(0.82, 1.0, 1.12); else pu.grade.value.set(0.99, 1.0, 1.01 + 0.06 * nk);
    const S = g.survival, bk = S ? S.blackK : 0;
    if (bk > 0.001) { pu.grade.value.multiplyScalar(1 - 0.93 * bk); for (const pl of this.pool) pl.intensity *= 1 - bk; }   // the lamp is dead: pitch black
    pu.trip.value = S ? S.tripK : 0;
    pu.flash.value = this.mood.flash; pu.env_time.value = CLOCK.envTime;
  }
}
