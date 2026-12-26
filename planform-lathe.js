// Planform Lathe: two-axis turning from a part's shape: facing, drilling, roughing, finishing, grooving, boring,
// threading and parting off, as G-code for a Fanuc-style control or LinuxCNC.
//   axisOf(P)                 the axis the part is round about, or null
//   profile(P, opts)          the turned outline: spans along the axis with the outside and the bore radius at each end
//   threads(prof)             outside steps that match an ISO metric thread size
//   turn(P, opts)             the whole job: { program, prof, tools, notes, warnings, stats, check } or { error }
//   gcode(job, post)          the program as text; readGcode(text) reads it back into moves
//   simulate(job, moves)      cuts a bar of stock with the tools' real outlines: gouges, crashes and what is left
// Machine coordinates: Z0 is the finished front face and the part lies at Z minus, towards the chuck. X is a diameter
// in the program and a radius everywhere else. Turning tools are programmed at the imaginary tip (the corner where the
// lines touching the nose along X and Z meet) with the nose radius already in the path, so no G41/G42 is used; a
// grooving or parting tool is programmed at its chuck-side corner, a boring bar and a drill at their own tips.
// G-code moves real machines: run it dry first, and have a machinist read it before it cuts metal.
// Needs planform-cam.js (offsets). window.PlanformLathe, or require().
(function (root, factory) {
  const m = factory(() => typeof module === 'object' && module.exports ? require('./planform-cam.js') : root.PlanformCAM);
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformLathe = m;
})(typeof self !== 'undefined' ? self : this, function (CAM) {
'use strict';
const D2R = Math.PI / 180, EPS = 1e-6, num = v => { const r = Math.round(v * 1000) / 1000; return (Object.is(r, -0) ? 0 : r).toString(); };

/* =================== the turned outline =================== */
function triData(P, a) {
  const u = (a + 1) % 3, v = (a + 2) % 3, lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) [u, v].forEach((k, j) => { lo[j] = Math.min(lo[j], P[i + k]); hi[j] = Math.max(hi[j], P[i + k]); });
  const c = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2], half = Math.max(hi[0] - lo[0], hi[1] - lo[1]) / 2, T = []; let side = 0, round = 0, R = 0;
  for (let i = 0; i < P.length; i += 9) {
    const p = [0, 3, 6].map(k => [P[i + k + a], P[i + k + u] - c[0], P[i + k + v] - c[1]]), e = [1, 2].map(k => p[k].map((x, j) => x - p[0][j]));
    const n = [e[0][1] * e[1][2] - e[0][2] * e[1][1], e[0][2] * e[1][0] - e[0][0] * e[1][2], e[0][0] * e[1][1] - e[0][1] * e[1][0]], l = Math.hypot(...n); if (l < 1e-12) continue;
    const m = [0, 1, 2].map(j => (p[0][j] + p[1][j] + p[2][j]) / 3), r = Math.hypot(m[1], m[2]) || 1e-9, nr = (n[1] * m[1] + n[2] * m[2]) / l / r, nt = (n[2] * m[1] - n[1] * m[2]) / l / r;
    for (const q of p) R = Math.max(R, Math.hypot(q[1], q[2]));
    if (Math.abs(n[0]) / l < 0.999) { side += l / 2; if (Math.abs(nt) < 0.12) round += l / 2; }
    T.push({ p, nr, nt });
  }
  return { T, R, half, share: side ? round / side : 0, other: side - round, c };
}
function axisOf(P) {
  let best = null; for (let a = 0; a < 3; a++) { const d = triData(P, a); if (d.R > d.half * 1.03 || d.share < 0.6) continue; if (!best || d.share > best.share) best = { axis: a, share: d.share, D: 2 * d.R, other: d.other, centre: d.c }; }
  return best;
}
// one side of a level x: what the part's section looks like just to the right (+1) or left (-1) of it
function radii(T, x, sg) {
  let out = 0; const inner = []; let turn = 0;
  for (const t of T) {
    const lo = Math.min(t.p[0][0], t.p[1][0], t.p[2][0]), hi = Math.max(t.p[0][0], t.p[1][0], t.p[2][0]); if (sg > 0 ? !(hi > x + 1e-5 && lo <= x + 1e-5) : !(lo < x - 1e-5 && hi >= x - 1e-5)) continue;
    const s = []; for (let k = 0; k < 3; k++) { const a = t.p[k], b = t.p[(k + 1) % 3]; if (Math.abs(a[0] - x) <= 1e-5) s.push(a); else if ((a[0] - x) * (b[0] - x) < 0 && Math.abs(b[0] - x) > 1e-5) { const f = (x - a[0]) / (b[0] - a[0]); s.push([x, a[1] + f * (b[1] - a[1]), a[2] + f * (b[2] - a[2])]); } }
    if (!s.length) continue; const r = Math.max(...s.map(q => Math.hypot(q[1], q[2]))); out = Math.max(out, r); if (t.nr < -0.02 && Math.abs(t.nt) < 0.5) inner.push(r);
    // the angle this piece spans, the way its outside faces: a whole turn when the axis is inside the metal
    if (s.length >= 2) { let q = [s[0], s[1]], d = Math.atan2(q[0][1] * q[1][2] - q[0][2] * q[1][1], q[0][1] * q[1][1] + q[0][2] * q[1][2]); turn += Math.abs(d) * (t.nr >= 0 ? 1 : -1); }
  }
  let bore = 0; if (turn < Math.PI && inner.length) { inner.sort((a, b) => a - b); bore = inner[0]; for (const r of inner) { if (r > bore * 1.02 + 0.02) break; bore = r; } }
  return [out, bore];
}
// opts: { axis, flip }. Spans run from the front face (z = 0) towards the chuck: { z0, z1, o0, o1, b0, b1 }
function profile(P, opts = {}) {
  const ax = opts.axis ?? (axisOf(P) || {}).axis; if (ax === undefined) return null;
  const D = triData(P, ax), xs = [...new Set(D.T.flatMap(t => t.p.map(p => Math.round(p[0] * 1e4) / 1e4)))].sort((a, b) => a - b), L = xs[xs.length - 1] - xs[0]; let sp = [];
  for (const t of D.T) for (const p of t.p) p[0] = Math.round(p[0] * 1e4) / 1e4;
  for (let i = 0; i + 1 < xs.length; i++) { const a = radii(D.T, xs[i], 1), b = radii(D.T, xs[i + 1], -1), m = radii(D.T, (xs[i] + xs[i + 1]) / 2, 1); const hollow = m[1] > 0; sp.push({ x0: xs[i], x1: xs[i + 1], o0: a[0], o1: b[0], b0: hollow ? a[1] || m[1] : 0, b1: hollow ? b[1] || m[1] : 0 }); }
  // the front is the end that leaves less to reach behind a shoulder, and the open end of the bore
  const cost = l => { let hi = 0, lb = Infinity, c = 0; for (const s of l) { hi = Math.max(hi, s.o0, s.o1); c += (s.z0 - s.z1) * (hi - (s.o0 + s.o1) / 2); const b = (s.b0 + s.b1) / 2; if (b > lb) c += (s.z0 - s.z1) * (b - lb) * 3; lb = Math.min(lb, b); } return c; };
  const A = sp.slice().reverse().map(s => ({ z0: s.x1 - xs[xs.length - 1], z1: s.x0 - xs[xs.length - 1], o0: s.o1, o1: s.o0, b0: s.b1, b1: s.b0 })), B = sp.map(s => ({ z0: xs[0] - s.x0, z1: xs[0] - s.x1, o0: s.o0, o1: s.o1, b0: s.b0, b1: s.b1 }));
  let plus = cost(A) <= cost(B) + 1e-6; if (opts.flip) plus = !plus;
  // join spans that carry on in a straight line
  const out = []; for (const s of plus ? A : B) { const q = out[out.length - 1]; if (q) { const k = (s.z0 - q.z0) / (s.z1 - q.z0), line = (a, m0, m1, b) => Math.abs(m0 - m1) < 2e-3 && Math.abs(a + (b - a) * k - m0) < 2e-3; if (line(q.o0, q.o1, s.o0, s.o1) && line(q.b0, q.b1, s.b0, s.b1)) { q.z1 = s.z1; q.o1 = s.o1; q.b1 = s.b1; continue; } } out.push(Object.assign({}, s)); }
  const e = [0, 0, 0]; e[ax] = plus ? 1 : -1; // where a machine point goes in the model: axis point + z along e + r along any normal
  const o = [0, 0, 0]; o[ax] = plus ? xs[xs.length - 1] : xs[0]; o[(ax + 1) % 3] = D.c[0]; o[(ax + 2) % 3] = D.c[1];
  let vol = 0; for (const s of out) { const f = (a, b) => (a * a + a * b + b * b) / 3; vol += Math.PI * (s.z0 - s.z1) * (f(s.o0, s.o1) - f(s.b0, s.b1)); }
  return { axis: ax, spans: out, L, R: Math.max(...out.flatMap(s => [s.o0, s.o1])), front: plus ? 1 : -1, dir: e, origin: o, volume: vol, other: D.other };
}
const line = (S, a, b) => { const p = []; for (const s of S) p.push([s.z0, s[a]], [s.z1, s[b]]); return p.filter((q, i) => !i || Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) > 1e-7); };
// radius of a line [z falling, r] at z; at a step, the side towards the chuck (sg -1) or the front (+1), or the largest
function at(L, z, pick = Math.max) { let r = null; for (let i = 0; i + 1 < L.length; i++) { const a = L[i], b = L[i + 1]; if (z > a[0] + EPS || z < b[0] - EPS) continue; const v = a[0] - b[0] < EPS ? pick(a[1], b[1]) : a[1] + (b[1] - a[1]) * (a[0] - z) / (a[0] - b[0]); r = r === null ? v : pick(r, v); } return r; }
// what a tool can reach when it may only go down towards the chuck at `deg` (0 = not at all)
function reach(L, deg) {
  const k = Math.tan(deg * D2R), out = [L[0].slice()]; let z = L[0][0], r = L[0][1];
  for (let i = 1; i < L.length; i++) {
    const [a, b] = [L[i - 1], L[i]], dz = a[0] - b[0]; if (dz < EPS) { if (b[1] > r) { r = b[1]; out.push([b[0], r]); } continue; }
    const f = t => a[1] + (b[1] - a[1]) * t, g = t => r - k * dz * t, d0 = f(0) - g(0), d1 = f(1) - g(1);
    if (d0 >= -EPS && d1 >= -EPS) out.push([b[0], b[1]]); else if (d0 <= EPS && d1 <= EPS) out.push([b[0], g(1)]);
    else { const t = d0 / (d0 - d1); out.push([a[0] - dz * t, f(t)], [b[0], Math.max(f(1), g(1))]); }
    z = b[0]; r = out[out.length - 1][1];
  }
  return out;
}
function tidy(L, tol) { // drop points that are within tol of the line through the ones kept
  const keep = new Uint8Array(L.length); keep[0] = keep[L.length - 1] = 1; const st = [[0, L.length - 1]];
  while (st.length) { const [a, b] = st.pop(); let w = tol, k = -1; const A = L[a], B = L[b], l = Math.hypot(B[0] - A[0], B[1] - A[1]); for (let i = a + 1; i < b; i++) { const d = l < 1e-9 ? Math.hypot(L[i][0] - A[0], L[i][1] - A[1]) : Math.abs((B[0] - A[0]) * (L[i][1] - A[1]) - (B[1] - A[1]) * (L[i][0] - A[0])) / l; if (d > w) { w = d; k = i; } } if (k >= 0) { keep[k] = 1; st.push([a, k], [k, b]); } }
  return L.filter((_, i) => keep[i]);
}
// the path of a tool's nose centre a distance d off the outline, front to back. inner: the metal is outside the line.
function nosePath(L, d, inner) {
  const far = 40 + d * 3, top = inner ? Math.max(...L.map(p => p[1])) + far : -far, pts = L.filter((p, i, a) => !i || Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) > 1e-6), z0 = pts[0][0], e = pts[pts.length - 1];
  const Q = [[z0, top], ...pts.map(p => p.slice()), [e[0] - far, e[1]], [e[0] - far, top]]; let ar = 0; Q.forEach((p, i) => { const q = Q[(i + 1) % Q.length]; ar += p[0] * q[1] - q[0] * p[1]; });
  const O = CAM().offsetRegion([ar > 0 ? Q : Q.reverse()], -d).sort((a, b) => Math.abs(CAM().area(b)) - Math.abs(CAM().area(a)))[0]; if (!O) return [];
  // the loop from its far front corner along the outline, until the nose is over the outline's back end
  const F = O.reduce((m, p, i) => Math.hypot(p[0] - z0 - d, p[1] - top) < Math.hypot(O[m][0] - z0 - d, O[m][1] - top) ? i : m, 0); let run = Array.from({ length: O.length }, (_, i) => O[(F + i) % O.length]);
  const onTop = p => Math.abs(p[1] - top) < d + 1; let k = 1; while (k < run.length - 1 && onTop(run[k]) && run[k][0] > z0 - 1) k++; if (onTop(run[k])) run = [run[0], ...run.slice(1).reverse()];
  const lim = e[0] + d, out = []; for (const p of run) { const q = out[out.length - 1]; if (q && p[0] < lim - 1e-9) { const t = (q[0] - lim) / (q[0] - p[0]); if (t > 1e-9) out.push([lim, q[1] + (p[1] - q[1]) * t]); break; } out.push(p); }
  return out;
}
// where a path lies below (above, for bores) a radius: [z from, z to] intervals, front first
function below(path, r, inner) {
  const s = inner ? -1 : 1, out = []; let from = null; const v = p => s * (p[1] - r);
  if (v(path[0]) < -EPS) from = path[0][0];
  for (let i = 0; i + 1 < path.length; i++) { const a = v(path[i]), b = v(path[i + 1]), z = () => path[i][0] + (path[i + 1][0] - path[i][0]) * a / (a - b); if (a >= -EPS && b < -EPS) from = a <= EPS ? path[i][0] : z(); else if (a < -EPS && b >= -EPS) { out.push([from, z()]); from = null; } }
  if (from !== null) out.push([from, path[path.length - 1][0]]); return out.filter(q => q[0] - q[1] > 1e-3);
}

