// Planform Scan: scan to solid for Planform 3D. Rebuild a part from a scanned STL, OBJ or PLY mesh:
//   reading    PLY (ASCII and binary), and STL or OBJ through planform-mesh.js, welded into shared vertices
//   repair     drop degenerate, duplicate and non-manifold faces, wind every face the same way and outward,
//              fill holes; a watertight report (open edges, non-manifold edges, holes, shells, volume)
//   reduce     quadric error decimation (Garland & Heckbert 1997) and Taubin smoothing (no shrinking)
//   segment    split the mesh into regions by normals (sharp edges) or by curvature (tangent edges too)
//   fit        planes, spheres, cylinders and cones by least squares (Levenberg-Marquardt on the true
//              distances) after RANSAC on points with their normals; every fit reports its RMS error
//   section    cut the mesh with a plane, fit lines, arcs and circles to the cut, and make an editable
//              Part Design sketch from them (the main way to rebuild a scanned part)
//   solid      the mesh as a faceted solid (kernel.py op 'meshsolid' sews the triangles), or, where every
//              region is a fitted plane or cylinder that closes up, exact planar and cylindrical faces
//   deviation  the distance of every point of a rebuilt body from the scan, for a colour map
//   freeform   regions no primitive fits go to fitSurface of planform-nurbs.js, when that is loaded
// A mesh here is { V: [[x, y, z]], T: [[a, b, c]] } with T indexing V. Pure maths, no dependencies:
// Planform 3D loads it as window.PlanformScan, node with require().
(function (root, factory) {
  const m = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformScan = m;
})(typeof self !== 'undefined' ? self : this, function (root) {
'use strict';

const D2R = Math.PI / 180;
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(a[0], a[1], a[2]);
const unit = a => { const L = len(a); return L > 1e-300 ? [a[0] / L, a[1] / L, a[2] / L] : [0, 0, 0]; };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function frameNormalTo(n) { const ax = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], u = unit(sub(ax, mul(n, dot(ax, n)))); return { u, v: cross(n, u) }; }
const rmsOf = r => Math.sqrt(r.reduce((s, v) => s + v * v, 0) / (r.length || 1));
const maxAbs = r => r.reduce((s, v) => Math.max(s, Math.abs(v)), 0);
function rng(seed) { let s = seed >>> 0 || 1; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/* =================== linear algebra =================== */
// eigenvalues (ascending) and unit eigenvectors of a symmetric 3×3 matrix, by Jacobi rotations
function eigSym3(M) {
  const a = M.map(r => r.slice()), V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 60; sweep++) {
    if (Math.abs(a[0][1]) + Math.abs(a[0][2]) + Math.abs(a[1][2]) < 1e-300) break;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(a[p][q]) < 1e-300) continue;
      const th = (a[q][q] - a[p][p]) / (2 * a[p][q]), t = (th >= 0 ? 1 : -1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) { const x = a[k][p], y = a[k][q]; a[k][p] = c * x - s * y; a[k][q] = s * x + c * y; }
      for (let k = 0; k < 3; k++) { const x = a[p][k], y = a[q][k]; a[p][k] = c * x - s * y; a[q][k] = s * x + c * y; }
      for (let k = 0; k < 3; k++) { const x = V[k][p], y = V[k][q]; V[k][p] = c * x - s * y; V[k][q] = s * x + c * y; }
    }
  }
  const ix = [0, 1, 2].sort((i, j) => a[i][i] - a[j][j]);
  return { values: ix.map(i => a[i][i]), vectors: ix.map(i => [V[0][i], V[1][i], V[2][i]]) };
}
// solve A x = b (Gaussian elimination with partial pivoting); null when A is singular
function solve(A, b) {
  const n = b.length, M = A.map((r, i) => r.concat([b[i]]));
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-300) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) { const f = M[r][c] / M[c][c]; if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) { let s = M[r][n]; for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k]; x[r] = s / M[r][r]; }
  return x.every(Number.isFinite) ? x : null;
}
// Levenberg-Marquardt over a local parameterisation: step(state, delta) gives the state moved by delta (n numbers),
// resid(state) the residuals. The Jacobian is by forward differences.
function lm(state, n, step, resid, o = {}) {
  let s = state, r = resid(s), cost = r.reduce((a, v) => a + v * v, 0), lam = 1e-3;
  const h = o.h || 1e-7;
  for (let it = 0; it < (o.iters || 60); it++) {
    const J = [];
    for (let j = 0; j < n; j++) { const d = new Array(n).fill(0); d[j] = h; const rj = resid(step(s, d)); J.push(rj.map((v, i) => (v - r[i]) / h)); }
    const A = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => { let t = 0; const a = J[i], b = J[j]; for (let k = 0; k < a.length; k++) t += a[k] * b[k]; return t; }));
    const g = J.map(a => { let t = 0; for (let k = 0; k < a.length; k++) t += a[k] * r[k]; return -t; });
    const top = Math.max(...A.map((row, i) => row[i]), 1e-300);
    let moved = false, small = false;
    for (let tries = 0; tries < 12; tries++) {
      const B = A.map((row, i) => row.map((v, j) => i === j ? v + lam * (v + top * 1e-9) : v)), d = solve(B, g);
      if (!d) { lam *= 10; continue; }
      const sn = step(s, d), rn = resid(sn), cn = rn.reduce((a, v) => a + v * v, 0);
      if (Number.isFinite(cn) && cn <= cost) { small = cost - cn <= 1e-14 * Math.max(cost, 1e-300) || Math.hypot(...d) < 1e-13; s = sn; r = rn; cost = cn; lam = Math.max(lam / 10, 1e-15); moved = true; break; }
      lam *= 10;
    }
    if (!moved || small) break;
  }
  return { s, r, cost };
}

/* =================== reading =================== */
class ScanError extends Error {}
const PLY_TYPES = { char: 'Int8', int8: 'Int8', uchar: 'Uint8', uint8: 'Uint8', short: 'Int16', int16: 'Int16', ushort: 'Uint16', uint16: 'Uint16',
  int: 'Int32', int32: 'Int32', uint: 'Uint32', uint32: 'Uint32', float: 'Float32', float32: 'Float32', double: 'Float64', float64: 'Float64' };
const PLY_SIZE = { Int8: 1, Uint8: 1, Int16: 2, Uint16: 2, Int32: 4, Uint32: 4, Float32: 4, Float64: 8 };
// a PLY file (ASCII, binary little- or big-endian): its vertices and faces, polygons split into fans
function parsePLY(buf) {
  const bytes = new Uint8Array(buf), head = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 65536)));
  if (!/^ply\r?\n/.test(head)) throw new ScanError('This is not a PLY file (it does not start with "ply").');
  const end = head.search(/end_header\r?\n/); if (end < 0) throw new ScanError('This PLY file has no end_header line.');
  const hdr = head.slice(0, end), bodyAt = new TextEncoder().encode(head.slice(0, end) + head.slice(end).match(/end_header\r?\n/)[0]).length;
  let format = 'ascii'; const els = [];
  for (const raw of hdr.split(/\r?\n/)) {
    const p = raw.trim().split(/\s+/);
    if (p[0] === 'format') format = p[1];
    else if (p[0] === 'element') els.push({ name: p[1], count: +p[2], props: [] });
    else if (p[0] === 'property' && els.length) {
      const e = els[els.length - 1];
      if (p[1] === 'list') { const ct = PLY_TYPES[p[2]], it = PLY_TYPES[p[3]]; if (!ct || !it) throw new ScanError(`Unknown PLY type in "${raw.trim()}".`); e.props.push({ name: p[4], list: true, ct, it }); }
      else { const t = PLY_TYPES[p[1]]; if (!t) throw new ScanError(`Unknown PLY type ${p[1]}.`); e.props.push({ name: p[2], t }); }
    }
  }
  const V = [], T = [];
  const take = (e, rec) => {
    if (e.name === 'vertex') V.push([+rec.x, +rec.y, +rec.z]);
    else if (e.name === 'face') { const ix = rec.vertex_indices || rec.vertex_index; if (ix) for (let k = 1; k < ix.length - 1; k++) T.push([ix[0], ix[k], ix[k + 1]]); }
  };
  if (format === 'ascii') {
    const tok = new TextDecoder().decode(bytes.subarray(bodyAt)).split(/\s+/).filter(Boolean); let at = 0;
    for (const e of els) for (let i = 0; i < e.count; i++) {
      const rec = {};
      for (const p of e.props) { if (p.list) { const n = +tok[at++]; rec[p.name] = tok.slice(at, at + n).map(Number); at += n; } else rec[p.name] = +tok[at++]; }
      take(e, rec);
    }
  } else if (format === 'binary_little_endian' || format === 'binary_big_endian') {
    const dv = new DataView(buf), le = format === 'binary_little_endian'; let at = bodyAt;
    const rd = t => { if (at + PLY_SIZE[t] > dv.byteLength) throw new ScanError('This PLY file is cut short.'); const v = dv['get' + t](at, le); at += PLY_SIZE[t]; return v; };
    for (const e of els) for (let i = 0; i < e.count; i++) {
      const rec = {};
      for (const p of e.props) { if (p.list) { const n = rd(p.ct), a = new Array(n); for (let k = 0; k < n; k++) a[k] = rd(p.it); rec[p.name] = a; } else rec[p.name] = rd(p.t); }
      take(e, rec);
    }
  } else throw new ScanError(`Unknown PLY format ${format}.`);
  if (!V.length) throw new ScanError('This PLY file has no vertices.');
  if (T.some(t => t.some(i => !(i >= 0 && i < V.length)))) throw new ScanError('This PLY file has a face that points to a missing vertex.');
  if (!T.length) throw new ScanError('This PLY file has no faces: a point cloud needs meshing first.');
  return { V, T };
}
// a mesh as a triangle soup (9 numbers per triangle), for planform-mesh.js and the page
function toSoup(m) { const out = new Float32Array(m.T.length * 9); m.T.forEach((t, i) => { for (let k = 0; k < 3; k++) out.set(m.V[t[k]], i * 9 + k * 3); }); return out; }
function plySoup(buf) { return toSoup(parsePLY(buf)); }
// a soup welded into shared vertices (corners closer than tol are one vertex)
function weld(soup, tol = 1e-6) {
  const map = new Map(), V = [], T = [], key = (x, y, z) => `${Math.round(x / tol)},${Math.round(y / tol)},${Math.round(z / tol)}`;
  for (let i = 0; i + 8 < soup.length; i += 9) {
    const t = [];
    for (let k = 0; k < 9; k += 3) { const x = soup[i + k], y = soup[i + k + 1], z = soup[i + k + 2], kk = key(x, y, z); let id = map.get(kk); if (id === undefined) { id = V.length; map.set(kk, id); V.push([x, y, z]); } t.push(id); }
    T.push(t);
  }
  return { V, T };
}
function read(name, buf, Mesh) {
  if (/\.ply$/i.test(name)) return parsePLY(buf);
  const M = Mesh || (typeof module === 'object' && module.exports ? require('./planform-mesh.js') : root.PlanformMesh);
  if (!M) throw new ScanError('The mesh reader (planform-mesh.js) did not load.');
  return weld(M.read(name, buf));
}
const cloneMesh = m => ({ V: m.V.map(v => v.slice()), T: m.T.map(t => t.slice()) });

