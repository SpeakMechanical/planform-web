// Planform Mould: mould tools for a part, in the spirit of SolidWorks Mold Tools.
//   draft(P, pull, min)        draft angle of every face against the pull direction, classed positive / negative /
//                              needs draft, with a colour per face and the areas of each class
//   partingLine(P, pull)       the edges between the faces that release into the cavity (pull side) and the core
//   partingSurface(P, pull)    the flat shut-off surface from the parting line out to the mould block
//   split(P, pull, opts)       core and cavity blocks: the block around the part (scaled up by the shrinkage) cut at
//                              the parting plane, each half minus the part, as closed triangle soups with volumes
// P is a world-space triangle soup (9 numbers per triangle, mm, outward winding), as planform-make.js uses.
// No dependencies: Planform 3D loads it as window.PlanformMould, node's test runner with require().
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformMould = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const D2R = Math.PI / 180;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const l = Math.hypot(a[0], a[1], a[2]); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 1]; };
const vtx = (P, t, k) => [P[9 * t + 3 * k], P[9 * t + 3 * k + 1], P[9 * t + 3 * k + 2]];

// shrinkage allowances (linear, fraction) for common moulding materials, mid-range values
const SHRINK = { pp: 0.015, hdpe: 0.02, abs: 0.006, pc: 0.006, pa6: 0.012, pom: 0.02, ps: 0.005, pmma: 0.005, al_die: 0.006, zamak: 0.006 };

// an orthonormal frame (u, v, d) with u × v = d
function frame(pull) {
  const d = unit(pull), a = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const u = unit(cross(a, d)), v = cross(d, u);
  return { u, v, d };
}
function triNormals(P) {
  const n = P.length / 9, N = new Float64Array(3 * n), A = new Float64Array(n);
  for (let t = 0; t < n; t++) {
    const a = vtx(P, t, 0), c = cross(sub(vtx(P, t, 1), a), sub(vtx(P, t, 2), a)), l = Math.hypot(c[0], c[1], c[2]);
    A[t] = l / 2; if (l > 0) { N[3 * t] = c[0] / l; N[3 * t + 1] = c[1] / l; N[3 * t + 2] = c[2] / l; }
  }
  return { n, N, A };
}
function volume(P) {
  let V = 0;
  for (let i = 0; i < P.length; i += 9) V += (P[i] * (P[i + 4] * P[i + 8] - P[i + 5] * P[i + 7]) - P[i + 1] * (P[i + 3] * P[i + 8] - P[i + 5] * P[i + 6]) + P[i + 2] * (P[i + 3] * P[i + 7] - P[i + 4] * P[i + 6])) / 6;
  return V;
}

/* =================== draft analysis =================== */
const COLORS = { positive: [0.18, 0.62, 0.3], negative: [0.83, 0.19, 0.15], requires: [0.9, 0.7, 0.1] };
function draft(P, pull = [0, 0, 1], minDeg = 1) {
  const { n, N, A } = triNormals(P), d = unit(pull), angle = new Float64Array(n), cls = new Array(n), area = { positive: 0, negative: 0, requires: 0 };
  for (let t = 0; t < n; t++) {
    const c = N[3 * t] * d[0] + N[3 * t + 1] * d[1] + N[3 * t + 2] * d[2];
    const a = Math.asin(Math.max(-1, Math.min(1, c))) / D2R; angle[t] = a;
    cls[t] = a >= minDeg - 1e-9 ? 'positive' : a <= -minDeg + 1e-9 ? 'negative' : 'requires';
    area[cls[t]] += A[t];
  }
  const colors = new Float32Array(9 * n);
  for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) colors.set(COLORS[cls[t]], 9 * t + 3 * k);
  return { angle, cls, area, colors, minDraft: minDeg, faces: n };
}

