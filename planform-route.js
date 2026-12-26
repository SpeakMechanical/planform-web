// Planform Route: pipes, tubes and electrical harnesses run along a 3D sketch (a polyline of points), in the
// spirit of SolidWorks Routing. A pipe or tube route gets bends at its corners, either bent from the stock
// (radius from the material, times the outside diameter) or made with butt-weld fittings (long-radius elbows,
// tees, reducers and flanges from the catalogue); it returns the centreline length including the bends, the
// cut list, a bending table (LRA: length, rotation, angle) and the bill of materials.
// A harness is a network of segments; each wire runs the shortest way between its two ends, the bundle
// diameter of every segment follows from the wires in it, and the wire cut list adds slack and terminations.
// Pipe sizes: IS 1239 (Part 1) light/medium/heavy and ASME B36.10 schedules 40 and 80; fittings ASME B16.9,
// flanges ASME B16.5 class 150. All lengths mm, masses kg. No dependencies: Planform 3D loads it as
// window.PlanformRoute, node's test runner with require().
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformRoute = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const D2R = Math.PI / 180;
const r2 = v => Math.round(v * 100) / 100;

/* =================== catalogue =================== */
// IS 1239 (Part 1): nominal bore -> outside diameter and wall for the light, medium and heavy classes
const IS1239 = {
  DN15: { od: 21.3, L: 2.0, M: 2.6, H: 3.2 }, DN20: { od: 26.9, L: 2.3, M: 2.6, H: 3.2 }, DN25: { od: 33.7, L: 2.6, M: 3.2, H: 4.0 },
  DN32: { od: 42.4, L: 2.6, M: 3.2, H: 4.0 }, DN40: { od: 48.3, L: 2.9, M: 3.2, H: 4.0 }, DN50: { od: 60.3, L: 2.9, M: 3.6, H: 4.5 },
  DN65: { od: 76.1, L: 3.2, M: 3.6, H: 4.5 }, DN80: { od: 88.9, L: 3.2, M: 4.0, H: 4.8 }, DN100: { od: 114.3, L: 3.6, M: 4.5, H: 5.4 },
  DN125: { od: 139.7, M: 4.8, H: 5.4 }, DN150: { od: 165.1, M: 4.8, H: 5.4 },
};
// ASME B36.10M: NPS (inches) -> DN, outside diameter and wall for schedules 40 and 80
const B3610 = {
  '1/2': { dn: 15, od: 21.3, 40: 2.77, 80: 3.73 }, '3/4': { dn: 20, od: 26.7, 40: 2.87, 80: 3.91 }, '1': { dn: 25, od: 33.4, 40: 3.38, 80: 4.55 },
  '1-1/4': { dn: 32, od: 42.2, 40: 3.56, 80: 4.85 }, '1-1/2': { dn: 40, od: 48.3, 40: 3.68, 80: 5.08 }, '2': { dn: 50, od: 60.3, 40: 3.91, 80: 5.54 },
  '2-1/2': { dn: 65, od: 73.0, 40: 5.16, 80: 7.01 }, '3': { dn: 80, od: 88.9, 40: 5.49, 80: 7.62 }, '4': { dn: 100, od: 114.3, 40: 6.02, 80: 8.56 },
  '6': { dn: 150, od: 168.3, 40: 7.11, 80: 10.97 }, '8': { dn: 200, od: 219.1, 40: 8.18, 80: 12.70 }, '10': { dn: 250, od: 273.0, 40: 9.27, 80: 15.09 },
  '12': { dn: 300, od: 323.8, 40: 10.31, 80: 17.48 },
};
// ASME B16.9 by DN: long-radius elbow centre-to-end (90°: A = 1.5 × NPS), straight tee centre-to-end C,
// concentric reducer length H (by the larger end)
const B169 = {
  15: { A90: 38, C: 25, H: 38 }, 20: { A90: 38, C: 29, H: 38 }, 25: { A90: 38, C: 38, H: 51 }, 32: { A90: 48, C: 48, H: 51 },
  40: { A90: 57, C: 57, H: 64 }, 50: { A90: 76, C: 64, H: 76 }, 65: { A90: 95, C: 76, H: 89 }, 80: { A90: 114, C: 86, H: 89 },
  100: { A90: 152, C: 105, H: 102 }, 125: { A90: 190, C: 124, H: 127 }, 150: { A90: 229, C: 143, H: 140 }, 200: { A90: 305, C: 178, H: 152 },
  250: { A90: 381, C: 216, H: 178 }, 300: { A90: 457, C: 254, H: 203 },
};
// ASME B16.5 class 150 flanges by DN: outside diameter, thickness, weld-neck length through hub, bolt circle, bolts × size
const B165 = {
  15: { D: 90, t: 9.6, Y: 46, bc: 60.3, n: 4, bolt: 'M14' }, 20: { D: 100, t: 11.2, Y: 51, bc: 69.9, n: 4, bolt: 'M14' },
  25: { D: 110, t: 12.7, Y: 54, bc: 79.4, n: 4, bolt: 'M14' }, 32: { D: 115, t: 14.3, Y: 56, bc: 88.9, n: 4, bolt: 'M14' },
  40: { D: 125, t: 15.9, Y: 60, bc: 98.4, n: 4, bolt: 'M14' }, 50: { D: 150, t: 17.5, Y: 62, bc: 120.7, n: 4, bolt: 'M16' },
  65: { D: 180, t: 20.7, Y: 68, bc: 139.7, n: 4, bolt: 'M16' }, 80: { D: 190, t: 22.3, Y: 68, bc: 152.4, n: 4, bolt: 'M16' },
  100: { D: 230, t: 22.3, Y: 75, bc: 190.5, n: 8, bolt: 'M16' }, 125: { D: 255, t: 22.3, Y: 87, bc: 215.9, n: 8, bolt: 'M20' },
  150: { D: 280, t: 23.9, Y: 87, bc: 241.3, n: 8, bolt: 'M20' }, 200: { D: 345, t: 27.0, Y: 100, bc: 298.5, n: 8, bolt: 'M20' },
  250: { D: 405, t: 28.6, Y: 100, bc: 362.0, n: 12, bolt: 'M24' }, 300: { D: 485, t: 30.2, Y: 113, bc: 431.8, n: 12, bolt: 'M24' },
};
// tube and pipe materials: density (g/cm³), ₹/m-free; bend: smallest centreline bend radius as a multiple of the OD
const MATERIALS = {
  ms: { label: 'Mild steel (IS 1239 / ERW)', density: 7.85, bend: 3 },
  gi: { label: 'Galvanised steel (GI)', density: 7.85, bend: 3.5 },
  ss304: { label: 'Stainless steel 304', density: 7.9, bend: 3 },
  cu: { label: 'Copper (annealed)', density: 8.94, bend: 2 },
  al: { label: 'Aluminium 6063', density: 2.7, bend: 2.5 },
  pvc: { label: 'PVC (fittings only)', density: 1.4, bend: 0 },
};
// PVC-insulated copper cable, IS 694 single core 1100 V: conductor mm² -> overall diameter, current rating (A, in conduit)
const WIRES = {
  0.5: { od: 2.1, amps: 4 }, 0.75: { od: 2.3, amps: 7 }, 1: { od: 2.5, amps: 11 }, 1.5: { od: 2.8, amps: 13 }, 2.5: { od: 3.4, amps: 18 },
  4: { od: 4.0, amps: 24 }, 6: { od: 4.6, amps: 31 }, 10: { od: 6.0, amps: 42 }, 16: { od: 7.0, amps: 57 },
};

