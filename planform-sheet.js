// Planform Sheet: sheet-metal parts. A part is a flat base (a rectangle or an outline from a sketch) with edge
// flanges on picked edges of the base; a flange can end in a hem, and a flange set in from the ends of its edge
// gets relief cuts. Every bend has an inside radius R and a K-factor (the neutral layer sits K·t in from the
// inside face), so the flat length of a bend through θ is the bend allowance θ·(R + K·t). build() gives the
// folded solid as triangles and the flat pattern (outline, holes, bend lines), toDXF() writes the flat pattern.
// Lengths are mm and angles degrees. No dependencies: Planform 3D loads it as window.PlanformSheet, node's test
// runner with require().
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformSheet = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';
const D2R = Math.PI / 180;

/* =================== materials and K-factors =================== */
// k: K-factor by R/t (the first row whose limit is above R/t applies). minR: smallest inside radius, × t.
// Air-bending values from common shop tables; set K by hand when your press brake's test bends say otherwise.
const MATERIALS = {
  crca: { label: 'Mild steel, cold rolled (CRCA)', density: 7.85, minR: 1, k: [[1, 0.33], [3, 0.40], [Infinity, 0.50]] },
  hr: { label: 'Mild steel, hot rolled (HR)', density: 7.85, minR: 1.5, k: [[1, 0.35], [3, 0.42], [Infinity, 0.50]] },
  gi: { label: 'Galvanised steel (GI)', density: 7.85, minR: 1, k: [[1, 0.33], [3, 0.40], [Infinity, 0.50]] },
  ss304: { label: 'Stainless steel 304', density: 8.0, minR: 1.5, k: [[1, 0.38], [3, 0.43], [Infinity, 0.50]] },
  al5052: { label: 'Aluminium 5052', density: 2.68, minR: 1, k: [[1, 0.35], [3, 0.42], [Infinity, 0.50]] },
};
function kFactor(mat, R, t) {
  const m = MATERIALS[mat] || MATERIALS.crca, q = t > 0 ? R / t : 0;
  for (const [lim, k] of m.k) if (q < lim) return k;
  return 0.5;
}
// bend allowance: the length of the neutral layer through a bend of `deg` degrees
const allowance = (deg, R, k, t) => Math.abs(deg) * D2R * (R + k * t);

/* =================== parameters =================== */
// corner: the relief cut where two flanges meet at an outside corner of the base ({ type: 'none' | 'rect' |
// 'round' | 'tear', size }), corners: the same per corner (keyed by the base point's index), miters: miter
// flanges ({ edges: [...], angle, h, up, profile, gap }) swept along a chain of edges with mitred corners.
const DEFAULTS = { t: 2, r: 2, k: 0, mat: 'crca', w: 200, d: 120, outline: null, holes: [], flanges: [], forms: [], rw: 0, rd: 0, flat: false, loft: null,
  corner: { type: 'none', size: 0 }, corners: {}, miters: [] };
// elongation a material takes before it tears, for the stretch of formed features (rough shop values)
const ELONG = { crca: 0.28, hr: 0.22, gi: 0.24, ss304: 0.40, al5052: 0.12 };
// profile: a sketched cross-section (points [u, w] of the sheet's middle surface, corners as sharp corners);
// jog: { at, off, angle, out } a Z step in the flange; shape: a sketched outline of the flange wall,
// points [s, v] from (start, 0) round to (end, 0), s along the edge and v up the wall from the bend;
// holes: openings in that wall (outlines in the same [s, v]); kids: further walls bent from the sketched wall, each a
// flange whose edge is a side of the shape (side i runs from its point i to i + 1); r: this bend's own inside radius.
const FLANGE = { edge: 0, h: 25, angle: 90, up: true, in0: 0, in1: 0, relief: 'rect', hem: '', hemLen: 8, hemGap: 0, profile: null, jog: null, shape: null, holes: null, kids: null, r: null };
const CORNER_TYPES = { none: 'None', rect: 'Rectangular', round: 'Round', tear: 'Tear' };
const newFlange = (edge, extra) => Object.assign({}, FLANGE, { edge }, extra);
const newMiter = (edges, extra) => Object.assign({ edges: edges.slice(), h: 25, angle: 90, up: true, gap: 0, profile: null, hem: '', hemLen: 8, hemGap: 0 }, extra);
const area2 = P => { let a = 0; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; a += p[0] * q[1] - q[0] * p[1]; } return a; };
// the base outline, counter-clockwise; edge i runs from point i to point i + 1
function baseOutline(p) {
  let P = Array.isArray(p.outline) && p.outline.length >= 3 ? p.outline.map(q => [+q[0], +q[1]]) : [[0, 0], [p.w, 0], [p.w, p.d], [0, p.d]];
  P = P.filter((q, i) => { const r = P[(i + 1) % P.length]; return Math.hypot(q[0] - r[0], q[1] - r[1]) > 1e-9; });
  return area2(P) < 0 ? P.reverse() : P;
}
// the sheet's working values: K from the material unless set, relief size from t and R unless set
function resolve(p) {
  const q = Object.assign({}, DEFAULTS, p);
  q.autoK = !(q.k > 0);
  if (q.autoK) q.k = kFactor(q.mat, q.r, q.t);
  q.reliefW = q.rw > 0 ? q.rw : q.t;
  q.reliefD = q.rd > 0 ? q.rd : q.r + q.t;
  return q;
}

// the values one flange bends with: its own radius when it has one, and the K-factor that goes with it
const own = (f, q) => f.r != null && f.r >= 0 && f.r !== q.r ? Object.assign({}, q, { r: +f.r, k: q.autoK ? kFactor(q.mat, +f.r, q.t) : q.k }) : q;

