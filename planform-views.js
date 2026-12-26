// Planform Views: 2D drawings made from a part's triangle mesh, in the spirit of FreeCAD's TechDraw.
// Front, top, side and isometric views with visible edges solid and hidden edges dashed (feature edges by
// dihedral angle plus silhouettes, visibility by a ray test against every triangle), section views with
// hatching, detail views, ISO title blocks for A4 to A0, and dimensions linked to the model that follow it
// when the drawing is refreshed. Also the planar faces of a part, for projecting one into a sketch.
// Input is a triangle soup: a flat array of x,y,z per vertex, three vertices per triangle, in mm.
// Output is a Planform 2D document ({ layers, ents, views }) in paper millimetres.
// Uses PlanformAnnot (tables, balloons), PlanformStandards (hole size names) and PlanformAutodim (every feature
// dimensioned) when loaded. Planform loads it as window.PlanformViews, node's tests with require().
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const m = factory(node ? require('./planform-annot.js') : root.PlanformAnnot, node ? require('./planform-standards.js') : root.PlanformStandards,
    node ? require('./planform-autodim.js') : root.PlanformAutodim, node ? require('./planform-fits.js') : root.PlanformFits);
  if (node) module.exports = m; else root.PlanformViews = m;
})(typeof self !== 'undefined' ? self : this, function (PA, PS, PAD, FT) {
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
// a view looking along d with the page's x along u (u is made square to d)
function basisU(d, u) {
  d = unit(d); u = sub(u, d.map(x => x * dot(u, d)));
  if (vlen(u) < 1e-9) return basis(d);
  u = unit(u); return { d, u, v: cross(u, d) };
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
// (a face seen edge-on, like a hole's wall from above, is neither towards nor away: meshes are single precision, so
// its normal is only good to about 1e-5)
const EDGE_ON = 1e-4;
function viewEdges(M, d, angle = 30) {
  const cosT = Math.cos((angle + 1e-6) * Math.PI / 180), out = [], sil = [];
  for (const e of M.edges) {
    if (e.tris.length !== 2) { out.push(e); continue; }
    const n1 = M.N[e.tris[0]], n2 = M.N[e.tris[1]];
    if (dot(n1, n2) < cosT) { out.push(e); continue; }
    const s1 = dot(n1, d), s2 = dot(n2, d);
    if ((s1 < -EDGE_ON && s2 > EDGE_ON) || (s1 > EDGE_ON && s2 < -EDGE_ON)) sil.push(e);
  }
  return sil.length ? out.concat(offEdges(M, d, sil, out)) : out;
}
// The kernel's meshes put a round wall's triangles across the curve, so seen end-on they lean a little either way and
// their outline zigzags along the rim. The outlines that do not lie on a sharp edge as seen (to 0.2 % of the part).
function offEdges(M, d, sil, sharp) {
  const B = basis(d), tol = M.diag * 2e-3, cell = M.diag / 64, grid = new Map(), at = i => { const p = M.V[i]; return [dot(p, B.u), dot(p, B.v)]; }, key = (x, y) => x * 4096 + y, ix = v => Math.floor(v / cell);
  for (const e of sharp) {
    const a = at(e.a), b = at(e.b), n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / cell)), seg = [a, b], put = new Set();
    for (let i = 0; i <= n; i++) { const x = a[0] + (b[0] - a[0]) * i / n, y = a[1] + (b[1] - a[1]) * i / n; for (let p = -1; p <= 1; p++) for (let q = -1; q <= 1; q++) put.add(key(ix(x) + p, ix(y) + q)); }
    for (const k of put) { const L = grid.get(k); if (L) L.push(seg); else grid.set(k, [seg]); }
  }
  const on = (x, y) => (grid.get(key(ix(x), ix(y))) || []).some(([a, b]) => { const ux = b[0] - a[0], uy = b[1] - a[1], l = ux * ux + uy * uy, t = l ? Math.max(0, Math.min(1, ((x - a[0]) * ux + (y - a[1]) * uy) / l)) : 0; return Math.hypot(x - a[0] - ux * t, y - a[1] - uy * t) < tol; });
  return sil.filter(e => { const a = at(e.a), b = at(e.b); return ![0, 0.25, 0.5, 0.75, 1].every(t => on(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)); });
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
  // points the modeller left along a straight facet of a rim say nothing about its curve, and their rounding can turn
  // either way: judge the shape by its corners
  const corner = (p, q, r) => { const ux = q[0] - p[0], uy = q[1] - p[1], vx = r[0] - q[0], vy = r[1] - q[1]; return Math.abs(ux * vy - uy * vx) > 1e-3 * Math.hypot(ux, uy) * Math.hypot(vx, vy); };
  const K = P2.filter((p, i) => (!closed && (i === 0 || i === P2.length - 1)) || corner(P2[(i + P2.length - 1) % P2.length], p, P2[(i + 1) % P2.length]));
  if (K.length < P2.length && K.length >= (closed ? 6 : 4)) { const g = classify(closed ? [...K, K[0]] : K, tol); if (g.t !== 'poly') return g; }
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
  const B = opts.B || basis(opts.dir || DIRS[name]);
  const r = visibility(M, B, viewEdges(M, B.d, opts.angle));
  const c = cleanSegs(r.vis, r.hid, M.diag * 1e-5);
  const box = bboxOf([c.vis, c.hid], M.V.map(p => project(B, p)));
  const front = Math.max(...M.V.map(p => -dot(p, B.d)));
  return { name, basis: B, vis: c.vis, hid: c.hid, hatch: [], bbox: box, front };
}
// a section through the point o, looking along the view's direction; the material in front is taken away
function makeSection(M, name, opts = {}) {
  const B = opts.B || basis(opts.dir || DIRS.front);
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

/* ---------- views and cuts the user places ---------- */
// auxiliary views, removed and revolved sections, broken-out sections and crops. Their edges, lines and loops are
// given in the parent view's coordinates (model mm along its u and v, the part unbroken), so they hold however the
// drawing is scaled or laid out; viewPoint() turns a paper point into them.
const cr2 = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const unit2 = (a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy); if (!(L > 1e-12)) throw new Error('Pick two different points.'); return [dx / L, dy / L]; };
const loopSegs = L => L.map((p, i) => { const q = L[(i + 1) % L.length]; return [p[0], p[1], q[0], q[1]]; });
// the pieces of each segment inside (or outside) a closed polygon, whatever its shape
function segPolyClip(segs, poly, inside) {
  const out = [], n = poly.length;
  for (const s of segs) {
    const dx = s[2] - s[0], dy = s[3] - s[1], ts = [0, 1];
    for (let i = 0; i < n; i++) {
      const a = poly[i], b = poly[(i + 1) % n], ex = b[0] - a[0], ey = b[1] - a[1], den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-15) continue;
      const t = ((a[0] - s[0]) * ey - (a[1] - s[1]) * ex) / den, w = ((a[0] - s[0]) * dy - (a[1] - s[1]) * dx) / den;
      if (t > 0 && t < 1 && w >= -1e-12 && w <= 1 + 1e-12) ts.push(t);
    }
    ts.sort((p, q) => p - q);
    for (let k = 0; k + 1 < ts.length; k++) {
      const t0 = ts[k], t1 = ts[k + 1]; if (t1 - t0 < 1e-9) continue;
      const m = (t0 + t1) / 2;
      if (inPoly(s[0] + dx * m, s[1] + dy * m, poly) === inside) out.push([s[0] + dx * t0, s[1] + dy * t0, s[0] + dx * t1, s[1] + dy * t1]);
    }
  }
  return out;
}
// ear clipping: a simple polygon as triangles, each counter-clockwise
function triangulate(P) {
  const idx = P.map((_, i) => i); if (area(P) < 0) idx.reverse();
  const tris = [], eps = 1e-12;
  for (let guard = 0; idx.length > 3 && guard < 100000; guard++) {
    let cut = -1;
    for (let i = 0; i < idx.length && cut < 0; i++) {
      const A = P[idx[(i + idx.length - 1) % idx.length]], B = P[idx[i]], C = P[idx[(i + 1) % idx.length]];
      if (cr2(A, B, C) <= eps) continue;
      if (idx.some(j => { const Q = P[j]; return Q !== A && Q !== B && Q !== C && cr2(A, B, Q) >= 0 && cr2(B, C, Q) >= 0 && cr2(C, A, Q) >= 0; })) continue;
      tris.push([A, B, C]); cut = i;
    }
    if (cut < 0) { // only flat or reflex corners left: drop a flat one, or give up
      const k = idx.findIndex((_, i) => Math.abs(cr2(P[idx[(i + idx.length - 1) % idx.length]], P[idx[i]], P[idx[(i + 1) % idx.length]])) <= eps);
      if (k < 0) break; idx.splice(k, 1); continue;
    }
    idx.splice(cut, 1);
  }
  if (idx.length === 3 && cr2(P[idx[0]], P[idx[1]], P[idx[2]]) > eps) tris.push(idx.map(i => P[i]));
  return tris;
}
// Sutherland–Hodgman: a polygon cut down to a convex counter-clockwise one
function clipConvex(S, C) {
  let out = S;
  for (let i = 0; i < C.length && out.length; i++) {
    const a = C[i], b = C[(i + 1) % C.length], src = out; out = [];
    for (let k = 0; k < src.length; k++) {
      const P = src[k], Q = src[(k + 1) % src.length], dp = cr2(a, b, P), dq = cr2(a, b, Q);
      if (dp >= 0) out.push(P);
      if ((dp >= 0) !== (dq >= 0)) { const t = dp / (dp - dq); out.push([P[0] + (Q[0] - P[0]) * t, P[1] + (Q[1] - P[1]) * t]); }
    }
  }
  return out;
}
// the hatch loops of a region where they lie inside poly, as pieces that fill even-odd (pieces of one triangle of
// poly never overlap pieces of another, and holes keep cancelling their outline inside each triangle)
function hatchIn(loops, poly) {
  const out = [];
  for (const T of triangulate(poly)) for (const L of loops) { const c = clipConvex(L, T); if (c.length >= 3 && Math.abs(area(c)) > 1e-12) out.push(c); }
  return out;
}
const tolOf = v => Math.hypot(v.bbox.u1 - v.bbox.u0, v.bbox.v1 - v.bbox.v0) * 1e-5 || 1e-6;
// a hatched region drawn without its outline: the outline goes into the view's edges, clipped as asked
function bareRegion(v, r, poly, inside) {
  if (!r.bare) v.vis = v.vis.concat(poly ? segPolyClip(r.loops.flatMap(loopSegs), poly, inside) : r.loops.flatMap(loopSegs));
  else if (poly && r.edges) v.vis = v.vis.concat(segPolyClip(r.edges, poly, inside));
  return { loops: inside ? hatchIn(r.loops, poly) : r.loops.concat(hatchIn(r.loops, poly)), bare: true };
}
// CROP: only what lies inside the loop is kept
function cropView(v, loop) {
  const h = v.hatch; v.hatch = [];
  v.vis = segPolyClip(v.vis, loop, true); v.hid = segPolyClip(v.hid, loop, true); v.thin = segPolyClip(v.thin || [], loop, true);
  for (const r of h) v.hatch.push(bareRegion(v, r, loop, true));
  const c = cleanSegs(v.vis, v.hid, tolOf(v)); v.vis = c.vis; v.hid = c.hid;
  const b = bboxOf([], loop);
  v.bbox = { u0: Math.max(v.bbox.u0, b.u0), v0: Math.max(v.bbox.v0, b.v0), u1: Math.min(v.bbox.u1, b.u1), v1: Math.min(v.bbox.v1, b.v1) };
  v.crop = loop;
}
// BROKEN-OUT SECTION: inside the loop the part is cut away to `depth` below its nearest point, and what the cut
// shows is drawn there, hatched; outside it the view is as it was. The loop's edge is a narrow line (ISO 128).
function brokenOut(M, v, spec, angle) {
  const R = spec.loop, depth = +spec.depth; if (!(depth > 0)) throw new Error('A broken-out section needs a depth more than 0.');
  const o = v.basis.d.map(x => x * (depth - v.front));
  const s = makeSection(M, v.name, { B: v.basis, at: o, angle });
  const h = v.hatch; v.hatch = [];
  v.vis = segPolyClip(v.vis, R, false); v.hid = segPolyClip(v.hid, R, false);
  for (const r of h) v.hatch.push(bareRegion(v, r, R, false));
  v.vis = v.vis.concat(segPolyClip(s.vis, R, true));
  for (const r of s.hatch) { v.vis = v.vis.concat(segPolyClip(r.loops.flatMap(loopSegs), R, true)); const l = hatchIn(r.loops, R); if (l.length) v.hatch.push({ loops: l, bare: true }); }
  const c = cleanSegs(v.vis, v.hid, tolOf(v)); v.vis = c.vis; v.hid = c.hid;
  v.thin = (v.thin || []).concat(loopSegs(R));
  return s.hatch.length;
}
// the cutting plane of a line drawn on a view: it holds the line and the view's direction
function cutPlane(P, line) {
  const B = P.basis, [L0, L1] = line, t2 = unit2(L0, L1), n2 = [-t2[1], t2[0]];
  const t3 = [0, 1, 2].map(i => t2[0] * B.u[i] + t2[1] * B.v[i]), n3 = [0, 1, 2].map(i => n2[0] * B.u[i] + n2[1] * B.v[i]);
  const o = [0, 1, 2].map(i => L0[0] * B.u[i] + L0[1] * B.v[i]);
  return { t2, n2, t3, n3, o, c: L0[0] * n2[0] + L0[1] * n2[1] };
}
// REVOLVED SECTION: the cross-section at the line, turned a quarter turn about it and drawn on the view itself.
// What the view shows inside it is taken out; its outline is a narrow line.
function revolvedSection(M, v, spec) {
  const K = cutPlane(v, spec.line), Bc = basisU(K.n3, K.t3);
  const loops = sectionLoops(M, K.o, Bc.d, Bc); if (!loops.length) return 0;
  let b0 = Infinity, b1 = -Infinity; for (const L of loops) for (const p of L) { b0 = Math.min(b0, p[1]); b1 = Math.max(b1, p[1]); }
  const bm = (b0 + b1) / 2, map = ([a, b]) => [K.t2[0] * a + K.n2[0] * (K.c + b - bm), K.t2[1] * a + K.n2[1] * (K.c + b - bm)];
  const rl = loops.map(L => L.map(map)), regs = regions(rl);
  for (const r of regs) { v.vis = segPolyClip(v.vis, r.loops[0], false); v.hid = segPolyClip(v.hid, r.loops[0], false); }
  for (const r of regs) v.hatch.push({ loops: r.loops, bare: true });
  v.thin = (v.thin || []).concat(rl.flatMap(loopSegs));
  return regs.length;
}
// REMOVED SECTION: the cross-section at a line drawn on a view, as a view of its own placed elsewhere on the sheet
// (only the cut face; `full` also draws what lies beyond it, as a section view does)
function removedSection(M, P, spec, name, angle) {
  const K = cutPlane(P, spec.line), d = spec.flip ? K.n3.map(x => -x) : K.n3, B = basisU(d, K.t3);
  if (spec.full) { const s = makeSection(M, name, { B, at: K.o, angle }); if (!s.hatch.length) return null; return Object.assign(s, { kind: 'removed', of: spec.of, line: spec.line, look: spec.flip ? -1 : 1 }); }
  const loops = sectionLoops(M, K.o, B.d, B); if (!loops.length) return null;
  return { name, basis: B, vis: [], hid: [], hatch: regions(loops), bbox: bboxOf([], loops.flat()), plane: { o: K.o, d: B.d }, front: -dot(K.o, B.d), kind: 'removed', of: spec.of, line: spec.line, look: spec.flip ? -1 : 1 };
}
// AUXILIARY VIEW: looking square on to an edge picked on a view (at the face it is the edge of, from outside the
// part), or straight at a face (its outward normal), or along any direction
function auxView(M, views, spec, name, angle) {
  let B, side = 1;
  if (spec.face) B = basis(spec.face.map(x => -x));
  else if (spec.dir) B = basis(spec.dir);
  else {
    const P = views[spec.of]; if (!P || !spec.edge) return null;
    const K = cutPlane(P, spec.edge), pb = P.bbox, m = [(spec.edge[0][0] + spec.edge[1][0]) / 2, (spec.edge[0][1] + spec.edge[1][1]) / 2];
    side = (m[0] - (pb.u0 + pb.u1) / 2) * K.n2[0] + (m[1] - (pb.v0 + pb.v1) / 2) * K.n2[1] >= 0 ? 1 : -1;
    const t3 = K.t2[0] < -1e-9 || (Math.abs(K.t2[0]) <= 1e-9 && K.t2[1] < 0) ? K.t3.map(x => -x) : K.t3;
    B = basisU(K.n3.map(x => -side * x), t3);
  }
  return Object.assign(makeView(M, name, { B, angle }), { kind: 'aux', of: spec.of || null, edge: spec.edge || null, side });
}
// letters for views and sections the user adds: A and B are the section and the detail; I, O, Q, S, X, Z are skipped
const LETTERS = 'CDEFGHJKLMNPRTUVWY';
function letterFor(used) { for (let k = 0; ; k++) { const l = LETTERS[k % LETTERS.length] + (k >= LETTERS.length ? Math.floor(k / LETTERS.length) : ''); if (!used.has(l)) { used.add(l); return l; } } }
// a point of a view in unbroken coordinates -> where the drawing shows it
function toBroken(v, u, w) {
  let du = 0, dw = 0;
  for (const b of v.breaks || []) {
    const oa = b.oa != null ? b.oa : b.a, ob = oa + (b.b - b.a), x = b.axis === 'u' ? u : w;
    const d = x >= ob ? b.sh : x > oa ? (x - oa) - (x - oa) * b.g / (ob - oa) : 0;
    if (b.axis === 'u') du += d; else dw += d;
  }
  return [u - du, w - dw];
}

