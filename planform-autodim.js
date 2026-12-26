// Planform Autodim: every feature of a drawing view dimensioned, laid out so no two dimensions overlap.
// It reads a view as drawn (lines, circles and arcs in paper mm) and finds:
//   steps      the edges square to each axis (pad lengths, shoulders, slots), as one chain along each side
//   holes      the centres of round features, chained from the view's left and bottom edges; equal spaces in a
//              row are one dimension, "3× 25 (=75)" (linear patterns); an item's post is written after its value (a tolerance)
//   pitch      holes of one size spaced equally on a circle: its diameter, "6× EQ SP ON Ø80 PCD", and its centre
//              in the chains in place of the holes (a square of four counts only around a bore or boss)
//   sizes      one diameter per hole size, "4× Ø10" (a circle's post adds the rest of a hole callout, " THRU");
//              one radius per fillet size, "2× R5"
//   overall    the view's width and height, outermost
// Linear dimensions go in rows (tiers) on the side each kind prefers, in the first row where neither the
// dimension nor its text touches another or anything busy (other views, labels, tables, the title block);
// radius and diameter leaders take the shortest leader, in a ring of directions, whose text lands clear of the
// view and of everything placed. Dimensions are Planform 2D entities: { t: 'dim', a, b, d, k, pre, post } and
// { t: 'rdim', c, r, dia, p, k, pre, post }, with k the model length per paper length.
//
//   plan(geom, box, opts)      -> items: what to dimension (before placing; the caller may drop repeats)
//   place(items, box, opts)    -> { ents, boxes, clashes }   (clashes: the texts that found no clear spot)
//   dimension(geom, box, opts) -> plan then place
//   textBox(ent)               -> the rectangle a placed dimension's text takes, as Planform 2D draws it
// geom: { lines: [[x0, y0, x1, y1]], circles: [{ c: [x, y], r, post }], arcs: [{ c, r, a0, a1 }] } in paper mm
// box: the view on the paper { x0, y0, x1, y1 }
// opts: { k(a, b) model per paper between two paper points (or s, the view scale), busy: [rects], tol,
//         overall: false to leave out the overall sizes, key: a name for the auto tags,
//         first: offset of the first row (a number, or per side { below, above, left, right }), gap: between rows }
// No dependencies: window.PlanformAutodim, or require().
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.PlanformAutodim = m;
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const TAU = 2 * Math.PI, DIM_H = 3.5, CW = 0.6;
const r3 = v => Math.round(v * 1000) / 1000;
const fmt = v => { const r = Math.round(v * 100) / 100; return String(Object.is(r, -0) ? 0 : r); };
const textW = s => String(s).length * CW * DIM_H;
// the text of a dimension, as Planform 2D writes it: pre, value, post (or the label instead)
const label = (e, value) => e.label != null && e.label !== '' ? String(e.label) : (e.pre || '') + value + (e.post || '');
// distinct values, each the mean of those within tol of its neighbour
function distinct(vals, tol) {
  const s = vals.slice().sort((a, b) => a - b), out = [];
  for (const v of s) { const l = out[out.length - 1]; if (l && v - l.v1 <= tol) { l.sum += v; l.n++; l.v1 = v; } else out.push({ sum: v, n: 1, v1: v }); }
  return out.map(g => g.sum / g.n);
}
const sameR = (a, b, tol) => Math.abs(a - b) <= Math.max(tol, a * 0.002);
// a circle through points (least squares); dev: the largest miss
function fitCircle(pts) {
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sz = 0, sxz = 0, syz = 0; const n = pts.length;
  for (const [x, y] of pts) { const z = x * x + y * y; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sz += z; sxz += x * z; syz += y * z; }
  const A = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]], b = [-sxz, -syz, -sz];
  const det = m => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D0 = det(A); if (Math.abs(D0) < 1e-9 * Math.max(1, Math.abs(sxx * syy))) return null;
  const col = i => A.map((r, q) => r.map((v, j) => j === i ? b[q] : v));
  const D = det(col(0)) / D0, E = det(col(1)) / D0, F = det(col(2)) / D0, cx = -D / 2, cy = -E / 2, r2 = cx * cx + cy * cy - F;
  if (!(r2 > 0)) return null;
  const r = Math.sqrt(r2); let dev = 0; for (const [x, y] of pts) dev = Math.max(dev, Math.abs(Math.hypot(x - cx, y - cy) - r));
  return { cx, cy, r, dev };
}