/* =================== a flange's cross-section =================== */
// The flange is a chain of bends and straights leaving its base edge: u is the distance out from the edge (in the
// base's plane), w the height above the base's bottom face. The first bend starts at the edge (the base edge is
// the bend's tangent line). A bend turns left (dir +1, up: towards the base's top face) or right (dir -1, down).
// A plain flange's bends all turn its way; a jog adds a pair that turn opposite ways; a sketched profile sets
// each bend from the corners of its polyline.
function chain(f, q) {
  q = own(f, q);
  const sg = f.up === false ? -1 : 1;
  let segs, last = sg;
  if (Array.isArray(f.profile) && f.profile.length >= 2) { segs = profileChain(f.profile, q).segs; const arcs = segs.filter(s => s.arc != null); if (arcs.length) last = arcs[arcs.length - 1].dir; }
  else {
    segs = [{ arc: f.angle, r: q.r, kind: 'bend', dir: sg }];
    if (Array.isArray(f.shape) && f.shape.length >= 2) return segs; // the wall is the sketched outline, a plate after the bend
    if (f.jog && f.jog.off > 0) { const j = jogLegs(f, q); segs.push({ len: j.at }, { arc: j.angle, r: q.r, kind: 'jog', dir: -sg * j.o }, { len: j.web }, { arc: j.angle, r: q.r, kind: 'jog', dir: sg * j.o }, { len: j.rest }); }
    else segs.push({ len: Math.max(0, f.h) });
  }
  if (f.hem === 'closed' || f.hem === 'open') segs.push({ arc: 180, r: f.hem === 'open' ? Math.max(0, f.hemGap) / 2 : 0, kind: 'hem', dir: last }, { len: Math.max(0, f.hemLen) });
  return segs;
}
// A sketched profile: points of the middle surface, its corners taken as the virtual sharps of the bends. The
// first point sits where the first bend's virtual sharp is (the base edge is that bend's tangent line), the first
// leg's direction against the base (+u) gives the first bend. Each straight is its leg less the setback
// (R + t/2)·tan(θ/2) of the bend at each of its ends.
function profileChain(pts, q) {
  const P = (pts || []).map(p => [+p[0], +p[1]]).filter((p, i, a) => i === 0 || Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) > 1e-9);
  const rho = q.r + q.t / 2, segs = [], warnings = [], legs = [];
  for (let i = 1; i < P.length; i++) { const dx = P[i][0] - P[i - 1][0], dw = P[i][1] - P[i - 1][1], L = Math.hypot(dx, dw); legs.push({ d: [dx / L, dw / L], L }); }
  const turn = (a, b) => Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]);
  const th = legs.map((L, j) => turn(j ? legs[j - 1].d : [1, 0], L.d)).concat([0]);
  if (th.some(a => Math.abs(a) > 179 * D2R)) warnings.push('A sketched profile cannot fold straight back on itself; use a hem.');
  const sb = a => rho * Math.tan(Math.min(Math.abs(a), 179 * D2R) / 2);
  legs.forEach((L, j) => {
    if (Math.abs(th[j]) > 1e-9) segs.push({ arc: Math.abs(th[j]) / D2R, r: q.r, kind: 'bend', dir: th[j] > 0 ? 1 : -1 });
    const len = L.L - sb(th[j]) - sb(th[j + 1]);
    if (len < -1e-9) warnings.push(`Leg ${j + 1} of the sketched profile is ${fmt0(L.L)} mm, shorter than its bends need (${fmt0(sb(th[j]) + sb(th[j + 1]))} mm); make it longer or the radius smaller.`);
    segs.push({ len: Math.max(0, len) });
  });
  return { segs, warnings, legs: legs.length };
}
const fmt0 = v => String(Math.round(v * 100) / 100);
// A jog: at `at` up the flange it steps `off` sideways (between the middle surfaces of the two legs) with two
// bends of `angle`, out (away from the base) or in. Web: off = 2ρ(1 − cos a) + web·sin a; the step takes
// 2ρ·sin a + web·cos a of the flange's height, so the flange keeps its height h.
function jogLegs(f, q) {
  const J = f.jog || {}, rho = q.r + q.t / 2, a = Math.min(179, Math.max(1, J.angle || 90)) * D2R, o = J.out === false ? -1 : 1;
  const web = (Math.max(0, J.off || 0) - 2 * rho * (1 - Math.cos(a))) / Math.sin(a), foot = 2 * rho * Math.sin(a) + Math.max(0, web) * Math.cos(a);
  const at = Math.max(0, J.at || 0), rest = f.h - at - foot;
  return { at, web: Math.max(0, web), rest: Math.max(0, rest), angle: a / D2R, o, foot, ok: web >= -1e-9 && rest >= -1e-9, minOff: 2 * rho * (1 - Math.cos(a)) };
}
// flat length of each segment, and where each bend starts along the flat strip
function flatChain(f, q) {
  q = own(f, q);
  let u = 0; const out = [];
  for (const s of chain(f, q)) {
    const L = s.arc != null ? allowance(s.arc, s.r, q.k, q.t) : s.len;
    out.push(Object.assign({ u0: u, u1: u + L, flatLen: L }, s)); u += L;
  }
  return { segs: out, length: u };
}
// sample the folded middle surface: points [u, w] with the left normal and their flat position U; both faces at
// ± t/2 along that normal. end: the last point and direction (where a sketched wall plate starts).
function foldSection(f, q, step = 10) {
  q = own(f, q);
  const sg0 = f.up === false ? -1 : 1, h = q.t / 2;
  let px = 0, pw = h, dx = 1, dw = 0, U = 0;
  const pts = [[px, pw, -dw, dx, 0]];
  for (const s of chain(f, q)) {
    if (s.arc != null) {
      const sg = s.dir || sg0, rho = s.r + h, a = s.arc * D2R, n = Math.max(2, Math.ceil(Math.abs(s.arc) / step)), BA = allowance(s.arc, s.r, q.k, q.t);
      const cx = px - dw * sg * rho, cw = pw + dx * sg * rho; // centre on the inside of the bend
      const rx = px - cx, rw = pw - cw;
      for (let i = 1; i <= n; i++) {
        const phi = sg * a * i / n, c = Math.cos(phi), sn = Math.sin(phi), ndx = dx * c - dw * sn, ndw = dx * sn + dw * c;
        pts.push([cx + rx * c - rw * sn, cw + rx * sn + rw * c, -ndw, ndx, U + BA * i / n]);
        if (i === n) { px = pts[pts.length - 1][0]; pw = pts[pts.length - 1][1]; dx = ndx; dw = ndw; }
      }
      U += BA;
    } else if (s.len > 0) { px += dx * s.len; pw += dw * s.len; U += s.len; pts.push([px, pw, -dw, dx, U]); }
  }
  return { inner: pts.map(([x, w, nx, nw]) => [x + nx * h, w + nw * h]), outer: pts.map(([x, w, nx, nw]) => [x - nx * h, w - nw * h]),
    mid: pts.map(([x, w, , , u]) => [x, w, u]), end: { u: px, w: pw, du: dx, dw } };
}
// the middle surface's distance out from the edge at flat position U (linear between samples)
function uAt(mid, U) {
  for (let i = 1; i < mid.length; i++) if (U <= mid[i][2] + 1e-12) { const a = mid[i - 1], b = mid[i], k = b[2] > a[2] ? (U - a[2]) / (b[2] - a[2]) : 0; return a[0] + (b[0] - a[0]) * k; }
  return mid[mid.length - 1][0];
}

