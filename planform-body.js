// Planform Body: Part Design for Planform 3D, in the spirit of FreeCAD's PartDesign workbench.
// A body is an ordered list of features. rebuild(body) replays them from the start:
//   sketch      2D geometry and constraints (planform-sketch.js) on the XY, XZ or YZ plane or on a flat face
//   pad/pocket  extrude the sketch's closed profiles, adding or removing material (a length, or through all)
//   revolution/groove  spin the profiles around a sketch axis or line, adding or removing material
//   fillet/chamfer     round or bevel picked edges
//   linear/polar/mirror  repeat earlier pad, pocket, revolution or groove features
// The result is a closed triangle soup with a face name for every triangle, the edges between named faces,
// a status for every feature (errors are reported on the feature that broke) and a plan of exact operations
// that kernel.py can replay in OpenCASCADE.
//
// Face names (the topological naming scheme, see docs/part-design.md): every face is named by the feature and
// the sketch element that generated it, never by its position in the mesh:
//   <feature>:start / <feature>:end     the caps of a pad, pocket, revolution or groove (end = the far one)
//   <feature>:side:<entity>             the face swept by sketch entity <entity> (<entity>.<i> for a polyline side)
//   <feature>:round:<edge>              the face a fillet or chamfer made on <edge>
//   <pattern>#<k>:<name>                face <name> of the k-th copy made by a pattern or mirror
// An edge is named by the two faces it separates: "<face A>|<face B>" (sorted), plus "|<n>" when they meet more
// than once. Because names come from history, they survive changes of size and of the features before them.
// No dependencies besides planform-sketch.js: Planform 3D loads it as window.PlanformBody, node with require().
(function (root, factory) {
  const SK = typeof module === 'object' && module.exports ? require('./planform-sketch.js') : root.PlanformSketch;
  const m = factory(SK);
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformBody = m;
})(typeof self !== 'undefined' ? self : this, function (SK) {
'use strict';

const TAU = Math.PI * 2, D2R = Math.PI / 180;
const clone = o => JSON.parse(JSON.stringify(o));

/* =================== feature kinds =================== */
const FEATURES = {
  sketch:     { label: 'Sketch',      defaults: { support: { plane: 'XY' }, offset: 0, sk: null } },
  pad:        { label: 'Pad',         defaults: { sketch: '', length: 10, reversed: false, midplane: false }, adds: true },
  pocket:     { label: 'Pocket',      defaults: { sketch: '', length: 5, through: false, reversed: false }, cuts: true },
  revolution: { label: 'Revolution',  defaults: { sketch: '', axis: 'V', angle: 360, reversed: false }, adds: true },
  groove:     { label: 'Groove',      defaults: { sketch: '', axis: 'V', angle: 360, reversed: false }, cuts: true },
  fillet:     { label: 'Fillet',      defaults: { edges: [], r: 1 } },
  chamfer:    { label: 'Chamfer',     defaults: { edges: [], d: 1 } },
  linear:     { label: 'LinearPattern', defaults: { features: [], dir: 'X', length: 20, count: 3 } },
  polar:      { label: 'PolarPattern',  defaults: { features: [], axis: 'Z', origin: [0, 0, 0], angle: 360, count: 4 } },
  mirror:     { label: 'Mirrored',    defaults: { features: [], plane: 'YZ', origin: [0, 0, 0] } },
  sweep:      { label: 'Sweep',       defaults: { sketch: '', path: '', guide: '', twist: 0, cut: false, newBody: false }, adds: true },
  loft:       { label: 'Loft',        defaults: { sections: [], guide: '', ruled: false, cut: false, newBody: false }, adds: true },
  rib:        { label: 'Rib',         defaults: { sketch: '', t: 3, flip: false }, adds: true },
  helix:      { label: 'Helix',       defaults: { plane: 'XY', origin: [0, 0, 0], r: 10, r2: 0, pitch: 5, turns: 4, ccw: true, start: 0 } },
  shell:      { label: 'Shell',       defaults: { faces: [], t: 2, outward: false } },
  draft:      { label: 'Draft',       defaults: { faces: [], neutral: 'XY', offset: 0, angle: 3, reversed: false } },
  hole:       { label: 'Hole',        defaults: { sketch: '', kind: 'cbore', size: 'M10', fit: 'medium', standard: 'ISO', d: 0, cbore: 0, cbDepth: 0, csink: 0, depth: 20, through: true, tip: true, threadDepth: 0, pipe: '1/4', pipeKind: 'G', modelled: false, reversed: false, points: [] }, cuts: true },
  thread:     { label: 'Thread',      defaults: { face: '', size: 'M10', standard: 'ISO', mode: 'cosmetic', length: 0, reversed: false }, cuts: true },
  combine:    { label: 'Combine',     defaults: { mode: 'add', main: '', tools: [] } },
  split:      { label: 'Split',       defaults: { plane: 'XY', offset: 0, keep: 'both' } },
  ruled:      { label: 'RuledSurface', defaults: { a: '', b: '' } },
  boundary:   { label: 'BoundarySurface', defaults: { sections: [] } },
  fill:       { label: 'FillSurface', defaults: { sketch: '' } },
  offsetsurf: { label: 'OffsetSurface', defaults: { sheet: '', d: 2 } },
  knit:       { label: 'Knit',        defaults: { sheets: [], solid: true } },
  trim:       { label: 'Trim',        defaults: { sheet: '', plane: 'XY', offset: 0, flip: false } },
  untrim:     { label: 'Untrim',      defaults: { sheet: '' } },
  thicken:    { label: 'Thicken',     defaults: { sheet: '', t: 2, both: false, reversed: false, newBody: false } },
  moveface:   { label: 'MoveFace',    defaults: { faces: [], d: 2 } },
  offsetface: { label: 'OffsetFace',  defaults: { faces: [], d: 1 } },
  deleteface: { label: 'DeleteFace',  defaults: { faces: [] } },
  import:     { label: 'Imported',    defaults: { step: '', mesh: null, file: '' } },
  // reference geometry (see "datums" below): no material, only planes, lines, points and frames to build on
  dplane:     { label: 'DatumPlane',  defaults: { mode: 'offset', ref: 'XY', offset: 10, edge: '', angle: 30, points: ['', '', ''], point: '', at: 0, flip: false }, datum: 'plane' },
  daxis:      { label: 'DatumLine',   defaults: { mode: 'edge', edge: 'Z', a: '', b: '', planes: ['XZ', 'YZ'], ref: 'XY', point: '' }, datum: 'axis' },
  dpoint:     { label: 'DatumPoint',  defaults: { mode: 'coords', xyz: [0, 0, 0], ref: '', axis: '', plane: '' }, datum: 'point' },
  dcsys:      { label: 'LocalCS',     defaults: { origin: '', z: 'Z', x: 'X', angle: 0 }, datum: 'csys' },
};
const SKETCH_LAYERS = () => [
  { id: 1, name: '0', color: 'ink', vis: true, lt: 'cont' },
  { id: 2, name: 'Outline', color: 'ink', vis: true, lt: 'cont' },
  { id: 3, name: 'Construction', color: '#d64545', vis: true, lt: 'center' },
];
function emptySketch() { return { ents: [], cons: [], layers: SKETCH_LAYERS(), curLayer: 2, nextId: 1, nextCid: 1 }; }
function newFeature(body, type, extra = {}) {
  const K = FEATURES[type]; if (!K) throw new Error(`unknown feature ${type}`);
  const used = new Set(body.features.map(f => f.id)); let n = body.features.length + 1; while (used.has('f' + n)) n++;
  const same = body.features.filter(f => f.type === type).length;
  const f = Object.assign({ id: 'f' + n, type, name: same ? `${K.label}${String(same).padStart(3, '0')}` : K.label, suppressed: false }, clone(K.defaults), extra);
  if (type === 'sketch' && !f.sk) f.sk = emptySketch();
  return f;
}

/* =================== vectors and transforms =================== */
const vadd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vmul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vcross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const vlen = a => Math.hypot(a[0], a[1], a[2]);
const vnorm = a => { const L = vlen(a) || 1; return [a[0] / L, a[1] / L, a[2] / L]; };
const vlerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
// 4x4 row-major matrices
const I4 = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function mmul(a, b) { const o = new Array(16).fill(0); for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) { let s = 0; for (let k = 0; k < 4; k++) s += a[r * 4 + k] * b[k * 4 + c]; o[r * 4 + c] = s; } return o; }
const mpt = (m, p) => [m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3], m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7], m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11]];
const mvec = (m, p) => [m[0] * p[0] + m[1] * p[1] + m[2] * p[2], m[4] * p[0] + m[5] * p[1] + m[6] * p[2], m[8] * p[0] + m[9] * p[1] + m[10] * p[2]];
const mdet = m => m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]);
const translate = t => [1, 0, 0, t[0], 0, 1, 0, t[1], 0, 0, 1, t[2], 0, 0, 0, 1];
function rotateAbout(o, d, ang) { // right-handed rotation by ang radians about the line through o along d
  const [x, y, z] = vnorm(d), c = Math.cos(ang), s = Math.sin(ang), t = 1 - c;
  const R = [t * x * x + c, t * x * y - s * z, t * x * z + s * y, 0, t * x * y + s * z, t * y * y + c, t * y * z - s * x, 0, t * x * z - s * y, t * y * z + s * x, t * z * z + c, 0, 0, 0, 0, 1];
  return mmul(translate(o), mmul(R, translate(vmul(o, -1))));
}
function reflectIn(o, n) { // mirror in the plane through o with normal n
  const [x, y, z] = vnorm(n);
  const R = [1 - 2 * x * x, -2 * x * y, -2 * x * z, 0, -2 * x * y, 1 - 2 * y * y, -2 * y * z, 0, -2 * x * z, -2 * y * z, 1 - 2 * z * z, 0, 0, 0, 0, 1];
  return mmul(translate(o), mmul(R, translate(vmul(o, -1))));
}
const AXES = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] };
const vecOf = (d, what) => { const v = typeof d === 'string' ? AXES[d.replace('-', '')] && vmul(AXES[d.replace('-', '')], d[0] === '-' ? -1 : 1) : Array.isArray(d) && d.length === 3 && d.every(Number.isFinite) ? d : null; if (!v || vlen(v) < 1e-12) throw new Error(`${what} must be X, Y, Z or a vector [x, y, z]`); return vnorm(v); };

/* =================== CSG on tagged polygons (BSP, after csg.js by Evan Wallace) =================== */
// The same boolean engine as planform-scad.js, with one addition: every polygon carries the name of the face it
// belongs to, and keeps it through splitting, flipping and transforms.
const EPS = 1e-5;
function planeOf(vs) {
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < vs.length; i++) { const a = vs[i], b = vs[(i + 1) % vs.length]; nx += (a[1] - b[1]) * (a[2] + b[2]); ny += (a[2] - b[2]) * (a[0] + b[0]); nz += (a[0] - b[0]) * (a[1] + b[1]); }
  const L = Math.hypot(nx, ny, nz); if (L < 1e-14) return null;
  const n = [nx / L, ny / L, nz / L]; return { n, w: vdot(n, vs[0]) };
}
class Poly {
  constructor(vs, pl, tag) { this.vs = vs; this.pl = pl || planeOf(vs); this.keep = false; this.tag = tag; }
  clone() { const q = new Poly(this.vs.map(v => v.slice()), { n: this.pl.n.slice(), w: this.pl.w }, this.tag); q.keep = this.keep; return q; }
  flip() { this.vs.reverse(); this.pl = { n: this.pl.n.map(x => -x), w: -this.pl.w }; }
}
function mkPoly(vs, tag) {
  const out = []; for (const v of vs) { const q = out[out.length - 1]; if (!q || vlen(vsub(q, v)) > 1e-12) out.push(v); }
  while (out.length > 2 && vlen(vsub(out[0], out[out.length - 1])) <= 1e-12) out.pop();
  if (out.length < 3) return null; const pl = planeOf(out); return pl ? new Poly(out, pl, tag) : null;
}
function splitPoly(pl, poly, cf, cb, f, b) {
  let pt = 0; const types = [];
  for (const v of poly.vs) { const t = vdot(pl.n, v) - pl.w, ty = t < -EPS ? 2 : t > EPS ? 1 : 0; pt |= ty; types.push(ty); }
  if (pt === 0) (vdot(pl.n, poly.pl.n) > 0 ? cf : cb).push(poly);
  else if (pt === 1) f.push(poly);
  else if (pt === 2) b.push(poly);
  else {
    const F = [], B = [], m = poly.vs.length;
    for (let i = 0; i < m; i++) {
      const j = (i + 1) % m, ti = types[i], tj = types[j], vi = poly.vs[i], vj = poly.vs[j];
      if (ti !== 2) F.push(vi);
      if (ti !== 1) B.push(ti !== 2 ? vi.slice() : vi);
      if ((ti | tj) === 3) { const t = (pl.w - vdot(pl.n, vi)) / vdot(pl.n, vsub(vj, vi)), v = vlerp(vi, vj, t); F.push(v); B.push(v.slice()); }
    }
    if (F.length >= 3) { const q = new Poly(F, poly.pl, poly.tag); q.keep = poly.keep; f.push(q); }
    if (B.length >= 3) { const q = new Poly(B, poly.pl, poly.tag); q.keep = poly.keep; b.push(q); }
  }
}
function pickPlane(polys) {
  const n = polys.length; if (n < 12) return polys[0].pl;
  const K = 12, step = Math.max(1, Math.floor(n / K)), sample = Math.max(1, Math.floor(n / 250));
  let best = polys[0].pl, bestScore = Infinity;
  for (let i = 0, tried = 0; i < n && tried < K; i += step, tried++) {
    const pl = polys[i].pl; let span = 0, f = 0, b = 0;
    for (let j = 0; j < n; j += sample) {
      let pos = false, neg = false;
      for (const v of polys[j].vs) { const t = vdot(pl.n, v) - pl.w; if (t > EPS) pos = true; else if (t < -EPS) neg = true; }
      if (pos && neg) span++; else if (pos) f++; else if (neg) b++;
    }
    const score = span * 6 + Math.abs(f - b); if (score < bestScore) { bestScore = score; best = pl; }
  }
  return best;
}
class Node {
  constructor(polys) { this.pl = null; this.f = null; this.b = null; this.polys = []; if (polys) this.build(polys); }
  invert() { for (const p of this.polys) p.flip(); if (this.pl) this.pl = { n: this.pl.n.map(x => -x), w: -this.pl.w }; if (this.f) this.f.invert(); if (this.b) this.b.invert(); const t = this.f; this.f = this.b; this.b = t; }
  clip(polys) {
    if (!this.pl) return polys.slice();
    let f = [], b = []; for (const p of polys) splitPoly(this.pl, p, f, b, f, b);
    if (this.f) f = this.f.clip(f); b = this.b ? this.b.clip(b) : [];
    return f.concat(b);
  }
  clipTo(n) { const keep = this.polys.filter(p => p.keep); this.polys = keep.concat(n.clip(this.polys.filter(p => !p.keep))); if (this.f) this.f.clipTo(n); if (this.b) this.b.clipTo(n); }
  all() { let o = this.polys.slice(); if (this.f) o = o.concat(this.f.all()); if (this.b) o = o.concat(this.b.all()); return o; }
  build(polys) {
    if (!polys.length) return;
    if (!this.pl) this.pl = pickPlane(polys);
    const f = [], b = []; for (const p of polys) splitPoly(this.pl, p, this.polys, this.polys, f, b);
    if (f.length) { if (!this.f) this.f = new Node(); this.f.build(f); }
    if (b.length) { if (!this.b) this.b = new Node(); this.b.build(b); }
  }
}
function boxOf(L) {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const p of L) for (const v of p.vs) for (let k = 0; k < 3; k++) { if (v[k] < b[k]) b[k] = v[k]; if (v[k] > b[k + 3]) b[k + 3] = v[k]; }
  return b;
}
function outside(p, b) {
  const e = 1e-4;
  for (let k = 0; k < 3; k++) {
    let lo = Infinity, hi = -Infinity; for (const v of p.vs) { if (v[k] < lo) lo = v[k]; if (v[k] > hi) hi = v[k]; }
    if (hi < b[k] - e || lo > b[k + 3] + e) return true;
  }
  return false;
}
const overlaps = (a, b) => [0, 1, 2].every(k => a[k] <= b[k + 3] + 1e-4 && b[k] <= a[k + 3] + 1e-4);
const tagKeep = (L, box) => L.map(p => { const q = p.clone(); q.keep = outside(q, box); return q; });
const untag = L => { for (const p of L) p.keep = false; return L; };
function csgUnion(A, B) {
  if (!A.length) return B.map(p => p.clone()); if (!B.length) return A;
  const ba = boxOf(A), bb = boxOf(B);
  if (!overlaps(ba, bb)) return A.concat(B.map(p => p.clone()));
  const a = new Node(tagKeep(A, bb)), b = new Node(tagKeep(B, ba));
  a.clipTo(b); b.clipTo(a); b.invert(); b.clipTo(a); b.invert(); a.build(b.all()); return untag(a.all());
}
function csgSubtract(A, B) {
  if (!A.length || !B.length) return A;
  const ba = boxOf(A), bb = boxOf(B);
  if (!overlaps(ba, bb)) return A;
  const a = new Node(tagKeep(A, bb)), b = new Node(B.filter(p => !outside(p, ba)).map(p => p.clone()));
  a.invert(); a.clipTo(b); b.clipTo(a); b.invert(); b.clipTo(a); b.invert(); a.build(b.all()); a.invert(); return untag(a.all());
}
function soupOf(L) {
  const P = [], T = [];
  for (const p of L) for (let i = 1; i < p.vs.length - 1; i++) { P.push(...p.vs[0], ...p.vs[i], ...p.vs[i + 1]); T.push(p.tag); }
  return { P, T };
}
function volumeOf(L) {
  let v = 0;
  for (const p of L) { const a = p.vs[0]; for (let i = 1; i < p.vs.length - 1; i++) v += vdot(a, vcross(p.vs[i], p.vs[i + 1])); }
  return v / 6;
}

