// Planform Sketch 3D: sketches in space for Part Design (the sketch3d feature of planform-body.js), in the spirit
// of SolidWorks' 3D Sketch. A 3D sketch holds points in space and the curves between them:
//   pts   [{ id, p: [x, y, z] }]                     every end, arc middle and spline control point
//   ents  line { a, b } | arc { a, m, b } (through three points) | spline { pts: [ids], deg } | point { p }
//         (a, b, m, p: point ids; an entity with construction: true is drawn but is not part of the curve)
//   cons  [{ cid, t, refs, v?, ref? }]                see CONS; refs are point or entity ids
// solve() moves the points as little as possible so that every constraint holds (a small damped least-squares
// solver: minimum-norm Gauss-Newton steps) and reports the degrees of freedom left and what conflicts.
// curvesOf() turns the solved entities into polylines and exact curves (line, arc by three points under 120°,
// bspline) for kernel.py; wireOf() chains them end to end into the wire a sweep, loft, ruled, boundary or fill
// surface takes. The drawing helpers (planes cycled by Tab, ray picks, snapping to vertices, edges, faces and
// datums) are here too, so planform-sketch3d-ui.js only drives the page.
// Splines reuse planform-sketch.js' B-spline code (splinePoint, splineKnots). UMD: window.PlanformSketch3D.
(function (root, factory) {
  const SK = typeof module === 'object' && module.exports ? require('./planform-sketch.js') : root.PlanformSketch;
  const m = factory(SK);
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformSketch3D = m;
})(typeof self !== 'undefined' ? self : this, function (SK) {
'use strict';

const TAU = Math.PI * 2, D2R = Math.PI / 180;
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(a[0], a[1], a[2]);
const unit = a => { const L = len(a) || 1; return [a[0] / L, a[1] / L, a[2] / L]; };
const clone = o => JSON.parse(JSON.stringify(o));

/* =================== the sketch and its constraints =================== */
function emptySketch3d() { return { pts: [], ents: [], cons: [], nextId: 1, nextCid: 1 }; }
// what each constraint picks, in order, and its value: length in mm, angle in degrees, point [x, y, z], plane ref
const CONS = {
  alongX:        { label: 'Along X', picks: ['line'] },
  alongY:        { label: 'Along Y', picks: ['line'] },
  alongZ:        { label: 'Along Z', picks: ['line'] },
  parallel:      { label: 'Parallel', picks: ['line', 'line'] },
  perpendicular: { label: 'Perpendicular', picks: ['line', 'line'] },
  coincident:    { label: 'Coincident', picks: ['point', 'point'] },
  onplane:       { label: 'On plane', picks: ['point'], value: 'plane' },  // a point, or every point of an entity
  length:        { label: 'Length', picks: ['line'], value: 'length' },
  distance:      { label: 'Distance', picks: ['point', 'point'], value: 'length' },
  angle:         { label: 'Angle', picks: ['line', 'line'], value: 'angle' },
  fix:           { label: 'Fix', picks: ['point'], value: 'point' },
};
// the three sketch planes that Tab cycles through while drawing, as in SolidWorks
const PLANES = { XY: { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] }, YZ: { n: [1, 0, 0], u: [0, 1, 0], v: [0, 0, 1] }, ZX: { n: [0, 1, 0], u: [0, 0, 1], v: [1, 0, 0] } };
const PLANE_ORDER = ['XY', 'YZ', 'ZX'];
const nextPlane = name => PLANE_ORDER[(PLANE_ORDER.indexOf(name) + 1) % 3];
const AXES = { alongX: [1, 0, 0], alongY: [0, 1, 0], alongZ: [0, 0, 1] };

const byId = sk => new Map((sk.ents || []).map(e => [e.id, e]));
const ptMap = sk => new Map((sk.pts || []).map(p => [p.id, p]));
// the point ids an entity uses
function entPoints(e) { return e.t === 'line' ? [e.a, e.b] : e.t === 'arc' ? [e.a, e.m, e.b] : e.t === 'spline' ? e.pts.slice() : e.t === 'point' ? [e.p] : []; }
// the point ids a constraint moves: a line gives its two ends; a point id, itself; any other entity, all its points
function consPoints(sk, c) {
  const E = byId(sk), P = ptMap(sk), out = [];
  for (const r of c.refs || []) { const e = E.get(r); if (e) out.push(...entPoints(e)); else if (P.has(r)) out.push(r); }
  return [...new Set(out)];
}
// a plane reference: 'XY' 'YZ' 'ZX' (or 'XZ'), or whatever opts.plane(ref) resolves (a datum or a flat face), or
// the plane stored on the constraint ({ o, n })
function planeOfCons(c, opts) {
  if (c.plane && c.plane.n) return { o: c.plane.o || [0, 0, 0], n: unit(c.plane.n) };
  const ref = c.ref || 'XY', R = ref === 'XZ' ? 'ZX' : ref;
  if (PLANES[R]) return { o: [0, 0, 0], n: PLANES[R].n, w: c.offset || 0 };
  const F = opts && opts.plane ? opts.plane(ref) : null;
  if (!F) throw new Error(`The plane it is on (${ref}) is gone`);
  return { o: F.o, n: unit(F.n) };
}

/* =================== residuals =================== */
// X: Float64Array of every point's coordinates; at(id) reads point id from it
function residual(c, at, sk, opts) {
  const E = byId(sk), line = id => { const e = E.get(id); if (!e || e.t !== 'line') throw new Error(`${CONS[c.t].label} needs a line`); return sub(at(e.b), at(e.a)); };
  const r = c.refs || [];
  switch (c.t) {
    case 'alongX': case 'alongY': case 'alongZ': { const d = line(r[0]), k = c.t === 'alongX' ? 0 : c.t === 'alongY' ? 1 : 2; return [0, 1, 2].filter(j => j !== k).map(j => d[j]); }
    case 'parallel': { const a = unit(line(r[0])), b = unit(line(r[1])); return cross(a, b).map(x => x * 10); }
    case 'perpendicular': { const a = unit(line(r[0])), b = unit(line(r[1])); return [dot(a, b) * 10]; }
    case 'coincident': return sub(at(r[0]), at(r[1]));
    case 'onplane': { const pl = planeOfCons(c, opts), ids = consPoints(sk, c); return ids.map(id => dot(sub(at(id), pl.o), pl.n) - (pl.w || 0)); }
    case 'length': return [len(line(r[0])) - +c.v];
    case 'distance': return [len(sub(at(r[1]), at(r[0]))) - +c.v];
    case 'angle': { const a = line(r[0]), b = line(r[1]); return [(Math.atan2(len(cross(a, b)), dot(a, b)) - (+c.v) * D2R) * 10]; }
    case 'fix': return sub(at(r[0]), c.v || [0, 0, 0]);
  }
  throw new Error(`unknown constraint ${c.t}`);
}

/* =================== solver =================== */
// Gaussian elimination with partial pivoting on a dense n x n system (A is overwritten)
function solveDense(A, b) {
  const n = b.length;
  for (let k = 0; k < n; k++) {
    let p = k; for (let i = k + 1; i < n; i++) if (Math.abs(A[i][k]) > Math.abs(A[p][k])) p = i;
    if (Math.abs(A[p][k]) < 1e-300) return null;
    [A[k], A[p]] = [A[p], A[k]]; [b[k], b[p]] = [b[p], b[k]];
    for (let i = k + 1; i < n; i++) { const f = A[i][k] / A[k][k]; if (!f) continue; for (let j = k; j < n; j++) A[i][j] -= f * A[k][j]; b[i] -= f * b[k]; }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let j = i + 1; j < n; j++) s -= A[i][j] * x[j]; x[i] = s / A[i][i]; }
  return x;
}
function rankOf(J, n, tol = 1e-7) {
  const M = J.map(r => r.slice()); let rk = 0;
  for (let c = 0; c < n && rk < M.length; c++) {
    let p = rk; for (let i = rk + 1; i < M.length; i++) if (Math.abs(M[i][c]) > Math.abs(M[p][c])) p = i;
    if (Math.abs(M[p][c]) < tol) continue;
    [M[rk], M[p]] = [M[p], M[rk]];
    for (let i = rk + 1; i < M.length; i++) { const f = M[i][c] / M[rk][c]; if (f) for (let j = c; j < n; j++) M[i][j] -= f * M[rk][j]; }
    rk++;
  }
  return rk;
}
// solve(sk, opts) → { pts: [{ id, p }], ok, residual, dof, conflicts: [cid], iterations }
// opts.plane(ref) resolves a datum or face plane for 'onplane'; opts.iters (default 100)
function solve(sk, opts = {}) {
  const pts = clone(sk.pts || []), idx = new Map(pts.map((p, i) => [p.id, i])), n = pts.length * 3, X = new Float64Array(n);
  pts.forEach((p, i) => { X[3 * i] = p.p[0]; X[3 * i + 1] = p.p[1]; X[3 * i + 2] = p.p[2]; });
  const cons = (sk.cons || []).filter(c => CONS[c.t] && !c.off), bad = [];
  // every constraint with the slots it reads; one that names a missing point or entity is reported, not solved
  const rows = [];
  for (const c of cons) {
    try {
      const ids = consPoints(sk, c); if (!ids.length || ids.some(id => !idx.has(id))) throw new Error('missing');
      const at0 = id => { const i = 3 * idx.get(id); return [X[i], X[i + 1], X[i + 2]]; };
      residual(c, at0, sk, opts);
      rows.push({ c, slots: ids.flatMap(id => [0, 1, 2].map(k => 3 * idx.get(id) + k)) });
    } catch (err) { if (/is gone/.test(err.message)) throw err; bad.push(c.cid); }
  }
  const at = id => { const i = 3 * idx.get(id); return [X[i], X[i + 1], X[i + 2]]; };
  const resid = () => rows.flatMap(r => residual(r.c, at, sk, opts));
  const jac = R0 => {
    const J = []; let row = 0;
    for (const r of rows) {
      const r0 = residual(r.c, at, sk, opts), block = r0.map(() => new Array(n).fill(0));
      for (const s of r.slots) {
        const h = 1e-7 * Math.max(1, Math.abs(X[s])), x0 = X[s]; X[s] = x0 + h;
        const r1 = residual(r.c, at, sk, opts); X[s] = x0;
        for (let k = 0; k < r0.length; k++) block[k][s] = (r1[k] - r0[k]) / h;
      }
      J.push(...block); row += r0.length;
    }
    void R0; return J;
  };
  let R = resid(), f = R.reduce((a, v) => a + v * v, 0), it = 0;
  const maxIt = opts.iters || 100;
  while (f > 1e-20 && it < maxIt) {
    it++;
    const J = jac(R), m = R.length;
    // minimum-norm step: dx = -Jᵀ (J Jᵀ + λI)⁻¹ R, damped until the residual drops
    const JJ = Array.from({ length: m }, (_, i) => Array.from({ length: m }, (_, j) => { let s = 0; const a = J[i], b = J[j]; for (let k = 0; k < n; k++) s += a[k] * b[k]; return s; }));
    let lam = 1e-10 * (1 + Math.max(...JJ.map((r, i) => r[i]))), done = false;
    for (let tries = 0; tries < 12 && !done; tries++) {
      const A = JJ.map((r, i) => r.map((v, j) => v + (i === j ? lam : 0))), y = solveDense(A, R.slice());
      if (!y) { lam *= 100; continue; }
      const dx = new Float64Array(n); for (let i = 0; i < m; i++) if (y[i]) for (let k = 0; k < n; k++) dx[k] -= J[i][k] * y[i];
      const X0 = X.slice(); for (let k = 0; k < n; k++) X[k] += dx[k];
      const R1 = resid(), f1 = R1.reduce((a, v) => a + v * v, 0);
      if (f1 < f || f1 < 1e-20) { R = R1; f = f1; done = true; }
      else { X.set(X0); lam *= 100; }
    }
    if (!done) break;
  }
  const res = Math.sqrt(f), ok = res < 1e-6 && !bad.length;
  // degrees of freedom and conflicts from the Jacobian at the answer
  let dof = n, conflicts = bad.slice();
  if (rows.length) {
    const J = jac(R); dof = n - rankOf(J, n);
    if (res >= 1e-6) { let k = 0; for (const r of rows) { const m = residual(r.c, at, sk, opts).length; if (R.slice(k, k + m).some(v => Math.abs(v) > 1e-6)) conflicts.push(r.c.cid); k += m; } }
  }
  pts.forEach((p, i) => { p.p = [X[3 * i], X[3 * i + 1], X[3 * i + 2]]; });
  return { pts, ok, residual: res, dof, conflicts, iterations: it, count: cons.length };
}
// a measure of the sketch for a new dimension: the length of a line or between two points, the angle between lines
function measure(sk, c) {
  const P = ptMap(sk), E = byId(sk), at = id => P.get(id).p, d = id => { const e = E.get(id); return sub(at(e.b), at(e.a)); };
  if (c.t === 'length') return len(d(c.refs[0]));
  if (c.t === 'distance') return len(sub(at(c.refs[1]), at(c.refs[0])));
  if (c.t === 'angle') { const a = d(c.refs[0]), b = d(c.refs[1]); return Math.atan2(len(cross(a, b)), dot(a, b)) / D2R; }
  if (c.t === 'fix') return at(c.refs[0]).slice();
  return null;
}

