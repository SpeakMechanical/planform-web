// Planform Draft: the 2D drafting geometry of Planform 2D (planform-cad.html) that is not constraint solving.
//
//   shapes      ellipses and elliptical arcs, straight and arc slots, regular polygons (with the constraints that
//               keep a slot or a polygon shaped in the Sketcher, planform-sketch.js 'slot' and 'polygon')
//   polylines   arc segments as DXF bulges: poly.bulge[i] = tan(sweep / 4) of segment i, positive counter-clockwise
//   editing     rectangular and polar arrays, stretch (a crossing window moves the points inside it), join
//               (lines, arcs and open polylines into one polyline, collinear and co-circular pieces merged) and
//               explode (polylines, block inserts, dimensions and hatches into plain entities)
//   blocks      a definition { base, ents } kept by name with the drawing; insert { name, p, k, rot, mx } draws it
//               moved, scaled, rotated (and mirrored); editing the definition updates every insert
//   dimensions  named dimension styles (text height, arrowheads and their size, decimals, trailing zeros, a units
//               suffix, tolerances: symmetric, deviations, limits) and ordinate dimensions from a picked origin,
//               all turned into plain primitives that the canvas, PDF and DXF draw the same way
//   DXF         reading LINE, ARC, CIRCLE, ELLIPSE, LWPOLYLINE and POLYLINE with bulges, SPLINE, TEXT, MTEXT,
//               SOLID, INSERT and DIMENSION (as an insert of its block), BLOCKS and named DIMSTYLEs
//
// Entities are Planform 2D's: { x, y } points in mm, angles in radians counter-clockwise. Everything here is a
// pure function. No dependencies: Planform 2D loads it as window.PlanformDraft, node's tests with require().
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformDraft = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const TAU = Math.PI * 2, D2R = Math.PI / 180;
const P = (x, y) => ({ x, y });
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const normA = a => { a %= TAU; return a < 0 ? a + TAU : a; };
const wrapA = a => { a = normA(a); return a > Math.PI ? a - TAU : a; };
const clone = o => JSON.parse(JSON.stringify(o));
const fmt = v => { const r = Math.round(v * 100) / 100; return String(Object.is(r, -0) ? 0 : r); };
const rotP = (p, c, a) => { const x = p.x - c.x, y = p.y - c.y, cs = Math.cos(a), sn = Math.sin(a); return P(c.x + x * cs - y * sn, c.y + x * sn + y * cs); };
const add = (p, v, k = 1) => P(p.x + v.x * k, p.y + v.y * k);
const dir = a => P(Math.cos(a), Math.sin(a));

/* =============================================================== ellipses */
// { t: 'ellipse', c, rx, ry, rot, a0?, a1? }: rx along the direction rot, ry across it; an elliptical arc has the
// parametric angles a0, a1 (counter-clockwise), the point at parameter t being c + rx cos t X + ry sin t Y
const isEllArc = e => e.a0 != null && e.a1 != null;
function ellPoint(e, t) {
  const ct = Math.cos(t), st = Math.sin(t), cr = Math.cos(e.rot || 0), sr = Math.sin(e.rot || 0);
  return P(e.c.x + e.rx * ct * cr - e.ry * st * sr, e.c.y + e.rx * ct * sr + e.ry * st * cr);
}
const ellSpan = e => isEllArc(e) ? (normA(e.a1 - e.a0) || TAU) : TAU;
// points along it, n + 1 of them (a full ellipse ends where it starts)
function ellPts(e, n) {
  const sp = ellSpan(e), t0 = isEllArc(e) ? e.a0 : 0;
  n = n || Math.max(12, Math.ceil(96 * sp / TAU));
  return Array.from({ length: n + 1 }, (_, i) => ellPoint(e, t0 + sp * i / n));
}
// the parameter of the point of the ellipse in the direction of p
function ellParam(e, p) {
  const cr = Math.cos(e.rot || 0), sr = Math.sin(e.rot || 0), dx = p.x - e.c.x, dy = p.y - e.c.y;
  return normA(Math.atan2((-dx * sr + dy * cr) / e.ry, (dx * cr + dy * sr) / e.rx));
}
const inSpan = (e, t) => !isEllArc(e) || normA(t - e.a0) <= normA(e.a1 - e.a0) + 1e-9;
function ellBBox(e) {
  const cr = Math.cos(e.rot || 0), sr = Math.sin(e.rot || 0);
  const tx = Math.atan2(-e.ry * sr, e.rx * cr), ty = Math.atan2(e.ry * cr, e.rx * sr);
  const ts = [tx, tx + Math.PI, ty, ty + Math.PI].filter(t => inSpan(e, t));
  if (isEllArc(e)) ts.push(e.a0, e.a1);
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const t of ts) { const q = ellPoint(e, t); b.x0 = Math.min(b.x0, q.x); b.y0 = Math.min(b.y0, q.y); b.x1 = Math.max(b.x1, q.x); b.y1 = Math.max(b.y1, q.y); }
  return b;
}
const ellArea = e => Math.PI * e.rx * e.ry;
// perimeter of the full ellipse (Ramanujan's second formula, good to 1e-9 for drafting shapes)
function ellPerimeter(e) { const a = e.rx, b = e.ry, h = ((a - b) / (a + b)) ** 2; return Math.PI * (a + b) * (1 + 3 * h / (10 + Math.sqrt(4 - 3 * h))); }
// from the centre, the end of one axis and the other axis's half length (a number or a point at that distance)
function ellipseFrom(c, axisEnd, other) {
  const rx = dist(c, axisEnd), ry = typeof other === 'number' ? Math.abs(other) : dist(c, other);
  if (!(rx > 1e-9 && ry > 1e-9)) return null;
  return { t: 'ellipse', c: P(c.x, c.y), rx, ry, rot: Math.atan2(axisEnd.y - c.y, axisEnd.x - c.x) };
}
// the nearest distance from p to the ellipse (sampled, then refined)
function ellDist(e, p) {
  const pts = ellPts(e, 180); let best = Infinity, bi = 0;
  pts.forEach((q, i) => { const d = dist(p, q); if (d < best) { best = d; bi = i; } });
  const sp = ellSpan(e), t0 = isEllArc(e) ? e.a0 : 0; let t = t0 + sp * bi / 180, h = sp / 180;
  for (let k = 0; k < 30; k++) { h /= 2; for (const s of [t - h, t + h]) { if (!inSpan(e, s)) continue; const d = dist(p, ellPoint(e, s)); if (d < best) { best = d; t = s; } } }
  return best;
}