/* =================== 2D: triangulation (as in planform-scad.js) =================== */
const area2 = r => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
function triangulate(r) {
  const n = r.length; if (n < 3) return [];
  const idx = Array.from({ length: n }, (_, i) => i), out = [];
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const same = (p, q) => p[0] === q[0] && p[1] === q[1];
  const inTri = (p, a, b, c) => !same(p, a) && !same(p, b) && !same(p, c) && cross(a, b, p) >= -1e-12 && cross(b, c, p) >= -1e-12 && cross(c, a, p) >= -1e-12;
  let guard = 0;
  while (idx.length > 3 && guard++ < n * n) {
    let cut = false;
    for (let k = 0; k < idx.length; k++) {
      const i0 = idx[(k + idx.length - 1) % idx.length], i1 = idx[k], i2 = idx[(k + 1) % idx.length];
      const a = r[i0], b = r[i1], c = r[i2];
      if (cross(a, b, c) <= 1e-14) continue;
      let ear = true;
      for (const j of idx) { if (j === i0 || j === i1 || j === i2) continue; if (inTri(r[j], a, b, c)) { ear = false; break; } }
      if (!ear) continue;
      out.push([i0, i1, i2]); idx.splice(k, 1); cut = true; break;
    }
    if (!cut) { for (let k = 1; k < idx.length - 1; k++) out.push([idx[0], idx[k], idx[k + 1]]); return out; }
  }
  if (idx.length === 3) out.push([idx[0], idx[1], idx[2]]);
  return out;
}
// join counter-clockwise outline and clockwise holes with bridge cuts, so one ear-clipping pass fills the shape
function bridgeHoles(outer, holes) {
  let poly = outer.slice();
  const hs = holes.map(h => { const r = area2(h) > 0 ? h.slice().reverse() : h.slice(); const i = r.reduce((b, p, k) => p[0] > r[b][0] ? k : b, 0); return { r, i }; })
    .filter(h => h.r.length >= 3).sort((a, b) => b.r[b.i][0] - a.r[a.i][0]);
  for (const { r, i } of hs) {
    const m = r[i]; let best = -1, bx = Infinity;
    for (let k = 0; k < poly.length; k++) {
      const a = poly[k], b = poly[(k + 1) % poly.length];
      if ((a[1] > m[1]) === (b[1] > m[1])) continue;
      const x = a[0] + (m[1] - a[1]) * (b[0] - a[0]) / (b[1] - a[1]);
      if (x >= m[0] - 1e-12 && x < bx) { bx = x; best = a[0] > b[0] ? k : (k + 1) % poly.length; }
    }
    if (best < 0) continue;
    const ring = r.slice(i).concat(r.slice(0, i));
    poly = poly.slice(0, best + 1).concat(ring, [ring[0], poly[best]], poly.slice(best + 1));
  }
  return poly;
}
function capTris(outer, holes) { const cap = bridgeHoles(outer, holes); return triangulate(cap).map(t => t.map(i => cap[i])); }
const insideRing = (pt, poly) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < (b[0] - a[0]) * (pt[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };

/* =================== sketches =================== */
// entities on a layer drawn with a broken line type (centre, hidden), or hidden layers, are construction geometry:
// they take part in constraints and can be a revolution axis, but make no profile
function isConstruction(e, layers) { if (e.construction) return true; const l = (layers || []).find(x => x.id === e.layer); return !!l && (l.vis === false || (l.lt || 'cont') !== 'cont'); }
function solveSketch(sk) {
  const ents = clone(sk.ents || []), cons = SK ? SK.prune(ents, sk.cons || []) : [];
  if (!cons.length || !SK) return { ents, status: { ok: true, dof: null, conflicts: [], redundant: false, count: 0 } };
  const r = SK.solve(ents, cons);
  const out = ents.map(e => { const s = r.ents.get(e.id); return s ? Object.assign(s, { id: e.id, layer: e.layer }) : e; });
  return { ents: out, status: { ok: r.ok, dof: r.dof, conflicts: r.conflicts, redundant: r.redundant, count: cons.length } };
}
// closed profiles of a solved sketch: [{ outer, holes: [ring] }] with every ring { pts, src, curves }, outer
// counter-clockwise and holes clockwise. src[i] names the sketch element under side i (pts[i] -> pts[i+1]);
// curves are the exact lines, arcs and circles the ring is made of (for the exact kernel).
function profilesOf(ents, layers, seg) {
  const loops = [], open = [];
  const arcPts = (c, r, a0, sw) => { const n = Math.max(2, Math.ceil(sw / (TAU / seg))); return Array.from({ length: n + 1 }, (_, i) => { const a = a0 + sw * i / n; return [c.x + r * Math.cos(a), c.y + r * Math.sin(a)]; }); };
  for (const e of ents) {
    if (isConstruction(e, layers)) continue;
    if (e.t === 'line') open.push({ pts: [[e.a.x, e.a.y], [e.b.x, e.b.y]], src: [String(e.id)], curves: [{ t: 'line', a: [e.a.x, e.a.y], b: [e.b.x, e.b.y] }] });
    else if (e.t === 'arc') {
      let sw = ((e.a1 - e.a0) % TAU + TAU) % TAU; if (sw < 1e-9) sw = TAU;
      const pts = arcPts(e.c, e.r, e.a0, sw);
      open.push({ pts, src: pts.slice(1).map(() => String(e.id)), curves: [{ t: 'arc', c: [e.c.x, e.c.y], r: e.r, a0: e.a0, sw }] });
    } else if (e.t === 'circle') {
      const n = Math.max(8, seg), pts = Array.from({ length: n }, (_, i) => [e.c.x + e.r * Math.cos(TAU * i / n), e.c.y + e.r * Math.sin(TAU * i / n)]);
      loops.push({ pts, src: pts.map(() => String(e.id)), curves: [{ t: 'circle', c: [e.c.x, e.c.y], r: e.r }] });
    } else if (e.t === 'poly' && e.pts && e.pts.length >= 2) {
      const pts = e.pts.map(p => [p.x, p.y]), segs = (e.closed ? pts : pts.slice(0, -1)).map((p, i) => ({ t: 'line', a: p, b: pts[(i + 1) % pts.length] }));
      const piece = { pts, src: segs.map((_, i) => `${e.id}.${i}`), curves: segs };
      if (e.closed) loops.push(piece); else open.push(Object.assign(piece, { pts: pts }));
    }
  }
  const tol = 1e-6 * Math.max(1, ...ents.map(e => e.r || 0), ...ents.flatMap(e => e.a ? [Math.abs(e.a.x), Math.abs(e.a.y), Math.abs(e.b.x), Math.abs(e.b.y)] : [])) + 1e-6;
  const eq = (p, q) => Math.abs(p[0] - q[0]) < tol && Math.abs(p[1] - q[1]) < tol;
  const rev = s => ({ pts: s.pts.slice().reverse(), src: s.src.slice().reverse(), curves: s.curves.slice().reverse() });
  let openLeft = 0; const chains = [];
  while (open.length) {
    let ch = open.shift(), grew = true;
    while (grew && !(ch.pts.length > 2 && eq(ch.pts[0], ch.pts[ch.pts.length - 1]))) {
      grew = false;
      for (let i = 0; i < open.length; i++) {
        let s = open[i]; const end = ch.pts[ch.pts.length - 1];
        if (eq(end, s.pts[0]) || eq(end, s.pts[s.pts.length - 1])) {
          if (!eq(end, s.pts[0])) s = rev(s);
          ch = { pts: ch.pts.concat(s.pts.slice(1)), src: ch.src.concat(s.src), curves: ch.curves.concat(s.curves) };
        } else if (eq(ch.pts[0], s.pts[s.pts.length - 1]) || eq(ch.pts[0], s.pts[0])) {
          if (!eq(ch.pts[0], s.pts[s.pts.length - 1])) s = rev(s);
          ch = { pts: s.pts.slice(0, -1).concat(ch.pts), src: s.src.concat(ch.src), curves: s.curves.concat(ch.curves) };
        } else continue;
        open.splice(i, 1); grew = true; break;
      }
    }
    if (ch.pts.length > 3 && eq(ch.pts[0], ch.pts[ch.pts.length - 1])) { ch.pts.pop(); loops.push(ch); } else { openLeft++; chains.push(ch); }
  }
  const L = loops.map(l => Object.assign(l, { a: Math.abs(area2(l.pts)) })).filter(l => l.a > 1e-9).sort((a, b) => b.a - a.a);
  L.forEach((l, i) => { l.parent = -1; for (let j = 0; j < i; j++) if (insideRing(l.pts[0], L[j].pts)) l.parent = j; l.depth = l.parent < 0 ? 0 : L[l.parent].depth + 1; });
  const orient = (l, ccw) => { if ((area2(l.pts) > 0) === ccw) return { pts: l.pts, src: l.src, curves: l.curves }; const n = l.pts.length; return { pts: l.pts.slice().reverse(), src: l.pts.map((_, k) => l.src[(2 * n - 2 - k) % n]), curves: l.curves }; };
  const profiles = L.map((l, i) => ({ l, i })).filter(x => x.l.depth % 2 === 0).map(({ l, i }) => ({ outer: orient(l, true), holes: L.filter(h => h.parent === i).map(h => orient(h, false)) }));
  return { profiles, openLeft, chains, loops: L };
}
// the sketch's frame in body space: { o, u, v, n } with n = u x v
const PLANES = { XY: { u: [1, 0, 0], v: [0, 1, 0] }, XZ: { u: [1, 0, 0], v: [0, 0, 1] }, YZ: { u: [0, 1, 0], v: [0, 0, 1] } };
function frameOfPlane(name) { const P = PLANES[name]; if (!P) throw new Error(`there is no plane ${name}`); return { o: [0, 0, 0], u: P.u, v: P.v, n: vcross(P.u, P.v) }; }
// a frame on a flat face: origin = the body origin dropped onto the face, u = the first of X, Y the face does not face
function frameOfFace(pl) {
  const n = pl.n, o = vmul(n, pl.w), ax = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = vnorm(vsub(ax, vmul(n, vdot(ax, n)))); return { o, u, v: vcross(n, u), n };
}
const at3 = (F, x, y, z = 0) => [F.o[0] + x * F.u[0] + y * F.v[0] + z * F.n[0], F.o[1] + x * F.u[1] + y * F.v[1] + z * F.n[1], F.o[2] + x * F.u[2] + y * F.v[2] + z * F.n[2]];
// sketch geometry as 3D polylines for display (construction geometry flagged)
function wiresOf(ents, layers, F, seg) {
  const out = [];
  for (const e of ents) {
    let pts = null;
    if (e.t === 'line') pts = [[e.a.x, e.a.y], [e.b.x, e.b.y]];
    else if (e.t === 'circle') pts = Array.from({ length: seg + 1 }, (_, i) => [e.c.x + e.r * Math.cos(TAU * i / seg), e.c.y + e.r * Math.sin(TAU * i / seg)]);
    else if (e.t === 'arc') { let sw = ((e.a1 - e.a0) % TAU + TAU) % TAU; if (sw < 1e-9) sw = TAU; const n = Math.max(2, Math.ceil(sw / (TAU / seg))); pts = Array.from({ length: n + 1 }, (_, i) => [e.c.x + e.r * Math.cos(e.a0 + sw * i / n), e.c.y + e.r * Math.sin(e.a0 + sw * i / n)]); }
    else if (e.t === 'poly' && e.pts) pts = e.pts.map(p => [p.x, p.y]).concat(e.closed ? [[e.pts[0].x, e.pts[0].y]] : []);
    if (pts) out.push({ id: e.id, construction: isConstruction(e, layers), pts: pts.map(([x, y]) => at3(F, x, y)) });
  }
  return out;
}
// exact curves of a ring placed in 3D at height z of frame F: lines, arcs (each under 120°, by 3 points) and circles
function curves3(F, ring, z) {
  const out = [];
  for (const c of ring.curves) {
    if (c.t === 'line') out.push({ t: 'line', a: at3(F, c.a[0], c.a[1], z), b: at3(F, c.b[0], c.b[1], z) });
    else if (c.t === 'circle') out.push({ t: 'circle', c: at3(F, c.c[0], c.c[1], z), r: c.r, n: F.n.slice(), x: F.u.slice() });
    else if (c.t === 'arc') {
      const m = Math.max(1, Math.ceil(c.sw / (TAU / 3) - 1e-9)), P = a => at3(F, c.c[0] + c.r * Math.cos(a), c.c[1] + c.r * Math.sin(a), z);
      for (let k = 0; k < m; k++) out.push({ t: 'arc', a: P(c.a0 + c.sw * k / m), c: at3(F, c.c[0], c.c[1], z), b: P(c.a0 + c.sw * (k + 1) / m) });
    }
  }
  return out;
}

/* =================== tools: the solids a feature adds or removes =================== */
// tool = { polys, meta: { faceName: { kind: 'cyl', o, d, r } }, plan: [exact tool descriptions] }
function extrudeTool(profiles, F, z0, z1, fid, capNames, info) {
  const polys = [], meta = {}, plan = [];
  const P = (p, z) => at3(F, p[0], p[1], z);
  for (const pr of profiles) {
    for (const ring of [pr.outer, ...pr.holes]) {
      const n = ring.pts.length;
      for (let i = 0; i < n; i++) {
        const a = ring.pts[i], b = ring.pts[(i + 1) % n], name = `${fid}:side:${ring.src[i]}`;
        const q = mkPoly([P(a, z0), P(b, z0), P(b, z1), P(a, z1)], name); if (q) polys.push(q);
        const e = info.get(ring.src[i]); if (e && !meta[name]) meta[name] = { kind: 'cyl', o: at3(F, e.c.x, e.c.y, 0), d: F.n.slice(), r: e.r };
      }
    }
    for (const [a, b, c] of capTris(pr.outer.pts, pr.holes.map(h => h.pts))) {
      const q0 = mkPoly([P(a, z0), P(c, z0), P(b, z0)], capNames[0]), q1 = mkPoly([P(a, z1), P(b, z1), P(c, z1)], capNames[1]);
      if (q0) polys.push(q0); if (q1) polys.push(q1);
    }
    plan.push({ outer: curves3(F, pr.outer, z0), holes: pr.holes.map(h => curves3(F, h, z0)) });
  }
  return { polys, meta, plan: [{ kind: 'extrude', loops: plan, vec: vmul(F.n, z1 - z0) }] };
}
// rings given in (t, r) half-plane coordinates around the axis (A, U), with R the direction of r at angle 0:
// sweep them by `sweep` radians. Rings: outer counter-clockwise, holes clockwise in (t, r).
// lead (mm of travel along the axis per radian) makes it a helical sweep: a thread or a spring
function revolveRings(prs, A, U, R, sweep, segPerTurn, fid, capNames, metaOf, lead = 0) {
  const full = !lead && Math.abs(sweep) >= TAU - 1e-9, nseg = Math.max(full ? 8 : 2, Math.ceil(segPerTurn * Math.abs(sweep) / TAU));
  const W = vcross(U, R), polys = [], meta = {};
  const at = (p, phi) => { const c = Math.cos(phi), s = Math.sin(phi), t = p[0] + lead * phi; return [A[0] + t * U[0] + p[1] * (R[0] * c + W[0] * s), A[1] + t * U[1] + p[1] * (R[1] * c + W[1] * s), A[2] + t * U[2] + p[1] * (R[2] * c + W[2] * s)]; };
  const sg = sweep < 0 ? -1 : 1;
  for (const pr of prs) {
    for (const ring of [pr.outer, ...pr.holes]) {
      const n = ring.pts.length;
      for (let i = 0; i < n; i++) {
        const a = ring.pts[i], b = ring.pts[(i + 1) % n], nm = ring.names ? ring.names[i] : `${fid}:side:${ring.src[i]}`;
        for (let k = 0; k < nseg; k++) {
          const p0 = sweep * k / nseg, p1 = sweep * (k + 1) / nseg;
          const vs = [at(a, p0), at(b, p0), at(b, p1), at(a, p1)]; if (sg < 0) vs.reverse();
          if (lead) { for (const t of [[vs[0], vs[1], vs[2]], [vs[0], vs[2], vs[3]]]) { const q = mkPoly(t, nm); if (q) polys.push(q); } continue; }
          const q = mkPoly(vs, nm); if (q) polys.push(q);
        }
        if (metaOf) { const m = metaOf(ring, i); if (m && !meta[nm]) meta[nm] = m; }
      }
    }
    if (!full) for (const [a, b, c] of capTris(pr.outer.pts, pr.holes.map(h => h.pts))) {
      const s0 = [at(a, 0), at(c, 0), at(b, 0)], s1 = [at(a, sweep), at(b, sweep), at(c, sweep)];
      if (sg < 0) { s0.reverse(); s1.reverse(); }
      const q0 = mkPoly(s0, capNames[0]), q1 = mkPoly(s1, capNames[1]); if (q0) polys.push(q0); if (q1) polys.push(q1);
    }
  }
  return { polys, meta };
}
function revolveTool(profiles, F, axis, sk, sweepDeg, reversed, fid, seg) {
  let a2, u2;
  if (axis === 'V' || axis === 'H' || axis === undefined) { a2 = [0, 0]; u2 = axis === 'H' ? [1, 0] : [0, 1]; }
  else {
    const e = sk.find(x => String(x.id) === String(axis)); if (!e || e.t !== 'line') throw new Error('Its axis line is gone from the sketch');
    a2 = [e.a.x, e.a.y]; const d = [e.b.x - e.a.x, e.b.y - e.a.y], L = Math.hypot(d[0], d[1]); if (L < 1e-9) throw new Error('Its axis line has no length'); u2 = [d[0] / L, d[1] / L];
  }
  if (reversed) u2 = [-u2[0], -u2[1]];
  const tr = p => { const dx = p[0] - a2[0], dy = p[1] - a2[1]; return [dx * u2[0] + dy * u2[1], u2[0] * dy - u2[1] * dx]; };
  let side = 0;
  for (const pr of profiles) for (const ring of [pr.outer, ...pr.holes]) for (const p of ring.pts) { const r = tr(p)[1]; if (Math.abs(r) > 1e-7) { const s = Math.sign(r); if (side && s !== side) throw new Error('The profile crosses the axis: keep it on one side'); side = s; } }
  if (!side) throw new Error('The profile lies on the axis');
  const A = at3(F, a2[0], a2[1]), U = vnorm(vadd(vmul(F.u, u2[0]), vmul(F.v, u2[1]))), R = vnorm(vadd(vmul(F.u, -u2[1] * side), vmul(F.v, u2[0] * side)));
  const prs = profiles.map(pr => {
    const conv = (ring, ccw) => { const pts = ring.pts.map(p => { const q = tr(p); return [q[0], Math.abs(q[1])]; }); const n = pts.length; return (area2(pts) > 0) === ccw ? { pts, src: ring.src, orig: ring.pts } : { pts: pts.slice().reverse(), src: pts.map((_, k) => ring.src[(2 * n - 2 - k) % n]), orig: ring.pts.slice().reverse() }; };
    return { outer: conv(pr.outer, true), holes: pr.holes.map(h => conv(h, false)) };
  });
  const sweep = Math.max(-360, Math.min(360, sweepDeg)) * D2R;
  if (Math.abs(sweep) < 1e-6) throw new Error('The angle must not be 0');
  const lineInfo = new Map(sk.filter(e => e.t === 'line').map(e => [String(e.id), e]));
  const metaOf = (ring, i) => { // a line parallel to the axis sweeps a cylinder
    const e = lineInfo.get(ring.src[i]); if (!e) return null; const a = ring.pts[i], b = ring.pts[(i + 1) % ring.pts.length];
    return Math.abs(a[1] - b[1]) < 1e-9 && a[1] > 1e-9 ? { kind: 'cyl', o: A, d: U, r: a[1] } : null;
  };
  const t = revolveRings(prs, A, U, R, sweep, seg, fid, [`${fid}:start`, `${fid}:end`], metaOf);
  const loops = profiles.map(pr => ({ outer: curves3(F, pr.outer, 0), holes: pr.holes.map(h => curves3(F, h, 0)) }));
  t.plan = [{ kind: 'revolve', loops, o: A, d: U, angle: sweep / D2R }];
  return t;
}
function transformTool(tool, M, prefix) {
  const flip = mdet(M) < 0, ren = n => prefix + n, polys = [];
  for (const p of tool.polys) { let vs = p.vs.map(v => mpt(M, v)); if (flip) vs = vs.reverse(); const q = mkPoly(vs, ren(p.tag)); if (q) polys.push(q); }
  const meta = {}; for (const [k, m] of Object.entries(tool.meta)) meta[ren(k)] = Object.assign({}, m, { o: mpt(M, m.o), d: vnorm(mvec(M, m.d)) });
  const tc = c => c.t === 'circle' ? Object.assign({}, c, { c: mpt(M, c.c), n: vnorm(mvec(M, c.n)), x: vnorm(mvec(M, c.x)) }) : c.t === 'line' ? { t: 'line', a: mpt(M, c.a), b: mpt(M, c.b) } : { t: 'arc', a: mpt(M, c.a), c: mpt(M, c.c), b: mpt(M, c.b) };
  const plan = tool.plan.map(s => {
    const loops = s.loops.map(l => ({ outer: l.outer.map(tc), holes: l.holes.map(h => h.map(tc)) }));
    return s.kind === 'extrude' ? { kind: 'extrude', loops, vec: mvec(M, s.vec) } : { kind: 'revolve', loops, o: mpt(M, s.o), d: mvec(M, s.d), angle: s.angle * (flip ? -1 : 1) };
  });
  return { polys, meta, plan };
}

/* =================== faces and edges of the solid =================== */
// a named face's plane, if all its polygons are coplanar
function faceInfo(polys, name) {
  const L = polys.filter(p => p.tag === name); if (!L.length) return null;
  let area = 0; const c = [0, 0, 0], n0 = L[0].pl.n, w0 = L[0].pl.w; let flat = true;
  for (const p of L) {
    if (vdot(p.pl.n, n0) < 1 - 1e-7 || Math.abs(p.pl.w - w0) > 1e-5 * (1 + Math.abs(w0))) flat = false;
    for (let i = 1; i < p.vs.length - 1; i++) { const a = vlen(vcross(vsub(p.vs[i], p.vs[0]), vsub(p.vs[i + 1], p.vs[0]))) / 2; area += a; for (let k = 0; k < 3; k++) c[k] += a * (p.vs[0][k] + p.vs[i][k] + p.vs[i + 1][k]) / 3; }
  }
  return { polys: L, flat, plane: flat ? { n: n0.slice(), w: w0 } : null, area, centroid: area ? vmul(c, 1 / area) : L[0].vs[0] };
}
// edges where two differently named faces meet at an angle: { key, a, b, chains: [[points]] , segs }
function findEdges(polys, smoothDeg = 8) {
  const segs = [];
  polys.forEach((p, pi) => { for (let i = 0; i < p.vs.length; i++) { const a = p.vs[i], b = p.vs[(i + 1) % p.vs.length]; if (vlen(vsub(a, b)) > 1e-9) segs.push({ pi, a, b, tag: p.tag, n: p.pl.n }); } });
  // a side shared end to end by two pieces of the same face is inside that face: drop both
  const exact = new Map(), vk = v => v.join(',');
  segs.forEach((g, i) => exact.set(vk(g.a) + '|' + vk(g.b) + '|' + g.tag, i));
  const drop = new Set();
  segs.forEach((g, i) => { const j = exact.get(vk(g.b) + '|' + vk(g.a) + '|' + g.tag); if (j !== undefined) { drop.add(i); drop.add(j); } });
  if (drop.size) { const keep = segs.filter((_, i) => !drop.has(i)); segs.length = 0; segs.push(...keep); }
  if (!segs.length) return [];
  const bx = boxOf(polys), diag = Math.hypot(bx[3] - bx[0], bx[4] - bx[1], bx[5] - bx[2]) || 1, h = diag / 40, eps = diag * 1e-6, cosS = Math.cos(smoothDeg * D2R);
  // two grids: segments by the cells they pass through, and segment ends by their cell. Each point is filed in
  // every cell within eps of it, so a lookup needs only its own cell.
  const span = v => { const a = Math.floor((v - eps) / h), b = Math.floor((v + eps) / h); return a === b ? [a] : [a, b]; };
  const cellsNear = p => { const out = []; for (const x of span(p[0])) for (const y of span(p[1])) for (const z of span(p[2])) out.push(`${x},${y},${z}`); return out; };
  const cellOf = p => `${Math.floor(p[0] / h)},${Math.floor(p[1] / h)},${Math.floor(p[2] / h)}`;
  const along = s => { const L = vlen(vsub(s.b, s.a)), n = Math.max(1, Math.ceil(L / (h / 4))); return Array.from({ length: n + 1 }, (_, k) => vlerp(s.a, s.b, k / n)); };
  const S = new Map(), E = new Map(), file = (G, k, i) => { let l = G.get(k); if (!l) G.set(k, l = []); if (l[l.length - 1] !== i) l.push(i); };
  segs.forEach((s, i) => { for (const p of along(s)) for (const k of cellsNear(p)) file(S, k, i); for (const p of [s.a, s.b]) for (const k of cellsNear(p)) file(E, k, i); });
  // two segments of differently named faces along one line share the stretch where they overlap: that is edge.
  // Overlapping collinear segments have an end of one inside the other, so these lookups find every such pair.
  const pairs = new Map();
  segs.forEach(s => {
    const d = vsub(s.b, s.a), L = vlen(d), u = vmul(d, 1 / L), cand = new Set();
    for (const p of [s.a, s.b]) for (const j of S.get(cellOf(p)) || []) cand.add(j);
    for (const p of along(s)) for (const j of E.get(cellOf(p)) || []) cand.add(j);
    for (const j of cand) {
      const t = segs[j]; if (t.tag <= s.tag) continue;
      const off = p => { const q = vsub(p, s.a); return vlen(vsub(q, vmul(u, vdot(q, u)))); };
      if (off(t.a) > eps || off(t.b) > eps) continue;
      const ta = vdot(vsub(t.a, s.a), u), tb = vdot(vsub(t.b, s.a), u), lo = Math.max(0, Math.min(ta, tb)), hi = Math.min(L, Math.max(ta, tb));
      if (hi - lo <= eps * 10 || vdot(s.n, t.n) > cosS) continue;
      const key = `${s.tag}|${t.tag}`; let e = pairs.get(key); if (!e) pairs.set(key, e = { a: s.tag, b: t.tag, segs: [] });
      e.segs.push({ a: vadd(s.a, vmul(u, lo)), b: vadd(s.a, vmul(u, hi)), pa: s.pi, pb: t.pi });
    }
  });
  const out = [];
  for (const [key, e] of pairs) {
    const chains = chainSegs(e.segs, eps * 10);
    chains.sort((p, q) => { const a = p.mid, b = q.mid; return a[0] - b[0] || a[1] - b[1] || a[2] - b[2]; });
    chains.forEach((c, k) => out.push({ key: chains.length > 1 ? `${key}|${k}` : key, a: e.a, b: e.b, pts: c.pts, closed: c.closed, segs: c.segs, mid: c.mid }));
  }
  return out;
}
function chainSegs(segs, tol) {
  // weld endpoints closer than tol, then follow segments end to end
  const reps = [], cell = new Map(), ck = p => p.map(v => Math.floor(v / tol));
  const idOf = p => {
    const [x, y, z] = ck(p);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) for (const i of cell.get(`${x + a},${y + b},${z + c}`) || []) if (vlen(vsub(reps[i], p)) <= tol) return i;
    reps.push(p); const k = `${x},${y},${z}`; let l = cell.get(k); if (!l) cell.set(k, l = []); l.push(reps.length - 1); return reps.length - 1;
  };
  const kq = p => idOf(p), left = new Set(segs.map((_, i) => i)), byPt = new Map();
  segs.forEach((s, i) => { s.ia = kq(s.a); s.ib = kq(s.b); for (const k of [s.ia, s.ib]) { let l = byPt.get(k); if (!l) byPt.set(k, l = []); l.push(i); } });
  const out = [];
  while (left.size) {
    const first = left.values().next().value; left.delete(first);
    let pts = [segs[first].a, segs[first].b], own = [segs[first]];
    for (const dir of [1, -1]) {
      for (;;) {
        const end = dir > 0 ? pts[pts.length - 1] : pts[0];
        const ke = kq(end), nx = (byPt.get(ke) || []).find(i => left.has(i)); if (nx === undefined) break;
        left.delete(nx); const s = segs[nx], far = s.ia === ke ? s.b : s.a;
        if (dir > 0) pts.push(far); else pts.unshift(far); own.push(s);
      }
    }
    const closed = pts.length > 2 && kq(pts[0]) === kq(pts[pts.length - 1]);
    // a point near the middle of the chain along its length (a vertex, so it lies on curved edges exactly)
    let tot = 0; for (let i = 1; i < pts.length; i++) tot += vlen(vsub(pts[i], pts[i - 1]));
    let acc = 0, mid = pts[0];
    for (let i = 1; i < pts.length; i++) { acc += vlen(vsub(pts[i], pts[i - 1])); if (acc >= tot / 2) { mid = vlen(vsub(pts[i], pts[i - 1])) > 0 && !closed && pts.length === 2 ? vlerp(pts[0], pts[1], 0.5) : pts[i]; break; } }
    if (!closed && pts.length === 2) mid = vlerp(pts[0], pts[1], 0.5);
    out.push({ pts, closed, segs: own, mid });
  }
  return out;
}