// a pipe size: { std:'IS1239', size:'DN50', cls:'M' } | { std:'ASME', size:'2', sch:'40' } | { std:'tube', od, t }
function pipeSpec(s = {}) {
  if (s.std === 'IS1239') {
    const p = IS1239[s.size]; if (!p) throw new Error(`IS 1239 has no size ${s.size}`);
    const cls = s.cls || 'M'; if (!p[cls]) throw new Error(`IS 1239 ${s.size} is not made in class ${cls}`);
    const dn = +s.size.slice(2), names = { L: 'light', M: 'medium', H: 'heavy' };
    return { std: 'IS1239', dn, od: p.od, t: p[cls], label: `IS 1239 ${s.size} ${names[cls]} (${p.od} × ${p[cls]})` };
  }
  if (s.std === 'ASME') {
    const p = B3610[s.size]; if (!p) throw new Error(`ASME B36.10 has no NPS ${s.size}`);
    const sch = String(s.sch || '40'); if (!p[sch]) throw new Error(`NPS ${s.size} schedule ${sch} is not in the catalogue`);
    return { std: 'ASME', dn: p.dn, od: p.od, t: p[sch], label: `NPS ${s.size}" Sch ${sch} (${p.od} × ${p[sch]})` };
  }
  const od = +s.od, t = +s.t;
  if (!(od > 0) || !(t > 0) || 2 * t >= od) throw new Error('A tube needs an outside diameter and a wall thinner than half of it');
  return { std: 'tube', dn: null, od, t, label: `Tube Ø${od} × ${t}` };
}
const sectionArea = p => Math.PI / 4 * (p.od * p.od - (p.od - 2 * p.t) ** 2);
// the closest catalogue row for a DN (fittings are listed by DN)
const nearestDN = (table, dn) => { const ks = Object.keys(table).map(Number); return ks.reduce((b, k) => Math.abs(k - dn) < Math.abs(b - dn) ? k : b, ks[0]); };