/* =================== topology and the watertight report =================== */
const triN = (m, t) => cross(sub(m.V[t[1]], m.V[t[0]]), sub(m.V[t[2]], m.V[t[0]])); // twice the area, along the normal
const triArea = (m, t) => len(triN(m, t)) / 2;
const isDegenerate = (m, t) => t[0] === t[1] || t[1] === t[2] || t[0] === t[2] || !(triArea(m, t) > 1e-14);
const eKey = (a, b) => a < b ? a + ':' + b : b + ':' + a;
const dirIn = (t, a, b) => (t[0] === a && t[1] === b) || (t[1] === a && t[2] === b) || (t[2] === a && t[0] === b);
// every undirected edge: the faces on it
function edgeMap(m, skip) {
  const E = new Map();
  m.T.forEach((t, f) => { if (skip && skip[f]) return; for (let k = 0; k < 3; k++) { const a = t[k], b = t[(k + 1) % 3], K = eKey(a, b); let e = E.get(K); if (!e) E.set(K, e = { a: Math.min(a, b), b: Math.max(a, b), f: [] }); e.f.push(f); } });
  return E;
}
// the boundary of the mesh as loops of vertices, in the direction of the faces' own edges
function boundaryLoops(m, faces) {
  const use = faces ? new Set(faces) : null, E = edgeMap(m), next = new Map();
  m.T.forEach((t, f) => {
    if (use && !use.has(f)) return;
    for (let k = 0; k < 3; k++) {
      const a = t[k], b = t[(k + 1) % 3], e = E.get(eKey(a, b));
      const others = use ? e.f.filter(g => use.has(g)) : e.f;
      if (others.length === 1) { if (!next.has(a)) next.set(a, []); next.get(a).push(b); }
    }
  });
  const loops = [];
  for (const [s] of next) {
    while (next.get(s) && next.get(s).length) {
      const L = [s]; let v = next.get(s).pop(), guard = 0;
      while (v !== s && guard++ < 1e7) { L.push(v); const nx = next.get(v); if (!nx || !nx.length) break; v = nx.pop(); }
      loops.push(L);
    }
  }
  return loops;
}
function components(m, skip) {
  const E = edgeMap(m, skip), par = m.T.map((_, i) => i), find = i => { while (par[i] !== i) i = par[i] = par[par[i]]; return i; };
  for (const e of E.values()) for (let k = 1; k < e.f.length; k++) { const a = find(e.f[0]), b = find(e.f[k]); if (a !== b) par[a] = b; }
  const by = new Map(); m.T.forEach((_, f) => { if (skip && skip[f]) return; const r = find(f); if (!by.has(r)) by.set(r, []); by.get(r).push(f); });
  return [...by.values()];
}
function signedVolume(m, faces) {
  let v = 0;
  for (const f of faces || m.T.keys()) { const [a, b, c] = m.T[f].map(i => m.V[i]); v += dot(a, cross(b, c)); }
  return v / 6;
}
function report(m) {
  let degenerate = 0, duplicates = 0; const seen = new Set(), skip = [];
  m.T.forEach((t, f) => { if (isDegenerate(m, t)) { degenerate++; skip[f] = true; return; } const k = t.slice().sort((a, b) => a - b).join(','); if (seen.has(k)) duplicates++; seen.add(k); });
  const E = edgeMap(m, skip); let open = 0, nonManifold = 0, flipped = 0;
  for (const e of E.values()) {
    if (e.f.length === 1) open++; else if (e.f.length > 2) nonManifold++;
    else if (dirIn(m.T[e.f[0]], e.a, e.b) === dirIn(m.T[e.f[1]], e.a, e.b)) flipped++;
  }
  const holes = open ? boundaryLoops({ V: m.V, T: m.T.filter((_, f) => !skip[f]) }).length : 0, shells = components(m, skip).length;
  let area = 0; m.T.forEach((t, f) => { if (!skip[f]) area += triArea(m, t); });
  const vol = signedVolume({ V: m.V, T: m.T.filter((_, f) => !skip[f]) });
  const watertight = !open && !nonManifold && !flipped && !degenerate && !duplicates && m.T.length > 0;
  return { triangles: m.T.length, vertices: m.V.length, openEdges: open, nonManifoldEdges: nonManifold, flippedEdges: flipped, degenerate, duplicates, holes, shells, area, volume: Math.abs(vol), inward: vol < 0, watertight };
}
// one line for the page: "watertight, 1 shell, 12.3 cm³" or what is wrong
function describe(r) {
  if (r.watertight) return `Watertight: ${r.shells} shell${r.shells > 1 ? 's' : ''}, ${r.triangles.toLocaleString()} triangles, volume ${(r.volume / 1000).toFixed(2)} cm³`;
  const w = [];
  if (r.holes) w.push(`${r.holes} hole${r.holes > 1 ? 's' : ''} (${r.openEdges} open edges)`);
  if (r.nonManifoldEdges) w.push(`${r.nonManifoldEdges} non-manifold edge${r.nonManifoldEdges > 1 ? 's' : ''}`);
  if (r.flippedEdges) w.push(`${r.flippedEdges} edge${r.flippedEdges > 1 ? 's' : ''} between faces wound opposite ways`);
  if (r.duplicates) w.push(`${r.duplicates} duplicate face${r.duplicates > 1 ? 's' : ''}`);
  if (r.degenerate) w.push(`${r.degenerate} degenerate face${r.degenerate > 1 ? 's' : ''}`);
  return `Not watertight: ${w.join(', ') || 'no faces'}`;
}
function compact(m) {
  const map = new Map(), V = [], T = [];
  for (const t of m.T) T.push(t.map(i => { let j = map.get(i); if (j === undefined) { j = V.length; map.set(i, j); V.push(m.V[i]); } return j; }));
  return { V, T };
}

/* =================== repair =================== */
// triangulate a loop of vertices (indices into V) in the plane that fits it best; triangles keep the loop's order
function fillLoop(V, loop) {
  const P = loop.map(i => V[i]); let n = [0, 0, 0];
  for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; n = add(n, [(a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])]); }
  if (P.length === 3) return { tris: [loop.slice()], add: [] };
  n = unit(n); if (!len(n)) n = [0, 0, 1];
  const F = frameNormalTo(n), q = P.map(p => [dot(p, F.u), dot(p, F.v)]), idx = loop.map((_, k) => k), tris = [];
  const cr = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const inside = (p, a, b, c) => cr(a, b, p) > 1e-12 && cr(b, c, p) > 1e-12 && cr(c, a, p) > 1e-12;
  let guard = 0;
  while (idx.length > 3 && guard++ < 10 * loop.length * loop.length) {
    let cut = -1;
    for (let k = 0; k < idx.length; k++) {
      const a = q[idx[(k + idx.length - 1) % idx.length]], b = q[idx[k]], c = q[idx[(k + 1) % idx.length]];
      if (cr(a, b, c) <= 1e-12) continue;
      if (idx.some(j => j !== idx[k] && j !== idx[(k + 1) % idx.length] && j !== idx[(k + idx.length - 1) % idx.length] && inside(q[j], a, b, c))) continue;
      cut = k; break;
    }
    if (cut < 0) break;
    tris.push([loop[idx[(cut + idx.length - 1) % idx.length]], loop[idx[cut]], loop[idx[(cut + 1) % idx.length]]]); idx.splice(cut, 1);
  }
  if (idx.length === 3) { tris.push(idx.map(k => loop[k])); return { tris, add: [] }; }
  // not a simple outline in any plane: fan the rest from a new vertex at its centre
  const c = mul(idx.reduce((s, k) => add(s, P[k]), [0, 0, 0]), 1 / idx.length), ci = V.length;
  for (let k = 0; k < idx.length; k++) tris.push([loop[idx[k]], loop[idx[(k + 1) % idx.length]], ci]);
  return { tris, add: [c] };
}
// repair: o.fill (default true) fills holes of up to o.maxHole edges (default all)
function repair(m0, o = {}) {
  let m = cloneMesh(m0); const log = { degenerate: 0, duplicates: 0, nonManifold: 0, flipped: 0, holes: 0, added: 0, outward: 0 };
  // degenerate and duplicate faces (a face listed twice, either way round)
  const seen = new Set();
  m.T = m.T.filter(t => { if (isDegenerate(m, t)) { log.degenerate++; return false; } const k = t.slice().sort((a, b) => a - b).join(','); if (seen.has(k)) { log.duplicates++; return false; } seen.add(k); return true; });
  // non-manifold edges: keep the two largest faces on each
  for (let pass = 0; pass < 5; pass++) {
    const E = edgeMap(m), drop = new Set();
    // keep the two faces best joined to the rest (a fin hanging off an edge has its other edges open), then the largest
    const joined = f => { const t = m.T[f]; let n = 0; for (let k = 0; k < 3; k++) if (E.get(eKey(t[k], t[(k + 1) % 3])).f.length >= 2) n++; return n; };
    for (const e of E.values()) if (e.f.length > 2) e.f.slice().sort((a, b) => joined(b) - joined(a) || triArea(m, m.T[b]) - triArea(m, m.T[a])).slice(2).forEach(f => drop.add(f));
    if (!drop.size) break;
    log.nonManifold += drop.size; m.T = m.T.filter((_, f) => !drop.has(f));
  }
  // one winding: walk each shell, turning a neighbour over when it runs along a shared edge the same way
  const orient = () => {
    const E = edgeMap(m), nb = m.T.map(() => []);
    for (const e of E.values()) if (e.f.length === 2) { nb[e.f[0]].push([e.f[1], e.a, e.b]); nb[e.f[1]].push([e.f[0], e.a, e.b]); }
    const done = new Uint8Array(m.T.length); let flips = 0;
    for (let s = 0; s < m.T.length; s++) {
      if (done[s]) continue; done[s] = 1; const queue = [s];
      while (queue.length) {
        const f = queue.pop();
        for (const [g, a, b] of nb[f]) {
          if (done[g]) continue; done[g] = 1;
          if (dirIn(m.T[f], a, b) === dirIn(m.T[g], a, b)) { m.T[g].reverse(); flips++; }
          queue.push(g);
        }
      }
    }
    return flips;
  };
  log.flipped = orient();
  // holes
  if (o.fill !== false) {
    for (const L of boundaryLoops(m)) {
      if (L.length < 3 || (o.maxHole && L.length > o.maxHole)) continue;
      const r = fillLoop(m.V, L.slice().reverse()); // the new faces run along the hole's edges the other way
      for (const p of r.add) m.V.push(p);
      m.T.push(...r.tris); log.holes++; log.added += r.tris.length;
    }
  }
  // outward: a closed shell with a negative volume is inside out
  for (const C of components(m)) if (signedVolume(m, C) < 0) { for (const f of C) m.T[f].reverse(); log.outward++; }
  m = compact(m);
  return { mesh: m, log, report: report(m) };
}

