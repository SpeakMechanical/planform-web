// Planform Shape: the SolidWorks-style shape tools of Part Design (planform-body.js calls run() for them).
//   splitline  splits faces in two: by a sketch projected onto them, by a plane, or along the silhouette seen
//              along a pull direction. The new faces get their own names, so a later draft, fillet or
//              appearance can pick them. Exact: gmsh occ.fragment (kernel.py, _shape_split)
//   wrap       a sketch wrapped onto a cylinder, cone or flat face as an emboss, a deboss or a scribe (a split
//              line). The face is unrolled: a sketch point's distance across the axis becomes arc length on the
//              face and its distance along the axis stays. Exact: the unrolled outline is drawn in the face's
//              own (u, v) parameter space, trimmed out of the face and out of an offset copy of it, and the two
//              are joined by addThruSections (kernel.py, _shape_wrap)
//   indent     a tool body pressed into a target body: the target grows a wall t thick around the tool (inside
//              its own box grown by t + c) and the tool, grown by the clearance c, is cut out of it
//   flex       bend, twist, taper or stretch between two trim planes across the flex axis of a triad
//   deform     pull a point (with a radius of influence), or move one curve onto another
// OpenCASCADE has no exact flex, deform or offset-with-clearance, so those come out FACETED: in EXACT the
// triangles are sewn into a closed solid (addSurfaceLoop with sewing, addVolume), so booleans, STEP and
// drawings still work. Indent with no clearance is exact (addThickSolid).
// The maths is plain functions on [x, y, z] arrays, tested on its own (planform-shape.test.js); run() gets the
// body's internals (polygons, CSG, sketches) from planform-body.js through `io`.
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformShape = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const TAU = Math.PI * 2, D2R = Math.PI / 180;
const vadd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vmul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vcross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const vlen = a => Math.hypot(a[0], a[1], a[2]);
const vnorm = a => { const L = vlen(a) || 1; return [a[0] / L, a[1] / L, a[2] / L]; };
const vlerp = (a, b, t) => a.map((x, k) => x + (b[k] - x) * t);
const dist = (a, b) => Math.hypot(...a.map((x, k) => x - b[k]));
const clamp01 = t => t < 0 ? 0 : t > 1 ? 1 : t;
const AXES = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] };
function dirOf(d, what) {
  if (Array.isArray(d) && d.length === 3 && d.every(Number.isFinite) && vlen(d) > 1e-12) return vnorm(d);
  const m = /^(-?)([XYZ])$/.exec(String(d || '')); if (!m) throw new Error(`${what} must be X, Y, Z, -X, -Y or -Z`);
  return vmul(AXES[m[2]], m[1] ? -1 : 1);
}
const area2 = r => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
const inRing = (pt, r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i], b = r[j]; if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < (b[0] - a[0]) * (pt[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
// inside one of the profiles (outer ring, minus its holes)
const inProfiles = (pt, prs) => prs.some(p => inRing(pt, p.outer) && !p.holes.some(h => inRing(pt, h)));

/* =================== an indexed triangle mesh: welding, T-junctions, conforming refinement =================== */
// { V: [[x, y, z]], T: [[a, b, c, tag]] }, built from the body's polygons. CSG output has T-junctions (a vertex of
// one polygon in the middle of its neighbour's edge); they are split away here, so a deformed mesh stays closed.
function toMesh(polys, size) {
  const tol = (size || 100) * 1e-7, key = v => v.map(x => Math.round(x / tol)).join(','), V = [], ix = new Map();
  const vid = v => { const k = key(v); let i = ix.get(k); if (i === undefined) { i = V.length; V.push(v.slice()); ix.set(k, i); } return i; };
  const P = [];
  for (const p of polys) {
    const L = []; for (const v of p.vs) { const i = vid(v); if (L[L.length - 1] !== i) L.push(i); }
    while (L.length > 1 && L[0] === L[L.length - 1]) L.pop();
    if (L.length >= 3) P.push({ L, tag: p.tag });
  }
  // vertices lying inside another polygon's edge: a grid walked along each edge
  const h = (size || 100) / 48, cell = v => v.map(x => Math.floor(x / h)), G = new Map();
  V.forEach((v, i) => { const c = cell(v).join(','); let l = G.get(c); if (!l) G.set(c, l = []); l.push(i); });
  const near = (a, b) => {
    const A = V[a], B = V[b], d = vsub(B, A), L2 = vdot(d, d), L = Math.sqrt(L2); if (L < tol) return [];
    const seen = new Set(), out = [], steps = Math.ceil(L / h) + 1;
    for (let s = 0; s <= steps; s++) {
      const c = cell(vlerp(A, B, s / steps));
      for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) for (const i of G.get(`${c[0] + x},${c[1] + y},${c[2] + z}`) || []) {
        if (i === a || i === b || seen.has(i)) continue; seen.add(i);
        const t = vdot(vsub(V[i], A), d) / L2; if (t <= 1e-9 || t >= 1 - 1e-9) continue;
        if (dist(V[i], vadd(A, vmul(d, t))) < tol * 20) out.push([t, i]);
      }
    }
    return out.sort((p, q) => p[0] - q[0]).map(x => x[1]);
  };
  const T = [];
  for (const { L, tag } of P) {
    const R = []; let inserted = false;
    for (let k = 0; k < L.length; k++) { R.push(L[k]); const mid = near(L[k], L[(k + 1) % L.length]); if (mid.length) inserted = true; R.push(...mid); }
    const collinear = R.some((v, k) => vlen(vcross(vsub(V[R[(k + 1) % R.length]], V[v]), vsub(V[R[(k + R.length - 1) % R.length]], V[v]))) < tol * tol * 100);
    if (R.length === 3) T.push([R[0], R[1], R[2], tag]);
    else if (!inserted && !collinear) for (let k = 1; k + 1 < R.length; k++) T.push([R[0], R[k], R[k + 1], tag]);
    else { // a fan from the centre keeps every boundary piece an edge of its own
      const c = V.length; V.push(vmul(R.reduce((s, i) => vadd(s, V[i]), [0, 0, 0]), 1 / R.length));
      for (let k = 0; k < R.length; k++) T.push([c, R[k], R[(k + 1) % R.length], tag]);
    }
  }
  return { V, T, tol };
}
// split edges until splitAt(a, b) (a < b) returns null for all of them. It returns a new point or the index of
// an existing vertex. Every triangle on a split edge is split with it, so the mesh stays conforming.
function refine(M, splitAt, maxPass = 40) {
  for (let pass = 0; pass < maxPass; pass++) {
    const mid = new Map(); let any = false;
    for (const t of M.T) for (let k = 0; k < 3; k++) {
      const a = Math.min(t[k], t[(k + 1) % 3]), b = Math.max(t[k], t[(k + 1) % 3]), key = a + ',' + b;
      if (mid.has(key)) continue;
      const q = splitAt(a, b); let m = -1;
      if (typeof q === 'number') m = q; else if (q) { m = M.V.length; M.V.push(q); }
      mid.set(key, m); if (m >= 0) any = true;
    }
    if (!any) return M;
    const T = [];
    for (const t of M.T) {
      const ms = [0, 1, 2].map(k => mid.get(Math.min(t[k], t[(k + 1) % 3]) + ',' + Math.max(t[k], t[(k + 1) % 3])));
      const n = ms.filter(m => m >= 0).length, tag = t[3];
      if (!n) { T.push(t); continue; }
      if (n === 3) { const [m0, m1, m2] = ms; T.push([t[0], m0, m2, tag], [m0, t[1], m1, tag], [m2, m1, t[2], tag], [m0, m1, m2, tag]); continue; }
      // rotate so that edge 0 (v0 v1) is split and, with two splits, edge 2 (v2 v0) is the one left
      let r = 0; if (n === 1) r = ms.findIndex(m => m >= 0); else r = (ms.findIndex(m => m < 0) + 1) % 3;
      const v = [t[r], t[(r + 1) % 3], t[(r + 2) % 3]], m = [ms[r], ms[(r + 1) % 3]];
      if (n === 1) T.push([v[0], m[0], v[2], tag], [m[0], v[1], v[2], tag]);
      else T.push([v[0], m[0], m[1], tag], [m[0], v[1], m[1], tag], [v[0], m[1], v[2], tag]);
    }
    M.T = T;
  }
  return M;
}
const meshVolume = M => M.T.reduce((s, [a, b, c]) => s + vdot(M.V[a], vcross(M.V[b], M.V[c])), 0) / 6;
// the closest point of triangle abc to p, with its barycentric weights (Ericson, Real-Time Collision Detection 5.1.5)
function closestOnTri(p, a, b, c) {
  const ab = vsub(b, a), ac = vsub(c, a), ap = vsub(p, a), d1 = vdot(ab, ap), d2 = vdot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return { q: a, w: [1, 0, 0] };
  const bp = vsub(p, b), d3 = vdot(ab, bp), d4 = vdot(ac, bp); if (d3 >= 0 && d4 <= d3) return { q: b, w: [0, 1, 0] };
  const vc = d1 * d4 - d3 * d2; if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return { q: vadd(a, vmul(ab, v)), w: [1 - v, v, 0] }; }
  const cp = vsub(p, c), d5 = vdot(ab, cp), d6 = vdot(ac, cp); if (d6 >= 0 && d5 <= d6) return { q: c, w: [0, 0, 1] };
  const vb = d5 * d2 - d1 * d6; if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return { q: vadd(a, vmul(ac, w)), w: [1 - w, 0, w] }; }
  const va = d3 * d6 - d5 * d4; if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); return { q: vadd(b, vmul(vsub(c, b), w)), w: [0, 1 - w, w] }; }
  const den = 1 / (va + vb + vc), v = vb * den, w = vc * den; return { q: vadd(a, vadd(vmul(ab, v), vmul(ac, w))), w: [1 - v - w, v, w] };
}
// put a vertex of the mesh at the point of its surface nearest p; returns its index and how far p was off
function insertPoint(M, p) {
  let best = null;
  M.T.forEach((t, k) => { const r = closestOnTri(p, M.V[t[0]], M.V[t[1]], M.V[t[2]]), d = dist(r.q, p); if (!best || d < best.d) best = { k, d, r }; });
  if (!best) throw new Error('There is no surface to pick');
  const t = M.T[best.k], w = best.r.w, eps = 1e-9;
  const corner = w.findIndex(x => x > 1 - eps); if (corner >= 0) return { i: t[corner], off: best.d };
  const i = M.V.length; M.V.push(best.r.q);
  const zero = w.findIndex(x => x < eps);
  if (zero < 0) { M.T.splice(best.k, 1, [t[0], t[1], i, t[3]], [t[1], t[2], i, t[3]], [t[2], t[0], i, t[3]]); return { i, off: best.d }; }
  const a = t[(zero + 1) % 3], b = t[(zero + 2) % 3], lo = Math.min(a, b), hi = Math.max(a, b);
  refine(M, (x, y) => x === lo && y === hi ? i : null, 1);
  return { i, off: best.d };
}
// the mesh as the body's polygons again (triangles with their face names)
function fromMesh(M, K) { const out = []; for (const [a, b, c, tag] of M.T) { const q = K.mkPoly([M.V[a], M.V[b], M.V[c]], tag); if (q) out.push(q); } return out; }
// a closed triangle solid for the kernel to sew (kernel.py, op 'faceted'): points rounded to 1e-6 mm, welded
function facetedOf(id, polys) {
  const pts = [], tris = [], ix = new Map(), r6 = x => Math.round(x * 1e6) / 1e6;
  const vid = v => { const q = v.map(r6), k = q.join(','); let i = ix.get(k); if (i === undefined) { i = pts.length / 3; pts.push(...q); ix.set(k, i); } return i; };
  for (const p of polys) for (let k = 1; k + 1 < p.vs.length; k++) { const t = [vid(p.vs[0]), vid(p.vs[k]), vid(p.vs[k + 1])]; if (t[0] !== t[1] && t[1] !== t[2] && t[0] !== t[2]) tris.push(...t); }
  return { id, pts, tris };
}