/* ---------- holes, for hole tables ---------- */
// the whole circles a view draws: circles, and arcs about one centre that together go all the way round (a rim
// can come out in pieces where an edge below it shows through), each as the circle of its longest arc
function roundOf(chains, tol) {
  const out = chains.filter(g => g.t === 'circle').map(g => ({ t: 'circle', c: g.c, r: g.r })), sets = [];
  for (const a of chains.filter(g => g.t === 'arc')) {
    const sw = ((a.a1 - a.a0) % TAU + TAU) % TAU || TAU;
    const S = sets.find(q => Math.hypot(q.c[0] - a.c[0], q.c[1] - a.c[1]) < Math.max(tol * 20, a.r * 0.06) && Math.abs(q.r - a.r) < Math.max(tol * 20, a.r * 0.08));
    if (S) { S.list.push([a, sw]); if (sw > S.sw) Object.assign(S, { c: a.c, r: a.r, sw }); } else sets.push({ c: a.c, r: a.r, sw, list: [[a, sw]] });
  }
  for (const S of sets) {
    // how much of the way round the arcs go, on a compass of 72 points
    const hit = new Array(72).fill(false);
    for (const [a, sw] of S.list) for (let k = 0; k < 72; k++) { const t = ((k + 0.5) * TAU / 72 - a.a0 + TAU * 2) % TAU; if (t <= sw + 1e-9) hit[k] = true; }
    if (hit.filter(Boolean).length >= 70 && !out.some(c => Math.hypot(c.c[0] - S.c[0], c.c[1] - S.c[1]) < S.r * 0.05 && Math.abs(c.r - S.r) < S.r * 0.05)) out.push({ t: 'circle', c: S.c, r: S.r, pieces: S.list.length });
  }
  return out;
}
// The round holes a view looks straight into, found on the part itself: each full circle the view draws is
// checked against the triangles round it. Walls square to the view and facing the axis make a hole (facing
// away, a boss, which is left out); a wider wall at the mouth is a counterbore, a cone a countersink. A hole is
// THRU when nothing of the part lies on its axis. Returns [{ c: [u, v], d, depth, thru, cbore, csink }] in mm.
// the centre of points round a circle (least squares, about their mean) and the distance to the farthest
function ringFit(pts) {
  if (pts.length < 6) return null;
  let mx = 0, my = 0; for (const p of pts) { mx += p[0]; my += p[1]; } mx /= pts.length; my /= pts.length;
  let suu = 0, svv = 0, suv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
  for (const p of pts) { const u = p[0] - mx, w = p[1] - my; suu += u * u; svv += w * w; suv += u * w; suuu += u * u * u; svvv += w * w * w; suvv += u * w * w; svuu += w * u * u; }
  const det = suu * svv - suv * suv; if (Math.abs(det) < 1e-12) return null;
  const a = (suuu + suvv) / 2, b = (svvv + svuu) / 2, cu = mx + (a * svv - b * suv) / det, cv = my + (b * suu - a * suv) / det;
  let r = 0; for (const p of pts) r = Math.max(r, Math.hypot(p[0] - cu, p[1] - cv));
  return { cu, cv, r };
}
function findHoles(M, v) {
  const B = v.basis, P = M.V.map(p => project(B, p)), tolV = Math.hypot(v.bbox.u1 - v.bbox.u0, v.bbox.v1 - v.bbox.v0) * 1e-4 || 1e-6;
  const circles = (v.round || roundOf(chainSegs(v.vis, tolV), tolV)).slice().sort((a, b) => a.r - b.r);
  const groups = [];
  for (const c of circles) {
    const g = groups.find(G => Math.hypot(G.c[0] - c.c[0], G.c[1] - c.c[1]) < Math.max(tolV * 20, c.r * 0.01)); if (g) g.rs.push(c.r); else groups.push({ c: c.c, rs: [c.r] });
  }
  const out = [];
  for (const G of groups) {
    // walls square to the view at one distance from the axis make rings; cones round it make countersinks
    const [cu, cv] = G.c, r0 = G.rs[0], rings = [];
    let cone = null;
    M.T.forEach((t, k) => {
      const rd = t.map(i => Math.hypot(P[i][0] - cu, P[i][1] - cv)), lo = Math.min(...rd), hi = Math.max(...rd);
      if (hi > Math.max(4 * r0, r0 + 50)) return;
      const nd = Math.abs(dot(M.N[k], B.d)), ws = t.map(i => P[i][2]);
      const gu = (P[t[0]][0] + P[t[1]][0] + P[t[2]][0]) / 3 - cu, gv = (P[t[0]][1] + P[t[1]][1] + P[t[2]][1]) / 3 - cv;
      const nu = dot(M.N[k], B.u), nv = dot(M.N[k], B.v), gl = Math.hypot(gu, gv) || 1, radial = (nu * gu + nv * gv) / ((Math.hypot(nu, nv) || 1) * gl), inward = radial < 0;
      if (nd < 0.05) {
        // a wall of a ring round this axis faces straight to or from it
        const R = (lo + hi) / 2, tr = Math.max(tolV * 20, R * 0.01); if (hi - lo > tr || R < r0 - tr || Math.abs(radial) < 0.95) return;
        let ring = rings.find(x => Math.abs(x.r - R) < tr); if (!ring) rings.push(ring = { r: R, hi: 0, top: -Infinity, bot: Infinity, inward: 0, outward: 0, round: new Set(), pts: [] });
        ring.hi = Math.max(ring.hi, hi); ring.top = Math.max(ring.top, ...ws); for (const i of t) ring.pts.push(P[i]); ring.bot = Math.min(ring.bot, ...ws); if (inward) ring.inward++; else ring.outward++;
        ring.round.add(Math.floor((Math.atan2(gv, gu) + Math.PI) / (2 * Math.PI) * 12) % 12);
      } else if (nd > 0.1 && nd < 0.99 && inward && lo >= r0 - Math.max(tolV * 20, r0 * 0.02)) {
        if (!cone) cone = { top: -Infinity, R: 0, n: 0, s: 0 }; cone.top = Math.max(cone.top, ...ws); cone.R = Math.max(cone.R, hi); cone.n++; cone.s += nd;
      }
    });
    // a ring's centre and size from its own corners: the circle through them, as far out as the farthest corner
    // (the corners of a faceted hole lie on its circle; a mesh cut by booleans adds points on the chords)
    for (const x of rings) { const f = ringFit(x.pts); if (f) Object.assign(x, f); else x.r = x.hi; }
    rings.sort((a, b) => a.r - b.r);
    // only walls that go all the way round count (11 of the 12 points of a compass, so 12-sided holes and up)
    for (const x of rings) x.wall = x.inward > x.outward && x.round.size >= 11 ? x : null;
    const drill = rings.find(x => x.wall); if (!drill) continue;
    const mouth = Math.max(cone ? cone.top : -Infinity, ...rings.filter(x => x.wall).map(x => x.wall.top));
    // anything of the part on the axis below the mouth (a floor, a drill point) means the hole stops
    let floor = false;
    M.T.forEach((t, k) => {
      if (floor || Math.abs(dot(M.N[k], B.d)) < 0.05) return;
      const [A, Bq, C] = t.map(i => P[i]), den = (Bq[1] - C[1]) * (A[0] - C[0]) + (C[0] - Bq[0]) * (A[1] - C[1]); if (Math.abs(den) < 1e-12) return;
      const l1 = ((Bq[1] - C[1]) * (cu - C[0]) + (C[0] - Bq[0]) * (cv - C[1])) / den, l2 = ((C[1] - A[1]) * (cu - C[0]) + (A[0] - C[0]) * (cv - C[1])) / den, l3 = 1 - l1 - l2;
      if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) return;
      if (l1 * A[2] + l2 * Bq[2] + l3 * C[2] < mouth - tolV) floor = true;
    });
    const h = { c: [r3(drill.cu != null ? drill.cu : cu), r3(drill.cv != null ? drill.cv : cv)], d: r3(2 * drill.r), thru: !floor, depth: r3(mouth - drill.wall.bot), cbore: null, csink: null };
    for (const x of rings) if (x !== drill && x.r > drill.r && x.wall && x.wall.top >= mouth - tolV * 20) h.cbore = { d: r3(2 * x.r), depth: r3(x.wall.top - x.wall.bot) };
    if (cone && !h.cbore && cone.R > drill.r * 1.05) h.csink = { d: r3(2 * cone.R), angle: Math.round(2 * Math.asin(cone.s / cone.n) * 180 / Math.PI) };
    out.push(h);
  }
  return out;
}
const fmtMM = v => String(+(+v).toFixed(2));
// a hole's size as a hole table or callout gives it: Ø6.6 THRU, CBORE Ø11 × 6.4 (M6 clearance)
function holeSize(h, PS) {
  let s = `Ø${fmtMM(h.d)} ${h.thru ? 'THRU' : `× ${fmtMM(h.depth)} DEEP`}`;
  if (h.cbore) s += `, CBORE Ø${fmtMM(h.cbore.d)} × ${fmtMM(h.cbore.depth)}`;
  if (h.csink) s += `, CSK Ø${fmtMM(h.csink.d)} × ${h.csink.angle}°`;
  const m = PS && PS.sizeForHole ? PS.sizeForHole(h.d, 0.05) : null;
  if (m && m.fit !== 'nominal') s += ` (${m.size} ${m.fit === 'tap' ? 'tap drill' : 'clearance'})`;
  return s;
}
// the hole table of a view: holes tagged A1, A2... by size (one letter a size, the largest first), numbered along
// X then Y, measured from the origin (a point of the view, unbroken; the view's lower left corner if not given)
function holeTableData(M, views, spec, PS) {
  const v = views[spec.of]; if (!v) throw new Error(`the ${spec.of} view is not on the drawing`);
  const holes = findHoles(M, v), org = spec.origin || [v.box0 ? v.box0.u0 : v.bbox.u0, v.box0 ? v.box0.v0 : v.bbox.v0];
  const r2 = x => Math.round(x * 100) / 100 + 0;
  for (const h of holes) { h.size = holeSize(h, PS); h.x = r2(h.c[0] - org[0]); h.y = r2(h.c[1] - org[1]); }
  const sizes = [...new Set(holes.slice().sort((a, b) => b.d - a.d || (b.cbore ? 1 : 0) - (a.cbore ? 1 : 0)).map(h => h.size))];
  const tagL = i => String.fromCharCode(65 + (i % 26)) + (i >= 26 ? String.fromCharCode(65 + Math.floor(i / 26) - 1) : '');
  const rows = [];
  sizes.forEach((s, i) => holes.filter(h => h.size === s).sort((a, b) => a.x - b.x || a.y - b.y).forEach((h, k) => { h.tag = tagL(i) + (k + 1); rows.push(h); }));
  return { of: spec.of, origin: org, holes: rows };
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
  field(cC, y0, x1 - cC, 'Units · tolerances', info.units || 'mm · ISO 2768-m', 2.5);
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
  { key: 'thin', name: 'Thin lines', color: 'ink', lt: 'cont', lw: 0.25 },
  { key: 'tables', name: 'Tables', color: 'ink', lt: 'cont', lw: 0.25 },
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
// Several breaks may share an axis: overlapping ones are merged, and they are taken out from the far end first so
// each one's model position still holds when it is cut. Each break is kept where it ends up on the drawing (a, a + g
// are its two break lines there) with sh, the length it took out.
function applyBreaks(v, breaks) {
  v.breaks = [];
  const iv = { u: [], v: [] };
  for (const br of breaks || []) {
    const ax = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }[String(br.axis || 'x').toLowerCase()]; if (!ax || !(br.b > br.a)) continue;
    const du = dot(ax, v.basis.u), dv = dot(ax, v.basis.v), along = Math.abs(du) > 0.999 ? 'u' : Math.abs(dv) > 0.999 ? 'v' : null; if (!along) continue;
    const sg = along === 'u' ? du : dv; let a = br.a * sg, b = br.b * sg; if (a > b) [a, b] = [b, a];
    const lo = along === 'u' ? v.bbox.u0 : v.bbox.v0, hi = along === 'u' ? v.bbox.u1 : v.bbox.v1; a = Math.max(a, lo); b = Math.min(b, hi); if (b - a < 1e-6) continue;
    iv[along].push([a, b]);
  }
  for (const along of ['u', 'v']) {
    if (!iv[along].length) continue;
    const lo = along === 'u' ? v.bbox.u0 : v.bbox.v0, hi = along === 'u' ? v.bbox.u1 : v.bbox.v1;
    const list = mergeIv(iv[along], 0).map(([a, b]) => ({ a, b, g: Math.min((b - a) * 0.5, Math.max(1e-3, (hi - lo) * 0.04)) }));
    for (const { a, b, g } of list.slice().sort((p, q) => q.a - p.a)) {
      v.vis = breakSegs(v.vis, along, a, b, g); v.hid = breakSegs(v.hid, along, a, b, g);
      v.hatch = v.hatch.map(r => ({ loops: r.loops.flatMap(L => breakLoop(L, along, a, b, g)) })).flatMap(r => regions(r.loops));
      if (along === 'u') v.bbox.u1 -= b - a - g; else v.bbox.v1 -= b - a - g;
    }
    let before = 0;
    for (const { a, b, g } of list) { v.breaks.push({ axis: along, a: a - before, b: b - before, g, sh: b - a - g, oa: a }); before += b - a - g; }
  }
}
// a view point back to where it is on the unbroken part: every break before it on the drawing gives back its length
function unbreak(v, u, w) {
  let du = 0, dw = 0;
  for (const b of v.breaks || []) { const sh = b.sh != null ? b.sh : b.b - b.a - b.g; if (b.axis === 'u' && u > b.a + b.g) du += sh; if (b.axis === 'v' && w > b.a + b.g) dw += sh; }
  return [u + du, w + dw];
}