// arcs about one centre that together go all the way round are a circle (a rim drawn in pieces): the circle of
// the longest of them; the rest stay arcs
function joinArcs(circles, arcs, tol) {
  const sets = [], sweep = a => ((a.a1 - a.a0) % TAU + TAU) % TAU || TAU;
  for (const a of arcs) {
    const S = sets.find(q => Math.hypot(q.c[0] - a.c[0], q.c[1] - a.c[1]) < Math.max(tol * 20, a.r * 0.06) && Math.abs(q.r - a.r) < Math.max(tol * 20, a.r * 0.08));
    if (S) { S.list.push(a); if (sweep(a) > sweep(S.best)) Object.assign(S, { c: a.c, r: a.r, best: a }); } else sets.push({ c: a.c, r: a.r, best: a, list: [a] });
  }
  const outC = circles.slice(), outA = [];
  for (const S of sets) {
    const hit = new Array(72).fill(false);
    for (const a of S.list) for (let k = 0; k < 72; k++) if (((k + 0.5) * TAU / 72 - a.a0 + TAU * 2) % TAU <= sweep(a) + 1e-9) hit[k] = true;
    if (S.list.length > 1 && hit.filter(Boolean).length >= 70) { if (!outC.some(c => Math.hypot(c.c[0] - S.c[0], c.c[1] - S.c[1]) < S.r * 0.05 && sameR(c.r, S.r, S.r * 0.05))) outC.push({ c: S.c, r: S.r }); }
    else outA.push(...S.list);
  }
  return { circles: outC, arcs: outA };
}