/* =================== cutting data and tools =================== */
// starting points for coated carbide on a small lathe: speeds m/min, feeds mm/rev, depth of cut mm on the radius
const DATA = {
  steel: { label: 'Mild steel', rough: 160, finish: 200, f: 0.2, ff: 0.1, ap: 1.5, drill: 22, fd: 0.12, part: 90, fp: 0.06, thread: 80 },
  stainless: { label: 'Stainless steel', rough: 110, finish: 140, f: 0.18, ff: 0.1, ap: 1.2, drill: 12, fd: 0.08, part: 70, fp: 0.05, thread: 60 },
  al6061: { label: 'Aluminium', rough: 300, finish: 400, f: 0.25, ff: 0.12, ap: 2, drill: 60, fd: 0.15, part: 150, fp: 0.08, thread: 120 },
  brass: { label: 'Brass', rough: 200, finish: 260, f: 0.2, ff: 0.1, ap: 2, drill: 45, fd: 0.15, part: 120, fp: 0.07, thread: 100 },
  pom: { label: 'Acetal (POM)', rough: 300, finish: 400, f: 0.25, ff: 0.12, ap: 2.5, drill: 60, fd: 0.15, part: 150, fp: 0.1, thread: 120 },
};
const DEF = { material: 'steel', post: 'fanuc', stock: 0, face: 1, allowX: 0.25, allowZ: 0.1, nose: 0.8, noseF: 0.4, down: 40, groove: 3, partW: 3, rpmMax: 2500, part: true, bore: true, peck: 0, thread: null, clear: 2, rapid: 6000, hold: 25 };
const BARS = [6, 8, 10, 12, 14, 16, 18, 20, 22, 25, 28, 30, 32, 35, 36, 40, 45, 50, 55, 60, 65, 70, 75, 80, 90, 100, 110, 120, 130, 140, 150, 160, 180, 200, 220, 250];
const COARSE = { 5: 0.8, 6: 1, 8: 1.25, 10: 1.5, 12: 1.75, 14: 2, 16: 2, 18: 2.5, 20: 2.5, 22: 2.5, 24: 3, 27: 3, 30: 3.5, 33: 3.5, 36: 4, 39: 4, 42: 4.5, 48: 5, 56: 5.5, 64: 6 };
const FINE = { 8: [1], 10: [1.25, 1], 12: [1.5, 1.25], 16: [1.5], 20: [1.5, 2], 24: [2, 1.5], 27: [2], 30: [2, 1.5], 36: [3, 1.5], 42: [3, 1.5], 48: [3, 1.5] };
const deep = (S, a, b) => S.filter(s => Math.abs(s[a] - s[b]) < 1e-3 && s.z0 - s.z1 > 2);
function threads(prof) {
  return deep(prof.spans, 'o0', 'o1').flatMap(s => { const d = Math.round(2 * s.o0 * 20) / 20, D = Object.keys(COARSE).map(Number).find(k => d <= k + 0.02 && d >= k - 0.3); return D && s.z0 - s.z1 >= 2 * COARSE[D] ? [COARSE[D], ...(FINE[D] || [])].map((p, i) => ({ id: `M${D}x${p}@${num(s.z0)}`, d: D, pitch: p, z0: s.z0, z1: s.z1, label: `M${D}${i ? ` × ${p}` : ''}, ${num(s.z0 - s.z1)} mm long, from Z${num(s.z0)}` })) : []; });
}