/* =================== decimate and smooth =================== */
function neighbours(m) { const N = m.V.map(() => new Set()); for (const t of m.T) for (let k = 0; k < 3; k++) { N[t[k]].add(t[(k + 1) % 3]); N[t[k]].add(t[(k + 2) % 3]); } return N; }
function boundaryVerts(m) { const b = new Uint8Array(m.V.length); for (const e of edgeMap(m).values()) if (e.f.length === 1) { b[e.a] = 1; b[e.b] = 1; } return b; }
// Taubin λ|μ smoothing: a shrink step then an inflate step, so the part keeps its size; the boundary stays put
function smooth(m0, o = {}) {
  const m = cloneMesh(m0), N = neighbours(m).map(s => [...s]), fixed = boundaryVerts(m), lam = o.lambda || 0.5, mu = o.mu || -0.53;
  for (let it = 0; it < (o.iterations || 5); it++) for (const w of [lam, mu]) {
    const nv = m.V.map((p, i) => { if (fixed[i] || !N[i].length) return p; let c = [0, 0, 0]; for (const j of N[i]) c = add(c, m.V[j]); c = mul(c, 1 / N[i].length); return add(p, mul(sub(c, p), w)); });
    m.V = nv;
  }
  return m;
}
class Heap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(x) { const a = this.a; a.push(x); let i = a.length - 1; while (i) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
  pop() { const a = this.a, top = a[0], last = a.pop(); if (a.length) { a[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let s = i; if (l < a.length && a[l][0] < a[s][0]) s = l; if (r < a.length && a[r][0] < a[s][0]) s = r; if (s === i) break; [a[s], a[i]] = [a[i], a[s]]; i = s; } } return top; }
}
// quadric error edge collapse down to `target` triangles (Garland & Heckbert); open edges are held by
// heavy planes through them, and a collapse that would fold a face over or pinch the surface is skipped
function decimate(m0, target, o = {}) {
  const m = cloneMesh(m0), V = m.V, T = m.T, nV = V.length;
  target = Math.max(4, Math.floor(target));
  if (T.length <= target) return { mesh: m, removed: 0 };
  const alive = new Uint8Array(T.length).fill(1), dead = new Uint8Array(nV), ver = new Int32Array(nV), vf = V.map(() => new Set());
  T.forEach((t, i) => t.forEach(v => vf[v].add(i)));
  const Q = V.map(() => new Float64Array(10));
  const addQ = (q, a, b, c, d, w) => { q[0] += w * a * a; q[1] += w * a * b; q[2] += w * a * c; q[3] += w * a * d; q[4] += w * b * b; q[5] += w * b * c; q[6] += w * b * d; q[7] += w * c * c; q[8] += w * c * d; q[9] += w * d * d; };
  const E = edgeMap(m);
  T.forEach(t => { const nn = triN(m, t), A = len(nn) / 2; if (!(A > 0)) return; const n = mul(nn, 1 / (2 * A)), d = -dot(n, V[t[0]]); for (const v of t) addQ(Q[v], n[0], n[1], n[2], d, A); });
  const bw = o.boundaryWeight || 1000;
  for (const e of E.values()) if (e.f.length === 1) {
    const t = T[e.f[0]], fn = unit(triN(m, t)), ed = sub(V[e.b], V[e.a]), n = unit(cross(ed, fn)), d = -dot(n, V[e.a]), w = bw * dot(ed, ed);
    addQ(Q[e.a], n[0], n[1], n[2], d, w); addQ(Q[e.b], n[0], n[1], n[2], d, w);
  }
  const err = (q, p) => { const [x, y, z] = p; return q[0] * x * x + 2 * q[1] * x * y + 2 * q[2] * x * z + 2 * q[3] * x + q[4] * y * y + 2 * q[5] * y * z + 2 * q[6] * y + q[7] * z * z + 2 * q[8] * z + q[9]; };
  const heap = new Heap();
  const cand = (a, b) => {
    const q = new Float64Array(10); for (let k = 0; k < 10; k++) q[k] = Q[a][k] + Q[b][k];
    const mid = mul(add(V[a], V[b]), 0.5), L = dist(V[a], V[b]);
    let p = solve([[q[0], q[1], q[2]], [q[1], q[4], q[5]], [q[2], q[5], q[7]]], [-q[3], -q[6], -q[8]]);
    const pick = [V[a], V[b], mid]; if (p && dist(p, mid) < 2 * L) pick.push(p);
    let best = pick[0], bc = Infinity; for (const c of pick) { const e = err(q, c); if (e < bc) { bc = e; best = c; } }
    heap.push([Math.max(0, bc), a, b, best, ver[a], ver[b]]);
  };
  for (const e of E.values()) cand(e.a, e.b);
  let faces = T.length, removed = 0;
  while (faces > target && heap.size) {
    const [, a, b, p, va, vb] = heap.pop();
    if (dead[a] || dead[b] || ver[a] !== va || ver[b] !== vb) continue;
    const shared = [...vf[a]].filter(f => vf[b].has(f));
    if (!shared.length) continue;
    // link condition: the vertices next to both are exactly the far corners of the shared faces
    const na = new Set(), nb = new Set();
    for (const f of vf[a]) for (const v of T[f]) na.add(v);
    for (const f of vf[b]) for (const v of T[f]) nb.add(v);
    let common = 0; for (const v of na) if (v !== a && v !== b && nb.has(v)) common++;
    if (common !== shared.length) continue;
    // no face folds over or collapses
    let ok = true;
    for (const f of new Set([...vf[a], ...vf[b]])) {
      if (shared.includes(f)) continue;
      const t = T[f], before = triN(m, t), moved = t.map(v => v === a || v === b ? p : V[v]), after = cross(sub(moved[1], moved[0]), sub(moved[2], moved[0]));
      if (dot(before, after) <= 0.3 * len(before) * len(after) || len(after) < 1e-12 * (1 + len(before))) { ok = false; break; }
    }
    if (!ok) continue;
    V[a] = p; for (let k = 0; k < 10; k++) Q[a][k] += Q[b][k];
    for (const f of shared) { alive[f] = 0; faces--; for (const v of T[f]) vf[v].delete(f); }
    for (const f of vf[b]) { const t = T[f]; for (let k = 0; k < 3; k++) if (t[k] === b) t[k] = a; vf[a].add(f); }
    vf[b].clear(); dead[b] = 1; ver[a]++; removed++;
    const nbrs = new Set(); for (const f of vf[a]) for (const v of T[f]) if (v !== a) nbrs.add(v);
    for (const v of nbrs) ver[v]++;
    for (const v of nbrs) { const vv = new Set(); for (const f of vf[v]) for (const w of T[f]) if (w !== v) vv.add(w); for (const w of vv) if (v < w || !nbrs.has(w)) cand(v, w); }
  }
  return { mesh: compact({ V, T: T.filter((_, f) => alive[f]) }), removed };
}

/* =================== segmentation =================== */
function faceData(m) {
  const N = [], A = [], C = [];
  for (const t of m.T) { const n = triN(m, t), L = len(n); N.push(L > 0 ? mul(n, 1 / L) : [0, 0, 0]); A.push(L / 2); C.push(mul(add(add(m.V[t[0]], m.V[t[1]]), m.V[t[2]]), 1 / 3)); }
  return { N, A, C };
}
function faceNeighbours(m) { const nb = m.T.map(() => []); for (const e of edgeMap(m).values()) if (e.f.length === 2) { nb[e.f[0]].push(e.f[1]); nb[e.f[1]].push(e.f[0]); } return nb; }
// regions of faces: o.by 'normals' (default) breaks at edges sharper than o.angle (20°); 'curvature' also breaks
// where the curvature changes (a plane running tangent into a round), so each region is one kind of surface.
// Regions smaller than o.minFaces (default 4) go into the neighbour they share most edges with.
function segment(m, o = {}) {
  const cosA = Math.cos((o.angle == null ? 20 : o.angle) * D2R), { N, A, C } = faceData(m), nb = faceNeighbours(m), nT = m.T.length;
  let K = null;
  if (o.by === 'curvature') {
    K = m.T.map((_, f) => { let s = 0, c = 0; for (const g of nb[f]) { const d = dist(C[f], C[g]); if (d > 0) { s += Math.acos(clamp(dot(N[f], N[g]), -1, 1)) / d; c++; } } return c ? s / c : 0; });
    for (let it = 0; it < (o.smoothK == null ? 4 : o.smoothK); it++) K = K.map((k, f) => (k + nb[f].reduce((s, g) => s + K[g], 0)) / (1 + nb[f].length));
    const edge = m.T.reduce((s, t) => s + dist(m.V[t[0]], m.V[t[1]]), 0) / (nT || 1);
    const flat = (o.flat == null ? 4 : o.flat) * D2R / (edge || 1); // flatter than 4° between neighbouring faces
    o = Object.assign({}, o, { flatK: flat });
  }
  const same = (f, g) => {
    if (dot(N[f], N[g]) < cosA) return false;
    if (!K) return true;
    const a = K[f], b = K[g], fa = a < o.flatK, fb = b < o.flatK;
    if (fa || fb) return fa === fb;
    return Math.max(a, b) / Math.min(a, b) < (o.ratio || 1.6);
  };
  const of = new Int32Array(nT).fill(-1); let regs = [];
  for (let s = 0; s < nT; s++) {
    if (of[s] >= 0) continue;
    const id = regs.length, faces = [s]; of[s] = id;
    for (let q = 0; q < faces.length; q++) { const f = faces[q]; for (const g of nb[f]) if (of[g] < 0 && same(f, g)) { of[g] = id; faces.push(g); } }
    regs.push(faces);
  }
  // fold small regions into their best neighbour
  const minF = o.minFaces == null ? 4 : o.minFaces;
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    regs.forEach((faces, id) => {
      if (!faces.length || faces.length >= minF) return;
      const cnt = new Map(); for (const f of faces) for (const g of nb[f]) if (of[g] !== id) cnt.set(of[g], (cnt.get(of[g]) || 0) + 1);
      if (!cnt.size) return;
      const to = [...cnt].sort((a, b) => b[1] - a[1])[0][0];
      for (const f of faces) of[f] = to; regs[to].push(...faces); regs[id] = []; changed = true;
    });
    if (!changed) break;
  }
  // number regions by area, largest first
  const live = regs.map((faces, id) => ({ id, faces, area: faces.reduce((s, f) => s + A[f], 0) })).filter(r => r.faces.length).sort((a, b) => b.area - a.area);
  const re = new Map(live.map((r, k) => [r.id, k]));
  for (let f = 0; f < nT; f++) of[f] = re.get(of[f]);
  return { of, regions: live.map((r, k) => ({ id: k, faces: r.faces, area: r.area })) };
}
// the vertices of some faces, with normals weighted by the faces' areas
function regionPoints(m, faces) {
  const idx = new Map(), P = [], N = [];
  for (const f of faces) { const t = m.T[f], n = triN(m, t); for (const v of t) { let k = idx.get(v); if (k === undefined) { k = P.length; idx.set(v, k); P.push(m.V[v]); N.push([0, 0, 0]); } N[k] = add(N[k], n); } }
  return { P, N: N.map(unit), index: [...idx.keys()] };
}