/* =================== cutting polygons: by planes, or by lines in a 2D image of them =================== */
// a piece is { v3: 3D points, v2: their 2D images or null }; g(v3, v2) is a signed value: the piece is cut where it is 0
function cutPiece(pc, g, eps) {
  const val = pc.v3.map((v, k) => g(v, pc.v2 && pc.v2[k]));
  if (val.every(x => x >= -eps)) return [pc, null]; if (val.every(x => x <= eps)) return [null, pc];
  const F = { v3: [], v2: pc.v2 ? [] : null }, B = { v3: [], v2: pc.v2 ? [] : null }, n = val.length;
  const put = (P, k) => { P.v3.push(pc.v3[k]); if (P.v2) P.v2.push(pc.v2[k]); };
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, a = val[i], b = val[j];
    if (a >= -eps) put(F, i); if (a <= eps) put(B, i);
    if ((a > eps && b < -eps) || (a < -eps && b > eps)) {
      const t = a / (a - b), v3 = vlerp(pc.v3[i], pc.v3[j], t), v2 = pc.v2 && vlerp(pc.v2[i], pc.v2[j], t);
      F.v3.push(v3); B.v3.push(v3.slice()); if (pc.v2) { F.v2.push(v2); B.v2.push(v2.slice()); }
    }
  }
  return [F.v3.length >= 3 ? F : null, B.v3.length >= 3 ? B : null];
}
// cut a polygon by every 2D segment whose box meets its image, and sort the pieces in or out of the profiles
function cutByProfiles(v3, v2, prs, eps) {
  const lo = [Math.min(...v2.map(p => p[0])), Math.min(...v2.map(p => p[1]))], hi = [Math.max(...v2.map(p => p[0])), Math.max(...v2.map(p => p[1]))];
  let pieces = [{ v3, v2 }];
  for (const pr of prs) for (const r of [pr.outer, ...pr.holes]) for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length];
    if (Math.max(a[0], b[0]) < lo[0] - eps || Math.min(a[0], b[0]) > hi[0] + eps || Math.max(a[1], b[1]) < lo[1] - eps || Math.min(a[1], b[1]) > hi[1] + eps) continue;
    const d = [b[0] - a[0], b[1] - a[1]], L = Math.hypot(d[0], d[1]); if (L < 1e-12) continue;
    const g = (_, p) => ((p[0] - a[0]) * d[1] - (p[1] - a[1]) * d[0]) / L;
    pieces = pieces.flatMap(pc => cutPiece(pc, g, eps).filter(Boolean));
  }
  return pieces.map(pc => { const c = pc.v2.reduce((s, p) => [s[0] + p[0] / pc.v2.length, s[1] + p[1] / pc.v2.length], [0, 0]); return { v3: pc.v3, inside: inProfiles(c, prs) }; });
}
// a face split: polygons of the named faces are cut; where a face ends up with pieces on both sides, the pieces
// on the "in" side are renamed <fid>:<face>. Returns the new polygon list and the faces it split.
function splitFaces(polys, faces, fid, K, cut) {
  const want = faces && faces.length ? new Set(faces) : null, by = new Map(), keep = [];
  for (const p of polys) { if (want && !want.has(p.tag)) { keep.push(p); continue; } let l = by.get(p.tag); if (!l) by.set(p.tag, l = []); l.push(p); }
  const split = [], wires = [];
  for (const [tag, L] of by) {
    const pieces = L.flatMap(p => cut(p));
    if (!pieces.some(x => x.inside) || pieces.every(x => x.inside)) { keep.push(...L); continue; }
    split.push(tag);
    const newTag = `${fid}:${tag}`, ins = [], outs = [];
    for (const pc of pieces) { const q = K.mkPoly(pc.v3, pc.inside ? newTag : tag); if (q) { keep.push(q); (pc.inside ? ins : outs).push(q); } }
    wires.push(...sharedEdges(ins, outs));
  }
  return { polys: keep, split, wires };
}
// the edges a set of polygons shares with another (the split line itself), as 2-point wires
function sharedEdges(A, B) {
  const r = v => v.map(x => Math.round(x * 1e6)).join(','), E = new Set(), out = [];
  for (const p of B) for (let i = 0; i < p.vs.length; i++) E.add(r(p.vs[i]) + '|' + r(p.vs[(i + 1) % p.vs.length]));
  for (const p of A) for (let i = 0; i < p.vs.length; i++) { const a = p.vs[i], b = p.vs[(i + 1) % p.vs.length]; if (E.has(r(b) + '|' + r(a))) out.push({ pts: [a, b], construction: false }); }
  return out;
}

