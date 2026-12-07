// Planform Sketch: geometric and dimensional constraints for Planform 2D drawings, in the spirit of
// FreeCAD's Sketcher. solve() moves the constrained entities as little as possible so that every
// constraint holds, and reports the degrees of freedom left, conflicts and redundancies.
// Entities are Planform 2D objects: line {a,b}, circle {c,r}, arc {c,r,a0,a1} (radians, counter-clockwise),
// poly {pts}. No dependencies: Planform 2D loads it as window.PlanformSketch, node's tests with require().
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformSketch = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

/* ---------- references ----------
   point:  { id, k }  k = 'a' | 'b' (line ends), 'c' (centre), 's' | 'e' (arc start/end), or a polyline vertex index
   curve:  { id }     a line, circle or arc;  { id, seg } a polyline segment                                     */

// constraint types: what to pick, in order, and whether there is a value
const TYPES = {
  coincident:    { label: 'Coincident', picks: ['point', 'point'] },
  onobject:      { label: 'Point on object', picks: ['point', 'curve'] },
  horizontal:    { label: 'Horizontal', picks: ['line'] },
  vertical:      { label: 'Vertical', picks: ['line'] },
  parallel:      { label: 'Parallel', picks: ['line', 'line'] },
  perpendicular: { label: 'Perpendicular', picks: ['line', 'line'] },
  tangent:       { label: 'Tangent', picks: ['curve', 'curve'] },
  equal:         { label: 'Equal', picks: ['curve', 'curve'] },
  symmetric:     { label: 'Symmetric', picks: ['point', 'point', 'line'] },
  midpoint:      { label: 'Midpoint', picks: ['point', 'line'] },
  lock:          { label: 'Lock', picks: ['point'], value: 'point' },
  distance:      { label: 'Distance', picks: ['point', 'point'], value: 'length' },
  length:        { label: 'Length', picks: ['line'], value: 'length' },
  pointline:     { label: 'Distance to line', picks: ['point', 'line'], value: 'length' },
  hdistance:     { label: 'Horizontal distance', picks: ['point', 'point'], value: 'length' },
  vdistance:     { label: 'Vertical distance', picks: ['point', 'point'], value: 'length' },
  radius:        { label: 'Radius', picks: ['circle'], value: 'length' },
  diameter:      { label: 'Diameter', picks: ['circle'], value: 'length' },
  angle:         { label: 'Angle', picks: ['line', 'line'], value: 'angle' },
};

