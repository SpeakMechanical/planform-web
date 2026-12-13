// Planform Frame: welded steel frames (weldments). Members are steel sections placed along the segments of
// polylines; where members meet, their ends are mitred, butted or coped, with an optional weld gap. The section
// library holds Indian standard sections: ISMB beams and ISMC channels (IS 808), ISA equal and unequal angles
// (IS 808), SHS and RHS hollow sections (IS 4923) and CHS tubes (IS 1161), each with its mass per metre.
// build() gives each member's triangles, its cut length and end cuts; cutList() and toCSV() give the cut list.
// Lengths are mm, masses kg. No dependencies: Planform 3D loads it as window.PlanformFrame, node with require().
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformFrame = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';
const D2R = Math.PI / 180, RHO = 7850e-9; // steel, kg/mm³

/* =================== the section library =================== */
// I and channel sections: h depth, b flange width, tw web, tf mean flange thickness, m kg/m (IS 808 tables)
const ISMB = [[100, 75, 4.0, 7.2, 11.5], [125, 75, 4.4, 7.6, 13.0], [150, 80, 4.8, 7.6, 14.9], [175, 90, 5.5, 8.6, 19.3], [200, 100, 5.7, 10.8, 25.4],
  [225, 110, 6.5, 11.8, 31.2], [250, 125, 6.9, 12.5, 37.3], [300, 140, 7.5, 12.4, 44.2], [350, 140, 8.1, 14.2, 52.4], [400, 140, 8.9, 16.0, 61.6],
  [450, 150, 9.4, 17.4, 72.4], [500, 180, 10.2, 17.2, 86.9], [550, 190, 11.2, 19.3, 103.7], [600, 210, 12.0, 20.8, 122.6]];
const ISMC = [[75, 40, 4.4, 7.3, 6.8], [100, 50, 4.7, 7.5, 9.2], [125, 65, 5.0, 8.1, 12.7], [150, 75, 5.4, 9.0, 16.4], [175, 75, 5.7, 10.2, 19.1],
  [200, 75, 6.1, 11.4, 22.1], [225, 80, 6.4, 12.4, 25.9], [250, 80, 7.1, 14.1, 30.4], [300, 90, 7.6, 13.6, 35.8], [350, 100, 8.1, 13.5, 42.1], [400, 100, 8.6, 15.3, 49.4]];
// angles: a long leg, b short leg, t thickness, m kg/m (IS 808)
const ISA_EQ = [[20, 3, 0.9], [20, 4, 1.1], [25, 3, 1.1], [25, 4, 1.4], [25, 5, 1.8], [30, 3, 1.4], [30, 4, 1.8], [30, 5, 2.2], [35, 3, 1.6], [35, 4, 2.1], [35, 5, 2.6], [35, 6, 3.0],
  [40, 3, 1.8], [40, 4, 2.4], [40, 5, 3.0], [40, 6, 3.5], [45, 3, 2.1], [45, 4, 2.7], [45, 5, 3.4], [45, 6, 4.0], [50, 3, 2.3], [50, 4, 3.0], [50, 5, 3.8], [50, 6, 4.5],
  [55, 5, 4.1], [55, 6, 4.9], [55, 8, 6.4], [60, 5, 4.5], [60, 6, 5.4], [60, 8, 7.0], [65, 5, 4.9], [65, 6, 5.8], [65, 8, 7.7], [70, 5, 5.3], [70, 6, 6.3], [70, 8, 8.3],
  [75, 5, 5.7], [75, 6, 6.8], [75, 8, 8.9], [75, 10, 11.0], [80, 6, 7.3], [80, 8, 9.6], [80, 10, 11.8], [90, 6, 8.2], [90, 8, 10.8], [90, 10, 13.4], [90, 12, 15.8],
  [100, 6, 9.2], [100, 8, 12.1], [100, 10, 14.9], [100, 12, 17.7], [110, 8, 13.4], [110, 10, 16.6], [130, 8, 15.9], [130, 10, 19.7], [130, 12, 23.5],
  [150, 10, 22.9], [150, 12, 27.3], [150, 16, 35.8], [200, 12, 36.9], [200, 16, 48.5], [200, 20, 59.9]];