/* =================== unrolling: a sketch onto a cylinder, a cone or a plane =================== */
// fit the face a wrap goes onto. Flat: its plane. Round: meta (cyl from the sketch circle) or a fit to the mesh:
// every facet normal of a surface of revolution with straight generators makes the same angle with the axis, and
// every normal line meets the axis; the vertices then give radius against height (a cylinder or a cone).
function fitSurface(polys, metaCyl) {
  const n0 = polys[0].pl.n;
  if (polys.every(p => vdot(p.pl.n, n0) > 1 - 1e-7)) return { kind: 'plane', n: n0.slice(), w: polys[0].pl.w };
  if (metaCyl && metaCyl.kind === 'cyl') return { kind: 'cyl', o: metaCyl.o.slice(), U: vnorm(metaCyl.d), r: metaCyl.r };
  const N = polys.map(p => p.pl.n), C = polys.map(p => vmul(p.vs.reduce((s, v) => vadd(s, v), [0, 0, 0]), 1 / p.vs.length));
  let U = null, best = 0;
  for (let i = 1; i < N.length; i++) for (const j of [Math.floor(N.length / 3), Math.floor(2 * N.length / 3)]) {
    const c = vcross(vsub(N[i], N[0]), vsub(N[j], N[0])), L = vlen(c); if (L > best) { best = L; U = c; }
  }
  if (!U || best < 1e-9) throw new Error('The face is neither flat, a cylinder nor a cone');
  U = vnorm(U);
  const pts = [];
  for (let i = 0; i < N.length; i++) { // closest approach of two normal lines: a point on the axis
    const j = (i + Math.max(1, Math.floor(N.length / 4))) % N.length, w0 = vsub(C[i], C[j]), b = vdot(N[i], N[j]), den = 1 - b * b;
    if (den < 1e-6) continue;
    const s = (b * vdot(N[j], w0) - vdot(N[i], w0)) / den, t = (vdot(N[j], w0) - b * vdot(N[i], w0)) / den;
    pts.push(vmul(vadd(vadd(C[i], vmul(N[i], s)), vadd(C[j], vmul(N[j], t))), 0.5));
  }
  if (!pts.length) throw new Error('The face is neither flat, a cylinder nor a cone');
  let o = vmul(pts.reduce((s, p) => vadd(s, p), [0, 0, 0]), 1 / pts.length); o = vsub(o, vmul(U, vdot(o, U)));
  const zr = []; for (const p of polys) for (const v of p.vs) { const q = vsub(v, o), z = vdot(q, U); zr.push([z, vlen(vsub(q, vmul(U, z)))]); }
  const n = zr.length, mz = zr.reduce((s, x) => s + x[0], 0) / n, mr = zr.reduce((s, x) => s + x[1], 0) / n;
  const szz = zr.reduce((s, x) => s + (x[0] - mz) ** 2, 0), szr = zr.reduce((s, x) => s + (x[0] - mz) * (x[1] - mr), 0), slope = szz > 1e-12 ? szr / szz : 0;
  if (Math.abs(slope) < 1e-4) return { kind: 'cyl', o, U, r: mr };
  if (slope < 0) { U = vmul(U, -1); } // the cone opens along U
  const a = Math.abs(slope), zApex = slope > 0 ? mz - mr / slope : -(mz - mr / slope);
  return { kind: 'cone', A: vadd(o, vmul(U, zApex)), U, alpha: Math.atan(a) };
}
// the unrolling of surface S for a sketch with frame F: dev(P) a 3D point to developed (X, Y); at(X, Y, dh) a
// developed point back on the surface, dh off it along its normal. X runs across the axis (arc length), Y along it.
function unroller(S, F) {
  if (S.kind === 'plane') {
    const n = S.n, o = vsub(F.o, vmul(n, vdot(F.o, n) - S.w)), u0 = vsub(F.u, vmul(n, vdot(F.u, n)));
    if (vlen(u0) < 1e-6) throw new Error('The sketch is square to the face: put it on a plane parallel to the face');
    const u = vnorm(u0), v = vcross(n, u);
    return Object.assign({}, S, { o, e: u, W: v, dev: P => { const q = vsub(P, o); return [vdot(q, u), vdot(q, v)]; }, at: (X, Y, dh) => vadd(vadd(o, vmul(u, X)), vadd(vmul(v, Y), vmul(n, dh))) });
  }
  const U = S.U, base = S.kind === 'cyl' ? S.o : S.A, p0 = vsub(F.n, vmul(U, vdot(F.n, U)));
  if (vlen(p0) < 1e-6) throw new Error('The sketch plane is square to the axis: put the sketch on a plane parallel to it');
  let e = vnorm(p0); const side = vdot(vsub(F.o, base), e); if (side < -1e-9) e = vmul(e, -1);
  const W = vcross(U, e), radial = th => vadd(vmul(e, Math.cos(th)), vmul(W, Math.sin(th)));
  if (S.kind === 'cyl') {
    const r = S.r;
    return Object.assign({}, S, { e, W,
      dev: P => { const q = vsub(P, base); return [vdot(q, W), vdot(q, U)]; },
      at: (X, Y, dh) => vadd(vadd(base, vmul(U, Y)), vmul(radial(X / r), r + dh)),
      back: P => { const q = vsub(P, base); return [r * Math.atan2(vdot(q, W), vdot(q, e)), vdot(q, U)]; } });
  }
  const ca = Math.cos(S.alpha), sa = Math.sin(S.alpha);
  return Object.assign({}, S, { e, W,
    dev: P => { const q = vsub(P, base); return [vdot(q, W), vdot(q, U) / ca]; },
    at: (X, Y, dh) => { const L = Math.hypot(X, Y), th = Math.atan2(X, Y) / sa, rad = radial(th); return vadd(vadd(base, vadd(vmul(U, L * ca), vmul(rad, L * sa))), vmul(vsub(vmul(rad, ca), vmul(U, sa)), dh)); },
    back: P => { const q = vsub(P, base), z = vdot(q, U), rho = Math.hypot(vdot(q, e), vdot(q, W)), L = z * ca + rho * sa, phi = Math.atan2(vdot(q, W), vdot(q, e)) * sa; return [L * Math.sin(phi), L * Math.cos(phi)]; } });
}
// a wrapped point: sketch point (x, y) on frame F onto the surface (for the tests and the preview)
function wrapPoint(S, F, x, y, dh = 0) { const W = unroller(S, F), P = vadd(F.o, vadd(vmul(F.u, x), vmul(F.v, y))), d = W.dev(P); return W.at(d[0], d[1], dh); }
// angle about the axis of a point on a cylinder or cone, measured from the unrolling's reference direction
function angleOn(W, P) { const q = vsub(P, W.kind === 'cyl' ? W.o : W.A); return Math.atan2(vdot(q, W.W), vdot(q, W.e)); }

