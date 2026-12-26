// Planform Fillet: variable-radius, face and full-round fillets for Part Design (planform-body.js).
//   vfillet     a radius that changes along an edge or a chain of edges: a start and an end radius, plus radii at
//               points along the chain ("t:r", t the fraction of the chain's length), blended linearly or smoothly;
//               a setback where three of its edges meet at a corner
//   facefillet  a rolling ball between two sets of faces that need not share an edge: a radius, a hold line (an
//               edge of the first set the round must reach) or a chord width (the distance between its two
//               tangent lines)
//   fullround   side face, centre face, side face: the centre face is replaced by a round tangent to all three
// The mesh preview is built here as a tool (triangles) that planform-body.js cuts from or adds to the solid, and the
// exact plan step for kernel.py is written beside it:
//   vfillet: { op: 'vfillet', edges: [{ key, name, spans: [{ a, b, ra, rb, p }], splits: [[x, y, z]] }] }: kernel.py
//            splits the edges at the inner points (fragment) and rounds every span with occ.fillet's start and end
//            radius. A smooth law is sampled into short linear spans, as OpenCASCADE blends each curve linearly.
//   facefillet / fullround: ordinary add and cut steps with an extrude (plane and plane), revolve (plane and a
//            cylinder square to it) or loft through the ball's sections (any other pair) tool.
// Faces are planes and cylinders (what the mesh rebuild knows exactly). No dependencies: Planform 3D loads it as
// window.PlanformFillet, node with require().
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformFillet = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const TAU = Math.PI * 2;
const vadd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vmul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vcross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const vlen = a => Math.hypot(a[0], a[1], a[2]);
const vnorm = a => { const L = vlen(a); return L > 1e-300 ? vmul(a, 1 / L) : [0, 0, 0]; };
const vlerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const fmt = x => String(Math.round(x * 1000) / 1000);

/* =================== radius laws =================== */
// "0.5:4, 0.8:5" (or [{ t, r }] / [[t, r]]): radii at fractions t of the chain, strictly between its ends
function parseStations(s) {
  if (s == null || s === '') return [];
  const L = Array.isArray(s) ? s.map(x => Array.isArray(x) ? { t: +x[0], r: +x[1] } : { t: +x.t, r: +x.r })
    : String(s).split(/[,;]/).map(x => x.trim()).filter(Boolean).map(x => {
      const m = /^([-+]?[\d.]+(?:e-?\d+)?)\s*[:@=]\s*([-+]?[\d.]+(?:e-?\d+)?)$/i.exec(x);
      if (!m) throw new Error(`Can't read the radius point “${x}”: write t:r, for example 0.5:4`);
      return { t: +m[1], r: +m[2] };
    });
  for (const p of L) {
    if (!(p.t > 0 && p.t < 1)) throw new Error(`A radius point must lie between the ends (0 < t < 1), not at t = ${p.t}`);
    if (!(p.r > 0)) throw new Error(`The radius at t = ${p.t} must be more than 0`);
  }
  return L.sort((a, b) => a.t - b.t);
}
function lawOf(f) {
  const r0 = +f.r0, r1 = f.r1 == null || f.r1 === '' ? r0 : +f.r1;
  if (!(r0 > 0)) throw new Error('The start radius must be more than 0');
  if (!(r1 > 0)) throw new Error('The end radius must be more than 0');
  return { knots: [{ t: 0, r: r0 }, ...parseStations(f.stations), { t: 1, r: r1 }], smooth: !!f.smooth };
}
// the radius a fraction t along: straight lines between the knots, or a smoothstep (flat at every knot)
function radiusAt(law, t) {
  const K = law.knots; t = clamp(t, 0, 1);
  let i = 0; while (i < K.length - 2 && t > K[i + 1].t) i++;
  const a = K[i], b = K[i + 1], u = b.t > a.t ? clamp((t - a.t) / (b.t - a.t), 0, 1) : 0;
  return a.r + (b.r - a.r) * (law.smooth ? u * u * (3 - 2 * u) : u);
}
// knots where the radius law bends, between t0 and t1, with the smooth law sampled `per` times a span so that
// straight pieces (what OpenCASCADE blends on one curve) follow it
function knotsBetween(law, t0, t1, per = 6) {
  const ts = new Set([t0, t1]);
  const K = law.knots;
  for (let i = 0; i + 1 < K.length; i++) {
    if (K[i].t > t0 && K[i].t < t1) ts.add(K[i].t);
    if (law.smooth && K[i].r !== K[i + 1].r) for (let j = 1; j < per; j++) { const t = K[i].t + (K[i + 1].t - K[i].t) * j / per; if (t > t0 && t < t1) ts.add(t); }
  }
  return [...ts].sort((a, b) => a - b).map(t => ({ t, r: radiusAt(law, t) }));
}

