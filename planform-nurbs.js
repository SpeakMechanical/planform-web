// Planform NURBS: B-spline curves and surfaces for advanced surfacing in Planform 3D.
//   curves    { deg, knots, ctrl: [[x,y,z]], w? }          evaluate, derivatives, knot insertion, interpolation
//   surfaces  { du, dv, ku, kv, ctrl: [u][v] -> [x,y,z], w? } evaluate, derivatives up to 2, normals, curvature
//   fitting   interpolate points (global), least-squares surface fit to scattered points (fitSurface)
//   building  quintic Hermite lofts with None / Normal / Tangent (G1) / Curvature (G2) end conditions (loftG2),
//             n-sided fills solved as a thin-plate (Δ^k = 0) over a polar grid with ghost rings (fillPatch)
//   checking  continuity across an edge between two faces: gap (G0), angle (G1) and curvature difference (G2)
// Algorithms follow Piegl & Tiller, The NURBS Book (A2.1-A2.3, A3.2, A5.1, A9.1). Pure maths, no dependencies:
// Planform 3D loads it as window.PlanformNurbs, node with require().
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformNurbs = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

/* ---------- vectors ---------- */
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(a[0], a[1], a[2]);
const unit = a => { const l = len(a); return l > 1e-300 ? mul(a, 1 / l) : [0, 0, 0]; };
const lerp = (a, b, t) => add(a, mul(sub(b, a), t));
const zero = () => [0, 0, 0];

/* ---------- basis functions ---------- */
function findSpan(n, p, u, U) { // n = number of control points - 1
  if (u >= U[n + 1]) return n;
  if (u <= U[p]) return p;
  let lo = p, hi = n + 1, mid = (lo + hi) >> 1;
  while (u < U[mid] || u >= U[mid + 1]) { if (u < U[mid]) hi = mid; else lo = mid; mid = (lo + hi) >> 1; }
  return mid;
}
function basisFuns(i, u, p, U) {
  const N = [1], left = [], right = [];
  for (let j = 1; j <= p; j++) {
    left[j] = u - U[i + 1 - j]; right[j] = U[i + j] - u; let saved = 0;
    for (let r = 0; r < j; r++) { const t = N[r] / (right[r + 1] + left[j - r]); N[r] = saved + right[r + 1] * t; saved = left[j - r] * t; }
    N[j] = saved;
  }
  return N;
}
function dersBasisFuns(i, u, p, n, U) { // ders[k][j]: k-th derivative of N_{i-p+j,p} at u, k <= n
  const ndu = [[1]], left = [], right = [];
  for (let j = 1; j <= p; j++) {
    left[j] = u - U[i + 1 - j]; right[j] = U[i + j] - u; let saved = 0; ndu[j] = [];
    for (let r = 0; r < j; r++) {
      ndu[j][r] = right[r + 1] + left[j - r];
      const t = ndu[r][j - 1] / ndu[j][r];
      ndu[r][j] = saved + right[r + 1] * t; saved = left[j - r] * t;
    }
    ndu[j][j] = saved;
  }
  const ders = [Array.from({ length: p + 1 }, (_, j) => ndu[j][p])];
  for (let k = 1; k <= n; k++) ders[k] = new Array(p + 1).fill(0);
  for (let r = 0; r <= p; r++) {
    let s1 = 0, s2 = 1; const a = [new Array(p + 1).fill(0), new Array(p + 1).fill(0)]; a[0][0] = 1;
    for (let k = 1; k <= n; k++) {
      let d = 0; const rk = r - k, pk = p - k;
      if (r >= k) { a[s2][0] = a[s1][0] / ndu[pk + 1][rk]; d = a[s2][0] * ndu[rk][pk]; }
      const j1 = rk >= -1 ? 1 : -rk, j2 = r - 1 <= pk ? k - 1 : p - r;
      for (let j = j1; j <= j2; j++) { a[s2][j] = (a[s1][j] - a[s1][j - 1]) / ndu[pk + 1][rk + j]; d += a[s2][j] * ndu[rk + j][pk]; }
      if (r <= pk) { a[s2][k] = -a[s1][k - 1] / ndu[pk + 1][r]; d += a[s2][k] * ndu[r][pk]; }
      ders[k][r] = d; const t = s1; s1 = s2; s2 = t;
    }
  }
  let r = p;
  for (let k = 1; k <= n; k++) { for (let j = 0; j <= p; j++) ders[k][j] *= r; r *= p - k; }
  return ders;
}
function clampedKnots(n, p, interior = null) { // n control points, degree p, uniform (or the given interior knots)
  const m = n - p - 1, inner = interior || Array.from({ length: Math.max(0, m) }, (_, k) => (k + 1) / (m + 1));
  return [...new Array(p + 1).fill(0), ...inner, ...new Array(p + 1).fill(1)];
}