/* =================== vectors =================== */
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(a[0], a[1], a[2]);
const unit = a => { const l = len(a); return l > 0 ? mul(a, 1 / l) : [0, 0, 0]; };
function rotate(v, k, a) { // Rodrigues: v about unit axis k by a radians
  const c = Math.cos(a), s = Math.sin(a);
  return add(add(mul(v, c), mul(cross(k, v), s)), mul(k, dot(k, v) * (1 - c)));
}

/* =================== pipe and tube routes =================== */
// opts: { points: [[x,y,z]…], spec, material, mode: 'bent' | 'fitted', radius (overrides the material's),
//         flanges: { start, end: 'WN' | 'SO' }, weldGap, minStraight, tees: [{ seg, at }] }
function route(opts) {
  const errors = [], warnings = [];
  const pts = (opts.points || []).map(p => p.map(Number)).filter((p, i, a) => i === 0 || len(sub(p, a[i - 1])) > 1e-9);
  if (pts.length < 2) throw new Error('A route needs at least two points');
  const pipe = pipeSpec(opts.spec), mat = MATERIALS[opts.material || 'ms'] || MATERIALS.ms;
  const mode = opts.mode === 'fitted' || mat.bend === 0 ? 'fitted' : 'bent';
  if (opts.mode === 'bent' && mat.bend === 0) warnings.push(`${mat.label} is not bent: the corners use elbows.`);
  const dn = pipe.dn || Math.round(pipe.od); const fit = B169[nearestDN(B169, dn)];
  // centreline bend radius: from the material for bent tube, long-radius elbows (1.5 × NPS) for fittings
  const R = opts.radius > 0 ? +opts.radius : mode === 'bent' ? mat.bend * pipe.od : fit.A90;
  if (mode === 'bent' && opts.radius > 0 && opts.radius < mat.bend * pipe.od - 1e-9)
    warnings.push(`Bend radius ${r2(opts.radius)} mm is under ${mat.bend} × OD = ${r2(mat.bend * pipe.od)} mm for ${mat.label}: expect wrinkling or ovality without a mandrel.`);
  const n = pts.length, segs = [];
  for (let i = 0; i < n - 1; i++) segs.push({ a: pts[i], b: pts[i + 1], L: len(sub(pts[i + 1], pts[i])), dir: unit(sub(pts[i + 1], pts[i])) });
  // corners: deflection angle, tangent length T = R tan(θ/2), arc length R θ
  const bends = [];
  for (let i = 1; i < n - 1; i++) {
    const u = segs[i - 1].dir, w = segs[i].dir, c = Math.max(-1, Math.min(1, dot(u, w))), th = Math.acos(c);
    if (th < 1e-6) { bends.push(null); continue; }
    if (Math.PI - th < 1e-6) { errors.push(`Point ${i + 1} turns the route straight back on itself.`); bends.push(null); continue; }
    const T = R * Math.tan(th / 2), k = unit(cross(u, w)), A = sub(pts[i], mul(u, T)), B = add(pts[i], mul(w, T));
    const C = add(pts[i], mul(unit(sub(w, u)), R / Math.cos(th / 2)));
    bends.push({ at: i, point: pts[i], angle: th / D2R, radius: R, T, arc: R * th, A, B, C, axis: k });
  }
  // flanges at the ends take some of the straight: a weld neck its length through the hub
  const fl = opts.flanges || {}, flg = B165[nearestDN(B165, dn)];
  const endTake = e => fl[e] === 'WN' ? flg.Y : 0;
  // straights between the tangent points
  const straights = segs.map((s, i) => {
    const t0 = (i > 0 && bends[i - 1] ? bends[i - 1].T : 0) + (i === 0 ? endTake('start') : 0);
    const t1 = (i < n - 2 && bends[i] ? bends[i].T : 0) + (i === n - 2 ? endTake('end') : 0);
    const L = s.L - t0 - t1;
    if (L < -1e-6) errors.push(`Segment ${i + 1} (${r2(s.L)} mm) is too short for its bends: they need ${r2(t0 + t1)} mm. Lengthen it or use a smaller radius.`);
    return { seg: i, length: L, from: add(s.a, mul(s.dir, t0)), to: sub(s.b, mul(s.dir, t1)) };
  });
  const minStraight = opts.minStraight ?? (mode === 'bent' ? 1.5 * pipe.od : 0);
  if (mode === 'bent') straights.forEach((s, i) => { if (s.length >= -1e-6 && s.length < minStraight - 1e-6 && i > 0 && i < straights.length - 1)
    warnings.push(`Straight ${i + 1} is ${r2(s.length)} mm, under the ${r2(minStraight)} mm a bender needs to grip between bends.`); });
  const realBends = bends.filter(Boolean);
  const arcLen = realBends.reduce((s, b) => s + b.arc, 0), straightLen = straights.reduce((s, x) => s + x.length, 0);
  // centreline length of the pipe itself (flange hubs excluded)
  const length = straightLen + arcLen;
  // bending table: straight before each bend, rotation of its bend plane from the previous one, bend angle
  const lra = [];
  let prevK = null;
  realBends.forEach((b, j) => {
    const before = straights[b.at - 1].length;
    let rot = 0;
    if (prevK) { const u = segs[b.at - 1].dir; rot = Math.atan2(dot(cross(prevK, b.axis), u), dot(prevK, b.axis)) / D2R; }
    prevK = b.axis;
    lra.push({ bend: j + 1, length: before, rotation: rot, angle: b.angle, radius: R });
  });
  if (realBends.length) lra.push({ bend: null, length: straights[straights.length - 1].length, rotation: 0, angle: 0, radius: R });
  // fittings and cut pieces
  const fittings = [], pieces = [];
  const size = pipe.std === 'IS1239' ? `DN${pipe.dn}` : pipe.std === 'ASME' ? `NPS ${opts.spec.size}` : `Ø${pipe.od}`;
  const gap = +opts.weldGap || 0;
  if (mode === 'fitted') {
    for (const b of realBends) {
      const std = Math.abs(b.angle - 90) < 0.5 ? 90 : Math.abs(b.angle - 45) < 0.5 ? 45 : null;
      fittings.push({ type: std ? `Elbow ${std}° LR` : `Elbow ${r2(b.angle)}° (cut from 90° LR)`, size, std: 'ASME B16.9', angle: b.angle, takeoff: b.T, at: b.point });
      if (!std) warnings.push(`The ${r2(b.angle)}° corner at point ${b.at + 1} needs an elbow cut from a 90° one.`);
    }
    // tees split a straight into two pieces, each shortened by the tee's centre-to-end
    const tees = (opts.tees || []).map(t => ({ seg: t.seg | 0, at: +t.at })).sort((a, b) => a.seg - b.seg || a.at - b.at);
    for (const t of tees) fittings.push({ type: 'Tee (equal)', size, std: 'ASME B16.9', takeoff: fit.C, at: add(segs[t.seg].a, mul(segs[t.seg].dir, t.at)) });
    straights.forEach((s, i) => {
      const cuts = tees.filter(t => t.seg === i).map(t => t.at);
      const t0 = segs[i].L - s.length - (i < n - 2 && bends[i] ? bends[i].T : 0) - (i === n - 2 ? endTake('end') : 0); // the take-off at the start
      let at = t0; const stops = cuts.map(c => [c - fit.C, c + fit.C]);
      for (const [x0, x1] of stops) { pieces.push({ seg: i, length: x0 - at - gap }); at = x1; }
      pieces.push({ seg: i, length: s.length - (at - t0) - gap });
    });
    pieces.forEach(p => { if (p.length < 0) errors.push(`A pipe piece on segment ${p.seg + 1} comes out ${r2(p.length)} mm: the fittings overlap.`); });
  } else {
    pieces.push({ seg: null, length, bends: realBends.length });
  }
  for (const e of ['start', 'end']) if (fl[e]) fittings.push({ type: `Flange ${fl[e] === 'WN' ? 'weld neck' : 'slip-on'} class 150`, size, std: 'ASME B16.5', D: flg.D, t: flg.t, bolts: `${flg.n} × ${flg.bolt}`, at: e === 'start' ? pts[0] : pts[n - 1] });
  // sampled centreline for drawing and for the swept solid
  const path = [pts[0]];
  straights.forEach((s, i) => {
    if (i > 0) path.push(s.from);
    path.push(s.to);
    const b = i < n - 2 ? bends[i] : null;
    if (b) { const r0 = sub(b.A, b.C), m = Math.max(2, Math.ceil(b.angle / 7.5)); for (let k = 1; k < m; k++) path.push(add(b.C, rotate(r0, b.axis, (b.angle * D2R) * k / m))); }
  });
  path.push(pts[n - 1]);
  const dedup = path.filter((p, i) => i === 0 || len(sub(p, path[i - 1])) > 1e-6);
  const mass = sectionArea(pipe) * length * mat.density / 1e6;
  return { kind: 'pipe', mode, pipe, material: mat, materialKey: opts.material || 'ms', size, radius: R, length, straightLength: straightLen, bendLength: arcLen,
    bends: realBends, straights, lra, fittings, pieces, path: dedup, mass, massPerMetre: sectionArea(pipe) * mat.density / 1e3, errors, warnings };
}