/* =================== curves =================== */
// the circle through three points: centre, radius, normal (a → m → b turns right-handed about it), or null
function circle3(a, m, b) {
  const u = sub(m, a), v = sub(b, a), w = cross(u, v), ww = dot(w, w);
  if (ww < 1e-18 * Math.max(1, dot(u, u) * dot(v, v))) return null;
  const c = add(a, mul(add(mul(cross(w, u), dot(v, v)), mul(cross(v, w), dot(u, u))), 1 / (2 * ww)));
  return { c, r: len(sub(a, c)), n: unit(w) };
}
// a three-point arc: centre, radius, normal, start direction x, sweep (radians, 0 to 2π), and points along it
function arc3(a, m, b) {
  const k = circle3(a, m, b); if (!k) return null;
  const x = unit(sub(a, k.c)), y = cross(k.n, x), ang = p => { const d = sub(p, k.c); let t = Math.atan2(dot(d, y), dot(d, x)); if (t < 0) t += TAU; return t; };
  const sw = ang(b) || TAU, at = t => add(k.c, add(mul(x, k.r * Math.cos(t)), mul(y, k.r * Math.sin(t))));
  return Object.assign(k, { x, y, sw, at });
}
// a spline in space: planform-sketch.js evaluates it twice, (x, y) and (z, 0), on the same knots
function splineAt(ctrl, deg, t) {
  const a = SK.splinePoint({ ctrl: ctrl.map(p => ({ x: p[0], y: p[1] })), deg }, t), b = SK.splinePoint({ ctrl: ctrl.map(p => ({ x: p[2], y: 0 })), deg }, t);
  return [a.x, a.y, b.x];
}
function splineInfo(ctrl, deg) { const e = { ctrl: ctrl.map(() => ({ x: 0, y: 0 })), deg }, p = SK.splineDeg(e); return { deg: p, knots: SK.splineKnots(e) }; }
// curvesOf(sk, pts?, seg) → [{ id, t, ends: [a, b] (point ids), pts (polyline), exact: [curves], construction }]
function curvesOf(sk, pts, seg = 48) {
  const P = new Map((pts || sk.pts || []).map(p => [p.id, p.p])), out = [];
  for (const e of sk.ents || []) {
    const ids = entPoints(e); if (ids.some(id => !P.has(id))) continue;
    const at = id => P.get(id).slice();
    if (e.t === 'line') { const a = at(e.a), b = at(e.b); if (len(sub(b, a)) < 1e-12) continue; out.push({ id: e.id, t: 'line', ends: [e.a, e.b], pts: [a, b], exact: [{ t: 'line', a, b }], construction: !!e.construction }); }
    else if (e.t === 'arc') {
      const a = at(e.a), m = at(e.m), b = at(e.b), k = arc3(a, m, b);
      if (!k) { out.push({ id: e.id, t: 'line', ends: [e.a, e.b], pts: [a, b], exact: [{ t: 'line', a, b }], construction: !!e.construction }); continue; }
      const n = Math.max(2, Math.ceil(k.sw / (TAU / seg))), q = Array.from({ length: n + 1 }, (_, i) => i === 0 ? a : i === n ? b : k.at(k.sw * i / n));
      const pieces = Math.max(1, Math.ceil(k.sw / (TAU / 3) - 1e-9)), exact = [];
      for (let j = 0; j < pieces; j++) exact.push({ t: 'arc', a: j ? k.at(k.sw * j / pieces) : a, c: k.c.slice(), b: j === pieces - 1 ? b : k.at(k.sw * (j + 1) / pieces) });
      out.push({ id: e.id, t: 'arc', ends: [e.a, e.b], pts: q, exact, construction: !!e.construction, c: k.c, r: k.r, n: k.n });
    } else if (e.t === 'spline' && e.pts.length >= 2) {
      const ctrl = e.pts.map(at), { deg, knots } = splineInfo(ctrl, e.deg || 3), spans = Math.max(1, ctrl.length - deg), per = Math.max(4, Math.ceil(seg / 4));
      const q = []; for (let i = 0; i <= spans * per; i++) q.push(splineAt(ctrl, deg, i / (spans * per)));
      q[0] = ctrl[0].slice(); q[q.length - 1] = ctrl[ctrl.length - 1].slice();
      out.push({ id: e.id, t: 'spline', ends: [e.pts[0], e.pts[e.pts.length - 1]], pts: q, exact: [{ t: 'bspline', ctrl, deg, knots }], construction: !!e.construction });
    }
  }
  return out;
}
// the curves chained end to end (by shared point ids, or ends within tol) into wires; each { pts, closed, exact, src }
function wiresOf(curves, tol = 1e-6) {
  const left = curves.filter(c => !c.construction).slice(), wires = [];
  const same = (p, q) => len(sub(p, q)) <= tol;
  const head = c => c.pts[0], tail = c => c.pts[c.pts.length - 1];
  const rev = c => Object.assign({}, c, { ends: [c.ends[1], c.ends[0]], pts: c.pts.slice().reverse(), exact: c.exact.slice().reverse().map(revCurve) });
  while (left.length) {
    let chain = [left.shift()], grew = true;
    while (grew) {
      grew = false;
      for (let i = 0; i < left.length; i++) {
        const c = left[i], s = chain[0], e = chain[chain.length - 1];
        const at = (k, p) => same(k ? tail(c) : head(c), p);
        if (at(0, tail(e))) chain.push(c);
        else if (at(1, tail(e))) chain.push(rev(c));
        else if (at(1, head(s))) chain.unshift(c);
        else if (at(0, head(s))) chain.unshift(rev(c));
        else continue;
        left.splice(i, 1); grew = true; break;
      }
    }
    // where a chain branches it stops: the branch left over starts a wire of its own
    const pts = [chain[0].pts[0]]; for (const c of chain) pts.push(...c.pts.slice(1));
    const closed = chain.length > 1 && same(pts[0], pts[pts.length - 1]) || (chain.length === 1 && chain[0].t !== 'line' && same(pts[0], pts[pts.length - 1]));
    if (closed) pts.pop();
    const src = []; for (const c of chain) for (let i = 1; i < c.pts.length; i++) src.push(String(c.id));
    wires.push({ pts, closed, exact: [].concat(...chain.map(c => c.exact)), src, ids: chain.map(c => c.id) });
  }
  return wires;
}
function revCurve(c) {
  if (c.t === 'line') return { t: 'line', a: c.b, b: c.a };
  if (c.t === 'arc') return { t: 'arc', a: c.b, c: c.c, b: c.a };
  if (c.t === 'bspline') { const k = c.knots, hi = k[k.length - 1], lo = k[0]; return { t: 'bspline', ctrl: c.ctrl.slice().reverse(), deg: c.deg, knots: k.slice().reverse().map(u => hi + lo - u) }; }
  if (c.t === 'spline') return { t: 'spline', pts: c.pts.slice().reverse() };
  return c;
}
const polyLen = (P, closed) => { let L = 0; for (let i = 1; i < P.length; i++) L += len(sub(P[i], P[i - 1])); if (closed && P.length > 1) L += len(sub(P[0], P[P.length - 1])); return L; };

