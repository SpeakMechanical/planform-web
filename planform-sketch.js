// Planform Sketch: geometric and dimensional constraints for Planform 2D drawings, in the spirit of
// FreeCAD's Sketcher. solve() moves the constrained entities as little as possible so that every
// constraint holds, and reports the degrees of freedom left, conflicts and redundancies.
// Entities are Planform 2D objects: line {a,b}, circle {c,r}, arc {c,r,a0,a1} (radians, counter-clockwise),
// poly {pts} (arc segments, poly.bulge, ride along unchanged), ellipse {c,rx,ry,rot,a0?,a1?}; spline {ctrl, deg, knots?, eq?}
// (its control points take point constraints, its ends tangents; one made from formulas, eq, stays put). Entities marked ext
// (external geometry projected from a part) are locked. Also here: B-spline evaluation, the automatic
// constraints the 2D page adds while drawing, and SVG import. No dependencies: Planform 2D loads it as window.PlanformSketch, node's tests with require().
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformSketch = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

/* ---------- references ----------
   point:  { id, k }  k = 'a' | 'b' (line ends), 'c' (centre), 's' | 'e' (arc start/end), or a polyline vertex or spline control point index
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
  // shapes and patterns the drawing tools make (planform-draft.js); refs name whole entities
  slot:          { label: 'Slot', picks: [], whole: true },             // [centre line or arc, cap, cap, side, side]
  polygon:       { label: 'Regular polygon', picks: [], whole: true },  // [closed polyline, circle]; ins: corners on it
  lpattern:      { label: 'Linear pattern', picks: [], value: 'length', whole: true, pattern: true },  // [seed, copies {id, i}]; v spacing, dir°
  cpattern:      { label: 'Circular pattern', picks: [], value: 'angle', whole: true, pattern: true }, // [seed, copies {id, i}, centre point] or o {x,y}; v step°
};

/* ---------- variables ---------- */
// each entity a constraint touches gets slots in the variable vector
function slotsOf(e) {
  switch (e.t) {
    case 'line': return 4;
    case 'circle': return 3;
    case 'arc': return 5;
    case 'poly': return e.pts.length * 2;
    case 'ellipse': return e.a0 != null && e.a1 != null ? 7 : 5;
    case 'spline': return e.ctrl.length * 2;
  }
  return 0;
}
function readEnt(e, X, o) {
  switch (e.t) {
    case 'line': X[o] = e.a.x; X[o + 1] = e.a.y; X[o + 2] = e.b.x; X[o + 3] = e.b.y; break;
    case 'circle': X[o] = e.c.x; X[o + 1] = e.c.y; X[o + 2] = e.r; break;
    case 'arc': X[o] = e.c.x; X[o + 1] = e.c.y; X[o + 2] = e.r; X[o + 3] = e.a0; X[o + 4] = e.a1; break;
    case 'poly': e.pts.forEach((p, i) => { X[o + 2 * i] = p.x; X[o + 2 * i + 1] = p.y; }); break;
    case 'spline': e.ctrl.forEach((p, i) => { X[o + 2 * i] = p.x; X[o + 2 * i + 1] = p.y; }); break;
    case 'ellipse': X[o] = e.c.x; X[o + 1] = e.c.y; X[o + 2] = e.rx; X[o + 3] = e.ry; X[o + 4] = e.rot || 0; if (slotsOf(e) === 7) { X[o + 5] = e.a0; X[o + 6] = e.a1; } break;
  }
}
function writeEnt(e, X, o) {
  const TAU = Math.PI * 2, norm = a => ((a % TAU) + TAU) % TAU;
  switch (e.t) {
    case 'line': e.a = { x: X[o], y: X[o + 1] }; e.b = { x: X[o + 2], y: X[o + 3] }; break;
    case 'circle': e.c = { x: X[o], y: X[o + 1] }; e.r = Math.abs(X[o + 2]); break;
    case 'arc': e.c = { x: X[o], y: X[o + 1] }; e.r = Math.abs(X[o + 2]); e.a0 = norm(X[o + 3]); e.a1 = norm(X[o + 4]); break;
    case 'poly': e.pts = e.pts.map((_, i) => ({ x: X[o + 2 * i], y: X[o + 2 * i + 1] })); break;
    case 'spline': e.ctrl = e.ctrl.map((_, i) => ({ x: X[o + 2 * i], y: X[o + 2 * i + 1] })); break;
    case 'ellipse': e.c = { x: X[o], y: X[o + 1] }; e.rx = Math.abs(X[o + 2]); e.ry = Math.abs(X[o + 3]); e.rot = norm(X[o + 4]); if (slotsOf(e) === 7) { e.a0 = norm(X[o + 5]); e.a1 = norm(X[o + 6]); } break;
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
    case 'spline': { const i = +ref.k; return i >= 0 && i < e.ctrl.length ? [X[o + 2 * i], X[o + 2 * i + 1]] : null; }
    case 'ellipse': {
      // c centre, p and q the ends of its two axes, s and e the ends of an elliptical arc
      const cx = X[o], cy = X[o + 1], rx = X[o + 2], ry = X[o + 3], cr = Math.cos(X[o + 4]), sr = Math.sin(X[o + 4]);
      const at = t => [cx + rx * Math.cos(t) * cr - ry * Math.sin(t) * sr, cy + rx * Math.cos(t) * sr + ry * Math.sin(t) * cr];
      if (ref.k === 'c') return [cx, cy];
      if (ref.k === 'p') return at(0);
      if (ref.k === 'q') return at(Math.PI / 2);
      if (slotsOf(e) === 7 && (ref.k === 's' || ref.k === 'e')) return at(ref.k === 'e' ? X[o + 6] : X[o + 5]);
      return null;
    }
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
      if (R.some(r => (L.byId.get(r.id) || {}).t === 'spline')) return splineTangent(L, c, X);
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
    case 'slot': return slotResidual(L, c, X);
    case 'polygon': {
      // every corner on the circle (or on the circle through the corners of a polygon drawn about it) and every
      // side as long as the first: a regular polygon, free to move, turn and grow
      const g = slotRef(L, R[0]), k = cv(1); if (!g || g.e.t !== 'poly' || !k || k.kind !== 'circle') return [];
      const n = g.e.pts.length; if (n < 3) return [];
      const rv = c.ins === false ? k.r / Math.cos(Math.PI / n) : k.r, V = i => [X[g.o + 2 * (i % n)], X[g.o + 2 * (i % n) + 1]], out = [];
      for (let i = 0; i < n; i++) out.push(len(sub(V(i), k.c)) - rv);
      const s0 = len(sub(V(1), V(0))); for (let i = 1; i < n; i++) out.push(len(sub(V(i + 1), V(i))) - s0);
      return out;
    }
    case 'lpattern': case 'cpattern': return patternResidual(L, c, X);
  }
  return [];
}
// a spline's end runs along a line, square to a circle's radius there, or along another spline's end. c.ends says
// which end of each ('s' or 'e'). Direction only: a coincident constraint holds the ends together
function splineTangent(L, c, X) {
  const end = i => {
    const r = c.refs[i], e = L.byId.get(r.id), o = L.off.get(r.id); if (!e || e.t !== 'spline' || o === undefined) return null;
    const n = e.ctrl.length, last = (c.ends || [])[i] === 'e', at = k => [X[o + 2 * k], X[o + 2 * k + 1]], P = at(last ? n - 1 : 0);
    let k = last ? n - 2 : 1; while (k > 0 && k < n - 1 && len(sub(at(k), P)) < 1e-9) k += last ? -1 : 1; // doubled points give no direction
    return { P, d: sub(at(k), P) };
  };
  const a = end(0), b = end(1), s = a || b; if (!s) return [];
  if (a && b) return [cross(a.d, b.d) / ((len(a.d) * len(b.d)) || 1e-12)];
  const k = curveAt(L, c.refs[a ? 1 : 0], X); if (!k) return [];
  if (k.kind === 'line') { const u = sub(k.q, k.p); return [cross(s.d, u) / ((len(s.d) * len(u)) || 1e-12)]; }
  const u = sub(s.P, k.c); return [dot(s.d, u) / ((len(s.d) * len(u)) || 1e-12)];
}
// an entity a constraint names whole, with its offset in X
function slotRef(L, ref) { const e = ref && L.byId.get(ref.id), o = ref && L.off.get(ref.id); return e && o !== undefined ? { e, o } : null; }
const HALF = Math.PI / 2;
// a slot: two end caps (arcs) about the ends of its centre line or centre arc, and two sides (lines along a
// straight slot, arcs concentric with an arc slot's centre arc). The first cap's radius is the half width.
function slotResidual(L, c, X) {
  const [cl, k1, k2, s1, s2] = c.refs.map(r => slotRef(L, r)); if (!cl || !k1 || !k2 || !s1 || !s2 || k1.e.t !== 'arc' || k2.e.t !== 'arc') return [];
  const r = X[k1.o + 2], out = [];
  const arcRes = (k, cx, cy, rr, a0, a1) => { out.push(X[k.o] - cx, X[k.o + 1] - cy); if (rr !== null) out.push(X[k.o + 2] - rr); out.push(wrap(X[k.o + 3] - a0), wrap(X[k.o + 4] - a1)); };
  if (cl.e.t === 'line') {
    if (s1.e.t !== 'line' || s2.e.t !== 'line') return [];
    const ax = X[cl.o], ay = X[cl.o + 1], bx = X[cl.o + 2], by = X[cl.o + 3], th = Math.atan2(by - ay, bx - ax), nx = -Math.sin(th) * r, ny = Math.cos(th) * r;
    arcRes(k1, ax, ay, null, th + HALF, th + 3 * HALF);
    arcRes(k2, bx, by, r, th - HALF, th + HALF);
    out.push(X[s1.o] - (ax + nx), X[s1.o + 1] - (ay + ny), X[s1.o + 2] - (bx + nx), X[s1.o + 3] - (by + ny));
    out.push(X[s2.o] - (bx - nx), X[s2.o + 1] - (by - ny), X[s2.o + 2] - (ax - nx), X[s2.o + 3] - (ay - ny));
    return out;
  }
  if (cl.e.t !== 'arc' || s1.e.t !== 'arc' || s2.e.t !== 'arc') return [];
  const ox = X[cl.o], oy = X[cl.o + 1], rc = Math.abs(X[cl.o + 2]), a0 = X[cl.o + 3], a1 = X[cl.o + 4];
  arcRes(k1, ox + rc * Math.cos(a0), oy + rc * Math.sin(a0), null, a0 + Math.PI, a0);
  arcRes(k2, ox + rc * Math.cos(a1), oy + rc * Math.sin(a1), r, a1, a1 + Math.PI);
  arcRes(s1, ox, oy, rc - r, a0, a1);
  arcRes(s2, ox, oy, rc + r, a0, a1);
  return out;
}
// a sketch pattern: each copy (ref { id, i }: the i-th instance) is the seed moved i × v mm along dir° (linear) or
// turned i × v° about the centre (circular: a point of the sketch, the last ref, or a fixed place c.o): its points
// follow the seed's, its sizes equal the seed's
const centreRef = c => c.t === 'cpattern' && !c.o;
function patternResidual(L, c, X) {
  const circ = c.t === 'cpattern', seed = slotRef(L, c.refs[0]); if (!seed) return [];
  const centre = circ ? (c.o ? [c.o.x, c.o.y] : pointAt(L, c.refs[c.refs.length - 1], X)) : null; if (circ && !centre) return [];
  const copies = c.refs.slice(1, centreRef(c) ? -1 : undefined), out = [], e = seed.e, so = seed.o;
  const dx = Math.cos((c.dir || 0) * Math.PI / 180), dy = Math.sin((c.dir || 0) * Math.PI / 180);
  copies.forEach((ref, j) => {
    const cp = slotRef(L, ref); if (!cp || cp.e.t !== e.t || slotsOf(cp.e) !== slotsOf(e)) return;
    const i = ref.i || j + 1, co = cp.o, turn = circ ? i * c.v * Math.PI / 180 : 0, cs = Math.cos(turn), sn = Math.sin(turn);
    const pt = k => { const x = X[so + k], y = X[so + k + 1]; if (!circ) return [x + i * c.v * dx, y + i * c.v * dy]; const rx = x - centre[0], ry = y - centre[1]; return [centre[0] + rx * cs - ry * sn, centre[1] + rx * sn + ry * cs]; };
    const P2 = k => { const q = pt(k); out.push(X[co + k] - q[0], X[co + k + 1] - q[1]); };
    const same = k => out.push(X[co + k] - X[so + k]), ang = k => out.push(wrap(X[co + k] - X[so + k] - turn));
    switch (e.t) {
      case 'line': P2(0); P2(2); break;
      case 'poly': for (let k = 0; k < e.pts.length; k++) P2(2 * k); break;
      case 'circle': P2(0); same(2); break;
      case 'arc': P2(0); same(2); ang(3); ang(4); break;
      case 'ellipse': P2(0); same(2); same(3); ang(4); if (slotsOf(e) === 7) { same(5); same(6); } break;
    }
  });
  return out;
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
    for (const id of new Set(refIds(c))) { const o = L.off.get(id), e = L.byId.get(id); if (o === undefined || isFixed(e)) continue; for (let k = 0; k < slotsOf(e); k++) cols.push(o + k); }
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
  const tol = 1e-18, w = stepWeights(L, live);
  for (; iters < 60 && f > tol; iters++) {
    const J = jacobian(L, live, X, R), m = R.length;
    // minimal-norm Gauss-Newton step: dx = -W J^T (J W J^T + mu I)^-1 R, so free geometry moves as little as possible
    // (W: pattern copies move more readily than what they copy)
    const JJ = Array.from({ length: m }, (_, i) => Float64Array.from({ length: m }, (_, k) => { let s = 0; const a = J[i], b = J[k]; for (let j = 0; j < X.length; j++) s += a[j] * b[j] * w[j]; return s; }));
    let mu = 1e-10 * Math.max(1, ...JJ.map((r, i) => r[i])), improved = false;
    for (let tries = 0; tries < 12 && !improved; tries++) {
      const A = JJ.map((r, i) => { const c = Float64Array.from(r); c[i] += mu; return c; });
      const y = solveSPD(A, R); if (!y) { mu *= 100; continue; }
      const dx = new Float64Array(X.length); for (let i = 0; i < m; i++) if (y[i]) { const r = J[i]; for (let j = 0; j < X.length; j++) dx[j] -= w[j] * r[j] * y[i]; }
      for (let step = 1; step > 1 / 64; step /= 2) {
        const Xn = X.map((v, j) => v + step * dx[j]), Rn = allResiduals(L, live, Xn), fn = norm2(Rn);
        if (fn < f) { X.set(Xn); R = Rn; f = fn; improved = true; break; }
      }
      if (!improved) mu *= 100;
    }
    if (!improved) break;
  }
  // status: degrees of freedom of all sketch geometry, conflicts and redundant constraints
  const out = new Map(); for (const [id, o] of L.off) { if (isFixed(L.byId.get(id))) continue; const e = JSON.parse(JSON.stringify(L.byId.get(id))); writeEnt(e, X, o); out.set(id, e); }
  const J = live.length ? jacobian(L, live, X, R) : [];
  const rk = J.length ? rank(J, X.length) : 0;
  let totalSlots = 0; for (const e of ents) if (!isFixed(e)) totalSlots += sketchSlots(e);
  const ok = f <= 1e-12, conflicts = ok ? [] : live.filter(c => residual(L, c, X).some(v => Math.abs(v) > 1e-6)).map(c => c.cid);
  return { ents: out, ok, residual: Math.sqrt(f), iterations: iters, dof: totalSlots - rk, redundant: ok && rk < R.length, conflicts };
}
// how readily each unknown moves in a solver step: the copies of a linear or circular pattern follow the
// original, so moving or resizing the original carries them along rather than meeting them halfway
function stepWeights(L, cons) {
  const w = new Float64Array(L.n).fill(1);
  for (const c of cons) if (c.t === 'lpattern' || c.t === 'cpattern') for (const r of c.refs.slice(1)) {
    const o = L.off.get(r.id); if (!r.i || o === undefined) continue;
    for (let j = 0; j < slotsOf(L.byId.get(r.id)); j++) w[o + j] = 1e6;
  }
  return w;
}
// external geometry projected from a part is locked, and so are the views of a drawing made from a part (vw):
// the solver reads them but never moves them. A curve made from formulas stays where its formulas put it
function isFixed(e) { return !!(e && (e.ext || e.fixed || e.vw || e.eq)); }
// degrees of freedom each kind of entity brings to a sketch
function sketchSlots(e) { return e.t === 'line' ? 4 : e.t === 'circle' ? 3 : e.t === 'arc' ? 5 : e.t === 'poly' ? e.pts.length * 2 : e.t === 'ellipse' || e.t === 'spline' ? slotsOf(e) : 0; }