/* =================== fillets and chamfers on the mesh =================== */
// The cross-section at a corner C between two faces, whose surfaces leave the edge along d1 and d2 (unit, in the
// section plane) with outward normals n1 and n2. Returns the region to remove (convex edge) or add (concave edge):
// between the faces and the round (or the bevel), widened a little past the faces so the boolean has no
// coincident faces. Points as [x, y] in the section's 2D frame.
function cornerSection(d1, d2, n1, n2, size, round, segPerTurn) {
  const cosT = Math.max(-1, Math.min(1, d1[0] * d2[0] + d1[1] * d2[1])), th = Math.acos(cosT);
  if (th < 1e-3 || th > Math.PI - 1e-3) throw new Error('the faces at this edge are flat to each other');
  const convex = d1[0] * n2[0] + d1[1] * n2[1] < 0, s = convex ? 1 : -1;
  const k = round ? size / Math.tan(th / 2) : size;
  const T1 = [d1[0] * k, d1[1] * k], T2 = [d2[0] * k, d2[1] * k], e = Math.max(k, size) * 0.05;
  const pts = [];
  if (round) {
    const bis = [d1[0] + d2[0], d1[1] + d2[1]], bl = Math.hypot(bis[0], bis[1]), dm = size / Math.sin(th / 2), M = [bis[0] / bl * dm, bis[1] / bl * dm];
    const a1 = Math.atan2(T1[1] - M[1], T1[0] - M[0]), a2 = Math.atan2(T2[1] - M[1], T2[0] - M[0]);
    let sw = a2 - a1; while (sw > Math.PI) sw -= TAU; while (sw < -Math.PI) sw += TAU; // the short way round, past C's side
    const n = Math.max(2, Math.ceil(Math.abs(sw) / (TAU / segPerTurn)));
    for (let i = 0; i <= n; i++) { const a = a1 + sw * i / n; pts.push([M[0] + size * Math.cos(a), M[1] + size * Math.sin(a)]); }
  } else pts.push(T1, T2);
  pts.push([T2[0] + n2[0] * e * s, T2[1] + n2[1] * e * s], [(n1[0] + n2[0]) * e * s, (n1[1] + n2[1]) * e * s], [T1[0] + n1[0] * e * s, T1[1] + n1[1] * e * s]);
  return { pts, convex };
}
const centroidOf = p => vmul(p.vs.reduce((s, v) => vadd(s, v), [0, 0, 0]), 1 / p.vs.length);
function edgeTool(edge, polys, meta, size, round, fid, seg) {
  const name = `${fid}:round:${edge.key}`;
  const fa = faceInfo(polys, edge.a), fb = faceInfo(polys, edge.b), ma = meta[edge.a], mb = meta[edge.b];
  const s0 = edge.segs[0], pa = polys[s0.pa], pb = polys[s0.pb];
  if (fa.flat && fb.flat) {
    // straight edge between two flat faces: sweep the section along the edge
    const n1 = fa.plane.n, n2 = fb.plane.n, e = vnorm(vcross(n1, n2));
    let t0 = Infinity, t1 = -Infinity; const o = edge.pts[0];
    for (const p of edge.pts) { const t = vdot(vsub(p, o), e); t0 = Math.min(t0, t); t1 = Math.max(t1, t); }
    const C = o, X = vnorm(vcross(e, n1)), Y = vcross(e, X); // section frame: X, Y perpendicular to the edge
    const to2 = v => [vdot(v, X), vdot(v, Y)];
    let d1 = to2(vcross(e, n1)); if (vdot(vsub(centroidOf(pa), C), vcross(e, n1)) < 0) d1 = [-d1[0], -d1[1]];
    let d2 = to2(vcross(e, n2)); if (vdot(vsub(centroidOf(pb), C), vcross(e, n2)) < 0) d2 = [-d2[0], -d2[1]];
    const sec = cornerSection(d1, d2, to2(n1), to2(n2), size, round, seg);
    const pad = (t1 - t0) * 1e-4 + size * 1e-3, z0 = t0 - pad, z1 = t1 + pad;
    const F = { o: C, u: X, v: Y, n: e };
    const ring = sec.pts; if (area2(ring) < 0) ring.reverse();
    const out = [];
    for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length]; const q = mkPoly([at3(F, a[0], a[1], z0), at3(F, b[0], b[1], z0), at3(F, b[0], b[1], z1), at3(F, a[0], a[1], z1)], name); if (q) out.push(q); }
    for (const [a, b, c] of capTris(ring, [])) { const q0 = mkPoly([at3(F, ...a, z0), at3(F, ...c, z0), at3(F, ...b, z0)], name), q1 = mkPoly([at3(F, ...a, z1), at3(F, ...b, z1), at3(F, ...c, z1)], name); if (q0) out.push(q0); if (q1) out.push(q1); }
    return { polys: out, convex: sec.convex };
  }
  // circular edge between a flat face square to a cylinder's axis and the cylinder: spin the section around the axis
  const cylName = ma && ma.kind === 'cyl' && fb.flat ? edge.a : mb && mb.kind === 'cyl' && fa.flat ? edge.b : null;
  if (!cylName) throw new Error('only straight edges between flat faces and circular edges of a flat face round on the mesh: turn on EXACT for this edge');
  const cyl = meta[cylName], flat = cylName === edge.a ? fb : fa, pCyl = cylName === edge.a ? pa : pb, pFlat = cylName === edge.a ? pb : pa;
  const U = vnorm(cyl.d); if (Math.abs(vdot(flat.plane.n, U)) < 1 - 1e-6) throw new Error('the flat face is not square to the round face\'s axis: turn on EXACT for this edge');
  const rad = v => { const d = vsub(v, cyl.o); return vsub(d, vmul(U, vdot(d, U))); };
  const tau = v => vdot(vsub(v, cyl.o), U), tau0 = tau(edge.pts[0]);
  const cf = centroidOf(pFlat), cc = centroidOf(pCyl);
  const dFlat = [vlen(rad(cf)) > cyl.r ? 1 : -1, 0], dCyl = [0, tau(cc) > tau0 ? 1 : -1];
  const nFlat = [0, Math.sign(vdot(flat.plane.n, U))], nCyl = [vdot(pCyl.pl.n, rad(cc)) > 0 ? 1 : -1, 0];
  // section coordinates (t, r) relative to the corner (tau0, R)
  const sec = cornerSection(dFlat, dCyl, nFlat, nCyl, size, round, seg);
  const ring = sec.pts.map(([x, y]) => [tau0 + y, cyl.r + x]);
  if (ring.some(p => p[1] < -1e-9)) throw new Error('the round is larger than the hole or boss');
  for (const p of ring) p[1] = Math.max(0, p[1]);
  if (area2(ring) < 0) ring.reverse();
  // the angle range of the edge around the axis
  const R0 = vnorm(rad(edge.pts[0])), W = vcross(U, R0), ang = v => { const r = rad(v); return Math.atan2(vdot(r, W), vdot(r, R0)); };
  let sweep = TAU;
  if (!edge.closed) { // the chain runs one way round from its first point
    const as = edge.pts.map(ang), dir = Math.sign(as[1]) || 1;
    let span = 0; for (const a of as) span = Math.max(span, ((a * dir) % TAU + TAU) % TAU);
    sweep = span * dir;
  }
  const t = revolveRings([{ outer: { pts: ring, names: ring.map(() => name) }, holes: [] }], cyl.o, U, R0, sweep, seg, fid, [name, name], null);
  return { polys: t.polys, convex: sec.convex };
}

/* =================== more CSG: common, slabs =================== */
function csgIntersect(A, B) {
  if (!A.length || !B.length) return [];
  if (!overlaps(boxOf(A), boxOf(B))) return [];
  const a = new Node(A.map(p => p.clone())), b = new Node(B.map(p => p.clone()));
  a.invert(); b.clipTo(a); b.invert(); a.clipTo(b); b.clipTo(a); a.build(b.all()); a.invert(); return untag(a.all());
}
const sizeOfPolys = L => { if (!L.length) return 100; const b = boxOf(L); return Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) || 100; };
const centerOf = L => { const b = boxOf(L); return [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2]; };
// a polygon that may not be flat: whole if it is, else as a fan of triangles
function pushPoly(out, vs, tag) {
  if (vs.length > 3) {
    const pl = planeOf(vs), tol = 1e-9 * (1 + vs.reduce((m, v) => Math.max(m, Math.abs(v[0]), Math.abs(v[1]), Math.abs(v[2])), 0));
    if (!pl || vs.some(v => Math.abs(vdot(pl.n, v) - pl.w) > tol)) { for (let i = 1; i < vs.length - 1; i++) { const q = mkPoly([vs[0], vs[i], vs[i + 1]], tag); if (q) out.push(q); } return; }
  }
  const q = mkPoly(vs, tag); if (q) out.push(q);
}
const lineLoop = pts => pts.map((p, i) => ({ t: 'line', a: p, b: pts[(i + 1) % pts.length] }));
// the half-space on the +n side of the plane through o, as a big box (a slab of size S each way)
function slabTool(o, n, S, tag) {
  const F = frameOfFace({ n: vnorm(n), w: vdot(vnorm(n), o) }); F.o = o.slice();
  const sq = [[-S, -S], [S, -S], [S, S], [-S, S]];
  const ring = { pts: sq, src: sq.map(() => 'slab'), curves: lineLoop(sq) };
  const pr = [{ outer: ring, holes: [] }];
  const t = extrudeTool(pr, F, 0, S, tag, [`${tag}:start`, `${tag}:end`], new Map());
  t.polys.forEach(p => { p.tag = tag; }); return t;
}