const ISA_UN = [[30, 20, 3, 1.1], [30, 20, 4, 1.4], [40, 25, 3, 1.5], [40, 25, 4, 1.9], [40, 25, 5, 2.4], [45, 30, 3, 1.7], [45, 30, 4, 2.2], [45, 30, 5, 2.8],
  [50, 30, 3, 1.8], [50, 30, 4, 2.4], [50, 30, 5, 2.9], [60, 40, 5, 3.7], [60, 40, 6, 4.4], [60, 40, 8, 5.8], [65, 45, 5, 4.1], [65, 45, 6, 4.9], [65, 45, 8, 6.4],
  [70, 45, 5, 4.3], [70, 45, 6, 5.2], [70, 45, 8, 6.8], [75, 50, 5, 4.7], [75, 50, 6, 5.6], [75, 50, 8, 7.4], [80, 50, 5, 4.9], [80, 50, 6, 5.8], [80, 50, 8, 7.7],
  [90, 60, 6, 6.8], [90, 60, 8, 8.9], [90, 60, 10, 11.0], [100, 65, 6, 7.5], [100, 65, 8, 9.9], [100, 65, 10, 12.2], [100, 75, 6, 8.0], [100, 75, 8, 10.6], [100, 75, 10, 13.0],
  [125, 75, 6, 9.2], [125, 75, 8, 12.2], [125, 75, 10, 15.0], [125, 95, 6, 10.2], [125, 95, 8, 13.4], [125, 95, 10, 16.6], [150, 75, 8, 13.7], [150, 75, 10, 17.0],
  [150, 115, 8, 16.3], [150, 115, 10, 20.2], [200, 100, 10, 22.9], [200, 100, 12, 27.3], [200, 150, 10, 26.9], [200, 150, 12, 32.0]];
// hollow sections: [B, H, thicknesses] (IS 4923) and [D, thicknesses] (IS 1161); mass is worked out from the section
const SHS = [[25, [2.0, 2.6, 3.2]], [32, [2.6, 3.2]], [38, [2.9, 3.2]], [40, [2.6, 3.2, 4.0]], [50, [2.9, 3.2, 4.0, 4.8]], [60, [3.2, 4.0, 5.0]], [72, [3.2, 4.0, 4.8]],
  [80, [3.2, 4.0, 4.8]], [91.5, [3.6, 4.5, 5.4]], [100, [4.0, 5.0, 6.0]], [113.5, [4.5, 5.4]], [132, [4.8, 5.4, 6.0]], [150, [5.0, 6.0]], [180, [6.0, 8.0]], [200, [6.0, 8.0, 10.0]]];
const RHS = [[50, 25, [2.6, 2.9, 3.2]], [60, 40, [2.9, 3.2, 4.0]], [66, 33, [2.6, 2.9, 3.6]], [80, 40, [2.9, 3.2, 4.0]], [96, 48, [3.2, 4.0, 4.8]], [100, 50, [3.2, 4.0, 5.0]],
  [122, 61, [3.6, 4.5, 5.4]], [145, 82, [4.8, 5.4]], [172, 92, [4.8, 5.4]], [200, 100, [5.0, 6.0]]];
const CHS = [[21.3, [2.0, 2.6, 3.2]], [26.9, [2.3, 2.6, 3.2]], [33.7, [2.6, 3.2, 4.0]], [42.4, [2.6, 3.2, 4.0]], [48.3, [2.9, 3.2, 4.0]], [60.3, [2.9, 3.6, 4.5]],
  [76.1, [3.2, 3.6, 4.5]], [88.9, [3.2, 4.0, 4.8]], [114.3, [3.6, 4.5, 5.4]], [139.7, [4.5, 4.8, 5.4]], [165.1, [4.5, 4.8, 5.4]], [219.1, [4.8, 5.6, 6.3]]];
const fmtN = v => String(Math.round(v * 10) / 10);
// outer corner radius of a hollow section, by wall thickness (the usual calculation radii)
const cornerR = t => t <= 6 ? 2 * t : t <= 10 ? 2.5 * t : 3 * t;
const SECTIONS = {};
for (const [h, b, tw, tf, m] of ISMB) SECTIONS[`ISMB ${h}`] = { family: 'ISMB', type: 'I', std: 'IS 808', h, b, tw, tf, mass: m };
for (const [h, b, tw, tf, m] of ISMC) SECTIONS[`ISMC ${h}`] = { family: 'ISMC', type: 'C', std: 'IS 808', h, b, tw, tf, mass: m };
for (const [a, t, m] of ISA_EQ) SECTIONS[`ISA ${a}x${a}x${t}`] = { family: 'ISA', type: 'L', std: 'IS 808', h: a, b: a, t, mass: m };
for (const [a, b, t, m] of ISA_UN) SECTIONS[`ISA ${a}x${b}x${t}`] = { family: 'ISA', type: 'L', std: 'IS 808', h: a, b, t, mass: m, unequal: true };
const hollowRect = (B, H, t) => { const ro = cornerR(t), ri = Math.max(0, ro - t); return 2 * t * (B + H - 2 * t) - (4 - Math.PI) * (ro * ro - ri * ri); };
for (const [B, ts] of SHS) for (const t of ts) SECTIONS[`SHS ${fmtN(B)}x${fmtN(B)}x${fmtN(t)}`] = { family: 'SHS', type: 'RHS', std: 'IS 4923', h: B, b: B, t, mass: Math.round(hollowRect(B, B, t) * RHO * 1e3 * 100) / 100 };
for (const [H, B, ts] of RHS) for (const t of ts) SECTIONS[`RHS ${fmtN(H)}x${fmtN(B)}x${fmtN(t)}`] = { family: 'RHS', type: 'RHS', std: 'IS 4923', h: H, b: B, t, mass: Math.round(hollowRect(B, H, t) * RHO * 1e3 * 100) / 100 };
for (const [D, ts] of CHS) for (const t of ts) SECTIONS[`CHS ${fmtN(D)}x${fmtN(t)}`] = { family: 'CHS', type: 'CHS', std: 'IS 1161', h: D, b: D, t, mass: Math.round(Math.PI * (D - t) * t * RHO * 1e3 * 100) / 100 };
for (const [k, s] of Object.entries(SECTIONS)) s.name = k;
const FAMILIES = ['ISMB', 'ISMC', 'ISA', 'SHS', 'RHS', 'CHS'];
const FAMILY_LABEL = { ISMB: 'ISMB beams (IS 808)', ISMC: 'ISMC channels (IS 808)', ISA: 'ISA angles (IS 808)', SHS: 'SHS square hollow (IS 4923)', RHS: 'RHS rectangular hollow (IS 4923)', CHS: 'CHS round tube (IS 1161)' };
const byFamily = f => Object.values(SECTIONS).filter(s => s.family === f);