/* =================== triangles =================== */
// ear clipping for a simple polygon without holes (enough for the base when no triangulator is given)
function earClip(P) {
  const idx = P.map((_, i) => i), out = [];
  if (area2(P) < 0) idx.reverse();
  const cr = (a, b, c) => (P[b][0] - P[a][0]) * (P[c][1] - P[a][1]) - (P[b][1] - P[a][1]) * (P[c][0] - P[a][0]);
  const inTri = (a, b, c, p) => cr(a, b, p) >= -1e-12 && cr(b, c, p) >= -1e-12 && cr(c, a, p) >= -1e-12;
  let guard = 0;
  while (idx.length > 3 && guard++ < 10000) {
    let cut = false;
    for (let i = 0; i < idx.length; i++) {
      const a = idx[(i + idx.length - 1) % idx.length], b = idx[i], c = idx[(i + 1) % idx.length];
      if (cr(a, b, c) <= 1e-12) continue;
      if (idx.some(j => j !== a && j !== b && j !== c && inTri(a, b, c, j) && !(P[j][0] === P[a][0] && P[j][1] === P[a][1]) && !(P[j][0] === P[c][0] && P[j][1] === P[c][1]))) continue;
      out.push([a, b, c]); idx.splice(i, 1); cut = true; break;
    }
    if (!cut) { // degenerate: fan the rest
      for (let i = 1; i < idx.length - 1; i++) out.push([idx[0], idx[i], idx[i + 1]]);
      return out;
    }
  }
  if (idx.length === 3) out.push([idx[0], idx[1], idx[2]]);
  return out;
}
// a flat region (outline + holes) extruded from z0 to z1, as a closed triangle soup with outward normals.
// triangulate(outline, holes) gives index triples into outline.concat(...holes), like THREE.ShapeUtils.
function slab(outline, holes, z0, z1, triangulate) {
  const out = [], O = area2(outline) < 0 ? outline.slice().reverse() : outline;
  const H = (holes || []).map(h => area2(h) > 0 ? h.slice().reverse() : h);
  const all = O.concat(...H);
  const tris = triangulate && H.length ? triangulate(O, H) : earClip(O);
  for (const [a, b, c] of tris) {
    const A = all[a], B = all[b], C = all[c];
    const ccw = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]) > 0;
    const [p, q] = ccw ? [B, C] : [C, B];
    out.push(A[0], A[1], z1, p[0], p[1], z1, q[0], q[1], z1);   // top, facing +z
    out.push(A[0], A[1], z0, q[0], q[1], z0, p[0], p[1], z0);   // bottom, facing -z
  }
  for (const L of [O, ...H]) for (let i = 0; i < L.length; i++) { // walls: outline ccw and holes cw keep material on the left
    const a = L[i], b = L[(i + 1) % L.length];
    out.push(a[0], a[1], z0, b[0], b[1], z0, b[0], b[1], z1, a[0], a[1], z0, b[0], b[1], z1, a[0], a[1], z1);
  }
  return out;
}
function signedVolume(P) {
  let v = 0;
  for (let i = 0; i < P.length; i += 9) v += P[i] * (P[i + 4] * P[i + 8] - P[i + 5] * P[i + 7]) - P[i + 1] * (P[i + 3] * P[i + 8] - P[i + 5] * P[i + 6]) + P[i + 2] * (P[i + 3] * P[i + 7] - P[i + 4] * P[i + 6]);
  return v / 6;
}
function flip(P, from = 0) { for (let i = from; i < P.length; i += 9) for (let k = 0; k < 3; k++) { const t = P[i + 3 + k]; P[i + 3 + k] = P[i + 6 + k]; P[i + 6 + k] = t; } }
// sweep a cross-section along an edge: map(u, w, s) -> [x, y, z]; s runs from s0 to s1, each a number or a
// function of u (a mitred end: the end plane leans out with the distance from the edge)
function sweep(sec, s0, s1, map) {
  const out = [], I = sec.inner, O = sec.outer, n = I.length, quad = (a, b, c, d) => out.push(...a, ...b, ...c, ...a, ...c, ...d);
  const A = typeof s0 === 'function' ? s0 : () => s0, B = typeof s1 === 'function' ? s1 : () => s1;
  const m0 = p => map(p[0], p[1], A(p[0])), m1 = p => map(p[0], p[1], B(p[0]));
  const ring = [...I, ...O.slice().reverse()]; // the closed section outline
  for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length]; quad(m0(a), m0(b), m1(b), m1(a)); }
  for (let j = 0; j < n - 1; j++) { // end caps, as quads between the two faces
    quad(m0(I[j]), m0(O[j]), m0(O[j + 1]), m0(I[j + 1]));
    quad(m1(I[j]), m1(I[j + 1]), m1(O[j + 1]), m1(O[j]));
  }
  if (signedVolume(out) < 0) flip(out);
  return out;
}