/* =================== parting line =================== */
// side of every face: +1 releases toward the pull (cavity), -1 away from it (core); faces along the pull
// (vertical walls) go to the side named by `vertical`, so a plain box parts at its bottom edge
function sides(P, pull, vertical = 'cavity', tol = 1e-6) {
  const { n, N } = triNormals(P), d = unit(pull), s = new Int8Array(n);
  for (let t = 0; t < n; t++) { const c = N[3 * t] * d[0] + N[3 * t + 1] * d[1] + N[3 * t + 2] * d[2]; s[t] = c > tol ? 1 : c < -tol ? -1 : vertical === 'core' ? -1 : 1; }
  return s;
}
const key = p => `${Math.round(p[0] * 1e4)},${Math.round(p[1] * 1e4)},${Math.round(p[2] * 1e4)}`;
// join edge segments [a, b] (3D points) into polylines, closed where they meet up
function chain(segs) {
  const at = new Map(), used = new Array(segs.length).fill(false), out = [];
  segs.forEach((s, i) => { for (const p of s) { const k = key(p); if (!at.has(k)) at.set(k, []); at.get(k).push(i); } });
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue; used[i] = true;
    const line = [segs[i][0], segs[i][1]];
    for (let grow = true; grow;) {
      grow = false; const end = key(line[line.length - 1]);
      for (const j of at.get(end) || []) if (!used[j]) { used[j] = true; const s = segs[j]; line.push(key(s[0]) === end ? s[1] : s[0]); grow = true; break; }
    }
    const closed = line.length > 3 && key(line[0]) === key(line[line.length - 1]);
    if (closed) line.pop();
    out.push({ pts: line, closed });
  }
  return out;
}
function partingLine(P, pull = [0, 0, 1], opts = {}) {
  const s = sides(P, pull, opts.vertical), F = frame(pull), edges = new Map(), segs = [];
  for (let t = 0; t < s.length; t++) for (let k = 0; k < 3; k++) {
    const a = vtx(P, t, k), b = vtx(P, t, (k + 1) % 3), ka = key(a), kb = key(b), e = ka < kb ? ka + '|' + kb : kb + '|' + ka;
    if (ka === kb) continue;
    const l = edges.get(e); if (l) l.push(t); else edges.set(e, [t, a, b]);
  }
  for (const l of edges.values()) { const ts = [l[0], ...l.slice(3)]; if (ts.some(t => s[t] !== s[ts[0]])) segs.push([l[1], l[2]]); }
  const loops = chain(segs);
  // a flat parting line lies at one height along the pull
  const hs = loops.flatMap(L => L.pts.map(p => dot(p, F.d)));
  const lo = hs.length ? Math.min(...hs) : 0, hi = hs.length ? Math.max(...hs) : 0;
  let length = 0; for (const L of loops) for (let i = 0; i < L.pts.length - (L.closed ? 0 : 1); i++) { const a = L.pts[i], b = L.pts[(i + 1) % L.pts.length]; length += Math.hypot(...sub(b, a)); }
  return { loops, sides: s, height: hs.length ? (lo + hi) / 2 : null, flat: hi - lo < 1e-3, spread: hi - lo, length,
    warnings: hi - lo >= 1e-3 ? [`The parting line is not flat: it spans ${Math.round((hi - lo) * 100) / 100} mm along the pull. A flat parting plane at its mean height is used, so the shut-off needs steps there.`] : [] };
}