/* ---------- what to dimension ---------- */
function plan(geom, box, opts = {}) {
  const tol = opts.tol || Math.max(0.02, Math.hypot(box.x1 - box.x0, box.y1 - box.y0) * 1e-4), items = [];
  const k = opts.k || (() => 1 / (opts.s || 1));
  const lines = geom.lines || [], { circles, arcs } = joinArcs(geom.circles || [], geom.arcs || [], tol);
  const inBox = (x, y) => x > box.x0 + tol && x < box.x1 - tol && y > box.y0 + tol && y < box.y1 - tol;
  // hole sizes, and the patterns on a pitch circle
  const sizes = [];
  for (const c of circles) { const g = sizes.find(s => sameR(s.r, c.r, tol) && s.post === (c.post || '')); if (g) g.list.push(c); else sizes.push({ r: c.r, post: c.post || '', list: [c] }); }
  sizes.sort((a, b) => b.r - a.r || a.post.localeCompare(b.post));
  const onPcd = new Set(), centres = [];
  for (const g of sizes) {
    const P = g.list.map(c => c.c); if (P.length < 3) continue;
    const f = fitCircle(P); if (!f || f.r < g.r * 1.5 || f.dev > Math.max(tol * 4, f.r * 0.002)) continue;
    const an = P.map(([x, y]) => Math.atan2(y - f.cy, x - f.cx)).sort((a, b) => a - b), step = TAU / P.length;
    const equal = an.every((a, i) => Math.abs(((i + 1 < an.length ? an[i + 1] : an[0] + TAU) - a) - step) < 0.02);
    if (!equal) continue;
    const grid = distinct(P.map(p => p[0]), tol * 4).length * distinct(P.map(p => p[1]), tol * 4).length === P.length;
    const round = circles.concat(arcs).some(c => !g.list.includes(c) && Math.hypot(c.c[0] - f.cx, c.c[1] - f.cy) < tol * 4);
    if (grid && !round) continue; // a rectangle of holes: dimensioned in X and Y
    for (const c of g.list) onPcd.add(c);
    centres.push([f.cx, f.cy]);
    items.push({ kind: 'pcd', c: [f.cx, f.cy], r: f.r, n: P.length, k: k({ x: f.cx - f.r, y: f.cy }, { x: f.cx + f.r, y: f.cy }) });
  }
  // steps: edges square to an axis, longer than 1 mm on the paper, inside the view
  const vx = [], hy = [];
  for (const [x0, y0, x1, y1] of lines) {
    if (Math.abs(x1 - x0) <= tol && Math.abs(y1 - y0) > 1) vx.push((x0 + x1) / 2);
    if (Math.abs(y1 - y0) <= tol && Math.abs(x1 - x0) > 1) hy.push((y0 + y1) / 2);
  }
  const inner = (vals, lo, hi) => distinct(vals, tol * 4).filter(v => v > lo + tol * 4 && v < hi - tol * 4);
  const xs = inner(vx, box.x0, box.x1), ys = inner(hy, box.y0, box.y1);
  if (xs.length) chain('step', 'h', [box.x0, ...xs, box.x1]);
  if (ys.length) chain('step', 'v', [box.y0, ...ys, box.y1]);
  // holes (and pitch circle centres): chained from the left and bottom edges
  const pts = circles.filter(c => !onPcd.has(c)).map(c => c.c).concat(centres).filter(p => inBox(p[0], p[1]));
  const hx = distinct(pts.map(p => p[0]), tol * 4), hv = distinct(pts.map(p => p[1]), tol * 4);
  if (hx.length) chain('hole', 'h', [box.x0, ...hx]);
  if (hv.length) chain('hole', 'v', [box.y0, ...hv]);
  // one diameter per hole size, on the hole nearest the view's top right
  for (const g of sizes) {
    const c = g.list.slice().sort((a, b) => (b.c[0] + b.c[1]) - (a.c[0] + a.c[1]))[0];
    items.push({ kind: 'dia', c: c.c, r: c.r, n: g.list.length, post: g.post, k: k({ x: c.c[0] - c.r, y: c.c[1] }, { x: c.c[0] + c.r, y: c.c[1] }) });
  }
  // one radius per fillet size: arcs that are not parts of a whole circle drawn, on the one nearest the top right
  const rads = [];
  for (const a of arcs) {
    let sw = a.a1 - a.a0; if (sw <= 0) sw += TAU; if (sw > TAU - 0.05) continue;
    if (circles.some(c => sameR(c.r, a.r, tol) && Math.hypot(c.c[0] - a.c[0], c.c[1] - a.c[1]) < tol * 4)) continue;
    const g = rads.find(s => sameR(s.r, a.r, tol)); if (g) g.list.push(a); else rads.push({ r: a.r, list: [a] });
  }
  for (const g of rads.sort((a, b) => b.r - a.r)) {
    const a = g.list.slice().sort((p, q) => (q.c[0] + q.c[1]) - (p.c[0] + p.c[1]))[0];
    items.push({ kind: 'rad', c: a.c, r: a.r, a0: a.a0, a1: a.a1, n: g.list.length, k: k({ x: a.c[0] - a.r, y: a.c[1] }, { x: a.c[0] + a.r, y: a.c[1] }) });
  }
  if (opts.overall !== false) {
    items.push({ kind: 'overall', axis: 'h', from: box.x0, to: box.x1, n: 1, k: k({ x: box.x1, y: box.y0 }, { x: box.x0, y: box.y0 }) });
    items.push({ kind: 'overall', axis: 'v', from: box.y0, to: box.y1, n: 1, k: k({ x: box.x0, y: box.y0 }, { x: box.x0, y: box.y1 }) });
  }
  return items;

  // a chain of positions along one axis; for holes, equal neighbouring spaces become one "n×" dimension
  function chain(kind, axis, pos) {
    const segs = []; for (let i = 0; i + 1 < pos.length; i++) segs.push([pos[i], pos[i + 1]]);
    const kk = ([a, b]) => axis === 'h' ? k({ x: b, y: box.y0 }, { x: a, y: box.y0 }) : k({ x: box.x0, y: a }, { x: box.x0, y: b });
    const L = s => (s[1] - s[0]) * kk(s);
    for (let i = 0; i < segs.length;) {
      let j = i + 1;
      if (kind === 'hole' && i > 0) while (j < segs.length && Math.abs(L(segs[j]) - L(segs[i])) <= Math.max(0.01, L(segs[i]) * 1e-4)) j++;
      const n = j - i;
      items.push({ kind, axis, from: segs[i][0], to: segs[i][1], n, k: kk(segs[i]), total: n > 1 ? L(segs[i]) * n : null });
      i = j;
    }
  }
}

