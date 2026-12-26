// Planform Tooling: the working parts of an injection mould, on top of planform-mould.js's draft and parting line.
//   undercuts(P, pull)          faces neither half of the mould can let go of, grouped, each with a slider or a lifter,
//                               its direction and its travel (or the reason why nothing straight releases it)
//   build(P, pull, opts)        core and cavity that follow the parting line (shut-offs over holes, the core rising
//                               inside a lid), then sliders with an angled pin, lifters, and ejector pins with holes.
//                               core + cavity + sliders + lifters + the pins' holes = block - part
//   base(tool, opts)            a two-plate mould base round it: plates, guide pins, bushes, return pins, screws, BOM
//   pockets(P, pull)            the narrow pockets the part's ribs and bosses leave in the steel, and how deep they are
//   electrode(P, pocket, opts)  a spark-erosion electrode for one of them, smaller by the spark gap, with a holder
// P is a world-space triangle soup (9 numbers per triangle, mm, outward). Everything is worked out in the frame
// (u, v, d) of the pull direction d and turned back at the end. Sizes are general workshop sizes, not a maker's
// catalogue. No runners, gates or cooling. Needs planform-mould.js, planform-make.js and planform-body.js.
(function (root, factory) {
  const m = factory(n => typeof module === 'object' && module.exports ? require('./planform-' + n.toLowerCase() + '.js') : root['Planform' + n]);
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformTooling = m;
})(typeof self !== 'undefined' ? self : this, function (need) {
'use strict';
const MD = () => need('Mould'), MK = () => need('Make'), K = () => need('Body').csg;
const D2R = Math.PI / 180, r2 = v => Math.round(v * 100) / 100;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };
const Z = [0, 0, 1], key = p => `${Math.round(p[0] * 1e4)},${Math.round(p[1] * 1e4)},${Math.round(p[2] * 1e4)}`;

/* =================== frames, triangles and simple solids =================== */
const toLocal = (P, F) => { const Q = new Float64Array(P.length); for (let i = 0; i < P.length; i += 3) { const p = [P[i], P[i + 1], P[i + 2]]; Q[i] = dot(p, F.u); Q[i + 1] = dot(p, F.v); Q[i + 2] = dot(p, F.d); } return Q; };
const toWorld = (P, F) => { const Q = new Float64Array(P.length); for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) Q[i + k] = P[i] * F.u[k] + P[i + 1] * F.v[k] + P[i + 2] * F.d[k]; return Q; };
const dirWorld = (s, F) => [0, 1, 2].map(k => s[0] * F.u[k] + s[1] * F.v[k] + s[2] * F.d[k]);
const trisOf = P => { const T = []; for (let i = 0; i < P.length; i += 9) T.push([[P[i], P[i + 1], P[i + 2]], [P[i + 3], P[i + 4], P[i + 5]], [P[i + 6], P[i + 7], P[i + 8]]]); return T; };
const flatten = T => { const o = new Float64Array(T.length * 9); let k = 0; for (const t of T) for (const p of t) { o[k++] = p[0]; o[k++] = p[1]; o[k++] = p[2]; } return o; };
const polysOf = T => T.map(t => K().mkPoly(t.map(p => p.slice()))).filter(Boolean);
// polygons for the booleans. A needle of a triangle says little about its own plane, so it takes the plane of a
// broader triangle it lies in; flat faces share one plane.
function solidOf(T) {
  const L = T.map(t => { const q = K().mkPoly(t.map(p => p.slice())); if (!q) return null; let e = 0; for (let k = 0; k < 3; k++) e = Math.max(e, Math.hypot(...sub(t[k], t[(k + 1) % 3]))); return { q, thick: Math.hypot(...cross(sub(t[1], t[0]), sub(t[2], t[0]))) / e }; }).filter(Boolean).sort((a, b) => b.thick - a.thick);
  const planes = [], cell = new Map(), k3 = n => n.map(v => Math.round(v * 200)).join();
  for (const { q, thick } of L) {
    const fits = p => dot(p.n, q.pl.n) > 0.5 && q.vs.every(v => Math.abs(dot(p.n, v) - p.w) < 5e-5); let best = (cell.get(k3(q.pl.n)) || []).find(fits);
    if (!best && thick < 0.1) for (const p of planes) if (fits(p) && (!best || dot(p.n, q.pl.n) > dot(best.n, q.pl.n))) best = p;
    if (best) q.pl = best; else { planes.push(q.pl); const c = k3(q.pl.n); (cell.get(c) || cell.set(c, []).get(c)).push(q.pl); }
  }
  return L.map(l => l.q);
}
// split triangles where another triangle's corner lies on their edge (booleans leave such corners), so that
// every edge is shared by exactly two triangles
function conform(P) {
  const W = new Map(), at = p => { const k = key(p); if (!W.has(k)) W.set(k, p); return W.get(k); };
  let T = trisOf(P).map(t => t.map(at)).filter(t => t[0] !== t[1] && t[1] !== t[2] && t[2] !== t[0]);
  for (let round = 0; round < 3; round++) {
    const E = new Map(), id = new Map(), n = p => { if (!id.has(p)) id.set(p, id.size); return id.get(p); };
    for (const t of T) for (let k = 0; k < 3; k++) { const a = n(t[k]), b = n(t[(k + 1) % 3]), e = a < b ? a + ',' + b : b + ',' + a; E.set(e, (E.get(e) || 0) + (a < b ? 1 : -1)); }
    const loose = new Set(); for (const [e, c] of E) if (c) loose.add(e);
    if (!loose.size) break;
    const pts = [...new Set([...loose].flatMap(e => e.split(',').map(Number)))], V = [...id.keys()], order = pts.map(i => V[i]).sort((a, b) => a[0] - b[0]);
    let cuts = 0; const next = [];
    for (const t of T) {
      let out = [t];
      for (let k = 0; k < 3; k++) {
        const a = t[k], b = t[(k + 1) % 3], ia = id.get(a), ib = id.get(b); if (!loose.has(ia < ib ? ia + ',' + ib : ib + ',' + ia)) continue;
        const ab = sub(b, a), L2 = dot(ab, ab), x0 = Math.min(a[0], b[0]) - 1e-3, x1 = Math.max(a[0], b[0]) + 1e-3, on = [];
        let lo = 0, hi = order.length; while (lo < hi) { const m = (lo + hi) >> 1; if (order[m][0] < x0) lo = m + 1; else hi = m; }
        for (let i = lo; i < order.length && order[i][0] <= x1; i++) {
          const p = order[i]; if (p === a || p === b) continue; const ap = sub(p, a), s = dot(ap, ab) / L2; if (s <= 0 || s >= 1) continue;
          if (Math.hypot(ap[0] - s * ab[0], ap[1] - s * ab[1], ap[2] - s * ab[2]) < 3e-4) on.push([s, p]);
        }
        for (const [, p] of on.sort((x, y) => y[0] - x[0])) { // cut the triangle that still holds the edge a-p-b
          const j = out.findIndex(q => q.some((v, i) => v === a && (q[(i + 1) % 3] === b || on.some(o => o[1] === q[(i + 1) % 3])))); if (j < 0) continue;
          const q = out[j], i = q.indexOf(a), e = q[(i + 1) % 3], c = q[(i + 2) % 3]; if (e === p) continue; out.splice(j, 1, [a, p, c], [p, e, c]); cuts++;
        }
      }
      next.push(...out);
    }
    T = next; if (!cuts) break;
  }
  return T;
}
// directed edges with no partner, joined into loops
function boundary(T) {
  const E = new Map(); let bad = 0;
  for (const t of T) for (let k = 0; k < 3; k++) { const a = t[k], b = t[(k + 1) % 3], ka = key(a), kb = key(b); if (ka === kb) continue; const r = kb + '|' + ka, l = E.get(r); if (l && l.length) { l.pop(); if (!l.length) E.delete(r); } else { const e = ka + '|' + kb; (E.get(e) || E.set(e, []).get(e)).push([a, b]); } }
  const from = new Map(), loops = []; for (const l of E.values()) for (const e of l) { const k = key(e[0]); (from.get(k) || from.set(k, []).get(k)).push(e); }
  for (const list of from.values()) while (list.length) {
    let e = list.pop(); const start = key(e[0]), L = [e[0]];
    for (let g = 0; g < 1e6; g++) { const k = key(e[1]); if (k === start) { loops.push(L); break; } const n = from.get(k); if (!n || !n.length) { bad++; break; } L.push(e[1]); e = n.pop(); }
  }
  loops.bad = bad; return loops;
}
const area2 = L => { let s = 0; L.forEach((p, i) => { const q = L[(i + 1) % L.length]; s += p[0] * q[1] - q[0] * p[1]; }); return s / 2; };
function hull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]), c = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), half = l => { const h = []; for (const q of l) { while (h.length > 1 && c(h[h.length - 2], h[h.length - 1], q) <= 1e-9) h.pop(); h.push(q); } h.pop(); return h; };
  let h = half(p).concat(half(p.slice().reverse())); // corners within 1 µm of the line between their neighbours only make slivers
  for (let i = 0; i < h.length && h.length > 3;) { const a = h[(i - 1 + h.length) % h.length], b = h[(i + 1) % h.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (Math.hypot(h[i][0] - a[0], h[i][1] - a[1]) < 1e-3 || Math.abs(c(a, b, h[i])) < 1e-3 * l) h = h.filter((_, j) => j !== i); else i++; }
  return h;
}
const inLoop = (L, x, y) => { let w = false; for (let i = 0, j = L.length - 1; i < L.length; j = i++) { const a = L[i], b = L[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) w = !w; } return w; };
const inLoops = (Ls, x, y) => Ls.reduce((w, L) => w !== inLoop(L, x, y), false);
const distLoops = (Ls, x, y) => { let d = Infinity; for (const L of Ls) for (let i = 0; i < L.length; i++) { const a = L[i], b = L[(i + 1) % L.length], ux = b[0] - a[0], uy = b[1] - a[1], l = ux * ux + uy * uy, t = l ? Math.max(0, Math.min(1, ((x - a[0]) * ux + (y - a[1]) * uy) / l)) : 0; d = Math.min(d, Math.hypot(x - a[0] - t * ux, y - a[1] - t * uy)); } return d; };
// a prism: loops in (a, b), pushed from c0 to c1; at(a, b, c) places it, with a × b = c
function prism(loops, c0, c1, at = (a, b, c) => [a, b, c]) {
  const T = [];
  for (const t of MD().triangulate(loops)) { T.push(t.map(p => at(p[0], p[1], c1)), [t[2], t[1], t[0]].map(p => at(p[0], p[1], c0))); }
  const big = loops.reduce((m, L) => Math.max(m, Math.abs(area2(L))), 0);
  for (const L0 of loops) { const outer = Math.abs(area2(L0)) === big, L = (area2(L0) > 0) === outer ? L0 : L0.slice().reverse(); L.forEach((p, i) => { const q = L[(i + 1) % L.length], A = at(p[0], p[1], c0), B = at(q[0], q[1], c0), C = at(q[0], q[1], c1), D = at(p[0], p[1], c1); T.push([A, B, C], [A, C, D]); }); }
  return polysOf(T);
}
const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const box = (x0, y0, z0, x1, y1, z1) => prism([rect(x0, y0, x1, y1)], z0, z1);
// a round bar between two points; out: its flats touch the circle (holes), else its corners lie on it (pins)
const ring = (r, out, n = 24) => Array.from({ length: n }, (_, i) => { const a = 2 * Math.PI * (i + 0.5) / n, R = out ? r / Math.cos(Math.PI / n) : r; return [R * Math.cos(a), R * Math.sin(a)]; });
const cyl = (x, y, r, z0, z1, out) => prism([ring(r, out).map(p => [p[0] + x, p[1] + y])], z0, z1);
function bar(p, q, r, out) {
  const w = unit(sub(q, p)), a = unit(cross(Math.abs(w[2]) < 0.9 ? Z : [1, 0, 0], w)), b = cross(w, a), L = Math.hypot(...sub(q, p));
  return prism([ring(r, out)], 0, L, (x, y, c) => [0, 1, 2].map(k => p[k] + a[k] * x + b[k] * y + w[k] * c));
}