/* =================== chains of edges =================== */
const polyLen = P => { let L = 0; for (let i = 1; i < P.length; i++) L += vlen(vsub(P[i], P[i - 1])); return L; };
function pointAt(P, s) { // the point at arc length s along polyline P
  let acc = 0;
  for (let i = 1; i < P.length; i++) { const d = vlen(vsub(P[i], P[i - 1])); if (acc + d >= s - 1e-12) return vlerp(P[i - 1], P[i], d ? clamp((s - acc) / d, 0, 1) : 0); acc += d; }
  return P[P.length - 1].slice();
}
// the picked edges ({ key, pts }) end to end as one open chain: [{ e, pts (oriented), s0, s1 }] and its length, or
// null when they don't join into one (a corner where three meet, or two separate edges)
function chainOrder(edges, tol) {
  const ends = e => [e.pts[0], e.pts[e.pts.length - 1]], near = (p, q) => vlen(vsub(p, q)) <= tol;
  if (edges.some(e => e.closed)) return edges.length === 1 ? { links: [{ e: edges[0], pts: edges[0].pts, s0: 0, s1: polyLen(edges[0].pts) }], L: polyLen(edges[0].pts), closed: true } : null;
  const deg = p => edges.reduce((n, e) => n + ends(e).filter(q => near(p, q)).length, 0);
  for (const e of edges) for (const p of ends(e)) if (deg(p) > 2) return null;
  let at = edges.findIndex(e => deg(ends(e)[0]) === 1), flip = false;
  if (at < 0) { at = edges.findIndex(e => deg(ends(e)[1]) === 1); flip = true; }
  if (at < 0) at = 0, flip = false; // a closed loop of edges: start anywhere
  const left = new Set(edges.map((_, i) => i)), links = []; let s = 0, cur = at, rev = flip;
  for (;;) {
    left.delete(cur);
    const pts = rev ? edges[cur].pts.slice().reverse() : edges[cur].pts, L = polyLen(pts);
    links.push({ e: edges[cur], pts, s0: s, s1: s + L }); s += L;
    const end = pts[pts.length - 1]; let nx = -1, nrev = false;
    for (const j of left) { const [a, b] = ends(edges[j]); if (near(a, end)) { nx = j; break; } if (near(b, end)) { nx = j; nrev = true; break; } }
    if (nx < 0) break; cur = nx; rev = nrev;
  }
  return left.size ? null : { links, L: s, closed: links.length > 1 && near(links[0].pts[0], links[links.length - 1].pts[links[links.length - 1].pts.length - 1]) };
}
// vertices where three or more of the edges end: the corners that take a setback
function cornersOf(edges, tol) {
  const out = [];
  for (const e of edges) for (const [p, atStart] of [[e.pts[0], true], [e.pts[e.pts.length - 1], false]]) {
    let c = out.find(c => vlen(vsub(c.p, p)) <= tol); if (!c) out.push(c = { p, ends: [] });
    if (!c.ends.some(x => x.e === e && x.atStart === atStart)) c.ends.push({ e, atStart });
  }
  return out.filter(c => c.ends.length >= 3);
}
// an edge's radius knots, t along its own points (0 at pts[0]); setbacks swell the radius over the last `sb` mm
// before a corner, to sb·tan(θ/2) at the corner itself, so the corner blend spans the setback on every face
function edgeKnots(edge, law, chain, link, corners, sb, theta, label) {
  const L = polyLen(edge.pts);
  let K;
  if (link) { // part of a chain: the chain's law between this edge's two ends, mapped onto the edge
    const fwd = link.pts[0] === edge.pts[0] || vlen(vsub(link.pts[0], edge.pts[0])) < 1e-12;
    K = knotsBetween(law, link.s0 / chain.L, link.s1 / chain.L).map(k => ({ t: (k.t * chain.L - link.s0) / L, r: k.r }));
    if (!fwd) K = K.map(k => ({ t: 1 - k.t, r: k.r })).reverse();
  } else K = knotsBetween(law, 0, 1);
  if (sb > 0) for (const c of corners) for (const x of c.ends) {
    if (x.e !== edge) continue;
    if (2 * sb >= L) throw new Error(`${label}: the setback (${fmt(sb)} mm) needs at most half the edge, which is ${fmt(L)} mm long`);
    const f = sb / L, tIn = x.atStart ? f : 1 - f, rIn = rAtT(K, tIn), rv = sb * Math.tan(theta / 2);
    const k = rIn / Math.tan(theta / 2);
    if (sb <= k + 1e-9) throw new Error(`${label}: the setback (${fmt(sb)} mm) must be more than the round's width on its faces (${fmt(k)} mm)`);
    K = K.filter(q => x.atStart ? q.t > tIn + 1e-12 : q.t < tIn - 1e-12);
    if (x.atStart) K.unshift({ t: 0, r: rv }, { t: tIn, r: rIn }); else K.push({ t: tIn, r: rIn }, { t: 1, r: rv });
  }
  return K;
}
const rAtT = (K, t) => { let i = 0; while (i < K.length - 2 && t > K[i + 1].t) i++; const a = K[i], b = K[i + 1]; return b.t > a.t ? a.r + (b.r - a.r) * clamp((t - a.t) / (b.t - a.t), 0, 1) : a.r; };

/* =================== sections and meshes =================== */
// The corner section of a rolling ball of radius r centred at c, touching surface A at c + r·ua and B at c + r·ub
// (ua, ub unit). The region between the two tangent lines' meeting point K and the ball's arc, widened by w past
// the surfaces (into air on a convex edge, into material on a concave one) so the boolean meets no coincident
// faces: [arc from A to B (nArc pieces)], B + ub·w, K + (ua + ub)·w, A + ua·w. Also the pieces for kernel.py.
function ballSection(c, ua, ub, r, nArc, w) {
  const cphi = clamp(vdot(ua, ub), -1, 1), phi = Math.acos(cphi);
  if (phi > Math.PI - 1e-3) throw new Error('the faces are tangent to each other there');
  if (phi < 1e-3) throw new Error('the faces are flat to each other there');
  const pa = vadd(c, vmul(ua, r)), pb = vadd(c, vmul(ub, r)), K = vadd(c, vmul(vadd(ua, ub), r / (1 + cphi)));
  const k = r * Math.tan(phi / 2), sp = Math.sin(phi), arc = [];
  for (let i = 0; i <= nArc; i++) { const u = i / nArc, d = vadd(vmul(ua, Math.sin((1 - u) * phi) / sp), vmul(ub, Math.sin(u * phi) / sp)); arc.push(vadd(c, vmul(d, r))); }
  const pa2 = vadd(pa, vmul(ua, w)), pb2 = vadd(pb, vmul(ub, w)), K2 = vadd(K, vmul(vadd(ua, ub), w));
  const mid = arc[Math.floor(nArc / 2)], amid = vadd(c, vmul(vnorm(vadd(ua, ub)), r));
  return {
    ring: arc.concat([pb2, K2, pa2]), pa, pb, K, k, phi, c,
    curves: [{ t: 'arc', a: pa, c, b: amid }, { t: 'arc', a: amid, c, b: pb }, { t: 'line', a: pb, b: pb2 }, { t: 'line', a: pb2, b: K2 }, { t: 'line', a: K2, b: pa2 }, { t: 'line', a: pa2, b: pa }],
    mid,
  };
}
const arcCount = (phi, seg) => Math.max(2, Math.ceil(phi / (TAU / seg)));