/* =================== polylines and frames along paths =================== */
function polyLen(P, closed) { let L = 0; for (let i = 1; i < P.length; i++) L += vlen(vsub(P[i], P[i - 1])); if (closed && P.length > 1) L += vlen(vsub(P[0], P[P.length - 1])); return L; }
function atFrac(P, f, closed) {
  const Q = closed ? P.concat([P[0]]) : P, L = polyLen(Q, false), s = Math.max(0, Math.min(1, f)) * L; let acc = 0;
  for (let i = 1; i < Q.length; i++) { const d = vlen(vsub(Q[i], Q[i - 1])); if (acc + d >= s - 1e-12) return vlerp(Q[i - 1], Q[i], d ? (s - acc) / d : 0); acc += d; }
  return Q[Q.length - 1].slice();
}
function resample(P, n, closed) { const m = closed ? n : n - 1; return Array.from({ length: n }, (_, k) => atFrac(P, k / m, closed)); }
// a frame at every point of a polyline: tangent t, normal n, binormal b = t x n, and a mitre at corners.
// Rotation-minimising (double reflection) from ref, or with axis given, Frenet-like (n towards the axis: helices)
function pathFrames(P, closed, ref, axis) {
  const n = P.length, T = [], MIT = [];
  for (let i = 0; i < n; i++) {
    const a = i > 0 ? P[i - 1] : closed ? P[n - 1] : null, b = i < n - 1 ? P[i + 1] : closed ? P[0] : null;
    const d1 = a && vnorm(vsub(P[i], a)), d2 = b && vnorm(vsub(b, P[i]));
    T.push(vnorm(d1 && d2 ? vadd(d1, d2) : d1 || d2));
    let mit = null;
    if (d1 && d2 && !axis) { const c = vdot(d1, d2); if (c < 1 - 1e-9) { let m = vsub(d2, d1); m = vsub(m, vmul(T[i], vdot(m, T[i]))); if (vlen(m) > 1e-12) mit = { m: vnorm(m), k: 1 / Math.max(0.2, Math.sqrt((1 + c) / 2)) }; } }
    MIT.push(mit);
  }
  const perp = (v, t) => { let r = vsub(v, vmul(t, vdot(v, t))); if (vlen(r) < 1e-9) { const ax = Math.abs(t[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]; r = vsub(ax, vmul(t, vdot(ax, t))); } return vnorm(r); };
  let N;
  if (axis) N = P.map((p, i) => { const d = vsub(p, axis.o), rad = vsub(d, vmul(axis.d, vdot(d, axis.d))); return perp(vmul(rad, -1), T[i]); });
  else {
    N = [perp(ref, T[0])];
    for (let i = 0; i < n - 1; i++) {
      const v1 = vsub(P[i + 1], P[i]), c1 = vdot(v1, v1); if (c1 < 1e-24) { N.push(N[i]); continue; }
      const rL = vsub(N[i], vmul(v1, 2 / c1 * vdot(v1, N[i]))), tL = vsub(T[i], vmul(v1, 2 / c1 * vdot(v1, T[i])));
      const v2 = vsub(T[i + 1], tL), c2 = vdot(v2, v2);
      N.push(perp(c2 < 1e-24 ? rL : vsub(rL, vmul(v2, 2 / c2 * vdot(v2, rL))), T[i + 1]));
    }
  }
  return P.map((p, i) => ({ p, t: T[i], n: N[i], b: vcross(T[i], N[i]), mit: MIT[i] }));
}
function mapCurve(c, X, s) {
  if (c.t === 'line') return { t: 'line', a: X(c.a), b: X(c.b) };
  if (c.t === 'arc') return { t: 'arc', a: X(c.a), c: X(c.c), b: X(c.b) };
  if (c.t === 'spline') return { t: 'spline', pts: c.pts.map(X) };
  const C = X(c.c); return { t: 'circle', c: C, r: c.r * s, n: vnorm(vsub(X(vadd(c.c, c.n)), C)), x: vnorm(vsub(X(vadd(c.c, c.x)), C)) };
}

/* =================== sweep =================== */
// sweep the closed profiles (on frame F) along path { pts, closed, exact, axis? }. o: { fid, seg, twist (°), guide (pts), info }
function sweepTool(profiles, F, path, o) {
  const fid = o.fid, twist = (+o.twist || 0) * D2R, closed = !!path.closed;
  let P = path.pts;
  if (P.length < 2 || polyLen(P, closed) < 1e-9) throw new Error('The path has no length');
  if (twist || o.guide) { const n = Math.max(P.length, Math.ceil(o.seg * Math.max(1, Math.abs(twist) / TAU)) + 1, 33); P = resample(P, n, closed); }
  const fr = pathFrames(P, closed, F.u, path.axis), m = fr.length, cum = [0];
  for (let i = 1; i < m; i++) cum.push(cum[i - 1] + vlen(vsub(P[i], P[i - 1])));
  const Ltot = closed ? cum[m - 1] + vlen(vsub(P[0], P[m - 1])) : cum[m - 1], f0 = fr[0];
  let sc = fr.map(() => 1);
  if (o.guide) {
    const dist = k => { const g = atFrac(o.guide, cum[k] / Ltot, false), d = vsub(g, fr[k].p); return vlen(vsub(d, vmul(fr[k].t, vdot(d, fr[k].t)))); };
    const d0 = dist(0); if (d0 < 1e-9) throw new Error('The guide curve starts on the path: it must start on the profile, away from the path');
    sc = fr.map((_, k) => dist(k) / d0);
  }
  const X = (k, q) => {
    const d = vsub(q, f0.p), l0 = vdot(d, f0.n), l1 = vdot(d, f0.b), l2 = vdot(d, f0.t), Fk = fr[k], th = twist * cum[k] / (Ltot || 1), c = Math.cos(th), s = Math.sin(th), S = sc[k];
    const N = vadd(vmul(Fk.n, c), vmul(Fk.b, s)), B = vsub(vmul(Fk.b, c), vmul(Fk.n, s));
    let w = vadd(vmul(N, l0 * S), vmul(B, l1 * S)); if (Fk.mit) w = vadd(w, vmul(Fk.mit.m, vdot(w, Fk.mit.m) * (Fk.mit.k - 1)));
    return vadd(vadd(Fk.p, w), vmul(Fk.t, l2));
  };
  const sg = vdot(F.n, f0.t) < 0 ? -1 : 1, polys = [], meta = {};
  for (const pr of profiles) {
    for (const ring of [pr.outer, ...pr.holes]) {
      const q = ring.pts.map(p => at3(F, p[0], p[1])), n = q.length, st = fr.map((_, k) => q.map(v => X(k, v)));
      for (let k = 0; k < (closed ? m : m - 1); k++) {
        const k1 = (k + 1) % m;
        for (let i = 0; i < n; i++) { const i1 = (i + 1) % n, vs = [st[k][i], st[k][i1], st[k1][i1], st[k1][i]]; if (sg < 0) vs.reverse(); pushPoly(polys, vs, `${fid}:side:${ring.src[i]}`); }
      }
      if (!twist && !o.guide && m === 2 && !closed) for (const src of new Set(ring.src)) { const e = o.info && o.info.get(src); if (e) meta[`${fid}:side:${src}`] = { kind: 'cyl', o: X(0, at3(F, e.c.x, e.c.y)), d: f0.t.slice(), r: e.r }; }
    }
    if (!closed) for (const [a, b, c] of capTris(pr.outer.pts, pr.holes.map(h => h.pts))) {
      const A = p => at3(F, p[0], p[1]), s0 = [X(0, A(a)), X(0, A(c)), X(0, A(b))], s1 = [X(m - 1, A(a)), X(m - 1, A(b)), X(m - 1, A(c))];
      if (sg < 0) { s0.reverse(); s1.reverse(); }
      pushPoly(polys, s0, `${fid}:start`); pushPoly(polys, s1, `${fid}:end`);
    }
  }
  const loops = profiles.map(pr => ({ outer: curves3(F, pr.outer, 0), holes: pr.holes.map(h => curves3(F, h, 0)) }));
  let plan;
  if (!twist && !o.guide && path.exact) plan = [{ kind: 'pipe', loops, path: path.exact, trihedron: path.axis ? 'Frenet' : 'DiscreteTrihedron' }];
  else {
    const ns = Math.min(m, 25), idx = [...new Set(Array.from({ length: ns }, (_, j) => Math.round(j * (m - 1) / (ns - 1))))];
    plan = [{ kind: 'sections', ruled: false, closed, sections: idx.map(k => loops.map(l => ({ outer: l.outer.map(c => mapCurve(c, q => X(k, q), sc[k])), holes: l.holes.map(h => h.map(c => mapCurve(c, q => X(k, q), sc[k]))) }))) }];
  }
  return { polys, meta, plan, frames: fr, X, stations: m };
}

/* =================== loft =================== */
const centroid3 = r => vmul(r.reduce((a, v) => vadd(a, v), [0, 0, 0]), 1 / r.length);
// a flat (or nearly flat) ring of 3D points cut into triangles, wound about its own normal
function ringTris(r, flipped) {
  const pl = planeOf(r); if (!pl) return [];
  const F = frameOfFace(pl), c = centroid3(r), map = new Map();
  const r2 = r.map(p => { const d = vsub(p, c), q = [vdot(d, F.u), vdot(d, F.v)]; map.set(q.join(','), p); return q; });
  return capTris(area2(r2) > 0 ? r2 : r2.slice().reverse(), []).map(t => { const T = t.map(q => map.get(q.join(','))); return flipped ? [T[0], T[2], T[1]] : T; });
}
// secs: [{ pts (3D ring), curves (exact, 3D), src }]; o: { fid, seg, ruled, guide (pts), open (a surface: no caps) }
function loftTool(secs, o) {
  const fid = o.fid, ns = secs.length; if (ns < 2) throw new Error('It needs two sections or more');
  let N = secs[0].pts.length; const same = secs.every(s => s.pts.length === N);
  let R = secs.map(s => s.pts), src = secs[0].src;
  if (!same) { N = Math.max(o.seg, ...secs.map(s => s.pts.length)); R = R.map(r => resample(r, N, !s_open(o))); src = null; }
  const D = vsub(centroid3(R[ns - 1]), centroid3(R[0])); if (vlen(D) < 1e-9) throw new Error('The sections are all in one place');
  if (!o.open) R = R.map((r, k) => { const pl = planeOf(r); if (pl && vdot(pl.n, D) < 0) { if (k === 0 && src) { const n = r.length; src = r.map((_, j) => src[(2 * n - 2 - j) % n]); } return r.slice().reverse(); } return r; });
  if (!o.open) for (let k = 1; k < ns; k++) { // start each section where it lines up best with the one before
    const a = R[k - 1], b = R[k], ca = centroid3(a), cb = centroid3(b); let best = 0, bd = Infinity;
    for (let s = 0; s < N; s++) { let d = 0; for (let i = 0; i < N; i++) { const p = vsub(vsub(a[i], ca), vsub(b[(i + s) % N], cb)); d += vdot(p, p); } if (d < bd - 1e-12) { bd = d; best = s; } }
    if (best) R[k] = b.slice(best).concat(b.slice(0, best));
  }
  let S = R;
  if (!o.ruled && (ns > 2 || o.guide)) {
    const sub = o.guide ? Math.max(8, Math.ceil(o.seg / 8)) : Math.max(4, Math.ceil(o.seg / 8)), cr = (p0, p1, p2, p3, t) => { const t2 = t * t, t3 = t2 * t; return [0, 1, 2].map(k => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3)); };
    S = [];
    for (let k = 0; k < ns - 1; k++) for (let j = 0; j < sub; j++) { const t = j / sub; S.push(R[k].map((_, i) => cr(R[Math.max(0, k - 1)][i], R[k][i], R[k + 1][i], R[Math.min(ns - 1, k + 2)][i], t))); }
    S.push(R[ns - 1]);
  }
  if (o.guide) {
    const c0 = centroid3(S[0]); let j0 = 0, bd = Infinity; S[0].forEach((p, i) => { const d = vlen(vsub(p, o.guide[0])); if (d < bd) { bd = d; j0 = i; } });
    S = S.map((r, k) => { const c = centroid3(r), g = atFrac(o.guide, k / (S.length - 1), false), d = vlen(vsub(r[j0], c)); if (d < 1e-9 || k === 0 || k === S.length - 1) return r; const s = vlen(vsub(g, c)) / d; return r.map(p => vadd(c, vmul(vsub(p, c), s))); });
    void c0;
  }
  const polys = [], m = S.length, closedRing = !o.open || o.closedRings;
  const nm = i => src ? `${fid}:side:${src[i]}` : `${fid}:side`;
  for (let k = 0; k < m - 1; k++) for (let i = 0; i < (closedRing ? N : N - 1); i++) { const i1 = (i + 1) % N; pushPoly(polys, [S[k][i], S[k][i1], S[k + 1][i1], S[k + 1][i]], o.open ? `${fid}:surf` : nm(i)); }
  if (!o.open) {
    for (const t of ringTris(S[0], true)) pushPoly(polys, t, `${fid}:start`);
    for (const t of ringTris(S[m - 1], false)) pushPoly(polys, t, `${fid}:end`);
  }
  let sections;
  if (o.guide) { const step = Math.max(1, Math.ceil(m / 12)), idx = [...new Set([...Array.from({ length: Math.ceil(m / step) }, (_, j) => j * step), m - 1])]; sections = idx.map(k => { const r = S[k].length > 64 ? resample(S[k], 64, closedRing) : S[k]; return [{ outer: closedRing ? lineLoop(r) : r.slice(1).map((p, i) => ({ t: 'line', a: r[i], b: p })), holes: [] }]; }); }
  else sections = secs.map(s => [{ outer: s.curves, holes: [] }]);
  return { polys, meta: {}, plan: [{ kind: 'sections', ruled: !!o.ruled, closed: false, sections }], stations: S };
}
const s_open = o => !!o.open && !o.closedRings;

/* =================== rib =================== */
function clipRect(poly, x0, y0, x1, y1) {
  let out = poly;
  const edges = [[p => p[0] >= x0, (a, b) => { const t = (x0 - a[0]) / (b[0] - a[0]); return [x0, a[1] + t * (b[1] - a[1])]; }],
    [p => p[0] <= x1, (a, b) => { const t = (x1 - a[0]) / (b[0] - a[0]); return [x1, a[1] + t * (b[1] - a[1])]; }],
    [p => p[1] >= y0, (a, b) => { const t = (y0 - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), y0]; }],
    [p => p[1] <= y1, (a, b) => { const t = (y1 - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), y1]; }]];
  for (const [inside, cut] of edges) {
    const inp = out; out = [];
    for (let i = 0; i < inp.length; i++) { const a = inp[i], b = inp[(i + 1) % inp.length], ia = inside(a), ib = inside(b); if (ia) out.push(a); if (ia !== ib) out.push(cut(a, b)); }
    if (!out.length) return [];
  }
  return out.filter((p, i) => { const q = out[(i + 1) % out.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-12; });
}
// the region beside an open sketch chain, out to the body's box, on one side (+1 left, -1 right)
function ribRegion(chain, F, body, side) {
  const p = chain.pts, n = p.length, b = boxOf(body), S = sizeOfPolys(body) * 4;
  const corners = []; for (const x of [b[0], b[3]]) for (const y of [b[1], b[4]]) for (const z of [b[2], b[5]]) { const d = vsub([x, y, z], F.o); corners.push([vdot(d, F.u), vdot(d, F.v)]); }
  const e = sizeOfPolys(body) * 1e-5, x0 = Math.min(...corners.map(c => c[0])) + e, x1 = Math.max(...corners.map(c => c[0])) - e, y0 = Math.min(...corners.map(c => c[1])) + e, y1 = Math.max(...corners.map(c => c[1])) - e;
  const u2 = (a, c) => { const d = [c[0] - a[0], c[1] - a[1]], L = Math.hypot(d[0], d[1]) || 1; return [d[0] / L, d[1] / L]; };
  const u0 = u2(p[0], p[1]), u1 = u2(p[n - 2], p[n - 1]), s0 = [-u0[1] * side, u0[0] * side], s1 = [-u1[1] * side, u1[0] * side];
  const A = [p[0][0] - u0[0] * S, p[0][1] - u0[1] * S], Z = [p[n - 1][0] + u1[0] * S, p[n - 1][1] + u1[1] * S];
  let poly = [A, ...p, Z, [Z[0] + s1[0] * S, Z[1] + s1[1] * S], [A[0] + s0[0] * S, A[1] + s0[1] * S]];
  poly = clipRect(poly, x0, y0, x1, y1); if (poly.length < 3) return null;
  return area2(poly) > 0 ? poly : poly.reverse();
}

/* =================== holes and threads =================== */
// a hole's half-section in (t along the drill axis, r) and the name of each side, counter-clockwise
function holeSection(spec, k, fid) {
  const e = spec.e, r0 = spec.d / 2, D = spec.depth, pts = [], nm = [], h = `${fid}:h${k}`;
  const push = (p, n) => { pts.push(p); nm.push(n); };
  if (spec.tip && !spec.through) { push([-e, 0], `${h}:axis`); push([D + r0 / Math.tan(59 * D2R), 0], `${h}:tip`); push([D, r0], `${h}:wall`); }
  else { push([-e, 0], `${h}:axis`); push([D, 0], `${h}:bottom`); push([D, r0], `${h}:wall`); }
  if (spec.cbore) { const R = spec.cbore / 2; push([spec.cbDepth, r0], `${h}:cbfloor`); push([spec.cbDepth, R], `${h}:cbwall`); push([-e, R], `${h}:top`); }
  else if (spec.csink) { const R = spec.csink / 2, ht = (R - r0) / Math.tan(spec.angle / 2 * D2R); push([ht, r0], `${h}:csink`); push([0, R], `${h}:csink`); push([-e, R + e * Math.tan(spec.angle / 2 * D2R)], `${h}:top`); }
  else push([-e, r0], `${h}:top`);
  return { pts, names: nm };
}
// the cut that makes a modelled thread: a 60° V swept helically from t = ta to t = tb (axis A, U; R, any normal)
function threadTool(A, U, R, o) {
  const P = o.pitch, tan30 = Math.tan(30 * D2R);
  let ring;
  if (o.internal) { const rin = o.r - 0.1 * P, w = (o.major / 2 - rin) * tan30; ring = [[-w, rin], [w, rin], [0, o.major / 2]]; }
  else { const rout = o.r + 0.1 * P, w = (rout - o.minor / 2) * tan30; ring = [[0, o.minor / 2], [w, rout], [-w, rout]]; }
  const dir = Math.sign(o.tb - o.ta) || 1, turns = Math.abs(o.tb - o.ta) / P, sweep = dir * TAU * turns, lead = P / TAU;
  const pts = ring.map(p => [p[0] + o.ta, p[1]]);
  const t = revolveRings([{ outer: { pts, names: pts.map(() => o.name) }, holes: [] }], A, U, R, sweep, o.seg, o.fid, [o.name, o.name], null, lead);
  const W = vcross(U, R), at = (p, phi) => vadd(vadd(A, vmul(U, p[0] + lead * phi)), vmul(vadd(vmul(R, Math.cos(phi)), vmul(W, Math.sin(phi))), p[1]));
  const nh = Math.max(16, Math.ceil(32 * turns)), hel = Array.from({ length: nh + 1 }, (_, i) => at([o.ta, o.r], sweep * i / nh));
  t.plan = [{ kind: 'pipe', loops: [{ outer: lineLoop(pts.map(p => at(p, 0))), holes: [] }], path: [{ t: 'spline', pts: hel }], trihedron: 'Frenet' }];
  return t;
}