// a section's outline in its own plane: u across (flange width b), v up (depth h), centred on its bounding box.
// Returns loops: [outer, ...holes]; hollow sections have one hole with as many points as the outer loop.
function outline(sec, seg = 24) {
  const { h, b } = sec, H = h / 2, B = b / 2;
  if (sec.type === 'I') { const { tw, tf } = sec, w = tw / 2; return [[[-B, -H], [B, -H], [B, -H + tf], [w, -H + tf], [w, H - tf], [B, H - tf], [B, H], [-B, H], [-B, H - tf], [-w, H - tf], [-w, -H + tf], [-B, -H + tf]]]; }
  if (sec.type === 'C') { const { tw, tf } = sec; return [[[-B, -H], [B, -H], [B, -H + tf], [-B + tw, -H + tf], [-B + tw, H - tf], [B, H - tf], [B, H], [-B, H]]]; }
  if (sec.type === 'L') { const { t } = sec; return [[[-B, -H], [B, -H], [B, -H + t], [-B + t, -H + t], [-B + t, H], [-B, H]]]; }
  if (sec.type === 'CHS') { const n = Math.max(8, seg), r = sec.h / 2, ri = r - sec.t, c = (R, k) => [R * Math.cos(2 * Math.PI * k / n), R * Math.sin(2 * Math.PI * k / n)];
    return [Array.from({ length: n }, (_, k) => c(r, k)), Array.from({ length: n }, (_, k) => c(ri, n - 1 - k))]; }
  // RHS / SHS: rounded rectangles, the inner one with the same number of points
  const t = sec.t, ro = Math.min(cornerR(t), B, H), ri = Math.max(0, ro - t), q = Math.max(1, Math.round(seg / 4));
  const rr = (hw, hh, r, inner) => {
    const out = [];
    for (const [cx, cy, a0] of [[hw - r, -hh + r, -90], [hw - r, hh - r, 0], [-hw + r, hh - r, 90], [-hw + r, -hh + r, 180]])
      for (let k = 0; k <= q; k++) { const a = (a0 + 90 * k / q) * D2R; out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
    return inner ? out.reverse() : out;
  };
  return [rr(B, H, ro, false), rr(B - t, H - t, ri, true)];
}
const area2 = P => { let a = 0; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; a += p[0] * q[1] - q[0] * p[1]; } return a; };
const sectionArea = (sec, seg) => outline(sec, seg).reduce((s, L) => s + area2(L) / 2, 0);

/* =================== vectors =================== */
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], len = a => Math.hypot(a[0], a[1], a[2]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const L = len(a); return L > 0 ? mul(a, 1 / L) : [0, 0, 0]; };

/* =================== members and joints =================== */
// weld: bead at every joint ('none', 'fillet' with leg size, or 'groove' through the wall with the weld gap as root gap)
// gusset: corner plate size (0 = none), gussetT its thickness; caps: end cap thickness on open ends of hollow sections
// trim: extend or trim free ends to the member their line meets (up to trimMax)
const DEFAULTS = { profile: 'SHS 40x40x3.2', rot: 0, off: [0, 0], joint: 'mitre', gap: 0, paths: [], joints: {}, seg: 24,
  weld: { type: 'none', leg: 5 }, gusset: 0, gussetT: 6, caps: 0, trim: false, trimMax: 2000 };