// Newell normal of a closed ring of 3D points
function ringNormal(P) { const n = [0, 0, 0]; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1]); } return vnorm(n); }
// ear-clipping of a simple planar ring: triangles as index triples, wound like the ring
function earClip(P) {
  const n = ringNormal(P), ax = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], u = vnorm(vcross(ax, n)), v = vcross(n, u);
  const Q = P.map(p => [vdot(p, u), vdot(p, v)]), idx = Q.map((_, i) => i), out = [];
  const cr = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const inTri = (p, a, b, c) => cr(a, b, p) > 1e-12 && cr(b, c, p) > 1e-12 && cr(c, a, p) > 1e-12;
  let guard = 0;
  while (idx.length > 3 && guard++ < 10000) {
    let cut = false;
    for (let k = 0; k < idx.length; k++) {
      const i0 = idx[(k + idx.length - 1) % idx.length], i1 = idx[k], i2 = idx[(k + 1) % idx.length], a = Q[i0], b = Q[i1], c = Q[i2];
      const z = cr(a, b, c);
      if (Math.abs(z) < 1e-14) { idx.splice(k, 1); cut = true; break; } // a straight run: drop the middle point
      if (z < 0) continue;
      if (idx.some(j => j !== i0 && j !== i1 && j !== i2 && inTri(Q[j], a, b, c))) continue;
      out.push([i0, i1, i2]); idx.splice(k, 1); cut = true; break;
    }
    if (!cut) break;
  }
  if (idx.length === 3) out.push(idx.slice());
  return out;
}
const signedVol = T => T.reduce((s, P) => { for (let i = 1; i < P.length - 1; i++) s += vdot(P[0], vcross(P[i], P[i + 1])); return s; }, 0) / 6;
// a closed solid through rings of points (same count each): quads or triangles between neighbouring rings, flat caps at the
// first and last ring (none when `loop`, where the last ring joins the first). Wound outward.
function loftTris(rings, loop) {
  const T = [], m = rings[0].length, nr = rings.length;
  for (let i = 0; i < (loop ? nr : nr - 1); i++) {
    const A = rings[i], B = rings[(i + 1) % nr];
    for (let j = 0; j < m; j++) {
      const a = A[j], b = A[(j + 1) % m], c = B[(j + 1) % m], d = B[j], n = vcross(vsub(b, a), vsub(c, a)), L = vlen(n);
      // a flat quad stays whole (straight and revolved lofts): half the polygons for the booleans
      if (L > 1e-18 && Math.abs(vdot(vsub(d, a), n)) / L < 1e-9 * (1 + vlen(vsub(c, a)))) T.push([a, b, c, d]); else T.push([a, b, c], [a, c, d]);
    }
  }
  if (!loop) {
    const first = rings[0], last = rings[nr - 1];
    for (const [i, j, k] of earClip(first)) T.push([first[k], first[j], first[i]]);
    for (const [i, j, k] of earClip(last)) T.push([last[i], last[j], last[k]]);
  }
  if (signedVol(T) < 0) for (const t of T) t.reverse();
  return T.filter(P => { const n = [0, 0, 0]; for (let i = 1; i < P.length - 1; i++) { const c = vcross(vsub(P[i], P[0]), vsub(P[i + 1], P[0])); n[0] += c[0]; n[1] += c[1]; n[2] += c[2]; } return vlen(n) > 1e-18; });
}
// the radius of the circle through three points (used by the tests to read a section's radius back)
function circumradius(a, b, c) {
  const A = vlen(vsub(b, c)), B = vlen(vsub(a, c)), C = vlen(vsub(a, b)), s2 = vlen(vcross(vsub(b, a), vsub(c, a)));
  return s2 > 1e-300 ? A * B * C / (2 * s2) : Infinity;
}