// build(sk, opts) → everything the sketch3d feature needs: solved points, curves, wires (longest first), status
function build(sk, opts = {}) {
  sk = sk || emptySketch3d();
  const s = solve(sk, opts), curves = curvesOf(sk, s.pts, opts.seg || 48), wires = wiresOf(curves);
  wires.sort((a, b) => polyLen(b.pts, b.closed) - polyLen(a.pts, a.closed));
  return { status: s, pts: s.pts, curves, wires };
}

/* =================== drawing helpers: planes, rays and snapping =================== */
// where the ray (o, d) meets the plane through p0 with normal n, or null when it runs along it
function rayPlane(o, d, p0, n) { const den = dot(d, n); if (Math.abs(den) < 1e-12) return null; const t = dot(sub(p0, o), n) / den; return t < 0 ? null : add(o, mul(d, t)); }
// the point of segment a-b closest to the ray (o, d): { p, t (along the segment), s (along the ray), dist }
function segRay(a, b, o, d) {
  const u = sub(b, a), w = sub(a, o), A = dot(u, u), B = dot(u, d), C = dot(d, d), D = dot(u, w), E = dot(d, w), den = A * C - B * B;
  let t = den > 1e-18 ? (B * E - C * D) / den : 0; t = Math.max(0, Math.min(1, t));
  const p = add(a, mul(u, t)), s = Math.max(0, dot(sub(p, o), d) / C), q = add(o, mul(d, s));
  return { p, t, s, dist: len(sub(p, q)) };
}
const pointRay = (p, o, d) => { const s = Math.max(0, dot(sub(p, o), d) / dot(d, d)); return len(sub(p, add(o, mul(d, s)))); };
// snap(ray, cands, opts): the best point to put under the cursor.
//   ray { o, d }; opts.px(p) the size of one screen pixel at p (mm); opts.tol in pixels (default 10)
//   cands { points: [{ p, kind: 'vertex' | 'point' | 'datum', ref }], edges: [{ pts, ref, kind }], face: { p, n, ref } (the
//          ray's hit on the part, if any), plane: { o, n, name } (the active sketch plane) }
// Points win over edges, edges over faces, faces over the plane. Returns { p, kind, ref } or null.
function snap(ray, cands, opts = {}) {
  const tol = opts.tol || 10, px = opts.px || (() => 1), o = ray.o, d = unit(ray.d);
  let best = null;
  for (const c of cands.points || []) { const dd = pointRay(c.p, o, d) / px(c.p); if (dd <= tol && (!best || dd < best.dd)) best = { p: c.p.slice(), kind: c.kind || 'vertex', ref: c.ref, dd }; }
  if (best) return best;
  for (const e of cands.edges || []) for (let i = 1; i < e.pts.length; i++) {
    const h = segRay(e.pts[i - 1], e.pts[i], o, d), dd = h.dist / px(h.p);
    if (dd <= tol && (!best || dd < best.dd)) best = { p: h.p, kind: e.kind || 'edge', ref: e.ref, dd };
  }
  if (best) return best;
  if (cands.face) return { p: cands.face.p.slice(), kind: 'face', ref: cands.face.ref, n: cands.face.n };
  if (cands.plane) { const p = rayPlane(o, d, cands.plane.o, cands.plane.n); if (p) return { p, kind: 'plane', ref: cands.plane.name }; }
  return null;
}
// a line drawn within tolDeg of an axis: the constraint SolidWorks adds by itself (Along X, Y or Z), else null
function autoAlong(a, b, tolDeg = 2) {
  const d = sub(b, a), L = len(d); if (L < 1e-9) return null;
  for (const [t, ax] of Object.entries(AXES)) if (Math.abs(dot(d, ax)) / L >= Math.cos(tolDeg * D2R)) return t;
  return null;
}
// the active plane through point p (the last point drawn), as { o, n, u, v, name }
function planeThrough(name, p) { const P = PLANES[name] || PLANES.XY; return { o: (p || [0, 0, 0]).slice(), n: P.n, u: P.u, v: P.v, name }; }