/* =================== 2D polygons with holes =================== */
const area2 = L => { let s = 0; for (let i = 0; i < L.length; i++) { const p = L[i], q = L[(i + 1) % L.length]; s += p[0] * q[1] - q[0] * p[1]; } return s / 2; };
function inPoly(L, x, y) {
  let w = false;
  for (let i = 0, j = L.length - 1; i < L.length; j = i++) { const a = L[i], b = L[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) w = !w; }
  return w;
}
const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
function segsCross(a, b, c, d) {
  const o1 = orient(a, b, c), o2 = orient(a, b, d), o3 = orient(c, d, a), o4 = orient(c, d, b), e = 1e-12;
  return ((o1 > e && o2 < -e) || (o1 < -e && o2 > e)) && ((o3 > e && o4 < -e) || (o3 < -e && o4 > e));
}
// nested loops -> regions { outer (ccw), holes (cw) } by even-odd depth
function regions(loops) {
  const L = loops.filter(l => l.length >= 3 && Math.abs(area2(l)) > 1e-9);
  const depth = L.map((l, i) => { const p = l[0], q = l[1], m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; return L.reduce((c, o, j) => c + (j !== i && Math.abs(area2(o)) > Math.abs(area2(l)) && inPoly(o, m[0], m[1]) ? 1 : 0), 0); });
  const out = [];
  L.forEach((l, i) => {
    if (depth[i] % 2) return;
    const outer = area2(l) > 0 ? l.slice() : l.slice().reverse();
    // a loop one level deeper that lies in this one is one of its holes (nesting is a chain, so it has no other parent)
    const holes = L.filter((h, j) => depth[j] === depth[i] + 1 && inPoly(l, (h[0][0] + h[1][0]) / 2, (h[0][1] + h[1][1]) / 2))
      .map(h => area2(h) < 0 ? h.slice() : h.slice().reverse());
    out.push({ outer, holes });
  });
  return out;
}
// one simple polygon from an outer loop and its holes, joined by bridges (holes taken rightmost first)
function bridge(outer, holes) {
  let poly = outer.slice();
  const hs = holes.slice().sort((a, b) => Math.max(...b.map(p => p[0])) - Math.max(...a.map(p => p[0])));
  hs.forEach((h, hi) => {
    let mi = 0; h.forEach((p, i) => { if (p[0] > h[mi][0]) mi = i; });
    const M = h[mi], others = hs.slice(hi + 1);
    const blocked = (a, b) => {
      for (const L of [poly, ...others, h]) for (let i = 0; i < L.length; i++) {
        const c = L[i], d = L[(i + 1) % L.length];
        if (c === a || d === a || c === b || d === b) continue;
        if (segsCross(a, b, c, d)) return true;
      }
      return false;
    };
    let best = -1, bd = Infinity;
    poly.forEach((V, i) => { const dd = (V[0] - M[0]) ** 2 + (V[1] - M[1]) ** 2; if (dd < bd && !blocked(M, V)) {
      // the bridge must leave V into the polygon's inside
      const prev = poly[(i - 1 + poly.length) % poly.length], next = poly[(i + 1) % poly.length];
      const convex = orient(prev, V, next) > 0, l = orient(prev, V, M) > 0, r = orient(V, next, M) > 0;
      if (convex ? (l && r) : (l || r)) { bd = dd; best = i; } } });
    if (best < 0) poly.forEach((V, i) => { const dd = (V[0] - M[0]) ** 2 + (V[1] - M[1]) ** 2; if (dd < bd) { bd = dd; best = i; } });
    const ring = h.slice(mi).concat(h.slice(0, mi));
    poly = poly.slice(0, best + 1).concat(ring, [M, poly[best]], poly.slice(best + 1));
  });
  return poly;
}
// ear clipping of a simple counter-clockwise polygon (bridged vertices may repeat)
function earcut(poly) {
  const idx = poly.map((_, i) => i), tris = [];
  const inTri = (p, a, b, c) => orient(a, b, p) >= -1e-12 && orient(b, c, p) >= -1e-12 && orient(c, a, p) >= -1e-12;
  let guard = 0;
  while (idx.length > 3 && guard++ < 100000) {
    let cut = false;
    for (let k = 0; k < idx.length; k++) {
      const ia = idx[(k - 1 + idx.length) % idx.length], ib = idx[k], ic = idx[(k + 1) % idx.length], a = poly[ia], b = poly[ib], c = poly[ic];
      if (orient(a, b, c) <= 1e-12) continue;
      let ok = true;
      for (const j of idx) { if (j === ia || j === ib || j === ic) continue; const p = poly[j]; if (p === a || p === b || p === c) continue; if ((p[0] === a[0] && p[1] === a[1]) || (p[0] === b[0] && p[1] === b[1]) || (p[0] === c[0] && p[1] === c[1])) continue; if (inTri(p, a, b, c)) { ok = false; break; } }
      if (!ok) continue;
      tris.push([a, b, c]); idx.splice(k, 1); cut = true; break;
    }
    if (!cut) { // degenerate leftovers (collinear runs): drop the flattest vertex
      let k0 = 0, best = Infinity; for (let k = 0; k < idx.length; k++) { const o = Math.abs(orient(poly[idx[(k - 1 + idx.length) % idx.length]], poly[idx[k]], poly[idx[(k + 1) % idx.length]])); if (o < best) { best = o; k0 = k; } }
      idx.splice(k0, 1);
    }
  }
  if (idx.length === 3 && orient(poly[idx[0]], poly[idx[1]], poly[idx[2]]) > 1e-12) tris.push(idx.map(i => poly[i]));
  return tris;
}
function triangulate(loops) { return regions(loops).flatMap(r => earcut(bridge(r.outer, r.holes))); }