// every view the options ask for, in model coordinates. Each user view, section and cut is tried on its own: one
// that cannot be made (its parent view is gone, its line misses the part) is left out and reported in problems.
function computeViews(M, o, problems = []) {
  const want = o.views || ['front', 'top', 'side', 'iso'], out = {};
  const sideDir = o.projection === 'third' ? DIRS.right : DIRS.left;
  for (const n of want) out[n] = makeView(M, n, { dir: n === 'side' ? sideDir : DIRS[n], angle: o.angle });
  // the round edges and the box of the view a hole table reads, before anything cuts or breaks it
  const hv = o.holeTable && out[o.holeTable.of];
  if (hv) { const t = Math.hypot(hv.bbox.u1 - hv.bbox.u0, hv.bbox.v1 - hv.bbox.v0) * 1e-4 || 1e-6; hv.round = roundOf(chainSegs(hv.vis, t), t); hv.box0 = Object.assign({}, hv.bbox); }
  if (o.section !== false) {
    out.section = makeSection(M, 'section', { dir: DIRS.front, angle: o.angle, at: o.sectionAt });
  }
  const tryIt = (what, f) => { try { return f(); } catch (err) { problems.push(`${what}: ${err.message}`); return null; } };
  // cuts made on a view change that view: broken-out sections, revolved sections, then crops
  for (const b of o.brokenOut || []) { const v = out[b.of]; if (!v || !b.loop || b.loop.length < 3) { problems.push(`Broken-out section on ${b.of}: that view is not on the drawing.`); continue; } tryIt(`Broken-out section on ${b.of}`, () => { if (!brokenOut(M, v, b, o.angle)) problems.push(`Broken-out section on ${b.of}: the cut ${b.depth} mm deep misses the part.`); }); }
  for (const r of (o.removed || []).filter(r => r.revolved)) { const v = out[r.of]; if (!v || !r.line) { problems.push(`Revolved section on ${r.of}: that view is not on the drawing.`); continue; } tryIt(`Revolved section on ${r.of}`, () => { if (!revolvedSection(M, v, r)) problems.push(`Revolved section on ${r.of}: the line does not cross the part.`); }); }
  for (const c of o.crops || []) { const v = out[c.of]; if (!v || !c.loop || c.loop.length < 3) { problems.push(`Crop of ${c.of}: that view is not on the drawing.`); continue; } tryIt(`Crop of ${c.of}`, () => cropView(v, c.loop)); }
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
  // views of their own: auxiliary views and removed sections, lettered C, D, E... (a letter given is kept)
  const used = new Set(['A', 'B', ...[...(o.aux || []), ...(o.removed || [])].map(x => x.letter).filter(Boolean)]);
  (o.aux || []).forEach((a, i) => {
    const v = tryIt(`Auxiliary view ${i + 1}`, () => auxView(M, out, a, 'aux' + (i + 1), o.angle));
    if (!v) { if (!problems.some(p => p.startsWith(`Auxiliary view ${i + 1}`))) problems.push(`Auxiliary view ${i + 1}: its view ${a.of} is not on the drawing.`); return; }
    v.letter = a.letter || letterFor(used); v.at = a.at || null; out['aux' + (i + 1)] = v;
  });
  (o.removed || []).forEach((r, i) => {
    if (r.revolved) return;
    const P = out[r.of]; if (!P || !r.line) { problems.push(`Removed section ${i + 1}: its view ${r.of} is not on the drawing.`); return; }
    const v = tryIt(`Removed section ${i + 1}`, () => removedSection(M, P, r, 'cut' + (i + 1), o.angle));
    if (!v) { if (!problems.some(p => p.startsWith(`Removed section ${i + 1}`))) problems.push(`Removed section ${i + 1}: the line does not cross the part.`); return; }
    v.letter = r.letter || letterFor(used); v.at = r.at || null; out['cut' + (i + 1)] = v;
  });
  if (o.breaks && o.breaks.length) for (const [n, v] of Object.entries(out)) if (n !== 'iso' && n !== 'detail') applyBreaks(v, o.breaks);
  return out;
}
const GRID_NAMES = ['front', 'side', 'iso', 'top', 'section', 'detail'];
// where each view goes on the sheet, and at which scale. The six standard views take a grid; views the user added
// go where they were put (at, the paper point their middle sits on) or else into the nearest free space. If they do
// not fit, the next smaller standard scale is tried, unless the scale is set.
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
  const extras = Object.keys(views).filter(n => !GRID_NAMES.includes(n));
  const start = o.scale > 0 ? -1 : Math.max(0, SCALES.findIndex(x => x <= fit * 1.0000001));
  for (let k = start; ; k++) {
    const s = k < 0 ? o.scale : SCALES[Math.min(k, SCALES.length - 1)];
    const r = gridAt(s);
    if (placeExtras(r.place, s) || k < 0 || k >= SCALES.length - 1 || !extras.some(n => !views[n].at)) return { s, place: r.place, tb, misplaced: r.misplaced };
  }
  function gridAt(s) {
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
    return { place, misplaced: [] };
  }
  // the user's views: each at its point, or in the free spot nearest its parent view; false if one found no room
  function placeExtras(place, s) {
    const g = 6, busy = Object.values(place).map(p => ({ x0: p.x0 - g, y0: p.y0 - label - g, x1: p.x1 + g, y1: p.y1 + g }));
    busy.push({ x0: tb.block.x0 - g, y0: F.y0 - 1, x1: F.x1 + 1, y1: tb.block.y1 + (o.extraH || 0) + g });
    for (const k of o.keepOut || []) busy.push({ x0: k.x0 - g, y0: k.y0 - g, x1: k.x1 + g, y1: k.y1 + g });
    let ok = true;
    for (const n of extras) {
      const v = views[n], w = (v.bbox.u1 - v.bbox.u0) * s, h = (v.bbox.v1 - v.bbox.v0) * s;
      let cx, cy;
      if (v.at) { cx = v.at.x; cy = v.at.y; }
      else {
        const par = place[v.of] || place.front || Object.values(place)[0], px = par ? (par.x0 + par.x1) / 2 : (F.x0 + F.x1) / 2, py = par ? (par.y0 + par.y1) / 2 : (F.y0 + F.y1) / 2;
        let best = null, bd = Infinity;
        for (let y = F.y0 + h / 2 + label + 2; y <= F.y1 - h / 2 - 2; y += 2.5) for (let x = F.x0 + w / 2 + 2; x <= F.x1 - w / 2 - 2; x += 2.5) {
          const R = { x0: x - w / 2, y0: y - h / 2 - label, x1: x + w / 2, y1: y + h / 2 };
          if (busy.some(b => R.x0 < b.x1 && R.x1 > b.x0 && R.y0 < b.y1 && R.y1 > b.y0)) continue;
          const d = Math.hypot(x - px, y - py); if (d < bd) { bd = d; best = [x, y]; }
        }
        if (!best) { ok = false; best = [F.x0 + w / 2 + 2, F.y1 - h / 2 - 2]; }
        [cx, cy] = best;
      }
      place[n] = { s, ox: cx - (v.bbox.u0 + v.bbox.u1) / 2 * s, oy: cy - (v.bbox.v0 + v.bbox.v1) / 2 * s, x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2 };
      busy.push({ x0: cx - w / 2 - g, y0: cy - h / 2 - label - g, x1: cx + w / 2 + g, y1: cy + h / 2 + g });
    }
    return ok;
  }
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
    for (const reg of v.hatch) if (!reg.bare) for (const Lp of reg.loops) ents.push({ t: 'poly', pts: Lp.map(p => P(pl, ...p)), closed: true, layer: 'visible', vw: n });
    // narrow lines: the edges of broken-out sections and the outlines of revolved sections (ISO 128)
    for (const g of chainSegs(cleanSegs(v.thin || [], [], tol * 0.1).vis, tol)) {
      const e = g.t === 'line' ? { t: 'line', a: P(pl, ...g.a), b: P(pl, ...g.b) } : g.t === 'circle' ? { t: 'circle', c: P(pl, ...g.c), r: r3(g.r * pl.s) } : g.t === 'arc' ? { t: 'arc', c: P(pl, ...g.c), r: r3(g.r * pl.s), a0: g.a0, a1: g.a1 } : { t: 'poly', pts: g.pts.map(p => P(pl, ...p)), closed: g.closed };
      ents.push(Object.assign(e, { layer: 'thin', vw: n }));
    }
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
      ents.push({ t: 'poly', pts: pts.map(([x, y]) => b.axis === 'u' ? P(pl, x, y) : P(pl, y, x)), closed: false, layer: 'thin', vw: n });
    }
    const lab = n === 'section' ? 'SECTION A-A' : n === 'detail' ? `DETAIL B (${scaleText(pl.s)})` : v.kind === 'aux' ? `VIEW ${v.letter}` : v.kind === 'removed' ? `SECTION ${v.letter}-${v.letter}` : LABEL[n] || n.toUpperCase();
    ents.push({ t: 'text', p: { x: r3((pl.x0 + pl.x1) / 2 - lab.length * 0.6 * 3.5 / 2), y: r3(pl.y0 - 8) }, s: lab, h: 3.5, rot: 0, layer: 'labels', vw: n, viewLabel: true });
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
  // where each auxiliary view looks from, and where each removed section cuts, on the view they came from
  const arrowEnts = (tip, from, vw) => (PA && PA.arrow ? PA.arrow(tip, from, 'labels', 3.5) : [{ t: 'line', a: tip, b: from }]).map(e => Object.assign(e, { layer: 'labels', vw }));
  const say = (p, s, vw) => ents.push({ t: 'text', p: { x: r3(p.x - s.length * 0.6 * 5 / 2), y: r3(p.y - 2.5) }, s, h: 5, rot: 0, layer: 'labels', vw });
  for (const [n, v] of Object.entries(views)) {
    const par = v.of && views[v.of], pp = v.of && L.place[v.of]; if (!par || !pp || !L.place[n]) continue;
    const at = q => { const b = toBroken(par, q[0], q[1]); return { x: pp.ox + b[0] * pp.s, y: pp.oy + b[1] * pp.s }; };
    if (v.kind === 'aux' && v.edge) {
      const K = cutPlane(par, v.edge), m = at([(v.edge[0][0] + v.edge[1][0]) / 2, (v.edge[0][1] + v.edge[1][1]) / 2]), sd = v.side, k = (d) => ({ x: m.x + K.n2[0] * sd * d, y: m.y + K.n2[1] * sd * d });
      const tip = k(4), tail = k(16);
      ents.push({ t: 'line', a: { x: r3(tail.x), y: r3(tail.y) }, b: { x: r3(tip.x), y: r3(tip.y) }, layer: 'labels', vw: v.of }, ...arrowEnts(tip, tail, v.of));
      say(k(21), v.letter, v.of);
    }
    if (v.kind === 'removed' && v.line) {
      const K = cutPlane(par, v.line), A = at(v.line[0]), Z = at(v.line[1]), t = [Z.x - A.x, Z.y - A.y], tl = Math.hypot(...t) || 1, tu = [t[0] / tl, t[1] / tl], lk = v.look;
      const a = { x: A.x - tu[0] * 4, y: A.y - tu[1] * 4 }, z = { x: Z.x + tu[0] * 4, y: Z.y + tu[1] * 4 };
      ents.push({ t: 'line', a: { x: r3(a.x), y: r3(a.y) }, b: { x: r3(z.x), y: r3(z.y) }, layer: 'center', vw: v.of });
      for (const e of [a, z]) {
        const tip = { x: e.x + K.n2[0] * lk * 8, y: e.y + K.n2[1] * lk * 8 };
        ents.push({ t: 'line', a: { x: r3(e.x), y: r3(e.y) }, b: { x: r3(tip.x), y: r3(tip.y) }, layer: 'labels', vw: v.of }, ...arrowEnts(tip, e, v.of));
        say({ x: tip.x + K.n2[0] * lk * 4, y: tip.y + K.n2[1] * lk * 4 }, v.letter, v.of);
      }
    }
  }
  const det = views.detail;
  if (det && L.place[det.of]) {
    const pl = L.place[det.of], c = P(pl, ...det.circle.c);
    ents.push({ t: 'circle', c, r: r3(det.circle.r * pl.s), layer: 'center', vw: det.of });
    ents.push({ t: 'text', p: { x: r3(c.x + det.circle.r * pl.s * 0.75), y: r3(c.y + det.circle.r * pl.s * 0.75) }, s: 'B', h: 5, rot: 0, layer: 'labels', vw: det.of });
  }
  // a view's label goes below the cutting lines, arrows and letters drawn under the view that it would touch
  for (const lb of ents.filter(e => e.viewLabel)) {
    const w = lb.s.length * 0.6 * 3.5, box = { x0: lb.p.x - 1, x1: lb.p.x + w + 1, y0: lb.p.y - 1, y1: lb.p.y + 4.5 };
    let low = Infinity;
    for (const e of ents) {
      if (e === lb || e.vw !== lb.vw || e.viewLabel || (e.layer !== 'labels' && e.layer !== 'center')) continue;
      const pts = e.t === 'line' ? [e.a, e.b] : e.t === 'text' ? [e.p, { x: e.p.x + String(e.s).length * 0.6 * e.h, y: e.p.y + e.h }] : e.t === 'solid' || e.t === 'poly' ? e.pts : [];
      if (!pts.length) continue;
      const b = { x0: Math.min(...pts.map(q => q.x)), x1: Math.max(...pts.map(q => q.x)), y0: Math.min(...pts.map(q => q.y)), y1: Math.max(...pts.map(q => q.y)) };
      if (b.x0 < box.x1 && b.x1 > box.x0 && b.y0 < box.y1 && b.y1 > box.y0) low = Math.min(low, b.y0);
    }
    if (low < Infinity) lb.p = { x: lb.p.x, y: r3(low - 5) };
  }
  for (const e of ents) delete e.viewLabel;
  return { ents, circles, verts };
}
const dotPlane = (B, o) => dot(o, B.v);
/* Tolerances typed on the model (planform-fits.js partTols: where each one is on the part) go after the value of the
   dimension that measures the same thing. vw: { basis, ox, oy, s, breaks }, a view as placed on the sheet. */