const WELDS = { none: 'No weld', fillet: 'Fillet', groove: 'Groove (V)' };
// weld bead cross-section, mm²: a fillet of leg a is a right triangle a²/2; a single-V groove through wall w
// with 60° included angle and root gap g is g·w + w²·tan 30°
function weldArea(type, leg, wall, gap) {
  if (type === 'fillet') return leg * leg / 2;
  if (type === 'groove') return gap * wall + wall * wall * Math.tan(30 * D2R);
  return 0;
}
const wallOf = sec => sec.t || sec.tf || sec.tw || 0;
const JOINTS = { mitre: 'Mitre', butt: 'Butt', cope: 'Coped' };
// the member's frame: d along it, v "up" (world Z unless it runs vertically, then world X), u = v × d; then turned by rot
function memberFrame(d, rot) {
  const ref = Math.abs(d[2]) > 0.999 ? [1, 0, 0] : [0, 0, 1];
  let v = unit(sub(ref, mul(d, dot(ref, d)))), u = cross(v, d);
  const c = Math.cos(rot * D2R), s = Math.sin(rot * D2R);
  return { u: add(mul(u, c), mul(v, s)), v: add(mul(u, -s), mul(v, c)) };
}
// members from the paths: one per segment
function members(p) {
  const q = Object.assign({}, DEFAULTS, p), out = [];
  (q.paths || []).forEach((path, pi) => {
    const pts = (path.pts || []).map(x => [+x[0] || 0, +x[1] || 0, +x[2] || 0]), n = pts.length, segs = path.closed && n > 2 ? n : n - 1;
    for (let i = 0; i < segs; i++) {
      const a = pts[i], b = pts[(i + 1) % n], L = len(sub(b, a)); if (L < 1e-6) continue;
      const sec = SECTIONS[path.profile || q.profile] || SECTIONS[DEFAULTS.profile], d = unit(sub(b, a));
      const fr = memberFrame(d, path.rot ?? q.rot), off = path.off || q.off || [0, 0];
      out.push({ id: out.length + 1, path: pi, seg: i, a, b, L, d, sec, rot: path.rot ?? q.rot, off, u: fr.u, v: fr.v });
    }
  });
  return out;
}
// the 3D offsets (from the axis) of a member's section points
const sec3 = (m, seg, dense = 0) => outline(m.sec, seg).map(L => densify(L, dense).map(([x, y]) => add(mul(m.u, x + m.off[0]), mul(m.v, y + m.off[1]))));
function densify(L, step) {
  if (!(step > 0)) return L;
  const out = [];
  for (let i = 0; i < L.length; i++) { const a = L[i], b = L[(i + 1) % L.length], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step)); for (let k = 0; k < n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]); }
  return out;
}
// how far a member's section reaches in direction dir (from its axis)
const reach = (m, dir, seg) => Math.max(...sec3(m, seg)[0].map(p => dot(p, dir)));
// where along the ray o + s·dir (s ≥ smin) the ray last leaves the member's section, extended along its axis
function exitAlong(m, o, dir, seg) {
  const L0 = outline(m.sec, seg)[0], rel = sub(o, m.a), pu = dot(rel, m.u) - m.off[0], pv = dot(rel, m.v) - m.off[1], du = dot(dir, m.u), dv = dot(dir, m.v);
  let best = null;
  for (let i = 0; i < L0.length; i++) {
    const a = L0[i], b = L0[(i + 1) % L0.length], ex = b[0] - a[0], ey = b[1] - a[1], den = du * ey - dv * ex;
    if (Math.abs(den) < 1e-12) continue;
    const s = ((a[0] - pu) * ey - (a[1] - pv) * ex) / den, w = ((a[0] - pu) * dv - (a[1] - pv) * du) / den;
    if (w >= -1e-9 && w <= 1 + 1e-9 && (best === null || s > best)) best = s;
  }
  return best;
}
// Work out every member end: a plane (point p, outward normal n) or, for a coped end, a target member.
function joints(ms, q) {
  const tol = 0.5, ends = [];
  ms.forEach(m => { ends.push({ m, at: 'a', x: m.a, out: mul(m.d, -1) }); ends.push({ m, at: 'b', x: m.b, out: m.d }); });
  const nodes = [];
  for (const e of ends) { let nd = nodes.find(n => len(sub(n.x, e.x)) < tol); if (!nd) { nd = { x: e.x, ends: [], i: nodes.length }; nodes.push(nd); } nd.ends.push(e); e.node = nd; }
  const seg = q.seg, gap = Math.max(0, q.gap || 0);
  const square = (e, ext = 0) => { e.cut = { kind: 'square', p: add(e.x, mul(e.out, ext)), n: e.out }; };
  // trim e back to the face of member A that it meets
  const buttTo = (e, A, g) => {
    const into = mul(e.out, -1), m = unit(sub(into, mul(A.d, dot(into, A.d)))); // A's face normal, towards e's member
    if (len(m) < 1e-9) return square(e);
    const off = reach(A, m, seg), base = add(A.a, mul(A.d, dot(sub(e.x, A.a), A.d))); // the point of A's axis beside the joint
    e.cut = { kind: 'butt', p: add(base, mul(m, off + g)), n: mul(m, -1), on: A.id };
  };
  const copeTo = (e, A, g) => { buttTo(e, A, g); e.cut = Object.assign({}, e.cut, { kind: 'cope', onM: A, g }); };
  for (const nd of nodes) {
    const ov = (q.joints || {})[nd.i] || {}, type = ov.type || q.joint, list = nd.ends.slice();
    if (ov.swap) list.reverse();
    nd.type = type;
    if (list.length === 1) {
      // a free end, unless it lands on the side of another member (a T joint)
      const e = list[0];
      const host = ms.find(M => { if (M === e.m) return false; const r = sub(e.x, M.a), s = dot(r, M.d); return s > tol && s < M.L - tol && len(sub(r, mul(M.d, s))) < tol; });
      if (host) { nd.tee = host.id; nd.type = type === 'mitre' ? 'butt' : type; if (nd.type === 'cope') copeTo(e, host, gap); else buttTo(e, host, gap); }
      else { square(e); nd.type = 'free'; }
      continue;
    }
    if (type === 'mitre') {
      // mitre two ends (two segments of one path when there are more, e.g. rails meeting over a post);
      // any others stop at the face of the first
      let pair = [list[0], list[1]];
      if (list.length > 2) for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (list[i].m.path === list[j].m.path) { pair = [list[i], list[j]]; i = j = list.length; }
      const [e1, e2] = pair, n1 = unit(sub(e1.out, e2.out));
      if (len(sub(e1.out, e2.out)) < 1e-9) { square(e1); square(e2); }
      else {
        e1.cut = { kind: 'mitre', p: sub(nd.x, mul(n1, gap / 2)), n: n1 };
        e2.cut = { kind: 'mitre', p: add(nd.x, mul(n1, gap / 2)), n: mul(n1, -1), second: true };
      }
      for (const e of list) if (e !== e1 && e !== e2) buttTo(e, e1.m, gap);
      continue;
    }
    // butt or cope: the first member runs through to the far face of the others, the rest stop at it
    const [t0, ...rest] = list;
    square(t0, Math.max(0, ...rest.map(e => reach(e.m, t0.out, seg))));
    t0.cut.kind = 'through';
    for (const e of rest) { if (Math.abs(dot(e.out, t0.m.d)) > 0.999) { square(e); continue; } if (type === 'cope') copeTo(e, t0.m, gap); else buttTo(e, t0.m, gap); }
  }
  return { nodes, ends };
}
// parameter (distance from member start along d) where a section point's line meets an end cut
function endParam(m, e, c3, seg) {
  const c = add(m.a, c3), cut = e.cut;
  if (cut.kind === 'cope') {
    // follow the line back into the member from the joint until it leaves the other member's section
    const dirIn = mul(e.out, -1), o = add(c, mul(m.d, e.at === 'a' ? 0 : m.L));
    const s = exitAlong(cut.onM, o, dirIn, seg);
    if (s !== null) { const t = dot(add(o, mul(dirIn, s + cut.g)), m.d) - dot(m.a, m.d) - dot(c3, m.d); return t; }
  }
  const dn = dot(m.d, cut.n);
  if (Math.abs(dn) < 1e-9) return e.at === 'a' ? 0 : m.L;
  return dot(sub(cut.p, c), cut.n) / dn;
}