// the current value of a dimensional constraint, to create it without moving anything
function measure(ents, c) {
  const L = layout(ents, refIds(c)), X = new Float64Array(L.n);
  for (const [id, o] of L.off) readEnt(L.byId.get(id), X, o);
  const probe = Object.assign({}, c, { v: 0 });
  if (c.t === 'lock') { const P = pointAt(L, c.refs[0], X); return P ? [P[0], P[1]] : null; }
  if (c.t === 'angle') { const r = residual(L, probe, X); return r.length ? r[0] * 180 / Math.PI : null; }
  if (c.t === 'tangent' || (TYPES[c.t] && TYPES[c.t].whole)) return c.v == null ? null : c.v;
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
// which end of each spline a tangent between two curves is at: the pair of ends that lie nearest each other
function tangentEnds(ents, refs) {
  const E = refs.map(r => ents.find(e => e.id === r.id)), same = E[0] === E[1], pts = refs.map((r, i) => {
    const e = E[i]; if (!e) return [];
    if (e.t === 'spline') return [['s', e.ctrl[0]], ['e', e.ctrl[e.ctrl.length - 1]]];
    if (e.t === 'line') return [[null, e.a], [null, e.b]];
    if (e.t === 'poly') { const n = e.pts.length; return [[null, e.pts[r.seg | 0]], [null, e.pts[((r.seg | 0) + 1) % n]]]; }
    if (e.t === 'arc') return [e.a0, e.a1].map(a => [null, { x: e.c.x + e.r * Math.cos(a), y: e.c.y + e.r * Math.sin(a) }]);
    return e.c ? [[null, e.c]] : [];
  });
  if (same) return ['s', 'e']; // a spline closed on itself, made smooth where it closes
  const gap = (i, p, q) => { const c = E[1 - i]; return c.t === 'circle' ? Math.abs(Math.hypot(p.x - c.c.x, p.y - c.c.y) - c.r) : Math.hypot(p.x - q.x, p.y - q.y); };
  let best = null; for (const [a, p] of pts[0]) for (const [b, q] of pts[1]) { const d = E[0].t === 'circle' ? gap(1, q, p) : gap(0, p, q); if (!best || d < best.d) best = { d, ends: [a, b] }; }
  return best ? best.ends : [null, null];
}
// drop constraints whose entities are gone or no longer fit (after erase, trim, explode)
// (a pattern loses only the copies that are gone, and goes when its seed or all its copies do)
function prune(ents, cons) {
  const byId = new Map(ents.map(e => [e.id, e]));
  const ok = (c, r) => {
    const e = byId.get(r.id); if (!e) return false;
    if (r.k !== undefined) {
      if (e.t === 'line') return r.k === 'a' || r.k === 'b';
      if (e.t === 'circle') return r.k === 'c';
      if (e.t === 'arc') return r.k === 'c' || r.k === 's' || r.k === 'e';
      if (e.t === 'poly') return Number.isInteger(+r.k) && +r.k >= 0 && +r.k < e.pts.length;
      if (e.t === 'spline') return Number.isInteger(+r.k) && +r.k >= 0 && +r.k < e.ctrl.length;
      if (e.t === 'ellipse') return r.k === 'c' || r.k === 'p' || r.k === 'q' || ((r.k === 's' || r.k === 'e') && e.a0 != null && e.a1 != null);
      return false;
    }
    if (r.seg !== undefined) return e.t === 'poly' && r.seg >= 0 && r.seg < e.pts.length;
    if (e.t === 'spline') return c.t === 'tangent';
    return TYPES[c.t].whole ? ['line', 'circle', 'arc', 'poly', 'ellipse'].includes(e.t) : ['line', 'circle', 'arc'].includes(e.t);
  };
  const out = [];
  for (const c of cons) {
    if (!TYPES[c.t]) continue;
    if (TYPES[c.t].pattern) {
      const cr = centreRef(c), seed = c.refs[0], centre = cr ? c.refs[c.refs.length - 1] : null;
      if (!seed || !ok(c, seed) || (cr && (!centre || !ok(c, centre)))) continue;
      const copies = c.refs.slice(1, cr ? -1 : undefined), keep = copies.filter(r => ok(c, r));
      if (!keep.length) continue;
      out.push(keep.length === copies.length ? c : Object.assign({}, c, { refs: [seed, ...keep, ...(cr ? [centre] : [])] }));
      continue;
    }
    if (c.refs.every(r => ok(c, r))) out.push(c);
  }
  return out;
}

/* ---------- B-splines ----------
   spline: { t: 'spline', ctrl: [{x,y}], deg: 3, knots?: [] }. Without knots the spline is clamped and uniform:
   it starts at the first control point, ends at the last, and is pulled towards the ones between.       */
function splineDeg(e) { return Math.max(1, Math.min(e.deg || 3, e.ctrl.length - 1)); }
function uniformKnots(n, p) { const k = [], spans = n - p; for (let i = 0; i < n + p + 1; i++) k.push(i <= p ? 0 : i >= n ? 1 : (i - p) / spans); return k; }
function splineKnots(e) { const p = splineDeg(e); return Array.isArray(e.knots) && e.knots.length === e.ctrl.length + p + 1 ? e.knots : uniformKnots(e.ctrl.length, p); }
function splinePoint(e, t) {
  const P = e.ctrl, p = splineDeg(e), U = splineKnots(e), n = P.length;
  t = Math.min(Math.max(t, U[p]), U[n]);
  let k = p; while (k < n - 1 && !(t >= U[k] && t < U[k + 1])) k++;
  const d = []; for (let j = 0; j <= p; j++) { const q = P[j + k - p]; d.push([q.x, q.y]); }
  for (let r = 1; r <= p; r++) for (let j = p; j >= r; j--) {
    const den = U[j + 1 + k - r] - U[j + k - p], a = den ? (t - U[j + k - p]) / den : 0;
    d[j] = [(1 - a) * d[j - 1][0] + a * d[j][0], (1 - a) * d[j - 1][1] + a * d[j][1]];
  }
  return { x: d[p][0], y: d[p][1] };
}
// points along the curve, `per` to each knot span
function sampleSpline(e, per = 16) {
  if (!e.ctrl || e.ctrl.length < 2) return (e.ctrl || []).slice();
  const p = splineDeg(e), U = splineKnots(e), n = e.ctrl.length, out = [splinePoint(e, U[p])];
  for (let k = p; k < n; k++) { const a = U[k], b = U[k + 1]; if (b - a < 1e-12) continue; for (let i = 1; i <= per; i++) out.push(splinePoint(e, a + (b - a) * i / per)); }
  return out;
}
// Boehm's knot insertion
function insertKnot(P, U, p, u) {
  const n = P.length; let k = p; while (k < n - 1 && !(u >= U[k] && u < U[k + 1])) k++;
  let s = 0; for (const x of U) if (Math.abs(x - u) < 1e-12) s++;
  const Q = [];
  for (let i = 0; i <= n; i++) {
    if (i <= k - p) Q.push(P[i]);
    else if (i >= k - s + 1) Q.push(P[i - 1]);
    else { const a = (u - U[i]) / (U[i + p] - U[i]); Q.push({ x: (1 - a) * P[i - 1].x + a * P[i].x, y: (1 - a) * P[i - 1].y + a * P[i].y }); }
  }
  return { P: Q, U: [...U.slice(0, k + 1), u, ...U.slice(k + 1)] };
}
// the same curve as Bezier pieces of the spline's degree (for SVG paths)
function splineBeziers(e) {
  const p = splineDeg(e); let P = e.ctrl.slice(), U = splineKnots(e).slice();
  const inner = [...new Set(U.slice(p + 1, U.length - p - 1))];
  for (const u of inner) { let m = U.filter(x => Math.abs(x - u) < 1e-12).length; while (m < p) { ({ P, U } = insertKnot(P, U, p, u)); m++; } }
  const out = []; for (let i = 0; i + p < P.length; i += p) out.push(P.slice(i, i + p + 1));
  return out;
}
// is the spline tied to its first and last control points (as every one drawn here is)?
function isClamped(e) { const p = splineDeg(e), U = splineKnots(e), n = e.ctrl.length, q = 1e-9 * ((U[n] - U[p]) || 1); return U[p] - U[0] < q && U[n + p] - U[n] < q; }
// a clamped spline cut in two at parameter u
function splitSpline(e, u) {
  const p = splineDeg(e); let P = e.ctrl.slice(), U = splineKnots(e).slice(), m = U.filter(x => Math.abs(x - u) < 1e-12).length;
  while (m < p) { ({ P, U } = insertKnot(P, U, p, u)); m++; }
  const i = U.findIndex(x => Math.abs(x - u) < 1e-12);
  return [{ t: 'spline', ctrl: P.slice(0, i), deg: p, knots: U.slice(0, i + p).concat([u]) }, { t: 'spline', ctrl: P.slice(i - 1), deg: p, knots: [u].concat(U.slice(i)) }];
}
// a formula in t for an equation-driven curve: numbers, t, pi, e, + - * / ^ ( ) and sin cos tan asin acos atan
// atan2 sqrt abs exp ln log min max. No other names are allowed and nothing is passed to eval.
// Returns t => value, or throws with the reason.
const FORMULA_FN = { sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, atan2: Math.atan2, sqrt: Math.sqrt, abs: Math.abs, exp: Math.exp, ln: Math.log, log: Math.log10, min: Math.min, max: Math.max };
function formula(src, what = 'formula', v = 't') {
  const s = String(src == null ? '' : src).trim(); if (!s) throw new Error(`The ${what} formula is empty`);
  const tk = []; let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) { i++; continue; }
    const num = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(s.slice(i)); if (num) { tk.push({ k: 'n', v: +num[0] }); i += num[0].length; continue; }
    const id = /^[a-z_][a-z0-9_]*/i.exec(s.slice(i)); if (id) { tk.push({ k: 'id', v: id[0].toLowerCase() }); i += id[0].length; continue; }
    if ('+-*/^(),'.includes(ch)) { tk.push({ k: ch }); i++; continue; }
    throw new Error(`The ${what} formula has a “${ch}” it does not understand`);
  }
  let p = 0;
  const peek = k => tk[p] && tk[p].k === k, take = k => { if (!peek(k)) throw new Error(`The ${what} formula is missing a “${k}”`); return tk[p++]; };
  const sum = () => { let a = prod(); while (peek('+') || peek('-')) { const op = tk[p++].k, b = prod(), x = a; a = op === '+' ? t => x(t) + b(t) : t => x(t) - b(t); } return a; };
  const prod = () => { let a = unary(); while (peek('*') || peek('/')) { const op = tk[p++].k, b = unary(), x = a; a = op === '*' ? t => x(t) * b(t) : t => x(t) / b(t); } return a; };
  const unary = () => { if (peek('-')) { p++; const a = unary(); return t => -a(t); } if (peek('+')) { p++; return unary(); } return pow(); };
  const pow = () => { const a = atom(); if (peek('^')) { p++; const b = unary(); return t => Math.pow(a(t), b(t)); } return a; };
  const atom = () => {
    const x = tk[p]; if (!x) throw new Error(`The ${what} formula ends too soon`);
    if (x.k === 'n') { p++; return () => x.v; }
    if (x.k === '(') { p++; const a = sum(); take(')'); return a; }
    if (x.k === 'id') {
      p++;
      if (x.v === v) return t => t;
      if (x.v === 'pi') return () => Math.PI;
      if (x.v === 'e' && !peek('(')) return () => Math.E;
      const fn = FORMULA_FN[x.v]; if (!fn) throw new Error(`The ${what} formula uses “${x.v}”: only ${v}, pi, e and ${Object.keys(FORMULA_FN).join(', ')} are known`);
      take('('); const args = [sum()]; while (peek(',')) { p++; args.push(sum()); } take(')');
      return t => fn(...args.map(a => a(t)));
    }
    throw new Error(`The ${what} formula has a “${x.k}” out of place`);
  };
  const f = sum(); if (p < tk.length) throw new Error(`The ${what} formula has something extra at the end`);
  return f;
}
// A curve from formulas as a cubic spline: eq { x, y, t0, t1, o? } in t, or { y, t0, t1 } with y a formula in x. o moves
// it. Each piece meets the curve's points and slopes, and the pieces are halved until the spline is within tol of it.
function eqSpline(eq, tol) {
  const byX = eq.x == null || !String(eq.x).trim(), v = byX ? 'x' : 't', fx = byX ? t => t : formula(eq.x, 'x'), fy = formula(eq.y, 'y', v);
  const t0 = formula(String(eq.t0 == null ? 0 : eq.t0), 'start')(0), t1 = formula(String(eq.t1 == null ? 1 : eq.t1), 'end')(0); if (!(t1 > t0)) throw new Error(`${v} must end after it starts`);
  const o = eq.o || [0, 0], at = t => { const p = [fx(t), fy(t)]; if (!p.every(Number.isFinite)) throw new Error(`At ${v} = ${+t.toFixed(6)} the formula gives no number`); return p; };
  const h = (t1 - t0) * 1e-5, der = t => { // never outside t0..t1, where the formula may give nothing
    const [a, b, c, w] = t - h < t0 ? [at(t), at(t + h), at(t + 2 * h), [-3, 4, -1]] : t + h > t1 ? [at(t), at(t - h), at(t - 2 * h), [3, -4, 1]] : [at(t - h), at(t), at(t + h), [-1, 0, 1]];
    return [0, 1].map(k => (w[0] * a[k] + w[1] * b[k] + w[2] * c[k]) / (2 * h)); };
  for (let n = 8; ; n *= 2) {
    const T = Array.from({ length: n + 1 }, (_, i) => t0 + (t1 - t0) * i / n), P = T.map(at), D = T.map(der), k = (t1 - t0) / n / 3, xs = P.map(p => p[0]), ys = P.map(p => p[1]);
    const size = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)); if (!(size > 1e-9)) throw new Error('The curve has no length');
    const lim = tol || Math.max(1e-4, 1e-6 * size); let off = 0;
    for (let i = 0; i < n && off <= lim; i++) for (const s of [0.2, 0.45, 0.7, 0.9]) {
      const r = 1 - s, q = at(T[i] + (T[i + 1] - T[i]) * s), b = [0, 1].map(j => r * r * r * P[i][j] + 3 * r * r * s * (P[i][j] + k * D[i][j]) + 3 * r * s * s * (P[i + 1][j] - k * D[i + 1][j]) + s * s * s * P[i + 1][j]);
      off = Math.max(off, Math.hypot(q[0] - b[0], q[1] - b[1]));
    }
    if (off > lim && n < 256) continue;
    // where pieces of equal length meet smoothly the shared point is midway between its neighbours: knots of two do
    const C = [P[0]], U = [0, 0, 0, 0]; for (let i = 0; i < n; i++) { C.push([0, 1].map(j => P[i][j] + k * D[i][j]), [0, 1].map(j => P[i + 1][j] - k * D[i + 1][j])); if (i) U.push(i / n, i / n); }
    C.push(Math.hypot(P[n][0] - P[0][0], P[n][1] - P[0][1]) < 1e-7 * size ? P[0] : P[n]); U.push(1, 1, 1, 1);
    return { t: 'spline', ctrl: C.map(c => ({ x: c[0] + o[0], y: c[1] + o[1] })), deg: 3, knots: U, eq: Object.assign({}, eq), off };
  }
}
// cubic Bezier pieces, end to end, as one spline
function beziersToSpline(segs) {
  if (!segs.length) return null;
  const ctrl = [segs[0][0]]; for (const s of segs) ctrl.push(s[1], s[2], s[3]);
  const m = segs.length, knots = [0, 0, 0, 0]; for (let i = 1; i < m; i++) knots.push(i / m, i / m, i / m); knots.push(1, 1, 1, 1);
  return { t: 'spline', ctrl, deg: 3, knots };
}