/* =================== editing =================== */
// the next free id for points and entities alike, so a ref is never ambiguous
function newId(sk) { const id = Math.max(sk.nextId || 1, ...(sk.pts || []).map(p => p.id + 1), ...(sk.ents || []).map(e => e.id + 1)); sk.nextId = id + 1; return id; }
function addPoint(sk, p) { const id = newId(sk); sk.pts.push({ id, p: p.slice() }); return id; }
function addCons(sk, t, refs, extra = {}) { const cid = Math.max(sk.nextCid || 1, ...(sk.cons || []).map(c => c.cid + 1)); sk.nextCid = cid + 1; const c = Object.assign({ cid, t, refs }, extra); sk.cons.push(c); return c; }
// drop a point or entity and every constraint that names it; points left unused go too
function remove(sk, id) {
  const E = byId(sk);
  if (E.has(id)) sk.ents = sk.ents.filter(e => e.id !== id);
  else sk.pts = sk.pts.filter(p => p.id !== id);
  const used = new Set(sk.ents.flatMap(entPoints));
  const gone = new Set(sk.pts.filter(p => !used.has(p.id)).map(p => p.id)); if (E.has(id)) sk.pts = sk.pts.filter(p => !gone.has(p.id)); else gone.add(id);
  const alive = new Set([...sk.pts.map(p => p.id), ...sk.ents.map(e => e.id)]);
  sk.cons = sk.cons.filter(c => (c.refs || []).every(r => alive.has(r)));
}

return { CONS, PLANES, PLANE_ORDER, nextPlane, emptySketch3d, solve, measure, residual, circle3, arc3, splineAt, curvesOf, wiresOf, revCurve, build,
  rayPlane, segRay, snap, autoAlong, planeThrough, newId, addPoint, addCons, remove, entPoints, consPoints, polyLen };
});
