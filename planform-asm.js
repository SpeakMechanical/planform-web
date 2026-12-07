// Planform Assembly: the mate solver, face and axis picking, interference volumes and the parts list.
// Components are rigid bodies placed by a pose { p: [x, y, z] mm, q: [x, y, z, w] unit quaternion }.
// Mates tie a reference (a plane or an axis, in the part's own coordinates) on one component to one on
// another. The solver moves the free components by damped least squares until every mate holds, then
// counts the degrees of freedom left, the way the Sketcher does: fully, under or over constrained.
// No dependencies, so Planform Assembly loads it as window.PlanformAsm and node's test runner with require().
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformAsm = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

/* ---------- vectors and quaternions ---------- */
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(a[0], a[1], a[2]);
const unit = a => { const l = len(a); return l > 1e-300 ? mul(a, 1 / l) : [0, 0, 1]; };
const qmul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const qnorm = q => { const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1; return q.map(v => v / l); };
function qrot(q, v) { // rotate v by unit quaternion q
  const u = [q[0], q[1], q[2]], t = mul(cross(u, v), 2);
  return add(add(v, mul(t, q[3])), cross(u, t));
}
function qfromRotvec(w) { // rotation by |w| radians about w
  const a = len(w); if (a < 1e-15) return qnorm([w[0] / 2, w[1] / 2, w[2] / 2, 1]);
  const s = Math.sin(a / 2) / a; return [w[0] * s, w[1] * s, w[2] * s, Math.cos(a / 2)];
}
const qaxis = (axis, deg) => qfromRotvec(mul(unit(axis), deg * Math.PI / 180));
const ID = () => ({ p: [0, 0, 0], q: [0, 0, 0, 1] });
const clonePose = s => ({ p: s.p.slice(), q: s.q.slice() });
const toWorld = (s, v) => add(qrot(s.q, v), s.p);
const dirWorld = (s, v) => qrot(s.q, v);

/* ---------- mates ---------- */
// What each mate takes away, in degrees of freedom, when its two references are of the given kinds.
const MATES = {
  coincident: { label: 'Coincident', refs: 'planes or axes', value: null },
  concentric: { label: 'Concentric', refs: 'round faces', value: null },
  distance: { label: 'Distance', refs: 'faces', value: 'mm' },
  angle: { label: 'Angle', refs: 'faces or axes', value: '°' },
};
function nominal(m) {
  const pp = m.a.type === 'plane' && m.b.type === 'plane', aa = m.a.type === 'axis' && m.b.type === 'axis';
  if (m.type === 'angle') return 1;
  if (m.type === 'concentric') return 4;
  if (m.type === 'coincident') return pp ? 3 : aa ? 4 : 2;
  if (m.type === 'distance') return pp ? 3 : aa ? 3 : 1;
  return 0;
}
// can these two references take this mate? returns an error message or ''
function mateError(type, a, b) {
  if (!a || !b) return 'Pick two references.';
  if (a.comp === b.comp) return 'Both references are on the same component. Pick a face on another component.';
  if (type === 'concentric' && (a.type !== 'axis' || b.type !== 'axis')) return 'Concentric needs two round faces (holes, pins, shafts).';
  return '';
}