/* =================== offsets: shells, offset surfaces, thicken =================== */
// every vertex moved so that each face it lies on moves by distOf(face name) along its normal. Faces that meet
// at an edge or corner keep meeting (the vertex goes where the moved planes cross, least squares).
function offsetPolys(polys, distOf) {
  const size = sizeOfPolys(polys), tol = size * 1e-7, key = v => v.map(x => Math.round(x / tol)).join(',');
  const V = new Map();
  for (const p of polys) for (const v of p.vs) { const k = key(v); if (!V.has(k)) V.set(k, { p: v, pl: [] }); }
  const h = size / 30, cell = v => v.map(x => Math.floor(x / h)), G = new Map();
  for (const [k, x] of V) { const c = cell(x.p).join(','); let l = G.get(c); if (!l) G.set(c, l = []); l.push(x); }
  const eps = size * 1e-6;
  for (const p of polys) {
    const lo = [0, 1, 2].map(k => Math.floor((Math.min(...p.vs.map(v => v[k])) - eps) / h)), hi = [0, 1, 2].map(k => Math.floor((Math.max(...p.vs.map(v => v[k])) + eps) / h));
    const d = distOf(p.tag), n = p.pl.n;
    for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) for (const q of G.get(`${x},${y},${z}`) || []) {
      if (Math.abs(vdot(n, q.p) - p.pl.w) > eps) continue;
      let inside = true; for (let i = 0; i < p.vs.length && inside; i++) { const a = p.vs[i], b = p.vs[(i + 1) % p.vs.length]; if (vdot(vcross(vsub(b, a), vsub(q.p, a)), n) < -eps * vlen(vsub(b, a))) inside = false; }
      if (!inside) continue;
      if (q.pl.some(o => vdot(o.n, n) > 1 - 1e-9)) continue;
      q.pl.push({ n, d });
    }
  }
  const moved = new Map();
  for (const [k, x] of V) {
    const M = [1e-10, 0, 0, 0, 1e-10, 0, 0, 0, 1e-10], b = [0, 0, 0];
    for (const { n, d } of x.pl) for (let i = 0; i < 3; i++) { b[i] += n[i] * d; for (let j = 0; j < 3; j++) M[i * 3 + j] += n[i] * n[j]; }
    const det = m => m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
    const D0 = det(M), sol = [0, 1, 2].map(c => { const m = M.slice(); for (let r = 0; r < 3; r++) m[r * 3 + c] = b[r]; return det(m) / D0; });
    moved.set(k, vadd(x.p, sol));
  }
  return { map: v => moved.get(key(v)) || v, key };
}
function offsetCopy(polys, distOf, rename) {
  const { map } = offsetPolys(polys, distOf), out = [];
  for (const p of polys) { const vs = p.vs.map(map); for (let i = 1; i < vs.length - 1; i++) { const q = mkPoly([vs[0], vs[i], vs[i + 1]], rename(p.tag)); if (q) out.push(q); } }
  return out;
}
// edges of an open sheet used by one polygon only (its boundary), as [a, b] in the winding of that polygon
function openEdges(polys) {
  const size = sizeOfPolys(polys), tol = size * 1e-7, key = v => v.map(x => Math.round(x / tol)).join(','), cnt = new Map();
  for (const p of polys) for (let i = 0; i < p.vs.length; i++) { const a = key(p.vs[i]), b = key(p.vs[(i + 1) % p.vs.length]); cnt.set(a + '|' + b, (cnt.get(a + '|' + b) || 0) + 1); }
  const out = [];
  for (const p of polys) for (let i = 0; i < p.vs.length; i++) { const a = p.vs[i], b = p.vs[(i + 1) % p.vs.length]; if (!cnt.get(key(b) + '|' + key(a))) out.push([a, b]); }
  return out;
}
// turn polygons over so that every edge two of them share runs opposite ways in each (one consistent side)
function orientPolys(polys) {
  const size = sizeOfPolys(polys), tol = size * 1e-7, key = v => v.map(x => Math.round(x / tol)).join(','), by = new Map();
  polys.forEach((p, i) => p.vs.forEach((v, j) => { const a = key(v), b = key(p.vs[(j + 1) % p.vs.length]), k = a < b ? a + '|' + b : b + '|' + a; let l = by.get(k); if (!l) by.set(k, l = []); l.push({ i, fwd: a < b }); }));
  const seen = new Array(polys.length).fill(false), flip = new Array(polys.length).fill(false);
  for (let s = 0; s < polys.length; s++) {
    if (seen[s]) continue; seen[s] = true; const Q = [s];
    while (Q.length) {
      const i = Q.pop(), p = polys[i];
      p.vs.forEach((v, j) => {
        const a = key(v), b = key(p.vs[(j + 1) % p.vs.length]), k = a < b ? a + '|' + b : b + '|' + a, myFwd = (a < b) !== flip[i];
        for (const o of by.get(k)) if (!seen[o.i]) { seen[o.i] = true; flip[o.i] = o.fwd === myFwd; Q.push(o.i); }
      });
    }
  }
  polys.forEach((p, i) => { if (flip[i]) p.flip(); });
  return polys;
}
// the boundary loops of a named flat face, in its own frame: profiles ready for extrudeTool
function faceProfiles(polys, name) {
  const fi = faceInfo(polys, name); if (!fi) throw new Error('the face is gone'); if (!fi.flat) throw new Error('the face is not flat');
  const F = frameOfFace(fi.plane), size = sizeOfPolys(fi.polys), tol = size * 1e-7, key = q => `${Math.round(q[0] / tol)},${Math.round(q[1] / tol)}`;
  const to2 = v => { const d = vsub(v, F.o); return [vdot(d, F.u), vdot(d, F.v)]; };
  const P2 = fi.polys.map(p => p.vs.map(to2)), pts = new Map(); for (const r of P2) for (const q of r) pts.set(key(q), q);
  const all = [...pts.values()], E = new Map();
  for (const r of P2) for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length], d = [b[0] - a[0], b[1] - a[1]], L2 = d[0] * d[0] + d[1] * d[1]; if (L2 < tol * tol) continue;
    const mid = all.filter(q => { const t = ((q[0] - a[0]) * d[0] + (q[1] - a[1]) * d[1]) / L2; return t > 1e-9 && t < 1 - 1e-9 && Math.abs((q[0] - a[0]) * d[1] - (q[1] - a[1]) * d[0]) / Math.sqrt(L2) < tol * 10; })
      .sort((p, q) => ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) - ((q[0] - a[0]) * d[0] + (q[1] - a[1]) * d[1]));
    const seq = [a, ...mid, b]; for (let j = 0; j + 1 < seq.length; j++) { const k = key(seq[j]) + '|' + key(seq[j + 1]); E.set(k, (E.get(k) || 0) + 1); }
  }
  const next = new Map();
  for (const [k, c] of E) { const [a, b] = k.split('|'); const back = E.get(b + '|' + a) || 0; if (c > back) next.set(a, b); }
  const loops = [];
  while (next.size) {
    const [s] = next.keys(); const loop = []; let cur = s;
    while (next.has(cur)) { loop.push(pts.get(cur)); const nx = next.get(cur); next.delete(cur); cur = nx; if (cur === s) break; }
    if (loop.length >= 3) loops.push(loop);
  }
  const L = loops.map(r => ({ pts: r, a: area2(r) })).sort((a, b) => Math.abs(b.a) - Math.abs(a.a));
  const outer = L.filter(l => l.a > 0), holes = L.filter(l => l.a < 0);
  const ring = r => ({ pts: r, src: r.map(() => 'face'), curves: lineLoop(r) });
  const profiles = outer.map(o => ({ outer: ring(o.pts), holes: [] }));
  for (const h of holes) { const pr = profiles.find(p => insideRing(h.pts[0], p.outer.pts)) || profiles[0]; if (pr) pr.holes.push(ring(h.pts)); }
  return { profiles, F, fi };
}
// a point on a named face (a vertex-weighted centre of its largest polygon) and its normal: how the kernel finds it again
function faceRef(polys, name) {
  const L = polys.filter(p => p.tag === name); if (!L.length) return null;
  let best = L[0], ba = -1; for (const p of L) { const a = vlen(vcross(vsub(p.vs[1], p.vs[0]), vsub(p.vs[2], p.vs[0]))); if (a > ba) { ba = a; best = p; } }
  const a = best.vs[0], b = best.vs[1], c = best.vs[2];
  return { key: name, p: vmul(vadd(vadd(a, b), c), 1 / 3), n: best.pl.n.slice() };
}

/* =================== draft =================== */
// wedges that tilt each flat face about where it meets the neutral plane (o, m = pull direction) by `angle` degrees,
// so the part gets narrower along m: material comes off above the neutral plane and goes on below it
function draftTools(polys, faces, o, m, angle, fid) {
  const cut = [], add = [], tanA = Math.tan(angle * D2R), size = sizeOfPolys(polys), del = size * 1e-4;
  if (!(Math.abs(angle) > 1e-6) || Math.abs(angle) >= 45) throw new Error('The angle must be between 0 and 45°');
  faces.forEach((name, k) => {
    const fi = faceInfo(polys, name); if (!fi) throw new Error(`a face is gone: pick it again`); if (!fi.flat) throw new Error(`only flat faces draft`);
    const n = fi.plane.n, w = fi.plane.w, nm = vdot(n, m);
    if (Math.abs(nm) > 1 - 1e-6) throw new Error('a face is parallel to the neutral plane');
    const mo = vdot(m, o), H = vmul(vadd(vmul(n, w - mo * nm), vmul(m, mo - w * nm)), 1 / (1 - nm * nm));
    const e = vnorm(vcross(n, m)), Y = vnorm(vsub(m, vmul(n, nm)));
    let e0 = Infinity, e1 = -Infinity, h0 = Infinity, h1 = -Infinity;
    for (const p of fi.polys) for (const v of p.vs) { const d = vsub(v, H), s = vdot(d, e), t = vdot(d, Y); e0 = Math.min(e0, s); e1 = Math.max(e1, s); h0 = Math.min(h0, t); h1 = Math.max(h1, t); }
    const F = { o: H, u: n, v: Y, n: e }, pad = (Math.max(Math.abs(h0), Math.abs(h1)) + del) * Math.abs(tanA) * 2 + del;
    const mk = (pts, into, tag) => { if (area2(pts) < 0) pts.reverse(); const ring = { pts, src: pts.map(() => String(k)), curves: lineLoop(pts) }; const t = extrudeTool([{ outer: ring, holes: [] }], F, e0 - pad, e1 + pad, fid, [`${fid}:${tag}`, `${fid}:${tag}`], new Map()); into.push(t); };
    if (h1 > del) { const T = h1 + del; mk([[del, -del], [del, T], [-tanA * T, T], [tanA * del, -del]], cut, 'cap'); }
    if (h0 < -del) { const T = -h0 + del; mk([[-del, del], [-tanA * del, del], [tanA * T, -T], [-del, -T]], add, 'cap'); }
  });
  return { cut, add };
}