/* =================== which half releases which face =================== */
const FLAT = 1e-3; // sine of the smallest slope that counts as leaning
function sides(T) {
  const G = MK().buildGrid(flatten(T)), N = [], A = [], cls = new Int8Array(T.length);
  T.forEach((t, i) => { const c = cross(sub(t[1], t[0]), sub(t[2], t[0])), l = Math.hypot(...c); A[i] = l / 2; N[i] = l > 0 ? c.map(v => v / l) : [0, 0, 0]; });
  // how much of a face sees out along s (0..1), and the least room in front of it
  const spots = t => { const c = [0, 1, 2].map(k => (t[0][k] + t[1][k] + t[2][k]) / 3); return [c, ...t.map(p => p.map((v, k) => (v + 2 * c[k]) / 3))]; };
  const look = (i, s) => { let free = 0, room = Infinity; if (dot(N[i], s) < -FLAT) return { free, room: 0 }; for (const c of spots(T[i])) { const d = MK().raycast(G, c.map((v, k) => v + N[i][k] * 1e-3), s, i); if (d === Infinity) free += 0.25; else room = Math.min(room, d); } return { free, room }; };
  for (let i = 0; i < T.length; i++) cls[i] = look(i, Z).free >= 0.75 ? 1 : look(i, [0, 0, -1]).free >= 0.75 ? -1 : 0;
  // neighbours over shared edges
  const E = new Map(), near = T.map(() => []);
  T.forEach((t, i) => { for (let k = 0; k < 3; k++) { const a = key(t[k]), b = key(t[(k + 1) % 3]), e = a < b ? a + '|' + b : b + '|' + a; (E.get(e) || E.set(e, []).get(e)).push(i); } });
  for (const l of E.values()) for (const i of l) for (const j of l) if (i !== j) near[i].push(j);
  // an upright wall goes to the cavity as a whole when part of it can: a boss above some of it would step the parting line
  const wall = i => Math.abs(N[i][2]) < FLAT && A[i] > 0, list = []; for (let i = 0; i < T.length; i++) if (cls[i] === 1 && wall(i)) list.push(i);
  for (let k = 0; k < list.length; k++) for (const j of near[list[k]]) if (cls[j] === -1 && wall(j) && dot(N[j], N[list[k]]) > 0.9) { cls[j] = 1; list.push(j); }
  return { T, N, A, cls, near, look };
}
function pieces(S, want) {
  const seen = new Uint8Array(S.T.length), out = [];
  for (let i = 0; i < S.T.length; i++) if (!seen[i] && S.cls[i] === want) { const list = [i]; seen[i] = 1; for (let k = 0; k < list.length; k++) for (const j of S.near[list[k]]) if (!seen[j] && S.cls[j] === want) { seen[j] = 1; list.push(j); } out.push(list); }
  return out;
}
const spanOf = (S, list, s) => { let lo = Infinity, hi = -Infinity; for (const i of list) for (const p of S.T[i]) { const v = dot(p, s); lo = Math.min(lo, v); hi = Math.max(hi, v); } return [lo, hi]; };
const CLEAR = 3; // mm a slider or lifter moves beyond the undercut
// the piece of a triangle inside a lane: t from a to b, z from c to d
function clipBox(tri, t, a, b, c, d) {
  let L = tri; for (const [f, sg, v] of [[p => dot(p, t), 1, a], [p => dot(p, t), -1, b], [p => p[2], 1, c], [p => p[2], -1, d]]) { const o = []; L.forEach((p, i) => { const q = L[(i + 1) % L.length], x = sg * (f(p) - v), y = sg * (f(q) - v); if (x >= 0) o.push(p); if ((x > 0 && y < 0) || (x < 0 && y > 0)) { const k = x / (x - y); o.push(p.map((w, j) => w + (q[j] - w) * k)); } }); L = o; }
  return L;
}
function release(S, list) {
  const total = list.reduce((a, i) => a + S.A[i], 0), dirs = new Map(), add = s => { const l = Math.hypot(s[0], s[1]); if (l < 1e-6) return; const q = [s[0] / l, s[1] / l, 0]; for (const k of [q, [-q[0], -q[1], 0]]) dirs.set(k.map(v => Math.round(v * 500)).join(), k); };
  for (let k = 0; k < 8; k++) add([Math.cos(k * Math.PI / 8), Math.sin(k * Math.PI / 8), 0]);
  const big = list.slice().sort((a, b) => S.A[b] - S.A[a]).slice(0, 24);
  for (const i of big) { if (Math.abs(S.N[i][2]) < 0.1) add(S.N[i]); const c = cross(S.N[big[0]], S.N[i]); if (Math.hypot(...c) > 0.2 && Math.abs(c[2]) < 0.02) add(c); }
  const all = S.T.map((_, i) => i); let left = list; const acts = [], score = (l, s, ok) => { const hit = l.filter(i => ok(S.look(i, s), i)); return { hit, area: hit.reduce((a, i) => a + S.A[i], 0) }; };
  const best = (l, test) => { let b = null; for (const s of dirs.values()) { const r = score(l, s, test(s)); const way = r.area > 0 ? spanOf(S, all, s)[1] - spanOf(S, r.hit, s)[1] : Infinity; if (!b || r.area > b.area + 1e-3 * total || (r.area > b.area - 1e-3 * total && way < b.way - 1e-6)) b = { s, hit: r.hit, area: r.area, way }; } return b; };
  while (left.length && acts.length < 4) { // straight out of the side of the mould
    const b = best(left, () => q => q.free >= 0.75); if (b.area < 0.15 * total) break;
    const [lo, hi] = spanOf(S, b.hit, b.s); acts.push({ kind: 'slider', dir: b.s, faces: b.hit, depth: hi - lo, travel: hi - lo + CLEAR });
    const got = new Set(b.hit); left = left.filter(i => !got.has(i));
    if (left.reduce((a, i) => a + S.A[i], 0) < 0.03 * total) { acts[acts.length - 1].faces.push(...left); left = []; }
  }
  if (left.length) { // inwards, only as far as the room inside allows
    const b = best(left, s => { const [lo, hi] = spanOf(S, left, s), w = hi - lo + CLEAR; return (q, i) => q.free + (q.room > w ? 1 : 0) >= 0.75 && dot(S.N[i], s) > -FLAT; });
    if (b && b.area > 0.9 * left.reduce((a, i) => a + S.A[i], 0)) { const [lo, hi] = spanOf(S, left, b.s); acts.push({ kind: 'lifter', dir: b.s, faces: left, depth: hi - lo, travel: hi - lo + CLEAR }); left = []; }
  }
  return { acts, stuck: left, area: total };
}
const boundsOf = pts => { const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (const p of pts) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); } return { lo, hi }; };
function findUndercuts(S) {
  return pieces(S, 0).filter(l => l.reduce((a, i) => a + S.A[i], 0) > 0.05).map((faces, n) => {
    const R = release(S, faces), b = boundsOf(faces.flatMap(i => S.T[i]));
    return Object.assign(R, { id: n + 1, faces, lo: b.lo, hi: b.hi, note: R.stuck.length ? 'No straight slider or lifter frees all of it: change the shape, or use a loose insert or a collapsing core.' : R.acts.length > 1 ? `${R.acts.length} side actions meet here: they leave a line on the part.` : '' });
  });
}
function undercuts(P, pull = [0, 0, 1]) {
  const F = MD().frame(pull), S = sides(conform(toLocal(P, F))), U = findUndercuts(S), pick = l => toWorld(flatten(l.map(i => S.T[i])), F);
  return U.map(u => ({ id: u.id, area: u.area, note: u.note, tris: pick(u.faces), stuck: u.stuck.length ? pick(u.stuck) : null, at: dirWorld(u.lo.map((v, k) => (v + u.hi[k]) / 2), F), actions: u.acts.map(a => ({ kind: a.kind, dir: dirWorld(a.dir, F), depth: a.depth, travel: a.travel })) }));
}

