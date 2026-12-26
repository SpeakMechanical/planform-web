// Planform rendering: appearances (PBR materials), environment lighting, ground shadows and ambient occlusion,
// render to image and turntable video, plus the touch and measuring maths of the mobile viewer.
//
// Pure parts (no three.js, tested by planform-render.test.js with node --test):
//   APPEARANCES, appearance(id)          the material library: metals, anodised colours, plastics, rubber, wood, glass
//   texture(kind, size, seed)            textures made in code: { width, height, data: Uint8ClampedArray RGBA }
//   LIGHTING, envImage(preset, w, h)     lighting presets and their equirectangular environment images
//   boxUV(pos, nor, tile)                box-projected texture coordinates in mm, for meshes that have none
//   occlusionGrid(soups, opts) / occlusion(grid, pos, nor, opts)   vertex ambient occlusion from a voxel grid
//   renderSize(w, h, scale, maxDim, maxPixels), flipRows(data, w, h)   render-to-image maths
//   turntable(pos, target, angle)        a camera position turned about the vertical axis through the target
//   touchGesture(prev, cur), isTap(...), orbitStep(...), dollyStep(...), panStep(...)   viewer touch maths
//   snapPick(hit, candidates, tol)       measure snapping to vertices and edge midpoints
//   scriptSrcs(html), PRECACHE           what the viewer's service worker keeps for offline use
//
// Browser parts (given THREE and a renderer):
//   kit(THREE, renderer)                 textures, environment maps and material styling shared by pages
//   install(ctx)                         Planform 3D: appearance in Properties, the RENDER menu in the view bar
// UMD: pages load it as window.PlanformRender, node's test runner with require(), the service worker with importScripts.
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformRender = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

/* ================================================================ appearances */
// color: null keeps the object's own colour (the plastics); tex: which generated texture, tile: its size in mm
const APPEARANCES = [
  { id: '', name: 'Plain (object colour)', group: 'Basic', color: null, metalness: 0.05, roughness: 0.6 },
  { id: 'steel-brushed', name: 'Brushed steel', group: 'Metal', color: '#b4b8bc', metalness: 1, roughness: 0.38, tex: 'brushed', tile: 40, bump: 0.15 },
  { id: 'steel-polished', name: 'Polished steel', group: 'Metal', color: '#c8ccd0', metalness: 1, roughness: 0.08 },
  { id: 'steel-mild', name: 'Mild steel (mill scale)', group: 'Metal', color: '#5e6368', metalness: 0.85, roughness: 0.55, tex: 'noise', tile: 30, bump: 0.25 },
  { id: 'steel-galv', name: 'Galvanised steel', group: 'Metal', color: '#a9b1b6', metalness: 0.9, roughness: 0.45, tex: 'spangle', tile: 60, bump: 0.05 },
  { id: 'alu-brushed', name: 'Brushed aluminium', group: 'Metal', color: '#d3d6d9', metalness: 1, roughness: 0.32, tex: 'brushed', tile: 40, bump: 0.12 },
  { id: 'alu-polished', name: 'Polished aluminium', group: 'Metal', color: '#e4e6e8', metalness: 1, roughness: 0.06 },
  { id: 'alu-cast', name: 'Cast aluminium', group: 'Metal', color: '#bfc3c6', metalness: 0.9, roughness: 0.62, tex: 'noise', tile: 20, bump: 0.35 },
  { id: 'brass', name: 'Brass', group: 'Metal', color: '#d6b56a', metalness: 1, roughness: 0.22 },
  { id: 'copper', name: 'Copper', group: 'Metal', color: '#d08a5c', metalness: 1, roughness: 0.25 },
  { id: 'anod-black', name: 'Anodised black', group: 'Anodised', color: '#26282b', metalness: 0.7, roughness: 0.42, tex: 'noise', tile: 12, bump: 0.04 },
  { id: 'anod-silver', name: 'Anodised silver', group: 'Anodised', color: '#c9ccd0', metalness: 0.8, roughness: 0.4, tex: 'noise', tile: 12, bump: 0.04 },
  { id: 'anod-red', name: 'Anodised red', group: 'Anodised', color: '#b3202a', metalness: 0.7, roughness: 0.38, tex: 'noise', tile: 12, bump: 0.04 },
  { id: 'anod-blue', name: 'Anodised blue', group: 'Anodised', color: '#1f5fb8', metalness: 0.7, roughness: 0.38, tex: 'noise', tile: 12, bump: 0.04 },
  { id: 'anod-gold', name: 'Anodised gold', group: 'Anodised', color: '#c9a03c', metalness: 0.75, roughness: 0.36, tex: 'noise', tile: 12, bump: 0.04 },
  { id: 'anod-green', name: 'Anodised green', group: 'Anodised', color: '#2f8a4a', metalness: 0.7, roughness: 0.38, tex: 'noise', tile: 12, bump: 0.04 },
  { id: 'powder-coat', name: 'Powder coat (object colour)', group: 'Paint', color: null, metalness: 0, roughness: 0.5, tex: 'noise', tile: 25, bump: 0.12 },
  { id: 'plastic-gloss', name: 'Glossy plastic (object colour)', group: 'Plastic', color: null, metalness: 0, roughness: 0.18 },
  { id: 'plastic-matte', name: 'Matte plastic (object colour)', group: 'Plastic', color: null, metalness: 0, roughness: 0.7, tex: 'noise', tile: 8, bump: 0.08 },
  { id: 'plastic-print', name: '3D print, PLA layers (object colour)', group: 'Plastic', color: null, metalness: 0, roughness: 0.5, tex: 'layers', tile: 4, bump: 0.3 },
  { id: 'nylon', name: 'Nylon, natural', group: 'Plastic', color: '#ece6d6', metalness: 0, roughness: 0.6, tex: 'noise', tile: 8, bump: 0.05 },
  { id: 'rubber', name: 'Rubber', group: 'Rubber', color: '#1e1f21', metalness: 0, roughness: 0.92, tex: 'noise', tile: 6, bump: 0.25 },
  { id: 'wood-pine', name: 'Pine', group: 'Wood', color: '#ffffff', metalness: 0, roughness: 0.65, tex: 'wood-pine', tile: 120, bump: 0.1 },
  { id: 'wood-oak', name: 'Oak', group: 'Wood', color: '#ffffff', metalness: 0, roughness: 0.55, tex: 'wood-oak', tile: 120, bump: 0.12 },
  { id: 'wood-walnut', name: 'Walnut', group: 'Wood', color: '#ffffff', metalness: 0, roughness: 0.45, tex: 'wood-walnut', tile: 120, bump: 0.1 },
  { id: 'glass', name: 'Clear glass', group: 'Glass', color: '#dfeef2', metalness: 0, roughness: 0.03, opacity: 0.28 },
  { id: 'glass-tint', name: 'Tinted glass', group: 'Glass', color: '#4f6c74', metalness: 0, roughness: 0.04, opacity: 0.5 },
  { id: 'acrylic-frost', name: 'Frosted acrylic', group: 'Glass', color: '#f2f6f8', metalness: 0, roughness: 0.55, opacity: 0.6 },
];
const BY_ID = new Map(APPEARANCES.map(a => [a.id, a]));
const appearance = id => BY_ID.get(id || '') || null;