/* ---------- placing them ---------- */
const hit = (a, b, g = 0) => a.x0 < b.x1 + g && a.x1 > b.x0 - g && a.y0 < b.y1 + g && a.y1 > b.y0 - g;
// does the segment cross (or start in) the rectangle
function segHitsRect(x0, y0, x1, y1, r) {
  const inR = (x, y) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1; if (inR(x0, y0) || inR(x1, y1)) return true;
  const E = [[r.x0, r.y0, r.x1, r.y0], [r.x1, r.y0, r.x1, r.y1], [r.x1, r.y1, r.x0, r.y1], [r.x0, r.y1, r.x0, r.y0]];
  return E.some(([a, b, c, d]) => {
    const den = (x1 - x0) * (d - b) - (y1 - y0) * (c - a); if (!den) return false;
    const t = ((a - x0) * (d - b) - (b - y0) * (c - a)) / den, u = ((a - x0) * (y1 - y0) - (b - y0) * (x1 - x0)) / den;
    return t >= 0 && t <= 1 && u >= 0 && u <= 1;
  });
}
// how far a ray from (x, y) at angle th runs before it leaves the rectangle (0 if it starts outside)
function rayExit(x, y, th, r) {
  if (x <= r.x0 || x >= r.x1 || y <= r.y0 || y >= r.y1) return 0;
  const ux = Math.cos(th), uy = Math.sin(th); let t = Infinity;
  if (ux > 1e-9) t = Math.min(t, (r.x1 - x) / ux); if (ux < -1e-9) t = Math.min(t, (r.x0 - x) / ux);
  if (uy > 1e-9) t = Math.min(t, (r.y1 - y) / uy); if (uy < -1e-9) t = Math.min(t, (r.y0 - y) / uy);
  return t;
}
// the sides each kind of dimension tries, in order
const SIDES = { hole: { h: ['below', 'above'], v: ['left', 'right'] }, step: { h: ['above', 'below'], v: ['right', 'left'] }, overall: { h: ['below', 'above'], v: ['left', 'right'] } };
const ORDER = { hole: 0, step: 1, overall: 2 };