// residuals of one mate: zero when it holds. Angular rows are scaled by L (mm) to match lengths.
function residuals(m, sa, sb, L) {
  const A = m.a, B = m.b;
  const pa = toWorld(sa, A.p), pb = toWorld(sb, B.p), na = unit(dirWorld(sa, A.n)), nb = unit(dirWorld(sb, B.n));
  const v = m.value || 0, d = sub(pb, pa);
  const perp = (x, n) => sub(x, mul(n, dot(x, n)));
  const par = () => mul(cross(na, nb), L);                         // two axes or normals parallel (either way)
  const opp = () => mul(add(nb, mul(na, m.flip ? -1 : 1)), L);      // two face normals opposed (or aligned, flipped)
  const pp = A.type === 'plane' && B.type === 'plane', aa = A.type === 'axis' && B.type === 'axis';
  switch (m.type) {
    case 'angle': {
      const c = dot(na, nb), want = Math.cos(v * Math.PI / 180);
      return [(c - want) * L];
    }
    case 'concentric': return [...par(), ...perp(d, na)];
    case 'coincident':
    case 'distance': {
      const gap = m.type === 'distance' ? v : 0;
      if (pp) return [...opp(), dot(d, na) - gap];
      if (aa) return m.type === 'coincident' ? [...par(), ...perp(d, na)] : [...par(), len(perp(d, na)) - gap];
      // a plane and an axis: the axis lies in the plane (coincident) or runs parallel to it at a distance
      const [pl, ax, pPl, pAx] = A.type === 'plane' ? [na, nb, pa, pb] : [nb, na, pb, pa];
      if (m.type === 'coincident') return [dot(ax, pl) * L, dot(sub(pAx, pPl), pl)];
      return [dot(ax, pl) * L, dot(sub(pAx, pPl), pl) - gap];
    }
  }
  return [];
}

/* ---------- small dense linear algebra ---------- */
function solveSym(M, b) { // Gaussian elimination with partial pivoting; M is n×n (array of rows), modified
  const n = b.length;
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-300) continue;
    [M[c], M[p]] = [M[p], M[c]]; [b[c], b[p]] = [b[p], b[c]];
    for (let r = c + 1; r < n; r++) { const f = M[r][c] / M[c][c]; if (!f) continue; for (let k = c; k < n; k++) M[r][k] -= f * M[c][k]; b[r] -= f * b[c]; }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) { let s = b[r]; for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k]; x[r] = Math.abs(M[r][r]) < 1e-300 ? 0 : s / M[r][r]; }
  return x;
}
// incremental Gram-Schmidt: adds the rows that are independent of the basis so far; returns how many
function grow(basis, rows, tol) {
  let added = 0;
  for (const r0 of rows) {
    let r = r0.slice(); const n0 = Math.sqrt(r.reduce((s, x) => s + x * x, 0));
    if (n0 < tol) continue;
    for (let pass = 0; pass < 2; pass++) for (const b of basis) { const k = r.reduce((s, x, i) => s + x * b[i], 0); for (let i = 0; i < r.length; i++) r[i] -= k * b[i]; }
    const n1 = Math.sqrt(r.reduce((s, x) => s + x * x, 0));
    if (n1 > 1e-6 * Math.max(1, n0)) { basis.push(r.map(x => x / n1)); added++; }
  }
  return added;
}