/* =============================================================== polylines with arc segments */
const segCount = e => e.pts.length < 2 ? 0 : e.closed ? e.pts.length : e.pts.length - 1;
const hasBulge = e => Array.isArray(e.bulge) && e.bulge.some(b => Math.abs(b) > 1e-12);
// the arc from a to b with bulge bu: centre, radius, start angle and signed sweep
function bulgeArc(a, b, bu) {
  const sw = 4 * Math.atan(bu), L = dist(a, b);
  if (L < 1e-12 || Math.abs(sw) < 1e-12) return null;
  const nx = -(b.y - a.y) / L, ny = (b.x - a.x) / L, h = (L / 2) / Math.tan(sw / 2);
  const c = P((a.x + b.x) / 2 + nx * h, (a.y + b.y) / 2 + ny * h);
  return { c, r: dist(c, a), s0: Math.atan2(a.y - c.y, a.x - c.x), sw };
}
// the segments of a polyline: lines { t: 'line', a, b } and arcs { t: 'arc', a, b, c, r, s0, sw }
function polySegs(e) {
  const out = [], n = e.pts.length, m = segCount(e);
  for (let i = 0; i < m; i++) {
    const a = e.pts[i], b = e.pts[(i + 1) % n], bu = (e.bulge && e.bulge[i]) || 0, k = Math.abs(bu) > 1e-12 ? bulgeArc(a, b, bu) : null;
    out.push(k ? Object.assign({ t: 'arc', a, b, i }, k) : { t: 'line', a, b, i });
  }
  return out;
}
// an arc segment as a Planform arc entity (counter-clockwise)
function segArc(s) {
  const a0 = s.sw > 0 ? s.s0 : s.s0 + s.sw;
  return { t: 'arc', c: P(s.c.x, s.c.y), r: s.r, a0: normA(a0), a1: normA(a0 + Math.abs(s.sw)) };
}
// points along a polyline: arcs every `step` radians at most; a closed one does not repeat its first point
function polyTess(e, step = TAU / 72) {
  if (!hasBulge(e)) return e.pts.slice();
  const out = [P(e.pts[0].x, e.pts[0].y)];
  for (const s of polySegs(e)) {
    if (s.t === 'arc') { const k = Math.max(2, Math.ceil(Math.abs(s.sw) / step)); for (let j = 1; j < k; j++) out.push(add(s.c, dir(s.s0 + s.sw * j / k), s.r)); }
    out.push(P(s.b.x, s.b.y));
  }
  if (e.closed) out.pop();
  return out;
}
const bulgeOf = (sw) => Math.tan(sw / 4);
function bbox(pts) {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const p of pts) { b.x0 = Math.min(b.x0, p.x); b.y0 = Math.min(b.y0, p.y); b.x1 = Math.max(b.x1, p.x); b.y1 = Math.max(b.y1, p.y); }
  return b;
}
// signed area of a polyline with arc segments (the segment area of each arc added to the chord polygon)
function polyArea(e) {
  let a = 0; const n = e.pts.length;
  for (let i = 0; i < n; i++) { const p = e.pts[i], q = e.pts[(i + 1) % n]; a += (p.x * q.y - q.x * p.y) / 2; }
  for (const s of polySegs(e)) if (s.t === 'arc') a += s.r * s.r * (s.sw - Math.sin(s.sw)) / 2;
  return a;
}

/* =============================================================== offset of a polyline with arc segments */
// the polyline moved d to one side: s = +1 to the left of its direction, -1 to the right. Lines move along their
// normal, arcs keep their centre and change radius; neighbours meet where their offsets cross (or, when they
// were tangent, at the moved shared point). Returns null when an arc would shrink to nothing.
function offsetPoly(e, d, s) {
  const segs = polySegs(e), m = segs.length; if (!m) return null;
  const off = segs.map(g => {
    if (g.t === 'line') { const L = dist(g.a, g.b) || 1, n = P(-(g.b.y - g.a.y) / L * s * d, (g.b.x - g.a.x) / L * s * d); return { t: 'line', a: add(g.a, n), b: add(g.b, n) }; }
    const r = g.r - Math.sign(g.sw) * s * d;   // the left of a counter-clockwise arc is towards its centre
    return r > 1e-9 ? { t: 'arc', c: g.c, r, sw: g.sw, a: add(g.c, dir(g.s0), r), b: add(g.c, dir(g.s0 + g.sw), r) } : null;
  });
  if (off.some(x => !x)) return null;
  const lineX = (a, b, c, q) => { const u = P(b.x - a.x, b.y - a.y), v = P(q.x - c.x, q.y - c.y), den = u.x * v.y - u.y * v.x; if (Math.abs(den) < 1e-12) return []; const t = ((c.x - a.x) * v.y - (c.y - a.y) * v.x) / den; return [add(a, u, t)]; };
  const lineCirc = (a, b, c, r) => { const u = P(b.x - a.x, b.y - a.y), L = Math.hypot(u.x, u.y) || 1, w = P(u.x / L, u.y / L), t0 = (c.x - a.x) * w.x + (c.y - a.y) * w.y, f = add(a, w, t0), h2 = r * r - dist(f, c) ** 2; return h2 < 0 ? [] : [add(f, w, Math.sqrt(h2)), add(f, w, -Math.sqrt(h2))]; };
  const circCirc = (c1, r1, c2, r2) => { const D = dist(c1, c2); if (D < 1e-12 || D > r1 + r2 || D < Math.abs(r1 - r2)) return []; const a = (r1 * r1 - r2 * r2 + D * D) / (2 * D), h = Math.sqrt(Math.max(0, r1 * r1 - a * a)), u = P((c2.x - c1.x) / D, (c2.y - c1.y) / D), f = add(c1, u, a); return [add(f, P(-u.y, u.x), h), add(f, P(-u.y, u.x), -h)]; };
  const meet = (A, B) => {
    if (dist(A.b, B.a) < 1e-9) return A.b;
    const k = A.t === 'line' && B.t === 'line' ? lineX(A.a, A.b, B.a, B.b) : A.t === 'line' ? lineCirc(A.a, A.b, B.c, B.r) : B.t === 'line' ? lineCirc(B.a, B.b, A.c, A.r) : circCirc(A.c, A.r, B.c, B.r);
    if (!k.length) return P((A.b.x + B.a.x) / 2, (A.b.y + B.a.y) / 2);
    return k.reduce((p, q) => dist(q, A.b) + dist(q, B.a) < dist(p, A.b) + dist(p, B.a) ? q : p);
  };
  const n = e.pts.length, pts = [];
  for (let i = 0; i < n; i++) {
    if (!e.closed && i === 0) pts.push(off[0].a);
    else if (!e.closed && i === n - 1) pts.push(off[m - 1].b);
    else pts.push(meet(off[(i - 1 + m) % m], off[i % m]));
  }
  const bulge = off.map((g, i) => {
    if (g.t !== 'arc') return 0;
    const a = pts[i], b = pts[(i + 1) % n], t0 = Math.atan2(a.y - g.c.y, a.x - g.c.x), t1 = Math.atan2(b.y - g.c.y, b.x - g.c.x);
    const sw = g.sw > 0 ? (normA(t1 - t0) || TAU) : -(normA(t0 - t1) || TAU);
    return bulgeOf(sw);
  });
  const out = { t: 'poly', pts, closed: !!e.closed };
  if (bulge.some(x => Math.abs(x) > 1e-12)) out.bulge = bulge;
  return out;
}
// offset towards the side of point p (the side of the segment nearest to it)
function offsetPolyAt(e, p, d) {
  let best = null, bd = Infinity;
  for (const g of polySegs(e)) {
    let q;
    if (g.t === 'line') { const dx = g.b.x - g.a.x, dy = g.b.y - g.a.y, L2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((p.x - g.a.x) * dx + (p.y - g.a.y) * dy) / L2)); q = dist(p, P(g.a.x + dx * t, g.a.y + dy * t)); }
    else { const a = Math.atan2(p.y - g.c.y, p.x - g.c.x), lo = g.sw > 0 ? g.s0 : g.s0 + g.sw; q = normA(a - lo) <= Math.abs(g.sw) ? Math.abs(dist(p, g.c) - g.r) : Math.min(dist(p, g.a), dist(p, g.b)); }
    if (q < bd) { bd = q; best = g; }
  }
  if (!best) return null;
  const s = best.t === 'line' ? ((best.b.x - best.a.x) * (p.y - best.a.y) - (best.b.y - best.a.y) * (p.x - best.a.x) >= 0 ? 1 : -1) : ((dist(p, best.c) < best.r) === (best.sw > 0) ? 1 : -1);
  return offsetPoly(e, d, s);
}