/* =================== fitting =================== */
// signed distance of p from a fitted surface
function distanceTo(F, p) {
  if (F.kind === 'plane') return dot(sub(p, F.o), F.n);
  if (F.kind === 'sphere') return dist(p, F.c) - F.r;
  if (F.kind === 'cylinder') { const w = sub(p, F.o), h = dot(w, F.d); return len(sub(w, mul(F.d, h))) - F.r; }
  if (F.kind === 'cone') { const v = sub(p, F.apex), h = dot(v, F.d), rho = len(sub(v, mul(F.d, h))); return rho * Math.cos(F.angle) - h * Math.sin(F.angle); }
  throw new ScanError(`unknown fit ${F.kind}`);
}
// the nearest point on a fitted surface
function project(F, p) {
  if (F.kind === 'plane') return sub(p, mul(F.n, dot(sub(p, F.o), F.n)));
  if (F.kind === 'sphere') return add(F.c, mul(unit(sub(p, F.c)), F.r));
  if (F.kind === 'cylinder') { const w = sub(p, F.o), h = dot(w, F.d), rad = sub(w, mul(F.d, h)), L = len(rad); const e = L > 1e-12 ? mul(rad, 1 / L) : frameNormalTo(F.d).u; return add(add(F.o, mul(F.d, h)), mul(e, F.r)); }
  if (F.kind === 'cone') { const v = sub(p, F.apex), h = dot(v, F.d), rad = sub(v, mul(F.d, h)), L = len(rad), e = L > 1e-12 ? mul(rad, 1 / L) : frameNormalTo(F.d).u, c = Math.cos(F.angle), s = Math.sin(F.angle), t = Math.max(0, h * c + L * s); return add(F.apex, add(mul(F.d, t * c), mul(e, t * s))); }
  return p;
}
const residuals = (F, P) => P.map(p => distanceTo(F, p));
function centroid(P) { return mul(P.reduce((s, p) => add(s, p), [0, 0, 0]), 1 / P.length); }
function covariance(P, c) { const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; for (const p of P) { const d = c ? sub(p, c) : p; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) M[i][j] += d[i] * d[j]; } return M; }
// plane: orthogonal regression (the smallest principal axis of the points)
function planeLS(P) { const c = centroid(P), e = eigSym3(covariance(P, c)); return { kind: 'plane', o: c, n: e.vectors[0] }; }
function sphereLS(P, init) {
  let F = init;
  if (!F) { // algebraic: x²+y²+z² + Dx + Ey + Fz + G = 0
    const A = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], b = [0, 0, 0, 0];
    for (const p of P) { const row = [p[0], p[1], p[2], 1], rhs = -dot(p, p); for (let i = 0; i < 4; i++) { b[i] += row[i] * rhs; for (let j = 0; j < 4; j++) A[i][j] += row[i] * row[j]; } }
    const x = solve(A, b); if (!x) throw new ScanError('the points do not fit a sphere');
    const c = [-x[0] / 2, -x[1] / 2, -x[2] / 2]; F = { kind: 'sphere', c, r: Math.sqrt(Math.max(1e-12, dot(c, c) - x[3])) };
  }
  const r = lm(F, 4, (s, d) => ({ kind: 'sphere', c: [s.c[0] + d[0], s.c[1] + d[1], s.c[2] + d[2]], r: s.r + d[3] }), s => residuals(s, P));
  return r.s;
}
function circle2(Q) { // Kåsa, then geometric
  const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
  for (const q of Q) { const row = [q[0], q[1], 1], rhs = -(q[0] * q[0] + q[1] * q[1]); for (let i = 0; i < 3; i++) { b[i] += row[i] * rhs; for (let j = 0; j < 3; j++) A[i][j] += row[i] * row[j]; } }
  const x = solve(A, b); if (!x) return null;
  const c0 = [-x[0] / 2, -x[1] / 2], r0 = Math.sqrt(Math.max(1e-12, c0[0] * c0[0] + c0[1] * c0[1] - x[2]));
  const res = s => Q.map(q => Math.hypot(q[0] - s.c[0], q[1] - s.c[1]) - s.r);
  const out = lm({ c: c0, r: r0 }, 3, (s, d) => ({ c: [s.c[0] + d[0], s.c[1] + d[1]], r: s.r + d[2] }), res).s;
  return { c: out.c, r: Math.abs(out.r) };
}
const cylStep = (s, d) => { const F = frameNormalTo(s.d); return { kind: 'cylinder', o: add(s.o, add(mul(F.u, d[0]), mul(F.v, d[1]))), d: unit(add(s.d, add(mul(F.u, d[2]), mul(F.v, d[3])))), r: s.r + d[4] }; };
function cylinderLS(P, N, init) {
  let F = init;
  if (!F) {
    if (!N) throw new ScanError('a cylinder fit needs normals');
    const d = eigSym3(covariance(N)).vectors[0], fr = frameNormalTo(d), c3 = centroid(P);
    const c = circle2(P.map(p => [dot(sub(p, c3), fr.u), dot(sub(p, c3), fr.v)])); if (!c) throw new ScanError('the points do not fit a cylinder');
    F = { kind: 'cylinder', o: add(c3, add(mul(fr.u, c.c[0]), mul(fr.v, c.c[1]))), d, r: c.r };
  }
  const s = lm(F, 5, cylStep, x => residuals(x, P)).s;
  const c3 = centroid(P); s.o = add(s.o, mul(s.d, dot(sub(c3, s.o), s.d))); s.r = Math.abs(s.r); // put the axis point level with the points' centre
  return s;
}
const coneStep = (s, d) => { const F = frameNormalTo(s.d); return { kind: 'cone', apex: [s.apex[0] + d[0], s.apex[1] + d[1], s.apex[2] + d[2]], d: unit(add(s.d, add(mul(F.u, d[3]), mul(F.v, d[4])))), angle: s.angle + d[5] }; };
function coneLS(P, N, init) {
  let F = init;
  if (!F) {
    if (!N) throw new ScanError('a cone fit needs normals');
    let d = eigSym3(covariance(N, centroid(N))).vectors[0];
    // the apex is on every tangent plane: Σ n nᵀ apex = Σ n nᵀ p
    const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
    P.forEach((p, k) => { const n = N[k], w = dot(n, p); for (let i = 0; i < 3; i++) { b[i] += n[i] * w; for (let j = 0; j < 3; j++) A[i][j] += n[i] * n[j]; } });
    const apex = solve(A, b); if (!apex) throw new ScanError('the points do not fit a cone');
    if (P.reduce((s, p) => s + dot(sub(p, apex), d), 0) < 0) d = mul(d, -1);
    const sn = Math.abs(N.reduce((s, n) => s + dot(n, d), 0) / N.length);
    F = { kind: 'cone', apex, d, angle: Math.asin(clamp(sn, 0, 0.999)) };
  }
  const s = lm(F, 6, coneStep, x => residuals(x, P)).s;
  return s;
}
// RANSAC: candidates from minimal samples of points (with their normals), the one most points agree with
function ransacModel(kind, P, N, tol, o = {}) {
  const R = rng(o.seed || 7), n = P.length, iters = o.iters || 150, pick = () => Math.floor(R() * n);
  let best = null, bestIn = -1;
  for (let it = 0; it < iters; it++) {
    let F = null;
    try {
      if (kind === 'plane') { const a = P[pick()], b = P[pick()], c = P[pick()], nn = cross(sub(b, a), sub(c, a)); if (len(nn) < 1e-12) continue; F = { kind, o: a, n: unit(nn) }; }
      else if (kind === 'sphere') { const i = pick(), j = pick(); const p1 = P[i], n1 = N[i], p2 = P[j], den = 2 * dot(n1, sub(p2, p1)); if (Math.abs(den) < 1e-9) continue; const t = dot(sub(p1, p2), sub(p1, p2)) / den; F = { kind, c: add(p1, mul(n1, t)), r: Math.abs(t) }; }
      else if (kind === 'cylinder') {
        const i = pick(), j = pick(), d = unit(cross(N[i], N[j])); if (!len(d)) continue;
        const fr = frameNormalTo(d), q = p => [dot(p, fr.u), dot(p, fr.v)], a = q(P[i]), b = q(P[j]), na = q(N[i]), nb = q(N[j]);
        const det = na[0] * -nb[1] + nb[0] * na[1]; if (Math.abs(det) < 1e-9) continue;
        const rx = b[0] - a[0], ry = b[1] - a[1], s = (rx * -nb[1] + nb[0] * ry) / det, c2 = [a[0] + na[0] * s, a[1] + na[1] * s];
        F = { kind, o: add(mul(fr.u, c2[0]), add(mul(fr.v, c2[1]), mul(d, dot(P[i], d)))), d, r: Math.abs(s) };
      } else if (kind === 'cone') {
        const ix = [pick(), pick(), pick()], apex = solve(ix.map(k => N[k]), ix.map(k => dot(N[k], P[k]))); if (!apex) continue;
        let d = unit(cross(sub(N[ix[0]], N[ix[1]]), sub(N[ix[0]], N[ix[2]]))); if (!len(d)) continue;
        if (ix.reduce((s, k) => s + dot(sub(P[k], apex), d), 0) < 0) d = mul(d, -1);
        F = { kind, apex, d, angle: Math.asin(clamp(Math.abs(ix.reduce((s, k) => s + dot(N[k], d), 0) / 3), 0, 0.999)) };
      }
    } catch (_) { F = null; }
    if (!F || ![].concat(F.r == null ? [] : [F.r]).every(Number.isFinite)) continue;
    let inl = 0; for (const p of P) if (Math.abs(distanceTo(F, p)) <= tol) inl++;
    if (inl > bestIn) { bestIn = inl; best = F; }
  }
  return best;
}
// fit one kind of surface: o.ransac (default true) finds the points that agree first, o.tol the inlier distance
function fit(kind, P, N, o = {}) {
  if (P.length < { plane: 3, sphere: 4, cylinder: 5, cone: 6 }[kind]) throw new ScanError(`too few points for a ${kind}`);
  const ls = (Q, M, init) => kind === 'plane' ? planeLS(Q) : kind === 'sphere' ? sphereLS(Q, init) : kind === 'cylinder' ? cylinderLS(Q, M, init) : coneLS(Q, M, init);
  let F = ls(P, N), keep = P.map(() => true);
  if (o.ransac !== false && P.length > 12) {
    const tol = o.tol || Math.max(1e-6, rmsOf(residuals(F, P)) * 2.5);
    const seed = ransacModel(kind, P, N, tol, o);
    const cand = [F]; if (seed) { try { const Is = P.map(p => Math.abs(distanceTo(seed, p)) <= tol), Q = P.filter((_, k) => Is[k]), M = N && N.filter((_, k) => Is[k]); if (Q.length >= 6) cand.push(ls(Q, M, kind === 'plane' ? undefined : seed)); } catch (_) {} }
    let best = null, bc = -1;
    for (const c of cand) { const n = P.reduce((s, p) => s + (Math.abs(distanceTo(c, p)) <= tol ? 1 : 0), 0); if (n > bc) { bc = n; best = c; } }
    keep = P.map(p => Math.abs(distanceTo(best, p)) <= tol);
    const Q = P.filter((_, k) => keep[k]), M = N && N.filter((_, k) => keep[k]);
    F = Q.length >= 6 ? ls(Q, M, kind === 'plane' ? undefined : best) : best;
  }
  const r = residuals(F, P), ri = r.filter((_, k) => keep[k]);
  return Object.assign(F, { rms: rmsOf(ri), max: maxAbs(ri), rmsAll: rmsOf(r), inliers: ri.length, points: P.length });
}
// the best of plane, cylinder, sphere and cone; o.tol is the error a primitive may have (default: from the size)
function fitAuto(P, N, o = {}) {
  const c = centroid(P), size = Math.sqrt(P.reduce((s, p) => Math.max(s, dot(sub(p, c), sub(p, c))), 0)) * 2 || 1, tol = o.tol || Math.max(0.02, size * 0.004);
  const out = [];
  const tryFit = k => { try { const F = fit(k, P, N, Object.assign({}, o, { tol: o.inlierTol || tol * 2 })); if ([F.rms, F.r == null ? 0 : F.r].every(Number.isFinite)) out.push(F); return F; } catch (_) { return null; } };
  const frac = F => F.inliers / F.points; // RANSAC may settle on a strip of the points: a fit must hold most of them
  const pl = tryFit('plane'); if (pl && pl.rms <= tol && frac(pl) >= 0.9) return Object.assign(pl, { tol });
  for (const k of ['cylinder', 'sphere', 'cone']) tryFit(k);
  const ok = out.filter(F => !(F.kind === 'cone' && (F.angle < 1 * D2R || F.angle > 89 * D2R)) && !(F.r > size * 50) && frac(F) >= 0.8);
  const order = { plane: 0, cylinder: 1, sphere: 2, cone: 3 };
  ok.sort((a, b) => a.rms - b.rms || order[a.kind] - order[b.kind]);
  let best = ok[0] || pl;
  for (const F of ok) if (F.rms <= best.rms * 1.15 && order[F.kind] < order[best.kind]) best = F; // the simpler one when they fit alike
  if (!best || frac(best) < 0.8 || best.rms > tol * (o.freeFactor || 3)) {
    const S = fitFreeform(P, o);
    // with a B-spline fitted, the RMS is that surface's own; otherwise the nearest primitive's
    return { kind: 'freeform', rms: S && S.surface && S.surface.fit ? S.surface.fit.rms : best ? best.rms : Infinity, tol, surface: S ? S.surface : null, nurbs: !!S, points: P.length, nearest: best || null };
  }
  return Object.assign(best, { tol });
}
// freeform: Track N's B-spline fit (planform-nurbs.js fitSurface), only when Planform NURBS is loaded
function nurbsLib() {
  const g = (typeof globalThis !== 'undefined' && globalThis.PlanformNurbs) || (root && root.PlanformNurbs);
  if (g) return g;
  if (typeof module === 'object' && module.exports && typeof require === 'function') { try { return require('./planform-nurbs.js'); } catch (_) { /* not shipped alongside */ } }
  return null;
}
function fitFreeform(P, o = {}) {
  const NB = nurbsLib(); if (!NB || typeof NB.fitSurface !== 'function') return null;
  try { return { kind: 'freeform', surface: NB.fitSurface(P, { nu: o.nu || 8, nv: o.nv || 8, smooth: o.smooth }) }; } catch (_) { return null; }
}
// fit every region of a segmentation. Then (o.refine, default on) faces along the borders move to the neighbouring
// region whose surface they lie on clearly better, and the regions they left or joined are fitted again: growing
// regions by normals or curvature leaves a row of faces on the wrong side of a tangent edge. seg is updated.
const PRIM = F => F && (F.kind === 'plane' || F.kind === 'cylinder' || F.kind === 'sphere' || F.kind === 'cone');
function fitRegions(m, seg, o = {}) {
  const A = o.refine === false ? null : faceData(m).A;
  const one = r => {
    if (!r.faces.length) return { kind: 'none', error: 'no faces left', rms: Infinity, region: r.id, area: 0, faces: 0 };
    const { P, N } = regionPoints(m, r.faces);
    let F; try { F = o.kind ? fit(o.kind, P, N, o) : fitAuto(P, N, o); } catch (e) { F = { kind: 'none', error: e.message, rms: Infinity }; }
    return Object.assign(F, { region: r.id, area: r.area, faces: r.faces.length });
  };
  const fits = seg.regions.map(one);
  if (!A) return fits;
  const nb = faceNeighbours(m), lim = F => Math.max(F.tol || 0, 3 * F.rms, 1e-9);
  for (let pass = 0; pass < 4; pass++) {
    const moved = new Set();
    for (let f = 0; f < m.T.length; f++) {
      const r = seg.of[f], cands = new Set(nb[f].map(g => seg.of[g]).filter(s => s !== r && PRIM(fits[s])));
      if (!cands.size) continue;
      const err = s => Math.max(...m.T[f].map(v => Math.abs(distanceTo(fits[s], m.V[v]))));
      let best = r, be = PRIM(fits[r]) ? err(r) : Infinity;
      for (const s of cands) { const e = err(s); if (e <= lim(fits[s]) && e < be * 0.5) { best = s; be = e; } }
      if (best !== r && seg.regions[r].faces.length > 1) { seg.of[f] = best; moved.add(r); moved.add(best); }
    }
    if (!moved.size) break;
    for (const r of seg.regions) { r.faces = []; r.area = 0; }
    for (let f = 0; f < m.T.length; f++) { const r = seg.regions[seg.of[f]]; r.faces.push(f); r.area += A[f]; }
    for (const r of moved) fits[r] = one(seg.regions[r]);
  }
  return fits;
}
// a fit in words for the page
function fitText(F) {
  const f = v => (Math.round(v * 1000) / 1000).toString();
  if (F.kind === 'plane') return `plane, normal ${F.n.map(f).join(', ')}`;
  if (F.kind === 'cylinder') return `cylinder Ø${f(2 * F.r)}, axis ${F.d.map(f).join(', ')}`;
  if (F.kind === 'sphere') return `sphere Ø${f(2 * F.r)} at ${F.c.map(f).join(', ')}`;
  if (F.kind === 'cone') return `cone, half angle ${f(F.angle / D2R)}°`;
  if (F.kind === 'freeform') return F.nurbs ? 'freeform: B-spline surface' : 'freeform (no primitive fits)';
  return F.error || F.kind;
}