/* =================== variable fillet on a straight edge between two flat faces =================== */
// The section frame of edge a→b: d1, d2 lead from the edge into faces A and B, n1, n2 are their outward normals.
// Returns { rings, convex, theta } (rings at every knot, plus the smooth law's samples), the tool to cut (convex)
// or add (concave).
function edgeFrame(a, b, n1, n2, cA, cB) {
  const e = vnorm(vsub(b, a));
  let d1 = vnorm(vcross(e, n1)); if (vdot(vsub(cA, a), d1) < 0) d1 = vmul(d1, -1);
  let d2 = vnorm(vcross(e, n2)); if (vdot(vsub(cB, a), d2) < 0) d2 = vmul(d2, -1);
  const theta = Math.acos(clamp(vdot(d1, d2), -1, 1));
  if (theta < 1e-3 || theta > Math.PI - 1e-3) throw new Error('the faces at this edge are flat to each other');
  const convex = vdot(d1, n2) < 0;
  return { e, d1, d2, n1, n2, theta, convex };
}
function variableEdgeTool(o) {
  const { a, b, knots, smooth, seg } = o, Fr = edgeFrame(a, b, o.n1, o.n2, o.cA, o.cB), L = vlen(vsub(b, a));
  const { e, d1, d2, theta, convex } = Fr;
  // the ball's unit radii to its contact points: from the centre (on the bisector) square to each face
  const ua = vmul(o.n1, convex ? 1 : -1), ub = vmul(o.n2, convex ? 1 : -1), bis = vnorm(vadd(d1, d2));
  const ts = new Set(knots.map(k => k.t));
  if (smooth) for (let i = 0; i + 1 < knots.length; i++) for (let j = 1; j < 8; j++) ts.add(knots[i].t + (knots[i + 1].t - knots[i].t) * j / 8);
  const T = [...ts].sort((x, y) => x - y), nArc = arcCount(Math.PI - theta, seg), rmax = Math.max(...knots.map(k => k.r));
  const pad = L * 1e-4 + rmax * 1e-3;
  const rings = T.map((t, i) => {
    const r = smooth ? smoothAt(knots, t) : rAtT(knots, t), z = t * L + (i === 0 ? -pad : i === T.length - 1 ? pad : 0);
    const c = vadd(vadd(a, vmul(e, z)), vmul(bis, r / Math.sin(theta / 2)));
    const sec = ballSection(c, ua, ub, r, nArc, Math.max(r / Math.tan(theta / 2), r) * 0.05);
    return sec.ring;
  });
  return { rings, convex, theta, T, k: t => rAtT(knots, t) / Math.tan(theta / 2) };
}
const smoothAt = (K, t) => { let i = 0; while (i < K.length - 2 && t > K[i + 1].t) i++; const a = K[i], b = K[i + 1], u = b.t > a.t ? clamp((t - a.t) / (b.t - a.t), 0, 1) : 0; return a.r + (b.r - a.r) * u * u * (3 - 2 * u); };
// how far face `polys` reaches from the edge line (through a, along e) in direction d
function reach(polys, a, d) { let m = 0; for (const p of polys) for (const v of p.vs) m = Math.max(m, vdot(vsub(v, a), d)); return m; }

/* =================== surfaces: planes and cylinders =================== */
// signed distance along the outward normal, its gradient (the outward normal) and the nearest point
function sd(S, x) {
  if (S.kind === 'plane') return vdot(S.n, x) - S.w;
  const q = vsub(x, S.o), rad = vsub(q, vmul(S.d, vdot(q, S.d)));
  return S.s * (vlen(rad) - S.r);
}
function grad(S, x) {
  if (S.kind === 'plane') return S.n;
  const q = vsub(x, S.o); return vmul(vnorm(vsub(q, vmul(S.d, vdot(q, S.d)))), S.s);
}
const proj = (S, x) => vsub(x, vmul(grad(S, x), sd(S, x)));
// a face as a surface: its plane, or the cylinder planform-body.js recorded for it (meta) with the side its
// material is on (s = +1 a boss, the normal points away from the axis; -1 a hole)
function surfaceOf(name, info, meta, label) {
  if (info && info.flat) return { kind: 'plane', n: info.plane.n, w: info.plane.w, name };
  const m = meta && meta[name];
  if (m && m.kind === 'cyl' && info) {
    const d = vnorm(m.d), p = info.polys[0], c = vmul(p.vs.reduce((s, v) => vadd(s, v), [0, 0, 0]), 1 / p.vs.length), q = vsub(c, m.o);
    const rad = vsub(q, vmul(d, vdot(q, d)));
    return { kind: 'cyl', o: m.o, d, r: m.r, s: vdot(p.pl.n, rad) >= 0 ? 1 : -1, name };
  }
  throw new Error(`${label(name)} is neither flat nor a cylinder: face fillets roll between planes and cylinders`);
}
// distance from p to a set of planar polygons
function distToPolys(polys, p) {
  let best = Infinity;
  for (const q of polys) for (let i = 1; i < q.vs.length - 1; i++) best = Math.min(best, distTri(p, q.vs[0], q.vs[i], q.vs[i + 1]));
  return best;
}
function distTri(p, a, b, c) { // Ericson, closest point on a triangle
  const ab = vsub(b, a), ac = vsub(c, a), ap = vsub(p, a), d1 = vdot(ab, ap), d2 = vdot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return vlen(ap);
  const bp = vsub(p, b), d3 = vdot(ab, bp), d4 = vdot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return vlen(bp);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return vlen(vsub(p, vadd(a, vmul(ab, d1 / (d1 - d3)))));
  const cp = vsub(p, c), d5 = vdot(ab, cp), d6 = vdot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return vlen(cp);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return vlen(vsub(p, vadd(a, vmul(ac, d2 / (d2 - d6)))));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return vlen(vsub(p, vadd(b, vmul(vsub(c, b), (d4 - d3) / ((d4 - d3) + (d5 - d6))))));
  const den = 1 / (va + vb + vc); return vlen(vsub(p, vadd(a, vadd(vmul(ab, vb * den), vmul(ac, vc * den)))));
}