/* =============================================================== shapes */
// a straight slot from its two centres and its half width r; an arc slot from the centre o of its centre arc, that
// arc's radius rc and its start and end angles a0, a1 (counter-clockwise). Returns the entities [centre line or
// arc (construction), end cap 1, end cap 2, side 1, side 2] and the constraint that keeps them a slot, its refs
// given as indexes into ents (planform-cad.html swaps them for ids)
function slot(o) {
  const r = o.r;
  if (!(r > 1e-9)) throw new Error('The slot needs a width.');
  if (!o.arc) {
    const L = dist(o.c1, o.c2); if (L < 1e-9) throw new Error('The two centres are the same point.');
    const th = Math.atan2(o.c2.y - o.c1.y, o.c2.x - o.c1.x), n = dir(th + Math.PI / 2);
    const ents = [{ t: 'line', a: P(o.c1.x, o.c1.y), b: P(o.c2.x, o.c2.y), construction: true },
      { t: 'arc', c: P(o.c1.x, o.c1.y), r, a0: normA(th + Math.PI / 2), a1: normA(th + 3 * Math.PI / 2) },
      { t: 'arc', c: P(o.c2.x, o.c2.y), r, a0: normA(th - Math.PI / 2), a1: normA(th + Math.PI / 2) },
      { t: 'line', a: add(o.c1, n, r), b: add(o.c2, n, r) },
      { t: 'line', a: add(o.c2, n, -r), b: add(o.c1, n, -r) }];
    return { ents, cons: [{ t: 'slot', refs: [0, 1, 2, 3, 4] }] };
  }
  const rc = o.rc, a0 = normA(o.a0), a1 = normA(o.a1);
  if (!(rc > r)) throw new Error('The slot is wider than its centre arc: make the arc radius bigger than half the width.');
  if (normA(a1 - a0) < 1e-9) throw new Error('The centre arc has no length.');
  const C1 = add(o.o, dir(a0), rc), C2 = add(o.o, dir(a1), rc);
  const ents = [{ t: 'arc', c: P(o.o.x, o.o.y), r: rc, a0, a1, construction: true },
    { t: 'arc', c: C1, r, a0: normA(a0 + Math.PI), a1: a0 },
    { t: 'arc', c: C2, r, a0: a1, a1: normA(a1 + Math.PI) },
    { t: 'arc', c: P(o.o.x, o.o.y), r: rc - r, a0, a1 },
    { t: 'arc', c: P(o.o.x, o.o.y), r: rc + r, a0, a1 }];
  return { ents, cons: [{ t: 'slot', refs: [0, 1, 2, 3, 4] }] };
}
// the centres of a straight slot given by its overall ends (the tips of the end caps)
function slotCentres(p1, p2, r) {
  const L = dist(p1, p2); if (L <= 2 * r + 1e-9) throw new Error(`The slot's overall length must be more than its width (${fmt(2 * r)}).`);
  const u = P((p2.x - p1.x) / L, (p2.y - p1.y) / L);
  return [add(p1, u, r), add(p2, u, -r)];
}
// the centre-arc angles of an arc slot given by its overall ends: the tips of the caps lie on the rays through them
function arcSlotAngles(o, p1, p2, r, overall) {
  const rc = dist(o, p1); let a0 = Math.atan2(p1.y - o.y, p1.x - o.x), a1 = Math.atan2(p2.y - o.y, p2.x - o.x);
  if (overall) { const d = Math.atan2(r, rc); a0 += d; a1 -= d; if (normA(a1 - a0) > TAU - 2 * d - 1e-9) throw new Error('The overall ends are too close together for that width.'); }
  return { rc, a0: normA(a0), a1: normA(a1) };
}
// a regular polygon of n sides about c: inscribed in the circle of radius r (corners on it) or circumscribed about
// it (sides touching it). ang = the direction from c to the first corner (inscribed) or to the middle of the first
// side (circumscribed). Returns [closed polyline, construction circle] and the constraint that keeps it regular.
function polygon(o) {
  const n = Math.round(o.n), r = o.r, ins = o.ins !== false;
  if (!(n >= 3 && n <= 1024)) throw new Error('A polygon has 3 to 1024 sides.');
  if (!(r > 1e-9)) throw new Error('The polygon needs a radius.');
  const rv = ins ? r : r / Math.cos(Math.PI / n), start = (o.ang || 0) + (ins ? 0 : Math.PI / n);
  const pts = Array.from({ length: n }, (_, i) => add(o.c, dir(start + TAU * i / n), rv));
  return { ents: [{ t: 'poly', pts, closed: true }, { t: 'circle', c: P(o.c.x, o.c.y), r, construction: true }], cons: [{ t: 'polygon', refs: [0, 1], ins }] };
}
const polygonSide = (n, r, ins) => 2 * (ins ? r : r / Math.cos(Math.PI / n)) * Math.sin(Math.PI / n);

/* =============================================================== transforms */
// an entity mapped through the point map f, which turns things by rot and scales them by k; mir = the angle of the
// mirror line when f is a reflection (f must then be that reflection)
function mapEnt(e, f, rot = 0, k = 1, mir = null) {
  const n = clone(e), M = mir != null;
  const ang = a => M ? normA(2 * mir - a) : normA(a + rot);
  switch (n.t) {
    case 'line': n.a = f(e.a); n.b = f(e.b); break;
    case 'poly': n.pts = e.pts.map(f); if (M && e.bulge) n.bulge = e.bulge.map(b => -b); break;
    case 'spline': n.ctrl = e.ctrl.map(f); break;
    case 'circle': n.c = f(e.c); n.r = e.r * k; break;
    case 'arc': n.c = f(e.c); n.r = e.r * k; if (M) { n.a0 = ang(e.a1); n.a1 = ang(e.a0); } else { n.a0 = ang(e.a0); n.a1 = ang(e.a1); } break;
    case 'ellipse': n.c = f(e.c); n.rx = e.rx * k; n.ry = e.ry * k; n.rot = ang(e.rot || 0);
      if (M && isEllArc(e)) { n.a0 = normA(-e.a1); n.a1 = normA(-e.a0); } break;
    case 'dim': n.a = f(e.a); n.b = f(e.b); n.d = (M ? -1 : 1) * e.d * k; break;
    case 'text': n.p = f(e.p); n.h = e.h * k; if (!M) n.rot = (e.rot || 0) + rot; break;
    case 'hatch': n.loops = e.loops.map(L => L.map(f)); n.sp = e.sp * k; n.ang = M ? 2 * mir - e.ang : e.ang + rot; break;
    case 'rdim': n.c = f(e.c); n.p = f(e.p); n.r = e.r * k; break;
    case 'leader': n.pts = e.pts.map(f); n.h = e.h * k; break;
    case 'odim': n.o = f(e.o); n.p = f(e.p); n.q = f(e.q); break;
    case 'insert': n.p = f(e.p); n.k = (e.k || 1) * k; if (M) { n.rot = normA(2 * mir - (e.rot || 0)); n.mx = !e.mx; } else n.rot = normA((e.rot || 0) + rot); if (!n.mx) delete n.mx; break;
  }
  return n;
}
const fMove = (dx, dy) => p => P(p.x + dx, p.y + dy);
const fRot = (c, a) => p => rotP(p, c, a);
const fMirror = (c, phi) => { const cs = Math.cos(2 * phi), sn = Math.sin(2 * phi); return p => { const x = p.x - c.x, y = p.y - c.y; return P(c.x + x * cs + y * sn, c.y + x * sn - y * cs); }; };
// a point that stands for an entity (arrays that do not turn their items move them by it)
function refPoint(e) {
  switch (e.t) {
    case 'line': return P((e.a.x + e.b.x) / 2, (e.a.y + e.b.y) / 2);
    case 'circle': case 'arc': case 'ellipse': case 'rdim': return e.c;
    case 'text': case 'insert': return e.p;
    case 'poly': case 'leader': return e.pts[0];
    case 'spline': return e.ctrl[0];
    case 'dim': return e.a;
    case 'odim': return e.p;
    case 'hatch': return e.loops[0][0];
  }
  return P(0, 0);
}

