// Planform Views: 2D drawings made from a part's triangle mesh, in the spirit of FreeCAD's TechDraw.
// Front, top, side and isometric views with visible edges solid and hidden edges dashed (feature edges by
// dihedral angle plus silhouettes, visibility by a ray test against every triangle), section views with
// hatching, detail views, ISO title blocks for A4 to A0, and dimensions linked to the model that follow it
// when the drawing is refreshed. Also the planar faces of a part, for projecting one into a sketch.
// Input is a triangle soup: a flat array of x,y,z per vertex, three vertices per triangle, in mm.
// Output is a Planform 2D document ({ layers, ents, views }) in paper millimetres.
// No dependencies: Planform loads it as window.PlanformViews, node's tests with require().
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const m = factory(node ? require('./planform-annot.js') : root.PlanformAnnot);
  if (node) module.exports = m; else root.PlanformViews = m;
})(typeof self !== 'undefined' ? self : this, function (PA) {
'use strict';

/* ---------- vectors ---------- */
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const vlen = a => Math.hypot(a[0], a[1], a[2]);
const unit = a => { const l = vlen(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const TAU = Math.PI * 2;

/* ---------- views ---------- */
// d: the direction the viewer looks in. The page's x runs along u, its y along v.
const DIRS = {
  front: [0, 1, 0], back: [0, -1, 0], top: [0, 0, -1], bottom: [0, 0, 1],
  right: [-1, 0, 0], left: [1, 0, 0], iso: [-1, 1, -1],
};
function basis(d) {
  d = unit(d);
  let u = cross(d, [0, 0, 1]);
  if (vlen(u) < 1e-9) u = [1, 0, 0];
  u = unit(u);
  return { d, u, v: cross(u, d) };
}
const project = (B, p) => [dot(p, B.u), dot(p, B.v), -dot(p, B.d)]; // u, v and depth (larger is nearer)

/* ---------- mesh ---------- */
// weld a soup into shared vertices; drop triangles that collapse
function buildMesh(soup, opts = {}) {
  const S = soup, n = Math.floor(S.length / 9);
  let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n * 9; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], S[i + k]); hi[k] = Math.max(hi[k], S[i + k]); }
  if (!n) lo = hi = [0, 0, 0];
  const diag = Math.max(1e-9, vlen(sub(hi, lo))), q = opts.weld || diag * 1e-7;
  const keys = new Map(), V = [], T = [];
  const vid = i => {
    const k = Math.round(S[i] / q) + ',' + Math.round(S[i + 1] / q) + ',' + Math.round(S[i + 2] / q);
    let id = keys.get(k); if (id === undefined) { id = V.length; keys.set(k, id); V.push([S[i], S[i + 1], S[i + 2]]); } return id;
  };
  for (let t = 0; t < n; t++) {
    const a = vid(9 * t), b = vid(9 * t + 3), c = vid(9 * t + 6);
    if (a === b || b === c || a === c) continue;
    if (vlen(cross(sub(V[b], V[a]), sub(V[c], V[a]))) < diag * diag * 1e-14) continue;
    T.push([a, b, c]);
  }
  const N = T.map(([a, b, c]) => unit(cross(sub(V[b], V[a]), sub(V[c], V[a]))));
  return { V, T, N, lo, hi, diag, edges: edgeMap(V, T, diag) };
}
// edges with the triangles that share them. A long edge that meets several short ones (a T-junction, which
// boolean operations leave behind) is cut at their ends so both sides still pair up.
function edgeMap(V, T, diag) {
  const map = new Map();
  const add = (i, j, t) => { const k = i < j ? i + ',' + j : j + ',' + i; let e = map.get(k); if (!e) map.set(k, e = { a: Math.min(i, j), b: Math.max(i, j), tris: [] }); e.tris.push(t); };
  T.forEach((tri, t) => { add(tri[0], tri[1], t); add(tri[1], tri[2], t); add(tri[2], tri[0], t); });
  const once = [...map.entries()].filter(([, e]) => e.tris.length === 1);
  if (once.length) {
    const cand = [...new Set(once.flatMap(([, e]) => [e.a, e.b]))], tol = diag * 1e-6;
    for (const [k, e] of once) {
      const A = V[e.a], B = V[e.b], d = sub(B, A), L2 = dot(d, d); if (!L2) continue;
      const lo = [0, 1, 2].map(i => Math.min(A[i], B[i]) - tol), hi = [0, 1, 2].map(i => Math.max(A[i], B[i]) + tol);
      const on = [];
      for (const m of cand) {
        if (m === e.a || m === e.b) continue;
        const M = V[m]; if (M[0] < lo[0] || M[0] > hi[0] || M[1] < lo[1] || M[1] > hi[1] || M[2] < lo[2] || M[2] > hi[2]) continue;
        const t = dot(sub(M, A), d) / L2; if (t <= 1e-9 || t >= 1 - 1e-9) continue;
        const P = [A[0] + d[0] * t, A[1] + d[1] * t, A[2] + d[2] * t]; if (vlen(sub(P, M)) > tol) continue;
        on.push([t, m]);
      }
      if (!on.length) continue;
      on.sort((x, y) => x[0] - y[0]);
      map.delete(k);
      const chain = [e.a, ...on.map(x => x[1]), e.b];
      for (let i = 0; i + 1 < chain.length; i++) add(chain[i], chain[i + 1], e.tris[0]);
    }
  }
  return [...map.values()];
}

/* ---------- which edges a view draws ---------- */
// sharp edges (normals differ by more than the angle), open boundaries, and silhouettes for this direction
function viewEdges(M, d, angle = 30) {
  const cosT = Math.cos((angle + 1e-6) * Math.PI / 180), out = [];
  for (const e of M.edges) {
    if (e.tris.length !== 2) { out.push(e); continue; }
    const n1 = M.N[e.tris[0]], n2 = M.N[e.tris[1]];
    if (dot(n1, n2) < cosT) { out.push(e); continue; }
    const s1 = dot(n1, d), s2 = dot(n2, d);
    if ((s1 < -1e-9 && s2 > 1e-9) || (s1 > 1e-9 && s2 < -1e-9)) out.push(e);
  }
  return out;
}
// a ray test from a point towards the viewer, against the triangles projected into a 2D grid
function occluder(M, B, extra) {
  const P = M.V.map(p => project(B, p));
  let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
  for (const p of P) { u0 = Math.min(u0, p[0]); v0 = Math.min(v0, p[1]); u1 = Math.max(u1, p[0]); v1 = Math.max(v1, p[1]); }
  if (!P.length) { u0 = v0 = 0; u1 = v1 = 1; }
  const G = Math.max(8, Math.min(256, Math.ceil(Math.sqrt(M.T.length)))), cw = (u1 - u0) / G || 1, ch = (v1 - v0) / G || 1;
  const cells = Array.from({ length: G * G }, () => []), tris = [];
  const ci = (u, v) => [Math.min(G - 1, Math.max(0, Math.floor((u - u0) / cw))), Math.min(G - 1, Math.max(0, Math.floor((v - v0) / ch)))];
  M.T.forEach(([a, b, c]) => {
    const A = P[a], Bq = P[b], C = P[c];
    const den = (Bq[1] - C[1]) * (A[0] - C[0]) + (C[0] - Bq[0]) * (A[1] - C[1]);
    if (Math.abs(den) < M.diag * M.diag * 1e-12) return; // seen edge-on
    const t = { A, B: Bq, C, den }, i = tris.push(t) - 1;
    const [x0, y0] = ci(Math.min(A[0], Bq[0], C[0]), Math.min(A[1], Bq[1], C[1])), [x1, y1] = ci(Math.max(A[0], Bq[0], C[0]), Math.max(A[1], Bq[1], C[1]));
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) cells[y * G + x].push(i);
  });
  const eps = M.diag * 1e-5;
  return (u, v, w) => {
    if (extra && extra(u, v, w)) return true;
    if (u < u0 || u > u1 || v < v0 || v > v1) return false;
    const [x, y] = ci(u, v);
    for (const i of cells[y * G + x]) {
      const { A, B: Bq, C, den } = tris[i];
      const l1 = ((Bq[1] - C[1]) * (u - C[0]) + (C[0] - Bq[0]) * (v - C[1])) / den;
      const l2 = ((C[1] - A[1]) * (u - C[0]) + (A[0] - C[0]) * (v - C[1])) / den, l3 = 1 - l1 - l2;
      const tol = 1e-7;
      if (l1 <= tol || l2 <= tol || l3 <= tol) continue;
      if (l1 * A[2] + l2 * Bq[2] + l3 * C[2] > w + eps) return true;
    }
    return false;
  };
}
// split each drawn edge into visible and hidden pieces: sample it, then bisect where the state changes
function visibility(M, B, edges, extra) {
  const hidden = occluder(M, B, extra), vis = [], hid = [];
  const step = M.diag / 160;
  for (const e of edges) {
    const A = project(B, M.V[e.a]), Bp = project(B, M.V[e.b]);
    const L = Math.hypot(Bp[0] - A[0], Bp[1] - A[1]); if (L < M.diag * 1e-7) continue;
    const at = t => [A[0] + (Bp[0] - A[0]) * t, A[1] + (Bp[1] - A[1]) * t, A[2] + (Bp[2] - A[2]) * t];
    const isH = t => { const p = at(t); return hidden(p[0], p[1], p[2]); };
    const n = Math.max(1, Math.min(400, Math.ceil(L / step)));
    const st = []; for (let i = 0; i < n; i++) st.push(isH((i + 0.5) / n));
    let start = 0;
    for (let i = 1; i <= n; i++) {
      if (i < n && st[i] === st[i - 1]) continue;
      let t1 = 1;
      if (i < n) { let a = (i - 0.5) / n, b = (i + 0.5) / n; for (let k = 0; k < 14; k++) { const m = (a + b) / 2; if (isH(m) === st[i - 1]) a = m; else b = m; } t1 = (a + b) / 2; }
      const p = at(start), q = at(t1);
      if (Math.hypot(q[0] - p[0], q[1] - p[1]) > M.diag * 1e-6) (st[i - 1] ? hid : vis).push([p[0], p[1], q[0], q[1]]);
      start = t1;
    }
  }
  return { vis, hid };
}