/* ================================================================ textures */
// a small seeded generator so textures are the same every time
function rng(seed) { let a = (seed >>> 0) || 1; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
// value noise that tiles over `period` cells
function tileNoise(size, period, rand) {
  const g = new Float32Array(period * period); for (let i = 0; i < g.length; i++) g[i] = rand();
  const out = new Float32Array(size * size), s = t => t * t * (3 - 2 * t);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const fx = x / size * period, fy = y / size * period, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = s(fx - x0), ty = s(fy - y0);
    const at = (i, j) => g[((j % period) * period) + (i % period)];
    out[y * size + x] = lerp(lerp(at(x0, y0), at(x0 + 1, y0), tx), lerp(at(x0, y0 + 1), at(x0 + 1, y0 + 1), tx), ty);
  }
  return out;
}
const WOODS = { 'wood-pine': ['#e9c98f', '#c99a5b'], 'wood-oak': ['#c89a62', '#8e6436'], 'wood-walnut': ['#7a5134', '#4a2e1b'] };
const TEX_KINDS = ['brushed', 'noise', 'spangle', 'layers', 'wood-pine', 'wood-oak', 'wood-walnut'];
// Every texture tiles. Grey ones (brushed, noise, spangle, layers) are used as bump and roughness maps; wood is a colour map.
function texture(kind, size = 256, seed = 7) {
  if (!TEX_KINDS.includes(kind)) throw new Error(`Unknown texture ${kind}`);
  size = Math.max(8, size | 0);
  const rand = rng(seed + TEX_KINDS.indexOf(kind) * 101), data = new Uint8ClampedArray(size * size * 4), N = size * size;
  const put = (i, r, g, b) => { data[i * 4] = r; data[i * 4 + 1] = g; data[i * 4 + 2] = b; data[i * 4 + 3] = 255; };
  if (kind === 'brushed') {
    // long streaks along X: each row gets its own brightness, varied slowly along the row
    const rows = new Float32Array(size), drift = tileNoise(size, 4, rand);
    for (let y = 0; y < size; y++) rows[y] = rand();
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const v = 150 + 70 * (rows[y] - 0.5) + 30 * (drift[y * size + x] - 0.5) + 16 * (rand() - 0.5); put(y * size + x, v, v, v); }
  } else if (kind === 'noise') {
    const a = tileNoise(size, 16, rand), b = tileNoise(size, 64, rand);
    for (let i = 0; i < N; i++) { const v = 128 + 70 * (a[i] - 0.5) + 60 * (b[i] - 0.5) + 30 * (rand() - 0.5); put(i, v, v, v); }
  } else if (kind === 'spangle') {
    // galvanising crystals: flat cells of different brightness (a tiling Voronoi pattern)
    const P = Array.from({ length: 24 }, () => [rand() * size, rand() * size, 90 + rand() * 110]);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      let best = Infinity, v = 128;
      for (const [px, py, c] of P) for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) { const d = (x - px - ox * size) ** 2 + (y - py - oy * size) ** 2; if (d < best) { best = d; v = c; } }
      put(y * size + x, v, v, v);
    }
  } else if (kind === 'layers') {
    // printed layers: ridges along X, eight per tile
    for (let y = 0; y < size; y++) { const v = 128 + 100 * Math.sin(y / size * Math.PI * 2 * 8); for (let x = 0; x < size; x++) put(y * size + x, v + 10 * (rand() - 0.5), v, v); }
    for (let i = 0; i < N; i++) data[i * 4 + 1] = data[i * 4 + 2] = data[i * 4];
  } else {
    // wood: rings around an axis along X, bent by noise, light early wood and dark late wood
    const [c0, c1] = WOODS[kind].map(hex), n = tileNoise(size, 6, rand), fine = tileNoise(size, 48, rand), rings = kind === 'wood-pine' ? 7 : 10;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x, r = (y / size + 0.18 * n[i]) * rings, f = r - Math.floor(r), t = clamp(Math.pow(f, 2.5) + 0.25 * (fine[i] - 0.5), 0, 1);
      put(i, lerp(c0[0], c1[0], t), lerp(c0[1], c1[1], t), lerp(c0[2], c1[2], t));
    }
  }
  return { width: size, height: size, data };
}