/* =================== core, cavity and what moves =================== */
const DEF = { shrink: 0, margin: 30, gap: 3, pinAngle: 18, ejectD: 5, ejectN: 0, eject: true, sides: true, land: 15 };
const PINS = [8, 10, 12, 16, 20, 25], sizeUp = (list, v) => list.find(x => x >= v - 1e-9) || list[list.length - 1];
function build(P, pull = [0, 0, 1], opts = {}) {
  const o = Object.assign({}, DEF, opts), F = MD().frame(pull), C = K(), warnings = [], notes = [];
  let L = toLocal(P, F);
  if (o.shrink) { const b = boundsOf(trisOf(L).flat()), c = b.lo.map((v, k) => (v + b.hi[k]) / 2); for (let i = 0; i < L.length; i++) L[i] = c[i % 3] + (L[i] - c[i % 3]) * (1 + o.shrink); }
  const S = sides(conform(L)), T = S.T, B = boundsOf(T.flat()), partVol = MD().volume(flatten(T)), under = findUndercuts(S);
  // an undercut's faces go with the half round its mouth; its slider or lifter is cut out of that half later
  for (const u of under) { const lifter = u.acts.some(a => a.kind === 'lifter'), set = new Set(u.faces), cav = u.faces.some(i => S.near[i].some(j => !set.has(j) && S.cls[j] === 1)); u.half = cav && !lifter ? 1 : -1; }
  for (const u of under) for (const i of u.faces) S.cls[i] = u.half;
  for (let i = 0; i < T.length; i++) if (!S.cls[i]) S.cls[i] = S.near[i].length ? S.cls[S.near[i][0]] || 1 : 1;
  const proj = l => l.reduce((a, i) => a + S.A[i] * Math.abs(S.N[i][2]), 0), up = pieces(S, 1).sort((a, b) => proj(b) - proj(a)), dn = pieces(S, -1).sort((a, b) => proj(b) - proj(a));
  if (!up.length || !dn.length) throw new Error('The part has no faces on one side of the mould.');
  // slivers that see neither way well join the half round them
  for (const [list, to] of [[up, -1], [dn, 1]]) for (let k = list.length - 1; k > 0; k--) if (proj(list[k]) < 0.05) { for (const i of list[k]) S.cls[i] = to; list.splice(k, 1); }
  // a patch of core faces cut off from the rest and away from the parting line (under a boss on an outside wall) starts
  // in the cavity's half, and the core's post up to it is cut out below; the same the other way round
  const main = boundary(up[0].map(i => T[i])).sort((a, b) => Math.abs(area2(b)) - Math.abs(area2(a)))[0], h0 = main ? main.reduce((a, p) => a + p[2], 0) / main.length : B.lo[2], posts = [];
  for (const [list, core1] of [[dn, true], [up, false]]) for (const l of list.slice(1)) { if (l.every(i => T[i].every(p => Math.abs(p[2] - h0) < 1e-3))) continue; posts.push([l, core1]); for (const i of l) S.cls[i] = core1 ? 1 : -1; }
  // the parting line: the outer loop goes out to the block, every other one is shut off across
  const cavFaces = T.filter((_, i) => S.cls[i] === 1).map(t => [t[0], t[2], t[1]]), coreFaces = T.filter((_, i) => S.cls[i] === -1).map(t => [t[0], t[2], t[1]]);
  const loops = boundary(cavFaces); if (!loops.length || loops.bad) throw new Error('The parting line does not close round the part. Check the part is one solid.');
  loops.sort((a, b) => Math.abs(area2(b)) - Math.abs(area2(a)));
  const outer = loops[0], zs = outer.map(p => p[2]), spread = Math.max(...zs) - Math.min(...zs), h = spread < 1e-3 ? zs[0] : zs.reduce((a, b) => a + b, 0) / zs.length, m = o.margin;
  if (spread > 1e-3) warnings.push(`The parting line is not flat: it spans ${r2(spread)} mm along the pull, so the two halves meet on a stepped or sloping face.`);
  const X = { x0: B.lo[0] - m, y0: B.lo[1] - m, x1: B.hi[0] + m, y1: B.hi[1] + m, z0: Math.min(B.lo[2], h) - m, z1: Math.max(B.hi[2], h) + m };
  const land = [], R = rect(X.x0, X.y0, X.x1, X.y1).map(p => [p[0], p[1], h]);
  for (const t of MD().triangulate([R, outer])) land.push(t);
  const shut = [], sets = []; // loops at one level are shut off together, so an island inside an opening stays open
  for (const Lp of loops.slice(1)) { const q = Lp.slice().reverse(), flat = q.every(p => Math.abs(p[2] - q[0][2]) < 1e-4), e = flat && sets.find(x => x.flat && Math.abs(x.z - q[0][2]) < 1e-4); if (e) e.list.push(q); else sets.push({ flat, z: q[0][2], list: [q] }); }
  for (const { list } of sets) {
    const q0 = list[0]; let n = [0, 0, 0]; q0.forEach((p, i) => { const e = q0[(i + 1) % q0.length]; n[0] += (p[1] - e[1]) * (p[2] + e[2]); n[1] += (p[2] - e[2]) * (p[0] + e[0]); n[2] += (p[0] - e[0]) * (p[1] + e[1]); });
    n = unit(n); const a = unit(cross(Math.abs(n[2]) < 0.9 ? Z : [1, 0, 0], n)), b = cross(n, a);
    for (const t of MD().triangulate(list.map(q => q.map(p => [dot(p, a), dot(p, b), p])))) shut.push(t.map(p => p[2]));
  }
  const walls = (lo, hi) => { const w = []; R.forEach((p, i) => { const q = R[(i + 1) % 4], A = [p[0], p[1], lo], Bb = [q[0], q[1], lo], Cc = [q[0], q[1], hi], D = [p[0], p[1], hi]; w.push([A, Bb, Cc], [A, Cc, D]); }); return w; };
  const cap = (z, upw) => { const q = R.map(p => [p[0], p[1], z]); return upw ? [[q[0], q[1], q[2]], [q[0], q[2], q[3]]] : [[q[0], q[2], q[1]], [q[0], q[3], q[2]]]; }, flip = l => l.map(t => [t[0], t[2], t[1]]);
  const cavT = [...cavFaces, ...flip(land), ...shut, ...walls(h, X.z1), ...cap(X.z1, true)], coreT = [...coreFaces, ...land, ...flip(shut), ...walls(X.z0, h), ...cap(X.z0, false)];
  const blockVol = (X.x1 - X.x0) * (X.y1 - X.y0) * (X.z1 - X.z0);
  if (boundary(cavT).length || boundary(coreT).length || Math.abs(MD().volume(flatten(cavT)) + MD().volume(flatten(coreT)) - (blockVol - partVol)) > 1e-5 * blockVol) throw new Error('Core and cavity do not close up along this parting line. Try another pull direction, or repair the part.');
  let cavity = solidOf(cavT), core = solidOf(coreT);
  const part = solidOf(T), block = box(X.x0, X.y0, X.z0, X.x1, X.y1, X.z1);
  for (const [l, core1] of posts) {
    const Ls = boundary(l.map(i => T[i])).map(q => q.map(p => [p[0], p[1]])).filter(q => Math.abs(area2(q)) > 0.01); if (!Ls.length) continue;
    const zz = boundsOf(l.flatMap(i => T[i])), post = core1 ? prism(Ls, h, zz.hi[2]) : prism(Ls, zz.lo[2], h);
    if (core1 ? zz.hi[2] <= h : zz.lo[2] >= h) continue;
    if (core1) { core = C.union(core, C.intersect(cavity, post)); cavity = C.subtract(cavity, post); } else { cavity = C.union(cavity, C.intersect(core, post)); core = C.subtract(core, post); }
    notes.push(`The ${core1 ? 'core stands up' : 'cavity reaches down'} beside the part to shape a face ${zz.hi[2] - zz.lo[2] < 0.01 ? r2(zz.hi[2] - h) : `${r2(zz.lo[2] - h)} to ${r2(zz.hi[2] - h)}`} mm from the parting line. Give that shut-off 3° or more.`);
  }

  /* ----- sliders and lifters ----- */
  const sliders = [], lifters = [], depth = B.hi[2] - B.lo[2]; let stroke = Math.ceil((depth + 10) / 5) * 5;
  for (const u of under) for (const a of u.acts) if (a.kind === 'lifter') stroke = Math.max(stroke, Math.ceil(a.travel / Math.tan(10 * D2R) / 5) * 5);
  if (!o.sides) { if (under.length) warnings.push(`${under.length} undercut${under.length > 1 ? 's' : ''} would lock the part in: build the working mould to add sliders and lifters.`); for (const u of under) u.acts = []; }
  for (const u of under) for (const a of u.acts) {
    const s = a.dir, t = cross(Z, s), pts = a.faces.flatMap(i => T[i]), [s0, s1] = spanOf(S, a.faces, s), [t0, t1] = spanOf(S, a.faces, t), [z0, z1] = spanOf(S, a.faces, Z); let mid = (s0 + s1) / 2;
    const place = (tt, z, ss) => [s[0] * ss + t[0] * tt, s[1] * ss + t[1] * tt, z], tooth = hull(pts.map(p => [dot(p, t), p[2]])), g = o.gap;
    const row = { undercut: u.id, dir: dirWorld(s, F), depth: a.depth, travel: a.travel, warnings: [] };
    if (a.kind === 'slider') {
      const far = [[X.x0, X.y0], [X.x1, X.y0], [X.x1, X.y1], [X.x0, X.y1]].reduce((v, p) => Math.max(v, p[0] * s[0] + p[1] * s[1]), -Infinity) + 1;
      const zl = Math.min(z0 - g, h), zh = Math.max(z1 + g, h);   // down to the parting face, so it slides on one half
      // the part's faces in the slider's lane; the wide part of the slider starts outside any that look back at it
      const lane = T.map((_, i) => i).filter(i => { const q = T[i].map(p => dot(p, t)), v = T[i].map(p => p[2]); return Math.max(...q) > t0 - g + 1e-4 && Math.min(...q) < t1 + g - 1e-4 && Math.max(...v) > zl + 1e-4 && Math.min(...v) < zh - 1e-4; }), backs = lane.filter(i => dot(S.N[i], s) < -0.02).map(i => { const ps = clipBox(T[i], t, t0 - g, t1 + g, zl, zh).map(p => dot(p, s)); return Math.max(-Infinity, ...ps); });
      for (const v of backs) if (v > mid && v < s1 - 0.05) mid = v;
      let body = C.union(prism([tooth], s0, mid + 0.01, place), prism([rect(t0 - g, Math.max(zl, X.z0), t1 + g, Math.min(zh, X.z1))], mid, far, place));
      body = C.intersect(body, block); let steel = C.subtract(body, part);
      const ang = o.pinAngle, ta = Math.tan(ang * D2R), edge = Math.min(...[[X.x0, s[0]], [X.x1, s[0]], [X.y0, s[1]], [X.y1, s[1]]].map(([w, k], i) => { const c = place((t0 + t1) / 2, 0, 0)[i >> 1]; return Math.abs(k) > 1e-9 && (w - c) / k > 0 ? (w - c) / k : Infinity; }));
      const out = Math.min(edge, Math.max(s1, lane.length ? spanOf(S, lane, s)[1] : s1)), room = edge - out, tall = zh - zl, top = h < z1 ? zh : zl, sg = h < z1 ? 1 : -1;
      const need = d => (d + 1) / Math.cos(ang * D2R) + tall * ta + 4, d = PINS.slice().reverse().find(x => need(x) <= room && x + 5 <= t1 - t0 + 2 * g) || 0;
      Object.assign(row, { angle: ang, heel: ang + 2, opening: a.travel / ta, size: [r2(t1 - t0 + 2 * g), r2(tall), r2(edge - s0)], rides: sg > 0 ? 'core' : 'cavity' });
      if (d) { // the pin stands in the other half and leans outwards, so opening the mould draws the slider out
        const c = (out + edge) / 2, pc = (t0 + t1) / 2, zm = (zl + zh) / 2, on = z => place(pc, z, c - sg * (z - zm) * ta), a0 = on(top + sg * Math.min(m * 0.8, 25)), engaged = a.travel / Math.sin(ang * D2R), a1 = on(zl + zh - top - sg * 0);
        row.pin = { d, angle: ang, engaged: engaged, length: r2(Math.hypot(...sub(a1, a0))) };
        const hole = bar(on(top + sg * 2), on(zl + zh - top - sg * 2), d / 2 + 0.5, true); steel = C.subtract(steel, hole); row.pinHole = C.volume(C.intersect(C.intersect(hole, body), block));
        row.pinTris = bar(a0, a1, d / 2); if (row.pin.length < engaged) row.warnings.push(`The angled pin is in the slider for ${r2(row.pin.length)} mm but a travel of ${r2(a.travel)} mm needs ${r2(engaged)} mm: make the slider taller, or pull it with a cylinder.`);
      } else row.warnings.push(need(PINS[0]) > room ? `There is no room for an angled pin: give the block ${Math.ceil(m + need(PINS[0]) - room)} mm of margin, or pull this slider with a cylinder.` : 'This slider is too narrow for an angled pin: make it wider, or pull it with a cylinder.');
      const blocked = backs.filter(v => v > mid + 0.05);
      if (blocked.length) row.warnings.push('Another face of the part is in this slider’s way: it would tear it when it opens.');
      cavity = C.subtract(cavity, body); core = C.subtract(core, body); row.polys = steel; row.zone = { s, t, t0: t0 - g, t1: t1 + g, zl, zh, edge }; row.volume = C.volume(steel); sliders.push(row);
    } else {
      const ta = a.travel / stroke, ang = Math.atan(ta) / D2R, rooms = a.faces.map(i => S.look(i, s).room).filter(v => v < Infinity), room = Math.min(Infinity, ...rooms) - a.travel - (s1 - s0), w = Math.min(10, Math.max(3, room)), zt = Math.max(B.hi[2], z1 + 2), wide = w + (zt - z1) * ta; // it reaches up to the part: no core may stand over it
      if (room < 3) row.warnings.push(`Only ${r2(Math.max(0, room))} mm is left for the lifter's head once it has moved in.`);
      const outline = zb => { return [[zt, mid], [h, mid], [h, s1], [zb, s1 - (h - zb) * ta], [zb, s1 + wide - (zt - zb) * ta], [zt, s1 + wide]]; };
      const rod = zb => prism([outline(zb)], t0 - 1, t1 + 1, (z, ss, tt) => place(tt, z, ss));
      const body = C.intersect(C.union(prism([tooth], s0, mid + 0.01, place), rod(X.z0)), block), steel = C.intersect(core, body);
      Object.assign(row, { angle: ang, stroke, size: [r2(t1 - t0 + 2), r2(w), r2(z1 - X.z0)] });
      if (w - (z1 - h) * ta < 1) row.warnings.push('The lifter gets thinner than 1 mm at the parting line: use a longer ejector stroke.');
      if (ang > 12) row.warnings.push(`The lifter leans ${r2(ang)}°; keep it under 12° or it will jam. Use a longer ejector stroke.`);
      core = C.subtract(core, body); row.polys = steel; row.rod = rod; row.zone = { s, t, t0: t0 - 1, t1: t1 + 1, s0: s1 - (h - X.z0) * ta, s1: s1 + wide }; row.volume = C.volume(steel); lifters.push(row);
    }
  }

  /* ----- ejector pins, on flat faces of the core side ----- */
  const pins = []; let holeVol = 0;
  if (o.eject) {
    const r = o.ejectD / 2, flat = new Map(); T.forEach((t, i) => { if (S.cls[i] === -1 && S.N[i][2] < -0.999) { const z = Math.round(t[0][2] * 1e3) / 1e3; (flat.get(z) || flat.set(z, []).get(z)).push(t); } });
    const spots = [], step = Math.max(0.8, Math.max(B.hi[0] - B.lo[0], B.hi[1] - B.lo[1]) / 60); let area = 0;
    for (const [z, ts] of flat) {
      const Ls = boundary(ts).map(q => q.map(p => [p[0], p[1]])), b = boundsOf(ts.flat()); area += ts.reduce((a, t) => a + Math.abs(area2(t)), 0);
      for (let x = b.lo[0] + r + 1; x <= b.hi[0] - r - 1 + 1e-9; x += step) for (let y = b.lo[1] + r + 1; y <= b.hi[1] - r - 1 + 1e-9; y += step) {
        if (!inLoops(Ls, x, y) || distLoops(Ls, x, y) < r + 1 - 1e-6) continue;
        const hit = lifters.some(l => { const q = l.zone, a = x * q.s[0] + y * q.s[1], c = x * q.t[0] + y * q.t[1]; return a > q.s0 - r - 2 && a < q.s1 + r + 2 && c > q.t0 - r - 2 && c < q.t1 + r + 2; }) || sliders.some(l => { const q = l.zone, a = x * q.s[0] + y * q.s[1], c = x * q.t[0] + y * q.t[1], [lo] = [a]; return l.rides === 'cavity' && c > q.t0 - r - 2 && c < q.t1 + r + 2 && lo > 0 && z > q.zl; });
        if (!hit) spots.push([x, y, z]);
      }
    }
    const want = o.ejectN > 0 ? Math.round(o.ejectN) : Math.min(20, Math.max(4, Math.round(area / 900))), cx = (B.lo[0] + B.hi[0]) / 2, cy = (B.lo[1] + B.hi[1]) / 2;
    const far = spots.map(p => Math.hypot(p[0] - cx, p[1] - cy)), got = spots.map(() => Infinity);
    while (pins.length < want && spots.length) { // the spot furthest from the pins there are, so they spread to the walls
      let b = 0; spots.forEach((_, i) => { const v = pins.length ? got[i] : far[i], w = pins.length ? got[b] : far[b]; if (v > w + 1e-9) b = i; });
      if (pins.length && got[b] < 2 * r + 4) break;
      const p = spots[b]; pins.push({ x: p[0], y: p[1], z: p[2], d: o.ejectD }); spots.forEach((q, i) => { got[i] = Math.min(got[i], Math.hypot(q[0] - p[0], q[1] - p[1])); });
    }
    if (pins.length < Math.min(want, 4)) warnings.push(pins.length ? `Only ${pins.length} ejector pin${pins.length > 1 ? 's fit' : ' fits'} on the flat faces of the core side. Use thinner pins, or a stripper plate.` : 'No flat face on the core side takes an ejector pin: use a stripper plate, sleeves or blades.');
    let before = C.volume(core); for (const p of pins) { // a close hole near the part, then relieved
      const z = Math.max(X.z0, p.z - o.land); core = C.subtract(core, cyl(p.x, p.y, r + 0.02, z, p.z, true)); if (z > X.z0) core = C.subtract(core, cyl(p.x, p.y, r + 0.5, X.z0, z, true)); p.length = p.z - X.z0;
    }
    holeVol = before - C.volume(core);
  }
  if (o.sides) for (const u of under) if (u.stuck.length) warnings.push(`Undercut ${u.id}: ${u.note}`);
  const W = L => toWorld(Float64Array.from(C.soup(L)), F), vol = C.volume;
  for (const l of [...sliders, ...lifters]) { l.tris = W(l.polys); if (l.pinTris) l.pinTris = W(l.pinTris); warnings.push(...l.warnings.map(w => `${l.rod ? 'Lifter' : 'Slider'} for undercut ${l.undercut}: ${w}`)); }
  // all the steel, the holes in it and the part have to fill the block
  const over = vol(core) + vol(cavity) + holeVol + [...sliders, ...lifters].reduce((a, l) => a + l.volume + (l.pinHole || 0), 0) - (blockVol - partVol);
  if (Math.abs(over) > 1 + 1e-5 * blockVol) warnings.push(`The pieces do not add up to the block less the part: they are out by ${r2(over)} mm³. Look closely at the shut-offs before using them.`);
  return { pull: F.d, frame: F, balance: over, height: h, shrink: o.shrink, stroke, depth, opts: o, block: { lo: [X.x0, X.y0, X.z0], hi: [X.x1, X.y1, X.z1], volume: blockVol }, partVolume: partVol, partTris: toWorld(flatten(T), F),
    cavity: { tris: W(cavity), volume: vol(cavity) }, core: { tris: W(core), volume: vol(core) }, sliders, lifters, pins: pins.map(p => Object.assign(p, { at: dirWorld([p.x, p.y, p.z], F), tris: W(cyl(p.x, p.y, p.d / 2, X.z0, p.z)) })), pinHoles: holeVol,
    undercuts: under.map(u => ({ id: u.id, area: u.area, note: u.note, actions: u.acts.length })), shutoffs: loops.length - 1, warnings, notes };
}

