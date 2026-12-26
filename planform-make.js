// Planform Make: manufacturability checks and cost estimates for 3D printing, laser cutting and CNC milling.
// It works on a world-space triangle soup (9 numbers per triangle, mm, outward winding) and has no
// dependencies, so Planform 3D loads it as window.PlanformMake and node's test runner loads it with require().
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformMake = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

/* ---------- processes, materials and typical shop rates (USD) ---------- */
// price: per kg of stock. Rates: machine per hour, setup per order. All editable in the app.
const PROCESSES = {
  print: {
    label: '3D printing',
    rates: { machine: 4, setup: 5 },
    materials: {
      pla: { label: 'PLA (FDM)', tech: 'fdm', density: 1.24, price: 25 },
      petg: { label: 'PETG (FDM)', tech: 'fdm', density: 1.27, price: 28 },
      abs: { label: 'ABS (FDM)', tech: 'fdm', density: 1.04, price: 25 },
      resin: { label: 'Standard resin (SLA)', tech: 'sla', density: 1.15, price: 60 },
      pa12: { label: 'Nylon PA12 (SLS)', tech: 'sls', density: 1.01, price: 80 },
    },
  },
  laser: {
    label: 'Laser cutting',
    rates: { machine: 90, setup: 15 },
    // k: cutting speed × thickness (mm²/min), so speed = k / t. minHole: smallest clean hole as a multiple of t.
    materials: {
      steel: { label: 'Mild steel', density: 7.85, price: 1.2, maxT: 20, k: 10000, minHole: 1 },
      stainless: { label: 'Stainless steel 304', density: 7.9, price: 4, maxT: 15, k: 8000, minHole: 1 },
      aluminium: { label: 'Aluminium 5052', density: 2.68, price: 5, maxT: 12, k: 9000, minHole: 1 },
      acrylic: { label: 'Acrylic', density: 1.19, price: 8, maxT: 20, k: 3000, minHole: 0.5 },
      plywood: { label: 'Plywood', density: 0.6, price: 1.5, maxT: 18, k: 2500, minHole: 0.5 },
    },
  },
  cnc: {
    label: 'CNC milling (3-axis)',
    rates: { machine: 75, setup: 40 },
    // mrr: roughing removal rate (mm³/min); finish: surface finishing rate (mm²/min)
    materials: {
      al6061: { label: 'Aluminium 6061', density: 2.70, price: 8, mrr: 15000, finish: 2500, minWall: 0.8 },
      steel: { label: 'Steel 1018', density: 7.87, price: 3, mrr: 5000, finish: 1200, minWall: 0.8 },
      brass: { label: 'Brass C360', density: 8.5, price: 12, mrr: 12000, finish: 2500, minWall: 0.8 },
      pom: { label: 'POM (Delrin)', density: 1.41, price: 12, mrr: 30000, finish: 4000, minWall: 1.5 },
    },
  },
};
const TECH = {
  fdm: { label: 'FDM', minWall: 0.8, overhang: 45, bed: [256, 256, 256], flow: 8 },      // flow: mm³/s including travel
  sla: { label: 'SLA', minWall: 0.5, overhang: 45, bed: [145, 145, 175], layer: 0.05, layerTime: 7 },
  sls: { label: 'SLS', minWall: 0.8, overhang: null, bed: [300, 300, 300], layer: 0.1, layerTime: 9 },
};
const AXES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const AXIS_NAME = ['+X', '−X', '+Y', '−Y', '+Z (top)', '−Z (bottom)'];