/* ---------- 2D clean-up ---------- */
// merge pieces that lie on one line and overlap; then take the visible pieces out of the hidden ones
function lineKey(s, tol) {
  let th = Math.atan2(s[3] - s[1], s[2] - s[0]); if (th < 0) th += Math.PI; if (th >= Math.PI - 1e-7) th -= Math.PI;
  const c = Math.cos(th), sn = Math.sin(th), off = -sn * s[0] + c * s[1];
  let t0 = c * s[0] + sn * s[1], t1 = c * s[2] + sn * s[3]; if (t0 > t1) [t0, t1] = [t1, t0];
  return { k: Math.round(th * 2e4) + '|' + Math.round(off / tol), c, s: sn, off, t0, t1 };
}
function mergeIv(iv, gap) { iv.sort((a, b) => a[0] - b[0]); const out = []; for (const [a, b] of iv) { const l = out[out.length - 1]; if (l && a <= l[1] + gap) l[1] = Math.max(l[1], b); else out.push([a, b]); } return out; }
function cleanSegs(vis, hid, tol) {
  const group = list => { const m = new Map(); for (const s of list) { const k = lineKey(s, tol); let g = m.get(k.k); if (!g) m.set(k.k, g = { c: k.c, s: k.s, off: k.off, iv: [] }); g.iv.push([k.t0, k.t1]); } for (const g of m.values()) g.iv = mergeIv(g.iv, tol); return m; };
  const V = group(vis), H = group(hid);
  for (const [k, g] of H) {
    const cover = V.get(k); if (!cover) continue;
    let iv = g.iv;
    for (const [a, b] of cover.iv) iv = iv.flatMap(([x, y]) => (b <= x + tol || a >= y - tol) ? [[x, y]] : [[x, Math.min(y, a)], [Math.max(x, b), y]].filter(([p, q]) => q - p > tol));
    g.iv = iv;
  }
  const back = m => { const out = []; for (const { c, s, off, iv } of m.values()) for (const [a, b] of iv) if (b - a > tol) out.push([c * a - s * off, s * a + c * off, c * b - s * off, s * b + c * off]); return out; };
  return { vis: back(V), hid: back(H) };
}
// join segments end to end, then recognise circles and arcs among the chains
function fitCircle(pts) {
  // algebraic fit: x^2 + y^2 + D x + E y + F = 0
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sz = 0, sxz = 0, syz = 0; const n = pts.length;
  for (const [x, y] of pts) { const z = x * x + y * y; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sz += z; sxz += x * z; syz += y * z; }
  const A = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]], b = [-sxz, -syz, -sz];
  const det = m => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D0 = det(A); if (Math.abs(D0) < 1e-18) return null;
  const col = (i) => A.map((r, k) => r.map((v, j) => j === i ? b[k] : v));
  const D = det(col(0)) / D0, E = det(col(1)) / D0, F = det(col(2)) / D0;
  const cx = -D / 2, cy = -E / 2, r2 = cx * cx + cy * cy - F; if (!(r2 > 0)) return null;
  const r = Math.sqrt(r2); let dev = 0; for (const [x, y] of pts) dev = Math.max(dev, Math.abs(Math.hypot(x - cx, y - cy) - r));
  return { cx, cy, r, dev };
}
function chainSegs(segs, tol, opts = {}) {
  const maxTurn = (opts.turn || 24) * Math.PI / 180;
  const key = (x, y) => Math.round(x / tol) + ',' + Math.round(y / tol);
  const nodes = new Map(), at = k => { let n = nodes.get(k); if (!n) nodes.set(k, n = []); return n; };
  segs.forEach((s, i) => { at(key(s[0], s[1])).push(i); at(key(s[2], s[3])).push(i); });
  const used = new Uint8Array(segs.length), out = [];
  const lenOf = s => Math.hypot(s[2] - s[0], s[3] - s[1]);
  const other = (s, x, y) => Math.hypot(s[0] - x, s[1] - y) < Math.hypot(s[2] - x, s[3] - y) ? [s[2], s[3]] : [s[0], s[1]];
  // walk from the end point (x,y) of segment i onwards
  const walk = (i, x, y) => {
    const pts = []; let cur = i, px = x, py = y;
    for (;;) {
      const nd = nodes.get(key(px, py)); if (!nd || nd.length !== 2) break;
      const j = nd[0] === cur ? nd[1] : nd[0]; if (used[j] || j === cur) break;
      const a = segs[cur], b = segs[j], la = lenOf(a), lb = lenOf(b);
      if (la > 3 * lb || lb > 3 * la) break;
      const pa = other(a, px, py), pb = other(b, px, py);
      const d1 = [px - pa[0], py - pa[1]], d2 = [pb[0] - px, pb[1] - py];
      const turn = Math.abs(Math.atan2(d1[0] * d2[1] - d1[1] * d2[0], d1[0] * d2[0] + d1[1] * d2[1]));
      if (turn > maxTurn) break;
      used[j] = 1; pts.push(pb); cur = j; px = pb[0]; py = pb[1];
    }
    return pts;
  };
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue; used[i] = 1;
    const s = segs[i];
    const fwd = walk(i, s[2], s[3]), bwd = walk(i, s[0], s[1]);
    const pts = [...bwd.reverse(), [s[0], s[1]], [s[2], s[3]], ...fwd];
    out.push(pts);
  }
  return mergeRound(out.map(pts => classify(pts, tol)), tol);
}
// Two rims of a hole seen end on, tessellated differently, overlap and break each other's chains into
// short arcs and lines. Gather every piece lying on the circle of an arc found, and draw the circle once:
// whole if the pieces go all the way round, else as the arcs they cover.
function mergeRound(items, tol) {
  const seeds = items.filter(g => g.t === 'arc' || g.t === 'circle');
  if (!seeds.length) return items;
  const ptsOf = g => g.t === 'line' ? [g.a, g.b] : g.t === 'poly' ? g.pts : null;
  const groups = [];
  for (const sd of seeds) {
    const tc = Math.max(tol * 3, sd.r * 0.006);
    let gp = groups.find(G => Math.hypot(G.c[0] - sd.c[0], G.c[1] - sd.c[1]) < tc && Math.abs(G.r - sd.r) < tc);
    if (!gp) groups.push(gp = { c: sd.c, r: sd.r, tc, members: [] });
    gp.members.push(sd);
  }
  const used = new Set(seeds);
  for (const g of items) {
    if (used.has(g)) continue;
    const P = ptsOf(g); if (!P) continue;
    for (const G of groups) {
      const on = P.every(p => Math.abs(Math.hypot(p[0] - G.c[0], p[1] - G.c[1]) - G.r) < G.tc);
      // chords sag inwards by at most L^2 / 8r
      const sag = P.every((p, i) => { if (!i) return true; const q = P[i - 1], L = Math.hypot(p[0] - q[0], p[1] - q[1]); if (L > G.r * 0.8) return false; const m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; return Math.abs(Math.hypot(m[0] - G.c[0], m[1] - G.c[1]) - G.r) < L * L / (8 * G.r) * 1.6 + G.tc; });
      if (on && sag) { G.members.push(g); used.add(g); break; }
    }
  }
  const ang = (G, p) => { const t = Math.atan2(p[1] - G.c[1], p[0] - G.c[0]); return t < 0 ? t + TAU : t; };
  const out = items.filter(g => !used.has(g));
  for (const G of groups) {
    if (G.members.some(m => m.t === 'circle')) { const c = G.members.find(m => m.t === 'circle'); out.push(c); continue; }
    // the angular stretch each piece covers, counter-clockwise
    const iv = G.members.map(m => {
      if (m.t === 'arc') { let sw = m.a1 - m.a0; if (sw <= 0) sw += TAU; return [m.a0, sw]; }
      const P = ptsOf(m); let sw = 0; for (let i = 1; i < P.length; i++) { let d = ang(G, P[i]) - ang(G, P[i - 1]); if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; sw += d; }
      return sw >= 0 ? [ang(G, P[0]), sw] : [ang(G, P[P.length - 1]), -sw];
    }).sort((a, b) => a[0] - b[0]);
    const gap = Math.max(1e-4, (tol * 4) / G.r), merged = [];
    for (const [s0, sw] of iv) { const l = merged[merged.length - 1]; if (l && s0 <= l[0] + l[1] + gap) l[1] = Math.max(l[1], s0 + sw - l[0]); else merged.push([s0, sw]); }
    if (merged.length > 1) { const f = merged[0], l = merged[merged.length - 1]; if (l[0] + l[1] + gap >= f[0] + TAU) { l[1] = f[0] + TAU + f[1] - l[0]; merged.shift(); } }
    if (merged.length === 1 && merged[0][1] >= TAU - gap * 2) { out.push({ t: 'circle', c: G.c, r: G.r }); continue; }
    for (const [s0, sw] of merged) { const a0 = s0 % TAU, a1 = (s0 + Math.min(sw, TAU)) % TAU; out.push({ t: 'arc', c: G.c, r: G.r, a0, a1 }); }
  }
  return out;
}
function classify(pts, tol) {
  const n = pts.length, closed = n > 3 && Math.hypot(pts[0][0] - pts[n - 1][0], pts[0][1] - pts[n - 1][1]) < tol * 2;
  if (n === 2) return { t: 'line', a: pts[0], b: pts[1] };
  const P2 = closed ? pts.slice(0, -1) : pts;
  if (P2.length >= (closed ? 6 : 4)) {
    const f = fitCircle(P2);
    if (f && f.dev <= Math.max(tol * 2, f.r * 0.004)) {
      // every turn the same way
      let sgn = 0, ok = true;
      for (let i = 1; i + 1 < pts.length; i++) {
        const c = (pts[i][0] - pts[i - 1][0]) * (pts[i + 1][1] - pts[i][1]) - (pts[i][1] - pts[i - 1][1]) * (pts[i + 1][0] - pts[i][0]);
        const s = Math.sign(c); if (!s) continue; if (!sgn) sgn = s; else if (s !== sgn) { ok = false; break; }
      }
      if (ok && closed) return { t: 'circle', c: [f.cx, f.cy], r: f.r };
      if (ok) {
        let a = pts[0], b = pts[n - 1]; if (sgn < 0) [a, b] = [b, a];
        const ang = p => { let t = Math.atan2(p[1] - f.cy, p[0] - f.cx); if (t < 0) t += TAU; return t > TAU - 1e-7 ? 0 : t; };
        return { t: 'arc', c: [f.cx, f.cy], r: f.r, a0: ang(a), a1: ang(b) };
      }
    }
  }
  return { t: 'poly', pts: closed ? P2 : pts, closed };
}