/* =================== the rolling ball between two surfaces =================== */
// a centre at signed distance rho from both surfaces (rho = -r inside the material: a convex corner), by Newton's
// method from x (the least move: along the two gradients)
function solveCentre(A, B, rho, x) {
  for (let it = 0; it < 60; it++) {
    const fa = sd(A, x) - rho, fb = sd(B, x) - rho;
    if (Math.abs(fa) + Math.abs(fb) < 1e-11 * (1 + Math.abs(rho))) return x;
    const ga = grad(A, x), gb = grad(B, x), g11 = vdot(ga, ga), g12 = vdot(ga, gb), g22 = vdot(gb, gb), det = g11 * g22 - g12 * g12;
    if (Math.abs(det) < 1e-14) throw new Error('the faces are parallel there: a full round fits two parallel faces');
    const l1 = (-fa * g22 + fb * g12) / det, l2 = (-fb * g11 + fa * g12) / det;
    x = vadd(x, vadd(vmul(ga, l1), vmul(gb, l2)));
  }
  return x;
}
// Follow the ball's centre (the spine) both ways from near x0 while its contact points stay on the picked faces
// (touches(pa, pb)), ending exactly at the faces' boundary (bisection). Returns { pts, closed }.
function marchSpine(A, B, rho, x0, touches, h, maxSteps = 400) {
  const c0 = solveCentre(A, B, rho, x0), cp = c => [proj(A, c), proj(B, c)], ok = c => { const [pa, pb] = cp(c); return touches(pa, pb); };
  if (!ok(c0)) throw new Error('the ball does not touch both sets of faces: check the radius, or pick faces that face each other');
  const tang = c => vnorm(vcross(grad(A, c), grad(B, c)));
  const run = dir => {
    const out = []; let c = c0, t = vmul(tang(c0), dir);
    for (let n = 0; n < maxSteps; n++) {
      let next = null;
      try { next = solveCentre(A, B, rho, vadd(c, vmul(t, h))); } catch (e) { next = null; }
      if (!next || !ok(next) || vdot(vsub(next, c), t) <= 0) {
        let lo = 0, hi = h;
        for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; let q = null; try { q = solveCentre(A, B, rho, vadd(c, vmul(t, m))); } catch (e) { q = null; } if (q && ok(q)) lo = m; else hi = m; }
        if (lo > h * 1e-6) out.push(solveCentre(A, B, rho, vadd(c, vmul(t, lo))));
        return { pts: out, closed: false };
      }
      out.push(next);
      if (out.length > 3 && vlen(vsub(next, c0)) < h * 0.75) return { pts: out.slice(0, -1), closed: true };
      let tn = tang(next); if (vdot(tn, t) < 0) tn = vmul(tn, -1); c = next; t = tn;
    }
    throw new Error('the ball\'s path does not end: pick smaller faces');
  };
  const f = run(1);
  if (f.closed) return { pts: [c0, ...f.pts], closed: true };
  const b = run(-1);
  return { pts: [...b.pts.reverse(), c0, ...f.pts], closed: false };
}
// the radius from the face fillet's options: a ball radius, a chord width w (= 2 r cos(θ/2), θ the angle between
// the faces), or a hold line at distance dh from the corner on face A (dh = r / tan(θ/2))
function radiusFor(mode, o) {
  if (mode === 'chord') { if (!(o.w > 0)) throw new Error('The chord width must be more than 0'); return o.w / (2 * Math.cos(o.theta / 2)); }
  if (mode === 'hold') { if (!(o.dh > 0)) throw new Error('The hold line must lie on the first set of faces, away from the corner'); return o.dh * Math.tan(o.theta / 2); }
  if (!(o.r > 0)) throw new Error('The radius must be more than 0');
  return o.r;
}

/* =================== full round =================== */
// The circle tangent to three lines of a section (side, centre, side), on their material side: each line i is
// n_i·x = w_i (n_i outward, 2D), and the centre lies at -ρ from all three. Solves the 3×3 system for (x, y, ρ).
function incircle(lines) {
  const M = lines.map(l => [l.n[0], l.n[1], 1]), b = lines.map(l => l.w);
  const det3 = m => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det3(M); if (Math.abs(D) < 1e-12) return null;
  const col = k => det3(M.map((row, i) => row.map((v, j) => j === k ? b[i] : v))) / D;
  return { c: [col(0), col(1)], r: col(2) };
}

/* =================== the features =================== */
// K, the rebuild's kit (planform-body.js): { R, polys, meta, seg, exact, plan, edges(), faceInfo, mkPoly,
// csgSubtract, csgUnion, solidOfTag(), apply, label }
const toPolys = (K, tris, tag) => tris.map(t => K.mkPoly(t, tag)).filter(Boolean);
const sizeOf = polys => { let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (const p of polys) for (const v of p.vs) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], v[k]); hi[k] = Math.max(hi[k], v[k]); } return polys.length ? vlen(vsub(hi, lo)) || 100 : 100; };
const centroidOf = p => vmul(p.vs.reduce((s, v) => vadd(s, v), [0, 0, 0]), 1 / p.vs.length);