// the closed tool between two offsets dh0 < dh1 of the developed profiles: caps and walls on a conforming mesh
function wrapTool(W, prs, dh0, dh1, hdev, names, K) {
  const M = { V: [], T: [] }, ix = new Map(), vid = p => { const k = p.map(x => Math.round(x * 1e9)).join(','); let i = ix.get(k); if (i === undefined) { i = M.V.length; M.V.push([p[0], p[1], 0]); ix.set(k, i); } return i; };
  for (const pr of prs) for (const [a, b, c] of K.capTris(pr.outer, pr.holes)) { const t = [vid(a), vid(b), vid(c)]; if (area2([a, b, c]) < 0) t.reverse(); M.T.push([...t, '']); }
  refine(M, (a, b) => dist(M.V[a], M.V[b]) > hdev ? vlerp(M.V[a], M.V[b], 0.5) : null);
  const polys = [], at = (i, dh) => W.at(M.V[i][0], M.V[i][1], dh), E = new Map();
  for (const [a, b, c] of M.T) {
    const q1 = K.mkPoly([at(a, dh1), at(b, dh1), at(c, dh1)], names.top), q0 = K.mkPoly([at(a, dh0), at(c, dh0), at(b, dh0)], names.base);
    if (q1) polys.push(q1); if (q0) polys.push(q0);
    for (const [x, y] of [[a, b], [b, c], [c, a]]) E.set(x + ',' + y, [x, y]);
  }
  for (const [k, [x, y]] of E) if (!E.has(y + ',' + x)) { void k; for (const tri of [[at(x, dh0), at(y, dh0), at(y, dh1)], [at(x, dh0), at(y, dh1), at(x, dh1)]]) { const q = K.mkPoly(tri, names.side); if (q) polys.push(q); } } // triangles: the quads twist a little
  if (K.volumeOf(polys) < 0) polys.forEach(p => p.flip());
  return polys;
}