/* =================== swept solid =================== */
// a closed triangle soup (9 numbers per triangle, outward) of an annulus Ø ro/ri swept along the path,
// with parallel-transported frames so the tube does not twist
function sweep(path, ro, ri = 0, sides = 24) {
  const P = [], m = path.length; if (m < 2) return new Float64Array(0);
  const T = path.map((p, i) => unit(sub(path[Math.min(m - 1, i + 1)], path[Math.max(0, i - 1)])));
  let N = Math.abs(T[0][2]) < 0.9 ? unit(cross(T[0], [0, 0, 1])) : unit(cross(T[0], [1, 0, 0]));
  const rings = [];
  for (let i = 0; i < m; i++) {
    if (i) { const k = cross(T[i - 1], T[i]), s = len(k); if (s > 1e-9) N = rotate(N, mul(k, 1 / s), Math.atan2(s, dot(T[i - 1], T[i]))); }
    const Bv = cross(T[i], N);
    // at a joint the section is stretched by 1/cos(half the turn) so the walls stay parallel
    const ring = r => { const out = []; for (let k = 0; k < sides; k++) { const a = 2 * Math.PI * k / sides; out.push(add(path[i], add(mul(N, r * Math.cos(a)), mul(Bv, r * Math.sin(a))))); } return out; };
    rings.push({ o: ring(ro), i: ri > 0 ? ring(ri) : null, c: path[i] });
  }
  const tri = (a, b, c) => P.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  for (let i = 0; i < m - 1; i++) for (let k = 0; k < sides; k++) {
    const k1 = (k + 1) % sides, A = rings[i], B = rings[i + 1];
    tri(A.o[k], A.o[k1], B.o[k1]); tri(A.o[k], B.o[k1], B.o[k]);
    if (ri > 0) { tri(A.i[k], B.i[k1], A.i[k1]); tri(A.i[k], B.i[k], B.i[k1]); }
  }
  const cap = (R, flip) => { for (let k = 0; k < sides; k++) { const k1 = (k + 1) % sides;
    if (R.i) { if (flip) { tri(R.o[k], R.i[k1], R.o[k1]); tri(R.o[k], R.i[k], R.i[k1]); } else { tri(R.o[k], R.o[k1], R.i[k1]); tri(R.o[k], R.i[k1], R.i[k]); } }
    else if (flip) tri(R.c, R.o[k1], R.o[k]); else tri(R.c, R.o[k], R.o[k1]); } };
  cap(rings[0], true); cap(rings[m - 1], false);
  return new Float64Array(P);
}
function soupVolume(P) {
  let V = 0;
  for (let i = 0; i < P.length; i += 9) V += (P[i] * (P[i + 4] * P[i + 8] - P[i + 5] * P[i + 7]) - P[i + 1] * (P[i + 3] * P[i + 8] - P[i + 5] * P[i + 6]) + P[i + 2] * (P[i + 3] * P[i + 7] - P[i + 4] * P[i + 6])) / 6;
  return V;
}