/* =================== the mould base =================== */
const SCREW = [[200, 8], [300, 10], [400, 12], [600, 16], [Infinity, 20]], GUIDE = [[200, 16], [300, 20], [400, 25], [600, 30], [Infinity, 40]], pickBy = (t, v) => t.find(r => v <= r[0])[1];
function base(tool, opts = {}) {
  const C = K(), F = tool.frame, b = tool.block, h = tool.height, up = v => Math.ceil(v / 10) * 10, warnings = [], parts = [], W = L => toWorld(Float64Array.from(C.soup(L)), F);
  const cx = (b.lo[0] + b.hi[0]) / 2, cy = (b.lo[1] + b.hi[1]) / 2, slide = [0, 0]; for (const s of tool.sliders) { const q = s.zone.s; for (const k of [0, 1]) slide[k] = Math.max(slide[k], Math.abs(q[k]) * (s.travel + 5)); }
  const need = Math.max(b.hi[0] - b.lo[0] + 2 * slide[0], b.hi[1] - b.lo[1] + 2 * slide[1]), g = opts.guide || pickBy(GUIDE, need + 80), m = opts.screw || pickBy(SCREW, need + 80), side = Math.max(38, 2 * g + 6);
  const w = Math.ceil((b.hi[0] - b.lo[0] + 2 * (slide[0] + side)) / 50) * 50, l = Math.ceil((b.hi[1] - b.lo[1] + 2 * (slide[1] + side)) / 50) * 50, tc = opts.clamp || up(Math.max(20, w * 0.08)), back = opts.back || up(Math.max(20, w * 0.09)), ej = [15, 20], rest = 5, sp = up(tool.stroke + ej[0] + ej[1] + rest + 5), sw = up(Math.max(30, w * 0.12, 1.6 * g + 6));
  const zA = b.hi[2] + back, zB = b.lo[2] - back, zS = zB - sp, z = { top: zA + tc, A: zA, part: h, B: zB, spacer: zS, bottom: zS - tc }, ledge = 25;
  const at = (dx, dy) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(q => [cx + q[0] * dx, cy + q[1] * dy]), gi = 1.1 * g + 4, gp = at(w / 2 - gi, l / 2 - gi); gp[2] = [gp[2][0] - 4, gp[2][1]]; // one off the pattern, so the halves only go together one way
  const ex = w / 2 - sw - 3, si = Math.max(m * 1.2 + 3, sw / 2), scr = at(w / 2 - si, l / 2 - gi - g - m - 8), rp = at(ex - 12, l / 2 - 22), es = at(ex - 10, l / 2 - 45), rd = 12;
  const plate = (name, x, y, z0, z1, holes, cut = []) => { let L = box(cx - x / 2, cy - y / 2, z0, cx + x / 2, cy + y / 2, z1); for (const q of holes) L = C.subtract(L, cyl(q[0], q[1], q[2], q[3] ?? z0 - 1, q[4] ?? z1 + 1, true)); for (const k of cut) L = C.subtract(L, k); parts.push({ name, kind: 'plate', size: [x, y, z1 - z0].map(r2), qty: 1, volume: C.volume(L), tris: W(L), z: [z0, z1] }); return L; };
  const pocketA = box(b.lo[0], b.lo[1], h - 1, b.hi[0], b.hi[1], b.hi[2]), pocketB = box(b.lo[0], b.lo[1], b.lo[2], b.hi[0], b.hi[1], h + 1);
  const chan = tool.sliders.map(s => { const q = s.zone, d = s.travel + 2; return prism([rect(q.t0, q.zl, q.t1, q.zh)], q.edge - 1, q.edge + d, (t, zz, ss) => [q.s[0] * ss + q.t[0] * t, q.s[1] * ss + q.t[1] * t, zz]); });
  const head = 1.6 * m / 2, zE = zS + rest, zR = zE + ej[1], zT = zR + ej[0], sprue = [cx, cy, 6];
  plate('Top clamp plate', w + 2 * ledge, l, zA, z.top, [...scr.flatMap(p => [[...p, m / 2 + 0.5], [...p, head + 0.5, z.top - m - 1]]), sprue, [cx, cy, 50, z.top - 5]]);
  plate('Cavity plate (A)', w, l, h, zA, [...gp.map(p => [...p, g / 2 + 4]), ...scr.map(p => [...p, m * 0.43, zA - 2 * m]), sprue], [pocketA, ...chan]);
  const slots = tool.lifters.map(f => f.rod(zB - 1));
  plate('Core plate (B)', w, l, zB, h, [...gp.map(p => [...p, g / 2]), ...scr.map(p => [...p, m * 0.43, undefined, zB + 2 * m]), ...rp.map(p => [...p, rd / 2 + 0.25]), ...tool.pins.map(p => [p.x, p.y, p.d / 2 + 0.5])], [pocketB, ...chan, ...slots]);
  for (const k of [-1, 1]) { const x = cx + k * (w / 2 - sw / 2); let L = box(x - sw / 2, cy - l / 2, zS, x + sw / 2, cy + l / 2, zB); for (const p of scr) if ((p[0] - cx) * k > 0) L = C.subtract(L, cyl(p[0], p[1], m / 2 + 0.5, zS - 1, zB + 1, true)); parts.push({ name: 'Spacer block', kind: 'plate', size: [sw, l, sp], qty: 1, volume: C.volume(L), tris: W(L), z: [zS, zB] }); }
  const ew = 2 * ex;
  plate('Ejector retainer plate', ew, l, zR, zT, [...tool.pins.map(p => [p.x, p.y, p.d / 2 + 0.25]), ...rp.map(p => [...p, rd / 2 + 0.25]), ...es.map(p => [...p, 3.4, undefined, zR + 13])]);
  plate('Ejector plate', ew, l, zE, zR, [...es.flatMap(p => [[...p, 4.5], [...p, 7.5, zE - 1, zE + 9]])]);
  plate('Bottom clamp plate', w + 2 * ledge, l, z.bottom, zS, [...scr.flatMap(p => [[...p, m / 2 + 0.5], [...p, head + 0.5, z.bottom - 1, z.bottom + m + 1]]), [cx, cy, 20]]);
  const std = (name, note, L, qty = 1) => parts.push({ name, kind: 'standard', note, qty, volume: C.volume(L), tris: W(L) });
  for (const p of gp) { std('Guide pin', `Ø${g} × ${r2(zA - 5 - zB)}`, cyl(p[0], p[1], g / 2 - 0.01, zB, zA - 5)); const o1 = C.subtract(cyl(p[0], p[1], g / 2 + 4, h, zA), cyl(p[0], p[1], g / 2 + 0.01, h - 1, zA + 1, true)); std('Guide bush', `Ø${g + 8} / Ø${g} × ${r2(zA - h)}`, o1); }
  for (const p of rp) std('Return pin', `Ø${rd} × ${r2(h - zR)}`, cyl(p[0], p[1], rd / 2, zR, h));
  const screw = (p, d, z0, z1, down) => C.union(cyl(p[0], p[1], d / 2, z0, z1), down ? cyl(p[0], p[1], 0.8 * d, z1 - 0.01, z1 + d) : cyl(p[0], p[1], 0.8 * d, z0 - d, z0 + 0.01));
  const len = v => Math.floor(v / 5) * 5, s1 = len(tc - m - 1 + 1.6 * m), s2 = len(tc - m - 1 + sp + 1.6 * m), s3 = len(ej[1] - 9 + 12);
  for (const p of scr) { std(`Socket head screw M${m}`, `M${m} × ${s1}, top`, screw(p, m, z.top - m - 1 - s1, z.top - m - 1, true)); std(`Socket head screw M${m}`, `M${m} × ${s2}, bottom`, screw(p, m, z.bottom + m + 1, z.bottom + m + 1 + s2, false)); }
  for (const p of es) std('Socket head screw M8', `M8 × ${s3}, ejector plates`, screw(p, 8, zE + 9, zE + 9 + s3, false));
  std('Locating ring', 'Ø100 × 15', C.subtract(cyl(cx, cy, 50, z.top - 5, z.top + 10), cyl(cx, cy, 18, z.top - 6, z.top + 11, true)));
  tool.pins.forEach(p => { p.length = p.z - zR; std('Ejector pin', `Ø${p.d} × ${r2(p.length)}`, cyl(p.x, p.y, p.d / 2, zR, p.z)); });
  // everything standing up through the plates has to miss everything else
  const posts = [...gp.map(p => ['a guide pin', p, g / 2 + 4]), ...scr.map(p => ['a clamp screw', p, head]), ...rp.map(p => ['a return pin', p, rd / 2]), ...tool.pins.map((p, i) => [`ejector pin ${i + 1}`, [p.x, p.y], p.d / 2])], clashes = [];
  posts.forEach((p, i) => { for (let j = 0; j < i; j++) { const q = posts[j]; if (Math.hypot(p[1][0] - q[1][0], p[1][1] - q[1][1]) < p[2] + q[2] + 1) clashes.push(`${p[0]} and ${q[0]}`); } });
  posts.slice(0, 12).forEach(p => { const dx = Math.max(b.lo[0] - p[1][0], p[1][0] - b.hi[0]), dy = Math.max(b.lo[1] - p[1][1], p[1][1] - b.hi[1]), d = dx > 0 && dy > 0 ? Math.hypot(dx, dy) : Math.max(dx, dy); if (d < p[2] + 1) clashes.push(`${p[0]} and the mould insert`);
    for (const s of tool.sliders) { const q = s.zone, a = p[1][0] * q.s[0] + p[1][1] * q.s[1], c = p[1][0] * q.t[0] + p[1][1] * q.t[1]; if (a > q.edge && a < q.edge + s.travel + 2 + p[2] && c > q.t0 - p[2] && c < q.t1 + p[2]) clashes.push(`${p[0]} and a slider's channel`); } });
  tool.pins.forEach((p, i) => { if (Math.abs(p.x - cx) > ex - p.d || Math.abs(p.y - cy) > l / 2 - p.d) clashes.push(`ejector pin ${i + 1} and the edge of the ejector plate`); });
  for (const c of new Set(clashes)) warnings.push(`Clash: ${c}. Try more block margin or fewer pins.`);
  if (tool.lifters.length) warnings.push('Each lifter needs a sliding foot on the ejector plate; it is not drawn.');
  const bom = []; for (const p of parts) { const size = p.size ? p.size.join(' × ') : p.note, e = bom.find(q => q.item === p.name && q.size === size); if (e) e.qty += p.qty; else bom.push({ item: p.name, size, qty: p.qty }); }
  return { parts, bom, size: [w + 2 * ledge, l, r2(z.top - z.bottom)], stroke: tool.stroke, travel: r2(zB - zT), levels: z, clashes: [...new Set(clashes)], warnings };
}