function place(items, box, opts = {}) {
  const ents = [], boxes = [], busy = (opts.busy || []).slice(), clashes = [], key = opts.key || 'v', gap = opts.gap || 8, tiers = opts.tiers || 5;
  const first = side => typeof opts.first === 'number' ? opts.first : (opts.first && opts.first[side]) || 10;
  const rows = { below: [], above: [], left: [], right: [] }; // per side, per row: the spans taken along it
  let ix = 0;
  // the strip one row of dimensions takes on a side of the view, between two places along it
  const band = (side, off, [s0, s1]) =>
    side === 'below' ? { x0: s0, x1: s1, y0: box.y0 - off - 1, y1: box.y0 - off + 0.9 + DIM_H + 0.3 }
    : side === 'above' ? { x0: s0, x1: s1, y0: box.y1 + off - 1, y1: box.y1 + off + 0.9 + DIM_H + 0.3 }
    : side === 'left' ? { y0: s0, y1: s1, x0: box.x0 - off - 0.9 - DIM_H - 0.3, x1: box.x0 - off + 1 }
    : { y0: s0, y1: s1, x0: box.x1 + off - 0.9 - DIM_H - 0.3, x1: box.x1 + off + 1 };
  const lin = items.filter(it => it.axis).sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || a.axis.localeCompare(b.axis) || a.from - b.from);
  for (const it of lin) {
    const h = it.axis === 'h', lo = Math.min(it.from, it.to), hi = Math.max(it.from, it.to);
    const pre = it.n > 1 ? `${it.n}× ` : '', post = it.total != null ? ` (=${fmt(it.total)})` : it.post || '';
    const text = label({ pre, post }, fmt((hi - lo) * it.k)), tw = textW(text), mid = (lo + hi) / 2;
    const span = [Math.min(lo, mid - tw / 2 - 0.5), Math.max(hi, mid + tw / 2 + 0.5)];
    let spot = null;
    for (let t = 0; t < tiers && !spot; t++) for (const side of SIDES[it.kind][it.axis]) {
      const off = first(side) + gap * t, rect = band(side, off, span);
      if ((rows[side][t] || []).some(([a, b]) => span[0] < b - 1e-6 && span[1] > a + 1e-6)) continue;
      if (busy.some(b => hit(rect, b))) continue;
      spot = { side, t, off, rect }; break;
    }
    if (!spot) { const side = SIDES[it.kind][it.axis][0], t = rows[side].length, off = first(side) + gap * t; spot = { side, t, off, rect: band(side, off, span) }; clashes.push(text); }
    (rows[spot.side][spot.t] = rows[spot.side][spot.t] || []).push(span);
    boxes.push(Object.assign({ text }, spot.rect));
    // a and b on the view's edge on that side, so the extension lines stay off the part
    let a, b, d;
    if (h) { const y = spot.side === 'below' ? box.y0 : box.y1; a = { x: r3(hi), y: r3(y) }; b = { x: r3(lo), y: r3(y) }; d = spot.side === 'below' ? spot.off : -spot.off; }
    else { const x = spot.side === 'left' ? box.x0 : box.x1; a = { x: r3(x), y: r3(lo) }; b = { x: r3(x), y: r3(hi) }; d = spot.side === 'left' ? spot.off : -spot.off; }
    const e = { t: 'dim', a, b, d, k: it.k, layer: 'dims', auto: `${key}-${it.kind}-${it.axis}-${ix++}` };
    if (pre) e.pre = pre; if (post) e.post = post;
    ents.push(e);
  }
  // radius and diameter leaders: the shortest leader whose text lands clear of the view and everything placed
  const round = items.filter(it => it.kind === 'dia' || it.kind === 'rad' || it.kind === 'pcd');
  for (const it of round) {
    const dia = it.kind !== 'rad', value = (dia ? 'Ø' : 'R') + fmt((dia ? 2 : 1) * it.r * it.k);
    const pre = it.kind === 'pcd' ? `${it.n}× EQ SP ON ` : it.n > 1 ? `${it.n}× ` : '', post = it.kind === 'pcd' ? ' PCD' : it.post || '';
    const text = label({ pre, post }, value), tw = textW(text);
    let dirs;
    if (it.kind === 'rad') { let sw = it.a1 - it.a0; if (sw <= 0) sw += TAU; dirs = [0.5, 0.3, 0.7, 0.15, 0.85].map(f => it.a0 + sw * f); }
    else dirs = [45, 135, -45, -135, 60, 120, -60, -120, 30, 150, -30, -150, 90, -90, 0, 180].map(a => a * Math.PI / 180);
    const cand = [];
    dirs.forEach((th, i) => {
      const ex = rayExit(it.c[0] + Math.cos(th) * it.r, it.c[1] + Math.sin(th) * it.r, th, box);
      for (const extra of [5, 10, 16, 24, 34]) cand.push({ th, len: ex + extra, i });
    });
    cand.sort((p, q) => p.len - q.len || p.i - q.i);
    let best = null;
    for (const { th, len } of cand) {
      const ux = Math.cos(th), uy = Math.sin(th), q = { x: it.c[0] + ux * it.r, y: it.c[1] + uy * it.r }, end = { x: q.x + ux * len, y: q.y + uy * len }, right = ux >= 0;
      const tp = { x: end.x + (right ? 1 : -1), y: end.y + 0.6 }, tb = { x0: right ? tp.x : tp.x - tw, y0: tp.y - 0.3, x1: right ? tp.x + tw : tp.x, y1: tp.y + DIM_H + 0.3 };
      if (hit(tb, box, 0.5)) continue;
      const all = busy.concat(boxes);
      if (all.some(b => hit(tb, b, 0.5))) continue;
      if (all.some(b => segHitsRect(q.x, q.y, end.x, end.y, b))) continue;
      best = { end, tb }; break;
    }
    if (!best) { const th = dirs[0], end = { x: it.c[0] + Math.cos(th) * (it.r + 8), y: it.c[1] + Math.sin(th) * (it.r + 8) }; best = { end, tb: { x0: end.x, y0: end.y, x1: end.x + tw, y1: end.y + DIM_H } }; clashes.push(text); }
    boxes.push(Object.assign({ text }, best.tb));
    const e = { t: 'rdim', c: { x: r3(it.c[0]), y: r3(it.c[1]) }, r: r3(it.r), dia, p: { x: r3(best.end.x), y: r3(best.end.y) }, k: it.k, layer: 'dims', auto: `${key}-${it.kind}-${ix++}` };
    if (pre) e.pre = pre; if (post) e.post = post;
    ents.push(e);
  }
  return { ents, boxes, clashes };
}
function dimension(geom, box, opts = {}) { return place(plan(geom, box, opts), box, opts); }