/* =================== electrical harness =================== */
// opts: { nodes: { name: [x,y,z] }, segments: [{ id, a, b, via: [[x,y,z]…] }], wires: [{ id, from, to, gauge, color }],
//         fill: packing fraction of the bundle (0.75), slack: extra length fraction (0.05), term: allowance per end (mm) }
function harness(opts) {
  const errors = [], warnings = [], fill = opts.fill || 0.75, slack = opts.slack ?? 0.05, term = opts.term ?? 50;
  const nodes = opts.nodes || {};
  const segs = (opts.segments || []).map((s, i) => {
    const pts = [nodes[s.a], ...(s.via || []), nodes[s.b]];
    if (!nodes[s.a] || !nodes[s.b]) throw new Error(`Segment ${s.id || i + 1} joins a point that is not in the harness`);
    let L = 0; for (let k = 1; k < pts.length; k++) L += len(sub(pts[k], pts[k - 1]));
    return { id: s.id || `S${i + 1}`, a: s.a, b: s.b, pts, length: L, wires: [] };
  });
  const adj = new Map(); for (const s of segs) for (const [p, q] of [[s.a, s.b], [s.b, s.a]]) { if (!adj.has(p)) adj.set(p, []); adj.get(p).push({ to: q, s }); }
  const shortest = (from, to) => { // Dijkstra over the segments
    const dist = new Map([[from, 0]]), prev = new Map(), done = new Set();
    for (;;) {
      let u = null, du = Infinity; for (const [k, d] of dist) if (!done.has(k) && d < du) { u = k; du = d; }
      if (u === null) return null; if (u === to) break; done.add(u);
      for (const e of adj.get(u) || []) { const d = du + e.s.length; if (d < (dist.get(e.to) ?? Infinity)) { dist.set(e.to, d); prev.set(e.to, { from: u, s: e.s }); } }
    }
    const path = []; for (let k = to; k !== from; k = prev.get(k).from) path.unshift(prev.get(k).s);
    return { length: dist.get(to), segs: path };
  };
  const wires = (opts.wires || []).map((w, i) => {
    const g = WIRES[w.gauge]; if (!g) throw new Error(`Wire ${w.id || i + 1}: ${w.gauge} mm² is not a standard IS 694 size`);
    const p = w.from === w.to ? { length: 0, segs: [] } : shortest(w.from, w.to);
    if (!p) { errors.push(`Wire ${w.id || i + 1} has no path from ${w.from} to ${w.to}.`); return null; }
    for (const s of p.segs) s.wires.push(w.id || `W${i + 1}`);
    return { id: w.id || `W${i + 1}`, from: w.from, to: w.to, gauge: +w.gauge, color: w.color || '', od: g.od, route: p.segs.map(s => s.id), path: p.length,
      length: p.length * (1 + slack) + 2 * term };
  }).filter(Boolean);
  const odOf = id => wires.find(w => w.id === id).od;
  for (const s of segs) {
    const A = s.wires.reduce((t, id) => t + odOf(id) ** 2, 0);
    s.diameter = s.wires.length === 1 ? odOf(s.wires[0]) : Math.sqrt(A / fill);
    s.minBend = 5 * s.diameter; // a bundle bends no tighter than five times its diameter
    if (!s.wires.length) warnings.push(`Segment ${s.id} carries no wires.`);
  }
  return { kind: 'harness', segments: segs, wires, errors, warnings, length: wires.reduce((t, w) => t + w.length, 0) };
}

