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
  const NB = typeof module === 'object' && module.exports ? require('./planform-nurbs.js') : root.PlanformNurbs;
  const m = factory(SK, NB);
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformBody = m;
})(typeof self !== 'undefined' ? self : this, function (SK, NB) {
'use strict';

const TAU = Math.PI * 2, D2R = Math.PI / 180;
const clone = o => JSON.parse(JSON.stringify(o));

/* =================== feature kinds =================== */
const FEATURES = {
  sketch:     { label: 'Sketch',      defaults: { support: { plane: 'XY' }, offset: 0, sk: null } },
  sketch3d:   { label: 'Sketch3D',    defaults: { sk3: null } }, // Track Q: a sketch in space (planform-sketch3d.js)
  pad:        { label: 'Pad',         defaults: { sketch: '', extent: 'length', length: 10, length2: 10, reversed: false, midplane: false, offset: 0, taper: 0, upto: '', uptoOffset: 0, thin: 0, thinSide: 'out' }, adds: true },
  pocket:     { label: 'Pocket',      defaults: { sketch: '', extent: 'length', length: 5, length2: 5, through: false, reversed: false, offset: 0, taper: 0, upto: '', uptoOffset: 0, thin: 0, thinSide: 'out' }, cuts: true },
  revolution: { label: 'Revolution',  defaults: { sketch: '', axis: 'V', angle: 360, reversed: false, thin: 0, thinSide: 'out' }, adds: true },
  groove:     { label: 'Groove',      defaults: { sketch: '', axis: 'V', angle: 360, reversed: false, thin: 0, thinSide: 'out' }, cuts: true },
  fillet:     { label: 'Fillet',      defaults: { edges: [], r: 1 } },
  chamfer:    { label: 'Chamfer',     defaults: { edges: [], d: 1 } },
  // fillets of round 0.7.0, track O (planform-fillet.js)
  vfillet:    { label: 'VariableFillet', defaults: { edges: [], r0: 2, r1: 6, stations: '', smooth: false, setback: 0 } },
  facefillet: { label: 'FaceFillet',  defaults: { faces: [], faces2: [], r: 3, mode: 'ball', w: 6, hold: '' } },
  fullround:  { label: 'FullRound',   defaults: { side1: '', center: '', side2: '' } },
  linear:     { label: 'LinearPattern', defaults: { features: [], dir: 'X', length: 20, count: 3 } },
  polar:      { label: 'PolarPattern',  defaults: { features: [], axis: 'Z', origin: [0, 0, 0], angle: 360, count: 4 } },
  mirror:     { label: 'Mirrored',    defaults: { features: [], plane: 'YZ', origin: [0, 0, 0] } },
  curvepattern: { label: 'CurvePattern', defaults: { features: [], path: '', count: 4, spacing: 0, align: 'tangent' } },
  sketchpattern: { label: 'SketchPattern', defaults: { features: [], sketch: '', ref: 0 } },
  tablepattern: { label: 'TablePattern', defaults: { features: [], rows: [[20, 0, 0], [0, 20, 0]] } },
  fillpattern: { label: 'FillPattern', defaults: { features: [], face: '', spacing: 10, layout: 'square', angle: 0, margin: 1 } },
  movebody:   { label: 'MoveBody',    defaults: { bodies: [], move: [0, 0, 0], axis: 'Z', angle: 0, origin: [0, 0, 0], copy: false } },
  scalebody:  { label: 'ScaleBody',   defaults: { bodies: [], factor: 2, uniform: true, factors: [1, 1, 1], about: 'origin', origin: [0, 0, 0] } },
  dome:       { label: 'Dome',        defaults: { face: '', height: 5 } },
  sweep:      { label: 'Sweep',       defaults: { sketch: '', path: '', guide: '', twist: 0, cut: false, newBody: false }, adds: true },
  loft:       { label: 'Loft',        defaults: { sections: [], guide: '', ruled: false, cut: false, newBody: false }, adds: true },
  rib:        { label: 'Rib',         defaults: { sketch: '', t: 3, flip: false }, adds: true },
  helix:      { label: 'Helix',       defaults: { plane: 'XY', origin: [0, 0, 0], r: 10, r2: 0, pitch: 5, turns: 4, ccw: true, start: 0 } },
  eqcurve:    { label: 'EquationCurve', defaults: { x: '20*cos(t)', y: '20*sin(t)', z: '10*t/(2*pi)', t0: '0', t1: '4*pi', n: 128 } },
  projcurve:  { label: 'ProjectedCurve', defaults: { sketch: '', face: '' } },
  compcurve:  { label: 'CompositeCurve', defaults: { curves: [] } },
  shell:      { label: 'Shell',       defaults: { faces: [], t: 2, outward: false } },
  draft:      { label: 'Draft',       defaults: { faces: [], neutral: 'XY', offset: 0, angle: 3, reversed: false } },
  hole:       { label: 'Hole',        defaults: { sketch: '', kind: 'cbore', size: 'M10', fit: 'medium', standard: 'ISO', d: 0, cbore: 0, cbDepth: 0, csink: 0, depth: 20, through: true, tip: true, threadDepth: 0, pipe: '1/4', pipeKind: 'G', modelled: false, reversed: false, points: [] }, cuts: true },
  thread:     { label: 'Thread',      defaults: { face: '', size: 'M10', standard: 'ISO', mode: 'cosmetic', length: 0, reversed: false }, cuts: true },
  combine:    { label: 'Combine',     defaults: { mode: 'add', main: '', tools: [] } },
  split:      { label: 'Split',       defaults: { plane: 'XY', offset: 0, keep: 'both' } },
  ruled:      { label: 'RuledSurface', defaults: { a: '', b: '' } },
  boundary:   { label: 'BoundarySurface', defaults: { sections: [], start: { kind: 'none', face: '', w: 1 }, end: { kind: 'none', face: '', w: 1 } } },
  fill:       { label: 'FillSurface', defaults: { sketch: '', edges: [], conds: {}, points: [], solid: false } },
  freeform:   { label: 'Freeform',    defaults: { base: 'XY', offset: 0, sheet: '', net: null, w: 100, h: 60, nu: 6, nv: 6, deg: 3, sym: 'none', smooth: 0, moves: {}, active: '' } },
  offsetsurf: { label: 'OffsetSurface', defaults: { sheet: '', d: 2 } },
  knit:       { label: 'Knit',        defaults: { sheets: [], solid: true } },
  trim:       { label: 'Trim',        defaults: { sheet: '', plane: 'XY', offset: 0, flip: false } },
  untrim:     { label: 'Untrim',      defaults: { sheet: '' } },
  thicken:    { label: 'Thicken',     defaults: { sheet: '', t: 2, both: false, reversed: false, newBody: false } },
  moveface:   { label: 'MoveFace',    defaults: { faces: [], d: 2 } },
  offsetface: { label: 'OffsetFace',  defaults: { faces: [], d: 1 } },
  deleteface: { label: 'DeleteFace',  defaults: { faces: [] } },
  import:     { label: 'Imported',    defaults: { step: '', mesh: null, file: '' } },
  // shape tools (planform-shape.js): faceted marks the ones that come out as a sewn triangle solid in EXACT
  splitline:  { label: 'SplitLine',   defaults: { mode: 'plane', sketch: '', plane: 'XY', offset: 0, dir: 'Z', faces: [] } },
  wrap:       { label: 'Wrap',        defaults: { sketch: '', face: '', mode: 'emboss', h: 1, flip: false } },
  indent:     { label: 'Indent',      defaults: { main: '', tools: [], t: 2, c: 0 }, faceted: 'clearance' },
  flex:       { label: 'Flex',        defaults: { mode: 'bend', main: '', axis: 'Z', dir: 'X', origin: [0, 0, 0], t0: 0, t1: 100, angle: 90, ratio: 0.5, d: 10 }, faceted: true },
  deform:     { label: 'Deform',      defaults: { mode: 'point', main: '', point: '', dir: 'normal', d: 5, r: 20, a: '', b: '' }, faceted: true },
  // ---- Track R: scan to solid (planform-scan.js) ----
  scansolid:  { label: 'ScanSolid',   defaults: { mesh: null, faces: null, file: '' } },
  // ---- end Track R ----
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
  if (type === 'sketch3d' && !f.sk3) f.sk3 = S3().emptySketch3d(); // Track Q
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
/* ---- Planform 2D drafting: sketch ellipses { c, rx, ry, rot, a0?, a1? } (a0, a1 parametric) and polylines whose
   bulge[i] = tan(sweep / 4) makes side i an arc (positive counter-clockwise). As 2D curves: { t: 'ellipse', c, rx, ry,
   rot, a0, sw } and arcs { t: 'arc', c, r, a0, sw } with sw > 0. ---- */
const bulged = e => Array.isArray(e.bulge) && e.bulge.some(b => Math.abs(b) > 1e-12);
function ellOf(e) {
  const arc = e.a0 != null && e.a1 != null && Math.abs((((e.a1 - e.a0) % TAU) + TAU) % TAU) > 1e-9;
  let sw = arc ? (((e.a1 - e.a0) % TAU) + TAU) % TAU : TAU; if (sw < 1e-9) sw = TAU;
  return { t: 'ellipse', c: [e.c.x, e.c.y], rx: e.rx, ry: e.ry, rot: e.rot || 0, a0: arc ? e.a0 : 0, sw };
}
const ellAt = (k, t) => { const cs = Math.cos(k.rot), sn = Math.sin(k.rot), x = k.rx * Math.cos(t), y = k.ry * Math.sin(t); return [k.c[0] + x * cs - y * sn, k.c[1] + x * sn + y * cs]; };
// the arc from p to q with bulge b: centre, radius, start angle and positive sweep (from p, or from q when clockwise)
function bulgeArc2(p, q, b) {
  const dx = q[0] - p[0], dy = q[1] - p[1], d = Math.hypot(dx, dy); if (d < 1e-12) return null;
  const off = d * (1 - b * b) / (4 * b), c = [(p[0] + q[0]) / 2 - dy / d * off, (p[1] + q[1]) / 2 + dx / d * off], r = Math.hypot(p[0] - c[0], p[1] - c[1]);
  const sw = 4 * Math.atan(b), from = sw > 0 ? p : q;
  return { t: 'arc', c, r, a0: Math.atan2(from[1] - c[1], from[0] - c[0]), sw: Math.abs(sw), ccw: sw > 0 };
}
function bulgeRing(e, seg) {
  const P0 = e.pts.map(p => [p.x, p.y]), n = P0.length, sides = e.closed ? n : n - 1, pts = [P0[0]], src = [], curves = [];
  for (let i = 0; i < sides; i++) {
    const p = P0[i], q = P0[(i + 1) % n], b = (e.bulge && e.bulge[i]) || 0, k = Math.abs(b) > 1e-12 ? bulgeArc2(p, q, b) : null;
    if (!k) { curves.push({ t: 'line', a: p, b: q }); pts.push(q); src.push(`${e.id}.${i}`); continue; }
    curves.push({ t: 'arc', c: k.c, r: k.r, a0: k.a0, sw: k.sw });
    const m = Math.max(2, Math.ceil(k.sw / (TAU / seg))), s0 = Math.atan2(p[1] - k.c[1], p[0] - k.c[0]), dir = k.ccw ? 1 : -1;
    for (let j = 1; j < m; j++) { const a = s0 + dir * k.sw * j / m; pts.push([k.c[0] + k.r * Math.cos(a), k.c[1] + k.r * Math.sin(a)]); src.push(`${e.id}.${i}`); }
    pts.push(q); src.push(`${e.id}.${i}`);
  }
  if (e.closed) pts.pop();
  return { pts, src, curves };
}
/* ---- end Planform 2D drafting ---- */
// a sketch spline as points, closer together where it turns: each knot span by how far its control points turn
function splineSample(e, seg) {
  const p = SK.splineDeg(e), U = SK.splineKnots(e), n = e.ctrl.length, out = [SK.splinePoint(e, U[p])];
  for (let k = p; k < n; k++) {
    if (U[k + 1] - U[k] < 1e-12) continue; let turn = 0, last = null;
    for (let i = k - p; i < k; i++) { const v = [e.ctrl[i + 1].x - e.ctrl[i].x, e.ctrl[i + 1].y - e.ctrl[i].y]; if (Math.hypot(...v) < 1e-12) continue; if (last) turn += Math.abs(Math.atan2(last[0] * v[1] - last[1] * v[0], last[0] * v[0] + last[1] * v[1])); last = v; }
    const m = p < 2 ? 1 : Math.max(2, Math.ceil(turn / (TAU / seg))); for (let i = 1; i <= m; i++) out.push(SK.splinePoint(e, U[k] + (U[k + 1] - U[k]) * i / m));
  }
  return out.map(q => [q.x, q.y]);
}
// and as an exact curve: its own control points and knots, or the points when it does not reach its end points
const splineCurve = (e, pts) => SK.isClamped(e) ? { t: 'bspline', ctrl: e.ctrl.map(c => [c.x, c.y]), deg: SK.splineDeg(e), knots: SK.splineKnots(e).slice() } : { t: 'spline', pts };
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
    } else if (e.t === 'spline' && SK && e.ctrl && e.ctrl.length >= 2) {
      const pts = splineSample(e, seg); if (pts.length >= 2) open.push({ pts, src: pts.slice(1).map(() => String(e.id)), curves: [splineCurve(e, pts)] });
    } else if (e.t === 'ellipse' && e.rx > 0 && e.ry > 0) { // Planform 2D drafting: ellipses and elliptical arcs
      const k = ellOf(e), n = Math.max(2, Math.ceil(k.sw / (TAU / Math.max(8, seg)))), full = k.sw >= TAU - 1e-9;
      const pts = Array.from({ length: full ? n : n + 1 }, (_, i) => ellAt(k, k.a0 + k.sw * i / n)), piece = { pts, src: pts.map(() => String(e.id)), curves: [k] };
      if (full) loops.push(piece); else open.push(Object.assign(piece, { src: piece.src.slice(1) }));
    } else if (e.t === 'poly' && e.pts && e.pts.length >= 2 && bulged(e)) { // Planform 2D drafting: arc segments (bulges)
      const { pts, src, curves } = bulgeRing(e, seg), piece = { pts, src, curves };
      if (e.closed) loops.push(piece); else open.push(piece);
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
    else if (e.t === 'poly' && e.pts && bulged(e)) { const r = bulgeRing(e, seg); pts = r.pts.concat(e.closed ? [r.pts[0]] : []); } // Planform 2D drafting
    else if (e.t === 'spline' && SK && e.ctrl && e.ctrl.length >= 2) pts = splineSample(e, seg);
    else if (e.t === 'ellipse' && e.rx > 0 && e.ry > 0) { const k = ellOf(e), n = Math.max(8, Math.ceil(k.sw / (TAU / seg))); pts = Array.from({ length: n + 1 }, (_, i) => ellAt(k, k.a0 + k.sw * i / n)); } // Planform 2D drafting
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
    } else if (c.t === 'spline') out.push({ t: 'spline', pts: c.pts.map(p => at3(F, p[0], p[1], z)) });
    else if (c.t === 'bspline') { // one that closes on itself goes to the kernel in two halves
      const A = c.ctrl[0], B = c.ctrl[c.ctrl.length - 1], e = { t: 'spline', ctrl: c.ctrl.map(p => ({ x: p[0], y: p[1] })), deg: c.deg, knots: c.knots }, K = c.knots;
      const cut = Math.hypot(A[0] - B[0], A[1] - B[1]) < 1e-9 ? SK.splitSpline(e, K.filter(u => u > K[0] && u < K[K.length - 1]).reduce((m, u) => Math.abs(u - (K[0] + K[K.length - 1]) / 2) < Math.abs(m - (K[0] + K[K.length - 1]) / 2) ? u : m, K[0] + (K[K.length - 1] - K[0]) * 0.37)) : [e];
      for (const x of cut) out.push({ t: 'bspline', ctrl: x.ctrl.map(p => at3(F, p.x, p.y, z)), deg: x.deg, knots: x.knots });
    } else if (c.t === 'ellipse') { // Planform 2D drafting: a full ellipse, or arcs of one each under 90° of its parameter
      const C = at3(F, c.c[0], c.c[1], z), big = c.rx >= c.ry, ang = c.rot + (big ? 0 : Math.PI / 2), r1 = Math.max(c.rx, c.ry), r2 = Math.min(c.rx, c.ry);
      const x = [0, 1, 2].map(i => F.u[i] * Math.cos(ang) + F.v[i] * Math.sin(ang));
      if (c.sw >= TAU - 1e-9) out.push({ t: 'ellipse', c: C, r1, r2, n: F.n.slice(), x, a0: 0, a1: TAU });
      else {
        const m = Math.max(1, Math.ceil(c.sw / (Math.PI / 2) - 1e-9)), P = t => { const q = ellAt(c, t); return at3(F, q[0], q[1], z); }, major = [0, 1, 2].map(i => C[i] + x[i] * r1);
        for (let k = 0; k < m; k++) out.push({ t: 'earc', a: P(c.a0 + c.sw * k / m), c: C, major, b: P(c.a0 + c.sw * (k + 1) / m) });
      }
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
// ---- tapered extrude (draft while extruding) ----
// A ring's exact curves moved by d toward the material: an outer ring shrinks, a hole grows. Neighbouring curves
// are joined again where their offsets meet, so a sharp corner stays sharp and a tangent joint stays tangent.
function offsetRingCurves(ring, d, isHole) {
  const cs = ring.curves || []; if (!cs.length) throw new Error('A taper needs the exact outline of the sketch');
  if (Math.abs(d) < 1e-12) return cs.map(c => Object.assign({}, c));
  const xs = ring.pts.map(p => p[0]), ys = ring.pts.map(p => p[1]);
  const eps = 1e-5 * (Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) || 1);
  const mat = p => isHole ? !insideRing(p, ring.pts) : insideRing(p, ring.pts);
  const ends = c => c.t === 'line' ? [c.a, c.b] : c.t === 'arc' ? [[c.c[0] + c.r * Math.cos(c.a0), c.c[1] + c.r * Math.sin(c.a0)], [c.c[0] + c.r * Math.cos(c.a0 + c.sw), c.c[1] + c.r * Math.sin(c.a0 + c.sw)]] : null;
  const out = cs.map(c => {
    if (c.t === 'line') {
      const L = Math.hypot(c.b[0] - c.a[0], c.b[1] - c.a[1]) || 1, m = [(c.a[0] + c.b[0]) / 2, (c.a[1] + c.b[1]) / 2];
      let n = [-(c.b[1] - c.a[1]) / L, (c.b[0] - c.a[0]) / L]; if (!mat([m[0] + eps * n[0], m[1] + eps * n[1]])) n = [-n[0], -n[1]];
      return { t: 'line', a: [c.a[0] + d * n[0], c.a[1] + d * n[1]], b: [c.b[0] + d * n[0], c.b[1] + d * n[1]] };
    }
    if (c.t === 'arc' || c.t === 'circle') {
      const am = c.t === 'arc' ? c.a0 + c.sw / 2 : 0, pm = [c.c[0] + c.r * Math.cos(am), c.c[1] + c.r * Math.sin(am)];
      const inward = mat([pm[0] - eps * Math.cos(am), pm[1] - eps * Math.sin(am)]), r = inward ? c.r - d : c.r + d;
      if (!(r > 1e-9)) throw new Error('The taper closes up a curved edge before the end: make it smaller or shorter');
      return Object.assign({}, c, { r });
    }
    throw new Error('A taper works on lines, arcs and circles only');
  });
  return out.length < 2 ? out : joinOffsets(cs, out, true, d, 'The taper');
}
// offset curves `out` of curves `cs` (in chain order) joined again where neighbours meet, so a sharp corner stays
// sharp and a tangent joint stays tangent. cyclic: the last curve joins the first.
function joinOffsets(cs, out, cyclic, d, what = 'The offset') {
  const ends = c => c.t === 'line' ? [c.a, c.b] : c.t === 'arc' ? [[c.c[0] + c.r * Math.cos(c.a0), c.c[1] + c.r * Math.sin(c.a0)], [c.c[0] + c.r * Math.cos(c.a0 + c.sw), c.c[1] + c.r * Math.sin(c.a0 + c.sw)]] : null;
  const near = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const setEnd = (c, k, X) => {
    if (c.t === 'line') { if (k) c.b = X; else c.a = X; return; }
    const ang = Math.atan2(X[1] - c.c[1], X[0] - c.c[0]), a1 = c.a0 + c.sw;
    if (k) c.sw = ((ang - c.a0) % TAU + TAU) % TAU; else { c.a0 = ang; c.sw = ((a1 - ang) % TAU + TAU) % TAU; }
    if (c.sw < 1e-9) throw new Error(what + ' shrinks an arc of the outline away: make it smaller');
  };
  const meet = (A, B, ref) => { // where offset curves A and B cross, nearest ref
    const cands = [];
    if (A.t === 'line' && B.t === 'line') {
      const u = [A.b[0] - A.a[0], A.b[1] - A.a[1]], v = [B.b[0] - B.a[0], B.b[1] - B.a[1]], cr = u[0] * v[1] - u[1] * v[0];
      if (Math.abs(cr) < 1e-12 * (Math.hypot(...u) * Math.hypot(...v) || 1)) return null;
      const t = ((B.a[0] - A.a[0]) * v[1] - (B.a[1] - A.a[1]) * v[0]) / cr; cands.push([A.a[0] + t * u[0], A.a[1] + t * u[1]]);
    } else if (A.t === 'line' || B.t === 'line') {
      const Ln = A.t === 'line' ? A : B, C = A.t === 'line' ? B : A, u = [Ln.b[0] - Ln.a[0], Ln.b[1] - Ln.a[1]], w = [Ln.a[0] - C.c[0], Ln.a[1] - C.c[1]];
      const a = u[0] * u[0] + u[1] * u[1], b = 2 * (u[0] * w[0] + u[1] * w[1]), cc = w[0] * w[0] + w[1] * w[1] - C.r * C.r, D = b * b - 4 * a * cc;
      if (D < -1e-9 * a * C.r * C.r) return null;
      for (const s of [-1, 1]) { const t = (-b + s * Math.sqrt(Math.max(0, D))) / (2 * a); cands.push([Ln.a[0] + t * u[0], Ln.a[1] + t * u[1]]); }
    } else {
      const dx = B.c[0] - A.c[0], dy = B.c[1] - A.c[1], D = Math.hypot(dx, dy); if (D < 1e-12) return null;
      const a = (A.r * A.r - B.r * B.r + D * D) / (2 * D), h2 = A.r * A.r - a * a; if (h2 < -1e-9 * A.r * A.r) return null;
      const h = Math.sqrt(Math.max(0, h2)), m = [A.c[0] + a * dx / D, A.c[1] + a * dy / D];
      cands.push([m[0] - h * dy / D, m[1] + h * dx / D], [m[0] + h * dy / D, m[1] - h * dx / D]);
    }
    return cands.sort((p, q) => near(p, ref) - near(q, ref))[0];
  };
  for (let k = 0; k < (cyclic ? cs.length : cs.length - 1); k++) {
    const j = (k + 1) % cs.length, eA = ends(cs[k]), eB = ends(cs[j]); if (!eA || !eB) continue;
    let best = null; for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) { const dd = near(eA[a], eB[b]); if (!best || dd < best.dd) best = { a, b, dd }; }
    const oA = ends(out[k])[best.a], oB = ends(out[j])[best.b], ref = [(oA[0] + oB[0]) / 2, (oA[1] + oB[1]) / 2];
    const X = near(oA, oB) < 1e-9 * (1 + Math.abs(d)) ? ref : meet(out[k], out[j], ref);
    if (!X) throw new Error(what + ' pulls two edges of the outline apart: make it smaller');
    setEnd(out[k], best.a, X); setEnd(out[j], best.b, X);
  }
  // a straight side that flipped round: the outline crossed itself
  cs.forEach((c, k) => { if (c.t === 'line' && (out[k].b[0] - out[k].a[0]) * (c.b[0] - c.a[0]) + (out[k].b[1] - out[k].a[1]) * (c.b[1] - c.a[1]) <= 1e-12) throw new Error(what + ' closes up the outline: make it smaller'); });
  return out;
}
// a ring's curves sampled in chain order: pts (no repeats) and, per side, the index of its curve. flips fixes
// which way each curve is walked; pass the base ring's flips to sample an offset ring the same way.
function sampleRingCurves(cs, seg, flips, given) {
  const pts = [], cur = [], fl = flips || [];
  const counts = given || cs.map(c => c.t === 'line' ? 1 : c.t === 'circle' ? Math.max(8, seg) : Math.max(2, Math.ceil(c.sw / (TAU / seg))));
  cs.forEach((c, k) => {
    const n = counts[k]; let s;
    if (c.t === 'line') s = [c.a, c.b];
    else if (c.t === 'circle') s = Array.from({ length: n + 1 }, (_, i) => [c.c[0] + c.r * Math.cos(TAU * i / n), c.c[1] + c.r * Math.sin(TAU * i / n)]);
    else s = Array.from({ length: n + 1 }, (_, i) => [c.c[0] + c.r * Math.cos(c.a0 + c.sw * i / n), c.c[1] + c.r * Math.sin(c.a0 + c.sw * i / n)]);
    if (!flips) { const last = pts[pts.length - 1]; let f = false; if (last) f = Math.hypot(s[s.length - 1][0] - last[0], s[s.length - 1][1] - last[1]) < Math.hypot(s[0][0] - last[0], s[0][1] - last[1]); else if (cs.length > 1) { const nx = cs[1], e = nx.t === 'line' ? [nx.a, nx.b] : nx.t === 'arc' ? [[nx.c[0] + nx.r * Math.cos(nx.a0), nx.c[1] + nx.r * Math.sin(nx.a0)], [nx.c[0] + nx.r * Math.cos(nx.a0 + nx.sw), nx.c[1] + nx.r * Math.sin(nx.a0 + nx.sw)]] : [s[0]]; const dq = p => Math.min(...e.map(q => Math.hypot(p[0] - q[0], p[1] - q[1]))); f = dq(s[0]) < dq(s[s.length - 1]); } fl.push(f); }
    if (fl[k]) s = s.slice().reverse();
    pts.push(...s.slice(0, -1)); for (let i = 0; i < s.length - 1; i++) cur.push(k);
  });
  return { pts, cur, flips: fl, counts };
}
// the sketch element under each curve of a ring or chain (the side of its pts nearest the curve's middle)
function curveSrc(ring) {
  const n = ring.pts.length, sides = ring.src.length;
  return ring.curves.map(c => {
    const m = c.t === 'line' ? [(c.a[0] + c.b[0]) / 2, (c.a[1] + c.b[1]) / 2] : c.t === 'circle' ? [c.c[0] + c.r, c.c[1]] : [c.c[0] + c.r * Math.cos(c.a0 + c.sw / 2), c.c[1] + c.r * Math.sin(c.a0 + c.sw / 2)];
    let bi = 0, bd = Infinity;
    for (let i = 0; i < sides; i++) { const a = ring.pts[i], b = ring.pts[(i + 1) % n], dd = Math.hypot((a[0] + b[0]) / 2 - m[0], (a[1] + b[1]) / 2 - m[1]); if (dd < bd) { bd = dd; bi = i; } }
    return ring.src[bi];
  });
}
// thin feature: each closed loop and open outline of a sketch made into a wall of thickness t, as profiles for
// extrudeTool, taperTool or revolveTool. side 'out' (the default): the wall grows away from a loop's inside, or
// to the left of an open outline as drawn; 'in' the other way; 'mid' half each way.
// The face on the drawn outline keeps the element's name; the face across the wall gets '.t' after it.
function thinProfiles(s, t, side, seg, skip) {
  if (!(t > 0)) throw new Error('The wall thickness must be more than 0');
  const [d0, d1] = side === 'in' ? [-t, 0] : side === 'mid' ? [-t / 2, t / 2] : [0, t];
  const copy = cs => cs.map(c => Object.assign({}, c));
  const ring = (cs, names) => {
    const smp = sampleRingCurves(cs, seg); let pts = smp.pts, cur = smp.cur;
    if (area2(pts) < 0) { pts = pts.slice().reverse(); cur = cur.slice().reverse(); cur.push(cur.shift()); }
    return { pts, src: cur.map(k => names[k]), curves: cs };
  };
  const flip = r => { const src = r.src.slice().reverse(); src.push(src.shift()); return { pts: r.pts.slice().reverse(), src, curves: r.curves }; };
  const profiles = [];
  for (const L of s.loops || []) {
    if (L.curves.some(c => !['line', 'arc', 'circle'].includes(c.t))) throw new Error('A thin feature works on lines, arcs and circles only');
    const nm = curveSrc(L), o = d1 ? offsetRingCurves(L, -d1, false) : copy(L.curves), i = d0 ? offsetRingCurves(L, -d0, false) : copy(L.curves);
    profiles.push({ thinWall: true, outer: ring(o, d0 ? nm : nm.map(n => n + '.t')), holes: [flip(ring(i, d0 ? nm.map(n => n + '.t') : nm))] });
  }
  for (const ch of s.chains || []) {
    if (skip && ch.src.some(x => skip(x))) continue;
    const cs = ch.curves; if (!cs.length) continue;
    if (cs.some(c => !['line', 'arc'].includes(c.t))) throw new Error('A thin feature works on lines, arcs and circles only');
    const fl = sampleRingCurves(cs, seg).flips, nm = curveSrc(ch);
    const shift = d => d ? joinOffsets(cs, cs.map((c, k) => {
      if (c.t === 'line') { const [A, Bp] = fl[k] ? [c.b, c.a] : [c.a, c.b], L = Math.hypot(Bp[0] - A[0], Bp[1] - A[1]) || 1, n = [-(Bp[1] - A[1]) / L, (Bp[0] - A[0]) / L]; return { t: 'line', a: [c.a[0] + d * n[0], c.a[1] + d * n[1]], b: [c.b[0] + d * n[0], c.b[1] + d * n[1]] }; }
      const r = fl[k] ? c.r + d : c.r - d; if (!(r > 1e-9)) throw new Error('The wall is thicker than an arc of the outline is round: make it thinner or put it on the other side');
      return Object.assign({}, c, { r });
    }), false, d, 'The wall') : copy(cs);
    const A = shift(d1), Bc = shift(d0), m = cs.length - 1;
    const endOf = (c, k) => c.t === 'line' ? (k ? c.b : c.a) : [c.c[0] + c.r * Math.cos(c.a0 + (k ? c.sw : 0)), c.c[1] + c.r * Math.sin(c.a0 + (k ? c.sw : 0))];
    const sA = endOf(A[0], fl[0] ? 1 : 0), sB = endOf(Bc[0], fl[0] ? 1 : 0), eA = endOf(A[m], fl[m] ? 0 : 1), eB = endOf(Bc[m], fl[m] ? 0 : 1);
    const curves = A.concat([{ t: 'line', a: eA, b: eB }], Bc.slice().reverse(), [{ t: 'line', a: sB, b: sA }]);
    const names = nm.map(n => d0 ? n : n + '.t').concat([nm[m] + '.e'], nm.map(n => d0 ? n + '.t' : n).reverse(), [nm[0] + '.s']);
    profiles.push({ outer: ring(curves, names), holes: [] });
  }
  if (!profiles.length) throw new Error(`${s.name || 'The sketch'} has nothing to thicken`);
  return profiles;
}
// a profile extruded between heights zs (ascending) of frame F, every ring moved toward the material by
// offAt(z): a tapered pad or pocket. The kernel builds it as ruled sections through the exact offset curves.
function taperTool(profiles, F, zs, offAt, fid, capNames, seg) {
  const polys = [], meta = {}, plan = [];
  if (profiles.some(pr => [pr.outer, ...pr.holes].some(r => r.curves.some(c => !['line', 'arc', 'circle'].includes(c.t))))) throw new Error('A taper works on lines, arcs and circles only');
  const P = (p, z) => at3(F, p[0], p[1], z);
  const sections = zs.map(() => []);
  for (const pr of profiles) {
    const rings = [pr.outer, ...pr.holes].map((ring, ri) => {
      const base = sampleRingCurves(ring.curves, seg), mid = c => c.t === 'line' ? [(c.a[0] + c.b[0]) / 2, (c.a[1] + c.b[1]) / 2] : c.t === 'circle' ? [c.c[0] + c.r, c.c[1]] : [c.c[0] + c.r * Math.cos(c.a0 + c.sw / 2), c.c[1] + c.r * Math.sin(c.a0 + c.sw / 2)];
      const n = ring.pts.length, src = ring.curves.map(c => { const m = mid(c); let bi = 0, bd = Infinity; for (let i = 0; i < n; i++) { const a = ring.pts[i], b = ring.pts[(i + 1) % n], dd = Math.hypot((a[0] + b[0]) / 2 - m[0], (a[1] + b[1]) / 2 - m[1]); if (dd < bd) { bd = dd; bi = i; } } return ring.src[bi]; });
      // a thin wall leans as one: its inner face moves the same way as its outer face, so it keeps its thickness
      const levels = zs.map(z => { const cs = offsetRingCurves(ring, pr.thinWall && ri > 0 ? -offAt(z) : offAt(z), ri > 0); return { cs, pts: sampleRingCurves(cs, seg, base.flips, base.counts).pts }; });
      const ccw = area2(base.pts) > 0, want = ri === 0;
      if (ccw !== want) { for (const L of levels) L.pts.reverse(); base.cur.reverse(); base.cur.push(base.cur.shift()); }
      return { levels, cur: base.cur, src };
    });
    for (let k = 0; k < zs.length; k++) for (const r of rings.slice(1)) if (r.levels[k].pts.some(q => !insideRing(q, rings[0].levels[k].pts))) throw new Error('The taper closes up a wall of the outline before the end: make it smaller or shorter');
    zs.forEach((z, k) => sections[k].push({ outer: curves3(F, { curves: rings[0].levels[k].cs }, z), holes: rings.slice(1).map(r => curves3(F, { curves: r.levels[k].cs }, z)) }));
    for (const r of rings) {
      const m = r.cur.length;
      for (let k = 0; k + 1 < zs.length; k++) {
        const A = r.levels[k].pts, B = r.levels[k + 1].pts;
        for (let i = 0; i < m; i++) {
          const j = (i + 1) % m, q = mkPoly([P(A[i], zs[k]), P(A[j], zs[k]), P(B[j], zs[k + 1]), P(B[i], zs[k + 1])], `${fid}:side:${r.src[r.cur[i]]}`);
          if (q) polys.push(q);
        }
      }
    }
    const last = zs.length - 1;
    for (const [a, b, c] of capTris(rings[0].levels[0].pts, rings.slice(1).map(r => r.levels[0].pts))) { const q = mkPoly([P(a, zs[0]), P(c, zs[0]), P(b, zs[0])], capNames[0]); if (q) polys.push(q); }
    for (const [a, b, c] of capTris(rings[0].levels[last].pts, rings.slice(1).map(r => r.levels[last].pts))) { const q = mkPoly([P(a, zs[last]), P(b, zs[last]), P(c, zs[last])], capNames[1]); if (q) polys.push(q); }
  }
  plan.push({ kind: 'sections', sections, ruled: true });
  return { polys, meta, plan };
}
// a wire's exact curves (lines, arcs by three points, circles) laid end to end from its first point, each as
// { len, at(s) -> { p, t } } by length along it. null when the wire has no exact curves.
function exactPieces(w) {
  const cs = w.exact; if (!cs || !cs.length) return null;
  let cur = w.pts[0]; const out = [];
  for (const c of cs) {
    if (c.t === 'line') {
      const [a, b] = vlen(vsub(c.b, cur)) < vlen(vsub(c.a, cur)) ? [c.b, c.a] : [c.a, c.b], L = vlen(vsub(b, a)), t = vnorm(vsub(b, a));
      out.push({ len: L, at: s => ({ p: vadd(a, vmul(t, s)), t }) }); cur = b;
    } else if (c.t === 'arc') {
      const [a, b] = vlen(vsub(c.b, cur)) < vlen(vsub(c.a, cur)) ? [c.b, c.a] : [c.a, c.b], r = vlen(vsub(a, c.c)), N = vnorm(vcross(vsub(a, c.c), vsub(b, c.c)));
      const ang = Math.acos(Math.max(-1, Math.min(1, vdot(vsub(a, c.c), vsub(b, c.c)) / (r * r))));
      out.push({ len: r * ang, at: s => { const M = rotateAbout(c.c, N, s / r), p = mpt(M, a); return { p, t: vnorm(vcross(N, vsub(p, c.c))) }; } }); cur = b;
    } else if (c.t === 'circle') {
      const x = c.x && vlen(c.x) > 0 ? vnorm(c.x) : vnorm(vsub(cur, c.c)), N = vnorm(c.n), a = vlen(vsub(cur, c.c)) > 1e-9 ? cur : vadd(c.c, vmul(x, c.r));
      out.push({ len: TAU * c.r, at: s => { const M = rotateAbout(c.c, N, s / c.r), p = mpt(M, a); return { p, t: vnorm(vcross(N, vsub(p, c.c))) }; } });
    } else return null;
  }
  return out;
}
// the cap of a sphere (centre c, radius R) on the side `axis` points to, cut off flat where (p - c).axis = R cosMax:
// a closed solid, slightly inside the true sphere like every faceted curve here
function capPolys(c, axis, R, cosMax, seg, tag) {
  const w = vnorm(axis), u = vnorm(Math.abs(w[0]) < 0.9 ? vcross(w, [1, 0, 0]) : vcross(w, [0, 1, 0])), v = vcross(w, u);
  const tm = Math.acos(Math.max(-1, Math.min(1, cosMax))), nu = Math.max(16, seg), nv = Math.max(3, Math.ceil(tm / (TAU / nu))), out = [];
  const P = (i, j) => { const th = tm * j / nv, ph = TAU * i / nu, r = R * Math.sin(th); return vadd(c, vadd(vmul(w, R * Math.cos(th)), vadd(vmul(u, r * Math.cos(ph)), vmul(v, r * Math.sin(ph))))); };
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const vs = j === 0 ? [P(i, 0), P(i, 1), P(i + 1, 1)] : [P(i, j), P(i, j + 1), P(i + 1, j + 1), P(i + 1, j)];
    const q = mkPoly(vs, tag); if (q) out.push(q);
  }
  const base = mkPoly(Array.from({ length: nu }, (_, i) => P(nu - i, nv)), tag); if (base) out.push(base);
  return out;
}
// text in a sketch, { t: 'text', p: { x, y }, text, size, font, angle } or Planform 2D's TEXT { p, s, h, rot (radians) }, drawn as closed outlines from the fonts
// given to setFonts (opentype.js fonts by name, as Planform 3D loads them for OpenSCAD text()). As there, the em
// is size / 0.72, so capitals come out close to the size given.
let FONTS = null;
function setFonts(f) { FONTS = f || null; }
function textEnts(ents, steps = 6) {
  if (!ents.some(e => e.t === 'text')) return { ents, missing: false };
  const fonts = FONTS || {}, out = []; let missing = false;
  for (const e of ents) {
    if (e.t !== 'text') { out.push(e); continue; }
    const font = fonts[e.font] || fonts['Liberation Sans Regular'] || Object.values(fonts)[0];
    if (!font) { missing = true; continue; }
    const em = (+(e.size ?? e.h) || 5) / 0.72, a = e.rot != null ? +e.rot || 0 : (+e.angle || 0) * D2R, ca = Math.cos(a), sa = Math.sin(a), x0 = e.p ? +e.p.x || 0 : 0, y0 = e.p ? +e.p.y || 0 : 0;
    const P = (x, y) => ({ x: x0 + x * ca + y * sa, y: y0 + x * sa - y * ca }); // opentype paths run y-down
    const rings = []; let cur = null, last = [0, 0];
    for (const c of font.getPath(String(e.text ?? e.s ?? ''), 0, 0, em).commands) {
      if (c.type === 'M') { if (cur && cur.length > 2) rings.push(cur); cur = [P(c.x, c.y)]; last = [c.x, c.y]; }
      else if (c.type === 'L') { cur.push(P(c.x, c.y)); last = [c.x, c.y]; }
      else if (c.type === 'Q') { for (let i = 1; i <= steps; i++) { const t = i / steps, u = 1 - t; cur.push(P(u * u * last[0] + 2 * u * t * c.x1 + t * t * c.x, u * u * last[1] + 2 * u * t * c.y1 + t * t * c.y)); } last = [c.x, c.y]; }
      else if (c.type === 'C') { for (let i = 1; i <= steps; i++) { const t = i / steps, u = 1 - t; cur.push(P(u * u * u * last[0] + 3 * u * u * t * c.x1 + 3 * u * t * t * c.x2 + t * t * t * c.x, u * u * u * last[1] + 3 * u * u * t * c.y1 + 3 * u * t * t * c.y2 + t * t * t * c.y)); } last = [c.x, c.y]; }
      else if (c.type === 'Z') { if (cur && cur.length > 2) rings.push(cur); cur = null; }
    }
    if (cur && cur.length > 2) rings.push(cur);
    rings.forEach((r, k) => {
      const pts = r.filter((q, i) => { const n = r[(i + 1) % r.length]; return Math.hypot(q.x - n.x, q.y - n.y) > 1e-9; });
      if (pts.length > 2) out.push({ id: `${e.id}.g${k}`, t: 'poly', closed: true, layer: e.layer, pts, text: e.id });
    });
  }
  return { ents: out, missing };
}
// the formula reader of equation curves lives with the sketches (planform-sketch.js)
const formula = (src, what) => SK.formula(src, what);
// the first face of the solids a ray from p along d meets past the start: { tag, t } or null
function firstHit(polys, p, d, tmin) {
  let best = null;
  for (const q of polys) {
    const dn = vdot(q.pl.n, d); if (Math.abs(dn) < 1e-12) continue;
    const t = (q.pl.w - vdot(q.pl.n, p)) / dn; if (!(t > tmin) || (best && t >= best.t)) continue;
    const x = vadd(p, vmul(d, t)); let inside = true;
    for (let i = 0; i < q.vs.length && inside; i++) { const a = q.vs[i], b = q.vs[(i + 1) % q.vs.length]; if (vdot(vcross(vsub(b, a), vsub(x, a)), q.pl.n) < -1e-9 * (1 + vlen(vsub(b, a)))) inside = false; }
    if (inside) best = { tag: q.tag, t };
  }
  return best;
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
  const tc = c => c.t === 'circle' || c.t === 'ellipse' ? Object.assign({}, c, { c: mpt(M, c.c), n: vnorm(mvec(M, c.n)), x: vnorm(mvec(M, c.x)) }) : c.t === 'earc' ? { t: 'earc', a: mpt(M, c.a), c: mpt(M, c.c), major: mpt(M, c.major), b: mpt(M, c.b) } : c.t === 'spline' ? { t: 'spline', pts: c.pts.map(p => mpt(M, p)) } : c.t === 'bspline' ? Object.assign({}, c, { ctrl: c.ctrl.map(p => mpt(M, p)) }) : c.t === 'line' ? { t: 'line', a: mpt(M, c.a), b: mpt(M, c.b) } : { t: 'arc', a: mpt(M, c.a), c: mpt(M, c.c), b: mpt(M, c.b) };
  const xf = s => {
    let out;
    if (s.kind === 'sections') out = { kind: 'sections', ruled: s.ruled, sections: s.sections.map(sec => sec.map(l => ({ outer: l.outer.map(tc), holes: l.holes.map(h => h.map(tc)) }))) };
    else {
      const loops = s.loops.map(l => ({ outer: l.outer.map(tc), holes: l.holes.map(h => h.map(tc)) }));
      out = s.kind === 'extrude' ? { kind: 'extrude', loops, vec: mvec(M, s.vec) } : { kind: 'revolve', loops, o: mpt(M, s.o), d: mvec(M, s.d), angle: s.angle * (flip ? -1 : 1) };
    }
    if (s.clip) out.clip = xf(s.clip);
    return out;
  };
  const plan = tool.plan.map(xf);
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
  if (c.t === 'bspline') return { t: 'bspline', ctrl: c.ctrl.map(X), deg: c.deg, knots: c.knots }; // Track Q: 3D sketch splines
  if (c.t === 'earc') return { t: 'earc', a: X(c.a), c: X(c.c), major: X(c.major), b: X(c.b) }; // Planform 2D drafting: sketch ellipses
  if (c.t === 'ellipse') { const C = X(c.c); return Object.assign({}, c, { c: C, r1: c.r1 * s, r2: c.r2 * s, n: vnorm(vsub(X(vadd(c.c, c.n)), C)), x: vnorm(vsub(X(vadd(c.c, c.x)), C)) }); }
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
  /* ---- Track Q: a path of straight lines with corners (a 3D sketch polyline). OpenCASCADE's pipe stops at the
     first corner, so the plan lofts ruled sections through the stations, mitred at each corner: exact along the
     straight legs. A circle or arc of the profile cut by a mitre is an ellipse or an arc of one. ---- */
  const corners = !twist && !o.guide && path.exact && path.exact.length > 1 && path.exact.every(c => c.t === 'line') && fr.some(x => x.mit);
  if (corners) {
    const ring = (c, k) => {
      if (fr[k].mit && (c.t === 'ellipse' || c.t === 'earc')) throw new Error('An elliptical profile cannot be swept round a sharp corner yet: round the corner with a fillet'); // Planform 2D drafting
      if (!fr[k].mit || (c.t !== 'circle' && c.t !== 'arc')) return mapCurve(c, q => X(k, q), 1);
      // the circle's two radii along x and y map to conjugate semi-diameters A, B of the ellipse; its axes are
      // A cos t0 + B sin t0 and the one 90° on, so circle angle t is ellipse angle t - t0 (rulings stay matched)
      const n0 = c.t === 'circle' ? vnorm(c.n) : vnorm(vcross(vsub(c.a, c.c), vsub(c.b, c.c)));
      const x0 = c.t === 'circle' ? (c.x && vlen(c.x) > 1e-12 ? vnorm(vsub(c.x, vmul(n0, vdot(c.x, n0)))) : frameNormalTo(n0).u) : vnorm(vsub(c.a, c.c));
      const r = c.t === 'circle' ? c.r : vlen(vsub(c.a, c.c)), C = X(k, c.c);
      const A = vmul(vsub(X(k, vadd(c.c, x0)), C), r), Bv = vmul(vsub(X(k, vadd(c.c, vcross(n0, x0))), C), r);
      const t0 = 0.5 * Math.atan2(2 * vdot(A, Bv), vdot(A, A) - vdot(Bv, Bv));
      let u1 = vadd(vmul(A, Math.cos(t0)), vmul(Bv, Math.sin(t0))), u2 = vadd(vmul(A, -Math.sin(t0)), vmul(Bv, Math.cos(t0))), s0 = -t0;
      if (vlen(u2) > vlen(u1)) { [u1, u2] = [u2, vmul(u1, -1)]; s0 -= Math.PI / 2; }
      s0 = ((s0 % TAU) + TAU) % TAU;
      if (c.t === 'circle') return { t: 'ellipse', c: C, r1: vlen(u1), r2: vlen(u2), n: vnorm(vcross(u1, u2)), x: vnorm(u1), a0: s0, a1: s0 + TAU };
      return { t: 'earc', a: X(k, c.a), c: C, major: vadd(C, u1), b: X(k, c.b) };
    };
    const ks = fr.map((_, k) => k).concat(closed ? [0] : []);
    plan = [{ kind: 'sections', ruled: true, closed: false, sections: ks.map(k => loops.map(l => ({ outer: l.outer.map(c => ring(c, k)), holes: l.holes.map(h => h.map(c => ring(c, k))) }))) }];
  } else /* ---- end Track Q ---- */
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
    const g = before(f, i, id, what);
    if (curves[id]) return curves[id];
    if (g.type === 'sketch3d') throw new Error(`${g.name} has no curve to follow`); // Track Q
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
  // what the surfacing features (below rebuild) need from this rebuild
  const SX = R => ({
    R, seg, plan, wire: (f, i, id, what) => wireOf(f, i, id, what), sheetOf, meta, before,
    sheets: () => sheets, setSheets: v => { sheets = v; }, allFaces, edges: () => ctx.edges(), apply, handle, label: n => label(body, n),
    plane: (f, i, ref) => { try { return refPlane(ctx, f, i, ref).F; } catch (_) { return null; } },
  });
  // what planform-fillet.js's features need from this rebuild (track O)
  const filletKit = R => ({ R, polys: all(), meta, seg, exact: !!opts.exact, plan, edges: () => findEdges(all()), faceInfo, mkPoly, csgSubtract, csgUnion, solidOfTag, apply, label: k => label(body, k) });
  // what the shape tools (planform-shape.js) work with
  const shapeIO = { K: SHAPE_K, body, seg, plan, meta, apply, sizeOf, nameOf, sketchOf, wireOf, solidOfTag, get solids() { return solids; }, point: (f, i, ref) => refPoint(ctx, f, i, ref, 'point').p };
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
          const tx = textEnts(solved.ents); if (tx.missing) R.warn = 'The fonts for its text are still loading';
          const ents = ext.ents.length ? tx.ents.concat(ext.ents) : tx.ents;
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
        /* ---- Track Q: a 3D sketch. Its longest chain of curves is the wire that a sweep path, a guide curve or a
           ruled, boundary or fill surface takes (wireOf); a plane constraint on a datum or face is resolved here ---- */
        case 'sketch3d': {
          const b = S3().build(f.sk3, { seg, plane: ref => refPlane(ctx, f, i, ref, 'plane').F }), S = b.status;
          R.sketch = { dof: S.dof, constraints: S.count, curves: b.curves.length, wires: b.wires.length };
          R.pts = b.pts; R.wires = b.curves.map(c => ({ id: c.id, pts: c.pts, construction: c.construction }));
          const w = b.wires[0];
          if (w) { curves[f.id] = { pts: w.pts, closed: w.closed, exact: w.exact, src: w.src }; R.length = polyLen(w.pts, w.closed); }
          if (!S.ok) { R.ok = false; R.error = `Its constraints conflict (${S.conflicts.length}): the 3D sketch could not be solved`; }
          else if (b.wires.length > 1) R.warn = `${b.wires.length} separate curves: a feature that takes a curve uses the longest`;
          break;
        }
        /* ---- end Track Q ---- */
        case 'pad': case 'pocket': {
          const cut = f.type === 'pocket', thin = !!(+f.thin > 0), s = thin ? sketchOf(f, i, f.sketch) : needSketch(f, i), F = s.frame;
          const PR = thin ? thinProfiles(s, +f.thin, f.thinSide, seg) : s.profiles;
          const ext = f.extent && f.extent !== 'length' ? f.extent : cut && f.through ? 'through' : !cut && f.midplane ? 'mid' : 'length';
          const L = +f.length, L2 = +f.length2, off = +f.offset || 0, taper = +f.taper || 0;
          if (!['length', 'mid', 'two', 'through', 'upto', 'next'].includes(ext)) throw new Error(`unknown end ${ext}`);
          if (cut && !solids.length) throw new Error('There is no material to cut yet: pad first');
          if (['length', 'mid', 'two'].includes(ext) && !(L > 0)) throw new Error('The length must be more than 0');
          if (ext === 'two' && !(L2 > 0)) throw new Error('The second length must be more than 0');
          if (!(Math.abs(taper) < 89)) throw new Error('The taper must be less than 89°');
          if ((ext === 'upto' || ext === 'next') && !solids.length && !sheets.length) throw new Error('There is nothing to go up to yet');
          // t runs along the direction of travel (the sketch normal, or against it), from the sketch plane
          const sgn = cut ? (f.reversed ? 1 : -1) : (f.reversed ? -1 : 1), dir = vmul(F.n, sgn);
          const big = 2 * (sizeOf() + vlen(vsub(F.o, solids.length ? boxOf(all()).slice(0, 3) : F.o)));
          const pts3 = t => PR.flatMap(pr => pr.outer.pts.map(p => vadd(at3(F, p[0], p[1]), vmul(dir, t))));
          let near, far, clip = null;
          if (ext === 'length') { far = L; near = cut ? -(L * 1e-4 + 1e-4) : s.onFace ? -(L * 1e-4 + 1e-4) : 0; }
          else if (ext === 'mid') { near = -L / 2; far = L / 2; }
          else if (ext === 'two') { near = -L2; far = L; }
          else if (ext === 'through') { const len = big; near = -(len * 1e-4 + 1e-4); far = len; }
          else {
            let tag = f.upto;
            if (ext === 'next') {
              let best = null; const tmin = 1e-6 * big + 1e-9;
              for (const p of pts3(off)) { const h = firstHit(allFaces(), p, dir, tmin); if (h && (!best || h.t < best.t)) best = h; }
              if (!best) throw new Error('Nothing lies ahead of the sketch in that direction: reverse it or pick a face');
              tag = best.tag;
            } else if (!tag) throw new Error('Pick the face to go up to');
            const fi = faceInfo(allFaces(), tag);
            if (!fi) throw new Error(`The face it goes up to (${label(body, tag)}) is gone. Pick it again`);
            if (!fi.flat) throw new Error(`${label(body, tag)} is curved: up to a face works with flat faces. Pick a flat face or give a length`);
            R.upto = tag;
            let nc = fi.plane.n; const dn = vdot(nc, dir);
            if (Math.abs(dn) < 1e-6) throw new Error(`${label(body, tag)} runs along the direction of travel: it never meets it`);
            if (dn < 0) nc = vmul(nc, -1);
            const back = +f.uptoOffset || 0, w = vdot(nc, vmul(fi.plane.n, fi.plane.w)) - back; // plane nc.x = w, moved back by uptoOffset
            const ts = pts3(0).map(p => (w - vdot(nc, p)) / vdot(nc, dir));
            if (Math.max(...ts) <= off + 1e-9) throw new Error(`${label(body, tag)} lies behind the start of it: reverse it or pick another face`);
            near = cut ? -(1e-4 + 1e-4 * Math.max(...ts)) : s.onFace ? -(1e-4 + 1e-4 * Math.max(...ts)) : 0;
            if (Math.max(...ts) - Math.min(...ts) < 1e-7 * (1 + Math.abs(ts[0]))) far = ts[0] - off; // parallel: an exact length
            else {
              far = Math.max(...ts) - off + 1e-3 * big;
              const c = pts3(0).reduce((a, p) => vadd(a, p), [0, 0, 0]).map(v => v / pts3(0).length), o = vadd(c, vmul(dir, (w - vdot(nc, c)) / vdot(nc, dir)));
              clip = slabTool(o, nc, 4 * big, `${f.id}:end`);
            }
            if (far <= near + 1e-9) throw new Error(`${label(body, tag)} is where it starts: it has no length`);
          }
          near += off; far += off;
          const z0 = sgn > 0 ? near : -far, z1 = sgn > 0 ? far : -near;
          const names = sgn > 0 ? [`${f.id}:start`, `${f.id}:end`] : [`${f.id}:end`, `${f.id}:start`];
          let tool;
          if (taper) {
            const k = Math.tan(taper * D2R), zs = [z0, z1]; if (z0 < sgn * off - 1e-9 && sgn * off < z1 - 1e-9 && ext !== 'length' && ext !== 'through' && ext !== 'upto' && ext !== 'next') zs.splice(1, 0, sgn * off);
            const both = zs.length === 3; // two ways from the sketch: both narrow. One way: the taper runs on straight through the start
            tool = taperTool(PR, F, zs, z => k * (both ? Math.abs(sgn * z - off) : sgn * z - off), f.id, names, seg);
          } else tool = extrudeTool(PR, F, z0, z1, f.id, names, thin ? new Map() : s.info);
          if (clip) { tool.polys = csgSubtract(tool.polys, clip.polys); tool.plan[0].clip = clip.plan[0]; if (!tool.polys.length) throw new Error('It makes no solid'); }
          tools[f.id] = { op: cut ? 'cut' : 'add', tool };
          apply(f.id, cut ? 'cut' : 'add', tool, { newBody: f.newBody, on: s });
          if (ext === 'length' || ext === 'mid' || ext === 'two') {
            const o = PR[0].outer.pts, c = o.reduce((a, p) => [a[0] + p[0] / o.length, a[1] + p[1] / o.length], [0, 0]);
            handle(R, 'length', at3(F, c[0], c[1], sgn * far), dir, ext === 'mid' ? 2 : 1, L, 1e-3);
            if (ext === 'two') handle(R, 'length2', at3(F, c[0], c[1], sgn * near), vmul(dir, -1), 1, L2, 1e-3);
          }
          break;
        }
        case 'revolution': case 'groove': {
          const cut = f.type === 'groove', thin = !!(+f.thin > 0), s = thin ? sketchOf(f, i, f.sketch) : needSketch(f, i);
          const PR = thin ? thinProfiles(s, +f.thin, f.thinSide, seg, x => String(x) === String(f.axis)) : s.profiles;
          if (cut && !solids.length) throw new Error('There is no material to cut yet: add some first');
          const tool = revolveTool(PR, s.frame, f.axis, s.ents, +f.angle || 360, !!f.reversed, f.id, seg);
          tools[f.id] = { op: cut ? 'cut' : 'add', tool };
          apply(f.id, cut ? 'cut' : 'add', tool, { newBody: f.newBody, on: s });
          const st = tool.plan[0], o = PR[0].outer.pts, c = o.reduce((a, p) => [a[0] + p[0] / o.length, a[1] + p[1] / o.length], [0, 0]);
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
        case 'eqcurve': {
          const fx = formula(f.x, 'x'), fy = formula(f.y, 'y'), fz = formula(f.z, 'z'), t0 = formula(String(f.t0 ?? 0), 'start')(0), t1 = formula(String(f.t1 ?? 1), 'end')(0);
          if (!(t1 > t0)) throw new Error('t must end after it starts');
          const n = Math.max(4, Math.min(2000, Math.floor(+f.n || 64)));
          const pts = Array.from({ length: n + 1 }, (_, k) => { const t = t0 + (t1 - t0) * k / n, p = [fx(t), fy(t), fz(t)]; if (!p.every(Number.isFinite)) throw new Error(`At t = ${+t.toFixed(6)} the formula gives no number`); return p; });
          const L = polyLen(pts, false); if (!(L > 1e-9)) throw new Error('The curve has no length');
          const closed = vlen(vsub(pts[0], pts[n])) < 1e-9 * (1 + L);
          const P = closed ? pts.slice(0, -1) : pts;
          curves[f.id] = { pts: P, closed, exact: [{ t: 'spline', pts: closed ? P.concat([P[0]]) : P }] };
          R.wires = [{ pts, construction: false }]; R.length = L;
          break;
        }
        case 'projcurve': {
          const s = sketchOf(f, i, f.sketch), F = s.frame;
          if (!f.face) throw new Error('Pick the face to project onto');
          const FP = allFaces().filter(p => p.tag === f.face); if (!FP.length) throw new Error(`The face it projects onto (${label(body, f.face)}) is gone. Pick it again`);
          const big = 4 * (sizeOf() + vlen(vsub(F.o, centerOf(FP)))), step = sizeOfPolys(FP) / 200;
          const onFace = q => { // along the sketch's normal, the hit nearest the sketch plane
            let best = null; const p0 = vsub(q, vmul(F.n, big));
            for (const p of FP) { const h = firstHit([p], p0, F.n, -Infinity); if (h && (!best || Math.abs(h.t - big) < Math.abs(best.t - big))) best = h; }
            return best ? vadd(p0, vmul(F.n, best.t)) : null;
          };
          const pieces = s.chains.map(c => ({ pts: c.pts, closed: false })).concat(s.loops.map(l => ({ pts: l.pts, closed: true })));
          if (!pieces.length) throw new Error(`${nameOf(f.sketch)} has nothing to project`);
          const wires = pieces.map(pc => {
            const P2 = pc.closed ? pc.pts.concat([pc.pts[0]]) : pc.pts, dense = [];
            for (let k = 0; k + 1 < P2.length; k++) { const a = P2[k], b = P2[k + 1], m = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step)); for (let j = 0; j < m; j++) dense.push([a[0] + (b[0] - a[0]) * j / m, a[1] + (b[1] - a[1]) * j / m]); }
            if (!pc.closed) dense.push(P2[P2.length - 1]);
            const pts = dense.map(q => { const r = onFace(at3(F, q[0], q[1])); if (!r) throw new Error(`Part of ${nameOf(f.sketch)} misses ${label(body, f.face)}: the sketch must lie over the face`); return r; });
            return { pts, closed: pc.closed };
          });
          const w = wires[0];
          curves[f.id] = { pts: w.pts, closed: w.closed, exact: [{ t: 'spline', pts: w.closed ? w.pts.concat([w.pts[0]]) : w.pts }] };
          R.wires = wires.map(x => ({ pts: x.closed ? x.pts.concat([x.pts[0]]) : x.pts, construction: false }));
          if (wires.length > 1) R.warn = `${wires.length} curves projected: a path or guide uses the first`;
          R.length = polyLen(w.pts, w.closed);
          break;
        }
        case 'compcurve': {
          const ids = (f.curves || []).filter(Boolean); if (ids.length < 2) throw new Error('Pick two curves or more to join');
          const ws = ids.map(id => wireOf(f, i, id, 'curve'));
          ws.forEach((w, k) => { if (w.closed) throw new Error(`${nameOf(ids[k])} is closed: only open curves can be joined end to end`); });
          const size = Math.max(...ws.map(w => polyLen(w.pts, false))), tol = 1e-6 * (1 + size);
          const revC = c => c.t === 'line' ? { t: 'line', a: c.b, b: c.a } : c.t === 'arc' ? { t: 'arc', a: c.b, c: c.c, b: c.a } : c.t === 'spline' ? { t: 'spline', pts: c.pts.slice().reverse() } : c.t === 'bspline' ? { t: 'bspline', ctrl: c.ctrl.slice().reverse(), deg: c.deg, knots: c.knots.map(u => c.knots[0] + c.knots[c.knots.length - 1] - u).reverse() } : c;
          const rev = w => ({ pts: w.pts.slice().reverse(), exact: (w.exact || []).slice().reverse().map(revC) });
          let cur = { pts: ws[0].pts.slice(), exact: (ws[0].exact || []).slice() }; const left = ws.slice(1).map((w, k) => ({ w, id: ids[k + 1] }));
          while (left.length) {
            const a = cur.pts[0], b = cur.pts[cur.pts.length - 1]; let hit = -1, how = null;
            left.forEach((x, k) => { if (hit >= 0) return; const p = x.w.pts[0], q = x.w.pts[x.w.pts.length - 1]; if (vlen(vsub(p, b)) < tol) how = 'end'; else if (vlen(vsub(q, b)) < tol) how = 'endRev'; else if (vlen(vsub(q, a)) < tol) how = 'start'; else if (vlen(vsub(p, a)) < tol) how = 'startRev'; if (how) hit = k; });
            if (hit < 0) throw new Error(`${left.map(x => nameOf(x.id)).join(', ')} ${left.length > 1 ? 'do' : 'does'} not meet the rest end to end`);
            const x = left.splice(hit, 1)[0], w = how === 'endRev' || how === 'startRev' ? rev(x.w) : { pts: x.w.pts, exact: x.w.exact || [] };
            if (how === 'end' || how === 'endRev') cur = { pts: cur.pts.concat(w.pts.slice(1)), exact: cur.exact.concat(w.exact) };
            else cur = { pts: w.pts.slice(0, -1).concat(cur.pts), exact: w.exact.concat(cur.exact) };
          }
          const closed = vlen(vsub(cur.pts[0], cur.pts[cur.pts.length - 1])) < tol;
          curves[f.id] = { pts: closed ? cur.pts.slice(0, -1) : cur.pts, closed, exact: ws.every(w => w.exact && w.exact.length) ? cur.exact : [{ t: 'spline', pts: cur.pts }] };
          R.wires = [{ pts: cur.pts, construction: false }]; R.length = polyLen(cur.pts, false);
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
          R.centres = []; R.axis = U; R.kind = kind; R.depth = spec.through ? 0 : spec.depth; R.cbDepth = spec.cbDepth || 0; // for Add fastener (planform-parts-ui.js)
          pts.forEach((q, k) => {
            const A = at3(s.frame, q[0], q[1]), sec = holeSection(spec, k, f.id), Rr = s.frame.u;
            R.centres.push(A);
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
          const note = `${th.name} - ${th.system ? (th.system[0] === 'U' ? (internal ? '2B' : '2A') : 'medium') : internal ? '6H' : '6g'}${+f.length > 0 ? ' ▽' + len : ''}`;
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
        case 'vfillet': case 'facefillet': case 'fullround': FILLET().feature(f, filletKit(R)); break;
        case 'linear': case 'polar': case 'mirror': case 'curvepattern': case 'sketchpattern': case 'tablepattern': case 'fillpattern': {
          const ids = (f.features || []).filter(Boolean), bodyIds = (f.bodies || []).filter(Boolean), byBody = bodyIds.length > 0;
          if (!ids.length && !byBody) throw new Error('Pick the features or bodies to ' + (f.type === 'mirror' ? 'mirror' : 'repeat'));
          if (!byBody) for (const id of ids) {
            const j = order.get(id), src = feats[j];
            if (j === undefined) throw new Error('One of its features was deleted');
            if (j > i) throw new Error(`${src.name} comes after it: move it up`);
            if (!tools[id]) throw new Error(src.suppressed ? `${src.name} is suppressed` : !(FEATURES[src.type].adds || FEATURES[src.type].cuts) ? `${src.name} is not a feature that adds or removes material` : `${src.name} failed`);
          }
          const srcBodies = bodyIds.map(id => { const b = solids.find(s => s.id === id); if (!b) throw new Error(`A body it repeats (${nameOf(id)}) is gone`); return b; });
          // where the seed sits: the middle of what it repeats
          const seedPts = byBody ? srcBodies.flatMap(b => b.polys.flatMap(p => p.vs)) : ids.flatMap(id => tools[id].tool.polys.flatMap(p => p.vs));
          const seed = seedPts.reduce((a, v) => vadd(a, v), [0, 0, 0]).map(v => v / Math.max(1, seedPts.length));
          let Ms = []; // copy k (1, 2, ...) is occurrence k + 1; the seed is occurrence 1
          const need2 = n => { if (n < 2) throw new Error('It needs at least 2 occurrences'); };
          if (f.type === 'linear') {
            const n = Math.max(1, Math.floor(+f.count || 1)), d = isLineRef(f.dir) ? refLine(ctx, f, i, f.dir, 'direction').d : vecOf(f.dir || 'X', 'The direction');
            const n2 = f.dir2 ? Math.max(1, Math.floor(+f.count2 || 1)) : 1, d2 = f.dir2 ? (isLineRef(f.dir2) ? refLine(ctx, f, i, f.dir2, 'second direction').d : vecOf(f.dir2, 'The second direction')) : null;
            if (n * n2 < 2) throw new Error('It needs at least 2 occurrences');
            if (d2 && vlen(vcross(vnorm(d), vnorm(d2))) < 1e-6) throw new Error('The two directions are parallel');
            for (let b = 0; b < n2; b++) for (let a = 0; a < n; a++) if (a || b) Ms.push(translate(vadd(vmul(d, n > 1 ? (+f.length || 0) * a / (n - 1) : 0), d2 ? vmul(d2, n2 > 1 ? (+f.length2 || 0) * b / (n2 - 1) : 0) : [0, 0, 0])));
          } else if (f.type === 'polar') {
            const ax = isLineRef(f.axis) ? refLine(ctx, f, i, f.axis, 'axis') : null;
            const n = Math.max(1, Math.floor(+f.count || 1)), d = ax ? ax.d : vecOf(f.axis || 'Z', 'The axis'), ang = (+f.angle || 360) * D2R;
            need2(n);
            const stepA = Math.abs(ang) >= TAU - 1e-9 ? ang / n : ang / (n - 1);
            for (let k = 1; k < n; k++) Ms.push(rotateAbout(ax ? ax.o : f.origin || [0, 0, 0], d, stepA * k));
          } else if (f.type === 'mirror') {
            if (typeof f.plane === 'string' && !PLANES[f.plane]) { const P = refPlane(ctx, f, i, f.plane, 'mirror plane'); Ms = [reflectIn(P.F.o, P.F.n)]; }
            else Ms = [reflectIn(f.origin || [0, 0, 0], { XY: [0, 0, 1], XZ: [0, 1, 0], YZ: [1, 0, 0] }[f.plane] || vecOf(f.plane, 'The mirror plane'))];
          } else if (f.type === 'curvepattern') {
            const w = wireOf(f, i, f.path, 'curve'), P = w.pts.concat(w.closed ? [w.pts[0]] : []), n = Math.max(1, Math.floor(+f.count || 1)); need2(n);
            const S = [0]; for (let k = 1; k < P.length; k++) S.push(S[k - 1] + vlen(vsub(P[k], P[k - 1])));
            const segT = k => vnorm(vsub(P[Math.min(k + 1, P.length - 1)], P[Math.max(0, Math.min(k, P.length - 2))]));
            const vT = k => { const a = k > 0 ? segT(k - 1) : w.closed ? segT(P.length - 2) : null, b = k < P.length - 1 ? segT(k) : w.closed ? segT(0) : null; return vnorm(a && b ? vadd(a, b) : a || b); };
            const pieces = exactPieces(w);
            const Lt = pieces ? pieces.reduce((a, q) => a + q.len, 0) : S[S.length - 1]; if (!(Lt > 1e-9)) throw new Error('The curve has no length');
            const step = +f.spacing > 0 ? +f.spacing : w.closed ? Lt / n : Lt / (n - 1);
            if (!w.closed && step * (n - 1) > Lt * (1 + 1e-9)) throw new Error(`${n} occurrences ${+f.spacing} mm apart run off the end of the curve (${+Lt.toFixed(3)} mm)`);
            const at = s => {
              s = w.closed ? ((s % Lt) + Lt) % Lt : Math.max(0, Math.min(Lt, s));
              if (pieces) { for (const q of pieces) { if (s <= q.len + 1e-12 || q === pieces[pieces.length - 1]) return q.at(Math.min(s, q.len)); s -= q.len; } }
              let k = 0; while (k < S.length - 2 && S[k + 1] < s) k++; const u = (s - S[k]) / ((S[k + 1] - S[k]) || 1); return { p: vlerp(P[k], P[k + 1], u), t: vnorm(vlerp(vT(k), vT(k + 1), u)) };
            };
            // the plane the curve lies in, if it is flat: copies turn about its normal
            let N = [0, 0, 0]; for (let k = 0; k + 1 < P.length; k++) N = vadd(N, vcross(vsub(P[k], P[0]), vsub(P[k + 1], P[0])));
            if (vlen(N) < 1e-9 * Lt * Lt) { for (let k = 1; k + 1 < P.length && vlen(N) < 1e-9; k++) N = vcross(segT(0), segT(k)); }
            const flat = vlen(N) > 1e-12 && P.every(q => Math.abs(vdot(vsub(q, P[0]), vnorm(N))) < 1e-6 * (1 + Lt)); if (flat) N = vnorm(N);
            const a0 = at(0);
            for (let k = 1; k < n; k++) {
              const ak = at(step * k); let M = translate(vsub(ak.p, a0.p));
              if (f.align !== 'none') {
                let Rm;
                if (flat) Rm = rotateAbout(a0.p, N, Math.atan2(vdot(vcross(a0.t, ak.t), N), vdot(a0.t, ak.t)));
                else { const ax = vcross(a0.t, ak.t), s = vlen(ax); Rm = s > 1e-12 ? rotateAbout(a0.p, ax, Math.atan2(s, vdot(a0.t, ak.t))) : translate([0, 0, 0]); }
                M = mmul(M, Rm);
              }
              Ms.push(M);
            }
            R.wires = [{ pts: P, construction: true }];
          } else if (f.type === 'sketchpattern') {
            const s = sketchOf(f, i, f.sketch, 'point sketch'), pts = (s.points || []).map(q => at3(s.frame, q[0], q[1]));
            if (pts.length < 2) throw new Error(`${nameOf(f.sketch)} needs two points or more: the seed goes on the first, a copy on each of the others`);
            const r0 = Math.max(0, Math.min(pts.length - 1, Math.floor(+f.ref || 0)));
            pts.forEach((q, k) => { if (k !== r0) Ms.push(translate(vsub(q, pts[r0]))); });
          } else if (f.type === 'tablepattern') {
            const rows = (f.rows || []).filter(r => Array.isArray(r) && r.some(v => +v));
            if (!rows.length) throw new Error('Add rows: X, Y, Z of each copy from the seed');
            for (const r of rows) Ms.push(translate([+r[0] || 0, +r[1] || 0, +r[2] || 0]));
          } else {
            const fi = faceInfo(allFaces(), f.face);
            if (!f.face) throw new Error('Pick the flat face to fill');
            if (!fi) throw new Error(`The face it fills (${label(body, f.face)}) is gone. Pick it again`);
            if (!fi.flat) throw new Error(`${label(body, f.face)} is curved: a fill pattern needs a flat face`);
            const sp = +f.spacing; if (!(sp > 0)) throw new Error('The spacing must be more than 0');
            const n = fi.plane.n, Fr = frameOfFace(fi.plane), rot = (+f.angle || 0) * D2R;
            const u = vadd(vmul(Fr.u, Math.cos(rot)), vmul(Fr.v, Math.sin(rot))), v = vcross(n, u);
            const o = vsub(seed, vmul(n, vdot(seed, n) - fi.plane.w));
            const foot = Math.max(0, ...seedPts.map(q => { const dq = vsub(q, seed); return vlen(vsub(dq, vmul(n, vdot(dq, n)))); }));
            const inFace = q => fi.polys.some(p => p.vs.every((a, k) => vdot(vcross(vsub(p.vs[(k + 1) % p.vs.length], a), vsub(q, a)), n) >= -1e-9 * (1 + vlen(vsub(p.vs[(k + 1) % p.vs.length], a)))));
            // a copy fits if a disc round it, as wide as the seed plus the margin, lies on the face
            const fits = (q, rad) => inFace(q) && Array.from({ length: 24 }, (_, k) => k * TAU / 24).every(t => [rad, rad / 2].every(rr => inFace(vadd(q, vadd(vmul(u, rr * Math.cos(t)), vmul(v, rr * Math.sin(t))))))); 
            const keep = foot + Math.max(0, +f.margin || 0), stag = f.layout === 'stagger', rowH = stag ? sp * Math.sqrt(3) / 2 : sp;
            const ext = Math.max(...fi.polys.flatMap(p => p.vs.map(q => vlen(vsub(q, o))))), nu = Math.ceil(ext / sp) + 1, nv = Math.ceil(ext / rowH) + 1;
            for (let b = -nv; b <= nv; b++) for (let a = -nu; a <= nu; a++) {
              if (!a && !b) continue;
              const q = vadd(o, vadd(vmul(u, a * sp + (stag && (b & 1) ? sp / 2 : 0)), vmul(v, b * rowH)));
              if (fits(q, keep - 1e-7)) Ms.push(translate(vsub(q, o)));
            }
            if (!Ms.length) throw new Error('No copy fits on the face: make the spacing or the margin smaller');
          }
          const skip = new Set((f.skip || []).map(Number));
          const copies = Ms.map((M, k) => ({ M, k: k + 1 })).filter(c => !skip.has(c.k + 1));
          if (!copies.length) throw new Error('Every copy is left out');
          R.copies = copies.length; R.of = Ms.length;
          if (byBody) {
            for (const b of srcBodies) {
              const base = b.polys, made = copies.map(c => transformTool({ polys: base, meta: {}, plan: [] }, c.M, `${f.id}#${c.k}:`).polys);
              if (f.newBodies) {
                const as = copies.map(c => `${b.id}#${f.id}.${c.k}`);
                made.forEach((P, k) => solids.push({ id: as[k], name: `${b.name} (${f.name} ${copies[k].k + 1})`, polys: P }));
                plan.push({ fid: f.id, op: 'xform', src: b.id, Ms: copies.map(c => c.M), mode: 'new', as });
              } else {
                let P = base; for (const m of made) P = csgUnion(P, m); b.polys = P;
                plan.push({ fid: f.id, op: 'xform', src: b.id, Ms: copies.map(c => c.M), mode: 'merge' });
              }
            }
            break;
          }
          const acc = { add: { polys: [], meta: {}, plan: [] }, cut: { polys: [], meta: {}, plan: [] } };
          for (const c of copies) for (const id of ids) { const T = tools[id], t = transformTool(T.tool, c.M, `${f.id}#${c.k}:`); const a = acc[T.op]; a.polys.push(...t.polys); Object.assign(a.meta, t.meta); a.plan.push(...t.plan); }
          for (const op of ['add', 'cut']) if (acc[op].polys.length) { apply(f.id, op, acc[op]); Object.assign(meta, acc[op].meta); }
          break;
        }
        case 'movebody': case 'scalebody': {
          const mv = f.type === 'movebody', ids = (f.bodies || []).filter(Boolean);
          if (!ids.length) throw new Error('Pick the bodies to ' + (mv ? 'move' : 'scale'));
          const bs = ids.map(id => { const b = solids.find(s => s.id === id); if (!b) throw new Error(`A body it ${mv ? 'moves' : 'scales'} (${nameOf(id)}) is gone`); return b; });
          let M;
          if (mv) {
            const ax = isLineRef(f.axis) ? refLine(ctx, f, i, f.axis, 'axis') : null, d = ax ? ax.d : vecOf(f.axis || 'Z', 'The axis');
            M = mmul(translate((f.move || [0, 0, 0]).map(v => +v || 0)), rotateAbout(ax ? ax.o : (f.origin || [0, 0, 0]).map(v => +v || 0), d, (+f.angle || 0) * D2R));
          } else {
            const k = f.uniform === false ? (f.factors || [1, 1, 1]).map(Number) : [+f.factor, +f.factor, +f.factor];
            if (!k.every(x => x > 0)) throw new Error('The scale must be more than 0');
            const c = f.about === 'center' ? centerOf([].concat(...bs.map(b => b.polys))) : (f.origin || [0, 0, 0]).map(v => +v || 0);
            M = mmul(translate(c), mmul([k[0], 0, 0, 0, 0, k[1], 0, 0, 0, 0, k[2], 0, 0, 0, 0, 1], translate(vmul(c, -1))));
            if (Math.abs(k[0] - k[1]) > 1e-12 || Math.abs(k[1] - k[2]) > 1e-12) R.warn = 'Scaled unevenly: round faces become oval, so fillets and holes on them can no longer be sized as round';
          }
          const sc = Math.cbrt(Math.abs(mdet(M)));
          for (const b of bs) {
            if (f.copy) {
              const as = `${b.id}#${f.id}`, t = transformTool({ polys: b.polys, meta: {}, plan: [] }, M, `${f.id}#1:`);
              solids.push({ id: as, name: `${b.name} (copy)`, polys: t.polys });
              plan.push({ fid: f.id, op: 'xform', src: b.id, Ms: [M], mode: 'new', as: [as] });
            } else {
              const tags = new Set(b.polys.map(p => p.tag));
              b.polys = transformTool({ polys: b.polys, meta: {}, plan: [] }, M, '').polys;
              for (const t of tags) if (meta[t]) meta[t] = Object.assign({}, meta[t], { o: mpt(M, meta[t].o), d: vnorm(mvec(M, meta[t].d)), r: meta[t].r != null ? meta[t].r * sc : meta[t].r });
              plan.push({ fid: f.id, op: 'xform', src: b.id, Ms: [M], mode: 'move' });
            }
          }
          R.made = bs.length;
          break;
        }
        case 'dome': {
          if (!f.face) throw new Error('Pick the flat face to dome');
          const byTag = solidOfTag(), s = byTag.get(f.face); if (!s) throw new Error(`The face it domes (${label(body, f.face)}) is gone. Pick it again`);
          const fi = faceInfo(s.polys, f.face); if (!fi.flat) throw new Error(`${label(body, f.face)} is curved: a dome needs a flat face`);
          const h = +f.height; if (!h) throw new Error('The height must not be 0');
          // a cap of the sphere through the face's outermost points, h above (or into) its middle, kept to the face's outline
          const ref = faceRef(s.polys, f.face), n = ref.n, c = fi.centroid, H = Math.abs(h);
          const a = Math.max(...fi.polys.flatMap(p => p.vs.map(v => vlen(vsub(v, c)))));
          const Rs = (a * a + H * H) / (2 * H), sc = vadd(c, vmul(n, h > 0 ? H - Rs : Rs - H));
          const fp = faceProfiles(s.polys, f.face), e = H * 1e-4 + 1e-4;
          const prism = extrudeTool(fp.profiles, fp.F, h > 0 ? -e : h, h > 0 ? h : e, f.id, [`${f.id}:dome`, `${f.id}:dome`], new Map());
          const axis = vmul(n, h > 0 ? 1 : -1), cap = csgIntersect(capPolys(sc, axis, Rs, (Rs - H - e) / Rs, seg, `${f.id}:dome`), prism.polys);
          if (!cap.length) throw new Error('It makes no dome');
          cap.forEach(p => { p.tag = `${f.id}:dome`; });
          s.polys = h > 0 ? csgUnion(s.polys, cap) : csgSubtract(s.polys, cap);
          meta[`${f.id}:dome`] = { kind: 'sphere', o: sc, d: n.slice(), r: Rs };
          plan.push({ fid: f.id, op: 'dome', face: ref, h, c: sc, r: Rs, solid: s.id });
          handle(R, 'height', vadd(c, vmul(n, h)), n, 1, h, -Infinity);
          R.radius = Rs;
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
          if (f.type === 'boundary' && surfConditioned(f)) { surfBoundary(f, i, SX(R)); break; } // G1/G2 ends (planform-nurbs.js)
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
        case 'freeform': surfFreeform(f, i, SX(R)); break; // a moved control net (planform-nurbs.js)
        case 'fill': {
          if ((f.edges || []).length) { surfFill(f, i, SX(R)); break; } // n-sided, with edge conditions (planform-nurbs.js)
          if (order.has(f.sketch) && feats[order.get(f.sketch)].type === 'sketch3d') { // Track Q: a closed curve of a 3D sketch
            const w = wireOf(f, i, f.sketch, 'boundary'), polys = [];
            if (!w.closed) throw new Error(`${nameOf(f.sketch)} has no closed curve`);
            const c = centroid3(w.pts); w.pts.forEach((p, k) => pushPoly(polys, [c, p, w.pts[(k + 1) % w.pts.length]], `${f.id}:surf`));
            sheets.push({ id: f.id, name: f.name, polys });
            plan.push({ fid: f.id, op: 'sheet', as: f.id, kind: 'fill', loops: [{ outer: w.exact, holes: [] }] });
            break;
          }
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
        // ---- Track R: scan to solid. A scan's triangles (planform-scan.js, made in the Mesh panel) as a new solid,
        // its faces named by the fitted region each triangle is in; kernel.py op 'meshsolid' sews the triangles, or
        // builds the exact planes and cylinders in f.faces when the fits close up
        case 'scansolid': {
          const m = f.mesh; if (!m || !m.P || !m.P.length) throw new Error('It has no triangles: make it from the Mesh panel of a scan');
          const polys = [];
          for (let t = 0; t < m.P.length / 9; t++) { const v = k => m.P.slice(t * 9 + k * 3, t * 9 + k * 3 + 3); const q = mkPoly([v(0), v(1), v(2)], `${f.id}:region:${m.F ? m.F[t] : 0}`); if (q) polys.push(q); }
          apply(f.id, 'add', { polys, meta: {}, plan: [] }, { newBody: true });
          plan.push({ fid: f.id, op: 'meshsolid', as: f.id, tris: m.P, faces: f.faces || null });
          break;
        }
        // ---- end Track R ----
        case 'import': {
          const m = f.mesh; if (!m || !m.P || !m.P.length) throw new Error(f.step ? 'Its triangles are not loaded yet: turn on EXACT once to read the STEP file' : 'Load a STEP file into it');
          const polys = [];
          for (let t = 0; t < m.P.length / 9; t++) { const v = k => m.P.slice(t * 9 + k * 3, t * 9 + k * 3 + 3); const q = mkPoly([v(0), v(1), v(2)], `${f.id}:face:${m.F ? m.F[t] : 0}`); if (q) polys.push(q); }
          apply(f.id, 'add', { polys, meta: {}, plan: [] }, { newBody: true });
          plan.push({ fid: f.id, op: 'import', step: f.step || '', as: f.id });
          break;
        }
        case 'splitline': case 'wrap': case 'indent': case 'flex': case 'deform': SHAPE().run(f, i, shapeIO, R); break;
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
    sheets: sheets.map(s => ({ id: s.id, name: s.name, polys: s.polys, nurbs: s.nurbs, plate: s.plate, area: s.polys.reduce((a, p) => { for (let i = 1; i < p.vs.length - 1; i++) a += vlen(vcross(vsub(p.vs[i], p.vs[0]), vsub(p.vs[i + 1], p.vs[0]))) / 2; return a; }, 0) })),
  };
}
/* =================== advanced surfacing: G1/G2 boundary, n-sided fill, freeform (planform-nurbs.js) =================== */
// Surfaces made here are B-splines (sheet.nurbs); the kernel builds them exactly (kernel.py, sheet kind 'bspline').
// A face that a surface should be tangent (G1) or curvature-continuous (G2) to is named like any other reference:
// a flat face, a round face made by a pad or revolve (a cylinder), a plane ('XY' ... or a datum), or a surface
// feature. Curvature needs the face's exact shape, so other faces allow G1 only (their mesh normal).
const SURF_N = 33, SURF_FILL_N = 48;
const surfConditioned = f => ['start', 'end'].some(k => f[k] && f[k].kind && f[k].kind !== 'none');
function surfNeedNB() { if (!NB) throw new Error('Advanced surfaces need planform-nurbs.js'); }
// the exact shape of a face, for continuity: { ev: p => { p, n, kn }, g2: curvature known }
function faceGeom(X, f, i, ref) {
  if (!ref) return null;
  const sh = X.sheets().find(s => s.id === ref);
  if (sh) return sh.nurbs ? { ev: NB.faceEval.nurbs(sh.nurbs), g2: true, c: centerOf(sh.polys) } : sh.plate ? plateGeom(sh.plate, sh.polys) : meshGeom(sh.polys);
  const fi = faceInfo(X.allFaces(), ref);
  if (fi && fi.flat) return { ev: NB.faceEval.plane(vmul(fi.plane.n, fi.plane.w), fi.plane.n), g2: true, c: fi.centroid };
  const m = X.meta[ref];
  if (fi && m && m.kind === 'cyl') {
    const ev = NB.faceEval.cylinder(m.o, m.d, m.r), p0 = centroidOf(fi.polys[0]), sg = vdot(ev(p0).n, fi.polys[0].pl.n) >= 0 ? 1 : -1; // a hole's normal points to its axis
    return { ev: sg > 0 ? ev : p => { const e = ev(p); return { p: e.p, n: vmul(e.n, -1), kn: t => -e.kn(t) }; }, g2: true, c: fi.centroid };
  }
  if (fi) return meshGeom(fi.polys);
  const F = X.plane(f, i, ref); if (F) return { ev: NB.faceEval.plane(F.o, F.n), g2: true, c: F.o };
  throw new Error(`Its face (${X.label(ref)}) is gone: pick it again`);
}
// a fill along its boundary, from its thin-plate solution: the cross tangent and curvature at the edge by one-sided
// differences down each spoke (rings are evenly spaced along it), third and second order:
// d1 = (-11P0 + 18P1 - 9P2 + 2P3)/6h, d2 = (2P0 - 5P1 + 4P2 - P3)/h². Away from the boundary: the mesh.
function plateGeom(plate, polys) {
  const R = plate.rings, B0 = R[0], N = B0.length, mesh = meshGeom(polys), size = sizeOfPolys(polys) || 1;
  const comb = (w, j) => w.reduce((acc, c, k) => vadd(acc, vmul(R[k][j], c)), [0, 0, 0]);
  const at = j => {
    const T = comb([-11, 18, -9, 2], j), D2 = comb([2, -5, 4, -1], j); // T = 6h d1, D2 = h² d2
    const te = vnorm(vsub(B0[(j + 1) % N], B0[(j - 1 + N) % N])), n = vnorm(vcross(te, T)), L = vdot(T, T) || 1e-300;
    return { n, kn: 36 * vdot(D2, n) / L };
  };
  return { g2: true, c: centerOf(polys), ev: p => {
    let bj = 0, bt = 0, bd = Infinity, bq = p;
    for (let j = 0; j < N; j++) { const a = B0[j], b = B0[(j + 1) % N], ab = vsub(b, a), L2 = vdot(ab, ab) || 1e-300, t = Math.max(0, Math.min(1, vdot(vsub(p, a), ab) / L2)), q = vadd(a, vmul(ab, t)), d = vlen(vsub(q, p)); if (d < bd) { bd = d; bj = j; bt = t; bq = q; } }
    if (bd > size * 1e-3) return mesh.ev(p);
    const A = at(bj), Bn = at((bj + 1) % N), nb = vdot(A.n, Bn.n) >= 0 ? Bn.n : vmul(Bn.n, -1), kb = vdot(A.n, Bn.n) >= 0 ? Bn.kn : -Bn.kn;
    const n = vnorm(vadd(vmul(A.n, 1 - bt), vmul(nb, bt))), kn = A.kn * (1 - bt) + kb * bt;
    return { p: bq, n, kn: () => kn };
  } };
}
function meshGeom(polys) { // G1 only: the closest point on the mesh and its triangle's normal (normals averaged where it touches several)
  const tris = []; for (const q of polys) for (let k = 1; k < q.vs.length - 1; k++) tris.push({ a: q.vs[0], b: q.vs[k], c: q.vs[k + 1], n: q.pl.n });
  const closest = (p, a, b, c) => { // Ericson, Real-Time Collision Detection 5.1.5
    const ab = vsub(b, a), ac = vsub(c, a), ap = vsub(p, a), d1 = vdot(ab, ap), d2 = vdot(ac, ap); if (d1 <= 0 && d2 <= 0) return a;
    const bp = vsub(p, b), d3 = vdot(ab, bp), d4 = vdot(ac, bp); if (d3 >= 0 && d4 <= d3) return b;
    const vc = d1 * d4 - d3 * d2; if (vc <= 0 && d1 >= 0 && d3 <= 0) return vadd(a, vmul(ab, d1 / (d1 - d3)));
    const cp = vsub(p, c), d5 = vdot(ab, cp), d6 = vdot(ac, cp); if (d6 >= 0 && d5 <= d6) return c;
    const vb = d5 * d2 - d1 * d6; if (vb <= 0 && d2 >= 0 && d6 <= 0) return vadd(a, vmul(ac, d2 / (d2 - d6)));
    const va = d3 * d6 - d5 * d4; if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return vadd(b, vmul(vsub(c, b), (d4 - d3) / ((d4 - d3) + (d5 - d6))));
    const den = 1 / (va + vb + vc); return vadd(a, vadd(vmul(ab, vb * den), vmul(ac, vc * den)));
  };
  return { g2: false, c: centerOf(polys), ev: p => {
    let bd = Infinity, bq = p; const near = [];
    for (const t of tris) { const q = closest(p, t.a, t.b, t.c), d = vlen(vsub(q, p)); if (d < bd - 1e-9) { bd = d; bq = q; near.length = 0; near.push(t); } else if (d < bd + 1e-9) near.push(t); }
    // on an edge or vertex shared by triangles: those on this side, by area, oriented like the first
    const n0 = near[0] ? near[0].n : [0, 0, 1], n = vnorm(near.reduce((a, t) => vadd(a, vmul(t.n, vdot(t.n, n0) >= 0 ? 1 : -1)), [0, 0, 0]));
    return { p: bq, n: vlen(n) > 0.5 ? n : n0, kn: () => 0 };
  } };
}
function pushSurf(X, f, s, nu, nv) {
  const t = NB.tessellate(s, nu, nv), polys = [];
  for (const [a, b, c] of t.T) pushPoly(polys, [t.P[a], t.P[b], t.P[c]], `${f.id}:surf`);
  X.sheets().push({ id: f.id, name: f.name, polys, nurbs: s });
  X.plan.push({ fid: f.id, op: 'sheet', as: f.id, kind: 'bspline', surf: NB.toKernel(s) });
  return polys;
}
// how well the surface meets a face along one of its v-ends (v = 0 or 1), sampled at 9 points
function contReport(s, v, g) {
  const samples = [];
  for (let k = 0; k <= 8; k++) { const u = k / 8, S = NB.surfaceDerivs(s, u, v, 1); samples.push({ p: S[0][0], t: vnorm(S[0][1]) }); }
  const c = NB.continuity(g.ev, NB.faceEval.nurbs(s), samples);
  if (!g.g2) { c.curvature = null; if (c.level === 'G2') c.level = 'G1'; }
  return c;
}
function surfBoundary(f, i, X) {
  surfNeedNB();
  const ids = (f.sections || []).filter(Boolean); if (ids.length < 2) throw new Error('Pick two curves or more');
  const ws = ids.map(id => X.wire(f, i, id, 'curve'));
  if (ws.some(w => w.closed !== ws[0].closed)) throw new Error('Its curves must all be open or all be closed');
  const closed = ws[0].closed;
  let secs = ws.map(w => NB.resample(w.pts, SURF_N - (closed ? 1 : 0), closed));
  // line the sections up: same direction, and closed ones starting at the nearest point
  for (let k = 1; k < secs.length; k++) {
    const P = secs[k - 1], Q = secs[k], n = Q.length, cost = q => q.reduce((a, x, j) => a + vlen(vsub(x, P[j])), 0);
    if (closed) {
      let best = null, bc = Infinity;
      for (const dir of [1, -1]) for (let sft = 0; sft < n; sft++) { const q = Q.map((_, j) => Q[((dir * j + sft) % n + n) % n]), c = cost(q); if (c < bc) { bc = c; best = q; } }
      secs[k] = best;
    } else if (cost(Q.slice().reverse()) < cost(Q)) secs[k] = Q.slice().reverse();
  }
  if (closed) secs = secs.map(q => [...q, q[0]]);
  const geoms = {};
  const cond = (c, k, which) => {
    if (!c || !c.kind || c.kind === 'none') return null;
    if (c.kind === 'normal') { const pl = NB.bestPlane(secs[k]); return { kind: 'normal', w: +c.w || 1, geom: () => ({ n: pl.n }) }; }
    const g = faceGeom(X, f, i, c.face);
    if (!g) throw new Error(`Pick the face the ${which} curve should be ${c.kind === 'tangent' ? 'tangent to' : 'curvature-continuous with'}`);
    if (c.kind === 'curvature' && !g.g2) throw new Error(`Curvature (G2) needs a flat or round face, a plane or a surface feature: ${X.label(c.face)} allows Tangent only`);
    geoms[which] = g;
    return { kind: c.kind, w: c.w == null ? 1 : +c.w, geom: p => { const e = g.ev(p); return { n: e.n, kn: e.kn }; } };
  };
  const s = NB.loftG2(secs, { start: cond(f.start, 0, 'first'), end: cond(f.end, secs.length - 1, 'last') });
  pushSurf(X, f, s, Math.min(X.seg, 48), Math.max(16, (secs.length - 1) * 16));
  X.R.cont = {};
  if (geoms.first) X.R.cont.start = contReport(s, 0, geoms.first);
  if (geoms.last) X.R.cont.end = contReport(s, 1, geoms.last);
}
// the open edges of a sheet as curves split at corners: { key '<sheet>:open:<k>', pts, sheet }
function sheetBoundaries(sheet) {
  const segs = openEdges(sheet.polys).map(([a, b]) => ({ a, b })); if (!segs.length) return [];
  const chains = chainSegs(segs, sizeOfPolys(sheet.polys) * 1e-6), out = [], cosC = Math.cos(35 * D2R);
  for (const c of chains) {
    let P = c.pts.slice(); if (c.closed) P.pop();
    const n = P.length, dir = (a, b) => vnorm(vsub(b, a));
    const corner = j => { const a = P[(j - 1 + n) % n], b = P[j], d = P[(j + 1) % n]; return (c.closed || (j > 0 && j < n - 1)) && vdot(dir(a, b), dir(b, d)) < cosC; };
    const cs = []; for (let j = 0; j < n; j++) if (corner(j)) cs.push(j);
    if (!cs.length) { out.push(c.closed ? [...P, P[0]] : P); continue; }
    if (c.closed) { for (let k = 0; k < cs.length; k++) { const a = cs[k], b = cs[(k + 1) % cs.length], piece = []; for (let j = a; ; j = (j + 1) % n) { piece.push(P[j]); if (j === b && piece.length > 1) break; } out.push(piece); } }
    else { let a = 0; for (const b of [...cs, n - 1]) { out.push(P.slice(a, b + 1)); a = b; } }
  }
  return out.map((pts, k) => ({ key: `${sheet.id}:open:${k}`, pts, sheet: sheet.id, mid: pts[Math.floor(pts.length / 2)] }));
}
// continuity between two faces or surfaces of a rebuilt body where they meet: G0 gap, G1 angle, G2 curvature
// difference across the shared edge (planform-nurbs.js continuity). a, b: sheet ids or face names. Null if they don't meet.
function checkContinuity(r, a, b, body) {
  surfNeedNB();
  const X = { sheets: () => r.sheets, allFaces: () => r.polys, meta: r.meta || {}, plane: () => null, label: n => body ? label(body, n) : n };
  const ga = faceGeom(X, null, 0, a), gb = faceGeom(X, null, 0, b);
  // A's boundary: a surface's open edges, or a face's edges
  const sh = r.sheets.find(s => s.id === a), lines = sh ? sheetBoundaries(sh).map(e => e.pts) : r.edges.filter(e => e.a === a || e.b === a).map(e => e.pts);
  const all = lines.flat(), size = all.length ? sizeOfPolys(all.map(p => ({ vs: [p] }))) || 1 : 1, tol = size * 2e-4, samples = [];
  const on = p => vlen(vsub(gb.ev(p).p, p)) <= tol;
  // each edge is measured away from its ends (the last 8 % each way): at a corner where two walls meet, no surface
  // can be tangent to both, and every checker shows that spike
  for (const P of lines) {
    const Lp = P.reduce((acc, q, j) => j ? acc + vlen(vsub(q, P[j - 1])) : 0, 0); let s0 = 0;
    for (let j = 0; j + 1 < P.length; j++) {
      // a stretch of A's edge lying on B: both ends and its middle; sampled every 1/50 of the size
      const A0 = P[j], A1 = P[j + 1], L = vlen(vsub(A1, A0)); s0 += L; if (L < 1e-12 || !on(A0) || !on(A1) || !on(vmul(vadd(A0, A1), 0.5))) continue;
      const te = vmul(vsub(A1, A0), 1 / L), n = Math.max(1, Math.ceil(L / (size / 50)));
      for (let k = 0; k < n; k++) {
        const sp = s0 - L + L * (k + 0.5) / n; if (sp < 0.08 * Lp || sp > 0.92 * Lp) continue;
        const p = vadd(A0, vmul(te, L * (k + 0.5) / n)), t = vnorm(vcross(ga.ev(p).n, te)); if (vlen(t) > 0.5) samples.push({ p, t });
      }
    }
  }
  if (samples.length < 2) return null;
  const c = NB.continuity(ga.ev, gb.ev, samples);
  if (!ga.g2 || !gb.g2) { c.curvature = null; if (c.level === 'G2') c.level = 'G1'; }
  c.samples = samples.length;
  return c;
}
// a boundary piece of a fill: a solid edge, a surface's open edge or a curve (sketch, helix, 3D sketch)
function fillPiece(X, f, i, ref) {
  const e = X.edges().find(x => x.key === ref); if (e) return { key: ref, pts: e.pts, faces: [e.a, e.b], x: { p: e.mid } };
  const m = /^(.+):open:(\d+)$/.exec(ref);
  if (m) { const sh = X.sheetOf(m[1]), b = sheetBoundaries(sh)[+m[2]]; if (!b) throw new Error(`An edge of ${sh.name} is gone: pick it again`); return { key: ref, pts: b.pts, faces: [sh.id], sheet: sh.id, x: { p: b.mid } }; }
  const w = X.wire(f, i, ref, 'boundary curve'); return { key: ref, pts: w.pts, faces: [], x: { curve: w.exact } };
}
function chainPieces(pieces) { // order and turn the pieces end to end into one loop
  const left = pieces.slice(1), out = [{ pc: pieces[0], pts: pieces[0].pts }];
  while (left.length) {
    const end = out[out.length - 1].pts[out[out.length - 1].pts.length - 1];
    let best = -1, rev = false, bd = Infinity;
    left.forEach((pc, k) => { const a = vlen(vsub(pc.pts[0], end)), b = vlen(vsub(pc.pts[pc.pts.length - 1], end)); if (a < bd) { bd = a; best = k; rev = false; } if (b < bd) { bd = b; best = k; rev = true; } });
    const pc = left.splice(best, 1)[0]; out.push({ pc, pts: rev ? pc.pts.slice().reverse() : pc.pts, rev });
  }
  return out;
}
function surfFill(f, i, X) {
  surfNeedNB();
  const pieces = (f.edges || []).map(ref => fillPiece(X, f, i, ref)), chained = chainPieces(pieces);
  // a surface's own edge keeps its vertices (so the fill can be knitted to it); other edges are spaced evenly
  const plen = P => P.reduce((a, p, j) => j ? a + vlen(vsub(p, P[j - 1])) : 0, 0), total = chained.reduce((a, c) => a + plen(c.pts), 0) || 1;
  const loop = [], owner = [];
  chained.forEach(({ pc, pts }, k) => {
    const P = pc.sheet ? pts : NB.resample(pts, Math.max(2, Math.round(SURF_FILL_N * plen(pts) / total) + 1));
    P.forEach((p, j) => { if (j === 0 && loop.length && vlen(vsub(p, loop[loop.length - 1])) < 1e-9) return; loop.push(p); owner.push(k); });
  });
  const size = sizeOfPolys(pieces.flatMap(pc => pc.pts.map(p => ({ vs: [p] })))) || 1;
  const gap = vlen(vsub(loop[0], loop[loop.length - 1]));
  if (gap > size * 1e-3) throw new Error(`Its edges do not close up: a gap of ${+gap.toFixed(3)} mm is left. Pick edges that go all the way round`);
  if (vlen(vsub(loop[0], loop[loop.length - 1])) < size * 1e-3) { loop.pop(); owner.pop(); }
  if (loop.length < 8) throw new Error('Its edges are too short to fill');
  const B = loop, ownerOf = (p, j) => chained[owner[j]].pc;
  const c3 = vmul(B.reduce(vadd, [0, 0, 0]), 1 / B.length), geomCache = new Map();
  const conds = B.map((p, j) => {
    const pc = ownerOf(p, j), kind = (f.conds || {})[pc.key] || 'contact'; if (kind === 'contact') return null;
    if (!pc.faces.length) throw new Error(`${X.label(pc.key)} is a curve, not an edge of a face: it can only be Contact`);
    const te = vnorm(vsub(B[(j + 1) % B.length], B[(j - 1 + B.length) % B.length]));
    let best = null;
    for (const name of pc.faces) {
      let g = geomCache.get(name); if (!g) { g = faceGeom(X, f, i, name); geomCache.set(name, g); }
      const e = g.ev(p); let m = vnorm(vcross(e.n, te)); if (vdot(m, vsub(g.c, p)) > 0) m = vmul(m, -1); // away from the face
      const score = vdot(m, vsub(c3, p));
      if (!best || score > best.score) best = { score, m, e, g, name };
    }
    if (kind === 'curvature' && !best.g.g2) throw new Error(`Curvature (G2) needs a flat or round face or a surface feature: ${X.label(best.name)} allows Tangent only`);
    return { m: best.m, n: best.e.n, kn: kind === 'curvature' ? best.e.kn(best.m) : 0, g2: kind === 'curvature' };
  });
  const pts = (f.points || []).filter(p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite));
  const fp = NB.fillPatch(B, conds, { points: pts });
  const polys = []; for (const [a, b, c] of fp.T) pushPoly(polys, [fp.P[a], fp.P[b], fp.P[c]], `${f.id}:surf`);
  if (volumeOfOpen(polys, fp.plane.n) < 0) polys.forEach(p => p.flip());
  // exact: with Contact only, OpenCASCADE's plate fills the very edges through the constraint points; with Tangent
  // or Curvature it is one B-spline fitted to this solution over its layout and trimmed by the boundary there
  // (its edges then follow the model's edges to within the fit, which is reported)
  X.sheets().push({ id: f.id, name: f.name, polys, plate: { rings: fp.rings } });
  const step = { fid: f.id, op: 'sheet', as: f.id, kind: 'fill', edges: chained.map(({ pc }) => pc.x), points: pts };
  X.R.fill = { order: fp.order, rings: fp.K };
  if (conds.some(Boolean)) {
    const ft = NB.fitFill(fp); step.fit = { surf: NB.toKernel(ft.surf), trim: ft.trim };
    X.R.fill.fit = { rms: ft.rms, max: ft.max, edge: ft.edge };
  }
  X.plan.push(step);
  if (f.solid) { // close a gap: knit with the surfaces whose edges it fills, into a solid
    const ids = [...new Set(pieces.filter(pc => pc.sheet).map(pc => pc.sheet))];
    if (!ids.length) { X.R.warn = 'Make a solid needs edges of surfaces around the gap'; return; }
    // and every other surface joined to them edge to edge (the other caps of a tube, say)
    const tol = sizeOfPolys(X.sheetOf(ids[0]).polys) * 1e-7, vk = v => v.map(x => Math.round(x / tol)).join(','), ek = ([a, b]) => [vk(a), vk(b)].sort().join('|');
    const parts = [...ids.map(X.sheetOf), X.sheetOf(f.id)];
    for (let grew = true; grew;) {
      grew = false; const open = new Set(parts.flatMap(s => openEdges(s.polys).map(ek)));
      for (const s of X.sheets()) if (!parts.includes(s) && openEdges(s.polys).some(e => open.has(ek(e)))) { parts.push(s); grew = true; }
    }
    const all = orientPolys([].concat(...parts.map(s => s.polys.map(p => p.clone()))));
    if (openEdges(all).length) { X.R.warn = 'The surfaces and the fill do not close up yet: left as surfaces'; return; }
    if (volumeOf(all) < 0) all.forEach(p => p.flip());
    X.setSheets(X.sheets().filter(s => !parts.includes(s)));
    X.apply(f.id, 'add', { polys: all, meta: {}, plan: [] }, { newBody: true });
    X.plan.push({ fid: f.id, op: 'knit', sheets: parts.map(s => s.id), as: f.id, solid: true });
    X.R.closed = true;
  }
}
const volumeOfOpen = (polys, n) => polys.reduce((a, p) => a + vdot(p.pl.n, n), 0); // which way an open patch faces
function surfFreeform(f, i, X) {
  surfNeedNB();
  const o = { nu: Math.max(3, Math.min(16, f.nu | 0 || 6)), nv: Math.max(3, Math.min(16, f.nv | 0 || 6)), deg: Math.max(1, Math.min(5, f.deg | 0 || 3)), moves: f.moves || {}, sym: f.sym || 'none', smooth: +f.smooth || 0 };
  let base;
  if (f.sheet) {
    const src = X.sheetOf(f.sheet); if (!src.nurbs) throw new Error(`${src.name} is not a B-spline surface: start from a plane, a face or a boundary, fill or freeform surface`);
    base = src.nurbs; X.setSheets(X.sheets().filter(s => s !== src)); // it replaces the surface it reshapes
  } else if (f.net && Array.isArray(f.net.ctrl) && f.net.ctrl.length > 1) {
    base = f.net; // a net stored with the feature: a B-spline fitted to a scan (planform-scan.js)
  } else {
    const F = X.plane(f, i, f.base || 'XY'); if (!F) throw new Error('Pick a plane or a flat face to start from');
    const fi = faceInfo(X.allFaces(), f.base), c = fi && fi.flat ? fi.centroid : F.o, w = +f.w > 0 ? +f.w : 100, h = +f.h > 0 ? +f.h : 60;
    base = { o: vadd(c, vmul(F.n, +f.offset || 0)), ex: F.u, ey: F.v, w, h };
  }
  const s = NB.freeform(base, o);
  pushSurf(X, f, s, Math.min(X.seg, 48), Math.min(X.seg, 48));
  // the net for the overlay, and handles on the active control point (X, Y, Z of its move)
  X.R.net = s.ctrl.map(r => r.map(p => p.slice()));
  const m = /^(\d+),(\d+)$/.exec(f.active || '');
  if (m && s.ctrl[+m[1]] && s.ctrl[+m[1]][+m[2]]) {
    const P = s.ctrl[+m[1]][+m[2]], mv = (f.moves || {})[f.active] || [0, 0, 0];
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]].forEach((d, a) => X.handle(X.R, `mv:${f.active}:${a}`, P, d, 1, mv[a] || 0, -1e9));
  }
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
  const fx = [...(f.faces2 || []), f.side1, f.center, f.side2, f.hold].filter(x => typeof x === 'string' && x).flatMap(ids); // track O fillets
  return new Set([...fx, f.sketch, f.path, f.guide, f.sheet, f.main, ...(f.features || []), ...(f.bodies || []), ...(f.curves || []), ...(f.sections || []), ...(f.sheets || []), ...(f.tools || []).map(own),
    f.support && own(f.support.face), f.support && f.support.datum, own(f.face), own(f.upto), typeof f.neutral === 'string' && !PLANES[f.neutral] ? own(f.neutral) : null, ...(f.faces || []).map(own),
    ...(f.edges || []).flatMap(ids), ...[f.a, f.b, f.ref, f.edge, f.point, f.axis, f.plane, f.dir, f.dir2, f.origin, f.x, f.z].flatMap(ids), ...(f.points || []).flatMap(ids), ...(f.planes || []).flatMap(ids),
    ...(f.ext || []).filter(x => x.kind === 'edge' || x.kind === 'face').flatMap(x => ids(x.key)),
    ...[f.start && f.start.face, f.end && f.end.face, f.base].flatMap(ids),
    ...(f.sk3 ? (f.sk3.cons || []).filter(c => c.ref && !/^(XY|YZ|ZX|XZ)$/.test(c.ref)).map(c => own(c.ref)) : [])].filter(Boolean)); // Track Q: planes of a 3D sketch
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
const FILLET = () => { const M = typeof module === 'object' && module.exports ? require('./planform-fillet.js') : globalThis.PlanformFillet; if (!M || !M.feature) throw new Error('planform-fillet.js is not loaded'); return M; };
// the shape tools live in planform-shape.js and borrow these internals
const SHAPE = () => { const S = typeof module === 'object' && module.exports ? require('./planform-shape.js') : globalThis.PlanformShape; if (!S || !S.run) throw new Error('planform-shape.js is not loaded'); return S; };
const SHAPE_K = { mkPoly, pushPoly, csgUnion, csgSubtract, csgIntersect, volumeOf, faceInfo, faceRef, sizeOfPolys, boxOf, boxSolid, offsetCopy, capTris, at3, curves3, lineLoop, extrudeTool, frameOfPlane, label: (b, n) => label(b, n) };
const S3 = () => { const M = typeof module === 'object' && module.exports ? require('./planform-sketch3d.js') : globalThis.PlanformSketch3D; if (!M || !M.build) throw new Error('planform-sketch3d.js is not loaded'); return M; }; // Track Q
const STD = () => { const S = typeof module === 'object' && module.exports ? require('./planform-standards.js') : globalThis.PlanformStandards; if (!S || !S.threadSpec) throw new Error('planform-standards.js is not loaded'); return S; };

// a feature and everything after it that depends on it (directly or through other features)
// the name of each triangle's face, for triangles that show the body r = rebuild(...). The browser's own mesh has them
// already; an exact mesh (groups: its faces, as { start, count } in triangles) takes them from the browser's mesh
// under it: a few points of each face vote for the nearest browser face that looks the same way.
function faceTags(r, P, groups) {
  if (!groups) return P.length === r.soup.length ? { faces: r.faces, faceOf: r.faceOf } : null;
  const S = r.soup, n = S.length / 9, B = new Float64Array(n * 6), N = new Array(n), V = (A, i) => [A[i], A[i + 1], A[i + 2]];
  const nrm = (a, b, c) => { const v = vcross(vsub(b, a), vsub(c, a)), l = vlen(v); return l > 1e-12 ? vmul(v, 1 / l) : null; };
  for (let t = 0; t < n; t++) {
    const i = t * 9; N[t] = nrm(V(S, i), V(S, i + 3), V(S, i + 6));
    for (let k = 0; k < 3; k++) { B[t * 6 + k] = Math.min(S[i + k], S[i + 3 + k], S[i + 6 + k]); B[t * 6 + 3 + k] = Math.max(S[i + k], S[i + 3 + k], S[i + 6 + k]); }
  }
  const segD = (p, a, b) => { const ab = vsub(b, a), L = vdot(ab, ab), t = L > 0 ? Math.max(0, Math.min(1, vdot(vsub(p, a), ab) / L)) : 0; return vlen(vsub(p, vadd(a, vmul(ab, t)))); };
  const triD = (p, t) => {
    const i = t * 9, a = V(S, i), b = V(S, i + 3), c = V(S, i + 6), m = N[t], h = vdot(vsub(p, a), m), q = vsub(p, vmul(m, h));
    const side = (u, v) => vdot(vcross(vsub(v, u), vsub(q, u)), m) >= 0;
    return side(a, b) && side(b, c) && side(c, a) ? Math.abs(h) : Math.min(segD(p, a, b), segD(p, b, c), segD(p, c, a));
  };
  const faceOf = new Array(P.length / 9).fill(-1);
  for (const g of groups) {
    const votes = new Map(), step = Math.max(1, Math.floor(g.count / 7));
    for (let j = g.start; j < g.start + g.count; j += step) {
      const a = V(P, j * 9), b = V(P, j * 9 + 3), c = V(P, j * 9 + 6), m = nrm(a, b, c); if (!m) continue;
      const p = vmul(vadd(vadd(a, b), c), 1 / 3); let best = -1, bd = Infinity;
      for (let t = 0; t < n; t++) {
        if (!N[t] || vdot(N[t], m) < 0.9) continue;
        let d2 = 0; for (let k = 0; k < 3; k++) { const e = Math.max(B[t * 6 + k] - p[k], p[k] - B[t * 6 + 3 + k], 0); d2 += e * e; }
        if (d2 >= bd * bd) continue;
        const d = triD(p, t); if (d < bd) { bd = d; best = t; }
      }
      if (best >= 0) votes.set(r.faceOf[best], (votes.get(r.faceOf[best]) || 0) + 1);
    }
    let win = -1, w = 0; for (const [k, v] of votes) if (v > w) { w = v; win = k; }
    for (let j = g.start; j < g.start + g.count; j++) faceOf[j] = win;
  }
  return { faces: r.faces, faceOf };
}
function dependents(body, id) {
  const out = new Set([id]), R = new Map(body.features.map(f => [f.id, directRefs(f)]));
  for (let grew = true; grew;) { grew = false; for (const f of body.features) if (!out.has(f.id) && [...R.get(f.id)].some(r => out.has(r))) { out.add(f.id); grew = true; } }
  out.delete(id); return [...out];
}

// csg: the booleans themselves, for tools that cut world-space solids (planform-tooling.js)
return { csg: { mkPoly, union: csgUnion, subtract: csgSubtract, intersect: csgIntersect, volume: volumeOf, soup: L => soupOf(L).P, box: boxOf }, setFonts, fontsReady: () => !!FONTS, textEnts, formula, FEATURES, newFeature, emptySketch, rebuild, findEdges, faceInfo, profilesOf, solveSketch, frameOfPlane, frameOfFace, label, dependents, faceTags, isConstruction, offsetPolys, faceProfiles,
  directRefs, canMove, moveFeature, rollbackIndex, insertIndex, problems, outlineOnPlane, extLabel, canonDir, sheetBoundaries, checkContinuity };
});