/* ================================================================ lighting */
// hemi/sun/fill scale the page's own lights; env is how strongly the environment lights the materials
const LIGHTING = [
  { id: 'basic', name: 'Basic', hint: 'Fast modelling light, no environment' },
  { id: 'studio', name: 'Studio', hint: 'Soft boxes over a dark floor: crisp reflections on metal', hemi: 0.25, sun: 0.9, fill: 0.15, env: 1 },
  { id: 'outdoor', name: 'Outdoor', hint: 'Sky, sun and ground', hemi: 0.35, sun: 1.2, fill: 0.1, env: 0.9 },
  { id: 'neutral', name: 'Neutral', hint: 'Even grey light, no strong reflections', hemi: 0.45, sun: 0.55, fill: 0.2, env: 0.8 },
];
// An equirectangular environment image, Z up: u runs round the horizon, v from the zenith (0) to the nadir (1).
// Returns { width, height, data: Uint8ClampedArray RGBA }.
function envImage(preset, w = 256, h = 128) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const el = Math.PI / 2 - (y + 0.5) / h * Math.PI; // elevation, +90° at the top
    for (let x = 0; x < w; x++) {
      const az = (x + 0.5) / w * Math.PI * 2, sx = Math.cos(el) * Math.cos(az), sy = Math.cos(el) * Math.sin(az), sz = Math.sin(el);
      let c;
      if (preset === 'studio') {
        const wall = lerp(0.20, 0.42, clamp(sz * 0.5 + 0.5, 0, 1));
        c = sz < -0.05 ? [0.14, 0.14, 0.15] : [wall, wall, wall * 1.03];
        // two soft boxes and a top light
        const box = (az0, el0, aw, eh, k) => { let da = Math.abs(((az - az0 + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI); const de = Math.abs(el - el0); const e = Math.max(da / aw, de / eh); return e < 1 ? k * clamp((1 - e) * 4, 0, 1) : 0; };
        const L = box(0.6, 0.45, 0.45, 0.3, 1) + box(3.6, 0.35, 0.35, 0.25, 0.7) + (sz > 0.93 ? 0.9 : 0);
        c = c.map(v => v + L);
      } else if (preset === 'outdoor') {
        if (sz >= 0) { const t = Math.pow(1 - sz, 3); c = [lerp(0.30, 0.78, t), lerp(0.52, 0.86, t), lerp(0.86, 0.95, t)]; }
        else { const t = clamp(-sz * 3, 0, 1); c = [lerp(0.46, 0.30, t), lerp(0.44, 0.33, t), lerp(0.36, 0.24, t)]; }
        const sun = [0.45, -0.6, 0.66], sl = Math.hypot(...sun), d = (sx * sun[0] + sy * sun[1] + sz * sun[2]) / sl;
        if (d > 0.995) c = [1, 0.97, 0.9]; else if (d > 0.95) c = c.map(v => v + 0.4 * (d - 0.95) / 0.045);
      } else { // neutral
        const t = clamp(sz * 0.5 + 0.5, 0, 1), v = lerp(0.35, 0.8, t); c = [v, v, v];
      }
      const i = (y * w + x) * 4; data[i] = clamp(c[0], 0, 1) * 255; data[i + 1] = clamp(c[1], 0, 1) * 255; data[i + 2] = clamp(c[2], 0, 1) * 255; data[i + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

/* ================================================================ texture coordinates */
// Box projection: each vertex takes the two coordinates across its normal's main axis, in tiles of `tile` mm.
function boxUV(pos, nor, tile = 50) {
  const n = pos.length / 3, uv = new Float32Array(n * 2), k = 1 / (tile || 1);
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    const ax = nor ? Math.abs(nor[i * 3]) : 0, ay = nor ? Math.abs(nor[i * 3 + 1]) : 0, az = nor ? Math.abs(nor[i * 3 + 2]) : 1;
    let u, v; if (az >= ax && az >= ay) { u = x; v = y; } else if (ax >= ay) { u = y; v = z; } else { u = x; v = z; }
    uv[i * 2] = u * k; uv[i * 2 + 1] = v * k;
  }
  return uv;
}

/* ================================================================ ambient occlusion */
// soups: [Float32Array of world-space triangle corners, 9 numbers a triangle]. The solids are marked into a voxel grid;
// occlusion() then sends a few rays from each vertex over its hemisphere and counts how many hit something.
function occlusionGrid(soups, opts = {}) {
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const P of soups) for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { if (P[i + k] < lo[k]) lo[k] = P[i + k]; if (P[i + k] > hi[k]) hi[k] = P[i + k]; }
  if (!(lo[0] <= hi[0])) return null;
  const size = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]], res = opts.res || 64;
  const cell = Math.max(1e-6, Math.max(...size) / res), pad = 2;
  lo = lo.map(v => v - pad * cell);
  const dims = size.map(s => Math.min(res + 2 * pad + 1, Math.ceil(s / cell) + 2 * pad + 1));
  const occ = new Uint8Array(dims[0] * dims[1] * dims[2]);
  const mark = (x, y, z) => { const i = Math.floor((x - lo[0]) / cell), j = Math.floor((y - lo[1]) / cell), k = Math.floor((z - lo[2]) / cell); if (i >= 0 && j >= 0 && k >= 0 && i < dims[0] && j < dims[1] && k < dims[2]) occ[(k * dims[1] + j) * dims[0] + i] = 1; };
  for (const P of soups) for (let t = 0; t < P.length; t += 9) {
    const e = Math.max(Math.hypot(P[t + 3] - P[t], P[t + 4] - P[t + 1], P[t + 5] - P[t + 2]), Math.hypot(P[t + 6] - P[t], P[t + 7] - P[t + 1], P[t + 8] - P[t + 2]), Math.hypot(P[t + 6] - P[t + 3], P[t + 7] - P[t + 4], P[t + 8] - P[t + 5]));
    const n = Math.min(400, Math.ceil(e / (cell * 0.7)) + 1);
    for (let a = 0; a <= n; a++) for (let b = 0; a + b <= n; b++) { const u = a / n, v = b / n, w = 1 - u - v; mark(P[t] * w + P[t + 3] * u + P[t + 6] * v, P[t + 1] * w + P[t + 4] * u + P[t + 7] * v, P[t + 2] * w + P[t + 5] * u + P[t + 8] * v); }
  }
  return { lo, cell, dims, occ, ground: opts.ground == null ? null : opts.ground };
}
// 14 directions spread over the upper hemisphere (z > 0), turned onto each normal
const HEMI = (() => { const out = [], g = Math.PI * (3 - Math.sqrt(5)); for (let i = 0; i < 14; i++) { const z = 0.15 + 0.85 * (i + 0.5) / 14, r = Math.sqrt(1 - z * z), a = i * g; out.push([r * Math.cos(a), r * Math.sin(a), z]); } return out; })();
// pos, nor: Float32Array per vertex (world space). Returns Float32Array in [0, 1]: 1 = open, lower = more hidden.
function occlusion(grid, pos, nor, opts = {}) {
  const n = pos.length / 3, out = new Float32Array(n).fill(1); if (!grid) return out;
  const { lo, cell, dims, occ, ground } = grid, steps = opts.steps || 7, strength = opts.strength == null ? 0.85 : opts.strength;
  const solid = (x, y, z) => { if (ground != null && z < ground) return true; const i = Math.floor((x - lo[0]) / cell), j = Math.floor((y - lo[1]) / cell), k = Math.floor((z - lo[2]) / cell); return i >= 0 && j >= 0 && k >= 0 && i < dims[0] && j < dims[1] && k < dims[2] && occ[(k * dims[1] + j) * dims[0] + i] === 1; };
  for (let v = 0; v < n; v++) {
    let nx = nor[v * 3], ny = nor[v * 3 + 1], nz = nor[v * 3 + 2]; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    // a frame around the normal
    let tx = Math.abs(nz) < 0.9 ? -ny : 0, ty = Math.abs(nz) < 0.9 ? nx : -nz, tz = Math.abs(nz) < 0.9 ? 0 : ny; const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
    const bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx;
    const ox = pos[v * 3] + nx * cell * 1.5, oy = pos[v * 3 + 1] + ny * cell * 1.5, oz = pos[v * 3 + 2] + nz * cell * 1.5;
    let hits = 0, wsum = 0;
    for (const [a, b, c] of HEMI) {
      const dx = tx * a + bx * b + nx * c, dy = ty * a + by * b + ny * c, dz = tz * a + bz * b + nz * c; wsum += c;
      for (let s = 1; s <= steps; s++) { const d = s * cell; if (solid(ox + dx * d, oy + dy * d, oz + dz * d)) { hits += c * (1 - 0.5 * (s - 1) / steps); break; } }
    }
    out[v] = clamp(1 - strength * hits / wsum, 0, 1);
  }
  return out;
}