/* =================== flex and deform maps =================== */
// local frame of the triad: o its origin, Z the flex axis, X the bend direction; s = height along Z
function triad(o, Zd, Xd) {
  const Z = dirOf(Zd, 'The flex axis'), X0 = dirOf(Xd, 'The bend direction'), X1 = vsub(X0, vmul(Z, vdot(X0, Z)));
  if (vlen(X1) < 1e-6) throw new Error('The bend direction must not be along the flex axis');
  const X = vnorm(X1); return { o: (o || [0, 0, 0]).map(Number), X, Y: vcross(Z, X), Z };
}
// the flex of point p: bend (angle, toward +X, about a centre R = L / angle off the axis), twist (angle about Z),
// taper (the section scaled to `ratio` at the far trim plane) or stretch (the region made d longer). Below the
// first trim plane nothing moves; past the second the rest follows rigidly.
function flexPoint(p, T, o) {
  const q = vsub(p, T.o), x = vdot(q, T.X), y = vdot(q, T.Y), s = vdot(q, T.Z), t0 = o.t0, L = o.t1 - o.t0, u = s - t0;
  const P = (X, Y, S) => vadd(T.o, vadd(vmul(T.X, X), vadd(vmul(T.Y, Y), vmul(T.Z, S))));
  if (u <= 0 || !(L > 0)) return p.slice();
  const k = clamp01(u / L), past = u > L ? u - L : 0;
  switch (o.mode) {
    case 'bend': {
      const phi = o.angle * D2R; if (Math.abs(phi) < 1e-12) return p.slice();
      const R = L / phi, th = phi * k, rho = R - x;
      return P(R - rho * Math.cos(th) + past * Math.sin(th), y, t0 + rho * Math.sin(th) + past * Math.cos(th));
    }
    case 'twist': { const a = o.angle * D2R * k, c = Math.cos(a), sn = Math.sin(a); return P(x * c - y * sn, x * sn + y * c, s); }
    case 'taper': { const f = 1 + ((+o.ratio || 0) - 1) * k; return P(x * f, y * f, s); }
    case 'stretch': return P(x, y, u > L ? s + (+o.d || 0) : t0 + u * (L + (+o.d || 0)) / L);
    default: throw new Error(`unknown flex ${o.mode}`);
  }
}
// a smooth bump: 1 at the centre, 0 with zero slope at the radius
const falloff = t => t >= 1 ? 0 : (1 - t * t) ** 3;
const pointDeform = (v, p, dir, d, r) => vadd(v, vmul(dir, d * falloff(dist(v, p) / r)));
// curve to curve: each point moves as the nearest point of curve A moves onto curve B (same fraction along),
// fading out with distance from A over r
function curveDeform(v, A, B, r) {
  let best = { d: Infinity, at: null, to: null };
  for (let i = 0; i + 1 < A.length; i++) {
    const a = A[i], b = A[i + 1], ab = vsub(b, a), L2 = vdot(ab, ab), t = L2 > 0 ? clamp01(vdot(vsub(v, a), ab) / L2) : 0, q = vadd(a, vmul(ab, t)), d = dist(v, q);
    if (d < best.d) best = { d, at: q, to: vlerp(B[i], B[i + 1], t) };
  }
  return best.at ? vadd(v, vmul(vsub(best.to, best.at), falloff(best.d / r))) : v;
}
function resample(P, n) {
  const cum = [0]; for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + dist(P[i], P[i - 1]));
  const L = cum[cum.length - 1], out = [];
  for (let k = 0; k < n; k++) { const s = L * k / (n - 1); let i = 1; while (i < P.length - 1 && cum[i] < s) i++; const t = (s - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1); out.push(vlerp(P[i - 1], P[i], clamp01(t))); }
  return out;
}

/* =================== the features =================== */
const targetsOf = (io, main) => { const L = main ? io.solids.filter(s => s.id === main) : io.solids; if (!L.length) throw new Error(main ? `Its body (${io.nameOf(main)}) is gone` : 'There is no body to change'); return L; };
function facetedSolids(io, f, R, list) {
  for (const s of list) for (const p of s.polys) delete io.meta[p.tag]; // round faces are triangles now
  io.plan.push({ fid: f.id, op: 'faceted', solids: list.map(s => facetedOf(s.id, s.polys)) });
  R.faceted = list.reduce((n, s) => n + s.polys.length, 0);
}