/* =================== the job =================== */
// Steps: { op:'tool', n, tool, mode:'css'|'rpm', v } · { op:'rapid'|'feed', x, z, f } (x a radius) · { op:'thread', z, pitch } ·
//        { op:'comment' } · { op:'dwell', s }
function turn(P, opts = {}) {
  const o = Object.assign({}, DEF, opts), M = DATA[o.material] || DATA.steel, prof = profile(P, o), warnings = [], notes = [];
  if (!prof) return { error: 'This part isn’t round about a straight line, so a lathe can’t make it.', warnings, notes };
  const L = prof.L, S = prof.spans, stockR = (o.stock > 0 ? o.stock : BARS.find(d => d >= 2 * prof.R + 1) || Math.ceil(2 * prof.R + 2)) / 2, back = o.part ? o.partW : 0;
  if (stockR < prof.R - 1e-3) return { error: `The part is Ø${num(2 * prof.R)} mm, bigger than the Ø${num(2 * stockR)} mm bar.`, warnings, notes };
  if (prof.other > 1) notes.push(`${num(prof.other / 100)} cm2 of faces are not round (flats, keyways, cross holes): mill or drill them after turning`);
  const outer = line(S, 'o0', 'o1'), rEnd = outer[outer.length - 1][1], chuck = -L - back - 2, tail = -L - back - (o.part ? 1 : 0);
  const prog = [], add = s => { prog.push(s); if (s.x !== undefined) pos[0] = s.x; if (s.z !== undefined) pos[1] = s.z; }, pos = [stockR + 25, 60], home = { x: stockR + 25, z: Math.max(60, o.homeZ || 0) };
  let n = 0; const tools = [], tool = (t, mode, v, label) => { if (n) { add({ op: 'rapid', x: home.x }); add({ op: 'rapid', z: home.z }); } n++; const T = Object.assign({ n, label }, t); tools.push(T); add({ op: 'tool', n, tool: T, mode, v, label }); return T; };
  const rs = stockR + o.clear, zs = o.face + o.clear, rapid = (x, z) => add(Object.assign({ op: 'rapid' }, x === undefined ? {} : { x }, z === undefined ? {} : { z })), feed = (x, z, f) => add(Object.assign({ op: 'feed', f }, x === undefined ? {} : { x }, z === undefined ? {} : { z })), say = text => add({ op: 'comment', text });
  const ext = L0 => tail < L0[L0.length - 1][0] - EPS ? [...L0, [tail, L0[L0.length - 1][1]]] : L0; // carry on past the back so parting leaves no ridge

  /* outside: rough, reach behind shoulders, finish */
  const rn = o.nose, T1 = tool({ kind: 'turn', rn, trail: 8, len: 10 }, 'css', M.rough, `rough turning, 80 deg insert, nose R${num(rn)}`);
  say('Face the front'); const over = S[0].b0 > 0 && !o.bore ? S[0].b0 - 1 : -rn;
  rapid(rs, zs); for (let k = Math.max(1, Math.ceil(o.face / M.ap)), i = 1; i <= k; i++) { const z = o.face * (1 - i / k); rapid(undefined, z); feed(over, undefined, M.f * 0.7); rapid(undefined, z + o.clear); rapid(rs); }
  const hull = ext(reach(outer, 0)), allow = Math.max(o.allowX, o.allowZ), c1 = nosePath(hull, rn + o.allowX);
  say(`Rough the outside in cuts of ${num(M.ap)} mm`); rapid(rs, zs);
  const lowest = Math.min(...hull.map(p => p[1])) + o.allowX; let r = stockR, cuts = 0;
  while (r > lowest + 1e-3) {
    const next = Math.max(lowest, r - M.ap), iv = below(c1, next + rn + 1e-4)[0]; r = next; if (!iv) continue; const z1 = iv[1] - rn; if (z1 > -1e-3) continue; cuts++;
    rapid(next, zs); feed(undefined, z1, M.f); feed(next + 0.5, Math.min(zs, z1 + 0.5), M.f * 2); rapid(undefined, zs);
  }
  if (cuts || stockR - prof.R > o.allowX + 0.02) { // once along the shape to take the steps off
    const w = c1.map(p => [p[0] - rn, p[1] - rn]).filter(p => p[1] >= Math.max(-rn, outer[0][1] - 0.4) - 1e-6 && p[1] <= stockR + 1e-6); if (w.length > 1) { rapid(w[0][1], zs); for (const p of tidy(w, 0.01)) feed(p[1], p[0], M.f); feed(Math.max(rs, w[w.length - 1][1] + 1), undefined, M.f * 2); rapid(undefined, zs); }
  }
  const rf = o.noseF, fin = ext(reach(outer, o.down)), T2 = tool({ kind: 'turn', rn: rf, trail: o.down + 8, len: 9 }, 'css', M.finish, `finish turning, 35 deg insert, nose R${num(rf)}`);
  const c2 = nosePath(fin, rf + o.allowX), top = Math.max(...hull.map(p => p[1])) + o.allowX + 1; rapid(rs, zs);
  let dug = false; for (let q = top, low = Math.min(...fin.map(p => p[1])) + o.allowX; q > low + 1e-3;) { // valleys behind shoulders, going in along the slope
    q = Math.max(low, q - M.ap * 0.6); for (const iv of below(c2, q + rf + 1e-4)) { const a = iv[0] - rf, b = iv[1] - rf, h = at(hull, Math.min(0, a)) ?? 0; if (a > -1e-3 || a - b < 0.02) continue; let deepest = Infinity; for (let i = 0; i <= 8; i++) deepest = Math.min(deepest, q - ((at(hull, Math.max(tail, Math.min(0, a + (b - a) * i / 8))) ?? 0) + o.allowX)); if (deepest > -0.02 && h <= q) continue;
      if (!dug) { say('Clear behind the shoulders'); dug = true; } rapid(Math.max(rs, top)); rapid(undefined, a); rapid(Math.min(rs, Math.max(q + M.ap * 0.6, h + o.allowX) + 0.5)); feed(q, undefined, M.ff); feed(undefined, b, M.ff * 1.5); feed(q + 0.3, Math.min(a, b + 0.3), M.f); rapid(Math.max(rs, top)); }
  }
  say('Finish the outside'); const c3 = nosePath(fin, rf).map(p => [p[0] - rf, p[1] - rf]); while (c3.length > 2 && c3[0][1] < Math.max(-rf, outer[0][1] - 0.5) - 1e-6) c3.shift(); // start on the front face, just inside the corner
  rapid(Math.max(rs, pos[0])); rapid(undefined, zs); rapid(c3[0][1]); for (const p of tidy(c3, 0.001)) feed(p[1], p[0], M.ff); feed(rs, undefined, M.f * 2); rapid(undefined, zs);

  /* grooves the finishing tool could not reach */
  const deepIn = []; { const zz = [...new Set([...outer, ...fin].map(p => p[0]))].filter(z => z >= -L - EPS).sort((a, b) => b - a), g = []; for (let i = 0; i + 1 < zz.length; i++) for (let k = 0; k < 8; k++) { const z = zz[i] + (zz[i + 1] - zz[i]) * (k + 0.5) / 8; g.push([z, at(fin, z) - at(outer, z) > 0.02, zz[i] + (zz[i + 1] - zz[i]) * k / 8, zz[i] + (zz[i + 1] - zz[i]) * (k + 1) / 8]); } let c = null; for (const q of g) { if (q[1]) { if (!c) deepIn.push(c = [q[2], q[3]]); c[1] = q[3]; } else c = null; } }
  const grooves = deepIn.filter(g => g[0] - g[1] > 0.05); let made = 0;
  if (grooves.length) {
    const w = o.groove, wide = grooves.filter(g => { // the groove's own mouth, not just the part of it left over
      let a = g[0], b = g[1]; const lip = at(fin, (g[0] + g[1]) / 2); while (a < 0 && at(outer, Math.min(0, a + 0.05), Math.min) < lip - 0.01 && at(outer, Math.min(0, a + 0.05)) - at(outer, a, Math.min) < 0.2) a += 0.05; g[2] = a - b; return a - b >= w - 0.01; });
    for (const g of grooves) if (!wide.includes(g)) warnings.push(`The groove at Z${num(g[1])} is ${num(g[2])} mm wide, narrower than the ${num(w)} mm grooving tool: it is left uncut. Choose a narrower tool.`);
    if (wide.length) {
      tool({ kind: 'groove', w, len: 14 }, 'css', M.part * 1.2, `grooving, ${num(w)} mm wide`); rapid(rs, zs);
      const seat = z => { let v = 0; const hi = Math.min(0, z + w); v = Math.max(at(outer, z + 1e-5, Math.min) ?? 0, at(outer, Math.max(-L, hi - 1e-5), Math.min) ?? 0); for (const p of outer) if (p[0] > z + 1e-5 && p[0] < hi - 1e-5) v = Math.max(v, p[1]); return v; }; // the deepest the flat tip can sit with its corner at z
      for (const g of wide) {
        made++; const a = g[0] - w, b = g[1]; let from = Math.max(a, b); while (from + 0.05 + w <= 0 && seat(from + 0.05) < at(fin, Math.max(-L, Math.min(0, from + 0.05 + w / 2))) - 0.02 && at(fin, from + w) - at(outer, from + w) > 0.02) from += 0.05;
        const zz = new Set([from, b]); for (const p of outer) for (const z of [p[0], p[0] - w]) if (z < from - EPS && z > b + EPS) zz.add(z); const l = [...zz].sort((x, y) => y - x), pts = [];
        for (let i = 0; i + 1 < l.length; i++) { const k = Math.max(1, Math.min(60, Math.ceil((l[i] - l[i + 1]) / 0.2))); for (let j = 0; j <= k; j++) { const z = l[i] + (l[i + 1] - l[i]) * j / k, e = 2e-5; pts.push([z, seat(j === 0 ? z - e : j === k ? z + e : z)]); } } if (l.length === 1) pts.push([b, seat(b)]);
        const lip = Math.max(...[a, b, (g[0] + g[1]) / 2, g[0], g[1]].map(z => at(hull, Math.max(-L, Math.min(0, z))) ?? 0)) + 0.5; say(`Groove at Z${num(b)}`); rapid(Math.max(rs, lip)); const m = Math.max(1, Math.ceil((from - b) / (0.8 * w)));
        for (let i = 0; i <= (from - b < 1e-3 ? 0 : m); i++) { const z = from - (from - b) * i / m, d = Math.max(...pts.filter(p => Math.abs(p[0] - z) < 0.011).map(p => p[1]), seat(z)); rapid(undefined, z); rapid(lip); feed(d + (from - b < 1e-3 ? 0 : 0.05), undefined, M.fp); if (from - b < 1e-3) add({ op: 'dwell', s: 0.3 }); feed(lip, undefined, M.fp * 4); }
        if (from - b >= 1e-3) { rapid(undefined, from); for (const p of tidy(pts, 0.002)) feed(p[1], p[0], M.fp * 1.2); feed(lip, undefined, M.fp * 3); }
        rapid(rs);
      }
    }
  }

  /* the bore: drill, then bore out what the drill leaves */
  const bored = S[0].b0 > 0 && o.bore, inner = []; let drill = null;
  if (S.some(s => s.b0 > 0 || s.b1 > 0) && S[0].b0 === 0) warnings.push('The bore opens at the chuck end only, so it is not made here: turn the part round for a second operation.');
  if (S[0].b0 > 0 && !o.bore) notes.push('The bore is not made: the stock is taken as a tube, or bore it separately');
  if (bored) {
    for (const s of S) { if (!(s.b0 > 0)) break; inner.push(s); if (!(s.b1 > 0)) break; }
    const bl = line(inner, 'b0', 'b1'), zEnd = bl[bl.length - 1][0], through = zEnd <= -L + 1e-3 && bl[bl.length - 1][1] > 0.2, behind = inner.length < S.length && S.slice(inner.length).some(s => s.b0 > 0); if (behind) warnings.push('The bore starts again further in, behind solid metal; that part is not made.');
    // a bore line may only get smaller going in: what opens out behind a neck is out of reach
    const bn = [bl[0].slice()]; let lim = bl[0][1], hid = 0; for (let i = 1; i < bl.length; i++) { const a = bl[i - 1], b = bl[i]; if (b[1] <= lim + EPS) { if (a[1] > lim + EPS && a[0] - b[0] > EPS) bn.push([a[0] - (a[0] - b[0]) * (a[1] - lim) / (a[1] - b[1]), lim]); lim = b[1]; bn.push(b.slice()); } else { hid = Math.max(hid, b[1] - lim); if (a[0] - b[0] > EPS) bn.push([b[0], lim]); } }
    if (hid > 0.02) warnings.push(`The bore opens out by ${num(hid)} mm behind a neck. Inside grooves are not made: turn them with an inside grooving tool, or from the other end.`);
    const steps = deep(inner, 'b0', 'b1'), cone = !through && inner[inner.length - 1].b1 < 0.05 && inner[inner.length - 1].b0 > 0.3 ? inner[inner.length - 1] : null, small = Math.min(...bn.filter(p => !cone || p[0] >= cone.z0 - EPS).map(p => p[1])), plain = (through || cone) && steps.length && steps[steps.length - 1].b0 - small < 0.02 && 2 * small <= 13;
    let dd = plain ? 2 * small : Math.floor((2 * small - (small > 4 ? 1 : 0.6)) * 2) / 2; dd = Math.round(Math.min(dd, 32) * 100) / 100; if (dd < 1) return { error: `The bore is only Ø${num(2 * small)} mm, too small for this.`, warnings, notes };
    const tip = dd / 2 / Math.tan(59 * D2R), zd = through ? -L - (o.part ? Math.min(back, 1) : 1) - tip : cone && plain ? Math.max(cone.z1, cone.z0 - tip) : zEnd;
    drill = { d: dd, z: zd }; tool({ kind: 'drill', d: dd, tip, len: Math.max(60, -zd + 20) }, 'rpm', Math.min(o.rpmMax, Math.round(1000 * M.drill / Math.PI / dd)), `drill D${num(dd)}`); say(`Drill D${num(dd)} ${through ? 'through' : `to Z${num(zd)}`}. Spot the centre first`);
    rapid(undefined, zs); rapid(0); const pk = o.peck > 0 ? o.peck : Math.max(1, dd * (dd < 6 ? 0.8 : 1)); for (let z = 0; z > zd + EPS;) { const q = Math.max(zd, z - pk); if (z < 0) rapid(undefined, z + 0.5); feed(undefined, q, M.fd * Math.min(1, dd / 8)); rapid(undefined, zs); z = q; }
    if (through && zd < chuck) notes.push(`The drill comes out ${num(-L - zd)} mm past the part: keep the bar clear behind it`);
    const need = bn.some(p => p[1] > dd / 2 + 0.01) || (!through && !(cone && plain)); // a flat bottom or a wider step
    if (need && dd < 5) warnings.push(`A boring bar does not fit a Ø${num(dd)} mm hole, so the bore stays as drilled.`);
    else if (need) {
      const flatEnd = !through && !cone, bar = Math.floor(Math.min(dd * 0.7, flatEnd ? bn[bn.length - 1][1] - o.allowX - 0.3 : Infinity) * 10) / 10, rb = Math.min(0.4, dd / 20), stop = through ? [...bn, [-L - (o.part ? 0.8 : 0.5), bn[bn.length - 1][1]]] : bn[bn.length - 1][1] > 0.05 ? [...bn, [zEnd, -rb]] : bn, r0 = dd / 2, x0 = r0 - 0.3;
      tool({ kind: 'bore', rn: rb, bar, len: -zEnd + 10 }, 'css', M.rough * 0.7, `boring bar D${num(bar)}, nose R${num(rb)}`); if (-zEnd > 4 * bar) warnings.push(`The boring bar reaches ${num(-zEnd)} mm, over 4 times its Ø${num(bar)} mm: it will chatter. Use a carbide bar or lighter cuts.`);
      const flat = stop.filter(p => p[1] > -rb + EPS || p === stop[stop.length - 1]), g1 = nosePath(flat, rb + o.allowX, true), hi = Math.max(...flat.map(p => p[1])) - o.allowX; say('Bore'); rapid(undefined, zs); rapid(x0);
      for (let q = r0; q < hi - 1e-3;) { q = Math.min(hi, q + M.ap * 0.6, ...bn.map(p => p[1] - o.allowX).filter(v => v > q + 0.02)); const iv = below(g1, q - rb - 1e-4, true)[0]; if (!iv) continue; const z1 = iv[1] - rb; if (z1 > -0.01) continue; rapid(q); feed(undefined, z1, M.f * 0.6); feed(q - 0.3, Math.min(zs, z1 + 0.3), M.f); rapid(undefined, zs); }
      if (flatEnd) { // the drill's point left a cone in the bottom: face it away from the middle out
        say('Square the bottom'); const w = bn[bn.length - 1][1] - o.allowX; rapid(0); for (let z = zEnd + tip; z > zEnd + 0.05 + 1e-6;) { z = Math.max(zEnd + 0.05, z - 0.5); feed(0, z + 0.5, M.f * 2); feed(undefined, z, M.ff); feed(w - 0.05, undefined, M.ff); feed(undefined, z + 0.6, M.f); feed(0, undefined, M.f * 3); } rapid(undefined, zs);
      }
      const g2 = nosePath(flat, rb, true).map(p => [p[0] - rb, p[1] + rb]).filter(p => p[1] <= Math.max(flat[0][1], r0) + 0.5).map((p, i, a) => through || p[1] >= 0 ? p : i && a[i - 1][1] > 0 ? [a[i - 1][0] + (p[0] - a[i - 1][0]) * a[i - 1][1] / (a[i - 1][1] - p[1]), 0] : null).filter(Boolean); if (g2.length) { rapid(g2[0][1]); for (const p of tidy(g2, 0.001)) feed(p[1], p[0], M.ff); const e = g2[g2.length - 1]; feed(through ? e[1] - 0.3 : Math.max(0, e[1]), through ? undefined : e[0] + 0.3, M.f); rapid(undefined, zs); }
    }
  }

  /* thread */
  if (o.thread) {
    const list = threads(prof), t = typeof o.thread === 'object' ? o.thread : list.find(x => x.id === o.thread);
    if (!t) warnings.push('That thread is not on this part any more, so it is not cut.');
    else {
      const p = t.pitch, h = 0.6134 * p, r0 = t.d / 2, rd = Math.min(r0, at(outer, (t.z0 + t.z1) / 2)), shoulder = t.z1 > -L + EPS && (at(outer, t.z1) ?? 0) > r0 + 0.05, zf = shoulder ? t.z1 + Math.max(1.2 * p, 1) : t.z1 > -L + EPS ? t.z1 - Math.min(1, p / 2) : t.z1 + (o.part ? 0 : p), rpm = Math.min(o.rpmMax, Math.round(1000 * M.thread / Math.PI / t.d / 10) * 10, Math.floor(2500 / p)), k = Math.max(4, Math.ceil(h / 0.12)), lead = Math.max(3 * p, 5);
      const zt = t.z0 + Math.min(lead, t.z0 < -EPS ? 2 * p : lead); if (t.z0 < -EPS && (at(outer, Math.min(0, zt - 0.01)) ?? 0) > rd - h) warnings.push('The thread starts behind a bigger diameter with little run-in. Check the first turns.');
      if (shoulder) warnings.push(`The thread stops ${num(zf - t.z1)} mm short of the shoulder. Add a relief groove if a nut must go all the way.`);
      tool({ kind: 'thread', len: 8, pitch: p }, 'rpm', rpm, `threading, 60 deg, ${num(p)} mm pitch`); say(`Thread M${num(t.d)} x ${num(p)}, ${k} cuts and one free pass, minor D${num(2 * (r0 - h))}`); rapid(rs, zt);
      for (let i = 1; i <= k + 1; i++) { const d = h * Math.sqrt(Math.min(i, k) / k), z = zt - (h - d) * -1 * Math.tan(29 * D2R); rapid(undefined, z); rapid(r0 - d); add({ op: 'thread', z: zf, pitch: p }); rapid(rs); }
      rapid(undefined, zs); notes.push(`Thread M${num(t.d)} x ${num(p)} at a fixed ${rpm} rpm. Do not change the spindle override while it cuts`);
    }
  }

  /* part off */
  if (o.part) {
    const w = o.partW; tool({ kind: 'groove', w, len: Math.max(rEnd + 5, 14), part: true }, 'css', M.part, `parting off, ${num(w)} mm wide`); say('Part off. Catch the part'); const zp = -L - w, low = bored && inner[inner.length - 1].z1 <= -L + 1e-3 ? Math.max(-0.2, inner[inner.length - 1].b1 - 0.5) : -0.2;
    rapid(rs, zs); rapid(undefined, zp); feed(Math.max(low, Math.min(rEnd, 2)), undefined, M.fp); if (low < 2) feed(low, undefined, M.fp * 0.5); rapid(rs); rapid(undefined, zs);
  } else notes.push(`Not parted off: the part is left on the bar at Z${num(-L)}`);
  rapid(home.x); rapid(undefined, home.z);

  const out = L + back + 5; if (out > 6 * stockR) warnings.push(`The bar stands out ${num(out)} mm, more than 3 times its diameter: support it with a tailstock or a steady, which these paths do not allow for.`);
  notes.unshift(`Z0 is the finished front face, X is a diameter, units mm. Put Z0 ${num(o.face)} mm behind the sawn end`, `Bar D${num(2 * stockR)}, standing out at least ${num(out)} mm from the chuck. Nothing may be nearer the chuck than Z${num(chuck)}`);
  const job = { kind: 'lathe', title: opts.title || 'Planform part', opts: o, program: prog, prof, tools, notes, warnings, stockR, L, chuck, home, lines: { outer, fin }, drill, grooves: made, inner: line(inner, 'b0', 'b1') };
  job.stats = timing(job); job.check = simulate(job); const c = job.check;
  if (c.gouge > 0.03) warnings.push(`The path cuts ${num(c.gouge)} mm into the finished shape near Z${num(c.gougeAt)}. Do not use this program.`);
  if (c.crashes.length) warnings.push(`A fast move runs into metal near X${num(2 * c.crashes[0].x)} Z${num(c.crashes[0].z)}. Do not use this program.`);
  if (c.chuck) warnings.push(`A tool goes past Z${num(chuck)}, into the chuck's space. Do not use this program.`);
  if (c.left > 0.4) warnings.push(`Up to ${num(c.left)} mm of metal is left near Z${num(c.leftAt)}, where none of these tools reaches.`);
  return job;
}