/* ---------- curves ---------- */
const cdeg = c => c.deg, cn = c => c.ctrl.length - 1;
function curvePoint(c, u) { return curveDerivs(c, u, 0)[0]; }
function curveDerivs(c, u, d = 2) { // [C, C', C'', ...] (rational curves through the homogeneous form)
  const p = c.deg, n = cn(c), U = c.knots, du = Math.min(d, p), sp = findSpan(n, p, u, U), N = dersBasisFuns(sp, u, p, du, U);
  const w = c.w, A = [], W = [];
  for (let k = 0; k <= d; k++) {
    let a = zero(), ww = 0;
    if (k <= du) for (let j = 0; j <= p; j++) { const i = sp - p + j, wi = w ? w[i] : 1; a = add(a, mul(c.ctrl[i], N[k][j] * wi)); ww += N[k][j] * wi; }
    A.push(a); W.push(ww);
  }
  if (!w) return A;
  const C = [];
  for (let k = 0; k <= d; k++) { let v = A[k]; for (let i = 1; i <= k; i++) v = sub(v, mul(C[k - i], binom(k, i) * W[i])); C.push(mul(v, 1 / W[0])); }
  return C;
}
function binom(n, k) { let r = 1; for (let i = 1; i <= k; i++) r = r * (n - k + i) / i; return r; }
function curveCurvature(c, u) { const [, d1, d2] = curveDerivs(c, u, 2), l = len(d1); return l < 1e-12 ? 0 : len(cross(d1, d2)) / (l * l * l); }
function insertKnot(c, u, times = 1) { // A5.1 for curves (non-rational part only: weights are carried along homogeneous)
  let cur = { deg: c.deg, knots: c.knots.slice(), ctrl: c.ctrl.map(p => p.slice()), w: c.w ? c.w.slice() : undefined };
  for (let t = 0; t < times; t++) {
    const p = cur.deg, U = cur.knots, n = cn(cur), k = findSpan(n, p, u, U), H = cur.ctrl.map((P, i) => cur.w ? [...mul(P, cur.w[i]), cur.w[i]] : [...P, 1]);
    const Q = [];
    for (let i = 0; i <= n + 1; i++) {
      if (i <= k - p) Q.push(H[i]);
      else if (i > k) Q.push(H[i - 1]);
      else { const a = (u - U[i]) / (U[i + p] - U[i]); Q.push(H[i].map((v, j) => a * v + (1 - a) * H[i - 1][j])); }
    }
    cur = { deg: p, knots: [...U.slice(0, k + 1), u, ...U.slice(k + 1)], ctrl: Q.map(q => [q[0] / q[3], q[1] / q[3], q[2] / q[3]]), w: c.w ? Q.map(q => q[3]) : undefined };
  }
  return cur;
}
// parameters for points: chord length (or centripetal) normalised to [0, 1]
function params(P, centripetal = false) {
  const d = [0]; for (let i = 1; i < P.length; i++) d.push(d[i - 1] + Math.pow(len(sub(P[i], P[i - 1])), centripetal ? 0.5 : 1));
  const T = d[d.length - 1] || 1; return d.map(x => x / T);
}
function averagedKnots(t, p) { // NURBS Book (9.8)
  const n = t.length - 1, U = new Array(p + 1).fill(0);
  for (let j = 1; j <= n - p; j++) { let s = 0; for (let i = j; i < j + p; i++) s += t[i]; U.push(s / p); }
  return U.concat(new Array(p + 1).fill(1));
}
// solve A x = B (A dense n×n, B n×m rows), partial pivoting; returns x as rows
function solve(A, B) {
  const n = A.length, M = A.map((r, i) => [...r, ...B[i]]), m = B[0].length;
  for (let c = 0; c < n; c++) {
    let piv = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (Math.abs(M[piv][c]) < 1e-300) throw new Error('The points do not fix a curve: some are repeated');
    [M[c], M[piv]] = [M[piv], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; if (f) for (let k = c; k < n + m; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r.slice(n).map(v => v / r[i]));
}
// global interpolation (A9.1): a degree-p curve through the points at parameters t (default chord length)
function interpCurve(P, p = 3, t = null, U = null) {
  const n = P.length - 1; p = Math.min(p, n);
  t = t || params(P); U = U || averagedKnots(t, p);
  const A = t.map(u => { const row = new Array(n + 1).fill(0), sp = findSpan(n, p, u, U), N = basisFuns(sp, u, p, U); for (let j = 0; j <= p; j++) row[sp - p + j] = N[j]; return row; });
  return { deg: p, knots: U, ctrl: solve(A, P) };
}
// a C2 cubic spline through values at t, returning first and second derivatives at each t (natural ends)
function splineDerivs(t, Y) {
  const n = t.length - 1, D1 = [], D2 = [];
  if (n === 1) { const d = mul(sub(Y[1], Y[0]), 1 / (t[1] - t[0])); return { D1: [d, d], D2: [zero(), zero()] }; }
  // second derivatives M_i of the natural cubic spline: tridiagonal system per coordinate
  const h = t.slice(1).map((v, i) => v - t[i]), A = [], B = [];
  for (let i = 0; i <= n; i++) {
    const row = new Array(n + 1).fill(0);
    if (i === 0 || i === n) { row[i] = 1; A.push(row); B.push(zero()); continue; }
    row[i - 1] = h[i - 1]; row[i] = 2 * (h[i - 1] + h[i]); row[i + 1] = h[i];
    A.push(row); B.push(mul(sub(mul(sub(Y[i + 1], Y[i]), 1 / h[i]), mul(sub(Y[i], Y[i - 1]), 1 / h[i - 1])), 6));
  }
  const M = solve(A, B);
  for (let i = 0; i <= n; i++) {
    const k = Math.min(i, n - 1), hk = h[k], x = t[i] - t[k];
    const d1 = add(mul(sub(Y[k + 1], Y[k]), 1 / hk), add(mul(M[k], -hk / 3 + x - x * x / (2 * hk)), mul(M[k + 1], -hk / 6 + x * x / (2 * hk))));
    D1.push(d1); D2.push(M[i]);
  }
  return { D1, D2 };
}

/* ---------- surfaces ---------- */
// ctrl[i][j]: i along u (0..nu-1), j along v
function surfaceDerivs(s, u, v, d = 2) { // S[k][l] = ∂^(k+l) S / ∂u^k ∂v^l, k + l <= d
  const pu = s.du, pv = s.dv, nu = s.ctrl.length - 1, nv = s.ctrl[0].length - 1;
  const du = Math.min(d, pu), dv = Math.min(d, pv);
  const su = findSpan(nu, pu, u, s.ku), sv = findSpan(nv, pv, v, s.kv);
  const Nu = dersBasisFuns(su, u, pu, du, s.ku), Nv = dersBasisFuns(sv, v, pv, dv, s.kv);
  const w = s.w, A = [], W = [];
  for (let k = 0; k <= d; k++) {
    A[k] = []; W[k] = [];
    for (let l = 0; l <= d - k; l++) {
      let a = zero(), ww = 0;
      if (k <= du && l <= dv) for (let i = 0; i <= pu; i++) for (let j = 0; j <= pv; j++) {
        const I = su - pu + i, J = sv - pv + j, wi = w ? w[I][J] : 1, b = Nu[k][i] * Nv[l][j] * wi;
        a = add(a, mul(s.ctrl[I][J], b)); ww += b;
      }
      A[k][l] = a; W[k][l] = ww;
    }
  }
  if (!w) return A;
  const S = [];
  for (let k = 0; k <= d; k++) {
    S[k] = [];
    for (let l = 0; l <= d - k; l++) {
      let v2 = A[k][l];
      for (let j = 1; j <= l; j++) v2 = sub(v2, mul(S[0][l - j], binom(l, j) * W[0][j]));
      for (let i = 1; i <= k; i++) {
        v2 = sub(v2, mul(S[k - i][l], binom(k, i) * W[i][0]));
        let v3 = zero(); for (let j = 1; j <= l; j++) v3 = add(v3, mul(S[k - i][l - j], binom(l, j) * W[i][j]));
        v2 = sub(v2, mul(v3, binom(k, i)));
      }
      S[k][l] = mul(v2, 1 / W[0][0]);
    }
  }
  return S;
}
function surfacePoint(s, u, v) { return surfaceDerivs(s, u, v, 0)[0][0]; }
// differential geometry at (u, v): point, unit normal, first and second fundamental forms, curvatures
function surfaceFrame(s, u, v) {
  const S = surfaceDerivs(s, u, v, 2), Su = S[1][0], Sv = S[0][1];
  const n = unit(cross(Su, Sv)), E = dot(Su, Su), F = dot(Su, Sv), G = dot(Sv, Sv);
  const L = dot(S[2][0], n), M = dot(S[1][1], n), N = dot(S[0][2], n), det = E * G - F * F || 1e-300;
  const K = (L * N - M * M) / det, H = (E * N - 2 * F * M + G * L) / (2 * det), disc = Math.sqrt(Math.max(0, H * H - K));
  return { p: S[0][0], Su, Sv, n, E, F, G, L, M, N, K, H, k1: H + disc, k2: H - disc };
}
// normal curvature of the surface along a direction t (in or near the tangent plane), signed against n
function normalCurvature(fr, t) {
  // write t = a Su + b Sv (least squares in the tangent plane)
  const E = fr.E, F = fr.F, G = fr.G, det = E * G - F * F || 1e-300, x = dot(t, fr.Su), y = dot(t, fr.Sv);
  const a = (G * x - F * y) / det, b = (E * y - F * x) / det;
  const I = E * a * a + 2 * F * a * b + G * b * b;
  return I > 1e-300 ? (fr.L * a * a + 2 * fr.M * a * b + fr.N * b * b) / I : 0;
}
// the nearest point on a surface: a seed from a grid, then Newton steps on (S - p)·Su = (S - p)·Sv = 0
function closestParam(s, p, seed = 12) {
  let best = [0.5, 0.5], bd = Infinity;
  for (let i = 0; i <= seed; i++) for (let j = 0; j <= seed; j++) { const u = i / seed, v = j / seed, d = len(sub(surfacePoint(s, u, v), p)); if (d < bd) { bd = d; best = [u, v]; } }
  let [u, v] = best;
  for (let it = 0; it < 30; it++) {
    const S = surfaceDerivs(s, u, v, 2), r = sub(S[0][0], p), Su = S[1][0], Sv = S[0][1];
    const f = dot(r, Su), g = dot(r, Sv), a = dot(Su, Su) + dot(r, S[2][0]), b = dot(Su, Sv) + dot(r, S[1][1]), c = dot(Sv, Sv) + dot(r, S[0][2]);
    const det = a * c - b * b; if (Math.abs(det) < 1e-300) break;
    const du = (-f * c + g * b) / det, dv = (-g * a + f * b) / det;
    u = Math.min(1, Math.max(0, u + du)); v = Math.min(1, Math.max(0, v + dv));
    if (Math.abs(du) + Math.abs(dv) < 1e-12) break;
  }
  return [u, v];
}
function insertKnotU(s, u, times = 1) { // knot insertion in u: column by column through the curve routine
  const cols = s.ctrl[0].map((_, j) => insertKnot({ deg: s.du, knots: s.ku, ctrl: s.ctrl.map(r => r[j]), w: s.w && s.w.map(r => r[j]) }, u, times));
  return { du: s.du, dv: s.dv, ku: cols[0].knots, kv: s.kv.slice(), ctrl: cols[0].ctrl.map((_, i) => cols.map(c => c.ctrl[i])), w: s.w ? cols[0].ctrl.map((_, i) => cols.map(c => c.w[i])) : undefined };
}
const transpose = s => ({ du: s.dv, dv: s.du, ku: s.kv, kv: s.ku, ctrl: s.ctrl[0].map((_, j) => s.ctrl.map(r => r[j])), w: s.w ? s.w[0].map((_, j) => s.w.map(r => r[j])) : undefined });
function insertKnotV(s, v, times = 1) { return transpose(insertKnotU(transpose(s), v, times)); }
function isoCurve(s, dir, t) { // the u- (dir 'u': u varies, v = t) or v-iso curve as a B-spline
  if (dir === 'u') { // evaluate the v-basis at t and combine each u-row
    const nv = s.ctrl[0].length - 1, sp = findSpan(nv, s.dv, t, s.kv), N = basisFuns(sp, t, s.dv, s.kv);
    if (s.w) {
      const ctrl = [], w = [];
      for (const [i, row] of s.ctrl.entries()) { let a = zero(), ww = 0; for (let j = 0; j <= s.dv; j++) { const J = sp - s.dv + j; a = add(a, mul(row[J], N[j] * s.w[i][J])); ww += N[j] * s.w[i][J]; } ctrl.push(mul(a, 1 / ww)); w.push(ww); }
      return { deg: s.du, knots: s.ku.slice(), ctrl, w };
    }
    return { deg: s.du, knots: s.ku.slice(), ctrl: s.ctrl.map(row => { let a = zero(); for (let j = 0; j <= s.dv; j++) a = add(a, mul(row[sp - s.dv + j], N[j])); return a; }) };
  }
  return isoCurve(transpose(s), 'u', t);
}
// a triangle mesh of the surface: (nu+1)×(nv+1) points, with normals and the parameters of every vertex
function tessellate(s, nu = 32, nv = 32) {
  const P = [], N = [], UV = [], T = [];
  for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
    const u = i / nu, v = j / nv, S = surfaceDerivs(s, u, v, 1);
    P.push(S[0][0]); N.push(unit(cross(S[1][0], S[0][1]))); UV.push([u, v]);
  }
  const id = (i, j) => i * (nv + 1) + j;
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) T.push([id(i, j), id(i + 1, j), id(i + 1, j + 1)], [id(i, j), id(i + 1, j + 1), id(i, j + 1)]);
  return { P, N, UV, T, nu, nv };
}
// the four boundary curves of a surface, in the order v=0, u=1, v=1, u=0 (as B-splines)
function boundaryCurves(s) { return [isoCurve(s, 'u', 0), isoCurve(s, 'v', 1), isoCurve(s, 'u', 1), isoCurve(s, 'v', 0)]; }
// flattened for the kernel (gmsh addBSplineSurface: points with u running fastest, knots without repeats)
function toKernel(s) {
  const nu = s.ctrl.length, nv = s.ctrl[0].length, pts = [], w = [];
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { pts.push(s.ctrl[i][j].slice()); w.push(s.w ? s.w[i][j] : 1); }
  const mult = K => { const k = [], m = []; for (const x of K) { if (k.length && Math.abs(x - k[k.length - 1]) < 1e-12) m[m.length - 1]++; else { k.push(x); m.push(1); } } return { k, m }; };
  const U = mult(s.ku), V = mult(s.kv);
  return { nu, nv, du: s.du, dv: s.dv, pts, weights: s.w ? w : [], knotsU: U.k, multU: U.m, knotsV: V.k, multV: V.m };
}