/* =================== rebuild =================== */
function label(body, name) { // a face or edge name in words, for messages: "Pad end", "PolarPattern copy 2 of Pocket side 1"
  const nm = id => { const f = body.features.find(x => x.id === id); return f ? f.name : id; };
  const face = n => { const m = /^([^#:]+)#(\d+):(.*)$/.exec(n); if (m) return `${nm(m[1])} copy ${m[2]} of ${face(m[3])}`; const [id, ...rest] = n.split(':'); return [nm(id), ...rest].join(' '); };
  const parts = String(name).split('|'); return parts.filter(p => !/^\d+$/.test(p)).map(face).join(' / ');
}
function rebuild(body, opts = {}) {
  const seg = Math.max(8, opts.seg || 64), feats = body.features || [];
  let solids = [], sheets = [], meta = {};
  const results = {}, sketches = {}, curves = {}, tools = {}, plan = [], threads = [], snaps = {}, order = new Map(feats.map((f, i) => [f.id, i]));
  const all = () => solids.length === 1 ? solids[0].polys : [].concat(...solids.map(s => s.polys));
  const allFaces = () => all().concat(...sheets.map(s => s.polys));
  const sizeOf = () => sizeOfPolys(all());
  const nameOf = id => { const f = feats.find(x => x.id === id); return f ? f.name : id; };
  const before = (f, i, id, what) => {
    const j = order.get(id); if (j === undefined) throw new Error(`Its ${what} was deleted`);
    if (j > i) throw new Error(`Its ${what} (${feats[j].name}) comes after it: move it up`);
    if (feats[j].suppressed) throw new Error(`Its ${what} (${feats[j].name}) is suppressed`);
    return feats[j];
  };
  const sketchOf = (f, i, id, what = 'sketch') => {
    if (!id) throw new Error(`Pick a ${what} for it`);
    const g = before(f, i, id, what), s = sketches[id]; if (!s) throw new Error(`Its ${what} (${g.name}) failed`);
    return s;
  };
  const needSketch = (f, i, id = f.sketch, what) => { const s = sketchOf(f, i, id, what); if (!s.profiles.length) throw new Error(`${nameOf(id)} has no closed profile`); return s; };
  // a sketch's (or helix's) first open chain, or its first closed outline, as a 3D polyline with its exact curves
  const wireOf = (f, i, id, what = 'path') => {
    if (!id) throw new Error(`Pick a ${what} for it`);
    before(f, i, id, what);
    if (curves[id]) return curves[id];
    const s = sketchOf(f, i, id, what), F = s.frame;
    const ch = s.chains[0]; if (ch) return { pts: ch.pts.map(p => at3(F, p[0], p[1])), closed: false, exact: curves3(F, ch, 0), src: ch.src };
    const l = s.loops[0]; if (l) { const r = area2(l.pts) > 0 ? l : { pts: l.pts.slice().reverse(), src: l.src.slice().reverse(), curves: l.curves }; return { pts: r.pts.map(p => at3(F, p[0], p[1])), closed: true, exact: curves3(F, r, 0), src: r.src }; }
    throw new Error(`${nameOf(id)} has no curve to follow`);
  };
  const solidOfTag = () => { const m = new Map(); for (const s of solids) for (const p of s.polys) m.set(p.tag, s); return m; };
  const sheetOf = id => { const s = sheets.find(x => x.id === id); if (!s) throw new Error(id ? `Its surface (${nameOf(id)}) is gone` : 'Pick a surface for it'); return s; };
  // a tool made from a sketch on a datum: the kernel places it on its own exact datum (kernel.py, _placed)
  const placed = s => s && s.datum ? { datum: s.datum, offset: s.offset, frame: s.frame } : {};
  const apply = (fid, op, tool, o = {}) => {
    if (!tool.polys.length) throw new Error('It makes no solid');
    if (op === 'cut') {
      const ids = o.solids || solids.map(s => s.id);
      for (const s of solids) if (ids.includes(s.id)) s.polys = csgSubtract(s.polys, tool.polys);
      solids = solids.filter(s => s.polys.length);
      for (const t of tool.plan) plan.push(Object.assign({ fid, op, tool: t, solids: o.solids }, placed(o.on)));
      Object.assign(meta, tool.meta);
      return null;
    }
    let into = [];
    if (!o.newBody && solids.length) { const tb = boxOf(tool.polys); into = solids.filter(s => overlaps(boxOf(s.polys), tb)); if (!into.length) into = [solids[solids.length - 1]]; }
    const id = into.length ? into[0].id : fid, name = into.length ? into[0].name : nameOf(fid);
    let P = tool.polys; for (const s of into) P = csgUnion(s.polys, P);
    const at = into.length ? solids.indexOf(into[0]) : solids.length;
    solids = solids.filter(s => !into.includes(s)); solids.splice(Math.min(at, solids.length), 0, { id, name, polys: P });
    tool.plan.forEach((t, k) => plan.push(Object.assign({ fid, op, tool: t, into: k ? [id] : into.map(s => s.id), as: id }, placed(o.on))));
    Object.assign(meta, tool.meta);
    return { as: id, into: into.map(s => s.id) };
  };
  const handle = (R, key, p, d, k, v, min = 0) => { if (p && d && vlen(d) > 1e-9) (R.handles = R.handles || []).push({ key, p, d: vnorm(d), k, v: +v, min }); };
  // reference geometry: planes, lines and points named by a string (see refPlane, refLine, refPoint at the end)
  const datums = {};
  let edgeCache = null;
  const ctx = {
    body, datums, PLANES, meta: () => meta,
    isFeat: id => order.has(id),
    datum: (f, i, id, what) => { const g = before(f, i, id, what), d = datums[id]; if (!d) throw new Error(`Its ${what} (${g.name}) failed`); return { d, g }; },
    face: name => faceInfo(allFaces(), name),
    edges: () => edgeCache || (edgeCache = findEdges(all())),
    size: () => sizeOf(), center: () => solids.length ? centerOf(all()) : [0, 0, 0],
  };
  for (let i = 0; i < feats.length; i++) {
    edgeCache = null;
    const f = feats[i], R = results[f.id] = { ok: true };
    if (f.suppressed) { R.suppressed = true; if (opts.upto === f.id) break; continue; }
    const saved = { solids: solids.map(s => Object.assign({}, s)), sheets: sheets.map(s => Object.assign({}, s)), plan: plan.length, threads: threads.length };
    snaps[f.id] = saved.solids;
    try {
      switch (f.type) {
        case 'sketch': {
          let F;
          const sup = f.support || { plane: 'XY' };
          if (sup.face) {
            const fi = faceInfo(allFaces(), sup.face);
            if (!fi) throw new Error(`The face it was on (${label(body, sup.face)}) is gone. Pick another face or a plane`);
            if (!fi.flat) throw new Error(`The face it is on (${label(body, sup.face)}) is no longer flat`);
            F = frameOfFace(fi.plane); R.onFace = true;
          } else if (sup.datum) {
            const { d, g } = ctx.datum(f, i, sup.datum, 'datum plane');
            if (d.kind !== 'plane' && d.kind !== 'csys') throw new Error(`${g.name} is not a plane: put the sketch on a datum plane or a coordinate system`);
            F = { o: d.o, u: d.u, v: d.v, n: d.n }; R.onDatum = true;
          } else F = frameOfPlane(sup.plane || 'XY');
          if (f.offset) F = Object.assign({}, F, { o: vadd(F.o, vmul(F.n, f.offset)) });
          const sk = f.sk || emptySketch(), solved = solveSketch(sk);
          // external references: edges of this part, other bodies or in-context parts projected onto the sketch
          const ext = externalEnts(f, F, ctx, opts, seg);
          if (ext.gone.length) R.warn = `${ext.gone.join('; ')}: its projected edges are left out`;
          const ents = ext.ents.length ? solved.ents.concat(ext.ents) : solved.ents;
          const pr = profilesOf(ents, sk.layers, seg);
          const info = new Map(); for (const e of solved.ents) if (e.t === 'circle' || e.t === 'arc') info.set(String(e.id), e);
          const points = solved.ents.filter(e => !isConstruction(e, sk.layers) || e.t === 'point').flatMap(e => e.t === 'point' ? [[e.p.x, e.p.y]] : e.t === 'circle' ? [[e.c.x, e.c.y]] : []);
          sketches[f.id] = { frame: F, profiles: pr.profiles, chains: pr.chains, loops: pr.loops, ents, info, points, status: solved.status, onFace: !!sup.face, datum: sup.datum || null, offset: +f.offset || 0, extEnts: ext.ents };
          R.ext = ext.status;
          R.sketch = { dof: solved.status.dof, profiles: pr.profiles.length, open: pr.openLeft, constraints: solved.status.count, redundant: solved.status.redundant };
          R.frame = F; R.wires = wiresOf(ents, sk.layers, F, seg);
          if (!solved.status.ok) { R.ok = false; R.error = `Its constraints conflict (${solved.status.conflicts.length}): the sketch could not be solved`; }
          else if (pr.openLeft && !R.warn) R.warn =`${pr.openLeft} open outline${pr.openLeft > 1 ? 's' : ''}: a path, rib or surface can use ${pr.openLeft > 1 ? 'them' : 'it'}, a pad cannot`;
          break;
        }
        case 'pad': case 'pocket': {
          const s = needSketch(f, i), L = +f.length, cut = f.type === 'pocket';
          if (!(L > 0) && !(cut && f.through)) throw new Error('The length must be more than 0');
          if (cut && !solids.length) throw new Error('There is no material to cut yet: pad first');
          let z0, z1;
          if (cut) {
            const len = f.through ? 2 * (sizeOf() + vlen(vsub(s.frame.o, boxOf(all()).slice(0, 3)))) : L, e = len * 1e-4 + 1e-4;
            [z0, z1] = f.reversed ? [-e, len] : [-len, e];
          } else {
            const back = s.onFace ? L * 1e-4 + 1e-4 : 0;
            [z0, z1] = f.midplane ? [-L / 2, L / 2] : f.reversed ? [-L, back] : [-back, L];
          }
          const names = (cut ? !f.reversed : !!f.reversed) ? [`${f.id}:end`, `${f.id}:start`] : [`${f.id}:start`, `${f.id}:end`];
          const tool = extrudeTool(s.profiles, s.frame, z0, z1, f.id, names, s.info);
          tools[f.id] = { op: cut ? 'cut' : 'add', tool };
          apply(f.id, cut ? 'cut' : 'add', tool, { newBody: f.newBody, on: s });
          if (!(cut && f.through)) {
            const o = s.profiles[0].outer.pts, c = o.reduce((a, p) => [a[0] + p[0] / o.length, a[1] + p[1] / o.length], [0, 0]), far = cut ? (f.reversed ? z1 : z0) : (f.reversed ? z0 : z1);
            handle(R, 'length', at3(s.frame, c[0], c[1], far), vmul(s.frame.n, far < 0 ? -1 : 1), f.midplane ? 2 : 1, L, 1e-3);
          }
          break;
        }
        case 'revolution': case 'groove': {
          const s = needSketch(f, i), cut = f.type === 'groove';
          if (cut && !solids.length) throw new Error('There is no material to cut yet: add some first');
          const tool = revolveTool(s.profiles, s.frame, f.axis, s.ents, +f.angle || 360, !!f.reversed, f.id, seg);
          tools[f.id] = { op: cut ? 'cut' : 'add', tool };
          apply(f.id, cut ? 'cut' : 'add', tool, { newBody: f.newBody, on: s });
          const st = tool.plan[0], o = s.profiles[0].outer.pts, c = o.reduce((a, p) => [a[0] + p[0] / o.length, a[1] + p[1] / o.length], [0, 0]);
          const p0 = at3(s.frame, c[0], c[1]), p = mpt(rotateAbout(st.o, st.d, st.angle * D2R), p0);
          const foot = vadd(st.o, vmul(st.d, vdot(vsub(p, st.o), st.d))), rho = vlen(vsub(p, foot));
          if (rho > 1e-9) handle(R, 'angle', p, vmul(vcross(st.d, vsub(p, foot)), Math.sign(st.angle || 1)), 180 / (Math.PI * rho), +f.angle || 360, 1);
          break;
        }
        case 'sweep': {
          const s = needSketch(f, i, f.sketch, 'profile'), path = wireOf(f, i, f.path, 'path'), guide = f.guide ? wireOf(f, i, f.guide, 'guide curve').pts : null;
          if (f.cut && !solids.length) throw new Error('There is no material to cut yet');
          const tool = sweepTool(s.profiles, s.frame, path, { fid: f.id, seg, twist: f.twist, guide, info: s.info });
          tools[f.id] = { op: f.cut ? 'cut' : 'add', tool };
          apply(f.id, f.cut ? 'cut' : 'add', tool, { newBody: f.newBody });
          R.wires = [{ pts: path.pts.concat(path.closed ? [path.pts[0]] : []), construction: true }];
          break;
        }
        case 'loft': {
          const ids = (f.sections || []).filter(Boolean); if (ids.length < 2) throw new Error('Pick two section sketches or more');
          const secs = ids.map(id => { const s = needSketch(f, i, id, 'section'), pr = s.profiles[0]; if (s.profiles.length > 1 || pr.holes.length) throw new Error(`${nameOf(id)} must hold one closed outline without holes`); return { pts: pr.outer.pts.map(p => at3(s.frame, p[0], p[1])), curves: curves3(s.frame, pr.outer, 0), src: pr.outer.src }; });
          const guide = f.guide ? wireOf(f, i, f.guide, 'guide curve').pts : null;
          if (f.cut && !solids.length) throw new Error('There is no material to cut yet');
          const tool = loftTool(secs, { fid: f.id, seg, ruled: f.ruled, guide });
          tools[f.id] = { op: f.cut ? 'cut' : 'add', tool };
          apply(f.id, f.cut ? 'cut' : 'add', tool, { newBody: f.newBody });
          break;
        }
        case 'rib': {
          const s = sketchOf(f, i, f.sketch), t = +f.t; if (!(t > 0)) throw new Error('The thickness must be more than 0');
          if (!solids.length) throw new Error('A rib needs walls to run between: pad first');
          const ch = s.chains[0]; if (!ch) throw new Error(`${nameOf(f.sketch)} has no open line for the rib`);
          const body = all(), try1 = side => { const r = ribRegion(ch, s.frame, body, side); if (!r) return null; const ring = { pts: r, src: r.map(() => 'face'), curves: lineLoop(r) }; const tool = extrudeTool([{ outer: ring, holes: [] }], s.frame, -t / 2, t / 2, f.id, [`${f.id}:start`, `${f.id}:end`], new Map()); return { tool, add: volumeOf(csgUnion(body, tool.polys)) - volumeOf(body) }; };
          const a = try1(1), b = try1(-1), ok = [a, b].filter(x => x && x.add > 1e-9).sort((x, y) => x.add - y.add);
          if (!ok.length) throw new Error('The rib adds no material: move its line between walls');
          const pick = f.flip && ok.length > 1 ? ok[1] : ok[0];
          tools[f.id] = { op: 'add', tool: pick.tool };
          apply(f.id, 'add', pick.tool);
          const mid = ch.pts[Math.floor(ch.pts.length / 2)];
          handle(R, 't', at3(s.frame, mid[0], mid[1], t / 2), s.frame.n, 2, t, 1e-3);
          break;
        }
        case 'helix': {
          const F0 = frameOfPlane(f.plane || 'XY'), o = f.origin || [0, 0, 0], r0 = +f.r, r1 = f.r2 > 0 ? +f.r2 : r0, P = +f.pitch || 0, turns = +f.turns;
          if (!(r0 > 0)) throw new Error('The radius must be more than 0'); if (!(turns > 0)) throw new Error('It needs more than 0 turns');
          if (!P && r1 === r0) throw new Error('With no pitch it must change radius (a spiral)');
          const n = Math.max(16, Math.ceil(Math.max(32, seg / 2) * turns)), dir = f.ccw === false ? -1 : 1, a0 = (+f.start || 0) * D2R;
          const pts = Array.from({ length: n + 1 }, (_, k) => { const t = k / n, a = a0 + dir * TAU * turns * t, r = r0 + (r1 - r0) * t; return vadd(o, at3(F0, r * Math.cos(a), r * Math.sin(a), P * turns * t)); });
          curves[f.id] = { pts, closed: false, exact: [{ t: 'spline', pts }], axis: P ? { o: vadd(o, F0.o), d: F0.n } : null };
          R.wires = [{ pts, construction: false }]; R.length = polyLen(pts, false);
          break;
        }
        case 'shell': {
          const t = +f.t; if (!(t > 0)) throw new Error('The thickness must be more than 0');
          if (!solids.length) throw new Error('There is no solid to shell');
          const faces = f.faces || [], byTag = solidOfTag(), miss = faces.filter(k => !byTag.has(k));
          if (miss.length) throw new Error(`${miss.length} of its faces are gone: ${miss.map(k => label(body, k)).join('; ')}. Pick them again`);
          const s = faces.length ? byTag.get(faces[0]) : solids[0], rm = new Set(faces), P = s.polys, ren = tag => `${f.id}:in:${tag}`;
          if (f.outward) { const outer = offsetCopy(P, tag => rm.has(tag) ? 0 : t, tag => tag), inner = offsetCopy(P, tag => rm.has(tag) ? t : 0, ren); s.polys = csgSubtract(outer, inner); }
          else s.polys = csgSubtract(P, offsetCopy(P, tag => rm.has(tag) ? t : -t, ren));
          plan.push({ fid: f.id, op: 'shell', t, outward: !!f.outward, faces: faces.map(k => faceRef(P, k)), solid: s.id });
          const fr = faces.length && faceRef(P, faces[0]); if (fr) handle(R, 't', vsub(fr.p, vmul(fr.n, t)), vmul(fr.n, -1), 1, t, 1e-3);
          break;
        }
        case 'draft': {
          const faces = f.faces || []; if (!faces.length) throw new Error('Pick the faces to draft');
          const byTag = solidOfTag(), miss = faces.filter(k => !byTag.has(k)); if (miss.length) throw new Error(`${miss.length} of its faces are gone. Pick them again`);
          let o, m;
          if (f.neutral && PLANES[f.neutral]) { const F = frameOfPlane(f.neutral); m = F.n; o = vmul(m, +f.offset || 0); }
          else { const fi = faceInfo(all(), f.neutral); if (!fi || !fi.flat) throw new Error('Pick a flat neutral face or a plane'); m = fi.plane.n; o = vmul(m, fi.plane.w); }
          if (f.reversed) m = vmul(m, -1);
          const s = byTag.get(faces[0]), w = draftTools(s.polys, faces, o, m, +f.angle, f.id);
          // one wedge at a time: wedges overlap at the corners
          for (const t of w.cut) { s.polys = csgSubtract(s.polys, t.polys); plan.push({ fid: f.id, op: 'cut', tool: t.plan[0], solids: [s.id] }); }
          for (const t of w.add) { s.polys = csgUnion(s.polys, t.polys); plan.push({ fid: f.id, op: 'add', tool: t.plan[0], into: [s.id], as: s.id }); }
          const fr = faceRef(s.polys, faces[0]) || faceRef(all(), faces[0]);
          if (fr) handle(R, 'angle', fr.p, vmul(fr.n, -1), 180 / Math.PI / Math.max(1e-6, Math.abs(vdot(vsub(fr.p, o), m))), +f.angle, 0.1);
          break;
        }
        case 'hole': {
          const s = sketchOf(f, i, f.sketch), ST = STD();
          const pts = (s.points || []).concat(f.points || []); if (!pts.length) throw new Error(`${nameOf(f.sketch)} has no points: draw a circle (its centre) where each hole goes`);
          if (!solids.length) throw new Error('There is no material to drill');
          const big = 2 * (sizeOf() + vlen(vsub(s.frame.o, boxOf(all()).slice(0, 3))));
          const spec = { e: Math.max(0.01, (+f.depth || 10) * 1e-3), depth: f.through ? big : +f.depth, through: !!f.through, tip: f.tip !== false };
          if (!f.through && !(spec.depth > 0)) throw new Error('The depth must be more than 0');
          let thread = null; const kind = f.kind || 'simple';
          if (kind === 'simple') spec.d = +f.d > 0 ? +f.d : ST.clearance(f.size, f.fit);
          else if (kind === 'cbore') { const c = ST.counterbore(f.size, f.fit); spec.d = c.hole; spec.cbore = +f.cbore > 0 ? +f.cbore : c.cbore; spec.cbDepth = +f.cbDepth > 0 ? +f.cbDepth : c.depth; R.spec = c; }
          else if (kind === 'csink') { const c = ST.countersink(f.size, f.fit); spec.d = c.hole; spec.csink = +f.csink > 0 ? +f.csink : c.csink; spec.angle = c.angle; R.spec = c; }
          else if (kind === 'tapped') { let c = ST.tapped(f.size, { standard: f.standard, threadDepth: +f.threadDepth || undefined }); if (!(+f.threadDepth) && !f.through && spec.depth < c.threadDepth) c = ST.tapped(f.size, { standard: f.standard, threadDepth: +spec.depth.toFixed(3) }); spec.d = c.drill; R.spec = c; thread = { major: c.major, minor: c.minor, pitch: c.pitch, len: f.through ? null : c.threadDepth, note: c.note.replace(/ ▽.*/, f.through ? '' : ` ▽${c.threadDepth}`) }; if (!f.through && spec.depth < c.threadDepth) throw new Error(`The drill depth must be at least the thread depth (${c.threadDepth})`); }
          else if (kind === 'pipe') { const c = ST.pipeThread(f.pipe || '1/4', f.pipeKind || 'G'); spec.d = c.drill; R.spec = c; thread = { major: c.major, minor: c.drill, pitch: c.pitch, len: +f.threadDepth || Math.min(spec.depth, 1.5 * c.major), note: c.size }; }
          else throw new Error(`unknown hole type ${kind}`);
          if (spec.cbore && spec.cbore <= spec.d) throw new Error('The counterbore must be wider than the hole');
          if (!f.through && spec.cbDepth >= spec.depth) throw new Error('The hole must go deeper than its counterbore');
          R.d = spec.d;
          const U = vmul(s.frame.n, f.reversed ? 1 : -1), out = { polys: [], meta: {}, plan: [] }, threadCuts = [];
          pts.forEach((q, k) => {
            const A = at3(s.frame, q[0], q[1]), sec = holeSection(spec, k, f.id), Rr = s.frame.u;
            const metaOf = (ring, j) => { const a = ring.pts[j], b = ring.pts[(j + 1) % ring.pts.length]; return Math.abs(a[1] - b[1]) < 1e-12 && a[1] > 1e-9 ? { kind: 'cyl', o: A, d: U, r: a[1] } : null; };
            const t = revolveRings([{ outer: sec, holes: [] }], A, U, Rr, TAU, seg, f.id, ['', ''], metaOf);
            out.polys.push(...t.polys); Object.assign(out.meta, t.meta);
            const W = vcross(U, Rr), at = p => vadd(vadd(A, vmul(U, p[0])), vmul(Rr, p[1]));
            out.plan.push({ kind: 'revolve', loops: [{ outer: lineLoop(sec.pts.map(at)), holes: [] }], o: A, d: U, angle: 360 });
            if (thread) {
              const len = thread.len || spec.depth, cb = spec.cbDepth || 0;
              threads.push({ fid: f.id, o: vadd(A, vmul(U, cb)), d: U, major: thread.major, minor: thread.minor, pitch: thread.pitch, length: f.through ? null : len, internal: true, note: thread.note });
              if (f.modelled) threadCuts.push(threadTool(A, U, Rr, { internal: true, r: spec.d / 2, major: thread.major, minor: thread.minor, pitch: thread.pitch, ta: cb - thread.pitch, tb: f.through ? Math.min(big, sizeOf()) : len, seg, fid: f.id, name: `${f.id}:h${k}:thread` }));
            }
            void W;
            if (k === 0 && !f.through) handle(R, 'depth', vadd(A, vmul(U, spec.depth)), U, 1, spec.depth, Math.max(1e-3, (spec.cbDepth || 0) + 1e-3));
          });
          tools[f.id] = { op: 'cut', tool: out };
          apply(f.id, 'cut', out, { on: s });
          for (const t of threadCuts) apply(f.id, 'cut', t); // after the drill: the two tools overlap
          break;
        }
        case 'thread': {
          if (!f.face) throw new Error('Pick the round face to thread');
          const cyl = meta[f.face], P = all().filter(p => p.tag === f.face);
          if (!P.length) throw new Error(`Its face (${label(body, f.face)}) is gone. Pick it again`);
          if (!cyl || cyl.kind !== 'cyl') throw new Error(`${label(body, f.face)} is not a cylinder`);
          const ST = STD(), th = ST.threadSpec(f.size, f.standard), U = vnorm(cyl.d);
          const c0 = centroidOf(P[0]), rad = vsub(vsub(c0, cyl.o), vmul(U, vdot(vsub(c0, cyl.o), U))), internal = vdot(P[0].pl.n, rad) < 0;
          let t0 = Infinity, t1 = -Infinity; for (const p of P) for (const v of p.vs) { const t = vdot(vsub(v, cyl.o), U); t0 = Math.min(t0, t); t1 = Math.max(t1, t); }
          const want = internal ? th.tapDrill : th.d; if (Math.abs(2 * cyl.r - want) > 0.05 * want + 0.1) R.warn = `The face is Ø${+(2 * cyl.r).toFixed(3)}, an ${th.name} ${internal ? 'tapped hole wants Ø' + th.tapDrill : 'shaft wants Ø' + th.d}`;
          const len = +f.length > 0 ? Math.min(+f.length, t1 - t0) : t1 - t0, fromEnd = !f.reversed, ta = fromEnd ? t1 : t0, tb = fromEnd ? t1 - len : t0 + len;
          const note = `${th.name} - ${internal ? '6H' : '6g'}${+f.length > 0 ? ' ▽' + len : ''}`;
          threads.push({ fid: f.id, o: vadd(cyl.o, vmul(U, ta)), d: vmul(U, Math.sign(tb - ta)), major: th.d, minor: internal ? th.D1 : th.d3, pitch: th.pitch, length: len, internal, note });
          R.note = note;
          if (f.mode === 'modelled') {
            const s = solidOfTag().get(f.face), dir = Math.sign(tb - ta), Rr = vnorm(rad), tt = threadTool(cyl.o, U, Rr, { internal, r: cyl.r, major: th.d, minor: th.d3, pitch: th.pitch, ta: ta - dir * th.pitch, tb, seg, fid: f.id, name: `${f.id}:thread` });
            tools[f.id] = { op: 'cut', tool: tt };
            apply(f.id, 'cut', tt, { solids: [s.id] });
          }
          handle(R, 'length', vadd(cyl.o, vmul(U, tb)), vmul(U, Math.sign(tb - ta)), 1, len, 1e-3);
          break;
        }
        case 'fillet': case 'chamfer': {
          const size = +(f.type === 'fillet' ? f.r : f.d);
          if (!(size > 0)) throw new Error(`The ${f.type === 'fillet' ? 'radius' : 'size'} must be more than 0`);
          if (!f.edges || !f.edges.length) throw new Error('Pick the edges to ' + (f.type === 'fillet' ? 'round' : 'bevel'));
          const polys = all(), edges = findEdges(polys), byKey = new Map(edges.map(e => [e.key, e]));
          const missing = f.edges.filter(k => !byKey.has(k));
          if (missing.length) throw new Error(`${missing.length === f.edges.length ? 'Its edges are' : missing.length + ' of its edges are'} gone: ${missing.map(k => label(body, k)).join('; ')}. Pick them again`);
          const step = { fid: f.id, op: f.type, size, edges: [] }; let skipped = 0;
          const byTag = solidOfTag(), per = new Map();
          for (const k of f.edges) {
            const e = byKey.get(k); step.edges.push({ key: k, p: e.mid, a: e.a, b: e.b });
            const s = byTag.get(e.a); if (!per.has(s)) per.set(s, { cuts: [], adds: [] });
            try { const t = edgeTool(e, polys, meta, size, f.type === 'fillet', f.id, seg); per.get(s)[t.convex ? 'cuts' : 'adds'].push(...t.polys); }
            catch (err) { skipped++; R.warn = `Mesh preview: ${err.message}`; }
          }
          for (const [s, w] of per) { if (w.cuts.length) s.polys = csgSubtract(s.polys, w.cuts); if (w.adds.length) s.polys = csgUnion(s.polys, w.adds); }
          plan.push(step);
          if (skipped === f.edges.length && !opts.exact) throw new Error(R.warn.replace('Mesh preview: ', ''));
          const e0 = byKey.get(f.edges[0]), fa = faceInfo(polys, e0.a), fb = faceInfo(polys, e0.b);
          if (fa && fb && fa.flat && fb.flat) handle(R, f.type === 'fillet' ? 'r' : 'd', e0.mid, vmul(vadd(fa.plane.n, fb.plane.n), -1), 1, size, 1e-3);
          break;
        }
        case 'linear': case 'polar': case 'mirror': {
          const ids = (f.features || []).filter(Boolean);
          if (!ids.length) throw new Error('Pick the features to ' + (f.type === 'mirror' ? 'mirror' : 'repeat'));
          let Ms = [];
          if (f.type === 'linear') {
            const n = Math.max(1, Math.floor(+f.count || 1)), d = isLineRef(f.dir) ? refLine(ctx, f, i, f.dir, 'direction').d : vecOf(f.dir || 'X', 'The direction');
            if (n < 2) throw new Error('It needs at least 2 occurrences');
            for (let k = 1; k < n; k++) Ms.push(translate(vmul(d, (+f.length || 0) * k / (n - 1))));
          } else if (f.type === 'polar') {
            const ax = isLineRef(f.axis) ? refLine(ctx, f, i, f.axis, 'axis') : null;
            const n = Math.max(1, Math.floor(+f.count || 1)), d = ax ? ax.d : vecOf(f.axis || 'Z', 'The axis'), ang = (+f.angle || 360) * D2R;
            if (n < 2) throw new Error('It needs at least 2 occurrences');
            const stepA = Math.abs(ang) >= TAU - 1e-9 ? ang / n : ang / (n - 1);
            for (let k = 1; k < n; k++) Ms.push(rotateAbout(ax ? ax.o : f.origin || [0, 0, 0], d, stepA * k));
          } else {
            if (typeof f.plane === 'string' && !PLANES[f.plane]) { const P = refPlane(ctx, f, i, f.plane, 'mirror plane'); Ms = [reflectIn(P.F.o, P.F.n)]; }
            else Ms = [reflectIn(f.origin || [0, 0, 0], { XY: [0, 0, 1], XZ: [0, 1, 0], YZ: [1, 0, 0] }[f.plane] || vecOf(f.plane, 'The mirror plane'))];
          }
          for (const id of ids) {
            const j = order.get(id), src = feats[j];
            if (j === undefined) throw new Error('One of its features was deleted');
            if (j > i) throw new Error(`${src.name} comes after it: move it up`);
            if (!tools[id]) throw new Error(src.suppressed ? `${src.name} is suppressed` : !(FEATURES[src.type].adds || FEATURES[src.type].cuts) ? `${src.name} is not a feature that adds or removes material` : `${src.name} failed`);
          }
          const acc = { add: { polys: [], meta: {}, plan: [] }, cut: { polys: [], meta: {}, plan: [] } };
          Ms.forEach((M, k) => { for (const id of ids) { const T = tools[id], t = transformTool(T.tool, M, `${f.id}#${k + 1}:`); const a = acc[T.op]; a.polys.push(...t.polys); Object.assign(a.meta, t.meta); a.plan.push(...t.plan); } });
          for (const op of ['add', 'cut']) if (acc[op].polys.length) { apply(f.id, op, acc[op]); Object.assign(meta, acc[op].meta); }
          break;
        }
        /* ---------- bodies ---------- */
        case 'combine': {
          const main = solids.find(s => s.id === f.main); if (!main) throw new Error(f.main ? `Its main body (${nameOf(f.main)}) is gone` : 'Pick the main body');
          const others = (f.tools || []).map(id => { const s = solids.find(x => x.id === id); if (!s) throw new Error(`A body it uses (${nameOf(id)}) is gone`); if (s === main) throw new Error('The main body cannot also be a tool body'); return s; });
          if (!others.length) throw new Error('Pick the bodies to combine with it');
          const mode = f.mode || 'add';
          for (const o of others) main.polys = mode === 'add' ? csgUnion(main.polys, o.polys) : mode === 'subtract' ? csgSubtract(main.polys, o.polys) : csgIntersect(main.polys, o.polys);
          solids = solids.filter(s => !others.includes(s) && s.polys.length);
          plan.push({ fid: f.id, op: 'combine', mode, main: main.id, tools: others.map(s => s.id) });
          break;
        }
        case 'split': {
          if (!solids.length) throw new Error('There is no body to split');
          const F = frameOfPlane(f.plane || 'XY'), n = F.n, o = vmul(n, +f.offset || 0), S = sizeOf() * 4 + vlen(o) * 2;
          const c = centerOf(all()), oc = vsub(c, vmul(n, vdot(vsub(c, o), n)));
          const slab = slabTool(oc, n, S, `${f.id}:cut`), keep = f.keep || 'both', next = [], names = [];
          for (const s of solids) {
            const up = csgIntersect(s.polys, slab.polys), dn = csgSubtract(s.polys, slab.polys);
            if (!up.length || !dn.length) { next.push(s); continue; }
            if (keep !== 'below') next.push({ id: `${s.id}+${f.id}`, name: `${s.name} (above)`, polys: up });
            if (keep !== 'above') next.push({ id: s.id, name: s.name, polys: dn });
            names.push(s.id);
          }
          if (!names.length) throw new Error('The plane misses every body');
          solids = next;
          plan.push({ fid: f.id, op: 'split', tool: slab.plan[0], solids: names, keep, suffix: `+${f.id}` });
          R.made = names.length;
          break;
        }
        /* ---------- surfaces ---------- */
        case 'ruled': case 'boundary': {
          const ids = f.type === 'ruled' ? [f.a, f.b] : (f.sections || []);
          if (ids.filter(Boolean).length < 2) throw new Error('Pick two curves or more');
          const ws = ids.map(id => wireOf(f, i, id, 'curve'));
          if (ws.some(w => w.closed !== ws[0].closed)) throw new Error('Its curves must all be open or all be closed');
          const closed = ws[0].closed, N = Math.max(seg, ...ws.map(w => w.pts.length));
          let rings = ws.map(w => resample(w.pts, N, closed));
          if (!closed) rings = rings.map((r, k) => k && vlen(vsub(r[0], rings[0][0])) + vlen(vsub(r[N - 1], rings[0][N - 1])) > vlen(vsub(r[0], rings[0][N - 1])) + vlen(vsub(r[N - 1], rings[0][0])) ? r.slice().reverse() : r);
          const t = loftTool(rings.map(pts => ({ pts, curves: [], src: null })), { fid: f.id, seg, ruled: f.type === 'ruled', open: true, closedRings: closed });
          t.polys.forEach(p => { p.tag = `${f.id}:surf`; });
          sheets.push({ id: f.id, name: f.name, polys: t.polys });
          plan.push({ fid: f.id, op: 'sheet', as: f.id, kind: 'sections', ruled: f.type === 'ruled', sections: ws.map(w => w.exact) });
          break;
        }
        case 'fill': {
          const s = needSketch(f, i), pr = s.profiles[0], polys = [];
          for (const [a, b, c] of capTris(pr.outer.pts, pr.holes.map(h => h.pts))) pushPoly(polys, [at3(s.frame, ...a), at3(s.frame, ...b), at3(s.frame, ...c)], `${f.id}:surf`);
          sheets.push({ id: f.id, name: f.name, polys });
          plan.push({ fid: f.id, op: 'sheet', as: f.id, kind: 'fill', loops: [{ outer: curves3(s.frame, pr.outer, 0), holes: pr.holes.map(h => curves3(s.frame, h, 0)) }] });
          break;
        }
        case 'offsetsurf': {
          const src = sheetOf(f.sheet), d = +f.d; if (!d) throw new Error('The distance must not be 0');
          const polys = offsetCopy(src.polys, () => d, () => `${f.id}:surf`);
          sheets.push({ id: f.id, name: f.name, polys });
          const pl = src.polys.every(p => vdot(p.pl.n, src.polys[0].pl.n) > 1 - 1e-9) ? src.polys[0].pl.n : null;
          plan.push({ fid: f.id, op: 'sheet', as: f.id, kind: 'offset', sheet: src.id, d, n: pl });
          break;
        }
        case 'knit': {
          const ids = (f.sheets || []).filter(Boolean); if (!ids.length) throw new Error('Pick the surfaces to knit');
          const parts = ids.map(sheetOf), polys = orientPolys([].concat(...parts.map(s => s.polys.map(p => p.clone()))));
          sheets = sheets.filter(s => !parts.includes(s));
          const closedUp = !openEdges(polys).length;
          if (f.solid !== false && closedUp) {
            if (volumeOf(polys) < 0) polys.forEach(p => p.flip());
            const tool = { polys, meta: {}, plan: [] }; apply(f.id, 'add', tool, { newBody: true });
            plan.push({ fid: f.id, op: 'knit', sheets: ids, as: f.id, solid: true });
          } else {
            if (f.solid !== false) R.warn = 'The surfaces do not close up: knitted into one surface, not a solid';
            sheets.push({ id: f.id, name: f.name, polys }); plan.push({ fid: f.id, op: 'knit', sheets: ids, as: f.id, solid: false });
          }
          R.closed = closedUp;
          break;
        }
        case 'trim': {
          const s = sheetOf(f.sheet), F = frameOfPlane(f.plane || 'XY'), n = vmul(F.n, f.flip ? -1 : 1), w = vdot(F.n, vmul(F.n, +f.offset || 0)) * (f.flip ? -1 : 1);
          const pl = { n, w }, keep = [];
          for (const p of s.polys) { const fr = [], bk = []; splitPoly(pl, p, fr, bk, fr, bk); keep.push(...fr.filter(q => vdot(centroidOf(q), n) - w > -1e-9)); }
          if (!keep.length) throw new Error('Nothing of the surface is left on the kept side: flip it');
          sheets = sheets.map(x => x === s ? Object.assign({}, s, { polys: keep, orig: s.orig || s.polys }) : x);
          const S = sizeOfPolys(s.polys) * 4, c = centerOf(s.polys), oc = vsub(c, vmul(n, vdot(c, n) - w));
          plan.push({ fid: f.id, op: 'trim', sheet: s.id, tool: slabTool(oc, n, S, f.id).plan[0] });
          break;
        }
        case 'untrim': {
          const s = sheetOf(f.sheet); if (!s.orig) { R.warn = 'It was not trimmed'; break; }
          sheets = sheets.map(x => x === s ? { id: s.id, name: s.name, polys: s.orig } : x);
          plan.push({ fid: f.id, op: 'untrim', sheet: s.id });
          break;
        }
        case 'thicken': {
          const s = sheetOf(f.sheet), t = +f.t; if (!(t > 0)) throw new Error('The thickness must be more than 0');
          const sg = f.reversed ? -1 : 1, d0 = f.both ? -sg * t / 2 : 0, d1 = f.both ? sg * t / 2 : sg * t;
          const lo = offsetPolys(s.polys, () => d0), hi = offsetPolys(s.polys, () => d1), polys = [];
          for (const p of s.polys) { const a = p.vs.map(lo.map), b = p.vs.map(hi.map); pushPoly(polys, sg > 0 ? a.slice().reverse() : a, `${f.id}:start`); pushPoly(polys, sg > 0 ? b : b.slice().reverse(), `${f.id}:end`); }
          for (const [a, b] of openEdges(s.polys)) { const vs = [lo.map(a), lo.map(b), hi.map(b), hi.map(a)]; pushPoly(polys, sg > 0 ? vs : vs.reverse(), `${f.id}:side`); }
          if (volumeOf(polys) < 0) polys.forEach(p => p.flip());
          sheets = sheets.filter(x => x !== s);
          const got = apply(f.id, 'add', { polys, meta: {}, plan: [] }, { newBody: f.newBody });
          const n0 = s.polys[0].pl.n, flat = s.polys.every(p => vdot(p.pl.n, n0) > 1 - 1e-9);
          plan.push({ fid: f.id, op: 'thicken', sheet: s.id, d0, d1, n: flat ? n0.slice() : null, into: got.into, as: got.as });
          const fr = faceRef(s.polys, s.polys[0].tag); if (fr) handle(R, 't', vadd(fr.p, vmul(fr.n, d1)), vmul(fr.n, sg), f.both ? 2 : 1, t, 1e-3);
          break;
        }
        /* ---------- direct editing ---------- */
        case 'moveface': case 'offsetface': {
          const faces = f.faces || [], d = +f.d; if (!faces.length) throw new Error('Pick the faces to ' + (f.type === 'moveface' ? 'move' : 'offset'));
          if (!d) throw new Error('The distance must not be 0');
          const byTag = solidOfTag();
          faces.forEach((name, k) => {
            const s = byTag.get(name); if (!s) throw new Error(`A face is gone (${label(body, name)}): pick it again`);
            const cyl = meta[name], fi = faceInfo(s.polys, name);
            if (fi.flat) {
              const fp = faceProfiles(s.polys, name), e = Math.abs(d) * 1e-4 + 1e-4;
              const tool = extrudeTool(fp.profiles, fp.F, d > 0 ? -e : d, d > 0 ? d : e, f.id, [`${f.id}:moved:${k}`, `${f.id}:moved:${k}`], new Map());
              const ref = faceRef(s.polys, name);
              if (d > 0) s.polys = csgUnion(s.polys, tool.polys); else s.polys = csgSubtract(s.polys, tool.polys);
              plan.push({ fid: f.id, op: 'moveface', face: ref, d, solid: s.id });
              if (!k) handle(R, 'd', vadd(ref.p, vmul(ref.n, d)), ref.n, 1, d, -Infinity);
            } else if (cyl && cyl.kind === 'cyl') {
              const P = s.polys.filter(p => p.tag === name), U = vnorm(cyl.d), c0 = centroidOf(P[0]), rad = vsub(vsub(c0, cyl.o), vmul(U, vdot(vsub(c0, cyl.o), U)));
              const outward = vdot(P[0].pl.n, rad) > 0; let t0 = Infinity, t1 = -Infinity; for (const p of P) for (const v of p.vs) { const t = vdot(vsub(v, cyl.o), U); t0 = Math.min(t0, t); t1 = Math.max(t1, t); }
              const r1 = cyl.r + (outward ? d : -d); if (r1 <= 0) throw new Error('The offset closes the round face up');
              const grow = d > 0, ex = grow ? 0 : (t1 - t0) * 1e-3 + 1e-3, lo = Math.min(cyl.r, r1), hi = Math.max(cyl.r, r1), ring = [[t0 - ex, lo], [t1 + ex, lo], [t1 + ex, hi], [t0 - ex, hi]];
              const tool = revolveRings([{ outer: { pts: ring, names: ring.map(() => `${f.id}:moved:${k}`) }, holes: [] }], cyl.o, U, vnorm(rad), TAU, seg, f.id, ['', ''], null);
              const W = vcross(U, vnorm(rad)), at = p => vadd(vadd(cyl.o, vmul(U, p[0])), vmul(vnorm(rad), p[1])); void W;
              const step = { kind: 'revolve', loops: [{ outer: lineLoop(ring.map(at)), holes: [] }], o: cyl.o, d: U, angle: 360 };
              s.polys = grow ? csgUnion(s.polys, tool.polys) : csgSubtract(s.polys, tool.polys);
              plan.push(grow ? { fid: f.id, op: 'add', tool: step, into: [s.id], as: s.id } : { fid: f.id, op: 'cut', tool: step, solids: [s.id] });
              meta[`${f.id}:moved:${k}`] = { kind: 'cyl', o: cyl.o, d: U, r: r1 };
            } else throw new Error(`${label(body, name)} is neither flat nor a cylinder: turn on EXACT to move it`);
          });
          break;
        }
        case 'deleteface': {
          const faces = f.faces || []; if (!faces.length) throw new Error('Pick the faces to delete');
          const byTag = solidOfTag(), refs = [];
          for (const name of faces) {
            const s = byTag.get(name); if (!s) throw new Error(`A face is gone (${label(body, name)}): pick it again`);
            refs.push(faceRef(s.polys, name));
          }
          plan.push({ fid: f.id, op: 'deleteface', faces: refs });
          // on the mesh: undo the feature that made each face (fill a cut back in, take an addition off)
          const done = new Set();
          for (const name of faces) {
            const owner = name.split(/[:#]/)[0]; if (done.has(owner)) continue; done.add(owner);
            const T = tools[owner], s = byTag.get(name);
            if (!T) { R.warn = `Mesh preview: ${label(body, name)} has no feature history here; turn on EXACT to see it deleted`; continue; }
            const pre = (snaps[owner] || []).find(x => x.id === s.id);
            if (T.op === 'cut') { const b = boxOf(pre ? pre.polys : s.polys), box = csgIntersect(T.tool.polys, boxSolid(b, `${f.id}:fill`)); box.forEach(p => { p.tag = `${f.id}:fill`; }); s.polys = csgUnion(s.polys, box); }
            else s.polys = csgSubtract(s.polys, pre && pre.polys.length ? csgSubtract(T.tool.polys, pre.polys) : T.tool.polys);
          }
          break;
        }
        case 'import': {
          const m = f.mesh; if (!m || !m.P || !m.P.length) throw new Error(f.step ? 'Its triangles are not loaded yet: turn on EXACT once to read the STEP file' : 'Load a STEP file into it');
          const polys = [];
          for (let t = 0; t < m.P.length / 9; t++) { const v = k => m.P.slice(t * 9 + k * 3, t * 9 + k * 3 + 3); const q = mkPoly([v(0), v(1), v(2)], `${f.id}:face:${m.F ? m.F[t] : 0}`); if (q) polys.push(q); }
          apply(f.id, 'add', { polys, meta: {}, plan: [] }, { newBody: true });
          plan.push({ fid: f.id, op: 'import', step: f.step || '', as: f.id });
          break;
        }
        /* ---------- reference geometry ---------- */
        case 'dplane': case 'daxis': case 'dpoint': case 'dcsys': {
          const D = datumOf(ctx, f, i);
          datums[f.id] = D.geo; R.datum = D.geo; R.wires = datumWires(D.geo, Math.max(40, sizeOf() * 0.6), ctx.center());
          plan.push(Object.assign({ fid: f.id, op: 'datum', kind: D.geo.kind, result: D.geo }, D.x));
          break;
        }
        default: throw new Error(`Unknown feature type ${f.type}`);
      }
    } catch (err) {
      solids = saved.solids; sheets = saved.sheets; plan.length = saved.plan; threads.length = saved.threads; R.ok = false; R.error = err.message; delete R.handles;
    }
    R.volume = volumeOf(all());
    R.solids = solids.map(s => ({ id: s.id, name: s.name }));
    R.sheets = sheets.map(s => ({ id: s.id, name: s.name }));
    if (opts.upto === f.id) break;
  }
  const polys = all(), shown = polys.concat(...sheets.map(s => s.polys));
  const soup = soupOf(shown), names = [...new Set(soup.T)], ix = new Map(names.map((n, k) => [n, k]));
  return {
    soup: soup.P, faceOf: soup.T.map(t => ix.get(t)), faces: names, results, sketches, curves, plan, meta, threads, datums,
    volume: volumeOf(polys), edges: opts.edges === false ? [] : findEdges(polys).map(e => ({ key: e.key, a: e.a, b: e.b, pts: e.pts, closed: e.closed, mid: e.mid })),
    polys, solids: solids.map(s => ({ id: s.id, name: s.name, volume: volumeOf(s.polys), polys: s.polys })),
    sheets: sheets.map(s => ({ id: s.id, name: s.name, polys: s.polys, area: s.polys.reduce((a, p) => { for (let i = 1; i < p.vs.length - 1; i++) a += vlen(vcross(vsub(p.vs[i], p.vs[0]), vsub(p.vs[i + 1], p.vs[0]))) / 2; return a; }, 0) })),
  };
}
/* =================== reference geometry: datum planes, lines, points and coordinate systems =================== */
// A reference is a string, so it survives reordering and is easy to store and show:
//   plane  'XY' 'XZ' 'YZ' | a flat face name | a datum plane or coordinate system (its XY plane) by feature id
//   line   'X' 'Y' 'Z' (and -X ...) | a straight edge key | a round face name (its axis) | a datum line, or a
//          coordinate system (its Z axis), by feature id
//   point  'x,y,z' or [x, y, z] | a datum by feature id (a point, or the origin of a line, plane or system) |
//          an edge key, with @t for the point a fraction t along it (0 its start, 1 its end; none: its middle) |
//          a face name (its centre)
// An edge's direction is made canonical (its largest component positive) and its ends ordered along it, so the
// same edge always gives the same datum; kernel.py does the same with the exact edge. Every resolver returns x,
// the reference described for the kernel, which finds faces and edges again by a point on them.
const canonDir = d => { let k = 0; for (let j = 1; j < 3; j++) if (Math.abs(d[j]) > Math.abs(d[k]) + 1e-12) k = j; return d[k] < 0 ? vmul(d, -1) : d; };
function frameNormalTo(n) { const ax = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], u = vnorm(vsub(ax, vmul(n, vdot(ax, n)))); return { u, v: vcross(n, u) }; }
const isLineRef = x => typeof x === 'string' && !!x && !/^-?[XYZ]$/.test(x);
const nameRef = (ctx, ref) => { const g = ctx.body.features.find(x => x.id === ref); return g ? g.name : label(ctx.body, ref); };
function refPlane(ctx, f, i, ref, what = 'reference plane') {
  if (!ref) throw new Error(`Pick a ${what}`);
  if (ctx.PLANES[ref]) return { F: frameOfPlane(ref), x: { plane: ref } };
  if (ctx.isFeat(ref)) {
    const { d, g } = ctx.datum(f, i, ref, what);
    if (d.kind !== 'plane' && d.kind !== 'csys') throw new Error(`Its ${what} (${g.name}) is not a plane`);
    return { F: { o: d.o, u: d.u, v: d.v, n: d.n }, x: { datum: ref } };
  }
  const fi = ctx.face(ref);
  if (!fi) throw new Error(`Its ${what} (${nameRef(ctx, ref)}) is gone: pick it again`);
  if (!fi.flat) throw new Error(`Its ${what} (${nameRef(ctx, ref)}) is not flat`);
  return { F: frameOfFace(fi.plane), x: { face: { key: ref, p: fi.centroid, n: fi.plane.n } } };
}
function refLine(ctx, f, i, ref, what = 'edge') {
  if (!ref) throw new Error(`Pick an ${what}`);
  const ax = /^(-?)([XYZ])$/.exec(ref);
  if (ax) { const d = vmul(AXES[ax[2]], ax[1] ? -1 : 1); return { o: [0, 0, 0], d, a: [0, 0, 0], b: d, x: { axis: ref } }; }
  if (ctx.isFeat(ref)) {
    const { d, g } = ctx.datum(f, i, ref, what);
    if (d.kind === 'axis') return { o: d.o, d: d.d, a: d.o, b: vadd(d.o, d.d), x: { datum: ref } };
    if (d.kind === 'csys') return { o: d.o, d: d.n, a: d.o, b: vadd(d.o, d.n), x: { datum: ref } };
    throw new Error(`Its ${what} (${g.name}) is not a line`);
  }
  if (ref.includes('|')) {
    const e = ctx.edges().find(x => x.key === ref);
    if (!e) throw new Error(`Its ${what} (${nameRef(ctx, ref)}) is gone: pick it again`);
    const p0 = e.pts[0], p1 = e.pts[e.pts.length - 1], L = vlen(vsub(p1, p0));
    const off = p => { const q = vsub(p, p0), u = vmul(vsub(p1, p0), 1 / (L || 1)); return vlen(vsub(q, vmul(u, vdot(q, u)))); };
    if (e.closed || L < 1e-9 || e.pts.some(p => off(p) > 1e-5 * (1 + L))) throw new Error(`Its ${what} (${nameRef(ctx, ref)}) is not straight: pick a straight edge, an axis or a round face`);
    const d = canonDir(vnorm(vsub(p1, p0))), [a, b] = vdot(vsub(p1, p0), d) > 0 ? [p0, p1] : [p1, p0];
    return { o: vsub(a, vmul(d, vdot(a, d))), d, a, b, x: { edge: { key: ref, p: e.mid, a, b } } };
  }
  const m = ctx.meta()[ref];
  if (m && m.kind === 'cyl') { const d = canonDir(vnorm(m.d)), o = vsub(m.o, vmul(d, vdot(m.o, d))); return { o, d, a: o, b: vadd(o, d), x: { cyl: { key: ref, o, d } } }; }
  if (ctx.face(ref)) throw new Error(`Its ${what} (${nameRef(ctx, ref)}) is not round: pick a straight edge, an axis or a round face`);
  throw new Error(`Its ${what} (${nameRef(ctx, ref)}) is gone: pick it again`);
}
function refPoint(ctx, f, i, ref, what = 'point') {
  if (Array.isArray(ref)) { const p = ref.map(Number); if (p.length !== 3 || !p.every(Number.isFinite)) throw new Error(`Its ${what} needs three numbers`); return { p, x: { xyz: p } }; }
  if (ref == null || ref === '') throw new Error(`Pick a ${what}`);
  const xyz = String(ref).split(',').map(s => s.trim());
  if (xyz.length === 3 && xyz.every(s => s !== '' && Number.isFinite(+s))) return refPoint(ctx, f, i, xyz.map(Number), what);
  if (ctx.isFeat(ref)) {
    const { d } = ctx.datum(f, i, ref, what), p = d.kind === 'point' ? d.p : d.o;
    return { p, x: { datum: ref } };
  }
  const [key, t] = String(ref).split('@');
  if (key.includes('|')) {
    if (t == null) { const e = ctx.edges().find(x => x.key === key); if (!e) throw new Error(`Its ${what} (${nameRef(ctx, key)}) is gone: pick it again`); return { p: e.mid, x: { edge: { key, p: e.mid }, mid: true } }; }
    const L = refLine(ctx, f, i, key, what), at = +t;
    if (!Number.isFinite(at)) throw new Error(`“${ref}” is not a point: write the edge, @ and a fraction`);
    return { p: vlerp(L.a, L.b, at), x: { edge: L.x.edge, at } };
  }
  const fi = ctx.face(key);
  if (fi) return { p: fi.centroid, x: { face: { key, p: fi.centroid } } };
  throw new Error(`Its ${what} (${nameRef(ctx, key)}) is gone: pick it again`);
}
// the datum a reference feature makes: { geo: { kind, o, u, v, n | o, d | p }, x: what the kernel replays }
function datumOf(ctx, f, i) {
  const P = (r, w) => refPoint(ctx, f, i, r, w), Ln = (r, w) => refLine(ctx, f, i, r, w), Pl = (r, w) => refPlane(ctx, f, i, r, w);
  const mode = f.mode;
  if (f.type === 'dplane') {
    let F, x;
    if (mode === 'offset') { const B = Pl(f.ref), off = +f.offset || 0; F = Object.assign({}, B.F, { o: vadd(B.F.o, vmul(B.F.n, off)) }); x = { mode, ref: B.x, offset: off }; }
    else if (mode === 'angle') {
      const B = Pl(f.ref), E = Ln(f.edge, 'edge or axis to turn about'), ang = +f.angle || 0;
      if (Math.abs(vdot(E.d, B.F.n)) > 1e-6) throw new Error(`The edge must run along the reference plane (parallel to it) for the plane to turn about it`);
      const n = mvec(rotateAbout([0, 0, 0], E.d, ang * D2R), B.F.n);
      F = { o: E.o, u: E.d, v: vcross(n, E.d), n }; x = { mode, ref: B.x, edge: E.x, angle: ang };
    } else if (mode === 'points') {
      const q = [0, 1, 2].map(k => P((f.points || [])[k], `point ${k + 1}`)), [p1, p2, p3] = q.map(r => r.p), u = vsub(p2, p1), nn = vcross(u, vsub(p3, p1));
      if (vlen(u) < 1e-9 || vlen(nn) < 1e-9 * Math.max(1, vlen(u) * vlen(vsub(p3, p1)))) throw new Error('The three points lie on one line: they do not fix a plane');
      const un = vnorm(u), n = vnorm(nn); F = { o: p1, u: un, v: vcross(n, un), n }; x = { mode, points: q.map(r => r.x) };
    } else if (mode === 'normal') {
      const E = Ln(f.edge, 'edge or axis'), q = f.point ? P(f.point) : null, o = q ? q.p : vlerp(E.a, E.b, +f.at || 0), fr = frameNormalTo(E.d);
      F = { o, u: fr.u, v: fr.v, n: E.d }; x = { mode, edge: E.x, point: q ? q.x : null, at: +f.at || 0 };
    } else throw new Error(`unknown datum plane mode ${mode}`);
    if (f.flip) F = { o: F.o, u: F.u, v: vmul(F.v, -1), n: vmul(F.n, -1) };
    return { geo: Object.assign({ kind: 'plane' }, F), x: Object.assign(x, { flip: !!f.flip }) };
  }
  if (f.type === 'daxis') {
    if (mode === 'edge') { const E = Ln(f.edge, 'edge, axis or round face'); return { geo: { kind: 'axis', o: E.o, d: E.d }, x: { mode, edge: E.x } }; }
    if (mode === 'points') {
      const A = P(f.a, 'first point'), B = P(f.b, 'second point'), d = vsub(B.p, A.p);
      if (vlen(d) < 1e-9) throw new Error('Its two points are the same point');
      return { geo: { kind: 'axis', o: A.p, d: vnorm(d) }, x: { mode, a: A.x, b: B.x } };
    }
    if (mode === 'planes') {
      const [r1, r2] = f.planes || [], P1 = Pl(r1, 'first plane'), P2 = Pl(r2, 'second plane'), n1 = P1.F.n, n2 = P2.F.n, d = vcross(n1, n2), d2 = vdot(d, d);
      if (d2 < 1e-12) throw new Error('The two planes are parallel: they do not meet in a line');
      const w1 = vdot(n1, P1.F.o), w2 = vdot(n2, P2.F.o), o = vmul(vadd(vmul(vcross(n2, d), w1), vmul(vcross(d, n1), w2)), 1 / d2);
      return { geo: { kind: 'axis', o, d: canonDir(vnorm(d)) }, x: { mode, planes: [P1.x, P2.x] } };
    }
    if (mode === 'normal') { const B = Pl(f.ref), Q = P(f.point, 'point it goes through'); return { geo: { kind: 'axis', o: Q.p, d: B.F.n }, x: { mode, ref: B.x, point: Q.x } }; }
    throw new Error(`unknown datum line mode ${mode}`);
  }
  if (f.type === 'dpoint') {
    if (mode === 'coords') { const Q = P(f.xyz || [0, 0, 0], 'position'); return { geo: { kind: 'point', p: Q.p }, x: { mode, point: Q.x } }; }
    if (mode === 'ref') { const Q = P(f.ref, 'point'); return { geo: { kind: 'point', p: Q.p }, x: { mode, point: Q.x } }; }
    if (mode === 'intersect') {
      const E = Ln(f.axis, 'line'), B = Pl(f.plane, 'plane'), den = vdot(B.F.n, E.d);
      if (Math.abs(den) < 1e-9) throw new Error('The line runs parallel to the plane: they do not meet');
      const t = (vdot(B.F.n, B.F.o) - vdot(B.F.n, E.o)) / den;
      return { geo: { kind: 'point', p: vadd(E.o, vmul(E.d, t)) }, x: { mode, axis: E.x, plane: B.x } };
    }
    throw new Error(`unknown datum point mode ${mode}`);
  }
  // coordinate system: an origin, a Z direction and an X direction (squared up to Z), turned about Z by angle
  const O = f.origin ? P(f.origin, 'origin') : { p: [0, 0, 0], x: { xyz: [0, 0, 0] } }, Z = Ln(f.z || 'Z', 'Z direction'), X = Ln(f.x || 'X', 'X direction');
  const z = Z.d, xr = vsub(X.d, vmul(z, vdot(X.d, z)));
  if (vlen(xr) < 1e-9) throw new Error('Its X and Z directions are parallel');
  const u = mvec(rotateAbout([0, 0, 0], z, (+f.angle || 0) * D2R), vnorm(xr));
  return { geo: { kind: 'csys', o: O.p, u, v: vcross(z, u), n: z }, x: { origin: O.x, z: Z.x, x: X.x, angle: +f.angle || 0 } };
}
// a datum drawn as dashed lines: a square for a plane, a stretch of line, a small cross, three axes
function datumWires(g, S, c) {
  const W = (pts, construction = true) => ({ pts, construction });
  if (g.kind === 'plane') { const cp = vsub(c, vmul(g.n, vdot(vsub(c, g.o), g.n))), h = S / 2, P = (a, b) => vadd(cp, vadd(vmul(g.u, a * h), vmul(g.v, b * h))); return [W([P(-1, -1), P(1, -1), P(1, 1), P(-1, 1), P(-1, -1)])]; }
  if (g.kind === 'axis') { const cf = vadd(g.o, vmul(g.d, vdot(vsub(c, g.o), g.d))); return [W([vsub(cf, vmul(g.d, S / 2)), vadd(cf, vmul(g.d, S / 2))])]; }
  if (g.kind === 'point') { const s = S / 30; return [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(a => W([vsub(g.p, vmul(a, s)), vadd(g.p, vmul(a, s))], false)); }
  return [g.u, g.v, g.n].map(a => W([g.o, vadd(g.o, vmul(a, S / 4))], false));
}

/* =================== external references: edges projected into a sketch =================== */
// sketch.ext = [{ id, kind, key?, obj?, name?, construction }]:
//   edge   key: an edge of this part, as it is just before the sketch
//   face   key: every edge around a face of this part
//   body   obj (and face): another body of the same part; ghost name: a part shown in context. These two come
//          from opts.ext(ref, frame), which the page answers with { segs: [[p, q], ...] } in this body's
//          coordinates, or null when the source is gone.
// Each source is projected straight onto the sketch plane every rebuild, so it follows its source. The joined
// outlines become polylines in the sketch (ids x<ref>.<k>); closed ones are profiles a pad can use.
const polySegs = (pts, closed) => { const out = []; for (let k = 1; k < pts.length; k++) out.push([pts[k - 1], pts[k]]); if (closed && pts.length > 2) out.push([pts[pts.length - 1], pts[0]]); return out; };
function extLabel(body, x) {
  if (x.kind === 'edge') return `Edge ${label(body, x.key)}`;
  if (x.kind === 'face') return `Face ${label(body, x.key)}`;
  if (x.kind === 'ghost') return `In-context part ${x.name}`;
  return `Body ${x.name || x.obj}${x.face ? ' face ' + label(body, x.face) : ''}`;
}
function simplify2(pts, closed) { // drop points in the middle of straight runs
  if (pts.length < 3) return pts;
  const keep = [], n = pts.length;
  for (let k = 0; k < n; k++) {
    if (!closed && (k === 0 || k === n - 1)) { keep.push(pts[k]); continue; }
    const a = pts[(k + n - 1) % n], b = pts[k], c = pts[(k + 1) % n];
    const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]), L = Math.hypot(b[0] - a[0], b[1] - a[1]) * Math.hypot(c[0] - b[0], c[1] - b[1]);
    if (Math.abs(cr) > 1e-9 * Math.max(L, 1e-12) || (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) < 0) keep.push(b);
  }
  return keep;
}
function externalEnts(f, F, ctx, opts) {
  const out = { ents: [], gone: [], status: [] }, list = f.ext || [];
  if (!list.length) return out;
  const to2 = p => { const d = vsub(p, F.o); return [vdot(d, F.u), vdot(d, F.v), 0]; };
  for (const x of list) {
    let segs = null;
    try {
      if (x.kind === 'edge') { const e = ctx.edges().find(k => k.key === x.key); if (e) segs = polySegs(e.pts, e.closed); }
      else if (x.kind === 'face') { const es = ctx.edges().filter(k => k.a === x.key || k.b === x.key); if (es.length) segs = [].concat(...es.map(e => polySegs(e.pts, e.closed))); }
      else if (opts.ext) { const got = opts.ext(x, F); if (got) segs = got.segs || []; }
    } catch (_) { segs = null; }
    if (!segs) { out.gone.push(`${extLabel(ctx.body, x)} is gone`); out.status.push({ id: x.id, ok: false }); continue; }
    const flat = segs.map(([a, b]) => ({ a: to2(a), b: to2(b) })).filter(s => vlen(vsub(s.a, s.b)) > 1e-7);
    const chains = flat.length ? chainSegs(flat, 1e-4) : [];
    let n = 0;
    for (const c of chains) {
      let pts = c.pts.map(p => [p[0], p[1]]);
      if (c.closed) pts.pop();
      pts = simplify2(pts, c.closed);
      if (pts.length < 2 || (c.closed && pts.length < 3)) continue;
      out.ents.push({ id: `x${x.id}.${n++}`, t: 'poly', layer: 2, construction: !!x.construction, ext: x.id, closed: c.closed, pts: pts.map(([px, py]) => ({ x: px, y: py })) });
    }
    out.status.push({ id: x.id, ok: true, n });
    if (!n) out.gone.push(`${extLabel(ctx.body, x)} has nothing to project here`);
  }
  return out;
}
// the outline a triangle soup (flat [x,y,z, ...]) leaves on the plane of frame F: the edge of the faces lying
// in the plane if any do (a part touching the sketch face), else the section the plane cuts through it
function outlineOnPlane(P, F, band = 1e-3) {
  const h = p => vdot(vsub(p, F.o), F.n), on = [], cut = new Map(), kp = p => p.map(v => Math.round(v * 1e4)).join(',');
  for (let t = 0; t + 8 < P.length; t += 9) {
    const v = [0, 1, 2].map(k => [P[t + 3 * k], P[t + 3 * k + 1], P[t + 3 * k + 2]]), d = v.map(h), s = d.map(x => x > band ? 1 : x < -band ? -1 : 0);
    if (s.every(x => x === 0)) { on.push(v); continue; }
    const pts = [];
    for (let k = 0; k < 3; k++) {
      const j = (k + 1) % 3;
      if (s[k] === 0) pts.push(v[k]);
      if (s[k] * s[j] < 0) pts.push(vlerp(v[k], v[j], d[k] / (d[k] - d[j])));
    }
    if (pts.length === 2 && vlen(vsub(pts[0], pts[1])) > 1e-9) { const a = kp(pts[0]), b = kp(pts[1]); cut.set(a < b ? a + '|' + b : b + '|' + a, pts); }
  }
  if (on.length) {
    const cnt = new Map();
    for (const v of on) for (let k = 0; k < 3; k++) { const a = v[k], b = v[(k + 1) % 3], ka = kp(a), kb = kp(b), key = ka < kb ? ka + '|' + kb : kb + '|' + ka; const c = cnt.get(key); if (c) c.n++; else cnt.set(key, { n: 1, seg: [a, b] }); }
    return [...cnt.values()].filter(c => c.n === 1).map(c => c.seg);
  }
  return [...cut.values()];
}

/* =================== the history: reordering, the rollback bar and what failed =================== */
// the features a feature names directly (sketches, faces, edges, datums, external references)
function directRefs(f) {
  const own = n => n && String(n).split(/[:#+]/)[0];
  const ids = v => typeof v === 'string' && v ? v.split('@')[0].split('|').map(own) : [];
  return new Set([f.sketch, f.path, f.guide, f.sheet, f.main, ...(f.features || []), ...(f.sections || []), ...(f.sheets || []), ...(f.tools || []).map(own),
    f.support && own(f.support.face), f.support && f.support.datum, own(f.face), typeof f.neutral === 'string' && !PLANES[f.neutral] ? own(f.neutral) : null, ...(f.faces || []).map(own),
    ...(f.edges || []).flatMap(ids), ...[f.a, f.b, f.ref, f.edge, f.point, f.axis, f.plane, f.dir, f.origin, f.x, f.z].flatMap(ids), ...(f.points || []).flatMap(ids), ...(f.planes || []).flatMap(ids),
    ...(f.ext || []).filter(x => x.kind === 'edge' || x.kind === 'face').flatMap(x => ids(x.key))].filter(Boolean));
}
// can feature id move to position `to` (its index once moved)? Not past a feature it uses, nor below one using it
function canMove(body, id, to) {
  const F = body.features, i = F.findIndex(f => f.id === id);
  if (i < 0) return { ok: false, reason: 'That feature is gone' };
  to = Math.max(0, Math.min(F.length - 1, Math.round(to)));
  if (to === i) return { ok: true, same: true };
  const f = F[i];
  if (to > i) {
    const deps = new Set(dependents(body, id)), hit = F.slice(i + 1, to + 1).find(g => deps.has(g.id));
    if (hit) return { ok: false, reason: `${f.name} can't go below ${hit.name}: ${hit.name} uses it${directRefs(hit).has(id) ? '' : ' through other features'}, so it must come first` };
  } else {
    const hit = F.slice(to, i).reverse().find(g => dependents(body, g.id).includes(id));
    if (hit) return { ok: false, reason: `${f.name} can't go above ${hit.name}: it uses ${hit.name}${directRefs(f).has(hit.id) ? '' : ' through other features'}, so it must come after it` };
  }
  return { ok: true };
}
// the feature list with id moved to `to`, or an Error with the reason it can't move
function moveFeature(body, id, to) {
  const c = canMove(body, id, to); if (!c.ok) throw new Error(c.reason);
  const F = body.features.slice(), i = F.findIndex(f => f.id === id), [f] = F.splice(i, 1);
  F.splice(Math.max(0, Math.min(F.length, Math.round(to))), 0, f); return F;
}
// the rollback bar: body.rollback names the last feature rebuilt ('^' none, '' or a missing id: all of them)
function rollbackIndex(body) { if (body.rollback === '^') return -1; const i = body.rollback ? body.features.findIndex(f => f.id === body.rollback) : -1; return i < 0 ? body.features.length - 1 : i; }
const insertIndex = body => rollbackIndex(body) + 1;
// every failed or warned feature: { id, name, level: 'error' | 'warn', reason, dependents: [{ id, name, failed }], sketch }
const plainWords = m => /is not a function|Cannot read|of undefined|of null|is not iterable|Maximum call stack/.test(String(m)) ? `Planform could not rebuild it (${m}). Check its inputs, or undo the last change` : String(m);
function problems(body, res, exact = {}) {
  const out = [];
  for (const f of body.features) {
    const R = res.results[f.id]; if (f.suppressed || !R) continue;
    let level = null, reason = '';
    if (!R.ok) { level = 'error'; reason = plainWords(R.error); }
    else if (exact[f.id]) { level = 'error'; reason = `Exact geometry: ${plainWords(exact[f.id])}`; }
    else if (R.warn) { level = 'warn'; reason = plainWords(R.warn); }
    if (!level) continue;
    const deps = dependents(body, f.id).map(id => body.features.find(g => g.id === id)).filter(Boolean)
      .map(g => ({ id: g.id, name: g.name, failed: !!(res.results[g.id] && !res.results[g.id].ok) }));
    const sketch = f.type === 'sketch' ? f.id : f.sketch && body.features.some(g => g.id === f.sketch && g.type === 'sketch') ? f.sketch : null;
    out.push({ id: f.id, name: f.name, type: f.type, level, reason, dependents: deps, sketch });
  }
  return out;
}

function boxSolid(b, tag) {
  const [x0, y0, z0, x1, y1, z1] = b, sq = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  return extrudeTool([{ outer: { pts: sq, src: sq.map(() => 'b'), curves: [] }, holes: [] }], frameOfPlane('XY'), z0, z1, tag, [tag, tag], new Map()).polys;
}
const STD = () => { const S = typeof module === 'object' && module.exports ? require('./planform-standards.js') : globalThis.PlanformStandards; if (!S || !S.threadSpec) throw new Error('planform-standards.js is not loaded'); return S; };

// a feature and everything after it that depends on it (directly or through other features)
function dependents(body, id) {
  const out = new Set([id]), R = new Map(body.features.map(f => [f.id, directRefs(f)]));
  for (let grew = true; grew;) { grew = false; for (const f of body.features) if (!out.has(f.id) && [...R.get(f.id)].some(r => out.has(r))) { out.add(f.id); grew = true; } }
  out.delete(id); return [...out];
}

return { FEATURES, newFeature, emptySketch, rebuild, findEdges, faceInfo, profilesOf, solveSketch, frameOfPlane, frameOfFace, label, dependents, isConstruction, offsetPolys, faceProfiles,
  directRefs, canMove, moveFeature, rollbackIndex, insertIndex, problems, outlineOnPlane, extLabel, canonDir };
});