// a chain of points on one straight line (the mesh splits a straight edge wherever a face beside it is cut)
const straight = P => { const a = P[0], d = vnorm(vsub(P[P.length - 1], a)), L = vlen(vsub(P[P.length - 1], a)); return !P.some(p => { const q = vsub(p, a); return vlen(vsub(q, vmul(d, vdot(q, d)))) > 1e-9 * (1 + L); }); };
function variable(f, K) {
  const R = K.R, law = lawOf(f);
  if (!f.edges || !f.edges.length) throw new Error('Pick the edges to round');
  const polys = K.polys, edges = K.edges(), byKey = new Map(edges.map(e => [e.key, e]));
  const missing = f.edges.filter(k => !byKey.has(k));
  if (missing.length) throw new Error(`${missing.length === f.edges.length ? 'Its edges are' : missing.length + ' of its edges are'} gone: ${missing.map(K.label).join('; ')}. Pick them again`);
  const picked = f.edges.map(k => byKey.get(k)), tol = sizeOf(polys) * 1e-6 * 10;
  const sb = +f.setback || 0, corners = sb > 0 ? cornersOf(picked, tol * 10) : [];
  if (sb > 0 && !corners.length) R.warn = 'The setback does nothing: no three of its edges meet at a corner';
  const chain = corners.length ? null : chainOrder(picked, tol * 10);
  const step = { fid: f.id, op: 'vfillet', edges: [] }, byTag = K.solidOfTag(), per = new Map();
  let skipped = 0; R.radii = [];
  for (const e of picked) {
    const link = chain ? chain.links.find(l => l.e === e) : null, name = K.label(e.key);
    const fa = K.faceInfo(polys, e.a), fb = K.faceInfo(polys, e.b), s0 = e.segs[0], pa = polys[s0.pa], pb = polys[s0.pb];
    const flat = fa && fb && fa.flat && fb.flat;
    const theta = flat ? edgeFrame(e.pts[0], e.pts[e.pts.length - 1], fa.plane.n, fb.plane.n, centroidOf(pa), centroidOf(pb)).theta : Math.PI / 2;
    const knots = edgeKnots(e, law, chain, link, corners, sb, theta, name);
    R.radii.push({ key: e.key, r0: knots[0].r, r1: knots[knots.length - 1].r });
    // the plan: spans between knots, split points inside the edge
    const L = polyLen(e.pts), spans = [], splits = [];
    for (let i = 0; i + 1 < knots.length; i++) {
      const A = pointAt(e.pts, knots[i].t * L), B = pointAt(e.pts, knots[i + 1].t * L);
      spans.push({ a: A, b: B, ra: knots[i].r, rb: knots[i + 1].r, p: pointAt(e.pts, (knots[i].t + knots[i + 1].t) / 2 * L) });
      if (i > 0) splits.push(A);
    }
    step.edges.push({ key: e.key, name, p: e.mid, spans, splits });
    // the mesh preview: straight edges between flat faces
    try {
      if (!flat || !straight(e.pts)) throw new Error('only straight edges between flat faces show a variable round on the mesh: turn on EXACT for this edge');
      const a = e.pts[0], b = e.pts[e.pts.length - 1], tool = variableEdgeTool({ a, b, n1: fa.plane.n, n2: fb.plane.n, cA: centroidOf(pa), cB: centroidOf(pb), knots, smooth: false, seg: K.seg }); // a smooth law is already sampled into knots
      const Fr = edgeFrame(a, b, fa.plane.n, fb.plane.n, centroidOf(pa), centroidOf(pb));
      const need = Math.max(...knots.map(k => k.r)) / Math.tan(Fr.theta / 2);
      for (const [fi, d, fname] of [[fa, Fr.d1, e.a], [fb, Fr.d2, e.b]]) {
        const w = reach(fi.polys, a, d);
        if (need > w + 1e-9) throw Object.assign(new Error(`${name}: R${fmt(Math.max(...knots.map(k => k.r)))} needs ${fmt(need)} mm of ${K.label(fname)}, which is ${fmt(w)} mm wide`), { fatal: true });
      }
      const s = byTag.get(e.a); if (!per.has(s)) per.set(s, { cuts: [], adds: [] });
      per.get(s)[tool.convex ? 'cuts' : 'adds'].push(...toPolys(K, loftTris(tool.rings), `${f.id}:round:${e.key}`));
    } catch (err) { if (err.fatal) throw err; skipped++; R.warn = `Mesh preview: ${err.message}`; }
  }
  for (const [s, w] of per) { if (w.cuts.length) s.polys = K.csgSubtract(s.polys, w.cuts); if (w.adds.length) s.polys = K.csgUnion(s.polys, w.adds); }
  K.plan.push(step);
  if (skipped === picked.length && !K.exact) throw new Error(R.warn.replace('Mesh preview: ', ''));
}

