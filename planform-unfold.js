// Planform solid to sheet metal: reads the triangles of a solid that is really one folded sheet (even thickness, flat
// walls, straight bends) and makes an ordinary sheet-metal part of it, with its flat pattern (planform-sheet.js).
//
//   convert(soup, { face: { p, n }, r, k, mat }) -> { ok: true, params, frame, t, walls, bends, rips, sharp, notes, res }
//                                                 | { ok: false, reason, at }
//
// The picked wall stays flat. From it the walk goes over that same side of the sheet, wall by wall:
//   edge   a wall t thick across the edge: a sharp corner, which gets the bend radius r
//   bend   triangles on a cylinder tangent to the wall: a rounded bend, which keeps its own radius
//   rip    a wall that was reached another way already: the corner is cut open there
//   free   the t-wide edge of the sheet
// Everything of the solid must be one of these, or it is refused with the reason and the place (at, a point).
// Outside sizes are kept. Browser global window.PlanformUnfold; node's tests load it with require().
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const m = factory(node ? require('./planform-views.js') : root.PlanformViews, node ? require('./planform-sheet.js') : root.PlanformSheet);
  if (node) module.exports = m; else root.PlanformUnfold = m;
})(typeof self !== 'undefined' ? self : this, function (VW, SM) {
'use strict';
const D2R = Math.PI / 180, dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], len = a => Math.hypot(a[0], a[1], a[2]), unit = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const mix = (p, a, x, b = 0, y = [0, 0, 0]) => [0, 1, 2].map(i => p[i] + a * x[i] + b * y[i]);
const fmt = v => String(Math.round(v * 100) / 100), R6 = v => { const r = Math.round(v * 1e6) / 1e6; return Object.is(r, -0) ? 0 : r; };
class Refuse extends Error { constructor(msg, at) { super(msg); this.at = at || null; } }

/* =================== the solid's faces =================== */
function read(soup) {
  let M = null, open = null; // corners that differ by rounding are drawn together a little further each time
  for (const w of [0, 1e-6, 1e-5, 5e-5]) { M = VW.buildMesh(soup, w ? { weld: M.diag * w } : {}); if (!M.T.length) throw new Refuse('There is no solid to unfold.'); open = M.edges.find(e => e.tris.length !== 2); if (!open) break; }
  if (open) throw new Refuse('The shape is not one clean closed solid: it has gaps, or parts that only touch. Join them into one solid first.', M.V[open.a]);
  const { faces } = VW.planarFaces(M), of = new Int32Array(M.T.length), segs = faces.map(() => []);
  faces.forEach((f, i) => { for (const t of f.tris) of[t] = i; });
  for (const e of M.edges) for (const [t, o] of [[e.tris[0], e.tris[1]], [e.tris[1], e.tris[0]]]) {
    if (of[t] === of[o]) continue; // inside one flat face
    const n = faces[of[t]].n, T = M.T[t], c = mix(mix(M.V[T[0]], 1, M.V[T[1]], 1, M.V[T[2]]).map(v => v / 3), -1, M.V[e.a]);
    const fwd = dot(cross(n, sub(M.V[e.b], M.V[e.a])), c) > 0; // the face lies to the left of its outline
    segs[of[t]].push(fwd ? { a: e.a, b: e.b, to: of[o], t: o } : { a: e.b, b: e.a, to: of[o], t: o });
  }
  return { M, faces, segs, tol: Math.max(M.diag * 2e-5, 1e-4) };
}
const verts = (S, f) => { if (!f.v) f.v = [...new Set(f.tris.flatMap(t => S.M.T[t]))]; return f.v; };
// do two parallel faces lie over each other?
function overlap(S, f, g) {
  const x = unit(Math.abs(f.n[0]) < 0.9 ? cross(f.n, [1, 0, 0]) : cross(f.n, [0, 1, 0])), y = cross(f.n, x), P = i => [dot(S.M.V[i], x), dot(S.M.V[i], y)];
  const tris = h => h.p2 && h.p2.k === x.join() ? h.p2.T : (h.p2 = { k: x.join(), T: h.tris.map(t => S.M.T[t].map(P)) }).T;
  // two triangles share some area unless a side of one of them has the other wholly beyond it
  const e = S.tol, apart = (T, U) => { const w = Math.sign((T[1][0] - T[0][0]) * (T[2][1] - T[0][1]) - (T[1][1] - T[0][1]) * (T[2][0] - T[0][0])); return T.some((a, i) => { const b = T[(i + 1) % 3], l = Math.hypot(b[0] - a[0], b[1] - a[1]) * w || 1; return U.every(p => ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / l < e); }); };
  const A = tris(f), B = tris(g);
  return A.some(T => B.some(U => !apart(T, U) && !apart(U, T)));
}
// how deep the face next to an edge goes, straight down from it: the sheet's own thickness when that face is its edge
function depth(S, n, s, at = 0.4937) {
  const V = S.M.V, d = unit(sub(V[s.b], V[s.a])), p = mix(V[s.a], at, sub(V[s.b], V[s.a])); let best = Infinity;
  for (const x of S.segs[s.to]) { const a = sub(V[x.a], p), b = sub(V[x.b], p), xa = dot(a, d), xb = dot(b, d); if ((xa > 0) === (xb > 0)) continue; const y = -(dot(a, n) + (dot(b, n) - dot(a, n)) * xa / (xa - xb)); if (y > S.tol && y < best) best = y; }
  return best;
}
// the faces behind a face, through the metal: [{ g, d }], nearest first
function behind(S, i) {
  const f = S.faces[i]; if (f.behind) return f.behind; const out = [];
  S.faces.forEach((g, j) => { const d = f.off + g.off; if (j !== i && d > S.tol && dot(f.n, g.n) < -0.9998 && overlap(S, f, g)) out.push({ g: j, d }); });
  return f.behind = out.sort((a, b) => a.d - b.d);
}
const middle = (S, f) => { const v = verts(S, f); return [0, 1, 2].map(k => v.reduce((s, i) => s + S.M.V[i][k], 0) / v.length); };

/* =================== a rounded bend =================== */
// The triangles next to an edge that lie on one cylinder tangent to the wall there: its radius on this side, how far
// round it goes, where it ends, and the wall that follows. null when what is there is flat (a shallow sharp corner).
function bendAt(S, w, s) {
  const V = S.M.V, n = S.faces[w].n, p0 = V[s.a], d = unit(sub(V[s.b], p0)), out = cross(d, n), at = i => { const q = sub(V[i], p0); return [dot(q, out), dot(q, n), dot(q, d)]; };
  const far = g => { let b = null; for (const i of verts(S, S.faces[g])) { const q = at(i); if (!b || Math.abs(q[1]) > Math.abs(b[1])) b = q; } return b; };
  const rad = q => (q[0] * q[0] + q[1] * q[1]) / (2 * Math.abs(q[1])), F0 = far(s.to); if (Math.abs(F0[1]) < S.tol) return null;
  const sg = Math.sign(F0[1]); let best = F0, r = rad(F0);
  const fits = g => { // every point on the circle, as well as its own rounding lets us say
    const q = far(g); if (Math.sign(q[1]) !== sg) return false; const top = Math.abs(q[1]) > Math.abs(best[1]) ? q : best, R = rad(top), e = Math.max(S.tol, R * 0.002);
    for (const i of verts(S, S.faces[g])) { const c = at(i); if (Math.abs(Math.hypot(c[0], c[1] - sg * R) - R) > e) return false; }
    return Math.abs(R - r) <= Math.max(R * 0.03, R * S.tol / Math.abs(best[1]) * 3);
  };
  const C = new Set([s.to]), todo = [s.to];
  while (todo.length) for (const x of S.segs[todo.pop()]) { // walk on over small turns
    if (x.to === w || C.has(x.to) || dot(S.faces[x.to].n, unit(sub(V[x.b], V[x.a]))) > 0.2 || !fits(x.to)) continue;
    C.add(x.to); todo.push(x.to); const q = far(x.to); if (Math.abs(q[1]) > Math.abs(best[1])) { best = q; r = rad(q); }
  }
  const phi = i => { const [u, v] = at(i); let a = Math.atan2(u, r - sg * v); if (a < -1e-3) a += 2 * Math.PI; return a; };
  let end = 0, s0 = Infinity, s1 = -Infinity; for (const g of C) for (const i of verts(S, S.faces[g])) { end = Math.max(end, phi(i)); const z = at(i)[2]; s0 = Math.min(s0, z); s1 = Math.max(s1, z); }
  const da = Math.max(0.004, 2 * S.tol / r); let next = null, cut = null;
  for (const g of C) for (const x of S.segs[g]) {
    if (C.has(x.to)) continue; const a = phi(x.a), b = phi(x.b), za = at(x.a)[2], zb = at(x.b)[2];
    if (a > end - da && b > end - da) { if (next === null) next = x.to; else if (next !== x.to) cut = x; }
    else if (a < da && b < da) { if (x.to !== w) cut = x; }
    else if (!(Math.abs(za - s0) < S.tol * 3 && Math.abs(zb - s0) < S.tol * 3) && !(Math.abs(za - s1) < S.tol * 3 && Math.abs(zb - s1) < S.tol * 3)) cut = x;
  }
  return { r, up: sg > 0, angle: end, set: C, next, cut, key: Math.min(...C), flat: C.size === 1, width: 2 * r * Math.sin(end / 2) };
}

const THREE = 'Another wall joins this one along its middle. Three walls that meet along one line cannot be one sheet.';
const MIXED = 'A wall here is narrower than the side it is bent from, and its outer face runs on along the edge of the sheet. Round the bend in the solid first (inside and outside), so it is clear where the wall begins.';

/* =================== the walk from wall to wall =================== */
function walk(S, first) {
  const V = S.M.V, F = S.faces, back0 = behind(S, first)[0];
  if (!back0) throw new Refuse('Pick a flat wall of the sheet: nothing lies behind this face.', middle(S, F[first]));
  const t = back0.d, tt = Math.max(t * 0.02, S.tol * 2), per = S.segs[first].reduce((s, e) => s + len(sub(V[e.a], V[e.b])), 0);
  if (2 * F[first].area / per < t / 2) throw new Refuse(`This face is ${fmt(t)} mm deep and only ${fmt(2 * F[first].area / per)} mm wide, so it looks like the edge of the sheet. Pick one of its flat walls.`, middle(S, F[first]));
  const thick = i => behind(S, i).find(b => Math.abs(b.d - t) <= tt), walls = [{ f: first, parent: null, sides: [], holes: [] }], placed = new Map([[first, walls[0]]]), used = new Set([first]), bends = [], rips = [];
  const look = (w, s) => { // what is across this piece of the wall's outline
    const n = F[w.f].n, g = F[s.to], c = dot(n, g.n), mid = V[s.a].map((v, k) => (v + V[s.b][k]) / 2), L = len(sub(V[s.a], V[s.b])), some = f => [0.1, 0.17, 0.33, 0.41, 0.59, 0.67, 0.83, 0.9].some(k => Math.min(k, 1 - k) * L > 3 * t && f(k)); let lo = 0; // away from the corners, where the next wall is
    for (const i of verts(S, g)) lo = Math.min(lo, dot(V[i], n) - F[w.f].off);
    const up = Math.max(...S.M.T[s.t].map(i => dot(V[i], n) - F[w.f].off)) > S.tol; // it stands up from the wall, or goes down past its edge
    if (c < 0.8 && L <= t + tt && !thick(s.to)) return { kind: 'free' }; // the edge of a wall that starts here
    if (Math.abs(c) < 0.14 && !up && depth(S, n, s) <= t + tt) {
      if (some(k => depth(S, n, s, k) > t + tt)) throw new Refuse(thick(s.to) ? MIXED : THREE, mid);
      used.add(s.to); return { kind: 'free' }; }
    if (c > 0.8) {
      const b = w.arcs.find(x => x.set.has(s.to)) || bendAt(S, w.f, s);
      if (b && !(b.flat && b.width > 6 * t)) {
        if (!w.arcs.includes(b)) w.arcs.push(b);
        if (b.cut) throw new Refuse('A hole or a notch cuts into this bend. Fill it, convert, and cut it again on the sheet part.', V[b.cut.a]);
        if (b.next == null || !thick(b.next)) throw new Refuse('This edge is rounded over, or its bend does not lead to a flat wall. Remove the fillet first; a sheet’s edges are square.', mid);
        for (const x of b.set) used.add(x); return { kind: 'bend', to: b.next, r: b.r, up: b.up, angle: b.angle };
      }
    }
    if (Math.abs(c) < 0.14 && !up && some(k => depth(S, n, s, k) <= t + tt)) throw new Refuse(thick(s.to) ? MIXED : THREE, mid);
    if (thick(s.to)) return { kind: 'bend', to: s.to, r: 0, up, angle: Math.acos(Math.max(-1, Math.min(1, c))) };
    if (!up && lo >= -t - tt) throw new Refuse('An edge or a hole here is bevelled or countersunk. Remove that first: a sheet is cut square, and it can be added after.', mid);
    const d = behind(S, s.to)[0]; throw new Refuse(d ? `The thickness is not even: ${fmt(t)} mm at the wall you picked, ${fmt(d.d)} mm at the wall next to this edge.` : `What stands next to this edge is not a flat wall ${fmt(t)} mm thick.`, mid);
  };
  for (let q = 0; q < walls.length; q++) {
    const w = walls[q], n = F[w.f].n; w.arcs = []; w.n = n;
    // the outlines, each a ring of short pieces
    const from = new Map(); for (const s of S.segs[w.f]) { if (!from.has(s.a)) from.set(s.a, []); from.get(s.a).push(s); }
    const rings = [];
    for (const s of S.segs[w.f]) { if (s.done) continue; const L = []; let c = s; while (c && !c.done) { c.done = true; L.push(c); c = (from.get(c.b) || []).find(x => !x.done); } rings.push(L); }
    const area = L => L.reduce((v, s) => mix(v, 1, cross(V[s.a], V[s.b])), [0, 0, 0]), big = rings.map(L => dot(area(L), n)), io = big.indexOf(Math.max(...big));
    rings.forEach((L, ri) => {
      const go = (x, y) => x.to === y.to && len(cross(unit(sub(V[x.b], V[x.a])), unit(sub(V[y.b], V[y.a])))) < 1e-4 && dot(sub(V[x.b], V[x.a]), sub(V[y.b], V[y.a])) > 0;
      let k1 = 0; while (k1 < L.length && go(L[(k1 + L.length - 1) % L.length], L[k1])) k1++; // pieces of one straight edge are looked at as one
      const J = []; for (let i = 0; i < L.length; i++) { const s = L[(i + k1) % L.length], l = J[J.length - 1]; if (l && go(l, s)) l.b = s.b; else J.push(Object.assign({}, s)); } L = J;
      const all = L.map(s => Object.assign({ a: V[s.a], b: V[s.b] }, look(w, s))), same = (x, y) => x.kind === y.kind && x.to === y.to && Math.abs(x.r - y.r || 0) < 1e-2 && len(cross(unit(sub(x.b, x.a)), unit(sub(y.b, y.a)))) < 1e-4 && dot(sub(x.b, x.a), sub(y.b, y.a)) > 0;
      let k = 0; while (k < all.length && same(all[(k + all.length - 1) % all.length], all[k])) k++;
      const sides = []; for (let i = 0; i < all.length; i++) { const s = all[(i + k) % all.length], l = sides[sides.length - 1]; if (l && same(l, s)) l.b = s.b; else sides.push(Object.assign({}, s)); }
      if (ri !== io) { const b = sides.find(s => s.kind !== 'free'); if (b) throw new Refuse('A tab is bent out of an opening here. Planform unfolds walls on the outer outline only.', b.a); w.holes.push(sides.map(s => s.a)); return; }
      const met = new Set();
      for (const s of sides) {
        if (s.kind !== 'bend') continue; const o = placed.get(s.to);
        if (met.has(s.to)) throw new Refuse('The bend between two walls is in pieces (a slot or a notch cuts it). Fill it, convert, and cut it again on the sheet part.', s.a); met.add(s.to);
        if (o && o === w.parent) { s.kind = 'parent'; continue; }
        if (o) { if (s.r > 0) throw new Refuse('The walls close up into a ring and this corner is rounded, so there is nowhere to cut it open. Leave a gap at one corner, or make one sharp.', s.a); s.kind = 'rip'; if (!rips.some(r => r.k === [w.f, s.to].sort().join())) rips.push({ k: [w.f, s.to].sort().join(), a: s.a, b: s.b, angle: s.angle }); continue; }
        if (behind(S, s.to).some(b => Math.abs(b.d - t) <= tt && placed.has(b.g))) throw new Refuse(MIXED, s.a); // both sides of one wall
        const c = { f: s.to, parent: w, bend: s, sides: [], holes: [] }; s.wall = c; walls.push(c); placed.set(s.to, c); used.add(s.to); bends.push(s);
      }
      w.sides = sides;
    });
    for (const b of behind(S, w.f)) if (Math.abs(b.d - t) <= tt) used.add(b.g);
  }
  if (2 * F[first].area / per < 1.5 * t) throw new Refuse(`This is a solid block, ${fmt(t)} mm thick here, not a sheet. Hollow it out first (Shell in Part Design).`, middle(S, F[first]));
  // nothing may be left over but the far side of the bends
  const near = (p, s) => { const d = sub(s.b, s.a), k = Math.max(0, Math.min(1, dot(sub(p, s.a), d) / dot(d, d))); return len(sub(p, mix(s.a, k, d))) <= 2 * s.r + 3 * t; };
  // (a hole's wall may be many triangles, some touching neither side: square to a wall and within its thickness, they are its edge)
  const rim = i => walls.some(w => { const n = F[w.f].n; return Math.abs(dot(F[i].n, n)) < 0.14 && verts(S, F[i]).every(v => { const z = dot(V[v], n) - F[w.f].off; return z < S.tol * 2 && z > -t - tt; }); });
  const left = F.map((_, i) => i).filter(i => !used.has(i) && !rim(i) && !bends.some(b => verts(S, F[i]).every(v => near(V[v], b)))).sort((a, b) => F[b].area - F[a].area)[0];
  if (left != null) {
    const f = F[left], b = behind(S, left)[0], par = walls.some(w => Math.abs(dot(F[w.f].n, f.n)) > 0.9998 && b && Math.abs(b.d - t) > tt && used.has(b.g));
    throw new Refuse(par ? `The thickness is not even: ${fmt(t)} mm at the wall you picked, ${fmt(b.d)} mm here.` : b && Math.abs(b.d - t) <= tt ? 'This wall cannot be reached from the one you picked by straight bends, so it is not part of the same sheet.' : `This part of the solid is not a wall ${fmt(t)} mm thick, so it cannot be cut from the sheet.`, middle(S, f));
  }
  return { t, walls, bends, rips };
}

/* =================== the sheet part =================== */
const EPS = 1e-6;
// the outline of a wall with each side moved in by its d; every side gets its new ends (p, q)
function moved(sides, to2) {
  const L = sides.map(s => { const a = to2(s.a), b = to2(s.b), l = Math.hypot(b[0] - a[0], b[1] - a[1]), e = [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; return { a, b, e, m: [-e[1], e[0]], d: s.d || 0, l }; }), n = L.length;
  L.forEach((s, i) => {
    const p = L[(i + n - 1) % n], cr = p.e[0] * s.e[1] - p.e[1] * s.e[0], A = [p.a[0] + p.m[0] * p.d, p.a[1] + p.m[1] * p.d], B = [s.a[0] + s.m[0] * s.d, s.a[1] + s.m[1] * s.d];
    s.wide = cr < 1e-6; // the wall goes on past this end, so a bend needs a gap there
    if (Math.abs(cr) < 1e-6) { p.q = [s.a[0] + p.m[0] * p.d, s.a[1] + p.m[1] * p.d]; s.p = B; return; }
    const k = ((B[0] - A[0]) * s.e[1] - (B[1] - A[1]) * s.e[0]) / cr; p.q = s.p = [A[0] + p.e[0] * k, A[1] + p.e[1] * k];
  });
  L.forEach((s, i) => { s.wideEnd = L[(i + 1) % n].wide; if ((s.q[0] - s.p[0]) * s.e[0] + (s.q[1] - s.p[1]) * s.e[1] < EPS) throw new Refuse('There is not enough room here for the bends. Use a smaller bend radius.', sides[i].a); });
  return L;
}
function build(S, W, opts) {
  const { t, walls, bends } = W, notes = [], sharp = bends.filter(b => !(b.r > 0) || (!b.up && b.r - t < 0.01));
  const given = opts.r >= 0 && opts.r != null ? +opts.r : t, count = new Map();
  for (const b of bends) if (!sharp.includes(b)) { b.ri = Math.round((b.up ? b.r : b.r - t) * 1000) / 1000; const k = [...count.keys()].find(x => Math.abs(x - b.ri) < Math.max(0.02, x * 0.01)); if (k != null) { b.ri = k; count.set(k, count.get(k) + 1); } else count.set(b.ri, 1); }
  const r = sharp.length || !count.size ? given : [...count].sort((a, b) => b[1] - a[1])[0][0]; for (const b of sharp) b.ri = given;
  const gap = Math.max(0.5, t / 2);
  for (const w of walls) for (const s of w.sides) {
    const b = s.kind === 'bend' ? s : s.kind === 'parent' ? w.bend : null;
    if (b) s.d = sharp.includes(b) ? (b.up ? b.ri : b.ri + t) * Math.tan(b.angle / 2) - b.r * Math.tan(b.angle / 2) : 0;
    else if (s.kind === 'rip') s.d = s.up ? 0 : t * Math.tan(s.angle / 2); // outside corners: neither wall runs into the other
  }
  const clear = (L, w, H) => { for (const [i, s] of L.entries()) if (w.sides[i].kind === 'bend' || w.sides[i].kind === 'parent') for (const h of H) for (const p of h) { const x = (p[0] - s.p[0]) * s.e[0] + (p[1] - s.p[1]) * s.e[1], y = (p[0] - s.p[0]) * s.m[0] + (p[1] - s.p[1]) * s.m[1]; if (y < -1e-4 && y > -4 * (t + b_(w, i).ri) && x > 0 && x < Math.hypot(s.q[0] - s.p[0], s.q[1] - s.p[1])) throw new Refuse(`A hole is too close to this corner: a bend of R ${fmt(b_(w, i).ri)} mm runs into it. Use a smaller radius, or move the hole.`, w.sides[i].a); } };
  const b_ = (w, i) => w.sides[i].kind === 'bend' ? w.sides[i] : w.bend;

  // the flange on one side of a wall. A, B: the side's new ends in space; e along it, out away from the wall, n its face
  function flange(edge, side, l, A, e, out, n) {
    const w = side.wall, a = side.angle, sg = side.up ? 1 : -1, o2 = mix([0, 0, 0], Math.cos(a), out, sg * Math.sin(a), n), nn = mix([0, 0, 0], Math.cos(a), n, -sg * Math.sin(a), out);
    if (dot(nn, w.n) < 0.9995) throw new Refuse('Two walls here do not meet along a straight bend.', side.a);
    const L = moved(w.sides, q => [dot(q, e), -dot(q, o2)]), pi = w.sides.findIndex(s => s.kind === 'parent'), P = L[pi], sA = dot(A, e), sv = p => [p[0] - sA, P.p[1] - p[1]], len0 = Math.hypot(l.q[0] - l.p[0], l.q[1] - l.p[1]);
    const lo = sv(P.q)[0], hi = sv(P.p)[0], s0 = Math.max(l.wide ? gap : 0, lo + (P.wideEnd ? gap : 0)), s1 = Math.min(len0 - (l.wideEnd ? gap : 0), hi - (P.wide ? gap : 0));
    if (s1 - s0 < Math.max(1, t / 2)) throw new Refuse('There is not enough room here for the bend. Use a smaller bend radius.', side.a);
    const shape = [[s0, 0]], put = p => { const z = shape[shape.length - 1]; if (Math.hypot(p[0] - z[0], p[1] - z[1]) > 1e-5) shape.push(p); };
    if (lo < s0 - 1e-5) put([lo, 0]);
    const kids = [], N = L.length;
    for (let k = 1; k < N; k++) { const i = (pi + k) % N, s = L[i]; put(sv(s.p)); if (w.sides[i].kind === 'bend') kids.push([shape.length - 1, i]); put(sv(s.q)); }
    if (hi > s1 + 1e-5) put([hi, 0]); put([s1, 0]);
    const H = w.holes.map(h => h.map(q => [dot(q, e), -dot(q, o2)])); clear(L, w, H);
    const f = SM.newFlange(edge, { angle: R6(a / D2R), up: side.up, relief: 'none' }); if (Math.abs(side.ri - r) > 1e-6) f.r = side.ri;
    const holes = H.map(h => h.map(p => sv(p).map(R6))), S4 = shape.length === 4 && shape.every((p, i) => Math.abs(p[0] - (i < 2 ? s0 : s1)) < 1e-4) && Math.abs(shape[1][1] - shape[2][1]) < 1e-4;
    if (S4 && !holes.length && !kids.length) { f.h = R6(shape[1][1]); f.in0 = R6(s0); f.in1 = R6(Math.max(0, len0 - s1)); return f; }
    f.shape = shape.map(p => p.map(R6)); f.h = R6(Math.max(...shape.map(p => p[1]))); if (holes.length) f.holes = holes;
    if (kids.length) f.kids = kids.map(([at, i]) => { // the walls bent from this one; along its outline, out of it
      const s = L[i], e2 = mix([0, 0, 0], s.e[0], e, -s.e[1], o2), P3 = mix(mix([0, 0, 0], s.p[0], e, -s.p[1], o2), F(w).off, nn); return flange(at, w.sides[i], s, P3, e2, cross(e2, w.n), w.n); });
    return f;
  }
  const F = w => S.faces[w.f], w = walls[0], n = w.n, big = w.sides.reduce((a, b) => len(sub(b.b, b.a)) > len(sub(a.b, a.a)) + 1e-6 ? b : a), k0 = w.sides.indexOf(big);
  w.sides = w.sides.slice(k0).concat(w.sides.slice(0, k0));
  const x = unit(sub(big.b, big.a)), y = cross(n, x), L = moved(w.sides, q => [dot(q, x), dot(q, y)]), O = L[0].p, base = [], at = [];
  const put = p => { const q = [R6(p[0] - O[0]), R6(p[1] - O[1])], z = base[base.length - 1]; if (!z || Math.hypot(q[0] - z[0], q[1] - z[1]) > 1e-5) base.push(q); return base.length - 1; };
  L.forEach(s => { at.push(put(s.p)); put(s.q); });
  if (Math.hypot(base[0][0] - base[base.length - 1][0], base[0][1] - base[base.length - 1][1]) < 1e-5) base.pop();
  const H = w.holes.map(h => h.map(q => [dot(q, x), dot(q, y)])); clear(L, w, H);
  const to3 = p => mix(mix([0, 0, 0], p[0], x, p[1], y), F(w).off, n), flanges = [];
  w.sides.forEach((s, i) => { if (s.kind === 'bend') { const e = unit(sub(s.b, s.a)); flanges.push(flange(at[i], s, L[i], to3(L[i].p), e, cross(e, n), n)); } });
  const rect = base.length === 4 && Math.abs(base[1][1]) < 1e-5 && Math.abs(base[3][0]) < 1e-5 && Math.abs(base[2][0] - base[1][0]) < 1e-5 && Math.abs(base[2][1] - base[3][1]) < 1e-5;
  const params = Object.assign({}, SM.DEFAULTS, { t: R6(Math.round(t * 1000) / 1000), r, k: opts.k > 0 ? +opts.k : 0, mat: opts.mat || 'crca', holes: H.map(h => h.map(p => [R6(p[0] - O[0]), R6(p[1] - O[1])])), flanges, forms: [], corners: {}, miters: [], corner: { type: 'none', size: 0 } }, rect ? { w: base[1][0], d: base[2][1], outline: null } : { outline: base });
  const res = SM.build(params, { triangulate: opts.triangulate });
  if (res.warnings.some(m => /overlap/i.test(m))) throw new Refuse('Two walls would lie over each other in the flat pattern, so this cannot be cut from one sheet. Try another wall as the fixed one, or make it in two parts.', middle(S, F(w)));
  const minR = (SM.MATERIALS[params.mat] || SM.MATERIALS.crca).minR * t, tight = Math.min(...bends.map(b => b.ri)); if (bends.length && tight < minR - 1e-6) notes.push(`R ${fmt(tight)} mm is tighter than this material likes at ${fmt(t)} mm: ${fmt(minR)} mm or more avoids cracks.`);
  if (walls.some(v => v.sides.some((s, i) => s.kind === 'bend' && wideAt(v, i)))) notes.push(`Where a wall carries on beside a bend, a ${fmt(gap)} mm gap is cut so it can fold.`);
  return { ok: true, params, frame: { o: mix(to3(O), -t, n), x, y, z: n }, t, walls: walls.length, bends: bends.length, sharp: sharp.length, rips: W.rips.map(({ a, b }) => ({ a, b })), notes, res };
}
const wideAt = (w, i) => { const S = w.sides, N = S.length, turn = (p, s) => dot(cross(unit(sub(p.b, p.a)), unit(sub(s.b, s.a))), w.n); return turn(S[(i + N - 1) % N], S[i]) < 1e-6 || turn(S[i], S[(i + 1) % N]) < 1e-6; };

function convert(soup, opts = {}) {
  try {
    const S = read(soup); let i = 0; // the largest face unless one is picked
    if (opts.face) { const { p, n } = opts.face; let b = Infinity; i = -1; S.faces.forEach((f, k) => { if (dot(f.n, n) < 0.999) return; const d = Math.abs(dot(f.n, p) - f.off); if (d < Math.max(0.05, S.tol * 5) && holds(S, f, p) && d < b) { b = d; i = k; } }); if (i < 0) throw new Refuse('Pick a flat wall of the sheet, not a bend.', p); }
    try { return build(S, walk(S, i), opts); } catch (e) { // a wall can be read from its other side when this one hides where it begins
      const b = e instanceof Refuse && behind(S, i)[0]; if (!b) throw e;
      try { S.segs.forEach(L => L.forEach(x => { delete x.done; })); return build(S, walk(S, b.g), opts); } catch (e2) { throw e2 instanceof Refuse ? e : e2; }
    }
  } catch (e) { if (e instanceof Refuse) return { ok: false, reason: e.message, at: e.at }; throw e; }
}
function holds(S, f, p) { return f.tris.some(t => { const [a, b, c] = S.M.T[t].map(i => S.M.V[i]), e = 1e-6 * S.M.diag * S.M.diag; return [[a, b], [b, c], [c, a]].every(([u, v]) => dot(cross(sub(v, u), sub(p, u)), f.n) > -e); }); }

return { convert };
});