/* =================== electrodes =================== */
// sections of the part at one level, as loops with the material on their left
const section = (L, h) => need('CAM').slice(L, h);
const loopAt = (Ls, x, y) => { let b = null; for (const q of Ls) if (area2(q) > 0 && inLoop(q, x, y) && (!b || area2(q) < area2(b))) b = q; return b && [b, ...Ls.filter(q => area2(q) < 0 && inLoop(b, q[0][0], q[0][1]))]; };
function pockets(P, pull = [0, 0, 1]) {
  const out = [];
  for (const sg of [1, -1]) {
    const d = pull.map(v => v * sg), F = MD().frame(d), L = toLocal(P, F), T = conform(L), levels = [...new Set(T.flat().map(p => Math.round(p[2] * 1e3) / 1e3))].sort((a, b) => b - a), tips = new Map();
    for (const t of T) { const n = unit(cross(sub(t[1], t[0]), sub(t[2], t[0]))); if (n[2] > 0.999) { const z = Math.round(t[0][2] * 1e3) / 1e3; (tips.get(z) || tips.set(z, []).get(z)).push(t); } }
    const flatL = flatten(T);
    for (const [z, ts] of tips) {
      const seen = [];
      for (const t of ts) {
        const x = (t[0][0] + t[1][0] + t[2][0]) / 3, y = (t[0][1] + t[1][1] + t[2][1]) / 3, first = loopAt(section(flatL, z - 0.005), x, y); if (!first || seen.some(q => inLoop(q[0], x, y))) continue; seen.push(first);
        const net = q => q.reduce((a, r) => a + area2(r), 0); let open = null, last = first;
        for (let i = levels.indexOf(z) + 1; i < levels.length; i++) { const e = Math.min(0.005, (levels[i - 1] - levels[i]) / 4), above = loopAt(section(flatL, levels[i] + e), x, y), below = i + 1 < levels.length && loopAt(section(flatL, levels[i] - Math.min(0.005, (levels[i] - levels[i + 1]) / 4)), x, y); if (!above) break; last = above; if (!below) break; if (net(below) > 1.3 * net(above)) { open = levels[i]; break; } }
        if (open === null || z - open < 0.5) continue;
        const b = boundsOf(last[0].map(p => [p[0], p[1], 0])), per = last.flat().length && last.reduce((a, r) => a + r.reduce((s, p, i) => s + Math.hypot(p[0] - r[(i + 1) % r.length][0], p[1] - r[(i + 1) % r.length][1]), 0), 0), width = Math.min(b.hi[0] - b.lo[0], b.hi[1] - b.lo[1], 2.2 * net(first) / (per / 2));
        out.push({ side: sg > 0 ? 'cavity' : 'core', dir: d, tip: z, open, x, y, depth: z - open, width, ratio: (z - open) / width, size: [b.hi[0] - b.lo[0], b.hi[1] - b.lo[1]], at: dirWorld([x, y, z], F) });
      }
    }
  }
  return out.sort((a, b) => b.ratio - a.ratio).map((p, i) => Object.assign(p, { id: i + 1, spark: p.ratio > 4 || p.width < 1.5 }));
}
// opts: { shrink, gap (per side), clear (shank above the steel), holder (thickness), rim }
function electrode(P, pocket, opts = {}) {
  const o = Object.assign({ shrink: 0, gap: 0.1, clear: 5, holder: 15, rim: 5 }, opts), C = K(), F = MD().frame(pocket.dir), L = toLocal(P, F), Tp = conform(L), k = 1 + o.shrink;
  const near = loopAt(section(flatten(Tp), pocket.open + Math.min(0.005, pocket.depth / 4)), pocket.x, pocket.y); if (!near) throw new Error('That pocket is no longer in the part.');
  const bb = boundsOf(near[0].map(p => [p[0], p[1], 0])), g = 1;
  // the part's rib or boss above the mouth of the pocket
  const wide = prism([hull(near[0].map(p => [p[0], p[1]])).map(p => { const c = [(bb.lo[0] + bb.hi[0]) / 2, (bb.lo[1] + bb.hi[1]) / 2], q = [p[0] - c[0], p[1] - c[1]], l = Math.hypot(...q) || 1; return [p[0] + q[0] / l * g, p[1] + q[1] / l * g]; })], pocket.open, pocket.tip + 1);
  let T = conform(Float64Array.from(C.soup(C.intersect(solidOf(Tp), wide))));
  // every face but the mouth moves in by the gap; a corner goes where its moved faces meet
  const at = new Map(), nrm = T.map(t => unit(cross(sub(t[1], t[0]), sub(t[2], t[0])))); T.forEach((t, i) => t.forEach(p => { const q = key(p), l = at.get(q) || at.set(q, []).get(q); if (!l.some(n => dot(n, nrm[i]) > 1 - 1e-6)) l.push(nrm[i]); }));
  const moved = new Map(); for (const [q, ns] of at) moved.set(q, meet(ns, ns.map(n => n[2] < -0.999 ? 0 : -o.gap)));
  const mouthZ = pocket.open; T = T.map(t => t.map(p => { const v = moved.get(key(p)); return [p[0] + v[0], p[1] + v[1], p[2] + v[2]]; }));
  const burnV = MD().volume(flatten(T)); if (!(burnV > 0)) throw new Error('The spark gap is wider than the pocket.');
  const mouth = boundary(T.filter(t => t.every(p => Math.abs(p[2] - mouthZ) < 1e-4))).map(q => q.map(p => [p[0], p[1]])).filter(q => Math.abs(area2(q)) > 1e-6);
  const need = mouth.length ? prism(mouth.map(q => q.slice()), mouthZ - o.clear, mouthZ + 0) : []; if (!need.length) throw new Error('The mouth of that pocket is not flat.');
  const rimB = boundsOf(mouth.flat().map(p => [p[0], p[1], 0])), shank = C.volume(need), hold = box(rimB.lo[0] - o.rim, rimB.lo[1] - o.rim, mouthZ - o.clear - o.holder, rimB.hi[0] + o.rim, rimB.hi[1] + o.rim, mouthZ - o.clear), holdV = C.volume(hold);
  const all = C.union(C.union(polysOf(T), need), hold), soup = Float64Array.from(C.soup(all)); for (let i = 0; i < soup.length; i++) soup[i] *= k;
  return { tris: toWorld(soup, F), volume: C.volume(all) * k ** 3, burn: burnV * k ** 3, shank: shank * k ** 3, holder: holdV * k ** 3, gap: o.gap, size: [rimB.hi[0] - rimB.lo[0] + 2 * o.rim, rimB.hi[1] - rimB.lo[1] + 2 * o.rim, pocket.depth - o.gap + o.clear + o.holder].map(v => r2(v * k)), warnings: [] };
}
// the smallest move v with n · v = d for every plane, by least squares
function meet(ns, ds) {
  const M = [[1e-9, 0, 0], [0, 1e-9, 0], [0, 0, 1e-9]], b = [0, 0, 0]; ns.forEach((n, i) => { for (let r = 0; r < 3; r++) { b[r] += n[r] * ds[i]; for (let c = 0; c < 3; c++) M[r][c] += n[r] * n[c]; } });
  const det = m => dot(m[0], cross(m[1], m[2])), D = det(M), col = j => M.map((r, i) => r.map((v, c) => c === j ? b[i] : v)); return [0, 1, 2].map(j => det(col(j)) / D);
}
return { DEF, conform, undercuts, build, base, pockets, electrode };
});