function faceFillet(f, K) {
  const R = K.R, A0 = f.faces || [], B0 = f.faces2 || [];
  if (!A0.length || !B0.length) throw new Error('Pick the faces on both sides of the round');
  const polys = K.polys, meta = K.meta, size = sizeOf(polys);
  const setOf = (names, which) => {
    const infos = names.map(n => { const fi = K.faceInfo(polys, n); if (!fi) throw new Error(`${K.label(n)} is gone: pick it again`); return fi; });
    const S = surfaceOf(names[0], infos[0], meta, K.label);
    for (let i = 1; i < names.length; i++) {
      const T = surfaceOf(names[i], infos[i], meta, K.label);
      const same = S.kind === T.kind && (S.kind === 'plane' ? vdot(S.n, T.n) > 1 - 1e-7 && Math.abs(S.w - T.w) < 1e-6 * size : vlen(vcross(S.d, T.d)) < 1e-7 && Math.abs(S.r - T.r) < 1e-6 * size);
      if (!same) throw new Error(`The ${which} faces must lie on one plane or one cylinder: ${K.label(names[i])} does not`);
    }
    return { S, polys: [].concat(...infos.map(x => x.polys)) };
  };
  const A = setOf(A0, 'first'), B = setOf(B0, 'second'), cyls = [A.S, B.S].filter(s => s.kind === 'cyl');
  const sag = cyls.length ? Math.max(...cyls.map(c => c.r * (1 - Math.cos(Math.PI / K.seg)))) : 0, tol = size * 1e-6 + 2 * sag;
  // a first guess: half way between the two faces' nearest centroids, pulled onto both tangent planes
  const ca = A.polys.map(centroidOf), cb = B.polys.map(centroidOf);
  let best = [ca[0], cb[0]], bd = Infinity;
  for (const p of ca) for (const q of cb) { const d = vlen(vsub(p, q)); if (d < bd) { bd = d; best = [p, q]; } }
  const pA = proj(A.S, best[0]), pB = proj(B.S, best[1]), nA = grad(A.S, pA), nB = grad(B.S, pB);
  // the corner of the two tangent planes nearest the middle, and which way the faces lead from it
  const e0 = vnorm(vcross(nA, nB)); if (vlen(e0) < 1e-9) throw new Error('The two sets of faces are parallel: use a full round');
  const mid = vlerp(pA, pB, 0.5), corner = solveCentre({ kind: 'plane', n: nA, w: vdot(nA, pA) }, { kind: 'plane', n: nB, w: vdot(nB, pB) }, 0, mid);
  let d1 = vnorm(vcross(e0, nA)); if (vdot(vsub(pA, corner), d1) < 0) d1 = vmul(d1, -1);
  let d2 = vnorm(vcross(e0, nB)); if (vdot(vsub(pB, corner), d2) < 0) d2 = vmul(d2, -1);
  const theta = Math.acos(clamp(vdot(d1, d2), -1, 1)), convex = vdot(d1, nB) < 0;
  let dh = 0;
  if (f.mode === 'hold') {
    if (A.S.kind !== 'plane' || B.S.kind !== 'plane') throw new Error('A hold line needs two flat sets of faces');
    const he = K.edges().find(x => x.key === f.hold); if (!he) throw new Error(f.hold ? `Its hold line (${K.label(f.hold)}) is gone: pick it again` : 'Pick the hold line: an edge on the first faces');
    const hp = he.pts[0]; if (Math.abs(sd(A.S, hp)) > tol * 10) throw new Error(`The hold line (${K.label(f.hold)}) is not on the first faces`);
    dh = vdot(vsub(hp, corner), d1);
  }
  const r = radiusFor(f.mode || 'ball', { r: +f.r, w: +f.w, theta, dh });
  R.radius = r;
  const rho = convex ? -r : r, k = r / Math.tan(theta / 2);
  const x0 = vadd(corner, vmul(vnorm(vadd(d1, d2)), r / Math.sin(theta / 2)));
  const touches = (pa, pb) => distToPolys(A.polys, pa) <= tol && distToPolys(B.polys, pb) <= tol;
  const Rmin = cyls.length ? Math.min(...cyls.map(c => c.r)) : Infinity, h = Math.min(size / 8, TAU * Rmin / K.seg);
  let sp = marchSpine(A.S, B.S, rho, x0, touches, h);
  if (sp.pts.length < 2) throw new Error('The round has no length along these faces');
  if (!cyls.length && !sp.closed) sp = { pts: [sp.pts[0], sp.pts[sp.pts.length - 1]], closed: false };
  const ua = c => vmul(grad(A.S, c), convex ? 1 : -1), ub = c => vmul(grad(B.S, c), convex ? 1 : -1);
  const nArc = arcCount(Math.PI - theta, K.seg), w = Math.max(k, r) * 0.05 + (Rmin < Infinity ? 2 * (k + r) * (k + r) / Rmin : 0);
  const pts = sp.pts.slice();
  if (!sp.closed) { // past the faces' ends a little, so the boolean meets no coincident faces
    const pad = polyLen(pts) * 1e-4 + r * 1e-3, t0 = vnorm(vsub(pts[0], pts[1])), t1 = vnorm(vsub(pts[pts.length - 1], pts[pts.length - 2]));
    pts[0] = solveOr(A.S, B.S, rho, vadd(pts[0], vmul(t0, pad))); pts[pts.length - 1] = solveOr(A.S, B.S, rho, vadd(pts[pts.length - 1], vmul(t1, pad)));
  }
  const secs = pts.map(c => ballSection(c, ua(c), ub(c), r, nArc, w));
  const name = `${f.id}:round`, tris = loftTris(secs.map(s => s.ring), sp.closed), tool = { polys: toPolys(K, tris, name), meta: {}, plan: [] };
  // the exact tool: exactly to the faces' ends when it adds material (the mesh's little overshoot would stick out)
  const loop = s => ({ outer: s.curves, holes: [] });
  if (!convex && !sp.closed) { secs[0] = ballSection(sp.pts[0], ua(sp.pts[0]), ub(sp.pts[0]), r, nArc, w); const n = sp.pts.length - 1; secs[n] = ballSection(sp.pts[n], ua(sp.pts[n]), ub(sp.pts[n]), r, nArc, w); }
  const perp = cyls.length === 1 && (A.S.kind === 'plane' || B.S.kind === 'plane') && Math.abs(vdot(cyls[0].d, (A.S.kind === 'plane' ? A.S : B.S).n)) > 1 - 1e-9;
  if (!cyls.length) tool.plan.push({ kind: 'extrude', loops: [loop(secs[0])], vec: vsub(secs[secs.length - 1].c, secs[0].c) });
  else if (perp) {
    const C = cyls[0], d = C.d, rad = p => { const q = vsub(p, C.o); return vnorm(vsub(q, vmul(d, vdot(q, d)))); };
    let ang = 360;
    if (!sp.closed) { // the signed angle swept from the first section to the last, the way the spine runs
      let tot = 0; for (let i = 1; i < pts.length; i++) { const u = rad(pts[i - 1]), v = rad(pts[i]); tot += Math.atan2(vdot(vcross(u, v), d), vdot(u, v)); }
      ang = tot * 180 / Math.PI;
    }
    tool.plan.push({ kind: 'revolve', loops: [loop(secs[0])], o: C.o, d, angle: ang });
  } else { // a loft through the ball's sections, in halves when the path closes
    const pick = (lo, hi, n) => { const out = []; for (let i = 0; i <= n; i++) out.push(secs[Math.round(lo + (hi - lo) * i / n) % secs.length]); return out; };
    const groups = sp.closed ? [pick(0, secs.length / 2 + 1, 8), pick(secs.length / 2 - 1, secs.length, 8)] : [pick(0, secs.length - 1, Math.min(10, secs.length - 1))];
    for (const g of groups) tool.plan.push({ kind: 'sections', sections: g.map(s => [loop(s)]), ruled: false });
  }
  const owner = K.solidOfTag().get(A0[0]);
  K.apply(f.id, convex ? 'cut' : 'add', tool, convex ? { solids: owner ? [owner.id] : undefined } : {});
}
const solveOr = (A, B, rho, x) => { try { return solveCentre(A, B, rho, x); } catch (e) { return x; } };