/* ---------- building surfaces ---------- */
// resample a polyline into n points evenly by length (closed: no repeated end point)
function resample(P, n, closed = false) {
  const Q = closed ? [...P, P[0]] : P, d = [0];
  for (let i = 1; i < Q.length; i++) d.push(d[i - 1] + len(sub(Q[i], Q[i - 1])));
  const T = d[d.length - 1], m = closed ? n : n - 1, out = [];
  for (let k = 0; k < n; k++) {
    const s = T * k / m; let i = 1; while (i < d.length - 1 && d[i] < s) i++;
    const a = d[i - 1], b = d[i]; out.push(lerp(Q[i - 1], Q[i], b > a ? (s - a) / (b - a) : 0));
  }
  return out;
}
// A loft through sections (each an array of N matching points, open), as a B-spline: cubic across the sections'
// points (u), quintic Hermite between sections (v). Each section k may carry a condition:
//   { kind: 'none' | 'normal' | 'tangent' | 'curvature', w: weight, geom: p => { n, kn: t => normal curvature } }
// 'normal' needs geom(p).n to be the direction to leave along (the section's plane normal); 'tangent' keeps the
// cross derivative in the face's tangent plane (G1); 'curvature' also matches the face's normal curvature (G2).
// Conditions apply on the first and last sections; inner sections are passed through with C2 continuity.
function loftG2(sections, conds = {}, o = {}) {
  const m = sections.length; if (m < 2) throw new Error('Pick two curves or more');
  const N = sections[0].length;
  if (sections.some(s => s.length !== N)) throw new Error('The sections must have the same number of points');
  // v parameters of the sections: average chord length between corresponding points
  const tv = [0]; for (let k = 1; k < m; k++) { let s = 0; for (let i = 0; i < N; i++) s += len(sub(sections[k][i], sections[k - 1][i])); tv.push(tv[k - 1] + s / N); }
  const Tv = tv[m - 1] || 1; for (let k = 0; k < m; k++) tv[k] /= Tv;
  // natural derivatives in v at every sample: a C2 cubic spline through the sections
  const D1 = [], D2 = [];
  for (let i = 0; i < N; i++) { const r = splineDerivs(tv, sections.map(s => s[i])); r.D1.forEach((d, k) => { (D1[k] = D1[k] || [])[i] = d; }); r.D2.forEach((d, k) => { (D2[k] = D2[k] || [])[i] = d; }); }
  // the end conditions replace the natural derivatives on the first and last section
  const applyCond = (k, sgn) => {
    const c = conds[k === 0 ? 'start' : 'end']; if (!c || !c.kind || c.kind === 'none') return;
    const w = c.w == null ? 1 : +c.w;
    for (let i = 0; i < N; i++) {
      const p = sections[k][i], g = c.geom(p, i), d = D1[k][i], mag = len(d) * w;
      if (c.kind === 'normal') {
        const n = dot(g.n, d) * sgn >= 0 ? g.n : mul(g.n, -1); // leave toward the other sections
        D1[k][i] = mul(unit(n), mag); D2[k][i] = zero();
        continue;
      }
      // tangent plane of the face: drop the normal part, keep the direction toward the other sections
      const n = unit(g.n); let t = sub(d, mul(n, dot(d, n)));
      if (len(t) < 1e-9 * (len(d) + 1e-300)) throw new Error('A section leaves straight out of the face it should be tangent to');
      t = mul(unit(t), mag); D1[k][i] = t;
      if (c.kind === 'curvature') {
        // S'' = κn(t̂)·|S'|²·n + (the natural second derivative's tangential part)
        const kn = g.kn ? g.kn(unit(t)) : 0, d2 = D2[k][i], tan2 = sub(d2, mul(n, dot(d2, n)));
        D2[k][i] = add(mul(n, kn * dot(t, t)), tan2);
      } // 'tangent' (G1 only): the natural second derivative stays, so the surface bends as the sections ask
    }
  };
  applyCond(0, 1); applyCond(m - 1, -1);
  // control rows in v: quintic Bezier pieces between consecutive sections (knots with multiplicity 5 inside)
  const rows = []; // rows[r][i]: the r-th row in v at sample i
  for (let k = 0; k < m - 1; k++) {
    const h = tv[k + 1] - tv[k];
    const row = f => Array.from({ length: N }, (_, i) => f(i));
    const A = i => sections[k][i], B = i => sections[k + 1][i];
    const P = [
      row(i => A(i)),
      row(i => add(A(i), mul(D1[k][i], h / 5))),
      row(i => add(add(A(i), mul(D1[k][i], 2 * h / 5)), mul(D2[k][i], h * h / 20))),
      row(i => add(sub(B(i), mul(D1[k + 1][i], 2 * h / 5)), mul(D2[k + 1][i], h * h / 20))),
      row(i => sub(B(i), mul(D1[k + 1][i], h / 5))),
      row(i => B(i)),
    ];
    if (k) P.shift();
    rows.push(...P);
  }
  const kv = [0, 0, 0, 0, 0, 0]; for (let k = 1; k < m - 1; k++) kv.push(tv[k], tv[k], tv[k], tv[k], tv[k]); kv.push(1, 1, 1, 1, 1, 1);
  // u: one cubic interpolation basis shared by all rows (average chord parameters over the sections)
  const pu = Math.min(o.du || 3, N - 1), tu = new Array(N).fill(0);
  for (const s of sections) params(s).forEach((x, i) => { tu[i] += x / m; });
  const ku = averagedKnots(tu, pu);
  const cols = rows.map(r => interpCurve(r, pu, tu, ku).ctrl); // cols[r][i]
  const ctrl = Array.from({ length: N }, (_, i) => cols.map(c => c[i]));
  return { du: pu, dv: 5, ku, kv, ctrl, tv, tu };
}
// Least-squares fit of a surface to scattered points with known parameters (or projected onto their best plane),
// with a small smoothing term (thin plate on the control net) so sparse data still gives a fair surface.
function bestPlane(P) {
  const c = mul(P.reduce(add, zero()), 1 / P.length);
  // smallest eigenvector of the covariance by inverse iteration
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of P) { const d = sub(p, c); for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) C[a][b] += d[a] * d[b]; }
  let n = [0.3, 0.5, 0.8];
  const tr = C[0][0] + C[1][1] + C[2][2] || 1, Cs = C.map((r, a) => r.map((v, b) => v / tr + (a === b ? 1e-9 : 0)));
  for (let it = 0; it < 60; it++) { const x = solve(Cs, [[n[0]], [n[1]], [n[2]]]).map(r => r[0]); n = unit(x); }
  const ref = Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], ex = unit(cross(ref, n)), ey = cross(n, ex);
  return { o: c, n, ex, ey };
}
function fitSurface(points, o = {}) {
  const nu = o.nu || 8, nv = o.nv || 8, pu = Math.min(o.du || 3, nu - 1), pv = Math.min(o.dv || 3, nv - 1), lam = o.smooth == null ? 1e-4 : o.smooth;
  let uv = o.uv;
  if (!uv) { // parameters from the projection onto the best-fit plane, scaled to [0,1]²
    const pl = bestPlane(points), xy = points.map(p => { const d = sub(p, pl.o); return [dot(d, pl.ex), dot(d, pl.ey)]; });
    const x0 = Math.min(...xy.map(a => a[0])), x1 = Math.max(...xy.map(a => a[0])), y0 = Math.min(...xy.map(a => a[1])), y1 = Math.max(...xy.map(a => a[1]));
    uv = xy.map(([x, y]) => [(x - x0) / (x1 - x0 || 1), (y - y0) / (y1 - y0 || 1)]);
  }
  const ku = clampedKnots(nu, pu), kv = clampedKnots(nv, pv), n = nu * nv, id = (i, j) => i * nv + j;
  const A = Array.from({ length: n }, () => new Array(n).fill(0)), B = Array.from({ length: n }, zero);
  points.forEach((p, k) => {
    const [u, v] = uv[k], su = findSpan(nu - 1, pu, u, ku), sv = findSpan(nv - 1, pv, v, kv), Nu = basisFuns(su, u, pu, ku), Nv = basisFuns(sv, v, pv, kv), idx = [], val = [];
    for (let i = 0; i <= pu; i++) for (let j = 0; j <= pv; j++) { idx.push(id(su - pu + i, sv - pv + j)); val.push(Nu[i] * Nv[j]); }
    for (let a = 0; a < idx.length; a++) { B[idx[a]] = add(B[idx[a]], mul(p, val[a])); for (let b = 0; b < idx.length; b++) A[idx[a]][idx[b]] += val[a] * val[b]; }
  });
  // smoothing: second differences of the control net in both directions
  const w = lam * points.length / n, addD2 = (a, b, c) => { const r = [[a, 1], [b, -2], [c, 1]]; for (const [x, vx] of r) for (const [y, vy] of r) A[x][y] += w * vx * vy; };
  for (let i = 0; i < nu; i++) for (let j = 1; j < nv - 1; j++) addD2(id(i, j - 1), id(i, j), id(i, j + 1));
  for (let j = 0; j < nv; j++) for (let i = 1; i < nu - 1; i++) addD2(id(i - 1, j), id(i, j), id(i + 1, j));
  for (let k = 0; k < n; k++) A[k][k] += 1e-12;
  const X = solve(A, B);
  const s = { du: pu, dv: pv, ku, kv, ctrl: Array.from({ length: nu }, (_, i) => Array.from({ length: nv }, (_, j) => X[id(i, j)])) };
  let rms = 0, max = 0; points.forEach((p, k) => { const d = len(sub(surfacePoint(s, uv[k][0], uv[k][1]), p)); rms += d * d; max = Math.max(max, d); });
  s.fit = { rms: Math.sqrt(rms / points.length), max };
  return s;
}