/* =================== splitting a soup at a plane =================== */
// the parts of the triangles on one side of the plane w = h (side +1 above, -1 below); faces lying in the plane are left out
function clipSide(P, F, h, side, tol) {
  const out = [];
  const W = p => side * (dot(p, F.d) - h);
  for (let t = 0; t < P.length / 9; t++) {
    const v = [vtx(P, t, 0), vtx(P, t, 1), vtx(P, t, 2)], s = v.map(p => { const x = W(p); return Math.abs(x) < tol ? 0 : x; });
    if (s.every(x => x === 0)) continue;
    if (s.every(x => x >= 0)) { out.push(...v); continue; }
    if (s.every(x => x <= 0)) continue;
    const poly = [];
    for (let i = 0; i < 3; i++) {
      const a = v[i], b = v[(i + 1) % 3], sa = s[i], sb = s[(i + 1) % 3];
      if (sa >= 0) poly.push(a);
      if ((sa > 0 && sb < 0) || (sa < 0 && sb > 0)) { const k = sa / (sa - sb); poly.push([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]); }
    }
    for (let i = 1; i < poly.length - 1; i++) out.push(poly[0], poly[i], poly[i + 1]);
  }
  return out; // list of points, 3 per triangle
}
// loops of the edges used by one triangle only (the holes a clipped piece leaves in the plane), in plane coordinates
// (only edges in the plane count: T-junctions elsewhere in a CSG mesh also leave edges used once)
function openLoops(T, F, h, tol) {
  const cnt = new Map(), on = p => Math.abs(dot(p, F.d) - h) < tol;
  for (let i = 0; i < T.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = T[i + k], b = T[i + (k + 1) % 3], ka = key(a), kb = key(b); if (ka === kb || !on(a) || !on(b)) continue;
    const e = ka < kb ? ka + '|' + kb : kb + '|' + ka, r = cnt.get(e); if (r) r.n++; else cnt.set(e, { n: 1, a, b });
  }
  const segs = [...cnt.values()].filter(r => r.n === 1).map(r => [r.a, r.b]);
  return chain(segs).filter(L => L.closed).map(L => L.pts.map(p => [dot(p, F.u), dot(p, F.v)]));
}
// scale the soup by k about c
function scaled(P, k, c) { const Q = new Float64Array(P.length); for (let i = 0; i < P.length; i += 3) for (let j = 0; j < 3; j++) Q[i + j] = c[j] + (P[i + j] - c[j]) * k; return Q; }
function bounds(P, F) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) { const p = [P[i], P[i + 1], P[i + 2]], q = [dot(p, F.u), dot(p, F.v), dot(p, F.d)]; for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], q[k]); hi[k] = Math.max(hi[k], q[k]); } }
  return { lo, hi };
}