/* ---------- variables ---------- */
// each entity a constraint touches gets slots in the variable vector
function slotsOf(e) {
  switch (e.t) {
    case 'line': return 4;
    case 'circle': return 3;
    case 'arc': return 5;
    case 'poly': return e.pts.length * 2;
  }
  return 0;
}
function readEnt(e, X, o) {
  switch (e.t) {
    case 'line': X[o] = e.a.x; X[o + 1] = e.a.y; X[o + 2] = e.b.x; X[o + 3] = e.b.y; break;
    case 'circle': X[o] = e.c.x; X[o + 1] = e.c.y; X[o + 2] = e.r; break;
    case 'arc': X[o] = e.c.x; X[o + 1] = e.c.y; X[o + 2] = e.r; X[o + 3] = e.a0; X[o + 4] = e.a1; break;
    case 'poly': e.pts.forEach((p, i) => { X[o + 2 * i] = p.x; X[o + 2 * i + 1] = p.y; }); break;
  }
}
function writeEnt(e, X, o) {
  const TAU = Math.PI * 2, norm = a => ((a % TAU) + TAU) % TAU;
  switch (e.t) {
    case 'line': e.a = { x: X[o], y: X[o + 1] }; e.b = { x: X[o + 2], y: X[o + 3] }; break;
    case 'circle': e.c = { x: X[o], y: X[o + 1] }; e.r = Math.abs(X[o + 2]); break;
    case 'arc': e.c = { x: X[o], y: X[o + 1] }; e.r = Math.abs(X[o + 2]); e.a0 = norm(X[o + 3]); e.a1 = norm(X[o + 4]); break;
    case 'poly': e.pts = e.pts.map((_, i) => ({ x: X[o + 2 * i], y: X[o + 2 * i + 1] })); break;
  }
}
function layout(ents, ids) {
  const byId = new Map(ents.map(e => [e.id, e])), off = new Map(); let n = 0;
  for (const id of ids) { const e = byId.get(id); if (!e || !slotsOf(e) || off.has(id)) continue; off.set(id, n); n += slotsOf(e); }
  return { byId, off, n };
}
// point reference -> [x, y] read from X
function pointAt(L, ref, X) {
  const e = L.byId.get(ref.id), o = L.off.get(ref.id); if (!e || o === undefined) return null;
  switch (e.t) {
    case 'line': return ref.k === 'b' ? [X[o + 2], X[o + 3]] : [X[o], X[o + 1]];
    case 'circle': return [X[o], X[o + 1]];
    case 'arc': {
      if (ref.k === 'c') return [X[o], X[o + 1]];
      const a = ref.k === 'e' ? X[o + 4] : X[o + 3];
      return [X[o] + X[o + 2] * Math.cos(a), X[o + 1] + X[o + 2] * Math.sin(a)];
    }
    case 'poly': { const i = +ref.k; return i >= 0 && i < e.pts.length ? [X[o + 2 * i], X[o + 2 * i + 1]] : null; }
  }
  return null;
}
// curve reference -> { kind: 'line', p, q } or { kind: 'circle', c, r }
function curveAt(L, ref, X) {
  const e = L.byId.get(ref.id), o = L.off.get(ref.id); if (!e || o === undefined) return null;
  if (e.t === 'line') return { kind: 'line', p: [X[o], X[o + 1]], q: [X[o + 2], X[o + 3]] };
  if (e.t === 'poly') {
    const n = e.pts.length, i = ref.seg | 0, j = (i + 1) % n; if (i < 0 || i >= n) return null;
    return { kind: 'line', p: [X[o + 2 * i], X[o + 2 * i + 1]], q: [X[o + 2 * j], X[o + 2 * j + 1]] };
  }
  if (e.t === 'circle' || e.t === 'arc') return { kind: 'circle', c: [X[o], X[o + 1]], r: Math.abs(X[o + 2]) };
  return null;
}