/* ---------- n-sided fill: a thin plate over a polar grid ---------- */
// boundary: closed loop of 3D points (N, evenly spaced). conds[i] for boundary point i:
//   null (contact: position only) or { m: inward-continuation direction (unit, in the neighbouring face, pointing
//   from the face across the edge into the fill), n: face normal, kn: normal curvature along m, g2: boolean }
// points: extra 3D points the surface must pass through. Returns rings of points (ring 0 = boundary) and triangles.
function fillPatch(boundary, conds = [], o = {}) {
  const N = boundary.length, K = o.rings || Math.max(6, Math.min(16, Math.round(N / 4)));
  const pl = bestPlane(boundary), c3 = mul(boundary.reduce(add, zero()), 1 / N);
  const flat = p => { const d = sub(p, pl.o); return [dot(d, pl.ex), dot(d, pl.ey)]; };
  const B2 = boundary.map(flat), c2 = flat(c3);
  // the initial layout: rings shrinking toward the centre in the plane, ring K a single centre node
  const layout = (j, k) => k >= K ? c2 : [B2[j][0] + (c2[0] - B2[j][0]) * k / K, B2[j][1] + (c2[1] - B2[j][1]) * k / K];
  const order = o.order || (conds.some(c => c && c.g2) ? 3 : conds.some(c => c) ? 2 : 1);
  // unknowns: ring 1..K-1 (N each) and the centre
  const idx = (j, k) => k >= K ? (K - 1) * N : (k - 1) * N + ((j % N) + N) % N, nU = (K - 1) * N + 1;
  // known nodes: ring 0 = boundary; ghost rings -1, -2 from the neighbouring faces only with o.ghosts (the direct
  // condition rows below replace them by default: on this grid the two do not agree, and together they kink the plate)
  const step = j => { const a = layout(j, 0), b = layout(j, 1); return Math.hypot(a[0] - b[0], a[1] - b[1]); };
  const known = new Map(); // key 'j,k' for k <= 0
  for (let j = 0; j < N; j++) {
    known.set(`${j},0`, boundary[j]);
    const c = conds[j];
    for (const k of [-1, -2]) {
      if (c && o.ghosts) { const s = step(j) * -k; known.set(`${j},${k}`, add(sub(boundary[j], mul(c.m, s)), mul(c.n, c.g2 ? 0.5 * c.kn * s * s : 0))); }
      else known.set(`${j},${k}`, null); // contact edges: no ghost (rows that need it are dropped)
    }
  }
  // forced points: the nearest free node in the layout takes the point
  const forced = new Map();
  for (const p of o.points || []) {
    const q = flat(p); let best = null, bd = Infinity;
    for (let k = 1; k <= K; k++) for (let j = 0; j < (k >= K ? 1 : N); j++) { const l = layout(j, k), d = Math.hypot(l[0] - q[0], l[1] - q[1]); if (d < bd) { bd = d; best = idx(j, k); } }
    forced.set(best, p);
  }
  // neighbours of a node (j,k) on the grid, with weights 1/d² from the layout
  const nbrs = (j, k) => {
    if (k >= K) return Array.from({ length: N }, (_, jj) => [jj, K - 1]);
    const r = [[j - 1, k], [j + 1, k], [j, k - 1], [j, k + 1]];
    return r.map(([a, b]) => [((a % N) + N) % N, b]);
  };
  const wts = (j, k, nb) => { const p = layout(j, k); return nb.map(([a, b]) => { const q = layout(a, b), d2 = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2; return 1 / Math.max(d2, 1e-12); }); };
  // the operator L applied symbolically: L(x)_node = Σ w (x_nb - x_node) / Σ w, as a sparse row over nodes
  const lapRow = (j, k) => {
    const nb = nbrs(j, k), w = wts(j, k, nb), S = w.reduce((a, b) => a + b, 0), row = new Map([[`${j},${k}`, -1]]);
    nb.forEach(([a, b], t) => { const key = `${a},${Math.min(b, K)}`; row.set(key, (row.get(key) || 0) + w[t] / S); });
    return row;
  };
  const compose = (row, depth) => { // L^depth as a sparse row
    let cur = row;
    for (let d = 1; d < depth; d++) {
      const next = new Map();
      for (const [key, c] of cur) {
        const [j, k] = key.split(',').map(Number);
        if (k <= -2) return null; // would need a ring that does not exist
        const r = lapRow(j, k); for (const [k2, c2] of r) next.set(k2, (next.get(k2) || 0) + c * c2);
      }
      cur = next;
    }
    return cur;
  };
  // equations: L^order x = 0 at every free node (and at boundary nodes for higher orders where ghosts allow)
  const rowsA = [], rowsB = [];
  const emit = (j, k) => {
    if (k >= 1 && forced.has(idx(j, k))) return; // a forced node is known, not solved for
    const r = compose(lapRow(j, k), order); if (!r) return;
    const a = new Map(); let b = zero(), ok = true;
    for (const [key, c] of r) {
      const [jj, kk] = key.split(',').map(Number);
      if (kk <= 0) { const v = known.get(`${jj},${kk}`); if (!v) { ok = false; break; } b = sub(b, mul(v, c)); }
      else { const u = idx(jj, kk); if (forced.has(u)) b = sub(b, mul(forced.get(u), c)); else a.set(u, (a.get(u) || 0) + c); }
    }
    if (ok && a.size) { rowsA.push(a); rowsB.push(b); }
  };
  for (let k = 1; k < K; k++) for (let j = 0; j < N; j++) emit(j, k);
  emit(0, K);
  if (order >= 2) for (let j = 0; j < N; j++) if (conds[j]) emit(j, 0);
  if (order >= 3) for (let j = 0; j < N; j++) if (conds[j] && conds[j].g2) emit(j, -1);
  // the edge conditions, heavily weighted: the slope and curvature down each spoke at the edge, by one-sided
  // differences (third and second order; rings are evenly spaced, h apart, along the spoke):
  //   (-11P0 + 18P1 - 9P2 + 2P3) / 6h = m      (2P0 - 5P1 + 4P2 - P3) / h² = kn n
  // (they take the place of the L^order rows next to the edge, which would need ghost rings)
  const W = o.weight || 20;
  if (K >= 4) for (let j = 0; j < N; j++) {
    const c = conds[j]; if (!c) continue;
    const h = step(j), P0 = boundary[j], put = (cs, rhs) => {
      const a = new Map(); let b = mul(rhs, W);
      cs.forEach((cc, t) => { const u = idx(j, t + 1); if (forced.has(u)) b = sub(b, mul(forced.get(u), cc * W)); else a.set(u, (a.get(u) || 0) + cc * W); });
      rowsA.push(a); rowsB.push(b);
    };
    put([18 / 18, -9 / 18, 2 / 18], mul(add(mul(c.m, 6 * h), mul(P0, 11)), 1 / 18));
    if (c.g2) put([-5 / 5, 4 / 5, -1 / 5], mul(sub(mul(c.n, c.kn * h * h), mul(P0, 2)), 1 / 5));
  }
  // weak pull toward the planar layout lifted onto the boundary's mean height keeps the system well posed
  const guess = (j, k) => { const l = layout(j, k), b = boundary[j], t = k / K; return add(add(pl.o, add(mul(pl.ex, l[0]), mul(pl.ey, l[1]))), mul(pl.n, (1 - t) * dot(sub(b, pl.o), pl.n) + t * dot(sub(c3, pl.o), pl.n))); };
  // normal equations (dense; a few hundred unknowns)
  const free = []; for (let u = 0; u < nU; u++) if (!forced.has(u)) free.push(u);
  const col = new Map(free.map((u, i) => [u, i])), n = free.length;
  const A = Array.from({ length: n }, () => new Array(n).fill(0)), Bv = Array.from({ length: n }, zero);
  rowsA.forEach((r, t) => {
    const ent = [...r].filter(([u]) => col.has(u)).map(([u, c]) => [col.get(u), c]), b = rowsB[t];
    for (const [x, cx] of ent) { Bv[x] = add(Bv[x], mul(b, cx)); for (const [y, cy] of ent) A[x][y] += cx * cy; }
  });
  const eps = 1e-10;
  for (let u = 0; u < nU; u++) if (col.has(u)) { const i = col.get(u), k = u === (K - 1) * N ? K : Math.floor(u / N) + 1, j = u % N; A[i][i] += eps; Bv[i] = add(Bv[i], mul(guess(j, k), eps)); }
  const X = solve(A, Bv);
  const at = (j, k) => { if (k === 0) return boundary[j]; const u = idx(j, k); return forced.has(u) ? forced.get(u) : X[col.get(u)]; };
  const rings = []; for (let k = 0; k < K; k++) rings.push(Array.from({ length: N }, (_, j) => at(j, k)));
  const centre = at(0, K);
  // triangles: quads between rings, a fan at the centre. Vertex index: k*N + j, centre K*N
  const P = [...rings.flat(), centre], T = [];
  for (let k = 0; k < K - 1; k++) for (let j = 0; j < N; j++) { const a = k * N + j, b = k * N + (j + 1) % N, c = (k + 1) * N + (j + 1) % N, d = (k + 1) * N + j; T.push([a, b, c], [a, c, d]); }
  for (let j = 0; j < N; j++) T.push([(K - 1) * N + j, (K - 1) * N + (j + 1) % N, K * N]);
  // the layout as surface parameters: every vertex's place in the plane, scaled into [m, 1 - m]²
  const lay = []; for (let k = 0; k < K; k++) for (let j = 0; j < N; j++) lay.push(layout(j, k)); lay.push(c2);
  const xs = lay.map(q => q[0]), ys = lay.map(q => q[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), sx = Math.max(...xs) - x0 || 1, sy = Math.max(...ys) - y0 || 1, mg = 0.04;
  const uv = lay.map(([x, y]) => [mg + (1 - 2 * mg) * (x - x0) / sx, mg + (1 - 2 * mg) * (y - y0) / sy]);
  return { rings, centre, P, T, K, N, order, plane: pl, uv, uvBoundary: uv.slice(0, N) };
}
// a fill as one trimmed B-spline: fitted to the solved points over their planar layout (fillPatch uv); the trim
// is the boundary in parameter space. Returns the surface, its trim and the fit's errors.
function fitFill(fp, o = {}) {
  const s = fitSurface(fp.P, { uv: fp.uv, nu: o.nu || 20, nv: o.nv || 20, smooth: o.smooth == null ? 1e-5 : o.smooth });
  // how far the trimmed surface's edge strays from the boundary points
  let edge = 0; fp.uvBoundary.forEach(([u, v], j) => { edge = Math.max(edge, len(sub(surfacePoint(s, u, v), fp.rings[0][j]))); });
  return { surf: s, trim: fp.uvBoundary, rms: s.fit.rms, max: s.fit.max, edge };
}

/* ---------- continuity across an edge ---------- */
// sides: two evaluators p => { p (nearest point on that face), n (unit normal), kn: t => normal curvature }
// along: sample points on the shared edge with the cross direction t at each (unit, in the edge's normal plane)
function continuity(A, B, samples) {
  let g0 = 0, g1 = 0, g2 = 0, g2rel = 0;
  for (const { p, t } of samples) {
    const a = A(p), b = B(p);
    g0 = Math.max(g0, len(sub(a.p, b.p)));
    const c = Math.abs(dot(a.n, b.n)), ang = Math.acos(Math.min(1, c)) * 180 / Math.PI; g1 = Math.max(g1, ang);
    // normal curvatures across the edge, both measured against a's normal
    const sg = dot(a.n, b.n) >= 0 ? 1 : -1, ka = a.kn(t), kb = sg * b.kn(t), d = Math.abs(ka - kb);
    g2 = Math.max(g2, d); g2rel = Math.max(g2rel, d / Math.max(Math.abs(ka), Math.abs(kb), 1e-9));
  }
  const level = g0 > 1e-3 ? 'none' : g1 > 0.5 ? 'G0' : g2 > 1e-3 && g2rel > 0.02 ? 'G1' : 'G2';
  return { gap: g0, angle: g1, curvature: g2, curvatureRel: g2rel, level };
}
// evaluators for the kinds of face Planform knows exactly
const faceEval = {
  plane: (o, n) => p => { const nn = unit(n); return { p: sub(p, mul(nn, dot(sub(p, o), nn))), n: nn, kn: () => 0 }; },
  cylinder: (o, d, r) => p => { // outward normal; normal curvature -(1 - (t·d)²)/r
    const dd = unit(d), q = sub(p, o), ax = add(o, mul(dd, dot(q, dd))), rad = unit(sub(p, ax));
    return { p: add(ax, mul(rad, r)), n: rad, kn: t => -(1 - dot(unit(t), dd) ** 2) / r };
  },
  sphere: (o, r) => p => { const rad = unit(sub(p, o)); return { p: add(o, mul(rad, r)), n: rad, kn: () => -1 / r }; },
  nurbs: s => p => { const [u, v] = closestParam(s, p), fr = surfaceFrame(s, u, v); return { p: fr.p, n: fr.n, kn: t => normalCurvature(fr, t), uv: [u, v] }; },
};

/* ---------- freeform: a control net moved by the user ---------- */
// base: { o, ex, ey, w, h } (a rectangle) or a surface; size nu × nv control points, degree p.
// moves: { 'i,j': [dx, dy, dz] }; sym: 'none' | 'u' | 'v' | 'uv' mirrors moves across the middle of the net
// (the mirrored move is reflected through the plane that holds the base's other axis and its normal);
// smooth 0..1 spreads every move over its neighbours.
function freeform(base, o = {}) {
  const nu = Math.max(2, o.nu || 6), nv = Math.max(2, o.nv || 6), p = Math.min(o.deg || 3, nu - 1, nv - 1);
  let s;
  if (base.ctrl) s = { du: base.du, dv: base.dv, ku: base.ku.slice(), kv: base.kv.slice(), ctrl: base.ctrl.map(r => r.map(q => q.slice())), w: base.w };
  else {
    const ctrl = Array.from({ length: nu }, (_, i) => Array.from({ length: nv }, (_, j) => add(base.o, add(mul(base.ex, base.w * (i / (nu - 1) - 0.5)), mul(base.ey, base.h * (j / (nv - 1) - 0.5))))));
    s = { du: p, dv: p, ku: clampedKnots(nu, p), kv: clampedKnots(nv, p), ctrl };
  }
  const NU = s.ctrl.length, NV = s.ctrl[0].length, D = Array.from({ length: NU }, () => Array.from({ length: NV }, zero));
  const ex = base.ex || unit(sub(s.ctrl[NU - 1][0], s.ctrl[0][0])), ey = base.ey || unit(sub(s.ctrl[0][NV - 1], s.ctrl[0][0]));
  const reflect = (d, axis) => sub(d, mul(axis, 2 * dot(d, axis))); // mirror a move across the plane normal to axis
  const put = (i, j, d) => { if (i >= 0 && j >= 0 && i < NU && j < NV) D[i][j] = add(D[i][j], d); };
  const sym = o.sym || 'none';
  for (const [key, d] of Object.entries(o.moves || {})) {
    const [i, j] = key.split(',').map(Number); if (!(i >= 0 && j >= 0 && i < NU && j < NV)) continue;
    const mi = NU - 1 - i, mj = NV - 1 - j, seen = new Set();
    const go = (a, b, v) => { const k = a + ',' + b; if (seen.has(k)) return; seen.add(k); put(a, b, v); };
    go(i, j, d);
    if (sym === 'u' || sym === 'uv') go(mi, j, reflect(d, ex));
    if (sym === 'v' || sym === 'uv') go(i, mj, reflect(d, ey));
    if (sym === 'uv') go(mi, mj, reflect(reflect(d, ex), ey));
  }
  const sm = Math.max(0, Math.min(1, +o.smooth || 0));
  if (sm > 0) { // a few Laplacian passes on the move field (edges keep their own moves)
    let cur = D;
    for (let it = 0; it < Math.round(sm * 12); it++) {
      cur = cur.map((r, i) => r.map((d, j) => {
        const nb = [[i - 1, j], [i + 1, j], [i, j - 1], [i, j + 1]].filter(([a, b]) => a >= 0 && b >= 0 && a < NU && b < NV);
        const avg = mul(nb.reduce((acc, [a, b]) => add(acc, cur[a][b]), zero()), 1 / nb.length);
        return lerp(d, avg, 0.5);
      }));
      for (const key of Object.keys(o.moves || {})) { const [i, j] = key.split(',').map(Number); if (cur[i] && cur[i][j]) cur[i][j] = D[i][j]; }
    }
    for (let i = 0; i < NU; i++) for (let j = 0; j < NV; j++) D[i][j] = cur[i][j];
  }
  s.ctrl = s.ctrl.map((r, i) => r.map((q, j) => add(q, D[i][j])));
  return s;
}

/* ---------- curvature of a triangle mesh (for faces that are not NURBS) ---------- */
// per-vertex Gaussian (angle defect / mixed area) and mean curvature (cotangent Laplacian); P: [[x,y,z]], T: [[a,b,c]]
function meshCurvature(P, T) {
  const n = P.length, defect = new Array(n).fill(2 * Math.PI), area = new Array(n).fill(0), Lap = Array.from({ length: n }, zero), Nrm = Array.from({ length: n }, zero), boundary = new Map();
  for (const [a, b, c] of T) {
    const A = P[a], B = P[b], C = P[c], nf = cross(sub(B, A), sub(C, A)), ar = len(nf) / 2; if (ar < 1e-300) continue;
    for (const [i, j, k] of [[a, b, c], [b, c, a], [c, a, b]]) {
      const e1 = sub(P[j], P[i]), e2 = sub(P[k], P[i]);
      defect[i] -= Math.acos(Math.max(-1, Math.min(1, dot(e1, e2) / (len(e1) * len(e2) || 1))));
      area[i] += ar / 3; Nrm[i] = add(Nrm[i], nf);
      // cot of the angle at k weights edge (i, j)
      const u = sub(P[i], P[k]), v = sub(P[j], P[k]), cot = dot(u, v) / (len(cross(u, v)) || 1e-300);
      Lap[i] = add(Lap[i], mul(sub(P[j], P[i]), cot / 2)); Lap[j] = add(Lap[j], mul(sub(P[i], P[j]), cot / 2));
      const key = Math.min(i, j) + ',' + Math.max(i, j); boundary.set(key, (boundary.get(key) || 0) + 1);
    }
  }
  const onB = new Set(); for (const [key, c] of boundary) if (c === 1) key.split(',').forEach(x => onB.add(+x));
  return P.map((_, i) => {
    if (!area[i] || onB.has(i)) return { K: 0, H: 0, edge: true };
    const nn = unit(Nrm[i]), Hv = mul(Lap[i], 1 / (2 * area[i]));
    return { K: defect[i] / area[i], H: -dot(Hv, nn) / 1 };
  });
}

return {
  // vectors (handy for callers)
  v: { add, sub, mul, dot, cross, len, unit, lerp },
  findSpan, basisFuns, dersBasisFuns, clampedKnots, averagedKnots, params, solve,
  curvePoint, curveDerivs, curveCurvature, insertKnot, interpCurve, splineDerivs,
  surfacePoint, surfaceDerivs, surfaceFrame, normalCurvature, closestParam, insertKnotU, insertKnotV, isoCurve, tessellate, boundaryCurves, toKernel, transpose,
  resample, loftG2, bestPlane, fitSurface, fillPatch, fitFill, continuity, faceEval, freeform, meshCurvature,
};
});