function fullRound(f, K) {
  const R = K.R, polys = K.polys, size = sizeOf(polys);
  const names = [['side1', 'first side face'], ['center', 'centre face'], ['side2', 'second side face']];
  const F = names.map(([key, what]) => {
    const n = f[key]; if (!n) throw new Error(`Pick the ${what}`);
    const fi = K.faceInfo(polys, n); if (!fi) throw new Error(`Its ${what} (${K.label(n)}) is gone: pick it again`);
    if (!fi.flat) throw new Error(`Its ${what} (${K.label(n)}) is not flat: a full round needs flat faces`);
    return { name: n, fi, n: fi.plane.n, w: fi.plane.w };
  });
  const [s1, cf, s2] = F, e = vnorm(vcross(cf.n, s1.n));
  if (vlen(vcross(cf.n, s1.n)) < 1e-6) throw new Error(`${K.label(s1.name)} is flat to the centre face`);
  if (Math.abs(vdot(s2.n, e)) > 1e-6) throw new Error(`${K.label(s2.name)} does not run along the centre face like ${K.label(s1.name)}: the three faces must meet the section square`);
  // the section frame: origin at the centre face's centroid, U out of the centre face, V across the rib
  const O = cf.fi.centroid, U = cf.n, V = vcross(e, U), to2 = n => [vdot(n, U), vdot(n, V)], at = (u, v) => vadd(O, vadd(vmul(U, u), vmul(V, v)));
  const lines = F.map(x => ({ n: to2(x.n), w: x.w - vdot(x.n, O) }));
  const ic = incircle(lines);
  if (!ic || !(ic.r > 1e-9)) throw new Error('These three faces hold no round: pick two side faces facing apart and the face between them');
  const r = ic.r, C = at(ic.c[0], ic.c[1]);
  R.radius = r;
  const T = F.map(x => vadd(C, vmul(x.n, r))); // the tangent points, on each face
  const tol = size * 1e-6 + 1e-9;
  F.forEach((x, i) => { if (distToPolys(x.fi.polys, T[i]) > Math.max(tol, r * 1e-6) + size * 1e-5) throw new Error(`${K.label(x.name)} is too small for the round (R${fmt(r)}): it does not reach the point where the round touches it`); });
  // corners where the side planes meet the centre plane, in this section
  const meet = (a, b) => solveCentre({ kind: 'plane', n: a.n, w: a.w }, { kind: 'plane', n: b.n, w: b.w }, 0, C);
  const K1 = meet(s1, cf), K2 = meet(s2, cf), wd = r * 0.05;
  const P1 = vadd(T[0], vmul(s1.n, wd)), Q1 = vadd(K1, vmul(vadd(s1.n, cf.n), wd)), Q2 = vadd(K2, vmul(vadd(s2.n, cf.n), wd)), P2 = vadd(T[2], vmul(s2.n, wd));
  const arcPts = (u, v, n) => { const phi = Math.acos(clamp(vdot(u, v), -1, 1)), sp = Math.sin(phi), out = []; for (let i = 0; i <= n; i++) { const t = i / n; out.push(vadd(C, vmul(sp > 1e-12 ? vadd(vmul(u, Math.sin((1 - t) * phi) / sp), vmul(v, Math.sin(t * phi) / sp)) : u, r))); } return out; };
  const n1 = arcCount(Math.acos(clamp(vdot(s2.n, cf.n), -1, 1)), K.seg), n2 = arcCount(Math.acos(clamp(vdot(cf.n, s1.n), -1, 1)), K.seg);
  const ring0 = [...arcPts(s2.n, cf.n, n1), ...arcPts(cf.n, s1.n, n2).slice(1), P1, Q1, Q2, P2];
  // the round runs the length of the centre face (and a little past it)
  let z0 = Infinity, z1 = -Infinity; for (const p of cf.fi.polys) for (const v of p.vs) { const z = vdot(vsub(v, O), e); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  const pad = (z1 - z0) * 1e-4 + r * 1e-3, sh = z => p => vadd(p, vmul(e, z)), ringA = ring0.map(sh(z0 - pad)), ringB = ring0.map(sh(z1 + pad));
  const name = `${f.id}:round`, tool = { polys: toPolys(K, loftTris([ringA, ringB]), name), meta: {}, plan: [] };
  const A = sh(z0 - pad), mid = (u, v) => vadd(C, vmul(vnorm(vadd(u, v)), r));
  const curves = [
    { t: 'arc', a: A(T[2]), c: A(C), b: A(mid(s2.n, cf.n)) }, { t: 'arc', a: A(mid(s2.n, cf.n)), c: A(C), b: A(T[1]) },
    { t: 'arc', a: A(T[1]), c: A(C), b: A(mid(cf.n, s1.n)) }, { t: 'arc', a: A(mid(cf.n, s1.n)), c: A(C), b: A(T[0]) },
    { t: 'line', a: A(T[0]), b: A(P1) }, { t: 'line', a: A(P1), b: A(Q1) }, { t: 'line', a: A(Q1), b: A(Q2) }, { t: 'line', a: A(Q2), b: A(P2) }, { t: 'line', a: A(P2), b: A(T[2]) },
  ];
  tool.plan.push({ kind: 'extrude', loops: [{ outer: curves, holes: [] }], vec: vmul(e, z1 - z0 + 2 * pad) });
  const owner = K.solidOfTag().get(cf.name);
  K.apply(f.id, 'cut', tool, { solids: owner ? [owner.id] : undefined });
}

function feature(f, K) {
  if (f.type === 'vfillet') return variable(f, K);
  if (f.type === 'facefillet') return faceFillet(f, K);
  if (f.type === 'fullround') return fullRound(f, K);
  throw new Error(`Unknown fillet ${f.type}`);
}

return { parseStations, lawOf, radiusAt, knotsBetween, chainOrder, cornersOf, edgeKnots, ballSection, loftTris, earClip, circumradius,
  edgeFrame, variableEdgeTool, sd, grad, proj, solveCentre, marchSpine, radiusFor, incircle, feature, signedVol };
});