/* =================== build: folded part and flat pattern =================== */
function edgeFrame(P, i) {
  const a = P[i], b = P[(i + 1) % P.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const e = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
  return { a, b, L, e, n: [e[1], -e[0]] }; // n points out of a counter-clockwise outline
}
function build(params, opts = {}) {
  if (params && params.loft) return buildLoft(resolve(params), opts);
  const q = resolve(params), P = baseOutline(q), n = P.length, warnings = [];
  // one flange per edge: edge flanges first, then the edges of miter flanges
  const byEdge = new Map();
  for (const f of q.flanges || []) { if (!f || !(f.edge >= 0 && f.edge < n)) continue; if (byEdge.has(f.edge)) warnings.push(`Edge ${f.edge + 1} has more than one flange; only the first is used.`); else byEdge.set(f.edge, f); }
  (q.miters || []).forEach((m, mi) => {
    if (!m) return;
    for (const e of [...new Set((m.edges || []).map(Number).filter(e => e >= 0 && e < n))]) {
      if (byEdge.has(e)) { warnings.push(`Edge ${e + 1} already has a flange, so miter flange ${mi + 1} leaves it out.`); continue; }
      byEdge.set(e, Object.assign({}, FLANGE, { relief: 'none' }, m, { edge: e, in0: 0, in1: 0, shape: null, miter: { mi, gap: Math.max(0, +m.gap || 0) } }));
    }
  });
  const inMiter = (e, mi) => { const f = byEdge.get(e); return !!(f && f.miter && f.miter.mi === mi); };
  if (q.t <= 0) warnings.push('The thickness must be greater than zero.');
  const mat = MATERIALS[q.mat] || MATERIALS.crca;
  if (q.r < mat.minR * q.t - 1e-9) warnings.push(`A ${q.r} mm inside radius is tighter than ${mat.minR}·t for ${mat.label}; the bend may crack.`);
  // the turn of the outline at base point i (from edge i - 1 to edge i): + at an outside corner
  const turnAt = i => { const a = edgeFrame(P, (i - 1 + n) % n).e, b = edgeFrame(P, i).e; return Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]); };
  // flange spans: s0..s1 along the edge (S0, S1: functions of u at mitred ends), the flat chain and the folded section
  const spans = new Map();
  for (const [i, f] of byEdge) {
    const E = edgeFrame(P, i);
    let s0 = Math.max(0, f.in0 || 0), s1 = E.L - Math.max(0, f.in1 || 0), shape = null;
    if (Array.isArray(f.shape) && f.shape.length >= 2) {
      shape = f.shape.map(p => [+p[0], Math.max(0, +p[1])]);
      if (shape[0][0] > shape[shape.length - 1][0]) shape.reverse();
      shape[0][1] = 0; shape[shape.length - 1][1] = 0;
      s0 = shape[0][0]; s1 = shape[shape.length - 1][0];
      if (s0 < -1e-5 || s1 > E.L + 1e-5) warnings.push(`Edge ${i + 1}: the sketched flange runs past the ends of its edge.`);
    }
    if (s1 - s0 <= 1e-6) { warnings.push(`The flange on edge ${i + 1} is set in more than the edge is long.`); continue; }
    if (!f.profile && (f.angle <= 0 || f.angle > 180)) warnings.push(`Edge ${i + 1}: a flange angle is between 0° and 180°.`);
    if (f.profile) for (const w of profileChain(f.profile, q).warnings) warnings.push(`Edge ${i + 1}: ${w}`);
    if (f.jog && f.jog.off > 0 && !f.profile && !shape) { const j = jogLegs(f, q); if (!j.ok) warnings.push(`Edge ${i + 1}: the jog does not fit. It needs an offset of at least ${fmt0(j.minOff)} mm and ${fmt0(j.at + j.foot)} mm of flange.`); }
    let S0 = s0, S1 = s1;
    if (f.miter) { // mitre the ends that meet another edge of the same miter flange: the end plane halves the corner
      const g = f.miter.gap;
      if (inMiter((i - 1 + n) % n, f.miter.mi)) { const ph = turnAt(i), tn = Math.tan(ph / 2), gp = g / (2 * Math.cos(ph / 2)); S0 = u => -u * tn + gp; }
      if (inMiter((i + 1) % n, f.miter.mi)) { const ph = turnAt((i + 1) % n), tn = Math.tan(ph / 2), gp = g / (2 * Math.cos(ph / 2)), L = E.L; S1 = u => L + u * tn - gp; }
    }
    spans.set(i, { s0, s1, S0, S1, f, E, shape, fc: flatChain(f, q), sec: foldSection(f, q, opts.step || 10) });
  }
  // the base outline with relief notches cut in where a flange stops short of a corner
  const base = [];
  const relief = (E, s, side) => { // side -1: notch before s (flange starts at s), +1: after s
    const w = q.reliefW, d = q.reliefD, sa = side < 0 ? s - w : s, sb = side < 0 ? s : s + w, pt = (ss, u) => [E.a[0] + E.e[0] * ss + E.n[0] * u, E.a[1] + E.e[1] * ss + E.n[1] * u];
    return { sa, sb, pts: (kind) => {
      if (kind === 'round') { const out = [pt(sa, 0)], c = (sa + sb) / 2, rr = w / 2; out.push(pt(sa, -(d - rr))); for (let k = 1; k < 8; k++) { const a = Math.PI * k / 8; out.push(pt(c - rr * Math.cos(a), -(d - rr) - rr * Math.sin(a))); } out.push(pt(sb, -(d - rr)), pt(sb, 0)); return out; }
      return [pt(sa, 0), pt(sa, -d), pt(sb, -d), pt(sb, 0)];
    } };
  };
  const notchesOf = i => { const sp = spans.get(i); if (!sp || sp.f.relief === 'none' || sp.f.miter) return []; const out = [];
    if (sp.s0 > 1e-6) { const r = relief(sp.E, sp.s0, -1); if (r.sa > 1e-6) out.push(r); else warnings.push(`Edge ${i + 1}: no room for a relief before the flange.`); }
    if (sp.E.L - sp.s1 > 1e-6) { const r = relief(sp.E, sp.s1, 1); if (r.sb < sp.E.L - 1e-6) out.push(r); else warnings.push(`Edge ${i + 1}: no room for a relief after the flange.`); }
    return out; };
  const flatOut = [], bends = [], wallHoles = [], walls = [], sAt = (S, u) => typeof S === 'function' ? S(u) : S;
  for (let i = 0; i < n; i++) {
    const E = edgeFrame(P, i), sp = spans.get(i), nt = notchesOf(i), pt = (s, u) => [E.a[0] + E.e[0] * s + E.n[0] * u, E.a[1] + E.e[1] * s + E.n[1] * u];
    base.push(P[i]); flatOut.push(P[i]);
    const kind = sp ? sp.f.relief : 'rect';
    const before = nt.find(r => r.sb <= sp.s0 + 1e-9), after = nt.find(r => r.sa >= sp.s1 - 1e-9);
    if (before) { const pts = before.pts(kind); base.push(...pts); flatOut.push(...pts.slice(0, -1)); }
    if (sp) {
      const F = sp.fc.length, mid = sp.sec.mid;
      if (sp.shape) { // the wall, and the walls bent from it, laid out one after another
        const W = layWall(sp.f, q, (s, v) => pt(s, F + v), String(i + 1), opts, warnings);
        flatOut.push(pt(sp.s0, 0), ...W.outline, pt(sp.s1, 0)); wallHoles.push(...W.holes); W.bends.forEach(b => bends.push(Object.assign({ edge: i }, b))); walls.push(...W.walls);
      }
      else {
        if (typeof sp.S0 === 'function') for (const [u, , U] of mid) flatOut.push(pt(sp.S0(u), U)); else flatOut.push(pt(sp.s0, 0), pt(sp.s0, F));
        if (typeof sp.S1 === 'function') for (let k = mid.length - 1; k >= 0; k--) flatOut.push(pt(sp.S1(mid[k][0]), mid[k][2])); else flatOut.push(pt(sp.s1, F), pt(sp.s1, 0));
      }
      const sg = sp.f.up === false ? -1 : 1;
      for (const s of sp.fc.segs) if (s.arc != null) {
        const Um = (s.u0 + s.u1) / 2, um = uAt(mid, Um), u0 = uAt(mid, s.u0), u1 = uAt(mid, s.u1);
        bends.push({ edge: i, kind: s.kind, angle: s.arc, up: (s.dir || sg) > 0, r: s.r,
          a: pt(sAt(sp.S0, um), Um), b: pt(sAt(sp.S1, um), Um), from: [pt(sAt(sp.S0, u0), s.u0), pt(sAt(sp.S1, u0), s.u0)], to: [pt(sAt(sp.S0, u1), s.u1), pt(sAt(sp.S1, u1), s.u1)], allowance: s.flatLen });
      }
    }
    if (after) { const pts = after.pts(kind); base.push(...pts); flatOut.push(...pts.slice(1)); }
  }
  const clean = L => L.filter((p, i) => { const r = L[(i + 1) % L.length]; return Math.hypot(p[0] - r[0], p[1] - r[1]) > 1e-9; });
  let flatOutline = clean(flatOut), baseLoop = clean(base);
  // corner reliefs where two flanges meet at an outside corner: cut from the flat pattern and the base
  const corners = [];
  for (let i = 0; i < n; i++) {
    const c = Object.assign({}, q.corner, (q.corners || {})[i]); if (!c.type || c.type === 'none' || !CORNER_TYPES[c.type]) continue;
    const a = spans.get((i - 1 + n) % n), b = spans.get(i); if (!a || !b) continue;
    if (typeof a.S1 === 'function' || typeof b.S0 === 'function') continue;    // a mitred corner
    if (a.s1 < a.E.L - 1e-6 || b.s0 > 1e-6) continue;                          // a flange stops short: its own relief is there
    if (turnAt(i) <= 1e-9) { warnings.push(`Corner ${i + 1} is an inside corner; corner reliefs go on outside corners.`); continue; }
    const size = c.size > 0 ? c.size : 2 * (q.r + q.t), O = P[i], poly = reliefPoly(c.type, O, a.E, b.E, size, q.t);
    const fl = replacePt(flatOutline, O, cutPath(poly, O, a.E.n, b.E.n)), bs = replacePt(baseLoop, O, cutPath(poly, O, [-a.E.e[0], -a.E.e[1]], b.E.e));
    if (!fl || !bs) { warnings.push(`Corner ${i + 1}: the relief could not be placed.`); continue; }
    flatOutline = clean(fl); baseLoop = clean(bs); corners.push({ corner: i, type: c.type, size });
  }
  const fm = forms(q, P, warnings);
  const holes = (q.holes || []).filter(h => h && h.length >= 3).concat(fm.holes);
  // flanges that cross each other in the flat pattern can't be cut from one sheet
  if (selfCrosses(flatOutline)) warnings.push('Flanges overlap in the flat pattern. Set them in from the corner, or bend them the other way.');
  // folded solid: the base slab plus each flange swept along its edge (and a sketched wall's plate)
  const soupParts = [slab(baseLoop, holes, 0, q.t, opts.triangulate)];
  for (const [, sp] of spans) {
    const E = sp.E, map = (u, w, s) => [E.a[0] + E.e[0] * s + E.n[0] * u, E.a[1] + E.e[1] * s + E.n[1] * u, w];
    soupParts.push(sweep(sp.sec, sp.S0, sp.S1, map));
    if (sp.shape) foldWall(sp.f, q, sp.sec.end, map, { o: [E.a[0], E.a[1], 0], e: [E.e[0], E.e[1], 0], out: [E.n[0], E.n[1], 0], n: [0, 0, 1] }, opts, soupParts);
  }
  soupParts.push(fm.soup);
  const soup = [].concat(...soupParts);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of flatOutline) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const flatHoles = holes.concat(wallHoles), areaFlat = Math.abs(area2(flatOutline)) / 2 - flatHoles.reduce((s, h) => s + Math.abs(area2(h)) / 2, 0);
  return { t: q.t, r: q.r, k: q.k, mat: q.mat, base: P, soup, warnings, corners,
    forms: fm.list, walls, flat: { outline: flatOutline, holes: flatHoles, bends, cuts: fm.cuts, marks: fm.marks, size: [x1 - x0, y1 - y0], min: [x0, y0], area: areaFlat, mass: areaFlat * q.t * mat.density * 1e-6 } };
}
// The kids of a sketched wall that can be bent: side i of the shape with the flange on it.
function kidsOf(f, warnings, name) {
  const S = f.shape, by = new Map();
  for (const k of f.kids || []) {
    if (!k || !(k.edge >= 0 && k.edge < S.length - 1)) { if (warnings) warnings.push(`Wall ${name}: a wall bent from it has lost its side, because the outline changed.`); continue; }
    if (!by.has(k.edge)) by.set(k.edge, k);
  }
  return by;
}
const kidSpan = (k, L) => { const sh = Array.isArray(k.shape) && k.shape.length >= 2 ? k.shape : null; return sh ? [sh[0][0], sh[sh.length - 1][0], sh] : [Math.max(0, k.in0 || 0), L - Math.max(0, k.in1 || 0), null]; };
// A wall laid flat: at(s, v) puts its points in the flat pattern. Returns its outline from (start, 0) round to (end, 0)
// with the walls bent from it in their places, and their bends and holes.
function layWall(f, q, at, name, opts, warnings) {
  const S = f.shape, by = kidsOf(f, warnings, name), out = { outline: [], holes: (f.holes || []).filter(h => h && h.length >= 3).map(h => h.map(p => at(p[0], p[1]))), bends: [], walls: [name] };
  S.forEach((p, i) => {
    out.outline.push(at(p[0], p[1])); const k = by.get(i); if (!k) return;
    const A = at(p[0], p[1]), B = at(S[i + 1][0], S[i + 1][1]), L = Math.hypot(B[0] - A[0], B[1] - A[1]), e = [(B[0] - A[0]) / L, (B[1] - A[1]) / L], n = [e[1], -e[0]];
    const pt = (s, u) => [A[0] + e[0] * s + n[0] * u, A[1] + e[1] * s + n[1] * u], [s0, s1, sh] = kidSpan(k, L), nm = `${name}.${i + 1}`; if (!(s1 - s0 > 1e-6)) return;
    const fc = flatChain(k, q), F = fc.length, sg = k.up !== false, mid = foldSection(k, q, opts.step || 10).mid;
    for (const g of fc.segs) if (g.arc != null) { const Um = (g.u0 + g.u1) / 2; out.bends.push({ wall: nm, kind: g.kind, angle: g.arc, up: g.dir ? g.dir > 0 : sg, r: g.r, a: pt(s0, Um), b: pt(s1, Um), from: [pt(s0, g.u0), pt(s1, g.u0)], to: [pt(s0, g.u1), pt(s1, g.u1)], allowance: g.flatLen }); }
    out.outline.push(pt(s0, 0));
    if (sh) { const W = layWall(k, q, (s, v) => pt(s, F + v), nm, opts, warnings); out.outline.push(...W.outline); out.holes.push(...W.holes); out.bends.push(...W.bends); out.walls.push(...W.walls); }
    else { out.outline.push(pt(s0, F), pt(s1, F)); out.walls.push(nm); }
    out.outline.push(pt(s1, 0));
  });
  return out;
}
// The same wall folded: a plate on the end of its bend, then every wall bent from it. fr: the frame the bend was swept
// in (o on the sheet's bottom face, e along the edge, out away from it, n to the top face).
function foldWall(f, q, end, map, fr, opts, parts) {
  parts.push(wallPlate(f.shape, end, q.t, map, f.holes, opts.triangulate));
  const by = kidsOf(f); if (!by.size) return;
  const mix = (p, a, x, b, y) => [0, 1, 2].map(i => p[i] + a * x[i] + b * y[i]), O = [0, 0, 0];
  const out = mix(O, end.du, fr.out, end.dw, fr.n), n = mix(O, -end.dw, fr.out, end.du, fr.n), o = mix(mix(fr.o, end.u, fr.out, end.w, fr.n), -q.t / 2, n, 0, O);
  for (const [i, k] of by) {
    const p = f.shape[i], r = f.shape[i + 1], L = Math.hypot(r[0] - p[0], r[1] - p[1]), c = (r[0] - p[0]) / L, d = (r[1] - p[1]) / L, [s0, s1, sh] = kidSpan(k, L); if (!(s1 - s0 > 1e-6)) continue;
    const g = { o: mix(o, p[0], fr.e, p[1], out), e: mix(O, c, fr.e, d, out), out: mix(O, -d, fr.e, c, out), n }, sec = foldSection(k, q, opts.step || 10);
    const m = (u, w, s) => [0, 1, 2].map(j => g.o[j] + g.e[j] * s + g.out[j] * u + g.n[j] * w);
    parts.push(sweep(sec, s0, s1, m)); if (sh) foldWall(k, q, sec.end, m, g, opts, parts);
  }
}
// a sketched flange wall: its outline [s, v] as a plate t thick, standing on the end of the bend
function wallPlate(shape, end, t, map, holes, triangulate) {
  const P = slab(shape, (holes || []).filter(h => h && h.length >= 3), -t / 2, t / 2, triangulate), nu = -end.dw, nw = end.du, out = [];
  for (let i = 0; i < P.length; i += 3) { const s = P[i], v = P[i + 1], z = P[i + 2]; out.push(...map(end.u + end.du * v + nu * z, end.w + end.dw * v + nw * z, s)); }
  if (signedVolume(out) < 0) flip(out);
  return out;
}