// the rectangle a placed dimension's text takes, as Planform 2D draws it
function textBox(e) {
  if (e.t === 'dim') {
    const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, L = Math.hypot(dx, dy) || 1e-9, n = [-dy / L, dx / L];
    const m = { x: (e.a.x + e.b.x) / 2 + n[0] * e.d, y: (e.a.y + e.b.y) / 2 + n[1] * e.d }, w = textW(label(e, fmt(L * (e.k || 1))));
    return Math.abs(dy) < 1e-9 ? { x0: m.x - w / 2, x1: m.x + w / 2, y0: m.y + 0.9, y1: m.y + 0.9 + DIM_H }
      : { x0: m.x - 0.9 - DIM_H, x1: m.x - 0.9, y0: m.y - w / 2, y1: m.y + w / 2 };
  }
  if (e.t === 'rdim') {
    const d = Math.hypot(e.p.x - e.c.x, e.p.y - e.c.y), u = d > 1e-9 ? [(e.p.x - e.c.x) / d, (e.p.y - e.c.y) / d] : [1, 0];
    const end = d > e.r ? e.p : { x: e.c.x + u[0] * e.r, y: e.c.y + u[1] * e.r }, right = u[0] >= 0;
    const w = textW(label(e, (e.dia ? 'Ø' : 'R') + fmt((e.dia ? 2 : 1) * e.r * (e.k || 1)))), tp = { x: end.x + (right ? 1 : -1), y: end.y + 0.6 };
    return { x0: right ? tp.x : tp.x - w, x1: right ? tp.x + w : tp.x, y0: tp.y, y1: tp.y + DIM_H };
  }
  return null;
}

return { plan, place, dimension, textBox, joinArcs, distinct, fitCircle, label, fmt, hit };
});