/* ---------- basic geometry ---------- */
function triInfo(P) {
  const n = P.length / 9, N = new Float64Array(n * 3), A = new Float64Array(n), C = new Float64Array(n * 3);
  for (let t = 0, i = 0; t < n; t++, i += 9) {
    const ux = P[i + 3] - P[i], uy = P[i + 4] - P[i + 1], uz = P[i + 5] - P[i + 2];
    const vx = P[i + 6] - P[i], vy = P[i + 7] - P[i + 1], vz = P[i + 8] - P[i + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const L = Math.hypot(nx, ny, nz);
    A[t] = L / 2; if (L > 0) { nx /= L; ny /= L; nz /= L; }
    N[3 * t] = nx; N[3 * t + 1] = ny; N[3 * t + 2] = nz;
    C[3 * t] = (P[i] + P[i + 3] + P[i + 6]) / 3; C[3 * t + 1] = (P[i + 1] + P[i + 4] + P[i + 7]) / 3; C[3 * t + 2] = (P[i + 2] + P[i + 5] + P[i + 8]) / 3;
  }
  return { n, N, A, C };
}
function bounds(P) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { const v = P[i + k]; if (v < min[k]) min[k] = v; if (v > max[k]) max[k] = v; }
  return { min, max, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] };
}
function volume(P) {
  let v = 0;
  for (let i = 0; i < P.length; i += 9) v += P[i] * (P[i + 4] * P[i + 8] - P[i + 5] * P[i + 7]) - P[i + 1] * (P[i + 3] * P[i + 8] - P[i + 5] * P[i + 6]) + P[i + 2] * (P[i + 3] * P[i + 7] - P[i + 4] * P[i + 6]);
  return Math.abs(v / 6);
}
const sum = a => { let s = 0; for (const v of a) s += v; return s; };
// spread at most `max` samples evenly over n triangles, keeping the largest ones
function sampleTris(info, max) {
  const all = Array.from({ length: info.n }, (_, i) => i).filter(i => info.A[i] > 1e-9);
  if (all.length <= max) return all;
  all.sort((a, b) => info.A[b] - info.A[a]);
  const keep = all.slice(0, max >> 1), rest = all.slice(max >> 1), step = rest.length / (max - keep.length);
  for (let k = 0; k < max - keep.length; k++) keep.push(rest[Math.floor(k * step)]);
  return keep;
}

/* ---------- ray casting through a uniform grid ---------- */
function buildGrid(P) {
  const n = P.length / 9, b = bounds(P), L = Math.max(...b.size, 1e-6);
  const target = Math.min(64, Math.max(4, Math.round(Math.cbrt(n) * 2))), cell = L / target;
  const min = b.min.map(v => v - cell * 1e-3), res = b.size.map(s => Math.min(128, Math.max(1, Math.ceil((s + cell * 2e-3) / cell))));
  const cells = new Array(res[0] * res[1] * res[2]);
  const ix = (v, k) => Math.min(res[k] - 1, Math.max(0, Math.floor((v - min[k]) / cell)));
  for (let t = 0, i = 0; t < n; t++, i += 9) {
    const lo = [0, 1, 2].map(k => ix(Math.min(P[i + k], P[i + 3 + k], P[i + 6 + k]), k)), hi = [0, 1, 2].map(k => ix(Math.max(P[i + k], P[i + 3 + k], P[i + 6 + k]), k));
    for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) {
      const c = x + res[0] * (y + res[1] * z); (cells[c] || (cells[c] = [])).push(t);
    }
  }
  return { P, min, cell, res, cells, max: [0, 1, 2].map(k => min[k] + res[k] * cell), stamp: new Int32Array(n), ray: 0 };
}
function rayTri(P, t, o, d) { // Möller–Trumbore, both sides
  const i = 9 * t, ax = P[i], ay = P[i + 1], az = P[i + 2];
  const e1x = P[i + 3] - ax, e1y = P[i + 4] - ay, e1z = P[i + 5] - az, e2x = P[i + 6] - ax, e2y = P[i + 7] - ay, e2z = P[i + 8] - az;
  const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x, det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-14) return Infinity;
  const inv = 1 / det, sx = o[0] - ax, sy = o[1] - ay, sz = o[2] - az, u = (sx * px + sy * py + sz * pz) * inv;
  if (u < -1e-9 || u > 1 + 1e-9) return Infinity;
  const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x, v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
  if (v < -1e-9 || u + v > 1 + 1e-9) return Infinity;
  const h = (e2x * qx + e2y * qy + e2z * qz) * inv;
  return h > 1e-7 ? h : Infinity;
}
// distance to the nearest triangle along the ray (Infinity if none); `skip` ignores the ray's own triangle
function raycast(G, o, d, skip = -1) {
  let t0 = 0, t1 = Infinity;
  for (let k = 0; k < 3; k++) {
    if (Math.abs(d[k]) < 1e-12) { if (o[k] < G.min[k] || o[k] > G.max[k]) return Infinity; continue; }
    const a = (G.min[k] - o[k]) / d[k], b = (G.max[k] - o[k]) / d[k];
    t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
  }
  if (t0 > t1) return Infinity;
  const stamp = ++G.ray, idx = [], step = [], tMax = [], tDelta = [];
  for (let k = 0; k < 3; k++) {
    const p = o[k] + d[k] * t0;
    idx[k] = Math.min(G.res[k] - 1, Math.max(0, Math.floor((p - G.min[k]) / G.cell)));
    step[k] = d[k] > 0 ? 1 : d[k] < 0 ? -1 : 0;
    tDelta[k] = step[k] ? G.cell / Math.abs(d[k]) : Infinity;
    tMax[k] = step[k] ? (G.min[k] + (idx[k] + (step[k] > 0 ? 1 : 0)) * G.cell - o[k]) / d[k] : Infinity;
  }
  let best = Infinity;
  for (;;) {
    const list = G.cells[idx[0] + G.res[0] * (idx[1] + G.res[1] * idx[2])];
    if (list) for (const t of list) {
      if (t === skip || G.stamp[t] === stamp) continue; G.stamp[t] = stamp;
      const h = rayTri(G.P, t, o, d); if (h < best) best = h;
    }
    const k = tMax[0] < tMax[1] ? (tMax[0] < tMax[2] ? 0 : 2) : (tMax[1] < tMax[2] ? 1 : 2);
    if (best <= tMax[k] || tMax[k] > t1) break;
    idx[k] += step[k]; if (idx[k] < 0 || idx[k] >= G.res[k]) break;
    tMax[k] += tDelta[k];
  }
  return best;
}