/* =================== corner reliefs =================== */
// The cut, as a convex polygon round the corner point O (where the two bends' tangent lines meet):
//   rect   a square `size` across, centred on O, square to the first edge
//   round  a circle `size` across, centred on O (32 sides, a corner on each flange's end line)
//   tear   a slot t wide from O into the base along the corner's bisector, its round end `size` from O
function reliefPoly(type, O, Ea, Eb, size, t) {
  const at = (p, a, r) => [p[0] + r * Math.cos(a), p[1] + r * Math.sin(a)];
  if (type === 'rect') { const e = Ea.e, p = [-e[1], e[0]], h = size / 2; return [[-h, -h], [h, -h], [h, h], [-h, h]].map(([x, y]) => [O[0] + e[0] * x + p[0] * y, O[1] + e[1] * x + p[1] * y]); }
  if (type === 'round') { const a0 = Math.atan2(Ea.n[1], Ea.n[0]); return Array.from({ length: 32 }, (_, k) => at(O, a0 + 2 * Math.PI * k / 32, size / 2)); }
  const bx = Eb.e[0] - Ea.e[0], by = Eb.e[1] - Ea.e[1], bl = Math.hypot(bx, by) || 1, ab = Math.atan2(by / bl, bx / bl), rr = t / 2;
  const C = [O[0] + bx / bl * Math.max(rr, size - rr), O[1] + by / bl * Math.max(rr, size - rr)], out = [];
  for (let k = 0; k <= 8; k++) out.push(at(C, ab - Math.PI / 2 + Math.PI * k / 8, rr));      // the far end, its tip at k = 4
  for (let k = 0; k <= 8; k++) out.push(at(O, ab + Math.PI / 2 + Math.PI * k / 8, rr));      // the end round O
  return out;
}
// The part of the cut's outline that runs clockwise round O from the ray along dA to the ray along dB (through
// the metal): it replaces the corner point O in an outline that runs counter-clockwise.
function cutPath(poly, O, dA, dB) {
  const TAU = 2 * Math.PI, aA = Math.atan2(dA[1], dA[0]), cw = a => { let d = (aA - a) % TAU; if (d < 0) d += TAU; return d; };
  const span = cw(Math.atan2(dB[1], dB[0])) || TAU;
  const hit = d => { let best = null, bs = Infinity; for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length], ex = b[0] - a[0], ey = b[1] - a[1], den = d[0] * ey - d[1] * ex; if (Math.abs(den) < 1e-15) continue;
    const s = ((a[0] - O[0]) * ey - (a[1] - O[1]) * ex) / den, k = ((a[0] - O[0]) * d[1] - (a[1] - O[1]) * d[0]) / den; if (s > 1e-12 && k >= -1e-9 && k <= 1 + 1e-9 && s < bs) { bs = s; best = [O[0] + d[0] * s, O[1] + d[1] * s]; } } return best; };
  const mids = poly.map(p => [cw(Math.atan2(p[1] - O[1], p[0] - O[0])), p]).filter(([d]) => d > 1e-9 && d < span - 1e-9).sort((x, y) => x[0] - y[0]).map(x => x[1]);
  const A = hit(dA), B = hit(dB);
  return A && B ? [A, ...mids, B] : null;
}
function replacePt(L, O, path) {
  if (!path) return null;
  const k = L.findIndex(p => Math.hypot(p[0] - O[0], p[1] - O[1]) < 1e-7);
  return k < 0 ? null : [...L.slice(0, k), ...path, ...L.slice(k + 1)];
}