/* =============================================================== arrays */
// rows × cols copies dx apart along the rows and dy apart up the columns, the grid turned by ang; the originals
// are the first item (left out of the result)
function rectArray(ents, o) {
  const rows = Math.max(1, Math.round(o.rows)), cols = Math.max(1, Math.round(o.cols)), a = o.ang || 0, out = [];
  for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
    if (!i && !j) continue;
    const v = rotP(P(j * o.dx, i * o.dy), P(0, 0), a);
    for (const e of ents) out.push(mapEnt(e, fMove(v.x, v.y)));
  }
  return out;
}
// n items around c: fill = the angle they spread over (2π: evenly all round), rotate = turn each item as it goes
// round (otherwise it only moves)
function polarArray(ents, o) {
  const n = Math.max(1, Math.round(o.n)), fill = o.fill == null ? TAU : o.fill, out = [];
  const full = Math.abs(Math.abs(fill) - TAU) < 1e-9, step = full ? Math.sign(fill) * TAU / n : n > 1 ? fill / (n - 1) : 0;
  for (let k = 1; k < n; k++) {
    const a = step * k;
    for (const e of ents) {
      if (o.rotate === false) { const r0 = refPoint(e), r1 = rotP(r0, o.c, a); out.push(mapEnt(e, fMove(r1.x - r0.x, r1.y - r0.y))); }
      else out.push(mapEnt(e, fRot(o.c, a), a));
    }
  }
  return out;
}

/* =============================================================== stretch */
// the points of each entity inside the window w { x0, y0, x1, y1 } move by (dx, dy): line and polyline ends and
// corners, spline control points, dimension points; a circle, ellipse, text or insert moves when its centre or
// insertion point is inside; an arc with one end inside keeps its other end and its sweep.
// Returns { ents: the whole list, changed entities replaced by copies (ids kept), changed: count }
function stretch(ents, w, dx, dy) {
  const x0 = Math.min(w.x0, w.x1), x1 = Math.max(w.x0, w.x1), y0 = Math.min(w.y0, w.y1), y1 = Math.max(w.y0, w.y1);
  const In = p => p && p.x >= x0 - 1e-9 && p.x <= x1 + 1e-9 && p.y >= y0 - 1e-9 && p.y <= y1 + 1e-9, mv = p => P(p.x + dx, p.y + dy);
  let changed = 0;
  const out = ents.map(e => {
    if (e.ext) return e;
    let n = null;
    const pts = (arr) => { let any = false; const r = arr.map(p => In(p) ? (any = true, mv(p)) : p); return any ? r : null; };
    switch (e.t) {
      case 'line': if (In(e.a) || In(e.b)) n = Object.assign(clone(e), { a: In(e.a) ? mv(e.a) : e.a, b: In(e.b) ? mv(e.b) : e.b }); break;
      case 'poly': { const r = pts(e.pts); if (r) n = Object.assign(clone(e), { pts: r }); break; }
      case 'spline': { const r = pts(e.ctrl); if (r) n = Object.assign(clone(e), { ctrl: r }); break; }
      case 'leader': { const r = pts(e.pts); if (r) n = Object.assign(clone(e), { pts: r }); break; }
      case 'hatch': { let any = false; const loops = e.loops.map(L => { const r = pts(L); if (r) any = true; return r || L; }); if (any) n = Object.assign(clone(e), { loops }); break; }
      case 'circle': case 'ellipse': if (In(e.c)) n = Object.assign(clone(e), { c: mv(e.c) }); break;
      case 'text': case 'insert': if (In(e.p)) n = Object.assign(clone(e), { p: mv(e.p) }); break;
      case 'arc': {
        const s = add(e.c, dir(e.a0), e.r), t = add(e.c, dir(e.a1), e.r), is = In(s), it = In(t);
        if (is && it) n = Object.assign(clone(e), { c: mv(e.c) });
        else if (is || it) {
          const sw = normA(e.a1 - e.a0) || TAU, k = bulgeArc(is ? mv(s) : s, it ? mv(t) : t, bulgeOf(sw));
          if (k) n = Object.assign(clone(e), { c: k.c, r: k.r, a0: normA(k.s0), a1: normA(k.s0 + k.sw) });
        }
        break;
      }
      case 'dim': if (In(e.a) || In(e.b)) n = Object.assign(clone(e), { a: In(e.a) ? mv(e.a) : e.a, b: In(e.b) ? mv(e.b) : e.b }); break;
      case 'rdim': if (In(e.c)) n = Object.assign(clone(e), { c: mv(e.c), p: mv(e.p) }); else if (In(e.p)) n = Object.assign(clone(e), { p: mv(e.p) }); break;
      case 'odim': if (In(e.o) || In(e.p) || In(e.q)) n = Object.assign(clone(e), { o: In(e.o) ? mv(e.o) : e.o, p: In(e.p) ? mv(e.p) : e.p, q: In(e.q) ? mv(e.q) : e.q }); break;
    }
    if (n) changed++;
    return n || e;
  });
  return { ents: out, changed };
}

