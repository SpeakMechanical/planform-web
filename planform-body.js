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
  let openLeft = 0;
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
    if (ch.pts.length > 3 && eq(ch.pts[0], ch.pts[ch.pts.length - 1])) { ch.pts.pop(); loops.push(ch); } else openLeft++;
  }
  const L = loops.map(l => Object.assign(l, { a: Math.abs(area2(l.pts)) })).filter(l => l.a > 1e-9).sort((a, b) => b.a - a.a);
  L.forEach((l, i) => { l.parent = -1; for (let j = 0; j < i; j++) if (insideRing(l.pts[0], L[j].pts)) l.parent = j; l.depth = l.parent < 0 ? 0 : L[l.parent].depth + 1; });
  const orient = (l, ccw) => { if ((area2(l.pts) > 0) === ccw) return { pts: l.pts, src: l.src, curves: l.curves }; const n = l.pts.length; return { pts: l.pts.slice().reverse(), src: l.pts.map((_, k) => l.src[(2 * n - 2 - k) % n]), curves: l.curves }; };
  const profiles = L.map((l, i) => ({ l, i })).filter(x => x.l.depth % 2 === 0).map(({ l, i }) => ({ outer: orient(l, true), holes: L.filter(h => h.parent === i).map(h => orient(h, false)) }));
  return { profiles, openLeft };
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
function revolveRings(prs, A, U, R, sweep, segPerTurn, fid, capNames, metaOf) {
  const full = Math.abs(sweep) >= TAU - 1e-9, nseg = Math.max(full ? 8 : 2, Math.ceil(segPerTurn * Math.abs(sweep) / TAU));
  const W = vcross(U, R), polys = [], meta = {};
  const at = (p, phi) => { const c = Math.cos(phi), s = Math.sin(phi); return [A[0] + p[0] * U[0] + p[1] * (R[0] * c + W[0] * s), A[1] + p[0] * U[1] + p[1] * (R[1] * c + W[1] * s), A[2] + p[0] * U[2] + p[1] * (R[2] * c + W[2] * s)]; };
  const sg = sweep < 0 ? -1 : 1;
  for (const pr of prs) {
    for (const ring of [pr.outer, ...pr.holes]) {
      const n = ring.pts.length;
      for (let i = 0; i < n; i++) {
        const a = ring.pts[i], b = ring.pts[(i + 1) % n], nm = ring.names ? ring.names[i] : `${fid}:side:${ring.src[i]}`;
        for (let k = 0; k < nseg; k++) {
          const p0 = sweep * k / nseg, p1 = sweep * (k + 1) / nseg;
          const vs = [at(a, p0), at(b, p0), at(b, p1), at(a, p1)]; if (sg < 0) vs.reverse();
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

/* =================== rebuild =================== */
function label(body, name) { // a face or edge name in words, for messages: "Pad end", "PolarPattern copy 2 of Pocket side 1"
  const nm = id => { const f = body.features.find(x => x.id === id); return f ? f.name : id; };
  const face = n => { const m = /^([^#:]+)#(\d+):(.*)$/.exec(n); if (m) return `${nm(m[1])} copy ${m[2]} of ${face(m[3])}`; const [id, ...rest] = n.split(':'); return [nm(id), ...rest].join(' '); };
  const parts = String(name).split('|'); return parts.filter(p => !/^\d+$/.test(p)).map(face).join(' / ');
}
function rebuild(body, opts = {}) {
  const seg = Math.max(8, opts.seg || 64), feats = body.features || [];
  let polys = [], meta = {};
  const results = {}, sketches = {}, tools = {}, plan = [], order = new Map(feats.map((f, i) => [f.id, i]));
  const sizeOf = () => { if (!polys.length) return 1; const b = boxOf(polys); return Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) || 1; };
  const needSketch = (f, i) => {
    if (!f.sketch) throw new Error('Pick a sketch for it');
    const j = order.get(f.sketch); if (j === undefined) throw new Error('Its sketch was deleted');
    if (j > i) throw new Error(`Its sketch (${feats[j].name}) comes after it: move the sketch up`);
    if (feats[j].suppressed) throw new Error(`Its sketch (${feats[j].name}) is suppressed`);
    const s = sketches[f.sketch]; if (!s) throw new Error(`Its sketch (${feats[j].name}) failed`);
    if (!s.profiles.length) throw new Error(`${feats[j].name} has no closed profile`);
    return s;
  };
  const apply = (fid, op, tool) => {
    polys = op === 'cut' ? csgSubtract(polys, tool.polys) : csgUnion(polys, tool.polys);
    Object.assign(meta, tool.meta);
    for (const t of tool.plan) plan.push({ fid, op, tool: t });
  };
  for (let i = 0; i < feats.length; i++) {
    const f = feats[i], R = results[f.id] = { ok: true };
    if (f.suppressed) { R.suppressed = true; if (opts.upto === f.id) break; continue; }
    const before = polys;
    try {
      switch (f.type) {
        case 'sketch': {
          let F;
          const sup = f.support || { plane: 'XY' };
          if (sup.face) {
            const fi = faceInfo(polys, sup.face);
            if (!fi) throw new Error(`The face it was on (${label(body, sup.face)}) is gone. Pick another face or a plane`);
            if (!fi.flat) throw new Error(`The face it is on (${label(body, sup.face)}) is no longer flat`);
            F = frameOfFace(fi.plane); R.onFace = true;
          } else F = frameOfPlane(sup.plane || 'XY');
          if (f.offset) F = Object.assign({}, F, { o: vadd(F.o, vmul(F.n, f.offset)) });
          const sk = f.sk || emptySketch(), solved = solveSketch(sk), pr = profilesOf(solved.ents, sk.layers, seg);
          const info = new Map(); for (const e of solved.ents) if (e.t === 'circle' || e.t === 'arc') info.set(String(e.id), e);
          sketches[f.id] = { frame: F, profiles: pr.profiles, ents: solved.ents, info, status: solved.status, onFace: !!sup.face };
          R.sketch = { dof: solved.status.dof, profiles: pr.profiles.length, open: pr.openLeft, constraints: solved.status.count, redundant: solved.status.redundant };
          R.frame = F; R.wires = wiresOf(solved.ents, sk.layers, F, seg);
          if (!solved.status.ok) { R.ok = false; R.error = `Its constraints conflict (${solved.status.conflicts.length}): the sketch could not be solved`; }
          else if (pr.openLeft) R.warn = `${pr.openLeft} open outline${pr.openLeft > 1 ? 's' : ''} left out: close ${pr.openLeft > 1 ? 'them' : 'it'} to make a profile`;
          break;
        }
        case 'pad': case 'pocket': {
          const s = needSketch(f, i), L = +f.length, cut = f.type === 'pocket';
          if (!(L > 0) && !(cut && f.through)) throw new Error('The length must be more than 0');
          if (cut && !polys.length) throw new Error('There is no material to cut yet: pad first');
          let z0, z1;
          if (cut) {
            const len = f.through ? 2 * (sizeOf() + vlen(vsub(s.frame.o, boxOf(polys).slice(0, 3)))) : L, e = len * 1e-4 + 1e-4;
            [z0, z1] = f.reversed ? [-e, len] : [-len, e];
          } else {
            const back = s.onFace ? L * 1e-4 + 1e-4 : 0;
            [z0, z1] = f.midplane ? [-L / 2, L / 2] : f.reversed ? [-L, back] : [-back, L];
          }
          // start = the cap on the sketch plane, end = the far cap
          const names = (cut ? !f.reversed : !!f.reversed) ? [`${f.id}:end`, `${f.id}:start`] : [`${f.id}:start`, `${f.id}:end`];
          const tool = extrudeTool(s.profiles, s.frame, z0, z1, f.id, names, s.info);
          tools[f.id] = { op: cut ? 'cut' : 'add', tool };
          apply(f.id, cut ? 'cut' : 'add', tool);
          break;
        }
        case 'revolution': case 'groove': {
          const s = needSketch(f, i), cut = f.type === 'groove';
          if (cut && !polys.length) throw new Error('There is no material to cut yet: add some first');
          const tool = revolveTool(s.profiles, s.frame, f.axis, s.ents, +f.angle || 360, !!f.reversed, f.id, seg);
          tools[f.id] = { op: cut ? 'cut' : 'add', tool };
          apply(f.id, cut ? 'cut' : 'add', tool);
          break;
        }
        case 'fillet': case 'chamfer': {
          const size = +(f.type === 'fillet' ? f.r : f.d);
          if (!(size > 0)) throw new Error(`The ${f.type === 'fillet' ? 'radius' : 'size'} must be more than 0`);
          if (!f.edges || !f.edges.length) throw new Error('Pick the edges to ' + (f.type === 'fillet' ? 'round' : 'bevel'));
          const edges = findEdges(polys), byKey = new Map(edges.map(e => [e.key, e]));
          const missing = f.edges.filter(k => !byKey.has(k));
          if (missing.length) throw new Error(`${missing.length === f.edges.length ? 'Its edges are' : missing.length + ' of its edges are'} gone: ${missing.map(k => label(body, k)).join('; ')}. Pick them again`);
          const step = { fid: f.id, op: f.type, size, edges: [] }; let skipped = 0;
          const cuts = [], adds = [];
          for (const k of f.edges) {
            const e = byKey.get(k); step.edges.push({ key: k, p: e.mid, a: e.a, b: e.b });
            try { const t = edgeTool(e, polys, meta, size, f.type === 'fillet', f.id, seg); (t.convex ? cuts : adds).push(...t.polys); }
            catch (err) { skipped++; R.warn = `Mesh preview: ${err.message}`; }
          }
          if (cuts.length) polys = csgSubtract(polys, cuts);
          if (adds.length) polys = csgUnion(polys, adds);
          plan.push(step);
          if (skipped === f.edges.length && !opts.exact) throw new Error(R.warn.replace('Mesh preview: ', ''));
          break;
        }
        case 'linear': case 'polar': case 'mirror': {
          const ids = (f.features || []).filter(Boolean);
          if (!ids.length) throw new Error('Pick the features to ' + (f.type === 'mirror' ? 'mirror' : 'repeat'));
          let Ms = [];
          if (f.type === 'linear') {
            const n = Math.max(1, Math.floor(+f.count || 1)), d = vecOf(f.dir || 'X', 'The direction');
            if (n < 2) throw new Error('It needs at least 2 occurrences');
            for (let k = 1; k < n; k++) Ms.push(translate(vmul(d, (+f.length || 0) * k / (n - 1))));
          } else if (f.type === 'polar') {
            const n = Math.max(1, Math.floor(+f.count || 1)), d = vecOf(f.axis || 'Z', 'The axis'), ang = (+f.angle || 360) * D2R;
            if (n < 2) throw new Error('It needs at least 2 occurrences');
            const stepA = Math.abs(ang) >= TAU - 1e-9 ? ang / n : ang / (n - 1);
            for (let k = 1; k < n; k++) Ms.push(rotateAbout(f.origin || [0, 0, 0], d, stepA * k));
          } else {
            const nrm = { XY: [0, 0, 1], XZ: [0, 1, 0], YZ: [1, 0, 0] }[f.plane] || vecOf(f.plane, 'The mirror plane');
            Ms = [reflectIn(f.origin || [0, 0, 0], nrm)];
          }
          for (const id of ids) {
            const j = order.get(id), src = feats[j];
            if (j === undefined) throw new Error('One of its features was deleted');
            if (j > i) throw new Error(`${src.name} comes after it: move it up`);
            if (!tools[id]) throw new Error(src.suppressed ? `${src.name} is suppressed` : !(FEATURES[src.type].adds || FEATURES[src.type].cuts) ? `${src.name} is not a pad, pocket, revolution or groove` : `${src.name} failed`);
          }
          const all = { add: { polys: [], meta: {}, plan: [] }, cut: { polys: [], meta: {}, plan: [] } };
          Ms.forEach((M, k) => { for (const id of ids) { const T = tools[id], t = transformTool(T.tool, M, `${f.id}#${k + 1}:`); const a = all[T.op]; a.polys.push(...t.polys); Object.assign(a.meta, t.meta); a.plan.push(...t.plan); } });
          // the copies of each kind go in at once; the features they copy keep their order (adds first, as listed)
          for (const op of ['add', 'cut']) if (all[op].polys.length) apply(f.id, op, all[op]);
          break;
        }
        default: throw new Error(`Unknown feature type ${f.type}`);
      }
    } catch (err) {
      polys = before; R.ok = false; R.error = err.message;
    }
    R.volume = volumeOf(polys);
    if (opts.upto === f.id) break;
  }
  const soup = soupOf(polys), names = [...new Set(soup.T)], ix = new Map(names.map((n, k) => [n, k]));
  return {
    soup: soup.P, faceOf: soup.T.map(t => ix.get(t)), faces: names, results, sketches, plan, meta,
    volume: volumeOf(polys), edges: opts.edges === false ? [] : findEdges(polys).map(e => ({ key: e.key, a: e.a, b: e.b, pts: e.pts, closed: e.closed, mid: e.mid })),
    polys,
  };
}

// a feature and everything after it that depends on it (directly or through other features)
function dependents(body, id) {
  const out = new Set([id]);
  const refs = f => [f.sketch, ...(f.features || []), f.support && f.support.face && f.support.face.split(/[:#]/)[0], ...(f.edges || []).flatMap(k => k.split('|').map(n => n.split(/[:#]/)[0]))];
  for (let grew = true; grew;) { grew = false; for (const f of body.features) if (!out.has(f.id) && refs(f).some(r => r && out.has(r))) { out.add(f.id); grew = true; } }
  out.delete(id); return [...out];
}

return { FEATURES, newFeature, emptySketch, rebuild, findEdges, faceInfo, profilesOf, solveSketch, frameOfPlane, frameOfFace, label, dependents, isConstruction };
});