/* =================== forming tools =================== */
// Formed features pressed into the base: louvre (one slit, a hood rising to H at the slit), lance (two slits, a
// bridge raised H with 45° ramps), dimple (round, D across, H deep, 45° wall, optional pierced hole d) and emboss
// (raised rectangle L × W, H high, 45° walls). The flat pattern keeps the blank as it is and carries the slits
// (cut), the pierced holes and the outlines of the forms; the metal stretches. stretch is the extra length the
// formed section has over the flat one, strain = stretch / flat length, checked against the material's elongation.
const FORM_DEFAULTS = {
  louvre: { L: 40, W: 8, H: 4 }, lance: { L: 30, W: 8, H: 4 }, dimple: { D: 20, H: 3, d: 0 }, emboss: { L: 40, W: 20, H: 2 },
};
const FORM_LABEL = { louvre: 'Louvre', lance: 'Lance', dimple: 'Dimple', emboss: 'Emboss' };
const newForm = (type, x, y, extra) => Object.assign({ type, x, y, ang: 0, up: true }, FORM_DEFAULTS[type], extra);
// the developed (formed) length across a feature, and its flat length
function formStretch(f) {
  if (f.type === 'louvre') return { flat: f.W, formed: Math.hypot(f.W, f.H) };
  if (f.type === 'lance') return { flat: f.L, formed: f.L - 2 * f.H + 2 * f.H * Math.SQRT2 };
  if (f.type === 'dimple') return { flat: f.D / 2, formed: Math.max(0, f.D / 2 - f.H) + f.H * Math.SQRT2 };
  return { flat: f.W, formed: f.W - 2 * f.H + 2 * f.H * Math.SQRT2 }; // emboss, across its width
}
function inPoly(P, x, y) { let w = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const a = P[i], b = P[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) w = !w; } return w; }
function forms(q, P, warnings) {
  const out = { soup: [], cuts: [], marks: [], holes: [], list: [] }, t = q.t, lim = ELONG[q.mat] || 0.2;
  (q.forms || []).forEach((f0, i) => {
    if (!f0 || !FORM_DEFAULTS[f0.type]) return;
    const f = Object.assign({}, FORM_DEFAULTS[f0.type], f0), c = Math.cos((f.ang || 0) * D2R), sn = Math.sin((f.ang || 0) * D2R), sg = f.up === false ? -1 : 1;
    const to = (x, y) => [f.x + x * c - y * sn, f.y + x * sn + y * c];
    const z0 = sg > 0 ? t : 0, Z = h => sg > 0 ? t + h : -h; // the form stands on the top face (up) or hangs below
    const st = formStretch(f), stretch = st.formed - st.flat, strain = st.flat > 0 ? stretch / st.flat : 0;
    const name = `${FORM_LABEL[f.type]} ${i + 1}`;
    out.list.push({ i, type: f.type, name, stretch, strain });
    if (strain > lim) warnings.push(`${name} stretches the metal ${Math.round(strain * 100)}%, more than ${esc0(q.mat)} takes (about ${Math.round(lim * 100)}%). Make it lower or longer.`);
    let foot;
    if (f.type === 'dimple') {
      const R = f.D / 2, n = 32, top = Math.max(0, R - f.H);
      foot = Array.from({ length: n }, (_, k) => to(R * Math.cos(2 * Math.PI * k / n), R * Math.sin(2 * Math.PI * k / n)));
      out.marks.push(foot);
      if (f.d > 0) out.holes.push(Array.from({ length: 24 }, (_, k) => to(f.d / 2 * Math.cos(-2 * Math.PI * k / 24), f.d / 2 * Math.sin(-2 * Math.PI * k / 24))));
      out.soup.push(...frustum(foot, Array.from({ length: n }, (_, k) => to(top * Math.cos(2 * Math.PI * k / n), top * Math.sin(2 * Math.PI * k / n))), z0, Z(f.H)));
    } else {
      const a = f.L / 2, b = f.W / 2;
      foot = [to(-a, -b), to(a, -b), to(a, b), to(-a, b)];
      out.marks.push(foot);
      if (f.type === 'louvre') {
        out.cuts.push([to(-a, b), to(a, b)]);
        // the hood: a ramp from the closed side up to the open slit, with its two end walls
        const ramp = [to(-a, -b), to(a, -b), to(a, b), to(-a, b)];
        out.soup.push(...wedge(ramp, z0, Z(f.H), sg));
      } else if (f.type === 'lance') {
        out.cuts.push([to(-a, -b), to(a, -b)], [to(-a, b), to(a, b)]);
        const h = Math.min(f.H, a);
        out.soup.push(...frustum(foot, [to(-a + h, -b), to(a - h, -b), to(a - h, b), to(-a + h, b)], z0, Z(f.H)));
      } else {
        const h = Math.min(f.H, a, b);
        out.soup.push(...frustum(foot, [to(-a + h, -b + h), to(a - h, -b + h), to(a - h, b - h), to(-a + h, b - h)], z0, Z(f.H)));
      }
    }
    const margin = 2 * t;
    if (!foot.every(p => inPoly(P, p[0], p[1])) || foot.some(p => P.some((_, j) => { const E = edgeFrame(P, j), s2 = Math.max(0, Math.min(E.L, (p[0] - E.a[0]) * E.e[0] + (p[1] - E.a[1]) * E.e[1])); return Math.hypot(p[0] - E.a[0] - E.e[0] * s2, p[1] - E.a[1] - E.e[1] * s2) < margin; })))
      warnings.push(`${name} is off the base or closer than 2·t to its edge.`);
  });
  return out;
}
const esc0 = m => (MATERIALS[m] || MATERIALS.crca).label;
// a closed solid between a bottom loop at z0 and a top loop (same count) at z1
function frustum(bot, top, z0, z1) {
  const P = [], n = bot.length, B = bot.map(p => [p[0], p[1], z0]), T = top.map(p => [p[0], p[1], z1]);
  for (let i = 1; i < n - 1; i++) { P.push(...B[0], ...B[i + 1], ...B[i]); P.push(...T[0], ...T[i], ...T[i + 1]); }
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; P.push(...B[i], ...B[j], ...T[j], ...B[i], ...T[j], ...T[i]); }
  if (signedVolume(P) < 0) flip(P);
  return P;
}
// a louvre hood: the footprint's far edge (corners 2, 3) raised to z1
function wedge(q4, z0, z1, sg) {
  const [a, b, c, d] = q4, A = [a[0], a[1], z0], B = [b[0], b[1], z0], C = [c[0], c[1], z0], D = [d[0], d[1], z0], C1 = [c[0], c[1], z1], D1 = [d[0], d[1], z1];
  const P = [...A, ...C, ...B, ...A, ...D, ...C, ...A, ...B, ...C1, ...A, ...C1, ...D1, ...B, ...C, ...C1, ...A, ...D1, ...D, ...D, ...D1, ...C1, ...D, ...C1, ...C];
  if (signedVolume(P) < 0) flip(P);
  return P;
}