/* ---------- residuals ---------- */
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const len = v => Math.hypot(v[0], v[1]);
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
function lineDist(P, l) { const d = sub(l.q, l.p), L = len(d) || 1e-12; return cross(d, sub(P, l.p)) / L; } // signed
function wrap(a) { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; }
// residuals of one constraint (empty if a reference is broken)
function residual(L, c, X) {
  const R = c.refs, pt = i => pointAt(L, R[i], X), cv = i => curveAt(L, R[i], X);
  switch (c.t) {
    case 'coincident': { const P = pt(0), Q = pt(1); return P && Q ? [P[0] - Q[0], P[1] - Q[1]] : []; }
    case 'onobject': { const P = pt(0), k = cv(1); if (!P || !k) return []; return [k.kind === 'line' ? lineDist(P, k) : len(sub(P, k.c)) - k.r]; }
    case 'horizontal': { const k = cv(0); return k && k.kind === 'line' ? [k.q[1] - k.p[1]] : []; }
    case 'vertical': { const k = cv(0); return k && k.kind === 'line' ? [k.q[0] - k.p[0]] : []; }
    case 'parallel': case 'perpendicular': {
      const a = cv(0), b = cv(1); if (!a || !b || a.kind !== 'line' || b.kind !== 'line') return [];
      const u = sub(a.q, a.p), v = sub(b.q, b.p), n = (len(u) * len(v)) || 1e-12;
      return [(c.t === 'parallel' ? cross(u, v) : dot(u, v)) / n];
    }
    case 'tangent': {
      const a = cv(0), b = cv(1); if (!a || !b) return [];
      if (a.kind === 'line' && b.kind === 'circle') return [Math.abs(lineDist(b.c, a)) - b.r];
      if (a.kind === 'circle' && b.kind === 'line') return [Math.abs(lineDist(a.c, b)) - a.r];
      if (a.kind === 'circle' && b.kind === 'circle') { const d = len(sub(a.c, b.c)); return [c.inner ? d - Math.abs(a.r - b.r) : d - (a.r + b.r)]; }
      return [];
    }
    case 'equal': {
      const a = cv(0), b = cv(1); if (!a || !b || a.kind !== b.kind) return [];
      return [a.kind === 'line' ? len(sub(a.q, a.p)) - len(sub(b.q, b.p)) : a.r - b.r];
    }
    case 'symmetric': {
      const P = pt(0), Q = pt(1), k = cv(2); if (!P || !Q || !k || k.kind !== 'line') return [];
      const M = [(P[0] + Q[0]) / 2, (P[1] + Q[1]) / 2], d = sub(k.q, k.p), n = len(d) || 1e-12;
      return [lineDist(M, k), dot(sub(Q, P), d) / n];
    }
    case 'midpoint': { const P = pt(0), k = cv(1); if (!P || !k || k.kind !== 'line') return []; return [P[0] - (k.p[0] + k.q[0]) / 2, P[1] - (k.p[1] + k.q[1]) / 2]; }
    case 'lock': { const P = pt(0); return P && c.v ? [P[0] - c.v[0], P[1] - c.v[1]] : []; }
    case 'distance': { const P = pt(0), Q = pt(1); return P && Q ? [len(sub(P, Q)) - c.v] : []; }
    case 'length': { const k = cv(0); return k && k.kind === 'line' ? [len(sub(k.q, k.p)) - c.v] : []; }
    case 'pointline': { const P = pt(0), k = cv(1); return P && k && k.kind === 'line' ? [Math.abs(lineDist(P, k)) - c.v] : []; }
    case 'hdistance': { const P = pt(0), Q = pt(1); return P && Q ? [(Q[0] - P[0]) - c.v] : []; }
    case 'vdistance': { const P = pt(0), Q = pt(1); return P && Q ? [(Q[1] - P[1]) - c.v] : []; }
    case 'radius': { const k = cv(0); return k && k.kind === 'circle' ? [k.r - c.v] : []; }
    case 'diameter': { const k = cv(0); return k && k.kind === 'circle' ? [2 * k.r - c.v] : []; }
    case 'angle': {
      const a = cv(0), b = cv(1); if (!a || !b || a.kind !== 'line' || b.kind !== 'line') return [];
      const u = sub(a.q, a.p), v = sub(b.q, b.p);
      return [wrap(Math.atan2(cross(u, v), dot(u, v)) - c.v * Math.PI / 180)];
    }
  }
  return [];
}
const refIds = c => c.refs.map(r => r.id);
function allResiduals(L, cons, X) { const out = []; for (const c of cons) for (const v of residual(L, c, X)) out.push(v); return out; }