/* ---------- shared checks ---------- */
// thickness behind each sampled face: cast a ray inward along the face normal
function thinWalls(P, info, G, minWall, maxSamples = 1500) {
  const flagged = []; let thinnest = Infinity;
  for (const t of sampleTris(info, maxSamples)) {
    const n = [info.N[3 * t], info.N[3 * t + 1], info.N[3 * t + 2]], e = 1e-4;
    const o = [info.C[3 * t] - n[0] * e, info.C[3 * t + 1] - n[1] * e, info.C[3 * t + 2] - n[2] * e];
    const h = raycast(G, o, [-n[0], -n[1], -n[2]], t); if (!isFinite(h)) continue;
    const th = h + e; if (th < thinnest) thinnest = th;
    if (th < minWall - 1e-6) flagged.push(t);
  }
  return { thinnest, flagged };
}
// faces that need support when `down` points to the bed, and the rough support volume under them
function overhangs(P, info, down, angleDeg) {
  const cosLim = Math.cos(angleDeg * Math.PI / 180);
  let bed = Infinity; for (let i = 0; i < P.length; i += 3) bed = Math.min(bed, -(P[i] * down[0] + P[i + 1] * down[1] + P[i + 2] * down[2]));
  const flagged = []; let area = 0, vol = 0;
  for (let t = 0; t < info.n; t++) {
    const nd = info.N[3 * t] * down[0] + info.N[3 * t + 1] * down[1] + info.N[3 * t + 2] * down[2];
    if (nd <= cosLim) continue;
    const h = -(info.C[3 * t] * down[0] + info.C[3 * t + 1] * down[1] + info.C[3 * t + 2] * down[2]) - bed;
    if (h < 0.05) continue; // resting on the bed
    flagged.push(t); area += info.A[t]; vol += info.A[t] * nd * h;
  }
  return { flagged, area, vol };
}
const level = checks => checks.some(c => c.level === 'fail') ? 'fail' : checks.some(c => c.level === 'warn') ? 'warn' : 'ok';
const fmt = (v, d = 1) => (Math.round(v * 10 ** d) / 10 ** d).toString();