/* ---------- the solver ---------- */
// comps: [{ id, pose: { p, q }, grounded }]. mates: [{ id, type, a: ref, b: ref, value, flip, off }],
// ref = { comp, type: 'plane' | 'axis', p: [..], n: [..] } in the component's own coordinates.
// Returns new poses and the constraint status. Nothing passed in is modified.
function solve(comps, mates, opts = {}) {
  const L = opts.scale || 100, tol = opts.tol || 1e-7, maxIt = opts.maxIt || 200;
  const poses = new Map(comps.map(c => [c.id, clonePose(c.pose)]));
  const grounded = new Set(comps.filter(c => c.grounded).map(c => c.id));
  if (!grounded.size && comps.length) grounded.add(comps[0].id);
  const active = mates.filter(m => !m.off && poses.has(m.a.comp) && poses.has(m.b.comp) && m.a.comp !== m.b.comp);
  // components that some mate reaches; the rest stay where they are
  const touched = new Set(); for (const m of active) { touched.add(m.a.comp); touched.add(m.b.comp); }
  const free = comps.map(c => c.id).filter(id => !grounded.has(id) && touched.has(id));
  const col = new Map(free.map((id, i) => [id, i * 6])), n = free.length * 6;

  const evalAll = P => { const r = []; for (const m of active) r.push(...residuals(m, P.get(m.a.comp), P.get(m.b.comp), L)); return r; };
  const stepped = (P, x) => { // poses moved by x: 3 translations (mm) and 3 rotations (scaled by L) per component
    const Q = new Map(P);
    for (const id of free) {
      const c = col.get(id), s = P.get(id);
      Q.set(id, { p: [s.p[0] + x[c], s.p[1] + x[c + 1], s.p[2] + x[c + 2]], q: qnorm(qmul(qfromRotvec([x[c + 3] / L, x[c + 4] / L, x[c + 5] / L]), s.q)) });
    }
    return Q;
  };
  const jacobian = (P, r0) => { // numerical, central differences; rows per residual, columns per variable
    const J = r0.map(() => new Array(n).fill(0)), h = 1e-5 * L, x = new Array(n).fill(0);
    for (let j = 0; j < n; j++) {
      x[j] = h; const rp = evalAll(stepped(P, x)); x[j] = -h; const rm = evalAll(stepped(P, x)); x[j] = 0;
      for (let i = 0; i < r0.length; i++) J[i][j] = (rp[i] - rm[i]) / (2 * h);
    }
    return J;
  };
  const cost = r => r.reduce((s, v) => s + v * v, 0);

  // damped least squares, minimum-norm steps: components move as little as the mates allow
  function run(P) {
    let r = evalAll(P), c = cost(r), lam = 1e-6, it = 0;
    for (; it < maxIt && Math.sqrt(c) > tol * 0.01; it++) {
      const J = jacobian(P, r), m = r.length;
      const A = J.map((ri, i) => J.map((rk, k) => ri.reduce((s, v, j) => s + v * rk[j], 0) + (i === k ? lam : 0)));
      const y = solveSym(A, r.map(v => -v));
      const x = new Array(n).fill(0); for (let i = 0; i < m; i++) for (let j = 0; j < n; j++) x[j] += J[i][j] * y[i];
      const Q = stepped(P, x), r2 = evalAll(Q), c2 = cost(r2);
      if (c2 < c) { P = Q; r = r2; c = c2; lam = Math.max(lam / 10, 1e-12); }
      else { lam *= 10; if (lam > 1e8) break; }
    }
    return { P, r, err: Math.sqrt(c), it };
  }

  let best = null, its = 0;
  if (n && active.length) {
    // a start that faces the wrong way can stall on a saddle; retry from turned copies of the start
    const turns = opts.restarts === false ? [null] : [null, [1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0], [0, 1, 1], [1, 0, 1], [1, 1, 1]];
    for (const ax of turns) {
      for (const deg of ax ? [90, 180, -90] : [0]) {
        let P = poses;
        if (ax) { P = new Map(poses); for (const id of free) { const s = P.get(id); P.set(id, { p: s.p, q: qnorm(qmul(qaxis(ax, deg), s.q)) }); } }
        const res = run(P); its += res.it;
        if (!best || res.err < best.err) best = res;
        if (best.err < tol) break;
      }
      if (best.err < tol) break;
    }
  }
  const P = best ? best.P : poses, err = best ? best.err : 0, ok = err < tol;

  // degrees of freedom left, which mates add nothing new, and which components can still move
  const r = evalAll(P), J = n ? jacobian(P, r) : [];
  const basis = [], redundant = []; let row = 0;
  for (const m of active) {
    const k = residuals(m, P.get(m.a.comp), P.get(m.b.comp), L).length, rows = J.slice(row, row + k); row += k;
    const got = grow(basis, rows, 1e-9);
    if (!got) redundant.push(m.id); // adds nothing the mates before it did not (partial overlap is normal: a box in a corner)
  }
  const rank = basis.length, dof = n - rank;
  const perComp = {};
  if (n) {
    const ns = []; for (let j = 0; j < n; j++) { const e = new Array(n).fill(0); e[j] = 1; const b2 = basis.map(x => x.slice()); if (grow(b2, [e], 1e-12)) { ns.push(b2[b2.length - 1]); basis.push(b2[b2.length - 1]); } }
    for (const id of free) { const c = col.get(id), sb = []; grow(sb, ns.map(v => v.slice(c, c + 6)), 1e-6); perComp[id] = sb.length; }
  }
  for (const c of comps) if (!(c.id in perComp)) perComp[c.id] = grounded.has(c.id) ? 0 : 6;
  const unmated = comps.filter(c => !grounded.has(c.id) && !touched.has(c.id)).map(c => c.id);
  const totalDof = Object.values(perComp).reduce((s, v) => s + v, 0);

  let conflicting = [];
  if (!ok && opts.findConflicts !== false) { // which mates, taken away one at a time, let the rest hold?
    for (const m of active) {
      const rest = solve(comps, mates.filter(x => x !== m), Object.assign({}, opts, { findConflicts: false, restarts: false, maxIt: 80 }));
      if (rest.ok) conflicting.push(m.id);
    }
    if (!conflicting.length) conflicting = active.map(m => m.id);
  }
  const status = !ok ? 'conflicting' : redundant.length ? 'redundant' : totalDof ? 'under' : 'fully';
  const out = new Map(); for (const c of comps) out.set(c.id, clonePose(ok || opts.keepFailed ? P.get(c.id) : c.pose));
  return { ok, err, poses: out, dof: totalDof, perComp, redundant, conflicting, unmated, status, iterations: its, grounded: [...grounded] };
}
// what the status means, in the words the Sketcher uses
function describe(res, nameOf = id => String(id), mateName = id => 'mate ' + id) {
  const list = ids => ids.map(mateName).join(', ');
  if (res.status === 'conflicting') return { level: 'err', text: `Over-constrained: conflicting mates (${list(res.conflicting)}). Suppress or change one.` };
  if (res.status === 'redundant') return { level: 'warn', text: `Over-constrained: redundant mates (${list(res.redundant)}). They add nothing; suppress them.` + (res.dof ? ` ${res.dof} degree${res.dof === 1 ? '' : 's'} of freedom left.` : '') };
  if (res.status === 'under') {
    const parts = Object.entries(res.perComp).filter(([, v]) => v > 0).map(([id, v]) => `${nameOf(id)} ${v}`);
    return { level: 'under', text: `Under-constrained: ${res.dof} degree${res.dof === 1 ? '' : 's'} of freedom (${parts.join(', ')}).` };
  }
  return { level: 'ok', text: 'Fully constrained.' };
}