/* =================== sections =================== */
// cut the mesh with a plane { o, n, u? }: closed loops and open chains, in 3D and in the plane's own 2D frame
function section(m, plane) {
  const n = unit(plane.n), u = plane.u ? unit(sub(plane.u, mul(n, dot(plane.u, n)))) : frameNormalTo(n).u, F = { o: plane.o, u, v: cross(n, u), n };
  const d = m.V.map(p => { const s = dot(sub(p, F.o), n); return s === 0 ? 1e-12 : s; });
  const pts = new Map(), link = new Map();
  const at = (a, b) => { const K = eKey(a, b); if (!pts.has(K)) { const t = d[a] / (d[a] - d[b]); pts.set(K, add(m.V[a], mul(sub(m.V[b], m.V[a]), t))); } return K; };
  const join = (x, y) => { if (x === y) return; if (!link.has(x)) link.set(x, []); if (!link.has(y)) link.set(y, []); link.get(x).push(y); link.get(y).push(x); };
  for (const t of m.T) {
    const cut = [];
    for (let k = 0; k < 3; k++) { const a = t[k], b = t[(k + 1) % 3]; if ((d[a] > 0) !== (d[b] > 0)) cut.push(at(a, b)); }
    if (cut.length === 2) join(cut[0], cut[1]);
  }
  const used = new Set(), loops = [];
  const walk = (s) => { const L = [s]; used.add(s); let prev = null, cur = s; for (;;) { const nx = (link.get(cur) || []).find(k => k !== prev && !used.has(k)); if (nx === undefined) break; used.add(nx); L.push(nx); prev = cur; cur = nx; } return L; };
  for (const [k, ns] of link) if (!used.has(k) && ns.length === 1) loops.push({ keys: walk(k), closed: false }); // open chains first, from an end
  for (const [k] of link) if (!used.has(k)) { const L = walk(k); loops.push({ keys: L, closed: (link.get(L[L.length - 1]) || []).includes(L[0]) && L.length > 2 }); }
  const to2 = p => { const w = sub(p, F.o); return [dot(w, F.u), dot(w, F.v)]; };
  return { frame: F, loops: loops.map(l => { const p3 = l.keys.map(k => pts.get(k)); return { closed: l.closed, pts3: p3, pts: p3.map(to2) }; }) };
}
// 2D fits
function line2(Q) {
  const n = Q.length, c = [Q.reduce((s, q) => s + q[0], 0) / n, Q.reduce((s, q) => s + q[1], 0) / n];
  let sxx = 0, syy = 0, sxy = 0; for (const q of Q) { const x = q[0] - c[0], y = q[1] - c[1]; sxx += x * x; syy += y * y; sxy += x * y; }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), d = [Math.cos(th), Math.sin(th)], nn = [-d[1], d[0]];
  const r = Q.map(q => (q[0] - c[0]) * nn[0] + (q[1] - c[1]) * nn[1]);
  return { t: 'line', c, d, max: maxAbs(r), rms: rmsOf(r) };
}
function arc2(Q) {
  if (Q.length < 4) return null;
  const C = circle2(Q); if (!C) return null;
  const r = Q.map(q => Math.hypot(q[0] - C.c[0], q[1] - C.c[1]) - C.r);
  let sweep = 0; for (let i = 1; i < Q.length; i++) { const a = [Q[i - 1][0] - C.c[0], Q[i - 1][1] - C.c[1]], b = [Q[i][0] - C.c[0], Q[i][1] - C.c[1]]; sweep += Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]); }
  return { t: 'arc', c: C.c, r: C.r, sweep, max: maxAbs(r), rms: rmsOf(r) };
}
function douglas(Q, tol, i0, i1, out) {
  const a = Q[i0], b = Q[i1], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
  let best = -1, bd = tol;
  for (let i = i0 + 1; i < i1; i++) { const d = L > 1e-12 ? Math.abs((Q[i][0] - a[0]) * dy - (Q[i][1] - a[1]) * dx) / L : Math.hypot(Q[i][0] - a[0], Q[i][1] - a[1]); if (d > bd) { bd = d; best = i; } }
  if (best < 0) return;
  douglas(Q, tol, i0, best, out); out.push(best); douglas(Q, tol, best, i1, out);
}
const lineX = (p, d, q, e) => { const den = d[0] * e[1] - d[1] * e[0]; if (Math.abs(den) < Math.sin(2 * D2R)) return null; const t = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / den; return [p[0] + d[0] * t, p[1] + d[1] * t]; };
const near = (cands, q) => cands.reduce((b, c) => !b || Math.hypot(c[0] - q[0], c[1] - q[1]) < Math.hypot(b[0] - q[0], b[1] - q[1]) ? c : b, null);
function lineCircle(L, C, q) {
  const f = [L.c[0] - C.c[0], L.c[1] - C.c[1]], b = f[0] * L.d[0] + f[1] * L.d[1], cc = f[0] * f[0] + f[1] * f[1] - C.r * C.r, disc = b * b - cc;
  if (disc < 0) { const t = -b; return [L.c[0] + L.d[0] * t, L.c[1] + L.d[1] * t]; } // tangent: the foot of the perpendicular
  const s = Math.sqrt(disc); return near([-b - s, -b + s].map(t => [L.c[0] + L.d[0] * t, L.c[1] + L.d[1] * t]), q);
}
function circleCircle(A, B, q) {
  const dx = B.c[0] - A.c[0], dy = B.c[1] - A.c[1], D = Math.hypot(dx, dy);
  if (D < 1e-12) return q;
  const a = (A.r * A.r - B.r * B.r + D * D) / (2 * D), h2 = A.r * A.r - a * a, m = [A.c[0] + dx * a / D, A.c[1] + dy * a / D];
  if (h2 < 0) return m; // tangent
  const h = Math.sqrt(h2); return near([[m[0] - dy * h / D, m[1] + dx * h / D], [m[0] + dy * h / D, m[1] - dx * h / D]], q);
}
function junction(A, B, q) {
  if (A.t === 'line' && B.t === 'line') { const x = lineX(A.c, A.d, B.c, B.d); if (x) return x; const t = (q[0] - A.c[0]) * A.d[0] + (q[1] - A.c[1]) * A.d[1]; return [A.c[0] + A.d[0] * t, A.c[1] + A.d[1] * t]; }
  if (A.t === 'line') return lineCircle(A, B, q);
  if (B.t === 'line') return lineCircle(B, A, q);
  return circleCircle(A, B, q);
}
const onPrim = (P, q) => { if (P.t === 'line') { const t = (q[0] - P.c[0]) * P.d[0] + (q[1] - P.c[1]) * P.d[1]; return [P.c[0] + P.d[0] * t, P.c[1] + P.d[1] * t]; } const a = Math.atan2(q[1] - P.c[1], q[0] - P.c[0]); return [P.c[0] + P.r * Math.cos(a), P.c[1] + P.r * Math.sin(a)]; };
// lines, arcs and circles through a cut outline. o.tol: how far the points may stray (default from the size)
function fitOutline(pts, closed, o = {}) {
  let Q = pts.filter((p, i) => !i || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) > 1e-9);
  if (closed && Q.length > 1 && Math.hypot(Q[0][0] - Q[Q.length - 1][0], Q[0][1] - Q[Q.length - 1][1]) < 1e-9) Q.pop();
  if (Q.length < 2) return [];
  const xs = Q.map(p => p[0]), ys = Q.map(p => p[1]), diag = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const tol = o.tol || Math.max(0.02, diag * 0.004);
  if (closed && Q.length >= 8) { const C = arc2(Q); if (C && C.max <= tol && Math.abs(C.sweep) > 1.9 * Math.PI) return [{ t: 'circle', c: C.c, r: C.r, rms: C.rms, max: C.max }]; }
  if (closed) { // start at the point farthest from the middle: a corner, if there is one
    const c = [xs.reduce((a, b) => a + b, 0) / Q.length, ys.reduce((a, b) => a + b, 0) / Q.length];
    let k = 0, bd = -1; Q.forEach((p, i) => { const d = Math.hypot(p[0] - c[0], p[1] - c[1]); if (d > bd) { bd = d; k = i; } });
    Q = Q.slice(k).concat(Q.slice(0, k)); Q.push(Q[0]);
  }
  const bp = [0]; douglas(Q, tol, 0, Q.length - 1, bp); bp.push(Q.length - 1);
  const fitSpan = (i0, i1) => {
    const S = Q.slice(i0, i1 + 1), L = line2(S);
    if (L.max <= tol) return Object.assign(L, { i0, i1 });
    const A = S.length >= 5 ? arc2(S) : null;
    if (A && A.max <= tol && A.r < diag * 20 && Math.abs(A.sweep) < 2 * Math.PI - 1e-3) return Object.assign(A, { i0, i1 });
    return null;
  };
  let prims = [];
  for (let i = 0; i < bp.length - 1;) {
    let best = null;
    for (let j = i + 1; j < bp.length; j++) { const P = fitSpan(bp[i], bp[j]) || (j === i + 1 ? Object.assign(line2(Q.slice(bp[i], bp[j] + 1)), { i0: bp[i], i1: bp[j] }) : null); if (!P) break; best = Object.assign(P, { j }); }
    prims.push(best); i = best.j;
  }
  // merge neighbours that make one line or one arc, round the join when closed
  for (let changed = true; changed && prims.length > 1;) {
    changed = false;
    for (let k = 0; k < prims.length && prims.length > 1; k++) {
      const last = k === prims.length - 1; if (last && !closed) break;
      const A = prims[k], B = prims[last ? 0 : k + 1];
      if (A.t !== B.t) continue;
      const S = last ? Q.slice(A.i0).concat(Q.slice(1, B.i1 + 1)) : Q.slice(A.i0, B.i1 + 1);
      const F = A.t === 'line' ? line2(S) : arc2(S);
      if (!F || F.max > tol || (F.t === 'arc' && Math.abs(F.sweep) >= 2 * Math.PI - 1e-3)) continue;
      if (last) { // turn the outline so the merged piece starts it
        const s = A.i0, L1 = Q.length - 1, sh = i => i >= s ? i - s : i + L1 - s;
        Q = Q.slice(s, L1).concat(Q.slice(0, s + 1));
        const mid = prims.slice(1, -1).map(p => Object.assign(p, { i0: sh(p.i0), i1: sh(p.i1) }));
        prims = [Object.assign(F, { i0: 0, i1: L1 - s + B.i1 })].concat(mid);
        if (prims.length === 1) prims[0].i1 = L1;
      } else prims.splice(k, 2, Object.assign(F, { i0: A.i0, i1: B.i1 }));
      changed = true; break;
    }
  }
  // move each break between two fits to where their errors add up least (a line otherwise eats the tangent end of an arc)
  const sse = (t, Sp) => { const F = t === 'line' ? line2(Sp) : arc2(Sp); return F && F.max <= tol ? { F, e: F.rms * F.rms * Sp.length } : null; };
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (let k = 0; k < prims.length - 1; k++) {
      const A = prims[k], Bp = prims[k + 1], lo = A.i0 + (A.t === 'arc' ? 4 : 1), hi = Bp.i1 - (Bp.t === 'arc' ? 4 : 1);
      let best = null;
      for (let i = Math.max(lo, A.i1 - 40); i <= Math.min(hi, A.i1 + 40); i++) {
        const a = sse(A.t, Q.slice(A.i0, i + 1)), b = sse(Bp.t, Q.slice(i, Bp.i1 + 1));
        if (a && b && (!best || a.e + b.e < best.e - 1e-15)) best = { e: a.e + b.e, i, a: a.F, b: b.F };
      }
      if (best && best.i !== A.i1) { prims[k] = Object.assign(best.a, { i0: A.i0, i1: best.i }); prims[k + 1] = Object.assign(best.b, { i0: best.i, i1: Bp.i1 }); moved = true; }
    }
    if (!moved) break;
  }
  // corners: where neighbouring fits meet
  const n = prims.length, ends = prims.map(() => [null, null]);
  for (let k = 0; k < n; k++) {
    if (k === n - 1 && !closed) break;
    const A = prims[k], B = prims[(k + 1) % n], q = Q[A.i1];
    const x = n === 1 ? onPrim(A, q) : junction(A, B, q); ends[k][1] = x; ends[(k + 1) % n][0] = x;
  }
  if (!closed) { ends[0][0] = onPrim(prims[0], Q[0]); ends[n - 1][1] = onPrim(prims[n - 1], Q[Q.length - 1]); }
  return prims.map((P, k) => {
    const [a, b] = ends[k];
    if (P.t === 'line') return { t: 'line', a, b, length: Math.hypot(b[0] - a[0], b[1] - a[1]), rms: P.rms, max: P.max };
    // the centre moves onto the perpendicular bisector of the arc's ends, so the arc runs exactly through both
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], ch = [b[0] - a[0], b[1] - a[1]], L = Math.hypot(ch[0], ch[1]);
    let c = P.c; if (L > 1e-9) { const nn = [-ch[1] / L, ch[0] / L], t = (P.c[0] - mid[0]) * nn[0] + (P.c[1] - mid[1]) * nn[1]; c = [mid[0] + nn[0] * t, mid[1] + nn[1] * t]; }
    const r = Math.hypot(a[0] - c[0], a[1] - c[1]), ccw = P.sweep > 0, ang = p => Math.atan2(p[1] - c[1], p[0] - c[0]);
    return { t: 'arc', c, r, from: a, to: b, ccw, a0: ccw ? ang(a) : ang(b), a1: ccw ? ang(b) : ang(a), rms: P.rms, max: P.max };
  });
}
// a section's loops fitted, ready for a sketch
function fitSection(sec, o = {}) { return sec.loops.filter(l => l.pts.length > 1).map(l => ({ closed: l.closed, prims: fitOutline(l.pts, l.closed, o) })); }
// a Part Design sketch (planform-body.js / planform-sketch.js entities) from fitted outlines, joined end to end
function sketchFrom(outlines, base) {
  const sk = base || { ents: [], cons: [], layers: [{ id: 1, name: '0', color: 'ink', vis: true, lt: 'cont' }, { id: 2, name: 'Outline', color: 'ink', vis: true, lt: 'cont' }, { id: 3, name: 'Construction', color: '#d64545', vis: true, lt: 'center' }], curLayer: 2, nextId: 1, nextCid: 1 };
  const r6 = v => Math.round(v * 1e6) / 1e6, P = p => ({ x: r6(p[0]), y: r6(p[1]) });
  for (const ol of outlines) {
    const ids = [];
    for (const p of ol.prims) {
      const id = sk.nextId++;
      if (p.t === 'line') { sk.ents.push({ id, t: 'line', layer: 2, a: P(p.a), b: P(p.b) }); ids.push({ id, s: 'a', e: 'b' }); }
      else if (p.t === 'arc') { sk.ents.push({ id, t: 'arc', layer: 2, c: P(p.c), r: r6(p.r), a0: p.a0, a1: p.a1 }); ids.push(p.ccw ? { id, s: 's', e: 'e' } : { id, s: 'e', e: 's' }); }
      else if (p.t === 'circle') sk.ents.push({ id, t: 'circle', layer: 2, c: P(p.c), r: r6(p.r) });
    }
    for (let k = 0; k < ids.length; k++) {
      if (k === ids.length - 1 && (!ol.closed || ids.length < 2)) break;
      const A = ids[k], B = ids[(k + 1) % ids.length];
      sk.cons.push({ cid: sk.nextCid++, t: 'coincident', refs: [{ id: A.id, k: A.e }, { id: B.id, k: B.s }] });
    }
  }
  return sk;
}