/* ---------- 3D printing ---------- */
function checkPrint(P, opts = {}) {
  const mat = PROCESSES.print.materials[opts.material || 'pla'], tech = TECH[mat.tech];
  const info = triInfo(P), b = bounds(P), V = volume(P), A = sum(info.A), G = buildGrid(P), checks = [], marks = {};
  const bed = tech.bed, fits = b.size.every((s, k) => s <= bed[k] + 1e-6);
  const sortedFit = [...b.size].sort((x, y) => x - y).every((s, k) => s <= [...bed].sort((x, y) => x - y)[k] + 1e-6);
  checks.push(fits ? { level: 'ok', title: 'Fits the printer', detail: `${b.size.map(s => fmt(s)).join(' × ')} mm inside a ${bed.join(' × ')} mm build volume.` }
    : sortedFit ? { level: 'warn', title: 'Fits only if turned', detail: `The part is ${b.size.map(s => fmt(s)).join(' × ')} mm. Rotate it to fit the ${bed.join(' × ')} mm build volume.` }
    : { level: 'fail', title: 'Too big for the printer', detail: `The part is ${b.size.map(s => fmt(s)).join(' × ')} mm but the build volume is ${bed.join(' × ')} mm. Split it into pieces.` });
  const wall = thinWalls(P, info, G, tech.minWall);
  if (wall.flagged.length) { marks.thin = wall.flagged; checks.push({ level: 'fail', title: 'Walls too thin', detail: `Thinnest wall is ${fmt(wall.thinnest, 2)} mm. ${tech.label} needs at least ${tech.minWall} mm. Thin areas are red.`, mark: 'thin' }); }
  else if (isFinite(wall.thinnest)) checks.push({ level: 'ok', title: 'Wall thickness', detail: `Thinnest wall is ${fmt(wall.thinnest, 2)} mm (at least ${tech.minWall} mm needed).` });
  let sup = { flagged: [], area: 0, vol: 0 }, bestDir = 5, down = AXES[5];
  if (tech.overhang) {
    const all = AXES.map(d => overhangs(P, info, d, tech.overhang)); sup = all[5];
    bestDir = all.reduce((bi, s, i) => s.area < all[bi].area - 1e-6 ? i : bi, 5);
    if (sup.area > 1) {
      marks.support = sup.flagged;
      const better = bestDir !== 5 && all[bestDir].area < sup.area * 0.7; if (better) down = AXES[bestDir];
      checks.push({ level: 'warn', title: 'Needs support', detail: `${fmt(sup.area / 100)} cm² overhangs more than ${tech.overhang}° and needs support (amber).${better ? ` Printing with the ${AXIS_NAME[bestDir]} face down cuts that to ${fmt(all[bestDir].area / 100)} cm².` : ''}`, mark: 'support' });
    } else checks.push({ level: 'ok', title: 'No support needed', detail: `No face overhangs more than ${tech.overhang}° in this orientation.` });
  } else checks.push({ level: 'ok', title: 'No support needed', detail: 'SLS prints in a bed of powder, so overhangs need no support.' });
  // time and material
  let printed, seconds;
  if (mat.tech === 'fdm') {
    const shell = Math.min(V, A * 1.0), infill = opts.infill ?? 0.2;
    printed = shell + (V - shell) * infill + sup.vol * 0.2;
    seconds = printed / tech.flow + (b.size[2] / 0.2) * 2;
  } else if (mat.tech === 'sla') { printed = V * 1.1; seconds = (b.size[2] / tech.layer) * tech.layerTime; }
  else { printed = V; seconds = (b.size[2] / tech.layer) * tech.layerTime * 0.15; } // SLS: share of a nested build
  const massG = printed * mat.density / 1000, partG = V * mat.density / 1000;
  return {
    process: 'print', level: level(checks), checks, marks, info: { volume: V, area: A, size: b.size },
    est: { seconds, materialKg: massG / 1000, price: mat.price, partMassG: partG, usedMassG: massG, note: mat.tech === 'fdm' ? `${Math.round((opts.infill ?? 0.2) * 100)}% infill, 0.2 mm layers` : `${tech.layer} mm layers` },
    file: 'stl', down, // down: the direction to put on the bed (the suggested orientation, else as modelled)
  };
}