/* =================== build =================== */
function signedVolume(P) {
  let v = 0;
  for (let i = 0; i < P.length; i += 9) v += P[i] * (P[i + 4] * P[i + 8] - P[i + 5] * P[i + 7]) - P[i + 1] * (P[i + 3] * P[i + 8] - P[i + 5] * P[i + 6]) + P[i + 2] * (P[i + 3] * P[i + 7] - P[i + 4] * P[i + 6]);
  return v / 6;
}
function earClip(P) {
  const idx = P.map((_, i) => i), out = [];
  if (area2(P) < 0) idx.reverse();
  const cr = (a, b, c) => (P[b][0] - P[a][0]) * (P[c][1] - P[a][1]) - (P[b][1] - P[a][1]) * (P[c][0] - P[a][0]);
  const inTri = (a, b, c, p) => cr(a, b, p) > 1e-12 && cr(b, c, p) > 1e-12 && cr(c, a, p) > 1e-12;
  let guard = 0;
  while (idx.length > 3 && guard++ < 10000) {
    let cut = false;
    for (let i = 0; i < idx.length; i++) {
      const a = idx[(i + idx.length - 1) % idx.length], b = idx[i], c = idx[(i + 1) % idx.length];
      if (cr(a, b, c) <= 1e-12 || idx.some(j => j !== a && j !== b && j !== c && inTri(a, b, c, j))) continue;
      out.push([a, b, c]); idx.splice(i, 1); cut = true; break;
    }
    if (!cut) { for (let i = 1; i < idx.length - 1; i++) out.push([idx[0], idx[i], idx[i + 1]]); return out; }
  }
  if (idx.length === 3) out.push([idx[0], idx[1], idx[2]]);
  return out;
}
// trim or extend free ends to the member their own line meets. Ends are moved one at a time, the shortest move
// first, so a post run through a rail is trimmed back to it rather than the rail being cut at the post. A trim
// (the end already past the other member) needs to cross that member away from its ends; an extension may stop
// at its end. path.trim false keeps a path's ends as drawn.
function trimExtend(ms, q) {
  const tol = 0.5, maxD = q.trimMax > 0 ? q.trimMax : 2000, moved = [], done = new Set();
  const onSide = (M, x) => { const r = sub(x, M.a), s = dot(r, M.d); return s > tol && s < M.L - tol && len(sub(r, mul(M.d, s))) < tol; };
  const paths = q.paths || [];
  for (let guard = 0; guard < 2 * ms.length; guard++) {
    let best = null;
    for (const m of ms) for (const at of ['a', 'b']) {
      if (done.has(m.id + at) || (paths[m.path] && paths[m.path].trim === false)) continue;
      const x = m[at];
      if (ms.some(M => M !== m && (len(sub(M.a, x)) < tol || len(sub(M.b, x)) < tol || onSide(M, x)))) continue;
      const endS = at === 'a' ? 0 : m.L;
      for (const M of ms) {
        if (M === m) continue;
        const r = sub(m.a, M.a), b = dot(m.d, M.d), den = 1 - b * b; if (den < 1e-9) continue;
        const dd = dot(m.d, r), ee = dot(M.d, r), s = (b * ee - dd) / den, u = (ee - b * dd) / den;
        if (len(sub(add(m.a, mul(m.d, s)), add(M.a, mul(M.d, u)))) > tol || u < -tol || u > M.L + tol) continue;
        const move = Math.abs(s - endS), trim = s > tol && s < m.L - tol;
        if (move < 1e-9 || move > maxD || move >= Math.abs(s - (at === 'a' ? m.L : 0))) continue;
        if (trim && (u < tol || u > M.L - tol)) continue;
        if (!best || move < best.move) best = { m, at, s, move, p: add(M.a, mul(M.d, u)), on: M.id, endS };
      }
    }
    if (!best) break;
    const { m, at } = best;
    m[at] = best.p; m.L = len(sub(m.b, m.a)); done.add(m.id + at);
    moved.push({ member: m.id, at, by: Math.round((at === 'b' ? best.s - best.endS : best.endS - best.s) * 1000) / 1000, to: best.on });
  }
  return moved;
}
function build(params) {
  const q = Object.assign({}, DEFAULTS, params), seg = q.seg, ms = members(q), warnings = [];
  const trimmed = q.trim ? trimExtend(ms, q) : [];
  const J = joints(ms, q);
  for (const m of ms) {
    const ea = J.ends.find(e => e.m === m && e.at === 'a'), eb = J.ends.find(e => e.m === m && e.at === 'b');
    const coped = ea.cut.kind === 'cope' || eb.cut.kind === 'cope';
    const loops2 = outline(m.sec, seg).map(L => densify(L, coped ? Math.max(m.sec.h, m.sec.b) / 24 : 0));
    const loops = loops2.map(L => L.map(([x, y]) => add(mul(m.u, x + m.off[0]), mul(m.v, y + m.off[1]))));
    const ta = loops.map(L => L.map(c => endParam(m, ea, c, seg))), tb = loops.map(L => L.map(c => endParam(m, eb, c, seg)));
    const P = [], at = (li, k, t) => add(add(m.a, loops[li][k]), mul(m.d, t));
    const quad = (a, b, c, d) => P.push(...a, ...b, ...c, ...a, ...c, ...d);
    loops.forEach((L, li) => { for (let k = 0; k < L.length; k++) { const k2 = (k + 1) % L.length; quad(at(li, k, ta[li][k]), at(li, k2, ta[li][k2]), at(li, k2, tb[li][k2]), at(li, k, tb[li][k])); } });
    // end caps
    if (loops.length === 1) for (const [a, b, c] of earClip(loops2[0])) { P.push(...at(0, a, ta[0][a]), ...at(0, c, ta[0][c]), ...at(0, b, ta[0][b])); P.push(...at(0, a, tb[0][a]), ...at(0, b, tb[0][b]), ...at(0, c, tb[0][c])); }
    else { const O = loops[0], n = O.length; for (let k = 0; k < n; k++) { const k2 = (k + 1) % n, i1 = n - 1 - k, i2 = (n - 1 - k2 + n) % n; // inner loop runs the other way
      quad(at(0, k, ta[0][k]), at(1, i1, ta[1][i1]), at(1, i2, ta[1][i2]), at(0, k2, ta[0][k2]));
      quad(at(0, k, tb[0][k]), at(0, k2, tb[0][k2]), at(1, i2, tb[1][i2]), at(1, i1, tb[1][i1])); } }
    if (signedVolume(P) < 0) for (let i = 0; i < P.length; i += 9) for (let k = 0; k < 3; k++) { const t = P[i + 3 + k]; P[i + 3 + k] = P[i + 6 + k]; P[i + 6 + k] = t; }
    const tmin = Math.min(...ta.flat()), tmax = Math.max(...tb.flat());
    m.soup = P; m.cutLength = tmax - tmin; m.ends = [ea.cut, eb.cut].map(c => endInfo(m, c));
    m.endLoops = [loops[0].map((c, k) => at(0, k, ta[0][k])), loops[0].map((c, k) => at(0, k, tb[0][k]))]; m.endRefs = [ea, eb];
    if (Math.min(...tb.flat()) - Math.max(...ta.flat()) < 0) warnings.push(`Member ${m.id} is shorter than its end cuts; check its joints.`);
  }
  const extra = fabricate(ms, J, q);
  return { members: ms, nodes: J.nodes.map(n => ({ i: n.i, x: n.x, count: n.ends.length, type: n.type, tee: n.tee || null })), warnings, trimmed,
    welds: extra.welds, plates: extra.plates, weldSoup: extra.weldSoup, plateSoup: extra.plateSoup,
    soup: [].concat(...ms.map(m => m.soup), extra.plateSoup, extra.weldSoup), mass: ms.reduce((s, m) => s + m.sec.mass * m.cutLength / 1000, 0) };
}
const loopLen = L => L.reduce((s, p, i) => s + len(sub(L[(i + 1) % L.length], p)), 0);
// a flat convex plate: polygon pts (3D, in a plane with normal n) thickened from z0 to z1 along n
function plate(pts, n, z0, z1) {
  const P = [], A = pts.map(p => add(p, mul(n, z0))), B = pts.map(p => add(p, mul(n, z1)));
  for (let i = 1; i < pts.length - 1; i++) { P.push(...A[0], ...A[i + 1], ...A[i]); P.push(...B[0], ...B[i], ...B[i + 1]); }
  for (let i = 0; i < pts.length; i++) { const j = (i + 1) % pts.length; P.push(...A[i], ...A[j], ...B[j], ...A[i], ...B[j], ...B[i]); }
  if (signedVolume(P) < 0) for (let i = 0; i < P.length; i += 9) for (let k = 0; k < 3; k++) { const t = P[i + 3 + k]; P[i + 3 + k] = P[i + 6 + k]; P[i + 6 + k] = t; }
  return P;
}
// a bead along a closed or open run of points, drawn as a small diamond tube (for display; its mass is worked out exactly)
function bead(L, r, closed = true) {
  const P = [], n = closed ? L.length : L.length - 1;
  for (let i = 0; i < n; i++) {
    const a = L[i], b = L[(i + 1) % L.length], d = unit(sub(b, a)); if (!len(sub(b, a))) continue;
    const ref = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], e1 = unit(cross(d, ref)), e2 = cross(d, e1);
    const ring = [e1, e2, mul(e1, -1), mul(e2, -1)].map(v => mul(v, r));
    for (let k = 0; k < 4; k++) { const v = ring[k], w = ring[(k + 1) % 4]; P.push(...add(a, v), ...add(b, v), ...add(b, w), ...add(a, v), ...add(b, w), ...add(a, w)); }
  }
  return P;
}
// welds at the joints, corner gussets and end caps
function fabricate(ms, J, q) {
  const welds = [], plates = [], weldSoup = [], plateSoup = [], wq = Object.assign({ type: 'none', leg: 5 }, q.weld), gap = Math.max(0, q.gap || 0);
  const weldAt = (node, member, type, length, wall, run, closed = true) => {
    if (type === 'none' || !(length > 0)) return;
    const area = weldArea(type, wq.leg, wall, gap);
    welds.push({ node, member, type, leg: type === 'fillet' ? wq.leg : null, wall, length, area, mass: area * length * RHO });
    if (run) weldSoup.push(...bead(run, Math.max(0.5, (type === 'fillet' ? wq.leg : wall) * 0.6), closed));
  };
  // a bead where each butted, coped or mitred end meets the other member (once per mitre pair)
  for (const m of ms) m.endRefs.forEach((e, k) => {
    const c = e.cut, ov = (q.joints || {})[e.node.i] || {}, type = ov.weld || wq.type;
    if (c.kind === 'butt' || c.kind === 'cope' || (c.kind === 'mitre' && !c.second)) {
      const L = m.endLoops[k]; weldAt(e.node.i, m.id, type, loopLen(L), wallOf(m.sec), L);
    }
  });
  // gussets in corners where exactly two members meet at an angle
  for (const nd of J.nodes) {
    const ov = (q.joints || {})[nd.i] || {}, size = ov.gusset ?? q.gusset, t = q.gussetT > 0 ? q.gussetT : 6;
    if (!(size > 0) || nd.ends.length !== 2) continue;
    const [e1, e2] = nd.ends, a1 = mul(e1.out, -1), a2 = mul(e2.out, -1), n = unit(cross(a1, a2));
    if (len(cross(a1, a2)) < 0.05) continue;
    const w1 = reach(e1.m, a2, q.seg), w2 = reach(e2.m, a1, q.seg), P0 = add(add(nd.x, mul(a1, w2)), mul(a2, w1));
    const tri = [P0, add(P0, mul(a1, size)), add(P0, mul(a2, size))], area = len(cross(a1, a2)) * size * size / 2;
    plateSoup.push(...plate(tri, n, -t / 2, t / 2));
    plates.push({ kind: 'gusset', node: nd.i, name: `Gusset ${fmtN(size)}×${fmtN(size)}×${fmtN(t)}`, t, area, mass: area * t * RHO });
    const type = ov.weld || wq.type;
    if (type !== 'none') for (const side of [-1, 1]) for (const leg of [tri[1], tri[2]]) weldAt(nd.i, null, 'fillet', size, t, [add(P0, mul(n, side * t / 2)), add(leg, mul(n, side * t / 2))], false);
  }
  // end caps on the open ends of hollow sections
  if (q.caps > 0) for (const m of ms) m.endRefs.forEach((e, k) => {
    if (e.cut.kind !== 'square' || e.node.ends.length !== 1 || e.node.tee || !(m.sec.type === 'RHS' || m.sec.type === 'CHS')) return;
    const L = m.endLoops[k], area = Math.abs(area2(outline(m.sec, q.seg)[0])) / 2;
    plateSoup.push(...plate(L, e.out, 0, q.caps));
    plates.push({ kind: 'cap', member: m.id, name: `End cap ${m.sec.family} ${fmtN(m.sec.h)}×${fmtN(m.sec.b)}×${fmtN(q.caps)}`, t: q.caps, area, mass: area * q.caps * RHO });
    if (wq.type !== 'none') weldAt(e.node.i, m.id, 'fillet', loopLen(L), q.caps, L);
  });
  return { welds, plates, weldSoup, plateSoup };
}
// a readable end cut: square, an angle off square, or coped
function endInfo(m, cut) {
  if (cut.kind === 'cope') return { kind: 'cope', angle: null, text: 'cope' };
  const a = Math.acos(Math.min(1, Math.abs(dot(cut.n, m.d)))) / D2R, ang = Math.round(a * 10) / 10;
  return { kind: cut.kind, angle: ang, text: ang < 0.05 ? '0°' : `${ang}°` };
}