/* ---------- sections ---------- */
// keep the part of each triangle on the far side of the plane (dot(x - o, d) >= 0)
function clipMesh(M, o, d) {
  const out = [];
  const s = M.V.map(p => dot(sub(p, o), d));
  for (const [a, b, c] of M.T) {
    const ids = [a, b, c];
    if (ids.every(i => s[i] >= 0)) { for (const i of ids) out.push(...M.V[i]); continue; }
    if (ids.every(i => s[i] < 0)) continue;
    const poly = [];
    for (let k = 0; k < 3; k++) {
      const i = ids[k], j = ids[(k + 1) % 3];
      if (s[i] >= 0) poly.push(M.V[i]);
      if ((s[i] >= 0) !== (s[j] >= 0)) poly.push(cutPt(M.V, s, i, j));
    }
    for (let k = 1; k + 1 < poly.length; k++) out.push(...poly[0], ...poly[k], ...poly[k + 1]);
  }
  return out;
}
// the same crossing point whichever triangle asks, so the cut outline joins up
function cutPt(V, s, i, j) { if (i > j) [i, j] = [j, i]; const t = s[i] / (s[i] - s[j]), A = V[i], B = V[j]; return [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t]; }
// the outline of the cut: closed loops in view coordinates
function sectionLoops(M, o, d, B) {
  const s = M.V.map(p => dot(sub(p, o), d)), segs = [];
  for (const [a, b, c] of M.T) {
    const ids = [a, b, c], pts = [];
    for (let k = 0; k < 3; k++) { const i = ids[k], j = ids[(k + 1) % 3]; if ((s[i] >= 0) !== (s[j] >= 0)) pts.push(cutPt(M.V, s, i, j)); }
    if (pts.length === 2) { const p = project(B, pts[0]), q = project(B, pts[1]); if (Math.hypot(p[0] - q[0], p[1] - q[1]) > M.diag * 1e-9) segs.push([p[0], p[1], q[0], q[1]]); }
  }
  const tol = M.diag * 1e-6, key = (x, y) => Math.round(x / tol) + ',' + Math.round(y / tol);
  const nodes = new Map(); segs.forEach((g, i) => { for (const k of [key(g[0], g[1]), key(g[2], g[3])]) { let n = nodes.get(k); if (!n) nodes.set(k, n = []); n.push(i); } });
  const used = new Uint8Array(segs.length), loops = [];
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue; used[i] = 1;
    const loop = [[segs[i][0], segs[i][1]]], startK = key(segs[i][0], segs[i][1]);
    let px = segs[i][2], py = segs[i][3], cur = i;
    for (let guard = 0; guard < segs.length; guard++) {
      const k = key(px, py); if (k === startK) break;
      loop.push([px, py]);
      const nxt = (nodes.get(k) || []).find(j => j !== cur && !used[j]); if (nxt === undefined) break;
      used[nxt] = 1; cur = nxt; const g = segs[nxt];
      if (key(g[0], g[1]) === k) { px = g[2]; py = g[3]; } else { px = g[0]; py = g[1]; }
    }
    if (loop.length >= 3 && Math.abs(area(loop)) > tol * tol) loops.push(loop);
  }
  return loops;
}
function area(L) { let a = 0; for (let i = 0; i < L.length; i++) { const p = L[i], q = L[(i + 1) % L.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; }
function inPoly(x, y, L) { let c = false; for (let i = 0, j = L.length - 1; i < L.length; j = i++) { const a = L[i], b = L[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; }
// group loops into hatched regions: an outer loop with the holes directly inside it
function regions(loops) {
  const info = loops.map((L, i) => ({ L, i, a: Math.abs(area(L)), depth: 0, parent: -1 }));
  for (const A of info) {
    let best = -1;
    for (const B of info) if (B !== A && B.a > A.a && inPoly(A.L[0][0], A.L[0][1], B.L)) { A.depth++; if (best < 0 || B.a < info[best].a) best = B.i; }
    A.parent = best;
  }
  const out = [];
  for (const A of info) if (A.depth % 2 === 0) out.push({ loops: [A.L, ...info.filter(h => h.parent === A.i && h.depth === A.depth + 1).map(h => h.L)] });
  return out;
}

/* ---------- one view ---------- */
function bboxOf(segLists, extra = []) {
  let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
  const add = (u, v) => { u0 = Math.min(u0, u); v0 = Math.min(v0, v); u1 = Math.max(u1, u); v1 = Math.max(v1, v); };
  for (const L of segLists) for (const s of L) { add(s[0], s[1]); add(s[2], s[3]); }
  for (const p of extra) add(p[0], p[1]);
  if (!(u1 >= u0)) { u0 = v0 = 0; u1 = v1 = 1; }
  return { u0, v0, u1, v1 };
}
function makeView(M, name, opts = {}) {
  const B = basis(opts.dir || DIRS[name]);
  const r = visibility(M, B, viewEdges(M, B.d, opts.angle));
  const c = cleanSegs(r.vis, r.hid, M.diag * 1e-5);
  const box = bboxOf([c.vis, c.hid], M.V.map(p => project(B, p)));
  const front = Math.max(...M.V.map(p => -dot(p, B.d)));
  return { name, basis: B, vis: c.vis, hid: c.hid, hatch: [], bbox: box, front };
}
// a section through the point o, looking along the view's direction; the material in front is taken away
function makeSection(M, name, opts = {}) {
  const B = basis(opts.dir || DIRS.front);
  const o = opts.at || [(M.lo[0] + M.hi[0]) / 2, (M.lo[1] + M.hi[1]) / 2, (M.lo[2] + M.hi[2]) / 2];
  const loops = sectionLoops(M, o, B.d, B), wPlane = -dot(o, B.d), eps = M.diag * 1e-5;
  const cut = buildMesh(clipMesh(M, o, B.d), { weld: M.diag * 1e-7 });
  // the cut face hides what lies behind it
  const capHides = (u, v, w) => w < wPlane - eps && loops.reduce((k, L) => k ^ inPoly(u, v, L), false);
  const r = cut.T.length ? visibility(cut, B, viewEdges(cut, B.d, opts.angle), capHides) : { vis: [], hid: [] };
  const c = cleanSegs(r.vis, [], M.diag * 1e-5);
  const box = bboxOf([c.vis], loops.flat());
  return { name, basis: B, vis: c.vis, hid: [], hatch: regions(loops), bbox: box, plane: { o, d: B.d }, front: wPlane };
}
// part of another view inside a circle, enlarged
function clipCircle(s, cx, cy, r) {
  const dx = s[2] - s[0], dy = s[3] - s[1], fx = s[0] - cx, fy = s[1] - cy;
  const a = dx * dx + dy * dy, b = 2 * (fx * dx + fy * dy), c = fx * fx + fy * fy - r * r;
  if (!a) return null;
  const disc = b * b - 4 * a * c; if (disc <= 0) return null;
  const q = Math.sqrt(disc), t0 = Math.max(0, (-b - q) / (2 * a)), t1 = Math.min(1, (-b + q) / (2 * a));
  if (t1 - t0 < 1e-9) return null;
  return [s[0] + dx * t0, s[1] + dy * t0, s[0] + dx * t1, s[1] + dy * t1];
}
function makeDetail(src, name, c, r) {
  const clip = L => L.map(s => clipCircle(s, c[0], c[1], r)).filter(Boolean);
  return { name, basis: src.basis, vis: clip(src.vis), hid: clip(src.hid), hatch: [], bbox: { u0: c[0] - r, v0: c[1] - r, u1: c[0] + r, v1: c[1] + r }, circle: { c, r }, of: src.name };
}

/* ---------- sheets and title blocks ---------- */
const SHEETS = { A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594], A0: [1189, 841] };
const SCALES = [50, 20, 10, 5, 2, 1, 1 / 2, 1 / 5, 1 / 10, 1 / 20, 1 / 50, 1 / 100, 1 / 200, 1 / 500, 1 / 1000];
const scaleText = s => s >= 1 ? `${+s.toFixed(3)}:1` : `1:${+(1 / s).toFixed(3)}`;
const TB_W = 180, TB_H = 36;
// border, frame and an ISO 7200 style title block, in paper mm with the origin at the sheet's lower left.
// info: { title, number, rev, material, by, checked, date, scale, projection }. Labels are 2.5 mm high, values
// 3.5 mm (the title 5 mm), the least ISO 3098 lettering. Every entity is tagged tb so retitle() can replace them.
function titleBlock(sheet, info = {}) {
  const [W, H] = SHEETS[sheet] || SHEETS.A3, ents = [];
  const L = (x0, y0, x1, y1, layer = 'sheet') => ents.push({ t: 'line', a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, layer });
  const Tx = (x, y, s, h) => ents.push({ t: 'text', p: { x, y }, s: String(s), h, rot: 0, layer: 'sheet' });
  ents.push({ t: 'poly', pts: [{ x: 20, y: 10 }, { x: W - 10, y: 10 }, { x: W - 10, y: H - 10 }, { x: 20, y: H - 10 }], closed: true, layer: 'sheet' });
  // centring marks at the middle of each side
  L(W / 2, 0, W / 2, 10); L(W / 2, H - 10, W / 2, H); L(0, H / 2, 20, H / 2); L(W - 10, H / 2, W, H / 2);
  const x0 = W - 10 - TB_W, y0 = 10, x1 = W - 10, y1 = y0 + TB_H;
  ents.push({ t: 'poly', pts: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], closed: true, layer: 'sheet' });
  const r1 = y0 + 12, r2 = y0 + 24;                               // three rows of 12 mm
  L(x0, r1, x1, r1); L(x0, r2, x1, r2);
  const cA = x0 + 60, cB = x0 + 110, cC = x0 + 145;
  L(cA, y0, cA, r2); L(cB, y0, cB, y1); L(cC, y0, cC, y1);
  // a value longer than its cell is lettered smaller to fit, down to 2.5 mm (a character is about 0.6 of its height wide)
  const field = (x, y, w, label, value, h = 3.5) => { const s = String(value); Tx(x + 1.5, y + 8.7, label, 2.5); Tx(x + 1.5, y + 2, s, Math.max(2.5, Math.min(h, (w - 3) / (0.6 * Math.max(1, s.length))))); };
  field(x0, r2, cB - x0, 'Title', info.title || 'Untitled', 5);
  field(cB, r2, cC - cB, 'Scale', info.scale || '1:1');
  field(cC, r2, x1 - cC, 'Sheet', `${sheet} · 1/1`);
  field(x0, r1, cA - x0, 'Material', info.material || '—');
  field(cA, r1, cB - cA, 'Drawn by', info.by || '—');
  field(cB, r1, cC - cB, 'Date', info.date || '—');
  field(cC, r1, x1 - cC, 'Revision', info.rev || '—');
  field(x0, y0, cA - x0, 'Drawing number', info.number || '—');
  field(cA, y0, cB - cA, 'Checked by', info.checked || '—');
  field(cB, y0, cC - cB, 'Projection', info.projection === 'third' ? 'Third angle' : 'First angle');
  field(cC, y0, x1 - cC, 'Units · tolerances', 'mm · ISO 2768-m', 2.5);
  for (const e of ents) e.tb = true;
  return { ents, frame: { x0: 20, y0: 10, x1: W - 10, y1: H - 10 }, block: { x0, y0, x1, y1 }, W, H };
}

/* ---------- the drawing ---------- */
const LAYERS = [
  { key: 'visible', name: 'Visible edges', color: 'ink', lt: 'cont' },
  { key: 'hidden', name: 'Hidden edges', color: '#c4880f', lt: 'hidden' },
  { key: 'center', name: 'Center', color: '#d64545', lt: 'center' },
  { key: 'hatch', name: 'Section hatch', color: '#5b6b7c', lt: 'cont' },
  { key: 'dims', name: 'Dimensions', color: '#16a08e', lt: 'cont' },
  { key: 'labels', name: 'View labels', color: 'ink', lt: 'cont' },
  { key: 'sheet', name: 'Sheet', color: '#8896a5', lt: 'cont' },
  { key: 'annot', name: 'Annotations', color: '#16a08e', lt: 'cont' },
  { key: 'bom', name: 'Parts list', color: 'ink', lt: 'cont' },
];
const LABEL = { front: 'FRONT VIEW', top: 'TOP VIEW', side: 'SIDE VIEW', iso: 'ISOMETRIC VIEW', back: 'BACK VIEW', bottom: 'BOTTOM VIEW' };
const r3 = v => Math.round(v * 1000) / 1000;

/* ---------- break views ---------- */
// a long part drawn shorter: what lies between a and b along one view axis is taken out, leaving a gap g
function breakSegs(segs, ax, a, b, g) {
  const i = ax === 'u' ? 0 : 1, sh = b - a - g, out = [];
  for (const s of segs) {
    const p = s[i], q = s[i + 2], cut = (t0, t1) => { const lo = Math.min(p, q), hi = Math.max(p, q); if (hi - lo < 1e-12) return (p >= t0 && p <= t1) ? s.slice() : null; const f = x => (x - p) / (q - p); let u0 = f(Math.max(lo, t0)), u1 = f(Math.min(hi, t1)); if (u0 > u1) [u0, u1] = [u1, u0]; u0 = Math.max(0, u0); u1 = Math.min(1, u1); if (u1 - u0 < 1e-9) return null; return [s[0] + (s[2] - s[0]) * u0, s[1] + (s[3] - s[1]) * u0, s[0] + (s[2] - s[0]) * u1, s[1] + (s[3] - s[1]) * u1]; };
    const left = cut(-Infinity, a), right = cut(b, Infinity);
    if (left) out.push(left);
    if (right) { right[i] -= sh; right[i + 2] -= sh; out.push(right); }
  }
  return out;
}
function breakLoop(L, ax, a, b, g) {
  const i = ax === 'u' ? 0 : 1, sh = b - a - g;
  const clip = (P, keep) => { const out = []; for (let k = 0; k < P.length; k++) { const A = P[k], B = P[(k + 1) % P.length], ia = keep(A[i]), ib = keep(B[i]); if (ia) out.push(A); if (ia !== ib) { const lim = ia ? (A[i] <= a ? a : b) : (B[i] <= a ? a : b), t = (lim - A[i]) / (B[i] - A[i]); out.push([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t]); } } return out; };
  const left = clip(L, x => x <= a), right = clip(L, x => x >= b).map(p => { const q = p.slice(); q[i] -= sh; return q; });
  return [left, right].filter(P => P.length >= 3);
}
function applyBreaks(v, breaks) {
  v.breaks = [];
  for (const br of breaks || []) {
    const ax = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }[String(br.axis || 'x').toLowerCase()]; if (!ax || !(br.b > br.a)) continue;
    const du = dot(ax, v.basis.u), dv = dot(ax, v.basis.v), along = Math.abs(du) > 0.999 ? 'u' : Math.abs(dv) > 0.999 ? 'v' : null; if (!along) continue;
    const sg = along === 'u' ? du : dv; let a = br.a * sg, b = br.b * sg; if (a > b) [a, b] = [b, a];
    const lo = along === 'u' ? v.bbox.u0 : v.bbox.v0, hi = along === 'u' ? v.bbox.u1 : v.bbox.v1; a = Math.max(a, lo); b = Math.min(b, hi); if (b - a < 1e-6) continue;
    const g = Math.min((b - a) * 0.5, Math.max(1e-3, (hi - lo) * 0.04));
    v.vis = breakSegs(v.vis, along, a, b, g); v.hid = breakSegs(v.hid, along, a, b, g);
    v.hatch = v.hatch.map(r => ({ loops: r.loops.flatMap(L => breakLoop(L, along, a, b, g)) })).flatMap(r => regions(r.loops));
    if (along === 'u') v.bbox.u1 -= b - a - g; else v.bbox.v1 -= b - a - g;
    v.breaks.push({ axis: along, a, b, g });
  }
}
// a view point back to where it is on the unbroken part
function unbreak(v, u, w) { for (const b of v.breaks || []) { if (b.axis === 'u' && u > b.a + b.g) u += b.b - b.a - b.g; if (b.axis === 'v' && w > b.a + b.g) w += b.b - b.a - b.g; } return [u, w]; }

// every view the options ask for, in model coordinates
function computeViews(M, o) {
  const want = o.views || ['front', 'top', 'side', 'iso'], out = {};
  const sideDir = o.projection === 'third' ? DIRS.right : DIRS.left;
  for (const n of want) out[n] = makeView(M, n, { dir: n === 'side' ? sideDir : DIRS[n], angle: o.angle });
  if (o.section !== false) {
    out.section = makeSection(M, 'section', { dir: DIRS.front, angle: o.angle, at: o.sectionAt });
  }
  if (o.detail !== false) {
    const src = out[(o.detail && o.detail.of) || (out.top ? 'top' : 'front')];
    if (src) {
      let c, r;
      if (o.detail && o.detail.c) { c = o.detail.c; r = o.detail.r; }
      else {
        // around the smallest round feature, or else a corner
        const circles = chainSegs(src.vis, src.bbox && (Math.hypot(src.bbox.u1 - src.bbox.u0, src.bbox.v1 - src.bbox.v0) * 1e-4)).filter(x => x.t === 'circle');
        const sm = circles.sort((a, b) => a.r - b.r)[0], b = src.bbox, sz = Math.max(b.u1 - b.u0, b.v1 - b.v0);
        if (sm && sm.r < sz * 0.3) { c = sm.c; r = Math.min(sm.r * 1.8, sz * 0.3); } else { c = [b.u0, b.v0]; r = sz * 0.18; }
      }
      out.detail = makeDetail(src, 'detail', c, r);
    }
  }
  if (o.breaks && o.breaks.length) for (const [n, v] of Object.entries(out)) if (n !== 'iso' && n !== 'detail') applyBreaks(v, o.breaks);
  return out;
}
// where each view goes on the sheet, and at which scale
function layout(views, o) {
  const tb = titleBlock(o.sheet), F = tb.frame, gap = 14, label = 9, TBH = TB_H + (o.extraH || 0);
  const first = o.projection !== 'third', kD = o.detailScale || 2;
  const grid = first ? [['front', 'side', 'iso'], ['top', 'section', 'detail']] : [['top', 'iso', 'detail'], ['front', 'side', 'section']];
  const cells = grid.map(row => row.map(n => views[n] ? n : null));
  const cols = [0, 1, 2].filter(c => cells.some(r => r[c])), rows = [0, 1].filter(r => cells[r].some(Boolean));
  const size = n => { const b = views[n].bbox, k = n === 'detail' ? kD : 1; return [(b.u1 - b.u0) * k, (b.v1 - b.v0) * k]; };
  const colW = cols.map(c => Math.max(0, ...rows.map(r => cells[r][c] ? size(cells[r][c])[0] : 0)));
  const rowH = rows.map(r => Math.max(0, ...cols.map(c => cells[r][c] ? size(cells[r][c])[1] : 0)));
  const availW = (F.x1 - F.x0) - gap * (cols.length + 1), availH = (F.y1 - F.y0) - TBH - gap * (rows.length + 1) - label * rows.length;
  const fit = Math.min(availW / Math.max(1e-9, colW.reduce((a, b) => a + b, 0)), availH / Math.max(1e-9, rowH.reduce((a, b) => a + b, 0)));
  const s = o.scale > 0 ? o.scale : (SCALES.find(x => x <= fit * 1.0000001) || SCALES[SCALES.length - 1]);
  // spread what is left over evenly between the views
  const exW = Math.max(0, (F.x1 - F.x0) - colW.reduce((a, b) => a + b * s, 0)) / (cols.length + 1);
  const exH = Math.max(0, (F.y1 - F.y0) - TBH - rowH.reduce((a, b) => a + b * s + label, 0)) / (rows.length + 1);
  const place = {};
  let x = F.x0 + exW;
  cols.forEach((c, ci) => {
    let y = F.y1 - exH;
    rows.forEach((r, ri) => {
      const n = cells[r][c];
      if (n) {
        const v = views[n], k = n === 'detail' ? kD : 1, ss = s * k, [w, h] = size(n);
        const cx = x + (colW[ci] * s - w * s) / 2, cy = y - (rowH[ri] * s - h * s) / 2 - h * s;
        place[n] = { s: ss, ox: cx - v.bbox.u0 * ss, oy: cy - v.bbox.v0 * ss, x0: cx, y0: cy, x1: cx + w * s, y1: cy + h * s };
      }
      y -= rowH[ri] * s + label + exH;
    });
    x += colW[ci] * s + exW;
  });
  return { s, place, tb };
}
// turn computed views into Planform 2D entities on the sheet
function toEnts(views, L, o) {
  const ents = [], circles = {}, verts = {};
  const P = (pl, u, v) => ({ x: r3(pl.ox + u * pl.s), y: r3(pl.oy + v * pl.s) });
  for (const [n, v] of Object.entries(views)) {
    const pl = L.place[n]; if (!pl) continue;
    const tol = Math.hypot(v.bbox.u1 - v.bbox.u0, v.bbox.v1 - v.bbox.v0) * 1e-4 || 1e-6;
    circles[n] = []; verts[n] = [];
    for (const [list, layer] of [[v.vis, 'visible'], [v.hid, 'hidden']]) {
      for (const g of chainSegs(list, tol)) {
        let e;
        if (g.t === 'line') { e = { t: 'line', a: P(pl, ...g.a), b: P(pl, ...g.b) }; verts[n].push(e.a, e.b); }
        else if (g.t === 'circle') { e = { t: 'circle', c: P(pl, ...g.c), r: r3(g.r * pl.s) }; if (layer === 'visible') circles[n].push(e); verts[n].push(e.c); }
        else if (g.t === 'arc') { e = { t: 'arc', c: P(pl, ...g.c), r: r3(g.r * pl.s), a0: g.a0, a1: g.a1 }; verts[n].push(e.c); }
        else { e = { t: 'poly', pts: g.pts.map(p => P(pl, ...p)), closed: g.closed }; verts[n].push(e.pts[0], e.pts[e.pts.length - 1]); }
        e.layer = layer; e.vw = n; ents.push(e);
      }
    }
    for (const reg of v.hatch) ents.push({ t: 'hatch', loops: reg.loops.map(Lp => Lp.map(p => P(pl, ...p))), ang: Math.PI / 4, sp: 2.5, layer: 'hatch', vw: n });
    for (const reg of v.hatch) for (const Lp of reg.loops) ents.push({ t: 'poly', pts: Lp.map(p => P(pl, ...p)), closed: true, layer: 'visible', vw: n });
    // centre marks on round features, except in the isometric view
    if (n !== 'iso') for (const c of circles[n]) {
      const k = c.r + 2;
      ents.push({ t: 'line', a: { x: r3(c.c.x - k), y: c.c.y }, b: { x: r3(c.c.x + k), y: c.c.y }, layer: 'center', vw: n });
      ents.push({ t: 'line', a: { x: c.c.x, y: r3(c.c.y - k) }, b: { x: c.c.x, y: r3(c.c.y + k) }, layer: 'center', vw: n });
    }
    // break lines: a zigzag across the view on each side of the gap
    for (const b of v.breaks || []) for (const at of [b.a, b.a + b.g]) {
      const lo = b.axis === 'u' ? v.bbox.v0 : v.bbox.u0, hi = b.axis === 'u' ? v.bbox.v1 : v.bbox.u1, ext = 2 / pl.s, mid = (lo + hi) / 2, z = 1.6 / pl.s;
      const pts = [[at, lo - ext], [at, mid - z * 1.5], [at + z, mid - z * 0.5], [at - z, mid + z * 0.5], [at, mid + z * 1.5], [at, hi + ext]];
      ents.push({ t: 'poly', pts: pts.map(([x, y]) => b.axis === 'u' ? P(pl, x, y) : P(pl, y, x)), closed: false, layer: 'visible', vw: n });
    }
    const lab = n === 'section' ? 'SECTION A-A' : n === 'detail' ? `DETAIL B (${scaleText(pl.s)})` : LABEL[n] || n.toUpperCase();
    ents.push({ t: 'text', p: { x: r3((pl.x0 + pl.x1) / 2 - lab.length * 0.6 * 3.5 / 2), y: r3(pl.y0 - 8) }, s: lab, h: 3.5, rot: 0, layer: 'labels', vw: n });
  }
  // the cutting plane on the top view, and the detail circle on its view
  const sec = views.section, top = L.place.top && views.top;
  if (sec && top) {
    const pl = L.place.top, vv = dotPlane(views.top.basis, sec.plane.o), b = views.top.bbox, ext = 6 / pl.s;
    const a = P(pl, b.u0 - ext, vv), z = P(pl, b.u1 + ext, vv);
    ents.push({ t: 'line', a, b: z, layer: 'center', vw: 'top' });
    ents.push({ t: 'text', p: { x: r3(a.x - 5), y: r3(a.y + 1) }, s: 'A', h: 5, rot: 0, layer: 'labels', vw: 'top' });
    ents.push({ t: 'text', p: { x: r3(z.x + 1.5), y: r3(z.y + 1) }, s: 'A', h: 5, rot: 0, layer: 'labels', vw: 'top' });
  }
  const det = views.detail;
  if (det && L.place[det.of]) {
    const pl = L.place[det.of], c = P(pl, ...det.circle.c);
    ents.push({ t: 'circle', c, r: r3(det.circle.r * pl.s), layer: 'center', vw: det.of });
    ents.push({ t: 'text', p: { x: r3(c.x + det.circle.r * pl.s * 0.75), y: r3(c.y + det.circle.r * pl.s * 0.75) }, s: 'B', h: 5, rot: 0, layer: 'labels', vw: det.of });
  }
  return { ents, circles, verts };
}
const dotPlane = (B, o) => dot(o, B.v);
// dimensions made from the model: overall sizes and hole diameters; they are rebuilt with the views
function autoDims(views, L, circles, o = {}) {
  const out = [], P = (pl, u, v) => ({ x: r3(pl.ox + u * pl.s), y: r3(pl.oy + v * pl.s) });
  const lin = (n, key, a, b, d) => {
    const pl = L.place[n], A = P(pl, ...a), B = P(pl, ...b), ta = unbreak(views[n], ...a), tb = unbreak(views[n], ...b);
    const paper = Math.hypot(B.x - A.x, B.y - A.y) || 1, real = Math.hypot(tb[0] - ta[0], tb[1] - ta[1]);
    out.push({ t: 'dim', a: A, b: B, d, k: views[n].breaks && views[n].breaks.length ? real / paper : 1 / pl.s, layer: 'dims', vw: n, auto: key });
  };
  const f = views.front && L.place.front, t = views.top && L.place.top, sd = views.side && L.place.side;
  if (f) { const b = views.front.bbox; lin('front', 'front-w', [b.u1, b.v0], [b.u0, b.v0], 10); lin('front', 'front-h', [b.u0, b.v0], [b.u0, b.v1], 10); }
  if (t) { const b = views.top.bbox; lin('top', 'top-d', [b.u1, b.v0], [b.u1, b.v1], -10); }
  else if (sd) { const b = views.side.bbox; lin('side', 'side-d', [b.u1, b.v0], [b.u0, b.v0], 10); }
  // automatic dimensions: hole positions from the lower left corner of the view (baseline style)
  if (o.autoDims === 'full') {
    const n = t ? 'top' : f ? 'front' : null, pl = n && L.place[n];
    if (pl && (circles[n] || []).length) {
      const b = views[n].bbox, cs = circles[n].map(c => [(c.c.x - pl.ox) / pl.s, (c.c.y - pl.oy) / pl.s]), tol = 1e-3 * Math.hypot(b.u1 - b.u0, b.v1 - b.v0);
      const xs = [...new Set(cs.map(c => c[0]))].sort((p, q) => p - q).filter((x, i, A) => (!i || x - A[i - 1] > tol) && x - b.u0 > tol && b.u1 - x > tol).slice(0, 5);
      const ys = [...new Set(cs.map(c => c[1]))].sort((p, q) => p - q).filter((y, i, A) => (!i || y - A[i - 1] > tol) && y - b.v0 > tol && b.v1 - y > tol).slice(0, 5);
      xs.forEach((x, i) => { const c = cs.find(q => Math.abs(q[0] - x) < tol); lin(n, `${n}-px-${i}`, [x, c[1]], [b.u0, c[1]], c[1] - b.v0 + 8 + 7 * i); });
      ys.forEach((y, i) => { const c = cs.find(q => Math.abs(q[1] - y) < tol); lin(n, `${n}-py-${i}`, [c[0], b.v0], [c[0], y], c[0] - b.u0 + 8 + 7 * i); });
    }
  }
  for (const n of ['top', 'front', 'side']) {
    const list = circles[n] || [], seen = [];
    for (const c of list.slice().sort((a, b) => b.r - a.r)) {
      if (seen.some(r => Math.abs(r - c.r) < 1e-3) || seen.length >= 4) continue; seen.push(c.r);
      const k = 1 / L.place[n].s, off = c.r + 9;
      out.push({ t: 'rdim', c: { x: c.c.x, y: c.c.y }, r: c.r, dia: true, p: { x: r3(c.c.x + off * 0.7071), y: r3(c.c.y + off * 0.7071) }, k, layer: 'dims', vw: n, auto: `${n}-dia-${seen.length}` });
    }
  }
  return out;
}

// a signature of a soup, to tell whether the part changed
function signature(soup) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < soup.length; i++) { const v = Math.round(soup[i] * 1000); h ^= v & 0xffff; h = Math.imul(h, 16777619) >>> 0; h ^= (v >>> 16) & 0xffff; h = Math.imul(h, 16777619) >>> 0; }
  return soup.length + ':' + h.toString(16);
}
const DEFAULTS = { sheet: 'A3', scale: 0, projection: 'first', views: ['front', 'top', 'side', 'iso'], section: true, detail: true, detailScale: 2, angle: 30 };