function splitLine(f, i, io, R) {
  const K = io.K; if (!io.solids.length) throw new Error('There is no body to split');
  const faces = (f.faces || []).filter(Boolean), byTag = io.solidOfTag(), miss = faces.filter(k => !byTag.has(k));
  if (miss.length) throw new Error(`${miss.length} of its faces are gone: ${miss.map(k => K.label(io.body, k)).join('; ')}. Pick them again`);
  const size = io.sizeOf(), eps = size * 1e-9, mode = f.mode || 'plane';
  let cut, step;
  if (mode === 'plane') {
    const F = K.frameOfPlane(f.plane || 'XY'), n = F.n, w = +f.offset || 0, g = v => vdot(n, v) - w;
    cut = p => cutPiece({ v3: p.vs, v2: null }, g, eps).map((pc, k) => pc && { v3: pc.v3, inside: k === 0 }).filter(Boolean);
    step = { kind: 'planes', planes: [{ o: vmul(n, w), n }] };
  } else if (mode === 'sketch') {
    const s = io.sketchOf(f, i, f.sketch); if (!s.profiles.length) throw new Error(`${io.nameOf(f.sketch)} has no closed outline to project`);
    const F = s.frame, to2 = v => { const q = vsub(v, F.o); return [vdot(q, F.u), vdot(q, F.v)]; };
    const prs = s.profiles.map(pr => ({ outer: pr.outer.pts, holes: pr.holes.map(h => h.pts) }));
    cut = p => cutByProfiles(p.vs, p.vs.map(to2), prs, eps);
    step = { kind: 'project', d: F.n.slice(), loops: s.profiles.map(pr => ({ outer: K.curves3(F, pr.outer, 0), holes: pr.holes.map(h => K.curves3(F, h, 0)) })) };
  } else if (mode === 'silhouette') {
    const d = dirOf(f.dir || 'Z', 'The pull direction');
    cut = p => [{ v3: p.vs, inside: vdot(p.pl.n, d) > 1e-9 }];
    step = { kind: 'planes', planes: [], d };
  } else throw new Error(`unknown split line ${mode}`);
  let made = [], wires = [];
  for (const s of io.solids) {
    const pre = s.polys, r = splitFaces(pre, faces, f.id, K, cut);
    if (!r.split.length) continue;
    s.polys = r.polys; wires.push(...r.wires);
    for (const tag of r.split) {
      const ref = K.faceRef(pre, tag); made.push({ tag, ref, sid: s.id });
      if (mode === 'silhouette') { // the plane the silhouette lies in: through a round face's axis, or fitted
        const cyl = io.meta[tag], d = step.d;
        if (cyl && cyl.kind === 'cyl') { const U = vnorm(cyl.d), dn = vsub(d, vmul(U, vdot(d, U))); if (vlen(dn) > 1e-9) step.planes.push({ o: cyl.o.slice(), n: vnorm(dn), face: tag }); }
        else { const P = [].concat(...r.wires.filter(w => true).map(w => w.pts)); const c = P.length ? vmul(P.reduce((a, b) => vadd(a, b), [0, 0, 0]), 1 / P.length) : ref.p; step.planes.push({ o: c, n: d.slice(), face: tag }); }
      }
    }
  }
  if (!made.length) throw new Error(mode === 'silhouette' ? 'No face turns away from the pull direction: nothing to split' : 'It misses every face it should split');
  io.plan.push(Object.assign({ fid: f.id, op: 'splitline', faces: made.map(m => Object.assign({ sid: m.sid }, m.ref)) }, step));
  R.made = made.map(m => `${f.id}:${m.tag}`); R.split = made.length; R.wires = wires;
}