const onModel = (vw, p) => { const [u, w] = unbreak(vw, (p.x - vw.ox) / vw.s, (p.y - vw.oy) / vw.s); return [0, 1, 2].map(i => vw.basis.u[i] * u + vw.basis.v[i] * w); };
function tolFor(vw, tols, e) {
  if (!FT || !tols || !tols.length || !vw || !vw.basis) return null;
  if (e.t === 'rdim' || e.t === 'circle') return e.t === 'rdim' && !e.dia ? null : FT.diaTol(tols, onModel(vw, e.c), vw.basis.d, 2 * e.r / vw.s);
  const a = onModel(vw, e.a), b = onModel(vw, e.b), d = sub(b, a), l = Math.hypot(...d); if (l < 1e-6) return null;
  const n = d.map(v => v / l); return FT.lengthTol(tols, n, dot(a, n), dot(b, n), Math.max(2e-3, 2e-3 / vw.s));
}
const tolText = t => t ? ' ' + t.text : '';
// put it on a dimension that has no text of the user's own after its value
function setTol(vw, tols, e) {
  if (e.post && e.post !== e.tolPost) return null; const t = tolFor(vw, tols, e);
  if (t) e.post = e.tolPost = tolText(t); else if (e.tolPost) { delete e.post; delete e.tolPost; } return t;
}
// dimensions made from the model: overall sizes and hole diameters; they are rebuilt with the views.
// autoDims 'full' dimensions every feature of the main view (top, else front; or o.autoDimView) with
// PlanformAutodim, the heights of the front view, and the depth from the side view when there is no top view.
const placedView = (V, pl) => ({ basis: V.basis, breaks: V.breaks, ox: pl.ox, oy: pl.oy, s: pl.s });
function autoDims(views, L, circles, o = {}, drawn = [], holesOf = null) {
  const out = [], P = (pl, u, v) => ({ x: r3(pl.ox + u * pl.s), y: r3(pl.oy + v * pl.s) });
  if (o.autoDims === 'full' && PAD) {
    const main = o.autoDimView && L.place[o.autoDimView] ? o.autoDimView : L.place.top ? 'top' : L.place.front ? 'front' : null;
    if (main) return featureDims(views, L, o, drawn, main, holesOf);
  }
  const lin = (n, key, a, b, d) => {
    const pl = L.place[n], A = P(pl, ...a), B = P(pl, ...b), ta = unbreak(views[n], ...a), tb = unbreak(views[n], ...b);
    const paper = Math.hypot(B.x - A.x, B.y - A.y) || 1, real = Math.hypot(tb[0] - ta[0], tb[1] - ta[1]);
    const e = { t: 'dim', a: A, b: B, d, k: views[n].breaks && views[n].breaks.length ? real / paper : 1 / pl.s, layer: 'dims', vw: n, auto: key }; setTol(placedView(views[n], pl), o.tols, e); out.push(e);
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
      const ts = tolText(tolFor(placedView(views[n], L.place[n]), o.tols, { t: 'circle', c: c.c, r: c.r }));
      if (seen.some(q => Math.abs(q.r - c.r) < 1e-3 && q.ts === ts) || seen.length >= 4) continue; seen.push({ r: c.r, ts });
      const k = 1 / L.place[n].s, off = c.r + 9;
      out.push(Object.assign({ t: 'rdim', c: { x: c.c.x, y: c.c.y }, r: c.r, dia: true, p: { x: r3(c.c.x + off * 0.7071), y: r3(c.c.y + off * 0.7071) }, k, layer: 'dims', vw: n, auto: `${n}-dia-${seen.length}` }, ts ? { post: ts, tolPost: ts } : {}));
    }
  }
  return out;
}
// every feature of a view dimensioned, clear of the other views, the labels, the tables and the sheet's edge
// (holesOf(view name): the holes found on the part, for callouts with their true sizes and depths)
function featureDims(views, L, o, drawn, main, holesOf) {
  const F = L.tb.frame, far = 1e5, out = [], tb = L.tb.block;
  const busy = [{ x0: -far, y0: -far, x1: F.x0, y1: far }, { x0: F.x1, y0: -far, x1: far, y1: far }, { x0: -far, y0: -far, x1: far, y1: F.y0 }, { x0: -far, y0: F.y1, x1: far, y1: far },
    { x0: tb.x0, y0: tb.y0, x1: tb.x1, y1: tb.y1 + (o.extraH || 0) }, ...(o.keepOut || [])];
  for (const e of drawn) if (e.t === 'text' && e.p) { const h = e.h || 3.5, w = String(e.s).length * 0.6 * h; busy.push({ x0: e.p.x - 0.5, y0: e.p.y - 0.5, x1: e.p.x + w + 0.5, y1: e.p.y + h + 0.5 }); }
  const items = {};
  const one = (n, keep, placed) => {
    const pl = L.place[n], V = views[n], b = V.bbox; if (!pl) return null;
    const box = { x0: pl.ox + b.u0 * pl.s, y0: pl.oy + b.v0 * pl.s, x1: pl.ox + b.u1 * pl.s, y1: pl.oy + b.v1 * pl.s };
    const geom = { lines: [], circles: [], arcs: [] };
    for (const e of drawn) {
      if (e.vw !== n || e.layer !== 'visible') continue;
      if (e.t === 'line') geom.lines.push([e.a.x, e.a.y, e.b.x, e.b.y]);
      else if (e.t === 'poly') for (let i = 0; i + 1 < e.pts.length + (e.closed ? 1 : 0); i++) { const a = e.pts[i], c = e.pts[(i + 1) % e.pts.length]; geom.lines.push([a.x, a.y, c.x, c.y]); }
      else if (e.t === 'circle') geom.circles.push({ c: [e.c.x, e.c.y], r: e.r });
      else if (e.t === 'arc') geom.arcs.push({ c: [e.c.x, e.c.y], r: e.r, a0: e.a0, a1: e.a1 });
    }
    // holes found on the part replace the circles and arcs drawn for them, with a callout: Ø11 THRU, CBORE Ø18 × 10.6
    const hc = (holesOf ? holesOf(n) : []).map(h => {
      const q = toBroken(V, ...h.c), out = Math.max(h.d, h.cbore ? h.cbore.d : 0, h.csink ? h.csink.d : 0) / 2 * pl.s;
      const post = (h.thru ? ' THRU' : ` × ${fmtMM(h.depth)} DEEP`) + (h.cbore ? `, CBORE Ø${fmtMM(h.cbore.d)} × ${fmtMM(h.cbore.depth)}` : '') + (h.csink ? `, CSK Ø${fmtMM(h.csink.d)} × ${h.csink.angle}°` : '');
      return { c: [pl.ox + q[0] * pl.s, pl.oy + q[1] * pl.s], r: h.d / 2 * pl.s, out, post };
    });
    const atHole = (c, r, near) => hc.some(h => Math.hypot(c[0] - h.c[0], c[1] - h.c[1]) < Math.max(0.05, h.out * near) && r <= h.out * 1.1);
    const pv = placedView(V, pl), told = c => { const t = tolText(tolFor(pv, o.tols, { t: 'circle', c: { x: c.c[0], y: c.c[1] }, r: c.r })); return t ? { c: c.c, r: c.r, post: t + (c.post || '') } : { c: c.c, r: c.r, post: c.post }; };
    geom.circles = geom.circles.filter(c => !atHole(c.c, c.r, 0.05)).concat(hc).map(told);
    geom.arcs = geom.arcs.filter(a => !atHole(a.c, a.r, 0.1));
    // model length per paper length, true across breaks
    const uv = p => [(p.x - pl.ox) / pl.s, (p.y - pl.oy) / pl.s];
    const k = (A, B) => { const ta = unbreak(V, ...uv(A)), tb2 = unbreak(V, ...uv(B)); return Math.hypot(tb2[0] - ta[0], tb2[1] - ta[1]) / (Math.hypot(B.x - A.x, B.y - A.y) || 1e-9); };
    let list = PAD.plan(geom, box, { k });
    for (const it of list) if (it.axis && !(it.n > 1)) { const h = it.axis === 'h', p = v => h ? { x: v, y: box.y0 } : { x: box.x0, y: v }; it.post = tolText(tolFor(pv, o.tols, { t: 'dim', a: p(it.from), b: p(it.to) })); }
    if (keep) list = list.filter(keep);
    items[n] = list;
    const others = Object.entries(L.place).filter(([m]) => m !== n).map(([, p]) => ({ x0: p.x0 - 1, y0: p.y0 - 1, x1: p.x1 + 1, y1: p.y1 + 1 }));
    const r = PAD.place(list, box, { busy: busy.concat(others, placed), key: n, first: { below: 14 } });
    for (const e of r.ents) out.push(Object.assign(e, { vw: n }));
    return r;
  };
  const r0 = one(main, null, []), placed = r0 ? r0.boxes.slice() : [];
  const size = it => `${it.kind === 'rad' ? 'R' : 'D'}${Math.round(it.r * it.k * 100)}`, called = new Set((items[main] || []).filter(it => it.r).map(size));
  // the front view under a top view: its heights, side holes and fillets not called out already
  if (main === 'top' && L.place.front) {
    const r = one('front', it => it.axis === 'v' || (it.kind === 'hole' && it.axis === 'h') || (it.r && !called.has(size(it))), placed);
    if (r) placed.push(...r.boxes);
  }
  // the depth, from the side view, when the main view is not the top view
  if (main !== 'top' && L.place.side) one('side', it => it.kind === 'overall' && it.axis === 'h', placed);
  return out;
}