/* =================== cut list =================== */
// one row per profile, length and end cuts; lengths to 0.5 mm, weight = mass per metre × length
function cutList(res, opts = {}) {
  const round = opts.round || 0.5, rows = new Map();
  for (const m of res.members) {
    const L = Math.round(m.cutLength / round) * round, ends = m.ends.map(e => e.text).sort();
    const key = [m.sec.name, L, ...ends].join('|');
    if (!rows.has(key)) rows.set(key, { profile: m.sec.name, length: L, endA: ends[0], endB: ends[1], qty: 0, members: [], massPerM: m.sec.mass });
    const r = rows.get(key); r.qty++; r.members.push(m.id);
  }
  const out = [...rows.values()].sort((a, b) => a.profile.localeCompare(b.profile) || b.length - a.length);
  out.forEach((r, i) => { r.item = i + 1; r.each = r.massPerM * r.length / 1000; r.total = r.each * r.qty; });
  const pm = new Map();
  for (const p of res.plates || []) { if (!pm.has(p.name)) pm.set(p.name, { name: p.name, qty: 0, each: p.mass }); pm.get(p.name).qty++; }
  const plates = [...pm.values()].map((p, i) => Object.assign(p, { item: out.length + i + 1, total: p.each * p.qty }));
  const wm = new Map();
  for (const w of res.welds || []) { const name = w.type === 'fillet' ? `Fillet weld ${fmtN(w.leg)} mm` : `Groove weld, ${fmtN(w.wall)} mm wall`; if (!wm.has(name)) wm.set(name, { name, count: 0, length: 0, mass: 0 }); const r = wm.get(name); r.count++; r.length += w.length; r.mass += w.mass; }
  const welds = [...wm.values()];
  const mass = out.reduce((s, r) => s + r.total, 0), plateMass = plates.reduce((s, p) => s + p.total, 0), weldMass = welds.reduce((s, w) => s + w.mass, 0);
  return { rows: out, plates, welds, count: res.members.length, length: out.reduce((s, r) => s + r.length * r.qty, 0), mass, plateMass, weldMass, totalMass: mass + plateMass + weldMass };
}
function toCSV(cl, title = '') {
  const esc = v => { const s = String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }, r3 = v => (Math.round(v * 1000) / 1000).toString();
  const lines = [];
  if (title) lines.push(esc(title));
  lines.push(['Item', 'Members', 'Profile', 'Length (mm)', 'End A', 'End B', 'Qty', 'kg/m', 'Weight each (kg)', 'Total weight (kg)'].join(','));
  for (const r of cl.rows) lines.push([r.item, r.members.map(i => 'M' + i).join(' '), r.profile, r.length, r.endA, r.endB, r.qty, r.massPerM, r3(r.each), r3(r.total)].map(esc).join(','));
  for (const p of cl.plates || []) lines.push([p.item, '', p.name, '', '', '', p.qty, '', r3(p.each), r3(p.total)].map(esc).join(','));
  for (const w of cl.welds || []) lines.push(['', '', w.name, r3(w.length), '', '', w.count, '', '', r3(w.mass)].map(esc).join(','));
  lines.push(['', '', 'Total', r3(cl.length), '', '', cl.count, '', '', r3(cl.totalMass ?? cl.mass)].map(esc).join(','));
  return lines.join('\r\n') + '\r\n';
}

return { WELDS, weldArea, trimExtend, SECTIONS, FAMILIES, FAMILY_LABEL, byFamily, outline, sectionArea, cornerR, DEFAULTS, JOINTS, memberFrame, members, joints, build, cutList, toCSV, signedVolume };
});