// soup -> { layers, ents, views } with layer keys (not ids yet) and the metadata a refresh needs
function generate(soup, options = {}) {
  const o = Object.assign({}, DEFAULTS, options);
  const M = buildMesh(soup);
  if (!M.T.length) throw new Error('The part has no triangles to draw.');
  const views = computeViews(M, o);
  const bom = o.bom && o.bom.rows && o.bom.rows.length ? o.bom : null, revs = Array.isArray(o.revs) ? o.revs : [];
  o.extraH = (bom && PA ? (bom.rows.length + 1) * 7 : 0) + (revs.length && PA ? (revs.length + 1) * 7 : 0);
  const L = layout(views, o);
  const g = toEnts(views, L, o);
  const extra = []; let balloonsPlaced = [];
  if (PA && (bom || revs.length)) {
    const x0 = L.tb.block.x0; let y = L.tb.block.y1;
    if (bom) {
      const t = PA.bomTable(bom, x0, y); y += t.h; for (const e of t.ents) extra.push(Object.assign(e, { vw: '#sheet' }));
      // balloons point at each part in the isometric view (or the front view)
      const n = views.iso ? 'iso' : views.front ? 'front' : null, pl = n && L.place[n];
      if (pl) {
        const B = views[n].basis, items = (bom.anchors || []).filter(a => a.p).map(a => ({ item: a.item, anchor: { x: pl.ox + dot(a.p, B.u) * pl.s, y: pl.oy + dot(a.p, B.v) * pl.s } }));
        const bl = PA.balloons(items, { x0: pl.x0, y0: pl.y0, x1: pl.x1, y1: pl.y1 });
        for (const e of bl.ents) extra.push(Object.assign(e, { vw: n })); balloonsPlaced = bl.placed;
      }
    }
    if (revs.length) { const t = PA.revTable(revs, x0, y); for (const e of t.ents) extra.push(Object.assign(e, { vw: '#sheet' })); }
  }
  const tb = titleBlock(o.sheet, tbInfo(o, L.s));
  for (const e of tb.ents) e.vw = '#sheet';
  const dims = o.dims === false ? [] : autoDims(views, L, g.circles, o);
  const meta = {
    source: o.source || null, sig: signature(soup), sheet: o.sheet, scale: L.s, projection: o.projection,
    opts: Object.assign({}, options, { name: o.name, material: o.material }),
    list: Object.entries(L.place).map(([n, pl]) => ({ name: n, s: pl.s, ox: pl.ox, oy: pl.oy, x0: pl.x0, y0: pl.y0, x1: pl.x1, y1: pl.y1, bbox: views[n].bbox,
      basis: { u: views[n].basis.u, v: views[n].basis.v, d: views[n].basis.d }, front: views[n].front || 0, breaks: views[n].breaks || [] })),
    balloons: balloonsPlaced,
    verts: Object.fromEntries(Object.entries(g.verts).map(([n, list]) => [n, list.map(p => [p.x, p.y])])),
  };
  delete meta.opts.extraH;
  return { ents: [...tb.ents, ...g.ents, ...extra, ...dims], meta, views };
}