/* ---------- laser cutting ---------- */
// a laser cuts flat parts: every face is either a cap (normal along one axis) or a wall (normal across it)
function plateAxis(P, info, b) {
  const total = sum(info.A); let best = null;
  for (let a = 0; a < 3; a++) {
    let ok = 0, wall = 0, capBad = 0;
    for (let t = 0; t < info.n; t++) {
      const na = Math.abs(info.N[3 * t + a]);
      if (na > 0.999) { ok += info.A[t]; const c = info.C[3 * t + a]; if (Math.abs(c - b.min[a]) > 1e-3 && Math.abs(c - b.max[a]) > 1e-3) capBad += info.A[t]; }
      else if (na < 0.02) { ok += info.A[t]; wall += info.A[t]; }
    }
    if (ok >= total * 0.995 && capBad <= total * 0.005 && wall > 0 && (!best || b.size[a] < best.t)) best = { axis: a, t: b.size[a], wall };
  }
  return best;
}
function wallLoops(P, info, axis) { // connected groups of wall faces: the outline and each hole
  const walls = []; for (let t = 0; t < info.n; t++) if (Math.abs(info.N[3 * t + axis]) < 0.02 && info.A[t] > 1e-9) walls.push(t);
  const parent = new Map(), find = x => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
  const key = (i) => `${Math.round(P[i] * 1000)},${Math.round(P[i + 1] * 1000)},${Math.round(P[i + 2] * 1000)}`, owner = new Map();
  for (const t of walls) { parent.set(t, t); for (let k = 0; k < 3; k++) { const v = key(9 * t + 3 * k); if (owner.has(v)) { const a = find(owner.get(v)), c = find(t); if (a !== c) parent.set(a, c); } else owner.set(v, t); } }
  const groups = new Map(); for (const t of walls) { const r = find(t); (groups.get(r) || groups.set(r, []).get(r)).push(t); }
  return [...groups.values()].map(ts => ({ tris: ts, area: ts.reduce((s, t) => s + info.A[t], 0) }));
}
function checkLaser(P, opts = {}) {
  const mat = PROCESSES.laser.materials[opts.material || 'steel'];
  const info = triInfo(P), b = bounds(P), V = volume(P), checks = [], marks = {};
  const plate = plateAxis(P, info, b);
  if (!plate) {
    checks.push({ level: 'fail', title: 'Not a flat part', detail: 'A laser cuts flat sheet, so the part must have the same thickness everywhere and straight sides. Try CNC milling or 3D printing instead.' });
    return { process: 'laser', level: 'fail', checks, marks, info: { volume: V, size: b.size }, est: null };
  }
  const t = plate.t, [u, v] = [0, 1, 2].filter(k => k !== plate.axis);
  checks.push(t <= mat.maxT + 1e-6 ? { level: 'ok', title: `Flat plate, ${fmt(t, 2)} mm thick`, detail: `${mat.label} cuts up to ${mat.maxT} mm. The cut profile is ${fmt(b.size[u])} × ${fmt(b.size[v])} mm.` }
    : { level: 'fail', title: `Too thick: ${fmt(t, 2)} mm`, detail: `Lasers cut ${mat.label.toLowerCase()} up to about ${mat.maxT} mm. Use a thinner plate, waterjet or CNC.` });
  const loops = wallLoops(P, info, plate.axis).map(l => ({ ...l, perim: l.area / t })).sort((a, c) => c.perim - a.perim);
  const minHole = Math.max(mat.minHole * t, 0.5), small = loops.slice(1).filter(l => l.perim / Math.PI < minHole - 1e-6);
  if (small.length) { marks.thin = small.flatMap(l => l.tris); checks.push({ level: 'warn', title: `${small.length} hole${small.length > 1 ? 's' : ''} too small`, detail: `Holes under about Ø${fmt(minHole)} mm in ${fmt(t, 2)} mm ${mat.label.toLowerCase()} come out rough or close up. Drill them afterwards or make them bigger (red).`, mark: 'thin' }); }
  else if (loops.length > 1) checks.push({ level: 'ok', title: `${loops.length - 1} hole${loops.length > 2 ? 's' : ''}`, detail: `All holes are at least Ø${fmt(minHole)} mm, big enough to cut cleanly.` });
  const cut = plate.wall / t, pierces = loops.length, speed = mat.k / t; // mm/min
  const seconds = cut / speed * 60 + pierces * (0.5 + 0.15 * t) + 10;
  const sheetMassG = (b.size[u] + 10) * (b.size[v] + 10) * t * mat.density / 1000;
  return {
    process: 'laser', level: level(checks), checks, marks, info: { volume: V, size: b.size, thickness: t, cutLength: cut, pierces },
    est: { seconds, materialKg: sheetMassG / 1000, price: mat.price, partMassG: V * mat.density / 1000, usedMassG: sheetMassG, note: `${fmt(cut / 1000, 2)} m of cut, ${pierces} pierce${pierces > 1 ? 's' : ''}, ${fmt(speed / 1000, 2)} m/min` },
    file: 'dxf', profile: profileSegments(P, info, plate, b),
    // the profile's x, y run along world axes u, v from the part's corner; the cut face is the top along `axis`
    frame: { u, v, w: plate.axis, o: [b.min[u], b.min[v], b.max[plate.axis]] },
  };
}
// the outline seen along the plate axis: top edges of the walls, as 2D segments starting at 0,0
function profileSegments(P, info, plate, b) {
  const a = plate.axis, [u, v] = [0, 1, 2].filter(k => k !== a), top = b.max[a], segs = [], seen = new Set();
  for (let t = 0; t < info.n; t++) {
    if (Math.abs(info.N[3 * t + a]) >= 0.02) continue;
    for (const [i, j] of [[0, 1], [1, 2], [2, 0]]) {
      const pi = 9 * t + 3 * i, pj = 9 * t + 3 * j;
      if (Math.abs(P[pi + a] - top) > 1e-3 || Math.abs(P[pj + a] - top) > 1e-3) continue;
      const s = [P[pi + u] - b.min[u], P[pi + v] - b.min[v], P[pj + u] - b.min[u], P[pj + v] - b.min[v]].map(x => Math.round(x * 1000) / 1000);
      if (Math.hypot(s[2] - s[0], s[3] - s[1]) < 1e-3) continue;
      const k1 = `${s[0]},${s[1]},${s[2]},${s[3]}`, k2 = `${s[2]},${s[3]},${s[0]},${s[1]}`; if (seen.has(k1) || seen.has(k2)) continue;
      seen.add(k1); segs.push(s);
    }
  }
  return segs;
}
function toDXF(segs) {
  const o = ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES'];
  for (const [x1, y1, x2, y2] of segs) o.push('0', 'LINE', '8', 'CUT', '10', x1, '20', y1, '30', '0', '11', x2, '21', y2, '31', '0');
  o.push('0', 'ENDSEC', '0', 'EOF'); return o.join('\n');
}