/* ---------- linear algebra ---------- */
function jacobian(L, cons, X, R0) {
  const m = R0.length, n = X.length, J = Array.from({ length: m }, () => new Float64Array(n));
  // only the variables of entities a constraint touches can move its residuals
  let row = 0;
  for (const c of cons) {
    const r0 = residual(L, c, X); if (!r0.length) continue;
    const cols = [];
    for (const id of new Set(refIds(c))) { const o = L.off.get(id), e = L.byId.get(id); if (o === undefined) continue; for (let k = 0; k < slotsOf(e); k++) cols.push(o + k); }
    for (const j of cols) {
      const h = 1e-6 * Math.max(1, Math.abs(X[j])), keep = X[j];
      X[j] = keep + h; const rp = residual(L, c, X); X[j] = keep - h; const rm = residual(L, c, X); X[j] = keep;
      for (let i = 0; i < r0.length; i++) J[row + i][j] = (rp[i] - rm[i]) / (2 * h);
    }
    row += r0.length;
  }
  return J;
}
// solve (A) y = b for a small symmetric positive-definite A (Cholesky with a fallback)
function solveSPD(A, b) {
  const n = b.length, Lm = Array.from({ length: n }, () => new Float64Array(n));
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    let s = A[i][j]; for (let k = 0; k < j; k++) s -= Lm[i][k] * Lm[j][k];
    if (i === j) { if (s <= 1e-300) return null; Lm[i][i] = Math.sqrt(s); } else Lm[i][j] = s / Lm[j][j];
  }
  const y = new Float64Array(n); for (let i = 0; i < n; i++) { let s = b[i]; for (let k = 0; k < i; k++) s -= Lm[i][k] * y[k]; y[i] = s / Lm[i][i]; }
  const x = new Float64Array(n); for (let i = n - 1; i >= 0; i--) { let s = y[i]; for (let k = i + 1; k < n; k++) s -= Lm[k][i] * x[k]; x[i] = s / Lm[i][i]; }
  return x;
}
// rank of a matrix by Gaussian elimination with partial pivoting
function rank(J, n) {
  const A = J.map(r => Float64Array.from(r)), m = A.length; let rk = 0;
  const scale = Math.max(1e-12, ...A.map(r => Math.max(...r.map(Math.abs))));
  for (let col = 0; col < n && rk < m; col++) {
    let piv = rk; for (let i = rk + 1; i < m; i++) if (Math.abs(A[i][col]) > Math.abs(A[piv][col])) piv = i;
    if (Math.abs(A[piv][col]) < 1e-9 * scale) continue;
    [A[rk], A[piv]] = [A[piv], A[rk]];
    for (let i = rk + 1; i < m; i++) { const f = A[i][col] / A[rk][col]; if (f) for (let k = col; k < n; k++) A[i][k] -= f * A[rk][k]; }
    rk++;
  }
  return rk;
}
const norm2 = R => R.reduce((s, v) => s + v * v, 0);

/* ---------- solve ---------- */
// ents: the whole drawing (not changed); cons: the constraints. Returns new entity copies for the constrained
// ones (map id -> entity), plus status. opts.dragged = point ref held near its current place while solving.
function solve(ents, cons, opts = {}) {
  const valid = cons.filter(c => TYPES[c.t]);
  const ids = []; for (const c of valid) for (const id of refIds(c)) ids.push(id);
  const L = layout(ents, ids), X = new Float64Array(L.n);
  for (const [id, o] of L.off) readEnt(L.byId.get(id), X, o);
  const live = valid.filter(c => residual(L, c, X).length);
  let R = allResiduals(L, live, X), f = norm2(R), iters = 0;
  const tol = 1e-18;
  for (; iters < 60 && f > tol; iters++) {
    const J = jacobian(L, live, X, R), m = R.length;
    // minimal-norm Gauss-Newton step: dx = -J^T (J J^T + mu I)^-1 R, so free geometry moves as little as possible
    const JJ = Array.from({ length: m }, (_, i) => Float64Array.from({ length: m }, (_, k) => { let s = 0; const a = J[i], b = J[k]; for (let j = 0; j < X.length; j++) s += a[j] * b[j]; return s; }));
    let mu = 1e-10 * Math.max(1, ...JJ.map((r, i) => r[i])), improved = false;
    for (let tries = 0; tries < 12 && !improved; tries++) {
      const A = JJ.map((r, i) => { const c = Float64Array.from(r); c[i] += mu; return c; });
      const y = solveSPD(A, R); if (!y) { mu *= 100; continue; }
      const dx = new Float64Array(X.length); for (let i = 0; i < m; i++) if (y[i]) { const r = J[i]; for (let j = 0; j < X.length; j++) dx[j] -= r[j] * y[i]; }
      for (let step = 1; step > 1 / 64; step /= 2) {
        const Xn = X.map((v, j) => v + step * dx[j]), Rn = allResiduals(L, live, Xn), fn = norm2(Rn);
        if (fn < f) { X.set(Xn); R = Rn; f = fn; improved = true; break; }
      }
      if (!improved) mu *= 100;
    }
    if (!improved) break;
  }
  // status: degrees of freedom of all sketch geometry, conflicts and redundant constraints
  const out = new Map(); for (const [id, o] of L.off) { const e = JSON.parse(JSON.stringify(L.byId.get(id))); writeEnt(e, X, o); out.set(id, e); }
  const J = live.length ? jacobian(L, live, X, R) : [];
  const rk = J.length ? rank(J, X.length) : 0;
  let totalSlots = 0; for (const e of ents) totalSlots += sketchSlots(e);
  const ok = f <= 1e-12, conflicts = ok ? [] : live.filter(c => residual(L, c, X).some(v => Math.abs(v) > 1e-6)).map(c => c.cid);
  return { ents: out, ok, residual: Math.sqrt(f), iterations: iters, dof: totalSlots - rk, redundant: ok && rk < R.length, conflicts };
}
// degrees of freedom each kind of entity brings to a sketch
function sketchSlots(e) { return e.t === 'line' ? 4 : e.t === 'circle' ? 3 : e.t === 'arc' ? 5 : e.t === 'poly' ? e.pts.length * 2 : 0; }