/* ---------- Planform 2D documents ---------- */
function baseLayers() {
  return [
    { id: 1, name: '0', color: 'ink', vis: true, lt: 'cont' }, { id: 2, name: 'Outline', color: 'ink', vis: true, lt: 'cont' },
    { id: 3, name: 'Center', color: '#d64545', vis: true, lt: 'center' }, { id: 4, name: 'Dimensions', color: '#16a08e', vis: true, lt: 'cont' },
    { id: 5, name: 'Hidden', color: '#c4880f', vis: true, lt: 'hidden' }, { id: 6, name: 'Notes', color: 'ink', vis: true, lt: 'cont' },
  ];
}
// the layer id for each key, adding the layers a drawing lacks
function layerIds(layers) {
  const ids = {};
  for (const d of LAYERS) {
    let l = layers.find(x => x.name === d.name);
    if (!l) { l = { id: Math.max(0, ...layers.map(x => x.id)) + 1, name: d.name, color: d.color, vis: true, lt: d.lt }; layers.push(l); }
    ids[d.key] = l.id;
  }
  return ids;
}
// what goes in the title block, from the drawing's options and its scale
const TB_FIELDS = ['title', 'number', 'rev', 'material', 'by', 'checked', 'date'];
function tbInfo(o, s) {
  return { title: o.title || o.name, number: o.number, rev: o.rev, material: o.tbMaterial || o.material, by: o.by, checked: o.checked, date: o.date, scale: scaleText(s), projection: o.projection };
}
// fill in the title block of a drawing made from a part: info has any of TB_FIELDS. The fields are kept in
// doc.views.opts (so Refresh views keeps them) and the block is drawn again; nothing else on the sheet moves.
// A drawing made before blocks were tagged has its old block found by where it sits.
function retitle(doc, info) {
  const v = doc.views; if (!v || !v.sheet) throw new Error('Only a drawing made from a part has a title block to fill in.');
  const opts = Object.assign({}, v.opts || {});
  // a material typed here is kept apart from the part's own, which Refresh views brings in each time
  for (const k of TB_FIELDS) if (info[k] !== undefined) opts[k === 'material' ? 'tbMaterial' : k] = String(info[k]).trim();
  const tb = titleBlock(v.sheet, tbInfo(Object.assign({}, opts, { sheet: v.sheet, projection: v.projection }), v.scale)), B = tb.block;
  const pts = e => e.t === 'line' ? [e.a, e.b] : e.t === 'text' ? [e.p] : e.t === 'poly' ? e.pts : [];
  const inBlock = e => { const P = pts(e); return P.length && P.every(q => q.x >= B.x0 - 1e-6 && q.x <= B.x1 + 1e-6 && q.y >= B.y0 - 1e-6 && q.y <= B.y1 + 1e-6); };
  const sig = e => JSON.stringify([e.t, pts(e).map(q => [+q.x.toFixed(3), +q.y.toFixed(3)])]);
  const frame = new Set(tb.ents.filter(e => !inBlock(e)).map(sig));
  const keep = doc.ents.filter(e => !(e.tb || (e.vw === '#sheet' && (inBlock(e) || frame.has(sig(e))))));
  const layers = doc.layers.map(l => Object.assign({}, l)), ids = layerIds(layers);
  let nextId = Math.max(doc.nextId || 1, ...doc.ents.map(e => (e.id || 0) + 1));
  const made = tb.ents.map(e => Object.assign(e, { vw: '#sheet', id: nextId++, layer: ids[e.layer] }));
  return Object.assign({}, doc, { layers, ents: [...made, ...keep], nextId, views: Object.assign({}, v, { opts }) });
}
// a new drawing of a part
function makeDrawing(soup, options = {}) {
  const g = generate(soup, options), layers = baseLayers(), ids = layerIds(layers);
  let id = 1; const ents = g.ents.map(e => Object.assign(e, { id: id++, layer: ids[e.layer] }));
  return { app: 'planform-cad', version: 1, units: 'mm', layers, ents, curLayer: ids.visible, nextId: id, cons: [], nextCid: 1, views: g.meta };
}
// the view a paper point falls in
function viewAt(meta, p, pad = 4) {
  if (!meta || !meta.list) return null;
  return meta.list.find(v => p.x >= v.x0 - pad && p.x <= v.x1 + pad && p.y >= v.y0 - pad && p.y <= v.y1 + pad) || null;
}
// paper point <-> position in the view's model box (0..1), so a link survives a change of size or scale
const toNorm = (v, p) => { const b = v.bbox, u = (p.x - v.ox) / v.s, w = (p.y - v.oy) / v.s; return [(u - b.u0) / ((b.u1 - b.u0) || 1), (w - b.v0) / ((b.v1 - b.v0) || 1)]; };
const fromNorm = (v, n) => { const b = v.bbox; return { x: v.ox + (b.u0 + n[0] * (b.u1 - b.u0)) * v.s, y: v.oy + (b.v0 + n[1] * (b.v1 - b.v0)) * v.s }; };
// model length per paper length between two paper points of a view (1 / scale, unless a break lies between)
function kBetween(v, a, b) {
  if (!v.breaks || !v.breaks.length) return 1 / v.s;
  const m = p => unbreak(v, (p.x - v.ox) / v.s, (p.y - v.oy) / v.s), A = m(a), B = m(b), paper = Math.hypot(b.x - a.x, b.y - a.y);
  return paper > 1e-9 ? Math.hypot(B[0] - A[0], B[1] - A[1]) / paper : 1 / v.s;
}
// tie a dimension the user drew to the view under it: it then reads model sizes and follows the model
function linkDim(meta, e) {
  if (!meta || !e) return e;
  if (e.t === 'dim') {
    const v = viewAt(meta, e.a), w = viewAt(meta, e.b); if (!v || v !== w) return e;
    e.k = kBetween(v, e.a, e.b); e.link = { vw: v.name, a: toNorm(v, e.a), b: toNorm(v, e.b) };
  } else if (e.t === 'rdim') {
    const v = viewAt(meta, e.c); if (!v) return e;
    e.k = 1 / v.s; e.link = { vw: v.name, c: toNorm(v, e.c), p: [e.p.x - e.c.x, e.p.y - e.c.y] };
  }
  return e;
}
function nearest(list, p, tol) { let best = null, bd = tol; for (const q of list || []) { const d = Math.hypot(q[0] - p.x, q[1] - p.y); if (d < bd) { bd = d; best = q; } } return best; }
// rebuild the views of a drawing from the part as it is now; what the user added stays, linked dimensions follow
function refresh(doc, soup, options) {
  const meta = doc.views || {}, opts = Object.assign({}, meta.opts || {}, options || {}, { source: meta.source });
  const g = generate(soup, opts), layers = doc.layers.map(l => Object.assign({}, l)), ids = layerIds(layers);
  const oldAuto = new Map(doc.ents.filter(e => e.auto).map(e => [e.auto, e]));
  const keep = doc.ents.filter(e => !e.vw).map(e => JSON.parse(JSON.stringify(e)));
  let nextId = Math.max(doc.nextId || 1, ...keep.map(e => e.id + 1));
  const views = new Map(g.meta.list.map(v => [v.name, v]));
  let moved = 0;
  for (const e of keep) {
    if (!e.link) continue;
    const v = views.get(e.link.vw); if (!v) continue;
    const tol = 0.03 * Math.hypot(v.x1 - v.x0, v.y1 - v.y0) + 0.5, vs = g.meta.verts[v.name];
    const snap = n => { const p = fromNorm(v, n), q = nearest(vs, p, tol); return q ? { x: q[0], y: q[1] } : { x: r3(p.x), y: r3(p.y) }; };
    const before = JSON.stringify(e);
    if (e.t === 'dim') { e.a = snap(e.link.a); e.b = snap(e.link.b); }
    else if (e.t === 'rdim') {
      const p = fromNorm(v, e.link.c), list = doc.ents && g.ents.filter(x => x.t === 'circle' && x.vw === v.name && x.layer === 'visible');
      let best = null, bd = tol; for (const c of list) { const d = Math.hypot(c.c.x - p.x, c.c.y - p.y); if (d < bd) { bd = d; best = c; } }
      if (best) { e.c = { x: best.c.x, y: best.c.y }; e.r = best.r; } else e.c = { x: r3(p.x), y: r3(p.y) };
      e.p = { x: r3(e.c.x + e.link.p[0]), y: r3(e.c.y + e.link.p[1]) };
    }
    e.k = e.t === 'dim' ? kBetween(v, e.a, e.b) : 1 / v.s;
    if (JSON.stringify(e) !== before) moved++;
  }
  const made = g.ents.map(e => {
    if (e.auto && oldAuto.has(e.auto)) { const o = oldAuto.get(e.auto); if (e.t === 'dim' && typeof o.d === 'number') e.d = o.d; }
    return Object.assign(e, { id: nextId++, layer: ids[e.layer] });
  });
  const out = Object.assign({}, doc, { layers, ents: [...made, ...keep], nextId, views: g.meta });
  return { doc: out, changed: g.meta.sig !== meta.sig, moved };
}