/* ================================================================ render to image */
// The pixel size of an image `scale` times the screen size, kept within the GPU's limit on either side and a total
// pixel budget, with the screen's aspect ratio. Returns { width, height, scale } where scale is what was achieved.
function renderSize(w, h, scale = 2, maxDim = 8192, maxPixels = 40e6) {
  w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
  let s = Math.max(0.1, +scale || 1);
  s = Math.min(s, maxDim / w, maxDim / h, Math.sqrt(maxPixels / (w * h)));
  const width = Math.max(1, Math.min(maxDim, Math.floor(w * s + 1e-9))), height = Math.max(1, Math.min(maxDim, Math.floor(h * s + 1e-9)));
  return { width, height, scale: s };
}
// WebGL reads rows bottom first; an image wants them top first. Flips RGBA rows in place and returns the array.
function flipRows(data, w, h) {
  const row = w * 4, tmp = new (data.constructor)(row);
  for (let y = 0; y < h >> 1; y++) { const a = y * row, b = (h - 1 - y) * row; tmp.set(data.subarray(a, a + row)); data.copyWithin(a, b, b + row); data.set(tmp, b); }
  return data;
}
// Blending leaves colours multiplied by their alpha where the background is transparent (glass, shadow); a PNG wants
// them straight. Works in place on RGBA bytes and returns the array.
function unpremultiply(data) {
  for (let i = 0; i < data.length; i += 4) { const a = data[i + 3]; if (a > 0 && a < 255) { const k = 255 / a; data[i] = Math.min(255, Math.round(data[i] * k)); data[i + 1] = Math.min(255, Math.round(data[i + 1] * k)); data[i + 2] = Math.min(255, Math.round(data[i + 2] * k)); } }
  return data;
}
// the camera turned by `angle` (radians) about the vertical (Z) axis through the target
function turntable(pos, target, angle) {
  const dx = pos[0] - target[0], dy = pos[1] - target[1], c = Math.cos(angle), s = Math.sin(angle);
  return [target[0] + dx * c - dy * s, target[1] + dx * s + dy * c, pos[2]];
}
// a WebM type this browser can record, or ''
function videoType(isSupported) { for (const t of ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']) if (isSupported(t)) return t; return ''; }

/* ================================================================ touch */
// prev, cur: the same touches ([{x, y}], same order) before and after a move.
// One finger orbits; two fingers pinch to zoom, move together to pan and turn to twist.
function touchGesture(prev, cur) {
  if (!prev || !cur || prev.length !== cur.length || !cur.length) return { kind: 'none' };
  if (cur.length === 1) return { kind: 'orbit', dx: cur[0].x - prev[0].x, dy: cur[0].y - prev[0].y };
  const [a0, b0] = prev, [a1, b1] = cur;
  const d0 = Math.hypot(b0.x - a0.x, b0.y - a0.y), d1 = Math.hypot(b1.x - a1.x, b1.y - a1.y);
  const m0 = [(a0.x + b0.x) / 2, (a0.y + b0.y) / 2], m1 = [(a1.x + b1.x) / 2, (a1.y + b1.y) / 2];
  const t0 = Math.atan2(b0.y - a0.y, b0.x - a0.x), t1 = Math.atan2(b1.y - a1.y, b1.x - a1.x);
  let twist = t1 - t0; if (twist > Math.PI) twist -= 2 * Math.PI; if (twist < -Math.PI) twist += 2 * Math.PI;
  // zoom: how much the camera distance is multiplied by (fingers apart -> closer)
  return { kind: 'pinch', zoom: d1 > 1e-6 && d0 > 1e-6 ? d0 / d1 : 1, pan: [m1[0] - m0[0], m1[1] - m0[1]], twist, mid: m1 };
}
// a touch that ended near where it started, quickly, is a tap
function isTap(down, up, ms, tol = 10, maxMs = 400) { return !!down && !!up && Math.hypot(up.x - down.x, up.y - down.y) <= tol && ms <= maxMs; }
// Orbit, Z up: dx, dy in pixels over a viewport `height` px high turn the camera about the target.
// Returns the new camera position; the polar angle stays clear of the poles.
function orbitStep(pos, target, dx, dy, height, speed = 1) {
  const v = [pos[0] - target[0], pos[1] - target[1], pos[2] - target[2]], r = Math.hypot(...v) || 1;
  let theta = Math.atan2(v[1], v[0]), phi = Math.acos(clamp(v[2] / r, -1, 1));
  const k = 2 * Math.PI / Math.max(1, height) * speed;
  theta -= dx * k; phi = clamp(phi - dy * k, 0.01, Math.PI - 0.01);
  return [target[0] + r * Math.sin(phi) * Math.cos(theta), target[1] + r * Math.sin(phi) * Math.sin(theta), target[2] + r * Math.cos(phi)];
}
// move the camera towards (factor < 1) or away from the target, keeping the distance within [min, max]
function dollyStep(pos, target, factor, min = 1e-3, max = 1e7) {
  const v = [pos[0] - target[0], pos[1] - target[1], pos[2] - target[2]], r = Math.hypot(...v) || 1, r2 = clamp(r * factor, min, max);
  return v.map((c, i) => target[i] + c * r2 / r);
}
// Pan by (dx, dy) pixels: right and up are the camera's screen axes (unit vectors), worldPerPx the size of a pixel at
// the target. Returns the offset to add to both the camera and the target (dragging right moves the model right).
function panStep(right, up, dx, dy, worldPerPx) { return [0, 1, 2].map(i => (-right[i] * dx + up[i] * dy) * worldPerPx); }
// the size of one screen pixel at distance `dist` for a perspective camera with vertical field of view fovDeg
const pxSize = (dist, fovDeg, heightPx) => 2 * dist * Math.tan(fovDeg * Math.PI / 360) / Math.max(1, heightPx);

/* ================================================================ measure snapping */
// hit: [x, y, z]; candidates: [{ p: [x, y, z], kind }]. Of the candidates within tol (mm), a vertex beats a centre,
// a centre a midpoint and a midpoint a point on an edge; the nearer wins within a kind. Otherwise the hit itself, kind 'face'.
function snapPick(hit, candidates, tol) {
  const rank = { vertex: 0, centre: 1, mid: 2, edge: 3 };
  let best = null, bd = Infinity, br = Infinity;
  for (const c of candidates || []) {
    const d = Math.hypot(c.p[0] - hit[0], c.p[1] - hit[1], c.p[2] - hit[2]), r = c.kind in rank ? rank[c.kind] : 9;
    if (d > tol) continue;
    if (r < br || (r === br && d < bd)) { best = c; bd = d; br = r; }
  }
  return best ? { p: best.p.slice(), kind: best.kind, d: bd } : { p: hit.slice(), kind: 'face', d: 0 };
}
// the corners and edge midpoints of a triangle (9 numbers), and the nearest point on its edges to `hit`
function triangleSnaps(T, hit) {
  const P = [[T[0], T[1], T[2]], [T[3], T[4], T[5]], [T[6], T[7], T[8]]], out = P.map(p => ({ p, kind: 'vertex' }));
  for (let i = 0; i < 3; i++) {
    const a = P[i], b = P[(i + 1) % 3]; out.push({ p: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], kind: 'mid' });
    if (hit) { const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1, t = clamp(((hit[0] - a[0]) * ab[0] + (hit[1] - a[1]) * ab[1] + (hit[2] - a[2]) * ab[2]) / L, 0, 1); out.push({ p: [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t], kind: 'edge' }); }
  }
  return out;
}

/* ================================================================ offline viewer */
// what the viewer needs offline besides Planform 3D's own scripts, which scriptSrcs() reads from planform-3d.html
const PRECACHE = ['planform-view.html', 'planform-view.webmanifest', 'planform-icon.svg', 'icon.png', 'planform-render.js', 'planform-pack.js',
  'planform-3d.html', 'vendor/three/three.min.js', 'vendor/three/OrbitControls.js', 'vendor/three/TransformControls.js', 'vendor/fonts/LiberationSans-Regular.ttf'];
function scriptSrcs(html) {
  const out = [], re = /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi; let m;
  while ((m = re.exec(html))) { const s = m[1]; if (!/^(https?:)?\/\//i.test(s) && !s.startsWith('data:') && !out.includes(s)) out.push(s.replace(/^\.\//, '')); }
  return out;
}

/* ================================================================ browser: materials and environments */
function kit(THREE, renderer) {
  const texCache = new Map(), envCache = new Map();
  let pmrem = null;
  function tex(kind) {
    if (texCache.has(kind)) return texCache.get(kind);
    const t = texture(kind, 256), dt = new THREE.DataTexture(new Uint8Array(t.data.buffer), t.width, t.height, THREE.RGBAFormat);
    dt.wrapS = dt.wrapT = THREE.RepeatWrapping; dt.magFilter = THREE.LinearFilter; dt.minFilter = THREE.LinearMipmapLinearFilter; dt.generateMipmaps = true;
    dt.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 1); dt.needsUpdate = true;
    texCache.set(kind, dt); return dt;
  }
  function env(preset) {
    if (!preset || preset === 'basic') return null;
    if (envCache.has(preset)) return envCache.get(preset);
    const im = envImage(preset, 512, 256), dt = new THREE.DataTexture(new Uint8Array(im.data.buffer), im.width, im.height, THREE.RGBAFormat);
    dt.mapping = THREE.EquirectangularReflectionMapping; dt.magFilter = dt.minFilter = THREE.LinearFilter; dt.generateMipmaps = false; dt.flipY = false; dt.needsUpdate = true;
    // the image is made Z up (row 0 at the zenith); a sphere's UVs are Y up with v = 1 at the top, so the rows are
    // flipped and the sphere turned to stand on Z, then PMREM filters it for the materials
    flipRows(dt.image.data, im.width, im.height);
    if (!pmrem) pmrem = new THREE.PMREMGenerator(renderer);
    const s = new THREE.Scene(), sky = new THREE.Mesh(new THREE.SphereGeometry(10, 64, 32), new THREE.MeshBasicMaterial({ map: dt, side: THREE.BackSide }));
    sky.rotation.x = Math.PI / 2; s.add(sky);
    const rt = pmrem.fromScene(s, 0, 0.1, 100); sky.geometry.dispose(); sky.material.dispose(); dt.dispose();
    envCache.set(preset, rt.texture); return rt.texture;
  }
  // style a MeshStandardMaterial for an appearance. geo gets box UVs when the appearance has a texture.
  // basic: no environment, so metals are toned down (a metal with nothing to reflect renders black).
  function style(m, geo, id, opts = {}) {
    const a = appearance(id);
    m.map = null; m.roughnessMap = null; m.bumpMap = null; m.envMapIntensity = 1;
    if (!a || !a.id) { m.metalness = 0.05; m.roughness = 0.6; m.needsUpdate = true; return a; }
    if (a.color) m.color.set(a.color);
    m.metalness = opts.basic ? Math.min(a.metalness, 0.35) : a.metalness;
    m.roughness = opts.basic ? Math.max(a.roughness, 0.3) : a.roughness;
    if (a.tex && geo) {
      const pos = geo.attributes.position; if (!geo.attributes.normal) geo.computeVertexNormals();
      if (geo.userData.pfTile !== a.tile || !geo.attributes.uv) { geo.setAttribute('uv', new THREE.BufferAttribute(boxUV(pos.array, geo.attributes.normal.array, a.tile), 2)); geo.userData.pfTile = a.tile; }
      const t = tex(a.tex);
      if (a.tex.startsWith('wood')) { m.map = t; m.bumpMap = t; } else { m.roughnessMap = a.tex === 'brushed' || a.tex === 'spangle' ? t : null; m.bumpMap = t; }
      m.bumpScale = (a.bump || 0.1) * (opts.bumpScale || 1);
    }
    if (a.opacity != null && !opts.keepOpacity) { m.transparent = true; m.opacity = a.opacity; m.depthWrite = false; }
    m.needsUpdate = true; return a;
  }
  return { tex, env, style, dispose() { for (const t of texCache.values()) t.dispose(); for (const t of envCache.values()) t.dispose(); texCache.clear(); envCache.clear(); if (pmrem) pmrem.dispose(); pmrem = null; } };
}

/* ================================================================ browser: Planform 3D */
// ctx: { THREE, renderer, scene, canvas, roots, byId, sun, fill, cam (getter), orbit, requestRender, pushUndo, refresh,
//   toast, download, esc, name(), viewsBox, stage, forRender(edges) -> restore() }
function install(ctx) {
  const { THREE, renderer, scene } = ctx, K = kit(THREE, renderer);
  const PREF = 'planform-render-v1';
  const st = Object.assign({ light: 'basic', shadows: false, ao: false, scale: 2, bg: 'transparent', edges: true, secs: 6 }, (() => { try { return JSON.parse(localStorage.getItem(PREF)) || {}; } catch (_) { return {}; } })());
  const savePref = () => { try { localStorage.setItem(PREF, JSON.stringify(st)); } catch (_) {} };
  const hemi = scene.children.find(c => c.isHemisphereLight), base = { hemi: hemi ? hemi.intensity : 0, sun: ctx.sun.intensity, fill: ctx.fill ? ctx.fill.intensity : 0, sunPos: ctx.sun.position.clone() };
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.28 })); ground.receiveShadow = true; ground.visible = false; ground.raycast = () => {}; scene.add(ground);
  scene.add(ctx.sun.target);

  /* ---- the RENDER menu in the view bar */
  const css = document.createElement('style');
  css.textContent = `.pf-rbtn[aria-expanded="true"]{border-color:var(--accent)!important;color:var(--accent)}
.pf-rmenu{position:absolute;right:10px;top:42px;z-index:30;width:270px;max-width:calc(100% - 20px);max-height:calc(100% - 60px);overflow:auto;background:var(--panel);border:1px solid var(--rule);border-radius:6px;box-shadow:0 8px 24px rgba(0,0,0,.18);padding:10px 12px;font-size:12.5px}
.pf-rmenu h3{margin:8px 0 6px;font-size:10.5px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);font-weight:600}.pf-rmenu h3:first-child{margin-top:0}
.pf-rmenu .seg{display:flex;flex-wrap:wrap;gap:4px}.pf-rmenu .seg button{flex:1;padding:4px 6px}
.pf-rmenu label.chk{display:flex;align-items:center;gap:6px;margin:4px 0}.pf-rmenu .row{display:flex;gap:6px;align-items:center;margin:5px 0}.pf-rmenu .row>span{flex:0 0 76px;color:var(--muted)}
.pf-rmenu select{flex:1;min-width:0}.pf-rmenu .go{width:100%;margin-top:6px}.pf-rmenu output{font-family:var(--f-mono);font-size:11.5px;color:var(--muted)}`;
  document.head.appendChild(css);
  const btn = document.createElement('button'); btn.className = 'pf-rbtn'; btn.textContent = 'RENDER'; btn.title = 'Lighting, shadows, ambient occlusion, render to image and turntable video'; btn.setAttribute('aria-expanded', 'false');
  ctx.viewsBox.appendChild(btn);
  const menu = document.createElement('div'); menu.className = 'pf-rmenu'; menu.hidden = true; menu.setAttribute('role', 'dialog'); menu.setAttribute('aria-label', 'Render');
  ctx.stage.appendChild(menu);
  const opt = (v, t, cur) => `<option value="${v}"${String(v) === String(cur) ? ' selected' : ''}>${t}</option>`;
  function drawMenu() {
    const sz = screenSize(), r = renderSize(sz.w, sz.h, st.scale, maxDim());
    menu.innerHTML = `<h3>Lighting</h3><div class="seg" role="group" aria-label="Lighting">${LIGHTING.map(L => `<button class="btn" data-light="${L.id}" aria-pressed="${st.light === L.id}" title="${L.hint}">${L.name}</button>`).join('')}</div>
      <label class="chk"><input type="checkbox" id="pfShadow"${st.shadows ? ' checked' : ''}> Ground shadows</label>
      <label class="chk"><input type="checkbox" id="pfAO"${st.ao ? ' checked' : ''}> Ambient occlusion</label>
      <h3>Image</h3>
      <div class="row"><span>Size</span><select id="pfScale">${[2, 3, 4].map(s => opt(s, s + '× screen', st.scale)).join('')}</select></div>
      <div class="row"><span>Background</span><select id="pfBg">${opt('transparent', 'Transparent', st.bg)}${opt('white', 'White', st.bg)}${opt('scene', 'As on screen', st.bg)}</select></div>
      <label class="chk"><input type="checkbox" id="pfEdges"${st.edges ? ' checked' : ''}> Show edges</label>
      <output id="pfPx">${r.width} × ${r.height} px</output>
      <button class="btn primary go" id="pfPng">Save PNG</button>
      <h3>Turntable video</h3>
      <div class="row"><span>Length</span><select id="pfSecs">${[4, 6, 10].map(s => opt(s, s + ' s, one turn', st.secs)).join('')}</select></div>
      <button class="btn go" id="pfWebm">Record WebM</button>`;
  }
  const open = on => { menu.hidden = !on; btn.setAttribute('aria-expanded', String(on)); if (on) drawMenu(); };
  btn.onclick = e => { e.currentTarget.blur(); open(menu.hidden); };
  document.addEventListener('pointerdown', e => { if (!menu.hidden && !menu.contains(e.target) && e.target !== btn) open(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !menu.hidden) open(false); });
  menu.addEventListener('click', e => {
    const L = e.target.closest('[data-light]'); if (L) { st.light = L.dataset.light; savePref(); applyLight(); drawMenu(); return; }
    if (e.target.id === 'pfPng') return renderPNG();
    if (e.target.id === 'pfWebm') return recordTurntable();
  });
  menu.addEventListener('change', e => {
    const t = e.target;
    if (t.id === 'pfShadow') { st.shadows = t.checked; applyLight(); }
    else if (t.id === 'pfAO') { st.ao = t.checked; scheduleAO(); }
    else if (t.id === 'pfScale') { st.scale = +t.value; drawMenu(); }
    else if (t.id === 'pfBg') st.bg = t.value;
    else if (t.id === 'pfEdges') st.edges = t.checked;
    else if (t.id === 'pfSecs') st.secs = +t.value;
    savePref();
  });

  /* ---- lighting, shadows */
  function bounds() {
    const b = new THREE.Box3();
    for (const r of ctx.roots.values()) if (r.visible) b.expandByObject(r.userData.mesh);
    return b;
  }
  function applyLight(quiet) {
    const L = LIGHTING.find(x => x.id === st.light) || LIGHTING[0], fancy = L.id !== 'basic';
    scene.environment = K.env(L.id);
    if (hemi) hemi.intensity = fancy ? L.hemi : base.hemi;
    ctx.sun.intensity = fancy ? L.sun : base.sun; if (ctx.fill) ctx.fill.intensity = fancy ? L.fill : base.fill;
    renderer.shadowMap.enabled = st.shadows; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    ctx.sun.castShadow = st.shadows; ground.visible = st.shadows;
    for (const r of ctx.roots.values()) { const m = r.userData.mesh; m.castShadow = st.shadows; m.receiveShadow = st.shadows; m.material.envMapIntensity = fancy ? L.env : 1; }
    frame(); if (!quiet) ctx.refresh(false);
  }
  // fit the sun's shadow camera and the ground to the model
  function frame() {
    const b = bounds();
    if (b.isEmpty() || !st.shadows) { ctx.sun.position.copy(base.sunPos); ctx.sun.target.position.set(0, 0, 0); ctx.sun.target.updateMatrixWorld(); return; }
    const c = b.getCenter(new THREE.Vector3()), R = Math.max(1, b.getSize(new THREE.Vector3()).length() / 2);
    ctx.sun.target.position.copy(c); ctx.sun.target.updateMatrixWorld();
    ctx.sun.position.copy(c).addScaledVector(base.sunPos.clone().normalize(), R * 3);
    const sc = ctx.sun.shadow.camera; sc.left = sc.bottom = -R * 1.6; sc.right = sc.top = R * 1.6; sc.near = R * 0.5; sc.far = R * 6; sc.updateProjectionMatrix();
    ctx.sun.shadow.mapSize.set(2048, 2048); ctx.sun.shadow.bias = -0.0005; ctx.sun.shadow.normalBias = R * 0.002; ctx.sun.shadow.radius = 3;
    if (ctx.sun.shadow.map) { ctx.sun.shadow.map.dispose(); ctx.sun.shadow.map = null; }
    ground.position.set(c.x, c.y, b.min.z - R * 0.001); ground.scale.set(R * 8, R * 8, 1); ground.updateMatrixWorld();
  }

  /* ---- ambient occlusion: vertex shading worked out on the CPU when the scene changes */
  let aoT = 0;
  function scheduleAO() { clearTimeout(aoT); aoT = setTimeout(applyAO, 150); }
  function applyAO() {
    const meshes = [...ctx.roots.values()].filter(r => r.visible).map(r => r.userData.mesh);
    for (const m of [...ctx.roots.values()].map(r => r.userData.mesh)) if (!st.ao && m.userData.pfBase) { m.geometry.dispose(); m.geometry = m.userData.pfBase; delete m.userData.pfBase; m.material.vertexColors = false; m.material.needsUpdate = true; }
    if (!st.ao) return ctx.requestRender();
    const soups = [], world = [];
    for (const m of meshes) {
      m.updateMatrixWorld(true);
      const g = m.userData.pfBase || m.geometry, P = g.attributes.position.array, N = g.attributes.normal ? g.attributes.normal.array : null, idx = g.index ? g.index.array : null;
      const wp = new Float32Array(P.length), wn = new Float32Array(P.length), v = new THREE.Vector3(), nm = new THREE.Matrix3().getNormalMatrix(m.matrixWorld);
      for (let i = 0; i < P.length; i += 3) { v.fromArray(P, i).applyMatrix4(m.matrixWorld).toArray(wp, i); if (N) v.fromArray(N, i).applyMatrix3(nm).normalize().toArray(wn, i); else wn[i + 2] = 1; }
      let soup = wp; if (idx) { soup = new Float32Array(idx.length * 3); for (let i = 0; i < idx.length; i++) { soup[i * 3] = wp[idx[i] * 3]; soup[i * 3 + 1] = wp[idx[i] * 3 + 1]; soup[i * 3 + 2] = wp[idx[i] * 3 + 2]; } }
      if (!m.material.transparent) soups.push(soup); world.push([m, wp, wn]);
    }
    const b = bounds(), grid = occlusionGrid(soups, { res: 72, ground: b.isEmpty() ? null : b.min.z - 1e-3 });
    for (const [m, wp, wn] of world) {
      const ao = occlusion(grid, wp, wn), col = new Float32Array(ao.length * 3); for (let i = 0; i < ao.length; i++) col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = ao[i];
      if (!m.userData.pfBase) { m.userData.pfBase = m.geometry; m.geometry = m.geometry.clone(); }
      m.geometry.setAttribute('color', new THREE.BufferAttribute(col, 3)); m.material.vertexColors = true; m.material.needsUpdate = true;
    }
    ctx.requestRender();
  }

  /* ---- per object: called by sync() for every part, after its colour and selection are set */
  let frameT = 0;
  function styleRoot(r, o) {
    const m = r.userData.mesh, a = K.style(m.material, m.geometry, o.hole ? '' : o.appearance, { basic: st.light === 'basic', keepOpacity: o.hole });
    const L = LIGHTING.find(x => x.id === st.light); m.material.envMapIntensity = L && L.env ? L.env : 1;
    m.castShadow = m.receiveShadow = st.shadows; m.material.vertexColors = !!(st.ao && m.userData.pfBase);
    clearTimeout(frameT); frameT = setTimeout(() => { if (st.shadows) frame(); if (st.ao) applyAO(); ctx.requestRender(); }, 200);
  }

  /* ---- Properties: the appearance picker */
  function props(o) {
    if (o.hole) return '';
    const groups = [...new Set(APPEARANCES.map(a => a.group))];
    return `<label class="prop"><span>Appearance</span><select id="pLook" title="How the part looks when rendered: metal, plastic, wood, glass…">${groups.map(g => `<optgroup label="${g}">${APPEARANCES.filter(a => a.group === g).map(a => opt(a.id, ctx.esc(a.name), o.appearance || '')).join('')}</optgroup>`).join('')}</select></label>`;
  }
  function onChange(e) {
    if (e.target.id !== 'pLook') return;
    const items = ctx.selected(); if (!items.length) return;
    ctx.pushUndo(); for (const o of items) { if (e.target.value) o.appearance = e.target.value; else delete o.appearance; }
    if (st.light === 'basic' && e.target.value && (appearance(e.target.value) || {}).metalness > 0.5) ctx.toast('Metals show their reflections under Studio, Outdoor or Neutral lighting (RENDER menu).');
    ctx.refresh();
  }

  /* ---- render to image */
  const screenSize = () => { const s = renderer.getSize(new THREE.Vector2()); return { w: s.x, h: s.y }; };
  function maxDim() { const gl = renderer.getContext(); return Math.min(renderer.capabilities.maxTextureSize || 4096, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) || 4096, 8192); }
  function withBackground(bg, fn) {
    const prevBg = scene.background, prevC = renderer.getClearColor(new THREE.Color()), prevA = renderer.getClearAlpha();
    if (bg === 'transparent') { scene.background = null; renderer.setClearColor(0x000000, 0); }
    else if (bg === 'white') { scene.background = new THREE.Color('#ffffff'); }
    try { return fn(); } finally { scene.background = prevBg; renderer.setClearColor(prevC, prevA); }
  }
  async function renderPNG() {
    const sz = screenSize(), size = renderSize(sz.w, sz.h, st.scale, maxDim()), cam = ctx.cam;
    const restore = ctx.forRender(st.edges);
    if (st.shadows) frame(); if (st.ao) applyAO();
    let pixels;
    try {
      const Ctor = renderer.capabilities.isWebGL2 && THREE.WebGLMultisampleRenderTarget ? THREE.WebGLMultisampleRenderTarget : THREE.WebGLRenderTarget;
      const rt = new Ctor(size.width, size.height, { format: THREE.RGBAFormat, type: THREE.UnsignedByteType, depthBuffer: true });
      if (rt.samples != null) rt.samples = 4;
      pixels = new Uint8Array(size.width * size.height * 4);
      withBackground(st.bg, () => { renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, cam); renderer.readRenderTargetPixels(rt, 0, 0, size.width, size.height, pixels); renderer.setRenderTarget(null); });
      rt.dispose();
    } catch (err) { renderer.setRenderTarget(null); restore(); return ctx.toast(`Could not render the image: ${err.message || err}`, true); }
    restore();
    unpremultiply(flipRows(pixels, size.width, size.height));
    const c = document.createElement('canvas'); c.width = size.width; c.height = size.height;
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer), size.width, size.height), 0, 0);
    const blob = await new Promise(res => c.toBlob(res, 'image/png'));
    ctx.download(blob, `${ctx.name()}.png`);
    window.__pfLastRender = { width: size.width, height: size.height, bytes: blob.size, bg: st.bg }; // for browser checks
    ctx.toast(`Saved a ${size.width} × ${size.height} px PNG.`);
  }

  /* ---- turntable video */
  let recording = false;
  function recordTurntable() {
    if (recording) return;
    const type = window.MediaRecorder && ctx.canvas.captureStream ? videoType(t => MediaRecorder.isTypeSupported(t)) : '';
    if (!type) return ctx.toast('This browser cannot record WebM video.', true);
    open(false); recording = true;
    const restore = ctx.forRender(st.edges), cam = ctx.cam, p0 = cam.position.toArray(), t0 = ctx.orbit.target.toArray(), was = ctx.orbit.enabled;
    ctx.orbit.enabled = false; if (st.shadows) frame(); if (st.ao) applyAO();
    const stream = ctx.canvas.captureStream(30), rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8e6 }), parts = [];
    rec.ondataavailable = e => { if (e.data && e.data.size) parts.push(e.data); };
    rec.onstop = () => {
      stream.getTracks().forEach(t => t.stop()); cam.position.fromArray(p0); cam.lookAt(ctx.orbit.target); ctx.orbit.enabled = was; ctx.orbit.update(); restore(); recording = false;
      const blob = new Blob(parts, { type: 'video/webm' }); ctx.download(blob, `${ctx.name()} turntable.webm`); window.__pfLastVideo = { bytes: blob.size };
      ctx.toast(`Saved a ${st.secs} s turntable video.`);
    };
    const ms = st.secs * 1000; let start = 0;
    const step = now => {
      if (!start) { start = now; rec.start(250); }
      const t = Math.min(1, (now - start) / ms);
      cam.position.fromArray(turntable(p0, t0, t * Math.PI * 2)); cam.lookAt(ctx.orbit.target); renderer.render(scene, cam);
      if (t < 1) requestAnimationFrame(step); else setTimeout(() => rec.stop(), 120);
    };
    ctx.toast('Recording the turntable…'); requestAnimationFrame(step);
  }

  applyLight(true); // the page's first sync styles the parts
  return { style: styleRoot, props, onChange, renderPNG, recordTurntable, state: st, setLight(id) { st.light = id; applyLight(); }, setShadows(on) { st.shadows = on; applyLight(); }, setAO(on) { st.ao = on; applyAO(); }, open };
}

return { APPEARANCES, appearance, texture, TEX_KINDS, LIGHTING, envImage, boxUV, occlusionGrid, occlusion, renderSize, flipRows, unpremultiply, turntable, videoType,
  touchGesture, isTap, orbitStep, dollyStep, panStep, pxSize, snapPick, triangleSnaps, PRECACHE, scriptSrcs, kit, install };
});