/* =================== lofted bends =================== */
// A transition between two outlines (rectangle or circle) h apart, e.g. a square-to-round hopper. The surface is
// split into triangles between matching points of the two outlines; the flat pattern lays those triangles out
// one after another with their true side lengths (development by triangulation), cut open along one seam.
// Sizes are of the sheet's middle surface.
// A rectangle is its four corners; a circle n points. The triangles are added greedily, each time on the side whose
// new diagonal is shorter, so each side of a rectangle makes one flat triangle and each corner a cone of triangles.
function loftCurve(sh, n, a0) {
  if (sh.shape === 'circle') { const R = (sh.dia || 100) / 2; return Array.from({ length: n }, (_, k) => { const a = a0 + 2 * Math.PI * k / n; return [R * Math.cos(a), R * Math.sin(a)]; }); }
  const w = (sh.w || 100) / 2, d = (sh.d || 100) / 2;
  return [[w, -d], [w, d], [-w, d], [-w, -d]];
}
function loftPoints(L) {
  const n = Math.max(8, L.n || 48), B = L.bottom || { shape: 'rect', w: 200, d: 200 }, T = L.top || { shape: 'circle', dia: 100 };
  const rect = [B, T].find(x => x.shape !== 'circle'), a0 = rect ? Math.atan2(-(rect.d || 100), rect.w || 100) : 0;
  const bot = loftCurve(B, n, a0).map(p => [p[0], p[1], 0]);
  const top = loftCurve(T, n, a0).map(p => [p[0] + (L.ox || 0), p[1] + (L.oy || 0), L.h || 100]);
  return { bot, top };
}
const d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
// place C to the left of A→B with |AC| = b, |BC| = a
function place(A, B, b, a) {
  const c = Math.hypot(B[0] - A[0], B[1] - A[1]), x = (b * b - a * a + c * c) / (2 * c), y = Math.sqrt(Math.max(0, b * b - x * x));
  const ux = (B[0] - A[0]) / c, uy = (B[1] - A[1]) / c;
  return [A[0] + ux * x - uy * y, A[1] + uy * x + ux * y];
}
function developLoft(bot, top) {
  const Na = bot.length, Nb = top.length, P = i => bot[i % Na], Q = j => top[j % Nb];
  const p2 = [[0, 0]], q2 = [[0, d3(bot[0], top[0])]], tris = [], flat = [];
  let i = 0, j = 0;
  while (i < Na || j < Nb) {
    const adv = j >= Nb ? 'p' : i >= Na ? 'q' : d3(P(i + 1), Q(j)) <= d3(P(i), Q(j + 1)) ? 'p' : 'q';
    if (adv === 'p') { p2.push(place(q2[j], p2[i], d3(Q(j), P(i + 1)), d3(P(i), P(i + 1)))); tris.push([P(i), P(i + 1), Q(j)]); flat.push([p2[i], p2[i + 1], q2[j]]); i++; }
    else { q2.push(place(q2[j], p2[i], d3(Q(j), Q(j + 1)), d3(P(i), Q(j + 1)))); tris.push([P(i), Q(j + 1), Q(j)]); flat.push([p2[i], q2[j + 1], q2[j]]); j++; }
  }
  return { outline: [...p2, ...q2.slice().reverse()], bottom: p2, top: q2, tris, flat };
}
function buildLoft(q, opts = {}) {
  const { bot, top } = loftPoints(q.loft), dev = developLoft(bot, top), t = q.t, h = t / 2, warnings = [], mat = MATERIALS[q.mat] || MATERIALS.crca;
  // the folded shell: the middle surface moved ± t/2 along vertex normals (averaged over the triangles at each point)
  const key = p => p.map(v => v.toFixed(6)).join(','), acc = new Map();
  const tn = tr => { const [a, b, c] = tr, u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]; return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; };
  for (const tr of dev.tris) { const n = tn(tr), l = Math.hypot(...n) || 1; for (const p of tr) { const k = key(p), s0 = acc.get(k) || [0, 0, 0]; acc.set(k, [s0[0] + n[0] / l, s0[1] + n[1] / l, s0[2] + n[2] / l]); } }
  const off = (p, s) => { const n = acc.get(key(p)), l = Math.hypot(...n) || 1; return [p[0] + n[0] / l * s, p[1] + n[1] / l * s, p[2] + n[2] / l * s]; };
  const P = [], quad = (a, b, c, d) => P.push(...a, ...b, ...c, ...a, ...c, ...d);
  for (const [a, b, c] of dev.tris) { P.push(...off(a, h), ...off(b, h), ...off(c, h)); P.push(...off(a, -h), ...off(c, -h), ...off(b, -h)); }
  for (const L of [bot, top]) for (let i = 0; i < L.length; i++) { const a = L[i], b = L[(i + 1) % L.length]; quad(off(a, -h), off(b, -h), off(b, h), off(a, h)); }
  if (signedVolume(P) < 0) flip(P);
  const area = dev.tris.reduce((s, tr) => s + Math.hypot(...tn(tr)) / 2, 0);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of dev.outline) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const bends = []; // a loft is rolled or brake-pressed in small steps along its triangle edges, not bent on lines
  if (selfCrosses(dev.outline)) warnings.push('The flat pattern overlaps itself; make it in two halves.');
  return { t, r: q.r, k: q.k, mat: q.mat, base: [], soup: P, warnings, forms: [], loft: { tris: dev.tris.length, area },
    flat: { outline: dev.outline, holes: [], bends, cuts: [], marks: [], size: [x1 - x0, y1 - y0], min: [x0, y0], area, mass: area * t * mat.density * 1e-6, bottom: dev.bottom, top: dev.top, tris: dev.flat } };
}