// a point of a part that the view shows: the middle of its largest triangle facing the viewer that nothing hides
// (tris: [first triangle, count] in the soup); null if none shows
function visiblePoint(soup, tris, B, hidden) {
  const cand = [];
  for (let t = tris[0]; t < tris[0] + tris[1]; t++) {
    const i = 9 * t, A = [soup[i], soup[i + 1], soup[i + 2]], Bp = [soup[i + 3], soup[i + 4], soup[i + 5]], C = [soup[i + 6], soup[i + 7], soup[i + 8]];
    const n = cross(sub(Bp, A), sub(C, A)), s = -dot(n, B.d); if (s <= 0) continue; // facing away, or edge on
    cand.push({ s, p: [(A[0] + Bp[0] + C[0]) / 3, (A[1] + Bp[1] + C[1]) / 3, (A[2] + Bp[2] + C[2]) / 3] });
  }
  cand.sort((a, b) => b.s - a.s);
  for (const c of cand.slice(0, 200)) { const q = project(B, c.p); if (!hidden(q[0], q[1], q[2])) return c.p; }
  return null;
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
  const problems = [], views = computeViews(M, o, problems);
  const bom = o.bom && o.bom.rows && o.bom.rows.length ? o.bom : null, revs = Array.isArray(o.revs) ? o.revs : [];
  const cl = o.cutList && o.cutList.rows && o.cutList.rows.length ? o.cutList : null;
  let ht = null;
  if (PA && o.holeTable) { try { ht = holeTableData(M, views, o.holeTable, PS); if (!ht.holes.length) { problems.push(`Hole table: the ${o.holeTable.of} view looks into no round holes.`); ht = null; } } catch (err) { problems.push(`Hole table: ${err.message}.`); } }
  // tables: each where it was put (at: its top left corner, header at the top), else stacked on the title block
  const tables = !PA ? [] : [
    bom && { key: 'bom', n: bom.rows.length, at: o.bomAt, make: (x, y, top) => PA.bomTable(bom, x, y, { top }) },
    cl && { key: 'cut', n: cl.rows.length + (cl.plates || []).length, at: o.cutListAt, make: (x, y, top) => PA.cutListTable(cl, x, y, { top }) },
    cl && cl.welds && cl.welds.length && { key: 'weld', n: cl.welds.length, at: o.weldListAt, make: (x, y, top) => PA.weldListTable(cl, x, y, { top }) },
    ht && { key: 'holes', n: ht.holes.length, at: o.holeTable.at, make: (x, y, top) => PA.holeTable(ht.holes, x, y, { top }) },
    revs.length && { key: 'revs', n: revs.length, make: (x, y) => PA.revTable(revs, x, y) },
  ].filter(Boolean);
  o.extraH = tables.filter(t => !t.at).reduce((s, t) => s + (t.n + 1) * 7, 0);
  o.keepOut = tables.filter(t => t.at).map(t => ({ x0: t.at.x, y0: t.at.y - (t.n + 1) * 7, x1: t.at.x + 180, y1: t.at.y }));
  const L = layout(views, o);
  // a table put where a view already is: say so (the views of the grid keep their places)
  for (const k of o.keepOut || []) for (const [n, pl] of Object.entries(L.place)) if (k.x0 < pl.x1 && k.x1 > pl.x0 && k.y0 < pl.y1 && k.y1 > pl.y0) problems.push(`A table placed at ${Math.round(k.x0)}, ${Math.round(k.y1)} covers the ${n} view; TABLE moves it.`);
  const g = toEnts(views, L, o);
  const extra = []; let balloonsPlaced = [];
  {
    const x0 = L.tb.block.x0; let y = L.tb.block.y1;
    for (const t of tables) {
      const r = t.at ? t.make(t.at.x, t.at.y, true) : t.make(x0, y, false); if (!t.at) y += r.h;
      for (const e of r.ents) extra.push(Object.assign(e, { vw: '#sheet', table: t.key }));
    }
  }
  // balloons point at each part (or frame member) where it shows in the isometric view (or the front view)
  const ball = bom || cl;
  if (PA && ball) {
    const n = o.balloonView && views[o.balloonView] ? o.balloonView : views.iso ? 'iso' : views.front ? 'front' : null, pl = n && L.place[n];
    if (pl) {
      const V = views[n], B = V.basis, hidden = occluder(M, B), items = [];
      for (const a of ball.anchors || []) {
        const p = (a.tris && visiblePoint(soup, a.tris, B, hidden)) || a.p; if (!p) continue;
        const q = toBroken(V, dot(p, B.u), dot(p, B.v)); items.push({ item: a.item, anchor: { x: pl.ox + q[0] * pl.s, y: pl.oy + q[1] * pl.s } });
      }
      const bl = PA.balloons(items, { x0: pl.x0, y0: pl.y0, x1: pl.x1, y1: pl.y1 });
      for (const e of bl.ents) extra.push(Object.assign(e, { vw: n })); balloonsPlaced = bl.placed;
    }
  }
  // the hole table's tags beside the holes, and its origin
  if (ht && L.place[ht.of]) {
    const V = views[ht.of], pl = L.place[ht.of], at = (u, w) => { const q = toBroken(V, u, w); return { x: pl.ox + q[0] * pl.s, y: pl.oy + q[1] * pl.s }; };
    for (const h of ht.holes) { const c = at(...h.c), k = h.d / 2 * pl.s * 0.7071 + 1; extra.push({ t: 'text', p: { x: r3(c.x + k), y: r3(c.y + k) }, s: h.tag, h: 2.5, rot: 0, layer: 'annot', vw: ht.of, holeTag: h.tag }); }
    const O = at(...ht.origin);
    for (const [dx, dy, s] of [[10, 0, 'X'], [0, 10, 'Y']]) {
      const tip = { x: O.x + dx, y: O.y + dy };
      extra.push({ t: 'line', a: { x: r3(O.x), y: r3(O.y) }, b: { x: r3(tip.x), y: r3(tip.y) }, layer: 'annot', vw: ht.of });
      extra.push(...PA.arrow(tip, O, 'annot', 2.5).map(e => Object.assign(e, { vw: ht.of })));
      extra.push({ t: 'text', p: { x: r3(tip.x + (dx ? 1 : -1)), y: r3(tip.y + (dy ? 1 : -1)) }, s, h: 2.5, rot: 0, layer: 'annot', vw: ht.of });
    }
  }
  const tb = titleBlock(o.sheet, tbInfo(o, L.s));
  for (const e of tb.ents) e.vw = '#sheet';
  const holesOf = n => { try { return findHoles(M, views[n]); } catch (err) { return []; } };
  const dims = o.dims === false ? [] : autoDims(views, L, g.circles, o, g.ents.concat(extra), holesOf);
  // tolerances no dimension carries: said, not dropped
  const lost = new Set((o.tols || []).filter(t => !dims.some(e => e.post && e.post.includes(t.text))).map(t => `${t.name} ${t.text}`));
  if (lost.size && dims.length) problems.push(`No automatic dimension shows ${[...lost].join(', ')}. Dimension ${lost.size > 1 ? 'those sizes' : 'that size'} with DIM and the tolerance follows it${o.autoDims === 'full' ? '' : ', or use AUTODIM to dimension every feature'}.`);
  for (const e of dims) if (e.t === 'dim') e.d0 = e.d; // where it was put, to tell later whether the user dragged it
  const meta = {
    source: o.source || null, sig: signature(soup), sheet: o.sheet, scale: L.s, projection: o.projection,
    opts: Object.assign({}, options, { name: o.name, material: o.material }),
    list: Object.entries(L.place).map(([n, pl]) => ({ name: n, s: pl.s, ox: pl.ox, oy: pl.oy, x0: pl.x0, y0: pl.y0, x1: pl.x1, y1: pl.y1, bbox: views[n].bbox,
      basis: { u: views[n].basis.u, v: views[n].basis.v, d: views[n].basis.d }, front: views[n].front || 0, breaks: views[n].breaks || [],
      kind: views[n].kind || null, of: views[n].of || null, letter: views[n].letter || null })),
    problems, tols: o.tols || [],
    holes: ht ? { of: ht.of, origin: ht.origin, list: ht.holes.map(h => ({ tag: h.tag, x: h.x, y: h.y, size: h.size, c: h.c, d: h.d })) } : null,
    balloons: balloonsPlaced,
    verts: Object.fromEntries(Object.entries(g.verts).map(([n, list]) => [n, list.map(p => [p.x, p.y])])),
  };
  delete meta.opts.tols; delete meta.opts.extraH; delete meta.opts.keepOut;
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
    if (!l) { l = { id: Math.max(0, ...layers.map(x => x.id)) + 1, name: d.name, color: d.color, vis: true, lt: d.lt }; if (d.lw) l.lw = d.lw; layers.push(l); }
    ids[d.key] = l.id;
  }
  return ids;
}
// what goes in the title block, from the drawing's options and its scale
const TB_FIELDS = ['title', 'number', 'rev', 'material', 'by', 'checked', 'date'];
function tbInfo(o, s) {
  return { title: o.title || o.name, number: o.number, rev: o.rev, material: o.tbMaterial || o.material, by: o.by, checked: o.checked, date: o.date, scale: scaleText(s), projection: o.projection, units: o.units };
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
// a paper point as a point of the view it falls in (or of the named view): model mm along the view's u and v with
// the part unbroken, as auxiliary views, sections, broken-out sections and crops take them
function viewPoint(meta, p, name) {
  const v = name ? (meta && meta.list || []).find(x => x.name === name) : viewAt(meta, p); if (!v) return null;
  const [u, w] = unbreak(v, (p.x - v.ox) / v.s, (p.y - v.oy) / v.s);
  return { view: v.name, uv: [r3(u), r3(w)] };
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
    e.k = kBetween(v, e.a, e.b); e.link = { vw: v.name, a: toNorm(v, e.a), b: toNorm(v, e.b) }; setTol(v, meta.tols, e);
  } else if (e.t === 'rdim') {
    const v = viewAt(meta, e.c); if (!v) return e;
    e.k = 1 / v.s; e.link = { vw: v.name, c: toNorm(v, e.c), p: [e.p.x - e.c.x, e.p.y - e.c.y] }; setTol(v, meta.tols, e);
  }
  return e;
}
function nearest(list, p, tol) { let best = null, bd = tol; for (const q of list || []) { const d = Math.hypot(q[0] - p.x, q[1] - p.y); if (d < bd) { bd = d; best = q; } } return best; }
/* ---------- symbols that stay on their edge ---------- */
// A tolerance frame, datum, weld or surface symbol is a group of entities (e.ann) whose first one says what it is and
// where it points (annSpec: to, or at for a surface symbol). When the views are made again, the edge under that point is
// found in the old views and then in the new ones, and the whole symbol moves with it.
const annTip = s => s.to || s.at;
// where the first entity of a symbol starts when nobody has moved it (as planform-annot.js draws it)
function annStart(s) {
  if (s.kind === 'fcf') return { x: s.at.x, y: s.at.y - 3.5 };
  if (s.kind === 'datum') { const dx = s.at.x - s.to.x, dy = s.at.y - s.to.y, L = Math.hypot(dx, dy) || 1; return { x: s.to.x - dy / L * 1.8, y: s.to.y + dx / L * 1.8 }; }
  return annTip(s);
}
const shiftEnt = (e, d) => {
  const m = p => ({ x: r3(p.x + d.x), y: r3(p.y + d.y) });
  for (const k of ['a', 'b', 'c', 'p']) if (e[k] && typeof e[k] === 'object') e[k] = m(e[k]);
  if (e.pts) e.pts = e.pts.map(m); if (e.loops) e.loops = e.loops.map(L => L.map(m));
};
const shiftSpec = (s, d) => { for (const k of ['to', 'at']) if (s[k]) s[k] = { x: r3(s[k].x + d.x), y: r3(s[k].y + d.y) }; };
const arcSpan = e => ((e.a1 - e.a0) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
const onArc = (e, a) => e.t === 'circle' || ((a - e.a0) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) <= arcSpan(e) + 1e-6;
const edgeSegs = e => e.t === 'line' ? [[e.a, e.b]] : e.t === 'poly' && e.pts ? e.pts.slice(1).map((p, i) => [e.pts[i], p]).concat(e.closed ? [[e.pts[e.pts.length - 1], e.pts[0]]] : []) : [];
function segNear(a, b, p) { const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy, t = L > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)) : 0, q = { x: a.x + t * dx, y: a.y + t * dy }; return { q, d: Math.hypot(q.x - p.x, q.y - p.y) }; }
// the round edges of one size in a view, one for each centre (r in paper mm)
function roundsOf(edges, vw, r) {
  const out = []; for (const e of edges) if (e.vw === vw && (e.t === 'circle' || e.t === 'arc') && Math.abs(e.r - r) < 0.02 + 1e-3 * r && !out.some(o => Math.hypot(o.c.x - e.c.x, o.c.y - e.c.y) < 0.02)) out.push(e);
  return out;
}
// what a paper point sits on: { vw, p, on }, on = the round or straight edge within 1.5 mm of it (or null: open space)
function annLink(meta, edges, p) {
  const v = viewAt(meta, p); if (!v) return null;
  let on = null, bd = 1.5;
  for (const e of edges) {
    if (e.vw !== v.name) continue;
    if (e.t === 'circle' || e.t === 'arc') {
      const dx = p.x - e.c.x, dy = p.y - e.c.y, a = Math.atan2(dy, dx), d = Math.abs(Math.hypot(dx, dy) - e.r);
      if (d < bd && onArc(e, a)) { bd = d; on = { c: toNorm(v, e.c), r: e.r / v.s, a }; }
    } else for (const [a, b] of edgeSegs(e)) { const n = segNear(a, b, p); if (n.d < bd) { bd = n.d; on = { ang: Math.atan2(b.y - a.y, b.x - a.x) }; } }
  }
  if (on && on.c && roundsOf(edges, v.name, on.r * v.s).length === 1) on.only = true; // no other of its size here
  return { vw: v.name, p: toNorm(v, p), on };
}
// where a link points in the views as they are now: { p, lost }
function annFind(view, edges, link) {
  const p = fromNorm(view, link.p), on = link.on, diag = Math.hypot(view.x1 - view.x0, view.y1 - view.y0);
  if (!on) return { p, lost: false };
  let best = null;
  if (on.c) {
    const c = fromNorm(view, on.c), r = on.r * view.s; let bd = 0.15 * diag + 0.5;
    const rim = e => { const a = onArc(e, on.a) ? on.a : e.a0 + arcSpan(e) / 2; return { x: e.c.x + e.r * Math.cos(a), y: e.c.y + e.r * Math.sin(a) }; };
    // the only hole of its size, then and now, is the same hole wherever it went; otherwise the nearest that is much alike
    const same = on.only ? roundsOf(edges, view.name, r) : [];
    if (same.length === 1) return { p: rim(same[0]), lost: false };
    for (const e of edges) if (e.vw === view.name && (e.t === 'circle' || e.t === 'arc')) {
      const d = Math.hypot(e.c.x - c.x, e.c.y - c.y) + 2 * Math.abs(e.r - r);
      if (d < bd) { bd = d; best = rim(e); }
    }
  } else {
    let bd = 0.05 * diag + 0.5;
    for (const e of edges) if (e.vw === view.name) for (const [a, b] of edgeSegs(e)) {
      if (Math.abs(Math.sin(Math.atan2(b.y - a.y, b.x - a.x) - on.ang)) > 0.17) continue; // 10°
      const n = segNear(a, b, p); if (n.d < bd) { bd = n.d; best = n.q; }
    }
  }
  return best ? { p: best, lost: false } : { p, lost: true };
}
// move every symbol of `keep` with its edge; returns { moved, lost: [what each symbol without an edge says] }
function moveAnns(keep, meta, oldEdges, views, newEdges) {
  const groups = new Map(); for (const e of keep) if (e.ann) { let g = groups.get(e.ann); if (!g) groups.set(e.ann, g = []); g.push(e); }
  let moved = 0; const lost = [];
  for (const g of groups.values()) {
    const head = g.find(e => e.annSpec), s = head && head.annSpec; if (!s || !annTip(s)) continue;
    const at = head.a || (head.pts && head.pts[0]) || head.c || head.p; if (!at) continue;
    const from = annStart(s), by = { x: at.x - from.x, y: at.y - from.y }; // how far the user moved it since
    const dragged = Math.hypot(by.x, by.y) > 2e-3; if (dragged) shiftSpec(s, by);
    const tip = annTip(s), link = (!dragged && head.link) || annLink(meta, oldEdges, tip); if (!link) { delete head.link; continue; }
    const v = views.get(link.vw), r = v ? annFind(v, newEdges, link) : { p: tip, lost: true };
    const d = { x: r.p.x - tip.x, y: r.p.y - tip.y };
    if (Math.hypot(d.x, d.y) > 2e-3) { for (const e of g) shiftEnt(e, d); shiftSpec(s, d); moved++; }
    // only a symbol without its edge keeps its link, so that it finds the edge again if it comes back
    if (r.lost) { head.link = link; lost.push(s.text || s.kind); } else delete head.link;
    for (const e of g) if (r.lost) e.annLost = true; else delete e.annLost;
  }
  return { moved, lost };
}
// rebuild the views of a drawing from the part as it is now; what the user added stays, linked dimensions follow
function refresh(doc, soup, options) {
  const meta = doc.views || {}, opts = Object.assign({}, meta.opts || {}, options || {}, { source: meta.source });
  if (!opts.tols) opts.tols = meta.tols;
  const g = generate(soup, opts), layers = doc.layers.map(l => Object.assign({}, l)), ids = layerIds(layers);
  const oldAuto = new Map(doc.ents.filter(e => e.auto).map(e => [e.auto, e]));
  const keep = doc.ents.filter(e => !e.vw).map(e => JSON.parse(JSON.stringify(e)));
  let nextId = Math.max(doc.nextId || 1, ...keep.map(e => e.id + 1));
  const views = new Map(g.meta.list.map(v => [v.name, v]));
  let moved = 0;
  const isEdge = e => e.vw && (e.t === 'line' || e.t === 'circle' || e.t === 'arc' || e.t === 'poly'), old = layerIds(doc.layers.map(l => Object.assign({}, l)));
  const anns = moveAnns(keep, meta, doc.ents.filter(e => isEdge(e) && (e.layer === old.visible || e.layer === old.hidden)), views, g.ents.filter(e => isEdge(e) && (e.layer === 'visible' || e.layer === 'hidden')));
  moved += anns.moved;
  for (const e of keep) {
    if (!e.link || e.ann) continue;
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
    if (e.t === 'dim' || e.t === 'rdim') setTol(v, g.meta.tols, e);
    if (JSON.stringify(e) !== before) moved++;
  }
  const made = g.ents.map(e => {
    // an automatic dimension the user dragged keeps its distance, if it is still on the same side of its edge
    if (e.auto && oldAuto.has(e.auto)) {
      const o = oldAuto.get(e.auto), dragged = o.d0 == null || Math.abs(o.d - o.d0) > 1e-6;
      if (e.t === 'dim' && o.t === 'dim' && typeof o.d === 'number' && dragged && Math.sign(o.d) === Math.sign(e.d)) e.d = o.d;
    }
    return Object.assign(e, { id: nextId++, layer: ids[e.layer] });
  });
  const out = Object.assign({}, doc, { layers, ents: [...made, ...keep], nextId, views: g.meta });
  return { doc: out, changed: g.meta.sig !== meta.sig, moved, lost: anns.lost };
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
  titleBlock, tbInfo, retitle, TB_FIELDS, scaleText, breakSegs, segPolyClip, triangulate, clipConvex, hatchIn, unbreak, toBroken, viewPoint, generate, makeDrawing, refresh, linkDim, viewAt, signature, planarFaces, projectFace, soupOf };
});