/* =================== Part Design features from fits and sections =================== */
// built with planform-body.js newFeature, so ids and names follow the body's own rules
const P3 = p => p.map(v => Math.round(v * 1e6) / 1e6);
function frameOfFit(F, P) {
  if (F.kind === 'plane') { const fr = frameNormalTo(F.n); return { o: F.o, u: fr.u, v: fr.v, n: F.n }; }
  const d = F.d, base = F.kind === 'cone' ? F.apex : F.o, hs = (P || [base]).map(p => dot(sub(p, base), d)), h0 = Math.min(...hs), h1 = Math.max(...hs), fr = frameNormalTo(d);
  return { o: add(base, mul(d, h0)), top: add(base, mul(d, h1)), length: h1 - h0, u: fr.u, v: fr.v, n: d };
}
function datumPlaneFor(BODY, body, Fr, name) { return BODY.newFeature(body, 'dplane', { mode: 'points', points: [P3(Fr.o), P3(add(Fr.o, mul(Fr.u, 10))), P3(add(Fr.o, mul(Fr.v, 10)))], name }); }
// features that rebuild a fit: a plane gives a datum plane; a cylinder or cone a datum line, or (asFeature) a
// sketch of its circle padded (a boss) or pocketed (a hole) over its length; a sphere a datum point
function featuresFromFit(BODY, body, F, o = {}) {
  const out = [], add1 = (t, x) => { const f = BODY.newFeature({ features: body.features.concat(out) }, t, x); out.push(f); return f; };
  if (F.kind === 'plane') { const Fr = frameOfFit(F); add1('dplane', { mode: 'points', points: [P3(Fr.o), P3(add(Fr.o, mul(Fr.u, 10))), P3(add(Fr.o, mul(Fr.v, 10)))], name: o.name || 'Scan plane' }); return out; }
  if (F.kind === 'sphere') { add1('dpoint', { mode: 'coords', xyz: P3(F.c), name: o.name || 'Scan sphere centre' }); return out; }
  if (F.kind === 'freeform') { // the fitted B-spline as a Freeform surface (planform-nurbs.js), its net then editable
    if (!F.surface) throw new ScanError('this freeform region has no B-spline fitted: Planform NURBS is not loaded');
    const S = F.surface, net = { du: S.du, dv: S.dv, ku: S.ku.slice(), kv: S.kv.slice(), ctrl: S.ctrl.map(r => r.map(P3)) };
    add1('freeform', { net, nu: net.ctrl.length, nv: net.ctrl[0].length, deg: Math.max(S.du, S.dv), name: o.name || 'Scan surface' }); return out;
  }
  if (F.kind !== 'cylinder' && F.kind !== 'cone') throw new ScanError(`a ${F.kind} has no feature to make`);
  const Fr = frameOfFit(F, o.points);
  if (!o.asFeature || F.kind === 'cone') { add1('daxis', { mode: 'points', a: P3(Fr.o), b: P3(Fr.top && dist(Fr.top, Fr.o) > 1e-6 ? Fr.top : add(Fr.o, F.d)), name: o.name || `Scan ${F.kind} axis` }); return out; }
  // a hole when the normals point to the axis
  const hole = o.hole != null ? o.hole : !!(o.points && o.normals && o.points.reduce((s, p, k) => { const w = sub(p, F.o); return s + dot(sub(w, mul(F.d, dot(w, F.d))), o.normals[k]); }, 0) < 0);
  const at = hole ? Fr.top : Fr.o, pl = add1('dplane', { mode: 'points', points: [P3(at), P3(add(at, mul(Fr.u, 10))), P3(add(at, mul(Fr.v, 10)))], name: `${hole ? 'Hole' : 'Boss'} plane` });
  const sk = sketchFrom([{ closed: true, prims: [{ t: 'circle', c: [0, 0], r: F.r }] }], BODY.emptySketch());
  const s = add1('sketch', { support: { datum: pl.id }, sk, name: `${hole ? 'Hole' : 'Boss'} sketch` });
  add1(hole ? 'pocket' : 'pad', { sketch: s.id, length: Math.round(Fr.length * 1e4) / 1e4, name: `Scan ${hole ? 'hole' : 'boss'} Ø${Math.round(2 * F.r * 1000) / 1000}` });
  return out;
}
// a sketch on the section plane: on XY, XZ or YZ (plane name + offset) or on a new datum plane
function featuresFromSection(BODY, body, sec, outlines, o = {}) {
  const out = [], F = sec.frame, ids = body.features.concat(out);
  const sk = sketchFrom(outlines, BODY.emptySketch());
  if (o.plane) { out.push(BODY.newFeature({ features: ids }, 'sketch', { support: { plane: o.plane }, offset: Math.round((o.offset || 0) * 1e6) / 1e6, sk, name: o.name || 'Scan section' })); return out; }
  const pl = BODY.newFeature({ features: ids }, 'dplane', { mode: 'points', points: [P3(F.o), P3(add(F.o, mul(F.u, 10))), P3(add(F.o, mul(F.v, 10)))], name: 'Section plane' }); out.push(pl);
  out.push(BODY.newFeature({ features: body.features.concat(out) }, 'sketch', { support: { datum: pl.id }, sk, name: o.name || 'Scan section' }));
  return out;
}