/* =================== parting surface and core/cavity =================== */
function partingSurface(P, pull = [0, 0, 1], opts = {}) {
  const F = frame(pull), pl = partingLine(P, pull, opts), b = bounds(P, F), m = opts.margin ?? 20;
  const h = opts.height ?? pl.height ?? (b.lo[2] + b.hi[2]) / 2;
  const rect = [[b.lo[0] - m, b.lo[1] - m], [b.hi[0] + m, b.lo[1] - m], [b.hi[0] + m, b.hi[1] + m], [b.lo[0] - m, b.hi[1] + m]];
  const holes = pl.loops.filter(L => L.closed).map(L => L.pts.map(p => [dot(p, F.u), dot(p, F.v)]));
  const T = [], to3 = q => [F.u[0] * q[0] + F.v[0] * q[1] + F.d[0] * h, F.u[1] * q[0] + F.v[1] * q[1] + F.d[1] * h, F.u[2] * q[0] + F.v[2] * q[1] + F.d[2] * h];
  for (const [a, c, e] of triangulate([rect, ...holes])) T.push(...to3(a), ...to3(c), ...to3(e));
  let area = 0; for (const [a, c, e] of triangulate([rect, ...holes])) area += orient(a, c, e) / 2;
  return { height: h, rect, holes, tris: new Float64Array(T), area, line: pl };
}
// opts: { shrink: fraction (0.005 = 0.5 %), margin (mm around the part), height (parting plane, along the pull), vertical }
function split(P, pull = [0, 0, 1], opts = {}) {
  const F = frame(pull), warnings = [];
  const b0 = bounds(P, F), cU = [(b0.lo[0] + b0.hi[0]) / 2, (b0.lo[1] + b0.hi[1]) / 2, (b0.lo[2] + b0.hi[2]) / 2];
  const c = [0, 1, 2].map(k => F.u[k] * cU[0] + F.v[k] * cU[1] + F.d[k] * cU[2]);
  const shrink = +opts.shrink || 0, Q = shrink ? scaled(P, 1 + shrink, c) : P;   // the cavity is cut oversize by the shrinkage
  const pl = partingLine(Q, pull, opts); warnings.push(...pl.warnings);
  const b = bounds(Q, F), m = opts.margin ?? 20, tol = 1e-6 * Math.max(1, b.hi[2] - b.lo[2]);
  const h = opts.height ?? pl.height ?? (b.lo[2] + b.hi[2]) / 2;
  if (h < b.lo[2] - 1e-9 || h > b.hi[2] + 1e-9) warnings.push('The parting plane misses the part.');
  const x0 = b.lo[0] - m, x1 = b.hi[0] + m, y0 = b.lo[1] - m, y1 = b.hi[1] + m, z0 = b.lo[2] - m, z1 = b.hi[2] + m;
  const to3 = (x, y, z) => [F.u[0] * x + F.v[0] * y + F.d[0] * z, F.u[1] * x + F.v[1] * y + F.d[1] * z, F.u[2] * x + F.v[2] * y + F.d[2] * z];
  const rect = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const half = side => {
    const out = [], quad = (a, bb, cc, d) => out.push(...a, ...bb, ...cc, ...a, ...cc, ...d);
    const lo = side > 0 ? h : z0, hi = side > 0 ? z1 : h;
    // block faces other than the parting plane, outward
    const far = side > 0 ? hi : lo;
    const cap = [to3(x0, y0, far), to3(x1, y0, far), to3(x1, y1, far), to3(x0, y1, far)];
    if (side > 0) quad(...cap); else quad(cap[0], cap[3], cap[2], cap[1]);
    const ring = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    for (let i = 0; i < 4; i++) { const [p, q] = [ring[i], ring[(i + 1) % 4]]; quad(to3(p[0], p[1], lo), to3(q[0], q[1], lo), to3(q[0], q[1], hi), to3(p[0], p[1], hi)); }
    // the part's surface on this side, turned inside out (it bounds the cavity or core from within)
    const T = clipSide(Q, F, h, side, tol);
    for (let i = 0; i < T.length; i += 3) out.push(...T[i], ...T[i + 2], ...T[i + 1]);
    // the parting face: the block's section minus where the part crosses the plane
    const holes = openLoops(T, F, h, Math.max(tol, 1e-7));
    for (const [a, bb, cc] of triangulate([rect, ...holes])) {
      const A = to3(a[0], a[1], h), B = to3(bb[0], bb[1], h), C = to3(cc[0], cc[1], h);
      if (side > 0) out.push(...A, ...C, ...B); else out.push(...A, ...B, ...C); // faces -pull on the cavity, +pull on the core
    }
    const tris = new Float64Array(out);
    return { tris, volume: volume(tris), holes: holes.length };
  };
  const cavity = half(1), core = half(-1);
  const blockVolume = (x1 - x0) * (y1 - y0) * (z1 - z0), partVolume = Math.abs(volume(Q));
  return { pull: F.d, height: h, shrink, cavity, core, block: { lo: [x0, y0, z0], hi: [x1, y1, z1], volume: blockVolume }, partVolume, line: pl, warnings };
}

return { SHRINK, COLORS, frame, draft, sides, partingLine, partingSurface, split, triangulate, volume, clipSide };
});