/* ---------- automatic constraints while drawing ---------- */
// e: the entity just drawn (with its id); snaps: [{ k, ref }] where one of its points landed on a point of
// other geometry. Returns the constraints to add: horizontal and vertical for nearly level or upright lines,
// coincident for snapped points, tangent where a line or arc leaves the end of an arc along its direction.
function autoConstraints(ents, e, snaps = [], opts = {}) {
  const tol = (opts.tol == null ? 2 : opts.tol) * Math.PI / 180, out = [], byId = new Map(ents.map(x => [x.id, x]));
  const hv = (a, b, ref) => {
    const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy); if (L < 1e-9) return;
    if (Math.abs(dy) <= Math.sin(tol) * L) out.push({ t: 'horizontal', refs: [ref] });
    else if (Math.abs(dx) <= Math.sin(tol) * L) out.push({ t: 'vertical', refs: [ref] });
  };
  if (e.t === 'line') hv(e.a, e.b, { id: e.id });
  if (e.t === 'poly') { const n = e.pts.length, segs = e.closed ? n : n - 1; for (let i = 0; i < segs; i++) hv(e.pts[i], e.pts[(i + 1) % n], { id: e.id, seg: i }); }
  for (const s of snaps) {
    if (!s || !s.ref || s.ref.id === e.id || !byId.has(s.ref.id)) continue;
    out.push({ t: 'coincident', refs: [{ id: e.id, k: s.k }, { id: s.ref.id, k: s.ref.k }] });
    // tangent: the direction leaving the shared point matches
    const o = byId.get(s.ref.id), dirA = dirAt(e, s.k), dirB = dirAt(o, s.ref.k);
    if (!dirA || !dirB) continue;
    const curved = x => x.t === 'arc' || x.t === 'circle' || x.t === 'spline';
    if (!curved(e) && !curved(o)) continue;
    if (Math.abs(dirA[0] * dirB[1] - dirA[1] * dirB[0]) > Math.sin(tol)) continue;
    const t = { t: 'tangent', refs: [{ id: e.id }, { id: o.id }] };
    if (e.t === 'spline' || o.t === 'spline') { const end = (x, k) => x.t === 'spline' ? (+k ? 'e' : 's') : null; t.ends = [end(e, s.k), end(o, s.ref.k)]; }
    else if (curved(e) && curved(o)) t.inner = Math.hypot(e.c.x - o.c.x, e.c.y - o.c.y) < Math.max(e.r, o.r);
    out.push(t);
  }
  return out;
}
// unit direction of a curve at one of its constraint points (lines: along the line; arcs: along the tangent)
function dirAt(e, k) {
  if (e.t === 'line' && (k === 'a' || k === 'b')) { const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, L = Math.hypot(dx, dy); return L ? [dx / L, dy / L] : null; }
  if (e.t === 'arc' && (k === 's' || k === 'e')) { const a = k === 's' ? e.a0 : e.a1; return [-Math.sin(a), Math.cos(a)]; }
  if (e.t === 'spline' && (+k === 0 || +k === e.ctrl.length - 1)) { const p = e.ctrl[+k], q = e.ctrl[+k ? +k - 1 : 1], L = Math.hypot(q.x - p.x, q.y - p.y); return L ? [(q.x - p.x) / L, (q.y - p.y) / L] : null; }
  return null;
}