/* =================== posts =================== */
const POSTS = { fanuc: { label: 'Fanuc / Haas lathe', ext: '.nc' }, linuxcnc: { label: 'LinuxCNC lathe', ext: '.ngc' } };
const DRY = ['RUN THIS DRY FIRST: NO BAR IN THE CHUCK, OR Z SHIFTED WELL CLEAR, ONE HAND ON FEED HOLD', 'A MACHINIST MUST CHECK THIS PROGRAM BEFORE IT CUTS METAL'];
function gcode(job, name = job.opts.post) {
  const lc = name === 'linuxcnc', out = lc ? ['%'] : ['%', 'O0001'], cmt = t => out.push(`(${String(t).replace(/[()]/g, '').replace(/×/g, 'x').replace(/Ø/g, 'D').replace(/[^\x20-\x7e]/g, '')})`), st = { g: '', x: null, z: null, f: null };
  cmt(`${job.title} - ${(POSTS[name] || POSTS.fanuc).label}, written by Planform`); DRY.forEach(cmt); job.notes.forEach(cmt); job.warnings.forEach(w => cmt('CHECK: ' + w)); for (const t of job.tools) cmt(`T${t.n}: ${t.label}`);
  out.push(lc ? 'G7 G18 G21 G40 G80 G90 G95' : 'G18 G21 G40 G80 G99');
  const X = v => 'X' + num(2 * v), move = (g, s) => { const w = []; if (s.x !== undefined && num(2 * s.x) !== st.x) { w.push(X(s.x)); st.x = num(2 * s.x); } if (s.z !== undefined && num(s.z) !== st.z) { w.push('Z' + num(s.z)); st.z = num(s.z); } if (!w.length) return; if (g === 'G1' && s.f !== undefined && num(s.f) !== st.f) { w.push('F' + num(s.f)); st.f = num(s.f); } out.push((g === st.g ? '' : g + ' ') + w.join(' ')); st.g = g; };
  for (const s of job.program) {
    if (s.op === 'comment') cmt(s.text); else if (s.op === 'rapid') move('G0', s); else if (s.op === 'feed') move('G1', s);
    else if (s.op === 'dwell') { out.push(lc ? `G4 P${num(s.s)}` : `G4 U${num(s.s)}`); }
    else if (s.op === 'thread') { out.push(lc ? `G33 Z${num(s.z)} K${num(s.pitch)}` : `G32 Z${num(s.z)} F${num(s.pitch)}`); st.z = num(s.z); st.g = 'T'; st.f = null; }
    else if (s.op === 'tool') {
      if (s.n > 1) out.push('M9'); cmt(`Tool ${s.n}: ${s.label}`); if (s.n > 1) out.push('M1'); out.push(lc ? `T${s.n} M6 G43` : `T${String(s.n).padStart(2, '0')}${String(s.n).padStart(2, '0')}`);
      if (s.mode === 'css') { if (!lc) out.push(`G50 S${job.opts.rpmMax}`); out.push(lc ? `G96 D${job.opts.rpmMax} S${num(s.v)} M3` : `G96 S${num(s.v)} M3`); } else out.push(`G97 S${num(s.v)} M3`); out.push('M8'); st.g = ''; st.f = null; if (s.n === 1) { st.x = st.z = null; move('G0', job.home); }
    }
  }
  out.push('M9', 'M5', 'M30', '%'); return out.join('\n') + '\n';
}
// the moves of a program, read from its text the way a control does (a radius in x)
function readGcode(text) {
  const moves = [], st = { x: null, z: null, g: 0, f: 0, tool: 0 }, errors = []; text.split(/\r?\n/).forEach((raw, i) => {
    const l = raw.replace(/\([^)]*\)/g, '').trim(); if (!l || l === '%' || l[0] === 'O') return; const w = {}, gs = []; for (const m of l.matchAll(/([A-Z])([-+]?\d*\.?\d+)/g)) if (m[1] === 'G') gs.push(+m[2]); else if (m[1] !== 'M') w[m[1]] = +m[2];
    if ('T' in w) st.tool = w.T > 99 ? Math.floor(w.T / 100) : w.T; if (gs.includes(4)) return; for (const g of gs) if ([0, 1, 32, 33].includes(g)) st.g = g; if ('F' in w && st.g === 1) st.f = w.F; if (!('X' in w) && !('Z' in w)) return;
    const to = [w.X !== undefined ? w.X / 2 : st.x, w.Z ?? st.z]; if (st.g === 1 && !(st.f > 0)) errors.push(`line ${i + 1}: a cut with no feed`); if (st.x !== null && to[0] !== null) moves.push({ from: [st.x, st.z], to, rapid: st.g === 0, thread: st.g > 1, f: st.f, tool: st.tool }); st.x = to[0]; st.z = to[1];
  });
  moves.errors = errors; return moves;
}
function movesOf(job) { const m = []; let p = [job.home.x, job.home.z], t = 0; for (const s of job.program) { if (s.op === 'tool') t = s.n; if (!['rapid', 'feed', 'thread'].includes(s.op)) continue; const q = [s.x ?? p[0], s.z ?? p[1]]; if (q[0] !== p[0] || q[1] !== p[1]) m.push({ from: p, to: q, rapid: s.op === 'rapid', thread: s.op === 'thread', f: s.f || s.pitch, tool: t }); p = q; } return m; }
function timing(job) {
  let sec = 0, cut = 0, fast = 0, mode = 'rpm', v = 1000; const max = job.opts.rpmMax, by = {}; let t = 0, p = [job.home.x, job.home.z];
  for (const s of job.program) { let d = 0; if (s.op === 'tool') { mode = s.mode; v = s.v; t = s.n; d = 5; } else if (s.op === 'dwell') d = s.s; else if (s.op !== 'comment') { const q = [s.x ?? p[0], s.z ?? p[1]], l = Math.hypot(q[0] - p[0], q[1] - p[1]), n = mode === 'rpm' ? v : Math.min(max, 1000 * v / (2 * Math.PI * Math.max(0.5, Math.abs(p[0] + q[0]) / 2))); if (s.op === 'rapid') { d = l / job.opts.rapid * 60; fast += l; } else { d = l / ((s.f || s.pitch) * n) * 60; cut += l; } p = q; } sec += d; if (t) by[t] = (by[t] || 0) + d; }
  return { seconds: sec, cutLength: cut, rapidLength: fast, tools: job.tools.length, byTool: by };
}