/* =============================================================== join and explode */
// lines, arcs and open polylines that meet end to end become polylines; touching collinear lines and arcs of the
// same circle turning the same way merge into one segment. Returns { made: [poly], used: [ids], merged }
function join(ents, tol = 1e-6) {
  const pieces = [];
  for (const e of ents) {
    if (e.t === 'line' && dist(e.a, e.b) > tol) pieces.push({ e, v: [e.a, e.b], b: [0] });
    else if (e.t === 'arc') { const sw = normA(e.a1 - e.a0) || TAU; if (sw < TAU - 1e-9) pieces.push({ e, v: [add(e.c, dir(e.a0), e.r), add(e.c, dir(e.a1), e.r)], b: [bulgeOf(sw)] }); }
    else if (e.t === 'poly' && !e.closed && e.pts.length >= 2) pieces.push({ e, v: e.pts.slice(), b: e.pts.slice(1).map((_, i) => (e.bulge && e.bulge[i]) || 0) });
  }
  const eq = (p, q) => Math.abs(p.x - q.x) <= tol && Math.abs(p.y - q.y) <= tol;
  const rev = c => ({ e: c.e, v: c.v.slice().reverse(), b: c.b.slice().reverse().map(x => -x) });
  const made = [], used = []; let merged = 0;
  const left = pieces.slice();
  while (left.length) {
    let ch = { v: left[0].v.slice(), b: left[0].b.slice(), src: [left[0].e] }; left.shift();
    let grew = true;
    while (grew) {
      grew = false;
      if (ch.v.length > 2 && eq(ch.v[0], ch.v[ch.v.length - 1])) break;
      for (let i = 0; i < left.length; i++) {
        let s = left[i]; const end = ch.v[ch.v.length - 1], start = ch.v[0];
        if (eq(end, s.v[0]) || eq(end, s.v[s.v.length - 1])) { if (!eq(end, s.v[0])) s = rev(s); ch.v = ch.v.concat(s.v.slice(1)); ch.b = ch.b.concat(s.b); }
        else if (eq(start, s.v[s.v.length - 1]) || eq(start, s.v[0])) { if (!eq(start, s.v[s.v.length - 1])) s = rev(s); ch.v = s.v.slice(0, -1).concat(ch.v); ch.b = s.b.concat(ch.b); }
        else continue;
        ch.src.push(left[i].e); left.splice(i, 1); grew = true; break;
      }
    }
    const closed = ch.v.length > 2 && eq(ch.v[0], ch.v[ch.v.length - 1]);
    if (closed) ch.v.pop();
    const before = ch.b.length, s = simplify(ch.v, ch.b, closed, tol);
    if (ch.src.length < 2 && s.b.length === before && !closed) continue;
    merged += before - s.b.length;
    const p = { t: 'poly', pts: s.v.map(q => P(q.x, q.y)), closed };
    if (s.b.some(x => Math.abs(x) > 1e-12)) p.bulge = s.b;
    if (ch.src[0].layer != null) p.layer = ch.src[0].layer;
    made.push(p); for (const e of ch.src) used.push(e.id);
  }
  return { made, used, merged };
}
// merge neighbouring segments that continue each other: collinear lines, arcs of one circle turning the same way
function simplify(v, b, closed, tol) {
  v = v.slice(); b = b.slice();
  const segAt = i => { const a = v[i], c = v[(i + 1) % v.length]; return { a, b: c, arc: Math.abs(b[i]) > 1e-12 ? bulgeArc(a, c, b[i]) : null }; };
  const same = (s, t) => {
    if (!s.arc && !t.arc) {
      const u = P(s.b.x - s.a.x, s.b.y - s.a.y), w = P(t.b.x - t.a.x, t.b.y - t.a.y), Lu = Math.hypot(u.x, u.y), Lw = Math.hypot(w.x, w.y);
      return Math.abs(u.x * w.y - u.y * w.x) <= 1e-7 * Lu * Lw && u.x * w.x + u.y * w.y > 0;
    }
    if (s.arc && t.arc) return Math.sign(s.arc.sw) === Math.sign(t.arc.sw) && dist(s.arc.c, t.arc.c) <= tol * 10 && Math.abs(s.arc.r - t.arc.r) <= tol * 10 && Math.abs(s.arc.sw + t.arc.sw) < TAU - 1e-6;
    return false;
  };
  // segment i runs from v[i] to v[i + 1] (the last one of a closed polyline back to v[0]); merging segments i and
  // i + 1 drops the vertex between them
  let again = true;
  while (again) {
    again = false;
    const m = b.length; if (m < 2 || (closed && m < 3)) break;
    for (let i = 0; i < (closed ? m : m - 1); i++) {
      const j = (i + 1) % m, s = segAt(i), t = segAt(j);
      if (!same(s, t)) continue;
      const nb = s.arc ? bulgeOf(s.arc.sw + t.arc.sw) : 0;
      if (j > 0) { v.splice(j, 1); b.splice(i, 2, nb); }
      else { v.shift(); b = b.slice(1, m - 1).concat([nb]); }   // the seam of a closed polyline: v[0] goes
      again = true; break;
    }
  }
  return { v, b };
}
// the plain entities an entity breaks into, or null when it does not explode. ctx: { blocks, dimstyles }
function explode(e, ctx = {}) {
  const keep = o => { if (e.layer != null && o.layer == null) o.layer = e.layer; if (e.construction) o.construction = true; return o; };
  switch (e.t) {
    case 'poly': return polySegs(e).map(s => keep(s.t === 'arc' ? segArc(s) : { t: 'line', a: P(s.a.x, s.a.y), b: P(s.b.x, s.b.y) }));
    case 'insert': return insertEnts(e, ctx.blocks || {}, { levels: 1 });
    case 'dim': case 'rdim': case 'odim': case 'leader': return dimPrims(e, styleOf(e, ctx.dimstyles) || STANDARD).map(keep);
    case 'hatch': return hatchLines(e).map(([a, b]) => keep({ t: 'line', a, b }));
  }
  return null;
}
function hatchLines(e) {
  const c = Math.cos(e.ang || 0), s = Math.sin(e.ang || 0);
  const R = p => P(p.x * c + p.y * s, -p.x * s + p.y * c), Ri = p => P(p.x * c - p.y * s, p.x * s + p.y * c);
  const loops = e.loops.map(L => L.map(R)); let y0 = Infinity, y1 = -Infinity;
  for (const L of loops) for (const p of L) { y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  const out = []; if (!(e.sp > 0) || (y1 - y0) / e.sp > 5000) return out;
  for (let y = Math.ceil(y0 / e.sp) * e.sp; y <= y1; y += e.sp) {
    const xs = [];
    for (const L of loops) for (let i = 0; i < L.length; i++) { const a = L[i], b = L[(i + 1) % L.length]; if ((a.y > y) !== (b.y > y)) xs.push(a.x + (y - a.y) * (b.x - a.x) / (b.y - a.y)); }
    xs.sort((m, k) => m - k);
    for (let k = 0; k + 1 < xs.length; k += 2) out.push([Ri(P(xs[k], y)), Ri(P(xs[k + 1], y))]);
  }
  return out;
}

/* =============================================================== blocks */
// a block definition from entities and a base point: the entities are kept as drawn (ids dropped, layers kept)
function blockDef(ents, base) { return { base: P(base.x, base.y), ents: ents.map(e => { const n = clone(e); delete n.id; return n; }) }; }
// the point map of an insert: from block space (about the base point) to the drawing
function insertMap(ins, def) {
  const k = ins.k || 1, a = ins.rot || 0, cs = Math.cos(a), sn = Math.sin(a), b = def.base || P(0, 0), my = ins.mx ? -1 : 1;
  return q => { const x = (q.x - b.x) * k, y = (q.y - b.y) * k * my; return P(ins.p.x + x * cs - y * sn, ins.p.y + x * sn + y * cs); };
}
// the entities an insert draws, in the drawing. Nested inserts are expanded too (opts.levels limits how deep;
// 1 leaves them as inserts, as EXPLODE does). An entity on layer 1 (layer "0") takes the insert's layer.
function insertEnts(ins, blocks, opts = {}, depth = 0, stack = []) {
  const def = blocks && blocks[ins.name];
  if (!def || stack.includes(ins.name) || depth > 16) return [];
  const f = insertMap(ins, def), k = ins.k || 1, out = [];
  for (const e of def.ents) {
    // a mirrored insert turns by rot after flipping, which is one reflection across the line at rot / 2
    const n = mapEnt(e, f, ins.rot || 0, k, ins.mx ? (ins.rot || 0) / 2 : null);
    delete n.id;
    if (n.layer == null || n.layer === 1) n.layer = ins.layer;
    if (n.t === 'insert' && (opts.levels == null || depth + 1 < opts.levels)) out.push(...insertEnts(n, blocks, opts, depth + 1, stack.concat(ins.name)));
    else out.push(n);
  }
  return out;
}
// whether block `name` (or anything it inserts) inserts block `target`: a definition may not contain itself
function usesBlock(blocks, name, target, seen = []) {
  if (name === target) return true;
  const def = blocks && blocks[name]; if (!def || seen.includes(name)) return false;
  return def.ents.some(e => e.t === 'insert' && usesBlock(blocks, e.name, target, seen.concat(name)));
}
// a free block name like "Block 3"
function blockName(blocks, stem = 'Block') { let i = 1; while (blocks && blocks[`${stem} ${i}`]) i++; return `${stem} ${i}`; }

/* =============================================================== dimension styles */
// Standard reproduces how Planform 2D has always drawn dimensions: 3.5 mm text, 3 mm filled arrowheads, values
// to two decimals with trailing zeros dropped
const STANDARD = Object.freeze({ name: 'Standard', h: 3.5, arrow: 'closed', as: 3, dec: 2, zeros: false, suffix: '', tol: 'none', up: 0, lo: 0 });
const ARROWS = ['closed', 'open', 'dot', 'tick', 'none'];
// a style from settings typed on the command line, starting from base:
//   h 2.5 · arrow open|closed|dot|tick|none · size 2 · dec 1 · zeros | nozeros · suffix mm | suffix none
//   tol none | tol ±0.1 | tol +0.2/-0.1 | limits +0.2/-0.1        (key=value works too: h=2.5 arrow=open)
function parseStyle(text, base = STANDARD) {
  const s = Object.assign({}, STANDARD, base), tk = String(text || '').replace(/=/g, ' ').replace(/,/g, ' ').trim().split(/\s+/).filter(Boolean);
  const numAt = (i, what) => { const v = parseFloat(tk[i]); if (!Number.isFinite(v)) throw new Error(`${what} needs a number.`); return v; };
  const tolOf = (t, kind) => {
    let m = String(t || '').replace(/−/g, '-').match(/^(?:±|\+-|\+\/-)(\d*\.?\d+)$/);
    if (m && kind !== 'limits') return { tol: 'sym', up: +m[1], lo: -m[1] };
    m = String(t || '').replace(/−/g, '-').match(/^([+-]?\d*\.?\d+)\/([+-]?\d*\.?\d+)$/);
    if (m) return { tol: kind || 'dev', up: +m[1], lo: +m[2] > 0 && !/^[+]/.test(m[2]) ? -m[2] : +m[2] };
    throw new Error('Write a tolerance as ±0.1, or as deviations +0.2/-0.1.');
  };
  for (let i = 0; i < tk.length; i++) {
    const k = tk[i].toLowerCase();
    if (k === 'h' || k === 'text' || k === 'height') { const v = numAt(++i, 'Text height'); if (!(v > 0)) throw new Error('Text height must be positive.'); s.h = v; }
    else if (k === 'arrow' || k === 'arrows') { const v = String(tk[++i] || '').toLowerCase(); const a = v === 'oblique' || v === 'arch' ? 'tick' : v === 'filled' ? 'closed' : v; if (!ARROWS.includes(a)) throw new Error(`Arrowheads: ${ARROWS.join(', ')}.`); s.arrow = a; }
    else if (k === 'size' || k === 'as' || k === 'arrowsize') { const v = numAt(++i, 'Arrow size'); if (!(v > 0)) throw new Error('Arrow size must be positive.'); s.as = v; }
    else if (k === 'dec' || k === 'decimals') { const v = numAt(++i, 'Decimals'); if (!(v >= 0 && v <= 6)) throw new Error('Decimals: 0 to 6.'); s.dec = Math.round(v); }
    else if (k === 'zeros') s.zeros = true;
    else if (k === 'nozeros' || k === 'trim') s.zeros = false;
    else if (k === 'suffix' || k === 'units') { const v = tk[++i] || ''; s.suffix = /^(none|off|-)$/i.test(v) ? '' : ' ' + v.replace(/^["']|["']$/g, ''); }
    else if (k === 'tol' || k === 'tolerance') { const v = tk[++i] || ''; if (/^(none|off)$/i.test(v)) Object.assign(s, { tol: 'none', up: 0, lo: 0 }); else if (/^limits?$/i.test(v)) Object.assign(s, tolOf(tk[++i], 'limits')); else Object.assign(s, tolOf(v)); }
    else if (k === 'limits' || k === 'limit') Object.assign(s, tolOf(tk[++i], 'limits'));
    else if (/^(±|\+-)/.test(k)) Object.assign(s, tolOf(k));
    else throw new Error(`Unknown setting "${tk[i]}". Use h, arrow, size, dec, zeros, nozeros, suffix, tol or limits.`);
  }
  return s;
}
// one line describing a style
function styleText(s) {
  const t = s.tol === 'sym' ? ` · ±${num(s.up, s)}` : s.tol === 'dev' ? ` · ${dev(s.up, s)}/${dev(s.lo, s)}` : s.tol === 'limits' ? ` · limits ${dev(s.up, s)}/${dev(s.lo, s)}` : '';
  return `text ${fmt(s.h)} · ${s.arrow} arrows ${fmt(s.as)} · ${s.dec} decimal${s.dec === 1 ? '' : 's'}${s.zeros ? ' (zeros kept)' : ''}${s.suffix ? ` · suffix "${s.suffix.trim()}"` : ''}${t}`;
}
function num(v, s) { const d = Math.max(0, Math.min(6, s.dec == null ? 2 : s.dec)); let t = (Math.round(v * 10 ** d) / 10 ** d).toFixed(d); if (!s.zeros && t.includes('.')) t = t.replace(/0+$/, '').replace(/\.$/, ''); return /^-0(\.0*)?$/.test(t) ? t.slice(1) : t; }
function dev(v, s) { if (Math.abs(v) < 1e-12) return '0'; return (v > 0 ? '+' : '-') + num(Math.abs(v), s); }
// the text of a dimension: { main, stack: null | [upper, lower] }. pre/post/label are the drawing's own text around
// or instead of the value (a label replaces the value and its tolerance)
// the text of a dimension: { main } on one line, or { pre, main, stack: [upper, lower], post } with two small
// values one above the other (deviations after the value, or the two limits instead of it). pre, post and label are
// the drawing's own text before, after or instead of the value (a label replaces the value and its tolerance).
function dimLabel(v, s, e = {}, prefix = '') {
  const pre = e.pre || '', post = e.post || '';
  if (e.label != null && e.label !== '') return { main: String(e.label) };
  if (s.tol === 'limits') return { pre, main: '', stack: [prefix + num(v + s.up, s) + s.suffix, prefix + num(v + s.lo, s) + s.suffix], post };
  if (s.tol === 'dev') return { pre, main: prefix + num(v, s) + s.suffix, stack: [dev(s.up, s), dev(s.lo, s)], post };
  if (s.tol === 'sym') return { main: pre + prefix + num(v, s) + '±' + num(Math.abs(s.up), s) + s.suffix + post };
  return { main: pre + prefix + num(v, s) + s.suffix + post };
}
const labelText = L => L.stack ? `${L.pre || ''}${L.main}${L.main ? ' ' : ''}${L.stack.join('/')}${L.post || ''}` : L.main;
const styleOf = (e, styles) => (styles && (styles[e.st] || styles.Standard)) || (e.t === 'odim' ? STANDARD : null);
const tw = (str, h) => Math.max(1, String(str).length) * 0.6 * h;  // text width as Planform 2D measures it
// text primitives for a label at tp (the baseline), along the angle ang, centred on tp or starting/ending there
function labelPrims(L, tp, ang, h, align) {
  if (!L.stack) return [{ t: 'text', p: P(tp.x, tp.y), s: L.main, h, rot: ang, align }];
  const hs = 0.7 * h, gap = 0.25 * h, u = dir(ang), up = dir(ang + Math.PI / 2), head = (L.pre || '') + L.main, post = L.post || '';
  const wm = head ? tw(head, h) : 0, ws = Math.max(tw(L.stack[0], hs), tw(L.stack[1], hs)), wp = post ? tw(post, h) : 0;
  const total = wm + (wm ? gap : 0) + ws + (wp ? gap + wp : 0);
  const x0 = align === 'center' ? -total / 2 : align === 'right' ? -total : 0, at = (x, y) => add(add(tp, u, x), up, y), out = [];
  if (head) out.push({ t: 'text', p: at(x0, 0), s: head, h, rot: ang, align: 'left' });
  const xs = x0 + wm + (wm ? gap : 0);
  out.push({ t: 'text', p: at(xs, 0.6 * h), s: L.stack[0], h: hs, rot: ang, align: 'left' }, { t: 'text', p: at(xs, -0.15 * h), s: L.stack[1], h: hs, rot: ang, align: 'left' });
  if (post) out.push({ t: 'text', p: at(xs + ws + gap, 0), s: post, h, rot: ang, align: 'left' });
  return out;
}
// an arrowhead with its tip at tip, its body along (ux, uy)
function arrowPrims(tip, ux, uy, s) {
  const as = s.as, w = as / 3.2, b = P(tip.x + ux * as, tip.y + uy * as), n = P(-uy * w, ux * w);
  switch (s.arrow) {
    case 'open': return [{ t: 'line', a: P(tip.x, tip.y), b: add(b, n) }, { t: 'line', a: P(tip.x, tip.y), b: add(b, n, -1) }];
    case 'dot': return [{ t: 'circle', c: P(tip.x, tip.y), r: as / 4, fill: true }];
    case 'tick': { const d = P((ux - uy) * Math.SQRT1_2 * as / 2, (uy + ux) * Math.SQRT1_2 * as / 2); return [{ t: 'line', a: P(tip.x - d.x, tip.y - d.y), b: P(tip.x + d.x, tip.y + d.y) }]; }
    case 'none': return [];
  }
  return [{ t: 'poly', pts: [P(tip.x, tip.y), add(b, n), add(b, n, -1)], closed: true, fill: true }];
}
// an ordinate dimension: { t: 'odim', o: origin, p: feature point, q: end of the leader }. A leader that runs
// mostly up or down gives the X ordinate (p.x - o.x), one that runs sideways the Y ordinate.
function odimAxis(e) { return Math.abs(e.q.y - e.p.y) >= Math.abs(e.q.x - e.p.x) ? 'x' : 'y'; }
function odimValue(e) { const ax = odimAxis(e); return (ax === 'x' ? e.p.x - e.o.x : e.p.y - e.o.y) * (e.k || 1); }
// the plain primitives a dimension draws with style s: lines, filled arrowheads (closed polys with fill), dots
// (circles with fill) and texts. Without a style a dimension draws as Planform 2D always has (STANDARD).
function dimPrims(e, s = STANDARD) {
  const h = s.h, out = [];
  if (e.t === 'dim') {
    const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, L = Math.hypot(dx, dy) || 1e-9, u = P(dx / L, dy / L), n = P(-u.y, u.x), sg = e.d >= 0 ? 1 : -1;
    const off = (p, k) => add(p, n, k), p1 = off(e.a, e.d), p2 = off(e.b, e.d);
    let ang = Math.atan2(u.y, u.x); if (ang > Math.PI / 2 + 1e-6) ang -= Math.PI; else if (ang <= -Math.PI / 2 + 1e-6) ang += Math.PI;
    const up = dir(ang + Math.PI / 2), m = P((p1.x + p2.x) / 2, (p1.y + p2.y) / 2), tp = add(m, up, 0.9 * h / 3.5);
    out.push({ t: 'line', a: off(e.a, sg * 1.5), b: off(p1, sg * 2) }, { t: 'line', a: off(e.b, sg * 1.5), b: off(p2, sg * 2) }, { t: 'line', a: p1, b: p2 });
    out.push(...arrowPrims(p1, u.x, u.y, s), ...arrowPrims(p2, -u.x, -u.y, s));
    out.push(...labelPrims(dimLabel(L * (e.k || 1), s, e), tp, ang, h, 'center'));
    return out;
  }
  if (e.t === 'rdim') {
    const d = dist(e.p, e.c), u = d > 1e-9 ? P((e.p.x - e.c.x) / d, (e.p.y - e.c.y) / d) : P(1, 0);
    const q = add(e.c, u, e.r), q2 = add(e.c, u, -e.r), st = e.dia ? q2 : e.c, end = d > e.r ? e.p : q, right = u.x >= 0;
    out.push({ t: 'line', a: P(st.x, st.y), b: P(end.x, end.y) }, ...arrowPrims(q, -u.x, -u.y, s));
    if (e.dia) out.push(...arrowPrims(q2, u.x, u.y, s));
    const tp = P(end.x + (right ? 1 : -1), end.y + 0.6 * h / 3.5);
    out.push(...labelPrims(dimLabel((e.dia ? 2 * e.r : e.r) * (e.k || 1), s, e, e.dia ? 'Ø' : 'R'), tp, 0, h, right ? 'left' : 'right'));
    return out;
  }
  if (e.t === 'odim') {
    const ax = odimAxis(e), along = ax === 'x' ? P(0, 1) : P(1, 0), D = (e.q.x - e.p.x) * along.x + (e.q.y - e.p.y) * along.y, sgn = D >= 0 ? 1 : -1;
    const across = ax === 'x' ? e.q.x - e.p.x : e.q.y - e.p.y, gap = Math.min(1, Math.abs(D) / 4);
    const pt = (a, c) => ax === 'x' ? P(e.p.x + c, e.p.y + a) : P(e.p.x + a, e.p.y + c);
    const pts = [pt(sgn * gap, 0)];
    if (Math.abs(across) > 1e-9) pts.push(pt(D * 0.4, 0), pt(D * 0.6, across));
    pts.push(P(e.q.x, e.q.y));
    out.push(pts.length === 2 ? { t: 'line', a: pts[0], b: pts[1] } : { t: 'poly', pts, closed: false });
    const ang = ax === 'x' ? Math.PI / 2 : 0, upv = dir(ang + Math.PI / 2), tip = add(e.q, ax === 'x' ? P(0, sgn) : P(sgn, 0), 1);
    out.push(...labelPrims(dimLabel(odimValue(e), s, e), add(tip, upv, -h / 2), ang, h, sgn > 0 ? 'left' : 'right'));
    return out;
  }
  if (e.t === 'leader') {
    const [a, b] = e.pts, right = b.x >= a.x, land = P(b.x + (right ? 3 : -3), b.y), L = dist(a, b) || 1;
    out.push({ t: 'poly', pts: [P(a.x, a.y), P(b.x, b.y), land], closed: false }, ...arrowPrims(a, (b.x - a.x) / L, (b.y - a.y) / L, STANDARD));
    out.push({ t: 'text', p: P(land.x + (right ? 1 : -1), land.y - e.h * 0.35), s: String(e.s), h: e.h, rot: 0, align: right ? 'left' : 'right' });
    return out;
  }
  return out;
}
// the plain primitives of anything Planform Draft draws itself (inserts, ordinates, styled dimensions), or null
function prims(e, ctx = {}) {
  if (e.t === 'insert') { const out = []; for (const c of insertEnts(e, ctx.blocks || {})) { const p = prims(c, ctx); if (p) out.push(...p.map(x => Object.assign(x, { layer: c.layer }))); else out.push(c); } return out; }
  if (e.t === 'odim') return dimPrims(e, styleOf(e, ctx.dimstyles) || STANDARD);
  if ((e.t === 'dim' || e.t === 'rdim') && styleOf(e, ctx.dimstyles)) return dimPrims(e, styleOf(e, ctx.dimstyles));
  return null;
}

/* =============================================================== DXF reading */
// pairs of a DXF file split into its sections; entities converted to Planform 2D entities with layerName.
// Returns { ents, blocks: { name: { base, ents } }, dimstyles: { name: style }, layers: [{ name, aci, lt }], skipped }
function parseDXF(txt) {
  const L = String(txt).split(/\r?\n/), pairs = [];
  for (let i = 0; i + 1 < L.length; i += 2) pairs.push([parseInt(L[i].trim(), 10), L[i + 1].trim()]);
  const unTxt = s => String(s).replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±').replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  // records: { type, g: [[code, value]] } per section
  let section = null; const recs = { ENTITIES: [], BLOCKS: [], TABLES: [] }; let cur = null;
  for (const [c, v] of pairs) {
    if (c === 0) {
      if (cur) (recs[section] || []).push(cur); cur = null;
      if (v === 'SECTION') { section = 'pending'; continue; }
      if (v === 'ENDSEC') { section = null; continue; }
      if (section && section !== 'pending') cur = { type: v, g: [] };
      continue;
    }
    if (section === 'pending' && c === 2) { section = v; continue; }
    if (cur) cur.g.push([c, v]);
  }
  if (cur && section) (recs[section] || []).push(cur);
  const get = (e, c, d = 0) => { const x = e.g.find(p => p[0] === c); return x ? (isNaN(+x[1]) || x[1] === '' ? x[1] : +x[1]) : d; };
  const str = (e, c, d = '') => { const x = e.g.find(p => p[0] === c); return x ? String(x[1]) : d; }; // texts and names as written: "+0.2" stays "+0.2"
  const all = (e, c) => e.g.filter(p => p[0] === c).map(p => +p[1]);
  let skipped = 0;
  // one list of records into entities (POLYLINE runs through VERTEX to SEQEND)
  function convert(list) {
    const out = []; let poly = null;
    for (const e of list) {
      const ly = str(e, 8, '0');
      switch (e.type) {
        case 'LINE': out.push({ t: 'line', a: P(get(e, 10), get(e, 20)), b: P(get(e, 11), get(e, 21)), layerName: ly }); break;
        case 'CIRCLE': out.push({ t: 'circle', c: P(get(e, 10), get(e, 20)), r: get(e, 40), layerName: ly }); break;
        case 'ARC': out.push({ t: 'arc', c: P(get(e, 10), get(e, 20)), r: get(e, 40), a0: normA(get(e, 50) * D2R), a1: normA(get(e, 51) * D2R), layerName: ly }); break;
        case 'ELLIPSE': {
          const c = P(get(e, 10), get(e, 20)), mx = get(e, 11), my = get(e, 21), rx = Math.hypot(mx, my), ratio = get(e, 40, 1), t0 = get(e, 41, 0), t1 = get(e, 42, TAU);
          const el = { t: 'ellipse', c, rx, ry: rx * ratio, rot: Math.atan2(my, mx), layerName: ly };
          if (normA(t1 - t0) > 1e-6 && Math.abs(t1 - t0 - TAU) > 1e-6) { el.a0 = normA(t0); el.a1 = normA(t1); }
          out.push(el); break;
        }
        case 'LWPOLYLINE': {
          const pts = [], bulge = []; let cur2 = null;
          for (const [c, v] of e.g) { if (c === 10) { cur2 = { x: +v, y: 0 }; pts.push(cur2); bulge.push(0); } else if (c === 20 && cur2) cur2.y = +v; else if (c === 42 && pts.length) bulge[pts.length - 1] = +v; }
          const closed = !!(get(e, 70) & 1), n = { t: 'poly', pts: pts.map(p => P(p.x, p.y)), closed, layerName: ly }, wd = get(e, 43, 0);
          // a donut (two half circles with a width) is a filled dot
          if (closed && wd > 0 && pts.length === 2 && Math.abs(Math.abs(bulge[0]) - 1) < 1e-6 && Math.abs(Math.abs(bulge[1]) - 1) < 1e-6) { out.push({ t: 'circle', c: P((pts[0].x + pts[1].x) / 2, (pts[0].y + pts[1].y) / 2), r: dist(pts[0], pts[1]) / 2 + wd / 2, fill: true, layerName: ly }); break; }
          const b = closed ? bulge : bulge.slice(0, -1); if (b.some(x => Math.abs(x) > 1e-12)) n.bulge = b;
          if (pts.length >= 2) out.push(n); else skipped++;
          break;
        }
        case 'POLYLINE': poly = { t: 'poly', pts: [], bulge: [], closed: !!(get(e, 70) & 1), layerName: ly }; break;
        case 'VERTEX': if (poly) { poly.pts.push(P(get(e, 10), get(e, 20))); poly.bulge.push(get(e, 42, 0)); } break;
        case 'SEQEND': if (poly && poly.pts.length > 1) { const b = poly.closed ? poly.bulge : poly.bulge.slice(0, -1); if (b.some(x => Math.abs(x) > 1e-12)) poly.bulge = b; else delete poly.bulge; out.push(poly); } poly = null; break;
        case 'SPLINE': { const xs = all(e, 10), ys = all(e, 20), kn = all(e, 40), deg = get(e, 71, 3); if (xs.length >= 2) out.push({ t: 'spline', ctrl: xs.map((x, i) => P(x, ys[i])), deg, knots: kn.length === xs.length + deg + 1 ? kn : undefined, layerName: ly }); else skipped++; break; }
        case 'TEXT': case 'MTEXT': {
          const s = unTxt(e.g.filter(p => p[0] === 3).map(p => p[1]).join('') + str(e, 1, '')).replace(/\\P/g, ' ').replace(/\\[A-Za-z][^;]*;/g, '').replace(/[{}]/g, '');
          const al = get(e, 72, 0), at = al && e.type === 'TEXT' ? P(get(e, 11), get(e, 21)) : P(get(e, 10), get(e, 20));
          if (s) { const t = { t: 'text', p: at, s, h: get(e, 40, 2.5) || 2.5, rot: get(e, 50) * D2R, layerName: ly }; if (e.type === 'TEXT' && (al === 1 || al === 4)) t.align = 'center'; else if (e.type === 'TEXT' && al === 2) t.align = 'right'; out.push(t); }
          break;
        }
        case 'SOLID': case 'TRACE': {
          const q = [P(get(e, 10), get(e, 20)), P(get(e, 11), get(e, 21)), P(get(e, 13), get(e, 23)), P(get(e, 12), get(e, 22))];
          const pts = dist(q[2], q[3]) < 1e-9 ? q.slice(0, 3) : q; out.push({ t: 'poly', pts, closed: true, fill: true, layerName: ly }); break;
        }
        case 'INSERT': { const sx = get(e, 41, 1), sy = get(e, 42, 1), ins = { t: 'insert', name: str(e, 2, ''), p: P(get(e, 10), get(e, 20)), k: Math.abs(sy) || 1, rot: normA(get(e, 50) * D2R), layerName: ly }; if (sx * sy < 0) { ins.mx = true; if (sx < 0) ins.rot = normA(ins.rot + Math.PI); } out.push(ins); break; }
        case 'DIMENSION': { const nm = str(e, 2, ''); if (nm) out.push({ t: 'insert', name: nm, p: P(0, 0), k: 1, rot: 0, layerName: ly }); else skipped++; break; }
        case 'VIEWPORT': case 'ATTDEF': case 'ATTRIB': case 'SEQEND_': break;
        default: skipped++;
      }
    }
    return out;
  }
  const ents = convert(recs.ENTITIES);
  // blocks: BLOCK ... ENDBLK; model and paper space are not blocks of the drawing
  const blocks = {}; let open = null;
  for (const r of recs.BLOCKS) {
    if (r.type === 'BLOCK') { open = { name: str(r, 2, ''), base: P(get(r, 10), get(r, 20)), list: [] }; continue; }
    if (r.type === 'ENDBLK') { if (open && open.name && !/^\*(model|paper)_space/i.test(open.name)) blocks[open.name] = { base: open.base, ents: convert(open.list) }; open = null; continue; }
    if (open) open.list.push(r);
  }
  // tables: layers and named dimension styles
  const layers = [], dimstyles = {};
  for (const r of recs.TABLES) {
    if (r.type === 'LAYER') layers.push({ name: str(r, 2, '0'), aci: get(r, 62, 7), lt: str(r, 6, 'Continuous') });
    if (r.type === 'DIMSTYLE') {
      const nm = str(r, 2, ''); if (!nm || nm === 'Standard') continue;
      const post = str(r, 3, ''), tolOn = get(r, 71, 0), lim = get(r, 72, 0), tp = get(r, 47, 0), tm = get(r, 48, 0), tsz = get(r, 142, 0);
      const xa = /^arrow (open|dot)$/.exec(str(r, 1000, '')); // Planform XDATA for arrowheads DXF has no code for
      dimstyles[nm] = Object.assign({}, STANDARD, { name: nm, h: get(r, 140, 3.5) || 3.5, as: (tsz > 0 ? tsz : get(r, 41, 3)) || 3, arrow: tsz > 0 ? 'tick' : xa ? xa[1] : 'closed', dec: get(r, 271, 2),
        zeros: !(get(r, 78, 8) & 8), suffix: post.includes('<>') ? post.split('<>')[1] : '', tol: lim ? 'limits' : tolOn ? (Math.abs(tp - tm) < 1e-12 ? 'sym' : 'dev') : 'none', up: tp, lo: -tm });
    }
  }
  return { ents, blocks, dimstyles, layers, skipped };
}

return { TAU, STANDARD, ARROWS,
  isEllArc, ellPoint, ellPts, ellParam, ellBBox, ellArea, ellPerimeter, ellipseFrom, ellDist, ellSpan,
  hasBulge, bulgeArc, polySegs, segArc, polyTess, bulgeOf, polyArea, bbox, offsetPoly, offsetPolyAt,
  slot, slotCentres, arcSlotAngles, polygon, polygonSide,
  mapEnt, fMove, fRot, fMirror, refPoint, rectArray, polarArray, stretch, join, explode, hatchLines,
  blockDef, insertMap, insertEnts, usesBlock, blockName,
  parseStyle, styleText, num, dimLabel, labelText, styleOf, dimPrims, odimAxis, odimValue, arrowPrims, prims, parseDXF };
});