/* ---------- faces, for projecting one into a sketch ---------- */
// flat faces of the part: neighbouring triangles in one plane
function planarFaces(soup, opts = {}) {
  const M = soup.V ? soup : buildMesh(soup), tol = M.diag * 1e-6, cosT = Math.cos((opts.angle || 0.5) * Math.PI / 180);
  const nbr = M.T.map(() => []);
  for (const e of M.edges) if (e.tris.length === 2) { nbr[e.tris[0]].push(e.tris[1]); nbr[e.tris[1]].push(e.tris[0]); }
  const seen = new Int32Array(M.T.length).fill(-1), faces = [];
  for (let t = 0; t < M.T.length; t++) {
    if (seen[t] >= 0) continue;
    const n = M.N[t], off = dot(M.V[M.T[t][0]], n), tris = [t], fi = faces.length; seen[t] = fi;
    for (let k = 0; k < tris.length; k++) for (const j of nbr[tris[k]]) {
      if (seen[j] >= 0 || dot(M.N[j], n) < cosT || Math.abs(dot(M.V[M.T[j][0]], n) - off) > tol * 10) continue;
      seen[j] = fi; tris.push(j);
    }
    let A = 0; for (const i of tris) { const [a, b, c] = M.T[i]; A += vlen(cross(sub(M.V[b], M.V[a]), sub(M.V[c], M.V[a]))) / 2; }
    faces.push({ n: n.map(x => Math.abs(x) < 1e-12 ? 0 : x), off, area: A, tris });
  }
  faces.sort((a, b) => b.area - a.area);
  faces.forEach((f, i) => { f.index = i; f.label = faceLabel(f); });
  return { mesh: M, faces };
}
function faceLabel(f) {
  const names = [['+X', [1, 0, 0], 'x'], ['−X', [-1, 0, 0], 'x'], ['+Y', [0, 1, 0], 'y'], ['−Y', [0, -1, 0], 'y'], ['+Z', [0, 0, 1], 'z'], ['−Z', [0, 0, -1], 'z']];
  const hit = names.find(([, d]) => dot(d, f.n) > 0.9999);
  const a = f.area >= 100 ? Math.round(f.area) : +f.area.toFixed(2);
  if (!hit) return `Slanted face, ${a} mm²`;
  const at = hit[2] === 'x' ? f.n[0] * f.off : hit[2] === 'y' ? f.n[1] * f.off : f.n[2] * f.off;
  return `Face facing ${hit[0]} at ${hit[2]} = ${+at.toFixed(3)}, ${a} mm²`;
}
// the outline of one flat face as sketch geometry, seen looking at the face (a +Z face gives x, y as they are)
function projectFace(soup, which, opts = {}) {
  const { mesh: M, faces } = soup && soup.faces ? soup : planarFaces(soup);
  const f = typeof which === 'number' ? faces[which] : which; if (!f) return [];
  const inFace = new Set(f.tris), B = basis([-f.n[0], -f.n[1], -f.n[2]]), segs = [];
  for (const e of M.edges) {
    const k = e.tris.filter(t => inFace.has(t)).length; if (k !== 1) continue;
    const p = project(B, M.V[e.a]), q = project(B, M.V[e.b]); segs.push([p[0], p[1], q[0], q[1]]);
  }
  const tol = M.diag * 1e-5, c = cleanSegs(segs, [], tol), out = [];
  for (const g of chainSegs(c.vis, tol)) {
    const R = v => r3(v), Q = p => ({ x: R(p[0]), y: R(p[1]) });
    if (g.t === 'line') out.push({ t: 'line', a: Q(g.a), b: Q(g.b) });
    else if (g.t === 'circle') out.push({ t: 'circle', c: Q(g.c), r: R(g.r) });
    else if (g.t === 'arc') out.push({ t: 'arc', c: Q(g.c), r: R(g.r), a0: g.a0, a1: g.a1 });
    else out.push({ t: 'poly', pts: g.pts.map(Q), closed: g.closed });
  }
  return out;
}
// a soup from the mesh chunks a part page sends ({ pos } per solid)
function soupOf(chunks) {
  let n = 0; for (const c of chunks || []) n += c.pos.length;
  const out = new Float32Array(n); let o = 0; for (const c of chunks || []) { out.set(c.pos, o); o += c.pos.length; }
  return out;
}

return { DIRS, SHEETS, SCALES, LAYERS, basis, buildMesh, viewEdges, makeView, makeSection, makeDetail, cleanSegs, chainSegs, regions,
  titleBlock, tbInfo, retitle, TB_FIELDS, scaleText, breakSegs, generate, makeDrawing, refresh, linkDim, viewAt, signature, planarFaces, projectFace, soupOf };
});