function wrap(f, i, io, R) {
  const K = io.K, s = io.sketchOf(f, i, f.sketch); if (!s.profiles.length) throw new Error(`${io.nameOf(f.sketch)} has no closed outline to wrap`);
  if (!f.face) throw new Error('Pick the face to wrap onto');
  const sol = io.solidOfTag().get(f.face); if (!sol) throw new Error(`Its face (${K.label(io.body, f.face)}) is gone. Pick it again`);
  const P = sol.polys.filter(p => p.tag === f.face), S = fitSurface(P, io.meta[f.face]), W = unroller(S, s.frame);
  const h = +f.h, mode = f.mode || 'emboss';
  if (mode !== 'scribe' && !(h > 0)) throw new Error('The height must be more than 0');
  // the side the material is on: the face's own normal against the unrolled surface's outward normal
  const c0 = P[0].vs.reduce((a, v) => vadd(a, vmul(v, 1 / P[0].vs.length)), [0, 0, 0]);
  const dv = W.kind === 'plane' ? null : W.back(c0), nOut = W.kind === 'plane' ? W.n : vsub(W.at(dv[0], dv[1], 1), W.at(dv[0], dv[1], 0));
  const sigma = (vdot(P[0].pl.n, nOut) >= 0 ? 1 : -1) * (f.flip ? -1 : 1);
  const toDev = pts => pts.map(p => W.dev(K.at3(s.frame, p[0], p[1])));
  const prs = s.profiles.map(pr => { const o = toDev(pr.outer.pts), hs = pr.holes.map(x => toDev(x.pts)); if (area2(o) < 0) o.reverse(); hs.forEach(x => { if (area2(x) > 0) x.reverse(); }); return { outer: o, holes: hs }; });
  if (W.kind !== 'plane') {
    const R0 = W.kind === 'cyl' ? W.r : null;
    const ths = [].concat(...prs.map(p => p.outer)).map(([X, Y]) => W.kind === 'cyl' ? X / R0 : Math.atan2(X, Y) / Math.sin(W.alpha));
    if (Math.max(...ths) - Math.min(...ths) > TAU * 0.98) throw new Error('The sketch is wider than the face goes round: make it narrower');
    R.span = Math.max(...ths) - Math.min(...ths);
  }
  R.surface = W.kind;
  // the preview tool must start clear of the chords of the faceted face (its sag at the largest radius it covers)
  const rMax = W.kind === 'cyl' ? W.r : W.kind === 'cone' ? Math.max(...[].concat(...prs.map(p => p.outer)).map(([X, Y]) => Math.hypot(X, Y))) * Math.sin(W.alpha) : 0;
  const eps = W.kind === 'plane' ? Math.max(1e-3, h * 1e-3) : rMax * (1 - Math.cos(Math.PI / io.seg)) * 2 + 1e-3;
  if (mode === 'scribe') {
    const back = W.kind === 'plane' ? W.dev : W.back;
    const r = splitFaces(sol.polys, [f.face], f.id, K, p => cutByProfiles(p.vs, p.vs.map(back), prs, io.sizeOf() * 1e-9));
    if (!r.split.length) throw new Error('The sketch misses the face');
    const ref = K.faceRef(sol.polys, f.face); sol.polys = r.polys; R.wires = r.wires; R.made = [`${f.id}:${f.face}`];
    if (W.kind === 'plane') {
      const Fp = { o: W.o, u: W.e, v: W.W, n: W.n };
      io.plan.push({ fid: f.id, op: 'splitline', kind: 'project', d: W.n.slice(), faces: [Object.assign({ sid: sol.id }, ref)], loops: prs.map(p => ({ outer: K.curves3(Fp, { curves: K.lineLoop(p.outer) }, 0), holes: p.holes.map(x => K.curves3(Fp, { curves: K.lineLoop(x) }, 0)) })) });
    } else io.plan.push({ fid: f.id, op: 'wrap', mode, surf: surfOut(W), sigma, h: 0, eps: 0, loops: prs, solid: sol.id, face: ref });
    return;
  }
  const emboss = mode === 'emboss';
  if (W.kind === 'plane') { // a flat face: the unrolling is a projection, so it is a pad or a pocket off the face
    const Fp = { o: W.o, u: W.e, v: W.W, n: vmul(W.n, sigma) }, flipY = sigma < 0;
    const rings = prs.map(p => { const fix = r => { const q = flipY ? r.map(([x, y]) => [x, -y]) : r.map(x => x.slice()); return q; }; return { outer: fix(p.outer), holes: p.holes.map(fix) }; });
    const F2 = flipY ? { o: Fp.o, u: Fp.u, v: vmul(Fp.v, -1), n: Fp.n } : Fp;
    const ring = pts => { const q = area2(pts) < 0 ? pts.slice().reverse() : pts; return { pts: q, src: q.map(() => 'w'), curves: K.lineLoop(q) }; };
    const hole = pts => { const q = area2(pts) > 0 ? pts.slice().reverse() : pts; return { pts: q, src: q.map(() => 'w'), curves: K.lineLoop(q) }; };
    const profiles = rings.map(p => ({ outer: ring(p.outer), holes: p.holes.map(hole) }));
    const [z0, z1] = emboss ? [-eps, h] : [-h, eps];
    const tool = K.extrudeTool(profiles, F2, z0, z1, f.id, emboss ? [`${f.id}:base`, `${f.id}:top`] : [`${f.id}:floor`, `${f.id}:top`], new Map());
    io.apply(f.id, emboss ? 'add' : 'cut', tool, emboss ? {} : { solids: [sol.id] });
    return;
  }
  const hdev = Math.max((W.kind === 'cyl' ? W.r : Math.max(1, ...prs[0].outer.map(([X, Y]) => Math.hypot(X, Y))) * Math.sin(W.alpha)) * TAU / io.seg, io.sizeOf() * 2e-3);
  const [d0, d1] = emboss ? [-sigma * eps, sigma * h] : [sigma * eps, -sigma * h];
  // the cap at d1 (away from the face) is the top of an emboss or the floor of a deboss; the one at d0 sits in the material
  const far = `${f.id}:${emboss ? 'top' : 'floor'}`, near = `${f.id}:${emboss ? 'base' : 'top'}`;
  const tool = wrapTool(W, prs, Math.min(d0, d1), Math.max(d0, d1), hdev, d1 > d0 ? { top: far, base: near, side: `${f.id}:side` } : { top: near, base: far, side: `${f.id}:side` }, K);
  sol.polys = emboss ? K.csgUnion(sol.polys, tool) : K.csgSubtract(sol.polys, tool);
  io.plan.push({ fid: f.id, op: 'wrap', mode, surf: surfOut(W), sigma, h, eps: Math.max(1e-3, h * 0.02), loops: prs, solid: sol.id });
}
const surfOut = W => W.kind === 'cyl' ? { kind: 'cyl', o: W.o, U: W.U, e: W.e, W: W.W, r: W.r } : { kind: 'cone', A: W.A, U: W.U, e: W.e, W: W.W, alpha: W.alpha };

function indent(f, i, io, R) {
  const K = io.K, target = io.solids.find(s => s.id === f.main) || (f.main ? null : io.solids[0]);
  if (!target) throw new Error(f.main ? `Its target body (${io.nameOf(f.main)}) is gone` : 'There is no target body');
  const tid = (f.tools || [])[0], tool = tid ? io.solids.find(s => s.id === tid) : io.solids.find(s => s !== target);
  if (!tool) throw new Error(tid ? `Its tool body (${io.nameOf(tid)}) is gone` : 'Make a tool body first: a pad with New body ticked');
  if (tool === target) throw new Error('The tool body must not be the target body');
  const t = +f.t, c = +f.c || 0; if (!(t > 0)) throw new Error('The thickness must be more than 0'); if (c < 0) throw new Error('The clearance must not be negative');
  const b = K.boxOf(target.polys), g = t + c, box = [b[0] - g, b[1] - g, b[2] - g, b[3] + g, b[4] + g, b[5] + g];
  const wall = K.offsetCopy(tool.polys, () => c + t, () => `${f.id}:wall`);
  const hole = c > 0 ? K.offsetCopy(tool.polys, () => c, () => `${f.id}:face`) : tool.polys.map(p => { const q = p.clone(); q.tag = `${f.id}:face`; return q; });
  const before = K.volumeOf(target.polys);
  target.polys = K.csgSubtract(K.csgUnion(target.polys, K.csgIntersect(wall, K.boxSolid(box, `${f.id}:wall`))), hole);
  if (!target.polys.length) throw new Error('Nothing of the target is left');
  if (Math.abs(K.volumeOf(target.polys) - before) < 1e-9 * Math.max(1, before)) R.warn = 'The tool does not reach the target: nothing changed';
  if (c > 0) facetedSolids(io, f, R, [target]);
  else io.plan.push({ fid: f.id, op: 'indent', target: target.id, tool: tool.id, t, box });
}