/* ---------- SVG import ---------- */
// paths, rects, circles, ellipses, lines, polylines and polygons, with transforms and units.
// opts.curves: 'spline' keeps curves as B-splines, 'flatten' turns them into polylines (opts.tol mm).
// The result is in mm with y up; the SVG's lower left corner lands on 0,0.
function importSVG(text, opts = {}) {
  const keepCurves = opts.curves !== 'flatten', ftol = opts.tol || 0.05, ents = [], warn = {};
  const W = s => { warn[s] = (warn[s] || 0) + 1; };
  const attrs = s => { const o = {}; s.replace(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g, (_, k, __, a, b) => { o[k] = a !== undefined ? a : b; }); if (o.style) for (const kv of o.style.split(';')) { const [k, v] = kv.split(':').map(x => x && x.trim()); if (k && v && !(k in o)) o[k] = v; } return o; };
  const num = s => parseFloat(s);
  const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
  const parseTf = s => {
    let m = [1, 0, 0, 1, 0, 0]; if (!s) return m;
    s.replace(/(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g, (_, f, args) => {
      const a = args.split(/[\s,]+/).filter(Boolean).map(Number); let t;
      if (f === 'matrix') t = a.slice(0, 6);
      else if (f === 'translate') t = [1, 0, 0, 1, a[0] || 0, a[1] || 0];
      else if (f === 'scale') t = [a[0], 0, 0, a[1] === undefined ? a[0] : a[1], 0, 0];
      else if (f === 'rotate') { const r = a[0] * Math.PI / 180, c = Math.cos(r), sn = Math.sin(r), cx = a[1] || 0, cy = a[2] || 0; t = mul(mul([1, 0, 0, 1, cx, cy], [c, sn, -sn, c, 0, 0]), [1, 0, 0, 1, -cx, -cy]); }
      else if (f === 'skewX') t = [1, 0, Math.tan(a[0] * Math.PI / 180), 1, 0, 0];
      else t = [1, Math.tan(a[0] * Math.PI / 180), 0, 1, 0, 0];
      m = mul(m, t); return '';
    });
    return m;
  };
  const mm = (s, ref) => { const m = String(s || '').trim().match(/^(-?[\d.]+(?:e-?\d+)?)\s*(mm|cm|in|pt|pc|px|%)?$/i); if (!m) return null; const v = +m[1], u = (m[2] || 'px').toLowerCase(); return u === '%' ? (ref != null ? ref * v / 100 : null) : v * { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6, px: 25.4 / 96 }[u]; };
  const SKIP = new Set(['defs', 'clipPath', 'mask', 'symbol', 'marker', 'pattern', 'metadata', 'title', 'desc', 'style', 'script', 'linearGradient', 'radialGradient', 'filter']);
  const stack = []; let root = null, skip = 0;
  const tagRe = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<[?!][^>]*>|<\s*(\/?)\s*([\w:-]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)\s*>/g;
  let m;
  while ((m = tagRe.exec(text))) {
    if (!m[2]) continue;
    const close = !!m[1], name = m[2].replace(/^svg:/, ''), self = !!m[4];
    if (close) { const top = stack.pop(); if (top && top.skip) skip--; continue; }
    const a = attrs(m[3] || ''), hidden = a.display === 'none' || a.visibility === 'hidden';
    if (name === 'svg' && !root) {
      const vb = (a.viewBox || '').split(/[\s,]+/).filter(Boolean).map(Number);
      const w = mm(a.width), h = mm(a.height);
      let k = 25.4 / 96, x0 = 0, y0 = 0, H = h != null ? h / k : null;
      if (vb.length === 4 && vb[2] > 0) { x0 = vb[0]; y0 = vb[1]; H = vb[3]; k = w != null ? w / vb[2] : h != null ? h / vb[3] : (opts.unit || 25.4 / 96); }
      else if (opts.unit) k = opts.unit;
      root = { k, x0, y0, H };
      // to mm, y up, the lower left corner at 0,0
      const base = [k, 0, 0, -k, -x0 * k, H != null ? (y0 + H) * k : 0];
      stack.push({ m: base, skip: false }); if (self) stack.pop(); continue;
    }
    const parent = stack.length ? stack[stack.length - 1].m : [25.4 / 96, 0, 0, -25.4 / 96, 0, 0];
    const M = mul(parent, parseTf(a.transform)), isSkip = SKIP.has(name) || hidden;
    if (!self) { stack.push({ m: M, skip: isSkip }); if (isSkip) skip++; }
    if (skip || (self && isSkip)) continue;
    const T = (x, y) => ({ x: M[0] * x + M[2] * y + M[4], y: M[1] * x + M[3] * y + M[5] });
    switch (name) {
      case 'path': pathEnts(a.d || '', T, M); break;
      case 'rect': {
        const x = num(a.x) || 0, y = num(a.y) || 0, w = num(a.width), h = num(a.height); if (!(w > 0 && h > 0)) break;
        let rx = num(a.rx), ry = num(a.ry); if (!(rx > 0)) rx = ry > 0 ? ry : 0; if (!(ry > 0)) ry = rx; rx = Math.min(rx, w / 2); ry = Math.min(ry, h / 2);
        if (rx > 0) pathEnts(`M${x + rx},${y}H${x + w - rx}A${rx},${ry} 0 0 1 ${x + w},${y + ry}V${y + h - ry}A${rx},${ry} 0 0 1 ${x + w - rx},${y + h}H${x + rx}A${rx},${ry} 0 0 1 ${x},${y + h - ry}V${y + ry}A${rx},${ry} 0 0 1 ${x + rx},${y}Z`, T, M);
        else ents.push({ t: 'poly', pts: [T(x, y), T(x + w, y), T(x + w, y + h), T(x, y + h)], closed: true });
        break;
      }
      case 'circle': case 'ellipse': {
        const cx = num(a.cx) || 0, cy = num(a.cy) || 0, rx = name === 'circle' ? num(a.r) : num(a.rx), ry = name === 'circle' ? rx : num(a.ry);
        if (!(rx > 0 && ry > 0)) break;
        const sx = Math.hypot(M[0], M[1]), sy = Math.hypot(M[2], M[3]), ortho = Math.abs(M[0] * M[2] + M[1] * M[3]) < 1e-9 * sx * sy;
        if (ortho && Math.abs(rx * sx - ry * sy) < 1e-9 * (rx * sx)) ents.push({ t: 'circle', c: T(cx, cy), r: rx * sx });
        else pathEnts(`M${cx + rx},${cy}A${rx},${ry} 0 0 1 ${cx},${cy + ry}A${rx},${ry} 0 0 1 ${cx - rx},${cy}A${rx},${ry} 0 0 1 ${cx},${cy - ry}A${rx},${ry} 0 0 1 ${cx + rx},${cy}Z`, T, M);
        break;
      }
      case 'line': ents.push({ t: 'line', a: T(num(a.x1) || 0, num(a.y1) || 0), b: T(num(a.x2) || 0, num(a.y2) || 0) }); break;
      case 'polyline': case 'polygon': {
        const v = (a.points || '').split(/[\s,]+/).filter(Boolean).map(Number), pts = [];
        for (let i = 0; i + 1 < v.length; i += 2) pts.push(T(v[i], v[i + 1]));
        if (pts.length >= 2) ents.push({ t: 'poly', pts, closed: name === 'polygon' });
        break;
      }
      case 'text': case 'image': case 'use': case 'foreignObject': W(name); break;
    }
  }
  // a path: subpaths of lines and curves; curves are cubic Beziers (quadratics and arcs converted exactly)
  function pathEnts(d, T, M) {
    const tok = d.match(/[a-zA-Z]|-?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?/gi) || [];
    let i = 0, cmd = '', cur = [0, 0], start = [0, 0], lastC = null, lastQ = null, sub = null;
    const subs = [];
    const isNum = () => i < tok.length && !/^[a-zA-Z]$/.test(tok[i]);
    const n = () => +tok[i++];
    const begin = p => { sub = { start: p, segs: [], closed: false }; subs.push(sub); };
    while (i < tok.length) {
      if (/^[a-zA-Z]$/.test(tok[i])) cmd = tok[i++]; else if (!cmd) { i++; continue; }
      const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase(), R = (x, y) => rel ? [cur[0] + x, cur[1] + y] : [x, y];
      if (C === 'Z') { if (sub) { if (Math.hypot(cur[0] - start[0], cur[1] - start[1]) > 1e-12) sub.segs.push({ t: 'L', p: [cur, start] }); sub.closed = true; } cur = start; lastC = lastQ = null; sub = null; continue; }
      if (!isNum()) continue;
      if (C === 'M') { cur = R(n(), n()); start = cur; begin(cur); cmd = rel ? 'l' : 'L'; lastC = lastQ = null; continue; }
      if (!sub) begin(cur);
      if (C === 'L' || C === 'H' || C === 'V') {
        let p; if (C === 'L') p = R(n(), n()); else if (C === 'H') { const x = n(); p = [rel ? cur[0] + x : x, cur[1]]; } else { const y = n(); p = [cur[0], rel ? cur[1] + y : y]; }
        sub.segs.push({ t: 'L', p: [cur, p] }); cur = p; lastC = lastQ = null;
      } else if (C === 'C' || C === 'S') {
        const c1 = C === 'C' ? R(n(), n()) : lastC ? [2 * cur[0] - lastC[0], 2 * cur[1] - lastC[1]] : cur;
        const c2 = R(n(), n()), p = R(n(), n());
        sub.segs.push({ t: 'C', p: [cur, c1, c2, p] }); lastC = c2; lastQ = null; cur = p;
      } else if (C === 'Q' || C === 'T') {
        const q = C === 'Q' ? R(n(), n()) : lastQ ? [2 * cur[0] - lastQ[0], 2 * cur[1] - lastQ[1]] : cur, p = R(n(), n());
        sub.segs.push({ t: 'C', p: [cur, [cur[0] + 2 / 3 * (q[0] - cur[0]), cur[1] + 2 / 3 * (q[1] - cur[1])], [p[0] + 2 / 3 * (q[0] - p[0]), p[1] + 2 / 3 * (q[1] - p[1])], p] });
        lastQ = q; lastC = null; cur = p;
      } else if (C === 'A') {
        const rx = n(), ry = n(), phi = n(), fa = n(), fs = n(), p = R(n(), n());
        for (const b of arcToBeziers(cur, rx, ry, phi, fa, fs, p)) sub.segs.push({ t: 'C', p: b });
        cur = p; lastC = lastQ = null;
      } else i++;
    }
    for (const s of subs) emit(s, T);
  }
  function emit(s, T) {
    if (!s.segs.length) return;
    const P = q => T(q[0], q[1]);
    if (!keepCurves || s.segs.every(g => g.t === 'L')) {
      const pts = [P(s.segs[0].p[0])];
      for (const g of s.segs) {
        if (g.t === 'L') pts.push(P(g.p[1]));
        else { const c = g.p.map(P), L = Math.hypot(c[1].x - c[0].x, c[1].y - c[0].y) + Math.hypot(c[2].x - c[1].x, c[2].y - c[1].y) + Math.hypot(c[3].x - c[2].x, c[3].y - c[2].y);
          const k = Math.min(96, Math.max(4, Math.ceil(Math.sqrt(L / ftol)))); for (let j = 1; j <= k; j++) pts.push(bez(c, j / k)); }
      }
      if (s.closed && pts.length > 2 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 1e-9) pts.pop();
      if (pts.length === 2 && !s.closed) ents.push({ t: 'line', a: pts[0], b: pts[1] });
      else if (pts.length >= 2) ents.push({ t: 'poly', pts, closed: s.closed });
      return;
    }
    // curves stay B-splines; straight runs between them become lines or polylines
    let run = [], lineRun = [];
    const flushC = () => { if (run.length) { ents.push(beziersToSpline(run.map(g => g.p.map(P)))); run = []; } };
    const flushL = () => { if (lineRun.length) { const pts = [P(lineRun[0].p[0]), ...lineRun.map(g => P(g.p[1]))]; ents.push(pts.length === 2 ? { t: 'line', a: pts[0], b: pts[1] } : { t: 'poly', pts, closed: false }); lineRun = []; } };
    for (const g of s.segs) { if (g.t === 'C') { flushL(); run.push(g); } else { flushC(); lineRun.push(g); } }
    flushC(); flushL();
  }
  function bez(c, t) { const u = 1 - t; return { x: u * u * u * c[0].x + 3 * u * u * t * c[1].x + 3 * u * t * t * c[2].x + t * t * t * c[3].x, y: u * u * u * c[0].y + 3 * u * u * t * c[1].y + 3 * u * t * t * c[2].y + t * t * t * c[3].y }; }
  const r = v => Math.round(v * 1e4) / 1e4, rp = p => ({ x: r(p.x), y: r(p.y) });
  for (const e of ents) {
    if (e.a) { e.a = rp(e.a); e.b = rp(e.b); }
    if (e.pts) e.pts = e.pts.map(rp);
    if (e.ctrl) e.ctrl = e.ctrl.map(rp);
    if (e.c) { e.c = rp(e.c); e.r = r(e.r); }
  }
  return { ents, skipped: warn, unit: root ? root.k : 25.4 / 96 };
}
// an SVG elliptical arc as cubic Beziers (SVG 1.1 implementation notes, F.6.5)
function arcToBeziers(p0, rx, ry, phiDeg, fa, fs, p1) {
  if (Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) < 1e-12) return [];
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (!rx || !ry) return [[p0, p0, p1, p1]];
  const phi = phiDeg * Math.PI / 180, c = Math.cos(phi), s = Math.sin(phi);
  const dx = (p0[0] - p1[0]) / 2, dy = (p0[1] - p1[1]) / 2, x1 = c * dx + s * dy, y1 = -s * dx + c * dy;
  const lam = x1 * x1 / (rx * rx) + y1 * y1 / (ry * ry); if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
  let k = Math.sqrt(Math.max(0, (rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1) / (rx * rx * y1 * y1 + ry * ry * x1 * x1)));
  if (!!fa === !!fs) k = -k;
  const cx1 = k * rx * y1 / ry, cy1 = -k * ry * x1 / rx;
  const cx = c * cx1 - s * cy1 + (p0[0] + p1[0]) / 2, cy = s * cx1 + c * cy1 + (p0[1] + p1[1]) / 2;
  const ang = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const t1 = ang(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  let dt = ang((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
  if (!fs && dt > 0) dt -= 2 * Math.PI; else if (fs && dt < 0) dt += 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9)), h = dt / n, kk = 4 / 3 * Math.tan(h / 4), out = [];
  const pt = t => [cx + rx * Math.cos(t) * c - ry * Math.sin(t) * s, cy + rx * Math.cos(t) * s + ry * Math.sin(t) * c];
  const dp = t => [-rx * Math.sin(t) * c - ry * Math.cos(t) * s, -rx * Math.sin(t) * s + ry * Math.cos(t) * c];
  for (let i = 0; i < n; i++) {
    const a = t1 + h * i, b = a + h, A = i ? out[i - 1][3] : p0, B = i === n - 1 ? p1 : pt(b), da = dp(a), db = dp(b);
    out.push([A, [A[0] + kk * da[0], A[1] + kk * da[1]], [B[0] - kk * db[0], B[1] - kk * db[1]], B]);
  }
  return out;
}

return { TYPES, solve, measure, tangentInner, tangentEnds, isClamped, splitSpline, formula, eqSpline, prune, isFixed, splineDeg, splineKnots, splinePoint, sampleSpline, splineBeziers, beziersToSpline, autoConstraints, importSVG, arcToBeziers, residual: (ents, c) => { const L = layout(ents, refIds(c)), X = new Float64Array(L.n); for (const [id, o] of L.off) readEnt(L.byId.get(id), X, o); return residual(L, c, X); } };
});