/* =================== convert a solid to sheet metal =================== */
// A prism (a convex outline extruded h) becomes a sheet-metal tray of the same outside size: the base is the
// outline set in by R + t, with a flange on every edge whose top meets the solid's top face.
function insetConvex(P, dist) {
  const n = P.length, lines = P.map((a, i) => { const E = edgeFrame(P, i); return { p: [a[0] - E.n[0] * dist, a[1] - E.n[1] * dist], e: E.e }; });
  return lines.map((L, i) => {
    const M = lines[(i - 1 + n) % n], den = M.e[0] * L.e[1] - M.e[1] * L.e[0];
    if (Math.abs(den) < 1e-12) return L.p;
    const t = ((L.p[0] - M.p[0]) * L.e[1] - (L.p[1] - M.p[1]) * L.e[0]) / den;
    return [M.p[0] + M.e[0] * t, M.p[1] + M.e[1] * t];
  });
}
function fromSolid(solid, opts = {}) {
  let P = (solid.outline || []).map(p => [p[0], p[1]]); if (area2(P) < 0) P.reverse();
  const t = opts.t > 0 ? opts.t : 2, r = opts.r >= 0 ? opts.r : t, h = solid.h, warnings = [];
  for (let i = 0; i < P.length; i++) { const a = P[(i - 1 + P.length) % P.length], b = P[i], c = P[(i + 1) % P.length]; if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) < -1e-9) { warnings.push('The outline has an inside corner; flanges there would overlap. Only convex outlines convert cleanly.'); break; } }
  const fh = h - r - t; if (!(fh > 0)) warnings.push(`The solid is only ${h} mm tall; flanges need more than R + t = ${r + t} mm.`);
  const outline = insetConvex(P, r + t);
  const params = Object.assign({}, DEFAULTS, { t, r, k: opts.k || 0, mat: opts.mat || 'crca', outline, holes: solid.holes || [], flanges: outline.map((_, i) => newFlange(i, { h: Math.max(0, fh), relief: 'none' })) });
  return { params, warnings };
}
function selfCrosses(L) {
  const n = L.length, X = (a, b, c, d) => {
    const d1 = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]), d2 = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]);
    const d3 = (d[0] - c[0]) * (a[1] - c[1]) - (d[1] - c[1]) * (a[0] - c[0]), d4 = (d[0] - c[0]) * (b[1] - c[1]) - (d[1] - c[1]) * (b[0] - c[0]);
    return d1 * d2 < -1e-9 && d3 * d4 < -1e-9;
  };
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) { if (i === 0 && j === n - 1) continue; if (X(L[i], L[(i + 1) % n], L[j], L[(j + 1) % n])) return true; }
  return false;
}
// the flat pattern as a plate t thick (for the Make panel's laser, plasma and CNC checks), at z = 0..t
function flatSoup(res, triangulate) { return slab(res.flat.outline, res.flat.holes, 0, res.t, triangulate); }
// flat length of a single bend between two straight legs (the textbook check)
const flatLength = (L1, L2, deg, R, k, t) => L1 + L2 + allowance(deg, R, k, t);

/* =================== DXF =================== */
// layers: CUT (outline and holes), BEND_UP / BEND_DOWN (bend centre lines), BEND_NOTES (text for the brake)
function toDXF(res, name = 'Flat pattern') {
  const o = ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC',
    '0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LAYER', '70', '4'];
  for (const [nm, col, lt] of [['CUT', 7, 'CONTINUOUS'], ['BEND_UP', 3, 'CONTINUOUS'], ['BEND_DOWN', 1, 'CONTINUOUS'], ['BEND_NOTES', 8, 'CONTINUOUS'], ['FORM', 5, 'CONTINUOUS']]) o.push('0', 'LAYER', '2', nm, '70', '0', '62', String(col), '6', lt);
  o.push('0', 'ENDTAB', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES');
  const n = v => { const r = Math.round(v * 1e4) / 1e4; return String(Object.is(r, -0) ? 0 : r); };
  const line = (a, b, layer) => o.push('0', 'LINE', '8', layer, '10', n(a[0]), '20', n(a[1]), '30', '0', '11', n(b[0]), '21', n(b[1]), '31', '0');
  for (const L of [res.flat.outline, ...res.flat.holes]) for (let i = 0; i < L.length; i++) line(L[i], L[(i + 1) % L.length], 'CUT');
  for (const [a, b] of res.flat.cuts || []) line(a, b, 'CUT');
  for (const L of res.flat.marks || []) for (let i = 0; i < L.length; i++) line(L[i], L[(i + 1) % L.length], 'FORM');
  for (const b of res.flat.bends) {
    line(b.a, b.b, b.up ? 'BEND_UP' : 'BEND_DOWN');
    const mx = (b.a[0] + b.b[0]) / 2, my = (b.a[1] + b.b[1]) / 2, ang = Math.atan2(b.b[1] - b.a[1], b.b[0] - b.a[0]) / D2R;
    o.push('0', 'TEXT', '8', 'BEND_NOTES', '10', n(mx), '20', n(my + 1), '30', '0', '40', n(Math.max(2, res.t * 1.5)), '1', `${b.up ? 'UP' : 'DOWN'} ${n(b.angle)}° R${n(b.r)}${b.kind === 'hem' ? ' HEM' : b.kind === 'jog' ? ' JOG' : ''}`, '50', n(ang));
  }
  o.push('0', 'ENDSEC', '0', 'EOF');
  return o.join('\n');
}
// the flat pattern as cut segments [x1, y1, x2, y2] (for planform-cam.js's laser(), which takes a profile)
function cutSegments(res) {
  const out = [];
  for (const L of [res.flat.outline, ...res.flat.holes]) for (let i = 0; i < L.length; i++) { const a = L[i], b = L[(i + 1) % L.length]; out.push([a[0], a[1], b[0], b[1]]); }
  for (const [a, b] of res.flat.cuts || []) out.push([a[0], a[1], b[0], b[1]]);
  return out;
}
// an SVG picture of the flat pattern (cut lines solid, bend lines dashed)
function toSVG(res, opts = {}) {
  const pad = opts.pad ?? 10, [x0, y0] = res.flat.min, [w, h] = res.flat.size, n = v => (Math.round(v * 100) / 100).toString();
  const path = L => 'M' + L.map(p => `${n(p[0])} ${n(-p[1])}`).join('L') + 'Z';
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${n(x0 - pad)} ${n(-(y0 + h) - pad)} ${n(w + 2 * pad)} ${n(h + 2 * pad)}" class="sm-flat">`;
  s += `<path d="${[res.flat.outline, ...res.flat.holes].map(path).join('')}" fill="currentColor" fill-opacity=".08" fill-rule="evenodd" stroke="currentColor" stroke-width="${n(Math.max(w, h) / 400)}" vector-effect="non-scaling-stroke"/>`;
  for (const [a, b] of res.flat.cuts || []) s += `<line x1="${n(a[0])}" y1="${n(-a[1])}" x2="${n(b[0])}" y2="${n(-b[1])}" stroke="currentColor" vector-effect="non-scaling-stroke"/>`;
  for (const L of res.flat.marks || []) s += `<path d="${path(L)}" fill="none" stroke="#2a6fd6" stroke-dasharray="2 2" vector-effect="non-scaling-stroke"/>`;
  for (const b of res.flat.bends) s += `<line x1="${n(b.a[0])}" y1="${n(-b.a[1])}" x2="${n(b.b[0])}" y2="${n(-b.b[1])}" stroke="${b.up ? '#1a9a4a' : '#c0392b'}" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>`;
  return s + '</svg>';
}

return { CORNER_TYPES, newMiter, profileChain, jogLegs, reliefPoly, cutPath, uAt, FORM_DEFAULTS, FORM_LABEL, ELONG, newForm, formStretch, loftPoints, developLoft, fromSolid, insetConvex, MATERIALS, DEFAULTS, FLANGE, newFlange, kFactor, allowance, flatLength, resolve, baseOutline, chain, flatChain, foldSection,
  build, flatSoup, toDXF, toSVG, cutSegments, slab, earClip, signedVolume, edgeFrame };
});