// the current value of a dimensional constraint, to create it without moving anything
function measure(ents, c) {
  const L = layout(ents, refIds(c)), X = new Float64Array(L.n);
  for (const [id, o] of L.off) readEnt(L.byId.get(id), X, o);
  const probe = Object.assign({}, c, { v: 0 });
  if (c.t === 'lock') { const P = pointAt(L, c.refs[0], X); return P ? [P[0], P[1]] : null; }
  if (c.t === 'angle') { const r = residual(L, probe, X); return r.length ? r[0] * 180 / Math.PI : null; }
  if (c.t === 'tangent') return null;
  const r = residual(L, probe, X); return r.length ? r[0] : null;
}
// whether two circles that should be tangent touch from inside (for the tangent constraint)
function tangentInner(ents, refs) {
  const L = layout(ents, refs.map(r => r.id)), X = new Float64Array(L.n);
  for (const [id, o] of L.off) readEnt(L.byId.get(id), X, o);
  const a = curveAt(L, refs[0], X), b = curveAt(L, refs[1], X);
  if (!a || !b || a.kind !== 'circle' || b.kind !== 'circle') return false;
  return len(sub(a.c, b.c)) < Math.max(a.r, b.r);
}
// drop constraints whose entities are gone or no longer fit (after erase, trim, explode)
function prune(ents, cons) {
  const byId = new Map(ents.map(e => [e.id, e]));
  return cons.filter(c => TYPES[c.t] && c.refs.every(r => {
    const e = byId.get(r.id); if (!e) return false;
    if (r.k !== undefined) {
      if (e.t === 'line') return r.k === 'a' || r.k === 'b';
      if (e.t === 'circle') return r.k === 'c';
      if (e.t === 'arc') return r.k === 'c' || r.k === 's' || r.k === 'e';
      if (e.t === 'poly') return Number.isInteger(+r.k) && +r.k >= 0 && +r.k < e.pts.length;
      return false;
    }
    if (r.seg !== undefined) return e.t === 'poly' && r.seg >= 0 && r.seg < e.pts.length;
    return ['line', 'circle', 'arc'].includes(e.t);
  }));
}

return { TYPES, solve, measure, tangentInner, prune, residual: (ents, c) => { const L = layout(ents, refIds(c)), X = new Float64Array(L.n); for (const [id, o] of L.off) readEnt(L.byId.get(id), X, o); return residual(L, c, X); } };
});