/* ---------- CNC milling ---------- */
function checkCNC(P, opts = {}) {
  const mat = PROCESSES.cnc.materials[opts.material || 'al6061'];
  const info = triInfo(P), b = bounds(P), V = volume(P), A = sum(info.A), G = buildGrid(P), checks = [], marks = {};
  // which tool directions can reach each face: the face must not point away and nothing may block the way out
  const reach = new Map(), weight = new Map(), undercut = [];
  for (const t of sampleTris(info, 2500)) {
    const n = [info.N[3 * t], info.N[3 * t + 1], info.N[3 * t + 2]], o = [info.C[3 * t] + n[0] * 1e-3, info.C[3 * t + 1] + n[1] * 1e-3, info.C[3 * t + 2] + n[2] * 1e-3];
    const dirs = []; AXES.forEach((d, i) => { const nd = n[0] * d[0] + n[1] * d[1] + n[2] * d[2]; if (nd > -0.02 && !isFinite(raycast(G, o, d, t))) dirs.push([i, (nd > 0.3 ? 1 : 0.25) * (i >= 4 ? 1.1 : 1)]); });
    if (dirs.length) reach.set(t, dirs.map(x => x[0])), weight.set(t, dirs); else undercut.push(t);
  }
  let left = new Map(reach); const setups = [];
  while (left.size) { // fewest setups: repeatedly take the direction that reaches the most remaining area,
    // preferring faces that look at the cutter over ones it reaches only with its side, and top/bottom setups
    const cover = AXES.map(() => 0); for (const t of left.keys()) for (const [d, w] of weight.get(t)) cover[d] += info.A[t] * w;
    const d = cover.indexOf(Math.max(...cover)); setups.push(d);
    left = new Map([...left].filter(([, ds]) => !ds.includes(d)));
  }
  if (undercut.length) { marks.undercut = undercut; checks.push({ level: 'fail', title: 'Undercuts', detail: `${fmt(undercut.reduce((s, t) => s + info.A[t], 0) / 100)} cm² can't be reached by a 3-axis cutter from any side (purple). Open those areas up, split the part, or use 5-axis machining.`, mark: 'undercut' }); }
  checks.push({ level: setups.length > 2 ? 'warn' : 'ok', title: `${setups.length} setup${setups.length > 1 ? 's' : ''}`, detail: `Machined from ${setups.map(i => AXIS_NAME[i]).join(', ')}.${setups.length > 2 ? ' Each extra setup adds cost; try to keep features on two opposite sides.' : ''}` });
  const wall = thinWalls(P, info, G, mat.minWall);
  if (wall.flagged.length) { marks.thin = wall.flagged; checks.push({ level: 'warn', title: 'Thin walls', detail: `Thinnest wall is ${fmt(wall.thinnest, 2)} mm. ${mat.label} walls under ${mat.minWall} mm chatter or bend while cutting (red).`, mark: 'thin' }); }
  checks.push({ level: 'info', title: 'Inside corners', detail: 'Inside corners get the cutter’s radius, at least R3 with a Ø6 mm cutter. Round them in the model to match.' });
  const stock = b.size.map(s => Math.ceil(s + 6)), stockV = stock[0] * stock[1] * stock[2], removed = Math.max(0, stockV - V);
  const minutes = removed / mat.mrr + A / mat.finish + setups.length * 15 + 10;
  return {
    process: 'cnc', level: level(checks), checks, marks, info: { volume: V, area: A, size: b.size, stock, setups: setups.length, dirs: setups, undercutArea: undercut.reduce((s, t) => s + info.A[t], 0) },
    est: { seconds: minutes * 60, materialKg: stockV * mat.density / 1e6, price: mat.price, partMassG: V * mat.density / 1000, usedMassG: stockV * mat.density / 1000, note: `stock ${stock.join(' × ')} mm, ${fmt(removed / 1000)} cm³ removed`, setupCount: setups.length },
    file: 'stl',
  };
}

/* ---------- money ---------- */
// cost per part and for the batch; the setup fee is charged once per order (per setup for CNC)
function quote(result, qty, rates, price) {
  if (!result.est) return null;
  const q = Math.max(1, Math.round(qty || 1)), e = result.est;
  const material = e.materialKg * (price ?? e.price), machine = e.seconds / 3600 * rates.machine;
  const setup = rates.setup * (result.process === 'cnc' ? Math.max(1, e.setupCount || 1) : 1);
  const unit = material + machine + setup / q;
  return { qty: q, material, machine, setup, unit, total: unit * q };
}

const check = (process, P, opts) => (process === 'laser' ? checkLaser : process === 'cnc' ? checkCNC : checkPrint)(P, opts);
return { PROCESSES, TECH, AXES, AXIS_NAME, sampleTris, thinWalls, wallLoops, check, checkPrint, checkLaser, checkCNC, quote, toDXF, triInfo, bounds, volume, buildGrid, raycast };
});