/* =================== cutting the bar =================== */
// The bar as an outside and an inside radius every `dz` along Z. Each move sweeps its tool's true outline through it:
// a fast move that meets metal is a crash; at the end the bar is compared with the part.
function simulate(job, moves = movesOf(job), dz = 0.05) {
  const o = job.opts, z0 = job.chuck - 1, n = Math.ceil((o.face - z0) / dz), zc = i => z0 + (i + 0.5) * dz, R = new Float64Array(n).fill(job.stockR), B = new Float64Array(n), crashes = []; let chuck = false, off = false;
  const S = job.prof.spans; if (S[0].b0 > 0 && !o.bore) for (let i = 0; i < n; i++) B[i] = Math.max(0, S[0].b0 - 1);
  const T = Object.fromEntries(job.tools.map(t => [t.n, t]));
  // lowest (highest, inside) radius of the tool over the bar at a distance x from its programmed point; null where it isn't
  const shape = t => { if (t.kind === 'turn') { const r = t.rn, b = t.trail * D2R, xt = r * Math.sin(b), yt = r - r * Math.cos(b); return { a: 0, b: t.len, f: x => { const q = x - r; return q <= xt ? r - Math.sqrt(Math.max(0, r * r - q * q)) : yt + (q - xt) * Math.tan(b); } }; } if (t.kind === 'groove') return { a: 0, b: t.w, f: () => 0 }; if (t.kind === 'thread') return { a: -t.pitch / 2, b: t.pitch / 2, f: x => Math.abs(x) / Math.tan(30 * D2R) }; if (t.kind === 'drill') return { a: 0, b: t.len, inside: true, f: x => Math.min(t.d / 2, x * Math.tan(59 * D2R)) }; return { a: 0, b: t.len, inside: true, bar: t.bar, f: x => { const r = t.rn, q = x - r; return q <= 0 ? -(r - Math.sqrt(Math.max(0, r * r - q * q))) : q < 2 ? -q * 0.1 : -0.2; } }; };
  const crash = (m, x, z) => { if (crashes.length < 20) crashes.push({ x, z, tool: m.tool, to: m.to }); };
  for (const m of moves) {
    const t = T[m.tool]; if (!t) continue; const h = t.shape || (t.shape = shape(t)), [x0, za] = m.from, [x1, zb] = m.to, len = Math.hypot(x1 - x0, zb - za), k = Math.max(1, Math.min(4000, Math.ceil(Math.abs(zb - za) / (dz / 2)), Math.ceil(len / (m.rapid ? 2 : 0.2))));
    if (Math.min(za, zb) < job.chuck - 1e-6 && !h.inside) chuck = true;
    if (Math.min(za, zb) > o.face + 1e-9) continue;
    for (let j = 0; j <= k; j++) {
      const x = x0 + (x1 - x0) * j / k, z = za + (zb - za) * j / k, i0 = Math.max(0, Math.ceil((z + h.a - z0) / dz - 0.5)), i1 = Math.min(n - 1, Math.floor((z + h.b - z0) / dz - 0.5));
      for (let i = i0; i <= i1; i++) {
        const d = zc(i) - z; if (h.inside) { const v = (t.kind === 'drill' ? 0 : x) + h.f(d); if (h.bar && d > t.rn && h.bar - x > B[i] + 0.05 && R[i] > 0 && B[i] < R[i]) crash(m, x, z); if (v > B[i] + 1e-9) { if (m.rapid && v > B[i] + 0.02 && B[i] < R[i]) crash(m, x, z); B[i] = v; } }
        else { const v = x + h.f(d); if (v < R[i] - 1e-9) { if (m.rapid && v < R[i] - 0.02 && B[i] < R[i]) crash(m, x, z); R[i] = Math.max(0, v); } }
      }
    }
  }
  // the finished bar against the part, and its volume
  let gouge = 0, gougeAt = 0, left = 0, leftAt = 0, volume = 0, leftVol = 0; const th = job.tools.find(t => t.kind === 'thread'), tz = th && moves.filter(m => m.thread), t0 = tz && tz.length ? Math.max(...tz.map(m => Math.max(m.from[1], m.to[1]))) + th.pitch : -Infinity, t1 = tz && tz.length ? Math.min(...tz.map(m => m.to[1])) - th.pitch : Infinity;
  for (let i = 0; i < n; i++) {
    const z = zc(i); if (z > 0 || z < -job.L) { if (z > 0 && R[i] > B[i] + 0.05) { left = Math.max(left, z); leftAt = z; } continue; } const s = S.find(q => z <= q.z0 + 1e-9 && z >= q.z1 - 1e-9); if (!s) continue; const f = (s.z0 - z) / (s.z0 - s.z1), a = s.o0 + (s.o1 - s.o0) * f, b = s.b0 + (s.b1 - s.b0) * f;
    const threaded = z < t0 && z > t1, gO = a - R[i], gI = o.bore || !(S[0].b0 > 0) ? B[i] - b : 0, g = Math.max(threaded ? 0 : gO, gI); if (g > gouge) { gouge = g; gougeAt = z; } const l = Math.max(-gO, o.bore ? b - B[i] : 0); if (l > left) { left = l; leftAt = z; } volume += Math.PI * dz * Math.max(0, R[i] * R[i] - B[i] * B[i]); leftVol += Math.PI * dz * (Math.max(0, R[i] * R[i] - a * a) + (o.bore ? Math.max(0, b * b - B[i] * B[i]) : 0));
  }
  return { gouge, gougeAt, left, leftAt, leftVolume: leftVol, volume, crashes, chuck, dz, R, B, z0 };
}
return { DATA, DEF, POSTS, BARS, axisOf, profile, threads, turn, gcode, readGcode, simulate, movesOf, reach, line, at };
});