/* =================== cut list and bill of materials =================== */
function cutList(r) {
  if (r.kind === 'harness') return r.wires.map(w => ({ item: `Wire ${w.id}`, spec: `${w.gauge} mm² ${w.color}`.trim(), length: w.length, note: `${w.from} → ${w.to} via ${w.route.join(', ') || '-'}` }));
  return r.pieces.map((p, i) => ({ item: `${r.mode === 'bent' ? 'Tube' : 'Pipe'} ${i + 1}`, spec: r.pipe.label, length: p.length,
    note: r.mode === 'bent' ? `${p.bends} bend${p.bends === 1 ? '' : 's'} at R${r2(r.radius)}` : `segment ${p.seg + 1}` }));
}
function bom(routes) {
  const rows = new Map(), put = (item, spec, unit, qty, extra = {}) => {
    const k = item + '|' + spec; const r = rows.get(k) || Object.assign({ item, spec, unit, qty: 0 }, extra); r.qty += qty; rows.set(k, r);
  };
  for (const r of routes) {
    if (r.kind === 'harness') {
      for (const w of r.wires) put('Cable, PVC insulated copper (IS 694)', `${w.gauge} mm²${w.color ? ' ' + w.color : ''}`, 'm', w.length / 1000);
      continue;
    }
    put(r.mode === 'bent' ? 'Tube' : 'Pipe', r.pipe.label, 'm', r.pieces.reduce((s, p) => s + Math.max(0, p.length), 0) / 1000, { mass: 0 });
    rows.get((r.mode === 'bent' ? 'Tube' : 'Pipe') + '|' + r.pipe.label).mass += r.mass;
    for (const f of r.fittings) {
      put(f.type, `${f.size} ${f.std}`, 'nos', 1);
      if (f.bolts) { const [nb, sz] = f.bolts.split(' × '); put('Stud bolt with 2 nuts', sz, 'nos', +nb); put('Gasket', `${f.size} class 150`, 'nos', 1); }
    }
  }
  return [...rows.values()].map(r => Object.assign(r, { qty: r.unit === 'm' ? Math.round(r.qty * 1000) / 1000 : r.qty }));
}
function csv(rows, cols) {
  const q = v => { const s = typeof v === 'number' ? String(r2(v)) : String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [cols.join(','), ...rows.map(r => cols.map(c => q(r[c])).join(','))].join('\n');
}

return { IS1239, B3610, B169, B165, MATERIALS, WIRES, pipeSpec, sectionArea, route, sweep, soupVolume, harness, cutList, bom, csv };
});