/* =================== mesh to solid =================== */
// put every vertex on the fitted surfaces of the regions around it (where three planes meet, on their corner)
function snap(m, seg, fits, o = {}) {
  const good = fits.map(F => F && (F.kind === 'plane' || F.kind === 'cylinder' || F.kind === 'sphere' || F.kind === 'cone') && F.rms <= (o.tol || F.tol || Infinity) * 1.5 ? F : null);
  const around = m.V.map(() => new Set()); m.T.forEach((t, f) => { const r = seg.of[f]; if (good[r]) for (const v of t) around[v].add(r); });
  const V = m.V.map((p, i) => {
    const Fs = [...around[i]].map(r => good[r]); if (!Fs.length) return p.slice();
    if (Fs.every(F => F.kind === 'plane')) { // nearest point on all the planes: (Σ n nᵀ + εI) x = Σ n (n·o) + ε p
      const e = 1e-9, A = [[e, 0, 0], [0, e, 0], [0, 0, e]], b = mul(p, e);
      for (const F of Fs) { const w = dot(F.n, F.o); for (let r = 0; r < 3; r++) { b[r] += F.n[r] * w; for (let c = 0; c < 3; c++) A[r][c] += F.n[r] * F.n[c]; } }
      return solve(A, b) || p.slice();
    }
    let q = p.slice(); for (let it = 0; it < 200; it++) { const q0 = q; for (const F of Fs) q = project(F, q); if (dist(q, q0) < 1e-12) break; }
    return q;
  });
  return { V, T: m.T.map(t => t.slice()) };
}
// exact faces where every region is a plane or a cylinder and they close up: planes bounded by lines, circles
// and arcs; cylinders as ruled faces between their two end circles or arcs. Otherwise { ok: false, why }.
function exactFaces(m, seg, fits, o = {}) {
  const R = seg.regions.length, bad = fits.findIndex((F, r) => seg.regions[r].faces.length && (!F || !(F.kind === 'plane' || F.kind === 'cylinder') || !(F.rms <= (o.tol || F.tol || Infinity) * 1.5)));
  if (bad >= 0) return { ok: false, why: `region ${bad + 1} is ${fits[bad] ? (fits[bad].kind === 'freeform' ? 'freeform' : `a ${fits[bad].kind}`) : 'not fitted'}: only planes and cylinders become exact faces` };
  const sm = snap(m, seg, fits, o), V = sm.V, E = edgeMap(sm);
  const across = (f, a, b) => { const e = E.get(eKey(a, b)); const g = e.f.find(x => x !== f); return g === undefined ? -1 : seg.of[g]; };
  const shared = new Map(); // a run between two regions, made once and reused (reversed) by the other side
  const cylX = new Map(); fits.forEach((F, r) => { if (F.kind === 'cylinder') cylX.set(r, frameNormalTo(F.d).u); });
  const r9 = p => p.map(v => Math.round(v * 1e9) / 1e9);
  const curvesFor = (r, s, run, closed) => { // run: vertex ids along the boundary of region r, next to region s
    const A = fits[r], B = fits[s], pl = A.kind === 'plane' ? A : B.kind === 'plane' ? B : null, cy = A.kind === 'cylinder' ? A : B.kind === 'cylinder' ? B : null;
    if (A.kind === 'plane' && B.kind === 'plane') { if (closed) throw new ScanError('two planes meet in a closed loop'); return [{ t: 'line', a: r9(V[run[0]]), b: r9(V[run[run.length - 1]]) }]; }
    if (!pl || !cy) throw new ScanError('two cylinders meet: that edge is not exact yet');
    const along = Math.abs(dot(pl.n, cy.d));
    if (along < 1e-3) { if (closed) throw new ScanError('a plane along a cylinder closes up'); return [{ t: 'line', a: r9(V[run[0]]), b: r9(V[run[run.length - 1]]) }]; }
    if (along < 1 - 1e-6) throw new ScanError('a plane cuts a cylinder at a slant (an ellipse): not exact yet');
    const c = add(cy.o, mul(cy.d, dot(sub(V[run[0]], cy.o), cy.d))), x = cylX.get(cy === A ? r : s), y = cross(cy.d, x);
    if (closed) return [{ t: 'circle', c: r9(c), r: cy.r, n: r9(cy.d), x: r9(x) }];
    const ang = p => { const w = sub(p, c); return Math.atan2(dot(w, y), dot(w, x)); };
    let sw = 0; for (let i = 1; i < run.length; i++) { let d = ang(V[run[i]]) - ang(V[run[i - 1]]); while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; sw += d; }
    const k = Math.max(1, Math.ceil(Math.abs(sw) / (2 * Math.PI / 3) - 1e-9)), a0 = ang(V[run[0]]), pts = [r9(V[run[0]])];
    for (let i = 1; i < k; i++) { const t = a0 + sw * i / k; pts.push(r9(add(c, add(mul(x, cy.r * Math.cos(t)), mul(y, cy.r * Math.sin(t)))))); }
    pts.push(r9(V[run[run.length - 1]]));
    const out = []; for (let i = 0; i < k; i++) out.push({ t: 'arc', a: pts[i], c: r9(c), b: pts[i + 1] }); return out;
  };
  const rev = cs => cs.slice().reverse().map(c => c.t === 'line' ? { t: 'line', a: c.b, b: c.a } : c.t === 'arc' ? { t: 'arc', a: c.b, c: c.c, b: c.a } : c);
  const runCurves = (r, s, run, closed) => {
    const key = closed ? `${Math.min(r, s)}|${Math.max(r, s)}|o${Math.min(...run)}` : `${Math.min(r, s)}|${Math.max(r, s)}|${Math.min(run[0], run[run.length - 1])}-${Math.max(run[0], run[run.length - 1])}`;
    if (!shared.has(key)) shared.set(key, { by: r, first: run[0], cs: curvesFor(r, s, run, closed) });
    const S = shared.get(key); return S.by === r || closed || S.first === run[0] ? S.cs : rev(S.cs);
  };
  const faces = [];
  for (let r = 0; r < R; r++) {
    const F = fits[r], fs = seg.regions[r].faces; if (!fs.length) continue;
    const owner = new Map(); for (const f of fs) { const t = sm.T[f]; for (let k = 0; k < 3; k++) owner.set(t[k] + '>' + t[(k + 1) % 3], f); }
    const loops = boundaryLoops(sm, fs).map(L => {
      const nb = L.map((a, i) => { const b = L[(i + 1) % L.length]; return across(owner.get(a + '>' + b), a, b); });
      if (nb.some(x => x < 0)) throw new ScanError('the mesh has holes: repair it first');
      if (nb.every(x => x === nb[0])) return { runs: [{ s: nb[0], closed: true, curves: runCurves(r, nb[0], L, true) }] };
      let st = nb.findIndex((x, i) => x !== nb[(i + nb.length - 1) % nb.length]); const runs = [];
      for (let i = 0; i < L.length;) { const k = (st + i) % L.length, s = nb[k], run = [L[k]]; let j = i; while (j < L.length && nb[(st + j) % L.length] === s) { run.push(L[(st + j + 1) % L.length]); j++; } runs.push({ s, closed: false, curves: runCurves(r, s, run, false) }); i = j; }
      return { runs };
    });
    if (F.kind === 'plane') {
      const fr = frameNormalTo(F.n), area = lp => { const pts = lp.runs.flatMap(u => u.curves.map(c => c.t === 'circle' ? c.c : c.a)); if (lp.runs[0].closed && lp.runs[0].curves[0].t === 'circle') return Math.PI * lp.runs[0].curves[0].r ** 2; let a = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += dot(p, fr.u) * dot(q, fr.v) - dot(q, fr.u) * dot(p, fr.v); } return Math.abs(a / 2); };
      const ls = loops.map(lp => ({ cs: lp.runs.flatMap(u => u.curves), a: area(lp) })).sort((a, b) => b.a - a.a);
      faces.push({ t: 'plane', region: r, outer: ls[0].cs, holes: ls.slice(1).map(l => l.cs) });
    } else {
      const arcs = loops.flatMap(lp => lp.runs).filter(u => fits[u.s].kind === 'plane' && Math.abs(dot(fits[u.s].n, F.d)) > 0.5);
      if (loops.length === 2 && loops.every(lp => lp.runs.length === 1 && lp.runs[0].closed)) faces.push({ t: 'ruled', region: r, a: loops[0].runs[0].curves, b: loops[1].runs[0].curves });
      else if (loops.length === 1 && loops[0].runs.length === 4 && arcs.length === 2) { const [A, B] = arcs; faces.push({ t: 'ruled', region: r, a: A.curves, b: rev(B.curves) }); }
      else throw new ScanError(`cylinder region ${r + 1} is not bounded by two circles or two arcs`);
    }
  }
  return { ok: true, faces, mesh: sm };
}
function exactSolid(m, seg, fits, o = {}) { try { return exactFaces(m, seg, fits, o); } catch (e) { return { ok: false, why: e.message }; } }
// the plan step and body feature for kernel.py op 'meshsolid' (planform-body.js feature 'scansolid')
function solidFeature(BODY, body, m, o = {}) {
  const soup = Array.from(toSoup(o.mesh || m), v => Math.round(v * 1e6) / 1e6);
  return BODY.newFeature(body, 'scansolid', { mesh: { P: soup }, faces: o.faces || null, file: o.file || '', name: o.name || (o.faces ? 'Scan solid (exact)' : 'Scan solid') });
}