/* ---------- picking faces and axes on a triangle soup ---------- */
// P: Float32Array or array, 9 numbers per triangle, in the part's own coordinates
function triNormal(P, t) {
  const i = t * 9, a = [P[i], P[i + 1], P[i + 2]], b = [P[i + 3], P[i + 4], P[i + 5]], c = [P[i + 6], P[i + 7], P[i + 8]];
  const n = cross(sub(b, a), sub(c, a)), l = len(n);
  return { n: l > 0 ? mul(n, 1 / l) : [0, 0, 1], area: l / 2, c: [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3], v: [a, b, c] };
}
// triangles that share a vertex (positions matched to 1e-4 mm, so CSG output works too)
function adjacency(P) {
  const nt = P.length / 9, byV = new Map(), key = (x, y, z) => `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
  const vk = new Array(nt * 3);
  for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) { const i = t * 9 + k * 3, s = key(P[i], P[i + 1], P[i + 2]); vk[t * 3 + k] = s; let a = byV.get(s); if (!a) byV.set(s, a = []); a.push(t); }
  const info = []; for (let t = 0; t < nt; t++) info.push(triNormal(P, t));
  return { nt, info, near: t => { const o = new Set(); for (let k = 0; k < 3; k++) for (const u of byV.get(vk[t * 3 + k])) if (u !== t) o.add(u); return o; } };
}
function grownRegion(adj, seed, accept) {
  const seen = new Set([seed]), stack = [seed];
  while (stack.length) { const t = stack.pop(); for (const u of adj.near(t)) if (!seen.has(u) && adj.info[u].area > 0 && accept(t, u)) { seen.add(u); stack.push(u); } }
  return [...seen];
}
// the face under triangle `seed`: a plane, or the axis of a round face
function pickFeature(P, seed, adj) {
  adj = adj || adjacency(P);
  const s = adj.info[seed], cosSmooth = Math.cos(32 * Math.PI / 180), cosFlat = Math.cos(0.5 * Math.PI / 180);
  const smooth = grownRegion(adj, seed, (t, u) => dot(adj.info[t].n, adj.info[u].n) > cosSmooth);
  const flatAll = smooth.every(t => dot(adj.info[t].n, s.n) > cosFlat);
  const planeOf = () => {
    const w0 = dot(s.n, s.c), tris = grownRegion(adj, seed, (t, u) => dot(adj.info[u].n, s.n) > cosFlat && Math.abs(dot(adj.info[u].c, s.n) - w0) < 1e-3);
    let A = 0, c = [0, 0, 0]; for (const t of tris) { const f = adj.info[t]; A += f.area; c = add(c, mul(f.c, f.area)); }
    return { type: 'plane', p: c.map(v => v / A), n: s.n.slice(), tris };
  };
  if (flatAll || smooth.length < 3) return planeOf();
  // axis: the direction most perpendicular to every normal (smallest eigenvector of Σ a·n nᵀ)
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const t of smooth) { const f = adj.info[t]; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) M[i][j] += f.area * f.n[i] * f.n[j]; }
  const ax = smallestEigvec(M);
  if (smooth.some(t => Math.abs(dot(adj.info[t].n, ax)) > 0.12)) return planeOf(); // a sphere or free-form: use the facet's plane
  // a point on the axis: closest to every normal line (each passes through the axis of a cylinder)
  const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
  for (const t of smooth) {
    const f = adj.info[t];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      const m = (i === j ? 1 : 0) - f.n[i] * f.n[j] - ax[i] * ax[j]; // project out the normal and the axis
      A[i][j] += f.area * m; b[i] += f.area * m * f.c[j];
    }
  }
  let ctr = [0, 0, 0], W = 0; for (const t of smooth) { const f = adj.info[t]; ctr = add(ctr, mul(f.c, f.area)); W += f.area; } ctr = mul(ctr, 1 / W);
  for (let i = 0; i < 3; i++) { A[i][i] += 1e-9; } // the point along the axis is free: pin it near the centroid
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { A[i][j] += ax[i] * ax[j]; b[i] += ax[i] * ax[j] * ctr[j]; }
  const p = solveSym(A.map(r => r.slice()), b.slice());
  let R = 0, k = 0, lo = Infinity, hi = -Infinity;
  for (const t of smooth) for (const v of adj.info[t].v) { const d = sub(v, p), h = dot(d, ax); R += len(sub(d, mul(ax, h))); k++; lo = Math.min(lo, h); hi = Math.max(hi, h); }
  return { type: 'axis', p: add(p, mul(ax, (lo + hi) / 2)), n: ax, r: R / k, len: hi - lo, tris: smooth };
}
function smallestEigvec(M) { // symmetric 3×3, Jacobi rotations
  const a = M.map(r => r.slice()), V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = 0; for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) off += a[i][j] * a[i][j];
    if (off < 1e-24) break;
    for (let p = 0; p < 3; p++) for (let q = p + 1; q < 3; q++) {
      if (Math.abs(a[p][q]) < 1e-300) continue;
      const th = (a[q][q] - a[p][p]) / (2 * a[p][q]), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) { const kp = a[k][p], kq = a[k][q]; a[k][p] = c * kp - s * kq; a[k][q] = s * kp + c * kq; }
      for (let k = 0; k < 3; k++) { const pk = a[p][k], qk = a[q][k]; a[p][k] = c * pk - s * qk; a[q][k] = s * pk + c * qk; }
      for (let k = 0; k < 3; k++) { const kp = V[k][p], kq = V[k][q]; V[k][p] = c * kp - s * kq; V[k][q] = s * kp + c * kq; }
    }
  }
  let m = 0; for (let i = 1; i < 3; i++) if (a[i][i] < a[m][m]) m = i;
  return unit([V[0][m], V[1][m], V[2][m]]);
}
// the value a distance or angle mate has right now, so making one moves nothing
function measure(type, sa, A, sb, B) {
  const pa = toWorld(sa, A.p), pb = toWorld(sb, B.p), na = unit(dirWorld(sa, A.n)), nb = unit(dirWorld(sb, B.n));
  if (type === 'angle') return Math.acos(Math.max(-1, Math.min(1, dot(na, nb)))) * 180 / Math.PI;
  const d = sub(pb, pa);
  if (A.type === 'plane') return dot(d, na);
  if (B.type === 'plane') return -dot(d, nb);
  return len(sub(d, mul(na, dot(d, na))));
}

/* ---------- solids: volume, bounds, overlap ---------- */
function volume(P) {
  let V = 0;
  for (let i = 0; i < P.length; i += 9) V += (P[i] * (P[i + 4] * P[i + 8] - P[i + 5] * P[i + 7]) - P[i + 1] * (P[i + 3] * P[i + 8] - P[i + 5] * P[i + 6]) + P[i + 2] * (P[i + 3] * P[i + 7] - P[i + 4] * P[i + 6])) / 6;
  return V;
}
function bounds(P) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { const v = P[i + k]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
  return { lo, hi };
}
function transformSoup(P, s) {
  const out = new Float64Array(P.length);
  for (let i = 0; i < P.length; i += 3) { const w = toWorld(s, [P[i], P[i + 1], P[i + 2]]); out[i] = w[0]; out[i + 1] = w[1]; out[i + 2] = w[2]; }
  return out;
}
// along vertical columns through box (x0, y0)–(x1, y1): the z spans that lie inside the solid,
// found from where the column crosses the surface and which way each face points (winding number)
function columns(P, x0, y0, dx, dy, nx, ny) {
  const hits = Array.from({ length: nx * ny }, () => []);
  for (let t = 0; t < P.length; t += 9) {
    const ax = P[t], ay = P[t + 1], az = P[t + 2], bx = P[t + 3], by = P[t + 4], bz = P[t + 5], cx = P[t + 6], cy = P[t + 7], cz = P[t + 8];
    const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax); if (Math.abs(nz) < 1e-14) continue;
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - x0) / dx - 0.5)), i1 = Math.min(nx - 1, Math.ceil((Math.max(ax, bx, cx) - x0) / dx - 0.5));
    const j0 = Math.max(0, Math.floor((Math.min(ay, by, cy) - y0) / dy - 0.5)), j1 = Math.min(ny - 1, Math.ceil((Math.max(ay, by, cy) - y0) / dy - 0.5));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = x0 + (i + 0.5) * dx, y = y0 + (j + 0.5) * dy;
      const w0 = ((bx - x) * (cy - y) - (by - y) * (cx - x)) / nz, w1 = ((cx - x) * (ay - y) - (cy - y) * (ax - x)) / nz, w2 = 1 - w0 - w1;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue;
      hits[j * nx + i].push([w0 * az + w1 * bz + w2 * cz, nz > 0 ? -1 : 1]); // upward-facing: leaving the solid
    }
  }
  return hits.map(h => {
    h.sort((a, b) => a[0] - b[0]); const spans = []; let w = 0, s = 0;
    for (const [z, d] of h) { const was = w > 0; w += d; if (!was && w > 0) s = z; else if (was && w <= 0) spans.push([s, z]); }
    return spans;
  });
}
// volume shared by two closed solids (world space), by integrating columns over their common box
function overlapVolume(PA, PB, res = 96, ba = bounds(PA), bb = bounds(PB)) {
  const lo = [0, 1, 2].map(k => Math.max(ba.lo[k], bb.lo[k])), hi = [0, 1, 2].map(k => Math.min(ba.hi[k], bb.hi[k]));
  if (hi[0] - lo[0] <= 1e-9 || hi[1] - lo[1] <= 1e-9 || hi[2] - lo[2] <= 1e-9) return 0;
  // a slight irrational offset keeps the columns off edges and vertices
  const nx = res, ny = res, dx = (hi[0] - lo[0]) / nx, dy = (hi[1] - lo[1]) / ny, x0 = lo[0] + dx * 0.0137, y0 = lo[1] + dy * 0.0071;
  const ca = columns(PA, x0, y0, dx, dy, nx, ny), cb = columns(PB, x0, y0, dx, dy, nx, ny);
  let v = 0;
  for (let k = 0; k < ca.length; k++) {
    const sa = ca[k], sb = cb[k]; if (!sa.length || !sb.length) continue;
    let i = 0, j = 0;
    while (i < sa.length && j < sb.length) {
      const l = Math.max(sa[i][0], sb[j][0]), h = Math.min(sa[i][1], sb[j][1]);
      if (h > l) v += h - l;
      if (sa[i][1] < sb[j][1]) i++; else j++;
    }
  }
  return v * dx * dy;
}
// every pair of solids that overlap by more than a sliver: [{ a, b, vol }]
// items: [{ id, P (world soup), vol }]. Overlaps smaller than `rel` of the smaller part are contact, not interference.
function interference(items, opts = {}) {
  const rel = opts.rel ?? 0.002, abs = opts.abs ?? 0.01, res = opts.res || 96;
  const bx = items.map(it => bounds(it.P)), out = [];
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
    const a = bx[i], b = bx[j];
    if ([0, 1, 2].some(k => a.hi[k] <= b.lo[k] + 1e-9 || b.hi[k] <= a.lo[k] + 1e-9)) continue;
    const vol = overlapVolume(items[i].P, items[j].P, res, a, b);
    const small = Math.min(Math.abs(items[i].vol || Infinity), Math.abs(items[j].vol || Infinity));
    if (vol > abs && vol > rel * (isFinite(small) ? small : 0)) out.push({ a: items[i].id, b: items[j].id, vol });
  }
  return out.sort((p, q) => q.vol - p.vol);
}

/* ---------- parts list ---------- */
// comps: [{ part }]; parts: { [partId]: { name, vol (mm³), density (g/cm³), material } }
function bom(comps, parts) {
  const rows = new Map();
  for (const c of comps) {
    let r = rows.get(c.part);
    if (!r) { const p = parts[c.part] || {}; r = { part: c.part, name: p.name || 'Missing part', qty: 0, material: p.material || '', density: p.density || 0, unitMass: (p.vol || 0) / 1000 * (p.density || 0) }; rows.set(c.part, r); }
    r.qty++;
  }
  const list = [...rows.values()].sort((a, b) => a.name.localeCompare(b.name)).map((r, i) => Object.assign(r, { item: i + 1, totalMass: r.unitMass * r.qty }));
  return { rows: list, qty: list.reduce((s, r) => s + r.qty, 0), mass: list.reduce((s, r) => s + r.totalMass, 0) };
}
function bomCSV(b) {
  const q = s => /[",\n]/.test(String(s)) ? `"${String(s).replace(/"/g, '""')}"` : String(s);
  const f = v => (Math.round(v * 100) / 100).toFixed(2);
  const lines = [['Item', 'Part', 'Qty', 'Material', 'Density (g/cm3)', 'Unit mass (g)', 'Total mass (g)'].join(',')];
  for (const r of b.rows) lines.push([r.item, q(r.name), r.qty, q(r.material), r.density ? r.density.toFixed(2) : '', f(r.unitMass), f(r.totalMass)].join(','));
  lines.push(['', 'Total', b.qty, '', '', '', f(b.mass)].join(','));
  return lines.join('\r\n') + '\r\n';
}

return { MATES, add, sub, mul, dot, cross, unit, qmul, qnorm, qrot, qfromRotvec, qaxis, ID, toWorld, dirWorld, nominal, mateError, residuals,
  solve, describe, adjacency, pickFeature, measure, volume, bounds, transformSoup, overlapVolume, interference, bom, bomCSV };
});