function flex(f, i, io, R) {
  const T = triad(f.origin, f.axis || 'Z', f.dir || 'X'), t0 = +f.t0, t1 = +f.t1, mode = f.mode || 'bend';
  if (!(t1 > t0)) throw new Error('The second trim plane must be past the first');
  const o = { mode, t0, t1, angle: +f.angle || 0, ratio: f.ratio == null ? 1 : +f.ratio, d: +f.d || 0 };
  if (mode === 'taper' && !(o.ratio > 0)) throw new Error('The taper ratio must be more than 0');
  if (mode === 'stretch' && !(t1 - t0 + o.d > 0)) throw new Error('It cannot shrink the region to nothing');
  const list = targetsOf(io, f.main), L = t1 - t0, h = L / Math.max(24, Math.round(io.seg / 2));
  const sOf = v => vdot(vsub(v, T.o), T.Z);
  for (const s of list) {
    const M = toMesh(s.polys, io.sizeOf());
    refine(M, (a, b) => { // cut at the trim planes first, then split what spans more than h of the region
      const sa = sOf(M.V[a]), sb = sOf(M.V[b]), e = L * 1e-9;
      for (const tp of [t0, t1]) if ((sa - tp) * (sb - tp) < 0 && Math.abs(sa - tp) > e && Math.abs(sb - tp) > e) return vlerp(M.V[a], M.V[b], (tp - sa) / (sb - sa));
      const lo = Math.max(t0, Math.min(sa, sb)), hi = Math.min(t1, Math.max(sa, sb));
      return hi - lo > h ? vlerp(M.V[a], M.V[b], 0.5) : null;
    });
    M.V = M.V.map(v => flexPoint(v, T, o));
    s.polys = fromMesh(M, io.K);
  }
  facetedSolids(io, f, R, list);
  const S = io.sizeOf() * 0.35, P = (x, y, z) => vadd(T.o, vadd(vmul(T.X, x), vadd(vmul(T.Y, y), vmul(T.Z, z))));
  const sq = z => ({ pts: [P(-S, -S, z), P(S, -S, z), P(S, S, z), P(-S, S, z), P(-S, -S, z)], construction: true });
  R.wires = [{ pts: [P(0, 0, t0 - S * 0.2), P(0, 0, t1 + S * 0.2)], construction: true }, { pts: [P(0, 0, 0), P(S * 0.6, 0, 0)], construction: false }, { pts: [P(0, 0, 0), P(0, S * 0.4, 0)], construction: true }, sq(t0), sq(t1)];
  R.triad = T;
}

function deform(f, i, io, R) {
  const mode = f.mode || 'point', r = +f.r; if (!(r > 0)) throw new Error('The radius must be more than 0');
  if (mode === 'point') {
    if (!f.point) throw new Error('Pick the point to pull');
    const p = io.point(f, i, f.point), d = +f.d; if (!d) throw new Error('The distance must not be 0');
    const list = targetsOf(io, f.main);
    // the body whose surface is nearest the point
    let best = null; for (const s of list) { const M = toMesh(s.polys, io.sizeOf()), at = insertPoint(M, p); if (!best || at.off < best.at.off) best = { s, M, at }; }
    const { s, M, at } = best, q = M.V[at.i];
    if (at.off > io.sizeOf() * 1e-4) R.warn = `The point is ${+at.off.toFixed(3)} mm off the surface: the nearest point on it is pulled`;
    let dir;
    if ((f.dir || 'normal') === 'normal') { // the area-weighted normal of the triangles round the point
      let n = [0, 0, 0]; for (const [a, b, c] of M.T) if (a === at.i || b === at.i || c === at.i) n = vadd(n, vcross(vsub(M.V[b], M.V[a]), vsub(M.V[c], M.V[a])));
      dir = vnorm(n);
    } else dir = dirOf(f.dir, 'The direction');
    const h = r / 10;
    refine(M, (a, b) => { const A = M.V[a], B = M.V[b], L = dist(A, B); return L > h && Math.min(dist(A, q), dist(B, q)) < r + L ? vlerp(A, B, 0.5) : null; });
    M.V = M.V.map(v => pointDeform(v, q, dir, d, r));
    s.polys = fromMesh(M, io.K);
    R.moved = { from: q, to: M.V[at.i], dir };
    facetedSolids(io, f, R, [s]);
    R.wires = [{ pts: [q, M.V[at.i]], construction: false }];
  } else if (mode === 'curve') {
    const A0 = io.wireOf(f, i, f.a, 'initial curve').pts, B0 = io.wireOf(f, i, f.b, 'target curve').pts, n = 64;
    const A = resample(A0, n); let B = resample(B0, n);
    if (dist(A[0], B[0]) + dist(A[n - 1], B[n - 1]) > dist(A[0], B[n - 1]) + dist(A[n - 1], B[0])) B = B.reverse();
    const list = targetsOf(io, f.main), h = r / 6;
    const dCurve = v => { let m = Infinity; for (let k = 0; k + 1 < n; k++) { const a = A[k], ab = vsub(A[k + 1], a), L2 = vdot(ab, ab), t = L2 ? clamp01(vdot(vsub(v, a), ab) / L2) : 0; m = Math.min(m, dist(v, vadd(a, vmul(ab, t)))); } return m; };
    for (const s of list) {
      const M = toMesh(s.polys, io.sizeOf());
      refine(M, (a, b) => { const P = M.V[a], Q = M.V[b], L = dist(P, Q); return L > h && Math.min(dCurve(P), dCurve(Q)) < r + L ? vlerp(P, Q, 0.5) : null; });
      M.V = M.V.map(v => curveDeform(v, A, B, r));
      s.polys = fromMesh(M, io.K);
    }
    facetedSolids(io, f, R, list);
    R.wires = [{ pts: A, construction: true }, { pts: B, construction: false }];
  } else throw new Error(`unknown deform ${mode}`);
}

const RUN = { splitline: splitLine, wrap, indent, flex, deform };
function run(f, i, io, R) { const fn = RUN[f.type]; if (!fn) throw new Error(`Unknown shape feature ${f.type}`); fn(f, i, io, R); }

return { run, TYPES: Object.keys(RUN), wrapTool, toMesh, refine, insertPoint, meshVolume, closestOnTri, cutPiece, cutByProfiles, fitSurface, unroller, wrapPoint, angleOn,
  triad, flexPoint, pointDeform, curveDeform, falloff, facetedOf, resample };
});