/* =================== deviation =================== */
function closestOnTri(p, a, b, c) { // Ericson, Real-Time Collision Detection 5.1.5
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a), d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp); if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2; if (vc <= 0 && d1 >= 0 && d3 <= 0) return add(a, mul(ab, d1 / (d1 - d3)));
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp); if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6; if (vb <= 0 && d2 >= 0 && d6 <= 0) return add(a, mul(ac, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4; if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return add(b, mul(sub(c, b), (d4 - d3) / ((d4 - d3) + (d5 - d6))));
  const den = 1 / (va + vb + vc); return add(a, add(mul(ab, vb * den), mul(ac, vc * den)));
}
// signed distance of each point (a flat array of xyz, or [[x, y, z]]) from the scan: + outside it, - inside
function deviation(points, scan) {
  const Pts = Array.isArray(points[0]) ? points : Array.from({ length: points.length / 3 }, (_, i) => [points[i * 3], points[i * 3 + 1], points[i * 3 + 2]]);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of scan.V) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
  const area = scan.T.reduce((s, t) => s + triArea(scan, t), 0), h = Math.max(Math.sqrt(area / Math.max(1, scan.T.length)) * 2, dist(lo, hi) / 200, 1e-6);
  const cell = p => p.map((v, k) => Math.floor((v - lo[k]) / h)), grid = new Map(), K = (i, j, k) => i + ',' + j + ',' + k;
  scan.T.forEach((t, f) => { const ps = t.map(i => scan.V[i]), a = cell(ps.reduce((m, p) => m.map((v, k) => Math.min(v, p[k])), [Infinity, Infinity, Infinity])), b = cell(ps.reduce((m, p) => m.map((v, k) => Math.max(v, p[k])), [-Infinity, -Infinity, -Infinity])); for (let i = a[0]; i <= b[0]; i++) for (let j = a[1]; j <= b[1]; j++) for (let k = a[2]; k <= b[2]; k++) { const key = K(i, j, k); if (!grid.has(key)) grid.set(key, []); grid.get(key).push(f); } });
  const span = Math.ceil(dist(lo, hi) / h) + 2, N = scan.T.map(t => unit(triN(scan, t)));
  const d = new Float64Array(Pts.length);
  Pts.forEach((p, i) => {
    const c = cell(p); let best = Infinity, sign = 1;
    for (let ring = 0; ring <= span; ring++) {
      for (let a = -ring; a <= ring; a++) for (let b = -ring; b <= ring; b++) for (let e = -ring; e <= ring; e++) {
        if (Math.max(Math.abs(a), Math.abs(b), Math.abs(e)) !== ring) continue;
        for (const f of grid.get(K(c[0] + a, c[1] + b, c[2] + e)) || []) { const t = scan.T[f], q = closestOnTri(p, scan.V[t[0]], scan.V[t[1]], scan.V[t[2]]), dd = dist(p, q); if (dd < best) { best = dd; sign = dot(sub(p, q), N[f]) >= 0 ? 1 : -1; } }
      }
      if (best <= ring * h) break;
    }
    d[i] = best * sign;
  });
  const abs = Array.from(d, Math.abs);
  return { d, max: Math.max(0, ...abs), rms: rmsOf(Array.from(d)), mean: abs.reduce((s, v) => s + v, 0) / (abs.length || 1) };
}
// blue (inside the scan) through green (on it) to red (outside), for |d| up to range
function devColour(v, range) {
  const t = clamp(v / (range || 1), -1, 1);
  const g = [0.2, 0.75, 0.35], to = t < 0 ? [0.15, 0.35, 0.95] : [0.95, 0.2, 0.1], s = Math.abs(t);
  return g.map((v, k) => v + (to[k] - v) * s);
}

return { ScanError, parsePLY, plySoup, read, weld, toSoup, report, describe, repair, boundaryLoops, components, smooth, decimate, signedVolume,
  segment, regionPoints, faceData, fit, fitAuto, fitRegions, fitFreeform, fitText, distanceTo, project, eigSym3, solve,
  section, fitOutline, fitSection, sketchFrom, featuresFromFit, featuresFromSection, frameOfFit, datumPlaneFor,
  snap, exactFaces, exactSolid, solidFeature, deviation, devColour, closestOnTri };
});
